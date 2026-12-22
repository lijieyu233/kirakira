// tests/pdf-reader.test.js —— 自研 PDF.js 四层阅读器、原生目录、高亮/图摘校验与 AI 伴读测试
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const notesBackend = require('../src/main/reader/reader-notes');

const readRenderer = (f) => fs.readFileSync(path.join(__dirname, '../renderer', f), 'utf8');
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
let passed = 0;

function createPdfFixture(mountOptions = {}) {
  const dom = new JSDOM('<!doctype html><html><body class="theme-codex"><div id="host"></div><div id="outline"></div></body></html>', {
    url: 'https://pdfreader.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;

  // JSDOM Canvas 2D mock
  w.HTMLCanvasElement.prototype.getContext = function () {
    return {
      setTransform() {},
      fillStyle: '#fff',
      fillRect() {},
      drawImage() {},
      getImageData: (_x, _y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4).fill(255) }),
    };
  };
  w.HTMLCanvasElement.prototype.toDataURL = () =>
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2m8AAAAASUVORK5CYII=';

  // IntersectionObserver mock: 立即触发可视
  w.IntersectionObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(el) {
      const idx = Number(el.dataset.page);
      if (idx <= 1) setTimeout(() => this.cb([{ isIntersecting: true, target: el }]), 0);
    }
    unobserve() {}
    disconnect() {}
  };

  const savedNotes = [];
  let notesVer = 'v1';
  const progressCalls = [];
  const outlineCalls = [];
  const aiCalls = [];

  const pageTexts = [
    [{ str: '第一章 自注意力机制', transform: [14, 0, 0, 14, 40, 720], width: 160, hasEOL: true },
     { str: 'Self-Attention 打破 RNN 串行瓶颈。', transform: [12, 0, 0, 12, 40, 690], width: 220, hasEOL: true }],
    [{ str: '第二章 缩放点积公式', transform: [14, 0, 0, 14, 40, 720], width: 160, hasEOL: true },
     { str: '除以根号 dk 防止 Softmax 梯度消失。', transform: [12, 0, 0, 12, 40, 690], width: 240, hasEOL: true }],
    [{ str: '第三章 多头注意力', transform: [14, 0, 0, 14, 40, 720], width: 140, hasEOL: true },
     { str: 'Multi-Head 并行捕捉不同语义子空间。', transform: [12, 0, 0, 12, 40, 690], width: 240, hasEOL: true }],
  ];

  w.pdfjsLib = {
    GlobalWorkerOptions: { workerSrc: '' },
    Util: {
      transform: (a, b) => [b[0], b[1], b[2], b[3], b[4], 792 - b[5]],
    },
    getDocument() {
      return {
        promise: Promise.resolve({
          numPages: 3,
          async getPage(num) {
            return {
              getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale, scale, transform: [scale, 0, 0, -scale, 0, 800 * scale] }),
              render: () => ({ promise: Promise.resolve(), cancel() {} }),
              getTextContent: async () => ({ items: pageTexts[num - 1] || [] }),
            };
          },
          async getOutline() {
            return [
              {
                title: '第一章 自注意力机制',
                dest: [0],
                items: [{ title: '1.1 缩放点积公式', dest: [1], items: [] }],
              },
              { title: '第三章 多头注意力', dest: 'dest-ch3', items: [] },
            ];
          },
          async getDestination(name) {
            return name === 'dest-ch3' ? [{ ref: 3 }] : null;
          },
          async getPageIndex(ref) {
            return ref?.ref === 3 ? 2 : 0;
          },
          destroy() {},
        }),
      };
    },
  };

  w.MI = { toast() {} };
  w.AiPanel = {
    askWithReaderContext(payload) {
      aiCalls.push(payload);
      return true;
    },
  };
  w.myIDE = {
    reader: {
      notesRead: async () => ({ ok: true, notes: JSON.parse(JSON.stringify(savedNotes)), version: notesVer }),
      notesSave: async (_root, _book, notes) => {
        const clean = notesBackend.validate(notes);
        savedNotes.splice(0, savedNotes.length, ...clean);
        notesVer = 'v' + (Number(notesVer.slice(1)) + 1);
        return { ok: true, version: notesVer };
      },
    },
  };
  w.Reader = {
    getPdfState: () => ({ bookId: 'book-pdf-1', root: 'D:\\books', index: 0, total: 3, bookmarks: [], version: 'pdf-v1' }),
    consumePendingPdfPage: () => null,
    syncPdfProgress: (p, idx, total) => progressCalls.push({ p, idx, total }),
    setPdfOutline: (p, items) => outlineCalls.push({ p, items }),
    addPdfBookmark: () => [],
    notesContext: () => ({ root: 'D:\\books', book: 'book-pdf-1', index: 0, chapterTitle: '第 1 页', version: 'pdf-v1', anchor: { block: 0, fraction: 0 } }),
    invalidateAllNotesCache() {},
  };

  w.eval(readRenderer('pdf-reader.js'));
  const shell = w.PdfReader.mount({ path: 'D:\\books\\transformer.pdf', buffer: Buffer.from('%PDF-1.7\n'), ...mountOptions });
  d.getElementById('host').appendChild(shell);
  return { w, d, shell, savedNotes, progressCalls, outlineCalls, aiCalls, close: () => { shell.previewDispose?.(); w.close(); } };
}

