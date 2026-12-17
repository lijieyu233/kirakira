'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const readRenderer = (f) => fs.readFileSync(path.join(root, 'renderer', f), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 10));

function createDom() {
  const dom = new JSDOM(readRenderer('index.html'), {
    url: 'https://cm-search-panel.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  Object.defineProperty(w.navigator, 'platform', { value: 'Win32' });
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  w.Range.prototype.getClientRects = () => [];
  w.Range.prototype.getBoundingClientRect = () => rect;

  w.MI = { toast() {}, perf: (_n, fn) => (typeof fn === 'function' ? fn() : undefined), log() {}, getTableMode: () => 'auto', renderFor: () => null, activeRoot: 'C:/proj' };
  w.App = {
    root: 'C:/proj',
    getTool: () => 'project',
    ftIcon: () => '<svg></svg>',
    updateStatusbar() {},
    refreshOutline() {},
    refreshGit() {},
    backToEditor() {},
    setEditorCollapsed() {},
  };
  w.DocumentPaths = require('../renderer/document-paths.js');
  w.Tree = { getExpandedPaths: () => [], setExpandedPaths() {}, select() {}, reveal() {} };
  w.Modal = { stack: [] };
  w.Outline = { followCursor() {}, syncFromEditor() {} };
  w.TabPicker = { refresh() {} };
  w.Shortcuts = { bindings: () => [], onChanged() {}, invalidateContext() {}, register() {}, load() {}, isCapturing: () => false };

  const files = {
    'C:/proj/doc.md': '# 标题\n\nalpha beta Alpha\n\n```js\nconst alpha = 1;\n```\n',
    'C:/proj/app.js': 'const foo = 1;\nconst foobar = 2;\nfunction test() { return foo + Foo; }\n',
  };
  w.myIDE = {
    fs: {
      readFile: async (p) => files[p] != null
        ? { content: files[p], encoding: 'utf8', version: { schema: 1, target: p, stamp: '1', hash: files[p] } }
        : { error: 'ENOENT', errorCode: 'ENOENT' },
      fileVersion: async (p) => ({ absent: files[p] == null, version: { schema: 1, target: p, stamp: '1', hash: files[p] || '' } }),
      writeFile: async (p, c) => { files[p] = c; return { ok: true }; },
      onChanged() {},
    },
  };

  for (const file of [
    'vendor/cm6-bundle.min.js',
    'text-lines.js',
    'markdown-images.js',
    'cm-search-panel.js',
    'md-editor.js',
    'code-editor.js',
    'navigation-history.js',
    'closed-tabs.js',
    'tab-descriptions.js',
    'viewer.js',
  ]) {
    w.eval(readRenderer(file));
  }

  return { dom, w, doc: w.document, files };
}

function keyOn(w, target, key, opts = {}) {
  const ev = new w.KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...opts,
  });
  Object.defineProperty(ev, 'keyCode', {
    get: () => key === 'Enter' ? 13 : key === 'Escape' ? 27 : key === 'F3' ? 114 : 0,
  });
  target.dispatchEvent(ev);
  return ev;
}

function typeIn(w, input, value) {
  input.value = value;
  input.dispatchEvent(new w.Event('input', { bubbles: true }));
}

