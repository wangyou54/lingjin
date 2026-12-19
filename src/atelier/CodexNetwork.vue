<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {RotateCcw, Plus, ArrowRight, PencilLine} from 'lucide-vue-next'
import {tone,type Entry,type Point} from './codexLines'
const props=defineProps<{people:Entry[],links:Entry[]}>()
const emit=defineEmits<{edit:[row?:Entry]}>()
const names=computed(()=>[...new Set([...props.people.map(p=>p.values[0]),...props.links.flatMap(r=>[r.values[0],r.values[2]])].filter(Boolean))])
const stage=ref<HTMLElement>()
const selected=ref('')
const drag=ref<{name:string,x:number,y:number,moved:boolean}>()
const placed=ref(new Map<string,Point>())
const radius=computed(()=>Math.max(160,Math.ceil(names.value.length*23)))
const width=computed(()=>Math.max(620,radius.value*2+185))
const height=computed(()=>Math.max(440,radius.value*1.5+170))
const nodes=computed(()=>names.value.map((name,i)=>{
 const count=names.value.length
 const theta=(i/count)*Math.PI*2-Math.PI
 const pos=placed.value.get(name)||{
  x:width.value/2+(count===1?0:Math.cos(theta)*radius.value),
  y:height.value/2+(count<3?0:Math.sin(theta)*radius.value*.75)
 }
 return {name,...pos,caption:props.people.find(row=>row.values[0]===name)?.values[1]}
}))
const links=computed(()=>{
 const counters=new Map<string,number>()
 return props.links.flatMap(row=>{
   const [a,relation,b]=row.values
   const from=nodes.value.find(n=>n.name===a),to=nodes.value.find(n=>n.name===b)
   if(!from||!to||a===b)return []
   const key=[a,b].sort().join('\n')
   const index=counters.get(key)||0
   counters.set(key,index+1)
   const dx=to.x-from.x,dy=to.y-from.y
   const length=Math.hypot(dx,dy)||1
   const curve=(a<b?1:-1)*(index%2?1:-1)*(22+Math.floor(index/2)*86)
   const midX=(from.x+to.x)/2,midY=(from.y+to.y)/2
   const cx=midX+dy/length*curve,cy=midY-dx/length*curve
   return [{a,b,relation,row,x:(midX+cx)/2,y:(midY+cy)/2,path:'M'+from.x+' '+from.y+' Q'+cx+' '+cy+' '+to.x+' '+to.y}]
 })
})
const filtered=computed(()=>props.links.filter(row=>!selected.value||[row.values[0],row.values[2]].includes(selected.value)))
watch(names,v=>{if(!v.includes(selected.value))selected.value=''})
function reset(){
 selected.value=''
 placed.value.clear()
}
function start(e:PointerEvent,name:string){
 if(e.button!==0)return
 ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
 drag.value={name,x:e.clientX,y:e.clientY,moved:false}
}
function move(e:PointerEvent){
 const d=drag.value
 if(!d||!stage.value)return
 if(!d.moved&&Math.hypot(e.clientX-d.x,e.clientY-d.y)<5)return
 d.moved=true
 const box=stage.value.getBoundingClientRect()
 placed.value.set(d.name,{
   x:Math.max(58,Math.min(width.value-58,(e.clientX-box.left)*width.value/box.width)),
   y:Math.max(58,Math.min(height.value-58,(e.clientY-box.top)*height.value/box.height))
 })
}
function toggle(name:string){
 if(!drag.value?.moved)selected.value=selected.value===name?'':name
 drag.value=undefined
}
</script>
<template>
<div class="network">
 <div class="net-body">
  <div class="net-caption"><span>{{names.length}} 位人物 · {{links.length}} 条连线</span><button @click="reset"><RotateCcw :size="14"/>重置视图</button></div>
  <div class="net-scroll">
   <div class="net-stage" ref="stage" :style="{width:width+'px',height:height+'px'}">
    <svg :viewBox="'0 0 '+width+' '+height" aria-hidden="true">
      <ellipse v-for="n in 3" :key="n" :cx="width/2" :cy="height/2" :rx="radius*(n*.47)" :ry="radius*.75*n*.47" stroke="#ad98ff18" stroke-dasharray="3 6" fill="none"/>
      <path v-for="l in links" :key="l.row.line" :d="l.path" fill="none" :stroke="selected&&![l.a,l.b].includes(selected)?'#a890ff25':'#ac93ffac'" stroke-width="1.6"/>
    </svg>
    <button class="net-label" v-for="l in links" :key="l.row.line" :title="l.a+' · '+l.relation+' · '+l.b" :class="{fade:selected&&![l.a,l.b].includes(selected)}" :style="{left:l.x+'px',top:l.y+'px'}" @click="emit('edit',l.row)">{{l.relation}}</button>
    <button v-for="n in nodes" :key="n.name" class="net-person" :class="{active:selected===n.name}" :title="n.name" :style="{'--tone':tone(n.name),left:n.x+'px',top:n.y+'px'}" @pointerdown="start($event,n.name)" @pointermove="move" @pointercancel="drag=undefined" @click="toggle(n.name)">
     <span>{{n.name.slice(0,1)}}</span><b>{{n.name}}</b><small>{{n.caption}}</small>
    </button>
   </div>
  </div>
  <small>点击人物筛选关系，拖动调整视图</small>
 </div>
 <section class="net-index">
  <h3>{{selected?selected+'的关系':'全部关系'}}<button v-if="selected" @click="selected=''">显示全部</button></h3>
  <button v-for="row in filtered" :key="row.line" @click="emit('edit',row)" class="net-item"><span><b>{{row.values[0]}}</b><ArrowRight :size="14"/><b>{{row.values[2]||'待补充'}}</b></span><small>{{row.values[1]}}</small><PencilLine :size="15"/></button>
  <button @click="emit('edit')" class="net-add"><Plus :size="16"/>新增关系</button>
 </section>
