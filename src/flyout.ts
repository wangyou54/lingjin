import {ref,nextTick,onBeforeUnmount,shallowRef,useId} from 'vue'

// The native top layer avoids clipping by scroll panes and keeps menus inside modal dialogs.
export function useFlyout(minWidth:number,alignEnd=false){
 const anchor=ref<HTMLElement>(),panel=ref<HTMLElement>()
 const open=ref(false),host=shallowRef<HTMLElement>(document.body),id='fly-'+useId()
 function position(){
  const box=anchor.value?.getBoundingClientRect(),p=panel.value
  if(!box||!p||!open.value)return
  const edge=10,gap=7,w=window.innerWidth,vh=window.visualViewport?.height||window.innerHeight
  if(!box.width||box.bottom<0||box.top>window.innerHeight){close();return}
  const width=Math.min(Math.max(minWidth,box.width),w-2*edge)
  const below=vh-box.bottom-gap-edge,above=box.top-gap-edge
  p.style.width=width+'px'
  p.style.left=Math.max(edge,Math.min(w-width-edge,alignEnd?box.right-width:box.left))+'px'
  p.style.maxHeight=Math.max(80,Math.min(360,Math.max(above,below)))+'px'
  const up=p.offsetHeight>below&&above>below
  p.style.top=Math.max(edge,up?box.top-gap-p.offsetHeight:box.bottom+gap)+'px'
  p.style.transformOrigin=up?'bottom':'top'
 }
 function outside(e:Event){
  const el=e.target as Node
  if(!anchor.value?.contains(el)&&!panel.value?.contains(el))close()
 }
 function esc(e:KeyboardEvent){
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true)}
 }
 function close(focus=false){
  if(!open.value)return
  open.value=false
  document.removeEventListener('pointerdown',outside,true)
  document.removeEventListener('focusin',outside,true)
  document.removeEventListener('keydown',esc,true)
  window.removeEventListener('resize',position)
  window.removeEventListener('scroll',position,true)
  window.visualViewport?.removeEventListener('resize',position)
  observer?.disconnect()
  if(focus)anchor.value?.focus({preventScroll:true})
 }
 let observer:ResizeObserver|undefined
 async function show(){
  if(!anchor.value||open.value)return
  host.value=anchor.value.closest('dialog')||document.body
  open.value=true
  await nextTick()
  if(!panel.value||!open.value)return
  panel.value.showPopover?.()
  position()
  observer=new ResizeObserver(position)
  observer.observe(panel.value)
  document.addEventListener('pointerdown',outside,true)
  document.addEventListener('focusin',outside,true)
  document.addEventListener('keydown',esc,true)
  window.addEventListener('resize',position)
  window.addEventListener('scroll',position,true)
  window.visualViewport?.addEventListener('resize',position)
 }
 onBeforeUnmount(()=>close())
 return {anchor,panel,host,id,open,close,show}
}
