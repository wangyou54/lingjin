<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  ArrowUpRight, CircleAlert, Info, Link2, Pencil, Plus, RefreshCw, Rocket, Save, Trash2, Undo2,
  UploadCloud,
} from 'lucide-vue-next'
import AdminDialog from './AdminDialog.vue'
import type { Client, ReleaseInput, UpdateRelease, UpdatesState } from './api'
import { errorText, formatDate } from './api'

const props = defineProps<{
  request: Client
  notify: (message: string) => void
}>()

const currentVersion = ref('')
const items = ref<UpdateRelease[]>([])
const loaded = ref(false)
const loading = ref(true)
const loadError = ref('')
const listError = ref('')
const busyId = ref<number | null>(null)
const busyAction = ref<'' | 'publish' | 'withdraw'>('')

const dialogOpen = ref(false)
const editing = ref<UpdateRelease | null>(null)
const saving = ref(false)
const formError = ref('')

const removeTarget = ref<UpdateRelease | null>(null)
const removing = ref(false)
const removeError = ref('')

const form = reactive({
  version: '',
  notes: '',
  url: '',
  force: false,
  published: true,
})

type VersionParts = [number, number, number]

const versionPattern = /^\d+\.\d+\.\d+$/
const urlPattern = /^https?:\/\/\S+$/i

const notesCount = computed(() => Array.from(form.notes).length)
const publishedCount = computed(() => items.value.filter(item => item.published).length)
const draftCount = computed(() => items.value.filter(item => !item.published).length)
const forceCount = computed(() => items.value.filter(item => item.force).length)
const rowLocked = computed(() => busyId.value !== null || removing.value || saving.value)

function parseVersion(value: string): VersionParts | null {
  const text = value.trim()
  if (!versionPattern.test(text)) return null
  const raw = text.split('.')
  return [Number(raw[0]), Number(raw[1]), Number(raw[2])]
}

function compareVersion(a: VersionParts, b: VersionParts): number {
  if (a[0] !== b[0]) return a[0] > b[0] ? 1 : -1
  if (a[1] !== b[1]) return a[1] > b[1] ? 1 : -1
  if (a[2] !== b[2]) return a[2] > b[2] ? 1 : -1
  return 0
}

const currentParts = computed<VersionParts | null>(() => parseVersion(currentVersion.value))

const versionHint = computed<{ tone: 'muted' | 'good' | 'warn'; text: string }>(() => {
  const raw = form.version.trim()
  const cur = currentParts.value
  const curLabel = currentVersion.value || '当前运行版本'
  if (!raw) {
    return {
      tone: 'muted',
      text: currentVersion.value
        ? '当前运行版本为 ' + currentVersion.value + '；新版本号应高于当前版本，例如 0.2.0。'
        : '版本号须为 MAJOR.MINOR.PATCH 格式，例如 0.2.0。',
    }
  }
  const parsed = parseVersion(raw)
  if (!parsed) {
    return { tone: 'warn', text: '版本号格式不正确，须为 MAJOR.MINOR.PATCH（三段非负整数），例如 0.2.0。' }
  }
  if (!cur) {
    return {
      tone: 'muted',
      text: '当前运行版本未知；发布版本号高于用户当前版本时，写作端会弹出更新提示。',
    }
  }
  const cmp = compareVersion(parsed, cur)
  if (cmp > 0) {
    return {
      tone: 'good',
      text: '高于当前运行版本 ' + curLabel + '：发布后，当前版本的用户会收到更新提示。',
    }
  }
  if (cmp === 0) {
    return {
      tone: 'warn',
      text: '与当前运行版本 ' + curLabel + ' 相同：不会触发更新提示，请填写更高的版本号。',
    }
  }
  return {
    tone: 'warn',
    text: '低于当前运行版本 ' + curLabel + '：不会触发更新提示，请填写更高的版本号。',
  }
})

function linkHref(url: string): string | undefined {
  return urlPattern.test(url) ? url : undefined
}

function validateForm(): string {
  const version = form.version.trim()
  if (!version) return '请填写版本号。'
  if (!versionPattern.test(version)) {
    return '版本号须为 MAJOR.MINOR.PATCH 格式（三段非负整数），例如 0.2.0。'
  }
  if (version.length > 32) return '版本号不能超过 32 个字符。'
  const url = form.url.trim()
  if (url && !urlPattern.test(url)) return '下载地址须为 http:// 或 https:// 开头的有效链接。'
  if (Array.from(form.notes).length > 4000) return '更新说明不能超过 4000 个字。'
  return ''
}

