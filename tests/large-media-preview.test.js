const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const P = 'C:/proj';
let passed = 0;

function tick(ms = 0) {
  return new Promise((r) => setTimeout(r, ms));
}

async function createFixture() {
  const html = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8');
  const dom = new JSDOM(html, {
    url: 'https://myide.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  await new Promise((r) => setImmediate(r));

  Object.defineProperty(w.navigator, 'platform', { value: 'Win32' });
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.HTMLCanvasElement.prototype.getContext = () => ({ measureText: (s) => ({ width: s.length * 6 }) });
  w.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 0);
  w.cancelAnimationFrame = (id) => clearTimeout(id);

  // 记录媒体加载/暂停/销毁行为，并驱动 JSDOM 下 img/video/audio 事件
  const mediaOps = [];
  const brokenUrls = new Set();
  const pendingImageTimers = new WeakMap();

  w.HTMLMediaElement.prototype.pause = function () {
    mediaOps.push({ type: 'pause', tag: this.tagName.toLowerCase(), src: this.getAttribute('src') });
  };
  w.HTMLMediaElement.prototype.load = function () {
    const src = this.getAttribute('src');
    mediaOps.push({ type: 'load', tag: this.tagName.toLowerCase(), src });
    if (!src) return;
    setTimeout(() => {
      if (!this.getAttribute('src')) return;
      const ev = brokenUrls.has(src) ? 'error' : 'loadedmetadata';
      this.dispatchEvent(new w.Event(ev));
    }, 0);
  };

  const imgProtoDesc = Object.getOwnPropertyDescriptor(w.HTMLImageElement.prototype, 'src');
  Object.defineProperty(w.HTMLImageElement.prototype, 'src', {
    configurable: true,
    enumerable: true,
    get() {
      return imgProtoDesc.get.call(this);
    },
    set(val) {
      imgProtoDesc.set.call(this, val);
      const prev = pendingImageTimers.get(this);
      if (prev) clearTimeout(prev);
      if (!val) return;
      const t = setTimeout(() => {
        const cur = this.getAttribute('src');
        if (!cur) return;
        const broken = brokenUrls.has(cur);
        Object.defineProperty(this, 'complete', { configurable: true, value: true });
        Object.defineProperty(this, 'naturalWidth', { configurable: true, value: broken ? 0 : 1280 });
        Object.defineProperty(this, 'naturalHeight', { configurable: true, value: broken ? 0 : 720 });
        this.dispatchEvent(new w.Event(broken ? 'error' : 'load'));
      }, 0);
      pendingImageTimers.set(this, t);
    },
  });

  const files = new Map();
  const addTextFile = (p, content, revision = 1) => {
    files.set(p, { kind: 'text', content, revision, size: Buffer.byteLength(content), mtimeMs: 1700000000000 + revision });
  };
  const addBinaryFile = (p, { size, mtimeMs = 1700000000100, buffer = null, revision = 1 } = {}) => {
    files.set(p, { kind: 'binary', size, mtimeMs, buffer, revision });
  };

  addTextFile(P + '/notes.txt', 'hello notes\n');
  addTextFile(P + '/README.md', '# title\n');

  const apiCalls = { fileVersion: [], fileSize: [], readBuffer: [] };
  const bridge = {
    readFile: async (p) => {
      const entry = files.get(p);
      if (!entry) return { error: '文件不存在', errorCode: 'ENOENT' };
      return {
        content: entry.content,
        encoding: 'utf8',
        size: entry.size,
        version: { schema: 1, target: p, stamp: String(entry.revision), hash: String(entry.content) },
      };
    },
    fileVersion: async (p) => {
      apiCalls.fileVersion.push(p);
      const entry = files.get(p);
      if (!entry) return { absent: true, version: { schema: 1, target: p, absent: true } };
      if (entry.size > 8 * 1024 * 1024) {
        return { error: '目标超过8MB，不能在此安全覆盖', errorCode: 'TOO_LARGE' };
      }
      return {
        absent: false,
        version: {
          schema: 1,
          target: p,
          stamp: String(entry.revision),
          hash: entry.kind === 'binary' ? `bin:${entry.size}:${entry.mtimeMs}` : String(entry.content),
        },
      };
    },
    fileSize: async (p) => {
      apiCalls.fileSize.push(p);
      const entry = files.get(p);
      if (!entry) return { ok: false, error: 'ENOENT: 文件不存在', errorCode: 'ENOENT' };
      return { ok: true, size: entry.size, mtimeMs: entry.mtimeMs };
    },
    readBuffer: async (p) => {
      apiCalls.readBuffer.push(p);
      const entry = files.get(p);
      if (!entry) return { error: '文件不存在' };
      if (entry.size > 50 * 1024 * 1024) return { tooLarge: true, size: entry.size };
      if (entry.buffer) return { buffer: entry.buffer };
      return { buffer: new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0]).buffer };
    },
    onChanged() {},
    writeFile: async () => { throw new Error('不得写盘'); },
  };

  w.App = {
    root: P,
    getTool: () => null,
    ftIcon: () => '<svg></svg>',
    dirIcon: () => '',
    updateStatusbar() {},
    refreshOutline() {},
    backToEditor() {},
  };
  w.Tree = { reveal() {} };
  w.Modal = { stack: [] };
  w.Session = { save() {} };
  w.Shortcuts = { bindings: () => [], onChanged() {}, invalidateContext() {} };
  w.myIDE = { fs: bridge };

  for (const f of [
    'vendor/marked.min.js',
    'text-lines.js',
    'document-paths.js',
    'tab-descriptions.js',
    'closed-tabs.js',
    'navigation-history.js',
    'preview-location.js',
    'plugin-loader.js',
    'viewer.js',
  ]) {
    w.eval(fs.readFileSync(path.join(root, 'renderer', f), 'utf8'));
  }

  w.Viewer.setPreviewEnabled(true);
  await w.Viewer.openFile(P + '/notes.txt');

  return {
    w,
    files,
    bridge,
    apiCalls,
    mediaOps,
    brokenUrls,
    addTextFile,
    addBinaryFile,
    browse: (p) => w.Viewer.openFile(p, { intent: 'browse' }),
    close: () => w.close(),
  };
}

