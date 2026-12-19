// tests/theme-switch-perf.test.js —— 主题切换全链路性能契约单测（纯 Node/jsdom）
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

function makeDom(html = '<!doctype html><html><head></head><body></body></html>') {
  return new JSDOM(html, { url: 'https://theme-perf.test', runScripts: 'outside-only', pretendToBeVisual: true });
}

(async () => {
  await test('1. styles.css 含过渡冻结规则，Theme.set 挂 theme-switching 并双 rAF 后移除', async () => {
    const css = read('renderer/styles.css');
    assert.ok(/html\.theme-switching,\s*html\.theme-switching \*,\s*html\.theme-switching \*::before,\s*html\.theme-switching \*::after\s*\{[^}]*transition:\s*none\s*!important/.test(css), '应存在 theme-switching 过渡冻结规则');
    const dom = makeDom();
    const w = dom.window, d = w.document;
    try {
      w.eval(read('renderer/theme.js'));
      const frames = [];
      const origRaf = w.requestAnimationFrame;
      w.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
      w.Theme.set('codex');
      assert.equal(d.documentElement.classList.contains('theme-switching'), true, 'set() 应同步挂主题切换冻结类');
      assert.equal(typeof frames[0], 'function');
      frames.shift()();
      assert.equal(frames.length, 1, '第一帧后应继续排第二帧');
      frames.shift()();
      assert.equal(d.documentElement.classList.contains('theme-switching'), false, '双 rAF 后应移除冻结类');
      // setStyleLevel 也应挂上并回收
      w.Theme.setStyleLevel('l3');
      assert.equal(d.documentElement.classList.contains('theme-switching'), true, 'setStyleLevel 同步挂冻结类');
      while (frames.length) frames.shift()();
      assert.equal(d.documentElement.classList.contains('theme-switching'), false, 'setStyleLevel 双 rAF 后移除');
      w.requestAnimationFrame = origRaf;
    } finally { dom.window.close(); }
  });

  await test('2. 内置主题互切 0 次无效 body.style 写入与 localStorage.setItem', async () => {
    const dom = makeDom();
    const w = dom.window, d = w.document;
    try {
      w.eval(read('renderer/theme.js'));
      const bodyStyle = d.body.style;
      let setCount = 0, removeCount = 0;
      const origSet = bodyStyle.setProperty.bind(bodyStyle);
      const origRemove = bodyStyle.removeProperty.bind(bodyStyle);
      bodyStyle.setProperty = (...args) => { setCount++; return origSet(...args); };
      bodyStyle.removeProperty = (...args) => { removeCount++; return origRemove(...args); };
      let lsSet = 0;
      const origLsSet = w.localStorage.setItem.bind(w.localStorage);
      w.localStorage.setItem = (k, v) => { if (k === 'myide-custom-theme') lsSet++; return origLsSet(k, v); };
      w.Theme.set('codex');
      setCount = 0; removeCount = 0; lsSet = 0;
      w.Theme.set('tactical-light');
      w.Theme.set('antigravity');
      assert.equal(setCount, 0, '内置主题互切不应触发 body.style.setProperty');
      assert.equal(removeCount, 0, '内置主题互切不应触发 body.style.removeProperty');
      assert.equal(lsSet, 0, '内置主题互切不应写入相同 myide-custom-theme');
    } finally { dom.window.close(); }
  });

  await test('3. 设置页主题卡片原地复用节点，未展开 #set-custom-colors 不刷新颜色，展开才刷新', async () => {
    const dom = makeDom('<!doctype html><html><body><div id="theme-probe"></div></body></html>');
    const w = dom.window, d = w.document;
    try {
      w.eval(read('renderer/theme.js'));
      // 直接用真实 renderTheme 入口需要 Settings.open，此处构造最小设置页面结构：走公开函数无法访问 renderTheme，
      // 因此通过 Settings.open('theme') 在最小桩上渲染设置页。
      w.Modal = {
        stack: [],
        show(box) { this.stack.push(box); d.body.appendChild(box); },
        hide() { this.stack.pop()?.remove(); },
        confirm: async () => true,
        prompt: async () => '',
      };
      w.Shortcuts = {
        bindings: () => [], onChanged: () => () => {}, cancelCapture() {}, resetAll() {},
        effective: () => [], captureNext() {},
      };
      w.SettingsStore = null;
      w.Pet = { isOn: () => false };
      w.App = { getUiFont: () => 13 };
      w.Viewer = { applyFontSize() {} };
      w.eval(read('renderer/settings.js'));
      w.Settings.open('theme');
      const list = d.getElementById('set-list');
      assert.ok(list, '设置页已打开');
      const cards = [...d.querySelectorAll('.theme-card')];
      assert.equal(cards.length, 29, '应有 29 张主题卡片, got ' + cards.length);
      const beforeRefs = cards.slice();
      const origGcs = w.getComputedStyle;
      let gcsCalls = 0;
      w.getComputedStyle = (...args) => { gcsCalls++; return origGcs(...args); };
      const bgBtn = d.querySelector('.theme-opt[data-th="tactical-light"]');
      bgBtn.click();
      const afterCards = [...d.querySelectorAll('.theme-card')];
      assert.equal(afterCards.length, 29);
      afterCards.forEach((card, i) => assert.strictEqual(card, beforeRefs[i], '点击主题卡片后 DOM 引用必须原地复用'));
      assert.equal(bgBtn.classList.contains('sel'), true, '点击卡片应更新 .sel');
      assert.equal(bgBtn.getAttribute('aria-pressed'), 'true', '点击卡片应更新 aria-pressed');
      assert.equal(gcsCalls, 0, '#set-custom-colors 未展开时不应调用 getComputedStyle 刷新颜色');
      d.getElementById('set-custom-colors').open = true;
      d.getElementById('set-custom-colors').dispatchEvent(new w.Event('toggle'));
      assert.ok(gcsCalls > 0, '展开 #set-custom-colors 后才应刷新自定义色块');
      w.getComputedStyle = origGcs;
    } finally { dom.window.close(); }
  });

  await test('4. plugin-loader Mermaid 重绘让出首帧、跳过隐藏并每批≤2张分帧', async () => {
    const dom = makeDom(`<!doctype html><html><body>
      <div id="ai-msgs"></div>
      <div class="md-view">
        <div class="mermaid-box" data-mermaid-source="a" id="mb1"></div>
        <div class="mermaid-box" data-mermaid-source="b" id="mb2"></div>
        <div class="mermaid-box hidden" data-mermaid-source="c" id="mb3"></div>
        <div class="mermaid-box" data-mermaid-source="d" id="mb4"></div>
        <div class="mermaid-box" data-mermaid-source="e" id="mb5"></div>
      </div>
    </body></html>`);
    const w = dom.window, d = w.document;
    try {
      w.mermaid = { initialize() {}, render: async (id, src) => ({ svg: `<svg data-id="${id}"/>` }), registerLayoutLoaders() {} };
      w.VendorLoader = { load: async () => {} };
      w.eval(read('renderer/theme.js'));
      w.eval(read('renderer/plugin-loader.js'));
      // 先触发 ensureMermaidThemeSync（安装 myide:theme-change 监听）
      await w.MI.MermaidLayout.render('flowchart TD\n  A-->B', 'auto');
      const calls = [];
      [...d.querySelectorAll('.mermaid-box')].forEach((box) => {
        box.__mmdRepaint = () => calls.push(box.id);
        box.__cmMmdRepaint = () => {};
      });
      let rafCount = 0;
      const rafQueue = [];
      w.requestAnimationFrame = (fn) => { rafCount++; rafQueue.push(fn); return rafCount; };
      w.Theme.set('sora-day');
      assert.ok(rafCount >= 1, '调度应交给 requestAnimationFrame 而不是微任务');
      assert.equal(calls.length, 0, 'rAF 前不应同步重绘');
      await tick(20);
      // set 自身的冻结 rAF 与 Mermaid 调度都会入队；全部放行后首批只允许 2 张
      assert.equal(calls.length, 0, 'rAF 未执行前不应重绘');
      while (rafQueue.length) {
        const batch = rafQueue.splice(0);
        batch.forEach((fn) => fn());
        await tick(15);
        if (calls.length === 2) break;
      }
      assert.equal(calls.length, 2, '多图首批最多立即重绘 2 张');
      assert.deepEqual(calls, ['mb1', 'mb2']);
      assert.equal(calls.includes('mb3'), false, '隐藏容器 .hidden 的图应被跳过');
      for (let i = 0; i < 5 && calls.length < 4; i++) {
        while (rafQueue.length) {
          const batch = rafQueue.splice(0);
          batch.forEach((fn) => fn());
        }
        await tick(20);
      }
      assert.equal(calls.length, 4, '第二批继续重绘剩余 2 张');
      assert.deepEqual(calls, ['mb1', 'mb2', 'mb4', 'mb5']);
    } finally { dom.window.close(); }
  });

  await test('4b. ai-panel 具备 rAF 合并、隐藏跳过与每批≤2张分帧源码路径', async () => {
    const dom = makeDom('<!doctype html><html><body><div id="ai-msgs"></div></body></html>');
    const w = dom.window, d = w.document;
    try {
      w.mermaid = { initialize() {}, render: async (id) => ({ svg: `<svg data-id="${id}"/>` }) };
      w.VendorLoader = { load: async () => {} };
      w.Modal = { stack: [], show() {}, hide() {} };
      w.eval(read('renderer/theme.js'));
      w.eval(read('renderer/plugin-loader.js'));
      w.eval(read('renderer/ai-panel.js'));
      const boxes = [];
      for (let i = 0; i < 5; i++) {
        const box = d.createElement('div');
        box.className = i === 2 ? 'ai-mermaid-box hidden' : 'ai-mermaid-box';
        d.getElementById('ai-msgs').appendChild(box);
        const fn = () => boxes.push(i + 1);
        box.__aiMmdRepaint = fn;
      }
      // 通过事件触发：先确保 observer 已挂（renderVisualizations 等入口难直接构造），直接验证源码中的关键调度契约
      const aiSrc = read('renderer/ai-panel.js');
      assert.ok(/requestAnimationFrame\(\(\)\s*=>\s*\{\s*rafId\s*=\s*0;\s*timerId\s*=\s*setTimeout\(run,\s*0\)/.test(aiSrc), '应 rAF 后 setTimeout(0) 合并');
      assert.ok(/cancelAnimationFrame\(rafId\)/.test(aiSrc), '应有隐藏窗口 rAF 兜底取消');
      assert.ok(/!box\.closest\?\.\('\.hidden, \[hidden\]'\)/.test(aiSrc), '应跳过隐藏容器');
      assert.ok(/for \(let i = 0; i < 2/.test(aiSrc), '每批最多 2 张');
    } finally { dom.window.close(); }
  });

  await test('5. ThemeFX 同状态连续触发 theme-change/style-level-change/motion-change 仅同步执行 1 次', async () => {
    const dom = makeDom();
    const w = dom.window, d = w.document;
    try {
      let mounts = 0;
      w.eval(read('renderer/themes/theme-fx.js'));
      w.ThemeFX.register('style-cyber', { mount() { mounts++; }, unmount() {} });
      assert.equal(mounts, 0, '未挂激活 class 时不应挂载');

      d.body.className = 'style-cyber style-level-l3 motion-standard';
      w.dispatchEvent(new w.Event('myide:theme-change'));
      w.dispatchEvent(new w.Event('myide:style-level-change'));
      w.dispatchEvent(new w.Event('myide:motion-change'));
      await tick(15);
      assert.equal(mounts, 1, '同状态连续事件与 MutationObserver 只应真实挂载 1 次');
      assert.deepEqual([...w.ThemeFX.mountedStyles()], ['style-cyber']);
    } finally { dom.window.close(); }
  });

  await test('6. Pet 普通切主题跳过多余位置重排；RemotePanel 隐藏/无终端只置脏标', async () => {
    const petDom = makeDom('<!doctype html><html><body></body></html>');
    const pw = petDom.window, pd = pw.document;
    try {
      pw.MI = { toast() {}, log() {} };
      // jsdom 新文档 readyState 为 loading 时 pet 会等待 DOMContentLoaded；模拟脚本延迟执行环境。
      Object.defineProperty(pd, 'readyState', { configurable: true, value: 'complete' });
      pw.eval(read('renderer/pet.js'));
      const pet = pd.getElementById('pet');
      assert.ok(pet, '玩宠应已挂载');
      let styleWrites = 0;
      const styleProto = Object.getPrototypeOf(pet.style);
      const origSet = styleProto.setProperty;
      styleProto.setProperty = function (...args) { styleWrites++; return origSet.apply(this, args); };
      // 初始全屏状态不变，普通 body class 变化不应触发 applyPosition 重写位置样式
      pd.body.classList.add('theme-phantom-dark');
      await tick(20);
      assert.equal(styleWrites, 0, '普通切主题（全屏状态不变）不应触发 pet 位置样式重写');
      // 全屏变化必须触发
      pd.body.classList.add('browser-fullscreen');
      await tick(20);
      assert.ok(styleWrites > 0, '全屏状态变化应触发位置更新');
      styleProto.setProperty = origSet;
      // 源码也验证逻辑存在
      const petSrc = read('renderer/pet.js');
      assert.ok(/fromBodyOnly\s*&&\s*nextFs\s*===\s*lastFs/.test(petSrc));
    } finally { petDom.window.close(); }

    // RemotePanel：源码契约 + 行为桩验证
    const remoteSrc = read('renderer/remote-panel.js');
    assert.ok(/if \(!visible \|\| !terminals\.size\) return;/.test(remoteSrc), '隐藏或无终端时 requestAppearance 只置脏标');
    assert.ok(/appearanceRaf/.test(remoteSrc), '应有 appearanceRaf 合并句柄');
    const rDom = makeDom('<!doctype html><html><body><div id="remote-main"></div></body></html>');
    const rw = rDom.window;
    try {
      rw.eval(`window.MI={toast(){},log(){}};window.Modal={stack:[]};window.myIDE={remote:{snapshot:async()=>({ok:true,data:{sessions:[],jobs:[]}}),load:async()=>({ok:true,data:{profiles:[]}}),onEvent:()=>()=>{}}};`);
      rw.eval(remoteSrc);
      assert.equal(typeof rw.RemotePanel, 'object');
    } finally { rDom.window.close(); }
  });

  await test('7. html.software-render 下 Theme.set 跳过根文档 View Transition', async () => {
    const html = read('renderer/index.html');
    const dom = new JSDOM(html, { url: 'https://motion-nogpu.test', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window, d = w.document;
    try {
      let vtCalls = 0;
      d.startViewTransition = (cb) => { vtCalls++; cb(); return { ready: Promise.resolve() }; };
      d.documentElement.animate = () => ({});
      w.eval(read('renderer/theme.js'));
      w.eval(read('renderer/motion.js'));

      d.documentElement.classList.add('software-render');
      w.Theme.set('tactical-light');
      assert.equal(w.Theme.current(), 'tactical-light');
      assert.equal(vtCalls, 0, 'software-render 时应跳过 startViewTransition');

      d.documentElement.classList.remove('software-render');
      w.Theme.set('codex');
      assert.equal(w.Theme.current(), 'codex');
      assert.equal(vtCalls, 1, '移除 software-render 后恢复 View Transition');
    } finally { dom.window.close(); }
  });

  await test('8. startViewTransition 异步执行时点击主题卡片仍即时同步 .sel', async () => {
    const dom = makeDom(read('renderer/index.html'));
    const w = dom.window, d = w.document;
    try {
      w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
      w.myIDE = {
        clip: { copy: () => true },
        fs: { pickImage: async () => '' },
        plugins: { loadAll: async () => [], onChanged: () => {} },
        browser: { setToolKeys: async () => ({ ok: true }), onToolShortcut: () => {} },
      };
      w.DocumentPaths = { key: (v) => v || null };
      w.Viewer = { openTabs: [], activeTab: null, applyFontSize: () => {}, getTabLineMode: () => 'wrap' };
      w.App = { root: 'D:/project', tool: 'project', showTool() {}, getTool() { return this.tool; } };
      w.Modal = {
        stack: [],
        show(box) { d.getElementById('modal-mask').classList.remove('hidden'); d.getElementById('modal-mask').appendChild(box); this.stack.push(box); },
        hide() { const top = this.stack.pop(); top?.remove(); if (!this.stack.length) d.getElementById('modal-mask').classList.add('hidden'); },
      };
      d.startViewTransition = (cb) => {
        setTimeout(() => cb(), 10);
        return { ready: Promise.resolve() };
      };
      d.documentElement.animate = () => ({});
      for (const f of ['renderer/theme.js', 'renderer/plugin-loader.js', 'renderer/shortcuts.js', 'renderer/settings.js', 'renderer/motion.js']) {
        w.eval(read(f));
      }
      w.Settings.open('theme');
      const list = d.getElementById('set-list');
      const targetBtn = list.querySelector('.theme-opt[data-th="sora-day"]');
      assert.ok(targetBtn, '存在 sora-day 主题卡片');
      targetBtn.click();
      // 同步帧：异步 startViewTransition 回调尚未执行，.sel 应已指向 sora-day
      assert.deepEqual([...list.querySelectorAll('.theme-opt.sel')].map((b) => b.dataset.th), ['sora-day']);
      await tick(30);
      assert.equal(w.Theme.current(), 'sora-day');
      assert.deepEqual([...list.querySelectorAll('.theme-opt.sel')].map((b) => b.dataset.th), ['sora-day']);
      w.Modal.hide();
    } finally { dom.window.close(); }
  });

  console.log(`\nALL PASSED (${passed}/${passed})`);
})().catch((e) => {
  console.error('FAIL:', e && e.stack ? e.stack : e);
  process.exit(1);
});
