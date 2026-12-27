'use strict';
// Wave 2 浮层审计回归：翻译 / AI 审批 / 代码块 / 全部标签 / 快速打开 / 编辑器查找面板
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const read = (f) => fs.readFileSync(path.join(__dirname, '../renderer', f), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('  ok ' + name); }

function modalFor(w) {
  return {
    stack: [],
    show(box) {
      box.modalOrigin = w.document.activeElement;
      this.stack.push(box);
      w.document.getElementById('modal-mask').classList.remove('hidden');
      w.document.getElementById('modal-mask').append(box);
    },
    hide() {
      const box = this.stack.pop();
      box?.remove();
      if (!this.stack.length) w.document.getElementById('modal-mask').classList.add('hidden');
      box?.onModalHide?.();
    },
  };
}

function translateFixture() {
  const dom = new JSDOM('<button id="origin">origin</button><div id="modal-mask" class="hidden"></div>', { url: 'http://overlay.invalid', runScripts: 'outside-only' });
  const w = dom.window, pending = [], toasts = [];
  w.MI = { toast: (m, t) => toasts.push([m, t]), copyText() {} };
  w.Settings = { open() {} };
  w.Modal = modalFor(w);
  w.myIDE = { llm: { chat: () => new Promise((resolve) => pending.push(resolve)) } };
  w.AiPanel = { PROVIDERS: [] };
  w.eval(read('translate.js'));
  w.Translate.setConfig({
    profiles: [
      { id: 'a', name: '甲', baseUrl: 'http://a.invalid', model: 'a' },
      { id: 'broken', name: '未配置', baseUrl: '', model: '' },
    ],
    activeId: 'a',
  });
  return { dom, w, pending, toasts, q: (s) => w.document.querySelector(s) };
}

