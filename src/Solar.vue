<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {LibraryBig,Feather,ChartNoAxesCombined,Sparkles} from 'lucide-vue-next'
import {surface,paintSun,rings} from './orbits'
import {prefs} from './api'

const props=defineProps<{paused?:boolean}>()
const emit=defineEmits<{go:[string]}>()
const area=ref<HTMLDivElement>(),canvas=ref<HTMLCanvasElement>()
const buttons:HTMLButtonElement[]=[]
const planets=[
 {name:'我的书架',key:'shelf',icon:LibraryBig,kind:'earth',d:306,a:2.24,r:42,color:'#83caff'},
 {name:'文风广场',key:'styles',icon:Feather,kind:'rose',d:382,a:4.02,r:34,color:'#d8a0fc'},
 {name:'AI 扫榜',key:'rank',icon:ChartNoAxesCombined,kind:'ice',d:306,a:5.46,r:30,color:'#74f1ff'},
 {name:'AI 创作台',key:'atelier',icon:Sparkles,kind:'saturn',d:382,a:1.195,r:45,color:'#ffd29e'},
 {name:'',key:'',kind:'red',d:185,a:3.64,r:14,color:'#ff9466'},
 {name:'',key:'',kind:'rock',d:125,a:-.55,r:9,color:'#d4dfff'},
 {name:'',key:'',kind:'rock',d:185,a:1.42,r:6,color:'#d4dfff'},
 {name:'',key:'',kind:'ice',d:476,a:3.24,r:11,color:'#849dff'},
 {name:'',key:'',kind:'rose',d:476,a:6.31,r:10,color:'#f0c6ff'},
]
let redraw=()=>{}
let cleanup=()=>{}
let frame=0,angle=0,start=0,drag=false,tilt=.427,baseY=0,over=-1
function down(e:PointerEvent){
 if((e.target as HTMLElement).closest('button'))return
 drag=true;start=e.clientX;baseY=e.clientY;area.value!.setPointerCapture(e.pointerId)
}
function move(e:PointerEvent){
 if(!drag)return
 angle+=(e.clientX-start)/430;start=e.clientX
 tilt=Math.max(.32,Math.min(.495,tilt+(e.clientY-baseY)/720));baseY=e.clientY;redraw()
}
function reset(){angle=0;tilt=.427;redraw()}
defineExpose({reset})
onMounted(()=>{
 const ctx=canvas.value!.getContext('2d')!
 const sun=surface('sun',1),textures=planets.map(p=>surface(p.kind,Math.cos(p.a)>0?-1:1))
 let last=0,t=0,prior=''
 let visible=true
 const motion=matchMedia('(prefers-reduced-motion: reduce)')
 redraw=()=>{
  if(!frame&&visible&&!document.hidden&&!props.paused)frame=requestAnimationFrame(draw)
 }
 function draw(now:number){
  frame=0
  if(!visible||document.hidden||props.paused)return
  const animate=prefs.motion&&!motion.matches&&!drag&&over===-1
  if(animate)redraw()
  if(animate&&now-last<39)return
  if(animate)t+=Math.min(50,now-last)/1000
  last=now
  const w=area.value!.clientWidth,h=area.value!.clientHeight,dpr=Math.min(2,window.devicePixelRatio*1.25)
  if(!w||!h)return
  const state=[w,h,dpr,angle,tilt,over,t].join(':')
  if(prior===state)return
  prior=state
  const scale=Math.min(w/900,h/448)
  if(canvas.value!.width!==Math.round(w*dpr)||canvas.value!.height!==Math.round(h*dpr)){
   canvas.value!.width=Math.round(w*dpr);canvas.value!.height=Math.round(h*dpr)
  }
  ctx.setTransform(dpr,0,0,dpr,0,0)
  ctx.clearRect(0,0,w,h)
  ctx.translate(w*.5,h*.465);ctx.scale(scale,scale)
  const rot=-.155
  ctx.save();ctx.rotate(rot)
  ;[125,185,242,306,382,476,556].forEach((r,i)=>{
   ctx.beginPath();ctx.ellipse(0,0,r,r*tilt,0,0,2*Math.PI)
   ctx.setLineDash(i===2?[2.1,5]:[])
   ctx.lineWidth=i===2?1.1:.94
   const alpha=[.44,.52,.53,.58,.46,.28,.14][i]
   const grad=ctx.createLinearGradient(0,-r*tilt,0,r*tilt)
   grad.addColorStop(0,'rgba(186,201,255,'+alpha*.52+')');grad.addColorStop(1,'rgba(206,211,255,'+alpha+')')
   ctx.strokeStyle=grad;ctx.stroke()
   ctx.setLineDash([])
   for(let j=0;j<3;j++){
    const a=i*4.01+j*2.9+.14*t*(1-i*.11)+angle
    const x=r*Math.cos(a),y=tilt*r*Math.sin(a)
    ctx.shadowBlur=9;ctx.shadowColor='#b4ceff';ctx.fillStyle=j===1?'#fffffff0':'#d2caffaa'
    ctx.beginPath();ctx.arc(x,y,j===1?2.55:1.45,0,Math.PI*2);ctx.fill();ctx.shadowBlur=0
   }
  })
  ctx.restore()
  paintSun(ctx,0,0,55+Math.sin(t)*.6,sun)
  for(const [i,p] of planets.entries()){
    const a=p.a+angle+(i<4?Math.sin(t*.17)*.026:t*.036)
    const ax=Math.cos(a)*p.d,ay=Math.sin(a)*p.d*tilt
    const x=ax*Math.cos(rot)-ay*Math.sin(rot),y=ax*Math.sin(rot)+ay*Math.cos(rot)
    const r=p.r*(1+.09*Math.sin(a))*(over===i?1.08:1)
    const ring=p.kind==='saturn'
    if(ring)rings(ctx,x,y,r,false)
    ctx.shadowColor=p.color+'99';ctx.shadowBlur=scale*r*.44
    ctx.drawImage(textures[i],x-r,y-r,2*r,2*r);ctx.shadowBlur=0
    if(ring)rings(ctx,x,y,r,true)
    if(buttons[i]){
      const b=buttons[i]
      b.style.left=(w*.5+x*scale)+'px';b.style.top=(h*.465+y*scale)+'px'
      b.style.paddingTop=(scale*r*2+9)+'px'
      b.style.marginTop=(-r*scale)+'px'
    }
  }
 }
 const visibility=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;redraw()})
 const resize=new ResizeObserver(redraw)
 visibility.observe(area.value!)
 resize.observe(area.value!)
 watch(()=>[prefs.motion,props.paused],redraw)
 motion.addEventListener('change',redraw)
 document.addEventListener('visibilitychange',redraw)
 cleanup=()=>{
  cancelAnimationFrame(frame)
  resize.disconnect();visibility.disconnect()
  motion.removeEventListener('change',redraw)
  document.removeEventListener('visibilitychange',redraw)
 }
 redraw()
})
onBeforeUnmount(()=>cleanup())
</script>
<template>
 <div ref="area" class="solar" @pointerdown="down" @pointermove="move" @lostpointercapture="drag=false;redraw()" @dblclick="reset" title="拖动旋转星系，双击复位">
  <canvas ref="canvas"></canvas>
  <button v-for="(p,i) in planets.slice(0,4)" :key="p.kind" :ref="el=>buttons[i]=el as HTMLButtonElement" @mouseenter="over=i;redraw()" @mouseleave="over=-1;redraw()" @click="emit('go',p.key)" :title="p.name" :style="{'--starlight':p.color}">
   <span><component :is="p.icon" :size="15"/>{{p.name}}</span>
  </button>
  <button class="sun" title="AI 一键开书" aria-label="AI 一键开书" @click="emit('go','auto')"><span>AI 一键开书</span></button>
 </div>
