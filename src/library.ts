import {ref} from 'vue'
import {account, request} from './api'
import type {Book,Style} from './types'

export const books=ref<Book[]>([])
export const styles=ref<Style[]>([])
export async function saveStyle(item:Style,remove=false){
 const result=await request('styles',item,remove?'DELETE':'POST')
 styles.value=result.styles
}
export const uid=()=>crypto.randomUUID()
export const lengthOf=(s:string)=>s.replace(/\s/g,'').length
export const words=(book:Book)=>book.chapters.reduce((n,c)=>n+lengthOf(c.content),0)
export function ago(t:number){
 const min=(Date.now()-t)/60000
 if(min<1)return '刚刚'
 if(min<60)return Math.floor(min)+' 分钟前'
 if(min<1440)return Math.floor(min/60)+' 小时前'
 if(min<10080)return Math.floor(min/1440)+' 天前'
 return new Date(t).toLocaleDateString('zh-CN')
}
export function newBook(title:string,genre:string,intro='',notes:Record<string,string>={}):Book{
 return {id:uid(),title,genre,author:account.name,cover:'',intro,updatedAt:Date.now(),chapters:[{id:uid(),title:'第一章',content:''}],notes:{'书名':title,'题材':genre,'简介':intro,...notes}}
}
const revisions=new Map<string,number>()
export async function loadBooks(){
 const [res,voices]=await Promise.all([request('books'),request('styles')])
 if(hasUnsaved())return
 revisions.clear()
 for(const book of res.books)revisions.set(book.id,book.updatedAt)
 books.value=res.books.sort((a:Book,b:Book)=>b.updatedAt-a.updatedAt)
 styles.value=voices.styles
}
let queue=Promise.resolve()
const failedWrites=new Set<string>()
let pendingWrites=0
export const hasUnsaved=()=>failedWrites.size>0||pendingWrites>0
export async function retryWrites(){
 for(const id of [...failedWrites]){
  const book=books.value.find(b=>b.id===id)
  if(book)await saveBook(book)
 }
}
export async function prepareExit(){
 window.dispatchEvent(new Event('xinggui-save'))
 await queue
 return failedWrites.size===0
}
export function saveBook(book:Book){
 const i=books.value.findIndex(b=>b.id===book.id)
 if(i>=0)books.value[i]=book
 else books.value.unshift(book)
 books.value.sort((a,b)=>b.updatedAt-a.updatedAt)
 pendingWrites++
 const job=queue.then(async()=>{
  const base=revisions.get(book.id)??0
  book.updatedAt=Math.max(base+1,book.updatedAt)
  const version=book.updatedAt
  await request('books/'+encodeURIComponent(book.id),{...book,_baseUpdatedAt:base},'PUT')
  revisions.set(book.id,version)
 })
 queue=job.then(()=>{failedWrites.delete(book.id)},()=>{failedWrites.add(book.id)}).finally(()=>{pendingWrites--})
 return job
}
export async function removeBook(book:Book){
 await queue
 await request('books/'+encodeURIComponent(book.id)+'?baseUpdatedAt='+(revisions.get(book.id)??0),undefined,'DELETE')
 revisions.delete(book.id)
 failedWrites.delete(book.id)
 books.value=books.value.filter(b=>b.id!==book.id)
}
export async function importFile(file:File){
 if(file.size>15*1024*1024)throw Error('文件超过 15 MB，请分卷导入。')
 const data=new Uint8Array(await file.arrayBuffer())
 let text=''
 if(/\.docx$/i.test(file.name)){
   const {unzipSync,strFromU8}=await import('fflate')
   const doc=unzipSync(data,{filter:f=>f.name==='word/document.xml'&&f.originalSize<=48*1024*1024})['word/document.xml']
   if(!doc)throw Error('无法读取 Word 正文，请转换为 TXT。')
   const xml=new DOMParser().parseFromString(strFromU8(doc),'application/xml')
   if(xml.querySelector('parsererror'))throw Error('Word 文档格式有误，请重新另存为 DOCX。')
   const ns=xml.documentElement.namespaceURI
   text=Array.from(xml.getElementsByTagNameNS(ns,'p'),p=>{
     let paragraph=''
     for(const el of p.getElementsByTagNameNS(ns,'*')){
       if(el.localName==='t')paragraph+=el.textContent||''
       else if(el.localName==='tab'&&el.parentElement?.localName==='r')paragraph+='\t'
       else if(el.localName==='br'||el.localName==='cr')paragraph+='\n'
     }
     return paragraph
   }).join('\n')
 }else{
   const encoding=data[0]===255&&data[1]===254?'utf-16le':data[0]===254&&data[1]===255?'utf-16be':'utf-8'
   try{text=new TextDecoder(encoding,{fatal:true}).decode(data)}
   catch{
     try{text=new TextDecoder('gb18030',{fatal:true}).decode(data)}
     catch{throw Error('无法识别文本编码，请转为 UTF-8 后再导入。')}
   }
   if(text.includes('\0'))throw Error('文件包含非文本内容，请使用 TXT、Markdown 或 DOCX 文件。')
 }
 text=text.replace(/\r\n?/g,'\n')
 if(!text.trim())throw Error('文件没有正文')
 const chapters:Book['chapters']=[]
 let title='',start=0,fence=''
 function append(end:number,opening:boolean){
   const content=text.slice(start,end).trimEnd().replace(/^(?:[^\S\n]*\n)+/,'')
   if(!title&&!content.trim())return
   chapters.push({id:uid(),title:title||(opening?'序章':'第一章'),content})
 }
 // Scan complete lines, preserving paragraph indentation and ignoring Markdown code blocks.
 for(const line of text.matchAll(/^.+$/gm)){
   const value=line[0].trim()
   const marker=/^(`{3,}|~{3,})/.exec(value)?.[1]
   if(marker){
     if(!fence)fence=marker
     else if(value.startsWith(fence)&&value===marker)fence=''
     continue
   }
   if(fence||value.length>85)continue
   const md=/^#{1,6}\s+(.+?)(?:\s+#+)?$/.exec(value)
   const plain=/^第[零〇一二三四五六七八九十百千万两0-9０-９]+[章节回卷部](?:[\s:：·、—\-].{0,65}|[^，。；！？、…“”.]{1,16})?$/u
   if(!md&&(!plain.test(value)||/[，。；]\s*$/.test(value)))continue
   append(line.index!,true)
   title=md?.[1]?.trim()||value
   start=line.index!+line[0].length
 }
 append(text.length,false)
 return chapters
}
