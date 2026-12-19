<script setup lang="ts">
import {ref,computed,onMounted} from 'vue'
import {Play,ArrowUpRight,ArrowRight,ChevronDown,ChevronLeft,ChevronRight,Feather,BookOpen,BookOpenText,BookPlus,Upload,Menu,MonitorDown,Palette,ChartNoAxesCombined,Crown,X,Plus,Minus,LibraryBig,PenLine,Route,CloudCheck} from 'lucide-vue-next'
import Prologue from './Prologue.vue'
import {desktop,showDownloads} from './desktop'
import MenuButton from './MenuButton.vue'
import './landing.css'
const props=defineProps<{signed?:boolean}>()
const emit=defineEmits<{enter:[where:string,register?:boolean]}>()
const scenes=[
 {art:'whale',title:'落笔成星河',name:'云海鲸歌',alt:'飞鲸掠过月色与云海，旅人站在山巅仰望'},
 {art:'valley',title:'一笔开山河',name:'月下山河',alt:'明月下的山谷和远处的楼阁'},
 {art:'night',title:'提笔向星海',name:'星夜远行',alt:'星河映照远山与湖水'}
]
const creation=[
 {name:'新建作品',desc:'从空白章节开始写作',to:'manual',icon:BookPlus},
 {name:'AI 一键开书',desc:'由一句灵感构思大纲和正文',to:'auto',icon:Feather},
 {name:'导入作品',desc:'接着写已有的文稿',to:'import',icon:Upload},
 {name:'我的书架',desc:'查看作品与最近进度',to:'shelf',icon:LibraryBig}
]
const discovery=[
 {name:'文风广场',desc:'从样文中提炼叙述风格',to:'styles',icon:Palette},
 {name:'AI 扫榜',desc:'浏览小说榜单，寻找新选题',to:'rank',icon:ChartNoAxesCombined}
]
const tools=[
 {name:'AI 创作台',desc:'构思、续写与润色',to:'atelier'},
 {name:'世界构建',desc:'绘制地图与人物关系',to:'codex'},
 {name:'文风广场',desc:'提炼专属写作风格',to:'styles'},
 {name:'AI 扫榜',desc:'从热门题材寻找灵感',to:'rank'}
]
const help=[
 ['如何开始第一本小说？','选择「开始创作」后登录或注册，填写书名、题材和简介就能开始写作。也可以从「创作工具」选择 AI 一键开书，让助手根据灵感构思大纲和章节。'],
 ['能导入还没写完的作品吗？','可以。在「创作工具」中选择「导入作品」，上传 TXT、Markdown、DOCX 或星轨完整 JSON 备份，检查章节后即可继续创作。'],
 ['AI 共创如何消耗积分？','对话按所选模型的输入和输出用量计费，生图按张计费。多位助手参与时分别调用和计费。写作模型的费率可在偏好设置中查看，手动编辑正文不消耗积分。'],
 ['我的作品如何保存和导出？','更改会自动保存到账号下。离开创作台前请确认顶部显示「已保存」。从「导出」可以下载当前章节、全书正文或包含设定和对话的完整备份。']
]
const film=ref(!desktop && ['','#/','#/welcome'].includes(location.hash) && !matchMedia('(prefers-reduced-motion: reduce)').matches)
const filmError=ref(false)
const current=ref(0),expanded=ref(-1)
const scene=computed(()=>scenes[current.value]!)
function step(n:number){film.value=false;current.value=(current.value+n+scenes.length)%scenes.length}
function jump(id:string){document.getElementById(id)?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})}
const all=computed(()=>[...creation,...discovery])
const dialog=ref<HTMLDialogElement>()
onMounted(()=>window.scrollTo(0,0))
</script>
<template>
<div class="landing" id="welcome">
 <header class="skybar">
  <div class="sky-width">
   <button class="sky-logo" @click="jump('welcome')"><img src="/logo.svg" alt="">星轨写作</button>
   <nav aria-label="网站导航">
    <button class="here" aria-current="page" @click="jump('welcome')">首页</button>
    <MenuButton v-for="(items,i) of [creation,discovery]" :key="i" :label="i?'灵感探索':'创作工具'" :width="262" left>
     <template #trigger>{{i?'灵感探索':'创作工具'}}<ChevronDown :size="14"/></template>
     <button v-for="item of items" :key="item.to" @click="emit('enter',item.to)"><component :is="item.icon"/><span>{{item.name}}<small>{{item.desc}}</small></span></button>
    </MenuButton>
    <button @click="emit('enter','member')">会员中心</button>
    <button @click="showDownloads">桌面端</button>
    <button @click="jump('help')">使用指南</button>
   </nav>
   <div class="sky-account">
    <button v-if="!signed" class="sky-login" @click="emit('enter','home')">登录</button>
    <button class="sky-sign" @click="emit('enter','home',!props.signed)">{{signed?'我的创作空间':'免费注册'}}<ArrowUpRight :size="16"/></button>
    <MenuButton class="sky-mobile" label="网站菜单" :width="245">
     <template #trigger><Menu :size="22"/></template>
     <button v-for="item in all" :key="item.to" @click="emit('enter',item.to)"><component :is="item.icon"/>{{item.name}}</button>
     <button @click="emit('enter','member')"><Crown/>会员中心</button>
     <button @click="showDownloads"><MonitorDown/>桌面端</button>
     <button @click="jump('help')"><BookOpen/>使用指南</button>
    </MenuButton>
   </div>
  </div>
 </header>
 <main>
  <section class="sky-hero" :class="{showing:film}" aria-roledescription="轮播图" aria-label="创作主题">
   <div class="sky-paint"><img :key="scene.art" :src="'/'+scene.art+'.png'" :alt="scene.alt" :class="scene.art" fetchpriority="high"></div>
   <div class="sky-dust" aria-hidden="true"><i v-for="n in 38" :key="n" :style="{left:(n*73%100)+'%',top:(n*53%89+6)+'%',animationDelay:-n*.68+'s',animationDuration:4+n%5+'s'}"></i></div>
   <div class="sky-width sky-main">
    <div class="sky-copy">
     <div class="sky-kicker"><i></i>AI 小说创作平台<i></i></div>
     <h1 :key="scene.title">{{scene.title}}<span aria-hidden="true">星<br>轨</span></h1>
     <p>与 AI 一起构思情节、塑造人物、打磨文字，<br>把一闪而过的灵感，写成完整的故事。</p>
     <div class="sky-cta">
      <button class="sky-primary" @click="emit('enter','manual')"><Feather :size="19"/>开始创作<ArrowRight :size="17"/></button>
      <button class="sky-alt" @click="dialog?.showModal()"><BookOpenText :size="19"/>创作导览</button>
     </div>
    </div>
    <Prologue v-if="film" class="sky-film" @close="film=false" @failed="film=false;filmError=true"/>
    <div class="sky-scenes">
     <button v-if="!film && !desktop" class="sky-watch" @click="film=true;filmError=false"><Play :size="15"/>{{filmError?'重试播放':'播放短片'}}</button>
     <span aria-live="polite">{{scene.name}}</span>
     <div class="sky-pips"><button v-for="(s,i) of scenes" :key="s.art" :aria-label="s.name" :aria-pressed="current===i" @click="film=false;current=i"></button></div>
     <button aria-label="上一幅" @click="step(-1)"><ChevronLeft/></button>
     <button aria-label="下一幅" @click="step(1)"><ChevronRight/></button>
    </div>
   </div>
  </section>
  <section class="sky-width sky-kit" id="tools">
   <h2><i></i>创作工具箱<i></i></h2>
   <div class="sky-cards">
    <button v-for="(tool,i) of tools" :key="tool.name" @click="emit('enter',tool.to)">
     <div aria-hidden="true" class="card-art" :style="{backgroundPosition:(i%2?'100%':'0%')+' '+(i>=2?'100%':'0%')}"></div>
     <strong>{{tool.name}}</strong><small>{{tool.desc}}</small><span><ArrowUpRight :size="16"/></span>
    </button>
   </div>
  </section>
  <section class="sky-width sky-help" id="help">
   <h2><i></i>使用指南<i></i></h2>
   <div class="sky-questions">
    <article v-for="([q,a],i) in help" :key="q">
     <button :aria-expanded="expanded===i" :aria-controls="'answer-'+i" @click="expanded=expanded===i?-1:i"><span>0{{i+1}}</span>{{q}}<component :is="expanded===i?Minus:Plus" :size="18"/></button>
     <p v-show="expanded===i" :id="'answer-'+i">{{a}}</p>
    </article>
   </div>
  </section>
 </main>
 <footer class="sky-width"><button class="sky-logo" @click="jump('welcome')"><img src="/logo.svg" alt="">星轨写作</button><button @click="jump('welcome')">回到顶部 ↑</button></footer>
 <dialog ref="dialog" class="sky-tour" aria-label="创作导览" @click.self="dialog?.close()">
  <div>
   <button class="sky-close" aria-label="关闭导览" @click="dialog?.close()"><X :size="20"/></button>
   <h2>创作导览</h2>
   <article><PenLine/><div><strong>从一句话开始</strong><p>新建作品，写下故事的起点。也可以导入已有文稿，或让 AI 帮你规划章节。</p></div></article>
   <article><Route/><div><strong>把故事串起来</strong><p>在情节编排里拖动场景卡片，在设定集里梳理人物关系、地点和势力。</p></div></article>
   <article><CloudCheck/><div><strong>逐章打磨，保存旧稿</strong><p>选中正文即可续写或润色，预览后再决定是否采用。版本记录里可以找回修改前的正文。</p></div></article>
   <button class="sky-primary" @click="dialog?.close();emit('enter','manual')">开始创作<ArrowRight :size="17"/></button>
  </div>
 </dialog>
</div>
</template>
