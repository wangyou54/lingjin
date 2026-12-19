import type {Book} from '../types'
import {uid} from '../library'
import type {AiTask,Edition,Session} from './schema'
import {isSelection,readOnly,singleValues,targetExists,targetText} from './coauthor'

const roles=[
 {id:'inspire',name:'灵感搭档',role:'用明确的行动和决定推动情节，关注叙事张力，提出新颖故事方向。',color:'#bb9dff'},
 {id:'editor',name:'责任编辑',role:'从读者视角审视场景因果、人物动机和伏笔，协助修正细节。',color:'#62d6c4'},
 {id:'stylist',name:'文风顾问',role:'关注节奏、对白、措辞与意象，保留作者独特的声音。',color:'#ffb17e'}
]
export function prepare(source:Book){
 const book:Book=JSON.parse(JSON.stringify(source))
 const previous=book.studio||{}
 const studio:Session={
  ...previous,
  agents:previous.agents?.length?previous.agents:structuredClone(roles),
  rooms:previous.rooms||{},archived:previous.archived||[],
  mapUrl:typeof previous.mapUrl==='string'?previous.mapUrl:'',
  scenes:Array.isArray(previous.scenes)?previous.scenes.filter((s:any)=>s&&typeof s.id==='string'&&typeof s.body==='string'&&typeof s.title==='string'):[],
  editions:Array.isArray(previous.editions)?previous.editions.filter((v:any)=>v&&typeof v.content==='string'&&typeof v.at==='number'):[]
 }
 book.studio=studio
 book.notes||={}
 if(!book.chapters.length)book.chapters.push({id:uid(),title:'第1章',content:''})
 return book
}
export function remember(book:Book,task:AiTask,title:string){
 const versions:Edition[]=book.studio.editions
 const content=targetText(book,task)
 versions.unshift({id:uid(),at:Date.now(),title,chapterId:task.chapterId,note:task.note,content})
 let total=0
 const excess=versions.findIndex(v=>(total+=v.content.length)>2400000)
 versions.splice(excess===-1?30:Math.max(1,Math.min(excess,30)))
}
export function replace(book:Book,task:AiTask,text:string){
 const key=task.note
 if(!key){
  const chapter=book.chapters.find(c=>c.id===task.chapterId)
  if(chapter)chapter.content=text
  return
 }
 book.notes[key]=text
 if(key==='书名')book.title=text
 if(key==='简介')book.intro=text
 if(key==='题材')book.genre=text
}
export function applyResponse(book:Book,task:AiTask,text:string){
 if(!targetExists(book,task))throw Error('原文或章节已发生变化，请重新选择。')
 if(!text.trim())throw Error('没有可以写入的内容。')
 if(task.note==='书名'&&(!text.trim()||text.length>120||text.includes('\n')))throw Error('书名应在一行内，不超过 120 个字。')
 if(!task.note&&readOnly.includes(task.action||''))task={prompt:task.prompt,note:'备忘录'}
 const original=targetText(book,task)
 let updated=text
 if(isSelection(task)){
   const prefix=original.slice(0,task.action==='续写'?task.end:task.start)
   updated=prefix+(task.action==='续写'?'\n':'')+text+original.slice(task.end)
 }else if(!task.note||!singleValues.includes(task.note)){
   updated=[original.trimEnd(),text].filter(Boolean).join(task.note?'\n':'\n\n')
 }
 const label=task.note?.split('@')[0]||book.chapters.find(c=>c.id===task.chapterId)?.title||'正文'
 remember(book,task,label+' · AI 写入前')
 replace(book,task,updated)
 return label
}
export function download(book:Book,chapterId:string,format:string){
 const chapter=book.chapters.find(c=>c.id===chapterId)!
 let text='',suffix=''
 switch(format){
 case 'backup':text=JSON.stringify(book);suffix='完整备份.json';break
 case 'chapter':text=chapter.title+'\n\n'+chapter.content;suffix=chapter.title+'.txt';break
 case 'notes':{
   const docs=Object.entries(book.notes).filter(([,s])=>s.trim()).map(([name,value])=>{
     const [key,id]=name.split('@')
     const heading=id?(book.chapters.find(c=>c.id===id)||book.studio.archived.find((c:any)=>c.id===id))?.title:''
     return '【'+(heading?heading+' · ':'')+key+'】\n'+value
   })
   for(const scene of (book.studio as Session).scenes)docs.push('【情节卡 · '+scene.title+'】\n'+scene.body)
   text=[book.title,...docs].join('\n\n');suffix='创作资料.txt';break
 }
 default:text=[book.title,book.author,book.intro,...book.chapters.map(c=>c.title+'\n\n'+c.content)].filter(Boolean).join('\n\n');suffix='全文.txt'
 }
 const url=URL.createObjectURL(new Blob(['\uFEFF',text],{type:'text/plain;charset=utf-8'}))
 const a=document.createElement('a')
 a.download=(book.title+'-'+suffix).replace(/[\\/:*?"<>|]/g,'_')
 a.href=url
 a.click()
 setTimeout(()=>URL.revokeObjectURL(url),5000)
}
