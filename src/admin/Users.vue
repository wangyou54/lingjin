<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Coins, Eye, EyeOff, KeyRound, Mail, Search, ShieldCheck, Trash2, UserPlus, UsersRound } from 'lucide-vue-next'
import AdminDialog from './AdminDialog.vue'
import Pager from './Pager.vue'
import { errorText, formatDate, matches, type Client, type NewUserInput, type UserManagePayload, type RegisteredUser as User } from './api'

const props = defineProps<{ users: User[]; request: Client; logs: boolean }>()
const emit = defineEmits<{ refresh: []; ledger: [id: number]; toast: [text: string] }>()

type EventItem = { id: number; userId: number | null; username: string | null; email: string | null; action: string; ip: string; at: string; detail: string }
type LegacyAction = 'membership' | 'logout' | 'disable' | 'enable'
type ManageTab = 'account' | 'points' | 'password' | 'email' | 'delete'

const labels: Record<LegacyAction, string> = { disable: '停用账户', enable: '恢复账户', membership: '调整会员', logout: '强制下线' }
const legacyActions: LegacyAction[] = ['membership', 'logout', 'disable', 'enable']
const manageTabs: { key: ManageTab; label: string }[] = [
  { key: 'account', label: '账户状态' },
  { key: 'points', label: '积分' },
  { key: 'password', label: '密码' },
  { key: 'email', label: '邮箱' },
  { key: 'delete', label: '删除用户' },
]

const usernamePattern = /^[\p{Script=Han}A-Za-z0-9_.-]+$/u
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const query = ref(''), filter = ref(''), page = ref(1), events = ref<EventItem[]>([])
const target = ref<User>(), action = ref<LegacyAction | ''>(''), reason = ref(''), days = ref(30), busy = ref(false), error = ref('')
const notice = ref('')
const historyError = ref(''), historyLoading = ref(false)
const manageTab = ref<ManageTab>('account')

const pointDir = ref<'add' | 'deduct'>('add')
const pointAmount = ref(0)
const pointReason = ref('')
const newPassword = ref(''), showNewPassword = ref(false), passwordReason = ref('')
const newEmail = ref(''), emailReason = ref(''), clearEmail = ref(false)
const deleteReason = ref(''), deleteConfirm = ref('')

const createOpen = ref(false), creating = ref(false), createError = ref(''), createShowPass = ref(false)
const createForm = reactive({ username: '', password: '', name: '', email: '', points: 0, memberDays: 0 })

const vip = (u: User) => !!u.memberUntil && Date.parse(u.memberUntil) > Date.now()
const date = (v: string | null) => (v ? formatDate(v) : '—')

const rows = computed(() => props.users.filter(u => matches(query.value, u.name, u.username, u.email || '', String(u.id), u.loginIp || '', u.registerIp || '') &&
  (!filter.value || ({ disabled: !!u.disabled, enabled: !u.disabled, vip: vip(u), session: u.sessions > 0 } as Record<string, boolean>)[filter.value])).reverse())
const records = computed(() => events.value.filter(e => matches(query.value, e.username || '', e.email || '', e.ip, e.action, e.detail)))
const stats = computed(() => [['注册用户', props.users.length], ['有效会员', props.users.filter(vip).length], ['已停用', props.users.filter(u => u.disabled).length]])
watch([query, filter], () => { page.value = 1 })

const usernameCount = computed(() => Array.from(createForm.username).length)
const nameCount = computed(() => Array.from(createForm.name).length)
const reasonCount = computed(() => Array.from(reason.value.trim()).length)
const pointReasonCount = computed(() => Array.from(pointReason.value.trim()).length)
const passwordReasonCount = computed(() => Array.from(passwordReason.value.trim()).length)
const emailReasonCount = computed(() => Array.from(emailReason.value.trim()).length)
const deleteReasonCount = computed(() => Array.from(deleteReason.value.trim()).length)
const deleteReady = computed(() => deleteConfirm.value.trim() === '删除' && deleteReason.value.trim().length > 0)
const pointAfter = computed<number | null>(() => {
  const t = target.value
  const amt = pointAmount.value
  if (!t || typeof amt !== 'number' || !Number.isInteger(amt) || amt <= 0 || amt > 1000000) return null
  return t.points + (pointDir.value === 'add' ? amt : -amt)
})

let version = 0
async function history(id?: number) {
  const v = ++version
  historyError.value = ''
  events.value = []
  historyLoading.value = true
  try {
    const data = await props.request<{ events: EventItem[] }>('events' + (id ? '?userId=' + id : ''))
    if (v === version) events.value = data.events
  } catch (e) {
    if (v === version) historyError.value = errorText(e)
  } finally {
    if (v === version) historyLoading.value = false
  }
}
watch(() => [props.logs, props.users], () => { if (props.logs) history() }, { immediate: true })
watch(() => props.logs, () => {
  page.value = 1
  query.value = ''
  filter.value = ''
  target.value = undefined
  error.value = ''
  notice.value = ''
  createOpen.value = false
  createError.value = ''
})

