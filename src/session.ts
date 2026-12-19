import { reactive } from 'vue'
export const identity=reactive<{verifyEmail?:boolean,required:boolean,username:string|null}>({required:false,username:null})
export const storageKey=(k:string)=>identity.username?k+'@'+identity.username:k
export async function auth(path='session',body?:object){
 const headers=new Headers({'content-type':'application/json'})
 if(path==='auth/logout'&&identity.username)headers.set('X-Xinggui-User',encodeURIComponent(identity.username))
 const res=await fetch('/api/'+path,body?{method:'POST',headers,body:JSON.stringify(body)}:undefined)
 const data=await res.json()
 if(!res.ok)throw Error(data.error||'无法连接登录服务')
 Object.assign(identity,data)
}
