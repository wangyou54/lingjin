<script setup lang="ts">
import OrbitSelect from './OrbitSelect.vue'
import { computed, ref, watch } from 'vue'
import {
  ArrowUpRight, BookOpen, Bot, Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck,
  Crown, Diamond, MonitorDown, History, Image, LibraryBig, Orbit, PenLine, Play, RefreshCw,
  Settings, ShieldCheck, Store, Ticket, UserRound,
} from 'lucide-vue-next'
import { account, models, prefs, request, selected, syncAccount, type Model } from './api'
import {installed,showDownloads} from './desktop'
import AccountSecurity from './AccountSecurity.vue'
import {identity} from './session'
import { books, words } from './library'

const props = defineProps<{ page: string }>()
const emit = defineEmits<{ go: [page: string]; toast: [msg: string]; splash: [] }>()
const links = [
  { id: 'profile', name: '个人中心', icon: UserRound },
  { id: 'member', name: '会员中心', icon: Crown },
  { id: 'settings', name: '偏好设置', icon: Settings },
]
const title = computed(() => links.find(s => s.id === props.page)?.name)
const busy = ref(false)
const error = ref('')
const nickname = ref(account.name)
const member = computed(() => account.memberUntil && Date.parse(account.memberUntil) > Date.now())
const code = ref('')
const receipt = ref('')
const filter = ref('全部')
const pageNo = ref(1)
const size = 8
const logs = computed(() => account.history.filter(r => filter.value === '全部' ||
  (filter.value === '消耗' ? r.delta < 0 : r.delta > 0)))
const pageCount = computed(() => Math.ceil(logs.value.length / size))
const stats = computed(() => [
  { label: '书架作品', number: books.value.length, unit: '部' },
  { label: '章节总数', number: books.value.reduce((n, b) => n + b.chapters.length, 0), unit: '章' },
  { label: '正文总字数', number: books.value.reduce((n, b) => n + words(b), 0), unit: '字' },
])
const groups = computed(() => (['chat', 'image'] as const).map(kind => {
  const choices = models.value.filter(m => m.kind === kind)
  const chosen = choices.find(m => m.id === prefs[kind])
  return { kind, choices, chosen, model: selected(kind), name: kind === 'chat' ? '写作模型' : '生图模型' }
}))

// Keep edits intact while the shell refreshes the account on navigation.
watch(() => account.name, (name, previous) => { if (nickname.value === previous) nickname.value = name })
watch(filter, () => { pageNo.value = 1 })
watch(pageCount, n => { if (pageNo.value > n) pageNo.value = Math.max(1, n) })
watch(code, () => { error.value = ''; if (code.value) receipt.value = '' })
watch(nickname, () => { error.value = '' })

function fmt(value: string) {
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
}
async function run(operation: () => Promise<void>) {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try { await operation() }
  catch (e) { error.value = e instanceof Error ? e.message : '操作失败，请稍后重试。' }
  finally { busy.value = false }
}
function refresh() {
  run(async () => {
    await syncAccount()
    emit('toast', '已刷新账户和模型')
  })
}
function rename() {
  const name = nickname.value.trim()
  if (!name || name === account.name) return
  run(async () => {
    Object.assign(account, await request('account', { name }, 'PATCH'))
    nickname.value = account.name
    emit('toast', '已更新笔名')
  })
}
function redeem() {
  if (!code.value.trim()) return
  run(async () => {
    receipt.value = ''
    const oldUntil = account.memberUntil
    const result = await request<typeof account>('redeem', { code: code.value.trim() })
    Object.assign(account, result)
    code.value = ''
    pageNo.value = 1
    filter.value = '全部'
    const granted = result.history[0]?.delta || 0
    receipt.value = ['兑换成功', granted > 0 && '到账 ' + granted.toLocaleString() + ' 积分',
      result.memberUntil && result.memberUntil !== oldUntil && '会员有效期至 ' + fmt(result.memberUntil)].filter(Boolean).join(' · ')
  })
}
function choose(kind: Model['kind'], value: string|number) {
  prefs[kind] = String(value)
  emit('toast', '已保存默认模型')
}
</script>

