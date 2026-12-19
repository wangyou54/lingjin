# 星轨写作服务手册

## 运行方式

Node.js 24 提供 API 和构建后的 dist 目录。默认要求账号登录。首次运行生成管理密码文件 admin-password.txt 和渠道加密密钥 channels.key。也可以使用 ADMIN_PASSWORD 环境变量指定强随机管理密码。凭据文件只允许服务账户读取，禁止对外分发。

- `XIAOS_DATA_DIR` 指定数据库和密钥存放目录。线上位于 `/opt/xinggui/data`。
- `PORT` 默认为 8787。服务绑定 127.0.0.1，由同一容器内的 HTTPS 反向代理提供访问。代理应保留 Host，覆盖 X-Real-IP，并限制请求大小、频率和访问范围。临时 Cloudflare 隧道使用 CF-Connecting-IP。
- `XINGGUI_ORIGIN` 为完整的 HTTPS 来源，仅含协议、主机和可选端口。设置后强制校验 Host 和 Origin 并启用 Secure Cookie。
- `NODE_ENV=production` 启用每日 SQLite 快照，保留最近七份。可手动运行 `XIAOS_DATA_DIR=/opt/xinggui/data ./node server/backup.mjs`。备份文件位于数据目录下的 snapshots，写入时执行 quick_check。请将快照和密钥分别加密保存到独立存储。恢复时先停止服务并备份现有数据，在新目录放入快照并命名为 xiaos.sqlite，配套恢复 channels.key 和管理员凭据后再切换目录。

## 邮件验证

注册、异地登录和老账号绑定邮箱均使用 6 位邮箱验证码，5 分钟内有效、仅可使用一次，发送间隔 60 秒，连续输错 5 次即作废。线上必须配置 SMTP，未配置时生产模式会拒绝启动，不会静默跳过发信或向用户暴露验证码。

- `XIAOS_MAIL_MODE` 可选 `qq`、`smtp`、`file`、`console`、`capture`。未设置时：配置了 `SMTP_HOST` 或 `QQ_EMAIL` 则使用 `smtp`；生产环境未配置则报错；开发/本地环境默认 `file`，邮件写入 `<XIAOS_DATA_DIR>/mail-outbox/*.json`，供本地联调读取验证码。`capture` 仅用于测试，不落盘。
- QQ 邮箱推荐走 `XIAOS_MAIL_MODE=qq`：固定使用 `smtp.qq.com:465`、SSL 隐式加密、最低 TLS 1.2。填写 `QQ_EMAIL`（QQ 邮箱账号，发件人也使用该账号）与 `QQ_AUTH_CODE`（QQ 邮箱设置中开启 POP3/SMTP 服务后生成的 16 位授权码，**不是 QQ 密码**）。账号或授权码缺失、邮箱地址无效、发件人与 QQ 账号不一致都会在启动校验时报错。也支持 `SMTP_USER` / `SMTP_PASS` 作为账号 / 授权码别名；主机为 `qq.com` 域时同样自动套用 QQ 预设。`QQ_EMAIL` / `QQ_AUTH_CODE` 仅用于 QQ 预设，使用其他邮件服务时请改用下面的通用 SMTP 变量。
- 通用 SMTP 变量：`SMTP_HOST`、`SMTP_PORT`（默认 465）、`SMTP_SECURE`（默认端口 465 为 TLS，其他端口为 STARTTLS）、`SMTP_USER`、`SMTP_PASS`、`MAIL_FROM`（未设置时使用 `SMTP_USER`，可写「显示名 <邮箱地址>」）。配置了 `SMTP_USER` 时必须同时设置 `SMTP_PASS`。启动时会校验 SMTP 连接，失败则退出并输出错误码。
- 发信失败时接口返回 503，刚生成的验证码立即作废且不占用冷却时间，可稍后重试；QQ 邮箱发信失败的错误信息会提示检查 POP3/SMTP 服务、授权码与 TLS 1.2。验证邮件只包含本次用途、验证码、有效期；异地登录邮件额外带来源 IP 和「如非本人操作」提醒。生产 SMTP 模式不输出验证码或 SMTP 密码；仅 `file`、`console`、`capture` 等本地调试/测试模式会把验证码写入发件箱或输出，禁止在生产环境启用。
- 登录规则：新注册账号只能使用邮箱 + 密码登录。登录 IP 与最近一次通过验证的登录 IP 不同（或首次可信 IP 缺失）时，不下发会话 Cookie，而是向注册邮箱发送验证码，验证成功后更新可信登录 IP。验证码错误或过期不会更新可信 IP。老账号在绑定邮箱前可继续用用户名登录，绑定后只能使用邮箱登录，并同样适用异地验证。
- 管理后台「邮箱发信」可直接配置 QQ 邮箱发信：填写 QQ 邮箱账号、16 位 SMTP 授权码与可选发件人（须与账号一致），授权码用 `channels.key` 加密后存入数据库，任何查询接口都不回传明文。后台保存的配置优先于环境变量：保存后即按后台配置发信；关闭开关会停用发信（验证码接口返回 503，不会静默退回环境变量）；移除后台配置后才回退到环境变量或本地发件箱。保存时留空授权码表示沿用已保存的授权码。测试邮件默认发往当前配置的 QQ 邮箱，也可指定收件地址，每分钟最多 10 次。管理后台邮箱配置损坏不会阻止服务启动，管理员可登录后台修正。

