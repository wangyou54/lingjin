export interface Model {
  name: string
  kind: 'chat' | 'image'
  rate: number
  enabled: boolean
}

export interface Channel {
  id: string
  name: string
  provider: string
  baseUrl: string
  keyHint: string
  enabled: boolean
  models: Model[]
}

export interface Connection {
  latency: number
  count: number
}

export interface RegisteredUser {
  disabled:number
  loginAt:string|null
  loginIp:string|null
  registeredAt:string|null
  registerIp:string|null
  bookCount:number
  sessions:number
  id: number
  username: string
  name: string
  points: number
  memberUntil: string | null
}

export interface AdminState {
  account: {
    name: string
    points: number
    memberUntil: string | null
    shopUrl: string
    history: { id: number; delta: number; reason: string; at: string }[]
  }
  channels: Channel[]
  codes: { code: string; points: number; days: number; createdAt: string; usedAt: string | null; userId: number | null }[]
}

export async function sessionMode(): Promise<{ required: boolean; username: string | null }> {
  const res = await fetch('/api/session', { redirect: 'error', cache: 'no-store' })
    .catch(() => { throw new Error('无法连接管理服务，请确认后端已启动。') })
  if (res.status === 404) return { required: false, username: null }
  const mode = await res.json().catch(() => null)
  if (!res.ok || typeof mode?.required !== 'boolean') throw new Error('无法确认账户模式，请刷新后重试。')
  return mode
}

export function createClient(password: () => string, expired: () => void) {
  return async function request<T = { ok: boolean }>(path: string, data?: unknown, method?: string): Promise<T> {
    const response = await fetch('/api/admin/' + path, {
      method: method || (data === undefined ? 'GET' : 'POST'),
      headers: {
        Authorization: 'Bearer ' + password(),
        ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: JSON.stringify(data),
      redirect: 'error',
      cache: 'no-store',
    }).catch(() => { throw new Error('无法连接管理服务，请确认后端已启动。') })
    if (response.status === 401) expired()
    const result = await response.json().catch(() => { throw new Error('管理服务返回了无法识别的内容。') })
    if (!response.ok) throw new Error(result.error || '操作失败，请重试。')
    return result
  }
}

export type Client = ReturnType<typeof createClient>

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请稍后重试。'
}

export function newModel(): Model {
  return { name: '', kind: 'chat', rate: 1, enabled: true }
}

export function modelData(model: Model): Model {
  const { name, kind, rate, enabled } = model
  return { name: name.trim(), kind, rate, enabled }
}

export function matches(query: string, ...values: string[]) {
  return values.join(' ').toLowerCase().includes(query.trim().toLowerCase())
}

export function formatDate(value: string, time = true) {
  const d = new Date(value)
  const pad = (n: number) => String(n).padStart(2, '0')
  const date = [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-')
  return time ? date + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : date
}
