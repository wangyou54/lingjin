import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { startServer } from './index.mjs'
import { compareVersions, validVersion } from './version.mjs'

const packageVersion = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version

function makeClient(base, token = '') {
  let cookie = ''
  const request = async (path, { method, body, token: customToken, keepCookie = true } = {}) => {
    const headers = {}
    const auth = customToken ?? token
    if (auth) headers.authorization = 'Bearer ' + auth
    if (cookie) headers.cookie = cookie
    let payload
    if (body !== undefined) {
      headers['content-type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    const response = await fetch(`${base}/api/${path}`, { method: method ?? (body !== undefined ? 'POST' : 'GET'), headers, body: payload })
    const setCookie = response.headers.get('set-cookie') ?? ''
    if (keepCookie) {
      const match = /xinggui-session=([^;]*)/.exec(setCookie)
      if (match) cookie = match[1] ? `xinggui-session=${match[1]}` : ''
    }
    let value = null
    try { value = await response.json() } catch {}
    return { status: response.status, body: value, cookie: setCookie }
  }
  return { request, get cookie() { return cookie } }
}

async function boot(t, { env = { XIAOS_MAIL_MODE: 'capture' }, transportFactory } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'xinggui-admin-'))
  const server = await startServer({
    port: 0, dataDir, adminPassword: 'admin-secret', multiUser: true, env, transportFactory
  })
  t.after(async () => {
    await new Promise(resolve => {
      server.close(resolve)
      server.closeAllConnections()
    })
    await rm(dataDir, { recursive: true, force: true })
  })
  const base = `http://127.0.0.1:${server.address().port}`
  const login = await fetch(base + '/api/admin/login', {
    method: 'POST', headers: { authorization: 'Bearer admin-secret' }
  })
  assert.equal(login.status, 200)
  const { token } = await login.json()
  return { base, admin: makeClient(base, token), token }
}

test('semver 比较：数值比较、预发布版本低于正式版本、非法版本拒绝', () => {
  assert.ok(compareVersions('0.10.0', '0.3.0') > 0)
  assert.ok(compareVersions('0.2.0', '0.10.0') < 0)
  assert.ok(compareVersions('1.0.0', '1.0.0') === 0)
  assert.ok(compareVersions('1.0.0', '1.0.0-beta.1') > 0)
  assert.ok(compareVersions('1.0.0-beta.2', '1.0.0-beta.10') < 0)
  assert.equal(validVersion('0.2.0'), true)
  assert.equal(validVersion('0.2.0-rc.1'), true)
  assert.equal(validVersion('0.2'), false)
  assert.equal(validVersion('1.02.0'), false)
  assert.equal(validVersion('v1.0.0'), false)
})

