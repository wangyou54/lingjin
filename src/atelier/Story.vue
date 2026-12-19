<script setup lang="ts">
import OrbitSelect from '../OrbitSelect.vue'
import {computed,ref,watch} from 'vue'
import {Plus,GripVertical,Feather,ArrowRight,ChevronDown,Check,Trash2,Layers,Waypoints,BookOpen,NotebookPen,Sparkles,X,ArrowUp,ArrowDown} from 'lucide-vue-next'
import type {Book} from '../types'
import type {Scene,AiTask} from './schema'
import {uid,lengthOf} from '../library'
const props=defineProps<{book:Book,chapterId:string,initial:string}>()
const emit=defineEmits<{chapter:[id:string],select:[id:string],ai:[task:AiTask],notify:[message:string]}>()
const tabs=[['卡片板',Layers],['大纲',NotebookPen],['章节规划',BookOpen],['伏笔',Waypoints]] as const
const stages=['铺垫','发展','高潮','结局']
const colors=['#81c7ed','#b699ff','#f49a7a','#85d9ae']
const tab=ref('卡片板'),drag=ref(''),over=ref(''),draft=ref<Scene>(),discard=ref(false),globalKey=ref('大纲')
const notes=props.book.notes
const chapter=computed(()=>props.book.chapters.find(c=>c.id===props.chapterId)||props.book.chapters[0]!)
const scenes=computed<Scene[]>(()=>props.book.studio.scenes)
const query=ref('')
const chapterName=(id:string)=>props.book.chapters.find(c=>c.id===id)?.title||'未关联章节'
const filtered=computed(()=>props.book.chapters.filter(c=>!query.value.trim()||c.title.includes(query.value.trim())||notes['章纲@'+c.id]?.includes(query.value.trim())))
function jump(key:string){
 tab.value=key;draft.value=undefined
 if(key==='大纲')globalKey.value='大纲'
}
watch(()=>props.initial,jump,{immediate:true})
defineExpose({jump})
function edit(stage:string,s?:Scene){
 discard.value=false
 draft.value=s?{...s}:{id:uid(),title:'',body:'',chapterId:chapter.value.id,stage}
}
function save(){
 const s=draft.value
 if(!s||!s.title.trim())return
 const index=scenes.value.findIndex(c=>c.id===s.id)
 if(index>=0)scenes.value[index]={...s}
 else scenes.value.push({...s})
 draft.value=undefined
}
function remove(){
 if(!discard.value){discard.value=true;return}
 const i=scenes.value.findIndex(c=>c.id===draft.value?.id)
 if(i>=0)scenes.value.splice(i,1)
 draft.value=undefined
}
function drop(stage:string,before=''){
 over.value=''
 if(!drag.value||drag.value===before)return
 const i=scenes.value.findIndex(c=>c.id===drag.value)
 if(i<0)return
 const s=scenes.value.splice(i,1)[0]!
 s.stage=stage
 const index=scenes.value.findIndex(c=>c.id===before)
 if(index>=0)scenes.value.splice(index,0,s)
 else scenes.value.push(s)
 drag.value=''
}
function move(id:string,offset:number){
 const s=scenes.value.find(s=>s.id===id)!
 const list=scenes.value.filter(i=>i.stage===s.stage)
 const dest=list[list.indexOf(s)+offset]
 if(!dest)return
 const a=scenes.value.indexOf(s),b=scenes.value.indexOf(dest)
 scenes.value[a]=dest;scenes.value[b]=s
}
function discuss(s:Scene){
 emit('ai',{prompt:'把情节卡「'+s.title+'」扩展为可用于写作的场景章纲，包含人物意图、冲突、结果和结尾悬念。\n'+s.body,note:s.chapterId?'章纲@'+s.chapterId:'章纲',chapterId:s.chapterId||chapter.value.id})
}
const threads=computed(()=> (notes.伏笔||'').split('\n').map((s,i)=>({i,closed:s.startsWith('[已回收] '),text:s.replace(/^\[已回收\] /,'')})).filter(s=>s.text.trim()))
const thread=ref(''),raw=ref(false)
function mark(i:number){
 const parts=notes.伏笔.split('\n')
 parts[i]=parts[i]!.startsWith('[已回收] ')?parts[i]!.slice(6):'[已回收] '+parts[i]
 notes.伏笔=parts.join('\n')
}
function addThread(){
 if(!thread.value.trim())return
 notes.伏笔=[notes.伏笔,thread.value.trim()].filter(Boolean).join('\n')
 thread.value=''
}
</script>
<template>
<div class="story-scroll">
 <div class="story-in">
  <header><div><h1>情节编排</h1><p>{{book.title}} · {{scenes.length}} 张情节卡 · {{book.chapters.length}} 章</p></div>
  <button v-if="tab==='卡片板'" class="at-btn" @click="edit('铺垫')"><Plus :size="16"/>新建情节卡</button>
  <button v-else class="at-btn" @click="emit('ai',{note:tab==='章节规划'?'章纲@'+chapter.id:tab==='大纲'?globalKey:'伏笔',prompt:tab==='章节规划'?'针对当前章节完善章纲，具体说明本章的事件、转折与悬念。':tab==='大纲'?'结合现有内容续拟'+globalKey+'，避免重复已有材料。':'梳理适合在后文回收的伏笔，每行一条，标记埋设位置、线索和回收方式。'})"><Sparkles :size="16"/>AI 构思</button></header>
  <nav><button v-for="[name,Icon] in tabs" :key="name" :class="{current:tab===name}" @click="jump(name)"><component :is="Icon" :size="16"/>{{name==='大纲'?'故事大纲':name==='伏笔'?'伏笔追踪':name}}</button></nav>
  <template v-if="tab==='卡片板'">
   <div class="hint">拖动卡片调整情节顺序，关联章节后可引用卡片生成章纲。</div>
   <div class="board">
    <section v-for="(stage,i) in stages" :key="stage" :style="{'--stage':colors[i]}" :class="{over:over===stage}" @dragover.prevent="over=stage" @drop.prevent="drop(stage)">
     <h3><i/>{{stage}}<small>{{scenes.filter(c=>c.stage===stage).length}}</small><button @click="edit(stage)" :title="'添加'+stage+'情节'"><Plus :size="17"/></button></h3>
     <article v-for="s in scenes.filter(c=>c.stage===stage)" :key="s.id" draggable="true" @dragstart="drag=s.id" @dragend="drag=over=''" @dragover.prevent @drop.stop.prevent="drop(stage,s.id)" @click="edit(stage,s)">
      <button class="cardname"><GripVertical :size="15"/>{{s.title}}</button>
      <p>{{s.body||'补充情节细节…'}}</p><small>{{chapterName(s.chapterId)}}</small>
      <footer><button @click.stop="discuss(s)"><Sparkles :size="14"/>生成章纲</button><button title="上移情节卡" @click.stop="move(s.id,-1)"><ArrowUp :size="15"/></button><button title="下移情节卡" @click.stop="move(s.id,1)"><ArrowDown :size="15"/></button></footer>
     </article>
     <button class="create" @click="edit(stage)"><Plus :size="17"/>添加情节</button>
    </section>
   </div>
  </template>
  <section class="doc" v-if="tab==='大纲'">
    <div class="keys"><button v-for="k in ['大纲','卷纲','章纲','逐章记录']" :key="k" :class="{picked:globalKey===k}" @click="globalKey=k">{{k}}</button></div>
    <textarea class="at-field" :aria-label="globalKey" :placeholder="'写下全书的'+globalKey+'…'" v-model="notes[globalKey]"></textarea>
    <small>{{lengthOf(notes[globalKey]||'')}} 字 · {{globalKey==='章纲'||globalKey==='逐章记录'?'此处保存全书资料。单章内容请在「章节规划」中编辑。':'资料会按作品自动保存。'}}</small>
  </section>
  <div v-if="tab==='章节规划'" class="planner">
    <section class="catalog"><input class="at-field" placeholder="搜索章节或章纲" v-model="query"/>
     <div class="catalog-list"><button v-for="c in filtered" :key="c.id" :class="{picked:c.id===chapter.id}" @click="emit('select',c.id)">{{c.title||'未命名章节'}}<small>{{lengthOf(c.content)}} 字</small></button><p v-if="!filtered.length">未找到章节</p></div>
    </section>
    <section class="plans">
     <header><h2>{{chapter.title}}</h2><button @click="emit('chapter',chapter.id)"><Feather :size="16"/>进入正文<ArrowRight :size="15"/></button></header>
     <label v-for="k in ['章纲','逐章记录']" :key="k">{{k}}<textarea :aria-label="k" class="at-field" :placeholder="k==='章纲'?'本章目的、关键事件与结尾钩子…':'记录本章的时间地点、人物状态和未解悬念…'" v-model="notes[k+'@'+chapter.id]"></textarea></label>
    </section>
  </div>
  <section class="doc" v-if="tab==='伏笔'">
    <header><h2>已回收 {{threads.filter(t=>t.closed).length}} / {{threads.length}}</h2><button @click="raw=!raw">{{raw?'返回列表':'编辑原文'}}</button></header>
    <textarea class="at-field" v-if="raw" v-model="notes.伏笔" placeholder="每行一条伏笔"></textarea>
    <template v-else><form @submit.prevent="addThread"><input class="at-field" placeholder="写下线索、埋设章节和计划回收的时机" v-model="thread"/><button class="at-btn secondary"><Plus :size="16"/>添加伏笔</button></form>
    <button v-for="t in threads" :key="t.i" class="thread" :class="{done:t.closed}" @click="mark(t.i)"><span><Check v-if="t.closed" :size="14"/></span>{{t.text}}<small>{{t.closed?'已回收':'待回收'}}</small></button></template>
  </section>
 </div>
 <div v-if="draft" class="at-modal" @click.self="draft=undefined">
  <form class="at-sheet" @submit.prevent="save">
   <header><h2>情节卡</h2><button type="button" @click="draft=undefined"><X :size="19"/></button></header>
   <label>标题<input autofocus class="at-field" required v-model="draft.title" placeholder="这场戏发生了什么？"></label>
   <label>场景内容<textarea class="at-field" rows="4" v-model="draft.body" placeholder="人物动机、冲突和结果…"></textarea></label>
   <label>情节阶段<OrbitSelect label="情节阶段" v-model="draft.stage" :items="stages.map(s=>({label:s,value:s}))"/></label>
   <label>关联章节<OrbitSelect label="关联章节" v-model="draft.chapterId" :items="[{value:'',label:'暂不关联'},...book.chapters.map(c=>({value:c.id,label:c.title||'未命名章节'}))]"/></label>
   <footer><button v-if="scenes.some(s=>s.id===draft?.id)" class="delete" type="button" @click="remove"><Trash2 :size="15"/>{{discard?'确认删除':'删除'}}</button><button class="at-btn secondary" type="button" @click="draft=undefined">取消</button><button class="at-btn" :disabled="!draft.title.trim()">保存卡片</button></footer>
  </form>
 </div>