(async () => {
  let passed = 0;
  async function test(name, fn) {
    const ctx = createDom();
    try {
      await fn(ctx);
      passed++;
      console.log('ok ' + name);
    } finally {
      try { ctx.w.Viewer?.cm?.destroy?.(); } catch {}
      ctx.w.close();
    }
  }

  await test('1. 查找 vs 替换模式、折叠切换、Mod-h 聚焦替换框、单行/多行选区预填与清空按钮', async ({ w, doc }) => {
    const wrap = doc.createElement('div');
    doc.body.append(wrap);
    const md = w.MdEditor.create({ parent: wrap, doc: 'hello world\nsecond line\nhello again', live: true });

    // 单行选区自动预填
    md.setCursor(0, 5); // "hello"
    md.find(false);
    const panel = wrap.querySelector('.cm-panel.cm-search.cm-search-card');
    assert(panel, '应挂载 .cm-panel.cm-search.cm-search-card');
    assert(wrap.querySelector('.cm-panels-top .cm-search-card'), '应在 .cm-panels-top 内');
    const toggle = panel.querySelector('.cm-search-toggle');
    const searchInput = panel.querySelector('.cm-search-input');
    const clearBtn = panel.querySelector('.cm-search-clear');
    const replaceRow = panel.querySelector('.cm-search-replace-row');
    const replaceInput = panel.querySelector('.cm-search-replace-input');

    assert.equal(searchInput.value, 'hello');
    assert.equal(clearBtn.hidden, false);
    assert.equal(replaceRow.hidden, true);
    assert.equal(toggle.textContent, '▸');
    assert.equal(toggle.title, '展开替换');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(doc.activeElement, searchInput);

    // 点击折叠开关展开 / 收起替换行
    toggle.click();
    assert.equal(replaceRow.hidden, false);
    assert.equal(toggle.textContent, '▾');
    assert.equal(toggle.title, '收起替换');
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(doc.activeElement, replaceInput);

    toggle.click();
    assert.equal(replaceRow.hidden, true);
    assert.equal(toggle.textContent, '▸');

    // CM6 Mod-h 快捷键直接展开替换行并聚焦替换框
    keyOn(w, md.view.contentDOM, 'h', { ctrlKey: true });
    assert.equal(replaceRow.hidden, false);
    assert.equal(doc.activeElement, replaceInput);

    // 一键清空按钮
    clearBtn.click();
    assert.equal(searchInput.value, '');
    assert.equal(clearBtn.hidden, true);
    assert.equal(doc.activeElement, searchInput);

    // 多行选区不乱预填（保留旧值或空）
    w.CmSearchPanel.close(md.view);
    md.setCursor(0, 15); // 跨换行 "hello world\nsec"
    md.find(false);
    const searchInput2 = wrap.querySelector('.cm-search-input');
    assert.equal(searchInput2.value, '');
    md.destroy();
  });

  await test('2. Viewer.openFind(true/false) 透传联动（Markdown Live Preview 与 CodeEditor）', async ({ w, doc }) => {
    await w.Viewer.openFile('C:/proj/doc.md');
    await tick();
    w.Viewer.openFind(false);
    let panel = doc.querySelector('#viewer .cm-search-card');
    assert(panel, 'Markdown 视图应打开搜索卡片');
    assert.equal(panel.querySelector('.cm-search-replace-row').hidden, true);

    w.Viewer.openFind(true);
    assert.equal(panel.querySelector('.cm-search-replace-row').hidden, false);
    assert.equal(doc.activeElement, panel.querySelector('.cm-search-replace-input'));

    await w.Viewer.openFile('C:/proj/app.js');
    await tick();
    w.Viewer.openFind(true);
    panel = doc.querySelector('#viewer .cm-search-card');
    assert(panel, '代码编辑视图应打开搜索卡片');
    assert.equal(panel.querySelector('.cm-search-replace-row').hidden, false);
    assert.equal(doc.activeElement, panel.querySelector('.cm-search-replace-input'));

    w.Viewer.openFind(false);
    assert.equal(panel.querySelector('.cm-search-replace-row').hidden, true);
    assert.equal(doc.activeElement, panel.querySelector('.cm-search-input'));
  });

  await test('3. 实时精准计数、大文档 1000+ 上限、无结果与非法正则反馈', async ({ w, doc }) => {
    const wrap = doc.createElement('div');
    doc.body.append(wrap);
    const ce = w.CodeEditor.create({ parent: wrap, doc: 'cat catalog Cat CAT', ext: 'js' });
    ce.find(false);
    const panel = wrap.querySelector('.cm-search-card');
    const input = panel.querySelector('.cm-search-input');
    const inputWrap = panel.querySelector('.cm-search-input-wrap');
    const countEl = panel.querySelector('.cm-search-count');
    const [caseBtn, wordBtn, reBtn] = [...panel.querySelectorAll('.cm-search-opt')];

    // 默认忽略大小写
    typeIn(w, input, 'cat');
    assert.equal(countEl.textContent, '共 4 条');

    // Enter / Shift+Enter / F3 / Shift+F3 实时刷新当前序号
    keyOn(w, input, 'Enter');
    assert.equal(countEl.textContent, '第 1 / 4 条');
    keyOn(w, input, 'Enter');
    assert.equal(countEl.textContent, '第 2 / 4 条');
    keyOn(w, input, 'Enter', { shiftKey: true });
    assert.equal(countEl.textContent, '第 1 / 4 条');
    keyOn(w, ce.view.contentDOM, 'F3');
    assert.equal(countEl.textContent, '第 2 / 4 条');
    keyOn(w, ce.view.contentDOM, 'F3', { shiftKey: true });
    assert.equal(countEl.textContent, '第 1 / 4 条');

    // 区分大小写 Aa
    caseBtn.click();
    assert.equal(caseBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(countEl.textContent, '第 1 / 2 条');

    // 全字匹配 \b
    wordBtn.click();
    assert.equal(wordBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(countEl.textContent, '第 1 / 1 条');

    // 文档编辑后实时刷新计数
    ce.view.dispatch({ changes: { from: ce.view.state.doc.length, insert: ' cat' } });
    assert.equal(countEl.textContent, '第 1 / 2 条');

    // 光标移动到空白处刷新计数
    ce.setCursor(11);
    assert.equal(countEl.textContent, '共 2 条');

    // 无结果柔和红字 + 描边 + 禁用操作按钮
    typeIn(w, input, 'notfound');
    assert.equal(countEl.textContent, '无结果');
    assert(countEl.classList.contains('is-empty'));
    assert(inputWrap.classList.contains('is-empty'));
    assert.equal(panel.querySelector('[data-act="next"]').disabled, true);
    assert.equal(panel.querySelector('[data-act="prev"]').disabled, true);
    assert.equal(panel.querySelector('[data-act="select"]').disabled, true);

    // 勾选正则 + 非法表达式显示 正则错误 及悬停信息
    reBtn.click();
    assert.equal(reBtn.getAttribute('aria-pressed'), 'true');
    typeIn(w, input, '[unclosed');
    assert.equal(countEl.textContent, '正则错误');
    assert(countEl.classList.contains('is-error'));
    assert(inputWrap.classList.contains('is-error'));
    assert(countEl.title && countEl.title.length > 0, '应有悬停正则错误信息');

    // 合法正则恢复正常匹配
    caseBtn.click(); // 关掉大小写区分
    wordBtn.click(); // 关掉全字
    typeIn(w, input, '\\bcat\\b');
    assert.equal(countEl.textContent, '共 4 条');

    // 超大文档 1000+ 安全上限
    reBtn.click(); // 关掉正则
    ce.setValue('hit '.repeat(1205));
    typeIn(w, input, 'hit');
    assert.equal(countEl.textContent, '共 1000+ 条');
    ce.setCursor(ce.view.state.doc.length - 4, ce.view.state.doc.length - 1);
    assert.equal(countEl.textContent, '第 1000+ / 1000+ 条');

    ce.destroy();
  });

  await test('4. ↑/↓/全选(Alt+Enter)/单替/全替(Ctrl+Alt+Enter)/已替换提示与 Esc 退焦', async ({ w, doc }) => {
    const wrap = doc.createElement('div');
    doc.body.append(wrap);
    const ce = w.CodeEditor.create({ parent: wrap, doc: 'foo 1 foo 2 foo 3', ext: 'js' });
    ce.find(true);
    const panel = wrap.querySelector('.cm-search-card');
    const searchInput = panel.querySelector('.cm-search-input');
    const replaceInput = panel.querySelector('.cm-search-replace-input');
    const feedback = panel.querySelector('.cm-search-feedback');
    const nextBtn = panel.querySelector('[data-act="next"]');
    const prevBtn = panel.querySelector('[data-act="prev"]');
    const selectBtn = panel.querySelector('[data-act="select"]');
    const replaceOneBtn = panel.querySelector('[data-act="replace"]');
    const replaceAllBtn = panel.querySelector('[data-act="replaceAll"]');

    typeIn(w, searchInput, 'foo');
    assert.equal(wrap.querySelectorAll('.cm-searchMatch').length, 3);

    nextBtn.click();
    assert.deepEqual({ ...ce.getSelection() }, { from: 0, to: 3, head: 3 });
    nextBtn.click();
    assert.deepEqual({ ...ce.getSelection() }, { from: 6, to: 9, head: 9 });
    prevBtn.click();
    assert.deepEqual({ ...ce.getSelection() }, { from: 0, to: 3, head: 3 });

    // 替换当前并跳下一个（Replace 输入框 Enter）
    typeIn(w, replaceInput, 'bar');
    keyOn(w, replaceInput, 'Enter');
    assert.equal(ce.getValue(), 'bar 1 foo 2 foo 3');
    assert.deepEqual({ ...ce.getSelection() }, { from: 6, to: 9, head: 9 });

    // 单次点击替换按钮
    replaceOneBtn.click();
    assert.equal(ce.getValue(), 'bar 1 bar 2 foo 3');
    assert.deepEqual({ ...ce.getSelection() }, { from: 12, to: 15, head: 15 });

    // Alt+Enter 全选匹配
    typeIn(w, searchInput, 'bar');
    keyOn(w, searchInput, 'Enter', { altKey: true });
    assert.equal(ce.view.state.selection.ranges.length, 2);
    selectBtn.click();
    assert.equal(ce.view.state.selection.ranges.length, 2);

    // Ctrl+Alt+Enter 全部替换并提示已替换 N 处，0 匹配时禁用按钮
    typeIn(w, replaceInput, 'baz');
    keyOn(w, replaceInput, 'Enter', { ctrlKey: true, altKey: true });
    assert.equal(ce.getValue(), 'baz 1 baz 2 foo 3');
    assert.equal(feedback.hidden, false);
    assert.equal(feedback.textContent, '已替换 2 处');
    assert.equal(replaceOneBtn.disabled, true);
    assert.equal(replaceAllBtn.disabled, true);

    // Esc 关闭并把焦点还给编辑器
    searchInput.focus();
    keyOn(w, searchInput, 'Escape');
    assert.equal(wrap.querySelector('.cm-panel.cm-search'), null);
    assert.equal(doc.activeElement, ce.view.contentDOM);
    assert.equal(ce.view.hasFocus, true);

    // 再次打开后用 × 按钮关闭也还焦
    ce.find(false);
    const closeBtn = wrap.querySelector('.cm-search-close');
    closeBtn.focus();
    closeBtn.click();
    assert.equal(wrap.querySelector('.cm-panel.cm-search'), null);
    assert.equal(doc.activeElement, ce.view.contentDOM);
    ce.destroy();
  });

  await test('5. 只读文档隐藏替换折叠按钮与替换行，MdEditor 与 CodeEditor 双实例独立互不干扰', async ({ w, doc }) => {
    const wrapMd = doc.createElement('div');
    const wrapCode = doc.createElement('div');
    doc.body.append(wrapMd, wrapCode);

    const md = w.MdEditor.create({ parent: wrapMd, doc: '# 标题\n\n测试 alpha 和 alpha', live: true });
    const ce = w.CodeEditor.create({ parent: wrapCode, doc: 'const beta = 1;\nconst beta2 = 2;\n', ext: 'js' });

    // 只读 Markdown 编辑器打开 find(true) 仍隐藏替换控件
    md.setReadOnly(true);
    md.find(true);
    const mdPanel = wrapMd.querySelector('.cm-search-card');
    assert(mdPanel);
    assert.equal(mdPanel.querySelector('.cm-search-toggle').hidden, true);
    assert.equal(mdPanel.querySelector('.cm-search-replace-row').hidden, true);
    assert.equal(doc.activeElement, mdPanel.querySelector('.cm-search-input'));

    // 恢复可写后动态显示折叠按钮
    md.setReadOnly(false);
    assert.equal(mdPanel.querySelector('.cm-search-toggle').hidden, false);

    // 双实例独立查找条件与计数
    typeIn(w, mdPanel.querySelector('.cm-search-input'), 'alpha');
    ce.find(true);
    const cePanel = wrapCode.querySelector('.cm-search-card');
    typeIn(w, cePanel.querySelector('.cm-search-input'), 'beta');

    assert.equal(mdPanel.querySelector('.cm-search-count').textContent, '共 2 条');
    assert.equal(cePanel.querySelector('.cm-search-count').textContent, '共 2 条');
    assert.equal(mdPanel.querySelector('.cm-search-replace-row').hidden, true);
    assert.equal(cePanel.querySelector('.cm-search-replace-row').hidden, false);

    // 动态切回只读时立刻收起并隐藏替换控件
    ce.setReadOnly(true);
    assert.equal(cePanel.querySelector('.cm-search-toggle').hidden, true);
    assert.equal(cePanel.querySelector('.cm-search-replace-row').hidden, true);

    md.destroy();
    ce.destroy();
  });

  await test('6. 自包含主题样式检查：悬浮定位、CSS 变量、高亮规则与旧规则清理', async () => {
    const panelSrc = readRenderer('cm-search-panel.js');
    const mdSrc = readRenderer('md-editor.js');
    const codeSrc = readRenderer('code-editor.js');
    const stylesSrc = readRenderer('styles.css');

    assert(panelSrc.includes('.cm-panels.cm-panels-top'));
    assert(panelSrc.includes('--bg-panel'));
    assert(panelSrc.includes('--bg-input'));
    assert(panelSrc.includes('--border-mid'));
    assert(panelSrc.includes('--accent'));
    assert(panelSrc.includes('--text'));
    assert(panelSrc.includes('--text-dim'));
    assert(panelSrc.includes('--red'));
    assert(panelSrc.includes('--ui-font-size'));
    assert(panelSrc.includes('.cm-searchMatch::before'));
    assert(panelSrc.includes('.cm-searchMatch-selected::before'));
    assert(!mdSrc.includes('.cm-panel.cm-search input'), 'md-editor.js 应移除旧粗糙规则');
    assert(!codeSrc.includes('.cm-panel.cm-search input'), 'code-editor.js 应移除旧粗糙规则');
    assert(!codeSrc.includes("color: '#fff'"), 'code-editor.js 不应硬编码 #fff');
    assert(stylesSrc.includes('--bg-panel'), '未误改 styles.css 基础变量');
  });

  console.log(`\n全部通过：${passed} 个用例`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
