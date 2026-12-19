// 管理后台新功能端到端检查：邮箱发信、公告管理、更新推送、用户管理。
// 使用临时数据目录与随机端口启动真实后端，假 SMTP 截获测试邮件，Vite 开发服务器 + Playwright 驱动真实 Chrome；
// 外部网络请求会被拦截，不会读写用户数据或发送真实邮件。先完成 npm ci，再运行：node scripts/admin-features-smoke.mjs
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(root + '/package.json')
const { chromium } = require('playwright-core')
const { startServer } = await import(new URL('../server/index.mjs', import.meta.url).href)
const { createServer: createVite } = await import(pathToFileURL(require.resolve('vite')).href)
const vue = (await import(pathToFileURL(require.resolve('@vitejs/plugin-vue')).href)).default

async function freePort() {
  const s = createNetServer()
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  const port = s.address().port
  await new Promise(resolve => s.close(resolve))
  return port
}

const dataDir = await mkdtemp(join(tmpdir(), 'xa-admin-e2e-data-'))
const viteCache = await mkdtemp(join(tmpdir(), 'xa-admin-e2e-vite-'))
const sent = []
let app, vite, browser
const errors = []
try {
  app = await startServer({
    port: 0, dataDir, adminPassword: 'admin-secret', multiUser: true,
    env: { XIAOS_MAIL_MODE: 'qq', QQ_EMAIL: 'env@qq.com', QQ_AUTH_CODE: 'env-code' },
    transportFactory: () => ({
      async verify() {},
      async sendMail(message) { sent.push(message) }
    })
  })
  const origin = 'http://127.0.0.1:' + app.address().port
  const vitePort = await freePort()
  vite = await createVite({
    configFile: false, root, cacheDir: viteCache, logLevel: 'error', plugins: [vue()],
    define: { __APP_VERSION__: JSON.stringify('0.1.0') },
    server: { host: '127.0.0.1', port: vitePort, strictPort: true, proxy: { '/api': { target: origin, changeOrigin: false } } }
  })
  await vite.listen()
  const devOrigin = 'http://127.0.0.1:' + vitePort

  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(30000)
  page.on('pageerror', error => errors.push('pageerror: ' + error.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push('console: ' + msg.text()) })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.origin === devOrigin || url.origin === origin || url.protocol === 'data:' || url.protocol === 'blob:' ? route.continue() : route.abort()
  })
  const tid = id => page.getByTestId(id)
  const click = async id => { await tid(id).click() }
  const api = (method, path) => page.waitForResponse(r => r.request().method() === method && new URL(r.url()).pathname === '/api/admin/' + path)
  const text = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim()

  await page.goto(devOrigin + '/#/admin')
  await page.locator('#xa-password').waitFor({ timeout: 45000 })
  await page.locator('#xa-password').fill('admin-secret')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await tid('admin-tab-mail').waitFor({ timeout: 45000 })
  console.log('OK 1 管理后台登录 + 新侧栏 tab 出现')

  // ---------- 邮箱发信 ----------
  await click('admin-tab-mail')
  await tid('mail-user').waitFor()
  await page.locator('.mail-side .xa-tag', { hasText: '当前生效：启动器 / 环境变量配置' }).waitFor()
  assert.equal(await tid('mail-test-send').isDisabled(), false, '有环境变量配置时测试按钮应可用')
  await tid('mail-user').fill('123456@qq.com')
  await tid('mail-pass').fill('auth-code-e2e')
  await tid('mail-from').fill('星轨写作 <123456@qq.com>')
  let p = api('PUT', 'mail'); await click('mail-submit'); let r = await p
  assert.equal(r.status(), 200, '首次保存失败 ' + await r.text())
  let body = r.request().postDataJSON()
  assert.equal(body.enabled, true); assert.equal(body.user, '123456@qq.com'); assert.equal(body.pass, 'auth-code-e2e'); assert.equal(body.from, '星轨写作 <123456@qq.com>')
  await page.locator('.mail-side .xa-tag', { hasText: '当前生效：管理后台配置' }).waitFor()
  assert.equal(await tid('mail-test-send').isDisabled(), false, '生效后测试按钮应可用')
  assert.equal(await tid('mail-pass').inputValue(), '', '授权码不得回填显示')
  await tid('mail-test-to').fill('reader@example.com')
  p = api('POST', 'mail/test'); await click('mail-test-send'); r = await p
  assert.equal(r.status(), 200, '测试发信失败 ' + await r.text())
  await page.getByText('测试邮件已发送至 reader@example.com').waitFor()
  assert.equal(sent.length, 1); assert.equal(sent[0].to, 'reader@example.com')
  assert.ok(String(sent[0].from).includes('123456@qq.com'))
  console.log('OK 2 邮箱：保存并启用 → 测试发信成功（假 SMTP）')

  // 修改发件人，授权码留空不变
  await tid('mail-from').fill('新发件人 <123456@qq.com>')
  p = api('PUT', 'mail'); await click('mail-submit'); r = await p
  assert.equal(r.status(), 200, '留空授权码保存失败 ' + await r.text())
  body = r.request().postDataJSON()
  assert.equal(body.pass, undefined); assert.equal(body.from, '新发件人 <123456@qq.com>'); assert.equal(body.user, '123456@qq.com')
  await page.locator('.mail-side', { hasText: '新发件人 <123456@qq.com>' }).waitFor()
  await page.waitForTimeout(300)
  // 停用
  p = api('PUT', 'mail'); await click('mail-disable'); r = await p
  assert.equal(r.status(), 200, '停用失败 ' + await r.text())
  await page.locator('.mail-side .xa-tag', { hasText: '后台已停用' }).waitFor()
  assert.ok((await text(tid('mail-submit'))).includes('启用并保存'))
  assert.equal(await tid('mail-test-send').isDisabled(), true, '停用后测试按钮应禁用')
  // 启用并保存（用户未改、授权码留空）
  p = api('PUT', 'mail'); await click('mail-submit'); r = await p
  assert.equal(r.status(), 200, '重新启用失败 ' + await r.text())
  body = r.request().postDataJSON(); assert.equal(body.enabled, true); assert.equal(body.pass, undefined)
  await page.locator('.mail-side .xa-tag', { hasText: '当前生效：管理后台配置' }).waitFor()
  // 移除后台配置
  await click('mail-remove')
  await tid('mail-remove-confirm').waitFor()
  p = api('DELETE', 'mail'); await click('mail-remove-confirm'); r = await p
  assert.equal(r.status(), 200, '移除失败 ' + await r.text())
  await page.locator('.mail-side .xa-tag', { hasText: '当前生效：启动器 / 环境变量配置' }).waitFor()
  assert.equal(await tid('mail-user').inputValue(), '', '移除后表单应清空')
  console.log('OK 3 邮箱：改发件人不重填授权码 → 停用 → 重新启用 → 移除配置')

  // ---------- 公告管理 ----------
  await click('admin-tab-announcements')
  await tid('ann-create').waitFor()
  await click('ann-create')
  await tid('ann-title').waitFor()
  await tid('ann-title').fill('系统维护通知')
  await tid('ann-body').fill('第一行\n第二行：维护期间暂停生成。')
  await tid('ann-type').selectOption('important')
  await tid('ann-pinned').click()
  p = api('POST', 'announcements/save'); await click('ann-submit'); r = await p
  assert.equal(r.status(), 200, '新建公告失败 ' + await r.text())
  const ann = (await r.json()).id
  body = r.request().postDataJSON()
  assert.equal(body.title, '系统维护通知'); assert.equal(body.type, 'important'); assert.equal(body.pinned, true); assert.equal(body.enabled, true)
  await tid('ann-card-' + ann).waitFor()
  assert.ok((await text(tid('ann-card-' + ann))).includes('系统维护通知'))
  // 快捷切换启用
  p = api('POST', 'announcements/save'); await click('ann-toggle-' + ann); r = await p
  assert.equal(r.status(), 200, '切换公告启用失败 ' + await r.text())
  body = r.request().postDataJSON()
  assert.equal(body.id, ann); assert.equal(body.enabled, false); assert.equal(body.title, '系统维护通知'); assert.equal(body.type, 'important'); assert.equal(body.pinned, true)
  await page.waitForTimeout(300)
  // 编辑
  await click('ann-edit-' + ann)
  await tid('ann-title').waitFor()
  await tid('ann-title').fill('系统维护通知（更新）')
  await tid('ann-body').fill('维护已完成。')
  await tid('ann-type').selectOption('info')
  await tid('ann-pinned').click()
  p = api('POST', 'announcements/save'); await click('ann-submit'); r = await p
  assert.equal(r.status(), 200, '编辑公告失败 ' + await r.text())
  await page.waitForTimeout(400)
  const annCard = await text(tid('ann-card-' + ann))
  assert.ok(annCard.includes('系统维护通知（更新）'), '卡片未显示新标题: ' + annCard)
  assert.ok(annCard.includes('已停用') || annCard.includes('停用'), '卡片未反映停用状态: ' + annCard)
  // 删除
  await click('ann-delete-' + ann)
  await tid('ann-delete-confirm').waitFor()
  p = api('DELETE', 'announcements/' + ann); await click('ann-delete-confirm'); r = await p
  assert.equal(r.status(), 200, '删除公告失败 ' + await r.text())
  await tid('ann-empty-create').waitFor()
  console.log('OK 4 公告：新建(重要+置顶) → 快捷停用 → 编辑 → 确认删除 → 空态')

  // ---------- 更新推送 ----------
  await click('admin-tab-updates')
  await tid('update-create').waitFor()
  assert.ok((await text(page.locator('.upd-head, .upd-top, .upd-intro').first())).includes('0.1.0') || (await page.locator('body').innerText()).includes('0.1.0'))
  await click('update-create')
  await tid('update-version').waitFor()
  await tid('update-version').fill('0.2')
  await tid('update-notes').fill('修复若干问题\n新增更新推送')
  await tid('update-url').fill('https://example.com/download/xinggui-0.2.0.exe')
  await click('update-submit')
  await page.getByText('版本号须为 MAJOR.MINOR.PATCH 格式（三段非负整数），例如 0.2.0。').waitFor()
  console.log('OK 5 更新：前端拦截非法版本号 0.2（未发请求）')
  await tid('update-version').fill('0.2.0')
  // 默认 published=true, force=false；切强制更新
  assert.equal(await tid('update-force').getAttribute('aria-checked'), 'false')
  assert.equal(await tid('update-published').getAttribute('aria-checked'), 'true')
  await tid('update-force').click()
  p = api('POST', 'updates/save'); await click('update-submit'); r = await p
  assert.equal(r.status(), 200, '新建更新失败 ' + await r.text())
  const upd = (await r.json()).id
  body = r.request().postDataJSON()
  assert.equal(body.version, '0.2.0'); assert.equal(body.force, true); assert.equal(body.published, true)
  assert.equal(body.notes, '修复若干问题\n新增更新推送'); assert.equal(body.url, 'https://example.com/download/xinggui-0.2.0.exe')
  await tid('update-card-' + upd).waitFor()
  let updCard = await text(tid('update-card-' + upd))
  assert.ok(updCard.includes('0.2.0') && updCard.includes('已发布') && updCard.includes('强制'), '更新卡片内容异常: ' + updCard)
  // 撤回（快捷发布开关）
  p = api('POST', 'updates/save'); await click('update-publish-' + upd); r = await p
  assert.equal(r.status(), 200, '撤回更新失败 ' + await r.text())
  body = r.request().postDataJSON()
  assert.equal(body.id, upd); assert.equal(body.published, false); assert.equal(body.force, true); assert.equal(body.version, '0.2.0'); assert.equal(body.notes, '修复若干问题\n新增更新推送')
  await page.waitForTimeout(400)
  updCard = await text(tid('update-card-' + upd))
  assert.ok(updCard.includes('草稿'), '撤回后应显示草稿: ' + updCard)
  // 编辑后重新发布
  await click('update-edit-' + upd)
  await tid('update-notes').waitFor()
  await tid('update-notes').fill('修复若干问题\n新增更新推送\n支持邮箱发信')
  await tid('update-published').click()
  p = api('POST', 'updates/save'); await click('update-submit'); r = await p
  assert.equal(r.status(), 200, '编辑更新失败 ' + await r.text())
  body = r.request().postDataJSON(); assert.equal(body.id, upd); assert.equal(body.published, true)
  await page.waitForTimeout(400)
  updCard = await text(tid('update-card-' + upd))
  assert.ok(updCard.includes('已发布'), '重新发布后应显示已发布: ' + updCard)
  // 删除
  await click('update-delete-' + upd)
  await tid('update-delete-confirm').waitFor()
  p = api('DELETE', 'updates/' + upd); await click('update-delete-confirm'); r = await p
  assert.equal(r.status(), 200, '删除更新失败 ' + await r.text())
  await tid('update-empty-create').waitFor()
  console.log('OK 6 更新：新建发布(强制) → 撤回草稿 → 编辑并重新发布 → 删除')

  // ---------- 用户管理 ----------
  await click('admin-tab-users')
  await tid('user-create-open').waitFor()
  await click('user-create-open')
  await tid('user-create-username').waitFor()
  // 先触发一条前端校验：密码过短
  await tid('user-create-username').fill('e2e测试员')
  await tid('user-create-password').fill('short')
  await click('user-create-submit')
  await page.getByText('登录密码长度须为 8 至 128 个字符。').waitFor()
  await tid('user-create-password').fill('Password-1')
  await tid('user-create-name').fill('端到端')
  await tid('user-create-email').fill('e2e@example.com')
  await tid('user-create-points').fill('50')
  await tid('user-create-days').fill('10')
  p = api('POST', 'users/create'); await click('user-create-submit'); r = await p
  assert.equal(r.status(), 200, '创建用户失败 ' + await r.text())
  const created = (await r.json()).user
  const uid = created.id
  body = r.request().postDataJSON()
  assert.equal(body.username, 'e2e测试员'); assert.equal(body.password, 'Password-1'); assert.equal(body.name, '端到端'); assert.equal(body.email, 'e2e@example.com'); assert.equal(body.points, 50); assert.equal(body.memberDays, 10)
  assert.ok(created.emailVerifiedAt, '管理员创建用户邮箱应已验证')
  await tid('user-search').fill('e2e测试员')
  await tid('user-manage-' + uid).waitFor()
  console.log('OK 7 用户：新建（含前端密码校验）→ 列表出现')

  await click('user-manage-' + uid)
  await tid('user-manage-close').waitFor()
  // 账户操作：调整会员天数
  await click('user-tab-account')
  await click('user-action-membership')
  await tid('user-account-days').fill('5')
  await tid('user-account-reason').fill('E2E 赠送会员')
  p = api('POST', 'users/manage'); await click('user-account-submit'); r = await p
  assert.equal(r.status(), 200, '调整会员失败 ' + await r.text())
  body = r.request().postDataJSON()
  assert.equal(body.userId, uid); assert.equal(body.action, 'membership'); assert.equal(body.days, 5); assert.equal(body.reason, 'E2E 赠送会员')
  await page.getByText('调整会员成功').first().waitFor({ timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(500)
  // 账户状态操作成功后弹窗关闭（沿用原有行为），重新打开以继续积分等操作
  await tid('user-manage-' + uid).waitFor()
  await click('user-manage-' + uid)
  await tid('user-manage-close').waitFor()
  // 积分：增加 25
  await click('user-tab-points')
  if ((await tid('user-points-add').getAttribute('aria-checked')) !== 'true') await click('user-points-add')
  await tid('user-points-amount').fill('25')
  await tid('user-points-reason').fill('活动奖励')
  p = api('POST', 'users/manage'); await click('user-points-submit'); r = await p
  assert.equal(r.status(), 200, '增加积分失败 ' + await r.text())
  body = r.request().postDataJSON()
  assert.equal(body.userId, uid); assert.equal(body.action, 'points'); assert.equal(body.delta, 25); assert.equal(body.reason, '活动奖励')
  await page.locator('.user-facts strong', { hasText: /^75$/ }).waitFor()
  // 积分：扣减 5
  await click('user-points-deduct')
  await tid('user-points-amount').fill('5')
  await tid('user-points-reason').fill('误操作扣回')
  p = api('POST', 'users/manage'); await click('user-points-submit'); r = await p
  assert.equal(r.status(), 200, '扣减积分失败 ' + await r.text())
  body = r.request().postDataJSON()
  assert.equal(body.action, 'points'); assert.equal(body.delta, -5); assert.equal(body.reason, '误操作扣回')
  await page.locator('.user-facts strong', { hasText: /^70$/ }).waitFor()
  console.log('OK 8 用户管理：会员天数调整、增加/扣减积分并即时更新')

  // 重置密码
  await click('user-tab-password')
  await tid('user-password-input').fill('NewPassword-2')
  await tid('user-password-reason').fill('用户忘记密码')
  p = api('POST', 'users/manage'); await click('user-password-submit'); r = await p
  assert.equal(r.status(), 200, '重置密码失败 ' + await r.text())
  body = r.request().postDataJSON()
  assert.equal(body.userId, uid); assert.equal(body.action, 'password'); assert.equal(body.password, 'NewPassword-2'); assert.equal(body.reason, '用户忘记密码')
  await page.getByText('密码已重置').first().waitFor()
  assert.equal(await tid('user-password-input').inputValue(), '', '重置后密码输入应清空')
  // 清空邮箱
  await click('user-tab-email')
  await tid('user-email-clear').check()
  await tid('user-email-reason').fill('用户申请解绑')
  p = api('POST', 'users/manage'); await click('user-email-submit'); r = await p
  assert.equal(r.status(), 200, '清除邮箱失败 ' + await r.text())
  body = r.request().postDataJSON()
  assert.equal(body.userId, uid); assert.equal(body.action, 'email'); assert.equal(body.email, ''); assert.equal(body.reason, '用户申请解绑')
  await page.waitForTimeout(400)
  assert.ok(!(await text(page.locator('.user-facts'))).includes('e2e@example.com'), '清除邮箱后摘要仍显示旧邮箱')
  // 重新绑定邮箱
  await tid('user-email-input').fill('e2e-new@example.com')
  await tid('user-email-reason').fill('重新绑定')
  p = api('POST', 'users/manage'); await click('user-email-submit'); r = await p
  assert.equal(r.status(), 200, '修改邮箱失败 ' + await r.text())
  body = r.request().postDataJSON()
  assert.equal(body.action, 'email'); assert.equal(body.email, 'e2e-new@example.com')
  await page.locator('.user-facts', { hasText: 'e2e-new@example.com' }).waitFor()
  console.log('OK 9 用户管理：重置密码、清除与重新绑定邮箱')

  // 删除用户
  await click('user-tab-delete')
  await tid('user-delete-reason').fill('E2E 清理测试账号')
  await tid('user-delete-confirm-input').fill('删除')
  assert.equal(await tid('user-delete-confirm').isDisabled(), false, '填写确认后删除按钮应可用')
  p = api('POST', 'users/manage'); await click('user-delete-confirm'); r = await p
  assert.equal(r.status(), 200, '删除用户失败 ' + await r.text())
  body = r.request().postDataJSON()
  assert.equal(body.userId, uid); assert.equal(body.action, 'delete'); assert.equal(body.reason, 'E2E 清理测试账号')
  await page.waitForFunction(id => !document.querySelector('[data-testid="user-manage-' + id + '"]'), uid)
  assert.equal(await tid('user-manage-' + uid).count(), 0)
  await tid('user-manage-close').waitFor({ state: 'detached' })
  console.log('OK 10 用户管理：确认「删除」后永久删除，弹窗关闭且列表移除')

  assert.deepEqual(errors, [], '浏览器报错: ' + errors.join(' | '))
  console.log('ALL E2E PASSED (fake SMTP sent=' + sent.length + ', no pageerror/console.error)')
} catch (e) {
  console.error('E2E FAILED:', e && e.stack || e)
  if (errors.length) console.error('BROWSER ERRORS:', errors.join(' | '))
  try { if (browser) { const pages = browser.contexts().flatMap(c => c.pages()); if (pages[0]) { console.error('URL:', pages[0].url()); console.error('BODY:', (await pages[0].locator('body').innerText()).slice(0, 1500).replace(/\s+/g, ' ')); } } } catch {}
  process.exitCode = 1
} finally {
  try { await browser?.close() } catch {}
  try { await vite?.close() } catch {}
  try { if (app?.listening) { const closed = once(app, 'close'); app.close(); app.closeAllConnections(); await closed } } catch {}
  await rm(dataDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => {})
  await rm(viteCache, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => {})
}