</div>
</template>
<style scoped>
.network{display:grid;grid-template-columns:minmax(0,1fr) minmax(260px,28%);gap:18px}
.net-body,.net-index{border-radius:16px;border:1px solid #ffffff15;background:#161724;min-width:0}
.net-body{background:radial-gradient(ellipse at center,#29233e60,#11121d 74%),radial-gradient(#c7acff33 1px,transparent 1px) 0 0/20px 20px;overflow:hidden;text-align:center}
.net-body>small{display:block;padding:8px 0 17px;color:#9397b1}
.net-caption,.net-caption button,.net-index h3,.net-add,.net-item span{display:flex;align-items:center;gap:7px}
.net-caption,.net-index h3{justify-content:space-between}
.net-caption{padding:17px 20px 0;color:#b5b5ca;font-size:13px}
.net-scroll{overflow:auto;max-height:60dvh}
.net-stage{margin:auto;position:relative}
.net-stage>svg{width:100%;height:100%}
.net-person,.net-label{position:absolute;transform:translate(-50%,-50%)}
.net-person{touch-action:none;user-select:none;cursor:grab;display:flex;align-items:center;flex-direction:column;gap:5px;max-width:112px}
.net-person:active{cursor:grabbing}
.net-person span{display:grid;place-items:center;width:60px;height:60px;border-radius:50%;font:31px 'Ma Shan Zheng',serif;color:var(--tone);background:radial-gradient(circle at 32% 20%,color-mix(in srgb,var(--tone) 32%,#171928),#151621 90%);border:1px solid color-mix(in srgb,var(--tone) 68%,transparent);outline:1px solid #ffffff16;outline-offset:4px}
.net-person.active span,.net-person:hover span{box-shadow:0 0 30px color-mix(in srgb,var(--tone) 38%,transparent);outline-color:var(--tone)}
.net-person b,.net-person small,.net-label{max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.net-person b{margin-top:5px}
.net-person small,.net-item small{color:#9c9db1}
.net-label{font-size:12px;background:#29243d;border:1px solid #aa9bff4d;color:#cebaff;max-width:115px;padding:5px 11px;border-radius:18px}
.net-label:hover,.net-caption button:hover,.net-index button:hover{color:white}
.net-label.fade{opacity:.35}
.net-index{padding:18px;align-self:start;max-height:72dvh;overflow:auto}
.net-index h3{font-size:16px;word-break:break-word;margin-bottom:8px}
.net-index h3 button{color:#bca4ff;font-weight:400;font-size:12px;white-space:nowrap}
.net-item{display:grid;grid-template-columns:1fr auto;gap:7px;width:100%;text-align:left;border-bottom:1px solid #ffffff13;word-break:break-word;padding:15px 2px;color:#ddddeb}
.net-item>svg{grid-column:2;grid-row:1/3;align-self:center;color:#8d8ea4}
.net-item span svg{color:#a58bd8}
.net-add{justify-content:center;color:#b69dff;margin-top:16px;border-radius:9px;border:1px dashed #aa96fe66;background:#ae98ff0a;padding:12px;width:100%}
@media(max-width:900px){.network{grid-template-columns:1fr}.net-scroll{max-height:490px}}
</style>
