<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  CircleAlert, Info, Megaphone, Pencil, Pin, PinOff, Plus, Power, RefreshCw, Save, Trash2,
} from 'lucide-vue-next'
import AdminDialog from './AdminDialog.vue'
import type { Announcement, AnnouncementInput, AnnouncementType, Client } from './api'
import { errorText, formatDate } from './api'

const props = defineProps<{
  request: Client
  notify: (message: string) => void
}>()

const items = ref<Announcement[]>([])
const loaded = ref(false)
const loading = ref(true)
const loadError = ref('')
const listError = ref('')
const busyId = ref<number | null>(null)
const busyAction = ref<'' | 'pin' | 'toggle'>('')

const dialogOpen = ref(false)
const editing = ref<Announcement | null>(null)
const saving = ref(false)
const formError = ref('')

const removeTarget = ref<Announcement | null>(null)
const removing = ref(false)
const removeError = ref('')

const form = reactive({
  title: '',
  body: '',
  type: 'info' as AnnouncementType,
  pinned: false,
  enabled: true,
})

const typeLabels: Record<string, string> = {
  info: '公告',
  important: '重要',
  maintenance: '维护',
}

const typeTags: Record<string, string> = {
  info: '',
  important: 'xa-tag-warn',
  maintenance: 'xa-tag-violet',
}

function typeLabel(type: string) {
  return typeLabels[type] ?? type
}

function typeTag(type: string) {
  return typeTags[type] ?? ''
}

const titleCount = computed(() => Array.from(form.title).length)
const bodyCount = computed(() => Array.from(form.body).length)
const enabledCount = computed(() => items.value.filter(item => item.enabled).length)
const pinnedCount = computed(() => items.value.filter(item => item.pinned).length)
const rowLocked = computed(() => busyId.value !== null || removing.value || saving.value)

const typeDescription = computed(() => {
  if (form.type === 'important') return '重要提醒：写作端会以醒目标识展示，适合重要通知。'
  if (form.type === 'maintenance') return '维护通知：适合计划维护、服务调整等说明。'
  return '普通公告：适合一般性通知与说明。'
})

async function fetchList() {
  const result = await props.request<{ announcements: Announcement[] }>('announcements')
  items.value = result.announcements
}

async function load() {
  loading.value = true
  loadError.value = ''
  listError.value = ''
  try {
    await fetchList()
    loaded.value = true
  } catch (e) {
    if (loaded.value) listError.value = errorText(e)
    else loadError.value = errorText(e)
  } finally {
    loading.value = false
  }
}

async function refreshAfterWrite(prefix: string) {
  try {
    await fetchList()
    listError.value = ''
  } catch (e) {
    listError.value = prefix + errorText(e)
  }
}

async function quickToggle(target: Announcement, kind: 'pinned' | 'enabled') {
  if (rowLocked.value) return
  listError.value = ''
  busyId.value = target.id
  busyAction.value = kind === 'pinned' ? 'pin' : 'toggle'
  const nextPinned = kind === 'pinned' ? !target.pinned : target.pinned
  const nextEnabled = kind === 'enabled' ? !target.enabled : target.enabled
  const payload: AnnouncementInput = {
    id: target.id,
    title: target.title,
    body: target.body,
    type: target.type,
    pinned: nextPinned,
    enabled: nextEnabled,
  }
  try {
    await props.request<{ ok: true; id: number }>('announcements/save', payload, 'POST')
    props.notify(
      kind === 'pinned'
        ? (nextPinned ? '已置顶公告' : '已取消置顶')
        : (nextEnabled ? '已启用公告，写作端可见' : '已停用公告，写作端不再展示'),
    )
    await refreshAfterWrite('操作已保存，但刷新列表失败：')
  } catch (e) {
    listError.value = errorText(e)
  } finally {
    busyId.value = null
    busyAction.value = ''
  }
}

function openCreate() {
  if (rowLocked.value) return
  editing.value = null
  Object.assign(form, {
    title: '',
    body: '',
    type: 'info' as AnnouncementType,
    pinned: false,
    enabled: true,
  })
  formError.value = ''
  dialogOpen.value = true
}

function openEdit(target: Announcement) {
  if (rowLocked.value) return
  editing.value = target
  Object.assign(form, {
    title: target.title,
    body: target.body,
    type: target.type,
    pinned: target.pinned,
    enabled: target.enabled,
  })
  formError.value = ''
  dialogOpen.value = true
}

