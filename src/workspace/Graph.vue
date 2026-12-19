<script setup lang="ts">
import {computed,ref} from 'vue'
const props=defineProps<{notes:Record<string,string>}>()
const focus=ref('')
function lines(key:string){
 return (props.notes[key]||'').split('\n').map(r=>r.trim().replace(/^[-* ]+|^[|｜]|[|｜]$/g,'').split(/[|｜]/).map(v=>v.trim())).filter(r=>r[0]&&!['姓名','人物甲','人物A'].includes(r[0])&&!/^[-:]+$/.test(r[0]))
}
const people=computed(()=>lines('人物卡片'))
const links=computed(()=>lines('人物关系网').filter(r=>r[2]))
const nodes=computed(()=>{
 const list=[...new Set([...people.value.map(r=>r[0]),...links.value.flatMap(r=>[r[0],r[2]])])].filter(Boolean)
 const center=list.includes(focus.value)?focus.value:list[0]
 const names=[...new Set([center,...links.value.filter(r=>r.includes(center)).flatMap(r=>[r[0],r[2]]),...list])].filter(Boolean).slice(0,11)
 return names.map((name,i)=>{
  const t=(i-1)*2*Math.PI/(names.length-1)-Math.PI/2
  return {name,x:i?165+119*Math.cos(t):165,y:i?113+86*Math.sin(t):113}
 })
})
const edges=computed(()=>links.value.map(([a,label,b])=>({a:nodes.value.find(n=>n.name===a),b:nodes.value.find(n=>n.name===b),label})).filter(e=>e.a&&e.b))
</script>
<template>
<div class="network">
 <svg v-if="nodes.length" viewBox="0 0 330 228">
  <g v-for="(e,i) in edges" :key="i">
   <line :x1="e.a!.x" :x2="e.b!.x" :y1="e.a!.y" :y2="e.b!.y" stroke="#758fc7"/>
   <text :x="(e.a!.x+e.b!.x)/2" :y="(e.a!.y+e.b!.y)/2-4">{{e.label}}</text>
  </g>
  <g v-for="(n,i) in nodes" :key="n.name" :transform="'translate('+n.x+' '+n.y+')'" tabindex="0" role="button" @click="focus=n.name" @keydown.enter="focus=n.name">
   <circle r="14" :fill="i?'#233d59':'#55449b'" :stroke="i?'#79dec7':'#b7a6ff'"/>
   <text y="4">{{n.name.slice(0,5)}}</text>
  </g>
 </svg>
 <p v-if="nodes.length">{{people.find(r=>r[0]===nodes[0]?.name)?.slice(1).join(' · ')}}</p>
 <p v-else>在人物卡片中添加角色，再用「人物甲 | 关系 | 人物乙」连接他们。</p>
</div>
</template>
