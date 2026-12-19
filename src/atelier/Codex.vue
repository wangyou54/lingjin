<script setup lang="ts">
import {computed,nextTick,ref,watch} from 'vue'
import {ArrowUpRight,BookMarked,Check,Compass,Feather,Globe,Image,Landmark,Map as MapIcon,Network,NotebookPen,Pencil,Plus,ScrollText,Search,Sparkles,Swords,Text,Trash2,UserRound,UsersRound,WandSparkles,X} from 'lucide-vue-next'
import type {Book} from '../types'
import {styles} from '../library'
import type {AiTask} from './schema'
import {changeRow,parseRows,position,tone,type Entry,type Kind} from './codexLines'
import CodexGlobe from './CodexGlobe.vue'
import CodexNetwork from './CodexNetwork.vue'

const props=defineProps<{book:Book,initial:string}>()
const emit=defineEmits<{ai:[task:AiTask],notify:[message:string],busy:[value:boolean]}>()
const groups=[
 {key:'人物卡片',name:'人物卡片',icon:UsersRound,fields:['人物卡片','人物','角色']},
 {key:'人物关系网',name:'关系图谱',icon:Network,fields:['人物关系网','关系图谱','人物关系','关系']},
 {key:'地图',name:'世界地图',icon:MapIcon,fields:['地图','世界地图','地点']},
 {key:'世界观',name:'世界设定',icon:Globe,fields:['世界观','势力','境界','金手指','世界设定']},
 {key:'作品',name:'作品资料',icon:BookMarked,fields:['书名','作品','作品资料','作品信息','简介','题材','风格','字数','作者']},
 {key:'灵感',name:'灵感手记',icon:Feather,fields:['灵感','备忘录','二创','第二部创作','灵感手记']}
]
const prompts:Record<Kind,string>={
 '人物卡片':'结合大纲和现有人物补充三位不同角色，只输出新增角色，每行格式为 姓名 | 身份 | 核心动机与性格。不要表头。',
 '人物关系网':'从人物卡片和已有故事梳理有依据的角色关系。不要表头，每行格式为 人物甲 | 关系 | 人物乙。',
 '地图':'根据作品设定提出五个不重复的地点。不要表头，每行格式为 地点名 | 介绍 | 横坐标 | 纵坐标。坐标取值 10 至 90，均为相对左上角的百分比。'
}
const fieldDetails:Record<string,[any,string]>={
 世界观:[Globe,'记录故事所处时代、地理与运行规则。'],
 势力:[Landmark,'写下阵营的代表、利益和冲突。'],
 境界:[Swords,'列出各阶段的能力边界和突破条件。'],
 金手指:[WandSparkles,'特殊能力从何而来，使用它要付出什么？'],
 灵感:[Sparkles,'捕捉一个念头、一个镜头或一句对白。'],
 备忘录:[NotebookPen,'留给下一次创作的提醒。'],
 二创:[Feather,'整理获授权的素材、保留的设定与原创分支。'],
 第二部创作:[BookMarked,'前作留下了哪些问题，下一部从哪里开始？'],
 简介:[ScrollText,'用一个冲突引出人物和故事。'],
 风格:[Feather,'自定义叙事视角、语言节奏和写作偏好。']
}
const selected=ref('人物卡片')
const page=ref<HTMLElement>()
const query=ref('')
const modal=ref<'row'|'raw'|''>('')
const editing=ref(-1)
const deleting=ref(false)
const raw=ref('')
const values=ref<string[]>([])
const original=ref('')
const warning=ref('')
const cards=computed(()=>parseRows('人物卡片',props.book.notes.人物卡片))
const links=computed(()=>parseRows('人物关系网',props.book.notes.人物关系网))
const places=computed(()=>parseRows('地图',props.book.notes.地图))
const filtered=computed(()=>cards.value.filter(p=>p.values.join(' ').toLowerCase().includes(query.value.trim().toLowerCase())))
const kind=computed(()=>selected.value as Kind)
const isTable=computed(()=>Object.hasOwn(prompts,selected.value))
const info=computed(()=>selected.value==='作品')
const activeFields=computed(()=>info.value?['简介','风格']:groups.find(g=>g.key===selected.value)?.fields.filter(f=>fieldDetails[f])||[])
const item=computed(()=>kind.value==='地图'?'地点':kind.value==='人物关系网'?'关系':'人物')
const fields=computed(()=>kind.value==='地图'?['地点名','介绍','横坐标（%）','纵坐标（%）']:kind.value==='人物关系网'?['人物甲','关系','人物乙']:['姓名','身份','简介'])
const targets=computed(()=> (props.book.notes.字数||'').replace(/[,，](?=\d{3})/g,'').match(/\d+(?:\.\d+)?万?/g)?.slice(0,2).map(t=>Math.round(parseFloat(t)*(t.includes('万')?10000:1)))||[])
const roles=computed(()=>[...new Set([...cards.value.map(p=>p.values[0]),...links.value.flatMap(r=>[r.values[0],r.values[2]])].filter(Boolean))])
function switchTo(field:string){
 const chosen=groups.find(g=>g.fields.includes(field))||groups[0]!
 selected.value=chosen.key
 query.value=''
 modal.value=''
 nextTick(()=>{
   page.value?.scrollTo(0,0)
   if(field!==chosen.key&&!isTable.value)page.value?.querySelector('[data-setting="'+field+'"]')?.scrollIntoView({block:'nearest'})
 })
}
watch(()=>props.initial,v=>switchTo(v),{immediate:true})
defineExpose({jump:switchTo})
function openEditor(row?:Entry,textOnly=false){
 original.value=props.book.notes[kind.value]||''
 raw.value=original.value
 editing.value=row?.line??-1
 values.value=row?[...row.values]:[]
 if(kind.value==='地图'){
   const p=position(row||{line:places.value.length,values:[]})
   values.value[2]=String(p.x)
   values.value[3]=String(p.y)
 }
 warning.value=''
 deleting.value=false
 modal.value=textOnly?'raw':'row'
}
function commit(remove=false){
 const key=kind.value,notes=props.book.notes
 if((notes[key]||'')!==original.value){warning.value='当前资料已有变化，关闭后重新编辑可避免覆盖。';return}
 const data=Array.from(values.value,v=>String(v??'').trim())
 const oldName=cards.value.find(c=>c.line===editing.value)?.values[0]
 if(remove){
   if(!deleting.value){deleting.value=true;return}
   notes[key]=changeRow(notes[key],editing.value)
 }else if(modal.value==='raw'){
   notes[key]=raw.value
 }else{
   if(!data[0]||(key==='人物关系网'&&(!data[1]||!data[2]))){warning.value='请填写必要信息。';return}
   if(data.some(v=>/[|｜]/.test(v))){warning.value='字段内不能使用分隔符 | 或 ｜。';return}
   if(key==='人物关系网'&&data[0]===data[2]){warning.value='请选择两位不同的人物。';return}
   if(key==='人物卡片'&&cards.value.some(c=>c.line!==editing.value&&c.values[0]===data[0])){warning.value='该人物已存在，请使用其他姓名。';return}
   if(key==='人物卡片'&&oldName&&oldName!==data[0]){
     for(const r of links.value){
       if(![r.values[0],r.values[2]].includes(oldName))continue
       const renamed=r.values.map((v,i)=>[0,2].includes(i)&&v===oldName?data[0]!:v)
       notes.人物关系网=changeRow(notes.人物关系网,r.line,renamed)
     }
   }
   notes[key]=changeRow(notes[key],editing.value,data)
 }
 modal.value=''
 query.value=''
 emit('notify',remove?'已删除'+item.value:'已保存'+key)
}
function editField(key:string,value:string){
 if(key==='书名'&&!value.trim())return
 props.book.notes[key]=value
 if(key==='书名')props.book.title=value
 if(key==='题材')props.book.genre=value
 if(key==='简介')props.book.intro=value
}
function goal(i:number,input:HTMLInputElement){
 const next=[targets.value[0]||0,targets.value[1]||0]
 if(!input.value||!input.validity.valid){input.value=String(next[i]||'');return}
 next[i]=Number(input.value)
 props.book.notes.字数='总字数 '+next[0]+'，每章 '+next[1]
}
function inspire(key:string){
 emit('ai',{note:key,prompt:prompts[key as Kind]||'根据这部作品的现有内容，拟一版可以直接写入的「'+key+'」。只输出资料正文，保留已有的重要设定。'})
}
function connections(name:string){
 return links.value.filter(l=>[l.values[0],l.values[2]].includes(name)).length
}
function chooseStyle(el:HTMLSelectElement){
 const s=styles.value[Number(el.value)]
 if(s)editField('风格',s.name+' · '+s.description)
 el.value=''
}
</script>
<template>
<div ref="page" class="codex">
 <div class="cx-wrap">
  <header class="cx-head">
   <h2>设定集</h2>
   <div class="cx-actions" v-if="isTable">
    <button class="cx-btn" @click="openEditor(undefined,true)"><Text/>原文编辑</button>
    <button class="cx-btn cx-ai" @click="inspire(selected)"><Sparkles/>AI 构思</button>
    <button class="cx-btn cx-primary" @click="openEditor()"><Plus/>添加{{item}}</button>
   </div>
  </header>
  <nav class="cx-categories" aria-label="设定类别">
   <button v-for="group in groups" :key="group.key" :aria-pressed="selected===group.key" :title="group.key" @click="switchTo(group.key)">
    <component :is="group.icon" :size="17"/>{{group.name}}
   </button>
  </nav>
  <template v-if="selected==='人物卡片'">
   <div class="cx-count">
    <span>全部人物 <b>{{cards.length}}</b></span>
    <label><Search :size="16"/><input type="search" v-model="query" placeholder="搜索姓名、身份、简介"></label>
   </div>
   <section class="cx-people">
    <article v-for="row of filtered" :key="row.line" :style="{'--tone':tone(row.values[0]!)}" class="cx-card" @click="openEditor(row)">
     <svg viewBox="0 0 300 155" preserveAspectRatio="xMaxYMin slice" class="cx-constellation" aria-hidden="true">
      <g :transform="'rotate('+((row.line*30)%135)+' 227 76)'">
       <circle v-for="r in [39,55,88]" :key="r" cx="238" cy="58" :r="r" fill="none" stroke="currentColor" stroke-width=".4" opacity=".5"/>
       <path d="M110 66L164 39L223 69L209 97L285 106L267 34L223 69" stroke="currentColor" opacity=".75" stroke-width=".7" fill="none"/>
       <circle v-for="p in [[110,66],[164,39],[223,69],[209,97],[285,106],[267,34]]" :key="p[0]" :cx="p[0]" :cy="p[1]" r="2.3" fill="currentColor"/>
      </g>
     </svg>
     <div class="cx-identity"><strong>{{row.values[0]?.slice(0,1)}}</strong>
      <div><h3>{{row.values[0]}}</h3><span>{{row.values[1]||'身份待定'}}</span></div>
     </div>
     <p>{{row.values.slice(2).join(' · ')||'点击补充人物经历与动机。'}}</p>
     <footer>
      <button @click.stop="switchTo('人物关系网')"><Network :size="15"/>{{connections(row.values[0]!)}} 条关系</button>
      <button @click.stop="openEditor(row)" :aria-label="'编辑'+row.values[0]"><Pencil :size="14"/>编辑</button>
     </footer>
    </article>
    <button v-if="!query" class="cx-new" @click="openEditor()"><span><Plus :size="21"/></span>新建人物卡片</button>
   </section>
   <div v-if="query&&!filtered.length" class="cx-empty">没有找到匹配的人物。<button @click="query=''">清空搜索</button></div>
  </template>
  <CodexNetwork v-else-if="selected==='人物关系网'" :people="cards" :links="links" @edit="openEditor"/>
  <CodexGlobe v-else-if="selected==='地图'" :book="book" :entries="places" @edit="openEditor" @busy="v=>emit('busy',v)" @notify="s=>emit('notify',s)"/>
  <section v-else class="cx-fields">
   <div v-if="info" class="cx-meta">
    <label data-setting="书名">书名<input :value="book.title" maxlength="80" @input="editField('书名',($event.target as HTMLInputElement).value)" @blur="($event.target as HTMLInputElement).value=book.title"></label>
    <label data-setting="题材">题材<input :value="book.genre" maxlength="50" @input="editField('题材',($event.target as HTMLInputElement).value)"></label>
    <label data-setting="作者">作者<input v-model="book.author" maxlength="40"></label>
    <label data-setting="字数" v-for="(name,i) in ['全书目标字数','每章目标字数']" :key="name">{{name}}<input type="number" placeholder="未设置" :value="targets[i]||''" min="1" max="99999999" @change="goal(i,$event.target as HTMLInputElement)"></label>
   </div>
   <article v-for="key in activeFields" :key="key" :data-setting="key">
    <header><h3><component :is="fieldDetails[key]![0]" :size="18"/>{{key}}</h3><button @click="inspire(key)"><Sparkles :size="15"/>AI 构思</button></header>
    <select v-if="key==='风格'" aria-label="套用文风" @change="chooseStyle($event.target as HTMLSelectElement)">
     <option value="" disabled selected>从文风广场套用</option>
     <option v-for="(style,i) in styles" :key="i" :value="i">{{style.name}} · {{style.genre}}</option>
    </select>
    <textarea :aria-label="key" :value="key==='简介'?book.intro:book.notes[key]||''" @input="editField(key,($event.target as HTMLTextAreaElement).value)" :placeholder="fieldDetails[key]![1]"></textarea>
    <small>{{(key==='简介'?book.intro:book.notes[key]||'').replace(/\s/g,'').length}} 字</small>
   </article>
  </section>
 </div>
 <div class="cx-shade" v-if="modal" @click.self="modal=''" @keydown.esc.stop="modal=''">
  <form class="cx-form" role="dialog" aria-modal="true" @submit.prevent="commit()">
   <header><h3>{{modal==='raw'?selected+' · 原文编辑':(editing<0?'新建':'编辑')+item}}</h3><button type="button" @click="modal=''" aria-label="关闭窗口"><X :size="19"/></button></header>
   <template v-if="modal==='row'">
    <datalist id="cx-people-list"><option v-for="name in roles" :key="name" :value="name"/></datalist>
    <div class="cx-inputs" :class="{coords:selected==='地图'}">
     <label v-for="(label,i) in fields" :key="i">{{label}}
      <textarea v-if="label==='简介'||label==='介绍'" v-model="values[i]" rows="4" :placeholder="label==='简介'?'性格、来历与目标':'在故事中的作用'"></textarea>
      <input v-else-if="selected==='地图'&&i>1" type="number" min="2" max="98" step="any" v-model="values[i]" required>
      <input v-else v-model="values[i]" :list="selected==='人物关系网'&&i!==1?'cx-people-list':undefined" :required="i===0||selected==='人物关系网'" :placeholder="'输入'+label">
     </label>
    </div>
   </template>
   <label v-else>每行一条，格式为 {{fields.join(' | ')}}<textarea v-model="raw" rows="10"></textarea></label>
   <p v-if="warning||deleting">{{warning||('再次点击确认删除。'+(selected==='人物卡片'?'关系图谱中的记录将保留。':''))}}</p>
   <footer>
    <button v-if="modal==='row'&&editing>=0" class="cx-trash" type="button" @click="commit(true)"><Trash2 :size="16"/>{{deleting?'确认删除':'删除'}}</button>
    <button type="button" class="cx-btn" @click="modal=''">取消</button>
    <button type="submit" class="cx-btn cx-primary"><Check/>保存</button>
   </footer>
  </form>
 </div>
</div>
</template>
<style scoped src="./codex.css"></style>