async function test(name, fn) {
  const f = await createFixture();
  try {
    await fn(f);
    passed++;
    console.log('ok ' + name);
  } finally {
    f.close();
  }
}

(async () => {
  await test('toLocalFileUrl 正确按段编码 # % ? 空格与中文，并应用到本地图片/视频/音频 src', async (f) => {
    const { w } = f;
    assert.equal(
      w.MI.toLocalFileUrl('C:\\Users\\测试 目录\\video #1 100% ?demo.mp4'),
      'file:///C:/Users/%E6%B5%8B%E8%AF%95%20%E7%9B%AE%E5%BD%95/video%20%231%20100%25%20%3Fdemo.mp4'
    );
    assert.equal(
      w.MI.toLocalFileUrl('D:/media/folder name/100% #a?b.png'),
      'file:///D:/media/folder%20name/100%25%20%23a%3Fb.png'
    );
    assert.equal(
      w.MI.toLocalFileUrl('/tmp/my audio #1 %20?.mp3'),
      'file:///tmp/my%20audio%20%231%20%2520%3F.mp3'
    );
    assert.equal(
      w.MI.toLocalFileUrl('\\\\fileserver\\share\\clip #1 100%.mkv'),
      'file://fileserver/share/clip%20%231%20100%25.mkv'
    );

    const imgPath = P + '/图 #1 100% ?pic.png';
    const imgNode = w.MI.renderFor({ name: '图 #1 100% ?pic.png' })({ path: imgPath, buffer: null });
    assert.equal(
      imgNode.querySelector('img').getAttribute('src'),
      'file:///C:/proj/%E5%9B%BE%20%231%20100%25%20%3Fpic.png'
    );
    assert.equal(typeof imgNode.previewDispose, 'function');

    const vidPath = P + '/视频 #2 50% ?clip.mp4';
    const vidNode = w.MI.renderFor({ name: '视频 #2 50% ?clip.mp4' })({ path: vidPath, buffer: null });
    const v = vidNode.querySelector('video');
    assert.equal(
      v.getAttribute('src'),
      'file:///C:/proj/%E8%A7%86%E9%A2%91%20%232%2050%25%20%3Fclip.mp4'
    );
    vidNode.previewDispose();
    assert.equal(v.getAttribute('src'), null);

    const audPath = P + '/音频 #3 100% ?song.mp3';
    const audNode = w.MI.renderFor({ name: '音频 #3 100% ?song.mp3' })({ path: audPath, buffer: null });
    const a = audNode.querySelector('audio');
    assert.equal(
      a.getAttribute('src'),
      'file:///C:/proj/%E9%9F%B3%E9%A2%91%20%233%20100%25%20%3Fsong.mp3'
    );
    audNode.previewDispose();
    assert.equal(a.getAttribute('src'), null);
  });

  await test('>8MB 与 >50MB 本地 .mp4/.mp3 单击零 readBuffer 流式预览，<=8MB 音频保留 diskVersion', async (f) => {
    const { w, addBinaryFile, apiCalls, browse } = f;
    const mp4Small = P + '/small.mp4';
    const mp4Medium = P + '/16.5mb #100% ?clip.mp4';
    const mp4Huge = P + '/151.8mb movie.mp4';
    const mp3Huge = P + '/80mb audio.mp3';

    addBinaryFile(mp4Small, { size: 2 * 1024 * 1024, mtimeMs: 1001 });
    addBinaryFile(mp4Medium, { size: Math.round(16.5 * 1024 * 1024), mtimeMs: 1002 });
    addBinaryFile(mp4Huge, { size: Math.round(151.8 * 1024 * 1024), mtimeMs: 1003 });
    addBinaryFile(mp3Huge, { size: 80 * 1024 * 1024, mtimeMs: 1004 });

    f.bridge.readBuffer = async (p) => {
      throw new Error('本地音视频不得调用 readBuffer: ' + p);
    };

    const r1 = await browse(mp4Small);
    assert(r1.ok);
    assert.equal(w.Viewer.activeTab.path, mp4Small);
    assert.equal(w.Viewer.activeTab.retention, 'preview');
    assert.equal(w.Viewer.activeTab.diskVersion.schema, 1);

    const r2 = await browse(mp4Medium);
    assert(r2.ok);
    assert.equal(w.Viewer.activeTab.path, mp4Medium);
    assert.equal(
      w.document.querySelector('#viewer video').getAttribute('src'),
      'file:///C:/proj/16.5mb%20%23100%25%20%3Fclip.mp4'
    );

    const r3 = await browse(mp4Huge);
    assert(r3.ok);
    assert.equal(w.Viewer.activeTab.path, mp4Huge);
    assert.equal(w.Viewer.activeTab.diskVersion.size, Math.round(151.8 * 1024 * 1024));
    assert.equal(w.Viewer.activeTab.diskVersion.mtimeMs, 1003);

    const r4 = await browse(mp3Huge);
    assert(r4.ok);
    assert.equal(w.Viewer.activeTab.path, mp3Huge);
    assert.ok(w.document.querySelector('#viewer audio'));
    assert.equal(apiCalls.readBuffer.length, 0);
  });

  await test('>8MB / >50MB 本地 .pdf 跳过 readBuffer 传 buffer:null，<=8MB 保留 PDF 头校验', async (f) => {
    const { w, addBinaryFile, apiCalls, browse } = f;
    const mounted = [];
    w.PdfReader = {
      mount({ path: pdfPath, buffer }) {
        mounted.push({ path: pdfPath, buffer });
        const el = w.document.createElement('div');
        el.className = 'pdf-reader-shell';
        el.dataset.pdfPath = pdfPath;
        el.previewDispose = () => { el.dataset.disposed = '1'; };
        return el;
      },
    };

    const bigPdf = P + '/90mb handbook.pdf';
    addBinaryFile(bigPdf, { size: 90 * 1024 * 1024, mtimeMs: 2001 });
    assert((await browse(bigPdf)).ok);
    assert.equal(apiCalls.readBuffer.length, 0);
    assert.equal(mounted.at(-1).path, bigPdf);
    assert.equal(mounted.at(-1).buffer, null);

    // <=8MB 若 readBuffer 意外返回 tooLarge 也回退 buffer: null
    const edgePdf = P + '/edge.pdf';
    addBinaryFile(edgePdf, { size: 4 * 1024 * 1024, mtimeMs: 2002 });
    const origReadBuffer = f.bridge.readBuffer;
    f.bridge.readBuffer = async () => ({ tooLarge: true, size: 60 * 1024 * 1024 });
    assert((await browse(edgePdf)).ok);
    assert.equal(mounted.at(-1).path, edgePdf);
    assert.equal(mounted.at(-1).buffer, null);

    // <=8MB 损坏 PDF 头仍校验拒绝
    const badPdf = P + '/corrupt.pdf';
    addBinaryFile(badPdf, { size: 1024, buffer: new Uint8Array([1, 2, 3, 4, 5]).buffer });
    f.bridge.readBuffer = origReadBuffer;
    const badRes = await browse(badPdf);
    assert.equal(badRes.ok, false);
    assert.equal(badRes.error, 'PDF文件头无效');
  });

  await test('>8MB 本地图片跳过 readBuffer 直接 file:/// 渲染，<=8MB 保持 readBuffer 校验', async (f) => {
    const { w, addBinaryFile, apiCalls, browse } = f;
    const bigPng = P + '/24mb 4k #hdr?.png';
    addBinaryFile(bigPng, { size: 24 * 1024 * 1024, mtimeMs: 3001 });
    assert((await browse(bigPng)).ok);
    assert.equal(apiCalls.readBuffer.length, 0);
    const img = w.document.querySelector('#viewer img');
    assert.ok(img);
    assert.equal(img.getAttribute('src'), 'file:///C:/proj/24mb%204k%20%23hdr%3F.png');

    // <=8MB 图片仍走 readBuffer，读取失败能阻断（兼容 bad.png 用例）
    const smallBadPng = P + '/bad-small.png';
    addBinaryFile(smallBadPng, { size: 2048 });
    const origReadBuffer = f.bridge.readBuffer;
    f.bridge.readBuffer = async () => ({ error: 'binary denied' });
    const denyRes = await browse(smallBadPng);
    assert.equal(denyRes.ok, false);
    assert.equal(denyRes.error, 'binary denied');
    f.bridge.readBuffer = origReadBuffer;
  });

  await test('8-50MB Office 放行 8MB fileVersion 卡点，超过 50MB 给出明确提示且原因前置', async (f) => {
    const { w, addBinaryFile, apiCalls, browse } = f;
    w.MI.registerRenderer(['docx', 'pptx'], ({ path: p, buffer }) => {
      assert.ok(buffer instanceof ArrayBuffer);
      const d = w.document.createElement('div');
      d.className = 'office-view';
      d.dataset.officePath = p;
      d.previewReady = Promise.resolve({ ok: true });
      return d;
    });

    const mediumDocx = P + '/14mb spec.docx';
    addBinaryFile(mediumDocx, {
      size: 14 * 1024 * 1024,
      mtimeMs: 4001,
      buffer: new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4]).buffer,
    });
    assert((await browse(mediumDocx)).ok);
    assert.deepEqual(apiCalls.readBuffer, [mediumDocx]);
    assert.equal(w.Viewer.activeTab.path, mediumDocx);

    const hugePptx = P + '/very/long/nested/directory/presentation-deck-final.pptx';
    addBinaryFile(hugePptx, { size: 65 * 1024 * 1024, mtimeMs: 4002 });
    const failRes = await browse(hugePptx);
    assert.equal(failRes.ok, false);
    assert.match(failRes.error, /50MB/);
    const status = w.document.querySelector('#preview-tab-status');
    assert.ok(status);
    assert.equal(status.textContent, `预览未打开：${failRes.error}（presentation-deck-final.pptx）`);
    assert.equal(status.title, `预览未打开：${hugePptx}；${failRes.error}。原标签已保留，可重试`);
  });

  await test('连续预览多个 >8MB 视频/PDF/大图复用单一 preview 标签，跳过 old 二进制 fileVersion 并释放旧视频资源', async (f) => {
    const { w, addBinaryFile, apiCalls, mediaOps, browse } = f;
    w.PdfReader = {
      mount({ path: pdfPath }) {
        const el = w.document.createElement('div');
        el.className = 'pdf-reader-shell';
        el.dataset.pdfPath = pdfPath;
        el.previewDispose = () => { el.dataset.disposed = '1'; };
        return el;
      },
    };

    const v1 = P + '/movie-1.mp4';
    const v2 = P + '/movie-2.mp4';
    const bigPdf = P + '/book.pdf';
    const bigImg = P + '/poster.png';
    addBinaryFile(v1, { size: 20 * 1024 * 1024, mtimeMs: 5001 });
    addBinaryFile(v2, { size: 151.8 * 1024 * 1024, mtimeMs: 5002 });
    addBinaryFile(bigPdf, { size: 70 * 1024 * 1024, mtimeMs: 5003 });
    addBinaryFile(bigImg, { size: 18 * 1024 * 1024, mtimeMs: 5004 });

    assert((await browse(v1)).ok);
    const tabsAfterV1 = w.Viewer.openTabs.length;
    const v1El = w.document.querySelector('#viewer video');
    assert.ok(v1El);

    apiCalls.fileVersion.length = 0;
    mediaOps.length = 0;
    assert((await browse(v2)).ok);
    assert.equal(w.Viewer.openTabs.length, tabsAfterV1);
    assert.equal(w.Viewer.openTabs.filter((t) => t.retention === 'preview').length, 1);
    assert.equal(w.Viewer.activeTab.path, v2);
    // 跳过对旧二进制 preview 标签的 fileVersion(old.path) 校验
    assert(!apiCalls.fileVersion.includes(v1));
    // 旧视频已 pause + 移除 src + load
    assert.equal(v1El.getAttribute('src'), null);
    assert(mediaOps.some((op) => op.type === 'pause' && op.tag === 'video'));

    const v2El = w.document.querySelector('#viewer video');
    assert((await browse(bigPdf)).ok);
    assert.equal(w.Viewer.openTabs.length, tabsAfterV1);
    assert.equal(w.Viewer.activeTab.path, bigPdf);
    assert.equal(v2El.getAttribute('src'), null);

    const pdfShell = w.document.querySelector('#viewer .pdf-reader-shell');
    assert((await browse(bigImg)).ok);
    assert.equal(w.Viewer.openTabs.length, tabsAfterV1);
    assert.equal(w.Viewer.activeTab.path, bigImg);
    assert.equal(pdfShell.dataset.disposed, '1');
  });

  await test('>8MB 预览期间文件 size/mtime 变动被 fileSize 捕获拒绝，并销毁未提交的媒体节点', async (f) => {
    const { w, addBinaryFile, browse } = f;
    const vChanging = P + '/growing.mp4';
    addBinaryFile(vChanging, { size: 30 * 1024 * 1024, mtimeMs: 6001 });
    let statCount = 0;
    const origFileSize = f.bridge.fileSize;
    f.bridge.fileSize = async (p) => {
      if (p === vChanging && ++statCount === 2) {
        return { ok: true, size: 31 * 1024 * 1024, mtimeMs: 6002 };
      }
      return origFileSize(p);
    };

    const res = await browse(vChanging);
    assert.equal(res.ok, false);
    assert.equal(res.error, '预览加载期间文件已变化');
    assert.equal(w.Viewer.activeTab.path, P + '/notes.txt');
    const status = w.document.querySelector('#preview-tab-status');
    assert.equal(status.textContent, '预览未打开：预览加载期间文件已变化（growing.mp4）');
    assert.ok(!w.document.querySelector('.preview-staging'));
  });

  await test('报错状态原因前置：长绝对路径不会把错误原因挤出 #preview-tab-status 可见区', async (f) => {
    const { w, addBinaryFile, brokenUrls, browse } = f;
    const longPath = P + '/a/very/deep/nested/folder/structure/that/exceeds/twenty/two/em/clip #1.mp4';
    addBinaryFile(longPath, { size: 25 * 1024 * 1024, mtimeMs: 7001 });
    brokenUrls.add(w.MI.toLocalFileUrl(longPath));

    const res = await browse(longPath);
    assert.equal(res.ok, false);
    assert.equal(res.error, '图片或媒体无法解码');
    const status = w.document.querySelector('#preview-tab-status');
    assert.equal(status.textContent, '预览未打开：图片或媒体无法解码（clip #1.mp4）');
    assert.equal(status.title, `预览未打开：${longPath}；图片或媒体无法解码。原标签已保留，可重试`);
    assert(status.textContent.startsWith('预览未打开：图片或媒体无法解码'));
  });

  await test('remote:// 媒体文件仍正常走 readBuffer', async (f) => {
    const { w, apiCalls, browse } = f;
    const remoteMp4 = 'remote://srv1/media/clip.mp4';
    f.files.set(remoteMp4, { kind: 'binary', size: 1024 * 1024, mtimeMs: 8001, revision: 1 });
    w.MI.registerRenderer(['mp4'], ({ path: p, buffer }) => {
      assert.ok(p.startsWith('remote://'));
      assert.ok(buffer instanceof ArrayBuffer);
      const d = w.document.createElement('div');
      d.previewReady = Promise.resolve({ ok: true });
      return d;
    });
    const res = await browse(remoteMp4);
    assert(res.ok);
    assert.deepEqual(apiCalls.readBuffer, [remoteMp4]);
  });

  await test('删除当前预览中的 .mp4：perform 前已释放 <video> 句柄，成功后关闭标签且不调 readFile', async (f) => {
    const { w, files, bridge, mediaOps, addBinaryFile, browse } = f;
    const clip = P + '/clip.mp4';
    addBinaryFile(clip, { size: 20 * 1024 * 1024, mtimeMs: 9001 });
    assert((await browse(clip)).ok);
    const vEl = w.document.querySelector('#viewer video');
    assert.ok(vEl);

    let readClip = false;
    const originalReadFile = bridge.readFile;
    bridge.readFile = async function (...args) {
      if (args[0] === clip) readClip = true;
      return originalReadFile.apply(this, args);
    };

    mediaOps.length = 0;
    await w.Viewer.withCopyChange([], [clip], async () => {
      assert.equal(vEl.getAttribute('src'), null);
      assert.equal(w.document.querySelector('#viewer video'), null);
      assert(mediaOps.some(op => op.type === 'pause' && op.tag === 'video'));
      assert(mediaOps.some(op => op.type === 'load' && op.tag === 'video' && op.src === null));
      files.delete(clip);
      return { ok: true, changedPaths: [clip] };
    }, '删除');

    assert(!w.Viewer.openTabs.some(t => t.path === clip));
    assert.equal(readClip, false);
  });

  await test('删除包含当前预览 .mp4 的父目录：perform 前释放 <video> 句柄并关闭标签', async (f) => {
    const { w, files, addBinaryFile, browse } = f;
    const dir = P + '/media-dir';
    const clip = dir + '/video.mp4';
    addBinaryFile(clip, { size: 18 * 1024 * 1024, mtimeMs: 9002 });
    assert((await browse(clip)).ok);
    const vEl = w.document.querySelector('#viewer video');
    assert.ok(vEl);

    await w.Viewer.withCopyChange([], [dir], async () => {
      assert.equal(vEl.getAttribute('src'), null);
      assert.equal(w.document.querySelector('#viewer video'), null);
      files.delete(clip);
      return { ok: true, changedPaths: [dir] };
    }, '删除');

    assert(!w.Viewer.openTabs.some(t => t.path === clip));
  });

  await test('删除失败时自动恢复预览画面，不留空白页', async (f) => {
    const { w, addBinaryFile, browse } = f;
    const clip = P + '/keep.mp4';
    addBinaryFile(clip, { size: 22 * 1024 * 1024, mtimeMs: 9003 });
    assert((await browse(clip)).ok);
    const vEl = w.document.querySelector('#viewer video');
    assert.ok(vEl);

    await w.Viewer.withCopyChange([], [clip], async () => {
      assert.equal(vEl.getAttribute('src'), null);
      return { ok: false, error: 'EBUSY', errorCode: 'EBUSY', changedPaths: [] };
    }, '删除');

    assert(w.Viewer.openTabs.some(t => t.path === clip));
    assert.equal(w.document.querySelector('#viewer video')?.getAttribute('src'), w.MI.toLocalFileUrl(clip));
  });

  await test('预览仍在 .preview-staging 加载途中即按删除：立即取消、清除 staging <video> src 且不重开标签', async (f) => {
    const { w, files, mediaOps, addBinaryFile, browse } = f;
    const clip = P + '/pending.mp4';
    addBinaryFile(clip, { size: 25 * 1024 * 1024, mtimeMs: 9004 });

    const originalLoad = w.HTMLMediaElement.prototype.load;
    w.HTMLMediaElement.prototype.load = function () {
      const src = this.getAttribute('src');
      const tag = this.tagName.toLowerCase();
      mediaOps.push({ type: 'load', tag, src });
      if (src && src.includes('pending.mp4')) {
        const el = this;
        setTimeout(() => {
          el.dispatchEvent(new w.Event('loadedmetadata'));
        }, 80);
        return;
      }
      return originalLoad.call(this);
    };

    const browsePromise = browse(clip);
    try {
      let stagingVideo = null;
      for (let i = 0; i < 20 && !stagingVideo; i++) {
        await tick(5);
        stagingVideo = w.document.querySelector('.preview-staging video');
      }
      assert.ok(stagingVideo);

      await w.Viewer.withCopyChange([], [clip], async () => {
        assert.equal(stagingVideo.getAttribute('src'), null);
        assert.equal(w.document.querySelector('.preview-staging'), null);
        files.delete(clip);
        return { ok: true, changedPaths: [clip] };
      }, '删除');

      await browsePromise;
    } finally {
      w.HTMLMediaElement.prototype.load = originalLoad;
    }

    assert(!w.Viewer.openTabs.some(t => t.path === clip));
  });

  await test('重命名/移动正在预览的 .mp4 与 pauseMediaForPaths', async (f) => {
    const { w, files, mediaOps, addBinaryFile, browse } = f;
    const clip = P + '/old.mp4';
    const renamedClip = P + '/new.mp4';
    addBinaryFile(clip, { size: 19 * 1024 * 1024, mtimeMs: 9005 });
    assert((await browse(clip)).ok);
    let vEl = w.document.querySelector('#viewer video');
    assert.ok(vEl);

    mediaOps.length = 0;
    w.Viewer.pauseMediaForPaths([clip]);
    assert(mediaOps.some(op => op.type === 'pause' && op.tag === 'video'));
    assert.equal(vEl.getAttribute('src'), w.MI.toLocalFileUrl(clip));

    await w.Viewer.withPathChange(clip, renamedClip, async () => {
      assert.equal(vEl.getAttribute('src'), null);
      return { ok: false, error: 'EACCES' };
    });
    assert.equal(w.Viewer.activeTab.path, clip);
    assert(w.Viewer.openTabs.some(t => t.path === clip));
    assert.equal(w.document.querySelector('#viewer video')?.getAttribute('src'), w.MI.toLocalFileUrl(clip));

    vEl = w.document.querySelector('#viewer video');
    assert.ok(vEl);
    await w.Viewer.withPathChange(clip, renamedClip, async () => {
      assert.equal(vEl.getAttribute('src'), null);
      const entry = files.get(clip);
      files.delete(clip);
      files.set(renamedClip, entry);
      return { ok: true, path: renamedClip, newPath: renamedClip, target: renamedClip, documents: [] };
    });
    assert.equal(w.Viewer.activeTab.path, renamedClip);
    assert.equal(w.document.querySelector('#viewer video')?.getAttribute('src'), w.MI.toLocalFileUrl(renamedClip));
  });

  await test('媒体元数据统一到顶部触发器 + 浮层/右侧停靠检查器，切文件自动刷新且删除同步清理', async (f) => {
    const { w, bridge, addBinaryFile, browse } = f;
    const origMediaMeta = bridge.mediaMeta;
    const metaMap = new Map();
    bridge.mediaMeta = async (p) => {
      const hit = metaMap.get(p);
      return hit ? { ok: true, ...hit } : { ok: false, error: 'ENOENT' };
    };
    w.localStorage.removeItem('myide-media-inspector-pinned');
    try {
      const vPath = P + '/meta-demo.mp4';
      const aPath = P + '/meta-demo.wav';
      const iPath = P + '/meta-demo.png';
      metaMap.set(vPath, {
        format: 'MP4', width: 1920, height: 1080, fps: 30, durationSec: 20.5,
        videoCodec: 'H.264', audioCodec: 'AAC', sampleRate: 48000, channels: 2,
        bitrateKbps: 15518924 * 8 / 20.5 / 1000, size: 15518924, mtimeMs: 1700000000000,
      });
      metaMap.set(aPath, {
        format: 'WAV', audioCodec: 'PCM', sampleRate: 48000, channels: 2, bitDepth: 16,
        bitrateKbps: 1536, size: 3355443, durationSec: 17.5, mtimeMs: 1700000000000,
      });
      metaMap.set(iPath, {
        format: 'PNG', width: 1280, height: 720, bitDepth: 8, colorType: 'RGBA', size: 24576, mtimeMs: 1700000000000,
      });
      addBinaryFile(vPath, { size: 15518924, mtimeMs: 1700000000000 });
      addBinaryFile(aPath, { size: 3355443, mtimeMs: 1700000000000 });
      addBinaryFile(iPath, { size: 24576, mtimeMs: 1700000000000 });

      const doc = w.document;
      const trigger = () => doc.querySelector('.file-actions .media-meta-trigger');
      const popover = () => doc.querySelector('.media-inspector-popover');
      const dock = () => doc.querySelector('.media-inspector-dock');
      const popoverOpen = () => {
        const p = popover();
        return !!p && p.isConnected && !p.hidden && p.style.display !== 'none' && p.getAttribute('aria-hidden') !== 'true';
      };
      const assertNoCanvasBar = () => assert.equal(doc.querySelector('#viewer .media-meta-bar'), null, '画布内不应再出现旧 .media-meta-bar');
      const triggerHas = (needles, label) => {
        const el = trigger();
        assert.ok(el, `${label}预览顶部缺少 .media-meta-trigger`);
        assert.equal(el.tagName, 'BUTTON', '顶部触发器应为 <button>');
        assert.ok(el.querySelector('.media-meta-fmt'), '顶部触发器应带紧凑格式徽章 .media-meta-fmt');
        const text = el.textContent || '';
        for (const n of needles) assert.ok(text.includes(n), `${label}顶部触发器缺少 "${n}"，实际：${text}`);
      };
      const click = (el, label) => {
        assert.ok(el, `找不到可点击的${label}`);
        el.click();
      };
      const assertFootActions = (root, label) => {
        const foot = root.querySelector('.media-insp-foot');
        assert.ok(foot, `${label}缺少底部操作栏 .media-insp-foot`);
        const copy = foot.querySelector('[data-act="copy"]');
        assert.ok(copy, `${label}底部应提供复制按钮`);
        assert.ok(copy.classList.contains('media-insp-act'), `${label}复制按钮应含类名 media-insp-act`);
        const reveal = foot.querySelector('[data-act="reveal"]');
        if (reveal) assert.ok(reveal.classList.contains('media-insp-act'), `${label}定位按钮应含类名 media-insp-act`);
      };

      // 视频：顶部触发器精简核心项，点击弹出属性浮层
      assert((await browse(vPath)).ok);
      await tick(30);
      assert.ok(doc.querySelector('#viewer .media-view video'), '视频选择器保留');
      assert.ok(doc.querySelector('#viewer .media-stage video'), 'video 位于 .media-stage');
      assertNoCanvasBar();
      triggerHas(['MP4', '1920×1080', '14.8 MB'], '视频');
      const metaDots = [...doc.querySelectorAll('.media-meta-dot')];
      assert.ok(metaDots.length > 0, '顶部触发器应存在 .media-meta-dot 分隔点');
      for (const dot of metaDots) assert.equal(dot.textContent, '', '.media-meta-dot 应为空节点，纯 CSS 圆点');
      const firstItemBeforeOpen = doc.querySelector('.media-meta-item');
      assert.ok(firstItemBeforeOpen, '顶部触发器应存在 .media-meta-item');

      click(trigger(), '顶部媒体触发器');
      await tick(0);
      const videoPop = popover();
      assert.ok(videoPop, '点击 .media-meta-trigger 应弹出 .media-inspector-popover');
      assert.equal(doc.querySelector('.media-meta-item'), firstItemBeforeOpen, '打开浮层前后第一个 .media-meta-item 应为同一 DOM 节点');
      const popTitle = videoPop.querySelector('.media-insp-title');
      assert.ok(popTitle, '浮层应存在 .media-insp-title');
      assert.equal(popTitle.querySelector('svg'), null, '浮层 .media-insp-title 内不应包含 svg');
      assertFootActions(videoPop, '浮层');
      const videoPopText = videoPop.textContent || '';
      for (const n of ['1920×1080', '16:9', '30 fps', 'H.264', 'AAC', '48 kHz', '立体声', '14.8 MB']) {
        assert.ok(videoPopText.includes(n), `视频浮层缺少 "${n}"，实际：${videoPopText}`);
      }
      assert.ok(videoPop.querySelector('[data-act="copy"]'), '视频浮层应提供复制按钮');
      assert.ok(videoPop.querySelector('[data-act="pin"]'), '视频浮层应提供固定按钮');

      // 固定 → 浮层收起，预览根容器末尾出现右侧停靠栏
      click(videoPop.querySelector('[data-act="pin"]'), '固定按钮');
      await tick(0);
      assert.equal(popoverOpen(), false, '固定后浮层应收起');
      assert.ok(dock(), '固定后应出现 .media-inspector-dock');
      assertFootActions(dock(), '停靠栏');
      const videoDockRoot = dock().closest('.media-view, .img-view');
      assert.ok(videoDockRoot, '停靠栏应位于预览根容器内');
      assert.equal(videoDockRoot.lastElementChild, dock(), '停靠栏应渲染在预览根容器末尾');

      // 切到音频：停靠栏保持打开并自动刷新为音频属性
      assert((await browse(aPath)).ok);
      await tick(30);
      assert.ok(doc.querySelector('#viewer .media-view.audio audio'), '音频选择器保留');
      assertNoCanvasBar();
      triggerHas(['WAV', '48 kHz', '3.2 MB'], '音频');
      assert.ok(dock(), '切到音频后右侧停靠栏应保持打开');
      let dockText = dock().textContent || '';
      for (const n of ['PCM', '16-bit', '1.5 Mbps']) {
        assert.ok(dockText.includes(n), `音频停靠栏缺少 "${n}"，实际：${dockText}`);
      }
      assert.ok(!dockText.includes('H.264'), '停靠栏应刷新为音频内容，不应残留视频编码');

      // 切到图片：停靠栏保持打开并自动刷新为图片属性
      assert((await browse(iPath)).ok);
      await tick(30);
      assert.ok(doc.querySelector('#viewer img'), '图片选择器保留');
      assertNoCanvasBar();
      triggerHas(['PNG', '1280×720', '24.0 KB'], '图片');
      assert.ok(dock(), '切到图片后右侧停靠栏应保持打开');
      assert.ok(dock().closest('.img-view'), '图片停靠栏应挂在 .img-view 预览根容器内');
      dockText = dock().textContent || '';
      for (const n of ['RGBA', '8-bit']) {
        assert.ok(dockText.includes(n), `图片停靠栏缺少 "${n}"，实际：${dockText}`);
      }
      assert.ok(!dockText.includes('PCM'), '停靠栏应刷新为图片内容，不应残留音频编码');

      // 再点固定按钮取消固定 → 停靠栏移除
      const unpinBtn = dock().querySelector('[data-act="pin"]') || popover()?.querySelector('[data-act="pin"]');
      click(unpinBtn, '取消固定按钮');
      await tick(0);
      assert.equal(dock(), null, '取消固定后应移除 .media-inspector-dock');

      // 删除当前预览文件：withCopyChange 清理时浮层、停靠栏与顶部触发器同步关闭无残留
      assert((await browse(vPath)).ok);
      await tick(30);
      assertNoCanvasBar();
      click(trigger(), '顶部媒体触发器');
      await tick(0);
      assert.ok(popoverOpen(), '删除前浮层应已打开');
      await w.Viewer.withCopyChange([], [vPath], async () => {
        assert.equal(popoverOpen(), false, '删除清理时应收起浮层');
        assert.equal(trigger(), null, '删除清理时应移除顶部媒体触发器');
        assert.equal(dock(), null, '删除清理时应移除停靠栏');
        return { ok: true, changedPaths: [vPath] };
      }, '删除');
      assert.equal(popoverOpen(), false, '删除后不应残留浮层');
      assert.equal(trigger(), null, '删除后不应残留顶部媒体触发器');
      assert.equal(dock(), null, '删除后不应残留停靠栏');
    } finally {
      w.localStorage.removeItem('myide-media-inspector-pinned');
      bridge.mediaMeta = origMediaMeta;
    }
  });

  console.log(`大体积媒体与路径预览：${passed} 通过 / 0 失败`);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
