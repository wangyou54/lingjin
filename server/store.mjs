import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { checkedUrl, ensure, integer, localSecret, string } from './core.mjs'
import { compareVersions, validVersion } from './version.mjs'

const now = () => new Date().toISOString()
const MAX_POINTS = 1_000_000
const PUBLIC_CHANNEL = 'id, name, provider, baseUrl, keyHint, enabled, models'

export class Store {
  constructor(dataDir) {
    this.userId = 1
    this.key = Buffer.from(localSecret(dataDir, 'channels.key'), 'base64url')
    if (this.key.length !== 32) throw new Error('channels.key 格式无效')
    this.db = new DatabaseSync(join(dataDir, 'xiaos.sqlite'))
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON')
    this.transaction(() => {
      const columns = this.db.prepare('PRAGMA table_info(account)').all()
      const legacy = columns.length > 0 && !columns.some(c => c.name === 'username')
      if (legacy) this.db.exec(`
        ALTER TABLE account RENAME TO legacyAccount;
        ALTER TABLE books RENAME TO legacyBooks;
        ALTER TABLE ledger ADD COLUMN userId INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE codes ADD COLUMN userId INTEGER;
        UPDATE codes SET userId=1 WHERE usedAt IS NOT NULL;
      `)
      this.schema()
      const fields = this.db.prepare('PRAGMA table_info(account)').all()
      for (const field of ['registeredAt TEXT','registerIp TEXT','loginAt TEXT','loginIp TEXT','disabled INTEGER NOT NULL DEFAULT 0','email TEXT COLLATE NOCASE','emailVerifiedAt TEXT']) {
        if (!fields.some(c => c.name === field.split(' ')[0])) this.db.exec('ALTER TABLE account ADD COLUMN ' + field)
      }
      // Older account rows keep email NULL; only verified addresses are ever stored.
      this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS accountEmailUnique ON account(email) WHERE email IS NOT NULL')
      if (legacy) this.db.exec(`
        INSERT INTO account(id,name,points,memberUntil,shopUrl,initialized)
          SELECT id,name,points,memberUntil,shopUrl,initialized FROM legacyAccount;
        INSERT INTO books(userId,id,updatedAt,content) SELECT 1,id,updatedAt,content FROM legacyBooks;
        DROP TABLE legacyBooks;
        DROP TABLE legacyAccount;
      `)
      this.db.prepare("INSERT OR IGNORE INTO account(id,name,points,shopUrl) VALUES(1,'系统配置',0,'')").run()
    })
  }

