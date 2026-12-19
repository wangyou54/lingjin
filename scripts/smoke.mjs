// Run after npm run build. Both servers bind loopback ephemeral ports.
// No profile, database, password, API key or model from a running app is reused.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { startServer } from '../server/index.mjs'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
await access(join(dist, 'index.html')).catch(() => { throw Error('请先运行 npm run build，生成 dist/index.html') })

const address = server => 'http://127.0.0.1:' + server.address().port
const adminPassword = randomUUID()
const apiKey = randomUUID()
const rate = 3
const idea = '停航多年的海港收到了一封来自明天的信。'
const plan = {
  书名: '潮汐信使', 简介: idea, 风格: '简练', 大纲: '收信，破译，出海。', 章纲: '一、潮声来信\n二、渡海',
  人物卡片: '林暮 | 领航员 | 会读潮汐', 地图: '旧港 | 主角的家'
}
const chapters = [
  { title: '第一章 潮声来信', content: '林暮拆开信，海水从纸页之间渗了出来。' },
  { title: '第二章 渡海', content: '海雾散尽，旧港的灯在身后亮起。' }
]
const replies = [
  JSON.stringify(plan),
  ...chapters.map(chapter => chapter.title + '\n' + chapter.content)
]
const usage = [101, 1001, 1500]
const calls = []
const provider = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions' ||
      req.headers.authorization !== 'Bearer ' + apiKey || calls.length >= replies.length) {
    res.writeHead(400).end()
    return
  }
  const chunks = []
  for await (const part of req) chunks.push(part)
  const index = calls.length
  calls.push(JSON.parse(Buffer.concat(chunks).toString()))
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({
    choices: [{ message: { role: 'assistant', content: replies[index] } }],
    usage: { total_tokens: usage[index] }
  }))
})

async function close(server) {
  if (!server?.listening) return
  const closed = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await closed
}

