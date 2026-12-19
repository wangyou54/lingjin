<script setup lang="ts">
import {computed,onMounted,ref,watch} from 'vue'
import {Check,Compass,ImagePlus,LoaderCircle,MapPin,PencilLine,Plus,Upload,X} from 'lucide-vue-next'
import {generateImage,selected} from '../api'
import type {Book} from '../types'
import {changeRow,position,type Entry,type Point} from './codexLines'
const props=defineProps<{book:Book,entries:Entry[]}>()
const emit=defineEmits<{edit:[row?:Entry],notify:[text:string],busy:[busy:boolean]}>()
const canvas=ref<HTMLCanvasElement>()
const map=ref<HTMLElement>()
const focus=ref<number|null>(null)
const moving=ref<(Point&{line:number})>()
const failed=ref(false)
const artwork=ref('手绘古典地形图，苍青山脉、金色高线、幽蓝海洋与散落的城镇。')
const generating=ref(false)
const prompt=ref(false)
const model=computed(()=>selected('image'))
const image=computed(()=>props.book.studio.mapUrl||'')
const error=ref('')
watch(image,()=>failed.value=false)
function drag(e:PointerEvent,entry:Entry){
 if(e.button!==0)return
 ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
 moving.value={...position(entry),line:entry.line}
 focus.value=entry.line
}
function move(e:PointerEvent){
 if(!moving.value||!map.value)return
 const box=map.value.getBoundingClientRect()
 const pct=(value:number)=>Math.min(98,Math.max(2,Math.round(100*value)))
 moving.value.x=pct((e.clientX-box.left)/box.width)
 moving.value.y=pct((e.clientY-box.top)/box.height)
}
function commit(entry:Entry){
 const d=moving.value
 if(!d||entry.line!==d.line)return
 const values=entry.values.slice()
 values[2]=String(d.x);values[3]=String(d.y)
 props.book.notes['地图']=changeRow(props.book.notes['地图'],entry.line,values)
 moving.value=undefined
}
function point(entry:Entry){
 return moving.value?.line===entry.line?moving.value:position(entry)
}
async function createMap(){
 if(!model.value||generating.value)return
 error.value=''
 const layout=props.entries.map(e=>e.values[0]+'（'+position(e).x+'%, '+position(e).y+'%）'+(e.values[1]||'')).join('\n')
 generating.value=true;emit('busy',true)
 try{
   const url=await generateImage(artwork.value+' 图幅方形，俯视全图，不要文字、符号、标记、边框。世界设定：'+(props.book.notes.世界观||'').slice(0,660)+'\n按以下地点布局绘制地貌。每个坐标为距离左、上边缘的百分比：\n'+layout)
   const preview=new Image()
   preview.referrerPolicy='no-referrer'
   preview.src=url
   await preview.decode()
   props.book.studio.mapUrl=url;failed.value=false;prompt.value=false
   emit('notify','地图已生成，拖动标记可校准位置')
 }catch(e){error.value=e instanceof DOMException?'图片地址无法加载，已保留原底图。':(e as Error).message}
 finally{generating.value=false;emit('busy',false)}
}
async function upload(e:Event){
 const input=e.target as HTMLInputElement
 const file=input.files?.[0]
 input.value=''
 if(!file)return
 if(!/^image\/(png|jpeg|webp)$/.test(file.type)||file.size>6*1024*1024){emit('notify','请上传 6 MB 内的 PNG、JPG 或 WebP 图片');return}
 const loader=new FileReader()
 loader.onload=async()=>{
   const picture=new Image()
   picture.src=String(loader.result)
   try{
     await picture.decode()
     props.book.studio.mapUrl=String(loader.result)
     failed.value=false
     emit('notify','底图已替换')
   }catch{emit('notify','无法读取这张图片')}
 }
 loader.readAsDataURL(file)
}
// A fixed elevation field keeps land and contour lines aligned while dragging labels.
onMounted(()=>{
 const ctx=canvas.value?.getContext('2d')
 if(!ctx)return
 const size=800
 const pixels=ctx.createImageData(size,size)
 for(let y=0;y<size;y++){
   const v=(y/size-.5)*7
   for(let x=0;x<size;x++){
     const u=(x/size-.5)*7.3
     const a=u+.18*Math.cos(4*v+u)+.063*Math.sin(9*v-u)+.02*Math.sin(41*v+3*u)
     const b=v+.24*Math.cos(3*u-v)+.081*Math.sin(7*u+v)+.021*Math.sin(33*u+6*v)
     const h=.64-(a*a+b*b)*.082+.32*Math.sin(1.6*a+b)*Math.cos(2*b-a)+.15*Math.sin(4*a-2*b)+.08*Math.cos(4*b-a)
     const ink=h>0?Math.max(0,1-Math.abs(h*15-Math.round(h*15))*6):Math.max(0,1-Math.abs(h*9-Math.round(h*9))*7)*.36
     const coast=Math.abs(h)<.018?65:0
     const grain=((Math.sin(x*67+y*124)*43160)%1)*5
     const base=h>0? [37+h*23,63+h*26,74+h*24]:[16,22,41]
     for(let c=0;c<3;c++)pixels.data[4*(y*size+x)+c]=base[c]+grain+ink*24+coast
     pixels.data[4*(y*size+x)+3]=255
   }
 }
 ctx.putImageData(pixels,0,0)
})
</script>
<template>
<section class="globe">
 <div ref="map" class="globe-map" aria-label="故事地图">
  <canvas ref="canvas" width="800" height="800"></canvas>
  <img v-if="image&&!failed" :src="image" @error="failed=true" referrerpolicy="no-referrer" alt="世界地图底图" draggable="false">
  <span class="north"><b>北</b><Compass :size="35" :stroke-width="1.2"/></span>
  <button v-for="entry in entries" :key="entry.line" :class="{highlight:focus===entry.line}" class="site" :style="{left:point(entry).x+'%',top:point(entry).y+'%'}" @pointerdown="drag($event,entry)" @pointermove="move" @pointerup="commit(entry)" @pointercancel="moving=undefined" @focus="focus=entry.line" :title="entry.values[0]+' · '+(entry.values[1]||'移动标记')" @dblclick="emit('edit',entry)">
   <i></i><span :class="{rtl:point(entry).x>78,down:point(entry).y<12}">{{entry.values[0]}}</span>
  </button>
  <span v-if="!image||failed" class="legend">{{failed?'底图无法加载，显示示意图':'地形示意图'}}</span>
 </div>
 <div class="globe-details">
  <div class="tools">
   <button class="make" @click="prompt=true;error=''"><ImagePlus :size="16"/>AI 生成地图</button>
   <label><Upload :size="15"/>上传底图<input type="file" hidden accept="image/png,image/webp,image/jpeg" @change="upload" :disabled="generating"></label>
  </div>
  <p>建议使用方形底图。拖动标记，或点击地点设置百分比坐标。</p>
  <div class="listing">
   <button v-for="entry in entries" :key="entry.line" class="location" @mouseenter="focus=entry.line" :class="{highlight:focus===entry.line}" @click="emit('edit',entry)">
    <MapPin :size="17"/>
    <div><b>{{entry.values[0]}}</b><small>{{point(entry).x}}% · {{point(entry).y}}%</small><p v-if="entry.values[1]">{{entry.values[1]}}</p></div>
    <PencilLine :size="15"/>
   </button>
  </div>
  <button class="add-site" @click="emit('edit')"><Plus :size="16"/>新增地点</button>
 </div>
 <div class="map-modal" v-if="prompt" @click.self="!generating&&(prompt=false)" @keydown.esc.stop="!generating&&(prompt=false)">
  <form @submit.prevent="createMap">
   <div><h3>生成地图底图</h3><button type="button" :disabled="generating" @click="prompt=false" aria-label="关闭"><X :size="19"/></button></div>
   <label>画面描述<textarea v-model="artwork" required maxlength="1000"></textarea></label>
   <p v-if="model">将根据世界观和 {{entries.length}} 个地点生成新底图，并替换当前底图。{{model.name}} · {{model.rate}} 积分 / 张</p>
   <p v-else>生图模型暂不可用，你可以直接上传地图。</p>
   <p class="warning" v-if="error">{{error}}</p>
   <button type="submit" class="make" :disabled="!model||generating"><LoaderCircle v-if="generating" :size="16"/><Check v-else :size="16"/>{{generating?'正在绘制…':'开始生成'}}</button>
  </form>
 </div>
