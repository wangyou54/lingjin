<script setup lang="ts">
const planets=[
 {orbit:53,angle:153,size:4,tone:'#e1c9b4'},
 {orbit:79,angle:340,size:7,tone:'#ffb55e'},
 {orbit:112,angle:36,size:10,tone:'#50b6fc'},
 {orbit:139,angle:202,size:6,tone:'#e27a46'},
 {orbit:170,angle:134,size:22,tone:'#d99569'},
 {orbit:206,angle:345,size:18,tone:'#ffd495'},
 {orbit:249,angle:32,size:10,tone:'#8cdbeb'},
 {orbit:290,angle:215,size:12,tone:'#4080ed'}
].map(p=>{
 const a=p.angle*Math.PI/180
 const x=p.orbit*Math.cos(a),y=p.orbit*.28*Math.sin(a)
 return {...p,x,y,light:Math.atan2(y,x)*180/Math.PI}
})
const stars=Array.from({length:185},(_,i)=>({
 x:(Math.sin(17*i)*2537)%340,y:(Math.cos(11*i)*1351)%103,r:i%11===0?1.2:.6
}))
</script>
<template>
<svg class="solar" viewBox="-270 -90 540 180" aria-hidden="true">
 <defs>
  <radialGradient id="corona">
   <stop stop-color="#fffad0"/><stop offset=".29" stop-color="#ffad37"/>
   <stop offset=".39" stop-color="#ff7c16" stop-opacity=".7"/><stop offset=".65" stop-color="#e8581b" stop-opacity=".2"/><stop offset="1" stop-color="#fa5a12" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="core" cx=".45" cy=".45" r=".57">
   <stop stop-color="#fffbd4"/><stop offset=".65" stop-color="#ffcf55"/><stop offset=".93" stop-color="#ff9131"/><stop offset="1" stop-color="#fff9b7"/>
  </radialGradient>
  <radialGradient id="shadow" cx=".01" cy=".5" r=".94">
   <stop stop-color="#fffff6" stop-opacity=".8"/><stop offset=".35" stop-color="#ffdfbd" stop-opacity=".1"/><stop offset=".75" stop-color="#130e21" stop-opacity=".79"/><stop offset="1" stop-color="#080c1c" stop-opacity=".97"/>
  </radialGradient>
  <filter id="granules"><feTurbulence baseFrequency=".25" numOctaves="4" seed="4"/><feComposite in2="SourceGraphic" operator="in"/></filter>
 </defs>
 <circle v-for="(s,i) in stars" :key="i" :cx="s.x" :cy="s.y" :r="s.r" fill="#fff" :opacity=".25+i%6*.12"/>
 <g transform="rotate(-9)">
  <ellipse v-for="p in planets" :key="p.orbit" :rx="p.orbit" :ry="p.orbit*.28" stroke="#e0cdf5" stroke-opacity=".32" fill="none" stroke-width=".8"/>
  <circle r="107" fill="url(#corona)" class="corona"/>
  <circle r="35" fill="url(#core)"/>
  <circle r="35" filter="url(#granules)" opacity=".55" style="mix-blend-mode:overlay"/>
  <circle r="35" fill="none" stroke="#ffe89f" stroke-width="1.4"/>
  <g v-for="(p,i) in planets" :key="i" :transform="'translate('+p.x+' '+p.y+')'">
   <ellipse v-if="i===5" rx="34" ry="7" fill="none" stroke="#c9ac83" stroke-width="5"/>
   <circle :r="p.size" :fill="p.tone"/>
   <path v-if="i===4" d="M-18 -10Q0 -2 18 -10M-21 -2Q0 5 21 -2M-19 8Q0 16 19 8" stroke="#ffe2b7" stroke-width="4" fill="none"/>
   <path v-if="i===2" d="M-8 -4L-4 -8 0 -6 -2 -1 3 1 0 7 -4 1Z" fill="#b8d9ae"/>
   <circle :r="p.size" fill="url(#shadow)" :transform="'rotate('+p.light+')'"/>
   <path v-if="i===5" d="M-34 0a34 7 0 0 0 68 0" stroke="#e4c796" stroke-width="4" fill="none"/>
  </g>
 </g>
</svg>
</template>
