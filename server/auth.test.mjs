import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { startServer } from './index.mjs'
import { createMailer } from './mailer.mjs'

async function setup(t, { origin = '', legacy = false } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'xinggui-session-'))
  const dbPath = join(dataDir, 'xiaos.sqlite')
  const mail = createMailer({ mode: 'capture', dataDir })
  if (legacy) {
    const db = new DatabaseSync(dbPath)
    db.exec(`
      CREATE TABLE account(id INTEGER PRIMARY KEY CHECK(id=1),name TEXT,points INTEGER,memberUntil TEXT,shopUrl TEXT,initialized INTEGER);
      INSERT INTO account VALUES(1,'前用户',35,NULL,'https://example.org/',1);
      CREATE TABLE ledger(id INTEGER PRIMARY KEY,delta INTEGER,reason TEXT,at TEXT);
      INSERT INTO ledger VALUES(1,35,'之前的记录','2026-01-01');
      CREATE TABLE codes(code TEXT PRIMARY KEY,points INTEGER,days INTEGER,createdAt TEXT,usedAt TEXT);
      INSERT INTO codes VALUES('used',35,0,'2026-01-01','2026-01-01');
      CREATE TABLE books(id TEXT PRIMARY KEY,updatedAt INTEGER,content TEXT);
      INSERT INTO books VALUES('same',1,'{"id":"same","title":"旧书"}');
    `)
    db.close()
  }
  let server
  const close = () => new Promise(resolve => {
    if (!server) return resolve()
    server.close(resolve)
    server.closeAllConnections()
  })
  t.after(async () => {
    await close()
    await rm(dataDir, { recursive: true, force: true })
  })
  const restart = async (multiUser = true) => {
    await close()
    server = await startServer({ port: 0, dataDir, adminPassword: 'test', multiUser, origin, mailer: mail })
  }
  await restart()
  const latestCode = email => {
    const message = [...mail.messages].reverse().find(item => item.to === email)
    assert.ok(message, '没有找到发往 ' + email + ' 的验证邮件')
    const code = message.text.match(/邮箱验证码为：(\d{6})/)?.[1]
    assert.ok(code, '验证邮件中没有 6 位验证码')
    return code
  }
  const client = (admin = false) => {
    let cookie = ''
    return async (path, body, status = 200, method = body ? 'POST' : 'GET', extra = {}) => {
      const headers = { 'Content-Type': 'application/json', cookie, ...extra }
      if (admin) headers.authorization = 'Bearer test'
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, {
        method, headers, body: JSON.stringify(body)
      })
      const value = await response.json()
      assert.equal(response.status, status, path + ': ' + JSON.stringify(value))
      const setCookie = response.headers.get('set-cookie')
      if (setCookie) {
        assert.match(setCookie, /HttpOnly; SameSite=Strict/)
        const updated = setCookie.split(';')[0]
        if(path==='auth/password')assert.notEqual(updated,cookie)
        cookie = updated
      }
      return value
    }
  }
  const register = async (client, data, status = 200, extra = {}) => {
    await client('auth/email-code', { email: data.email }, 200, 'POST', extra)
    return client('auth/register', { ...data, code: latestCode(data.email) }, status, 'POST', extra)
  }
  return { client, restart, server, dbPath, mail, latestCode, register }
}

const user = { username: '小行星', email: 'planet@example.org', password: 'Password-1' }
const second = { username: 'User2', email: 'user2@example.org', password: 'Password-1' }

