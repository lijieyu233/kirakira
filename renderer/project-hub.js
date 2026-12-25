// project-hub.js — KiraKira 项目与服务统一视图
// 遵循 docs/UI设计规范.md：克制反馈、稳定排序、零硬编码颜色、单层弹窗、非抢滚动日志
const ProjectHub = (() => {
  const PH = () => (typeof window !== 'undefined' && window.myIDE && window.myIDE.projectHub) || null;
  const L = () => (typeof window !== 'undefined' && window.myIDE && window.myIDE.launch) || null;
  const $ = (id) => (typeof document !== 'undefined' && document ? document.getElementById(id) : null);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const DEFAULT_CATEGORIES = ['心理健康', '自研工具', '实验归档', '其他'];
  const DEV_PROCESS_RE = /^(node|npm|pnpm|yarn|bun|deno|python|python3|pythonw|uvicorn|gunicorn|cargo|rustc|go|java|javaw|ruby|php|nginx|caddy|postgres|redis-server|mysqld|mongod|wsl|dotnet|electron|vite|esbuild)(\.exe)?$/i;
  const ICONS = {
    search: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/></svg>',
    play: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5l7.5 4.5L5 12.5z"/></svg>',
    stop: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.2"/></svg>',
    restart: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.8v2.8h-2.8"/></svg>',
    code: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5"/></svg>',
    ext: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5 7 9M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3"/></svg>',
    term: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5 6 8l-3.5 3.5M7 11.5h6"/></svg>',
    port: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h2.5l1.5-3.5 2.5 7L10 6.5l1.2 1.5H14"/></svg>',
    sliders: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/><circle cx="5.5" cy="4.5" r="1.4" fill="var(--bg-panel)"/><circle cx="10.5" cy="8" r="1.4" fill="var(--bg-panel)"/><circle cx="6.5" cy="11.5" r="1.4" fill="var(--bg-panel)"/></svg>',
    scan: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3"/></svg>',
    star: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2l1.8 3.6 4 .6-2.9 2.8.7 4L8 11.3l-3.6 1.9.7-4-2.9-2.8 4-.6z"/></svg>',
    starFill: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" style="fill:currentColor" aria-hidden="true"><path d="M8 2.2l1.8 3.6 4 .6-2.9 2.8.7 4L8 11.3l-3.6 1.9.7-4-2.9-2.8 4-.6z"/></svg>',
    git: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="4" r="1.5"/><circle cx="4" cy="12" r="1.5"/><circle cx="12" cy="7" r="1.5"/><path d="M4 5.5v5M5.5 12H8a4 4 0 0 0 4-3.5"/></svg>',
    copy: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.2" y="5.2" width="7.8" height="7.8" rx="1.2"/><path d="M10.5 5.2V3.6A1.1 1.1 0 0 0 9.4 2.5H3.6a1.1 1.1 0 0 0-1.1 1.1v5.8a1.1 1.1 0 0 0 1.1 1.1h1.6"/></svg>',
    close: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    spark: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l1.4 3.9L13.3 7.3 9.4 8.7 8 12.6 6.6 8.7 2.7 7.3l3.9-1.4z"/></svg>',
    check: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.4l3 3 6.6-6.8"/></svg>',
    plus: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>',
    warn: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.4l6 11H2zM8 6.5v3M8 11.3h.01"/></svg>',
    trash: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.2 4.5V3h3.6v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5"/></svg>',
    back: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 3.5L5 8l4.5 4.5"/></svg>',
    chev: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>',
  };

  const state = {
    inited: false,
    shellBuilt: false,
    visible: false,
    loading: false,
    loadError: '',
    scanning: false,
    view: 'grid',
    filter: 'all',
    sort: 'active',
    query: '',
    selectedId: null,
    kbId: null,
    activeProjectPath: '',
    codeLogOpen: false,
    svcPopoverOpen: false,
    inspLogPinned: true,
    codeLogPinned: true,
    hub: {
      version: 1,
      scanRoots: [],
      maxDepth: 3,
      excludeRules: ['node_modules', '.git', 'target', '.venv', 'dist'],
      projects: [],
      groups: [],
      updatedAt: 0,
    },
    launchCfg: { apiOrigins: [], entries: [], keepOnExit: true },
    launchStatus: {},
    ports: [],
    logsByEntryId: {},
    pendingStarts: new Set(),
    orderIds: [],
    modal: null,
    aiResult: null,
    aiLoading: false,
    aiError: '',
    portsLoading: false,
    portsError: '',
    showAllPorts: false,
    killBusy: false,
  };

  let pollTimer = null;
  let toastTimer = null;
  let unsubLaunchChanged = null;
  let listenersBound = false;

  const normPath = (p) => String(p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

  function formatRelativeTime(ts) {
    if (!ts || !Number.isFinite(Number(ts))) return '-';
    const diff = Math.max(0, Date.now() - Number(ts));
    const min = Math.floor(diff / 60000);
    if (min < 1) return '刚刚';
    if (min < 60) return `${min} 分钟前`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} 小时前`;
    const day = Math.floor(hr / 24);
    if (day === 1) return '昨天';
    if (day < 30) return `${day} 天前`;
    const mo = Math.floor(day / 30);
    return `${mo} 个月前`;
  }

  function formatLogTime(ts) {
    if (!ts || !Number.isFinite(Number(ts))) return '';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function classifyLogClass(text, stream) {
    if (stream === 'stderr') {
      if (/(?:WARN|WARNING|DEPRECATED)/i.test(text)) return 'ph-log-warn';
      return 'ph-log-err';
    }
    if (/(?:FATAL|ERROR|ERR!|Exception|Traceback|EADDRINUSE|ENOENT|exited with code\s+[1-9])/i.test(text)) return 'ph-log-err';
    if (/(?:WARN|WARNING|DEPRECATED)/i.test(text)) return 'ph-log-warn';
    if (/(?:ready in|Local:|listening on|running on|Application startup complete|compiled successfully|已就绪)/i.test(text)) return 'ph-log-ok';
    return 'ph-log-info';
  }

  function normalizeLogs(raw) {
    if (Array.isArray(raw)) {
      return raw.map((item) => {
        if (typeof item === 'string') return { ts: '', text: item, cls: classifyLogClass(item) };
        const text = String((item && (item.text ?? item.line)) ?? '');
        return { ts: formatLogTime(item && item.ts), text, cls: classifyLogClass(text, item && item.stream) };
      });
    }
    if (raw && Array.isArray(raw.records)) {
      return raw.records.map((row) => {
        const text = String((row && row.text) ?? '');
        return { ts: formatLogTime(row && row.ts), text, cls: classifyLogClass(text, row && row.stream) };
      });
    }
    if (raw && Array.isArray(raw.lines)) {
      return raw.lines.map((line) => {
        const text = String(line ?? '');
        return { ts: '', text, cls: classifyLogClass(text) };
      });
    }
    return [];
  }

  function normalizeLaunchConfig(raw) {
    const src = raw && raw.data && Array.isArray(raw.data.entries) ? raw.data : raw;
    return {
      apiOrigins: Array.isArray(src && src.apiOrigins) ? [...src.apiOrigins] : [],
      entries: Array.isArray(src && src.entries) ? src.entries.map((e) => ({ ...e })) : [],
      keepOnExit: src && typeof src.keepOnExit === 'boolean' ? src.keepOnExit : true,
    };
  }

  function normalizeLaunchStatus(raw) {
    if (!raw || typeof raw !== 'object') return {};
    if (Array.isArray(raw)) {
      const map = {};
      for (const item of raw) if (item && item.id) map[item.id] = item;
      return map;
    }
    if (raw.statuses && typeof raw.statuses === 'object') return normalizeLaunchStatus(raw.statuses);
    return raw;
  }

  function ensureOverlays() {
    if (typeof document === 'undefined' || !document.body) return;
    if (!$('ph-modal-root')) {
      const modalRoot = document.createElement('div');
      modalRoot.id = 'ph-modal-root';
      modalRoot.className = 'ph-modal-backdrop';
      modalRoot.hidden = true;
      modalRoot.onclick = (ev) => {
        if (ev.target === modalRoot) closeModalBack();
      };
      document.body.appendChild(modalRoot);
    }
    if (!$('ph-toast-wrap')) {
      const toastWrap = document.createElement('div');
      toastWrap.id = 'ph-toast-wrap';
      toastWrap.className = 'ph-toast-wrap';
      document.body.appendChild(toastWrap);
    }
  }

  // Calm Feedback：仅在异常、批量跳过外部进程提示、删除扫描目录撤销时弹出通知
  function showNotice(text, tone = 'warn', undoAction = null) {
    ensureOverlays();
    const wrap = $('ph-toast-wrap');
    if (!wrap) return;
    wrap.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'ph-toast ' + tone;
    el.setAttribute('role', tone === 'err' ? 'alert' : 'status');
    el.innerHTML = `<span class="ph-status-dot ${tone === 'err' ? 'err' : 'starting'}"></span><span>${esc(text)}</span>`;
    if (undoAction) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ph-toast-undo';
      btn.textContent = '撤销';
      btn.onclick = () => {
        clearTimeout(toastTimer);
        wrap.innerHTML = '';
        undoAction();
      };
      el.appendChild(btn);
    }
    wrap.appendChild(el);
    syncToastOffset();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (wrap) wrap.innerHTML = '';
    }, undoAction ? 5200 : 3600);
  }

  function syncToastOffset() {
    const wrap = $('ph-toast-wrap');
    if (!wrap) return;
    wrap.classList.toggle('shift-left', state.visible && !!state.selectedId);
  }

  function flashCopyIcon(btn) {
    if (!btn) return;
    const orig = btn.innerHTML;
    btn.classList.add('ph-copy-ok');
    btn.innerHTML = ICONS.check;
    setTimeout(() => {
      if (btn.isConnected) {
        btn.classList.remove('ph-copy-ok');
        btn.innerHTML = orig;
      }
    }, 1200);
  }

  async function copyText(text, btn) {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(String(text || ''));
      }
    } catch {}
    flashCopyIcon(btn);
  }

  function entryUrl(entry) {
    if (!entry) return '';
    return entry.openUrl || entry.url || (entry.port ? `http://127.0.0.1:${entry.port}` : '');
  }

  function openExternalUrl(entry, url) {
    if (!url) return;
    if (entry && entry.openInInternalBrowser === true && window.BrowserPanel && typeof window.BrowserPanel.newTab === 'function') {
      window.App?.showTool?.('browser');
      window.BrowserPanel.newTab(url, entry.name || '');
      return;
    }
    if (L() && typeof L().openUrl === 'function') {
      L().openUrl(url);
    }
  }

  function baseNameOfPath(p) {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    const parts = clean.split(/[\\/]/).filter(Boolean);
    return parts.at(-1) || clean;
  }

  function hubMatchesLaunchEntry(project, entry) {
    if (!project || !entry) return false;
    if (entry.projectId && entry.projectId === project.id) return true;
    const pNorm = normPath(project.path);
    const cNorm = normPath(entry.cwd);
    if (!pNorm || !cNorm) return false;
    return cNorm === pNorm || cNorm.startsWith(pNorm + '/');
  }

  // 合并项目台账与尚未归入任何项目的 launch.json 条目，确保原有服务 100% 可见
  function getAllProjects() {
    const hubProjects = state.hub.projects;
    const unmatchedByKey = new Map();
    for (const entry of state.launchCfg.entries) {
      if (!entry || !entry.id) continue;
      if (hubProjects.some((p) => hubMatchesLaunchEntry(p, entry))) continue;
      const cNorm = normPath(entry.cwd);
      const key = cNorm || `entry:${entry.id}`;
      if (!unmatchedByKey.has(key)) unmatchedByKey.set(key, []);
      unmatchedByKey.get(key).push(entry);
    }
    if (!unmatchedByKey.size) return hubProjects;
    const virtuals = [];
    for (const [key, list] of unmatchedByKey.entries()) {
      const first = list[0];
      virtuals.push({
        id: `launch:${key}`,
        name: list.length === 1 ? (first.name || baseNameOfPath(first.cwd) || '未命名服务') : (baseNameOfPath(first.cwd) || first.name || '未命名服务'),
        path: first.cwd || '',
        note: first.command || first.cmd || '',
        category: String(first.category || '').trim() || '已有服务',
        pinned: false,
        stacks: [],
        branch: '',
        dirty: 0,
        lastCommitAt: 0,
        candidates: [],
        isFromLaunchOnly: true,
        launchEntryIds: list.map((e) => e.id),
      });
    }
    return [...hubProjects, ...virtuals];
  }

  function findProjectById(id) {
    if (!id) return null;
    return getAllProjects().find((p) => p.id === id) || null;
  }

  function ensurePersistedProject(project) {
    if (!project) return null;
    const existing = state.hub.projects.find((p) => p.id === project.id);
    if (existing) return existing;
    const promoted = {
      id: project.id,
      name: project.name,
      path: project.path || '',
      note: project.note || '',
      category: project.category || '已有服务',
      pinned: !!project.pinned,
      stacks: Array.isArray(project.stacks) ? [...project.stacks] : [],
      branch: project.branch || '',
      dirty: Number(project.dirty || 0),
      lastCommitAt: Number(project.lastCommitAt || 0),
      candidates: Array.isArray(project.candidates) ? [...project.candidates] : [],
    };
    state.hub.projects.push(promoted);
    return promoted;
  }

  function entriesForProject(project) {
    if (!project) return [];
    if (project.isFromLaunchOnly && Array.isArray(project.launchEntryIds)) {
      const idSet = new Set(project.launchEntryIds);
      return state.launchCfg.entries.filter((e) => idSet.has(e.id)).map((e) => decorateEntry(e, project));
    }
    const list = state.launchCfg.entries.filter((e) => hubMatchesLaunchEntry(project, e));
    return list.map((e) => decorateEntry(e, project));
  }

  function portRecordForEntry(entry, project) {
    const pNorm = project ? normPath(project.path) : normPath(entry && entry.cwd);
    const byEntry = entry && entry.id ? state.ports.find((pt) => pt.entryId && pt.entryId === entry.id) : null;
    if (byEntry) return byEntry;
    if (entry && entry.port) {
      const byPort = state.ports.find((pt) => Number(pt.port) === Number(entry.port));
      if (byPort) return byPort;
    }
    if (pNorm) {
      const byProj = state.ports.find((pt) => (pt.projectId && project && pt.projectId === project.id) || (pt.cwd && normPath(pt.cwd) === pNorm));
      if (byProj && entry && (!entry.port || Number(byProj.port) === Number(entry.port))) return byProj;
    }
    return null;
  }

  function decorateEntry(entry, project) {
    const st = state.launchStatus[entry.id] || {};
    const pt = portRecordForEntry(entry, project);
    const isPending = state.pendingStarts.has(entry.id);
    const ownership = st.ownership || (pt && pt.ownership) || (st.alive && (st.by === 'proc' || st.by === 'pid') ? 'owned' : 'owned');
    const isAlive = !!(st.processAlive || (st.alive && st.by !== 'port' && st.by !== 'state') || st.portResponding || pt);
    let status = 'stopped';
    if (isPending || st.operation === '启动' || st.phase === 'starting') status = 'starting';
    else if (isAlive) status = 'running';
    else if (st.phase === 'exited' && (st.exitCode !== 0 || st.exitSignal)) status = 'exited';

    const effectiveOwnership = status === 'running'
      ? ((st.ownership === 'external' || (!st.processAlive && !st.canStop && (pt?.ownership === 'external' || st.ownership === 'external')))
        ? 'external'
        : (st.ownership || pt?.ownership || 'owned'))
      : 'owned';

    return {
      raw: entry,
      id: entry.id,
      name: entry.name || '未命名服务',
      command: entry.command || entry.cmd || '',
      cwd: entry.cwd || (project ? project.path : ''),
      port: Number(entry.port || pt?.port || 0),
      url: entryUrl(entry) || (pt && pt.url) || '',
      status,
      ownership: effectiveOwnership,
      pid: st.pid || pt?.pid || null,
      processName: pt?.processName || st.processName || '',
      commandLine: pt?.commandLine || entry.command || '',
      creationTime: pt?.creationTime || '',
      exitCode: st.exitCode,
      exitSignal: st.exitSignal || '',
      canStop: typeof st.canStop === 'boolean' ? st.canStop : (status === 'running' && effectiveOwnership === 'owned'),
    };
  }

  function externalOnlyPortsForProject(project) {
    if (!project) return [];
    const pNorm = normPath(project.path);
    const knownEntryIds = new Set(state.launchCfg.entries.map((e) => e.id));
    return state.ports.filter((pt) => {
      if (pt.entryId && knownEntryIds.has(pt.entryId)) return false;
      return (pt.projectId && pt.projectId === project.id) || (pt.cwd && normPath(pt.cwd) === pNorm);
    });
  }

  function projectStatus(project) {
    const entries = entriesForProject(project);
    const extPorts = externalOnlyPortsForProject(project);
    const runningOwned = entries.find((e) => e.status === 'running' && e.ownership === 'owned');
    const runningExt = entries.find((e) => e.status === 'running' && e.ownership === 'external');
    if (runningOwned) {
      return { key: 'run', label: runningOwned.port ? `:${runningOwned.port}` : '运行中', entry: runningOwned };
    }
    if (runningExt) {
      return { key: 'ext', label: runningExt.port ? `外部 :${runningExt.port}` : '外部运行', entry: runningExt };
    }
    if (extPorts.length) {
      const pt = extPorts[0];
      return {
        key: 'ext',
        label: pt.port ? `外部 :${pt.port}` : '外部运行',
        entry: {
          raw: null, id: `ext:${pt.port}:${pt.pid}`, name: pt.processName || '外部进程',
          command: pt.commandLine || '', cwd: pt.cwd || project.path, port: Number(pt.port || 0),
          url: pt.url || (pt.port ? `http://127.0.0.1:${pt.port}` : ''),
          status: 'running', ownership: 'external', pid: pt.pid,
          processName: pt.processName || '', commandLine: pt.commandLine || '',
          creationTime: pt.creationTime || '', canStop: false,
        },
        portRecord: pt,
      };
    }
    const starting = entries.find((e) => e.status === 'starting');
    if (starting) return { key: 'starting', label: '启动中', entry: starting };
    const exited = entries.find((e) => e.status === 'exited');
    if (exited) {
      const code = Number(exited.exitCode);
      const shortCode = Number.isFinite(code) && code > 0x7fffffff ? '终止' : (exited.exitCode ?? '-');
      return { key: 'err', label: `异常退出 ${shortCode}`, entry: exited };
    }
    if (entries.length) return { key: 'idle', label: '未启动', entry: entries[0] };
    return { key: 'pending', label: '未配置', entry: null };
  }

  function runningCount() {
    let n = 0;
    const seenPorts = new Set();
    for (const entry of state.launchCfg.entries) {
      const d = decorateEntry(entry, null);
      if (d.status === 'running') {
        n++;
        if (d.port) seenPorts.add(d.port);
      }
    }
    for (const pt of state.ports) {
      const matched = Boolean(pt && (pt.projectId || pt.entryId));
      if (matched && pt.port && !seenPorts.has(Number(pt.port))) {
        seenPorts.add(Number(pt.port));
        n++;
      }
    }
    return n;
  }

  function updateStripBadge() {
    const badge = $('ph-strip-badge');
    if (!badge) return;
    const count = runningCount();
    badge.textContent = String(count);
    badge.hidden = count === 0;
  }

  function categoriesList() {
    const set = new Set();
    for (const p of getAllProjects()) {
      const c = String(p.category || '').trim();
      if (c) set.add(c);
    }
    const ordered = [];
    for (const c of DEFAULT_CATEGORIES) if (set.has(c)) { ordered.push(c); set.delete(c); }
    for (const c of set) ordered.push(c);
    return ordered;
  }

  // 稳定排序：仅在初始加载或用户切换排序方式时重算
  function recomputeOrder() {
    const rank = { run: 0, starting: 1, ext: 2, err: 3, idle: 4, pending: 5 };
    const sorted = [...getAllProjects()].sort((a, b) => {
      const pa = !!a.pinned, pb = !!b.pinned;
      if (pa !== pb) return pa ? -1 : 1;
      if (state.sort === 'running') {
        const diff = (rank[projectStatus(a).key] ?? 9) - (rank[projectStatus(b).key] ?? 9);
        if (diff !== 0) return diff;
      } else if (state.sort === 'name') {
        return String(a.name || '').localeCompare(String(b.name || ''));
      }
      return Number(b.lastCommitAt || 0) - Number(a.lastCommitAt || 0);
    });
    state.orderIds = sorted.map((p) => p.id);
  }

  function visibleProjects() {
    const q = state.query.trim().toLowerCase();
    const byId = new Map(getAllProjects().map((p) => [p.id, p]));
    const ordered = [];
    for (const id of state.orderIds) {
      if (byId.has(id)) { ordered.push(byId.get(id)); byId.delete(id); }
    }
    for (const p of byId.values()) ordered.push(p);

    return ordered.filter((p) => {
      const st = projectStatus(p);
      if (state.filter === 'running' && !['run', 'ext', 'starting'].includes(st.key)) return false;
      if (state.filter !== 'all' && state.filter !== 'running' && p.category !== state.filter) return false;
      if (!q) return true;
      const entries = entriesForProject(p);
      const candidates = Array.isArray(p.candidates) ? p.candidates : [];
      return [
        p.name, p.note, p.category, p.branch, p.path,
        ...(Array.isArray(p.stacks) ? p.stacks : []),
        ...entries.map((e) => `${e.name} ${e.command} ${e.port || ''}`),
        ...candidates.map((c) => `${c.name} ${c.command} ${c.port || ''}`),
      ].join(' ').toLowerCase().includes(q);
    });
  }

  async function saveHub() {
    if (!PH() || typeof PH().save !== 'function') return false;
    try {
      const res = await PH().save(state.hub);
      if (res && res.ok === false) {
        showNotice(`保存项目配置失败：${res.error || '未知错误'}`, 'err');
        return false;
      }
      if (res && res.data) {
        state.hub = { ...state.hub, ...res.data };
      }
      return true;
    } catch (err) {
      showNotice(`保存项目配置失败：${err && err.message || err}`, 'err');
      return false;
    }
  }

  async function refreshLaunchState() {
    if (!L()) return;
    try {
      if (typeof L().config === 'function') {
        const cfg = await L().config();
        state.launchCfg = normalizeLaunchConfig(cfg);
      }
      if (typeof L().status === 'function') {
        const st = await L().status(state.launchCfg.entries);
        state.launchStatus = normalizeLaunchStatus(st);
      }
      if (typeof L().getKeep === 'function') {
        const keep = await L().getKeep();
        if (typeof keep === 'boolean') state.launchCfg.keepOnExit = keep;
      }
    } catch {}
    updateStripBadge();
  }

  async function refreshPorts() {
    if (!PH() || typeof PH().ports !== 'function') return;
    try {
      const res = await PH().ports();
      if (res && res.ok !== false && Array.isArray(res.ports)) {
        state.ports = res.ports;
        state.portsError = '';
      } else if (res && res.ok === false) {
        state.portsError = res.error || '读取端口失败';
      }
    } catch (err) {
      state.portsError = String(err && err.message || err);
    }
    updateStripBadge();
  }

  async function refreshLogsFor(entryId) {
    if (!entryId || String(entryId).startsWith('ext:') || !L() || typeof L().logs !== 'function') return;
    try {
      const raw = await L().logs(entryId);
      state.logsByEntryId[entryId] = normalizeLogs(raw);
    } catch {}
  }

  async function loadAllData() {
    state.loading = true;
    state.loadError = '';
    try {
      if (PH() && typeof PH().load === 'function') {
        const res = await PH().load();
        if (res && res.ok !== false && res.data) {
          state.hub = {
            version: res.data.version || 1,
            scanRoots: Array.isArray(res.data.scanRoots) ? [...res.data.scanRoots] : [],
            maxDepth: Number(res.data.maxDepth) || 3,
            excludeRules: Array.isArray(res.data.excludeRules) ? [...res.data.excludeRules] : ['node_modules', '.git', 'target', '.venv', 'dist'],
            projects: Array.isArray(res.data.projects) ? res.data.projects.map((p) => ({ ...p })) : [],
            groups: Array.isArray(res.data.groups) ? res.data.groups.map((g) => ({ ...g, members: Array.isArray(g.members) ? [...g.members] : [] })) : [],
            updatedAt: Number(res.data.updatedAt) || 0,
          };
          recomputeOrder();
        } else if (res && res.ok === false) {
          state.loadError = res.error || '加载项目中心失败';
        }
      }
      await Promise.all([refreshLaunchState(), refreshPorts()]);
    } catch (err) {
      state.loadError = String(err && err.message || err);
    } finally {
      state.loading = false;
    }
  }

  async function startEntry(entry) {
    if (!entry || !entry.raw || !L() || typeof L().start !== 'function') return false;
    state.pendingStarts.add(entry.id);
    if (state.visible) renderHub();
    renderTopbarService();
    try {
      const res = await L().start(entry.raw);
      if (res && res.ok === false && res.accepted !== true) {
        showNotice(`启动 ${entry.name} 失败：${res.error || '未知错误'}`, 'err');
        return false;
      }
      await refreshLaunchState();
      await refreshPorts();
      await refreshLogsFor(entry.id);
      return true;
    } catch (err) {
      showNotice(`启动 ${entry.name} 失败：${err && err.message || err}`, 'err');
      return false;
    } finally {
      state.pendingStarts.delete(entry.id);
      updateStripBadge();
      if (state.visible) renderHub();
      renderTopbarService();
      renderCodeLogDrawer();
    }
  }

  async function stopOwnedEntry(entry) {
    if (!entry || !entry.raw || entry.ownership === 'external' || !L() || typeof L().stop !== 'function') return false;
    try {
      const res = await L().stop(entry.raw);
      if (res && res.ok === false) {
        showNotice(`停止 ${entry.name} 失败：${res.error || '未知错误'}`, 'err');
        return false;
      }
      await refreshLaunchState();
      await refreshPorts();
      await refreshLogsFor(entry.id);
      updateStripBadge();
      if (state.visible) renderHub();
      renderTopbarService();
      renderCodeLogDrawer();
      if (state.modal && state.modal.type === 'ports') renderModal();
      return true;
    } catch (err) {
      showNotice(`停止 ${entry.name} 失败：${err && err.message || err}`, 'err');
      return false;
    }
  }

  async function restartEntry(entry) {
    if (!entry || !entry.raw || entry.ownership === 'external' || !L() || typeof L().restart !== 'function') return false;
    state.pendingStarts.add(entry.id);
    if (state.visible) renderHub();
    renderTopbarService();
    try {
      const res = await L().restart(entry.raw);
      if (res && res.ok === false && res.accepted !== true) {
        showNotice(`重启 ${entry.name} 失败：${res.error || '未知错误'}`, 'err');
        return false;
      }
      await refreshLaunchState();
      await refreshPorts();
      await refreshLogsFor(entry.id);
      return true;
    } catch (err) {
      showNotice(`重启 ${entry.name} 失败：${err && err.message || err}`, 'err');
      return false;
    } finally {
      state.pendingStarts.delete(entry.id);
      updateStripBadge();
      if (state.visible) renderHub();
      renderTopbarService();
      renderCodeLogDrawer();
    }
  }

  async function adoptCandidate(project, idx) {
    const candidates = Array.isArray(project && project.candidates) ? project.candidates : [];
    const cand = candidates[idx];
    if (!project || !cand || !L() || typeof L().save !== 'function') return false;
    const prevCfg = { ...state.launchCfg, entries: [...state.launchCfg.entries], apiOrigins: [...state.launchCfg.apiOrigins] };
    const newEntry = {
      id: `${project.id}-${Date.now()}`,
      name: cand.name || '开发服务',
      command: cand.command || cand.cmd || '',
      cwd: project.path,
      port: Number(cand.port || 0) || undefined,
      openUrl: cand.openUrl || (cand.port ? `http://127.0.0.1:${cand.port}` : undefined),
    };
    const nextCfg = {
      apiOrigins: prevCfg.apiOrigins,
      entries: [...prevCfg.entries, newEntry],
      keepOnExit: prevCfg.keepOnExit,
    };
    try {
      const res = await L().save(nextCfg, prevCfg);
      if (res && res.ok === false) {
        showNotice(`收录启动项失败：${res.error || '未知错误'}`, 'err');
        return false;
      }
      state.launchCfg = res && res.entries ? normalizeLaunchConfig(res) : nextCfg;
      project.candidates = candidates.filter((_, i) => i !== idx);
      await saveHub();
      await refreshLaunchState();
      if (state.visible) renderHub();
      renderTopbarService();
      return true;
    } catch (err) {
      showNotice(`收录启动项失败：${err && err.message || err}`, 'err');
      return false;
    }
  }

  async function runScan() {
    if (state.scanning || !PH() || typeof PH().scan !== 'function') return;
    state.scanning = true;
    const ic = $('ph-ic-scan'), txt = $('ph-txt-scan'), btn = $('ph-btn-scan');
    if (ic) ic.classList.add('ph-spin');
    if (txt) txt.textContent = '扫描中';
    if (btn) btn.disabled = true;
    try {
      const res = await PH().scan({
        scanRoots: state.hub.scanRoots,
        maxDepth: state.hub.maxDepth,
        excludeRules: state.hub.excludeRules,
      });
      if (res && res.ok === false) {
        showNotice(`扫描失败：${res.error || '未知错误'}`, 'err');
        return;
      }
      if (res && res.data) {
        const addedSet = new Set(Array.isArray(res.addedIds) ? res.addedIds : []);
        const existingOrder = new Set(state.orderIds);
        state.hub = {
          ...state.hub,
          ...res.data,
          projects: (res.data.projects || []).map((p) => (
            addedSet.has(p.id) ? { ...p, isNew: true } : { ...p }
          )),
        };
        for (const p of state.hub.projects) {
          if (!existingOrder.has(p.id)) state.orderIds.push(p.id);
        }
      }
      await Promise.all([refreshLaunchState(), refreshPorts()]);
      if (state.visible) renderHub();
    } catch (err) {
      showNotice(`扫描失败：${err && err.message || err}`, 'err');
    } finally {
      state.scanning = false;
      const ic2 = $('ph-ic-scan'), txt2 = $('ph-txt-scan'), btn2 = $('ph-btn-scan');
      if (ic2) ic2.classList.remove('ph-spin');
      if (txt2) txt2.textContent = '扫描目录';
      if (btn2) btn2.disabled = false;
    }
  }

  async function openAiModal(project) {
    if (!project) return;
    state.modal = { type: 'ai', projectId: project.id };
    state.aiResult = null;
    state.aiError = '';
    state.aiLoading = true;
    renderModal();
    try {
      if (!PH() || typeof PH().analyzeLaunch !== 'function') {
        state.aiError = '当前环境暂不支持自动识别启动方式';
      } else {
        const res = await PH().analyzeLaunch(project.path);
        if (res && res.ok !== false && res.suggestion) {
          state.aiResult = res.suggestion;
        } else if (res && res.ok === false) {
          state.aiError = res.error || '识别失败';
        } else {
          state.aiError = '未在项目配置或文档中找到明确启动命令';
        }
      }
    } catch (err) {
      state.aiError = String(err && err.message || err);
    } finally {
      state.aiLoading = false;
      if (state.modal && state.modal.type === 'ai' && state.modal.projectId === project.id) renderModal();
    }
  }

  async function openPortsModal() {
    state.modal = { type: 'ports' };
    state.portsLoading = true;
    renderModal();
    await refreshPorts();
    state.portsLoading = false;
    if (state.modal && state.modal.type === 'ports') renderModal();
  }

  function closeModalBack() {
    if (!state.modal) return;
    if (state.modal.type === 'confirm-kill' && state.modal.fromPorts) {
      state.modal = { type: 'ports' };
    } else {
      state.modal = null;
    }
    renderModal();
  }

  function openProjectCode(projectPath) {
    if (!projectPath) return;
    state.svcPopoverOpen = false;
    if (window.App && typeof window.App.openProject === 'function') {
      window.App.openProject(projectPath);
    }
    if (window.App && typeof window.App.showTool === 'function') {
      window.App.showTool('project');
    }
  }

  function wireNonStealingLog(boxId, backBtnId, pinnedKey) {
    const box = $(boxId);
    const backBtn = $(backBtnId);
    if (!box) return;
    if (state[pinnedKey]) box.scrollTop = box.scrollHeight;
    if (backBtn) backBtn.hidden = state[pinnedKey];
    box.onscroll = () => {
      const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight <= 16;
      state[pinnedKey] = atBottom;
      if (backBtn) backBtn.hidden = atBottom;
    };
    if (backBtn) {
      backBtn.onclick = () => {
        state[pinnedKey] = true;
        box.scrollTop = box.scrollHeight;
        backBtn.hidden = true;
      };
    }
  }

  function renderLogLinesHtml(lines) {
    if (!lines || !lines.length) return '<div style="color:var(--text-dim)">暂无输出</div>';
    return lines.map((l) => (
      `<div class="ph-log-line">${l.ts ? `<span class="ph-log-ts">${esc(l.ts)}</span>` : ''}<span class="${l.cls}">${esc(l.text)}</span></div>`
    )).join('');
  }

  function buildShell() {
    const host = $('project-hub-main');
    if (!host || state.shellBuilt) return;
    host.innerHTML = `
      <div class="ph-head">
        <div class="ph-head-left">
          <h1>项目与服务</h1>
          <span id="ph-total-label" class="ph-count-label">0 项</span>
        </div>
        <label class="ph-search-wrap" title="搜索项目 (/)">
          ${ICONS.search}
          <input id="ph-search" type="text" placeholder="搜索项目名、技术栈或端口" aria-label="搜索项目">
          <button id="ph-search-clear" class="ph-search-clear" type="button" hidden aria-label="清空搜索">${ICONS.close}</button>
        </label>
        <div class="ph-head-actions">
          <button id="ph-btn-ports" class="ph-btn" type="button" title="端口监控">${ICONS.port}<span>端口监控</span></button>
          <button id="ph-btn-add-svc" class="ph-btn icon-only" type="button" title="添加服务" aria-label="添加服务">${ICONS.plus}</button>
          <button id="ph-btn-scan-settings" class="ph-btn icon-only" type="button" title="扫描与服务设置" aria-label="扫描与服务设置">${ICONS.sliders}</button>
          <button id="ph-btn-scan" class="ph-btn primary" type="button" title="扫描目录 (Ctrl+R)"><span id="ph-ic-scan" style="display:inline-flex">${ICONS.scan}</span><span id="ph-txt-scan">扫描目录</span></button>
        </div>
      </div>
      <div class="ph-subbar">
        <div id="ph-filter-pills" class="ph-filter-pills"></div>
        <div class="ph-subbar-right">
          <select id="ph-sort-select" class="ph-sort-select" aria-label="排序方式">
            <option value="active">最近活跃</option>
            <option value="running">运行状态优先</option>
            <option value="name">名称排序</option>
          </select>
          <div class="ph-seg-switch" role="group" aria-label="视图模式">
            <button class="ph-seg-btn active" type="button" data-ph-view="grid">卡片</button>
            <button class="ph-seg-btn" type="button" data-ph-view="list">列表</button>
          </div>
        </div>
      </div>
      <div class="ph-body">
        <div class="ph-scroll">
          <div id="ph-groups-section" hidden>
            <div class="ph-section-label"><span>项目组</span></div>
            <div id="ph-groups-strip" class="ph-groups-strip"></div>
          </div>
          <div>
            <div class="ph-section-label">
              <span id="ph-projects-section-label">全部项目</span>
              <span id="ph-projects-match-hint"></span>
            </div>
            <div id="ph-projects-container"></div>
          </div>
        </div>
        <aside id="ph-inspector" class="ph-inspector" hidden aria-label="项目详情与日志"></aside>
      </div>`;

    $('ph-btn-ports').onclick = () => { void openPortsModal(); };
    $('ph-btn-add-svc').onclick = () => { state.modal = { type: 'add-service' }; renderModal(); };
    $('ph-btn-scan-settings').onclick = () => { state.modal = { type: 'scan-settings' }; renderModal(); };
    $('ph-btn-scan').onclick = () => { void runScan(); };
    $('ph-search').oninput = (ev) => {
      state.query = ev.target.value;
      $('ph-search-clear').hidden = !state.query;
      renderGroups();
      renderProjects();
    };
    $('ph-search-clear').onclick = () => {
      state.query = '';
      $('ph-search').value = '';
      $('ph-search-clear').hidden = true;
      renderGroups();
      renderProjects();
      $('ph-search').focus();
    };
    $('ph-sort-select').onchange = (ev) => {
      state.sort = ev.target.value;
      recomputeOrder();
      renderProjects();
    };
    host.querySelectorAll('[data-ph-view]').forEach((b) => {
      b.onclick = () => {
        host.querySelectorAll('[data-ph-view]').forEach((x) => x.classList.toggle('active', x === b));
        state.view = b.dataset.phView;
        renderProjects();
      };
    });

    state.shellBuilt = true;
  }

  function renderFilters() {
    const pills = $('ph-filter-pills');
    const total = $('ph-total-label');
    if (!pills || !total) return;
    const all = getAllProjects();
    const cats = categoriesList();
    const items = [['all', '全部'], ['running', '运行中'], ...cats.map((c) => [c, c])];
    if (state.filter !== 'all' && state.filter !== 'running' && !cats.includes(state.filter)) state.filter = 'all';
    total.textContent = `${all.length} 项`;
    pills.innerHTML = items.map(([k, label]) => {
      const count = k === 'all'
        ? all.length
        : k === 'running'
        ? all.filter((p) => ['run', 'ext', 'starting'].includes(projectStatus(p).key)).length
        : all.filter((p) => p.category === k).length;
      return `<button class="ph-filter-pill ${state.filter === k ? 'active' : ''}" type="button" data-ph-filter="${esc(k)}">${esc(label)}<span class="ph-filter-n">${count}</span></button>`;
    }).join('');
    pills.querySelectorAll('[data-ph-filter]').forEach((b) => {
      b.onclick = () => {
        state.filter = b.dataset.phFilter;
        renderFilters();
        renderGroups();
        renderProjects();
      };
    });
  }

  function renderGroups() {
    const sec = $('ph-groups-section');
    const strip = $('ph-groups-strip');
    if (!sec || !strip) return;
    if (state.query.trim()) { sec.hidden = true; return; }
    const matching = state.hub.groups.filter((g) => {
      const members = g.members.map((id) => findProjectById(id)).filter(Boolean);
      if (!members.length) return false;
      if (state.filter === 'all') return true;
      if (state.filter === 'running') return members.some((p) => ['run', 'ext', 'starting'].includes(projectStatus(p).key));
      return members.some((p) => p.category === state.filter);
    });
    if (!matching.length) { sec.hidden = true; return; }
    sec.hidden = false;
    strip.innerHTML = matching.map((g) => {
      const members = g.members.map((id) => findProjectById(id)).filter(Boolean);
      const runMembers = members.filter((p) => ['run', 'ext'].includes(projectStatus(p).key)).length;
      const allRun = runMembers === members.length && members.length > 0;
      const canStart = members.some((p) => entriesForProject(p).some((e) => e.status === 'stopped' || e.status === 'exited'));
      return `
        <div class="ph-group-card">
          <div class="ph-group-info">
            <div class="ph-group-title-row">
              <span class="ph-group-name">${esc(g.name)}</span>
              <span class="ph-group-stat ${runMembers ? 'has-run' : ''}">${runMembers}/${members.length} 运行中</span>
            </div>
            <div class="ph-group-members">${members.map((m) => esc(m.name)).join(' · ')}</div>
          </div>
          <div class="ph-group-actions">
            ${runMembers > 0 ? `<button class="ph-btn sm danger" type="button" data-ph-group-stop="${esc(g.id)}">全部停止</button>` : ''}
            ${!allRun && canStart ? `<button class="ph-btn sm success" type="button" data-ph-group-start="${esc(g.id)}">${ICONS.play}<span>全部启动</span></button>` : ''}
          </div>
        </div>`;
    }).join('');

    strip.querySelectorAll('[data-ph-group-start]').forEach((b) => {
      b.onclick = async () => {
        const g = state.hub.groups.find((x) => x.id === b.dataset.phGroupStart);
        if (!g) return;
        for (const id of g.members) {
          const p = findProjectById(id);
          if (!p) continue;
          const entries = entriesForProject(p);
          const candidate = entries.find((e) => e.status === 'stopped' || e.status === 'exited');
          if (candidate) await startEntry(candidate);
        }
      };
    });
    strip.querySelectorAll('[data-ph-group-stop]').forEach((b) => {
      b.onclick = async () => {
        const g = state.hub.groups.find((x) => x.id === b.dataset.phGroupStop);
        if (!g) return;
        let stopped = 0;
        let skippedExt = 0;
        for (const id of g.members) {
          const p = findProjectById(id);
          if (!p) continue;
          const entries = entriesForProject(p);
          const extOnly = externalOnlyPortsForProject(p);
          for (const e of entries) {
            if (e.status !== 'running') continue;
            if (e.ownership === 'owned') {
              const ok = await stopOwnedEntry(e);
              if (ok) stopped++;
            } else {
              skippedExt++;
            }
          }
          skippedExt += extOnly.length;
        }
        if (skippedExt > 0) {
          showNotice(
            stopped > 0
              ? `已停止 ${stopped} 项，跳过 ${skippedExt} 项外部进程`
              : `跳过 ${skippedExt} 项外部进程，请在端口监控中确认`,
            'warn',
          );
        }
      };
    });
  }

  function renderCardActions(p, st) {
    if (st.key === 'run') {
      return `
        <button class="ph-btn sm danger" type="button" data-ph-stop="${esc(st.entry.id)}">${ICONS.stop}<span>停止</span></button>
        <button class="ph-btn sm ghost" type="button" data-ph-code="${esc(p.path)}">${ICONS.code}<span>代码</span></button>
        ${st.entry.url ? `<button class="ph-btn sm ghost" type="button" data-ph-url="${esc(st.entry.url)}" data-ph-entry="${esc(st.entry.id)}">${ICONS.ext}<span>页面</span></button>` : ''}`;
    }
    if (st.key === 'ext') {
      return `
        <button class="ph-btn sm ext-soft" type="button" data-ph-open-ports="1">${ICONS.port}<span>查看端口</span></button>
        <button class="ph-btn sm ghost" type="button" data-ph-code="${esc(p.path)}">${ICONS.code}<span>代码</span></button>
        ${st.entry && st.entry.url ? `<button class="ph-btn sm ghost" type="button" data-ph-url="${esc(st.entry.url)}" data-ph-entry="">${ICONS.ext}<span>页面</span></button>` : ''}`;
    }
    if (st.key === 'starting') {
      return `
        <button class="ph-btn sm" type="button" disabled>启动中</button>
        <button class="ph-btn sm ghost" type="button" data-ph-code="${esc(p.path)}">${ICONS.code}<span>代码</span></button>`;
    }
    if (st.key === 'err') {
      return `
        <button class="ph-btn sm warn-soft" type="button" data-ph-start="${esc(st.entry.id)}">${ICONS.restart}<span>重试</span></button>
        <button class="ph-btn sm ghost" type="button" data-ph-code="${esc(p.path)}">${ICONS.code}<span>代码</span></button>`;
    }
    if (st.key === 'idle') {
      return `
        <button class="ph-btn sm success" type="button" data-ph-start="${esc(st.entry.id)}">${ICONS.play}<span>启动</span></button>
        <button class="ph-btn sm ghost" type="button" data-ph-code="${esc(p.path)}">${ICONS.code}<span>代码</span></button>`;
    }
    const candidates = Array.isArray(p.candidates) ? p.candidates : [];
    if (candidates.length) {
      return `
        <button class="ph-btn sm soft-accent" type="button" data-ph-adopt="${esc(p.id)}:0" title="采纳 ${esc(candidates[0].command || candidates[0].name)}">${ICONS.plus}<span>采纳 ${esc(candidates[0].command || candidates[0].name)}</span></button>
        <span class="ph-spacer"></span>
        <button class="ph-btn sm ghost" type="button" data-ph-code="${esc(p.path)}">${ICONS.code}<span>代码</span></button>`;
    }
    return `
      <button class="ph-btn sm soft-accent" type="button" data-ph-ai="${esc(p.id)}">${ICONS.spark}<span>AI 识别启动方式</span></button>
      <span class="ph-spacer"></span>
      <button class="ph-btn sm ghost" type="button" data-ph-code="${esc(p.path)}">${ICONS.code}<span>代码</span></button>`;
  }

  function findEntryById(entryId) {
    const raw = state.launchCfg.entries.find((e) => e.id === entryId);
    return raw ? decorateEntry(raw, null) : null;
  }

  function bindProjectActions(container) {
    container.querySelectorAll('[data-ph-pin]').forEach((b) => {
      b.onclick = async (ev) => {
        ev.stopPropagation();
        const found = findProjectById(b.dataset.phPin);
        if (!found) return;
        const p = ensurePersistedProject(found);
        p.pinned = !p.pinned;
        renderProjects();
        await saveHub();
      };
    });
    container.querySelectorAll('[data-ph-start]').forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        const e = findEntryById(b.dataset.phStart);
        if (e) void startEntry(e);
      };
    });
    container.querySelectorAll('[data-ph-stop]').forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        const e = findEntryById(b.dataset.phStop);
        if (e) void stopOwnedEntry(e);
      };
    });
    container.querySelectorAll('[data-ph-open-ports]').forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        void openPortsModal();
      };
    });
    container.querySelectorAll('[data-ph-code]').forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        openProjectCode(b.dataset.phCode);
      };
    });
    container.querySelectorAll('[data-ph-url]').forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        const entry = b.dataset.phEntry ? state.launchCfg.entries.find((e) => e.id === b.dataset.phEntry) : null;
        openExternalUrl(entry, b.dataset.phUrl);
      };
    });
    container.querySelectorAll('[data-ph-adopt]').forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        const [pid, idx] = b.dataset.phAdopt.split(':');
        const p = state.hub.projects.find((x) => x.id === pid);
        if (p) void adoptCandidate(p, Number(idx));
      };
    });
    container.querySelectorAll('[data-ph-ai]').forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        const p = state.hub.projects.find((x) => x.id === b.dataset.phAi);
        if (p) void openAiModal(p);
      };
    });
    container.querySelectorAll('[data-ph-card]').forEach((card) => {
      card.onclick = async () => {
        state.selectedId = card.dataset.phCard;
        state.kbId = card.dataset.phCard;
        state.inspLogPinned = true;
        renderProjects();
        renderInspector();
        const p = findProjectById(state.selectedId);
        const primary = p ? entriesForProject(p)[0] : null;
        if (primary) {
          await refreshLogsFor(primary.id);
          if (state.visible && state.selectedId === p.id) renderInspector();
        }
      };
    });
  }

  function renderProjects() {
    const host = $('ph-projects-container');
    const secLabel = $('ph-projects-section-label');
    const hint = $('ph-projects-match-hint');
    if (!host) return;
    if (secLabel) secLabel.textContent = ({ all: '全部项目', running: '运行中的项目' })[state.filter] || state.filter;
    const list = visibleProjects();
    if (hint) hint.textContent = state.query.trim() ? `匹配 ${list.length} 项` : '';

    if (state.loadError) {
      host.className = '';
      host.innerHTML = `<div class="ph-empty-box"><div>${esc(state.loadError)}</div><button id="ph-retry-load" class="ph-btn sm" type="button">重试</button></div>`;
      $('ph-retry-load').onclick = async () => { await loadAllData(); renderHub(); };
      return;
    }

    if (!list.length) {
      host.className = '';
      const hasFilter = !!state.query.trim() || state.filter !== 'all';
      host.innerHTML = `
        <div class="ph-empty-box">
          <div>${hasFilter ? '没有匹配的项目' : '尚未添加任何项目'}</div>
          ${hasFilter
            ? '<button id="ph-empty-clear-btn" class="ph-btn sm" type="button">清空筛选</button>'
            : '<button id="ph-empty-scan-btn" class="ph-btn sm primary" type="button">扫描目录</button>'}
        </div>`;
      const clr = $('ph-empty-clear-btn');
      if (clr) {
        clr.onclick = () => {
          state.query = '';
          state.filter = 'all';
          const inp = $('ph-search');
          if (inp) inp.value = '';
          const cb = $('ph-search-clear');
          if (cb) cb.hidden = true;
          renderFilters();
          renderGroups();
          renderProjects();
          if (inp) inp.focus();
        };
      }
      const sc = $('ph-empty-scan-btn');
      if (sc) sc.onclick = () => { void runScan(); };
      return;
    }

    if (state.view === 'grid') {
      host.className = 'ph-project-grid';
      host.innerHTML = list.map((p) => {
        const st = projectStatus(p);
        const sel = state.selectedId === p.id;
        const kb = state.kbId === p.id;
        const stacks = Array.isArray(p.stacks) ? p.stacks.slice(0, 2) : [];
        return `
          <article class="ph-proj-card ${sel ? 'selected' : ''} ${kb ? 'ph-kb-focus' : ''}" data-ph-card="${esc(p.id)}">
            <div class="ph-card-top">
              <div class="ph-card-name-row">
                <span class="ph-card-name" title="${esc(p.name)}">${esc(p.name)}</span>
                ${p.isNew ? '<span class="ph-new-tag">新发现</span>' : ''}
              </div>
              <div class="ph-card-status-group">
                <span class="ph-state-label ${st.key}"><span class="ph-status-dot ${st.key}"></span>${esc(st.label)}</span>
                <button class="ph-pin-btn ${p.pinned ? 'pinned' : ''}" type="button" data-ph-pin="${esc(p.id)}" title="${p.pinned ? '取消置顶' : '置顶'}" aria-label="置顶">${p.pinned ? ICONS.starFill : ICONS.star}</button>
              </div>
            </div>
            <div class="ph-card-note" title="${esc(p.note || '')}">${esc(p.note || '-')}</div>
            <div class="ph-card-meta">
              <span class="ph-stack-text">${stacks.length ? stacks.map(esc).join(' · ') : '-'}</span>
              <span class="ph-meta-sep">·</span>
              <span class="ph-meta-git">${ICONS.git}${esc(p.branch || '-')}${p.dirty ? `<span class="ph-meta-dirty">·${p.dirty}</span>` : ''}</span>
              <span class="ph-meta-time">${esc(formatRelativeTime(p.lastCommitAt))}</span>
            </div>
            <div class="ph-card-actions">${renderCardActions(p, st)}</div>
          </article>`;
      }).join('');
    } else {
      host.className = 'ph-project-list';
      host.innerHTML = `
        <div class="ph-list-row ph-list-head">
          <span>项目</span><span>备注</span><span>状态</span><span>技术栈</span><span>分支</span><span style="text-align:right">操作</span>
        </div>
        ${list.map((p) => {
          const st = projectStatus(p);
          const sel = state.selectedId === p.id;
          const kb = state.kbId === p.id;
          const stacks = Array.isArray(p.stacks) ? p.stacks.slice(0, 2) : [];
          const candidates = Array.isArray(p.candidates) ? p.candidates : [];
          return `
            <div class="ph-list-row ${sel ? 'selected' : ''} ${kb ? 'ph-kb-focus' : ''}" data-ph-card="${esc(p.id)}">
              <span class="ph-card-name-row">
                <span class="ph-list-name">${esc(p.name)}</span>
                ${p.isNew ? '<span class="ph-new-tag">新发现</span>' : ''}
              </span>
              <span class="ph-list-note">${esc(p.note || '-')}</span>
              <span class="ph-state-label ${st.key}"><span class="ph-status-dot ${st.key}"></span>${esc(st.label)}</span>
              <span class="ph-stack-text">${stacks.length ? stacks.map(esc).join(' · ') : '-'}</span>
              <span class="ph-meta-git">${esc(p.branch || '-')}</span>
              <span class="ph-list-actions">
                ${st.key === 'run'
                  ? `<button class="ph-btn sm danger" type="button" data-ph-stop="${esc(st.entry.id)}">停止</button>`
                  : st.key === 'ext'
                  ? '<button class="ph-btn sm ext-soft" type="button" data-ph-open-ports="1">查看端口</button>'
                  : st.key === 'err'
                  ? `<button class="ph-btn sm warn-soft" type="button" data-ph-start="${esc(st.entry.id)}">重试</button>`
                  : st.key === 'idle'
                  ? `<button class="ph-btn sm success" type="button" data-ph-start="${esc(st.entry.id)}">启动</button>`
                  : candidates.length
                  ? `<button class="ph-btn sm soft-accent" type="button" data-ph-adopt="${esc(p.id)}:0">采纳</button>`
                  : `<button class="ph-btn sm soft-accent" type="button" data-ph-ai="${esc(p.id)}">AI 识别</button>`}
                <button class="ph-btn sm ghost" type="button" data-ph-code="${esc(p.path)}">代码</button>
              </span>
            </div>`;
        }).join('')}`;
    }
    bindProjectActions(host);
  }

  function renderInspector() {
    const el = $('ph-inspector');
    if (!el) return;
    const p = state.selectedId ? findProjectById(state.selectedId) : null;
    if (!p) { el.hidden = true; el.innerHTML = ''; syncToastOffset(); return; }
    el.hidden = false;
    syncToastOffset();

    const entries = entriesForProject(p);
    const extOnly = externalOnlyPortsForProject(p);
    const primary = entries[0] || null;
    const logs = primary ? (state.logsByEntryId[primary.id] || []) : [];
    const candidates = Array.isArray(p.candidates) ? p.candidates : [];
    const cats = Array.from(new Set([...DEFAULT_CATEGORIES, p.category].filter(Boolean)));

    el.innerHTML = `
      <div class="ph-insp-head">
        <div class="ph-insp-title" title="${esc(p.name)}">${esc(p.name)}</div>
        <div class="ph-insp-head-acts">
          <button class="ph-btn sm ghost" type="button" id="ph-insp-open-code">${ICONS.code}<span>打开代码</span></button>
          <button class="ph-icon-btn" type="button" id="ph-insp-close" aria-label="关闭详情">${ICONS.close}</button>
        </div>
      </div>
      <div class="ph-insp-body">
        <div>
          <div class="ph-insp-section-title"><span>本地路径</span></div>
          <div class="ph-insp-path">
            <span title="${esc(p.path)}">${esc(p.path)}</span>
            <button class="ph-icon-btn" style="width:22px;height:22px" type="button" id="ph-insp-copy" title="复制路径" aria-label="复制路径">${ICONS.copy}</button>
          </div>
        </div>
        <div>
          <div class="ph-insp-section-title"><span>备注与分类</span></div>
          <div class="ph-insp-field-row">
            <input id="ph-insp-note" class="ph-input" type="text" value="${esc(p.note || '')}" placeholder="添加一行项目备注" aria-label="项目备注">
            <select id="ph-insp-cat" class="ph-input" aria-label="项目分类">
              ${cats.map((c) => `<option value="${esc(c)}" ${p.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div>
          <div class="ph-insp-section-title"><span>项目组</span></div>
          <div class="ph-group-checks">
            ${state.hub.groups.map((g) => {
              const inGroup = g.members.includes(p.id);
              return `<button class="ph-group-tag-btn ${inGroup ? 'active' : ''}" type="button" data-ph-toggle-group="${esc(g.id)}">${inGroup ? ICONS.check : ICONS.plus}<span>${esc(g.name)}</span></button>`;
            }).join('')}
            <button class="ph-group-tag-btn" type="button" id="ph-group-new-btn">${ICONS.plus}<span>新建组</span></button>
          </div>
        </div>
        <div>
          <div class="ph-insp-section-title">
            <span>启动项</span>
            <button class="ph-btn sm ghost" style="height:22px;color:var(--accent)" type="button" id="ph-insp-ai">${ICONS.spark}<span>AI 识别</span></button>
          </div>
          ${entries.length || extOnly.length ? `
            <div class="ph-entry-list">
              ${entries.map((e) => {
                const isExt = e.status === 'running' && e.ownership === 'external';
                const stCls = e.status === 'running' ? (isExt ? 'ext' : 'run') : e.status === 'starting' ? 'starting' : e.status === 'exited' ? 'err' : 'idle';
                const stText = e.status === 'running'
                  ? (e.port ? `${isExt ? '外部 :' : ':'}${e.port}` : '运行中')
                  : e.status === 'starting' ? '启动中' : e.status === 'exited' ? `异常退出 ${e.exitCode ?? '-'}` : '未启动';
                return `
                  <div class="ph-entry-item">
                    <div class="ph-entry-top">
                      <span class="ph-entry-name">${esc(e.name)}</span>
                      <span class="ph-state-label ${stCls}"><span class="ph-status-dot ${stCls}"></span>${esc(stText)}</span>
                    </div>
                    <div class="ph-entry-cmd" data-ph-copy-cmd="${esc(e.command)}" title="点击复制命令">
                      <span class="ph-entry-cmd-text">${esc(e.command || '-')}</span>
                      <span class="ph-copy-ico" style="color:var(--text-dim);display:inline-flex">${ICONS.copy}</span>
                    </div>
                    <div class="ph-entry-foot">
                      ${e.status === 'running' && !isExt
                        ? `<button class="ph-btn sm danger" type="button" data-ph-ie-stop="${esc(e.id)}">${ICONS.stop}<span>停止</span></button>
                           <button class="ph-btn sm ghost" type="button" data-ph-ie-restart="${esc(e.id)}">${ICONS.restart}<span>重启</span></button>`
                        : isExt
                        ? `<button class="ph-btn sm danger" type="button" data-ph-ie-kill-ext="${esc(e.id)}">${ICONS.warn}<span>结束外部进程</span></button>`
                        : `<button class="ph-btn sm ${e.status === 'exited' ? 'warn-soft' : 'success'}" type="button" data-ph-ie-start="${esc(e.id)}" ${e.status === 'starting' ? 'disabled' : ''}>${e.status === 'exited' ? ICONS.restart + '<span>重试</span>' : ICONS.play + '<span>启动</span>'}</button>`}
                      <span class="ph-spacer"></span>
                      ${e.raw && Array.isArray(e.raw.extraUrls) ? e.raw.extraUrls.filter((u) => u && u.url).map((u) => `<button class="ph-btn sm ghost" type="button" data-ph-ie-url="${esc(u.url)}" data-ph-ie-id="${esc(e.id)}">${esc(u.label || '链接')}</button>`).join('') : ''}
                      ${e.url ? `<button class="ph-btn sm ghost" type="button" data-ph-ie-url="${esc(e.url)}" data-ph-ie-id="${esc(e.id)}">${ICONS.ext}<span>页面</span></button>` : ''}
                      ${e.raw ? `<button class="ph-icon-btn" style="width:22px;height:22px" type="button" data-ph-ie-remove="${esc(e.id)}" title="从服务列表移除" aria-label="从服务列表移除">${ICONS.trash}</button>` : ''}
                    </div>
                  </div>`;
              }).join('')}
              ${extOnly.map((pt) => `
                <div class="ph-entry-item">
                  <div class="ph-entry-top">
                    <span class="ph-entry-name">${esc(pt.processName || '外部进程')}</span>
                    <span class="ph-state-label ext"><span class="ph-status-dot ext"></span>外部 :${pt.port}</span>
                  </div>
                  <div class="ph-entry-cmd" data-ph-copy-cmd="${esc(pt.commandLine || '')}" title="点击复制命令行">
                    <span class="ph-entry-cmd-text">${esc(pt.commandLine || '-')}</span>
                    <span class="ph-copy-ico" style="color:var(--text-dim);display:inline-flex">${ICONS.copy}</span>
                  </div>
                  <div class="ph-entry-foot">
                    <button class="ph-btn sm danger" type="button" data-ph-ie-kill-port="${pt.port}:${pt.pid}">${ICONS.warn}<span>结束外部进程</span></button>
                    <span class="ph-spacer"></span>
                    ${pt.url ? `<button class="ph-btn sm ghost" type="button" data-ph-ie-url="${esc(pt.url)}" data-ph-ie-id="">${ICONS.ext}<span>页面</span></button>` : ''}
                  </div>
                </div>`).join('')}
            </div>` : '<div class="ph-entry-empty">暂无启动项</div>'}
        </div>
        ${candidates.length ? `
          <div>
            <div class="ph-insp-section-title"><span>自动探测候选</span></div>
            <div class="ph-candidate-list">
              ${candidates.map((c, idx) => `
                <div class="ph-candidate-item">
                  <div style="min-width:0">
                    <div class="ph-candidate-cmd">${esc(c.command || c.cmd || '-')}</div>
                    <div class="ph-candidate-sub">${esc(c.name || '候选')} · ${esc(c.reason || '-')}</div>
                  </div>
                  <button class="ph-btn sm soft-accent" type="button" data-ph-insp-adopt="${idx}">收录</button>
                </div>`).join('')}
            </div>
          </div>` : ''}
      </div>
      <div class="ph-insp-log-box">
        <div class="ph-log-head">
          <span>实时日志${primary ? ' · ' + esc(primary.name) : ''}</span>
          <button class="ph-btn sm ghost" style="height:20px;padding:0 6px;font-size:11px" type="button" id="ph-insp-clear-log">清空</button>
        </div>
        <div id="ph-insp-log-lines" class="ph-log-lines">${renderLogLinesHtml(logs)}</div>
        <button id="ph-insp-scroll-bottom" class="ph-scroll-bottom-btn" type="button" hidden>回到底部</button>
      </div>`;

    $('ph-insp-close').onclick = () => { state.selectedId = null; renderProjects(); renderInspector(); };
    $('ph-insp-open-code').onclick = () => openProjectCode(p.path);
    $('ph-insp-copy').onclick = () => { void copyText(p.path, $('ph-insp-copy')); };
    $('ph-insp-note').onchange = async (ev) => {
      const target = ensurePersistedProject(p);
      target.note = ev.target.value;
      renderProjects();
      await saveHub();
    };
    $('ph-insp-cat').onchange = async (ev) => {
      const target = ensurePersistedProject(p);
      target.category = ev.target.value;
      renderFilters();
      renderGroups();
      renderProjects();
      await saveHub();
    };
    el.querySelectorAll('[data-ph-toggle-group]').forEach((b) => {
      b.onclick = async () => {
        const g = state.hub.groups.find((x) => x.id === b.dataset.phToggleGroup);
        if (!g) return;
        const idx = g.members.indexOf(p.id);
        if (idx >= 0) g.members.splice(idx, 1);
        else g.members.push(p.id);
        renderGroups();
        renderInspector();
        await saveHub();
      };
    });
    const newGrpBtn = $('ph-group-new-btn');
    if (newGrpBtn) {
      newGrpBtn.onclick = async () => {
        const name = (typeof window.prompt === 'function' ? window.prompt('输入新项目组名称') : '') || '';
        const trimmed = name.trim();
        if (!trimmed) return;
        state.hub.groups.push({ id: `grp-${Date.now()}`, name: trimmed, members: [p.id] });
        renderGroups();
        renderInspector();
        await saveHub();
      };
    }
    $('ph-insp-ai').onclick = () => { void openAiModal(p); };
    $('ph-insp-clear-log').onclick = async () => {
      if (!primary) return;
      state.logsByEntryId[primary.id] = [];
      if (L() && typeof L().clearLogs === 'function') { try { await L().clearLogs(primary.id); } catch {} }
      renderInspector();
    };
    el.querySelectorAll('[data-ph-copy-cmd]').forEach((box) => {
      box.onclick = () => { void copyText(box.dataset.phCopyCmd, box.querySelector('.ph-copy-ico')); };
    });
    el.querySelectorAll('[data-ph-ie-start]').forEach((b) => {
      b.onclick = () => { const e = findEntryById(b.dataset.phIeStart); if (e) void startEntry(e); };
    });
    el.querySelectorAll('[data-ph-ie-stop]').forEach((b) => {
      b.onclick = () => { const e = findEntryById(b.dataset.phIeStop); if (e) void stopOwnedEntry(e); };
    });
    el.querySelectorAll('[data-ph-ie-restart]').forEach((b) => {
      b.onclick = () => { const e = findEntryById(b.dataset.phIeRestart); if (e) void restartEntry(e); };
    });
    el.querySelectorAll('[data-ph-ie-remove]').forEach((b) => {
      b.onclick = async () => {
        if (!L() || typeof L().save !== 'function') return;
        const id = b.dataset.phIeRemove;
        const idx = state.launchCfg.entries.findIndex((x) => x.id === id);
        if (idx < 0) return;
        const prevCfg = { ...state.launchCfg, entries: [...state.launchCfg.entries], apiOrigins: [...state.launchCfg.apiOrigins] };
        const removed = prevCfg.entries[idx];
        const nextCfg = { ...prevCfg, entries: prevCfg.entries.filter((x) => x.id !== id) };
        try {
          const res = await L().save(nextCfg, prevCfg);
          if (res && res.ok === false) { showNotice(`移除失败：${res.error || '未知错误'}`, 'err'); return; }
          state.launchCfg = res && res.entries ? normalizeLaunchConfig(res) : nextCfg;
          renderHub();
          showNotice(`已移除 ${removed.name || removed.id}`, 'warn', async () => {
            const cur = { ...state.launchCfg, entries: [...state.launchCfg.entries], apiOrigins: [...state.launchCfg.apiOrigins] };
            const restored = [...cur.entries];
            restored.splice(Math.min(idx, restored.length), 0, removed);
            const saveRes = await L().save({ ...cur, entries: restored }, cur);
            if (saveRes && saveRes.ok !== false) {
              state.launchCfg = saveRes.entries ? normalizeLaunchConfig(saveRes) : { ...cur, entries: restored };
              renderHub();
            }
          });
        } catch (err) {
          showNotice(`移除失败：${err && err.message || err}`, 'err');
        }
      };
    });
    el.querySelectorAll('[data-ph-ie-kill-ext]').forEach((b) => {
      b.onclick = () => {
        const e = entries.find((x) => x.id === b.dataset.phIeKillExt);
        if (!e) return;
        state.modal = {
          type: 'confirm-kill',
          fromPorts: false,
          target: {
            pid: e.pid,
            creationTime: e.creationTime,
            port: e.port,
            processName: e.processName,
            commandLine: e.commandLine || e.command,
            cwd: e.cwd,
          },
        };
        renderModal();
      };
    });
    el.querySelectorAll('[data-ph-ie-kill-port]').forEach((b) => {
      b.onclick = () => {
        const [portStr, pidStr] = b.dataset.phIeKillPort.split(':');
        const pt = state.ports.find((x) => Number(x.port) === Number(portStr) && Number(x.pid) === Number(pidStr));
        if (!pt) return;
        state.modal = {
          type: 'confirm-kill',
          fromPorts: false,
          target: {
            pid: pt.pid,
            creationTime: pt.creationTime || '',
            port: pt.port,
            processName: pt.processName || '',
            commandLine: pt.commandLine || '',
            cwd: pt.cwd || p.path,
          },
        };
        renderModal();
      };
    });
    el.querySelectorAll('[data-ph-ie-url]').forEach((b) => {
      b.onclick = () => {
        const entry = b.dataset.phIeId ? state.launchCfg.entries.find((e) => e.id === b.dataset.phIeId) : null;
        openExternalUrl(entry, b.dataset.phIeUrl);
      };
    });
    el.querySelectorAll('[data-ph-insp-adopt]').forEach((b) => {
      b.onclick = () => { void adoptCandidate(p, Number(b.dataset.phInspAdopt)); };
    });

    wireNonStealingLog('ph-insp-log-lines', 'ph-insp-scroll-bottom', 'inspLogPinned');
  }

  function renderHub() {
    buildShell();
    renderFilters();
    renderGroups();
    renderProjects();
    renderInspector();
    updateStripBadge();
  }

  function activeCodeEntry() {
    const pNorm = normPath(state.activeProjectPath);
    if (!pNorm) return null;
    const project = state.hub.projects.find((p) => normPath(p.path) === pNorm);
    const matching = project
      ? entriesForProject(project)
      : state.launchCfg.entries.filter((e) => normPath(e.cwd) === pNorm).map((e) => decorateEntry(e, null));
    if (matching.length) {
      const running = matching.find((e) => e.status === 'running');
      return running || matching[0];
    }
    const pt = state.ports.find((x) => normPath(x.cwd) === pNorm || (project && x.projectId === project.id));
    if (pt) {
      return {
        raw: null,
        id: `ext:${pt.port}:${pt.pid}`,
        name: pt.processName || '外部进程',
        command: pt.commandLine || '',
        cwd: pt.cwd || state.activeProjectPath,
        port: Number(pt.port || 0),
        url: pt.url || (pt.port ? `http://127.0.0.1:${pt.port}` : ''),
        status: 'running',
        ownership: 'external',
        pid: pt.pid,
        processName: pt.processName || '',
        commandLine: pt.commandLine || '',
        creationTime: pt.creationTime || '',
        canStop: false,
      };
    }
    return null;
  }

  function renderTopbarService() {
    const anchor = $('ph-topbar-service');
    if (!anchor) return;
    if (state.visible) { anchor.hidden = true; anchor.innerHTML = ''; return; }
    const e = activeCodeEntry();
    if (!e) { anchor.hidden = true; anchor.innerHTML = ''; return; }
    anchor.hidden = false;

    const isExt = e.status === 'running' && e.ownership === 'external';
    const stKey = e.status === 'running' ? (isExt ? 'ext' : 'run') : e.status === 'starting' ? 'starting' : e.status === 'exited' ? 'err' : '';
    const pillLabel = e.status === 'running'
      ? (e.port ? `:${e.port}${isExt ? ' 外部' : ''}` : '运行中')
      : e.status === 'starting' ? '启动中' : e.status === 'exited' ? '异常退出' : '未启动';

    anchor.innerHTML = `
      <button id="ph-svc-pill-btn" class="ph-svc-pill-btn ${stKey}" type="button" aria-expanded="${state.svcPopoverOpen}" aria-haspopup="menu">
        <span class="ph-status-dot ${stKey || 'idle'}"></span>
        <span>${esc(pillLabel)}</span>
      </button>
      ${state.svcPopoverOpen ? `
        <div id="ph-svc-popover" class="ph-svc-popover" role="menu">
          <div class="ph-pop-head">
            <div class="ph-pop-title">
              <span>${esc(e.name)}</span>
              <span class="ph-state-label ${stKey || 'idle'}">${e.status === 'running' ? (isExt ? '外部' : '托管') : esc(pillLabel)}</span>
            </div>
            <div class="ph-pop-sub" title="${esc(e.command)}">${esc(e.command || '-')}</div>
          </div>
          ${e.url ? `<button class="ph-pop-item" type="button" data-ph-pop="open">${ICONS.ext}<span>打开页面</span></button>` : ''}
          ${e.raw ? `<button class="ph-pop-item" type="button" data-ph-pop="log">${ICONS.term}<span>${state.codeLogOpen ? '隐藏日志' : '显示日志'}</span></button>` : ''}
          <div class="ph-pop-sep"></div>
          ${e.status === 'running' && !isExt
            ? `<button class="ph-pop-item" type="button" data-ph-pop="restart">${ICONS.restart}<span>重启服务</span></button>
               <button class="ph-pop-item danger" type="button" data-ph-pop="stop">${ICONS.stop}<span>停止服务</span></button>`
            : isExt
            ? `<button class="ph-pop-item" type="button" data-ph-pop="ports">${ICONS.port}<span>管理外部进程</span></button>`
            : `<button class="ph-pop-item success" type="button" data-ph-pop="start">${ICONS.play}<span>${e.status === 'exited' ? '重试启动' : '启动服务'}</span></button>`}
        </div>` : ''}`;

    $('ph-svc-pill-btn').onclick = (ev) => {
      ev.stopPropagation();
      state.svcPopoverOpen = !state.svcPopoverOpen;
      renderTopbarService();
    };
    anchor.querySelectorAll('[data-ph-pop]').forEach((b) => {
      b.onclick = async (ev) => {
        ev.stopPropagation();
        const act = b.dataset.phPop;
        state.svcPopoverOpen = false;
        if (act === 'open') { openExternalUrl(e.raw, e.url); renderTopbarService(); return; }
        if (act === 'log') {
          state.codeLogOpen = !state.codeLogOpen;
          if (state.codeLogOpen && e.raw) await refreshLogsFor(e.id);
          renderTopbarService();
          renderCodeLogDrawer();
          syncPolling();
          return;
        }
        if (act === 'start') { await startEntry(e); return; }
        if (act === 'stop') { await stopOwnedEntry(e); return; }
        if (act === 'restart') { await restartEntry(e); return; }
        if (act === 'ports') { renderTopbarService(); await openPortsModal(); }
      };
    });
  }

  function renderCodeLogDrawer() {
    const drawer = $('ph-code-log-drawer');
    if (!drawer) return;
    if (state.visible || !state.codeLogOpen) {
      drawer.hidden = true;
      drawer.innerHTML = '';
      return;
    }
    const e = activeCodeEntry();
    if (!e || !e.raw) {
      drawer.hidden = true;
      drawer.innerHTML = '';
      return;
    }
    drawer.hidden = false;
    const isOwnedRun = e.status === 'running' && e.ownership === 'owned';
    const logs = state.logsByEntryId[e.id] || [];
    drawer.innerHTML = `
      <div class="ph-log-head">
        <span>${esc(e.name)}${e.port ? ' :' + e.port : ''}</span>
        <div class="ph-log-head-actions">
          <button class="ph-btn sm ghost" style="height:22px;padding:0 7px;font-size:11px" type="button" id="ph-cl-clear">清空</button>
          ${isOwnedRun
            ? `<button class="ph-btn sm ghost" style="height:22px;padding:0 7px;font-size:11px" type="button" id="ph-cl-restart">${ICONS.restart}<span>重启</span></button>
               <button class="ph-btn sm danger" style="height:22px;padding:0 7px;font-size:11px" type="button" id="ph-cl-stop">${ICONS.stop}<span>停止</span></button>`
            : ''}
          <button class="ph-icon-btn" style="width:22px;height:22px" type="button" id="ph-cl-close" aria-label="收起日志">${ICONS.close}</button>
        </div>
      </div>
      <div id="ph-code-log-lines" class="ph-log-lines">${renderLogLinesHtml(logs)}</div>
      <button id="ph-code-scroll-bottom" class="ph-scroll-bottom-btn" type="button" hidden>回到底部</button>`;

    $('ph-cl-clear').onclick = async () => {
      state.logsByEntryId[e.id] = [];
      if (L() && typeof L().clearLogs === 'function') { try { await L().clearLogs(e.id); } catch {} }
      renderCodeLogDrawer();
    };
    const rst = $('ph-cl-restart');
    if (rst) rst.onclick = () => { void restartEntry(e); };
    const stp = $('ph-cl-stop');
    if (stp) stp.onclick = () => { void stopOwnedEntry(e); };
    $('ph-cl-close').onclick = () => {
      state.codeLogOpen = false;
      renderCodeLogDrawer();
      renderTopbarService();
      syncPolling();
    };
    wireNonStealingLog('ph-code-log-lines', 'ph-code-scroll-bottom', 'codeLogPinned');
  }

  function renderModal() {
    ensureOverlays();
    const root = $('ph-modal-root');
    if (!root) return;
    const m = state.modal;
    if (!m) { root.hidden = true; root.innerHTML = ''; return; }
    root.hidden = false;

    if (m.type === 'ports') {
      const allPorts = state.ports;
      const isDevPort = (pt) => Boolean(pt && (pt.projectId || pt.entryId || DEV_PROCESS_RE.test(String(pt.processName || '').trim())));
      const list = state.showAllPorts ? allPorts : allPorts.filter(isDevPort);
      root.innerHTML = `
        <div class="ph-modal" role="dialog" aria-modal="true" aria-label="端口监控">
          <div class="ph-modal-head">
            <h2>端口监控 <span class="ph-count-label">${list.length}${!state.showAllPorts && allPorts.length > list.length ? ' / ' + allPorts.length : ''} 项</span></h2>
            <button id="ph-m-close" class="ph-icon-btn" type="button" aria-label="关闭">${ICONS.close}</button>
          </div>
          <div class="ph-modal-body">
            ${state.portsLoading
              ? '<div class="ph-empty-box" style="padding:24px">正在检测活动端口…</div>'
              : state.portsError
              ? `<div class="ph-empty-box" style="padding:24px"><div>${esc(state.portsError)}</div><button id="ph-m-retry-ports" class="ph-btn sm" type="button">重试</button></div>`
              : list.length
              ? `<div class="ph-port-table">
                  <div class="ph-port-row head">
                    <span>端口</span><span>项目</span><span>进程</span><span>来源</span><span style="text-align:right">操作</span>
                  </div>
                  ${list.map((pt, idx) => `
                    <div class="ph-port-row">
                      <span class="ph-port-num">:${pt.port}</span>
                      <span class="ph-port-proj" title="${esc(pt.projectName || '-')}">${esc(pt.projectName || '-')}</span>
                      <span class="ph-port-proc" title="${esc(pt.commandLine || '')}">PID ${pt.pid} · ${esc(pt.processName || '-')}</span>
                      <span class="ph-state-label ${pt.ownership === 'external' ? 'ext' : 'run'}">${pt.ownership === 'external' ? '外部' : '托管'}</span>
                      <span class="ph-port-acts">
                        ${pt.url ? `<button class="ph-btn sm ghost" type="button" data-ph-port-open="${esc(pt.url)}">打开</button>` : ''}
                        ${pt.ownership === 'external'
                          ? `<button class="ph-btn sm danger" type="button" data-ph-port-kill="${idx}">结束进程</button>`
                          : `<button class="ph-btn sm danger" type="button" data-ph-port-stop="${esc(pt.entryId || '')}">停止</button>`}
                      </span>
                    </div>`).join('')}
                </div>`
              : '<div class="ph-empty-box" style="padding:24px">暂无活动开发端口</div>'}
          </div>
          <div class="ph-modal-foot">
            ${allPorts.length > 0 ? `<button id="ph-m-toggle-ports" class="ph-btn ghost" type="button">${state.showAllPorts ? '仅看开发端口' : `显示全部 (${allPorts.length})`}</button><span class="ph-spacer"></span>` : ''}
            <button id="ph-m-refresh-ports" class="ph-btn ghost" type="button">${ICONS.restart}<span>刷新</span></button>
            <button id="ph-m-done" class="ph-btn" type="button">关闭</button>
          </div>
        </div>`;

      $('ph-m-close').onclick = () => { state.modal = null; renderModal(); };
      $('ph-m-done').onclick = () => { state.modal = null; renderModal(); };
      const tog = $('ph-m-toggle-ports');
      if (tog) tog.onclick = () => { state.showAllPorts = !state.showAllPorts; renderModal(); };
      const ref = $('ph-m-refresh-ports');
      if (ref) ref.onclick = () => { void openPortsModal(); };
      const rty = $('ph-m-retry-ports');
      if (rty) rty.onclick = () => { void openPortsModal(); };
      root.querySelectorAll('[data-ph-port-open]').forEach((b) => {
        b.onclick = () => { openExternalUrl(null, b.dataset.phPortOpen); state.modal = null; renderModal(); };
      });
      root.querySelectorAll('[data-ph-port-stop]').forEach((b) => {
        b.onclick = async () => {
          const e = findEntryById(b.dataset.phPortStop);
          if (e) await stopOwnedEntry(e);
          if (state.modal && state.modal.type === 'ports') renderModal();
        };
      });
      root.querySelectorAll('[data-ph-port-kill]').forEach((b) => {
        b.onclick = () => {
          const pt = list[Number(b.dataset.phPortKill)];
          if (!pt) return;
          state.modal = {
            type: 'confirm-kill',
            fromPorts: true,
            target: {
              pid: pt.pid,
              creationTime: pt.creationTime || '',
              port: pt.port,
              processName: pt.processName || '',
              commandLine: pt.commandLine || '',
              cwd: pt.cwd || '',
            },
          };
          renderModal();
        };
      });
      return;
    }

    if (m.type === 'confirm-kill') {
      const t = m.target || {};
      root.innerHTML = `
        <div class="ph-modal ph-modal-480" role="dialog" aria-modal="true" aria-label="确认强行结束外部进程">
          <div class="ph-modal-head">
            <h2 class="danger">${ICONS.warn}<span>确认强行结束外部进程</span></h2>
            <button id="ph-m-close" class="ph-icon-btn" type="button" aria-label="关闭">${ICONS.close}</button>
          </div>
          <div class="ph-modal-body">
            <div class="ph-warn-banner">${ICONS.warn}<span>该进程非 KiraKira 启动，请核对以下进程信息后操作</span></div>
            <div class="ph-kv-panel">
              <span class="ph-kv-k">PID</span><span class="ph-kv-v">${esc(t.pid ?? '-')}</span>
              <span class="ph-kv-k">进程名</span><span class="ph-kv-v">${esc(t.processName || '-')}</span>
              <span class="ph-kv-k">监听端口</span><span class="ph-kv-v">${t.port ? ':' + t.port : '-'}</span>
              <span class="ph-kv-k">完整命令行</span><span class="ph-kv-v">${esc(t.commandLine || '-')}</span>
              <span class="ph-kv-k">工作目录</span><span class="ph-kv-v">${esc(t.cwd || '-')}</span>
            </div>
            <div class="ph-consequence-note">将终止目标进程及其子进程，未保存的运行状态会丢失。</div>
          </div>
          <div class="ph-modal-foot">
            ${m.fromPorts ? `<button id="ph-m-back" class="ph-btn ghost" type="button">${ICONS.back}<span>返回列表</span></button><span class="ph-spacer"></span>` : ''}
            <button id="ph-m-cancel" class="ph-btn ghost" type="button">取消</button>
            <button id="ph-m-ok" class="ph-btn danger-solid" type="button" ${state.killBusy ? 'disabled' : ''}>${state.killBusy ? '结束中…' : '确认强行结束'}</button>
          </div>
        </div>`;

      $('ph-m-close').onclick = () => { state.modal = null; renderModal(); };
      $('ph-m-cancel').onclick = () => closeModalBack();
      const back = $('ph-m-back');
      if (back) back.onclick = () => { state.modal = { type: 'ports' }; renderModal(); };
      $('ph-m-ok').onclick = async () => {
        if (state.killBusy || !PH() || typeof PH().killExternal !== 'function') return;
        state.killBusy = true;
        renderModal();
        try {
          const res = await PH().killExternal({
            pid: t.pid,
            creationTime: t.creationTime,
            port: t.port,
          });
          if (res && res.ok === false) {
            showNotice(`结束外部进程失败：${res.error || res.errorCode || '未知错误'}`, 'err');
          } else {
            await Promise.all([refreshPorts(), refreshLaunchState()]);
            state.modal = m.fromPorts ? { type: 'ports' } : null;
            if (state.visible) renderHub();
            renderTopbarService();
          }
        } catch (err) {
          showNotice(`结束外部进程失败：${err && err.message || err}`, 'err');
        } finally {
          state.killBusy = false;
          renderModal();
        }
      };
      return;
    }

    if (m.type === 'add-service') {
      root.innerHTML = `
        <div class="ph-modal ph-modal-480" role="dialog" aria-modal="true" aria-label="添加服务">
          <div class="ph-modal-head">
            <h2>添加服务</h2>
            <button id="ph-m-close" class="ph-icon-btn" type="button" aria-label="关闭">${ICONS.close}</button>
          </div>
          <div class="ph-modal-body">
            <div class="ph-kv-panel" style="grid-template-columns:72px 1fr;align-items:center">
              <span class="ph-kv-k">名称</span><input id="ph-add-name" class="ph-input" type="text" placeholder="例如：管理端开发服务">
              <span class="ph-kv-k">工作目录</span><input id="ph-add-cwd" class="ph-input" type="text" value="${esc(state.activeProjectPath || '')}" placeholder="绝对路径">
              <span class="ph-kv-k">启动命令</span><input id="ph-add-cmd" class="ph-input" type="text" placeholder="例如：pnpm dev">
              <span class="ph-kv-k">端口</span><input id="ph-add-port" class="ph-input" type="number" min="0" max="65535" placeholder="可选，如 5173">
              <span class="ph-kv-k">访问地址</span><input id="ph-add-url" class="ph-input" type="text" placeholder="可选，如 http://127.0.0.1:5173">
              <span class="ph-kv-k">分类</span><input id="ph-add-cat" class="ph-input" type="text" placeholder="可选，如 自研工具">
            </div>
          </div>
          <div class="ph-modal-foot">
            <button id="ph-m-cancel" class="ph-btn ghost" type="button">取消</button>
            <button id="ph-m-ok" class="ph-btn primary" type="button">保存</button>
          </div>
        </div>`;
      $('ph-m-close').onclick = () => { state.modal = null; renderModal(); };
      $('ph-m-cancel').onclick = () => { state.modal = null; renderModal(); };
      $('ph-m-ok').onclick = async () => {
        if (!L() || typeof L().save !== 'function') return;
        const name = ($('ph-add-name').value || '').trim();
        const cwd = ($('ph-add-cwd').value || '').trim();
        const command = ($('ph-add-cmd').value || '').trim();
        if (!name || !cwd || !command) { showNotice('请填写名称、工作目录和启动命令', 'warn'); return; }
        const portNum = Number($('ph-add-port').value || 0);
        const openUrl = ($('ph-add-url').value || '').trim();
        const category = ($('ph-add-cat').value || '').trim();
        const prevCfg = { ...state.launchCfg, entries: [...state.launchCfg.entries], apiOrigins: [...state.launchCfg.apiOrigins] };
        const entry = {
          id: `svc-${Date.now()}`,
          name, cwd, command,
          ...(portNum >= 1 && portNum <= 65535 ? { port: portNum } : {}),
          ...(openUrl ? { openUrl } : {}),
          ...(category ? { category } : {}),
        };
        const nextCfg = { ...prevCfg, entries: [...prevCfg.entries, entry] };
        try {
          const res = await L().save(nextCfg, prevCfg);
          if (res && res.ok === false) { showNotice(`保存失败：${res.error || '未知错误'}`, 'err'); return; }
          state.launchCfg = res && res.entries ? normalizeLaunchConfig(res) : nextCfg;
          state.modal = null;
          await refreshLaunchState();
          renderModal();
          renderHub();
        } catch (err) {
          showNotice(`保存失败：${err && err.message || err}`, 'err');
        }
      };
      return;
    }

    if (m.type === 'scan-settings') {
      const rulesStr = Array.isArray(state.hub.excludeRules) ? state.hub.excludeRules.join(', ') : '';
      root.innerHTML = `
        <div class="ph-modal ph-modal-440" role="dialog" aria-modal="true" aria-label="扫描目录设置">
          <div class="ph-modal-head">
            <h2>扫描目录设置</h2>
            <button id="ph-m-close" class="ph-icon-btn" type="button" aria-label="关闭">${ICONS.close}</button>
          </div>
          <div class="ph-modal-body">
            ${state.hub.scanRoots.length ? `
              <div class="ph-root-list">
                ${state.hub.scanRoots.map((r, i) => `
                  <div class="ph-root-row">
                    <span class="ph-root-path" title="${esc(r)}">${esc(r)}</span>
                    <button class="ph-icon-btn" type="button" data-ph-rm-root="${i}" title="移除目录" aria-label="移除目录">${ICONS.trash}</button>
                  </div>`).join('')}
              </div>` : '<div class="ph-empty-box" style="padding:18px">暂未添加扫描根目录</div>'}
            <div class="ph-root-add-row">
              <input id="ph-scan-root-input" class="ph-input" type="text" placeholder="添加代码根目录，如 D:\\workspace">
              <button id="ph-scan-root-add" class="ph-btn" type="button">添加</button>
            </div>
            <div class="ph-meta-kv-inline">
              <span>最大深度</span>
              <select id="ph-scan-depth-sel" class="ph-sort-select">
                <option value="2" ${Number(state.hub.maxDepth) === 2 ? 'selected' : ''}>2 层</option>
                <option value="3" ${Number(state.hub.maxDepth) !== 2 ? 'selected' : ''}>3 层</option>
              </select>
            </div>
            <label class="ph-meta-kv-inline" style="cursor:pointer">
              <span>关闭窗口后后台保留运行</span>
              <input id="ph-keep-toggle" type="checkbox" ${state.launchCfg.keepOnExit ? 'checked' : ''}>
            </label>
            <details class="ph-exclude-details">
              <summary>${ICONS.chev}<span>排除规则</span></summary>
              <input id="ph-exclude-input" class="ph-input" type="text" value="${esc(rulesStr)}" aria-label="排除目录">
            </details>
          </div>
          <div class="ph-modal-foot">
            <button id="ph-m-done" class="ph-btn primary" type="button">完成</button>
          </div>
        </div>`;

      $('ph-m-close').onclick = () => { state.modal = null; renderModal(); };
      $('ph-m-done').onclick = () => { state.modal = null; renderModal(); };
      $('ph-scan-depth-sel').onchange = async (ev) => {
        state.hub.maxDepth = Number(ev.target.value) || 3;
        await saveHub();
      };
      const keepToggle = $('ph-keep-toggle');
      if (keepToggle) {
        keepToggle.onchange = async (ev) => {
          const val = !!ev.target.checked;
          if (L() && typeof L().setKeep === 'function') {
            try { await L().setKeep(val); state.launchCfg.keepOnExit = val; } catch (err) {
              ev.target.checked = !val;
              showNotice(`更新后台保留设置失败：${err && err.message || err}`, 'err');
            }
          }
        };
      }
      $('ph-exclude-input').onchange = async (ev) => {
        state.hub.excludeRules = String(ev.target.value || '').split(',').map((s) => s.trim()).filter(Boolean);
        await saveHub();
      };
      $('ph-scan-root-add').onclick = async () => {
        const val = ($('ph-scan-root-input').value || '').trim();
        if (!val) return;
        if (!state.hub.scanRoots.includes(val)) {
          state.hub.scanRoots.push(val);
          await saveHub();
        }
        renderModal();
      };
      root.querySelectorAll('[data-ph-rm-root]').forEach((b) => {
        b.onclick = async () => {
          const idx = Number(b.dataset.phRmRoot);
          const removed = state.hub.scanRoots.splice(idx, 1)[0];
          renderModal();
          await saveHub();
          showNotice(`已移除 ${removed}`, 'warn', async () => {
            state.hub.scanRoots.splice(idx, 0, removed);
            await saveHub();
            if (state.modal && state.modal.type === 'scan-settings') renderModal();
          });
        };
      });
      return;
    }

    if (m.type === 'ai') {
      const p = state.hub.projects.find((x) => x.id === m.projectId);
      if (!p) { state.modal = null; renderModal(); return; }
      const s = state.aiResult;
      root.innerHTML = `
        <div class="ph-modal ph-modal-480" role="dialog" aria-modal="true" aria-label="AI 识别启动方式">
          <div class="ph-modal-head">
            <h2>${ICONS.spark}<span>AI 识别 · ${esc(p.name)}</span></h2>
            <button id="ph-m-close" class="ph-icon-btn" type="button" aria-label="关闭">${ICONS.close}</button>
          </div>
          <div class="ph-modal-body">
            ${state.aiLoading
              ? '<div class="ph-empty-box" style="padding:22px">正在分析项目配置与文档…</div>'
              : state.aiError
              ? `<div class="ph-empty-box" style="padding:22px"><div>${esc(state.aiError)}</div><button id="ph-ai-retry" class="ph-btn sm" type="button">重试</button></div>`
              : s
              ? `<div class="ph-ai-source-note">${ICONS.check}<span>${esc(s.source || '自动识别')}</span></div>
                 <div class="ph-kv-panel">
                   <span class="ph-kv-k">启动名称</span><span class="ph-kv-v">${esc(s.name || '-')}</span>
                   <span class="ph-kv-k">工作目录</span><span class="ph-kv-v">${esc(p.path)}</span>
                   <span class="ph-kv-k">启动命令</span><span class="ph-kv-v">${esc(s.command || '-')}</span>
                   <span class="ph-kv-k">端口</span><span class="ph-kv-v">${s.port || '-'}</span>
                   <span class="ph-kv-k">地址</span><span class="ph-kv-v">${esc(s.openUrl || '-')}</span>
                 </div>`
              : ''}
          </div>
          <div class="ph-modal-foot">
            <button id="ph-m-cancel" class="ph-btn ghost" type="button">取消</button>
            ${s && !state.aiLoading ? '<button id="ph-m-ok" class="ph-btn primary" type="button">确认收录</button>' : ''}
          </div>
        </div>`;

      $('ph-m-close').onclick = () => { state.modal = null; renderModal(); };
      $('ph-m-cancel').onclick = () => { state.modal = null; renderModal(); };
      const retry = $('ph-ai-retry');
      if (retry) retry.onclick = () => { void openAiModal(p); };
      const okBtn = $('ph-m-ok');
      if (okBtn && s) {
        okBtn.onclick = async () => {
          if (!L() || typeof L().save !== 'function') return;
          const prevCfg = { ...state.launchCfg, entries: [...state.launchCfg.entries], apiOrigins: [...state.launchCfg.apiOrigins] };
          const newEntry = {
            id: `${p.id}-ai-${Date.now()}`,
            name: s.name || p.name,
            command: s.command || '',
            cwd: p.path,
            port: Number(s.port || 0) || undefined,
            openUrl: s.openUrl || (s.port ? `http://127.0.0.1:${s.port}` : undefined),
          };
          const nextCfg = {
            apiOrigins: prevCfg.apiOrigins,
            entries: [...prevCfg.entries, newEntry],
            keepOnExit: prevCfg.keepOnExit,
          };
          try {
            const res = await L().save(nextCfg, prevCfg);
            if (res && res.ok === false) {
              showNotice(`收录启动项失败：${res.error || '未知错误'}`, 'err');
              return;
            }
            state.launchCfg = res && res.entries ? normalizeLaunchConfig(res) : nextCfg;
            state.modal = null;
            state.selectedId = p.id;
            await refreshLaunchState();
            renderModal();
            if (state.visible) renderHub();
            renderTopbarService();
          } catch (err) {
            showNotice(`收录启动项失败：${err && err.message || err}`, 'err');
          }
        };
      }
    }
  }

  function syncPolling() {
    const shouldPoll = state.visible || (!state.visible && state.codeLogOpen);
    if (!shouldPoll) {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      return;
    }
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      if (state.visible) {
        await Promise.all([refreshLaunchState(), refreshPorts()]);
        const p = state.selectedId ? findProjectById(state.selectedId) : null;
        const primary = p ? entriesForProject(p)[0] : null;
        if (primary) await refreshLogsFor(primary.id);
        renderFilters();
        renderGroups();
        renderProjects();
        if (p) renderInspector();
      } else if (state.codeLogOpen) {
        await refreshLaunchState();
        const e = activeCodeEntry();
        if (e && e.raw) await refreshLogsFor(e.id);
        renderTopbarService();
        renderCodeLogDrawer();
      }
    }, 2500);
  }

  function bindGlobalListeners() {
    if (listenersBound || typeof window === 'undefined') return;
    listenersBound = true;

    window.addEventListener('click', (ev) => {
      const anchor = $('ph-topbar-service');
      if (state.svcPopoverOpen && anchor && !anchor.contains(ev.target)) {
        state.svcPopoverOpen = false;
        renderTopbarService();
      }
    });

    window.addEventListener('keydown', (ev) => {
      const tag = document.activeElement && document.activeElement.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (ev.key === 'Escape') {
        if (state.modal) {
          ev.preventDefault();
          closeModalBack();
          return;
        }
        if (state.svcPopoverOpen) {
          ev.preventDefault();
          state.svcPopoverOpen = false;
          renderTopbarService();
          return;
        }
        if (state.visible && state.selectedId) {
          ev.preventDefault();
          state.selectedId = null;
          renderProjects();
          renderInspector();
          return;
        }
        if (state.visible && state.query) {
          ev.preventDefault();
          state.query = '';
          const inp = $('ph-search');
          if (inp) inp.value = '';
          const cb = $('ph-search-clear');
          if (cb) cb.hidden = true;
          renderGroups();
          renderProjects();
          return;
        }
        return;
      }
      if (!state.visible || state.modal || inInput) return;
      if (ev.key === '/') {
        const inp = $('ph-search');
        if (inp) { ev.preventDefault(); inp.focus(); }
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && String(ev.key || '').toLowerCase() === 'r') {
        ev.preventDefault();
        void runScan();
        return;
      }
      const vis = visibleProjects();
      if (!vis.length) return;
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        const idx = vis.findIndex((p) => p.id === state.kbId);
        const next = ev.key === 'ArrowDown'
          ? (idx < 0 ? 0 : Math.min(vis.length - 1, idx + 1))
          : (idx < 0 ? vis.length - 1 : Math.max(0, idx - 1));
        state.kbId = vis[next].id;
        renderProjects();
      } else if (ev.key === 'Enter' && state.kbId) {
        if (state.selectedId === state.kbId) {
          const p = findProjectById(state.kbId);
          if (p && p.path) openProjectCode(p.path);
        } else {
          state.selectedId = state.kbId;
          state.inspLogPinned = true;
          renderProjects();
          renderInspector();
        }
      }
    });
  }

  function init() {
    if (state.inited) return;
    state.inited = true;
    ensureOverlays();
    buildShell();
    bindGlobalListeners();
    if (L() && typeof L().onChanged === 'function' && !unsubLaunchChanged) {
      unsubLaunchChanged = L().onChanged(async () => {
        await Promise.all([refreshLaunchState(), refreshPorts()]);
        if (state.visible) renderHub();
        renderTopbarService();
        renderCodeLogDrawer();
      });
    }
    void loadAllData().then(() => {
      updateStripBadge();
      if (state.visible) renderHub();
      renderTopbarService();
    });
  }

  async function show() {
    init();
    const wasVisible = state.visible;
    state.visible = true;
    state.svcPopoverOpen = false;
    const main = $('project-hub-main');
    if (main) main.classList.remove('hidden');
    if (!wasVisible) {
      renderHub();
      renderTopbarService();
      renderCodeLogDrawer();
      syncPolling();
      await loadAllData();
      if (state.visible) renderHub();
    }
  }

  function hide() {
    state.visible = false;
    const main = $('project-hub-main');
    if (main) main.classList.add('hidden');
    renderTopbarService();
    renderCodeLogDrawer();
    syncPolling();
  }

  async function refresh() {
    await loadAllData();
    if (state.visible) renderHub();
    renderTopbarService();
    renderCodeLogDrawer();
  }

  function syncActiveProject(projectPath) {
    const next = String(projectPath || '');
    if (next === state.activeProjectPath) return;
    state.activeProjectPath = next;
    state.svcPopoverOpen = false;
    renderTopbarService();
    renderCodeLogDrawer();
  }

  return {
    init,
    show,
    hide,
    refresh,
    syncActiveProject,
    openPortsModal,
    openScanSettings: () => { init(); state.modal = { type: 'scan-settings' }; renderModal(); },
    getState: () => state,
  };
})();

if (typeof window !== 'undefined') window.ProjectHub = ProjectHub;
