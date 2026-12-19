#!/usr/bin/env node
/**
 * 星轨写作 · 写作端「公告中心 + 软件更新提示」真实端到端冒烟测试
 *
 * 真实后端（server/index.mjs + capture mailer + 临时 dataDir）+ 真实构建产物（dist/）+ 系统 Chrome（Playwright）。
 * 不 mock 任何接口；唯一被拦截的是发往 example.com 的外部下载地址（route.abort，绝不访问外网）。
 *
 * 覆盖场景：
 *   1. 公告中心：重要+置顶/普通/停用公告的未读计数、Toast、置顶排序、停用隐藏、已读持久化、
 *      管理员编辑后重新变为未读并再次提醒、弹窗内展示更新后的标题/正文。
 *   2. 非强制更新：0.2.0 多行更新说明 + 下载链接；忽略此版本持久化；0.3.0 忽略不压制新版本；
 *      稍后提醒持久化（localStorage 记录 version + until≈now+1h），重载与 focus 复查均不再弹出。
 *   3. 强制更新 0.4.0：显示强制更新、无 .upd-close / 忽略此版本 / 稍后提醒；Esc 与遮罩点击无效且不写存储；
 *      点击 .upd-primary 下载链接关闭弹窗且外链被拦截；重载后强制弹窗再次出现（确认不持久化）。
 *   4. 版本比较 / 草稿：未发布草稿（即使 force=true）不提示；0.10.0 先发布、0.9.9 后发布时仍选 0.10.0（数值比较）。
 *   5. 每个场景断言无 pageerror / 无预期之外的 console error。
 *
 * 用法：node scripts/writer-notify-smoke.mjs
 * 失败时退出码 1，并输出当前 URL、可见弹窗、localStorage、页面文本，以及 .test/writer-notify-failure.png 截图。
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { chromium, request as playwrightRequest } from 'playwright-core';
import { startServer } from '../server/index.mjs';
import { createMailer } from '../server/mailer.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const LS = {
  read: 'xinggui:announcements:read',
  notified: 'xinggui:announcements:notified',
  dismissed: 'xinggui:update:dismissed',
  snooze: 'xinggui:update:snooze',
};
const UPD_DIALOG = 'section[role="dialog"][aria-label^="发现新版本"]';
const ANN_DIALOG = 'section[role="dialog"][aria-label="公告中心"]';
const POLL_TIMEOUT = 8000;
const NEGATIVE_GRACE_MS = 650;

async function waitFor(fn, { timeout = POLL_TIMEOUT, interval = 80, label = 'condition' } = {}) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() >= deadline) break;
    await sleep(interval);
  }
  throw new Error(`timed out after ${timeout}ms waiting for ${label}${lastError ? ` (last error: ${lastError.message})` : ''}`);
}

async function main() {
  const startedAt = Date.now();
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const workspace = path.resolve(scriptDir, '..');
  const failureShot = path.join(workspace, '.test', 'writer-notify-failure.png');
  const dataDir = await mkdtemp(path.join(tmpdir(), 'xinggui-writer-notify-smoke-'));
  const adminPassword = randomUUID();
  const mail = createMailer({ mode: 'capture', dataDir });

  let server = null;
  let baseURL = '';
  let browser = null;
  let writerApi = null;
  let writer = null;
  let active = null;
  let passed = 0;
  let failed = false;

  function pass(label) {
    passed += 1;
    console.log(`✓ ${label}`);
  }
  function assert(cond, message) {
    if (!cond) throw new Error(message);
  }
  function assertEqual(actual, expected, message) {
    if (actual !== expected) {
      throw new Error(`${message}\n    expected: ${JSON.stringify(expected)}\n    actual:   ${JSON.stringify(actual)}`);
    }
  }
  function expectOk(res, label) {
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`${label} failed: HTTP ${res.status} ${JSON.stringify(res.body)}`);
    }
    return res.body;
  }

  async function adminApi(method, urlPath, body) {
    const headers = { Authorization: `Bearer ${adminPassword}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseURL}${urlPath}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = { raw: text };
    }
    return { status: res.status, body: parsed };
  }

  async function publicGet(urlPath) {
    // 写作端的 /api/announcements、/api/update 需要登录态；用一个独立的、已登录写手的 APIRequestContext 读取。
    const res = await writerApi.get(urlPath);
    const text = await res.text();
    if (!res.ok()) throw new Error(`GET ${urlPath} failed: HTTP ${res.status()} ${text}`);
    return JSON.parse(text);
  }

  function waitApi(page, pathname, { method = 'GET', timeout = POLL_TIMEOUT } = {}) {
    return page.waitForResponse(
      (res) => {
        try {
          return new URL(res.url()).pathname === pathname && res.request().method() === method;
        } catch {
          return false;
        }
      },
      { timeout },
    );
  }

  const readLocal = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);
  async function readLocalJSON(page, key) {
    const raw = await readLocal(page, key);
    if (raw === null) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return { __unparsed: raw };
    }
  }

  async function openScenario(name) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const errors = { pageErrors: [], consoleErrors: [], blockedExternal: [] };
    page.on('pageerror', (err) => {
      errors.pageErrors.push(err && err.stack ? err.stack : String(err));
    });
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const loc = msg.location() || {};
      errors.consoleErrors.push({ text: msg.text(), url: loc.url || '' });
    });
    context.on('page', (p) => {
      if (p === page) return;
      p.on('pageerror', (err) => {
        errors.pageErrors.push(`[popup] ${err && err.stack ? err.stack : String(err)}`);
      });
    });
    // Safety net: never let the browser reach the real internet. Everything except our local backend is aborted.
    await context.route(
      (url) => !url.href.startsWith(baseURL),
      async (route) => {
        errors.blockedExternal.push(route.request().url());
        await route.abort('blockedbyclient').catch(() => {});
      },
    );
    const loginRes = await context.request.post(`${baseURL}/api/auth/login`, {
      data: { email: writer.email, password: writer.password },
      headers: { 'Content-Type': 'application/json' },
    });
    if (!loginRes.ok()) {
      throw new Error(`writer API login failed: HTTP ${loginRes.status()} ${await loginRes.text()}`);
    }
    const scenario = { name, context, page, errors };
    active = scenario;
    return scenario;
  }

  function assertClean(sc, label) {
    const { errors } = sc;
    if (errors.pageErrors.length) {
      throw new Error(`[${label}] uncaught pageerror(s): ${errors.pageErrors.join(' | ')}`);
    }
    const allowedNet = /ERR_BLOCKED_BY_CLIENT|ERR_FAILED|ERR_ABORTED/;
    const unexpected = errors.consoleErrors.filter((entry) => {
      const fromExternal = Boolean(entry.url) && !entry.url.startsWith(baseURL);
      const blockedExternal = allowedNet.test(entry.text) && (!entry.url || fromExternal || /example\.com/.test(entry.text));
      const mentionsExample = /example\.com/.test(entry.url) || /example\.com/.test(entry.text);
      return !(blockedExternal || mentionsExample);
    });
    if (unexpected.length) {
      throw new Error(`[${label}] unexpected console error(s): ${JSON.stringify(unexpected)}`);
    }
    pass(
      `[${label}] no pageerror / unexpected console errors` +
        ` (external requests aborted: ${errors.blockedExternal.length}, allowed external-only console errors: ${errors.consoleErrors.length - unexpected.length})`,
    );
  }

  async function closeScenario(sc, label) {
    assertClean(sc, label);
    await sc.context.close();
    if (active === sc) active = null;
  }

  async function reloadAndCapture(page, pathname) {
    const wait = waitApi(page, pathname);
    await page.bringToFront();
    await page.reload({ waitUntil: 'domcontentloaded' });
    return await wait;
  }

  async function focusRecheck(page, pathname) {
    // Let any in-flight `checking` guard clear so the focus handler really issues a new request.
    await sleep(180);
    const wait = waitApi(page, pathname);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    return await wait;
  }

  async function waitUpdateDialog(page, version, timeout = POLL_TIMEOUT) {
    const dialog = page.locator(UPD_DIALOG);
    await dialog.waitFor({ state: 'visible', timeout });
    await waitFor(async () => (await dialog.getAttribute('aria-label')) === `发现新版本 v${version}`, {
      timeout,
      label: `update dialog aria-label to be "发现新版本 v${version}" (got ${JSON.stringify(await dialog.getAttribute('aria-label').catch(() => null))})`,
    });
    await waitFor(async () => ((await dialog.locator('#upd-title').textContent()) || '').trim() === `发现新版本 v${version}`, {
      timeout,
      label: `update dialog heading #upd-title to be "发现新版本 v${version}"`,
    });
    return dialog;
  }

  async function assertNoUpdateDialog(page, label, graceMs = NEGATIVE_GRACE_MS) {
    await sleep(graceMs);
    const dialogs = page.locator(UPD_DIALOG);
    const count = await dialogs.count();
    if (count !== 0) {
      const texts = await dialogs.allInnerTexts().catch(() => []);
      throw new Error(`${label}: expected NO update dialog, but found ${count}: ${JSON.stringify(texts)}`);
    }
    return true;
  }

  async function assertNoNotice(page, label, graceMs = NEGATIVE_GRACE_MS) {
    await sleep(graceMs);
    const notices = page.locator('.ann-notice');
    const count = await notices.count();
    if (count !== 0) {
      const texts = await notices.allInnerTexts().catch(() => []);
      throw new Error(`${label}: expected NO announcement toast, but found ${count}: ${JSON.stringify(texts)}`);
    }
    return true;
  }

  try {
    // ------------------------------------------------------------------ backend + writer account
    console.log('— 启动真实后端（临时 dataDir + capture mailer）并注册测试写手 —');
    server = await startServer({ port: 0, dataDir, adminPassword, origin: '', mailer: mail });
    baseURL = `http://127.0.0.1:${server.address().port}`;
    console.log(`  backend: ${baseURL}`);

    const suffix = randomUUID().replace(/-/g, '').slice(0, 8);
    writer = {
      username: `通知测试_${suffix}`,
      email: `notify-smoke-${suffix}@example.test`,
      password: `Wr!${randomUUID()}`,
    };
    {
      const postJson = (urlPath, body) =>
        fetch(`${baseURL}${urlPath}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      const codeRes = await postJson('/api/auth/email-code', { email: writer.email });
      const codeText = await codeRes.text();
      assert(codeRes.ok, `POST /api/auth/email-code failed: HTTP ${codeRes.status} ${codeText}`);
      const msg = await waitFor(
        () => [...mail.messages].reverse().find((m) => m && m.to === writer.email),
        { label: `captured verification e-mail for ${writer.email} (mail.messages.length=${mail.messages.length})` },
      );
      const match = /邮箱验证码为：(\d{6})/.exec(String(msg.text ?? ''));
      assert(
        match,
        `verification e-mail to ${writer.email} did not contain 邮箱验证码为：NNNNNN; text=${JSON.stringify(String(msg.text ?? '').slice(0, 300))}`,
      );
      const regRes = await postJson('/api/auth/register', {
        username: writer.username,
        email: writer.email,
        code: match[1],
        password: writer.password,
      });
      const regText = await regRes.text();
      assert(regRes.ok, `POST /api/auth/register failed: HTTP ${regRes.status} ${regText}`);
      console.log(`  registered writer ${writer.email} using the e-mail code captured from the real mailer`);
    }

    writerApi = await playwrightRequest.newContext({ baseURL });
    {
      const apiLogin = await writerApi.post('/api/auth/login', { data: { email: writer.email, password: writer.password } });
      if (!apiLogin.ok()) throw new Error(`writer API client login failed: HTTP ${apiLogin.status()} ${await apiLogin.text()}`);
    }

    browser = await chromium.launch({ channel: 'chrome', headless: true });
    console.log(`  browser: chrome headless (${(await browser.version()) || 'system chrome'})`);

    // ================================================================== Scenario 1: announcement center
    console.log('\n— 场景 1：公告中心（重要置顶 / 未读角标 / Toast / 已读持久化 / 编辑后重新未读） —');
    const ANN = {
      important: {
        title: '重要：账号安全升级',
        body: '本周四凌晨 2:00 进行账号安全升级，请提前保存好正在写作的稿件。',
        type: 'important',
        pinned: true,
        enabled: true,
      },
      info: {
        title: '写作挑战赛开启',
        body: '本月写作挑战赛已开启，欢迎报名参加。',
        type: 'info',
        pinned: false,
        enabled: true,
      },
      disabled: {
        title: '停用公告不应出现',
        body: '这条维护公告处于停用状态，不应该出现在任何写作端界面。',
        type: 'maintenance',
        pinned: true,
        enabled: false,
      },
    };
    const importantId = expectOk(await adminApi('POST', '/api/admin/announcements/save', ANN.important), 'create important+pinned announcement').id;
    const infoId = expectOk(await adminApi('POST', '/api/admin/announcements/save', ANN.info), 'create info announcement').id;
    const disabledId = expectOk(await adminApi('POST', '/api/admin/announcements/save', ANN.disabled), 'create disabled announcement').id;
    assert(
      Number.isFinite(Number(importantId)) && Number.isFinite(Number(infoId)) && Number.isFinite(Number(disabledId)),
      `announcement ids should be numeric; got ${JSON.stringify({ importantId, infoId, disabledId })}`,
    );
    {
      const adminList = expectOk(await adminApi('GET', '/api/admin/announcements'), 'admin list announcements').announcements;
      assertEqual(adminList.length, 3, 'admin announcement list should include all 3 (incl. disabled)');
      const pub0 = (await publicGet('/api/announcements')).announcements;
      const oldImportant = pub0[0];
      const oldInfo = pub0[1];
      assertEqual(pub0.length, 2, 'public GET /api/announcements should return only the 2 enabled announcements');
      assertEqual(String(oldImportant.id), String(importantId), 'public announcements API should put the pinned important announcement first even though it was created first');
      assertEqual(String(oldInfo.id), String(infoId), 'public announcements API second item should be info');
      assert(!pub0.some((a) => String(a.id) === String(disabledId)), 'disabled announcement leaked into public GET /api/announcements');
      pass('setup: 3 announcements created via admin API (important+pinned, info, disabled); public API returns 2 enabled, pinned important first');
    }

    let sc = await openScenario('公告中心');
    let page = sc.page;
    let annPoll = waitApi(page, '/api/announcements');
    await page.goto(`${baseURL}/`, { waitUntil: 'domcontentloaded' });
    let annRes = await annPoll;
    assertEqual(annRes.status(), 200, 'mount GET /api/announcements HTTP status');
    let bell = page.locator('.announce-bell');
    await bell.waitFor({ state: 'visible', timeout: POLL_TIMEOUT });
    await waitFor(async () => (await bell.getAttribute('aria-label')) === '公告中心，2 条未读', {
      label: 'bell aria-label to be "公告中心，2 条未读"',
    });
    assertEqual((await bell.locator('.announce-count').innerText()).trim(), '2', 'unread badge .announce-count text');
    pass('fresh writer page: bell visible, unread badge = 2, aria-label = 公告中心，2 条未读');

    {
      const pub1 = (await publicGet('/api/announcements')).announcements;
      const oldImportant = pub1.find((a) => String(a.id) === String(importantId));
      const oldInfo = pub1.find((a) => String(a.id) === String(infoId));
      assert(oldImportant && oldInfo, 'enabled announcements missing from public API');
      // Toast: only the important one; hover to pause the 6s auto-hide while we inspect it.
      const notice = page.locator('.ann-notice');
      await notice.waitFor({ state: 'visible', timeout: 5000 });
      await notice.hover();
      const noticeText = await notice.innerText();
      assert(noticeText.includes(ANN.important.title), `important toast should contain "${ANN.important.title}"; got ${JSON.stringify(noticeText)}`);
      assert(!noticeText.includes(ANN.info.title), `info announcement must NOT produce a toast; toast text=${JSON.stringify(noticeText)}`);
      assert(!noticeText.includes(ANN.disabled.title), `disabled announcement must NOT produce a toast; toast text=${JSON.stringify(noticeText)}`);
      pass('only the important announcement produces .ann-notice toast (info/disabled do not)');

      const notifiedAtLoad = await readLocalJSON(page, LS.notified);
      assert(
        notifiedAtLoad && notifiedAtLoad[`${importantId}:${oldImportant.updatedAt}`] === true,
        `localStorage ${LS.notified} should record "${importantId}:${oldImportant.updatedAt}"; got ${JSON.stringify(notifiedAtLoad)}`,
      );
      assert(
        !Object.keys(notifiedAtLoad).some((k) => k.startsWith(`${infoId}:`)),
        `info announcement should not be recorded in ${LS.notified}; got ${JSON.stringify(notifiedAtLoad)}`,
      );
      pass('notified map records only the important announcement as `${id}:${updatedAt}`');

      // Open via the toast's 查看 button.
      await notice.locator('.ann-notice-view').click();
      const annDialog = page.locator(ANN_DIALOG);
      await annDialog.waitFor({ state: 'visible', timeout: 5000 });
      await waitFor(async () => (await bell.getAttribute('aria-label')) === '公告中心', {
        label: 'bell aria-label to become "公告中心" right after opening dialog (markAllRead)',
      });
      const titles = await annDialog.locator('.ann-item h3').allTextContents();
      assertEqual(JSON.stringify(titles), JSON.stringify([ANN.important.title, ANN.info.title]), 'dialog item titles/order (pinned important first, then info, disabled absent)');
      const firstItem = annDialog.locator('.ann-item').first();
      assert((await firstItem.getAttribute('class')).includes('pinned'), 'first .ann-item should carry .pinned');
      assertEqual(await firstItem.locator('.ann-pin').count(), 1, 'first .ann-item should show the 置顶 pin marker');
      assertEqual(((await firstItem.locator('.ann-body').textContent()) || '').trim(), ANN.important.body, 'important announcement body in dialog');
      assertEqual((await annDialog.locator('.ann-total').innerText()).trim(), '共 2 条公告', 'dialog total count');
      assertEqual((await annDialog.locator('.ann-confirm').innerText()).trim(), '知道了', 'confirm button text');
      assertEqual(await bell.locator('.announce-count').count(), 0, 'unread badge should disappear when dialog opens');
      pass('click 查看 opens 公告中心 dialog: pinned important first, then info, total 共 2 条公告, disabled hidden, badge cleared');

      const readMap = await readLocalJSON(page, LS.read);
      assertEqual(readMap?.[String(importantId)], oldImportant.updatedAt, `${LS.read} should map important id to its updatedAt`);
      assertEqual(readMap?.[String(infoId)], oldInfo.updatedAt, `${LS.read} should map info id to its updatedAt`);
      pass('opening dialog writes both announcements (with their current updatedAt) into xinggui:announcements:read');

      await annDialog.locator('.ann-confirm').click();
      await annDialog.waitFor({ state: 'hidden', timeout: 5000 });
      assertEqual(await page.locator(UPD_DIALOG).count(), 0, 'no update dialog expected during announcement scenario');
      assertEqual(await bell.locator('.announce-count').count(), 0, 'no unread badge after closing dialog');
      pass('click 知道了 closes dialog; no unread badge remains');

      // Reload: read state persists -> no badge, no toast.
      annRes = await reloadAndCapture(page, '/api/announcements');
      assertEqual(annRes.status(), 200, 'reload GET /api/announcements HTTP status');
      await bell.waitFor({ state: 'visible', timeout: POLL_TIMEOUT });
      await waitFor(async () => (await bell.getAttribute('aria-label')) === '公告中心', {
        label: 'bell aria-label to be "公告中心" after reload (read state persisted)',
      });
      assertEqual(await bell.locator('.announce-count').count(), 0, 'unread badge must be absent after reload');
      assertEqual(JSON.stringify(await readLocalJSON(page, LS.read)), JSON.stringify(readMap), `${LS.read} should be unchanged after reload`);
      await assertNoNotice(page, 'after reload with all announcements read');
      pass('reload: no unread badge and no important toast (read + notified persisted in localStorage; GET /api/announcements re-fetched)');

      // Admin edits the important announcement (new title/body -> new updatedAt).
      await sleep(30);
      const updatedTitle = '重要：账号安全升级（已更新）';
      const updatedBody = '安全升级时间调整为本周五凌晨 2:00，请提前保存稿件并重新登录。';
      expectOk(
        await adminApi('POST', '/api/admin/announcements/save', { id: importantId, ...ANN.important, title: updatedTitle, body: updatedBody }),
        'edit important announcement via admin API',
      );
      let newImportant = (await publicGet('/api/announcements')).announcements.find((a) => String(a.id) === String(importantId));
      if (newImportant && newImportant.updatedAt === oldImportant.updatedAt) {
        // Same-millisecond edit: retry once after a tick so updatedAt definitely advances.
        await sleep(25);
        expectOk(await adminApi('POST', '/api/admin/announcements/save', { id: importantId, ...ANN.important, title: updatedTitle, body: updatedBody }), 're-edit important announcement');
        newImportant = (await publicGet('/api/announcements')).announcements.find((a) => String(a.id) === String(importantId));
      }
      assert(newImportant, 'edited important announcement missing from public API');
      assert(newImportant.updatedAt !== oldImportant.updatedAt, `admin edit should advance updatedAt (old=${oldImportant.updatedAt}, new=${newImportant.updatedAt})`);
      assertEqual(newImportant.title, updatedTitle, 'public API returns the edited title');
      assertEqual(newImportant.body, updatedBody, 'public API returns the edited body');
      pass(`admin edits important announcement via API (title/body changed, updatedAt ${oldImportant.updatedAt} -> ${newImportant.updatedAt})`);

      // Reload again: edited important is unread again and its toast re-appears.
      annRes = await reloadAndCapture(page, '/api/announcements');
      assertEqual(annRes.status(), 200, 'reload-after-edit GET /api/announcements HTTP status');
      await bell.waitFor({ state: 'visible', timeout: POLL_TIMEOUT });
      await waitFor(async () => (await bell.getAttribute('aria-label')) === '公告中心，1 条未读', {
        label: 'bell aria-label to be "公告中心，1 条未读" after admin edit + reload',
      });
      assertEqual((await bell.locator('.announce-count').innerText()).trim(), '1', 'unread badge text after edit (only edited important is unread)');
      const notice2 = page.locator('.ann-notice');
      await notice2.waitFor({ state: 'visible', timeout: 5000 });
      await notice2.hover();
      const notice2Text = await notice2.innerText();
      assert(notice2Text.includes(updatedTitle), `edited important toast should show the new title; got ${JSON.stringify(notice2Text)}`);
      assert(!notice2Text.includes(ANN.info.title), `info announcement must not re-appear as unread/toast; toast=${JSON.stringify(notice2Text)}`);
      const notifiedAfterEdit = await readLocalJSON(page, LS.notified);
      assert(
        notifiedAfterEdit && notifiedAfterEdit[`${importantId}:${newImportant.updatedAt}`] === true,
        `notified map should gain "${importantId}:${newImportant.updatedAt}"; got ${JSON.stringify(notifiedAfterEdit)}`,
      );
      const readMapBeforeOpen = await readLocalJSON(page, LS.read);
      assertEqual(readMapBeforeOpen?.[String(importantId)], oldImportant.updatedAt, 'stored read timestamp for important should still be the OLD updatedAt before re-opening');
      assertEqual(readMapBeforeOpen?.[String(infoId)], oldInfo.updatedAt, 'info read timestamp should remain unchanged');
      pass('reload after admin edit: edited important is unread again (1 条未读), new-title toast re-appears, info stays read, old read timestamp still on disk');

      // Open via the new toast; verify updated title/body, then close.
      await notice2.locator('.ann-notice-view').click();
      await annDialog.waitFor({ state: 'visible', timeout: 5000 });
      await waitFor(async () => (await bell.getAttribute('aria-label')) === '公告中心', {
        label: 'bell aria-label to become "公告中心" after opening edited announcement',
      });
      assertEqual(((await annDialog.locator('.ann-item h3').first().textContent()) || '').trim(), updatedTitle, 'dialog first title should be the edited title');
      assertEqual(((await annDialog.locator('.ann-item .ann-body').first().textContent()) || '').trim(), updatedBody, 'dialog first body should be the edited body');
      const readMap2 = await readLocalJSON(page, LS.read);
      assertEqual(readMap2?.[String(importantId)], newImportant.updatedAt, `${LS.read} should now record the NEW updatedAt for important`);
      await annDialog.locator('.ann-confirm').click();
      await annDialog.waitFor({ state: 'hidden', timeout: 5000 });
      pass('re-opened dialog shows updated title/body; opening marks the edited version read (new updatedAt stored)');
    }
    await closeScenario(sc, '公告中心');

    for (const id of [importantId, infoId, disabledId]) {
      expectOk(await adminApi('DELETE', `/api/admin/announcements/${id}`), `delete announcement ${id}`);
    }
    assertEqual((await publicGet('/api/announcements')).announcements.length, 0, 'public announcements should be empty after cleanup deletes');
    pass('cleanup: deleted the 3 test announcements via admin API (public list empty; later update scenarios are not polluted by toasts)');

    // ================================================================== Scenario 2: non-forced updates
    console.log('\n— 场景 2：非强制更新（0.2.0 忽略此版本持久化；0.3.0 稍后提醒持久化） —');
    const U020_URL = 'https://example.com/download/xinggui-0.2.0.exe';
    const U020_NOTES = '新增：\n1. 写作日历\n2. 深夜模式';
    const U030_URL = 'https://example.com/download/xinggui-0.3.0.exe';
    const U030_NOTES = '修复若干已知问题，提升写作体验。';
    expectOk(
      await adminApi('POST', '/api/admin/updates/save', { version: '0.2.0', notes: U020_NOTES, url: U020_URL, force: false, published: true }),
      'publish update 0.2.0',
    );
    let pubUpdate = await publicGet('/api/update');
    assertEqual(pubUpdate.currentVersion, '0.1.0', 'public /api/update currentVersion');
    assertEqual(pubUpdate.latest?.version, '0.2.0', 'public /api/update latest.version after publishing 0.2.0');
    assertEqual(pubUpdate.latest?.force, false, '0.2.0 force flag from public API');
    assertEqual(pubUpdate.latest?.notes, U020_NOTES, '0.2.0 notes from public API');
    assertEqual(pubUpdate.latest?.url, U020_URL, '0.2.0 url from public API');

    sc = await openScenario('非强制更新 0.2.0 / 0.3.0');
    page = sc.page;
    let updResp = await (async () => {
      const wait = waitApi(page, '/api/update');
      await page.goto(`${baseURL}/`, { waitUntil: 'domcontentloaded' });
      return await wait;
    })();
    assertEqual(updResp.status(), 200, 'mount GET /api/update HTTP status (0.2.0)');
    let updDialog = await waitUpdateDialog(page, '0.2.0');
    {
      const text = await updDialog.innerText();
      assert(text.includes('发现新版本 v0.2.0'), `0.2.0 dialog should show 发现新版本 v0.2.0; got ${JSON.stringify(text)}`);
      const notesText = (await updDialog.locator('#upd-notes').textContent()) || '';
      assertEqual(notesText, U020_NOTES, '0.2.0 #upd-notes should render the multi-line notes verbatim');
      assert(notesText.includes('\n'), '0.2.0 notes should preserve the newline');
      const primary = updDialog.locator('.upd-primary');
      assertEqual((await primary.getAttribute('href')) || '', U020_URL, '0.2.0 .upd-primary download href');
      assertEqual((await primary.getAttribute('target')) || '', '_blank', '0.2.0 .upd-primary target');
      assert((await primary.innerText()).includes('下载更新'), `0.2.0 primary should read 下载更新; got ${JSON.stringify(await primary.innerText())}`);
      const ignoreBtn = updDialog.locator('.upd-ignore');
      await ignoreBtn.waitFor({ state: 'visible', timeout: 3000 });
      assertEqual((await ignoreBtn.innerText()).trim(), '忽略此版本', 'ignore button text');
      const snoozeBtn = updDialog.getByRole('button', { name: '稍后提醒', exact: true });
      assertEqual(await snoozeBtn.count(), 1, 'non-forced dialog should expose one 稍后提醒 action button');
      assertEqual(await updDialog.locator('.upd-close').count(), 1, 'non-forced dialog should render .upd-close');
      assertEqual(await updDialog.locator('.upd-force-tag').count(), 0, 'non-forced dialog must not render .upd-force-tag (强制更新)');
      assert(!text.includes('强制更新'), `non-forced dialog must not contain 强制更新; got ${JSON.stringify(text)}`);
      pass('0.2.0 dialog: heading/aria 发现新版本 v0.2.0, multi-line notes, 下载更新 href, 忽略此版本 + 稍后提醒 + .upd-close, no forced UI');
      assertEqual(await readLocal(page, LS.dismissed), null, 'dismissed should be unset before clicking 忽略此版本');
      assertEqual(await readLocal(page, LS.snooze), null, 'snooze should be unset before clicking any action');

      await ignoreBtn.click();
      await updDialog.waitFor({ state: 'hidden', timeout: 5000 });
      assertEqual(await readLocal(page, LS.dismissed), '0.2.0', `localStorage ${LS.dismissed} should be the raw string "0.2.0" after 忽略此版本`);
      assertEqual(await readLocal(page, LS.snooze), null, '忽略此版本 must not write a snooze record');
      await assertNoUpdateDialog(page, 'immediately after ignoring 0.2.0', 400);
      pass('click 忽略此版本 closes 0.2.0 dialog; xinggui:update:dismissed = "0.2.0" (raw), no snooze record');
    }

    // Reload: still dismissed.
    updResp = await reloadAndCapture(page, '/api/update');
    assertEqual(updResp.status(), 200, 'reload GET /api/update HTTP status (0.2.0 dismissed)');
    await page.locator('.announce-bell').waitFor({ state: 'visible', timeout: POLL_TIMEOUT });
    await assertNoUpdateDialog(page, 'after reload with 0.2.0 dismissed');
    assertEqual(await readLocal(page, LS.dismissed), '0.2.0', 'dismissed value should persist across reload');
    updResp = await focusRecheck(page, '/api/update');
    assertEqual(updResp.status(), 200, 'focus re-check GET /api/update HTTP status (0.2.0 dismissed)');
    await assertNoUpdateDialog(page, 'after focus re-check with 0.2.0 dismissed');
    pass('reload + focus re-check with 0.2.0 dismissed: no update dialog, dismissed value persists');

    // Publish 0.3.0 (non-forced). Dismissing 0.2.0 must NOT suppress the newer version.
    await sleep(25);
    expectOk(
      await adminApi('POST', '/api/admin/updates/save', { version: '0.3.0', notes: U030_NOTES, url: U030_URL, force: false, published: true }),
      'publish update 0.3.0',
    );
    pubUpdate = await publicGet('/api/update');
    assertEqual(pubUpdate.latest?.version, '0.3.0', 'public latest.version after publishing 0.3.0');
    updResp = await focusRecheck(page, '/api/update');
    assertEqual(updResp.status(), 200, 'focus GET /api/update HTTP status after 0.3.0 publish');
    updDialog = await waitUpdateDialog(page, '0.3.0');
    {
      const text = await updDialog.innerText();
      assertEqual((await updDialog.locator('#upd-notes').textContent()) || '', U030_NOTES, '0.3.0 notes');
      assert(text.includes('忽略此版本') && text.includes('稍后提醒'), `0.3.0 non-forced dialog should expose 忽略此版本/稍后提醒; got ${JSON.stringify(text)}`);
      assert(!text.includes('v0.2.0') && !text.includes(U020_NOTES), `0.3.0 dialog must not show 0.2.0 content; got ${JSON.stringify(text)}`);
      assertEqual(await readLocal(page, LS.dismissed), '0.2.0', 'dismissed should still be "0.2.0" (previous version) before snoozing 0.3.0');
      pass('admin publishes 0.3.0 -> focus re-check shows 发现新版本 v0.3.0 with its notes; old 0.2.0 dismissal does not suppress it');

      const snoozeBtn = updDialog.getByRole('button', { name: '稍后提醒', exact: true });
      await snoozeBtn.waitFor({ state: 'visible', timeout: 3000 });
      const beforeClick = Date.now();
      await snoozeBtn.click();
      await updDialog.waitFor({ state: 'hidden', timeout: 5000 });
      const afterClick = Date.now();
      const snoozeRaw = await readLocal(page, LS.snooze);
      const snooze = await readLocalJSON(page, LS.snooze);
      assert(
        snooze && snooze.version === '0.3.0' && Number.isFinite(snooze.until),
        `localStorage ${LS.snooze} should be {"version":"0.3.0","until":<epochMs>}; got ${JSON.stringify(snoozeRaw)}`,
      );
      assert(
        snooze.until > beforeClick && snooze.until <= afterClick + 3600000 + 5000,
        `snooze.until should be ~1h after the click (beforeClick=${beforeClick}, until=${snooze.until}, afterClick=${afterClick})`,
      );
      assertEqual(await readLocal(page, LS.dismissed), '0.2.0', '忽略状态 for 0.2.0 should remain untouched after snoozing 0.3.0');
      pass(`click 稍后提醒 closes 0.3.0 dialog; xinggui:update:snooze = ${snoozeRaw} (~1h from click), dismissed still "0.2.0"`);

      // Reload: 0.3.0 still snoozed.
      updResp = await reloadAndCapture(page, '/api/update');
      assertEqual(updResp.status(), 200, 'reload GET /api/update HTTP status (0.3.0 snoozed)');
      await page.locator('.announce-bell').waitFor({ state: 'visible', timeout: POLL_TIMEOUT });
      await assertNoUpdateDialog(page, 'after reload with 0.3.0 snoozed');
      const snoozeAfterReload = await readLocalJSON(page, LS.snooze);
      assertEqual(JSON.stringify(snoozeAfterReload), JSON.stringify(snooze), 'snooze record should survive reload unchanged');
      updResp = await focusRecheck(page, '/api/update');
      assertEqual(updResp.status(), 200, 'focus GET /api/update HTTP status (0.3.0 snoozed)');
      await assertNoUpdateDialog(page, 'after focus re-check with 0.3.0 snoozed');
      pass('reload + focus re-check with 0.3.0 snoozed: dialog stays hidden, snooze record persists');
    }
    await closeScenario(sc, '非强制更新 0.2.0 / 0.3.0');

    // ================================================================== Scenario 3: forced update
    console.log('\n— 场景 3：强制更新 0.4.0（强制更新标记 / 无忽略·稍后·关闭 / Esc 与遮罩无效 / 下载后关闭 / 重载复现） —');
    const U040_URL = 'https://example.com/download/xinggui-0.4.0.exe';
    const U040_NOTES = '安全修复\n请所有用户立即更新到最新版本。';
    await sleep(25);
    expectOk(
      await adminApi('POST', '/api/admin/updates/save', { version: '0.4.0', notes: U040_NOTES, url: U040_URL, force: true, published: true }),
      'publish forced update 0.4.0',
    );
    pubUpdate = await publicGet('/api/update');
    assertEqual(pubUpdate.latest?.version, '0.4.0', 'public latest.version after forced 0.4.0');
    assertEqual(pubUpdate.latest?.force, true, 'public latest.force should be true');
    assertEqual(pubUpdate.latest?.url, U040_URL, 'public latest.url');

    sc = await openScenario('强制更新 0.4.0');
    page = sc.page;
    updResp = await (async () => {
      const wait = waitApi(page, '/api/update');
      await page.goto(`${baseURL}/`, { waitUntil: 'domcontentloaded' });
      return await wait;
    })();
    assertEqual(updResp.status(), 200, 'mount GET /api/update HTTP status (forced 0.4.0)');
    updDialog = await waitUpdateDialog(page, '0.4.0');
    const forcePrimary = updDialog.locator('.upd-primary');
    {
      const text = await updDialog.innerText();
      assert(text.includes('强制更新'), `forced dialog text should include 强制更新; got ${JSON.stringify(text)}`);
      assertEqual(((await updDialog.locator('.upd-force-tag').innerText()) || '').trim(), '强制更新', '.upd-force-tag text');
      assertEqual((await updDialog.locator('#upd-notes').textContent()) || '', U040_NOTES, 'forced 0.4.0 multi-line notes');
      assertEqual(await updDialog.locator('.upd-close').count(), 0, 'forced dialog must NOT render .upd-close');
      assertEqual(await updDialog.locator('.upd-ignore').count(), 0, 'forced dialog must NOT render .upd-ignore');
      assert(!text.includes('忽略此版本'), `forced dialog must NOT show 忽略此版本; got ${JSON.stringify(text)}`);
      assert(!text.includes('稍后提醒'), `forced dialog must NOT show 稍后提醒; got ${JSON.stringify(text)}`);
      assertEqual((await forcePrimary.getAttribute('href')) || '', U040_URL, 'forced .upd-primary download href');
      assertEqual((await forcePrimary.getAttribute('target')) || '', '_blank', 'forced .upd-primary target');
      assert((await forcePrimary.innerText()).includes('下载更新'), `forced primary should read 下载更新; got ${JSON.stringify(await forcePrimary.innerText())}`);
      pass('0.4.0 forced dialog: 强制更新 tag, multi-line notes, download link; no .upd-close/.upd-ignore, no 忽略此版本/稍后提醒');
      assertEqual(await readLocal(page, LS.dismissed), null, 'dismissed should be unset before interactions');
      assertEqual(await readLocal(page, LS.snooze), null, 'snooze should be unset before interactions');
    }

    // Escape must not close the forced dialog and must not snooze/dismiss.
    await page.keyboard.press('Escape');
    await sleep(350);
    assertEqual(await updDialog.count(), 1, 'forced dialog must remain in DOM after Escape');
    assertEqual(await updDialog.isVisible(), true, 'forced dialog must remain visible after Escape');
    assertEqual(await readLocal(page, LS.dismissed), null, 'Escape in forced mode must not write dismissed');
    assertEqual(await readLocal(page, LS.snooze), null, 'Escape in forced mode must not write snooze');
    pass('Escape on forced dialog: stays open; no dismissed/snooze written');

    // Real backdrop click: find a point that actually hits .upd-overlay, record the click target, and verify no-op.
    {
      const point = await page.evaluate(() => {
        const overlay = document.querySelector('.upd-overlay');
        if (!overlay) return null;
        const candidates = [
          [6, 6],
          [window.innerWidth - 6, 6],
          [6, window.innerHeight - 6],
          [window.innerWidth - 6, window.innerHeight - 6],
          [6, Math.floor(window.innerHeight / 2)],
          [window.innerWidth - 6, Math.floor(window.innerHeight / 2)],
          [Math.floor(window.innerWidth / 2), 6],
          [Math.floor(window.innerWidth / 2), window.innerHeight - 6],
        ];
        for (const [x, y] of candidates) {
          const el = document.elementFromPoint(x, y);
          if (el && el.classList.contains('upd-overlay')) return { x, y };
        }
        for (let y = 2; y < window.innerHeight - 2; y += 16) {
          for (let x = 2; x < window.innerWidth - 2; x += 24) {
            const el = document.elementFromPoint(x, y);
            if (el && el.classList.contains('upd-overlay')) return { x, y };
          }
        }
        return null;
      });
      assert(point, 'could not find any viewport point that hits .upd-overlay outside the dialog');
      await page.evaluate(() => {
        window.__lastClickTarget = null;
        document.addEventListener(
          'click',
          (e) => {
            const t = e.target;
            window.__lastClickTarget = t && t.className ? String(t.className) : t && t.tagName ? String(t.tagName) : String(t);
          },
          { capture: true, once: true },
        );
      });
      await page.mouse.click(point.x, point.y);
      await sleep(400);
      const clickTarget = await page.evaluate(() => window.__lastClickTarget);
      assert(
        typeof clickTarget === 'string' && clickTarget.includes('upd-overlay'),
        `backdrop click should land on .upd-overlay (point=${JSON.stringify(point)}), but click target was ${JSON.stringify(clickTarget)}`,
      );
      assertEqual(await updDialog.count(), 1, 'forced dialog must remain in DOM after backdrop click');
      assertEqual(await updDialog.isVisible(), true, 'forced dialog must remain visible after backdrop click');
      assertEqual(await readLocal(page, LS.dismissed), null, 'backdrop click in forced mode must not write dismissed');
      assertEqual(await readLocal(page, LS.snooze), null, 'backdrop click in forced mode must not write snooze');
      pass(`backdrop click at (${point.x},${point.y}) lands on .upd-overlay: forced dialog stays open; no dismissed/snooze written`);
    }

    // Clicking the primary download link closes the forced dialog; external URL is never fetched for real.
    {
      const blockedBefore = sc.errors.blockedExternal.length;
      await forcePrimary.click();
      await updDialog.waitFor({ state: 'hidden', timeout: 5000 });
      await sleep(450);
      assertEqual(await page.locator(UPD_DIALOG).count(), 0, 'forced dialog should close after clicking .upd-primary download link');
      assertEqual(await readLocal(page, LS.dismissed), null, 'primary download click must not write dismissed');
      assertEqual(await readLocal(page, LS.snooze), null, 'primary download click must not write snooze');
      const blockedNow = sc.errors.blockedExternal.slice(blockedBefore);
      const popups = sc.context.pages().filter((p) => p !== page);
      for (const p of popups) await p.close().catch(() => {});
      await page.bringToFront();
      pass(
        `click .upd-primary (download link): forced dialog closes; external URL was not loaded ` +
          `(new tabs: ${popups.length}, newly aborted external requests: ${JSON.stringify(blockedNow)}; total aborted=${sc.errors.blockedExternal.length})`,
      );
    }

    // Reload: forceAcknowledged is in-memory only -> forced dialog must show up again.
    updResp = await reloadAndCapture(page, '/api/update');
    assertEqual(updResp.status(), 200, 'reload GET /api/update HTTP status (forced 0.4.0)');
    updDialog = await waitUpdateDialog(page, '0.4.0');
    assertEqual(await updDialog.locator('.upd-force-tag').count(), 1, 'forced dialog after reload should still show .upd-force-tag');
    assertEqual(await updDialog.locator('.upd-close').count(), 0, 'forced dialog after reload must still have no .upd-close');
    assertEqual(await readLocal(page, LS.dismissed), null, 'dismissed must still be unset after reload');
    assertEqual(await readLocal(page, LS.snooze), null, 'snooze must still be unset after reload');
    pass('reload after acknowledging .upd-primary: forced 0.4.0 dialog re-appears (not persisted), no forced controls changed');
    await closeScenario(sc, '强制更新 0.4.0');

    // ================================================================== Scenario 4: version compare + unpublished draft
    console.log('\n— 场景 4：未发布草稿不提示；0.10.0 与 0.9.9 数值比较（真实 API + 真实提示框） —');
    {
      const allUpdates = expectOk(await adminApi('GET', '/api/admin/updates'), 'admin list updates').updates;
      for (const u of allUpdates) {
        expectOk(await adminApi('DELETE', `/api/admin/updates/${u.id}`), `delete update ${u.id} (${u.version})`);
      }
      assertEqual(Number(allUpdates.length) >= 3, true, `expected at least 0.2.0/0.3.0/0.4.0 in admin updates; got ${JSON.stringify(allUpdates.map((u) => u.version))}`);
      assertEqual((await publicGet('/api/update')).latest, null, 'public latest should be null after deleting all releases');
      pass('cleanup: deleted all existing releases via admin API; public /api/update latest = null');
    }

    const DRAFT_URL = 'https://example.com/download/xinggui-0.11.0.exe';
    const DRAFT_NOTES = '未发布草稿：绝不应展示给用户';
    const draft = expectOk(
      await adminApi('POST', '/api/admin/updates/save', { version: '0.11.0', notes: DRAFT_NOTES, url: DRAFT_URL, force: true, published: false }),
      'create unpublished draft 0.11.0',
    );
    const draftId = draft.id;
    {
      const adminUpdates = expectOk(await adminApi('GET', '/api/admin/updates'), 'admin list updates with draft').updates;
      const draftRow = adminUpdates.find((u) => String(u.id) === String(draftId));
      assert(
        draftRow && draftRow.version === '0.11.0' && draftRow.published === false && draftRow.force === true,
        `admin list should contain draft 0.11.0 (published=false, force=true); got ${JSON.stringify(draftRow)}`,
      );
      assertEqual((await publicGet('/api/update')).latest, null, 'public /api/update latest should be null when only an unpublished draft exists');

      sc = await openScenario('未发布草稿不提示');
      page = sc.page;
      updResp = await (async () => {
        const wait = waitApi(page, '/api/update');
        await page.goto(`${baseURL}/`, { waitUntil: 'domcontentloaded' });
        return await wait;
      })();
      assertEqual(updResp.status(), 200, 'draft-only GET /api/update HTTP status');
      assertEqual((await updResp.json()).latest, null, 'draft-only GET /api/update response body latest should be null');
      await page.locator('.announce-bell').waitFor({ state: 'visible', timeout: POLL_TIMEOUT });
      await assertNoUpdateDialog(page, 'with only unpublished draft 0.11.0 (published=false, force=true)');
      assertEqual(await readLocal(page, LS.dismissed), null, 'draft-only page must not write dismissed');
      assertEqual(await readLocal(page, LS.snooze), null, 'draft-only page must not write snooze');
      await closeScenario(sc, '未发布草稿不提示');
      pass('unpublished draft 0.11.0 (force=true): visible in admin list, absent from public latest, writer sees NO update dialog');
    }

    // 0.10.0 is published FIRST, 0.9.9 SECOND: a lexicographic or newest-row comparison would wrongly pick 0.9.9.
    const U10_URL = 'https://example.com/download/xinggui-0.10.0.exe';
    const U10_NOTES = '0.10.0：全新写作统计面板';
    const U099_URL = 'https://example.com/download/xinggui-0.9.9.exe';
    const U099_NOTES = '0.9.9：旧版本说明，不应成为最新';
    expectOk(
      await adminApi('POST', '/api/admin/updates/save', { version: '0.10.0', notes: U10_NOTES, url: U10_URL, force: false, published: true }),
      'publish update 0.10.0',
    );
    await sleep(30);
    expectOk(
      await adminApi('POST', '/api/admin/updates/save', { version: '0.9.9', notes: U099_NOTES, url: U099_URL, force: false, published: true }),
      'publish update 0.9.9',
    );
    pubUpdate = await publicGet('/api/update');
    assertEqual(pubUpdate.latest?.version, '0.10.0', 'public /api/update latest should be 0.10.0 (numeric comparison) even though 0.9.9 was published later');
    assertEqual(pubUpdate.latest?.notes, U10_NOTES, 'public latest notes should belong to 0.10.0');
    assertEqual(pubUpdate.latest?.url, U10_URL, 'public latest url should belong to 0.10.0');
    pass('public /api/update picks 0.10.0 over 0.9.9 (0.10.0 published first, 0.9.9 second, draft 0.11.0 unpublished)');

    sc = await openScenario('版本比较 0.10.0 vs 0.9.9');
    page = sc.page;
    updResp = await (async () => {
      const wait = waitApi(page, '/api/update');
      await page.goto(`${baseURL}/`, { waitUntil: 'domcontentloaded' });
      return await wait;
    })();
    assertEqual(updResp.status(), 200, 'GET /api/update HTTP status (version compare)');
    updDialog = await waitUpdateDialog(page, '0.10.0');
    {
      const text = await updDialog.innerText();
      assert(text.includes('发现新版本 v0.10.0'), `dialog should announce 发现新版本 v0.10.0; got ${JSON.stringify(text)}`);
      assertEqual(((await updDialog.locator('#upd-notes').textContent()) || '').trim(), U10_NOTES, 'dialog notes should belong to 0.10.0');
      assert(!text.includes('0.9.9') && !text.includes(U099_NOTES), `dialog must not show 0.9.9 content; got ${JSON.stringify(text)}`);
      assert(!text.includes('0.11.0') && !text.includes(DRAFT_NOTES), `dialog must not show unpublished draft 0.11.0 content; got ${JSON.stringify(text)}`);
      assertEqual((await updDialog.locator('.upd-primary').getAttribute('href')) || '', U10_URL, 'dialog .upd-primary href should be the 0.10.0 download URL');
      await closeScenario(sc, '版本比较 0.10.0 vs 0.9.9');
      pass('writer prompt shows 发现新版本 v0.10.0 with 0.10.0 notes/href; neither 0.9.9 nor unpublished draft 0.11.0 is shown');
    }
  } catch (err) {
    failed = true;
    console.error(`\n✗ FAILED${active ? ` [scenario: ${active.name}]` : ''}: ${err && err.stack ? err.stack : String(err)}`);
    if (active && active.page && !active.page.isClosed()) {
      try {
        const diag = await active.page.evaluate((keys) => {
          const isVisible = (el) => {
            const style = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0' && rect.width > 0 && rect.height > 0;
          };
          return {
            url: location.href,
            visibilityState: document.visibilityState,
            dialogs: Array.from(document.querySelectorAll('[role="dialog"]'))
              .filter(isVisible)
              .map((el) => ({ label: el.getAttribute('aria-label'), text: (el.innerText || '').slice(0, 900) })),
            notices: Array.from(document.querySelectorAll('.ann-notice')).map((el) => el.innerText),
            bellLabel: document.querySelector('.announce-bell')?.getAttribute('aria-label') ?? null,
            bellBadge: document.querySelector('.announce-bell .announce-count')?.textContent ?? null,
            storage: Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)])),
          };
        }, Object.values(LS));
        console.error('  URL: ' + diag.url);
        console.error('  page diagnostics: ' + JSON.stringify(diag, null, 2));
        const bodyText = await active.page.locator('body').innerText().catch(() => '');
        console.error('  visible body text (first 1600 chars): ' + JSON.stringify(bodyText.slice(0, 1600)));
        await mkdir(path.dirname(failureShot), { recursive: true });
        await active.page.screenshot({ path: failureShot, fullPage: false }).catch(() => {});
        console.error(`  failure screenshot: ${failureShot}`);
      } catch (diagError) {
        console.error('  (failed to collect page diagnostics: ' + (diagError && diagError.message ? diagError.message : String(diagError)) + ')');
      }
    }
  } finally {
    if (active && active.context) {
      await active.context.close().catch(() => {});
    }
    if (browser) {
      await browser.close().catch(() => {});
    }
    if (writerApi) {
      await writerApi.dispose().catch(() => {});
    }
    if (server) {
      await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, 3000);
        server.close(finish);
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      });
    }
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
  if (failed) {
    console.error(`\n✗ writer-notify-smoke FAILED (${passed} checks passed) in ${elapsed}s`);
    process.exitCode = 1;
  } else {
    console.log(`\n✓ writer-notify-smoke PASSED — ${passed} checks passed in ${elapsed}s`);
  }
}

main().catch((err) => {
  console.error('\n✗ writer-notify-smoke crashed:\n' + (err && err.stack ? err.stack : String(err)));
  process.exitCode = 1;
});