function resetManageState() {
  action.value = ''
  reason.value = ''
  days.value = 30
  manageTab.value = 'account'
  error.value = ''
  notice.value = ''
  pointDir.value = 'add'
  pointAmount.value = 0
  pointReason.value = ''
  newPassword.value = ''
  showNewPassword.value = false
  passwordReason.value = ''
  newEmail.value = ''
  emailReason.value = ''
  clearEmail.value = false
  deleteReason.value = ''
  deleteConfirm.value = ''
}

function inspect(u: User) {
  resetManageState()
  target.value = u
  history(u.id)
}

function closeInspect() {
  if (busy.value) return
  target.value = undefined
  error.value = ''
  notice.value = ''
}

function selectTab(tab: ManageTab) {
  if (busy.value) return
  manageTab.value = tab
  error.value = ''
  notice.value = ''
}

function selectAction(key: LegacyAction) {
  action.value = key
  reason.value = ''
  error.value = ''
  notice.value = ''
}

async function runManage(payload: UserManagePayload, message: string): Promise<boolean> {
  if (busy.value) return false
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    await props.request('users/manage', payload)
    notice.value = message
    emit('toast', message)
    emit('refresh')
    return true
  } catch (e) {
    error.value = errorText(e)
    return false
  } finally {
    busy.value = false
  }
}

async function manage() {
  const t = target.value
  const act = action.value
  if (!t || busy.value) return
  if (!act) { error.value = '请先选择要执行的账户操作。'; return }
  const r = reason.value.trim()
  if (!r) { error.value = '请填写操作原因。'; return }
  if (Array.from(r).length > 150) { error.value = '操作原因不能超过 150 个字符。'; return }
  let payload: UserManagePayload
  if (act === 'membership') {
    const d = days.value
    if (typeof d !== 'number' || !Number.isInteger(d) || d === 0) { error.value = '调整天数须为非零整数（正数延长，负数缩短）。'; return }
    if (d < -3650 || d > 3650) { error.value = '调整天数须在 -3650 至 3650 之间。'; return }
    payload = { userId: t.id, action: 'membership', reason: r, days: d }
  } else {
    payload = { userId: t.id, action: act, reason: r }
  }
  if (await runManage(payload, labels[act] + '成功')) target.value = undefined
}

async function submitPoints() {
  const t = target.value
  if (!t || busy.value) return
  const amt = pointAmount.value
  if (typeof amt !== 'number' || !Number.isInteger(amt) || amt <= 0 || amt > 1000000) {
    error.value = '调整积分数量须为 1 至 1,000,000 的整数。'
    return
  }
  const r = pointReason.value.trim()
  if (!r) { error.value = '请填写调整原因。'; return }
  if (Array.from(r).length > 80) { error.value = '调整原因不能超过 80 个字符。'; return }
  const delta = pointDir.value === 'add' ? amt : -amt
  if (-delta > t.points) {
    error.value = '扣减数量不能超过该用户当前积分（' + t.points.toLocaleString() + '）。'
    return
  }
  const ok = await runManage(
    { userId: t.id, action: 'points', delta, reason: r },
    (delta > 0 ? '已增加 ' : '已扣减 ') + amt.toLocaleString() + ' 积分',
  )
  if (ok && target.value) {
    target.value = { ...target.value, points: target.value.points + delta }
    pointAmount.value = 0
    pointReason.value = ''
  }
}

async function submitPassword() {
  const t = target.value
  if (!t || busy.value) return
  const pass = newPassword.value
  if (pass.length < 8 || pass.length > 128) { error.value = '新密码长度须为 8 至 128 个字符。'; return }
  const r = passwordReason.value.trim()
  if (Array.from(r).length > 150) { error.value = '操作原因不能超过 150 个字符。'; return }
  const payload: UserManagePayload = { userId: t.id, action: 'password', password: pass }
  if (r) payload.reason = r
  const ok = await runManage(payload, '密码已重置')
  if (ok) {
    newPassword.value = ''
    showNewPassword.value = false
    passwordReason.value = ''
  }
}

async function submitEmail() {
  const t = target.value
  if (!t || busy.value) return
  const raw = newEmail.value.trim()
  const clearing = clearEmail.value || raw === ''
  if (!clearing && !emailPattern.test(raw)) { error.value = '请输入有效的邮箱地址。'; return }
  const r = emailReason.value.trim()
  if (Array.from(r).length > 150) { error.value = '操作原因不能超过 150 个字符。'; return }
  const email = clearing ? '' : raw
  const payload: UserManagePayload = { userId: t.id, action: 'email', email }
  if (r) payload.reason = r
  const ok = await runManage(payload, clearing ? '邮箱已清除' : '邮箱已更新')
  if (ok && target.value) {
    target.value = { ...target.value, email: clearing ? null : email, emailVerifiedAt: clearing ? null : new Date().toISOString() }
    newEmail.value = ''
    emailReason.value = ''
    clearEmail.value = false
  }
}

