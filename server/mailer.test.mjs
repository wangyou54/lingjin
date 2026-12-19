import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { startServer } from './index.mjs'
import { QQ_SMTP, createMailer, smtpSettings, smtpTransportOptions, verificationMail } from './mailer.mjs'

test('验证邮件包含用途、验证码、有效期和异地登录来源 IP', () => {
  const register = verificationMail({ to: 'a@example.org', purpose: 'register', code: '012345', expiresIn: 300 })
  assert.equal(register.to, 'a@example.org')
  assert.match(register.subject, /注册邮箱验证码/)
  assert.ok(register.text.includes('012345'))
  assert.ok(register.text.includes('5 分钟'))
  assert.ok(!register.text.includes('来源 IP'))
  assert.ok(register.html.includes('012345'))

  const login = verificationMail({ to: 'a@example.org', purpose: 'login', code: '654321', ip: '203.0.113.9', expiresIn: 300 })
  assert.match(login.subject, /异地登录验证码/)
  assert.ok(login.text.includes('203.0.113.9'))
  assert.ok(login.html.includes('203.0.113.9'))
  assert.ok(login.text.includes('如非本人操作'))

  const bind = verificationMail({ to: 'b@example.org', purpose: 'bind', code: '111222' })
  assert.match(bind.subject, /绑定邮箱验证码/)
  assert.ok(!bind.text.includes('来源 IP'))
  assert.ok(bind.text.includes('5 分钟内有效'))
})

test('QQ 邮箱预设：smtp.qq.com:465、SSL 隐式加密、TLS 1.2 最低版本', () => {
  assert.deepEqual(QQ_SMTP, { host: 'smtp.qq.com', port: 465, secure: true, tlsMinVersion: 'TLSv1.2' })
  const smtp = smtpSettings({
    env: { XIAOS_MAIL_MODE: 'qq', QQ_EMAIL: ' 123456789@qq.com ', QQ_AUTH_CODE: 'auth-code-from-qq-mail' }
  })
  assert.deepEqual(smtp, {
    host: 'smtp.qq.com', port: 465, secure: true, user: '123456789@qq.com', pass: 'auth-code-from-qq-mail',
    from: '123456789@qq.com', qq: true
  })
  const options = smtpTransportOptions(smtp)
  assert.equal(options.host, 'smtp.qq.com')
  assert.equal(options.port, 465)
  assert.equal(options.secure, true)
  assert.deepEqual(options.auth, { user: '123456789@qq.com', pass: 'auth-code-from-qq-mail' })
  assert.deepEqual(options.tls, { minVersion: 'TLSv1.2', servername: 'smtp.qq.com' })
  assert.equal(options.connectionTimeout, 15_000)
})

test('QQ 模式也读取 SMTP_USER/SMTP_PASS 别名，并支持显示名发件人', () => {
  const alias = smtpSettings({
    env: { QQ_EMAIL: 'sender@qq.com', QQ_AUTH_CODE: 'qq-code' },
    host: 'smtp.qq.com', user: 'sender@qq.com', pass: 'smtp-code', from: '星轨写作 <sender@qq.com>'
  })
  assert.equal(alias.pass, 'smtp-code')
  assert.equal(alias.from, '星轨写作 <sender@qq.com>')

  const genericWithQqHost = smtpSettings({
    env: { XIAOS_MAIL_MODE: 'smtp', SMTP_HOST: 'smtp.qq.com', SMTP_PORT: '587', SMTP_SECURE: 'false', SMTP_USER: '123@foxmail.com', SMTP_PASS: 'code' }
  })
  assert.equal(genericWithQqHost.port, 465)
  assert.equal(genericWithQqHost.secure, true)
  assert.equal(genericWithQqHost.qq, true)

  const enterprise = smtpSettings({
    env: { SMTP_HOST: 'smtp.exmail.qq.com', SMTP_USER: 'writer@corp.example.com', SMTP_PASS: 'code', MAIL_FROM: '星轨 <writer@corp.example.com>' }
  })
  assert.equal(enterprise.qq, true)
  assert.equal(enterprise.port, 465)
  assert.equal(enterprise.from, '星轨 <writer@corp.example.com>')
})

test('QQ 配置校验：缺少账号或授权码、地址无效、发件人与账号不一致都会明确报错', () => {
  assert.throws(() => smtpSettings({ env: { XIAOS_MAIL_MODE: 'qq' } }), /缺少 QQ_EMAIL/)
  assert.throws(() => smtpSettings({ env: { XIAOS_MAIL_MODE: 'qq', QQ_EMAIL: '123456789@qq.com' } }), /缺少 QQ_AUTH_CODE/)
  assert.throws(() => smtpSettings({ env: { XIAOS_MAIL_MODE: 'qq', QQ_EMAIL: 'not-an-email', QQ_AUTH_CODE: 'x' } }), /完整邮箱地址/)
  assert.throws(() => smtpSettings({ env: { XIAOS_MAIL_MODE: 'qq', QQ_EMAIL: '123456789@qq.com', QQ_AUTH_CODE: 'x', MAIL_FROM: 'other@qq.com' } }), /发件邮箱须与 QQ 邮箱账号一致/)
  assert.throws(() => createMailer({ mode: '', env: { NODE_ENV: 'production' } }), /QQ_EMAIL/)
})

