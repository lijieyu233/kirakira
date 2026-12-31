// tests/browser-renderer-playback.test.js —— 渲染层黑屏/自动起播回归：
// A. renderer/browser.js：detached 状态回写、占位区瞬时塌陷防抖、显式隐藏不被延迟
// B. renderer/study.js：持久化恢复强制暂停、非用户触发路径不得自动起播或绕过 autoPause
// 单进程直接跑（node tests/browser-renderer-playback.test.js），不启动 Electron，不使用 child_process。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const rootDir = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('ok ' + name);
}

/* ---------------- A. renderer/browser.js 沙箱 ---------------- */

function browserFixture(options = {}) {
  const dom = new JSDOM(read('renderer/index.html'), {
    url: 'https://renderer.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  const calls = [];
  let activeTool = 'browser';
  // selectTab 返回值由用例控制：用于验证 detached: true 必须回写 nativeMounted
  let selectTabResult = { ok: true };
  let collapsed = false;

  w.MI = { toast() {} };
  w.Theme = { current: () => 'crimson', isLight: () => false };
  w.App = {
    root: null,
    getTool: () => activeTool,
    showTool(name) {
      if (activeTool === 'browser' && name !== 'browser') w.BrowserPanel.hide();
      activeTool = name;
      if (name === 'browser') w.BrowserPanel.show();
    },
    switchTool(name) { this.showTool(name); },
    closeBrowser() { this.showTool('project'); },
    setEditorCollapsed(next) {
      collapsed = !!next;
      d.body.classList.toggle('editor-collapsed', collapsed);
      if (activeTool === 'browser') w.BrowserPanel.syncEditorVisibility();
    },
    toggleSidebar() {},
    toggleRightSidebar() {},
    isEditorFullscreen: () => false,
    setEditorFullscreen() {},
  };
  w.Modal = {
    stack: [],
    show(box) {
      const mask = d.getElementById('modal-mask');
      mask.classList.remove('hidden');
      mask.append(box);
      this.stack.push(box);
    },
    hide() {
      this.stack.pop()?.remove();
      if (!this.stack.length) d.getElementById('modal-mask').classList.add('hidden');
    },
    prompt: async () => '名称',
    confirm: async () => true,
  };
  w.myIDE = {
    browser: {
      viewOpen: async (url, id, bounds) => {
        calls.push({ op: 'open', url, id, bounds: bounds || null });
        return { ok: true };
      },
      viewHide: async (opts) => {
        calls.push({ op: 'hide', snapshot: !!opts?.snapshot });
        return { ok: true, image: null, detached: true };
      },
      viewBounds: (rect) => calls.push({ op: 'bounds', rect }),
      viewNav: async (command) => calls.push({ op: 'nav', command }),
      closeTabs: async (ids) => calls.push({ op: 'close', ids }),
      // 与主进程契约一致：browser:tab-select 可能回 detached: true（主进程已摘除视图）
      selectTab: async (id) => {
        calls.push({ op: 'select', id });
        return selectTabResult;
      },
      setColorScheme: async (mode) => { calls.push({ op: 'scheme', mode }); return { ok: true }; },
      onState(cb) { w.__browserState = cb; },
      onCmd(cb) { w.__browserCmd = cb; },
      onNewTab() {},
    },
  };

  w.eval(read('renderer/browser-tabs.js'));
  w.eval(read('renderer/browser.js'));
  w.BrowserPanel.init();

  const viewEl = d.getElementById('browser-view');
  const setViewRect = (rect) => {
    Object.defineProperty(viewEl, 'getBoundingClientRect', {
      value: () => ({
        x: 0, y: 0, left: 0, top: 0, right: rect.width || 0, bottom: rect.height || 0,
        width: 0, height: 0, ...rect,
      }),
      configurable: true,
    });
  };
  setViewRect(options.viewRect || { x: 240, y: 72, left: 240, top: 72, right: 1200, bottom: 820, width: 960, height: 748 });

  return {
    w, d, calls, setViewRect,
    setSelectTabResult: (r) => { selectTabResult = r; },
    setTool: (name) => { activeTool = name; },
    q: (sel) => d.querySelector(sel),
    close() { try { w.BrowserPanel.hide(); } catch {} w.close(); },
  };
}

async function withBrowser(fn) {
  const f = browserFixture();
  try { await fn(f); } finally { f.close(); }
}

/* ---------------- B. renderer/study.js 源码契约抽取 ---------------- */

// 抽取 study.js 中某个具名 async/sync function 的完整源码（按大括号配平），
// 供 vm 里用桩环境执行，验证「恢复时强制暂停」等真实逻辑，避免只做字符串匹配。
function extractFunctionSource(src, name) {
  // 用纯字符串定位，避免名字里的边界被正则转义吞掉；同时兼容 `function x(` 与 `async function x(`
  const direct = src.indexOf(`function ${name}(`);
  const spaced = src.indexOf(`function ${name} (`);
  const hits = [direct, spaced].filter((i) => i >= 0);
  assert.ok(hits.length > 0, `应能在 renderer/study.js 中定位 ${name} 声明`);
  const declIdx = Math.min(...hits);
  // 形参可能带解构（如 `{ seekTo = undefined, pause = true }`），其花括号不是函数体：
  // 先配平形参列表的圆括号，再取其后第一个 `{` 作为函数体起点。
  const parenStart = src.indexOf('(', declIdx);
  assert.ok(parenStart > declIdx, `${name} 应有形参列表`);
  let parenDepth = 0, parenEnd = -1;
  for (let i = parenStart; i < src.length; i++) {
    const ch = src[i];
    if (ch === '(') parenDepth++;
    else if (ch === ')') {
      parenDepth--;
      if (parenDepth === 0) { parenEnd = i; break; }
    }
  }
  assert.ok(parenEnd > parenStart, `${name} 形参列表应可配平`);
  const braceStart = src.indexOf('{', parenEnd);
  assert.ok(braceStart > parenEnd, `${name} 应有函数体`);
  let depth = 0;
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(declIdx, i + 1);
    }
  }
  throw new Error(`未能配平 ${name} 的函数体`);
}

