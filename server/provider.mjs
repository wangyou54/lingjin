import { ApiError, ensure, string } from './core.mjs'

const MiB = 1024 ** 2

// Keep upstream errors private. Some vendors include request headers in error bodies.
async function request({ apiKey, baseUrl }, path, body) {
  const headers = { Accept: 'application/json' }
  if (apiKey) headers.Authorization = 'Bearer ' + apiKey
  if (body) headers['Content-Type'] = 'application/json'
  const signal = AbortSignal.timeout(!body ? 15_000 : path === '/images/generations' ? 240_000 : 180_000)
  try {
    const response = await fetch(baseUrl + path, {
      method: body ? 'POST' : 'GET',
      headers,
      signal,
      redirect: 'error',
      body: body && JSON.stringify(body)
    })
    if (!response.ok) {
      await response.body?.cancel()
      const suggestions = {
        400: '请检查模型类型、上下文长度和请求格式',
        401: '请检查 API 密钥',
        403: '请检查权限',
        404: '请检查接口路径和模型名称',
        429: '请检查额度或稍后重试'
      }
      throw new ApiError(502, `供应商返回 HTTP ${response.status}，${suggestions[response.status] ?? '请稍后重试'}`)
    }
    const maxBytes = path === '/images/generations' ? 20 * MiB : 6 * MiB
    const chunks = []
    let size = 0
    for await (const part of response.body ?? []) {
      size += part.length
      ensure(size <= maxBytes, '供应商响应超过大小限制', 502)
      chunks.push(part)
    }
    const result = JSON.parse(Buffer.concat(chunks).toString())
    ensure(result && !result.error, '供应商拒绝了请求，请检查密钥、模型和额度', 502)
    return result
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (signal.aborted) throw new ApiError(504, '模型服务响应超时，请稍后再试')
    if (error instanceof SyntaxError) throw new ApiError(502, '供应商未返回 JSON，请检查接口地址')
    throw new ApiError(502, '无法连接模型服务，请检查接口地址、网络或证书')
  }
}

export async function discover(store, input, testOnly) {
  const credentials = store.credentials(input)
  const start = performance.now()
  const response = await request(credentials, '/models')
  ensure(Array.isArray(response.data), '响应不含兼容的模型列表，请检查接口地址', 502)
  const models = new Set()
  for (const model of response.data) {
    const id = typeof model?.id === 'string' && model.id.trim()
    if (id && id.length <= 256) models.add(id)
  }
  if (testOnly) return { latency: Math.round(performance.now() - start), count: models.size }
  return { models: Array.from(models) }
}

// Fallback only for compatible services that omit usage. Latin text is estimated at 4 chars/token.
function estimateTokens(value) {
  let quarters = 0
  for (const character of value) quarters += character.codePointAt(0) <= 127 ? 1 : 4
  return Math.ceil(quarters / 4)
}

export async function chat(store, input) {
  ensure(Array.isArray(input.messages) && input.messages.length > 0 && input.messages.length <= 256,
    '一次对话需要 1 至 256 条消息')
  const messages = input.messages.map(message => {
    ensure(['system', 'user', 'assistant'].includes(message?.role), '对话角色无效')
    string(message.content, '消息内容', 500_000)
    return { role: message.role, content: message.content }
  })
  const credentials = store.resolveModel(input.modelId, 'chat')
  const { model } = credentials
  const result = await request(credentials, '/chat/completions', {
    model: model.name, messages, stream: false
  })
  const text = result.choices?.[0]?.message?.content
  ensure(typeof text === 'string' && text.trim(), '模型未返回正文，未扣除积分', 502)
  let tokens = result.usage?.total_tokens
  if (tokens == null && Number.isInteger(result.usage?.prompt_tokens) && Number.isInteger(result.usage?.completion_tokens)) {
    tokens = result.usage.prompt_tokens + result.usage.completion_tokens
  }
  const estimated = tokens == null
  if (estimated) tokens = messages.reduce((sum, msg) => sum + estimateTokens(msg.content), estimateTokens(text))
  ensure(Number.isSafeInteger(tokens) && tokens > 0 && Number.isSafeInteger(tokens * model.rate),
    '供应商返回的用量异常，未扣除积分', 502)
  const cost = Math.ceil(tokens * model.rate / 1000)
  const points = store.charge(cost, `${model.name} · ${estimated ? '估算 ' : ''}${tokens} tokens`)
  return { text, points, cost, tokens, estimated, modelId: model.id }
}

export async function image(store, input) {
  const prompt = string(input.prompt, '绘图提示词', 32_000)
  const credentials = store.resolveModel(input.modelId, 'image')
  const { model } = credentials
  const result = await request(credentials, '/images/generations', {
    model: model.name, prompt, n: 1, size: '1024x1024'
  })
  const item = result.data?.[0]
  let url
  if (typeof item?.b64_json === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(item.b64_json)) {
    const prefix = item.b64_json.slice(0, 16)
    const type = prefix.startsWith('/9j/') ? 'jpeg' : prefix.startsWith('UklGR') ? 'webp' : 'png'
    url = `data:image/${type};base64,${item.b64_json}`
  } else if (typeof item?.url === 'string' && item.url.length <= 32_768) {
    const parsed = URL.parse(item.url)
    if (parsed && !parsed.username && !parsed.password && parsed.protocol === 'https:') url = parsed.href
  }
  ensure(url, '供应商未返回有效的图片数据或 HTTPS 地址，未扣除积分', 502)
  const points = store.charge(model.rate, `${model.name} · 生图 1 张`)
  return { url, points, cost: model.rate, modelId: model.id }
}
