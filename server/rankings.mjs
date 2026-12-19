import { load } from 'cheerio'
import https from 'node:https'
import {gunzipSync, brotliDecompressSync} from 'node:zlib'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'

export const sources = {
  fanqie:['https://fanqienovel.com/rank/1_2_1140', '东方仙侠榜', '.rank-book-item','.title a','.author','.abstract','.book-cover-img'],
  qidian:['https://www.qidian.com/rank/yuepiao/', '月票榜', '.book-img-text li, .rank-view-list li','h2 a, h4 a','.author .name','.intro','img','.author a:nth-of-type(2)'],
  qimao:['https://www.qimao.com/paihang/', '男频热度日榜', '.rank-list-item','.s-book-title','.s-book-info a','.s-book-intro','.pic img','.s-book-info a:nth-of-type(3)'],
  zongheng:['https://www.zongheng.com/rank', '月票榜', '.zh-modules-rank-box:first .zh-modules-rank-book','.book-rank--title-text a','.rank-content-default__right-slot a','.desc','.book-rankimg img'],
  faloo:['https://b.faloo.com/top/', '热门小说榜','h1','a:first','i.author','p','img'],
  jjwxc:['https://www.jjwxc.net/topten.php?orderstr=7','总分榜','tr:has(> td > a[href^="onebook.php"])','a[href^="onebook.php"]','a[href^="oneauthor.php"]','.intro','.cover img','td:nth-child(4)'],
  qq:['https://book.qq.com/book-rank/', '男生热门榜 · 上架 30 天内', '.rank-book','a.wrap','.other a','.intro','.ypc-book-cover','.other a:nth-child(2)'],
  shuqi:['https://www.shuqi.com/rank', '男频点击周榜', '.cp-ranks-list:first li','a','.au','.desc','img']
}

function httpLink(path, base, same = false) {
  if (!path) return ''
  try {
    const result = new URL(path, base)
    if (!['https:', 'http:'].includes(result.protocol) || (same && result.origin !== new URL(base).origin)) return ''
    return result.href
  } catch {return ''}
}
const clean = str=>str && !/[\ue000-\uf8ff\ufffd]/.test(str) ? str.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,620) : ''

export function parseRank(platform,html) {
  const [base,,row,link,author,intro,img,genre]=sources[platform]
  const $=load(html)
  const entries=[]
  $(row).each((_, el)=>{
    const r=$(el)
    const a=r.find(link).first()
    const image=r.find(img).first()
    const url=httpLink(a.attr('href'),base,true)
    const title=clean(a.find('.bn').text() || a.attr('title') || a.text()) || clean(image.attr('alt'))
    if (!url || !title || entries.some(x=>x.url===url)) return
    const summary=platform==='jjwxc'?a.attr('rel'):platform==='faloo'?r.next('p').text():r.find(intro).first().text()
    entries.push({title, url, author:clean(r.find(author).first().text()),
      intro:clean(summary),genre:genre?clean(r.find(genre).first().text()).replace(/^·/,''):platform==='fanqie'?'东方仙侠':'',
      cover:httpLink(image.attr('data-src')||image.attr('data-original')||image.attr('src'),base)})
    if(entries.length>=20) return false
  })
  return entries
}
// Only fetch public lists from fixed origins. Never run third-party script or follow redirects.
export async function readPage(url) {
  // Some Qimao responses use folded HTML headers that Node's HTTP parser rejects.
  if (process.platform==='win32' && new URL(url).origin==='https://www.qimao.com') {
    const curl=process.platform==='win32'?join(process.env.SystemRoot || 'C:/Windows','System32','curl.exe'):'curl'
    const {stdout}=await promisify(execFile)(curl,['-q','-fsS','--globoff','--max-time','12','--proto','=https','--',url],{windowsHide:true,maxBuffer:4_000_000})
    return stdout
  }
  return new Promise((resolve,reject)=>{
    const req=https.get(url,{signal:AbortSignal.timeout(12000),headers:{'user-agent':'XingguiWriter/0.1 (public rankings reader)','accept':'text/html','accept-encoding':'identity'}},res=>{
      if(res.statusCode!==200){res.resume();return reject(Error('HTTP '+res.statusCode))}
      const chunks=[]
      let size=0
      res.on('error',reject)
      res.on('data',chunk=>{
        size+=chunk.length
        if(size>4_000_000)req.destroy(Error('页面过大'))
        else chunks.push(chunk)
      })
      res.on('end',()=>{
        let data=Buffer.concat(chunks)
        try {
          const opts={maxOutputLength:4_000_000}
          if(res.headers['content-encoding']==='gzip')data=gunzipSync(data,opts)
          if(res.headers['content-encoding']==='br')data=brotliDecompressSync(data,opts)
        } catch (e){reject(e);return}
        const head=res.headers['content-type']+' '+data.subarray(0,2048).toString('ascii')
        resolve(new TextDecoder(/charset=["']?gb/i.test(head)?'gb18030':'utf-8').decode(data))
      })
    })
    req.on('error',reject)
  })
}
const cache=new Map(),pending=new Map()
export async function getRanking(platform,refresh=false) {
  if(!Object.hasOwn(sources,platform)) throw Error('未知榜单')
  const [url,name]=sources[platform]
  const old=cache.get(platform)
  if(old && Date.now()-old.checkedAt < (refresh?60_000:1_800_000)) return old
  if(pending.has(platform))return pending.get(platform)
  const job=(async()=>{
    try{
      const books=parseRank(platform,await readPage(url))
      if(!books.length)throw Error('公开榜单无可读条目')
      return {url,name,books,updatedAt:Date.now(),checkedAt:Date.now(),warning:''}
    }catch(e){
      const reason=/^HTTP \d{3}$/.test(e.message)?'（'+e.message+'）':''
      return {url,name,books:old?.books||[],updatedAt:old?.updatedAt||null,checkedAt:Date.now(),warning:'暂时无法读取该站公开榜单'+reason+'。'+(old?.books.length?'当前展示上次缓存。':'可打开原榜单，手动补充作品。')}
    }
  })()
  pending.set(platform,job)
  try{const result=await job;cache.set(platform,result);return result}
  finally{pending.delete(platform)}
}
