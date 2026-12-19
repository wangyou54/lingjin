<script setup lang="ts">
import OrbitSelect from '../OrbitSelect.vue'
import { computed, ref, watch } from 'vue'
import { Activity, ArrowLeft, Check, Download, Eye, EyeOff, Plus, Search, Trash2 } from 'lucide-vue-next'
import AdminDialog from './AdminDialog.vue'
import Pager from './Pager.vue'
import { errorText, matches, modelData, newModel, type Channel, type Client, type Connection, type Model } from './api'

const props = defineProps<{ channel?: Channel; request: Client }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const original = props.channel
const draft = ref({
  name: original?.name || '',
  provider: original?.provider || '',
  baseUrl: original?.baseUrl || '',
  enabled: original?.enabled ?? true,
  models: original?.models.map(modelData) || [],
})
const apiKey = ref('')
const showKey = ref(false)
const removeKey = ref(false)
const error = ref('')
const busy = ref('')
const testResult = ref<Connection>()
const discovered = ref<string[] | null>(null)
const query = ref('')
const selection = ref(new Set<string>())
const importKind = ref<Model['kind']>('chat')
const importRate = ref(1)
const page = ref(1)
const foundPage = ref(1)
const size = 12
const visibleModels = computed(() => draft.value.models.slice((page.value - 1) * size, page.value * size))
const found = computed(() => (discovered.value || []).filter(n => matches(query.value, n)))
const allSelected = computed(() => found.value.length > 0 && found.value.every(n => selection.value.has(n)))
const changedUrl = computed(() => original?.keyHint && original.baseUrl !== draft.value.baseUrl.trim().replace(/\/+$/, ''))
const title = computed(() => discovered.value ? '选择接入模型' : original ? '配置渠道' : '添加渠道')

watch([apiKey, removeKey, () => draft.value.baseUrl], () => {
  testResult.value = undefined
  error.value = ''
})
watch(query, () => { foundPage.value = 1 })

function credentials() {
  const baseUrl = draft.value.baseUrl.trim()
  if (!baseUrl) throw new Error('请填写 API 地址。')
  if (changedUrl.value && !removeKey.value && !apiKey.value.trim()) {
    throw new Error('修改 API 地址后，请重新输入密钥，或选择清除密钥。')
  }
  return { id: original?.id, baseUrl, apiKey: removeKey.value ? null : apiKey.value.trim() || undefined }
}

async function perform(action: 'test' | 'discover' | 'save') {
  if (busy.value) return
  busy.value = action
  error.value = ''
  try {
    const connection = credentials()
    if (action === 'test') {
      testResult.value = undefined
      testResult.value = await props.request<Connection>('test', connection)
    } else if (action === 'discover') {
      const result = await props.request<{ models: string[] }>('discover', connection)
      const existing = new Set(draft.value.models.map(m => m.name.trim()))
      discovered.value = [...new Set(result.models)].filter(n => !existing.has(n))
      query.value = ''
      selection.value.clear()
      foundPage.value = 1
    } else {
      const { name, provider, models, enabled } = draft.value
      if (!name.trim() || !provider.trim()) throw new Error('请填写渠道名称和供应商。')
      const seen = new Set<string>()
      const payload = models.map(modelData)
      for (const [i, model] of payload.entries()) {
        if (!model.name || seen.has(model.name) || !validRate(model.rate)) {
          page.value = Math.floor(i / size) + 1
          throw new Error('请检查第 ' + (i + 1) + ' 个模型。名称不能为空或重复，费率须为 1 至 1,000,000 的整数。')
        }
        seen.add(model.name)
      }
      await props.request('channel', { ...connection, name: name.trim(), provider: provider.trim(), models: payload, enabled })
      emit('saved')
    }
  } catch (e) {
    error.value = errorText(e)
  } finally {
    busy.value = ''
  }
}

function validRate(n: number) {
  return Number.isInteger(n) && n >= 1 && n <= 1000000
}
function toggleVisible() {
  const checked = allSelected.value
  for (const n of found.value) {
    if (checked) selection.value.delete(n)
    else selection.value.add(n)
  }
}
function addModels(models: Model[]) {
  if (models.length + draft.value.models.length > 2000) {
    error.value = '每条渠道最多可接入 2,000 个模型，请减少选择。'
    return
  }
  if (!models.every(m => validRate(m.rate))) {
    error.value = '费率须为 1 至 1,000,000 的整数。'
    return
  }
  page.value = Math.floor(draft.value.models.length / size) + 1
  draft.value.models.push(...models)
  discovered.value = null
  error.value = ''
}
function close() {
  if (discovered.value) {
    discovered.value = null
    error.value = ''
  } else emit('close')
}
</script>

