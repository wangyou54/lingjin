<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  Activity, ArrowLeft, ArrowRight, ArrowUpRight, BadgeCheck, BookOpen, Box, Check,
  ChevronRight, CircleAlert, CircleDollarSign, Copy, Download, Eye, EyeOff, KeyRound,
  LockKeyhole, LogOut, Mail, Megaphone, Network, Pencil, Plus, RefreshCw, Rocket, Search,
  Settings2, ShieldCheck, Store, Ticket, Trash2, UsersRound, Wallet,
} from 'lucide-vue-next'
import AdminDialog from './AdminDialog.vue'
import ChannelEditor from './ChannelEditor.vue'
import Users from './Users.vue'
import MailSettings from './MailSettings.vue'
import Announcements from './Announcements.vue'
import Updates from './Updates.vue'
import Pager from './Pager.vue'
import { createClient, errorText, formatDate, matches, modelData, sessionMode, type AdminState, type Channel, type Connection, type Model, type RegisteredUser } from './api'
import './admin.css'

const tabs = {
  users: {label:'用户管理',icon:UsersRound,caption:'按账号或 IP 查找用户，管理会员、积分与登录权限。'},
  events: {label:'安全日志',icon:ShieldCheck,caption:'查看登录、注册及敏感操作的时间、来源 IP 和操作原因。'},
  channels: { label: '渠道管理', icon: Network, caption: '配置各供应商的 API，测试连接并拉取可用模型。' },
  models: { label: '模型计费', icon: Box, caption: '文本按输入和输出合计每千 token 计费，每次向上取整。图片按张计费。' },
  codes: { label: '兑换码', icon: Ticket, caption: '将兑换码交给第三方商店发放，每个兑换码仅可使用一次。' },
  shop: { label: '商店设置', icon: Store, caption: '设置会员中心的购买入口，在第三方商店完成交易。' },
  ledger: { label: '积分流水', icon: Wallet, caption: '查看当前账户最近 100 笔积分变动。' },
  mail: { label: '邮箱发信', icon: Mail, caption: '管理后台内置 QQ 邮箱 SMTP 发信，可测试并启停；配置优先于启动器 / 环境变量。' },
  announcements: { label: '公告管理', icon: Megaphone, caption: '发布与管理写作端公告，支持重要、维护类型、置顶与启用控制。' },
  updates: { label: '更新推送', icon: Rocket, caption: '发布新版本并向写作端推送更新提示，支持强制更新与草稿。' },
}
type Tab = keyof typeof tabs
const groups: { title: string; ids: Tab[] }[] = [
  { title: '账户安全', ids: ['users','events'] },
  { title: '模型服务', ids: ['channels', 'models'] },
  { title: '会员运营', ids: ['codes', 'shop', 'ledger'] },
  { title: '系统管理', ids: ['mail', 'announcements', 'updates'] },
]
const active = ref<Tab>('users')
const tab = computed(() => tabs[active.value])
const modal = ref<'channel' | 'issue' | 'issued' | 'points' | 'rate' | 'confirm' | ''>('')
const state = ref<AdminState>()
const multiple = ref(false)
const users = ref<RegisteredUser[]>([])
const userId = ref<number>()
const userById = computed(() => new Map(users.value.map(user => [user.id, user])))
const currentUser = computed(() => userId.value === undefined ? undefined : userById.value.get(userId.value))
const hasAccount = computed(() => !multiple.value || !!currentUser.value)
const password = ref('')
const reveal = ref(false)
let token = ''
const busy = ref(false)
const error = ref('')
const dialogError = ref('')
const toast = ref('')
let toastTimer: ReturnType<typeof setTimeout>
const request = createClient(() => token, () => logout(false))
const shopUrl = ref('')
const currentChannel = ref<Channel>()
const currentModel = ref<Model>()
const query = ref('')
const filter = ref('')
const offer = ref('')
const page = ref(1)
const size = 10
const tests = ref<Record<string, { result?: Connection; error?: string; pending?: boolean }>>({})
const issue = ref({ count: 1, points: 1000, days: 30 })
const issued = ref<string[]>([])
const copied = ref('')
const adjustment = ref({ sign: 1, value: 100, reason: '' })
const confirm = ref({ title: '', message: '', path: '' })
const models = computed(() => state.value?.channels.flatMap(channel => channel.models.map(model => ({ channel, model }))) || [])
const channels = computed(() => state.value?.channels.filter(c => matches(query.value, c.name, c.provider, c.baseUrl)
  && (!filter.value || c.enabled === (filter.value === 'enabled'))) || [])