test('账号安全、IP 来源、跨设备退出、封禁、会员调整和文风隔离',async t=>{
  const {client,register}=await setup(t)
  const a=client(),b=client(),admin=client(true)
  await register(a,user,200,{'x-real-ip':'192.0.2.101','cf-connecting-ip':'192.0.2.101'})
  await b('auth/login',user)
  const entry=(await admin('admin/users')).users[0]
  const userId=entry.id
  assert.equal(entry.registerIp,'127.0.0.1')
  assert.equal(entry.email,user.email)
  assert.ok(entry.emailVerifiedAt)
  assert.equal(entry.sessions,2)
  assert.equal(entry.bookCount,0)
  assert.equal(entry.points,0)
  await a('admin/events',undefined,401)
  await a('admin/users/manage',{action:'disable',userId,reason:'无权操作'},401)
  await a('auth/logout',{},401,'POST',{'x-xinggui-user':'another'})
  await a('auth/revoke',{})
  await b('account',undefined,401)
  await b('auth/login',user)
  await a('auth/password',{current:'wrong',password:'new-secret'},400)
  await a('auth/password',{current:user.password,password:'new-secret'})
  await b('account',undefined,401)
  await b('auth/login',user,401)
  await a('styles',{name:'功夫',genre:'武侠',description:'短句',example:''})
  await register(b,second)
  assert.deepEqual((await b('styles')).styles,[])
  assert.equal((await a('styles')).styles.length,1)
  const manage=(action,days)=>admin('admin/users/manage',{userId,action,days,reason:'审核'})
  await manage('membership',30)
  assert.ok(Date.parse((await a('account')).memberUntil)>Date.now()+29*86400000)
  await manage('disable')
  await a('account',undefined,401)
  const changed={...user,password:'new-secret'}
  await a('auth/login',changed,403)
  await manage('enable')
  await a('auth/login',changed)
  assert.ok((await a('security')).events.every(e=>e.userId===userId&&!e.detail))
  assert.equal((await admin('admin/events?userId='+userId)).events.filter(e=>e.action==='停用账户').length,1)
  await manage('logout')
  await a('account',undefined,401)
  await b('account')
})

test('注册登录限速、密码校验、会话轮换与跨标签用户保护', async t => {
  const { client, restart, dbPath, latestCode } = await setup(t)
  const a = client()
  const b = client()
  assert.deepEqual(await a('session'), { required: true, username: null, email: null })
  for (const route of ['books','account','models','rankings','admin/state','admin/users']) await a(route, undefined, 401)
  await a('auth/email-code', { email: user.email })
  await a('auth/register', { ...user, password: 'bad', code: latestCode(user.email) }, 400)
  assert.equal((await a('auth/register', { ...user, code: latestCode(user.email) })).username, user.username)
  await a('account', undefined, 401, 'GET', { 'x-xinggui-user': 'other' })
  await a('account', undefined, 200, 'GET', { 'x-xinggui-user': encodeURIComponent(user.username) })
  await b('auth/register', user, 409)
  await b('auth/login', { ...user, password: 'incorrect' }, 401)
  await b('account', undefined, 401)
  await restart()
  assert.equal((await a('session')).username, user.username)
  assert.equal((await a('session')).email, user.email)
  await a('auth/logout', {})
  assert.equal((await a('session')).username, null)
  assert.equal((await b('auth/login', user)).username, user.username)
  await a('auth/email-code', { email: second.email })
  await a('auth/register', { ...second, code: latestCode(second.email) })
  const db = new DatabaseSync(dbPath)
  try {
    const records = db.prepare('SELECT salt,passwordHash FROM account WHERE id>1').all()
    assert.notDeepEqual(records[0].salt, records[1].salt)
    assert.notDeepEqual(records[0].passwordHash, records[1].passwordHash)
    db.exec('UPDATE sessions SET expiresAt=1')
  } finally { db.close() }
  await b('books', undefined, 401)
  for (let i = 0; i < 4; i++) await a('auth/register', {}, 400)
  await a('auth/register', {}, 429)
  for (let i = 0; i < 19; i++) await a('auth/login', {}, 400)
  await a('auth/login', {}, 429)
})

