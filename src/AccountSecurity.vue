<script setup lang="ts">
import {ref,onMounted} from 'vue'
import {ShieldCheck,RefreshCw} from 'lucide-vue-next'
import {request} from './api'
import {identity} from './session'
type Security={ip:string,events:{id:number,ip:string,action:string,at:string}[]}
const info=ref<Security>(),current=ref(''),password=ref(''),confirm=ref('')
const error=ref(''),notice=ref(''),busy=ref(false),edit=ref(false)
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
onMounted(()=>run())
</script>
<template>
<section class="panel security">
 <div class="row"><h3><ShieldCheck :size="18"/>账号安全</h3><button class="link" :disabled="busy" @click="run()"><RefreshCw :size="15"/>刷新记录</button></div>
 <p>{{identity.username}}　·　当前 IP　{{info?.ip||'—'}}</p>
 <div class="buttons"><button class="btn" @click="edit=!edit;current=password=confirm='';error=notice=''" :disabled="busy">{{edit?'取消修改':'修改密码'}}</button>
 <button class="btn" :disabled="busy" @click="run('revoke')">退出其他设备</button></div>
 <form v-if="edit" @submit.prevent="run('password')">
  <input class="field" type="password" placeholder="当前密码" autocomplete="current-password" required maxlength="128" v-model="current">
  <input class="field" type="password" placeholder="新密码（8 至 128 位）" autocomplete="new-password" required minlength="8" maxlength="128" v-model="password">
  <input class="field" type="password" placeholder="再次输入新密码" autocomplete="new-password" required minlength="8" maxlength="128" v-model="confirm">
  <button class="btn primary" :disabled="busy">确认修改</button>
 </form>
 <p class="danger" role="alert" v-if="error">{{error}}</p><p v-if="notice" role="status">{{notice}}</p>
 <div v-for="e in info?.events.slice(0,6)" :key="e.id" class="record"><strong>{{e.action}}</strong><span>{{e.ip}}</span><time>{{new Date(e.at).toLocaleString('zh-CN')}}</time></div>
</section>
</template>
<style scoped>
.security{padding:24px;overflow-wrap:anywhere}.security h3,.buttons,.record{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.buttons,form,.security p{margin:17px 0}form{display:grid;gap:12px;max-width:440px}.record{font-size:13px;padding:14px 0;border-top:1px solid #ffffff12;color:var(--muted)}.record strong{color:#e3e7ff;font-weight:500}.record time{margin-left:auto}
</style>