</div>
</template>
<style scoped>
.story-scroll{height:100%;overflow:auto}.story-in{width:var(--width);margin:auto;padding:35px 0 95px}
header,h3,nav,.keys,button,article footer,.doc form{display:flex;align-items:center;gap:9px}
header{justify-content:space-between}h1{font-size:25px;letter-spacing:1px}p,.hint,small{color:var(--fog)}p{margin-top:8px;line-height:1.7}
nav{margin:24px 0 20px;gap:30px;border-bottom:var(--border)}nav button{color:#a7aac2;font-size:15px;padding:13px 0;border-bottom:2px solid transparent}
nav button.current{color:#c0abff;border-color:#ab90ff}
.board{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:17px;margin-top:22px}
.board section,.doc,.planner section{border-radius:16px;background:var(--surface);border:var(--border);padding:18px}.board section{min-height:325px;background:linear-gradient(175deg,color-mix(in srgb,var(--stage) 6%,transparent),transparent 70%),#13141f}
.board section.over{border-color:var(--stage)}
h3{margin:0 0 19px;font-size:16px}h3 i{width:9px;height:9px;background:var(--stage);border-radius:50%}h3 small{font-weight:400;font-size:13px}h3 button{margin-left:auto;color:#b0b3c5}
article{padding:16px;background:#ffffff07;border:var(--border);border-radius:12px;cursor:grab;margin-bottom:10px;overflow-wrap:anywhere}
article:hover{border-color:#bab6ff50}.cardname{text-align:left;font-weight:600;font-size:15px;cursor:grab}article p{font-size:14px;margin:11px 0;color:#bdc0d1;white-space:pre-line}article small{font-size:12px;color:var(--stage)}
article footer{border-top:var(--border);margin-top:14px;padding-top:12px;color:#b3b7d1;font-size:13px}article footer button:first-child{margin-right:auto;color:var(--tone)}
.create{width:100%;justify-content:center;padding:15px;color:#a6a8bd;border-radius:12px;border:1px dashed #bbbfff30}
button:hover{color:#d9ccff}.doc,.planner section{padding:24px}.doc textarea{min-height:42vh;margin:20px 0 15px;line-height:2}
.keys button,.catalog button{padding:10px 15px;color:#b2b4cd;border-radius:8px}.picked{color:#d1bfff!important;background:#ab8bff20}
.planner{display:grid;grid-template-columns:minmax(240px,28%) 1fr;gap:18px}
.catalog-list{max-height:55vh;overflow:auto;margin-top:12px}.catalog button{width:100%;justify-content:space-between;text-align:left;min-height:47px}.catalog small{white-space:nowrap}
label{display:block;margin-top:17px;color:#c7c9da}label .at-field{margin-top:9px}textarea{resize:vertical}.plans textarea{min-height:155px}
h2{font-size:19px}.plans button,.doc header button{color:var(--tone)}.doc form{margin:22px 0}
.thread{border-top:var(--border);padding:18px 0;width:100%;text-align:left;gap:14px}.thread span{width:18px;height:18px;flex:none;display:grid;place-items:center;border:1px solid #81869b;border-radius:5px}.thread small{margin-left:auto;white-space:nowrap}.done{color:#838a99}.done span{background:#5b4cbe;color:white}.delete{margin-right:auto;color:#ff96aa}
@media(max-width:1020px){.board{grid-template-columns:repeat(2,minmax(0,1fr))}.board section{min-height:200px}}
@media(max-width:760px){h1{font-size:21px}.story-in{padding-top:22px}nav{gap:8px;justify-content:space-between;margin-top:13px}nav button{font-size:13px}nav svg{display:none}.board{grid-template-columns:1fr}.board section{min-height:0}.hint,header p{font-size:12px}.planner{grid-template-columns:1fr}.catalog-list{max-height:160px}.keys button{padding:8px}.doc,.planner section{padding:16px}.at-btn{padding:0 10px}.at-sheet{padding:17px}}
</style>
