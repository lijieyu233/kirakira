// reading-space.js —— KiraKira 阅读空间原生工作台协调器（主工作台 #sidebar + #content/Viewer + EditorPanes + #ai-panel）
window.ReadingSpace = (() => {
  const normalize = (p) => String(p || '').replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  const escHtml = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const joinAbs = (baseDir, relPath) => {
    const base = String(baseDir || '').replace(/[\\/]+$/, '');
    const rel = String(relPath || '').replace(/^[\\/]+/, '');
    if (!base) return rel;
    return base.includes('\\') ? `${base}\\${rel.replace(/\//g, '\\')}` : `${base}/${rel}`;
  };

  let rootEl = null;
  let bookPanelRoot = null;
  let initialized = false;
  let active = false;
  let viewMode = 'shelf'; // 'shelf' | 'book'
  let bookTab = 'files'; // 'files' | 'toc' | 'thumbs' | 'notes' | 'bookmarks'
  let studyOverlayOpen = false;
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

  let currentBook = null;
  const collapsedTocNodes = new Set();

  // 伴读目录树状态（固定绑定当前书籍伴读目录）
  const compState = {
    bookKey: '',
    ctx: null,
    binding: null,
    files: [],
    folders: [],
    tree: [],
    selectedFolder: '',
    selectedPath: '',
    filterQuery: '',
    sortBy: 'name',
    clipboard: null,
    collapsedDirs: new Set(),
    loadSeq: 0,
    moreMenuOpen: false,
    dom: null,
  };

  let bookMetaEl = null;
  let bookPanelBodyEl = null;
  let shelfLibCardEl = null;
  let libSelectEl = null;
  let libTriggerEl = null;
  let libLabelEl = null;
  let libMenuEl = null;
  let tabbarPrefixHost = null;
  let studyOverlayEl = null;
  let studyBodyEl = null;
  let splitToggleBtn = null;
  let studyToggleBtn = null;
  let pipToggleBtn = null;
  let aiToggleBtn = null;

  function syncViewModeAttr() {
    if (!document?.body) return;
    if (active && window.App?.getSpaceMode?.() === 'bookshelf') {
      document.body.dataset.readingView = viewMode;
    } else {
      delete document.body.dataset.readingView;
    }
  }

  function releaseBookshelfOverlay() {
    window.Bookshelf?.hide?.();
    for (const id of ['editor-panes', 'viewer', 'tabbar', 'empty-state']) {
      const el = document.getElementById(id);
      if (el && el.inert) el.inert = false;
    }
  }

  function getPinnedBookTab() {
    const vTabs = window.Viewer?.openTabs || [];
    return vTabs.find((t) => t.lockedBook) || (currentBook && vTabs.includes(currentBook) ? currentBook : null) || null;
  }

  function getEffectiveBook(tab = null) {
    return getPinnedBookTab() || tab || currentBook || null;
  }

  function isActive() {
    return active && window.App?.getSpaceMode?.() === 'bookshelf';
  }

  function activeTab() {
    if (!active || viewMode !== 'book') return null;
    const pinned = getPinnedBookTab();
    if (pinned) currentBook = pinned;
    return pinned;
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

  function ensureShelfLibCard() {
    if (shelfLibCardEl) return shelfLibCardEl;
    const card = document.createElement('div');
    card.className = 'rs-lib-card';
    card.innerHTML =
      '<span class="rs-lib-icon" aria-hidden="true"><svg class="ic" viewBox="0 0 16 16"><path d="M8 3.5C5.8 2.1 3.5 2 1.5 2.8v10C3.6 12 5.8 12.2 8 13.5c2.2-1.3 4.4-1.5 6.5-.7v-10C12.5 2 10.2 2.1 8 3.5zM8 3.5v10"/></svg></span>' +
      '<button type="button" class="rs-lib-trigger" data-rs-lib-trigger aria-haspopup="menu" aria-expanded="false">' +
        '<span class="rs-lib-label" data-rs-lib-label>书库</span>' +
        '<svg class="ic rs-lib-caret" viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg>' +
      '</button>' +
      '<select class="rs-lib-select" data-rs-lib-select aria-label="切换书库" hidden></select>' +
      '<button type="button" class="rs-icon-btn" data-rs-lib-add title="添加本地书库目录" aria-label="添加书库"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg></button>' +
      '<button type="button" class="rs-icon-btn" data-rs-rail-collapse title="收起侧栏" aria-label="收起侧栏"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg></button>' +
      '<div class="rs-lib-menu" data-rs-lib-menu role="menu" aria-label="切换书库" hidden></div>';
    shelfLibCardEl = card;
    libSelectEl = card.querySelector('[data-rs-lib-select]');
    libTriggerEl = card.querySelector('[data-rs-lib-trigger]');
    libLabelEl = card.querySelector('[data-rs-lib-label]');
    libMenuEl = card.querySelector('[data-rs-lib-menu]');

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
      if (libMenuEl && !libMenuEl.hidden && !card.contains(e.target)) closeLibMenu();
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
    card.querySelector('[data-rs-lib-add]').onclick = () => { void window.App?.openBookshelfFolder?.(); };
    card.querySelector('[data-rs-rail-collapse]').onclick = () => { window.App?.toggleSidebar?.(true); };
    return card;
  }

  function mountShelfLibCard(panel = document.getElementById('panel-bookshelf')) {
    if (!panel) return;
    const card = ensureShelfLibCard();
    const head = panel.querySelector(':scope > .panel-title');
    if (head) {
      if (head.nextElementSibling !== card) panel.insertBefore(card, head.nextSibling);
    } else if (panel.firstElementChild !== card) {
      panel.prepend(card);
    }
    refreshLibraries();
  }

  function ensureInit() {
    if (initialized) return !!rootEl;
    rootEl = document.getElementById('reading-space');
    bookPanelRoot = document.getElementById('panel-reading');
    tabbarPrefixHost = document.getElementById('rs-tabbar-prefix');
    if (!rootEl) return false;
    initialized = true;

    if (bookPanelRoot) {
      bookPanelRoot.innerHTML =
        '<div class="rs-book-rail-head">' +
          '<button type="button" class="rs-icon-btn" data-rs-book-collapse title="收起侧栏" aria-label="收起侧栏"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg></button>' +
          '<span class="rs-book-head-title" data-rs-book-title></span>' +
          '<button type="button" class="rs-icon-btn" data-rs-book-search title="全书搜索 (Ctrl+F)" aria-label="全书搜索"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.4"/><path d="M10.5 10.5l3 3"/></svg></button>' +
        '</div>' +
        '<div class="rs-book-rail-tabs" role="tablist" aria-label="书籍与伴读导航">' +
          '<button type="button" class="rs-rail-tab active" data-rs-btab="files" role="tab" aria-selected="true" title="本书伴读文件目录">文件</button>' +
          '<button type="button" class="rs-rail-tab" data-rs-btab="toc" role="tab" aria-selected="false" title="书籍目录">目录</button>' +
          '<button type="button" class="rs-rail-tab" data-rs-btab="thumbs" role="tab" aria-selected="false" title="页面缩略图" hidden>缩略图</button>' +
          '<button type="button" class="rs-rail-tab" data-rs-btab="notes" role="tab" aria-selected="false" title="笔记与摘录">笔记</button>' +
          '<button type="button" class="rs-rail-tab" data-rs-btab="bookmarks" role="tab" aria-selected="false" title="书签">书签</button>' +
        '</div>' +
        '<div class="rs-book-panel-body"></div>';
      bookMetaEl = bookPanelRoot.querySelector('[data-rs-book-title]');
      bookPanelBodyEl = bookPanelRoot.querySelector('.rs-book-panel-body');
      bookPanelRoot.querySelector('[data-rs-book-collapse]')?.addEventListener('click', () => window.App?.toggleSidebar?.(true));
      bookPanelRoot.querySelector('[data-rs-book-search]')?.addEventListener('click', () => {
        const eff = getEffectiveBook();
        const target = eff?.domEl || document.querySelector('#viewer .pdf-reader-shell, #viewer .reader-view');
        if (target) {
          target.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
        }
      });
      bookPanelRoot.querySelectorAll('[data-rs-btab]').forEach((btn) => {
        btn.onclick = () => {
          bookTab = btn.dataset.rsBtab;
          syncBookRailTabs();
          void renderBookRailContent();
        };
      });
    }

    rootEl.innerHTML =
      '<aside class="rs-study-overlay" data-rs-study-overlay aria-label="闪卡与术语" hidden>' +
        '<div class="rs-study-overlay-head">' +
          '<span class="rs-study-overlay-title">闪卡与术语</span>' +
          '<button type="button" class="rs-icon-btn" data-rs-study-close title="关闭闪卡与术语" aria-label="关闭闪卡与术语"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg></button>' +
        '</div>' +
        '<div class="rs-study-overlay-body" data-rs-study-body></div>' +
      '</aside>' +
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

    studyOverlayEl = rootEl.querySelector('[data-rs-study-overlay]');
    studyBodyEl = rootEl.querySelector('[data-rs-study-body]');
    rootEl.querySelector('[data-rs-study-close]')?.addEventListener('click', () => closeStudyPanel());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && studyOverlayOpen && !window.Modal?.stack?.length) {
        e.preventDefault();
        closeStudyPanel();
      }
    }, true);
    const contentEl = document.getElementById('content');
    if (contentEl && !document.querySelector('#content > [data-rs-expand]')) {
      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.className = 'rs-floating-expand rs-rail-expand';
      expandBtn.dataset.rsExpand = '1';
      expandBtn.title = '展开侧栏';
      expandBtn.setAttribute('aria-label', '展开侧栏');
      expandBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M6 2.5v11"/></svg>';
      expandBtn.onclick = () => window.App?.toggleSidebar?.(false);
      contentEl.appendChild(expandBtn);
    }
    initPipVideoUi();
    ensureShelfLibCard();
    syncUi();
    return true;
  }

  function makeShelfReturnButton() {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rs-workbench-pill rs-tab-shelf-btn';
    b.dataset.rsTabShelf = '1';
    b.title = '返回书架';
    b.setAttribute('aria-label', '返回书架');
    b.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3h2.8v10H3zM6.6 3h2.8v10H6.6zM10.4 3.4l2.7-.6 1.2 9.8-2.7.5z"/></svg><span>书架</span>';
    b.onclick = (e) => { e.stopPropagation(); showShelf(); };
    return b;
  }

  function buildReadingToolPills() {
    splitToggleBtn = null;
    const stBtn = document.createElement('button');
    stBtn.type = 'button';
    stBtn.className = 'rs-workbench-pill rs-study-toggle-btn' + (studyOverlayOpen ? ' active' : '');
    stBtn.dataset.rsStudyToggle = '1';
    stBtn.setAttribute('aria-expanded', String(studyOverlayOpen));
    stBtn.title = '打开/收起闪卡与术语表';
    stBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="3.2" width="11" height="9.6" rx="1.4"/><path d="M5 6.4h6M5 9.6h4"/></svg><span>闪卡/术语</span>';
    stBtn.onclick = (e) => { e.stopPropagation(); toggleStudyPanel(); };
    studyToggleBtn = stBtn;

    const pBtn = document.createElement('button');
    pBtn.type = 'button';
    pBtn.className = 'rs-workbench-pill rs-pip-toggle-btn' + (pipState.open ? ' active' : '');
    pBtn.dataset.rsPipToggle = '1';
    pBtn.setAttribute('aria-expanded', String(!!pipState.open));
    pBtn.title = '打开可拖拽悬浮视频小窗（支持 B 站 BV 号 / URL 与时间戳记笔记）';
    pBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="3" width="12.4" height="10" rx="1.6"/><path d="M6.6 6.1L10.3 8 6.6 9.9z"/></svg><span>视频小窗</span>';
    pBtn.onclick = (e) => { e.stopPropagation(); togglePipVideo(); };
    pipToggleBtn = pBtn;

    const aiOn = typeof window.App?.isAiVisible === 'function' ? window.App.isAiVisible() : false;
    const aBtn = document.createElement('button');
    aBtn.type = 'button';
    aBtn.className = 'rs-workbench-pill rs-ai-toggle-btn' + (aiOn ? ' active' : '');
    aBtn.dataset.rsAiToggle = '1';
    aBtn.setAttribute('aria-expanded', String(aiOn));
    aBtn.title = (aiOn ? '收起' : '展开') + ' AI 伴读栏 (Alt+1)';
    aBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l1.4 4.1L13.5 7.5l-4.1 1.4L8 13l-1.4-4.1L2.5 7.5l4.1-1.4z"/></svg><span>AI 伴读</span><svg class="ic ai-toggle-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5L10.5 8L6 12.5"/></svg>';
    aBtn.onclick = (e) => { e.stopPropagation(); window.App?.toggleAi?.(); };
    aiToggleBtn = aBtn;

    return [stBtn, pBtn, aBtn];
  }

  function clearTabbarChrome() {
    if (!tabbarPrefixHost) tabbarPrefixHost = document.getElementById('rs-tabbar-prefix');
    if (tabbarPrefixHost) {
      tabbarPrefixHost.hidden = true;
      tabbarPrefixHost.replaceChildren();
    }
    document.querySelectorAll('.editor-pane-head .rs-split-prefix').forEach((n) => n.remove());
    document.querySelectorAll('#tab-common-actions [data-shortcut-action="editor-split-horizontal"].rs-workbench-pill, .pane-tab-actions [data-shortcut-action="editor-split-horizontal"].rs-workbench-pill').forEach((btn) => {
      btn.classList.remove('rs-workbench-pill', 'active');
      btn.querySelector('.rs-split-label')?.remove();
      const paneActions = btn.parentElement?.querySelector('.editor-pane-actions');
      if (paneActions) paneActions.prepend(btn);
    });
    document.querySelectorAll('#tab-common-actions .rs-workbench-pill, .pane-tab-actions .rs-workbench-pill').forEach((n) => n.remove());
  }

  function injectReadingPills(actionsHost) {
    if (!actionsHost) return;
    for (const el of actionsHost.querySelectorAll('.rs-workbench-pill:not([data-shortcut-action])')) el.remove();
    const anchor = actionsHost.querySelector('.editor-pane-actions');
    const splitBtn = anchor?.querySelector('[data-shortcut-action="editor-split-horizontal"]')
      || actionsHost.querySelector('[data-shortcut-action="editor-split-horizontal"]');
    if (splitBtn) {
      splitBtn.classList.add('rs-workbench-pill');
      splitBtn.classList.toggle('active', splitBtn.getAttribute('aria-pressed') === 'true');
      if (!splitBtn.querySelector('.rs-split-label')) {
        const lbl = document.createElement('span');
        lbl.className = 'rs-split-label';
        lbl.textContent = '分栏';
        splitBtn.append(lbl);
      }
      if (anchor) actionsHost.insertBefore(splitBtn, anchor);
      else actionsHost.prepend(splitBtn);
    }
    for (const pill of buildReadingToolPills()) {
      if (anchor) actionsHost.insertBefore(pill, anchor);
      else actionsHost.append(pill);
    }
  }

  function renderPaneChrome({ currentWorkspaceKey, tabbar, mainTabActions, paneLayout, group, chromePane, tabActions } = {}) {
    if (!initialized && !ensureInit()) return;
    const inBook = isActive() && viewMode === 'book' && currentWorkspaceKey === 'bookshelf' && !!getPinnedBookTab();
    if (!tabbarPrefixHost) tabbarPrefixHost = document.getElementById('rs-tabbar-prefix');
    if (tabbarPrefixHost) {
      tabbarPrefixHost.hidden = !inBook || !!paneLayout?.visible;
      if (!tabbarPrefixHost.hidden) {
        if (!tabbarPrefixHost.querySelector('[data-rs-tab-shelf]')) {
          tabbarPrefixHost.replaceChildren(makeShelfReturnButton());
        }
      } else {
        tabbarPrefixHost.replaceChildren();
      }
    }
    if (!inBook) {
      clearTabbarChrome();
      return;
    }
    if (paneLayout?.visible) {
      const g0 = paneLayout.groups[0];
      if (g0?.head && !g0.head.querySelector('.rs-split-prefix')) {
        const prefixWrap = document.createElement('div');
        prefixWrap.className = 'rs-tabbar-prefix rs-split-prefix';
        prefixWrap.append(makeShelfReturnButton());
        g0.head.insertBefore(prefixWrap, g0.strip);
      }
      const targetGroup = chromePane || (paneLayout.orientation === 'vertical' ? paneLayout.groups[0] : paneLayout.groups[paneLayout.groups.length - 1]);
      if (targetGroup?.actions && (!group || group === targetGroup || !targetGroup.actions.querySelector('.rs-ai-toggle-btn'))) {
        injectReadingPills(targetGroup.actions);
      }
    } else if (mainTabActions) {
      injectReadingPills(mainTabActions);
    }
  }

  function syncSplitButton() {
    const isSplit = !!window.Viewer?.isSplit?.();
    if (splitToggleBtn) {
      splitToggleBtn.classList.toggle('active', isSplit && viewMode === 'book');
      splitToggleBtn.setAttribute('aria-expanded', String(isSplit && viewMode === 'book'));
    }
    document.querySelectorAll('[data-shortcut-action="editor-split-horizontal"].rs-workbench-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('aria-pressed') === 'true');
    });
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
      aiToggleBtn.title = (on ? '收起' : '展开') + ' AI 伴读栏 (Alt+1)';
    }
    if (on && isActive()) {
      mountAiQuickBar();
      if (viewMode === 'book' && getEffectiveBook()) {
        scheduleReaderContextSync(null, { immediate: true });
      }
    }
  }

  function refreshLibraries() {
    ensureShelfLibCard();
    if (!libSelectEl) return;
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

  function renderBookMeta() {
    if (!bookMetaEl) return;
    const effBook = getEffectiveBook();
    if (!effBook) {
      bookMetaEl.textContent = '';
      bookMetaEl.removeAttribute('title');
      return;
    }
    const libRec = (window.Reader?.library?.(true) || []).find((b) => normalize(b.path) === normalize(effBook.path));
    const title = effBook.readerInfo?.title || libRec?.title || effBook.title || effBook.name || '';
    const author = effBook.readerInfo?.author || libRec?.author || '';
    bookMetaEl.textContent = title;
    bookMetaEl.title = author ? `${title} · ${author}` : title;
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
    if (!initialized || !bookPanelRoot) return;
    const effBook = getEffectiveBook();
    const isPdf = Boolean(effBook?.isPdf);
    if (!isPdf && bookTab === 'thumbs') bookTab = 'toc';
    bookPanelRoot.querySelectorAll('[data-rs-btab]').forEach((b) => {
      if (b.dataset.rsBtab === 'thumbs') b.hidden = !isPdf;
      const on = b.dataset.rsBtab === bookTab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
  }

  async function renderBookRailContent() {
    if (!bookPanelBodyEl) return;
    if (thumbObserver) { thumbObserver.disconnect(); thumbObserver = null; }
    const effBook = getEffectiveBook();
    if (!effBook) {
      bookPanelBodyEl.replaceChildren();
      bookPanelBodyEl.innerHTML = '<div class="rs-outline-empty">打开书籍后此处显示伴读文件、目录、笔记与书签</div>';
      return;
    }
    renderBookMeta();

    if (bookTab === 'files') {
      const ctx = window.Reader?.notesContext?.(effBook);
      if (!ctx || !window.myIDE?.reader?.companionListFiles) {
        bookPanelBodyEl.replaceChildren();
        bookPanelBodyEl.innerHTML = '<div class="rs-outline-empty">将当前书籍纳入书库工作区后，将自动绑定固定伴读目录与笔记。</div>';
        return;
      }
      const expectedKey = `${normalize(ctx.root)}|${ctx.book}`;
      if (compState.bookKey !== expectedKey || !compState.binding) {
        if (!compState.dom?.root?.isConnected) {
          bookPanelBodyEl.innerHTML = '<div class="rs-loading">正在载入伴读文件…</div>';
        }
        await loadCompanionDirectory();
        if (!bookPanelBodyEl.isConnected || bookTab !== 'files' || viewMode !== 'book') return;
      }
      ensureCompanionFilesPanel();
      syncCompanionRailHeader();
      renderCompanionTree();
      return;
    }

    bookPanelBodyEl.replaceChildren();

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
          void activateBookTab(effBook).then(() => {
            window.Reader?.gotoPdfPage?.(effBook.path, i);
            grid.querySelectorAll('.rs-pdf-thumb-card').forEach((el) => {
              const on = Number(el.dataset.thumbPage) === i;
              el.classList.toggle('active', on);
              el.setAttribute('aria-selected', String(on));
            });
            head.textContent = `共 ${total} 页 · 当前第 ${i + 1} 页`;
          });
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
        void activateBookTab(effBook).then(() => fn());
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
          if (effBook.isPdf) {
            const st = window.Reader?.getPdfState?.(effBook.path);
            window.Reader?.addPdfBookmark?.(effBook.path, st?.index || 0);
          } else if (effBook.isDocx) {
            const st = window.Reader?.getDocxState?.(effBook.path);
            window.Reader?.addDocxBookmark?.(effBook.path, st?.index || 0);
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
          void activateBookTab(effBook).then(() => {
            if (effBook.isPdf) window.Reader?.gotoPdfPage?.(effBook.path, bm.index);
            else if (effBook.isDocx) window.Reader?.gotoDocxHeading?.(effBook.path, bm.index);
            else void window.Reader?.goto?.(bm.index, bm.anchor || null);
          });
        };
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'rs-icon-btn';
        del.textContent = '×';
        del.title = '删除书签';
        del.onclick = () => {
          if (effBook.isPdf) window.Reader?.removePdfBookmark?.(effBook.path, bm.id);
          else if (effBook.isDocx) window.Reader?.removeDocxBookmark?.(effBook.path, bm.id);
          else window.Reader?.bookmark?.(true, bm.id);
          void renderBookRailContent();
        };
        row.append(go, del);
        bookPanelBodyEl.append(row);
      }
      return;
    }

    if (bookTab === 'notes') {
      const ctx = window.Reader?.notesContext?.(effBook);
      const head = document.createElement('div');
      head.className = 'rs-sub-actions';
      const openCompBtn = document.createElement('button');
      openCompBtn.type = 'button';
      openCompBtn.className = 'rs-sub-btn';
      openCompBtn.textContent = '打开伴读笔记';
      openCompBtn.onclick = () => void openCompanionFile('index.md');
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
        void window.ReaderPlus?.exportNotesMarkdown?.({ title: effBook.title || effBook.name, format: effBook.format }, list);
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
          void activateBookTab(effBook).then(() => {
            if (effBook.isPdf) window.Reader?.gotoPdfPage?.(effBook.path, n.source?.index || 0);
            else if (effBook.isDocx) window.Reader?.gotoDocxHeading?.(effBook.path, n.source?.index || 0);
            else void window.Reader?.goto?.(n.source?.index || 0, n.source?.anchor || null);
          });
        };
        bookPanelBodyEl.append(card);
      }
    }
  }

  // ---------- DOCX 阅读器壳层（复用 docx-preview + 大纲 + 缩放 + 深浅主题 + 划词联动） ----------
  function createDocxBookShell(file, tab) {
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
          void notifyCompanionUpdated('index.md');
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

    shell.__docxDispose = () => {
      disposed = true;
      clearTimeout(scrollTimer);
      scroll.removeEventListener('scroll', onScroll);
    };
    return shell;
  }

  function mountPdfBook(tab, container) {
    if (!tab || !container) return;
    if (tab.pdfShell) {
      tab.domEl = tab.pdfShell;
      container.replaceChildren(tab.pdfShell);
      return;
    }
    const createAndAttachPdfShell = () => {
      const existingPdf = window.Reader?.getPdfState?.(tab.path);
      if (Number.isSafeInteger(existingPdf?.index) && existingPdf.index > 0) {
        window.Reader?.setPendingPdfPage?.(tab.path, existingPdf.index);
      }
      const shell = window.PdfReader.mount({ path: tab.path });
      if (shell) {
        shell.__realPdfDispose = shell.previewDispose || shell.__pdfDispose || null;
        shell.previewDispose = () => {};
      }
      tab.pdfShell = shell;
      return shell;
    };
    if (window.PdfReader?.mount) {
      const shell = createAndAttachPdfShell();
      tab.domEl = shell;
      container.replaceChildren(shell);
      return;
    }
    const placeholder = document.createElement('div');
    placeholder.className = 'pdf-reader-shell';
    placeholder.dataset.pdfPath = tab.path;
    let disposed = false;
    placeholder.previewDispose = () => { disposed = true; };
    tab.domEl = placeholder;
    container.replaceChildren(placeholder);
    const isStillWaiting = () => !disposed && !tab.pdfShell && container.contains(placeholder);
    const load = () => {
      if (!window.VendorLoader?.loadGroup) {
        const msg = document.createElement('div');
        msg.className = 'rs-loading';
        msg.textContent = 'PDF 阅读器模块未加载';
        placeholder.replaceChildren(msg);
        return;
      }
      const loading = document.createElement('div');
      loading.className = 'rs-loading';
      loading.setAttribute('role', 'status');
      loading.textContent = '正在加载 PDF 阅读器…';
      placeholder.replaceChildren(loading);
      window.VendorLoader.loadGroup('pdfReader').then(() => {
        if (!isStillWaiting()) return;
        if (!window.PdfReader?.mount) throw Error('PDF 阅读器初始化失败');
        const shell = createAndAttachPdfShell();
        tab.domEl = shell;
        container.replaceChildren(shell);
      }).catch((err) => {
        if (!isStillWaiting()) return;
        const box = document.createElement('div');
        box.className = 'rs-loading';
        const text = document.createElement('div');
        text.textContent = 'PDF 阅读器加载失败：' + (err?.message || String(err));
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'vt-btn';
        retry.textContent = '重试';
        retry.onclick = () => { if (isStillWaiting()) load(); };
        box.append(text, retry);
        placeholder.replaceChildren(box);
      });
    };
    load();
  }

  function mountDocxBook(tab, container) {
    if (!tab || !container) return;
    if (!tab.docxShell) {
      const shell = createDocxBookShell(tab.path, tab);
      if (shell) {
        shell.previewDispose = () => {
          const sc = tab.docxShell?.querySelector?.('.rs-docx-scroll');
          if (sc) tab.savedScrollTop = sc.scrollTop;
        };
      }
      tab.docxShell = shell;
    }
    tab.domEl = tab.docxShell;
    container.replaceChildren(tab.docxShell);
    if (Number.isFinite(tab.savedScrollTop)) {
      const sc = tab.docxShell.querySelector('.rs-docx-scroll');
      if (sc) sc.scrollTop = tab.savedScrollTop;
    }
  }

  async function flushCompanionSave() {
    if (window.Viewer?.saveAllDirty) {
      try { await window.Viewer.saveAllDirty(); } catch {}
    }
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

  async function loadCompanionDirectory() {
    const effBook = getEffectiveBook();
    if (!effBook) return;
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
      isCustom: false,
      defaultRoot: '',
      effectiveDefaultRoot: res.effectiveDefaultRoot || '',
    };
    compState.files = Array.isArray(res.files) ? res.files : [];
    compState.folders = Array.isArray(res.folders) ? res.folders : [];
    compState.tree = normalizeCompanionTree(res);
  }

  function closeCompanionMoreMenu() {
    compState.moreMenuOpen = false;
    if (compState.dom?.moreMenu) compState.dom.moreMenu.hidden = true;
    compState.dom?.moreBtn?.setAttribute('aria-expanded', 'false');
  }

  const STUDY_TREE_SVG = {
    chevronRight: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5l4.5 4.5L6 12.5"/></svg>',
    folder: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5h4.5l1.5 1.5H14v7H2z"/></svg>',
    note: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h5.5L12.5 5.5V13.5H4z"/><path d="M9.5 2.5v3h3"/><path d="M6 8h4M6 10.5h3"/></svg>',
    diagram: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="2.5" width="4.6" height="3.4" rx=".8"/><rect x="9.2" y="10.1" width="4.6" height="3.4" rx=".8"/><path d="M6.8 4.2h2.2v6h.2"/></svg>',
    file: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h5.5L12.5 5.5V13.5H4z"/><path d="M9.5 2.5v3h3"/></svg>',
    filePlus: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h5.5l3 3v8h-8.5z"/><path d="M9 2.5v3h3"/><path d="M7.75 7.5v3.5M6 9.25h3.5"/></svg>',
    folderPlus: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5h4.5l1.5 1.5H14v7H2z"/><path d="M8 7.5v3.5M6.25 9.25h3.5"/></svg>',
    sort: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3v10M5 13l-2.1-2.1M5 13l2.1-2.1M11 13V3M11 3l-2.1 2.1M11 3l2.1 2.1"/></svg>',
    refresh: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.3-3.4"/><path d="M13 2.8v2.6h-2.6"/></svg>',
    more: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.1" fill="currentColor" stroke="none"/></svg>',
  };

  const COMP_CTX_ICONS = {
    grid: '<rect x="2.4" y="2.4" width="4.6" height="4.6" rx="1"/><rect x="9" y="2.4" width="4.6" height="4.6" rx="1"/><rect x="2.4" y="9" width="4.6" height="4.6" rx="1"/><rect x="9" y="9" width="4.6" height="4.6" rx="1"/>',
    file: '<path d="M9 1.8H4.6a1 1 0 0 0-1 1v10.4a1 1 0 0 0 1 1h6.8a1 1 0 0 0 1-1V5.2z"/><path d="M9 1.8v3.4h3.4"/>',
    diagram: '<rect x="2" y="2" width="5" height="4" rx=".7"/><rect x="9" y="10" width="5" height="4" rx=".7"/><path d="M4.5 6v6H9"/>',
    folder: '<path d="M1.8 4h4l1.2 1.6h7.2v6.9a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z"/>',
    copy: '<rect x="5.4" y="5.4" width="8" height="8" rx="1"/><path d="M10.6 5.4V3.2a1 1 0 0 0-1-1H3.2a1 1 0 0 0-1 1v6.4a1 1 0 0 0 1 1h2.2"/>',
    cut: '<circle cx="4.6" cy="11.4" r="1.8"/><circle cx="11.4" cy="11.4" r="1.8"/><path d="M5.9 10.1 12 3M10.1 10.1 4 3"/>',
    paste: '<path d="M6 2.6h4M5.2 4.2H3.6a1 1 0 0 0-1 1v8.2a1 1 0 0 0 1 1h8.8a1 1 0 0 0 1-1V5.2a1 1 0 0 0-1-1h-1.6"/><rect x="5.6" y="1.6" width="4.8" height="2.6" rx=".8"/>',
    rename: '<path d="M2.4 8h1.4M4.4 4.6V11.4M11 8h2.6"/><path d="M9.6 4.6H6.2a3.4 3.4 0 0 0 0 6.8h3.4"/>',
    path: '<path d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2.1-2.1a2.6 2.6 0 0 0-3.7-3.7l-1 1"/><path d="M9.4 6.6a2.6 2.6 0 0 0-3.7 0L3.6 8.7a2.6 2.6 0 0 0 3.7 3.7l1-1"/>',
    reveal: '<path d="M2.2 4h4.2l1.2 1.6h6.2v6.6a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1z"/><path d="M8 7.4v3.4M6.6 8.8 8 7.4l1.4 1.4"/>',
    export: '<path d="M8 1.8v7.6M5.2 6.6 8 9.4l2.8-2.8"/><path d="M2.4 10.6v2.2a1 1 0 0 0 1 1h9.2a1 1 0 0 0 1-1v-2.2"/>',
    trash: '<path d="M2.6 4.6h10.8M5.6 4.6V2.8h4.8v1.8M4 4.6l.6 8.6h6.8l.6-8.6"/>',
  };

  function compCtxIcon(name) {
    return '<span class="ctx-item-ic">' + (COMP_CTX_ICONS[name]
      ? '<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + COMP_CTX_ICONS[name] + '</svg>'
      : '') + '</span>';
  }

  function findCompanionNode(relPath, nodes = compState.tree) {
    if (!relPath) return null;
    for (const n of nodes) {
      if (n.relPath === relPath) return n;
      if (n.children) {
        const hit = findCompanionNode(relPath, n.children);
        if (hit) return hit;
      }
    }
    return null;
  }

  function companionTargetFolder(explicitDir = '') {
    if (explicitDir) return explicitDir;
    if (compState.selectedFolder) return compState.selectedFolder;
    return '';
  }

  function companionParentDir(relPath = '') {
    const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const idx = clean.lastIndexOf('/');
    return idx > 0 ? clean.slice(0, idx) : '';
  }

  async function createCompanionFile(parentDir = '') {
    const ctx = compState.ctx;
    if (!ctx?.root || !ctx?.book) return { ok: false };
    if (!compState.binding?.dir) await loadCompanionDirectory();
    const compDir = compState.binding?.dir || '';
    const baseDir = companionTargetFolder(parentDir);
    const locLabel = baseDir ? `所在子目录：${baseDir}` : `伴读目录：${compState.binding?.dirName || '根目录'}`;
    const rawName = (await window.Modal?.prompt?.(
      '新建文件',
      locLabel,
      '',
      { placeholder: '输入文件名（支持任意格式，如 笔记.md、图.drawio、script.py；无后缀默认 .md）' }
    ))?.trim();
    if (!rawName) return { ok: false, cancelled: true };
    const clean = rawName.replace(/[\\/]+$/, '').trim();
    if (!clean || clean === '.' || clean === '..') return { ok: false, cancelled: true };
    const finalName = clean.includes('.') ? clean : `${clean}.md`;
    const targetRel = clean.includes('/') || clean.includes('\\')
      ? finalName.replace(/\\/g, '/')
      : (baseDir ? `${baseDir}/${finalName}` : finalName);
    let createdRel = '';
    // .drawio 使用带 <mxfile> 初始模板的专用创建通道；其余任意扩展名走通用 fs.createItem，无该通道时回退 companionCreateFile
    if (!/\.drawio$/i.test(targetRel) && compDir && window.myIDE?.fs?.createItem) {
      const targetParentAbs = targetRel.includes('/') ? joinAbs(compDir, targetRel.slice(0, targetRel.lastIndexOf('/'))) : compDir;
      const leafName = targetRel.includes('/') ? targetRel.slice(targetRel.lastIndexOf('/') + 1) : targetRel;
      const res = await window.myIDE.fs.createItem(compDir, targetParentAbs, leafName, 'file');
      if (res?.ok) createdRel = targetRel;
      else if (res?.error) {
        window.MI?.toast?.(res.error, 'err');
        return { ok: false, error: res.error };
      }
    }
    if (!createdRel) {
      if (!window.myIDE?.reader?.companionCreateFile) return { ok: false };
      const tpl = /\.drawio$/i.test(targetRel) ? 'drawio' : 'md';
      const r = await window.myIDE.reader.companionCreateFile(ctx.root, ctx.book, targetRel, tpl);
      if (!r?.ok) {
        window.MI?.toast?.(r?.error || '创建文件失败', 'err');
        return { ok: false, error: r?.error };
      }
      createdRel = r.relPath;
    }
    if (baseDir) compState.collapsedDirs.delete(baseDir);
    compState.selectedPath = createdRel;
    await loadCompanionDirectory();
    syncCompanionRailHeader();
    renderCompanionTree();
    await openCompanionFile(createdRel);
    return { ok: true, relPath: createdRel };
  }

  async function createCompanionFolder(parentDir = '') {
    const ctx = compState.ctx;
    if (!ctx?.root || !ctx?.book) return { ok: false };
    if (!compState.binding?.dir) await loadCompanionDirectory();
    const compDir = compState.binding?.dir || '';
    const baseDir = companionTargetFolder(parentDir);
    const locLabel = baseDir ? `所在子目录：${baseDir}` : `伴读目录：${compState.binding?.dirName || '根目录'}`;
    const rawName = (await window.Modal?.prompt?.(
      '新建目录',
      locLabel,
      '',
      { placeholder: '输入文件夹名称' }
    ))?.trim();
    if (!rawName) return { ok: false, cancelled: true };
    const clean = rawName.replace(/[\\/]+$/, '').trim();
    if (!clean || clean === '.' || clean === '..') return { ok: false, cancelled: true };
    const targetRel = clean.includes('/') || clean.includes('\\')
      ? clean.replace(/\\/g, '/')
      : (baseDir ? `${baseDir}/${clean}` : clean);
    let createdRel = '';
    if (compDir && window.myIDE?.fs?.createItem) {
      const targetParentAbs = targetRel.includes('/') ? joinAbs(compDir, targetRel.slice(0, targetRel.lastIndexOf('/'))) : compDir;
      const leafName = targetRel.includes('/') ? targetRel.slice(targetRel.lastIndexOf('/') + 1) : targetRel;
      const res = await window.myIDE.fs.createItem(compDir, targetParentAbs, leafName, 'dir');
      if (res?.ok) createdRel = targetRel;
      else if (res?.error) {
        window.MI?.toast?.(res.error, 'err');
        return { ok: false, error: res.error };
      }
    }
    if (!createdRel) {
      if (!window.myIDE?.reader?.companionCreateFolder) return { ok: false };
      const r = await window.myIDE.reader.companionCreateFolder(ctx.root, ctx.book, targetRel);
      if (!r?.ok) {
        window.MI?.toast?.(r?.error || '创建文件夹失败', 'err');
        return { ok: false, error: r?.error };
      }
      createdRel = r.relPath;
    }
    if (baseDir) compState.collapsedDirs.delete(baseDir);
    compState.selectedFolder = createdRel;
    compState.selectedPath = createdRel;
    await loadCompanionDirectory();
    syncCompanionRailHeader();
    renderCompanionTree();
    return { ok: true, relPath: createdRel };
  }

  async function renameCompanionEntry(node) {
    const ctx = compState.ctx;
    if (!ctx?.root || !ctx?.book || !node?.relPath || node.isIndex) {
      return { ok: false };
    }
    const compDir = compState.binding?.dir || '';
    const nextName = (await window.Modal?.prompt?.(
      '重命名',
      '新名称',
      node.name,
      { splitExtension: node.type !== 'dir' }
    ))?.trim();
    if (!nextName || nextName === node.name) return { ok: false, cancelled: true };
    await flushCompanionSave();
    const oldRel = node.relPath;
    const slashIdx = oldRel.lastIndexOf('/');
    const dirPrefix = slashIdx > 0 ? oldRel.slice(0, slashIdx + 1) : '';
    const nextRel = nextName.includes('/') || nextName.includes('\\') ? nextName.replace(/\\/g, '/') : (dirPrefix + nextName);
    let finalRel = '';
    if (compDir && window.myIDE?.fs?.rename && !nextName.includes('/') && !nextName.includes('\\')) {
      const oldAbs = joinAbs(compDir, oldRel);
      const r = await window.myIDE.fs.rename(oldAbs, nextName);
      if (r?.ok) {
        finalRel = nextRel;
        const newAbs = r.path || joinAbs(compDir, finalRel);
        window.Viewer?.renamed?.(oldAbs, newAbs);
      } else if (r?.error) {
        window.MI?.toast?.(r.error, 'err');
        return { ok: false, error: r.error };
      }
    }
    if (!finalRel) {
      if (!window.myIDE?.reader?.companionRenameEntry) return { ok: false };
      const r = await window.myIDE.reader.companionRenameEntry(ctx.root, ctx.book, oldRel, nextRel);
      if (!r?.ok) {
        window.MI?.toast?.(r?.error || '重命名失败', 'err');
        return { ok: false, error: r?.error };
      }
      finalRel = r.relPath;
      if (compDir) {
        window.Viewer?.renamed?.(joinAbs(compDir, oldRel), joinAbs(compDir, finalRel));
      }
    }
    if (node.type === 'dir' && compState.selectedFolder === oldRel) {
      compState.selectedFolder = finalRel;
    }
    if (compState.selectedPath === oldRel) {
      compState.selectedPath = finalRel;
    }
    await loadCompanionDirectory();
    syncCompanionRailHeader();
    renderCompanionTree();
    return { ok: true, relPath: finalRel };
  }

  async function deleteCompanionEntry(node) {
    const ctx = compState.ctx;
    if (!ctx?.root || !ctx?.book || !node?.relPath || node.isIndex) return { ok: false };
    const isDir = node.type === 'dir';
    const kindLabel = isDir ? '目录' : '文件';
    const confirmed = await window.Modal?.confirm?.(
      `删除${kindLabel}「${node.name}」`,
      isDir
        ? `确定要删除目录「${node.name}」及其中的全部内容吗？`
        : `确定要删除文件「${node.name}」吗？`,
      { okText: '移到回收站', cancelText: '取消', tone: 'danger', danger: true }
    );
    if (!confirmed) return { ok: false, cancelled: true };
    const compDir = compState.binding?.dir || '';
    const absTarget = compDir ? joinAbs(compDir, node.relPath) : '';
    let deleted = false;
    if (compDir && absTarget && window.myIDE?.fs?.trashPlan && window.myIDE?.fs?.trashCommit) {
      try {
        const plan = await window.myIDE.fs.trashPlan(compDir, [absTarget]);
        if (plan?.ok !== false) {
          const r = await window.myIDE.fs.trashCommit(compDir, plan);
          if (r?.ok) deleted = true;
        }
      } catch {}
    }
    if (!deleted) {
      const r = isDir
        ? await window.myIDE?.reader?.companionDeleteFolder?.(ctx.root, ctx.book, node.relPath)
        : await window.myIDE?.reader?.companionDeleteFile?.(ctx.root, ctx.book, node.relPath);
      if (!r?.ok) {
        window.MI?.toast?.(r?.error || '删除失败', 'err');
        return { ok: false, error: r?.error };
      }
    }
    if (compState.selectedFolder === node.relPath) compState.selectedFolder = '';
    if (compState.selectedPath === node.relPath) compState.selectedPath = '';
    if (absTarget && window.Viewer?.openTabs && window.DocumentPaths) {
      const victimTabs = window.Viewer.openTabs.filter((t) => !t.lockedBook && (
        isDir
          ? window.DocumentPaths.contains(absTarget, t.path)
          : window.DocumentPaths.key(t.path) === window.DocumentPaths.key(absTarget)
      ));
      for (const vt of victimTabs) {
        const idx = window.Viewer.openTabs.indexOf(vt);
        if (idx >= 0) await window.Viewer.closeTab(idx);
      }
    }
    await loadCompanionDirectory();
    syncCompanionRailHeader();
    renderCompanionTree();
    return { ok: true };
  }

  function revealCompanionItemInExplorer(node = null) {
    const ctx = compState.ctx;
    if (!ctx) return;
    const baseDir = compState.binding?.dir || '';
    if (node?.relPath && baseDir && window.myIDE?.shell?.showInFolder) {
      window.myIDE.shell.showInFolder(`${baseDir.replace(/[\\/]+$/, '')}/${node.relPath}`);
      return;
    }
    void window.myIDE?.reader?.companionOpenInExplorer?.(ctx.root, ctx.book).then((r) => {
      if (r && !r.ok) window.MI?.toast?.(r.error || '打开目录失败', 'err');
    });
  }

  async function createCompanionDrawio(parentDir = '') {
    const ctx = compState.ctx;
    if (!ctx?.root || !ctx?.book) return { ok: false };
    if (!compState.binding?.dir) await loadCompanionDirectory();
    const baseDir = companionTargetFolder(parentDir);
    const locLabel = baseDir ? `所在子目录：${baseDir}` : `伴读目录：${compState.binding?.dirName || '根目录'}`;
    const rawName = (await window.Modal?.prompt?.(
      '新建 draw.io 图表',
      locLabel,
      '',
      { placeholder: '输入图表名称（自动补全 .drawio）' }
    ))?.trim();
    if (!rawName) return { ok: false, cancelled: true };
    const clean = rawName.replace(/[\\/]+$/, '').trim();
    if (!clean || clean === '.' || clean === '..') return { ok: false, cancelled: true };
    const finalName = /\.drawio$/i.test(clean) ? clean : `${clean}.drawio`;
    const targetRel = clean.includes('/') || clean.includes('\\')
      ? finalName.replace(/\\/g, '/')
      : (baseDir ? `${baseDir}/${finalName}` : finalName);
    let createdRel = '';
    if (window.myIDE?.reader?.companionCreateFile) {
      const r = await window.myIDE.reader.companionCreateFile(ctx.root, ctx.book, targetRel, 'drawio');
      if (!r?.ok) {
        window.MI?.toast?.(r?.error || '创建图表失败', 'err');
        return { ok: false, error: r?.error };
      }
      createdRel = r.relPath || targetRel;
    } else if (compState.binding?.dir && window.myIDE?.fs?.createItem) {
      const compDir = compState.binding.dir;
      const targetParentAbs = targetRel.includes('/') ? joinAbs(compDir, companionParentDir(targetRel)) : compDir;
      const leafName = targetRel.includes('/') ? targetRel.slice(targetRel.lastIndexOf('/') + 1) : targetRel;
      const res = await window.myIDE.fs.createItem(compDir, targetParentAbs, leafName, 'drawio');
      if (!res?.ok) {
        window.MI?.toast?.(res?.error || '创建图表失败', 'err');
        return { ok: false, error: res?.error };
      }
      createdRel = targetRel;
    }
    if (!createdRel) return { ok: false };
    if (baseDir) compState.collapsedDirs.delete(baseDir);
    compState.selectedPath = createdRel;
    await loadCompanionDirectory();
    syncCompanionRailHeader();
    renderCompanionTree();
    await openCompanionFile(createdRel);
    return { ok: true, relPath: createdRel };
  }

  function copyCompanionEntry(node, mode = 'copy') {
    if (!node?.relPath) return false;
    if (mode === 'cut' && node.isIndex) {
      window.MI?.toast?.('index.md 为主伴读笔记，不可剪切', 'err');
      return false;
    }
    const compDir = compState.binding?.dir || '';
    compState.clipboard = {
      mode,
      relPath: node.relPath,
      absPath: compDir ? joinAbs(compDir, node.relPath) : '',
      name: node.name,
      type: node.type,
    };
    window.MI?.toast?.(`已${mode === 'cut' ? '剪切' : '复制'}「${node.name}」`, 'ok');
    return true;
  }

  async function moveCompanionPath(srcRel, destDirRel = '') {
    const compDir = compState.binding?.dir || '';
    if (!compDir || !srcRel) return false;
    if (srcRel.toLowerCase() === 'index.md') {
      window.MI?.toast?.('index.md 为主伴读笔记，不可移动', 'err');
      return false;
    }
    const srcParent = companionParentDir(srcRel);
    const cleanDest = String(destDirRel || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (srcParent === cleanDest || srcRel === cleanDest || (cleanDest && cleanDest.startsWith(srcRel + '/'))) return false;
    if (!window.myIDE?.fs?.move) return false;
    await flushCompanionSave();
    const srcAbs = joinAbs(compDir, srcRel);
    const destAbs = cleanDest ? joinAbs(compDir, cleanDest) : compDir;
    const res = await window.myIDE.fs.move(srcAbs, destAbs);
    if (!res?.ok) {
      window.MI?.toast?.(res?.error || '移动失败', 'err');
      return false;
    }
    const leaf = srcRel.includes('/') ? srcRel.slice(srcRel.lastIndexOf('/') + 1) : srcRel;
    const nextRel = cleanDest ? `${cleanDest}/${leaf}` : leaf;
    window.Viewer?.renamed?.(srcAbs, res.path || joinAbs(compDir, nextRel));
    if (compState.selectedPath === srcRel) compState.selectedPath = nextRel;
    if (compState.selectedFolder === srcRel) compState.selectedFolder = nextRel;
    if (cleanDest) compState.collapsedDirs.delete(cleanDest);
    await loadCompanionDirectory();
    syncCompanionRailHeader();
    renderCompanionTree();
    return true;
  }

  async function copyExternalPathsIntoCompanion(sources, destDirRel = '') {
    const compDir = compState.binding?.dir || '';
    const cleanList = (sources || []).filter(Boolean);
    if (!compDir || !cleanList.length || !window.myIDE?.fs?.copyPrepare || !window.myIDE?.fs?.copyCommit) return false;
    const cleanDest = String(destDirRel || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const destAbs = cleanDest ? joinAbs(compDir, cleanDest) : compDir;
    const prepared = await window.myIDE.fs.copyPrepare(compDir, cleanList, destAbs);
    if (!prepared?.ok) {
      window.MI?.toast?.(prepared?.error || '复制准备失败', 'err');
      return false;
    }
    let overwrite = false;
    if (prepared.conflicts?.length) {
      overwrite = !!(await window.Modal?.confirm?.(
        '覆盖同名文件？',
        `目标目录已存在 ${prepared.conflicts.length} 个同名项，是否覆盖？`,
        { okText: '确定覆盖', cancelText: '取消' }
      ));
      if (!overwrite) {
        if (prepared.operationId) await window.myIDE.fs.copyClear?.(compDir, prepared.operationId).catch(() => {});
        return false;
      }
    }
    const result = await window.myIDE.fs.copyCommit(compDir, prepared.operationId, overwrite);
    if (!result?.ok) {
      window.MI?.toast?.(result?.error || '复制失败', 'err');
      return false;
    }
    if (cleanDest) compState.collapsedDirs.delete(cleanDest);
    await loadCompanionDirectory();
    syncCompanionRailHeader();
    renderCompanionTree();
    return true;
  }

  async function pasteCompanionInto(destDirRel = '') {
    const clip = compState.clipboard;
    const compDir = compState.binding?.dir || '';
    if (!clip || !compDir) {
      window.MI?.toast?.('剪贴板为空', 'err');
      return false;
    }
    const cleanDest = String(destDirRel || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (clip.mode === 'cut') {
      const moved = await moveCompanionPath(clip.relPath, cleanDest);
      if (moved) compState.clipboard = null;
      return moved;
    }
    const srcParent = companionParentDir(clip.relPath);
    if (srcParent === cleanDest && clip.type === 'file' && window.myIDE?.fs?.readFile && window.myIDE?.fs?.writeFile) {
      const srcAbs = joinAbs(compDir, clip.relPath);
      const read = await window.myIDE.fs.readFile(srcAbs);
      if (read?.error) {
        window.MI?.toast?.(read.error, 'err');
        return false;
      }
      const dot = clip.name.lastIndexOf('.');
      const stem = dot > 0 ? clip.name.slice(0, dot) : clip.name;
      const ext = dot > 0 ? clip.name.slice(dot) : '';
      let copyName = `${stem} 副本${ext}`;
      let copyRel = cleanDest ? `${cleanDest}/${copyName}` : copyName;
      let idx = 2;
      while (compState.files.some((f) => f.relPath.toLowerCase() === copyRel.toLowerCase())) {
        copyName = `${stem} 副本 ${idx++}${ext}`;
        copyRel = cleanDest ? `${cleanDest}/${copyName}` : copyName;
      }
      const destParentAbs = cleanDest ? joinAbs(compDir, cleanDest) : compDir;
      if (window.myIDE.fs.createItem) {
        await window.myIDE.fs.createItem(compDir, destParentAbs, copyName, 'file');
      }
      await window.myIDE.fs.writeFile(joinAbs(compDir, copyRel), read?.content ?? '');
      compState.selectedPath = copyRel;
      await loadCompanionDirectory();
      syncCompanionRailHeader();
      renderCompanionTree();
      return true;
    }
    return copyExternalPathsIntoCompanion([clip.absPath || joinAbs(compDir, clip.relPath)], cleanDest);
  }

  function openCompanionItemMenu(node, anchorOrPos) {
    const compDir = compState.binding?.dir || '';
    const targetDir = node ? (node.type === 'dir' ? node.relPath : companionParentDir(node.relPath)) : '';
    const items = [];
    let hasSection = false;
    const add = (entry) => { items.push(entry); hasSection = true; };
    const sep = () => { if (hasSection) { items.push({ sep: true }); hasSection = false; } };

    if (node?.type === 'dir' && compDir && window.Viewer?.openDir) {
      add({ icon: 'grid', label: '以网格视图打开', act: () => { void window.Viewer.openDir(joinAbs(compDir, node.relPath)); } });
    } else if (!node && compDir && window.Viewer?.openDir) {
      add({ icon: 'grid', label: '以网格视图打开', act: () => { void window.Viewer.openDir(compDir); } });
    }

    sep();
    add({ icon: 'file', label: '新建文件', act: () => { void createCompanionFile(targetDir); } });
    add({ icon: 'diagram', label: '新建 draw.io 图表', act: () => { void createCompanionDrawio(targetDir); } });
    add({ icon: 'folder', label: '新建文件夹', act: () => { void createCompanionFolder(targetDir); } });

    sep();
    if (node) {
      add({ icon: 'copy', label: '复制', act: () => { copyCompanionEntry(node, 'copy'); } });
      if (!node.isIndex) add({ icon: 'cut', label: '剪切', act: () => { copyCompanionEntry(node, 'cut'); } });
    }
    add({ icon: 'paste', label: '粘贴到此处', act: () => { void pasteCompanionInto(targetDir); } });
    if (node && !node.isIndex) {
      add({ icon: 'rename', label: '重命名', act: () => { void renameCompanionEntry(node); } });
    }

    sep();
    const absTarget = node?.relPath && compDir ? joinAbs(compDir, node.relPath) : compDir;
    if (absTarget) {
      add({
        icon: 'path',
        label: '复制完整路径',
        act: () => {
          void window.MI?.copyText?.(absTarget);
          window.MI?.toast?.('已复制完整路径', 'ok');
        },
      });
    }
    add({ icon: 'reveal', label: '在资源管理器中显示', act: () => { revealCompanionItemInExplorer(node); } });
    if (node?.type === 'file' && /\.(md|markdown)$/i.test(node.name || '') && window.MdExport && absTarget && window.myIDE?.fs?.readFile) {
      add({
        icon: 'export',
        label: '导出为 HTML',
        act: async () => {
          try {
            const read = await window.myIDE.fs.readFile(absTarget);
            if (read?.error) throw Error(read.error);
            await window.MdExport.exportTab({ path: absTarget, name: node.name, content: read?.content ?? '' }, { nextToSource: true });
          } catch (err) {
            window.MI?.toast?.('导出失败：' + (err?.message || err), 'err');
          }
        },
      });
    }

    if (node && !node.isIndex) {
      sep();
      add({ icon: 'trash', label: '移到系统回收站', danger: true, act: () => { void deleteCompanionEntry(node); } });
    }

    while (items.length && items[items.length - 1].sep) items.pop();

    // 共享 #ctx-menu 先统一清理（卸载上一个菜单的监听），没有 App 时兜底执行 __ctxCleanup 与重置。
    if (window.App?.resetCtxMenu) window.App.resetCtxMenu('');
    else {
      const ctxMenu = document.getElementById('ctx-menu');
      if (ctxMenu) {
        const prev = ctxMenu.__ctxCleanup;
        if (typeof prev === 'function') { ctxMenu.__ctxCleanup = null; try { prev(); } catch {} }
        else ctxMenu.__ctxCleanup = null;
        ctxMenu.className = 'hidden';
        ctxMenu.scrollTop = 0;
        ctxMenu.scrollLeft = 0;
        ctxMenu.replaceChildren();
        delete ctxMenu.dataset.toolOwner;
        ctxMenu.removeAttribute('role');
        ctxMenu.removeAttribute('aria-label');
        document.getElementById('ctx-submenu')?.classList.add('hidden');
      }
    }
    const menu = document.getElementById('ctx-menu');
    if (!menu) return;
    menu.replaceChildren();
    const close = () => {
      ac.abort();
      if (menu.__ctxCleanup === close) menu.__ctxCleanup = null;
      menu.classList.add('hidden');
    };
    const ac = new AbortController();
    menu.__ctxCleanup = close;
    for (const it of items) {
      if (it.sep) {
        const sepEl = document.createElement('div');
        sepEl.className = 'ctx-sep';
        menu.appendChild(sepEl);
        continue;
      }
      const btn = document.createElement('div');
      btn.className = 'ctx-item with-icon' + (it.danger ? ' danger' : '');
      btn.innerHTML = compCtxIcon(it.icon) + '<span class="ctx-label"></span>';
      btn.querySelector('.ctx-label').textContent = it.label;
      btn.onclick = (e) => {
        e.stopPropagation();
        close();
        it.act?.();
      };
      menu.appendChild(btn);
    }
    menu.classList.remove('hidden');
    let x = Number(anchorOrPos?.clientX) || 20;
    let y = Number(anchorOrPos?.clientY) || 20;
    if (anchorOrPos && typeof anchorOrPos.getBoundingClientRect === 'function') {
      const r = anchorOrPos.getBoundingClientRect();
      x = r.right - 8;
      y = r.bottom + 4;
    }
    const w = menu.offsetWidth || 184;
    const h = menu.offsetHeight || 160;
    const vw = typeof window.innerWidth === 'number' && window.innerWidth > 0 ? window.innerWidth : 1200;
    const vh = typeof window.innerHeight === 'number' && window.innerHeight > 0 ? window.innerHeight : 800;
    menu.style.left = Math.max(8, Math.min(x, vw - w - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, vh - h - 8)) + 'px';
    // 每次打开单独挂捕获阶段监听，关闭/被抢占时由 close() 经 AbortController 一次性卸载。
    document.addEventListener('pointerdown', (e) => {
      if (!menu.classList.contains('hidden') && !menu.contains(e.target) && !e.target.closest?.('.study-file-more')) {
        close();
      }
    }, { capture: true, signal: ac.signal });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !menu.classList.contains('hidden')) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }, { capture: true, signal: ac.signal });
    window.addEventListener('blur', () => close(), { signal: ac.signal });
  }

  function ensureCompanionFilesPanel() {
    if (compState.dom?.root && compState.dom.root.isConnected && compState.dom.root.parentElement === bookPanelBodyEl) {
      return compState.dom;
    }
    const compWrap = document.createElement('div');
    compWrap.className = 'rs-comp-rail-wrap';

    const topbar = document.createElement('div');
    topbar.className = 'rs-comp-rail-head';

    const filterInput = document.createElement('input');
    filterInput.type = 'search';
    filterInput.className = 'rs-comp-filter';
    filterInput.dataset.rsCompFilter = '1';
    filterInput.placeholder = '筛选文件…';
    filterInput.setAttribute('aria-label', '筛选伴读文件');
    filterInput.value = compState.filterQuery || '';
    filterInput.oninput = () => {
      compState.filterQuery = filterInput.value;
      renderCompanionTree();
    };
    filterInput.onkeydown = (e) => {
      if (e.key === 'Escape' && filterInput.value) {
        e.stopPropagation();
        filterInput.value = '';
        compState.filterQuery = '';
        renderCompanionTree();
      }
    };

    const acts = document.createElement('div');
    acts.className = 'rs-comp-acts';
    const mkIcBtn = (attr, title, svg, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'study-ic-btn';
      b.dataset[attr] = '1';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.innerHTML = svg;
      b.onclick = (e) => { e.stopPropagation(); void onClick(e); };
      return b;
    };

    const newFileBtn = mkIcBtn('rsCompNewFile', '新建文件', STUDY_TREE_SVG.filePlus, () => createCompanionFile(''));
    const newFolderBtn = mkIcBtn('rsCompNewFolder', '新建目录', STUDY_TREE_SVG.folderPlus, () => createCompanionFolder(''));
    const sortBtn = mkIcBtn('rsCompSort', compState.sortBy === 'mtime' ? '按修改时间排序（点击切回名称排序）' : '按名称排序（点击按修改时间排序）', STUDY_TREE_SVG.sort, () => {
      compState.sortBy = compState.sortBy === 'mtime' ? 'name' : 'mtime';
      sortBtn.classList.toggle('active', compState.sortBy === 'mtime');
      sortBtn.title = compState.sortBy === 'mtime' ? '按修改时间排序（点击切回名称排序）' : '按名称排序（点击按修改时间排序）';
      renderCompanionTree();
    });
    sortBtn.classList.toggle('active', compState.sortBy === 'mtime');
    const refreshBtn = mkIcBtn('rsCompRefresh', '刷新目录', STUDY_TREE_SVG.refresh, async () => {
      await loadCompanionDirectory();
      syncCompanionRailHeader();
      renderCompanionTree();
    });

    const moreWrap = document.createElement('div');
    moreWrap.className = 'rs-comp-more-wrap';
    const moreMenu = document.createElement('div');
    moreMenu.className = 'rs-comp-more-menu';
    moreMenu.setAttribute('role', 'menu');
    moreMenu.hidden = true;

    const moreBtn = mkIcBtn('rsCompMore', '伴读目录设置', STUDY_TREE_SVG.more, () => {
      compState.moreMenuOpen = !compState.moreMenuOpen;
      moreMenu.hidden = !compState.moreMenuOpen;
      moreBtn.setAttribute('aria-expanded', String(compState.moreMenuOpen));
      if (compState.moreMenuOpen) syncCompanionMoreMenu();
    });
    moreBtn.setAttribute('aria-haspopup', 'menu');
    moreBtn.setAttribute('aria-expanded', 'false');
    moreWrap.append(moreBtn, moreMenu);

    acts.append(newFileBtn, newFolderBtn, sortBtn, refreshBtn, moreWrap);
    topbar.append(filterInput, acts);

    const treeEl = document.createElement('div');
    treeEl.className = 'study-file-tree rs-comp-rail-tree';
    treeEl.setAttribute('role', 'tree');
    treeEl.setAttribute('aria-label', '伴读目录文件');
    treeEl.tabIndex = 0;
    treeEl.addEventListener('keydown', (e) => {
      const selNode = findCompanionNode(compState.selectedPath);
      if (e.key === 'F2' && selNode && !selNode.isIndex) {
        e.preventDefault();
        void renameCompanionEntry(selNode);
      } else if (e.key === 'Delete' && selNode && !selNode.isIndex) {
        e.preventDefault();
        void deleteCompanionEntry(selNode);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selNode) {
        e.preventDefault();
        copyCompanionEntry(selNode, 'copy');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x' && selNode && !selNode.isIndex) {
        e.preventDefault();
        copyCompanionEntry(selNode, 'cut');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        const dest = selNode ? (selNode.type === 'dir' ? selNode.relPath : companionParentDir(selNode.relPath)) : '';
        void pasteCompanionInto(dest);
      }
    });
    treeEl.addEventListener('dragover', (e) => {
      if (e.target.closest?.('.study-file-row.is-dir')) return;
      if (e.dataTransfer?.types?.includes('application/x-myide-comp-path') || e.dataTransfer?.files?.length) {
        e.preventDefault();
        e.dataTransfer.dropEffect = e.dataTransfer.files?.length ? 'copy' : 'move';
      }
    });
    treeEl.addEventListener('drop', (e) => {
      if (e.target.closest?.('.study-file-row.is-dir')) return;
      const internalRel = e.dataTransfer?.getData?.('application/x-myide-comp-path') || '';
      const extFiles = [...(e.dataTransfer?.files || [])].map((f) => window.myIDE?.getPathForFile?.(f) || f.path).filter(Boolean);
      if (internalRel) {
        e.preventDefault();
        void moveCompanionPath(internalRel, '');
      } else if (extFiles.length) {
        e.preventDefault();
        void copyExternalPathsIntoCompanion(extFiles, '');
      }
    });
    treeEl.addEventListener('click', (e) => {
      if (e.target.closest('.study-file-row')) return;
      if (compState.selectedFolder || compState.selectedPath) {
        compState.selectedFolder = '';
        compState.selectedPath = '';
        renderCompanionTree();
      }
    });
    treeEl.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.study-file-row')) return;
      e.preventDefault();
      e.stopPropagation();
      openCompanionItemMenu(null, e);
    });

    compWrap.append(topbar, treeEl);
    bookPanelBodyEl.replaceChildren(compWrap);

    if (bookPanelRoot && !bookPanelRoot.__compMoreOutsideBound) {
      bookPanelRoot.__compMoreOutsideBound = true;
      document.addEventListener('pointerdown', (e) => {
        if (compState.moreMenuOpen && compState.dom?.moreWrap && !compState.dom.moreWrap.contains(e.target)) {
          closeCompanionMoreMenu();
        }
      }, true);
    }

    compState.dom = {
      root: compWrap,
      filterInput,
      sortBtn,
      moreWrap,
      moreBtn,
      moreMenu,
      treeEl,
    };
    return compState.dom;
  }

  function syncCompanionRailHeader() {
    const dom = compState.dom;
    if (!dom) return;
    if (dom.filterInput) {
      dom.filterInput.title = compState.binding?.dir ? `当前伴读目录：${compState.binding.dir}` : '筛选伴读文件';
    }
    if (dom.root) {
      dom.root.dataset.compDir = compState.binding?.dirName || '阅读笔记';
    }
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

    const openDirBtn = document.createElement('button');
    openDirBtn.type = 'button';
    openDirBtn.className = 'rs-comp-menu-item';
    openDirBtn.setAttribute('role', 'menuitem');
    openDirBtn.dataset.rsCompOpenExplorer = '1';
    openDirBtn.textContent = '在资源管理器中打开';
    openDirBtn.onclick = async () => {
      closeCompanionMoreMenu();
      const r = await window.myIDE?.reader?.companionOpenInExplorer?.(ctx.root, ctx.book);
      if (!r?.ok) window.MI?.toast?.(r?.error || '打开目录失败', 'err');
    };

    dom.moreMenu.append(syncItem, sep, openDirBtn);
  }

  function companionFileIcon(node) {
    if (node.type === 'dir') return STUDY_TREE_SVG.folder;
    if (typeof window.App?.ftIcon === 'function') return window.App.ftIcon(node.name || '');
    const lower = String(node.name || '').toLowerCase();
    if (/\.(md|markdown|txt)$/i.test(lower)) return STUDY_TREE_SVG.note;
    if (/\.drawio$/i.test(lower)) return STUDY_TREE_SVG.diagram;
    return STUDY_TREE_SVG.file;
  }

  function filterAndSortCompanionNodes(nodes, depth = 0) {
    const q = String(compState.filterQuery || '').trim().toLowerCase();
    const out = [];
    for (const node of nodes || []) {
      const isDir = node.type === 'dir';
      const filteredKids = isDir ? filterAndSortCompanionNodes(node.children || [], depth + 1) : [];
      const selfHit = !q || String(node.name || '').toLowerCase().includes(q) || String(node.relPath || '').toLowerCase().includes(q);
      if (!q || selfHit || filteredKids.length) {
        out.push(isDir ? { ...node, children: filteredKids } : node);
      }
    }
    out.sort((a, b) => {
      if (depth === 0) {
        if (a.isIndex && !b.isIndex) return -1;
        if (!a.isIndex && b.isIndex) return 1;
      }
      const ad = a.type === 'dir' ? 0 : 1;
      const bd = b.type === 'dir' ? 0 : 1;
      if (ad !== bd) return ad - bd;
      if (compState.sortBy === 'mtime') {
        const am = Number(a.mtimeMs || a.mtime || 0);
        const bm = Number(b.mtimeMs || b.mtime || 0);
        if (am !== bm) return bm - am;
      }
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN', { numeric: true });
    });
    return out;
  }

  function renderCompanionTree() {
    const dom = compState.dom;
    if (!dom?.treeEl) return;
    const prevScroll = dom.treeEl.scrollTop;
    const frag = document.createDocumentFragment();
    const curViewerPath = window.Viewer?.activeTab && !window.Viewer.activeTab.lockedBook ? window.Viewer.activeTab.path : '';
    const baseDirNorm = compState.binding?.dir ? normalize(compState.binding.dir) : '';
    let activeCompFile = '';
    if (curViewerPath && baseDirNorm && normalize(curViewerPath).startsWith(baseDirNorm + '/')) {
      activeCompFile = String(curViewerPath).replace(/\\/g, '/').slice(compState.binding.dir.replace(/[\\/]+$/, '').length + 1);
    }
    const filtering = !!String(compState.filterQuery || '').trim();
    const visibleTree = filterAndSortCompanionNodes(compState.tree);

    const appendNodes = (nodes, depth) => {
      for (const node of nodes) {
        const isDir = node.type === 'dir';
        const isExpanded = isDir && (filtering ? (node.children?.length > 0 || !compState.collapsedDirs.has(node.relPath)) : !compState.collapsedDirs.has(node.relPath));
        const isActive = !isDir && node.relPath === activeCompFile;
        const isSelected = compState.selectedPath === node.relPath;

        const row = document.createElement('div');
        row.className = 'study-file-row'
          + (isDir ? ' is-dir' : '')
          + (isExpanded ? ' expanded' : '')
          + (isActive ? ' active' : '')
          + (isSelected ? ' selected' : '');
        row.dataset.compPath = node.relPath;
        row.dataset.compFile = isDir ? '' : node.relPath;
        row.dataset.compType = node.type;
        row.setAttribute('role', 'treeitem');
        if (isDir) row.setAttribute('aria-expanded', String(isExpanded));
        row.setAttribute('aria-selected', String(isActive || isSelected));
        row.tabIndex = 0;
        row.style.paddingLeft = `${8 + depth * 14}px`;
        row.title = node.relPath;
        // 伴读树所有节点都能拖到 AI 对话框引用（含 index.md）；用绝对路径给 AI 面板拼 @ 引用。
        row.draggable = true;
        row.ondragstart = (e) => {
          const compDir = compState.binding?.dir || '';
          const absPath = node.relPath ? (compDir ? joinAbs(compDir, node.relPath) : node.relPath) : '';
          if (!node.isIndex) {
            e.dataTransfer?.setData?.('application/x-myide-comp-path', node.relPath);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove';
          } else if (e.dataTransfer) {
            // index.md 是伴读树自己的主笔记，不能写 comp-path 触发树内移动，只允许 copy 给 AI 引用。
            e.dataTransfer.effectAllowed = 'copy';
          }
          if (absPath) e.dataTransfer?.setData?.('text/myide-path', absPath);
        };
        if (isDir) {
          row.ondragover = (e) => {
            if (e.dataTransfer?.types?.includes('application/x-myide-comp-path') || e.dataTransfer?.files?.length) {
              e.preventDefault();
              e.stopPropagation();
              row.classList.add('drop-target');
              if (e.dataTransfer) e.dataTransfer.dropEffect = e.dataTransfer.files?.length ? 'copy' : 'move';
            }
          };
          row.ondragleave = () => { row.classList.remove('drop-target'); };
          row.ondrop = (e) => {
            row.classList.remove('drop-target');
            const internalRel = e.dataTransfer?.getData?.('application/x-myide-comp-path') || '';
            const extFiles = [...(e.dataTransfer?.files || [])].map((f) => window.myIDE?.getPathForFile?.(f) || f.path).filter(Boolean);
            if (internalRel) {
              e.preventDefault();
              e.stopPropagation();
              void moveCompanionPath(internalRel, node.relPath);
            } else if (extFiles.length) {
              e.preventDefault();
              e.stopPropagation();
              void copyExternalPathsIntoCompanion(extFiles, node.relPath);
            }
          };
        }

        const caret = document.createElement('span');
        caret.className = 'study-file-caret' + (isDir ? '' : ' is-leaf');
        if (isDir) caret.innerHTML = STUDY_TREE_SVG.chevronRight;

        const icon = document.createElement('span');
        icon.className = 'study-file-ic';
        icon.innerHTML = companionFileIcon(node);

        const name = document.createElement('span');
        name.className = 'study-file-name';
        name.textContent = node.name;

        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'study-file-more';
        more.dataset.rsCompItemMore = node.relPath;
        more.title = '更多操作';
        more.setAttribute('aria-label', `${node.name} 更多操作`);
        more.innerHTML = STUDY_TREE_SVG.more;
        more.onclick = (e) => {
          e.stopPropagation();
          compState.selectedPath = node.relPath;
          if (isDir) compState.selectedFolder = node.relPath;
          renderCompanionTree();
          openCompanionItemMenu(node, e.currentTarget);
        };

        if (isDir) {
          const addFileBtn = document.createElement('button');
          addFileBtn.type = 'button';
          addFileBtn.className = 'study-file-act';
          addFileBtn.dataset.action = 'new-file';
          addFileBtn.title = `在「${node.name}」内新建文件`;
          addFileBtn.setAttribute('aria-label', `在 ${node.name} 内新建文件`);
          addFileBtn.innerHTML = STUDY_TREE_SVG.filePlus;
          addFileBtn.onclick = (e) => {
            e.stopPropagation();
            void createCompanionFile(node.relPath);
          };

          const addDirBtn = document.createElement('button');
          addDirBtn.type = 'button';
          addDirBtn.className = 'study-file-act';
          addDirBtn.dataset.action = 'new-dir';
          addDirBtn.title = `在「${node.name}」内新建子目录`;
          addDirBtn.setAttribute('aria-label', `在 ${node.name} 内新建子目录`);
          addDirBtn.innerHTML = STUDY_TREE_SVG.folderPlus;
          addDirBtn.onclick = (e) => {
            e.stopPropagation();
            void createCompanionFolder(node.relPath);
          };

          row.append(caret, icon, name, addFileBtn, addDirBtn, more);
        } else {
          row.append(caret, icon, name, more);
        }

        row.onclick = async () => {
          compState.selectedPath = node.relPath;
          if (isDir) {
            compState.selectedFolder = node.relPath;
            if (compState.collapsedDirs.has(node.relPath)) compState.collapsedDirs.delete(node.relPath);
            else compState.collapsedDirs.add(node.relPath);
            renderCompanionTree();
            return;
          }
          compState.selectedFolder = companionParentDir(node.relPath);
          await openCompanionFile(node.relPath);
          renderCompanionTree();
        };
        row.onkeydown = (e) => {
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            void row.click();
          } else if (isDir && e.key === 'ArrowRight' && !isExpanded) {
            e.preventDefault();
            void row.click();
          } else if (isDir && e.key === 'ArrowLeft' && isExpanded) {
            e.preventDefault();
            void row.click();
          }
        };
        row.oncontextmenu = (e) => {
          e.preventDefault();
          e.stopPropagation();
          compState.selectedPath = node.relPath;
          if (isDir) compState.selectedFolder = node.relPath;
          renderCompanionTree();
          openCompanionItemMenu(node, e);
        };
        frag.append(row);

        if (isDir && isExpanded && Array.isArray(node.children) && node.children.length) {
          appendNodes(node.children, depth + 1);
        }
      }
    };

    appendNodes(visibleTree, 0);
    dom.treeEl.replaceChildren(frag);
    dom.treeEl.scrollTop = prevScroll;
  }

  async function focusBookTabAndJump(bookTabTarget, opts = {}) {
    if (!bookTabTarget || !window.Viewer) return;
    if (window.Viewer.activeTab !== bookTabTarget) {
      const idx = window.Viewer.openTabs.indexOf(bookTabTarget);
      if (idx >= 0) window.Viewer.activate(idx, { history: false });
    }
    if (bookTabTarget.isPdf && Number.isSafeInteger(opts?.pageIndex) && opts.pageIndex >= 0) {
      window.Reader?.gotoPdfPage?.(bookTabTarget.path, opts.pageIndex);
    } else if (bookTabTarget.isDocx && Number.isSafeInteger(opts?.chapterIndex) && opts.chapterIndex >= 0) {
      window.Reader?.gotoDocxHeading?.(bookTabTarget.path, opts.chapterIndex);
    } else if (!bookTabTarget.isPdf && !bookTabTarget.isDocx && Number.isSafeInteger(opts?.chapterIndex) && opts.chapterIndex >= 0) {
      try { await window.Reader?.goto?.(opts.chapterIndex, opts.anchor || null); } catch {}
    }
  }

  async function activateBookTab(tab, opts = {}) {
    const target = tab || getPinnedBookTab();
    if (!target) return { ok: false };
    releaseBookshelfOverlay();
    viewMode = 'book';
    syncViewModeAttr();
    window.App?.renderToolStrip?.();
    await focusBookTabAndJump(target, opts);
    window.Viewer?.refreshHeaderActions?.();
    syncUi();
    return { ok: true, tab: target };
  }

  function closeStudyPanel() {
    if (!studyOverlayOpen) return;
    studyOverlayOpen = false;
    syncUi();
  }

  async function renderStudyOverlay() {
    if (!studyBodyEl || !studyOverlayOpen || viewMode !== 'book') return;
    const effBook = getEffectiveBook();
    if (!effBook) {
      studyBodyEl.innerHTML = '<div class="rs-drawer-empty">打开一本书后即可使用闪卡与术语功能</div>';
      return;
    }
    const ctx = window.Reader?.notesContext?.(effBook);
    if (!ctx || !window.myIDE?.reader?.flashcardsList) {
      studyBodyEl.innerHTML = '<div class="rs-drawer-empty">将当前书籍纳入书库工作区后，将自动保存闪卡与术语表。</div>';
      return;
    }
    studyBodyEl.replaceChildren();
    await renderStudyDrawerTab(ctx);
  }

  function openStudyPanel(subTab = null) {
    if (!ensureInit()) return;
    if (subTab === 'flashcards' || subTab === 'glossary') studySubTab = subTab;
    studyOverlayOpen = true;
    syncUi();
    if (viewMode === 'book') void renderStudyOverlay();
  }

  function toggleStudyPanel(subTab = null) {
    if (!ensureInit()) return;
    if (subTab && ['flashcards', 'glossary'].includes(subTab)) {
      if (studyOverlayOpen && studySubTab === subTab) {
        closeStudyPanel();
      } else {
        openStudyPanel(subTab);
      }
      return;
    }
    if (studyOverlayOpen) closeStudyPanel();
    else openStudyPanel();
  }

  function toggleCompanionDrawer(tabName = null) {
    if (!ensureInit()) return;
    if (tabName === 'ai') {
      window.App?.toggleAi?.();
      return;
    }
    if (tabName === 'glossary') {
      toggleStudyPanel();
      return;
    }
    void toggleSplitView();
  }

  function openCompanionDrawer(tabName = 'companion', fileToOpen = null) {
    if (!ensureInit()) return;
    if (tabName === 'ai') {
      window.App?.showAi?.();
      return;
    }
    if (tabName === 'glossary') {
      openStudyPanel();
      return;
    }
    if (fileToOpen) {
      void notifyCompanionUpdated(fileToOpen);
    }
  }

  async function onSplitOpened(rightGroup) {
    const pinnedBook = getPinnedBookTab();
    if (!pinnedBook || !window.Viewer) return;
    const existingComp = window.Viewer.openTabs.slice().reverse().find((t) => !t.lockedBook);
    if (existingComp) {
      window.Viewer.moveTabToPane?.(existingComp, 1);
      syncSplitButton();
      return;
    }
    if (!compState.binding?.dir) await loadCompanionDirectory();
    if (compState.binding?.dir) {
      const indexAbs = joinAbs(compState.binding.dir, 'index.md');
      await window.Viewer.openFile(indexAbs, { paneIndex: 1, reveal: false });
      compState.selectedPath = 'index.md';
      renderCompanionTree();
    }
    syncSplitButton();
  }

  async function toggleSplitView(forceState = null) {
    if (!ensureInit()) return false;
    const pinnedBook = getPinnedBookTab();
    if (!pinnedBook || !window.Viewer) return false;
    const curSplit = !!window.Viewer.isSplit?.();
    const next = forceState == null ? !curSplit : !!forceState;
    if (!next) {
      if (!curSplit) return false;
      window.Viewer.focusPaneByIndex?.(0);
      window.Viewer.collapsePanes?.();
      syncSplitButton();
      return false;
    }
    if (curSplit) return true;
    if (window.Viewer.activeTab !== pinnedBook) {
      const idx = window.Viewer.openTabs.indexOf(pinnedBook);
      if (idx >= 0) window.Viewer.activate(idx, { history: false });
    }
    const ok = window.Viewer.splitEditor?.('horizontal');
    syncSplitButton();
    return !!ok;
  }

  async function openCompanionFile(relPathOrAbs, mode = null, opts = {}) {
    if (!ensureInit() || !relPathOrAbs) return { ok: false };
    const effBook = getEffectiveBook();
    const ctx = effBook ? window.Reader?.notesContext?.(effBook) : null;
    if (!ctx?.root || !ctx?.book) {
      window.MI?.toast?.('请先将书籍放入书库工作区', 'err');
      return { ok: false };
    }
    if (!compState.binding?.dir) await loadCompanionDirectory();
    const baseDir = compState.binding?.dir || '';
    const isAbs = /^[a-zA-Z]:[\\/]|^\//.test(String(relPathOrAbs));
    const absPath = isAbs ? String(relPathOrAbs) : (baseDir ? joinAbs(baseDir, relPathOrAbs) : '');
    if (!absPath) {
      window.MI?.toast?.('无法定位伴读目录路径', 'err');
      return { ok: false };
    }
    if (window.App?.getSpaceMode?.() === 'bookshelf' && window.Viewer?.getWorkspaceKey?.() !== 'bookshelf') {
      window.Viewer?.swapWorkspace?.('bookshelf');
    }
    releaseBookshelfOverlay();
    viewMode = 'book';
    syncViewModeAttr();
    window.App?.renderToolStrip?.();
    const openOpts = { reveal: false };
    if (window.Viewer?.isSplit?.() && !opts?.forceFullTab) openOpts.paneIndex = 1;
    await window.Viewer?.openFile?.(absPath, openOpts);
    if (!isAbs) compState.selectedPath = relPathOrAbs;
    renderCompanionTree();
    return { ok: true, path: absPath };
  }

  async function notifyCompanionUpdated(relPath = 'index.md') {
    if (!initialized) return;
    const effBook = getEffectiveBook();
    const ctx = effBook ? window.Reader?.notesContext?.(effBook) : null;
    if (!ctx?.root || !ctx?.book) return;
    await loadCompanionDirectory();
    if (viewMode === 'book' && bookTab === 'files') {
      ensureCompanionFilesPanel();
      syncCompanionRailHeader();
      renderCompanionTree();
    }
    const targetPath = String(relPath || 'index.md').trim();
    const compDir = compState.binding?.dir || '';
    if (compDir && targetPath && window.myIDE?.reader?.companionReadFile) {
      const readRes = await window.myIDE.reader.companionReadFile(ctx.root, ctx.book, targetPath);
      if (readRes?.ok && typeof readRes.content === 'string') {
        const absPath = joinAbs(compDir, targetPath);
        window.Viewer?.replaceTabContent?.(absPath, readRes.content, {
          silentExternal: true,
          diskVersion: readRes.version || null,
        });
      }
    }
  }

  async function refreshCompanion(preferredFile = null) {
    if (!initialized || !getEffectiveBook()) return;
    await flushCompanionSave();
    await notifyCompanionUpdated(preferredFile || '');
    if (studyOverlayOpen && viewMode === 'book') {
      await renderStudyOverlay();
    }
  }

  async function openCompanionInBigTab(ctx, relPath, opts = {}) {
    return openCompanionFile(relPath, opts?.mode || null, { forceFullTab: opts?.forceFullTab === true });
  }

  async function appendToActiveCompanionNote(text, ctx = null) {
    const useCtx = ctx || window.Reader?.notesContext?.(getEffectiveBook());
    if (!useCtx?.root || !useCtx?.book || !window.myIDE?.reader?.companionAppendExcerpt) return { ok: false };
    await flushCompanionSave();
    const vActive = window.Viewer?.activeTab;
    const compDir = compState.binding?.dir || '';
    let targetFile = 'index.md';
    if (vActive && !vActive.lockedBook && /\.(md|markdown)$/i.test(vActive.name || '') && compDir) {
      const baseNorm = normalize(compDir);
      const tabNorm = normalize(vActive.path);
      if (tabNorm.startsWith(baseNorm + '/')) {
        targetFile = String(vActive.path).replace(/\\/g, '/').slice(compDir.replace(/[\\/]+$/, '').length + 1) || 'index.md';
      }
    }
    if (targetFile === 'index.md') {
      const r = await window.myIDE.reader.companionAppendExcerpt(useCtx.root, useCtx.book, {
        note: text,
        chapterTitle: useCtx.chapterTitle || '',
        ch: useCtx.isPdf ? undefined : useCtx.index,
        block: useCtx.anchor?.block || 0,
        page: useCtx.isPdf ? (useCtx.index + 1) : undefined,
      });
      if (r?.ok) await notifyCompanionUpdated('index.md');
      return r;
    }
    const readRes = await window.myIDE.reader.companionReadFile(useCtx.root, useCtx.book, targetFile);
    if (!readRes?.ok) return readRes;
    const base = String(readRes.content || '');
    const sep = base && !base.endsWith('\n') ? '\n\n' : (base ? '\n' : '');
    const wRes = await window.myIDE.reader.companionWriteFile(useCtx.root, useCtx.book, targetFile, base + sep + text + '\n');
    if (wRes?.ok) await notifyCompanionUpdated(targetFile);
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
    if (!studyBodyEl || !ctx) return;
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
        void renderStudyOverlay();
      };
      subHeader.append(btn);
    }

    const content = document.createElement('div');
    content.className = 'rs-study-content';
    wrap.append(subHeader, content);
    studyBodyEl.append(wrap);

    if (studySubTab === 'flashcards') {
      await loadFlashcardsForBook(ctx, { force: true });
      if (!content.isConnected || !studyOverlayOpen || studySubTab !== 'flashcards') return;
      renderFlashcardsPane(content, ctx);
    } else {
      await loadGlossaryForBook(ctx, { force: true });
      if (!content.isConnected || !studyOverlayOpen || studySubTab !== 'glossary') return;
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
    studySubTab = 'flashcards';
    studyOverlayOpen = true;
    flashcardState.reviewing = false;
    flashcardState.editingId = null;
    flashcardState.creating = true;
    flashcardState.draft = { front, back, sourceQuote, anchorUri, tags, cardType };
    syncUi();
    void renderStudyOverlay().then(() => {
      const inp = studyBodyEl?.querySelector('[data-fc-front]');
      if (inp) inp.focus();
    });
    return true;
  }

  function openGlossaryCreator({ term = '', aliases = '', category = '概念', definition = '', anchorUri = '' } = {}) {
    if (!ensureInit()) return false;
    studySubTab = 'glossary';
    studyOverlayOpen = true;
    glossaryState.editingTerm = null;
    glossaryState.creating = true;
    glossaryState.draft = { term, aliases, category, definition, anchorUri };
    syncUi();
    void renderStudyOverlay().then(() => {
      const inp = studyBodyEl?.querySelector('[data-gl-def]');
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
    syncViewModeAttr();
    const isBook = viewMode === 'book';
    if (studyOverlayEl) studyOverlayEl.hidden = !(isBook && studyOverlayOpen);
    syncSplitButton();
    if (studyToggleBtn) {
      studyToggleBtn.classList.toggle('active', studyOverlayOpen && isBook);
      studyToggleBtn.setAttribute('aria-expanded', String(studyOverlayOpen && isBook));
    }

    if (!isBook) {
      mountShelfLibCard();
      window.Bookshelf?.syncSidebarVisible?.(true);
    } else {
      syncBookRailTabs();
      void renderBookRailContent();
    }
    window.App?.syncFramelessChrome?.();
  }

  function showShelf() {
    if (!ensureInit()) return;
    void flushCompanionSave();
    void window.ReaderPlus?.flushReadingStats?.();
    window.Reader?.flush?.();
    suspendPipForShelf();
    viewMode = 'shelf';
    clearTabbarChrome();
    syncUi();
    window.App?.renderToolStrip?.();
    window.Bookshelf?.show?.();
    window.Bookshelf?.refresh?.();
    window.Shortcuts?.invalidateContext?.();
  }

  function showOutline(tabName = 'toc') {
    if (!ensureInit()) return;
    bookTab = ['files', 'toc', 'thumbs', 'notes', 'bookmarks'].includes(tabName) ? tabName : 'toc';
    if (document.body.classList.contains('sidebar-collapsed')) {
      window.App?.toggleSidebar?.(false);
    }
    syncUi();
  }

  function resetBookWorkspaceState() {
    studyOverlayOpen = false;
    currentBook = null;
    compState.bookKey = '';
    compState.ctx = null;
    compState.binding = null;
    compState.files = [];
    compState.folders = [];
    compState.tree = [];
    compState.selectedFolder = '';
    compState.selectedPath = '';
    compState.dom = null;
    flashcardState.bookKey = '';
    glossaryState.bookKey = '';
  }

  async function openBook(file, opts = {}) {
    if (!ensureInit()) return { ok: false, error: '阅读空间未就绪' };
    const nf = normalize(file);
    if (window.App?.getSpaceMode?.() === 'bookshelf' && window.Viewer?.getWorkspaceKey?.() !== 'bookshelf') {
      window.Viewer?.swapWorkspace?.('bookshelf');
    }
    const existingBook = getPinnedBookTab();
    if (existingBook && normalize(existingBook.path) === nf) {
      releaseBookshelfOverlay();
      viewMode = 'book';
      syncViewModeAttr();
      window.App?.renderToolStrip?.();
      await focusBookTabAndJump(existingBook, opts);
      window.Viewer?.refreshHeaderActions?.();
      syncUi();
      return { ok: true, tab: existingBook };
    }

    // 单书硬约束：切换新书前先保存所有脏标签、清理旧书与旧伴读标签，绝不影响开发/学习工作区
    await flushCompanionSave();
    try { await window.Reader?.sync?.(); } catch {}
    window.Viewer?.clearWorkspaceTabs?.();
    resetBookWorkspaceState();

    const isPdf = /\.pdf$/i.test(file);
    const isDocx = /\.docx$/i.test(file);
    const isReader = !isPdf && !isDocx;
    const name = String(file).split(/[\\/]/).pop() || '书籍';
    const libRec = (window.Reader?.library?.(true) || []).find((b) => normalize(b.path) === nf);
    const title = libRec?.title || name.replace(/\.(txt|epub|cbz|cbr|zip|mobi|azw3|pdf|md|markdown|docx)$/i, '');

    if (isPdf && Number.isSafeInteger(opts?.pageIndex) && opts.pageIndex >= 0) {
      window.Reader?.setPendingPdfPage?.(file, opts.pageIndex);
    }

    releaseBookshelfOverlay();
    viewMode = 'book';
    bookTab = 'files';
    syncViewModeAttr();
    window.App?.renderToolStrip?.();

    const openRes = await window.Viewer?.openFile?.(file, {
      lockedBook: true,
      reader: isReader,
      readingPdf: isPdf,
      readingDocx: isDocx,
      bookTitle: title,
      bookId: libRec?.id || '',
      reveal: false,
      history: false,
    });
    const tab = getPinnedBookTab();
    if (tab) {
      tab.title = tab.readerInfo?.title || title || tab.name;
      tab.format = formatBadgeOf(tab.path);
      tab.isPdf = isPdf;
      tab.isDocx = isDocx;
      currentBook = tab;
      if (Number.isSafeInteger(opts?.chapterIndex) && opts.chapterIndex >= 0 && !isPdf) {
        if (isDocx) window.Reader?.gotoDocxHeading?.(tab.path, opts.chapterIndex);
        else { try { await window.Reader?.goto?.(opts.chapterIndex, opts.anchor || null); } catch {} }
      } else if (isPdf && Number.isSafeInteger(opts?.pageIndex) && opts.pageIndex >= 0) {
        window.Reader?.gotoPdfPage?.(tab.path, opts.pageIndex);
      }
    }
    syncUi();
    if (studyOverlayOpen) void renderStudyOverlay();
    window.AiPanel?.onPageChange?.();
    scheduleReaderContextSync();
    window.Shortcuts?.invalidateContext?.();
    if (openRes?.ok === false && (!tab || tab.error)) {
      return { ok: false, error: tab?.error || openRes?.error || '打开书籍失败' };
    }
    return { ok: true, tab };
  }

  async function closeBook(targetPath = null) {
    if (!window.Viewer) { showShelf(); return; }
    if (targetPath) {
      const targetTab = window.Viewer.openTabs.find((t) => normalize(t.path) === normalize(targetPath));
      if (targetTab && !targetTab.lockedBook) {
        const idx = window.Viewer.openTabs.indexOf(targetTab);
        if (idx >= 0) await window.Viewer.closeTab(idx);
        return;
      }
    }
    await flushCompanionSave();
    try { await window.Reader?.sync?.(); } catch {}
    window.Viewer.clearWorkspaceTabs?.();
    resetBookWorkspaceState();
    showShelf();
  }

  function enter({ showHome = false } = {}) {
    if (!ensureInit()) return;
    active = true;
    refreshLibraries();
    rootEl.classList.remove('hidden');
    const pinned = getPinnedBookTab();
    if (showHome || !pinned) {
      viewMode = 'shelf';
      currentBook = null;
      window.Bookshelf?.show?.();
    } else {
      currentBook = pinned;
      viewMode = 'book';
      releaseBookshelfOverlay();
    }
    syncUi();
    window.Viewer?.renderActive?.();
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
    delete document.body.dataset.readingView;
    clearTabbarChrome();
    const quickBar = document.getElementById('ai-reader-quickbar');
    if (quickBar) quickBar.hidden = true;
    rootEl.classList.add('hidden');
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
          const article = getEffectiveBook()?.domEl?.querySelector?.('.reader-article') || document.querySelector('#viewer .reader-view .reader-article, .reader-view .reader-article');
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
    const ctx = window.Reader?.notesContext?.(getEffectiveBook());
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
      await notifyCompanionUpdated('index.md');
      window.MI?.toast?.(`已记入时间戳 [${ts}] 到伴读笔记 index.md`, 'ok');
      return { ok: true, formattedTime: ts, line, url: videoUrl };
    } catch (err) {
      window.MI?.toast?.('记入时间戳失败：' + (err?.message || err), 'err');
      return { ok: false, error: err?.message || String(err) };
    }
  }

  function initPipVideoUi() {
    pipShellEl = rootEl.querySelector('[data-rs-pip-shell]');
    pipHeaderEl = rootEl.querySelector('[data-rs-pip-drag]');
    pipTitleEl = rootEl.querySelector('[data-rs-pip-title]');
    pipBarEl = rootEl.querySelector('[data-rs-pip-bar]');
    pipInputEl = rootEl.querySelector('[data-rs-pip-input]');
    pipStageEl = rootEl.querySelector('[data-rs-pip-stage]');
    pipEmptyEl = rootEl.querySelector('[data-rs-pip-empty]');
    pipResizeEl = rootEl.querySelector('[data-rs-pip-resize]');
    if (!pipShellEl) return;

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
    getViewMode: () => viewMode,
    activeTab,
    currentBook: () => getPinnedBookTab(),
    openTabs: () => (window.Viewer?.openTabs ? window.Viewer.openTabs.slice() : []),
    enter,
    leave,
    openBook,
    closeBook,
    activateTab: activateBookTab,
    mountPdfBook,
    mountDocxBook,
    mountShelfLibCard,
    renderPaneChrome,
    onSplitOpened,
    syncSplitButton,
    showShelf,
    showOutline,
    toggleRail: () => window.App?.toggleSidebar?.(),
    toggleSplitView,
    isSplitMode: () => !!window.Viewer?.isSplit?.(),
    toggleStudyPanel,
    openStudyPanel,
    closeStudyPanel,
    isStudyPanelOpen: () => studyOverlayOpen,
    toggleCompanionDrawer,
    openCompanionDrawer,
    openCompanionFile,
    openCompanionInBigTab,
    notifyCompanionUpdated,
    flushCompanionSave,
    refreshCompanion,
    appendToActiveCompanionNote,
    syncAiButtonState,
    mountAiQuickBar,
    isDrawerOpen: () => studyOverlayOpen,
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
        if (studyOverlayOpen) void renderStudyOverlay();
      }
    },
  };
})();
