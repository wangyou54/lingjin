import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import nodemailer from 'nodemailer'
import { ApiError, ensure } from './core.mjs'

const purposes = {
  reset: { action: '重置星轨写作登录密码', subject: '【星轨写作】重置密码验证码' },
  register: { action: '注册星轨写作账号', subject: '【星轨写作】注册邮箱验证码' },
  login: { action: '完成新地点登录验证', subject: '【星轨写作】异地登录验证码' },
  bind: { action: '绑定星轨写作账号邮箱', subject: '【星轨写作】绑定邮箱验证码' }
}

// QQ Mail personal accounts use implicit TLS on 465 and require TLS 1.2+.
// Keep the preset here so both the launcher and XIAOS_MAIL_MODE=qq use the same settings.
export const QQ_SMTP = Object.freeze({
  host: 'smtp.qq.com',
  port: 465,
  secure: true,
  tlsMinVersion: 'TLSv1.2'
})
const QQ_MODES = new Set(['qq', 'qqmail', 'qq-mail'])
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isQqMailHost(host) {
  return /(^|\.)qq\.com$/i.test(String(host ?? '').trim())
}

// Extracts the bare address from `Name <addr@example.com>` for comparisons.
function mailAddress(value) {
  const raw = String(value ?? '').trim()
  const bracketed = raw.match(/<([^<>]+)>\s*$/)?.[1]
  return (bracketed || raw).trim().toLowerCase()
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[ch])

// Builds the verification email for a short-lived numeric code. `ip` is only
// rendered for new-location login alerts so the recipient can judge the attempt.
export function verificationMail({ to, purpose, code, ip = '', expiresIn = 300 }) {
  const item = purposes[purpose]
  ensure(item, '未知的邮件用途')
  const minutes = Math.max(1, Math.round(expiresIn / 60))
  const where = purpose === 'login' && ip ? `\n本次登录来源 IP：${ip}。如非本人操作，请立即修改密码并联系管理员。\n` : ''
  const text = [
    '您好：',
    '',
    `您正在${item.action}，邮箱验证码为：${code}`,
    where,
    `验证码 ${minutes} 分钟内有效，仅可使用一次。请勿将验证码转发或告知他人。`,
    '如果这不是您的操作，请忽略此邮件。',
    '',
    '星轨写作'
  ].join('\n').replace(/\n{3,}/g, '\n\n')
  const warning = purpose === 'login' && ip
    ? `<p style="color:#9a3412">本次登录来源 IP：${escapeHtml(ip)}。如非本人操作，请立即修改密码并联系管理员。</p>`
    : ''
  const html = `<!doctype html><html lang="zh-CN"><body style="margin:0;padding:24px;background:#f4f5fb;font-family:'Segoe UI','Microsoft YaHei',sans-serif;color:#1f2340">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:14px;padding:32px;border:1px solid #e3e6f2">
<h2 style="margin:0 0 20px;font-size:19px;letter-spacing:2px;color:#2c3266">星轨写作</h2>
<p style="margin:0 0 12px">您好：</p>
<p style="margin:0 0 12px">您正在${escapeHtml(item.action)}，邮箱验证码为：</p>
<p style="margin:18px 0;font-size:30px;line-height:1.2;font-weight:700;letter-spacing:8px;color:#3947b8">${escapeHtml(code)}</p>
${warning}
<p style="margin:0 0 12px">验证码 ${minutes} 分钟内有效，仅可使用一次。请勿将验证码转发或告知他人。</p>
<p style="margin:0;color:#6b7190;font-size:13px">如果这不是您的操作，请忽略此邮件。</p>
</div></body></html>`
  return { to, subject: item.subject, text, html }
}