## 用户管理、公告与更新推送

以下接口均需管理端 Bearer 令牌（`POST /api/admin/login` 换取，1 小时有效）；除特别说明外请求和响应均为 JSON，变更操作会写入管理日志。管理后台入口为 `/#/admin`。

- **邮箱发信**：`GET /api/admin/mail` 返回是否已保存后台配置、实际生效来源（`admin` / `env` / `none`）、QQ 预设主机与端口及当前启用状态，不含授权码；`PUT /api/admin/mail` 保存并启用/停用 `{enabled, user, pass, from}`；`DELETE /api/admin/mail` 移除后台配置并回退到环境变量；`POST /api/admin/mail/test` 发送测试邮件 `{to?}`。后台配置保存的是 QQ 邮箱专用预设（`smtp.qq.com:465`、SSL、最低 TLS 1.2）。
- **应用用户管理**：`GET /api/admin/users` 列出账号；`POST /api/admin/users/create` 新建账号 `{username, password, name?, email?, points?, memberDays?}`（用户名 3–32 字、密码 8–128 位；填写邮箱即视为已验证，可直接用邮箱登录；`points` 0–1000000，赠送积分写入流水；`memberDays` 0–3650）；`POST /api/admin/users/manage` 以 `{userId, action, reason?, ...}` 管理既有账号：
  - `points`：`delta` 为 -1000000 至 1000000 的非零整数，`reason` 必填，积分不允许扣成负数；
  - `password`：`password`（8–128 位）重置密码并撤销该账号全部会话、登录验证与未使用验证码；
  - `email`：修改或绑定邮箱（`email` 为空字符串则清除邮箱）；改邮箱会撤销该账号会话，新邮箱即视为已验证，冲突返回 409；
  - `disable` / `enable` / `logout` / `membership`（`days`）：停用、启用、强制退出其他设备、调整会员天数，沿用原有规则并需要原因；
  - `delete`：删除 `userId` 对应账号及该账号的会话、文风、书架、积分流水与日志（`reason` 必填）。用户编号从 2 起，编号 1 为默认作者账号，不可管理或删除；已发出的兑换码不因删除用户而作废。
