<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { Bell, Inbox, Megaphone, Pin, X } from 'lucide-vue-next'
import { fetchAnnouncements, type Announcement, type AnnouncementType } from '../api'
import { formatDateTime, isTopModal, lockScroll, popModal, pushModal, readJson, trapTab, unlockScroll, writeJson } from './util'

/** 已读记录：{ [公告 id]: 读取时的 updatedAt }，公告被编辑后 updatedAt 变化会重新变为未读。 */
const READ_KEY = 'xinggui:announcements:read'
/** 已自动提醒过的 `${id}:${updatedAt}` 集合，避免同一版本公告反复弹小提示。 */
const NOTIFIED_KEY = 'xinggui:announcements:notified'
const POLL_MS = 60_000
const NOTICE_MS = 6_000
const MODAL_ID = 'announcements'

const TYPE_LABELS: Record<AnnouncementType, string> = { info: '公告', important: '重要', maintenance: '维护' }

const list = ref<Announcement[]>([])
const readMap = ref<Record<string, string>>(loadRead())
const notified = loadNotified()
const open = ref(false)
const notice = ref<Announcement | null>(null)
const bellEl = ref<HTMLButtonElement | null>(null)
const dialogEl = ref<HTMLElement | null>(null)

let pollTimer: number | undefined
let autoTimer: number | undefined
let nextTimer: number | undefined
let checking = false
let hasFetched = false
const loadFailed = ref(false)
let noticeQueue: Announcement[] = []
let noticePaused = false
let noticeRemaining = NOTICE_MS
let noticeStartedAt = 0
let lastActive: HTMLElement | null = null

const unreadList = computed(() => list.value.filter(item => readMap.value[String(item.id)] !== item.updatedAt))
const unread = computed(() => unreadList.value.length)
const hasImportantUnread = computed(() => unreadList.value.some(item => item.type === 'important'))
const badgeText = computed(() => (unread.value > 9 ? '9+' : String(unread.value)))
const bellLabel = computed(() => (unread.value ? `公告中心，${unread.value} 条未读` : '公告中心'))
const noticeKey = computed(() => (notice.value ? `${notice.value.id}:${notice.value.updatedAt}` : ''))

function typeLabel(type: AnnouncementType): string {
  return TYPE_LABELS[type] ?? '公告'
}

function loadRead(): Record<string, string> {
  const raw = readJson<unknown>(READ_KEY, {})
  const result: Record<string, string> = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === 'string') result[key] = value
    }
  }
  return result
}

function loadNotified(): Record<string, true> {
  const raw = readJson<unknown>(NOTIFIED_KEY, {})
  const result: Record<string, true> = {}
  if (Array.isArray(raw)) {
    for (const key of raw) if (typeof key === 'string') result[key] = true
  } else if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) if (value) result[key] = true
  }
  return result
}

/** 置顶优先，其余按创建时间从新到旧（服务端已排序，这里再兜底一次，避免异常顺序）。 */
function sortAnnouncements(items: Announcement[]): Announcement[] {
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    const ta = Date.parse(a.createdAt)
    const tb = Date.parse(b.createdAt)
    const diff = (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta)
    return diff || b.id - a.id
  })
}

function isUnread(item: Announcement): boolean {
  return readMap.value[String(item.id)] !== item.updatedAt
}

/** 打开弹窗时把当前列出的所有公告记为已读（连同各自当前 updatedAt）。 */
function markAllRead(): void {
  if (!list.value.length) return
  let changed = false
  const next = { ...readMap.value }
  for (const item of list.value) {
    const key = String(item.id)
    if (next[key] !== item.updatedAt) {
      next[key] = item.updatedAt
      changed = true
    }
  }
  if (changed) {
    readMap.value = next
    writeJson(READ_KEY, next)
  }
}

/* ---------- 重要公告的小提示（非阻塞，6 秒后自动消失） ---------- */
function isStillNotifiable(item: Announcement): boolean {
  return list.value.some(entry => entry.id === item.id && entry.updatedAt === item.updatedAt) && isUnread(item)
}

function clearNoticeTimers(): void {
  if (autoTimer !== undefined) {
    window.clearTimeout(autoTimer)
    autoTimer = undefined
  }
  if (nextTimer !== undefined) {
    window.clearTimeout(nextTimer)
    nextTimer = undefined
  }
}

function startAutoTimer(ms: number): void {
  if (autoTimer !== undefined) window.clearTimeout(autoTimer)
  noticeRemaining = ms
  noticeStartedAt = Date.now()
  autoTimer = window.setTimeout(() => {
    autoTimer = undefined
    hideNotice(300)
  }, ms)
}

