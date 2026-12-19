import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { startServer } from './index.mjs'
import { createMailer } from './mailer.mjs'

const origin = 'https://writer.example.org'
const alice = { username: 'Alice', email: 'alice@example.org', password: 'Password-1' }
const bob = { username: 'Bob', email: 'bob@example.org', password: 'Password-1' }
const wrongFor = code => (code === '000000' ? '000001' : '000000')

async function setup(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'xinggui-mail-'))
  const dbPath = join(dataDir, 'xiaos.sqlite')
  const mail = createMailer({ mode: 'capture', dataDir })
  const server = await startServer({ port: 0, dataDir, adminPassword: 'test', multiUser: true, origin, mailer: mail })
  t.after(async () => {
    await new Promise(resolve => {
      server.close(resolve)
      server.closeAllConnections()
    })
    await rm(dataDir, { recursive: true, force: true })
  })
  const latestCode = email => {
    const message = [...mail.messages].reverse().find(item => item.to === email)
    assert.ok(message, '没有找到发往 ' + email + ' 的验证邮件')
    const code = message.text.match(/邮箱验证码为：(\d{6})/)?.[1]
    assert.ok(code, '验证邮件中没有 6 位验证码')
    return code
  }
  return { server, dbPath, mail, latestCode }
}

function makeClient(server, { ip = '198.51.100.10', admin = false } = {}) {
  let cookie = ''
  let adminToken = admin ? 'test' : ''
  return async (path, body, status = 200, method = body === undefined ? 'GET' : 'POST', options = {}) => {
    const payload = body === undefined ? null : JSON.stringify(body)
    const headers = {
      host: new URL(origin).host,
      origin,
      'Content-Type': 'application/json',
      'x-real-ip': options.ip ?? ip,
      ...(payload !== null ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
      ...(cookie ? { cookie } : {}),
      ...(admin ? { authorization: 'Bearer ' + adminToken } : {})
    }
    const response = await new Promise((resolve, reject) => {
      const req = httpRequest({
        hostname: '127.0.0.1', port: server.address().port, method, path: '/api/' + path, headers
      }, res => {
        const chunks = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }))
      })
      req.once('error', reject)
      if (payload !== null) req.write(payload)
      req.end()
    })
    let value
    try { value = JSON.parse(response.text || '{}') } catch { value = null }
    assert.equal(response.status, status, path + ': ' + response.text)
    const setCookie = response.headers['set-cookie']?.[0]
    if (setCookie) {
      assert.match(setCookie, /HttpOnly; SameSite=Strict/)
      cookie = setCookie.split(';')[0]
    }
    if (admin && path === 'admin/login' && value?.token) adminToken = value.token
    return value
  }
}

test('注册必须邮箱验证，绑定邮箱后只能使用邮箱登录', async t => {
  const { server, mail, latestCode } = await setup(t)
  const home = makeClient(server, { ip: '192.0.2.10' })
  const sent = await home('auth/email-code', { email: '  Alice@Example.org ' })
  assert.deepEqual(sent, { sent: true, maskedEmail: 'a***@example.org', expiresIn: 300, cooldown: 60 })
  const registerMail = mail.messages.at(-1)
  assert.equal(registerMail.to, alice.email)
  assert.match(registerMail.subject, /注册邮箱验证码/)
  const code = latestCode(alice.email)

  assert.equal((await home('auth/email-code', { email: 'not-an-email' }, 400)).error, '请输入有效的邮箱地址')
  await home('auth/register', { ...alice, email: 'not-an-email', code }, 400)
  const missing = await home('auth/register', { ...alice }, 400)
  assert.equal(missing.error, '邮箱验证码错误或已过期，请重新获取')
  const wrong = await home('auth/register', { ...alice, code: wrongFor(code) }, 400)
  assert.equal(wrong.error, '邮箱验证码错误或已过期，请重新获取')

  const registered = await home('auth/register', { ...alice, email: 'ALICE@Example.org', code })
  assert.deepEqual(registered, { required: true, username: alice.username, email: alice.email })
  assert.deepEqual(await home('session'), { required: true, username: alice.username, email: alice.email })
  await home('account')

  const second = makeClient(server, { ip: '192.0.2.11' })
  assert.equal((await second('auth/email-code', { email: alice.email }, 409)).error, '该邮箱已注册，请直接登录')
  await second('auth/email-code', { email: 'alice2@example.org' })
  const code2 = latestCode('alice2@example.org')
  const duplicateName = await second('auth/register', { username: alice.username, email: 'alice2@example.org', password: 'Password-1', code: code2 }, 409)
  assert.equal(duplicateName.error, '用户名已被使用')

  const login = makeClient(server, { ip: '192.0.2.10' })
  assert.equal((await login('auth/login', { username: alice.username, password: alice.password }, 400)).error, '该账号已绑定邮箱，请使用注册邮箱登录')
  assert.equal((await login('auth/login', { email: alice.email, password: 'incorrect-password' }, 401)).error, '邮箱或密码错误')
  assert.equal((await login('auth/login', { email: 'nobody@example.org', password: alice.password }, 401)).error, '邮箱或密码错误')
  const direct = await login('auth/login', { email: '  ALICE@example.org ', password: alice.password })
  assert.deepEqual(direct, { required: true, username: alice.username, email: alice.email })
  assert.equal(direct.verificationRequired, undefined)
  await login('account')
})

