import { createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { promisify } from 'node:util'
import { ApiError, ensure, integer, string } from './core.mjs'
import { verificationMail } from './mailer.mjs'

const derive = promisify(scrypt)
const hashToken = token => createHash('sha256').update(token).digest()
const sessionLifetime = 7 * 24 * 3600
const emailCodeLifetime = 5 * 60
const emailCooldown = 60
const maxEmailAttempts = 5
const emailPattern = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,63}$/
const usernamePattern = /^[\p{Script=Han}A-Za-z0-9_.-]+$/u
const derivePassword = (password, salt) => derive(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 })
const codeError = () => new ApiError(400, '邮箱验证码错误或已过期，请重新获取')

export class Auth {
  constructor(store, required, origin, mailer = null) {
    this.store = store
    this.required = required
    this.origin = origin
    this.mailer = mailer
    this.cookie = origin ? '__Host-xinggui' : 'xinggui-session'
    this.windows = new Map()
    this.adminSessions = new Map()
    this.activeJobs = new Set()
    this.active = 0
  }

  checkOrigin(req) {
    const { host, origin } = req.headers
    if (this.origin) {
      ensure(host === this.origin.host && (!origin || origin === this.origin.origin), '拒绝非受信任来源', 403)
    } else {
      ensure(/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(host ?? ''), '未授权的访问地址', 403)
      if (origin) {
        const url = URL.parse(origin)
        ensure(url && ['http:', 'https:'].includes(url.protocol) && url.host === host, '禁止跨站访问', 403)
      }
    }
  }

  address(req) {
    const value = req.headers[this.origin?.hostname?.endsWith('.trycloudflare.com') ? 'cf-connecting-ip' : 'x-real-ip']
    return this.origin && req.socket.remoteAddress === '127.0.0.1' && typeof value === 'string' && isIP(value)
      ? value : req.socket.remoteAddress
  }

  async changePassword(req, store, { current, password }, res) {
    this.limit('password:' + store.userId, 5)
    ensure(typeof current === 'string' && current.length <= 128 && typeof password === 'string' && password.length >= 8 && password.length <= 128, '新密码须为 8 至 128 位')
    ensure(current !== password, '新密码不能与旧密码相同')
    const row = store.db.prepare('SELECT salt,passwordHash FROM account WHERE id=?').get(store.userId)
    ensure(this.active < 4, '服务繁忙，请稍后再试', 429)
    this.active++
    try {
      ensure(timingSafeEqual(await derivePassword(current, row.salt), row.passwordHash), '当前密码错误', 400)
      const salt = randomBytes(16), hash = await derivePassword(password, salt)
      const fresh=randomBytes(32).toString('base64url')
      store.transaction(() => {
        ensure(this.session(req)?.id === store.userId, '会话已失效', 401)
        ensure(store.db.prepare('UPDATE account SET salt=?,passwordHash=? WHERE id=? AND passwordHash=?').run(salt, hash, store.userId, row.passwordHash).changes, '密码已变更，请重新登录', 409)
        this.invalidateLoginChallenges(store.userId)
        this.revokeOthers(req, store, '修改密码')
        store.db.prepare('UPDATE sessions SET digest=?,expiresAt=? WHERE digest=? AND userId=?').run(hashToken(fresh),Date.now()+sessionLifetime*1000,this.token(req),store.userId)
      })
      this.setCookie(res,fresh)
      return { ok: true }
    } finally { this.active-- }
  }

  revokeOthers(req, store, action = '退出其他设备') {
    store.db.prepare('DELETE FROM sessions WHERE userId=? AND digest<>?').run(store.userId, this.token(req))
    store.event(action, this.address(req))
    return { ok: true }
  }

  limit(key, max, message = '操作过于频繁，请一分钟后再试') {
    const now = Date.now()
    let window = this.windows.get(key)
    if (!window || window.until <= now) {
      if (this.windows.size >= 5000) {
        for (const [name, item] of this.windows) if (item.until <= now) this.windows.delete(name)
        ensure(this.windows.size < 5000, '请求过多，请稍后再试', 429)
      }
      window = { count: 0, until: now + 60_000 }
      this.windows.set(key, window)
    }
    ensure(++window.count <= max, message, 429)
  }

