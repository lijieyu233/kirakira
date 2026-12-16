// reading-space.js —— KiraKira 阅读空间 V2（多书标签栏 + 伴读目录树/闪卡双 Tab 抽屉 + 原生独立 AI 伴读栏 + 大屏伴读标签页 + DOCX 直读）
// 书架态：左侧书库卡片+分类导航 | 右侧清爽书架网格
// 阅读态：顶部多书与伴读大屏标签栏（最多12个） | 左侧目录/笔记/书签 | 中央沉浸正文或大屏伴读 | 右侧伴读抽屉 | 最右侧独立 AI 伴读栏
window.ReadingSpace = (() => {
  const RAIL_WIDTH_KEY = 'myide-reading-rail-width:v1';
  const RAIL_COLLAPSED_KEY = 'myide-reading-rail-collapsed:v1';
  const DRAWER_WIDTH_KEY = 'myide-reading-drawer-width:v1';
  const COMP_TREE_VISIBLE_KEY = 'myide-reading-comp-tree:v1';
  const MAX_OPEN_TABS = 12;
  const normalize = (p) => String(p || '').replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  const escHtml = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  let rootEl = null;
  let initialized = false;
  let active = false;
  let viewMode = 'shelf'; // 'shelf' | 'book'
  let bookTab = 'toc'; // 'toc' | 'notes' | 'bookmarks'
  let railCollapsed = false;
  let railPinned = true;
  let railWidth = 252;
  let drawerOpen = false;
  let drawerTab = 'companion'; // 'companion' | 'glossary'
  let drawerWidth = 460;
  let studySubTab = 'flashcards'; // 'flashcards' | 'glossary'
  const flashcardState = {
    bookKey: '',
    cards: [],
    stats: null,
    dueCards: [],
    previews: {},
    query: '',
    reviewing: false,
    reviewIndex: 0,
    flipped: false,
    creating: false,
    editingId: null,
    draft: null,
  };
  const glossaryState = {
    bookKey: '',
    terms: [],
    query: '',
    creating: false,
    editingTerm: null,
    draft: null,
  };
  let thumbObserver = null;
  try {
    const sw = Number(localStorage.getItem(RAIL_WIDTH_KEY));
    if (Number.isFinite(sw) && sw >= 200 && sw <= 420) railWidth = sw;
    if (localStorage.getItem(RAIL_COLLAPSED_KEY) === '1') railCollapsed = true;
    const dw = Number(localStorage.getItem(DRAWER_WIDTH_KEY));
    if (Number.isFinite(dw) && dw >= 320 && dw <= 640) drawerWidth = dw;
  } catch {}

  const openTabs = [];
  let currentBook = null;
  let bookSeq = 1;
  const collapsedTocNodes = new Set();

  // 伴读目录状态（按当前书籍上下文实时加载，持久 DOM 局部更新，杜绝丢光标与丢字）
  const compState = {
    bookKey: '',
    ctx: null,
    binding: null,
    files: [],
    folders: [],
    tree: [],
    activeFile: 'index.md',
    selectedFolder: '',
    collapsedDirs: new Set(),
    treeVisible: true,
    fileContent: '',
    fileVersion: null,
    fileExt: '.md',
    fmRaw: '',
    fmPairs: [],
    fmExpanded: false,
    mdMode: 'preview', // 'preview' | 'edit' | 'split'
    dirty: false,
    saving: false,
    savePromise: null,
    saveTimer: null,
    loadSeq: 0,
    inlineOp: null, // { mode, parentDir, targetRelPath, targetType, initialValue }
    pendingDelete: null, // { relPath, type }
    moreMenuOpen: false,
    dom: null,
  };
  try {
    if (localStorage.getItem(COMP_TREE_VISIBLE_KEY) === '0') compState.treeVisible = false;
  } catch {}

  let railEl = null;
  let resizerEl = null;
  let shelfRailWrap = null;
  let bookRailWrap = null;
  let railShelfSlot = null;
  let bookMetaEl = null;
  let bookPanelBodyEl = null;
  let libSelectEl = null;
  let libTriggerEl = null;
  let libLabelEl = null;
  let libMenuEl = null;
  let tabbarEl = null;
  let tabListEl = null;
  let shelfStageSlot = null;
  let bookStageSlot = null;
  let drawerEl = null;
  let drawerResizerEl = null;
  let drawerBodyEl = null;
  let drawerToggleBtn = null;
  let aiToggleBtn = null;

  let origPanelParent = null;
  let origPanelNext = null;
  let origHostParent = null;
  let origHostNext = null;

  function getEffectiveBook(tab = currentBook) {
    if (!tab) return null;
    if (tab.isCompanionTab) {
      if (tab.sourceBook && openTabs.includes(tab.sourceBook)) return tab.sourceBook;
      return tab.sourceBook || openTabs.find((t) => !t.isCompanionTab) || null;
    }
    return tab;
  }

  function isActive() {
    return active && window.App?.getSpaceMode?.() === 'bookshelf';
  }

  function activeTab() {
    return active && viewMode === 'book' ? currentBook : null;
  }

  function formatBadgeOf(file) {
    const ext = String(file || '').split('.').pop().toLowerCase();
    if (ext === 'markdown' || ext === 'md') return 'MD';
    if (ext === 'docx') return 'DOCX';
    if (ext === 'pdf') return 'PDF';
    if (ext === 'epub') return 'EPUB';
    if (ext === 'mobi') return 'MOBI';
    if (ext === 'azw3') return 'AZW3';
    if (ext === 'cbr') return 'CBR';
    if (ext === 'cbz' || ext === 'zip') return 'CBZ';
    return 'TXT';
  }

  function ensureInit() {
    if (initialized) return !!rootEl;
    rootEl = document.getElementById('reading-space');
    if (!rootEl) return false;
    initialized = true;

    rootEl.innerHTML =
      '<div class="rs-workspace">' +
        '<aside class="rs-rail" aria-label="阅读侧栏">' +
          // 1. 书架模式侧栏
          '<div class="rs-rail-shelf-wrap">' +
            '<div class="rs-lib-card">' +
              '<span class="rs-lib-icon" aria-hidden="true"><svg class="ic" viewBox="0 0 16 16"><path d="M8 3.5C5.8 2.1 3.5 2 1.5 2.8v10C3.6 12 5.8 12.2 8 13.5c2.2-1.3 4.4-1.5 6.5-.7v-10C12.5 2 10.2 2.1 8 3.5zM8 3.5v10"/></svg></span>' +
              '<button type="button" class="rs-lib-trigger" data-rs-lib-trigger aria-haspopup="menu" aria-expanded="false">' +
                '<span class="rs-lib-label" data-rs-lib-label>书库</span>' +
                '<svg class="ic rs-lib-caret" viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg>' +
              '</button>' +
              '<select class="rs-lib-select" data-rs-lib-select aria-label="切换书库" hidden></select>' +
              '<button type="button" class="rs-icon-btn" data-rs-lib-add title="添加本地书库目录" aria-label="添加书库"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg></button>' +
              '<button type="button" class="rs-icon-btn" data-rs-rail-collapse title="收起侧栏" aria-label="收起侧栏"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg></button>' +
              '<div class="rs-lib-menu" data-rs-lib-menu role="menu" aria-label="切换书库" hidden></div>' +
            '</div>' +
            '<div class="rs-rail-shelf"></div>' +
          '</div>' +
          // 2. 阅读模式侧栏
          '<div class="rs-rail-book-wrap" hidden>' +
            '<div class="rs-book-rail-head">' +
              '<button type="button" class="rs-icon-btn" data-rs-book-collapse title="收起侧栏" aria-label="收起侧栏"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg></button>' +
              '<span class="rs-spacer"></span>' +
              '<button type="button" class="rs-icon-btn" data-rs-book-search title="全书搜索 (Ctrl+F)" aria-label="全书搜索"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.4"/><path d="M10.5 10.5l3 3"/></svg></button>' +
              '<button type="button" class="rs-icon-btn active" data-rs-book-pin title="固定侧栏" aria-label="固定侧栏" aria-pressed="true"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 2.5h5l-.8 4.2 2.3 2v1.3H4V8.7l2.3-2zM8 10v4"/></svg></button>' +
            '</div>' +
            '<div class="rs-book-meta"></div>' +
            '<div class="rs-book-panel-body"></div>' +
            '<div class="rs-book-rail-foot" role="tablist" aria-label="书籍导航">' +
              '<button type="button" class="rs-foot-tab active" data-rs-btab="toc" role="tab" title="目录" aria-label="目录"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 4.2h10.4M2.8 8h10.4M2.8 11.8h6.4"/></svg></button>' +
              '<button type="button" class="rs-foot-tab" data-rs-btab="thumbs" role="tab" title="页面缩略图" aria-label="页面缩略图" hidden><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="2.2" width="4.8" height="4.8" rx="1"/><rect x="9" y="2.2" width="4.8" height="4.8" rx="1"/><rect x="2.2" y="9" width="4.8" height="4.8" rx="1"/><rect x="9" y="9" width="4.8" height="4.8" rx="1"/></svg></button>' +
              '<button type="button" class="rs-foot-tab" data-rs-btab="notes" role="tab" title="笔记与摘录" aria-label="笔记与摘录"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2.2" width="10" height="11.6" rx="1.4"/><path d="M5.5 5.6h5M5.5 8.2h5M5.5 10.8h3"/></svg></button>' +
              '<button type="button" class="rs-foot-tab" data-rs-btab="bookmarks" role="tab" title="书签" aria-label="书签"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 2.4h7.6v11.2L8 10.6l-3.8 3z"/></svg></button>' +
            '</div>' +
          '</div>' +
        '</aside>' +
        '<div class="rs-resizer" role="separator" aria-orientation="vertical" title="拖动调整侧栏宽度"></div>' +
        '<div class="rs-stage">' +
          '<button type="button" class="rs-floating-expand" data-rs-expand hidden title="展开侧栏" aria-label="展开侧栏"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg></button>' +
          // 顶部极轻多书标签栏（仅在已打开书籍时呈现）
          '<div class="rs-tabbar" role="tablist" aria-label="已打开书籍" hidden>' +
            '<button type="button" class="rs-tab-shelf-btn" data-rs-tab-shelf title="返回书架" aria-label="返回书架">' +
              '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3h2.8v10H3zM6.6 3h2.8v10H6.6zM10.4 3.4l2.7-.6 1.2 9.8-2.7.5z"/></svg>' +
              '<span>书架</span>' +
            '</button>' +
            '<div class="rs-tab-list" data-rs-tab-list></div>' +
            '<div class="rs-tabbar-right">' +
              '<button type="button" class="rs-pip-toggle-btn" data-rs-pip-toggle aria-expanded="false" title="打开可拖拽悬浮视频小窗（支持 B 站 BV 号 / URL 与时间戳记笔记）">' +
                '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="3" width="12.4" height="10" rx="1.6"/><path d="M6.6 6.1L10.3 8 6.6 9.9z"/></svg>' +
                '<span>视频小窗</span>' +
              '</button>' +
              '<button type="button" class="rs-drawer-toggle-btn" data-rs-drawer-toggle aria-expanded="false" title="展开右侧伴读抽屉（伴读目录 / 闪卡与术语）">' +
                '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M10 2.5v11"/></svg>' +
                '<span>伴读</span>' +
              '</button>' +
              '<button type="button" class="rs-ai-toggle-btn" data-rs-ai-toggle aria-expanded="false" title="展开/收起独立 AI 伴读栏 (Alt+1)">' +
                '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l1.4 4.1L13.5 7.5l-4.1 1.4L8 13l-1.4-4.1L2.5 7.5l4.1-1.4z"/></svg>' +
                '<span>AI 伴读</span>' +
              '</button>' +
            '</div>' +
          '</div>' +
          // 主体区：左侧正文 + 右侧可折叠双 Tab 伴读抽屉
          '<div class="rs-body-split">' +
            '<div class="rs-main-col">' +
              '<div class="rs-pane-shelf"></div>' +
              '<div class="rs-pane-book" hidden></div>' +
            '</div>' +
            '<div class="rs-drawer-resizer" role="separator" aria-orientation="vertical" title="拖动调整伴读抽屉宽度" hidden></div>' +
            '<aside class="rs-drawer" aria-label="阅读伴读抽屉" hidden>' +
              '<div class="rs-drawer-head">' +
                '<div class="rs-drawer-tabs" role="tablist" aria-label="伴读抽屉标签">' +
                  '<button type="button" class="rs-drawer-tab active" data-rs-dtab="companion" role="tab" aria-selected="true">伴读目录</button>' +
                  '<button type="button" class="rs-drawer-tab" data-rs-dtab="glossary" role="tab" aria-selected="false">闪卡与术语</button>' +
                '</div>' +
                '<button type="button" class="rs-icon-btn" data-rs-drawer-close title="收起伴读抽屉" aria-label="收起伴读抽屉"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg></button>' +
              '</div>' +
              '<div class="rs-drawer-body" data-rs-drawer-body></div>' +
            '</aside>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="rs-pip-shell" data-rs-pip-shell hidden>' +
        '<div class="rs-pip-header" data-rs-pip-drag title="按住拖动小窗位置">' +
          '<div class="rs-pip-title-group">' +
            '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="3" width="12.4" height="10" rx="1.6"/><path d="M6.6 6.1L10.3 8 6.6 9.9z"/></svg>' +
            '<span class="rs-pip-title" data-rs-pip-title>视频小窗</span>' +
          '</div>' +
          '<div class="rs-pip-actions">' +
            '<button type="button" class="rs-pip-act-btn is-ts" data-rs-pip-timestamp title="记录当前视频时间戳到伴读笔记 index.md"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 4.8V8l2.2 1.4"/></svg><span>记时间戳</span></button>' +
            '<button type="button" class="rs-pip-act-btn" data-rs-pip-urlbar-toggle title="切换视频地址栏" aria-label="切换视频地址栏"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.6 9.4l2.8-2.8M5.2 10.8a2.5 2.5 0 0 1 0-3.5l1.3-1.3a2.5 2.5 0 0 1 3.5 0M10.8 5.2a2.5 2.5 0 0 1 0 3.5L9.5 10a2.5 2.5 0 0 1-3.5 0"/></svg></button>' +
            '<button type="button" class="rs-pip-act-btn" data-rs-pip-min title="最小化 / 还原" aria-label="最小化"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 10.5h9"/></svg></button>' +
            '<button type="button" class="rs-pip-act-btn is-close" data-rs-pip-close title="关闭并销毁视频小窗" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/></svg></button>' +
          '</div>' +
        '</div>' +
        '<div class="rs-pip-bar" data-rs-pip-bar>' +
          '<input type="text" class="rs-pip-input" data-rs-pip-input placeholder="输入 B 站 BV 号或视频链接，回车打开…" spellcheck="false" autocomplete="off"/>' +
          '<button type="button" class="rs-pip-go-btn" data-rs-pip-go>打开</button>' +
        '</div>' +
        '<div class="rs-pip-stage" data-rs-pip-stage>' +
          '<div class="rs-pip-empty" data-rs-pip-empty>输入 B 站 BV 号或视频链接，即可边读边看并一键记时间戳入笔记</div>' +
        '</div>' +
        '<div class="rs-pip-resize" data-rs-pip-resize title="拖动调整小窗大小" aria-hidden="true"></div>' +
      '</div>';

    railEl = rootEl.querySelector('.rs-rail');
    resizerEl = rootEl.querySelector('.rs-resizer');
    shelfRailWrap = rootEl.querySelector('.rs-rail-shelf-wrap');
    bookRailWrap = rootEl.querySelector('.rs-rail-book-wrap');
    railShelfSlot = rootEl.querySelector('.rs-rail-shelf');
    bookMetaEl = rootEl.querySelector('.rs-book-meta');
    bookPanelBodyEl = rootEl.querySelector('.rs-book-panel-body');
    libSelectEl = rootEl.querySelector('[data-rs-lib-select]');
    libTriggerEl = rootEl.querySelector('[data-rs-lib-trigger]');
    libLabelEl = rootEl.querySelector('[data-rs-lib-label]');
    libMenuEl = rootEl.querySelector('[data-rs-lib-menu]');
    tabbarEl = rootEl.querySelector('.rs-tabbar');
    tabListEl = rootEl.querySelector('[data-rs-tab-list]');
    shelfStageSlot = rootEl.querySelector('.rs-pane-shelf');
    bookStageSlot = rootEl.querySelector('.rs-pane-book');
    drawerEl = rootEl.querySelector('.rs-drawer');
    drawerResizerEl = rootEl.querySelector('.rs-drawer-resizer');
    drawerBodyEl = rootEl.querySelector('[data-rs-drawer-body]');
    drawerToggleBtn = rootEl.querySelector('[data-rs-drawer-toggle]');
    aiToggleBtn = rootEl.querySelector('[data-rs-ai-toggle]');
    initPipVideoUi();

    const closeLibMenu = () => {
      if (libMenuEl) libMenuEl.hidden = true;
      if (libTriggerEl) libTriggerEl.setAttribute('aria-expanded', 'false');
    };
    libTriggerEl.onclick = (e) => {
      e.stopPropagation();
      const willOpen = libMenuEl.hidden;
      if (willOpen) refreshLibraries();
      libMenuEl.hidden = !willOpen;
      libTriggerEl.setAttribute('aria-expanded', String(willOpen));
    };
    document.addEventListener('pointerdown', (e) => {
      if (libMenuEl && !libMenuEl.hidden && !rootEl.querySelector('.rs-lib-card')?.contains(e.target)) closeLibMenu();
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && libMenuEl && !libMenuEl.hidden) closeLibMenu();
    }, true);
    window.addEventListener('blur', () => {
      if (libMenuEl && !libMenuEl.hidden) closeLibMenu();
    });

    libSelectEl.onchange = () => {
      if (libSelectEl.value) void window.App?.openBookshelfLibrary?.(libSelectEl.value);
    };
    rootEl.querySelector('[data-rs-lib-add]').onclick = () => { void window.App?.openBookshelfFolder?.(); };
    rootEl.querySelector('[data-rs-rail-collapse]').onclick = () => setRailCollapsed(true);
    rootEl.querySelector('[data-rs-book-collapse]').onclick = () => setRailCollapsed(true);
    rootEl.querySelector('[data-rs-expand]').onclick = () => setRailCollapsed(false);
    rootEl.querySelector('[data-rs-tab-shelf]').onclick = () => showShelf();
    drawerToggleBtn.onclick = () => toggleCompanionDrawer();
    if (aiToggleBtn) {
      aiToggleBtn.onclick = () => {
        window.App?.toggleAi?.();
      };
    }
    rootEl.querySelector('[data-rs-drawer-close]').onclick = () => setDrawerOpen(false);

    rootEl.querySelectorAll('[data-rs-dtab]').forEach((btn) => {
      btn.onclick = () => {
        const next = btn.dataset.rsDtab;
        if (!['companion', 'glossary'].includes(next)) return;
        drawerTab = next;
        drawerOpen = true;
        syncUi();
        void renderDrawerContent();
      };
    });

    const pinBtn = rootEl.querySelector('[data-rs-book-pin]');
    pinBtn.onclick = () => {
      railPinned = !railPinned;
      pinBtn.classList.toggle('active', railPinned);
      pinBtn.setAttribute('aria-pressed', String(railPinned));
    };

    rootEl.querySelector('[data-rs-book-search]').onclick = () => {
      if (!currentBook) return;
      const target = bookStageSlot.querySelector('.pdf-reader-shell, .reader-view');
      if (target) {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
      }
    };

    rootEl.querySelectorAll('[data-rs-btab]').forEach((btn) => {
      btn.onclick = () => {
        bookTab = btn.dataset.rsBtab;
        syncBookRailTabs();
        void renderBookRailContent();
      };
    });

    // 左侧侧栏拖拽调宽
    resizerEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || railCollapsed) return;
      e.preventDefault();
      resizerEl.classList.add('dragging');
      const startX = e.clientX;
      const startW = railWidth;
      const onMove = (ev) => {
        railWidth = Math.max(200, Math.min(420, Math.round(startW + (ev.clientX - startX))));
        railEl.style.width = railWidth + 'px';
      };
      const onUp = () => {
        resizerEl.classList.remove('dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        try { localStorage.setItem(RAIL_WIDTH_KEY, String(railWidth)); } catch {}
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    // 右侧三合一抽屉拖拽调宽（320~640px）
    drawerResizerEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !drawerOpen) return;
      e.preventDefault();
      drawerResizerEl.classList.add('dragging');
      const startX = e.clientX;
      const startW = drawerWidth;
      const onMove = (ev) => {
        drawerWidth = Math.max(320, Math.min(640, Math.round(startW - (ev.clientX - startX))));
        drawerEl.style.width = drawerWidth + 'px';
      };
      const onUp = () => {
        drawerResizerEl.classList.remove('dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        try { localStorage.setItem(DRAWER_WIDTH_KEY, String(drawerWidth)); } catch {}
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    railShelfSlot.addEventListener('click', (e) => {
      if (e.target.closest('button') && viewMode !== 'shelf') showShelf();
    });

    syncUi();
    return true;
  }

  function setRailCollapsed(next) {
    railCollapsed = !!next;
    try { localStorage.setItem(RAIL_COLLAPSED_KEY, railCollapsed ? '1' : '0'); } catch {}
    syncUi();
  }

  function adoptBookshelfDom() {
    if (!ensureInit()) return;
    const panel = document.getElementById('panel-bookshelf');
    if (panel && panel.parentElement !== railShelfSlot) {
      origPanelParent = panel.parentElement;
      origPanelNext = panel.nextSibling;
      panel.classList.remove('hidden');
      railShelfSlot.appendChild(panel);
    }
    const host = document.getElementById('bookshelf-main');
    if (host && host.parentElement !== shelfStageSlot) {
      origHostParent = host.parentElement;
      origHostNext = host.nextSibling;
      shelfStageSlot.appendChild(host);
    }
  }

  function restoreBookshelfDom() {
    const panel = document.getElementById('panel-bookshelf');
    if (panel && origPanelParent && panel.parentElement === railShelfSlot) {
      panel.classList.add('hidden');
      if (origPanelNext && origPanelNext.parentElement === origPanelParent) origPanelParent.insertBefore(panel, origPanelNext);
      else origPanelParent.appendChild(panel);
    }
    const host = document.getElementById('bookshelf-main');
    if (host && origHostParent && host.parentElement === shelfStageSlot) {
      if (origHostNext && origHostNext.parentElement === origHostParent) origHostParent.insertBefore(host, origHostNext);
      else origHostParent.appendChild(host);
    }
  }

  function mountAiQuickBar() {
    const bar = document.getElementById('ai-reader-quickbar');
    if (!bar) return;
    if (!isActive()) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    void renderAiQuickBar(bar, {
      onRunTemplate: (tpl) => runPromptTemplateOnCurrentBook(tpl),
    });
  }

  function syncAiButtonState(isOpen) {
    const on = Boolean(isOpen);
    if (aiToggleBtn) {
      aiToggleBtn.classList.toggle('active', on);
      aiToggleBtn.setAttribute('aria-expanded', String(on));
    }
    if (on && isActive()) {
      mountAiQuickBar();
      if (viewMode === 'book' && getEffectiveBook()) {
        scheduleReaderContextSync(null, { immediate: true });
      }
    }
  }

  function refreshLibraries() {
    if (!initialized || !libSelectEl) return;
    const libs = window.App?.getBookshelfLibraries?.() || [];
    const activeRoot = window.App?.getBookshelfRoot?.() || window.Reader?.workspaceInfo?.()?.root || '';
    const seen = new Set();
    const list = [];
    for (const item of libs) {
      const p = typeof item === 'string' ? item : item?.path;
      if (!p) continue;
      const k = normalize(p);
      if (seen.has(k)) continue;
      seen.add(k);
      list.push(p);
    }
    if (activeRoot && !seen.has(normalize(activeRoot))) list.unshift(activeRoot);
    libSelectEl.replaceChildren();
    if (libMenuEl) libMenuEl.replaceChildren();
    const activeNorm = normalize(activeRoot);
    let currentLabel = '未选择书库';
    if (!list.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '未选择书库';
      libSelectEl.appendChild(opt);
    } else {
      for (const p of list) {
        const name = p.split(/[\\/]/).filter(Boolean).pop() || p;
        const isCur = activeNorm ? normalize(p) === activeNorm : p === list[0];
        if (isCur) currentLabel = name;
        const opt = document.createElement('option');
        opt.value = p;
        opt.textContent = name;
        opt.title = p;
        libSelectEl.appendChild(opt);
        if (libMenuEl) {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'rs-lib-menu-item' + (isCur ? ' active' : '');
          item.setAttribute('role', 'menuitemradio');
          item.setAttribute('aria-checked', String(isCur));
          item.title = p;
          const lbl = document.createElement('span');
          lbl.className = 'rs-lib-menu-name';
          lbl.textContent = name;
          const chk = document.createElement('span');
          chk.className = 'rs-lib-menu-chk';
          chk.textContent = isCur ? '✓' : '';
          item.append(lbl, chk);
          item.onclick = () => {
            libMenuEl.hidden = true;
            libTriggerEl?.setAttribute('aria-expanded', 'false');
            libSelectEl.value = p;
            if (libLabelEl) libLabelEl.textContent = name;
            void window.App?.openBookshelfLibrary?.(p);
          };
          libMenuEl.appendChild(item);
        }
      }
      if (activeRoot) libSelectEl.value = list.find((p) => normalize(p) === activeNorm) || list[0];
    }
    if (libLabelEl) {
      libLabelEl.textContent = currentLabel;
      libLabelEl.title = activeRoot || currentLabel;
    }
    if (libMenuEl) {
      const sep = document.createElement('div');
      sep.className = 'rs-lib-menu-sep';
      const addItem = document.createElement('button');
      addItem.type = 'button';
      addItem.className = 'rs-lib-menu-item rs-lib-menu-add';
      addItem.textContent = '+ 添加本地书库目录…';
      addItem.onclick = () => {
        libMenuEl.hidden = true;
        libTriggerEl?.setAttribute('aria-expanded', 'false');
        void window.App?.openBookshelfFolder?.();
      };
      libMenuEl.append(sep, addItem);
    }
  }

  function renderTabbar() {
    if (!tabbarEl || !tabListEl) return;
    const hasTabs = openTabs.length > 0;
    tabbarEl.hidden = !hasTabs;
    if (!hasTabs) return;
    const shelfBtn = tabbarEl.querySelector('[data-rs-tab-shelf]');
    if (shelfBtn) {
      shelfBtn.classList.toggle('active', viewMode === 'shelf');
      shelfBtn.setAttribute('aria-selected', String(viewMode === 'shelf'));
    }
    tabListEl.replaceChildren();
    for (const tab of openTabs) {
      const isCur = viewMode === 'book' && currentBook === tab;
      const pill = document.createElement('div');
      pill.className = 'rs-tab-item' + (isCur ? ' active' : '');
      pill.dataset.rsTabPath = tab.path;
      pill.setAttribute('role', 'tab');
      pill.setAttribute('aria-selected', String(isCur));
      pill.title = tab.title || tab.name;

      const badge = document.createElement('span');
      badge.className = 'rs-tab-badge';
      badge.dataset.fmt = tab.format;
      badge.textContent = tab.format;

      const label = document.createElement('span');
      label.className = 'rs-tab-title';
      label.textContent = tab.readerInfo?.title || tab.title || tab.name;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'rs-tab-close';
      closeBtn.setAttribute('aria-label', '关闭标签 ' + (tab.title || tab.name));
      closeBtn.title = '关闭标签';
      closeBtn.textContent = '×';
      closeBtn.onclick = (e) => {
        e.stopPropagation();
        void closeBook(tab.path);
      };

      pill.onclick = () => {
        void activateTab(tab);
      };
      pill.append(badge, label, closeBtn);
      tabListEl.append(pill);
    }
    if (drawerToggleBtn) {
      drawerToggleBtn.hidden = viewMode !== 'book';
      drawerToggleBtn.classList.toggle('active', drawerOpen && viewMode === 'book');
      drawerToggleBtn.setAttribute('aria-expanded', String(drawerOpen && viewMode === 'book'));
    }
    if (aiToggleBtn) {
      const aiOn = typeof window.App?.isAiVisible === 'function' ? window.App.isAiVisible() : false;
      aiToggleBtn.classList.toggle('active', aiOn);
      aiToggleBtn.setAttribute('aria-expanded', String(aiOn));
    }
  }

  function renderBookMeta() {
    if (!bookMetaEl) return;
    bookMetaEl.replaceChildren();
    const effBook = getEffectiveBook();
    if (!effBook) return;
    const libRec = (window.Reader?.library?.(true) || []).find((b) => normalize(b.path) === normalize(effBook.path));
    const title = effBook.readerInfo?.title || libRec?.title || effBook.title || effBook.name;
    const author = effBook.readerInfo?.author || libRec?.author || (effBook.isPdf ? 'PDF 文档' : effBook.isDocx ? 'Word 文档' : '');
    const coverUrl = libRec?.coverUrl || window.ReaderPlus?.getCachedPdfCover?.(effBook.path) || '';

    const coverBox = document.createElement('div');
    coverBox.className = 'rs-meta-cover';
    const applyMetaCover = (url) => {
      if (!url || !coverBox.isConnected) return;
      const img = document.createElement('img');
      img.src = url;
      img.alt = title;
      coverBox.replaceChildren(img);
    };
    if (coverUrl) {
      applyMetaCover(coverUrl);
    } else {
      coverBox.textContent = [...String(title || '书')][0] || '书';
      const asyncCover = effBook.isPdf
        ? window.ReaderPlus?.getPdfCoverThumb?.(effBook.path)
        : (libRec?.id ? window.Reader?.getBookCover?.(libRec.id) : null);
      if (asyncCover?.then) asyncCover.then(applyMetaCover).catch(() => {});
    }
    const info = document.createElement('div');
    info.className = 'rs-meta-info';
    const tEl = document.createElement('div');
    tEl.className = 'rs-meta-title';
    tEl.textContent = title;
    tEl.title = title;
    const aEl = document.createElement('div');
    aEl.className = 'rs-meta-author';
    aEl.textContent = author || (effBook.isPdf ? 'PDF' : effBook.isDocx ? 'DOCX' : '电子书');
    info.append(tEl, aEl);
    bookMetaEl.append(coverBox, info);
  }

  function renderCollapsibleTree(nodesList, currentIdx, onJump, unitPrefix = '', keyPrefix = '') {
    const wrap = document.createElement('div');
    wrap.className = 'rs-toc-tree';
    const build = (items, depth, pathKey) => {
      const frag = document.createDocumentFragment();
      items.forEach((item, i) => {
        const nodeKey = `${pathKey}/${i}`;
        const children = item.children || item.items || [];
        const hasKids = children.length > 0;
        const idx = Number.isSafeInteger(item.index) ? item.index : (Number.isSafeInteger(item.pageIndex) ? item.pageIndex : null);
        const isCurrent = idx != null && idx === currentIdx;
        const isCollapsed = collapsedTocNodes.has(nodeKey);

        const row = document.createElement('div');
        row.className = 'rs-toc-row' + (isCurrent ? ' active' : '');
        row.style.paddingLeft = (8 + depth * 14) + 'px';

        if (hasKids) {
          const caret = document.createElement('button');
          caret.type = 'button';
          caret.className = 'rs-toc-caret' + (isCollapsed ? ' is-collapsed' : '');
          caret.textContent = isCollapsed ? '▸' : '▾';
          caret.onclick = (e) => {
            e.stopPropagation();
            if (collapsedTocNodes.has(nodeKey)) collapsedTocNodes.delete(nodeKey);
            else collapsedTocNodes.add(nodeKey);
            void renderBookRailContent();
          };
          row.append(caret);
        } else {
          const sp = document.createElement('span');
          sp.className = 'rs-toc-spacer';
          row.append(sp);
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rs-toc-btn';
        const lbl = document.createElement('span');
        lbl.className = 'rs-toc-label';
        lbl.textContent = item.title;
        lbl.title = item.title;
        btn.append(lbl);
        if (idx != null) {
          const num = document.createElement('span');
          num.className = 'rs-toc-num';
          num.textContent = unitPrefix + (idx + 1);
          btn.append(num);
          btn.onclick = () => {
            onJump(idx);
            if (!railPinned) setRailCollapsed(true);
          };
        } else {
          btn.disabled = true;
        }
        row.append(btn);
        frag.append(row);

        if (hasKids && !isCollapsed) {
          frag.append(build(children, depth + 1, nodeKey));
        }
      });
      return frag;
    };
    wrap.append(build(nodesList, 0, keyPrefix));
    return wrap;
  }

  function syncBookRailTabs() {
    if (!initialized) return;
    const effBook = getEffectiveBook();
    const isPdf = Boolean(effBook?.isPdf);
    if (!isPdf && bookTab === 'thumbs') bookTab = 'toc';
    rootEl.querySelectorAll('[data-rs-btab]').forEach((b) => {
      if (b.dataset.rsBtab === 'thumbs') b.hidden = !isPdf;
      const on = b.dataset.rsBtab === bookTab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
  }

  async function renderBookRailContent() {
    if (!bookPanelBodyEl) return;
    if (thumbObserver) { thumbObserver.disconnect(); thumbObserver = null; }
    bookPanelBodyEl.replaceChildren();
    const effBook = getEffectiveBook();
    if (!effBook) {
      bookPanelBodyEl.innerHTML = '<div class="rs-outline-empty">打开书籍后此处显示目录、笔记与书签</div>';
      return;
    }
    renderBookMeta();

    if (bookTab === 'thumbs' && effBook.isPdf) {
      const pdfApi = effBook.domEl?.__pdfApi;
      const st = window.Reader?.getPdfState?.(effBook.path) || { index: 0, total: 0 };
      const total = pdfApi?.getTotalPages?.() || st.total || 0;
      const curIdx = pdfApi?.getCurrentPage?.() ?? st.index ?? 0;
      if (!total) {
        bookPanelBodyEl.innerHTML = '<div class="rs-outline-empty">正在载入 PDF 页面缩略图…</div>';
        return;
      }
      const head = document.createElement('div');
      head.className = 'rs-thumb-head';
      head.textContent = `共 ${total} 页 · 当前第 ${curIdx + 1} 页`;
      const grid = document.createElement('div');
      grid.className = 'rs-pdf-thumb-grid';
      grid.setAttribute('role', 'listbox');
      grid.setAttribute('aria-label', 'PDF 页面缩略图');

      const renderThumbCard = (card) => {
        if (!card.isConnected || card.dataset.rendered === '1') return;
        card.dataset.rendered = '1';
        const pgIdx = Number(card.dataset.thumbPage);
        const canvas = card.querySelector('canvas');
        if (canvas && pdfApi?.renderPageThumbnail) {
          void pdfApi.renderPageThumbnail(pgIdx, canvas, 112).then((ok) => {
            if (ok && card.isConnected) card.classList.add('is-loaded');
          }).catch(() => {});
        }
      };

      if (typeof IntersectionObserver === 'function') {
        thumbObserver = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              thumbObserver?.unobserve(entry.target);
              renderThumbCard(entry.target);
            }
          }
        }, { root: bookPanelBodyEl, rootMargin: '240px 0px' });
      }

      const frag = document.createDocumentFragment();
      for (let i = 0; i < total; i++) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'rs-pdf-thumb-card' + (i === curIdx ? ' active' : '');
        card.dataset.thumbPage = String(i);
        card.setAttribute('role', 'option');
        card.setAttribute('aria-selected', String(i === curIdx));
        card.title = `跳至第 ${i + 1} 页`;
        const canvasWrap = document.createElement('div');
        canvasWrap.className = 'rs-pdf-thumb-canvas-wrap';
        const cv = document.createElement('canvas');
        cv.className = 'rs-pdf-thumb-canvas';
        cv.width = 112;
        cv.height = 146;
        canvasWrap.append(cv);
        const num = document.createElement('span');
        num.className = 'rs-pdf-thumb-num';
        num.textContent = String(i + 1);
        card.append(canvasWrap, num);
        card.onclick = () => {
          window.Reader?.gotoPdfPage?.(currentBook.path, i);
          grid.querySelectorAll('.rs-pdf-thumb-card').forEach((el) => {
            const on = Number(el.dataset.thumbPage) === i;
            el.classList.toggle('active', on);
            el.setAttribute('aria-selected', String(on));
          });
          head.textContent = `共 ${total} 页 · 当前第 ${i + 1} 页`;
        };
        frag.append(card);
        if (thumbObserver) thumbObserver.observe(card);
        else if (i < 12) renderThumbCard(card);
      }
      grid.append(frag);
      bookPanelBodyEl.append(head, grid);
      const activeCard = grid.querySelector('.rs-pdf-thumb-card.active');
      if (activeCard) {
        renderThumbCard(activeCard);
        requestAnimationFrame(() => { if (activeCard.isConnected) activeCard.scrollIntoView?.({ block: 'nearest' }); });
      }
      return;
    }

    if (bookTab === 'toc') {
      const jumpToSource = (fn) => {
        if (currentBook !== effBook) {
          void activateTab(effBook).then(() => fn());
        } else {
          fn();
        }
      };
      if (effBook.isPdf) {
        const st = window.Reader?.getPdfState?.(effBook.path) || { index: 0, total: 0 };
        const toc = window.Reader?.getPdfOutline?.(effBook.path) || [];
        if (toc.length) {
          bookPanelBodyEl.append(renderCollapsibleTree(toc, st.index, (idx) => jumpToSource(() => window.Reader?.gotoPdfPage?.(effBook.path, idx)), '', effBook.path));
        } else {
          const total = st.total || 0;
          const hint = document.createElement('div');
          hint.className = 'rs-toc-current-pill';
          hint.textContent = total ? `当前位置 · 第 ${st.index + 1} / ${total} 页` : `当前位置 · 第 ${st.index + 1} 页`;
          bookPanelBodyEl.append(hint);
          if (total > 0) {
            const step = total > 200 ? Math.ceil(total / 40) : total > 60 ? 5 : 1;
            const list = [];
            for (let i = 0; i < total; i += step) list.push({ title: `第 ${i + 1} 页`, index: i, children: [] });
            bookPanelBodyEl.append(renderCollapsibleTree(list, st.index, (idx) => jumpToSource(() => window.Reader?.gotoPdfPage?.(effBook.path, idx)), 'P', effBook.path + ':pg'));
          }
        }
      } else if (effBook.isDocx) {
        const st = window.Reader?.getDocxState?.(effBook.path) || { index: 0, total: 0 };
        const headings = window.Reader?.getDocxOutline?.(effBook.path) || [];
        if (headings.length) {
          const list = headings.map((h, i) => ({ title: h.text || h.title || `第 ${i + 1} 节`, index: i, children: [] }));
          bookPanelBodyEl.append(renderCollapsibleTree(list, st.index, (idx) => jumpToSource(() => window.Reader?.gotoDocxHeading?.(effBook.path, idx)), '', effBook.path + ':docx'));
        } else {
          bookPanelBodyEl.innerHTML = '<div class="rs-outline-empty">当前 Word 文档未检测到多级标题大纲</div>';
        }
      } else {
        const info = effBook.readerInfo;
        if (!info) {
          bookPanelBodyEl.innerHTML = '<div class="rs-outline-empty">正在读取目录…</div>';
          return;
        }
        const curIdx = effBook.readerIndex || 0;
        const tree = Array.isArray(info.tocTree) && info.tocTree.length
          ? info.tocTree
          : (info.chapters || []).map((c, i) => ({ title: c.title, index: i, children: [] }));
        bookPanelBodyEl.append(renderCollapsibleTree(tree, curIdx, (idx) => jumpToSource(() => { void window.Reader?.goto?.(idx); }), '', effBook.path));
      }
      return;
    }

    if (bookTab === 'bookmarks') {
      const head = document.createElement('div');
      head.className = 'rs-sub-actions';
      const addBm = document.createElement('button');
      addBm.type = 'button';
      addBm.className = 'rs-sub-btn';
      addBm.textContent = '+ 添加当前位置书签';
      addBm.onclick = () => {
        try {
          if (currentBook.isPdf) {
            const st = window.Reader?.getPdfState?.(currentBook.path);
            window.Reader?.addPdfBookmark?.(currentBook.path, st?.index || 0);
          } else if (currentBook.isDocx) {
            const st = window.Reader?.getDocxState?.(currentBook.path);
            window.Reader?.addDocxBookmark?.(currentBook.path, st?.index || 0);
          } else {
            window.Reader?.bookmark?.();
          }
          void renderBookRailContent();
        } catch (err) { window.MI?.toast?.(err.message, 'err'); }
      };
      head.append(addBm);
      bookPanelBodyEl.append(head);

      let marks = [];
      if (effBook.isPdf) {
        marks = window.Reader?.getPdfState?.(effBook.path)?.bookmarks || [];
      } else if (effBook.isDocx) {
        marks = window.Reader?.getDocxState?.(effBook.path)?.bookmarks || [];
      } else {
        try { marks = window.Reader?.state?.()?.bookmarks || []; } catch { marks = []; }
      }
      if (!marks.length) {
        const empty = document.createElement('div');
        empty.className = 'rs-outline-empty';
        empty.textContent = '暂无书签';
        bookPanelBodyEl.append(empty);
        return;
      }
      for (const bm of marks) {
        const row = document.createElement('div');
        row.className = 'rs-bm-row';
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'rs-toc-btn';
        go.textContent = bm.title || `第 ${(bm.index || 0) + 1} 节`;
        go.onclick = () => {
          if (currentBook.isPdf) window.Reader?.gotoPdfPage?.(currentBook.path, bm.index);
          else if (currentBook.isDocx) window.Reader?.gotoDocxHeading?.(currentBook.path, bm.index);
          else void window.Reader?.goto?.(bm.index, bm.anchor || null);
        };
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'rs-icon-btn';
        del.textContent = '×';
        del.title = '删除书签';
        del.onclick = () => {
          if (currentBook.isPdf) window.Reader?.removePdfBookmark?.(currentBook.path, bm.id);
          else if (currentBook.isDocx) window.Reader?.removeDocxBookmark?.(currentBook.path, bm.id);
          else window.Reader?.bookmark?.(true, bm.id);
          void renderBookRailContent();
        };
        row.append(go, del);
        bookPanelBodyEl.append(row);
      }
      return;
    }

    if (bookTab === 'notes') {
      const ctx = window.Reader?.notesContext?.(currentBook);
      const head = document.createElement('div');
      head.className = 'rs-sub-actions';
      const openCompBtn = document.createElement('button');
      openCompBtn.type = 'button';
      openCompBtn.className = 'rs-sub-btn';
      openCompBtn.textContent = '打开伴读笔记';
      openCompBtn.onclick = () => openCompanionDrawer('companion', 'index.md');
      const expBtn = document.createElement('button');
      expBtn.type = 'button';
      expBtn.className = 'rs-sub-btn';
      expBtn.textContent = '导出 Obsidian MD';
      head.append(openCompBtn, expBtn);
      bookPanelBodyEl.append(head);

      if (!ctx || !window.myIDE?.reader?.notesRead) {
        const empty = document.createElement('div');
        empty.className = 'rs-outline-empty';
        empty.textContent = '将书籍放入书库后可在此管理本书所有高亮与笔记';
        bookPanelBodyEl.append(empty);
        return;
      }
      const res = await window.myIDE.reader.notesRead(ctx.root, ctx.book);
      if (!bookPanelBodyEl.isConnected || bookTab !== 'notes') return;
      const list = res?.ok && Array.isArray(res.notes) ? res.notes : [];
      expBtn.onclick = () => {
        void window.ReaderPlus?.exportNotesMarkdown?.({ title: currentBook.title || currentBook.name, format: currentBook.format }, list);
      };
      if (!list.length) {
        const empty = document.createElement('div');
        empty.className = 'rs-outline-empty';
        empty.textContent = '划选正文高亮或写下笔记后，会同步展示在这里';
        bookPanelBodyEl.append(empty);
        return;
      }
      for (const n of list) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'rs-note-card';
        const loc = document.createElement('div');
        loc.className = 'rs-note-loc';
        loc.textContent = n.source?.chapterTitle || `第 ${(n.source?.index || 0) + 1} 节`;
        card.append(loc);
        if (n.quote) {
          const q = document.createElement('div');
          q.className = 'rs-note-quote';
          q.textContent = n.quote.slice(0, 120);
          card.append(q);
        }
        if (n.body) {
          const b = document.createElement('div');
          b.className = 'rs-note-body';
          b.textContent = n.body.slice(0, 160);
          card.append(b);
        }
        card.onclick = () => {
          if (currentBook.isPdf) window.Reader?.gotoPdfPage?.(currentBook.path, n.source?.index || 0);
          else if (currentBook.isDocx) window.Reader?.gotoDocxHeading?.(currentBook.path, n.source?.index || 0);
          else void window.Reader?.goto?.(n.source?.index || 0, n.source?.anchor || null);
        };
        bookPanelBodyEl.append(card);
      }
    }
  }

  // ---------- DOCX 阅读器壳层（复用 docx-preview + 大纲 + 缩放 + 深浅主题 + 划词联动） ----------
  function mountDocxBook(file, tab) {
    const shell = document.createElement('section');
    shell.className = 'rs-docx-shell';
    shell.dataset.docxPath = file;
    const isAppLight = !!(window.Theme?.isLight?.() || document.body?.classList?.contains('theme-light-family'));
    let docxTheme = isAppLight ? 'paper' : 'dark';
    let scale = 1;
    let headings = [];
    let activeHeadingIdx = 0;
    let disposed = false;

    const toolbar = document.createElement('div');
    toolbar.className = 'reader-toolbar rs-docx-toolbar';
    const mkBtn = (label, onClick, cls = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'reader-button ' + cls;
      b.textContent = label;
      b.onclick = () => onClick();
      return b;
    };
    const titleEl = document.createElement('strong');
    titleEl.textContent = tab.title || tab.name;
    titleEl.title = tab.title || tab.name;

    const zoomOut = mkBtn('−', () => applyZoom(scale - 0.1), 'reader-secondary');
    zoomOut.title = '缩小正文';
    const zoomVal = mkBtn('100%', () => applyZoom(1), 'reader-secondary');
    zoomVal.title = '重置为 100%';
    const zoomIn = mkBtn('+', () => applyZoom(scale + 0.1), 'reader-secondary');
    zoomIn.title = '放大正文';
    const themeBtn = mkBtn(docxTheme === 'dark' ? '深色' : '纸张', () => {
      docxTheme = docxTheme === 'dark' ? 'paper' : 'dark';
      applyDocxTheme();
    }, 'reader-secondary');
    themeBtn.title = '切换纸张 / 深色阅读底色';
    const bmBtn = mkBtn('书签', () => {
      try {
        window.Reader?.addDocxBookmark?.(file, activeHeadingIdx);
        window.MI?.toast?.('已添加书签');
      } catch (e) { window.MI?.toast?.(e.message, 'err'); }
    }, 'reader-secondary');

    toolbar.append(
      mkBtn('书架', () => showShelf()),
      mkBtn('目录', () => showOutline('toc')),
      titleEl,
      zoomOut, zoomVal, zoomIn, themeBtn, bmBtn
    );

    const scroll = document.createElement('div');
    scroll.className = 'rs-docx-scroll';
    const bodyEl = document.createElement('div');
    bodyEl.className = 'rs-docx-body';
    bodyEl.innerHTML = '<div class="rs-loading">正在解析 Word 文档…</div>';
    scroll.append(bodyEl);

    const selPop = document.createElement('div');
    selPop.className = 'rs-docx-sel-pop';
    selPop.hidden = true;
    selPop.setAttribute('role', 'toolbar');

    const foot = document.createElement('div');
    foot.className = 'reader-footer rs-docx-footer';
    const footPos = document.createElement('span');
    footPos.className = 'reader-foot-pos';
    footPos.textContent = 'DOCX 文档';
    foot.append(footPos);

    shell.append(toolbar, scroll, selPop, foot);

    const applyDocxTheme = () => {
      shell.dataset.docxTheme = docxTheme;
      themeBtn.textContent = docxTheme === 'dark' ? '深色' : '纸张';
    };
    const applyZoom = (next) => {
      scale = Math.round(Math.max(0.6, Math.min(2.2, next)) * 100) / 100;
      bodyEl.style.zoom = String(scale);
      zoomVal.textContent = Math.round(scale * 100) + '%';
    };
    applyDocxTheme();

    const extractHeadings = () => {
      const out = [];
      const seen = new Set();
      const nodes = bodyEl.querySelectorAll('section.docx h1, section.docx h2, section.docx h3, section.docx h4, section.docx p');
      for (const el of nodes) {
        if (el.closest('table, header, footer')) continue;
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!text || text.length > 80) continue;
        const tag = el.tagName;
        const cls = String(el.className || '');
        let level = 0;
        if (/^H([1-4])$/.test(tag)) level = Number(tag[1]);
        else if (/(?:^|\s)docx[_-]?(?:heading|h)([1-4])\b/i.test(cls)) level = Number(RegExp.$1);
        else if (/(?:^|\s)docx_([1-4])\b/i.test(cls)) level = Number(RegExp.$1);
        else {
          const span = el.querySelector('span') || el;
          const cs = window.getComputedStyle ? getComputedStyle(span) : null;
          const fs = cs ? parseFloat(cs.fontSize) || 0 : 0;
          const fw = cs ? parseInt(cs.fontWeight, 10) || 400 : 400;
          if (fs >= 19) level = 1;
          else if (fs >= 15.5 && fw >= 600) level = 2;
        }
        if (!level) continue;
        const k = level + ':' + text;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ el, text, title: text, level });
        if (out.length >= 100) break;
      }
      return out;
    };

    const gotoHeading = (idx) => {
      if (!headings.length) return;
      const clamped = Math.max(0, Math.min(headings.length - 1, idx));
      activeHeadingIdx = clamped;
      const target = headings[clamped]?.el;
      if (target) {
        target.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
        target.classList.remove('rp-anchor-pulse');
        void target.offsetWidth;
        target.classList.add('rp-anchor-pulse');
        setTimeout(() => { if (target.isConnected) target.classList.remove('rp-anchor-pulse'); }, 2200);
      }
      footPos.textContent = `${clamped + 1} / ${headings.length} · ${headings[clamped]?.text || ''}`;
      window.Reader?.syncDocxProgress?.(file, clamped, headings.length, { block: clamped, fraction: 0 });
    };
    shell.__docxGoto = gotoHeading;
    shell.__docxGetText = () => (bodyEl.innerText || bodyEl.textContent || '').trim();

    // 滚动进度追踪
    let scrollTimer = null;
    const onScroll = () => {
      selPop.hidden = true;
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        if (disposed || !scroll.isConnected) return;
        const max = Math.max(1, scroll.scrollHeight - scroll.clientHeight);
        const frac = Math.max(0, Math.min(1, scroll.scrollTop / max));
        if (headings.length) {
          const topEdge = scroll.getBoundingClientRect().top + 80;
          let best = 0;
          for (let i = 0; i < headings.length; i++) {
            const r = headings[i].el?.getBoundingClientRect?.();
            if (r && r.top <= topEdge) best = i;
            else if (r && r.top > topEdge) break;
          }
          activeHeadingIdx = best;
          footPos.textContent = `${best + 1} / ${headings.length} · ${headings[best]?.text || ''}`;
        } else {
          footPos.textContent = `DOCX · ${Math.round(frac * 100)}%`;
        }
        window.Reader?.syncDocxProgress?.(file, activeHeadingIdx, headings.length || 1, { block: activeHeadingIdx, fraction: frac });
      }, 220);
    };
    scroll.addEventListener('scroll', onScroll, { passive: true });

    // 划词联动：记入伴读 / 问 AI / 复制
    let pickedText = '';
    const onSelectionUp = () => {
      if (disposed) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) { selPop.hidden = true; return; }
      const range = sel.getRangeAt(0);
      if (!bodyEl.contains(range.startContainer) || !bodyEl.contains(range.endContainer)) { selPop.hidden = true; return; }
      const txt = sel.toString().trim();
      if (!txt) { selPop.hidden = true; return; }
      pickedText = txt.slice(0, 4000);
      selPop.replaceChildren();
      const addPopBtn = (lbl, fn) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'reader-button';
        b.textContent = lbl;
        b.onpointerdown = (e) => e.preventDefault();
        b.onclick = () => { selPop.hidden = true; void fn(); };
        selPop.append(b);
      };
      addPopBtn('记入伴读', async () => {
        const ctx = window.Reader?.notesContext?.(tab);
        if (!ctx || !window.myIDE?.reader?.companionAppendExcerpt) {
          window.MI?.toast?.('请将文档放入书库工作区后再写入伴读笔记', 'err');
          return;
        }
        await flushCompanionSave();
        const chTitle = headings[activeHeadingIdx]?.text || tab.title || 'Word 文档';
        const res = await window.myIDE.reader.companionAppendExcerpt(ctx.root, ctx.book, {
          quote: pickedText,
          chapterTitle: chTitle,
          ch: activeHeadingIdx,
        });
        if (res?.ok) {
          openCompanionDrawer('companion', 'index.md');
          window.MI?.toast?.('已带锚点记入 index.md');
        } else {
          window.MI?.toast?.(res?.error || '写入失败', 'err');
        }
      });
      addPopBtn('✦ 问 AI', () => {
        window.AiPanel?.askWithReaderContext?.({
          prompt: `请结合上下文深入解析这段内容：\n\n「${pickedText.slice(0, 800)}」`,
          bookTitle: tab.title || tab.name,
          chapterTitle: headings[activeHeadingIdx]?.text || 'Word 文档',
          excerpt: pickedText,
          bookPath: file,
          autoSend: true,
        });
      });
      addPopBtn('复制', () => {
        window.myIDE?.clip?.copy?.(pickedText);
      });
      const r = range.getBoundingClientRect();
      const sRect = shell.getBoundingClientRect();
      selPop.hidden = false;
      const pw = selPop.offsetWidth || 210;
      selPop.style.left = Math.max(8, Math.min(sRect.width - pw - 8, r.left - sRect.left + (r.width - pw) / 2)) + 'px';
      selPop.style.top = Math.max(44, r.top - sRect.top - 38) + 'px';
    };
    bodyEl.addEventListener('pointerup', () => requestAnimationFrame(onSelectionUp));

    // 异步读取并渲染 DOCX
    (async () => {
      try {
        if (!window.myIDE?.fs?.readBuffer) throw Error('当前环境不支持读取二进制文档');
        const res = await window.myIDE.fs.readBuffer(file);
        if (disposed) return;
        if (!res || res.error || !res.buffer) throw Error(res?.error || '文档读取失败');
        const bytes = res.buffer instanceof Uint8Array
          ? res.buffer
          : new Uint8Array(res.buffer.buffer || res.buffer, res.buffer.byteOffset || 0, res.buffer.byteLength ?? res.buffer.length);
        if (window.VendorLoader) await window.VendorLoader.load('docx');
        if (!window.docxPreview?.renderAsync) throw Error('docx-preview 渲染库未加载');
        if (disposed) return;
        bodyEl.replaceChildren();
        await window.docxPreview.renderAsync(bytes, bodyEl, null, {
          className: 'docx',
          inWrapper: true,
          breakPages: true,
          ignoreLastRenderedPageBreak: true,
          useBase64URL: true,
        });
        if (disposed) return;
        headings = extractHeadings();
        window.Reader?.setDocxOutline?.(file, headings);
        const saved = window.Reader?.getDocxState?.(file);
        if (headings.length) {
          const initIdx = Math.max(0, Math.min(headings.length - 1, saved?.index || 0));
          activeHeadingIdx = initIdx;
          footPos.textContent = `${initIdx + 1} / ${headings.length} · ${headings[initIdx]?.text || ''}`;
          if (initIdx > 0) headings[initIdx]?.el?.scrollIntoView?.({ block: 'start' });
        } else if (saved?.anchor?.fraction > 0) {
          requestAnimationFrame(() => {
            if (!disposed) scroll.scrollTop = Math.round(saved.anchor.fraction * Math.max(0, scroll.scrollHeight - scroll.clientHeight));
          });
        }
        if (currentBook === tab) void renderBookRailContent();
      } catch (err) {
        if (!disposed) {
          bodyEl.innerHTML = `<div class="rs-loading">DOCX 加载失败：${escHtml(err?.message || err)}</div>`;
        }
      }
    })();

    shell.previewDispose = () => {
      disposed = true;
      clearTimeout(scrollTimer);
      scroll.removeEventListener('scroll', onScroll);
    };
    return shell;
  }

  // ---------- 右侧双 Tab 伴读抽屉（伴读目录树 + 闪卡与术语）与大屏伴读标签页 ----------
  function splitFrontmatter(raw) {
    const src = String(raw || '').replace(/\r\n?/g, '\n');
    const fmMatch = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(src);
    if (!fmMatch) return { fmRaw: '', fmPairs: [], body: src };
    const fmPairs = [];
    for (const line of fmMatch[1].split('\n')) {
      const m = /^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/.exec(line.trim());
      if (m) fmPairs.push([m[1], m[2].replace(/^["']|["']$/g, '')]);
    }
    if (!fmPairs.length) return { fmRaw: '', fmPairs: [], body: src };
    const fmRaw = fmMatch[0].replace(/\n+$/, '\n');
    const body = src.slice(fmMatch[0].length).replace(/^\n/, '');
    return { fmRaw, fmPairs, body };
  }

  function joinFrontmatter(fmRaw, body) {
    const cleanBody = String(body || '').replace(/\r\n?/g, '\n');
    if (!fmRaw || !String(fmRaw).trim()) return cleanBody;
    const head = String(fmRaw).replace(/\r\n?/g, '\n').replace(/\n*$/, '\n');
    return head + '\n' + cleanBody.replace(/^\n+/, '');
  }

  function bindMarkdownEditorKeys(textarea, onChanged, onSaveNow) {
    textarea.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 's') {
        e.preventDefault();
        void onSaveNow();
        return;
      }
      if (mod && (key === 'b' || key === 'i') && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        const marker = key === 'b' ? '**' : '*';
        const val = textarea.value;
        const start = textarea.selectionStart ?? 0;
        const end = textarea.selectionEnd ?? start;
        const selected = val.slice(start, end);
        const before = val.slice(Math.max(0, start - marker.length), start);
        const after = val.slice(end, end + marker.length);
        let nextVal;
        let nextStart;
        let nextEnd;
        if (before === marker && after === marker) {
          nextVal = val.slice(0, start - marker.length) + selected + val.slice(end + marker.length);
          nextStart = start - marker.length;
          nextEnd = end - marker.length;
        } else {
          nextVal = val.slice(0, start) + marker + selected + marker + val.slice(end);
          nextStart = start + marker.length;
          nextEnd = end + marker.length;
        }
        textarea.value = nextVal;
        textarea.setSelectionRange(nextStart, nextEnd);
        onChanged();
        return;
      }
      if (e.key === 'Tab' && !mod && !e.altKey) {
        e.preventDefault();
        const val = textarea.value;
        const start = textarea.selectionStart ?? 0;
        const end = textarea.selectionEnd ?? start;
        if (start === end && !e.shiftKey) {
          textarea.value = val.slice(0, start) + '  ' + val.slice(end);
          textarea.setSelectionRange(start + 2, start + 2);
          onChanged();
          return;
        }
        const lineStart = val.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
        const lineEndIdx = val.indexOf('\n', end);
        const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
        const block = val.slice(lineStart, lineEnd);
        const lines = block.split('\n');
        let deltaStart = 0;
        let deltaTotal = 0;
        const mapped = lines.map((line, idx) => {
          if (e.shiftKey) {
            const m = /^(?: {1,2}|\t)/.exec(line);
            const cut = m ? m[0].length : 0;
            if (idx === 0) deltaStart = -cut;
            deltaTotal -= cut;
            return line.slice(cut);
          }
          if (idx === 0) deltaStart = 2;
          deltaTotal += 2;
          return '  ' + line;
        });
        textarea.value = val.slice(0, lineStart) + mapped.join('\n') + val.slice(lineEnd);
        const nextStart = Math.max(lineStart, start + deltaStart);
        const nextEnd = Math.max(nextStart, end + deltaTotal);
        textarea.setSelectionRange(nextStart, nextEnd);
        onChanged();
      }
    });
  }

  async function flushCompanionTabSave(tab) {
    if (!tab || !tab.isCompanionTab) return;
    clearTimeout(tab.saveTimer);
    tab.saveTimer = null;
    if (!tab.dirty || !tab.companionCtx || !window.myIDE?.reader?.companionWriteFile) return;
    const { root, book } = tab.companionCtx;
    const relPath = tab.companionRelPath;
    const content = tab.content;
    tab.saving = true;
    const statusEl = tab.domEl?.querySelector?.('[data-rs-bigcomp-status]');
    if (statusEl) statusEl.textContent = '保存中…';
    try {
      const res = await window.myIDE.reader.companionWriteFile(root, book, relPath, content);
      if (res?.ok) {
        tab.dirty = false;
        tab.version = res.version || tab.version;
        if (statusEl) statusEl.textContent = '已保存';
        if (compState.ctx && normalize(compState.ctx.root) === normalize(root) && compState.ctx.book === book && compState.activeFile === relPath) {
          compState.fileContent = content;
          compState.fileVersion = res.version || compState.fileVersion;
          compState.dirty = false;
          const parsed = splitFrontmatter(content);
          compState.fmRaw = parsed.fmRaw;
          compState.fmPairs = parsed.fmPairs;
          if (drawerOpen && drawerTab === 'companion' && compState.dom?.root?.isConnected) {
            syncCompanionStageContent({ preserveScroll: true });
          }
        }
      } else {
        if (statusEl) statusEl.textContent = '保存失败';
        window.MI?.toast?.(res?.error || '伴读文件保存失败', 'err');
      }
    } catch (e) {
      if (statusEl) statusEl.textContent = '保存失败';
      window.MI?.toast?.(e?.message || '伴读文件保存失败', 'err');
    } finally {
      tab.saving = false;
    }
  }

  async function flushCompanionSave() {
    clearTimeout(compState.saveTimer);
    compState.saveTimer = null;
    // 先落盘大屏伴读标签页中的未保存内容
    for (const tab of openTabs) {
      if (tab.isCompanionTab && tab.dirty) {
        await flushCompanionTabSave(tab);
      }
    }
    if (compState.savePromise) {
      try { await compState.savePromise; } catch {}
    }
    if (!compState.dirty || !compState.ctx || !compState.activeFile || !window.myIDE?.reader?.companionWriteFile) return;

    const doFlush = async () => {
      while (compState.dirty && compState.ctx && compState.activeFile) {
        const { root, book } = compState.ctx;
        const file = compState.activeFile;
        const content = compState.fileContent;
        compState.saving = true;
        updateCompanionSaveStatus('保存中…');
        try {
          const res = await window.myIDE.reader.companionWriteFile(root, book, file, content);
          if (res?.ok) {
            // 仅当写入期间没有再次产生新输入时清除 dirty
            if (compState.fileContent === content && compState.activeFile === file) {
              compState.dirty = false;
            }
            compState.fileVersion = res.version || compState.fileVersion;
            updateCompanionSaveStatus(compState.dirty ? '未保存…' : '已保存');
          } else {
            updateCompanionSaveStatus('保存失败');
            window.MI?.toast?.(res?.error || '伴读文件保存失败', 'err');
            break;
          }
        } catch (e) {
          updateCompanionSaveStatus('保存失败');
          window.MI?.toast?.(e?.message || '伴读文件保存失败', 'err');
          break;
        } finally {
          compState.saving = false;
        }
      }
    };

    compState.savePromise = doFlush().finally(() => {
      compState.savePromise = null;
    });
    await compState.savePromise;
  }

  function scheduleCompanionSave(delayMs = 500) {
    compState.dirty = true;
    updateCompanionSaveStatus('未保存…');
    clearTimeout(compState.saveTimer);
    compState.saveTimer = setTimeout(() => { void flushCompanionSave(); }, delayMs);
  }

  function updateCompanionSaveStatus(label) {
    const el = compState.dom?.statusEl || drawerBodyEl?.querySelector('[data-rs-comp-status]');
    if (el) el.textContent = label;
  }

  function normalizeCompanionTree(res) {
    if (Array.isArray(res?.tree)) return res.tree;
    const files = Array.isArray(res?.files) ? res.files : [];
    const folders = Array.isArray(res?.folders) ? res.folders : [];
    const rootNodes = [];
    const dirMap = new Map();
    const ensureDir = (relDir) => {
      if (!relDir) return rootNodes;
      if (dirMap.has(relDir)) return dirMap.get(relDir).children;
      const parts = relDir.split('/').filter(Boolean);
      let acc = '';
      let parentArr = rootNodes;
      for (const seg of parts) {
        acc = acc ? `${acc}/${seg}` : seg;
        let node = dirMap.get(acc);
        if (!node) {
          node = { type: 'dir', name: seg, relPath: acc, children: [] };
          dirMap.set(acc, node);
          parentArr.push(node);
        }
        parentArr = node.children;
      }
      return parentArr;
    };
    for (const d of folders) ensureDir(d.relPath || d.name);
    for (const f of files) {
      const rel = String(f.relPath || f.name || '').replace(/\\/g, '/');
      const idx = rel.lastIndexOf('/');
      const parentRel = idx > 0 ? rel.slice(0, idx) : '';
      const arr = ensureDir(parentRel);
      arr.push({
        type: 'file',
        name: f.name || rel.slice(idx + 1),
        relPath: rel,
        ext: (f.ext || '').toLowerCase(),
        size: f.size || 0,
        mtimeMs: f.mtimeMs || 0,
        isIndex: !!f.isIndex || rel.toLowerCase() === 'index.md',
      });
    }
    const cmpName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN', { numeric: true });
    const sortNodes = (arr) => {
      arr.sort((a, b) => {
        const ai = a.type === 'file' && a.isIndex;
        const bi = b.type === 'file' && b.isIndex;
        if (ai !== bi) return ai ? -1 : 1;
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
        return cmpName(a, b);
      });
      for (const n of arr) {
        if (n.type === 'dir' && n.children) sortNodes(n.children);
      }
    };
    sortNodes(rootNodes);
    return rootNodes;
  }

  function renderMarkdownPreviewHtml(containerEl, rawMarkdown) {
    const parsed = splitFrontmatter(rawMarkdown);
    const src = parsed.body;
    const fmPairs = parsed.fmPairs;
    let html = '';
    if (window.marked?.parse) {
      try { html = window.marked.parse(src, { gfm: true, breaks: true }); }
      catch { html = '<p>' + escHtml(src).replace(/\n/g, '<br>') + '</p>'; }
    } else {
      html = '<p>' + escHtml(src).replace(/\n/g, '<br>') + '</p>';
    }
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const frag = tpl.content;
    frag.querySelectorAll('script,iframe,object,embed,style,form').forEach((el) => el.remove());
    frag.querySelectorAll('*').forEach((el) => {
      for (const attr of [...el.attributes]) {
        if (/^on/i.test(attr.name) || ((attr.name === 'href' || attr.name === 'src') && /^\s*javascript:/i.test(attr.value))) {
          el.removeAttribute(attr.name);
        }
      }
    });
    const mmdJobs = [];
    frag.querySelectorAll('pre').forEach((pre) => {
      const code = pre.querySelector('code');
      if (!code) return;
      const raw = code.textContent || '';
      const cls = code.className || '';
      if (/(?:^|\s)(?:language|lang)-mermaid(?:\s|$)/i.test(cls)) {
        const box = document.createElement('div');
        box.className = 'rs-comp-mermaid is-loading';
        box.textContent = '正在渲染图表…';
        pre.replaceWith(box);
        mmdJobs.push({ box, raw });
        return;
      }
      pre.classList.add('rs-comp-code');
      if (window.hljs) {
        try {
          const lm = /(?:language-|lang-)([a-z0-9_+-]+)/i.exec(cls);
          const lang = lm ? lm[1].toLowerCase() : '';
          const res = lang && window.hljs.getLanguage?.(lang)
            ? window.hljs.highlight(raw, { language: lang, ignoreIllegals: true })
            : window.hljs.highlightAuto(raw);
          code.innerHTML = res.value;
          code.classList.add('hljs');
        } catch {}
      }
    });
    frag.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href') || '';
      if (/^kira-book:\/\//i.test(href)) {
        a.className = 'rs-anchor-pill';
        a.dataset.bookAnchor = href;
        a.onclick = (e) => {
          e.preventDefault();
          void window.Reader?.navigateBookAnchor?.(href);
        };
      } else if (/^https?:\/\//i.test(href)) {
        a.onclick = (e) => {
          e.preventDefault();
          window.myIDE?.shell?.openExternal?.(href);
        };
      }
    });
    containerEl.replaceChildren();
    if (fmPairs.length) {
      const fmBar = document.createElement('div');
      fmBar.className = 'rs-comp-fm';
      for (const [k, v] of fmPairs.slice(0, 5)) {
        if (k === 'book_id' || k === 'tags') continue;
        const chip = document.createElement('span');
        chip.className = 'rs-comp-fm-chip';
        chip.textContent = `${k}: ${v}`;
        fmBar.append(chip);
      }
      if (fmBar.children.length) containerEl.append(fmBar);
    }
    containerEl.append(frag);
    if (mmdJobs.length) {
      (async () => {
        for (const job of mmdJobs) {
          if (!job.box.isConnected) return;
          try {
            const svg = window.MI?.MermaidLayout?.render ? await window.MI.MermaidLayout.render(job.raw) : '';
            if (svg && job.box.isConnected) {
              job.box.classList.remove('is-loading');
              job.box.innerHTML = svg;
            }
          } catch {
            if (job.box.isConnected) job.box.textContent = job.raw;
          }
        }
      })();
    }
  }

  async function renderDrawioReadonlyPreview(canvasEl, xml, metaEl = null) {
    if (!canvasEl) return;
    const drawioMod = window.DrawioEditor || (typeof DrawioEditor !== 'undefined' ? DrawioEditor : null);
    if (!drawioMod?.parseDocument || !drawioMod?.renderSvg) {
      canvasEl.innerHTML = '<div class="rs-comp-drawio-empty">离线 Draw.io 预览模块未加载，可点击「展开大屏编辑」打开。</div>';
      return;
    }
    try {
      const parsed = await drawioMod.parseDocument(xml || '');
      if (!canvasEl.isConnected) return;
      if (!parsed?.ok || !parsed.pages?.length) {
        canvasEl.innerHTML = `<div class="rs-comp-drawio-empty">${escHtml(parsed?.error || '空白概念图，点击「展开大屏编辑」开始绘制')}</div>`;
        if (metaEl) metaEl.textContent = '空白图表';
        return;
      }
      const page = parsed.pages[0];
      const rendered = drawioMod.renderSvg(page);
      const b = rendered.bounds || { minX: 0, minY: 0, width: 400, height: 240 };
      const pad = 28;
      const vbX = b.minX - pad;
      const vbY = b.minY - pad;
      const vbW = Math.max(120, Math.ceil(b.width + pad * 2));
      const vbH = Math.max(80, Math.ceil(b.height + pad * 2));
      const svg = rendered.svg;
      svg.setAttribute('viewBox', `${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW} ${vbH}`);
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      svg.classList.add('rs-comp-drawio-svg');
      rendered.stage?.removeAttribute?.('transform');
      canvasEl.replaceChildren(svg);
      if (metaEl) {
        const nodeCount = Array.isArray(page.vertices)
          ? page.vertices.length
          : (Array.isArray(page.cells) ? page.cells.filter((c) => c.vertex).length : 0);
        const pageInfo = parsed.pages.length > 1 ? `${parsed.pages.length} 页 · ` : '';
        metaEl.textContent = `${pageInfo}${nodeCount ? nodeCount + ' 个节点' : '只读预览'}`;
      }
    } catch {
      if (canvasEl.isConnected) {
        canvasEl.innerHTML = '<div class="rs-comp-drawio-empty">图表预览渲染失败，可点击「展开大屏编辑」查看</div>';
      }
    }
  }

  async function loadCompanionDirectory(preferredFile = null) {
    const effBook = getEffectiveBook();
    if (!effBook) return;
    if (compState.dirty) await flushCompanionSave();
    const ctx = window.Reader?.notesContext?.(effBook);
    const seq = ++compState.loadSeq;
    compState.ctx = ctx || null;
    if (!ctx || !window.myIDE?.reader?.companionListFiles) {
      compState.binding = null;
      compState.files = [];
      compState.folders = [];
      compState.tree = [];
      return;
    }
    const res = await window.myIDE.reader.companionListFiles(ctx.root, ctx.book);
    if (seq !== compState.loadSeq) return;
    if (!res?.ok) {
      compState.binding = null;
      compState.files = [];
      compState.folders = [];
      compState.tree = [];
      window.MI?.toast?.(res?.error || '加载伴读目录失败', 'err');
      return;
    }
    compState.bookKey = `${normalize(ctx.root)}|${ctx.book}`;
    compState.binding = {
      dir: res.dir,
      dirName: res.dirName,
      isCustom: !!res.isCustom,
      defaultRoot: res.defaultRoot || '',
      effectiveDefaultRoot: res.effectiveDefaultRoot || '',
    };
    compState.files = Array.isArray(res.files) ? res.files : [];
    compState.folders = Array.isArray(res.folders) ? res.folders : [];
    compState.tree = normalizeCompanionTree(res);
    const targetFile = preferredFile && compState.files.some((f) => f.relPath === preferredFile)
      ? preferredFile
      : (compState.files.some((f) => f.relPath === compState.activeFile) ? compState.activeFile : (compState.files[0]?.relPath || 'index.md'));
    await openCompanionFileInternal(targetFile, seq);
  }

  async function openCompanionFileInternal(relPath, seq = compState.loadSeq) {
    if (!compState.ctx || !relPath || !window.myIDE?.reader?.companionReadFile) return;
    if (compState.dirty && compState.activeFile && compState.activeFile !== relPath) {
      await flushCompanionSave();
    }
    const res = await window.myIDE.reader.companionReadFile(compState.ctx.root, compState.ctx.book, relPath);
    if (seq !== compState.loadSeq) return;
    if (!res?.ok) {
      window.MI?.toast?.(res?.error || '读取伴读文件失败', 'err');
      return;
    }
    compState.activeFile = res.relPath;
    compState.fileContent = res.content || '';
    compState.fileVersion = res.version || null;
    compState.fileExt = (res.ext || '').toLowerCase();
    const parsed = splitFrontmatter(compState.fileContent);
    compState.fmRaw = parsed.fmRaw;
    compState.fmPairs = parsed.fmPairs;
    compState.fmExpanded = false;
    compState.dirty = false;
  }

  function closeCompanionMoreMenu() {
    compState.moreMenuOpen = false;
    if (compState.dom?.moreMenu) compState.dom.moreMenu.hidden = true;
    compState.dom?.moreBtn?.setAttribute('aria-expanded', 'false');
  }

  function startCompanionInlineOp(op) {
    compState.inlineOp = op;
    compState.pendingDelete = null;
    if (!compState.treeVisible) {
      compState.treeVisible = true;
      try { localStorage.setItem(COMP_TREE_VISIBLE_KEY, '1'); } catch {}
      compState.dom?.mainEl?.classList.remove('is-tree-collapsed');
      compState.dom?.treeToggleBtn?.classList.add('active');
    }
    if (op?.parentDir) compState.collapsedDirs.delete(op.parentDir);
    renderCompanionTree();
    requestAnimationFrame(() => {
      const inp = compState.dom?.treeEl?.querySelector('.rs-comp-inline-input');
      if (inp) {
        inp.focus();
        const val = inp.value || '';
        const dot = op?.mode === 'rename' && op?.targetType === 'file' ? val.lastIndexOf('.') : (op?.mode === 'create-md' || op?.mode === 'create-drawio' ? val.lastIndexOf('.') : -1);
        if (dot > 0) inp.setSelectionRange(0, dot);
        else inp.select();
      }
    });
  }

  async function commitCompanionInlineOp(rawInput) {
    const op = compState.inlineOp;
    const ctx = compState.ctx;
    if (!op || !ctx) {
      compState.inlineOp = null;
      renderCompanionTree();
      return;
    }
    const clean = String(rawInput || '').trim();
    if (!clean) {
      compState.inlineOp = null;
      renderCompanionTree();
      return;
    }
    const prefix = op.parentDir ? op.parentDir + '/' : '';
    try {
      if (op.mode === 'create-md' || op.mode === 'create-drawio') {
        const tpl = op.mode === 'create-drawio' ? 'drawio' : 'md';
        const targetPath = clean.includes('/') || clean.includes('\\') ? clean : (prefix + clean);
        const r = await window.myIDE.reader.companionCreateFile(ctx.root, ctx.book, targetPath, tpl);
        if (!r?.ok) { window.MI?.toast?.(r?.error || '创建文件失败', 'err'); return; }
        compState.inlineOp = null;
        if (tpl === 'md') compState.mdMode = 'edit';
        await loadCompanionDirectory(r.relPath);
        syncCompanionTopbar();
        renderCompanionTree();
        syncCompanionStageContent({ focusEditor: tpl === 'md' });
      } else if (op.mode === 'create-folder') {
        if (!window.myIDE?.reader?.companionCreateFolder) {
          window.MI?.toast?.('当前环境不支持新建文件夹', 'err');
          compState.inlineOp = null;
          renderCompanionTree();
          return;
        }
        const targetPath = clean.includes('/') || clean.includes('\\') ? clean : (prefix + clean);
        const r = await window.myIDE.reader.companionCreateFolder(ctx.root, ctx.book, targetPath);
        if (!r?.ok) { window.MI?.toast?.(r?.error || '创建文件夹失败', 'err'); return; }
        compState.inlineOp = null;
        compState.selectedFolder = r.relPath;
        compState.collapsedDirs.delete(r.relPath);
        await loadCompanionDirectory(compState.activeFile);
        syncCompanionTopbar();
        renderCompanionTree();
      } else if (op.mode === 'rename') {
        if (!window.myIDE?.reader?.companionRenameEntry) {
          window.MI?.toast?.('当前环境不支持重命名', 'err');
          compState.inlineOp = null;
          renderCompanionTree();
          return;
        }
        await flushCompanionSave();
        const oldRel = op.targetRelPath;
        const slashIdx = oldRel.lastIndexOf('/');
        const dirPrefix = slashIdx > 0 ? oldRel.slice(0, slashIdx + 1) : '';
        const nextRel = clean.includes('/') || clean.includes('\\') ? clean : (dirPrefix + clean);
        const r = await window.myIDE.reader.companionRenameEntry(ctx.root, ctx.book, oldRel, nextRel);
        if (!r?.ok) { window.MI?.toast?.(r?.error || '重命名失败', 'err'); return; }
        compState.inlineOp = null;
        let nextActive = compState.activeFile;
        if (op.targetType === 'file' && compState.activeFile === oldRel) {
          nextActive = r.relPath;
        } else if (op.targetType === 'dir' && compState.activeFile.startsWith(oldRel + '/')) {
          nextActive = r.relPath + compState.activeFile.slice(oldRel.length);
        }
        if (op.targetType === 'dir' && compState.selectedFolder === oldRel) {
          compState.selectedFolder = r.relPath;
        }
        // 同步更新已打开的大屏伴读标签页路径
        for (const tab of openTabs) {
          if (!tab.isCompanionTab || tab.companionCtx?.book !== ctx.book) continue;
          if (op.targetType === 'file' && tab.companionRelPath === oldRel) {
            tab.companionRelPath = r.relPath;
            tab.path = `companion://${ctx.book}/${r.relPath}`;
            tab.name = r.name;
            tab.title = r.name;
          } else if (op.targetType === 'dir' && tab.companionRelPath.startsWith(oldRel + '/')) {
            const mapped = r.relPath + tab.companionRelPath.slice(oldRel.length);
            tab.companionRelPath = mapped;
            tab.path = `companion://${ctx.book}/${mapped}`;
          }
        }
        renderTabbar();
        await loadCompanionDirectory(nextActive);
        syncCompanionTopbar();
        renderCompanionTree();
        syncCompanionStageContent();
      }
    } catch (e) {
      window.MI?.toast?.(e?.message || '操作失败', 'err');
    }
  }

  function showCompanionMigrateBanner(targetDir, labelText) {
    const dom = compState.dom;
    if (!dom?.bannerEl || !compState.ctx) return;
    const ctx = compState.ctx;
    dom.bannerEl.replaceChildren();
    dom.bannerEl.hidden = false;
    const msg = document.createElement('span');
    msg.className = 'rs-comp-banner-msg';
    msg.textContent = labelText;
    const acts = document.createElement('div');
    acts.className = 'rs-comp-banner-acts';
    const runBind = async (migrateExisting) => {
      await flushCompanionSave();
      dom.bannerEl.hidden = true;
      const res = await window.myIDE.reader.companionSetBinding(ctx.root, ctx.book, targetDir, { migrateExisting });
      if (!res?.ok) { window.MI?.toast?.(res?.error || '切换伴读目录失败', 'err'); return; }
      compState.selectedFolder = '';
      await loadCompanionDirectory('index.md');
      syncCompanionTopbar();
      renderCompanionTree();
      syncCompanionStageContent();
      const migHint = migrateExisting && res.migratedCount ? `（已迁移 ${res.migratedCount} 份笔记）` : '';
      window.MI?.toast?.((targetDir ? '已换绑伴读目录：' : '已恢复默认伴读目录：') + res.dirName + migHint);
    };
    const bMig = document.createElement('button');
    bMig.type = 'button';
    bMig.className = 'rs-comp-btn accent';
    bMig.dataset.rsCompMigrateYes = '1';
    bMig.textContent = '迁移旧笔记并切换';
    bMig.onclick = () => void runBind(true);
    const bOnly = document.createElement('button');
    bOnly.type = 'button';
    bOnly.className = 'rs-comp-btn';
    bOnly.dataset.rsCompMigrateNo = '1';
    bOnly.textContent = '仅切换';
    bOnly.onclick = () => void runBind(false);
    const bCancel = document.createElement('button');
    bCancel.type = 'button';
    bCancel.className = 'rs-comp-btn';
    bCancel.textContent = '取消';
    bCancel.onclick = () => { dom.bannerEl.hidden = true; };
    acts.append(bMig, bOnly, bCancel);
    dom.bannerEl.append(msg, acts);
  }

  function ensureCompanionDom() {
    if (compState.dom?.root && compState.dom.root.isConnected && compState.dom.root.parentElement === drawerBodyEl) {
      return compState.dom;
    }
    const compWrap = document.createElement('div');
    compWrap.className = 'rs-comp-wrap';

    // 1. 极简 1 行顶栏
    const topbar = document.createElement('div');
    topbar.className = 'rs-comp-topbar';

    const treeToggleBtn = document.createElement('button');
    treeToggleBtn.type = 'button';
    treeToggleBtn.className = 'rs-comp-ic-btn' + (compState.treeVisible ? ' active' : '');
    treeToggleBtn.dataset.rsCompTreeToggle = '1';
    treeToggleBtn.title = '折叠 / 展开伴读文件树';
    treeToggleBtn.setAttribute('aria-label', '折叠或展开伴读文件树');
    treeToggleBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg>';
    treeToggleBtn.onclick = () => {
      compState.treeVisible = !compState.treeVisible;
      try { localStorage.setItem(COMP_TREE_VISIBLE_KEY, compState.treeVisible ? '1' : '0'); } catch {}
      mainEl.classList.toggle('is-tree-collapsed', !compState.treeVisible);
      treeToggleBtn.classList.toggle('active', compState.treeVisible);
    };

    const dirInfo = document.createElement('div');
    dirInfo.className = 'rs-comp-dir';
    dirInfo.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5V3.5h4l1.5 1.5H14v7.5H2z"/></svg><span class="rs-comp-dir-name"></span>';
    const dirNameEl = dirInfo.querySelector('.rs-comp-dir-name');

    const acts = document.createElement('div');
    acts.className = 'rs-comp-acts';
    const mkIcBtn = (attr, title, svg, onClick, cls = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rs-comp-ic-btn' + (cls ? ' ' + cls : '');
      b.dataset[attr] = '1';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.innerHTML = svg;
      b.onclick = (e) => { e.stopPropagation(); void onClick(e); };
      return b;
    };

    const newMdBtn = mkIcBtn('rsCompNewMd', '新建 Markdown 笔记',
      '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h5.8l3.2 3.2v7.8h-9z"/><path d="M9.3 2.5v3.2h3.2M8 7.6v4M6 9.6h4"/></svg>',
      () => startCompanionInlineOp({ mode: 'create-md', parentDir: compState.selectedFolder, initialValue: '读书笔记.md' }));

    const newDrawioBtn = mkIcBtn('rsCompNewDrawio', '新建 Draw.io 概念图',
      '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.4" width="4.5" height="3.2" rx=".7"/><rect x="9.5" y="10.4" width="4.5" height="3.2" rx=".7"/><path d="M6.5 4h2.5v4.5h2.7M11.7 3.2v3.6M9.9 5h3.6"/></svg>',
      () => startCompanionInlineOp({ mode: 'create-drawio', parentDir: compState.selectedFolder, initialValue: '概念图.drawio' }));

    const newFolderBtn = mkIcBtn('rsCompNewFolder', '新建子文件夹',
      '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5V3.5h4l1.5 1.5H14v7.5H2z"/><path d="M8 7.2v3.6M6.2 9h3.6"/></svg>',
      () => startCompanionInlineOp({ mode: 'create-folder', parentDir: compState.selectedFolder, initialValue: '新文件夹' }));

    const popoutBtn = mkIcBtn('rsCompPopout', '在主阅读区大屏标签页中打开当前文件',
      '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5 8.5 7.5M6.5 13.5h-4v-4M2.5 13.5l5-5"/></svg>',
      () => {
        if (compState.ctx && compState.activeFile) {
          void openCompanionInBigTab(compState.ctx, compState.activeFile);
        }
      });

    const moreWrap = document.createElement('div');
    moreWrap.className = 'rs-comp-more-wrap';
    const moreMenu = document.createElement('div');
    moreMenu.className = 'rs-comp-more-menu';
    moreMenu.setAttribute('role', 'menu');
    moreMenu.hidden = true;

    const moreBtn = mkIcBtn('rsCompMore', '更多伴读目录操作',
      '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.1" fill="currentColor" stroke="none"/></svg>',
      () => {
        compState.moreMenuOpen = !compState.moreMenuOpen;
        moreMenu.hidden = !compState.moreMenuOpen;
        moreBtn.setAttribute('aria-expanded', String(compState.moreMenuOpen));
        if (compState.moreMenuOpen) syncCompanionMoreMenu();
      });
    moreBtn.setAttribute('aria-haspopup', 'menu');
    moreBtn.setAttribute('aria-expanded', 'false');
    moreWrap.append(moreBtn, moreMenu);

    acts.append(newMdBtn, newDrawioBtn, newFolderBtn, popoutBtn, moreWrap);
    topbar.append(treeToggleBtn, dirInfo, acts);

    // 轻量换绑/迁移确认条（默认隐藏，不弹全局阻断弹窗）
    const bannerEl = document.createElement('div');
    bannerEl.className = 'rs-comp-banner';
    bannerEl.hidden = true;

    // 2. 主体区：左侧可折叠目录树 + 右侧编辑/预览区
    const mainEl = document.createElement('div');
    mainEl.className = 'rs-comp-main' + (compState.treeVisible ? '' : ' is-tree-collapsed');

    const treeEl = document.createElement('div');
    treeEl.className = 'rs-comp-tree';
    treeEl.setAttribute('role', 'tree');
    treeEl.setAttribute('aria-label', '伴读目录树');
    treeEl.tabIndex = 0;
    treeEl.addEventListener('keydown', (e) => {
      if (e.key === 'F2' && !compState.inlineOp) {
        const activeRow = treeEl.querySelector('.rs-comp-tree-row.active');
        const rel = activeRow?.dataset.compPath;
        const type = activeRow?.dataset.compType;
        if (rel && rel.toLowerCase() !== 'index.md') {
          e.preventDefault();
          const baseName = rel.split('/').pop() || rel;
          startCompanionInlineOp({ mode: 'rename', targetRelPath: rel, targetType: type || 'file', initialValue: baseName });
        }
      }
    });
    treeEl.addEventListener('click', (e) => {
      if (e.target === treeEl) {
        compState.selectedFolder = '';
        renderCompanionTree();
      }
    });

    const stageEl = document.createElement('div');
    stageEl.className = 'rs-comp-stage';

    const subbarEl = document.createElement('div');
    subbarEl.className = 'rs-comp-subbar';
    const subNameEl = document.createElement('span');
    subNameEl.className = 'rs-comp-sub-name';
    const modeSegEl = document.createElement('div');
    modeSegEl.className = 'rs-comp-mode-seg';
    const modeBtns = {};
    for (const [m, lbl] of [['preview', '预览'], ['edit', '编辑'], ['split', '分栏']]) {
      const mb = document.createElement('button');
      mb.type = 'button';
      mb.className = 'rs-comp-mode-btn' + (compState.mdMode === m ? ' active' : '');
      mb.dataset.compMode = m;
      mb.textContent = lbl;
      mb.onclick = () => {
        if (compState.mdMode === m) return;
        compState.mdMode = m;
        syncCompanionModeOnly();
      };
      modeBtns[m] = mb;
      modeSegEl.append(mb);
    }
    const statusEl = document.createElement('span');
    statusEl.className = 'rs-comp-status';
    statusEl.dataset.rsCompStatus = '';
    statusEl.textContent = '已保存';
    subbarEl.append(subNameEl, modeSegEl, statusEl);

    // Markdown 编辑态 Frontmatter 折叠条
    const fmBarEl = document.createElement('div');
    fmBarEl.className = 'rs-comp-fm-editor-bar';
    fmBarEl.hidden = true;
    const fmSummaryRow = document.createElement('div');
    fmSummaryRow.className = 'rs-comp-fm-summary';
    const fmChipsEl = document.createElement('div');
    fmChipsEl.className = 'rs-comp-fm-chips';
    const fmToggleBtn = document.createElement('button');
    fmToggleBtn.type = 'button';
    fmToggleBtn.className = 'rs-comp-fm-toggle';
    fmToggleBtn.textContent = '元信息 ▸';
    const fmTextarea = document.createElement('textarea');
    fmTextarea.className = 'rs-comp-fm-raw';
    fmTextarea.spellcheck = false;
    fmTextarea.rows = 4;
    fmTextarea.hidden = true;
    fmToggleBtn.onclick = () => {
      compState.fmExpanded = !compState.fmExpanded;
      fmTextarea.hidden = !compState.fmExpanded;
      fmToggleBtn.textContent = compState.fmExpanded ? '收起元信息 ▾' : '元信息 ▸';
    };
    fmTextarea.addEventListener('input', () => {
      compState.fmRaw = fmTextarea.value;
      compState.fileContent = joinFrontmatter(compState.fmRaw, editorEl.value);
      if (compState.mdMode === 'split') renderMarkdownPreviewHtml(previewEl, compState.fileContent);
      scheduleCompanionSave(550);
    });
    fmSummaryRow.append(fmChipsEl, fmToggleBtn);
    fmBarEl.append(fmSummaryRow, fmTextarea);

    const mdAreaEl = document.createElement('div');
    mdAreaEl.className = 'rs-comp-md-area mode-' + compState.mdMode;

    const editorWrapEl = document.createElement('div');
    editorWrapEl.className = 'rs-comp-editor-col';
    const editorEl = document.createElement('textarea');
    editorEl.className = 'rs-comp-md-editor';
    editorEl.spellcheck = false;
    editorEl.placeholder = '在此记录本书笔记，支持 Tab 缩进、Ctrl+B 加粗、Ctrl+I 斜体、Ctrl+S 保存…';
    const onEditorChanged = () => {
      compState.fileContent = joinFrontmatter(compState.fmRaw, editorEl.value);
      if (compState.mdMode === 'split') renderMarkdownPreviewHtml(previewEl, compState.fileContent);
      scheduleCompanionSave(550);
    };
    editorEl.addEventListener('input', onEditorChanged);
    bindMarkdownEditorKeys(editorEl, onEditorChanged, () => flushCompanionSave());
    editorWrapEl.append(fmBarEl, editorEl);

    const previewEl = document.createElement('div');
    previewEl.className = 'rs-comp-md-preview';
    mdAreaEl.append(editorWrapEl, previewEl);

    // Drawio 窄抽屉清爽只读预览区
    const drawioPreviewWrap = document.createElement('div');
    drawioPreviewWrap.className = 'rs-comp-drawio-preview-wrap';
    drawioPreviewWrap.hidden = true;
    const drawioCanvasEl = document.createElement('div');
    drawioCanvasEl.className = 'rs-comp-drawio-canvas';
    const drawioFootEl = document.createElement('div');
    drawioFootEl.className = 'rs-comp-drawio-foot';
    const drawioMetaEl = document.createElement('span');
    drawioMetaEl.className = 'rs-comp-drawio-meta';
    drawioMetaEl.textContent = '只读预览';
    const drawioOpenBigBtn = document.createElement('button');
    drawioOpenBigBtn.type = 'button';
    drawioOpenBigBtn.className = 'rs-comp-btn accent rs-comp-open-big-btn';
    drawioOpenBigBtn.dataset.rsCompOpenBig = '1';
    drawioOpenBigBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5 8.5 7.5M6.5 13.5h-4v-4M2.5 13.5l5-5"/></svg><span>展开大屏编辑</span>';
    drawioOpenBigBtn.onclick = () => {
      if (compState.ctx && compState.activeFile) {
        void openCompanionInBigTab(compState.ctx, compState.activeFile);
      }
    };
    drawioFootEl.append(drawioMetaEl, drawioOpenBigBtn);
    drawioPreviewWrap.append(drawioCanvasEl, drawioFootEl);

    stageEl.append(subbarEl, mdAreaEl, drawioPreviewWrap);
    mainEl.append(treeEl, stageEl);
    compWrap.append(topbar, bannerEl, mainEl);
    drawerBodyEl.replaceChildren(compWrap);

    if (!rootEl.__compMoreOutsideBound) {
      rootEl.__compMoreOutsideBound = true;
      document.addEventListener('pointerdown', (e) => {
        if (compState.moreMenuOpen && compState.dom?.moreWrap && !compState.dom.moreWrap.contains(e.target)) {
          closeCompanionMoreMenu();
        }
        if (compState.pendingDelete && !e.target.closest?.('.rs-comp-del-confirm')) {
          compState.pendingDelete = null;
          renderCompanionTree();
        }
      }, true);
    }

    compState.dom = {
      root: compWrap,
      treeToggleBtn,
      dirInfo,
      dirNameEl,
      moreWrap,
      moreBtn,
      moreMenu,
      bannerEl,
      mainEl,
      treeEl,
      stageEl,
      subNameEl,
      modeSegEl,
      modeBtns,
      statusEl,
      fmBarEl,
      fmChipsEl,
      fmToggleBtn,
      fmTextarea,
      mdAreaEl,
      editorWrapEl,
      editorEl,
      previewEl,
      drawioPreviewWrap,
      drawioCanvasEl,
      drawioMetaEl,
      drawioOpenBigBtn,
    };
    return compState.dom;
  }

  function syncCompanionTopbar() {
    const dom = compState.dom;
    if (!dom) return;
    dom.dirInfo.title = compState.binding?.dir || '';
    dom.dirNameEl.textContent = compState.binding?.dirName || '阅读笔记';
    dom.mainEl.classList.toggle('is-tree-collapsed', !compState.treeVisible);
    dom.treeToggleBtn.classList.toggle('active', compState.treeVisible);
  }

  function syncCompanionMoreMenu() {
    const dom = compState.dom;
    const ctx = compState.ctx;
    if (!dom?.moreMenu || !ctx) return;
    dom.moreMenu.replaceChildren();

    const syncItem = document.createElement('label');
    syncItem.className = 'rs-comp-menu-item is-check';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = !!window.Reader?.getAutoSyncCompanion?.();
    chk.onchange = () => { window.Reader?.setAutoSyncCompanion?.(chk.checked); };
    const syncLbl = document.createElement('span');
    syncLbl.textContent = '存摘录时自动同步进 index.md';
    syncItem.append(chk, syncLbl);

    const sep = document.createElement('div');
    sep.className = 'rs-comp-menu-sep';

    const mkMenuBtn = (text, onClick, { disabled = false, attr = '' } = {}) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rs-comp-menu-item';
      b.setAttribute('role', 'menuitem');
      if (attr) b.dataset[attr] = '1';
      b.disabled = disabled;
      b.textContent = text;
      b.onclick = () => {
        closeCompanionMoreMenu();
        void onClick();
      };
      return b;
    };

    const rebindBtn = mkMenuBtn('换绑伴读目录…', async () => {
      const picked = await window.myIDE.reader.companionPickFolder({ title: '选择本书伴读目录', defaultPath: compState.binding?.dir });
      if (!picked?.ok || !picked.dir) return;
      showCompanionMigrateBanner(picked.dir, `换绑到「${picked.dir.split(/[\\/]/).filter(Boolean).pop() || picked.dir}」？`);
    }, { attr: 'rsCompRebind' });

    const resetBtn = mkMenuBtn('恢复默认目录', async () => {
      showCompanionMigrateBanner('', '恢复为默认伴读目录？');
    }, { disabled: !compState.binding?.isCustom, attr: 'rsCompResetBinding' });

    const openDirBtn = mkMenuBtn('在资源管理器中打开', async () => {
      const r = await window.myIDE.reader.companionOpenInExplorer(ctx.root, ctx.book);
      if (!r?.ok) window.MI?.toast?.(r?.error || '打开目录失败', 'err');
    }, { attr: 'rsCompOpenExplorer' });

    dom.moreMenu.append(syncItem, sep, rebindBtn, resetBtn, openDirBtn);
  }

  function renderInlineInputRow(depth, mode, initialValue) {
    const row = document.createElement('div');
    row.className = 'rs-comp-inline-row';
    row.style.paddingLeft = (8 + depth * 12) + 'px';
    const ic = document.createElement('span');
    ic.className = 'rs-comp-tree-ic';
    ic.innerHTML = mode === 'create-folder'
      ? '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5V3.5h4l1.5 1.5H14v7.5H2z"/></svg>'
      : mode === 'create-drawio'
        ? '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="2.6" width="4.4" height="3.2" rx=".6"/><rect x="9.4" y="10.2" width="4.4" height="3.2" rx=".6"/><path d="M6.6 4.2H11v6"/></svg>'
        : '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h6l3 3v8h-9z"/><path d="M9.5 2.5v3h3"/></svg>';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'rs-comp-inline-input';
    inp.dataset.rsCompInlineInput = mode;
    inp.value = initialValue || '';
    inp.spellcheck = false;
    inp.autocomplete = 'off';
    let settled = false;
    const submit = () => {
      if (settled) return;
      settled = true;
      void commitCompanionInlineOp(inp.value);
    };
    const cancel = () => {
      if (settled) return;
      settled = true;
      compState.inlineOp = null;
      renderCompanionTree();
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        submit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
    });
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'rs-comp-inline-act ok';
    okBtn.title = '确认 (Enter)';
    okBtn.textContent = '✓';
    okBtn.onmousedown = (e) => e.preventDefault();
    okBtn.onclick = (e) => { e.stopPropagation(); submit(); };
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'rs-comp-inline-act';
    cancelBtn.title = '取消 (Esc)';
    cancelBtn.textContent = '×';
    cancelBtn.onmousedown = (e) => e.preventDefault();
    cancelBtn.onclick = (e) => { e.stopPropagation(); cancel(); };
    row.append(ic, inp, okBtn, cancelBtn);
    return row;
  }

  function renderCompanionTree() {
    const dom = compState.dom;
    if (!dom?.treeEl) return;
    const prevScroll = dom.treeEl.scrollTop;
    const frag = document.createDocumentFragment();
    const ctx = compState.ctx;
    const op = compState.inlineOp;

    const appendNodes = (nodes, depth) => {
      for (const node of nodes) {
        const isDir = node.type === 'dir';
        const isCollapsed = isDir && compState.collapsedDirs.has(node.relPath);
        const isActive = !isDir && node.relPath === compState.activeFile;
        const isSelectedDir = isDir && compState.selectedFolder === node.relPath;
        const isRenaming = op?.mode === 'rename' && op.targetRelPath === node.relPath;
        const isDelConfirm = compState.pendingDelete && compState.pendingDelete.relPath === node.relPath;

        if (isRenaming) {
          frag.append(renderInlineInputRow(depth, 'rename', op.initialValue));
        } else {
          const row = document.createElement('div');
          row.className = 'rs-comp-tree-row'
            + (isDir ? ' is-dir' : ' is-file')
            + (isActive ? ' active' : '')
            + (isSelectedDir ? ' is-selected-dir' : '')
            + (node.isIndex ? ' is-index' : '');
          row.dataset.compPath = node.relPath;
          row.dataset.compFile = isDir ? '' : node.relPath;
          row.dataset.compType = node.type;
          row.setAttribute('role', 'treeitem');
          row.setAttribute('aria-selected', String(isActive || isSelectedDir));
          row.title = node.relPath;
          row.style.paddingLeft = (6 + depth * 12) + 'px';

          if (isDir) {
            const caret = document.createElement('span');
            caret.className = 'rs-comp-caret';
            caret.textContent = isCollapsed ? '▸' : '▾';
            row.append(caret);
          }

          const ic = document.createElement('span');
          ic.className = 'rs-comp-tree-ic';
          if (isDir) {
            ic.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5V3.5h4l1.5 1.5H14v7.5H2z"/></svg>';
          } else if (node.isIndex) {
            ic.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5C5.8 2.1 3.5 2 1.5 2.8v10C3.6 12 5.8 12.2 8 13.5c2.2-1.3 4.4-1.5 6.5-.7v-10C12.5 2 10.2 2.1 8 3.5zM8 3.5v10"/></svg>';
          } else if (node.ext === '.drawio') {
            ic.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="2.6" width="4.4" height="3.2" rx=".6"/><rect x="9.4" y="10.2" width="4.4" height="3.2" rx=".6"/><path d="M6.6 4.2H11v6"/></svg>';
          } else {
            ic.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h6l3 3v8h-9z"/><path d="M9.5 2.5v3h3"/></svg>';
          }

          const nameSpan = document.createElement('span');
          nameSpan.className = 'rs-comp-tree-name';
          nameSpan.textContent = node.name;
          row.append(ic, nameSpan);

          if (!node.isIndex) {
            if (isDelConfirm) {
              const cf = document.createElement('span');
              cf.className = 'rs-comp-del-confirm';
              const yes = document.createElement('button');
              yes.type = 'button';
              yes.className = 'rs-comp-del-yes';
              yes.dataset.rsCompDelConfirm = node.relPath;
              yes.textContent = '删除';
              yes.onclick = async (e) => {
                e.stopPropagation();
                if (!ctx) return;
                compState.pendingDelete = null;
                const r = isDir
                  ? await window.myIDE.reader.companionDeleteFolder?.(ctx.root, ctx.book, node.relPath)
                  : await window.myIDE.reader.companionDeleteFile(ctx.root, ctx.book, node.relPath);
                if (!r?.ok) { window.MI?.toast?.(r?.error || '删除失败', 'err'); renderCompanionTree(); return; }
                if (compState.selectedFolder === node.relPath) compState.selectedFolder = '';
                const deletedActive = compState.activeFile === node.relPath || (isDir && compState.activeFile.startsWith(node.relPath + '/'));
                await loadCompanionDirectory(deletedActive ? 'index.md' : compState.activeFile);
                renderCompanionTree();
                if (deletedActive) syncCompanionStageContent();
              };
              const no = document.createElement('button');
              no.type = 'button';
              no.className = 'rs-comp-del-no';
              no.dataset.rsCompDelCancel = '1';
              no.textContent = '取消';
              no.onclick = (e) => {
                e.stopPropagation();
                compState.pendingDelete = null;
                renderCompanionTree();
              };
              cf.append(yes, no);
              row.append(cf);
            } else {
              const rowActs = document.createElement('span');
              rowActs.className = 'rs-comp-row-acts';
              const renBtn = document.createElement('button');
              renBtn.type = 'button';
              renBtn.className = 'rs-comp-row-act';
              renBtn.dataset.rsCompRename = node.relPath;
              renBtn.title = '重命名 (F2 / 双击)';
              renBtn.setAttribute('aria-label', '重命名 ' + node.name);
              renBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M10.8 2.8l2.4 2.4-7.2 7.2H3.6V10z"/></svg>';
              renBtn.onclick = (e) => {
                e.stopPropagation();
                startCompanionInlineOp({ mode: 'rename', targetRelPath: node.relPath, targetType: node.type, initialValue: node.name });
              };
              const delBtn = document.createElement('button');
              delBtn.type = 'button';
              delBtn.className = 'rs-comp-row-act is-del';
              delBtn.dataset.rsCompDel = node.relPath;
              delBtn.title = isDir ? '删除文件夹' : '删除文件';
              delBtn.setAttribute('aria-label', '删除 ' + node.name);
              delBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
              delBtn.onclick = (e) => {
                e.stopPropagation();
                compState.pendingDelete = { relPath: node.relPath, type: node.type };
                renderCompanionTree();
              };
              rowActs.append(renBtn, delBtn);
              row.append(rowActs);
            }
          }

          row.onclick = async () => {
            if (isDir) {
              compState.selectedFolder = node.relPath;
              if (compState.collapsedDirs.has(node.relPath)) compState.collapsedDirs.delete(node.relPath);
              else compState.collapsedDirs.add(node.relPath);
              renderCompanionTree();
              return;
            }
            const slashIdx = node.relPath.lastIndexOf('/');
            compState.selectedFolder = slashIdx > 0 ? node.relPath.slice(0, slashIdx) : '';
            if (node.relPath === compState.activeFile) {
              renderCompanionTree();
              return;
            }
            await openCompanionFileInternal(node.relPath);
            renderCompanionTree();
            syncCompanionStageContent();
          };
          if (!node.isIndex) {
            row.ondblclick = (e) => {
              e.stopPropagation();
              startCompanionInlineOp({ mode: 'rename', targetRelPath: node.relPath, targetType: node.type, initialValue: node.name });
            };
          }
          frag.append(row);
        }

        if (isDir && !isCollapsed) {
          if (op && op.mode !== 'rename' && op.parentDir === node.relPath) {
            frag.append(renderInlineInputRow(depth + 1, op.mode, op.initialValue));
          }
          if (Array.isArray(node.children) && node.children.length) {
            appendNodes(node.children, depth + 1);
          }
        }
      }
    };

    if (op && op.mode !== 'rename' && !op.parentDir) {
      frag.append(renderInlineInputRow(0, op.mode, op.initialValue));
    }
    appendNodes(compState.tree, 0);
    dom.treeEl.replaceChildren(frag);
    dom.treeEl.scrollTop = prevScroll;
  }

  function syncCompanionModeOnly() {
    const dom = compState.dom;
    if (!dom) return;
    const isDrawio = compState.fileExt === '.drawio';
    dom.modeSegEl.hidden = isDrawio;
    dom.mdAreaEl.hidden = isDrawio;
    dom.drawioPreviewWrap.hidden = !isDrawio;
    if (isDrawio) return;

    for (const [m, btn] of Object.entries(dom.modeBtns)) {
      btn.classList.toggle('active', compState.mdMode === m);
    }
    dom.mdAreaEl.classList.remove('mode-preview', 'mode-edit', 'mode-split');
    dom.mdAreaEl.classList.add('mode-' + compState.mdMode);
    dom.editorWrapEl.hidden = compState.mdMode === 'preview';
    dom.previewEl.hidden = compState.mdMode === 'edit';
    if (compState.mdMode === 'preview' || compState.mdMode === 'split') {
      renderMarkdownPreviewHtml(dom.previewEl, compState.fileContent);
    }
  }

  function syncCompanionStageContent({ preserveScroll = false, focusEditor = false } = {}) {
    const dom = compState.dom;
    if (!dom) return;
    const isDrawio = compState.fileExt === '.drawio';
    dom.subNameEl.textContent = compState.activeFile || 'index.md';
    dom.subNameEl.title = compState.activeFile || '';
    dom.statusEl.textContent = compState.dirty ? '未保存…' : '已保存';

    syncCompanionModeOnly();

    if (isDrawio) {
      void renderDrawioReadonlyPreview(dom.drawioCanvasEl, compState.fileContent, dom.drawioMetaEl);
      return;
    }

    const parsed = splitFrontmatter(compState.fileContent);
    compState.fmRaw = parsed.fmRaw;
    compState.fmPairs = parsed.fmPairs;

    // Frontmatter 折叠条：编辑态默认仅展示清爽芯片，textarea 绝不塞入机器 YAML 头
    if (parsed.fmPairs.length) {
      dom.fmBarEl.hidden = false;
      dom.fmChipsEl.replaceChildren();
      for (const [k, v] of parsed.fmPairs.slice(0, 3)) {
        if (k === 'book_id' || k === 'tags') continue;
        const ch = document.createElement('span');
        ch.className = 'rs-comp-fm-chip';
        ch.textContent = `${k}: ${v}`;
        dom.fmChipsEl.append(ch);
      }
      dom.fmTextarea.value = compState.fmRaw;
      dom.fmTextarea.hidden = !compState.fmExpanded;
      dom.fmToggleBtn.textContent = compState.fmExpanded ? '收起元信息 ▾' : '元信息 ▸';
    } else {
      dom.fmBarEl.hidden = true;
      dom.fmTextarea.value = '';
      dom.fmTextarea.hidden = true;
    }

    const prevEditorScroll = dom.editorEl.scrollTop;
    const prevSelStart = dom.editorEl.selectionStart;
    const prevSelEnd = dom.editorEl.selectionEnd;
    if (dom.editorEl.value !== parsed.body) {
      dom.editorEl.value = parsed.body;
      if (preserveScroll) {
        dom.editorEl.scrollTop = prevEditorScroll;
        try {
          const maxLen = parsed.body.length;
          dom.editorEl.setSelectionRange(Math.min(prevSelStart, maxLen), Math.min(prevSelEnd, maxLen));
        } catch {}
      }
    }
    if (compState.mdMode === 'preview' || compState.mdMode === 'split') {
      const prevPreviewScroll = dom.previewEl.scrollTop;
      renderMarkdownPreviewHtml(dom.previewEl, compState.fileContent);
      if (preserveScroll) dom.previewEl.scrollTop = prevPreviewScroll;
    }
    if (focusEditor && compState.mdMode !== 'preview') {
      requestAnimationFrame(() => { try { dom.editorEl.focus(); } catch {} });
    }
  }

  async function renderDrawerContent() {
    if (!drawerBodyEl || !drawerOpen || viewMode !== 'book') return;
    if (drawerTab !== 'companion' && drawerTab !== 'glossary') drawerTab = 'companion';
    rootEl.querySelectorAll('[data-rs-dtab]').forEach((b) => {
      const on = b.dataset.rsDtab === drawerTab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });

    const effBook = getEffectiveBook();
    if (!effBook) {
      compState.dom = null;
      drawerBodyEl.innerHTML = '<div class="rs-drawer-empty">打开一本书后即可使用伴读功能</div>';
      return;
    }

    const ctx = window.Reader?.notesContext?.(effBook);
    if (!ctx || !window.myIDE?.reader?.companionListFiles) {
      compState.dom = null;
      drawerBodyEl.innerHTML = '<div class="rs-drawer-empty">将当前书籍纳入书库工作区后，将自动绑定独立伴读目录与笔记。</div>';
      return;
    }

    // Tab 2: 闪卡与术语（间隔复习闪卡 + 全书术语表）
    if (drawerTab === 'glossary') {
      compState.dom = null;
      drawerBodyEl.replaceChildren();
      await renderStudyDrawerTab(ctx);
      return;
    }

    // Tab 1: 伴读目录（持久 DOM 局部更新，绝不整抽屉 replaceChildren 销毁重建）
    const expectedKey = `${normalize(ctx.root)}|${ctx.book}`;
    const needLoad = compState.bookKey !== expectedKey || !compState.binding;
    if (needLoad) {
      if (!compState.dom?.root?.isConnected) {
        drawerBodyEl.innerHTML = '<div class="rs-loading">正在载入伴读目录…</div>';
      }
      await loadCompanionDirectory();
      if (!drawerOpen || viewMode !== 'book' || drawerTab !== 'companion' || !drawerBodyEl.isConnected) return;
    }

    ensureCompanionDom();
    syncCompanionTopbar();
    renderCompanionTree();
    syncCompanionStageContent({ preserveScroll: !needLoad });
  }

  function setDrawerOpen(next) {
    drawerOpen = !!next;
    if (!drawerOpen) {
      void flushCompanionSave();
      closeCompanionMoreMenu();
    }
    syncUi();
    if (drawerOpen && viewMode === 'book') void renderDrawerContent();
  }

  function toggleCompanionDrawer(tabName = null) {
    if (!ensureInit()) return;
    if (tabName === 'ai') {
      window.App?.toggleAi?.();
      return;
    }
    if (tabName && ['companion', 'glossary'].includes(tabName)) {
      if (drawerOpen && drawerTab === tabName) {
        setDrawerOpen(false);
      } else {
        drawerTab = tabName;
        setDrawerOpen(true);
      }
      return;
    }
    setDrawerOpen(!drawerOpen);
  }

  function openCompanionDrawer(tabName = 'companion', fileToOpen = null) {
    if (!ensureInit()) return;
    if (tabName === 'ai') {
      window.App?.showAi?.();
      return;
    }
    if (['companion', 'glossary'].includes(tabName)) drawerTab = tabName;
    drawerOpen = true;
    syncUi();
    if (fileToOpen && viewMode === 'book') {
      void loadCompanionDirectory(fileToOpen).then(() => {
        if (!drawerOpen || viewMode !== 'book' || drawerTab !== 'companion') return;
        ensureCompanionDom();
        syncCompanionTopbar();
        renderCompanionTree();
        syncCompanionStageContent({ preserveScroll: true });
      });
    } else if (viewMode === 'book') {
      void renderDrawerContent();
    }
  }

  async function openCompanionFile(relPath, mode = null) {
    if (!ensureInit()) return;
    drawerTab = 'companion';
    drawerOpen = true;
    if (mode && ['preview', 'edit', 'split'].includes(mode)) compState.mdMode = mode;
    syncUi();
    await loadCompanionDirectory(relPath);
    if (!drawerOpen || viewMode !== 'book') return;
    ensureCompanionDom();
    syncCompanionTopbar();
    renderCompanionTree();
    syncCompanionStageContent({ focusEditor: compState.mdMode !== 'preview' });
  }

  async function refreshCompanion(preferredFile = null) {
    if (!initialized || !getEffectiveBook()) return;
    await flushCompanionSave();
    const targetFile = preferredFile || compState.activeFile;
    compState.bookKey = '';
    if (drawerOpen && viewMode === 'book' && drawerTab === 'companion') {
      await loadCompanionDirectory(targetFile);
      if (!drawerOpen || viewMode !== 'book' || drawerTab !== 'companion') return;
      ensureCompanionDom();
      syncCompanionTopbar();
      renderCompanionTree();
      syncCompanionStageContent({ preserveScroll: true });
    } else if (drawerOpen && viewMode === 'book' && drawerTab === 'glossary') {
      await loadCompanionDirectory(targetFile);
      await renderDrawerContent();
    }
  }

  // ---------- 大屏伴读标签页（在顶部多书标签栏全幅打开 .drawio 或长 .md） ----------
  function mountCompanionBigTab(tab) {
    const shell = document.createElement('div');
    shell.className = 'rs-bigcomp-shell';
    shell.dataset.rsBigcompKind = tab.companionKind;
    shell.dataset.rsBigcompFile = tab.companionRelPath;

    const head = document.createElement('div');
    head.className = 'rs-bigcomp-head';
    const left = document.createElement('div');
    left.className = 'rs-bigcomp-title-wrap';
    const badge = document.createElement('span');
    badge.className = 'rs-tab-badge';
    badge.dataset.fmt = tab.format;
    badge.textContent = tab.format;
    const titleEl = document.createElement('span');
    titleEl.className = 'rs-bigcomp-title';
    titleEl.textContent = tab.companionRelPath;
    titleEl.title = tab.companionRelPath;
    left.append(badge, titleEl);

    const right = document.createElement('div');
    right.className = 'rs-bigcomp-acts';
    const statusEl = document.createElement('span');
    statusEl.className = 'rs-comp-status';
    statusEl.dataset.rsBigcompStatus = '';
    statusEl.textContent = '已保存';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'rs-comp-btn';
    saveBtn.textContent = '保存';
    saveBtn.title = '立即保存到伴读目录 (Ctrl+S)';
    saveBtn.onclick = () => void flushCompanionTabSave(tab);

    const backBookBtn = tab.sourceBook && openTabs.includes(tab.sourceBook) ? document.createElement('button') : null;
    if (backBookBtn) {
      backBookBtn.type = 'button';
      backBookBtn.className = 'rs-comp-btn accent';
      backBookBtn.dataset.rsBigcompBackBook = '1';
      backBookBtn.textContent = '返回《' + (tab.sourceBook.title || tab.sourceBook.name) + '》';
      backBookBtn.onclick = () => void activateTab(tab.sourceBook);
    }

    const body = document.createElement('div');
    body.className = 'rs-bigcomp-body';

    if (tab.companionKind === 'drawio') {
      right.append(statusEl, saveBtn);
      if (backBookBtn) right.append(backBookBtn);
      head.append(left, right);
      const canvasHost = document.createElement('div');
      canvasHost.className = 'rs-bigcomp-drawio-host';
      body.append(canvasHost);
      shell.append(head, body);

      const drawioMod = window.DrawioEditor || (typeof DrawioEditor !== 'undefined' ? DrawioEditor : null);
      if (drawioMod?.mount) {
        tab.drawioPanel = drawioMod.mount(canvasHost, {
          getXml: () => tab.content,
          title: tab.name,
          onChange: (xml, immediateSave) => {
            if (typeof xml !== 'string' || !xml.trim()) return;
            tab.content = xml;
            tab.dirty = true;
            statusEl.textContent = '未保存…';
            if (immediateSave) {
              void flushCompanionTabSave(tab);
            } else {
              clearTimeout(tab.saveTimer);
              tab.saveTimer = setTimeout(() => void flushCompanionTabSave(tab), 450);
            }
          },
          onDispose: () => {},
        });
      } else {
        canvasHost.innerHTML = '<div class="rs-drawer-empty">Draw.io 离线编辑器未加载</div>';
      }
      shell.previewDispose = () => {
        clearTimeout(tab.saveTimer);
        if (tab.drawioPanel) {
          try { tab.drawioPanel.previewDispose?.(); } catch {}
          tab.drawioPanel = null;
        }
      };
      return shell;
    }

    // Markdown 大屏编辑态（左右分栏 / 纯编辑 / 纯预览）
    let bigMode = 'split';
    const modeSeg = document.createElement('div');
    modeSeg.className = 'rs-comp-mode-seg';
    const modeBtns = {};
    const parsed = splitFrontmatter(tab.content);
    tab.fmRaw = parsed.fmRaw;

    const mdArea = document.createElement('div');
    mdArea.className = 'rs-bigcomp-md-area mode-split';
    const editorCol = document.createElement('div');
    editorCol.className = 'rs-comp-editor-col';
    const editorEl = document.createElement('textarea');
    editorEl.className = 'rs-comp-md-editor rs-bigcomp-md-editor';
    editorEl.spellcheck = false;
    editorEl.value = parsed.body;
    editorEl.placeholder = '大屏专注写作，支持 Tab 缩进、Ctrl+B 加粗、Ctrl+I 斜体、Ctrl+S 保存…';

    const previewEl = document.createElement('div');
    previewEl.className = 'rs-comp-md-preview rs-bigcomp-md-preview';
    renderMarkdownPreviewHtml(previewEl, tab.content);

    const onBigChanged = () => {
      tab.content = joinFrontmatter(tab.fmRaw, editorEl.value);
      tab.dirty = true;
      statusEl.textContent = '未保存…';
      if (bigMode !== 'edit') renderMarkdownPreviewHtml(previewEl, tab.content);
      clearTimeout(tab.saveTimer);
      tab.saveTimer = setTimeout(() => void flushCompanionTabSave(tab), 500);
    };
    editorEl.addEventListener('input', onBigChanged);
    bindMarkdownEditorKeys(editorEl, onBigChanged, () => flushCompanionTabSave(tab));

    if (parsed.fmPairs.length) {
      const fmBar = document.createElement('div');
      fmBar.className = 'rs-comp-fm-editor-bar';
      const chips = document.createElement('div');
      chips.className = 'rs-comp-fm-chips';
      for (const [k, v] of parsed.fmPairs.slice(0, 4)) {
        if (k === 'book_id' || k === 'tags') continue;
        const ch = document.createElement('span');
        ch.className = 'rs-comp-fm-chip';
        ch.textContent = `${k}: ${v}`;
        chips.append(ch);
      }
      fmBar.append(chips);
      editorCol.append(fmBar);
    }
    editorCol.append(editorEl);
    mdArea.append(editorCol, previewEl);

    const applyBigMode = (m) => {
      bigMode = m;
      for (const [k, b] of Object.entries(modeBtns)) b.classList.toggle('active', k === m);
      mdArea.classList.remove('mode-edit', 'mode-split', 'mode-preview');
      mdArea.classList.add('mode-' + m);
      editorCol.hidden = m === 'preview';
      previewEl.hidden = m === 'edit';
      if (m !== 'edit') renderMarkdownPreviewHtml(previewEl, tab.content);
    };
    for (const [m, lbl] of [['edit', '编辑'], ['split', '左右分栏'], ['preview', '预览']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rs-comp-mode-btn' + (m === bigMode ? ' active' : '');
      b.textContent = lbl;
      b.onclick = () => applyBigMode(m);
      modeBtns[m] = b;
      modeSeg.append(b);
    }
    right.append(modeSeg, statusEl, saveBtn);
    if (backBookBtn) right.append(backBookBtn);
    head.append(left, right);
    body.append(mdArea);
    shell.append(head, body);
    shell.previewDispose = () => { clearTimeout(tab.saveTimer); };
    return shell;
  }

  async function openCompanionInBigTab(ctx, relPath) {
    if (!ensureInit() || !ctx?.root || !ctx?.book || !relPath) return { ok: false };
    await flushCompanionSave();
    const tabKey = `companion://${ctx.book}/${relPath}`;
    const existing = openTabs.find((t) => normalize(t.path) === normalize(tabKey));
    if (existing) {
      return activateTab(existing);
    }

    const readRes = await window.myIDE?.reader?.companionReadFile?.(ctx.root, ctx.book, relPath);
    if (!readRes?.ok) {
      window.MI?.toast?.(readRes?.error || '无法读取伴读文件', 'err');
      return { ok: false };
    }

    while (openTabs.length >= MAX_OPEN_TABS) {
      const victimIdx = openTabs.findIndex((t) => t !== currentBook);
      const victim = openTabs.splice(victimIdx >= 0 ? victimIdx : 0, 1)[0];
      if (victim) await disposeTabResources(victim);
    }

    const isDrawio = /\.drawio$/i.test(relPath);
    const name = relPath.split('/').pop() || relPath;
    const sourceBook = getEffectiveBook();
    const tab = {
      id: 'rs-comp-' + (bookSeq++),
      path: tabKey,
      isCompanionTab: true,
      companionKind: isDrawio ? 'drawio' : 'md',
      companionCtx: { root: ctx.root, book: ctx.book },
      companionRelPath: relPath,
      sourceBook,
      name,
      title: name,
      format: isDrawio ? 'DRAWIO' : 'MD',
      isPdf: false,
      isDocx: false,
      reader: false,
      content: readRes.content || '',
      version: readRes.version || null,
      fmRaw: '',
      dirty: false,
      saving: false,
      saveTimer: null,
      drawioPanel: null,
      domEl: null,
      savedScrollTop: 0,
      mounted: false,
    };
    openTabs.push(tab);
    return activateTab(tab);
  }

  async function appendToActiveCompanionNote(text, ctx = null) {
    const useCtx = ctx || window.Reader?.notesContext?.(getEffectiveBook());
    if (!useCtx?.root || !useCtx?.book || !window.myIDE?.reader?.companionAppendExcerpt) return { ok: false };
    await flushCompanionSave();
    const targetFile = compState.activeFile && /\.(md|markdown)$/i.test(compState.activeFile) ? compState.activeFile : 'index.md';
    if (targetFile === 'index.md') {
      const r = await window.myIDE.reader.companionAppendExcerpt(useCtx.root, useCtx.book, {
        note: text,
        chapterTitle: useCtx.chapterTitle || '',
        ch: useCtx.isPdf ? undefined : useCtx.index,
        block: useCtx.anchor?.block || 0,
        page: useCtx.isPdf ? (useCtx.index + 1) : undefined,
      });
      if (r?.ok) await refreshCompanion('index.md');
      return r;
    }
    const readRes = await window.myIDE.reader.companionReadFile(useCtx.root, useCtx.book, targetFile);
    if (!readRes?.ok) return readRes;
    const base = String(readRes.content || '');
    const sep = base && !base.endsWith('\n') ? '\n\n' : (base ? '\n' : '');
    const wRes = await window.myIDE.reader.companionWriteFile(useCtx.root, useCtx.book, targetFile, base + sep + text + '\n');
    if (wRes?.ok) await refreshCompanion(targetFile);
    return wRes;
  }

  function formatNextIntervalLabel(sched) {
    if (!sched) return '';
    const days = Number(sched.intervalDays || 0);
    if (days <= 0) return '10 分钟';
    if (days < 1) return Math.max(1, Math.round(days * 24)) + ' 小时';
    return days >= 30 ? `${Math.round((days / 30) * 10) / 10} 个月` : `${days} 天`;
  }

  function formatDueRelative(dueAt) {
    const ts = Number(dueAt || 0);
    if (!ts) return '立即复习';
    const diff = ts - Date.now();
    if (diff <= 0) return '已到期';
    const mins = Math.round(diff / 60000);
    if (mins < 60) return `${mins} 分钟后`;
    const hours = Math.round(diff / 3600000);
    if (hours < 24) return `${hours} 小时后`;
    const days = Math.round(diff / 86400000);
    return `${days} 天后`;
  }

  async function loadFlashcardsForBook(ctx, { force = false } = {}) {
    if (!ctx?.root || !ctx?.book || !window.myIDE?.reader?.flashcardsList) return;
    const key = `${normalize(ctx.root)}|${ctx.book}`;
    if (!force && flashcardState.bookKey === key && flashcardState.stats) return;
    const [listRes, dueRes] = await Promise.all([
      window.myIDE.reader.flashcardsList({ workspaceRoot: ctx.root, bookId: ctx.book }),
      window.myIDE.reader.flashcardsDue({ workspaceRoot: ctx.root, bookId: ctx.book }),
    ]);
    if (listRes?.ok) {
      flashcardState.bookKey = key;
      flashcardState.cards = Array.isArray(listRes.cards) ? listRes.cards : [];
      flashcardState.stats = listRes.stats || { total: flashcardState.cards.length, dueCount: 0, reviewedTodayCount: 0, masteredCount: 0 };
    }
    if (dueRes?.ok) {
      flashcardState.dueCards = Array.isArray(dueRes.cards) ? dueRes.cards : [];
      flashcardState.previews = dueRes.previews || {};
      if (dueRes.stats) flashcardState.stats = dueRes.stats;
    }
  }

  async function loadGlossaryForBook(ctx, { force = false } = {}) {
    if (!ctx?.root || !ctx?.book || !window.myIDE?.reader?.glossaryLoad) return;
    const key = `${normalize(ctx.root)}|${ctx.book}`;
    if (!force && glossaryState.bookKey === key) return;
    const res = await window.myIDE.reader.glossaryLoad({ workspaceRoot: ctx.root, bookId: ctx.book });
    if (res?.ok) {
      glossaryState.bookKey = key;
      glossaryState.terms = Array.isArray(res.terms) ? res.terms : [];
    }
  }

  function emitGlossaryChanged(bookId, terms) {
    window.dispatchEvent(new CustomEvent('reader-glossary-changed', { detail: { bookId, terms: terms || [] } }));
    window.Reader?.refreshGlossaryMarks?.();
  }

  async function renderStudyDrawerTab(ctx) {
    if (!drawerBodyEl || !ctx) return;
    const wrap = document.createElement('div');
    wrap.className = 'rs-study-wrap';

    const subHeader = document.createElement('div');
    subHeader.className = 'rs-study-subtabs';
    subHeader.setAttribute('role', 'tablist');
    subHeader.setAttribute('aria-label', '闪卡与术语子视图');
    for (const [id, label] of [['flashcards', '间隔复习闪卡'], ['glossary', '全书术语表']]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rs-study-subtab' + (studySubTab === id ? ' active' : '');
      btn.dataset.rsStudyTab = id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(studySubTab === id));
      btn.textContent = label;
      btn.onclick = () => {
        if (studySubTab === id) return;
        studySubTab = id;
        void renderDrawerContent();
      };
      subHeader.append(btn);
    }

    const content = document.createElement('div');
    content.className = 'rs-study-content';
    wrap.append(subHeader, content);
    drawerBodyEl.append(wrap);

    if (studySubTab === 'flashcards') {
      await loadFlashcardsForBook(ctx, { force: true });
      if (!content.isConnected || drawerTab !== 'glossary' || studySubTab !== 'flashcards') return;
      renderFlashcardsPane(content, ctx);
    } else {
      await loadGlossaryForBook(ctx, { force: true });
      if (!content.isConnected || drawerTab !== 'glossary' || studySubTab !== 'glossary') return;
      renderGlossaryPane(content, ctx);
    }
  }

  function renderFlashcardsPane(container, ctx) {
    container.replaceChildren();
    const st = flashcardState.stats || { total: 0, dueCount: 0, reviewedTodayCount: 0, masteredCount: 0 };
    const dueList = flashcardState.dueCards || [];

    // 统计条
    const statsBar = document.createElement('div');
    statsBar.className = 'rs-fc-stats';
    statsBar.innerHTML =
      `<div class="rs-fc-stat"><span class="rs-fc-stat-num is-due" data-fc-due-count>${st.dueCount || 0}</span><span class="rs-fc-stat-lbl">待复习</span></div>` +
      `<div class="rs-fc-stat"><span class="rs-fc-stat-num" data-fc-total-count>${st.total || 0}</span><span class="rs-fc-stat-lbl">总卡数</span></div>` +
      `<div class="rs-fc-stat"><span class="rs-fc-stat-num">${st.reviewedTodayCount || 0}</span><span class="rs-fc-stat-lbl">今日已复</span></div>` +
      `<div class="rs-fc-stat"><span class="rs-fc-stat-num">${st.masteredCount || 0}</span><span class="rs-fc-stat-lbl">已掌握</span></div>`;

    const actionBar = document.createElement('div');
    actionBar.className = 'rs-fc-actions';
    const reviewBtn = document.createElement('button');
    reviewBtn.type = 'button';
    reviewBtn.className = 'rs-primary-btn rs-fc-review-start';
    reviewBtn.dataset.fcStartReview = '1';
    reviewBtn.textContent = flashcardState.reviewing ? '退出抽查' : (dueList.length ? `开始抽查复习 (${dueList.length})` : '开始抽查复习');
    reviewBtn.disabled = !flashcardState.reviewing && !dueList.length;
    reviewBtn.onclick = () => {
      if (flashcardState.reviewing) {
        flashcardState.reviewing = false;
        flashcardState.flipped = false;
      } else {
        flashcardState.reviewing = true;
        flashcardState.reviewIndex = 0;
        flashcardState.flipped = false;
        flashcardState.creating = false;
      }
      renderFlashcardsPane(container, ctx);
    };
    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'rs-comp-btn accent';
    newBtn.dataset.fcNewBtn = '1';
    newBtn.textContent = flashcardState.creating ? '收起表单' : '+ 新建闪卡';
    newBtn.onclick = () => {
      flashcardState.creating = !flashcardState.creating;
      flashcardState.editingId = null;
      if (flashcardState.creating) {
        flashcardState.reviewing = false;
        const curAnchor = buildBookAnchorUri(ctx.book, { ch: ctx.isPdf ? ctx.index : (ctx.index || 0), block: ctx.anchor?.block || 0, page: (ctx.index || 0) + 1 });
        flashcardState.draft = flashcardState.draft || { front: '', back: '', sourceQuote: '', anchorUri: curAnchor, tags: '', cardType: 'basic' };
      } else {
        flashcardState.draft = null;
      }
      renderFlashcardsPane(container, ctx);
    };
    actionBar.append(reviewBtn, newBtn);
    container.append(statsBar, actionBar);

    // 内联新建 / 编辑闪卡表单
    if (flashcardState.creating || flashcardState.editingId) {
      const d = flashcardState.draft || { front: '', back: '', sourceQuote: '', anchorUri: '', tags: '', cardType: 'basic' };
      const form = document.createElement('div');
      form.className = 'rs-fc-form';
      form.dataset.fcForm = '1';
      form.innerHTML =
        `<div class="rs-fc-form-title">${flashcardState.editingId ? '编辑闪卡' : '新建闪卡'}</div>` +
        `<label class="rs-fc-field"><span>正面提问 / 提示</span><textarea data-fc-front rows="2" maxlength="4000" placeholder="写下想考自己的问题或概念…"></textarea></label>` +
        `<label class="rs-fc-field"><span>背面答案 / 核心要点</span><textarea data-fc-back rows="3" maxlength="10000" placeholder="写下清晰简练的参考答案…"></textarea></label>` +
        `<label class="rs-fc-field"><span>原文摘录（可选）</span><textarea data-fc-quote rows="2" maxlength="4000" placeholder="引用原书片段…"></textarea></label>` +
        `<div class="rs-fc-form-row">` +
          `<label class="rs-fc-field"><span>类型</span><select data-fc-type><option value="basic">问答卡</option><option value="feynman">费曼自测</option><option value="cloze">填空卡</option></select></label>` +
          `<label class="rs-fc-field"><span>标签（逗号分隔）</span><input type="text" data-fc-tags maxlength="200" placeholder="如 核心概念, 第一章"/></label>` +
        `</div>` +
        `<div class="rs-fc-form-ops">` +
          `<button type="button" class="rs-comp-btn" data-fc-cancel>取消</button>` +
          `<button type="button" class="rs-primary-btn" data-fc-save>${flashcardState.editingId ? '保存修改' : '保存闪卡'}</button>` +
        `</div>`;
      const frontInp = form.querySelector('[data-fc-front]');
      const backInp = form.querySelector('[data-fc-back]');
      const quoteInp = form.querySelector('[data-fc-quote]');
      const typeSel = form.querySelector('[data-fc-type]');
      const tagsInp = form.querySelector('[data-fc-tags]');
      frontInp.value = d.front || '';
      backInp.value = d.back || '';
      quoteInp.value = d.sourceQuote || '';
      typeSel.value = d.cardType || 'basic';
      tagsInp.value = Array.isArray(d.tags) ? d.tags.join(', ') : (d.tags || '');

      form.querySelector('[data-fc-cancel]').onclick = () => {
        flashcardState.creating = false;
        flashcardState.editingId = null;
        flashcardState.draft = null;
        renderFlashcardsPane(container, ctx);
      };
      form.querySelector('[data-fc-save]').onclick = async () => {
        const front = frontInp.value.trim();
        const back = backInp.value.trim();
        if (!front) { window.MI?.toast?.('请填写闪卡正面问题', 'warn'); frontInp.focus(); return; }
        if (!back) { window.MI?.toast?.('请填写闪卡背面答案', 'warn'); backInp.focus(); return; }
        const payload = {
          workspaceRoot: ctx.root,
          bookId: ctx.book,
          bookTitle: currentBook?.title || currentBook?.name || '',
        };
        let res;
        if (flashcardState.editingId) {
          res = await window.myIDE.reader.flashcardsUpdate({
            ...payload,
            cardId: flashcardState.editingId,
            patch: {
              front,
              back,
              sourceQuote: quoteInp.value.trim(),
              anchorUri: d.anchorUri || '',
              cardType: typeSel.value,
              tags: tagsInp.value.trim(),
            },
          });
        } else {
          res = await window.myIDE.reader.flashcardsAdd({
            ...payload,
            card: {
              front,
              back,
              sourceQuote: quoteInp.value.trim(),
              anchorUri: d.anchorUri || buildBookAnchorUri(ctx.book, { ch: ctx.index || 0, block: ctx.anchor?.block || 0, page: (ctx.index || 0) + 1 }),
              cardType: typeSel.value,
              tags: tagsInp.value.trim(),
            },
          });
        }
        if (!res?.ok) {
          window.MI?.toast?.(res?.error || '保存闪卡失败', 'err');
          return;
        }
        flashcardState.creating = false;
        flashcardState.editingId = null;
        flashcardState.draft = null;
        await loadFlashcardsForBook(ctx, { force: true });
        renderFlashcardsPane(container, ctx);
      };
      container.append(form);
    }

    // 抽查复习模式
    if (flashcardState.reviewing) {
      const card = dueList[flashcardState.reviewIndex];
      if (!card) {
        const doneBox = document.createElement('div');
        doneBox.className = 'rs-fc-done';
        doneBox.innerHTML = '<h4>本轮待复习已全部完成</h4><p>所有到期闪卡已按记忆曲线安排好下次复习时间。</p>';
        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'rs-comp-btn accent';
        backBtn.textContent = '返回闪卡列表';
        backBtn.onclick = () => {
          flashcardState.reviewing = false;
          flashcardState.flipped = false;
          renderFlashcardsPane(container, ctx);
        };
        doneBox.append(backBtn);
        container.append(doneBox);
        return;
      }

      const stage = document.createElement('div');
      stage.className = 'rs-fc-review-stage';
      stage.dataset.fcReviewCard = card.id;
      const stateMap = { new: '新卡', learning: '学习中', relearning: '重学', review: '复习' };
      const topRow = document.createElement('div');
      topRow.className = 'rs-fc-review-meta';
      topRow.innerHTML = `<span>进度 ${flashcardState.reviewIndex + 1} / ${dueList.length}</span><span class="rs-fc-state-pill">${stateMap[card.state] || '复习'}</span>`;

      const cardBox = document.createElement('div');
      cardBox.className = 'rs-fc-card-box' + (flashcardState.flipped ? ' is-flipped' : '');
      const frontEl = document.createElement('div');
      frontEl.className = 'rs-fc-card-front';
      frontEl.textContent = card.front;
      cardBox.append(frontEl);

      if (!flashcardState.flipped) {
        const flipBtn = document.createElement('button');
        flipBtn.type = 'button';
        flipBtn.className = 'rs-primary-btn rs-fc-flip-btn';
        flipBtn.dataset.fcFlip = '1';
        flipBtn.textContent = '点击翻面显示答案';
        flipBtn.onclick = () => {
          flashcardState.flipped = true;
          renderFlashcardsPane(container, ctx);
        };
        cardBox.onclick = (e) => {
          if (e.target.closest('button')) return;
          flashcardState.flipped = true;
          renderFlashcardsPane(container, ctx);
        };
        stage.append(topRow, cardBox, flipBtn);
      } else {
        const divider = document.createElement('div');
        divider.className = 'rs-fc-card-sep';
        const backEl = document.createElement('div');
        backEl.className = 'rs-fc-card-back';
        backEl.textContent = card.back;
        cardBox.append(divider, backEl);
        if (card.sourceQuote) {
          const quoteEl = document.createElement('blockquote');
          quoteEl.className = 'rs-fc-card-quote';
          quoteEl.textContent = card.sourceQuote;
          cardBox.append(quoteEl);
        }
        if (card.anchorUri) {
          const jumpBtn = document.createElement('button');
          jumpBtn.type = 'button';
          jumpBtn.className = 'rs-anchor-pill rs-fc-anchor-btn';
          jumpBtn.textContent = '回跳原文定位';
          jumpBtn.onclick = () => { void window.Reader?.navigateBookAnchor?.(card.anchorUri); };
          cardBox.append(jumpBtn);
        }

        const prevs = flashcardState.previews?.[card.id] || {};
        const rateRow = document.createElement('div');
        rateRow.className = 'rs-fc-rate-row';
        for (const [rating, label, cls] of [[1, '重来', 'is-again'], [2, '困难', 'is-hard'], [3, '良好', 'is-good'], [4, '简单', 'is-easy']]) {
          const rb = document.createElement('button');
          rb.type = 'button';
          rb.className = 'rs-fc-rate-btn ' + cls;
          rb.dataset.fcRate = String(rating);
          const nextLbl = formatNextIntervalLabel(prevs[rating]);
          rb.innerHTML = `<strong>${label}</strong><span>${escHtml(nextLbl || '')}</span>`;
          rb.onclick = async () => {
            const res = await window.myIDE.reader.flashcardsReview({
              workspaceRoot: ctx.root,
              bookId: ctx.book,
              cardId: card.id,
              rating,
            });
            if (!res?.ok) {
              window.MI?.toast?.(res?.error || '复习评分保存失败', 'err');
              return;
            }
            flashcardState.flipped = false;
            await loadFlashcardsForBook(ctx, { force: true });
            if (flashcardState.reviewIndex >= flashcardState.dueCards.length) {
              flashcardState.reviewIndex = 0;
            }
            renderFlashcardsPane(container, ctx);
          };
          rateRow.append(rb);
        }
        stage.append(topRow, cardBox, rateRow);
      }

      container.append(stage);
      return;
    }

    // 卡片列表视图
    const searchRow = document.createElement('div');
    searchRow.className = 'rs-study-search';
    const searchInp = document.createElement('input');
    searchInp.type = 'search';
    searchInp.placeholder = '搜索闪卡问题、答案或标签…';
    searchInp.value = flashcardState.query || '';
    searchInp.oninput = () => {
      flashcardState.query = searchInp.value;
      renderDeckItems();
    };
    searchRow.append(searchInp);
    container.append(searchRow);

    const listEl = document.createElement('div');
    listEl.className = 'rs-fc-list';
    container.append(listEl);

    const renderDeckItems = () => {
      listEl.replaceChildren();
      const q = String(flashcardState.query || '').trim().toLowerCase();
      const filtered = (flashcardState.cards || []).filter((c) => {
        if (!q) return true;
        return `${c.front} ${c.back} ${c.sourceQuote || ''} ${(c.tags || []).join(' ')}`.toLowerCase().includes(q);
      });
      if (!filtered.length) {
        const empty = document.createElement('div');
        empty.className = 'rs-glossary-empty';
        empty.innerHTML =
          '<h4>暂无闪卡</h4>' +
          '<p>划选正文点击「制卡」，或点击上方「+ 新建闪卡」沉淀关键问题，按 SM-2 记忆曲线定期复习。</p>';
        listEl.append(empty);
        return;
      }
      for (const c of filtered) {
        const item = document.createElement('div');
        item.className = 'rs-fc-item';
        item.dataset.fcId = c.id;
        const head = document.createElement('div');
        head.className = 'rs-fc-item-head';
        const front = document.createElement('div');
        front.className = 'rs-fc-item-front';
        front.textContent = c.front;
        const due = document.createElement('span');
        due.className = 'rs-fc-due-tag' + (Number(c.dueAt) <= Date.now() ? ' is-due' : '');
        due.textContent = formatDueRelative(c.dueAt);
        head.append(front, due);

        const back = document.createElement('div');
        back.className = 'rs-fc-item-back';
        back.textContent = c.back;

        const foot = document.createElement('div');
        foot.className = 'rs-fc-item-foot';
        if (c.anchorUri) {
          const jBtn = document.createElement('button');
          jBtn.type = 'button';
          jBtn.className = 'rs-mini-link';
          jBtn.textContent = '回跳原文';
          jBtn.onclick = () => { void window.Reader?.navigateBookAnchor?.(c.anchorUri); };
          foot.append(jBtn);
        }
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'rs-mini-link';
        editBtn.textContent = '编辑';
        editBtn.onclick = () => {
          flashcardState.editingId = c.id;
          flashcardState.creating = false;
          flashcardState.draft = {
            front: c.front,
            back: c.back,
            sourceQuote: c.sourceQuote || '',
            anchorUri: c.anchorUri || '',
            tags: c.tags || [],
            cardType: c.cardType || 'basic',
          };
          renderFlashcardsPane(container, ctx);
        };
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'rs-mini-link is-danger';
        delBtn.textContent = '删除';
        delBtn.onclick = async () => {
          const res = await window.myIDE.reader.flashcardsDelete({ workspaceRoot: ctx.root, bookId: ctx.book, cardId: c.id });
          if (res?.ok) {
            await loadFlashcardsForBook(ctx, { force: true });
            renderFlashcardsPane(container, ctx);
          } else {
            window.MI?.toast?.(res?.error || '删除闪卡失败', 'err');
          }
        };
        foot.append(editBtn, delBtn);
        item.append(head, back, foot);
        listEl.append(item);
      }
    };
    renderDeckItems();
  }

  function renderGlossaryPane(container, ctx) {
    container.replaceChildren();
    const toolbar = document.createElement('div');
    toolbar.className = 'rs-gl-toolbar';
    const searchInp = document.createElement('input');
    searchInp.type = 'search';
    searchInp.className = 'rs-gl-search';
    searchInp.placeholder = '搜索术语、别名或释义…';
    searchInp.value = glossaryState.query || '';
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'rs-comp-btn accent';
    addBtn.dataset.glAddBtn = '1';
    addBtn.textContent = glossaryState.creating ? '收起' : '+ 添加术语';
    addBtn.onclick = () => {
      glossaryState.creating = !glossaryState.creating;
      glossaryState.editingTerm = null;
      if (glossaryState.creating) {
        const curAnchor = buildBookAnchorUri(ctx.book, { ch: ctx.index || 0, block: ctx.anchor?.block || 0, page: (ctx.index || 0) + 1 });
        glossaryState.draft = glossaryState.draft || { term: '', aliases: '', category: '概念', definition: '', anchorUri: curAnchor };
      } else {
        glossaryState.draft = null;
      }
      renderGlossaryPane(container, ctx);
    };
    const openRawBtn = document.createElement('button');
    openRawBtn.type = 'button';
    openRawBtn.className = 'rs-comp-btn';
    openRawBtn.title = '在伴读目录中直接编辑 glossary.md 源文件';
    openRawBtn.textContent = '原文件';
    openRawBtn.onclick = () => { void openCompanionFile('glossary.md', 'edit'); };
    toolbar.append(searchInp, addBtn, openRawBtn);
    container.append(toolbar);

    if (glossaryState.creating || glossaryState.editingTerm) {
      const d = glossaryState.draft || { term: '', aliases: '', category: '概念', definition: '', anchorUri: '' };
      const form = document.createElement('div');
      form.className = 'rs-fc-form';
      form.dataset.glForm = '1';
      form.innerHTML =
        `<div class="rs-fc-form-title">${glossaryState.editingTerm ? '编辑术语' : '添加术语（实时写入 glossary.md）'}</div>` +
        `<div class="rs-fc-form-row">` +
          `<label class="rs-fc-field"><span>术语名称</span><input type="text" data-gl-term maxlength="120" placeholder="如：注意力机制"/></label>` +
          `<label class="rs-fc-field"><span>分类</span><input type="text" data-gl-cat maxlength="60" placeholder="概念 / 人物 / 地点"/></label>` +
        `</div>` +
        `<label class="rs-fc-field"><span>别名 / 缩写（逗号或顿号分隔）</span><input type="text" data-gl-aliases maxlength="300" placeholder="如：Self-Attention、自注意力"/></label>` +
        `<label class="rs-fc-field"><span>释义</span><textarea data-gl-def rows="3" maxlength="4000" placeholder="简明清晰的释义，正文悬停该术语时将直接浮现…"></textarea></label>` +
        `<div class="rs-fc-form-ops">` +
          `<button type="button" class="rs-comp-btn" data-gl-cancel>取消</button>` +
          `<button type="button" class="rs-primary-btn" data-gl-save>保存术语</button>` +
        `</div>`;
      const termInp = form.querySelector('[data-gl-term]');
      const catInp = form.querySelector('[data-gl-cat]');
      const aliasInp = form.querySelector('[data-gl-aliases]');
      const defInp = form.querySelector('[data-gl-def]');
      termInp.value = d.term || '';
      catInp.value = d.category || '';
      aliasInp.value = Array.isArray(d.aliases) ? d.aliases.join('、') : (d.aliases || '');
      defInp.value = d.definition || '';

      form.querySelector('[data-gl-cancel]').onclick = () => {
        glossaryState.creating = false;
        glossaryState.editingTerm = null;
        glossaryState.draft = null;
        renderGlossaryPane(container, ctx);
      };
      form.querySelector('[data-gl-save]').onclick = async () => {
        const term = termInp.value.trim();
        if (!term) { window.MI?.toast?.('请输入术语名称', 'warn'); termInp.focus(); return; }
        const res = await window.myIDE.reader.glossaryUpsert({
          workspaceRoot: ctx.root,
          bookId: ctx.book,
          matchTerm: glossaryState.editingTerm || undefined,
          entry: {
            term,
            aliases: aliasInp.value.trim(),
            category: catInp.value.trim(),
            definition: defInp.value.trim(),
            anchorUri: d.anchorUri || buildBookAnchorUri(ctx.book, { ch: ctx.index || 0, block: ctx.anchor?.block || 0, page: (ctx.index || 0) + 1 }),
          },
        });
        if (!res?.ok) {
          window.MI?.toast?.(res?.error || '保存术语失败', 'err');
          return;
        }
        glossaryState.terms = Array.isArray(res.terms) ? res.terms : [];
        glossaryState.creating = false;
        glossaryState.editingTerm = null;
        glossaryState.draft = null;
        emitGlossaryChanged(ctx.book, glossaryState.terms);
        renderGlossaryPane(container, ctx);
      };
      container.append(form);
    }

    const listEl = document.createElement('div');
    listEl.className = 'rs-gl-list';
    container.append(listEl);

    const drawTerms = () => {
      listEl.replaceChildren();
      const q = String(glossaryState.query || '').trim().toLowerCase();
      const filtered = (glossaryState.terms || []).filter((t) => {
        if (!q) return true;
        return `${t.term} ${(t.aliases || []).join(' ')} ${t.category || ''} ${t.definition || ''}`.toLowerCase().includes(q);
      });
      if (!filtered.length) {
        const empty = document.createElement('div');
        empty.className = 'rs-glossary-empty';
        empty.innerHTML =
          '<h4>暂无术语条目</h4>' +
          '<p>添加核心概念、人物或专有名词后，阅读正文将自动标出轻柔虚线下划线，悬停即现释义。</p>';
        listEl.append(empty);
        return;
      }
      for (const t of filtered) {
        const card = document.createElement('div');
        card.className = 'rs-gl-item';
        card.dataset.glTermItem = t.term;
        const head = document.createElement('div');
        head.className = 'rs-gl-item-head';
        const name = document.createElement('strong');
        name.textContent = t.term;
        head.append(name);
        if (t.category) {
          const cat = document.createElement('span');
          cat.className = 'rs-gl-cat-pill';
          cat.textContent = t.category;
          head.append(cat);
        }
        card.append(head);
        if (t.aliases?.length) {
          const al = document.createElement('div');
          al.className = 'rs-gl-aliases';
          al.textContent = '别名：' + t.aliases.join(' · ');
          card.append(al);
        }
        if (t.definition) {
          const def = document.createElement('div');
          def.className = 'rs-gl-def';
          def.textContent = t.definition;
          card.append(def);
        }
        const foot = document.createElement('div');
        foot.className = 'rs-fc-item-foot';
        if (t.anchorUri) {
          const jBtn = document.createElement('button');
          jBtn.type = 'button';
          jBtn.className = 'rs-mini-link';
          jBtn.textContent = '回跳来源';
          jBtn.onclick = () => { void window.Reader?.navigateBookAnchor?.(t.anchorUri); };
          foot.append(jBtn);
        }
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'rs-mini-link';
        editBtn.textContent = '编辑';
        editBtn.onclick = () => {
          glossaryState.editingTerm = t.term;
          glossaryState.creating = false;
          glossaryState.draft = {
            term: t.term,
            aliases: t.aliases || [],
            category: t.category || '',
            definition: t.definition || '',
            anchorUri: t.anchorUri || '',
          };
          renderGlossaryPane(container, ctx);
        };
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'rs-mini-link is-danger';
        delBtn.textContent = '删除';
        delBtn.onclick = async () => {
          const res = await window.myIDE.reader.glossaryDelete({ workspaceRoot: ctx.root, bookId: ctx.book, term: t.term });
          if (res?.ok) {
            glossaryState.terms = Array.isArray(res.terms) ? res.terms : [];
            emitGlossaryChanged(ctx.book, glossaryState.terms);
            renderGlossaryPane(container, ctx);
          } else {
            window.MI?.toast?.(res?.error || '删除术语失败', 'err');
          }
        };
        foot.append(editBtn, delBtn);
        card.append(foot);
        listEl.append(card);
      }
    };
    searchInp.oninput = () => {
      glossaryState.query = searchInp.value;
      drawTerms();
    };
    drawTerms();
  }

  function openFlashcardCreator({ front = '', back = '', sourceQuote = '', anchorUri = '', tags = '', cardType = 'basic' } = {}) {
    if (!ensureInit()) return false;
    drawerTab = 'glossary';
    studySubTab = 'flashcards';
    drawerOpen = true;
    flashcardState.reviewing = false;
    flashcardState.editingId = null;
    flashcardState.creating = true;
    flashcardState.draft = { front, back, sourceQuote, anchorUri, tags, cardType };
    syncUi();
    void renderDrawerContent().then(() => {
      const inp = drawerBodyEl?.querySelector('[data-fc-front]');
      if (inp) inp.focus();
    });
    return true;
  }

  function openGlossaryCreator({ term = '', aliases = '', category = '概念', definition = '', anchorUri = '' } = {}) {
    if (!ensureInit()) return false;
    drawerTab = 'glossary';
    studySubTab = 'glossary';
    drawerOpen = true;
    glossaryState.editingTerm = null;
    glossaryState.creating = true;
    glossaryState.draft = { term, aliases, category, definition, anchorUri };
    syncUi();
    void renderDrawerContent().then(() => {
      const inp = drawerBodyEl?.querySelector('[data-gl-def]');
      if (inp) inp.focus();
    });
    return true;
  }

  function refreshOutline() {
    if (!initialized || viewMode !== 'book') return;
    void renderBookRailContent();
  }

  function syncUi() {
    if (!initialized) return;
    const isBook = viewMode === 'book';
    shelfStageSlot.hidden = isBook;
    bookStageSlot.hidden = !isBook;
    shelfRailWrap.hidden = isBook;
    bookRailWrap.hidden = !isBook;

    railEl.style.width = railWidth + 'px';
    railEl.hidden = railCollapsed;
    resizerEl.hidden = railCollapsed;
    rootEl.classList.toggle('is-rail-collapsed', railCollapsed);
    rootEl.classList.toggle('is-book-mode', isBook);
    rootEl.classList.toggle('is-drawer-open', isBook && drawerOpen);
    const expBtn = rootEl.querySelector('[data-rs-expand]');
    if (expBtn) expBtn.hidden = !railCollapsed;

    const showDrawer = isBook && drawerOpen;
    drawerEl.hidden = !showDrawer;
    drawerResizerEl.hidden = !showDrawer;
    drawerEl.style.width = drawerWidth + 'px';

    renderTabbar();

    if (!isBook) {
      window.Bookshelf?.syncSidebarVisible?.(true);
    } else {
      syncBookRailTabs();
      void renderBookRailContent();
    }
  }

  // 挂起当前活跃标签（切到别的标签或切回书架时，保留进度与缓存，不关闭标签）
  function suspendActiveView() {
    if (!currentBook) return;
    const prev = currentBook;
    if (prev.isPdf || prev.isDocx || prev.isCompanionTab) {
      const child = bookStageSlot?.firstElementChild;
      if (child) {
        if (prev.isDocx) {
          const sc = child.querySelector('.rs-docx-scroll');
          if (sc) prev.savedScrollTop = sc.scrollTop;
        }
        prev.domEl = child;
        child.remove();
      }
    } else {
      try { window.Reader?.flush?.(); } catch {}
      const child = bookStageSlot?.firstElementChild;
      if (child?.previewDispose) {
        try { child.previewDispose(); } catch {}
      }
      bookStageSlot?.replaceChildren();
    }
  }

  async function disposeTabResources(tab) {
    if (!tab) return;
    if (tab.isCompanionTab) {
      await flushCompanionTabSave(tab);
    }
    if (currentBook === tab) {
      await flushCompanionSave();
      try { await window.Reader?.sync?.(); } catch {}
      const child = bookStageSlot?.firstElementChild;
      if (child?.previewDispose) {
        try { child.previewDispose(); } catch {}
      }
      bookStageSlot?.replaceChildren();
    }
    if (tab.domEl) {
      if (tab.domEl.previewDispose) {
        try { tab.domEl.previewDispose(); } catch {}
      }
      tab.domEl.remove();
      tab.domEl = null;
    }
    if (!tab.isPdf && !tab.isDocx && !tab.isCompanionTab) {
      try { window.Reader?.release?.(tab); } catch {}
    }
    tab.mounted = false;
  }

  function showShelf() {
    if (!ensureInit()) return;
    void flushCompanionSave();
    void window.ReaderPlus?.flushReadingStats?.();
    window.Reader?.flush?.();
    suspendPipForShelf();
    viewMode = 'shelf';
    railCollapsed = false;
    syncUi();
    window.Bookshelf?.refresh?.();
    window.Shortcuts?.invalidateContext?.();
  }

  function showOutline(tabName = 'toc') {
    if (!ensureInit()) return;
    bookTab = ['toc', 'thumbs', 'notes', 'bookmarks'].includes(tabName) ? tabName : 'toc';
    setRailCollapsed(false);
  }

  async function mountTabIntoStage(tab, opts = {}) {
    if (tab.isCompanionTab) {
      if (tab.domEl) {
        bookStageSlot.replaceChildren(tab.domEl);
      } else {
        const shell = mountCompanionBigTab(tab);
        tab.domEl = shell;
        bookStageSlot.replaceChildren(shell);
      }
      tab.mounted = true;
      return;
    }

    if (tab.isPdf) {
      if (tab.domEl) {
        bookStageSlot.replaceChildren(tab.domEl);
      } else {
        const existingPdf = window.Reader?.getPdfState?.(tab.path);
        const targetPage = Number.isSafeInteger(opts?.pageIndex) && opts.pageIndex >= 0
          ? opts.pageIndex
          : (Number.isSafeInteger(existingPdf?.index) && existingPdf.index > 0 ? existingPdf.index : null);
        if (targetPage != null) window.Reader?.setPendingPdfPage?.(tab.path, targetPage);
        const shell = window.PdfReader.mount({ path: tab.path });
        tab.domEl = shell;
        bookStageSlot.replaceChildren(shell);
        if (targetPage != null) window.Reader?.gotoPdfPage?.(tab.path, targetPage);
      }
      if (Number.isSafeInteger(opts?.pageIndex) && opts.pageIndex >= 0) {
        window.Reader?.gotoPdfPage?.(tab.path, opts.pageIndex);
      }
      tab.mounted = true;
      return;
    }

    if (tab.isDocx) {
      if (tab.domEl) {
        bookStageSlot.replaceChildren(tab.domEl);
        if (Number.isFinite(tab.savedScrollTop)) {
          const sc = tab.domEl.querySelector('.rs-docx-scroll');
          if (sc) sc.scrollTop = tab.savedScrollTop;
        }
      } else {
        const shell = mountDocxBook(tab.path, tab);
        tab.domEl = shell;
        bookStageSlot.replaceChildren(shell);
      }
      if (Number.isSafeInteger(opts?.chapterIndex) && opts.chapterIndex >= 0) {
        window.Reader?.gotoDocxHeading?.(tab.path, opts.chapterIndex);
      }
      tab.mounted = true;
      return;
    }

    if (!tab.readerInfo) {
      bookStageSlot.innerHTML = '<div class="rs-loading">正在打开书籍…</div>';
      try {
        await window.Reader.load(tab);
        tab.title = tab.readerInfo?.title || tab.name;
      } catch (err) {
        tab.error = String(err?.message || err);
      }
      if (currentBook !== tab) return;
    }
    bookStageSlot.replaceChildren();
    window.Reader.mount(tab, bookStageSlot);
    tab.mounted = true;
    if (Number.isSafeInteger(opts?.chapterIndex) && opts.chapterIndex >= 0) {
      try { await window.Reader.goto(opts.chapterIndex, opts.anchor || null); } catch {}
    }
  }

  async function activateTab(tab, opts = {}) {
    if (!tab) return { ok: false };
    await flushCompanionSave();
    void window.ReaderPlus?.flushReadingStats?.();
    if (currentBook === tab && viewMode === 'book' && bookStageSlot.firstElementChild) {
      if (tab.isPdf && Number.isSafeInteger(opts?.pageIndex) && opts.pageIndex >= 0) {
        window.Reader?.gotoPdfPage?.(tab.path, opts.pageIndex);
      } else if (tab.isDocx && Number.isSafeInteger(opts?.chapterIndex) && opts.chapterIndex >= 0) {
        window.Reader?.gotoDocxHeading?.(tab.path, opts.chapterIndex);
      } else if (!tab.isPdf && !tab.isDocx && Number.isSafeInteger(opts?.chapterIndex) && opts.chapterIndex >= 0) {
        try { await window.Reader.goto(opts.chapterIndex, opts.anchor || null); } catch {}
      }
      syncUi();
      return { ok: true, tab };
    }
    if (currentBook && currentBook !== tab) {
      suspendActiveView();
    }
    currentBook = tab;
    viewMode = 'book';
    syncUi();
    if (!bookStageSlot.firstElementChild || currentBook.domEl !== bookStageSlot.firstElementChild) {
      await mountTabIntoStage(tab, opts);
    } else if (opts?.pageIndex != null || opts?.chapterIndex != null) {
      await mountTabIntoStage(tab, opts);
    }
    if (currentBook !== tab) return { ok: true, tab };
    syncUi();
    if (drawerOpen) {
      const effBook = getEffectiveBook();
      const ctx = effBook ? window.Reader?.notesContext?.(effBook) : null;
      const expectedKey = ctx ? `${normalize(ctx.root)}|${ctx.book}` : '';
      if (compState.bookKey !== expectedKey) compState.bookKey = '';
      void renderDrawerContent();
    }
    window.AiPanel?.onPageChange?.();
    scheduleReaderContextSync();
    window.Shortcuts?.invalidateContext?.();
    return { ok: true, tab };
  }

  async function openBook(file, opts = {}) {
    if (!ensureInit()) return { ok: false, error: '阅读空间未就绪' };
    const nf = normalize(file);
    const existing = openTabs.find((t) => normalize(t.path) === nf);
    if (existing) {
      return activateTab(existing, opts);
    }

    // 超出多书标签上限（12）时，自动回收最早打开且非当前的标签
    while (openTabs.length >= MAX_OPEN_TABS) {
      const victimIdx = openTabs.findIndex((t) => t !== currentBook);
      const victim = openTabs.splice(victimIdx >= 0 ? victimIdx : 0, 1)[0];
      if (victim) await disposeTabResources(victim);
    }

    const isPdf = /\.pdf$/i.test(file);
    const isDocx = /\.docx$/i.test(file);
    const name = String(file).split(/[\\/]/).pop() || '书籍';
    const title = name.replace(/\.(txt|epub|cbz|cbr|zip|mobi|azw3|pdf|md|markdown|docx)$/i, '');
    const tab = {
      id: 'rs-book-' + (bookSeq++),
      path: file,
      name,
      title,
      format: formatBadgeOf(file),
      isPdf,
      isDocx,
      reader: !isPdf && !isDocx,
      readerInfo: null,
      readerIndex: 0,
      readerPage: null,
      readerWorkspace: null,
      readerGeneration: 0,
      error: null,
      paneEl: bookStageSlot,
      domEl: null,
      savedScrollTop: 0,
      mounted: false,
    };
    openTabs.push(tab);
    bookTab = 'toc';
    return activateTab(tab, opts);
  }

  async function closeBook(targetPath = null) {
    const tab = targetPath
      ? openTabs.find((t) => normalize(t.path) === normalize(targetPath))
      : currentBook;
    if (!tab) {
      showShelf();
      return;
    }
    const idx = openTabs.indexOf(tab);
    const wasCurrent = currentBook === tab;
    if (idx >= 0) openTabs.splice(idx, 1);
    await disposeTabResources(tab);

    if (wasCurrent) {
      currentBook = null;
      compState.bookKey = '';
      if (openTabs.length > 0) {
        const nextTab = openTabs[Math.min(idx, openTabs.length - 1)];
        await activateTab(nextTab);
      } else {
        setDrawerOpen(false);
        showShelf();
      }
    } else {
      renderTabbar();
    }
  }

  function enter({ showHome = false } = {}) {
    if (!ensureInit()) return;
    active = true;
    window.Bookshelf?.show?.();
    adoptBookshelfDom();
    refreshLibraries();
    rootEl.classList.remove('hidden');
    if (showHome || !currentBook) viewMode = 'shelf';
    syncUi();
    mountAiQuickBar();
    syncAiButtonState(typeof window.App?.isAiVisible === 'function' ? window.App.isAiVisible() : false);
    void window.ReaderPlus?.migrateLegacyReadingStats?.(
      window.Reader?.workspaceInfo?.()?.root || window.App?.getBookshelfRoot?.() || ''
    );
  }

  function leave() {
    if (!initialized) return;
    void closePipVideo();
    void flushCompanionSave();
    void window.ReaderPlus?.flushReadingStats?.();
    window.Reader?.flush?.();
    closeCompanionMoreMenu();
    active = false;
    const quickBar = document.getElementById('ai-reader-quickbar');
    if (quickBar) quickBar.hidden = true;
    rootEl.classList.add('hidden');
    restoreBookshelfDom();
    window.Bookshelf?.hide?.();
  }

  // =========================================================================
  // P2：翻页自动轻同步上下文（300ms 防抖 + AI 面板关闭时零冗余开销）
  // =========================================================================
  let ctxSyncTimer = null;
  let pendingSyncOverride = null;

  function buildBookAnchorUri(bookId, { ch = 0, block = 0, page = 1 } = {}) {
    if (!bookId) return '';
    const safeCh = Number.isSafeInteger(ch) && ch >= 0 ? ch : 0;
    const safeBlock = Number.isSafeInteger(block) && block >= 0 ? block : 0;
    const safePage = Number.isSafeInteger(page) && page >= 1 ? page : 1;
    return `kira-book://${encodeURIComponent(bookId)}?ch=${safeCh}&block=${safeBlock}&page=${safePage}`;
  }

  async function collectCurrentReaderContext(override = null) {
    const tab = getEffectiveBook(currentBook) || window.Viewer?.activeTab || null;
    if (!tab && !override?.bookPath) return null;
    const ctx = window.Reader?.notesContext?.(tab) || null;
    let state = {};
    try { state = window.Reader?.state?.() || {}; } catch {}
    const bookPath = override?.bookPath || tab?.path || state.path || '';
    const bookTitle = override?.bookTitle || tab?.title || state.title || (bookPath ? bookPath.split(/[\\/]/).pop() : '');
    const bookId = ctx?.book || tab?.bookId || state.book || '';
    let chapterTitle = override?.chapterTitle || '';
    let pageLabel = override?.pageLabel || '';
    let excerpt = override?.excerpt || '';
    let ch = Number.isSafeInteger(override?.chapterIndex) ? override.chapterIndex : (Number.isSafeInteger(ctx?.index) ? ctx.index : (Number.isSafeInteger(tab?.readerIndex) ? tab.readerIndex : 0));
    let block = Number.isSafeInteger(override?.block) ? override.block : (ctx?.anchor?.block || 0);
    let page = Number.isSafeInteger(override?.page) ? override.page : (ch + 1);

    if (tab?.isPdf) {
      const idx = Number.isSafeInteger(override?.pageIndex) ? override.pageIndex : (Number.isSafeInteger(tab.pdfPageIndex) ? tab.pdfPageIndex : (ctx?.index || 0));
      const total = tab.pdfPageCount || state.count || 0;
      ch = idx;
      page = idx + 1;
      pageLabel = pageLabel || (total ? `P.${idx + 1}/${total}` : `P.${idx + 1}`);
      if (!chapterTitle) chapterTitle = `第 ${idx + 1} 页`;
      if (!excerpt && tab.domEl?.__pdfApi?.getPageText) {
        try { excerpt = String(await tab.domEl.__pdfApi.getPageText(idx) || '').trim().slice(0, 2200); } catch {}
      }
    } else if (tab?.isDocx) {
      pageLabel = pageLabel || 'DOCX';
      if (!chapterTitle) chapterTitle = tab.docxCurrentHeading || '正文';
      if (!excerpt && tab.domEl) {
        const bodyEl = tab.domEl.querySelector('.rs-docx-article, .docx');
        if (bodyEl) excerpt = String(bodyEl.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 2200);
      }
    } else {
      const chapters = tab?.readerInfo?.chapters || [];
      const total = chapters.length || state.count || 0;
      const curCh = chapters[ch];
      if (!chapterTitle) chapterTitle = (typeof curCh === 'string' ? curCh : curCh?.title) || ctx?.chapterTitle || (total ? `第 ${ch + 1} 章` : '');
      if (!pageLabel && total > 0) pageLabel = `${ch + 1}/${total} 章`;
      if (!excerpt) {
        try {
          const article = bookStageSlot?.querySelector?.('.reader-article') || document.querySelector('.reader-view .reader-article');
          if (article) {
            const scrollEl = article.closest('.reader-scroll');
            if (scrollEl) {
              const sRect = scrollEl.getBoundingClientRect();
              const visible = [];
              let chars = 0;
              for (const child of article.children) {
                if (child.classList?.contains('rp-bilingual-tr')) continue;
                const r = child.getBoundingClientRect();
                if (r.bottom < sRect.top - 40) continue;
                if (r.top > sRect.bottom + 240 && chars > 400) break;
                const t = String(child.textContent || '').trim();
                if (t) {
                  visible.push(t);
                  chars += t.length;
                  if (chars >= 2000) break;
                }
              }
              excerpt = visible.join('\n').slice(0, 2200);
            }
            if (!excerpt) excerpt = String(article.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 2200);
          }
        } catch {}
      }
    }

    const anchorUri = override?.anchorUri || buildBookAnchorUri(bookId, { ch, block, page });
    return { bookTitle, bookPath, bookId, chapterTitle, pageLabel, excerpt, anchorUri, chapterIndex: ch, block, page };
  }

  function scheduleReaderContextSync(override = null, { immediate = false } = {}) {
    if (!window.AiPanel?.syncReaderContext) return;
    if (!immediate && !window.AiPanel?.isReaderSyncNeeded?.()) {
      if (ctxSyncTimer) { clearTimeout(ctxSyncTimer); ctxSyncTimer = null; }
      pendingSyncOverride = null;
      return;
    }
    if (override) pendingSyncOverride = override;
    if (ctxSyncTimer) { clearTimeout(ctxSyncTimer); ctxSyncTimer = null; }
    const run = async () => {
      ctxSyncTimer = null;
      const payloadOverride = pendingSyncOverride;
      pendingSyncOverride = null;
      if (!immediate && !window.AiPanel?.isReaderSyncNeeded?.()) return;
      const data = await collectCurrentReaderContext(payloadOverride);
      if (data) window.AiPanel.syncReaderContext({ ...data, force: immediate });
    };
    if (immediate) void run();
    else ctxSyncTimer = setTimeout(run, 300);
  }

  function notifyLocationChanged(override = null) {
    scheduleReaderContextSync(override, { immediate: false });
  }

  // =========================================================================
  // P2：可自定义 AI 伴读提示词模板（动态渲染 + 管理弹窗 + 目标直出引导）
  // =========================================================================
  const PROMPT_TARGET_META = {
    chat: { label: '对话回答', badge: '', short: '对话' },
    append_index: { label: '追加到伴读 index.md', badge: '→ index', short: '追加 index' },
    new_md: { label: '新建专题 .md 到伴读目录', badge: '→ .md', short: '新建 .md' },
    new_drawio: { label: '新建概念图 .drawio 到伴读目录', badge: '→ .drawio', short: '新建 .drawio' },
  };
  const PROMPT_FALLBACK_TEMPLATES = [
    { id: 'deep_explain', name: '精讲拆解', icon: 'sparkles', prompt: '请结合《{{book_title}}》当前章节「{{chapter_title}}」的上下文与选中片段「{{selection}}」，由浅入深拆解核心概念、论证逻辑与隐含前提，并举一个贴近实际的例子帮助理解；引用原文位置时请附带锚点 {{anchor_uri}}。', outputTarget: 'chat', builtin: true, enabled: true },
    { id: 'chapter_summary', name: '章节核心总结', icon: 'list', prompt: '请提炼《{{book_title}}》「{{chapter_title}}」的核心观点、知识脉络与关键结论，整理为结构化 Markdown 小节追加到主笔记 {{index_path}}，重要论点旁附上可回跳的原文锚点 {{anchor_uri}}。', outputTarget: 'append_index', builtin: true, enabled: true },
    { id: 'concept_diagram', name: '概念关系图（直出 .drawio 到伴读目录）', icon: 'diagram', prompt: '请梳理《{{book_title}}》「{{chapter_title}}」中的核心概念、层级结构与因果/依赖关系，生成清晰可读的标准 draw.io XML 图表并直接写入伴读目录 {{diagram_path}}（保持布局整洁、节点简洁、连线无交叉）。', outputTarget: 'new_drawio', builtin: true, enabled: true },
    { id: 'topic_note', name: '专题笔记沉淀（直出 .md 到伴读目录）', icon: 'note', prompt: '请围绕《{{book_title}}》「{{chapter_title}}」及当前重点片段，沉淀一篇独立的专题 Markdown 笔记并保存到伴读目录 {{note_path}}，包含核心结论、要点展开、延伸思考与原文回跳链接 {{anchor_uri}}。', outputTarget: 'new_md', builtin: true, enabled: true },
    { id: 'bilingual_translate', name: '双语精译与长难句解析', icon: 'translate', prompt: '请对《{{book_title}}》「{{chapter_title}}」的选中文本进行准确自然的逐句双语对照翻译，并对关键术语、长难句语法结构及语境细节做简明解析。', outputTarget: 'chat', builtin: true, enabled: true },
    { id: 'feynman_quiz', name: '费曼自测出题', icon: 'quiz', prompt: '请基于《{{book_title}}》「{{chapter_title}}」的内容，用费曼学习法出 3 道由浅入深的自测思考题考考我（先只出题不给答案，等我回答后再逐题点评，并附上对应原文锚点 {{anchor_uri}}）。', outputTarget: 'chat', builtin: true, enabled: true },
  ];
  const PROMPT_FALLBACK_VARS = [
    { key: 'book_title', token: '{{book_title}}', label: '书名' },
    { key: 'chapter_title', token: '{{chapter_title}}', label: '章节标题' },
    { key: 'anchor_uri', token: '{{anchor_uri}}', label: '原文锚点' },
    { key: 'selection', token: '{{selection}}', label: '选中原文' },
    { key: 'context', token: '{{context}}', label: '当前上下文' },
    { key: 'companion_dir', token: '{{companion_dir}}', label: '伴读目录' },
    { key: 'index_path', token: '{{index_path}}', label: '主笔记路径' },
    { key: 'diagram_path', token: '{{diagram_path}}', label: '图表路径' },
    { key: 'note_path', token: '{{note_path}}', label: '专题路径' },
  ];

  let promptStoreState = { loaded: false, templates: PROMPT_FALLBACK_TEMPLATES.slice(), templateVars: PROMPT_FALLBACK_VARS.slice() };
  const promptSubscribers = new Set();

  function promptIconSvg(iconName) {
    const icons = {
      sparkles: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l1.4 4.1L13.5 7.5l-4.1 1.4L8 13l-1.4-4.1L2.5 7.5l4.1-1.4z"/></svg>',
      list: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.2h10M3 8h10M3 11.8h6.5"/></svg>',
      diagram: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="2.5" width="4.4" height="3.2" rx=".6"/><rect x="9.4" y="2.5" width="4.4" height="3.2" rx=".6"/><rect x="5.8" y="10.3" width="4.4" height="3.2" rx=".6"/><path d="M4.4 5.7v2.3h7.2V5.7M8 8v2.3"/></svg>',
      note: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h6l3 3v8h-9z"/><path d="M9.5 2.5v3h3M5.5 8.5h5M5.5 11h3.5"/></svg>',
      translate: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.2h6.5M5.7 2.8v1.4M3.5 4.2c.6 2.3 1.9 4.2 3.8 5.4M7.7 4.2c-.6 2.1-2 4-4.2 5.4M8.5 13l2.2-5.6L13 13M9.3 11.1h2.9"/></svg>',
      quiz: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.8"/><path d="M6.3 6.3a1.8 1.8 0 0 1 3.4.7c0 1.1-1.7 1.3-1.7 2.4"/><circle cx="8" cy="11.6" r=".6" fill="currentColor" stroke="none"/></svg>',
      bookmark: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h8a1 1 0 0 1 1 1v10l-5-3-5 3v-10a1 1 0 0 1 1-1z"/></svg>',
    };
    return icons[iconName] || icons.sparkles;
  }

  function emitPromptTemplatesChanged() {
    for (const fn of promptSubscribers) {
      try { fn(promptStoreState.templates); } catch {}
    }
    window.dispatchEvent(new CustomEvent('reader-prompts-changed', { detail: { templates: promptStoreState.templates } }));
  }

  async function loadPromptTemplates({ force = false } = {}) {
    if (promptStoreState.loaded && !force) return promptStoreState.templates.slice();
    if (window.myIDE?.reader?.promptsList) {
      try {
        const res = await window.myIDE.reader.promptsList({ includeDisabled: true });
        if (res?.ok && Array.isArray(res.templates)) {
          promptStoreState.templates = res.templates;
          if (Array.isArray(res.templateVars) && res.templateVars.length) promptStoreState.templateVars = res.templateVars;
          promptStoreState.loaded = true;
          return promptStoreState.templates.slice();
        }
      } catch {}
    }
    promptStoreState.loaded = true;
    return promptStoreState.templates.slice();
  }

  function renderPromptTemplateText(template, vars = {}) {
    const raw = typeof template === 'string' ? template : String(template?.prompt || '');
    const rendered = raw.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
      if (Object.prototype.hasOwnProperty.call(vars, key)) {
        const val = vars[key];
        return val == null ? '' : String(val);
      }
      return match;
    });
    const target = template?.outputTarget || 'chat';
    if (target === 'append_index') {
      return rendered + '\n\n【输出约定】请以可直接追加到伴读主笔记 index.md 的结构化 Markdown 小节格式输出（保留要点层级与原文锚点链接），回复后我可一键追加写入。';
    }
    if (target === 'new_md') {
      return rendered + '\n\n【输出约定】请输出一篇完整的独立 Markdown 专题笔记（含标题、核心结论、要点展开与原文回跳锚点），回复后我可一键直存为伴读 .md 文件。';
    }
    if (target === 'new_drawio') {
      return rendered + '\n\n【输出约定】请输出完整、可直接保存的 draw.io 标准 XML（包含 `<mxfile>...</mxfile>` 完整结构，节点精炼且排版不重叠），回复后我可一键直存为伴读 .drawio 图表。';
    }
    return rendered;
  }

  function shortTemplateChipLabel(name) {
    const clean = String(name || '').replace(/（[^）]*）|\([^)]*\)/g, '').trim();
    return clean.length > 10 ? clean.slice(0, 10) + '…' : (clean || '模板');
  }

  async function buildTemplateContextVars({ bookTitle = '', chapterTitle = '', selection = '', context = '', anchorUri = '' } = {}) {
    const compDir = compState.binding?.dirName || (bookTitle ? `阅读笔记/${bookTitle}` : '阅读笔记');
    const cleanCh = String(chapterTitle || '当前章节').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 24);
    return {
      book_title: bookTitle || '当前书籍',
      chapter_title: chapterTitle || '当前章节',
      anchor_uri: anchorUri || '',
      selection: selection || '(当前章节重点内容)',
      context: String(context || '').slice(0, 1800),
      companion_dir: compDir,
      index_path: `${compDir}/index.md`,
      diagram_path: `${compDir}/${cleanCh}-概念图.drawio`,
      note_path: `${compDir}/${cleanCh}-专题笔记.md`,
    };
  }

  async function runPromptTemplateOnCurrentBook(template, extra = {}) {
    if (!template) return false;
    const base = await collectCurrentReaderContext(extra.override || null);
    if (!base) {
      window.MI?.toast?.('请先打开一本书籍再使用 AI 伴读', 'warn');
      return false;
    }
    const selection = extra.selection || window.getSelection?.()?.toString?.().trim() || '';
    const excerpt = extra.excerpt || selection || base.excerpt || '';
    const vars = await buildTemplateContextVars({
      bookTitle: base.bookTitle,
      chapterTitle: base.chapterTitle,
      selection: selection || excerpt.slice(0, 300),
      context: excerpt,
      anchorUri: base.anchorUri,
    });
    const prompt = renderPromptTemplateText(template, vars);
    return Boolean(window.AiPanel?.askWithReaderContext?.({
      prompt,
      bookTitle: base.bookTitle,
      chapterTitle: base.chapterTitle,
      pageLabel: base.pageLabel,
      anchorUri: base.anchorUri,
      excerpt: excerpt.slice(0, 6000),
      bookPath: base.bookPath,
      outputTarget: template.outputTarget || 'chat',
      templateName: template.name || '',
      autoSend: extra.autoSend !== false,
    }));
  }

  async function populateAiPopover(popoverEl, { onRunTemplate, onManage } = {}) {
    if (!popoverEl) return;
    const templates = await loadPromptTemplates();
    const enabled = templates.filter((t) => t.enabled !== false);
    popoverEl.replaceChildren();
    for (const tpl of enabled) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rs-ai-tpl-item';
      btn.dataset.readerAiTpl = tpl.id;
      const meta = PROMPT_TARGET_META[tpl.outputTarget] || PROMPT_TARGET_META.chat;
      btn.innerHTML = `<span class="rs-ai-tpl-ic">${promptIconSvg(tpl.icon)}</span><span class="rs-ai-tpl-name"></span>`
        + (meta.badge ? `<span class="rs-ai-tpl-badge" data-target="${tpl.outputTarget}">${meta.badge}</span>` : '');
      btn.querySelector('.rs-ai-tpl-name').textContent = tpl.name;
      btn.onclick = () => {
        const details = popoverEl.closest('details');
        if (details) details.open = false;
        if (typeof onRunTemplate === 'function') onRunTemplate(tpl);
        else void runPromptTemplateOnCurrentBook(tpl);
      };
      popoverEl.append(btn);
    }
    const sep = document.createElement('div');
    sep.className = 'rs-ai-tpl-sep';
    const mgr = document.createElement('button');
    mgr.type = 'button';
    mgr.className = 'rs-ai-tpl-manage';
    mgr.dataset.readerAiManage = '1';
    mgr.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M8 2.2v1.6M8 12.2v1.6M2.2 8h1.6M12.2 8h1.6M3.9 3.9l1.1 1.1M11 11l1.1 1.1M12.1 3.9L11 5M5 11l-1.1 1.1"/></svg><span>管理伴读模板…</span>';
    mgr.onclick = () => {
      const details = popoverEl.closest('details');
      if (details) details.open = false;
      if (typeof onManage === 'function') onManage();
      else void openPromptManagerModal();
    };
    popoverEl.append(sep, mgr);
  }

  async function renderAiQuickBar(quickBarEl, { onRunTemplate } = {}) {
    if (!quickBarEl) return;
    const render = (list) => {
      if (!quickBarEl.isConnected) return;
      quickBarEl.replaceChildren();
      const enabled = (list || []).filter((t) => t.enabled !== false);
      for (const tpl of enabled) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'rs-chip-btn';
        b.dataset.rsQuickTpl = tpl.id;
        b.title = tpl.name + (PROMPT_TARGET_META[tpl.outputTarget]?.badge ? ` (${PROMPT_TARGET_META[tpl.outputTarget].label})` : '');
        b.textContent = shortTemplateChipLabel(tpl.name);
        b.onclick = () => {
          if (typeof onRunTemplate === 'function') onRunTemplate(tpl);
          else void runPromptTemplateOnCurrentBook(tpl);
        };
        quickBarEl.append(b);
      }
      const manageBtn = document.createElement('button');
      manageBtn.type = 'button';
      manageBtn.className = 'rs-chip-btn is-manage';
      manageBtn.dataset.rsManagePrompts = '1';
      manageBtn.title = '管理伴读提示词模板';
      manageBtn.setAttribute('aria-label', '管理伴读提示词模板');
      manageBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M8 2.2v1.6M8 12.2v1.6M2.2 8h1.6M12.2 8h1.6"/></svg><span>管理</span>';
      manageBtn.onclick = () => void openPromptManagerModal();
      quickBarEl.append(manageBtn);
    };
    const templates = await loadPromptTemplates();
    render(templates);
    if (!quickBarEl.__promptSubBound) {
      quickBarEl.__promptSubBound = true;
      const listener = (nextList) => {
        if (!quickBarEl.isConnected) { promptSubscribers.delete(listener); return; }
        render(nextList);
      };
      promptSubscribers.add(listener);
    }
  }

  let promptModalEl = null;
  async function openPromptManagerModal() {
    if (promptModalEl && promptModalEl.isConnected) {
      promptModalEl.remove();
      promptModalEl = null;
    }
    await loadPromptTemplates({ force: true });

    const backdrop = document.createElement('div');
    backdrop.className = 'rs-prompt-modal-backdrop';
    backdrop.dataset.rsPromptModal = '1';
    const dialog = document.createElement('div');
    dialog.className = 'rs-prompt-modal';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', '管理伴读提示词模板');
    dialog.innerHTML = `
      <div class="rs-pm-head">
        <div class="rs-pm-title-wrap">
          <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l1.4 4.1L13.5 7.5l-4.1 1.4L8 13l-1.4-4.1L2.5 7.5l4.1-1.4z"/></svg>
          <h3>管理 AI 伴读提示词模板</h3>
        </div>
        <button type="button" class="rs-pm-close" data-pm-close aria-label="关闭">&times;</button>
      </div>
      <div class="rs-pm-body">
        <div class="rs-pm-left">
          <div class="rs-pm-list-head">
            <span class="rs-pm-sub">模板列表（可启停、排序）</span>
            <button type="button" class="rs-pm-btn is-primary" data-pm-new>+ 新建模板</button>
          </div>
          <div class="rs-pm-list" data-pm-list></div>
        </div>
        <div class="rs-pm-right">
          <div class="rs-pm-form-title" data-pm-form-title>编辑模板</div>
          <label class="rs-pm-field">
            <span>模板名称</span>
            <input type="text" data-pm-name maxlength="120" placeholder="例如：批判性追问 / 术语速查"/>
          </label>
          <div class="rs-pm-row">
            <label class="rs-pm-field">
              <span>输出目标</span>
              <select data-pm-target>
                <option value="chat">仅对话回答（chat）</option>
                <option value="append_index">追加到主笔记 index.md（append_index）</option>
                <option value="new_md">新建专题 .md 到伴读目录（new_md）</option>
                <option value="new_drawio">新建概念图 .drawio 到伴读目录（new_drawio）</option>
              </select>
            </label>
            <label class="rs-pm-check">
              <input type="checkbox" data-pm-enabled checked/>
              <span>在菜单中启用</span>
            </label>
          </div>
          <label class="rs-pm-field rs-pm-field-grow">
            <span>提示词内容</span>
            <textarea data-pm-prompt rows="7" maxlength="12000" placeholder="输入提示词，可使用下方变量占位符…"></textarea>
          </label>
          <div class="rs-pm-vars">
            <span class="rs-pm-vars-lbl">插入变量：</span>
            <div class="rs-pm-vars-chips" data-pm-vars></div>
          </div>
          <div class="rs-pm-form-actions">
            <span class="rs-pm-status" data-pm-status></span>
            <button type="button" class="rs-pm-btn" data-pm-cancel-new style="display:none">取消新建</button>
            <button type="button" class="rs-pm-btn is-primary" data-pm-save>保存模板</button>
          </div>
        </div>
      </div>
      <div class="rs-pm-foot">
        <button type="button" class="rs-pm-btn" data-pm-reset>恢复默认内置模板</button>
        <button type="button" class="rs-pm-btn" data-pm-done>完成</button>
      </div>
    `;
    backdrop.append(dialog);
    document.body.append(backdrop);
    promptModalEl = backdrop;
    syncPipOverlay();

    const listEl = dialog.querySelector('[data-pm-list]');
    const formTitleEl = dialog.querySelector('[data-pm-form-title]');
    const nameInput = dialog.querySelector('[data-pm-name]');
    const targetSelect = dialog.querySelector('[data-pm-target]');
    const enabledCheck = dialog.querySelector('[data-pm-enabled]');
    const promptInput = dialog.querySelector('[data-pm-prompt]');
    const varsEl = dialog.querySelector('[data-pm-vars]');
    const statusEl = dialog.querySelector('[data-pm-status]');
    const saveBtn = dialog.querySelector('[data-pm-save]');
    const newBtn = dialog.querySelector('[data-pm-new]');
    const cancelNewBtn = dialog.querySelector('[data-pm-cancel-new]');
    const resetBtn = dialog.querySelector('[data-pm-reset]');

    let editingId = promptStoreState.templates[0]?.id || null;
    let isCreating = false;

    const setStatus = (msg, isErr = false) => {
      statusEl.textContent = msg || '';
      statusEl.classList.toggle('is-err', isErr);
    };

    for (const v of promptStoreState.templateVars) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'rs-pm-var-chip';
      chip.textContent = v.label;
      chip.title = `${v.token}${v.description ? ' — ' + v.description : ''}`;
      chip.onclick = () => {
        const start = promptInput.selectionStart ?? promptInput.value.length;
        const end = promptInput.selectionEnd ?? start;
        const val = promptInput.value;
        promptInput.value = val.slice(0, start) + v.token + val.slice(end);
        promptInput.focus();
        promptInput.selectionStart = promptInput.selectionEnd = start + v.token.length;
      };
      varsEl.append(chip);
    }

    const syncForm = () => {
      if (isCreating) {
        formTitleEl.textContent = '新建自定义模板';
        nameInput.value = '';
        targetSelect.value = 'chat';
        enabledCheck.checked = true;
        promptInput.value = '请结合《{{book_title}}》「{{chapter_title}}」的上下文与选中片段「{{selection}}」进行分析，并附带原文锚点 {{anchor_uri}}。';
        cancelNewBtn.style.display = '';
        saveBtn.textContent = '创建并保存';
        return;
      }
      cancelNewBtn.style.display = 'none';
      saveBtn.textContent = '保存修改';
      const tpl = promptStoreState.templates.find((t) => t.id === editingId) || promptStoreState.templates[0];
      if (!tpl) return;
      editingId = tpl.id;
      formTitleEl.textContent = tpl.builtin ? `编辑内置模板：${tpl.name}` : `编辑自定义模板：${tpl.name}`;
      nameInput.value = tpl.name;
      targetSelect.value = tpl.outputTarget || 'chat';
      enabledCheck.checked = tpl.enabled !== false;
      promptInput.value = tpl.prompt || '';
    };

    const renderList = () => {
      listEl.replaceChildren();
      const templates = promptStoreState.templates;
      templates.forEach((tpl, idx) => {
        const row = document.createElement('div');
        row.className = 'rs-pm-item' + (!isCreating && editingId === tpl.id ? ' active' : '') + (tpl.enabled === false ? ' is-disabled' : '');
        row.dataset.pmId = tpl.id;
        const meta = PROMPT_TARGET_META[tpl.outputTarget] || PROMPT_TARGET_META.chat;
        row.innerHTML = `
          <label class="rs-pm-toggle" title="启用/停用">
            <input type="checkbox" ${tpl.enabled !== false ? 'checked' : ''} data-pm-item-toggle/>
          </label>
          <div class="rs-pm-item-main">
            <div class="rs-pm-item-name"></div>
            <div class="rs-pm-item-meta">
              <span class="rs-pm-tag" data-target="${tpl.outputTarget}">${meta.short}</span>
              ${tpl.builtin ? '<span class="rs-pm-tag is-builtin">内置</span>' : '<span class="rs-pm-tag is-custom">自定义</span>'}
            </div>
          </div>
          <div class="rs-pm-item-ops">
            <button type="button" class="rs-pm-op" data-pm-up title="上移" ${idx === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="rs-pm-op" data-pm-down title="下移" ${idx === templates.length - 1 ? 'disabled' : ''}>↓</button>
            ${!tpl.builtin ? '<button type="button" class="rs-pm-op is-del" data-pm-del title="删除">×</button>' : ''}
          </div>
        `;
        row.querySelector('.rs-pm-item-name').textContent = tpl.name;
        row.onclick = (e) => {
          if (e.target.closest('button, input, label')) return;
          isCreating = false;
          editingId = tpl.id;
          setStatus('');
          renderList();
          syncForm();
        };
        row.querySelector('[data-pm-item-toggle]').onchange = async (e) => {
          const res = await window.myIDE.reader.promptsUpdate(tpl.id, { enabled: e.target.checked });
          if (res?.ok && Array.isArray(res.templates)) {
            promptStoreState.templates = res.templates;
            emitPromptTemplatesChanged();
            renderList();
            if (editingId === tpl.id && !isCreating) enabledCheck.checked = e.target.checked;
          } else {
            setStatus(res?.error || '更新失败', true);
          }
        };
        row.querySelector('[data-pm-up]')?.addEventListener('click', async () => {
          if (idx <= 0) return;
          const ids = templates.map((t) => t.id);
          [ids[idx - 1], ids[idx]] = [ids[idx], ids[idx - 1]];
          const res = await window.myIDE.reader.promptsReorder(ids);
          if (res?.ok && Array.isArray(res.templates)) {
            promptStoreState.templates = res.templates;
            emitPromptTemplatesChanged();
            renderList();
          }
        });
        row.querySelector('[data-pm-down]')?.addEventListener('click', async () => {
          if (idx >= templates.length - 1) return;
          const ids = templates.map((t) => t.id);
          [ids[idx], ids[idx + 1]] = [ids[idx + 1], ids[idx]];
          const res = await window.myIDE.reader.promptsReorder(ids);
          if (res?.ok && Array.isArray(res.templates)) {
            promptStoreState.templates = res.templates;
            emitPromptTemplatesChanged();
            renderList();
          }
        });
        row.querySelector('[data-pm-del]')?.addEventListener('click', async () => {
          const res = await window.myIDE.reader.promptsDelete(tpl.id);
          if (res?.ok && Array.isArray(res.templates)) {
            promptStoreState.templates = res.templates;
            if (editingId === tpl.id) editingId = res.templates[0]?.id || null;
            emitPromptTemplatesChanged();
            renderList();
            syncForm();
            setStatus('已删除自定义模板');
          } else {
            setStatus(res?.error || '删除失败', true);
          }
        });
        listEl.append(row);
      });
    };

    newBtn.onclick = () => {
      isCreating = true;
      setStatus('');
      renderList();
      syncForm();
      nameInput.focus();
    };
    cancelNewBtn.onclick = () => {
      isCreating = false;
      setStatus('');
      renderList();
      syncForm();
    };
    saveBtn.onclick = async () => {
      const name = nameInput.value.trim();
      const prompt = promptInput.value.trim();
      const outputTarget = targetSelect.value;
      const enabled = enabledCheck.checked;
      if (!name) { setStatus('请输入模板名称', true); nameInput.focus(); return; }
      if (!prompt) { setStatus('请输入提示词内容', true); promptInput.focus(); return; }
      saveBtn.disabled = true;
      try {
        if (isCreating) {
          const res = await window.myIDE.reader.promptsAdd({ name, prompt, outputTarget, enabled, icon: outputTarget === 'new_drawio' ? 'diagram' : (outputTarget === 'new_md' ? 'note' : 'sparkles') });
          if (!res?.ok) throw Error(res?.error || '创建失败');
          promptStoreState.templates = res.templates;
          isCreating = false;
          editingId = res.template?.id || promptStoreState.templates[promptStoreState.templates.length - 1]?.id;
          emitPromptTemplatesChanged();
          renderList();
          syncForm();
          setStatus('已新增并保存');
        } else if (editingId) {
          const res = await window.myIDE.reader.promptsUpdate(editingId, { name, prompt, outputTarget, enabled });
          if (!res?.ok) throw Error(res?.error || '保存失败');
          promptStoreState.templates = res.templates;
          emitPromptTemplatesChanged();
          renderList();
          syncForm();
          setStatus('已保存修改');
        }
      } catch (err) {
        setStatus(err?.message || String(err), true);
      } finally {
        saveBtn.disabled = false;
      }
    };
    resetBtn.onclick = async () => {
      const res = await window.myIDE.reader.promptsReset({ keepCustom: true });
      if (res?.ok && Array.isArray(res.templates)) {
        promptStoreState.templates = res.templates;
        isCreating = false;
        editingId = res.templates[0]?.id || null;
        emitPromptTemplatesChanged();
        renderList();
        syncForm();
        setStatus('已恢复内置模板默认配置');
      } else {
        setStatus(res?.error || '恢复默认失败', true);
      }
    };

    const close = () => {
      backdrop.remove();
      if (promptModalEl === backdrop) promptModalEl = null;
      document.removeEventListener('keydown', onEsc);
      syncPipOverlay();
    };
    const onEsc = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onEsc);
    dialog.querySelector('[data-pm-close]').onclick = close;
    dialog.querySelector('[data-pm-done]').onclick = close;
    backdrop.onclick = (e) => { if (e.target === backdrop) close(); };

    renderList();
    syncForm();
    return { close };
  }

  window.ReaderPromptsUI = {
    loadPromptTemplates,
    populateAiPopover,
    renderAiQuickBar,
    openPromptManagerModal,
    runPromptTemplateOnCurrentBook,
    renderPromptTemplateText,
    subscribe: (fn) => { promptSubscribers.add(fn); return () => promptSubscribers.delete(fn); },
  };

  // =========================================================================
  // P4：阅读态可拖拽悬浮视频小窗（原生 WebContentsView 实时边界同步 + 生命周期隔离）
  // =========================================================================
  const PIP_MIN_W = 300;
  const PIP_MIN_H = 200;
  const pipState = {
    open: false,
    minimized: false,
    loaded: false,
    suspendedByOverlay: false,
    suspendedByShelf: false,
    url: '',
    title: '视频小窗',
    x: 0,
    y: 0,
    width: 420,
    height: 296,
    positioned: false,
    urlBarOpen: true,
  };
  let pipToggleBtn = null;
  let pipShellEl = null;
  let pipHeaderEl = null;
  let pipTitleEl = null;
  let pipBarEl = null;
  let pipInputEl = null;
  let pipStageEl = null;
  let pipEmptyEl = null;
  let pipResizeEl = null;
  let pipResizeObserver = null;
  let pipBoundsRaf = 0;

  function clampPipGeometry(x, y, width, height) {
    const vw = Math.max(480, window.innerWidth || 1280);
    const vh = Math.max(360, window.innerHeight || 800);
    const maxW = Math.max(PIP_MIN_W, Math.floor(vw * 0.85));
    const maxH = Math.max(PIP_MIN_H, Math.floor(vh * 0.85));
    const w = Math.max(PIP_MIN_W, Math.min(maxW, Math.round(width)));
    const h = Math.max(PIP_MIN_H, Math.min(maxH, Math.round(height)));
    const nx = Math.max(8, Math.min(Math.max(8, vw - w - 8), Math.round(x)));
    const ny = Math.max(40, Math.min(Math.max(40, vh - (pipState.minimized ? 44 : h) - 8), Math.round(y)));
    return { x: nx, y: ny, width: w, height: h };
  }

  function applyPipShellRect() {
    if (!pipShellEl) return;
    if (!pipState.positioned) {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const initGeom = clampPipGeometry(vw - pipState.width - 28, vh - pipState.height - 36, pipState.width, pipState.height);
      pipState.x = initGeom.x;
      pipState.y = initGeom.y;
      pipState.width = initGeom.width;
      pipState.height = initGeom.height;
      pipState.positioned = true;
    } else {
      const clamped = clampPipGeometry(pipState.x, pipState.y, pipState.width, pipState.height);
      pipState.x = clamped.x;
      pipState.y = clamped.y;
      pipState.width = clamped.width;
      pipState.height = clamped.height;
    }
    pipShellEl.style.left = `${pipState.x}px`;
    pipShellEl.style.top = `${pipState.y}px`;
    pipShellEl.style.width = `${pipState.width}px`;
    pipShellEl.style.height = pipState.minimized ? 'auto' : `${pipState.height}px`;
    pipShellEl.classList.toggle('is-minimized', pipState.minimized);
    pipShellEl.classList.toggle('has-video', pipState.loaded);
    if (pipBarEl) pipBarEl.hidden = pipState.minimized || !pipState.urlBarOpen;
    if (pipStageEl) pipStageEl.hidden = pipState.minimized;
    if (pipResizeEl) pipResizeEl.hidden = pipState.minimized;
    if (pipEmptyEl) pipEmptyEl.hidden = pipState.loaded;
    if (pipTitleEl) pipTitleEl.textContent = pipState.title || '视频小窗';
    if (pipToggleBtn) {
      pipToggleBtn.classList.toggle('active', pipState.open);
      pipToggleBtn.setAttribute('aria-expanded', String(pipState.open));
    }
  }

  function getPipStageRect() {
    if (!pipStageEl || pipStageEl.hidden || !pipShellEl || pipShellEl.hidden) return null;
    const r = pipStageEl.getBoundingClientRect();
    if (!Number.isFinite(r.width) || !Number.isFinite(r.height) || r.width < 40 || r.height < 30) return null;
    return {
      x: Math.round(r.left),
      y: Math.round(r.top),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  }

  function hasBlockingOverlayForPip() {
    if (promptModalEl && promptModalEl.isConnected) return true;
    const mask = document.getElementById('modal-mask');
    if (mask && !mask.classList.contains('hidden')) return true;
    if (document.querySelector('.reader-settings[open]')) return true;
    return false;
  }

  function syncPipBoundsNow() {
    if (!pipState.open || !pipState.loaded) return;
    const api = window.myIDE?.reader;
    if (!api?.pipVideoSetBounds) return;
    if (!active || viewMode !== 'book' || pipState.minimized || pipState.suspendedByOverlay || pipState.suspendedByShelf) {
      return;
    }
    const rect = getPipStageRect();
    if (!rect) return;
    void api.pipVideoSetBounds(rect);
  }

  function schedulePipBoundsSync() {
    if (pipBoundsRaf) return;
    pipBoundsRaf = requestAnimationFrame(() => {
      pipBoundsRaf = 0;
      syncPipBoundsNow();
    });
  }

  function syncPipOverlay() {
    if (!pipState.open) return;
    const blocked = hasBlockingOverlayForPip();
    if (blocked === pipState.suspendedByOverlay) return;
    pipState.suspendedByOverlay = blocked;
    const api = window.myIDE?.reader;
    if (!pipState.loaded || !api?.pipVideoSetVisible) return;
    if (blocked) {
      void api.pipVideoSetVisible({ visible: false, pause: false });
    } else if (active && viewMode === 'book' && !pipState.minimized && !pipState.suspendedByShelf) {
      const rect = getPipStageRect();
      void api.pipVideoSetVisible({ visible: true, bounds: rect || undefined });
    }
  }

  function suspendPipForShelf() {
    if (!pipState.open) return;
    pipState.suspendedByShelf = true;
    if (pipShellEl) pipShellEl.hidden = true;
    if (pipState.loaded && window.myIDE?.reader?.pipVideoSetVisible) {
      void window.myIDE.reader.pipVideoSetVisible({ visible: false, pause: true });
    }
  }

  async function openPipVideo(rawUrl = '') {
    if (!ensureInit()) return { ok: false, error: '阅读空间未就绪' };
    pipState.open = true;
    pipState.minimized = false;
    pipState.suspendedByShelf = false;
    pipState.suspendedByOverlay = hasBlockingOverlayForPip();
    if (pipShellEl) pipShellEl.hidden = false;
    applyPipShellRect();

    const target = String(rawUrl || '').trim();
    if (!target) {
      pipState.urlBarOpen = true;
      applyPipShellRect();
      setTimeout(() => { try { pipInputEl?.focus?.(); pipInputEl?.select?.(); } catch {} }, 30);
      return { ok: true, openedPanel: true };
    }

    const api = window.myIDE?.reader;
    if (!api?.pipVideoOpen) {
      window.MI?.toast?.('当前环境不支持悬浮视频小窗', 'err');
      return { ok: false, error: '接口不可用' };
    }
    if (pipInputEl) pipInputEl.value = target;
    const rect = getPipStageRect();
    const res = await api.pipVideoOpen({ url: target, bounds: rect || undefined });
    if (!res?.ok) {
      window.MI?.toast?.(res?.error || '打开视频失败', 'err');
      return res || { ok: false };
    }
    pipState.url = res.url || target;
    pipState.title = (res.title || '').trim() || '视频小窗';
    pipState.urlBarOpen = false;
    applyPipShellRect();
    // 立即同步测量收起地址栏后的精确舞台矩形并更新原生 WebContentsView 边界，消除一帧偏移
    const freshRect = getPipStageRect();
    if (pipState.suspendedByOverlay) {
      await api.pipVideoSetVisible?.({ visible: false, pause: false });
    } else if (freshRect) {
      await api.pipVideoSetBounds?.(freshRect);
    }
    pipState.loaded = true;
    applyPipShellRect();
    return { ...res, bounds: freshRect };
  }

  async function closePipVideo() {
    pipState.open = false;
    pipState.minimized = false;
    pipState.loaded = false;
    pipState.suspendedByOverlay = false;
    pipState.suspendedByShelf = false;
    pipState.url = '';
    pipState.title = '视频小窗';
    pipState.urlBarOpen = true;
    if (pipShellEl) pipShellEl.hidden = true;
    if (pipToggleBtn) {
      pipToggleBtn.classList.remove('active');
      pipToggleBtn.setAttribute('aria-expanded', 'false');
    }
    try {
      await window.myIDE?.reader?.pipVideoClose?.();
    } catch {}
    return { ok: true };
  }

  function togglePipVideo() {
    if (pipState.open && !pipState.suspendedByShelf) {
      void closePipVideo();
      return;
    }
    if (pipState.open && pipState.suspendedByShelf) {
      pipState.suspendedByShelf = false;
      if (pipShellEl) pipShellEl.hidden = false;
      applyPipShellRect();
      if (pipState.loaded && !pipState.minimized && !pipState.suspendedByOverlay) {
        const rect = getPipStageRect();
        void window.myIDE?.reader?.pipVideoSetVisible?.({ visible: true, bounds: rect || undefined });
      }
      return;
    }
    void openPipVideo();
  }

  async function recordPipTimestamp() {
    if (!pipState.loaded) {
      window.MI?.toast?.('请先在悬浮视频小窗中打开视频', 'err');
      return { ok: false, error: '尚未加载视频' };
    }
    const api = window.myIDE?.reader;
    if (!api?.pipVideoGetTime) return { ok: false, error: '接口不可用' };
    const info = await api.pipVideoGetTime();
    if (!info?.ok) {
      window.MI?.toast?.(info?.error || '读取视频播放时间失败', 'err');
      return info || { ok: false };
    }
    const ts = info.formattedTime || '00:00';
    const videoUrl = info.url || pipState.url;
    const videoTitle = (info.title || pipState.title || '视频').replace(/[\[\]]/g, '');
    try { await window.Reader?.sync?.(); } catch {}
    const ctx = window.Reader?.notesContext?.(currentBook);
    if (!ctx?.root || !ctx?.book) {
      window.MI?.toast?.('请先打开一本书后再记录视频时间戳', 'err');
      return { ok: false, error: '无当前书籍上下文' };
    }
    const line = `- **[${ts}]** [${videoTitle}](${videoUrl})`;
    try {
      await flushCompanionSave();
      if (api.companionGetBinding) {
        await api.companionGetBinding(ctx.root, ctx.book, {
          ensure: true,
          bookTitle: getEffectiveBook()?.title || getEffectiveBook()?.name || '',
        });
      }
      const readRes = await api.companionReadFile(ctx.root, ctx.book, 'index.md');
      const prev = readRes?.ok && typeof readRes.content === 'string' ? readRes.content : '';
      const next = prev ? `${prev.replace(/\s*$/, '')}\n\n${line}\n` : `# ${getEffectiveBook()?.title || '伴读笔记'}\n\n${line}\n`;
      const writeRes = await api.companionWriteFile(ctx.root, ctx.book, 'index.md', next);
      if (!writeRes?.ok) throw Error(writeRes?.error || '写入伴读笔记失败');
      await refreshCompanion('index.md');
      window.MI?.toast?.(`已记入时间戳 [${ts}] 到伴读笔记 index.md`, 'ok');
      return { ok: true, formattedTime: ts, line, url: videoUrl };
    } catch (err) {
      window.MI?.toast?.('记入时间戳失败：' + (err?.message || err), 'err');
      return { ok: false, error: err?.message || String(err) };
    }
  }

  function initPipVideoUi() {
    pipToggleBtn = rootEl.querySelector('[data-rs-pip-toggle]');
    pipShellEl = rootEl.querySelector('[data-rs-pip-shell]');
    pipHeaderEl = rootEl.querySelector('[data-rs-pip-drag]');
    pipTitleEl = rootEl.querySelector('[data-rs-pip-title]');
    pipBarEl = rootEl.querySelector('[data-rs-pip-bar]');
    pipInputEl = rootEl.querySelector('[data-rs-pip-input]');
    pipStageEl = rootEl.querySelector('[data-rs-pip-stage]');
    pipEmptyEl = rootEl.querySelector('[data-rs-pip-empty]');
    pipResizeEl = rootEl.querySelector('[data-rs-pip-resize]');
    if (!pipShellEl || !pipToggleBtn) return;

    pipToggleBtn.onclick = () => togglePipVideo();
    rootEl.querySelector('[data-rs-pip-close]').onclick = () => void closePipVideo();
    rootEl.querySelector('[data-rs-pip-timestamp]').onclick = () => void recordPipTimestamp();
    rootEl.querySelector('[data-rs-pip-urlbar-toggle]').onclick = () => {
      if (pipState.minimized) pipState.minimized = false;
      pipState.urlBarOpen = !pipState.urlBarOpen;
      applyPipShellRect();
      if (pipState.urlBarOpen) setTimeout(() => { try { pipInputEl?.focus?.(); pipInputEl?.select?.(); } catch {} }, 20);
      schedulePipBoundsSync();
    };
    rootEl.querySelector('[data-rs-pip-min]').onclick = () => {
      pipState.minimized = !pipState.minimized;
      applyPipShellRect();
      if (pipState.loaded && window.myIDE?.reader?.pipVideoSetVisible) {
        if (pipState.minimized) {
          void window.myIDE.reader.pipVideoSetVisible({ visible: false, pause: false });
        } else if (!pipState.suspendedByOverlay && !pipState.suspendedByShelf) {
          const rect = getPipStageRect();
          void window.myIDE.reader.pipVideoSetVisible({ visible: true, bounds: rect || undefined });
        }
      }
    };
    const submitPipUrl = () => {
      const val = (pipInputEl?.value || '').trim();
      if (!val) {
        window.MI?.toast?.('请输入 B 站 BV 号或视频链接', 'err');
        return;
      }
      void openPipVideo(val);
    };
    rootEl.querySelector('[data-rs-pip-go]').onclick = submitPipUrl;
    pipInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        submitPipUrl();
      }
    });

    // 标题栏拖拽移动
    pipHeaderEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('button, input')) return;
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const origX = pipState.x;
      const origY = pipState.y;
      pipShellEl.classList.add('is-dragging');
      const onMove = (ev) => {
        const next = clampPipGeometry(origX + (ev.clientX - startX), origY + (ev.clientY - startY), pipState.width, pipState.height);
        pipState.x = next.x;
        pipState.y = next.y;
        pipShellEl.style.left = `${pipState.x}px`;
        pipShellEl.style.top = `${pipState.y}px`;
        schedulePipBoundsSync();
      };
      const onUp = () => {
        pipShellEl.classList.remove('is-dragging');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        syncPipBoundsNow();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    // 右下角缩放手柄
    pipResizeEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startY = e.clientY;
      const origW = pipState.width;
      const origH = pipState.height;
      pipShellEl.classList.add('is-dragging');
      const onMove = (ev) => {
        const next = clampPipGeometry(pipState.x, pipState.y, origW + (ev.clientX - startX), origH + (ev.clientY - startY));
        pipState.width = next.width;
        pipState.height = next.height;
        pipShellEl.style.width = `${pipState.width}px`;
        pipShellEl.style.height = `${pipState.height}px`;
        schedulePipBoundsSync();
      };
      const onUp = () => {
        pipShellEl.classList.remove('is-dragging');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        syncPipBoundsNow();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    if (typeof ResizeObserver === 'function') {
      pipResizeObserver = new ResizeObserver(() => schedulePipBoundsSync());
      pipResizeObserver.observe(pipStageEl);
    }
    window.addEventListener('resize', () => {
      if (!pipState.open) return;
      applyPipShellRect();
      schedulePipBoundsSync();
    });
  }

  return {
    isActive,
    activeTab,
    currentBook: () => currentBook,
    openTabs: () => openTabs.slice(),
    enter,
    leave,
    openBook,
    closeBook,
    activateTab,
    showShelf,
    showOutline,
    toggleRail: () => setRailCollapsed(!railCollapsed),
    toggleCompanionDrawer,
    openCompanionDrawer,
    openCompanionFile,
    openCompanionInBigTab,
    flushCompanionSave,
    refreshCompanion,
    appendToActiveCompanionNote,
    syncAiButtonState,
    mountAiQuickBar,
    isDrawerOpen: () => drawerOpen,
    refreshOutline,
    refreshLibraries,
    notifyLocationChanged,
    scheduleReaderContextSync,
    openPromptManagerModal,
    runPromptTemplateOnCurrentBook,
    openFlashcardCreator,
    openGlossaryCreator,
    openPipVideo,
    closePipVideo,
    togglePipVideo,
    recordPipTimestamp,
    syncPipOverlay,
    getPipState: () => ({ ...pipState, stageRect: getPipStageRect() }),
    setStudySubTab: (sub) => {
      if (sub === 'flashcards' || sub === 'glossary') {
        studySubTab = sub;
        if (drawerOpen && drawerTab === 'glossary') void renderDrawerContent();
      }
    },
  };
})();
