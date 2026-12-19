import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { promisify } from 'node:util'
import { ensure, string } from './core.mjs'

const derive = promisify(scrypt)
const hashToken = token => createHash('sha256').update(token).digest()
const sessionLifetime = 7 * 24 * 3600
const derivePassword = (password,salt) => derive(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024**2})

export class Auth {
  constructor(store, required, origin) {
    this.store = store
    this.required = required
    this.origin = origin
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
    const value=req.headers[this.origin?.hostname?.endsWith('.trycloudflare.com')?'cf-connecting-ip':'x-real-ip']
    return this.origin && req.socket.remoteAddress==='127.0.0.1' && typeof value==='string' && isIP(value)
      ? value : req.socket.remoteAddress
  }

  async changePassword(req,store,{current,password},res) {
    this.limit('password:'+store.userId,5)
    ensure(typeof current==='string' && current.length<=128 && typeof password==='string' && password.length>=8 && password.length<=128,'新密码须为 8 至 128 位')
    ensure(current!==password,'新密码不能与旧密码相同')
    const row=store.db.prepare('SELECT salt,passwordHash FROM account WHERE id=?').get(store.userId)
    ensure(this.active<4,'服务繁忙，请稍后再试',429)
    this.active++
    try{
      ensure(timingSafeEqual(await derivePassword(current,row.salt),row.passwordHash),'当前密码错误',400)
      const salt=randomBytes(16),hash=await derivePassword(password,salt)
      const fresh=randomBytes(32).toString('base64url')
      store.transaction(()=>{
        ensure(this.session(req)?.id===store.userId,'会话已失效',401)
        ensure(store.db.prepare('UPDATE account SET salt=?,passwordHash=? WHERE id=? AND passwordHash=?').run(salt,hash,store.userId,row.passwordHash).changes,'密码已变更，请重新登录',409)
        this.revokeOthers(req,store,'修改密码')
        store.db.prepare('UPDATE sessions SET digest=?,expiresAt=? WHERE digest=? AND userId=?').run(hashToken(fresh),Date.now()+sessionLifetime*1000,this.token(req),store.userId)
      })
      this.setCookie(res,fresh)
      return {ok:true}
    }finally{this.active--}
  }

  revokeOthers(req,store,action='退出其他设备'){
    store.db.prepare('DELETE FROM sessions WHERE userId=? AND digest<>?').run(store.userId,this.token(req))
    store.event(action,this.address(req))
    return {ok:true}
  }

  limit(key, max) {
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
    ensure(++window.count <= max, '操作过于频繁，请一分钟后再试', 429)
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
      SELECT account.id,username FROM sessions JOIN account ON account.id=sessions.userId
      WHERE digest=? AND expiresAt>? AND account.id>1 AND disabled=0
    `).get(hash, Date.now())
  }

  describe(session) {
    return { ...(this.mail && { verifyEmail: true }), required: this.required, username: session?.username ?? null }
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
    const session=this.session(req)
    if(session)this.userStore(req).event('退出登录',this.address(req))
    const token = this.token(req)
    if (token) this.store.db.prepare('DELETE FROM sessions WHERE digest=?').run(token)
    this.setCookie(res)
    return this.describe(null)
  }

  async authorize(req, res, input, register) {
    ensure(this.required, '未启用账户服务', 400)
    const address = this.address(req)
    this.limit((register ? 'register:' : 'login:') + address, register ? 5 : 20)
    const username = string(input.username, '用户名', 32, 3)
    ensure(/^[\p{Script=Han}A-Za-z0-9_.-]+$/u.test(username), '用户名仅支持汉字、英文字母、数字、点、下划线和连字符')
    const password = input.password
    ensure(typeof password === 'string' && password.length >= 8 && password.length <= 128, '密码长度须为 8 至 128 个字符')
    this.limit('name:' + username.toLowerCase(), 8)
    ensure(this.active < 4, '登录服务繁忙，请稍后再试', 429)

    const db = this.store.db
    const current = db.prepare('SELECT id,username,salt,passwordHash FROM account WHERE username=?').get(username)
    const salt = current?.salt ?? randomBytes(16)
    let passwordHash
    this.active++
    try {
      // Use the same workload for unknown users and incorrect passwords.
      passwordHash = await derivePassword(password, salt)
    } finally {
      this.active--
    }

    if(!register && (!current || !timingSafeEqual(current.passwordHash,passwordHash))){
      if(current)this.store.forUser(current.id).event('登录失败',address)
      ensure(false,'用户名或密码错误',401)
    }
    const token = randomBytes(32).toString('base64url')
    const user = this.store.transaction(() => {
      let account = current
      if (register) {
        account = db.prepare(`
          INSERT INTO account(username,name,salt,passwordHash,points,shopUrl,registeredAt,registerIp) VALUES(?,?,?,?,0,'',?,?)
          ON CONFLICT(username) DO NOTHING RETURNING id,username
        `).get(username, username, salt, passwordHash,new Date().toISOString(),address)
        ensure(account, '用户名已被使用', 409)
        this.mail?.verify(input, account.id)
      } else {
        const latest=db.prepare('SELECT disabled,passwordHash FROM account WHERE id=?').get(account.id)
        ensure(latest && timingSafeEqual(latest.passwordHash,passwordHash),'密码已变更，请重试',401)
        ensure(!latest.disabled,'账户已停用，请联系管理员',403)
      }
      const now = Date.now()
      db.prepare('UPDATE account SET loginAt=?,loginIp=? WHERE id=?').run(new Date(now).toISOString(),address,account.id)
      this.store.forUser(account.id).event(register?'注册':'登录成功',address)
      db.prepare('DELETE FROM sessions WHERE expiresAt<=? OR digest=?').run(now, this.token(req))
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hashToken(token), account.id, now + sessionLifetime * 1000)
      return account
    })
    this.setCookie(res, token)
    return this.describe(user)
  }
}
