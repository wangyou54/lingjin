<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { ArrowRight, Check, CircleAlert, Clock3, Download, Rocket, X } from 'lucide-vue-next'
import { fetchUpdate, type ReleaseLatest } from '../api'
import { appVersion, compareVersions, displayVersion } from '../version'
import { formatDateTime, isTopModal, lockScroll, popModal, pushModal, readJson, readStorage, safeHttpUrl, trapTab, unlockScroll, writeJson, writeStorage } from './util'

const POLL_MS = 5 * 60_000
const SNOOZE_MS = 60 * 60_000
const NO_URL_SNOOZE_MS = 24 * 60 * 60_000
const DISMISSED_KEY = 'xinggui:update:dismissed'
const SNOOZE_KEY = 'xinggui:update:snooze'
const MODAL_ID = 'update'

const ownVersion = appVersion()
const open = ref(false)
const shown = ref<ReleaseLatest | null>(null)
const dialogEl = ref<HTMLElement | null>(null)

/** 本次页面生命周期内已确认过的强制版本（不落盘：下次启动仍会提示）。 */
let forceAcknowledged: string | null = null
let checking = false
let pollTimer: number | undefined
let lastActive: HTMLElement | null = null

const rawUrl = computed(() => shown.value?.url?.trim() ?? '')
const safeUrl = computed(() => safeHttpUrl(shown.value?.url ?? ''))
const publishedText = computed(() => (shown.value ? formatDateTime(shown.value.publishedAt) : ''))

type SnoozeRecord = { version: string; until: number }

function readSnooze(): SnoozeRecord | null {
  const raw = readJson<unknown>(SNOOZE_KEY, null)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { version, until } = raw as { version?: unknown; until?: unknown }
  if (typeof version !== 'string' || typeof until !== 'number' || !Number.isFinite(until)) return null
  return { version, until }
}

/** 选取比当前版本更新的发布版本；latest 为空、版本号非法或并不更新时返回 null。 */
function pickLatest(info: Awaited<ReturnType<typeof fetchUpdate>>): ReleaseLatest | null {
  const release = info.latest
  if (!release || !release.version) return null
  return compareVersions(release.version, ownVersion) > 0 ? release : null
}

/**
 * 是否应该展示：
 * - 强制更新忽略忽略/稍后提醒，仅本次生命周期内点过主按钮后不再打扰；
 * - 非强制更新遵守「忽略此版本」与 1 小时「稍后提醒」（同版本且未到期）。
 */
function isShowable(release: ReleaseLatest, now = Date.now()): boolean {
  if (release.force) return forceAcknowledged !== release.version
  if (readStorage(DISMISSED_KEY) === release.version) return false
  const snooze = readSnooze()
  if (snooze && snooze.version === release.version && now < snooze.until) return false
  return true
}

function openModal(release: ReleaseLatest): void {
  if (open.value) {
    shown.value = release
    return
  }
  lastActive = document.activeElement instanceof HTMLElement ? document.activeElement : null
  shown.value = release
  open.value = true
  pushModal(MODAL_ID)
  lockScroll()
  nextTick(() => {
    const primary = dialogEl.value?.querySelector<HTMLElement>('.upd-primary')
    ;(primary ?? dialogEl.value)?.focus()
  })
}

function closeModal(): void {
  if (!open.value) return
  open.value = false
  popModal(MODAL_ID)
  unlockScroll()
  const target = lastActive && document.contains(lastActive) ? lastActive : null
  lastActive = null
  if (target) nextTick(() => target.focus())
}

/** 稍后提醒：1 小时内同一版本不再自动弹出；同时也是非强制模式 X / Esc / 遮罩的关闭行为。 */
function snooze(): void {
  if (!shown.value || shown.value.force) return
  writeJson(SNOOZE_KEY, { version: shown.value.version, until: Date.now() + SNOOZE_MS } satisfies SnoozeRecord)
  closeModal()
}

/** 忽略此版本：直到服务端发布更新的版本前都不再提示（强制更新除外）。 */
function ignore(): void {
  if (!shown.value || shown.value.force) return
  writeStorage(DISMISSED_KEY, shown.value.version)
  closeModal()
}

/** 无可用下载地址时的主按钮（我知道了）：强制版本次生命周期不再提示；非强制版本 24 小时内不再提示。 */
function acknowledge(): void {
  if (!shown.value) return
  if (shown.value.force) {
    forceAcknowledged = shown.value.version
    closeModal()
    return
  }
  writeJson(SNOOZE_KEY, { version: shown.value.version, until: Date.now() + NO_URL_SNOOZE_MS } satisfies SnoozeRecord)
  closeModal()
}

