<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {Monitor,Plus,Send,FilePenLine,Trash2,History,Search,Undo2,ExternalLink,ScrollText} from 'lucide-vue-next'
import AdminDialog from './AdminDialog.vue'
import OrbitSelect from '../OrbitSelect.vue'
import Pager from './Pager.vue'
import {formatDate,errorText,matches,type Client} from './api'
import {newer,type Release} from '../desktop'
type Row=Omit<Release,'publishedAt'>&{status:'draft'|'published'|'withdrawn',updatedAt:string,publishedAt:string|null}
type Device={userId:number,username:string,version:string,lastSeen:string}
type State={latest:string|null,releases:Row[],clients:Device[]}
const props=defineProps<{request:Client,source:unknown}>()
const emit=defineEmits<{toast:[message:string]}>()
const data=ref<State>({latest:null,releases:[],clients:[]})
const group=ref('release'),query=ref(''),filter=ref(''),page=ref(1),busy=ref(false),error=ref('')
const statuses={draft:'草稿',published:'已发布',withdrawn:'已撤回'}
const actions={save:'编辑版本',publish:'发布并推送',withdraw:'撤回版本',remove:'删除草稿',read:'更新日志'}
const mode=ref<keyof typeof actions>(),selected=ref<Row>()
const draft=ref({version:'',title:'',url:'',notes:''})
const rows=computed(()=>data.value.releases.filter(r=>(!filter.value||filter.value===r.status)&&matches(query.value,r.title,r.version,r.notes)))
const devices=computed(()=>data.value.clients.filter(c=>matches(query.value,c.username,c.version,String(c.userId))))
const needs=(c:Device)=>!!data.value.latest&&newer(data.value.latest,c.version)
const groups=[['release','版本推送',Send],['log','更新日志',ScrollText],['clients','客户端记录',Monitor]] as const
const history=computed(()=>data.value.releases.filter(r=>r.publishedAt&&matches(query.value,r.title,r.version,r.notes)).sort((a,b)=>b.publishedAt!.localeCompare(a.publishedAt!)))
const total=computed(()=>group.value==='clients'?devices.value.length:group.value==='log'?history.value.length:rows.value.length)
const title=computed(()=>mode.value==='save'&&!selected.value?'新建版本':mode.value?actions[mode.value]:'')
const chunks=<T,>(items:T[])=>items.slice((page.value-1)*10,page.value*10)
watch([filter,query],()=>page.value=1)
watch(group,()=>{filter.value=query.value='';page.value=1})
watch(total,n=>page.value=Math.min(page.value,Math.max(1,Math.ceil(n/10))))
watch(()=>props.source,async()=>{
 try{data.value=await props.request<State>('desktop');error.value=''}
 catch(e){error.value=errorText(e)}
},{immediate:true})
function open(action:keyof typeof actions,row?:Row){
 selected.value=row;mode.value=action;error.value=''
 draft.value={version:row?.version||'',title:row?.title||'',url:row?.url||'',notes:row?.notes||''}
}
async function commit(){
 if(!mode.value||busy.value)return
 const action=mode.value
 busy.value=true;error.value=''
 try{
  data.value=await props.request<State>('desktop',{action,id:selected.value?.id,updatedAt:selected.value?.updatedAt,...(action==='save'?draft.value:{})})
  mode.value=undefined
  group.value='release';page.value=1;query.value=filter.value=''
  emit('toast',action==='save'?'已保存草稿':action==='publish'?'已发布并通知在线桌面端':action==='withdraw'?'已撤回更新':'已删除草稿')
 }catch(e){error.value=errorText(e)}finally{busy.value=false}
}
</script>
<template>
 <div class="xa-stats">
  <article class="xa-panel"><span>当前版本 · Windows x64</span><strong>{{data.latest?'v'+data.latest:'尚未发布'}}</strong></article>
  <article class="xa-panel"><span>使用过桌面端的账号</span><strong>{{data.clients.length}}</strong></article>
  <article class="xa-panel"><span>最近使用旧版本的账号</span><strong>{{data.clients.filter(needs).length}}</strong></article>
 </div>
 <div class="xa-panel xa-list">
  <div class="xa-between desk-tabs">
   <div class="xa-row"><button v-for="[key,name,icon] in groups" :key="key" class="xa-btn" :class="{'xa-primary':group===key}" @click="group=key"><component :is="icon"/>{{name}}</button></div>
   <button class="xa-btn" @click="open('save')"><Plus/>新建版本</button>
  </div>
  <div class="xa-between xa-tools">
   <div class="xa-input"><Search/><input type="search" v-model="query" :placeholder="group==='clients'?'搜索账号、编号或版本':'搜索版本、标题或日志'"/></div>
   <OrbitSelect v-if="group==='release'" label="发布状态" v-model="filter" :items="[{label:'全部版本',value:''},...Object.entries(statuses).map(([value,label])=>({label,value}))]"/>
   <small v-if="group==='clients'">同一账号只记录最近上报的版本</small>
  </div>
  <p class="xa-error" v-if="error&&!mode">{{error}}</p>
  <div class="xa-empty" v-if="!total"><Monitor/><h3>{{query||filter?'未找到匹配记录':group==='clients'?'暂无桌面端访问记录':group==='log'?'尚无发布记录':'还没有版本'}}</h3>
   <p v-if="group==='release'&&!query&&!filter">填写版本号、更新日志和安装包下载链接，保存草稿后即可推送。</p>
  </div>
  <section v-else-if="group==='log'" class="desk-history">
   <article v-for="r in chunks(history)" :key="r.id"><h3>v{{r.version}}　{{r.title}}</h3><small>{{formatDate(r.publishedAt!)}} · {{statuses[r.status]}}</small><p>{{r.notes}}</p></article>
  </section>
  <div v-else class="xa-scroll">
   <table v-if="group==='release'">
    <thead><tr><th>版本 / 标题</th><th>状态</th><th>修改时间</th><th>操作</th></tr></thead>
    <tbody><tr v-for="r in chunks(rows)" :key="r.id">
     <td><strong>v{{r.version}}</strong><small>{{r.title}}</small></td><td>{{statuses[r.status]}}{{r.version===data.latest?' · 最新':''}}</td><td>{{formatDate(r.updatedAt)}}</td>
     <td><div class="xa-row">
      <button class="xa-link" @click="open('read',r)"><History/>查看日志</button>
      <button v-if="r.status==='draft'" class="xa-btn" @click="open('save',r)"><FilePenLine/>编辑</button>
      <button v-if="r.status!=='published'" class="xa-btn" :disabled="!!data.latest&&!newer(r.version,data.latest)" @click="open('publish',r)"><Send/>发布并推送</button>
      <button v-else class="xa-btn" @click="open('withdraw',r)"><Undo2/>撤回</button>
      <button v-if="r.status==='draft'" class="xa-icon xa-danger" aria-label="删除草稿" @click="open('remove',r)"><Trash2/></button>
     </div></td>
    </tr></tbody>
   </table>
   <table v-else><thead><tr><th>账号</th><th>Windows 版本</th><th>状态</th><th>最后上报</th></tr></thead>
    <tbody><tr v-for="d in chunks(devices)" :key="d.userId"><td>{{d.username}} · #{{d.userId}}</td><td>v{{d.version}}</td><td>{{needs(d)?'可更新':data.latest===d.version?'已是最新版':'—'}}</td><td>{{formatDate(d.lastSeen)}}</td></tr></tbody>
   </table>
  </div>
  <Pager v-model="page" :total="total" :size="10"/>
 </div>
 <AdminDialog v-if="mode" :title="title" :error="error" :busy="busy" @close="mode=undefined;error=''">
  <form v-if="mode==='save'" class="xa-stack" id="desk-draft" @submit.prevent="commit">
   <label>版本号<input v-model.trim="draft.version" required maxlength="17" placeholder="例如 1.2.0"/></label>
   <label>更新标题<input v-model.trim="draft.title" required maxlength="80" placeholder="本次更新的主要内容"/></label>
   <label>安装包下载地址<input v-model.trim="draft.url" required type="url" maxlength="2048" placeholder="https://"/></label>
   <label>更新日志<textarea v-model.trim="draft.notes" required maxlength="8000" rows="7" placeholder="新增功能、改进与修复，每项一行"></textarea></label>
   <small class="xa-muted">仅支持公开可访问的 HTTPS 链接。保存草稿不会通知用户。</small>
  </form>
  <div v-else-if="selected" class="xa-stack">
   <b>v{{selected.version}} · {{selected.title}}</b>
   <p class="notes">{{selected.notes}}</p>
   <a class="xa-link" target="_blank" rel="noopener noreferrer" :href="selected.url"><ExternalLink/>{{selected.url}}</a>
   <p v-if="mode==='publish'">发布后，更新日志和下载链接将公开展示。旧版本桌面端会收到更新提醒。请确认下载链接可用。</p>
   <p v-if="mode==='withdraw'">撤回后将停止推送并移除公开下载入口，已安装的版本不受影响。</p>
   <p v-if="mode==='remove'" class="xa-danger">此草稿将被永久删除。</p>
  </div>
  <template #footer><button class="xa-btn" :disabled="busy" @click="mode=undefined;error=''">关闭</button>
   <button v-if="mode==='save'" class="xa-btn xa-primary" type="submit" form="desk-draft" :disabled="busy">保存草稿</button>
   <button v-else-if="mode!=='read'" class="xa-btn xa-primary" :disabled="busy" @click="commit">确认{{actions[mode]}}</button>
  </template>
 </AdminDialog>
</template>
<style scoped>
.desk-tabs{padding:18px 22px 0;flex-wrap:wrap;gap:10px}.desk-tabs .xa-row{flex-wrap:wrap}.desk-history{padding:0 25px}.desk-history article{border-bottom:1px solid var(--xa-line);padding:22px 0}.desk-history p,.notes{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.9;max-height:300px;overflow:auto}.desk-history small{display:block;color:var(--xa-muted);margin:8px 0}.xa-stack a{overflow-wrap:anywhere;white-space:normal;word-break:break-all}.xa-stack textarea{resize:vertical;min-height:124px;padding:12px;width:100%}
</style>