</template>
<style scoped>
.solar{position:absolute;inset:10% 0 8% 36%;cursor:grab;touch-action:pan-y;user-select:none;mask-image:linear-gradient(90deg,transparent,#000 9%,#000 93%,transparent)}
.solar:active{cursor:grabbing}
canvas{width:100%;height:100%;position:absolute;top:0;left:0;mask-image:linear-gradient(180deg,transparent,#000 9%,#000 88%,transparent)}
button{position:absolute;padding:0;transform:translateX(-50%);outline-offset:3px}
button span{font-size:14px;font-weight:500;line-height:1.2;letter-spacing:.6px;display:flex;gap:7px;align-items:center;background:linear-gradient(120deg,#151a37cf,#11152fba);box-shadow:0 3px 16px #05071e4d;border:1px solid #afbcff44;border-radius:22px;padding:8px 15px;color:#fcfcff;white-space:nowrap;backdrop-filter:blur(12px);transition:.2s}
button svg{color:var(--starlight)}
button:hover span,button:focus-visible span{box-shadow:0 0 18px #8d9bff4d;border-color:var(--starlight);background:#232344e6}
.sun{width:11%;aspect-ratio:1;left:50%;top:46.5%;transform:translate(-50%,-50%)}
.sun span{position:absolute;left:50%;transform:translateX(-50%);top:115%;opacity:0;pointer-events:none}
.sun:hover span,.sun:focus-visible span{opacity:1}
@media(max-width:1100px){button span{font-size:12px;gap:5px;padding:6px 10px}}
@media(max-width:760px){.solar{inset:40% 0 3% 0} button span{font-size:11px;padding:5px 7px;gap:3px}button svg{width:12px}}
</style>
