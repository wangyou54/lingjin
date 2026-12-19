<script setup lang="ts">
import OrbitSelect from '../OrbitSelect.vue'
import {ref,computed,watch} from 'vue'
import {Search,ShieldCheck,UsersRound} from 'lucide-vue-next'
import AdminDialog from './AdminDialog.vue'
import Pager from './Pager.vue'
import {errorText,formatDate,matches,type Client,type RegisteredUser as User} from './api'
const props=defineProps<{users:User[],request:Client,logs:boolean}>()
const emit=defineEmits<{refresh:[],ledger:[id:number],toast:[text:string]}>()
type EventItem={id:number,userId:number|null,username:string|null,action:string,ip:string,at:string,detail:string}
const query=ref(''),filter=ref(''),page=ref(1),events=ref<EventItem[]>([])
const target=ref<User>(),action=ref(''),reason=ref(''),days=ref(30),busy=ref(false),error=ref('')
const labels:Record<string,string>={disable:'停用账户',enable:'恢复账户',membership:'调整会员',logout:'强制下线'}
const vip=(u:User)=>!!u.memberUntil&&Date.parse(u.memberUntil)>Date.now()
const rows=computed(()=>props.users.filter(u=>matches(query.value,u.name,u.username,String(u.id),u.loginIp||'',u.registerIp||'')&&
 (!filter.value||({disabled:!!u.disabled,enabled:!u.disabled,vip:vip(u),session:u.sessions>0} as Record<string,boolean>)[filter.value])).reverse())
