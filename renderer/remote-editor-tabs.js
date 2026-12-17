// 远程多标签编辑工作区（独立模块，减少与远程面板其它期次的合并冲突）
// 基于 remote://<sessionId>/<remotePath> 虚拟路径与 window.myIDE.fs 直连 SFTP 读写，
// 优先挂载 CodeEditor（CM6），在无 CM6 的环境中自动降级为 textarea。
window.RemoteEditorTabs = (() => {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  let host = null;
  let tabBtn = null;
  let badgeEl = null;
  let dirtyDotEl = null;
  let initialized = false;
  let tabSeq = 0;

  const tabs = [];
  let activeTabId = null;
  let currentSid = null;
  let sessionsRef = new Map();
  let hooks = {
    onActivateEditor: () => {},
    onOpenFiles: () => {},
    onNotify: () => {},
    onSaved: () => {},
    onTabsChange: () => {},
  };

  const tabKey = (sid, remotePath) => `${sid}::${remotePath}`;
  const getTab = id => tabs.find(t => t.id === id) || null;
  const activeTab = () => getTab(activeTabId);

  function sessionOf(sid) {
    if (!sid) return null;
    if (sessionsRef instanceof Map) return sessionsRef.get(sid) || null;
    if (sessionsRef && typeof sessionsRef === 'object') return sessionsRef[sid] || null;
    return null;
  }

  function readOnlyReason(tab) {
    if (!tab) return '';
    if (tab.loading) return '';
    if (tab.error) return '文件未载入，当前不可编辑';
    const sess = sessionOf(tab.sid);
    if (!sess || sess.state !== 'connected') {
      return 'SSH 连接已断开，缓冲区已保留为只读模式（未保存修改不会丢失）';
    }
    if (!currentSid) {
      return '当前未选中活动会话，缓冲区已设为只读模式';
    }
    if (tab.sid !== currentSid) {
      return `已切换会话（此文件属于 ${tab.serverName}），已设为只读保护以防误写`;
    }
    return '';
  }

  function isTabWritable(tab) {
    return !!tab && !tab.loading && !tab.error && !readOnlyReason(tab);
  }

  function canRebind(tab) {
    if (!tab) return false;
    const sess = sessionOf(tab.sid);
    if (sess && sess.state === 'connected' && tab.sid === currentSid) return false;
    const live = sessionOf(currentSid);
    return !!(live && live.state === 'connected' && (!tab.profileId || live.profileId === tab.profileId));
  }

  function notify(text, error = false) {
    if (typeof hooks.onNotify === 'function') hooks.onNotify(text, error);
    else if (error && window.MI?.toast) window.MI.toast(text, 'err');
  }

  function updateTabIndicator() {
    const dirtyCount = tabs.filter(t => t.dirty).length;
    if (badgeEl) {
      badgeEl.textContent = String(tabs.length);
      badgeEl.hidden = tabs.length === 0;
    }
    if (dirtyDotEl) {
      dirtyDotEl.hidden = dirtyCount === 0;
    }
    hooks.onTabsChange?.({ count: tabs.length, dirtyCount });
  }

  function applyReadOnly(tab) {
    if (!tab?.editor) return;
    const ro = !isTabWritable(tab);
    try { tab.editor.setReadOnly?.(ro); } catch {}
  }

  function renderChrome() {
    updateTabIndicator();
    if (!host) return;
    const tabList = host.querySelector('.remote-ed-tabs');
    const stateEl = host.querySelector('[data-ed-state]');
    const pathEl = host.querySelector('[data-ed-path]');
    const roBox = host.querySelector('[data-ed-readonly]');
    const roText = host.querySelector('.remote-ed-ro-text');
    const rebindBtn = host.querySelector('[data-ed-act="rebind"]');
    const saveBtn = host.querySelector('[data-ed-act="save"]');
    const reloadBtn = host.querySelector('[data-ed-act="reload"]');
    const openMainBtn = host.querySelector('[data-ed-act="open-main"]');
    const emptyEl = host.querySelector('.remote-ed-empty');

    if (tabList) {
      tabList.innerHTML = tabs.map(t => {
        const isActive = t.id === activeTabId;
        const ro = !t.loading && !t.error && !!readOnlyReason(t);
        const title = `${t.serverName}:${t.path}${t.dirty ? '（未保存）' : ''}`;
        return `<span class="remote-ed-tab${isActive ? ' active' : ''}${t.dirty ? ' is-dirty' : ''}${ro ? ' is-readonly' : ''}" data-ed-tab-wrap="${esc(t.id)}">`
          + `<button type="button" role="tab" aria-selected="${isActive ? 'true' : 'false'}" class="remote-ed-tab-btn" data-ed-tab="${esc(t.id)}" title="${esc(title)}">`
          + `<span class="remote-ed-tab-name">${esc(t.name)}</span>`
          + `${t.dirty ? '<span class="remote-ed-dirty" aria-label="未保存">*</span>' : ''}`
          + `</button>`
          + `<button type="button" class="remote-ed-tab-close" data-ed-close="${esc(t.id)}" title="关闭标签" aria-label="关闭 ${esc(t.name)}"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>`
          + `</span>`;
      }).join('');
    }

    const cur = activeTab();
    if (emptyEl) emptyEl.classList.toggle('hidden', !!cur);
    for (const t of tabs) {
      t.paneEl?.classList.toggle('hidden', t.id !== activeTabId);
    }

    if (!cur) {
      if (stateEl) stateEl.textContent = '';
      if (pathEl) pathEl.textContent = '尚未打开远程文件';
      if (roBox) roBox.classList.add('hidden');
      if (saveBtn) { saveBtn.disabled = true; saveBtn.classList.remove('remote-primary'); }
      if (reloadBtn) reloadBtn.disabled = true;
      if (openMainBtn) openMainBtn.disabled = true;
      return;
    }

    const reason = readOnlyReason(cur);
    if (stateEl) {
      stateEl.textContent = cur.statusText || (cur.dirty ? '未保存' : '');
      stateEl.dataset.dirty = cur.dirty ? '1' : '0';
    }
    if (pathEl) {
      pathEl.textContent = `${cur.serverName} · ${cur.path}`;
      pathEl.title = `${cur.serverName}:${cur.path}`;
    }
    if (roBox && roText) {
      roBox.classList.toggle('hidden', !reason);
      roText.textContent = reason;
      if (rebindBtn) rebindBtn.classList.toggle('hidden', !canRebind(cur));
    }
    const writable = isTabWritable(cur);
    if (saveBtn) {
      saveBtn.disabled = !writable || cur.saving;
      saveBtn.classList.toggle('remote-primary', writable && cur.dirty && !cur.saving);
    }
    if (reloadBtn) reloadBtn.disabled = !writable || cur.saving;
    if (openMainBtn) {
      const sess = sessionOf(cur.sid);
      openMainBtn.disabled = !sess || sess.state !== 'connected' || cur.loading;
    }
  }

  function mountEditorForTab(tab, text) {
    if (!tab.paneEl) return;
    tab.paneEl.innerHTML = '';
    const target = document.createElement('div');
    target.className = 'remote-ed-editor';
    tab.paneEl.append(target);

    const ext = (tab.name.split('.').pop() || '').toLowerCase();
    const handleInput = (nextText) => {
      if (tab._suppressChange) return;
      const dirtyNow = nextText !== tab.content;
      if (dirtyNow !== tab.dirty || (dirtyNow && tab.statusText !== '未保存')) {
        tab.dirty = dirtyNow;
        tab.statusText = dirtyNow ? '未保存' : '已同步';
        renderChrome();
      }
    };

    let editor = null;
    if (window.CodeEditor) {
      editor = window.CodeEditor.create({
        parent: target,
        ext,
        doc: text,
        canEdit: () => isTabWritable(tab),
        onChange: () => {
          if (editor) handleInput(editor.getValue());
        },
        onSave: () => { void saveTab(tab.id); },
      });
    }
    if (!editor) {
      const ta = document.createElement('textarea');
      ta.className = 'remote-ed-textarea';
      ta.value = text;
      ta.spellcheck = false;
      ta.addEventListener('input', () => handleInput(ta.value));
      target.append(ta);
      editor = {
        getValue: () => ta.value,
        setValue: next => {
          tab._suppressChange = true;
          try { ta.value = String(next ?? ''); } finally { tab._suppressChange = false; }
        },
        setReadOnly: ro => { ta.readOnly = !!ro; },
        gotoLine: line => {
          const lines = ta.value.split('\n');
          const idx = Math.max(0, Math.min(lines.length - 1, (Number(line) || 1) - 1));
          let pos = 0;
          for (let i = 0; i < idx; i++) pos += lines[i].length + 1;
          ta.focus();
          try { ta.setSelectionRange(pos, pos); } catch {}
        },
        focus: () => ta.focus(),
        destroy: () => ta.remove(),
      };
    }

    tab.editor = editor;
    applyReadOnly(tab);
    if (tab.pendingLine) {
      try { editor.gotoLine?.(tab.pendingLine); } catch {}
      tab.pendingLine = null;
    }
  }

  async function loadTabContent(tab) {
    tab.loading = true;
    tab.error = '';
    tab.statusText = '正在读取…';
    if (tab.paneEl) tab.paneEl.innerHTML = '<div class="remote-ed-loading">正在读取远程文件…</div>';
    renderChrome();

    try {
      const file = await window.myIDE.fs.readFile(tab.virtual);
      if (!tabs.includes(tab)) return;
      if (file?.error) throw Error(file.error);
      if (file?.tooLarge) throw Error('文件过大（' + Math.round((file.size || 0) / 1024) + ' KiB），请下载到本地再编辑');
      if (file?.binary) throw Error('这是二进制文件，无法以文本方式编辑');
      const text = file?.content ?? '';
      tab.loading = false;
      tab.error = '';
      tab.content = text;
      tab.savedVersion = file?.version || null;
      tab.textFormat = file?.textFormat || null;
      tab.dirty = false;
      tab.statusText = '已加载 ' + text.length + ' 字符';
      mountEditorForTab(tab, text);
      renderChrome();
      if (tab.id === activeTabId && isTabWritable(tab)) tab.editor?.focus?.();
    } catch (error) {
      if (!tabs.includes(tab)) return;
      tab.loading = false;
      tab.error = (error && error.message) || String(error || '读取失败');
      tab.statusText = '文件未载入';
      if (tab.paneEl) {
        tab.paneEl.innerHTML = `<div class="remote-ed-error"><p>${esc(tab.error)}</p><button type="button" class="tb-btn" data-ed-retry="${esc(tab.id)}">重试读取</button></div>`;
      }
      renderChrome();
      notify('读取远程文件失败：' + tab.error, true);
    }
  }

  async function openFile({ sid, session, entry, line } = {}) {
    if (!entry || entry.directory) return null;
    if (!sid || !session || session.state !== 'connected') {
      notify('请先连接服务器再编辑远程文件', true);
      return null;
    }
    if (!initialized) init();

    currentSid = sid;
    if (sessionsRef instanceof Map) sessionsRef.set(sid, session);
    const key = tabKey(sid, entry.path);
    const existing = tabs.find(t => t.key === key);
    hooks.onActivateEditor?.();

    if (existing) {
      activeTabId = existing.id;
      if (Number.isInteger(line) && line > 0) {
        if (existing.loading) existing.pendingLine = line;
        else existing.editor?.gotoLine?.(line);
      }
      applyReadOnly(existing);
      renderChrome();
      if (isTabWritable(existing)) existing.editor?.focus?.();
      return existing;
    }

    const tab = {
      id: 're-' + (++tabSeq),
      key,
      sid,
      profileId: session.profileId || '',
      serverName: session.name || 'SSH',
      path: entry.path,
      name: entry.name || entry.path.split('/').pop() || entry.path,
      virtual: window.myIDE.remote.virtualPath(sid, entry.path),
      content: '',
      savedVersion: null,
      textFormat: null,
      dirty: false,
      loading: true,
      saving: false,
      error: '',
      statusText: '正在读取…',
      editor: null,
      paneEl: document.createElement('div'),
      pendingLine: Number.isInteger(line) && line > 0 ? line : null,
    };
    tab.paneEl.className = 'remote-ed-pane';
    tab.paneEl.dataset.edPane = tab.id;
    host?.querySelector('.remote-ed-body')?.append(tab.paneEl);
    tabs.push(tab);
    activeTabId = tab.id;
    await loadTabContent(tab);
    return tab;
  }

  function selectTab(tabId) {
    const tab = getTab(tabId);
    if (!tab) return;
    activeTabId = tab.id;
    applyReadOnly(tab);
    renderChrome();
    if (isTabWritable(tab)) tab.editor?.focus?.();
  }

  async function saveTab(tabId = activeTabId) {
    const tab = getTab(tabId);
    if (!tab || tab.saving || tab.loading || tab.error) return { ok: false };
    const reason = readOnlyReason(tab);
    if (reason) {
      notify('无法保存：' + reason, true);
      return { ok: false, error: reason };
    }
    tab.saving = true;
    tab.statusText = '正在保存…';
    renderChrome();
    try {
      const content = tab.editor ? tab.editor.getValue() : tab.content;
      const currentVer = await window.myIDE.fs.fileVersion(tab.virtual);
      if (currentVer?.error) throw Error(currentVer.error);
      const result = await window.myIDE.fs.writeFile(tab.virtual, content, tab.textFormat || null, {
        expectedVersion: tab.savedVersion,
      });
      if (result?.error) throw Error(result.error);
      tab.savedVersion = result?.version || tab.savedVersion;
      tab.textFormat = result?.textFormat || tab.textFormat;
      tab.content = content;
      tab.dirty = false;
      tab.statusText = '已写回服务器 ' + new Date().toLocaleTimeString();
      hooks.onSaved?.(tab);
      return { ok: true, version: tab.savedVersion };
    } catch (error) {
      const msg = (error && error.message) || String(error || '保存失败');
      tab.statusText = '保存失败';
      notify('保存失败：' + msg, true);
      return { ok: false, error: msg };
    } finally {
      tab.saving = false;
      renderChrome();
    }
  }

  async function reloadTab(tabId = activeTabId) {
    const tab = getTab(tabId);
    if (!tab || tab.saving || tab.loading) return;
    if (readOnlyReason(tab)) {
      notify('请先连接所属服务器再重新加载', true);
      return;
    }
    if (tab.dirty) {
      const msg = `文件「${tab.name}」有未保存修改，重新加载将覆盖当前缓冲区，确定继续？`;
      const ok = window.Modal?.confirm
        ? await window.Modal.confirm('重新加载远程文件', msg, { okText: '重新加载', danger: true })
        : window.confirm(msg);
      if (!ok) return;
    }
    tab.editor?.destroy?.();
    tab.editor = null;
    await loadTabContent(tab);
  }

  async function closeTab(tabId = activeTabId, { force = false } = {}) {
    const idx = tabs.findIndex(t => t.id === tabId);
    if (idx < 0) return true;
    const tab = tabs[idx];
    if (tab.dirty && !force) {
      const msg = `文件「${esc(tab.name)}」还有未保存的修改，关闭将丢失缓冲内容，确定关闭？`;
      const ok = window.Modal?.confirm
        ? await window.Modal.confirm('关闭未保存文件', msg, { warn: '未保存修改尚未写回服务器', okText: '丢弃并关闭', danger: true })
        : window.confirm(`文件「${tab.name}」还有未保存的修改，确定关闭？`);
      if (!ok) return false;
    }
    try { tab.editor?.destroy?.(); } catch {}
    tab.paneEl?.remove();
    tabs.splice(idx, 1);
    if (activeTabId === tabId) {
      const next = tabs[idx] || tabs[idx - 1] || null;
      activeTabId = next ? next.id : null;
    }
    renderChrome();
    if (activeTabId && isTabWritable(activeTab())) activeTab()?.editor?.focus?.();
    return true;
  }

  async function openInMainEditor(tabId = activeTabId) {
    const tab = getTab(tabId);
    if (!tab) return;
    const sess = sessionOf(tab.sid);
    if (!sess || sess.state !== 'connected') {
      notify('所属 SSH 连接已断开，无法在主编辑器打开', true);
      return;
    }
    if (tab.dirty) {
      notify('注意：远程多标签页有未保存修改，主编辑器将打开服务器当前版本', false);
    }
    const virtual = window.myIDE.remote.virtualPath(tab.sid, tab.path);
    await window.Viewer?.openFile?.(virtual);
    window.App?.backToEditor?.();
  }

  function rebindTab(tabId = activeTabId) {
    const tab = getTab(tabId);
    if (!tab || !canRebind(tab)) return;
    const live = sessionOf(currentSid);
    tab.sid = currentSid;
    tab.serverName = live.name || tab.serverName;
    tab.profileId = live.profileId || tab.profileId;
    tab.key = tabKey(currentSid, tab.path);
    tab.virtual = window.myIDE.remote.virtualPath(currentSid, tab.path);
    applyReadOnly(tab);
    renderChrome();
    notify('已切换关联到当前会话，请保存前确认远程版本未被他人修改', false);
  }

  function syncSession(ctx = {}) {
    if ('sid' in ctx) currentSid = ctx.sid || null;
    if (ctx.sessions) sessionsRef = ctx.sessions;
    for (const tab of tabs) applyReadOnly(tab);
    renderChrome();
  }

  function ensureStructure() {
    if (!host) return;
    if (host.querySelector('.remote-ed-header')) return;
    host.innerHTML = `<div class="remote-ed-header">`
      + `<div class="remote-ed-tabbar">`
      + `<div class="remote-ed-tabs" role="tablist" aria-label="远程编辑标签页"></div>`
      + `<div class="remote-ed-actions">`
      + `<span class="remote-ed-state" data-ed-state></span>`
      + `<button type="button" class="tb-btn" data-ed-act="reload" title="从服务器重新加载">重新加载</button>`
      + `<button type="button" class="tb-btn" data-ed-act="open-main" title="在主编辑器标签页中打开">在主编辑器打开</button>`
      + `<button type="button" class="tb-btn" data-ed-act="save" title="写回服务器 (Ctrl+S)">保存</button>`
      + `</div></div>`
      + `<div class="remote-ed-subbar"><span class="remote-ed-path" data-ed-path>尚未打开远程文件</span></div>`
      + `<div class="remote-ed-readonly hidden" data-ed-readonly role="status"><span class="remote-ed-ro-text"></span><button type="button" class="vt-btn remote-ed-rebind hidden" data-ed-act="rebind">关联当前连接</button></div>`
      + `</div>`
      + `<div class="remote-ed-body">`
      + `<div class="remote-ed-empty"><div class="remote-empty-card">`
      + `<div class="remote-empty-head"><span class="remote-empty-mark"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3l7 7-11 11H3v-7z"/><path d="M11 6l7 7"/></svg></span>`
      + `<div class="remote-empty-tx"><strong class="remote-empty-title">多标签远程编辑</strong><span class="remote-empty-sub">直连 SFTP 读写，不落本地临时盘</span></div></div>`
      + `<p class="remote-empty-hint">在「文件」页双击文件、右键编辑或点击远程搜索结果，即可在此并排打开多个远程文件。</p>`
      + `<button type="button" class="remote-empty-cta" data-ed-act="goto-files">前往文件列表</button>`
      + `</div></div></div>`;

    host.addEventListener('click', event => {
      const closeBtn = event.target.closest('[data-ed-close]');
      if (closeBtn) {
        event.preventDefault();
        event.stopPropagation();
        void closeTab(closeBtn.dataset.edClose);
        return;
      }
      const tabBtnEl = event.target.closest('[data-ed-tab]');
      if (tabBtnEl) {
        event.preventDefault();
        selectTab(tabBtnEl.dataset.edTab);
        return;
      }
      const retryBtn = event.target.closest('[data-ed-retry]');
      if (retryBtn) {
        const t = getTab(retryBtn.dataset.edRetry);
        if (t) void loadTabContent(t);
        return;
      }
      const actEl = event.target.closest('[data-ed-act]');
      if (!actEl) return;
      const act = actEl.dataset.edAct;
      if (act === 'save') void saveTab();
      else if (act === 'reload') void reloadTab();
      else if (act === 'open-main') void openInMainEditor();
      else if (act === 'rebind') rebindTab();
      else if (act === 'goto-files') hooks.onOpenFiles?.();
    });

    host.addEventListener('auxclick', event => {
      if (event.button !== 1) return;
      const tabBtnEl = event.target.closest('[data-ed-tab]');
      if (!tabBtnEl) return;
      event.preventDefault();
      void closeTab(tabBtnEl.dataset.edTab);
    });

    host.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        event.stopPropagation();
        void saveTab();
      } else if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'w') {
        if (activeTabId) {
          event.preventDefault();
          event.stopPropagation();
          void closeTab(activeTabId);
        }
      }
    });
  }

  function init(options = {}) {
    hooks = { ...hooks, ...options };
    host = document.getElementById('remote-editor-area');
    tabBtn = document.getElementById('remote-tab-editor');
    badgeEl = document.getElementById('remote-editor-tab-badge');
    dirtyDotEl = document.getElementById('remote-editor-dirty-dot');
    if (!host) return;
    if (!initialized) {
      initialized = true;
      ensureStructure();
    }
    if (options.getSessionContext) {
      const ctx = options.getSessionContext();
      if (ctx) syncSession(ctx);
    } else {
      renderChrome();
    }
  }

  function getState() {
    return {
      activeTabId,
      currentSid,
      tabs: tabs.map(t => ({
        id: t.id,
        sid: t.sid,
        path: t.path,
        name: t.name,
        dirty: t.dirty,
        loading: t.loading,
        saving: t.saving,
        error: t.error,
        readOnly: !isTabWritable(t),
        readOnlyReason: readOnlyReason(t),
        version: t.savedVersion,
        content: t.editor ? t.editor.getValue() : t.content,
      })),
    };
  }

  return {
    init,
    openFile,
    selectTab,
    saveTab,
    reloadTab,
    closeTab,
    openInMainEditor,
    syncSession,
    getState,
    focusActive: () => {
      const cur = activeTab();
      if (cur && isTabWritable(cur)) cur.editor?.focus?.();
    },
  };
})();