test('隔离同名书籍和账单，跨用户不可重复核销，管理端按用户名调账', async t => {
  const { client, restart, register } = await setup(t, { legacy: true })
  const a = client(), b = client(), admin = client(true)
  await register(a, user)
  await register(b, second)
  const { users } = await admin('admin/users')
  assert.equal(users.length, 2)
  assert.equal(users[0].username, user.username)
  assert.equal(users[0].points, 0)
  assert.ok(!('passwordHash' in users[0]))
  const { id } = users[0]
  assert.deepEqual(await a('books'), { initialized: false, books: [] })
  await a('books/same', { id: 'same', title: '甲书', updatedAt: 2 }, 200, 'PUT')
  await b('books/same', { id: 'same', title: '乙书', updatedAt: 2 }, 200, 'PUT')
  assert.equal((await a('books')).books[0].title, '甲书')
  await a('books/same', undefined, 200, 'DELETE')
  assert.equal((await b('books')).books[0].title, '乙书')
  await a('account', { name: '昵称' }, 200, 'PATCH')
  await admin('admin/settings', { shopUrl: 'https://example.org/store' })
  const { codes } = await admin('admin/codes', { points: 5, days: 30, count: 1 })
  await a('redeem', { code: codes[0] })
  await b('redeem', { code: codes[0] }, 409)
  await admin('admin/points', { userId: id, delta: 5, reason: '活动' })
  await admin('admin/points', { userId: 999, delta: 10, reason: '错误编号' }, 404)
  const state = await admin('admin/state?userId=' + id)
  assert.deepEqual(state.account, await a('account'))
  assert.equal(state.codes[0].userId, id)
  assert.equal(state.account.name, '昵称')
  assert.equal(state.account.history.length, 2)
  assert.equal(state.account.points, 10)
  assert.ok(state.account.memberUntil)
  assert.deepEqual(await b('account'), { name: 'User2', points: 0, history: [], memberUntil: null, shopUrl: 'https://example.org/store' })
  await restart(false)
  assert.deepEqual(await b('session'), { required: false, username: null, email: null })
  const local = await a('account')
  assert.equal(local.points, 35)
  assert.equal(local.history[0].reason, '之前的记录')
  assert.equal((await b('books')).books[0].title, '旧书')
  assert.deepEqual(await admin('admin/users'), { users: [] })
})

test('HTTPS 反代校验 Host 和 Origin，使用 Secure cookie', async t => {
  const origin = 'https://writer.example.org'
  const { server, latestCode } = await setup(t, { origin })
  const invoke = (path, body, headers = {}) => new Promise((resolve, reject) => {
    const payload = JSON.stringify(body)
    const req = httpRequest({
      hostname: '127.0.0.1', port: server.address().port, method: 'POST', path: '/api/' + path,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), host: 'writer.example.org', origin, ...headers }
    }, res => {
      res.resume()
      res.once('end', () => resolve(res))
    })
    req.once('error', reject)
    req.end(payload)
  })
  assert.equal((await invoke('auth/email-code', { email: user.email }, { origin: 'https://other.example.org' })).statusCode, 403)
  assert.equal((await invoke('auth/email-code', { email: user.email }, { host: 'other.example.org' })).statusCode, 403)
  assert.equal((await invoke('auth/email-code', { email: user.email })).statusCode, 200)
  const code = latestCode(user.email)
  assert.equal((await invoke('auth/register', { ...user, code }, { origin: 'https://other.example.org' })).statusCode, 403)
  assert.equal((await invoke('auth/register', { ...user, code }, { host: 'other.example.org' })).statusCode, 403)
  const result = await invoke('auth/register', { ...user, code })
  assert.equal(result.statusCode, 200)
  assert.match(result.headers['set-cookie'][0], /^__Host-xinggui=.*; Secure$/)
})

test('两位作者同时使用共享渠道，按各自用量独立扣分', async t => {
  const { client, register } = await setup(t)
  const a = client(), b = client(), admin = client(true)
  await register(a, user)
  await register(b, second)
  const { users } = await admin('admin/users')
  const mock = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const tokens = Number(JSON.parse(Buffer.concat(chunks).toString()).messages[0].content)
    // Return the second writer's request first.
    if (tokens === 1000) await new Promise(done => setTimeout(done, 70))
    res.end(JSON.stringify({ choices: [{ message: { content: '雪落' } }], usage: { total_tokens: tokens } }))
  })
  await new Promise(done => mock.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => {
    mock.close(done)
    mock.closeAllConnections()
  }))
  await admin('admin/channel', {
    name: '渠道', provider: '本机', baseUrl: 'http://127.0.0.1:' + mock.address().port,
    enabled: true, models: [{ name: 'chat', enabled: true, kind: 'chat', rate: 3 }]
  })
  const ask = (client, content, status = 200) => client('chat', { messages: [{ role: 'user', content }] }, status)
  await ask(a, '1000', 402)
  for (const account of users) await admin('admin/points', { userId: account.id, delta: 20, reason: '赠送' })
  await Promise.all([ask(a, '1000'), ask(b, '2000')])
  assert.equal((await a('account')).points, 17)
  assert.equal((await b('account')).points, 14)
  assert.equal((await admin('admin/state')).account.points, 0)
})
