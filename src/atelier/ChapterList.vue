<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowDown,ArrowUp,BookOpen,ChevronRight,Plus,RotateCcw,Search,Trash2,X } from 'lucide-vue-next'
import { lengthOf } from '../library'
import type { Book } from '../types'
import type { Chapter } from './manuscript'

const props=defineProps<{book:Book,chapterId:string}>()
const emit=defineEmits<{select:[id:string],add:[],close:[],notify:[text:string]}>()
const archived=computed<Chapter[]>(()=>props.book.studio.archived)
const query=ref(''),trash=ref(false)
const entries=computed(()=>{
 const q=query.value.trim().toLowerCase()
 return (trash.value?archived.value:props.book.chapters)
   .map((item,index)=>({item,index}))
   .filter(({item})=>!q||item.title.toLowerCase().includes(q)||item.content.toLowerCase().includes(q))
})
function sort(index:number,delta:number){
 const chapters=props.book.chapters
 if(index+delta<0||index+delta>=chapters.length)return
 const copy=chapters.slice()
 copy.splice(index+delta,0,...copy.splice(index,1))
 props.book.chapters=copy
}
function archive(index:number){
 const chapters=props.book.chapters
 if(chapters.length<2)return
 const row=chapters[index]!
 archived.value.unshift(row)
 chapters.splice(index,1)
 if(row.id===props.chapterId)emit('select',chapters[Math.min(index,chapters.length-1)]!.id)
 emit('notify','章节已移入回收站，可随时恢复')
}
function restore(index:number){
 const row=archived.value.splice(index,1)[0]
 if(!row)return
 props.book.chapters.push(row)
 trash.value=false;query.value=''
 emit('select',row.id);emit('notify','章节已恢复到目录末尾')
}
</script>
<template>
 <section class="chapters" role="dialog" aria-label="管理章节">
  <header><BookOpen :size="18"/><b>章节目录</b><small>{{book.chapters.length}} 章</small><button class="dismiss" title="关闭目录" @click="emit('close')"><X :size="17"/></button></header>
  <label class="searcher"><Search :size="15"/><input v-model="query" placeholder="搜索章节标题或正文" aria-label="搜索章节标题或正文"/><button v-if="query" @click="query=''" title="清空"><X :size="14"/></button></label>
  <div class="entries">
   <p v-if="!entries.length">{{query?'没有符合条件的章节':'回收站为空'}}</p>
   <article v-for="{item,index} in entries" :key="item.id" :class="{reading:item.id===chapterId}">
    <button class="jump" @click="trash?restore(index):(emit('select',item.id),emit('close'))">
     <span class="idx">{{String(index+1).padStart(2,'0')}}</span>
     <span class="entry-info"><b :title="item.title">{{item.title||'未命名章节'}}</b><small>{{lengthOf(item.content).toLocaleString()}} 字</small></span>
    </button>
    <button class="recover" v-if="trash" @click="restore(index)"><RotateCcw :size="14"/> 恢复</button>
    <div class="tools" v-else>
     <button title="上移章节" :disabled="!index" @click="sort(index,-1)"><ArrowUp :size="15"/></button>
     <button title="下移章节" :disabled="index===book.chapters.length-1" @click="sort(index,1)"><ArrowDown :size="15"/></button>
     <button :title="book.chapters.length===1?'至少保留一个章节':'移入回收站'" :disabled="book.chapters.length===1" @click="archive(index)"><Trash2 :size="15"/></button>
    </div>
   </article>
  </div>
  <footer>
   <button @click="trash=!trash;query=''"><Trash2 :size="15"/>{{trash?'返回目录':'回收站 · '+archived.length}}<ChevronRight :size="14"/></button>
   <button class="add" @click="emit('add')"><Plus :size="16"/> 新建章节</button>
  </footer>
 </section>
</template>
<style scoped>
.chapters{width:min(384px,calc(100vw - 24px));height:min(535px,calc(100dvh - 168px));max-height:100%;display:flex;flex-direction:column;color:#e8e6f3}
header,footer,button,.searcher,article,.tools{display:flex;align-items:center}
header{padding:15px 18px 11px;gap:9px;font-size:16px;flex:none}
header svg,article.reading .idx,.recover{color:var(--ink-accent)}
.dismiss{margin-left:auto;width:28px;height:28px;justify-content:center}
small{color:#9597aa;font-size:12px;font-weight:400}
button{gap:5px;font-size:13px;border-radius:7px;color:#b6b5c7}
button:not(:disabled):hover{color:white;background:#ffffff10}
.searcher{flex:none;padding:0 12px;gap:8px;margin:0 16px 9px;background:#0e0e1b;border:1px solid #ffffff12;border-radius:9px;color:#989aac}
.searcher:focus-within{border-color:#a78afc80}
input{background:none;outline:none;width:100%;border:0;height:37px;color:#ecebf2;font-size:13px}
.entries{overflow-y:auto;flex:1;padding:0 8px;scrollbar-width:thin;scrollbar-color:#464355 transparent}
.entries p{padding:38px 0;font-size:13px;color:#999aaa;text-align:center}
article{border-radius:9px;padding:0 8px;gap:8px}
article:hover{background:#ffffff07}
article.reading{background:#ab94ff17}
article.reading b{color:#d9cfff}
.jump:not(:disabled):hover{background:none}
.jump{flex:1;min-width:0;text-align:left;padding:10px 4px;gap:11px;color:#eeedf3}
.idx{font:12px monospace;color:#818295}
.entry-info{display:grid;min-width:0;flex:1;gap:3px}
.entry-info b{font-weight:500;font-size:14px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.tools button{width:26px;height:30px;justify-content:center}
.tools button:disabled{opacity:.28}
.recover{padding:7px 10px}
footer{justify-content:space-between;padding:12px 15px;border-top:1px solid #ffffff10}
footer button{padding:8px 9px}
footer .add{color:#dbceff;background:#9671ff29;padding:9px 14px}
</style>
