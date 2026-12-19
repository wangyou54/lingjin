<script setup lang="ts">
import {computed,defineAsyncComponent,onMounted,ref,watch} from 'vue'
import {House,LibraryBig,Feather,ChartNoAxesCombined,Settings,ChevronDown,Crown,ChevronRight,Plus,Upload,BookOpen,Clock3,Ellipsis,PenLine,Sparkles,Orbit,Trash2,Search,UserRound,ShieldCheck,ArrowRight,X,RefreshCw,NotebookPen,FilePenLine,Rotate3D} from 'lucide-vue-next'
import {account,prefs,request,syncAccount} from './api'
import {auth,identity,storageKey} from './session'
import {hasUnsaved,prepareExit,retryWrites} from './library'
import {ago,books,loadBooks,removeBook,saveBook,words} from './library'
import type {Book} from './types'
import Solar from './Solar.vue'
import AnnouncementCenter from './components/AnnouncementCenter.vue'
import UpdatePrompt from './components/UpdatePrompt.vue'
const Admin=defineAsyncComponent(()=>import('./admin/Admin.vue'))
const Studio=defineAsyncComponent(()=>import('./workspace/Studio.vue'))
const NewBook=defineAsyncComponent(()=>import('./NewBook.vue'))
const Styles=defineAsyncComponent(()=>import('./Styles.vue'))
const Ranking=defineAsyncComponent(()=>import('./Ranking.vue'))
const SettingsPage=defineAsyncComponent(()=>import('./SettingsPage.vue'))
const props=defineProps<{start?:string}>()