test('QQ 邮箱通过 nodemailer 配置发送真实验证码邮件，失败时附带授权码提示', async () => {
  const calls = []
  const sent = []
  const mailer = createMailer({
    mode: 'qq',
    env: {
      XIAOS_MAIL_MODE: 'qq',
      QQ_EMAIL: '123456789@qq.com',
      QQ_AUTH_CODE: 'auth-code',
      MAIL_FROM: '星轨写作 <123456789@qq.com>'
    },
    transportFactory(options) {
      calls.push(options)
      return {
        async verify() {},
        async sendMail(message) { sent.push(message) }
      }
    }
  })
  assert.equal(mailer.mode, 'qq')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].host, 'smtp.qq.com')
  assert.equal(calls[0].port, 465)
  assert.equal(calls[0].secure, true)
  assert.equal(calls[0].tls.minVersion, 'TLSv1.2')
  await mailer.verify()
  const message = verificationMail({ to: 'reader@example.org', purpose: 'register', code: '246810' })
  await mailer.send(message)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].from, '星轨写作 <123456789@qq.com>')
  assert.equal(sent[0].to, 'reader@example.org')
  assert.match(sent[0].subject, /注册邮箱验证码/)
  assert.ok(sent[0].text.includes('246810'))
  assert.ok(sent[0].html.includes('246810'))

  const failing = createMailer({
    mode: 'qq',
    env: { XIAOS_MAIL_MODE: 'qq', QQ_EMAIL: '123456789@qq.com', QQ_AUTH_CODE: 'bad-code' },
    transportFactory() {
      return {
        async verify() { throw Object.assign(new Error('Invalid login'), { code: 'EAUTH' }) },
        async sendMail() { throw Object.assign(new Error('Invalid login'), { code: 'EAUTH' }) }
      }
    }
  })
  await assert.rejects(failing.verify(), /SMTP 邮件服务连接失败（smtp\.qq\.com:465）：EAUTH；请确认 QQ 邮箱已开启 POP3\/SMTP 服务，并使用 QQ 邮箱「授权码」而不是 QQ 密码登录/)
  await assert.rejects(failing.send(message), /邮件发送失败（smtp\.qq\.com:465）：EAUTH；请确认 QQ 邮箱已开启/)
})

test('生产环境未配置邮件服务时拒绝静默降级，开发模式可写入本地发件箱', async t => {
  assert.throws(() => createMailer({ mode: '', dataDir: process.cwd(), env: { NODE_ENV: 'production' } }), /未配置邮件服务/)
  assert.throws(() => createMailer({ mode: 'unknown', env: {} }), /未配置邮件服务/)
  assert.throws(() => createMailer({ mode: 'smtp', env: {} }), /SMTP 配置不完整：缺少 SMTP_HOST/)
  assert.throws(() => createMailer({ mode: 'smtp', env: { SMTP_HOST: 'smtp.example.org', SMTP_PORT: '25', SMTP_USER: 'u' } }), /SMTP_PASS/)
  assert.throws(() => createMailer({ mode: 'smtp', env: { SMTP_HOST: 'smtp.example.org', SMTP_PORT: '99999', MAIL_FROM: 'a@example.org' } }), /SMTP_PORT/)

  const dataDir = await mkdtemp(join(tmpdir(), 'xinggui-outbox-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const mailer = createMailer({ mode: '', dataDir, env: { NODE_ENV: 'development' } })
  assert.equal(mailer.mode, 'file')
  await mailer.send(verificationMail({ to: 'dev@example.org', purpose: 'register', code: '123456' }))
  const files = await readdir(join(dataDir, 'mail-outbox'))
  assert.equal(files.length, 1)
  const saved = JSON.parse(await readFile(join(dataDir, 'mail-outbox', files[0]), 'utf8'))
  assert.equal(saved.to, 'dev@example.org')
  assert.ok(saved.text.includes('123456'))
})

test('邮件投递失败返回 503 且不留下冷却或可用验证码，恢复后可立即重试', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'xinggui-flaky-'))
  const messages = []
  let failing = true
  const mailer = {
    mode: 'flaky',
    async verify() {},
    async send(mail) {
      if (failing) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
      messages.push(mail)
    }
  }
  const server = await startServer({ port: 0, dataDir, adminPassword: 'test', mailer })
  t.after(async () => {
    await new Promise(resolve => {
      server.close(resolve)
      server.closeAllConnections()
    })
    await rm(dataDir, { recursive: true, force: true })
  })
  const post = async (path, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
    return { status: response.status, value: await response.json(), cookie: response.headers.get('set-cookie') }
  }
  const email = 'flaky@example.org'
  const failed = await post('auth/email-code', { email })
  assert.equal(failed.status, 503)
  assert.equal(failed.value.error, '验证邮件发送失败，请稍后重试或联系管理员')
  assert.equal(messages.length, 0)

  failing = false
  const retried = await post('auth/email-code', { email })
  assert.equal(retried.status, 200)
  assert.equal(retried.value.sent, true)
  assert.equal(messages.length, 1)
  const code = messages[0].text.match(/邮箱验证码为：(\d{6})/)[1]
  const registered = await post('auth/register', { username: 'Flaky', email, password: 'Password-1', code })
  assert.equal(registered.status, 200)
  assert.equal(registered.value.email, email)
  assert.ok(registered.cookie)
})
