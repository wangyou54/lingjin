import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ApiError, ensure, integer, localSecret } from './core.mjs'
import { Auth } from './auth.mjs'
import { QQ_SMTP, createMailRouter } from './mailer.mjs'
import { chat, discover, image } from './provider.mjs'
import { Store } from './store.mjs'

const jsonType = 'application/json; charset=utf-8'
const currentVersion = (() => {
  try {
    const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
    return typeof version === 'string' && version ? version : '0.0.0'
  } catch {
    return '0.0.0'
  }
})()
const mailUnavailable = () => ({
  configured: false, enabled: false, user: '', from: '', hasPass: false, updatedAt: null, envConfigured: false,
  effective: { source: 'none', mode: 'none', host: '', port: null, secure: false, user: '', from: '' },
  preset: { host: QQ_SMTP.host, port: QQ_SMTP.port, secure: QQ_SMTP.secure }
})
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.json': jsonType
}
const digest = value => createHash('sha256').update(value).digest()

function decode(text) {
  try {
    return decodeURIComponent(text)
  } catch {
    throw new ApiError(400, '无效地址')
  }
}

async function readJson(req, maxMiB = 2) {
  ensure(/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''), '请求格式须为 JSON', 415)
  const limit = maxMiB * 1024 ** 2
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    ensure(size <= limit, `内容超过 ${maxMiB} MB 限制`, 413)
    chunks.push(chunk)
  }
  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new ApiError(400, '无法解析 JSON')
  }
  ensure(body && typeof body === 'object' && !Array.isArray(body), '请求内容应为 JSON 对象')
  return body
}

