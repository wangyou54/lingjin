import { reactive } from 'vue'
export const identity=reactive<{required:boolean,username:string|null,email:string|null}>({required:false,username:null,email:null})
export const storageKey=(k:string)=>identity.username?k+'@'+identity.username:k
export async function auth<T=Record<string,unknown>>(path='session',body?:object):Promise<T>{
 const headers=new Headers({'content-type':'application/json'})
 if(path==='auth/logout'&&identity.username)headers.set('X-Xinggui-User',encodeURIComponent(identity.username))
 const res=await fetch('/api/'+path,body?{method:'POST',headers,body:JSON.stringify(body)}:undefined)
 const data=await res.json()
 if(!res.ok)throw Error(data.error||'无法连接登录服务')
 for(const key of ['required','username','email'] as const)if(key in data&&data[key]!==undefined)(identity as Record<string,unknown>)[key]=data[key]
 return data as T
}
