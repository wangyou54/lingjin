<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  ArrowUpRight, Check, CircleAlert, Info, Mail, Power, RefreshCw, Save, Send, ShieldCheck, Trash2,
} from 'lucide-vue-next'
import AdminDialog from './AdminDialog.vue'
import type { AdminMailInput, AdminMailState, Client } from './api'
import { errorText, formatDate } from './api'

const props = defineProps<{
  request: Client
  notify: (message: string) => void
}>()

const emit = defineEmits<{
  refresh: []
}>()

const data = ref<AdminMailState | null>(null)
const loading = ref(true)
const loadError = ref('')
const error = ref('')
const busy = ref<'' | 'save' | 'disable' | 'remove' | 'test'>('')

const form = reactive({
  user: '',
  pass: '',
  from: '',
  enabled: true,
})

const testTo = ref('')
const testError = ref('')
const testOk = ref('')

const removeOpen = ref(false)

const emailLike = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const anyBusy = computed(() => busy.value !== '')
const testBusy = computed(() => busy.value === 'test')
const removeBusy = computed(() => busy.value === 'remove')

const canTest = computed(() => {
  const d = data.value
  return !!d && d.effective.source !== 'none'
})

const sourceLabel = computed(() => {
  const d = data.value
  if (!d) return ''
  if (d.effective.source === 'admin') return '当前生效：管理后台配置'
  if (d.configured && !d.enabled) return '后台已停用'
  if (d.effective.source === 'env') return '当前生效：启动器 / 环境变量配置'
  return '未配置'
})

const statusTone = computed(() => {
  const d = data.value
  if (!d) return ''
  if (d.effective.source === 'admin') return 'xa-tag-good'
  if (d.effective.source === 'env') return 'xa-tag-violet'
  if (d.configured && !d.enabled) return 'xa-tag-warn'
  return 'xa-tag-muted'
})

const statusBrief = computed(() => {
  const d = data.value
  if (!d) return ''
  if (d.effective.source === 'admin') return '管理后台配置已启用，优先于启动器 / 环境变量配置。'
  if (d.effective.source === 'env') return '后台未保存配置，当前使用启动器 / 环境变量配置。'
  if (d.configured && !d.enabled) return '后台配置已停用，当前不会发送邮件，也不会回退到启动器配置。'
  return '没有可用的发信配置。'
})

/* 开关显示：未保存过配置时默认勾选（保存即启用）且不可单独切换；
   已有配置时反映「已保存且启用」状态，停用状态下需通过「启用并保存」重新启用。 */
const switchOn = computed(() => {
  const d = data.value
  if (!d) return false
  if (!d.configured) return true
  if (!d.enabled) return false
  return form.enabled
})

const switchDisabled = computed(() => {
  const d = data.value
  return anyBusy.value || !d || !d.configured || !d.enabled
})

const switchHint = computed(() => {
  const d = data.value
  if (!d) return ''
  if (!d.configured) return '首次保存即启用后台发信；保存后可随时停用或移除。'
  if (!d.enabled) return '后台发信当前已停用。点击「启用并保存」后重新生效；停用期间不会回退到启动器配置。'
  return '关闭开关后点击「保存修改」将同时停用后台发信；也可以直接点击「停用」立即生效。'
})

const primaryLabel = computed(() => {
  const d = data.value
  if (busy.value === 'save') return '保存中…'
  if (!d) return '保存'
  if (!d.configured) return '保存并启用'
  if (!d.enabled) return '启用并保存'
  return form.enabled ? '保存修改' : '保存并停用'
})

const modeLabels: Record<string, string> = {
  qq: 'QQ 邮箱 SMTP',
  smtp: 'SMTP',
  file: '本地文件（开发）',
  console: '控制台（开发）',
  capture: '测试捕获（开发）',
  off: '已关闭',
  none: '无',
}

function modeLabel(mode: string) {
  return modeLabels[mode] ?? mode
}

const defaultRecipient = computed(() => {
  const e = data.value?.effective
  if (!e || e.source === 'none') return ''
  return e.from || e.user || ''
})

const testPlaceholder = computed(() => (
  defaultRecipient.value ? '默认发给自己：' + defaultRecipient.value : '默认发给自己（当前发件地址）'
))

