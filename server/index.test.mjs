import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from './index.mjs'

const url = server => 'http://127.0.0.1:' + server.address().port
const close = server => new Promise(resolve => {
  server.close(resolve)
  server.closeAllConnections()
})

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'xinggui-test-'))
  const staticDir = join(dataDir, 'dist')
  await mkdir(staticDir)
  await writeFile(join(staticDir, 'index.html'), '<title>星轨</title>')
  const start = () => startServer({ port: 0, dataDir, staticDir, adminPassword: '', multiUser: false, origin: '' })
  let server = await start()
  t.after(async () => {
    await close(server)
    await rm(dataDir, { recursive: true, force: true })
  })
  const password = (await readFile(join(dataDir, 'admin-password.txt'), 'utf8')).trim()
  const request = async (path, body, status = 200, method, extra) => {
    const response = await fetch(url(server) + '/api/' + path, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + password, ...extra },
      body: JSON.stringify(body)
    })
    const value = await response.json()
    assert.equal(response.status, status, `${path} ${value.error ?? response.status}`)
    return value
  }
  await request('admin/points',{delta:2000,reason:'测试余额'})
  const restart = async () => {
    await close(server)
    server = await start()
  }
  return { request, restart, baseUrl: url(server) }
}

test('仅本地同源请求，管理鉴权，静态应用和输入校验', async t => {
  const { request, baseUrl } = await fixture(t)
  const page = await fetch(baseUrl + '/studio')
  assert.equal(await page.text(), '<title>星轨</title>')
  assert.equal((await fetch(baseUrl + '/.data/admin-password.txt')).status, 400)
  await request('admin/state', undefined, 401, 'GET', { Authorization: 'Bearer wrong' })
  await request('account', { name: 'bad' }, 403, 'PATCH', { Origin: 'https://example.com' })
  await request('account', { name: 'bad' }, 415, 'PATCH', { 'Content-Type': 'text/plain' })
  await request('account', { name: '  ' }, 400, 'PATCH')
  assert.equal((await request('account', { name: ' 天行 ' }, 200, 'PATCH')).name, '天行')
  await request('admin/settings', { shopUrl: 'javascript:alert(1)' }, 400)
  await request('admin/settings', { shopUrl: 'https://example.com/shop?shopId=abc' })
  assert.equal((await request('account')).shopUrl, 'https://example.com/shop?shopId=abc')
  await request('admin/points', { reason: '清零', delta: -2001 }, 402)
  await request('admin/points', { reason: '测试', delta: 20 })
  const account = await request('account')
  assert.equal(account.points, 2020)
  assert.equal(account.history.length, 2)
})

test('并发兑换仅能核销一次，会员时间叠加，作废码不可用', async t => {
  const { request, restart } = await fixture(t)
  await request('admin/codes', { points: 0, days: 0, count: 1 }, 400)
  await request('admin/codes', { points: 20, days: 2.5, count: 1 }, 400)
  const { codes } = await request('admin/codes', { points: 12, days: 30, count: 3 })
  assert.equal(new Set(codes).size, 3)
  const outcomes = await Promise.allSettled([1, 2, 3].map(() => request('redeem', { code: codes[0] })))
  assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1)
  await request('redeem', { code: codes[0] }, 409)
  await request('admin/codes/' + codes[0], undefined, 409, 'DELETE')
  await request('admin/codes/' + codes[2], undefined, 200, 'DELETE')
  await request('redeem', { code: codes[2] }, 409)
  await restart()
  const first = await request('account')
  const second = await request('redeem', { code: codes[1].toLowerCase().replace(/-/g, '') })
  assert.equal(second.points, 2024)
  assert.equal(Date.parse(second.memberUntil) - Date.parse(first.memberUntil), 30 * 86_400_000)
  const state = await request('admin/state')
  assert.equal(state.codes.length, 2)
  assert.ok(state.codes.every(code => code.usedAt))
})

test('书架首次初始化、超长正文、过期保存、重启持久化和清空', async t => {
  const { request, restart } = await fixture(t)
  assert.deepEqual(await request('books'), { books: [], initialized: false })
  const book = { id: '1', title: '试读', updatedAt: Date.now(), chapters: [{ content: '墨'.repeat(750_000) }] }
  await request('books/1', book, 200, 'PUT')
  await request('books/1', { ...book, updatedAt: 1, chapters: [] }, 409, 'PUT')
  await request('books/1', { ...book, id: '2', chapters: [] }, 400, 'PUT')
  await restart()
  assert.deepEqual((await request('books')).books, [book])
  await request('books/1', undefined, 200, 'DELETE')
  assert.deepEqual(await request('books'), { books: [], initialized: true })
})

