// tests/browser-and-ui-stability.test.js —— 浏览器与 UI 稳定性回归（CSS 布局守卫 + 原生收藏夹菜单 + CDP 自愈）。
//
// 背景（实测踩过的坑，改动前请先读）：
//  · 书架/阅读器曾用 max-width:1360px 居中，宽屏下页面左右留出大片空白，正文与顶栏视觉宽度不一致。
//  · 主题家族给通用输入框加的边框/阴影会落到地址栏内层 #bw-url 上，形成「框里套框」。
//  · 收藏栏文件夹原来用 HTML 浮层 #ctx-menu，几何上命中 overlayOpen()，syncOverlay() 会把原生
//    WebContentsView 整个摘掉 —— 正在播的视频当场冻结/黑屏。现改为主进程原生菜单（浮在窗口之上）。
//  · Chromium 跨进程导航 / 渲染进程替换后会把 Emulation 覆盖重置成浅色，而去重缓存仍以为「已应用」，
//    网页就会莫名变白；debugger 被意外 detach 后也需要短防抖自愈重发。
//
// 本文件单进程直跑：node tests/browser-and-ui-stability.test.js
// 不启动 Electron、不 require('child_process')。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const rootDir = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

const mainSrc = read('main.js');
const preloadSrc = read('preload.js');
const browserSrc = read('renderer/browser.js');
const { createService } = require('../src/main/browser/browser-color-scheme.js');

let passed = 0;
const failures = [];
const cases = [];
function test(name, run) { cases.push({ name, run }); }

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 取某一级选择器规则块的内容（够用即可：单层大括号，样式表里没有嵌套块）。
// 注意多行格式：选择器与 `{` 之间常带换行/空格，改成正则匹配。
function ruleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(escaped + '\\s*\\{', 'm').exec(stripCssComments(css));
  if (!match) return null;
  const open = match.index + match[0].length - 1;
  const close = css.indexOf('}', open);
  assert.ok(close > open, '定位规则块失败：' + selector);
  return css.slice(open + 1, close);
}
function stripCssComments(css) {
  // 只替换注释但保持长度，确保 index 仍能对回原文。
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

// 花括号配平前先剔掉注释与字符串字面量，避免 content:"{" 之类误判。
function stripCssNoise(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
}
function braceDelta(css) {
  const clean = stripCssNoise(css);
  let depth = 0;
  let minDepth = 0;
  for (const ch of clean) {
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth < minDepth) minDepth = depth; }
  }
  return { depth, minDepth };
}

// ───────────────────── 1. reader.css 宽度约束 ─────────────────────

test('U1 reader.css：书架顶栏/正文不再锁 1360px 居中，正文列宽仍由 --reader-width 掌控', () => {
  const css = read('renderer/reader.css');
  for (const sel of ['.shelf-header', '.shelf-body']) {
    const body = ruleBody(css, sel);
    assert.ok(body, sel + ' 规则应存在');
    assert.ok(!/max-width\s*:\s*1360px/.test(body), sel + ' 不得再有 max-width:1360px');
  }
  const article = ruleBody(css, '.reader-article');
  assert.ok(article, '.reader-article 规则应存在');
  assert.ok(/max-width\s*:\s*var\(--reader-width\)/.test(article), '.reader-article 必须保留 max-width:var(--reader-width)');
});

// ───────────────────── 2. 地址栏单层框守卫 + 样式表完整性 ─────────────────────

test('U2 styles.css 与 base-controls.css：地址栏内层 #bw-url 不再画第二层框', () => {
  for (const rel of ['renderer/styles.css', 'renderer/themes/base-controls.css']) {
    const css = read(rel);
    const body = ruleBody(css, '.browser-url #bw-url');
    assert.ok(body, rel + ' 应含 .browser-url #bw-url 守卫规则');
    assert.ok(/border\s*:\s*0\s*!important/.test(body), rel + ' 守卫需 border: 0 !important');
    assert.ok(/box-shadow\s*:\s*none\s*!important/.test(body), rel + ' 守卫需 box-shadow: none !important');
    assert.ok(/background\s*:\s*transparent\s*!important/.test(body), rel + ' 守卫需 background: transparent !important');
  }
});

test('U3 样式表体检：花括号配平且无 U+FFFD 坏字节（绿盾密文/编码写坏的哨兵）', () => {
  const files = [read('renderer/styles.css'), read('renderer/reader.css')];
  const themeDir = path.join(rootDir, 'renderer/themes');
  for (const name of fs.readdirSync(themeDir)) {
    if (!name.endsWith('.css')) continue;
    files.push(fs.readFileSync(path.join(themeDir, name), 'utf8'));
  }
  for (const css of files) {
    assert.ok(!css.includes('\uFFFD'), '样式表出现 U+FFFD 坏字节（PS 写坏 / 绿盾密文）');
    const { depth, minDepth } = braceDelta(css);
    assert.equal(depth, 0, '花括号未配平（多出 ' + depth + ' 个左括号）');
    assert.equal(minDepth, 0, '出现了多余的右括号');
  }
});