const facts = computed<[string, string][]>(() => {
  const d = data.value
  if (!d) return []
  const e = d.effective
  const rows: [string, string][] = []
  if (e.source !== 'none') {
    rows.push(['发信方式', modeLabel(e.mode)])
    rows.push([
      'SMTP 服务器',
      e.host ? e.host + (e.port ? ':' + e.port : '') + (e.secure ? ' · SSL/TLS' : '') : '—',
    ])
    rows.push(['发信账号', e.user || '—'])
    rows.push(['发件人', e.from || '—'])
  } else {
    rows.push(['当前状态', statusBrief.value])
  }
  if (d.configured) {
    rows.push([
      '后台配置',
      (d.enabled ? '已启用' : '已停用') + ' · 授权码' + (d.hasPass ? '已保存' : '未保存'),
    ])
    if (d.updatedAt) rows.push(['后台更新时间', formatDate(d.updatedAt)])
  }
  rows.push(['启动器 / 环境变量配置', d.envConfigured ? '已配置' : '未配置'])
  return rows
})

function applyState(next: AdminMailState) {
  data.value = next
  form.user = next.user
  form.from = next.from
  form.pass = ''
  form.enabled = next.configured ? next.enabled : true
  testTo.value = ''
  testError.value = ''
  testOk.value = ''
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    applyState(await props.request<AdminMailState>('mail'))
  } catch (e) {
    loadError.value = errorText(e)
  } finally {
    loading.value = false
  }
}

function validateForm(enabled: boolean): string {
  const d = data.value
  if (!d) return '配置尚未加载完成。'
  const user = form.user.trim()
  const pass = form.pass.trim()
  if (!user) return '请填写 QQ 邮箱账号。'
  if (!emailLike.test(user)) return '请输入有效的 QQ 邮箱账号，例如 123456789@qq.com。'
  if (!enabled) return ''
  const userChanged = user.toLowerCase() !== d.user.toLowerCase()
  if (!pass && (!d.hasPass || userChanged)) {
    return userChanged && d.hasPass
      ? 'QQ 邮箱账号已变更，请重新填写授权码。'
      : '请填写 QQ 邮箱授权码。'
  }
  return ''
}

async function submitForm() {
  const d = data.value
  if (!d || anyBusy.value) return
  error.value = ''
  const enabling = !d.configured || !d.enabled
  const enabled = enabling ? true : form.enabled
  const invalid = validateForm(enabled)
  if (invalid) {
    error.value = invalid
    return
  }
  const user = form.user.trim()
  const pass = form.pass.trim()
  const from = form.from.trim()
  busy.value = 'save'
  try {
    const payload: AdminMailInput = { enabled, user, from }
    if (enabled && pass) payload.pass = pass
    const next = await props.request<AdminMailState>('mail', payload, 'PUT')
    applyState(next)
    props.notify(
      enabling
        ? '已启用并保存邮箱发信配置'
        : (next.enabled ? '已保存邮箱发信配置' : '已停用后台邮箱发信'),
    )
    emit('refresh')
  } catch (e) {
    error.value = errorText(e)
  } finally {
    busy.value = ''
  }
}

async function disable() {
  if (!data.value || anyBusy.value) return
  error.value = ''
  busy.value = 'disable'
  try {
    const offPayload: AdminMailInput = { enabled: false }
    applyState(await props.request<AdminMailState>('mail', offPayload, 'PUT'))
    props.notify('已停用后台邮箱发信')
    emit('refresh')
  } catch (e) {
    error.value = errorText(e)
  } finally {
    busy.value = ''
  }
}

function askRemove() {
  if (anyBusy.value) return
  removeOpen.value = true
}

function closeRemove() {
  if (removeBusy.value) return
  removeOpen.value = false
}

async function confirmRemove() {
  if (!data.value || anyBusy.value) return
  error.value = ''
  busy.value = 'remove'
  try {
    applyState(await props.request<AdminMailState>('mail', undefined, 'DELETE'))
    removeOpen.value = false
    props.notify(
      data.value?.envConfigured
        ? '已移除后台配置，发信将回退使用启动器 / 环境变量配置'
        : '已移除后台邮箱发信配置',
    )
    emit('refresh')
  } catch (e) {
    error.value = errorText(e)
    removeOpen.value = false
  } finally {
    busy.value = ''
  }
}

