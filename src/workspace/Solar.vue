<script setup lang="ts">
// Stable positions avoid repainting the star field while typing.
const points=Array.from({length:1150},(_,i)=>({
 x:Math.abs(Math.sin(i*12.9898)*43758.5453)%1600,
 y:Math.abs(Math.sin(i*78.233)*12417.34)%1000,
 r:i%43===0?1.7:i%9===0?1:.55
}))
</script>
<template>
<svg class="solar" aria-hidden="true" viewBox="0 0 1600 1000" preserveAspectRatio="none">
 <defs>
  <radialGradient id="dust"><stop stop-color="#6b97a7" stop-opacity=".4"/><stop offset="1" stop-color="#375873" stop-opacity="0"/></radialGradient>
  <radialGradient id="sunlight"><stop stop-color="#fff6ce"/><stop offset=".24" stop-color="#ffb15d" stop-opacity=".9"/><stop offset=".47" stop-color="#d2623a" stop-opacity=".35"/><stop offset="1" stop-color="#ac614a" stop-opacity="0"/></radialGradient>
  <radialGradient id="sat" cx=".8" cy="1" r=".87"><stop stop-color="#fee2ae"/><stop offset=".3" stop-color="#b5918a"/><stop offset=".65" stop-color="#37465b"/><stop offset="1" stop-color="#0d1728"/></radialGradient>
  <radialGradient id="ocean" cx=".66" cy=".65" r=".68"><stop stop-color="#050e1f"/><stop offset=".71" stop-color="#0e2036"/><stop offset=".91" stop-color="#236489"/><stop offset=".974" stop-color="#7bc3d0"/><stop offset="1" stop-color="#ffdaaa"/></radialGradient>
  <linearGradient id="ice"><stop stop-color="#617388"/><stop offset=".33" stop-color="#eed6b9"/><stop offset=".78" stop-color="#ac9c89"/><stop offset="1" stop-color="#526881"/></linearGradient>
  <pattern id="haze" width="240" height="240" patternUnits="userSpaceOnUse"><rect width="240" height="240" filter="url(#noise)"/></pattern>
  <filter id="noise" x="0" y="0" width="100%" height="100%"><feTurbulence baseFrequency=".032" numOctaves="5" stitchTiles="stitch"/></filter>
 </defs>
 <ellipse cx="230" cy="530" rx="1100" ry="270" transform="rotate(-29 230 530)" fill="url(#dust)"/>
 <ellipse cx="1470" cy="510" rx="490" ry="840" fill="url(#dust)"/>
 <g v-once fill="#fff4dc"><circle v-for="(p,i) in points" :key="i" :cx="p.x" :cy="p.y" :r="p.r" :opacity=".25+(i%5)*.13"/></g>
 <g transform="rotate(-24 810 600)" fill="none" stroke="#e3caaa" stroke-opacity=".21">
  <ellipse v-for="n in 8" :key="n" cx="810" cy="600" :rx="470+n*102" :ry="130+n*57"/>
 </g>
 <svg x="-11%" y="9%" width="40%" height="51%" viewBox="-300 -220 600 440">
  <g transform="rotate(-23)">
   <ellipse rx="276" ry="48" fill="none" stroke="url(#ice)" stroke-width="18"/>
   <circle r="135" fill="url(#sat)"/>
   <circle r="135" fill="url(#haze)" opacity=".19" style="mix-blend-mode:soft-light"/>
   <g fill="none" stroke="url(#ice)">
    <path v-for="n in 18" :key="n" :d="'M-'+(206+n*5)+' 0a'+(206+n*5)+' '+(36+n*.9)+' 0 0 0 '+(412+n*10)+' 0'" :stroke-width="n===13||n===9?.5:3.1" :opacity="n<6?.25:n%2?.92:.65"/>
   </g>
  </g>
 </svg>
 <svg x="70%" y="1%" width="35%" height="49%" viewBox="-260 -260 520 520">
  <circle class="corona" r="260" fill="url(#sunlight)"/>
  <circle r="57" fill="#fff2b7" stroke="#ffda86" stroke-width="4"/>
  <circle r="56" fill="url(#haze)" opacity=".4" style="mix-blend-mode:overlay"/>
  <circle cx="88" cy="-51" r="16" fill="url(#sat)"/>
 </svg>
 <svg x="73%" y="54%" width="61%" height="98%" viewBox="-500 -500 1000 1000">
  <circle r="460" fill="url(#ocean)" stroke="#82cee2" stroke-width="2"/>
  <circle r="460" fill="url(#haze)" opacity=".4" style="mix-blend-mode:soft-light"/>
 </svg>
</svg>
</template>
