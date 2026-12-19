<script setup lang="ts">
import {computed,ref} from 'vue'
import {ArrowUp,ArrowUpRight,ChevronRight,ChevronDown,Feather,FileText,BookOpen,PenLine,BookMarked,Plus,Sparkles,MessagesSquare,History,UsersRound,Globe2,Waypoints,ScrollText,Image,LibraryBig,X,Check,Lightbulb,ScanText,NotebookPen,TextCursorInput} from 'lucide-vue-next'
import {words,lengthOf,ago} from '../library'
import {models,prefs,selected} from '../api'
import type {Book} from '../types'
import type {Chapter,Page,AiTask} from './schema'
const props=defineProps<{book:Book,chapter:Chapter,busy:boolean}>()
const emit=defineEmits<{go:[p:Page,key?:string],chapter:[id:string],new:[],ai:[task?:AiTask,sendNow?:boolean],history:[],members:[],notify:[text:string]}>()
const prompt=ref(''),chooser=ref(false)
const shots=[['月下山河','/valley.png'],['星夜远行','/night.png']]
const scene=computed(()=>props.book.studio.backdrop==='stars'||(!props.book.studio.backdrop&&/科幻|星际|都市/.test(props.book.genre))?1:0)
const entries=computed(()=>[
 {title:'故事大纲',key:'大纲',page:'story',icon:ScrollText,meta:props.book.notes.大纲?'查看大纲':'开始规划'},
 {title:'人物图鉴',key:'人物卡片',page:'codex',icon:UsersRound,meta:lines('人物卡片')+' 位人物'},
 {title:'世界设定',key:'世界观',page:'codex',icon:Globe2,meta:lines('地图')+' 处地点'},
 {title:'伏笔追踪',key:'伏笔',page:'story',icon:Waypoints,meta:lines('伏笔')+' 条线索'}
] as const)
const lines=(key:string)=>(props.book.notes[key]||'').split('\n').filter(s=>s.trim()).length
const quick=[
 ['构思后续','围绕当前章节的结尾，提出三个不同走向，说明各自的悬念和代价。',Lightbulb],
 ['续写本章','承接当前章节的结尾，保持叙事视角和语言风格，续写约 500 字。',Feather],
 ['审阅情节','审阅当前章节，检查情节逻辑、人物动机与叙事节奏。',ScanText]
] as const
const entry=ref<HTMLTextAreaElement>()
function send(i=-1){
 const value=i<0?prompt.value.trim():quick[i]![1]
 if(props.busy||!value){emit('ai');return}
 emit('ai',{prompt:value,action:i===1?'续写':i===2?'审稿':undefined,chapterId:props.chapter.id},true)
 prompt.value=''
}
const list=computed(()=>props.book.chapters.slice().reverse().slice(0,4))
const chat=computed(()=>models.value.filter(m=>m.kind==='chat'))
</script>
<template>
<div class="overview-scroll">
 <div class="overview">
  <section class="landscape" :class="{stellar:scene===1}">
   <div class="description">
    <div class="byline"><span>{{book.genre||'未分类'}}</span><i/>{{book.author}} 著</div>
    <h1 :class="{long:book.title.length>8}" :title="book.title">{{book.title||'未命名作品'}}<button @click="emit('go','codex','书名')" aria-label="编辑作品资料"><PenLine :size="17"/></button></h1>
    <p :title="book.intro">{{book.intro||book.notes.灵感||'从一个灵感开始，写下故事的第一章。'}}</p>
    <div class="totals"><span><FileText/>{{words(book).toLocaleString()}} 字</span><span><BookOpen/>{{book.chapters.length}} 章</span><span>上次编辑于 {{ago(book.updatedAt)}}</span></div>
    <div class="buttons"><button class="at-btn" @click="emit('chapter',chapter.id)"><Feather :size="17"/>继续创作<ChevronRight :size="16"/></button><button class="at-btn secondary" @click="emit('new')"><Plus :size="18"/>新建章节</button></div>
   </div>
   <button class="change" aria-label="切换场景" title="切换场景" @click="chooser=!chooser"><Image :size="16"/></button>
   <div v-if="chooser" class="at-popup theme-picker">
    <button v-for="([name,img],i) in shots" :key="name" @click="book.studio.backdrop=i?'stars':'valley';chooser=false"><img :src="img" alt="">{{name}}<Check v-if="scene===i"/></button>
   </div>
  </section>
  <div class="workspace">
   <section class="chapters">
    <div class="toprow"><h2><LibraryBig/>章节目录</h2><button class="more-at" @click="emit('go','story','章节规划')">全部章节<ChevronRight/></button></div>
    <div class="rows">
     <button v-for="c in list" :key="c.id" class="chapter" :class="{active:chapter.id===c.id}" @click="emit('chapter',c.id)">
      <span class="chaptericon"><FileText :size="18"/></span>
      <span class="cl"><strong>{{c.title||'未命名章节'}}</strong><small v-if="list.length<3">{{c.content.trim().slice(0,70)||'这一章还没有正文'}}</small></span>
      <span class="word">{{lengthOf(c.content).toLocaleString()}} 字</span><ChevronRight :size="15"/>
     </button>
    </div>
    <button v-if="list.length<3" class="new-at" @click="emit('new')"><Plus :size="16"/>新建章节</button>
   </section>
   <section class="copilot">
    <div class="toprow"><h2><Sparkles/>AI 共创</h2><button class="more-at" @click="emit('history')"><History/>历史对话</button></div>
    <div class="compose">
     <textarea v-model="prompt" ref="entry" aria-label="AI 创作指令" placeholder="想让 AI 帮你写点什么？" @keydown.enter="e=>{if(!e.shiftKey&&!e.isComposing){e.preventDefault();send()}}"></textarea>
     <div class="cmds">
      <button class="group-at" @click="emit('members')"><MessagesSquare :size="15"/>协作成员</button>
      <label class="model-at" v-if="chat.length">{{selected()?.name}}<ChevronDown :size="13"/><select v-model="prefs.chat" aria-label="对话模型"><option value="">自动选择</option><option v-for="m of chat" :key="m.id" :value="m.id">{{m.name}} · {{m.channel}} · {{m.rate}} 分/千 tokens</option></select></label>
      <span class="local-at" v-else>模型暂不可用</span>
      <button class="send-at" aria-label="发送创作指令" @click="send()"><ArrowUp :size="19"/></button>
     </div>
    </div>
    <div class="quick"><button v-for="([name,,Icon],i) in quick" :key="name" @click="send(i)"><component :is="Icon" :size="15"/>{{name}}</button></div>
   </section>
  </div>
  <div class="toprow assets"><h2><BookMarked/>创作资料</h2><button class="more-at" @click="emit('go','codex','人物卡片')">查看设定集<ChevronRight/></button></div>
  <div class="archive">
    <button v-for="(item,i) in entries" :key="item.title" @click="emit('go',item.page,item.key)">
     <div class="art" :style="{backgroundPosition:(i%2?'100%':'0%')+' '+(i>1?'100%':'0%')}"></div>
     <div class="assetinfo"><h3>{{item.title}}</h3><span>{{item.meta}}</span></div>
     <ArrowUpRight class="arrow" :size="18"/>
    </button>
  </div>
 </div>