(async () => {
  await test('翻译失败时译文区显示明确错误态，不再停留在「翻译中…」，改原文后错误态清除', async () => {
    const f = translateFixture();
    try {
      f.w.Translate.run('hello');
      assert.equal(f.q('#tr-dst').textContent, '翻译中…');
      f.pending[0]({ error: '401 未授权' });
      await tick();
      const dst = f.q('#tr-dst');
      assert.equal(dst.textContent, '翻译失败：401 未授权');
      assert(dst.classList.contains('tr-error'));
      assert(!dst.classList.contains('tr-pending'));
      assert.equal(f.q('#tr-copy-ic').hidden, true, '错误文案不能被当成译文复制');
      assert.equal(f.toasts.at(-1)[1], 'err');
      f.q('#tr-src').value = 'hello2';
      f.q('#tr-src').dispatchEvent(new f.w.Event('input'));
      assert(!dst.classList.contains('tr-error'));
      assert.equal(dst.textContent, '');
    } finally { f.dom.window.close(); }
  });

  await test('翻译框被上层弹窗覆盖时重开，旧框同时从 Modal.stack 摘除，不留脱离文档的栈项', async () => {
    const f = translateFixture();
    try {
      f.w.Translate.run('');
      const oldBox = f.q('.tr-box');
      const upper = f.w.document.createElement('div');
      f.w.Modal.show(upper);
      f.w.Translate.run('');
      assert(!oldBox.isConnected);
      assert(!f.w.Modal.stack.includes(oldBox), '旧翻译框不能残留在 Modal.stack');
      assert.equal(f.w.Modal.stack.length, 2);
      assert.equal(f.w.Modal.stack[0], upper);
      f.w.Translate.closeBox();
      f.w.Modal.hide();
      assert.equal(f.w.Modal.stack.length, 0);
      assert(f.q('#modal-mask').classList.contains('hidden'));
    } finally { f.dom.window.close(); }
  });

  await test('翻译框外部 Modal.hide / onModalCancel 清理定时器、作废在途请求并归还焦点', async () => {
    const f = translateFixture();
    try {
      const timers = new Set();
      const rawSet = f.w.setTimeout.bind(f.w), rawClear = f.w.clearTimeout.bind(f.w);
      f.w.setTimeout = (fn, ms) => { const id = rawSet(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; };
      f.w.clearTimeout = (id) => { timers.delete(id); rawClear(id); };
      const origin = f.q('#origin');
      origin.focus();
      f.w.Translate.run('hi');
      const box = f.q('.tr-box');
      assert.equal(typeof box.onModalCancel, 'function');
      assert.equal(typeof box.onModalHide, 'function');
      f.pending[0]({ text: '你好' });
      await tick();
      f.q('#tr-copy').click();
      assert.equal(timers.size, 1);
      // 外部直接 Modal.hide() 也要清理定时器并归还焦点
      f.w.Modal.hide();
      assert.equal(timers.size, 0, '关闭后不应遗留操作已脱离节点的定时器');
      assert.equal(f.w.document.activeElement, origin);
      // 再次打开并用 onModalCancel 关闭
      f.w.Translate.run('');
      f.q('.tr-box').onModalCancel();
      assert(!f.q('.tr-box'));
      assert.equal(f.w.document.activeElement, origin);
    } finally { f.dom.window.close(); }
  });

  await test('翻译切换至未配置服务时立刻作废上一服务的在途请求，不发生迟到覆盖；IME 组合态不误关/误提交', async () => {
    const f = translateFixture();
    try {
      f.w.Translate.run('hello');
      assert.equal(f.pending.length, 1);
      const prov = f.q('#tr-provider');
      prov.value = 'broken';
      prov.dispatchEvent(new f.w.Event('change'));
      assert.equal(f.q('#tr-do').disabled, false);
      assert.equal(f.q('#tr-dst').textContent, '');
      f.pending[0]({ text: '旧服务的迟到结果' });
      await tick();
      assert.equal(f.q('#tr-dst').textContent, '', '旧服务的迟到响应不能回填');
      // IME 组合态测试
      const src = f.q('#tr-src');
      src.dispatchEvent(new f.w.CompositionEvent('compositionstart', { bubbles: true }));
      src.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert(f.q('.tr-box'), '组合态 Esc 不关闭翻译框');
      src.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      assert.equal(f.pending.length, 1, '组合态 Enter 不触发翻译');
      src.dispatchEvent(new f.w.CompositionEvent('compositionend', { bubbles: true }));
      src.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert(!f.q('.tr-box'));
    } finally { f.dom.window.close(); }
  });

  function approvalFixture({ answer, stop, target = 'C:/工作区/超长中文目录名/用于悬停展示完整路径的文件.md' }) {
    const html = read('ai-approval.html').replace(/<script[^>]*src="ai-approval.js"[^>]*><\/script>/, '');
    const dom = new JSDOM(html, { url: 'http://approval.invalid', runScripts: 'outside-only' });
    const w = dom.window, calls = { answer: [], stop: [] };
    let show = null;
    w.requestAnimationFrame = undefined;
    w.aiApproval = {
      show: (fn) => { show = fn; },
      answer: (...args) => { calls.answer.push(args); return answer(...args); },
      stop: (...args) => { calls.stop.push(args); return stop(...args); },
      resize: async () => ({ ok: true }),
    };
    w.eval(read('ai-approval.js'));
    show({ id: 'n1', type: 'operation', effect: { kind: 'write', target, oldText: 'a', content: 'b' }, call: { args: {} } });
    return { dom, w, calls, $: (id) => w.document.getElementById(id) };
  }

  await test('AI 审批：answer 通道返回 undefined 时不抛 TypeError，拒绝按钮恢复可用并提示失效；长路径补齐 title', async () => {
    const rejections = [];
    const onRejection = (e) => rejections.push(e);
    process.on('unhandledRejection', onRejection);
    const targetPath = 'C:/工作区/超长中文目录名/用于悬停展示完整路径的文件.md';
    const f = approvalFixture({ answer: async () => undefined, stop: async () => ({ ok: true }), target: targetPath });
    try {
      assert.equal(f.$('target').title, targetPath);
      f.$('accept').click();
      await tick(); await tick();
      assert.equal(rejections.length, 0, '不能产生未处理的 Promise 拒绝');
      assert.equal(f.$('reject').disabled, false);
      assert.equal(f.$('close').disabled, false);
      assert.equal(f.$('note').textContent, '确认已失效，请拒绝后重新申请');
      f.$('reject').click();
      await tick();
      assert.equal(f.calls.answer.length, 2, '失效后仍可再次拒绝');
    } finally { process.off('unhandledRejection', onRejection); f.dom.window.close(); }
  });

  await test('AI 审批：停止任务失败后解锁，Esc 仍可拒绝；输入法组合态与长按 Esc 不误触', async () => {
    const f = approvalFixture({ answer: async () => ({ ok: true }), stop: async () => { throw new Error('通道断开'); } });
    try {
      assert.equal(f.$('stop').hidden, false);
      f.$('stop').click();
      await tick(); await tick();
      assert.equal(f.calls.stop.length, 1);
      assert.equal(f.$('stop').disabled, false);
      assert.equal(f.$('note').textContent, '停止任务失败，请重试或直接拒绝');
      const key = (init) => f.w.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init }));
      key({ isComposing: true }); key({ keyCode: 229 }); key({ repeat: true });
      assert.equal(f.calls.answer.length, 0);
      key({});
      await tick();
      assert.equal(f.calls.answer.length, 1);
      assert.equal(f.calls.answer[0][1], false);
    } finally { f.dom.window.close(); }
  });

  await test('AI 代码块：无 <code> 的 pre 复制不夹带操作栏按钮文字，异步插入失败吞错并提示', async () => {
    const rejections = [];
    const onRejection = (e) => rejections.push(e);
    process.on('unhandledRejection', onRejection);
    const dom = new JSDOM('<div id="root"></div>', { runScripts: 'outside-only' });
    const w = dom.window;
    try {
      w.eval(read('ai-code-blocks.js'));
      const copied = [], toasts = [];
      const pre = w.document.createElement('pre');
      pre.textContent = 'echo 你好';
      w.AiCodeBlocks.decorate(
        { querySelectorAll: () => [pre], ownerDocument: w.document },
        {
          copyText: async (t) => { copied.push(t); return true; },
          insertIntoEditor: async () => { throw new Error('编辑器只读'); },
          toast: (m, t) => toasts.push([m, t]),
        },
      );
      assert(pre.querySelector('.ai-code-acts'), '脱离文档的 pre 把操作栏挂在内部');
      pre.querySelector('[data-action="copy"]').click();
      await tick();
      assert.deepEqual(copied, ['echo 你好']);
      assert.equal(w.AiCodeBlocks.extractCodeText(pre, null), 'echo 你好');
      pre.querySelector('[data-action="insert"]').click();
      await tick(); await tick();
      assert.equal(rejections.length, 0);
      assert.deepEqual(toasts.at(-1), ['插入失败', 'err']);
    } finally { process.off('unhandledRejection', onRejection); w.close(); }
  });

  function pickerFixture() {
    const dom = new JSDOM('<div id="toolbar"></div><div id="modal-mask" class="hidden"></div>', { url: 'http://picker.invalid', runScripts: 'outside-only' });
    const w = dom.window, toasts = [];
    w.MI = { toast: (m, t) => toasts.push([m, t]), copyText() {} };
    w.Modal = modalFor(w);
    w.App = { root: 'C:/proj' };
    w.DocumentPaths = require('../renderer/document-paths.js');
    w.eval(read('tab-descriptions.js'));
    const tabs = [{ id: 1, path: 'C:/proj/超长的中文目录名称/非常非常长的文件名称-用于截断测试.md' }, { id: 2, path: 'C:/proj/b.js' }];
    w.Viewer = {
      openTabs: tabs, activeTab: tabs[0],
      openFile: async () => { throw new Error('磁盘不可读'); },
      closeTab: async () => { throw new Error('保存被拒'); },
      focusEditor() {}, focusTab() {},
    };
    w.eval(read('tab-picker.js'));
    return { dom, w, toasts, q: (s) => w.document.querySelector(s) };
  }

  await test('全部标签：打开/关闭失败给出错误提示；长路径补齐 title；失效 panel 不锁死重开且支持 onModalCancel', async () => {
    const rejections = [];
    const onRejection = (e) => rejections.push(e);
    process.on('unhandledRejection', onRejection);
    const f = pickerFixture();
    try {
      f.w.TabPicker.open(f.w.document.body, 1);
      const box = f.q('#tab-picker');
      assert.equal(typeof box.onModalCancel, 'function');
      const row = f.q('.tp-item');
      assert.equal(row.title, f.w.Viewer.openTabs[0].path, '超长中文路径需悬浮显示完整路径');
      assert.equal(f.q('#tab-picker-path').title, f.w.Viewer.openTabs[0].path);
      f.q('.tp-close-file').click();
      await tick(); await tick();
      assert.match(f.toasts.at(-1)[0], /^关闭标签失败：保存被拒/);
      f.q('#tab-picker-input').dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick(); await tick();
      assert.match(f.toasts.at(-1)[0], /^打开标签失败：磁盘不可读/);
      assert.equal(rejections.length, 0);
      assert(!f.q('#tab-picker'));
      // 模拟 DOM 意外移除导致旧 panel 失效，再次 open 不应被锁死
      f.w.TabPicker.open(f.w.document.body, 1);
      f.q('#tab-picker').remove();
      f.w.TabPicker.open(f.w.document.body, 1);
      assert(f.q('#tab-picker'), '旧 panel 脱离文档后再次 open 应自动恢复');
      f.q('#tab-picker').onModalCancel();
      assert(!f.q('#tab-picker'));
    } finally { process.off('unhandledRejection', onRejection); f.dom.window.close(); }
  });

  await test('快速打开：IME 组合态不逐键重排；读取失败状态栏持久可见；挂接 onModalCancel', async () => {
    const dom = new JSDOM('<div id="toolbar"></div><button id="btn-open"></button><div id="modal-mask" class="hidden"></div>', { url: 'http://qo.invalid', runScripts: 'outside-only' });
    const w = dom.window;
    try {
      w.MI = { toast() {} };
      w.Modal = modalFor(w);
      w.App = { root: 'C:/proj' };
      w.DocumentPaths = require('../renderer/document-paths.js');
      w.Viewer = { recentFiles: () => [], previewEnabled: () => false, activeTab: null, cm: null };
      let failOnce = true;
      w.myIDE = {
        fs: {
          listAll: async () => {
            if (failOnce) { failOnce = false; throw new Error('目录不可访问'); }
            return { files: ['C:/proj/你好.md', 'C:/proj/nihao.md'] };
          },
        },
      };
      w.eval(read('quickopen.js'));
      await w.QuickOpen.open();
      const box = w.document.querySelector('#qo-box');
      assert.equal(typeof box.onModalCancel, 'function');
      assert.match(w.document.querySelector('#qo-status').textContent, /读取失败：目录不可访问/);
      w.document.querySelector('#qo-retry').click();
      await tick(); await tick();
      const input = w.document.querySelector('#qo-input');
      const names = () => [...w.document.querySelectorAll('.qo-name')].map((n) => n.textContent);
      input.dispatchEvent(new w.CompositionEvent('compositionstart', { bubbles: true }));
      input.value = 'nihao';
      input.dispatchEvent(new w.InputEvent('input', { bubbles: true, isComposing: true }));
      assert.deepEqual(names(), [], '拼音中间态不参与匹配');
      input.value = '你好';
      input.dispatchEvent(new w.CompositionEvent('compositionend', { bubbles: true }));
      assert.deepEqual(names(), ['你好.md']);
      box.onModalCancel();
      assert(!w.document.querySelector('#qo-box'));
    } finally { w.close(); }
  });

  await test('编辑器查找面板：IME 组合态不提交查询且 Esc 不误关，上屏后恢复正常', async () => {
    const dom = new JSDOM('<div id="host"></div>', { url: 'http://cm.invalid', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    try {
      const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
      w.Range.prototype.getClientRects = () => [];
      w.Range.prototype.getBoundingClientRect = () => rect;
      w.eval(read('vendor/cm6-bundle.min.js'));
      w.eval(read('cm-search-panel.js'));
      const { EditorView } = w.CM6.View, { EditorState } = w.CM6.State;
      const view = new EditorView({ state: EditorState.create({ doc: '你好 nihao', extensions: w.CmSearchPanel.extension() }), parent: w.document.getElementById('host') });
      w.CmSearchPanel.open(view, false);
      const input = w.document.querySelector('.cm-search-input');
      const query = () => w.CM6.Search.getSearchQuery(view.state).search;
      input.dispatchEvent(new w.CompositionEvent('compositionstart', { bubbles: true }));
      input.value = 'ni';
      input.dispatchEvent(new w.InputEvent('input', { bubbles: true, isComposing: true }));
      input.dispatchEvent(new w.KeyboardEvent('keyup', { key: 'i', bubbles: true }));
      input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(query(), '');
      assert(w.document.querySelector('.cm-search-card'), '组合态 Esc 不关闭查找面板');
      input.value = '你好';
      input.dispatchEvent(new w.CompositionEvent('compositionend', { bubbles: true }));
      assert.equal(query(), '你好');
      assert.match(w.document.querySelector('.cm-search-count').textContent, /1 条/);
      input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert(!w.document.querySelector('.cm-search-card'));
      view.destroy();
    } finally { w.close(); }
  });

  console.log('浮层审计：' + passed + ' 通过 / 0 失败');
})().catch((e) => { console.error(e); process.exitCode = 1; });
