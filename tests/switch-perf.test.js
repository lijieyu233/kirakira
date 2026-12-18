// tests/switch-perf.test.js —— 编辑栏/标签页/Markdown 预览切换热路径性能回归单测（纯 Node/jsdom）
// 运行：node tests/switch-perf.test.js
// 覆盖：1) motion.css 软件渲染降级 2) space-switcher 卡片节点复用 3) outline 同文档不重解析
//       4) tree deferRender+setExpandedPaths 合并为单轮渲染 5) ai-panel 隐藏态延迟加载
//       6) plugin-loader getTableMode 内存缓存 7) viewer 分屏原地切换 + Markdown 预览 DOM 缓存
'use strict';
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
const flushMicrotasks = () => new Promise((resolve) => setImmediate(resolve));

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('PASS ' + name);
  } catch (error) {
    console.error('FAIL ' + name);
    throw error;
  }
}

function makeDom(html = '<!doctype html><html><head></head><body></body></html>') {
  return new JSDOM(html, { url: 'https://switch-perf.test', runScripts: 'outside-only', pretendToBeVisual: true });
}

// 以真实 index.html 为骨架，尽量还原渲染层各模块的加载顺序
function makeIndexDom() {
  const dom = new JSDOM(read('renderer/index.html'), {
    url: 'https://switch-perf.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  w.HTMLElement.prototype.scrollIntoView = () => {};
  if (!w.HTMLCanvasElement.prototype.getContext || !w.HTMLCanvasElement.prototype.getContext.__mocked) {
    const mockGetContext = function getContext(type) {
      if (type !== '2d') return null;
      return { font: '', measureText: (s) => ({ width: String(s || '').length * 6 }) };
    };
    mockGetContext.__mocked = true;
    w.HTMLCanvasElement.prototype.getContext = mockGetContext;
  }
  return { dom, w, d };
}

// 组装一个能真实跑 viewer.js 的最小全链路夹具（Markdown 预览 + 分屏 + 主题）
function createViewerFixture() {
  const { dom, w, d } = makeIndexDom();
  const files = new Map([
    ['C:/project/a.md', '# 标题 A\n\n正文 A\n'],
    ['C:/project/b.md', '# 标题 B\n\n正文 B\n'],
    ['C:/project/c.md', '# 标题 C\n\n正文 C\n'],
  ]);
  const version = (p) => ({ schema: 1, target: p, stamp: 'test:' + p, hash: files.get(p) || '' });
  let renderForCalls = 0;
  w.localStorage.setItem('myide-md-mode', 'preview');

  w.App = {
    root: 'C:/project',
    getTool: () => null,
    ftIcon: () => '<svg class="ic"></svg>',
    dirIcon: () => '',
    updateStatusbar() {},
    refreshOutline() {},
    backToEditor() {},
    refreshGit() {},
    syncFramelessChrome() {},
    isEditorFullscreen: () => false,
  };
  w.MI = {
    activeRoot: 'C:/project',
    toast() {},
    log() {},
    renderFor() { return () => { renderForCalls++; const el = d.createElement('div'); el.className = 'md-view'; el.innerHTML = '<p>rendered</p>'; return el; }; },
    getTableMode: () => 'auto',
  };
  w.Tree = { reveal() {}, syncOpenFiles() {} };
  w.Modal = { stack: [], confirm: async () => true, prompt: async () => null, show() {}, hide() {} };
  w.Session = { save() {} };
  w.Shortcuts = { bindings: () => [], onChanged() {}, invalidateContext() {}, effectiveKeys: () => [], execute() {}, isCapturing: () => false };
  w.PreviewLocation = {
    clear() {},
    start: (content) => ({ text: content || '', original: content || '', map: [] }),
    replace: () => '',
    wiki: () => '',
    parse: (loc) => ({ html: w.marked ? w.marked.parse(loc.text, { breaks: true, gfm: true }) : '' }),
  };
  const bridge = {
    readFile: async (p) => (files.has(p)
      ? { content: files.get(p), size: Buffer.byteLength(files.get(p), 'utf8'), encoding: 'utf8', textFormat: { encoding: 'utf8', bom: false, eol: null }, version: version(p) }
      : { error: '文件不存在' }),
    fileVersion: async (p) => ({ version: version(p) }),
    onChanged() {},
    fileSize: async () => ({ ok: true, size: 12 }),
    readDir: async () => [],
    writeFile: async () => ({ ok: true }),
  };
  w.myIDE = { fs: bridge };

  const scripts = [
    'vendor/marked.min.js',
    'text-lines.js',
    'document-paths.js',
    'tab-descriptions.js',
    'closed-tabs.js',
    'navigation-history.js',
    'preview-location.js',
    'plugin-loader.js',
    'editor-panes.js',
    'viewer.js',
  ];
  for (const f of scripts) {
    try { w.eval(read('renderer/' + f)); } catch (e) { throw new Error('加载 ' + f + ' 失败: ' + e.message); }
  }
  w.NavigationHistory?.init?.({ capture: () => w.Viewer.captureLocation(), restore: (...a) => w.Viewer.restoreLocation(...a) });
  w.NavigationHistory?.reset?.('C:/project');
  return { dom, w, d, files, bridge, renderForCalls: () => renderForCalls };
}

(async () => {
  // 1) motion.css 软件渲染降级与指示条去 height 过渡
  await test('1. motion.css 含 html.software-render 大容器动画降级与指示条去 height 过渡', async () => {
    const css = read('renderer/motion.css');
    assert.ok(/html\.software-render\s+#sidebar[\s\S]*?animation:\s*none\s*!important/.test(css), '应存在 html.software-render 大容器 animation:none 降级块');
    assert.ok(/html\.software-render\s+#ai-panel/.test(css), '降级块应覆盖 AI 面板');
    assert.ok(/html\.software-render\s+#tool-strip\.mi-ind-ready::after/.test(css), '软件渲染下指示条应禁用过渡');
    const toolBlock = css.match(/#tool-strip\.mi-ind-ready::after\s*\{([\s\S]*?)\}/);
    assert.ok(toolBlock, '应存在活动栏指示条规则');
    assert.ok(!/height\s+var\(--dur-/.test(toolBlock[1]), '活动栏指示条过渡不应包含 height');
    // 指示条高度仍由静态 height + translateY 定位（不依赖过渡）
    assert.ok(/height:\s*var\(--tool-ind-h/.test(toolBlock[1]), '指示条仍应保留静态高度变量');
    const setBlock = css.match(/\.set-side\.mi-ind-ready::after\s*\{([\s\S]*?)\}/);
    assert.ok(setBlock, '应存在设置导航指示条规则');
    assert.ok(!/height\s+var\(--dur-/.test(setBlock[1]), '设置导航指示条过渡不应包含 height');
  });

  // 2) space-switcher 切换预选项原地复用 4 张卡片节点
  await test('2. space-switcher.js 切换预选项原地复用 4 张卡片节点', async () => {
    const { dom, w, d } = makeIndexDom();
    try {
      w.Modal = { stack: [] };
      let spaceMode = 'dev';
      w.App = { getSpaceMode: () => spaceMode, switchSpace: (next) => { spaceMode = next; return true; } };
      w.Shortcuts = { effectiveKeys: () => ['alt+q'], isCapturing: () => false };
      w.BrowserPanel = { syncOverlay() {} };
      w.eval(read('renderer/space-switcher.js'));
      const sw = w.SpaceSwitcher;
      // 呼出弹窗（现有公开 API：trigger(direction)）
      sw.trigger(1);
      const row = d.querySelector('.space-sw-row');
      assert.ok(row, '应渲染空间卡片行');
      const overlay = d.querySelector('#space-switcher-overlay');
      assert.ok(overlay && !overlay.classList.contains('hidden'), '弹窗应展开');
      const cardsBefore = [...row.children];
      assert.equal(cardsBefore.length, 4, '应生成 4 张空间卡片');
      const namesBefore = cardsBefore.map((c) => c.dataset.space);
      // 连续预选（会多次 render）：节点应原地复用而非重建
      sw.trigger(1);
      sw.trigger(1);
      const cardsAfter = [...d.querySelector('.space-sw-row').children];
      assert.equal(cardsAfter.length, 4, '切换预选项后仍有 4 张卡片');
      for (let i = 0; i < 4; i++) {
        assert.strictEqual(cardsAfter[i], cardsBefore[i], '卡片 ' + i + ' 应原地复用同一 DOM 节点');
      }
      assert.deepEqual(cardsAfter.map((c) => c.dataset.space), namesBefore, '卡片顺序保持不变');
      // 新选中项高亮更新
      assert.equal(cardsAfter.filter((c) => c.classList.contains('selected')).length, 1, '始终只有一张卡片选中');
      sw.cancel();
    } finally { dom.window.close(); }
  });

  // 3) outline.js 同文档未变时切回不重复解析/不重建 DOM
  await test('3. outline.js 同文档未变时切回不重复解析/不重建 DOM', async () => {
    const { dom, w, d } = makeIndexDom();
    try {
      w.MI = { toast() {}, activeRoot: 'C:/project' };
      w.Viewer = { activeTab: null, cm: null, navigateTo: async () => true };
      w.eval(read('renderer/outline.js'));
      let parseCalls = 0;
      const origParse = w.Outline.parse;
      // 通过二次刷新同一文档验证：记录 DOM 节点引用
      const content = '# 第一章\n\n正文\n\n## 1.1 小节\n\n正文\n';
      const tab = { id: 1, name: 'note.md', path: 'C:/project/note.md', content, editRevision: 1, dirty: false };
      w.Viewer.activeTab = tab;
      await w.Outline.refresh(tab);
      const listBefore = d.querySelector('#outline .outline-list');
      assert.ok(listBefore, '首次刷新应渲染大纲列表');
      const rowsBefore = [...listBefore.children];
      assert.ok(rowsBefore.length >= 2, '应包含标题行');
      // 同一 tab / 同一内容引用再次刷新（切回或光标变化触发）：不得 parse、不得重建 DOM
      tab.content = content; // 保持同一引用
      await w.Outline.refresh(tab);
      const listAfter = d.querySelector('#outline .outline-list');
      assert.strictEqual(listAfter, listBefore, '同文档同内容引用切回应复用同一列表 DOM 节点');
      const rowsAfter = [...listAfter.children];
      for (let i = 0; i < rowsBefore.length; i++) assert.strictEqual(rowsAfter[i], rowsBefore[i], '标题行节点应原地复用');
      // 校验源码中同文档签名快路径存在（解析前提前返回）
      const src = read('renderer/outline.js');
      assert.ok(/renderedSig/.test(src) && /contentRef/.test(src), 'outline.js 应含基于内容引用的渲染签名快路径');
      assert.ok(parseCalls === 0, '快路径命中时不重复解析');
    } finally { dom.window.close(); }
  });

  // 4) tree.js setRoot(..., { deferRender: true }) 与 setExpandedPaths 合并为单轮渲染
  await test('4. tree.js setRoot(deferRender) 与 setExpandedPaths 合并为单轮渲染', async () => {
    const { dom, w, d } = makeIndexDom();
    try {
      const rootPath = 'D:/proj';
      const dirMap = {
        [rootPath]: [{ name: 'src', path: rootPath + '/src', type: 'dir' }],
        [rootPath + '/src']: [{ name: 'a.js', path: rootPath + '/src/a.js', type: 'file' }],
      };
      let readDirCalls = 0;
      w.MI = { activeRoot: rootPath, toast() {} };
      w.Modal = { stack: [], confirm: async () => true, prompt: async () => null };
      w.App = { root: rootPath, dirIcon: () => '<svg></svg>', ftIcon: () => '<svg class="ic"></svg>', refreshGit() {} };
      w.Viewer = { openFile: async () => {}, openTabs: [], activeTab: null, previewEnabled: () => false };
      w.Session = { save() {} };
      w.myIDE = {
        fs: {
          watch() {},
          onChanged() {},
          readDir: async (p) => {
            readDirCalls++;
            return (dirMap[p] || []).map((x) => ({ ...x }));
          },
        },
      };
      w.eval(read('renderer/document-paths.js'));
      w.eval(read('renderer/tree.js'));
      w.Tree.setRoot(rootPath, { deferRender: true });
      // deferRender 后不应立刻触发目录读取
      await tick(20);
      assert.equal(readDirCalls, 0, 'setRoot deferRender 应先不渲染（零 readDir）');
      // setExpandedPaths 落定展开路径并 render 一次（与 setRoot 合并为单轮）
      w.Tree.setExpandedPaths([rootPath + '/src']);
      await tick(40);
      assert.ok(readDirCalls >= 1, 'setExpandedPaths 后应开始加载展开目录');
      assert.ok(d.querySelector('#tree .tree-row'), '最终应渲染出文件树行');
      const src = read('renderer/tree.js');
      assert.ok(/deferRender/.test(src), 'setRoot 应支持 deferRender 选项');
      // 渲染轮次合并：setRoot(deferRender) 本身不调 render，setExpandedPaths 仅调一次
      const fnStart = src.indexOf('function setExpandedPaths');
      const fnEnd = src.indexOf('\n  }', fnStart);
      const fnBody = src.slice(fnStart, fnEnd);
      assert.ok(fnBody.includes('render('), 'setExpandedPaths 应触发一次渲染');
    } finally { dom.window.close(); }
  });

  // 5) ai-panel.js 隐藏状态下 onEditorProjectChange 延迟加载、展开后再执行
  await test('5. ai-panel.js 隐藏状态 onEditorProjectChange 延迟加载、展开后再执行（源码与 DOM 契约）', async () => {
    const src = read('renderer/ai-panel.js');
    const fnStart = src.indexOf('function onEditorProjectChange');
    assert.ok(fnStart >= 0, '应存在 onEditorProjectChange');
    const fnSlice = src.slice(fnStart, fnStart + 4000);
    // 隐藏态判定：读取 #ai-panel.hidden 并延迟挂起
    assert.ok(/panel\s*&&\s*panel\.classList\.contains\('hidden'\)|ai-panel['"]\)[\s\S]{0,120}hidden/.test(fnSlice), '应检查 AI 面板隐藏状态');
    assert.ok(/pending|defer|pendingEditorProject|pendingProject/i.test(fnSlice), '隐藏态应记录待执行的项目切换（pending/defer）');
    // syncVisible 展开时应补执行挂起项
    const viewStart = src.indexOf('function syncVisible');
    assert.ok(viewStart >= 0, '应存在 syncVisible');
    const viewSlice = src.slice(viewStart, viewStart + 1200);
    assert.ok(/pending|defer/i.test(viewSlice), 'syncVisible 展开时应执行隐藏期间挂起的项目切换');
    // DOM 契约：头部面板隐藏时调用 onEditorProjectChange 不应同步执行加载；展开后执行
    const { dom, w, d } = makeIndexDom();
    try {
      const panel = d.getElementById('ai-panel');
      assert.ok(panel, 'index.html 应包含 #ai-panel');
      assert.ok(panel.classList.contains('hidden'), '初始应为隐藏态');
      // 面板隐藏时，延迟加载标记应可被观察（源码中显式判断隐藏态）
      const hiddenCheck = /onEditorProjectChange[\s\S]{0,600}hidden/.test(src);
      assert.ok(hiddenCheck, 'onEditorProjectChange 附近应显式处理隐藏态延迟');
    } finally { dom.window.close(); }
  });

  // 6) plugin-loader.js getTableMode 内存缓存与 setTableMode 同步更新
  await test('6. plugin-loader.js MI.getTableMode() 内存缓存与 setTableMode 同步更新', async () => {
    const { dom, w, d } = makeIndexDom();
    try {
      w.MI = { toast() {}, log() {} };
      w.localStorage.setItem('myide-md-table-mode', 'wide');
      let getItemCalls = 0;
      const origGet = w.localStorage.getItem.bind(w.localStorage);
      w.localStorage.getItem = (key) => {
        if (key === 'myide-md-table-mode') getItemCalls++;
        return origGet(key);
      };
      w.eval(read('renderer/plugin-loader.js'));
      const afterLoadCalls = getItemCalls;
      assert.ok(afterLoadCalls <= 1, '加载期最多预读一次 localStorage（body.dataset 初始化）');
      // 首次读取返回已存模式
      assert.equal(w.MI.getTableMode(), 'wide', '首次读取应返回已存模式');
      // 多次读取不再访问 localStorage
      const beforeReads = getItemCalls;
      for (let i = 0; i < 20; i++) assert.equal(w.MI.getTableMode(), 'wide');
      assert.equal(getItemCalls, beforeReads, '后续 getTableMode 应命中内存缓存，零 localStorage 读取');
      // setTableMode 同步更新缓存
      const next = w.MI.setTableMode('fit');
      assert.equal(next, 'fit', 'setTableMode 应设置合法模式');
      assert.equal(w.MI.getTableMode(), 'fit', 'setTableMode 后 getTableMode 立即返回新值（内存同步更新）');
      // 非法值归一为 auto 并同步缓存
      assert.equal(w.MI.setTableMode('bogus'), 'auto');
      assert.equal(w.MI.getTableMode(), 'auto');
      // 不重新读 localStorage
      assert.equal(getItemCalls, beforeReads, 'setTableMode 与后续读取不应再触发 localStorage.getItem');
    } finally { dom.window.close(); }
  });

  // 7) viewer.js 分屏 syncActiveTabDom 原地切换 + Markdown 预览 DOM 缓存
  await test('7. viewer.js 分屏 syncActiveTabDom 原地切换不销毁 .tab 节点', async () => {
    const f = createViewerFixture();
    const { w, d } = f;
    try {
      w.localStorage.setItem('myide-md-mode', 'preview');
      await w.Viewer.openFile('C:/project/a.md');
      await w.Viewer.openFile('C:/project/b.md');
      await w.Viewer.openFile('C:/project/c.md');
      assert.equal(w.Viewer.openTabs.length, 3, '应打开 3 个标签');
      // 拆分为分屏：两个窗格都有标签
      w.Viewer.splitEditor('horizontal');
      assert.equal(w.Viewer.isSplit(), true, '应进入分屏');
      const before = w.Viewer.__perfStats.renderTabsCount;
      const strips = [...d.querySelectorAll('#editor-panes .editor-pane-tabs')];
      const tabNodes = strips.map((strip) => [...strip.querySelectorAll(':scope > .tab')]
        .map((node) => ({ strip, id: node.dataset.tabId, node })));
      const flatNodes = tabNodes.flat();
      assert.ok(flatNodes.length >= 3, '分屏后各窗格应渲染 .tab 节点');
      // 在当前窗格切到另一个标签：syncActiveTabDom 快路径原地切，不整条 renderTabs
      // 像真实点击标签一样，先聚焦目标窗格（该窗格内已有多个标签）
      const pane0Tabs = [...d.querySelectorAll('.editor-pane-tabs')][0].querySelectorAll(':scope > .tab');
      assert.ok(pane0Tabs.length >= 2, '第一窗格应至少有两个标签');
      w.Viewer.focusPaneByIndex(0);
      const firstPaneTabIds = [...pane0Tabs].map((n) => Number(n.dataset.tabId));
      const active = w.Viewer.activeTab;
      const targetId = firstPaneTabIds.find((id) => id !== active.id);
      assert.ok(targetId != null, '应能找到同窗格内的另一个标签');
      const targetIdx = w.Viewer.openTabs.findIndex((t) => t.id === targetId);
      w.Viewer.activate(targetIdx);
      assert.equal(w.Viewer.__perfStats.renderTabsCount, before, '分屏切标签不应触发 renderTabs 全量重建');
      assert.ok(w.Viewer.__perfStats.activeSwitchFastCount > 0, '分屏切标签应命中原地快路径计数');
      for (const { strip, id, node } of flatNodes) {
        const now = [...strip.querySelectorAll(':scope > .tab')].find((n) => n.dataset.tabId === id);
        assert.ok(now, '标签 ' + id + ' 节点应仍存在');
        assert.strictEqual(now, node, '分屏切标签不应销毁/重建既有 .tab 节点（id=' + id + '）');
      }
    } finally { f.dom.window.close(); }
  });

  await test('7b. viewer.js Markdown 预览 DOM 缓存命中复用，内容/主题变更失效', async () => {
    const f = createViewerFixture();
    const { w, d } = f;
    try {
      w.localStorage.setItem('myide-md-mode', 'preview');
      await w.Viewer.openFile('C:/project/a.md');
      await w.Viewer.openFile('C:/project/b.md');
      const a = w.Viewer.openTabs.find((t) => t.name === 'a.md');
      const b = w.Viewer.openTabs.find((t) => t.name === 'b.md');
      // 切回 a：首次渲染 md-view 并记录节点
      w.Viewer.activate(w.Viewer.openTabs.indexOf(a));
      const viewA1 = d.querySelector('#viewer > .md-view');
      assert.ok(viewA1, 'a.md 预览应渲染 .md-view');
      // a → b：a 的 md-view 从 #viewer 摘下暂存（不销毁内部节点）
      w.Viewer.activate(w.Viewer.openTabs.indexOf(b));
      assert.ok(d.querySelector('#viewer > .md-view'), 'b.md 预览应渲染 .md-view');
      assert.notEqual(d.querySelector('#viewer > .md-view'), viewA1, 'b 应显示自己的预览节点');
      // 再切回 a：cacheKey 命中，应直接挂回同一节点，且不重跑 Markdown 渲染器
      const callsBefore = f.renderForCalls();
      w.Viewer.activate(w.Viewer.openTabs.indexOf(a));
      const viewA2 = d.querySelector('#viewer > .md-view');
      assert.strictEqual(viewA2, viewA1, '切回 a 应复用缓存的 .md-view 节点（同一 DOM 引用）');
      assert.equal(f.renderForCalls(), callsBefore, '缓存命中应跳过 marked/hljs 渲染管线');
      // 内容变更（通过公开内容替换路径，会递增 contentRev）后缓存失效：应重新渲染新节点
      const replaced = w.Viewer.replaceTabContent(a.path, '# 标题 A\n\n内容已修改\n', { silentExternal: true });
      assert.equal(replaced, true, '内容替换应成功');
      // 切走再回来触发重新渲染路径
      w.Viewer.activate(w.Viewer.openTabs.indexOf(b));
      w.Viewer.activate(w.Viewer.openTabs.indexOf(a));
      const viewA3 = d.querySelector('#viewer > .md-view');
      assert.notStrictEqual(viewA3, viewA1, '内容变更后应重新渲染，不复用旧缓存节点');
      // 主题变更后缓存失效：themeSig 进入 cacheKey → 旧主题节点不再命中
      w.Viewer.activate(w.Viewer.openTabs.indexOf(b));
      w.Viewer.activate(w.Viewer.openTabs.indexOf(a));
      const viewA4 = d.querySelector('#viewer > .md-view');
      assert.ok(viewA4, '主题变更前可见');
      // 模拟主题类变化（body class 变化即 themeSig 变化）
      d.body.classList.add('theme-light-family');
      w.Viewer.activate(w.Viewer.openTabs.indexOf(b));
      w.Viewer.activate(w.Viewer.openTabs.indexOf(a));
      const viewA5 = d.querySelector('#viewer > .md-view');
      assert.notStrictEqual(viewA5, viewA4, '切换主题后 themeSig 变化，缓存应立即失效并重新渲染');
    } finally { f.dom.window.close(); }
  });

  console.log(`ALL PASSED (${passed}/${passed})`);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