/** 点击「下载更新」：新标签页由 <a target="_blank" rel="noopener noreferrer"> 打开；强制模式点击即视为确认更新。 */
function onDownload(): void {
  if (!shown.value) return
  if (shown.value.force) {
    forceAcknowledged = shown.value.version
    closeModal()
  }
}

function onOverlay(): void {
  if (open.value && shown.value && !shown.value.force) snooze()
}

function onDialogKeydown(event: KeyboardEvent): void {
  if (event.key === 'Tab') trapTab(event, dialogEl.value)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !open.value || !isTopModal(MODAL_ID)) return
  // 强制更新必须点主按钮，Esc 不生效。
  if (shown.value?.force) {
    event.preventDefault()
    return
  }
  event.preventDefault()
  snooze()
}

/* ---------- 轮询：挂载时、每 5 分钟、窗口重新获得焦点/回到前台时检查；失败静默 ---------- */
async function check(): Promise<void> {
  if (checking) return
  checking = true
  try {
    const info = await fetchUpdate()
    const release = pickLatest(info)
    if (open.value) {
      // 已打开时保持只展示一个弹窗：服务端发布更高版本则切换内容，版本被撤回则关闭。
      if (release && isShowable(release)) shown.value = release
      else closeModal()
      return
    }
    if (release && isShowable(release)) openModal(release)
  } catch {
    // 后台检查失败（断网、5xx、超时）静默忽略，下个周期重试，不打断写作。
  } finally {
    checking = false
  }
}

function onFocus(): void {
  void check()
}

function onVisibilityChange(): void {
  if (!document.hidden) void check()
}

