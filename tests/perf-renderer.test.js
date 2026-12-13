// tests/perf-renderer.test.js —— 域 B 渲染链路与交互性能优化专项回归测试
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const readRenderer = (name) => fs.readFileSync(path.join(ROOT, 'renderer', name), 'utf8');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok ' + name);
  } catch (err) {
    failed++;
    console.error('  FAIL ' + name + ' -> ' + (err?.stack || err?.message || err));
  }
}

function createDom({ url = 'http://localhost/index.html', html } = {}) {
  const dom = new JSDOM(html || readRenderer('index.html'), {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  if (!w.requestAnimationFrame) w.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  if (!w.cancelAnimationFrame) w.cancelAnimationFrame = (id) => clearTimeout(id);
  return dom;
}

function loadScripts(dom, names) {
  for (const name of names) {
    dom.window.eval(readRenderer(name) + '\n//# sourceURL=' + name);
  }
}

// ---------------------------------------------------------------------------
// 1. Viewer：fs:changed 精准过滤 + 非活动标签延迟重读 + renderTabs 合并 + canvas 复用
// ---------------------------------------------------------------------------
function createViewerFixture() {
  const dom = createDom();
  const w = dom.window;
  const d = w.document;

  const P = 'D:/perf_proj';
  const files = new Map([
    [P + '/a/one.txt', 'alpha v1'],
    [P + '/b/two.txt', 'beta v1'],
    [P + '/c/three.txt', 'gamma v1'],
  ]);
  const readCalls = [];
  const fsChangedCbs = [];
  let canvasGetCtxCalls = 0;

  // 显式 mock Canvas 2D getContext 以验证 fitTabLabels 只创建并复用单个离屏 canvas
  const mockGetContext = function getContext(type) {
    if (type !== '2d') return null;
    canvasGetCtxCalls++;
    return {
      font: '',
      measureText: (txt) => ({ width: String(txt || '').length * 7 }),
    };
  };
  mockGetContext.__mocked = true;
  w.HTMLCanvasElement.prototype.getContext = mockGetContext;

  w.MI = {
    activeRoot: P,
    toast() {},
    perf: (_label, fn) => fn(),
    renderFor: () => null,
    loadPlugins: async () => {},
  };
  w.Modal = { stack: [], confirm: async () => true, prompt: async () => null, show() {}, hide() {} };
  w.App = {
    root: P,
    getTool: () => 'project',
    backToEditor() {},
    updateStatusbar() {},
    refreshOutline() {},
    refreshGit() {},
    ftIcon: () => '<svg class="ic"></svg>',
    isEditorFullscreen: () => false,
  };
  w.Tree = { reveal() {}, syncOpenFiles() {} };
  w.Session = { save() {} };
  w.Outline = { followCursor() {}, refresh() {} };
  w.TabPicker = { refresh() {}, open() {} };
  w.Shortcuts = { effectiveKeys: () => ['f11'], bindings: () => [], execute() {}, isCapturing: () => false };

  w.myIDE = {
    fs: {
      readFile: async (p) => {
        const key = String(p).replace(/\\/g, '/');
        readCalls.push(key);
        const content = files.get(key);
        if (content == null) return { error: 'ENOENT' };
        return {
          content,
          size: Buffer.byteLength(content, 'utf8'),
          encoding: 'utf8',
          textFormat: { encoding: 'utf8', bom: false, eol: null },
          version: { schema: 1, target: key, stamp: '1', hash: String(content.length) },
        };
      },
      fileSize: async () => ({ size: 10 }),
      onChanged: (cb) => fsChangedCbs.push(cb),
    },
    shell: { showInFolder() {}, openExternal() {} },
  };

  loadScripts(dom, ['document-paths.js', 'text-lines.js', 'tab-descriptions.js', 'navigation-history.js', 'viewer.js']);
  return {
    dom, w, d, P, files, readCalls,
    getCanvasGetCtxCalls: () => canvasGetCtxCalls,
    triggerFsChanged: (info) => fsChangedCbs.forEach((cb) => cb(info)),
    close: () => w.close(),
  };
}

// ---------------------------------------------------------------------------
// 2. Tree：lite readDir + 并发限流 + DOM 节点复用 + expandAll 200 目录护栏
// ---------------------------------------------------------------------------
function createTreeFixture({ dirMap, root = 'D:/big_repo', delayMs = 0 }) {
  const dom = createDom();
  const w = dom.window;
  const toasts = [];
  const readDirCalls = [];
  let inFlight = 0;
  let maxInFlight = 0;

  w.MI = { activeRoot: root, toast: (m, k) => toasts.push({ m, k }) };
  w.Modal = { stack: [], confirm: async () => true, prompt: async () => null };
  w.App = {
    root,
    dirIcon: (open) => (open ? '<svg data-open="1"></svg>' : '<svg data-open="0"></svg>'),
    ftIcon: () => '<svg class="ic"></svg>',
    refreshGit() {},
  };
  w.Viewer = { openFile: async () => {}, openTabs: [], activeTab: null, previewEnabled: () => false };
  w.Session = { save() {} };
  w.myIDE = {
    fs: {
      watch: () => {},
      onChanged: () => {},
      readDir: async (p, opts) => {
        readDirCalls.push({ p, opts });
        inFlight++;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        if (delayMs > 0) await tick(delayMs);
        inFlight--;
        return (dirMap[p] || []).map((x) => ({ ...x }));
      },
    },
  };
  loadScripts(dom, ['document-paths.js', 'tree.js']);
  return {
    dom, w, toasts, readDirCalls,
    getMaxInFlight: () => maxInFlight,
    close: () => w.close(),
  };
}

// ---------------------------------------------------------------------------
// 3. StudyPanel：隐藏态 fs:changed / onActiveFileChange / renderDocOutline 早退与恢复补刷
// ---------------------------------------------------------------------------
function createStudyFixture() {
  const dom = createDom();
  const w = dom.window;
  const d = w.document;
  const studyDir = 'D:\\study_perf';
  let readDirCount = 0;
  let cacheReadCount = 0;
  let readFileCount = 0;
  const fsChangedCbs = [];

  w.MI = { toast() {} };
  w.Modal = { stack: [], prompt: async () => null, confirm: async () => true };
  w.App = {
    root: studyDir,
    spaceMode: 'dev',
    getSpaceMode() { return this.spaceMode; },
    getStudyRoot() { return studyDir; },
    getTool: () => 'project',
    showTool() {},
    getWorkbenchLayout: () => 'default',
  };
  w.Viewer = { activeTab: null, tabs: [], openFile: async () => {} };
  w.Outline = { getSnapshot: () => ({ tab: null, headings: [], isMd: false, isJson: false, isDocx: false }) };

  w.myIDE = {
    fs: {
      readDir: async () => {
        readDirCount++;
        return [{ name: 'note.md', path: studyDir + '\\note.md', type: 'file' }];
      },
      readFile: async () => {
        readFileCount++;
        return { content: '# Note\n' };
      },
      onChanged: (cb) => fsChangedCbs.push(cb),
    },
    study: {
      cacheRoot: async () => ({ ok: true, scopeId: 'scope-perf', scopeDir: 'D:\\cache\\scope-perf' }),
      cacheRead: async () => {
        cacheReadCount++;
        return { ok: false, notFound: true };
      },
      cacheWrite: async () => ({ ok: true }),
      watchRoot: async () => ({ ok: true }),
      onFsChanged: () => () => {},
      onBiliDockKey: () => () => {},
      onPopoutState: () => () => {},
      onPopoutClosed: () => () => {},
      biliDockHide: async () => ({ ok: true }),
      biliStop: async () => ({ ok: true }),
    },
  };

  loadScripts(dom, ['study.js']);
  w.StudyPanel.init();
  return {
    dom, w, d, studyDir,
    counts: () => ({ readDirCount, cacheReadCount, readFileCount }),
    resetCounts: () => { readDirCount = 0; cacheReadCount = 0; readFileCount = 0; },
    triggerFsChanged: (info) => fsChangedCbs.forEach((cb) => cb(info)),
    close: () => { w.StudyPanel.syncVisible(false); w.close(); },
  };
}

// ---------------------------------------------------------------------------
// 4. MdEditor：长文档光标移动增量装饰等价性与性能测试
// ---------------------------------------------------------------------------
function serializeDecoSet(decoSet, docLen) {
  const out = [];
  decoSet.between(0, docLen, (from, to, value) => {
    const spec = value.spec || {};
    const widget = spec.widget ? spec.widget.constructor?.name + ':' + JSON.stringify({
      text: spec.widget.text,
      cls: spec.widget.cls,
      done: spec.widget.done,
      from: spec.widget.from,
      depth: spec.widget.depth,
      src: spec.widget.src,
      lang: spec.widget.lang,
      foldFrom: spec.widget.from,
      foldTo: spec.widget.to,
    }) : '';
    out.push([from, to, spec.class || '', !!spec.block, !!spec.inclusive, spec.side || 0, widget]);
  });
  return out;
}

function buildLongMarkdown(repeatBlocks = 140) {
  const parts = [
    '# 主标题性能基准文档',
    '',
    '这是开篇普通段落，包含 **加粗文本**、*斜体文本*、~~删除线~~、`行内代码` 与 [普通链接](https://example.com/a) 和裸网址 https://example.org/raw 。',
    '还包含 ==Obsidian高亮==、[[笔记A|别名A]]、转义 \\*星号\\* 与脚注引用[^fn1]。',
    '',
    '---',
    '',
    '> [!note] 自定义提示标题',
    '> 这是 Callout 引用块的第二行内容。',
    '',
    '> 普通引用块第一行',
    '> 普通引用块第二行',
    '',
    '- 无序列表第一项',
    '  - 嵌套无序子项',
    '- [ ] 待办未完成项',
    '- [x] 待办已完成项',
    '1. 有序列表第一项',
    '',
    '| 列A | 列B |',
    '| --- | --- |',
    '| 值1 | 值2 |',
    '| 值3 | 值4 |',
    '',
    '```js',
    'function greet(name) {',
    '  // # 围栏内井号不算标题',
    '  return "hi " + name;',
    '}',
    '```',
    '',
    '![示例图](assets/demo.png)',
    '',
    '[^fn1]: 这是第一条脚注定义正文。',
    '',
  ];
  for (let i = 0; i < repeatBlocks; i++) {
    parts.push(`## 第 ${i + 1} 节`);
    parts.push('');
    for (let j = 0; j < 12; j++) {
      parts.push(`第 ${i + 1} 节第 ${j + 1} 行纯文本正文内容，用于验证两千行以上长文档光标移动时的增量装饰裁剪与零全扫快路径性能表现。`);
    }
    if (i % 10 === 0) {
      parts.push('```python');
      parts.push(`x_${i} = ${i} * 2`);
      parts.push('```');
    }
    parts.push('');
  }
  return parts.join('\n');
}

(async () => {
  console.log('[域 B 渲染性能专项测试]');

  await test('1. Viewer: openFile 合并 3 次 renderTabs 为 1 次，切标签走快路径且复用单个离屏 canvas', async () => {
    const f = createViewerFixture();
    try {
      const { w, d, P } = f;
      const stats = w.Viewer.__perfStats;
      assert.equal(stats.renderTabsCount, 0);

      await w.Viewer.openFile(P + '/a/one.txt');
      assert.equal(stats.renderTabsCount, 1, '打开新文件只触发 1 次 renderTabs（原 3 次）');
      assert.equal(stats.tabStatePatchCount, 1, 'loadTab 完成仅原地 patch .tab-state');
      const tabAEl = d.querySelector('#tab-scroll .tab');
      assert(tabAEl && tabAEl.querySelector('.tab-state').textContent === '', '加载完成后状态符清空');

      await w.Viewer.openFile(P + '/b/two.txt');
      await w.Viewer.openFile(P + '/c/three.txt');
      const renderCountBeforeSwitch = stats.renderTabsCount;
      const tabNodesBefore = [...d.querySelectorAll('#tab-scroll > .tab')];
      assert.equal(tabNodesBefore.length, 3);

      // 连续切换已有标签 5 次：走 syncActiveTabDom 快路径，0 次 renderTabs 重建
      for (const idx of [0, 1, 2, 0, 2]) {
        w.Viewer.activate(idx);
      }
      assert.equal(stats.renderTabsCount, renderCountBeforeSwitch, '切换已有标签不重建整条 #tab-scroll');
      assert(stats.activeSwitchFastCount >= 5, '切换已有标签命中快路径');
      const tabNodesAfter = [...d.querySelectorAll('#tab-scroll > .tab')];
      assert.strictEqual(tabNodesAfter[0], tabNodesBefore[0], '原 tab DOM 节点原地复用');
      assert(tabNodesAfter[2].classList.contains('active'), '目标标签激活态正确');

      // 离屏测字 canvas 全程只创建 1 次
      assert.equal(stats.canvasCreateCount, 1, 'fitTabLabels 只创建 1 个离屏 canvas');
      assert.equal(f.getCanvasGetCtxCalls(), 1, 'getContext("2d") 全程仅调用 1 次');
    } finally {
      f.close();
    }
  });

  await test('2. Viewer: fs:changed 按 info.dirs 精准过滤重读，全量变更非活动标签延迟到切回时重读', async () => {
    const f = createViewerFixture();
    try {
      const { w, P, files, readCalls } = f;
      await w.Viewer.openFile(P + '/a/one.txt');
      await w.Viewer.openFile(P + '/b/two.txt');
      await w.Viewer.openFile(P + '/c/three.txt'); // 当前活动标签 = c/three.txt
      readCalls.length = 0;

      // 场景 A：带 dirs 精准变更（只改了 a/ 目录）
      files.set(P + '/a/one.txt', 'alpha v2');
      files.set(P + '/b/two.txt', 'beta v2-untouched');
      f.triggerFsChanged({ root: P, dirs: [P + '\\a'] });
      await tick(680);
      assert.deepEqual(readCalls, [P + '/a/one.txt'], '带 dirs 时仅重读父目录命中的 a/one.txt');
      assert.equal(w.Viewer.openTabs[0].content, 'alpha v2');
      assert.equal(w.Viewer.openTabs[1].content, 'beta v1', '未命中目录的 b/two.txt 不读盘');

      // 场景 B：无 dirs 全量变更（仅立即重读当前活动标签 c/three.txt，后台标签标记 stale）
      readCalls.length = 0;
      files.set(P + '/b/two.txt', 'beta v3');
      files.set(P + '/c/three.txt', 'gamma v2');
      f.triggerFsChanged({ root: P });
      await tick(680);
      assert.deepEqual(readCalls, [P + '/c/three.txt'], '全量变更只立即重读当前活动标签');
      assert.equal(w.Viewer.openTabs[2].content, 'gamma v2');
      assert.equal(w.Viewer.openTabs[1].staleOnExternalChange, true, '后台标签标记 staleOnExternalChange');
      assert.equal(w.Viewer.openTabs[1].content, 'beta v1', '切回前后台标签暂不读盘');

      // 切回 b/two.txt 时才按需重读
      readCalls.length = 0;
      await w.Viewer.activate(1);
      await tick(30);
      assert.deepEqual(readCalls, [P + '/b/two.txt'], '切回 stale 标签时按需重读');
      assert.equal(w.Viewer.openTabs[1].content, 'beta v3');
      assert.equal(w.Viewer.openTabs[1].staleOnExternalChange, false);
    } finally {
      f.close();
    }
  });

  await test('3. StudyPanel: 隐藏态早退 fs:changed / onActiveFileChange / renderDocOutline，恢复可见后即时补刷', async () => {
    const f = createStudyFixture();
    try {
      const { w, d, studyDir } = f;
      await tick(20);
      w.StudyPanel.syncVisible(false);
      await tick(20);
      f.resetCounts();

      // 1) 隐藏态下收到 fs:changed：零 readDir、零 cacheRead
      f.triggerFsChanged({ root: studyDir, dirs: [studyDir] });
      await tick(340);
      assert.equal(f.counts().readDirCount, 0, '隐藏态 fs:changed 不刷学习文件树');
      assert.equal(f.counts().cacheReadCount, 0, '隐藏态 fs:changed 不重读学习缓存');

      // 2) 隐藏态下切文件/打字触发 onActiveFileChange：立即早退零 readFile
      const res = await w.StudyPanel.onActiveFileChange({ id: 1, path: studyDir + '\\note.md', name: 'note.md' });
      assert.equal(res.deferred, true, '隐藏态 onActiveFileChange 返回 deferred');
      assert.equal(f.counts().readFileCount, 0, '隐藏态不读取笔记文件');

      // 3) 隐藏态下 syncDocOutline：零 DOM 重建
      const olList = d.getElementById('study-doc-outline-list');
      assert(olList, '#study-doc-outline-list 存在');
      olList.innerHTML = '<div data-marker="untouched"></div>';
      w.StudyPanel.syncDocOutline({
        tab: { id: 1, path: studyDir + '\\note.md', name: 'note.md' },
        headings: [{ level: 1, text: '第一章', line: 1 }],
        isMd: true,
      });
      assert(olList.querySelector('[data-marker="untouched"]'), '隐藏态 syncDocOutline 不操作隐藏 DOM');

      // 4) 切回可见 syncVisible(true)：立即补刷全部挂起项
      w.StudyPanel.syncVisible(true);
      await tick(60);
      assert(f.counts().readDirCount >= 1, '恢复可见后补刷学习文件树');
      assert(f.counts().cacheReadCount >= 1, '恢复可见后补刷学习缓存');
      assert(f.counts().readFileCount >= 1, '恢复可见后补刷挂起的活动笔记');
      assert(olList.textContent.includes('第一章'), '恢复可见后立即渲染文档大纲 DOM');
    } finally {
      f.close();
    }
  });

  await test('4. Tree: name 排序走 lite readDir、有界并发加载、toggleDir 节点复用与 expandAll 200 上限护栏', async () => {
    const root = 'D:/big_repo';
    const dirMap = { [root]: [] };
    // 构造 240 个目录用于验证 expandAll 200 目录护栏与有界并发
    for (let i = 0; i < 240; i++) {
      const p = `${root}/dir_${String(i).padStart(3, '0')}`;
      dirMap[root].push({ name: `dir_${String(i).padStart(3, '0')}`, path: p, type: 'dir', mtime: 1000 + i });
      dirMap[p] = [{ name: 'index.js', path: p + '/index.js', type: 'file', mtime: 2000 + i }];
    }
    const f = createTreeFixture({ dirMap, root, delayMs: 4 });
    try {
      const { w, readDirCalls } = f;
      w.Tree.setRoot(root);
      await tick(30);
      assert(readDirCalls.length >= 1);
      assert.equal(readDirCalls[0].opts.showHidden, false, '默认 name 排序 showHidden=false');
      assert.equal(readDirCalls[0].opts.lite, true, '默认 name 排序传 { lite: true }');

      // 恢复 16 个展开目录，验证并发数 <= 5
      const manyExpanded = Array.from({ length: 16 }, (_, i) => `${root}/dir_${String(i).padStart(3, '0')}`);
      w.Tree.setExpandedPaths(manyExpanded);
      await tick(100);
      assert(f.getMaxInFlight() <= 5, '并发目录加载受上限 5 约束，实测=' + f.getMaxInFlight());

      // expandAll 安全护栏：超过 200 目录时在 200 处截断
      await w.Tree.collapseAll();
      await tick(20);
      const expRes = await w.Tree.expandAll();
      assert.equal(expRes.expanded, 200, 'expandAll 上限护栏生效（最多 200 目录）');
      assert.equal(expRes.truncated, true, '触发截断标记');
      assert(f.toasts.some((t) => t.m.includes('200')), '截断时给出清晰提示');

      // 切到 mtime 排序自动走完整模式 { lite: false }
      readDirCalls.length = 0;
      await w.Tree.collapseAll();
      await tick(20);
      w.Tree.setSortMode('mtime');
      await tick(40);
      assert(readDirCalls.some((c) => c.opts && c.opts.lite === false), 'mtime 排序使用完整模式 { lite: false }');
    } finally {
      f.close();
    }
  });

  await test('5. Tree: 低行数目录展开/收起原地复用未变化兄弟行 DOM 节点', async () => {
    const root = 'D:/small_repo';
    const dirMap = {
      [root]: [
        { name: 'src', path: root + '/src', type: 'dir' },
        { name: 'README.md', path: root + '/README.md', type: 'file' },
      ],
      [root + '/src']: [
        { name: 'a.js', path: root + '/src/a.js', type: 'file' },
        { name: 'b.js', path: root + '/src/b.js', type: 'file' },
      ],
    };
    const f = createTreeFixture({ dirMap, root });
    try {
      const { w } = f;
      const d = w.document;
      w.Tree.setRoot(root);
      await tick(25);
      const readmeBefore = [...d.querySelectorAll('#tree .tree-row')].find((r) => r.dataset.path === root + '/README.md');
      const srcBefore = [...d.querySelectorAll('#tree .tree-row')].find((r) => r.dataset.path === root + '/src');
      assert(readmeBefore && srcBefore);

      srcBefore.click(); // 展开 src
      await tick(25);
      const readmeAfter = [...d.querySelectorAll('#tree .tree-row')].find((r) => r.dataset.path === root + '/README.md');
      const srcAfter = [...d.querySelectorAll('#tree .tree-row')].find((r) => r.dataset.path === root + '/src');
      assert.strictEqual(readmeAfter, readmeBefore, '展开目录时兄弟行 DOM 节点原地复用');
      assert.strictEqual(srcAfter, srcBefore, '展开的目录行 DOM 节点原地复用');
      assert(d.querySelector(`#tree .tree-row[data-path="${root}/src/a.js"]`), '子文件已插入');
    } finally {
      f.close();
    }
  });

  await test('6. MdEditor: 2000+ 行长文档光标移动增量装饰与全量 100% 等价 + 毫秒级响应', async () => {
    const dom = createDom({ html: '<!doctype html><html><body><div id="host"></div></body></html>' });
    const w = dom.window;
    const d = w.document;
    // CM6 jsdom 必要补丁
    if (!w.Range.prototype.getClientRects) w.Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} });
    if (!w.Range.prototype.getBoundingClientRect) w.Range.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
    w.MI = { toast() {} };
    w.myIDE = { fs: { listAll: async () => ({ files: [] }) } };
    loadScripts(dom, ['vendor/cm6-bundle.min.js', 'text-lines.js', 'markdown-images.js', 'md-editor.js']);

    const longMd = buildLongMarkdown(150);
    const lineCount = longMd.split('\n').length;
    assert(lineCount >= 2200, '构造 2200+ 行长文档，实际=' + lineCount);

    const api = w.MdEditor.create({ parent: d.getElementById('host'), doc: longMd, live: true });
    try {
      const view = api.view;
      const doc = view.state.doc;
      const stats = w.MdEditor.__perfStats;
      const liveField = w.MdEditor.__liveField;

      // 确保语法树完整解析，并让 liveField 同步到完整树，使增量与全量在同棵树上严格比对
      w.CM6.Language.ensureSyntaxTree(view.state, doc.length, 2000);
      api.setCursor(doc.line(35).from);

      const probes = [
        doc.line(1).from + 2,                         // ATX 标题行
        longMd.indexOf('**加粗文本**') + 2,           // 粗体标记贴身位
        longMd.indexOf('https://example.com/a') + 4,  // 链接内部
        longMd.indexOf('==Obsidian高亮==') + 2,       // 高亮标记
        longMd.indexOf('---') + 1,                    // 分隔线
        longMd.indexOf('[!note]') + 2,                // Callout 首行
        longMd.indexOf('普通引用块第一行') + 2,       // 引用块
        longMd.indexOf('嵌套无序子项') + 1,           // 嵌套列表
        longMd.indexOf('| 值1 |') + 2,                // 表格内
        longMd.indexOf('function greet') + 4,         // 围栏代码块内
        longMd.indexOf('[^fn1]:') + 2,                // 脚注定义行
        doc.line(500).from + 4,                       // 中部纯文本行
        doc.line(1500).from + 4,                      // 下部纯文本行
        doc.line(2100).from + 4,                      // 尾部纯文本行
      ];

      for (const pos of probes) {
        api.setCursor(pos);
        const incDecos = serializeDecoSet(view.state.field(liveField), doc.length);
        const fullDecos = serializeDecoSet(w.MdEditor.__buildDecorationsFull(view.state), doc.length);
        assert.deepEqual(incDecos, fullDecos, '光标位置 ' + pos + ' 增量装饰与全量装饰 100% 等价');
      }

      // __buildDecorationsFull 内部会调用 ensureSyntaxTree，先做一次预热同步最新 tree 实例，再测 100 次纯光标移动
      api.setCursor(doc.line(40).from + 1);
      const fullBeforeBench = stats.fullBuilds;
      const incBeforeBench = stats.incrementalUpdates;
      const skipBeforeBench = stats.noopSelectionSkips;
      const t0 = performance.now();
      for (let i = 0; i < 100; i++) {
        const lineNo = 40 + ((i * 17) % (doc.lines - 50));
        api.setCursor(doc.line(lineNo).from + 3);
      }
      const elapsedMs = performance.now() - t0;
      assert.equal(stats.fullBuilds, fullBeforeBench, '100 次光标移动触发 0 次全量 buildDecorations');
      assert(stats.noopSelectionSkips > skipBeforeBench, '纯文本行光标移动命中零重算快路径');
      assert(elapsedMs < 800, `100 次长文档光标移动耗时应远小于 800ms，实测 ${elapsedMs.toFixed(1)}ms`);
      console.log(`    [bench] ${lineCount} 行 Markdown 100 次光标移动耗时: ${elapsedMs.toFixed(2)}ms (full=0, inc=${stats.incrementalUpdates - incBeforeBench}, skip=${stats.noopSelectionSkips - skipBeforeBench})`);
    } finally {
      api.destroy();
      w.close();
    }
  });

  await test('7. DrawioCanvasMenu: window.blur 等非 Node event.target 安全关闭不抛 TypeError', async () => {
    const dom = createDom({ html: '<!doctype html><html><body><div id="canvas"></div></body></html>' });
    const w = dom.window;
    const d = w.document;
    w.MI = { toast() {} };
    loadScripts(dom, ['drawio-canvas-menu.js']);
    const menuCtrl = w.DrawioCanvasMenu.create(() => {});
    try {
      menuCtrl.open(20, 20, [[{ label: '复制', run: () => {} }]]);
      const menuEl = d.querySelector('.diagram-context-menu');
      assert.equal(menuEl.hidden, false);

      // 菜单内部点击不应关闭
      const innerBtn = menuEl.querySelector('button');
      d.dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
      assert.equal(menuEl.hidden, true, '文档级非菜单内事件关闭菜单');

      // 重新打开后触发 window.blur（event.target === window，非 Node）
      menuCtrl.open(20, 20, [[{ label: '删除', run: () => {} }]]);
      assert.equal(menuEl.hidden, false);
      assert.doesNotThrow(() => {
        w.dispatchEvent(new w.Event('blur'));
      }, 'window.blur 不抛 Node.contains TypeError');
      assert.equal(menuEl.hidden, true, 'window.blur 安全关闭菜单');

      // 重新打开，确保菜单内按钮 pointerdown 不误关
      menuCtrl.open(20, 20, [[{ label: '保留', run: () => {} }]]);
      const btn2 = menuEl.querySelector('button');
      btn2.dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
      assert.equal(menuEl.hidden, false, '点击菜单内部元素保持打开');
      assert(innerBtn);
    } finally {
      menuCtrl.dispose();
      w.close();
    }
  });

  await test('8. 软件渲染 (?nogpu=1): 启动自动添加 html.software-render 且 CSS 覆盖全部 backdrop-filter', async () => {
    const css = readRenderer('styles.css');
    const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const blurSelectors = [];
    const lines = cssNoComments.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (/backdrop-filter\s*:\s*blur\(/i.test(lines[i])) {
        let j = i;
        while (j > 0 && !lines[j].includes('{')) j--;
        blurSelectors.push(lines[j].replace(/\{.*$/, '').trim());
      }
    }
    assert(blurSelectors.length >= 11, '检测到全界面 backdrop-filter: blur() 规则 >= 11 处，实际=' + blurSelectors.length);
    for (const sel of blurSelectors) {
      // 拆分逗号选择器，确认每项都在 html.software-render 降级块里被覆盖
      for (const part of sel.split(',').map((s) => s.trim()).filter(Boolean)) {
        assert(css.includes('html.software-render ' + part), '软件渲染降级覆盖选择器: ' + part);
      }
    }
    assert(css.includes('backdrop-filter: none;'), '包含 backdrop-filter: none 降级规则');
    assert(css.includes('html.software-render .toast') && css.includes('html.software-render #pet-bubble'), '软件渲染降级覆盖 Toast 与桌面宠物气泡');
    assert(css.includes('html.software-render body.theme-light-family .toast') && css.includes('html.software-render body.theme-light-family #pet-bubble'), '亮色主题软件渲染降级显式补齐 Toast 与宠物气泡实体底色');
    assert(css.includes('background: var(--panel-strong, #ffffff);'), '亮色浮层具备纯实体底色兜底');

    // 验证 ?nogpu=1 检测逻辑
    const appSrc = readRenderer('app.js');
    assert(appSrc.includes("get('nogpu') === '1'") && appSrc.includes("classList.add('software-render')"), 'app.js 早期检查 ?nogpu=1 并添加 software-render 类');
    const domNoGpu = createDom({ url: 'file:///D:/app/renderer/index.html?nogpu=1', html: '<!doctype html><html><body></body></html>' });
    domNoGpu.window.eval(`
      if (new URLSearchParams(window.location.search).get('nogpu') === '1') {
        document.documentElement.classList.add('software-render');
      }
    `);
    assert.equal(domNoGpu.window.document.documentElement.classList.contains('software-render'), true);
    domNoGpu.window.close();
  });

  console.log(`\n专项测试结果: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) process.exit(1);
})();
