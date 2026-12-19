import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function ensure(condition, message, status = 400) {
  if (!condition) throw new ApiError(status, message)
}

export function string(value, field, max, min = 1) {
  ensure(typeof value === 'string', `请填写${field}`)
  const trimmed = value.trim()
  ensure(trimmed.length >= min && trimmed.length <= max, `${field}长度须在 ${min} 至 ${max} 之间`)
  return trimmed
}

export function integer(value, field, min, max) {
  ensure(Number.isSafeInteger(value) && value >= min && value <= max, `${field}须为 ${min} 至 ${max} 之间的整数`)
  return value
}

export function checkedUrl(raw, isShop = false) {
  const value = string(raw, isShop ? '商店网址' : '接口地址', 2048, isShop ? 0 : 1)
  if (!value) return ''
  const parsed = URL.parse(value)
  ensure(parsed && !parsed.username && !parsed.password, '请输入不含账户密码的完整网址')
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
  ensure(parsed.protocol === 'https:' || (!isShop && loopback && parsed.protocol === 'http:'), '请填写 HTTPS 网址')
  if (isShop) return parsed.href
  ensure(!/[?#]/.test(value), '接口地址中不能带有查询参数或锚点')
  return parsed.href.replace(/\/+$/, '')
}

// Create once. A second local process must never replace the first process's key.
export function localSecret(dataDir, filename) {
  const file = join(dataDir, filename)
  try {
    writeFileSync(file, randomBytes(32).toString('base64url') + '\n', { mode: 0o600, flag: 'wx' })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const secret = readFileSync(file, 'utf8').trim()
  if (!secret) throw new Error(`${filename} 为空`)
  return secret
}