const records=computed(()=>events.value.filter(e=>matches(query.value,e.username||'',e.ip,e.action,e.detail)))
const stats=computed(()=>[['注册用户',props.users.length],['有效会员',props.users.filter(vip).length],['已停用',props.users.filter(u=>u.disabled).length]])
watch([query,filter],()=>page.value=1)
watch(()=>props.logs,()=>{page.value=1;query.value=filter.value='';target.value=undefined})
let version=0
async function history(id?:number){
 const v=++version;error.value='';events.value=[]
 try{
  const data=await props.request<{events:EventItem[]}>('events'+(id?'?userId='+id:''))
  if(v===version)events.value=data.events
 }catch(e){if(v===version)error.value=errorText(e)}
}
watch(()=>[props.logs,props.users],()=>{if(props.logs)history()},{immediate:true})
function inspect(u:User){
 target.value=u;action.value=reason.value='';days.value=30;history(u.id)
}
async function manage(){
 if(!target.value||!reason.value.trim()||busy.value)return
 busy.value=true;error.value=''
 try{
  await props.request('users/manage',{userId:target.value.id,action:action.value,reason:reason.value,days:days.value})
  emit('toast',labels[action.value]+'成功');target.value=undefined;emit('refresh')
 }catch(e){error.value=errorText(e)}finally{busy.value=false}
}
const date=(v:string|null)=>v?formatDate(v):'—'
</script>
<template>
 <div v-if="!logs" class="xa-stats"><article v-for="[title,n] in stats" :key="title" class="xa-panel"><span>{{title}}</span><strong>{{n}}</strong></article></div>
 <div class="xa-panel xa-list">
  <div class="xa-tools xa-between">
   <div class="xa-input"><Search/><input v-model="query" type="search" :placeholder="logs?'搜索账号、IP 或操作':'搜索用户名、笔名、ID 或 IP'" aria-label="搜索"/></div>
   <OrbitSelect v-if="!logs" label="账户筛选" v-model="filter" :items="[{value:'',label:'全部用户'},{value:'enabled',label:'正常'},{value:'disabled',label:'已停用'},{value:'vip',label:'有效会员'},{value:'session',label:'有有效会话'}]"/>
   <span v-else class="xa-muted">最近 500 条记录</span>
  </div>
  <p v-if="error&&!target" class="xa-error">{{error}}</p>
  <div class="xa-empty" v-if="!(logs?records:rows).length"><UsersRound/><h3>{{query||filter?'未找到匹配记录':logs?'暂无安全记录':'暂无注册用户'}}</h3></div>
  <div class="xa-scroll" v-else>
   <table v-if="!logs">
    <thead><tr><th>账号 / 笔名</th><th>最近登录 IP / 时间</th><th>注册 IP / 时间</th><th>会员 / 积分</th><th>作品 / 会话</th><th>状态</th><th>操作</th></tr></thead>
    <tbody><tr v-for="u in rows.slice((page-1)*10,page*10)" :key="u.id">
     <td><strong>{{u.username}}</strong><small>#{{u.id}} · {{u.name}}</small></td>
     <td>{{u.loginIp||'—'}}<small>{{date(u.loginAt)}}</small></td>
     <td>{{u.registerIp||'—'}}<small>{{date(u.registeredAt)}}</small></td>
     <td>{{vip(u)?date(u.memberUntil).slice(0,10)+' 到期':'普通用户'}}<small>{{u.points.toLocaleString()}} 积分</small></td>
     <td>{{u.bookCount}} 部<small>{{u.sessions}} 个会话</small></td>
     <td :class="{'xa-danger':u.disabled}">{{u.disabled?'已停用':'正常'}}</td>
     <td><div class="xa-row"><button class="xa-btn" @click="inspect(u)">管理</button><button class="xa-link" @click="emit('ledger',u.id)">积分</button></div></td>
    </tr></tbody>
   </table>
   <table v-else><thead><tr><th>时间</th><th>账号</th><th>操作</th><th>来源 IP</th><th>说明</th></tr></thead>
    <tbody><tr v-for="e in records.slice((page-1)*10,page*10)" :key="e.id"><td>{{date(e.at)}}</td><td>{{e.username||'管理端'}}</td><td>{{e.action}}</td><td>{{e.ip}}</td><td>{{e.detail||'—'}}</td></tr></tbody>
   </table>
  </div>
  <Pager v-model="page" :total="logs?records.length:rows.length" :size="10"/>
 </div>
 <AdminDialog v-if="target" :title="'管理用户 · '+target.username" :busy="busy" :error="error" @close="target=undefined" wide>
  <div class="xa-stack">
   <p>用户 #{{target.id}}　{{target.points}} 积分　{{vip(target)?date(target.memberUntil)+' 到期':'普通用户'}}　{{target.sessions}} 个有效会话</p>
   <div class="xa-row actions"><button v-for="key in ['membership','logout',target.disabled?'enable':'disable']" :key="key" class="xa-btn" :class="{'xa-primary':action===key}" @click="action=key;reason=''" :disabled="busy">{{labels[key]}}</button></div>
   <template v-if="action">
    <label v-if="action==='membership'">调整天数，填写负数可缩短有效期<input v-model.number="days" type="number" min="-3650" max="3650"/></label>
    <p v-if="action==='disable'||action==='logout'" class="xa-muted">该账号的所有设备将立即退出，未保存的改动可能丢失。</p>
    <label>操作原因<input v-model="reason" maxlength="150" placeholder="填写原因以便后续核查"/></label>
   </template>
   <h3><ShieldCheck :size="16"/> 账户记录</h3>
   <div class="xa-scroll logs"><table><thead><tr><th>时间</th><th>操作</th><th>来源 IP</th><th>说明</th></tr></thead>
    <tbody><tr v-for="e in events" :key="e.id"><td>{{date(e.at)}}</td><td>{{e.action}}</td><td>{{e.ip}}</td><td>{{e.detail||'—'}}</td></tr></tbody></table></div>
  </div>
  <template #footer><button class="xa-btn" :disabled="busy" @click="target=undefined">关闭</button><button v-if="action" class="xa-btn xa-primary" :disabled="busy||!reason.trim()||action==='membership'&&!days" @click="manage">确认{{labels[action]}}</button></template>
 </AdminDialog>
</template>
<style scoped>
.logs{max-height:240px;overflow:auto}.actions{flex-wrap:wrap}td{white-space:nowrap}.xa-stack label{display:grid;gap:8px}.xa-stack h3{margin:12px 0 0}
</style>