  token(req) {
    const prefix = this.cookie + '='
    const pair = req.headers.cookie?.split(/;\s*/).find(item => item.startsWith(prefix))
    const token = pair?.slice(prefix.length)
    return token && /^[\w-]{43}$/.test(token) ? hashToken(token) : null
  }

  session(req) {
    if (!this.required) return null
    const hash = this.token(req)
    return hash && this.store.db.prepare(`
      SELECT account.id,username,email FROM sessions JOIN account ON account.id=sessions.userId
      WHERE digest=? AND expiresAt>? AND account.id>1 AND disabled=0
    `).get(hash, Date.now())
  }

  describe(session) {
    return { required: this.required, username: session?.username ?? null, email: session?.email ?? null }
  }

  userStore(req) {
    if (!this.required) return this.store
    const session = this.session(req)
    ensure(session, '请登录后继续', 401)
    const expected = req.headers['x-xinggui-user']
    ensure(expected === undefined || expected === encodeURIComponent(session.username), '账户已切换，请刷新后重新登录', 401)
    return this.store.forUser(session.id)
  }

  adminStore(id) {
    if (id == null) return this.store
    ensure(this.required, '未启用账户服务', 400)
    return this.store.forUser(id)
  }

  setCookie(res, token = '') {
    const attributes = ['Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=' + (token ? sessionLifetime : 0)]
    if (this.origin) attributes.push('Secure')
    res.setHeader('Set-Cookie', [this.cookie + '=' + token, ...attributes].join('; '))
  }

  logout(req, res) {
    const session = this.session(req)
    if (session) this.userStore(req).event('退出登录', this.address(req))
    const token = this.token(req)
    if (token) this.store.db.prepare('DELETE FROM sessions WHERE digest=?').run(token)
    this.setCookie(res)
    return this.describe(null)
  }

  // ---- Email verification -------------------------------------------------

  normalizeEmail(value) {
    ensure(typeof value === 'string', '请输入有效的邮箱地址')
    const email = value.trim().toLowerCase()
    ensure(email.length >= 5 && email.length <= 254, '请输入有效的邮箱地址')
    const at = email.lastIndexOf('@')
    const local = at > 0 ? email.slice(0, at) : ''
    ensure(local.length >= 1 && local.length <= 64 && !local.startsWith('.') && !local.endsWith('.') && !local.includes('..'), '请输入有效的邮箱地址')
    ensure(emailPattern.test(email), '请输入有效的邮箱地址')
    return email
  }

  maskEmail(email) {
    const [local, domain] = email.split('@')
    return local.slice(0, 1) + '***@' + domain
  }

  validUsername(value) {
    const username = string(value, '用户名', 32, 3)
    ensure(usernamePattern.test(username), '用户名仅支持汉字、英文字母、数字、点、下划线和连字符')
    return username
  }

  validPassword(value) {
    ensure(typeof value === 'string' && value.length >= 8 && value.length <= 128, '密码长度须为 8 至 128 个字符')
    return value
  }

  accountByEmail(email) {
    return this.store.db.prepare('SELECT id,username,email,salt,passwordHash,disabled,loginIp,registerIp FROM account WHERE email=?').get(email)
  }

  codeDigest(email, purpose, code) {
    return createHmac('sha256', this.store.key).update(`${purpose}\n${email}\n${code}`).digest()
  }

  latestCode(email, purpose) {
    return this.store.db.prepare('SELECT * FROM email_codes WHERE email=? AND purpose=? ORDER BY id DESC LIMIT 1').get(email, purpose)
  }

  ensureCooldown(row) {
    const wait = row ? Math.ceil((row.createdAt + emailCooldown * 1000 - Date.now()) / 1000) : 0
    ensure(wait <= 0, `验证码发送过于频繁，请 ${Math.max(wait, 1)} 秒后重试`, 429)
  }