function closeForm() {
  if (saving.value) return
  dialogOpen.value = false
}

function validateForm(): string {
  const title = form.title.trim()
  const body = form.body.trim()
  if (!title) return '请填写公告标题。'
  if (Array.from(title).length > 80) return '公告标题不能超过 80 个字。'
  if (!body) return '请填写公告正文。'
  if (Array.from(body).length > 4000) return '公告正文不能超过 4000 个字。'
  if (!['info', 'important', 'maintenance'].includes(form.type)) return '请选择有效的公告类型。'
  return ''
}

async function submitForm() {
  if (saving.value) return
  formError.value = ''
  const invalid = validateForm()
  if (invalid) {
    formError.value = invalid
    return
  }
  const wasEditing = editing.value !== null
  const payload: AnnouncementInput = {
    title: form.title.trim(),
    body: form.body.trim(),
    type: form.type,
    pinned: form.pinned,
    enabled: form.enabled,
  }
  if (editing.value) payload.id = editing.value.id
  saving.value = true
  try {
    await props.request<{ ok: true; id: number }>('announcements/save', payload, 'POST')
    dialogOpen.value = false
    editing.value = null
    props.notify(
      wasEditing
        ? '已保存公告修改'
        : (payload.enabled ? '公告已发布，写作端可见' : '公告已保存（未启用）'),
    )
    await refreshAfterWrite('公告已保存，但刷新列表失败：')
  } catch (e) {
    formError.value = errorText(e)
  } finally {
    saving.value = false
  }
}

function askDelete(target: Announcement) {
  if (rowLocked.value) return
  removeError.value = ''
  removeTarget.value = target
}

function closeRemove() {
  if (removing.value) return
  removeTarget.value = null
  removeError.value = ''
}

