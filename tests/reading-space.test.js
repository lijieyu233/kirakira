// tests/reading-space.test.js —— 阅读空间 V2（多书标签栏上限12本、默认收起三合一抽屉、伴读目录与原文回跳、嵌套目录、侧栏折叠）
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const readRenderer = (f) => fs.readFileSync(path.join(__dirname, '../renderer', f), 'utf8');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dom = new JSDOM(`<!doctype html><html><body data-app-space="bookshelf">
    <div id="main">
      <aside id="sidebar"><div id="panel-bookshelf"><button data-bs-smart="all">全部书籍</button><button data-bs-smart="notes">全部笔记</button></div></aside>
      <div id="sidebar-resizer"></div>
      <div id="content"><div id="bookshelf-main">书架主页内容</div></div>
      <aside id="ai-panel" class="hidden"><div class="ai-mock">AI 伴读区</div></aside>
      <section id="reading-space" class="hidden"></section>
    </div>
  </body></html>`, {
    url: 'https://readingspace.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;

  let spaceMode = 'bookshelf';
  let viewerOpened = 0;
  let pdfMountCalls = 0;
  let readerMountCalls = 0;
  let releasedTabs = [];
  let openedLib = null;
  let addFolderClicked = 0;
  let jumpedChapter = -1;
  let navigatedAnchor = '';

  const companionFiles = {
    'index.md': '---\ntitle: "Hello 算法"\nauthor: "krahets"\nbook_id: "b-epub"\n---\n\n# 伴读笔记\n\n[定位原文 · 2.2 迭代与递归](kira-book://b-epub?ch=1&block=2)\n',
    '概念图.drawio': '<mxfile><diagram id="p1" name="概念图"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="n1" value="复杂度" vertex="1" parent="1"><mxGeometry x="40" y="40" width="120" height="48" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>',
  };
  const companionFolders = new Set();
  let readerAiOpen = false;
  let modalPromptCalls = 0;
  let modalConfirmCalls = 0;

  w.Modal = {
    prompt: async () => { modalPromptCalls++; return 'unexpected'; },
    confirm: async () => { modalConfirmCalls++; return true; },
  };
  w.DrawioEditor = {
    parseDocument: async () => ({
      ok: true,
      pages: [{ id: 'p1', name: '概念图', cells: [{ id: 'n1', vertex: true }] }],
    }),
    renderSvg: () => {
      const svg = d.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const stage = d.createElementNS('http://www.w3.org/2000/svg', 'g');
      svg.appendChild(stage);
      return { svg, stage, bounds: { minX: 0, minY: 0, width: 200, height: 100 } };
    },
    mount: (host, opts) => {
      const box = d.createElement('div');
      box.className = 'drawio-editor-mock';
      box.textContent = 'DRAWIO-BIG:' + (opts.title || '');
      box.previewDispose = () => { box.dataset.disposed = '1'; };
      host.appendChild(box);
      return box;
    },
  };
  w.App = {
    getSpaceMode: () => spaceMode,
    getBookshelfLibraries: () => [{ path: 'D:/obsidian/书库' }, { path: 'D:/papers' }],
    getBookshelfRoot: () => 'D:/obsidian/书库',
    openBookshelfLibrary: (p) => { openedLib = p; },
    openBookshelfFolder: () => { addFolderClicked++; },
    isAiVisible: () => readerAiOpen,
    showAi: () => {
      readerAiOpen = true;
      d.getElementById('ai-panel').classList.remove('hidden');
      w.ReadingSpace?.syncAiButtonState?.(true);
    },
    toggleAi: () => {
      readerAiOpen = !readerAiOpen;
      d.getElementById('ai-panel').classList.toggle('hidden', !readerAiOpen);
      w.ReadingSpace?.syncAiButtonState?.(readerAiOpen);
    },
  };
  w.Viewer = {
    openFile() { viewerOpened++; return { ok: true }; },
  };
  w.Bookshelf = {
    show() { d.getElementById('bookshelf-main').classList.remove('hidden'); },
    hide() { d.getElementById('bookshelf-main').classList.add('hidden'); },
    refresh() {},
    syncSidebarVisible() {},
  };
  w.PdfReader = {
    mount({ path: p }) {
      pdfMountCalls++;
      const el = d.createElement('div');
      el.className = 'pdf-reader-shell';
      el.dataset.pdfPath = p;
      el.textContent = 'PDF:' + p;
      el.previewDispose = () => { el.dataset.disposed = '1'; };
      return el;
    },
  };
  w.marked = {
    parse: (src) => src.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>').replace(/^# (.+)$/gm, '<h1>$1</h1>'),
  };
  w.myIDE = {
    reader: {
      companionListFiles: async () => ({
        ok: true,
        dir: 'D:/obsidian/书库/阅读笔记/Hello 算法',
        dirName: 'Hello 算法',
        isCustom: false,
        folders: [...companionFolders].sort().map((rel) => ({ name: rel.split('/').pop(), relPath: rel, type: 'dir' })),
        files: Object.keys(companionFiles).sort((a, b) => (a === 'index.md' ? -1 : b === 'index.md' ? 1 : a.localeCompare(b, 'zh-CN'))).map((k) => ({
          name: k.split('/').pop(),
          relPath: k,
          ext: path.extname(k),
          size: companionFiles[k].length,
          mtimeMs: Date.now(),
          isIndex: k === 'index.md',
        })),
      }),
      companionReadFile: async (_r, _b, rel) => ({
        ok: true,
        relPath: rel,
        ext: path.extname(rel),
        content: companionFiles[rel] || '',
        version: { schema: 1, hash: String((companionFiles[rel] || '').length) },
      }),
      companionWriteFile: async (_r, _b, rel, content) => {
        companionFiles[rel] = content;
        return { ok: true, relPath: rel, size: content.length, version: { schema: 1, hash: String(content.length) } };
      },
      companionCreateFile: async (_r, _b, name, tpl, content) => {
        const rel = name.endsWith('.md') || name.endsWith('.drawio') ? name : name + (tpl === 'drawio' ? '.drawio' : '.md');
        companionFiles[rel] = content || '# ' + rel;
        return { ok: true, relPath: rel, content: companionFiles[rel] };
      },
      companionCreateFolder: async (_r, _b, rel) => {
        companionFolders.add(rel);
        return { ok: true, relPath: rel, name: rel.split('/').pop(), type: 'dir' };
      },
      companionRenameEntry: async (_r, _b, oldRel, newRel) => {
        if (companionFiles[oldRel] !== undefined) {
          companionFiles[newRel] = companionFiles[oldRel];
          delete companionFiles[oldRel];
          return { ok: true, oldRelPath: oldRel, relPath: newRel, name: newRel.split('/').pop(), type: 'file', ext: path.extname(newRel) };
        }
        return { ok: false, error: 'not found' };
      },
      companionDeleteFile: async (_r, _b, rel) => {
        delete companionFiles[rel];
        return { ok: true, deleted: rel };
      },
      companionAppendExcerpt: async (_r, _b, payload) => {
        companionFiles['index.md'] = (companionFiles['index.md'] || '') + '\n' + (payload.quote ? `> ${payload.quote}\n\n` : '') + (payload.note || '') + '\n';
        return { ok: true, relPath: 'index.md', content: companionFiles['index.md'] };
      },
    },
  };
  w.Reader = {
    flush() {},
    async sync() {},
    getAutoSyncCompanion: () => true,
    setAutoSyncCompanion() {},
    navigateBookAnchor: async (uri) => { navigatedAnchor = uri; return { ok: true }; },
    library: () => [{ id: 'b-epub', path: 'D:/books/hello_algo.epub', title: 'Hello 算法', author: 'krahets' }],
    getPdfState: () => ({ index: 0, total: 10, bookmarks: [] }),
    getPdfOutline: () => [],
    setPendingPdfPage() {},
    gotoPdfPage() {},
    async goto(idx) { jumpedChapter = idx; },
    state: () => ({ bookmarks: [{ id: 'bm1', index: 1, title: '2.2 迭代与递归' }] }),
    notesContext: (tab) => tab ? { root: 'D:/obsidian/书库', book: 'b-epub', index: tab.readerIndex || 0, chapterTitle: '2.2 迭代与递归' } : null,
    async load(tab) {
      tab.readerInfo = {
        title: 'Hello 算法',
        author: 'krahets',
        kind: 'epub',
        chapters: [{ title: '第 2 章 复杂度分析' }, { title: '2.2 迭代与递归' }],
        tocTree: [{
          title: '第 2 章 复杂度分析',
          index: 0,
          children: [{ title: '2.2 迭代与递归', index: 1, children: [] }],
        }],
        version: 'v1',
        session: 's1',
      };
      tab.readerIndex = 0;
    },
    mount(tab, parent) {
      readerMountCalls++;
      const el = d.createElement('div');
      el.className = 'reader-view';
      el.textContent = 'EPUB:' + tab.readerInfo.title;
      el.previewDispose = () => { el.dataset.disposed = '1'; };
      parent.appendChild(el);
    },
    release(tab) { releasedTabs.push(tab.path); },
  };

  w.eval(readRenderer('reading-space.js'));

  // 1. 进入阅读空间（书架态）：未开书时隐藏多书标签栏，右侧抽屉默认收起
  w.ReadingSpace.enter();
  const rs = d.getElementById('reading-space');
  assert(!rs.classList.contains('hidden'));
  assert.equal(rs.querySelector('.rs-tabbar').hidden, true, '未打开书籍时隐藏顶部多书标签栏');
  assert.equal(rs.querySelector('.rs-drawer').hidden, true, '右侧三合一伴读抽屉默认收起');
  assert.equal(rs.querySelector('.rs-rail-shelf-wrap').hidden, false, '逛书架时显示书架侧栏');
  const libSel = rs.querySelector('[data-rs-lib-select]');
  libSel.value = 'D:/papers';
  libSel.dispatchEvent(new w.Event('change'));
  assert.equal(openedLib, 'D:/papers');
  rs.querySelector('[data-rs-lib-trigger]').click();
  assert.equal(rs.querySelector('[data-rs-lib-menu]').hidden, false);
  rs.querySelectorAll('.rs-lib-menu-item:not(.rs-lib-menu-add)')[0].click();
  assert.equal(openedLib, 'D:/obsidian/书库');
  rs.querySelector('[data-rs-lib-add]').click();
  assert.equal(addFolderClicked, 1);

  // 2. 打开 EPUB：显示顶部标签栏、书封信息卡、可折叠嵌套目录
  await w.ReadingSpace.openBook('D:/books/hello_algo.epub');
  await tick();
  assert.equal(viewerOpened, 0);
  assert.equal(readerMountCalls, 1);
  assert.equal(rs.querySelector('.rs-tabbar').hidden, false, '打开书籍后显示多书标签栏');
  assert.equal(rs.querySelectorAll('.rs-tab-item').length, 1);
  assert.equal(rs.querySelectorAll('.rs-toc-row').length, 2, '展开嵌套子目录');

  rs.querySelector('.rs-toc-caret').click();
  await tick();
  assert.equal(rs.querySelectorAll('.rs-toc-row').length, 1, '折叠父节点后隐藏子目录');
  rs.querySelector('.rs-toc-caret').click();
  await tick();
  rs.querySelectorAll('.rs-toc-btn')[1].click();
  await tick();
  assert.equal(jumpedChapter, 1, '点击目录项跳转对应章节');

  // 3. 展开右侧双 Tab 抽屉：伴读目录树 + 锚点回跳 + 零 DOM 搬家独立 AI 栏 + 闪卡术语
  rs.querySelector('[data-rs-drawer-toggle]').click();
  await tick(60);
  assert.equal(rs.querySelector('.rs-drawer').hidden, false, '点击伴读按钮展开右侧抽屉');
  assert.equal(rs.querySelectorAll('[data-rs-dtab]').length, 2, '右侧伴读抽屉精简为双 Tab（伴读目录 | 闪卡与术语）');
  assert(!rs.querySelector('[data-rs-dtab="ai"]'), '抽屉中不应再存在搬家式 AI 伴读 Tab');
  const anchorLink = rs.querySelector('a[data-book-anchor]');
  assert(anchorLink, 'index.md 富预览中应渲染 kira-book:// 原文回跳锚点');
  anchorLink.click();
  assert.equal(navigatedAnchor, 'kira-book://b-epub?ch=1&block=2', '点击锚点触发原文回跳');

  // 独立 AI 伴读按钮：不搬动 #ai-panel，#ai-panel 永远留在 #main 原位
  const aiPanelEl = d.getElementById('ai-panel');
  rs.querySelector('[data-rs-ai-toggle]').click();
  assert.equal(readerAiOpen, true, '顶栏 AI 伴读按钮应切换独立阅读 AI 开关');
  assert.equal(aiPanelEl.parentElement.id, 'main', '#ai-panel 必须永远留在 #main 原位，禁止 DOM Reparenting');
  assert(!aiPanelEl.classList.contains('is-rs-docked'), '禁止残留 is-rs-docked 样式');
  rs.querySelector('[data-rs-ai-toggle]').click();
  assert.equal(readerAiOpen, false);

  // 3.1 编辑态隐藏 YAML Frontmatter + 零丢字防覆盖并发追加
  rs.querySelector('[data-comp-mode="edit"]').click();
  await tick();
  const mdEditor = rs.querySelector('.rs-comp-md-editor');
  assert(mdEditor, '编辑态应渲染 Markdown 编辑框');
  assert(!mdEditor.value.includes('book_id:'), '编辑框默认隐藏 YAML Frontmatter');
  mdEditor.value = mdEditor.value + '\n刚敲下的未保存灵感';
  mdEditor.dispatchEvent(new w.Event('input'));
  // 不等 550ms 防抖，立刻触发外部追加摘录！
  const appendRes = await w.ReadingSpace.appendToActiveCompanionNote('AI 精讲补充结论');
  assert.equal(appendRes.ok, true);
  assert(companionFiles['index.md'].includes('book_id: "b-epub"'), '保存后磁盘必须无损保留原 YAML Frontmatter');
  assert(companionFiles['index.md'].includes('刚敲下的未保存灵感'), '未保存手打文字必须 100% 保留不丢字');
  assert(companionFiles['index.md'].includes('AI 精讲补充结论'), '外部追加内容必须同时完整写入');

  // 3.2 内联新建文件夹、内联新建 .md、内联重命名（0 Modal.prompt / 0 Modal.confirm）
  rs.querySelector('[data-rs-comp-new-folder]').click();
  await tick();
  let inlineInp = rs.querySelector('.rs-comp-inline-input');
  assert(inlineInp, '新建文件夹应出现行内输入框而非全局弹窗');
  inlineInp.value = '第2章笔记';
  inlineInp.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick(50);
  assert(companionFolders.has('第2章笔记'), '行内确认应创建子文件夹');

  rs.querySelector('[data-rs-comp-new-md]').click();
  await tick();
  inlineInp = rs.querySelector('.rs-comp-inline-input');
  inlineInp.value = '随想.md';
  inlineInp.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick(50);
  assert(companionFiles['第2章笔记/随想.md'] !== undefined, '在选中文件夹下应内联新建嵌套 .md');
  assert.equal(modalPromptCalls, 0, '新建文件/文件夹全程严禁弹出 Modal.prompt');

  // 内联重命名
  const renBtn = rs.querySelector('[data-rs-comp-rename="第2章笔记/随想.md"]');
  assert(renBtn, '非 index.md 文件应提供行内重命名图标');
  renBtn.click();
  await tick();
  inlineInp = rs.querySelector('.rs-comp-inline-input');
  inlineInp.value = '精读总结.md';
  inlineInp.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick(50);
  assert(companionFiles['第2章笔记/精读总结.md'] !== undefined && companionFiles['第2章笔记/随想.md'] === undefined, '行内重命名应生效');

  // 3.3 .drawio 窄抽屉清爽只读预览 + 一键大屏标签页打开
  const drawRow = rs.querySelector('[data-comp-path="概念图.drawio"]');
  assert(drawRow, '目录树应展示概念图.drawio');
  drawRow.click();
  await tick(60);
  assert(rs.querySelector('.rs-comp-drawio-svg'), '窄抽屉 .drawio 应渲染清爽只读 SVG 预览');
  assert(!rs.querySelector('.rs-drawer .drawio-editor-mock'), '窄抽屉不应塞入完整多行工具栏编辑器');
  rs.querySelector('[data-rs-comp-open-big]').click();
  await tick(60);
  assert.equal(rs.querySelectorAll('.rs-tab-item').length, 2, '点击展开大屏编辑应在顶部多书标签栏新增大屏标签页');
  assert(rs.querySelector('.rs-bigcomp-drawio-host .drawio-editor-mock'), '大屏标签页应全幅挂载完整 DrawioEditor');
  await w.ReadingSpace.closeBook('companion://b-epub/概念图.drawio');
  await tick(40);
  assert.equal(rs.querySelectorAll('.rs-tab-item').length, 1, '关闭伴读大屏标签页后应切回原书');
  assert.equal(modalConfirmCalls, 0, '全程无全局 Modal.confirm 打断');

  // 切到闪卡与术语 Tab 且无开发占位字眼
  rs.querySelector('[data-rs-dtab="glossary"]').click();
  await tick();
  const glossaryText = rs.querySelector('.rs-drawer-body').textContent;
  assert(!/演示|测试|Demo/i.test(glossaryText), '正式界面严禁出现开发占位字眼');
  rs.querySelector('[data-rs-drawer-close]').click();
  assert.equal(rs.querySelector('.rs-drawer').hidden, true);

  // 4. 多书标签栏：同时打开第二本 PDF，保留第一本标签不释放，切回 PDF 零重载
  await w.ReadingSpace.openBook('D:/books/dict.pdf');
  await tick();
  assert.equal(pdfMountCalls, 1);
  assert.equal(rs.querySelectorAll('.rs-tab-item').length, 2, '多书标签栏保留两本书');
  assert.equal(releasedTabs.length, 0, '切书保留上一本会话不销毁');
  assert.equal(w.ReadingSpace.activeTab()?.path, 'D:/books/dict.pdf');

  // 返回书架再切回 PDF 零重载
  w.ReadingSpace.showShelf();
  assert.equal(w.ReadingSpace.activeTab(), null);
  await w.ReadingSpace.openBook('D:/books/dict.pdf');
  assert.equal(pdfMountCalls, 1, '回到已打开 PDF 零重载');

  // 关闭第一本 EPUB 标签才真正释放其资源
  await w.ReadingSpace.closeBook('D:/books/hello_algo.epub');
  assert.deepEqual(releasedTabs, ['D:/books/hello_algo.epub'], '关闭标签后释放该书后台会话');
  assert.equal(rs.querySelectorAll('.rs-tab-item').length, 1);

  // 5. 侧栏折叠与离开空间还原 DOM
  rs.querySelector('[data-rs-book-collapse]').click();
  assert.equal(rs.querySelector('.rs-rail').hidden, true);
  assert.equal(rs.querySelector('[data-rs-expand]').hidden, false);
  rs.querySelector('[data-rs-expand]').click();
  assert.equal(rs.querySelector('.rs-rail').hidden, false);

  w.ReadingSpace.leave();
  assert(rs.classList.contains('hidden'));
  assert(d.querySelector('#sidebar #panel-bookshelf'));
  assert(d.querySelector('#content #bookshelf-main'));

  dom.window.close();

  // 6. AI 伴读隔离核心断言（按书独立会话键、显式划词选区锁不被异步覆盖、多轮追问不丢书籍上下文）
  {
    const aiDom = new JSDOM(readRenderer('index.html'), { url: 'https://ai-reader-isolation.test/', runScripts: 'outside-only', pretendToBeVisual: true });
    const aw = aiDom.window;
    aw.document.body.dataset.appSpace = 'bookshelf';
    aw.document.getElementById('ai-panel').classList.remove('hidden');
    let curSpace = 'bookshelf';
    let curBookId = 'book-alpha';
    let curBookPath = 'D:/solo/alpha.md';
    let aiShown = true;
    const sentPayloads = [];
    aw.MI = {
      toast() {},
      copyText() {},
      esc: (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    };
    aw.DocumentPaths = { key: (p) => String(p || '').toLowerCase(), map: (p) => p };
    aw.App = {
      root: 'D:/dev-project',
      LAYOUT: { ai: { def: 380 } },
      getSpaceMode: () => curSpace,
      getBookshelfRoot: () => '', // 模拟无书库单本书场景
      getPageContext: () => curSpace === 'bookshelf'
        ? { id: 'reader', name: '阅读器', projectContext: false, reader: { bookId: curBookId, path: curBookPath } }
        : { id: 'project', name: '项目', projectContext: true },
      isAiVisible: () => aiShown,
      showAi: () => { aiShown = true; aw.document.getElementById('ai-panel').classList.remove('hidden'); },
      resizeColumn() {},
      saveColumnWidths() {},
    };
    aw.ReadingSpace = {
      isActive: () => curSpace === 'bookshelf',
      activeTab: () => ({ path: curBookPath, bookId: curBookId }),
      currentBook: () => ({ path: curBookPath, bookId: curBookId }),
      mountAiQuickBar() {},
    };
    aw.Reader = {
      notesContext: () => ({ root: '', book: curBookId }),
    };
    aw.myIDE = {
      ai: {
        getConfig: async () => ({ engine: 'standard', provider: 'deepseek', apiKey: 'test-key', baseUrl: 'https://api.example.invalid/v1', model: 'deepseek-chat', enabledModels: ['deepseek-chat'] }),
        setConfig: async (c) => c,
        stream: async (payload) => {
          sentPayloads.push(payload);
          return { ok: true, status: 'completed', complete: true, finishReason: 'stop', text: '测试回复' };
        },
        onChunk: () => () => {},
        onDone: () => () => {},
        onEvent: () => () => {},
        onPermissionsChanged: () => () => {},
        onStopped: () => () => {},
        getPermissions: async () => ({ ok: true, data: {} }),
        finish: async () => ({ ok: true }),
        abort: async () => ({ ok: true }),
      },
      fs: { read: async () => ({ ok: false }), list: async () => ({ ok: true, entries: [] }) },
      permissions: { read: async () => ({ ok: true, data: {} }), write: async () => ({ ok: true }) },
    };
    aw.localStorage.setItem('myide-ai-cfg', JSON.stringify({
      engine: 'standard',
      provider: 'deepseek',
      apiKey: 'test-key',
      baseUrl: 'https://api.example.invalid/v1',
      model: 'deepseek-chat',
      enabledModels: ['deepseek-chat'],
    }));
    aw.eval(readRenderer('ai-panel.js'));
    await aw.AiPanel.init();
    await aw.AiPanel.setConfig({
      engine: 'standard',
      provider: 'deepseek',
      apiKey: 'test-key',
      baseUrl: 'https://api.example.invalid/v1',
      model: 'deepseek-chat',
      enabledModels: ['deepseek-chat'],
    });
    await tick(30);

    // A. 所有引擎在阅读空间下均按书隔离 :reader:<bookId>:<engine>，与开发空间永不串台
    const keyBookA = aw.AiPanel.getSessionKey();
    assert(keyBookA.includes(':reader:book-alpha:standard'), '阅读空间应按书隔离会话键: ' + keyBookA);
    curBookId = 'book-beta';
    curBookPath = 'D:/solo/beta.md';
    const keyBookB = aw.AiPanel.getSessionKey();
    assert(keyBookB.includes(':reader:book-beta:standard'), '切书后会话键必须隔离: ' + keyBookB);
    assert.notEqual(keyBookA, keyBookB, '两本书的会话键绝不能冲突');

    curSpace = 'dev';
    const keyDev = aw.AiPanel.getSessionKey();
    assert(!keyDev.includes(':reader:'), '开发空间会话键不含 :reader:: ' + keyDev);
    assert.equal(aw.AiPanel.isDshScopeMismatch(), false, '切回开发空间不触发 dshScopeMismatch');

    // B. 显式划词选区锁：异步 syncReaderContext 绝不覆盖用户显式选区
    curSpace = 'bookshelf';
    curBookId = 'book-alpha';
    curBookPath = 'D:/solo/alpha.md';
    aw.AiPanel.askWithReaderContext({
      prompt: '解析这段话',
      bookTitle: '算法导论',
      chapterTitle: '第 1 章',
      excerpt: 'EXPLICIT_USER_SELECTION_SENTINEL',
      bookPath: curBookPath,
      autoSend: false,
    });
    assert.equal(aw.AiPanel.isReaderSelectionLocked(), true, '显式划词后应打上选区锁');
    const overwritten = aw.AiPanel.syncReaderContext({
      bookTitle: '算法导论',
      chapterTitle: '第 1 章',
      excerpt: 'ASYNC_SCROLL_EXCERPT_SHOULD_NOT_OVERWRITE',
      bookPath: curBookPath,
      force: false,
    });
    assert.equal(overwritten, false, '后台异步同步不得覆盖已锁定的用户划词选区');
    const chipTooltip = aw.document.querySelector('.ai-ctx-chip.is-reader-ctx')?.title || '';
    assert(chipTooltip.includes('EXPLICIT_USER_SELECTION_SENTINEL'), '选区芯片必须保持用户显式摘录');

    // C. 多轮追问保留首轮阅读上下文（contextHistory 不剥离 special: 'reader'）
    aw.AiPanel.askWithReaderContext({
      prompt: '第一轮提问',
      bookTitle: '算法导论',
      chapterTitle: '第 1 章',
      excerpt: 'MULTI_TURN_BOOK_CONTEXT_SENTINEL',
      bookPath: curBookPath,
      autoSend: true,
    });
    await tick(60);
    const hist = aw.AiPanel.getContextHistory();
    const firstUser = hist.find((m) => m.role === 'user');
    assert(firstUser && String(firstUser.content).includes('MULTI_TURN_BOOK_CONTEXT_SENTINEL'),
      '多轮追问时 contextHistory() 必须完整保留首轮注入的书籍与摘录上下文');

    aiDom.window.close();
  }

  console.log('PASS 阅读空间 V2（零搬家 AI 隔离 / 伴读目录树与零丢字 / 大屏标签页 / 锚点回跳 / DOM 还原）全部通过');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
