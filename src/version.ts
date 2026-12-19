// 语义化版本读取与比较：写作端用当前应用版本对比服务端发布的最新版本。
export const FALLBACK_VERSION = '0.0.0'

/**
 * 读取 Vite 编译期注入的 __APP_VERSION__。
 * 在编译常量缺失（例如测试环境）或为空的场景回退到 0.0.0，绝不抛错。
 */
export function appVersion(): string {
  try {
    if (typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim()) return __APP_VERSION__.trim()
  } catch {
    // 编译常量未注入时使用回退版本。
  }
  return FALLBACK_VERSION
}

type ParsedVersion = { core: [number, number, number]; pre: (number | string)[] }

/** 解析 MAJOR.MINOR.PATCH[-prerelease][+build]，允许可选的 v 前缀；无法解析返回 null。 */
export function parseVersion(value: string): ParsedVersion | null {
  if (typeof value !== 'string') return null
  const match = /^[vV]?\s*(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*))?(?:\+[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.exec(value.trim())
  if (!match) return null
  const core: [number, number, number] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (!core.every(Number.isSafeInteger)) return null
  const pre = match[4] ? match[4].split('.').map(part => (/^\d+$/.test(part) ? Number(part) : part)) : []
  return { core, pre }
}

function comparePrerelease(a: ParsedVersion, b: ParsedVersion): number {
  // 正式版高于同号预发布版。
  if (!a.pre.length && !b.pre.length) return 0
  if (!a.pre.length) return 1
  if (!b.pre.length) return -1
  const length = Math.max(a.pre.length, b.pre.length)
  for (let i = 0; i < length; i++) {
    const x = a.pre[i]
    const y = b.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const xNumber = typeof x === 'number'
    const yNumber = typeof y === 'number'
    if (xNumber && yNumber) return x < y ? -1 : 1
    // 数字标识符优先级低于字母数字标识符。
    if (xNumber) return -1
    if (yNumber) return 1
    return String(x) < String(y) ? -1 : 1
  }
  return 0
}

/**
 * 比较两个版本号：a > b 返回 1，a < b 返回 -1，相等返回 0。
 * 支持 MAJOR.MINOR.PATCH、可选 v 前缀、-prerelease 后缀与 +build 元数据；构建元数据不参与比较。
 * 无法解析的版本视为低于可解析版本；两者都无法解析时视为相等。
 */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (!x || !y) return !x && !y ? 0 : x ? 1 : -1
  for (let i = 0; i < 3; i++) {
    if (x.core[i] !== y.core[i]) return x.core[i] < y.core[i] ? -1 : 1
  }
  return comparePrerelease(x, y)
}

/** 格式化为带 v 前缀的展示文本（不会出现 vv）。 */
export function displayVersion(value: string): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return '未知版本'
  return 'v' + text.replace(/^[vV]\s*/, '')
}