async function runTest(name, fn, mountOptions) {
  const f = createPdfFixture(mountOptions);
  try {
    await fn(f);
    passed++;
    console.log('PASS ' + name);
  } finally {
    f.close();
  }
}

(async () => {
  // 1. 后端 ReaderNotes 校验测试（color / rects / areaImage）
  const fakePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2m8AAAAASUVORK5CYII=';
  const validNotes = notesBackend.validate([
    {
      id: 'hl-1',
      kind: 'excerpt',
      color: 'green',
      title: '第 2 页摘录',
      body: '重要推导',
      quote: '除以根号 dk 防止 Softmax 梯度消失。',
      source: {
        index: 1,
        version: 'pdf-v1',
        chapterTitle: '第 2 页',
        anchor: { block: 0, fraction: 0.25 },
        rects: [{ x: 0.1, y: 0.25, w: 0.5, h: 0.04 }],
      },
      created: 1000,
      updated: 1000,
    },
    {
      id: 'area-1',
      kind: 'note',
      color: 'blue',
      title: '第 2 页图摘',
      body: '核心公式截图',
      quote: '',
      source: {
        index: 1,
        version: 'pdf-v1',
        chapterTitle: '第 2 页',
        anchor: { block: 0, fraction: 0.4 },
        rects: [{ x: 0.15, y: 0.4, w: 0.7, h: 0.2 }],
        areaImage: fakePng,
      },
      created: 1001,
      updated: 1001,
    },
  ]);
  assert.equal(validNotes[0].color, 'green');
  assert.equal(validNotes[0].source.rects.length, 1);
  assert.equal(validNotes[1].source.areaImage, fakePng);
  assert.throws(() => notesBackend.validate([{
    id: 'bad-1', kind: 'note', color: 'purple', title: '', body: 'x', quote: '',
    source: { index: 0, version: 'v1', chapterTitle: 'P1', anchor: { block: 0, fraction: 0 } },
    created: 1, updated: 1,
  }]), /高亮颜色无效/);
  assert.throws(() => notesBackend.validate([{
    id: 'bad-2', kind: 'note', title: '', body: 'x', quote: '',
    source: { index: 0, version: 'v1', chapterTitle: 'P1', anchor: { block: 0, fraction: 0 }, rects: [{ x: 1.5, y: 0, w: 0.2, h: 0.2 }] },
    created: 1, updated: 1,
  }]), /高亮坐标超出范围/);
  passed++;
  console.log('PASS ReaderNotes 后端支持多色高亮坐标 rects 与图摘 areaImage 且拦截非法值');

  await runTest('PDF.js 虚拟滚动、原生目录树提取、透明文字层与页面文本提取', async ({ shell, outlineCalls, progressCalls }) => {
    await tick(60);
    assert.equal(shell.__pdfApi.getTotalPages(), 3);
    assert.equal(shell.querySelectorAll('.pdf-page-slot').length, 3);
    assert(shell.querySelector('.pdf-page-slot[data-page="0"] .pdf-text-layer span'), '透明文字层渲染成功');
    assert.equal(outlineCalls.length, 1, '自动解析并上报原生 PDF 目录树');
    assert.equal(outlineCalls[0].items[0].title, '第一章 自注意力机制');
    assert.equal(outlineCalls[0].items[0].items[0].pageIndex, 1);
    assert.equal(outlineCalls[0].items[1].pageIndex, 2, '具名 destination 解析到正确页码');
    const txt = await shell.__pdfApi.getPageText(1);
    assert(txt.includes('Softmax'), '可直接提取任意页纯文本供 AI / 搜索使用');
    assert(progressCalls.some((c) => c.total === 3), '同步真实总页数到书架进度');
  });

  await runTest('双页模式、裁白边、护眼主题切换、框选模式与全文搜索定位', async ({ shell }) => {
    await tick(60);
    const spreadBtn = [...shell.querySelectorAll('.pdf-btn')].find((b) => b.textContent === '双页');
    const cropBtn = [...shell.querySelectorAll('.pdf-btn')].find((b) => b.textContent === '裁白边');
    const themeBtn = [...shell.querySelectorAll('.pdf-btn')].find((b) => b.textContent.startsWith('主题:'));
    const boxBtn = [...shell.querySelectorAll('.pdf-btn')].find((b) => b.textContent === '框选');

    spreadBtn.click();
    assert(shell.querySelector('.pdf-pages').classList.contains('is-spread'), '切换双页对照模式');
    cropBtn.click();
    assert.equal(cropBtn.getAttribute('aria-pressed'), 'true', '开启自动裁白边');
    themeBtn.click();
    assert.equal(shell.dataset.pdfTheme, 'paper', '切到纸感护眼主题');
    themeBtn.click();
    assert.equal(shell.dataset.pdfTheme, 'dark', '切到深色反色主题');
    boxBtn.click();
    assert(shell.classList.contains('is-box-mode'), '进入框选公式/图表模式');

    await shell.__pdfApi.search('Multi-Head');
    await tick(30);
    assert.equal(shell.__pdfApi.getCurrentPage(), 2, '全文搜索自动跳至匹配页');
    assert.equal(shell.querySelector('.pdf-search-count').textContent, '1/1');
  });

  await runTest('PDF 页内笔记保存、坐标高亮层渲染与 AI 伴读上下文注入', async ({ shell, savedNotes, aiCalls }) => {
    await tick(60);
    // 打开批注抽屉并保存笔记
    const noteBtn = [...shell.querySelectorAll('.pdf-btn')].find((b) => b.textContent === '批注');
    noteBtn.click();
    await tick(30);
    const ta = shell.querySelector('.pdf-note-compose textarea');
    ta.value = '这一页讲清了注意力缩放动机';
    shell.querySelector('.pdf-note-save').click();
    await tick(40);
    assert.equal(savedNotes.length, 1);
    assert.equal(savedNotes[0].body, '这一页讲清了注意力缩放动机');

    // 触发 AI 伴读：携带提取的当前页正文发给右侧 AI
    const explainBtn = [...shell.querySelectorAll('.pdf-ai-pop button')].find((b) => b.textContent.includes('精讲当前页'));
    explainBtn.click();
    await tick(30);
    assert.equal(aiCalls.length, 1);
    assert(aiCalls[0].excerpt.includes('Self-Attention'), 'AI 伴读自动附带 PDF 当前页提取正文');
  });

  {
    const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', {
      url: 'https://pdfreader.test/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    w.HTMLCanvasElement.prototype.getContext = () => ({ setTransform() {}, fillStyle: '#fff', fillRect() {}, drawImage() {} });
    w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
    const docArgs = [];
    const rangeReads = [];
    const received = [];

    class MockRangeTransport {
      constructor(length, initialData) {
        this.length = length;
        this.initialData = initialData;
      }
      onDataRange(begin, chunk) {
        received.push({ begin, len: chunk.byteLength });
      }
      abort() {}
    }

    w.pdfjsLib = {
      GlobalWorkerOptions: { workerSrc: '' },
      PDFDataRangeTransport: MockRangeTransport,
      getDocument(params) {
        docArgs.push(params);
        if (params.range) params.range.requestDataRange(0, 65536);
        return {
          promise: Promise.resolve({
            numPages: 1200,
            async getPage() {
              return {
                getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale, scale, transform: [scale, 0, 0, -scale, 0, 800 * scale] }),
                render: () => ({ promise: Promise.resolve(), cancel() {} }),
                getTextContent: async () => ({ items: [] }),
              };
            },
            async getOutline() { return []; },
            destroy() {},
          }),
          destroy() {},
        };
      },
    };
    w.myIDE = {
      fs: {
        fileSize: async () => ({ ok: true, size: 94162124 }), // 89.8 MB
        readBuffer: async () => { throw new Error('大文件不得调用整文件 readBuffer'); },
        readRange: async (_p, offset, length) => {
          rangeReads.push({ offset, length });
          return { buffer: new Uint8Array(length).buffer, size: 94162124, bytesRead: length };
        },
      },
    };
    w.eval(readRenderer('pdf-reader.js'));
    const shell = w.PdfReader.mount({ path: 'D:/books/big_90mb.pdf' });
    w.document.getElementById('host').appendChild(shell);
    await tick(60);
    assert.equal(docArgs.length, 1);
    assert(docArgs[0].range instanceof MockRangeTransport, '超过 16MB 的 PDF 自动切换 PDFDataRangeTransport 按需分片加载');
    assert.equal(docArgs[0].length, 94162124);
    assert.equal(docArgs[0].disableAutoFetch, true);
    assert.equal(docArgs[0].disableStream, true);
    assert.deepEqual(rangeReads, [{ offset: 0, length: 65536 }]);
    assert.deepEqual(received, [{ begin: 0, len: 65536 }]);
    assert.equal(shell.__pdfApi.getTotalPages(), 1200);
    shell.previewDispose();
    dom.window.close();
    passed++;
    console.log('PASS 大体积 PDF（89.8MB）自动走 fs:readRange 按需分片加载且不触发 50MB 上限');
  }

  await runTest('Plan B：顶栏默认浮出、下滚自动隐藏、上滚恢复；图钉固定切换；底边热点呼出悬浮进度条', async ({ w, shell }) => {
    const bar = shell.querySelector('.pdf-reader-bar');
    const scrollEl = shell.querySelector('.pdf-scroll');
    const pinBtn = shell.querySelector('[data-pdf-pin-bar]');
    const hotBottom = shell.querySelector('.rp-focus-hotspot-bottom');
    const scrubberBar = shell.querySelector('.pdf-scrubber-bar');
    assert(bar && scrollEl && pinBtn && hotBottom && scrubberBar, '顶栏/滚动区/图钉/底边热点/进度条均存在');

    assert(shell.classList.contains('is-bar-visible'), '挂载后顶栏默认浮出（is-bar-visible）');
    assert(!shell.classList.contains('is-bar-pinned'), '默认未固定');

    // 向下滚动：浮层自动隐藏
    scrollEl.scrollTop = 120;
    scrollEl.dispatchEvent(new w.Event('scroll'));
    await tick(10);
    assert(!shell.classList.contains('is-bar-visible'), '向下滚动后移除 is-bar-visible');
    assert.equal(pinBtn.getAttribute('aria-pressed'), 'false', '未固定时 aria-pressed=false');

    // 向上回滚：浮层恢复
    scrollEl.scrollTop = 20;
    scrollEl.dispatchEvent(new w.Event('scroll'));
    await tick(10);
    assert(shell.classList.contains('is-bar-visible'), '向上滚动后恢复 is-bar-visible');

    // 图钉固定切换
    pinBtn.click();
    assert(shell.classList.contains('is-bar-pinned'), '点击图钉后固定顶部工具栏');
    assert.equal(pinBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(pinBtn.title, '取消固定顶部工具栏');
    pinBtn.click();
    assert(!shell.classList.contains('is-bar-pinned'), '再次点击取消固定');
    assert.equal(pinBtn.title, '固定顶部工具栏');

    // 底边热点呼出悬浮进度条，离开进度条后收回
    assert(!shell.classList.contains('is-chrome-peek-bottom'), '默认不显示底边呼出态');
    hotBottom.dispatchEvent(new w.Event('pointerenter'));
    assert(shell.classList.contains('is-chrome-peek-bottom'), '悬停底边热点加 is-chrome-peek-bottom');
    scrubberBar.dispatchEvent(new w.Event('pointerleave'));
    assert(!shell.classList.contains('is-chrome-peek-bottom'), '离开进度条移除 is-chrome-peek-bottom');

    // 图钉按钮的线性 SVG 图标与无障碍标签
    assert(pinBtn.querySelector('svg.ic'), '图钉按钮含内联 SVG 图标');
    assert.equal(pinBtn.getAttribute('aria-label'), '固定工具栏');
  });

  await runTest('悬浮栏不残留：热点离开自动收回、聚焦按钮下滚收起、点击正文收起、底边热点离开收回', async ({ w, shell }) => {
    const bar = shell.querySelector('.pdf-reader-bar');
    const scrollEl = shell.querySelector('.pdf-scroll');
    const hotTop = shell.querySelector('.rp-focus-hotspot-top');
    const hotBottom = shell.querySelector('.rp-focus-hotspot-bottom');
    const zoomInBtn = bar.querySelector('[aria-label="放大"]') || [...bar.querySelectorAll('.pdf-btn')].find((b) => b.textContent.trim() === '+');
    assert(hotTop && hotBottom && zoomInBtn, '热点与缩放按钮存在');

    // 1. 擦过顶边热点未进 bar：自动清除 is-chrome-peek 与 is-bar-visible
    hotTop.dispatchEvent(new w.Event('pointerenter'));
    assert(shell.classList.contains('is-chrome-peek') && shell.classList.contains('is-bar-visible'), '进入顶边热点显现');
    hotTop.dispatchEvent(new w.Event('pointerleave'));
    await tick(620);
    assert(!shell.classList.contains('is-chrome-peek'), '离开顶边热点后清除 is-chrome-peek');
    assert(!shell.classList.contains('is-bar-visible'), '离开顶边热点后清除 is-bar-visible');

    // 2. 聚焦栏内按钮后向下滚动：立即收起并失焦
    hotTop.dispatchEvent(new w.Event('pointerenter'));
    zoomInBtn.focus();
    scrollEl.scrollTop = 160;
    scrollEl.dispatchEvent(new w.Event('scroll'));
    assert(!shell.classList.contains('is-bar-visible'), '聚焦按钮后下滚仍清除 is-bar-visible');
    assert(!shell.classList.contains('is-chrome-peek'), '聚焦按钮后下滚仍清除 is-chrome-peek');
    assert.notEqual(w.document.activeElement, zoomInBtn, '下滚时主动 blur 栏内按钮');

    // 3. 触发顶边热点后点击正文：立即收起
    hotTop.dispatchEvent(new w.Event('pointerenter'));
    assert(shell.classList.contains('is-bar-visible'), '再次进入顶边热点显现');
    scrollEl.dispatchEvent(new w.Event('pointerdown'));
    assert(!shell.classList.contains('is-bar-visible') && !shell.classList.contains('is-chrome-peek'), '点击正文立即收起浮栏');

    // 4. 擦过底边热点未进 scrubberBar：自动清除 is-chrome-peek-bottom
    hotBottom.dispatchEvent(new w.Event('pointerenter'));
    assert(shell.classList.contains('is-chrome-peek-bottom'), '进入底边热点显现');
    hotBottom.dispatchEvent(new w.Event('pointerleave'));
    await tick(580);
    assert(!shell.classList.contains('is-chrome-peek-bottom'), '离开底边热点后清除 is-chrome-peek-bottom');
  });

  await runTest('Plan C：快览态批注/双语/AI 伴读收进视图弹层且仍可用；精读态顶栏直出全部入口', async ({ w, shell }) => {
    assert(shell.classList.contains('is-quick-preview'), 'quickPreview:true 时 shell 带 is-quick-preview');
    assert.equal(shell.__pdfApi.isQuickPreview(), true, '__pdfApi.isQuickPreview 返回 true');
    const bar = shell.querySelector('.pdf-reader-bar');
    const viewPop = shell.querySelector('.pdf-view-pop');
    assert(viewPop, '视图弹层存在');
    const directButtons = [...bar.querySelectorAll('.pdf-btn, summary')].filter((b) => !viewPop.contains(b));
    const directTexts = directButtons.map((b) => b.textContent.trim());
    assert(directTexts.includes('搜索'), '快览态顶栏直出区保留搜索');
    assert(directTexts.includes('视图 ▾'), '快览态顶栏直出区保留视图 ▾');
    assert(directButtons.some((b) => b.matches('[data-pdf-pin-bar]')), '快览态顶栏直出区保留固定按钮');
    assert(!directTexts.includes('批注'), '快览态顶栏直出区不含批注');
    assert(!directTexts.includes('双语'), '快览态顶栏直出区不含双语');
    assert(!directTexts.includes('✦ AI 伴读 ▾'), '快览态顶栏直出区不含 AI 伴读');
    const popTexts = [...viewPop.querySelectorAll('.pdf-btn, summary')].map((b) => b.textContent.trim());
    assert(popTexts.includes('批注') && popTexts.includes('双语') && popTexts.includes('✦ AI 伴读 ▾'), '三项低频入口均收进 .pdf-view-pop');
    assert(viewPop.querySelector('.pdf-view-sep'), '视图弹层含分隔线 .pdf-view-sep');

    // 点击弹层里的批注仍能打开笔记抽屉
    const noteBtn = [...viewPop.querySelectorAll('.pdf-btn')].find((b) => b.textContent.trim() === '批注');
    const noteDrawer = shell.querySelector('.pdf-note-drawer');
    assert(noteDrawer.hidden, '初始笔记抽屉关闭');
    noteBtn.click();
    assert(!noteDrawer.hidden, '点击视图弹层里的批注打开笔记抽屉');
    noteBtn.click();
    assert(noteDrawer.hidden, '再次点击关闭笔记抽屉');

    // 顶栏紧凑化：上一页/下一页为单字符箭头且带 aria-label，总页数显示为 / N
    const prevBtn = bar.querySelector('[aria-label="上一页"]');
    const nextBtn = bar.querySelector('[aria-label="下一页"]');
    assert(prevBtn && prevBtn.textContent === '‹', '上一页按钮文本为 ‹');
    assert(nextBtn && nextBtn.textContent === '›', '下一页按钮文本为 ›');
    assert(prevBtn.title === '上一页 (← / PageUp)' && nextBtn.title === '下一页 (→ / PageDown)', '保留原有 title 快捷键提示');
    await tick(40);
    assert.equal(bar.querySelector('.pdf-page-total').textContent, '/ 3', '总页数显示为 / 3');

    // 精读态（默认）顶栏直出全部入口
    const full = createPdfFixture();
    try {
      assert(!full.shell.classList.contains('is-quick-preview'), '默认精读态不带 is-quick-preview');
      assert.equal(full.shell.__pdfApi.isQuickPreview(), false, '__pdfApi.isQuickPreview 返回 false');
      const fullBar = full.shell.querySelector('.pdf-reader-bar');
      const fullPop = full.shell.querySelector('.pdf-view-pop');
      const fullDirect = [...fullBar.querySelectorAll('.pdf-btn, summary')].filter((b) => !fullPop.contains(b));
      const fullTexts = fullDirect.map((b) => b.textContent.trim());
      for (const label of ['搜索', '批注', '双语', '视图 ▾', '✦ AI 伴读 ▾']) {
        assert(fullTexts.includes(label), '精读态顶栏直出区保留 ' + label);
      }
      assert(fullDirect.some((b) => b.matches('[data-pdf-pin-bar]')), '精读态顶栏直出区保留固定按钮');
      assert(!fullPop.querySelector('.pdf-view-sep'), '精读态不插入快览态分隔线');
    } finally {
      full.close();
    }
  }, { quickPreview: true });

  {
    // 契约检查：顶栏与进度条均为绝对定位悬浮胶囊；PDF 标签隐藏面包屑但保留「保留标签」
    const pdfCss = readRenderer('pdf-reader.css');
    const plusCss = readRenderer('reader-plus.css');
    const viewerJs = readRenderer('viewer.js');
    assert(/\.pdf-reader-bar\s*\{[^}]*position:\s*absolute/.test(pdfCss), 'pdf-reader.css 的 .pdf-reader-bar 使用 position: absolute');
    assert(!pdfCss.includes('.pdf-reader-bar:focus-within'), 'pdf-reader.css 不再使用 .pdf-reader-bar:focus-within 锁死按钮点击');
    assert(pdfCss.includes('.pdf-reader-bar:has(:focus-visible)') && pdfCss.includes('.pdf-reader-bar:has(input:focus)'), 'pdf-reader.css 改为 :has(:focus-visible) 与 :has(input:focus) 保活');
    assert(/\.pdf-reader-shell \.pdf-scrubber-bar\s*\{[^}]*position:\s*absolute/.test(plusCss), 'reader-plus.css 的 .pdf-reader-shell .pdf-scrubber-bar 使用 position: absolute');
    assert(/\.pdf-reader-shell\.is-bar-pinned \.pdf-scroll\s*\{[^}]*padding-top:\s*52px/.test(pdfCss), '固定顶栏时为阅读区预留 52px 顶部内边距');
    assert(/\.pdf-reader-shell\.is-quick-preview \.pdf-scrubber-bar \.rp-scrubber-eta/.test(pdfCss), '快览态隐藏剩余时长');
    assert(/\.pdf-view-pop \.pdf-ai-pop\s*\{[^}]*right:\s*calc\(100% \+ 6px\)/.test(pdfCss), '视图弹层内 AI 子菜单向左展开避免裁切');
    assert(!pdfCss.includes('.ol-pdf-nav'), 'pdf-reader.css 已移除多余 .ol-pdf-nav 翻页栏样式');
    assert(/\.ol-pdf-page-card\s*\{[^}]*border:\s*0/.test(pdfCss), 'pdf-reader.css 的 .ol-pdf-page-card 无外框');
    assert(/const isPdfTab = !tab\.reader && \/\\\.pdf\$\/i\.test\(String\(tab\.name \|\| tab\.path \|\| ''\)\)/.test(viewerJs), 'viewer.js 识别 PDF 标签');
    assert(viewerJs.includes('if (!remoteInfo) return;'), '本地 PDF 隐藏面包屑栏，远程 PDF 保留返回远程入口');
    const keepIdx = viewerJs.indexOf("keep.textContent='保留标签'");
    const breadcrumbIdx = viewerJs.indexOf("const filePath = document.createElement('div');");
    assert(keepIdx > 0 && breadcrumbIdx > 0 && keepIdx < breadcrumbIdx, '「保留标签」按钮前移到面包屑之前');
    assert(viewerJs.includes("recover.textContent = tab.saveErrorCode === 'VERSION_CONFLICT' ? '保存冲突' : '保存失败'"), '保存冲突/保存失败按钮保留');
    assert((viewerJs.match(/keep\.textContent='保留标签'/g) || []).length === 1, '保留标签按钮只添加一次');
    passed++;
    console.log('PASS 契约检查：顶栏/进度条悬浮定位、PDF 隐藏面包屑且保留「保留标签」');
  }

  {
    const mkOutlineEnv = (pdfPath, total, toc, renderThumb) => {
      const dom = new JSDOM('<!doctype html><html><body><div id="panel-outline"><div class="panel-title">大纲</div><div id="outline"></div></div><div id="viewer"></div></body></html>', { url: 'https://myide.test', runScripts: 'outside-only' });
      const w = dom.window, d = w.document, jumped = [];
      let curPage = 0;
      const shell = d.createElement('div'); shell.className = 'pdf-reader-shell'; shell.dataset.pdfPath = pdfPath;
      shell.__pdfApi = {
        getTotalPages: () => total,
        getCurrentPage: () => curPage,
        getOutline: () => toc,
        gotoPage: (i) => { curPage = i; jumped.push(i); },
        renderPageThumbnail: renderThumb || (async () => false),
      };
      d.getElementById('viewer').appendChild(shell);
      const tab = { id: 't-pdf', name: 'demo.pdf', path: pdfPath, editRevision: 1 };
      w.Viewer = { activeTab: tab }; w.Modal = { stack: [] }; w.MI = { toast() {}, copyText() {} };
      w.eval(readRenderer('outline.js'));
      return { w, d, tab, jumped, close: () => w.close() };
    };

    // 1. 无 bookId、无原生目录的普通 PDF：无翻页栏、无外框、纯数字页码、缩略图去固定像素内联样式、跟随与搜索回车直跳
    const e1 = mkOutlineEnv('D:/docs/plain.pdf', 3, [], async (_idx, canvas) => {
      canvas.width = 180;
      canvas.height = 254;
      canvas.style.width = '112px';
      canvas.style.height = '158px';
      return true;
    });
    try {
      await e1.w.Outline.refresh(e1.tab);
      await tick(20);
      assert.equal(e1.d.querySelector('.ol-pdf-nav'), null, '不渲染多余的 .ol-pdf-nav 翻页栏');
      assert.equal(e1.d.querySelector('#outline-pdf-seg'), null, '无原生目录时不渲染 #outline-pdf-seg');
      assert.equal(e1.d.querySelector('#outline-count').textContent, '1 / 3', '顶部徽章初始显示 1 / 3');
      const cards = e1.d.querySelectorAll('.ol-pdf-page-card');
      assert.equal(cards.length, 3, '普通 PDF 应渲染 3 张页码卡');
      [...cards].forEach((c, idx) => {
        assert.equal(c.querySelector('.ol-pdf-page-num').textContent, String(idx + 1), '页码精简为纯数字');
        assert.equal(c.getAttribute('aria-label'), '第 ' + (idx + 1) + ' 页', '保留无障碍页码标签');
      });
      const firstCanvas = cards[0].querySelector('.ol-pdf-thumb-canvas');
      const firstThumb = cards[0].querySelector('.ol-pdf-thumb');
      assert.equal(firstCanvas.style.width, '', '清除缩略图 canvas 固定内联宽度');
      assert.equal(firstCanvas.style.height, '', '清除缩略图 canvas 固定内联高度');
      assert.equal(firstThumb.style.aspectRatio, '180 / 254', '缩略图容器按实际比例匹配');
      assert(firstThumb.classList.contains('has-thumb'), '缩略图加载后加 has-thumb');
      cards[1].click();
      assert.equal(e1.jumped.at(-1), 1, '点击第 2 页卡片跳转 index=1');
      assert(cards[1].classList.contains('active'), '第 2 页高亮');
      assert.equal(e1.d.querySelector('#outline-count').textContent, '2 / 3', '点击后顶部徽章更新为 2 / 3');
      e1.w.Outline.followPdfPage('D:/docs/plain.pdf', 2, 3);
      assert(cards[2].classList.contains('active') && e1.d.querySelector('#outline-count').textContent === '3 / 3', 'followPdfPage 同步高亮与顶部徽章');
      const search = e1.d.querySelector('#outline-search');
      search.value = '2'; search.dispatchEvent(new e1.w.Event('input'));
      const vis = [...cards].filter((c) => !c.classList.contains('ol-hidden'));
      assert.equal(vis.length === 1 && Number(vis[0].dataset.pdfPage) === 1, true, '输入 2 仅保留第 2 页');
      search.value = '1'; search.dispatchEvent(new e1.w.Event('input'));
      search.dispatchEvent(new e1.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      assert.equal(e1.jumped.at(-1), 0, '输入页码 1 回车跳回 index=0');
      assert.equal(search.value, '', '回车直跳后清空搜索框');
      assert.equal(e1.d.querySelector('#outline-count').textContent, '1 / 3', '回车直跳后顶部徽章更新为 1 / 3');
    } finally { e1.close(); }
    passed++; console.log('PASS 大纲 PDF 简化：无翻页栏、纯数字页码、缩略图铺满、跟随与搜索回车直跳');

    // 2. 自带原生目录的 PDF：#outline-pdf-seg 挂在标题栏内、默认目录视图、切换页面网格、切走后清理
    const e2 = mkOutlineEnv('D:/docs/toc.pdf', 3, [{ title: '第一章', pageIndex: 0, items: [{ title: '1.1 小节', pageIndex: 2 }] }]);
    try {
      await e2.w.Outline.refresh(e2.tab);
      const seg = e2.d.querySelector('#panel-outline .panel-title #outline-pdf-seg');
      assert(seg, '#outline-pdf-seg 挂在 #panel-outline .panel-title 内');
      const rows = e2.d.querySelectorAll('.pdf-outline-row');
      assert.equal(rows.length, 2, '有目录 PDF 默认显示目录视图');
      rows[1].click();
      assert.equal(e2.jumped.at(-1), 2, '点击目录项跳转对应页');
      e2.d.querySelector('[data-ol-pdf-mode="pages"]').click();
      await tick(10);
      assert.equal(e2.d.querySelectorAll('.ol-pdf-page-card').length, 3, '切换到页面视图后显示 3 张卡片');
      e2.d.querySelectorAll('.ol-pdf-page-card')[0].click();
      assert.equal(e2.jumped.at(-1), 0, '切换页面视图后仍可点击换页');
      const mdTab = { id: 't-md', name: 'note.md', path: 'D:/docs/note.md', content: '# 标题', editRevision: 1 };
      e2.w.Viewer.activeTab = mdTab;
      await e2.w.Outline.refresh(mdTab);
      assert.equal(e2.d.querySelector('#outline-pdf-seg'), null, '切到普通 Markdown tab 后清理 #outline-pdf-seg');
    } finally { e2.close(); }
    passed++; console.log('PASS 大纲 PDF 简化：有目录 PDF 标题栏切换与切走清理');
  }

  console.log('PDF 阅读器 ' + passed + ' 通过 / 0 失败');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
