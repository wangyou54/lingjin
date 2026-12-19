import type {Book} from '../types'
import {uid} from '../library'

export type Chapter=Book['chapters'][number]
export type Scene={id:string,title:string,body:string,stage:string,chapterId:string}
export type Version={id:string,at:number,title:string,chapterId?:string,note?:string,content:string}
export type Agent={color:string,id:string,name:string,role:string}
export type Message={chapterId?:string,id:string,speaker:string,content:string,kind:string}
export type Project={
 stale:string[], goals:Record<string,number>, depth:number, pins:string[], omitted:string[], status:Record<string,string>
 scenes:Scene[], archived:Chapter[], agents:Agent[], rooms:Record<string,Message[]>, editions:Version[],mapUrl:string
}
export function openProject(source:Book){
 const book:Book=JSON.parse(JSON.stringify(source))
 book.notes??={}
 const data=book.studio??{}
 const studio:Project={
  ...data,
  stale:Array.isArray(data.stale)?data.stale.filter((v:unknown)=>typeof v==='string'):[],
  goals:Object.fromEntries(Object.entries(data.goals||{}).filter(([,v])=>typeof v==='number'&&Number.isInteger(v)&&v>0&&v<=100000)),
  depth:[1,3,5,10].includes(data.depth)?data.depth:5,
  pins:Array.isArray(data.pins)?data.pins.slice(0,5):[], omitted:Array.isArray(data.omitted)?data.omitted:[],
  status:data.status && typeof data.status==='object'&&!Array.isArray(data.status)?data.status:{}, archived:data.archived??[],rooms:data.rooms??{},editions:data.editions??[],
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
export function sources(book:Book,active:Chapter,studio:Project){
 const before=book.chapters.slice(0,book.chapters.indexOf(active))
 const stale=new Set(studio.stale)
 const recent=before.slice(-studio.depth)
 const outline=book.notes['章纲@'+active.id]||''
 const focus=outline+'\n'+active.content.slice(-2500)
 const names=studio.omitted.includes('人物卡片')?[]:(book.notes.人物卡片||'').split('\n').map(row=>row.split(/[|｜]/)[0].trim())
  .filter(name=>name.length>=2&&focus.includes(name)).slice(0,12)
 const prior=before.slice(0,-studio.depth)
 const related=names.length?prior.filter(c=>!stale.has(c.id)&&!studio.pins.includes(c.id)&&
  names.some(name=>book.notes['逐章记录@'+c.id]?.includes(name))).slice(-3):[]
 const memory=before.filter(c=>recent.includes(c)||studio.pins.includes(c.id)||related.includes(c)).map(c=>({
  label:(studio.pins.includes(c.id)?'固定':related.includes(c)?'人物关联':'近期')+' · '+c.title,
  text:(!stale.has(c.id)&&book.notes['逐章记录@'+c.id]?.trim().slice(0,800))||c.content.slice(-480)
 }))
 const notes=['大纲','卷纲','人物卡片','人物关系网','世界观','风格','伏笔'].map(label=>({label,optional:true,text:book.notes[label]?.slice(0,1000)}))
 return [
  {label:'作品',text:book.title+'\n'+(book.intro||'').slice(0,900)}, ...notes,...memory,
  {label:'叙事视角',text:(book.notes['视角@'+active.id]||'').slice(0,80)},
  {label:'本章目标',text:(book.notes['目标@'+active.id]||'').slice(0,400)},
  {label:'章末悬念',text:(book.notes['悬念@'+active.id]||'').slice(0,400)},
  {label:'本章章纲',text:outline.slice(0,1500)},
  {label:'当前章节',text:active.title+'\n'+active.content.slice(-6500)}
 ].filter(row=>row.text?.trim()).map(row=>({optional:false,...row}))
}
export function context(book:Book,active:Chapter,studio:Project){
 return sources(book,active,studio).filter(row=>!row.optional||!studio.omitted.includes(row.label))
  .map(row=>row.label+'：'+row.text).join('\n')
}
