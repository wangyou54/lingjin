<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { Maximize, Minimize, Pause, Play, Volume2, VolumeX, X, SkipForward } from 'lucide-vue-next'

const props = defineProps<{ modal?: boolean; canDisable?: boolean }>()
const emit = defineEmits<{ close: []; disable: []; failed: [] }>()
const container = ref<HTMLElement>()
const frame = ref<HTMLDivElement>()
const video = ref<HTMLVideoElement>()
const playing = ref(false)
const muted = ref(true)
const expanded = ref(false)
const time = ref(0)
const length = ref(24)
const canExpand = document.fullscreenEnabled
const stamp = (n: number) => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0')
let timer = 0
let observer: IntersectionObserver | undefined
let visible = true
let wantsPlay = true
let disposed = false

function failed() {
  if (!disposed) emit('failed')
}
function waitForVideo() {
  clearTimeout(timer)
  if (wantsPlay && visible && !document.hidden) timer = window.setTimeout(failed, 12000)
}
function sync() {
  const film = video.value
  if (!film || disposed) return
  if (!visible || document.hidden || !wantsPlay) {
    clearTimeout(timer)
    film.pause()
    return
  }
  if (film.paused) {
    waitForVideo()
    film.play().catch(error => {
      if (disposed || error.name === 'AbortError') return
      clearTimeout(timer)
      if (error.name === 'NotAllowedError') wantsPlay = false
      else failed()
    })
  }
}
function toggle() {
  wantsPlay = !playing.value
  sync()
}
function started() {
  clearTimeout(timer)
  playing.value = true
}
function resize() {
  expanded.value = document.fullscreenElement === frame.value
}
function fullscreen() {
  if (expanded.value) document.exitFullscreen().catch(resize)
  else frame.value?.requestFullscreen().catch(resize)
}
onMounted(() => {
  if (container.value instanceof HTMLDialogElement) container.value.showModal()
  document.addEventListener('visibilitychange', sync)
  document.addEventListener('fullscreenchange', resize)
  if (!props.modal && frame.value && 'IntersectionObserver' in window) {
    observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting
      sync()
    })
    observer.observe(frame.value)
  }
  sync()
})
onBeforeUnmount(() => {
  disposed = true
  clearTimeout(timer)
  observer?.disconnect()
  document.removeEventListener('visibilitychange', sync)
  document.removeEventListener('fullscreenchange', resize)
  video.value?.pause()
  if (container.value instanceof HTMLDialogElement) container.value.close()
})
</script>

<template>
  <component :is="modal ? 'dialog' : 'div'" ref="container" :class="modal ? 'film-screen' : 'film-inline'"
    aria-label="星轨写作 · 落笔成星河" @cancel.prevent="emit('close')">
    <div class="film-frame" ref="frame">
      <video ref="video" src="/prologue-v1.mp4" poster="/prologue.jpg" :muted="muted" playsinline preload="auto"
        aria-label="那年，最后一颗星落进了海里。我翻过千山，去寻那一点光。一抬头，整片海正游过夜空。星轨写作，落笔成星河。"
        @playing="started" @pause="playing=false" @waiting="waitForVideo" @error="failed" @ended="emit('close')"
        @timeupdate="time=video!.currentTime" @loadedmetadata="length=video!.duration" @click="toggle" />
      <div v-if="modal" class="film-skip">
        <button v-if="canDisable" @click="emit('disable')">下次不再播放</button>
        <button autofocus @click="emit('close')">跳过片头<SkipForward /></button>
      </div>
      <div class="film-controls">
        <button :aria-label="playing?'暂停片头':'播放片头'" @click="toggle"><Pause v-if="playing" /><Play v-else /></button>
        <span>{{stamp(time)}}</span>
        <input type="range" aria-label="片头进度" min="0" :max="length" step="0.1" :value="time"
          :style="{'--played':(100*time/length)+'%'}" @input="video!.currentTime=Number(($event.target as HTMLInputElement).value)">
        <span>{{stamp(Math.round(length))}}</span>
        <button :aria-label="muted?'开启配乐':'静音'" @click="muted=!muted"><VolumeX v-if="muted"/><Volume2 v-else/></button>
        <button v-if="!modal && canExpand" :aria-label="expanded?'退出全屏':'全屏播放'" @click="fullscreen"><Minimize v-if="expanded"/><Maximize v-else/></button>
        <button v-if="!modal" aria-label="关闭片头" @click="emit('close')"><X/></button>
      </div>
    </div>
  </component>
</template>

<style scoped>
.film-screen{position:fixed;inset:0;padding:0;width:100%;height:100%;max-width:none;max-height:none;border:none;background:#020518;color:#fff}
.film-screen::backdrop{background:#020518}
:global(body:has(.film-screen[open])){overflow:hidden}
.film-frame{position:relative;color:#fff4da;height:100%;width:100%;background:#040c22}
.film-frame video{display:block;width:100%;height:100%;object-fit:contain;cursor:pointer}
.film-inline .film-frame:not(:fullscreen){border-radius:14px;overflow:hidden;box-shadow:0 0 0 1px #ffe2a047,0 18px 58px #02071680}
.film-controls,.film-skip,.film-frame button{display:flex;align-items:center;justify-content:center}
.film-frame button{min-width:34px;min-height:36px;gap:9px;border-radius:20px;color:inherit}
.film-frame button:hover{background:#ffffff1f}
.film-frame svg{width:17px;height:17px}
.film-skip{position:absolute;right:3%;top:4%;gap:9px}
.film-skip button{padding:1px 16px;background:#070e24a6;border:1px solid #f9dda659;font-size:13px}
.film-controls{position:absolute;bottom:0;left:0;width:100%;padding:32px 10px 6px;gap:3px;background:linear-gradient(transparent,#02071cd9);font-size:12px;font-variant-numeric:tabular-nums}
.film-controls input{flex:1;min-width:40px;margin:0 9px;height:30px;appearance:none;cursor:pointer;background:linear-gradient(to right,#ffdfa2 var(--played),#f0eff666 var(--played)) center / 100% 3px no-repeat}
.film-controls input::-webkit-slider-thumb{appearance:none;width:9px;height:9px;border-radius:50%;background:#ffe9ba}
.film-screen .film-controls,:fullscreen .film-controls{padding:52px 3vw max(18px,3vh);gap:8px}
@media(max-width:540px){
 .film-controls{padding:18px 4px 1px;gap:0;font-size:11px}
 .film-skip button{padding:0 12px}
}
</style>
