<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,reactive,ref,watch,defineAsyncComponent} from 'vue'
import {ArrowLeft,LayoutDashboard,Waypoints,Feather,LibraryBig,Download,ChevronDown,CloudCheck,History,BookOpen,FolderArchive,FileText,NotebookPen,RotateCcw,Check,X,Plus,Sparkles,RefreshCw,CloudOff,LoaderCircle,ArrowRight} from 'lucide-vue-next'
import type { Book } from '../types'
import {saveBook,uid} from '../library'
import {storageKey} from '../session'
import type {Page,AiTask,Edition} from './schema'
import {prepare,applyResponse,remember,replace,download} from './book'
import {targetExists} from './coauthor'
import Overview from './Overview.vue'
import Companion from './Companion.vue'
import './atelier.css'
const Manuscript=defineAsyncComponent(()=>import('./Manuscript.vue'))
const Story=defineAsyncComponent(()=>import('./Story.vue'))
const Codex=defineAsyncComponent(()=>import('./Codex.vue'))
const story=ref<InstanceType<typeof Story>>(),codex=ref<InstanceType<typeof Codex>>()
const props=defineProps<{book:Book,initial:string}>()
const emit=defineEmits<{back:[],route:[page:Page],failure:[e:Error]}>()
const tabs=[
 ['overview','作品总览',LayoutDashboard],['story','情节编排',Waypoints],
 ['manuscript','章节正文',Feather],['codex','设定集',LibraryBig]
] as const
const notebook=reactive(prepare(props.book))
const page=computed<Page>(()=>tabs.find(t=>t[0]===props.initial)?.[0]||'overview')
const visited=reactive(new Set<Page>())
const chapterKey=storageKey('ws-chapter-'+notebook.id)
const previous=localStorage.getItem(chapterKey)
const chapterId=ref(notebook.chapters.find(c=>c.id===previous)?.id||notebook.chapters.at(-1)!.id)
const active=computed(()=>notebook.chapters.find(c=>c.id===chapterId.value)||notebook.chapters[0]!)
const companion=ref<InstanceType<typeof Companion>>(),panel=ref(''),message=ref(''),undoable=ref(false)
const busy=ref(false),drawing=ref(false),visible=ref(false),codexKey=ref('人物卡片'),storyKey=ref('卡片板')
const stored=ref<'ready'|'pending'|'failed'|'writing'>('ready')
let saveTimer=0,messageTimer=0,revision=0
let leaving=false
const versions=computed<Edition[]>(()=>notebook.studio.editions)
const inspect=ref<Edition>()
function notify(value:string,undo=false){
 clearTimeout(messageTimer)
 message.value=value;undoable.value=undo
 messageTimer=window.setTimeout(()=>message.value='',undo?6500:3600)
}
function save(){
 clearTimeout(saveTimer)
 if(!['pending','failed'].includes(stored.value))return
 const v=++revision
 const record:Book=JSON.parse(JSON.stringify(notebook))
 record.title=record.title.trim()||'未命名作品';record.notes['书名']=record.title
 record.updatedAt=Date.now()
 stored.value='writing'
 saveBook(record).then(()=>{
   if(v===revision)stored.value='ready'
 }).catch((err:Error)=>{
   if(v===revision){stored.value='failed';notify('未能保存，点击顶部的重试按钮。')}
   if(leaving)emit('failure',err)
 })
}
watch(notebook,()=>{
 ++revision
 stored.value='pending'
 clearTimeout(saveTimer)
 saveTimer=window.setTimeout(save,320)
},{flush:'sync'})
watch(chapterId,id=>localStorage.setItem(chapterKey,id))
watch(page,value=>{visited.add(value);panel.value='';message.value=''}, {immediate:true})
function back(){
 if((busy.value||drawing.value)&&panel.value!=='leave'){panel.value='leave';return}
 save()
 emit('back')
}
function go(p:Page,key?:string){
 if(key&&p==='codex'){codexKey.value=key;codex.value?.jump(key)}
 if(key&&p==='story'){storyKey.value=key;story.value?.jump(key)}
 panel.value=''
 emit('route',p)
}
function openChapter(id:string){
 if(notebook.chapters.some(c=>c.id===id))chapterId.value=id
 go('manuscript')
}
function addChapter(){
 const next={id:uid(),title:'第'+(notebook.chapters.length+1)+'章',content:''}
 notebook.chapters.push(next)
 openChapter(next.id)
}
function ask(task?:AiTask,send=false){
 if(!task){companion.value?.open();return}
 companion.value?.open({...task,chapterId:task.chapterId||active.value.id},send)
}
function apply(text:string,task:AiTask){
 try{
  const label=applyResponse(notebook,{...task,chapterId:task.chapterId||active.value.id},text)
  notify('已写入「'+label+'」',true)
 }catch(e){notify((e as Error).message)}
}
function rememberNow(){
 remember(notebook,{prompt:'',chapterId:active.value.id},active.value.title+' · 手动备份')
 notify('本章版本已保留')
}
function restore(v:Edition){
 const task={prompt:'',chapterId:v.chapterId,note:v.note}
 if(!targetExists(notebook,task))return notify('对应章节已移除，请先从回收站恢复。')
 remember(notebook,task,v.title.split(' · ')[0]+' · 恢复前')
 replace(notebook,task,v.content)
 inspect.value=undefined;panel.value=''
 notify('已恢复内容')
}
function exportFile(format:string){
 download(notebook,active.value.id,format);panel.value=''
}
function keys(event:KeyboardEvent){
 if(event.isComposing)return
 if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){
  event.preventDefault();save()
  if(stored.value==='ready')notify('所有更改均已保存')
 }
 if(event.key==='Escape'&&!event.defaultPrevented&&panel.value)panel.value=''
}
onMounted(()=>{
 window.addEventListener('xinggui-save',save)
 window.addEventListener('pagehide',save)
 window.addEventListener('keydown',keys)
})
onBeforeUnmount(()=>{
 leaving=true;save()
 clearTimeout(messageTimer);clearTimeout(saveTimer)
 window.removeEventListener('xinggui-save',save)
 window.removeEventListener('pagehide',save)
 window.removeEventListener('keydown',keys)
})
</script>
<template>
 <div class="atelier" @click="panel==='export'&&(panel='')">
  <header class="at-bar">
   <div class="at-brand"><button class="at-back" title="返回书架" @click="back"><ArrowLeft :size="20"/></button><i/><button class="at-name" @click="go('overview')"><img src="/logo.svg" alt="">AI 小说创作台</button></div>
   <nav aria-label="作品导航"><button v-for="[value,name,Icon] in tabs" :key="value" :aria-current="page===value?'page':undefined" @click="go(value)"><component :is="Icon" :size="17"/>{{name}}</button></nav>
   <div class="at-tools">
    <button v-if="stored==='failed'" class="at-save problem" title="未保存，重试" @click="save"><CloudOff :size="17"/>重试</button>
    <span v-else class="at-save"><CloudCheck v-if="stored==='ready'" :size="17"/><LoaderCircle v-else class="at-spin" :size="16"/>{{stored==='ready'?'已保存':'保存中'}}</span>
    <button class="at-square" aria-label="版本记录" title="版本记录" @click="inspect=undefined;panel='editions'"><History :size="19"/></button>
    <div class="at-export">
     <button class="at-btn secondary" title="导出" @click.stop="panel=panel==='export'?'':'export'"><Download :size="16"/><span>导出</span><ChevronDown :size="14"/></button>
     <div v-if="panel==='export'" class="at-popup">
      <button @click="exportFile('chapter')"><FileText/>当前章节 · TXT</button>
      <button @click="exportFile('all')"><BookOpen/>全部正文 · TXT</button>
      <button @click="exportFile('notes')"><NotebookPen/>创作资料 · TXT</button>
      <button @click="exportFile('backup')"><FolderArchive/>完整备份 · JSON</button>
     </div>
    </div>
   </div>
  </header>
  <main class="at-surface">
   <Overview v-if="page==='overview'" :book="notebook" :chapter="active" :busy="busy" @go="go" @chapter="openChapter" @new="addChapter" @ai="ask" @members="companion?.members()" @history="companion?.history()" @notify="notify"/>
   <Story ref="story" v-if="visited.has('story')" v-show="page==='story'" :book="notebook" :initial="storyKey" :chapter-id="active.id" @select="chapterId=$event" @chapter="openChapter" @ai="ask" @notify="notify"/>
   <Manuscript v-if="visited.has('manuscript')" v-show="page==='manuscript'" :book="notebook" :chapter-id="active.id" @select="chapterId=$event" @ai="task=>ask(task,true)" @notify="notify"/>
   <Codex ref="codex" v-if="visited.has('codex')" v-show="page==='codex'" :book="notebook" :initial="codexKey" @busy="drawing=$event" @ai="ask" @notify="notify"/>
   <button v-if="!visible&&page!=='overview'" class="at-ai-toggle" @click="ask()" title="打开 AI 共创"><Sparkles :size="19"/>AI 共创</button>
  </main>
  <Companion ref="companion" :book="notebook" :chapter-id="active.id" @visible="visible=$event" @busy="busy=$event" @apply="apply" @notify="notify"/>
  <div class="at-modal" v-if="panel==='editions'" @click.self="panel=''">
   <section class="at-sheet">
    <header><h2>版本记录</h2><button class="at-square" @click="panel=''"><X/></button></header>
    <template v-if="inspect">
     <p>{{inspect.title}} · {{new Date(inspect.at).toLocaleString()}}</p>
     <pre>{{inspect.content||'此版本内容为空'}}</pre>
     <footer><button class="at-btn secondary" @click="inspect=undefined">返回列表</button><button class="at-btn" @click="restore(inspect)">恢复此版本</button></footer>
    </template>
    <template v-else>
     <p>AI 写入前自动保留原文。你也可以为当前章手动存一份，最多保留 30 个版本。</p>
     <button class="at-btn secondary" @click="rememberNow"><Plus :size="16"/>保存当前章版本</button>
     <div v-if="versions.length" class="at-history">
      <button v-for="v of versions" :key="v.id" @click="inspect=v"><span>{{v.title}}<small>{{new Date(v.at).toLocaleString()}}</small></span><ArrowRight :size="16"/></button>
     </div>
    </template>
   </section>
  </div>
  <div v-if="panel==='leave'" class="at-modal" @click.self="panel=''"><section class="at-sheet"><h2>生成任务还未完成</h2><p>现在离开可能丢失结果，正在进行的调用仍可能计费。</p><footer><button class="at-btn secondary" @click="panel=''">继续等待</button><button class="at-btn" @click="back">确认离开</button></footer></section></div>
  <div v-if="message" class="at-message" role="status">{{message}}<button v-if="undoable&&versions[0]" @click="restore(versions[0])"><RotateCcw :size="15"/>撤回</button><button @click="message=''"><X :size="15"/></button></div>
 </div>
</template>