async function fetchUpdates() {
  const result = await props.request<UpdatesState>('updates')
  currentVersion.value = result.currentVersion
  items.value = result.updates
}

async function load() {
  loading.value = true
  loadError.value = ''
  listError.value = ''
  try {
    await fetchUpdates()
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
    await fetchUpdates()
    listError.value = ''
  } catch (e) {
    listError.value = prefix + errorText(e)
  }
}

async function quickPublish(target: UpdateRelease) {
  if (rowLocked.value) return
  listError.value = ''
  busyId.value = target.id
  busyAction.value = target.published ? 'withdraw' : 'publish'
  const nextPublished = !target.published
  const payload: ReleaseInput = {
    id: target.id,
    version: target.version,
    notes: target.notes,
    url: target.url,
    force: target.force,
    published: nextPublished,
  }
  try {
    await props.request<{ ok: true; id: number }>('updates/save', payload, 'POST')
    props.notify(
      nextPublished
        ? '已发布版本 v' + target.version + '，用户将收到更新提示'
        : '已撤回版本 v' + target.version + '，用户不再收到该更新提示',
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
  Object.assign(form, { version: '', notes: '', url: '', force: false, published: true })
  formError.value = ''
  dialogOpen.value = true
}

function openEdit(target: UpdateRelease) {
  if (rowLocked.value) return
  editing.value = target
  Object.assign(form, {
    version: target.version,
    notes: target.notes,
    url: target.url,
    force: target.force,
    published: target.published,
  })
  formError.value = ''
  dialogOpen.value = true
}

function closeForm() {
  if (saving.value) return
  dialogOpen.value = false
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
  const payload: ReleaseInput = {
    version: form.version.trim(),
    notes: form.notes.trim(),
    url: form.url.trim(),
    force: form.force,
    published: form.published,
  }
  if (editing.value) payload.id = editing.value.id
  saving.value = true
  try {
    await props.request<{ ok: true; id: number }>('updates/save', payload, 'POST')
    dialogOpen.value = false
    editing.value = null
    props.notify(
      wasEditing
        ? '已保存版本修改'
        : (payload.published ? '已发布更新 v' + payload.version : '已保存草稿 v' + payload.version),
    )
    await refreshAfterWrite('版本已保存，但刷新列表失败：')
  } catch (e) {
    formError.value = errorText(e)
  } finally {
    saving.value = false
  }
}

function askDelete(target: UpdateRelease) {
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
    await props.request<{ ok: true }>('updates/' + target.id, undefined, 'DELETE')
    removeTarget.value = null
    props.notify('已删除版本 v' + target.version)
    await refreshAfterWrite('版本已删除，但刷新列表失败：')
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
  <div class="upd">
    <div v-if="loading && !loaded" class="xa-panel xa-pad xa-row">
      <span class="xa-spin" aria-hidden="true"></span>
      <span>正在读取版本与更新列表…</span>
    </div>

    <div v-else-if="loadError && !loaded" class="xa-panel xa-pad xa-stack">
      <p class="xa-error" role="alert"><CircleAlert aria-hidden="true" />{{ loadError }}</p>
      <div class="xa-form-actions">
        <button type="button" class="xa-btn xa-primary" data-testid="update-retry" @click="load"><RefreshCw aria-hidden="true" />重新加载</button>
      </div>
    </div>

    <template v-else>
      <div class="xa-panel xa-pad xa-between xa-wrap upd-head">
        <div class="upd-intro">
          <div class="xa-row">
            <Rocket class="xa-icon" aria-hidden="true" />
            <h2>更新推送</h2>
            <span class="xa-tag">共 {{ items.length }} 个版本</span>
            <span class="xa-tag xa-tag-good">已发布 {{ publishedCount }}</span>
            <span class="xa-tag xa-tag-muted">草稿 {{ draftCount }}</span>
            <span v-if="forceCount" class="xa-tag xa-tag-danger">强制 {{ forceCount }}</span>
          </div>
          <p class="xa-muted">
            发布与管理写作端版本：发布版本号高于用户当前版本时，写作端会弹出更新提示；强制更新不可忽略。
          </p>
        </div>
        <div class="xa-row">
          <button type="button" class="xa-btn" data-testid="update-refresh" :disabled="loading" @click="load">
            <RefreshCw :class="{ 'xa-spin': loading }" aria-hidden="true" />刷新
          </button>
          <button type="button" class="xa-btn xa-primary" data-testid="update-create" :disabled="loading || rowLocked" @click="openCreate">
            <Plus aria-hidden="true" />新建版本
          </button>
        </div>
      </div>

      <div class="xa-panel xa-pad upd-current">
        <div class="upd-current-main">
          <span class="xa-muted">当前运行版本</span>
          <strong class="upd-version-num">{{ currentVersion || '—' }}</strong>
          <span class="upd-current-note">
            建议新版本号高于当前版本，例如 <code>0.2.0</code>；版本号须为 MAJOR.MINOR.PATCH 格式。
          </span>
        </div>
        <div class="upd-current-tip">
          <Info aria-hidden="true" />
          <span>
            发布版本号高于用户当前版本时，写作端会弹出更新提示；设为<strong>强制更新</strong>后提示不可忽略，用户必须完成升级。
          </span>
        </div>
      </div>

      <p v-if="listError" class="xa-error" role="alert"><CircleAlert aria-hidden="true" />{{ listError }}</p>

      <div v-if="loading && items.length === 0" class="xa-panel xa-pad xa-row">
        <span class="xa-spin" aria-hidden="true"></span>
        <span>正在刷新更新列表…</span>
      </div>

      <div v-else-if="items.length === 0" class="xa-panel xa-empty">
        <Rocket aria-hidden="true" />
        <p>还没有发布过版本更新。新建一个版本，向写作端用户推送升级提示。</p>
        <button type="button" class="xa-btn xa-primary" data-testid="update-empty-create" :disabled="rowLocked" @click="openCreate">
          <Plus aria-hidden="true" />发布更新
        </button>
      </div>

      <div v-else class="xa-panel xa-cards">
        <article
          v-for="item in items"
          :key="item.id"
          class="xa-card"
          :class="{ 'upd-draft': !item.published }"
          :data-testid="'update-card-' + item.id"
        >
          <div class="xa-card-head">
            <h3 class="upd-ver">v{{ item.version }}</h3>
            <span v-if="item.published" class="xa-tag xa-tag-good">已发布</span>
            <span v-else class="xa-tag xa-tag-muted">草稿</span>
            <span v-if="item.force" class="xa-tag xa-tag-danger">强制更新</span>
            <span v-if="item.version === currentVersion" class="xa-tag">当前版本</span>
            <small class="upd-updated">更新于 {{ formatDate(item.updatedAt) }}</small>
          </div>

          <p v-if="item.notes" class="xa-clamp upd-notes">{{ item.notes }}</p>
          <p v-else class="xa-muted upd-notes upd-notes-empty">未填写更新说明。</p>

          <div class="upd-foot">
            <div class="upd-url">
              <template v-if="item.url && linkHref(item.url)">
                <Link2 aria-hidden="true" />
                <a
                  class="xa-link"
                  :href="linkHref(item.url)"
                  target="_blank"
                  rel="noopener noreferrer"
                  :title="item.url"
                >
                  <span>{{ item.url }}</span>
                  <ArrowUpRight aria-hidden="true" />
                </a>
              </template>
              <small v-else-if="!item.url">未填写下载地址</small>
              <small v-else class="xa-error-inline">下载地址无效：{{ item.url }}</small>
            </div>
            <div class="xa-card-actions">
              <button type="button" class="xa-btn" :data-testid="'update-edit-' + item.id" :disabled="rowLocked" @click="openEdit(item)">
                <Pencil aria-hidden="true" />编辑
              </button>
              <button type="button" class="xa-btn" :data-testid="'update-publish-' + item.id" :disabled="rowLocked" @click="quickPublish(item)">
                <UploadCloud v-if="!item.published" aria-hidden="true" />
                <Undo2 v-else aria-hidden="true" />{{
                  busyId === item.id && busyAction === (item.published ? 'withdraw' : 'publish')
                    ? '处理中…'
                    : (item.published ? '撤回' : '发布')
                }}
              </button>
              <button type="button" class="xa-btn xa-danger" :data-testid="'update-delete-' + item.id" :disabled="rowLocked" @click="askDelete(item)">
                <Trash2 aria-hidden="true" />删除
              </button>
            </div>
          </div>
        </article>
      </div>
    </template>

    <AdminDialog
      v-if="dialogOpen"
      :title="editing ? '编辑版本' : '新建版本'"
      :busy="saving"
      :error="formError"
      wide
      @close="closeForm"
    >
      <form id="xa-update-form" class="xa-stack upd-form" novalidate @submit.prevent="submitForm">
        <label class="xa-field" for="xa-upd-version">
          <span class="xa-field-label">
            <span>版本号 <em>*</em></span>
            <small class="xa-count" :class="{ 'is-over': form.version.length > 32 }">{{ form.version.length }}/32</small>
          </span>
          <input
            id="xa-upd-version"
            v-model="form.version"
            data-testid="update-version"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            spellcheck="false"
            maxlength="32"
            placeholder="例如 0.2.0（MAJOR.MINOR.PATCH）"
            :disabled="saving"
            aria-describedby="xa-upd-version-hint"
          />
          <small id="xa-upd-version-hint" class="ver-hint" :class="'ver-' + versionHint.tone">{{ versionHint.text }}</small>
        </label>

        <label class="xa-field" for="xa-upd-url">
          <span>下载地址（可选）</span>
          <input
            id="xa-upd-url"
            v-model="form.url"
            data-testid="update-url"
            type="url"
            inputmode="url"
            autocomplete="off"
            spellcheck="false"
            maxlength="500"
            placeholder="https://example.com/download/xinggui-0.2.0.exe"
            :disabled="saving"
          />
          <small>须为 http:// 或 https:// 开头的下载链接；留空表示暂不提供下载地址。</small>
        </label>

        <label class="xa-field" for="xa-upd-notes">
          <span class="xa-field-label">
            <span>更新说明（可选）</span>
            <small class="xa-count" :class="{ 'is-over': notesCount > 4000 }">{{ notesCount }}/4000</small>
          </span>
          <textarea
            id="xa-upd-notes"
            v-model="form.notes"
            data-testid="update-notes"
            class="upd-textarea"
            rows="7"
            maxlength="4000"
            placeholder="本次更新内容（纯文本，保留换行）"
            :disabled="saving"
          ></textarea>
          <small>纯文本内容，换行会原样保留；最多 4000 字。</small>
        </label>

        <div class="upd-toggles">
          <div class="xa-toggle">
            <div>
              <strong id="xa-upd-force-label">强制更新</strong>
              <small class="xa-muted">开启后写作端的更新提示不可忽略，用户必须升级</small>
            </div>
            <button
              type="button"
              class="xa-switch"
              role="switch"
              data-testid="update-force"
              aria-labelledby="xa-upd-force-label"
              :aria-checked="form.force ? 'true' : 'false'"
              :disabled="saving"
              @click="form.force = !form.force"
            >
              <span aria-hidden="true"></span>
            </button>
          </div>
          <div class="xa-toggle">
            <div>
              <strong id="xa-upd-published-label">发布</strong>
              <small class="xa-muted">开启后对用户可见；关闭则仅保存为草稿</small>
            </div>
            <button
              type="button"
              class="xa-switch"
              role="switch"
              data-testid="update-published"
              aria-labelledby="xa-upd-published-label"
              :aria-checked="form.published ? 'true' : 'false'"
              :disabled="saving"
              @click="form.published = !form.published"
            >
              <span aria-hidden="true"></span>
            </button>
          </div>
        </div>

        <div class="xa-hint">
          <Info aria-hidden="true" />
          <div>
            <strong>发布规则</strong>
            <p>
              版本号须为三段式语义化版本 MAJOR.MINOR.PATCH（如 0.2.0），且不能与已有版本重复；重复时保存会提示错误。
              当前运行版本为 {{ currentVersion || '未知' }}，建议新版本号高于当前版本。
            </p>
            <p>
              发布版本号高于用户当前版本时，写作端才会弹出更新提示；强制更新不可忽略。草稿不会推送给任何用户；更新说明为纯文本并保留换行，最多 4000 字。
            </p>
          </div>
        </div>
      </form>

      <template #footer>
        <button type="button" class="xa-btn" data-testid="update-cancel" :disabled="saving" @click="closeForm">取消</button>
        <button type="submit" form="xa-update-form" class="xa-btn xa-primary" data-testid="update-submit" :disabled="saving">
          <Save aria-hidden="true" />{{
            saving ? '保存中…' : (editing ? '保存修改' : (form.published ? '发布更新' : '保存草稿'))
          }}
        </button>
      </template>
    </AdminDialog>

    <AdminDialog
      v-if="removeTarget"
      title="删除版本"
      :busy="removing"
      :error="removeError"
      @close="closeRemove"
    >
      <div class="xa-stack">
        <p>确定删除版本「v{{ removeTarget?.version ?? '' }}」吗？删除后无法恢复。</p>
        <p class="xa-hint xa-hint-warn">
          <CircleAlert aria-hidden="true" />
          <span v-if="removeTarget?.published">该版本当前已发布，删除后用户将不再看到这条更新提示；如只是暂时下线，可改为「撤回」保留为草稿。</span>
          <span v-else>该版本当前为草稿，删除后无法恢复；如只是暂不发布，可保留草稿。</span>
        </p>
      </div>
      <template #footer>
        <button type="button" class="xa-btn" data-testid="update-delete-cancel" :disabled="removing" @click="closeRemove">取消</button>
        <button type="button" class="xa-btn xa-destructive" data-testid="update-delete-confirm" :disabled="removing" @click="confirmDelete">
          <Trash2 aria-hidden="true" />{{ removing ? '删除中…' : '确认删除' }}
        </button>
      </template>
    </AdminDialog>
  </div>
</template>

<style scoped>
.upd { display: grid; gap: 16px; min-width: 0; }
.upd h2 { font-size: 16px; }
.upd-head { align-items: center; gap: 14px; }
.upd-intro { display: grid; gap: 8px; min-width: 0; flex: 1 1 320px; }
.upd-head > .xa-row { flex: none; }
.upd .xa-error { margin: 0; }

.upd-current { display: grid; gap: 10px; background: linear-gradient(115deg, #151e31, #111725); }
.upd-current-main { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.upd-version-num { font-size: 28px; line-height: 1.2; font-weight: 600; color: #b3dcff; letter-spacing: .01em; font-variant-numeric: tabular-nums; }
.upd-current-note { color: var(--xa-quiet); font-size: 13px; line-height: 1.7; }
.upd-current-note code { font-family: Consolas, monospace; background: #0b101c; border: 1px solid #24304a; border-radius: 5px; padding: 1px 6px; color: #cfe2ff; font-size: 12px; }
.upd-current-tip { display: flex; align-items: flex-start; gap: 9px; color: #b8c6df; font-size: 13px; line-height: 1.75; }
.upd-current-tip > svg { margin-top: 4px; color: var(--xa-blue); }
.upd-current-tip strong { color: #ffd9a3; font-weight: 500; }

.upd-updated { margin-left: auto; white-space: nowrap; }
.upd-ver { font-size: 17px; font-weight: 600; color: #dfe7fa; font-variant-numeric: tabular-nums; letter-spacing: .01em; }
.upd-notes { margin: 0; }
.upd-notes-empty { font-size: 13px; }
.upd-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.upd-url { display: flex; align-items: flex-start; gap: 7px; min-width: 0; flex: 1 1 240px; color: var(--xa-quiet); }
.upd-url > svg { margin-top: 4px; width: 15px; height: 15px; color: var(--xa-blue); }
.upd-url .xa-link { display: inline-flex; align-items: flex-start; gap: 5px; color: #9dc7ff; font-size: 13px; line-height: 1.7; white-space: normal; overflow-wrap: anywhere; word-break: break-word; text-align: left; }
.upd-url .xa-link > span { overflow-wrap: anywhere; word-break: break-all; }
.upd-url .xa-link > svg { margin-top: 3px; width: 14px; height: 14px; }
.upd-url .xa-link:hover { color: #cbe3ff; text-decoration: underline; }
.upd-url small { font-size: 12px; line-height: 1.7; }
.xa-error-inline { color: var(--xa-red); }
.upd-draft h3 { color: #b9c3d8; }
.upd-draft { background: #101726; }

.upd-form .xa-field-label { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.upd-form em { color: var(--xa-red); font-style: normal; }
.xa-count { font-variant-numeric: tabular-nums; white-space: nowrap; }
.xa-count.is-over { color: var(--xa-red); }
.upd-textarea { min-height: 156px; line-height: 1.75; white-space: pre-wrap; }
.ver-hint { line-height: 1.65; }
.ver-good { color: var(--xa-teal); }
.ver-warn { color: #ffbd7a; }
.upd-toggles { display: grid; gap: 10px; }

@media (max-width: 760px) {
  .upd-head { align-items: stretch; }
  .upd-head > .xa-row { justify-content: flex-start; }
  .upd-updated { margin-left: 0; flex-basis: 100%; }
  .upd-version-num { font-size: 24px; }
}
</style>
