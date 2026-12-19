import { computed, nextTick, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { Book } from '../types'
export type Chapter = Book['chapters'][number]

type Snapshot = { text:string, start:number, end:number }
type Stack = { undos: Snapshot[], redos: Snapshot[], time:number }

// Keep one bounded edit stack per chapter. Changes applied by other views or by an
// assistant have their own history entry, independent of native textarea history.
export function useEdits(chapter:ComputedRef<Chapter>, area:Ref<HTMLTextAreaElement|undefined>) {
 const stacks = new Map<string,Stack>()
 let input:Snapshot|undefined
 let restoring=false
 const revision=ref(0)
 function history(){
   const id=chapter.value.id
   if(!stacks.has(id)){
     if(stacks.size>=18)stacks.delete(stacks.keys().next().value!)
     stacks.set(id,{undos:[],redos:[],time:0})
   }
   return stacks.get(id)!
 }
 const canUndo=computed(()=>{void revision.value;return !!history().undos.length})
 const canRedo=computed(()=>{void revision.value;return !!history().redos.length})
 const snap=(text=chapter.value.content)=>({text,start:area.value?.selectionStart??0,end:area.value?.selectionEnd??0})
 function capture(){input=snap()}
 watch(()=>[chapter.value.id,chapter.value.content] as const,([id,text],[oldId,before])=>{
   revision.value++
   const native=input
   input=undefined
   if(id!==oldId||text===before||restoring)return
   const h=history()
   const typing=!!native&&native.text===before
   if(!typing || !h.time || Date.now()-h.time>800 || h.redos.length){
     h.undos.push(typing?native:snap(before))
     const max=Math.max(2,Math.min(80,Math.floor(2_000_000/Math.max(1,before.length))))
     if(h.undos.length>max)h.undos.splice(0,h.undos.length-max)
   }
   h.redos.length=0
   h.time=typing?Date.now():0
 },{flush:'sync'})
 function assign(text:string){ input=undefined;chapter.value.content=text }
 function restore(redo=false){
   const h=history()
   const state=(redo?h.redos:h.undos).pop()
   if(!state)return
   ;(redo?h.undos:h.redos).push(snap())
   h.time=0;restoring=true;assign(state.text);restoring=false
   nextTick(()=>{
     area.value?.focus({preventScroll:true})
     area.value?.setSelectionRange(state.start,state.end)
   })
 }
 function beforeInput(e:Event){
   const kind=(e as InputEvent).inputType
   if(kind==='historyUndo'||kind==='historyRedo'){
     e.preventDefault();restore(kind==='historyRedo')
   }else capture()
 }
 return {assign,restore,beforeInput,canUndo,canRedo}
}

// Mirror the textarea's actual line metrics so a multiline selection can anchor
// an inline toolbar across fonts, zoom levels, long paragraphs and CJK text.
export function caretPosition(el:HTMLTextAreaElement,offset:number){
 const style=getComputedStyle(el)
 const bounds=el.getBoundingClientRect()
 const mirror=document.createElement('div')
 Object.assign(mirror.style,{
   position:'fixed',visibility:'hidden',pointerEvents:'none',top:0,left:0,
   width:el.clientWidth+'px',whiteSpace:'pre-wrap',overflowWrap:'break-word',
   font:style.font,fontFamily:style.fontFamily,fontSize:style.fontSize,lineHeight:style.lineHeight,
   letterSpacing:style.letterSpacing,wordSpacing:style.wordSpacing,wordBreak:style.wordBreak,
   padding:style.padding,tabSize:style.tabSize
 })
 const marker=document.createElement('span')
 marker.textContent=el.value.slice(offset,offset+1)==='\n'?'​':el.value.slice(offset,offset+1)||'​'
 mirror.append(document.createTextNode(el.value.slice(0,offset)),marker,document.createTextNode(el.value.slice(offset+1,offset+200)))
 document.body.appendChild(mirror)
 const x=bounds.left+marker.offsetLeft-el.scrollLeft
 const y=bounds.top+marker.offsetTop-el.scrollTop
 const height=marker.offsetHeight
 mirror.remove()
 return {x,y,height}
}

export const tools=[
 ['润色','保留情节、语义与人称，调整句式节奏，精炼用词。'],
 ['续写','接着选中段落的发展自然续写一小段，不要复述选段。'],
 ['扩写','保持人物和情节不变，补写可感知的动作与细节。'],
 ['缩写','精简到约一半篇幅，保留重要情节与情感转折。'],
 ['去痕','减少机械的转折、模板化感叹和重复修辞，用准确的动作和细节表达。'],
 ['纠错','仅修正错字、语病和标点错误，保持内容和原有文风。'],
 ['审稿','具体说明选段的叙事节奏、动机和逻辑问题，给出修改建议。'],
 ['对白优化','让对话贴合人物身份、语气和潜台词，尽量避免直接解释。'],
 ['转换视角','在第一人称与第三人称之间转换，保持人物认知边界。'],
 ['检查伏笔','联系现有设定，检查线索衔接、伏笔和可能的前后矛盾。']
] as const