// ───────────────────── 3. browser-color-scheme 真实行为 ─────────────────────

function makeSchemeHarness() {
  const nativeTheme = new EventEmitter();
  nativeTheme.shouldUseDarkColors = true;
  const sent = [];
  const dbg = new EventEmitter();
  let attached = false;
  dbg.isAttached = () => attached;
  dbg.attach = () => { attached = true; };
  dbg.sendCommand = (method, params) => { sent.push({ method, params }); return Promise.resolve({}); };
  const wc = new EventEmitter();
  wc.debugger = dbg;
  let destroyed = false;
  wc.isDestroyed = () => destroyed;
  wc.getURL = () => 'https://scheme-harness.test/';
  const view = { setBackgroundColor() {} };
  const service = createService({ nativeTheme });
  service.bind(wc, view);
  return {
    service, wc, dbg, view, nativeTheme,
    count: () => sent.filter((s) => s.method === 'Emulation.setAutoDarkModeOverride').length,
    destroy: () => { destroyed = true; wc.emit('destroyed'); },
  };
}

test('U4 普通 detach（canceled_by_user）后 ~80ms 内自愈重发 Emulation.setAutoDarkModeOverride', async () => {
  const h = makeSchemeHarness();
  await wait(20);
  const base = h.count();
  assert.ok(base > 0, 'bind 后应至少下发一次暗色覆盖，实际 ' + base);
  h.dbg.emit('detach', {}, 'canceled_by_user');
  assert.equal(h.count(), base, 'detach 当下不立刻发，走 80ms 防抖');
  await wait(160);
  assert.ok(h.count() > base, '普通 detach 后应自动重发暗色覆盖');
  h.service.dispose();
});

test('U5 replaced_with_devtools / target closed 不重发（避免与 DevTools 互相抢占死循环）', async () => {
  for (const reason of ['replaced_with_devtools', 'target closed']) {
    const h = makeSchemeHarness();
    await wait(20);
    const base = h.count();
    h.dbg.emit('detach', {}, reason);
    await wait(160);
    assert.equal(h.count(), base, reason + ' 不应重发暗色覆盖');
    h.service.dispose();
  }
});

test('U6 did-finish-load 时 debugger 已脱落 → 强制补发暗色覆盖', async () => {
  const h = makeSchemeHarness();
  await wait(20);
  const base = h.count();
  // 模拟跨进程导航：覆盖被重置、debugger 掉落
  h.dbg.emit('detach', {}, 'target closed');
  // 还原 attach 状态为「未附着」，模拟加载完成时 Emulation 覆盖已被 Chromium 重置
  const attachedFlag = h.dbg.isAttached;
  h.dbg.isAttached = () => false;
  h.wc.emit('did-finish-load');
  await wait(20);
  h.dbg.isAttached = attachedFlag;
  assert.ok(h.count() > base, '加载完成且未附着时必须强制补发');
  h.service.dispose();
});

test('U7 destroyed 后移除 debugger 的 detach 监听，且不再安排重发', async () => {
  const h = makeSchemeHarness();
  await wait(20);
  assert.equal(h.dbg.listenerCount('detach'), 1, 'bind 后应注册 1 个 detach 监听');
  h.destroy();
  assert.equal(h.dbg.listenerCount('detach'), 0, 'destroyed 后必须摘掉 detach 监听');
  const base = h.count();
  h.dbg.emit('detach', {}, 'canceled_by_user');
  await wait(160);
  assert.equal(h.count(), base, 'destroyed 后不得再重发');
  h.service.dispose();
});

// ───────────────────── 4. main.js / preload.js 源码断言 ─────────────────────

