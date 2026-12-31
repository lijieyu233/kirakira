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

  await test('B3. deferBiliLoad / biliOpenBackground 路径不得绕过 autoPause', async () => {
    const src = read('renderer/study.js');
    const body = extractFunctionSource(src, 'activateVideoDescriptor');

    assert.ok(!/else if \(!deferBiliLoad \|\| pause === false\)/.test(body),
      '不得保留「pause === false 就跳过 deferBiliLoad」的旧分支（那会绕过自动暂停锁）');
    assert.ok(/else if \(!deferBiliLoad \|\| \(userInitiated === true && pause === false\)\)/.test(body),
      'biliOpenBackground 分支只允许 userInitiated===true 且 pause===false 时才绕过 defer');

    // 主进程 controlBiliPlayer 收到 pause:false 会 releaseStudyAutoPauseLock 真正起播
    assert.ok(!/const seekPause = typeof pause === 'boolean' \? pause : undefined;/.test(body),
      '不得把 pause 原样透传给 biliSeek：自动恢复场景会因此起播');
    assert.ok(/const seekPause = \(userInitiated === true && pause === false\) \? false : true;/.test(body),
      'biliSeek 的 pause 参数必须经 userInitiated 收敛');
  });

  await test('B4. seek() 保留用户显式播放语义，播放按钮/快捷键显式标记 userInitiated', async () => {
    const src = read('renderer/study.js');
    const body = extractFunctionSource(src, 'seek');
    assert.ok(body.includes('function seek(seconds, { pause, userInitiated = false } = {})'),
      'seek 应接受 userInitiated 意图标记');
    // seek() 是用户显式指令口（拖进度条 / 点字幕 / 跳播 / 快捷键），pause:false 必须如实执行，
    // 否则用户主动点播放反而永远播不了。防自动起播的收敛点在 activateVideoDescriptor。
    assert.ok(/if \(typeof pause === 'boolean'\) state\.paused = pause;/.test(body),
      'seek 必须如实执行调用方传入的 pause（显式用户指令），不得改写为暂停');

    // 唯一允许的主动起播入口（直走 biliControl，不强制无谓 seek；回退 biliSeek 同样显式传 userInitiated=true）
    const toggleBody = extractFunctionSource(src, 'togglePlayPause');
    assert.ok(/biliControl\(\{[\s\S]*pause:\s*nextPaused,[\s\S]*userInitiated:\s*true/.test(toggleBody),
      '播放按钮/Space 快捷键应直走 biliControl 并显式标记 userInitiated: true');
    assert.ok(/biliSeek\(state\.currentTime,\s*nextPaused,\s*undefined,\s*state\.biliUrl \|\| undefined,\s*true\)/.test(toggleBody),
      'biliSeek 回退分支同样应显式传 userInitiated: true');
    assert.ok(!/seek\(state\.currentTime, \{ pause: !state\.paused \}\)/.test(src),
      '不得存在未标记 userInitiated 的 seek 起播调用');
  });

  await test('B5. 仍保留后台播放产品语义：切标签/切空间不新增自动暂停', async () => {
    const browserSrc = read('renderer/browser.js');
    // 切标签与切空间路径不得注入暂停逻辑（浏览器标签用户主动播放的视频必须能后台继续响）
    assert.ok(!/selectMainTab[\s\S]{0,400}pauseMedia/.test(browserSrc),
      '切标签路径不得顺带暂停媒体');
    assert.ok(!/setTabScope[\s\S]{0,400}pauseMedia/.test(browserSrc),
      '切标签作用域路径不得顺带暂停媒体');
  });

  await test('B6. study:bili-state 轮询禁传 userGesture=true，自动暂停守卫与重挂/编码自愈契约完整', async () => {
    const mainSrc = read('main.js');
    const preloadSrc = read('preload.js');
    const studySrc = read('renderer/study.js');

    // 1) study:bili-state 轮询必须传 userGesture=false，避免反复注入 Sticky User Activation
    const biliStateStart = mainSrc.indexOf("ipcMain.handle('study:bili-state'");
    const biliStateEnd = mainSrc.indexOf("ipcMain.handle('study:bili-seek'", biliStateStart);
    assert.ok(biliStateStart > 0 && biliStateEnd > biliStateStart, '应定位到 study:bili-state 处理器');
    const biliStateBody = mainSrc.slice(biliStateStart, biliStateEnd);
    assert.ok(biliStateBody.includes('})()`, false);'), 'study:bili-state executeJavaScript 必须传 userGesture=false');
    assert.ok(!biliStateBody.includes('})()`, true);'), 'study:bili-state 不得再传 userGesture=true');

    // 2) installStudyAutoPauseGuard 需劫持 HTMLMediaElement.prototype.play + bwp-video，且 keydown 仅限 Space/Enter 无修饰键解锁
    const guardBody = extractFunctionSource(mainSrc, 'installStudyAutoPauseGuard');
    assert.ok(guardBody.includes('HTMLMediaElement.prototype.play'), '应劫持 HTMLMediaElement.prototype.play');
    assert.ok(guardBody.includes('patchCustomMedia') && guardBody.includes('BWP-VIDEO'), '应拦截自定义 bwp-video.play()');
    assert.ok(guardBody.includes("['play', 'playing', 'loadedmetadata', 'loadeddata', 'canplay', 'seeked', 'timeupdate']"), '应覆盖全媒体生命周期事件');
    assert.ok(guardBody.includes("!ev.ctrlKey && !ev.altKey && !ev.metaKey && (ev.key === ' ' || ev.key === 'Enter')"), 'keydown 解锁必须仅限无修饰键的 Space/Enter');
    assert.ok(guardBody.includes('window.__kirakiraCleanupAutoPauseGuard'), '解锁时应清理轮询与 MutationObserver');

    // 3) releaseStudyAutoPauseLock 应一并调用 cleanup 并递增 studyBiliLockEpoch
    const releaseBody = extractFunctionSource(mainSrc, 'releaseStudyAutoPauseLock');
    assert.ok(releaseBody.includes('__kirakiraCleanupAutoPauseGuard'), 'releaseStudyAutoPauseLock 应调用 cleanup');
    assert.ok(releaseBody.includes('studyBiliLockEpoch++'), 'releaseStudyAutoPauseLock 应递增 studyBiliLockEpoch');

    // 3b) 主进程 ensureStudyBiliView 的 before-input-event 解锁条件需过滤修饰键与连发（对齐渲染侧 unlockOnKey）
    const ensureStudyBody = extractFunctionSource(mainSrc, 'ensureStudyBiliView');
    const beforeInputIdx = ensureStudyBody.indexOf("wc.on('before-input-event'");
    assert.ok(beforeInputIdx > 0, '应定位到 ensureStudyBiliView before-input-event');
    const beforeInputSlice = ensureStudyBody.slice(beforeInputIdx, beforeInputIdx + 400);
    assert.ok(beforeInputSlice.includes('!input.isAutoRepeat && !input.control && !input.alt && !input.meta'), 'before-input-event 解锁应过滤修饰键与 isAutoRepeat');

    // 4) study:bili-dock-mount 透传 opts 且 paused !== false 时重武装防自动播放锁（await 期间被解锁则不回锁）
    assert.ok(preloadSrc.includes("biliDockMount: (rect, targetUrl, seekSec, opts) => ipcRenderer.invoke('study:bili-dock-mount', rect, targetUrl, seekSec, opts)"), 'preload 应透传 biliDockMount 的 opts');
    assert.ok(/biliDockMount\?\.\([\s\S]{0,220}paused:\s*state\.paused !== false/.test(studySrc), 'study.js biliDockMount 应传入 paused 意图');
    const mountStart = mainSrc.indexOf("ipcMain.handle('study:bili-dock-mount'");
    const mountEnd = mainSrc.indexOf("ipcMain.handle('study:bili-dock-bounds'", mountStart);
    const mountBody = mainSrc.slice(mountStart, mountEnd);
    assert.ok(mountBody.includes('shouldRearmAutoPause && studyBiliLockEpoch === lockEpochAtStart') && mountBody.includes('installStudyAutoPauseGuard(view, studyBiliInitialSeekSec)'), 'bili-dock-mount 复用已加载视图且未被期间解锁打断时应重武装防自动播放锁');

    // 5) healCodec 不得无条件传 autoPause: false
    const refreshStart = mainSrc.indexOf("ipcMain.handle('study:bili-dock-refresh'");
    const refreshEnd = mainSrc.indexOf("ipcMain.handle('study:bili-dock-hide'", refreshStart);
    const refreshBody = mainSrc.slice(refreshStart, refreshEnd);
    assert.ok(!refreshBody.includes('{ autoPause: false }'), 'healCodec 不得无条件关闭 autoPause');
    assert.ok(refreshBody.includes('autoPause: !(opts.resumePlaying === true && !studyBiliAutoPauseLock)'), 'healCodec 应尊重 resumePlaying 与 autoPauseLock');

    // 6) biliVideoKeyMain / isBiliVideoWebContents / study.js biliVideoKey 兼容地区前缀（/zh-Hans/video/BV...），且 scheduleBiliInitialSeek 复用/清理 did-stop-loading 监听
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
    const schedBody = extractFunctionSource(mainSrc, 'scheduleBiliInitialSeek');
    assert.ok(schedBody.includes('studyInitialSeekStopHandlers') && schedBody.includes("removeListener('did-stop-loading'"), 'scheduleBiliInitialSeek 应先摘除旧 did-stop-loading 监听避免上限告警');
    assert.ok(schedBody.includes('shouldPause') && schedBody.includes('if (pauseAfterSeek) v.pause();'), 'scheduleBiliInitialSeek 仅应在自动暂停锁开启时才暂停，不得误停用户已起播的视频');

    // 7) 播放控制/切视频/BV 大小写保真/元数据封面 IPC/侧栏收起标题栏避让静态契约
    const readerCss = read('renderer/reader-plus.css');
    const keyMainBody = extractFunctionSource(mainSrc, 'biliVideoKeyMain');
    assert.ok(keyMainBody.includes("'BV' + m[1].slice(2)") && !keyMainBody.includes('m[1].toUpperCase()'), 'biliVideoKeyMain 应保留 Base58 BV 大小写');
    const ctrlBody = extractFunctionSource(mainSrc, 'controlBiliPlayer');
    assert.ok(ctrlBody.includes('deltaSec') && ctrlBody.includes('isCurrentlyPaused') && ctrlBody.includes('BILI_LOGIN_REQUIRED') && ctrlBody.includes('tryCloseLoginMask') && ctrlBody.includes('.bpx-player-ctrl-play') && ctrlBody.includes('pApi.play()') && ctrlBody.includes('await Promise.resolve(v.play?.())'), 'controlBiliPlayer 应支持 delta、isCurrentlyPaused、登录遮罩关闭/透出与 250ms 复检');
    assert.ok(mainSrc.includes('kirakira-show-bili-login .bili-mini-mask:not(:empty):not([hidden])') && mainSrc.includes('__kirakiraLoginMaskMo') && mainSrc.includes("wc.on('media-started-playing'"), 'main.js 应支持安全透出/自动撤销 B 站登录遮罩并通过 media-started-playing 拦截片头偷跑');
    assert.ok(mainSrc.includes('!window.__kirakiraInitialSeekDone && target === 0'), 'guardMedia target===0 分支应受 __kirakiraInitialSeekDone 约束避免锁期间反复拖回 0');
    assert.ok(ctrlBody.includes('pauseArg === false && userInitiated !== false && targetUrl && isSafeBiliNavUrl(targetUrl)'), 'controlBiliPlayer 仅在用户主动起播且视图失配时才自动重导航');
    assert.ok(ctrlBody.includes("loadStudyBiliUrl(view, String(targetUrl).trim(), target ?? 0, { autoPause: false })"), '用户点播时若视图失配应自动重导航目标视频');
    assert.ok(mainSrc.includes("ipcMain.handle('study:bili-meta'") && mainSrc.includes('MAX_META_BYTES') && preloadSrc.includes("biliMeta: (url) => ipcRenderer.invoke('study:bili-meta', url)"), '应暴露带域名与响应体上限校验的 study:bili-meta 封面元数据接口');
    assert.ok(mainSrc.includes('normalizeBiliCoverUrl') && mainSrc.includes('studyBiliPendingRevision'), '应包含封面 URL 安全归一与 pendingRevision 防串扰');
    assert.ok(readerCss.includes('body[data-app-space="study"].sidebar-collapsed #study-center-bar') && readerCss.includes('padding-left: 40px'), '侧栏收起时中栏标题栏应左留白避让展开按钮');
  });

  console.log(`\n${passed} passed / 0 failed`);
})().catch((e) => {
  console.error(e && e.stack || e);
  process.exitCode = 1;
});