async function submitDelete() {
  const t = target.value
  if (!t || busy.value) return
  const r = deleteReason.value.trim()
  if (!r) { error.value = '请填写删除原因。'; return }
  if (Array.from(r).length > 150) { error.value = '删除原因不能超过 150 个字符。'; return }
  if (deleteConfirm.value.trim() !== '删除') { error.value = '请输入「删除」以确认删除操作。'; return }
  if (await runManage({ userId: t.id, action: 'delete', reason: r }, '用户已删除')) target.value = undefined
}

function openCreate() {
  createError.value = ''
  createForm.username = ''
  createForm.password = ''
  createForm.name = ''
  createForm.email = ''
  createForm.points = 0
  createForm.memberDays = 0
  createShowPass.value = false
  createOpen.value = true
}

function closeCreate() {
  if (creating.value) return
  createOpen.value = false
  createError.value = ''
}

async function createUser() {
  if (creating.value) return
  const username = createForm.username.trim()
  const password = createForm.password
  const name = createForm.name.trim()
  const email = createForm.email.trim()
  const points = createForm.points
  const memberDays = createForm.memberDays
  const uLen = Array.from(username).length
  if (!username) { createError.value = '请填写用户名。'; return }
  if (uLen < 3 || uLen > 32) { createError.value = '用户名长度须为 3 至 32 个字符。'; return }
  if (!usernamePattern.test(username)) { createError.value = '用户名仅支持汉字、英文字母、数字、点、下划线和连字符。'; return }
  if (password.length < 8 || password.length > 128) { createError.value = '登录密码长度须为 8 至 128 个字符。'; return }
  if (Array.from(name).length > 32) { createError.value = '昵称不能超过 32 个字符。'; return }
  if (email && !emailPattern.test(email)) { createError.value = '请输入有效的邮箱地址。'; return }
  if (typeof points !== 'number' || !Number.isInteger(points) || points < 0 || points > 1000000) {
    createError.value = '初始积分须为 0 至 1,000,000 的整数。'
    return
  }
  if (typeof memberDays !== 'number' || !Number.isInteger(memberDays) || memberDays < 0 || memberDays > 3650) {
    createError.value = '会员天数须为 0 至 3650 的整数。'
    return
  }
  const payload: NewUserInput = { username, password, points, memberDays }
  if (name) payload.name = name
  if (email) payload.email = email
  creating.value = true
  createError.value = ''
  try {
    await props.request('users/create', payload)
    createOpen.value = false
    emit('toast', '用户创建成功')
    emit('refresh')
  } catch (e) {
    createError.value = errorText(e)
  } finally {
    creating.value = false
  }
}
</script>
<template>
  <div v-if="!logs" class="xa-stats"><article v-for="[title, n] in stats" :key="title" class="xa-panel"><span>{{ title }}</span><strong>{{ n }}</strong></article></div>
  <div class="xa-panel xa-list">
    <div class="xa-tools xa-between user-tools">
      <div class="xa-input"><Search /><input v-model="query" type="search" :placeholder="logs ? '搜索账号、邮箱、IP 或操作' : '搜索用户名、邮箱、笔名、ID 或 IP'" aria-label="搜索" data-testid="user-search" /></div>
      <div v-if="!logs" class="xa-row user-tool-actions">
        <select v-model="filter" aria-label="账户筛选" data-testid="user-filter"><option value="">全部用户</option><option value="enabled">正常</option><option value="disabled">已停用</option><option value="vip">有效会员</option><option value="session">有有效会话</option></select>
        <button type="button" class="xa-btn xa-primary" data-testid="user-create-open" @click="openCreate"><UserPlus /> 新建用户</button>
      </div>
      <span v-else class="xa-muted">最近 500 条记录</span>
    </div>
    <p v-if="historyError && !target" class="xa-error user-list-error" role="alert">{{ historyError }}</p>
    <div v-if="!(logs ? records : rows).length" class="xa-empty"><UsersRound /><h3>{{ query || filter ? '未找到匹配记录' : logs ? '暂无安全记录' : '暂无注册用户' }}</h3><p v-if="!query && !filter && !logs">可点击右上角「新建用户」为写作端创建账号。</p><button v-if="!query && !filter && !logs" type="button" class="xa-btn xa-primary" data-testid="user-empty-create" @click="openCreate"><UserPlus /> 新建用户</button></div>
    <div class="xa-scroll" v-else>
      <table v-if="!logs">
        <thead><tr><th>账号 / 笔名</th><th>最近登录 IP / 时间</th><th>注册 IP / 时间</th><th>会员 / 积分</th><th>作品 / 会话</th><th>状态</th><th>操作</th></tr></thead>
        <tbody><tr v-for="u in rows.slice((page - 1) * 10, page * 10)" :key="u.id">
          <td><strong>{{ u.username }}</strong><small>#{{ u.id }} · {{ u.name }}</small><small>{{ u.email || '未绑定邮箱' }}</small></td>
          <td>{{ u.loginIp || '—' }}<small>{{ date(u.loginAt) }}</small></td>
          <td>{{ u.registerIp || '—' }}<small>{{ date(u.registeredAt) }}</small></td>
          <td>{{ vip(u) ? date(u.memberUntil).slice(0, 10) + ' 到期' : '普通用户' }}<small>{{ u.points.toLocaleString() }} 积分</small></td>
          <td>{{ u.bookCount }} 部<small>{{ u.sessions }} 个会话</small></td>
          <td :class="{ 'xa-danger': u.disabled }">{{ u.disabled ? '已停用' : '正常' }}</td>
          <td><div class="xa-row"><button type="button" class="xa-btn" :data-testid="'user-manage-' + u.id" @click="inspect(u)">管理</button><button type="button" class="xa-link" :data-testid="'user-ledger-' + u.id" @click="emit('ledger', u.id)">积分</button></div></td>
        </tr></tbody>
      </table>
      <table v-else><thead><tr><th>时间</th><th>账号</th><th>操作</th><th>来源 IP</th><th>说明</th></tr></thead>
        <tbody><tr v-for="e in records.slice((page - 1) * 10, page * 10)" :key="e.id"><td>{{ date(e.at) }}</td><td>{{ e.username || '管理端' }}<small v-if="e.email">{{ e.email }}</small></td><td>{{ e.action }}</td><td>{{ e.ip }}</td><td>{{ e.detail || '—' }}</td></tr></tbody>
      </table>
    </div>
    <Pager v-model="page" :total="logs ? records.length : rows.length" :size="10" />
  </div>

  <AdminDialog v-if="createOpen" title="新建用户" wide :busy="creating" :error="createError" @close="closeCreate">
    <form id="xa-user-create-form" class="xa-stack" novalidate @submit.prevent="createUser">
      <p class="user-create-intro">创建写作端账号并设置初始状态。管理员创建的账号填写邮箱即视为已验证，可直接使用邮箱登录；其余信息之后可在「管理」中调整。</p>
      <div class="user-form-grid">
        <label class="xa-field" for="xa-user-new-username">
          <span class="field-label"><span>用户名 <em class="req" aria-hidden="true">*</em></span><small class="count">{{ usernameCount }}/32</small></span>
          <input id="xa-user-new-username" v-model="createForm.username" data-testid="user-create-username" type="text" autocomplete="off" spellcheck="false" maxlength="32" placeholder="3–32 位汉字、字母、数字或 . _ -" aria-required="true" :disabled="creating" />
          <small>3–32 个字符，支持汉字、英文字母、数字、点、下划线和连字符。</small>
        </label>
        <label class="xa-field" for="xa-user-new-name">
          <span class="field-label"><span>昵称（可选）</span><small class="count">{{ nameCount }}/32</small></span>
          <input id="xa-user-new-name" v-model="createForm.name" data-testid="user-create-name" type="text" autocomplete="off" maxlength="32" placeholder="留空默认与用户名一致" :disabled="creating" />
          <small>显示在写作端与后台，最多 32 个字符；留空默认使用用户名。</small>
        </label>
        <label class="xa-field" for="xa-user-new-password">
          <span class="field-label"><span>登录密码 <em class="req" aria-hidden="true">*</em></span><small class="count">{{ createForm.password.length }}/128</small></span>
          <div class="xa-input user-pass">
            <input id="xa-user-new-password" v-model="createForm.password" data-testid="user-create-password" :type="createShowPass ? 'text' : 'password'" autocomplete="new-password" maxlength="128" placeholder="8–128 位登录密码" aria-required="true" :disabled="creating" />
            <button type="button" class="xa-icon" :aria-label="createShowPass ? '隐藏密码' : '显示密码'" :title="createShowPass ? '隐藏密码' : '显示密码'" :disabled="creating" @click="createShowPass = !createShowPass"><EyeOff v-if="createShowPass" /><Eye v-else /></button>
          </div>
          <small>8–128 个字符，区分大小写；请通过安全渠道告知用户。</small>
        </label>
        <label class="xa-field" for="xa-user-new-email">
          <span class="field-label"><span>邮箱（可选）</span></span>
          <input id="xa-user-new-email" v-model="createForm.email" data-testid="user-create-email" type="email" inputmode="email" autocomplete="off" spellcheck="false" maxlength="254" placeholder="例如 user@example.com" :disabled="creating" />
          <small>填写后视为已验证，可直接用于邮箱登录；留空则不绑定邮箱。</small>
        </label>
        <label class="xa-field" for="xa-user-new-points">
          <span class="field-label"><span>初始积分</span><small class="count">0–1,000,000</small></span>
          <input id="xa-user-new-points" v-model.number="createForm.points" data-testid="user-create-points" type="number" min="0" max="1000000" step="1" inputmode="numeric" :disabled="creating" />
          <small>非负整数，默认 0；赠送的积分会记入积分流水。</small>
        </label>
        <label class="xa-field" for="xa-user-new-days">
          <span class="field-label"><span>会员天数</span><small class="count">0–3650</small></span>
          <input id="xa-user-new-days" v-model.number="createForm.memberDays" data-testid="user-create-days" type="number" min="0" max="3650" step="1" inputmode="numeric" :disabled="creating" />
          <small>非负整数，默认 0；大于 0 时立即开通对应天数会员。</small>
        </label>
      </div>
      <p class="xa-muted user-form-note">创建后可在「管理」中调整会员、积分、密码与邮箱，或删除账号。同一用户名与邮箱不可重复使用。</p>
    </form>
    <template #footer>
      <button type="button" class="xa-btn" :disabled="creating" @click="closeCreate">取消</button>
      <button type="submit" form="xa-user-create-form" class="xa-btn xa-primary" data-testid="user-create-submit" :disabled="creating"><UserPlus /> {{ creating ? '创建中…' : '创建用户' }}</button>
    </template>
  </AdminDialog>

  <AdminDialog v-if="target" :title="'管理用户 · ' + target.username" wide :busy="busy" :error="error" @close="closeInspect">
    <div class="user-manage">
      <div class="user-summary">
        <div class="user-summary-head">
          <div><strong>{{ target.username }}</strong><span class="xa-muted">#{{ target.id }} · {{ target.name }}</span></div>
          <div class="xa-row user-tags">
            <span class="xa-tag" :class="target.disabled ? 'xa-tag-danger' : 'xa-tag-good'">{{ target.disabled ? '已停用' : '正常' }}</span>
            <span class="xa-tag" :class="vip(target) ? 'xa-tag-warn' : 'xa-tag-muted'">{{ vip(target) ? '有效会员' : '普通用户' }}</span>
          </div>
        </div>
        <div class="user-facts">
          <div><span>积分</span><strong>{{ target.points.toLocaleString() }}</strong></div>
          <div><span>会员到期</span><strong>{{ vip(target) ? date(target.memberUntil) : '—' }}</strong></div>
          <div><span>有效会话</span><strong>{{ target.sessions }} 个</strong></div>
          <div><span>作品</span><strong>{{ target.bookCount }} 部</strong></div>
          <div class="user-fact-wide"><span>登录邮箱</span><strong>{{ target.email || '未绑定' }}<small v-if="target.email"> · {{ target.emailVerifiedAt ? '已验证' : '未验证' }}</small></strong></div>
        </div>
        <p class="xa-muted user-meta">注册 IP：{{ target.registerIp || '—' }} · 注册时间：{{ date(target.registeredAt) }}<br />最近登录 IP：{{ target.loginIp || '—' }} · 最近登录：{{ date(target.loginAt) }}</p>
      </div>

      <div class="xa-tabs user-manage-tabs" role="tablist" aria-label="用户管理操作">
        <button v-for="tab in manageTabs" :key="tab.key" type="button" role="tab" :aria-selected="manageTab === tab.key" :data-testid="'user-tab-' + tab.key" :class="{ 'user-tab-danger': tab.key === 'delete' }" :disabled="busy" @click="selectTab(tab.key)">{{ tab.label }}</button>
      </div>
      <p v-if="notice" class="xa-good user-notice" role="status">{{ notice }}</p>

      <div v-if="manageTab === 'account'" class="xa-stack user-panel" role="tabpanel" aria-label="账户状态">
        <div class="user-actions">
          <button v-for="key in legacyActions" :key="key" type="button" class="xa-btn" :class="{ 'xa-primary': action === key, 'xa-danger': (key === 'disable' || key === 'logout') && action !== key }" :aria-pressed="action === key" :data-testid="'user-action-' + key" :disabled="busy" @click="selectAction(key)">{{ labels[key] }}</button>
        </div>
        <template v-if="action">
          <label v-if="action === 'membership'" class="xa-field" for="xa-user-days">
            <span class="field-label"><span>调整天数（正数延长，负数缩短）</span></span>
            <input id="xa-user-days" v-model.number="days" data-testid="user-account-days" type="number" min="-3650" max="3650" step="1" :disabled="busy" />
            <small>-3650 至 3650 的非零整数；正数延长会员有效期，负数缩短有效期。</small>
          </label>
          <p v-if="action === 'disable' || action === 'logout'" class="xa-muted user-panel-hint">该账号的所有设备将立即退出，未保存的改动可能丢失。{{ action === 'disable' ? '停用后用户将无法登录写作端，直至恢复账户。' : '' }}</p>
          <label class="xa-field" for="xa-user-reason">
            <span class="field-label"><span>操作原因 <em class="req" aria-hidden="true">*</em></span><small class="count">{{ reasonCount }}/150</small></span>
            <input id="xa-user-reason" v-model="reason" data-testid="user-account-reason" type="text" maxlength="150" placeholder="必填，填写原因以便后续核查" aria-required="true" :disabled="busy" />
            <small>必填，最多 150 个字符，将写入该用户与后台的账户记录。</small>
          </label>
        </template>
        <p v-else class="xa-muted user-panel-hint">请选择要执行的账户操作：调整会员、强制下线、停用或恢复账户。</p>
      </div>

      <div v-else-if="manageTab === 'points'" class="xa-stack user-panel" role="tabpanel" aria-label="调整积分">
        <h3 class="user-section-title"><Coins :size="16" /> 调整积分</h3>
        <div class="user-points-dir" role="radiogroup" aria-label="积分调整方向">
          <button type="button" role="radio" :aria-checked="pointDir === 'add'" class="xa-btn" :class="{ 'xa-primary': pointDir === 'add' }" data-testid="user-points-add" :disabled="busy" @click="pointDir = 'add'; error = ''; notice = ''">增加积分</button>
          <button type="button" role="radio" :aria-checked="pointDir === 'deduct'" class="xa-btn" :class="{ 'xa-primary': pointDir === 'deduct' }" data-testid="user-points-deduct" :disabled="busy" @click="pointDir = 'deduct'; error = ''; notice = ''">扣减积分</button>
        </div>
        <label class="xa-field" for="xa-user-point-amount">
          <span class="field-label"><span>积分数量 <em class="req" aria-hidden="true">*</em></span></span>
          <input id="xa-user-point-amount" v-model.number="pointAmount" data-testid="user-points-amount" type="number" min="1" max="1000000" step="1" inputmode="numeric" placeholder="请输入正整数，最多 1,000,000" aria-required="true" :disabled="busy" />
          <small>1 至 1,000,000 的整数；{{ pointDir === 'add' ? '增加' : '扣减' }}数量不能超过单次上限。</small>
        </label>
        <label class="xa-field" for="xa-user-point-reason">
          <span class="field-label"><span>调整原因 <em class="req" aria-hidden="true">*</em></span><small class="count">{{ pointReasonCount }}/80</small></span>
          <input id="xa-user-point-reason" v-model="pointReason" data-testid="user-points-reason" type="text" maxlength="80" placeholder="必填，例如：活动奖励 / 误操作扣回" aria-required="true" :disabled="busy" />
          <small>必填，最多 80 个字符，将写入积分流水与该用户的账户记录。</small>
        </label>
        <p class="xa-muted user-preview">
          当前 <strong>{{ target.points.toLocaleString() }}</strong> 积分；{{ pointDir === 'add' ? '增加' : '扣减' }}后预计为
          <strong :class="{ 'user-preview-warn': pointAfter !== null && pointAfter < 0 }">{{ pointAfter === null ? '—' : pointAfter.toLocaleString() }}</strong> 积分。
          <span v-if="pointAfter !== null && pointAfter < 0" class="user-preview-warn">扣减数量不能超过当前积分。</span>
        </p>
      </div>

      <div v-else-if="manageTab === 'password'" class="xa-stack user-panel" role="tabpanel" aria-label="重置密码">
        <h3 class="user-section-title"><KeyRound :size="16" /> 重置密码</h3>
        <p class="xa-muted user-panel-hint">重置后旧密码立即失效，该用户所有已登录设备将退出，需使用新密码重新登录；请通过安全渠道告知用户。新密码不会显示在记录中。</p>
        <label class="xa-field" for="xa-user-new-password">
          <span class="field-label"><span>新密码 <em class="req" aria-hidden="true">*</em></span><small class="count">{{ newPassword.length }}/128</small></span>
          <div class="xa-input user-pass">
            <input id="xa-user-new-password" v-model="newPassword" data-testid="user-password-input" :type="showNewPassword ? 'text' : 'password'" autocomplete="new-password" maxlength="128" placeholder="8–128 位新密码" aria-required="true" :disabled="busy" />
            <button type="button" class="xa-icon" :aria-label="showNewPassword ? '隐藏密码' : '显示密码'" :title="showNewPassword ? '隐藏密码' : '显示密码'" :disabled="busy" @click="showNewPassword = !showNewPassword"><EyeOff v-if="showNewPassword" /><Eye v-else /></button>
          </div>
          <small>8–128 个字符，区分大小写。</small>
        </label>
        <label class="xa-field" for="xa-user-password-reason">
          <span class="field-label"><span>操作原因（可选）</span><small class="count">{{ passwordReasonCount }}/150</small></span>
          <input id="xa-user-password-reason" v-model="passwordReason" data-testid="user-password-reason" type="text" maxlength="150" placeholder="留空默认记录为「管理员重置密码」" :disabled="busy" />
        </label>
      </div>

      <div v-else-if="manageTab === 'email'" class="xa-stack user-panel" role="tabpanel" aria-label="修改邮箱">
        <h3 class="user-section-title"><Mail :size="16" /> 修改邮箱</h3>
        <p class="xa-muted user-panel-hint">当前邮箱：<strong>{{ target.email || '未绑定' }}</strong><template v-if="target.email">（{{ target.emailVerifiedAt ? '已验证' : '未验证' }}）</template>。修改或清除邮箱后该用户所有已登录设备将退出；新邮箱会被视为已验证，并可用于邮箱登录。</p>
        <label class="xa-field" for="xa-user-new-email">
          <span class="field-label"><span>新邮箱</span></span>
          <input id="xa-user-new-email" v-model="newEmail" data-testid="user-email-input" type="email" inputmode="email" autocomplete="off" spellcheck="false" maxlength="254" :placeholder="clearEmail ? '将清除当前邮箱' : '输入新邮箱；留空保存即清除邮箱'" :disabled="busy || clearEmail" />
          <small>请输入有效邮箱地址，不能与其他账号重复；留空保存或勾选下方选项将清除邮箱。</small>
        </label>
        <label class="xa-check user-clear-check"><input v-model="clearEmail" data-testid="user-email-clear" type="checkbox" :disabled="busy" /> 清除邮箱（解绑当前邮箱）</label>
        <label class="xa-field" for="xa-user-email-reason">
          <span class="field-label"><span>操作原因（可选）</span><small class="count">{{ emailReasonCount }}/150</small></span>
          <input id="xa-user-email-reason" v-model="emailReason" data-testid="user-email-reason" type="text" maxlength="150" placeholder="填写原因以便后续核查" :disabled="busy" />
        </label>
      </div>

      <div v-else-if="manageTab === 'delete'" class="xa-stack user-panel" role="tabpanel" aria-label="删除用户">
        <h3 class="user-section-title user-section-danger"><Trash2 :size="16" /> 删除用户</h3>
        <div class="user-danger-note" role="note">
          <strong>删除后不可恢复。</strong>将永久删除该用户的账号、作品、样式、会话、积分流水与账户记录；该用户兑换过的兑换码会保留，但不再关联此账号。该操作同时写入安全记录，仅在确需清理账号时使用。
        </div>
        <label class="xa-field" for="xa-user-delete-reason">
          <span class="field-label"><span>删除原因 <em class="req" aria-hidden="true">*</em></span><small class="count">{{ deleteReasonCount }}/150</small></span>
          <input id="xa-user-delete-reason" v-model="deleteReason" data-testid="user-delete-reason" type="text" maxlength="150" placeholder="必填，将写入安全记录以便审计" aria-required="true" :disabled="busy" />
        </label>
        <label class="xa-field" for="xa-user-delete-confirm">
          <span class="field-label"><span>输入「删除」以确认 <em class="req" aria-hidden="true">*</em></span></span>
          <input id="xa-user-delete-confirm" v-model="deleteConfirm" data-testid="user-delete-confirm-input" type="text" autocomplete="off" spellcheck="false" maxlength="10" placeholder="请输入「删除」两个字" aria-required="true" :disabled="busy" />
          <small>即将永久删除 <strong>{{ target.username }}</strong>（#{{ target.id }}）及其全部作品与记录，此操作无法撤销。</small>
        </label>
      </div>

      <section class="user-history" aria-label="账户记录">
        <h3><ShieldCheck :size="16" /> 账户记录</h3>
        <p v-if="historyLoading" class="xa-muted user-panel-hint">正在加载账户记录…</p>
        <p v-else-if="historyError" class="xa-error" role="alert">{{ historyError }}</p>
        <div v-else-if="events.length" class="xa-scroll logs"><table><thead><tr><th>时间</th><th>操作</th><th>来源 IP</th><th>说明</th></tr></thead>
          <tbody><tr v-for="e in events" :key="e.id"><td>{{ date(e.at) }}</td><td>{{ e.action }}</td><td>{{ e.ip }}</td><td>{{ e.detail || '—' }}</td></tr></tbody></table></div>
        <p v-else class="xa-muted user-panel-hint">暂无账户记录。</p>
      </section>
    </div>
    <template #footer>
      <button type="button" class="xa-btn" data-testid="user-manage-close" :disabled="busy" @click="closeInspect">关闭</button>
      <template v-if="manageTab === 'account'">
        <button type="button" class="xa-btn xa-primary" data-testid="user-account-submit" :disabled="busy || !action || !reason.trim() || reasonCount > 150 || (action === 'membership' && (typeof days !== 'number' || !Number.isInteger(days) || days === 0 || days < -3650 || days > 3650))" @click="manage">{{ busy ? '处理中…' : action ? '确认' + labels[action] : '确认执行' }}</button>
      </template>
      <button v-else-if="manageTab === 'points'" type="button" class="xa-btn xa-primary" data-testid="user-points-submit" :disabled="busy" @click="submitPoints">{{ busy ? '处理中…' : pointDir === 'add' ? '确认增加积分' : '确认扣减积分' }}</button>
      <button v-else-if="manageTab === 'password'" type="button" class="xa-btn xa-primary" data-testid="user-password-submit" :disabled="busy" @click="submitPassword">{{ busy ? '处理中…' : '重置密码' }}</button>
      <button v-else-if="manageTab === 'email'" type="button" class="xa-btn xa-primary" data-testid="user-email-submit" :disabled="busy" @click="submitEmail">{{ busy ? '处理中…' : clearEmail || !newEmail.trim() ? '保存并清除邮箱' : '保存邮箱' }}</button>
      <button v-else-if="manageTab === 'delete'" type="button" class="xa-btn xa-destructive" data-testid="user-delete-confirm" :disabled="busy || !deleteReady" @click="submitDelete">{{ busy ? '删除中…' : '永久删除用户' }}</button>
    </template>
  </AdminDialog>
