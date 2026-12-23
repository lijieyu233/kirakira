// tests/browser-playback-stability.test.js —— 内置浏览器「黑屏」与「非预期自动播放」回归测试。
//
// 背景（实测踩过的坑，改动前请先读）：
//  · 黑屏：后台标签被 Chromium 节流 → 视频解帧/合成管线冻结，切回来只剩黑帧（声音照旧）。
//    另有一批「视图没挂回 contentView」「死视图残留 activeId」的路径，同样表现为黑屏。
//  · 非预期自动播放：executeJavaScript 的 userGesture=true 会向文档注入 Sticky User Activation，
//    直接击穿 main.js 顶部的 autoplay-policy=document-user-activation-required；再加上
//    pauseAll 在「页面还没有 video」时就点 .bpx-player-ctrl-play（该键在暂停态是「播放」语义），
//    以及 2500ms 自动 disarm 让 B 站 >2.5s 后的缓冲续播突破暂停锁。
//  · 产品语义（必须保住）：用户主动播放的视频/音乐，切到后台标签或切到开发/阅读空间时可以继续响。
//    因此这里只断言「拦住误触发/反弹/偷播」，不要求把所有后台音频一律打死。
//
// 本文件单进程直跑：node tests/browser-playback-stability.test.js
// 不启动 Electron、不 require('child_process')。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const rootDir = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
const mainSrc = read('main.js');

let passed = 0;
const failures = [];
// 同步/异步用例统一排队按顺序执行：JSDOM 的「>2.5s 仍被拦停」那条必须真的等过去，
// 用 setImmediate 让路不管用，否则等于没测到点。
const cases = [];
function test(name, run) { cases.push({ name, run }); }

const stripLineComments = (s) => s.replace(/^\s*\/\/.*$/gm, '');

// 取出某个顶层函数的源码片段（从 function 声明开始到下一个顶层 function 声明之前）。
function sliceFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.ok(start > 0, '定位 ' + name + ' 源码失败');
  const nextFn = src.indexOf('\nfunction ', start + 1);
  const nextAsync = src.indexOf('\nasync function ', start + 1);
  const candidates = [nextFn, nextAsync].filter((i) => i > start);
  const end = candidates.length ? Math.min(...candidates) : src.length;
  return src.slice(start, end);
}

// ───────────────────────────── 源码断言 ─────────────────────────────

test('A1 pauseWebContentsMedia 的 execJsWithTimeout 一律 userGesture=false（不注入 Sticky User Activation）', () => {
  const fnSrc = sliceFn(mainSrc, 'pauseWebContentsMedia');
  const calls = fnSrc.match(/execJsWithTimeout\([^)]*\)/g) || [];
  assert.ok(calls.length >= 3, '应至少有三处 execJsWithTimeout 调用，实际 ' + calls.length);
  for (const call of calls) {
    // 形如 execJsWithTimeout(wc, pauseScript, false, 300)
    assert.ok(
      /,\s*false\s*,/.test(call),
      '所有 execJsWithTimeout 必须传 userGesture=false，违规调用：' + call
    );
    assert.ok(!/,\s*true\s*,/.test(call), '绝不能传 userGesture=true，违规调用：' + call);
  }
});

test('A2 无媒体元素时不误点 .bpx-player-ctrl-play（只认 stillPlaying）', () => {
  const fnSrc = stripLineComments(sliceFn(mainSrc, 'buildBrowserPauseMediaScript'));
  assert.ok(!/stillPlaying\s*\|\|\s*!els\.length/.test(fnSrc), '必须删掉 stillPlaying || !els.length 的误点逻辑');
  assert.ok(/stillPlaying\s*&&\s*playBtn/.test(fnSrc), '点兜底暂停键必须先确认 stillPlaying');
  // 兜底点击必须被 stillPlaying 守卫，不能出现裸的 playBtn.click()
  assert.ok(!/if\s*\(\s*playBtn\s*&&/.test(fnSrc), '不得存在仅凭 playBtn 存在就 click 的分支');
});

test('A2 防反弹锁不再 2500ms 自动 disarm，保留 150/500ms 补停，仅可信交互解除', () => {
  const fnSrc = sliceFn(mainSrc, 'buildBrowserPauseMediaScript');
  assert.ok(!/setTimeout\(\s*disarm\s*,\s*2500\s*\)/.test(fnSrc), '必须删除 2500ms 自动 disarm 定时器');
  assert.ok(!/Date\.now\(\)\s*\+\s*2500/.test(fnSrc), '必须删除 2.5s deadline 判定');
  assert.ok(/150\s*\)/.test(fnSrc) && /500\s*\)/.test(fnSrc), '保留 150ms 与 500ms 两次补停');
  assert.ok(/isTrusted\s*===\s*false/.test(fnSrc), '只有可信交互才撤锁，伪造事件不算');
  assert.ok(/__kkDisarmPauseGuard\s*=\s*disarm/.test(fnSrc), '保留显式解除入口 window.__kkDisarmPauseGuard');
});

