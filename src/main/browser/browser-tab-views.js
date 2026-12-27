// 一个标签持有一个网页实例；隐藏只摘视图，关闭才释放实例和页面脚本。
function createService({ createView, getWindow }) {
  const views = new Map(); let activeId = null;
  const isWcAlive = wc => {
    try { return !!(wc && (typeof wc.isDestroyed !== 'function' || !wc.isDestroyed())); } catch { return false; }
  };
  const isViewAlive = view => !!(view && isWcAlive(view.webContents));
  const safeContentView = () => {
    try {
      const win = getWindow?.();
      if (!win || win.isDestroyed?.()) return null;
      return win.contentView || null;
    } catch {
      return null;
    }
  };
  const detach = (view, contentView) => {
    if (!view) return;
    try {
      const target = contentView || safeContentView();
      if (!target) return;
      if (Array.isArray(target.children) && !target.children.includes(view)) return;
      target.removeChildView(view);
    } catch {}
  };
  const detachAll = contentView => {
    try {
      const target = contentView || safeContentView();
      if (!target) return;
      for (const view of views.values()) detach(view, target);
    } catch {}
  };
  const get = id => {
    const view = views.get(id);
    if (!view) return null;
    if (!isViewAlive(view)) {
      detach(view);
      views.delete(id);
      if (activeId === id) activeId = null;
      return null;
    }
    return view;
  };
  const ensure = (id = activeId || 'legacy') => {
    if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) throw Error('无效的浏览器标签');
    const existing = views.get(id);
    if (existing && !isViewAlive(existing)) {
      detach(existing);
      views.delete(id);
    }
    if (!views.has(id)) views.set(id, createView(id));
    return views.get(id);
  };
  const safeCloseView = (view, { immediate = false } = {}) => {
    const wc = view?.webContents;
    if (!isWcAlive(wc)) return;
    try { if (typeof wc.setAudioMuted === 'function') wc.setAudioMuted(true); } catch {}
    try { if (typeof wc.stop === 'function') wc.stop(); } catch {}
    let url = '';
    try { url = typeof wc.getURL === 'function' ? String(wc.getURL() || '') : ''; } catch {}
    const shouldUnloadBlank = !immediate
      && typeof wc.loadURL === 'function'
      && typeof wc.once === 'function'
      && url
      && url !== 'about:blank';
    if (!shouldUnloadBlank) {
      try { if (isWcAlive(wc)) wc.close(); } catch {}
      return;
    }
    try {
      const dbg = wc.debugger;
      if (dbg && typeof dbg.isAttached === 'function' && dbg.isAttached() && typeof dbg.detach === 'function') {
        dbg.detach();
      }
    } catch {}
    let settled = false;
    let fallbackTimer = null;
    let postLoadTimer = null;
    const clearTimers = () => {
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
      if (postLoadTimer) { clearTimeout(postLoadTimer); postLoadTimer = null; }
    };
    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimers();
      try { wc.removeListener?.('did-finish-load', onBlank); } catch {}
      try { wc.removeListener?.('destroyed', cleanup); } catch {}
    };
    const finish = () => {
      if (settled) return;
      cleanup();
      try { if (isWcAlive(wc)) wc.close(); } catch {}
    };
    const scheduleFinish = () => {
      if (settled || postLoadTimer) return;
      postLoadTimer = setTimeout(finish, 0);
      postLoadTimer.unref?.();
    };
    const onBlank = () => scheduleFinish();
    fallbackTimer = setTimeout(finish, 150);
    fallbackTimer.unref?.();
    try { wc.once('did-finish-load', onBlank); } catch {}
    try { wc.once('destroyed', cleanup); } catch {}
    try {
      Promise.resolve(wc.loadURL('about:blank')).catch(scheduleFinish);
    } catch {
      finish();
    }
  };
  return {
    ensure,
    get,
    detachAll,
    owns: view => { for (const v of views.values()) if (v === view) return true; return false; },
    list: () => {
      const alive = [];
      for (const [id, v] of [...views.entries()]) {
        if (isViewAlive(v)) alive.push(v);
        else { detach(v); views.delete(id); if (activeId === id) activeId = null; }
      }
      return alive;
    },
    get active() { return activeId ? get(activeId) : null; }, get activeId() { return activeId; },
    // ⚠ 顺序很重要：原来是「先把当前视图摘掉，再把 activeId 指向目标」。
    // 一旦目标标签自己的视图已销毁（渲染进程崩溃/被回收），get() 会删掉它的记录并返回 null，
    // 结果当前那个好视图被摘了、target 又没有，窗口就停在既无视图也无背景的纯黑帧上。
    // 必须先用 get(id) 判定目标是否真的活着（顺带就地清理死条目），确认可用才摘旧视图，
    // 且 activeId 绝不指向一个 views 里已不存在的 id。
    // 注意不能在这里 ensure()：标签页还没打开时 select 不该顺手造出一个空白视图
    // （tests/browser-tabs.test.js 明确断言 select('blank') 不新增视图）。
    select(id, { keepOldAttached = false } = {}) {
      const cur = this.active;
      const next = get(id);
      if (cur && cur !== next && !keepOldAttached) detach(cur);
      activeId = next ? id : null;
      return next;
    },
    activate(id, { keepOldAttached = false } = {}) {
      const cur = this.active;
      const next = ensure(id);
      if (cur && cur !== next && !keepOldAttached) detach(cur);
      activeId = id;
      return next;
    },
    remove(id) {
      const view = views.get(id);
      if (!view) return false;
      detach(view);
      views.delete(id);
      if (activeId === id) activeId = null;
      return true;
    },
    close(ids, { immediate = false } = {}) {
      for (const id of ids) {
        const view = views.get(id);
        if (!view) continue;
        detach(view);
        views.delete(id);
        if (activeId === id) activeId = null;
        safeCloseView(view, { immediate });
      }
    },
    // 后台标签节流治理：仅活跃且可见的标签或正在播放音频的后台标签关闭节流，
    // 非发声后台标签开启节流以降低 CPU/内存占用；切回时由 refreshBwViewPaint 解除节流并重绘。
    syncBackgroundThrottling({ activeView = null, hidden = false } = {}) {
      const targetActive = activeView || this.active;
      let updated = 0;
      for (const [id, view] of [...views.entries()]) {
        if (!isViewAlive(view)) {
          detach(view);
          views.delete(id);
          if (activeId === id) activeId = null;
          continue;
        }
        const wc = view.webContents;
        if (typeof wc.setBackgroundThrottling !== 'function') continue;
        const isActive = !hidden && view === targetActive;
        let isAudible = false;
        try { isAudible = typeof wc.isCurrentlyAudible === 'function' && !!wc.isCurrentlyAudible(); } catch {}
        const shouldThrottle = !(isActive || isAudible);
        try {
          wc.setBackgroundThrottling(shouldThrottle);
          updated++;
        } catch {}
      }
      return updated;
    },
    dispose() { this.close([...views.keys()], { immediate: true }); },
  };
}
function shouldThrottleView({ isActive = false, isAudible = false, hidden = false } = {}) {
  return !((!hidden && isActive) || isAudible);
}
module.exports = { createService, shouldThrottleView };