onMounted(() => {
  void check()
  pollTimer = window.setInterval(() => {
    if (!document.hidden) void check()
  }, POLL_MS)
  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.clearInterval(pollTimer)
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
  <Teleport to="body">
    <Transition name="upd">
      <div v-if="open && shown" class="upd-overlay" :class="{ forced: shown.force }" @click.self="onOverlay">
        <section
          ref="dialogEl"
          class="upd-dialog panel"
          :class="{ forced: shown.force }"
          role="dialog"
          aria-modal="true"
          :aria-label="`发现新版本 ${displayVersion(shown.version)}`"
          aria-labelledby="upd-title"
          aria-describedby="upd-notes"
          tabindex="-1"
          @keydown="onDialogKeydown"
        >
          <header class="upd-head">
            <span class="upd-symbol" aria-hidden="true"><Rocket :size="22" /></span>
            <div class="upd-heading">
              <p class="upd-eyebrow">{{ shown.force ? '重要更新' : '版本更新' }}</p>
              <h2 id="upd-title">发现新版本 {{ displayVersion(shown.version) }}</h2>
            </div>
            <span v-if="shown.force" class="upd-force-tag"><CircleAlert :size="13" aria-hidden="true" />强制更新</span>
            <button v-else class="upd-close" type="button" aria-label="关闭" title="稍后提醒" @click="snooze"><X :size="18" /></button>
          </header>

          <div class="upd-versions">
            <span class="upd-chip"><small>当前版本</small><b>{{ displayVersion(ownVersion) }}</b></span>
            <ArrowRight :size="17" class="upd-arrow" aria-hidden="true" />
            <span class="upd-chip latest"><small>最新版本</small><b>{{ displayVersion(shown.version) }}</b></span>
          </div>

          <div class="upd-notes">
            <h3>更新内容</h3>
            <p id="upd-notes">{{ shown.notes.trim() || '暂无更新说明' }}</p>
          </div>

          <div v-if="publishedText || shown.force" class="upd-meta">
            <span v-if="publishedText" class="upd-time"><Clock3 :size="13" aria-hidden="true" />发布于 {{ publishedText }}</span>
            <span v-if="shown.force" class="upd-force-hint"><CircleAlert :size="13" aria-hidden="true" />此版本为强制更新，请下载新版本后继续使用。</span>
          </div>

          <div v-if="rawUrl && !safeUrl" class="upd-url is-plain">
            <span class="upd-url-label">下载地址：</span><span class="upd-url-text">{{ rawUrl }}</span>
          </div>
          <div v-else-if="safeUrl" class="upd-url">
            <span class="upd-url-label">下载地址：</span>
            <a :href="safeUrl" target="_blank" rel="noopener noreferrer">{{ rawUrl }}</a>
          </div>

          <footer class="upd-actions">
            <template v-if="!shown.force">
              <button class="btn upd-ignore" type="button" @click="ignore">忽略此版本</button>
              <button class="btn" type="button" @click="snooze">稍后提醒</button>
            </template>
            <a
              v-if="safeUrl"
              class="btn primary upd-primary"
              :href="safeUrl"
              target="_blank"
              rel="noopener noreferrer"
              @click="onDownload"
            ><Download :size="17" aria-hidden="true" />下载更新</a>
            <button v-else class="btn primary upd-primary" type="button" @click="acknowledge"><Check :size="17" aria-hidden="true" />我知道了</button>
          </footer>

          <p v-if="!shown.force" class="upd-tip">稍后提醒将在 1 小时后再次提示；忽略此版本后，仅在发布更新版本时提醒。</p>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.upd-overlay {
  position: fixed;
  inset: 0;
  z-index: 900;
  display: grid;
  place-items: center;
  padding: 18px;
  background: #020414c4;
  backdrop-filter: blur(10px);
}
.upd-dialog {
  position: relative;
  width: min(500px, 94vw);
  max-height: 90dvh;
  overflow-y: auto;
  padding: 26px 26px 22px;
  border-radius: 20px;
  border: 1px solid #b0b8ff42;
  background:
    radial-gradient(ellipse 80% 55% at 8% -12%, #4a37a666, transparent 68%),
    radial-gradient(ellipse 60% 45% at 100% 0%, #6a4fd233, transparent 70%),
    linear-gradient(140deg, #1b2145, #10152c 72%);
  box-shadow: 0 30px 100px #010313b8, inset 0 1px #ffffff17;
  outline: none;
  font-variant-numeric: tabular-nums;
  scrollbar-width: thin;
  scrollbar-color: #8a7ce766 transparent;
}
.upd-dialog:focus-visible {
  outline: 2px solid #b9abff;
  outline-offset: 2px;
}
.upd-dialog.forced {
  border-color: #ffb08666;
  background:
    radial-gradient(ellipse 80% 58% at 8% -12%, #7a3a5a66, transparent 68%),
    radial-gradient(ellipse 60% 45% at 100% 0%, #6a4fd240, transparent 70%),
    linear-gradient(140deg, #231d3e, #121329 72%);
  box-shadow: 0 30px 100px #010313c4, 0 0 0 1px #ffb0861f, inset 0 1px #ffe4d617;
}
.upd-head {
  display: flex;
  align-items: flex-start;
  gap: 13px;
}
.upd-symbol {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  flex: none;
  border-radius: 13px;
  color: #ddd2ff;
  background: linear-gradient(135deg, #7d5cff4d, #a98cff1c);
  border: 1px solid #b6a4ff5c;
  box-shadow: inset 0 1px #ffffff17, 0 8px 22px #6a4eec40;
}
.upd-dialog.forced .upd-symbol {
  color: #ffd9c4;
  background: linear-gradient(135deg, #ff8a6b40, #ff6f8c24);
  border-color: #ffb08666;
  box-shadow: inset 0 1px #ffe4d61c, 0 8px 22px #ff6f8c33;
}
.upd-heading {
  flex: 1;
  min-width: 0;
  padding-top: 1px;
}
.upd-eyebrow {
  margin: 0 0 3px;
  font-size: 12px;
  line-height: 1.4;
  letter-spacing: 2px;
  color: #a79dda;
}
.upd-dialog.forced .upd-eyebrow {
  color: #ffb99c;
}
.upd-heading h2 {
  margin: 0;
  font-size: 22px;
  line-height: 1.35;
  font-weight: 600;
  letter-spacing: .04em;
  color: #f4f5ff;
  overflow-wrap: anywhere;
}
.upd-force-tag {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 25px;
  padding: 0 9px;
  margin-top: 2px;
  border-radius: 7px;
  border: 1px solid #ffb08666;
  background: linear-gradient(113deg, #ff8a6b33, #ff6f8c2b);
  color: #ffd0bd;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .04em;
  white-space: nowrap;
}
.upd-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  margin: -2px -4px 0 0;
  border-radius: 9px;
  color: #b9c2e0;
}
.upd-close:hover {
  color: #fff;
  background: #9680ff26;
}

.upd-versions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 20px;
}
.upd-chip {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
  padding: 9px 12px;
  border-radius: 11px;
  border: 1px solid #a5baff29;
  background: #080d1f8c;
}
.upd-chip small {
  font-size: 11px;
  letter-spacing: .08em;
  color: #8e99bb;
  line-height: 1.4;
}
.upd-chip b {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: .03em;
  color: #dfe3f6;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.upd-chip.latest {
  border-color: #b9a4ff59;
  background: linear-gradient(113deg, #7a5cff2e, #a98cff17);
}
.upd-chip.latest b {
  color: #efeaff;
}
.upd-dialog.forced .upd-chip.latest {
  border-color: #ffb08659;
  background: linear-gradient(113deg, #ff8a6b2e, #ff6f8c17);
}
.upd-arrow {
  flex: none;
  color: #9c8fe0;
}

.upd-notes {
  margin-top: 18px;
  padding: 15px 17px 16px;
  border-radius: 13px;
  border: 1px solid #a5baff24;
  background: #080d1f99;
}
.upd-notes h3 {
  margin: 0 0 7px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: .1em;
  color: #c5b9ff;
}
.upd-notes p {
  margin: 0;
  max-height: min(34dvh, 300px);
  overflow-y: auto;
  font-size: 14px;
  line-height: 1.88;
  color: #c8cfe8;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  scrollbar-width: thin;
  scrollbar-color: #8a7ce766 transparent;
}
.upd-notes p:empty {
  display: none;
}

.upd-meta {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-top: 13px;
}
.upd-time,
.upd-force-hint {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: #8e99bb;
}
.upd-force-hint {
  color: #ffbea3;
}

.upd-url {
  margin-top: 11px;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid #a5baff24;
  background: #080d1f80;
  font-size: 12.5px;
  line-height: 1.7;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.upd-url-label {
  color: #8e99bb;
}
.upd-url a {
  color: #bfb1ff;
  text-decoration: underline;
  text-decoration-color: #bfb1ff66;
  text-underline-offset: 3px;
}
.upd-url a:hover {
  color: #efeaff;
}
.upd-url.is-plain .upd-url-text {
  color: #aab2cd;
}

.upd-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 22px;
}
.upd-actions .btn {
  height: 40px;
  padding: 0 17px;
}
.upd-actions .upd-primary {
  min-width: 124px;
  padding: 0 20px;
  font-weight: 600;
}
.upd-actions .upd-ignore {
  margin-right: auto;
  border-color: transparent;
  background: transparent;
  color: #9aa3c2;
  padding: 0 8px;
}
.upd-actions .upd-ignore:hover {
  color: #ffb3bd;
  background: #ff7a8d14;
  border-color: #ff829633;
}
.upd-tip {
  margin: 13px 0 0;
  padding-top: 12px;
  border-top: 1px solid #a5baff1a;
  font-size: 12px;
  line-height: 1.7;
  color: #818bab;
}

.upd-enter-active,
.upd-leave-active {
  transition: opacity .22s ease;
}
.upd-enter-active .upd-dialog,
.upd-leave-active .upd-dialog {
  transition: transform .22s ease, opacity .22s ease;
}
.upd-enter-from,
.upd-leave-to {
  opacity: 0;
}
.upd-enter-from .upd-dialog,
.upd-leave-to .upd-dialog {
  opacity: 0;
  transform: translateY(14px) scale(.98);
}

@media (max-width: 620px) {
  .upd-overlay {
    padding: 12px;
  }
  .upd-dialog {
    width: min(500px, 96vw);
    padding: 20px 17px 17px;
    border-radius: 17px;
  }
  .upd-symbol {
    width: 40px;
    height: 40px;
    border-radius: 11px;
  }
  .upd-heading h2 {
    font-size: 19px;
  }
  .upd-versions {
    margin-top: 16px;
    gap: 7px;
  }
  .upd-chip {
    padding: 8px 10px;
  }
  .upd-chip b {
    font-size: 14px;
  }
  .upd-notes {
    margin-top: 14px;
    padding: 13px 13px 14px;
  }
  .upd-actions {
    margin-top: 18px;
    gap: 8px;
  }
  .upd-actions .btn {
    height: 38px;
    padding: 0 13px;
    font-size: 13px;
  }
  .upd-actions .upd-ignore {
    padding: 0 4px;
  }
  .upd-actions .upd-primary {
    min-width: 0;
    padding: 0 16px;
    margin-left: auto;
  }
  .upd-force-tag {
    margin-top: 0;
  }
}
@media (max-width: 420px) {
  .upd-head {
    gap: 10px;
  }
  .upd-force-tag {
    position: absolute;
    top: 12px;
    right: 12px;
  }
  .upd-dialog.forced .upd-heading h2 {
    padding-right: 4px;
  }
}
</style>
