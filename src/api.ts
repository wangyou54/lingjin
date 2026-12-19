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