const nav=[['home','首页',House],['shelf','我的书架',LibraryBig],['styles','文风广场',Feather],['rank','AI 扫榜',ChartNoAxesCombined]] as const
const route=ref(location.hash)
const path=computed(()=>route.value.replace(/^#\/?/,'').split('/'))
const current=computed(()=>path.value[0]||'home')
const isHome=computed(()=>current.value==='home')
const active=computed(()=>books.value.find(b=>b.id===path.value[1]))
const inStudio=computed(()=>['atelier','write','create'].includes(current.value)&&!!active.value)
const previous=ref('shelf')
const ready=ref(false),popover=ref(''),query=ref(''),modal=ref(''),remove=ref<Book>(),edit=ref<Book>(),idea=ref(''),style=ref(''),error=ref(''),toast=ref(''),serverDown=ref(false)
const solar=ref<InstanceType<typeof Solar>>()
const splash=ref(!!(new URLSearchParams(location.search).has('desktop')&&prefs.splash))
const phrases=['灯火落入纸上，便有了万家人间。','山河只隔一页，故人重逢在下一行。','每一颗沉默的星，都藏着未写完的故事。']
const phrase=phrases[Math.floor(Math.random()*phrases.length)]
const shown=computed(()=>isHome.value?books.value.slice(0,3):books.value.filter(b=>(b.title+b.genre+b.author).includes(query.value.trim())))
const menu=(name:string)=>popover.value=popover.value===name?'':name
function go(page:string){
 popover.value=''
 if(page==='auto'){openNew('auto');return}
 if(page==='atelier'){if(books.value[0])openBook(books.value[0]);else openNew();return}
 location.hash=page==='home'?'/':'/'+page
}
function openBook(b:Book,page='overview'){
 if(!inStudio.value) previous.value=current.value==='home'?'home':'shelf'
 modal.value=''
 go('atelier/'+b.id+(page==='overview'?'':'/'+page))
}
function openNew(kind='manual',text='',voice='',editing?:Book){
 popover.value=''
 modal.value=kind;idea.value=text;style.value=voice;edit.value=editing
}
function applyStart(action:string){
 if(action==='manual'||action==='auto'||action==='import'){openNew(action);return}
 if(action==='atelier'||action==='codex'){
  const book=books.value[0]
  if(book)openBook(book,action==='codex'?'codex':'overview')
  else{openNew();if(action==='codex')notify('先创建一本作品，再使用世界构建')}
 }
}
function fail(e:Error){error.value=e.message}
let startHandled=false
async function refresh(){
  try{await Promise.all([syncAccount(),loadBooks()]);serverDown.value=false;error.value=''}
  catch(e){serverDown.value=true;fail(e as Error)}
  ready.value=true
  if(props.start&&!startHandled&&!serverDown.value){startHandled=true;applyStart(props.start)}
}
async function confirmDelete(){
 if(!remove.value)return
 try{await removeBook(remove.value);remove.value=undefined;notify('作品已删除')}
 catch(e){fail(e as Error)}
}
function chapter(b:Book){const key=localStorage.getItem(storageKey("ws-chapter-"+b.id));return b.chapters.find(c=>c.id===key)||b.chapters.at(-1)}
let timer=0
let introTimer=0
function playIntro(){
 clearTimeout(introTimer)
 splash.value=true
 introTimer=window.setTimeout(()=>splash.value=false,3200)
}
function notify(text:string){toast.value=text;clearTimeout(timer);timer=window.setTimeout(()=>toast.value='',3000)}
watch(prefs,()=>localStorage.setItem(storageKey('xinggui-prefs'),JSON.stringify(prefs)))
async function logout(){
 try{
  if(!await prepareExit())throw Error('请先保存未成功写入的作品后再退出。')
  await auth('auth/logout',{})
  history.replaceState(null,'',location.pathname)
  location.reload()
 }catch(e){fail(e as Error)}
}
watch(current,(v,old)=>{
 query.value='';popover.value='';modal.value='';window.scrollTo(0,0)
 if(old==='admin')refresh()
 else if(!inStudio.value&&v!=='admin')syncAccount().catch(fail)
})
onMounted(()=>{
 Object.assign(window,{prepareExit})
 window.addEventListener('beforeunload',event=>{
   window.dispatchEvent(new Event('xinggui-save'))
   if(hasUnsaved()&&!new URLSearchParams(location.search).has('desktop')){
     event.preventDefault()
     event.returnValue=true
   }
 })
 window.addEventListener('xinggui-resume',async()=>{
   try{await retryWrites();if(serverDown.value)await refresh();else await syncAccount();error.value=''}
   catch(e){fail(e as Error)}
 })
 window.addEventListener('hashchange',()=>route.value=location.hash)
 window.addEventListener('keydown',e=>{if(e.key==='Escape'){popover.value='';remove.value=undefined;splash.value=false}})
 if(current.value!=='admin')refresh()
 if(splash.value)playIntro()
})
</script>
<template>
 <Admin v-if="current==='admin'"/>
 <Studio v-else-if="inStudio&&active" :key="active.id" :book="active" :initial="path[2]||'overview'" @back="go(previous)" @failure="fail"/>
 <div v-else-if="!ready&&['atelier','write','create'].includes(current)" class="empty">正在读取作品…</div>
 <div v-else class="shell" :class="{'home-shell':isHome,'still':!prefs.motion}" @click="popover=''">
  <header class="top">
   <button class="brand" @click="go('home')"><img src="/logo.svg" alt="">星轨写作</button>
   <nav><button v-for="[key,name,Icon] in nav" :key="key" :class="{chosen:current===key}" @click="go(key)"><component :is="Icon" :size="18"/>{{name}}</button></nav>
   <div class="tools">
    <button class="balance" title="积分余额" @click="go('member')"><svg viewBox="0 0 24 24" width="18" height="18"><path fill="#9284ff" d="M12 0 23 12 12 24 1 12Z"/><path fill="#d4cbff" d="M12 0 23 12H12L1 12Z"/><path fill="#fcfaff" d="M12 0v12H1Z"/><path fill="#ae9cff" d="m12 24 11-12H12Z"/></svg>{{account.points.toLocaleString()}}<Plus :size="14"/></button>
    <button class="vip" @click="go('member')"><Crown :size="18"/>会员中心</button>
    <i></i>
    <AnnouncementCenter/>
    <button class="icon" title="设置" @click="go('settings')"><Settings :size="20"/></button>
    <div class="profile"><button class="avatar-menu" title="个人中心" @click.stop="menu('profile')"><span class="avatar"></span><ChevronDown :size="14"/></button>
     <div v-if="popover==='profile'" class="dropdown panel">
      <b>{{account.name}}</b>
      <button @click="go('profile')"><UserRound/>个人中心</button>
      <button @click="go('member')"><Crown/>会员中心</button>
      <button @click="go('settings')"><Settings/>偏好设置</button>
      <button v-if="identity.required" @click="logout"><ArrowRight/>退出登录</button>
     </div>
    </div>
   </div>
  </header>
  <main v-if="isHome" class="hero">
   <div class="sky"></div>
   <div class="hero-content">
    <div class="hello"><Sparkles :size="17" fill="currentColor"/>你好，{{account.name}}</div>
    <h1>落笔成星河<span>✦</span></h1>
    <p>每一个故事，都是一颗等待点亮的星。</p>
    <div class="hero-actions">
     <button class="btn primary" @click="openNew()"><Feather/>新建作品</button>
     <button class="btn glass" @click="openNew('import')"><Upload/>导入作品</button>
    </div>
   </div>
   <Solar ref="solar" :paused="!!modal||!!remove||splash" @go="go"/>
   <button class="rotate-hint" @click="solar?.reset()" title="点击还原视角"><Rotate3D :size="17"/>拖动旋转星系</button>
  </main>
  <section class="page" v-if="isHome||current==='shelf'" :class="{recent:isHome}">
   <div v-if="isHome" class="row heading">
    <h2><BookOpen :size="22"/>最近创作</h2>
    <button class="link" @click="go('shelf')">查看全部<ChevronRight :size="16"/></button>
   </div>
   <template v-else>
    <div class="row heading shelfhead"><h2>我的书架 <small>{{books.length}} 部作品</small></h2>
     <div class="row actions"><button class="btn" @click="openNew('import')"><Upload/>导入作品</button><button class="btn" @click="openNew('auto')"><Sparkles/>AI 一键开书</button><button class="btn primary" @click="openNew()"><Plus/>新建作品</button></div>
    </div>
    <label class="search"><Search :size="17"/><input class="field" v-model="query" placeholder="搜索书名、题材、作者"></label>
   </template>
   <div class="bookgrid">
    <article v-for="book in shown" :key="book.id" class="book panel" @click="openBook(book)">
     <img v-if="book.cover && !book.cover.startsWith('sample-')" :src="book.cover" class="cover" alt="">
     <div v-else class="cover custom">{{book.title.slice(0,12)}}</div>
     <div class="bookcontent">
      <h3>{{book.title}}</h3>
      <div class="meta">{{book.genre}}<i></i>{{words(book).toLocaleString()}} 字</div>
      <div class="ch">{{book.generation&&book.chapters.length<book.generation.total?'生成进度 · '+book.chapters.length+' / '+book.generation.total+' 章':chapter(book)?.title||'暂无章节'}}</div>
      <div class="foot"><span><Clock3 :size="13"/>{{ago(book.updatedAt)}}</span><button @click.stop="openBook(book)">进入创作台<ArrowRight :size="15"/></button></div>
     </div>
     <button class="more icon" aria-label="作品菜单" @click.stop="menu(book.id)"><Ellipsis :size="19"/></button>
     <div v-if="popover===book.id" class="dropdown panel" @click.stop>
      <button @click="openBook(book)"><Sparkles/>AI 小说创作台</button>
      <button v-if="book.generation&&book.chapters.length<book.generation.total" @click="openNew('resume','','',book)"><Sparkles/>继续生成</button>
      <button @click="openNew('edit','','',book)"><FilePenLine/>作品信息</button>
      <button class="danger" @click="remove=book;popover=''"><Trash2/>删除作品</button>
     </div>
    </article>
   </div>
   <div v-if="!shown.length&&ready" class="empty panel">{{query?'没有匹配的作品':'书架空空，写下你的第一个故事吧。'}}<button v-if="!query" class="btn primary" @click="openNew()"><Plus/>开始创作</button></div>
  </section>
  <div v-else class="page">
   <Styles v-if="current==='styles'" @apply="s=>openNew('manual','',s)"/>
   <Ranking v-else-if="current==='rank'" @idea="s=>openNew('auto',s)"/>
   <SettingsPage v-else-if="['settings','profile','member'].includes(current)" :key="current" :page="current" @go="go" @toast="notify" @splash="playIntro"/>
   <div class="empty" v-else-if="ready"><button class="btn" @click="go('shelf')">返回书架</button></div>
  </div>
  <NewBook v-if="modal" :initial="modal" :idea="idea" :voice="style" :edit="edit" @close="modal=''" @open="openBook"/>
  <div class="overlay" v-if="remove" @click.self="remove=undefined">
   <div class="dialog panel"><h2>删除《{{remove.title}}》？</h2><p>作品中的所有章节和设定都将永久删除。建议先在AI 小说创作台导出备份。</p><div class="actions"><button class="btn" @click="remove=undefined">取消</button><button class="btn danger" @click="confirmDelete">确认删除</button></div></div>
  </div>
 </div>
 <div v-if="error||toast" class="toast" :class="{danger:error}">{{error||toast}}<button v-if="error" @click="async()=>{try{await retryWrites();if(serverDown)await refresh();else error=''}catch(e){fail(e as Error)}}"><RefreshCw :size="17"/>重试</button><button @click="error=toast=''"><X :size="16"/></button></div>
 <Transition name="fade"><div v-if="splash" class="splash" @click="splash=false">
  <img src="/logo.svg" alt=""><h2>星轨写作</h2><p>{{phrase}}</p>
  <button>跳过动画 <ChevronRight :size="15"/></button>
 </div></Transition>
 <UpdatePrompt/>
</template>
