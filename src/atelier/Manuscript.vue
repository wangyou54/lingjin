<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,reactive,ref,watch} from 'vue'
import {AlignLeft,ArrowDown,ArrowUp,BookText,Check,ChevronDown,ChevronLeft,ChevronRight,Feather,ListTree,Maximize2,Minimize2,Plus,Redo2,Search,Sparkles,TextCursorInput,Type,Undo2,X} from 'lucide-vue-next'
import {lengthOf,uid} from '../library'
import {storageKey} from '../session'
import type {Book} from '../types'
import type {AiTask} from './schema'
import ChapterList from './ChapterList.vue'
import {caretPosition,tools,useEdits} from './manuscript'

const props=defineProps<{book:Book,chapterId:string}>()
const emit=defineEmits<{select:[id:string],ai:[task:AiTask],notify:[text:string]}>()
const shell=ref<HTMLElement>(),paper=ref<HTMLElement>(),body=ref<HTMLTextAreaElement>(),titleField=ref<HTMLInputElement>(),lookup=ref<HTMLInputElement>()
const panel=ref<'index'|'format'|'find'|'plan'|''>('')
const focused=ref(false)
const chapter=computed(()=>props.book.chapters.find(c=>c.id===props.chapterId)??props.book.chapters[0]!)
const number=computed(()=>props.book.chapters.indexOf(chapter.value))
const {assign,canUndo,canRedo,beforeInput,restore}=useEdits(chapter,body)
const writing=computed(()=>lengthOf(chapter.value.content))
const note=(label:string)=>label+'@'+chapter.value.id
const target=computed({
 get(){
   const n=Number(props.book.notes[note('目标字数')])
   const base=Number((props.book.notes['字数']||'').replace(/[,，](?=\d{3})/g,'').match(/每章[^\d]{0,10}([\d.]+)(万?)/)?.[1])
   return n>0?n:base>0?base:2000
 },
 set(value:number){if(Number.isSafeInteger(value)&&value>0)props.book.notes[note('目标字数')]=String(value)}
})
function setGoal(e:Event){
 const input=e.target as HTMLInputElement
 if(input.validity.valid&&input.value)target.value=Number(input.value)
 else emit('notify','请输入 1 到 1000000 之间的整数字数')
 input.value=String(target.value)
}
const styleKey=storageKey('atelier-typesetting')
const defaults={size:18,spacing:1.95,font:0,width:770}
const type=reactive({...defaults})
try{Object.assign(type,JSON.parse(localStorage.getItem(styleKey)||'{}'))}catch{/* Keep defaults if browser storage is unavailable. */}
const fonts=[
 {name:'现代黑体',value:'"PingFang SC","Microsoft YaHei",sans-serif'},
 {name:'经典宋体',value:'"Songti SC",STSong,SimSun,serif'},
 {name:'人文楷体',value:'"Kaiti SC",STKaiti,KaiTi,serif'}
]
const config=computed(()=>({
 '--ink-size':type.size+'px','--ink-leading':type.spacing,
 '--ink-face':fonts[type.font]?.value||fonts[0]!.value,'--ink-width':type.width+'px'
}))
watch(type,()=>{try{localStorage.setItem(styleKey,JSON.stringify(type))}catch{/* session only */}})
const keyword=ref(''),substitute=ref(''),match=ref(0)
const matches=computed(()=>{
 const seq:number[]=[]
 const text=chapter.value.content,k=keyword.value
 if(k&&panel.value==='find')for(let at=text.indexOf(k);at>=0;at=text.indexOf(k,at+k.length))seq.push(at)
 return seq
})
const selection=ref<{start:number,end:number,original:string,x:number,y:number,above:boolean}>()
const extended=ref(false),ribbon=ref<HTMLElement>()
const selectedCount=computed(()=>lengthOf(selection.value?.original||''))
let observer:ResizeObserver|undefined
let selectionTimer=0
function hideSelection(){
 clearTimeout(selectionTimer)
 selection.value=undefined;extended.value=false
}
function close(){
 panel.value='';hideSelection()
}
function toggle(name:typeof panel.value){
 hideSelection()
 panel.value=panel.value===name?'':name
 if(panel.value==='find')nextTick(()=>{lookup.value?.focus();lookup.value?.select()})
}
function choose(id:string){
 hideSelection()
 emit('select',id)
}
function add(){
 const next={id:uid(),title:'第'+(props.book.chapters.length+1)+'章',content:''}
 props.book.chapters.push(next)
 choose(next.id);close()
 nextTick(()=>{titleField.value?.focus();titleField.value?.setSelectionRange(next.title.length,next.title.length)})
}
function flip(delta:number){
 const c=props.book.chapters[number.value+delta]
 if(c){close();choose(c.id)}
}
function focusMode(){
 close();focused.value=!focused.value
}
function ai(task:AiTask){
 close();focused.value=false;emit('ai',task)
}
function continueWriting(){
 const id=chapter.value.id
 const content=chapter.value.content
 ai({chapterId:id,action:'续写',prompt:content.trim()?'承接本章最后一段，结合章纲、人物和伏笔续写约 500 字。直接给出可接在末尾的正文。':'根据作品设定和章纲，为这一章写一个能引起悬念的开场，约 500 字。直接给出正文。'})
}
function planAI(key:string){
 ai({note:note(key),chapterId:chapter.value.id,prompt:key==='章纲'?'结合现有设定，列出本章的场景、冲突、转折和结尾悬念。':'整理本章发生的关键事件、人物状态变化与待回收线索。'})
}
function adjustHeight(){
 const el=body.value
 if(!el)return
 const scroll=paper.value?.scrollTop||0
 el.style.height='0px'
 el.style.height=el.scrollHeight+2+'px'
 if(paper.value)paper.value.scrollTop=scroll
}
watch(()=>chapter.value.id,()=>{
 hideSelection();match.value=0
 if(paper.value)paper.value.scrollTop=0
},{flush:'post'})
watch([()=>chapter.value.content,config,focused],()=>{hideSelection();adjustHeight()},{flush:'post'})
function update(e:Event){chapter.value.content=(e.target as HTMLTextAreaElement).value}
function onTitle(e:Event){chapter.value.title=(e.target as HTMLInputElement).value}
function goTo(start:number,end:number,select=false){
 const area=body.value,viewport=paper.value
 if(!area||!viewport)return
 const pos=caretPosition(area,start)
 const clip=viewport.getBoundingClientRect()
 if(pos.y<clip.top+28||pos.y+pos.height>clip.bottom-35)
   viewport.scrollTop+=pos.y-clip.top-clip.height*.4
 if(select)area.focus({preventScroll:true})
 area.setSelectionRange(start,end)
}
function hit(delta=0,focus=true){
 const count=matches.value.length
 if(!count)return
 match.value=(match.value+delta+count)%count
 const start=matches.value[match.value]!
 goTo(start,start+keyword.value.length,focus)
}
watch(keyword,()=>{
 match.value=0
 if(matches.value.length)hit(0,false)
})
function replace(all=false){
 const n=matches.value.length
 if(!n)return
 const text=chapter.value.content,k=keyword.value
 const start=matches.value[Math.min(match.value,n-1)]!
 assign(all?text.split(k).join(substitute.value):text.slice(0,start)+substitute.value+text.slice(start+k.length))
 nextTick(()=>{
   if(all){match.value=0;emit('notify','已替换 '+n+' 处')}
   else{
     match.value=Math.max(0,matches.value.findIndex(i=>i>=start+substitute.value.length))
     if(matches.value.length)hit()
     else goTo(start,start+substitute.value.length,true)
   }
 })
}
function tidy(){
 const original=chapter.value.content
 const next=original.split('\n').map(line=>line.trim()?'　　'+line.trim():'').join('\n').replace(/\n{3,}/g,'\n\n')
 if(next!==original){assign(next);emit('notify','段首已缩进，连续空行已整理，可撤销')}
 else emit('notify','段落已对齐')
}
function showSelection(){
 const el=body.value
 const clip=paper.value?.getBoundingClientRect()
 if(!el||panel.value||!clip||document.activeElement!==el)return
 const start=el.selectionStart,end=el.selectionEnd
 const original=el.value.substring(start,end)
 if(!original.trim()){hideSelection();return}
 if(selection.value?.start===start&&selection.value.end===end&&selection.value.original===original)return
 const pos=caretPosition(el,end)
 const above=pos.y+116>clip.bottom
 const y=above?Math.min(pos.y-10,clip.bottom-5):Math.max(clip.top+5,pos.y+pos.height+10)
 const x=Math.round(Math.max(12,Math.min(pos.x-80,window.innerWidth-406)))
 selection.value={start,end,original,x,y,above}
 extended.value=false
}
function laterSelection(){
 clearTimeout(selectionTimer)
 selectionTimer=window.setTimeout(showSelection,70)
}
function applyTool(action:string,prompt:string){
 const sel=selection.value
 if(!sel)return
 if(sel.original.length>12000){emit('notify','一次最多处理 12000 个字符');return}
 const {start,end,original}=sel
 if(chapter.value.content.slice(start,end)!==original){hideSelection();return}
 ai({action,prompt,chapterId:chapter.value.id,original,start,end})
}
function outside(e:PointerEvent){
 const target=e.target as Element
 if(!ribbon.value?.contains(target))hideSelection()
 if(panel.value&&!target.closest('[data-ms-tray]')&&!target.closest('[data-ms-toggle]'))panel.value=''
}
function keyboard(e:KeyboardEvent){
 if(e.isComposing||!shell.value?.getClientRects().length||e.defaultPrevented)return
 const target=e.target as HTMLElement
 if(!shell.value.contains(target)&&target!==document.body)return
 if(e.key==='Escape'){
   if(panel.value||selection.value)close()
   else if(focused.value)focusMode()
   else return
   e.preventDefault()
 }
 if(!(e.ctrlKey||e.metaKey)||e.altKey)return
 const key=e.key.toLowerCase()
 if(key==='f'||key==='h'){
   e.preventDefault()
   if(panel.value!=='find')toggle('find')
   else lookup.value?.select()
 }else if(target===body.value&&(key==='z'||key==='y')){
   e.preventDefault();restore(key==='y'||e.shiftKey)
 }
}
onMounted(()=>{
 observer=new ResizeObserver(adjustHeight)
 if(paper.value)observer.observe(paper.value)
 document.addEventListener('pointerdown',outside)
 document.addEventListener('keydown',keyboard)
 window.addEventListener('resize',hideSelection)
 adjustHeight()
})
onBeforeUnmount(()=>{
 observer?.disconnect()
 document.removeEventListener('pointerdown',outside)
 document.removeEventListener('keydown',keyboard)
 window.removeEventListener('resize',hideSelection)
 clearTimeout(selectionTimer)
})
</script>
<template>
<section ref="shell" class="manuscript" :class="{quiet:focused}" :style="config" aria-label="正文编辑">
 <div class="toolbar" role="toolbar" aria-label="正文工具栏" data-ms-toggle>
  <div class="cluster">
   <button class="tag" aria-label="章节目录" :aria-expanded="panel==='index'" :class="{on:panel==='index'}" @click="toggle('index')"><ListTree/><span>目录</span><ChevronDown class="tiny"/></button>
   <button aria-label="新建章节" title="新建章节" @click="add"><Plus/></button>
  </div>
  <div class="cluster middle">
   <button title="撤销 (Ctrl+Z)" aria-label="撤销" :disabled="!canUndo" @click="restore()"><Undo2/></button>
   <button title="重做 (Ctrl+Y)" aria-label="重做" :disabled="!canRedo" @click="restore(true)"><Redo2/></button>
   <i></i>
   <button class="desktop" title="整理段落缩进与空行" aria-label="整理段落" @click="tidy"><AlignLeft/></button>
   <button title="排版偏好" aria-label="排版偏好" :class="{on:panel==='format'}" @click="toggle('format')"><Type/></button>
   <button title="查找替换 (Ctrl+F)" aria-label="查找替换" :class="{on:panel==='find'}" @click="toggle('find')"><Search/></button>
   <i></i>
   <button :title="focused?'退出专注 (Esc)':'专注模式'" :aria-label="focused?'退出专注':'专注模式'" @click="focusMode"><Minimize2 v-if="focused"/><Maximize2 v-else/></button>
  </div>
  <div class="cluster end">
   <button class="tag" aria-label="章节计划" title="章纲、目标与记录" :class="{on:panel==='plan'}" @click="toggle('plan')"><BookText/><span>章节计划</span></button>
   <button class="assist" :aria-label="writing?'AI 续写':'AI 起笔'" @click="continueWriting"><Sparkles/><span>{{writing?'AI 续写':'AI 起笔'}}</span></button>
  </div>

  <div v-if="panel" class="tray" :class="'tray-'+panel" data-ms-tray>
   <ChapterList v-if="panel==='index'" :book="book" :chapter-id="chapter.id" @select="choose" @add="add" @notify="emit('notify',$event)" @close="close"/>
   <div v-else-if="panel==='format'" class="sheet format">
    <div class="label"><strong>排版偏好</strong><button title="关闭排版偏好" @click="close"><X/></button></div>
    <div class="fonts"><button v-for="(face,i) in fonts" :key="face.name" :style="{fontFamily:face.value}" :class="{on:type.font===i}" @click="type.font=i">{{face.name}}</button></div>
    <label>字号<input v-model.number="type.size" type="range" min="14" max="30"><small>{{type.size}} px</small></label>
    <label>行距<input v-model.number="type.spacing" type="range" min="1.4" max="2.6" step=".05"><small>{{type.spacing}} 倍</small></label>
    <label class="pagewidth">版心<input v-model.number="type.width" type="range" min="520" max="1060" step="10"><small>{{type.width}} px</small></label>
    <div class="label"><button @click="tidy"><AlignLeft/>整理段落</button><button @click="Object.assign(type,defaults)">恢复默认</button></div>
   </div>
   <div v-else-if="panel==='find'" class="sheet find">
    <div class="label"><strong>查找替换</strong><button title="关闭查找" @click="close"><X/></button></div>
    <div class="search"><input ref="lookup" v-model="keyword" aria-label="查找内容" placeholder="在本章中查找" @keydown.enter.prevent="hit($event.shiftKey?-1:0)"><small>{{matches.length?Math.min(match+1,matches.length):0}} / {{matches.length}}</small><button title="上一处" :disabled="!matches.length" @click="hit(-1)"><ArrowUp/></button><button title="下一处" :disabled="!matches.length" @click="hit(1)"><ArrowDown/></button></div>
    <div class="search"><TextCursorInput :size="16"/><input v-model="substitute" aria-label="替换内容" placeholder="替换为" @keydown.enter.prevent="replace()"></div>
    <div class="label"><button :disabled="!matches.length" @click="replace()">替换此处</button><button class="on" :disabled="!matches.length" @click="replace(true)">全部替换</button></div>
   </div>
   <div v-else class="sheet plan">
    <div class="label"><strong>章节计划</strong><button title="关闭章节计划" @click="close"><X/></button></div>
    <label class="label">目标字数 <input aria-label="本章目标字数" type="number" :value="target" min="1" max="1000000" @change="setGoal"></label>
    <div v-for="k in ['章纲','逐章记录']" :key="note(k)">
     <div class="label"><label :for="'ms-'+k">{{k}}</label><button @click="planAI(k)"><Sparkles/>{{k==='章纲'?'拟定章纲':'总结本章'}}</button></div>
     <textarea :id="'ms-'+k" v-model="book.notes[note(k)]" rows="4" :placeholder="k==='章纲'?'写下本章的转折和结尾悬念…':'记录关键事件、人物变化与线索…'"></textarea>
    </div>
   </div>
  </div>
 </div>

 <div ref="paper" class="scroller" @scroll="hideSelection">
  <article class="pagebody">
   <div class="chapter-mark"><Feather :size="15"/><span>CHAPTER {{String(number+1).padStart(2,'0')}}</span><i></i></div>
   <input ref="titleField" data-testid="chapter-title" aria-label="章节标题" :value="chapter.title" placeholder="写下章名" maxlength="120" @input="onTitle" @keydown.enter.prevent="body?.focus()">
   <textarea ref="body" data-testid="manuscript-text" aria-label="正文" placeholder="从一个画面、一句对白开始……" :value="chapter.content" spellcheck="false" @beforeinput="beforeInput" @input="update" @select="laterSelection" @pointerup="laterSelection" @keyup="laterSelection"></textarea>
  </article>
 </div>

 <div class="summary">
  <div class="metrics">
   <button title="修改章节目标" data-ms-toggle @click="toggle('plan')">
    <span class="meter"><span :style="{width:Math.min(100,100*writing/target)+'%'}"></span></span>
    <Check v-if="writing>=target" :size="14"/><span><b>{{writing.toLocaleString()}}</b> / {{target.toLocaleString()}} 字</span>
   </button>
   <span class="selection" v-if="selectedCount">选中 {{selectedCount}} 字</span>
  </div>
  <div class="paging"><button title="上一章" aria-label="上一章" :disabled="number===0" @click="flip(-1)"><ChevronLeft/><span>上一章</span></button><span>{{number+1}} / {{book.chapters.length}}</span><button v-if="number+1<book.chapters.length" title="下一章" aria-label="下一章" @click="flip(1)"><span>下一章</span><ChevronRight/></button><button v-else title="新增下一章" aria-label="新增下一章" @click="add"><span>新建下一章</span><Plus/></button></div>
 </div>

 <div v-if="selection" ref="ribbon" class="ribbon" :class="{above:selection.above}" :style="{left:selection.x+'px',top:selection.y+'px'}" role="toolbar" aria-label="选段工具" @mousedown.prevent>
  <Sparkles :size="16"/>
  <button v-for="[label,instruction] in tools.slice(0,5)" :key="label" @click="applyTool(label,instruction)">{{label}}</button>
  <button :class="{on:extended}" @click="extended=!extended">更多<ChevronDown/></button>
  <template v-if="extended"><hr><button v-for="[label,instruction] in tools.slice(5)" :key="label" @click="applyTool(label,instruction)">{{label}}</button></template>
 </div>
</section>
</template>
<style scoped src="./manuscript.css"></style>