test('U8 主进程注册 browser:popup-fav-folder，含 senderFrame 校验与 Menu.buildFromTemplate', () => {
  const start = mainSrc.indexOf("ipcMain.handle('browser:popup-fav-folder'");
  assert.ok(start > 0, '主进程应注册 browser:popup-fav-folder');
  const end = mainSrc.indexOf('ipcMain.handle(', start + 10);
  const handler = mainSrc.slice(start, end > start ? end : start + 4000);
  assert.ok(/event\.senderFrame\s*!==\s*event\.sender\.mainFrame/.test(handler), '必须校验 senderFrame 是主框架');
  assert.ok(/Menu\.buildFromTemplate/.test(handler), '必须用 Menu.buildFromTemplate 构建原生菜单');
  assert.ok(/menu\.popup\(/.test(handler), '必须调用 menu.popup 弹出');
  assert.ok(/action:\s*'cancel'/.test(handler), '取消必须有明确的 cancel 返回');
  assert.ok(/action:\s*'open-all'/.test(handler), '支持全部在新标签打开');
  assert.ok(/action:\s*'manage'/.test(handler), '支持跳转管理收藏');
  assert.ok(!/refreshBwViewPaint/.test(handler), '原生菜单路径不得触发视图重绘抖动');
});

test('U9 preload 暴露 popupFavFolder，view-open 按 isCurrentlyAudible 决定是否抖动', () => {
  assert.ok(/popupFavFolder\s*:\s*\(payload\)\s*=>\s*ipcRenderer\.invoke\('browser:popup-fav-folder'/.test(preloadSrc),
    'preload 应暴露 popupFavFolder 并转发到主进程');
  const viewOpen = mainSrc.slice(
    mainSrc.indexOf("ipcMain.handle('browser:view-open'"),
    mainSrc.indexOf("ipcMain.handle('browser:tab-select'")
  );
  assert.ok(/isCurrentlyAudible\(\)/.test(viewOpen), 'view-open 应查 isCurrentlyAudible');
  assert.ok(/jitter:\s*!audible/.test(viewOpen), '发声中的页面不做 1px 抖动');
});

// ───────────────────── 5. renderer/browser.js 源码断言 ─────────────────────

function sliceFunction(src, decl) {
  const start = src.indexOf(decl);
  assert.ok(start >= 0, '定位失败：' + decl);
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('函数体未闭合：' + decl);
}

test('U10 syncThemeColorScheme 仅在 system 模式下同步 hostDark，不改写 darkMode 偏好', () => {
  const start = browserSrc.indexOf('function syncThemeColorScheme({ prevLight, nextLight } = {})');
  assert.ok(start >= 0, '应存在 syncThemeColorScheme({ prevLight, nextLight } = {})');
  const bodyOpen = browserSrc.indexOf('{', browserSrc.indexOf(')', start));
  let depth = 0, bodyEnd = -1;
  for (let i = bodyOpen; i < browserSrc.length; i++) {
    if (browserSrc[i] === '{') depth++;
    else if (browserSrc[i] === '}') { depth--; if (depth === 0) { bodyEnd = i; break; } }
  }
  const body = browserSrc.slice(bodyOpen + 1, bodyEnd);
  assert.ok(/darkMode === 'system'/.test(body), '仅在 system 模式下响应 IDE 明暗切换');
  assert.ok(/setColorScheme\?\.\('system',\s*\{\s*hostDark:\s*!nextLight\s*\}\)/.test(body), '仅轻量同步 hostDark');
  assert.ok(/return false/.test(body), '非 system 模式或未跨极性时返回 false');
  assert.ok(!/applyDarkMode/.test(body), '切主题不得再调用 applyDarkMode');
  assert.ok(!/localStorage/.test(body), '切主题不得再读深浅偏好去改写网页');
});

test('U11 initDarkMode 无历史记录时按 IDE 明暗初始化并立即落盘锁定', () => {
  const fn = sliceFunction(browserSrc, 'function initDarkMode()');
  assert.ok(/Theme\.isLight/.test(fn), '无历史记录时以 IDE 明暗为初值');
  assert.ok(/applyDarkMode\(ideDark\s*\?\s*'dark'\s*:\s*'light',\s*true,\s*\{\s*force:\s*true\s*\}\)/.test(fn),
    '首次初始化必须 persist=true 落盘，否则下次启动又会被 IDE 主题带跑');
});

test('U12 openFavBarFolderMenu 原生菜单优先，且该分支不摘视图/不改 overlay 状态', () => {
  const fn = sliceFunction(browserSrc, 'function openFavBarFolderMenu(folderName, anchorX, anchorY)');
  assert.ok(/popupFavFolder/.test(fn), '应优先走原生 popupFavFolder');

  const nativeStart = fn.indexOf('const nativeB');
  assert.ok(nativeStart > 0, '应存在原生菜单优先分支');
  const nativeEnd = fn.indexOf('return;', nativeStart);
  assert.ok(nativeEnd > nativeStart, '原生分支应以 return 收尾，避免继续走 HTML 浮层');
  const branch = fn.slice(nativeStart, nativeEnd);
  assert.ok(!/viewHide/.test(branch), '原生分支内不得调用 viewHide（会摘掉原生视图冻结视频）');
  assert.ok(!/syncOverlay/.test(branch), '原生分支内不得调用 syncOverlay（几何判定会摘视图）');
  assert.ok(/classList\.add\('hidden'\)/.test(branch), '原生分支应先收起 HTML 浮层');

  // 原生分支之后仍保留 HTML 降级逻辑（老桥接环境）
  const fallback = fn.slice(nativeEnd);
  assert.ok(/bw-fav-menu/.test(fallback), '无 popupFavFolder 时保留 HTML 浮层降级');
});

test('U13 浮层选择器清单（OVERLAY_SELECTORS / GEOM_OVERLAY_SELECTORS / overlayMo）覆盖新增浮层', () => {
  const ovStart = browserSrc.indexOf('const OVERLAY_SELECTORS = [');
  const ovEnd = browserSrc.indexOf('];', ovStart);
  assert.ok(ovStart > 0 && ovEnd > ovStart, '应能定位 OVERLAY_SELECTORS');
  const ovBlock = browserSrc.slice(ovStart, ovEnd);

  const geomStart = browserSrc.indexOf('const GEOM_OVERLAY_SELECTORS = new Set([');
  const geomEnd = browserSrc.indexOf(']);', geomStart);
  assert.ok(geomStart > 0 && geomEnd > geomStart, '应能定位 GEOM_OVERLAY_SELECTORS');
  const geomBlock = browserSrc.slice(geomStart, geomEnd);

  const moStart = browserSrc.indexOf('const overlayMo = new MutationObserver');
  const moEnd = browserSrc.indexOf('const observeOverlayAttr', moStart);
  assert.ok(moStart > 0 && moEnd > moStart, '应能定位 overlayMo');
  const moBlock = browserSrc.slice(moStart, moEnd);

  for (const cls of ['.media-inspector-popover', '.ai-queue-editor']) {
    const sel = cls + ':not([hidden]):not(.hidden)';
    assert.ok(ovBlock.includes(`'${sel}'`), 'OVERLAY_SELECTORS 应包含 ' + sel);
    assert.ok(geomBlock.includes(`'${sel}'`), 'GEOM_OVERLAY_SELECTORS 应包含 ' + sel);
    assert.ok(moBlock.includes(cls), 'overlayMo node.matches 应包含 ' + cls);
  }
  assert.ok(!ovBlock.includes('.bw-dl-pop') && !geomBlock.includes('.bw-dl-pop') && !moBlock.includes('.bw-dl-pop'), '已移除历史废弃的 .bw-dl-pop 死选择器');
});

test('U10 项目中枢弹窗与顶栏服务浮层已登记 browser.js 遮挡让位白名单', () => {
  const ovStart = browserSrc.indexOf('const OVERLAY_SELECTORS = [');
  const geomStart = browserSrc.indexOf('const GEOM_OVERLAY_SELECTORS = new Set([');
  const moStart = browserSrc.indexOf('const overlayMo = new MutationObserver');
  const ovBlock = browserSrc.slice(ovStart, geomStart);
  const geomBlock = browserSrc.slice(geomStart, browserSrc.indexOf(']);', geomStart));
  const moBlock = browserSrc.slice(moStart, moStart + 2500);
  for (const sel of ['#ph-modal-root:not([hidden]):not(.hidden)', '.ph-svc-popover:not([hidden]):not(.hidden)']) {
    assert.ok(ovBlock.includes(`'${sel}'`), 'OVERLAY_SELECTORS 应包含 ' + sel);
    assert.ok(geomBlock.includes(`'${sel}'`), 'GEOM_OVERLAY_SELECTORS 应包含 ' + sel);
  }
  assert.ok(moBlock.includes('ph-modal-root'), 'overlayMo 应监听 #ph-modal-root');
  assert.ok(moBlock.includes('.ph-svc-popover'), 'overlayMo 应监听 .ph-svc-popover');
});

// ───────────────────────────── 汇总 ─────────────────────────────
(async () => {
  for (const { name, run } of cases) {
    try {
      await run();
      passed++;
      console.log('ok ' + name);
    } catch (error) {
      failures.push({ name, error });
      console.error('FAIL ' + name + '\n  ' + (error && error.stack ? error.stack.split('\n').slice(0, 5).join('\n  ') : error));
    }
  }
  if (failures.length) {
    console.error('浏览器与 UI 稳定性：' + passed + ' 通过 / ' + failures.length + ' 失败');
    process.exitCode = 1;
  } else {
    console.log('浏览器与 UI 稳定性：' + passed + ' 通过 / 0 失败');
  }
})();