  issueCode(email, purpose, address, challenge = null) {
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0')
    const now = Date.now()
    this.store.transaction(() => {
      const db = this.store.db
      db.prepare('UPDATE email_codes SET consumedAt=? WHERE email=? AND purpose=? AND consumedAt IS NULL').run(now, email, purpose)
      db.prepare('DELETE FROM email_codes WHERE expiresAt<?').run(now - 86400 * 1000)
      db.prepare(`INSERT INTO email_codes(email,purpose,challenge,digest,expiresAt,attempts,createdAt,consumedAt,ip)
        VALUES(?,?,?,?,?,0,?,NULL,?)`).run(email, purpose, challenge, this.codeDigest(email, purpose, code), now + emailCodeLifetime * 1000, now, address)
    })
    return code
  }

  async deliver(email, purpose, address, challenge = null) {
    ensure(this.mailer, '邮件服务尚未配置，请联系管理员', 503)
    const code = this.issueCode(email, purpose, address, challenge)
    try {
      await this.mailer.send(verificationMail({ to: email, purpose, code, ip: purpose === 'login' ? address : '', expiresIn: emailCodeLifetime }))
    } catch (error) {
      // Delivery failed: no usable code should remain, and no cooldown should block an immediate retry.
      this.store.db.prepare('DELETE FROM email_codes WHERE email=? AND purpose=? AND digest=? AND consumedAt IS NULL').run(email, purpose, this.codeDigest(email,purpose,code))
      if (error instanceof ApiError) throw error
      console.error('验证邮件发送失败', error?.code || error?.name || error?.message)
      throw new ApiError(503, '验证邮件发送失败，请稍后重试或联系管理员')
    }
  }

  verifyCode({ email, purpose, challenge = null, code, address = '', userId = null, failureAction = '' }) {
    const db = this.store.db
    const row = challenge
      ? db.prepare("SELECT * FROM email_codes WHERE challenge=? AND purpose='login'").get(challenge)
      : db.prepare('SELECT * FROM email_codes WHERE email=? AND purpose=? ORDER BY id DESC LIMIT 1').get(email, purpose)
    const now = Date.now()
    if (!row || row.consumedAt || row.expiresAt <= now || row.attempts >= maxEmailAttempts) throw codeError()
    const supplied = typeof code === 'string' ? code.trim() : ''
    const matches = /^\d{6}$/.test(supplied) && timingSafeEqual(row.digest, this.codeDigest(row.email, row.purpose, supplied))
    if (!matches) {
      db.prepare('UPDATE email_codes SET attempts=attempts+1, consumedAt=CASE WHEN attempts+1>=? THEN ? ELSE consumedAt END WHERE id=?')
        .run(maxEmailAttempts, now, row.id)
      if (failureAction && userId) this.store.forUser(userId).event(failureAction, address)
      throw codeError()
    }
    return row
  }

  consumeEmailCode(row) {
    const now = Date.now()
    const changes = this.store.db.prepare('UPDATE email_codes SET consumedAt=? WHERE id=? AND consumedAt IS NULL AND expiresAt>?').run(now, row.id, now).changes
    ensure(changes === 1, '邮箱验证码错误或已过期，请重新获取')
  }

  invalidateLoginChallenges(userId) {
    const email = this.store.db.prepare('SELECT email FROM account WHERE id=?').get(userId)?.email
    if (email) this.store.db.prepare("UPDATE email_codes SET consumedAt=? WHERE email=? AND purpose IN ('login','reset') AND consumedAt IS NULL").run(Date.now(), email)
  }

  requestReset(req, input) {
    ensure(this.required, '未启用账户服务')
    const email = this.normalizeEmail(input.email)
    const address = this.address(req)
    this.limit('reset-ip:' + address, 6)
    this.limit('reset-to:' + email, 4)
    this.limit('reset-global', 60)
    const account = this.accountByEmail(email)
    const previous = this.latestCode(email, 'reset')
    // Keep SMTP response time and account eligibility out of the public response.
    if (account && !account.disabled && (!previous || previous.createdAt + emailCooldown * 1000 <= Date.now())) {
      void this.deliver(email, 'reset', address).catch(() => {
        console.error('重置密码邮件未送达，请检查发信配置')
      })
    }
    return { accepted: true, cooldown: emailCooldown, expiresIn: emailCodeLifetime }
  }

