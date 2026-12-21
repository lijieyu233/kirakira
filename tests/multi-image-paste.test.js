// tests/multi-image-paste.test.js —— 剪贴板历史「复制多张图片后粘贴只剩 1 张」回归
// 覆盖：Win32 CF_HDROP/FileNameW/CF_UNICODETEXT 写入、Markdown 编辑器批量贴图、
// AI 面板批量贴图（含 4MB 跳过汇总与点击 + 选文件不被旧 CF_HDROP 覆盖）、剪贴板面板多选复制。
// 不依赖 child_process / spawn，可直接 `node tests/multi-image-paste.test.js`。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const rootDir = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const flush = async (n = 12) => { for (let i = 0; i < n; i++) await tick(); };

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

function pasteEvent(w, dt) {
  const ev = new w.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'clipboardData', { value: dt });
  return ev;
}

// ---------- md-editor 真实 CM6 编辑器夹具 ----------
function createMdFixture() {
  const dom = new JSDOM(read('renderer/index.html'), {
    url: 'https://multi-paste.test/', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const w = dom.window, d = w.document;
  Object.defineProperty(w.navigator, 'platform', { value: 'Win32' });
  w.Range.prototype.getClientRects = () => [];
  w.Range.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
  w.MI = { toast() {} };
  w.App = { root: 'C:/project', getTool: () => 'project' };
  w.DocumentPaths = { key: (x) => x || null };
  for (const f of ['vendor/cm6-bundle.min.js', 'text-lines.js', 'md-editor.js']) w.eval(read('renderer/' + f));
  const saved = [];
  w.MdEditor.__onPasteImage = async (file) => { saved.push({ name: file.name, type: file.type }); return 'assets/' + file.name; };
  const parent = d.createElement('div');
  d.body.appendChild(parent);
  const cm = w.MdEditor.create({ parent, doc: '', live: false });
  return { dom, w, d, cm, saved };
}

// ---------- ai-panel：提取真实 onPasteImage 源码段并在沙箱执行 ----------
const aiSrc = read('renderer/ai-panel.js');
function extractAiPasteSource() {
  const start = aiSrc.indexOf('  const PASTE_IMG_RE =');
  const end = aiSrc.indexOf('  // 最小高度从主题样式读取', start);
  assert(start > 0 && end > start, 'ai-panel.js 应包含 PASTE_IMG_RE…onPasteImage 源码段');
  const helpersStart = aiSrc.indexOf('  function dataUrlFromBuffer(buf, p) {');
  const helpersEnd = aiSrc.indexOf('  async function addDropped(', helpersStart);
  assert(helpersStart > 0 && helpersEnd > helpersStart, 'ai-panel.js 应包含 dataUrlFromBuffer / readFileAsDataUrl');
  const maxLine = (aiSrc.match(/  const MAX_DROP_IMAGE = [^;]+;/) || [''])[0];
  const mimeLine = (aiSrc.match(/  const DROP_MIME = [^;]+;/) || [''])[0];
  assert(maxLine && mimeLine, '应能提取到 MAX_DROP_IMAGE / DROP_MIME');
  return [maxLine, mimeLine, aiSrc.slice(helpersStart, helpersEnd), aiSrc.slice(start, end)].join('\n');
}

function createAiHarness({ clipFiles = [], readBuffer = async () => null, engine = 'standard' } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://multi-paste-ai.test/', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const w = dom.window;
  const state = { pendingImages: [], toasts: [], renders: 0, saved: 0, inputKey: 'view-1' };
  w.MI = { toast(message, type) { state.toasts.push({ message, type }); } };
  w.myIDE = { clip: { getFiles: async () => clipFiles }, fs: { readBuffer } };
  const factory = new w.Function('env', [
    'const { pendingImages, renderImages, getConfig, inputViewKey, saveAntigravityComposer, pasteChatMessage } = env;',
    extractAiPasteSource(),
    'return { onPasteImage, collectPastedImages };',
  ].join('\n'));
  const api = factory({
    pendingImages: state.pendingImages,
    renderImages: () => { state.renders++; },
    getConfig: () => ({ engine }),
    inputViewKey: () => state.inputKey,
    saveAntigravityComposer: () => { state.saved++; },
    pasteChatMessage: () => false,
  });
  return { dom, w, state, api };
}

// ---------- clipboard-panel 夹具 ----------
function createClipboardFixture() {
  const dom = new JSDOM(read('renderer/index.html'), {
    url: 'https://multi-paste-clip.test/', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const w = dom.window, d = w.document;
  const calls = { exportAsFiles: [], copyImageFiles: [], copyImage: [], copyText: [] };
  const now = Date.now();
  const entries = [
    { id: 'img-1', kind: 'image', hash: 'h1', text: '', preview: '图1', bytes: 100, copiedAt: now, pinned: false, note: '' },
    { id: 'img-2', kind: 'image', hash: 'h2', text: '', preview: '图2', bytes: 100, copiedAt: now - 1000, pinned: false, note: '' },
    { id: 'img-3', kind: 'image', hash: 'h3', text: '', preview: '图3', bytes: 100, copiedAt: now - 2000, pinned: false, note: '' },
  ];
  w.MI = { toast() {} };
  w.myIDE = {
    clipboardHistory: {
      list: async () => ({ ok: true, data: { entries: entries.slice(), settings: { watch: true }, stats: { total: 3, texts: 0, images: 3 } } }),
      readImage: async () => ({ ok: true, data: { base64: '' } }),
      exportAsFiles: async (ids) => { calls.exportAsFiles.push(ids.slice()); return { ok: true, data: { files: ids.map((id) => 'C:/exported/' + id + '.png') } }; },
      copyImage: async (id) => { calls.copyImage.push(id); return { ok: true, data: { width: 1, height: 1 } }; },
      onEvent: () => () => {},
    },
    clip: {
      copyImageFiles: async (files) => { calls.copyImageFiles.push(files.slice()); return true; },
      copy: async (t) => { calls.copyText.push(t); return true; },
    },
  };
  w.eval(read('renderer/clipboard-panel.js'));
  return { dom, w, d, calls };
}

(async () => {
  try {
    // ===== 1. Win32 原生剪贴板写入 =====
    if (process.platform === 'win32') {
      await test('ClipboardWin.writeFileDropList：多文件不写 FileNameW、includeText:false 不写 CF_UNICODETEXT、单文件仍写 FileNameW、DropEffect 语义不变', async () => {
        const ClipboardWin = require('../src/main/files/clipboard-win');
        const koffi = require('koffi');
        const user32 = koffi.load('user32.dll');
        const isFormatAvailable = user32.func('__stdcall', 'IsClipboardFormatAvailable', 'int', ['uint32']);
        const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-multi-paste-'));
        try {
          const files = ['a.png', 'b.jpg', 'c.webp'].map((n) => path.join(temp, n));
          for (const f of files) fs.writeFileSync(f, 'x');

          // 多文件 + includeText:false（剪贴板历史批量复制图片）
          assert.equal(ClipboardWin.writeFileDropList(files, { move: false, mark: 'm1', includeText: false }), true);
          assert.deepEqual(ClipboardWin.readFileDropList(), files, '多文件 CF_HDROP 返回全部路径');
          assert.equal(ClipboardWin.readRegisteredBuffer('FileNameW'), null, '多文件不写单路径 FileNameW');
          assert.equal(isFormatAvailable(13), 0, 'includeText:false 时不写 CF_UNICODETEXT');
          const eff = ClipboardWin.readRegisteredBuffer('Preferred DropEffect');
          assert(eff && eff.length >= 4 && eff.readUInt32LE(0) === 1, '复制模式仍写 DROPEFFECT_COPY=1');

          // 多文件 + 默认 includeText:true（兼容文件树复制）
          assert.equal(ClipboardWin.writeFileDropList(files, { move: true, mark: 'm2' }), true);
          assert.notEqual(isFormatAvailable(13), 0, '默认 includeText:true 仍写 CF_UNICODETEXT');
          assert.equal(ClipboardWin.readRegisteredBuffer('FileNameW'), null, '多文件仍不写 FileNameW');
          const eff2 = ClipboardWin.readRegisteredBuffer('Preferred DropEffect');
          assert(eff2 && eff2.readUInt32LE(0) === 2, '剪切模式仍写 DROPEFFECT_MOVE=2');

          // 单文件：FileNameW 仍正常写入
          assert.equal(ClipboardWin.writeFileDropList([files[0]], { move: false, mark: 'm3' }), true);
          const fnw = ClipboardWin.readRegisteredBuffer('FileNameW');
          assert(fnw, '单文件写 FileNameW');
          assert.equal(fnw.toString('utf16le').replace(/\0+$/, ''), path.resolve(files[0]), '单文件 FileNameW 为完整路径');
          assert.notEqual(isFormatAvailable(13), 0, '单文件默认写 CF_UNICODETEXT');
        } finally {
          try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
        }
      });
    }

    // ===== 2. md-editor 批量粘贴 =====
    await test('md-editor：DataTransferItem 在首次 await 后失效时，3 张图仍全部保存并插入 3 行 ![]()', async () => {
      const { dom, w, cm, saved } = createMdFixture();
      try {
        const files = [1, 2, 3].map((i) => new w.File([new Uint8Array([i])], 'img' + i + '.png', { type: 'image/png' }));
        let expired = false;
        const items = files.map((f) => ({ kind: 'file', type: 'image/png', getAsFile: () => (expired ? null : f) }));
        const dt = { types: ['Files'], items, files: [], getData: () => '' };
        // 同步 paste 处理返回后立即让 DataTransferItem 失效（模拟 Chromium 行为）
        queueMicrotask(() => { expired = true; });
        cm.view.contentDOM.dispatchEvent(pasteEvent(w, dt));
        await flush();
        assert.deepEqual(saved.map((s) => s.name), ['img1.png', 'img2.png', 'img3.png'], '三张图全部保存且顺序一致');
        assert.equal(cm.getValue(), '![](assets/img1.png)\n![](assets/img2.png)\n![](assets/img3.png)', '一次 dispatch 插入三行 ![]()');
      } finally { cm.destroy(); dom.window.close(); }
    });

    await test('md-editor：Chromium 仅暴露 1 张图而 clip.getFiles() 有 3 张时，按路径兜底补齐 3 张', async () => {
      const { dom, w, cm, saved } = createMdFixture();
      try {
        const clipPaths = ['C:/imgs/a.png', 'C:/imgs/b.jpg', 'C:/imgs/c.webp'];
        w.myIDE = {
          clip: { getFiles: async () => clipPaths },
          fs: { readBuffer: async (p) => ({ buffer: new Uint8Array([clipPaths.indexOf(p) + 1]).buffer }) },
        };
        const only = new w.File([new Uint8Array([9])], 'only.png', { type: 'image/png' });
        const dt = { types: ['Files'], items: [{ kind: 'file', type: 'image/png', getAsFile: () => only }], files: [only], getData: () => '' };
        cm.view.contentDOM.dispatchEvent(pasteEvent(w, dt));
        await flush();
        assert.deepEqual(saved.map((s) => s.name), ['a.png', 'b.jpg', 'c.webp'], '按原顺序读取全部剪贴板图片路径');
        assert.deepEqual(saved.map((s) => s.type), ['image/png', 'image/jpeg', 'image/webp'], '扩展名映射到正确 MIME');
        assert.equal(cm.getValue(), '![](assets/a.png)\n![](assets/b.jpg)\n![](assets/c.webp)', '三张兜底图全部插入');
      } finally { cm.destroy(); dom.window.close(); }
    });

    // ===== 3. ai-panel 批量粘贴 =====
    await test('ai-panel：DataTransferItem 延迟失效时，pendingImages 收到全部 3 张且顺序一致', async () => {
      const { dom, w, state, api } = createAiHarness();
      try {
        const files = [1, 2, 3].map((i) => new w.File([new Uint8Array([i])], 'p' + i + '.png', { type: 'image/png' }));
        let expired = false;
        const items = files.map((f) => ({ kind: 'file', type: 'image/png', getAsFile: () => (expired ? null : f) }));
        const dt = { types: ['Files'], items, files: [], getData: () => '' };
        queueMicrotask(() => { expired = true; });
        api.onPasteImage(pasteEvent(w, dt));
        await flush();
        assert.equal(state.pendingImages.length, 3, '三张图全部进入 pendingImages');
        assert.deepEqual(state.pendingImages.map((u) => u.split(',')[1]), ['AQ==', 'Ag==', 'Aw=='], '图片顺序与原始顺序一致');
        assert(state.renders >= 1, '应调用 renderImages 刷新缩略图');
        assert.equal(state.toasts.length, 0, '正常图片不应弹错误提示');
      } finally { dom.window.close(); }
    });

    await test('ai-panel：仅暴露 1 张图而 clip.getFiles() 有 3 张时，按路径 readBuffer 兜底补齐 3 张', async () => {
      const clipPaths = ['C:/imgs/a.png', 'C:/imgs/b.jpg', 'C:/imgs/c.webp'];
      const { dom, w, state, api } = createAiHarness({
        clipFiles: clipPaths,
        readBuffer: async (p) => ({ buffer: new Uint8Array([clipPaths.indexOf(p) + 1]).buffer }),
      });
      try {
        const only = new w.File([new Uint8Array([9])], 'only.png', { type: 'image/png' });
        const dt = { types: ['Files'], items: [{ kind: 'file', type: 'image/png', getAsFile: () => only }], files: [only], getData: () => '' };
        api.onPasteImage(pasteEvent(w, dt));
        await flush();
        assert.equal(state.pendingImages.length, 3, '按路径补齐到 3 张');
        assert.deepEqual(state.pendingImages.map((u) => u.split(',')[1]), ['AQ==', 'Ag==', 'Aw=='], '顺序与原顺序一致');
        assert.equal(state.pendingImages[0].slice(0, 22), 'data:image/png;base64,');
        assert.equal(state.pendingImages[1].slice(0, 23), 'data:image/jpeg;base64,');
        assert.equal(state.pendingImages[2].slice(0, 23), 'data:image/webp;base64,');
      } finally { dom.window.close(); }
    });

    await test('ai-panel：1 张超过 4MB 时其余 2 张仍正常附加，并汇总弹出一次跳过提示', async () => {
      const { dom, w, state, api } = createAiHarness();
      try {
        const small1 = new w.File([new Uint8Array([1])], 'small1.png', { type: 'image/png' });
        const big = { name: 'big.png', type: 'image/png', size: 5 * 1024 * 1024 };
        const small2 = new w.File([new Uint8Array([3])], 'small2.png', { type: 'image/png' });
        const items = [small1, big, small2].map((f) => ({ kind: 'file', type: 'image/png', getAsFile: () => f }));
        const dt = { types: ['Files'], items, files: [], getData: () => '' };
        api.onPasteImage(pasteEvent(w, dt));
        await flush();
        assert.equal(state.pendingImages.length, 2, '其余 2 张正常附加');
        assert.deepEqual(state.pendingImages.map((u) => u.split(',')[1]), ['AQ==', 'Aw=='], '顺序保持');
        assert.equal(state.toasts.length, 1, '只弹一次汇总提示');
        assert.equal(state.toasts[0].message, '有 1 张图片超过 4MB，已跳过（大图又贵又慢）');
      } finally { dom.window.close(); }
    });

    await test('ai-panel：点击 + 选文件的伪造事件（非 Event）不受旧 CF_HDROP 干扰', async () => {
      const { dom, w, state, api } = createAiHarness({
        clipFiles: ['C:/stale/a.png', 'C:/stale/b.png', 'C:/stale/c.png'],
        readBuffer: async () => ({ buffer: new Uint8Array([7]).buffer }),
      });
      try {
        const picked = new w.File([new Uint8Array([5])], 'picked.png', { type: 'image/png' });
        const fake = { clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => picked }] }, preventDefault() {} };
        api.onPasteImage(fake);
        await flush();
        assert.equal(state.pendingImages.length, 1, '非真实 paste 不读取旧 CF_HDROP，只附加手动选的 1 张');
        assert.equal(state.pendingImages[0].split(',')[1], 'BQ==', '附加的是 picked.png 的内容');
      } finally { dom.window.close(); }
    });

    // ===== 4. clipboard-panel 多选复制 =====
    await test('clipboard-panel：多选状态下 act("copy") 调用批量 copyImageFiles（全量路径）而非单图 copyImage', async () => {
      const { dom, w, d, calls } = createClipboardFixture();
      try {
        w.ClipboardPanel.show();
        await flush();
        for (const id of ['img-2', 'img-3']) {
          d.querySelector('#clip-list [data-clip-id="' + id + '"]')
            .dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
        }
        const copyBtn = d.querySelector('#clip-detail [data-clip-act="copy"]');
        assert(copyBtn, '详情区应有复制按钮');
        assert.equal(copyBtn.textContent.trim(), '复制', '按钮文字保持「复制」不变');
        assert.equal(copyBtn.getAttribute('title'), '复制选中的 3 条', '多选时 title 提示复制选中的 3 条');
        copyBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
        await flush();
        assert.equal(calls.copyImage.length, 0, '多选不应走单图 copyImage');
        assert.equal(calls.copyImageFiles.length, 1, '应调用一次批量 copyImageFiles');
        assert.deepEqual(calls.copyImageFiles[0], ['C:/exported/img-1.png', 'C:/exported/img-2.png', 'C:/exported/img-3.png'], '传入全部选中路径');
      } finally { dom.window.close(); }
    });

    await test('clipboard-panel：多选状态 Ctrl+C 触发批量复制（焦点不在输入框且无文本选区）', async () => {
      const { dom, w, d, calls } = createClipboardFixture();
      try {
        w.ClipboardPanel.show();
        await flush();
        for (const id of ['img-2', 'img-3']) {
          d.querySelector('#clip-list [data-clip-id="' + id + '"]')
            .dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
        }
        const host = d.getElementById('clipboard-main');
        const ev = new w.KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true, cancelable: true });
        host.dispatchEvent(ev);
        assert.equal(ev.defaultPrevented, true, 'Ctrl+C 应被面板拦截');
        await flush();
        assert.equal(calls.copyImageFiles.length, 1, 'Ctrl+C 应触发批量 copyImageFiles');
        assert.deepEqual(calls.copyImageFiles[0], ['C:/exported/img-1.png', 'C:/exported/img-2.png', 'C:/exported/img-3.png']);
        assert.equal(calls.copyImage.length, 0, '不应退化为单图复制');
      } finally { dom.window.close(); }
    });

    console.log('\nPASS multi-image-paste 全部通过 (' + passed + ')');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  }
})();
