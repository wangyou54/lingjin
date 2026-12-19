<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue'
import {X,PenLine,Sparkles,Upload,FileText,LoaderCircle,ImagePlus,ArrowRight,Square} from 'lucide-vue-next'
import {newBook,saveBook,styles,importFile,uid} from './library'
import {account,askAI,readObject,selected} from './api'
import type {Book} from './types'
const props=defineProps<{initial:string,idea:string,voice:string,edit?:Book}>()
const emit=defineEmits<{close:[],open:[book:Book,page:'manuscript'|'overview']}>()
const mode=ref(props.initial),title=ref(props.edit?.title||''),author=ref(props.edit?.author||account.name)
const genre=ref(props.edit?.genre||'玄幻'),intro=ref(props.edit?.intro||props.idea),cover=ref(props.edit?.cover||'')
const style=ref(props.voice||props.edit?.notes['风格']||'')
const insideFile=ref<File>(),data=ref<Book['chapters']>([]),backup=ref<Book>()
const pending=ref(false),step=ref(''),error=ref(''),stop=ref(false),count=ref(1),size=ref(2000)
const genres=['玄幻','科幻','仙侠','都市','言情','古代言情','悬疑','历史','奇幻','武侠','游戏','轻小说','现实','其他']
const resume=props.initial==='resume'&&!!props.edit?.generation
const auto=computed(()=>mode.value==='auto'||resume),editing=props.initial==='edit'
const textFile=computed(()=>mode.value==='import'),progress=ref<Book>()
if(resume){
 progress.value=JSON.parse(JSON.stringify(props.edit))
 const book=progress.value!
 count.value=book.generation.total;size.value=book.generation.per
 intro.value=book.notes['灵感']||book.intro
 // The editor creates one empty working chapter for a newly planned book.
 if(book.chapters.length===1&&book.chapters[0]?.title==='第1章'&&!book.chapters[0]?.content.trim())book.chapters=[]
}
const remaining=computed(()=>progress.value?count.value-progress.value.chapters.length:Number(count.value)+1)
let alive=true
const voice=(s:typeof styles.value[number])=>s.name+' · '+s.description
const close=()=>{if(!pending.value)emit('close')}
const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')close()}
onMounted(()=>window.addEventListener('keydown',escape))
onBeforeUnmount(()=>{alive=false;stop.value=true;window.removeEventListener('keydown',escape)})
function getFile(e:Event){return (e.target as HTMLInputElement).files?.[0]}
async function read(file?:File){
 if(!file)return
 pending.value=true;error.value='';insideFile.value=undefined;backup.value=undefined;data.value=[]
 try{
   if(file.size>32*1024*1024)throw Error('文件过大，请分卷导入')
   if(/\.json$/i.test(file.name)){
     const b:Book=JSON.parse(await file.text())
     if(!b.title||typeof b.title!=='string'||!b.notes||!Array.isArray(b.chapters)||!b.chapters.every(c=>typeof c.title==='string'&&typeof c.content==='string'&&typeof c.id==='string')||Object.values(b.notes).some(v=>typeof v!=='string'))throw Error('需要AI 小说创作台导出的 JSON 备份')
     if(['author','intro','genre','cover'].some(k=>typeof b[k]!=='string')||Array.isArray(b.notes)||typeof b.notes!=='object')throw Error('备份中的作品信息无效')
     if(new Set(b.chapters.map(c=>c.id)).size!==b.chapters.length||b.chapters.some(c=>!c.id))throw Error('备份中存在无效或重复的章节编号')
     const ws=b.studio
     const strings=(obj:any,keys:string[])=>obj&&keys.every(k=>typeof obj[k]==='string')
     if(ws&&(!Array.isArray(ws.agents)||!ws.agents.length||!ws.agents.every((a:any)=>strings(a,['id','name','role','color']))||
       !Array.isArray(ws.archived)||!ws.archived.every((c:any)=>strings(c,['id','title','content']))||
       !ws.rooms||typeof ws.rooms!=='object'||Array.isArray(ws.rooms)||!Object.values(ws.rooms).every(lines=>Array.isArray(lines)&&lines.every(l=>strings(l,['id','speaker','content','kind'])))))throw Error('备份中的工作区无效')
     if(ws && ((ws.scenes!=null&&(!Array.isArray(ws.scenes)||!ws.scenes.every((s:any)=>strings(s,['id','title','body','chapterId','stage']))))||
        (ws.editions!=null&&(!Array.isArray(ws.editions)||!ws.editions.every((v:any)=>strings(v,['id','title','content'])&&Number.isFinite(v.at))))||
        (ws.mapUrl!=null&&typeof ws.mapUrl!=='string')||ws.agents.some((a:any)=>Object.hasOwn(Object.prototype,a.id))))throw Error('备份中的情节、版本或助手数据无效')
     if(b.generation&&(!Number.isInteger(b.generation.total)||b.generation.total>300||b.generation.total<1||!Number.isInteger(b.generation.per)||b.generation.per>10000||b.generation.per<100))delete b.generation
     backup.value=b;title.value=b.title;genre.value=b.genre;author.value=b.author;intro.value=b.intro;cover.value=b.cover
     style.value=b.notes['风格']||'';data.value=b.chapters
   }else{
     data.value=await importFile(file);title.value=file.name.replace(/\.\w+$/,'')
   }
   insideFile.value=file
 }catch(e){error.value=(e as Error).message}finally{pending.value=false}
}
function setCover(e:Event){
 const file=getFile(e);if(!file)return
 if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>3*1024*1024){error.value='封面需使用 3 MB 内的 JPG、PNG 或 WebP';return}
 const reader=new FileReader();reader.onload=()=>{cover.value=String(reader.result);error.value=''};reader.readAsDataURL(file)
}
function basics(){
 const b=props.edit||(textFile.value?backup.value:undefined)
 const result=b?JSON.parse(JSON.stringify(b)) as Book:newBook(title.value.trim(),genre.value.trim(),intro.value)
 if(!editing&&textFile.value){result.id=uid();result.chapters=data.value}
 Object.assign(result,{updatedAt:Date.now(),title:title.value.trim(),author:author.value.trim()||account.name,genre:genre.value.trim()||'其他',intro:intro.value.trim(),cover:cover.value})
 Object.assign(result.notes,{'简介':result.intro,'书名':result.title,'题材':result.genre,'风格':style.value})
 return result
}
async function autoCreate(){
 const total=count.value,per=size.value
 if(!progress.value){
   step.value='规划故事、人物与章节'
   const raw=await askAI('为以下灵感策划一部完整原创小说。灵感：'+(intro.value||'自由发挥，设计一个意外又合理的新设定')+'。题材：'+genre.value+'。文风：'+(style.value||'自行选择')+'。共'+total+'章，每章约'+per+'字。只返回合法 JSON 对象，以下字段值均为字符串：书名、简介、风格、大纲、世界观、卷纲、章纲（每章一行，列出从第一章到结尾的情节）、人物卡片（每行格式 姓名 | 身份 | 简介）、人物关系网（每行格式 姓名 | 关系 | 姓名）、地图（每行 地点 | 介绍）、势力、伏笔、境界、金手指。')
   const plan=readObject(raw)
   if(typeof plan.书名!=='string'||!plan.书名.trim()||!plan.大纲)throw Error('模型没有返回书名和大纲，请重试')
   const notes:Record<string,string>={}
   for(const k of ['风格','大纲','世界观','卷纲','章纲','人物卡片','人物关系网','地图','势力','伏笔','境界','金手指'])notes[k]=typeof plan[k]==='string'?plan[k]:JSON.stringify(plan[k]??'')
   const b=newBook(plan.书名.trim(),genre.value,String(plan.简介||intro.value),{...notes,'灵感':intro.value,'字数':'总字数 '+total*per+'，每章 '+per,'风格':style.value||notes.风格})
   b.chapters=[]
   b.generation={total,per}
   progress.value=b
   await saveBook(b)
 }else{
   await saveBook(progress.value)
 }
 const b=progress.value
 while(b.chapters.length<total&&!stop.value){
   const num=b.chapters.length+1
   step.value='正在写第 '+num+' / '+total+' 章'
   const prev=b.chapters.slice(-2).map(c=>c.title+'\n'+c.content).join('\n').slice(-7500)
   const text=await askAI('按策划案续写原创小说的第 '+num+' 章，共 '+total+' 章，约 '+per+' 字。第一行只给“第'+num+'章 章名”，换行输出正文。不要输出分析。'+(num===total?'本章为全书结局，收束主线。':'推进情节，与前文连贯。')+'\n策划案：'+JSON.stringify(b.notes)+'\n前文：'+prev)
   const [first,...rest]=text.trim().split('\n')
   const hasTitle=first.length<70&&rest.join('').trim()
   b.chapters.push({id:uid(),title:hasTitle?first.replace(/^#+\s*/,''):'第'+num+'章',content:hasTitle?rest.join('\n').trim():text.trim()})
   if(num===total)delete b.generation
   b.updatedAt=Date.now()
   await saveBook(b)
 }
 if(alive)emit('open',b,b.chapters.length?'manuscript':'overview')
}
async function submit(){
 if(pending.value)return
 pending.value=true;error.value='';stop.value=false
 try{
   if(auto.value){await autoCreate();return}
   if(!title.value.trim())throw Error('请填写作品名称')
   if(textFile.value&&!insideFile.value)throw Error('请先选择小说文件')
   const b=basics()
   await saveBook(b)
   if(editing)emit('close')
   else emit('open',b,'manuscript')
 }catch(e){error.value=(e as Error).message}
 finally{pending.value=false;step.value=''}
}
</script>
<template>
<div class="overlay" @click.self="close">
<form class="dialog panel newbook" role="dialog" aria-modal="true" @submit.prevent="submit">
 <div class="row"><h2>{{resume?'继续生成《'+title+'》':editing?'作品信息':'新建作品'}}</h2><button type="button" :disabled="pending" class="icon" @click="close" aria-label="关闭"><X :size="21"/></button></div>
 <div v-if="!editing&&!resume" class="tabs">
  <button v-for="([key,name,I]) in ([['manual','自己创作',PenLine],['auto','AI 一键开书',Sparkles],['import','导入作品',Upload]] as const)" :key="key" type="button" :class="{on:mode===key}" :disabled="pending||!!progress" @click="mode=key;error=''"><component :is="I" :size="16"/>{{name}}</button>
 </div>
 <fieldset :disabled="pending||!!progress">
  <label v-if="textFile" class="drop" @dragover.prevent @drop.prevent="read($event.dataTransfer?.files[0])">
   <input type="file" hidden accept=".txt,.md,.docx,.json" @change="read(getFile($event))"><FileText :size="25"/>
   <b>{{insideFile?insideFile.name:'点击选择或拖入未完成的小说'}}</b>
   <small>{{insideFile?'识别到 '+data.length+' 个章节，将另存为新作品':'TXT、Markdown、DOCX 或星轨 JSON 备份'}}</small>
  </label>
  <div v-if="!auto" class="pair">
   <label>作品名称<input v-model="title" class="field" placeholder="为故事取一个名字" maxlength="80" required></label>
   <label>作者<input v-model="author" class="field" maxlength="40" placeholder="你的笔名"></label>
  </div>
  <label>{{auto?'创作灵感':'作品简介'}}<textarea v-model="intro" class="field" :rows="auto?4:3" maxlength="8000" :placeholder="auto?'写下一句话灵感，或留空让 AI 自由发挥…':'故事讲了什么？（选填）'"></textarea></label>
  <div class="pair"><label>题材<input class="field" v-model="genre" list="genres" maxlength="30" placeholder="输入或选择题材" required><datalist id="genres"><option v-for="g in genres" :key="g">{{g}}</option></datalist></label>
   <label>写作风格<select class="field" v-model="style"><option value="">不限风格</option><option v-for="s in styles" :key="s.name" :value="voice(s)">{{s.name}}</option><option v-if="style&&!styles.some(s=>voice(s)===style)" :value="style">{{style.slice(0,20)}}</option></select></label>
  </div>
  <div v-if="auto" class="pair"><label>全书章节数<input type="number" class="field" min="1" max="300" required v-model.number="count"></label><label>目标每章字数<input type="number" class="field" min="100" max="10000" required v-model.number="size"></label></div>
  <label v-else class="cover-upload"><ImagePlus :size="17"/>{{cover?'更换封面':'上传封面'}}<small>{{cover?'已设置':'选填，建议 2:3'}}</small><input hidden type="file" accept=".png,.jpg,.jpeg,.webp" @change="setCover"></label>
 </fieldset>
 <p class="notice" v-if="auto&&selected()">{{selected()?.name}} · {{selected()?.rate}} 积分 / 千 tokens，按实际用量扣费。全书目标约 {{(count*size).toLocaleString()}} 字，预计还需 {{remaining}} 次调用。每章完成后保存，可从作品菜单继续。</p>
 <p class="notice" v-else-if="auto">写作模型暂不可用。你可以先手动新建作品，保存灵感。</p>
 <p class="danger" v-if="error">{{error}}</p>
 <div class="actions">
  <button class="btn" v-if="pending&&auto" type="button" :disabled="stop" @click="stop=true"><Square/>{{stop?'本次调用完成后停止':'停止后续生成'}}</button>
  <button v-else-if="progress" type="button" class="btn" @click="emit('open',progress,'overview')">打开已保存部分</button>
  <button class="btn" type="button" v-else @click="close">取消</button>
  <button class="btn primary" type="button" v-if="auto&&!selected()&&!progress" @click="mode='manual';title=intro.match(/《(.+?)》/)?.[1]||title">转为手动创建<ArrowRight/></button>
  <button class="btn" type="button" v-else-if="auto&&!selected()" @click="close">关闭</button>
  <button class="btn primary" v-else type="submit" :disabled="pending"><LoaderCircle v-if="pending"/>{{pending?(step||'保存中…'):editing?'保存修改':textFile?'导入并写作':auto?(progress?'继续生成':'开始生成'):'创建并写作'}}<ArrowRight v-if="!pending"/></button>
 </div>
</form>
</div>
</template>
<style scoped>
.newbook{width:min(570px,94vw)}.tabs{display:flex;gap:5px;padding:5px;border-radius:12px;background:#090e22;margin-top:23px}
.tabs button{display:flex;align-items:center;justify-content:center;flex:1;gap:8px;border-radius:8px;padding:11px 0;font-size:14px;color:var(--muted)}
.tabs .on{background:#34305b;color:#ded7ff;box-shadow:inset 0 0 0 1px #a695ff40}
fieldset{margin:20px 0 0;padding:0;border:0;display:grid;gap:17px;min-width:0}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px}label{display:grid;min-width:0;color:#d9def4;gap:8px}
.cover-upload,.drop{color:var(--lilac);display:flex;align-items:center;cursor:pointer}.drop{padding:23px;flex-direction:column;border:1px dashed #aa9aff70;border-radius:11px;background:#948aff09;word-break:break-all}
small{color:var(--muted);font-size:12px}.notice{font-size:13px}.actions{margin-top:23px}
@media(max-width:550px){.tabs button{font-size:12px;gap:3px}.tabs button svg{display:none}.pair{gap:10px}}
</style>
