// tests/reading-space.test.js —— 阅读空间融入 KiraKira 主工作台（真实 Viewer + EditorPanes + #sidebar + 单书钉死 + 通用文件树 + AI 伴读隔离）
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const readRenderer = (f) => fs.readFileSync(path.join(__dirname, '../renderer', f), 'utf8');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dom = new JSDOM(readRenderer('index.html'), {
    url: 'https://readingspace.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  w.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 0);
  w.cancelAnimationFrame = (id) => clearTimeout(id);

  let spaceMode = 'dev';
  let pdfMountCalls = 0;
  let readerMountCalls = 0;
  const releasedTabs = [];
  let openedLib = null;
  let addFolderClicked = 0;
  let jumpedChapter = -1;
  let navigatedAnchor = '';
  let sidebarCollapsed = false;

  const COMP_DIR = 'D:/obsidian/书库/阅读笔记/Hello 算法';
  const diskFiles = {
    'd:/dev-proj/main.js': 'const dev = 1;\n',
    'd:/obsidian/书库/阅读笔记/hello 算法/index.md': '---\ntitle: "Hello 算法"\nauthor: "krahets"\nbook_id: "b-epub"\n---\n\n# 伴读笔记\n\n[定位原文 · 2.2 迭代与递归](kira-book://b-epub?ch=1&block=2)\n',
    'd:/obsidian/书库/阅读笔记/hello 算法/概念图.drawio': '<mxfile><diagram id="p1" name="概念图"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="n1" value="复杂度" vertex="1" parent="1"><mxGeometry x="40" y="40" width="120" height="48" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>',
    'd:/obsidian/书库/阅读笔记/hello 算法/script.py': 'print("hello algo")\n',
  };
  const normKey = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const toRel = (abs) => {
    const k = normKey(abs);
    const base = normKey(COMP_DIR) + '/';
    if (!k.startsWith(base)) return '';
    return String(abs).replace(/\\/g, '/').slice(COMP_DIR.length + 1);
  };
  const companionFolders = new Set();
  const trashPlans = [];
  let readerAiOpen = false;
  const promptQueue = [];
  let modalPromptCalls = 0;
  let modalConfirmCalls = 0;
  const mdCreateCalls = [];
  let activeMdMock = null;
  let toolStripRenders = 0;

  w.MI = {
    activeRoot: 'D:/dev-proj',
    toast() {},
    log() {},
    perf: (_label, fn) => fn(),
    renderFor: null,
    copyText: async () => {},
    esc: (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
  };
  w.Modal = {
    stack: [],
    prompt: async () => { modalPromptCalls++; return promptQueue.length ? promptQueue.shift() : 'unexpected'; },
    confirm: async () => { modalConfirmCalls++; return true; },
  };
  w.Shortcuts = {
    execute(action) {
      if (action === 'editor-split-horizontal') w.Viewer?.splitEditor?.('horizontal');
      if (action === 'editor-split-vertical') w.Viewer?.splitEditor?.('vertical');
      if (action === 'editor-unsplit') w.Viewer?.collapsePanes?.();
    },
    context: () => ({}),
    bindings: () => [],
    effectiveKeys: () => ['f11'],
    invalidateContext() {},
  };
  w.Session = { save() {} };
  w.Outline = { refresh() {}, followCursor() {} };
  w.QuickOpen = { invalidate() {} };
  w.TabPicker = { invalidate() {}, refresh() {}, open() {} };
  w.Tree = { reveal() {}, syncOpenFiles() {} };
  w.MdEditor = {
    create: (opts) => {
      let curDoc = String(opts.doc || '');
      const box = d.createElement('div');
      box.className = 'cm-editor-mock';
      box.dataset.live = String(opts.live !== false);
      box.textContent = curDoc;
      opts.parent.appendChild(box);
      const makeState = (s) => ({
        doc: { length: s.length, toString: () => s },
        field: () => s,
        update: ({ changes }) => ({ state: makeState(changes && typeof changes.insert === 'string' ? changes.insert : s) }),
      });
      const api = {
        view: {
          dom: box,
          scrollDOM: box,
          state: {
            doc: {
              get length() { return curDoc.length; },
              lines: 1,
              line: () => ({ from: 0 }),
              lineAt: () => ({ number: 1, from: 0 }),
              toString: () => curDoc,
            },
            field: () => curDoc,
            selection: { ranges: [{ anchor: 0, head: 0, empty: true }], main: { head: 0 }, mainIndex: 0 },
            update: ({ changes }) => ({ state: makeState(changes && typeof changes.insert === 'string' ? changes.insert : curDoc) }),
          },
          dispatch: ({ changes }) => {
            if (changes && typeof changes.insert === 'string') {
              curDoc = changes.insert;
              box.textContent = curDoc;
              opts.onChange?.(curDoc);
            }
          },
          requestMeasure() {},
        },
        getState: () => makeState(curDoc),
        getValue: () => curDoc,
        setValue: (nextVal) => {
          curDoc = String(nextVal ?? '');
          box.textContent = curDoc;
          opts.onChange?.(curDoc);
        },
        focus() {},
        simulateInput: (nextVal) => {
          curDoc = String(nextVal);
          box.textContent = curDoc;
          opts.onChange?.(curDoc);
        },
        getDoc: () => curDoc,
        destroy: () => { box.dataset.destroyed = '1'; box.remove(); },
      };
      activeMdMock = api;
      mdCreateCalls.push({ live: opts.live !== false, api });
      return api;
    },
  };
  w.CodeEditor = {
    create: (opts) => {
      let curDoc = String(opts.doc || '');
      const box = d.createElement('div');
      box.className = 'code-editor-mock';
      box.textContent = curDoc;
      opts.parent.appendChild(box);
      const makeCodeState = (s) => ({
        doc: { length: s.length, lines: 1, lineAt: () => ({ number: 1, from: 0 }), toString: () => s },
        field: () => s,
        selection: { ranges: [{ anchor: 0, head: 0, empty: true }], main: { head: 0 }, mainIndex: 0 },
        update: ({ changes }) => ({ state: makeCodeState(changes && typeof changes.insert === 'string' ? changes.insert : s) }),
      });
      return {
        view: {
          dom: box,
          scrollDOM: box,
          state: {
            doc: { get length() { return curDoc.length; }, lines: 1, lineAt: () => ({ number: 1, from: 0 }), toString: () => curDoc },
            field: () => curDoc,
            selection: { ranges: [{ anchor: 0, head: 0, empty: true }], main: { head: 0 }, mainIndex: 0 },
            update: ({ changes }) => ({ state: makeCodeState(changes && typeof changes.insert === 'string' ? changes.insert : curDoc) }),
          },
          dispatch: ({ changes }) => {
            if (changes && typeof changes.insert === 'string') {
              curDoc = changes.insert;
              box.textContent = curDoc;
            }
          },
          requestMeasure() {},
        },
        getState: () => makeCodeState(curDoc),
        getValue: () => curDoc,
        setValue: (v) => { curDoc = String(v ?? ''); box.textContent = curDoc; },
        focus() {},
        destroy: () => { box.remove(); },
      };
    },
  };
  w.DrawioCanvas = { read: () => null };
  w.DrawioEditor = {
    mount: (host, opts) => {
      const box = d.createElement('div');
      box.className = 'drawio-editor-mock';
      box.textContent = 'DRAWIO-NATIVE:' + (opts.title || '');
      box.previewDispose = () => { box.dataset.disposed = '1'; };
      host.appendChild(box);
      return box;
    },
  };
  w.App = {
    root: 'D:/dev-proj',
    getSpaceMode: () => spaceMode,
    getTool: () => (spaceMode === 'bookshelf' ? 'bookshelf' : 'project'),
    backToEditor() {},
    updateStatusbar() {},
    refreshOutline() {},
    isEditorFullscreen: () => false,
    toggleSidebar: (next) => { sidebarCollapsed = next == null ? !sidebarCollapsed : !!next; d.body.classList.toggle('sidebar-collapsed', sidebarCollapsed); },
    renderToolStrip: () => {
      toolStripRenders++;
      const viewMode = w.ReadingSpace?.getViewMode?.() || 'shelf';
      const pb = d.getElementById('panel-bookshelf');
      const pr = d.getElementById('panel-reading');
      if (spaceMode === 'bookshelf') {
        if (pb) pb.classList.toggle('hidden', viewMode !== 'shelf');
        if (pr) pr.classList.toggle('hidden', viewMode !== 'book');
      } else {
        if (pb) pb.classList.add('hidden');
        if (pr) pr.classList.add('hidden');
      }
    },
    resetCtxMenu: () => d.getElementById('ctx-menu'),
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
  const bookshelfInert = new Map();
  w.Bookshelf = {
    show() {
      let host = d.getElementById('bookshelf-main');
      if (!host) {
        host = d.createElement('div');
        host.id = 'bookshelf-main';
        d.getElementById('content')?.appendChild(host);
      }
      for (const id of ['editor-panes', 'viewer', 'tabbar', 'empty-state']) {
        const el = d.getElementById(id);
        if (el) {
          if (!bookshelfInert.has(el)) bookshelfInert.set(el, !!el.inert);
          el.inert = true;
        }
      }
      host.classList.remove('hidden');
    },
    hide() {
      d.getElementById('bookshelf-main')?.classList.add('hidden');
      for (const [el, val] of bookshelfInert) el.inert = val;
      bookshelfInert.clear();
    },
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
      el.__pdfDispose = () => { el.dataset.disposed = '1'; };
      el.previewDispose = el.__pdfDispose;
      return el;
    },
  };
  w.marked = {
    parse: (src) => src.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>').replace(/^# (.+)$/gm, '<h1>$1</h1>'),
  };
  w.myIDE = {
    shell: { openExternal() {}, showInFolder() {} },
    fs: {
      readFile: async (p) => {
        const k = normKey(p);
        if (diskFiles[k] === undefined) return { error: 'ENOENT: ' + p };
        return {
          content: diskFiles[k],
          encoding: 'utf8',
          size: diskFiles[k].length,
          version: { schema: 1, target: k, stamp: '1', hash: String(diskFiles[k].length) },
        };
      },
      writeFile: async (p, content) => {
        const k = normKey(p);
        diskFiles[k] = String(content);
        return { ok: true, version: { schema: 1, target: k, stamp: '2', hash: String(content.length) } };
      },
      fileVersion: async (p) => {
        const k = normKey(p);
        if (diskFiles[k] === undefined) return { absent: true };
        return { schema: 1, target: k, stamp: '1', hash: String(diskFiles[k].length) };
      },
      fileSize: async (p) => {
        const k = normKey(p);
        return diskFiles[k] !== undefined ? { ok: true, size: diskFiles[k].length } : { ok: false };
      },
      createItem: async (_root, parentDir, name, type) => {
        const abs = parentDir.replace(/[\\/]+$/, '') + '/' + name;
        const k = normKey(abs);
        if (type === 'dir') {
          const rel = toRel(abs);
          if (rel) companionFolders.add(rel);
          return { ok: true, path: abs };
        }
        diskFiles[k] = '';
        return { ok: true, path: abs };
      },
      rename: async (oldAbs, nextName) => {
        const k = normKey(oldAbs);
        if (diskFiles[k] === undefined) return { ok: false, error: 'not found' };
        const dir = String(oldAbs).replace(/\\/g, '/').replace(/\/[^/]+$/, '');
        const newAbs = `${dir}/${nextName}`;
        diskFiles[normKey(newAbs)] = diskFiles[k];
        delete diskFiles[k];
        return { ok: true, path: newAbs };
      },
      trashPlan: async (_root, paths) => {
        trashPlans.push(...paths);
        return { ok: true, items: paths };
      },
      trashCommit: async (_root, plan) => {
        for (const p of (plan?.items || [])) delete diskFiles[normKey(p)];
        return { ok: true };
      },
    },
    reader: {
      companionListFiles: async () => {
        const base = normKey(COMP_DIR) + '/';
        const files = Object.keys(diskFiles)
          .filter((k) => k.startsWith(base))
          .map((k) => {
            const rel = k.slice(base.length);
            // keep original casing from known rel if possible, else rel
            const origRel = toRel(k) || rel;
            return {
              name: origRel.split('/').pop(),
              relPath: origRel,
              ext: path.extname(origRel),
              size: diskFiles[k].length,
              mtimeMs: Date.now(),
              isIndex: origRel.toLowerCase() === 'index.md',
            };
          })
          .sort((a, b) => (a.isIndex ? -1 : b.isIndex ? 1 : a.relPath.localeCompare(b.relPath, 'zh-CN')));
        return {
          ok: true,
          dir: COMP_DIR,
          dirName: 'Hello 算法',
          isCustom: false,
          folders: [...companionFolders].sort().map((rel) => ({ name: rel.split('/').pop(), relPath: rel, type: 'dir' })),
          files,
        };
      },
      companionReadFile: async (_r, _b, rel) => {
        const abs = COMP_DIR + '/' + rel;
        const c = diskFiles[normKey(abs)] || '';
        return { ok: true, relPath: rel, ext: path.extname(rel), content: c, version: { schema: 1, hash: String(c.length) } };
      },
      companionWriteFile: async (_r, _b, rel, content) => {
        const abs = COMP_DIR + '/' + rel;
        diskFiles[normKey(abs)] = content;
        return { ok: true, relPath: rel, size: content.length, version: { schema: 1, hash: String(content.length) } };
      },
      companionCreateFile: async (_r, _b, name, tpl, content) => {
        const rel = name.includes('.') ? name : name + (tpl === 'drawio' ? '.drawio' : '.md');
        const abs = COMP_DIR + '/' + rel;
        diskFiles[normKey(abs)] = content || '# ' + rel;
        return { ok: true, relPath: rel, content: diskFiles[normKey(abs)] };
      },
      companionAppendExcerpt: async (_r, _b, payload) => {
        const abs = COMP_DIR + '/index.md';
        const k = normKey(abs);
        diskFiles[k] = (diskFiles[k] || '') + '\n' + (payload.quote ? `> ${payload.quote}\n\n` : '') + (payload.note || '') + '\n';
        return { ok: true, relPath: 'index.md', content: diskFiles[k] };
      },
    },
  };
  w.Reader = {
    flush() {},
    async sync() {},
    archive: (p) => /\.(epub|cbz|cbr|zip|mobi|azw3)$/i.test(p),
    getAutoSyncCompanion: () => true,
    setAutoSyncCompanion() {},
    navigateBookAnchor: async (uri) => { navigatedAnchor = uri; return { ok: true }; },
    library: () => [
      { id: 'b-epub', path: 'D:/books/hello_algo.epub', title: 'Hello 算法', author: 'krahets' },
      { id: 'b-pdf', path: 'D:/books/dict.pdf', title: '算法字典', author: 'PDF' },
    ],
    getPdfState: () => ({ index: 0, total: 10, bookmarks: [] }),
    getPdfOutline: () => [],
    setPendingPdfPage() {},
    gotoPdfPage() {},
    async goto(idx) { jumpedChapter = idx; },
    state: () => ({ bookmarks: [{ id: 'bm1', index: 1, title: '2.2 迭代与递归' }] }),
    notesContext: (tab) => tab ? { root: 'D:/obsidian/书库', book: tab.bookId || 'b-epub', index: tab.readerIndex || 0, chapterTitle: '2.2 迭代与递归' } : null,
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
      parent.appendChild(el);
    },
    release(tab) { releasedTabs.push(tab.path); },
  };

  w.eval(readRenderer('document-paths.js'));
  w.eval(readRenderer('text-lines.js'));
  w.eval(readRenderer('navigation-history.js'));
  w.eval(readRenderer('tab-descriptions.js'));
  w.eval(readRenderer('closed-tabs.js'));
  w.eval(readRenderer('editor-panes.js'));
  w.eval(readRenderer('viewer.js'));
  w.eval(readRenderer('reading-space.js'));

  // 0. 先在开发空间打开开发文件，验证后续切空间无损隔离
  await w.Viewer.openFile('D:/dev-proj/main.js');
  await tick(30);
  assert.equal(w.Viewer.openTabs.length, 1);
  assert.equal(w.Viewer.activeTab.path, 'D:/dev-proj/main.js');

  // 1. 切入阅读空间（书架态）：使用真实 #sidebar + #content，不覆盖主工作台；#panel-bookshelf 挂载书库切换器
  spaceMode = 'bookshelf';
  d.body.dataset.appSpace = 'bookshelf';
  w.Viewer.swapWorkspace('bookshelf');
  w.ReadingSpace.enter();
  w.App.renderToolStrip();

  assert.equal(d.body.dataset.readingView, 'shelf', '书架态应设置 data-reading-view="shelf"');
  assert.equal(d.getElementById('viewer').inert, true, '书架视图期间 #viewer 应保持 inert');
  assert.equal(w.Viewer.openTabs.length, 0, '切入阅读空间 workpace 后开发标签不泄露');
  assert.equal(d.querySelector('#sidebar #panel-bookshelf').classList.contains('hidden'), false, '#panel-bookshelf 留在真实 #sidebar 中');
  assert.equal(d.querySelector('#content #bookshelf-main').classList.contains('hidden'), false, '#bookshelf-main 留在真实 #content 中');
  const libSel = d.querySelector('#panel-bookshelf [data-rs-lib-select]');
  assert(libSel, '书库切换卡片应挂载进真实 #panel-bookshelf');
  libSel.value = 'D:/papers';
  libSel.dispatchEvent(new w.Event('change'));
  assert.equal(openedLib, 'D:/papers');
  d.querySelector('#panel-bookshelf [data-rs-lib-trigger]').click();
  assert.equal(d.querySelector('#panel-bookshelf [data-rs-lib-menu]').hidden, false);
  d.querySelectorAll('#panel-bookshelf .rs-lib-menu-item:not(.rs-lib-menu-add)')[0].click();
  assert.equal(openedLib, 'D:/obsidian/书库');
  d.querySelector('#panel-bookshelf [data-rs-lib-add]').click();
  assert.equal(addFolderClicked, 1);

  // 书架态侧栏收起 / 展开恢复
  d.querySelector('#panel-bookshelf [data-rs-rail-collapse]').click();
  assert.equal(sidebarCollapsed, true, '书架态点击收起侧栏应折叠左侧栏');
  d.querySelector('#content > [data-rs-expand]').click();
  assert.equal(sidebarCollapsed, false, '折叠后点击展开侧栏按钮应恢复左侧栏');

  // 2. 打开 EPUB：单书钉死在真实 Viewer #tabbar 最左侧，无关闭按钮，不可关闭，左侧切换为 #panel-reading（默认显示伴读文件目录）
  await w.ReadingSpace.openBook('D:/books/hello_algo.epub');
  await tick(40);
  assert.equal(d.body.dataset.readingView, 'book');
  assert.equal(Boolean(d.getElementById('viewer').inert), false, '进入书籍阅读后必须解除 #viewer inert 锁定');
  assert.equal(Boolean(d.getElementById('tabbar').inert), false, '进入书籍阅读后必须解除 #tabbar inert 锁定');
  const readerPlusCss = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'reader-plus.css'), 'utf8');
  assert(
    readerPlusCss.includes('body[data-app-space="bookshelf"][data-reading-view="book"] #content:has(> #viewer > .reader-view) > #tabbar:not(.split-layout)'),
    'reader-plus.css 必须显式覆盖 reader.css 的 #tabbar 隐藏规则'
  );
  assert.equal(readerMountCalls, 1);
  assert.equal(w.Viewer.openTabs.length, 1);
  assert.equal(w.Viewer.openTabs[0].lockedBook, true, '书籍标签必须标记 lockedBook');
  assert.equal(w.Viewer.openTabs[0].pinned, true, '书籍标签必须 pinned');
  const lockedTabEl = d.querySelector('#tab-scroll .tab.locked-book');
  assert(lockedTabEl, '真实 #tab-scroll 中最左侧必须显示 .locked-book 书籍标签');
  assert.equal(lockedTabEl.querySelector('.tname')?.textContent, 'Hello 算法', '锁定书籍标签应展示干净书名而非原始文件名');
  assert.equal(lockedTabEl.querySelector('.tclose'), null, '固定书籍标签严禁显示 .tclose 关闭按钮');
  assert(d.querySelector('#rs-tabbar-prefix [data-rs-tab-shelf]'), '原生 #tabbar 最左应显示返回书架入口');

  // 尝试关闭锁定书籍必须被拒绝
  const closedLocked = await w.Viewer.closeTab(0);
  assert.equal(closedLocked, false, 'Viewer.closeTab 不得关闭 lockedBook');
  assert.equal(w.Viewer.openTabs.length, 1);

  const panelReading = d.getElementById('panel-reading');
  assert(!panelReading.classList.contains('hidden'), '阅读态 #sidebar 显示 #panel-reading');
  assert.equal(panelReading.querySelector('.rs-book-meta'), null, '阅读侧栏已精简，不再渲染冗余封面信息卡');
  assert.equal(panelReading.querySelector('.rs-comp-dir'), null, '伴读文件树顶栏不再重复显示书籍目录标题');
  assert.equal(panelReading.querySelector('[data-rs-book-title]')?.textContent, 'Hello 算法', '首行书栏顶部紧凑展示书名');
  assert(panelReading.querySelector('[data-rs-comp-filter]'), '伴读文件树头部提供快捷筛选输入框');
  assert(panelReading.querySelector('[data-rs-comp-sort]'), '伴读文件树头部提供排序切换按钮');
  assert.deepEqual(
    [...panelReading.querySelectorAll('.rs-rail-tab:not([hidden])')].map((b) => b.dataset.rsBtab),
    ['files', 'toc', 'notes', 'bookmarks'],
    '左侧阅读侧栏顶部采用文字标签：文件｜目录｜笔记｜书签'
  );
  assert(panelReading.querySelector('.study-file-tree.rs-comp-rail-tree'), '左侧默认直接呈现通用伴读文件目录树');
  assert(panelReading.querySelector('.study-file-row[data-comp-path="index.md"]'), '通用文件树渲染 index.md');
  assert(panelReading.querySelector('.study-file-row[data-comp-path="script.py"]'), '通用文件树支持任意文件扩展名（script.py）');
  assert.equal(panelReading.querySelector('[data-rs-comp-rebind]'), null, '伴读目录已固定绑定，严禁换绑入口');
  assert.equal(d.querySelector('[data-rs-split-toggle]'), null, '不再额外生成重复的左书右伴读按钮，直接复用通用分栏图标');
  panelReading.querySelector('[data-rs-book-collapse]').click();
  assert.equal(sidebarCollapsed, true, '阅读态点击顶部收起侧栏按钮应折叠左侧栏');
  d.querySelector('#content > [data-rs-expand]').click();
  assert.equal(sidebarCollapsed, false, '阅读态点击浮动展开按钮应恢复左侧栏');

  // 切换 TOC 测试折叠与跳转
  panelReading.querySelector('[data-rs-btab="toc"]').click();
  await tick(30);
  assert.equal(panelReading.querySelectorAll('.rs-toc-row').length, 2, '展开嵌套子目录');
  panelReading.querySelector('.rs-toc-caret').click();
  await tick();
  assert.equal(panelReading.querySelectorAll('.rs-toc-row').length, 1, '折叠父节点后隐藏子目录');
  panelReading.querySelector('.rs-toc-caret').click();
  await tick();
  panelReading.querySelectorAll('.rs-toc-btn')[1].click();
  await tick(20);
  assert.equal(jumpedChapter, 1, '点击目录项跳转对应章节');

  // 3. 切回「文件」树，点击 index.md 在真实 Viewer 打开 + 复用 MdEditor 实时预览 + kira-book:// 锚点直跳
  panelReading.querySelector('[data-rs-btab="files"]').click();
  await tick(40);
  panelReading.querySelector('[data-comp-path="index.md"]').click();
  await tick(50);
  assert.equal(w.Viewer.openTabs.length, 2, '打开伴读文件后真实 Viewer 标签数为 2（书籍 + index.md）');
  assert.equal(w.Viewer.openTabs[0].lockedBook, true, '书籍始终保持在最左侧 index 0');
  assert.equal(w.Viewer.activeTab.name, 'index.md');
  assert(d.querySelector('#viewer .cm-editor-mock[data-live="true"]'), 'index.md 应由真实 Viewer 挂载 MdEditor 实时预览');
  // 伴读文件也受保护：closeOthers(companion) 绝不关闭 index 0 书籍
  await w.Viewer.closeOthers();
  assert.equal(w.Viewer.openTabs.length, 2, 'closeOthers 不得关闭锁定书籍');

  // 通过 MdEditor.__openLink 点击 kira-book:// 应触发原文回跳；切回书籍标签后开启左书右伴读零重载
  await w.MdEditor.__openLink('kira-book://b-epub?ch=1&block=2');
  assert.equal(navigatedAnchor, 'kira-book://b-epub?ch=1&block=2', '通用 MdEditor.__openLink 应触发原文回跳');
  w.Viewer.activate(0);
  await tick(20);

  // 独立 AI 伴读按钮：#ai-panel 永远留在 #main 原位
  const aiPanelEl = d.getElementById('ai-panel');
  d.querySelector('[data-rs-ai-toggle]').click();
  assert.equal(readerAiOpen, true);
  assert.equal(aiPanelEl.parentElement.id, 'main', '#ai-panel 必须永远留在 #main 原位');
  d.querySelector('[data-rs-ai-toggle]').click();
  assert.equal(readerAiOpen, false);

  // 4. 复用原生「分栏」一键开关按钮开启 EditorPanes 分屏 + 分栏 pill 排最前 + 即使从伴读标签发起分栏也保持左栏仅放书籍 + 静默同步不标脏
  const mountsBeforeSplit = readerMountCalls;
  const splitBtn = d.querySelector('#tab-common-actions [data-shortcut-action="editor-split-horizontal"]');
  assert(splitBtn, '顶栏必须提供带文字的「分栏」切换按钮');
  assert(splitBtn.textContent.includes('分栏'), '分栏按钮应包含清晰「分栏」文案');
  assert(splitBtn.classList.contains('rs-workbench-pill'), '分栏按钮应复用与闪卡/小窗/AI伴读统一的 .rs-workbench-pill 样式');
  assert.equal(
    d.querySelector('#tab-common-actions .rs-workbench-pill'),
    splitBtn,
    '分栏按钮应位于右侧功能药丸最前端'
  );
  assert.equal(splitBtn.getAttribute('aria-pressed'), 'false', '未分栏时 aria-pressed 应为 false');
  splitBtn.click();
  await tick(60);
  assert.equal(w.ReadingSpace.isSplitMode(), true, '点击「分栏」应启动真实 EditorPanes 分屏');
  assert.equal(w.Viewer.getPaneCount(), 2);
  const panes = d.querySelectorAll('#editor-panes > .editor-pane');
  assert.equal(panes.length, 2, '原生 #editor-panes 应渲染左右两栏');
  assert.equal(panes[0].querySelectorAll('.editor-pane-tabs .tab').length, 1, '左栏页签栏只能有唯一的书籍标签');
  assert(panes[0].querySelector('.editor-pane-tabs .tab.locked-book'), '左栏唯一标签必须是锁定书籍');
  assert.equal(panes[1].querySelectorAll('.editor-pane-tabs .tab').length >= 1, true, '伴读标签统一归属右栏');
  assert.equal(w.Viewer.moveTabToPane(w.Viewer.openTabs[1], 0), false, '禁止把非书标签移动进左书栏');
  assert.equal(d.querySelectorAll('#editor-panes .editor-pane-actions').length, 1, '分屏顶栏只保留一套拆分/全屏按钮（位于右侧主控组），绝不在两栏重复出现');
  assert.equal(panes[0].querySelector('.editor-pane-actions'), null, '左侧分屏头部不得重复挂载 .editor-pane-actions');
  assert(panes[1].querySelector('.editor-pane-actions'), '右侧分屏头部应承载唯一的一组通用分屏/全屏按钮');
  assert.equal(d.querySelector('#editor-panes [data-shortcut-action="editor-unsplit"]'), null, '顶栏不再额外出现独立合并按钮，由高亮分栏按钮一键开关');
  const activeSplitHeaderBtn = panes[1].querySelector('.pane-tab-actions .rs-workbench-pill[data-shortcut-action="editor-split-horizontal"]');
  assert.equal(activeSplitHeaderBtn?.getAttribute('aria-pressed'), 'true', '已分栏时右栏最前方的分栏药丸应高亮');
  assert.equal(panes[0].querySelector('.editor-pane-close')?.hidden, true, '左侧锁定书籍分栏不得显示关闭组 ×');
  assert.equal(panes[1].querySelector('.editor-pane-close')?.hidden, false, '右侧伴读分栏保留关闭组 ×');
  assert.equal(panes[0].querySelector('.reader-view')?.textContent, 'EPUB:Hello 算法', '左栏保持书籍正文');
  assert.equal(readerMountCalls, mountsBeforeSplit, '开启原生分屏零重载原书');
  assert(panes[1].querySelector('.cm-editor-mock'), '右栏自动挂载当前伴读文件 index.md');

  // 在伴读笔记已有内容时触发外部静默追加，右侧 MdEditor 应静默同步且不标脏
  await w.myIDE.reader.companionAppendExcerpt('D:/obsidian/书库', 'b-epub', { note: 'AI 精讲补充结论' });
  await w.ReadingSpace.notifyCompanionUpdated('index.md');
  await tick(40);
  const indexTab = w.Viewer.openTabs.find((t) => t.name === 'index.md');
  assert(indexTab.content.includes('AI 精讲补充结论'), 'notifyCompanionUpdated 应同步写入 Viewer 内存正文');
  assert.equal(indexTab.dirty, false, '外部静默同步后 index.md 不得被误标为未保存 dirty');

  // 分屏态下点击左侧通用文件树中 .drawio 与 .py：自动打开在右侧伴读栏，绝不顶掉左侧书籍
  panelReading.querySelector('[data-comp-path="概念图.drawio"]').click();
  await tick(50);
  assert(panes[1].querySelector('.drawio-editor-mock'), '分屏态点击 .drawio 应在右侧挂载通用 Drawio 编辑器');
  assert.equal(panes[0].querySelector('.reader-view')?.textContent, 'EPUB:Hello 算法', '左侧书籍必须完好保留');

  panelReading.querySelector('[data-comp-path="script.py"]').click();
  await tick(50);
  assert(panes[1].querySelector('.code-editor-mock'), '分屏态点击任意代码文件 .py 应在右侧挂载通用 CodeEditor');

  // 5. 通用 Modal.prompt 新建任意文件 + #ctx-menu 重命名 + 回收站删除联动关闭标签
  promptQueue.push('第2章笔记');
  panelReading.querySelector('[data-rs-comp-new-folder]').click();
  await tick(50);
  assert(companionFolders.has('第2章笔记'), '应在伴读目录创建子目录');

  promptQueue.push('随想');
  panelReading.querySelector('[data-rs-comp-new-file]').click();
  await tick(60);
  assert(diskFiles[normKey(COMP_DIR + '/第2章笔记/随想.md')] !== undefined, '无后缀默认 .md 并支持子目录建文件');
  assert.equal(modalPromptCalls, 2);

  const moreBtn = panelReading.querySelector('[data-rs-comp-item-more="第2章笔记/随想.md"]');
  assert(moreBtn);
  moreBtn.click();
  await tick();
  const ctxMenu = d.getElementById('ctx-menu');
  assert(!ctxMenu.classList.contains('hidden'));
  assert(ctxMenu.querySelector('.ctx-item.with-icon .ctx-item-ic svg.ic'), '伴读右键菜单必须复用开发树 SVG 图标规范');
  assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(ctxMenu.textContent), false, '伴读右键菜单禁止出现 emoji');
  promptQueue.push('精读总结.md');
  const renItem = [...ctxMenu.querySelectorAll('.ctx-item')].find((el) => el.textContent.includes('重命名'));
  assert(renItem);
  renItem.click();
  await tick(60);
  assert(diskFiles[normKey(COMP_DIR + '/第2章笔记/精读总结.md')] !== undefined);
  assert.equal(diskFiles[normKey(COMP_DIR + '/第2章笔记/随想.md')], undefined);

  // 快捷筛选输入可过滤树节点，清空后还原
  const filterInput = panelReading.querySelector('[data-rs-comp-filter]');
  filterInput.value = '精读总结';
  filterInput.dispatchEvent(new w.Event('input', { bubbles: true }));
  await tick();
  assert(panelReading.querySelector('[data-comp-path="第2章笔记/精读总结.md"]'));
  assert.equal(panelReading.querySelector('[data-comp-path="script.py"]'), null);
  filterInput.value = '';
  filterInput.dispatchEvent(new w.Event('input', { bubbles: true }));
  await tick();

  // 删除精读总结.md -> 走「移到系统回收站」trashPlan/trashCommit 移入回收站并自动关闭其 Viewer 标签
  const moreAfterRen = panelReading.querySelector('[data-rs-comp-item-more="第2章笔记/精读总结.md"]');
  moreAfterRen.click();
  await tick();
  const delItem = [...ctxMenu.querySelectorAll('.ctx-item')].find((el) => el.textContent.includes('移到系统回收站'));
  assert(delItem);
  delItem.click();
  await tick(60);
  assert.equal(modalConfirmCalls, 1);
  assert(trashPlans.some((p) => p.includes('精读总结.md')), '删除文件优先走回收站 trashPlan/trashCommit');
  assert.equal(w.Viewer.openTabs.some((t) => t.name === '精读总结.md'), false, '删除文件后已打开的伴读标签应同步关闭');

  // 再次点击高亮的「分栏」按钮直接合并回单栏并保留书籍激活；再验证点击右侧组 × 也能合并回单栏看书
  const activeSplitBtn = d.querySelector('#editor-panes [data-shortcut-action="editor-split-horizontal"]');
  assert(activeSplitBtn, '分屏顶栏应显示高亮的分栏切换按钮');
  activeSplitBtn.click();
  await tick(40);
  assert.equal(w.ReadingSpace.isSplitMode(), false, '再次点击高亮分栏按钮应合并回单栏');
  assert.equal(d.getElementById('editor-panes'), null, '退出分屏后还原单栏 #viewer');
  assert.equal(w.Viewer.activeTab?.lockedBook, true, '合栏后回到单栏看书');

  d.querySelector('#tab-common-actions [data-shortcut-action="editor-split-horizontal"]').click();
  await tick(40);
  assert.equal(w.ReadingSpace.isSplitMode(), true);
  d.querySelectorAll('#editor-panes > .editor-pane')[1].querySelector('.editor-pane-close').click();
  await tick(40);
  assert.equal(w.ReadingSpace.isSplitMode(), false, '点击右侧伴读栏关闭组 × 应合栏回到单栏看书');
  assert.equal(w.Viewer.activeTab?.lockedBook, true);

  // 从伴读标签 index.md 激活态直接点分栏：左栏依然只显示书籍标签，所有伴读标签归右栏
  const idxAfterCollapse = w.Viewer.openTabs.findIndex((t) => t.name === 'index.md');
  assert(idxAfterCollapse >= 1);
  w.Viewer.activate(idxAfterCollapse);
  await tick(20);
  assert.equal(w.Viewer.activeTab?.name, 'index.md');
  d.querySelector('#tab-common-actions [data-shortcut-action="editor-split-horizontal"]').click();
  await tick(50);
  const splitFromCompPanes = d.querySelectorAll('#editor-panes > .editor-pane');
  assert.equal(splitFromCompPanes.length, 2);
  assert.equal(splitFromCompPanes[0].querySelectorAll('.editor-pane-tabs .tab').length, 1, '从伴读发起分栏时左栏仍只放唯一书籍标签');
  assert(splitFromCompPanes[0].querySelector('.editor-pane-tabs .tab.locked-book'));
  assert(splitFromCompPanes[1].querySelector('.cm-editor-mock'), '右栏承载当前激活的伴读文件');
  splitFromCompPanes[1].querySelector('.editor-pane-close').click();
  await tick(40);
  assert.equal(w.ReadingSpace.isSplitMode(), false);

  // 轻量闪卡与术语浮层开关且无开发占位字眼
  d.querySelector('[data-rs-study-toggle]').click();
  await tick(50);
  assert.equal(d.querySelector('#reading-space .rs-study-overlay').hidden, false);
  d.querySelector('#reading-space [data-rs-study-close]').click();
  assert.equal(d.querySelector('#reading-space .rs-study-overlay').hidden, true);

  // 6. 单书替换约束 + 切换回开发空间零丢失：
  //    打开第二本 PDF 时自动释放旧 EPUB 与其全部伴读标签，并把 PDF 钉在最左
  await w.ReadingSpace.openBook('D:/books/dict.pdf');
  await tick(40);
  assert.equal(pdfMountCalls, 1);
  assert.deepEqual(releasedTabs, ['D:/books/hello_algo.epub'], '切换新书必须释放上一本旧书资源');
  assert.equal(w.Viewer.openTabs.length, 1, '仅保留新书的唯一置顶标签，旧书伴读标签已自动清空');
  assert.equal(w.Viewer.openTabs[0].path, 'D:/books/dict.pdf');
  assert.equal(w.Viewer.openTabs[0].lockedBook, true);
  assert.equal(panelReading.querySelector('[data-rs-btab="thumbs"]').hidden, false, 'PDF 应自动显现缩略图页签');

  // 返回书架再切回当前 PDF 零重载，并验证重新进书后 inert 解除
  w.ReadingSpace.showShelf();
  assert.equal(w.ReadingSpace.activeTab(), null);
  assert.equal(d.getElementById('viewer').inert, true);
  await w.ReadingSpace.openBook('D:/books/dict.pdf');
  assert.equal(pdfMountCalls, 1, '回到已打开 PDF 零重载');
  assert.equal(Boolean(d.getElementById('viewer').inert), false, '再次打开书籍必须保持 #viewer 可交互');
  assert.equal(Boolean(d.getElementById('tabbar').inert), false, '再次打开书籍必须保持 #tabbar 可交互');
  assert(d.querySelector('#rs-tabbar-prefix [data-rs-tab-shelf]'), '书架返回同书后必须恢复 [书架] 前缀按钮');
  assert(d.querySelector('[data-rs-study-toggle]'), '书架返回同书后必须恢复 [闪卡/术语] 按钮');
  assert(d.querySelector('[data-rs-pip-toggle]'), '书架返回同书后必须恢复 [视频小窗] 按钮');
  assert(d.querySelector('[data-shortcut-action="editor-split-horizontal"].rs-workbench-pill'), '书架返回同书后必须恢复 [分栏] 药丸按钮');
  const reopenedAiBtn = d.querySelector('[data-rs-ai-toggle]');
  assert(reopenedAiBtn && reopenedAiBtn.querySelector('.ai-toggle-arrow'), '书架返回同书后必须恢复带方向箭头的 [AI 伴读] 按钮');
  w.ReadingSpace.leave();
  w.ReadingSpace.enter();
  assert.equal(Boolean(d.getElementById('viewer').inert), false, '重新进入有打开书籍的阅读空间不得把 #viewer 锁死为 inert');

  // 切到伴读文件再切回 PDF：previewDispose 不得提前销毁已打开 PDF；离开阅读空间必须清理 #rs-tabbar-prefix
  panelReading.querySelector('[data-rs-btab="files"]').click();
  await tick(30);
  const pdfShellEl = w.Viewer.openTabs[0].pdfShell;
  panelReading.querySelector('[data-comp-path="index.md"]').click();
  await tick(40);
  assert.notEqual(pdfShellEl.dataset.disposed, '1', '切去伴读标签时不得销毁已缓存 PDF 实例');
  w.Viewer.activate(0);
  await tick(30);
  assert.equal(pdfMountCalls, 1, '从伴读标签切回 PDF 零重载');
  // 切换另一本书时真正销毁旧 PDF 实例
  await w.ReadingSpace.openBook('D:/books/hello_algo.epub');
  await tick(40);
  assert.equal(pdfShellEl.dataset.disposed, '1', '切换新书必须彻底释放上一本 PDF 实例');

  // 切回开发空间：清理 #rs-tabbar-prefix，开发文件 D:/dev-proj/main.js 完好无损
  w.ReadingSpace.leave();
  assert.equal(d.getElementById('rs-tabbar-prefix').hidden, true, '离开阅读空间必须隐藏 #rs-tabbar-prefix');
  spaceMode = 'dev';
  delete d.body.dataset.appSpace;
  w.Viewer.swapWorkspace('dev');
  w.App.renderToolStrip();
  assert.equal(w.Viewer.openTabs.length, 1, '切回开发空间保留原有开发标签');
  assert.equal(w.Viewer.openTabs[0].path, 'D:/dev-proj/main.js');
  assert(d.querySelector('#sidebar #panel-bookshelf'));
  assert(d.querySelector('#content #bookshelf-main'));

  dom.window.close();

  // 7. AI 伴读隔离核心断言（按书独立会话键、显式划词选区锁不被异步覆盖、多轮追问不丢书籍上下文）
  {
    const aiDom = new JSDOM(readRenderer('index.html'), { url: 'https://ai-reader-isolation.test/', runScripts: 'outside-only', pretendToBeVisual: true });
    const aw = aiDom.window;
    aw.document.body.dataset.appSpace = 'bookshelf';
    aw.document.getElementById('ai-panel').classList.remove('hidden');
    let curSpace = 'bookshelf';
    let curBookId = 'book-alpha';
    let curBookPath = 'D:/solo/alpha.md';
    let aiShown = true;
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
      getBookshelfRoot: () => '',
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
        stream: async () => ({ ok: true, status: 'completed', complete: true, finishReason: 'stop', text: '测试回复' }),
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

    const keyBookA = aw.AiPanel.getSessionKey();
    assert(keyBookA.includes(':reader:book-alpha:standard'), '阅读空间应按书隔离会话键: ' + keyBookA);
    curBookId = 'book-beta';
    curBookPath = 'D:/solo/beta.md';
    const keyBookB = aw.AiPanel.getSessionKey();
    assert(keyBookB.includes(':reader:book-beta:standard'), '切书后会话键必须隔离: ' + keyBookB);
    assert.notEqual(keyBookA, keyBookB);

    curSpace = 'dev';
    aw.AiPanel.onPageChange?.();
    const keyDev = aw.AiPanel.getSessionKey();
    assert(!keyDev.includes(':reader:'));
    assert.equal(aw.AiPanel.isDshScopeMismatch(), false);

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
    assert.equal(aw.AiPanel.isReaderSelectionLocked(), true);
    const overwritten = aw.AiPanel.syncReaderContext({
      bookTitle: '算法导论',
      chapterTitle: '第 1 章',
      excerpt: 'ASYNC_SCROLL_EXCERPT_SHOULD_NOT_OVERWRITE',
      bookPath: curBookPath,
      force: false,
    });
    assert.equal(overwritten, false);
    const chipTooltip = aw.document.querySelector('.ai-ctx-chip.is-reader-ctx')?.title || '';
    assert(chipTooltip.includes('EXPLICIT_USER_SELECTION_SENTINEL'));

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
    assert(firstUser && String(firstUser.content).includes('MULTI_TURN_BOOK_CONTEXT_SENTINEL'));

    aiDom.window.close();
  }

  console.log('PASS 阅读空间融入主工作台（真实 Viewer + EditorPanes + 单书钉死 + 通用文件树 + 三空间隔离 + AI 隔离）全部通过');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
