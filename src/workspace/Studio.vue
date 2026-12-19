<script setup lang="ts">
import {computed,nextTick,onMounted,onBeforeUnmount,reactive,ref,watch} from 'vue'
import {Orbit,ArrowLeft,ChevronLeft,Palette,BookOpen,Plus,Download,History,Maximize2,Minimize2,Search,Send,Sparkles,Network,Layers,ListTree,NotebookPen,ScanText,Brain,Grid2X2,X,CloudCheck,FileText,Undo2,Archive,Waypoints,Check,ChevronRight} from 'lucide-vue-next'
import {askAI,models,prefs,selected} from '../api'
import {storageKey} from '../session'
import {lengthOf,saveBook,uid} from '../library'
import type {Book} from '../types'
import OrbitSelect from '../OrbitSelect.vue'
import MenuButton from '../MenuButton.vue'
import Graph from './Graph.vue'
import {openProject,exportBook,context,sources,type Project,type Version} from './project'
import '../menus.css'
import './desk.css'
import Solar from './Solar.vue'


const props=defineProps<{book:Book,initial:string}>()
const emit=defineEmits<{back:[],failure:[e:Error]}>()
const book=reactive(openProject(props.book))
const studio:Project=book.studio
const key=storageKey('ws-chapter-'+book.id)
const id=ref(localStorage.getItem(key)||'')
const current=computed(()=>book.chapters.find(c=>c.id===id.value)||book.chapters.at(-1)!)
const index=computed(()=>book.chapters.indexOf(current.value))
const outline=computed(()=>'章纲@'+current.value.id)
const prior=computed(()=>book.chapters[index.value-1])
const following=computed(()=>book.chapters[index.value+1])
const recap=ref(false),graphOpen=ref(true)
function parallax(event:PointerEvent){
 if(event.pointerType!=='mouse'||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return
 const banner=event.currentTarget as HTMLElement
 const rect=banner.getBoundingClientRect()
 banner.style.setProperty('--drift',((event.clientX-rect.left)/rect.width-.5)*12+'px')
 banner.style.setProperty('--rise',((event.clientY-rect.top)/rect.height-.5)*8+'px')
}
function centerSky(event:PointerEvent){
 const banner=event.currentTarget as HTMLElement
 banner.style.removeProperty('--drift')
 banner.style.removeProperty('--rise')
}
const paperKey=storageKey('studio-paper')
const themes=['月白','星夜','松墨','暖纸']
const theme=ref(localStorage.getItem(paperKey)||themes[0])
watch(theme,value=>localStorage.setItem(paperKey,value))
const summary=computed(()=>'逐章记录@'+current.value.id)
const sizes=new WeakMap<object,ReturnType<typeof measure>>()
function measure(c:Book['chapters'][number]){return computed(()=>lengthOf(c.content))}
function length(c:Book['chapters'][number]){
 if(!sizes.has(c))sizes.set(c,measure(c))
 return sizes.get(c)!.value
}
const total=computed(()=>book.chapters.reduce((n,c)=>n+length(c),0))
const count=computed(()=>lengthOf(current.value.content))
const defaultGoal=computed(()=>Number(book.generation?.per)||parseInt(book.notes.每章字数||'')||3000)
const goal=computed(()=>studio.goals[current.value.id]||defaultGoal.value)
const goalInput=ref(0)
const filter=ref('全部')
const stale=computed(()=>new Set(studio.stale))
const finalized=computed(()=>book.chapters.filter(c=>studio.status[c.id]==='定稿').length)
const rows=computed(()=>book.chapters.map((c,i)=>{
 const size=length(c), target=studio.goals[c.id]||defaultGoal.value
 const state=studio.status[c.id]||'草稿'
 const tasks:string[]=[]
 if(!book.notes['章纲@'+c.id]?.trim())tasks.push('缺章纲')
 if(size<target&&state!=='定稿')tasks.push('待补写')
 if(state==='待审')tasks.push('待审校')
 if(size&&!book.notes['逐章记录@'+c.id]?.trim())tasks.push('缺记忆')
 if(stale.value.has(c.id))tasks.push('待核记忆')
 if(state==='定稿')tasks.push('已定稿')
 return {c,i,size,target,state,tasks}
}))
const filters=computed(()=>['全部','缺章纲','待补写','待审校','缺记忆','待核记忆','已定稿'].map(name=>({
 name,count:name==='全部'?rows.value.length:rows.value.filter(r=>r.tasks.includes(name)).length
})))
const visibleRows=computed(()=>rows.value.filter(r=>filter.value==='全部'||r.tasks.includes(filter.value)))
function jump(cid:string,task:string){
 dialog.value?.close()
 choose(cid)
 if(task.includes('记忆'))showInspector('记忆')
 else if(task==='缺章纲')showInspector('章纲')
 else if(task==='待审校')showInspector('审校')
 else nextTick(()=>edit.value?.focus())
}
function confirmMemory(){
 studio.stale=studio.stale.filter(cid=>cid!==current.value.id)
}
watch([()=>current.value.id,()=>current.value.content],([cid,text],[oldId,oldText])=>{
 if(cid!==oldId||text===oldText)return
 if(book.notes['逐章记录@'+cid]?.trim()&&!studio.stale.includes(cid))studio.stale.push(cid)
},{flush:'sync'})
const query=ref(''), side=ref(''), quiet=ref(false),size=ref(18)
const chapters=computed(()=>book.chapters.filter(c=>!query.value||c.title.includes(query.value)||c.content.includes(query.value)))
const status=computed(()=>studio.status[current.value.id]||'草稿')
const material=computed(()=>sources(book,current.value,studio))
function toggleSource(label:string){
 studio.omitted=studio.omitted.includes(label)?studio.omitted.filter(v=>v!==label):[...studio.omitted,label]
}
const keyword=ref('')
const previous=computed(()=>book.chapters.slice(0,index.value).reverse().filter(c=>
 !keyword.value||c.title.includes(keyword.value)||book.notes['逐章记录@'+c.id]?.includes(keyword.value)))
function pin(cid:string){
 const i=studio.pins.indexOf(cid)
 if(i>=0)studio.pins.splice(i,1)
 else if(studio.pins.length<5)studio.pins.push(cid)
}
const find=ref(''),replacement=ref(''),cursor=ref(0)
const matches=computed(()=>{
 const positions:number[]=[]
 if(find.value){
  const text=current.value.content
  for(let i=text.indexOf(find.value);i>=0;i=text.indexOf(find.value,i+find.value.length))positions.push(i)
 }
 return positions
})
watch(find,()=>cursor.value=0)
function search(){
 find.value=selection.value?current.value.content.slice(selection.value.start,selection.value.end):''
 replacement.value='';cursor.value=0
 open('查找替换')
 nextTick(()=>dialog.value?.querySelector('input')?.focus())
}
function replaceText(all:boolean){
 const start=matches.value[cursor.value]
 if(start===undefined||replacement.value===find.value)return
 remember('替换前 · '+current.value.title)
 const text=current.value.content
 current.value.content=all?text.split(find.value).join(replacement.value):
  text.slice(0,start)+replacement.value+text.slice(start+find.value.length)
 selection.value=undefined
 cursor.value=0
}
const inspector=ref('AI 助手'), info=ref(''), saved=ref('已保存'),busy=ref(false)
const edit=ref<HTMLTextAreaElement>(),dialog=ref<HTMLDialogElement>(),popup=ref('')
let rev=0,timer=0,disposed=false,pending=Promise.resolve(true)
function store(){
 clearTimeout(timer)
 if(saved.value==='已保存'||saved.value==='保存中')return pending
 const n=rev
 const snapshot=JSON.parse(JSON.stringify(book))
 snapshot.updatedAt=Date.now()
 saved.value='保存中'
 pending=saveBook(snapshot).then(()=>{
  if(n===rev)saved.value='已保存'
  return true
 },(e:Error)=>{
  if(n===rev){saved.value='保存失败 · 重试';info.value=e.message}
  if(disposed)emit('failure',e)
  return false
 })
 return pending
}
watch(book,()=>{
 rev++;saved.value='待保存'
 clearTimeout(timer);timer=window.setTimeout(store,550)
})
async function back(){
 if(busy.value){info.value='请等生成结束后再离开';return}
 await nextTick()
 if(await store()&&saved.value==='已保存')emit('back')
}
function hotkey(e:KeyboardEvent){
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();store()}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'&&e.target===edit.value){e.preventDefault();search()}
 if(e.key==='Escape'&&!dialog.value?.open){side.value='';quiet.value=false;selection.value=undefined}
}
function flush(){if(saved.value==='待保存')store()}
onMounted(()=>{
 if(props.initial==='codex')open('人物图谱')
 window.addEventListener('keydown',hotkey);window.addEventListener('xinggui-save',flush)
 window.addEventListener('pagehide',flush)
})
onBeforeUnmount(()=>{
 disposed=true;flush()
 window.removeEventListener('keydown',hotkey);window.removeEventListener('xinggui-save',flush);window.removeEventListener('pagehide',flush)
})
function open(name:string){
 if(name==='连载进度'){side.value='';filter.value='全部'}
 if(name==='本章字数目标')goalInput.value=goal.value
 popup.value=name
 dialog.value?.showModal()
}
function choose(cid:string){
 recap.value=false
 id.value=cid;localStorage.setItem(key,cid)
 side.value='';selection.value=undefined
 if(edit.value)edit.value.scrollTop=0
}
function add(){
 const cid=uid()
 book.chapters.push({id:cid,title:'第'+(book.chapters.length+1)+'章',content:''})
 query.value='';choose(cid);nextTick(()=>edit.value?.focus())
}
function move(delta:number){
 const i=index.value
 if(i+delta<0||i+delta>=book.chapters.length)return
 id.value=current.value.id
 book.chapters.splice(i+delta,0,...book.chapters.splice(i,1))
}
function archive(){
 if(book.chapters.length<2)return
 studio.pins=studio.pins.filter(cid=>cid!==current.value.id)
 studio.archived.unshift(...book.chapters.splice(index.value,1))
 choose(book.chapters.at(-1)!.id)
}
function remember(title:string){
 studio.editions.unshift({id:uid(),at:Date.now(),chapterId:current.value.id,title,content:current.value.content})
 studio.editions.splice(50)
}
const version=ref<Version>()
function restore(){
 const v=version.value
 if(!v)return
 if(v.note){
  studio.editions.unshift({id:uid(),at:Date.now(),note:v.note,title:'恢复前 · '+v.note,content:book.notes[v.note]||''})
  if(v.note.startsWith('逐章记录@')){
   const cid=v.note.slice('逐章记录@'.length)
   studio.stale=studio.stale.filter(id=>id!==cid)
   if(v.content.trim())studio.stale.push(cid)
  }
  book.notes[v.note]=v.content;info.value='已恢复 · '+v.note
 }else{
  if(!book.chapters.some(c=>c.id===v.chapterId)){info.value='请先从归档恢复章节';dialog.value?.close();return}
  choose(v.chapterId!);remember('恢复前 · '+current.value.title);current.value.content=v.content
 }
 dialog.value?.close()
}
const thread=ref('')
const threads=computed(()=>(book.notes.伏笔||'').split('\n').filter(s=>s.trim()))
function toggle(i:number){
 book.notes.伏笔=threads.value.map((s,j)=>i!==j?s:s.startsWith('[已回收] ')?s.slice(6):'[已回收] '+s).join('\n')
}
const selection=ref<{start:number,end:number}>()
function select(){
 const e=edit.value!
 selection.value=e.selectionEnd>e.selectionStart?{start:e.selectionStart,end:e.selectionEnd}:undefined
}
const composer=ref<HTMLTextAreaElement>()
const input=ref(''),role=ref(studio.agents[0]!.id)
const messages=computed(()=>studio.rooms[role.value]||[])
const chats=computed(()=>models.value.filter(m=>m.kind==='chat').map(m=>({value:m.id,label:m.name,hint:m.channel})))
const log=ref<HTMLDivElement>()
type Draft={manuscript?:string,at:string,source:string,text:string,start:number,end:number,target:string,label:string}
const candidates=ref<Draft[]>([])
const draft=ref<Draft>()
const review=ref('')
function propose(option:Draft){
 candidates.value.push(option)
 draft.value=candidates.value.at(-1)
}
function resetDraft(){
 candidates.value=[];draft.value=undefined;review.value=''
}
const phase=ref(''),stop=ref(false)
async function pipeline(){
 if(busy.value)return
 dialog.value?.close()
 const chapter=current.value,source=chapter.content
 const facts=context(book,chapter,studio)
 const room=role.value
 studio.rooms[room]??=[]
 const history=studio.rooms[room]
 busy.value=true;stop.value=false;resetDraft()
 showInspector('AI 助手')
 const steps=[
  ['草拟','结合章纲续写一段完整正文，只返回新增文字，不重复原文。'],
  ['审校','核对新增内容的时间、设定、人物动机与前文衔接，指出需修改的细节。'],
  ['修订','依据审校意见精修草拟正文，仅返回新增正文的最终稿。']
 ]
 let notes=''
 try{
  for(const [label,job] of steps){
   phase.value=label
   const text=await askAI([facts,notes,job].join('\n'))
   if(disposed)return
   history.push({id:uid(),kind:'reply',chapterId:chapter.id,speaker:chapter.title+' · '+label,content:text})
   notes+='\n'+label+'：'+text
   if(label==='审校')review.value=text
   else propose({at:chapter.id,source,text,start:source.length,end:source.length,target:'',label})
   await nextTick()
   if(log.value)log.value.scrollTop=log.value.scrollHeight
   if(stop.value||chapter.content!==source||chapter!==current.value)break
  }
 }catch(e){info.value=(e as Error).message}
 finally{busy.value=false;phase.value=''}
}
const roleName=ref(''),instruction=ref('')
function addAgent(){
 if(!roleName.value.trim()||!instruction.value.trim())return
 const aid=uid()
 studio.agents.push({color:'#87cfff',id:aid,name:roleName.value,role:instruction.value})
 role.value=aid;roleName.value=instruction.value='';dialog.value?.close()
}
function showInspector(tab:string){
 inspector.value=tab;side.value='right';quiet.value=false
}
async function run(action:string,target='',range=false){
 if(!action.trim()||busy.value)return
 const c=current.value,source=target?(book.notes[target]||''):c.content
 const manuscript=target===summary.value?c.content:undefined
 const sel=range?selection.value:undefined
 const start=manuscript!==undefined?0:sel&&!target?(action==='续写'?sel.end:sel.start):source.length
 const end=target?source.length:sel?.end??start
 const room=role.value
 const agents=room==='group'?studio.agents:studio.agents.filter(a=>a.id===room)
 studio.rooms[room]??=[]
 const history=studio.rooms[room]
 const material=context(book,c,studio)
 const excerpt=sel?c.content.slice(sel.start,sel.end):''
 busy.value=true;showInspector('AI 助手');info.value='';input.value='';resetDraft()
 history.push({id:uid(),kind:'ask',chapterId:c.id,speaker:'我',content:action})
 try{
  for(const agent of agents){
   const prompt=[material,'近期讨论',...history.filter(m=>manuscript===undefined&&m.chapterId===c.id).slice(-5).map(m=>m.speaker+'：'+m.content.slice(-1200)),
    manuscript!==undefined?'依据当前提供的正文重新提炼记忆，不参考旧摘要。':target?'写入目标：'+target+'。已有内容：'+source.slice(-1500):'',excerpt?'仅处理选段：'+excerpt:'',
    '本次要求：'+action+'。只返回可用内容，不加开场白。'].join('\n')
   const text=await askAI(prompt,agent.role)
   if(disposed)return
   history.push({id:uid(),kind:'reply',chapterId:c.id,speaker:agent.name,content:text})
   propose({manuscript,at:c.id,source,text,start,end,target,label:agent.name})
   await nextTick()
   if(log.value)log.value.scrollTop=log.value.scrollHeight
  }
 }catch(e){info.value=(e as Error).message;input.value=action}
 finally{busy.value=false}
}
function apply(){
 const d=draft.value!
 const src=d.target?(book.notes[d.target]||''):current.value.content
 if(current.value.id!==d.at||src!==d.source||(d.manuscript!==undefined&&d.manuscript!==current.value.content)){info.value='原文已变动，请回到原章节核对后重新生成。';dialog.value?.close();return}
 const result=src.slice(0,d.start)+(d.start===d.end&&d.start?'\n':'')+d.text+src.slice(d.end)
 if(d.manuscript!==undefined){
  studio.editions.unshift({id:uid(),at:Date.now(),note:d.target,title:'更新记忆前 · '+current.value.title,content:src})
  studio.editions.splice(50)
  book.notes[d.target]=result
  confirmMemory()
 }
 else if(d.target)book.notes[d.target]=result
 else{remember('AI 写入前 · '+current.value.title);current.value.content=result}
 resetDraft();selection.value=undefined;side.value='';dialog.value?.close()
}
function locate(start:number,end:number){
 side.value=''
 const field=edit.value!
 field.focus()
 field.setSelectionRange(start,end)
 const lines=field.value.slice(0,start).split('\n').length
 const total=field.value.split('\n').length
 field.scrollTop=Math.max(0,(lines-1)/total*field.scrollHeight-field.clientHeight/3)
 select()
}
const checks=computed(()=>{
 const issues:{start:number,end:number,text:string,reason:string}[]=[]
 const seen=new Set<string>()
 for(const match of current.value.content.matchAll(/[^\n]+/g)){
  const text=match[0].trim()
  if(!text)continue
  const reason=seen.has(text)?'重复段落':/([，。；])\1/.test(text)?'连续标点':/TODO|待补/.test(text)?'待补标记':''
  if(reason)issues.push({text,reason,start:match.index!,end:match.index!+match[0].length})
  seen.add(text)
 }
 return issues
})
</script>
<template>
<div class="pilot" :data-theme="theme" :class="{quiet,leftOpen:side==='left',rightOpen:side==='right'}">
 <div class="space" @pointermove="parallax" @pointerleave="centerSky"><Solar/></div>
 <header>
  <button title="返回书架" aria-label="返回书架" @click="back"><ArrowLeft/></button>
  <span class="seal"><Orbit/></span>
  <strong>{{book.title}}</strong>
  <button class="summary" @click="open('连载进度')">{{total.toLocaleString()}} 字 · {{book.chapters.length}} 章</button>
  <button title="查找替换" aria-label="查找替换" @click="search"><Search/></button>
  <button title="纸张样式" aria-label="纸张样式" @click="open('纸张样式')"><Palette/></button>
  <button class="sync" @click="store"><CloudCheck/>{{saved}}</button>
  <button title="版本记录" aria-label="版本记录" @click="version=undefined;open('版本记录')"><History/></button>
  <MenuButton title="导出" label="导出"><template #trigger><Download/></template>
   <button v-for="v in ['全部正文','本章正文','创作资料','完整备份']" :key="v" @click="exportBook(book,current,v)">{{v}} · {{v==='完整备份'?'JSON':'TXT'}}</button>
  </MenuButton>
  <button :title="quiet?'退出专注':'专注写作'" @click="quiet=!quiet;side=''"><Minimize2 v-if="quiet"/><Maximize2 v-else/></button>
 </header>
 <button v-if="side" class="veil" aria-label="关闭面板" @click="side=''"></button>
 <aside v-if="side==='left'" class="catalog">
  <div class="line"><strong><BookOpen/>章节目录</strong><button aria-label="关闭目录" @click="side=''"><X/></button></div>
  <button class="serial" aria-label="连载进度" @click="open('连载进度')">
   <div aria-hidden="true" class="orbit-meter" :style="{'--done':360*finalized/book.chapters.length+'deg'}"><Orbit/></div>
   <span>连载进度<ChevronRight/></span>
   <strong>{{finalized}} <small>/ {{book.chapters.length}} 章定稿</small></strong>

  </button>
  <label class="finder"><Search/><input v-model.trim="query" placeholder="搜索章节与正文"></label>
  <div class="tree">
   <button v-for="c in chapters" :key="c.id" :class="{on:c===current}" @click="choose(c.id)">
    <FileText :class="studio.status[c.id]" :aria-label="studio.status[c.id]||'草稿'"/><span>{{c.title}}</span><small>{{length(c)}}</small>
   </button>
   <p v-if="!chapters.length">没有匹配章节</p>
  </div>
  <button @click="open('章节管理')"><Archive/>排序与归档 <small>{{studio.archived.length}}</small></button>
  <button class="create" @click="add"><Plus/>新建章节</button>
 </aside>
 <main>
   <div class="leaf">
    <div class="turn">
     <button aria-label="上一章" :disabled="!prior" @click="prior&&choose(prior.id)"><ChevronLeft/></button>
     <button @click="side='left'">{{index+1}} / {{book.chapters.length}}</button>
     <button aria-label="下一章" :disabled="!following" @click="following&&choose(following.id)"><ChevronRight/></button>
    </div>
    <button class="status" @click="open('章节状态')">{{status}}</button>
   </div>
   <div class="titleline">
    <div class="ornament"><i/>✦<i/></div>
    <input v-model="current.title" aria-label="章节标题" placeholder="章节标题" maxlength="180">
   </div>
   <section v-if="prior" class="bridge">
    <button :aria-expanded="recap" @click="recap=!recap"><BookOpen/>上章回顾<span>{{prior.title}}</span><ChevronRight/></button>
    <div v-if="recap"><small>{{stale.has(prior.id)?'上章记忆待核对':book.notes['逐章记录@'+prior.id]||'上章末尾'}}</small><p>{{prior.content.slice(-600)}}</p></div>
   </section>
   <section class="paper">
    <textarea ref="edit" :key="current.id" v-model="current.content" :style="{fontSize:size+'px'}" aria-label="章节正文" data-testid="manuscript-text" placeholder="写下这一章的第一句话…" @select="select" @mouseup="select" @keyup="select" @input="selection=undefined"></textarea>
    <div v-if="selection" role="toolbar" aria-label="选段工具" class="toolsbar" @mousedown.prevent>
     <button v-for="a in ['去痕','纠错','审稿','续写','扩写','润色','缩写']" :key="a" @click="run(a,a==='审稿'?'备忘录':'',true)">{{a}}</button>
    </div>
   </section>
   <footer>
    <button class="quota" aria-label="本章字数目标" @click="open('本章字数目标')">{{count.toLocaleString()}} / {{goal}} 字</button>
    <progress :max="goal" :value="count"></progress>
    <button :disabled="busy" @click="open('自动推演')"><Waypoints/>自动推演</button>
    <button class="write" :disabled="busy" @click="run('承接上文续写正文，不重复原文')"><Sparkles/>AI 续写</button>
   </footer>
 </main>
 <nav v-if="!quiet&&!side" class="dock" aria-label="创作工具">
  <button aria-label="显示目录" @click="side=side==='left'?'':'left'"><ListTree/>目录</button>
  <button @click="showInspector('章纲')"><NotebookPen/>章纲</button>
  <button class="assistant" aria-label="打开助手" @click="showInspector('AI 助手')"><Sparkles/>{{busy?'生成中':draft?'查看候选':'AI 助手'}}</button>
  <button @click="showInspector('审校')"><ScanText/>审校</button>
  <button @click="showInspector('记忆')"><Brain/>记忆</button>
  <button @click="open('创作工具')"><Grid2X2/>工具</button>
 </nav>
 <aside v-if="side==='right'" class="inspector">
  <nav><button v-for="s in ['AI 助手','章纲','审校','记忆']" :class="{on:inspector===s}" :key="s" @click="inspector=s">{{s}}</button><button class="compact" aria-label="关闭助手" @click="side=''"><X/></button></nav>
  <template v-if="inspector==='AI 助手'">
   <div class="line">
    <OrbitSelect v-model="role" label="助手" :disabled="busy" :items="[...studio.agents.map(a=>({value:a.id,label:a.name})),{value:'group',label:'群聊 · 全部助手'}]"/>
    <button :disabled="busy" title="创建助手" @click="open('创建助手')"><Plus/></button>
   </div>
   <div ref="log" class="chatlog">
    <div v-if="!messages.length" class="welcome">
     <span><Sparkles/></span><b>从这一章开始</b>
     <p>结合前 {{studio.depth}} 章、固定记忆与人物关系</p>
     <button v-for="hint in ['构思三个自然的转折','检查人物动机是否合理','设计章末的悬念']" :key="hint" @click="input=hint;composer?.focus()">{{hint}}<ChevronRight/></button>
    </div>
    <article :class="{mine:m.kind==='ask'}" v-for="(m,i) in messages" :key="i"><b>{{m.speaker}}</b><p>{{m.content}}</p></article>
    <p v-if="busy">正在{{phase||'生成'}}…</p>
    <button v-if="phase" @click="stop=true" :disabled="stop">本步后停止</button>
   </div>
   <button v-if="draft" class="preview" @click="open('预览写入')">预览写入<ChevronRight/></button>
   <form class="composer" @submit.prevent="run(input)">
    <textarea ref="composer" v-model="input" aria-label="对话内容" placeholder="向助手提问，Ctrl + Enter 发送" @keydown.ctrl.enter.prevent="run(input)"></textarea>
    <div class="line">
     <OrbitSelect v-if="chats.length" v-model="prefs.chat" :disabled="busy" label="写作模型" :items="chats" :placeholder="selected()?.name"/>
     <small v-else>暂未配置写作模型</small>
     <button class="accent" :disabled="!input.trim()||busy" title="发送"><Send/></button>
    </div>
   </form>
  </template>
  <section v-else class="notes">
   <template v-if="inspector==='审校'">
    <b>文本检查 · {{checks.length}} 处</b>
    <p v-if="!checks.length">未发现重复段落、连续标点或待补标记。</p>
    <button class="issue" v-for="c in checks" :key="c.start" @click="locate(c.start,c.end)"><b>{{c.reason}}</b>{{c.text.slice(0,80)}}</button>
    <button @click="run('根据前文记忆，核对本章人物所知信息、地点、时间线与未回收的伏笔，逐项引用依据，不确定的地方标注待确认。','备忘录')">跨章一致性检查</button>
    <details><summary>审稿备忘录</summary><textarea v-model="book.notes.备忘录" placeholder="保存审校意见…"></textarea></details>
    <button @click="run('审读当前章节，列出问题和修改建议','备忘录')">AI 审稿</button>
   </template>
   <template v-else-if="inspector==='章纲'">
    <div class="brief">
     <b>章节指引</b><small>随本章发送给 AI</small>
     <label>叙事视角<input v-model="book.notes['视角@'+current.id]" maxlength="80" placeholder="如第三人称 · 跟随主角"></label>
     <label>本章目标<input v-model="book.notes['目标@'+current.id]" maxlength="400" placeholder="本章结束时，什么发生了改变？"></label>
     <label>章纲<textarea v-model="book.notes[outline]" placeholder="本章的冲突、选择与转折…"></textarea></label>
     <label>章末悬念<input v-model="book.notes['悬念@'+current.id]" maxlength="400" placeholder="留给读者的最后一个疑问"></label>
    </div>
   </template>
   <template v-else>
    <div v-if="stale.has(current.id)" class="recheck">
     正文有改动，后续章节暂用章末代替旧记忆。
     <button @click="confirmMemory">已核对记忆</button>
    </div>
    <p v-else>记录本章变化，供后续章节引用。</p>
    <textarea v-model="book.notes[summary]" placeholder="记录人物状态、事件、未解线索…" @input="!($event.target as HTMLTextAreaElement).value.trim() && confirmMemory()"></textarea>
    <p v-if="current.content.length>6500">提炼仅参考正文最后 6500 个字符和上下文，请核对前段情节。</p>
    <button :disabled="busy||!count" @click="run('将当前章节总结成简短记忆，列出状态变化和线索',summary)">提炼记忆</button>
    <label class="finder"><Search/><input v-model="keyword" placeholder="检索前文章名和记忆"></label>
    <small>已固定 {{studio.pins.length}} / 5 · 仅引用前文</small>
    <article class="past" v-for="c in previous" :key="c.id">
     <div class="line"><button @click="choose(c.id)">{{c.title}}</button>
      <button :disabled="studio.pins.length>=5&&!studio.pins.includes(c.id)" @click="pin(c.id)">{{studio.pins.includes(c.id)?'取消固定':'固定'}}</button></div>
     <p>{{stale.has(c.id)?'记忆待核对 · '+c.content.slice(-150):book.notes['逐章记录@'+c.id]||c.content.slice(-150)}}</p>
    </article>
   </template>
  </section>
  <div class="outline-actions" v-if="inspector==='章纲'">
    <button class="composeOutline" :disabled="busy" @click="run('按照章纲与上下文续写下一段正文')">按章纲续写</button>
    <button :disabled="busy" class="composeOutline" @click="run('结合已有前文，按目标、阻碍、转折、结尾悬念构思章纲',outline)"><Sparkles/>生成章纲</button>
  </div>
  <div class="mind">
   <div class="line">
    <button @click="open('人物图谱')"><Network/>人物图谱</button>
    <button :aria-expanded="graphOpen" aria-label="切换图谱预览" @click="graphOpen=!graphOpen"><ChevronRight/></button>
   </div>
   <Graph v-if="graphOpen" :notes="book.notes"/>
  </div>
 </aside>
 <dialog :class="{compare:popup==='预览写入'||popup==='连载进度'}" ref="dialog" @close="popup=''">
  <div class="line"><strong>{{popup}}</strong><button aria-label="关闭" @click="dialog?.close()"><X/></button></div>
  <div v-if="popup==='创作工具'" class="utilities">
   <button @click="open('AI 上下文')"><Layers/>上下文</button>
   <button aria-label="伏笔追踪" @click="open('伏笔追踪')"><Waypoints/>伏笔追踪 · {{threads.filter(t=>!t.startsWith('[已回收]')).length}}</button>
   <button @click="open('人物图谱')"><Network/>人物图谱</button>
   <button @click="open('连载进度')"><Orbit/>连载进度</button>
   <button @click="search"><Search/>查找替换</button>
   <button @click="open('纸张样式')"><Palette/>纸张样式</button>
  </div>
  <form v-if="popup==='本章字数目标'" @submit.prevent="studio.goals[current.id]=goalInput;dialog?.close()">
   <label>本章计划字数<input v-model.number="goalInput" type="number" min="1" max="100000" required></label>
   <div class="line"><button type="button" @click="delete studio.goals[current.id];dialog?.close()">恢复默认 · {{defaultGoal}} 字</button><button class="accent">保存目标</button></div>
  </form>
  <section v-if="popup==='连载进度'" class="overview">
   <div class="trend">
    <strong>{{total.toLocaleString()}} 字 <small>已定稿 {{finalized}} / {{rows.length}} 章</small></strong>
    <div class="bars">
     <button v-for="r in rows" :key="r.c.id" :title="r.c.title+' · '+r.size+' / '+r.target+' 字'" :aria-label="'打开第'+(r.i+1)+'章'" @click="jump(r.c.id,'')">
      <i :class="r.state" :style="{height:Math.min(100,100*r.size/r.target)+'%'}"></i>
     </button>
    </div>
    <small>每章字数达标率　·　紫色草稿　金色待审　青色定稿</small>
   </div>
   <div class="tabs"><button v-for="f in filters" :key="f.name" :class="{on:f.name===filter}" @click="filter=f.name">{{f.name}} {{f.count}}</button></div>
   <div class="worklist">
    <div v-for="r in visibleRows" :key="r.c.id" class="workrow">
     <button @click="jump(r.c.id,filter)">{{r.c.title||'未命名章节'}}</button>
     <small>{{r.size}} / {{r.target}} 字</small>
     <div><button v-for="t in r.tasks" :key="t" @click="jump(r.c.id,t)">{{t}}</button></div>
    </div>
    <p v-if="!visibleRows.length">没有符合条件的章节</p>
   </div>
  </section>
  <template v-if="popup==='纸张样式'">
   <div class="line"><button :disabled="size<=14" @click="size--">A−</button>正文字号 {{size}}<button :disabled="size>=28" @click="size++">A+</button></div>
   <div class="swatches"><button v-for="name in themes" :key="name" :aria-pressed="theme===name" @click="theme=name"><span>文</span>{{name}}</button></div>
   <p>选择正文纸张颜色，偏好会保存在当前设备。</p>
  </template>
  <template v-if="popup==='章节管理'">
   <h3>{{current.title}}</h3>
   <div class="tabs"><button @click="move(-1)">上移</button><button @click="move(1)">下移</button><button :disabled="book.chapters.length<2" @click="archive">归档本章</button></div>
   <button v-for="(c,i) in studio.archived" :key="c.id" @click="book.chapters.push(...studio.archived.splice(i,1));choose(c.id);dialog?.close()"><Undo2/>恢复 {{c.title}}</button>
  </template>
  <form v-if="popup==='创建助手'" @submit.prevent="addAgent">
   <input v-model="roleName" required placeholder="助手名称"><textarea v-model="instruction" required placeholder="职责与写作要求"></textarea><button class="accent">创建</button>
  </form>
  <template v-if="popup==='章节状态'">
   <p>{{current.title}} · 状态仅作标记，仍可编辑</p>
   <div class="tabs"><button v-for="s in ['草稿','待审','定稿']" :key="s" :class="{on:s===status}" @click="studio.status[current.id]=s;dialog?.close()">{{s}}</button></div>
  </template>
  <template v-if="popup==='AI 上下文'">
   <div class="tabs">回看前文<button v-for="n in [1,3,5,10]" :class="{on:n===studio.depth}" :key="n" @click="studio.depth=n">{{n}} 章</button></div>
   <p>作品材料共 {{context(book,current,studio).length}} 字符。自动补充固定章节和最多 3 条同人物记忆。可勾选全书资料，选择对整本书生效。本章近期对话、选段和写入目标会另行发送。</p>
   <div class="source" v-for="(row,i) in material" :key="i">
    <input v-if="row.optional" type="checkbox" :aria-label="row.label" :checked="!studio.omitted.includes(row.label)" @change="toggleSource(row.label)">
    <details><summary>{{row.label}}　<small>{{row.text.length}} 字符</small></summary><p>{{row.text}}</p></details>
   </div>
  </template>
  <template v-if="popup==='查找替换'">
   <form @submit.prevent="cursor=matches.length?(cursor+1)%matches.length:0">
    <input v-model="find" placeholder="查找本章文字">
    <input v-model="replacement" placeholder="替换为（留空即删除）">
    <div class="line"><small>{{matches.length?cursor+1:0}} / {{matches.length}}</small><button type="button" :disabled="!matches.length" @click="cursor=(cursor+matches.length-1)%matches.length">上一处</button><button :disabled="!matches.length">下一处</button></div>
   </form>
   <p v-if="matches.length">…{{current.content.slice(Math.max(0,matches[cursor]-55),matches[cursor])}}<mark>{{find}}</mark>{{current.content.slice(matches[cursor]+find.length,matches[cursor]+find.length+55)}}…</p>
   <div class="tabs"><button class="accent" :disabled="!matches.length||find===replacement" @click="replaceText(false)">替换此处</button><button :disabled="!matches.length||find===replacement" @click="replaceText(true)">全部替换</button><small>替换前自动保存版本</small></div>
  </template>
  <template v-if="popup==='人物图谱'">
   <Graph :notes="book.notes"/>
   <label>人物卡片<textarea class="cast" v-model="book.notes.人物卡片" placeholder="姓名 | 身份 | 简介，每行一人"></textarea></label>
   <label>人物关系网<textarea class="cast" v-model="book.notes.人物关系网" placeholder="人物甲 | 关系 | 人物乙，每行一条"></textarea></label>
   <button :disabled="busy" class="accent" @click="dialog?.close();run('从正文提取尚未登记的人物，每行仅写姓名 | 身份 | 简介','人物卡片')">提取新人物</button>
  </template>
  <template v-if="popup==='伏笔追踪'">
   <form @submit.prevent="if(thread.trim()){book.notes.伏笔=[...threads,thread.trim()].join('\n');thread=''}">
    <input v-model="thread" placeholder="写下线索、埋设章节和计划回收的时机"><button class="accent">添加伏笔</button>
   </form>
   <p>点击线索可标记回收或重新打开。</p>
   <button v-for="(t,i) in threads" :key="i" class="thread" :class="{done:t.startsWith('[已回收]')}" @click="toggle(i)"><Check/>{{t}}</button>
  </template>
  <template v-if="popup==='自动推演'">
   <p>围绕《{{current.title}}》依次草拟、审校、修订。共调用当前模型 3 次，每次按用量计费。结果保留在对话里，确认后才插入正文。</p>
   <button class="accent" @click="pipeline">开始推演</button>
  </template>
  <div v-if="popup==='版本记录'" class="history">
   <button class="accent" @click="remember(current.title+' · 手动快照')">保存当前章版本</button>
   <template v-if="version"><p>{{version.content}}</p><button @click="restore">恢复此版本</button></template>
   <button v-for="v in studio.editions" :key="v.id" @click="version=v">{{v.title}} · {{new Date(v.at).toLocaleString()}}</button>
  </div>
  <template v-if="popup==='预览写入'&&draft">
   <div v-if="candidates.length>1" class="tabs"><button v-for="(option,i) in candidates" :key="i" :class="{on:draft===option}" @click="draft=option">{{option.label}}</button></div>
   <details v-if="review"><summary>查看审校意见</summary><p>{{review}}</p></details>
   <div class="versions">
    <section><b>{{draft.manuscript!==undefined?'原有记忆':draft.start===draft.end?'衔接前文':'原始选段'}}</b>
     <p>{{draft.source.slice(draft.start===draft.end?Math.max(0,draft.start-500):draft.start,draft.end)||'从空白开始'}}</p>
    </section>
    <label><b>候选稿 · {{lengthOf(draft.text)}} 字</b><textarea v-model="draft.text" aria-label="候选稿"></textarea></label>
   </div>
   <button class="accent" :disabled="!draft.text.trim()||busy" @click="apply">{{draft.manuscript!==undefined?'确认更新记忆':draft.target?'追加至'+draft.target.split('@')[0]:draft.start===draft.end?'插入正文':'替换选段'}}</button>
  </template>
 </dialog>
 <div class="notice" role="alert" v-if="info">{{info}}<button @click="info=''"><X/></button></div>
</div>
</template>