test('A3 restoreBwImportAutoMute 不再无条件撤锁，且先停偷播再解除静音', () => {
  const fnSrc = stripLineComments(sliceFn(mainSrc, 'restoreBwImportAutoMute'));
  // 撤锁调用必须被 bwImportAutoMuted 判定之后才可能发生；全文不得出现无条件撤锁
  assert.ok(
    !/clearBwImportMuteTimers\(wc\);\s*try\s*\{\s*wc\.executeJavaScript\('window\.__kkDisarmPauseGuard/.test(fnSrc),
    '不得在进入函数时无条件执行 __kkDisarmPauseGuard'
  );
  assert.ok(!fnSrc.includes("executeJavaScript('window.__kkDisarmPauseGuard"), '不应再主动撤锁，交给可信交互自动解除');
  assert.ok(/bwImportAutoMuted\.has\(wc\)/.test(fnSrc), '先判断是否曾被兜底静音');
  assert.ok(/isCurrentlyAudible/.test(fnSrc), '解除静音前用 isCurrentlyAudible 复检是否仍在响');
  assert.ok(
    /pauseWebContentsMedia\(wc,\s*\{\s*armAutoMuteRecheck:\s*false\s*\}\)/.test(fnSrc),
    '仍在播放时先以 armAutoMuteRecheck:false 再停一次'
  );
  assert.ok(fnSrc.indexOf('pauseWebContentsMedia') < fnSrc.indexOf('setAudioMuted(false)'),
    '必须先停播、再解除静音（顺序反了等于放声）');
});

test('A4 学习台控制口支持 userInitiated，userInitiated:false 时强制 userGesture=false', () => {
  const fnSrc = sliceFn(mainSrc, 'controlBiliPlayer');
  assert.ok(/userInitiated/.test(fnSrc), 'controlBiliPlayer 必须接受 userInitiated 字段');
  assert.ok(
    /pauseArg\s*===\s*false\s*&&\s*userInitiated\s*!==\s*false/.test(fnSrc),
    '只有 pauseArg===false 且 userInitiated!==false 才传 userGesture=true'
  );
  // 原来的裸 `pauseArg === false` 极性作为 userGesture 不再允许
  assert.ok(!/\}\s*\)\s*`\s*,\s*pauseArg\s*===\s*false\s*\)/.test(fnSrc), '不得再用裸 pauseArg===false 当 userGesture');
});

test('A4 阅读 PiP 挂载不对「自动静音 / 用户静音」视图强行解除静音', () => {
  const fnSrc = sliceFn(mainSrc, 'mountReaderPipView');
  assert.ok(/bwImportAutoMuted\.has\(view\.webContents\)/.test(fnSrc), '必须排除 bwImportAutoMuted');
  assert.ok(/bwMutedTabs/.test(fnSrc), '必须排除 bwMutedTabs 里的用户手动静音');
  assert.ok(
    /if\s*\(!autoMuted\s*&&\s*!userMuted[\s\S]{0,160}?setAudioMuted\(false\)/.test(fnSrc),
    '仅在既非自动静音、也非用户静音时才恢复非静音'
  );
  // 不允许出现「先 try 包一层就无条件 setAudioMuted(false)」的旧写法
  assert.ok(!/try\s*\{\s*if\s*\(typeof view\.webContents\.setAudioMuted === 'function'\)\s*\{\s*\n\s*view\.webContents\.setAudioMuted\(false\);/.test(fnSrc),
    '不得保留无条件的 setAudioMuted(false)');
});

test('B5 createBwView 的 webPreferences 内联 backgroundThrottling: false', () => {
  const fnSrc = sliceFn(mainSrc, 'createBwView');
  assert.ok(/webPreferences\s*:\s*\{[\s\S]*?backgroundThrottling\s*:\s*false[\s\S]*?\}/.test(fnSrc),
    'createBwView 的 webPreferences 必须内联 backgroundThrottling: false');
  assert.ok(/partition\s*:\s*BROWSER_PARTITION/.test(fnSrc), '保留原有 partition 配置');
});

test('B6 applyBiliCodecPreference 在 disable-gpu 时把 AV1(13) 与 HEVC(12) 都降级为 7', () => {
  const fnSrc = sliceFn(mainSrc, 'applyBiliCodecPreference');
  assert.ok(/hasSwitch\('disable-gpu'\)/.test(fnSrc), '必须检测 disable-gpu 开关');
  assert.ok(/\(\s*forceWrite\s*,\s*noGpu\s*\)/.test(fnSrc), 'noGpu 必须作为 IIFE 参数传入避免模板插值');
  assert.ok(/JSON\.stringify\(!!isNoGpu\)/.test(fnSrc), '调用处应显式传入 JSON.stringify(!!isNoGpu)');
  assert.ok(/cur\s*===\s*13\s*&&\s*noGpu/.test(fnSrc), '无 GPU 时 AV1(13) 也要纳入改写');
  assert.ok(/cur\s*===\s*12/.test(fnSrc), 'HEVC(12) 保持原有降级');
  assert.ok(/videoCodec\s*=\s*7/.test(fnSrc), '统一降级为 7（H.264/AVC）');
  assert.ok(/prof\.media\.videoCodec\s*=\s*7/.test(fnSrc), '真正写入 videoCodec=7');
});

test('B7 refreshBwViewPaint 具备节流解除 / 1px 抖动 / invalidate，并接入三处路径', () => {
  const fnSrc = sliceFn(mainSrc, 'refreshBwViewPaint');
  assert.ok(/setBackgroundThrottling\(false\)/.test(fnSrc), '刷新必须解除后台节流');
  assert.ok(/width\s*:\s*cur\.width\s*\+\s*1/.test(fnSrc), '做一次 width+1 的 1px 抖动');
  assert.ok(/view\.setBounds\(cur\)/.test(fnSrc), '抖动后恢复原 bounds');
  assert.ok(/cur\.width\s*>\s*40\s*&&\s*cur\.height\s*>\s*30/.test(fnSrc), '仅在宽高 > 40/30 时抖动');
  assert.ok(/invalidate\(\)/.test(fnSrc), '刷新必须调用 invalidate()');

  // 接入路径
  assert.ok(/mainWindow\.on\('restore',\s*refreshMountedNativeViews\)/.test(mainSrc), 'restore 接刷新');
  assert.ok(/mainWindow\.on\('show',\s*refreshMountedNativeViews\)/.test(mainSrc), 'show 接刷新');
  // refreshMountedNativeViews 是 const 箭头函数，不是 function 声明
  const rmnStart = mainSrc.indexOf('const refreshMountedNativeViews');
  const rmnEnd = mainSrc.indexOf("mainWindow.on('restore'", rmnStart);
  assert.ok(rmnStart > 0 && rmnEnd > rmnStart, '定位 refreshMountedNativeViews');
  const refreshMounted = mainSrc.slice(rmnStart, rmnEnd);
  assert.ok(/refreshBwViewPaint\(bwView\)/.test(refreshMounted), 'restore/show 对 bwView 调用 refreshBwViewPaint');

  const viewOpen = mainSrc.slice(mainSrc.indexOf("ipcMain.handle('browser:view-open'"), mainSrc.indexOf("ipcMain.handle('browser:tab-select'"));
  // 发声中的页面（播放中的视频/音乐）不做 1px bounds 抖动：抖动会打扰解码与播放器布局，
  // 只对静音页面重绘。新写法 refreshBwViewPaint(v, { jitter: !audible })，旧写法仍兼容。
  assert.ok(/refreshBwViewPaint\(v(\)|,\s*\{\s*jitter:\s*!audible\s*\}\))/.test(viewOpen),
    'view-open 重挂已有视图时调用 refreshBwViewPaint(v) 或带 jitter 语义的等价写法');
  assert.ok(/isCurrentlyAudible/.test(viewOpen), 'view-open 必须先查 isCurrentlyAudible 再决定是否抖动');
  assert.ok(/setBackgroundThrottling\(false\)/.test(viewOpen) && /invalidate\(\)/.test(viewOpen), 'view-open 加载新 URL 时也重置节流并 invalidate');

  const tabSelect = mainSrc.slice(mainSrc.indexOf("ipcMain.handle('browser:tab-select'"), mainSrc.indexOf("ipcMain.handle('browser:tab-mute'"));
  assert.ok(/refreshBwViewPaint\(selected\)/.test(tabSelect), 'tab-select 调用 refreshBwViewPaint(selected)');
  assert.ok(/addChildView\(selected\)/.test(tabSelect), 'tab-select 确保 selected 已挂入 contentView');
  assert.ok(/getOverlayChildViews\(cv\)/.test(tabSelect), 'tab-select 按 getOverlayChildViews 维持浮层置顶');
  assert.ok(/const detached\s*=\s*Boolean\(bwHideDesired\s*\|\|\s*activeAppSpace\s*===\s*'bookshelf'\)/.test(tabSelect),
    'tab-select 计算 detached');
  assert.ok(/return\s*\{\s*ok:\s*true,\s*detached\s*\}/.test(tabSelect), 'tab-select 返回对象携带 detached');
  assert.ok(/detached,/.test(tabSelect), 'sendBrowserState 负载携带 detached 字段');
});

test('B8 browser-tab-views.select 不残留死视图，browser-color-scheme 的 CDP 异常温和降级', () => {
  const tabViewsSrc = read('src/main/browser/browser-tab-views.js');
  assert.ok(/const next = get\(id\)/.test(tabViewsSrc), 'select 先判定目标是否存活并清理死条目');
  assert.ok(/activeId = next \? id : null/.test(tabViewsSrc), 'activeId 绝不指向已不存在的 id');
  assert.ok(/if \(cur && cur !== next && !keepOldAttached\) detach\(cur\)/.test(tabViewsSrc), '只有目标可信且非 keepOldAttached 时才提前摘旧视图');

  const schemeSrc = read('src/main/browser/browser-color-scheme.js');
  assert.ok(/const debuggerOf/.test(schemeSrc), '提供 debugger 安全取值');
  assert.ok(/const isAttached/.test(schemeSrc), '提供 attach 状态安全判定');
  assert.ok(/catch\{\s*\n?\s*\/\/ attach 失败/.test(schemeSrc) || /attach 失败最常见/.test(schemeSrc),
    'attach 失败必须降级而不是抛出打断首帧');
  assert.ok(/firstError/.test(schemeSrc), '单个 target 失败不中断其余 target');
});

// ───────────────────── JSDOM 行为测试（真跑脚本） ─────────────────────

function buildPauseScriptBody() {
  const fnStart = mainSrc.indexOf('function buildBrowserPauseMediaScript()');
  const fnEnd = mainSrc.indexOf('function execJsWithTimeout(');
  assert.ok(fnStart > 0 && fnEnd > fnStart, '定位 buildBrowserPauseMediaScript 源码');
  const builder = new Function('BILI_MEDIA_SELECTOR', `${mainSrc.slice(fnStart, fnEnd)}; return buildBrowserPauseMediaScript();`);
  return builder('bwp-video, video');
}

function makePage(html) {
  const dom = new JSDOM('<!doctype html><html><body>' + html + '</body></html>', {
    url: 'https://www.bilibili.com/video/BV1stability',
    runScripts: 'outside-only',
  });
  return dom;
}

const scriptBody = buildPauseScriptBody();

test('JSDOM：页面暂无 <video> 时不误点 .bpx-player-ctrl-play', () => {
  const dom = makePage('<div class="bpx-player-container"><button class="bpx-player-ctrl-play"></button></div>');
  const w = dom.window;
  let clicks = 0;
  w.document.querySelector('.bpx-player-ctrl-play').addEventListener('click', () => { clicks++; });
  const count = w.eval(scriptBody);
  assert.equal(count, 0, '没有媒体元素时统计为 0');
  assert.equal(clicks, 0, '绝不能把待播视频误点成播放');
  w.close();
});

test('JSDOM：有正在播放的 <video> 时会调用 .pause()', () => {
  const dom = makePage('<div class="bpx-player-container"><video id="v1"></video><button class="bpx-player-ctrl-play"></button></div>');
  const w = dom.window;
  let playing = true, pauseCalls = 0, clicks = 0;
  const v = w.document.getElementById('v1');
  Object.defineProperty(v, 'paused', { get: () => !playing, configurable: true });
  v.pause = () => { pauseCalls++; playing = false; };
  w.document.querySelector('.bpx-player-ctrl-play').addEventListener('click', () => { clicks++; });
  const count = w.eval(scriptBody);
  assert.equal(count, 1, '统计到 1 个正在播放的视频');
  assert.ok(pauseCalls >= 1, '确实调用了 video.pause()');
  assert.equal(playing, false, '视频已被暂停');
  assert.equal(clicks, 0, '正常 pause 成功时不误点播放键');
  w.close();
});

test('JSDOM：超过 2.5 秒后网页脚本再触发 play 事件依然被防反弹锁拦停', async () => {
  const dom = makePage('<div class="bpx-player-container"><video id="v1"></video><button class="bpx-player-ctrl-play"></button></div>');
  const w = dom.window;
  let playing = true, pauseCalls = 0;
  const v = w.document.getElementById('v1');
  Object.defineProperty(v, 'paused', { get: () => !playing, configurable: true });
  v.pause = () => { pauseCalls++; playing = false; };
  v.play = () => { playing = true; };
  w.eval(scriptBody);
  assert.equal(playing, false, '首次止播成功');
  assert.equal(typeof w.__kkDisarmPauseGuard, 'function', '守卫仍在（没有 2.5s 自动解除）');
  // 跨过原来的 2500ms deadline
  await new Promise((r) => setTimeout(r, 2700));
  assert.equal(typeof w.__kkDisarmPauseGuard, 'function', '2.5s 后守卫仍未被自动撤除');
  playing = true;
  v.dispatchEvent(new w.Event('play'));
  assert.equal(playing, false, '>2.5s 后的缓冲续播必须仍被拦停');
  const before = pauseCalls;
  playing = true;
  v.dispatchEvent(new w.Event('play'));
  assert.ok(pauseCalls > before, '锁依然生效并再次 pause');
  w.close();
});

test('JSDOM：可信 pointerdown 后守卫解除，之后播放不被拦停', () => {
  const dom = makePage('<div class="bpx-player-container"><video id="v1"></video><button class="bpx-player-ctrl-play"></button></div>');
  const w = dom.window;
  let playing = true;
  const v = w.document.getElementById('v1');
  Object.defineProperty(v, 'paused', { get: () => !playing, configurable: true });
  v.pause = () => { playing = false; };
  v.play = () => { playing = true; };
  let capturedPointerDown = null;
  const origAdd = w.addEventListener.bind(w);
  w.addEventListener = (type, fn, opts) => {
    if (type === 'pointerdown' && typeof fn === 'function') capturedPointerDown = fn;
    return origAdd(type, fn, opts);
  };
  w.eval(scriptBody);
  assert.equal(playing, false);
  // 页面脚本伪造的 pointerdown（isTrusted === false）不许撤锁
  const fake = new w.Event('pointerdown', { bubbles: true });
  w.document.body.dispatchEvent(fake);
  assert.equal(fake.isTrusted, false, 'JSDOM 派发的事件 isTrusted 为 false');
  assert.equal(typeof w.__kkDisarmPauseGuard, 'function', '伪造交互不得撤锁，否则网页可自行解禁偷播');
  playing = true;
  v.dispatchEvent(new w.Event('play'));
  assert.equal(playing, false, '伪造交互后仍被拦停');
  // 可信交互（isTrusted 为 true）允许撤锁：JSDOM 禁止重定义 Event.isTrusted，直接调用注册回调模拟真实事件
  assert.equal(typeof capturedPointerDown, 'function', '应已注册 pointerdown 解除监听');
  capturedPointerDown({ type: 'pointerdown', isTrusted: true });
  assert.equal(typeof w.__kkDisarmPauseGuard, 'undefined', '可信交互后守卫解除');
  playing = true;
  v.dispatchEvent(new w.Event('play'));
  assert.equal(playing, true, '撤锁后用户手动播放正常放行');
  w.close();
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
      console.error('FAIL ' + name + '\n  ' + (error && error.stack ? error.stack.split('\n').slice(0, 4).join('\n  ') : error));
    }
  }
  if (failures.length) {
    console.error('浏览器播放稳定性：' + passed + ' 通过 / ' + failures.length + ' 失败');
    process.exitCode = 1;
  } else {
    console.log('浏览器播放稳定性：' + passed + ' 通过 / 0 失败');
  }
})();