const filteredModels = computed(() => models.value.filter(({ model, channel }) =>
  matches(query.value, model.name, channel.name, channel.provider) && (!filter.value || model.kind === filter.value)))
function benefit(code: AdminState['codes'][number]) {
  return [code.points && code.points + ' 积分', code.days && code.days + ' 天会员'].filter(Boolean).join(' + ')
}
const offers = computed(() => [...new Set(state.value?.codes.map(benefit))])
const codes = computed(() => state.value?.codes.filter(c => matches(query.value, c.code)
  && (!filter.value || !!c.usedAt === (filter.value === 'used'))
  && (!offer.value || benefit(c) === offer.value)) || [])
const unused = computed(() => codes.value.filter(c => !c.usedAt).map(c => c.code))
const history = computed(() => state.value?.account.history.filter(r => matches(query.value, r.reason)
  && (!filter.value || (filter.value === 'in' ? r.delta > 0 : r.delta < 0))) || [])
const count = computed(() => ({ channels: channels.value.length, models: filteredModels.value.length,
  users:0, events:0,codes: codes.value.length, shop: 0, ledger: history.value.length,
  mail: 0, announcements: 0, updates: 0 })[active.value])
const filters = computed(() => ({
  channels: [['enabled', '已启用'], ['disabled', '已停用']],
  models: [['chat', '文本'], ['image', '图片']],
  codes: [['unused', '未兑换'], ['used', '已兑换']],
  ledger: [['in', '收入'], ['out', '支出']],
  shop: [], users:[],events:[], mail: [], announcements: [], updates: [],
})[active.value])
const memberUntil = computed(() => {
  const until = state.value?.account.memberUntil
  return until && Date.parse(until) > Date.now() ? formatDate(until, false) + ' 到期' : '普通用户'
})
const stats = computed(() => {
  const data = state.value!
  const cs = data.channels
  const used = data.codes.filter(c => c.usedAt).length
  const logs = data.account.history
  const ms = models.value
  switch (active.value) {
    case 'ledger': return [['当前余额', data.account.points], ['记录内收入', logs.reduce((n, r) => n + Math.max(r.delta, 0), 0)], ['记录内支出', logs.reduce((n, r) => n + Math.max(-r.delta, 0), 0)]]
    case 'codes': return [['兑换码总数', data.codes.length], ['未兑换', data.codes.length - used], ['已兑换', used]]
    case 'models': return [['模型总数', ms.length], ['文本模型', ms.filter(m => m.model.kind === 'chat').length], ['图片模型', ms.filter(m => m.model.kind === 'image').length]]
    default: return [['供应商', new Set(cs.map(c => c.provider)).size], ['启用渠道', cs.filter(c => c.enabled).length + ' / ' + cs.length], ['启用模型', ms.filter(m => m.model.enabled && m.channel.enabled).length]]
  }
})

watch(active, () => { clearFilters(); page.value = 1; error.value = '' })
watch([query, filter, offer], () => { page.value = 1 })
watch(modal, () => { dialogError.value = ''; copied.value = '' })
onBeforeUnmount(() => { clearTimeout(toastTimer); token = '' })