</template>
<style scoped>
.logs { max-height: 240px; overflow: auto }
td { white-space: nowrap }
.user-tools { flex-wrap: wrap }
.user-tools .xa-input { flex: 1 1 220px }
.user-tool-actions { flex: 0 0 auto }
.user-list-error { margin: 14px 22px 0 }
.user-pass { gap: 2px }
.user-pass .xa-icon { width: 30px; height: 30px }
.field-label { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-weight: 400 }
.req { color: var(--xa-red); font-style: normal }
.count { color: var(--xa-quiet); font-size: 12px; font-weight: 400 }
.user-create-intro { font-size: 13px; line-height: 1.8; color: var(--xa-quiet); padding: 11px 13px; border: 1px solid #242d42; border-radius: 10px; background: #0d1422 }
.user-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 16px }
.user-form-note { font-size: 12px; line-height: 1.75 }
.user-manage { display: flex; flex-direction: column; gap: 16px; min-width: 0 }
.user-summary { display: grid; gap: 10px; padding: 14px 16px; border: 1px solid #242d42; border-radius: 12px; background: #0d1422; min-width: 0 }
.user-summary-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap }
.user-summary-head > div:first-child { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; min-width: 0 }
.user-summary-head strong { font-size: 16px }
.user-summary-head .xa-muted { font-size: 12px }
.user-tags { flex: none }
.user-facts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; min-width: 0 }
.user-facts > div { display: grid; gap: 3px; min-width: 0; padding: 8px 10px; border-radius: 8px; background: #101829 }
.user-facts span { font-size: 11px; color: var(--xa-quiet) }
.user-facts strong { font-size: 13px; overflow-wrap: anywhere }
.user-fact-wide { grid-column: 1 / -1 }
.user-facts small { font-size: 11px }
.user-meta { font-size: 12px; line-height: 1.8 }
.user-manage-tabs { flex: none }
.user-tab-danger[aria-selected=true] { color: #ffc2cc !important; background: #3a1e2b !important; box-shadow: inset 0 0 0 1px #fb82954d !important }
.user-notice { padding: 9px 12px; border: 1px solid #24564f; border-radius: 8px; background: #102622; line-height: 1.6 }
.user-panel { gap: 14px; min-width: 0 }
.user-panel-hint { line-height: 1.8; font-size: 13px }
.user-section-title { display: flex; align-items: center; gap: 7px; font-size: 14px; color: #dbe6fa }
.user-section-danger { color: #ffb3c0 }
.user-actions { display: flex; flex-wrap: wrap; gap: 8px }
.user-points-dir { display: flex; gap: 8px; flex-wrap: wrap }
.user-points-dir .xa-btn { flex: 1 1 140px }
.user-preview { font-size: 13px; line-height: 1.8; padding: 10px 12px; border-radius: 9px; background: #101829; border: 1px solid #242d42 }
.user-preview-warn { color: #ffb3c0 }
.user-clear-check { color: #d5dff2; font-size: 13px }
.user-danger-note { border: 1px solid #5a3342; background: #2a1a23; border-radius: 10px; padding: 12px 14px; color: #ffc2cc; font-size: 13px; line-height: 1.8 }
.user-danger-note strong { color: #ffd5dc }
.user-history { display: grid; gap: 10px; border-top: 1px solid var(--xa-line); padding-top: 14px; min-width: 0 }
.user-history h3 { display: flex; align-items: center; gap: 7px; font-size: 14px }
@media (max-width: 760px) {
  .user-form-grid { grid-template-columns: minmax(0, 1fr) }
  .user-facts { grid-template-columns: repeat(2, minmax(0, 1fr)) }
  .user-list-error { margin: 12px 13px 0 }
}
</style>