/** 关闭当前小提示并在短暂间隔后显示下一条（避免连点误触）。 */
function hideNotice(delay: number): void {
  clearNoticeTimers()
  notice.value = null
  noticePaused = false
  if (open.value || !noticeQueue.length) return
  nextTimer = window.setTimeout(() => {
    nextTimer = undefined
    showNextNotice()
  }, delay)
}

function dismissNotice(): void {
  hideNotice(600)
}

function showNextNotice(): void {
  if (open.value || notice.value) return
  while (noticeQueue.length) {
    const next = noticeQueue.shift()!
    if (!isStillNotifiable(next)) continue
    notice.value = next
    noticePaused = false
    startAutoTimer(NOTICE_MS)
    return
  }
}

function pauseNotice(): void {
  if (!notice.value || noticePaused) return
  noticePaused = true
  if (autoTimer !== undefined) {
    window.clearTimeout(autoTimer)
    autoTimer = undefined
  }
  noticeRemaining = Math.max(1000, noticeRemaining - (Date.now() - noticeStartedAt))
}

function resumeNotice(): void {
  if (!notice.value || !noticePaused) return
  noticePaused = false
  startAutoTimer(noticeRemaining)
}

/** 把尚未提醒过的未读重要公告加入提示队列；每条 `${id}:${updatedAt}` 只提醒一次。 */
function enqueueImportantNotices(): void {
  let dirty = false
  for (const item of list.value) {
    if (item.type !== 'important' || !isUnread(item)) continue
    const key = `${item.id}:${item.updatedAt}`
    if (notified[key]) continue
    notified[key] = true
    dirty = true
    if (notice.value && notice.value.id === item.id && notice.value.updatedAt === item.updatedAt) continue
    if (noticeQueue.some(queued => queued.id === item.id && queued.updatedAt === item.updatedAt)) continue
    noticeQueue.push(item)
  }
  if (dirty) writeJson(NOTIFIED_KEY, notified)
}

function applyList(items: Announcement[]): void {
  list.value = items
  if (open.value) {
    // 弹窗正开着：新到的公告也直接视为已读，不再弹小提示。
    noticeQueue = []
    clearNoticeTimers()
    notice.value = null
    noticePaused = false
    markAllRead()
    return
  }
  noticeQueue = noticeQueue.filter(isStillNotifiable)
  if (notice.value && !isStillNotifiable(notice.value)) {
    clearNoticeTimers()
    notice.value = null
    noticePaused = false
  }
  enqueueImportantNotices()
  if (!notice.value) showNextNotice()
}

/* ---------- 弹窗 ---------- */
function openDialog(): void {
  if (open.value) return
  clearNoticeTimers()
  noticeQueue = []
  notice.value = null
  noticePaused = false
  lastActive = document.activeElement instanceof HTMLElement ? document.activeElement : bellEl.value
  open.value = true
  pushModal(MODAL_ID)
  markAllRead()
  lockScroll()
  nextTick(() => dialogEl.value?.focus())
}

function closeDialog(): void {
  if (!open.value) return
  open.value = false
  popModal(MODAL_ID)
  unlockScroll()
  const target = lastActive && document.contains(lastActive) ? lastActive : bellEl.value
  lastActive = null
  nextTick(() => target?.focus())
}

function onDialogKeydown(event: KeyboardEvent): void {
  if (event.key === 'Tab') trapTab(event, dialogEl.value)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !open.value || !isTopModal(MODAL_ID)) return
  event.preventDefault()
  closeDialog()
}

/* ---------- 轮询：静默失败，不触发登录过期与全局错误 ---------- */
async function poll(): Promise<void> {
  if (checking) return
  checking = true
  try {
    const items = await fetchAnnouncements()
    hasFetched = true
    loadFailed.value = false
    applyList(sortAnnouncements(items))
  } catch {
    // 后台拉取失败（断网、401/403、服务暂不可用）静默忽略，保留现有列表。
    if (!hasFetched) loadFailed.value = true
  } finally {
    checking = false
  }
}

function onFocus(): void {
  void poll()
}

function onVisibilityChange(): void {
  if (!document.hidden) void poll()
}

onMounted(() => {
  void poll()
  pollTimer = window.setInterval(() => {
    if (!document.hidden) void poll()
  }, POLL_MS)
  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.clearInterval(pollTimer)
  clearNoticeTimers()
  window.removeEventListener('focus', onFocus)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  window.removeEventListener('keydown', onKeydown)
  if (open.value) {
    popModal(MODAL_ID)
    unlockScroll()
  }
})
</script>