// Resolves the SMTP credentials from explicit options or environment variables.
// `XIAOS_MAIL_MODE=qq` (or a QQ SMTP host such as smtp.qq.com / smtp.exmail.qq.com)
// switches on the QQ preset: smtp.qq.com:465, implicit TLS and a TLS 1.2 minimum.
export function smtpSettings({ host, port, secure, user, pass, from, env = process.env, qq = false } = {}) {
  const mode = String(env.XIAOS_MAIL_MODE ?? '').trim().toLowerCase()
  const qqEnvOnly = !String(env.SMTP_HOST ?? '').trim() &&
    !!(String(env.QQ_EMAIL ?? '').trim() || String(env.QQ_AUTH_CODE ?? '').trim())
  const qqPreset = qq || QQ_MODES.has(mode) || qqEnvOnly
  const rawHost = String(host ?? env.SMTP_HOST ?? (qqPreset ? QQ_SMTP.host : '')).trim()
  const qqHost = isQqMailHost(rawHost) || (qqPreset && !rawHost)
  const envPort = env.SMTP_PORT
  const resolvedPort = Number(port ?? envPort ?? QQ_SMTP.port)
  const resolved = {
    host: rawHost || (qqHost ? QQ_SMTP.host : ''),
    port: qqHost ? QQ_SMTP.port : resolvedPort,
    secure: qqHost
      ? QQ_SMTP.secure
      : secure ?? (env.SMTP_SECURE === undefined
        ? resolvedPort === 465
        : /^(1|true|yes|on)$/i.test(String(env.SMTP_SECURE).trim())),
    user: String(user ?? env.SMTP_USER ?? env.QQ_EMAIL ?? '').trim(),
    pass: String(pass ?? env.SMTP_PASS ?? env.QQ_AUTH_CODE ?? env.QQ_SMTP_AUTH_CODE ?? ''),
    from: String(from ?? env.MAIL_FROM ?? '').trim()
  }
  if (resolved.host && !qqHost) {
    ensure(Number.isInteger(resolved.port) && resolved.port > 0 && resolved.port <= 65535, 'SMTP 配置无效：SMTP_PORT 应为 1 至 65535 的整数')
  }
  if (qqHost) {
    ensure(resolved.user, 'QQ 邮箱配置不完整：缺少 QQ_EMAIL（或 SMTP_USER，即 QQ 邮箱账号）')
    ensure(EMAIL_PATTERN.test(resolved.user), 'QQ 邮箱配置无效：QQ 邮箱账号应为完整邮箱地址，如 123456789@qq.com')
    ensure(resolved.pass, 'QQ 邮箱配置不完整：缺少 QQ_AUTH_CODE（或 SMTP_PASS，即 QQ 邮箱 SMTP 授权码）')
    if (resolved.from) {
      const address = mailAddress(resolved.from)
      ensure(EMAIL_PATTERN.test(address), 'QQ 邮箱配置无效：MAIL_FROM 应为邮箱地址或「显示名 <邮箱地址>」')
      // Personal QQ Mail rejects a sender that differs from the authenticated account.
      if (resolved.host.toLowerCase() === QQ_SMTP.host) {
        ensure(address === resolved.user.toLowerCase(), 'QQ 邮箱配置无效：发件邮箱须与 QQ 邮箱账号一致')
      }
    }
  } else {
    ensure(resolved.host, 'SMTP 配置不完整：缺少 SMTP_HOST')
    ensure(!resolved.user || resolved.pass, 'SMTP 配置不完整：设置 SMTP_USER 时必须同时设置 SMTP_PASS')
    ensure(resolved.from || resolved.user, 'SMTP 配置不完整：缺少 MAIL_FROM 或 SMTP_USER')
  }
  return { ...resolved, from: resolved.from || resolved.user, qq: qqHost }
}

// Builds nodemailer transport options. All transports require TLS 1.2+, matching
// the `mail.smtp.ssl.protocols=TLSv1.2` guidance from the QQ Mail integration guide.
export function smtpTransportOptions(smtp) {
  const qqHost = isQqMailHost(smtp.host)
  return {
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 25_000,
    tls: { minVersion: qqHost ? QQ_SMTP.tlsMinVersion : 'TLSv1.2', ...(qqHost ? { servername: smtp.host } : {}) }
  }
}

