// 会话是位置记录：遇到已删文件或旧格式自动静默跳过并按最新状态自愈；
// 恢复在途不写空快照，真遇损坏 JSON 时在后台静默留一份备份，不在状态栏常驻打扰。
// 持久化施加硬上限（expanded <= 200、tabs <= 120）并自动瘦身旧膨胀数据，防止单键膨胀到 MB 级拖垮镜像与主线程。
const Session = (() => {
  // 会话按项目隔离：每个项目记住自己的标签
  const KEY = (root = App.root) => 'myide-session:' + (root || '');
  const CURRENT_KEY = root => 'myide-session-current:' + root;
  const BACKUP_PREFIX = root => 'myide-session-backup:' + root + ':';
  const MAX_EXPANDED = 200;
  const MAX_EXPANDED_DEPTH = 20;
  const MAX_TABS = 120;
  const MAX_PANES = 8;
  const AUTO_SLIM_BYTES = 128 * 1024;
  // 活动标签加载有界等待预算：快速小文件与内存测试在预算内完成，
  // 遇到大文件或慢盘/绿盾阻塞时不死等，立即解耦返回并由后台带竞态守卫收尾。
  const DEFAULT_LOAD_WAIT_MS = 60;

  const reports = new Map();
  const lastSavedByRoot = new Map();
  let timer = null, sequence = 0, restoring = null;
  const tools = new Set(['project','outline','git','launch','db','browser','log','quick-launch','bookshelf','study']);
  const pathKey = p => DocumentPaths.key(p);
  function validPath(p, root) {
    return !!root && typeof p === 'string' && p.length > 0 && p.length <= 4096 && !/[\0\r\n]/.test(p)
      && /^(?:[a-z]:[\\/]|[\\/])/i.test(p) && !p.split(/[\\/]/).some(x => x === '.' || x === '..')
      && DocumentPaths.contains(root, p);
  }
  const current = run => restoring === run && App.root === run.root && sequence === run.sequence;
  const runAlive = run => App.root === run.root && sequence === run.sequence;

  function relativeDepth(p, root) {
    const rk = pathKey(root).replace(/\/+$/, '');
    const pk = pathKey(p).replace(/\/+$/, '');
    if (pk === rk) return 0;
    const rel = pk.startsWith(rk + '/') ? pk.slice(rk.length + 1) : pk;
    return rel ? rel.split('/').filter(Boolean).length : 0;
  }

  function sanitizeExpanded(list, root) {
    if (!Array.isArray(list)) return [];
    const rootKey = pathKey(root);
    const seen = new Set();
    const candidates = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!validPath(p, root)) continue;
      const pk = pathKey(p);
      if (pk === rootKey || seen.has(pk)) continue;
      const depth = relativeDepth(p, root);
      if (depth < 1 || depth > MAX_EXPANDED_DEPTH) continue;
      seen.add(pk);
      candidates.push({ p, depth, order: i });
    }
    if (candidates.length <= MAX_EXPANDED) return candidates.map(c => c.p);
    // 超限时按较浅目录层级优先保留，确保顶层工作区结构完整且体积有界
    candidates.sort((a, b) => a.depth - b.depth || a.order - b.order);
    return candidates.slice(0, MAX_EXPANDED).map(c => c.p);
  }

  function compactTabEntry(it) {
    const item = typeof it === 'string' ? { p: it } : it;
    if (!item || typeof item.p !== 'string') return null;
    const scroll = Number.isFinite(item.s) && item.s >= 0 ? item.s : 0;
    const line = Number.isSafeInteger(item.l) && item.l >= 1 ? item.l : null;
    return {
      p: item.p,
      s: scroll,
      l: line,
      ...(item.dir === true ? { dir: true } : {}),
      ...(item.reader === true ? { reader: true } : {}),
      ...(item.f === true ? { f: true } : {}),
      ...(item.preview === true ? { preview: true } : {}),
    };
  }

  function sanitizeTabs(list, root, activePath) {
    if (!Array.isArray(list)) return [];
    const rootKey = pathKey(root);
    const seen = new Set();
    const cleaned = [];
    for (const raw of list) {
      const item = compactTabEntry(raw);
      if (!item || !validPath(item.p, root)) continue;
      const pk = pathKey(item.p);
      if (pk === rootKey || seen.has(pk)) continue;
      seen.add(pk);
      cleaned.push(item);
    }
    if (cleaned.length <= MAX_TABS) return cleaned;
    // 超限时优先保留活动标签、固定标签与最近打开的末尾普通标签，同时保持原始相对顺序
    const activeKey = activePath && validPath(activePath, root) ? pathKey(activePath) : null;
    const keepIdx = new Set();
    for (let i = 0; i < cleaned.length; i++) {
      const t = cleaned[i];
      if (t.f === true || (activeKey && pathKey(t.p) === activeKey)) keepIdx.add(i);
    }
    for (let i = cleaned.length - 1; i >= 0 && keepIdx.size < MAX_TABS; i--) {
      keepIdx.add(i);
    }
    const kept = [];
    for (let i = 0; i < cleaned.length && kept.length < MAX_TABS; i++) {
      if (keepIdx.has(i)) kept.push(cleaned[i]);
    }
    return kept;
  }

  function sanitizeEditorLayout(layout, tabKeys) {
    if (!layout || typeof layout !== 'object' || Array.isArray(layout)) return undefined;
    const rawPanes = Array.isArray(layout.panes) ? layout.panes.slice(0, MAX_PANES) : [];
    const panes = rawPanes.map(pane => {
      if (!pane || typeof pane !== 'object') return { path: null, tabs: [] };
      const pSeen = new Set();
      const paneTabs = [];
      for (const p of (Array.isArray(pane.tabs) ? pane.tabs : [])) {
        if (typeof p !== 'string') continue;
        const pk = pathKey(p);
        if (!tabKeys.has(pk) || pSeen.has(pk)) continue;
        pSeen.add(pk);
        paneTabs.push(p);
      }
      const panePath = typeof pane.path === 'string' && tabKeys.has(pathKey(pane.path)) ? pane.path : null;
      return { path: panePath, tabs: paneTabs };
    });
    const out = { panes };
    if (typeof layout.orientation === 'string') out.orientation = layout.orientation;
    if (Number.isInteger(layout.activeIndex) && layout.activeIndex >= 0 && layout.activeIndex < panes.length) {
      out.activeIndex = layout.activeIndex;
    }
    if (Array.isArray(layout.ratios)) {
      out.ratios = layout.ratios.slice(0, MAX_PANES).filter(n => Number.isFinite(n) && n > 0);
    }
    if (typeof layout.ratio === 'number' && Number.isFinite(layout.ratio)) out.ratio = layout.ratio;
    if (typeof layout.visible === 'boolean') out.visible = layout.visible;
    return out;
  }

  function sanitizeState(state, root) {
    const tabs = sanitizeTabs(state.tabs, root, state.active);
    const tabKeys = new Set(tabs.map(t => pathKey(t.p)));
    const active = typeof state.active === 'string' && validPath(state.active, root) && tabKeys.has(pathKey(state.active))
      ? state.active
      : null;
    const tool = tools.has(state.tool) ? state.tool : undefined;
    const editorLayout = sanitizeEditorLayout(state.editorLayout, tabKeys);
    const expanded = sanitizeExpanded(state.expanded, root);
    const cleaned = { tabs, active, expanded };
    if (tool !== undefined) cleaned.tool = tool;
    if (editorLayout !== undefined) cleaned.editorLayout = editorLayout;
    return cleaned;
  }

  function shouldAutoSlim(source, state) {
    if (typeof source === 'string' && source.length > AUTO_SLIM_BYTES) return true;
    if (Array.isArray(state.expanded) && state.expanded.length > MAX_EXPANDED) return true;
    if (Array.isArray(state.tabs) && state.tabs.length > MAX_TABS) return true;
    return false;
  }

  function silentBackupCorrupt(root, raw) {
    if (!root || !raw) return null;
    try {
      const prefix = BACKUP_PREFIX(root);
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(prefix) && localStorage.getItem(k) === raw) return k;
      }
      const key = prefix + Date.now() + '-' + (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
      localStorage.setItem(key, raw);
      return key;
    } catch { return null; }
  }

  function capture(root) {
    const rootPrefix = root;
    const rawTabs = Viewer.openTabs
      .filter((t) => !t.dirty && !t.lockedBook && validPath(t.path, rootPrefix))
      .map((t) => {
        let line = null;
        try {
          const cmState = Viewer.editorFor?.(t)?.view.state || t === Viewer.activeTab && Viewer.cm?.view?.state || t.cmState;
          if (cmState && cmState.selection) {
            line = cmState.doc.lineAt(cmState.selection.main.head).number;
          }
        } catch {}
        return { p: t.path, s: Number.isFinite(t.scrollTop) && t.scrollTop >= 0 ? t.scrollTop : 0, l: line, ...(t.dir?{dir:true}:{}), ...(t.reader?{reader:true}:{}),...(t.pinned?{f:true}:{}),...(t.retention==='preview'?{preview:true}:{}) };
      });
    const active = Viewer.activeTab;
    const tabs = sanitizeTabs(rawTabs, rootPrefix, active?.path);
    const tabKeys = new Set(tabs.map(t => pathKey(t.p)));
    const paneState = Viewer.paneState?.();
    const editorLayout = paneState ? {
      ...paneState,
      panes: (paneState.panes || []).slice(0, MAX_PANES).map(pane => ({
        path: pane.path && tabKeys.has(pathKey(pane.path)) ? pane.path : null,
        tabs: (pane.tabs || []).filter(p => tabKeys.has(pathKey(p))),
      })),
    } : undefined;
    return {
      tabs,
      active: active && tabKeys.has(pathKey(active.path)) ? active.path : null,
      tool: App.getTool(),
      editorLayout,
      expanded: window.Tree ? sanitizeExpanded(Tree.getExpandedPaths(), root) : [],
    };
  }

  function publish(root, state, expected) {
    if (!root || App.root !== root) return { ok: false, stale: true };
    if (restoring?.root === root) return { ok: false, protected: true };
    try {
      const storageKey = KEY(root);
      const currentStored = localStorage.getItem(storageKey);
      if (expected !== undefined && currentStored !== expected) {
        return { ok: false, stale: true };
      }
      const next = JSON.stringify(state);
      const hasLegacyCurrent = !!localStorage.getItem(CURRENT_KEY(root));
      // 内容未变化且无待合并旁存键时直接跳过写盘，避免触发 SettingsStore 无效序列化与镜像落盘
      if (currentStored === next && !hasLegacyCurrent) {
        lastSavedByRoot.set(root, next);
        const report = reports.get(root);
        if (report) { report.blocked = false; report.status = 'ready'; }
        return { ok: true, unchanged: true };
      }
      localStorage.setItem(storageKey, next);
      lastSavedByRoot.set(root, next);
      if (hasLegacyCurrent) {
        try { localStorage.removeItem(CURRENT_KEY(root)); } catch {}
      }
      const report = reports.get(root);
      if (report) { report.blocked = false; report.status = 'ready'; }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  // 保存（viewer.renderTabs 每次标签变化都会调用，400ms 防抖；
  // 防抖期内不再重复 capture 与读取 localStorage，到期后无变化直接跳过写盘；优先在空闲帧序列化）
  function save() {
    clearTimeout(timer);
    const spaceMode = window.App?.getSpaceMode?.();
    if (spaceMode === 'bookshelf' || spaceMode === 'browser' || window.Viewer?.getWorkspaceKey?.() === 'bookshelf') return;
    const root = App.root;
    if (!root || restoring?.root === root) return;
    const runSave = () => {
      if (!root || App.root !== root || restoring?.root === root) return;
      try {
        const state = capture(root);
        const next = JSON.stringify(state);
        if (lastSavedByRoot.get(root) === next && localStorage.getItem(KEY(root)) === next && !localStorage.getItem(CURRENT_KEY(root))) {
          return;
        }
        publish(root, state);
      } catch {}
    };
    timer = setTimeout(() => {
      timer = null;
      if (!root || App.root !== root || restoring?.root === root) return;
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(runSave, { timeout: 600 });
      } else {
        runSave();
      }
    }, 400);
  }

  // 立即保存（切换项目前调用，防止旧项目会话丢失）
  function saveNow() {
    clearTimeout(timer);
    timer = null;
    const spaceMode = window.App?.getSpaceMode?.();
    if (spaceMode === 'bookshelf' || spaceMode === 'browser' || window.Viewer?.getWorkspaceKey?.() === 'bookshelf') return { ok: true };
    if (!App.root) return { ok: true };
    if (restoring?.root === App.root) return { ok: false, protected: true };
    try { return publish(App.root, capture(App.root), localStorage.getItem(KEY())); }
    catch (error) { return { ok: false, error: error.message }; }
  }

  async function restore(opts = {}) {
    clearTimeout(timer);
    timer = null;
    document.getElementById('session-recovery-status')?.remove();
    const waitBudgetMs = Number.isFinite(opts?.waitBudgetMs) && opts.waitBudgetMs >= 0
      ? opts.waitBudgetMs
      : DEFAULT_LOAD_WAIT_MS;
    const run = { root: App.root, sequence: ++sequence, waitBudgetMs };
    const report = { raw: null, entries: [], errors: [], blocked: false, status: 'restoring', backups: [], asyncLoading: false, slimmed: null };
    restoring = run; reports.set(run.root, report);
    const fail = (part, error) => report.errors.push({ part, error: String(error?.message || error) });
    try { await restoreInto(run, report, fail); } catch (error) {
      fail('读取会话', error);
      const backupKey = silentBackupCorrupt(run.root, report.raw);
      if (backupKey) { report.backups.push(backupKey); report.backupKey = backupKey; }
    } finally {
      if (current(run)) {
        report.blocked = false;
        report.status = report.status === 'empty' ? 'empty' : 'ready';
        restoring = null;
      } else {
        report.status = 'stale';
        if (restoring === run) restoring = null;
      }
    }
    return JSON.parse(JSON.stringify({
      root: run.root,
      entries: report.entries,
      errors: report.errors,
      blocked: report.blocked,
      status: report.status,
      ...(report.restoredExpanded ? { restoredExpanded: true } : {}),
      ...(report.asyncLoading ? { asyncLoading: true } : {}),
      ...(report.slimmed ? { slimmed: report.slimmed } : {}),
    }));
  }

  async function restoreInto(run, report, fail) {
    const root = run.root;
    report.raw = localStorage.getItem(KEY(root));
    report.currentRaw = localStorage.getItem(CURRENT_KEY(root));
    if (!report.raw && !report.currentRaw) { report.status = 'empty'; return; }
    let source = report.raw;
    let usedLegacyCurrent = false;
    if (report.currentRaw) {
      try {
        const saved = JSON.parse(report.currentRaw);
        if (saved && saved.base === report.raw && saved.state && typeof saved.state === 'object' && !Array.isArray(saved.state)) {
          source = JSON.stringify(saved.state);
          usedLegacyCurrent = true;
        }
      } catch {
        try { localStorage.removeItem(CURRENT_KEY(root)); } catch {}
      }
    }
    let state = JSON.parse(source);
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw Error('会话格式无效');

    // 自动瘦身旧膨胀数据（例如历史积累的数万条 expanded 或超限 tabs），回写精简快照避免反复撑爆镜像
    if (shouldAutoSlim(source, state)) {
      const cleaned = sanitizeState(state, root);
      const cleanedJson = JSON.stringify(cleaned);
      if (cleanedJson.length < source.length) {
        state = cleaned;
        if (!usedLegacyCurrent && localStorage.getItem(KEY(root)) === report.raw) {
          try {
            localStorage.setItem(KEY(root), cleanedJson);
            report.raw = cleanedJson;
            lastSavedByRoot.set(root, cleanedJson);
            report.slimmed = { beforeBytes: source.length, afterBytes: cleanedJson.length };
          } catch {}
        } else {
          report.slimmed = { beforeBytes: source.length, afterBytes: cleanedJson.length };
        }
      }
    } else if (!usedLegacyCurrent && typeof report.raw === 'string') {
      lastSavedByRoot.set(root, report.raw);
    }

    const list = state.tabs === undefined ? [] : state.tabs, seen = new Set();
    if (!Array.isArray(list)) fail('标签列表', '标签列表格式无效');
    const add = (it, part) => {
      if (!current(run)) return;
      const item = typeof it === 'string' ? { p: it } : it;
      if (!item || !validPath(item.p, root) || pathKey(item.p) === pathKey(root)) { fail(part, '文件路径无效或不属于当前项目'); return; }
      if (seen.has(pathKey(item.p))) return; seen.add(pathKey(item.p));
      let scroll = item.s ?? 0, line = item.l ?? null;
      if (!Number.isFinite(scroll) || scroll < 0) { fail(part, '滚动位置无效，按默认位置恢复'); scroll = 0; }
      if (line !== null && (!Number.isSafeInteger(line) || line < 1)) { fail(part, '行号无效，按默认位置恢复'); line = null; }
      const entry = { path: item.p, status: 'pending' }; report.entries.push(entry);
      try {
        const existing = Viewer.openTabs.find(t => pathKey(t.path) === pathKey(item.p));
        if (existing?.dirty) { entry.status = 'loaded'; entry.error = '保留当前未保存正文与位置'; return; }
        Viewer.addLazyTab(item.p, { scrollTop: scroll, line, pinned: item.f === true, preview: item.preview === true, reader: item.reader === true, dir: item.dir === true });
        const tab = Viewer.openTabs.find(t => pathKey(t.path) === pathKey(item.p));
        if (!tab) throw Error('标签正被关闭或迁移，可稍后重试');
        updateEntry(entry, tab);
      } catch (error) { entry.status = 'failed'; entry.error = error.message; }
    };
    if (Array.isArray(list)) Viewer.batchTabs(() => list.forEach((it, i) => add(it, '标签 ' + (i + 1))));
    if (!current(run)) return;

    let target = null;
    if (state.active != null) {
      if (validPath(state.active, root) && pathKey(state.active) !== pathKey(root)) {
        if (!seen.has(pathKey(state.active))) add(state.active, '活动标签');
        target = Viewer.openTabs.find(t => pathKey(t.path) === pathKey(state.active));
      } else fail('活动标签', '活动文件路径无效或不属于当前项目');
    } else if (report.entries.length) target = Viewer.openTabs.find(t => pathKey(t.path) === pathKey(report.entries[0].path));

    const finishTargetState = (isAsyncTail) => {
      if (!runAlive(run)) return false;
      if (!isAsyncTail) {
        if (!current(run) || localStorage.getItem(KEY(root)) !== report.raw || localStorage.getItem(CURRENT_KEY(root)) !== report.currentRaw) {
          if (current(run)) fail('记录版本', '恢复期间记录已变化');
          return false;
        }
      }
      const entry = report.entries.find(e => pathKey(e.path) === pathKey(target.path));
      if (entry) updateEntry(entry, target);
      if (Viewer.activeTab === target && !target.dirty && !target.error && target.restoreLine) {
        Viewer.revealLine(target.restoreLine);
        delete target.restoreLine;
      }
      return true;
    };

    let deferredPanes = false;
    if (target) {
      let loadPromise = null;
      try {
        Viewer.activate(Viewer.openTabs.indexOf(target), { history: false });
        loadPromise = target.loadPromise || null;
      } catch (error) {
        fail('活动标签', error);
      }
      if (loadPromise) {
        let settled = false;
        const tracked = Promise.resolve(loadPromise).then(
          () => ({ ok: true }),
          (error) => ({ ok: false, error })
        );
        let outcome = null;
        if (run.waitBudgetMs > 0) {
          let waitTimer = null;
          const budget = new Promise((resolve) => {
            waitTimer = setTimeout(() => resolve({ timedOut: true }), run.waitBudgetMs);
          });
          outcome = await Promise.race([
            tracked.then((r) => { settled = true; return r; }),
            budget,
          ]);
          clearTimeout(waitTimer);
        } else {
          outcome = { timedOut: true };
        }

        if (settled && !outcome.timedOut) {
          if (!outcome.ok) fail('活动标签', outcome.error);
          if (!finishTargetState(false)) return;
        } else {
          // 活动标签加载超出预算：解耦返回，不阻塞树展开与项目切换；后台带切项目竞态守卫收尾
          report.asyncLoading = true;
          deferredPanes = !!(state.editorLayout?.orientation && Viewer.restorePanes);
          tracked.then((res) => {
            if (!runAlive(run)) return;
            if (!res.ok) {
              fail('活动标签', res.error);
            }
            finishTargetState(true);
            if (deferredPanes && runAlive(run) && Viewer.restorePanes) {
              Promise.resolve(Viewer.restorePanes(state.editorLayout)).catch((err) => fail('编辑分屏', err));
            }
          });
        }
      } else {
        if (!finishTargetState(false)) return;
      }
    }

    if (!current(run)) return;
    if (!deferredPanes && state.editorLayout?.orientation && Viewer.restorePanes) {
      try { await Viewer.restorePanes(state.editorLayout); } catch (error) { fail('编辑分屏', error); }
    }
    if (!current(run)) return;
    if (state.expanded !== undefined) {
      if (!Array.isArray(state.expanded)) fail('目录展开', '目录展开记录格式无效');
      else {
        const expanded = state.expanded.filter(p => validPath(p, root));
        if (expanded.length !== state.expanded.length) fail('目录展开', '已跳过无效或其他项目的目录');
        const bounded = expanded.length > MAX_EXPANDED ? sanitizeExpanded(expanded, root) : expanded;
        try { if (window.Tree) { Tree.setExpandedPaths(bounded); report.restoredExpanded = true; } } catch (error) { fail('目录展开', error); }
      }
    }
    if (target && Viewer.activeTab === target) window.Tree?.select?.(target.path, 'file');
    const curSpace = window.App?.getSpaceMode?.() || 'dev';
    const toolAllowed = state.tool !== 'bookshelf' && (curSpace === 'study' ? state.tool === 'study' : state.tool !== 'study');
    if (state.tool != null) { if (!tools.has(state.tool)) fail('工具窗口', '工具名称无效'); else if (toolAllowed) { try { App.setTool(state.tool); } catch (error) { fail('工具窗口', error); } } }
  }

  function updateEntry(entry, tab) {
    entry.status = tab?.error || tab?.mode === 'error' ? 'failed' : tab?.lazy || tab?.mode == null ? 'pending' : 'loaded';
    if (entry.status === 'failed') entry.error = tab?.error || '文件无法读取';
  }

  function getRestoreReport(root = App.root) {
    const report = reports.get(root);
    return report ? JSON.parse(JSON.stringify({ root, entries: report.entries, errors: report.errors, blocked: report.blocked, status: report.status })) : null;
  }

  function showRestoreReport() { /* 状态栏常驻恢复弹窗入口已取消，改为静默自愈 */ }

  function pathsMoved(from, to) {
    // 未激活项目也有已存标签，不能只更新当前 Session 后等下一次打开旧路径失败。
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith('myide-session:')) continue;
      try {
        const state = JSON.parse(localStorage.getItem(key));
        if (!state || typeof state !== 'object') continue;
        if (Array.isArray(state.tabs)) state.tabs = state.tabs.map(t => typeof t === 'string' ? DocumentPaths.map(t, from, to) : { ...t, p: DocumentPaths.map(t.p, from, to) });
        if (state.active) state.active = DocumentPaths.map(state.active, from, to);
        if (Array.isArray(state.expanded)) state.expanded = state.expanded.map(p => DocumentPaths.map(p, from, to));
        if (state.editorLayout?.panes) state.editorLayout.panes = state.editorLayout.panes.map(pane => ({ ...pane, path: pane.path ? DocumentPaths.map(pane.path, from, to) : null, tabs: (pane.tabs || []).map(p => DocumentPaths.map(p, from, to)) }));
        const next = JSON.stringify(state);
        localStorage.setItem(key, next);
        lastSavedByRoot.set(key.slice('myide-session:'.length), next);
      } catch {}
    }
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith('myide-session-current:')) continue;
      try {
        const saved = JSON.parse(localStorage.getItem(key)), state = saved?.state;
        if (!state) continue;
        if (Array.isArray(state.tabs)) state.tabs = state.tabs.map(t => typeof t === 'string' ? DocumentPaths.map(t, from, to) : { ...t, p: DocumentPaths.map(t.p, from, to) });
        if (state.active) state.active = DocumentPaths.map(state.active, from, to);
        if (Array.isArray(state.expanded)) state.expanded = state.expanded.map(p => DocumentPaths.map(p, from, to));
        localStorage.setItem(key, JSON.stringify(saved));
      } catch {}
    }
    save();
  }

  return {
    save, saveNow, restore, pathsMoved, getRestoreReport, showRestoreReport,
    MAX_EXPANDED, MAX_TABS,
  };
})();
window.Session = Session;