<template>
  <AdminDialog :title="title" wide :busy="!!busy" :error="error" @close="close">
    <form v-if="!discovered" id="xa-channel" class="xa-stack" @submit.prevent="perform('save')">
      <fieldset class="xa-grid" :disabled="!!busy">
        <label>渠道名称<input v-model="draft.name" maxlength="80" placeholder="如 主力写作渠道" required autofocus /></label>
        <label>供应商<input v-model="draft.provider" maxlength="80" placeholder="如 OpenAI、DeepSeek" required /></label>
        <label class="xa-full">API 地址
          <input v-model="draft.baseUrl" type="url" maxlength="2048" placeholder="https://example.com/v1" required />
          <small>填写兼容 OpenAI 的接口根地址，包含版本路径。请使用 HTTPS。</small>
        </label>
        <div class="xa-full xa-stack-tight">
          <div class="xa-between">
            <label for="xa-key">API 密钥</label>
            <label v-if="original?.keyHint" class="xa-check"><input v-model="removeKey" type="checkbox" />清除原密钥</label>
          </div>
          <div class="xa-input">
            <input id="xa-key" v-model="apiKey" :type="showKey ? 'text' : 'password'" maxlength="4096" autocomplete="new-password"
              :disabled="removeKey" :placeholder="removeKey ? '将清除原密钥' : original?.keyHint ? '留空保留 ' + original.keyHint : '无需鉴权的接口可留空'" />
            <button class="xa-icon" type="button" :aria-label="showKey ? '隐藏密钥' : '显示密钥'" @click="showKey = !showKey"><EyeOff v-if="showKey" /><Eye v-else /></button>
          </div>
          <small v-if="changedUrl && !removeKey">API 地址已变更，请重新输入密钥。</small>
        </div>
        <div class="xa-between xa-full">
          <label class="xa-check"><input v-model="draft.enabled" type="checkbox" />启用渠道</label>
          <div class="xa-row">
            <span v-if="testResult" class="xa-good">{{ testResult.latency }} ms · {{ testResult.count }} 个模型</span>
            <button class="xa-btn" type="button" @click="perform('test')"><Activity />{{ busy === 'test' ? '测试中…' : '测试连接' }}</button>
          </div>
        </div>
      </fieldset>
      <div class="xa-between xa-divider">
        <h3>接入模型 · {{ draft.models.length }}</h3>
        <div class="xa-row">
          <button type="button" class="xa-btn" :disabled="!!busy" @click="addModels([newModel()])"><Plus />手动添加</button>
          <button type="button" class="xa-btn xa-accent" :disabled="!!busy" @click="perform('discover')"><Download />{{ busy === 'discover' ? '拉取中…' : '拉取模型' }}</button>
        </div>
      </div>
      <p class="xa-muted">文本按输入和输出合计每千 token 计费，每次向上取整。图片按张计费。</p>
      <fieldset v-if="draft.models.length" class="xa-stack-tight" :disabled="!!busy">
        <div class="xa-model-row xa-muted" aria-hidden="true"><span>上游模型名称</span><span>类型</span><span>费率（积分）</span><span>启用</span></div>
        <div v-for="(model, i) in visibleModels" :key="i" class="xa-model-row">
          <input v-model="model.name" aria-label="上游模型名称" maxlength="256" placeholder="模型 ID" required />
          <OrbitSelect label="模型类型" v-model="model.kind" :items="[{value:'chat',label:'文本'},{value:'image',label:'图片'}]"/>
          <input v-model.number="model.rate" type="number" aria-label="积分费率" min="1" max="1000000" required />
          <input v-model="model.enabled" type="checkbox" aria-label="启用模型" />
          <button class="xa-icon xa-danger" type="button" aria-label="移除模型" @click="draft.models.splice((page - 1) * size + i, 1)"><Trash2 /></button>
        </div>
        <Pager v-model="page" :total="draft.models.length" :size="size" />
      </fieldset>
    </form>
    <div v-else class="xa-stack">
      <div class="xa-grid">
        <label>批量设为<OrbitSelect label="批量设为" v-model="importKind" :items="[{value:'chat',label:'文本模型'},{value:'image',label:'图片模型'}]"/></label>
        <label>{{ importKind === 'chat' ? '每千 token 积分' : '每张图片积分' }}
          <input v-model.number="importRate" type="number" min="1" max="1000000" />
        </label>
      </div>
      <div class="xa-input"><Search /><input v-model="query" placeholder="搜索待接入模型" aria-label="搜索待接入模型" /></div>
      <div class="xa-between">
        <label class="xa-check"><input type="checkbox" :checked="allSelected" :disabled="!found.length" @change="toggleVisible" />全选筛选结果（{{ found.length }}）</label>
        <span class="xa-muted">已选 {{ selection.size }} 个</span>
      </div>
      <div v-if="found.length" class="xa-found">
        <label v-for="name in found.slice((foundPage - 1) * size, foundPage * size)" :key="name" class="xa-check">
          <input v-model="selection" type="checkbox" :value="name" />{{ name }}
        </label>
      </div>
      <p v-else class="xa-muted">{{ discovered.length ? '没有匹配的模型。' : '没有可新增的模型，已自动排除当前渠道内的模型。' }}</p>
      <Pager v-model="foundPage" :total="found.length" :size="size" />
    </div>
    <template #footer>
      <template v-if="discovered">
        <button class="xa-btn" @click="close"><ArrowLeft />返回</button>
        <button class="xa-btn xa-primary" :disabled="!selection.size"
          @click="addModels(Array.from(selection, name => ({ name, kind: importKind, rate: importRate, enabled: true })))"><Check />添加所选</button>
      </template>
      <template v-else>
        <button class="xa-btn" :disabled="!!busy" @click="close">取消</button>
        <button class="xa-btn xa-primary" type="submit" form="xa-channel" :disabled="!!busy">{{ busy === 'save' ? '保存中…' : '保存渠道' }}</button>
      </template>
    </template>
  </AdminDialog>
</template>
