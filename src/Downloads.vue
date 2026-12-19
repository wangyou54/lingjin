<script setup lang="ts">
import {computed,ref,onMounted,onBeforeUnmount,watch} from 'vue'
import {MonitorDown,ArrowUpRight,RefreshCw,X,BellRing,Monitor} from 'lucide-vue-next'
import {installed,desktop,newer,type Release} from './desktop'
import {identity} from './session'
const props=defineProps<{active:boolean}>()
const box=ref<HTMLDialogElement>(),busy=ref(false),error=ref(''),releases=ref<Release[]>([])
const latest=computed(()=>releases.value[0])
const update=computed(()=>!!(installed&&latest.value&&newer(latest.value.version,installed)))
const later=ref('')
const notify=computed(()=>props.active&&update.value&&latest.value?.version!==later.value&&!error.value)
let stream:EventSource|undefined,interval=0,seenTimer=0,again=false
async function check(){
 if(busy.value){again=true;return}
 busy.value=true;error.value=''
 try{
  const response=await fetch('/api/desktop/releases',{cache:'no-store',signal:AbortSignal.timeout(12000)})
  if(!response.ok)throw Error()
  releases.value=(await response.json()).releases
 }catch{error.value='无法获取版本信息，请检查网络后重试。'}
 finally{busy.value=false;if(again){again=false;void check()}}
}
function show(){
 if(!box.value?.open)box.value?.showModal()
 void check()
}
function dismiss(){later.value=latest.value?.version||''}
function report(){
 if(!identity.username||!installed)return
 fetch('/api/desktop/seen',{method:'POST',headers:{'Content-Type':'application/json','X-Xinggui-User':encodeURIComponent(identity.username)},body:JSON.stringify({version:installed})}).catch(()=>{})
}
function shutdown(){
 stream?.close();stream=undefined
 clearInterval(interval);clearInterval(seenTimer)
}
function sync(){
 shutdown()
 if(!props.active||!desktop)return
 report()
 void check()
 if(typeof EventSource!=='undefined'){
  stream=new EventSource('/api/desktop/stream')
  stream.onmessage=e=>{if(e.data==='changed'||e.data==='ready'&&!busy.value)void check()}
 }
 interval=window.setInterval(check,60000)
 seenTimer=window.setInterval(report,300000)
}
function onFocus(){if(desktop&&props.active)void check()}
watch(()=>props.active,sync)
onMounted(()=>{
 sync()
 window.addEventListener('xinggui-downloads',show)
 window.addEventListener('focus',onFocus)
})
onBeforeUnmount(()=>{
 shutdown()
 window.removeEventListener('xinggui-downloads',show)
 window.removeEventListener('focus',onFocus)
})
</script>
<template>
 <aside class="release-alert" v-if="notify&&latest" role="status">
  <BellRing :size="21"/><div><b>星轨写作 v{{latest.version}} 已发布</b><p>{{latest.title}}</p>
   <button @click="show">查看更新</button><button @click="dismiss">稍后提醒</button>
  </div><button aria-label="关闭更新提醒" @click="dismiss"><X :size="17"/></button>
 </aside>
 <dialog class="releases sky-auth" ref="box" aria-label="桌面端更新" @click.self="box?.close()">
  <div class="release-page">
   <button class="sky-close" aria-label="关闭" @click="box?.close()"><X :size="19"/></button>
   <Monitor :size="30"/>
   <h2>星轨写作 · Windows</h2>
   <div class="release-line"><span>Windows x64{{installed?'　当前版本 v'+installed:''}}</span><button :disabled="busy" @click="check"><RefreshCw :size="14"/>{{busy?'正在检查':'检查更新'}}</button></div>
   <p v-if="error" role="alert">{{error}}</p>
   <template v-else-if="latest">
    <a v-if="!installed||update" :href="latest.url" rel="noopener noreferrer" target="_blank" class="sky-primary" @click="dismiss"><MonitorDown :size="18"/>{{update?'下载更新':'下载桌面版'}} v{{latest.version}} <ArrowUpRight :size="16"/></a>
    <p v-else>当前没有更高版本。</p>
    <p v-if="update">下载完成后，请保存作品并退出桌面端，再安装新版本。</p>
    <h3>更新日志</h3>
    <article v-for="row in releases" :key="row.id">
     <b>v{{row.version}} · {{row.title}}</b><time>{{new Date(row.publishedAt).toLocaleDateString('zh-CN')}}</time>
     <p>{{row.notes}}</p>
    </article>
   </template>
   <p v-else-if="!busy">暂未发布桌面版本。你可以继续在网页中创作。</p>
  </div>
 </dialog>
</template>
<style scoped>
.release-page{padding:34px;overflow-wrap:anywhere}.releases{width:min(515px,92vw)}
.release-page h2{margin:12px 0;font-size:22px}.release-page h3{margin-top:27px}
.release-line,.release-line button,.release-alert{display:flex;align-items:center;gap:8px}
.release-line{justify-content:space-between;color:#aab9d6;font-size:13px;margin-bottom:22px;flex-wrap:wrap}
.release-page article{border-top:1px solid #eff4ff1f;padding:17px 0 4px;margin-top:16px}
.release-page p,.release-alert p{white-space:pre-wrap;color:#c7d3ed;line-height:1.85;margin-top:9px}
.release-page time{display:block;font-size:12px;color:#93a2c0;margin-top:6px}
.release-page .sky-primary{font-size:15px;height:44px}
.release-alert{align-items:flex-start;position:fixed;bottom:24px;right:22px;width:min(350px,calc(100vw - 44px));border:1px solid #d6ad6966;border-radius:16px;box-shadow:0 10px 45px #0007;background:linear-gradient(135deg,#1c2b45,#0e1627);padding:20px;gap:13px;color:#f8dca8;z-index:130}
.release-alert div{flex:1;min-width:0;overflow-wrap:anywhere}.release-alert p{font-size:13px;margin:6px 0 12px;max-height:72px;overflow:auto}
.release-alert button+button{margin-left:16px;color:#bfcae3}.release-alert button:hover,.release-line button:hover{text-decoration:underline}
</style>
