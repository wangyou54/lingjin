<script setup lang="ts">
import {ref,computed} from 'vue'
import {Feather,Sparkles,BookOpen,ArrowUpRight,X,Trash2} from 'lucide-vue-next'
import {styles,saveStyle} from './library'
import type {Style} from './types'
import {selected,askAI} from './api'
const emit=defineEmits<{apply:[text:string]}>()
const visible=ref(false),form=ref({name:'',genre:'自定义',description:'',example:''})
const list=styles
const sample=ref(''),busy=ref(false),error=ref(''),del=ref<Style>()
function create(){sample.value='';error.value='';visible.value=true;form.value={name:'',genre:'自定义',description:'',example:''}}
async function save(){
 const s=form.value
 if(!s.name.trim()||!s.description.trim()){error.value='请填写风格名称与风格描述。';return}
 if(styles.value.some(it=>it.name===s.name.trim())){error.value='同名文风已存在，请换一个名字。';return}
 busy.value=true;error.value=''
 try{await saveStyle({...s,name:s.name.trim(),custom:true});visible.value=false}
 catch(e){error.value=(e as Error).message}finally{busy.value=false}
}
async function analyze(){
 if(!sample.value.trim()){error.value='请先粘贴一段样文。';return}
 busy.value=true;error.value=''
 try{
  form.value.description=await askAI('分析下方样文，从叙述视角、长短句、用词、留白、感官细节、对话比例等方面提炼可迁移的中文写作指令，限制在250字以内，不保留任何原有人名、地名、原句或具体情节。只给出指令。\n样文：\n'+sample.value)
 }catch(e){error.value=(e as Error).message}finally{busy.value=false}
}
async function example(){
 busy.value=true;error.value=''
 try{form.value.example=await askAI('用以下文风写一段约80字的原创小说片段，只给出正文。风格：'+form.value.description)}
 catch(e){error.value=(e as Error).message}finally{busy.value=false}
}
async function remove(){if(!del.value||busy.value)return;busy.value=true;error.value='';try{await saveStyle(del.value,true);del.value=undefined}catch(e){error.value=(e as Error).message}finally{busy.value=false}}
</script>
<template>
<div class="voices">
 <div class="row heading"><h2>文风广场</h2><button class="btn primary" @click="create"><Sparkles/>蒸馏文风</button></div>
 <div class="voicegrid">
  <article v-for="(s,i) in list" :key="s.name" class="panel" :style="{'--glow':['#89d7ed','#bca9ff','#edb386','#96a4e4','#f89ec1','#80d9c4'][i%6]}">
   <div class="row"><h3><Feather :size="20"/>{{s.name}}</h3><span>{{s.genre}}</span></div>
   <p>{{s.description}}</p>
   <blockquote v-if="s.example">{{s.example}}</blockquote>
   <div class="row"><button v-if="s.custom" class="icon" title="移除文风" @click="error='';del=s"><Trash2 :size="17"/></button>
   <button class="link" @click="emit('apply',s.name+' · '+s.description)">用此文风开书<ArrowUpRight :size="16"/></button></div>
  </article>
 </div>
 <div class="empty panel" v-if="!list.length">还没有自定义文风。粘贴样文，让 AI 提炼写作技巧。<button class="btn" @click="create">新建文风</button></div>
 <div class="overlay" v-if="visible" @click.self="!busy&&(visible=false)">
  <div class="dialog panel">
   <div class="row"><h2>蒸馏文风</h2><button class="icon" @click="visible=false" :disabled="busy"><X :size="20"/></button></div>
   <p>请使用你拥有或获授权的文本。点击提炼会将样文发送到当前模型，保存后可在同一账号下跨设备使用文风和试写片段。</p>
   <input class="field" v-model="form.name" placeholder="文风名称" maxlength="18">
   <textarea class="field" v-model="sample" rows="5" maxlength="15000" placeholder="粘贴样文，或在下方直接编写风格描述"></textarea>
   <button class="link" @click="analyze" :disabled="busy"><Sparkles :size="15"/>{{busy?'生成中…':'AI 提炼风格'}}</button>
   <textarea class="field" v-model="form.description" maxlength="1800" placeholder="可复用的风格描述"></textarea>
   <button class="link" @click="example" :disabled="!form.description.trim()||busy">生成试写片段</button>
   <textarea class="field" v-model="form.example" maxlength="1200" placeholder="试写片段（选填）"></textarea>
   <p v-if="!selected()">未配置模型，可先手动编写并保存文风。</p>
   <p v-else>{{selected()?.name}} · {{selected()?.rate}} 积分 / 千 tokens</p>
   <p class="danger" v-if="error">{{error}}</p><div class="actions"><button class="btn primary" :disabled="busy" @click="save">保存文风</button></div>
  </div>
 </div>
 <div v-if="del" class="overlay"><div class="panel dialog"><p class="danger" v-if="error">{{error}}</p><h2>移除「{{del.name}}」？</h2><p>已使用此文风的作品不受影响。</p><div class="actions"><button class="btn" @click="del=undefined">取消</button><button class="btn danger" @click="remove">移除</button></div></div></div>
</div></template>
<style scoped>
.filters{display:flex;gap:24px;margin:28px 0 22px}.filters button{padding-bottom:10px;color:var(--muted)}.filters .on{border-bottom:2px solid #9880ff;color:#c0aeff}
.voicegrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(325px,100%),1fr));gap:22px}
article{display:flex;flex-direction:column;gap:20px;padding:24px;background:radial-gradient(circle at 92% 0%,color-mix(in srgb,var(--glow) 13%, transparent),transparent 51%),#11172c}
h3,small{display:flex;align-items:center;gap:9px}h3{letter-spacing:1px;font-size:19px}h3 svg,span,.link{color:var(--glow,var(--lilac))}span{font-size:13px}
article p{line-height:1.9;color:#b5bfd9;white-space:pre-wrap}article .row:last-child{margin-top:auto}
small{color:#95a1c2}blockquote{font:16px/1.9 'KaiTi',serif;color:#e4e7ff;margin:0;background:#070b1f65;padding:13px 16px;border-left:2px solid var(--glow);border-radius:0 8px 8px 0}
.field{margin:12px 0}.dialog p{font-size:13px}.dialog{width:min(94vw,570px)}
</style>