async function sendTest() {
  if (!data.value || anyBusy.value || !canTest.value) return
  testError.value = ''
  testOk.value = ''
  const to = testTo.value.trim()
  if (to && !emailLike.test(to)) {
    testError.value = '请输入有效的收件邮箱地址。'
    return
  }
  busy.value = 'test'
  try {
    const result = await props.request<{ ok: true; to: string }>(
      'mail/test',
      to ? { to } : {},
      'POST',
    )
    testOk.value = '测试邮件已发送至 ' + result.to + '，请到收件箱（含垃圾箱）查收。'
    props.notify('测试邮件已发送')
  } catch (e) {
    testError.value = errorText(e)
  } finally {
    busy.value = ''
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="xa-mail">
    <div v-if="loading && !data" class="xa-panel xa-pad xa-stack">
      <div class="xa-row"><span class="xa-spin" aria-hidden="true"></span><span>正在读取邮箱发信配置…</span></div>
    </div>

    <div v-else-if="loadError && !data" class="xa-panel xa-pad xa-stack">
      <p class="xa-error" role="alert"><CircleAlert />{{ loadError }}</p>
      <div class="xa-form-actions">
        <button type="button" class="xa-btn xa-primary" data-testid="mail-retry" @click="load"><RefreshCw />重新加载</button>
      </div>
    </div>

    <div v-else-if="data" class="mail-grid">
      <div class="xa-panel xa-pad xa-stack">
        <div class="xa-between xa-wrap">
          <div class="xa-row">
            <Mail class="xa-icon" aria-hidden="true" />
            <h2>QQ 邮箱发信</h2>
          </div>
          <span class="xa-tag" :class="statusTone">{{ sourceLabel }}</span>
        </div>
        <p class="xa-muted">
          管理后台内置 QQ 邮箱 SMTP 发信，用于发送账号验证码、邮箱绑定等系统邮件。配置优先于启动器 / 环境变量；保存后可直接发送测试邮件验证。
        </p>

        <div class="xa-hint">
          <Info aria-hidden="true" />
          <div>
            <strong>如何获取 QQ 邮箱授权码</strong>
            <p>
              登录
              <a class="xa-link" href="https://mail.qq.com" target="_blank" rel="noopener noreferrer">QQ 邮箱网页版 <ArrowUpRight aria-hidden="true" /></a>
              ，进入「设置 → 账户」，开启 POP3/SMTP 服务并按提示生成<strong>授权码</strong>。
            </p>
            <p>
              这里填写的是授权码，<strong>不是 QQ 登录密码</strong>。服务器 smtp.qq.com，端口 465，SSL/TLS 1.2；授权码只保存在服务端，保存后不再显示。
            </p>
          </div>
        </div>

        <form id="xa-mail-form" class="xa-stack" novalidate @submit.prevent="submitForm">
          <label class="xa-field" for="xa-mail-user">
            <span>QQ 邮箱账号</span>
            <input
              id="xa-mail-user"
              v-model="form.user"
              data-testid="mail-user"
              class="xa-input"
              type="email"
              inputmode="email"
              autocomplete="off"
              spellcheck="false"
              maxlength="254"
              placeholder="例如 123456789@qq.com"
              :disabled="anyBusy"
            />
            <small>支持 QQ 邮箱、Foxmail 及 VIP QQ 邮箱地址；须与授权码所属账号一致。</small>
          </label>

          <label class="xa-field" for="xa-mail-pass">
            <span>QQ 邮箱授权码</span>
            <input
              id="xa-mail-pass"
              v-model="form.pass"
              data-testid="mail-pass"
              class="xa-input"
              type="password"
              autocomplete="new-password"
              maxlength="128"
              :placeholder="data.hasPass ? '已保存，留空表示不修改' : '请输入 QQ 邮箱授权码（不是登录密码）'"
              :disabled="anyBusy"
            />
            <small v-if="data.hasPass">已保存授权码，出于安全不会回显；留空表示保持原授权码。修改 QQ 邮箱账号后需重新填写。</small>
            <small v-else>尚未保存授权码。授权码只在保存时提交，之后不会返回或显示。</small>
          </label>

          <label class="xa-field" for="xa-mail-from">
            <span>发件人（可选）</span>
            <input
              id="xa-mail-from"
              v-model="form.from"
              data-testid="mail-from"
              class="xa-input"
              type="text"
              autocomplete="off"
              maxlength="120"
              placeholder="留空默认与 QQ 邮箱账号一致"
              :disabled="anyBusy"
            />
            <small>可填写显示名，如「星轨写作 &lt;123456789@qq.com&gt;」；其中的邮箱地址须与 QQ 邮箱账号一致，留空则直接使用账号。</small>
          </label>

          <div class="xa-toggle">
            <div>
              <strong id="xa-mail-switch-label">启用后台邮箱发信</strong>
              <small class="xa-muted">{{ switchHint }}</small>
            </div>
            <button
              type="button"
              class="xa-switch"
              role="switch"
              data-testid="mail-enabled"
              aria-labelledby="xa-mail-switch-label"
              :aria-checked="switchOn ? 'true' : 'false'"
              :disabled="switchDisabled"
              @click="form.enabled = !form.enabled"
            >
              <span aria-hidden="true"></span>
            </button>
          </div>

          <p v-if="error" class="xa-error" role="alert"><CircleAlert aria-hidden="true" />{{ error }}</p>

          <div class="xa-form-actions">
            <button type="submit" class="xa-btn xa-primary" data-testid="mail-submit" :disabled="anyBusy">
              <Save aria-hidden="true" />{{ primaryLabel }}
            </button>
            <button
              v-if="data.configured && data.enabled"
              type="button"
              class="xa-btn"
              data-testid="mail-disable"
              :disabled="anyBusy"
              @click="disable"
            >
              <Power aria-hidden="true" />{{ busy === 'disable' ? '停用中…' : '停用' }}
            </button>
            <button
              v-if="data.configured"
              type="button"
              class="xa-btn xa-destructive"
              data-testid="mail-remove"
              :disabled="anyBusy"
              @click="askRemove"
            >
              <Trash2 aria-hidden="true" />移除后台配置
            </button>
          </div>
        </form>
      </div>

      <div class="mail-side">
        <section class="xa-panel xa-pad xa-stack">
          <div class="xa-row">
            <ShieldCheck class="xa-icon" aria-hidden="true" />
            <h2>当前生效状态</h2>
          </div>
          <div class="xa-row xa-wrap">
            <span class="xa-tag" :class="statusTone">{{ sourceLabel }}</span>
            <span class="xa-muted">{{ statusBrief }}</span>
          </div>
          <dl class="xa-facts">
            <div v-for="[label, value] in facts" :key="label">
              <dt>{{ label }}</dt>
              <dd>{{ value }}</dd>
            </div>
          </dl>
          <small>此处只展示来源与生效参数，不包含授权码等敏感信息。</small>
        </section>

        <section class="xa-panel xa-pad xa-stack">
          <div class="xa-row">
            <Send class="xa-icon" aria-hidden="true" />
            <h2>发送测试邮件</h2>
          </div>
          <p class="xa-muted">
            使用当前生效的配置（{{ sourceLabel }}）发送一封测试邮件，验证账号与授权码是否可用。
          </p>
          <p v-if="!canTest" class="xa-hint xa-hint-warn">
            <CircleAlert aria-hidden="true" />
            <span>
              当前没有生效的发信配置，无法发送测试邮件。
              {{ data.configured ? '请先启用后台配置。' : '请先保存并启用后台配置，或在启动器 / 环境变量中完成配置。' }}
            </span>
          </p>
          <label class="xa-field" for="xa-mail-test-to">
            <span>收件邮箱（可选）</span>
            <input
              id="xa-mail-test-to"
              v-model="testTo"
              data-testid="mail-test-to"
              class="xa-input"
              type="email"
              inputmode="email"
              autocomplete="off"
              spellcheck="false"
              maxlength="254"
              :placeholder="testPlaceholder"
              :disabled="anyBusy || !canTest"
            />
            <small>
              留空默认发送至
              {{ canTest && defaultRecipient ? defaultRecipient : '当前发件地址' }}；测试邮件可能被收件方归入垃圾箱。
            </small>
          </label>
          <p v-if="testError" class="xa-error" role="alert"><CircleAlert aria-hidden="true" />{{ testError }}</p>
          <p v-if="testOk" class="xa-hint xa-hint-good" role="status">
            <Check aria-hidden="true" /><span>{{ testOk }}</span>
          </p>
          <div class="xa-form-actions">
            <button
              type="button"
              class="xa-btn xa-primary"
              data-testid="mail-test-send"
              :disabled="anyBusy || !canTest"
              @click="sendTest"
            >
              <RefreshCw v-if="testBusy" class="xa-spin" aria-hidden="true" />
              <Send v-else aria-hidden="true" />{{ testBusy ? '发送中…' : '发送测试邮件' }}
            </button>
          </div>
          <small>发送过于频繁时会被暂时限制，请稍后再试；请勿把授权码发送给他人。</small>
        </section>

        <section class="xa-panel xa-pad xa-stack">
          <div class="xa-row">
            <Info class="xa-icon" aria-hidden="true" />
            <h2>发信来源与回退规则</h2>
          </div>
          <ul class="xa-rules">
            <li><strong>管理后台优先</strong>：保存并启用后，系统优先使用这里的 QQ 邮箱发信，覆盖启动器与环境变量配置。</li>
            <li><strong>停用不回退</strong>：停用后台配置后，后台发信立即停止，且不会回退到启动器 / 环境变量；如需改用启动器配置，请移除后台配置。</li>
            <li><strong>移除后回退</strong>：移除后台配置后，若启动器 / 环境变量中仍配置了发信，将自动恢复使用；否则发信不可用。</li>
            <li><strong>授权码不回显</strong>：授权码仅保存在服务端；已保存时留空表示保持不变，修改 QQ 邮箱账号后需重新填写授权码。</li>
          </ul>
        </section>
      </div>
    </div>

    <AdminDialog
      v-if="removeOpen"
      title="移除后台配置"
      :busy="removeBusy"
      :error="error"
      wide
      @close="closeRemove"
    >
      <div class="xa-stack">
        <p>确定移除管理后台保存的 QQ 邮箱发信配置吗？</p>
        <p v-if="data?.envConfigured" class="xa-hint">
          <Info aria-hidden="true" /><span>移除后，发信将回退使用启动器（环境变量）中的配置。</span>
        </p>
        <p v-else class="xa-hint xa-hint-warn">
          <CircleAlert aria-hidden="true" /><span>移除后，后台不再保存发信配置；若启动器 / 环境变量也未配置，发信服务将不可用。</span>
        </p>
      </div>
      <template #footer>
        <button type="button" class="xa-btn" data-testid="mail-remove-cancel" :disabled="removeBusy" @click="closeRemove">取消</button>
        <button type="button" class="xa-btn xa-destructive" data-testid="mail-remove-confirm" :disabled="removeBusy" @click="confirmRemove">
          <Trash2 aria-hidden="true" />{{ removeBusy ? '移除中…' : '确认移除' }}
        </button>
      </template>
    </AdminDialog>
  </div>
</template>

<style scoped>
.xa-mail { display: grid; min-width: 0; }
.mail-grid { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 16px; align-items: start; }
.mail-side { display: grid; gap: 16px; min-width: 0; }
.xa-mail h2 { font-size: 16px; }
.xa-mail small { color: var(--xa-quiet); font-size: 12px; line-height: 1.65; }
.xa-mail .xa-field small { color: var(--xa-quiet); }
.xa-toggle small { margin-top: 4px; }
.xa-facts { display: grid; gap: 0; margin: 0; }
.xa-facts > div { display: flex; justify-content: space-between; gap: 16px; padding: 9px 0; border-top: 1px solid #232c3f; font-size: 13px; }
.xa-facts > div:first-child { border-top: 0; padding-top: 0; }
.xa-facts dt { color: var(--xa-quiet); flex: none; }
.xa-facts dd { margin: 0; text-align: right; color: #d5dff2; overflow-wrap: anywhere; min-width: 0; }
.xa-rules { margin: 0; padding-left: 20px; display: grid; gap: 8px; color: #aab8d0; font-size: 13px; line-height: 1.75; }
.xa-rules strong { color: #dfe7fa; font-weight: 500; }
.xa-mail .xa-hint .xa-link { display: inline-flex; }
.xa-mail .xa-form-actions .xa-btn svg { flex: none; }
@media (max-width: 1080px) {
  .mail-grid { grid-template-columns: minmax(0, 1fr); }
}
</style>