test('异地登录必须邮箱验证，验证后更新信任 IP', async t => {
  const { server, mail, latestCode, dbPath } = await setup(t)
  const home = '198.51.100.10', away = '203.0.113.20', third = '203.0.113.30'
  const a = makeClient(server, { ip: home })
  await a('auth/email-code', { email: alice.email })
  await a('auth/register', { ...alice, code: latestCode(alice.email) })
  await a('auth/logout', {})

  const awayClient = makeClient(server, { ip: away })
  const out = await awayClient('auth/login', { email: alice.email, password: alice.password })
  assert.equal(out.verificationRequired, true)
  assert.match(out.challengeId, /^[\w-]{20,80}$/)
  assert.equal(out.maskedEmail, 'a***@example.org')
  assert.equal(out.expiresIn, 300)
  assert.equal(out.cooldown, 60)
  await awayClient('account', undefined, 401)

  const loginMail = mail.messages.at(-1)
  const loginCode = latestCode(alice.email)
  assert.equal(loginMail.to, alice.email)
  assert.match(loginMail.subject, /异地登录验证码/)
  assert.ok(loginMail.text.includes(loginCode))
  assert.ok(loginMail.text.includes(away))
  assert.ok(loginMail.html.includes(away))

  const wrong = await awayClient('auth/login/verify', { challengeId: out.challengeId, code: wrongFor(loginCode) }, 400)
  assert.equal(wrong.error, '邮箱验证码错误或已过期，请重新获取')
  await awayClient('account', undefined, 401)

  const mailCount = mail.messages.length
  const again = await awayClient('auth/login', { email: alice.email, password: alice.password })
  assert.equal(again.challengeId, out.challengeId)
  assert.equal(mail.messages.length, mailCount)

  const verified = await awayClient('auth/login/verify', { challengeId: out.challengeId, code: loginCode })
  assert.deepEqual(verified, { required: true, username: alice.username, email: alice.email })
  await awayClient('account')

  const awayAgain = makeClient(server, { ip: away })
  const direct = await awayAgain('auth/login', { email: alice.email, password: alice.password })
  assert.equal(direct.username, alice.username)
  assert.equal(direct.verificationRequired, undefined)
  await awayAgain('account')

  const thirdClient = makeClient(server, { ip: third })
  const challenge = await thirdClient('auth/login', { email: alice.email, password: alice.password })
  assert.equal(challenge.verificationRequired, true)
  assert.notEqual(challenge.challengeId, out.challengeId)
  const thirdCode = latestCode(alice.email)
  assert.ok(mail.messages.at(-1).text.includes('203.0.113.30'))

  const early = await thirdClient('auth/login/resend', { challengeId: challenge.challengeId }, 429)
  assert.match(early.error, /验证码发送过于频繁/)
  assert.equal((await thirdClient('auth/login/resend', { challengeId: 'not-a-real-challenge' }, 400)).error, '验证已失效，请返回重新登录')

  const db = new DatabaseSync(dbPath)
  try {
    db.prepare('UPDATE email_codes SET createdAt=createdAt-61000 WHERE challenge=?').run(challenge.challengeId)
  } finally { db.close() }
  const resent = await thirdClient('auth/login/resend', { challengeId: challenge.challengeId })
  assert.equal(resent.verificationRequired, true)
  assert.notEqual(resent.challengeId, challenge.challengeId)
  assert.equal(resent.maskedEmail, 'a***@example.org')

  const oldTry = await thirdClient('auth/login/verify', { challengeId: challenge.challengeId, code: thirdCode }, 400)
  assert.equal(oldTry.error, '邮箱验证码错误或已过期，请重新获取')
  const newCode = latestCode(alice.email)
  const ok = await thirdClient('auth/login/verify', { challengeId: resent.challengeId, code: newCode })
  assert.equal(ok.username, alice.username)
  assert.equal(ok.email, alice.email)
  await thirdClient('account')

  const previousIp = makeClient(server, { ip: away })
  const challenged = await previousIp('auth/login', { email: alice.email, password: alice.password })
  assert.equal(challenged.verificationRequired, true)

  const admin = makeClient(server, { admin: true })
  await admin('admin/login', {})
  const { events } = await admin('admin/events')
  assert.ok(events.some(event => event.action === '登录需邮箱验证' && event.ip === away))
  assert.ok(events.some(event => event.action === '登录需邮箱验证' && event.ip === third))
  assert.ok(events.some(event => event.action === '登录成功' && event.ip === away))
  assert.ok(events.some(event => event.action === '登录成功' && event.ip === third))
})

