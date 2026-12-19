<script setup lang="ts">
import {ref,onMounted,onUnmounted} from 'vue'
import {ShieldCheck,RefreshCw,Mail} from 'lucide-vue-next'
import {request} from './api'
import {auth,identity} from './session'
type Security={ip:string,events:{id:number,ip:string,email?:string|null,action:string,at:string}[]}
const info=ref<Security>(),current=ref(''),password=ref(''),confirm=ref('')
const error=ref(''),notice=ref(''),busy=ref(false),edit=ref(false)
const bindEdit=ref(false),bindMail=ref(''),bindCode=ref(''),bindCooldown=ref(0),sending=ref(false)
let timer:number|undefined
function stopTimer(){if(timer!==undefined){window.clearInterval(timer);timer=undefined}}
function startCooldown(seconds:number){
 stopTimer();bindCooldown.value=Math.max(0,Math.ceil(seconds||0))
 if(!bindCooldown.value)return
 timer=window.setInterval(()=>{bindCooldown.value=Math.max(0,bindCooldown.value-1);if(!bindCooldown.value)stopTimer()},1000)
}
function toggleBind(){
 if(busy.value||sending.value)return
 bindEdit.value=!bindEdit.value;bindMail.value=bindCode.value='';error.value=notice.value=''
 stopTimer();bindCooldown.value=0
}
async function run(action=''){
 if(busy.value)return
 error.value=notice.value='';busy.value=true
 try{
  if(action==='password'){
   if(password.value!==confirm.value)throw Error('两次输入的新密码不一致')
   await request('auth/password',{current:current.value,password:password.value})
   current.value=password.value=confirm.value='';edit.value=false
   notice.value='密码已更新，其他设备已退出。'
  }else if(action==='revoke'){
   await request('auth/revoke',{})
   notice.value='已退出其他设备。'
  }
  info.value=await request('security')
 }catch(e){error.value=(e as Error).message}finally{busy.value=false}
}
async function sendBindCode(){
 if(sending.value||busy.value||bindCooldown.value>0)return
 const target=bindMail.value.trim()
 if(!target){error.value='请先填写邮箱';return}
 sending.value=true;error.value=notice.value=''
 try{
  const res=await request<{sent:boolean,maskedEmail?:string,cooldown?:number}>('auth/email/bind-code',{email:target})
  startCooldown(res.cooldown??60)
  notice.value=`验证码已发送至 ${res.maskedEmail||target}，5 分钟内有效。`
 }catch(e){error.value=(e as Error).message}finally{sending.value=false}
}
async function bindEmail(){
 if(busy.value||sending.value)return
 error.value=notice.value=''
 if(!/^\d{6}$/.test(bindCode.value.trim())){error.value='请输入 6 位邮箱验证码';return}
 busy.value=true
 try{
  await request('auth/email/bind',{email:bindMail.value.trim(),code:bindCode.value.trim()})
  await auth()
  bindEdit.value=false;bindMail.value=bindCode.value='';stopTimer();bindCooldown.value=0
  notice.value='邮箱已绑定，之后请使用邮箱登录。'
  info.value=await request('security')
 }catch(e){error.value=(e as Error).message}finally{busy.value=false}
}
onMounted(()=>run())
onUnmounted(stopTimer)
</script>
<template>
<section class="panel security">
 <div class="row"><h3><ShieldCheck :size="18"/>账号安全</h3><button class="link" :disabled="busy" @click="run()"><RefreshCw :size="15"/>刷新记录</button></div>
 <p>{{identity.username}}　·　当前 IP　{{info?.ip||'—'}}</p>
 <p class="mail"><Mail :size="15"/><template v-if="identity.email">登录邮箱　<strong>{{identity.email}}</strong></template><template v-else>登录邮箱　<strong>尚未绑定</strong><small>（绑定后只能使用邮箱登录，异地登录需邮箱验证）</small></template></p>
 <div class="buttons"><button class="btn" @click="edit=!edit;current=password=confirm='';error=notice=''" :disabled="busy">{{edit?'取消修改':'修改密码'}}</button>
 <button class="btn" :disabled="busy" @click="run('revoke')">退出其他设备</button>
 <button v-if="!identity.email" class="btn" :disabled="busy||sending" @click="toggleBind">{{bindEdit?'取消绑定':'绑定邮箱'}}</button></div>
 <form v-if="edit" @submit.prevent="run('password')">
  <input class="field" type="password" placeholder="当前密码" autocomplete="current-password" required maxlength="128" v-model="current">
  <input class="field" type="password" placeholder="新密码（8 至 128 位）" autocomplete="new-password" required minlength="8" maxlength="128" v-model="password">
  <input class="field" type="password" placeholder="再次输入新密码" autocomplete="new-password" required minlength="8" maxlength="128" v-model="confirm">
  <button class="btn primary" :disabled="busy">确认修改</button>
 </form>
 <form v-if="bindEdit&&!identity.email" class="bind" @submit.prevent="bindEmail">
  <div class="bind-row"><input class="field" type="email" placeholder="要绑定的邮箱" autocomplete="email" required maxlength="254" v-model="bindMail">
  <button type="button" class="btn" :disabled="busy||sending||bindCooldown>0" @click="sendBindCode">{{sending?'发送中…':bindCooldown>0?`${bindCooldown} 秒后重发`:'发送验证码'}}</button></div>
  <input class="field" placeholder="邮箱验证码" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autocomplete="one-time-code" required v-model="bindCode">
  <small>验证码 5 分钟内有效。绑定成功后请使用该邮箱登录；在陌生 IP 登录时需通过邮箱验证。</small>
  <button class="btn primary" :disabled="busy||sending">确认绑定</button>
 </form>
 <p class="danger" role="alert" v-if="error">{{error}}</p><p v-if="notice" role="status">{{notice}}</p>
 <div v-for="e in info?.events.slice(0,6)" :key="e.id" class="record"><strong>{{e.action}}</strong><span>{{e.ip}}</span><span v-if="e.email" class="mail-tag">{{e.email}}</span><time>{{new Date(e.at).toLocaleString('zh-CN')}}</time></div>
</section>
</template>
<style scoped>
.security{padding:24px;overflow-wrap:anywhere}.security h3,.buttons,.record{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.buttons,form,.security p{margin:17px 0}form{display:grid;gap:12px;max-width:440px}.record{font-size:13px;padding:14px 0;border-top:1px solid #ffffff12;color:var(--muted)}.record strong{color:#e3e7ff;font-weight:500}.record time{margin-left:auto}.mail{display:flex;align-items:center;gap:7px;flex-wrap:wrap;color:var(--muted)}.mail strong{color:#e3e7ff;font-weight:500}.mail small{color:var(--muted);font-size:12px}.bind-row{display:flex;gap:8px;align-items:center}.bind-row .field{flex:1;min-width:0}.bind-row .btn{width:auto;flex:none;white-space:nowrap}.bind small{color:var(--muted);line-height:1.7;font-size:12px}.mail-tag{font-size:12px;color:#b9c2ff}
</style>