  schema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS account (
        id INTEGER PRIMARY KEY, username TEXT COLLATE NOCASE UNIQUE, salt BLOB, passwordHash BLOB,
        name TEXT NOT NULL, points INTEGER NOT NULL CHECK (points >= 0),
        memberUntil TEXT, shopUrl TEXT NOT NULL, initialized INTEGER NOT NULL DEFAULT 0,
        email TEXT COLLATE NOCASE, emailVerifiedAt TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY, userId INTEGER REFERENCES account(id), action TEXT NOT NULL,
        ip TEXT NOT NULL, at TEXT NOT NULL, detail TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS byUser ON events(userId,id);
      CREATE INDEX IF NOT EXISTS byTime ON events(at);
      CREATE TABLE IF NOT EXISTS styles (
        userId INTEGER NOT NULL REFERENCES account(id), name TEXT NOT NULL, content TEXT NOT NULL,
        PRIMARY KEY(userId,name)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS sessions (
        digest BLOB PRIMARY KEY, userId INTEGER NOT NULL REFERENCES account(id),
        expiresAt INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS sessionExpiry ON sessions(expiresAt);
      CREATE TABLE IF NOT EXISTS email_codes (
        id INTEGER PRIMARY KEY, email TEXT NOT NULL COLLATE NOCASE, purpose TEXT NOT NULL,
        challenge TEXT, digest BLOB NOT NULL, expiresAt INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL, consumedAt INTEGER,
        ip TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS emailCodeLookup ON email_codes(email,purpose,id);
      CREATE UNIQUE INDEX IF NOT EXISTS emailCodeChallenge ON email_codes(challenge) WHERE challenge IS NOT NULL;
      CREATE INDEX IF NOT EXISTS emailCodeExpiry ON email_codes(expiresAt);
      CREATE TABLE IF NOT EXISTS ledger (
        id INTEGER PRIMARY KEY, delta INTEGER NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL,
        userId INTEGER NOT NULL REFERENCES account(id)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS accountHistory ON ledger(userId,id);
      CREATE TABLE IF NOT EXISTS codes (
        code TEXT PRIMARY KEY, points INTEGER NOT NULL, days INTEGER NOT NULL,
        createdAt TEXT NOT NULL, usedAt TEXT, userId INTEGER REFERENCES account(id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS channels (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL,
        baseUrl TEXT NOT NULL, keyHint TEXT NOT NULL,
        secret TEXT NOT NULL, enabled INTEGER NOT NULL, models TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS books (
        userId INTEGER NOT NULL REFERENCES account(id), id TEXT NOT NULL, updatedAt INTEGER NOT NULL,
        content TEXT NOT NULL, PRIMARY KEY(userId,id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS mail_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL DEFAULT 0,
        user TEXT NOT NULL, fromAddr TEXT NOT NULL DEFAULT '',
        passEnc TEXT NOT NULL, updatedAt TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS announcements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL, body TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'info',
        pinned INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
        createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS releases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        version TEXT NOT NULL UNIQUE, notes TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '',
        force INTEGER NOT NULL DEFAULT 0, published INTEGER NOT NULL DEFAULT 0,
        createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
      ) STRICT;
    `)
  }

  // Request-local identity stays bound across awaits, including slow model calls.
  forUser(id) {
    integer(id, '用户编号', 2, Number.MAX_SAFE_INTEGER)
    ensure(this.db.prepare('SELECT 1 FROM account WHERE id=?').get(id), '用户不存在', 404)
    return Object.create(this, { userId: { value: id } })
  }

  users() {
    return this.db.prepare(`
      SELECT id,name,username,email,emailVerifiedAt,points,memberUntil,disabled,registeredAt,registerIp,loginAt,loginIp,
        (SELECT count(*) FROM books WHERE userId=account.id) AS bookCount,
        (SELECT count(*) FROM sessions WHERE userId=account.id AND expiresAt>?) AS sessions
      FROM account WHERE id>1 ORDER BY id
    `).all(Date.now())
  }

  event(action, ip, detail='', userId=this.userId) {
    this.db.prepare('INSERT INTO events(userId,action,ip,at,detail) VALUES(?,?,?,?,?)')
      .run(userId,action,ip,now(),detail)
    this.db.prepare('DELETE FROM events WHERE at<?').run(new Date(Date.now()-90*86400000).toISOString())
  }

  events(all=false) {
    const fields='SELECT e.id,e.userId,a.username,a.email,e.action,e.ip,e.at,e.detail FROM events e LEFT JOIN account a ON a.id=e.userId'
    return all ? this.db.prepare(fields+' ORDER BY e.id DESC LIMIT 500').all()
      : this.db.prepare(fields+' WHERE e.userId=? ORDER BY e.id DESC LIMIT 50').all(this.userId)
  }

  manage({action,reason,days},ip) {
    const detail=string(reason,'操作原因',150)
    const labels={disable:'停用账户',enable:'恢复账户',logout:'强制下线',membership:'调整会员'}
    ensure(Object.hasOwn(labels,action),'无效操作')
    this.transaction(()=>{
      if(action==='membership'){
        integer(days,'会员天数',-3650,3650)
        ensure(days!==0,'调整天数不能为零')
        const current=Date.parse(this.account().memberUntil)||0
        const end=Math.max(current,Date.now())+days*86400000
        this.db.prepare('UPDATE account SET memberUntil=? WHERE id=?').run(end>Date.now()?new Date(end).toISOString():null,this.userId)
      }else{
        if(action!=='logout')this.db.prepare('UPDATE account SET disabled=? WHERE id=?').run(action==='disable'?1:0,this.userId)
        if(action!=='enable')this.db.prepare('DELETE FROM sessions WHERE userId=?').run(this.userId)
      }
      if(action==='logout'||action==='disable'){
        const email=this.db.prepare('SELECT email FROM account WHERE id=?').get(this.userId)?.email
        if(email)this.db.prepare("UPDATE email_codes SET consumedAt=? WHERE email=? AND purpose IN ('login','reset') AND consumedAt IS NULL").run(Date.now(),email)
      }
      this.event(labels[action],ip,(action==='membership'?days+' 天 · ':'')+detail)
    })
  }

  styles(){
    return {styles:this.db.prepare('SELECT content FROM styles WHERE userId=? ORDER BY rowid DESC').all(this.userId).map(r=>JSON.parse(r.content))}
  }

  style(input,remove=false){
    const name=string(input.name,'文风名称',18)
    if(remove)this.db.prepare('DELETE FROM styles WHERE userId=? AND name=?').run(this.userId,name)
    else{
      const item={name,genre:string(input.genre,'题材',40),description:string(input.description,'风格描述',1800),
        example:string(input.example||'','试写片段',1200,0),custom:true}
      ensure(this.db.prepare('SELECT count(*) AS n FROM styles WHERE userId=?').get(this.userId).n<500,'文风数量已达上限')
      ensure(this.db.prepare('INSERT OR IGNORE INTO styles VALUES(?,?,?)').run(this.userId,name,JSON.stringify(item)).changes,'同名文风已存在',409)
    }
    return this.styles()
  }

  transaction(operation) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = operation()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  books() {
    return {
      initialized: !!this.db.prepare('SELECT initialized FROM account WHERE id=?').get(this.userId).initialized,
      books: this.db.prepare('SELECT content FROM books WHERE userId=? ORDER BY updatedAt DESC').all(this.userId).map(row => JSON.parse(row.content))
    }
  }

  checkRevision(id, base, book) {
    if (base === undefined) return
    integer(base, '作品版本', 0, Number.MAX_SAFE_INTEGER)
    const row = this.db.prepare('SELECT updatedAt FROM books WHERE userId=? AND id=?').get(this.userId,id)
    if (book && row?.updatedAt === book.updatedAt &&
        this.db.prepare('SELECT content FROM books WHERE userId=? AND id=?').get(this.userId,id)?.content === JSON.stringify(book)) return
    ensure((row?.updatedAt ?? 0) === base && (!book || book.updatedAt > base),
      '作品已在其他窗口修改或删除，请先导出当前草稿再刷新。',409)
  }

  putBook(id, book) {
    const base = book._baseUpdatedAt
    delete book._baseUpdatedAt
    ensure(id === book.id && id.length <= 256, '作品编号无效')
    integer(book.updatedAt, '修改时间', 1, Number.MAX_SAFE_INTEGER)
    string(book.title, '书名', 1024)
    this.transaction(() => {
      this.checkRevision(id, base, book)
      const result = this.db.prepare(`
        INSERT INTO books(userId,id,updatedAt,content) VALUES(?,?,?,?) ON CONFLICT(userId,id) DO UPDATE SET
        updatedAt = excluded.updatedAt, content = excluded.content
        WHERE excluded.updatedAt >= books.updatedAt
      `).run(this.userId, id, book.updatedAt, JSON.stringify(book))
      ensure(result.changes, '该作品已有更新的版本，请刷新后再保存', 409)
      this.db.prepare('UPDATE account SET initialized = 1 WHERE id=?').run(this.userId)
    })
  }

  deleteBook(id, base) {
    this.transaction(() => {
      this.checkRevision(id, base)
      this.db.prepare('DELETE FROM books WHERE userId=? AND id=?').run(this.userId, id)
      this.db.prepare('UPDATE account SET initialized = 1 WHERE id=?').run(this.userId)
    })
  }

  account() {
    return {
      ...this.db.prepare('SELECT name,points,memberUntil,(SELECT shopUrl FROM account WHERE id=1) AS shopUrl FROM account WHERE id=?').get(this.userId),
      history: this.db.prepare('SELECT id,delta,reason,at FROM ledger WHERE userId=? ORDER BY id DESC LIMIT 100').all(this.userId)
    }
  }

  rename(name) {
    this.db.prepare('UPDATE account SET name = ? WHERE id=?').run(string(name, '昵称', 32), this.userId)
    return this.account()
  }

  settings(shopUrl) {
    this.db.prepare('UPDATE account SET shopUrl = ? WHERE id=1').run(checkedUrl(shopUrl, true))
  }

  createCodes({ points, days, count }) {
    integer(points, '积分', 0, MAX_POINTS)
    integer(days, '会员天数', 0, 3650)
    integer(count, '发码数量', 1, 100)
    ensure(days + points > 0, '积分和会员天数不能同时为零')
    const insert = this.db.prepare('INSERT INTO codes(code, points, days, createdAt) VALUES(?,?,?,?)')
    return this.transaction(() => {
      const createdAt = now()
      return Array.from({ length: count }, () => {
        const code = randomBytes(12).toString('hex').toUpperCase().match(/.{6}/g).join('-')
        insert.run(code, points, days, createdAt)
        return code
      })
    })
  }

  revoke(code) {
    const result = this.db.prepare('DELETE FROM codes WHERE code = ? AND usedAt IS NULL').run(code)
    ensure(result.changes, '该兑换码不存在或已核销', 409)
  }

  redeem(value) {
    const raw = string(value, '兑换码', 64).replace(/[\s-]/g, '').toUpperCase()
    ensure(/^[A-F0-9]{24}$/.test(raw), '兑换码格式无效')
    const code = raw.match(/.{6}/g).join('-')
    return this.transaction(() => {
      const usedAt = now()
      const grant = this.db.prepare('UPDATE codes SET usedAt=?,userId=? WHERE code=? AND usedAt IS NULL RETURNING points,days').get(usedAt, this.userId, code)
      ensure(grant, '兑换码不存在或已使用', 409)
      if (grant.days) {
        const { memberUntil } = this.db.prepare('SELECT memberUntil FROM account WHERE id=?').get(this.userId)
        const start = Math.max(Date.parse(usedAt), memberUntil ? Date.parse(memberUntil) : 0)
        const end = new Date(start + grant.days * 86_400_000).toISOString()
        this.db.prepare('UPDATE account SET memberUntil = ? WHERE id=?').run(end, this.userId)
      }
      this.change(grant.points, grant.days ? `兑换会员 ${grant.days} 天` : '兑换积分')
      return this.account()
    })
  }

  log(delta, reason) {
    this.db.prepare('INSERT INTO ledger(delta,reason,at,userId) VALUES(?,?,?,?)').run(delta, reason, now(), this.userId)
  }

  // Debit and ledger insert are committed together, even across concurrent requests.
  change(delta, reason) {
    const account = this.db.prepare('UPDATE account SET points=points+? WHERE id=? AND points+? >= 0 RETURNING points').get(delta, this.userId, delta)
    ensure(account, '积分不足，请先到会员中心兑换', 402)
    this.log(delta, reason)
    return account.points
  }

  adjust({ delta, reason }) {
    integer(delta, '调账积分', -MAX_POINTS, MAX_POINTS)
    ensure(delta !== 0, '调账积分不能为零')
    const note = string(reason, '调账理由', 80)
    this.transaction(() => this.change(delta, note))
  }

  charge(cost, reason) {
    integer(cost, '消耗积分', 1, Number.MAX_SAFE_INTEGER)
    return this.transaction(() => this.change(-cost, reason))
  }

  channels() {
    return this.db.prepare(`SELECT ${PUBLIC_CHANNEL} FROM channels ORDER BY rowid`).all()
      .map(row => ({ ...row, enabled: !!row.enabled, models: JSON.parse(row.models) }))
  }

  state() {
    return {
      account: this.account(),
      channels: this.channels(),
      codes: this.db.prepare('SELECT * FROM codes ORDER BY rowid DESC').all()
    }
  }

  seal(key, baseUrl) {
    if (!key) return ''
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce)
    cipher.setAAD(Buffer.from(baseUrl))
    const content = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()])
    return Buffer.concat([nonce, cipher.getAuthTag(), content]).toString('base64')
  }

  unseal(secret, baseUrl) {
    if (!secret) return ''
    const data = Buffer.from(secret, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', this.key, data.subarray(0, 12))
    decipher.setAAD(Buffer.from(baseUrl))
    decipher.setAuthTag(data.subarray(12, 28))
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
  }

  credentials(input) {
    const baseUrl = checkedUrl(input.baseUrl)
    let existing
    if (input.id) {
      const id = string(input.id, '渠道编号', 64)
      existing = this.db.prepare('SELECT * FROM channels WHERE id = ?').get(id)
      ensure(existing, '渠道已不存在，请刷新', 404)
    }
    let apiKey = ''
    if (input.apiKey != null && input.apiKey !== '') {
      apiKey = string(input.apiKey, 'API 密钥', 4096)
      ensure(/^[\x21-\x7e]+$/.test(apiKey), 'API 密钥格式无效')
    } else if (existing?.secret && input.apiKey !== null) {
      // Never send a saved key to a newly supplied endpoint.
      ensure(existing.baseUrl === baseUrl, '接口地址已变更，请重新填写密钥或清除原密钥')
      apiKey = this.unseal(existing.secret, baseUrl)
    }
    return { baseUrl, apiKey, existing }
  }

  saveChannel(input) {
    const { baseUrl, apiKey, existing } = this.credentials(input)
    const name = string(input.name, '渠道名', 80)
    const provider = string(input.provider, '供应商', 80)
    ensure(typeof input.enabled === 'boolean', '请选择渠道状态')
    ensure(Array.isArray(input.models) && input.models.length <= 2000, '每个渠道最多保存 2000 个模型')
    if (!existing) ensure(this.db.prepare('SELECT count(*) AS n FROM channels').get().n < 100, '最多可配置 100 个渠道')
    const prior = new Map(JSON.parse(existing?.models || '[]').map(model => [model.name, model.id]))
    const seen = new Set()
    const models = input.models.map(model => {
      const name = string(model?.name, '模型名称', 256)
      ensure(!seen.has(name), '同一渠道中模型名称不能重复')
      seen.add(name)
      ensure(['chat', 'image'].includes(model.kind), '模型类型须为对话或生图')
      ensure(typeof model.enabled === 'boolean', '请选择模型状态')
      const rate = integer(model.rate, '积分费率', 1, MAX_POINTS)
      return { id: prior.get(name) ?? randomUUID(), name, rate, kind: model.kind, enabled: model.enabled }
    })
    const keyHint = apiKey ? '••••' + (apiKey.length >= 10 ? apiKey.slice(-4) : '') : ''
    this.db.prepare(`
      INSERT INTO channels(id,name,provider,baseUrl,keyHint,secret,enabled,models) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,provider=excluded.provider,baseUrl=excluded.baseUrl,
       keyHint=excluded.keyHint,secret=excluded.secret,enabled=excluded.enabled,models=excluded.models
    `).run(existing?.id ?? randomUUID(), name, provider, baseUrl, keyHint, this.seal(apiKey, baseUrl),
      Number(input.enabled), JSON.stringify(models))
  }

  deleteChannel(id) {
    ensure(this.db.prepare('DELETE FROM channels WHERE id = ?').run(id).changes, '渠道不存在', 404)
  }

  models() {
    return this.channels().filter(channel => channel.enabled).flatMap(channel =>
      channel.models.filter(model => model.enabled).map(({ id, kind, name, rate }) =>
        ({ id, name, kind, rate, provider: channel.provider, channel: channel.name })))
  }

  resolveModel(id, kind) {
    for (const channel of this.channels()) {
      if (!channel.enabled) continue
      const model = channel.models.find(item => item.enabled && item.kind === kind && (!id || item.id === id))
      if (!model) continue
      const { points } = this.db.prepare('SELECT points FROM account WHERE id=?').get(this.userId)
      ensure(points >= (kind === 'image' ? model.rate : 1), '积分不足，请先到会员中心兑换', 402)
      const { baseUrl, apiKey } = this.credentials(channel)
      return { model, baseUrl, apiKey, points }
    }
    ensure(false, `没有可用的${kind === 'chat' ? '对话' : '生图'}模型，请在管理端配置并启用`, 503)
  }

  // ---- Admin mailbox settings (QQ Mail SMTP) ------------------------------
  // The SMTP authorization code is encrypted at rest with the local key; the
  // API never returns it. `from`/`user`/`updatedAt` are the only metadata used
  // by the admin page.
  mailSettings() {
    const row = this.db.prepare('SELECT enabled,user,fromAddr,passEnc,updatedAt FROM mail_settings WHERE id = 1').get()
    if (!row) return null
    return {
      enabled: !!row.enabled,
      user: row.user,
      from: row.fromAddr,
      pass: this.unseal(row.passEnc, 'mail-settings'),
      updatedAt: row.updatedAt
    }
  }

  saveMailSettings({ enabled, user, from, pass }) {
    const updatedAt = now()
    this.db.prepare(`
      INSERT INTO mail_settings(id,enabled,user,fromAddr,passEnc,updatedAt) VALUES(1,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, user=excluded.user,
        fromAddr=excluded.fromAddr, passEnc=excluded.passEnc, updatedAt=excluded.updatedAt
    `).run(Number(enabled), user, from, this.seal(pass, 'mail-settings'), updatedAt)
    return this.mailSettings()
  }

  deleteMailSettings() {
    return this.db.prepare('DELETE FROM mail_settings WHERE id = 1').run().changes > 0
  }

  // ---- Announcements ------------------------------------------------------
  announcements(all = false) {
    return this.db.prepare(`
      SELECT id,title,body,type,pinned,enabled,createdAt,updatedAt FROM announcements
      ${all ? '' : 'WHERE enabled = 1'}
      ORDER BY pinned DESC, id DESC
    `).all().map(row => ({ ...row, pinned: !!row.pinned, enabled: !!row.enabled }))
  }

  saveAnnouncement(input) {
    const title = string(input?.title, '公告标题', 80)
    const body = string(input?.body, '公告正文', 4000)
    const type = input?.type ?? 'info'
    ensure(['info', 'important', 'maintenance'].includes(type), '请选择公告类型')
    ensure(typeof (input?.pinned ?? false) === 'boolean', '置顶状态无效')
    ensure(typeof (input?.enabled ?? true) === 'boolean', '启用状态无效')
    const pinned = input?.pinned ?? false
    const enabled = input?.enabled ?? true
    const stamp = now()
    return this.transaction(() => {
      if (input?.id != null) {
        const id = integer(input.id, '公告编号', 1, Number.MAX_SAFE_INTEGER)
        const result = this.db.prepare(`
          UPDATE announcements SET title=?, body=?, type=?, pinned=?, enabled=?, updatedAt=? WHERE id=?
        `).run(title, body, type, Number(pinned), Number(enabled), stamp, id)
        ensure(result.changes, '公告不存在或已删除', 404)
        return { id }
      }
      ensure(this.db.prepare('SELECT count(*) AS n FROM announcements').get().n < 200,
        '公告数量已达上限，请先删除旧公告')
      const result = this.db.prepare(`
        INSERT INTO announcements(title,body,type,pinned,enabled,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)
      `).run(title, body, type, Number(pinned), Number(enabled), stamp, stamp)
      return { id: Number(result.lastInsertRowid) }
    })
  }

  deleteAnnouncement(id) {
    integer(id, '公告编号', 1, Number.MAX_SAFE_INTEGER)
    ensure(this.db.prepare('DELETE FROM announcements WHERE id = ?').run(id).changes, '公告不存在或已删除', 404)
  }

  // ---- Software release feed ---------------------------------------------
  releases() {
    return this.db.prepare(`
      SELECT id,version,notes,url,force,published,createdAt,updatedAt FROM releases
    `).all().map(row => ({ ...row, force: !!row.force, published: !!row.published }))
      .sort((a, b) => compareVersions(b.version, a.version) || b.id - a.id)
  }

  latestRelease() {
    const latest = this.releases().find(row => row.published)
    return latest ? {
      id: latest.id, version: latest.version, notes: latest.notes, url: latest.url,
      force: latest.force, publishedAt: latest.updatedAt
    } : null
  }

  saveRelease(input) {
    const version = string(input?.version, '版本号', 40)
    ensure(validVersion(version), '版本号格式应为 主.次.修订（如 0.2.0）')
    const notes = String(input?.notes ?? '').trim()
    ensure(notes.length <= 4000, '更新说明长度不能超过 4000 字')
    let url = String(input?.url ?? '').trim()
    ensure(url.length <= 2048, '下载地址长度不能超过 2048 字')
    if (url) {
      const parsed = URL.parse(url)
      ensure(parsed && ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password,
        '下载地址须为不含账户密码的 http 或 https 链接')
      ensure(!/[\r\n]/.test(url), '下载地址格式无效')
      url = parsed.href
    }
    ensure(typeof (input?.force ?? false) === 'boolean', '强制更新状态无效')
    ensure(typeof (input?.published ?? false) === 'boolean', '发布状态无效')
    const force = input?.force ?? false
    const published = input?.published ?? false
    const stamp = now()
    return this.transaction(() => {
      if (input?.id != null) {
        const id = integer(input.id, '更新编号', 1, Number.MAX_SAFE_INTEGER)
        ensure(this.db.prepare('SELECT id FROM releases WHERE id = ?').get(id), '更新记录不存在或已删除', 404)
        ensure(!this.db.prepare('SELECT id FROM releases WHERE version = ? AND id <> ?').get(version, id),
          '该版本号已存在，请修改版本号或编辑原记录', 409)
        this.db.prepare(`
          UPDATE releases SET version=?, notes=?, url=?, force=?, published=?, updatedAt=? WHERE id=?
        `).run(version, notes, url, Number(force), Number(published), stamp, id)
        return { id }
      }
      ensure(!this.db.prepare('SELECT id FROM releases WHERE version = ?').get(version),
        '该版本号已存在，请修改版本号或编辑原记录', 409)
      ensure(this.db.prepare('SELECT count(*) AS n FROM releases').get().n < 300,
        '更新记录数量已达上限，请先删除旧记录')
      const result = this.db.prepare(`
        INSERT INTO releases(version,notes,url,force,published,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)
      `).run(version, notes, url, Number(force), Number(published), stamp, stamp)
      return { id: Number(result.lastInsertRowid) }
    })
  }

  deleteRelease(id) {
    integer(id, '更新编号', 1, Number.MAX_SAFE_INTEGER)
    ensure(this.db.prepare('DELETE FROM releases WHERE id = ?').run(id).changes, '更新记录不存在或已删除', 404)
  }
}