test('验证码冷却、错误尝试上限、过期与一次性', async t => {
  const { server, dbPath, mail, latestCode } = await setup(t)
  const home = makeClient(server, { ip: '198.51.100.20' })
  assert.equal((await home('auth/email-code', { email: 'bad' }, 400)).error, '请输入有效的邮箱地址')
  await home('auth/email-code', { email: alice.email })
  const firstCode = latestCode(alice.email)
  const early = await home('auth/email-code', { email: alice.email }, 429)
  assert.match(early.error, /验证码发送过于频繁，请 \d+ 秒后重试/)

  for (let i = 0; i < 5; i++) {
    const result = await home('auth/register', { ...alice, username: 'Tester' + i, code: wrongFor(firstCode) }, 400, 'POST', { ip: '198.51.100.' + (30 + i) })
    assert.equal(result.error, '邮箱验证码错误或已过期，请重新获取')
  }
  const exhausted = await home('auth/register', { ...alice, code: firstCode }, 400, 'POST', { ip: '198.51.100.35' })
  assert.equal(exhausted.error, '邮箱验证码错误或已过期，请重新获取')

  const db = new DatabaseSync(dbPath)
  try {
    db.prepare("UPDATE email_codes SET createdAt=createdAt-61000 WHERE email=? AND purpose='register'").run(alice.email)
  } finally { db.close() }
  assert.equal((await home('auth/email-code', { email: alice.email })).sent, true)
  const secondCode = latestCode(alice.email)
  if (firstCode !== secondCode) {
    const oldCode = await home('auth/register', { ...alice, code: firstCode }, 400, 'POST', { ip: '198.51.100.36' })
    assert.equal(oldCode.error, '邮箱验证码错误或已过期，请重新获取')
  }

  const db2 = new DatabaseSync(dbPath)
  try {
    db2.prepare("UPDATE email_codes SET expiresAt=? WHERE email=? AND purpose='register' AND consumedAt IS NULL").run(Date.now() - 1000, alice.email)
  } finally { db2.close() }
  const expired = await home('auth/register', { ...alice, code: secondCode }, 400, 'POST', { ip: '198.51.100.37' })
  assert.equal(expired.error, '邮箱验证码错误或已过期，请重新获取')

  const db3 = new DatabaseSync(dbPath)
  try {
    db3.prepare("UPDATE email_codes SET createdAt=createdAt-61000 WHERE email=? AND purpose='register'").run(alice.email)
  } finally { db3.close() }
  await home('auth/email-code', { email: alice.email })
  const thirdCode = latestCode(alice.email)
  const succeeds = await home('auth/register', { ...alice, code: thirdCode }, 200, 'POST', { ip: '198.51.100.38' })
  assert.equal(succeeds.username, alice.username)
  assert.equal(succeeds.email, alice.email)
  await home('account')
  assert.equal(mail.messages.filter(item => item.to === alice.email).length, 3)
})