(async () => {
  /* ========== A1. detached: true 必须重置 nativeMounted，并能重新 viewOpen ========== */

  await test('A1. selectTab 返回 detached: true 时渲染层重置挂载态并重新 viewOpen，不再误判已挂载', async () => {
    await withBrowser(async ({ w, calls, setSelectTabResult }) => {
      w.BrowserPanel.show();
      // 两个作用域各准备一个真实页面，保证任一切换目标都具备可挂载条件
      w.BrowserPanel.setTabScope('browser');
      w.BrowserPanel.go('https://detach-space.test');
      await tick(30);
      w.BrowserPanel.setTabScope('dev');
      w.BrowserPanel.go('https://detach-dev.test');
      await tick(30);
      assert.ok(calls.some((c) => c.op === 'open'), '先正常挂载一次原生视图');

      // 主进程回 detached:true = 它已把视图摘了，渲染层必须同步把 nativeMounted 置 false，
      // 否则后续 syncBounds 会因「已挂载」而跳过 viewOpen。
      setSelectTabResult({ ok: true, detached: true });
      calls.length = 0;
      w.BrowserPanel.setTabScope('browser');
      await tick(40);
      assert.ok(calls.some((c) => c.op === 'select'), '切作用域会调用 selectTab');
      const opensAfterDetach = calls.filter((c) => c.op === 'open').length;
      assert.ok(opensAfterDetach >= 1,
        'detached:true 后必须重新 viewOpen 挂回，否则渲染层认为已挂载而主进程没有视图 → 黑底');
    });
  });

  await test('A2. browser:state 携带 detached: true 时同样重置挂载态，避免状态失步', async () => {
    await withBrowser(async ({ w, calls }) => {
      w.BrowserPanel.show();
      w.BrowserPanel.go('https://state-detach.test');
      await tick(30);
      assert.ok(calls.some((c) => c.op === 'open'), '先挂载');

      calls.length = 0;
      // 主进程 view-hide/切空间后自行摘视图，回推 detached:true
      w.BrowserPanel.onState({ tabId: w.BrowserPanel.activeTabId, detached: true });
      await tick(30);
      assert.ok(calls.some((c) => c.op === 'open'),
        'state.detached=true 必须触发重挂，否则 nativeMounted 与主进程长期失步');
    });
  });

  /* ========== A3. 瞬时塌陷防抖 ========== */

  await test('A3. 占位区瞬时塌陷到 <2px 时不在当前帧 viewHide，恢复尺寸后不闪黑也不重复挂载', async () => {
    await withBrowser(async ({ w, calls, setViewRect }) => {
      w.BrowserPanel.show();
      w.BrowserPanel.go('https://collapse-debounce.test');
      await tick(30);
      calls.length = 0;

      // 瞬时塌陷：折叠/拖拽动画中间帧
      setViewRect({ x: 240, y: 72, left: 240, top: 72, right: 240, bottom: 72, width: 0, height: 0 });
      w.BrowserPanel.syncBounds();
      assert.equal(calls.filter((c) => c.op === 'hide').length, 0,
        '瞬时塌陷不得在当前帧立刻摘掉原生视图（否则摘->挂之间必闪黑）');
      assert.equal(calls.filter((c) => c.op === 'bounds').length, 0,
        '塌陷时也不得发送 0x0 bounds 把视图压成黑块');

      // 120ms 内恢复（尺寸与塌陷前不同，模拟折叠动画结束后的最终布局）：
      // 只同步新 bounds，不 hide 也不重挂
      setViewRect({ x: 200, y: 72, left: 200, top: 72, right: 1160, bottom: 780, width: 960, height: 708 });
      w.BrowserPanel.syncBounds();
      const boundsAfterRestore = calls.filter((c) => c.op === 'bounds');
      assert.ok(boundsAfterRestore.length >= 1, '尺寸恢复后应直接同步新 bounds');
      assert.equal(boundsAfterRestore.at(-1).rect.width, 960, '同步的是恢复后的新宽度');
      assert.equal(boundsAfterRestore.at(-1).rect.height, 708, '同步的是恢复后的新高度');

      await tick(180);
      assert.equal(calls.filter((c) => c.op === 'hide').length, 0,
        '120ms 观察窗内恢复尺寸就不该 hide（防抖生效）');
      assert.equal(calls.filter((c) => c.op === 'open').length, 0,
        '既然没摘过视图，就不该重新 viewOpen（避免重复挂载闪黑）');
    });
  });

  await test('A4. 持续塌陷满观察窗后才真正 viewHide，随后尺寸恢复能重新挂载', async () => {
    await withBrowser(async ({ w, calls, setViewRect }) => {
      w.BrowserPanel.show();
      w.BrowserPanel.go('https://collapse-sustained.test');
      await tick(30);
      calls.length = 0;

      setViewRect({ x: 240, y: 72, left: 240, top: 72, right: 240, bottom: 72, width: 0, height: 0 });
      w.BrowserPanel.syncBounds();
      assert.equal(calls.filter((c) => c.op === 'hide').length, 0, '当帧仍不 hide');

      await tick(180);
      assert.ok(calls.some((c) => c.op === 'hide'),
        '持续塌陷超过观察窗后必须真正摘掉原生视图，避免 0x0 视图残留');

      calls.length = 0;
      setViewRect({ x: 240, y: 72, left: 240, top: 72, right: 1200, bottom: 820, width: 960, height: 748 });
      w.BrowserPanel.syncBounds();
      await tick(30);
      assert.ok(calls.some((c) => c.op === 'open'),
        '从塌陷恢复为有效尺寸且 nativeMounted 已为 false 时必须重新挂载');
    });
  });

  await test('A5. 显式隐藏（弹层遮挡 / 切编辑器）保持即时，不受塌陷防抖延迟', async () => {
    await withBrowser(async ({ w, d, calls }) => {
      w.BrowserPanel.show();
      w.BrowserPanel.go('https://explicit-hide.test');
      await tick(30);
      calls.length = 0;

      const box = d.createElement('div');
      w.Modal.show(box);
      await tick(40);
      assert.ok(calls.some((c) => c.op === 'hide'),
        '打开覆盖占位区的弹层必须立即摘除原生视图，绝不能被 120ms 防抖推迟（否则原生层盖住弹层）');
      w.Modal.hide();
      await tick(40);
    });
  });

  await test('A6. 严禁新增自动暂停：切标签/切空间路径本身不得暂停媒体，后台播放语义保留', async () => {
    const src = read('renderer/browser.js');
    // 只锁「切换路径」，不锁用户主动点击（导入学习空间 / 立即阅读）时的合理暂停
    for (const fnName of ['selectMainTab', 'setTabScope', 'activateTab', 'presentTab', 'syncBounds']) {
      const body = extractFunctionSource(src, fnName);
      assert.ok(!/pauseMedia|pauseAllAudible/.test(body),
        `${fnName} 不得顺带暂停媒体：用户主动播放的浏览器视频/音乐切到后台或切空间应继续响`);
    }
    // 既有暂停点必须仍是「用户主动操作」的处理器内部（导入学习空间 / 立即阅读）
    const pauseSites = src.split('pauseAllAudible: true').length - 1;
    assert.ok(pauseSites <= 2, '暂停媒体只应出现在用户主动点击的既有入口，不得扩散到切换路径');
  });

  /* ========== B. study.js 自动起播回归 ========== */

  await test('B1. activateVideoDescriptor 在非用户主动触发时强制 state.paused = true', async () => {
    const src = read('renderer/study.js');
    const body = extractFunctionSource(src, 'activateVideoDescriptor');
    assert.ok(/userInitiated/.test(body), 'activateVideoDescriptor 应接受 userInitiated 意图标记');
    assert.ok(/state\.paused\s*=\s*\(userInitiated === true && pause === false\) \? false : true/.test(body),
      '只有 userInitiated===true 且 pause===false 才允许进入未暂停态，其余一律强制暂停');
  });

  await test('B2. 恢复会话路径以暂停态进入，且本地视频 play() 受 userInitiated 双保险约束', async () => {
    const src = read('renderer/study.js');

    // 恢复入口（loadScopePlaylist 内激活 activeEntry）必须显式强制暂停
    const activeEntryIdx = src.indexOf('const activeEntry = activePlaylistVideo();');
    assert.ok(activeEntryIdx > 0, '应定位到恢复会话时激活 activeEntry 的位置');
    const restoreBlock = src.slice(activeEntryIdx, activeEntryIdx + 600);
    assert.ok(/state\.paused = true;/.test(restoreBlock),
      '从存储/项目恢复学习台状态时必须显式强制 state.paused = true');
    assert.ok(/activateVideoDescriptor\(activeEntry, \{ pause: true/.test(restoreBlock),
      '恢复时必须以 pause:true 激活，绝不因残留 paused:false 自动起播');

    // 本地视频起播必须同时满足 userInitiated 与 pause === false
    assert.ok(!/if \(!popoutMode && state\.paused === false\) Promise\.resolve\(videoEl\.play\?\.\(\)\)/.test(src),
      '不得保留仅凭 state.paused === false 就 videoEl.play() 的旧逻辑');
    assert.ok(/userInitiated === true && pause === false && state\.paused === false/.test(src),
      'videoEl.play() 必须同时校验 userInitiated 与 pause === false');
  });

  await test('B3. 方案 A：恢复/未激活态零后台加载，绝不调用 biliOpenBackground', async () => {
    const src = read('renderer/study.js');
    const body = extractFunctionSource(src, 'activateVideoDescriptor');

    assert.ok(body.includes('if (!biliActivated)'), 'activateVideoDescriptor 必须拦截未激活 B 站态');
    assert.ok(!body.includes('biliOpenBackground'), 'activateVideoDescriptor 不得再后台调用 biliOpenBackground');
    const mountFn = extractFunctionSource(src, 'shouldMountMiniDock');
    assert.ok(mountFn.includes('if (!biliActivated) return false;'), 'shouldMountMiniDock 在未激活态必须返回 false');
    const pollFn = extractFunctionSource(src, 'syncBiliPolling');
    assert.ok(pollFn.includes('(biliActivated || popoutMode)'), '未激活封面态不得开启 biliPollTimer 轮询');
  });

  await test('B4. 方案 A：B 站模式切断外挂遥控（播放/快进退/倍速/音量），仅保留单向时间戳跳转', async () => {
    const src = read('renderer/study.js');
    const toggleBody = extractFunctionSource(src, 'togglePlayPause');
    assert.ok(!toggleBody.includes('biliControl') && !toggleBody.includes('biliSeek'),
      'B 站模式下 togglePlayPause 不得再遥控 B 站播放器');
    assert.ok(toggleBody.includes('activateBiliPlayback'), '未激活态调用 togglePlayPause 仅展开原生播放器');

    const relBody = extractFunctionSource(src, 'seekRelative');
    assert.ok(!relBody.includes('biliControl') && !relBody.includes('biliSeek'),
      'B 站模式下 seekRelative 不得再遥控 B 站播放器');

    const rateBody = extractFunctionSource(src, 'setPlaybackRate');
    assert.ok(!rateBody.includes('biliRate') && !rateBody.includes('biliSeek'),
      'B 站模式下 setPlaybackRate 不得再遥控 B 站播放器');

    const audioBody = extractFunctionSource(src, 'sendBiliAudioNow');
    assert.ok(!audioBody.includes('biliControl'), 'sendBiliAudioNow 不得再向 B 站下发音量遥控');

    const seekBody = extractFunctionSource(src, 'seek');
    assert.ok(seekBody.includes('activateBiliPlayback({ explicitSeek: true })'),
      '未激活态点击字幕/大纲时间戳应带 explicitSeek 激活加载');
    assert.ok(seekBody.includes('pause === true ? true : undefined'),
      '已激活 B 站态单向 seek 不得传 pause:false 干扰原生播控');
  });

  await test('B5. 仍保留后台播放产品语义：切标签/切空间不新增自动暂停', async () => {
    const browserSrc = read('renderer/browser.js');
    // 切标签与切空间路径不得注入暂停逻辑（浏览器标签用户主动播放的视频必须能后台继续响）
    assert.ok(!/selectMainTab[\s\S]{0,400}pauseMedia/.test(browserSrc),
      '切标签路径不得顺带暂停媒体');
    assert.ok(!/setTabScope[\s\S]{0,400}pauseMedia/.test(browserSrc),
      '切标签作用域路径不得顺带暂停媒体');
  });

  await test('B6. 方案 A 主进程契约：剥离黑魔法、z-index: 9000、isLoading() 零 JS、原生 ?t= 与 popout 按需建视图', async () => {
    const mainSrc = read('main.js');
    const preloadSrc = read('preload.js');
    const studySrc = read('renderer/study.js');

    // 1) study:bili-state 在 loading 期间早退（零 executeJavaScript），常规轮询传 userGesture=false
    const biliStateStart = mainSrc.indexOf("ipcMain.handle('study:bili-state'");
    const biliStateEnd = mainSrc.indexOf("ipcMain.handle('study:bili-seek'", biliStateStart);
    assert.ok(biliStateStart > 0 && biliStateEnd > biliStateStart, '应定位到 study:bili-state 处理器');
    const biliStateBody = mainSrc.slice(biliStateStart, biliStateEnd);
    assert.ok(biliStateBody.includes('wc.isLoading()') && biliStateBody.includes('loading: true'), 'study:bili-state 在 loading 期间必须提前返回');
    assert.ok(biliStateBody.includes('})()`, false);'), 'study:bili-state executeJavaScript 必须传 userGesture=false');
    assert.ok(!biliStateBody.includes('})()`, true);'), 'study:bili-state 不得再传 userGesture=true');

    // 1b) wakeStudyMiniView 在 loading 期间不得堆叠 executeJavaScript
    const wakeBody = extractFunctionSource(mainSrc, 'wakeStudyMiniView');
    assert.ok(wakeBody.includes("typeof wc.isLoading === 'function' && wc.isLoading()) return;"),
      'wakeStudyMiniView 在 wc.isLoading() 时必须跳过 executeJavaScript');

    // 2) 彻底移除旧自动暂停/monkey-patch/登录遮罩隐藏黑魔法
    for (const removed of [
      'installStudyAutoPauseGuard',
      'releaseStudyAutoPauseLock',
      'scheduleBiliInitialSeek',
      'studyBiliAutoPauseLock',
      'studyBiliLockEpoch',
      'studyInitialSeekStopHandlers',
      'HTMLMediaElement.prototype.play',
      'kirakira-show-bili-login',
      '.bili-mini-mask { display: none',
    ]) {
      assert.ok(!mainSrc.includes(removed), `main.js 不得再包含旧反制代码: ${removed}`);
    }
    const ensureStudyBody = extractFunctionSource(mainSrc, 'ensureStudyBiliView');
    assert.ok(!ensureStudyBody.includes("wc.on('media-started-playing'"),
      'ensureStudyBiliView 不得再绑定 media-started-playing 抢停守卫');

    // 3) STUDY_BILI_MINI_CSS z-index 降至 9000（低于 .bili-mini-mask 10010）并屏蔽非登录浮条
    const cssStart = mainSrc.indexOf('const STUDY_BILI_MINI_CSS = `');
    const cssEnd = mainSrc.indexOf('`;', cssStart);
    const miniCss = mainSrc.slice(cssStart, cssEnd);
    assert.ok(miniCss.includes('z-index: 9000 !important;'), '#bilibili-player z-index 必须降至 9000');
    assert.ok(!miniCss.includes('bili-mini-mask'), '不得用 CSS 隐藏 .bili-mini-mask');
    assert.ok(miniCss.includes('.unlogin-popover') && miniCss.includes('.vip-login-tip'), '应继续隐藏非登录推广浮条');
    assert.ok(!miniCss.includes('.video-toolbar-container') && !miniCss.includes('.video-info-container') && !miniCss.includes('.left-container-under-player'),
      'STUDY_BILI_MINI_CSS 不得隐藏页面布局锚点以免触发 B 站 data-screen="mini"');
    assert.ok(miniCss.includes('#bilibili-player .bpx-player-container[data-screen]'),
      'STUDY_BILI_MINI_CSS 需提升选择器优先级压过 data-screen z-index');
    assert.ok(miniCss.includes('#bilibili-player .bpx-player-control-wrap') && miniCss.includes('#bilibili-player .bpx-player-control-entity'),
      'STUDY_BILI_MINI_CSS 需保底保持控制条容器 display: block');

    // 4) loadStudyBiliUrl 用原生 ?t= 续播且不污染 biliVideoKeyMain，支持显式一次性 seek 兜底
    const loadBody = extractFunctionSource(mainSrc, 'loadStudyBiliUrl');
    assert.ok(loadBody.includes('buildBiliSeekUrl(targetUrl, normalizedSeek)'), 'loadStudyBiliUrl 应构造带 ?t= 的 navUrl');
    assert.ok(loadBody.includes('studyBiliPendingUrl = targetUrl;'), 'studyBiliPendingUrl 应保留原始不带 t 的 URL');
    assert.ok(loadBody.includes('explicitSeek === true && normalizedSeek >= 1') && loadBody.includes("wc.once('did-finish-load'"),
      '显式 #study-seek= 激活应提供单次 did-finish-load 兜底定位');

    // 5) study:popout-open 在无视图或 URL 失配时按需建视图并加载
    const popStart = mainSrc.indexOf("ipcMain.handle('study:popout-open'");
    const popEnd = mainSrc.indexOf("ipcMain.handle('study:popout-close'", popStart);
    const popBody = mainSrc.slice(popStart, popEnd);
    assert.ok(popBody.includes('ensureStudyBiliView()') && popBody.includes('loadStudyBiliUrl('),
      'study:popout-open 在未激活封面态点击浮窗时应按需创建并加载 B 站视图');
    assert.ok(popBody.includes("activeAppSpace === 'bookshelf' || activeAppSpace === 'browser'"),
      'study:popout-open 仍须遵守空间拦截门禁');

    // 6) unmuteStudyViewIfHiddenMuted 仅在 studyBiliMutedByHide 为真时解除静音
    const unmuteBody = extractFunctionSource(mainSrc, 'unmuteStudyViewIfHiddenMuted');
    assert.ok(unmuteBody.includes('if (!studyBiliMutedByHide) return;'), '仅解除因隐藏而设置的静音');

    // 7) 保留 controlBiliPlayer 简洁单向语义（无登录遮罩探测/模拟点击/250ms 延迟）
    const ctrlBody = extractFunctionSource(mainSrc, 'controlBiliPlayer');
    assert.ok(!ctrlBody.includes('tryCloseLoginMask') && !ctrlBody.includes('BILI_LOGIN_REQUIRED') && !ctrlBody.includes('bpx-player-ctrl-play'),
      'controlBiliPlayer 不得再做登录遮罩探测或模拟点击播放按钮');
    assert.ok(ctrlBody.includes('deltaSec') && ctrlBody.includes('JSON.stringify(mutedArg)})`, false);'),
      'controlBiliPlayer 应保持单向 userGesture=false');

    // 8) biliVideoKeyMain / isBiliVideoWebContents / study.js biliVideoKey 兼容地区前缀且保留 Base58 BV 大小写
    assert.ok(mainSrc.includes('BILI_VIDEO_PATH_RE') && mainSrc.includes('BILI_VIDEO_KEY_RE'), 'main.js 应统一定义含可选地区前缀的 B 站视频正则');
    const pathReMatch = /const BILI_VIDEO_PATH_RE = (\/[^;]+\/i);/.exec(mainSrc);
    const keyReMatch = /const BILI_VIDEO_KEY_RE = (\/[^;]+\/i);/.exec(mainSrc);
    assert.ok(pathReMatch && keyReMatch, '应解析到 BILI_VIDEO_*_RE');
    const pathRe = eval(pathReMatch[1]);
    const keyRe = eval(keyReMatch[1]);
    for (const p of ['/video/BV1uv411q7Mv/', '/zh-Hans/video/BV1uv411q7Mv/', '/zh-Hant/video/BV1uv411q7Mv/', '/en/bangumi/play/ep123456/']) {
      assert.ok(pathRe.test(p), `BILI_VIDEO_PATH_RE 应匹配 ${p}`);
      assert.ok(keyRe.exec(p)?.[1], `BILI_VIDEO_KEY_RE 应提取 ${p} 的视频 ID`);
    }
    assert.ok(!pathRe.test('/zh-Hans/'), '不应误匹配无视频路径的首页');
    assert.ok(studySrc.includes('[a-z]{2}(?:-[a-z]{2,4})?'), 'study.js biliVideoKey 应同步兼容地区前缀');

    const keyMainBody = extractFunctionSource(mainSrc, 'biliVideoKeyMain');
    assert.ok(keyMainBody.includes("'BV' + m[1].slice(2)") && !keyMainBody.includes('m[1].toUpperCase()'), 'biliVideoKeyMain 应保留 Base58 BV 大小写');

    // 9) study:bili-meta 封面元数据接口 + 侧栏收起避让 + study:bili-state loading 不覆盖进度
    const readerCss = read('renderer/reader-plus.css');
    assert.ok(mainSrc.includes("ipcMain.handle('study:bili-meta'") && mainSrc.includes('MAX_META_BYTES') && preloadSrc.includes("biliMeta: (url) => ipcRenderer.invoke('study:bili-meta', url)"), '应暴露带域名与响应体上限校验的 study:bili-meta 封面元数据接口');
    assert.ok(mainSrc.includes('normalizeBiliCoverUrl') && mainSrc.includes('studyBiliPendingRevision'), '应包含封面 URL 安全归一与 pendingRevision 防串扰');
    assert.ok(readerCss.includes('body[data-app-space="study"].sidebar-collapsed #study-center-bar') && readerCss.includes('padding-left: 40px'), '侧栏收起时中栏标题栏应左留白避让展开按钮');
    assert.ok(studySrc.includes('if (res.loading === true)'), 'syncFromBilibili 遇到 loading:true 必须提前返回防止覆盖进度');
    assert.ok(studySrc.includes('#study-more-btn') && studySrc.indexOf('id="study-more-btn"') > studySrc.indexOf('class="study-assets-group"'),
      '#study-more-btn 必须迁入 .study-action-strip > .study-assets-group');
  });

  console.log(`\n${passed} passed / 0 failed`);
})().catch((e) => {
  console.error(e && e.stack || e);
  process.exitCode = 1;
});