// Modes:
// - smtp: real delivery through SMTP (required in production unless explicitly overridden)
// - file: development outbox under <dataDir>/mail-outbox (default outside production when SMTP_HOST is unset)
// - console: development output only
// - capture: in-memory messages for tests and smoke scripts
export function createMailer({
  mode = process.env.XIAOS_MAIL_MODE,
  dataDir = process.cwd(),
  env = process.env,
  host, port, secure, user, pass, from,
  transportFactory = options => nodemailer.createTransport(options)
} = {}) {
  let selected = String(mode ?? '').trim().toLowerCase()
  if (QQ_MODES.has(selected)) selected = 'qq'
  if (!selected) {
    const configured = String(host ?? env.SMTP_HOST ?? '').trim() || String(env.QQ_EMAIL ?? '').trim()
    selected = configured ? 'smtp' : env.NODE_ENV === 'production' ? '' : 'file'
  }
  ensure(['smtp', 'qq', 'file', 'console', 'capture'].includes(selected),
    '未配置邮件服务：请设置 XIAOS_MAIL_MODE=qq 以及 QQ_EMAIL（QQ 邮箱账号）、QQ_AUTH_CODE（SMTP 授权码）；或设置 XIAOS_MAIL_MODE=smtp 以及 SMTP_HOST、SMTP_PORT、SMTP_USER、SMTP_PASS、MAIL_FROM；本地调试可设置 XIAOS_MAIL_MODE=file')

  if (selected === 'capture') {
    const messages = []
    return {
      mode: 'capture',
      messages,
      async verify() {},
      async send(mail) {
        messages.push({ ...mail, at: new Date().toISOString() })
        return { captured: messages.length }
      }
    }
  }

  if (selected === 'file') {
    const outbox = join(dataDir, 'mail-outbox')
    return {
      mode: 'file',
      outbox,
      async verify() {},
      async send(mail) {
        await mkdir(outbox, { recursive: true, mode: 0o700 })
        const file = join(outbox, `${Date.now()}-${randomBytes(4).toString('hex')}.json`)
        await writeFile(file, JSON.stringify({ ...mail, createdAt: new Date().toISOString() }, null, 2), { mode: 0o600 })
        console.log(`[开发邮件] 已向 ${mail.to} 发送「${mail.subject}」，内容保存至 ${file}`)
      }
    }
  }

  if (selected === 'console') {
    return {
      mode: 'console',
      async verify() {},
      async send(mail) {
        console.log(`\n[开发邮件] 收件人：${mail.to}\n主题：${mail.subject}\n${mail.text}\n`)
      }
    }
  }

  const smtp = smtpSettings({ host, port, secure, user, pass, from, env, qq: selected === 'qq' })
  const transport = transportFactory(smtpTransportOptions(smtp))
  const hint = smtp.qq
    ? '；请确认 QQ 邮箱已开启 POP3/SMTP 服务，并使用 QQ 邮箱「授权码」而不是 QQ 密码登录'
    : ''
  return {
    mode: smtp.qq ? 'qq' : 'smtp',
    // Safe connection metadata for the admin status panel (never includes pass).
    host: smtp.host, port: smtp.port, secure: smtp.secure, user: smtp.user, from: smtp.from,
    async verify() {
      try {
        await transport.verify()
      } catch (error) {
        throw new Error(`SMTP 邮件服务连接失败（${smtp.host}:${smtp.port}）：${error.code || error.message}${hint}`)
      }
    },
    async send(mail) {
      try {
        await transport.sendMail({ from: smtp.from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html })
      } catch (error) {
        throw new Error(`邮件发送失败（${smtp.host}:${smtp.port}）：${error.code || error.message}${hint}`)
      }
    }
  }
}

// ---- Administrator-managed QQ Mail configuration --------------------------
// The admin panel stores one QQ Mail sender: account, SMTP authorization code
// and optional From header. It takes precedence over the launcher/env setup
// whenever a row exists; disabling it hides mail delivery until re-enabled
// instead of silently falling back to the launch-time environment.

const QQ_ACCOUNT = /^[A-Za-z0-9._%+-]+@(?:qq|foxmail|vip\.qq)\.com$/i