<template>
  <button
    ref="bellEl"
    class="icon announce-bell"
    :class="{ 'has-important': hasImportantUnread }"
    type="button"
    :title="unread ? `公告中心（${unread} 条未读）` : '公告中心'"
    :aria-label="bellLabel"
    aria-haspopup="dialog"
    :aria-expanded="open"
    @click="openDialog"
  >
    <Bell :size="20" aria-hidden="true" />
    <span v-if="unread" class="announce-count" aria-hidden="true">{{ badgeText }}</span>
  </button>

  <Teleport to="body">
    <Transition name="ann-notice">
      <div
        v-if="notice"
        :key="noticeKey"
        class="ann-notice"
        :class="{ 'is-important': notice.type === 'important' }"
        role="status"
        aria-live="polite"
        @mouseenter="pauseNotice"
        @mouseleave="resumeNotice"
        @focusin="pauseNotice"
        @focusout="resumeNotice"
      >
        <span class="ann-notice-icon" aria-hidden="true"><Megaphone :size="17" /></span>
        <div class="ann-notice-text">
          <small>新公告</small>
          <b>{{ notice.title.trim() || '未命名公告' }}</b>
        </div>
        <button class="ann-notice-view" type="button" @click="openDialog">查看</button>
        <button class="ann-notice-close" type="button" aria-label="关闭提醒" @click="dismissNotice"><X :size="15" /></button>
      </div>
    </Transition>
  </Teleport>

  <Teleport to="body">
    <Transition name="ann-fade">
      <div v-if="open" class="ann-overlay" @click.self="closeDialog">
        <section
          ref="dialogEl"
          class="ann-dialog panel"
          role="dialog"
          aria-modal="true"
          aria-label="公告中心"
          aria-labelledby="announcement-center-title"
          tabindex="-1"
          @keydown="onDialogKeydown"
        >
          <header class="ann-head">
            <div class="ann-head-title">
              <span class="ann-mark" aria-hidden="true"><Megaphone :size="21" /></span>
              <div>
                <p class="ann-eyebrow">公告中心</p>
                <h2 id="announcement-center-title">站内公告</h2>
              </div>
            </div>
            <button class="ann-close" type="button" aria-label="关闭" title="关闭" @click="closeDialog"><X :size="19" /></button>
          </header>

          <div class="ann-list" role="list" aria-label="公告列表">
            <article
              v-for="item in list"
              :key="`${item.id}:${item.updatedAt}`"
              class="ann-item"
              :class="[`type-${item.type}`, { pinned: item.pinned }]"
              role="listitem"
            >
              <header class="ann-item-head">
                <span class="ann-type" :class="`type-${item.type}`">{{ typeLabel(item.type) }}</span>
                <span v-if="item.pinned" class="ann-pin"><Pin :size="12" aria-hidden="true" />置顶</span>
                <time class="ann-time" :datetime="item.updatedAt || undefined" :title="item.updatedAt || undefined">
                  {{ formatDateTime(item.updatedAt) }}
                </time>
              </header>
              <h3>{{ item.title.trim() || '未命名公告' }}</h3>
              <p class="ann-body">{{ item.body }}</p>
            </article>

            <div v-if="!list.length" class="ann-empty">
              <Inbox :size="34" aria-hidden="true" />
              <p>{{ hasFetched ? '暂无公告' : loadFailed ? '公告加载失败，请稍后重试' : '正在读取公告…' }}</p>
            </div>
          </div>

          <footer class="ann-foot">
            <span class="ann-total">共 {{ list.length }} 条公告</span>
            <button class="btn primary ann-confirm" type="button" @click="closeDialog">知道了</button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.announce-bell {
  position: relative;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  color: #c0c7dd;
  flex: none;
}
.announce-bell:hover {
  color: #c1afff;
  background: #9680ff1f;
}
.announce-bell.has-important {
  color: #ffd6c4;
}
.announce-count {
  position: absolute;
  top: -3px;
  right: -4px;
  display: grid;
  place-items: center;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border-radius: 9px;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0;
  color: #2c1016;
  background: linear-gradient(135deg, #ffb56b, #ff7389);
  box-shadow: 0 0 0 2px #070b1a, 0 2px 8px #ff73894d;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

/* ---------- 重要公告小提示 ---------- */
.ann-notice {
  position: fixed;
  z-index: 450;
  top: 92px;
  left: 50%;
  transform: translate(-50%, 0);
  display: flex;
  align-items: center;
  gap: 11px;
  width: max-content;
  max-width: min(540px, calc(100vw - 28px));
  padding: 10px 12px 10px 13px;
  border-radius: 14px;
  border: 1px solid #ffb48a59;
  background: linear-gradient(120deg, #1e1b3df2, #171a33fa);
  box-shadow: 0 16px 44px #01020b96, inset 0 1px #ffd9c214;
  color: #f4efff;
  backdrop-filter: blur(16px);
}
.ann-notice-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex: none;
  border-radius: 9px;
  color: #ffc9a3;
  background: linear-gradient(135deg, #ff966e33, #ff6f9126);
  border: 1px solid #ffb48a4d;
}
.ann-notice-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  padding-right: 4px;
}
.ann-notice-text small {
  font-size: 11px;
  line-height: 1.4;
  letter-spacing: .1em;
  color: #ffb48a;
}
.ann-notice-text b {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.45;
  letter-spacing: .02em;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  max-width: min(300px, 46vw);
}
.ann-notice-view {
  flex: none;
  height: 30px;
  padding: 0 13px;
  border-radius: 8px;
  border: 1px solid #ffffff2b;
  font-size: 13px;
  font-weight: 600;
  color: #fff;
  background: linear-gradient(113deg, #7052f5, #956bff);
  box-shadow: 0 4px 14px #653bee40, inset 0 1px #e8dfff38;
}
.ann-notice-view:hover {
  background: linear-gradient(115deg, #8165ff, #ab88ff);
}
.ann-notice-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  color: #9fa7c8;
}
.ann-notice-close:hover {
  color: #fff;
  background: #ffffff14;
}
.ann-notice-enter-active,
.ann-notice-leave-active {
  transition: opacity .22s ease, transform .22s ease;
}
.ann-notice-enter-from,
.ann-notice-leave-to {
  opacity: 0;
  transform: translate(-50%, -10px);
}

/* ---------- 公告弹窗 ---------- */
.ann-overlay {
  position: fixed;
  inset: 0;
  z-index: 850;
  display: grid;
  place-items: center;
  padding: 18px;
  background: #020414b8;
  backdrop-filter: blur(9px);
}
.ann-dialog {
  display: flex;
  flex-direction: column;
  width: min(680px, 94vw);
  max-height: min(84dvh, 800px);
  overflow: hidden;
  border-radius: 18px;
  border: 1px solid #a9b7ff3d;
  background: radial-gradient(ellipse 82% 55% at 10% -12%, #3a2f7a59, transparent 70%), linear-gradient(135deg, #1a2040, #0f152b 72%);
  box-shadow: 0 28px 90px #010314a6, inset 0 1px #ffffff12;
  outline: none;
  font-variant-numeric: tabular-nums;
}
.ann-dialog:focus-visible {
  outline: 2px solid #b9abff;
  outline-offset: 2px;
}
.ann-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 22px 24px 18px;
}
.ann-head-title {
  display: flex;
  align-items: center;
  gap: 13px;
  min-width: 0;
}
.ann-mark {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  flex: none;
  border-radius: 12px;
  color: #d3c4ff;
  background: linear-gradient(135deg, #7d5cff38, #a98cff17);
  border: 1px solid #b6a4ff4d;
  box-shadow: inset 0 1px #ffffff14, 0 6px 18px #6a4eec2e;
}
.ann-eyebrow {
  margin: 0 0 2px;
  font-size: 12px;
  line-height: 1.4;
  letter-spacing: 2px;
  color: #a79dda;
}
.ann-head h2 {
  margin: 0;
  font-size: 21px;
  line-height: 1.35;
  font-weight: 600;
  letter-spacing: 1px;
  color: #f3f4ff;
}
.ann-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  color: #b9c2e0;
}
.ann-close:hover {
  color: #fff;
  background: #9680ff26;
}
.ann-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 13px;
  padding: 4px 24px 14px;
  scrollbar-width: thin;
  scrollbar-color: #8a7ce766 transparent;
  overscroll-behavior: contain;
}
.ann-list::-webkit-scrollbar {
  width: 8px;
}
.ann-list::-webkit-scrollbar-thumb {
  background: #a5baff33;
  border-radius: 8px;
}
.ann-list::-webkit-scrollbar-track {
  background: transparent;
}
.ann-item {
  position: relative;
  flex: none;
  padding: 15px 18px 16px 21px;
  border-radius: 14px;
  border: 1px solid #a5baff24;
  background: #0b1125a8;
  overflow: hidden;
}
.ann-item::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 3px;
  background: linear-gradient(180deg, #8ea6ff, #6f7cf0);
  opacity: .85;
}
.ann-item.type-important {
  border-color: #ffab8a3d;
  background: linear-gradient(135deg, #2a1a2bb0, #0d1226a8 62%);
}
.ann-item.type-important::before {
  background: linear-gradient(180deg, #ffb56b, #ff6f8c);
  opacity: 1;
}
.ann-item.type-maintenance {
  border-color: #ffcf8a3d;
  background: linear-gradient(135deg, #241d26a8, #0d1226a8 62%);
}
.ann-item.type-maintenance::before {
  background: linear-gradient(180deg, #ffe0a3, #f0a94d);
}
.ann-item.pinned {
  box-shadow: inset 0 1px #ffffff0a;
}
.ann-item-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 9px;
}
.ann-type {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid transparent;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: .08em;
  white-space: nowrap;
}
.ann-type.type-info {
  color: #c7d2ff;
  background: #7d8cff26;
  border-color: #9aabff4d;
}
.ann-type.type-important {
  color: #ffc9bd;
  background: linear-gradient(113deg, #ff8a6b33, #ff6f8c2e);
  border-color: #ff9b8a66;
}
.ann-type.type-maintenance {
  color: #ffe2a8;
  background: #ffb45424;
  border-color: #ffc9785c;
}
.ann-pin {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 22px;
  padding: 0 7px;
  border-radius: 6px;
  border: 1px solid #ffca7a3d;
  background: #ffca7a1a;
  color: #ffe1a8;
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}
.ann-pin svg {
  transform: rotate(-30deg);
}
.ann-time {
  margin-left: auto;
  font-size: 12px;
  color: #8e99bb;
  white-space: nowrap;
  letter-spacing: .02em;
}
.ann-item h3 {
  margin: 0;
  font-size: 16px;
  line-height: 1.55;
  font-weight: 600;
  letter-spacing: .03em;
  color: #eef0ff;
  overflow-wrap: anywhere;
}
.ann-item.type-important h3 {
  color: #fff0eb;
}
.ann-body {
  margin: 7px 0 0;
  font-size: 14px;
  line-height: 1.88;
  color: #c3cbe4;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.ann-body:empty {
  display: none;
}
.ann-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 54px 0 58px;
  color: #8e99bb;
  font-size: 14px;
  letter-spacing: .04em;
}
.ann-empty svg {
  color: #958bd8;
  opacity: .8;
}
.ann-empty p {
  margin: 0;
}
.ann-foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 15px 24px 19px;
  border-top: 1px solid #a5baff1a;
  background: #0b112599;
}
.ann-total {
  font-size: 12.5px;
  color: #8e99bb;
  letter-spacing: .02em;
}
.ann-confirm {
  height: 38px;
  min-width: 98px;
  padding: 0 22px;
}
.ann-fade-enter-active,
.ann-fade-leave-active {
  transition: opacity .2s ease;
}
.ann-fade-enter-active .ann-dialog,
.ann-fade-leave-active .ann-dialog {
  transition: transform .2s ease, opacity .2s ease;
}
.ann-fade-enter-from,
.ann-fade-leave-to {
  opacity: 0;
}
.ann-fade-enter-from .ann-dialog,
.ann-fade-leave-to .ann-dialog {
  opacity: 0;
  transform: translateY(12px) scale(.985);
}

@media (max-width: 760px) {
  .announce-bell {
    width: 30px;
    height: 30px;
  }
  .ann-notice {
    top: 86px;
    gap: 9px;
    padding: 9px 10px 9px 11px;
  }
  .ann-notice-icon {
    width: 28px;
    height: 28px;
  }
  .ann-notice-text b {
    max-width: min(190px, 38vw);
  }
}
@media (max-width: 620px) {
  .ann-dialog {
    width: min(680px, 96vw);
    max-height: 88dvh;
    border-radius: 15px;
  }
  .ann-head {
    padding: 16px 16px 13px;
  }
  .ann-mark {
    width: 36px;
    height: 36px;
    border-radius: 10px;
  }
  .ann-head h2 {
    font-size: 18px;
  }
  .ann-list {
    padding: 2px 14px 10px;
    gap: 10px;
  }
  .ann-item {
    padding: 13px 13px 14px 16px;
  }
  .ann-item h3 {
    font-size: 15px;
  }
  .ann-body {
    font-size: 13.5px;
    line-height: 1.8;
  }
  .ann-foot {
    padding: 12px 16px 14px;
  }
  .ann-confirm {
    height: 36px;
    min-width: 84px;
    padding: 0 16px;
  }
}
@media (max-width: 420px) {
  .announce-bell {
    width: 28px;
    height: 28px;
  }
}
</style>
