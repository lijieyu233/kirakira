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
    'index.md': '---\ntitle: "Hello 算法"\n---\n\n# 伴读笔记\n\n[定位原文 · 2.2 迭代与递归](kira-book://b-epub?ch=1&block=2)\n',
  };

  w.App = {
    getSpaceMode: () => spaceMode,
    getBookshelfLibraries: () => [{ path: 'D:/obsidian/书库' }, { path: 'D:/papers' }],
    getBookshelfRoot: () => 'D:/obsidian/书库',
    openBookshelfLibrary: (p) => { openedLib = p; },
    openBookshelfFolder: () => { addFolderClicked++; },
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
        files: Object.keys(companionFiles).map((k) => ({
          name: k,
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
      }),
      companionWriteFile: async (_r, _b, rel, content) => {
        companionFiles[rel] = content;
        return { ok: true, relPath: rel, size: content.length };
      },
      companionCreateFile: async (_r, _b, name, tpl, content) => {
        const rel = name.endsWith('.md') || name.endsWith('.drawio') ? name : name + (tpl === 'drawio' ? '.drawio' : '.md');
        companionFiles[rel] = content || '# ' + rel;
        return { ok: true, relPath: rel, content: companionFiles[rel] };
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

  // 3. 展开右侧三合一抽屉：伴读目录预览 + 点击 kira-book:// 锚点回跳 + AI 伴读收纳 + 闪卡术语
  rs.querySelector('[data-rs-drawer-toggle]').click();
  await tick(60);
  assert.equal(rs.querySelector('.rs-drawer').hidden, false, '点击伴读按钮展开右侧抽屉');
  const anchorLink = rs.querySelector('a[data-book-anchor]');
  assert(anchorLink, 'index.md 富预览中应渲染 kira-book:// 原文回跳锚点');
  anchorLink.click();
  assert.equal(navigatedAnchor, 'kira-book://b-epub?ch=1&block=2', '点击锚点触发原文回跳');

  // 切到 AI 伴读 Tab：收纳全局 #ai-panel；切到闪卡与术语 Tab：归还 #ai-panel 且无开发占位字眼
  rs.querySelector('[data-rs-dtab="ai"]').click();
  await tick();
  assert(rs.querySelector('.rs-drawer-ai-slot #ai-panel'), 'AI 伴读 Tab 应收纳 #ai-panel');
  rs.querySelector('[data-rs-dtab="glossary"]').click();
  await tick();
  assert(!rs.querySelector('.rs-drawer-ai-slot #ai-panel'), '切离 AI Tab 后归还 #ai-panel');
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
  console.log('PASS 阅读空间 V2（多书标签栏 / 三合一伴读抽屉 / 锚点回跳 / 嵌套目录 / DOM 还原）全部通过');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
