// tests/ai-drop-reference.test.js —— 拖动文件/文件夹到 AI 对话框引用（纯 Node/jsdom，含静态契约）
// 运行：node tests/ai-drop-reference.test.js
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const R = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const aiSource = R('renderer/ai-panel.js');
const html = R('renderer/index.html');
const treeSource = R('renderer/tree.js');
const readingSource = R('renderer/reading-space.js');
const studySource = R('renderer/study.js');
const cssSource = R('renderer/styles.css');

const tick = () => new Promise((r) => setTimeout(r, 10));
let passed = 0, failed = 0;
function ok(name, fn) {
  try { fn(); passed++; console.log('  ok', name); }
  catch (e) { failed++; console.log('  FAIL', name, '->', e.message); }
}
async function okAsync(name, fn) {
  try { await fn(); passed++; console.log('  ok', name); }
  catch (e) { failed++; console.log('  FAIL', name, '->', e.message); }
}

const P = 'C:/proj';
const FS_STUB = {
  [P + '/drop.txt']: { content: '拖进来的内容\n' },
  [P + '/second.txt']: { content: '第二个文件\n' },
  [P + '/03-业务场景分析流程/05-校门闸机视频分析技术方案.md']: { content: '# 校门闸机\n' },
  [P + '/manual.pdf']: { content: '', binary: true },
  [P + '/pic.png']: { data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) },
  [P + '/big.png']: { data: new Uint8Array([137, 80, 78, 71]), size: 5 * 1024 * 1024 },
};

function makeFixture({ root = P, projectContext = true, engine = 'standard', imageCap = true } = {}) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://ai-drop.test' });
  const w = dom.window;
  const toasts = [];
  w.App = {
    root,
    getPageContext: () => projectContext
      ? { id: 'project', name: '项目', projectContext: true }
      : { id: 'reader', name: '阅读', projectContext: false },
    showAi: () => w.document.getElementById('ai-panel').classList.remove('hidden'),
    getProjects: () => [],
    knownProjects: () => [],
    showTool() {},
    refreshAll() {},
  };
  w.Viewer = { activeTab: null };
  w.MI = { toast(message, type) { toasts.push({ message, type }); }, log() {} };
  w.BrowserPanel = { syncOverlay() {} };
  w.Modal = { stack: [], show() {}, hide() {}, confirm: async () => true };
  w.Shortcuts = { cancelCapture() {}, onChanged: () => () => {} };
  const readFile = async (p) => {
    const k = String(p).replace(/\\/g, '/');
    const hit = FS_STUB[k];
    if (!hit) return { error: 'ENOENT', errorCode: 'ENOENT' };
    if (hit.binary) return { binary: true, error: 'binary' };
    return { content: hit.content };
  };
  const readBuffer = async (p) => {
    const k = String(p).replace(/\\/g, '/');
    const hit = FS_STUB[k];
    if (!hit || !hit.data) return { error: 'ENOENT' };
    return { buffer: hit.data.buffer.slice(hit.data.byteOffset, hit.data.byteOffset + hit.data.byteLength) };
  };
  const fileSize = async (p) => {
    const k = String(p).replace(/\\/g, '/');
    const hit = FS_STUB[k];
    if (!hit) return { ok: false, error: 'ENOENT' };
    return { ok: true, size: hit.size != null ? hit.size : (hit.content ? hit.content.length : hit.data?.byteLength || 0) };
  };
  w.myIDE = {
    fs: {
      readFile, readBuffer, fileSize,
      readDir: async () => [],
      listAll: async (p) => ({ files: String(p).replace(/\\/g, '/').includes('outside') ? ['C:/outside/a.txt', 'C:/outside/b.txt'] : [] }),
      pathOfDroppedFile: (f) => f?._path || '',
    },
    ai: {
      permissions: async () => ({ ok: true, root, config: { permWrite: 'confirm', permRun: 'confirm', allowPaths: [], denyCmds: [] }, revision: 0 }),
      updatePermissions: async () => ({ ok: true, root, config: {}, revision: 1 }),
      antigravityOptions: async () => ({ ok: true, configOptions: [], capabilities: { send: true, config: true, image: imageCap } }),
      antigravitySessions: async () => ({ ok: true, items: [], projects: [] }),
      antigravityDesktopList: async () => ({ ok: true, items: [] }),
      antigravityDesktopWatch: async () => ({ ok: true }),
      antigravityDesktopBridgeStatus: async () => ({ ok: true, installed: false }),
      antigravityLifecycle: async () => ({ ok: true, supported: false }),
      clearSession: async () => ({ ok: true }),
      grantSession: async () => ({ ok: true }),
      forgetPermission: async () => ({ ok: true }),
      authorize: async () => ({ ok: true }),
      codexOptions: async () => ({ ok: true, configOptions: [] }),
      codexSessions: async () => ({ ok: true, items: [] }),
      dshOptions: async () => ({ ok: true, configOptions: [] }),
      onPermissionsChanged() {}, onStopped() {}, onChunk() {}, onDone() {},
      onDshEvent() {}, onCodexEvent() {}, onAntigravityEvent() {}, onAntigravityDesktopEvent() {},
    },
  };
  // jsdom 没有 DataTransfer：测试统一用同构的 mock 事件
  w.eval(aiSource);
  w.AiPanel.init();
  w.App.showAi();
  if (engine !== 'standard') {
    const sel = w.document.getElementById('ai-engine');
    sel.value = engine;
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
  }
  return { dom, w, doc: w.document, toasts };
}