<template>
  <div class="row heading">
    <h2>{{ title }}</h2>
    <button class="link" :disabled="busy" title="刷新账户和模型" @click="refresh"><RefreshCw :size="15" />刷新</button>
  </div>
  <div class="account-layout">
    <aside class="panel side">
      <div class="identity">
        <span class="avatar" aria-hidden="true"></span>
        <div>
          <strong :title="account.name">{{ account.name }}</strong>
          <span :class="{ gold: member }"><Crown v-if="member" :size="14" />{{ member ? '星轨会员' : '普通用户' }}</span>
        </div>
      </div>
      <nav aria-label="账户">
        <button v-for="item in links" :key="item.id" :aria-current="page === item.id ? 'page' : undefined"
          @click="emit('go', item.id)">
          <component :is="item.icon" :size="18" />{{ item.name }}<ChevronRight class="chevron" :size="15" />
        </button>
      </nav>
    </aside>

    <div class="account-panels">
      <p v-if="error" class="notice failure" role="alert"><CircleAlert :size="17" />{{ error }}</p>
      <template v-if="page === 'profile'">
        <section class="panel">
          <h3><PenLine />个人资料</h3>
          <form class="edit" @submit.prevent="rename">
            <label for="author-name">笔名</label>
            <div class="entry">
              <input id="author-name" v-model="nickname" class="field" maxlength="32" :disabled="busy" required />
              <button class="btn primary" :disabled="busy || !nickname.trim() || nickname.trim() === account.name"><Check />保存</button>
            </div>
            <p class="hint">新建作品默认使用此署名。修改笔名会保留已有作品的作者信息。</p>
          </form>
          <button class="balance-line" @click="emit('go', 'member')">
            <Diamond :size="17" />可用积分 <strong>{{ account.points.toLocaleString() }}</strong>
            <span>积分明细<ChevronRight :size="15" /></span>
          </button>
        </section>
        <AccountSecurity v-if="identity.username"/>
        <section class="panel">
          <div class="row"><h3><LibraryBig />书架概览</h3><button class="link" @click="emit('go', 'shelf')">我的书架<ChevronRight :size="15" /></button></div>
          <div class="stats">
            <div v-for="s in stats" :key="s.label">
              <span>{{ s.label }}</span>
              <p><strong>{{ s.number.toLocaleString() }}</strong> {{ s.unit }}</p>
            </div>
          </div>
          <p v-if="books.length" class="hint latest"><BookOpen :size="16" />最近更新《{{ books[0].title }}》</p>
        </section>
      </template>

      <template v-else-if="page === 'member'">
        <section class="panel membership">
          <div class="row">
            <div>
              <p class="points"><Diamond :size="17" />可用积分</p>
              <strong class="count">{{ account.points.toLocaleString() }}</strong>
            </div>
            <div class="status">
              <b class="gold"><Crown :size="20" />{{ member ? '星轨会员' : '普通用户' }}</b>
              <p v-if="account.memberUntil">{{ member ? '有效期至 ' : '已于 ' }}{{ fmt(account.memberUntil) }}{{ member ? '' : ' 到期' }}</p>
              <p v-else>兑换会员码即可开通</p>
            </div>
          </div>
          <div class="store-line">
            <p>{{ account.shopUrl ? '到第三方商店购买兑换码，返回此处兑换。' : '购买入口暂未开放，已有兑换码仍可使用。' }}</p>
            <a v-if="account.shopUrl" class="btn store" :href="account.shopUrl" target="_blank" rel="noopener noreferrer"><Store />前往商店<ArrowUpRight /></a>
          </div>
        </section>
        <section class="panel">
          <h3><Ticket />兑换会员与积分</h3>
          <form class="entry" @submit.prevent="redeem">
            <input v-model="code" aria-label="兑换码" class="field" autocomplete="off" spellcheck="false" maxlength="64"
              :disabled="busy" required placeholder="输入或粘贴兑换码" />
            <button class="btn primary" :disabled="busy || !code.trim()">立即兑换</button>
          </form>
          <p v-if="receipt" class="notice success" role="status"><CircleCheck :size="17" />{{ receipt }}</p>
          <p v-else class="hint">每个兑换码只能使用一次。会员有效期可叠加。</p>
        </section>
        <section class="panel">
          <div class="row">
            <h3><History />积分明细</h3>
            <div class="filters">
              <button v-for="item in ['全部', '入账', '消耗']" :key="item" :aria-pressed="item === filter" @click="filter = item">{{ item }}</button>
            </div>
          </div>
          <div class="ledger">
            <div v-for="entry in logs.slice((pageNo - 1) * size, pageNo * size)" :key="entry.id" class="row">
              <span>{{ entry.reason }}</span>
              <time :datetime="entry.at">{{ fmt(entry.at) }}</time>
              <b :class="{ income: entry.delta > 0 }">{{ entry.delta > 0 ? '+' : '' }}{{ entry.delta.toLocaleString() }}</b>
            </div>
            <p v-if="!logs.length" class="hint">暂无相关记录</p>
          </div>
          <div v-if="pageCount > 1" class="pager">
            <button aria-label="上一页" :disabled="pageNo === 1" @click="pageNo--"><ChevronLeft :size="17" /></button>
            {{ pageNo }} / {{ pageCount }}
            <button aria-label="下一页" :disabled="pageNo === pageCount" @click="pageNo++"><ChevronRight :size="17" /></button>
          </div>
        </section>
      </template>

      <template v-else>
        <section class="panel">
          <div class="row"><h3><Bot />默认模型</h3>
          </div>
          <div class="model-choices">
            <div v-for="g in groups" :key="g.kind">
              <label :for="'pick-' + g.kind"><PenLine v-if="g.kind === 'chat'" :size="16" /><Image v-else :size="16" />{{ g.name }}</label>
               <OrbitSelect :id="'pick-'+g.kind" :label="g.name" :disabled="!g.choices.length" :model-value="g.choices.length?prefs[g.kind]:''" @update:model-value="choose(g.kind,$event)"
                :placeholder="'原模型暂不可用'" :items="[{value:'',label:g.choices.length?'自动选择首个可用模型':'尚未接入'},...g.choices.map(m=>({value:m.id,label:m.name,hint:m.provider+' / '+m.channel}))]"/>
              <p v-if="g.model" class="hint rate"><template v-if="!g.chosen">{{ g.model.name }} · {{ g.model.channel }}</template>
                <span>{{ g.model.rate.toLocaleString() }} 积分 / {{ g.kind === 'chat' ? '千 token' : '张' }}</span>
              </p>
              <p v-else class="hint">{{ g.kind === 'chat' ? '写作模型暂不可用。' : '生图模型暂不可用。' }}</p>
              <p v-if="prefs[g.kind] && !g.chosen && g.model" class="hint gold">原模型已停用，当前自动选择可用模型。</p>
            </div>
          </div>
          <p class="hint details">文本按输入和输出的 token 总数计费，每次向上取整。图片按张计费。</p>
        </section>
        <section class="panel">
          <div class="row"><h3><MonitorDown />Windows 桌面端</h3><button class="link" @click="showDownloads">{{installed?'检查更新':'下载与更新日志'}}<ChevronRight :size="16"/></button></div>
          <p class="hint" v-if="installed">当前版本 v{{installed}}</p>
        </section>
        <section class="panel">
          <h3><Orbit />界面动效</h3>
          <div class="row motion">
            <div><b>首页星系动画</b><p class="hint">让首页的行星沿轨道自动运行。</p></div>
            <button class="switch" role="switch" aria-label="首页星系动画" :aria-checked="!!prefs.motion" @click="prefs.motion = !prefs.motion"></button>
          </div>
          <div class="row motion">
            <div><b>桌面端启动视频</b><p class="hint">登录后播放《落笔成星河》 · 24 秒。开启系统减少动态效果时仅手动播放。</p></div>
            <button class="link preview" @click="emit('splash')"><Play :size="15" />预览</button>
            <button class="switch" role="switch" aria-label="桌面端启动视频" :aria-checked="!!prefs.splash" @click="prefs.splash = !prefs.splash"></button>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>

