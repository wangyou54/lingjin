<script setup lang="ts">
import {computed,defineAsyncComponent,onMounted,onUnmounted,ref,watch} from 'vue'
import {ArrowRight,Eye,EyeOff,ArrowLeft,UserRound,LockKeyhole,Mail,KeyRound,ShieldCheck,X} from 'lucide-vue-next'
import {auth,identity} from './session'
import Landing from './Landing.vue'
const App=defineAsyncComponent(()=>import('./App.vue'))
const Admin=defineAsyncComponent(()=>import('./admin/Admin.vue'))
const admin=ref(location.hash==='#/admin'),ready=ref(false),expired=ref(false)
type Mode='login'|'register'|'verify'
type LoginResult={verificationRequired?:boolean,challengeId?:string,maskedEmail?:string,expiresIn?:number,cooldown?:number}
const ROUTE_DESTS=new Set(['shelf','styles','rank','member'])
const ACTION_DESTS=new Set(['manual','auto','import','atelier','codex'])
const APP_ROUTES=new Set(['shelf','styles','rank','member','profile','settings','atelier','write','create'])
const mode=ref<Mode>('login'),legacyLogin=ref(false)
const name=ref(''),email=ref(''),code=ref(''),password=ref(''),repeat=ref('')
const error=ref(''),notice=ref(''),busy=ref(false),sending=ref(false)
const reveal=ref(false),cooldown=ref(0),sentTo=ref('')
const challengeId=ref(''),maskedEmail=ref('')
const authOpen=ref(false),pending=ref(''),start=ref('')
let timer:number|undefined
const authenticated=computed(()=>ready.value&&(!identity.required||!!identity.username))
const loading=computed(()=>!ready.value&&!authenticated.value)
const showSession=computed(()=>loading.value||expired.value||(authOpen.value&&!admin.value))
function baseUrl(){return location.pathname+location.search}
function hashPath(){return location.hash.replace(/^#\/?/,'').split(/[?/]/)[0]||''}
function stopTimer(){if(timer!==undefined){window.clearInterval(timer);timer=undefined}}
function startCooldown(seconds:number){
 stopTimer();cooldown.value=Math.max(0,Math.ceil(seconds||0))
 if(!cooldown.value)return
 timer=window.setInterval(()=>{cooldown.value=Math.max(0,cooldown.value-1);if(!cooldown.value)stopTimer()},1000)
}
function clearMessages(){error.value='';notice.value=''}
function resetAuthFields(){code.value='';password.value='';repeat.value='';reveal.value=false;challengeId.value='';maskedEmail.value=''}
function openAuth(register:boolean,where=''){
 if(expired.value||busy.value||!ready.value)return
 pending.value=where
 mode.value=register?'register':'login';legacyLogin.value=false
 stopTimer();cooldown.value=0;sentTo.value='';resetAuthFields();clearMessages()
 authOpen.value=true
}
function closeAuth(){
 if(expired.value||busy.value)return
 const p=hashPath()
 if(p==='login'||p==='register'||p==='welcome'||APP_ROUTES.has(p))history.replaceState(null,'',baseUrl())
 pending.value='';authOpen.value=false;clearMessages();backToLogin()
}
function syncRoute(){
 admin.value=location.hash==='#/admin'
 if(authenticated.value||admin.value||expired.value||!ready.value)return
 const p=hashPath()
 if(p==='login'||p==='register'){
  pending.value='';mode.value=p;legacyLogin.value=false;clearMessages();authOpen.value=true
 }else if(APP_ROUTES.has(p)){
  pending.value='';mode.value='login';legacyLogin.value=false;clearMessages();authOpen.value=true
 }else if(authOpen.value){
  pending.value='';authOpen.value=false;clearMessages()
 }
}
function finish(){
 const wasExpired=expired.value,next=pending.value
 pending.value=''
 password.value=repeat.value=code.value='';reveal.value=false;stopTimer();cooldown.value=0;sentTo.value=''
 mode.value='login';challengeId.value='';maskedEmail.value='';clearMessages()
 authOpen.value=false
 if(wasExpired){expired.value=false;window.dispatchEvent(new Event('xinggui-resume'));return}
 const base=baseUrl(),p=hashPath()
 let nextStart=''
 if(ROUTE_DESTS.has(next)){
  history.replaceState(null,'',base+'#/'+next)
 }else if(ACTION_DESTS.has(next)){
  nextStart=next
  if(p==='login'||p==='register'||p==='welcome')history.replaceState(null,'',base)
 }else if(p==='login'||p==='register'||p==='welcome'||p===''||!APP_ROUTES.has(p)){
  history.replaceState(null,'',base)
 }
 start.value=nextStart
}
function backToLogin(){
 stopTimer();cooldown.value=0;mode.value='login';legacyLogin.value=false;code.value='';password.value='';reveal.value=false
 challengeId.value='';maskedEmail.value='';clearMessages()
}
function togglePrimary(){
 if(busy.value)return
 mode.value=mode.value==='register'?'login':'register';legacyLogin.value=false
 password.value=repeat.value=code.value='';reveal.value=false;clearMessages()
}
function toggleLegacy(){
 if(busy.value)return
 legacyLogin.value=!legacyLogin.value;password.value='';clearMessages()
}
async function sendCode(){
 if(sending.value||cooldown.value>0||busy.value)return
 const target=email.value.trim()
 if(!target){error.value='请先填写邮箱';return}
 sending.value=true;clearMessages()
 try{
  const res=await auth<{sent:boolean,maskedEmail?:string,cooldown?:number}>('auth/email-code',{email:target})
  sentTo.value=target.toLowerCase();startCooldown(res.cooldown??60)
  notice.value=`验证码已发送至 ${res.maskedEmail||target}，5 分钟内有效。`
 }catch(e){error.value=(e as Error).message}finally{sending.value=false}
}
async function resend(){
 if(sending.value||cooldown.value>0||busy.value)return
 sending.value=true;clearMessages()
 try{
  const res=await auth<LoginResult>('auth/login/resend',{challengeId:challengeId.value})
  if(res.challengeId)challengeId.value=res.challengeId
  if(res.maskedEmail)maskedEmail.value=res.maskedEmail
  startCooldown(res.cooldown??60)
  notice.value=`验证码已重新发送至 ${maskedEmail.value}，5 分钟内有效。`
 }catch(e){error.value=(e as Error).message}finally{sending.value=false}
}
async function boot(){
 error.value=''
 try{
  await auth();ready.value=true
  if(authenticated.value){
   const p=hashPath()
   if(p==='login'||p==='register'||p==='welcome')history.replaceState(null,'',baseUrl())
   return
  }
  syncRoute()
 }
 catch{error.value='连接失败，请检查网络后重试。'}
}
async function enter(){
 if(busy.value)return
 clearMessages()
 if(mode.value==='register'){
  if(repeat.value!==password.value){error.value='两次密码不一致';return}
  if(!/^\d{6}$/.test(code.value.trim())){error.value='请输入 6 位邮箱验证码';return}
  busy.value=true
  try{
   await auth('auth/register',{username:name.value.trim(),email:email.value.trim(),code:code.value.trim(),password:password.value})
   finish()
  }catch(e){error.value=(e as Error).message}finally{busy.value=false}
  return
 }
 if(mode.value==='verify'){
  if(!/^\d{6}$/.test(code.value.trim())){error.value='请输入 6 位邮箱验证码';return}
  busy.value=true
  try{
   await auth('auth/login/verify',{challengeId:challengeId.value,code:code.value.trim()})
   finish()
  }catch(e){error.value=(e as Error).message}finally{busy.value=false}
  return
 }
 busy.value=true
 try{
  const payload=legacyLogin.value?{username:name.value.trim(),password:password.value}:{email:email.value.trim(),password:password.value}
  const result=await auth<LoginResult>('auth/login',payload)
  if(result.verificationRequired){
   challengeId.value=result.challengeId||'';maskedEmail.value=result.maskedEmail||email.value.trim()
   mode.value='verify';code.value='';password.value='';reveal.value=false
   notice.value=`验证码已发送至 ${maskedEmail.value}，5 分钟内有效。`
   startCooldown(result.cooldown??60)
  }else finish()
 }catch(e){error.value=(e as Error).message}finally{busy.value=false}
}
watch(email,value=>{
 if(mode.value==='register'&&sentTo.value&&value.trim().toLowerCase()!==sentTo.value){
  stopTimer();cooldown.value=0;notice.value='';sentTo.value=''
 }
})
onMounted(()=>{
 window.addEventListener('hashchange',syncRoute)
 window.addEventListener('xinggui-expired',()=>{
  stopTimer();cooldown.value=0;sentTo.value='';mode.value='login';expired.value=true;authOpen.value=false;pending.value=''
  email.value=identity.email||'';name.value=identity.username||'';legacyLogin.value=!identity.email
  password.value=repeat.value=code.value='';reveal.value=false;challengeId.value='';maskedEmail.value=''
  error.value='登录已过期，请重新登录以继续保存。';notice.value=''
 })
 boot()
})
onUnmounted(stopTimer)
</script>
<template>
 <App v-if="authenticated" :start="start"/>
 <Admin v-else-if="admin&&ready"/>
 <Landing v-else-if="ready" @enter="(where:string)=>openAuth(false,where)" @auth="(register?:boolean)=>openAuth(!!register)"/>
 <div class="session" v-if="showSession" @click.self="closeAuth">
  <button v-if="ready&&!expired&&!busy" class="auth-close" type="button" aria-label="关闭登录注册" @click="closeAuth"><X :size="20"/></button>
  <div v-if="loading" class="offline"><img src="/logo.svg" width="62" alt=""><p v-if="error">{{error}}</p><button v-if="error" class="btn" @click="boot">重试</button></div>
  <form v-else class="panel" @submit.prevent="enter">
   <h1><img src="/logo.svg" width="45" alt="">星轨写作</h1>
   <h2>{{mode==='register'?'创建账号':mode==='verify'?'邮箱安全验证':'登录创作空间'}}</h2>
   <template v-if="mode==='verify'">
    <p class="verify-hint"><ShieldCheck :size="18"/>检测到您的账号在异地登录，为保障安全，请完成邮箱验证。</p>
    <p class="verify-mail">验证码已发送至 <strong>{{maskedEmail}}</strong></p>
    <label><KeyRound/><input class="field" v-model="code" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="邮箱验证码" autocomplete="one-time-code"></label>
    <p v-if="error" class="danger" role="alert">{{error}}</p>
    <p v-if="notice" class="notice" role="status">{{notice}}</p>
    <button class="btn primary" :disabled="busy||sending">{{busy?'请稍候…':'验证并登录'}}<ArrowRight/></button>
    <div class="row between">
     <button class="link" type="button" :disabled="busy||sending||cooldown>0" @click="resend">{{sending?'发送中…':cooldown>0?`${cooldown} 秒后可重新发送`:'重新发送验证码'}}</button>
     <button class="link" type="button" :disabled="busy" @click="backToLogin"><ArrowLeft :size="15"/>返回登录</button>
    </div>
   </template>
   <template v-else>
    <label v-if="mode==='register'||legacyLogin"><UserRound/><input class="field" v-model="name" required placeholder="用户名" autocomplete="username" minlength="3" maxlength="32"></label>
    <label v-if="mode==='register'||!legacyLogin"><Mail/><input class="field" v-model="email" required type="email" placeholder="邮箱" autocomplete="email" maxlength="254"></label>
    <div v-if="mode==='register'" class="code-row">
     <label><KeyRound/><input class="field" v-model="code" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="邮箱验证码" autocomplete="one-time-code"></label>
     <button type="button" class="btn send" :disabled="sending||cooldown>0||busy" @click="sendCode">{{sending?'发送中…':cooldown>0?`${cooldown} 秒后重发`:'发送验证码'}}</button>
    </div>
    <label><LockKeyhole/><input class="field" :type="reveal?'text':'password'" v-model="password" required :placeholder="mode==='register'?'设置 8 至 128 位密码':'密码'" :autocomplete="mode==='register'?'new-password':'current-password'" minlength="8" maxlength="128"><button type="button" class="eye" :aria-label="reveal?'隐藏密码':'显示密码'" @click="reveal=!reveal"><EyeOff v-if="reveal"/><Eye v-else/></button></label>
    <label v-if="mode==='register'"><LockKeyhole/><input class="field" type="password" placeholder="再次输入密码" v-model="repeat" required autocomplete="new-password" minlength="8" maxlength="128"></label>
    <p v-if="error" class="danger" role="alert">{{error}}</p>
    <p v-if="notice" class="notice" role="status">{{notice}}</p>
    <small v-if="mode==='register'">注册须验证邮箱，验证码 5 分钟内有效。账号支持 3 至 32 位汉字、字母、数字或 . _ -。为保障账号安全，系统记录注册和最近登录 IP，安全日志保留 90 天。</small>
    <small v-else-if="legacyLogin">尚未绑定邮箱的老账号可暂用用户名登录，登录后请在「账号安全」中绑定邮箱；绑定后仅支持邮箱登录与异地邮箱验证。</small>
    <button class="btn primary" :disabled="busy||sending">{{busy?'请稍候…':mode==='register'?'注册并登录':'登录'}}<ArrowRight/></button>
    <div v-if="!expired" class="row links">
     <button class="link" type="button" @click="togglePrimary"><ArrowLeft v-if="mode==='register'" :size="15"/>{{mode==='register'?'返回登录':'注册新账号'}}</button>
     <button v-if="mode==='login'" class="link" type="button" @click="toggleLegacy">{{legacyLogin?'使用邮箱登录':'老账号用用户名登录'}}</button>
    </div>
   </template>
  </form>
 </div>
</template>
<style scoped>
.session{position:fixed;z-index:1000;inset:0;display:grid;place-items:center;overflow:auto;padding:18px;background:#03081bc4;backdrop-filter:blur(10px)}
.auth-close{position:fixed;top:18px;right:18px;z-index:1;width:38px;height:38px;border-radius:50%;display:grid;place-items:center;background:#13203c;border:1px solid #c3d6ff33;color:#dfe7fa}
.auth-close:hover{color:#ffe2b2;border-color:#ecc88c99}
.offline,form{display:flex;flex-direction:column;gap:18px;align-items:center}
form{width:min(420px,94vw);padding:36px 32px;box-shadow:0 25px 100px #01031b80;background:linear-gradient(125deg,#192040de,#0c132bda);backdrop-filter:blur(20px)}
label{position:relative}.eye{position:absolute;right:9px;top:5px;width:34px;height:34px}.eye svg{position:static;width:17px}.field{padding-right:45px}.row{justify-content:center}small{line-height:1.8}
.row.between{justify-content:space-between;gap:10px}.row.between .link{font-size:13px}
.code-row{display:flex;align-items:center;gap:8px;width:100%}.code-row label{flex:1;min-width:0}.code-row .field{padding-right:12px;letter-spacing:2px}
.code-row .send{width:auto;flex:none;padding:0 14px;height:44px;font-size:13px}
.verify-hint,.verify-mail{display:flex;align-items:flex-start;gap:8px;width:100%;font-size:14px;line-height:1.7;color:#d9dfff;margin:0}
.verify-hint svg{flex:none;margin-top:3px;color:#9f8cff}.verify-mail{display:block;text-align:center;color:var(--muted)}.verify-mail strong{color:#eef0ff;font-weight:500;word-break:break-all}
.notice{width:100%;font-size:13px;line-height:1.7;color:#a5e3c3;margin:0;text-align:center}
label svg{position:absolute;width:17px;left:15px;top:10px;color:var(--muted)}
h1{display:flex;align-items:center;gap:9px;letter-spacing:2px;font-size:23px}
h2{font-weight:500;font-size:18px;margin:8px 0}small{color:var(--muted)}
label,.row,form .btn{width:100%}.field{padding-left:43px;height:44px}form .btn{height:44px}
</style>