export function adminMailConfig(input, existing = null) {
  ensure(input && typeof input === 'object' && !Array.isArray(input), '请求内容无效')
  ensure(typeof input.enabled === 'boolean', '请选择是否启用邮箱发信')
  if (!input.enabled) {
    ensure(existing, '尚未保存邮箱发信配置')
    return { enabled: false, user: existing.user, from: existing.from, pass: existing.pass }
  }
  const user = String(input.user ?? '').trim().toLowerCase()
  ensure(QQ_ACCOUNT.test(user) && user.length <= 254,
    '请填写 QQ 邮箱账号（@qq.com、@foxmail.com 或 @vip.qq.com）')
  let pass = typeof input.pass === 'string' ? input.pass.trim() : ''
  ensure(pass.length <= 512 && /^[\x21-\x7e]*$/.test(pass), 'QQ 邮箱授权码格式无效')
  if (!pass) {
    ensure(existing?.pass && existing.user.toLowerCase() === user, '请填写 QQ 邮箱授权码')
    pass = existing.pass
  }
  let from = String(input.from ?? '').trim()
  ensure(from.length <= 254 && !/[\r\n]/.test(from), '发件人格式无效')
  from = from || user
  const address = mailAddress(from)
  ensure(EMAIL_PATTERN.test(address), '发件人须为邮箱地址或「显示名 <邮箱地址>」')
  ensure(address.toLowerCase() === user, '发件邮箱地址须与 QQ 邮箱账号一致')
  // Reuse the QQ preset validation (TLS minimum, same-account sender, etc.).
  smtpSettings({ host: QQ_SMTP.host, port: QQ_SMTP.port, secure: true, user, pass, from, env: {}, qq: true })
  return { enabled: true, user, from, pass }
}

function testMail({ to, at = new Date() }) {
  const when = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}:${String(at.getSeconds()).padStart(2, '0')}`
  const text = [
    '您好：',
    '',
    '这是一封来自星轨写作管理后台的测试邮件，说明当前邮箱发信配置可以正常发送邮件。',
    `发送时间：${when}`,
    '验证码邮件将使用同一个发件邮箱发送，有效期为 5 分钟。',
    '',
    '星轨写作'
  ].join('\n')
  const html = `<!doctype html><html lang="zh-CN"><body style="margin:0;padding:24px;background:#f4f5fb;font-family:'Segoe UI','Microsoft YaHei',sans-serif;color:#1f2340">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:14px;padding:32px;border:1px solid #e3e6f2">