  async resetPassword(req, input) {
    ensure(this.required, '未启用账户服务')
    const address = this.address(req)
    this.limit('reset-verify:' + address, 15)
    const email = this.normalizeEmail(input.email)
    const password = this.validPassword(input.password)
    const row = this.verifyCode({ email, purpose: 'reset', code: input.code })
    const account = this.accountByEmail(email)
    if (!account || account.disabled) throw codeError()
    ensure(this.active < 4, '服务繁忙，请稍后再试', 429)
    this.active++
    try {
      ensure(!timingSafeEqual(await derivePassword(password, account.salt), account.passwordHash), '新密码不能与原密码相同')
      const salt = randomBytes(16)
      const hash = await derivePassword(password, salt)
      this.store.transaction(() => {
        this.consumeEmailCode(row)
        const db = this.store.db
        const changed = db.prepare('UPDATE account SET salt=?,passwordHash=? WHERE id=? AND email=? AND passwordHash=? AND disabled=0')
          .run(salt, hash, account.id, email, account.passwordHash)
        if (!changed.changes) throw codeError()
        this.invalidateLoginChallenges(account.id)
        db.prepare('DELETE FROM sessions WHERE userId=?').run(account.id)
        this.store.forUser(account.id).event('邮箱重置密码', address)
      })
      return { ok: true }
    } finally { this.active-- }
  }

  async requestRegisterCode(req, input) {
    ensure(this.required, '未启用账户服务', 400)
    const address = this.address(req)
    this.limit('mail-ip:' + address, 20)
    const email = this.normalizeEmail(input.email)
    this.limit('mail-to:' + email, 5)
    ensure(!this.accountByEmail(email), '该邮箱已注册，请直接登录', 409)
    this.ensureCooldown(this.latestCode(email, 'register'))
    await this.deliver(email, 'register', address)
    return { sent: true, maskedEmail: this.maskEmail(email), expiresIn: emailCodeLifetime, cooldown: emailCooldown }
  }

