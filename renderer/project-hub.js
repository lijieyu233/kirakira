// project-hub.js — KiraKira 项目与服务（v5 极简双栏 + 卡片总览）
// 遵循 docs/UI设计规范.md：零硬编码色值、克制反馈、稳定排序、单层弹窗、防挤占日志区
const ProjectHub = (() => {
  const PH = () => (typeof window !== 'undefined' && window.myIDE && window.myIDE.projectHub) || null;
  const L = () => (typeof window !== 'undefined' && window.myIDE && window.myIDE.launch) || null;
  const APP = () => (typeof window !== 'undefined' && window.App) || null;
  const $ = (id) => (typeof document !== 'undefined' && document ? document.getElementById(id) : null);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  const LAYOUT_KEY = 'myide-ph-layout';
  const DEV_PROCESS_RE = /^(node|npm|pnpm|yarn|bun|deno|python|python3|pythonw|uvicorn|gunicorn|cargo|rustc|go|java|javaw|ruby|php|nginx|caddy|postgres|redis-server|mysqld|mongod|wsl|dotnet|electron|vite|esbuild|ssh)(\.exe)?$/i;

  const ICONS = {
    search: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7.2" cy="7.2" r="4.5"/><path d="M10.7 10.7L13.5 13.5"/></svg>',
    play: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.6l7.5 4.4L5 12.4z" fill="currentColor" stroke="none"/></svg>',
    stop: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.2" fill="currentColor" stroke="none"/></svg>',
    restart: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M12.6 8A4.6 4.6 0 1 1 11.2 4.7"/><path d="M12.8 2.8v2.4h-2.4"/></svg>',
    code: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.6 5L2.6 8l3 3M10.4 5l3 3-3 3M9 3.6L7 12.4"/></svg>',
    ext: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 3.5H4a1.5 1.5 0 0 0-1.5 1.5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5V9"/><path d="M9.5 2.5h4v4M13.3 2.7L7.5 8.5"/></svg>',
    term: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.8L6.6 8 3 11.2M8 11.5h5"/></svg>',
    port: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.2 8h2.6l1.8-4 2.3 8 1.8-4h3.1"/></svg>',
    folder: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.2A1.2 1.2 0 0 1 3.7 3h3l1.3 1.4h4.3a1.2 1.2 0 0 1 1.2 1.2v6.2a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2z"/></svg>',
    copy: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.2" y="5.2" width="7.6" height="7.6" rx="1.2"/><path d="M3.2 10.8V4.2a1 1 0 0 1 1-1h6.6"/></svg>',
    check: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.2l3.1 3.1 6.5-6.6"/></svg>',
    close: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/></svg>',
    plus: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>',
    warn: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.4l6.1 10.8H1.9z"/><path d="M8 6.4v3.1M8 11.4v.1"/></svg>',
    trash: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 4.5h9.6M6 4.5V3.2h4v1.3M4.8 4.5l.6 8.3h5.2l.6-8.3"/></svg>',
    edit: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.2 2.8l2 2L5.5 12.5H3.5v-2z"/></svg>',
    spark: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l1.3 4.2L13.5 7.5 9.3 8.8 8 13l-1.3-4.2L2.5 7.5l4.2-1.3z"/></svg>',
    refresh: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M12.6 8A4.6 4.6 0 1 1 11.2 4.7"/><path d="M12.8 2.8v2.4h-2.4"/></svg>',
    back: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M10.2 3.6L5.8 8l4.4 4.4"/></svg>',
    chevDown: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 6.2L8 10l3.8-3.8"/></svg>',
    arrowDown: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.2v9.4M4.4 9.2L8 12.8l3.6-3.6"/></svg>',
    listIcon: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 4.2h10.4M2.8 8h10.4M2.8 11.8h10.4"/></svg>',
    gridIcon: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="4.6" height="4.6" rx="1"/><rect x="8.9" y="2.5" width="4.6" height="4.6" rx="1"/><rect x="2.5" y="8.9" width="4.6" height="4.6" rx="1"/><rect x="8.9" y="8.9" width="4.6" height="4.6" rx="1"/></svg>',
    expand: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9"/></svg>',
    shrink: '<svg class="ic ph-ic-sm" viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 6.5h-4v-4M9.5 6.5L14 2M2.5 9.5h4v4M6.5 9.5L2 14"/></svg>',
  };

  function readSavedLayout() {
    try {
      const v = typeof localStorage !== 'undefined' ? localStorage.getItem(LAYOUT_KEY) : '';
      return v === 'cards' ? 'cards' : 'list';
    } catch { return 'list'; }
  }

  const state = {
    inited: false,
    shellBuilt: false,
    visible: false,
    loading: false,
    loadError: '',
    scanning: false,
    layoutMode: readSavedLayout(), // 'list' | 'cards'
    drawerOpen: false,
    drawerExpanded: false,
    scope: 'all', // 'all' | 'running' | 'groups'
    query: '',
    selectedId: null,
    selectedEntryId: null,
    kbId: null,
    collapsedGroups: new Set(),
    editingNote: false,
    urlMenuOpen: false,
    logFilter: '',
    logPinned: true,
    codeLogOpen: false,
    codeLogPinned: true,
    svcPopoverOpen: false,
    activeProjectPath: '',
    copyFeedback: null,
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
    launchVersion: undefined,
    launchStatus: {},
    ports: [],
    logsByEntryId: {},
    pendingStarts: new Set(),
    orderIds: [],
    modal: null,
    showAllPorts: false,
    portsQuery: '',
    portsLoading: false,
    portsError: '',
    killBusy: false,
    aiLoadingFor: null,
    aiResultByProj: {},
    aiErrorByProj: {},
  };

  let pollTimer = null;
  let toastTimer = null;
  let copyTimer = null;
  let unsubLaunchChanged = null;
  let listenersBound = false;

  const normPath = (p) => String(p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const baseNameOfPath = (p) => {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    const parts = clean.split(/[\\/]/).filter(Boolean);
    return parts.at(-1) || clean;
  };
  const isDevPort = (pt) => Boolean(pt && (pt.projectId || pt.entryId || DEV_PROCESS_RE.test(String(pt.processName || '').trim())));

  function formatLogTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function parseLogEntry(rawText, stream) {
    const s = String(rawText || '');
    const m = s.match(/^\s*\[?(WARNING|SUCCESS|ERROR|FATAL|INFO|WARN|ERR|OK)\b\]?:?\s*(.*)$/i);
    let lvl = '';
    let lvlCls = '';
    let text = s;
    if (m) {
      const tag = m[1].toUpperCase();
      lvl = tag === 'WARNING' ? 'WARN' : tag === 'SUCCESS' ? 'OK' : tag === 'ERROR' ? 'ERR' : tag;
      lvlCls = lvl === 'WARN' ? 'warn' : (lvl === 'ERR' || lvl === 'FATAL') ? 'err' : lvl === 'OK' ? 'ok' : 'info';
      text = m[2] || s;
    } else if (/\b(warn|warning|deprecated)\b/i.test(s)) {
      lvl = 'WARN';
      lvlCls = 'warn';
    } else if (/\b(error|exception|traceback|failed|fatal|err!)\b/i.test(s) || stream === 'stderr') {
      lvl = stream === 'stderr' && !/\b(error|exception|traceback|failed|fatal)\b/i.test(s) ? 'ERR' : 'ERR';
      lvlCls = 'err';
    } else if (/\b(ready in|listening on|started|uptime|application startup complete|local:\s*https?:)\b/i.test(s)) {
      lvl = 'OK';
      lvlCls = 'ok';
    } else {
      lvl = '';
      lvlCls = '';
    }
    const isGenuineErr = lvlCls === 'err' && !/\b(warn|warning)\b/i.test(s);
    return { lvl, lvlCls, text, cls: isGenuineErr ? 'stderr' : '' };
  }

  function linkifyLogText(text) {
    return esc(text).replace(/(https?:\/\/(?:&amp;|[^\s&<>"')])+)/g, (u) => (
      `<a class="ph-log-link" href="#" data-ph-open-url="${u}">${u}</a>`
    ));
  }

  function normalizeLogs(raw) {
    if (!raw) return [];
    const list = Array.isArray(raw)
      ? raw
      : (Array.isArray(raw.records) && raw.records.length ? raw.records : (Array.isArray(raw.lines) ? raw.lines : []));
    return list.map((item) => {
      if (typeof item === 'string') {
        const parsed = parseLogEntry(item, '');
        return { ts: '', ...parsed };
      }
      const rawText = String(item && (item.text != null ? item.text : item.line != null ? item.line : item.message != null ? item.message : ''));
      const stream = String((item && item.stream) || '');
      const parsed = parseLogEntry(rawText, stream);
      return { ts: formatLogTime(item && (item.ts || item.time || item.at)), ...parsed };
    });
  }

  function normalizeLaunchConfig(raw) {
    const cfg = raw && typeof raw === 'object' ? (raw.config && typeof raw.config === 'object' ? raw.config : raw) : {};
    const entries = Array.isArray(cfg.entries) ? cfg.entries.filter((e) => e && typeof e === 'object') : [];
    const apiOrigins = Array.isArray(cfg.apiOrigins) ? cfg.apiOrigins : [];
    const keepOnExit = cfg.keepOnExit !== false;
    return { version: raw && raw.version !== undefined ? raw.version : cfg.version, config: { apiOrigins, entries, keepOnExit } };
  }

  function normalizeLaunchStatus(raw) {
    if (!raw) return {};
    if (Array.isArray(raw)) {
      const out = {};
      for (const item of raw) {
        if (item && typeof item === 'object' && item.id) out[item.id] = item;
      }
      return out;
    }
    if (raw.statuses && typeof raw.statuses === 'object') return raw.statuses;
    return typeof raw === 'object' ? raw : {};
  }

  function ensureOverlays() {
    if (typeof document === 'undefined' || !document.body) return;
    if (!$('ph-modal-root')) {
      const m = document.createElement('div');
      m.id = 'ph-modal-root';
      m.hidden = true;
      m.setAttribute('role', 'dialog');
      m.setAttribute('aria-modal', 'true');
      m.addEventListener('click', (ev) => {
        if (ev.target === m) closeModal();
      });
      document.body.appendChild(m);
    }
    if (!$('ph-toast-wrap')) {
      const t = document.createElement('div');
      t.id = 'ph-toast-wrap';
      t.hidden = true;
      t.setAttribute('aria-live', 'polite');
      document.body.appendChild(t);
    }
    if (!$('ph-code-log-drawer')) {
      const d = document.createElement('div');
      d.id = 'ph-code-log-drawer';
      d.hidden = true;
      document.body.appendChild(d);
    }
  }

  function showToast(text, tone = 'warn', undoFn = null) {
    ensureOverlays();
    const wrap = $('ph-toast-wrap');
    if (!wrap) return;
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    wrap.hidden = false;
    wrap.innerHTML = `<div class="ph-toast ${tone === 'err' ? 'err' : tone === 'warn' ? 'warn' : ''}">
      <span>${esc(text)}</span>
      ${undoFn ? '<button type="button" class="ph-toast-undo" id="ph-toast-undo-btn">撤销</button>' : ''}
    </div>`;
    if (undoFn) {
      $('ph-toast-undo-btn')?.addEventListener('click', async () => {
        if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
        wrap.hidden = true;
        wrap.innerHTML = '';
        await undoFn();
      });
    }
    toastTimer = setTimeout(() => {
      wrap.hidden = true;
      wrap.innerHTML = '';
    }, undoFn ? 5200 : 4000);
  }

  function flashCopy(key, text) {
    try { if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(String(text || '')); } catch {}
    state.copyFeedback = key;
    if (copyTimer) clearTimeout(copyTimer);
    renderMain();
    copyTimer = setTimeout(() => {
      if (state.copyFeedback === key) {
        state.copyFeedback = null;
        renderMain();
      }
    }, 1200);
  }

  function entryUrl(entry) {
    if (!entry) return '';
    if (entry.openUrl) return String(entry.openUrl).trim();
    if (entry.url) return String(entry.url).trim();
    if (Number(entry.port) > 0) return `http://127.0.0.1:${Number(entry.port)}`;
    return '';
  }

  function entryExtraUrls(entry) {
    if (!entry || !Array.isArray(entry.extraUrls)) return [];
    return entry.extraUrls
      .map((u) => {
        if (typeof u === 'string') return { label: u.replace(/^https?:\/\/[^/]+/, '') || u, url: u };
        if (u && typeof u === 'object' && u.url) return { label: String(u.label || u.url), url: String(u.url) };
        return null;
      })
      .filter(Boolean);
  }

  function openExternalUrl(entry, url) {
    const target = String(url || entryUrl(entry) || '').trim();
    if (!target) return;
    if (L() && typeof L().openUrl === 'function') {
      L().openUrl(target);
      return;
    }
    try { window.open(target, '_blank', 'noopener'); } catch {}
  }

  /* ---------- Unified Project Data Layer ---------- */
  function hubMatchesLaunchEntry(project, entry) {
    if (!project || !entry) return false;
    if (entry.projectId && entry.projectId === project.id) return true;
    const pNorm = normPath(project.path);
    const cNorm = normPath(entry.cwd);
    if (!pNorm || !cNorm) return false;
    return cNorm === pNorm || cNorm.startsWith(pNorm + '/');
  }

  function getAllProjects() {
    const hubProjects = Array.isArray(state.hub.projects) ? state.hub.projects : [];
    const seenPaths = new Set(hubProjects.map((p) => normPath(p.path)).filter(Boolean));
    const result = [...hubProjects];

    // 1. Merge unmatched launch.json entries (keep note empty, never dump raw command!)
    const unmatchedByKey = new Map();
    for (const entry of state.launchCfg.entries) {
      if (!entry || !entry.id) continue;
      if (hubProjects.some((p) => hubMatchesLaunchEntry(p, entry))) continue;
      const cNorm = normPath(entry.cwd);
      const key = cNorm || `entry:${entry.id}`;
      if (!unmatchedByKey.has(key)) unmatchedByKey.set(key, []);
      unmatchedByKey.get(key).push(entry);
    }
    for (const [key, list] of unmatchedByKey.entries()) {
      const first = list[0];
      const cwd = first.cwd || '';
      const cNorm = normPath(cwd);
      if (cNorm) seenPaths.add(cNorm);
      result.push({
        id: `launch:${key}`,
        name: list.length === 1 ? (first.name || baseNameOfPath(cwd) || '未命名服务') : (baseNameOfPath(cwd) || first.name || '未命名服务'),
        path: cwd,
        note: '',
        category: String(first.category || '').trim() || '独立服务',
        stacks: [],
        candidates: [],
        isFromLaunchOnly: true,
        launchEntryIds: list.map((e) => e.id),
      });
    }

    // 2. Auto-surface already-opened KiraKira dev projects
    const openPaths = (APP() && typeof APP().getDevProjects === 'function') ? (APP().getDevProjects() || []) : [];
    for (const rawPath of openPaths) {
      const pNorm = normPath(rawPath);
      if (!pNorm || seenPaths.has(pNorm)) continue;
      seenPaths.add(pNorm);
      result.push({
        id: `open:${pNorm}`,
        name: baseNameOfPath(rawPath),
        path: rawPath,
        note: '当前已打开项目',
        category: '已打开',
        stacks: [],
        candidates: [],
        isFromOpenProject: true,
      });
    }

    return result;
  }

  function findProjectById(id) {
    if (!id) return null;
    return getAllProjects().find((p) => p.id === id) || null;
  }

  function ensurePersistedProject(project) {
    if (!project) return null;
    const existing = state.hub.projects.find((p) => p.id === project.id || (project.path && normPath(p.path) === normPath(project.path)));
    if (existing) return existing;
    const promoted = {
      id: project.id.startsWith('open:') ? `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` : project.id,
      name: project.name,
      path: project.path || '',
      note: project.isFromOpenProject ? '' : (project.note || ''),
      category: project.category || '',
      stacks: Array.isArray(project.stacks) ? [...project.stacks] : [],
      candidates: Array.isArray(project.candidates) ? [...project.candidates] : [],
    };
    state.hub.projects.push(promoted);
    return promoted;
  }

  function portRecordForEntry(entry, project) {
    const port = Number(entry && entry.port) || 0;
    if (!port) return null;
    return state.ports.find((pt) => Number(pt.port) === port) || null;
  }

  function decorateEntry(entry, project) {
    const st = (state.launchStatus && state.launchStatus[entry.id]) || {};
    const pr = portRecordForEntry(entry, project);
    const isPending = state.pendingStarts.has(entry.id);
    const isAlive = Boolean(st.alive || st.running || st.status === 'running');
    const rawStatus = String(st.status || (isAlive ? 'running' : 'stopped'));
    let status = 'stopped';
    let ownership = 'none';
    if (isPending || rawStatus === 'starting') {
      status = 'starting';
      ownership = 'owned';
    } else if (isAlive) {
      status = 'running';
      const extFlag = st.ownership === 'external' || st.by === 'port' || st.canStop === false;
      ownership = extFlag ? 'external' : 'owned';
    } else if (pr) {
      status = 'running';
      ownership = pr.ownership === 'owned' ? 'owned' : 'external';
    } else if (rawStatus === 'exited' || rawStatus === 'error' || rawStatus === 'failed') {
      status = 'exited';
      ownership = 'owned';
    }

    return {
      raw: entry,
      id: entry.id,
      name: entry.name || '未命名服务',
      command: entry.command || entry.cmd || '',
      cwd: entry.cwd || (project && project.path) || '',
      port: Number(entry.port || (pr && pr.port) || 0),
      url: entryUrl(entry),
      extraUrls: entryExtraUrls(entry),
      readiness: entry.readiness || 'port',
      autoOpen: Boolean(entry.autoOpen),
      status,
      ownership,
      pid: st.pid || (pr && pr.pid) || 0,
      processName: st.processName || (pr && pr.processName) || '',
      commandLine: st.commandLine || (pr && pr.commandLine) || entry.command || entry.cmd || '',
      creationTime: st.creationTime || (pr && pr.creationTime) || '',
      exitCode: st.exitCode,
      canStop: status === 'running' && ownership === 'owned',
    };
  }

  function entriesForProject(project) {
    if (!project) return [];
    if (project.isFromLaunchOnly && Array.isArray(project.launchEntryIds)) {
      const idSet = new Set(project.launchEntryIds);
      return state.launchCfg.entries.filter((e) => idSet.has(e.id)).map((e) => decorateEntry(e, project));
    }
    return state.launchCfg.entries
      .filter((e) => e && hubMatchesLaunchEntry(project, e))
      .map((e) => decorateEntry(e, project));
  }

  function externalOnlyPortsForProject(project) {
    if (!project || !project.path) return [];
    const pNorm = normPath(project.path);
    const managedPorts = new Set(entriesForProject(project).map((e) => Number(e.port)).filter(Boolean));
    return state.ports.filter((pt) => {
      if (managedPorts.has(Number(pt.port))) return false;
      return pt.projectId === project.id || (pt.cwd && normPath(pt.cwd) === pNorm);
    });
  }

  function projectStatus(project) {
    const entries = entriesForProject(project);
    const extPorts = externalOnlyPortsForProject(project);
    if (entries.some((e) => e.status === 'exited')) {
      const hit = entries.find((e) => e.status === 'exited');
      return { key: 'err', label: '异常退出', port: hit.port, entry: hit, entries };
    }
    if (entries.some((e) => e.status === 'starting')) {
      const hit = entries.find((e) => e.status === 'starting');
      return { key: 'starting', label: '启动中', port: hit.port, entry: hit, entries };
    }
    const ownedRun = entries.find((e) => e.status === 'running' && e.ownership === 'owned');
    if (ownedRun) {
      return { key: 'run', label: ownedRun.port ? `运行中 · :${ownedRun.port}` : '运行中', port: ownedRun.port, entry: ownedRun, entries };
    }
    const extRun = entries.find((e) => e.status === 'running' && e.ownership === 'external');
    if (extRun) {
      return { key: 'ext', label: extRun.port ? `外部 :${extRun.port}` : '外部运行', port: extRun.port, entry: extRun, entries };
    }
    if (extPorts.length) {
      const pt = extPorts[0];
      return { key: 'ext', label: `外部 :${pt.port}`, port: Number(pt.port), entry: null, extPort: pt, entries };
    }
    if (!entries.length) {
      return { key: 'unconfigured', label: '未配置启动', port: 0, entry: null, entries };
    }
    return { key: 'idle', label: entries[0].port ? `未运行 · :${entries[0].port}` : '未运行', port: entries[0].port, entry: entries[0], entries };
  }

  function runningCount() {
    let n = 0;
    const seenPorts = new Set();
    for (const e of state.launchCfg.entries) {
      if (!e || !e.id) continue;
      const d = decorateEntry(e, null);
      if (d.status === 'running' || d.status === 'starting') {
        n += 1;
        if (d.port) seenPorts.add(d.port);
      }
    }
    for (const p of getAllProjects()) {
      for (const pt of externalOnlyPortsForProject(p)) {
        const pn = Number(pt.port) || 0;
        if (pn && !seenPorts.has(pn)) {
          n += 1;
          seenPorts.add(pn);
        }
      }
    }
    return n;
  }

  function shortCwdLabel(cwd) {
    const clean = String(cwd || '').trim().replace(/[\\/]+$/, '');
    if (!clean) return '';
    const parts = clean.split(/[\\/]/).filter(Boolean);
    if (parts.length <= 2) return parts.join('\\');
    return parts.slice(-2).join('\\');
  }

  function projectSubtitle(p, st) {
    if (!p) return '';
    if (p.note) return String(p.note).trim();
    const stackText = Array.isArray(p.stacks) && p.stacks.length ? p.stacks[0] : '';
    if (st && st.key === 'unconfigured') return `${stackText ? `${stackText} · ` : ''}未配置启动`;
    if (st && st.key === 'ext') return '外部进程占用';
    if (stackText) return stackText;
    const cat = String(p.category || '').trim();
    if (cat) return cat;
    const primaryCwd = (st && st.entry && st.entry.cwd) || p.path || '';
    return shortCwdLabel(primaryCwd) || '';
  }

  function updateStripBadge() {
    const n = runningCount();
    const badge = $('ph-strip-badge');
    if (badge) {
      badge.textContent = String(n);
      badge.hidden = n <= 0;
    }
    const sb = $('ph-sb-running');
    if (sb) {
      sb.hidden = n <= 0;
      if (n > 0) {
        sb.innerHTML = `<span class="ph-sb-running-dot" aria-hidden="true"></span><span>${n} 个服务运行中</span>`;
      } else {
        sb.innerHTML = '';
      }
    }
  }

  function recomputeOrder() {
    const all = getAllProjects();
    const rank = { err: 0, run: 1, ext: 2, starting: 3, idle: 4, unconfigured: 5 };
    all.sort((a, b) => {
      const ra = rank[projectStatus(a).key] ?? 9;
      const rb = rank[projectStatus(b).key] ?? 9;
      if (ra !== rb) return ra - rb;
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
    });
    state.orderIds = all.map((p) => p.id);
  }

  function orderedProjects() {
    const byId = new Map(getAllProjects().map((p) => [p.id, p]));
    const out = [];
    for (const id of state.orderIds) {
      const p = byId.get(id);
      if (p) { out.push(p); byId.delete(id); }
    }
    for (const p of byId.values()) out.push(p);
    return out;
  }

  function visibleProjects() {
    const q = state.query.trim().toLowerCase();
    return orderedProjects().filter((p) => {
      const st = projectStatus(p);
      if (state.scope === 'running' && st.key !== 'run' && st.key !== 'ext' && st.key !== 'starting') return false;
      if (!q) return true;
      const hay = [
        p.name, p.note, p.path, ...(Array.isArray(p.stacks) ? p.stacks : []),
        ...st.entries.flatMap((e) => [e.name, e.command, String(e.port || '')]),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  function findEntryById(entryId) {
    const raw = state.launchCfg.entries.find((e) => e && e.id === entryId);
    if (!raw) return null;
    const project = getAllProjects().find((p) => hubMatchesLaunchEntry(p, raw) || (p.launchEntryIds && p.launchEntryIds.includes(entryId))) || null;
    return { project, entry: decorateEntry(raw, project) };
  }

  function groupMembers(group) {
    if (!group) return [];
    const seen = new Set();
    const out = [];
    if (Array.isArray(group.entryIds)) {
      for (const id of group.entryIds) {
        const hit = findEntryById(id);
        if (hit && !seen.has(hit.entry.id)) { seen.add(hit.entry.id); out.push(hit); }
      }
    }
    if (Array.isArray(group.members)) {
      for (const pid of group.members) {
        const proj = findProjectById(pid);
        if (!proj) continue;
        for (const e of entriesForProject(proj)) {
          if (!seen.has(e.id)) { seen.add(e.id); out.push({ project: proj, entry: e }); }
        }
      }
    }
    return out;
  }

  /* ---------- IPC Sync ---------- */
  async function saveHub() {
    if (!PH() || typeof PH().save !== 'function') return;
    try {
      const payload = { ...state.hub, updatedAt: Date.now() };
      const res = await PH().save(payload);
      if (res && res.ok === false) showToast(res.error || '保存项目台账失败', 'err');
    } catch (err) {
      showToast(`保存失败：${err && err.message || err}`, 'err');
    }
  }

  async function saveLaunchConfig(nextCfg) {
    if (!L() || typeof L().save !== 'function') return false;
    try {
      const res = await L().save(nextCfg, state.launchVersion);
      if (res && res.ok === false) {
        showToast(res.error || '保存服务配置失败', 'err');
        return false;
      }
      const norm = normalizeLaunchConfig(res && res.config ? res : nextCfg);
      state.launchCfg = norm.config;
      if (norm.version !== undefined) state.launchVersion = norm.version;
      return true;
    } catch (err) {
      showToast(`保存服务配置失败：${err && err.message || err}`, 'err');
      return false;
    }
  }

  async function refreshLaunchState() {
    if (!L()) return;
    try {
      if (typeof L().config === 'function') {
        const raw = await L().config();
        const norm = normalizeLaunchConfig(raw);
        state.launchCfg = norm.config;
        if (norm.version !== undefined) state.launchVersion = norm.version;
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
  }

  async function refreshPorts() {
    if (!PH() || typeof PH().ports !== 'function') return;
    state.portsLoading = true;
    state.portsError = '';
    try {
      const res = await PH().ports();
      if (Array.isArray(res)) state.ports = res;
      else if (res && Array.isArray(res.ports)) state.ports = res.ports;
      else if (res && res.ok === false) state.portsError = res.error || '读取端口失败';
    } catch (err) {
      state.portsError = String(err && err.message || err);
    } finally {
      state.portsLoading = false;
    }
  }

  async function refreshLogsFor(entryId) {
    if (!entryId || !L() || typeof L().logs !== 'function') return;
    try {
      const raw = await L().logs(entryId);
      state.logsByEntryId[entryId] = normalizeLogs(raw);
    } catch {}
  }

  async function loadAllData() {
    state.loading = true;
    state.loadError = '';
    try {
      const jobs = [refreshLaunchState(), refreshPorts()];
      if (PH() && typeof PH().load === 'function') {
        jobs.push(PH().load().then((res) => {
          const data = res && res.data ? res.data : (res && typeof res === 'object' ? res : null);
          if (data) {
            state.hub = {
              version: Number(data.version || 1),
              scanRoots: Array.isArray(data.scanRoots) ? data.scanRoots : [],
              maxDepth: Number(data.maxDepth || 3),
              excludeRules: Array.isArray(data.excludeRules) ? data.excludeRules : ['node_modules', '.git', 'target', '.venv', 'dist'],
              projects: Array.isArray(data.projects) ? data.projects : [],
              groups: Array.isArray(data.groups) ? data.groups : [],
              updatedAt: Number(data.updatedAt || 0),
            };
          }
        }).catch((err) => { state.loadError = String(err && err.message || err); }));
      }
      await Promise.all(jobs);
      recomputeOrder();
      if (!findProjectById(state.selectedId)) {
        const first = orderedProjects()[0];
        state.selectedId = first ? first.id : null;
      }
      const p = findProjectById(state.selectedId);
      const entries = p ? entriesForProject(p) : [];
      if (!entries.some((x) => x.id === state.selectedEntryId)) {
        state.selectedEntryId = entries[0] ? entries[0].id : null;
      }
      if (state.selectedEntryId) {
        await refreshLogsFor(state.selectedEntryId);
      }
    } finally {
      state.loading = false;
    }
    updateStripBadge();
    renderAll();
    syncPolling();
  }

  /* ---------- Service Controls (Silent Routine Success) ---------- */
  async function startEntry(entry) {
    if (!entry || !entry.raw || !L() || typeof L().start !== 'function') return;
    if (entry.status === 'running' && entry.ownership === 'external') {
      openPortsModal();
      return;
    }
    state.pendingStarts.add(entry.id);
    renderAll();
    try {
      const res = await L().start(entry.raw);
      if (res && res.ok === false) showToast(res.error || `启动「${entry.name}」失败`, 'err');
      await refreshLaunchState();
      await refreshPorts();
      await refreshLogsFor(entry.id);
    } catch (err) {
      showToast(`启动「${entry.name}」失败：${err && err.message || err}`, 'err');
    } finally {
      state.pendingStarts.delete(entry.id);
      updateStripBadge();
      renderAll();
      syncPolling();
    }
  }

  async function stopOwnedEntry(entry) {
    if (!entry || !entry.raw || entry.ownership === 'external' || !L() || typeof L().stop !== 'function') return false;
    try {
      const res = await L().stop(entry.raw);
      if (res && res.ok === false) {
        showToast(res.error || `停止「${entry.name}」失败`, 'err');
        return false;
      }
      await refreshLaunchState();
      await refreshPorts();
      await refreshLogsFor(entry.id);
      updateStripBadge();
      renderAll();
      return true;
    } catch (err) {
      showToast(`停止「${entry.name}」失败：${err && err.message || err}`, 'err');
      return false;
    }
  }

  async function restartEntry(entry) {
    if (!entry || !entry.raw || entry.ownership === 'external' || !L()) return;
    if (typeof L().restart === 'function') {
      try {
        const res = await L().restart(entry.raw);
        if (res && res.ok === false) showToast(res.error || `重启「${entry.name}」失败`, 'err');
        await refreshLaunchState();
        await refreshPorts();
        await refreshLogsFor(entry.id);
        updateStripBadge();
        renderAll();
      } catch (err) {
        showToast(`重启失败：${err && err.message || err}`, 'err');
      }
      return;
    }
    await stopOwnedEntry(entry);
    await startEntry(entry);
  }

  async function startGroup(group) {
    const members = groupMembers(group);
    for (const m of members) {
      if (m.entry.status !== 'running') await startEntry(m.entry);
    }
  }

  async function stopGroup(group) {
    const members = groupMembers(group);
    let stopped = 0;
    let skipped = 0;
    for (const m of members) {
      if (m.entry.status !== 'running') continue;
      if (m.entry.ownership === 'external') {
        skipped += 1;
        continue;
      }
      const ok = await stopOwnedEntry(m.entry);
      if (ok) stopped += 1;
    }
    if (skipped > 0) {
      showToast(`已停止 ${stopped} 项，跳过 ${skipped} 项外部进程`, 'warn');
    }
  }

  async function adoptCandidate(project, idx, startNow = false) {
    const cands = Array.isArray(project.candidates) ? project.candidates : [];
    const cand = cands[idx];
    if (!cand) return;
    const persisted = ensurePersistedProject(project);
    const id = `ent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newEntry = {
      id,
      projectId: persisted.id,
      name: cand.label || cand.name || `${persisted.name}`,
      command: cand.command || cand.cmd || '',
      cwd: cand.cwd || persisted.path || '',
      port: Number(cand.port || 0),
      openUrl: cand.openUrl || (Number(cand.port) > 0 ? `http://127.0.0.1:${Number(cand.port)}` : ''),
      readiness: Number(cand.port) > 0 ? 'port' : 'none',
      autoOpen: false,
      extraUrls: [],
    };
    const nextCfg = { ...state.launchCfg, entries: [...state.launchCfg.entries, newEntry] };
    const saved = await saveLaunchConfig(nextCfg);
    if (!saved) return;
    await saveHub();
    state.selectedId = persisted.id;
    state.selectedEntryId = id;
    if (startNow) {
      await startEntry(decorateEntry(newEntry, persisted));
    } else {
      renderAll();
    }
  }

  async function runScan() {
    if (!PH() || typeof PH().scan !== 'function') return;
    if (!state.hub.scanRoots.length) {
      openRootsModal();
      return;
    }
    state.scanning = true;
    renderAll();
    try {
      const res = await PH().scan({
        roots: state.hub.scanRoots,
        maxDepth: state.hub.maxDepth || 3,
        excludeRules: state.hub.excludeRules,
      });
      const found = Array.isArray(res)
        ? res
        : (res && Array.isArray(res.projects)
          ? res.projects
          : (res && res.data && Array.isArray(res.data.projects) ? res.data.projects : null));
      if (found) {
        const prevByPath = new Map(state.hub.projects.map((p) => [normPath(p.path), p]));
        const merged = [];
        const seen = new Set();
        for (const p of found) {
          const k = normPath(p.path);
          if (!k || seen.has(k)) continue;
          seen.add(k);
          const old = prevByPath.get(k);
          merged.push({
            ...p,
            id: old ? old.id : (p.id || `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
            note: old && old.note ? old.note : (p.note || ''),
            category: old && old.category ? old.category : (p.category || ''),
          });
        }
        // Keep manually promoted projects that don't sit under scanRoots
        for (const old of state.hub.projects) {
          const k = normPath(old.path);
          if (k && !seen.has(k) && !state.hub.scanRoots.some((r) => k.startsWith(normPath(r) + '/'))) {
            merged.push(old);
          }
        }
        state.hub.projects = merged;
        await saveHub();
        recomputeOrder();
      } else if (res && res.ok === false) {
        showToast(res.error || '扫描失败', 'err');
      }
    } catch (err) {
      showToast(`扫描失败：${err && err.message || err}`, 'err');
    } finally {
      state.scanning = false;
      renderAll();
    }
  }

  async function pickFolderNative() {
    if (typeof window === 'undefined' || !window.myIDE || typeof window.myIDE.openFolder !== 'function') return '';
    try {
      const picked = await window.myIDE.openFolder('project-hub-dir');
      return picked ? String(picked).trim() : '';
    } catch { return ''; }
  }

  function groupOfEntry(entryId) {
    if (!entryId) return null;
    return state.hub.groups.find((g) => groupMembers(g).some((m) => m.entry.id === entryId)) || null;
  }

  function firstGroupMember() {
    for (const g of state.hub.groups) {
      const members = groupMembers(g);
      if (members.length) return members[0];
    }
    return null;
  }

  function ensureValidGroupSelection() {
    if (state.scope !== 'groups') return;
    if (state.selectedEntryId && groupOfEntry(state.selectedEntryId)) return;
    const first = firstGroupMember();
    if (first && first.project) {
      state.selectedId = first.project.id;
      state.selectedEntryId = first.entry.id;
    }
  }

  function selectProject(projId, opts = {}) {
    const p = findProjectById(projId);
    if (!p) return;
    state.selectedId = p.id;
    state.kbId = p.id;
    const entries = entriesForProject(p);
    state.selectedEntryId = opts.entryId || (entries[0] ? entries[0].id : null);
    state.editingNote = false;
    state.urlMenuOpen = false;
    state.logFilter = '';
    state.logPinned = true;
    if (opts.openList) {
      state.layoutMode = 'list';
      state.drawerOpen = false;
      state.drawerExpanded = false;
    } else if (opts.openDrawer) {
      state.drawerOpen = true;
    }
    if (state.layoutMode === 'cards') {
      renderNav();
      renderCardsGrid();
      renderCardDrawer();
    } else {
      renderAll();
    }
    if (state.selectedEntryId) {
      refreshLogsFor(state.selectedEntryId).then(() => {
        if (!state.visible) return;
        if (state.layoutMode === 'cards') renderCardDrawer();
        else renderMain();
      });
    }
    syncPolling();
  }

  function setLayoutMode(mode) {
    state.layoutMode = mode === 'cards' ? 'cards' : 'list';
    state.drawerOpen = false;
    state.drawerExpanded = false;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(LAYOUT_KEY, state.layoutMode); } catch {}
    state.urlMenuOpen = false;
    ensureValidGroupSelection();
    renderAll();
  }

  /* ---------- Build Shell ---------- */
  function buildShell() {
    const root = $('project-hub-main');
    if (!root) return;
    root.innerHTML = `
      <aside id="ph-nav-island" class="ph-nav-island" aria-label="项目列表">
        <div class="ph-nav-head">
          <div class="ph-nav-search-row">
            <div class="ph-search-box">
              ${ICONS.search}
              <input id="ph-search" class="ph-search-input" type="text" placeholder="搜索项目…" autocomplete="off">
              <span id="ph-search-kbd" class="ph-kbd-hint">/</span>
              <button id="ph-search-clear" class="ph-search-clear" type="button" title="清空搜索" aria-label="清空搜索" hidden>${ICONS.close}</button>
            </div>
            <div class="ph-view-switch" role="group" aria-label="视图切换">
              <button id="ph-mode-list" class="ph-view-switch-btn active" type="button" title="双栏列表" aria-label="双栏列表">${ICONS.listIcon}</button>
              <button id="ph-mode-cards" class="ph-view-switch-btn" type="button" title="卡片总览" aria-label="卡片总览">${ICONS.gridIcon}</button>
            </div>
          </div>
          <div class="ph-segmented" role="tablist" aria-label="列表筛选">
            <button class="ph-seg-btn active" type="button" role="tab" data-ph-scope="all">全部</button>
            <button class="ph-seg-btn" type="button" role="tab" data-ph-scope="running">运行中</button>
            <button class="ph-seg-btn" type="button" role="tab" data-ph-scope="groups">项目组</button>
          </div>
        </div>
        <div id="ph-nav-scroll" class="ph-nav-scroll"></div>
        <div class="ph-nav-footer">
          <button id="ph-btn-scan-settings" class="ph-nav-foot-btn" type="button" title="管理扫描目录与后台设置">${ICONS.folder}<span>添加目录</span></button>
          <button id="ph-btn-add-service" class="ph-nav-foot-btn" type="button" title="新建服务">${ICONS.plus}<span>新建服务</span></button>
        </div>
      </aside>
      <main id="ph-main-island" class="ph-main-island"></main>`;

    $('ph-search')?.addEventListener('input', (e) => {
      state.query = e.target.value;
      renderNav();
    });
    $('ph-search-clear')?.addEventListener('click', () => {
      state.query = '';
      const inp = $('ph-search');
      if (inp) { inp.value = ''; inp.focus(); }
      renderNav();
    });
    $('ph-mode-list')?.addEventListener('click', () => setLayoutMode('list'));
    $('ph-mode-cards')?.addEventListener('click', () => setLayoutMode('cards'));
    root.querySelectorAll('[data-ph-scope]').forEach((b) => {
      b.addEventListener('click', () => {
        state.scope = b.dataset.phScope;
        ensureValidGroupSelection();
        renderAll();
        if (state.scope === 'groups' && state.selectedEntryId) {
          refreshLogsFor(state.selectedEntryId).then(() => {
            if (state.visible && state.layoutMode === 'list') renderMain();
          });
        }
      });
    });
    $('ph-btn-scan-settings')?.addEventListener('click', openRootsModal);
    $('ph-btn-add-service')?.addEventListener('click', () => openNewServiceModal(null));
    state.shellBuilt = true;
  }

  /* ---------- Render Left Flat Unified List ---------- */
  function renderNav() {
    const navIsland = $('ph-nav-island');
    if (navIsland) navIsland.hidden = state.layoutMode === 'cards';
    $('ph-mode-list')?.classList.toggle('active', state.layoutMode === 'list');
    $('ph-mode-cards')?.classList.toggle('active', state.layoutMode === 'cards');

    const inp = $('ph-search');
    if (inp && inp.value !== state.query) inp.value = state.query;
    const kbd = $('ph-search-kbd');
    const clr = $('ph-search-clear');
    if (kbd) kbd.hidden = Boolean(state.query);
    if (clr) clr.hidden = !state.query;

    const root = $('project-hub-main');
    if (root) {
      root.querySelectorAll('[data-ph-scope]').forEach((b) => {
        b.classList.toggle('active', b.dataset.phScope === state.scope);
      });
    }

    const scroll = $('ph-nav-scroll');
    if (!scroll) return;
    const q = state.query.trim().toLowerCase();

    if (state.scope === 'groups') {
      const groups = state.hub.groups;
      let html = groups.map((g) => {
        const allMembers = groupMembers(g);
        const members = q ? allMembers.filter((m) => (
          String(g.name || '').toLowerCase().includes(q) ||
          groupMemberLabel(m).toLowerCase().includes(q) ||
          String(m.entry.command || '').toLowerCase().includes(q) ||
          String(m.entry.port || '').includes(q)
        )) : allMembers;
        if (q && !members.length && !String(g.name || '').toLowerCase().includes(q)) return '';
        const run = allMembers.filter((m) => m.entry.status === 'running' || m.entry.status === 'starting').length;
        const collapsed = state.collapsedGroups.has(g.id);
        return `<div class="ph-tree-group ${collapsed ? 'collapsed' : ''}">
          <div class="ph-tree-group-head" data-ph-toggle-grp="${esc(g.id)}">
            <span class="ph-tree-chev">${ICONS.chevDown}</span>
            <span class="ph-tree-group-name">${esc(g.name)}</span>
            <span class="ph-tree-group-cnt ph-tnum ${run > 0 ? 'run' : ''}">${run}/${allMembers.length}</span>
            <span class="ph-tree-group-acts">
              <button class="ph-tree-mini-btn play" type="button" data-ph-grp-start="${esc(g.id)}" title="全部启动" aria-label="全部启动">${ICONS.play}</button>
              <button class="ph-tree-mini-btn stop" type="button" data-ph-grp-stop="${esc(g.id)}" title="全部停止" aria-label="全部停止">${ICONS.stop}</button>
              <button class="ph-tree-mini-btn" type="button" data-ph-grp-edit="${esc(g.id)}" title="编辑项目组" aria-label="编辑项目组">${ICONS.edit}</button>
            </span>
          </div>
          <div class="ph-tree-children">
            ${members.length ? members.map((m) => {
              const isExt = m.entry.status === 'running' && m.entry.ownership === 'external';
              const cls = m.entry.status === 'running' ? (isExt ? 'ext' : 'run') : m.entry.status === 'exited' ? 'err' : 'idle';
              const active = state.selectedEntryId === m.entry.id;
              return `<div class="ph-tree-child ${active ? 'active' : ''}" role="button" tabindex="0" data-ph-pick-member="${esc(m.project ? m.project.id : '')}|${esc(m.entry.id)}">
                <span class="ph-status-dot ${cls}"></span>
                <span class="ph-tree-child-name">${esc(groupMemberLabel(m))}</span>
                ${m.entry.port ? `<span class="ph-nav-port ph-tnum ${cls}">:${m.entry.port}</span>` : ''}
              </div>`;
            }).join('') : '<div class="ph-tree-empty">暂无成员服务</div>'}
          </div>
        </div>`;
      }).filter(Boolean).join('');
      if (!groups.length || !html) {
        html = `<div class="ph-nav-empty">${q ? '没有匹配的项目组' : '暂无项目组'}</div>`;
      }
      html += `<button id="ph-btn-new-group" class="ph-new-group-btn" type="button">${ICONS.plus}<span>新建项目组</span></button>`;
      scroll.innerHTML = html;

      scroll.querySelectorAll('[data-ph-toggle-grp]').forEach((el) => {
        el.addEventListener('click', (ev) => {
          if (ev.target.closest('[data-ph-grp-start],[data-ph-grp-stop],[data-ph-grp-edit]')) return;
          const gid = el.dataset.phToggleGrp;
          if (state.collapsedGroups.has(gid)) state.collapsedGroups.delete(gid);
          else state.collapsedGroups.add(gid);
          renderNav();
        });
      });
      scroll.querySelectorAll('[data-ph-grp-start]').forEach((b) => b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const g = state.hub.groups.find((x) => x.id === b.dataset.phGrpStart);
        if (g) startGroup(g);
      }));
      scroll.querySelectorAll('[data-ph-grp-stop]').forEach((b) => b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const g = state.hub.groups.find((x) => x.id === b.dataset.phGrpStop);
        if (g) stopGroup(g);
      }));
      scroll.querySelectorAll('[data-ph-grp-edit]').forEach((b) => b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const g = state.hub.groups.find((x) => x.id === b.dataset.phGrpEdit);
        if (g) openGroupModal(g);
      }));
      scroll.querySelectorAll('[data-ph-pick-member]').forEach((el) => {
        const pick = () => {
          const [pid, eid] = el.dataset.phPickMember.split('|');
          const hit = findEntryById(eid);
          const targetPid = pid || (hit && hit.project && hit.project.id) || '';
          if (targetPid) selectProject(targetPid, { entryId: eid });
        };
        el.addEventListener('click', pick);
        el.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(); }
        });
      });
      $('ph-btn-new-group')?.addEventListener('click', () => openGroupModal(null));
      return;
    }

    const items = visibleProjects();
    if (!items.length) {
      const msg = state.scope === 'running' ? '当前没有运行中的服务' : (state.query ? '没有匹配的项目' : '尚未发现项目，可点击下方「添加目录」');
      scroll.innerHTML = `<div class="ph-nav-empty">
        <span>${msg}</span>
        ${state.query ? '<button id="ph-empty-clear-btn" class="ph-btn ph-btn-subtle ph-btn-sm" type="button">清空筛选</button>' : ''}
      </div>`;
      $('ph-empty-clear-btn')?.addEventListener('click', () => { state.query = ''; renderAll(); });
      return;
    }

    scroll.innerHTML = items.map((p) => {
      const st = projectStatus(p);
      const active = state.selectedId === p.id;
      const kb = state.kbId === p.id;
      const primary = st.entry;
      const runCnt = st.entries.filter((e) => e.status === 'running' || e.status === 'starting').length;
      const rightText = st.entries.length > 1 ? `${runCnt}/${st.entries.length}` : (st.port ? `:${st.port}` : '');
      const subLine = projectSubtitle(p, st);

      let quick = '';
      if (primary) {
        if (primary.status === 'running' && primary.ownership === 'owned') {
          quick = `<button class="ph-row-hover-act stop" type="button" data-ph-quick-stop="${esc(primary.id)}" title="停止">${ICONS.stop}</button>`;
        } else if (primary.status === 'running' && primary.ownership === 'external') {
          quick = `<button class="ph-row-hover-act view" type="button" data-ph-quick-view="${esc(p.id)}" title="查看外部进程">查看</button>`;
        } else {
          quick = `<button class="ph-row-hover-act play" type="button" data-ph-quick-start="${esc(primary.id)}" title="启动">${ICONS.play}</button>`;
        }
      }

      return `<div class="ph-nav-item ${active ? 'active' : ''} ${kb ? 'ph-kb-focus' : ''} ${st.key} ${primary ? 'has-quick' : ''}" role="button" tabindex="0" data-ph-nav-proj="${esc(p.id)}">
        <span class="ph-status-dot ${st.key}"></span>
        <span class="ph-nav-item-body">
          <span class="ph-nav-item-top">
            <span class="ph-nav-item-title">${esc(p.name)}</span>
            <span class="ph-nav-item-right">
              ${rightText ? `<span class="ph-nav-port ph-tnum">${esc(rightText)}</span>` : ''}
              ${quick}
            </span>
          </span>
          ${subLine ? `<span class="ph-nav-item-sub">${esc(subLine)}</span>` : ''}
        </span>
      </div>`;
    }).join('');

    scroll.querySelectorAll('[data-ph-nav-proj]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-ph-quick-start],[data-ph-quick-stop],[data-ph-quick-view]')) return;
        selectProject(el.dataset.phNavProj);
      });
      el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); selectProject(el.dataset.phNavProj); }
      });
    });
    scroll.querySelectorAll('[data-ph-quick-start]').forEach((b) => {
      b.addEventListener('click', (ev) => { ev.stopPropagation(); const hit = findEntryById(b.dataset.phQuickStart); if (hit) startEntry(hit.entry); });
    });
    scroll.querySelectorAll('[data-ph-quick-stop]').forEach((b) => {
      b.addEventListener('click', (ev) => { ev.stopPropagation(); const hit = findEntryById(b.dataset.phQuickStop); if (hit) stopOwnedEntry(hit.entry); });
    });
    scroll.querySelectorAll('[data-ph-quick-view]').forEach((b) => {
      b.addEventListener('click', (ev) => { ev.stopPropagation(); selectProject(b.dataset.phQuickView); });
    });
  }

  /* ---------- Render Main Island ---------- */
  function renderMain() {
    const host = $('ph-main-island');
    if (!host) return;
    if (state.layoutMode === 'cards') {
      renderCardsView(host);
      return;
    }
    const p = findProjectById(state.selectedId) || orderedProjects()[0] || null;
    if (!p) {
      host.innerHTML = `<div class="ph-console-empty">
        <span>还没有发现任何项目</span>
        <div style="display:flex;gap:8px">
          <button id="ph-empty-add-root" class="ph-btn ph-btn-primary" type="button">${ICONS.folder}<span>添加扫描目录</span></button>
          <button id="ph-empty-add-svc" class="ph-btn ph-btn-subtle" type="button">${ICONS.plus}<span>新建服务</span></button>
        </div>
      </div>`;
      $('ph-empty-add-root')?.addEventListener('click', openRootsModal);
      $('ph-empty-add-svc')?.addEventListener('click', () => openNewServiceModal(null));
      return;
    }
    state.selectedId = p.id;
    renderDetailInto(host, p, { isDrawer: false });
  }

  function renderLogLines(lines) {
    const q = state.logFilter.trim().toLowerCase();
    const filtered = q ? lines.filter((l) => String(l.text || '').toLowerCase().includes(q) || String(l.lvl || '').toLowerCase().includes(q)) : lines;
    if (!filtered.length) {
      return `<div class="ph-console-empty">${q ? '没有匹配筛选条件的日志' : '暂无日志输出，启动后将在这里实时显示。'}</div>`;
    }
    return filtered.map((l) => `<div class="ph-log-line ${l.cls || ''}">
      ${l.ts ? `<span class="ph-log-ts ph-tnum">${esc(l.ts)}</span>` : ''}
      ${l.lvl ? `<span class="ph-log-lvl ${l.lvlCls || ''}">${esc(l.lvl)}</span>` : ''}
      <span class="ph-log-msg">${linkifyLogText(l.text)}</span>
    </div>`).join('');
  }

  function wireNonStealingLog(boxId, backBtnId) {
    const box = $(boxId);
    const back = $(backBtnId);
    if (!box) return;
    if (state.logPinned) box.scrollTop = box.scrollHeight;
    box.addEventListener('click', (ev) => {
      const link = ev.target.closest('.ph-log-link[data-ph-open-url]');
      if (!link) return;
      ev.preventDefault();
      ev.stopPropagation();
      openExternalUrl(null, link.getAttribute('data-ph-open-url'));
    });
    box.addEventListener('scroll', () => {
      const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 28;
      state.logPinned = atBottom;
      if (back) back.hidden = atBottom;
    });
    back?.addEventListener('click', () => {
      state.logPinned = true;
      box.scrollTop = box.scrollHeight;
      back.hidden = true;
    });
  }

  function renderDetailInto(container, p, opts = {}) {
    if (!container || !p) return;
    const isDrawer = Boolean(opts.isDrawer);
    const st = projectStatus(p);
    const entry = st.entries.find((e) => e.id === state.selectedEntryId) || st.entries[0] || null;
    if (entry) state.selectedEntryId = entry.id;
    const isExt = entry ? (entry.status === 'running' && entry.ownership === 'external') : Boolean(st.extPort);
    const smCls = isDrawer ? ' ph-btn-sm' : '';
    const grpTag = (!isDrawer && state.scope === 'groups' && entry) ? groupOfEntry(entry.id) : null;

    let actions = '';
    if (entry) {
      if (entry.status === 'running' && entry.ownership === 'owned') {
        actions += `<button id="ph-act-stop" class="ph-btn ph-btn-danger-soft${smCls}" type="button">${ICONS.stop}<span>停止</span></button>`;
        actions += `<button id="ph-act-restart" class="ph-btn ph-btn-subtle${smCls}" type="button">${ICONS.restart}<span>重启</span></button>`;
      } else if (isExt) {
        actions += `<button id="ph-act-ports" class="ph-btn ph-btn-danger-soft${smCls}" type="button">${ICONS.port}<span>查看端口</span></button>`;
      } else {
        actions += `<button id="ph-act-start" class="ph-btn ph-btn-primary${smCls}" type="button">${ICONS.play}<span>${entry.status === 'exited' ? '重试启动' : '启动'}</span></button>`;
      }
      if (p.path) actions += `<button id="ph-act-code" class="ph-btn ph-btn-subtle${smCls}" type="button">${ICONS.code}<span>${isDrawer ? '代码' : '打开代码'}</span></button>`;
      if (entry.url) {
        if (entry.extraUrls.length) {
          actions += `<div class="ph-split-wrap">
            <button class="ph-btn ph-btn-subtle${smCls} ph-split-main" type="button" data-ph-open-url="${esc(entry.url)}">${ICONS.ext}<span>打开页面</span></button>
            <button id="ph-btn-url-menu" class="ph-split-arrow" type="button" title="更多地址">${ICONS.chevDown}</button>
            ${state.urlMenuOpen ? `<div class="ph-dropdown-menu">
              <button class="ph-menu-item" type="button" data-ph-open-url="${esc(entry.url)}"><span>主入口页面</span><span class="ph-menu-hint">${entry.port ? `:${entry.port}` : ''}</span></button>
              ${entry.extraUrls.map((u) => `<button class="ph-menu-item" type="button" data-ph-open-url="${esc(u.url)}"><span>${esc(u.label)}</span><span class="ph-menu-hint">${esc(u.url.replace(/^https?:\/\/[^/]+/, '') || '/')}</span></button>`).join('')}
            </div>` : ''}
          </div>`;
        } else {
          actions += `<button class="ph-btn ph-btn-subtle${smCls}" type="button" data-ph-open-url="${esc(entry.url)}">${ICONS.ext}<span>打开页面</span></button>`;
        }
      }
      actions += `<button id="ph-act-edit" class="ph-btn ph-btn-ghost${smCls}" type="button" title="编辑配置">${ICONS.edit}<span>编辑</span></button>`;
    } else if (p.path) {
      actions += `<button id="ph-act-code" class="ph-btn ph-btn-subtle${smCls}" type="button">${ICONS.code}<span>${isDrawer ? '代码' : '打开代码'}</span></button>`;
    }

    const noteHtml = state.editingNote
      ? `<input id="ph-note-input" class="ph-note-input" value="${esc(p.note || '')}" placeholder="输入备注，回车保存">`
      : `<button id="ph-note-btn" class="ph-note-btn ${p.note ? '' : 'empty'}" type="button" title="点击编辑备注">${p.note ? esc(p.note) : '点击添加备注…'}</button>`;

    const row2 = [noteHtml];
    if (entry && entry.command) {
      const copied = state.copyFeedback === 'cmd';
      row2.push('<span class="ph-row-sep">·</span>');
      row2.push(`<button id="ph-act-copy-cmd" class="ph-cmd-chip ${copied ? 'copied' : ''}" type="button" title="点击复制启动命令"><span>${esc(entry.command)}</span>${copied ? ICONS.check : ICONS.copy}</button>`);
    }
    if (p.path) {
      const copied = state.copyFeedback === 'path';
      row2.push(`<button id="ph-act-copy-path" class="ph-icon-btn ${copied ? 'copied' : ''}" type="button" title="复制路径：${esc(p.path)}">${copied ? ICONS.check : ICONS.copy}</button>`);
    }

    const multiBar = (entry && st.entries.length > 1) ? `<div class="ph-multi-svc-bar">
      ${st.entries.map((e) => `<button class="ph-svc-chip ${e.id === entry.id ? 'active' : ''}" type="button" data-ph-pick-entry="${esc(e.id)}">
        <span class="ph-status-dot ${e.status === 'running' ? (e.ownership === 'external' ? 'ext' : 'run') : e.status === 'exited' ? 'err' : 'idle'}"></span>
        <span>${esc(e.name)}</span>
        ${e.port ? `<span class="ph-tnum ph-mono" style="font-size:11px;color:var(--text-dim)">:${e.port}</span>` : ''}
      </button>`).join('')}
      <button id="ph-btn-add-to-proj" class="ph-svc-chip" type="button">${ICONS.plus}<span>添加</span></button>
    </div>` : '';

    const extStrip = isExt ? `<div class="ph-ext-strip">
      <div class="ph-ext-strip-left">${ICONS.warn}<span>外部进程 <strong class="ph-mono">${esc((entry && entry.processName) || (st.extPort && st.extPort.processName) || '未知进程')}</strong>${(entry && entry.pid) || (st.extPort && st.extPort.pid) ? `（PID ${esc((entry && entry.pid) || (st.extPort && st.extPort.pid))}）` : ''} 正占用 <strong class="ph-mono ph-tnum">:${esc((entry && entry.port) || (st.extPort && st.extPort.port))}</strong></span></div>
      <button id="ph-act-ext-kill" class="ph-btn ph-btn-danger-soft ph-btn-sm" type="button">结束外部进程</button>
    </div>` : '';

    let block2 = '';
    if (!entry) {
      const cands = Array.isArray(p.candidates) ? p.candidates : [];
      const aiRes = state.aiResultByProj[p.id];
      const aiErr = state.aiErrorByProj[p.id];
      const aiLoading = state.aiLoadingFor === p.id;
      block2 = `<div class="ph-onboard-wrap"><div class="ph-onboard-card">
        <div>
          <h3>尚未配置启动服务</h3>
          <p>可直接采纳探测到的脚本启动，或使用 AI 推断启动命令。</p>
        </div>
        ${cands.length ? `<div class="ph-detect-list">${cands.map((c, idx) => `
          <div class="ph-detect-row">
            <div>
              <div class="ph-detect-cmd">${esc(c.command || c.cmd)}</div>
              <div class="ph-detect-src">${esc(c.label || c.source || '脚本')}${c.port ? ` · 端口 :${c.port}` : ''}</div>
            </div>
            <div class="ph-detect-actions">
              <button class="ph-btn ph-btn-subtle ph-btn-sm" type="button" data-ph-adopt="${idx}">仅保存</button>
              <button class="ph-btn ${!aiRes && idx === 0 ? 'ph-btn-primary' : 'ph-btn-ok'} ph-btn-sm" type="button" data-ph-adopt-start="${idx}">采纳并启动</button>
            </div>
          </div>`).join('')}</div>` : ''}
        ${aiRes ? `<div class="ph-ai-preview">
          <div class="ph-ai-title"><span>识别结果预览</span><span style="font-weight:400;color:var(--text)">基于目录与文档推断</span></div>
          <div class="ph-ai-meta">名称：${esc(aiRes.name || p.name)}<br>命令：${esc(aiRes.command || '')}${aiRes.port ? `<br>端口：${aiRes.port}` : ''}</div>
          <div class="ph-detect-actions">
            <button id="ph-btn-adopt-ai" class="ph-btn ph-btn-primary ph-btn-sm" type="button">采纳并启动</button>
            <button id="ph-btn-dismiss-ai" class="ph-btn ph-btn-ghost ph-btn-sm" type="button">忽略</button>
          </div>
        </div>` : ''}
        ${aiErr ? `<div style="font-size:12px;color:var(--ph-err)">${esc(aiErr)}</div>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${PH() && typeof PH().analyzeLaunch === 'function' && p.path ? `<button id="ph-btn-ai" class="ph-btn ph-btn-subtle" type="button" ${aiLoading ? 'disabled' : ''}>${ICONS.spark}<span>${aiLoading ? '正在分析…' : 'AI 识别启动方式'}</span></button>` : ''}
          <button id="ph-btn-manual-cfg" class="ph-btn ph-btn-ghost" type="button">手动配置</button>
        </div>
      </div></div>`;
    } else {
      const logs = state.logsByEntryId[entry.id] || [];
      const logCopied = state.copyFeedback === 'logs';
      block2 = `<div class="ph-console-shell">
        <div class="ph-console-toolbar">
          <div class="ph-console-title-group">
            <span style="color:var(--text-bright, var(--text));font-weight:500">终端日志</span>
            <span class="ph-tnum">${logs.length} 行</span>
          </div>
          <div class="ph-console-tools">
            <input id="ph-log-filter" class="ph-log-filter" placeholder="过滤日志…" value="${esc(state.logFilter)}">
            <button id="ph-act-clear-logs" class="ph-btn ph-btn-ghost ph-btn-sm" type="button">清空</button>
            <button id="ph-act-copy-logs" class="ph-btn ph-btn-ghost ph-btn-sm" type="button">${logCopied ? ICONS.check : ICONS.copy}<span>${logCopied ? '已复制' : '复制'}</span></button>
          </div>
        </div>
        <div id="ph-console-body" class="ph-console-body">${renderLogLines(logs)}</div>
        <button id="ph-jump-bottom" class="ph-jump-bottom" type="button" ${state.logPinned ? 'hidden' : ''}>${ICONS.arrowDown}<span>回到底部</span></button>
      </div>`;
    }

    if (isDrawer) {
      container.innerHTML = `
        <div class="ph-drawer-head">
          <div class="ph-drawer-row-1">
            <div class="ph-drawer-title-wrap">
              <h2 class="ph-drawer-title">${esc(p.name)}</h2>
              <span class="ph-status-inline ${st.key}"><span class="ph-status-dot ${st.key}"></span><span class="ph-tnum">${esc(st.label)}</span></span>
            </div>
            <div class="ph-drawer-tools-right">
              <button id="ph-drawer-expand" class="ph-icon-btn" type="button" title="${state.drawerExpanded ? '还原宽度' : '放大日志'}" aria-label="${state.drawerExpanded ? '还原宽度' : '放大日志'}">${state.drawerExpanded ? ICONS.shrink : ICONS.expand}</button>
              <button id="ph-drawer-close" class="ph-icon-btn" type="button" title="关闭" aria-label="关闭">${ICONS.close}</button>
            </div>
          </div>
          <div class="ph-drawer-row-2">${actions}</div>
          <div class="ph-drawer-row-3">${row2.join('')}</div>
        </div>
        ${multiBar}
        ${extStrip}
        ${block2}`;
    } else {
      container.innerHTML = `<div class="ph-view-pane">
        <div class="ph-compact-header">
          <div class="ph-header-row-1">
            <div class="ph-title-cluster">
              <h1 class="ph-detail-title">${esc(p.name)}</h1>
              ${grpTag ? `<span class="ph-detail-group-tag">${esc(grpTag.name)}</span>` : ''}
              <span class="ph-status-inline ${st.key}"><span class="ph-status-dot ${st.key}"></span><span class="ph-tnum">${esc(st.label)}</span></span>
            </div>
            <div class="ph-header-actions">${actions}</div>
          </div>
          <div class="ph-header-row-2">${row2.join('')}</div>
        </div>
        ${multiBar}
        ${extStrip}
        ${block2}
      </div>`;
    }

    bindDetailEvents(container, p, entry, st.extPort, isDrawer);
  }

  async function openProjectCode(projectPath) {
    const target = String(projectPath || '').trim();
    if (!target || !APP() || typeof APP().openProject !== 'function') return;
    const ok = await APP().openProject(target);
    if (ok !== false && typeof APP().backToEditor === 'function') {
      APP().backToEditor();
    }
  }

  function bindDetailEvents(container, p, entry, extPort, isDrawer) {
    const refreshDetail = () => (isDrawer ? renderCardDrawer() : renderMain());
    $('ph-drawer-close')?.addEventListener('click', () => {
      state.drawerOpen = false;
      state.drawerExpanded = false;
      state.urlMenuOpen = false;
      renderCardsGrid();
      renderCardDrawer();
    });
    $('ph-drawer-expand')?.addEventListener('click', () => {
      state.drawerExpanded = !state.drawerExpanded;
      renderCardDrawer();
    });
    $('ph-act-start')?.addEventListener('click', () => startEntry(entry));
    $('ph-act-stop')?.addEventListener('click', () => stopOwnedEntry(entry));
    $('ph-act-restart')?.addEventListener('click', () => restartEntry(entry));
    $('ph-act-ports')?.addEventListener('click', openPortsModal);
    $('ph-act-edit')?.addEventListener('click', () => openEditServiceModal(p, entry));
    $('ph-act-code')?.addEventListener('click', () => openProjectCode(p.path));
    $('ph-act-ext-kill')?.addEventListener('click', () => {
      const target = entry && entry.ownership === 'external'
        ? { pid: entry.pid, processName: entry.processName, port: entry.port, commandLine: entry.commandLine, cwd: entry.cwd, creationTime: entry.creationTime }
        : extPort;
      if (target) openKillConfirmModal(target, false);
    });
    $('ph-btn-url-menu')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      state.urlMenuOpen = !state.urlMenuOpen;
      refreshDetail();
    });
    $('ph-act-copy-cmd')?.addEventListener('click', () => flashCopy('cmd', entry.command));
    $('ph-act-copy-path')?.addEventListener('click', () => flashCopy('path', p.path));

    $('ph-note-btn')?.addEventListener('click', () => {
      state.editingNote = true;
      refreshDetail();
      const ni = $('ph-note-input');
      ni?.focus();
      ni?.select();
    });
    const noteInp = $('ph-note-input');
    if (noteInp) {
      const saveNote = async () => {
        const persisted = ensurePersistedProject(p);
        persisted.note = noteInp.value.trim();
        state.editingNote = false;
        await saveHub();
        renderAll();
      };
      noteInp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') saveNote();
        if (ev.key === 'Escape') { state.editingNote = false; refreshDetail(); }
      });
      noteInp.addEventListener('blur', saveNote);
    }

    container.querySelectorAll('[data-ph-pick-entry]').forEach((b) => {
      b.addEventListener('click', async () => {
        state.selectedEntryId = b.dataset.phPickEntry;
        state.logFilter = '';
        state.logPinned = true;
        await refreshLogsFor(state.selectedEntryId);
        if (state.layoutMode === 'cards') renderCardsGrid();
        else renderNav();
        refreshDetail();
      });
    });
    $('ph-btn-add-to-proj')?.addEventListener('click', () => openNewServiceModal(p));

    container.querySelectorAll('button[data-ph-open-url]').forEach((b) => {
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        state.urlMenuOpen = false;
        openExternalUrl(entry && entry.raw, b.dataset.phOpenUrl);
        refreshDetail();
      });
    });

    $('ph-log-filter')?.addEventListener('input', (ev) => {
      state.logFilter = ev.target.value;
      const box = $('ph-console-body');
      if (box && entry) box.innerHTML = renderLogLines(state.logsByEntryId[entry.id] || []);
    });
    $('ph-act-clear-logs')?.addEventListener('click', async () => {
      if (!entry) return;
      if (L() && typeof L().clearLogs === 'function') await L().clearLogs(entry.id);
      state.logsByEntryId[entry.id] = [];
      refreshDetail();
    });
    $('ph-act-copy-logs')?.addEventListener('click', () => {
      if (!entry) return;
      flashCopy('logs', (state.logsByEntryId[entry.id] || []).map((l) => `${l.ts ? `${l.ts} ` : ''}${l.text}`).join('\n'));
    });
    wireNonStealingLog('ph-console-body', 'ph-jump-bottom');

    // Onboarding
    container.querySelectorAll('[data-ph-adopt],[data-ph-adopt-start]').forEach((b) => {
      b.addEventListener('click', () => {
        const startNow = b.hasAttribute('data-ph-adopt-start');
        const idx = Number(startNow ? b.dataset.phAdoptStart : b.dataset.phAdopt);
        adoptCandidate(p, idx, startNow);
      });
    });
    $('ph-btn-ai')?.addEventListener('click', async () => {
      if (!PH() || typeof PH().analyzeLaunch !== 'function') return;
      state.aiLoadingFor = p.id;
      state.aiErrorByProj[p.id] = '';
      refreshDetail();
      try {
        const res = await PH().analyzeLaunch(p.path);
        const data = res && res.suggestion ? res.suggestion : (res && res.command ? res : null);
        if (data && data.command) state.aiResultByProj[p.id] = data;
        else state.aiErrorByProj[p.id] = (res && res.error) || '未识别到明确的启动命令，请手动配置。';
      } catch (err) {
        state.aiErrorByProj[p.id] = String(err && err.message || err);
      } finally {
        state.aiLoadingFor = null;
        refreshDetail();
      }
    });
    $('ph-btn-adopt-ai')?.addEventListener('click', async () => {
      const res = state.aiResultByProj[p.id];
      if (!res) return;
      const persisted = ensurePersistedProject(p);
      const id = `ent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const entryObj = {
        id,
        projectId: persisted.id,
        name: res.name || persisted.name,
        command: res.command || '',
        cwd: res.cwd || persisted.path || '',
        port: Number(res.port || 0),
        openUrl: res.openUrl || (Number(res.port) > 0 ? `http://127.0.0.1:${Number(res.port)}` : ''),
        readiness: Number(res.port) > 0 ? 'port' : 'none',
        autoOpen: false,
        extraUrls: [],
      };
      const ok = await saveLaunchConfig({ ...state.launchCfg, entries: [...state.launchCfg.entries, entryObj] });
      if (!ok) return;
      await saveHub();
      delete state.aiResultByProj[p.id];
      state.selectedId = persisted.id;
      state.selectedEntryId = id;
      await startEntry(decorateEntry(entryObj, persisted));
    });
    $('ph-btn-dismiss-ai')?.addEventListener('click', () => {
      delete state.aiResultByProj[p.id];
      refreshDetail();
    });
    $('ph-btn-manual-cfg')?.addEventListener('click', () => openNewServiceModal(p));
  }

  function groupMemberLabel(m) {
    if (!m) return '';
    const pName = m.project && m.project.name;
    const eName = m.entry && m.entry.name;
    if (!pName) return eName || '';
    const multi = m.project && entriesForProject(m.project).length > 1;
    if (multi && eName && eName !== pName) return `${pName} · ${eName}`;
    return pName;
  }

  /* ---------- Render Full-Width Card Grid Mode (Group Sections + Right Slide-In Drawer) ---------- */
  function renderCardHtmlForProject(p) {
    const st = projectStatus(p);
    const primary = st.entry;
    const runCnt = st.entries.filter((e) => e.status === 'running' || e.status === 'starting').length;
    const rightText = st.entries.length > 1 ? `${runCnt}/${st.entries.length}` : (st.port ? `:${st.port}` : '');
    const noteText = projectSubtitle(p, st);
    const selected = state.drawerOpen && state.selectedId === p.id;

    let leftBtn = '';
    if (!primary && !st.extPort) {
      leftBtn = `<button class="ph-btn ph-btn-subtle ph-btn-sm" type="button" data-ph-card-setup="${esc(p.id)}">去配置</button>`;
    } else if (st.key === 'ext') {
      leftBtn = `<button class="ph-btn ph-btn-ghost ph-btn-sm" type="button" data-ph-card-ports="1" style="color:var(--ph-warn)">查看端口</button>`;
    } else if (primary && primary.status === 'running' && primary.ownership === 'owned') {
      leftBtn = `<button class="ph-btn ph-btn-danger-soft ph-btn-sm" type="button" data-ph-stop="${esc(primary.id)}">${ICONS.stop}<span>停止</span></button>`;
    } else if (primary) {
      leftBtn = `<button class="ph-btn ph-btn-ok ph-btn-sm" type="button" data-ph-start="${esc(primary.id)}">${ICONS.play}<span>${primary.status === 'exited' ? '重试' : '启动'}</span></button>`;
    }

    return `<div class="ph-proj-card ${st.key} ${state.kbId === p.id ? 'ph-kb-focus' : ''} ${selected ? 'selected' : ''}" data-ph-card="${esc(p.id)}" tabindex="0" role="button">
      <div>
        <div class="ph-card-head">
          <div class="ph-card-title-wrap">
            <span class="ph-status-dot ${st.key}"></span>
            <span class="ph-card-title">${esc(p.name)}</span>
          </div>
          ${rightText ? `<span class="ph-card-port ph-tnum">${esc(rightText)}</span>` : ''}
        </div>
        <div class="ph-card-body">
          ${noteText ? `<div class="ph-card-note">${esc(noteText)}</div>` : ''}
          <div class="ph-card-cmd" title="${esc(primary ? primary.command : '')}">${esc(primary ? primary.command : '')}</div>
        </div>
      </div>
      <div class="ph-card-foot">
        <div>${leftBtn}</div>
        <div class="ph-card-foot-icons">
          ${p.path ? `<button class="ph-icon-btn" type="button" data-ph-card-code="${esc(p.path)}" title="打开代码">${ICONS.code}</button>` : ''}
          ${primary && primary.url ? `<button class="ph-icon-btn" type="button" data-ph-open-url="${esc(primary.url)}" title="打开页面">${ICONS.ext}</button>` : ''}
          ${primary ? `<button class="ph-icon-btn" type="button" data-ph-card-edit="${esc(p.id)}|${esc(primary.id)}" title="编辑配置">${ICONS.edit}</button>` : ''}
          <button class="ph-icon-btn ${selected ? 'active' : ''}" type="button" data-ph-card-logs="${esc(p.id)}" title="查看日志">${ICONS.term}</button>
        </div>
      </div>
    </div>`;
  }

  function renderCardHtmlForMember(m) {
    const e = m.entry;
    const p = m.project;
    const isExt = e.status === 'running' && e.ownership === 'external';
    const cls = e.status === 'running' ? (isExt ? 'ext' : 'run') : e.status === 'exited' ? 'err' : e.status === 'starting' ? 'starting' : 'idle';
    const pid = (p && p.id) || '';
    const selected = state.drawerOpen && state.selectedEntryId === e.id;
    const noteText = (p && p.note) ? String(p.note).trim() : shortCwdLabel(e.cwd);

    let leftBtn = '';
    if (isExt) {
      leftBtn = `<button class="ph-btn ph-btn-ghost ph-btn-sm" type="button" data-ph-card-ports="1" style="color:var(--ph-warn)">查看端口</button>`;
    } else if (e.status === 'running' && e.ownership === 'owned') {
      leftBtn = `<button class="ph-btn ph-btn-danger-soft ph-btn-sm" type="button" data-ph-stop="${esc(e.id)}">${ICONS.stop}<span>停止</span></button>`;
    } else {
      leftBtn = `<button class="ph-btn ph-btn-ok ph-btn-sm" type="button" data-ph-start="${esc(e.id)}">${ICONS.play}<span>${e.status === 'exited' ? '重试' : '启动'}</span></button>`;
    }

    return `<div class="ph-proj-card ${cls} ${selected ? 'selected' : ''}" data-ph-card-member="${esc(pid)}|${esc(e.id)}" tabindex="0" role="button">
      <div>
        <div class="ph-card-head">
          <div class="ph-card-title-wrap">
            <span class="ph-status-dot ${cls}"></span>
            <span class="ph-card-title">${esc(groupMemberLabel(m))}</span>
          </div>
          ${e.port ? `<span class="ph-card-port ph-tnum">:${esc(e.port)}</span>` : ''}
        </div>
        <div class="ph-card-body">
          ${noteText ? `<div class="ph-card-note">${esc(noteText)}</div>` : ''}
          <div class="ph-card-cmd" title="${esc(e.command || '')}">${esc(e.command || '')}</div>
        </div>
      </div>
      <div class="ph-card-foot">
        <div>${leftBtn}</div>
        <div class="ph-card-foot-icons">
          ${p && p.path ? `<button class="ph-icon-btn" type="button" data-ph-card-code="${esc(p.path)}" title="打开代码">${ICONS.code}</button>` : ''}
          ${e.url ? `<button class="ph-icon-btn" type="button" data-ph-open-url="${esc(e.url)}" title="打开页面">${ICONS.ext}</button>` : ''}
          ${p ? `<button class="ph-icon-btn" type="button" data-ph-card-edit="${esc(p.id)}|${esc(e.id)}" title="编辑配置">${ICONS.edit}</button>` : ''}
          <button class="ph-icon-btn ${selected ? 'active' : ''}" type="button" data-ph-card-member-logs="${esc(pid)}|${esc(e.id)}" title="查看日志">${ICONS.term}</button>
        </div>
      </div>
    </div>`;
  }

  function renderCardsView(host) {
    if (!$('ph-cards-pane') || !host.contains($('ph-cards-pane'))) {
      host.innerHTML = `<div id="ph-cards-pane" class="ph-view-pane">
        <div class="ph-cards-toolbar">
          <div class="ph-cards-toolbar-left">
            <div class="ph-search-box">
              ${ICONS.search}
              <input id="ph-card-search" class="ph-search-input" type="text" placeholder="搜索项目…" value="${esc(state.query)}" autocomplete="off">
              <span id="ph-card-search-kbd" class="ph-kbd-hint">/</span>
              <button id="ph-card-search-clear" class="ph-search-clear" type="button" title="清空搜索" aria-label="清空搜索">${ICONS.close}</button>
            </div>
            <div class="ph-view-switch" role="group" aria-label="视图切换">
              <button id="ph-card-mode-list" class="ph-view-switch-btn" type="button" title="双栏列表" aria-label="双栏列表">${ICONS.listIcon}</button>
              <button id="ph-card-mode-cards" class="ph-view-switch-btn active" type="button" title="卡片总览" aria-label="卡片总览">${ICONS.gridIcon}</button>
            </div>
            <div class="ph-segmented" role="tablist" aria-label="列表筛选">
              <button class="ph-seg-btn" type="button" role="tab" data-ph-card-scope="all">全部</button>
              <button class="ph-seg-btn" type="button" role="tab" data-ph-card-scope="running">运行中</button>
              <button class="ph-seg-btn" type="button" role="tab" data-ph-card-scope="groups">项目组</button>
            </div>
          </div>
          <div class="ph-cards-toolbar-right">
            <button id="ph-card-new-group" class="ph-btn ph-btn-subtle" type="button" hidden>${ICONS.plus}<span>新建项目组</span></button>
            <button id="ph-card-add-root" class="ph-btn ph-btn-subtle" type="button">${ICONS.folder}<span>添加目录</span></button>
            <button id="ph-card-new-svc" class="ph-btn ph-btn-primary" type="button">${ICONS.plus}<span>新建服务</span></button>
          </div>
        </div>
        <div class="ph-cards-stage">
          <div id="ph-cards-scroll" class="ph-cards-scroll"></div>
          <aside id="ph-card-drawer" class="ph-card-drawer" aria-label="服务详情与日志" hidden></aside>
        </div>
      </div>`;

      const cs = $('ph-card-search');
      cs?.addEventListener('input', (ev) => {
        state.query = ev.target.value;
        renderCardsGrid();
      });
      $('ph-card-search-clear')?.addEventListener('click', () => {
        state.query = '';
        const inp = $('ph-card-search');
        if (inp) { inp.value = ''; inp.focus(); }
        renderCardsGrid();
      });
      $('ph-card-mode-list')?.addEventListener('click', () => setLayoutMode('list'));
      $('ph-card-mode-cards')?.addEventListener('click', () => setLayoutMode('cards'));
      $('ph-cards-pane')?.querySelectorAll('[data-ph-card-scope]').forEach((b) => b.addEventListener('click', () => {
        state.scope = b.dataset.phCardScope;
        state.drawerExpanded = false;
        ensureValidGroupSelection();
        renderAll();
      }));
      $('ph-card-add-root')?.addEventListener('click', openRootsModal);
      $('ph-card-new-svc')?.addEventListener('click', () => openNewServiceModal(null));
      $('ph-card-new-group')?.addEventListener('click', () => openGroupModal(null));
    }

    renderCardsGrid();
    renderCardDrawer();
  }

  function renderCardDrawer() {
    const drawer = $('ph-card-drawer');
    if (!drawer) return;
    if (state.layoutMode !== 'cards' || !state.drawerOpen) {
      drawer.hidden = true;
      drawer.classList.remove('expanded');
      drawer.innerHTML = '';
      return;
    }
    const p = findProjectById(state.selectedId) || orderedProjects()[0] || null;
    if (!p) {
      drawer.hidden = true;
      drawer.classList.remove('expanded');
      drawer.innerHTML = '';
      return;
    }
    state.selectedId = p.id;
    drawer.hidden = false;
    drawer.classList.toggle('expanded', Boolean(state.drawerExpanded));
    renderDetailInto(drawer, p, { isDrawer: true });
  }

  function renderCardsGrid() {
    const pane = $('ph-cards-pane');
    const scrollEl = $('ph-cards-scroll');
    if (!pane || !scrollEl) return;

    const cs = $('ph-card-search');
    if (cs && document.activeElement !== cs && cs.value !== state.query) cs.value = state.query;
    const kbd = $('ph-card-search-kbd');
    const clr = $('ph-card-search-clear');
    if (kbd) kbd.hidden = Boolean(state.query);
    if (clr) clr.hidden = !state.query;
    pane.querySelectorAll('[data-ph-card-scope]').forEach((b) => {
      b.classList.toggle('active', b.dataset.phCardScope === state.scope);
    });
    const newGrpBtn = $('ph-card-new-group');
    if (newGrpBtn) newGrpBtn.hidden = state.scope !== 'groups';

    const q = state.query.trim().toLowerCase();
    if (state.scope === 'groups') {
      const sectionsHtml = state.hub.groups.map((g) => {
        const allMembers = groupMembers(g);
        const members = q ? allMembers.filter((m) => (
          String(g.name || '').toLowerCase().includes(q) ||
          groupMemberLabel(m).toLowerCase().includes(q) ||
          String(m.entry.command || '').toLowerCase().includes(q) ||
          String(m.entry.port || '').includes(q)
        )) : allMembers;
        if (q && !members.length && !String(g.name || '').toLowerCase().includes(q)) return '';
        const run = allMembers.filter((m) => m.entry.status === 'running' || m.entry.status === 'starting').length;
        const collapsed = state.collapsedGroups.has(g.id);
        return `<section class="ph-group-section ${collapsed ? 'collapsed' : ''}" data-ph-group-section="${esc(g.id)}">
          <div class="ph-group-section-head">
            <div class="ph-group-section-title-wrap" data-ph-toggle-grp="${esc(g.id)}">
              <span class="ph-tree-chev">${ICONS.chevDown}</span>
              <h2 class="ph-group-section-title">${esc(g.name)}</h2>
              <span class="ph-status-inline ${run > 0 ? 'run' : ''}"><span class="ph-status-dot ${run > 0 ? 'run' : 'idle'}"></span><span class="ph-tnum">${run}/${allMembers.length} 运行中</span></span>
            </div>
            <div class="ph-group-section-actions">
              <button class="ph-btn ph-btn-ok ph-btn-sm" type="button" data-ph-card-grp-start="${esc(g.id)}">${ICONS.play}<span>全部启动</span></button>
              <button class="ph-btn ph-btn-danger-soft ph-btn-sm" type="button" data-ph-card-grp-stop="${esc(g.id)}">${ICONS.stop}<span>全部停止</span></button>
              <button class="ph-btn ph-btn-ghost ph-btn-sm" type="button" data-ph-card-grp-edit="${esc(g.id)}">${ICONS.edit}<span>编辑</span></button>
            </div>
          </div>
          ${members.length
            ? `<div class="ph-cards-grid">${members.map(renderCardHtmlForMember).join('')}</div>`
            : `<div class="ph-group-section-empty"><span>${q ? '没有匹配的成员服务' : '此项目组暂未添加成员服务'}</span><button class="ph-btn ph-btn-subtle ph-btn-sm" type="button" data-ph-card-grp-edit="${esc(g.id)}">编辑成员</button></div>`}
        </section>`;
      }).filter(Boolean).join('');
      scrollEl.innerHTML = sectionsHtml || `<div class="ph-nav-empty">${q ? '没有匹配的项目组或服务' : '暂无项目组'}</div>`;
    } else {
      const items = visibleProjects();
      scrollEl.innerHTML = items.length
        ? `<div id="ph-cards-grid" class="ph-cards-grid">${items.map(renderCardHtmlForProject).join('')}</div>`
        : `<div class="ph-nav-empty">${state.scope === 'running' ? '当前没有运行中的服务' : '没有匹配的项目'}</div>`;
    }

    scrollEl.querySelectorAll('[data-ph-toggle-grp]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        if (ev.target.closest('button')) return;
        const gid = el.dataset.phToggleGrp;
        if (state.collapsedGroups.has(gid)) state.collapsedGroups.delete(gid);
        else state.collapsedGroups.add(gid);
        el.closest('.ph-group-section')?.classList.toggle('collapsed', state.collapsedGroups.has(gid));
      });
    });
    scrollEl.querySelectorAll('[data-ph-card]').forEach((card) => {
      card.addEventListener('click', (ev) => {
        if (ev.target.closest('button')) return;
        selectProject(card.dataset.phCard, { openDrawer: true });
      });
      card.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && ev.target === card) selectProject(card.dataset.phCard, { openDrawer: true });
      });
    });
    scrollEl.querySelectorAll('[data-ph-card-member]').forEach((card) => {
      const open = () => {
        const [pid, eid] = card.dataset.phCardMember.split('|');
        const hit = findEntryById(eid);
        const targetPid = pid || (hit && hit.project && hit.project.id) || '';
        if (targetPid) selectProject(targetPid, { entryId: eid, openDrawer: true });
      };
      card.addEventListener('click', (ev) => {
        if (ev.target.closest('button')) return;
        open();
      });
      card.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && ev.target === card) open();
      });
    });
    scrollEl.querySelectorAll('[data-ph-card-member-logs]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const [pid, eid] = b.dataset.phCardMemberLogs.split('|');
      const hit = findEntryById(eid);
      const targetPid = pid || (hit && hit.project && hit.project.id) || '';
      if (targetPid) selectProject(targetPid, { entryId: eid, openDrawer: true });
    }));
    scrollEl.querySelectorAll('[data-ph-start]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const hit = findEntryById(b.dataset.phStart);
      if (hit) startEntry(hit.entry);
    }));
    scrollEl.querySelectorAll('[data-ph-stop]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const hit = findEntryById(b.dataset.phStop);
      if (hit) stopOwnedEntry(hit.entry);
    }));
    scrollEl.querySelectorAll('[data-ph-card-ports]').forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); openPortsModal(); }));
    scrollEl.querySelectorAll('[data-ph-card-setup]').forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); selectProject(b.dataset.phCardSetup, { openDrawer: true }); }));
    scrollEl.querySelectorAll('[data-ph-card-logs]').forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); selectProject(b.dataset.phCardLogs, { openDrawer: true }); }));
    scrollEl.querySelectorAll('[data-ph-card-code]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openProjectCode(b.dataset.phCardCode);
    }));
    scrollEl.querySelectorAll('button[data-ph-open-url]').forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); openExternalUrl(null, b.dataset.phOpenUrl); }));
    scrollEl.querySelectorAll('[data-ph-card-edit]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const [pid, eid] = b.dataset.phCardEdit.split('|');
      const p = findProjectById(pid);
      const e = p ? entriesForProject(p).find((x) => x.id === eid) : null;
      if (p && e) openEditServiceModal(p, e);
    }));
    scrollEl.querySelectorAll('[data-ph-card-grp-start]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const g = state.hub.groups.find((x) => x.id === b.dataset.phCardGrpStart);
      if (g) startGroup(g);
    }));
    scrollEl.querySelectorAll('[data-ph-card-grp-stop]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const g = state.hub.groups.find((x) => x.id === b.dataset.phCardGrpStop);
      if (g) stopGroup(g);
    }));
    scrollEl.querySelectorAll('[data-ph-card-grp-edit]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const g = state.hub.groups.find((x) => x.id === b.dataset.phCardGrpEdit);
      if (g) openGroupModal(g);
    }));
  }

  /* ---------- Topbar Corner Port Monitor (Hub) & 62px Pill (Code View) ---------- */
  function activeCodeEntry() {
    const pNorm = normPath(state.activeProjectPath);
    if (!pNorm) return null;
    const project = getAllProjects().find((p) => normPath(p.path) === pNorm);
    const matching = project
      ? entriesForProject(project)
      : state.launchCfg.entries.filter((e) => normPath(e.cwd) === pNorm).map((e) => decorateEntry(e, null));
    if (matching.length) return matching.find((e) => e.status === 'running') || matching[0];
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
      };
    }
    return null;
  }

  function renderTopbarService() {
    const anchor = $('ph-topbar-service');
    if (!anchor) return;
    if (state.visible) {
      const devCount = state.ports.filter(isDevPort).length;
      anchor.hidden = false;
      anchor.innerHTML = `<button id="ph-btn-ports" class="ph-top-ports-btn" type="button" title="端口监控" aria-label="端口监控">
        ${ICONS.port}
        <span class="ph-tnum">${devCount}</span>
      </button>`;
      $('ph-btn-ports')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openPortsModal();
      });
      return;
    }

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
      ${state.svcPopoverOpen ? `<div id="ph-svc-popover" class="ph-svc-popover" role="menu">
        <div class="ph-pop-head">
          <div class="ph-pop-title">
            <span>${esc(e.name)}</span>
            <span class="ph-state-label ${stKey || 'idle'}">${e.status === 'running' ? (isExt ? '外部' : '托管') : esc(pillLabel)}</span>
          </div>
          ${e.command ? `<div class="ph-pop-sub" title="${esc(e.command)}">${esc(e.command)}</div>` : ''}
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

    $('ph-svc-pill-btn')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      state.svcPopoverOpen = !state.svcPopoverOpen;
      renderTopbarService();
    });
    anchor.querySelectorAll('[data-ph-pop]').forEach((b) => {
      b.addEventListener('click', async (ev) => {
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
      });
    });
  }

  function renderCodeLogDrawer() {
    ensureOverlays();
    const drawer = $('ph-code-log-drawer');
    if (!drawer) return;
    if (state.visible || !state.codeLogOpen) {
      drawer.hidden = true;
      drawer.innerHTML = '';
      return;
    }
    const e = activeCodeEntry();
    if (!e || !e.raw) { drawer.hidden = true; return; }
    const logs = state.logsByEntryId[e.id] || [];
    drawer.hidden = false;
    drawer.innerHTML = `<div class="ph-console-toolbar">
      <div class="ph-console-title-group">
        <span class="ph-status-dot ${e.status === 'running' ? 'run' : 'idle'}"></span>
        <span style="color:var(--text-bright, var(--text));font-weight:500">${esc(e.name)}</span>
        ${e.port ? `<span class="ph-mono ph-tnum">:${e.port}</span>` : ''}
      </div>
      <div class="ph-console-tools">
        <button id="ph-drawer-close" class="ph-icon-btn" type="button" aria-label="收起日志">${ICONS.close}</button>
      </div>
    </div>
    <div id="ph-code-log-body" class="ph-console-body">${renderLogLines(logs)}</div>`;
    $('ph-drawer-close')?.addEventListener('click', () => {
      state.codeLogOpen = false;
      renderCodeLogDrawer();
      renderTopbarService();
    });
    const box = $('ph-code-log-body');
    if (box) {
      box.scrollTop = box.scrollHeight;
      box.addEventListener('click', (ev) => {
        const link = ev.target.closest('.ph-log-link[data-ph-open-url]');
        if (!link) return;
        ev.preventDefault();
        ev.stopPropagation();
        openExternalUrl(null, link.getAttribute('data-ph-open-url'));
      });
    }
  }

  /* ---------- Single-Layer Modals ---------- */
  function openModal(html) {
    ensureOverlays();
    const root = $('ph-modal-root');
    if (!root) return;
    root.innerHTML = html;
    root.hidden = false;
  }

  function closeModal() {
    const root = $('ph-modal-root');
    if (root) {
      root.hidden = true;
      root.innerHTML = '';
    }
    state.modal = null;
  }

  async function openPortsModal() {
    state.modal = { type: 'ports' };
    renderPortsModal();
    await refreshPorts();
    if (state.modal && state.modal.type === 'ports') {
      renderPortsModal();
      renderTopbarService();
    }
  }

  function renderPortsModal() {
    const all = state.ports;
    const dev = all.filter(isDevPort);
    const src = state.showAllPorts ? all : dev;
    const q = state.portsQuery.trim().toLowerCase();
    const rows = q ? src.filter((pt) => (
      String(pt.port).includes(q) ||
      String(pt.processName || '').toLowerCase().includes(q) ||
      String(pt.pid || '').includes(q) ||
      String(pt.projectName || '').toLowerCase().includes(q)
    )) : src;

    openModal(`<div class="ph-modal ph-modal-lg">
      <div class="ph-modal-head">
        <h3>端口监控</h3>
        <button id="ph-m-close" class="ph-icon-btn" type="button" aria-label="关闭">${ICONS.close}</button>
      </div>
      <div class="ph-modal-body" style="padding-top:12px">
        <div class="ph-ports-bar">
          <div style="display:flex;align-items:center;gap:8px">
            <button id="ph-m-toggle-ports" class="ph-btn ph-btn-subtle ph-btn-sm" type="button">${state.showAllPorts ? `仅看开发端口 (${dev.length})` : `显示全部 (${all.length})`}</button>
            <span style="font-size:11.5px;color:var(--text-dim)" class="ph-tnum">${state.showAllPorts ? `共 ${all.length} 个端口` : `已筛选 ${dev.length} 个开发端口`}</span>
          </div>
          <div style="display:flex;gap:6px;align-items:center">
            <input id="ph-m-port-q" class="ph-input" style="width:170px;height:28px" placeholder="筛选端口或进程…" value="${esc(state.portsQuery)}">
            <button id="ph-m-port-refresh" class="ph-btn ph-btn-subtle ph-btn-sm" type="button" title="刷新">${ICONS.refresh}</button>
          </div>
        </div>
        ${state.portsError ? `<div style="font-size:12px;color:var(--ph-err)">${esc(state.portsError)}</div>` : ''}
        <div class="ph-port-table">
          <div class="ph-port-row head">
            <span>端口</span><span>进程</span><span>PID</span><span>关联项目</span><span>状态</span><span style="text-align:right">操作</span>
          </div>
          ${rows.length ? rows.map((pt) => {
            const isOwned = pt.ownership === 'owned';
            const cls = isOwned ? 'run' : 'ext';
            const label = isOwned ? '托管' : '外部';
            return `<div class="ph-port-row">
              <span class="ph-mono ph-tnum" style="font-weight:600">:${esc(pt.port)}</span>
              <span class="ph-mono ph-port-cell-trunc" style="color:var(--text)">${esc(pt.processName || '-')}</span>
              <span class="ph-mono ph-tnum" style="color:var(--text-dim)">${esc(pt.pid || '-')}</span>
              <span class="ph-port-cell-trunc" style="color:var(--text)">${esc(pt.projectName || '未关联项目')}</span>
              <span class="ph-status-inline ${cls}"><span class="ph-status-dot ${cls}"></span><span>${label}</span></span>
              <span class="ph-port-op">
                ${isOwned && pt.entryId
                  ? `<button class="ph-btn ph-btn-danger-soft ph-btn-sm" type="button" data-ph-port-stop="${esc(pt.entryId)}">停止</button>`
                  : `<button class="ph-btn ph-btn-danger-soft ph-btn-sm" type="button" data-ph-port-kill="${esc(pt.port)}|${esc(pt.pid)}">结束进程</button>`}
              </span>
            </div>`;
          }).join('') : `<div style="padding:24px;text-align:center;color:var(--text-dim);font-size:12px">${state.portsLoading ? '正在读取监听端口…' : '暂无匹配端口'}</div>`}
        </div>
      </div>
    </div>`);

    $('ph-m-close')?.addEventListener('click', closeModal);
    $('ph-m-toggle-ports')?.addEventListener('click', () => {
      state.showAllPorts = !state.showAllPorts;
      renderPortsModal();
    });
    $('ph-m-port-q')?.addEventListener('input', (ev) => {
      state.portsQuery = ev.target.value;
      renderPortsModal();
      const el = $('ph-m-port-q');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
    $('ph-m-port-refresh')?.addEventListener('click', async () => {
      await refreshPorts();
      renderPortsModal();
      renderTopbarService();
    });
    $('ph-modal-root')?.querySelectorAll('[data-ph-port-stop]').forEach((b) => {
      b.addEventListener('click', async () => {
        const hit = findEntryById(b.dataset.phPortStop);
        if (hit) await stopOwnedEntry(hit.entry);
        renderPortsModal();
      });
    });
    $('ph-modal-root')?.querySelectorAll('[data-ph-port-kill]').forEach((b) => {
      b.addEventListener('click', () => {
        const [portStr, pidStr] = b.dataset.phPortKill.split('|');
        const target = state.ports.find((pt) => Number(pt.port) === Number(portStr) && Number(pt.pid) === Number(pidStr));
        if (target) openKillConfirmModal(target, true);
      });
    });
  }

  function openKillConfirmModal(target, fromPorts) {
    state.modal = { type: 'kill', target, fromPorts };
    openModal(`<div class="ph-modal ph-modal-480" role="alertdialog" aria-labelledby="ph-kill-title">
      <div class="ph-modal-head">
        <div class="ph-modal-head-left">
          ${fromPorts ? `<button id="ph-m-back" class="ph-btn ph-btn-ghost ph-btn-sm" type="button" style="padding:0 6px;margin-left:-6px">${ICONS.back}<span>返回列表</span></button>` : ''}
          <h3 id="ph-kill-title">确认结束外部进程</h3>
        </div>
        <button id="ph-m-close" class="ph-icon-btn" type="button" aria-label="关闭">${ICONS.close}</button>
      </div>
      <div class="ph-modal-body">
        <div class="ph-kill-kv">
          <span class="ph-kill-k">进程名称</span><span class="ph-kill-v">${esc(target.processName || '-')}</span>
          <span class="ph-kill-k">进程编号</span><span class="ph-kill-v ph-tnum">PID ${esc(target.pid || '-')}</span>
          <span class="ph-kill-k">占用端口</span><span class="ph-kill-v ph-tnum">:${esc(target.port || '-')}</span>
          <span class="ph-kill-k">启动命令</span><span class="ph-kill-v">${esc(target.commandLine || target.command || '-')}</span>
          <span class="ph-kill-k">工作目录</span><span class="ph-kill-v">${esc(target.cwd || '-')}</span>
        </div>
        <div class="ph-kill-warn">
          ${ICONS.warn}
          <span>该进程非 KiraKira 启动。强制结束后，运行该进程的外部终端及未保存任务可能立即中断。</span>
        </div>
      </div>
      <div class="ph-modal-foot end">
        <button id="ph-m-cancel" class="ph-btn ph-btn-subtle" type="button">${fromPorts ? '返回列表' : '取消'}</button>
        <button id="ph-m-ok" class="ph-btn ph-btn-danger" type="button">确认结束进程</button>
      </div>
    </div>`);

    const backOrClose = () => { if (fromPorts) { state.modal = { type: 'ports' }; renderPortsModal(); } else closeModal(); };
    $('ph-m-close')?.addEventListener('click', closeModal);
    $('ph-m-back')?.addEventListener('click', backOrClose);
    $('ph-m-cancel')?.addEventListener('click', backOrClose);
    $('ph-m-ok')?.addEventListener('click', async () => {
      if (state.killBusy || !PH() || typeof PH().killExternal !== 'function') return;
      state.killBusy = true;
      try {
        const res = await PH().killExternal({
          pid: Number(target.pid),
          creationTime: target.creationTime || '',
          port: Number(target.port),
        });
        if (res && res.ok === false) {
          showToast(res.error || '结束外部进程失败', 'err');
        } else {
          await refreshLaunchState();
          await refreshPorts();
          updateStripBadge();
          renderAll();
          if (fromPorts) { state.modal = { type: 'ports' }; renderPortsModal(); }
          else closeModal();
        }
      } catch (err) {
        showToast(`结束外部进程失败：${err && err.message || err}`, 'err');
      } finally {
        state.killBusy = false;
      }
    });
  }

  function openEditServiceModal(project, entry) {
    if (!entry || !entry.raw) return;
    state.modal = { type: 'edit', entryId: entry.id };
    const extras = entry.extraUrls || [];
    openModal(`<div class="ph-modal">
      <div class="ph-modal-head">
        <h3>编辑配置 · ${esc(project.name)}</h3>
        <button id="ph-m-close" class="ph-icon-btn" type="button" aria-label="关闭">${ICONS.close}</button>
      </div>
      <form id="ph-edit-form">
        <div class="ph-modal-body">
          <div class="ph-form-grid">
            <div class="ph-field">
              <label for="ph-ed-name">服务名称</label>
              <input id="ph-ed-name" class="ph-input" value="${esc(entry.name)}" required>
            </div>
            <div class="ph-field">
              <label for="ph-ed-port">监听端口</label>
              <input id="ph-ed-port" class="ph-input mono ph-tnum" type="number" value="${entry.port || ''}">
            </div>
            <div class="ph-field span-2">
              <label for="ph-ed-cmd">启动命令</label>
              <input id="ph-ed-cmd" class="ph-input mono" value="${esc(entry.command)}" required>
            </div>
            <div class="ph-field span-2">
              <label for="ph-ed-cwd">工作目录</label>
              <div class="ph-input-with-btn">
                <input id="ph-ed-cwd" class="ph-input mono" value="${esc(entry.cwd)}" placeholder="留空则为独立服务">
                <button id="ph-ed-pick-dir" class="ph-btn ph-btn-subtle" type="button">${ICONS.folder}<span>选择文件夹…</span></button>
              </div>
            </div>
            <div class="ph-field">
              <label for="ph-ed-url">主访问地址</label>
              <input id="ph-ed-url" class="ph-input mono" value="${esc(entry.raw.openUrl || entry.raw.url || '')}">
            </div>
            <div class="ph-field">
              <label for="ph-ed-ready">就绪检测</label>
              <select id="ph-ed-ready" class="ph-select">
                <option value="port" ${entry.readiness === 'port' ? 'selected' : ''}>端口监听</option>
                <option value="http" ${entry.readiness === 'http' ? 'selected' : ''}>HTTP 响应</option>
                <option value="none" ${entry.readiness === 'none' ? 'selected' : ''}>不检测</option>
              </select>
            </div>
            <div class="ph-field span-2">
              <label>附加入口链接</label>
              <div id="ph-ed-extras" class="ph-extra-list">
                ${extras.map((u) => `<div class="ph-extra-row">
                  <input class="ph-input" data-ph-ex-label value="${esc(u.label)}" placeholder="名称">
                  <input class="ph-input mono" data-ph-ex-url value="${esc(u.url)}" placeholder="http://127.0.0.1:8000/docs">
                  <button class="ph-icon-btn" type="button" data-ph-rm-ex aria-label="移除">${ICONS.close}</button>
                </div>`).join('')}
              </div>
              <div><button id="ph-ed-add-ex" class="ph-btn ph-btn-ghost ph-btn-sm" type="button">${ICONS.plus}<span>添加链接</span></button></div>
            </div>
          </div>
          <div class="ph-switch-row">
            <div><div class="ph-switch-label">启动就绪后自动打开页面</div><div class="ph-switch-sub">仅在填写主访问地址时生效</div></div>
            <button id="ph-ed-auto-open" class="ph-toggle ${entry.autoOpen ? 'on' : ''}" type="button" role="switch" aria-checked="${entry.autoOpen}"></button>
          </div>
        </div>
        <div class="ph-modal-foot">
          <button id="ph-ed-delete" class="ph-btn ph-btn-danger-soft" type="button">${ICONS.trash}<span>删除服务</span></button>
          <div style="display:flex;gap:8px">
            <button id="ph-m-cancel" class="ph-btn ph-btn-subtle" type="button">取消</button>
            <button class="ph-btn ph-btn-primary" type="submit">保存</button>
          </div>
        </div>
      </form>
    </div>`);

    $('ph-m-close')?.addEventListener('click', closeModal);
    $('ph-m-cancel')?.addEventListener('click', closeModal);
    $('ph-ed-pick-dir')?.addEventListener('click', async () => {
      const p = await pickFolderNative();
      if (p && $('ph-ed-cwd')) $('ph-ed-cwd').value = p;
    });
    $('ph-ed-auto-open')?.addEventListener('click', (ev) => {
      ev.currentTarget.classList.toggle('on');
      ev.currentTarget.setAttribute('aria-checked', String(ev.currentTarget.classList.contains('on')));
    });
    $('ph-modal-root')?.querySelectorAll('[data-ph-rm-ex]').forEach((b) => b.addEventListener('click', () => b.closest('.ph-extra-row')?.remove()));
    $('ph-ed-add-ex')?.addEventListener('click', () => {
      const row = document.createElement('div');
      row.className = 'ph-extra-row';
      row.innerHTML = `<input class="ph-input" data-ph-ex-label placeholder="名称"><input class="ph-input mono" data-ph-ex-url placeholder="http://127.0.0.1:${entry.port || 8000}/docs"><button class="ph-icon-btn" type="button" data-ph-rm-ex>${ICONS.close}</button>`;
      row.querySelector('[data-ph-rm-ex]')?.addEventListener('click', () => row.remove());
      $('ph-ed-extras')?.appendChild(row);
    });
    $('ph-ed-delete')?.addEventListener('click', async () => {
      const idx = state.launchCfg.entries.findIndex((x) => x.id === entry.id);
      if (idx < 0) return;
      const removed = state.launchCfg.entries[idx];
      const nextEntries = state.launchCfg.entries.filter((x) => x.id !== entry.id);
      const ok = await saveLaunchConfig({ ...state.launchCfg, entries: nextEntries });
      if (!ok) return;
      state.selectedEntryId = null;
      closeModal();
      renderAll();
      showToast(`已删除「${removed.name || entry.name}」`, 'info', async () => {
        const restored = [...state.launchCfg.entries];
        restored.splice(Math.min(idx, restored.length), 0, removed);
        await saveLaunchConfig({ ...state.launchCfg, entries: restored });
        state.selectedEntryId = removed.id;
        renderAll();
      });
    });
    $('ph-edit-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const extraUrls = Array.from($('ph-ed-extras')?.querySelectorAll('.ph-extra-row') || [])
        .map((r) => ({ label: (r.querySelector('[data-ph-ex-label]')?.value || '').trim(), url: (r.querySelector('[data-ph-ex-url]')?.value || '').trim() }))
        .filter((x) => x.label && x.url);
      const updated = {
        ...entry.raw,
        name: ($('ph-ed-name')?.value || '').trim() || entry.name,
        command: ($('ph-ed-cmd')?.value || '').trim() || entry.command,
        cwd: ($('ph-ed-cwd')?.value || '').trim(),
        port: Number($('ph-ed-port')?.value) || 0,
        openUrl: ($('ph-ed-url')?.value || '').trim(),
        readiness: $('ph-ed-ready')?.value || 'port',
        autoOpen: Boolean($('ph-ed-auto-open')?.classList.contains('on')),
        extraUrls,
      };
      const nextEntries = state.launchCfg.entries.map((x) => (x.id === entry.id ? updated : x));
      const ok = await saveLaunchConfig({ ...state.launchCfg, entries: nextEntries });
      if (!ok) return;
      closeModal();
      renderAll();
    });
  }

  function openNewServiceModal(targetProject) {
    state.modal = { type: 'new-service' };
    openModal(`<div class="ph-modal">
      <div class="ph-modal-head">
        <h3>${targetProject ? `添加服务 · ${esc(targetProject.name)}` : '新建服务'}</h3>
        <button id="ph-m-close" class="ph-icon-btn" type="button" aria-label="关闭">${ICONS.close}</button>
      </div>
      <form id="ph-new-svc-form">
        <div class="ph-modal-body">
          <div class="ph-field"><label for="ph-add-name">服务名称</label><input id="ph-add-name" class="ph-input" placeholder="例如：管理端前端" required></div>
          <div class="ph-field"><label for="ph-add-cmd">启动命令</label><input id="ph-add-cmd" class="ph-input mono" placeholder="例如：pnpm dev --port 5173" required></div>
          <div class="ph-field"><label for="ph-add-cwd">工作目录（可选）</label><div class="ph-input-with-btn"><input id="ph-add-cwd" class="ph-input mono" value="${esc((targetProject && targetProject.path) || '')}" placeholder="留空则为独立服务"><button id="ph-add-pick-dir" class="ph-btn ph-btn-subtle" type="button">${ICONS.folder}<span>选择文件夹…</span></button></div></div>
          <div class="ph-form-grid">
            <div class="ph-field"><label for="ph-add-port">端口（可选）</label><input id="ph-add-port" class="ph-input mono ph-tnum" type="number" placeholder="5173"></div>
            <div class="ph-field"><label for="ph-add-url">访问地址（可选）</label><input id="ph-add-url" class="ph-input mono" placeholder="http://127.0.0.1:5173"></div>
          </div>
        </div>
        <div class="ph-modal-foot end">
          <button id="ph-m-cancel" class="ph-btn ph-btn-subtle" type="button">取消</button>
          <button class="ph-btn ph-btn-primary" type="submit">添加</button>
        </div>
      </form>
    </div>`);

    $('ph-m-close')?.addEventListener('click', closeModal);
    $('ph-m-cancel')?.addEventListener('click', closeModal);
    $('ph-add-pick-dir')?.addEventListener('click', async () => {
      const p = await pickFolderNative();
      if (p && $('ph-add-cwd')) $('ph-add-cwd').value = p;
    });
    $('ph-new-svc-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = ($('ph-add-name')?.value || '').trim();
      const command = ($('ph-add-cmd')?.value || '').trim();
      const cwd = ($('ph-add-cwd')?.value || '').trim();
      const port = Number($('ph-add-port')?.value) || 0;
      const openUrl = ($('ph-add-url')?.value || '').trim() || (port > 0 ? `http://127.0.0.1:${port}` : '');
      if (!name || !command) return;
      const persisted = targetProject ? ensurePersistedProject(targetProject) : null;
      const id = `ent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const entry = { id, projectId: persisted ? persisted.id : undefined, name, command, cwd, port, openUrl, readiness: port > 0 ? 'port' : 'none', autoOpen: false, extraUrls: [] };
      const ok = await saveLaunchConfig({ ...state.launchCfg, entries: [...state.launchCfg.entries, entry] });
      if (!ok) return;
      if (persisted) await saveHub();
      state.selectedId = persisted ? persisted.id : `launch:${normPath(cwd) || `entry:${id}`}`;
      state.selectedEntryId = id;
      closeModal();
      recomputeOrder();
      renderAll();
    });
  }

  function openRootsModal() {
    state.modal = { type: 'roots' };
    const render = () => {
      openModal(`<div class="ph-modal">
        <div class="ph-modal-head">
          <h3>扫描目录与设置</h3>
          <button id="ph-m-close" class="ph-icon-btn" type="button" aria-label="关闭">${ICONS.close}</button>
        </div>
        <div class="ph-modal-body">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <span style="font-size:12px;color:var(--text)">自动扫描目录下的本地项目与启动脚本</span>
            <button id="ph-pick-root-btn" class="ph-btn ph-btn-primary ph-btn-sm" type="button">${ICONS.folder}<span>选择文件夹…</span></button>
          </div>
          <div class="ph-input-with-btn">
            <input id="ph-scan-root-input" class="ph-input mono" placeholder="或直接输入目录路径后添加">
            <button id="ph-add-root-btn" class="ph-btn ph-btn-subtle" type="button">添加</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:7px">
            ${state.hub.scanRoots.length ? state.hub.scanRoots.map((r, idx) => `<div class="ph-root-item">
              <div class="ph-root-path" title="${esc(r)}">${esc(r)}</div>
              <button class="ph-icon-btn" type="button" data-ph-rm-root="${idx}" title="移除目录" aria-label="移除目录">${ICONS.close}</button>
            </div>`).join('') : '<div style="font-size:12px;color:var(--text-dim);padding:6px 0">暂未添加扫描目录。</div>'}
          </div>
          <div class="ph-switch-row">
            <div><div class="ph-switch-label">关闭窗口后后台保留运行</div><div class="ph-switch-sub">保持托管服务运行，下次打开自动恢复</div></div>
            <button id="ph-keep-toggle" class="ph-toggle ${state.launchCfg.keepOnExit !== false ? 'on' : ''}" type="button" role="switch" aria-checked="${state.launchCfg.keepOnExit !== false}"></button>
          </div>
        </div>
        <div class="ph-modal-foot">
          <button id="ph-m-rescan" class="ph-btn ph-btn-subtle" type="button">${ICONS.refresh}<span>立即扫描</span></button>
          <button id="ph-m-done" class="ph-btn ph-btn-primary" type="button">完成</button>
        </div>
      </div>`);

      $('ph-m-close')?.addEventListener('click', closeModal);
      $('ph-m-done')?.addEventListener('click', closeModal);
      $('ph-m-rescan')?.addEventListener('click', async () => { closeModal(); await runScan(); });
      $('ph-pick-root-btn')?.addEventListener('click', async () => {
        const picked = await pickFolderNative();
        if (!picked) return;
        if (!state.hub.scanRoots.some((r) => normPath(r) === normPath(picked))) {
          state.hub.scanRoots.push(picked);
          await saveHub();
        }
        render();
        await runScan();
      });
      $('ph-add-root-btn')?.addEventListener('click', async () => {
        const val = ($('ph-scan-root-input')?.value || '').trim();
        if (!val) return;
        if (!state.hub.scanRoots.some((r) => normPath(r) === normPath(val))) {
          state.hub.scanRoots.push(val);
          await saveHub();
        }
        render();
      });
      $('ph-keep-toggle')?.addEventListener('click', async () => {
        const next = state.launchCfg.keepOnExit === false;
        state.launchCfg.keepOnExit = next;
        if (L() && typeof L().setKeep === 'function') await L().setKeep(next);
        render();
      });
      $('ph-modal-root')?.querySelectorAll('[data-ph-rm-root]').forEach((b) => {
        b.addEventListener('click', async () => {
          const idx = Number(b.dataset.phRmRoot);
          const removed = state.hub.scanRoots[idx];
          if (removed === undefined) return;
          state.hub.scanRoots.splice(idx, 1);
          await saveHub();
          render();
          showToast(`已移除扫描目录`, 'info', async () => {
            state.hub.scanRoots.splice(Math.min(idx, state.hub.scanRoots.length), 0, removed);
            await saveHub();
            if (state.modal && state.modal.type === 'roots') render();
          });
        });
      });
    };
    render();
  }

  function openGroupModal(grp) {
    state.modal = { type: 'group' };
    const picked = new Set((grp && Array.isArray(grp.entryIds)) ? grp.entryIds : []);
    const allEntries = state.launchCfg.entries.map((e) => ({
      entry: e,
      project: getAllProjects().find((p) => hubMatchesLaunchEntry(p, e) || (p.launchEntryIds && p.launchEntryIds.includes(e.id))) || null,
    }));

    openModal(`<div class="ph-modal ph-modal-sm">
      <div class="ph-modal-head">
        <h3>${grp ? '编辑项目组' : '新建项目组'}</h3>
        <button id="ph-m-close" class="ph-icon-btn" type="button" aria-label="关闭">${ICONS.close}</button>
      </div>
      <form id="ph-grp-form">
        <div class="ph-modal-body">
          <div class="ph-field">
            <label for="ph-grp-name">分组名称</label>
            <input id="ph-grp-name" class="ph-input" value="${esc((grp && grp.name) || '')}" placeholder="例如：联调服务组" required>
          </div>
          <div class="ph-field">
            <label>成员服务</label>
            <div class="ph-pick-list">
              ${allEntries.map(({ project, entry }) => `<label class="ph-pick-row">
                <input type="checkbox" value="${esc(entry.id)}" ${picked.has(entry.id) ? 'checked' : ''}>
                <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc((project && project.name) || entry.name)} · <span style="color:var(--text-dim)">${esc(entry.name)}</span></span>
              </label>`).join('')}
            </div>
          </div>
        </div>
        <div class="ph-modal-foot ${grp ? '' : 'end'}">
          ${grp ? `<button id="ph-grp-del" class="ph-btn ph-btn-danger-soft" type="button">删除分组</button>` : ''}
          <div style="display:flex;gap:8px">
            <button id="ph-m-cancel" class="ph-btn ph-btn-subtle" type="button">取消</button>
            <button class="ph-btn ph-btn-primary" type="submit">保存</button>
          </div>
        </div>
      </form>
    </div>`);

    $('ph-m-close')?.addEventListener('click', closeModal);
    $('ph-m-cancel')?.addEventListener('click', closeModal);
    $('ph-grp-del')?.addEventListener('click', async () => {
      state.hub.groups = state.hub.groups.filter((x) => x.id !== grp.id);
      await saveHub();
      ensureValidGroupSelection();
      if (!findProjectById(state.selectedId)) {
        const first = orderedProjects()[0];
        state.selectedId = first ? first.id : null;
        state.selectedEntryId = first ? (entriesForProject(first)[0]?.id || null) : null;
      }
      closeModal();
      renderAll();
    });
    $('ph-grp-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = ($('ph-grp-name')?.value || '').trim();
      const entryIds = Array.from($('ph-grp-form')?.querySelectorAll('input[type="checkbox"]:checked') || []).map((c) => c.value);
      if (!name) return;
      if (grp) {
        grp.name = name;
        grp.entryIds = entryIds;
      } else {
        const created = { id: `grp-${Date.now()}`, name, entryIds };
        state.hub.groups.push(created);
        state.scope = 'groups';
        const firstHit = entryIds.length ? findEntryById(entryIds[0]) : null;
        if (firstHit && firstHit.project) {
          state.selectedId = firstHit.project.id;
          state.selectedEntryId = firstHit.entry.id;
        }
      }
      await saveHub();
      closeModal();
      renderAll();
    });
  }

  function renderAll() {
    if (!state.shellBuilt) buildShell();
    updateStripBadge();
    renderNav();
    renderMain();
    renderTopbarService();
    renderCodeLogDrawer();
  }

  /* ---------- Polling & Global Listeners ---------- */
  function syncPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    const needLogs = (state.visible && state.selectedEntryId && (state.layoutMode === 'list' || state.drawerOpen)) || (!state.visible && state.codeLogOpen);
    if (!needLogs) return;
    pollTimer = setInterval(async () => {
      if (state.visible) {
        await refreshLaunchState();
        const targetId = state.selectedEntryId;
        if (targetId) await refreshLogsFor(targetId);
        updateStripBadge();
        if (state.layoutMode === 'list' || state.drawerOpen) {
          const box = $('ph-console-body');
          if (box && targetId) {
            box.innerHTML = renderLogLines(state.logsByEntryId[targetId] || []);
            if (state.logPinned) box.scrollTop = box.scrollHeight;
          }
        }
      } else if (state.codeLogOpen) {
        const e = activeCodeEntry();
        if (e && e.raw) {
          await refreshLogsFor(e.id);
          renderCodeLogDrawer();
        }
      }
    }, 2600);
  }

  function bindGlobalListeners() {
    if (listenersBound || typeof document === 'undefined') return;
    listenersBound = true;

    document.addEventListener('click', () => {
      let dirty = false;
      if (state.urlMenuOpen) { state.urlMenuOpen = false; dirty = true; }
      if (state.svcPopoverOpen) { state.svcPopoverOpen = false; renderTopbarService(); }
      if (dirty && state.visible) renderMain();
    });

    document.addEventListener('keydown', (ev) => {
      if (!state.visible && !state.svcPopoverOpen && !state.modal) return;
      const activeEl = document.activeElement;
      const tag = activeEl && activeEl.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(activeEl && activeEl.isContentEditable);

      if (ev.key === 'Escape') {
        if (state.modal) { closeModal(); return; }
        if (state.svcPopoverOpen) { state.svcPopoverOpen = false; renderTopbarService(); return; }
        if (state.urlMenuOpen) { state.urlMenuOpen = false; if (state.layoutMode === 'cards') renderCardDrawer(); else renderMain(); return; }
        if (state.layoutMode === 'cards' && state.drawerExpanded) { state.drawerExpanded = false; renderCardDrawer(); return; }
        if (state.layoutMode === 'cards' && state.drawerOpen) { state.drawerOpen = false; renderCardsGrid(); renderCardDrawer(); return; }
        if (state.query) {
          state.query = '';
          const si = $(state.layoutMode === 'cards' ? 'ph-card-search' : 'ph-search');
          if (si) { si.value = ''; si.blur(); }
          renderAll();
        }
        return;
      }

      if (!state.visible || state.modal) return;

      if (ev.key === '/' && !typing && !(state.layoutMode === 'cards' && state.drawerExpanded)) {
        ev.preventDefault();
        $(state.layoutMode === 'cards' ? 'ph-card-search' : 'ph-search')?.focus();
        return;
      }

      if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && !typing && state.scope !== 'groups' && !(state.layoutMode === 'cards' && state.drawerExpanded)) {
        const items = visibleProjects();
        if (!items.length) return;
        ev.preventDefault();
        const curIdx = items.findIndex((p) => p.id === (state.kbId || state.selectedId));
        const nextIdx = ev.key === 'ArrowDown' ? (curIdx + 1) % items.length : (curIdx - 1 + items.length) % items.length;
        state.kbId = items[nextIdx].id;
        if (state.layoutMode === 'list') selectProject(state.kbId);
        else renderCardsGrid();
        return;
      }

      if (ev.key === 'Enter' && !typing && state.kbId && state.scope !== 'groups' && !(state.layoutMode === 'cards' && state.drawerExpanded)) {
        ev.preventDefault();
        selectProject(state.kbId, state.layoutMode === 'cards' ? { openDrawer: true } : {});
      }
    });

    if (L() && typeof L().onChanged === 'function' && !unsubLaunchChanged) {
      unsubLaunchChanged = L().onChanged(async () => {
        await refreshLaunchState();
        await refreshPorts();
        updateStripBadge();
        if (state.visible) renderAll();
        else { renderTopbarService(); renderCodeLogDrawer(); }
      });
    }
  }

  /* ---------- Public Lifecycle ---------- */
  function init() {
    if (state.inited) return;
    state.inited = true;
    const stripBtn = $('tool-launch');
    if (stripBtn) {
      stripBtn.setAttribute('aria-label', '项目与服务');
      stripBtn.setAttribute('title', '项目与服务');
      if (!$('ph-strip-badge')) {
        const badge = document.createElement('span');
        badge.id = 'ph-strip-badge';
        badge.hidden = true;
        stripBtn.appendChild(badge);
      }
    }
    ensureOverlays();
    bindGlobalListeners();
    const sbBtn = $('ph-sb-running');
    if (sbBtn && !sbBtn.dataset.phBound) {
      sbBtn.dataset.phBound = '1';
      sbBtn.addEventListener('click', () => {
        state.scope = 'running';
        if (APP() && typeof APP().switchTool === 'function') APP().switchTool('launch');
        else show();
      });
    }
    refreshLaunchState().then(() => refreshPorts()).then(() => {
      updateStripBadge();
      renderTopbarService();
    });
  }

  async function show() {
    init();
    state.visible = true;
    state.svcPopoverOpen = false;
    if (typeof document !== 'undefined' && document.body) document.body.classList.add('ph-active');
    const root = $('project-hub-main');
    if (root) root.classList.remove('hidden');
    if (!state.shellBuilt) buildShell();
    renderAll();
    await loadAllData();
  }

  function hide() {
    state.visible = false;
    if (typeof document !== 'undefined' && document.body) document.body.classList.remove('ph-active');
    const root = $('project-hub-main');
    if (root) root.classList.add('hidden');
    renderTopbarService();
    renderCodeLogDrawer();
    syncPolling();
  }

  async function refresh() {
    await loadAllData();
  }

  function syncActiveProject(projectPath) {
    state.activeProjectPath = String(projectPath || '');
    renderTopbarService();
    renderCodeLogDrawer();
  }

  return { init, show, hide, refresh, syncActiveProject };
})();

if (typeof window !== 'undefined') window.ProjectHub = ProjectHub;
