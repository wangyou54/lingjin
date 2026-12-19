import { load } from 'cheerio'
import { ensure } from './core.mjs'
import { getRanking, readPage, sources } from './rankings.mjs'

// Only the public book landing pages. Never accept a caller-supplied URL or follow chapter links.
const detailPaths = {
  fanqie: /^\/page\/\d+\/?$/,
  qidian: /^\/book\/\d+\/?$/,
  qimao: /^\/shuku\/\d+\/?$/,
  zongheng: /^\/detail\/\d+\/?$/,
  faloo: /^\/\d+\.html$/,
  jjwxc: /^\/onebook\.php\?novelid=\d+$/,
  qq: /^\/book-detail\/\d+\/?$/,
  shuqi: /^\/book\/\d+\.html$/
}

export function isDetailUrl(platform, url) {
  if (!Object.hasOwn(detailPaths, platform) || typeof url !== 'string' || url.length > 256) return false
  const origin = new URL(sources[platform][0]).origin
  return url.startsWith(origin + '/') && detailPaths[platform].test(url.slice(origin.length))
}

function clean(value) {
  // Ignore scrambled glyphs and invalid encodings rather than inferring protected text.
  if (!value || /[\ue000-\uf8ff\ufffd]/.test(value)) return ''
  return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 620)
}

function coverUrl(value, base) {
  if (!value || value.length > 2048) return ''
  const url = URL.parse(value, base)
  if (!url || url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return ''
  return url.href
}

export function parseDetail(book, html) {
  const $ = load(html)
  $('script, style, noscript, template').remove()
  $('br').replaceWith(' ')
  const meta = new Map()
  $('meta[content]').each((_, el) => {
    const name = ($(el).attr('property') || $(el).attr('name'))?.toLowerCase()
    if (name && !meta.has(name)) meta.set(name, clean($(el).attr('content')))
  })
  const text = selectors => clean($(selectors).first().text())
  const picture = $('img[itemprop=image], .book-cover-img, .book-cover img, img.cover').first()
  const image = picture.attr('_src') || picture.attr('data-src') || picture.attr('src')
  const description = text('#novelintro, [itemprop=description], .page-abstract-content, .bookDesc, .book-intro, .book-info .intro')
    || meta.get('og:description') || meta.get('description') || ''
  const summary = description.replace(/^番茄小说提供.*?精彩小说尽在番茄小说网。/, '')
  const boilerplate = /^content=["']|无弹窗广告|提供.{0,60}部分章节免费在线阅读/.test(summary)
  return {
    ...book,
    title: book.title || meta.get('og:novel:book_name') || meta.get('og:title') || text('[itemprop=name]'),
    author: book.author || meta.get('og:novel:author') || meta.get('author')
      || text('.author-name-text, .bauthor a, [itemprop=author], .book-info .author a'),
    genre: book.genre || meta.get('og:novel:category') || text('[itemprop=genre], .info-label-grey, .view-book-info .lastchapter li'),
    intro: book.intro || (boilerplate ? '' : summary),
    cover: book.cover || coverUrl(meta.get('og:image'), book.url) || coverUrl(image, book.url)
  }
}

// The lifetime of a detail request follows its cached ranking entry, including in-flight reads.
const details = new WeakMap()

export async function getDetail(platform, index) {
  ensure(Object.hasOwn(sources, platform), '未知榜单')
  ensure(typeof index === 'string' && /^\d{1,3}$/.test(index), '请指定作品序号')
  const ranking = await getRanking(platform, false)
  const book = ranking.books[Number(index)]
  ensure(book, '未找到该作品，请刷新榜单后重试', 404)
  if (!isDetailUrl(platform, book.url) || (book.author && book.genre && book.intro && book.cover)) return book
  if (!details.has(book)) {
    const result = readPage(book.url).then(html => parseDetail(book, html)).catch(() => book)
    details.set(book, result)
  }
  return details.get(book)
}
