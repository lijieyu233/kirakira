// 浏览器下载管理器：顶栏进度环、下载列表、KiraKira/阅读空间联动与保存设置。
// 独立成文件而不是塞进 browser.js：下载状态推送频率高，拆开后能单独做 jsdom 单测，
// 也避免和主浏览器面板那套 5000 行初始化逻辑纠缠。
(function () {
  'use strict';

  const RING_C = 62.83;
  const READER_EXTS = new Set(['pdf', 'epub']);
  // 这些扩展名在开发空间由 Viewer 直接打开；其余类型交给系统默认程序
  const KIRAKIRA_EXTS = new Set([
    'md', 'markdown', 'txt', 'json', 'js', 'ts', 'tsx', 'jsx', 'py', 'css', 'html', 'xml',
    'yaml', 'yml', 'sql', 'sh', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'mp4', 'webm',
    'mp3', 'wav', 'ogg', 'flac', 'docx', 'xlsx', 'csv', 'drawio',
  ]);

  const ICONS = {
    pause: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.4 3v10M10.6 3v10"/></svg>',
    play: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2l7.2 4.8L5 12.8z"/></svg>',
    cancel: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/></svg>',
    retry: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 3.2v3.2H9.8"/></svg>',
    remove: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.6 4.2h10.8M6 4.2V2.8h4v1.4M4 4.2l.7 9h6.6l.7-9"/></svg>',
    open: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9 2h5v5m0-5L7 9M6 3H3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-3"/></svg>',
    folder: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.2a1 1 0 0 1 1-1h3l1.3 1.5H13a1 1 0 0 1 1 1v6.1a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/></svg>',
    book: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.4C6.7 2.5 4.8 2.3 3 2.5v10c1.8-.2 3.7 0 5 .9 1.3-.9 3.2-1.1 5-.9v-10c-1.8-.2-3.7 0-5 .9zM8 3.4v10"/></svg>',
    code: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.4 4.4L2 8l3.4 3.6M10.6 4.4L14 8l-3.4 3.6M9.2 2.8l-2.4 10.4"/></svg>',
    file: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.4 2.2h6.2l3 3v8.6H3.4z"/><path d="M9.6 2.2v3h3"/></svg>',
  };

  const state = {
    items: [],
    settings: { dir: '', askEveryTime: false },
    filter: 'all',
    hooks: {},
  };
  let els = {};
  let initialized = false;
  let unsub = null;
  let pulseTimer = null;

  const getApi = () => (window.myIDE && window.myIDE.browser) || null;

  function toast(msg, type) {
    try {
      if (window.MI && typeof window.MI.toast === 'function') window.MI.toast(msg, type || 'err');
    } catch {}
  }

  function fmtBytes(n) {
    const v = Number(n);
    if (!Number.isFinite(v) || v <= 0) return '0 B';
    if (v < 1024) return Math.round(v) + ' B';
    const units = ['KB', 'MB', 'GB', 'TB'];
    let x = v / 1024;
    let i = 0;
    while (x >= 1024 && i < units.length - 1) { x /= 1024; i++; }
    // 三位数去掉小数位，避免列表里宽度来回跳
    return (x >= 100 ? Math.round(x) : x.toFixed(1)) + ' ' + units[i];
  }

  function fmtEta(sec) {
    const s = Number(sec);
    if (!Number.isFinite(s) || s < 0) return '';
    if (s < 60) return Math.round(s) + ' 秒';
    const m = Math.floor(s / 60);
    const r = Math.round(s % 60);
    if (m < 60) return m + ' 分 ' + r + ' 秒';
    const h = Math.floor(m / 60);
    return h + ' 小时 ' + (m % 60) + ' 分';
  }

  function extOf(name) {
    const base = String(name || '').split(/[\\/]/).pop() || '';
    const i = base.lastIndexOf('.');
    return i > 0 ? base.slice(i + 1).toLowerCase() : '';
  }

  function progressOf(item) {
    const total = Number(item.totalBytes) || 0;
    const recv = Number(item.receivedBytes) || 0;
    if (total <= 0) return null;
    return Math.max(0, Math.min(100, (recv / total) * 100));
  }

  function normalizeItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = raw.id != null ? String(raw.id) : '';
    if (!id) return null;
    const statuses = ['progressing', 'paused', 'completed', 'failed', 'cancelled'];
    const status = statuses.includes(raw.status) ? raw.status : 'failed';
    return {
      id,
      filename: String(raw.filename || (raw.savePath ? String(raw.savePath).split(/[\\/]/).pop() : '') || '未命名文件'),
      url: raw.url ? String(raw.url) : '',
      savePath: raw.savePath ? String(raw.savePath) : '',
      totalBytes: Math.max(0, Number(raw.totalBytes) || 0),
      receivedBytes: Math.max(0, Number(raw.receivedBytes) || 0),
      speedBps: Math.max(0, Number(raw.speedBps) || 0),
      etaSec: Number.isFinite(Number(raw.etaSec)) ? Number(raw.etaSec) : -1,
      status,
      error: raw.error ? String(raw.error) : '',
      fileMissing: !!raw.fileMissing,
      createdAt: raw.createdAt || 0,
      completedAt: raw.completedAt || 0,
      mimeType: raw.mimeType ? String(raw.mimeType) : '',
    };
  }

  function refreshEls() {
    els = {
      btn: document.getElementById('bw-downloads-btn'),
      ringFill: document.getElementById('bw-dl-ring-fill'),
      panel: document.getElementById('bw-downloads-panel'),
      list: document.getElementById('bw-dl-list'),
      filterAll: document.getElementById('bw-dl-filter-all'),
      filterActive: document.getElementById('bw-dl-filter-active'),
      clearDone: document.getElementById('bw-dl-clear-done'),
      toggleSettings: document.getElementById('bw-dl-toggle-settings'),
      close: document.getElementById('bw-dl-close'),
      settings: document.getElementById('bw-dl-settings'),
      dirPath: document.getElementById('bw-dl-dir-path'),
      pickDir: document.getElementById('bw-dl-pick-dir'),
      askCheck: document.getElementById('bw-dl-ask-check'),
      openFolder: document.getElementById('bw-dl-open-folder'),
    };
  }

  function pulseButton() {
    const btn = els.btn;
    if (!btn) return;
    btn.classList.remove('is-pulse');
    // 读一次布局属性强制重排，否则连续两次完成时动画不会重新播放
    void btn.offsetWidth;
    btn.classList.add('is-pulse');
    if (pulseTimer) clearTimeout(pulseTimer);
    pulseTimer = setTimeout(() => {
      btn.classList.remove('is-pulse');
      pulseTimer = null;
    }, 900);
  }

  function renderProgress() {
    const btn = els.btn;
    const fill = els.ringFill;
    if (!btn) return;
    const active = state.items.filter(it => it.status === 'progressing');
    if (!active.length) {
      btn.classList.remove('is-active', 'is-indeterminate');
      if (fill) fill.style.strokeDashoffset = String(RING_C);
      btn.title = '下载';
      return;
    }
    btn.classList.add('is-active');
    // 只要有一个任务总大小未知，汇总比例就不可信，直接走不确定态转圈
    const unknown = active.some(it => !(it.totalBytes > 0));
    const total = active.reduce((a, it) => a + (it.totalBytes || 0), 0);
    if (unknown || total <= 0) {
      btn.classList.add('is-indeterminate');
      if (fill) fill.style.strokeDashoffset = String(RING_C);
      btn.title = '下载中 (' + active.length + ')';
      return;
    }
    btn.classList.remove('is-indeterminate');
    const recv = active.reduce((a, it) => a + (it.receivedBytes || 0), 0);
    const pct = Math.max(0, Math.min(100, Math.round((recv / total) * 100)));
    if (fill) fill.style.strokeDashoffset = (RING_C * (1 - pct / 100)).toFixed(2);
    const speed = active.reduce((a, it) => a + (it.speedBps || 0), 0);
    btn.title = '下载中 (' + active.length + ') · ' + pct + '% · ' + fmtBytes(speed) + '/s';
  }

  function renderSettings() {
    const dir = state.settings.dir || '';
    if (els.dirPath) {
      els.dirPath.textContent = dir || '未设置';
      els.dirPath.title = dir;
    }
    if (els.askCheck) els.askCheck.checked = !!state.settings.askEveryTime;
    // 底栏按要求只留按钮，完整路径通过 title 暴露，不额外渲染右下角文字
    if (els.openFolder) {
      els.openFolder.title = dir ? '打开下载文件夹：' + dir : '打开下载文件夹';
    }
  }

  function makeActBtn(label, iconName, action, onClick, extraCls) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dl-act' + (extraCls ? ' ' + extraCls : '');
    b.dataset.action = action;
    b.title = label;
    b.setAttribute('aria-label', label);
    // 下载列表行采用右侧紧凑纯图标操作，防止多词胶囊把行撑高成 3~4 行
    b.innerHTML = ICONS[iconName] || '';
    b.onclick = ev => {
      ev.stopPropagation();
      try {
        const r = onClick();
        if (r && typeof r.catch === 'function') r.catch(err => toast((err && err.message) || String(err), 'err'));
      } catch (err) {
        toast((err && err.message) || String(err), 'err');
      }
    };
    return b;
  }

  function buildItem(it) {
    const row = document.createElement('div');
    row.className = 'dl-item';
    row.dataset.id = it.id;
    row.dataset.status = it.status;
    row.setAttribute('role', 'listitem');

    const icon = document.createElement('span');
    icon.className = 'dl-file-icon';
    icon.innerHTML = ICONS.file;
    row.appendChild(icon);

    const main = document.createElement('div');
    main.className = 'dl-main';

    const name = document.createElement('div');
    name.className = 'dl-name';
    name.textContent = it.filename;
    name.title = it.savePath || it.filename;
    main.appendChild(name);

    const meta = document.createElement('div');
    meta.className = 'dl-meta';
    main.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'dl-actions';

    if (it.status === 'progressing' || it.status === 'paused') {
      const pct = progressOf(it);
      const bar = document.createElement('div');
      bar.className = 'dl-bar' + (it.status === 'paused' ? ' is-paused' : '');
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      if (pct != null) bar.setAttribute('aria-valuenow', String(Math.round(pct)));
      const fill = document.createElement('div');
      fill.className = 'dl-bar-fill' + (pct == null ? ' is-indeterminate' : '');
      fill.style.width = pct == null ? '100%' : pct.toFixed(1) + '%';
      bar.appendChild(fill);
      main.insertBefore(bar, meta);
    }

    if (it.status === 'progressing') {
      row.classList.add('is-progressing');
      const parts = [];
      if (it.totalBytes > 0) {
        const pct = progressOf(it);
        parts.push(fmtBytes(it.receivedBytes) + ' / ' + fmtBytes(it.totalBytes));
        if (it.speedBps > 0) parts.push(fmtBytes(it.speedBps) + '/s');
        const eta = fmtEta(it.etaSec);
        if (eta) parts.push('剩余 ' + eta);
        if (pct != null && !(it.speedBps > 0)) parts.push(Math.round(pct) + '%');
      } else {
        parts.push(fmtBytes(it.receivedBytes));
        if (it.speedBps > 0) parts.push(fmtBytes(it.speedBps) + '/s');
      }
      meta.textContent = parts.join(' · ');
      actions.appendChild(makeActBtn('暂停', 'pause', 'pause', () => control(it.id, 'pause')));
      actions.appendChild(makeActBtn('取消', 'cancel', 'cancel', () => control(it.id, 'cancel'), 'is-danger'));
    } else if (it.status === 'paused') {
      row.classList.add('is-paused');
      const size = it.totalBytes > 0
        ? fmtBytes(it.receivedBytes) + ' / ' + fmtBytes(it.totalBytes)
        : fmtBytes(it.receivedBytes);
      meta.textContent = '已暂停 · ' + size;
      actions.appendChild(makeActBtn('继续', 'play', 'resume', () => control(it.id, 'resume'), 'is-link'));
      actions.appendChild(makeActBtn('取消', 'cancel', 'cancel', () => control(it.id, 'cancel'), 'is-danger'));
    } else if (it.status === 'completed' && it.fileMissing) {
      // 文件已被外部删掉：文件名标删除线并隐藏全部打开/联动入口，避免反复点出报错
      row.classList.add('is-missing');
      meta.textContent = '文件已移除';
      actions.appendChild(makeActBtn('重新下载', 'retry', 'retry', () => control(it.id, 'retry'), 'is-link'));
      actions.appendChild(makeActBtn('从记录中移除', 'remove', 'remove', () => control(it.id, 'remove'), 'is-danger'));
    } else if (it.status === 'completed') {
      const size = it.totalBytes > 0 ? it.totalBytes : it.receivedBytes;
      meta.textContent = fmtBytes(size);
      const ext = extOf(it.filename || it.savePath);
      if (READER_EXTS.has(ext)) {
        actions.appendChild(makeActBtn('在阅读空间打开', 'book', 'open-reader', () => openInReadingSpace(it.id), 'is-link'));
      } else if (KIRAKIRA_EXTS.has(ext)) {
        actions.appendChild(makeActBtn('在 KiraKira 中打开', 'code', 'open-kirakira', () => openInKiraKira(it.id), 'is-link'));
      }
      actions.appendChild(makeActBtn('打开文件', 'open', 'open-file', () => openFile(it.id)));
      actions.appendChild(makeActBtn('在文件夹中显示', 'folder', 'show-folder', () => showInFolder(it.id)));
      actions.appendChild(makeActBtn('从记录中移除', 'remove', 'remove', () => control(it.id, 'remove'), 'is-danger'));
    } else {
      row.classList.add('is-failed');
      meta.textContent = it.status === 'failed' ? (it.error || '下载失败') : '已取消';
      actions.appendChild(makeActBtn('重新下载', 'retry', 'retry', () => control(it.id, 'retry'), 'is-link'));
      actions.appendChild(makeActBtn('从记录中移除', 'remove', 'remove', () => control(it.id, 'remove'), 'is-danger'));
    }

    row.appendChild(main);
    row.appendChild(actions);
    return row;
  }

  function renderList() {
    const listEl = els.list;
    if (!listEl) return;
    const items = state.filter === 'active'
      ? state.items.filter(it => it.status === 'progressing' || it.status === 'paused')
      : state.items;
    listEl.textContent = '';
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'dl-empty';
      empty.textContent = state.filter === 'active' ? '没有进行中的下载' : '暂无下载记录';
      listEl.appendChild(empty);
      return;
    }
    for (const it of items) listEl.appendChild(buildItem(it));
  }

  function renderAll() {
    renderProgress();
    renderSettings();
    renderList();
  }

  function setFilter(f) {
    state.filter = f === 'active' ? 'active' : 'all';
    if (els.filterAll) {
      els.filterAll.classList.toggle('is-active', state.filter === 'all');
      els.filterAll.setAttribute('aria-selected', String(state.filter === 'all'));
    }
    if (els.filterActive) {
      els.filterActive.classList.toggle('is-active', state.filter === 'active');
      els.filterActive.setAttribute('aria-selected', String(state.filter === 'active'));
    }
    renderList();
  }

  function applyState(payload) {
    payload = payload || {};
    if (Array.isArray(payload.items)) {
      state.items = payload.items.map(normalizeItem).filter(Boolean);
    }
    if (payload.settings && typeof payload.settings === 'object') {
      state.settings = {
        dir: typeof payload.settings.dir === 'string' ? payload.settings.dir : state.settings.dir,
        askEveryTime: !!payload.settings.askEveryTime,
      };
    }
    if (payload.justCompletedId && !state.items.some(it => it.status === 'progressing')) {
      pulseButton();
    }
    renderAll();
    return state.items;
  }

  async function refresh() {
    const api = getApi();
    if (!api || typeof api.getDownloads !== 'function') return;
    try {
      const res = await api.getDownloads();
      if (res && res.ok === false) {
        toast(res.error || '读取下载列表失败', 'err');
        return;
      }
      if (res) applyState({ items: res.items, settings: res.settings });
    } catch {}
  }

  async function control(id, action) {
    const api = getApi();
    if (!api || typeof api.controlDownload !== 'function') return;
    let res;
    try {
      res = await api.controlDownload(id, action);
    } catch (err) {
      toast((err && err.message) || '操作失败', 'err');
      return;
    }
    if (res && res.ok === false) {
      toast(res.error || '操作失败', 'err');
      return;
    }
    if (res && (Array.isArray(res.items) || res.settings)) {
      applyState({ items: res.items, settings: res.settings });
    } else {
      await refresh();
    }
  }

  function markMissing(id) {
    let changed = false;
    for (const it of state.items) {
      if (it.id === id && !it.fileMissing) {
        it.fileMissing = true;
        changed = true;
      }
    }
    if (changed) renderAll();
  }

  async function openFile(id) {
    const api = getApi();
    if (!api || typeof api.openDownloadFile !== 'function') return;
    try {
      const res = await api.openDownloadFile(id);
      if (res && res.fileMissing) {
        markMissing(id);
        toast('文件已被移除，无法打开', 'err');
        return;
      }
      if (res && res.ok === false) toast(res.error || '无法打开文件', 'err');
    } catch (err) {
      toast((err && err.message) || '无法打开文件', 'err');
    }
  }

  async function showInFolder(id) {
    const api = getApi();
    if (!api || typeof api.showDownloadInFolder !== 'function') return;
    try {
      const res = await api.showDownloadInFolder(id);
      if (res && res.fileMissing) {
        markMissing(id);
        toast('文件已被移除，无法定位', 'err');
        return;
      }
      if (res && res.ok === false) toast(res.error || '无法在文件夹中显示', 'err');
    } catch (err) {
      toast((err && err.message) || '无法在文件夹中显示', 'err');
    }
  }

  function libPath(lib) {
    if (!lib) return '';
    return typeof lib === 'string' ? lib : (lib.path || '');
  }

  async function openInReadingSpace(id) {
    const it = state.items.find(x => x.id === id);
    if (!it || !it.savePath) return;
    const api = getApi();
    // 先暂停浏览器里正在播放的媒体：用户点「在阅读空间打开」就是要切走看书
    try {
      if (api && typeof api.pauseMedia === 'function') {
        await api.pauseMedia({ pauseAllAudible: true });
      }
    } catch {}
    const App = window.App || {};
    const ReaderObj = window.Reader || {};
    const info = typeof ReaderObj.workspaceInfo === 'function' ? ReaderObj.workspaceInfo() : null;
    const libs = typeof App.getBookshelfLibraries === 'function' ? App.getBookshelfLibraries() : null;
    const root = (info && info.root)
      || (typeof App.getBookshelfRoot === 'function' ? App.getBookshelfRoot() : '')
      || libPath(libs && libs[0])
      || '';
    if (root) {
      try {
        const mode = typeof App.getSpaceMode === 'function' ? App.getSpaceMode() : '';
        const curRoot = typeof App.getBookshelfRoot === 'function' ? (App.getBookshelfRoot() || '') : '';
        const needSwitchLib = !!(curRoot && root && curRoot !== root && typeof App.openBookshelfLibrary === 'function');
        if (needSwitchLib) {
          await App.openBookshelfLibrary(root);
        } else if (mode !== 'bookshelf' && typeof App.enterBookshelfSpace === 'function') {
          await App.enterBookshelfSpace();
        }
      } catch {}
      try {
        const rs = window.ReadingSpace;
        if (rs && typeof rs.openBook === 'function') {
          const res = await rs.openBook(it.savePath);
          if (!res || res.ok !== false) return;
        } else if (typeof ReaderObj.open === 'function') {
          const res = await ReaderObj.open(it.savePath);
          if (!res || res.ok !== false) return;
        }
      } catch {}
    }
    // 没有书库或阅读空间未就绪时退化成普通预览，至少保证用户点得开文件
    try {
      if (window.Viewer && typeof window.Viewer.openFile === 'function') {
        await window.Viewer.openFile(it.savePath, { reveal: false });
      }
    } catch (err) {
      toast((err && err.message) || '无法打开文件', 'err');
    }
  }

  async function openInKiraKira(id) {
    const it = state.items.find(x => x.id === id);
    if (!it || !it.savePath) return;
    const App = window.App;
    try {
      const mode = App && typeof App.getSpaceMode === 'function' ? App.getSpaceMode() : '';
      if (mode !== 'dev' && App && typeof App.switchSpace === 'function') {
        await App.switchSpace('dev');
      }
    } catch {}
    try {
      if (window.Viewer && typeof window.Viewer.openFile === 'function') {
        await window.Viewer.openFile(it.savePath, { reveal: false });
      }
    } catch (err) {
      toast((err && err.message) || '无法打开文件', 'err');
    }
  }

  async function saveSettings(patch) {
    const api = getApi();
    if (!api || typeof api.saveDownloadSettings !== 'function') return;
    try {
      const res = await api.saveDownloadSettings(patch);
      if (res && res.ok === false) {
        toast(res.error || '保存设置失败', 'err');
        return;
      }
      if (res && res.settings) applyState({ settings: res.settings });
    } catch (err) {
      toast((err && err.message) || '保存设置失败', 'err');
    }
  }

  async function pickDir() {
    const api = getApi();
    if (!api || typeof api.pickDownloadDir !== 'function') return;
    try {
      const res = await api.pickDownloadDir();
      if (!res || res.cancelled) return;
      if (res.ok === false) {
        toast(res.error || '更改保存目录失败', 'err');
        return;
      }
      if (res.settings) applyState({ settings: res.settings });
    } catch (err) {
      toast((err && err.message) || '更改保存目录失败', 'err');
    }
  }

  async function openFolder() {
    const api = getApi();
    if (!api || typeof api.openDownloadFolder !== 'function') return;
    try {
      const res = await api.openDownloadFolder();
      if (res && res.ok === false) toast(res.error || '无法打开下载文件夹', 'err');
    } catch (err) {
      toast((err && err.message) || '无法打开下载文件夹', 'err');
    }
  }

  function isOpen() {
    return !!els.panel && els.panel.hidden === false;
  }

  function open() {
    if (!els.panel || isOpen()) return;
    try { state.hooks.onBeforeOpen && state.hooks.onBeforeOpen(); } catch {}
    els.panel.hidden = false;
    if (els.btn) {
      els.btn.setAttribute('aria-expanded', 'true');
      els.btn.classList.add('active');
    }
    // 通知 BrowserPanel.syncOverlay() 摘除原生网页视图，防止 WebContentsView 盖住弹层
    try { state.hooks.onVisibilityChange && state.hooks.onVisibilityChange(); } catch {}
    void refresh();
  }

  function close(restoreFocus) {
    if (!els.panel || els.panel.hidden !== false) return;
    els.panel.hidden = true;
    if (els.btn) {
      els.btn.setAttribute('aria-expanded', 'false');
      els.btn.classList.remove('active');
    }
    try { state.hooks.onVisibilityChange && state.hooks.onVisibilityChange(); } catch {}
    if (restoreFocus === true && els.btn && typeof els.btn.focus === 'function') {
      try { els.btn.focus({ preventScroll: true }); } catch {}
    }
  }

  function toggle() {
    if (isOpen()) close(true);
    else open();
  }

  function toggleSettings() {
    if (!els.settings) return;
    const show = els.settings.hidden !== false;
    els.settings.hidden = !show;
    if (els.toggleSettings) {
      els.toggleSettings.setAttribute('aria-expanded', String(show));
      els.toggleSettings.classList.toggle('active', show);
    }
  }

  function onDocPointerDown(ev) {
    if (!isOpen()) return;
    const t = ev.target;
    if ((els.panel && els.panel.contains(t)) || (els.btn && els.btn.contains(t))) return;
    close(false);
  }

  function onDocKeyDown(ev) {
    if (!isOpen() || ev.key !== 'Escape' || ev.isComposing) return;
    if (window.Modal && Array.isArray(window.Modal.stack) && window.Modal.stack.length) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    close(true);
  }

  function init(hooks) {
    state.hooks = hooks || state.hooks || {};
    refreshEls();
    if (!els.panel || !els.btn) return;
    if (initialized) return;
    initialized = true;

    els.btn.onclick = ev => {
      ev.stopPropagation();
      toggle();
    };
    if (els.filterAll) els.filterAll.onclick = () => setFilter('all');
    if (els.filterActive) els.filterActive.onclick = () => setFilter('active');
    if (els.clearDone) els.clearDone.onclick = () => { void control(null, 'clear-done'); };
    if (els.toggleSettings) els.toggleSettings.onclick = () => toggleSettings();
    if (els.close) els.close.onclick = () => close(true);
    if (els.pickDir) els.pickDir.onclick = () => { void pickDir(); };
    if (els.askCheck) els.askCheck.onchange = () => { void saveSettings({ askEveryTime: !!els.askCheck.checked }); };
    if (els.openFolder) els.openFolder.onclick = () => { void openFolder(); };

    // 订阅要早于任何打开动作建立，否则面板没开时错过的完成事件不会触发脉冲
    const api = getApi();
    if (api && typeof api.onDownloadsState === 'function') {
      try {
        unsub = api.onDownloadsState(payload => { applyState(payload); });
      } catch {}
    }
    void refresh();

    document.addEventListener('pointerdown', onDocPointerDown, true);
    document.addEventListener('keydown', onDocKeyDown, true);
  }

  function _resetForTest() {
    if (unsub) {
      try { unsub(); } catch {}
      unsub = null;
    }
    if (pulseTimer) { clearTimeout(pulseTimer); pulseTimer = null; }
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    document.removeEventListener('keydown', onDocKeyDown, true);
    initialized = false;
    state.items = [];
    state.settings = { dir: '', askEveryTime: false };
    state.filter = 'all';
    state.hooks = {};
    els = {};
  }

  window.BrowserDownloads = {
    init, open, close, toggle, isOpen, applyState, refresh, setFilter,
    __test: { fmtBytes, fmtEta, extOf, _resetForTest },
  };
})();