function paged<T>(items: T[]) {
  return items.slice((page.value - 1) * size, page.value * size)
}
function clearFilters() {
  query.value = filter.value = offer.value = ''
}
function notify(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 2800)
}
function logout(revoke=true) {
  if(revoke&&token)void request('logout',{}).catch(()=>{})
  token = ''
  state.value = undefined
  multiple.value = false
  users.value = []
  userId.value = undefined
  active.value = 'users'
  password.value = ''
  reveal.value = false
  error.value = ''
  modal.value = ''
  issued.value = []
  tests.value = {}
  clearFilters()
  currentChannel.value = undefined
  currentModel.value = undefined
  toast.value = ''
}
async function refresh(login = false, switchTo?: number) {
  if (busy.value) return
  if (login) token = password.value.trim()
  busy.value = true
  error.value = ''
  try {
    if(login){
      token=(await request<{token:string}>('login',{})).token
      password.value=''
    }
    const mode = await sessionMode()
    const list = mode.required ? (await request<{ users: RegisteredUser[] }>('users')).users : []
    const selected = list.find(u => u.id === (switchTo ?? userId.value))
      ?? list.find(u => u.username === mode.username) ?? list[0]
    if (switchTo !== undefined && selected?.id !== switchTo) throw new Error('该账户已不可用，请刷新用户列表。')
    const next = await request<AdminState>(selected ? 'state?userId=' + selected.id : 'state')
    if (!token) return
    // Switch the selected user and their ledger together, only after both requests have succeeded.
    if (switchTo !== undefined || (active.value === 'ledger' && userId.value !== selected?.id)) {
      active.value = 'ledger'
      clearFilters()
      page.value = 1
    }
    multiple.value = mode.required
    users.value = list
    userId.value = selected?.id
    state.value = next
    if (offer.value && !offers.value.includes(offer.value)) offer.value = ''
    shopUrl.value = next.account.shopUrl
    password.value = ''
    reveal.value = false
  } catch (e) {
    error.value = errorText(e)
  } finally {
    busy.value = false
  }
}
function switchAccount(event: Event) {
  const select = event.target as HTMLSelectElement
  const id = Number(select.value)
  select.value = String(userId.value)
  refresh(false, id)
}
async function mutate(action: () => Promise<unknown>, message: string, next: '' | 'issued' = '') {
  if (busy.value) return
  busy.value = true
  dialogError.value = error.value = ''
  try {
    await action()
  } catch (e) {
    if (modal.value) dialogError.value = errorText(e)
    else error.value = errorText(e)
    return
  } finally {
    busy.value = false
  }
  modal.value = next
  if (!next) notify(message)
  await refresh()
}
function openChannel(channel?: Channel) {
  currentChannel.value = channel
  modal.value = 'channel'
}
function channelSaved() {
  modal.value = ''
  clearFilters()
  if (currentChannel.value) delete tests.value[currentChannel.value.id]
  notify('已保存渠道')
  refresh()
}
async function test(channel: Channel) {
  const { id, baseUrl } = channel
  tests.value[id] = { pending: true }
  try {
    const result = await request<Connection>('test', { id, baseUrl })
    if (tests.value[id]) tests.value[id] = { result }
  } catch (e) {
    if (tests.value[id]) tests.value[id] = { error: errorText(e) }
    else if (!state.value) error.value = errorText(e)
  }
}
function updateChannel(channel: Channel, enabled: boolean, edit?: Model) {
  const { id, name, provider, baseUrl } = channel
  const payload = channel.models.map(m => modelData(m.name === edit?.name ? edit : m))
  return mutate(() => request('channel', { id, name, provider, baseUrl, enabled, models: payload }), edit ? '已更新模型' : enabled ? '已启用渠道' : '已停用渠道')
}
function editRate(channel: Channel, model: Model) {
  currentChannel.value = channel
  currentModel.value = modelData(model)
  modal.value = 'rate'
}
function saveRate() {
  if (currentChannel.value && currentModel.value) updateChannel(currentChannel.value, currentChannel.value.enabled, currentModel.value)
}
function askRemove(channel?: Channel, code?: string) {
  confirm.value = channel
    ? { title: '删除渠道', message: '确定删除「' + channel.name + '」？此渠道的密钥及 ' + channel.models.length + ' 个模型配置会被永久删除。', path: 'channel/' + encodeURIComponent(channel.id) }
    : { title: '作废兑换码', message: '作废后，兑换码 ' + code + ' 将无法使用。请先确认商店没有售出此码。', path: 'codes/' + encodeURIComponent(code!) }
  modal.value = 'confirm'
}
function createCodes() {
  if (!issue.value.days && !issue.value.points) {
    dialogError.value = '会员天数和积分不能同时为零。'
    return
  }
  mutate(async () => {
    issued.value = (await request<{ codes: string[] }>('codes', issue.value)).codes
    clearFilters()
    page.value = 1
  }, '', 'issued')
}
async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    if (modal.value) copied.value = '已复制'
    else notify('已复制兑换码')
  } catch {
    if (modal.value) dialogError.value = '无法访问剪贴板，请选中文本复制或下载。'
    else error.value = '无法访问剪贴板，请选中兑换码复制。'
  }
}
function download(items: string[]) {
  const url = URL.createObjectURL(new Blob([items.join('\r\n')], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = '星轨写作-兑换码-' + Date.now() + '.txt'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function adjustPoints() {
  if (!hasAccount.value) return
  const { sign, value, reason } = adjustment.value
  const target = currentUser.value
  mutate(() => request('points', { delta: sign * value, reason: reason.trim(), userId: target?.id }),
    target ? '已调整 @' + target.username + ' 的积分' : '已调整积分')
}
</script>

<template>
  <div class="xa-shell">
    <div v-if="!state" class="xa-login">
      <a href="#/" class="xa-back"><ArrowLeft />返回写作端</a>
      <div class="xa-auth">
        <div class="xa-sky" aria-hidden="true"><i></i><i></i><i></i><div></div></div>
        <form class="xa-stack" @submit.prevent="refresh(true)">
          <div class="xa-brand"><img src="/logo.svg" alt="" />星轨写作</div>
          <h1>登录管理后台</h1>
          <label for="xa-password">管理密码</label>
          <div class="xa-input">
            <LockKeyhole />
            <input id="xa-password" v-model="password" :type="reveal ? 'text' : 'password'" required autofocus
              autocomplete="current-password" placeholder="请输入管理密码" />
            <button type="button" class="xa-icon" :aria-label="reveal ? '隐藏密码' : '显示密码'" @click="reveal = !reveal">
              <EyeOff v-if="reveal" /><Eye v-else />
            </button>
          </div>
          <p v-if="error" class="xa-error" role="alert">{{ error }}</p>
          <button class="xa-btn xa-primary" :disabled="busy || !password.trim()">{{ busy ? '正在验证…' : '登录' }}<ArrowRight /></button>
        </form>
      </div>
    </div>
    <div v-else class="xa-layout">
      <aside class="xa-side">
        <div class="xa-brand"><img src="/logo.svg" alt="" />星轨写作</div>
        <nav>
          <div v-for="group in groups" :key="group.title">
            <small>{{ group.title }}</small>
            <button v-for="id in group.ids" :key="id" :data-testid="'admin-tab-' + id" :class="{ 'xa-active': active === id }" :aria-current="active === id ? 'page' : undefined" @click="active = id">
              <component :is="tabs[id].icon" />{{ tabs[id].label }}
            </button>
          </div>
        </nav>
        <div class="xa-side-bottom">
          <div v-if="hasAccount" class="xa-account">
            <div class="xa-row"><BadgeCheck /><strong>{{ state.account.name }}</strong></div>
            <span v-if="currentUser" class="xa-username">@{{ currentUser.username }}</span>
            <span>{{ memberUntil }}</span>
            <button @click="active = 'ledger'">{{ state.account.points.toLocaleString() }} 积分 <ChevronRight /></button>
          </div>
          <div v-else class="xa-account"><span>尚无注册用户</span></div>
          <button class="xa-logout" :disabled="busy" @click="logout()"><LogOut />退出登录</button>
        </div>
      </aside>
      <main class="xa-main">
        <div class="xa-top xa-between">
          <div class="xa-row"><ShieldCheck />管理后台<ChevronRight /><span>{{ tab.label }}</span></div>
          <div class="xa-row">
            <button class="xa-icon" title="刷新数据" aria-label="刷新数据" :disabled="busy" @click="refresh()"><RefreshCw :class="{ 'xa-spin': busy }" /></button>
            <a class="xa-btn" href="#/"><BookOpen />写作端</a>
            <button class="xa-icon xa-mobile-logout" title="退出登录" aria-label="退出登录" :disabled="busy" @click="logout()"><LogOut /></button>
          </div>
        </div>
        <div class="xa-content">
          <div class="xa-heading xa-between">
            <div><h1>{{ tab.label }}</h1><p>{{ tab.caption }}</p></div>
            <button v-if="active === 'channels' && state.channels.length" class="xa-btn xa-primary" :disabled="busy" @click="openChannel()"><Plus />添加渠道</button>
            <button v-if="active === 'models' && models.length" class="xa-btn" @click="active = 'channels'"><Network />配置渠道</button>
            <div v-if="active === 'codes'" class="xa-row">
              <button v-if="unused.length" class="xa-btn" title="导出当前筛选结果中尚未使用的兑换码" @click="download(unused)"><Download />导出未兑换码（{{ unused.length }}）</button>
              <button class="xa-btn xa-primary" :disabled="busy" @click="modal = 'issue'"><Plus />生成兑换码</button>
            </div>
            <button v-if="active === 'ledger'" class="xa-btn xa-primary" :disabled="busy || !hasAccount" @click="adjustment = { sign: 1, value: 100, reason: '' }; modal = 'points'"><CircleDollarSign />调整积分</button>
          </div>
          <p v-if="error" class="xa-error" role="alert"><CircleAlert />{{ error }}</p>
          <Users v-if="active==='users'||active==='events'" :users="users" :request="request" :logs="active==='events'" @ledger="refresh(false,$event)" @toast="notify" @refresh="refresh()"/>
          <div v-else-if="active === 'shop'" class="xa-shop">
            <form class="xa-panel xa-stack" @submit.prevent="mutate(() => request('settings', { shopUrl: shopUrl.trim() }), '已保存商店设置')">
              <div class="xa-row"><Store /><h2>第三方商店</h2></div>
              <label>购买链接<input v-model="shopUrl" type="url" maxlength="2048" placeholder="https://example.com/store" /></label>
              <p class="xa-muted">填写 HTTPS 商品或店铺网址。清空并保存可关闭购买入口，不影响已有兑换码。</p>
              <div class="xa-between">
                <a v-if="state.account.shopUrl" :href="state.account.shopUrl" target="_blank" rel="noopener noreferrer" class="xa-link">打开当前商店<ArrowUpRight /></a>
                <button class="xa-btn xa-primary" :disabled="busy || shopUrl.trim() === state.account.shopUrl"><Check />保存设置</button>
              </div>
            </form>
            <div class="xa-panel xa-stack">
              <h3>上架流程</h3>
              <ol>
                <li>按商品权益批量生成兑换码。</li>
                <li>将导出的兑换码导入商店的自动发货系统。</li>
                <li>用户购买后，在会员中心兑换积分或会员天数。</li>
              </ol>
              <button class="xa-btn" @click="active = 'codes'"><Ticket />管理兑换码<ArrowRight /></button>
            </div>
          </div>
          <div v-else-if="active === 'ledger' && !hasAccount" class="xa-panel xa-empty">
            <UsersRound /><h3>尚无注册用户</h3>
            <p>用户在写作端注册后，可在这里查看积分明细和调整余额。</p>
            <button class="xa-btn" :disabled="busy" @click="refresh()"><RefreshCw />刷新用户列表</button>
          </div>
          <MailSettings v-else-if="active === 'mail'" :request="request" :notify="notify" @refresh="refresh()" />
          <Announcements v-else-if="active === 'announcements'" :request="request" :notify="notify" />
          <Updates v-else-if="active === 'updates'" :request="request" :notify="notify" />
          <template v-else>
            <div v-if="active === 'ledger' && currentUser" class="xa-panel xa-user-picker xa-between">
              <label for="xa-user" class="xa-row"><UsersRound />选择账户（{{ users.length }}）</label>
              <select id="xa-user" :value="userId" :disabled="busy" @change="switchAccount">
                <option v-for="u in users" :key="u.id" :value="u.id">@{{ u.username }} · {{ u.name }} · {{ u.points.toLocaleString() }} 积分</option>
              </select>
              <span class="xa-muted">{{ memberUntil }}</span>
            </div>
            <div class="xa-stats">
              <article v-for="[label, value] in stats" :key="label" class="xa-panel">
                <span>{{ label }}</span><strong>{{ value.toLocaleString() }}</strong>
              </article>
            </div>
            <div class="xa-panel xa-list">
              <div v-if="count || filter || query || offer" class="xa-tools xa-between">
                <div class="xa-input">
                  <Search /><input v-model="query" type="search" aria-label="搜索"
                    :placeholder="{ channels: '搜索渠道、供应商或地址', models: '搜索模型、渠道或供应商', codes: '搜索兑换码', ledger: '搜索变动原因' }[active]" />
                </div>
                <div class="xa-row">
                  <select v-if="active === 'codes' && offers.length > 1" v-model="offer" aria-label="按兑换权益筛选">
                    <option value="">全部权益</option>
                    <option v-for="item in offers" :key="item" :value="item">{{ item }}</option>
                  </select>
                  <select v-model="filter" aria-label="筛选"><option value="">全部</option>
                    <option v-for="[id, label] in filters" :key="id" :value="id">{{ label }}</option>
                  </select>
                </div>
              </div>
              <div v-if="!count" class="xa-empty">
                <component :is="query || filter || offer ? Search : tab.icon" />
                <template v-if="query || filter || offer">
                  <h3>没有符合条件的记录</h3>
                  <button class="xa-link" @click="clearFilters">清空筛选</button>
                </template>
                <template v-else-if="active === 'channels' || active === 'models'">
                  <h3>{{ active === 'channels' ? '添加第一条模型渠道' : '还没有接入模型' }}</h3>
                  <p>准备好供应商的接口地址和密钥，测试连接后即可选择模型与费率。</p>
                  <button class="xa-btn xa-primary" :disabled="busy" @click="active === 'channels' ? openChannel() : active = 'channels'"><Plus v-if="active === 'channels'" /><Network v-else />{{ active === 'channels' ? '添加渠道' : '前往渠道管理' }}</button>
                </template>
                <template v-else><h3>{{ active === 'codes' ? '还没有兑换码' : '还没有积分变动记录' }}</h3></template>
              </div>
              <div v-else class="xa-scroll">
                <table v-if="active === 'channels'">
                  <thead><tr><th>渠道 / API 地址</th><th>供应商</th><th>模型</th><th>启用</th><th>连接</th><th>操作</th></tr></thead>
                  <tbody><tr v-for="c in paged(channels)" :key="c.id">
                    <td><strong>{{ c.name }}</strong><small :title="c.baseUrl">{{ c.baseUrl }}</small></td>
                    <td>{{ c.provider }}</td><td>{{ c.models.length }}</td>
                    <td><button class="xa-switch" role="switch" :aria-checked="c.enabled" :aria-label="'启用' + c.name" :disabled="busy" @click="updateChannel(c, !c.enabled)"></button></td>
                    <td>
                      <button class="xa-link" :disabled="tests[c.id]?.pending" @click="test(c)">
                        <Activity />{{ tests[c.id]?.pending ? '测试中…' : tests[c.id]?.result ? tests[c.id]?.result?.latency + ' ms · 重测' : '测试连接' }}
                      </button>
                      <div v-if="tests[c.id]?.error" class="xa-failed">{{ tests[c.id]?.error }}</div>
                    </td>
                    <td><div class="xa-row">
                      <button class="xa-btn" :disabled="busy" @click="openChannel(c)"><Settings2 />配置</button>
                      <button class="xa-icon xa-danger" :disabled="busy" title="删除渠道" aria-label="删除渠道" @click="askRemove(c)"><Trash2 /></button>
                    </div></td>
                  </tr></tbody>
                </table>
                <table v-if="active === 'models'">
                  <thead><tr><th>模型名称</th><th>渠道</th><th>类型</th><th>积分费率</th><th>启用</th><th>操作</th></tr></thead>
                  <tbody><tr v-for="{ model: m, channel: c } in paged(filteredModels)" :key="c.id + '/' + m.name">
                    <td><strong>{{ m.name }}</strong></td>
                    <td>{{ c.name }}<small v-if="!c.enabled">渠道已停用</small></td>
                    <td><span class="xa-tag">{{ m.kind === 'image' ? '图片' : '文本' }}</span></td>
                    <td>{{ m.rate.toLocaleString() }} / {{ m.kind === 'image' ? '张' : '千 token' }}</td>
                    <td><button class="xa-switch" role="switch" :aria-checked="m.enabled" :aria-label="'启用' + m.name" :disabled="busy" @click="updateChannel(c, c.enabled, { ...m, enabled: !m.enabled })"></button></td>
                    <td><button class="xa-link" :disabled="busy" @click="editRate(c, m)"><Pencil />编辑</button></td>
                  </tr></tbody>
                </table>
                <table v-if="active === 'codes'">
                  <thead><tr><th>兑换码</th><th>积分</th><th>会员天数</th><th>创建时间</th><th>兑换状态</th><th>操作</th></tr></thead>
                  <tbody><tr v-for="c in paged(codes)" :key="c.code">
                    <td><div class="xa-row"><code>{{ c.code }}</code><button class="xa-icon" aria-label="复制兑换码" title="复制兑换码" @click="copy(c.code)"><Copy /></button></div></td>
                    <td>{{ c.points }}</td><td>{{ c.days }}</td><td>{{ formatDate(c.createdAt) }}</td>
                    <td>
                      <span :class="c.usedAt ? 'xa-muted' : 'xa-good'">{{ c.usedAt ? '已兑换' : '未兑换' }}</span>
                      <small v-if="c.usedAt">{{ formatDate(c.usedAt) }}</small>
                      <button v-if="multiple && c.usedAt && c.userId && userById.has(c.userId)" class="xa-link xa-username"
                        title="查看该账户的积分流水" :disabled="busy" @click="refresh(false, c.userId)">@{{ userById.get(c.userId)?.username }}</button>
                    </td>
                    <td><button v-if="!c.usedAt" class="xa-link xa-danger" :disabled="busy" @click="askRemove(undefined, c.code)">作废</button><span v-else>—</span></td>
                  </tr></tbody>
                </table>
                <table v-if="active === 'ledger'">
                  <thead><tr><th>时间</th><th>变动原因</th><th>积分变动</th></tr></thead>
                  <tbody><tr v-for="r in paged(history)" :key="r.id">
                    <td>{{ formatDate(r.at) }}</td><td>{{ r.reason }}</td>
                    <td :class="{ 'xa-good': r.delta > 0 }">{{ r.delta > 0 ? '+' : '' }}{{ r.delta.toLocaleString() }}</td>
                  </tr></tbody>
                </table>
              </div>
              <Pager v-model="page" :total="count" :size="size" />
            </div>
          </template>
        </div>
      </main>
      <ChannelEditor v-if="modal === 'channel'" :channel="currentChannel" :request="request" @close="modal = ''" @saved="channelSaved" />
      <AdminDialog v-else-if="modal === 'confirm'" :title="confirm.title" :busy="busy" :error="dialogError" @close="modal = ''">
        <p>{{ confirm.message }}</p>
        <template #footer>
          <button class="xa-btn" :disabled="busy" @click="modal = ''">取消</button>
          <button class="xa-btn xa-destructive" :disabled="busy" @click="mutate(() => request(confirm.path, undefined, 'DELETE'), '操作完成')">{{ confirm.title }}</button>
        </template>
      </AdminDialog>
      <AdminDialog v-else-if="modal === 'rate' && currentModel" title="编辑模型" :busy="busy" :error="dialogError" @close="modal = ''">
        <form id="xa-rate" class="xa-stack" @submit.prevent="saveRate">
          <strong>{{ currentModel.name }}</strong>
          <label>类型<select v-model="currentModel.kind"><option value="chat">文本</option><option value="image">图片</option></select></label>
          <label>{{ currentModel.kind === 'image' ? '每张图片积分' : '每千 token 积分' }}
            <input v-model.number="currentModel.rate" type="number" min="1" max="1000000" required />
          </label>
        </form>
        <template #footer>
          <button class="xa-btn" :disabled="busy" @click="modal = ''">取消</button>
          <button class="xa-btn xa-primary" form="xa-rate" :disabled="busy">保存</button>
        </template>
      </AdminDialog>
      <AdminDialog v-else-if="modal === 'issue'" title="生成兑换码" :busy="busy" :error="dialogError" @close="modal = ''">
        <form id="xa-issue" class="xa-stack" @submit.prevent="createCodes">
          <div class="xa-grid">
            <label>每码积分<input v-model.number="issue.points" type="number" min="0" max="1000000" required /></label>
            <label>每码会员天数<input v-model.number="issue.days" type="number" min="0" max="3650" required /></label>
          </div>
          <label>生成数量<input v-model.number="issue.count" type="number" min="1" max="100" required /></label>
          <p class="xa-muted">每批最多 100 个。积分或会员天数可以单独设为 0。</p>
        </form>
        <template #footer>
          <button class="xa-btn" :disabled="busy" @click="modal = ''">取消</button>
          <button class="xa-btn xa-primary" form="xa-issue" :disabled="busy"><KeyRound />生成兑换码</button>
        </template>
      </AdminDialog>
      <AdminDialog v-else-if="modal === 'issued'" :title="'已生成 ' + issued.length + ' 个兑换码'" :error="dialogError" @close="modal = ''">
        <div class="xa-stack">
          <p>每码 {{ issue.points }} 积分 · {{ issue.days }} 天会员</p>
          <textarea :value="issued.join('\n')" readonly rows="8" aria-label="新兑换码"></textarea>
          <small>请妥善保存，仅导入一次，避免重复出售。</small>
        </div>
        <template #footer>
          <button class="xa-btn" @click="download(issued)"><Download />下载 TXT</button>
          <button class="xa-btn xa-primary" @click="copy(issued.join('\n'))"><Copy />{{ copied || '复制全部' }}</button>
        </template>
      </AdminDialog>
      <AdminDialog v-else-if="modal === 'points'" title="调整积分" :busy="busy" :error="dialogError" @close="modal = ''">
        <form id="xa-points" class="xa-stack" @submit.prevent="adjustPoints">
          <p>{{ state.account.name }} <strong v-if="currentUser">@{{ currentUser.username }}</strong> · 当前余额 {{ state.account.points.toLocaleString() }}</p>
          <div class="xa-grid">
            <label>操作<select v-model="adjustment.sign"><option :value="1">增加</option><option :value="-1">扣减</option></select></label>
            <label>调整积分<input v-model.number="adjustment.value" type="number" min="1" :max="adjustment.sign === 1 ? 1000000 : Math.min(1000000, state.account.points)" required /></label>
          </div>
          <label>变动原因<input v-model="adjustment.reason" maxlength="80" placeholder="如 退款或活动补发" required /></label>
        </form>
        <template #footer>
          <button class="xa-btn" :disabled="busy" @click="modal = ''">取消</button>
          <button class="xa-btn xa-primary" form="xa-points" :disabled="busy || !adjustment.reason.trim()">确认调整</button>
        </template>
      </AdminDialog>
      <div v-if="toast" class="xa-toast" role="status"><Check />{{ toast }}</div>
    </div>
  </div>
</template>