- **公告系统**：`GET /api/announcements` 免登录返回已启用公告，按置顶优先、新公告在前排序，字段为 `id,title,body,type,pinned,createdAt,updatedAt`；`GET /api/admin/announcements` 返回全部公告（含停用草稿，含 `enabled`）。`POST /api/admin/announcements/save` 新建或更新（带 `id` 为更新，否则新建）：`title` 1–80 字、`body` 1–4000 字、`type` 为 `info` / `important` / `maintenance`、`pinned` 与 `enabled` 为布尔值（默认 `false` / `true`），最多保存 200 条。`DELETE /api/admin/announcements/:id` 删除公告。
- **软件更新推送**：`GET /api/update` 免登录返回 `{currentVersion, latest}`，`currentVersion` 取自 `package.json` 的版本号，`latest` 为版本号最大的**已发布**记录（`{id,version,notes,url,force,publishedAt}`），没有已发布记录时为 `null`。`GET /api/admin/updates` 返回 `{currentVersion, updates}`（全部记录，按版本号从新到旧）。`POST /api/admin/updates/save` 新建或更新（带 `id` 为更新）：`version` 为 `主.次.修订` 或带预发布后缀的语义化版本（如 `0.2.0`、`0.2.0-rc.1`，不接受前缀 `v` 或前导零）、`notes` 最多 4000 字、`url` 可留空，否则须为不含账号密码的 http/https 地址（最多 2048 字）、`force` 与 `published` 为布尔值（默认 `false`），版本号不可重复（409），最多保存 300 条。`DELETE /api/admin/updates/:id` 删除更新记录。版本号按语义化版本规则比较（`0.10.0` 高于 `0.3.0`；`0.10.0-beta.1` 低于 `0.10.0`，但高于 `0.3.0`），只有 `published: true` 的记录会推送给用户；客户端当前版本不低于最新版本时不提示更新。

## 当前容器

应用目录为 `/opt/xinggui`。查看 `site.url`、`app.log`、`tunnel.log` 确认地址和进程。应用已运行时无需重复启动。只在容器重启且隧道、应用均已停止时，进入该目录执行以下命令。

```sh
umask 077
nohup ./cloudflared tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:8787 >tunnel.log 2>&1 </dev/null &
echo $! >tunnel.pid
```

等待日志显示新地址和 Registered tunnel connection。确认地址后更新 `site.url`，再执行下列命令。

```sh
grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' tunnel.log | head -1 >site.url
test -s site.url && nohup sh server/start.sh >app.log 2>&1 </dev/null &
```

新地址需要同步到用户入口。容器面板启动命令尚未配置，隧道也不提供持久域名。运营前请配置稳定 HTTPS 入口和进程托管。请勿将 SSH 占用的端口改作应用入口。

## 数据和权限

作者账号使用带随机盐的 scrypt 口令摘要，登录会话有效期 7 天。账号密码修改会撤销其他设备会话。管理登录使用独立管理密码换取一小时有效的令牌，退出或重启服务后失效。管理页面通过 `/#/admin` 访问。管理日志、来源 IP、用户信息仅限授权访问。安全事件在写入时清理超过 90 天的记录，注册和最近登录 IP 分别保存在账号资料中。验证码只保存摘要，使用后立即标记作废并定期清理过期记录；来源 IP 由 `XINGGUI_ORIGIN` 模式下的 `X-Real-IP` 或临时隧道的 `CF-Connecting-IP` 解析。

主要认证接口：`POST /api/auth/email-code`（注册发码，`{email}`）、`POST /api/auth/register`（`{username,email,password,code}`）、`POST /api/auth/login`（`{email,password}` 或老账号 `{username,password}`；异地时返回 `{verificationRequired:true,challengeId,maskedEmail,expiresIn,cooldown}`）、`POST /api/auth/login/verify`（`{challengeId,code}`）、`POST /api/auth/login/resend`（`{challengeId}`）。已登录用户绑定邮箱使用 `POST /api/auth/email/bind-code` 与 `POST /api/auth/email/bind`。`GET /api/session` 与 `GET /api/account` 会返回 `email` / `emailVerifiedAt`。

公开健康检查为 `GET /api/health`。登录状态为 `GET /api/session`。书架、文风、账户、模型与生成请求均需要用户登录。管理端以 `POST /api/admin/login` 交换短期令牌，在后续请求中使用 Bearer 令牌。

计费依据模型供应商报告的用量，缺失时按文本估算。上游响应后结算，调用前需要可用积分。各账号同一时间限一个生成任务。真实供应商仍可能对失败或余额不足的请求计费。正式营业前请完成实际渠道、发货、退款、隐私说明与备份恢复验收。
