import type {Book} from '../types'
import {uid} from '../library'

export type Chapter=Book['chapters'][number]
export type Scene={id:string,title:string,body:string,stage:string,chapterId:string}
export type Version={id:string,at:number,title:string,chapterId?:string,note?:string,content:string}
export type Agent={color:string,id:string,name:string,role:string}
export type Message={id:string,speaker:string,content:string,kind:string}
export type Project={
 scenes:Scene[], archived:Chapter[], agents:Agent[], rooms:Record<string,Message[]>, editions:Version[],mapUrl:string
}
export function openProject(source:Book){
 const book:Book=JSON.parse(JSON.stringify(source))
 book.notes??={}
 const data=book.studio??{}
 const studio:Project={
  ...data, archived:data.archived??[],rooms:data.rooms??{},editions:data.editions??[],
  mapUrl:data.mapUrl||'',scenes:data.scenes??[],
  agents:data.agents?.length?data.agents:[
   {color:'#aea3ff',id:'inspire',name:'主笔',role:'写出具体的动作和对白，尊重作者的文风与叙事视角。'},
   {color:'#72decb',id:'editor',name:'审稿编辑',role:'检查时间、逻辑、角色动机和设定冲突，指出原句并提出修改建议。'},
   {color:'#ffd78e',id:'planner',name:'情节策划',role:'设计有代价的选择、冲突与悬念。'}
  ]
 }
 book.studio=studio
 if(!book.chapters.length)book.chapters.push({id:uid(),title:'第一章',content:''})
 return book
}
export function exportBook(book:Book,active:Chapter,kind:string){
 const json=kind==='完整备份'
 const body=json?JSON.stringify(book):kind==='创作资料'?
  [...Object.entries(book.notes).map(([k,v])=>k+'\n'+v),...book.studio.scenes.map((s:Scene)=>s.title+'\n'+s.body)].join('\n\n'):
  (kind==='本章正文'?[active]:book.chapters).map(c=>c.title+'\n\n'+c.content).join('\n\n')
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([body],{type:json?'application/json':'text/plain;charset=utf-8'}))
 a.download=book.title+'-'+kind+(json?'.json':'.txt')
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
export function context(book:Book,active:Chapter,studio:Project){
 const memory=book.chapters.slice(0,book.chapters.indexOf(active)).slice(-5).map(c=>c.title+'：'+(book.notes['逐章记录@'+c.id]||c.content.slice(-480)))
 const cards=studio.scenes.filter(s=>s.chapterId===active.id).map(s=>s.title+' '+s.body).join('\n')
 const setting=['大纲','卷纲','人物卡片','人物关系网','世界观','风格','伏笔','章纲@'+active.id].map(k=>k+'：'+(book.notes[k]||'').slice(0,1000))
 return [book.title,(book.intro||'').slice(0,900),...setting,...memory,'本章情节：'+cards.slice(0,1500),active.title,active.content.slice(-6500)].join('\n')
}