</section>
</template>
<style scoped>
.globe{display:grid;grid-template-columns:minmax(0,1fr) minmax(270px,35%);gap:22px;max-width:1140px;margin:0 auto}
.globe-map{border:1px solid #ffffff18;border-radius:18px;position:relative;aspect-ratio:1;overflow:hidden;align-self:start;user-select:none;background:#121829}
.globe-map>canvas,.globe-map>img,.globe-map:after{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:fill}
.globe-map:after{content:'';pointer-events:none;background-image:linear-gradient(#d0f4ff0d 1px,transparent 1px),linear-gradient(90deg,#d0f4ff0d 1px,transparent 1px);background-size:10% 10%;box-shadow:inset 0 0 65px #04091a73}
.north,.legend{position:absolute;color:#d9d8ec;text-shadow:0 2px 8px #000;display:grid;justify-items:center;gap:4px;color:#fff;font-size:12px;pointer-events:none}
.north{top:4%;right:5%}.legend{left:4%;bottom:4%;background:#0006;padding:4px 8px;border-radius:5px}
.globe-map .site{position:absolute;z-index:1;width:28px;height:28px;transform:translate(-50%,-50%);cursor:grab;display:grid;place-items:center;touch-action:none}
.site i{width:13px;height:13px;border-radius:50%;border:2px solid white;box-shadow:0 0 0 5px #b185ff47,0 0 18px #b699ff;background:#9f7bff}
.site span{background:#19182cef;border:1px solid #ffffff2e;padding:5px 11px;border-radius:7px;color:#f3ebff;position:absolute;white-space:nowrap;transform:translateY(-30px);max-width:130px;overflow:hidden;text-overflow:ellipsis;font-size:13px}
.site span.rtl{right:2px}.site span.down{transform:translateY(32px)}.site.highlight{z-index:3}.site.highlight span,.site:hover span{background:#504071}.site.highlight i{background:#ffbe77;box-shadow:0 0 0 6px #95643770}
.globe-details{background:#161724;border:1px solid #ffffff15;border-radius:16px;padding:20px;align-self:start}
.tools,.tools label,.make,.location,.add-site,.map-modal form>div{display:flex;align-items:center;gap:9px}
.tools,.map-modal form>div{justify-content:space-between}.tools{flex-wrap:wrap}
.tools label,.make,.add-site{border-radius:9px;padding:11px 14px;font-size:13px;justify-content:center;cursor:pointer}
.tools label{background:#ffffff0b;color:#dbd9ec}.make{background:#8b6aee;color:white}
.make:hover,.tools label:hover{filter:brightness(1.15)}
p{color:#a7a6be;font-size:13px;line-height:1.7;margin-top:12px}
.listing{margin:14px 0;max-height:420px;overflow:auto}
.location{width:100%;padding:13px 10px;gap:12px;text-align:left;border-radius:9px;word-break:break-word}
.location svg{color:#baa3ff}.location svg:last-child{margin-left:auto;color:#a29eb8}.location small{margin-left:10px;color:#9c9db1}.location p{margin-top:4px}
.location.highlight{background:#ffffff09}.add-site{border:1px dashed #aa96fe66;color:#c5afff;width:100%}
.map-modal{position:fixed;inset:0;background:#060710b8;backdrop-filter:blur(12px);display:grid;place-items:center;z-index:65}
.map-modal form{width:min(450px,92vw);max-height:90dvh;overflow:auto;padding:25px;background:#1a1b29;border:1px solid #ffffff18;border-radius:16px}
.map-modal label,.map-modal textarea,.map-modal .make{display:block;width:100%;margin-top:20px}.map-modal textarea{margin-top:10px;border-radius:9px;border:1px solid #ffffff1f;padding:12px;background:#11111b;min-height:110px;resize:vertical;line-height:1.65}
.map-modal .warning{color:#ffaaa8}.map-modal .make{display:flex}
@media(max-width:760px){.globe{grid-template-columns:1fr}.globe-details{padding:16px}.tools label,.make{padding:10px}}
</style>