const mkDt = (types, getData, files = []) => ({
  types,
  getData: (k) => getData(k),
  files,
  dropEffect: '',
  setData() {},
  clearData() {},
});
const mkEvent = (w, type, dt) => {
  const e = new w.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'dataTransfer', { value: dt });
  if (type === 'dragleave') Object.defineProperty(e, 'relatedTarget', { value: null });
  return e;
};
async function flush(times = 8) {
  for (let i = 0; i < times; i++) await tick();
}

(async () => {
  // ---------- 1. 静态/行为契约 ----------
  ok('契约：tree.js 的 dragstart 设 effectAllowed=copyMove 且保留 text/myide-path(s)', () => {
    const block = treeSource.slice(treeSource.indexOf("rowEl.addEventListener('dragstart'"), treeSource.indexOf("rowEl.addEventListener('dragstart'") + 700);
    assert(/effectAllowed\s*=\s*'copyMove'/.test(block), 'tree.js 行拖拽源 effectAllowed 应为 copyMove');
    assert(/text\/myide-paths/.test(block) && /text\/myide-path/.test(block), 'tree.js 应保留多选/单选 MIME');
  });
  ok('契约：reading-space.js 伴读树全部节点可拖拽，index 仅 copy 且写 text/myide-path', () => {
    assert(/row\.draggable\s*=\s*true/.test(readingSource), '伴读树行 draggable=true');
    assert(/effectAllowed\s*=\s*'copyMove'/.test(readingSource), '非 index 节点 effectAllowed=copyMove');
    assert(/effectAllowed\s*=\s*'copy'/.test(readingSource), 'index 节点仅 copy');
    assert(/setData\?\.\('text\/myide-path', absPath\)/.test(readingSource), '应写入 text/myide-path 绝对路径');
    assert(/application\/x-myide-comp-path/.test(readingSource), '仍保留伴读树内移动的 MIME');
  });
  ok('契约：study.js 学习树 dragstart 设 copyMove 且写 text/myide-path', () => {
    const i = studySource.indexOf("application/x-myide-study-path");
    const block = studySource.slice(i - 200, i + 600);
    assert(/effectAllowed\s*=\s*'copyMove'/.test(block), 'study.js effectAllowed=copyMove');
    assert(/setData\?\.\('text\/myide-path', item\.path\)/.test(block), 'study.js 应写入 text/myide-path');
  });
  ok('样式：面板遮罩文案与输入框高亮', () => {
    assert(/#ai-panel\.drop-active::after\s*\{[^}]*content:\s*'松手 → 引用文件'/.test(cssSource), '遮罩文案应为 松手 → 引用文件');
    assert(/\.ai-input-box\.drop-active\s*\{[^}]*border-color:\s*var\(--accent\)/.test(cssSource), '输入框应有 drop-active 高亮');
  });

  // ---------- 2. 项目内文本文件：光标处插入 @相对路径 + 生成芯片 + 去重 ----------
  await okAsync('项目内多文件拖入：在光标处插入 @相对路径 并生成芯片，重复拖入不重复拼 @', async () => {
    const { w, doc, toasts } = makeFixture();
    const panel = doc.getElementById('ai-panel');
    const input = doc.getElementById('ai-input');
    input.value = '请总结 ';
    input.selectionStart = input.selectionEnd = input.value.length;

    const drop1 = mkEvent(w, 'drop', mkDt(['text/myide-path'],
      (k) => (k === 'text/myide-path' ? P + '/drop.txt' : '')));
    panel.dispatchEvent(drop1);
    await flush();

    assert.equal(input.value, '请总结 @drop.txt ', '光标前非空白应自动补一个前导空格并带尾随空格: ' + JSON.stringify(input.value));
    assert.equal(input.selectionStart, input.value.length, '光标应在插入末尾');
    const chips = [...doc.querySelectorAll('#ai-chips .ai-ctx-chip')];
    assert(chips.some((c) => c.textContent.includes('drop.txt')), '应生成 drop.txt 芯片: ' + chips.map((c) => c.textContent).join('|'));

    const drop2 = mkEvent(w, 'drop', mkDt(['text/myide-path'],
      (k) => (k === 'text/myide-path' ? P + '/drop.txt' : '')));
    panel.dispatchEvent(drop2);
    await flush();
    assert.equal((input.value.match(/@drop\.txt/g) || []).length, 1, '重复拖入同一文件不应重复插入 @ token: ' + JSON.stringify(input.value));
    assert.equal(toasts.length, 0, '重复拖入同一项目文件不应报错 Toast: ' + JSON.stringify(toasts));

    // 多文件同时拖入
    input.selectionStart = input.selectionEnd = input.value.length;
    const many = [P + '/second.txt', P + '/03-业务场景分析流程/05-校门闸机视频分析技术方案.md'];
    const drop3 = mkEvent(w, 'drop', mkDt(['text/myide-paths'], (k) => (k === 'text/myide-paths' ? JSON.stringify(many) : '')));
    panel.dispatchEvent(drop3);
    await flush();
    assert(input.value.includes('@second.txt '), '多选应插入 @second.txt: ' + input.value);
    assert(input.value.includes('@03-业务场景分析流程/05-校门闸机视频分析技术方案.md '), '项目内文件应使用相对 POSIX 路径: ' + input.value);
    assert(!input.value.includes(P + '/'), '项目内不应写成绝对路径: ' + input.value);
    assert.equal(toasts.length, 0, '不应出现错误 Toast: ' + JSON.stringify(toasts));
    w.close();
  });

  // ---------- 3. 非项目页 / 非项目引擎：仍插 @路径 且不报不可用 toast ----------
  await okAsync('非项目页（usesProjectContext=false）：拖入仍插 @路径 且不报不可用 toast', async () => {
    const { w, doc, toasts } = makeFixture({ root: '', projectContext: false });
    const panel = doc.getElementById('ai-panel');
    const input = doc.getElementById('ai-input');
    const drop = mkEvent(w, 'drop', mkDt(['text/myide-path'], (k) => (k === 'text/myide-path' ? 'C:/outside/doc.md' : '')));
    panel.dispatchEvent(drop);
    await flush();
    assert.equal(input.value, '@C:/outside/doc.md ', '非项目页应插入绝对路径 @引用: ' + JSON.stringify(input.value));
    assert.equal(toasts.length, 0, '非项目页不应弹「当前页面不附带项目文件」: ' + JSON.stringify(toasts));
    assert.equal(doc.querySelectorAll('#ai-chips .ai-ctx-chip').length, 0, '非项目页不应生成项目上下文芯片');
    w.close();
  });

  await okAsync('AGY CLI 引擎：拖入项目文件仍向 #ai-input 插入 @相对路径', async () => {
    const { w, doc, toasts } = makeFixture({ engine: 'antigravity' });
    const panel = doc.getElementById('ai-panel');
    const input = doc.getElementById('ai-input');
    const drop = mkEvent(w, 'drop', mkDt(['text/myide-path'], (k) => (k === 'text/myide-path' ? P + '/drop.txt' : '')));
    panel.dispatchEvent(drop);
    await flush();
    assert(input.value.includes('@drop.txt '), 'AGY CLI 也应插入 @相对路径: ' + JSON.stringify(input.value));
    assert.equal(toasts.length, 0, '不应报错 Toast: ' + JSON.stringify(toasts));
    w.close();
  });

  // ---------- 4. 非图片二进制（.pdf）回退 @路径 ----------
  await okAsync('非图片二进制（.pdf）回退向 #ai-input 插入 @路径，不报错', async () => {
    const { w, doc, toasts } = makeFixture();
    const panel = doc.getElementById('ai-panel');
    const input = doc.getElementById('ai-input');
    const drop = mkEvent(w, 'drop', mkDt(['text/myide-path'], (k) => (k === 'text/myide-path' ? P + '/manual.pdf' : '')));
    panel.dispatchEvent(drop);
    await flush();
    assert(input.value.includes('@manual.pdf '), 'PDF 应插入 @路径: ' + JSON.stringify(input.value));
    assert.equal(toasts.length, 0, '二进制文件不应弹「没有可加入的内容」: ' + JSON.stringify(toasts));
    w.close();
  });

  // ---------- 5. 图片文件：≤4MB 进 pendingImages，超 4MB 回退 @路径 ----------
  await okAsync('图片 ≤4MB：优先进入 pendingImages 附件；超 4MB 回退 @路径', async () => {
    const { w, doc, toasts } = makeFixture();
    const panel = doc.getElementById('ai-panel');
    const input = doc.getElementById('ai-input');
    const imagesBox = doc.getElementById('ai-images');
    const smallBytes = new Uint8Array(FS_STUB[P + '/pic.png'].data);
    const small = w.File ? new w.File([smallBytes], 'pic.png', { type: 'image/png' }) : { name: 'pic.png', size: smallBytes.length };
    Object.defineProperty(small, 'size', { value: 1024 * 1024, configurable: true });
    small._path = P + '/pic.png';
    const dropImg = mkEvent(w, 'drop', mkDt(['Files'], () => '', [small]));
    panel.dispatchEvent(dropImg);
    await flush(12);
    const thumbs = imagesBox.querySelectorAll('.ai-img-thumb');
    assert(thumbs.length === 1, '≤4MB 图片应加入 pendingImages 展示附件: ' + thumbs.length);
    assert(!input.value.includes('@pic.png'), '成功入图片附件时不应再插 @引用: ' + JSON.stringify(input.value));

    const big = { name: 'big.png', size: 5 * 1024 * 1024, _path: P + '/big.png' };
    const dropBig = mkEvent(w, 'drop', mkDt(['Files'], () => '', [big]));
    panel.dispatchEvent(dropBig);
    await flush(12);
    assert(imagesBox.querySelectorAll('.ai-img-thumb').length === 1, '超 4MB 图片不应加入附件');
    assert(input.value.includes('@big.png '), '超 4MB 图片应回退插入 @路径: ' + JSON.stringify(input.value));
    assert.equal(toasts.length, 0, '图片回退不应报错 Toast: ' + JSON.stringify(toasts));
    w.close();
  });

  // ---------- 6. dragover / dragleave / drop / dragend 高亮状态 ----------
  await okAsync('dragover/dragleave/drop/dragend 正确增删 panel 与 .ai-input-box 的 drop-active', async () => {
    const { w, doc } = makeFixture();
    const panel = doc.getElementById('ai-panel');
    const inputBox = panel.querySelector('.ai-input-box');
    assert(inputBox, '应存在 .ai-input-box');
    const dt = mkDt(['text/myide-path'], () => '');

    panel.dispatchEvent(mkEvent(w, 'dragover', dt));
    assert(panel.classList.contains('drop-active'), 'dragover 后 panel 高亮');
    assert(inputBox.classList.contains('drop-active'), 'dragover 后 .ai-input-box 高亮');
    assert.equal(dt.dropEffect, 'copy', 'dragover 应设 dropEffect=copy');

    panel.dispatchEvent(mkEvent(w, 'dragleave', dt));
    assert(!panel.classList.contains('drop-active'), 'dragleave 后 panel 取消高亮');
    assert(!inputBox.classList.contains('drop-active'), 'dragleave 后 .ai-input-box 取消高亮');

    panel.dispatchEvent(mkEvent(w, 'dragover', dt));
    panel.dispatchEvent(mkEvent(w, 'drop', mkDt(['text/myide-path'], (k) => (k === 'text/myide-path' ? P + '/drop.txt' : ''))));
    await flush();
    assert(!panel.classList.contains('drop-active'), 'drop 后 panel 取消高亮');
    assert(!inputBox.classList.contains('drop-active'), 'drop 后 .ai-input-box 取消高亮');

    // 拖动中途松手（无 drop）：window 的 dragend 兜底清理
    panel.dispatchEvent(mkEvent(w, 'dragover', dt));
    w.dispatchEvent(new w.Event('dragend', { bubbles: true }));
    assert(!panel.classList.contains('drop-active'), 'dragend 后 panel 取消高亮');
    assert(!inputBox.classList.contains('drop-active'), 'dragend 后 .ai-input-box 取消高亮');
    w.close();
  });

  console.log(failed ? `\n${failed} failed, ${passed} passed` : `\n${passed} passed`);
  if (failed) process.exitCode = 1;
})();