async function api(req, res, url, auth, adminHash, mail) {
  const route = `${req.method} ${url.pathname}`
  if (route === 'GET /api/health') return { ok: true }
  if (route === 'GET /api/update') return { currentVersion, latest: auth.store.latestRelease() }
  if (route === 'GET /api/session') return auth.describe(auth.session(req))
  if (route === 'POST /api/auth/logout') return auth.logout(req, res)
  if (route === 'POST /api/auth/reset-code') return auth.requestReset(req, await readJson(req, 0.01))
  if (route === 'POST /api/auth/reset-password') return auth.resetPassword(req, await readJson(req, 0.01))
  if (route === 'POST /api/auth/email-code') return auth.requestRegisterCode(req, await readJson(req, 0.01))
  if (route === 'POST /api/auth/register') return auth.register(req, res, await readJson(req, 0.01))
  if (route === 'POST /api/auth/login') return auth.login(req, res, await readJson(req, 0.01))
  if (route === 'POST /api/auth/login/verify') return auth.verifyLogin(req, res, await readJson(req, 0.01))
  if (route === 'POST /api/auth/login/resend') return auth.resendLoginCode(req, await readJson(req, 0.01))
  const admin = url.pathname.startsWith('/api/admin/')
  if (admin) {
    const supplied = digest(req.headers.authorization ?? '')
    const key=supplied.toString('hex')
    const login=route==='POST /api/admin/login'
    const passwordOk=timingSafeEqual(adminHash,supplied)
    const now=Date.now()
    for(const [id,until] of auth.adminSessions)if(until<=now)auth.adminSessions.delete(id)
    if(login?!passwordOk:!auth.adminSessions.has(key)&&(auth.origin||!passwordOk)){
      auth.limit('admin:'+auth.address(req),8)
      auth.store.event('管理验证失败',auth.address(req),'',null)
      throw new ApiError(401,'管理密码错误或未登录')
    }
    if(login){
      const token=randomBytes(32).toString('base64url')
      if(auth.adminSessions.size>=32)auth.adminSessions.delete(auth.adminSessions.keys().next().value)
      auth.adminSessions.set(digest('Bearer '+token).toString('hex'),now+3600000)
      auth.store.event('管理登录',auth.address(req),'',null)
      return {token}
    }
    if(route==='POST /api/admin/logout'){
      auth.adminSessions.delete(key)
      return {ok:true}
    }
  }
  const store = admin ? auth.store : auth.userStore(req)
  if(!admin && ['POST /api/redeem','POST /api/image','POST /api/chat'].includes(route))
    auth.limit(route+':'+store.userId,route.endsWith('redeem')?10:30)
  switch (route) {
    case 'GET /api/security': {
      const events=store.events().filter(e=>['注册','登录成功','登录失败','退出登录','修改密码','邮箱重置密码','退出其他设备','登录需邮箱验证','登录验证失败','绑定邮箱','邮箱验证失败'].includes(e.action))
      return {events,ip:auth.address(req)}
    }
    case 'POST /api/auth/email/bind-code': return auth.requestBindCode(req, store, await readJson(req, 0.01))
    case 'POST /api/auth/email/bind': return auth.bindEmail(req, store, await readJson(req, 0.01))
    case 'POST /api/auth/password': return auth.changePassword(req,store,await readJson(req,0.01),res)
    case 'POST /api/auth/revoke': return auth.revokeOthers(req,store)
    case 'GET /api/styles': return store.styles()
    case 'POST /api/styles': return store.style(await readJson(req,0.03))
    case 'DELETE /api/styles': return store.style(await readJson(req,0.01),true)
    case 'GET /api/account': return store.account()
    case 'PATCH /api/account': return store.rename((await readJson(req)).name)
    case 'POST /api/redeem': return store.redeem((await readJson(req)).code)
    case 'GET /api/models': return { models: store.models() }
    case 'POST /api/chat':
    case 'POST /api/image': {
      const input=await readJson(req)
      const id=store.userId
      if(auth.required){
        auth.userStore(req)
        ensure(!auth.activeJobs.has(id),'已有生成任务正在进行，请稍后重试',429)
        auth.activeJobs.add(id)
      }
      try{return await (route.endsWith('image')?image:chat)(store,input)}
      finally{auth.activeJobs.delete(id)}
    }
    case 'GET /api/rankings': {
      const { getRanking, sources } = await import('./rankings.mjs')
      const platform = url.searchParams.get('platform') || 'fanqie'
      ensure(Object.hasOwn(sources, platform), '未知榜单')
      return getRanking(platform, url.searchParams.get('refresh') === '1')
    }
    case 'GET /api/rankings/detail': {
      const { getDetail } = await import('./detail.mjs')
      return getDetail(url.searchParams.get('platform'), url.searchParams.get('index'))
    }
    case 'GET /api/books': return store.books()
    case 'GET /api/announcements': return {
      announcements: store.announcements().map(({ id, title, body, type, pinned, createdAt, updatedAt }) =>
        ({ id, title, body, type, pinned, createdAt, updatedAt }))
    }
    case 'GET /api/admin/users': return { users: auth.required ? store.users() : [] }
    case 'POST /api/admin/users/create': {
      ensure(auth.required, '未启用账户服务', 400)
      return { ok: true, user: await auth.adminCreateUser(await readJson(req, 0.01), auth.address(req)) }
    }
    case 'GET /api/admin/events': {
      const id=url.searchParams.get('userId')
      return {events:id===null?store.events(true):store.forUser(Number(id)).events()}
    }
    case 'POST /api/admin/users/manage': {
      ensure(auth.required, '未启用账户服务', 400)
      await auth.adminManageUser(await readJson(req, 0.01), auth.address(req))
      break
    }
    case 'GET /api/admin/mail': return mail ? mail.describe() : mailUnavailable()
    case 'PUT /api/admin/mail': {
      ensure(auth.required && mail, '未启用账户服务，无法配置邮箱发信', 400)
      const state = mail.save(await readJson(req, 0.01))
      store.event('保存邮箱发信', auth.address(req), (state.enabled ? '启用 · ' : '停用 · ') + state.user, null)
      return state
    }
    case 'DELETE /api/admin/mail': {
      ensure(auth.required && mail, '未启用账户服务，无法配置邮箱发信', 400)
      const state = mail.remove()
      store.event('移除邮箱发信', auth.address(req), '', null)
      return state
    }
    case 'POST /api/admin/mail/test': {
      ensure(auth.required && mail, '未启用账户服务，无法配置邮箱发信', 400)
      auth.limit('mail-test:' + auth.address(req), 10, '测试邮件发送过于频繁，请稍后再试')
      return mail.sendTest(await readJson(req, 0.01))
    }
    case 'GET /api/admin/announcements': return { announcements: store.announcements(true) }
    case 'POST /api/admin/announcements/save': {
      const input = await readJson(req, 0.05)
      const { id } = store.saveAnnouncement(input)
      store.event(input.id != null ? '编辑公告' : '发布公告', auth.address(req), String(input.title ?? '').trim().slice(0, 80), null)
      return { ok: true, id }
    }
    case 'GET /api/admin/updates': return { currentVersion, updates: store.releases() }
    case 'POST /api/admin/updates/save': {
      const input = await readJson(req, 0.05)
      const { id } = store.saveRelease(input)
      store.event(input.published ? '发布软件更新' : '保存软件更新', auth.address(req),
        'v' + String(input.version ?? '').trim() + (input.force ? ' · 强制更新' : ''), null)
      return { ok: true, id }
    }
    case 'GET /api/admin/state': {
      const id = url.searchParams.get('userId')
      return auth.adminStore(id === null ? null : Number(id)).state()
    }
    case 'POST /api/admin/channel': store.saveChannel(await readJson(req, 4));store.event('保存渠道',auth.address(req),'',null); break
    case 'POST /api/admin/test': return discover(store, await readJson(req), true)
    case 'POST /api/admin/discover': return discover(store, await readJson(req), false)
    case 'POST /api/admin/settings': store.settings((await readJson(req)).shopUrl);store.event('更新商店',auth.address(req),'',null);break
    case 'POST /api/admin/codes': {
      const codes=store.createCodes(await readJson(req))
      store.event('生成兑换码',auth.address(req),codes.length+' 个',null)
      return {codes}
    }
    case 'POST /api/admin/points': {
      const change = await readJson(req)
      if(auth.required)integer(change.userId,'用户编号',2,Number.MAX_SAFE_INTEGER)
      const target=auth.adminStore(change.userId)
      target.adjust(change)
      target.event('调整积分',auth.address(req),change.delta+' · '+change.reason.trim())
      break
    }
    default: {
      const book = /^\/api\/books\/([^/]+)$/.exec(url.pathname)
      const channel = /^DELETE \/api\/admin\/channel\/([^/]+)$/.exec(route)
      const code = /^DELETE \/api\/admin\/codes\/([^/]+)$/.exec(route)
      const announcement = /^DELETE \/api\/admin\/announcements\/([^/]+)$/.exec(route)
      const release = /^DELETE \/api\/admin\/updates\/([^/]+)$/.exec(route)
      if (book && req.method === 'PUT'){
        const input=await readJson(req,32)
        auth.userStore(req).putBook(decode(book[1]),input)
      }
      else if (book && req.method === 'DELETE') store.deleteBook(decode(book[1]),url.searchParams.has('baseUpdatedAt')?Number(url.searchParams.get('baseUpdatedAt')):undefined)
      else if (channel){store.deleteChannel(decode(channel[1]));store.event('删除渠道',auth.address(req),'',null)}
      else if (code){store.revoke(decode(code[1]));store.event('作废兑换码',auth.address(req),'',null)}
      else if (announcement){store.deleteAnnouncement(Number(decode(announcement[1])));store.event('删除公告',auth.address(req),'ID '+decode(announcement[1]),null)}
      else if (release){store.deleteRelease(Number(decode(release[1])));store.event('删除软件更新',auth.address(req),'ID '+decode(release[1]),null)}
      else throw new ApiError(404, '接口不存在')
    }
  }
  return { ok: true }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data)
  res.writeHead(status, { 'Content-Type': jsonType, 'Cache-Control': 'no-store' })
  res.end(body)
}

