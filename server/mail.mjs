import nodemailer from 'nodemailer'
import { randomInt, randomBytes, createHmac, timingSafeEqual } from 'node:crypto'
import { ensure } from './core.mjs'

function mailbox(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  const [name, domain] = email.split('@')
  ensure(email.length <= 254 && name.length <= 64 && domain &&
    /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(email),
    '请输入有效邮箱')
  return email
}

export function smtp(env = process.env) {
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASS: pass, SMTP_FROM: from, SMTP_PORT: port = '465' } = env
  if (![host,user,pass,from,env.SMTP_PORT].some(v => v !== undefined)) return null
  ensure(host && user && pass && ['465','587'].includes(port), '请完整配置 SMTP_HOST、SMTP_USER、SMTP_PASS 和端口 465 或 587')
  const sender = mailbox(from || user)
  const transport = nodemailer.createTransport({
    host, port: Number(port), secure: port === '465', requireTLS: true,
    auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000
  })
  return async (to, code) => {
    await transport.sendMail({
      from: { name: '星轨写作', address: sender }, to,
      subject: '星轨写作 · 注册验证码',
      text: '你的注册验证码为 ' + code + '，5 分钟内有效，请勿转发。如非本人操作，请忽略本邮件。'
    })
  }
}

export class RegistrationMail {
  constructor(db, send, now = Date.now) {
    this.send = send
    this.now = now
    this.pending = new Map()
    this.key = randomBytes(32)
    db.exec('CREATE TABLE IF NOT EXISTS verifiedMail (email TEXT PRIMARY KEY, userId INTEGER UNIQUE NOT NULL REFERENCES account(id) ON DELETE CASCADE)')
    this.bind = db.prepare('INSERT INTO verifiedMail(email,userId) VALUES(?,?) ON CONFLICT(email) DO NOTHING')
  }

  digest(email, code) {
    return createHmac('sha256', this.key).update(email + ':' + code).digest()
  }

  async issue(value) {
    const email = mailbox(value)
    const now = this.now()
    for (const [address, row] of this.pending) if (row.expires <= now) this.pending.delete(address)
    const prior = this.pending.get(email)
    ensure(!prior || (prior.ready && now >= prior.retry), '请稍后再获取验证码', 429)
    const code = String(randomInt(1000000)).padStart(6, '0')
    const row = { digest: this.digest(email, code), retry: now + 60000, expires: now + 300000, attempts: 5 }
    this.pending.set(email, row)
    try {
      await this.send(email, code)
      row.ready = true
      return { ok: true }
    } catch {
      if (this.pending.get(email) === row) this.pending.delete(email)
      ensure(false, '验证码发送失败，请稍后重试或联系管理员', 503)
    }
  }

  // Called synchronously inside the account creation transaction.
  verify(input, id) {
    const email = mailbox(input.email)
    const row = this.pending.get(email)
    ensure(row?.ready && row.expires > this.now() && row.attempts-- > 0 &&
      typeof input.code === 'string' && /^\d{6}$/.test(input.code) &&
      timingSafeEqual(row.digest, this.digest(email, input.code)), '验证码错误或已失效')
    ensure(this.bind.run(email, id).changes, '该邮箱已注册，请直接登录', 409)
    row.attempts = 0
  }
}