async function confirmDelete() {
  const target = removeTarget.value
  if (!target || removing.value) return
  removeError.value = ''
  removing.value = true
  try {
    await props.request<{ ok: true }>('announcements/' + target.id, undefined, 'DELETE')
    removeTarget.value = null
    props.notify('已删除公告')
    await refreshAfterWrite('公告已删除，但刷新列表失败：')
  } catch (e) {
    removeError.value = errorText(e)
  } finally {
    removing.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="ann">
    <div v-if="loading && !loaded" class="xa-panel xa-pad xa-row">
      <span class="xa-spin" aria-hidden="true"></span>
      <span>正在读取公告…</span>
    </div>

    <div v-else-if="loadError && !loaded" class="xa-panel xa-pad xa-stack">
      <p class="xa-error" role="alert"><CircleAlert aria-hidden="true" />{{ loadError }}</p>
      <div class="xa-form-actions">
        <button type="button" class="xa-btn xa-primary" data-testid="ann-retry" @click="load"><RefreshCw aria-hidden="true" />重新加载</button>
      </div>
    </div>

    <template v-else>
      <div class="xa-panel xa-pad xa-between xa-wrap ann-head">
        <div class="ann-intro">
          <div class="xa-row">
            <Megaphone class="xa-icon" aria-hidden="true" />
            <h2>公告管理</h2>
            <span class="xa-tag">共 {{ items.length }} 条</span>
            <span class="xa-tag xa-tag-good">启用 {{ enabledCount }}</span>
            <span class="xa-tag xa-tag-warn">置顶 {{ pinnedCount }}</span>
          </div>
          <p class="xa-muted">
            发布与管理写作端公告：启用后对写作端可见，置顶公告排在最前；列表按置顶优先、最近更新排序。停用或置顶可快速切换。
          </p>
        </div>
        <div class="xa-row">
          <button type="button" class="xa-btn" data-testid="ann-refresh" :disabled="loading" @click="load">
            <RefreshCw :class="{ 'xa-spin': loading }" aria-hidden="true" />刷新
          </button>
          <button type="button" class="xa-btn xa-primary" data-testid="ann-create" :disabled="loading || rowLocked" @click="openCreate">
            <Plus aria-hidden="true" />发布公告
          </button>
        </div>
      </div>

      <p v-if="listError" class="xa-error" role="alert"><CircleAlert aria-hidden="true" />{{ listError }}</p>

      <div v-if="loading && items.length === 0" class="xa-panel xa-pad xa-row">
        <span class="xa-spin" aria-hidden="true"></span>
        <span>正在刷新公告列表…</span>
      </div>

      <div v-else-if="items.length === 0" class="xa-panel xa-empty">
        <Megaphone aria-hidden="true" />
        <p>还没有发布任何公告。发布第一条公告，让写作端的用户第一时间看到重要通知。</p>
        <button type="button" class="xa-btn xa-primary" data-testid="ann-empty-create" :disabled="rowLocked" @click="openCreate">
          <Plus aria-hidden="true" />发布第一条公告
        </button>
      </div>

      <div v-else class="xa-panel xa-cards">
        <article
          v-for="item in items"
          :key="item.id"
          class="xa-card"
          :class="{ 'ann-off': !item.enabled }"
          :data-testid="'ann-card-' + item.id"
        >
          <div class="xa-card-head">
            <h3>{{ item.title }}</h3>
            <span class="xa-tag" :class="typeTag(item.type)">{{ typeLabel(item.type) }}</span>
            <span v-if="item.pinned" class="xa-tag xa-tag-warn">置顶</span>
            <span v-if="item.enabled" class="xa-tag xa-tag-good">启用中</span>
            <span v-else class="xa-tag xa-tag-muted">已停用</span>
          </div>
          <p class="xa-clamp ann-body-preview">{{ item.body }}</p>
          <div class="ann-foot">
            <small>更新于 {{ formatDate(item.updatedAt) }}</small>
            <div class="xa-card-actions">
              <button type="button" class="xa-btn" :data-testid="'ann-edit-' + item.id" :disabled="rowLocked" @click="openEdit(item)">
                <Pencil aria-hidden="true" />编辑
              </button>
              <button type="button" class="xa-btn" :data-testid="'ann-pin-' + item.id" :disabled="rowLocked" @click="quickToggle(item, 'pinned')">
                <PinOff v-if="item.pinned" aria-hidden="true" />
                <Pin v-else aria-hidden="true" />{{
                  busyId === item.id && busyAction === 'pin' ? '处理中…' : (item.pinned ? '取消置顶' : '置顶')
                }}
              </button>
              <button type="button" class="xa-btn" :data-testid="'ann-toggle-' + item.id" :disabled="rowLocked" @click="quickToggle(item, 'enabled')">
                <Power aria-hidden="true" />{{
                  busyId === item.id && busyAction === 'toggle' ? '处理中…' : (item.enabled ? '停用' : '启用')
                }}
              </button>
              <button type="button" class="xa-btn xa-danger" :data-testid="'ann-delete-' + item.id" :disabled="rowLocked" @click="askDelete(item)">
                <Trash2 aria-hidden="true" />删除
              </button>
            </div>
          </div>
        </article>
      </div>
    </template>

    <AdminDialog
      v-if="dialogOpen"
      :title="editing ? '编辑公告' : '发布公告'"
      :busy="saving"
      :error="formError"
      wide
      @close="closeForm"
    >
      <form id="xa-announcement-form" class="xa-stack ann-form" novalidate @submit.prevent="submitForm">
        <label class="xa-field" for="xa-ann-title">
          <span class="xa-field-label">
            <span>公告标题 <em>*</em></span>
            <small class="xa-count" :class="{ 'is-over': titleCount > 80 }">{{ titleCount }}/80</small>
          </span>
          <input
            id="xa-ann-title"
            v-model="form.title"
            data-testid="ann-title"
            type="text"
            maxlength="80"
            autocomplete="off"
            placeholder="请输入公告标题（1–80 字）"
            :disabled="saving"
          />
        </label>

        <label class="xa-field" for="xa-ann-body">
          <span class="xa-field-label">
            <span>公告正文 <em>*</em></span>
            <small class="xa-count" :class="{ 'is-over': bodyCount > 4000 }">{{ bodyCount }}/4000</small>
          </span>
          <textarea
            id="xa-ann-body"
            v-model="form.body"
            data-testid="ann-body"
            class="ann-textarea"
            rows="8"
            maxlength="4000"
            placeholder="请输入公告正文（1–4000 字，纯文本，保留换行）"
            :disabled="saving"
          ></textarea>
          <small>纯文本内容，换行会原样保留；最多 4000 字。</small>
        </label>

        <div class="ann-form-grid">
          <label class="xa-field" for="xa-ann-type">
            <span>公告类型</span>
            <select id="xa-ann-type" v-model="form.type" data-testid="ann-type" :disabled="saving">
              <option value="info">公告（info）</option>
              <option value="important">重要（important）</option>
              <option value="maintenance">维护（maintenance）</option>
            </select>
            <small>{{ typeDescription }}</small>
          </label>

          <div class="xa-field">
            <span>展示设置</span>
            <div class="ann-switches">
              <div class="xa-toggle">
                <div>
                  <strong id="xa-ann-pinned-label">置顶</strong>
                  <small class="xa-muted">排在其他公告最前</small>
                </div>
                <button
                  type="button"
                  class="xa-switch"
                  role="switch"
                  data-testid="ann-pinned"
                  aria-labelledby="xa-ann-pinned-label"
                  :aria-checked="form.pinned ? 'true' : 'false'"
                  :disabled="saving"
                  @click="form.pinned = !form.pinned"
                >
                  <span aria-hidden="true"></span>
                </button>
              </div>
              <div class="xa-toggle">
                <div>
                  <strong id="xa-ann-enabled-label">启用</strong>
                  <small class="xa-muted">启用后对写作端可见</small>
                </div>
                <button
                  type="button"
                  class="xa-switch"
                  role="switch"
                  data-testid="ann-enabled"
                  aria-labelledby="xa-ann-enabled-label"
                  :aria-checked="form.enabled ? 'true' : 'false'"
                  :disabled="saving"
                  @click="form.enabled = !form.enabled"
                >
                  <span aria-hidden="true"></span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <div class="xa-hint">
          <Info aria-hidden="true" />
          <div>
            <strong>发布与展示规则</strong>
            <p>
              标题 1–80 字，正文 1–4000 字（纯文本，保留换行）。类型：公告（info）/ 重要（important）/ 维护（maintenance）。
            </p>
            <p>启用 = 对写作端可见，停用后不会展示给用户；置顶 = 排在最前，不影响启用状态。</p>
          </div>
        </div>
      </form>

      <template #footer>
        <button type="button" class="xa-btn" data-testid="ann-cancel" :disabled="saving" @click="closeForm">取消</button>
        <button type="submit" form="xa-announcement-form" class="xa-btn xa-primary" data-testid="ann-submit" :disabled="saving">
          <Save aria-hidden="true" />{{
            saving ? '保存中…' : (editing ? '保存修改' : (form.enabled ? '发布公告' : '保存为停用'))
          }}
        </button>
      </template>
    </AdminDialog>

    <AdminDialog
      v-if="removeTarget"
      title="删除公告"
      :busy="removing"
      :error="removeError"
      @close="closeRemove"
    >
      <div class="xa-stack">
        <p>确定删除公告「{{ removeTarget?.title ?? '' }}」吗？删除后无法恢复，写作端将不再显示该公告。</p>
        <p class="xa-hint xa-hint-warn">
          <CircleAlert aria-hidden="true" />
          <span>此操作不可撤销；如果只是暂时不想展示，可以改为「停用」或「取消置顶」。</span>
        </p>
      </div>
      <template #footer>
        <button type="button" class="xa-btn" data-testid="ann-delete-cancel" :disabled="removing" @click="closeRemove">取消</button>
        <button type="button" class="xa-btn xa-destructive" data-testid="ann-delete-confirm" :disabled="removing" @click="confirmDelete">
          <Trash2 aria-hidden="true" />{{ removing ? '删除中…' : '确认删除' }}
        </button>
      </template>
    </AdminDialog>
  </div>
</template>

<style scoped>
.ann { display: grid; gap: 16px; min-width: 0; }
.ann h2 { font-size: 16px; }
.ann-head { align-items: center; gap: 14px; }
.ann-intro { display: grid; gap: 8px; min-width: 0; flex: 1 1 320px; }
.ann-head > .xa-row { flex: none; }
.ann .xa-error { margin: 0; }
.ann-form-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; align-items: start; }
.xa-field-label { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.ann-form em { color: var(--xa-red); font-style: normal; }
.xa-count { font-variant-numeric: tabular-nums; white-space: nowrap; }
.xa-count.is-over { color: var(--xa-red); }
.ann-textarea { min-height: 172px; line-height: 1.75; white-space: pre-wrap; }
.ann-switches { display: grid; gap: 10px; }
.ann-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.ann-foot small { white-space: nowrap; }
.ann-body-preview { margin: 0; }
.ann-off h3 { color: #b9c3d8; }
.ann-off { background: #101726; }
@media (max-width: 860px) {
  .ann-form-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 760px) {
  .ann-head { align-items: stretch; }
  .ann-head > .xa-row { justify-content: flex-start; }
}
</style>
