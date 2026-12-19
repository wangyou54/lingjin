<script setup lang="ts">
import {computed,nextTick,ref,onBeforeUnmount,watch} from 'vue'
import {ArrowUp,ArrowUpRight,BookOpen,Check,ChevronDown,ChevronLeft,ChevronRight,Clipboard,Feather,Files,History,Lightbulb,LoaderCircle,Maximize2,Minimize2,Orbit,Paperclip,Plus,ScanText,Settings2,Sparkles,Square,Trash2,UsersRound,X} from 'lucide-vue-next'
import {account,models,prefs,request,selected} from '../api'
import {uid} from '../library'
import type {Book} from '../types'
import type {AiTask} from './schema'
import {assemble,brief,isSelection,labelOf,readOnly,references,singleValues,targetExists,targetText,type Ensemble,type Exchange,type Partner} from './coauthor'

const props=defineProps<{book:Book,chapterId:string}>()
const emit=defineEmits<{apply:[text:string,task:AiTask],notify:[text:string],busy:[value:boolean],visible:[value:boolean]}>()
const studio:Ensemble=props.book.studio
const palette=['#c3a9ff','#83d4d2','#fac092','#ef9dbc','#8eaeff']
if(!studio.agents.length)studio.agents.push({id:'inspire',name:'灵感搭档',role:'从冲突或角色动机出发，提出可落笔的故事方向。',color:palette[0]!})
const restored=studio.agents.filter(a=>Array.isArray(studio.team)&&studio.team.includes(a.id))
const members=ref((restored.length?restored:[studio.agents[0]!]).map(a=>a.id))
const team=computed(()=>studio.agents.filter(a=>members.value.includes(a.id)))
const roomId=computed(()=>team.value.map(a=>a.id).join('_'))
const conversation=computed(()=>studio.rooms[roomId.value]||[])
const visible=ref(false),expanded=ref(false)
type Tool='people'|'quotes'|'models'|'preview'|'history'|''
const tool=ref<Tool>('')
const composing=ref(false),candidate=ref(''),description=ref(''),editing=ref('')
const target=ref<AiTask>({prompt:'',chapterId:props.chapterId})
const prompt=ref('')
const activeModel=computed(()=>selected('chat'))
const available=computed(()=>models.value.filter(m=>m.kind==='chat'))
const noModel=computed(()=>!activeModel.value)
const running=ref(''),stopping=ref(false),reset=ref(false),limit=ref(40)
const stream=ref<HTMLElement>(),entry=ref<HTMLTextAreaElement>()
const preview=ref<AiTask>(),proposed=ref(''),retry=ref<AiTask>()
const draft=ref<Exchange>()
const transcript=ref(true)
const omitted=ref<string[]>([])
const sources=computed(()=>references(props.book,target.value))
const chosen=computed(()=>sources.value.filter(s=>!omitted.value.includes(s.key)))
const recent=computed(()=>conversation.value.filter(m=>m.kind==='user'||m.kind==='reply').slice(-6))
const displayTarget=computed(()=>labelOf(props.book,target.value))
const tools={people:'协作成员',quotes:'引用范围',models:'对话模型',preview:'审阅写入内容',history:'历史对话'}
const examples=computed(()=>[
  ['构思转折','','为当前场景设计两个出乎意料又合情合理的转折。'],
  ['接写一段','续写','根据前文续写约 300 字，直接输出正文。'],
  ['审阅情节','审稿','检查本章的动机、时间线和叙述视角。']
])
const rooms=computed(()=>Object.entries(studio.rooms).filter(([,lines])=>lines.length).map(([id,lines])=>{
  const agents=studio.agents.filter(a=>id.split('_').includes(a.id))
  return {id,agents,lines,label:agents.map(a=>a.name).join('、')||lines.find(l=>l.kind!=='user')?.speaker||'历史对话',time:lines.at(-1)?.created||0}
}).sort((a,b)=>b.time-a.time))
const status=ref('')
let noticeTimer=0,alive=true
function say(text:string){
  status.value=text
  window.clearTimeout(noticeTimer)
  noticeTimer=window.setTimeout(()=>status.value='',3200)
}
function refreshView(focus=false) {
  nextTick(()=>{
    if(stream.value)stream.value.scrollTop=stream.value.scrollHeight
    if(focus)entry.value?.focus()
  })
}
function chooseTool(name:Tool){
  tool.value=tool.value===name?'':name
  reset.value=false;composing.value=false
  if(!tool.value)refreshView()
}
function attach(task?:AiTask){
  target.value={...task,prompt:task?.prompt||'',chapterId:task?.chapterId||props.chapterId}
  prompt.value=target.value.prompt
  omitted.value=omitted.value.filter(k=>k!=='selection')
}
function open(task?:AiTask,sendNow=false) {
  const previous=visible.value
  visible.value=true;emit('visible',true)
  if(running.value){
    if(task)say('上一轮还在生成。请等待本轮结束后重试。')
    return
  }
  if(task){
    attach(task);tool.value='';status.value=''
    if(sendNow)void send()
  }else if(!previous&&!prompt.value&&!tool.value)attach()
  refreshView(!sendNow&&!!task&&!running.value)
}
function close(){
  visible.value=false;emit('visible',false)
}
function showHistory(){
  open()
  if(!running.value){tool.value='history';reset.value=false}
}
function showMembers(){
 open()
 if(!running.value){tool.value='people';composing.value=false;reset.value=false}
}
defineExpose({open,close,history:showHistory,members:showMembers})
onBeforeUnmount(()=>{alive=false;stopping.value=true;window.clearTimeout(noticeTimer)})
watch(()=>props.chapterId,()=>{if(!running.value&&!prompt.value&&!tool.value)attach()})
watch(roomId,()=>{limit.value=40;retry.value=undefined;studio.team=members.value.slice();refreshView()})
function switchMember(partner:Partner){
  if(running.value)return
  if(members.value.includes(partner.id)){
    if(members.value.length===1)return say('至少保留一位协作成员。')
    members.value=members.value.filter(id=>id!==partner.id)
  }else members.value.push(partner.id)
}
function editPartner(agent?:Partner){
  composing.value=true
  editing.value=agent?.id||''
  candidate.value=agent?.name||''
  description.value=agent?.role||''
}
function savePartner(){
  const name=candidate.value.trim(),role=description.value.trim()
  if(!name||!role)return say('请填写成员名称和分工。')
  if(studio.agents.some(a=>a.name===name&&a.id!==editing.value))return say('已有同名成员。')
  const existing=studio.agents.find(a=>a.id===editing.value)
  if(existing)Object.assign(existing,{name,role})
  else {
    const id=uid()
    studio.agents.push({id,name,role,color:palette[studio.agents.length%palette.length]!})
    members.value=[...members.value,id]
  }
  composing.value=false
}
function clearRoom(){
  if(!reset.value){reset.value=true;return}
  delete studio.rooms[roomId.value]
  retry.value=undefined;reset.value=false;tool.value=''
}
function quote(key:string){
  omitted.value=omitted.value.includes(key)?omitted.value.filter(k=>k!==key):[...omitted.value,key]
}
function prepareExample(example:string[]){
  target.value={...target.value,action:example[1]}
  prompt.value=example[2]||''
  entry.value?.focus()
}
function enter(e:KeyboardEvent){
  if(e.key==='Enter'&&!e.isComposing&&!e.shiftKey){e.preventDefault();void send()}
}
async function send(){
  const text=prompt.value.trim()
  if(!text||running.value)return
  const task:AiTask={...target.value,prompt:text}
  if(!targetExists(props.book,task))return say('选段或章节已经变化，请重新选择。')
  const group=team.value.map(a=>({...a}))
  const model=activeModel.value
  if(!model)return say('写作模型暂不可用，请稍后重试。')
  const refs=chosen.value.map(s=>({...s}))
  const thread=transcript.value?recent.value.map(l=>l.speaker+' · '+brief(l.content,640)):[]
  const room=roomId.value
  if(!studio.rooms[room])studio.rooms[room]=[]
  const lines=studio.rooms[room]!
  const title=labelOf(props.book,task)
  const links=refs.map(s=>s.label)
  if(thread.length)links.push('同组对话')
  const push=(line:Exchange)=>{lines.push({...line,created:Date.now()});refreshView()}
  prompt.value='';stopping.value=false;tool.value='';retry.value=undefined;emit('busy',true)
  push({id:uid(),kind:'user',speaker:'我',color:'#bdaaff',content:text,title,references:links})
  try{
    for(const person of group){
      if(!alive||stopping.value)break
      running.value=person.name
      const base={id:uid(),speaker:person.name,color:person.color,title,task}
      const messages=assemble(props.book,task,person,refs,thread)
      const result=await request('chat',{modelId:model.id,messages})
      account.points=result.points
      if(!alive)return
      const content=String(result.text||'').trim()
      if(!content)throw Error('模型未返回可用文字。')
      push({...base,kind:'reply',content,cost:result.cost,model:model.name})
      thread.push(person.name+' · '+brief(content,1200))
    }
  }catch(e){
    if(!alive)return
    retry.value=task
    push({id:uid(),speaker:running.value,kind:'error',color:'#ffb4ae',content:(e as Error).message})
  }finally{
    if(alive){
      running.value=''
      emit('busy',false)
      attach()
      refreshView()
      if(!visible.value)emit('notify',retry.value?'生成失败，请打开 AI 协作查看详情。':'协作回复已保存在对话中。')
    }
  }
}
function review(line:Exchange,memo=false){
  const task=line.task||{prompt:'',chapterId:props.chapterId}
  preview.value=memo?{prompt:'',note:'备忘录',chapterId:props.chapterId}:{...task}
  proposed.value=line.suggestion||line.content
  draft.value=line
  chooseTool('preview')
}
const operation=computed(()=>{
  const t=preview.value
  if(!t)return ''
  if(isSelection(t))return t.action==='续写'?'接在选段后':'替换选段'
  if(t.note&&singleValues.includes(t.note))return '覆盖原内容'
  return '追加到末尾'
})
function apply(){
  const task=preview.value
  if(!task||!proposed.value.trim())return
  if(!targetExists(props.book,task))return say('原始内容已变化，请复制建议后手动编辑。')
  emit('apply',proposed.value.trim(),task)
  tool.value=''
  close()
}
async function copy(text:string){
  try{await navigator.clipboard.writeText(text);say('已复制')}
  catch{say('未获得剪贴板权限，请手动选择文字复制。')}
}
</script>
<template>
<Teleport to="body">
 <div v-if="visible&&expanded" class="cx-mask" @click="expanded=false"></div>
 <Transition name="cx-rise">
 <div v-if="visible" class="cx" :class="{full:expanded}" role="dialog" aria-label="AI 协作" @keydown.esc.stop="tool?chooseTool(''):close()">
  <header>
   <span class="mark"><Sparkles :size="18"/></span>
   <b>AI 协作</b>
   <button class="mode" @click="chooseTool('models')" :disabled="!!running">{{activeModel?.name||'暂无模型'}}<ChevronDown/></button>
   <span class="space"></span>
   <button title="历史对话" :disabled="!!running" @click="chooseTool('history')"><History/></button>
   <button class="screen" :title="expanded?'恢复窗口':'展开窗口'" @click="expanded=!expanded"><Minimize2 v-if="expanded"/><Maximize2 v-else/></button>
   <button title="收起 AI 协作" @click="close"><X/></button>
  </header>
  <div v-if="tool" class="subhead"><button aria-label="返回对话" @click="chooseTool('')"><ChevronLeft/>{{ tools[tool] }}</button>
    <button v-if="tool==='history'&&conversation.length" class="red" @click="clearRoom"><Trash2/>{{reset?'确认清空当前对话':'清空当前对话'}}</button>
    <button v-else-if="tool==='people'&&!composing" class="plum" @click="editPartner()"><Plus/>添加成员</button>
  </div>
  <div v-if="tool==='people'" class="scroll pad">
   <form v-if="composing" @submit.prevent="savePartner">
    <label>成员名称<input v-model="candidate" maxlength="20" required placeholder="例如，推理顾问"></label>
    <label>角色与分工<textarea v-model="description" maxlength="1800" rows="7" required placeholder="擅长检查推理中的时间差、证据链和角色动机。"></textarea></label>
    <div class="row"><button type="button" @click="composing=false">取消</button><button class="violet" type="submit">保存成员</button></div>
   </form>
   <template v-else>
    <p class="explain">勾选成员自由组队。同组共享对话，成员按顺序发言，每人调用一次模型。</p>
    <div v-for="a in studio.agents" :key="a.id" :class="{on:members.includes(a.id)}" class="choice">
      <button class="item" :aria-pressed="members.includes(a.id)" @click="switchMember(a)"><span class="face" :style="{color:a.color}">{{a.name[0]}}</span><span>{{a.name}}<small>{{a.role}}</small></span><Check v-if="members.includes(a.id)"/></button>
      <button title="编辑角色" @click="editPartner(a)"><Settings2/></button>
    </div>
   </template>
  </div>
  <div v-else-if="tool==='quotes'" class="scroll pad">
    <p class="explain">本轮将引用下列已勾选的资料。{{noModel?'当前未选择模型。':'所选内容和本次指令会发送给当前模型。'}}</p>
    <button v-for="s in sources" :key="s.key" class="choice item" :class="{on:!omitted.includes(s.key)}" :aria-pressed="!omitted.includes(s.key)" @click="quote(s.key)" :disabled="s.key==='selection'">
      <BookOpen/><span>{{s.label}} · {{s.details.length}} 字<small>{{brief(s.details,72)}}</small></span><Check v-if="!omitted.includes(s.key)"/>
    </button>
    <button v-if="recent.length&&!noModel" class="choice item" :class="{on:transcript}" :aria-pressed="transcript" @click="transcript=!transcript"><History/><span>本组最近 {{recent.length}} 条消息</span><Check v-if="transcript"/></button>
  </div>
  <div v-else-if="tool==='history'" class="scroll pad">
   <p v-if="!rooms.length" class="explain">发送第一条消息后，可在这里找回各组对话。</p>
   <button v-for="r in rooms" :key="r.id" class="choice item" :class="{on:roomId===r.id}" @click="members=r.agents.map(a=>a.id);chooseTool('')" :disabled="!r.agents.length">
    <UsersRound/><span>{{r.label}} · {{r.lines.length}} 条<small>{{brief(r.lines.at(-1)?.content||'',80)}}</small></span><ChevronRight/>
   </button>
  </div>
  <div v-else-if="tool==='models'" class="scroll pad">
    <p class="explain">可用积分 {{account.points.toLocaleString()}}。{{noModel?'暂无可用模型。':'切换会同步更新默认写作模型。'}}</p>
    <button v-for="m in available" :key="m.id" class="choice item" :class="{on:m.id===activeModel?.id}" @click="prefs.chat=m.id;chooseTool('')"><Orbit/><span>{{m.name}}<small>{{m.provider}} · {{m.channel}} · {{m.rate}} 积分 / 千 tokens</small></span><Check v-if="m.id===activeModel?.id"/></button>
  </div>
  <div v-else-if="tool==='preview'&&preview" class="scroll pad review">
    <p class="explain">{{draft?.speaker}} <span>→</span> {{labelOf(book,preview)}} · {{operation}}</p>
    <div class="before" v-if="preview.original || operation==='覆盖原内容'"><small>原文</small>{{preview.original||targetText(book,preview)||'空白'}}</div>
    <label>写入内容<textarea v-model="proposed" rows="8"></textarea></label>
    <p v-if="!targetExists(book,preview)" class="red">原位置已变化，可复制建议后手动调整。</p>
  </div>
  <template v-else>
    <div class="rail">
     <button @click="chooseTool('people')" title="选择协作成员" :disabled="!!running">
      <span class="faces"><span class="face" v-for="a in team.slice(0,4)" :key="a.id" :style="{color:a.color}">{{a.name[0]}}</span></span>
      <span class="trim">{{team.length>1?team.length+' 人群聊':team[0]?.name}}</span><ChevronDown/>
     </button>
     <span class="space"></span>
     <button class="plum" @click="chooseTool('people')" :disabled="!!running"><UsersRound/>组队</button>
    </div>
    <div class="scroll thread" ref="stream" role="log" aria-live="polite">
     <div v-if="!conversation.length" class="welcome">
       <div class="aura"><Feather :size="37"/></div>
       <h3>{{noModel?'AI 共创':'一起推敲这个故事'}}</h3>
       <p>{{noModel?'暂无可用的写作模型，请稍后重试。':team.length>1?'每位成员都会读到前面成员的回复。':team[0]?.role}}</p>
       <div class="starts"><button v-for="(example,i) in examples" :key="example[0]" @click="prepareExample(example)"><component :is="[Lightbulb,Feather,ScanText][i]"/>{{example[0]}}</button></div>
     </div>
     <button v-if="conversation.length>limit" class="earlier" @click="limit+=40">查看更早消息</button>
     <article v-for="m in conversation.slice(-limit)" :key="m.id" :class="{mine:m.kind==='user',error:m.kind==='error'}">
      <div class="speaker" v-if="m.kind!=='user'"><span class="face" :style="{color:m.color}">{{m.speaker?.[0]}}</span><strong>{{m.speaker}}</strong><small>{{m.kind==='local'?'历史记录':m.model}} {{m.cost!=null?' · '+m.cost+' 积分':''}}</small></div>
      <small class="trace" v-else-if="m.title" :title="m.references?.join('、')">{{m.title}} {{m.references?.length?' · 引用 '+m.references.length+' 项':''}}</small>
      <div class="message">{{m.content}}</div>
      <div class="line-tools" v-if="m.kind!=='error'&&m.kind!=='user'">
        <button title="复制内容" @click="copy(m.suggestion||m.content)"><Clipboard/>复制</button>
        <button v-if="m.kind!=='local'" @click="review(m,true)"><Files/>存到备忘录</button>
        <button v-if="m.suggestion||m.kind==='reply'&&!readOnly.includes(m.task?.action||'')" class="plum" @click="review(m)" :disabled="!!running"><ArrowUpRight/>预览写入</button>
      </div>
      <button v-if="m.kind==='error'&&retry&&conversation.at(-1)===m" class="plum" @click="attach(retry);refreshView(true)">重新编辑请求</button>
     </article>
     <div v-if="running" class="typing"><LoaderCircle/>{{running}} 正在构思…</div>
    </div>
    <footer>
      <div class="compose">
       <div class="aim">
        <button title="查看引用资料" @click="chooseTool('quotes')" :disabled="!!running"><Paperclip/>引用 {{chosen.length}}</button>
        <span class="trim" :title="displayTarget">{{target.action?target.action+' · ':''}}{{isSelection(target)?'选段 '+target.original!.length+' 字':displayTarget}}</span>
        <button v-if="target.note||target.action||target.original" title="取消当前任务" :disabled="!!running" @click="attach()"><X/></button>
       </div>
       <textarea ref="entry" v-model="prompt" rows="3" :disabled="!!running" maxlength="16000" @keydown="enter" aria-label="协作指令" :placeholder="noModel?'写作模型暂不可用':'说说你的想法，Shift + Enter 换行…'"></textarea>
       <div class="bottom">
        <small v-if="activeModel">{{team.length}} 次调用 · {{activeModel.rate}} 积分 / 千 tokens</small><small v-else>模型暂不可用</small>
        <button v-if="running&&team.length>1" class="stop" @click="stopping=true" :disabled="stopping"><Square/>{{stopping?'本条后停止':'停止后续'}}</button>
        <button v-else class="send" title="发送" :disabled="!prompt.trim()||!!running" @click="send"><LoaderCircle v-if="running"/><ArrowUp v-else/></button>
       </div>
      </div>
    </footer>
  </template>
  <div v-if="tool==='preview'&&preview" class="bar"><button @click="copy(proposed)"><Clipboard/>复制</button><button class="violet" :disabled="!targetExists(book,preview)||!proposed.trim()" @click="apply"><Feather/>{{operation}}</button></div>
  <div v-else-if="tool==='quotes'||tool==='people'&&!composing" class="bar">
    <small>{{tool==='quotes'?'已引用 '+chosen.length+' 项资料':'已选 '+members.length+' 人'}}</small>
    <button class="violet" @click="chooseTool('')"><Check/>完成</button>
  </div>
  <span v-if="status" class="notice" role="status">{{status}}</span>
 </div>
 </Transition>
</Teleport>
</template>
<style scoped src="./companion.css"></style>