<h2 style="margin:0 0 20px;font-size:19px;letter-spacing:2px;color:#2c3266">星轨写作</h2>
<p style="margin:0 0 12px">您好：</p>
<p style="margin:0 0 12px">这是一封来自星轨写作管理后台的测试邮件，说明当前邮箱发信配置可以正常发送邮件。</p>
<p style="margin:0 0 12px;color:#6b7190;font-size:13px">发送时间：${escapeHtml(when)}</p>
<p style="margin:0;color:#6b7190;font-size:13px">验证码邮件将使用同一个发件邮箱发送，有效期为 5 分钟。</p>
</div></body></html>`
  return { to, subject: '【星轨写作】邮箱发信测试', text, html }
}

function hasEnvMailConfig(env = {}) {
  return ['XIAOS_MAIL_MODE', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS',
    'QQ_EMAIL', 'QQ_AUTH_CODE', 'QQ_SMTP_AUTH_CODE', 'MAIL_FROM'].some(name => String(env?.[name] ?? '').trim())
}

export function createMailRouter({
  store, dataDir = process.cwd(), env = process.env, transportFactory, baseMailer
} = {}) {
  ensure(store && typeof store.mailSettings === 'function', '邮件路由缺少账户存储')
  const cache = { env: undefined, envError: undefined, envTried: false, admin: undefined, adminKey: '' }

  function envMailer() {
    if (baseMailer) return baseMailer
    if (cache.envTried) return cache.env
    cache.envTried = true
    try {
      cache.env = createMailer({ dataDir, env, transportFactory })
    } catch (error) {
      cache.env = undefined
      cache.envError = error
    }
    return cache.env
  }

  function adminMailer(row) {
    const key = JSON.stringify([row.user, row.from, row.pass])
    if (!cache.admin || cache.adminKey !== key) {
      cache.admin = createMailer({
        mode: 'qq', dataDir, env: {}, transportFactory,
        user: row.user, pass: row.pass, from: row.from
      })
      cache.adminKey = key
    }
    return cache.admin
  }

  function resolve() {
    const row = store.mailSettings()
    if (row) {
      if (!row.enabled) {
        return { source: 'none', mode: 'off', error: new ApiError(503, '邮箱发信已在管理后台停用，请联系管理员') }
      }
      try {
        return { source: 'admin', mode: 'qq', mailer: adminMailer(row), row }
      } catch (error) {
        return { source: 'none', mode: 'none', error: new ApiError(503, error?.message || 'QQ 邮箱配置无效') }
      }
    }
    if (baseMailer) return { source: 'env', mode: baseMailer.mode || 'custom', mailer: baseMailer }
    const mail = envMailer()
    if (mail) return { source: 'env', mode: mail.mode, mailer: mail }
    const error = cache.envError
    if (error instanceof ApiError) return { source: 'none', mode: 'none', error }
    return { source: 'none', mode: 'none', error: new ApiError(503, error?.message || '邮件服务尚未配置，请联系管理员') }
  }

  function describe() {
    const row = store.mailSettings()
    const envConfigured = !!envMailer()
    const effective = { source: 'none', mode: 'none', host: '', port: null, secure: false, user: '', from: '' }
    if (row) {
      if (row.enabled) Object.assign(effective, {
        source: 'admin', mode: 'qq', host: QQ_SMTP.host, port: QQ_SMTP.port, secure: true, user: row.user, from: row.from
      })
      else effective.mode = 'off'
    } else if (envConfigured) {
      const mail = envMailer()
      Object.assign(effective, {
        source: 'env', mode: mail.mode || 'custom',
        host: String(mail.host ?? ''), port: Number.isInteger(mail.port) ? mail.port : null,
        secure: !!mail.secure, user: String(mail.user ?? ''), from: String(mail.from ?? '')
      })
    }
    return {
      configured: !!row,
      enabled: !!row?.enabled,
      user: row?.user ?? '',
      from: row?.from ?? '',
      hasPass: !!row?.pass,
      updatedAt: row?.updatedAt ?? null,
      envConfigured,
      effective,
      preset: { host: QQ_SMTP.host, port: QQ_SMTP.port, secure: QQ_SMTP.secure }
    }
  }

  return {
    mode: 'router',
    describe,

    save(input) {
      const existing = store.mailSettings()
      store.saveMailSettings(adminMailConfig(input, existing))
      return describe()
    },

    remove() {
      ensure(store.deleteMailSettings(), '尚未保存邮箱发信配置', 404)
      return describe()
    },

    async verify() {
      const row = store.mailSettings()
      if (row) {
        if (!row.enabled) return
        // A broken admin mailbox must not prevent the server from starting:
        // otherwise the administrator could never reach the page to fix it.
        try {
          await adminMailer(row).verify?.()
        } catch (error) {
          console.warn('管理后台邮箱发信校验失败：' + (error?.message || error?.code || '未知错误'))
        }
        return
      }
      const mail = envMailer()
      if (mail) {
        await mail.verify?.()
        return
      }
      if (hasEnvMailConfig(env)) throw cache.envError
      console.warn('邮件服务尚未配置：请在管理后台「邮箱发信」中配置 QQ 邮箱，或设置 XIAOS_MAIL_MODE 等环境变量。')
    },

    async send(mail) {
      const chosen = resolve()
      if (!chosen.mailer) {
        throw chosen.error instanceof ApiError ? chosen.error : new ApiError(503, chosen.error?.message || '邮件服务尚未配置，请联系管理员')
      }
      await chosen.mailer.send(mail)
    },

    async sendTest(input = {}) {
      const chosen = resolve()
      if (!chosen.mailer) {
        throw chosen.error instanceof ApiError ? chosen.error : new ApiError(503, chosen.error?.message || '邮件服务尚未配置，请联系管理员')
      }
      const row = store.mailSettings()
      const typed = typeof input?.to === 'string' ? input.to.trim() : ''
      const fallback = row?.user || chosen.mailer.user || mailAddress(chosen.mailer.from || '')
      const to = typed || fallback
      ensure(to.length <= 254 && EMAIL_PATTERN.test(to) && !/[\r\n]/.test(to),
        typed || to ? '请填写有效的测试收件邮箱' : '请填写测试收件邮箱')
      try {
        await chosen.mailer.send(testMail({ to, at: new Date() }))
      } catch (error) {
        if (error instanceof ApiError) throw error
        throw new ApiError(502, error?.message || '测试邮件发送失败，请检查邮箱配置')
      }
      return { ok: true, to }
    }
  }
}