const dataDir = await mkdtemp(join(tmpdir(), 'xinggui-smoke-'))
let app, browser, page
try {
  provider.listen(0, '127.0.0.1')
  await once(provider, 'listening')
  app = await startServer({ port: 0, multiUser:false,dataDir, staticDir: dist, adminPassword })
  const origin = address(app)
  const api = async (path, body) => {
    const response = await fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error',
      headers: body ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + adminPassword } : {},
      body: body && JSON.stringify(body)
    })
    const result = await response.json()
    assert(response.ok, path + ' ' + (result.error || response.status))
    return result
  }
  assert.equal((await api('books')).initialized, false)
  await api('admin/points',{delta:2000,reason:'测试余额'})
  await api('admin/channel', {
    name: '脚本测试', provider: 'Mock', baseUrl: address(provider) + '/v1', apiKey, enabled: true,
    models: [{ name: 'test-writer', kind: 'chat', rate, enabled: true }]
  })
  const before = await api('account')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', r => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname)
  })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.origin === origin || url.protocol === 'data:' ? route.continue() : route.abort()
  })
  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true }).click()
  const editor = page.getByTestId('manuscript-text')
  const back = async () => {
    await page.getByTitle('返回书架', { exact: true }).click()
    await page.locator('.bookgrid').waitFor()
  }
  async function checkBook(title, expected) {
    const matches = (await api('books')).books.filter(entry => entry.title === title)
    assert.equal(matches.length, 1, '书架中应只有一部《' + title + '》')
    const book = matches[0]
    assert.deepEqual(book.chapters.map(({ title, content }) => ({ title, content })), expected)
    return book
  }
  await page.goto(origin)
  await page.getByText('开始创作',{exact:true}).waitFor()
  await button('新建作品', page.locator('.hero-actions'))
  const manual = '十月北风'
  const draft = { title: '第一章 旅夜', content: '风敲了三次窗。\n\n第四次，有人回应。' }
  await dialog.getByLabel('作品名称').fill(manual)
  await button('创建并写作', dialog)
  await editor.waitFor()
  const saved = page.waitForResponse(response => {
    const req = response.request()
    return req.method() === 'PUT' && response.url().startsWith(origin + '/api/books/') &&
      req.postDataJSON().chapters[0]?.content === draft.content
  })
  await page.getByLabel('章节标题').fill(draft.title)
  await editor.fill(draft.content)
  assert((await saved).ok(), '正文未保存')
  await back()
  await page.reload()
  await page.getByRole('heading', { name: manual, exact: true }).click()
  await editor.waitFor()
  assert.equal(await editor.inputValue(), draft.content)
  await checkBook(manual, [draft])
  await back()
  console.log('✓ 首页手动建书、编辑、自动保存、返回和刷新重开')

  const imports = [
    {
      title: '海边记事', ext: 'txt', mimeType: 'text/plain',
      chapters: [{ title: '第一章 清晨', content: '潮水漫过石阶。' }, { title: '第二章 傍晚', content: '渔船归来。' }]
    },
    {
      title: '旧城笔记', ext: 'md', mimeType: 'text/markdown',
      chapters: [{ title: '雨巷', content: '石板路亮了起来。' }, { title: '灯火', content: '窗子里闪过人影。' }]
    }
  ]
  for (const entry of imports) {
    await button('导入作品')
    const prefix = entry.ext === 'md' ? '## ' : ''
    const body = entry.chapters.map(c => prefix + c.title + '\r\n' + c.content).join('\r\n\r\n')
    await dialog.locator('input[type=file][accept*=".txt"]').setInputFiles({
      name: entry.title + '.' + entry.ext, mimeType: entry.mimeType, buffer: Buffer.from(body)
    })
    await dialog.getByText(/识别到 2 个章节/).waitFor()
    await button('导入并写作', dialog)
    await editor.waitFor()
    await checkBook(entry.title, entry.chapters)
    for (const chapter of entry.chapters) {
      if(!await page.locator('.catalog').isVisible())await button('显示目录')
      await page.locator('.tree button').filter({ hasText: chapter.title }).click()
      assert.equal(await editor.inputValue(), chapter.content)
    }
    await back()
    console.log('✓ ' + entry.ext.toUpperCase() + ' 导入两章并核对标题和正文')
  }
  assert.equal(calls.length, 0)
  assert.equal((await api('account')).points, before.points)

  await button('我的书架', page.locator('.top nav'))
  await button('AI 一键开书', page.locator('.shelfhead'))
  await dialog.getByLabel('创作灵感').fill(idea)
  await dialog.getByLabel('全书章节数').fill('2')
  await dialog.getByLabel('目标每章字数').fill('500')
  await button('开始生成', dialog)
  await editor.waitFor()
  const generated = await checkBook(plan.书名, chapters)
  assert.equal(generated.notes['大纲'], plan.大纲)
  assert.equal(calls.length, 3)
  assert(calls.every(call => call.model === 'test-writer'))
  assert(calls[0].messages.at(-1).content.includes(idea))
  assert(calls[2].messages.at(-1).content.includes(chapters[0].content), '第二章请求应包含第一章正文')
  const after = await api('account')
  const costs = usage.map(n => Math.ceil(n * rate / 1000))
  const expectedCost = costs.reduce((sum, cost) => sum + cost, 0)
  assert.equal(before.points - after.points, expectedCost)
  assert.deepEqual(after.history.slice(0, 3).map(row => -row.delta), costs.toReversed())
  await back()
  assert.equal(await page.getByTitle('积分余额').innerText(), after.points.toLocaleString('en-US'))
  assert.deepEqual(errors, [])
  console.log('✓ AI 规划和生成两章（模拟供应商），三笔扣分 ' + costs.join(' + ') + ' = ' + expectedCost)
  // Restore a checkpoint at chapter one. The application must only pay for chapter two.
  const checkpoint={...generated,updatedAt:Date.now(),chapters:generated.chapters.slice(0,1),generation:{total:2,per:500}}
  const checkpointResult=await fetch(origin+'/api/books/'+generated.id,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(checkpoint)})
  assert.equal(checkpointResult.status,200)
  replies.push(replies[2]);usage.push(1500)
  await page.reload()
  await page.locator('article.book').filter({hasText:plan.书名}).getByLabel('作品菜单').click()
  await button('继续生成')
  await button('继续生成',dialog)
  await editor.waitFor()
  const completed=await checkBook(plan.书名,chapters)
  assert.equal(completed.generation,undefined)
  assert.equal(calls.length,4)
  assert(calls.at(-1).messages.at(-1).content.includes(chapters[0].content))
  assert.equal(after.points-(await api('account')).points,5)
  assert.deepEqual(errors,[])
  console.log('✓ 刷新后从断点继续，仅生成缺失章节，未重复计费')
} catch (error) {
  if (page && !page.isClosed()) {
    const message = await page.locator('.toast,.newbook .danger,.newbook .drop small').allTextContents().catch(() => [])
    if (message.length) console.error('页面提示', message)
  }
  throw error
} finally {
  try {
    await browser?.close()
  } finally {
    await Promise.all([close(app), close(provider)])
    await rm(dataDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
  }
}
