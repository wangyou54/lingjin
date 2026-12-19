<script setup lang="ts">
import {computed,defineAsyncComponent,onMounted,onUnmounted,ref,watch} from 'vue'
import {ArrowRight,Eye,EyeOff,ArrowLeft,UserRound,LockKeyhole,Mail,KeyRound,ShieldCheck,X} from 'lucide-vue-next'
import {auth,identity} from './session'
import Landing from './Landing.vue'
const App=defineAsyncComponent(()=>import('./App.vue'))
const Admin=defineAsyncComponent(()=>import('./admin/Admin.vue'))
const admin=ref(location.hash==='#/admin'),ready=ref(false),expired=ref(false)
type Mode='login'|'register'|'verify'|'reset'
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
const card=ref<HTMLElement>()
function forgot(){
 if(busy.value||sending.value)return
 backToLogin()
 resetAuthFields()
 mode.value='reset'
}
function authKeys(event:KeyboardEvent){
 if(event.key==='Escape'){closeAuth();return}
 if(event.key!=='Tab'||!card.value)return
 const fields=Array.from(card.value.querySelectorAll<HTMLElement>('input:not(:disabled),button:not(:disabled)'))
 if(!fields.length)return
 const first=fields[0],last=fields[fields.length-1]
 if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
 else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
}
watch([showSession,mode,ready],()=>{
 if(showSession.value)card.value?.querySelector('input')?.focus({preventScroll:true})
},{flush:'post'})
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
 if(expired.value||busy.value||sending.value)return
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
 stopTimer();cooldown.value=0;sentTo.value=''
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
  const reset=mode.value==='reset'
  const res=await auth<{sent:boolean,maskedEmail?:string,cooldown?:number}>(reset?'auth/reset-code':'auth/email-code',{email:target})
  sentTo.value=target.toLowerCase();startCooldown(res.cooldown??60)
  notice.value=reset?'若该邮箱已绑定可用账号，将收到重置验证码，5 分钟内有效。':`验证码已发送至 ${res.maskedEmail||target}，5 分钟内有效。`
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
 if(busy.value||sending.value)return
 clearMessages()
 if(mode.value==='register'||mode.value==='reset'){
  if(repeat.value!==password.value){error.value='两次密码不一致';return}
  if(!/^\d{6}$/.test(code.value.trim())){error.value='请输入 6 位邮箱验证码';return}
  busy.value=true
  try{
   if(mode.value==='reset'){
    await auth('auth/reset-password',{email:email.value.trim(),code:code.value.trim(),password:password.value})
    backToLogin()
    resetAuthFields()
    notice.value='密码已重置，所有设备已退出。请使用新密码登录。'
    return
   }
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
 if((mode.value==='register'||mode.value==='reset')&&sentTo.value&&value.trim().toLowerCase()!==sentTo.value){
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
 <Landing v-else-if="ready" :inert="showSession" @enter="(where:string)=>openAuth(false,where)" @auth="(register?:boolean)=>openAuth(!!register)"/>
 <div class="session" v-if="showSession" @keydown="authKeys" @click.self="closeAuth">
  <div v-if="loading" class="offline"><img src="/logo.svg" width="62" alt=""><p v-if="error">{{error}}</p><button v-if="error" class="btn" @click="boot">重试</button></div>
  <section v-else ref="card" role="dialog" aria-modal="true" aria-labelledby="auth-heading" class="auth-card">
   <button v-if="!expired" class="auth-close" type="button" :disabled="busy||sending" aria-label="关闭登录注册" @click="closeAuth"><X :size="18"/></button>
   <aside class="auth-art" aria-hidden="true">
    <div><img src="/logo.svg" width="39" alt="">星轨写作</div>
    <div class="verse"><b>落笔成星河</b><span>山河只隔一页，故人重逢在下一行。</span></div>
   </aside>
   <form class="panel" @submit.prevent="enter">
   <h1><img src="/logo.svg" width="34" alt="">星轨写作</h1>
   <h2 id="auth-heading">{{mode==='reset'?'找回密码':mode==='register'?'创建账号':mode==='verify'?'邮箱安全验证':'登录创作空间'}}</h2>
   <p v-if="mode==='reset'" class="sub">请输入账号绑定的邮箱，验证后设置新密码。</p>
   <p v-if="mode==='login'" class="sub">欢迎回来，继续你的故事。</p>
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
    <label v-if="mode==='register'||legacyLogin"><UserRound/><input class="field" v-model="name" :readonly="expired" required placeholder="用户名" autocomplete="username" minlength="3" maxlength="32"></label>
    <label v-if="mode==='register'||!legacyLogin"><Mail/><input class="field" v-model="email" :readonly="expired||sending" required type="email" placeholder="邮箱" autocomplete="email" maxlength="254"></label>
    <div v-if="mode!=='login'" class="code-row">
     <label><KeyRound/><input class="field" v-model="code" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="邮箱验证码" autocomplete="one-time-code"></label>
     <button type="button" class="btn send" :disabled="sending||cooldown>0||busy" @click="sendCode">{{sending?'发送中…':cooldown>0?`${cooldown} 秒后重发`:'发送验证码'}}</button>
    </div>
    <label><LockKeyhole/><input class="field" :type="reveal?'text':'password'" v-model="password" required :placeholder="mode==='reset'?'新密码（8 至 128 位）':mode==='register'?'设置 8 至 128 位密码':'密码'" :autocomplete="mode!=='login'?'new-password':'current-password'" minlength="8" maxlength="128"><button type="button" class="eye" :aria-label="reveal?'隐藏密码':'显示密码'" @click="reveal=!reveal"><EyeOff v-if="reveal"/><Eye v-else/></button></label>
    <label v-if="mode!=='login'"><LockKeyhole/><input class="field" type="password" placeholder="再次输入密码" v-model="repeat" required autocomplete="new-password" minlength="8" maxlength="128"></label>
    <button v-if="mode==='login'&&(!expired||!legacyLogin)" type="button" class="link forgot" @click="forgot">忘记密码？</button>
    <p v-if="error" class="danger" role="alert">{{error}}</p>
    <p v-if="notice" class="notice" role="status">{{notice}}</p>
    <small v-if="mode==='register'">注册须验证邮箱，验证码 5 分钟内有效。账号支持 3 至 32 位汉字、字母、数字或 . _ -。为保障账号安全，系统记录注册和最近登录 IP，安全日志保留 90 天。</small>
    <small v-else-if="legacyLogin">尚未绑定邮箱的老账号可暂用用户名登录，登录后请在「账号安全」中绑定邮箱；绑定后仅支持邮箱登录与异地邮箱验证。</small>
    <button class="btn primary" :disabled="busy||sending">{{busy?'请稍候…':mode==='register'?'注册并登录':mode==='reset'?'重置密码':'登录'}}<ArrowRight/></button>
    <div v-if="mode==='reset'" class="row"><button type="button" :disabled="busy||sending" class="link" @click="backToLogin"><ArrowLeft :size="15"/>返回登录</button></div>
    <div v-else-if="!expired" class="row links">
     <button class="link" type="button" :disabled="busy||sending" @click="togglePrimary"><ArrowLeft v-if="mode==='register'" :size="15"/>{{mode==='register'?'返回登录':'注册新账号'}}</button>
     <button v-if="mode==='login'" class="link" type="button" @click="toggleLegacy">{{legacyLogin?'使用邮箱登录':'老账号用用户名登录'}}</button>
    </div>
   </template>
  </form>
  </section>
 </div>
</template>
<style scoped>
.session{position:fixed;inset:0;z-index:1000;display:flex;overflow:auto;padding:22px;background:#020918a8;backdrop-filter:blur(9px);overscroll-behavior:contain}
:global(body:has(.session)){overflow:hidden}
.auth-card{position:relative;display:grid;grid-template-columns:42% 1fr;margin:auto;width:min(850px,100%);background:#0c1529;border:1px solid #e6d4ae42;border-radius:24px;overflow:hidden;box-shadow:0 28px 110px #0009}
.auth-art{display:flex;flex-direction:column;justify-content:space-between;padding:30px 25px 42px;min-height:495px;background:linear-gradient(#050e26ad,transparent 41%,#040c22ed 98%),url(/whale.png) 81% center/cover}
.auth-art>div:first-child,h1{display:flex;align-items:center;gap:8px;color:#ffefcf;letter-spacing:2px;font:600 22px 'STSong','SimSun',serif}
.verse b{display:block;font:clamp(34px,4vw,52px) 'Ma Shan Zheng',serif;color:#ffedc3;margin-bottom:12px}
.verse span{font-size:13px;letter-spacing:.07em;color:#d3dcf0}
.offline,form.panel{display:flex;flex-direction:column;gap:16px;justify-content:center;align-items:center}
.offline{margin:auto}
form.panel{min-width:0;background:radial-gradient(ellipse at right top,#26345770,transparent 66%),#0d172c;border:0;border-radius:0;padding:48px clamp(30px,4.2vw,55px) 40px}
h1{display:none}
h2{font-weight:600;font-size:25px;letter-spacing:1px;align-self:start;margin:0 0 6px}
.sub{align-self:start;color:#afbdd6;margin:-12px 0 9px;font-size:14px;line-height:1.7}
.auth-close,.eye{display:grid;place-items:center;width:34px;height:34px;color:#acbdd8;border-radius:50%;position:absolute}
.auth-close{z-index:2;top:14px;right:14px}
.auth-close:hover,.eye:hover{background:#ffffff12;color:#ffdea6}
label{position:relative;width:100%;display:block;min-width:0}
label>svg{position:absolute;left:15px;top:12px;color:#95a6c8;width:18px}
.eye{top:7px;right:8px}
.eye svg{width:17px}
.field{padding:0 43px;border-radius:11px;height:48px;background:#081227b0;border:1px solid #384764;transition:border .2s,box-shadow .2s}
.field:focus{border-color:#eec687;box-shadow:0 0 0 3px #ffd2980d}
.field::placeholder{color:#98a8c5}
.code-row,.row{display:flex;align-items:center;width:100%;gap:10px;justify-content:space-between;flex-wrap:wrap}
.code-row label{flex:1}
.code-row input{padding-right:7px;letter-spacing:2px}
.code-row .send{height:48px;font-size:13px;padding:0 13px;border-color:#eac18260;background:#e4b06710;color:#f3d398;border-radius:11px}
.verify-hint,.verify-mail,small,.notice,.danger{font-size:13px;line-height:1.7;width:100%;overflow-wrap:anywhere;color:#b2c0d7;margin:0}
.verify-hint svg{color:#efd199;vertical-align:middle;margin-right:7px}
.verify-mail strong{color:#ffdea6}
.notice{color:#93e0c5}
.danger{color:#ffb8b3}
form .link{color:#b8c5dc;font-size:13px}
form .link:hover,.link.forgot,.links .link:first-child{color:#f4d39d}
.forgot{align-self:end;margin-top:-5px}
.row:has(>button:only-child){justify-content:center}
.auth-card form .btn.primary{width:100%;height:48px;border:0;border-radius:12px;color:#271b0d;background:linear-gradient(110deg,#fff0c9,#e6b36e);font-size:16px;font-weight:600;box-shadow:0 6px 24px #ffdc9912}
.auth-card form .btn.primary:not(:disabled):hover{background:linear-gradient(110deg,#fff4d9,#ffd08b);box-shadow:0 8px 25px #ecc17824}
@media(max-width:740px){
 .session{padding:12px}
 .auth-card{display:block;max-width:435px;border-radius:19px}
 .auth-art{display:none}
 h1{display:flex;align-self:start;font-size:18px}
 h2{font-size:22px}
 form.panel{padding:22px clamp(18px,6vw,30px) 26px;gap:14px}
 .sub{margin:-10px 0 3px}
 .code-row .send{padding:0 9px}
}
</style>