test('管理后台邮箱发信：保存 QQ 配置、测试邮件、验证码发信、停用/移除与优先级', async t => {
  const calls = []
  const sent = []
  const transportFactory = options => {
    calls.push(options)
    return {
      async verify() {},
      async sendMail(message) { sent.push({ options, message }) }
    }
  }
  const env = { XIAOS_MAIL_MODE: 'qq', QQ_EMAIL: 'env@qq.com', QQ_AUTH_CODE: 'env-code' }
  const { base, admin } = await boot(t, { env, transportFactory })
  const app = makeClient(base)

  // 未携带管理凭证不能读取或修改配置
  assert.equal((await app.request('admin/mail')).status, 401)
  assert.equal((await app.request('admin/mail', { method: 'PUT', body: { enabled: false } })).status, 401)

  // 初始使用环境变量（启动器）配置
  const initial = await admin.request('admin/mail')
  assert.equal(initial.status, 200)
  assert.equal(initial.body.configured, false)
  assert.equal(initial.body.enabled, false)
  assert.equal(initial.body.hasPass, false)
  assert.equal(initial.body.envConfigured, true)
  assert.equal(initial.body.effective.source, 'env')
  assert.equal(initial.body.effective.mode, 'qq')
  assert.equal(initial.body.effective.host, 'smtp.qq.com')
  assert.equal(initial.body.effective.port, 465)
  assert.equal(initial.body.effective.user, 'env@qq.com')
  assert.deepEqual(initial.body.preset, { host: 'smtp.qq.com', port: 465, secure: true })
  assert.equal(calls[0].host, 'smtp.qq.com')
  assert.equal(calls[0].port, 465)
  assert.equal(calls[0].secure, true)
  assert.equal(calls[0].auth.user, 'env@qq.com')

  // 校验失败路径
  assert.equal((await admin.request('admin/mail', { method: 'PUT', body: { enabled: true, user: 'foo@gmail.com', pass: 'x' } })).status, 400)
  assert.equal((await admin.request('admin/mail', { method: 'PUT', body: { enabled: true, user: '123456@qq.com', pass: '' } })).status, 400)
  assert.equal((await admin.request('admin/mail', { method: 'PUT', body: { enabled: true, user: '123456@qq.com', pass: 'auth-code', from: 'Other <other@qq.com>' } })).status, 400)
  assert.equal((await admin.request('admin/mail', { method: 'PUT', body: { enabled: false } })).status, 400)

  // 保存并启用 QQ 邮箱
  const saved = await admin.request('admin/mail', {
    method: 'PUT', body: { enabled: true, user: ' 123456@qq.com ', pass: 'qq-auth-code', from: '星轨写作 <123456@qq.com>' }
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.configured, true)
  assert.equal(saved.body.enabled, true)
  assert.equal(saved.body.user, '123456@qq.com')
  assert.equal(saved.body.hasPass, true)
  assert.equal(saved.body.effective.source, 'admin')
  assert.equal(saved.body.effective.mode, 'qq')
  assert.equal(saved.body.effective.user, '123456@qq.com')
  assert.equal(saved.body.effective.from, '星轨写作 <123456@qq.com>')
  assert.ok(saved.body.updatedAt)
  assert.equal(JSON.stringify(saved.body).includes('qq-auth-code'), false, '接口不得返回授权码')

  // 发送测试邮件（默认发给 QQ 账号自己；可指定收件人）
  const test1 = await admin.request('admin/mail/test', { body: { to: 'dest@example.com' } })
  assert.equal(test1.status, 200)
  assert.deepEqual(test1.body, { ok: true, to: 'dest@example.com' })
  const lastCall = calls.at(-1)
  assert.equal(lastCall.host, 'smtp.qq.com')
  assert.equal(lastCall.port, 465)
  assert.equal(lastCall.secure, true)
  assert.equal(lastCall.tls.minVersion, 'TLSv1.2')
  assert.deepEqual(lastCall.auth, { user: '123456@qq.com', pass: 'qq-auth-code' })
  assert.equal(sent.at(-1).message.from, '星轨写作 <123456@qq.com>')
  assert.match(sent.at(-1).message.subject, /邮箱发信测试/)
  assert.equal(sent.at(-1).message.to, 'dest@example.com')
  const test2 = await admin.request('admin/mail/test', { body: {} })
  assert.equal(test2.status, 200)
  assert.equal(test2.body.to, '123456@qq.com')
  assert.equal((await admin.request('admin/mail/test', { body: { to: 'not-an-email' } })).status, 400)

  // 注册验证码邮件通过管理后台配置的 QQ 邮箱发出
  const sentBeforeCode = sent.length
  const codeSent = await app.request('auth/email-code', { body: { email: 'student@example.com' } })
  assert.equal(codeSent.status, 200)
  assert.equal(codeSent.body.sent, true)
  assert.equal(sent.length, sentBeforeCode + 1)
  assert.equal(sent.at(-1).message.to, 'student@example.com')
  assert.match(sent.at(-1).message.subject, /注册邮箱验证码/)
  assert.equal(sent.at(-1).message.from, '星轨写作 <123456@qq.com>')
  assert.equal(sent.at(-1).options.auth.user, '123456@qq.com')
  assert.equal(sent.at(-1).options.auth.pass, 'qq-auth-code')

  // 编辑配置但保留授权码：同账号不填授权码可复用
  const reused = await admin.request('admin/mail', { method: 'PUT', body: { enabled: true, user: '123456@qq.com', from: '星轨写作 <123456@qq.com>' } })
  assert.equal(reused.status, 200)
  assert.equal(reused.body.hasPass, true)
  const reusedTest = await admin.request('admin/mail/test', { body: { to: 'dest2@example.com' } })
  assert.equal(reusedTest.status, 200)
  assert.equal(calls.at(-1).auth.pass, 'qq-auth-code')

  // 更换账号但不填授权码必须报错，原配置保持不变
  const changed = await admin.request('admin/mail', { method: 'PUT', body: { enabled: true, user: '654321@qq.com', from: '' } })
  assert.equal(changed.status, 400)
  assert.equal((await admin.request('admin/mail')).body.user, '123456@qq.com')

  // 停用管理后台配置：不回落到启动器环境变量，并给出明确错误
  const disabled = await admin.request('admin/mail', { method: 'PUT', body: { enabled: false } })
  assert.equal(disabled.status, 200)
  assert.equal(disabled.body.configured, true)
  assert.equal(disabled.body.enabled, false)
  assert.equal(disabled.body.hasPass, true)
  assert.equal(disabled.body.effective.source, 'none')
  assert.equal(disabled.body.effective.mode, 'off')
  const disabledTest = await admin.request('admin/mail/test', { body: {} })
  assert.equal(disabledTest.status, 503)
  assert.match(disabledTest.body.error, /停用/)
  const blockedCode = await app.request('auth/email-code', { body: { email: 'blocked@example.com' } })
  assert.equal(blockedCode.status, 503)
  assert.match(blockedCode.body.error, /停用/)

  // 重新启用（沿用已保存的授权码）
  const reenabled = await admin.request('admin/mail', { method: 'PUT', body: { enabled: true, user: '123456@qq.com' } })
  assert.equal(reenabled.status, 200)
  assert.equal(reenabled.body.enabled, true)

  // 移除后台配置后回落到启动器环境变量配置
  const removed = await admin.request('admin/mail', { method: 'DELETE' })
  assert.equal(removed.status, 200)
  assert.equal(removed.body.configured, false)
  assert.equal(removed.body.effective.source, 'env')
  assert.equal(removed.body.effective.user, 'env@qq.com')
  const envTest = await admin.request('admin/mail/test', { body: { to: 'env-dest@example.com' } })
  assert.equal(envTest.status, 200)
  assert.equal(sent.at(-1).options.auth.user, 'env@qq.com')
  assert.equal((await admin.request('admin/mail', { method: 'DELETE' })).status, 404)

  // 管理端事件留痕
  const events = await admin.request('admin/events')
  const actions = events.body.events.map(event => event.action)
  for (const action of ['保存邮箱发信', '移除邮箱发信']) assert.ok(actions.includes(action), `缺少管理事件 ${action}`)
  assert.equal(events.body.events.some(event => JSON.stringify(event).includes('qq-auth-code')), false, '事件日志不得包含授权码')
})

test('管理后台用户管理：新建、调分、重置密码、修改/清除邮箱、停用启用与删除', async t => {
  const { base, admin } = await boot(t)
  const app = makeClient(base)

  // 新建用户：带初始积分、会员天数、已验证邮箱
  const created = await admin.request('admin/users/create', {
    body: { username: '管理测试', password: 'Password-1', name: '测试昵称', email: 'managed@example.com', points: 50, memberDays: 10 }
  })
  assert.equal(created.status, 200)
  assert.equal(created.body.ok, true)
  const user = created.body.user
  assert.ok(Number.isInteger(user.id) && user.id > 1)
  assert.equal(user.username, '管理测试')
  assert.equal(user.name, '测试昵称')
  assert.equal(user.email, 'managed@example.com')
  assert.ok(user.emailVerifiedAt)
  assert.equal(user.points, 50)
  assert.equal(user.disabled, 0)
  assert.equal(user.sessions, 0)
  const memberDays = Math.round((Date.parse(user.memberUntil) - Date.now()) / 86_400_000)
  assert.ok(memberDays >= 9 && memberDays <= 10)

  // 新建校验
  assert.equal((await admin.request('admin/users/create', { body: { username: '管理测试', password: 'Password-1' } })).status, 409)
  assert.equal((await admin.request('admin/users/create', { body: { username: '另一用户', password: 'Password-1', email: 'managed@example.com' } })).status, 409)
  assert.equal((await admin.request('admin/users/create', { body: { username: 'x', password: 'Password-1' } })).status, 400)
  assert.equal((await admin.request('admin/users/create', { body: { username: '短密码', password: 'short' } })).status, 400)
  assert.equal((await admin.request('admin/users/create', { body: { username: '坏邮箱', password: 'Password-1', email: 'bad' } })).status, 400)
  assert.equal((await admin.request('admin/users/create', { body: { username: '坏积分', password: 'Password-1', points: -1 } })).status, 400)
  assert.equal((await admin.request('admin/users/create', { body: { username: '坏天数', password: 'Password-1', memberDays: 4000 } })).status, 400)
  // 普通用户会话不能调用管理端
  const other = await admin.request('admin/users/create', { body: { username: '普通用户B', password: 'Password-1', email: 'b@example.com' } })
  assert.equal(other.status, 200)
  assert.equal((await app.request('admin/users/create', { body: { username: '越权', password: 'Password-1' } })).status, 401)

  // 用户使用邮箱+密码登录（注册 IP 与本机相同，无需异地验证）
  const login = await app.request('auth/login', { body: { email: 'managed@example.com', password: 'Password-1' } })
  assert.equal(login.status, 200)
  assert.equal(login.body.username, '管理测试')
  assert.equal((await app.request('account')).status, 200)
  // 已绑定邮箱的账号不能用用户名登录
  const nameLogin = await app.request('auth/login', { body: { username: '管理测试', password: 'Password-1' }, keepCookie: false })
  assert.equal(nameLogin.status, 400)

  // 调整积分（正负），写入账单；参数错误被拒绝
  const addPoints = await admin.request('admin/users/manage', { body: { userId: user.id, action: 'points', delta: 25, reason: '活动补发' } })
  assert.equal(addPoints.status, 200)
  let account = (await admin.request('admin/users')).body.users.find(item => item.id === user.id)
  assert.equal(account.points, 75)
  assert.equal((await admin.request('admin/users/manage', { body: { userId: user.id, action: 'points', delta: -100, reason: '扣减过多' } })).status, 402)
  assert.equal((await admin.request('admin/users/manage', { body: { userId: user.id, action: 'points', delta: 0, reason: '零' } })).status, 400)
  assert.equal((await admin.request('admin/users/manage', { body: { userId: user.id, action: 'points', delta: 5 } })).status, 400)
  const deduct = await admin.request('admin/users/manage', { body: { userId: user.id, action: 'points', delta: -20, reason: '活动回收' } })
  assert.equal(deduct.status, 200)
  account = (await admin.request('admin/users')).body.users.find(item => item.id === user.id)
  assert.equal(account.points, 55)
  const history = (await admin.request(`admin/events?userId=${user.id}`)).body.events.map(event => event.action)
  assert.ok(history.includes('调整积分'))
  const detail = await admin.request(`admin/events?userId=${user.id}`)
  assert.ok(detail.body.events.some(event => event.action === '调整积分' && event.detail.includes('活动回收')))

  // 重置密码：目标用户现有会话全部失效，旧密码不可登录，新密码可登录
  const reset = await admin.request('admin/users/manage', { body: { userId: user.id, action: 'password', password: 'NewPassword-2', reason: '用户忘记密码' } })
  assert.equal(reset.status, 200)
  assert.equal((await app.request('account')).status, 401)
  const oldPass = await makeClient(base).request('auth/login', { body: { email: 'managed@example.com', password: 'Password-1' } })
  assert.equal(oldPass.status, 401)
  const app2 = makeClient(base)
  const newPass = await app2.request('auth/login', { body: { email: 'managed@example.com', password: 'NewPassword-2' } })
  assert.equal(newPass.status, 200)
  assert.equal((await app2.request('account')).status, 200)
  assert.equal((await admin.request('admin/users/manage', { body: { userId: user.id, action: 'password', password: 'short' } })).status, 400)

  // 修改邮箱：旧邮箱不能再登录，新邮箱可登录；邮箱冲突被拒绝
  const emailChange = await admin.request('admin/users/manage', { body: { userId: user.id, action: 'email', email: 'Managed2@Example.com', reason: '更正邮箱' } })
  assert.equal(emailChange.status, 200)
  account = (await admin.request('admin/users')).body.users.find(item => item.id === user.id)
  assert.equal(account.email, 'managed2@example.com')
  assert.ok(account.emailVerifiedAt)
  assert.equal((await app2.request('account')).status, 401)
  assert.equal((await makeClient(base).request('auth/login', { body: { email: 'managed@example.com', password: 'NewPassword-2' } })).status, 401)
  const app3 = makeClient(base)
  assert.equal((await app3.request('auth/login', { body: { email: 'managed2@example.com', password: 'NewPassword-2' } })).status, 200)
  assert.equal((await admin.request('admin/users/manage', { body: { userId: user.id, action: 'email', email: 'b@example.com' } })).status, 409)

  // 清除邮箱后可用用户名登录，再重新绑定由管理员设置的邮箱
  assert.equal((await admin.request('admin/users/manage', { body: { userId: user.id, action: 'email', email: '' } })).status, 200)
  account = (await admin.request('admin/users')).body.users.find(item => item.id === user.id)
  assert.equal(account.email, null)
  assert.equal(account.emailVerifiedAt, null)
  assert.equal((await app3.request('account')).status, 401)
  const legacy = makeClient(base)
  assert.equal((await legacy.request('auth/login', { body: { username: '管理测试', password: 'NewPassword-2' } })).status, 200)
  assert.equal((await admin.request('admin/users/manage', { body: { userId: user.id, action: 'email', email: 'managed3@example.com' } })).status, 200)
  assert.equal((await legacy.request('account')).status, 401)

  // 停用/启用、强制下线沿用原逻辑
  assert.equal((await admin.request('admin/users/manage', { body: { userId: user.id, action: 'disable', reason: '违规处理' } })).status, 200)
  const disabledLogin = await makeClient(base).request('auth/login', { body: { email: 'managed3@example.com', password: 'NewPassword-2' } })
  assert.equal(disabledLogin.status, 403)
  assert.equal((await admin.request('admin/users/manage', { body: { userId: user.id, action: 'enable', reason: '申诉通过' } })).status, 200)
  const app4 = makeClient(base)
  assert.equal((await app4.request('auth/login', { body: { email: 'managed3@example.com', password: 'NewPassword-2' } })).status, 200)
  assert.equal((await admin.request('admin/users/manage', { body: { userId: user.id, action: 'logout', reason: '安全下线' } })).status, 200)
  assert.equal((await app4.request('account')).status, 401)

  // 非法操作与不存在用户
  assert.equal((await admin.request('admin/users/manage', { body: { userId: user.id, action: 'nonsense', reason: 'x' } })).status, 400)
  assert.equal((await admin.request('admin/users/manage', { body: { userId: 99999, action: 'logout', reason: 'x' } })).status, 404)
  assert.equal((await admin.request('admin/users/manage', { body: { userId: 1, action: 'delete', reason: '不能删系统账号' } })).status, 400)

  // 删除用户：账号与其数据移除，管理端列表/详情不再可见，删除原因与对象进入管理事件
  const otherId = other.body.user.id
  const deleted = await admin.request('admin/users/manage', { body: { userId: otherId, action: 'delete', reason: '测试清理' } })
  assert.equal(deleted.status, 200)
  assert.equal((await admin.request('admin/users')).body.users.some(item => item.id === otherId), false)
  assert.equal((await admin.request(`admin/state?userId=${otherId}`)).status, 404)
  assert.equal((await makeClient(base).request('auth/login', { body: { email: 'b@example.com', password: 'Password-1' } })).status, 401)
  const adminEvents = (await admin.request('admin/events')).body.events
  assert.ok(adminEvents.some(event => event.action === '删除用户' && event.detail.includes('普通用户B') && event.detail.includes('测试清理')))
  assert.ok(adminEvents.some(event => event.action === '创建用户'))
})

test('管理后台公告：增删改、置顶排序、启用状态与公开列表校验', async t => {
  const { base, admin } = await boot(t)
  const anon = makeClient(base)
  assert.equal((await anon.request('admin/announcements')).status, 401)
  assert.equal((await admin.request('admin/announcements')).body.announcements.length, 0)

  // 需要一个登录用户读取公开公告
  const created = await admin.request('admin/users/create', {
    body: { username: '测试读者', password: 'Password-1', email: 'reader@example.com' }
  })
  assert.equal(created.status, 200)
  const reader = makeClient(base)
  assert.equal((await reader.request('auth/login', { body: { email: 'reader@example.com', password: 'Password-1' } })).status, 200)
  assert.deepEqual((await reader.request('announcements')).body, { announcements: [] })

  // 校验
  assert.equal((await admin.request('admin/announcements/save', { body: { title: '', body: '正文' } })).status, 400)
  assert.equal((await admin.request('admin/announcements/save', { body: { title: '标题', body: '' } })).status, 400)
  assert.equal((await admin.request('admin/announcements/save', { body: { title: '标题', body: '正文', type: 'unknown' } })).status, 400)
  assert.equal((await admin.request('admin/announcements/save', { body: { title: '标题', body: '正文', pinned: 'yes' } })).status, 400)
  assert.equal((await admin.request('admin/announcements/save', { body: { title: '标'.repeat(81), body: '正文' } })).status, 400)
  assert.equal((await admin.request('admin/announcements/save', { body: { title: '标题', body: '长'.repeat(4001) } })).status, 400)

  // 创建：置顶重要公告 + 未启用草稿 + 普通公告
  const first = await admin.request('admin/announcements/save', { body: { title: '重要公告', body: '第一行\n第二行', type: 'important', pinned: true, enabled: true } })
  assert.equal(first.status, 200)
  assert.ok(Number.isInteger(first.body.id))
  const draft = await admin.request('admin/announcements/save', { body: { title: '草稿公告', body: '尚未启用', type: 'info', pinned: false, enabled: false } })
  assert.equal(draft.status, 200)
  const plain = await admin.request('admin/announcements/save', { body: { title: '普通公告', body: '维护通知', type: 'maintenance', pinned: false, enabled: true } })
  assert.equal(plain.status, 200)

  let adminList = (await admin.request('admin/announcements')).body.announcements
  assert.deepEqual(adminList.map(item => item.id), [first.body.id, plain.body.id, draft.body.id])
  assert.equal(adminList[0].pinned, true)
  assert.equal(adminList[2].enabled, false)
  assert.equal(adminList.find(item => item.id === plain.body.id).type, 'maintenance')

  // 公开列表只返回启用项，不含 enabled 字段；置顶优先
  let visible = (await reader.request('announcements')).body.announcements
  assert.deepEqual(visible.map(item => item.id), [first.body.id, plain.body.id])
  assert.deepEqual(Object.keys(visible[0]).sort(), ['body', 'createdAt', 'id', 'pinned', 'title', 'type', 'updatedAt'])
  assert.equal(visible[0].body, '第一行\n第二行')
  assert.equal(visible[0].pinned, true)

  // 编辑：取消置顶并修改内容；时间更新
  const beforeEdit = adminList.find(item => item.id === first.body.id)
  const edited = await admin.request('admin/announcements/save', {
    body: { id: first.body.id, title: '重要公告（更新）', body: '新的正文\n含换行', type: 'important', pinned: false, enabled: true }
  })
  assert.equal(edited.status, 200)
  adminList = (await admin.request('admin/announcements')).body.announcements
  assert.deepEqual(adminList.map(item => item.id), [plain.body.id, draft.body.id, first.body.id])
  const editedItem = adminList.find(item => item.id === first.body.id)
  assert.equal(editedItem.title, '重要公告（更新）')
  assert.equal(editedItem.pinned, false)
  assert.equal(editedItem.createdAt, beforeEdit.createdAt)
  assert.ok(Date.parse(editedItem.updatedAt) >= Date.parse(beforeEdit.updatedAt))
  visible = (await reader.request('announcements')).body.announcements
  assert.deepEqual(visible.map(item => item.title), ['普通公告', '重要公告（更新）'])

  // 启用草稿；无 id 的更新目标返回 404
  assert.equal((await admin.request('admin/announcements/save', {
    body: { id: draft.body.id, title: '草稿公告', body: '现已启用', type: 'info', pinned: false, enabled: true }
  })).status, 200)
  visible = (await reader.request('announcements')).body.announcements
  assert.equal(visible.length, 3)
  assert.equal(visible[0].id, plain.body.id)
  assert.equal((await admin.request('admin/announcements/save', {
    body: { id: 99999, title: '不存在', body: '正文', type: 'info', pinned: false, enabled: true }
  })).status, 404)

  // 删除：公开与后台列表同步；重复删除 404
  const removed = await admin.request(`admin/announcements/${plain.body.id}`, { method: 'DELETE' })
  assert.equal(removed.status, 200)
  visible = (await reader.request('announcements')).body.announcements
  assert.deepEqual(visible.map(item => item.id), [draft.body.id, first.body.id])
  assert.equal((await admin.request(`admin/announcements/${plain.body.id}`, { method: 'DELETE' })).status, 404)
  assert.equal((await admin.request('admin/announcements/not-a-number', { method: 'DELETE' })).status, 400)
  assert.equal((await reader.request('admin/announcements')).status, 401)

  // 管理事件记录发布/编辑/删除
  const actions = (await admin.request('admin/events')).body.events.map(event => event.action)
  for (const action of ['发布公告', '编辑公告', '删除公告']) assert.ok(actions.includes(action), `缺少管理事件 ${action}`)
})

test('软件更新推送：草稿/发布、语义版本排序、最新版本公开接口与校验', async t => {
  const { base, admin } = await boot(t)
  const anon = makeClient(base)

  // 公开接口无需登录；初始无更新
  const empty = await anon.request('update')
  assert.equal(empty.status, 200)
  assert.equal(empty.body.currentVersion, packageVersion)
  assert.equal(empty.body.latest, null)
  assert.equal((await anon.request('admin/updates')).status, 401)

  // 新建草稿：用户不可见
  const draft = await admin.request('admin/updates/save', {
    body: { version: '0.2.0', notes: '草稿说明', url: '', force: false, published: false }
  })
  assert.equal(draft.status, 200)
  assert.equal((await anon.request('update')).body.latest, null)

  // 校验
  assert.equal((await admin.request('admin/updates/save', { body: { version: '0.3', notes: '', url: '', force: false, published: true } })).status, 400)
  assert.equal((await admin.request('admin/updates/save', { body: { version: 'v0.3.0', notes: '', url: '', force: false, published: true } })).status, 400)
  assert.equal((await admin.request('admin/updates/save', { body: { version: '0.3.0', notes: '', url: 'javascript:alert(1)', force: false, published: true } })).status, 400)
  assert.equal((await admin.request('admin/updates/save', { body: { version: '0.3.0', notes: '', url: 'https://user:pass@example.com/a.exe', force: false, published: true } })).status, 400)
  assert.equal((await admin.request('admin/updates/save', { body: { version: '0.3.0', notes: '', url: '', force: 'yes', published: true } })).status, 400)
  assert.equal((await admin.request('admin/updates/save', { body: { version: '0.3.0', notes: '长'.repeat(4001), url: '', force: false, published: true } })).status, 400)
  assert.equal((await admin.request('admin/updates/save', { body: { version: '0.2.0', notes: '', url: '', force: false, published: true } })).status, 409)

  // 发布 0.3.0（强制更新，带下载地址与多行说明）
  const release = await admin.request('admin/updates/save', {
    body: {
      version: '0.3.0',
      notes: '新增公告中心\n修复若干问题',
      url: 'https://example.com/download/xinggui-0.3.0.exe',
      force: true, published: true
    }
  })
  assert.equal(release.status, 200)
  let latest = (await anon.request('update')).body.latest
  assert.equal(latest.version, '0.3.0')
  assert.equal(latest.notes, '新增公告中心\n修复若干问题')
  assert.equal(latest.url, 'https://example.com/download/xinggui-0.3.0.exe')
  assert.equal(latest.force, true)
  assert.ok(latest.publishedAt)
  assert.equal(latest.id, release.body.id)
  // 公开字段不包含草稿/未发布信息
  assert.deepEqual(Object.keys(latest).sort(), ['force', 'id', 'notes', 'publishedAt', 'url', 'version'])

  // 编辑发布 0.2.0（草稿转发布）：最新仍为 0.3.0
  assert.equal((await admin.request('admin/updates/save', {
    body: { id: draft.body.id, version: '0.2.0', notes: '草稿转发布', url: '', force: false, published: true }
  })).status, 200)
  assert.equal((await anon.request('update')).body.latest.version, '0.3.0')

  // 0.10.0 按数值比较应高于 0.3.0；预发布版本不应超过正式版本
  assert.equal((await admin.request('admin/updates/save', {
    body: { version: '0.10.0', notes: '十号版本', url: 'http://example.com/dl/0.10.0.exe', force: false, published: true }
  })).status, 200)
  assert.equal((await anon.request('update')).body.latest.version, '0.10.0')
  assert.equal((await anon.request('update')).body.latest.url, 'http://example.com/dl/0.10.0.exe')
  assert.equal((await admin.request('admin/updates/save', {
    body: { version: '0.10.0-beta.1', notes: '预发布', url: '', force: false, published: true }
  })).status, 200)
  assert.equal((await anon.request('update')).body.latest.version, '0.10.0')
  // 未发布的更高版本不生效
  assert.equal((await admin.request('admin/updates/save', {
    body: { version: '9.9.9', notes: '未发布', url: '', force: false, published: false }
  })).status, 200)
  assert.equal((await anon.request('update')).body.latest.version, '0.10.0')

  // 后台列表按版本从新到旧（数值序）
  const listed = (await admin.request('admin/updates')).body
  assert.equal(listed.currentVersion, packageVersion)
  assert.deepEqual(listed.updates.map(item => item.version), ['9.9.9', '0.10.0', '0.10.0-beta.1', '0.3.0', '0.2.0'])
  assert.equal(listed.updates.find(item => item.version === '9.9.9').published, false)
  assert.equal(listed.updates.find(item => item.version === '0.3.0').force, true)

  // 撤回 0.10.0 后，最新变为预发布 0.10.0-beta.1；再撤回它后变为 0.3.0
  const current = listed.updates.find(item => item.version === '0.10.0')
  const beta = listed.updates.find(item => item.version === '0.10.0-beta.1')
  assert.equal((await admin.request('admin/updates/save', { body: { id: current.id, version: '0.10.0', notes: '十号版本', url: 'http://example.com/dl/0.10.0.exe', force: false, published: false } })).status, 200)
  latest = (await anon.request('update')).body.latest
  assert.equal(latest.version, '0.10.0-beta.1')
  assert.equal((await admin.request('admin/updates/save', { body: { id: beta.id, version: '0.10.0-beta.1', notes: '预发布', url: '', force: false, published: false } })).status, 200)
  latest = (await anon.request('update')).body.latest
  assert.equal(latest.version, '0.3.0')
  assert.equal(latest.force, true)

  // 编辑同记录保留版本号允许；改为已存在版本 409；目标不存在 404
  assert.equal((await admin.request('admin/updates/save', { body: { id: current.id, version: '0.10.0', notes: '更新说明', url: '', force: false, published: false } })).status, 200)
  assert.equal((await admin.request('admin/updates/save', { body: { id: current.id, version: '0.3.0', notes: '', url: '', force: false, published: false } })).status, 409)
  assert.equal((await admin.request('admin/updates/save', { body: { id: 99999, version: '1.2.3', notes: '', url: '', force: false, published: false } })).status, 404)

  // 删除 0.3.0 后最新变为 0.2.0；删除全部后为 null；删除不存在 404
  const releaseRow = listed.updates.find(item => item.version === '0.3.0')
  assert.equal((await admin.request(`admin/updates/${releaseRow.id}`, { method: 'DELETE' })).status, 200)
  assert.equal((await anon.request('update')).body.latest.version, '0.2.0')
  assert.equal((await admin.request(`admin/updates/${releaseRow.id}`, { method: 'DELETE' })).status, 404)
  for (const item of (await admin.request('admin/updates')).body.updates) {
    assert.equal((await admin.request(`admin/updates/${item.id}`, { method: 'DELETE' })).status, 200)
  }
  assert.equal((await anon.request('update')).body.latest, null)
  assert.equal((await admin.request('admin/updates/not-a-number', { method: 'DELETE' })).status, 400)

  // 管理事件留痕
  const actions = (await admin.request('admin/events')).body.events.map(event => event.action)
  for (const action of ['保存软件更新', '发布软件更新', '删除软件更新']) assert.ok(actions.includes(action), `缺少管理事件 ${action}`)
})
