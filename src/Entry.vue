<script setup lang="ts">
import {computed,defineAsyncComponent,onMounted,ref,watch,nextTick} from 'vue'
import {ArrowRight,Eye,EyeOff,Mail,KeyRound,UserRound,LockKeyhole,X} from 'lucide-vue-next'
import {auth,identity} from './session'
import Downloads from './Downloads.vue'
import Landing from './Landing.vue'
const App=defineAsyncComponent(()=>import('./App.vue'))
const Admin=defineAsyncComponent(()=>import('./admin/Admin.vue'))
const route=ref(location.hash)
const admin=computed(()=>route.value==='#/admin')
const ready=ref(false),expired=ref(false),opened=ref(false),dialog=ref<HTMLDialogElement>()
const register=ref(false),name=ref(''),password=ref(''),error=ref(''),busy=ref(false)
const repeat=ref(''),reveal=ref(false),dest=ref('')
const authenticated=computed(()=>ready.value&&(!identity.required||!!identity.username))
const guest=computed(()=>!authenticated.value&&!admin.value&&ready.value)
const labels:Record<string,string>={manual:'新建作品',auto:'AI 一键开书',import:'导入作品',shelf:'我的书架',member:'会员中心',styles:'文风广场',rank:'AI 扫榜',atelier:'AI 创作台',codex:'世界构建'}
async function boot(){
 error.value=''
 try{
  await auth()
  ready.value=true
  if(guest.value&&(new URLSearchParams(location.search).has('desktop')||!['','#/','#/welcome'].includes(location.hash)))prompt('')
 }catch{error.value='连接失败，请检查网络后重试。'}
}
const email=ref(''),code=ref(''),sending=ref(false),seconds=ref(0),sent=ref('')
async function sendCode(){
 if(sending.value||seconds.value||busy.value)return
 error.value='';sending.value=true
 const address=email.value.trim()
 try{
  const response=await fetch('/api/auth/code',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:address})})
  if(!response.ok)throw Error((await response.json()).error)
  sent.value=address
  seconds.value=60
  const timer=window.setInterval(()=>{if(--seconds.value<=0)clearInterval(timer)},1000)
 }catch(e){error.value=(e as Error).message}
 finally{sending.value=false}
}
function change(signup:boolean){
 code.value=''

 register.value=signup
 repeat.value=password.value=error.value=''
 reveal.value=false
}
function prompt(where:string,signup=false){
 change(signup)
 dest.value=where
 opened.value=true
}
function cancel(){
 if(expired.value||busy.value)return
 opened.value=false
 change(false)
}
watch([opened,guest],async()=>{
 await nextTick()
 if(opened.value&&(guest.value||expired.value)&&!dialog.value?.open)dialog.value?.showModal()
 else if(!opened.value)dialog.value?.close()
},{flush:'post'})
async function enter(){
 if(busy.value)return
 if(register.value&&repeat.value!==password.value){error.value='两次密码不一致';return}
 busy.value=true;error.value=''
 try{
  await auth(register.value?'auth/register':'auth/login',{username:expired.value?identity.username:name.value.trim(),password:password.value,...(register.value&&identity.verifyEmail?{email:email.value,code:code.value}:{})})
  email.value=code.value=sent.value=''
  password.value=repeat.value='';reveal.value=false
  opened.value=false
  if(expired.value){
   expired.value=false
   window.dispatchEvent(new Event('xinggui-resume'))
  }
 }catch(e){error.value=(e as Error).message}
 finally{busy.value=false}
}
onMounted(()=>{
 window.addEventListener('hashchange',()=>{
  route.value=location.hash
  if(admin.value)cancel()
  else if(guest.value&&!['','#/','#/welcome'].includes(route.value))prompt('')
 })
 window.addEventListener('xinggui-expired',()=>{
  if(expired.value)return
  name.value=identity.username||''
  expired.value=true;prompt('');error.value='登录已过期，请重新登录以继续保存。'
 })
 boot()
})
</script>
<template>
 <App v-if="authenticated" :start="dest"/>
 <Admin v-else-if="admin&&ready"/>
 <Landing v-else-if="ready" @enter="prompt"/>
 <div v-else class="offline"><img src="/logo.svg" width="62" alt="星轨写作"><p v-if="error">{{error}}</p><button v-if="error" class="btn" @click="boot">重试</button></div>
 <Downloads :active="authenticated&&!admin&&!expired"/>
 <dialog v-if="guest||expired" ref="dialog" class="session sky-auth" aria-labelledby="auth-title" @cancel.prevent="cancel" @click.self="cancel">
  <form @submit.prevent="enter">
   <button v-if="!expired" type="button" class="sky-close" aria-label="关闭" :disabled="busy" @click="cancel"><X :size="20"/></button>
   <div class="sky-logo"><img src="/logo.svg" alt="">星轨写作</div>
   <h2 id="auth-title">{{register?'创建账号':labels[dest]?'登录后继续 · '+labels[dest]:'登录创作空间'}}</h2>
   <label><UserRound/><input class="field" v-model="name" aria-label="用户名" required placeholder="用户名" autocomplete="username" autofocus :readonly="expired" minlength="3" maxlength="32"></label>
   <label><LockKeyhole/><input class="field" :type="reveal?'text':'password'" v-model="password" aria-label="密码" required :placeholder="register?'设置 8 至 128 位密码':'密码'" :autocomplete="register?'new-password':'current-password'" minlength="8" maxlength="128"><button type="button" class="eye" :aria-label="reveal?'隐藏密码':'显示密码'" @click="reveal=!reveal"><EyeOff v-if="reveal"/><Eye v-else/></button></label>
   <label v-if="register"><LockKeyhole/><input class="field" type="password" placeholder="再次输入密码" v-model="repeat" required autocomplete="new-password" minlength="8" maxlength="128"></label>
   <template v-if="register&&identity.verifyEmail">
    <label><Mail/><input class="field" type="email" aria-label="邮箱" placeholder="邮箱地址" autocomplete="email" v-model.trim="email" maxlength="254" required></label>
    <div class="mail-row"><label><KeyRound/><input class="field" v-model.trim="code" placeholder="6 位验证码" aria-label="邮箱验证码" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code" maxlength="6" required></label>
     <button class="swap" type="button" :disabled="busy||sending||!!seconds||!email" @click="sendCode">{{seconds?seconds+' 秒后重发':sending?'发送中…':'获取验证码'}}</button>
    </div>
    <small role="status" v-if="sent&&sent===email">已发送，请在 5 分钟内输入验证码。</small>
   </template>
   <p v-if="error" role="alert">{{error}}</p>
   <small v-if="register">账号支持 3 至 32 位汉字、字母、数字或 . _ -。为保障账号安全，系统记录注册和最近登录 IP，安全日志保留 90 天。</small>
   <button class="sky-primary" :disabled="busy">{{busy?'请稍候…':register?'注册并登录':'登录'}}<ArrowRight/></button>
   <button v-if="!expired" class="swap" type="button" :disabled="busy" @click="change(!register)">{{register?'返回登录':'注册新账号'}}</button>
  </form>
 </dialog>
</template>
<style scoped>
.offline,form{display:flex;flex-direction:column;gap:17px;align-items:center}
.offline{height:100dvh;justify-content:center}
form{padding:38px clamp(24px,4vw,38px) 30px}
.mail-row{display:flex;gap:8px;width:100%;align-items:center}.mail-row label{min-width:0}.mail-row input{padding-right:6px}.mail-row .swap{white-space:nowrap;padding:10px 8px}.mail-row button:disabled{opacity:.6}
label{position:relative;width:100%}
.eye{position:absolute;right:9px;top:5px;width:34px;height:34px}.eye svg{position:static;width:17px}
.field{padding:0 44px;height:46px}.field:focus{border-color:#eac389}
small{line-height:1.8;color:#a9b6cd}
label svg{position:absolute;width:17px;left:15px;top:11px;color:var(--muted)}
h2{font-weight:500;font-size:18px;margin:6px 0;color:#eef2ff}
.sky-primary{height:46px;width:100%;margin-top:4px}
.swap{font-size:14px;color:#efdcb2;padding:3px 20px}
p{color:#ffabac;font-size:13px}
</style>