test('跨窗口保存与删除须核对原版本，重试不会覆盖更新内容',async t=>{
  const {request}=await fixture(t)
  const path='books/story'
  const first={id:'story',title:'初稿',updatedAt:1,_baseUpdatedAt:0}
  const second={...first,title:'修订',updatedAt:2,_baseUpdatedAt:1}
  await request(path,first,200,'PUT')
  await request(path,second,200,'PUT')
  await request(path,second,200,'PUT')
  await request(path,{...second,title:'另一稿',updatedAt:3},409,'PUT')
  await request(path+'?baseUpdatedAt=1',undefined,409,'DELETE')
  assert.deepEqual((await request('books')).books,[{id:'story',title:'修订',updatedAt:2}])
  await request(path+'?baseUpdatedAt=2',undefined,200,'DELETE')
  await request(path,second,409,'PUT')
})

async function upstream(t) {
  const key = 'private-test-token'
  const requests = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null
    requests.push({ path: req.url, body })
    const send = value => res.end(JSON.stringify(value))
    if (req.headers.authorization !== 'Bearer ' + key) {
      res.writeHead(401)
      return send({ error: key })
    }
    if (req.url === '/v1/models') return send({ data: [{ id: 'write' }, { id: 'paint' }, { id: 'write' }] })
    if (req.url === '/v1/images/generations') return send({ data: [{ url: 'https://example.com/map.png' }] })
    if (req.url === '/v1/chat/completions') {
      const content = body.messages[0].content
      if (content === 'error') return send({ error: key })
      const usage = content === 'estimate' ? undefined : { total_tokens: 1001 }
      return send({ choices: [{ message: { content: '初雪' } }], usage })
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => close(server))
  return {
    requests, key,
    channel: {
      baseUrl: url(server) + '/v1/', apiKey: key, provider: 'Test', name: '本地', enabled: true,
      models: [
        { name: 'write', kind: 'chat', rate: 3, enabled: true },
        { name: 'hidden', kind: 'chat', rate: 2, enabled: false },
        { name: 'paint', kind: 'image', rate: 20, enabled: true }
      ]
    }
  }
}

test('渠道测试与拉取，密钥保留与清除，同名模型独立选择，禁用与移除', async t => {
  const { request, restart } = await fixture(t)
  const { channel, key } = await upstream(t)
  assert.deepEqual((await request('models')).models, [])
  const failure = await request('admin/test', { ...channel, apiKey: '' }, 502)
  assert.ok(!failure.error.includes(key))
  assert.equal((await request('admin/test', channel)).count, 2)
  assert.deepEqual((await request('admin/discover', channel)).models, ['write', 'paint'])
  await request('admin/channel', { ...channel, models: [channel.models[0], channel.models[0]] }, 400)
  await request('admin/channel', { ...channel, baseUrl: 'http://example.org/v1' }, 400)
  await request('admin/channel', channel)
  await request('admin/channel', { ...channel, name: '备用', provider: 'Backup' })
  await restart()
  const state = await request('admin/state')
  assert.ok(!JSON.stringify(state).includes(key))
  const saved = state.channels[0]
  assert.equal((await request('admin/test', saved)).count, 2)
  await request('admin/test', { ...saved, baseUrl: 'https://example.org' }, 400)
  const { models } = await request('models')
  assert.equal(models.length, 4)
  assert.equal(new Set(models.map(m => m.id)).size, 4)
  assert.ok(models.every(m => !m.baseUrl))
  await request('admin/channel', { ...saved, enabled: false, apiKey: null })
  await request('admin/test', saved, 502)
  assert.equal((await request('models')).models.length, 2)
  await request('admin/channel/' + saved.id, undefined, 200, 'DELETE')
  assert.equal((await request('admin/state')).channels.length, 1)
})

test('模型计费按 token 向上取整、按张结算，失败不扣，余额不可透支', async t => {
  const { request } = await fixture(t)
  const { channel, requests } = await upstream(t)
  const prompt = content => ({ messages: [{ role: 'user', content }] })
  await request('chat', prompt('开书'), 503)
  await request('admin/channel', channel)
  const result = await request('chat', prompt('开书'))
  assert.equal(result.text, '初雪')
  assert.equal(result.cost, 4)
  assert.equal(result.points, 1996)
  assert.equal(requests[0].body.model, 'write')
  const estimated = await request('chat', prompt('estimate'))
  assert.ok(estimated.estimated)
  assert.equal(estimated.cost, 1)
  const image = await request('image', { prompt: '地图' })
  assert.equal(image.cost, 20)
  assert.equal(image.points, 1975)
  assert.equal(image.url, 'https://example.com/map.png')
  await request('chat', { modelId: image.modelId, ...prompt('开书') }, 503)
  await request('chat', prompt('error'), 502)
  assert.equal((await request('account')).points, 1975)
  await request('admin/points', { reason: '留四分', delta: -1971 })
  await request('image', { prompt: '地图' }, 402)
  await Promise.allSettled([0, 1].map(() => request('chat', prompt('新作'))))
  assert.equal((await request('account')).points, 0)
  await request('chat', prompt('新作'), 402)
})
