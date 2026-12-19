import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getDetail, isDetailUrl, parseDetail } from './detail.mjs'

test('榜单详情只接受八个固定站点的公开书籍路径', async () => {
  const examples = {
    fanqie: 'https://fanqienovel.com/page/100',
    qimao: 'https://www.qimao.com/shuku/200/',
    qidian: 'https://www.qidian.com/book/300/',
    zongheng: 'https://www.zongheng.com/detail/400',
    faloo: 'https://b.faloo.com/500.html',
    jjwxc: 'https://www.jjwxc.net/onebook.php?novelid=600',
    qq: 'https://book.qq.com/book-detail/700',
    shuqi: 'https://www.shuqi.com/book/800.html'
  }
  for (const [platform, url] of Object.entries(examples)) {
    assert.ok(isDetailUrl(platform, url))
    assert.ok(!isDetailUrl(platform, url + '?next=1'))
    assert.ok(!isDetailUrl(platform, url.replace(/\d+/, '[1-5]')))
    assert.ok(!isDetailUrl(platform, url.replace(/\d+/, '{1,2}')))
    assert.ok(!isDetailUrl(platform, url.replace('https://', 'http://')))
    assert.ok(!isDetailUrl(platform, url.replace('.com/', '.com.example.org/').replace('.net/', '.net.example.org/')))
  }
  await assert.rejects(getDetail('bad', '0'), { status: 400 })
  await assert.rejects(getDetail('fanqie', '-1'), { status: 400 })
})

test('详情只补缺项，保留原榜单内容和链接，丢弃编码异常与无效图片', () => {
  const book = { title: '孤星', author: '', genre: '', intro: '', cover: '', url: 'https://fanqienovel.com/page/1' }
  const result = parseDetail(book, `
    <meta property="og:title" content="其他书名">
    <meta property="og:novel:author" content="揽月">
    <meta property="og:image" content="//example.com/cover.jpg">
    <meta name="description" content="简介">
    <div class="page-abstract-content">\ue012</div>
    <div class="info-label-grey">科幻</div>
    <script>throw new Error()</script>
  `)
  assert.deepEqual(result, { ...book, author: '揽月', intro: '简介', cover: 'https://example.com/cover.jpg', genre: '科幻' })
  assert.deepEqual(parseDetail(book, '<meta property="og:image" content="javascript:bad"><meta name="author" content="\ue028">'), book)
  const visible = parseDetail(book, `
    <div id="novelintro">山海<br>留白</div>
    <span itemprop="genre">奇幻</span>
    <img itemprop="image" _src="/cover.webp">
  `)
  assert.equal(visible.intro, '山海 留白')
  assert.equal(visible.genre, '奇幻')
  assert.equal(visible.cover, 'https://fanqienovel.com/cover.webp')
})