  async register(req, res, input) {
    ensure(this.required, '未启用账户服务', 400)
    const address = this.address(req)
    this.limit('register:' + address, 5)
    const username = this.validUsername(input.username)
    const password = this.validPassword(input.password)
    const email = this.normalizeEmail(input.email)
    this.limit('name:' + username.toLowerCase(), 8)
    ensure(this.active < 4, '登录服务繁忙，请稍后再试', 429)

    const db = this.store.db
    ensure(!this.accountByEmail(email), '该邮箱已注册，请直接登录', 409)
    const row = this.verifyCode({ email, purpose: 'register', code: input.code, address })

    const salt = randomBytes(16)
    let passwordHash
    this.active++
    try {
      passwordHash = await derivePassword(password, salt)
    } finally { this.active-- }

    const token = randomBytes(32).toString('base64url')
    const user = this.store.transaction(() => {
      const now = Date.now()
      const fresh = db.prepare('SELECT * FROM email_codes WHERE id=?').get(row.id)
      ensure(fresh && !fresh.consumedAt && fresh.expiresAt > now, '邮箱验证码错误或已过期，请重新获取')
      this.consumeEmailCode(fresh)
      ensure(!this.accountByEmail(email), '该邮箱已注册，请直接登录', 409)
      const account = db.prepare(`
        INSERT INTO account(username,name,salt,passwordHash,points,shopUrl,registeredAt,registerIp,email,emailVerifiedAt)
        VALUES(?,?,?,?,0,'',?,?,?,?)
        ON CONFLICT(username) DO NOTHING RETURNING id,username,email
      `).get(username, username, salt, passwordHash, new Date(now).toISOString(), address, email, new Date(now).toISOString())
      ensure(account, '用户名已被使用', 409)
      db.prepare('UPDATE account SET loginAt=?,loginIp=? WHERE id=?').run(new Date(now).toISOString(), address, account.id)
      this.store.forUser(account.id).event('注册', address)
      db.prepare('DELETE FROM sessions WHERE expiresAt<=? OR digest=?').run(now, this.token(req))
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hashToken(token), account.id, now + sessionLifetime * 1000)
      return account
    })
    this.setCookie(res, token)
    return this.describe(user)
  }

  completeLogin(req, res, account, address) {
    const token = randomBytes(32).toString('base64url')
    const now = Date.now()
    const user = this.store.transaction(() => {
      const db = this.store.db
      const latest = db.prepare('SELECT id,username,email,disabled,passwordHash FROM account WHERE id=?').get(account.id)
      ensure(latest, '账号不存在或已注销', 401)
      ensure(!latest.disabled, '账户已停用，请联系管理员', 403)
      ensure(timingSafeEqual(latest.passwordHash, account.passwordHash), '密码已变更，请重试', 401)
      db.prepare('UPDATE account SET loginAt=?,loginIp=? WHERE id=?').run(new Date(now).toISOString(), address, account.id)
      this.store.forUser(account.id).event('登录成功', address)
      db.prepare('DELETE FROM sessions WHERE expiresAt<=? OR digest=?').run(now, this.token(req))
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hashToken(token), account.id, now + sessionLifetime * 1000)
      return latest
    })
    this.setCookie(res, token)
    return this.describe(user)
  }

  async challengeLogin(req, account, address) {
    const now = Date.now()
    const existing = this.store.db.prepare(`
      SELECT * FROM email_codes WHERE email=? AND purpose='login' AND consumedAt IS NULL AND expiresAt>? ORDER BY id DESC LIMIT 1
    `).get(account.email, now)
    const maskedEmail = this.maskEmail(account.email)
    if (existing && existing.createdAt + emailCooldown * 1000 > now) {
      return {
        verificationRequired: true, challengeId: existing.challenge, maskedEmail,
        expiresIn: Math.max(1, Math.ceil((existing.expiresAt - now) / 1000)),
        cooldown: Math.ceil((existing.createdAt + emailCooldown * 1000 - now) / 1000)
      }
    }
    this.limit('mail-ip:' + address, 20)
    this.limit('mail-to:' + account.email, 5)
    const challenge = randomBytes(24).toString('base64url')
    await this.deliver(account.email, 'login', address, challenge)
    this.store.forUser(account.id).event('登录需邮箱验证', address)
    return { verificationRequired: true, challengeId: challenge, maskedEmail, expiresIn: emailCodeLifetime, cooldown: emailCooldown }
  }

  async login(req, res, input) {
    ensure(this.required, '未启用账户服务', 400)
    const address = this.address(req)
    this.limit('login:' + address, 20)
    const password = this.validPassword(input.password)
    const viaEmail = typeof input.email === 'string' && input.email.trim() !== ''
    let account
    if (viaEmail) {
      const email = this.normalizeEmail(input.email)
      this.limit('name:' + email, 8)
      account = this.accountByEmail(email)
    } else {
      const username = this.validUsername(input.username)
      this.limit('name:' + username.toLowerCase(), 8)
      account = this.store.db.prepare('SELECT id,username,email,salt,passwordHash,disabled,loginIp,registerIp FROM account WHERE username=?').get(username)
    }
    ensure(this.active < 4, '登录服务繁忙，请稍后再试', 429)

    const salt = account?.salt ?? randomBytes(16)
    let passwordHash
    this.active++
    try {
      // Use the same workload for unknown users and incorrect passwords.
      passwordHash = await derivePassword(password, salt)
    } finally { this.active-- }

    if (!account || !timingSafeEqual(account.passwordHash, passwordHash)) {
      if (account) this.store.forUser(account.id).event('登录失败', address)
      ensure(false, viaEmail ? '邮箱或密码错误' : '用户名或密码错误', 401)
    }
    // Verified accounts must use their registered email; username login only remains for
    // legacy accounts that have not bound an email yet.
    if (!viaEmail && account.email) ensure(false, '该账号已绑定邮箱，请使用注册邮箱登录', 400)
    ensure(!account.disabled, '账户已停用，请联系管理员', 403)
    if (!account.email) return this.completeLogin(req, res, account, address)

    const known = new Set([account.loginIp, account.registerIp].filter(Boolean))
    if (known.has(address)) return this.completeLogin(req, res, account, address)
    return this.challengeLogin(req, account, address)
  }

  async verifyLogin(req, res, input) {
    ensure(this.required, '未启用账户服务', 400)
    const address = this.address(req)
    this.limit('login-verify:' + address, 30)
    const challenge = typeof input.challengeId === 'string' ? input.challengeId.trim() : ''
    ensure(/^[\w-]{20,80}$/.test(challenge), '邮箱验证码错误或已过期，请重新获取')
    const db = this.store.db
    const account = this.accountByEmail(db.prepare("SELECT email FROM email_codes WHERE challenge=? AND purpose='login'").get(challenge)?.email ?? '')
    const row = this.verifyCode({ email: account?.email, purpose: 'login', challenge, code: input.code, address, userId: account?.id, failureAction: '登录验证失败' })
    ensure(account, '账号不存在或已注销', 401)
    ensure(!account.disabled, '账户已停用，请联系管理员', 403)
    const token = randomBytes(32).toString('base64url')
    const now = Date.now()
    const user = this.store.transaction(() => {
      const fresh = db.prepare('SELECT * FROM email_codes WHERE id=?').get(row.id)
      ensure(fresh && !fresh.consumedAt && fresh.expiresAt > now, '邮箱验证码错误或已过期，请重新获取')
      this.consumeEmailCode(fresh)
      db.prepare("UPDATE email_codes SET consumedAt=? WHERE email=? AND purpose='login' AND consumedAt IS NULL").run(now, account.email)
      db.prepare('UPDATE account SET loginAt=?,loginIp=? WHERE id=?').run(new Date(now).toISOString(), address, account.id)
      const latest = db.prepare('SELECT id,username,email,disabled FROM account WHERE id=?').get(account.id)
      ensure(latest && !latest.disabled, '账户已停用，请联系管理员', 403)
      this.store.forUser(account.id).event('登录成功', address)
      db.prepare('DELETE FROM sessions WHERE expiresAt<=? OR digest=?').run(now, this.token(req))
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hashToken(token), account.id, now + sessionLifetime * 1000)
      return latest
    })
    this.setCookie(res, token)
    return this.describe(user)
  }

  async resendLoginCode(req, input) {
    ensure(this.required, '未启用账户服务', 400)
    const address = this.address(req)
    this.limit('login-resend:' + address, 10)
    const challenge = typeof input.challengeId === 'string' ? input.challengeId.trim() : ''
    const row = /^[\w-]{20,80}$/.test(challenge)
      ? this.store.db.prepare("SELECT * FROM email_codes WHERE challenge=? AND purpose='login'").get(challenge)
      : null
    ensure(row && !row.consumedAt && row.expiresAt > Date.now(), '验证已失效，请返回重新登录', 400)
    const wait = Math.ceil((row.createdAt + emailCooldown * 1000 - Date.now()) / 1000)
    ensure(wait <= 0, `验证码发送过于频繁，请 ${Math.max(wait, 1)} 秒后重试`, 429)
    this.limit('mail-ip:' + address, 20)
    this.limit('mail-to:' + row.email, 5)
    const account = this.accountByEmail(row.email)
    ensure(account, '账号不存在或已注销', 401)
    ensure(!account.disabled, '账户已停用，请联系管理员', 403)
    const next = randomBytes(24).toString('base64url')
    await this.deliver(row.email, 'login', address, next)
    return { verificationRequired: true, challengeId: next, maskedEmail: this.maskEmail(row.email), expiresIn: emailCodeLifetime, cooldown: emailCooldown }
  }

  async requestBindCode(req, store, input) {
    ensure(this.required, '未启用账户服务', 400)
    const address = this.address(req)
    const account = this.store.db.prepare('SELECT id,username,email FROM account WHERE id=?').get(store.userId)
    ensure(account, '请登录后继续', 401)
    ensure(!account.email, '当前账号已绑定邮箱，无需重复绑定', 409)
    this.limit('mail-ip:' + address, 20)
    const email = this.normalizeEmail(input.email)
    this.limit('mail-to:' + email, 5)
    ensure(!this.accountByEmail(email), '该邮箱已被其他账号使用', 409)
    this.ensureCooldown(this.latestCode(email, 'bind'))
    await this.deliver(email, 'bind', address)
    return { sent: true, maskedEmail: this.maskEmail(email), expiresIn: emailCodeLifetime, cooldown: emailCooldown }
  }

  async bindEmail(req, store, input) {
    ensure(this.required, '未启用账户服务', 400)
    const address = this.address(req)
    this.limit('bind:' + store.userId, 10)
    const account = this.store.db.prepare('SELECT id,username,email FROM account WHERE id=?').get(store.userId)
    ensure(account, '请登录后继续', 401)
    ensure(!account.email, '当前账号已绑定邮箱，无需重复绑定', 409)
    const email = this.normalizeEmail(input.email)
    ensure(!this.accountByEmail(email), '该邮箱已被其他账号使用', 409)
    const row = this.verifyCode({ email, purpose: 'bind', code: input.code, address, userId: store.userId, failureAction: '邮箱验证失败' })
    const user = this.store.transaction(() => {
      const now = Date.now()
      const fresh = this.store.db.prepare('SELECT * FROM email_codes WHERE id=?').get(row.id)
      ensure(fresh && !fresh.consumedAt && fresh.expiresAt > now, '邮箱验证码错误或已过期，请重新获取')
      this.consumeEmailCode(fresh)
      ensure(!this.accountByEmail(email), '该邮箱已被其他账号使用', 409)
      ensure(!this.store.db.prepare('SELECT email FROM account WHERE id=?').get(store.userId)?.email, '当前账号已绑定邮箱，无需重复绑定', 409)
      this.store.db.prepare('UPDATE account SET email=?,emailVerifiedAt=? WHERE id=?').run(email, new Date(now).toISOString(), store.userId)
      store.event('绑定邮箱', address)
      this.store.db.prepare("UPDATE email_codes SET consumedAt=? WHERE email=? AND purpose='login' AND consumedAt IS NULL").run(now, email)
      return this.store.db.prepare('SELECT id,username,email FROM account WHERE id=?').get(store.userId)
    })
    return this.describe(user)
  }

  // ---- Administrator account management -----------------------------------
  // These helpers run after the admin password gate in index.mjs. They never
  // use a user session, so they work even when the target account is disabled
  // or has no active login.

  async adminCreateUser(input, ip) {
    ensure(this.required, '未启用账户服务', 400)
    ensure(input && typeof input === 'object' && !Array.isArray(input), '请求内容无效')
    const username = this.validUsername(input.username)
    const password = this.validPassword(input.password)
    const name = input.name === undefined || input.name === null || String(input.name).trim() === ''
      ? username
      : string(input.name, '昵称', 32)
    let email = null
    if (input.email !== undefined && input.email !== null && String(input.email).trim() !== '') {
      email = this.normalizeEmail(input.email)
    }
    const points = input.points === undefined ? 0 : integer(input.points, '初始积分', 0, 1_000_000)
    const memberDays = input.memberDays === undefined ? 0 : integer(input.memberDays, '会员天数', 0, 3650)
    ensure(!this.store.db.prepare('SELECT 1 FROM account WHERE username = ?').get(username), '用户名已被使用', 409)
    if (email) ensure(!this.accountByEmail(email), '该邮箱已被其他账号使用', 409)
    const salt = randomBytes(16)
    const passwordHash = await derivePassword(password, salt)
    const nowMs = Date.now()
    const stamp = new Date(nowMs).toISOString()
    const memberUntil = memberDays > 0 ? new Date(nowMs + memberDays * 86_400_000).toISOString() : null
    return this.store.transaction(() => {
      const db = this.store.db
      ensure(!db.prepare('SELECT 1 FROM account WHERE username = ?').get(username), '用户名已被使用', 409)
      if (email) ensure(!this.accountByEmail(email), '该邮箱已被其他账号使用', 409)
      const result = db.prepare(`
        INSERT INTO account(username,name,salt,passwordHash,points,memberUntil,shopUrl,registeredAt,registerIp,email,emailVerifiedAt)
        VALUES(?,?,?,?,?,?,'',?,?,?,?)
      `).run(username, name, salt, passwordHash, points, memberUntil, stamp, ip, email, email ? stamp : null)
      const id = Number(result.lastInsertRowid)
      if (points > 0) db.prepare('INSERT INTO ledger(delta,reason,at,userId) VALUES(?,?,?,?)')
        .run(points, '管理员创建账户赠送', stamp, id)
      this.store.event('创建用户', ip, '@' + username + ' (ID ' + id + ')', null)
      return this.store.users().find(user => user.id === id)
    })
  }

  async adminManageUser(input, ip) {
    ensure(this.required, '未启用账户服务', 400)
    ensure(input && typeof input === 'object' && !Array.isArray(input), '请求内容无效')
    const target = this.store.forUser(input.userId)
    const action = input.action
    if (['membership', 'disable', 'enable', 'logout'].includes(action)) {
      target.manage({ action, reason: input.reason, days: input.days }, ip)
      return { ok: true }
    }
    const db = this.store.db
    switch (action) {
      case 'points': {
        const delta = integer(input.delta, '调整积分', -1_000_000, 1_000_000)
        ensure(delta !== 0, '调整积分不能为零')
        const reason = string(input.reason, '调整原因', 80)
        target.adjust({ delta, reason })
        target.event('调整积分', ip, delta + ' · ' + reason)
        return { ok: true }
      }
      case 'password': {
        ensure(typeof input.password === 'string' && input.password.length >= 8 && input.password.length <= 128,
          '新密码长度须为 8 至 128 个字符')
        const reason = input.reason == null || input.reason === '' ? '管理员重置密码' : string(input.reason, '操作原因', 150)
        const salt = randomBytes(16)
        const passwordHash = await derivePassword(input.password, salt)
        this.store.transaction(() => {
          ensure(db.prepare('SELECT 1 FROM account WHERE id = ?').get(target.userId), '用户不存在或已删除', 404)
          db.prepare('UPDATE account SET salt=?, passwordHash=? WHERE id=?').run(salt, passwordHash, target.userId)
          db.prepare('DELETE FROM sessions WHERE userId=?').run(target.userId)
          this.invalidateLoginChallenges(target.userId)
          db.prepare('UPDATE email_codes SET consumedAt=? WHERE consumedAt IS NULL AND email=(SELECT email FROM account WHERE id=?)')
            .run(Date.now(), target.userId)
          target.event('重置密码', ip, reason)
        })
        return { ok: true }
      }
      case 'email': {
        ensure(typeof input.email === 'string', '请填写邮箱地址，或留空以清除邮箱')
        const raw = input.email.trim()
        const email = raw === '' ? null : this.normalizeEmail(raw)
        const reason = input.reason == null || input.reason === '' ? '' : string(input.reason, '操作原因', 150)
        this.store.transaction(() => {
          const account = db.prepare('SELECT id,email FROM account WHERE id=?').get(target.userId)
          ensure(account, '用户不存在或已删除', 404)
          if (email) {
            const owner = this.accountByEmail(email)
            ensure(!owner || owner.id === target.userId, '该邮箱已被其他账号使用', 409)
          }
          const nowMs = Date.now()
          db.prepare('UPDATE account SET email=?, emailVerifiedAt=? WHERE id=?')
            .run(email, email ? new Date(nowMs).toISOString() : null, target.userId)
          db.prepare('DELETE FROM sessions WHERE userId=?').run(target.userId)
          if (account.email) db.prepare('UPDATE email_codes SET consumedAt=? WHERE email=? AND consumedAt IS NULL').run(nowMs, account.email)
          if (email) db.prepare("UPDATE email_codes SET consumedAt=? WHERE email=? AND purpose='login' AND consumedAt IS NULL").run(nowMs, email)
          target.event('修改邮箱', ip, (email || '（已清除邮箱）') + (reason ? ' · ' + reason : ''))
        })
        return { ok: true }
      }
      case 'delete': {
        const reason = string(input.reason, '删除原因', 150)
        const account = db.prepare('SELECT id,username,email FROM account WHERE id=?').get(target.userId)
        ensure(account, '用户不存在或已删除', 404)
        this.store.transaction(() => {
          const nowMs = Date.now()
          db.prepare('UPDATE codes SET userId=NULL WHERE userId=?').run(account.id)
          if (account.email) db.prepare('UPDATE email_codes SET consumedAt=? WHERE email=? AND consumedAt IS NULL').run(nowMs, account.email)
          for (const table of ['sessions', 'styles', 'books', 'ledger', 'events']) {
            db.prepare(`DELETE FROM ${table} WHERE userId=?`).run(account.id)
          }
          db.prepare('DELETE FROM account WHERE id=?').run(account.id)
          this.store.event('删除用户', ip, '@' + account.username + ' (ID ' + account.id + ') · ' + reason, null)
        })
        return { ok: true }
      }
      default:
        throw new ApiError(400, '无效操作')
    }
  }
}