test('老账号可暂用用户名登录并绑定邮箱，绑定后仅支持邮箱登录与异地验证', async t => {
  const { server, dbPath, mail, latestCode } = await setup(t)
  const home = '198.51.100.40'
  const a = makeClient(server, { ip: home })
  await a('auth/email-code', { email: alice.email })
  await a('auth/register', { ...alice, code: latestCode(alice.email) })
  const db = new DatabaseSync(dbPath)
  try {
    db.prepare("UPDATE account SET email=NULL,emailVerifiedAt=NULL WHERE username=?").run(alice.username)
  } finally { db.close() }
  await a('auth/logout', {})

  const user = makeClient(server, { ip: home })
  const legacyLogin = await user('auth/login', { username: alice.username, password: alice.password })
  assert.equal(legacyLogin.username, alice.username)
  assert.equal(legacyLogin.email, null)
  await user('account')
  assert.equal((await makeClient(server, { ip: home })('auth/login', { email: alice.email, password: alice.password }, 401)).error, '邮箱或密码错误')

  const bobClient = makeClient(server, { ip: '198.51.100.41' })
  await bobClient('auth/email-code', { email: bob.email })
  await bobClient('auth/register', { ...bob, code: latestCode(bob.email) })

  assert.equal((await user('auth/email/bind-code', { email: 'bad' }, 400)).error, '请输入有效的邮箱地址')
  assert.equal((await user('auth/email/bind-code', { email: bob.email }, 409)).error, '该邮箱已被其他账号使用')
  const sent = await user('auth/email/bind-code', { email: 'Alice.New@Example.org' })
  assert.equal(sent.sent, true)
  assert.equal(sent.maskedEmail, 'a***@example.org')
  const bindMail = mail.messages.at(-1)
  assert.equal(bindMail.to, 'alice.new@example.org')
  assert.match(bindMail.subject, /绑定邮箱验证码/)
  const code = latestCode('alice.new@example.org')
  assert.ok(bindMail.text.includes(code))

  const cooldown = await user('auth/email/bind-code', { email: 'alice.new@example.org' }, 429)
  assert.match(cooldown.error, /验证码发送过于频繁/)
  assert.equal((await user('auth/email/bind', { email: 'alice.new@example.org', code: wrongFor(code) }, 400)).error, '邮箱验证码错误或已过期，请重新获取')
  const bound = await user('auth/email/bind', { email: 'alice.new@example.org', code })
  assert.deepEqual(bound, { required: true, username: alice.username, email: 'alice.new@example.org' })
  assert.deepEqual(await user('session'), { required: true, username: alice.username, email: 'alice.new@example.org' })
  assert.equal((await user('auth/email/bind-code', { email: 'other@example.org' }, 409)).error, '当前账号已绑定邮箱，无需重复绑定')

  assert.equal((await makeClient(server, { ip: home })('auth/login', { username: alice.username, password: alice.password }, 400)).error, '该账号已绑定邮箱，请使用注册邮箱登录')
  assert.equal((await makeClient(server, { ip: home })('auth/login', { email: alice.email, password: alice.password }, 401)).error, '邮箱或密码错误')
  const direct = await makeClient(server, { ip: home })('auth/login', { email: 'alice.new@example.org', password: alice.password })
  assert.equal(direct.username, alice.username)
  assert.equal(direct.email, 'alice.new@example.org')
  assert.equal(direct.verificationRequired, undefined)

  const away = makeClient(server, { ip: '203.0.113.99' })
  const challenge = await away('auth/login', { email: 'alice.new@example.org', password: alice.password })
  assert.equal(challenge.verificationRequired, true)
  assert.equal(challenge.maskedEmail, 'a***@example.org')
  const awayCode = latestCode('alice.new@example.org')
  assert.ok(mail.messages.at(-1).text.includes('203.0.113.99'))
  const awayAccepted = await away('auth/login/verify', { challengeId: challenge.challengeId, code: awayCode })
  assert.equal(awayAccepted.username, alice.username)
  await away('account')

  const admin = makeClient(server, { admin: true })
  await admin('admin/login', {})
  const { events } = await admin('admin/events')
  assert.ok(events.some(event => event.action === '绑定邮箱' && event.email === 'alice.new@example.org'))
  assert.ok(events.some(event => event.action === '登录需邮箱验证' && event.email === 'alice.new@example.org' && event.ip === '203.0.113.99'))
})
test('找回密码不暴露邮箱，验证码隔离、过期、单次消费并注销所有会话', async t => {
  const { server, mail, latestCode, dbPath } = await setup(t)
  const a = makeClient(server, {ip:'192.0.2.11'})
  const b = makeClient(server, {ip:'192.0.2.11'})
  const input = {email:alice.email}
  await a('auth/email-code',input)
  const signup = latestCode(alice.email)
  await a('auth/register',{...alice,code:signup})
  await b('auth/login',alice)
  const request = await a('auth/reset-code',input)
  assert.deepEqual(await b('auth/reset-code',{email:bob.email}),request)
  assert.equal(mail.messages.length,2)
  assert.match(mail.messages.at(-1).subject,/重置密码/)
  const code = latestCode(alice.email)
  await a('auth/reset-code',input)
  assert.equal(mail.messages.length,2)
  const reset = {...input,code,password:'Reset-Next-Password'}
  await a('auth/reset-password',{...reset,email:bob.email},400)
  await a('auth/reset-password',{...reset,code:wrongFor(code)},400)
  await a('auth/reset-password',reset)
  await a('auth/reset-password',reset,400)
  await a('account',undefined,401)
  await b('account',undefined,401)
  await a('auth/login',alice,401)
  await a('auth/login',{...input,password:reset.password})
  const db=new DatabaseSync(dbPath)
  try{
    db.prepare("UPDATE email_codes SET createdAt=0 WHERE purpose='reset'").run()
    await a('auth/reset-code',input)
    db.prepare("UPDATE email_codes SET expiresAt=0 WHERE purpose='reset'").run()
    await a('auth/reset-password',{...alice,code:latestCode(alice.email)},400)
  }finally{db.close()}
})
