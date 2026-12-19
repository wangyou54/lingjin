<script setup lang="ts">
import {computed,nextTick,onMounted,onBeforeUnmount,reactive,ref,watch} from 'vue'
import {ArrowLeft,BookOpen,Plus,Download,History,Maximize2,Minimize2,Search,Send,Sparkles,Network,NotebookPen,PanelLeft,PanelRight,X,CloudCheck,FileText,Undo2,Archive,Waypoints,Check,ChevronRight} from 'lucide-vue-next'
import {askAI,generateImage,models,prefs,selected} from '../api'
import {storageKey} from '../session'
import {lengthOf,saveBook,uid} from '../library'
import type {Book} from '../types'
import OrbitSelect from '../OrbitSelect.vue'
import MenuButton from '../MenuButton.vue'
import Graph from './Graph.vue'
import {openProject,exportBook,context,type Project,type Scene,type Version} from './project'
import '../menus.css'
import './desk.css'

const props=defineProps<{book:Book,initial:string}>()
const emit=defineEmits<{back:[],failure:[e:Error]}>()
const book=reactive(openProject(props.book))
const studio:Project=book.studio
const key=storageKey('ws-chapter-'+book.id)
const id=ref(localStorage.getItem(key)||'')
const current=computed(()=>book.chapters.find(c=>c.id===id.value)||book.chapters.at(-1)!)
const index=computed(()=>book.chapters.indexOf(current.value))
const outline=computed(()=>'章纲@'+current.value.id)
const summary=computed(()=>'逐章记录@'+current.value.id)
const sizes=new WeakMap<object,ReturnType<typeof measure>>()
function measure(c:Book['chapters'][number]){return computed(()=>lengthOf(c.content))}
function length(c:Book['chapters'][number]){
 if(!sizes.has(c))sizes.set(c,measure(c))
 return sizes.get(c)!.value
}
const total=computed(()=>book.chapters.reduce((n,c)=>n+length(c),0))
const count=computed(()=>lengthOf(current.value.content))
const goal=computed(()=>Number(book.generation?.per)||parseInt(book.notes.每章字数||'')||3000)
const query=ref(''), side=ref(''), quiet=ref(false),size=ref(18)
const chapters=computed(()=>book.chapters.filter(c=>!query.value||c.title.includes(query.value)||c.content.includes(query.value)))
const page=ref(props.initial==='story'?'情节编排':props.initial==='codex'?'设定库':'章节正文')
const note=ref('人物卡片')
const keys=computed(()=>[...new Set(['人物卡片','人物关系网','世界观','地图','势力','境界','金手指','灵感','风格','大纲','卷纲','伏笔','二创','第二部创作','备忘录',...Object.keys(book.notes).filter(n=>!n.includes('@')&&!['书名','简介','题材'].includes(n))])])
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
 if(e.key==='Escape'&&!dialog.value?.open){side.value='';quiet.value=false;selection.value=undefined}
}
function flush(){if(saved.value==='待保存')store()}
onMounted(()=>{
 window.addEventListener('keydown',hotkey);window.addEventListener('xinggui-save',flush)
 window.addEventListener('pagehide',flush)
})
onBeforeUnmount(()=>{
 disposed=true;flush()
 window.removeEventListener('keydown',hotkey);window.removeEventListener('xinggui-save',flush);window.removeEventListener('pagehide',flush)
})
function open(name:string){
 popup.value=name
 dialog.value?.showModal()
}
function choose(cid:string){
 id.value=cid;localStorage.setItem(key,cid)
 side.value='';page.value='章节正文';selection.value=undefined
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
  book.notes[v.note]=v.content;note.value=v.note;page.value='设定库'
 }else{
  if(!book.chapters.some(c=>c.id===v.chapterId)){info.value='请先从归档恢复章节';dialog.value?.close();return}
  choose(v.chapterId!);remember('恢复前 · '+current.value.title);current.value.content=v.content
 }
 dialog.value?.close()
}
const stage=ref('卡片板'),thread=ref(''),scene=ref<Scene>()
const item=(v:string)=>({label:v,value:v})
function card(s?:Scene){
 scene.value=s?{...s}:{id:uid(),title:'',body:'',stage:'铺垫',chapterId:current.value.id}
 open('情节卡')
}
function commit(){
 if(!scene.value?.title.trim())return
 const j=studio.scenes.findIndex(s=>s.id===scene.value!.id)
 if(j<0)studio.scenes.push(scene.value)
 else studio.scenes[j]=scene.value
 dialog.value?.close()
}
const threads=computed(()=>(book.notes.伏笔||'').split('\n').filter(s=>s.trim()))
function toggle(i:number){
 book.notes.伏笔=threads.value.map((s,j)=>i!==j?s:s.startsWith('[已回收] ')?s.slice(6):'[已回收] '+s).join('\n')
}
const selection=ref<{start:number,end:number}>()
function select(){
 const e=edit.value!
 selection.value=e.selectionEnd>e.selectionStart?{start:e.selectionStart,end:e.selectionEnd}:undefined
}
watch(page,()=>selection.value=undefined)
const input=ref(''),role=ref(studio.agents[0]!.id)
const messages=computed(()=>studio.rooms[role.value]||[])
const chats=computed(()=>models.value.filter(m=>m.kind==='chat').map(m=>({value:m.id,label:m.name,hint:m.channel})))
const log=ref<HTMLDivElement>()
const draft=ref<{at:string,source:string,text:string,start:number,end:number,target:string}>()
const phase=ref(''),stop=ref(false)
async function pipeline(){
 if(busy.value)return
 dialog.value?.close()
 const chapter=current.value,source=chapter.content
 const facts=context(book,chapter,studio)
 const room=role.value
 studio.rooms[room]??=[]
 const history=studio.rooms[room]
 busy.value=true;stop.value=false;draft.value=undefined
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
   history.push({id:uid(),kind:'reply',speaker:chapter.title+' · '+label,content:text})
   notes+='\n'+label+'：'+text
   if(label!=='审校')draft.value={at:chapter.id,source,text,start:source.length,end:source.length,target:''}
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
 inspector.value=tab;side.value=matchMedia('(max-width:1030px)').matches?'right':'';quiet.value=false
}
async function run(action:string,target='',range=false){
 if(!action.trim()||busy.value)return
 const c=current.value,source=target?(book.notes[target]||''):c.content
 const sel=range?selection.value:undefined
 const start=sel&&!target?(action==='续写'?sel.end:sel.start):source.length
 const end=target?start:sel?.end??start
 const room=role.value
 const agents=room==='group'?studio.agents:studio.agents.filter(a=>a.id===room)
 studio.rooms[room]??=[]
 const history=studio.rooms[room]
 const material=context(book,c,studio)
 const excerpt=sel?c.content.slice(sel.start,sel.end):''
 busy.value=true;showInspector('AI 助手');info.value='';input.value='';draft.value=undefined
 history.push({id:uid(),kind:'ask',speaker:'我',content:action})
 try{
  for(const agent of agents){
   const prompt=[material,'近期讨论',...history.slice(-5).map(m=>m.speaker+'：'+m.content.slice(-1200)),
    target?'写入目标：'+target+'。已有内容：'+source.slice(-1500):'',excerpt?'仅处理选段：'+excerpt:'',
    '本次要求：'+action+'。只返回可用内容，不加开场白。'].join('\n')
   const text=await askAI(prompt,agent.role)
   if(disposed)return
   history.push({id:uid(),kind:'reply',speaker:agent.name,content:text})
   draft.value={at:c.id,source,text,start,end,target}
   await nextTick()
   if(log.value)log.value.scrollTop=log.value.scrollHeight
  }
 }catch(e){info.value=(e as Error).message;input.value=action}
 finally{busy.value=false}
}
function apply(){
 const d=draft.value!
 const src=d.target?(book.notes[d.target]||''):current.value.content
 if(current.value.id!==d.at||src!==d.source){info.value='原文已变动，请回到原章节核对后重新生成。';dialog.value?.close();return}
 const result=src.slice(0,d.start)+(d.start===d.end&&d.start?'\n':'')+d.text+src.slice(d.end)
 if(d.target)book.notes[d.target]=result
 else{remember('AI 写入前 · '+current.value.title);current.value.content=result;page.value='章节正文'}
 draft.value=undefined;selection.value=undefined;side.value='';dialog.value?.close()
}
async function draw(){
 busy.value=true
 try{const url=await generateImage('绘制小说世界地图，标注地点：'+book.notes.地图);if(!disposed)studio.mapUrl=url}
 catch(e){info.value=(e as Error).message}
 finally{busy.value=false}
}
const locations=computed(()=>(book.notes.地图||'').split('\n').filter(Boolean).map((r,i)=>{
 const [name,,x,y]=r.split(/[|｜]/)
 return {name,x:Math.max(5,Math.min(95,parseFloat(x||'')||15+(i*37)%70)),y:Math.max(5,Math.min(95,parseFloat(y||'')||18+(i*29)%65))}
}))
const checks=computed(()=>{
 const blocks=current.value.content.split('\n').map(s=>s.trim()).filter(Boolean)
 const seen=new Set<string>()
 return blocks.filter(s=>{const issue=seen.has(s)||/([，。；])\1|TODO|待补/.test(s);seen.add(s);return issue})
})
</script>
<template>
<div class="pilot" :class="{quiet,leftOpen:side==='left',rightOpen:side==='right'}">
 <header>
  <button title="返回书架" @click="back"><ArrowLeft/></button>
  <img src="/logo.svg" width="30" alt="">
  <strong>{{book.title}}</strong>
  <div class="stats"><span>全书 <b>{{total.toLocaleString()}}</b> 字</span><span>章节 <b>{{book.chapters.length}}</b></span><span>待回收 <b>{{threads.filter(t=>!t.startsWith('[已回收]')).length}}</b></span></div>
  <button class="sync" @click="store"><CloudCheck/>{{saved}}</button>
  <button title="版本记录" aria-label="版本记录" @click="version=undefined;open('版本记录')"><History/></button>
  <MenuButton title="导出" label="导出"><template #trigger><Download/></template>
   <button v-for="v in ['全部正文','本章正文','创作资料','完整备份']" :key="v" @click="exportBook(book,current,v)">{{v}} · {{v==='完整备份'?'JSON':'TXT'}}</button>
  </MenuButton>
  <button :title="quiet?'退出专注':'专注写作'" @click="quiet=!quiet;side=''"><Minimize2 v-if="quiet"/><Maximize2 v-else/></button>
 </header>
 <button v-if="side" class="veil" aria-label="关闭面板" @click="side=''"></button>
 <aside class="catalog">
  <div class="line"><strong><BookOpen/>章节目录</strong><button title="新建章节" @click="add"><Plus/></button></div>
  <label class="finder"><Search/><input v-model.trim="query" placeholder="搜索章节与正文"></label>
  <div class="tree">
   <button v-for="c in chapters" :key="c.id" :class="{on:c===current}" @click="choose(c.id)">
    <FileText/><span>{{c.title}}</span><small>{{length(c)}}</small>
   </button>
   <p v-if="!chapters.length">没有匹配章节</p>
  </div>
  <button @click="open('章节管理')"><Archive/>排序与归档 <small>{{studio.archived.length}}</small></button>
  <button class="create" @click="add"><Plus/>新建章节</button>
 </aside>
 <main>
  <nav>
   <button class="compact" aria-label="显示目录" @click="quiet=false;side='left'"><PanelLeft/></button>
   <button v-for="(tab,i) in ['章节正文','情节编排','设定库']" :key="tab" :class="{on:page===tab}" @click="page=tab"><component :is="[NotebookPen,Waypoints,Network][i]"/>{{tab}}</button>
   <button class="compact end" aria-label="打开助手" @click="showInspector('AI 助手')"><PanelRight/></button>
  </nav>
  <template v-if="page==='章节正文'">
   <div class="titleline">
    <input v-model="current.title" aria-label="章节标题" placeholder="章节标题" maxlength="180">
    <button :disabled="size<=14" @click="size--">A−</button><button :disabled="size>=28" @click="size++">A+</button>
   </div>
   <div class="steps">
    <button @click="showInspector('章纲')">01　章纲</button><ChevronRight/>
    <button @click="run('按照章纲与上下文续写下一段正文')">02　续写</button><ChevronRight/>
    <button @click="showInspector('审校')">03　审校</button><ChevronRight/>
    <button @click="showInspector('记忆')">04　记忆</button>
   </div>
   <section class="paper">
    <textarea ref="edit" :key="current.id" v-model="current.content" :style="{fontSize:size+'px'}" aria-label="章节正文" data-testid="manuscript-text" placeholder="写下这一章的第一句话…" @select="select" @mouseup="select" @keyup="select" @input="selection=undefined"></textarea>
    <div v-if="selection" role="toolbar" aria-label="选段工具" class="toolsbar" @mousedown.prevent>
     <button v-for="a in ['去痕','纠错','审稿','续写','扩写','润色','缩写']" :key="a" @click="run(a,a==='审稿'?'备忘录':'',true)">{{a}}</button>
    </div>
   </section>
   <footer><small>{{count.toLocaleString()}} / {{goal}} 字</small><progress :max="goal" :value="count"></progress>
    <button class="chain" :disabled="busy" @click="open('自动推演')"><Waypoints/>自动推演</button>
    <button class="accent" :disabled="busy" @click="run('承接上文续写正文，不重复原文')"><Sparkles/>AI 续写</button>
   </footer>
  </template>
  <section class="planning" v-else-if="page==='情节编排'">
   <div class="line"><h2>故事线</h2><button class="accent" @click="card()"><Plus/>新建情节卡</button></div>
   <div class="tabs"><button v-for="s in ['卡片板','大纲','卷纲','伏笔追踪']" :class="{on:stage===s}" :key="s" @click="stage=s">{{s}}</button></div>
   <div v-if="stage==='卡片板'" class="flow">
    <article v-for="s in ['铺垫','发展','高潮','结局']" :key="s">
     <b>{{s}}</b>
     <button v-for="c in studio.scenes.filter(c=>c.stage===s)" :key="c.id" @click="card(c)"><small>{{book.chapters.find(v=>v.id===c.chapterId)?.title}}</small><strong>{{c.title}}</strong><p>{{c.body}}</p></button>
     <button @click="card();scene!.stage=s"><Plus/>添加</button>
    </article>
   </div>
   <template v-else-if="stage==='伏笔追踪'">
    <form class="line" @submit.prevent="if(thread.trim()){book.notes.伏笔=[...threads,thread.trim()].join('\n');thread=''}">
     <input v-model="thread" placeholder="写下线索、埋设章节和计划回收的时机"><button>添加伏笔</button>
    </form>
    <button v-for="(t,i) in threads" :key="i" class="thread" :class="{done:t.startsWith('[已回收]')}" @click="toggle(i)"><Check/>{{t}}</button>
   </template>
   <template v-else><textarea v-model="book.notes[stage]" :placeholder="'填写'+stage"></textarea><button @click="run('完善'+stage,stage)">AI 构思</button></template>
  </section>
  <section v-else class="planning">
   <div class="line"><h2>设定库</h2><button class="accent" :disabled="busy" @click="run('补充'+note+'。'+(note==='人物关系网'?'每行写人物甲 | 关系 | 人物乙':note==='人物卡片'?'每行写姓名 | 身份 | 简介':''),note)"><Sparkles/>AI 补充</button></div>
   <div class="tabs"><button v-for="k in keys" :key="k" :class="{on:k===note}" @click="note=k">{{k}}</button></div>
   <textarea v-model="book.notes[note]" :aria-label="note" :placeholder="note==='人物卡片'?'姓名 | 身份 | 简介，每行一人':note==='人物关系网'?'人物甲 | 关系 | 人物乙，每行一条':note==='地图'?'地点 | 描述 | 横坐标百分比 | 纵坐标百分比':'记录'+note"></textarea>
   <template v-if="note==='地图'">
    <button :disabled="busy||!book.notes.地图" @click="draw">生成地图</button>
    <div class="map" v-if="studio.mapUrl"><img :src="studio.mapUrl" alt="世界地图"><span v-for="(p,i) in locations" :key="i" :style="{left:p.x+'%',top:p.y+'%'}">{{p.name}}</span></div>
   </template>
   <Graph v-if="note.startsWith('人物')" :notes="book.notes"/>
  </section>
 </main>
 <aside class="inspector">
  <nav><button v-for="s in ['AI 助手','章纲','审校','记忆']" :class="{on:inspector===s}" :key="s" @click="inspector=s">{{s}}</button><button class="compact" @click="side=''"><X/></button></nav>
  <template v-if="inspector==='AI 助手'">
   <div class="line">
    <OrbitSelect v-model="role" label="助手" :disabled="busy" :items="[...studio.agents.map(a=>({value:a.id,label:a.name})),{value:'group',label:'群聊 · 全部助手'}]"/>
    <button :disabled="busy" title="创建助手" @click="open('创建助手')"><Plus/></button>
   </div>
   <div ref="log" class="chatlog">
    <div v-if="!messages.length" class="welcome"><Sparkles/><b>与作品一起推演</b><p>结合章纲、设定、前五章记忆和当前正文回答。</p></div>
    <article v-for="(m,i) in messages" :key="i"><b>{{m.speaker}}</b><p>{{m.content}}</p></article>
    <p v-if="busy">正在{{phase||'生成'}}…</p>
    <button v-if="phase" @click="stop=true" :disabled="stop">本步后停止</button>
   </div>
   <button v-if="draft" class="preview" @click="open('预览写入')">预览写入<ChevronRight/></button>
   <form class="composer" @submit.prevent="run(input)">
    <textarea v-model="input" aria-label="对话内容" placeholder="向助手提问，Ctrl + Enter 发送" @keydown.ctrl.enter.prevent="run(input)"></textarea>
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
    <p v-for="(c,i) in checks" :key="i">{{c}}</p>
    <button @click="run('审读当前章节，列出问题和修改建议','备忘录')">AI 审稿</button>
   </template>
   <template v-else-if="inspector==='章纲'">
    <b>{{current.title}}</b><textarea v-model="book.notes[outline]" placeholder="本章的冲突、选择与转折…"></textarea>
    <button @click="run('结合本章的情节卡，构思章纲',outline)">生成章纲</button>
   </template>
   <template v-else>
    <p>本章记忆会参与后续五章的推演。</p>
    <textarea v-model="book.notes[summary]" placeholder="记录人物状态、事件、未解线索…"></textarea>
    <button @click="run('将当前章节总结成简短记忆，列出状态变化和线索',summary)">提炼记忆</button>
    <article v-for="c in book.chapters.slice(0,index).slice(-5)" :key="c.id"><b>{{c.title}}</b><p>{{book.notes['逐章记录@'+c.id]||c.content.slice(-150)}}</p></article>
   </template>
  </section>
  <div class="mind">
   <button @click="page='设定库';note='人物关系网';side=''"><Network/>人物图谱 <ChevronRight/></button>
   <Graph :notes="book.notes"/>
  </div>
 </aside>
 <dialog ref="dialog">
  <div class="line"><strong>{{popup}}</strong><button aria-label="关闭" @click="dialog?.close()"><X/></button></div>
  <template v-if="popup==='章节管理'">
   <h3>{{current.title}}</h3>
   <div class="tabs"><button @click="move(-1)">上移</button><button @click="move(1)">下移</button><button :disabled="book.chapters.length<2" @click="archive">归档本章</button></div>
   <button v-for="(c,i) in studio.archived" :key="c.id" @click="book.chapters.push(...studio.archived.splice(i,1));choose(c.id);dialog?.close()"><Undo2/>恢复 {{c.title}}</button>
  </template>
  <form v-if="popup==='创建助手'" @submit.prevent="addAgent">
   <input v-model="roleName" required placeholder="助手名称"><textarea v-model="instruction" required placeholder="职责与写作要求"></textarea><button class="accent">创建</button>
  </form>
  <form v-if="popup==='情节卡'&&scene" @submit.prevent="commit">
   <input v-model="scene.title" required placeholder="这场戏发生了什么？">
   <OrbitSelect v-model="scene.stage" label="情节阶段" :items="['铺垫','发展','高潮','结局'].map(item)"/>
   <OrbitSelect v-model="scene.chapterId" label="关联章节" :items="book.chapters.map(c=>({value:c.id,label:c.title}))"/>
   <textarea v-model="scene.body" placeholder="人物动机、冲突和结果…"></textarea>
   <button class="accent">保存卡片</button>
  </form>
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
   <p v-if="draft.start!==draft.end">{{draft.source.slice(draft.start,draft.end)}}</p>
   <textarea v-model="draft.text"></textarea>
   <button class="accent" :disabled="!draft.text.trim()||busy" @click="apply">{{draft.target?'追加至'+draft.target.split('@')[0]:draft.start===draft.end?'插入正文':'替换选段'}}</button>
  </template>
 </dialog>
 <div class="notice" role="alert" v-if="info">{{info}}<button @click="info=''"><X/></button></div>
</div>
</template>