async function serveStatic(req, res, url, staticDir) {
  ensure(['GET', 'HEAD'].includes(req.method), '不支持该请求方法', 405)
  const path = decode(url.pathname)
  ensure(!/[\\:\0]/.test(path) && path.split('/').every(segment => !segment.startsWith('.')), '无效地址', 400)
  const target = extname(path) ? join(staticDir, path) : join(staticDir, 'index.html')
  const extension = extname(target).toLowerCase()
  const body = await readFile(target).catch(() => {
    throw new ApiError(404, extension === '.html' ? '前端尚未构建，请先执行 npm run build' : '资源不存在')
  })
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; img-src 'self' https: http: data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:")
  res.writeHead(200, {
    'Content-Type': mime[extension] ?? 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache'
  })
  res.end(req.method === 'GET' ? body : undefined)
}

export async function startServer({
  port = Number(process.env.PORT || 8787),
  dataDir = resolve(process.env.XIAOS_DATA_DIR || '.data'),
  staticDir = fileURLToPath(new URL('../dist/', import.meta.url)),
  adminPassword = process.env.ADMIN_PASSWORD,
  multiUser = true,
  origin = process.env.XINGGUI_ORIGIN,
  mailer,
  env = process.env,
  transportFactory
} = {}) {
  integer(port, '端口', 0, 65535)
  const publicOrigin = origin && URL.parse(origin)
  if (origin) {
    ensure(multiUser && publicOrigin?.protocol === 'https:' &&
      publicOrigin.origin === origin.replace(/\/$/, ''), 'XINGGUI_ORIGIN 仅支持多用户模式下的 HTTPS 来源，如 https://writer.example.com')
  }
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const password = adminPassword || localSecret(dataDir, 'admin-password.txt')
  const adminHash = digest(`Bearer ${password}`)
  const store = new Store(dataDir)
  // Verification email is mandatory for registration, email login and new-location login.
  // An administrator-managed QQ mailbox (admin panel) takes precedence over the
  // launch-time environment; a row in the database is needed to reach it.
  const mail = multiUser ? createMailRouter({ store, dataDir, env, transportFactory, baseMailer: mailer }) : null
  if (mail?.verify) await mail.verify()
  const auth = new Auth(store, multiUser, publicOrigin, mail)
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    try {
      auth.checkOrigin(req)
      const url = URL.parse(req.url, 'http://localhost')
      ensure(url, '无效地址')
      if (url.pathname.startsWith('/api/')) {
        sendJson(res, 200, await api(req, res, url, auth, adminHash, mail))
      } else {
        await serveStatic(req, res, url, staticDir)
      }
    } catch (error) {
      if (res.destroyed || res.headersSent) return
      if (error instanceof ApiError) sendJson(res, error.status, { error: error.message })
      else {
        console.error('服务处理失败', error?.code || error?.name)
        sendJson(res, 500, { error: '服务暂时不可用，请稍后重试' })
      }
    }
  })
  server.once('close', () => store.db.close())
  try {
    await new Promise((accept, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', reject)
        accept()
      })
    })
  } catch (error) {
    store.db.close()
    throw error
  }
  return server
}

if (import.meta.main) {
  const server = await startServer()
  if(process.env.NODE_ENV==='production'){
    const {snapshot}=await import('./backup.mjs')
    const save=()=>snapshot(resolve(process.env.XIAOS_DATA_DIR||'.data'))
      .catch(e=>console.error('数据库快照失败',e.code||e.name))
    void save()
    setInterval(save,3600000).unref()
  }
  console.log(`星轨写作已启动，监听端口 ${server.address().port}`)
  if (!process.env.ADMIN_PASSWORD) {
    console.log('管理密码文件', resolve(process.env.XIAOS_DATA_DIR || '.data', 'admin-password.txt'))
  }
}
