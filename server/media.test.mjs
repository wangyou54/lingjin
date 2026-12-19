import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from './index.mjs'

test('启动视频支持缓存、HEAD 与单段字节读取', async t => {
  const root = await mkdtemp(join(tmpdir(), 'xinggui-media-'))
  await writeFile(join(root, 'intro.mp4'), '0123456789')
  await writeFile(join(root, 'empty.mp4'), '')
  const server = await startServer({ port: 0, staticDir: root, dataDir: join(root, 'data'), origin: '' })
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + server.address().port
  const request = (headers = {}, method = 'GET', path = '/intro.mp4') =>
    fetch(base + path, { method, headers })

  const head = await request({}, 'HEAD')
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-type'), 'video/mp4')
  assert.equal(head.headers.get('content-length'), '10')
  assert.equal(head.headers.get('accept-ranges'), 'bytes')
  assert.match(head.headers.get('cache-control'), /max-age=[1-9]/)
  assert.equal(await head.text(), '')
  const modified = head.headers.get('last-modified')
  assert.ok(modified)
  assert.equal((await request({ 'If-Modified-Since': modified })).status, 304)
  assert.equal(await (await request()).text(), '0123456789')

  for (const [part, start, end] of [['0-0',0,0], ['2-5',2,5], ['8-',8,9], ['-3',7,9], ['5-80',5,9], ['-30',0,9]]) {
    const response = await request({ Range: 'bytes=' + part, 'If-Range': modified })
    assert.equal(response.status, 206)
    assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/10`)
    assert.equal(response.headers.get('content-length'), String(end - start + 1))
    assert.equal(await response.text(), '0123456789'.slice(start, end + 1))
  }
  const stale = await request({ Range: 'bytes=1-3', 'If-Range': new Date(0).toUTCString() })
  assert.equal(stale.status, 200)
  assert.equal(await stale.text(), '0123456789')
  for (const part of ['10-', '8-4', '-0']) {
    const response = await request({ Range: 'bytes=' + part })
    assert.equal(response.status, 416)
    assert.equal(response.headers.get('content-range'), 'bytes */10')
    assert.equal(await response.text(), '')
  }
  assert.equal((await request({ Range: 'bytes=0-' }, 'GET', '/empty.mp4')).status, 416)
  assert.equal((await request({}, 'GET', '/missing.mp4')).status, 404)
  assert.equal((await request({}, 'HEAD', '/missing.mp4')).status, 404)
  assert.equal((await request({}, 'GET', '/%2e%2e%2fintro.mp4')).status, 400)
  assert.equal((await request({}, 'POST')).status, 405)
})
