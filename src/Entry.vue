<script setup lang="ts">
import {computed,defineAsyncComponent,onMounted,ref} from 'vue'
import {ArrowRight,Eye,EyeOff,ArrowLeft,UserRound,LockKeyhole} from 'lucide-vue-next'
import {auth,identity} from './session'
const App=defineAsyncComponent(()=>import('./App.vue'))
const Admin=defineAsyncComponent(()=>import('./admin/Admin.vue'))
const admin=ref(location.hash==='#/admin'),ready=ref(false),expired=ref(false)
const register=ref(false),name=ref(''),password=ref(''),error=ref(''),busy=ref(false)
const repeat=ref(''),reveal=ref(false)
const authenticated=computed(()=>ready.value&&(!identity.required||!!identity.username))
async function boot(){
 error.value=''
 try{await auth();ready.value=true}
 catch{error.value='连接失败，请检查网络后重试。'}
}
async function enter(){
 if(busy.value)return
 if(register.value&&repeat.value!==password.value){error.value='两次密码不一致';return}
 busy.value=true;error.value=''
 try{
  await auth(register.value?'auth/register':'auth/login',{username:expired.value?identity.username:name.value.trim(),password:password.value})
  password.value=repeat.value='';reveal.value=false
  if(expired.value){
   expired.value=false
   window.dispatchEvent(new Event('xinggui-resume'))
  }
 }catch(e){error.value=(e as Error).message}
 finally{busy.value=false}
}
onMounted(()=>{
 window.addEventListener('hashchange',()=>admin.value=location.hash==='#/admin')
 window.addEventListener('xinggui-expired',()=>{name.value=identity.username||'';expired.value=true;register.value=false;error.value='登录已过期，请重新登录以继续保存。'})
 boot()
})
</script>
<template>
 <App v-if="authenticated"/>
 <Admin v-else-if="admin&&ready"/>
 <div class="session" v-if="(!authenticated&&(!admin||!ready))||expired">
  <div v-if="!ready" class="offline"><img src="/logo.svg" width="62" alt=""><p v-if="error">{{error}}</p><button v-if="error" class="btn" @click="boot">重试</button></div>
  <form v-else class="panel" @submit.prevent="enter">
   <h1><img src="/logo.svg" width="45" alt="">星轨写作</h1>
   <h2>{{register?'创建账号':'登录创作空间'}}</h2>
   <label><UserRound/><input class="field" v-model="name" required placeholder="用户名" autocomplete="username" :readonly="expired" minlength="3" maxlength="32"></label>
   <label><LockKeyhole/><input class="field" :type="reveal?'text':'password'" v-model="password" required :placeholder="register?'设置 8 至 128 位密码':'密码'" :autocomplete="register?'new-password':'current-password'" minlength="8" maxlength="128"><button type="button" class="eye" :aria-label="reveal?'隐藏密码':'显示密码'" @click="reveal=!reveal"><EyeOff v-if="reveal"/><Eye v-else/></button></label>
   <label v-if="register"><LockKeyhole/><input class="field" type="password" placeholder="再次输入密码" v-model="repeat" required autocomplete="new-password" minlength="8" maxlength="128"></label>
   <p v-if="error" class="danger">{{error}}</p>
   <small v-if="register">账号支持 3 至 32 位汉字、字母、数字或 . _ -。为保障账号安全，系统记录注册和最近登录 IP，安全日志保留 90 天。</small>
   <button class="btn primary" :disabled="busy">{{busy?'请稍候…':register?'注册并登录':'登录'}}<ArrowRight/></button>
   <div v-if="!expired" class="row">
    <button class="link" type="button" @click="error='';register=!register;repeat=password='';reveal=false"><ArrowLeft v-if="register" :size="15"/>{{register?'返回登录':'注册新账号'}}</button>
   </div>
  </form>
 </div>
</template>
<style scoped>
.session{position:fixed;z-index:1000;inset:0;display:grid;place-items:center;overflow:auto;padding:18px;background:linear-gradient(#05082136,#0407167a),url(/night.png) center / cover}
.offline,form{display:flex;flex-direction:column;gap:18px;align-items:center}
form{width:min(420px,94vw);padding:36px 32px;box-shadow:0 25px 100px #01031b80;background:linear-gradient(125deg,#192040de,#0c132bda);backdrop-filter:blur(20px)}
label{position:relative}.eye{position:absolute;right:9px;top:5px;width:34px;height:34px}.eye svg{position:static;width:17px}.field{padding-right:45px}.row{justify-content:center}small{line-height:1.8}
label svg{position:absolute;width:17px;left:15px;top:10px;color:var(--muted)}
h1{display:flex;align-items:center;gap:9px;letter-spacing:2px;font-size:23px}
h2{font-weight:500;font-size:18px;margin:8px 0}small{color:var(--muted)}
label,.row,form .btn{width:100%}.field{padding-left:43px;height:44px}form .btn{height:44px}
</style>
