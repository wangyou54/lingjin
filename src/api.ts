import { reactive,ref } from 'vue'
import {identity,storageKey} from './session'
export type Model = {id:string,name:string,kind:'chat'|'image',rate:number,provider:string,channel:string}
type Account = {name:string,points:number,memberUntil:string|null,shopUrl:string,history:{id:number,delta:number,reason:string,at:string}[]}
export const account=reactive<Account>({name:'',points:0,memberUntil:null,shopUrl:'',history:[]})
export const models=ref<Model[]>([])
export const prefs=reactive({chat:'',image:'',motion:true,splash:true,...JSON.parse(localStorage.getItem(storageKey('xinggui-prefs'))||'{}')})
export async function request<T=any>(path:string,body?:any,method=body?'POST':'GET'):Promise<T>{
  const headers=new Headers()
  if(body)headers.set('content-type','application/json')
  if(identity.username)headers.set('X-Xinggui-User',encodeURIComponent(identity.username))
  const r=await fetch('/api/'+path,{method,headers,body:body?JSON.stringify(body):undefined})
    .catch(()=>{throw Error('连接失败，请检查网络后重试')})
  const data=await r.json().catch(()=>{throw Error('服务暂时不可用，请稍后重试')})
  if(r.status===401&&identity.required)window.dispatchEvent(new Event('xinggui-expired'))
  if(!r.ok)throw Error(data.error||'服务暂不可用')
  return data
}
export async function syncAccount(){
 const [user,m]=await Promise.all([request('account'),request('models')])
 Object.assign(account,user)
 models.value=m.models
}
export function selected(kind:'chat'|'image'='chat'){
 const list=models.value.filter(m=>m.kind===kind)
 return list.find(m=>m.id===prefs[kind])||list[0]
}
async function invoke(kind:'chat'|'image',args:object){
 if(!selected(kind))await syncAccount()
 const model=selected(kind)
 if(!model)throw Error('尚未配置'+(kind==='chat'?'对话':'生图')+'模型，请稍后再试。')
 const result=await request(kind,{modelId:model.id,...args})
 account.points=result.points
 return result
}
export async function askAI(prompt:string,system='你是专业中文小说编辑，擅长原创小说构思与写作。'):Promise<string>{
 const {text}=await invoke('chat',{messages:[{role:'system',content:system},{role:'user',content:prompt}]})
 return text
}
export async function generateImage(prompt:string):Promise<string>{return (await invoke('image',{prompt})).url}
export function readObject(text:string){
 try{return JSON.parse(text.slice(text.indexOf('{'),text.lastIndexOf('}')+1))}
 catch {throw Error('模型未返回可解析的 JSON，请更换模型或重试。')}
}

/* ---------- 公告中心 / 更新推送（后台轮询，静默失败） ---------- */
export type AnnouncementType='info'|'important'|'maintenance'
export interface Announcement{
 id:number
 title:string
 body:string
 type:AnnouncementType
 pinned:boolean
 createdAt:string
 updatedAt:string
}
export interface AnnouncementsResponse{announcements:Announcement[]}
export interface ReleaseLatest{
 id:number
 version:string
 notes:string
 url:string
 force:boolean
 publishedAt:string
}
export interface UpdateInfo{currentVersion:string;latest:ReleaseLatest|null}

/** 静默请求失败时抛出的错误，带 HTTP 状态码（网络失败时为 0），供调用方按需区分 401/403。 */
export class SilentRequestError extends Error{
 readonly status:number
 constructor(message:string,status:number){super(message);this.name='SilentRequestError';this.status=status}
}

/**
 * 与 request 相同的请求格式，但用于公告、更新等后台轮询：
 * 不会派发 xinggui-expired，也不会触发任何全局提示；失败只向调用方抛出，由调用方静默忽略。
 * 这样多用户模式下会话过期时，后台轮询不会把正在写作的用户踢回登录页。
 */
export async function requestSilent<T=any>(path:string,body?:any,method=body?'POST':'GET'):Promise<T>{
 const headers=new Headers()
 if(body)headers.set('content-type','application/json')
 if(identity.username)headers.set('X-Xinggui-User',encodeURIComponent(identity.username))
 const r=await fetch('/api/'+path,{method,headers,body:body?JSON.stringify(body):undefined})
  .catch(()=>{throw new SilentRequestError('连接失败，请检查网络后重试',0)})
 const data=await r.json().catch(()=>{throw new SilentRequestError('服务暂时不可用，请稍后重试',r.status)})
 if(!r.ok)throw new SilentRequestError(typeof data?.error==='string'&&data.error?data.error:'服务暂不可用',r.status)
 return data as T
}

const ANNOUNCEMENT_TYPES:readonly AnnouncementType[]=['info','important','maintenance']

function normalizeAnnouncement(raw:unknown):Announcement|null{
 if(!raw||typeof raw!=='object')return null
 const item=raw as Record<string,unknown>
 if(typeof item.id!=='number'||!Number.isFinite(item.id))return null
 const createdAt=typeof item.createdAt==='string'?item.createdAt:''
 const updatedAt=typeof item.updatedAt==='string'&&item.updatedAt?item.updatedAt:createdAt
 return{
  id:item.id,
  title:typeof item.title==='string'?item.title:'',
  body:typeof item.body==='string'?item.body:'',
  type:ANNOUNCEMENT_TYPES.includes(item.type as AnnouncementType)?item.type as AnnouncementType:'info',
  pinned:item.pinned===true,
  createdAt,
  updatedAt,
 }
}

/** GET /api/announcements：当前用户可见的已启用公告；响应异常时返回空列表而不是抛错。 */
export async function fetchAnnouncements():Promise<Announcement[]>{
 const data=await requestSilent<Partial<AnnouncementsResponse>|null>('announcements')
 const list=Array.isArray(data?.announcements)?data.announcements:[]
 return list.map(normalizeAnnouncement).filter((item):item is Announcement=>item!==null)
}

function normalizeRelease(raw:unknown):ReleaseLatest|null{
 if(!raw||typeof raw!=='object')return null
 const item=raw as Record<string,unknown>
 if(typeof item.version!=='string'||!item.version.trim())return null
 return{
  id:typeof item.id==='number'&&Number.isFinite(item.id)?item.id:0,
  version:item.version.trim(),
  notes:typeof item.notes==='string'?item.notes:'',
  url:typeof item.url==='string'?item.url:'',
  force:item.force===true,
  publishedAt:typeof item.publishedAt==='string'?item.publishedAt:'',
 }
}

/** GET /api/update：公开接口，无需登录；latest 为 null 表示尚无已发布版本。 */
export async function fetchUpdate():Promise<UpdateInfo>{
 const data=await requestSilent<Partial<UpdateInfo>|null>('update')
 return{
  currentVersion:typeof data?.currentVersion==='string'?data.currentVersion:'',
  latest:normalizeRelease(data?.latest),
 }
}