<style scoped>
.account-layout { display:grid; grid-template-columns:clamp(212px,20vw,300px) minmax(0,1fr); align-items:start; gap:clamp(20px,2vw,32px); font-variant-numeric:tabular-nums }
.side { padding:14px; position:sticky; top:20px }
.identity,.identity span,.side button,h3,.entry,.balance-line,.balance-line span,.notice,.latest,.points,.gold,.store-line,.filters,.pager,.model-choices label { display:flex; align-items:center }
.identity { gap:14px; padding:12px 9px 24px; margin-bottom:14px; border-bottom:1px solid var(--edge) }
.identity .avatar { width:48px; height:48px; flex:none }
.identity div { min-width:0 }
.identity strong { display:block; font-size:17px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
.identity div span { color:var(--muted); font-size:13px; margin-top:6px; gap:5px }
.side nav { display:grid; gap:5px }
.side button { gap:11px; padding:14px; color:#b9c2e0; border-radius:10px }
.side button:hover { color:white; background:#a396ff0c }
.side button[aria-current] { color:#d1c6ff; background:linear-gradient(100deg,#895eff42,#8166e220); box-shadow:inset 0 0 0 1px #a387ff26 }
.chevron { margin-left:auto; opacity:.55 }
.side button[aria-current] .chevron { opacity:1 }
.account-panels { display:grid; gap:20px; grid-template-columns:minmax(0,1fr) }
.account-panels section { padding:clamp(20px,2.2vw,34px); min-width:0 }
.account-panels h3 { font-size:18px; gap:10px; font-weight:600; letter-spacing:.5px }
.account-panels h3 svg { width:20px; height:20px; color:var(--lilac) }
.account-panels .row { gap:12px; flex-wrap:wrap }
.account-panels .link { color:#beb3ff; white-space:nowrap }
.account-panels .link:hover { color:#f0ebff }
.hint,.status p,.store-line p { font-size:13px; color:var(--muted); margin-top:10px; line-height:1.7; overflow-wrap:anywhere }
.edit { margin-top:24px }
.entry { gap:12px; margin-top:20px }
.entry input { min-width:0; flex:1; height:42px }
.entry .btn { height:42px }
.edit .entry { margin-top:10px }
.balance-line { width:100%; gap:9px; padding:18px 0 0; margin-top:20px; border-top:1px solid var(--edge); color:#ced5ef }
.balance-line strong { font-size:18px; color:#e2daff }
.balance-line span { margin-left:auto; color:#bfaeff; gap:4px; font-size:13px }
.balance-line:hover span { color:white }
.stats { margin-top:28px; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); color:var(--muted); font-size:13px }
.stats div + div { border-left:1px solid var(--edge); padding-left:clamp(16px,4vw,68px) }
.stats strong { font-size:26px; font-weight:500; color:#eef0ff; overflow-wrap:anywhere }
.stats p { margin-top:7px }
.latest { padding-top:18px; margin-top:24px; border-top:1px solid var(--edge); gap:8px }
.membership { background:linear-gradient(100deg,#251f4a 0%,#1d1f45db 46%,#1420489e 100%),url('/night.png') 70% 55%/cover; border-color:#af9aff56 }
.points { gap:9px; color:#e0d9ff; font-size:15px }
.count { display:block; font-size:clamp(34px,3vw,52px); margin:6px 0 0; font-weight:600; letter-spacing:.02em }
.gold,.identity div .gold { color:#ffda9c; gap:8px; justify-content:flex-end }
.identity div .gold { justify-content:flex-start }
.status b { font-size:18px; font-weight:500 }
.status p,.store-line p { color:#c9cee7 }
.store-line { margin-top:22px; padding-top:18px; border-top:1px solid #cbc6ff33; justify-content:space-between; gap:12px; flex-wrap:wrap }
.store-line p { margin:0 }
.store { background:linear-gradient(115deg,#ffe3b8,#f4c990); border-color:#f0ce99; color:#482f29 }
.store:not(:disabled):hover { background:linear-gradient(115deg,#ffedca,#ffdaaa); border-color:#fff3ce }
.notice { border:1px solid; border-radius:10px; padding:12px 15px; gap:8px; font-size:13px; line-height:1.65 }
.failure { border-color:#ff82964d; color:#ffaebc; background:#ff7a8d12 }
.success { border-color:#5edfc138; color:#8eead7; background:#5edfc10d; margin-top:14px }
.filters { padding:4px; border-radius:9px; background:#080b1b80; gap:3px }
.filters button { font-size:13px; border-radius:6px; padding:6px 12px; color:var(--muted) }
.filters button[aria-pressed=true] { background:#8470fd3d; color:#dfd6ff }
.ledger { margin-top:10px }
.ledger .row { display:grid; grid-template-columns:minmax(0,1fr) max-content minmax(72px,.15fr); padding:16px 0; color:#dce1f7 }
.ledger .row:last-child { padding-bottom:0 }
.ledger .row + .row { border-top:1px solid var(--edge) }
.ledger span { overflow-wrap:anywhere }
.ledger time,.pager { color:var(--muted); font-size:13px }
.ledger b { text-align:right; font-size:15px; font-weight:500 }
.income { color:#78e3ca }
.pager { justify-content:flex-end; margin-top:20px; gap:14px }
.pager button { display:grid; place-items:center; width:28px; height:28px; border:1px solid var(--edge); border-radius:7px }
.model-choices { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:22px; margin-top:24px }
.model-choices label { gap:8px; margin-bottom:10px; color:#e3e7fb }
.model-choices .field { height:44px; text-overflow:ellipsis }
.rate span { display:block; color:#c5b6ff }
.details { margin-top:22px; padding-top:18px; border-top:1px solid var(--edge) }
.motion { padding-top:24px }
.motion b { font-weight:500; font-size:15px }
.motion + .motion { margin-top:20px; border-top:1px solid var(--edge) }
.motion .hint { margin-top:4px }
.preview { margin-left:auto; margin-right:8px }
.switch { position:relative; width:42px; height:24px; background:#424b68; border-radius:20px; flex:none }
.switch::before { content:''; position:absolute; left:3px; top:3px; background:#f6f7ff; border-radius:50%; width:18px; height:18px; transition:transform .2s }
.switch[aria-checked=true] { background:#8667ff }
.switch[aria-checked=true]::before { transform:translateX(18px) }
@media(max-width:920px){
  .account-layout { grid-template-columns:minmax(0,1fr); gap:16px }
  .side { padding:6px; position:static; border-radius:12px }
  .identity,.chevron { display:none }
  .side nav { grid-template-columns:repeat(4,1fr) }
  .side nav button { justify-content:center; padding:12px 3px; font-size:13px; gap:6px }
}
@media(max-width:620px){
  .side nav button svg { display:none }
  .account-panels { gap:16px }
  .account-panels h3 { font-size:16px; gap:7px }
  .account-panels h3 svg { width:18px }
  .account-panels section { padding:18px }
  .entry { gap:8px }
  .entry .btn { padding:0 11px; font-size:13px }
  .stats { font-size:12px; gap:6px }
  .stats strong { font-size:19px }
  .stats div + div { padding-left:10px }
  .model-choices { grid-template-columns:minmax(0,1fr) }
  .ledger .row { grid-template-columns:minmax(0,1fr) max-content; row-gap:4px; padding:13px 0 }
  .ledger time { grid-row:2; font-size:12px }
  .ledger b { grid-column:2; grid-row:1 / 3 }
  .filters button { font-size:12px; padding:5px 7px }
  .status b { font-size:16px }
  .status p { font-size:12px; margin-top:5px }
  .preview { margin-right:0 }
}
@media(max-width:420px){
  .status { width:100%; padding-top:8px }
  .status .gold { justify-content:flex-start }
  .motion .link { font-size:12px }
}
</style>
