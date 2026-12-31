// 书架空间：左侧专属导航（智能视图/书单拖拽/真实目录树/统计脚栏）、系列合集自动折叠、元数据与封面编辑、跨书笔记中心。
// 遵循 docs/UI设计规范.md：极简克制（Calm UI）、明度分层无重框、常规成功静默、移出轻撤销、键盘优先。
window.Bookshelf = (() => {
  const VIEW_KEY = 'myide-bookshelf-view';
  const SERIES_KEY = 'myide-bookshelf-series-collapse';
  const COVER_TONES = ['teal', 'indigo', 'sage', 'terra', 'plum', 'amber'];
  const TONE_LABELS = { teal: '青碧', indigo: '靛蓝', sage: '青苔', terra: '陶红', plum: '梅紫', amber: '琥珀' };
  const icons = {
    book: '<path d="M8 3.5C5.8 2.1 3.5 2 1.5 2.8v10C3.6 12 5.8 12.2 8 13.5c2.2-1.3 4.4-1.5 6.5-.7v-10C12.5 2 10.2 2.1 8 3.5zM8 3.5v10"/>',
    refresh: '<path d="M13 6a5 5 0 1 0 .1 4M13 2v4H9"/>',
    plus: '<path d="M8 3v10M3 8h10"/>',
    back: '<path d="M13 8H3m4-4L3 8l4 4"/>',
    search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5l3 3"/>',
    clear: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
    remove: '<path d="M3 4.5h10M6 4.5V2.7h4v1.8M4.5 4.5l.6 9h5.8l.6-9M6.8 7v4M9.2 7v4"/>',
    folder: '<path d="M2 5V3.5h4l1.5 1.5H14v7.5H2z"/>',
    sliders: '<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/><circle cx="5.5" cy="4.5" r="1.4"/><circle cx="10.5" cy="8" r="1.4"/><circle cx="6.5" cy="11.5" r="1.4"/>',
    grid: '<rect x="2.2" y="2.2" width="4.8" height="4.8" rx="1"/><rect x="9" y="2.2" width="4.8" height="4.8" rx="1"/><rect x="2.2" y="9" width="4.8" height="4.8" rx="1"/><rect x="9" y="9" width="4.8" height="4.8" rx="1"/>',
    list: '<path d="M2.5 4.2h11M2.5 8h11M2.5 11.8h11"/>',
    pin: '<path d="M5.5 2.5h5l-.8 4.2 2 1.8v1H4.3v-1l2-1.8zM8 9.5v4.3"/>',
    more: '<circle cx="3.5" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="12.5" cy="8" r="1"/>',
    check: '<path d="M3 8.2l3.2 3.2L13 4.5"/>',
    import: '<path d="M8 2.5v7.5m-3-3L8 10l3-3M2.8 11.5v1.8h10.4v-1.8"/>',
    restore: '<path d="M3 8a5 5 0 1 0 1.4-3.5L3 6V2.5M3 6h3.5"/>',
    stack: '<rect x="2.5" y="4.5" width="8.5" height="9" rx="1.2"/><path d="M5 2.5h7.5a1 1 0 0 1 1 1V12"/>',
    note: '<path d="M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/>',
    clock: '<circle cx="8" cy="8" r="5.5"/><path d="M8 4.8V8l2.2 1.4"/>',
    shelf: '<path d="M3 3h2.8v10H3zM6.6 3h2.8v10H6.6zM10.4 3.4l2.7-.6 1.2 9.8-2.7.5z"/>',
    chevronDown: '<path d="M4.5 6l3.5 3.5L11.5 6"/>',
    chevronRight: '<path d="M6 4.5L9.5 8 6 11.5"/>',
    exportMd: '<path d="M8 10V2.8M5 5.6L8 2.6l3 3M2.8 11.5v1.8h10.4v-1.8"/>',
    copy: '<rect x="5" y="5" width="8" height="8" rx="1.4"/><path d="M10 5V3H3v7h2"/>',
    dashboard: '<rect x="2.2" y="2.2" width="11.6" height="11.6" rx="1.8"/><path d="M5.2 10.6V8.2M8 10.6V5.4M10.8 10.6V6.8"/>',
    flame: '<path d="M8.5 2.2c.2 2-1.2 3-1.2 4.6 0 .8.6 1.4 1.3 1.4.8 0 1.3-.7 1.4-1.6 1.5 1.1 2.4 2.5 2.4 4.1A4.4 4.4 0 0 1 8 14.8a4.4 4.4 0 0 1-4.4-4.2c0-2.5 1.8-4.5 4.9-8.4z"/>',
    card: '<rect x="2.2" y="3.4" width="11.6" height="9.2" rx="1.5"/><path d="M2.2 6.6h11.6M5 9.6h3.5"/>',
    jump: '<path d="M9.5 3h3.5v3.5M13 3L7.5 8.5M11 9v4H3V5h4"/>',
  };
  const svg = name => '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">' + (icons[name] || '') + '</svg>';

  let host, query = '', filter = 'all', smartView = 'all', activeShelf = '', activeDir = '', activeSeries = '', sort = 'recent';
  let viewMode = 'grid';
  let seriesCollapse = true;
  try {
    const savedView = localStorage.getItem(VIEW_KEY);
    if (savedView === 'list' || savedView === 'grid') viewMode = savedView;
    const savedSeries = localStorage.getItem(SERIES_KEY);
    if (savedSeries === '0') seriesCollapse = false;
  } catch {}
  let adding = false, scanningRoot = null, removed = null, origin = null, search = null;
  let batchMode = false, settingsOpen = false, menuEl = null, feedbackTimer = null;
  let coverObserver = null;
  let draggingBookIds = [];
  let notesState = { root: null, loading: false, error: '', items: [], query: '', bookId: 'all' };
  let dashboardState = {
    root: null,
    loading: false,
    error: '',
    summary: null,
    heatmap: [],
    dueQueue: [],
    dueByBook: [],
    dueCount: 0,
    reviewIndex: 0,
    flipped: false,
    reviewing: false,
    reviewedTodayCount: 0,
    hoverCell: null,
  };
  let dashboardLoadSeq = 0;
  const collapsedDirs = new Set();
  const selectedIds = new Set();
  const opening = new Set();
  const inert = new Map();

  const visible = () => !!host && !host.classList.contains('hidden');
  const inBookshelfSpace = () => window.App?.getSpaceMode?.() === 'bookshelf';
  const text = (tag, value, cls) => {
    const el = document.createElement(tag);
    el.textContent = value;
    if (cls) el.className = cls;
    return el;
  };
  function button(label, action, icon, cls = '') {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'shelf-button ' + cls;
    if (icon) el.innerHTML = svg(icon);
    if (label) el.append(text('span', label));
    el.onclick = e => {
      if (!el.isConnected || el.disabled) return;
      Promise.resolve().then(() => action(e)).catch(error => feedback(error.message, true));
    };
    return el;
  }

  // 纯函数：识别常见卷号/话数后缀并提取公共系列名
  function extractSeriesName(title) {
    let raw = String(title || '').trim();
    if (!raw) return null;
    const patterns = [
      /[\s._\-:：·]*第\s*[0-9０-９一二两三四五六七八九十百千万]+\s*[卷话回册集期篇部](?:\s*[上中下全])?$/,
      /[\s._\-:：·]*(?:vol\.?|volume|ch\.?|chapter|ep\.?|episode|part|book)\s*[0-9]+$/i,
      /[\s._\-:：·]+v[0-9]{1,4}(?:\.[0-9]+)?$/i,
      /[\s._\-:：·]*[（(\[【]\s*(?:第\s*)?[0-9０-９]+\s*(?:[卷话回册集])?\s*[）)\]】]$/,
      /[\s._\-:：·]+#\s*[0-9]{1,4}$/,
      /[\s._\-:：·]+(?:0\d{1,2}|\d{1,2})$/,
    ];
    let matched = false;
    for (let pass = 0; pass < 2; pass++) {
      let changed = false;
      for (const re of patterns) {
        if (re.test(raw)) {
          const next = raw.replace(re, '').replace(/[\s._\-:：·]+$/, '').trim();
          if (next && next.length >= 1) {
            raw = next;
            matched = true;
            changed = true;
            break;
          }
        }
      }
      if (!changed) break;
    }
    return matched && raw ? raw : null;
  }

  function hashTone(book) {
    if (book.customCoverTone && COVER_TONES.includes(book.customCoverTone)) return book.customCoverTone;
    if (book.format === 'EPUB' || book.format === 'MOBI' || book.format === 'AZW3') return 'plum';
    if (book.format === 'CBZ' || book.format === 'CBR' || book.format === 'ZIP') return 'amber';
    if (book.format === 'PDF') return 'terra';
    if (book.format === 'MD') return 'indigo';
    if (book.format === 'DOCX') return 'teal';
    let h = 0;
    const s = String(book.title || book.id || '');
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return COVER_TONES[Math.abs(h) % COVER_TONES.length];
  }

  function coverMonogram(title) {
    const clean = String(title || '').replace(/^[\s《【([「]+/, '').trim();
    if (!clean) return '书';
    const first = [...clean][0];
    return /[A-Za-z0-9]/.test(first) ? clean.slice(0, 2).toUpperCase() : first;
  }

  function formatSize(bytes) {
    if (!bytes || bytes <= 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function folderHint(book) {
    const rel = String(book.relativePath || '');
    const slash = rel.lastIndexOf('/');
    return slash > 0 ? rel.slice(0, slash) : '';
  }

  function progressRatio(book) {
    if (book.completed) return 1;
    if (!book.updated || !book.total) return 0;
    return Math.min(1, Math.max(0, (book.index + 1) / book.total));
  }

  function position(book) {
    if (book.kind === 'pdf') {
      if (book.completed) return '已读完';
      if (book.total) return '第 ' + (book.index + 1) + ' / ' + book.total + ' 页';
      return book.updated ? '第 ' + (book.index + 1) + ' 页' : '尚未阅读';
    }
    if (book.kind === 'docx') {
      if (book.completed) return '已读完';
      if (book.total) return '第 ' + (book.index + 1) + ' / ' + book.total + ' 节';
      return book.updated ? '已开始阅读' : '尚未阅读';
    }
    if (book.completed) return '已读完';
    const unit = book.kind === 'comic' ? '页' : '章';
    return book.total ? '第 ' + (book.index + 1) + ' / ' + book.total + ' ' + unit : '第 ' + (book.index + 1) + ' ' + unit;
  }

  function timeLabel(value) {
    if (!value) return '未读';
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? '未读'
      : new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date);
  }

  function progress(book) {
    const line = document.createElement('progress');
    line.max = book.total || 1;
    line.value = book.completed ? (book.total || 1) : (book.updated && book.total ? Math.min(book.index + 1, book.total) : 0);
    line.setAttribute('aria-label', book.updated || book.completed ? position(book) : '尚未阅读');
    return line;
  }

  // 克制反馈：常规成功静默处理；仅错误、可撤销移出或明确加载态短暂浮现，不常驻底部占空间。
  function clearFeedback() {
    clearTimeout(feedbackTimer);
    feedbackTimer = null;
    const box = host?.querySelector('.shelf-feedback');
    if (box) {
      box.replaceChildren();
      box.classList.remove('is-visible', 'error');
    }
  }

  function feedback(message, error = false, undo = false, { autoHideMs = 0, copyText = '' } = {}) {
    if (!host) return;
    if (error) {
      clearFeedback();
      MI.toast(message, 'err');
      return;
    }
    const box = host.querySelector('.shelf-feedback');
    if (!box) return;
    clearTimeout(feedbackTimer);
    box.replaceChildren();
    if (!message && !undo && !copyText) {
      box.classList.remove('is-visible', 'error');
      return;
    }
    if (message) box.append(text('span', message));
    if (undo) {
      box.append(button('撤销', () => {
        if (!removed) return;
        if (Array.isArray(removed)) Reader.setBatchListed(removed, true);
        else Reader.setListed(removed, true);
        removed = null;
        clearFeedback();
      }, null, 'shelf-sm shelf-primary'));
    }
    if (copyText) {
      box.append(button('复制 Markdown', async () => {
        if (window.myIDE?.clip?.copy) await window.myIDE.clip.copy(copyText);
        else if (window.MI?.copyText) await window.MI.copyText(copyText);
        clearFeedback();
      }, 'copy', 'shelf-sm shelf-primary'));
    }
    const dismiss = button('', clearFeedback, 'clear', 'shelf-icon-btn shelf-feedback-close');
    dismiss.setAttribute('aria-label', '关闭提示');
    box.append(dismiss);
    box.classList.add('is-visible');
    const delay = autoHideMs || (undo || copyText ? 6500 : 0);
    if (delay > 0) feedbackTimer = setTimeout(clearFeedback, delay);
  }

  function closeContextMenu() {
    if (menuEl) { menuEl.remove(); menuEl = null; }
  }

  async function pickLibraryFolder() {
    if (window.App?.openBookshelfFolder && inBookshelfSpace()) {
      settingsOpen = false;
      renderSettingsPopover();
      await App.openBookshelfFolder();
      return;
    }
    const folder = await myIDE.fs?.openFolder?.();
    if (!folder) return;
    settingsOpen = false;
    if (window.App?.openBookshelfLibrary && inBookshelfSpace()) {
      await App.openBookshelfLibrary(folder);
      return;
    }
    Reader.setLibraryRoot(folder);
    await add();
  }

  async function useProjectLibrary() {
    const devRoot = App.root || window.App?.getLastDevRoot?.() || '';
    settingsOpen = false;
    if (inBookshelfSpace() && devRoot && window.App?.openBookshelfLibrary) {
      await App.openBookshelfLibrary(devRoot);
      return;
    }
    Reader.setLibraryRoot('');
    if (App.root) await add();
    else refresh();
  }

  async function importBooks(files = null) {
    const info = Reader.workspaceInfo();
    if (!info.root) {
      const folder = await myIDE.fs?.openFolder?.();
      if (!folder) return;
      if (window.App?.openBookshelfLibrary && inBookshelfSpace()) {
        await App.openBookshelfLibrary(folder);
      } else {
        Reader.setLibraryRoot(folder);
      }
    }
    const list = Array.isArray(files) && files.length ? files : [null];
    let okCount = 0;
    for (const file of list) {
      const res = await Reader.importBook(file);
      if (res?.cancelled) continue;
      if (res?.ok) okCount++;
    }
    if (okCount) {
      await add();
    }
  }

  async function add() {
    const info = Reader.workspaceInfo();
    const targetRoot = info.root;
    if (!targetRoot) {
      await pickLibraryFolder();
      return;
    }
    if (adding && scanningRoot === targetRoot) return;
    scanningRoot = targetRoot;
    adding = true;
    syncAdd();
    try {
      await Reader.retrySave();
      await Reader.ensureWorkspace(targetRoot, true, Reader.getScanOptions());
      if (Reader.workspaceInfo().root !== targetRoot) return;
      if (window.myIDE?.reader?.notesAll) {
        Reader.getAllNotes?.(true).then(res => {
          if (res?.ok && Reader.workspaceInfo().root === targetRoot) {
            notesState.root = targetRoot;
            notesState.items = res.items || [];
            renderSidebar();
          }
        }).catch(() => {});
      }
      refresh();
      const latest = Reader.workspaceInfo();
      if (latest.warnings.length) {
        feedback('部分目录无法读取：' + latest.warnings.join('；'), true);
      } else if (latest.truncated) {
        feedback('书籍较多，已达单次扫描上限，可拆分为多个书库目录', false, false, { autoHideMs: 5000 });
      }
    } catch (error) {
      if (Reader.workspaceInfo().root === targetRoot) feedback(error.message, true);
    } finally {
      if (scanningRoot === targetRoot) {
        adding = false;
        scanningRoot = null;
        syncAdd();
      }
    }
  }

  function syncAdd() {
    if (!host) return;
    const hasRoot = !!Reader.workspaceInfo().root;
    for (const b of host.querySelectorAll('[data-shelf-add]')) {
      b.disabled = adding;
      b.classList.toggle('is-spinning', adding);
      const icon = b.querySelector('svg');
      if (icon) icon.innerHTML = icons[hasRoot ? 'refresh' : 'folder'];
      const label = b.querySelector('span');
      if (label) label.textContent = adding ? '扫描中…' : hasRoot ? '刷新' : '选择书库';
    }
  }

  async function openBook(id, opts = null) {
    const book = Reader.library(true).find(b => b.id === id);
    if (!book) throw Error('书籍已移出书架，请刷新后重试');
    if (opening.has(id)) return { ok: false, error: '书籍正在打开' };
    opening.add(id);
    refresh();
    const root = Reader.workspaceInfo().root;
    try {
      const result = await Reader.open(book.path, opts || undefined);
      const activeTab = window.ReadingSpace?.isActive?.() ? window.ReadingSpace.activeTab() : window.Viewer?.activeTab;
      if (result?.ok === false && Reader.workspaceInfo().root === root && activeTab?.path === book.path && App.getTool() == null) {
        App.showTool('bookshelf');
        feedback('无法打开「' + book.title + '」：' + (result.error || '请检查文件是否仍在原位置') + '，书架记录已保留。', true);
      }
      return result;
    } finally {
      opening.delete(id);
      refresh();
    }
  }

  function removeBook(id) {
    const book = Reader.library(true).find(b => b.id === id);
    if (!book) throw Error('书籍已移出书架');
    if (opening.has(id)) throw Error('请等待这本书打开后再移出');
    removed = id;
    Reader.setListed(id, false);
    selectedIds.delete(id);
    feedback('已移出「' + book.title + '」，原文件与进度保留', false, true);
    return { ok: true, removed: id };
  }

  function restoreBook(id) {
    const book = Reader.library(true).find(b => b.id === id);
    if (!book) throw Error('找不到该书籍记录');
    Reader.setListed(id, true);
    selectedIds.delete(id);
    clearFeedback();
    return { ok: true, restored: id };
  }

  function togglePin(book) {
    Reader.updateBookMeta(book.id, { pinned: !book.pinned });
  }

  function toggleCompleted(book) {
    Reader.updateBookMeta(book.id, { completed: !book.completed });
  }

  async function promptCreateShelf(assignBookIds = null) {
    const name = window.Modal?.prompt
      ? await Modal.prompt('新建书单', '输入书单名称（如：在追、技术精读、漫画）', '')
      : window.prompt('输入书单名称：');
    const clean = String(name || '').trim();
    if (!clean) return;
    Reader.createShelf(clean);
    if (Array.isArray(assignBookIds) && assignBookIds.length) {
      Reader.setBatchShelf(assignBookIds, clean, true);
    } else {
      smartView = 'all';
      activeShelf = clean;
      activeSeries = '';
    }
    refresh();
  }

  async function promptRenameShelf(oldName) {
    const next = window.Modal?.prompt
      ? await Modal.prompt('重命名书单', '输入新的书单名称', oldName)
      : window.prompt('重命名书单：', oldName);
    const clean = String(next || '').trim();
    if (!clean || clean === oldName) return;
    Reader.renameShelf(oldName, clean);
    if (activeShelf === oldName) activeShelf = clean;
    refresh();
  }

  function ensureCoverObserver() {
    if (coverObserver || typeof IntersectionObserver === 'undefined') return coverObserver;
    coverObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target;
        coverObserver.unobserve(el);
        const bookId = el.dataset.coverBook;
        const coverKind = el.dataset.coverKind || '';
        const coverPath = el.dataset.coverPath || '';
        if (!bookId || el.dataset.coverLoaded) continue;
        el.dataset.coverLoaded = '1';
        const loadTask = coverKind === 'pdf'
          ? Reader.getBookCover(bookId).then(url => url || window.ReaderPlus?.getPdfCoverThumb?.(coverPath) || null)
          : Reader.getBookCover(bookId);
        loadTask.then(url => {
          if (!url || !el.isConnected) return;
          applyCoverImage(el, url, el.dataset.coverTitle || '');
        }).catch(() => {});
      }
    }, { root: host?.querySelector('.shelf-body'), rootMargin: '240px' });
    return coverObserver;
  }

  function applyCoverImage(coverEl, url, altText, bustCache = false) {
    if (!url) return;
    const oldImg = coverEl.querySelector('img.shelf-cover-img');
    if (oldImg) {
      if (!bustCache) return;
      oldImg.remove();
      coverEl.classList.remove('has-art');
    }
    const img = document.createElement('img');
    img.className = 'shelf-cover-img';
    img.alt = altText;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.onload = () => coverEl.classList.add('has-art');
    img.onerror = () => img.remove();
    img.src = bustCache ? url + (url.includes('?') ? '&' : '?') + 'v=' + Date.now() : url;
    coverEl.prepend(img);
  }

  function cover(book, size = 'card') {
    const el = document.createElement('div');
    el.className = 'shelf-cover' + (size === 'large' ? ' large' : size === 'mini' ? ' mini' : '');
    el.dataset.format = book.format;
    el.dataset.tone = hashTone(book);
    el.append(text('span', book.format, 'shelf-format'));
    if (book.pinned && size === 'card') {
      const pinBadge = document.createElement('span');
      pinBadge.className = 'shelf-pin-badge';
      pinBadge.title = '已置顶';
      pinBadge.innerHTML = svg('pin');
      el.append(pinBadge);
    }
    const mono = text('span', coverMonogram(book.title), 'shelf-cover-mono');
    mono.setAttribute('aria-hidden', 'true');
    el.append(mono);
    const sub = book.author || folderHint(book);
    if (sub && size === 'card') {
      const dir = text('span', book.author ? book.author : sub.split('/').pop(), 'shelf-cover-dir');
      dir.title = sub;
      el.append(dir);
    }
    const cachedPdfCover = book.kind === 'pdf' ? window.ReaderPlus?.getCachedPdfCover?.(book.path) : null;
    if (book.coverUrl || cachedPdfCover) {
      applyCoverImage(el, book.coverUrl || cachedPdfCover, book.title);
    } else if (book.kind === 'epub' || book.kind === 'comic' || book.kind === 'pdf') {
      el.dataset.coverBook = book.id;
      el.dataset.coverTitle = book.title;
      el.dataset.coverKind = book.kind;
      el.dataset.coverPath = book.path || '';
      const obs = ensureCoverObserver();
      if (obs) obs.observe(el);
    }
    return el;
  }

  function openMetaModal(book) {
    const current = Reader.library(true).find(b => b.id === book.id) || book;
    const box = document.createElement('div');
    box.className = 'shelf-meta-modal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', '编辑元数据与封面');

    const head = document.createElement('div');
    head.className = 'shelf-meta-head';
    head.append(text('strong', '编辑元数据与封面'));
    const closeBtn = button('', () => close(), 'clear', 'shelf-icon-btn');
    closeBtn.setAttribute('aria-label', '关闭');
    head.append(closeBtn);
    box.append(head);

    const body = document.createElement('div');
    body.className = 'shelf-meta-body';

    const coverSec = document.createElement('div');
    coverSec.className = 'shelf-meta-cover-row';
    let previewTone = current.customCoverTone || '';
    let previewUrl = current.coverUrl || null;
    const previewWrap = document.createElement('div');
    previewWrap.className = 'shelf-meta-preview';
    const renderPreview = () => {
      previewWrap.replaceChildren(cover({ ...current, customCoverTone: previewTone, coverUrl: previewUrl }, 'large'));
    };
    renderPreview();

    const coverCtrl = document.createElement('div');
    coverCtrl.className = 'shelf-meta-cover-ctrl';
    const coverBtns = document.createElement('div');
    coverBtns.className = 'shelf-meta-cover-btns';
    const pickCoverBtn = button('选择本地图片封面…', async () => {
      const picked = await window.myIDE?.fs?.pickImage?.();
      if (!picked) return;
      const res = await Reader.setBookCover(current.id, picked);
      previewUrl = res?.coverUrl || null;
      renderPreview();
      const covEl = previewWrap.querySelector('.shelf-cover');
      if (covEl && previewUrl) applyCoverImage(covEl, previewUrl, current.title, true);
    }, 'import', 'shelf-sm shelf-soft-accent');
    const clearCoverBtn = button('恢复默认封面', async () => {
      await Reader.setBookCover(current.id, null);
      previewUrl = null;
      renderPreview();
    }, null, 'shelf-sm shelf-ghost');
    coverBtns.append(pickCoverBtn, clearCoverBtn);

    const toneRow = document.createElement('div');
    toneRow.className = 'shelf-meta-tones';
    toneRow.append(text('span', '默认色调', 'shelf-meta-tone-lbl'));
    for (const tone of COVER_TONES) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'shelf-tone-swatch';
      sw.dataset.tone = tone;
      sw.title = TONE_LABELS[tone] || tone;
      sw.setAttribute('aria-label', '色调：' + (TONE_LABELS[tone] || tone));
      sw.setAttribute('aria-pressed', String(previewTone === tone));
      sw.onclick = () => {
        previewTone = previewTone === tone ? '' : tone;
        for (const b of toneRow.querySelectorAll('.shelf-tone-swatch')) {
          b.setAttribute('aria-pressed', String(b.dataset.tone === previewTone));
        }
        renderPreview();
      };
      toneRow.append(sw);
    }
    coverCtrl.append(coverBtns, toneRow);
    coverSec.append(previewWrap, coverCtrl);
    body.append(coverSec);

    const titleLbl = document.createElement('label');
    titleLbl.className = 'shelf-meta-field';
    titleLbl.append(text('span', '书名'));
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.maxLength = 300;
    titleInput.value = current.title || '';
    titleInput.dataset.metaTitle = '';
    titleLbl.append(titleInput);

    const authorLbl = document.createElement('label');
    authorLbl.className = 'shelf-meta-field';
    authorLbl.append(text('span', '作者'));
    const authorInput = document.createElement('input');
    authorInput.type = 'text';
    authorInput.maxLength = 120;
    authorInput.placeholder = '作者姓名（可选）';
    authorInput.value = current.author || '';
    authorInput.dataset.metaAuthor = '';
    authorLbl.append(authorInput);

    const tagsLbl = document.createElement('label');
    tagsLbl.className = 'shelf-meta-field';
    tagsLbl.append(text('span', '标签'));
    const tagsInput = document.createElement('input');
    tagsInput.type = 'text';
    tagsInput.placeholder = '逗号分隔，最多 12 项（如：科幻, 精读）';
    tagsInput.value = (current.tags || []).join(', ');
    tagsInput.dataset.metaTags = '';
    tagsLbl.append(tagsInput);

    body.append(titleLbl, authorLbl, tagsLbl);
    box.append(body);

    const foot = document.createElement('div');
    foot.className = 'shelf-meta-foot';
    const cancelBtn = button('取消', () => close(), null, 'shelf-ghost m-cancel');
    const saveBtn = button('保存', () => {
      const nextTitle = titleInput.value.trim();
      if (!nextTitle) { feedback('书名不能为空', true); titleInput.focus(); return; }
      const tags = tagsInput.value.split(/[,，;\n]+/).map(s => s.trim().slice(0, 24)).filter(Boolean).slice(0, 12);
      Reader.updateBookMeta(current.id, {
        title: nextTitle,
        author: authorInput.value.trim().slice(0, 120),
        tags,
        customCoverTone: previewTone,
      });
      close();
      refresh();
    }, null, 'shelf-primary');
    saveBtn.dataset.metaSave = '';
    foot.append(cancelBtn, saveBtn);
    box.append(foot);

    function close() {
      if (window.Modal?.hide && window.Modal.stack?.includes(box)) window.Modal.hide();
      else box.remove();
    }

    box.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); saveBtn.click(); }
    });

    if (window.Modal?.show) {
      window.Modal.show(box);
    } else {
      document.body.append(box);
    }
    titleInput.focus();
    titleInput.select();
  }

  function openBookMenu(book, anchorEl, x = null, y = null) {
    closeContextMenu();
    const menu = document.createElement('div');
    menu.className = 'reader-context-menu shelf-ctx-menu';
    menu.setAttribute('role', 'menu');
    const addItem = (label, fn, cls = '') => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'ctx-item ' + cls;
      item.textContent = label;
      item.onclick = () => {
        closeContextMenu();
        Promise.resolve().then(fn).catch(err => feedback(err.message, true));
      };
      menu.append(item);
    };
    const isHidden = book.inShelf === false;
    addItem(book.updated ? '继续阅读' : '开始阅读', () => openBook(book.id));
    if (!isHidden) {
      addItem('✏️ 编辑元数据与封面…', () => openMetaModal(book));
      addItem(book.pinned ? '取消置顶' : '置顶到书架前排', () => togglePin(book));
      addItem(book.completed ? '取消「已读完」标记' : '标记为已读完', () => toggleCompleted(book));
      const shelves = Reader.shelvesList();
      if (shelves.length) {
        const sep = document.createElement('div');
        sep.className = 'shelf-menu-sep';
        menu.append(sep);
        for (const s of shelves) {
          const inS = (book.shelves || []).includes(s);
          addItem((inS ? '✓ 移出书单：' : '+ 加入书单：') + s, () => {
            const next = inS ? book.shelves.filter(item => item !== s) : [...(book.shelves || []), s];
            Reader.updateBookMeta(book.id, { shelves: next });
          });
        }
      }
      addItem('+ 新建书单并加入…', () => promptCreateShelf([book.id]));
    }
    if (window.myIDE?.shell?.showInFolder) {
      const sep = document.createElement('div');
      sep.className = 'shelf-menu-sep';
      menu.append(sep);
      addItem('在文件夹中显示', () => myIDE.shell.showInFolder(book.path));
    }
    addItem(isHidden ? '恢复到书架' : '移出书架（保留原文件）', () => isHidden ? restoreBook(book.id) : removeBook(book.id), isHidden ? '' : 'danger');
    document.body.append(menu);
    const rect = anchorEl?.getBoundingClientRect?.();
    const px = x != null ? x : (rect ? rect.right - menu.offsetWidth : 100);
    const py = y != null ? y : (rect ? rect.bottom + 4 : 100);
    menu.style.left = Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, px)) + 'px';
    menu.style.top = Math.max(8, Math.min(window.innerHeight - menu.offsetHeight - 8, py)) + 'px';
    menuEl = menu;
  }

  function renderSettingsPopover() {
    const pop = host?.querySelector('.shelf-settings-pop');
    const cfgBtn = host?.querySelector('[data-shelf-settings]');
    if (cfgBtn) cfgBtn.setAttribute('aria-expanded', String(settingsOpen));
    if (!pop) return;
    pop.hidden = !settingsOpen;
    if (!settingsOpen) return;
    const info = Reader.workspaceInfo();
    const opts = Reader.getScanOptions();
    pop.replaceChildren();

    const head = document.createElement('div');
    head.className = 'shelf-pop-head';
    head.append(text('strong', '书库与扫描过滤'));
    const closeBtn = button('', () => { settingsOpen = false; renderSettingsPopover(); }, 'clear', 'shelf-icon-btn');
    closeBtn.setAttribute('aria-label', '关闭设置');
    head.append(closeBtn);
    pop.append(head);

    const libSec = document.createElement('div');
    libSec.className = 'shelf-pop-sec';
    libSec.append(text('div', info.root ? (info.followingProject ? '当前书库（跟随项目）' : '当前独立书库') : '尚未指定书库', 'shelf-pop-label'));
    const libPath = text('div', info.root || '未指定目录', 'shelf-pop-path');
    libPath.title = info.root || '';
    const libBtns = document.createElement('div');
    libBtns.className = 'shelf-pop-row';
    libBtns.append(button(inBookshelfSpace() ? '添加 / 切换书库…' : '指定独立书库…', pickLibraryFolder, 'folder', 'shelf-primary shelf-sm'));
    if (!info.followingProject && !inBookshelfSpace()) libBtns.append(button('切回跟随项目', useProjectLibrary, null, 'shelf-sm'));
    libSec.append(libPath, libBtns);
    pop.append(libSec);

    const filtSec = document.createElement('div');
    filtSec.className = 'shelf-pop-sec';
    const makeCheck = (label, checked, onChange) => {
      const row = document.createElement('label');
      row.className = 'shelf-pop-check';
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.checked = !!checked;
      inp.onchange = () => { onChange(inp.checked); void add(); };
      row.append(inp, text('span', label));
      return row;
    };
    filtSec.append(
      makeCheck('自动过滤代码/临时 TXT（如 *.vue.txt、temp.txt）', opts.filterNoiseTxt, v => Reader.setScanOptions({ filterNoiseTxt: v })),
      makeCheck('包含 PDF 文档', opts.includePdf, v => Reader.setScanOptions({ includePdf: v })),
      makeCheck('包含 Markdown 长文档（富排版直读）', opts.includeMd, v => Reader.setScanOptions({ includeMd: v })),
      makeCheck('包含 Word 文档 (.docx)', opts.includeDocx !== false, v => Reader.setScanOptions({ includeDocx: v }))
    );

    const minRow = document.createElement('label');
    minRow.className = 'shelf-pop-field';
    minRow.append(text('span', '忽略过小的 TXT'));
    const minSel = document.createElement('select');
    for (const [val, lbl] of [[0, '不限'], [2048, '2 KB'], [10240, '10 KB'], [51200, '50 KB']]) {
      const o = document.createElement('option');
      o.value = String(val);
      o.textContent = lbl;
      if (Number(opts.minTxtBytes || 0) === val) o.selected = true;
      minSel.append(o);
    }
    minSel.onchange = () => { Reader.setScanOptions({ minTxtBytes: Number(minSel.value) || 0 }); void add(); };
    minRow.append(minSel);
    filtSec.append(minRow);

    const ignRow = document.createElement('label');
    ignRow.className = 'shelf-pop-field';
    ignRow.append(text('span', '忽略子目录'));
    const ignInput = document.createElement('input');
    ignInput.type = 'text';
    ignInput.value = String(opts.ignoreDirs || '');
    ignInput.placeholder = 'temp, tmp, archive';
    ignInput.onchange = () => { Reader.setScanOptions({ ignoreDirs: ignInput.value }); void add(); };
    ignRow.append(ignInput);
    filtSec.append(ignRow);
    pop.append(filtSec);

    if (info.directory) {
      const meta = text('div', '索引位置：' + info.directory, 'shelf-pop-meta');
      meta.title = info.directory;
      pop.append(meta);
    }
  }

  function renderContinue(books) {
    const area = host.querySelector('.shelf-continue');
    area.replaceChildren();
    const recent = books.filter(b => b.updated > 0 && !b.completed).slice(0, 3);
    const list = recent.length ? recent : books.filter(b => b.updated > 0).slice(0, 3);
    area.hidden = !list.length || !!query || filter !== 'all' || smartView !== 'all' || !!activeShelf || !!activeDir || !!activeSeries || batchMode;
    if (area.hidden) return;
    const head = document.createElement('div');
    head.className = 'shelf-section-head';
    head.append(text('span', '最近在读', 'shelf-eyebrow'));
    const rail = document.createElement('div');
    rail.className = 'shelf-continue-rail';
    for (const book of list) {
      const item = document.createElement('div');
      item.className = 'shelf-continue-item';
      item.onclick = e => {
        if (e.target.closest('button')) return;
        if (!opening.has(book.id)) void openBook(book.id).catch(err => feedback(err.message, true));
      };
      const body = document.createElement('div');
      body.className = 'shelf-continue-body';
      const titleEl = text('h2', book.title);
      titleEl.title = book.title;
      const pct = Math.round(progressRatio(book) * 100);
      const subRow = document.createElement('div');
      subRow.className = 'shelf-continue-sub';
      subRow.append(text('p', position(book) + (book.chapterTitle ? ' · ' + book.chapterTitle : ''), 'shelf-position'));
      if (book.completed || (book.total && book.updated)) {
        subRow.append(text('span', pct + '%', 'shelf-pct'));
      }
      body.append(titleEl, subRow, progress(book));
      const foot = document.createElement('div');
      foot.className = 'shelf-continue-foot';
      foot.append(text('span', timeLabel(book.updated), 'shelf-time'));
      const resume = button(opening.has(book.id) ? '打开中…' : '继续阅读', () => openBook(book.id), 'book', 'shelf-soft-accent shelf-sm');
      resume.disabled = opening.has(book.id);
      resume.dataset.shelfResume = book.id;
      foot.append(resume);
      body.append(foot);
      item.append(cover(book, 'large'), body);
      rail.append(item);
    }
    area.append(head, rail);
  }

  // 构建真实目录树（基于书籍 relativePath）
  function buildDirTree(books) {
    const rootNode = { name: '全部目录', path: '', count: books.length, children: new Map() };
    for (const book of books) {
      const dir = folderHint(book);
      if (!dir) continue;
      const parts = dir.split('/').filter(Boolean);
      let cur = rootNode;
      let acc = '';
      for (const part of parts) {
        acc = acc ? acc + '/' + part : part;
        if (!cur.children.has(part)) {
          cur.children.set(part, { name: part, path: acc, count: 0, children: new Map() });
        }
        cur = cur.children.get(part);
        cur.count++;
      }
    }
    return rootNode;
  }

  function renderSidebar() {
    const panel = document.getElementById('panel-bookshelf');
    if (!panel) return;
    const allWithRemoved = Reader.library(true);
    const activeBooks = allWithRemoved.filter(b => b.inShelf !== false && b.present !== false);
    const hiddenCount = allWithRemoved.filter(b => b.inShelf === false && b.present !== false).length;
    const readingCount = activeBooks.filter(b => b.updated > 0 && !b.completed).length;
    const pinnedCount = activeBooks.filter(b => b.pinned).length;
    const annotatedCount = activeBooks.filter(b => (b.noteCount || 0) > 0 || (b.bookmarkCount || 0) > 0).length;
    const completedCount = activeBooks.filter(b => b.completed).length;
    const totalNotes = activeBooks.reduce((n, b) => n + (Number(b.noteCount) || 0), 0);
    const shelves = Reader.shelvesList();

    panel.replaceChildren();

    const head = document.createElement('div');
    head.className = 'panel-title';
    head.append(text('span', '书架导航'));
    panel.append(head);
    window.ReadingSpace?.mountShelfLibCard?.(panel);

    const scroll = document.createElement('div');
    scroll.className = 'bs-side-scroll';

    // 1. 智能视图
    const viewSec = document.createElement('div');
    viewSec.className = 'bs-side-sec';
    viewSec.append(text('div', '智能视图', 'bs-side-sec-title'));
    const smartList = [
      ['all', 'book', '全部书籍', activeBooks.length],
      ['dashboard', 'dashboard', '学习仪表盘', dashboardState.dueCount],
      ['reading', 'clock', '继续阅读', readingCount],
      ['pinned', 'pin', '已置顶', pinnedCount],
      ['annotated', 'note', '有笔记 / 书签', annotatedCount],
      ['completed', 'check', '已读完', completedCount],
      ['notes', 'note', '全部笔记与摘录', totalNotes],
    ];
    if (hiddenCount > 0 || smartView === 'hidden') {
      smartList.push(['hidden', 'restore', '已移出', hiddenCount]);
    }
    for (const [id, ic, label, cnt] of smartList) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'bs-side-item' + (smartView === id && !activeShelf && !activeDir ? ' active' : '');
      row.dataset.bsSmart = id;
      row.innerHTML = svg(ic);
      const countEl = text(
        'span',
        id === 'dashboard' ? (cnt > 0 ? String(cnt) : '') : String(cnt),
        id === 'dashboard'
          ? (cnt > 0 ? 'bs-side-count bs-side-due-badge' : 'bs-side-count bs-side-due-empty')
          : 'bs-side-count'
      );
      if (id === 'dashboard' && cnt > 0) {
        countEl.title = `今日待复习闪卡 ${cnt} 张`;
      }
      row.append(text('span', label, 'bs-side-label'), countEl);
      row.onclick = () => {
        smartView = id;
        activeShelf = '';
        activeDir = '';
        activeSeries = '';
        selectedIds.clear();
        if (id === 'notes') {
          if (!visible()) App.showTool('bookshelf');
          void loadNotesCenter(true);
        } else if (id === 'dashboard') {
          if (!visible()) App.showTool('bookshelf');
          void loadDashboardData(true);
        } else {
          if (!visible() && inBookshelfSpace()) App.showTool('bookshelf');
        }
        refresh();
      };
      viewSec.append(row);
    }
    scroll.append(viewSec);

    // 2. 自定义书单（支持直接拖拽书籍卡片松手归类 + 右键重命名/删除）
    const shelfSec = document.createElement('div');
    shelfSec.className = 'bs-side-sec';
    const shelfHead = document.createElement('div');
    shelfHead.className = 'bs-side-sec-head';
    shelfHead.append(text('span', '自定义书单', 'bs-side-sec-title'));
    const addShelfBtn = button('', () => promptCreateShelf(), 'plus', 'shelf-icon-btn bs-side-add');
    addShelfBtn.dataset.bsAddShelf = '';
    addShelfBtn.title = '新建书单';
    addShelfBtn.setAttribute('aria-label', '新建书单');
    shelfHead.append(addShelfBtn);
    shelfSec.append(shelfHead);

    for (const s of shelves) {
      const cnt = activeBooks.filter(b => (b.shelves || []).includes(s)).length;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'bs-side-item' + (activeShelf === s && smartView !== 'notes' ? ' active' : '');
      row.dataset.shelfDrop = s;
      row.title = '点击筛选书单，拖入书籍归类，右键重命名/删除';
      row.innerHTML = svg('shelf');
      row.append(text('span', s, 'bs-side-label'), text('span', String(cnt), 'bs-side-count'));
      row.onclick = () => {
        if (smartView === 'notes' || smartView === 'hidden') smartView = 'all';
        activeShelf = activeShelf === s ? '' : s;
        activeSeries = '';
        if (!visible() && inBookshelfSpace()) App.showTool('bookshelf');
        refresh();
      };
      row.oncontextmenu = e => {
        e.preventDefault();
        closeContextMenu();
        const menu = document.createElement('div');
        menu.className = 'reader-context-menu shelf-ctx-menu';
        const ren = document.createElement('button');
        ren.type = 'button';
        ren.className = 'ctx-item';
        ren.textContent = '✏️ 重命名书单…';
        ren.onclick = () => { closeContextMenu(); void promptRenameShelf(s); };
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'ctx-item danger';
        del.textContent = `🗑 删除书单「${s}」（不删书籍）`;
        del.onclick = () => {
          closeContextMenu();
          if (activeShelf === s) activeShelf = '';
          Reader.deleteShelf(s);
          refresh();
        };
        menu.append(ren, del);
        document.body.append(menu);
        menu.style.left = Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, e.clientX)) + 'px';
        menu.style.top = Math.max(8, Math.min(window.innerHeight - menu.offsetHeight - 8, e.clientY)) + 'px';
        menuEl = menu;
      };
      row.addEventListener('dragover', e => {
        e.preventDefault();
        row.classList.add('is-drop-target');
      });
      row.addEventListener('dragleave', () => row.classList.remove('is-drop-target'));
      row.addEventListener('drop', e => {
        e.preventDefault();
        row.classList.remove('is-drop-target');
        let ids = draggingBookIds.slice();
        try {
          const raw = e.dataTransfer?.getData('application/x-myide-book');
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length) ids = parsed;
          } else {
            const plain = e.dataTransfer?.getData('text/plain');
            if (plain && !ids.length) ids = [plain];
          }
        } catch {}
        draggingBookIds = [];
        if (!ids.length) return;
        Reader.setBatchShelf(ids, s, true);
        refresh();
      });
      shelfSec.append(row);
    }
    scroll.append(shelfSec);

    // 3. 真实文件夹目录树
    const dirSec = document.createElement('div');
    dirSec.className = 'bs-side-sec';
    dirSec.append(text('div', '目录树', 'bs-side-sec-title'));
    const dirTree = buildDirTree(activeBooks);

    const allDirRow = document.createElement('button');
    allDirRow.type = 'button';
    allDirRow.className = 'bs-side-item' + (!activeDir && smartView === 'all' && !activeShelf ? ' active' : '');
    allDirRow.dataset.bsDir = '';
    allDirRow.innerHTML = svg('folder');
    allDirRow.append(text('span', '全部目录', 'bs-side-label'), text('span', String(dirTree.count), 'bs-side-count'));
    allDirRow.onclick = () => {
      if (smartView === 'notes' || smartView === 'hidden') smartView = 'all';
      activeDir = '';
      activeSeries = '';
      if (!visible() && inBookshelfSpace()) App.showTool('bookshelf');
      refresh();
    };
    dirSec.append(allDirRow);

    const renderDirNodes = (nodeMap, depth) => {
      const sorted = [...nodeMap.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
      for (const node of sorted) {
        const hasChildren = node.children.size > 0;
        const isCollapsed = collapsedDirs.has(node.path);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'bs-side-item bs-dir-item' + (activeDir === node.path && smartView !== 'notes' ? ' active' : '');
        row.dataset.bsDir = node.path;
        row.style.setProperty('--bs-depth', String(depth));
        if (hasChildren) {
          const arrow = document.createElement('span');
          arrow.className = 'bs-dir-arrow';
          arrow.innerHTML = svg(isCollapsed ? 'chevronRight' : 'chevronDown');
          arrow.onclick = e => {
            e.stopPropagation();
            if (collapsedDirs.has(node.path)) collapsedDirs.delete(node.path);
            else collapsedDirs.add(node.path);
            renderSidebar();
          };
          row.append(arrow);
        } else {
          const pad = document.createElement('span');
          pad.className = 'bs-dir-pad';
          row.append(pad);
        }
        const fIc = document.createElement('span');
        fIc.className = 'bs-dir-ic';
        fIc.innerHTML = svg('folder');
        row.append(fIc, text('span', node.name, 'bs-side-label'), text('span', String(node.count), 'bs-side-count'));
        row.onclick = () => {
          if (smartView === 'notes' || smartView === 'hidden') smartView = 'all';
          activeDir = activeDir === node.path ? '' : node.path;
          activeSeries = '';
          if (!visible() && inBookshelfSpace()) App.showTool('bookshelf');
          refresh();
        };
        dirSec.append(row);
        if (hasChildren && !isCollapsed) renderDirNodes(node.children, depth + 1);
      }
    };
    renderDirNodes(dirTree.children, 1);
    scroll.append(dirSec);
    panel.append(scroll);

    // 4. 底部紧凑统计脚栏
    const foot = document.createElement('div');
    foot.className = 'bs-side-foot';
    for (const [label, val] of [
      ['藏书', activeBooks.length],
      ['在读', readingCount],
      ['已读完', completedCount],
      ['笔记', totalNotes],
    ]) {
      const stat = document.createElement('div');
      stat.className = 'bs-side-stat';
      stat.append(text('strong', String(val)), text('span', label));
      foot.append(stat);
    }
    panel.append(foot);
  }

  function renderBatchBar(shownBooks) {
    const bar = host.querySelector('.shelf-batch-bar');
    if (!bar) return;
    bar.hidden = !batchMode || smartView === 'notes';
    if (bar.hidden) return;
    bar.replaceChildren();
    const isHiddenView = smartView === 'hidden';
    bar.append(text('span', `已选 ${selectedIds.size} 本`, 'shelf-batch-count'));
    bar.append(button(selectedIds.size === shownBooks.length && shownBooks.length ? '取消全选' : '全选当前', () => {
      if (selectedIds.size === shownBooks.length && shownBooks.length) selectedIds.clear();
      else for (const b of shownBooks) selectedIds.add(b.id);
      refresh();
    }, null, 'shelf-sm shelf-ghost'));
    if (!isHiddenView) {
      bar.append(button('加入书单…', () => {
        if (!selectedIds.size) { feedback('请先勾选书籍', true); return; }
        const shelves = Reader.shelvesList();
        if (!shelves.length) return promptCreateShelf([...selectedIds]);
        const target = host.querySelector('.shelf-batch-bar');
        closeContextMenu();
        const menu = document.createElement('div');
        menu.className = 'reader-context-menu shelf-ctx-menu';
        for (const s of shelves) {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'ctx-item';
          item.textContent = '加入书单：' + s;
          item.onclick = () => {
            closeContextMenu();
            Reader.setBatchShelf([...selectedIds], s, true);
            refresh();
          };
          menu.append(item);
        }
        const createItem = document.createElement('button');
        createItem.type = 'button';
        createItem.className = 'ctx-item';
        createItem.textContent = '+ 新建书单并加入…';
        createItem.onclick = () => { closeContextMenu(); void promptCreateShelf([...selectedIds]); };
        menu.append(createItem);
        document.body.append(menu);
        const r = target.getBoundingClientRect();
        menu.style.left = Math.max(8, r.left + 120) + 'px';
        menu.style.top = Math.min(window.innerHeight - menu.offsetHeight - 8, r.bottom + 4) + 'px';
        menuEl = menu;
      }, null, 'shelf-sm shelf-ghost'));
    }
    const actBtn = button(isHiddenView ? '批量恢复' : '批量移出', () => {
      if (!selectedIds.size) { feedback('请先勾选书籍', true); return; }
      const ids = [...selectedIds];
      const n = Reader.setBatchListed(ids, isHiddenView);
      selectedIds.clear();
      if (!isHiddenView) {
        removed = ids;
        feedback(`已移出 ${n} 本书，原文件与进度保留`, false, true);
      } else {
        clearFeedback();
      }
      refresh();
    }, isHiddenView ? 'restore' : 'remove', 'shelf-sm ' + (isHiddenView ? 'shelf-primary' : 'shelf-danger'));
    bar.append(actBtn);
    bar.append(button('完成', () => { batchMode = false; selectedIds.clear(); refresh(); }, null, 'shelf-sm shelf-ghost shelf-batch-done'));
  }

  function bookBadges(book) {
    const wrap = document.createElement('div');
    wrap.className = 'shelf-badges';
    if (book.completed) wrap.append(text('span', '已读完', 'shelf-badge shelf-badge-done'));
    if (book.noteCount > 0) wrap.append(text('span', `笔记 ${book.noteCount}`, 'shelf-badge shelf-badge-note'));
    else if (book.bookmarkCount > 0) wrap.append(text('span', `书签 ${book.bookmarkCount}`, 'shelf-badge'));
    for (const s of (book.shelves || []).slice(0, 2)) {
      wrap.append(text('span', s, 'shelf-badge shelf-badge-tag'));
    }
    for (const t of (book.tags || []).slice(0, 2)) {
      wrap.append(text('span', '#' + t, 'shelf-badge shelf-badge-tag'));
    }
    return wrap;
  }

  function matchesType(book) {
    if (filter === 'all') return true;
    if (filter === 'comic') return book.kind === 'comic';
    if (filter === 'pdf') return book.kind === 'pdf';
    if (filter === 'doc') return book.kind === 'markdown' || book.kind === 'docx';
    return book.kind === 'text' || book.kind === 'epub' || book.kind === 'mobi' || book.kind === 'azw3';
  }

  function matchesSmartView(book) {
    if (smartView === 'hidden') return book.inShelf === false && book.present !== false;
    if (book.inShelf === false || book.present === false) return false;
    if (smartView === 'reading') return book.updated > 0 && !book.completed;
    if (smartView === 'pinned') return book.pinned === true;
    if (smartView === 'annotated') return (book.noteCount || 0) > 0 || (book.bookmarkCount || 0) > 0;
    if (smartView === 'completed') return book.completed === true;
    return true;
  }

  function matchesDir(book) {
    if (!activeDir) return true;
    const dir = folderHint(book);
    return dir === activeDir || dir.startsWith(activeDir + '/');
  }

  function buildNotesMarkdown(items) {
    const list = Array.isArray(items) ? items : [];
    const lines = ['# 书库笔记', ''];
    const byBook = new Map();
    for (const item of list) {
      const key = item.bookTitle || item.bookId || '未知书籍';
      if (!byBook.has(key)) byBook.set(key, []);
      byBook.get(key).push(item);
    }
    for (const [bookTitle, notes] of byBook) {
      lines.push('## ' + bookTitle, '');
      for (const n of notes) {
        const locLabel = n.source?.chapterTitle || (n.source?.index != null ? '第 ' + (n.source.index + 1) + ' 章/页' : '');
        const titleLine = [n.title, locLabel].filter(Boolean).join(' · ');
        if (titleLine) lines.push('### ' + titleLine, '');
        if (n.quote) {
          for (const ql of String(n.quote).split(/\r?\n/)) lines.push('> ' + ql);
          lines.push('');
        }
        if (n.body) lines.push(String(n.body).trim(), '');
      }
    }
    return lines.join('\n').trim() + '\n';
  }

  async function loadNotesCenter(force = false) {
    const info = Reader.workspaceInfo();
    if (!info.root) {
      notesState = { ...notesState, root: null, loading: false, error: '', items: [] };
      renderNotesCenter();
      return;
    }
    if (!force && notesState.root === info.root && notesState.items.length) {
      renderNotesCenter();
      return;
    }
    notesState.loading = true;
    notesState.error = '';
    notesState.root = info.root;
    renderNotesCenter();
    try {
      const res = await Reader.getAllNotes(force);
      if (Reader.workspaceInfo().root !== info.root) return;
      if (!res?.ok) {
        notesState.error = res?.error || '笔记加载失败';
        notesState.items = [];
      } else {
        notesState.items = res.items || [];
      }
    } catch (e) {
      notesState.error = e.message || '笔记加载失败';
      notesState.items = [];
    } finally {
      notesState.loading = false;
      renderNotesCenter();
      renderSidebar();
    }
  }

  async function exportNotesMarkdown(filteredItems) {
    const md = buildNotesMarkdown(filteredItems);
    try {
      const savePath = await window.myIDE?.fs?.pickSave?.('导出书库笔记为 Markdown', '书库笔记.md', [{ name: 'Markdown', extensions: ['md'] }]);
      if (savePath && window.myIDE?.fs?.writeFile) {
        const ver = await window.myIDE.fs.fileVersion?.(savePath);
        if (ver?.error) throw Error(ver.error);
        const cond = ver && !ver.absent && ver.version ? { expectedVersion: ver.version } : { expectedAbsent: true };
        const res = await window.myIDE.fs.writeFile(savePath, md, 'utf8', cond);
        if (res?.error || res?.ok === false) throw Error(res.error || '写入文件失败');
        return;
      }
      if (!window.myIDE?.fs?.pickSave) {
        if (window.myIDE?.clip?.copy) await window.myIDE.clip.copy(md);
        else if (window.MI?.copyText) await window.MI.copyText(md);
        feedback('当前不可选路径保存，已复制 Markdown 到剪贴板', false, false, { autoHideMs: 4000 });
        return;
      }
      feedback('已取消保存，可直接复制 Markdown', false, false, { copyText: md });
    } catch (err) {
      feedback('导出失败：' + (err?.message || err), true);
    }
  }

  function formatDurationLabel(minutes) {
    const mins = Math.max(0, Number(minutes) || 0);
    if (mins === 0) return '0 分钟';
    if (mins < 60) return `${Math.round(mins * 10) / 10} 分钟`;
    const hrs = Math.round((mins / 60) * 10) / 10;
    return `${hrs} 小时`;
  }

  function findBookInLibrary(bookId) {
    if (!bookId) return null;
    const all = Reader.library(true) || [];
    const exact = all.find(b => b && b.id === bookId);
    if (exact) return exact;
    const norm = String(bookId).replace(/\\/g, '/').toLowerCase();
    return all.find(b => b && String(b.path || '').replace(/\\/g, '/').toLowerCase() === norm) || null;
  }

  async function loadDashboardData(force = false) {
    const info = Reader.workspaceInfo();
    const root = info.root || '';
    if (!root) {
      dashboardState = {
        ...dashboardState,
        root: null,
        loading: false,
        error: '',
        summary: null,
        heatmap: [],
        dueQueue: [],
        dueByBook: [],
        dueCount: 0,
        reviewIndex: 0,
        flipped: false,
      };
      renderSidebar();
      if (smartView === 'dashboard') renderDashboard();
      return;
    }
    if (!force && dashboardState.root === root && !dashboardState.loading && dashboardState.summary) {
      if (smartView === 'dashboard') renderDashboard();
      return;
    }
    const seq = ++dashboardLoadSeq;
    dashboardState.root = root;
    dashboardState.loading = true;
    dashboardState.error = '';
    if (smartView === 'dashboard') renderDashboard();

    try {
      await window.ReaderPlus?.migrateLegacyReadingStats?.(root);
      await window.ReaderPlus?.flushReadingStats?.();
    } catch {}

    try {
      const api = window.myIDE?.reader;
      const [statsRes, dueRes] = await Promise.all([
        api?.statsGet ? api.statsGet({ workspaceRoot: root, days: 180, topLimit: 5 }) : Promise.resolve({ ok: false }),
        api?.flashcardsCrossDue ? api.flashcardsCrossDue({ workspaceRoot: root, untilEndOfDay: true }) : Promise.resolve({ ok: false }),
      ]);
      if (seq !== dashboardLoadSeq) return;
      dashboardState.loading = false;
      if (statsRes?.ok) {
        dashboardState.summary = statsRes.summary || null;
        dashboardState.heatmap = Array.isArray(statsRes.heatmap) ? statsRes.heatmap : [];
      } else if (statsRes?.error) {
        dashboardState.error = statsRes.error;
      }
      if (dueRes?.ok) {
        dashboardState.dueQueue = Array.isArray(dueRes.queue) ? dueRes.queue : [];
        dashboardState.dueByBook = Array.isArray(dueRes.byBook) ? dueRes.byBook : [];
        dashboardState.dueCount = Number(dueRes.totalDue) || dashboardState.dueQueue.length;
      } else {
        dashboardState.dueQueue = [];
        dashboardState.dueByBook = [];
        dashboardState.dueCount = 0;
      }
      if (dashboardState.reviewIndex >= dashboardState.dueQueue.length) {
        dashboardState.reviewIndex = 0;
      }
      dashboardState.flipped = false;
    } catch (err) {
      if (seq !== dashboardLoadSeq) return;
      dashboardState.loading = false;
      dashboardState.error = err?.message || String(err);
    }
    renderSidebar();
    if (smartView === 'dashboard') renderDashboard();
  }

  async function loadDashboardDueBadgeOnly() {
    const info = Reader.workspaceInfo();
    const root = info.root || '';
    if (!root) {
      if (dashboardState.dueCount !== 0) {
        dashboardState.dueCount = 0;
        renderSidebar();
      }
      return;
    }
    try {
      await window.ReaderPlus?.migrateLegacyReadingStats?.(root);
      const api = window.myIDE?.reader;
      if (!api?.flashcardsCrossDue) return;
      const dueRes = await api.flashcardsCrossDue({ workspaceRoot: root, untilEndOfDay: true });
      if (!dueRes?.ok) return;
      const nextCount = Number(dueRes.totalDue) || (Array.isArray(dueRes.queue) ? dueRes.queue.length : 0);
      dashboardState.dueQueue = Array.isArray(dueRes.queue) ? dueRes.queue : [];
      dashboardState.dueByBook = Array.isArray(dueRes.byBook) ? dueRes.byBook : [];
      dashboardState.dueCount = nextCount;
      renderSidebar();
    } catch {}
  }

  async function reviewDashboardFlashcard(card, rating) {
    if (!card || dashboardState.reviewing) return;
    const root = Reader.workspaceInfo().root;
    if (!root || !window.myIDE?.reader?.flashcardsReview) return;
    dashboardState.reviewing = true;
    try {
      const res = await window.myIDE.reader.flashcardsReview({
        workspaceRoot: root,
        bookId: card.bookId,
        cardId: card.id,
        rating,
      });
      if (!res?.ok) throw Error(res?.error || '闪卡评分保存失败');
      dashboardState.reviewedTodayCount += 1;
      const idx = dashboardState.dueQueue.findIndex(c => c.id === card.id && c.bookId === card.bookId);
      if (idx >= 0) {
        dashboardState.dueQueue.splice(idx, 1);
      }
      // 评分 1（重来）按 10 分钟重练放回队尾；2/3/4 移出今日到期队列
      if (rating === 1 && res.card) {
        dashboardState.dueQueue.push({
          ...card,
          ...res.card,
          bookId: card.bookId,
          bookTitle: card.bookTitle,
        });
      }
      dashboardState.dueCount = dashboardState.dueQueue.length;
      if (dashboardState.reviewIndex >= dashboardState.dueQueue.length) {
        dashboardState.reviewIndex = 0;
      }
      dashboardState.flipped = false;
      renderSidebar();
      renderDashboard();
    } catch (err) {
      feedback('闪卡评分失败：' + (err?.message || err), true);
    } finally {
      dashboardState.reviewing = false;
    }
  }

  function renderHeatmapSection(container) {
    const card = document.createElement('section');
    card.className = 'sd-card sd-heatmap-card';

    const head = document.createElement('div');
    head.className = 'sd-card-head';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'sd-card-title-wrap';
    titleWrap.append(
      text('h2', '180 天阅读热力图', 'sd-card-title'),
      text('span', '悬停查看每日阅读时长与翻页数', 'sd-heatmap-tip')
    );
    const tipEl = titleWrap.querySelector('.sd-heatmap-tip');

    const legend = document.createElement('div');
    legend.className = 'sd-heatmap-legend';
    legend.append(text('span', '少', 'sd-legend-label'));
    for (let lv = 0; lv <= 4; lv++) {
      const sw = document.createElement('span');
      sw.className = 'sd-heat-cell sd-legend-swatch';
      sw.dataset.level = String(lv);
      legend.append(sw);
    }
    legend.append(text('span', '多', 'sd-legend-label'));
    head.append(titleWrap, legend);
    card.append(head);

    const series = Array.isArray(dashboardState.heatmap) ? dashboardState.heatmap : [];
    if (!series.length) {
      card.append(text('div', '暂无热力图数据，开始阅读后将自动记录每日阅读时长。', 'sd-empty-inline'));
      container.append(card);
      return;
    }

    // 按周一(0)~周日(6)排布成周列，与中文日历习惯一致
    const firstDow = (Number(series[0].dayOfWeek) + 6) % 7;
    const cells = [];
    for (let i = 0; i < firstDow; i++) cells.push(null);
    for (const item of series) cells.push(item);
    while (cells.length % 7 !== 0) cells.push(null);
    const weekCols = cells.length / 7;

    const scrollWrap = document.createElement('div');
    scrollWrap.className = 'sd-heatmap-scroll';

    const matrix = document.createElement('div');
    matrix.className = 'sd-heatmap-matrix';

    // 月份标签行
    const monthRow = document.createElement('div');
    monthRow.className = 'sd-heatmap-months';
    monthRow.style.gridTemplateColumns = `repeat(${weekCols}, var(--sd-cell-size, 13px))`;
    let lastYm = '';
    let lastYear = '';
    for (let w = 0; w < weekCols; w++) {
      let label = '';
      for (let d = 0; d < 7; d++) {
        const c = cells[w * 7 + d];
        if (!c) continue;
        const dateStr = String(c.date || '');
        const y = dateStr.slice(0, 4);
        const m = dateStr.slice(5, 7);
        const ym = `${y}-${m}`;
        if (ym !== lastYm) {
          if (w === 0 || Number(dateStr.slice(8, 10)) <= 7) {
            const crossYear = Boolean(lastYear && y !== lastYear);
            label = crossYear ? `${y}/${Number(m)}月` : `${Number(m)}月`;
            lastYm = ym;
            lastYear = y;
            break;
          }
          lastYm = ym;
          lastYear = y;
        }
      }
      const mEl = text('span', label, 'sd-month-label');
      monthRow.append(mEl);
    }

    const bodyRow = document.createElement('div');
    bodyRow.className = 'sd-heatmap-body';

    const weekdayCol = document.createElement('div');
    weekdayCol.className = 'sd-heatmap-weekdays';
    for (const wd of ['一', '', '三', '', '五', '', '日']) {
      weekdayCol.append(text('span', wd, 'sd-weekday-label'));
    }

    const grid = document.createElement('div');
    grid.className = 'sd-heatmap-grid';
    grid.dataset.sdHeatmapGrid = '';
    grid.style.gridTemplateColumns = `repeat(${weekCols}, var(--sd-cell-size, 13px))`;

    for (const item of cells) {
      const cell = document.createElement('button');
      cell.type = 'button';
      if (!item) {
        cell.className = 'sd-heat-cell is-pad';
        cell.tabIndex = -1;
        cell.disabled = true;
      } else {
        cell.className = 'sd-heat-cell';
        cell.dataset.level = String(item.level ?? 0);
        cell.dataset.date = item.date;
        cell.dataset.minutes = String(item.minutes ?? 0);
        const desc = item.seconds > 0
          ? `${item.date} · 阅读 ${item.minutes} 分钟${item.pagesRead > 0 ? ` · ${item.pagesRead} 页` : ''}`
          : `${item.date} · 无阅读记录`;
        cell.title = desc;
        cell.setAttribute('aria-label', desc);
        const showTip = () => {
          dashboardState.hoverCell = item;
          if (tipEl) tipEl.textContent = desc;
        };
        cell.addEventListener('mouseenter', showTip);
        cell.addEventListener('focus', showTip);
      }
      grid.append(cell);
    }

    bodyRow.append(weekdayCol, grid);
    matrix.append(monthRow, bodyRow);
    scrollWrap.append(matrix);
    card.append(scrollWrap);
    container.append(card);
  }

  function renderTopBooksSection(container) {
    const card = document.createElement('section');
    card.className = 'sd-card sd-top-card';

    const head = document.createElement('div');
    head.className = 'sd-card-head';
    head.append(
      text('h2', '最常读书籍 Top 5', 'sd-card-title'),
      text('span', '点击一键进入阅读', 'sd-card-sub')
    );
    card.append(head);

    const topBooks = dashboardState.summary?.topBooks || [];
    if (!topBooks.length) {
      card.append(text('div', '还没有阅读时长记录，打开任意书籍精读即可自动累计。', 'sd-empty-inline'));
      container.append(card);
      return;
    }

    const totalSecAll = Number(dashboardState.summary?.totalSeconds) || 0;
    const list = document.createElement('div');
    list.className = 'sd-top-list';
    topBooks.forEach((b, idx) => {
      const matched = findBookInLibrary(b.bookId);
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'sd-top-row';
      row.dataset.sdTopBook = b.bookId;
      row.title = matched ? `点击继续阅读《${matched.title}》` : b.bookTitle;

      const bookSec = Number(b.totalSeconds) || 0;
      const rawShare = Math.max(0, Math.min(1,
        (totalSecAll > 0 && bookSec > 0) ? (bookSec / totalSecAll) : (Number(b.share) || 0)
      ));
      const pct = Math.round(rawShare * 100);
      const hasShare = rawShare > 0;
      const shareText = hasShare && pct === 0 ? '<1%' : `${pct}%`;

      const rank = text('span', String(idx + 1), 'sd-top-rank' + (idx < 3 ? ' is-top' : ''));
      const infoWrap = document.createElement('div');
      infoWrap.className = 'sd-top-info';
      const titleLine = document.createElement('div');
      titleLine.className = 'sd-top-line';
      titleLine.append(
        text('span', matched?.title || b.bookTitle || b.bookId, 'sd-top-title'),
        text('span', `${formatDurationLabel(b.totalMinutes)} · ${shareText}`, 'sd-top-mins')
      );
      const barTrack = document.createElement('div');
      barTrack.className = 'sd-top-bar';
      const barFill = document.createElement('div');
      barFill.className = 'sd-top-bar-fill' + (hasShare ? ' has-share' : '');
      barFill.style.width = `${pct}%`;
      barTrack.append(barFill);
      infoWrap.append(titleLine, barTrack);

      row.append(rank, infoWrap);
      row.onclick = () => {
        if (matched) {
          void openBook(matched.id);
        } else {
          feedback('当前书库中未找到该书籍文件', true);
        }
      };
      list.append(row);
    });
    card.append(list);
    container.append(card);
  }

  function renderCrossReviewSection(container) {
    const card = document.createElement('section');
    card.className = 'sd-card sd-review-card';
    card.dataset.sdReviewCard = '';

    const queue = dashboardState.dueQueue || [];
    const head = document.createElement('div');
    head.className = 'sd-card-head';
    const titleGroup = document.createElement('div');
    titleGroup.className = 'sd-card-title-wrap';
    titleGroup.append(
      text('h2', '今日待复习闪卡', 'sd-card-title'),
      text('span', queue.length ? `剩余 ${queue.length} 张` : '今日已完成', 'sd-review-badge' + (queue.length ? ' is-due' : ' is-done'))
    );
    head.append(titleGroup);
    if (dashboardState.reviewedTodayCount > 0) {
      head.append(text('span', `本次已评 ${dashboardState.reviewedTodayCount} 张`, 'sd-card-sub'));
    }
    card.append(head);

    if (!queue.length) {
      const done = document.createElement('div');
      done.className = 'sd-review-empty';
      done.append(
        text('div', '今日全书库待复习闪卡已全部完成', 'sd-review-empty-title'),
        text('p', '阅读时划词或打开伴读抽屉即可随时创建费曼闪卡，到期后会自动汇总到这里。', 'sd-review-empty-desc')
      );
      card.append(done);
      container.append(card);
      return;
    }

    const idx = Math.max(0, Math.min(dashboardState.reviewIndex, queue.length - 1));
    dashboardState.reviewIndex = idx;
    const item = queue[idx];
    const matchedBook = findBookInLibrary(item.bookId);

    const metaBar = document.createElement('div');
    metaBar.className = 'sd-fc-meta';
    const bookChip = document.createElement('button');
    bookChip.type = 'button';
    bookChip.className = 'sd-fc-book-chip';
    bookChip.dataset.sdFcJump = '';
    bookChip.innerHTML = svg('jump');
    bookChip.append(text('span', matchedBook?.title || item.bookTitle || item.bookId));
    bookChip.title = item.anchorUri ? '跳转回原书对应段落' : '打开对应书籍';
    bookChip.onclick = () => {
      if (item.anchorUri && window.Reader?.navigateBookAnchor) {
        void window.Reader.navigateBookAnchor(item.anchorUri);
      } else if (matchedBook) {
        void openBook(matchedBook.id);
      } else {
        feedback('未能定位对应书籍文件', true);
      }
    };

    const typeLabels = { basic: '基础卡', feynman: '费曼卡', cloze: '填空卡' };
    const rightMeta = document.createElement('div');
    rightMeta.className = 'sd-fc-meta-right';
    rightMeta.append(
      text('span', typeLabels[item.cardType] || '闪卡', 'sd-fc-type'),
      text('span', `${idx + 1} / ${queue.length}`, 'sd-fc-counter')
    );
    metaBar.append(bookChip, rightMeta);
    card.append(metaBar);

    const stage = document.createElement('div');
    stage.className = 'sd-fc-stage' + (dashboardState.flipped ? ' is-flipped' : '');
    stage.dataset.sdFcStage = '';
    const front = document.createElement('div');
    front.className = 'sd-fc-front';
    front.append(text('div', '问题', 'sd-fc-label'), text('div', item.front || '', 'sd-fc-text'));
    if (Array.isArray(item.tags) && item.tags.length) {
      const tagsEl = document.createElement('div');
      tagsEl.className = 'sd-fc-tags';
      for (const t of item.tags.slice(0, 5)) tagsEl.append(text('span', '#' + t, 'sd-fc-tag'));
      front.append(tagsEl);
    }
    stage.append(front);

    if (dashboardState.flipped) {
      const back = document.createElement('div');
      back.className = 'sd-fc-back';
      back.append(text('div', '答案', 'sd-fc-label'), text('div', item.back || '', 'sd-fc-text'));
      if (item.sourceQuote) {
        const quote = document.createElement('blockquote');
        quote.className = 'sd-fc-quote';
        quote.textContent = item.sourceQuote;
        back.append(quote);
      }
      stage.append(back);
    } else {
      stage.onclick = () => {
        dashboardState.flipped = true;
        renderDashboard();
      };
    }
    card.append(stage);

    const actions = document.createElement('div');
    actions.className = 'sd-fc-actions';
    if (!dashboardState.flipped) {
      const flipBtn = document.createElement('button');
      flipBtn.type = 'button';
      flipBtn.className = 'sd-fc-flip-btn';
      flipBtn.dataset.sdFcFlip = '';
      flipBtn.textContent = '显示答案';
      flipBtn.onclick = () => {
        dashboardState.flipped = true;
        renderDashboard();
      };
      actions.append(flipBtn);
    } else {
      const ratings = [
        { rating: 1, label: '1 重来', cls: 'is-again', hint: '10 分钟后' },
        { rating: 2, label: '2 困难', cls: 'is-hard', hint: '缩短间隔' },
        { rating: 3, label: '3 良好', cls: 'is-good', hint: '标准记忆' },
        { rating: 4, label: '4 简单', cls: 'is-easy', hint: '延长间隔' },
      ];
      for (const r of ratings) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `sd-fc-rate-btn ${r.cls}`;
        btn.dataset.sdFcRate = String(r.rating);
        btn.disabled = dashboardState.reviewing;
        btn.append(text('span', r.label, 'sd-fc-rate-main'), text('span', r.hint, 'sd-fc-rate-hint'));
        btn.onclick = () => void reviewDashboardFlashcard(item, r.rating);
        actions.append(btn);
      }
    }
    card.append(actions);
    container.append(card);
  }

  function renderDashboard() {
    const box = host?.querySelector('.shelf-dashboard');
    if (!box) return;
    const isDash = smartView === 'dashboard';
    box.hidden = !isDash;
    if (!isDash) return;
    box.replaceChildren();

    const info = Reader.workspaceInfo();
    if (!info.root) {
      const empty = document.createElement('div');
      empty.className = 'shelf-empty';
      empty.append(
        text('h2', '请先选择书库目录'),
        text('p', '学习仪表盘会汇总当前书库的阅读时长、连续阅读天数、180 天热力图与跨书待复习闪卡。')
      );
      box.append(empty);
      return;
    }

    if (dashboardState.loading && !dashboardState.summary) {
      box.append(text('div', '正在汇总阅读统计与待复习闪卡…', 'sd-loading'));
      return;
    }

    if (dashboardState.error) {
      const errBar = document.createElement('div');
      errBar.className = 'sd-error-banner';
      errBar.append(text('span', '加载学习仪表盘失败：' + dashboardState.error));
      errBar.append(button('重试', () => void loadDashboardData(true), 'refresh', 'shelf-sm shelf-ghost'));
      box.append(errBar);
    }

    const s = dashboardState.summary || {
      todayMinutes: 0, todayPagesRead: 0, weekMinutes: 0,
      streak: 0, longestStreak: 0, totalHours: 0, topBooks: [],
    };
    const dueCount = dashboardState.dueCount || 0;
    const dueBooksCount = (dashboardState.dueByBook || []).filter(b => (b.dueCount || 0) > 0).length;

    // 1. 顶部 4 张 KPI 卡片
    const kpiGrid = document.createElement('div');
    kpiGrid.className = 'sd-kpi-grid';
    const kpis = [
      {
        key: 'today',
        icon: 'clock',
        label: '今日阅读',
        value: formatDurationLabel(s.todayMinutes),
        sub: s.todayPagesRead > 0 ? `今日已翻 ${s.todayPagesRead} 页` : '保持专注精读',
        tone: 'accent',
      },
      {
        key: 'week',
        icon: 'dashboard',
        label: '本周阅读',
        value: formatDurationLabel(s.weekMinutes),
        sub: `累计阅读 ${s.totalHours || 0} 小时`,
        tone: 'teal',
      },
      {
        key: 'streak',
        icon: 'flame',
        label: '连续阅读',
        value: `${s.streak || 0} 天`,
        sub: `最长连续 ${s.longestStreak || 0} 天`,
        tone: 'amber',
      },
      {
        key: 'due',
        icon: 'card',
        label: '今日待复习闪卡',
        value: `${dueCount} 张`,
        sub: dueCount > 0 ? `覆盖 ${dueBooksCount || 1} 本书籍` : '今日复习已清零',
        tone: dueCount > 0 ? 'rose' : 'green',
      },
    ];
    for (const k of kpis) {
      const item = document.createElement('div');
      item.className = `sd-kpi-card tone-${k.tone}`;
      item.dataset.sdKpi = k.key;
      const top = document.createElement('div');
      top.className = 'sd-kpi-head';
      top.innerHTML = svg(k.icon);
      top.append(text('span', k.label, 'sd-kpi-label'));
      item.append(
        top,
        text('div', k.value, 'sd-kpi-value'),
        text('div', k.sub, 'sd-kpi-sub')
      );
      kpiGrid.append(item);
    }
    box.append(kpiGrid);

    // 2. 180 天热力图
    renderHeatmapSection(box);

    // 3. 下部两栏：Top 5 最常读书籍 + 跨书待复习集中抽查区
    const lowerGrid = document.createElement('div');
    lowerGrid.className = 'sd-lower-grid';
    renderTopBooksSection(lowerGrid);
    renderCrossReviewSection(lowerGrid);
    box.append(lowerGrid);
  }

  function renderNotesCenter() {
    const box = host?.querySelector('.shelf-notes-center');
    if (!box) return;
    const isNotes = smartView === 'notes';
    box.hidden = !isNotes;
    if (!isNotes) return;
    box.replaceChildren();

    const info = Reader.workspaceInfo();
    if (!info.root) {
      const empty = document.createElement('div');
      empty.className = 'shelf-empty';
      empty.append(text('h2', '请先选择书库目录'), text('p', '跨书笔记汇总会读取当前书库内所有书籍的摘录与批注。'));
      box.append(empty);
      return;
    }

    const bar = document.createElement('div');
    bar.className = 'shelf-notes-bar';

    const kwWrap = document.createElement('label');
    kwWrap.className = 'shelf-search';
    kwWrap.innerHTML = svg('search');
    const kwInput = document.createElement('input');
    kwInput.type = 'search';
    kwInput.placeholder = '筛选跨书笔记、摘录或书名…';
    kwInput.value = notesState.query;
    kwInput.dataset.notesFilter = '';
    kwInput.oninput = () => { notesState.query = kwInput.value; renderNotesList(); };
    kwWrap.append(kwInput);

    const bookSel = document.createElement('select');
    bookSel.className = 'shelf-select';
    bookSel.dataset.notesBook = '';
    bookSel.setAttribute('aria-label', '按书籍筛选');
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = '全部书籍';
    bookSel.append(allOpt);
    const seenBooks = new Map();
    for (const item of notesState.items) {
      if (!seenBooks.has(item.bookId)) seenBooks.set(item.bookId, item.bookTitle || item.bookId);
    }
    for (const [bid, btitle] of seenBooks) {
      const opt = document.createElement('option');
      opt.value = bid;
      opt.textContent = btitle;
      if (notesState.bookId === bid) opt.selected = true;
      bookSel.append(opt);
    }
    if (!seenBooks.has(notesState.bookId)) notesState.bookId = 'all';
    bookSel.onchange = () => { notesState.bookId = bookSel.value; renderNotesList(); };

    const getFiltered = () => {
      const needle = notesState.query.trim().toLowerCase();
      return notesState.items.filter(n => {
        if (notesState.bookId !== 'all' && n.bookId !== notesState.bookId) return false;
        if (needle) {
          const hay = [n.bookTitle, n.title, n.quote, n.body, n.source?.chapterTitle].filter(Boolean).join(' ').toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });
    };

    const exportBtn = button('导出 Markdown', () => exportNotesMarkdown(getFiltered()), 'exportMd', 'shelf-soft-accent');
    exportBtn.dataset.notesExport = '';
    exportBtn.disabled = !notesState.items.length;

    const copyBtn = button('复制', async () => {
      const md = buildNotesMarkdown(getFiltered());
      if (window.myIDE?.clip?.copy) await window.myIDE.clip.copy(md);
      else if (window.MI?.copyText) await window.MI.copyText(md);
    }, 'copy', 'shelf-ghost');
    copyBtn.dataset.notesCopy = '';
    copyBtn.disabled = !notesState.items.length;

    bar.append(kwWrap, bookSel, copyBtn, exportBtn);
    box.append(bar);

    const listEl = document.createElement('div');
    listEl.className = 'shelf-notes-list';
    box.append(listEl);

    function renderNotesList() {
      listEl.replaceChildren();
      if (notesState.loading) {
        listEl.append(text('p', '正在汇总全库笔记与摘录…', 'shelf-results'));
        return;
      }
      if (notesState.error) {
        const errBox = document.createElement('div');
        errBox.className = 'shelf-empty';
        errBox.append(text('h2', '笔记读取失败'), text('p', notesState.error), button('重试', () => loadNotesCenter(true), 'refresh', 'shelf-primary'));
        listEl.append(errBox);
        return;
      }
      const list = getFiltered();
      exportBtn.disabled = !list.length;
      copyBtn.disabled = !list.length;
      if (!list.length) {
        const empty = document.createElement('div');
        empty.className = 'shelf-empty';
        empty.append(
          text('h2', notesState.items.length ? '没有匹配的笔记' : '书库还没有笔记或摘录'),
          text('p', notesState.items.length ? '试试调整关键词或书籍筛选。' : '阅读书籍时选中正文保存摘录或添加批注，会统一汇总在这里。')
        );
        listEl.append(empty);
        return;
      }
      listEl.append(text('p', `共 ${list.length} 条记录`, 'shelf-results'));
      for (const item of list) {
        const card = document.createElement('article');
        card.className = 'shelf-note-card';
        card.dataset.noteId = item.id;

        const meta = document.createElement('div');
        meta.className = 'shelf-note-meta';
        meta.append(text('span', item.bookTitle || '未知书籍', 'shelf-note-book'));
        if (item.format) meta.append(text('span', item.format, 'shelf-fmt-pill'));
        const kindLabel = item.kind === 'excerpt' ? '摘录' : item.kind === 'summary' ? '总结' : '笔记';
        meta.append(text('span', kindLabel, 'shelf-badge shelf-badge-note'));
        if (item.source?.chapterTitle) meta.append(text('span', item.source.chapterTitle, 'shelf-note-chap'));
        meta.append(text('span', timeLabel(item.updated || item.created), 'shelf-time'));
        card.append(meta);

        if (item.title) card.append(text('h3', item.title, 'shelf-note-title'));
        if (item.quote) {
          const bq = document.createElement('blockquote');
          bq.className = 'shelf-note-quote';
          bq.textContent = item.quote;
          card.append(bq);
        }
        if (item.body) card.append(text('p', item.body, 'shelf-note-body'));

        if (item.bookPath) {
          const acts = document.createElement('div');
          acts.className = 'shelf-note-acts';
          const jump = button('回到原文', async () => {
            if (item.bookKind === 'pdf') {
              await Reader.open(item.bookPath, { pageIndex: item.source?.index || 0 });
              return;
            }
            const opened = await Reader.open(item.bookPath, { chapterIndex: item.source?.index, anchor: item.source?.anchor || null });
            const curTab = window.ReadingSpace?.isActive?.() ? window.ReadingSpace.activeTab() : window.Viewer?.activeTab;
            if (!window.ReadingSpace?.isActive?.() && opened?.ok !== false && curTab?.readerInfo && Number.isSafeInteger(item.source?.index)) {
              await Reader.goto(item.source.index, item.source.anchor || null);
            }
          }, 'back', 'shelf-sm shelf-soft-accent');
          jump.dataset.notesJump = item.id;
          acts.append(jump);
          card.append(acts);
        }
        listEl.append(card);
      }
    }

    renderNotesList();
  }

  function currentHeadingTitle() {
    if (smartView === 'notes') return '全部笔记与摘录';
    if (smartView === 'dashboard') return '学习仪表盘';
    if (activeSeries) return activeSeries;
    if (activeShelf) return '书单 · ' + activeShelf;
    if (activeDir) return '目录 · ' + activeDir;
    const map = { all: '书架', reading: '继续阅读', pinned: '已置顶', annotated: '有笔记 / 书签', completed: '已读完', hidden: '已移出' };
    return map[smartView] || '书架';
  }

  function bindCardDrag(el, book) {
    if (book.inShelf === false) return;
    el.draggable = true;
    el.addEventListener('dragstart', e => {
      const ids = batchMode && selectedIds.has(book.id) && selectedIds.size > 1 ? [...selectedIds] : [book.id];
      draggingBookIds = ids;
      el.classList.add('is-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'copyMove';
        try {
          e.dataTransfer.setData('application/x-myide-book', JSON.stringify(ids));
          e.dataTransfer.setData('text/plain', book.id);
        } catch {}
      }
    });
    el.addEventListener('dragend', () => {
      el.classList.remove('is-dragging');
      draggingBookIds = [];
      document.querySelectorAll('#panel-bookshelf .is-drop-target').forEach(node => node.classList.remove('is-drop-target'));
    });
  }

  function renderBookItem(grid, book) {
    const isHidden = book.inShelf === false;
    const isPicked = selectedIds.has(book.id);
    if (viewMode === 'list') {
      const row = document.createElement('article');
      row.className = 'shelf-list-row' + (isPicked ? ' is-selected' : '') + (book.pinned ? ' is-pinned' : '');
      row.dataset.book = book.id;
      row.oncontextmenu = e => { e.preventDefault(); openBookMenu(book, row, e.clientX, e.clientY); };
      bindCardDrag(row, book);

      if (batchMode) {
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'shelf-check';
        cb.checked = isPicked;
        cb.setAttribute('aria-label', '选择 ' + book.title);
        cb.onchange = () => { if (cb.checked) selectedIds.add(book.id); else selectedIds.delete(book.id); refresh(); };
        row.append(cb);
      }

      const openBtn = button('', () => {
        if (batchMode) {
          if (selectedIds.has(book.id)) selectedIds.delete(book.id); else selectedIds.add(book.id);
          refresh();
          return;
        }
        return openBook(book.id);
      }, null, 'shelf-list-open');
      openBtn.disabled = opening.has(book.id);
      openBtn.title = book.title + '\n' + (book.relativePath || book.path);
      openBtn.append(cover(book, 'mini'));

      const mainCol = document.createElement('div');
      mainCol.className = 'shelf-list-main';
      const titleRow = document.createElement('div');
      titleRow.className = 'shelf-list-title-row';
      if (book.pinned) {
        const pIc = document.createElement('span');
        pIc.className = 'shelf-pin-inline';
        pIc.innerHTML = svg('pin');
        titleRow.append(pIc);
      }
      titleRow.append(text('h3', book.title), text('span', book.format, 'shelf-fmt-pill'));
      const dir = folderHint(book);
      const sizeStr = formatSize(book.fileSize);
      const metaParts = [book.author, dir, sizeStr, book.updated ? position(book) : '尚未阅读'].filter(Boolean);
      mainCol.append(titleRow, text('p', metaParts.join(' · '), 'shelf-position'));
      const badges = bookBadges(book);
      if (badges.childElementCount) mainCol.append(badges);
      openBtn.append(mainCol);

      const progCol = document.createElement('div');
      progCol.className = 'shelf-list-prog';
      const pct = Math.round(progressRatio(book) * 100);
      progCol.append(progress(book), text('span', book.updated || book.completed ? pct + '%' : '未读', 'shelf-pct'));
      openBtn.append(progCol, text('span', book.updated ? timeLabel(book.updated) : timeLabel(book.addedAt), 'shelf-time'));
      row.append(openBtn);

      const rowActs = document.createElement('div');
      rowActs.className = 'shelf-list-acts';
      if (isHidden) {
        rowActs.append(button('恢复', () => restoreBook(book.id), 'restore', 'shelf-sm shelf-primary'));
      } else {
        const pinBtn = button('', () => togglePin(book), 'pin', 'shelf-icon-btn' + (book.pinned ? ' is-active' : ''));
        pinBtn.title = book.pinned ? '取消置顶' : '置顶';
        pinBtn.setAttribute('aria-label', book.pinned ? '取消置顶' : '置顶');
        const moreBtn = button('', e => { e.stopPropagation(); openBookMenu(book, moreBtn); }, 'more', 'shelf-icon-btn');
        moreBtn.title = '更多操作';
        moreBtn.setAttribute('aria-label', '更多操作');
        rowActs.append(pinBtn, moreBtn);
      }
      row.append(rowActs);
      grid.append(row);
      return;
    }

    const card = document.createElement('article');
    card.className = 'shelf-card' + (isPicked ? ' is-selected' : '') + (book.pinned ? ' is-pinned' : '');
    card.dataset.book = book.id;
    card.oncontextmenu = e => { e.preventDefault(); openBookMenu(book, card, e.clientX, e.clientY); };
    bindCardDrag(card, book);

    if (batchMode) {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'shelf-check shelf-card-check';
      cb.checked = isPicked;
      cb.setAttribute('aria-label', '选择 ' + book.title);
      cb.onchange = () => { if (cb.checked) selectedIds.add(book.id); else selectedIds.delete(book.id); refresh(); };
      card.append(cb);
    }

    const read = button('', () => {
      if (batchMode) {
        if (selectedIds.has(book.id)) selectedIds.delete(book.id); else selectedIds.add(book.id);
        refresh();
        return;
      }
      return openBook(book.id);
    }, null, 'shelf-open');
    read.append(cover(book, 'card'));
    read.disabled = opening.has(book.id);
    read.setAttribute('aria-label', (book.updated ? '继续阅读：' : '开始阅读：') + book.title);
    read.title = book.title + (book.author ? ' · ' + book.author : '') + '\n' + (book.relativePath || book.path);
    const title = text('h3', book.title);
    title.title = book.title;
    read.append(title, text('p', book.updated || book.completed ? position(book) : '尚未阅读', 'shelf-position'), progress(book));
    const badges = bookBadges(book);
    if (badges.childElementCount) read.append(badges);
    card.append(read);

    const foot = document.createElement('div');
    foot.className = 'shelf-card-foot';
    foot.append(text('span', book.updated ? timeLabel(book.updated) : timeLabel(book.addedAt), 'shelf-time'));
    const footActs = document.createElement('div');
    footActs.className = 'shelf-card-acts';
    if (isHidden) {
      const restBtn = button('恢复', () => restoreBook(book.id), 'restore', 'shelf-sm shelf-primary');
      footActs.append(restBtn);
    } else {
      const moreBtn = button('', e => { e.stopPropagation(); openBookMenu(book, moreBtn); }, 'more', 'shelf-remove');
      moreBtn.title = '更多操作（元数据、封面、置顶、书单）';
      moreBtn.setAttribute('aria-label', '更多操作：' + book.title);
      const remove = button('', () => removeBook(book.id), 'remove', 'shelf-remove shelf-remove-danger');
      remove.title = '移出书架（保留原文件）';
      remove.setAttribute('aria-label', '移出书架：' + book.title);
      remove.disabled = opening.has(book.id);
      footActs.append(moreBtn, remove);
    }
    foot.append(footActs);
    card.append(foot);
    grid.append(card);
  }

  function renderSeriesCard(grid, seriesName, volumes) {
    const sorted = volumes.slice().sort((a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true }));
    const lead = sorted.find(v => v.coverUrl) || sorted[0];
    const latestTs = Math.max(...sorted.map(v => v.updated || v.addedAt || 0));
    const doneCount = sorted.filter(v => v.completed).length;

    if (viewMode === 'list') {
      const row = document.createElement('article');
      row.className = 'shelf-list-row shelf-series-row';
      row.dataset.series = seriesName;
      const openBtn = button('', () => { activeSeries = seriesName; refresh(); }, null, 'shelf-list-open');
      openBtn.append(cover(lead, 'mini'));
      const mainCol = document.createElement('div');
      mainCol.className = 'shelf-list-main';
      const titleRow = document.createElement('div');
      titleRow.className = 'shelf-list-title-row';
      titleRow.append(text('h3', seriesName), text('span', `系列 · ${sorted.length} 卷`, 'shelf-series-pill'));
      mainCol.append(titleRow, text('p', doneCount ? `已读完 ${doneCount} / ${sorted.length} 卷` : `共 ${sorted.length} 卷 · 点击展开`, 'shelf-position'));
      openBtn.append(mainCol, text('span', timeLabel(latestTs), 'shelf-time'));
      row.append(openBtn);
      grid.append(row);
      return;
    }

    const card = document.createElement('article');
    card.className = 'shelf-card shelf-series-card';
    card.dataset.series = seriesName;
    const openBtn = button('', () => { activeSeries = seriesName; refresh(); }, null, 'shelf-open');
    const cov = cover(lead, 'card');
    cov.classList.add('shelf-series-cover');
    const badge = text('span', `系列 · ${sorted.length} 卷`, 'shelf-series-badge');
    cov.append(badge);
    openBtn.append(cov);
    openBtn.setAttribute('aria-label', `展开系列：${seriesName}（${sorted.length} 卷）`);
    const title = text('h3', seriesName);
    title.title = seriesName;
    openBtn.append(title, text('p', doneCount ? `已读完 ${doneCount} / ${sorted.length} 卷` : `共 ${sorted.length} 卷 · 点击展开`, 'shelf-position'));
    card.append(openBtn);
    const foot = document.createElement('div');
    foot.className = 'shelf-card-foot';
    foot.append(text('span', timeLabel(latestTs), 'shelf-time'));
    card.append(foot);
    grid.append(card);
  }

  function refresh() {
    renderSidebar();
    if (!visible()) return;
    closeContextMenu();
    if (coverObserver) { coverObserver.disconnect(); coverObserver = null; }
    const info = Reader.workspaceInfo();
    const isSpace = inBookshelfSpace();

    const backBtn = host.querySelector('[data-shelf-back]');
    if (backBtn) backBtn.hidden = isSpace;

    const headingTitle = host.querySelector('.shelf-heading h1');
    if (headingTitle) headingTitle.textContent = currentHeadingTitle();

    const modeEl = host.querySelector('.shelf-mode-pill');
    if (modeEl) {
      const modeTag = info.root ? (info.followingProject ? '跟随项目' : '独立书库') : '未选书库';
      modeEl.textContent = modeTag;
      modeEl.className = 'shelf-mode-pill' + (info.root && !info.followingProject ? ' is-dedicated' : '');
      modeEl.title = info.root ? '当前书库：' + info.root : '尚未选择书库目录';
    }

    const allWithRemoved = Reader.library(true);
    const activeBooks = allWithRemoved.filter(b => b.inShelf !== false && b.present !== false);
    const shelves = Reader.shelvesList();
    if (activeShelf && !shelves.includes(activeShelf)) activeShelf = '';

    const filteredInfo = info.filteredCount ? ` · 已过滤 ${info.filteredCount} 个杂项` : '';
    const countEl = host.querySelector('.shelf-count');
    countEl.textContent = activeBooks.length + ' 本' + filteredInfo;
    if (info.root) countEl.title = info.root;

    const controlsEl = host.querySelector('.shelf-controls');
    const continueEl = host.querySelector('.shelf-continue');
    const grid = host.querySelector('.shelf-grid');
    const seriesBar = host.querySelector('.shelf-series-bar');
    renderSettingsPopover();

    if (smartView === 'notes') {
      if (controlsEl) controlsEl.hidden = true;
      if (continueEl) continueEl.hidden = true;
      if (seriesBar) seriesBar.hidden = true;
      if (grid) grid.hidden = true;
      const dashBox = host.querySelector('.shelf-dashboard');
      if (dashBox) dashBox.hidden = true;
      renderBatchBar([]);
      renderNotesCenter();
      syncAdd();
      return;
    }

    if (smartView === 'dashboard') {
      if (controlsEl) controlsEl.hidden = true;
      if (continueEl) continueEl.hidden = true;
      if (seriesBar) seriesBar.hidden = true;
      if (grid) grid.hidden = true;
      const notesBox = host.querySelector('.shelf-notes-center');
      if (notesBox) notesBox.hidden = true;
      renderBatchBar([]);
      renderDashboard();
      syncAdd();
      return;
    }

    if (controlsEl) controlsEl.hidden = false;
    if (grid) grid.hidden = false;
    const notesBox = host.querySelector('.shelf-notes-center');
    if (notesBox) notesBox.hidden = true;
    const dashBox = host.querySelector('.shelf-dashboard');
    if (dashBox) dashBox.hidden = true;

    renderContinue(activeBooks);

    const clearSearchBtn = host.querySelector('.shelf-search-clear');
    if (clearSearchBtn) clearSearchBtn.hidden = !query;

    const cachedNotesMap = Reader.getCachedNotesMap?.();
    const needle = query.trim().toLocaleLowerCase();
    const selected = allWithRemoved.filter(b => {
      if (!matchesSmartView(b)) return false;
      if (smartView !== 'hidden' && !matchesType(b)) return false;
      if (activeShelf && !(b.shelves || []).includes(activeShelf)) return false;
      if (!matchesDir(b)) return false;
      if (needle) {
        const noteText = cachedNotesMap?.get(b.id)?.map(n => [n.title, n.quote, n.body].filter(Boolean).join(' ')).join(' ') || '';
        const hay = [b.title, b.author, b.relativePath || b.path, ...(b.shelves || []), ...(b.tags || []), noteText].filter(Boolean).join(' ').toLocaleLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });

    selected.sort((a, b) => {
      const pinDiff = Number(b.pinned) - Number(a.pinned);
      if (pinDiff) return pinDiff;
      if (sort === 'title') return a.title.localeCompare(b.title, 'zh-CN', { numeric: true });
      if (sort === 'added') return (b.addedAt || 0) - (a.addedAt || 0) || a.title.localeCompare(b.title, 'zh-CN');
      if (sort === 'progress') return progressRatio(b) - progressRatio(a) || (b.updated || 0) - (a.updated || 0);
      return (b.updated || 0) - (a.updated || 0) || (b.addedAt || 0) - (a.addedAt || 0) || a.id.localeCompare(b.id);
    });

    // 系列展开 / 折叠处理
    let displayBooks = selected;
    const seriesGroups = new Map();
    if (activeSeries) {
      displayBooks = selected.filter(b => extractSeriesName(b.title) === activeSeries)
        .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true }));
      if (!displayBooks.length) {
        activeSeries = '';
        displayBooks = selected;
      }
    } else if (seriesCollapse && !needle && smartView !== 'hidden') {
      for (const b of selected) {
        const sName = extractSeriesName(b.title);
        if (!sName) continue;
        if (!seriesGroups.has(sName)) seriesGroups.set(sName, []);
        seriesGroups.get(sName).push(b);
      }
    }

    if (seriesBar) {
      seriesBar.hidden = !activeSeries;
      if (activeSeries) {
        seriesBar.replaceChildren(
          button('← 收起系列', () => { activeSeries = ''; refresh(); }, null, 'shelf-sm shelf-ghost'),
          text('span', `${activeSeries} · 共 ${displayBooks.length} 卷`, 'shelf-series-bar-title')
        );
      }
    }

    const isFiltering = !!(needle || filter !== 'all' || smartView !== 'all' || activeShelf || activeDir || activeSeries);

    for (const b of host.querySelectorAll('[data-shelf-filter]')) {
      b.setAttribute('aria-pressed', String(b.dataset.shelfFilter === filter));
    }
    for (const b of host.querySelectorAll('[data-shelf-view]')) {
      b.setAttribute('aria-pressed', String(b.dataset.shelfView === viewMode));
    }
    const seriesBtn = host.querySelector('[data-shelf-series]');
    if (seriesBtn) seriesBtn.setAttribute('aria-pressed', String(seriesCollapse));
    const batchBtn = host.querySelector('[data-shelf-batch]');
    if (batchBtn) batchBtn.setAttribute('aria-pressed', String(batchMode));
    renderBatchBar(displayBooks);

    grid.className = 'shelf-grid' + (viewMode === 'list' ? ' is-list' : '');
    grid.replaceChildren();

    if (!displayBooks.length) {
      const empty = document.createElement('div');
      empty.className = 'shelf-empty';
      const mark = document.createElement('span');
      mark.className = 'shelf-empty-icon';
      mark.innerHTML = svg('book');
      const isHidden = smartView === 'hidden';
      empty.append(
        mark,
        text('h2', isHidden ? '没有已移出的书籍' : activeBooks.length ? '没有找到匹配的书籍' : info.root ? '当前书库还没有书籍' : '选择一个书库目录开始阅读'),
        text('p', isHidden
          ? '从书架移出的书籍会出现在这里，可随时恢复。'
          : activeBooks.length
            ? '试试清除搜索词或调整格式、视角与目录筛选。'
            : info.root
              ? '支持将 TXT、EPUB、MOBI、AZW3、CBZ、CBR、ZIP、PDF、MD、DOCX 放入书库，或直接拖入窗口导入。'
              : '独立书库与代码项目完全隔离，可在顶栏自由添加和切换多个书库目录。')
      );
      const btns = document.createElement('div');
      btns.className = 'shelf-empty-acts';
      if (!activeBooks.length && !isHidden) {
        const primary = button(info.root ? '导入书籍' : '选择书库目录', info.root ? () => importBooks() : pickLibraryFolder, info.root ? 'import' : 'folder', 'shelf-primary');
        if (!info.root) primary.dataset.shelfAdd = '';
        btns.append(primary);
        if (info.root) {
          const refBtn = button('重新扫描', add, 'refresh', 'shelf-ghost');
          refBtn.dataset.shelfAdd = '';
          btns.append(refBtn);
        } else {
          const fallbackRoot = App.root || window.App?.getLastDevRoot?.();
          if (fallbackRoot) {
            btns.append(button('使用当前项目目录', useProjectLibrary, null, 'shelf-ghost'));
          }
        }
      } else if (isFiltering && !isHidden) {
        btns.append(button('清除筛选条件', () => {
          query = '';
          if (search) search.value = '';
          filter = 'all';
          smartView = 'all';
          activeShelf = '';
          activeDir = '';
          activeSeries = '';
          refresh();
        }, null, 'shelf-ghost'));
      }
      if (btns.childElementCount) empty.append(btns);
      grid.append(empty);
      syncAdd();
      return;
    }

    const renderedSeries = new Set();
    for (const book of displayBooks) {
      if (!activeSeries && seriesCollapse && !needle && smartView !== 'hidden') {
        const sName = extractSeriesName(book.title);
        const vols = sName && seriesGroups.get(sName);
        if (vols && vols.length >= 2) {
          if (!renderedSeries.has(sName)) {
            renderedSeries.add(sName);
            renderSeriesCard(grid, sName, vols);
          }
          continue;
        }
      }
      renderBookItem(grid, book);
    }
    syncAdd();
  }

  function init() {
    if (host) return;
    host = document.createElement('section');
    host.id = 'bookshelf-main';
    host.className = 'hidden';
    host.setAttribute('aria-label', '书架');
    host.innerHTML =
      '<div class="shelf-shell">' +
        '<header class="shelf-header">' +
          '<div class="shelf-heading"><h1>书架</h1><span class="shelf-mode-pill"></span><span class="shelf-count"></span></div>' +
          '<div class="shelf-actions"></div>' +
          '<div class="shelf-settings-pop" hidden></div>' +
        '</header>' +
        '<div class="shelf-body">' +
          '<section class="shelf-continue" aria-label="继续阅读"></section>' +
          '<div class="shelf-controls">' +
            '<div class="shelf-toolbar">' +
              '<div class="shelf-filters" role="group" aria-label="书籍分类"></div>' +
              '<label class="shelf-search"></label>' +
              '<div class="shelf-toolbar-right">' +
                '<select class="shelf-select" data-shelf-sort aria-label="书架排序">' +
                  '<option value="recent">最近阅读</option>' +
                  '<option value="added">最近添加</option>' +
                  '<option value="progress">阅读进度</option>' +
                  '<option value="title">按书名</option>' +
                '</select>' +
                '<div class="shelf-view-switch" role="group" aria-label="视图模式"></div>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="shelf-series-bar" hidden></div>' +
          '<div class="shelf-batch-bar" hidden></div>' +
          '<div class="shelf-grid"></div>' +
          '<div class="shelf-notes-center" hidden></div>' +
          '<div class="shelf-dashboard" hidden></div>' +
        '</div>' +
      '</div>' +
      '<div class="shelf-feedback" role="status" aria-live="polite"></div>';

    const actions = host.querySelector('.shelf-actions');
    const backBtn = button('返回工作区', () => {
      if (App.getSpaceMode?.() === 'bookshelf') App.leaveBookshelfSpace();
      else { App.backToEditor(); if (origin?.isConnected) origin.focus(); }
    }, 'back', 'shelf-ghost');
    backBtn.dataset.shelfBack = '';
    actions.append(backBtn);
    actions.append(button('导入书籍', () => importBooks(), 'import', 'shelf-ghost'));
    const cfgBtn = button('', e => {
      e.stopPropagation();
      settingsOpen = !settingsOpen;
      renderSettingsPopover();
    }, 'sliders', 'shelf-icon-btn');
    cfgBtn.dataset.shelfSettings = '';
    cfgBtn.title = '书库与扫描过滤设置';
    cfgBtn.setAttribute('aria-label', '书库与扫描过滤设置');
    cfgBtn.setAttribute('aria-expanded', 'false');
    actions.append(cfgBtn);
    const addButton = button('刷新', add, 'refresh', 'shelf-ghost');
    addButton.dataset.shelfAdd = '';
    addButton.title = '重新扫描当前书库 (Ctrl+R)';
    actions.append(addButton);

    const aiBtn = document.createElement('button');
    aiBtn.type = 'button';
    aiBtn.className = 'shelf-button shelf-ghost shelf-ai-toggle';
    aiBtn.dataset.shelfAiToggle = '1';
    const aiVisible = !!window.App?.isAiVisible?.();
    aiBtn.title = (aiVisible ? '收起' : '展开') + ' AI 助手 (Alt+1)';
    aiBtn.setAttribute('aria-label', 'AI 助手');
    aiBtn.setAttribute('aria-pressed', String(aiVisible));
    aiBtn.classList.toggle('active', aiVisible);
    aiBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.4 1.8l1.1 2.9 2.9 1.1-2.9 1.1-1.1 2.9-1.1-2.9L2.4 5.8l2.9-1.1z"/><path d="M11.9 9l.65 1.75L14.3 11.4l-1.75.65L11.9 13.8l-.65-1.75L9.5 11.4l1.75-.65z"/></svg><span>AI 助手</span><svg class="ic ai-toggle-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5L10.5 8L6 12.5"/></svg>';
    aiBtn.onclick = () => window.App?.toggleAi?.();
    actions.append(aiBtn);

    for (const [id, label] of [['all', '全部'], ['novel', '小说'], ['comic', '漫画'], ['pdf', 'PDF'], ['doc', '文档']]) {
      const b = button(label, () => { filter = id; if (smartView === 'hidden') smartView = 'all'; refresh(); }, null, 'shelf-seg-btn');
      b.dataset.shelfFilter = id;
      host.querySelector('.shelf-filters').append(b);
    }

    const searchBox = host.querySelector('.shelf-search');
    searchBox.innerHTML = svg('search');
    search = document.createElement('input');
    search.type = 'search';
    search.placeholder = '搜索书名、作者、标签或笔记 (/)';
    search.setAttribute('aria-label', '搜索书架');
    const clearBtn = button('', () => { search.value = query = ''; refresh(); search.focus(); }, 'clear', 'shelf-search-clear');
    clearBtn.setAttribute('aria-label', '清除搜索');
    clearBtn.hidden = true;
    searchBox.append(search, clearBtn);
    search.oninput = () => { query = search.value; refresh(); };
    search.onkeydown = e => {
      if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); search.value = query = ''; refresh(); }
    };

    host.querySelector('[data-shelf-sort]').onchange = e => { sort = e.target.value; refresh(); };

    const viewSwitch = host.querySelector('.shelf-view-switch');
    for (const [mode, ic, title] of [['grid', 'grid', '封面网格视图'], ['list', 'list', '紧凑列表视图']]) {
      const b = button('', () => {
        viewMode = mode;
        try { localStorage.setItem(VIEW_KEY, mode); } catch {}
        refresh();
      }, ic, 'shelf-icon-btn');
      b.dataset.shelfView = mode;
      b.title = title;
      b.setAttribute('aria-label', title);
      viewSwitch.append(b);
    }
    const seriesBtn = button('系列折叠', () => {
      seriesCollapse = !seriesCollapse;
      activeSeries = '';
      try { localStorage.setItem(SERIES_KEY, seriesCollapse ? '1' : '0'); } catch {}
      refresh();
    }, 'stack', 'shelf-sm shelf-ghost');
    seriesBtn.dataset.shelfSeries = '';
    seriesBtn.title = '自动折叠同系列多卷书籍';
    viewSwitch.append(seriesBtn);

    const batchBtn = button('批量', () => {
      batchMode = !batchMode;
      selectedIds.clear();
      refresh();
    }, 'check', 'shelf-sm shelf-ghost');
    batchBtn.dataset.shelfBatch = '';
    batchBtn.title = '批量管理（移出、恢复、加入书单）';
    viewSwitch.append(batchBtn);

    host.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      const inInput = e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
      if (e.key === '/' && !inInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        search?.focus();
        search?.select?.();
        return;
      }
      if (e.key === 'Escape') {
        if (menuEl) { e.preventDefault(); closeContextMenu(); return; }
        if (settingsOpen) { e.preventDefault(); settingsOpen = false; renderSettingsPopover(); host.querySelector('[data-shelf-settings]')?.focus(); return; }
        if (batchMode) { e.preventDefault(); batchMode = false; selectedIds.clear(); refresh(); return; }
      }
    });

    host.addEventListener('dragover', e => {
      if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); host.classList.add('is-drop'); }
    });
    host.addEventListener('dragleave', e => {
      if (!host.contains(e.relatedTarget)) host.classList.remove('is-drop');
    });
    host.addEventListener('drop', e => {
      host.classList.remove('is-drop');
      const files = [...(e.dataTransfer?.files || [])]
        .map(f => window.myIDE?.getPathForFile?.(f) || f.path || '')
        .filter(p => /\.(txt|epub|mobi|azw3|cbz|cbr|zip|pdf|md|markdown|docx)$/i.test(p));
      if (!files.length) return;
      e.preventDefault();
      void importBooks(files).catch(err => feedback(err.message, true));
    });

    document.addEventListener('pointerdown', e => {
      if (menuEl && !menuEl.contains(e.target)) closeContextMenu();
      const pop = host?.querySelector('.shelf-settings-pop');
      if (settingsOpen && pop && !pop.contains(e.target) && !e.target.closest('[data-shelf-settings]')) {
        settingsOpen = false;
        renderSettingsPopover();
      }
    }, true);

    document.getElementById('content').append(host);
  }

  function syncSidebarVisible(isVisible) {
    if (isVisible) renderSidebar();
  }

  function show() {
    Reader.flush();
    init();
    origin = document.activeElement;
    for (const id of ['editor-panes', 'viewer', 'tabbar', 'empty-state']) {
      const el = document.getElementById(id);
      if (el) { if (!inert.has(el)) inert.set(el, !!el.inert); el.inert = true; }
    }
    host.classList.remove('hidden');
    refresh();
    window.App?.syncFramelessChrome?.();
    if (Reader.workspaceInfo().root) {
      add().catch(error => feedback(error.message, true));
      if (smartView === 'dashboard') void loadDashboardData(true);
      else void loadDashboardDueBadgeOnly();
    }
  }

  function hide() {
    closeContextMenu();
    clearFeedback();
    settingsOpen = false;
    if (coverObserver) { coverObserver.disconnect(); coverObserver = null; }
    host?.classList.add('hidden');
    for (const [el, value] of inert) el.inert = value;
    inert.clear();
  }

  async function onLibraryChanged() {
    removed = null;
    selectedIds.clear();
    activeShelf = '';
    activeDir = '';
    activeSeries = '';
    if (smartView === 'notes') notesState.items = [];
    dashboardState.root = null;
    dashboardState.summary = null;
    dashboardState.heatmap = [];
    dashboardState.dueQueue = [];
    dashboardState.dueCount = 0;
    clearFeedback();
    renderSidebar();
    if (!visible()) return;
    refresh();
    if (Reader.workspaceInfo().root) {
      await add();
      if (smartView === 'dashboard') void loadDashboardData(true);
      else void loadDashboardDueBadgeOnly();
    }
  }

  function projectChanged() {
    if (Reader.getCustomLibraryRoot() || inBookshelfSpace()) return;
    removed = null;
    selectedIds.clear();
    activeDir = '';
    activeSeries = '';
    refresh();
    if (visible() && Reader.workspaceInfo().root) add();
  }

  function openDashboard() {
    smartView = 'dashboard';
    activeShelf = '';
    activeDir = '';
    activeSeries = '';
    selectedIds.clear();
    if (!visible()) App.showTool('bookshelf');
    refresh();
    void loadDashboardData(true);
  }

  return {
    show, hide, refresh, projectChanged, onLibraryChanged, rescan: add,
    openBook, removeBook, restoreBook, importBooks, syncSidebarVisible,
    extractSeriesName, buildNotesMarkdown, openDashboard, reloadDashboard: () => loadDashboardData(true),
    get visible() { return visible(); },
  };
})();