</div>
</template>
<style scoped>
.overview-scroll{height:100%;overflow:auto;background:radial-gradient(ellipse at 50% 0,#1d20332b,transparent 62%)}
.overview{width:var(--width);margin:auto;padding:clamp(22px,2.1vw,36px) 0 38px}
.landscape{position:relative;border-radius:20px;background:linear-gradient(90deg,#0b101ff5,#0b1022a8 30%,#070d1f20 61%,transparent),url(/valley.png) center 48% /cover;border:1px solid #a1bbff25;box-shadow:0 10px 40px #05061233}
.stellar{background-image:linear-gradient(90deg,#111326f0,#1118309c 40%,#090e1808),url(/night.png);background-position:center 75%}
.description{width:52%;padding:clamp(24px,2.1vw,38px) 0 clamp(25px,2.2vw,40px) clamp(25px,3.15vw,52px)}
.byline,.totals,.buttons,.totals span,.toprow,.more-at,h2,.chapter,.cmds,.cmds button,.model-at,.quick,.quick button,.new-at,.change{display:flex;align-items:center}
.byline{gap:13px;color:#c2c7d9;font-size:13px}
.byline span{border-radius:6px;color:#d5c7ff;background:#a894ff20;border:1px solid #bea8ff38;padding:3px 11px;font-size:12px}
.byline i{width:3px;height:3px;background:#b3b4c4;border-radius:50%}
h1{font:400 clamp(44px,4.1vw,68px)/1.2 'Ma Shan Zheng',KaiTi,serif;color:white;letter-spacing:.045em;text-shadow:0 3px 17px #02071750;margin:12px 0 10px;overflow-wrap:anywhere}
h1.long{font-size:clamp(30px,2.6vw,44px)}
h1 button{color:#b5bbcf;margin-left:13px;vertical-align:middle}
.description p{font-size:14px;line-height:1.8;color:#d2d8e6;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.totals{gap:18px;margin-top:14px;font-size:13px;color:#a4b0cb;flex-wrap:wrap}.totals span{gap:6px}
.totals :deep(svg){width:14px;height:14px}.totals span:last-child{border-left:1px solid #9aa2b840;padding-left:18px}
.buttons{margin-top:24px;gap:13px}
.buttons .at-btn{height:42px;min-width:127px;font-size:15px}.buttons .secondary{background:#bdccfe0e;backdrop-filter:blur(7px)}
.change{position:absolute;right:19px;bottom:18px;justify-content:center;background:#070b206e;border:1px solid #ffffff38;border-radius:9px;width:34px;height:33px;color:#e8ebfa}
.theme-picker{top:auto;bottom:56px;right:19px}.theme-picker img{width:40px;height:26px;object-fit:cover;border-radius:4px}
.workspace{display:grid;grid-template-columns:1fr 1.12fr;gap:22px;margin-top:24px}
.workspace>section{background:linear-gradient(135deg,#171925,#141520);border:var(--border);border-radius:17px;min-width:0;padding:22px 24px;display:flex;flex-direction:column}
.workspace .copilot{background:radial-gradient(ellipse at 12% 0%,#7254d31e,transparent 56%),#161622;border-color:#b69eff35}
.toprow{justify-content:space-between;margin-bottom:18px}
h2{font-size:18px;letter-spacing:.05em;gap:10px;font-weight:600}
h2 :deep(svg){width:20px;height:20px;color:#bca6ff}
.more-at{color:#a9adc2;gap:6px;font-size:13px}.more-at :deep(svg){width:15px;height:15px}.more-at:hover,.change:hover,.quick button:hover,h1 button:hover,.cmds button:hover,.model-at:hover{color:#dfd2ff}
.rows{overflow:auto;max-height:164px}
.chapter{gap:14px;width:100%;padding:13px 14px;border:1px solid transparent;border-radius:11px;text-align:left;color:#969cb1}
.chapter.active{background:linear-gradient(105deg,#8774ee20,#8475db09);border-color:#ab93ff33}
.chapter:hover{background:#ffffff09}.chaptericon{display:grid;place-items:center;background:#ac9cff18;color:#b79dff;width:35px;height:38px;border-radius:9px;flex:none}
.cl{flex:1;min-width:0}.cl strong,.cl small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cl strong{font-size:15px;font-weight:500;color:#eeecff}.cl small{margin-top:8px;color:#a9adc3;font-size:13px}.word{font-size:13px;flex:none;margin-left:8px}
.new-at{color:#a8adc6;margin-top:13px;justify-content:center;gap:7px;border:1px dashed #aeaefa35;flex:1;min-height:46px;border-radius:10px}.new-at:hover{background:#b2a4ff08;color:#ded6ff}
.compose{display:flex;flex-direction:column;flex:1;background:#0d0e19b0;border:1px solid #b2a0f74a;border-radius:12px;padding:13px 14px}
.compose:focus-within{border-color:#af8fff}
.compose textarea{flex:1;width:100%;min-height:44px;outline:none;resize:none;border:none;background:none;line-height:1.7;font-size:15px;padding:0}
.compose textarea::placeholder{color:#9394ab}.cmds{gap:14px;color:#afb0c9;font-size:13px;margin-top:6px}
.model-at{position:relative;gap:7px;max-width:44%;text-overflow:ellipsis;overflow:hidden;white-space:nowrap}.model-at select{position:absolute;inset:0;opacity:0;width:100%;cursor:pointer}.model-at option{background:#171829}
.cmds button{gap:6px}.group-at{margin-right:auto}.group-at svg{color:#b89dfd}
.cmds .send-at{color:#fff;border-radius:10px;width:32px;height:32px;justify-content:center;background:linear-gradient(130deg,#7455e6,#a183fe)}
.quick{gap:9px;margin-top:13px;flex-wrap:wrap}.quick button{font-size:13px;gap:7px;border:1px solid #a095f22b;background:#9784ff0d;padding:7px 13px;border-radius:20px;color:#cbcae0}.quick button svg{color:#bbabff}
.assets{margin:28px 0 17px}.archive{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:18px}
.archive button{position:relative;isolation:isolate;overflow:hidden;border-radius:15px;height:clamp(126px,10vw,169px);text-align:left;box-shadow:inset 0 0 0 1px #ffffff22}
.art,.archive button:after{position:absolute;inset:0;z-index:-2;background:url(/archives.png) 0 0/201% 202%;transition:transform .35s}
.archive button:after{content:'';background:linear-gradient(90deg,#080a17a8,transparent 80%),linear-gradient(0deg,#090a18ba,transparent 74%);z-index:-1}
.archive button:hover .art{transform:scale(1.07)}.assetinfo{position:absolute;bottom:17px;left:20px;text-shadow:0 1px 5px #0009}
.assetinfo h3{font-size:19px;letter-spacing:.05em;color:#fff;margin-bottom:6px}.assetinfo span{color:#e2e2eb;font-size:13px}
.arrow{position:absolute;right:15px;top:14px;color:#fff;filter:drop-shadow(0 0 4px #171420)}
@media(max-width:1050px){.workspace{gap:15px}.workspace>section{padding:18px}.quick button{padding:7px 9px}.archive{gap:13px}.description{width:61%}.cl small{font-size:12px}.chapter{gap:9px}.assetinfo{left:13px}.assetinfo h3{font-size:17px}}
@media(max-width:850px){.quick button{font-size:12px;gap:4px;padding:7px}.chaptericon{display:none}}
@media(max-width:760px){.overview{padding-top:17px}.workspace{grid-template-columns:1fr;gap:16px;margin-top:17px}.workspace .copilot{order:-1}.archive{grid-template-columns:1fr 1fr}.description{width:82%;padding:22px 0 23px 19px}.landscape{background-position:62% center}.description p{max-width:77%;font-size:13px;text-shadow:0 1px 4px #07081b}.totals span:last-child{display:none}.buttons{gap:8px;margin-top:18px}.buttons .at-btn{min-width:0;padding:0 11px;font-size:13px;height:38px}.change{right:12px;bottom:26px}.workspace>section{padding:16px}.quick button{font-size:12px;gap:4px;padding:7px 9px}.quick{gap:6px}.archive button{height:113px}.assets{margin-top:22px}.toprow{margin-bottom:14px}.chaptericon{display:grid}.chapter{padding:11px}.assetinfo{bottom:13px}.cl strong{font-size:14px}h1{font-size:37px}h2{font-size:16px}}
@media(max-width:415px){.quick button svg,.chaptericon{display:none}.description{width:88%}.buttons .at-btn{padding:0 9px}.archive button{height:95px}.quick button{padding:7px 10px}.arrow{width:15px;right:9px;top:9px}}
</style>
