// 公告中心与更新弹窗共用的轻量工具：本地存储、时间格式化、安全链接、滚动锁与弹窗栈。

/** 读取 localStorage 字符串；隐私模式/禁用存储时返回 null，不抛错。 */
export function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

/** 写入 localStorage 字符串；配额不足或禁用存储时静默失败。 */
export function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // 本地记忆失败只影响未读/忽略状态，不应阻断阅读或写作。
  }
}

/** 读取并解析 JSON；内容缺失或损坏时返回 fallback。 */
export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === null) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** 以 JSON 写入 localStorage；失败时静默降级。 */
export function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 同上：内存状态仍然生效，仅跨刷新/重启的持久化丢失。
  }
}

/** 把 ISO 时间格式化为本地 `YYYY-MM-DD HH:mm`；无效/缺失返回空字符串。 */
export function formatDateTime(value: string): string {
  if (typeof value !== 'string' || !value.trim()) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 仅接受 http/https 绝对地址；其他协议（javascript:、data:、file: 等）或非法文本返回 null。
 * 用于更新弹窗，确保不会把危险地址渲染成可点击链接。
 */
export function safeHttpUrl(value: string): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text) return null
  try {
    const url = new URL(text)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/* ---------- 背景滚动锁（引用计数，允许多个弹窗同时打开） ---------- */
let scrollLocks = 0
let previousOverflow = ''

export function lockScroll(): void {
  if (typeof document === 'undefined') return
  if (scrollLocks === 0) {
    previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
  scrollLocks++
}

export function unlockScroll(): void {
  if (typeof document === 'undefined' || scrollLocks === 0) return
  scrollLocks--
  if (scrollLocks === 0) {
    document.body.style.overflow = previousOverflow
    previousOverflow = ''
  }
}

/* ---------- 弹窗栈：只有最上层弹窗响应 Esc ---------- */
const modalStack: string[] = []

export function pushModal(id: string): void {
  const existing = modalStack.indexOf(id)
  if (existing >= 0) modalStack.splice(existing, 1)
  modalStack.push(id)
}

export function popModal(id: string): void {
  const index = modalStack.lastIndexOf(id)
  if (index >= 0) modalStack.splice(index, 1)
}

export function isTopModal(id: string): boolean {
  return modalStack[modalStack.length - 1] === id
}

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/** 简易焦点循环：Tab 在弹窗内首尾相接，避免键盘焦点跑到遮罩后的页面。 */
export function trapTab(event: KeyboardEvent, container: HTMLElement | null): void {
  if (event.key !== 'Tab' || !container) return
  const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter(el => el.getClientRects().length > 0 && el.getAttribute('aria-hidden') !== 'true')
  if (!items.length) {
    event.preventDefault()
    container.focus()
    return
  }
  const first = items[0]
  const last = items[items.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (event.shiftKey) {
    if (!active || active === first || active === container || !container.contains(active)) {
      event.preventDefault()
      last.focus()
    }
  } else if (!active || active === last || !container.contains(active)) {
    event.preventDefault()
    first.focus()
  }
}
