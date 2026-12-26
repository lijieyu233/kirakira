window.RemotePanel = (() => {
  const q = id => document.getElementById(id), api = () => window.myIDE.remote;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icons = {
    folder: '<svg class="ic" viewBox="0 0 16 16"><path d="M2 4h4l1.5 2H14v7H2z"/></svg>',
    file: '<svg class="ic" viewBox="0 0 16 16"><path d="M4 2h5l3 3v9H4zM9 2v3h3"/></svg>',
    server: '<svg class="ic" viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="5" rx="1"/><rect x="2" y="9" width="12" height="5" rx="1"/><path d="M4.5 4.5h.5M4.5 11.5h.5M8 4.5h3M8 11.5h3"/></svg>',
    up: '<svg class="ic" viewBox="0 0 16 16"><path d="M8 13V3M4 7l4-4 4 4"/></svg>',
    upload: '<svg class="ic" viewBox="0 0 16 16"><path d="M8 11V2M4 6l4-4 4 4M3 10v4h10v-4"/></svg>',
    download: '<svg class="ic" viewBox="0 0 16 16"><path d="M8 2v9M4 7l4 4 4-4M3 10v4h10v-4"/></svg>',
    computer: '<svg class="ic" viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="9" rx="1"/><path d="M5 14h6M8 11v3"/></svg>',
    refresh: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 6a5 5 0 1 0 0 4M13 2v4H9"/></svg>',
    newDir: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 4.2h4l1.4 1.9h7v7.1H1.8z"/><path d="M8 8.4v3M6.5 9.9h3"/></svg>',
    newFile: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.2 1.8H4.2a1 1 0 0 0-1 1v10.4a1 1 0 0 0 1 1h7.6a1 1 0 0 0 1-1V5.4z"/><path d="M9.2 1.8v3.6h3.6M8 8.6v3.2M6.4 10.2h3.2"/></svg>',
    search: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.4"/><path d="M10.4 10.4L14 14"/></svg>',
    more: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle class="fill" cx="3.5" cy="8" r="1.1"/><circle class="fill" cx="8" cy="8" r="1.1"/><circle class="fill" cx="12.5" cy="8" r="1.1"/></svg>',
    connect: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4"/></svg>',
    disconnect: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3H3.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1H6M10 11l3-3-3-3M13 8H6"/></svg>',
    edit: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.2 2.6l2.2 2.2-7 7-2.6.4.4-2.6z"/><path d="M9.6 4.2l2.2 2.2"/></svg>',
    trash: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3h4v1.5M5 4.5l.6 8.5h4.8l.6-8.5"/></svg>',
    copy: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.4" y="2.6" width="8" height="9.4" rx="1.2"/><path d="M10.6 12.2v1.2H3.4a1 1 0 0 1-1-1V5.6h1.2"/></svg>',
    rename: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.6 8h10.8M10.4 4.8L13.6 8l-3.2 3.2"/></svg>',
    chmod: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.2" y="7.2" width="9.6" height="6.4" rx="1.2"/><path d="M5.2 7.2V5a2.8 2.8 0 0 1 5.6 0v2.2"/></svg>',
    measure: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2.2 1.4"/></svg>',
  };
  const labels = { connecting: '连接中', connected: '已连接', disconnected: '已断开', queued: '等待传输', running: '传输中', completed: '已完成', cancelled: '已取消', failed: '失败' };
  let profiles = [], version = '', selected = null, sid = null, activeTerm = null, visible = false, initialized = false, mode = 'terminal', connecting = false, loading = 0;
  let profileQuery = '', tunnelPopover = null, tunnelCreateOpen = false, tunnelDraftType = 'L';
  let sessionMenu = null, sideMoreOpen = false, transfersOpen = false;
  const sessions = new Map(), terminals = new Map(), jobs = new Map(), collapsedProfileGroups = {}, tunnelsBySession = new Map();
  let fitFrame = 0, appearanceDirty = false, appearanceRaf = 0, plus = null;
  // sizes：路径 → 字节。由「算大小」按钮填充（2026-10-29），刷新目录不丢。
  const panes = { local: { side: 'local', path: '', entries: [], selected: new Set(), serial: 0, sizes: new Map(), anchor: null, sort: { key: 'name', dir: 'asc' } }, remote: { side: 'remote', path: '', entries: [], selected: new Set(), serial: 0, sizes: new Map(), anchor: null, sort: { key: 'name', dir: 'asc' } } };
  const formatFileStatus = pane => pane.selected.size > 0
    ? `${pane.entries.length} 项 · 已选 ${pane.selected.size} 项`
    : `${pane.entries.length} 项`;
  const notify = (text, error = false) => {
    const status = q('remote-notice');
    status.textContent = error ? '' : text;
    status.title = status.textContent;
    if (error) MI.toast(text, 'err');
  };
  async function call(op, ...args) { const result = await api()[op](...args); if (!result?.ok) throw Error(result?.error || '远程操作未确认'); return result.data; }
  const attempt = fn => async event => { try { await fn(event); } catch (error) { notify(error.message, true); } };
  const closeModal = box => { if (Modal.stack.at(-1) === box) Modal.hide(); };
  const current = () => sessions.get(sid), connected = () => current()?.state === 'connected';
  function copyText(text, successMsg) {
    if (!text) return;
    try {
      const write = navigator.clipboard?.writeText?.(text);
      if (write && typeof write.catch === 'function') {
        write.catch(() => { try { window.myIDE?.clip?.copy?.(text); } catch {} });
      } else if (window.myIDE?.clip?.copy) {
        void window.myIDE.clip.copy(text);
      }
      if (successMsg) notify(successMsg);
    } catch {
      notify('复制失败', true);
    }
  }
  function closeAllPopups(except = '') {
    if (except !== 'ctx') closeFileMenu();
    if (except !== 'tunnel' && tunnelPopover) closeTunnelPopover();
    if (except !== 'session' && sessionMenu) closeSessionMenu();
    if (except !== 'side' && sideMoreOpen) closeSideMoreMenu();
    if (except !== 'transfers' && transfersOpen) closeTransfersPopover();
  }
  function positionAnchorPopover(popEl, anchorEl, { align = 'right', gap = 6, avoidPet = false } = {}) {
    const main = q('remote-main');
    if (!popEl || !anchorEl || !main) return;
    const br = anchorEl.getBoundingClientRect();
    const mr = main.getBoundingClientRect();
    if (br.width || br.height) {
      const top = Math.max(8, Math.round(br.bottom - mr.top + gap));
      popEl.style.top = top + 'px';
      if (align === 'left') {
        const maxLeft = Math.max(8, Math.round(mr.width - (popEl.offsetWidth || 260) - 8));
        popEl.style.left = Math.min(maxLeft, Math.max(8, Math.round(br.left - mr.left))) + 'px';
        popEl.style.right = 'auto';
      } else {
        let right = Math.max(8, Math.round(mr.right - br.right));
        if (avoidPet) {
          const pet = q('pet');
          const pr = pet && !pet.classList.contains('hidden-pet') ? pet.getBoundingClientRect() : null;
          if (pr && pr.width > 0 && pr.height > 0) {
            const popW = popEl.offsetWidth || 360;
            const popLeft = mr.right - right - popW;
            const popRight = mr.right - right;
            const overlapsX = popRight > pr.left - 8 && popLeft < pr.right + 8;
            if (overlapsX) {
              const availH = Math.floor(pr.top - (mr.top + top) - 10);
              if (availH >= 150) {
                popEl.style.maxHeight = Math.min(availH, Math.round(window.innerHeight * 0.62)) + 'px';
              } else {
                // 若玩偶被拖到右上角，横向避让到玩偶左侧
                right = Math.max(right, Math.round(mr.right - pr.left + 10));
              }
            }
          } else {
            popEl.style.maxHeight = '';
          }
        }
        popEl.style.right = right + 'px';
        popEl.style.left = 'auto';
      }
    } else {
      popEl.style.top = '44px';
      if (align === 'left') { popEl.style.left = '12px'; popEl.style.right = 'auto'; }
      else { popEl.style.right = '10px'; popEl.style.left = 'auto'; }
    }
  }
  function controls() {
    const isConn = connected();
    const connectBtn = q('remote-connect');
    if (connectBtn) {
      connectBtn.hidden = isConn;
      connectBtn.classList.toggle('hidden', isConn);
      connectBtn.disabled = !selected || connecting || isConn;
      connectBtn.classList.toggle('remote-primary', !isConn && !!selected);
      connectBtn.classList.toggle('remote-muted', isConn);
      connectBtn.setAttribute('aria-busy', String(connecting));
    }
    const disconnectBtn = q('remote-disconnect');
    if (disconnectBtn) {
      disconnectBtn.hidden = !isConn;
      disconnectBtn.classList.toggle('hidden', !isConn);
      disconnectBtn.disabled = !isConn;
    }
    const tunnelsBtn = q('remote-tunnels-btn');
    if (tunnelsBtn) {
      tunnelsBtn.hidden = !isConn;
      tunnelsBtn.classList.toggle('hidden', !isConn);
      tunnelsBtn.disabled = !isConn;
    }
    if (!isConn && tunnelPopover) closeTunnelPopover();
    renderTunnelBadge();
    const newTermBtn = q('remote-new-terminal');
    if (newTermBtn) {
      newTermBtn.hidden = !isConn;
      newTermBtn.classList.toggle('hidden', !isConn);
      newTermBtn.disabled = !isConn;
      newTermBtn.classList.toggle('remote-primary', isConn);
    }
    if (connecting) {
      const stateEl = q('remote-state');
      if (stateEl) { stateEl.textContent = '连接中'; stateEl.dataset.state = 'connecting'; stateEl.title = '连接中'; }
    }
    const filesEl = q('remote-files');
    if (filesEl) {
      for (const button of filesEl.querySelectorAll('[data-side="remote"] .remote-pane-bar button, [data-side="remote"] .remote-search-bar button, [data-side="remote"] .remote-search-results button, [data-action="download"], [data-action="upload"]')) button.disabled = !isConn;
      for (const ctrl of filesEl.querySelectorAll('[data-side="remote"] .remote-search-input, [data-side="remote"] .remote-search-mode')) ctrl.disabled = !isConn;
      const emptyBtn = filesEl.querySelector('#remote-remote-pane [data-file-connect]');
      if (emptyBtn) {
        const profile = profiles.find(p => p.id === selected);
        emptyBtn.disabled = !!profile && connecting;
        if (profile && emptyBtn.dataset.fileConnect === 'connect') {
          emptyBtn.textContent = connecting ? '正在连接…' : '连接 ' + profile.name;
        }
      }
    }
    if (!activeTerm) renderEmptyTerminal();
  }
  function renderProfiles() {
    const countEl = q('remote-profile-count');
    if (countEl) countEl.textContent = profiles.length;
    const hostEl = q('remote-profiles');
    if (!hostEl) { controls(); return; }

    const query = profileQuery.trim().toLowerCase();
    const filtered = query
      ? profiles.filter(p => {
          const groupLabel = (p.group || '').trim() || '默认分组';
          return [p.name, p.host, p.username, groupLabel].some(v => String(v || '').toLowerCase().includes(query));
        })
      : profiles;

    if (!profiles.length) {
      hostEl.innerHTML = '<div class="remote-side-empty">' + icons.server + '<strong>还没有保存的连接</strong><span>点击＋添加第一台服务器，或从 ~/.ssh/config 导入</span></div>';
      controls();
      return;
    }

    if (!filtered.length) {
      hostEl.innerHTML = '<div class="remote-side-empty">' + icons.server + '<strong>没有匹配的服务器</strong><span>请更换名称、主机、用户名或分组关键词</span></div>';
      controls();
      return;
    }

    const groups = new Map();
    for (const p of filtered) {
      const key = (p.group || '').trim();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    }
    const groupKeys = [...groups.keys()].sort((a, b) => {
      if (!a && b) return -1;
      if (a && !b) return 1;
      return a.localeCompare(b, 'zh-CN', { numeric: true });
    });

    const profileCard = p => {
      const live = [...sessions.values()].filter(s => s.profileId === p.id && s.state !== 'disconnected');
      const liveState = live.at(-1)?.state || 'disconnected';
      const liveTitle = live.length ? labels[liveState] + (live.length > 1 ? ' · ' + live.length + '个会话' : '') : '未连接';
      const ep = `${p.username}@${p.host}:${p.port}`;
      const isSelected = p.id === selected;
      return `<div class="remote-profile${isSelected ? ' selected' : ''}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" tabindex="0" data-profile="${esc(p.id)}">`
        + `<div class="remote-profile-row1">`
        + `<span class="remote-profile-dot" data-state="${liveState}" title="${esc(liveTitle)}"></span>`
        + `<strong class="remote-profile-name" title="${esc(p.name)}">${esc(p.name)}</strong>`
        + (live.length > 1 ? `<span class="remote-profile-sess" title="${live.length} 个活跃会话">${live.length}</span>` : '')
        + `<span class="remote-profile-acts">`
        + `<button type="button" class="vt-btn remote-profile-act" data-profile-act="${live.length ? 'disconnect' : 'connect'}" title="${live.length ? '断开连接' : '连接服务器'}" aria-label="${live.length ? '断开连接' : '连接服务器'}">${live.length ? icons.disconnect : icons.connect}</button>`
        + `<button type="button" class="vt-btn remote-profile-act" data-profile-act="edit" title="编辑服务器配置" aria-label="编辑服务器配置">${icons.edit}</button>`
        + `<button type="button" class="vt-btn remote-profile-act danger" data-profile-act="delete" title="删除服务器配置" aria-label="删除服务器配置">${icons.trash}</button>`
        + `</span>`
        + `</div>`
        + `<div class="remote-profile-row2"><span class="remote-profile-endpoint" title="${esc(ep)}">${esc(ep)}</span></div>`
        + `</div>`;
    };

    hostEl.innerHTML = groupKeys.map(key => {
      const items = groups.get(key);
      const collapsed = !query && !!collapsedProfileGroups[key];
      const liveCount = items.reduce((sum, p) => sum + [...sessions.values()].filter(s => s.profileId === p.id && s.state !== 'disconnected').length, 0);
      return `<div class="remote-group" data-group="${esc(key)}">`
        + `<button type="button" class="remote-group-head${collapsed ? ' is-collapsed' : ''}" data-remote-group="${esc(key)}" aria-expanded="${collapsed ? 'false' : 'true'}">`
        + `<span class="remote-group-caret" aria-hidden="true"><svg class="ic" viewBox="0 0 16 16"><path d="M4.5 6.5L8 10l3.5-3.5"/></svg></span>`
        + `<span class="remote-group-name">${esc(key || '默认分组')}</span>`
        + (liveCount ? `<span class="remote-group-live" title="${liveCount} 个活动会话">${liveCount}</span>` : '')
        + `<em class="remote-group-count">${items.length}</em>`
        + `</button>`
        + (collapsed ? '' : `<div class="remote-group-items">${items.map(profileCard).join('')}</div>`)
        + `</div>`;
    }).join('');
    controls();
  }
  function renderSessions() {
    const liveSessions = [...sessions.values()].filter(s => s.state !== 'disconnected');
    const sessEl = q('remote-sessions');
    if (sessEl) {
      sessEl.innerHTML = '<option value="">选择连接会话</option>' + liveSessions.map(s => `<option value="${esc(s.id)}">${s.state === 'connected' ? '●' : '◌'} ${esc(s.name)}${liveSessions.filter(other => other.profileId === s.profileId).length > 1 ? ' · ' + (liveSessions.filter(other => other.profileId === s.profileId).indexOf(s) + 1) : ''}</option>`).join('');
      sessEl.value = sid || '';
      sessEl.title = current() ? current().name + ' · ' + labels[current().state] : '选择连接会话';
    }
    const profile = profiles.find(p => p.id === selected);
    const state = connecting ? 'connecting' : (current()?.state || 'disconnected');
    const stateText = connecting ? '连接中' : (current() ? labels[state] : '未连接');
    const endpointText = profile ? `${profile.username}@${profile.host}:${profile.port}` : 'SSH 终端与 SFTP 文件传输';
    q('remote-title').textContent = profile?.name || '远程服务器';
    q('remote-endpoint').textContent = endpointText;
    q('remote-state').textContent = stateText;
    q('remote-state').dataset.state = state;
    q('remote-state').title = stateText;
    const pill = q('remote-session-pill');
    if (pill) {
      const multi = liveSessions.length > 1;
      pill.classList.toggle('is-multi', multi);
      pill.title = profile ? `${profile.name} (${endpointText})` : '未选择服务器';
      pill.querySelector('.remote-session-caret')?.classList.toggle('hidden', !multi);
      if (!multi && sessionMenu) closeSessionMenu();
      else if (sessionMenu) renderSessionMenu();
    }
    renderProfiles();
    if (!connected() && panes.remote.entries.length === 0) renderPane('remote');
  }
  function closeSessionMenu() {
    if (!sessionMenu) return;
    sessionMenu.remove();
    sessionMenu = null;
    document.removeEventListener('pointerdown', onSessionMenuDown, true);
    document.removeEventListener('keydown', onSessionMenuKey, true);
    q('remote-session-pill')?.setAttribute('aria-expanded', 'false');
  }
  function onSessionMenuDown(event) {
    const pill = q('remote-session-pill');
    if (sessionMenu && !sessionMenu.contains(event.target) && (!pill || !pill.contains(event.target))) closeSessionMenu();
  }
  function onSessionMenuKey(event) {
    if (event.key === 'Escape' && sessionMenu) { event.preventDefault(); event.stopPropagation(); closeSessionMenu(); }
  }
  function renderSessionMenu() {
    if (!sessionMenu) return;
    const liveSessions = [...sessions.values()].filter(s => s.state !== 'disconnected');
    sessionMenu.innerHTML = liveSessions.map(s => {
      const sameProfile = liveSessions.filter(other => other.profileId === s.profileId);
      const suffix = sameProfile.length > 1 ? ' · ' + (sameProfile.indexOf(s) + 1) : '';
      const active = s.id === sid;
      return `<button type="button" class="remote-session-item${active ? ' active' : ''}" data-pick-session="${esc(s.id)}" role="menuitemradio" aria-checked="${active ? 'true' : 'false'}">`
        + `<span class="remote-profile-dot" data-state="${esc(s.state)}"></span>`
        + `<span class="remote-session-item-main"><strong>${esc(s.name + suffix)}</strong><small>${esc(s.username)}@${esc(s.host)}:${s.port}</small></span>`
        + `<span class="remote-session-check" aria-hidden="true">${active ? '✓' : ''}</span>`
        + `</button>`;
    }).join('');
    positionAnchorPopover(sessionMenu, q('remote-session-pill'), { align: 'left', gap: 6 });
  }
  function openSessionMenu() {
    const liveSessions = [...sessions.values()].filter(s => s.state !== 'disconnected');
    if (liveSessions.length <= 1) return;
    if (sessionMenu) { closeSessionMenu(); return; }
    closeAllPopups('session');
    const main = q('remote-main');
    const pill = q('remote-session-pill');
    if (!main || !pill) return;
    const menu = document.createElement('div');
    menu.className = 'remote-session-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '切换活跃会话');
    menu.addEventListener('click', attempt(async event => {
      const item = event.target.closest('[data-pick-session]');
      if (!item) return;
      const id = item.dataset.pickSession;
      closeSessionMenu();
      await activateSession(id);
    }));
    main.append(menu);
    sessionMenu = menu;
    pill.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onSessionMenuDown, true);
    document.addEventListener('keydown', onSessionMenuKey, true);
    renderSessionMenu();
  }
  function closeSideMoreMenu() {
    if (!sideMoreOpen) return;
    sideMoreOpen = false;
    const menu = q('remote-side-more-menu');
    if (menu) { menu.hidden = true; menu.classList.add('hidden'); }
    q('remote-side-more')?.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onSideMoreDown, true);
    document.removeEventListener('keydown', onSideMoreKey, true);
  }
  function onSideMoreDown(event) {
    const menu = q('remote-side-more-menu'), btn = q('remote-side-more');
    if (sideMoreOpen && menu && !menu.contains(event.target) && (!btn || !btn.contains(event.target))) closeSideMoreMenu();
  }
  function onSideMoreKey(event) {
    if (event.key === 'Escape' && sideMoreOpen) { event.preventDefault(); event.stopPropagation(); closeSideMoreMenu(); }
  }
  function openSideMoreMenu() {
    const menu = q('remote-side-more-menu'), btn = q('remote-side-more');
    if (!menu || !btn) return;
    if (sideMoreOpen) { closeSideMoreMenu(); return; }
    closeAllPopups('side');
    sideMoreOpen = true;
    menu.hidden = false;
    menu.classList.remove('hidden');
    btn.setAttribute('aria-expanded', 'true');
    const br = btn.getBoundingClientRect();
    if (br.width || br.height) {
      menu.style.position = 'fixed';
      menu.style.left = '0px';
      menu.style.top = '0px';
      const mw = menu.offsetWidth || 168, mh = menu.offsetHeight || 72;
      const left = Math.max(8, Math.min(br.right - mw, window.innerWidth - mw - 8));
      const top = Math.max(8, Math.min(br.bottom + 4, window.innerHeight - mh - 8));
      menu.style.left = Math.round(left) + 'px';
      menu.style.top = Math.round(top) + 'px';
    }
    document.addEventListener('pointerdown', onSideMoreDown, true);
    document.addEventListener('keydown', onSideMoreKey, true);
    menu.querySelector('.ctx-item:not(:disabled)')?.focus({ preventScroll: true });
  }
  async function disconnectSession(targetSid = sid) {
    if (!targetSid) return;
    const sess = sessions.get(targetSid);
    plus?.reconnect.clearForSession(targetSid);
    plus?.reconnect.clearForProfile(sess?.profileId);
    await call('disconnect', targetSid);
    notify('已断开SSH连接。');
    if (targetSid === sid) {
      panes.remote.serial++;
      panes.remote.entries = [];
      panes.remote.selected.clear();
      panes.remote.path = '';
      stopOverviewTimer();
      renderOverview(null);
      renderPane('remote');
    }
    controls();
  }
  async function deleteProfile(p) {
    if (!p) return;
    if (!await Modal.confirm('删除服务器配置', '删除「' + esc(p.name) + '」的保存配置？')) return;
    const result = await call('remove', p.id, version);
    profiles = result.profiles;
    version = result.version;
    if (!profiles.some(x => x.id === selected)) selected = profiles[0]?.id || null;
    renderSessions();
    plus?.onProfileChanged();
  }
  async function refresh() {
    const serial = ++loading, value = await call('load'); if (serial !== loading) return;
    profiles = value.profiles; version = value.version; if (!profiles.some(p => p.id === selected)) selected = profiles[0]?.id || null;
    renderSessions(); plus?.onProfileChanged();
  }
  function formatTunnelSummary(rule) {
    const bind = rule.bindHost || '127.0.0.1';
    if (rule.type === 'D') return `SOCKS5 ${bind}:${rule.boundPort ?? rule.localPort}`;
    if (rule.type === 'R') return `远程 ${bind}:${rule.boundPort ?? rule.targetPort} → ${rule.targetHost || '127.0.0.1'}:${rule.localPort}`;
    return `${bind}:${rule.boundPort ?? rule.localPort} → ${rule.targetHost || '127.0.0.1'}:${rule.targetPort}`;
  }
  function form(profile) {
    const p = profile || { name: '', group: '', host: '', port: 22, username: '', auth: 'password', privateKey: '', jumpProfileId: '', tunnels: [], hasSecret: false };
    const existingGroups = [...new Set(profiles.map(item => (item.group || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
    const jumpCandidates = profiles.filter(other => other.id !== p.id);
    const presetTunnels = Array.isArray(p.tunnels) ? p.tunnels.map(t => ({ ...t })) : [];

    const box = document.createElement('div'); box.className = 'remote-form'; box.dataset.selfEsc = '1';
    box.innerHTML = `<div class="m-head">${profile ? '编辑服务器' : '新建服务器'}<button type="button" class="x" id="rem-form-close" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div><form class="m-body">
      <div class="remote-form-row remote-form-split"><label>名称<input name="name" required autocomplete="off"></label><label>所属分组<input name="group" list="rem-group-list" placeholder="默认分组（可输入新分组）" autocomplete="off"><datalist id="rem-group-list">${existingGroups.map(g => `<option value="${esc(g)}"></option>`).join('')}</datalist></label></div>
      <div class="remote-form-row"><label>主机<input name="host" required autocomplete="off" placeholder="服务器IP或域名"></label><label>端口<input name="port" type="number" min="1" max="65535" required></label></div>
      <div class="remote-form-row remote-form-split"><label>用户名<input name="username" required autocomplete="off"></label><label>认证方式<select name="auth"><option value="password">密码</option><option value="key">私钥</option><option value="agent">SSH Agent</option></select></label></div>
      <label data-auth="password">密码<input name="password" type="password" autocomplete="new-password" placeholder="${p.hasSecret ? '留空沿用已保存密码' : '不记住时将在连接时输入'}"></label>
      <label data-auth="key">私钥路径<div class="remote-form-row"><input name="privateKey" placeholder="选择本地私钥文件"><button type="button" id="rem-key-pick" class="tb-btn">选择</button></div></label>
      <label data-auth="key">私钥口令<input name="passphrase" type="password" autocomplete="new-password" placeholder="未加密私钥可留空"></label>
      <div data-auth="agent" class="remote-form-hint">将使用系统 SSH Agent 自动签名（优先读取 SSH_AUTH_SOCK，Windows 自动连接 OpenSSH Agent）。</div>
      <label class="remote-check" data-remember-wrap><input name="remember" type="checkbox">记住密码／私钥口令（使用系统加密）</label>
      <label>前置跳板机<select name="jumpProfileId"><option value="">直连（不使用跳板机）</option>${jumpCandidates.map(other => `<option value="${esc(other.id)}">${esc(other.name)} (${esc(other.username)}@${esc(other.host)}:${other.port})</option>`).join('')}</select></label>
      <div class="remote-form-tunnels">
        <div class="remote-form-tunnels-head"><span>预设端口转发隧道</span><button type="button" id="rem-tunnel-add-btn" class="tb-btn">+ 添加规则</button></div>
        <div id="rem-tunnels-list" class="remote-form-tunnels-list"></div>
        <div id="rem-tunnel-composer" class="remote-tunnel-composer" hidden>
          <div class="remote-form-row remote-form-split"><label>模式<select data-tf="type"><option value="L">本地转发 (L)</option><option value="R">远程转发 (R)</option><option value="D">动态 SOCKS5 (D)</option></select></label><label>名称（可选）<input data-tf="name" placeholder="自动命名" autocomplete="off"></label></div>
          <div class="remote-form-row"><label data-tf-bind-label>本地监听地址<input data-tf="bindHost" value="127.0.0.1" autocomplete="off"></label><label data-tf-local-label>本地端口<input data-tf="localPort" type="number" min="1" max="65535" placeholder="8080"></label></div>
          <div class="remote-form-row" data-tf-target-row><label data-tf-thost-label>目标主机<input data-tf="targetHost" value="127.0.0.1" autocomplete="off"></label><label data-tf-tport-label>目标端口<input data-tf="targetPort" type="number" min="1" max="65535" placeholder="80"></label></div>
          <div class="remote-tunnel-composer-foot"><label class="remote-check"><input data-tf="autoStart" type="checkbox" checked>随连接自动开启</label><span class="spacer"></span><button type="button" id="rem-tunnel-cancel-btn" class="tb-btn">取消</button><button type="button" id="rem-tunnel-save-btn" class="tb-btn m-ok">确认添加</button></div>
        </div>
      </div>
      <div class="remote-form-error" role="status"></div><div class="m-foot">${profile ? '<button type="button" id="rem-forget-host" class="tb-btn">清除已记住指纹</button>' : ''}<span class="spacer"></span><button type="button" id="rem-form-cancel" class="tb-btn">取消</button><button type="submit" class="tb-btn m-ok">保存</button></div></form>`;
    Modal.show(box); const f = box.querySelector('form');
    for (const name of ['name', 'group', 'host', 'port', 'username', 'auth', 'privateKey', 'jumpProfileId']) {
      if (f.elements[name]) f.elements[name].value = p[name] ?? '';
    }
    f.elements.remember.checked = p.hasSecret;
    const sync = () => {
      const auth = f.elements.auth.value;
      box.querySelectorAll('[data-auth]').forEach(el => { el.hidden = el.dataset.auth !== auth; });
      const rememberWrap = box.querySelector('[data-remember-wrap]');
      if (rememberWrap) rememberWrap.hidden = auth === 'agent';
    };
    sync(); f.elements.auth.onchange = sync;

    const listEl = box.querySelector('#rem-tunnels-list');
    const composerEl = box.querySelector('#rem-tunnel-composer');
    const tf = key => composerEl.querySelector(`[data-tf="${key}"]`);
    const syncComposerMode = () => {
      const modeVal = tf('type').value;
      const targetRow = composerEl.querySelector('[data-tf-target-row]');
      if (targetRow) targetRow.hidden = modeVal === 'D';
      const bindLabel = composerEl.querySelector('[data-tf-bind-label]');
      const localLabel = composerEl.querySelector('[data-tf-local-label]');
      const tHostLabel = composerEl.querySelector('[data-tf-thost-label]');
      const tPortLabel = composerEl.querySelector('[data-tf-tport-label]');
      if (modeVal === 'R') {
        if (bindLabel?.firstChild) bindLabel.firstChild.textContent = '远程监听地址';
        if (localLabel?.firstChild) localLabel.firstChild.textContent = '本地目标端口';
        if (tHostLabel?.firstChild) tHostLabel.firstChild.textContent = '本地目标主机';
        if (tPortLabel?.firstChild) tPortLabel.firstChild.textContent = '远程监听端口';
      } else {
        if (bindLabel?.firstChild) bindLabel.firstChild.textContent = '本地监听地址';
        if (localLabel?.firstChild) localLabel.firstChild.textContent = '本地监听端口';
        if (tHostLabel?.firstChild) tHostLabel.firstChild.textContent = '远程目标主机';
        if (tPortLabel?.firstChild) tPortLabel.firstChild.textContent = '远程目标端口';
      }
    };
    const renderPresetTunnels = () => {
      listEl.innerHTML = presetTunnels.length
        ? presetTunnels.map((t, idx) => `<div class="remote-form-tunnel-row" data-preset-idx="${idx}">`
            + `<span class="remote-tunnel-mode" data-mode="${esc(t.type)}">${t.type === 'D' ? 'SOCKS5' : esc(t.type)}</span>`
            + `<span class="remote-form-tunnel-main"><strong>${esc(t.name || formatTunnelSummary(t))}</strong><small>${esc(formatTunnelSummary(t))}</small></span>`
            + `<label class="remote-form-tunnel-auto"><input type="checkbox" data-preset-auto="${idx}"${t.autoStart ? ' checked' : ''}>自启</label>`
            + `<button type="button" class="vt-btn" data-preset-del="${idx}" title="删除规则" aria-label="删除规则"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>`
            + `</div>`).join('')
        : '<div class="remote-form-tunnel-empty">未配置预设隧道</div>';
    };
    renderPresetTunnels();
    syncComposerMode();
    tf('type').onchange = syncComposerMode;
    box.querySelector('#rem-tunnel-add-btn').onclick = () => {
      composerEl.hidden = !composerEl.hidden;
      if (!composerEl.hidden) tf('localPort').focus();
    };
    box.querySelector('#rem-tunnel-cancel-btn').onclick = () => { composerEl.hidden = true; };
    box.querySelector('#rem-tunnel-save-btn').onclick = () => {
      const errEl = box.querySelector('.remote-form-error');
      errEl.textContent = '';
      const type = tf('type').value;
      const bindHost = String(tf('bindHost').value || '127.0.0.1').trim() || '127.0.0.1';
      const localPort = Number(tf('localPort').value);
      const targetHost = type === 'D' ? '' : (String(tf('targetHost').value || '127.0.0.1').trim() || '127.0.0.1');
      const targetPort = type === 'D' ? 0 : Number(tf('targetPort').value);
      if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) { errEl.textContent = '请填写 1..65535 的本地端口'; return; }
      if (type !== 'D' && (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535)) { errEl.textContent = '请填写 1..65535 的目标端口'; return; }
      const rule = {
        id: crypto.randomUUID(),
        name: String(tf('name').value || '').trim(),
        type,
        bindHost,
        localPort,
        targetHost,
        targetPort,
        autoStart: !!tf('autoStart').checked,
      };
      if (!rule.name) rule.name = formatTunnelSummary(rule);
      presetTunnels.push(rule);
      tf('name').value = '';
      tf('localPort').value = '';
      tf('targetPort').value = '';
      composerEl.hidden = true;
      renderPresetTunnels();
    };
    listEl.addEventListener('change', event => {
      const cb = event.target.closest('[data-preset-auto]');
      if (!cb) return;
      const idx = Number(cb.dataset.presetAuto);
      if (presetTunnels[idx]) presetTunnels[idx].autoStart = cb.checked;
    });
    listEl.addEventListener('click', event => {
      const del = event.target.closest('[data-preset-del]');
      if (!del) return;
      presetTunnels.splice(Number(del.dataset.presetDel), 1);
      renderPresetTunnels();
    });

    box.querySelector('#rem-key-pick').onclick = attempt(async () => { const chosen = await window.myIDE.fs.pickFile('选择SSH私钥', []); if (chosen) f.elements.privateKey.value = typeof chosen === 'string' ? chosen : chosen.path || chosen.filePaths?.[0] || ''; });
    let busy = false; const close = () => { if (!busy) closeModal(box); }; box.querySelector('#rem-form-cancel').onclick = close; box.querySelector('#rem-form-close').onclick = close;
    box.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } });
    if (profile) box.querySelector('#rem-forget-host').onclick = attempt(async () => {
      if (await Modal.confirm('清除服务器指纹', '清除后下次连接需要重新核对主机指纹。')) { await call('forgetHost', p.id); box.querySelector('.remote-form-error').textContent = '已清除；下次连接请核对新指纹。'; }
    });
    f.onsubmit = async event => {
      event.preventDefault(); if (busy) return; busy = true;
      const values = Object.fromEntries(new FormData(f)); values.id = p.id; values.remember = f.elements.remember.checked; values.tunnels = presetTunnels;
      box.querySelector('.remote-form-error').textContent = '';
      box.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try { const saved = await call('save', values, version); profiles = saved.profiles; version = saved.version; selected = saved.profiles.find(s => s.id === p.id)?.id || saved.profiles.at(-1)?.id; closeModal(box); renderSessions(); notify('服务器配置已保存。'); }
      catch (error) { if (box.isConnected) { box.querySelector('.remote-form-error').textContent = error.message; notify(error.message, true); } }
      finally { busy = false; box.querySelectorAll('button').forEach(b => { b.disabled = false; }); }
    };
    f.elements.name.focus();
  }
  function credentials(profile, titlePrefix = '连接 ', forcePrompt = false) {
    if ((!forcePrompt && profile.hasSecret) || profile.auth === 'agent') return Promise.resolve({});
    return new Promise(resolve => {
      const box = document.createElement('div'); box.className = 'remote-form'; box.dataset.selfEsc = '1';
      box.innerHTML = `<div class="m-head">${esc(titlePrefix)}${esc(profile.name)}<button type="button" class="x" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div><form class="m-body"><label>${profile.auth === 'password' ? '密码' : '私钥口令（可留空）'}<input type="password" name="secret" autocomplete="off"></label><div class="m-foot"><button type="button" class="tb-btn">取消</button><button type="submit" class="tb-btn m-ok">连接</button></div></form>`;
      Modal.show(box); let settled = false;
      const finish = value => { if (settled) return; settled = true; closeModal(box); resolve(value); };
      box.onModalHide = () => { if (!settled) { settled = true; resolve(null); } };
      box.querySelectorAll('button[type="button"]').forEach(b => { b.onclick = () => finish(null); }); box.querySelector('form').onsubmit = event => { event.preventDefault(); const value = box.querySelector('input').value; finish({ [profile.auth === 'password' ? 'password' : 'passphrase']: value }); };
      box.onkeydown = event => { if (event.key === 'Escape') { event.stopPropagation(); finish(null); } }; box.querySelector('input').focus();
    });
  }
  async function resolveChainCredentials(targetProfile) {
    const byId = new Map(profiles.map(p => [p.id, p]));
    const visited = new Set([targetProfile.id]);
    const jumps = [];
    let cur = targetProfile;
    while (cur?.jumpProfileId) {
      if (visited.has(cur.jumpProfileId)) break;
      const next = byId.get(cur.jumpProfileId);
      if (!next) break;
      visited.add(next.id);
      jumps.push(next);
      cur = next;
    }
    const jumpCredentials = {};
    for (const hop of jumps.reverse()) {
      const cred = await credentials(hop, '跳板机凭据：');
      if (cred === null) return null;
      if (Object.keys(cred).length) jumpCredentials[hop.id] = cred;
    }
    const targetCred = await credentials(targetProfile);
    if (targetCred === null) return null;
    return Object.keys(jumpCredentials).length ? { ...targetCred, jumpCredentials } : targetCred;
  }
  async function connectProfile(profileId, oldSessionId = null) {
    if (connecting) return; const profile = profiles.find(p => p.id === profileId); if (!profile) return;
    plus?.reconnect.clearForProfile(profile.id);
    connecting = true; controls();
    try {
      const supplied = await resolveChainCredentials(profile); if (supplied === null) return;
      notify('正在连接 ' + profile.name + '…');
      let result;
      try {
        result = await call('connect', profile.id, supplied);
      } catch (err) {
        const msg = String(err?.message || err || '');
        if (/无法解密/.test(msg) && !profile.jumpProfileId && profile.auth !== 'agent') {
          notify('已保存的凭据无法在当前环境解密，请重新输入', true);
          const retryCred = await credentials(profile, '重新输入凭据：', true);
          if (retryCred === null) return;
          notify('正在连接 ' + profile.name + '…');
          result = await call('connect', profile.id, retryCred);
        } else {
          throw err;
        }
      }
      sessions.set(result.id, result);
      if (oldSessionId) await restoreSessionAfterReconnect(result, oldSessionId);
      else { await activateSession(result.id); await newTerminal(); }
      notify('已连接 ' + profile.name);
    } finally { connecting = false; renderSessions(); }
  }
  async function connect() { return connectProfile(selected); }
  async function restoreSessionAfterReconnect(newSession, oldSessionId) {
    sessions.set(newSession.id, newSession);
    const oldTerms = [...terminals.values()].filter(t => t.sid === oldSessionId);
    const shouldFocus = !connected() || sid === oldSessionId || selected === newSession.profileId;
    if (shouldFocus) {
      sid = newSession.id; selected = newSession.profileId;
      panes.remote.serial++; panes.remote.selected.clear(); panes.remote.entries = []; panes.remote.path = newSession.home || '';
      renderSessions(); renderPane('remote');
      if (api().tunnelList && !tunnelsBySession.has(sid)) {
        void call('tunnelList', sid).then(list => { tunnelsBySession.set(sid, list || []); renderTunnelBadge(); if (tunnelPopover) renderTunnelPopover(); }).catch(() => {});
      }
      if (tunnelPopover) renderTunnelPopover();
      if (mode === 'files') void browse('remote', panes.remote.path).catch(() => {});
      else if (mode === 'overview') void loadOverview({ silent: true });
    } else {
      renderSessions();
    }
    if (oldTerms.length) {
      for (const t of oldTerms) {
        const oldId = t.id, newId = crypto.randomUUID(), cols = t.term.cols || 80, rows = t.term.rows || 24;
        terminals.delete(oldId); t.id = newId; t.sid = newSession.id; t.closed = false; t.opened = false; t.remoteSize = null;
        terminals.set(newId, t);
        if (activeTerm === oldId) activeTerm = newId;
        plus?.workspace.migrateTerminalId(oldId, newId);
        try {
          await call('openTerminal', newSession.id, newId, cols, rows);
          t.opened = true; t.remoteSize = cols + ':' + rows;
          t.term.writeln('\r\n\x1b[32m[连接已恢复，新会话已附着]\x1b[0m');
        } catch (error) {
          t.closed = true;
          t.term.writeln('\r\n恢复终端失败：' + error.message);
        }
      }
      renderTerminals(); requestFit();
      if (visible && mode === 'terminal' && !Modal.stack.length) terminals.get(activeTerm)?.term?.focus?.();
    } else if (shouldFocus) {
      await activateSession(newSession.id);
      if (mode === 'terminal' && !activeTerm) await newTerminal();
    }
    notify('已自动重连 ' + newSession.name);
  }
  async function activateSession(id) {
    sid = id || null; const s = current(); if (s) selected = s.profileId; renderSessions();
    if (connected() && !tunnelsBySession.has(sid) && api().tunnelList) {
      void call('tunnelList', sid).then(list => { tunnelsBySession.set(sid, list || []); renderTunnelBadge(); if (tunnelPopover) renderTunnelPopover(); }).catch(() => {});
    }
    if (tunnelPopover) renderTunnelPopover();
    panes.remote.serial++; panes.remote.selected.clear(); panes.remote.entries = []; panes.remote.path = s?.home || '';
    clearRemoteSearch();
    renderPane('remote'); if (connected()) await browse('remote', panes.remote.path);
    const existing = [...terminals.values()].find(t => t.sid === sid && !t.closed); activeTerm = existing?.id || null; renderTerminals(); if (existing) selectTerminal(existing.id);
    plus?.onProfileChanged();
  }
  function visibleTerminalIds() {
    if (!plus) return activeTerm ? [activeTerm] : [];
    return plus.workspace.getVisibleTerminalIds(activeTerm, terminals);
  }
  function fit(t) {
    if (!t || !visible || mode !== 'terminal' || !visibleTerminalIds().includes(t.id) || !t.container.clientWidth) return;
    try {
      t.fit.fit(); const size = t.term.cols + ':' + t.term.rows;
      // 重复 window-change 会让远端 Shell 重画提示符，缩放和切标签只发送真正改变的行列数。
      if (t.opened && !t.closed && t.remoteSize !== size) {
        t.remoteSize = size;
        void call('resize', t.sid, t.id, t.term.cols, t.term.rows).catch(() => { if (t.remoteSize === size) t.remoteSize = null; });
      }
    } catch {}
  }
  function requestFit() {
    // 拖动窗口和切换标签的多次通知合并到一帧，避免连续强制读取布局。
    if (fitFrame || !visible || mode !== 'terminal') return;
    fitFrame = requestAnimationFrame(() => { fitFrame = 0; for (const id of visibleTerminalIds()) fit(terminals.get(id)); });
  }
  function terminalTheme(css = getComputedStyle(q('remote-main'))) {
    // ANSI 颜色保持终端语义；普通字色按背景亮度选择，避免随粉色 UI 文字一起染色。
    const rgb = css.backgroundColor.match(/[\d.]+/g)?.slice(0, 3).map(Number) || [0, 0, 0];
    const light = rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 > 150;
    return { background: css.backgroundColor, foreground: light ? '#30343b' : '#eee9ec', cursor: css.getPropertyValue('--accent').trim(),
      black: light ? '#30343b' : '#50434b', red: light ? '#ad2639' : '#e87989', green: light ? '#297341' : '#92c992', yellow: light ? '#8b6019' : '#dfc07f',
      blue: light ? '#285fa8' : '#8caee2', magenta: light ? '#9b3985' : '#cf9dca', cyan: light ? '#15717b' : '#89c5cc', white: light ? '#626975' : '#d6ced3',
      brightBlack: light ? '#737984' : '#aa96a2', brightRed: light ? '#c23443' : '#ffa2ac', brightGreen: light ? '#287f39' : '#b5e2a3', brightYellow: light ? '#957013' : '#f5db9d',
      brightBlue: light ? '#326fd0' : '#b1c9f4', brightMagenta: light ? '#ab428f' : '#e5b8de', brightCyan: light ? '#137986' : '#b2e1e5', brightWhite: light ? '#30343b' : '#fff4f8' };
  }
  // SSH 终端文字跟随编辑区字号（--editor-font-size），与界面壳层字号解耦。
  function terminalFontSize() {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--editor-font-size')) || 13;
  }
  function syncTerminalAppearance() {
    if (!visible) return;
    appearanceDirty = false;
    const css = getComputedStyle(q('remote-main')), theme = terminalTheme(css), fontSize = terminalFontSize();
    for (const t of terminals.values()) {
      // xterm 用对象引用判断 theme 变化；无关 body/root 样式变化不能反复触发整屏重绘。
      if (Object.keys(theme).some(key => t.term.options.theme[key] !== theme[key])) t.term.options.theme = theme;
      if (t.term.options.fontSize !== fontSize) { t.term.options.fontSize = fontSize; fit(t); }
    }
  }
  function requestAppearance() {
    appearanceDirty = true;
    if (!visible || !terminals.size) return;
    if (appearanceRaf) return;
    const run = () => {
      appearanceRaf = 0;
      if (!appearanceDirty || !visible || !terminals.size) return;
      syncTerminalAppearance();
    };
    // 主题切换会先动 body class 再写 inline 变量，合并到下一帧再读样式，避免半更新状态反复 getComputedStyle 重排。
    if (typeof requestAnimationFrame === 'function') appearanceRaf = requestAnimationFrame(run) || 1;
    else Promise.resolve().then(run);
  }
  function mountTerminal(id,sessionId,opened=false){
    if(terminals.has(id))return terminals.get(id);
    if(!window.Terminal||!window.FitAddon)throw Error('终端组件未加载，请检查依赖');
    const container = document.createElement('div'); container.className = 'remote-terminal'; q('remote-terminal-panes').append(container);
    const term = new Terminal({ fontSize: terminalFontSize(), fontFamily: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace', lineHeight: 1.45, fontWeight: '400', scrollback: 3000, cursorBlink: true, allowProposedApi: false, theme: terminalTheme() });
    const fitter = new FitAddon.FitAddon(); term.loadAddon(fitter); term.open(container);
    const t = { id, sid:sessionId, term, fit: fitter, container, name: sessions.get(sessionId)?.name||'SSH', closed: false, opened };
    let inputChain = Promise.resolve();
    t.__sendInput = data => {
      if (t.closed || !t.opened) return Promise.resolve();
      inputChain = inputChain.then(async () => { for (let i = 0; i < data.length; i += 2048) await call('input', t.sid, t.id, data.slice(i, i + 2048)); }).catch(error => notify(error.message, true));
      return inputChain;
    };
    t.__disposeLinks = window.RemoteTerminalPlus?.attachTerminalLinks?.(term, { openExternal: uri => window.myIDE?.shell?.openExternal?.(uri) })?.dispose;
    terminals.set(id,t);renderTerminals();
    term.onData(data => {
      if (t.closed || !t.opened) return; if (data.length > 1024 * 1024) { notify('粘贴内容超过1MiB，请使用文件上传。', true); return; }
      const targets = plus ? plus.workspace.getBroadcastTargets(t.id, terminals) : [t];
      for (const target of targets) void target.__sendInput?.(data);
    });
    term.attachCustomKeyEventHandler(event => {
      if (event.type === 'keydown' && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
        if (plus && visible && mode === 'terminal' && !Modal.stack.length) { plus.openFind(); return false; }
      }
      if (event.type === 'keydown' && event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'c') { void window.myIDE.clip.copy(term.getSelection()); return false; }
      if (event.type === 'keydown' && event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'v') { void window.myIDE.clip.readText().then(text => term.paste(text)); return false; }
      return true;
    });
    container.addEventListener('mousedown', () => {
      if (plus?.workspace.getState().splitMode !== 'single' && activeTerm !== t.id) {
        const st = plus.workspace.getState();
        plus.workspace.focusPane(st.secondaryTermId === t.id ? 1 : 0, terminals);
        selectTerminal(t.id);
      }
    });
    // 编辑器的全局快捷键不能消费终端里的Ctrl+C、Tab和方向键。
    for (const type of ['keydown', 'keyup']) container.addEventListener(type, event => event.stopPropagation());
    return t;
  }
  let xtermLoading = null;
  const pendingTerminals = new Map();
  function ensureXtermLoaded() {
    if (window.Terminal && window.FitAddon) return Promise.resolve();
    if (!window.VendorLoader?.loadGroup) return Promise.reject(Error('终端组件未加载，请检查依赖'));
    if (xtermLoading) return xtermLoading;
    const host = q('remote-terminal-empty');
    const showHint = host && !activeTerm && !host.hidden;
    if (showHint) host.innerHTML = '<div class="remote-empty">正在加载终端组件…</div>';
    xtermLoading = window.VendorLoader.loadGroup('xterm').then(() => {
      if (!window.Terminal || !window.FitAddon) throw Error('终端组件初始化失败，请检查依赖');
    }).finally(() => {
      xtermLoading = null;
      if (!activeTerm) renderEmptyTerminal();
    });
    return xtermLoading;
  }
  async function newTerminal(){
    if(!connected())return;
    const targetSid = sid;
    if (!window.Terminal || !window.FitAddon) {
      await ensureXtermLoaded();
      if (!visible || !connected() || sid !== targetSid || !sessions.has(targetSid)) return;
    }
    const id=crypto.randomUUID(),t=mountTerminal(id,targetSid),term=t.term;selectTerminal(id);fit(t);
    try { const cols = term.cols, rows = term.rows; await call('openTerminal', t.sid, id, cols, rows); t.remoteSize = cols + ':' + rows; t.opened = true; fit(t); if (visible && mode === 'terminal' && activeTerm === id && !Modal.stack.length) term.focus(); }
    catch (error) { t.closed = true; term.writeln('\r\n连接终端失败：' + error.message); renderTerminals(); throw error; }
  }

  function showTerminal(sessionId,id){
    const pending = pendingTerminals.get(id);
    if (pending && pending.sessionId === sessionId) { pending.pendingShow = true; return; }
    const t=terminals.get(id);if(!t||t.sid!==sessionId)throw Error('终端尚未显示，请在远程服务器页面查看');selectTerminal(id);
  }
  function renderEmptyTerminal() {
    const host = q('remote-terminal-empty');
    if (!host) return;
    if (activeTerm) {
      host.hidden = true;
      host.setAttribute('aria-hidden', 'true');
      return;
    }
    host.hidden = false;
    host.setAttribute('aria-hidden', 'false');
    const profile = profiles.find(p => p.id === selected);
    const isConn = connected();
    let title, sub, hint, btnLabel, btnDisabled = false, action = 'connect';
    if (!profile) {
      title = '还没有配置远程服务器';
      sub = '添加主机地址、端口与认证信息';
      hint = '支持密码与 SSH 私钥认证，连接后即可开启交互终端与 SFTP 文件传输。';
      btnLabel = '新建服务器连接';
      action = 'add';
    } else if (connecting) {
      title = profile.name;
      sub = `${profile.username}@${profile.host}:${profile.port}`;
      hint = '正在建立 SSH 会话并验证主机指纹，请稍候…';
      btnLabel = '正在连接…';
      btnDisabled = true;
    } else if (isConn) {
      title = profile.name;
      sub = `${profile.username}@${profile.host}:${profile.port}`;
      hint = '当前服务器已连接，点击下方按钮新建一个交互式 SSH 终端。';
      btnLabel = '新建 SSH 终端';
      action = 'new-terminal';
    } else {
      title = profile.name;
      sub = `${profile.username}@${profile.host}:${profile.port}`;
      hint = '当前未建立 SSH 会话，连接后将自动打开交互终端。';
      btnLabel = '连接当前服务器';
      action = 'connect';
    }
    const badgeSvg = profile
      ? '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="1.6"/><rect x="3" y="13" width="18" height="7" rx="1.6"/><path d="M7 7.5h.5M7 16.5h.5M11 7.5h6M11 16.5h6"/></svg>'
      : '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/></svg>';
    const btnIcon = action === 'add'
      ? '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>'
      : action === 'new-terminal'
        ? '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4l4 4-4 4M9 12h4"/></svg>'
        : '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4"/></svg>';
    host.innerHTML = `<div class="remote-empty-card">`
      + `<div class="remote-empty-head">`
      + `<span class="remote-empty-mark">${badgeSvg}</span>`
      + `<div class="remote-empty-tx"><strong class="remote-empty-title">${esc(title)}</strong><span class="remote-empty-sub">${esc(sub)}</span></div>`
      + `</div>`
      + `<p class="remote-empty-hint">${esc(hint)}</p>`
      + `<button type="button" class="remote-empty-cta" data-empty-act="${action}"${btnDisabled ? ' disabled' : ''}>${btnIcon}<span>${esc(btnLabel)}</span></button>`
      + `<div class="remote-empty-sub-actions"><button type="button" class="remote-empty-link" data-empty-act="snippets">快捷命令片段</button></div>`
      + `</div>`;
  }
  async function toggleSplit(nextMode) {
    if (!plus) return;
    const cur = plus.workspace.getState().splitMode;
    const target = cur === nextMode ? 'single' : nextMode;
    if (target !== 'single' && terminals.size < 2) {
      if (!connected()) { notify('需要至少 2 个终端才能分屏，请先连接或新建终端', true); return; }
      const prevId = activeTerm;
      await newTerminal();
      plus.workspace.setSplitMode(target, terminals, prevId, activeTerm);
    } else {
      plus.workspace.setSplitMode(target, terminals, activeTerm);
    }
    renderTerminals(); requestFit();
  }
  function renderTerminals() {
    const ws = plus?.workspace.getState();
    const visibleIds = visibleTerminalIds();
    const activeSplit = !!(ws && ws.splitMode !== 'single');
    q('remote-terminal-tabs').innerHTML = [...terminals.values()].map((t, i) => {
      const paneRole = activeSplit ? (ws.primaryTermId === t.id ? '主' : ws.secondaryTermId === t.id ? '副' : '') : '';
      const inBc = !!(ws?.broadcastEnabled && ws.broadcastIds.includes(t.id));
      return `<span class="remote-terminal-tab${activeTerm === t.id ? ' active' : ''}${inBc ? ' is-broadcast' : ''}"><button data-term="${esc(t.id)}">${paneRole ? '<em class="remote-term-pane-tag">' + paneRole + '</em>' : ''}${inBc ? '<i class="remote-term-bc-dot" title="已纳入广播输入"></i>' : ''}${esc(t.name)} · ${i + 1}${t.closed ? '（已关闭）' : ''}</button><button type="button" data-close-term="${esc(t.id)}" title="关闭终端" aria-label="关闭终端"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></span>`;
    }).join('');
    renderEmptyTerminal();
    for (const t of terminals.values()) {
      const shown = visibleIds.includes(t.id);
      t.container.classList.toggle('hidden', !shown);
      if (activeSplit && shown) {
        t.container.style.order = ws.secondaryTermId === t.id ? '2' : '1';
        t.container.classList.toggle('is-split-focused', activeTerm === t.id);
      } else {
        t.container.style.order = '';
        t.container.classList.remove('is-split-focused');
      }
    }
    plus?.syncTerminalTools();
  }
  function selectTerminal(id) { activeTerm = id; plus?.workspace.selectTab(id, terminals); const t = terminals.get(id); if (t) { const changed = sid !== t.sid; sid = t.sid; selected = sessions.get(sid)?.profileId || selected; renderSessions(); if (changed) { panes.remote.serial++; panes.remote.entries = []; panes.remote.selected.clear(); panes.remote.path = current()?.home || ''; renderPane('remote'); if (connected()) void browse('remote', panes.remote.path).catch(error => notify(error.message, true)); } } mode = 'terminal'; renderMode(); renderTerminals(); plus?.onActiveTerminalChanged(); if (t) requestFit(); }
  function renderMode() {
    q('remote-files').classList.toggle('hidden', mode !== 'files');
    q('remote-terminal-area').classList.toggle('hidden', mode !== 'terminal');
    q('remote-overview')?.classList.toggle('hidden', mode !== 'overview');
    for (const tab of ['terminal', 'files', 'overview']) q('remote-tab-' + tab)?.classList.toggle('active', mode === tab);
    // 概览的定时刷新只在概览页可见时跑：切走就停，避免白占 SSH 通道。
    if (mode === 'overview' && visible && connected()) { void loadOverview(); startOverviewTimer(); }
    else stopOverviewTimer();
  }
  // ── 右键菜单 ──────────────────────────────────────────────────────────
  // 远程/本地文件列表原来只有顶部那排「新建目录 / 重命名 / 删除」，用户在
  // 具体某个文件上没有任何就地操作入口（尤其「编辑远程文件」根本不存在）。
  //
  // 关键设计：编辑走「下载到临时目录 → 用编辑器打开 → 保存时自动传回」。
  // 不能只下载了事 —— 编辑器保存写的是本地文件，若不挂回程，用户改了半天空欢喜。
  // 回程用 remote-edit 模块登记的映射（本地路径 → {sessionId, remotePath}）。
  let ctxMenu = null, ctxMenuCleanup = null;
  function closeFileMenu() {
    ctxMenu?.remove(); ctxMenu = null;
    if (ctxMenuCleanup) { ctxMenuCleanup(); ctxMenuCleanup = null; }
    document.removeEventListener('pointerdown', onFileMenuDown, true);
    document.removeEventListener('keydown', onFileMenuKey, true);
  }
  function onFileMenuDown(event) { if (!ctxMenu?.contains(event.target)) closeFileMenu(); }
  // Esc 关闭：仓库里其它右键菜单都支持（app.js 的 Esc 处理只覆盖 #ctx-menu，
  // 这个菜单是独立元素，必须自己监听，否则用户按 Esc 没反应会觉得卡住了）。
  function onFileMenuKey(event) {
    if (event.key !== 'Escape' || !ctxMenu) return;
    event.preventDefault(); event.stopPropagation();
    closeFileMenu();
  }
  function showFloatingMenu(buildItems, { x, y, anchorEl, className = 'remote-file-menu', attrs = {}, onClose = null } = {}) {
    closeAllPopups('ctx');
    closeFileMenu();
    const menu = document.createElement('div');
    menu.className = className;
    menu.setAttribute('role', 'menu');
    for (const [k, v] of Object.entries(attrs)) menu.setAttribute(k, v);
    const add = (icon, label, fn, opts = {}) => {
      if (opts.hidden) return;
      const item = document.createElement('button');
      item.type = 'button'; item.className = 'ctx-item with-icon' + (opts.danger ? ' danger' : '');
      item.setAttribute('role', 'menuitem');
      if (opts.action) item.dataset.action = opts.action;
      if (opts.disabled) item.disabled = true;
      item.innerHTML = '<span class="ctx-item-ic">' + icon + '</span>';
      const span = document.createElement('span'); span.textContent = label; item.append(span);
      item.onclick = ev => { ev.stopPropagation(); closeFileMenu(); if (!opts.disabled) fn(); };
      menu.append(item);
    };
    const sep = () => { const d = document.createElement('div'); d.className = 'ctx-sep'; menu.append(d); };
    buildItems(add, sep);
    menu.style.left = '0px'; menu.style.top = '0px';
    document.body.append(menu);
    const r = menu.getBoundingClientRect();
    let left = x ?? 8, top = y ?? 8;
    if (anchorEl) {
      const ar = anchorEl.getBoundingClientRect();
      if (ar.width || ar.height) {
        left = ar.right - (r.width || 160);
        top = ar.bottom + 4;
        if (top + (r.height || 180) > innerHeight - 8) top = ar.top - (r.height || 180) - 4;
      }
    }
    menu.style.left = Math.max(8, Math.min(left, innerWidth - r.width - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(top, innerHeight - r.height - 8)) + 'px';
    ctxMenu = menu;
    ctxMenuCleanup = onClose;
    document.addEventListener('pointerdown', onFileMenuDown, true);
    document.addEventListener('keydown', onFileMenuKey, true);
    menu.querySelector('.ctx-item:not(:disabled)')?.focus({ preventScroll: true });
    return menu;
  }

  function openProfileMenu(p, event) {
    if (!p) return;
    const live = [...sessions.values()].filter(s => s.profileId === p.id && s.state !== 'disconnected');
    const addr = `${p.username}@${p.host}:${p.port}`;
    showFloatingMenu((add, sep) => {
      if (live.length) {
        const targetSid = (current()?.profileId === p.id && sid) ? sid : live.at(-1).id;
        add(icons.disconnect, '断开连接', () => { void disconnectSession(targetSid).catch(err => notify(err.message, true)); });
      } else {
        add(icons.connect, '连接服务器', () => { selected = p.id; void connectProfile(p.id).catch(err => notify(err.message, true)); });
      }
      add(icons.edit, '编辑配置…', () => form(p));
      add(icons.copy, '复制地址', () => copyText(addr, '已复制地址：' + addr));
      sep();
      add(icons.trash, '删除', () => { void deleteProfile(p).catch(err => notify(err.message, true)); }, { danger: true });
    }, { x: event.clientX, y: event.clientY, className: 'remote-file-menu remote-profile-menu' });
  }

  function openPaneMoreMenu(side, triggerBtn) {
    const pane = panes[side], root = q('remote-' + side + '-pane');
    if (!pane || !root) return;
    if (ctxMenu?.dataset.paneMenu === side) { closeFileMenu(); return; }
    const isRemote = side === 'remote';
    if (isRemote && !connected()) return;
    const cnt = pane.selected.size > 1 ? '（' + pane.selected.size + ' 项）' : '';
    triggerBtn?.setAttribute('aria-expanded', 'true');
    showFloatingMenu((add, sep) => {
      add(icons.newFile, '新建文件…', () => void createEntry(side, pane.path, false), { action: 'newfile' });
      add(icons.rename, '重命名…', () => { void renameSelected(side).catch(err => notify(err.message, true)); }, { action: 'rename', disabled: pane.selected.size !== 1 });
      if (isRemote) {
        add(icons.chmod, '权限 (chmod)…' + cnt, () => { void openChmodModal([...pane.selected]).catch(err => notify(err.message, true)); }, { action: 'chmod', disabled: !pane.selected.size });
      }
      add(icons.measure, '算全部大小', () => { void measurePane(side, pane).catch(err => notify(err.message, true)); }, { action: 'measure', disabled: root.dataset.measuring === '1' });
      sep();
      add(icons.trash, '删除' + cnt, () => { void removeSelected(side).catch(err => notify(err.message, true)); }, { action: 'remove', danger: true, disabled: !pane.selected.size });
    }, {
      anchorEl: triggerBtn,
      className: 'remote-file-menu remote-pane-more-menu',
      attrs: { 'data-pane-menu': side },
      onClose: () => triggerBtn?.setAttribute('aria-expanded', 'false'),
    });
  }

  function openFileMenu(side, event) {
    const pane = panes[side];
    const row = event.target.closest('[data-path]');
    const path = row?.dataset.path || null;
    const entry = path ? pane.byPath.get(path) : null;
    const isRemote = side === 'remote';
    const isFile = entry && !entry.directory;
    const multi = pane.selected.size > 1;
    const cnt = multi ? '（' + pane.selected.size + ' 项）' : '';

    showFloatingMenu((add, sep) => {
      // ① 编辑 / 打开
      if (isFile) {
        add(icons.edit, isRemote ? '编辑远程文件' : '打开', () => editEntry(side, entry));
      } else if (entry?.directory) {
        add(icons.edit, '打开目录', () => { pane.selected.clear(); pane.selected.add(entry.path); void browse(side, entry.path); });
      }
      if (pane.selected.size) {
        sep();
        if (isRemote) {
          add(icons.download, '下载到本地…' + cnt, () => transferSelected(side, 'download'));
        } else {
          add(icons.upload, '上传到远程…' + cnt, () => transferSelected(side, 'upload'));
        }
      }
      if (path) {
        add(icons.copy, '复制路径' + cnt, () => {
          const text = multi ? [...pane.selected].join('\n') : path;
          copyText(text, multi ? '已复制 ' + pane.selected.size + ' 个路径' : '已复制路径');
        });
      }
      sep();
      add(icons.rename, '重命名…', () => { void renameSelected(side).catch(err => notify(err.message, true)); }, { disabled: pane.selected.size !== 1 });
      if (isRemote) {
        add(icons.chmod, '权限 (chmod)…' + cnt, () => { void openChmodModal([...pane.selected]).catch(error => notify(error.message, true)); }, { disabled: !pane.selected.size });
      }
      add(icons.trash, '删除' + cnt, () => { void removeSelected(side).catch(err => notify(err.message, true)); }, { danger: true, disabled: !pane.selected.size });
      const targetDir = entry?.directory ? entry.path : pane.path;
      sep();
      add(icons.newFile, '新建文件…', () => void createEntry(side, targetDir, false));
      add(icons.newDir, '新建目录…', () => void createEntry(side, targetDir, true));
      if (isRemote) {
        add(icons.search, '搜索远程文件…', () => openRemoteSearch(targetDir));
      }
      sep();
      add(icons.refresh, '刷新', () => { void browse(side, pane.path).catch(() => {}); });
    }, { x: event.clientX, y: event.clientY, className: 'remote-file-menu' });
  }

  // 新建文件 / 新建目录。dir 是目标父目录，isDir 决定建哪种。
  // 名称校验与顶部工具条的「新建目录」保持一致，避免两处规则不同。
  const NAME_BAD = /[\\/\0\r\n]/;
  async function createEntry(side, dir, isDir) {
    const label = isDir ? '新建目录' : '新建文件';
    const name = await Modal.prompt(label, isDir ? '目录名称' : '文件名称（可带扩展名，如 frps.toml）', '');
    if (!name) return;
    const trimmed = String(name).trim();
    if (!trimmed || NAME_BAD.test(trimmed) || trimmed === '.' || trimmed === '..') {
      MI.toast('名称不能为空，也不能包含路径分隔符', 'err');
      return;
    }
    // 自己拼路径，不依赖后面的 joined：那个 const 在同一模块作用域末尾定义，
    // 虽然运行时已初始化，但读代码时容易误以为有 TDZ 风险。
    const sepChar = side === 'remote' ? '/' : '\\';
    const baseDir = String(dir).replace(/[\\/]+$/, '');
    const target = (baseDir || (side === 'remote' ? '' : sepChar)) + sepChar + trimmed;
    try {
      if (side === 'remote') {
        await call(isDir ? 'mkdir' : 'createFile', sid, target);
      } else {
        await call(isDir ? 'localMkdir' : 'localCreateFile', target);
      }
      // 建完刷新该面板；新建文件后直接打开编辑（新建的目的就是写内容）。
      await browse(side, dir).catch(() => {});
      if (!isDir) {
        const entry = panes[side].byPath.get(target);
        if (entry) await editEntry(side, entry);
        else notify('已创建 ' + trimmed + '（刷新后可见）', false);
      } else {
        notify('已创建目录 ' + trimmed, false);
      }
    } catch (error) {
      notify('新建失败：' + ((error && error.message) || error), true);
    }
  }

  // 只刷新选中态与计数（多选/范围选择时用；虚拟列表下不重建 DOM）
  function paintSelection(side) {
    const pane = panes[side], root = q('remote-' + side + '-pane');
    if (!root) return;
    for (const r of root.querySelectorAll('[data-path]')) {
      const on = pane.selected.has(r.dataset.path);
      r.classList.toggle('selected', on);
      r.setAttribute('aria-selected', on ? 'true' : 'false');
    }
    root.querySelector('.remote-file-status').textContent = formatFileStatus(pane);
  }

  // 右键菜单里的「下载 / 上传」：作用对象是当前选中的那一批文件。
  // 复用顶部工具条那条 enqueue 链路（含冲突确认、进度队列），不另造一套传输。
  async function transferSelected(side, action) {
    const sources = [...panes[side].selected];
    if (!sources.length) { notify('请先选择文件', true); return; }
    try { await enqueue(action, sources); }
    catch (error) { notify(error.message, true); }
  }

  // ── 远程文件编辑弹框 ──────────────────────────────────────────────────
  // 用户要求：右键「编辑远程文件」应该是**独立弹出一个编辑框**，不要在标签页之间跳、
  // 也不要把远程面板收起来。之前两版都不对 —— 一版是下载到临时目录再当本地文件打开，
  // 一版是塞进主编辑器（会把当前正在看的文件和视图挤掉）。
  //
  // 这里用 Modal 弹一个自包含的浮层：CodeMirror 编辑 + 保存/关闭，直接读 remote://
  // 虚拟路径（fs:* 层已转发到 SFTP），保存即写回服务器。
  let remoteEditorBox = null;

  function closeRemoteEditor() {
    if (!remoteEditorBox) return;
    const box = remoteEditorBox;
    remoteEditorBox = null;
    try { box.__editor?.destroy?.(); } catch {}
    try { box.__cleanup?.(); } catch {}
    while (Modal.stack.includes(box)) Modal.hide();
  }

  async function openRemoteEditor(entry) {
    if (!entry || entry.directory) return;
    if (!connected()) { MI.toast('请先连接服务器再编辑远程文件', 'err'); return; }
    // 同一文件已经开着就直接聚焦，不重复弹（避免多个框改同一文件互相覆盖）。
    if (remoteEditorBox?.__path === entry.path) {
      remoteEditorBox.__editor?.focus?.();
      return;
    }
    closeRemoteEditor();

    const virtual = window.myIDE.remote.virtualPath(sid, entry.path);
    const box = document.createElement('div');
    box.className = 're-box';
    box.dataset.selfEsc = '1';
    box.innerHTML =
      '<div class="m-head"><span class="re-title"></span><button type="button" class="x" data-re="close" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>'
      + '<div class="re-sub"></div>'
      + '<div class="re-host"><div class="re-loading">正在读取…</div></div>'
      + '<div class="m-foot"><span class="re-state"></span><span class="spacer"></span>'
      + '<button type="button" class="tb-btn" data-re="close">关闭</button>'
      + '<button type="button" class="tb-btn m-ok" data-re="save">保存 (Ctrl+S)</button></div>';
    box.querySelector('.re-title').textContent = entry.name || entry.path.split('/').pop();
    box.querySelector('.re-sub').textContent = entry.path;

    const host = box.querySelector('.re-host');
    const stateEl = box.querySelector('.re-state');
    let dirty = false;
    let savedVersion = null;
    let editor = null;

    const setState = text => { stateEl.textContent = text || ''; };

    // 保存：拿磁盘当前版本做条件写，远程被别人改过就拒绝（与本地保存同一条规矩）。
    const save = async () => {
      if (!editor) return;
      const content = editor.getValue();
      setState('正在保存…');
      try {
        // 注意 fs:fileVersion 返回的是 {version} / {error} 形状（没有 ok 字段），
        // 直接用 current.error 判断，别再写 !current.ok === false 这种无效表达式。
        const current = await window.myIDE.fs.fileVersion(virtual);
        if (current?.error) throw Error(current.error);
        const result = await window.myIDE.fs.writeFile(virtual, content, null,
          { expectedVersion: savedVersion });
        // ⚠ fs:writeFile 成功时返回 {textFormat, version}，**没有 ok 字段** ——
        // 之前写 `if (!result?.ok) throw`，于是每次保存都报「写入失败」，
        // 但服务器上的文件其实已经写好了（端到端测试抓到的就是这个：
        // 磁盘内容变了、状态却是保存失败）。改成按 error 判断。
        if (result?.error) throw Error(result.error);
        savedVersion = result.version || savedVersion;
        dirty = false;
        setState('已写回服务器 ' + new Date().toLocaleTimeString());
      } catch (error) {
        setState('保存失败');
        MI.toast('保存失败：' + ((error && error.message) || error), 'err');
      }
    };

    box.addEventListener('click', async event => {
      const action = event.target.closest('[data-re]')?.dataset.re;
      if (!action) return;
      event.preventDefault(); event.stopPropagation();
      if (action === 'close') {
        if (dirty) {
          const ok = window.Modal?.confirm ? await Modal.confirm('关闭编辑器', '还有未保存的修改，确定关闭？') : window.confirm('还有未保存的修改，确定关闭？');
          if (!ok) return;
        }
        closeRemoteEditor();
      } else if (action === 'save') void saveOnce();
    });
    // Ctrl+S 有两条触发路径：编辑器内（CodeEditor 的 onSave）和这里（焦点在
    // 按钮/别处时）。加一个短防抖，避免同一次按键触发两次写入。
    let saving = false;
    const saveOnce = async () => {
      if (saving) return;
      saving = true;
      try { await save(); } finally { saving = false; }
    };
    box.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault(); event.stopPropagation(); void saveOnce();
      }
    });

    box.__path = entry.path;
    remoteEditorBox = box;
    Modal.show(box);
    // ⚠ 可选链不能出现在赋值左侧（`x?.y = 0` 是语法错误），必须分开判断。
    const hostEl = box.querySelector('.re-host');
    if (hostEl) hostEl.scrollTop = 0;

    try {
      const file = await window.myIDE.fs.readFile(virtual);
      if (!remoteEditorBox) return; // 读取期间被关掉了
      if (file?.error) throw Error(file.error);
      if (file?.tooLarge) throw Error('文件过大（' + Math.round((file.size || 0) / 1024) + ' KiB），请下载到本地再编辑');
      // ⚠ 字段是 content（TextFormat.decodeText 返回 {content, encoding, textFormat}），
      // 不是 text。之前读 file.text 永远是 undefined，弹框只会显示空文档 ——
      // 端到端测试（真实 SSH）才暴露出来，单测里我用了自己造的 {text} 假数据所以没发现。
      const text = file.content ?? '';
      if (file.binary) throw Error('这是二进制文件，无法以文本方式编辑');
      savedVersion = file.version || null;
      host.innerHTML = '';
      const target = document.createElement('div');
      target.className = 're-editor';
      host.append(target);
      const ext = (entry.name.split('.').pop() || '').toLowerCase();
      if (window.CodeEditor) {
        editor = window.CodeEditor.create({
          // ⚠ canEdit 是「函数」不是布尔值：code-editor 里写的是
          // `opts.canEdit && !opts.canEdit()`，传 true 会直接抛
          // "opts.canEdit is not a function"（实测弹框打开即报这个错）。
          parent: target, ext, doc: text, canEdit: () => true,
          onChange: () => { if (!dirty) { dirty = true; setState('未保存'); } },
          // Ctrl+S 交给弹框自己的保存逻辑（CodeMirror 的 Mod-s 默认会被它拦下）
          onSave: () => { void saveOnce(); },
        });
      }
      if (!editor) {
        // CodeMirror 不可用时退回 textarea：仍然能编辑保存，而不是打不开。
        const ta = document.createElement('textarea');
        ta.className = 're-textarea'; ta.value = text; ta.spellcheck = false;
        ta.addEventListener('input', () => { if (!dirty) { dirty = true; setState('未保存'); } });
        target.append(ta);
        editor = { getValue: () => ta.value, focus: () => ta.focus(), destroy: () => ta.remove() };
      }
      box.__editor = editor;
      editor.focus?.();
      setState('已加载 ' + text.length + ' 字符');
    } catch (error) {
      if (!remoteEditorBox) return;
      host.replaceChildren();
      setState('文件未载入');
      notify('读取远程文件失败：' + (error?.message || error), true);
    }

    box.__cleanup = () => { host.innerHTML = ''; };
  }

  // 编辑 / 预览：把远程文件编码成 remote:// 虚拟路径直接交给成熟的主编辑区 Viewer 打开。
  // 读写与二进制/图片/PDF/Markdown 预览全部走 fs:* 的 remote:// 路由直连 SFTP，中间不落本地盘。
  async function editEntry(side, entry, line) {
    if (!entry || entry.directory) return;
    if (side === 'local') {
      const r = await Viewer.openFile(entry.path).catch(error => ({ ok: false, error: error.message }));
      if (r?.ok === false) MI.toast('打开失败：' + (r.error || '未知原因'), 'err');
      return;
    }
    if (!connected()) { MI.toast('请先连接服务器再打开远程文件', 'err'); return; }
    const virtual = window.myIDE.remote.virtualPath(sid, entry.path);
    const r = await Viewer.openFile(virtual, Number.isInteger(line) && line > 0 ? { line } : {})
      .catch(error => ({ ok: false, error: error.message }));
    if (r?.ok === false) MI.toast('打开失败：' + (r.error || '未知原因'), 'err');
  }

  // ── 概览页（服务器仪表盘）─────────────────────────────────────────────
  // 数据全部来自主进程的固定只读采集脚本（见 remote-service 的 OVERVIEW_SCRIPT），
  // 这里只负责画与交互。
  //
  // 布局：左侧「资源监控」占大头（三条大进度条 + 网速 + 负载），右侧一列其余卡片。
  // 之前是等宽 auto-fit 网格，八张卡片大小一致、参差不齐地换行，CPU/内存这种
  // 最该被看见的数据和「主目录占用」占同样面积，视线没有落点。
  //
  // 交互：点每一行都能做进一步操作（跳文件、开终端、看日志），
  // 全部通过「在已有终端里投递命令」实现 —— 复用现成终端（能看输出、能 Ctrl+C），
  // 不另开一条命令执行通道。
  let overviewSerial = 0, overviewTimer = null;
  let overviewCpuPrev = null, overviewNetPrev = null, overviewLastAt = 0;
  let overviewCpuLast = 0, overviewRxLast = 0, overviewTxLast = 0;
  let overviewLast = null; // 上一份数据，供点击时取行内上下文
  let overviewHistory = []; // 近 5 分钟内存级采样点（最多 60 个）
  let overviewHistorySid = null;

  const SPARK_W = 120, SPARK_H = 24;
  const SPARK_X_MIN = 2.5, SPARK_X_MAX = 117.5;
  const SPARK_Y_TOP = 3.5, SPARK_Y_BOT = 20.5;
  const SPARK_LABELS = { cpu: 'CPU', mem: '内存', net: '网卡' };

  function pushOverviewSample(sample) {
    if (sid !== overviewHistorySid) {
      overviewHistory = [];
      overviewHistorySid = sid;
    }
    const ts = Number.isFinite(sample?.ts) ? sample.ts
      : (Number.isFinite(sample?.t) ? sample.t : Date.now());
    overviewHistory.push({
      ts,
      cpu: Number.isFinite(sample?.cpu) ? sample.cpu : 0,
      mem: Number.isFinite(sample?.mem) ? sample.mem : 0,
      net: Number.isFinite(sample?.net) ? sample.net : 0,
    });
    if (overviewHistory.length > 60) overviewHistory.shift();
  }

  /** 将采样历史转为折线坐标、渐变面积路径与最近采样点，兼顾 1-2 点初期可读性。 */
  function buildSparkData(values, timestamps, minCeil = 100) {
    if (!values || !values.length) {
      return { pointsAttr: '', areaPath: '', points: [], last: null, ceil: minCeil, peak: 0 };
    }
    const clean = values.map(v => (Number.isFinite(v) && v >= 0 ? v : 0));
    const peak = Math.max(0, ...clean);
    const ceil = Math.max(minCeil, peak, 1);
    const yFor = v => SPARK_Y_BOT - (v / ceil) * (SPARK_Y_BOT - SPARK_Y_TOP);
    const samplePts = clean.map((v, i) => {
      const x = clean.length === 1
        ? SPARK_X_MAX
        : SPARK_X_MIN + (i / (clean.length - 1)) * (SPARK_X_MAX - SPARK_X_MIN);
      return {
        x,
        y: yFor(v),
        value: v,
        ts: Array.isArray(timestamps) && Number.isFinite(timestamps[i]) ? timestamps[i] : 0,
      };
    });
    const drawPts = samplePts.length === 1
      ? [{ x: SPARK_X_MIN, y: samplePts[0].y }, { x: SPARK_X_MAX, y: samplePts[0].y }]
      : samplePts;
    const pointsAttr = drawPts.map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ');
    const areaPath = 'M ' + drawPts.map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' L ')
      + ' L ' + drawPts.at(-1).x.toFixed(1) + ',' + SPARK_Y_BOT.toFixed(1)
      + ' L ' + drawPts[0].x.toFixed(1) + ',' + SPARK_Y_BOT.toFixed(1) + ' Z';
    return { pointsAttr, areaPath, points: samplePts, last: samplePts.at(-1), ceil, peak };
  }

  function collectSparkSeries() {
    const tsList = overviewHistory.map(p => p.ts);
    return {
      cpu: buildSparkData(overviewHistory.map(p => p.cpu), tsList, 100),
      mem: buildSparkData(overviewHistory.map(p => p.mem), tsList, 100),
      net: buildSparkData(overviewHistory.map(p => p.net), tsList, 1024),
    };
  }

  function formatSparkRange(key, data) {
    if (!data || !data.points.length) return { text: '—', title: '' };
    const count = data.points.length;
    if (key === 'net') {
      const peakTxt = fmtRate(data.peak);
      const ceilTxt = fmtRate(data.ceil);
      const text = data.peak <= 0
        ? '量程 ' + ceilTxt
        : (data.peak < data.ceil ? '峰 ' + peakTxt + ' / ' + ceilTxt : '峰 ' + peakTxt);
      return { text, title: '近 ' + count + ' 次采样峰值 ' + peakTxt + ' · 量程 0–' + ceilTxt };
    }
    const peakVal = Math.round(data.peak);
    return {
      text: '峰 ' + peakVal + '%',
      title: '近 ' + count + ' 次采样峰值 ' + peakVal + '% · 量程 0–100%',
    };
  }

  function fmtSparkValue(key, value) {
    if (key === 'net') return fmtRate(value);
    return Math.round(Number.isFinite(value) ? value : 0) + '%';
  }

  const fmtClock = ts => {
    if (!Number.isFinite(ts) || ts <= 0) return '—';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '—';
    const pad2 = n => String(n).padStart(2, '0');
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  };

  function clearSparkHover(host) {
    if (!host) return;
    host.__sparkHover = null;
    host.querySelectorAll('.remote-ov-spark-wrap.is-hover').forEach(el => el.classList.remove('is-hover'));
    const tip = host.querySelector('[data-ov-spark-tip]');
    if (tip) {
      tip.classList.remove('is-visible');
      tip.setAttribute('aria-hidden', 'true');
    }
  }

  function updateSparkHover(host, wrap, clientX) {
    if (!host || !wrap) return;
    const key = wrap.dataset.ovSparkWrap;
    const meta = host.__sparkMeta?.[key];
    if (!meta || !meta.points || !meta.points.length) {
      clearSparkHover(host);
      return;
    }
    const rect = wrap.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : (wrap.clientWidth || SPARK_W);
    const leftEdge = rect.width > 0 ? rect.left : 0;
    const xInput = Number.isFinite(clientX) ? clientX : (leftEdge + width);
    const relX = Math.max(0, Math.min(1, (xInput - leftEdge) / Math.max(1, width)));
    const svgX = relX * SPARK_W;

    let hit = meta.points[0];
    let bestDist = Math.abs(hit.x - svgX);
    for (let i = 1; i < meta.points.length; i++) {
      const d = Math.abs(meta.points[i].x - svgX);
      if (d < bestDist) {
        bestDist = d;
        hit = meta.points[i];
      }
    }

    host.__sparkHover = { key, clientX: xInput };
    host.querySelectorAll('.remote-ov-spark-wrap.is-hover').forEach(el => {
      if (el !== wrap) el.classList.remove('is-hover');
    });
    wrap.classList.add('is-hover');

    const guide = wrap.querySelector('[data-ov-spark-guide]');
    if (guide) {
      const gx = hit.x.toFixed(1);
      guide.setAttribute('x1', gx);
      guide.setAttribute('x2', gx);
    }
    const hoverDot = wrap.querySelector('[data-ov-spark-hover-dot]');
    if (hoverDot) {
      hoverDot.style.left = ((hit.x / SPARK_W) * 100).toFixed(2) + '%';
      hoverDot.style.top = ((hit.y / SPARK_H) * 100).toFixed(2) + '%';
    }

    const tip = host.querySelector('[data-ov-spark-tip]');
    if (tip) {
      tip.dataset.metric = key;
      const nameEl = tip.querySelector('[data-ov-tip-name]');
      const valEl = tip.querySelector('[data-ov-tip-val]');
      const timeEl = tip.querySelector('[data-ov-tip-time]');
      if (nameEl) nameEl.textContent = SPARK_LABELS[key] || key;
      if (valEl) valEl.textContent = fmtSparkValue(key, hit.value);
      if (timeEl) timeEl.textContent = fmtClock(hit.ts);
      tip.classList.add('is-visible');
      tip.setAttribute('aria-hidden', 'false');

      const band = host.querySelector('.remote-ov-band');
      const bandRect = band?.getBoundingClientRect();
      if (bandRect && bandRect.width > 0 && rect.width > 0) {
        const anchorX = (rect.left - bandRect.left) + (hit.x / SPARK_W) * rect.width;
        const tipW = tip.offsetWidth || 136;
        const clampedLeft = Math.max(6, Math.min(anchorX - tipW / 2, bandRect.width - tipW - 6));
        const topPx = (rect.bottom - bandRect.top) + 5;
        tip.style.left = Math.round(clampedLeft) + 'px';
        tip.style.top = Math.round(topPx) + 'px';
      } else {
        tip.style.left = ((hit.x / SPARK_W) * 100).toFixed(1) + '%';
        tip.style.top = '100%';
      }
    }
  }

  function syncSparkDom(host, key, data, valText) {
    if (!host.__sparkMeta) host.__sparkMeta = {};
    host.__sparkMeta[key] = data;
    const poly = host.querySelector('[data-ov-spark="' + key + '"]');
    if (poly && poly.getAttribute('points') !== data.pointsAttr) poly.setAttribute('points', data.pointsAttr);
    const area = host.querySelector('[data-ov-spark-area="' + key + '"]');
    if (area && area.getAttribute('d') !== data.areaPath) area.setAttribute('d', data.areaPath);
    const dot = host.querySelector('[data-ov-spark-dot="' + key + '"]');
    if (dot) {
      if (data.last) {
        const leftPct = ((data.last.x / SPARK_W) * 100).toFixed(2) + '%';
        const topPct = ((data.last.y / SPARK_H) * 100).toFixed(2) + '%';
        if (dot.style.left !== leftPct) dot.style.left = leftPct;
        if (dot.style.top !== topPct) dot.style.top = topPct;
        dot.hidden = false;
      } else {
        dot.hidden = true;
      }
    }
    const rangeEl = host.querySelector('[data-ov-spark-range="' + key + '"]');
    if (rangeEl) {
      const range = formatSparkRange(key, data);
      if (rangeEl.textContent !== range.text) rangeEl.textContent = range.text;
      if (rangeEl.title !== range.title) rangeEl.title = range.title;
    }
    const val = host.querySelector('[data-ov-trend-val="' + key + '"]');
    if (val && valText !== undefined && val.textContent !== valText) val.textContent = valText;
  }

  function buildGpuHtml(gpus) {
    if (!Array.isArray(gpus) || !gpus.length) return '';
    return '<div class="remote-ov-gpu">'
      + gpus.map(g => {
        const memPct = pct(g.memUsed, g.memTotal);
        return '<div class="remote-ov-gpu-row" data-level="' + level(Math.max(g.util || 0, memPct)) + '">'
          + '<span class="remote-ov-gpu-name" title="' + esc(g.name) + '">GPU #' + g.index + ' ' + esc(g.name) + '</span>'
          + '<span class="remote-ov-gpu-stat">算力 <strong>' + Math.round(g.util || 0) + '%</strong></span>'
          + '<span class="remote-ov-gpu-stat">显存 <strong>' + fmtBytes(g.memUsed) + ' / ' + fmtBytes(g.memTotal) + '</strong></span>'
          + (Number.isFinite(g.temp) ? '<span class="remote-ov-gpu-stat">' + g.temp + '°C</span>' : '')
          + '<button class="remote-ops-act" data-ops-run="gpu.status" data-ops-kind="info" data-ops-key="gpu-' + g.index + '" data-ops-name="NVIDIA GPU" data-ops-args="{}">详情</button>'
          + '</div>';
      }).join('')
      + '</div>';
  }

  const fmtBytes = value => {
    if (!Number.isFinite(value) || value <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let n = value, i = 0;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return (n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)) + ' ' + units[i];
  };
  const fmtRate = bytesPerSec => {
    if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
    return fmtBytes(bytesPerSec) + '/s';
  };
  // 时长格式化（2026-10-28）：不再输出「30 天 0 小时」这种冗余尾项
  const fmtDuration = seconds => {
    if (!Number.isFinite(seconds) || seconds <= 0) return '—';
    const d = Math.floor(seconds / 86400), h = Math.floor(seconds % 86400 / 3600), m = Math.floor(seconds % 3600 / 60);
    if (d) return h ? d + ' 天 ' + h + ' 小时' : d + ' 天';
    if (h) return m ? h + ' 小时 ' + m + ' 分' : h + ' 小时';
    // 不足 1 分钟不要显示「0 分」—— 进程刚启动时全变成「0 分」等于没信息
    if (!m) return Math.max(1, Math.round(seconds)) + ' 秒';
    return m + ' 分';
  };
  /**
   * ps 的 etime → 秒。
   *
   * etime 的格式是 `[[DD-]hh:]mm:ss`，例如：
   *   `4-11:00:23`  → 4 天 11 小时
   *   `14-16:23:46` → 14 天 16 小时
   *   `3:12:40`     → 3 小时 12 分（没有天数段时是 hh:mm:ss）
   *   `05:12`       → 5 分 12 秒（只有两段时是 mm:ss）
   * 直接把这个机器格式摆进表格，会跟 Docker/服务的「116 天 2 小时」完全不搭
   * （2026-10-29 用户截图指出的不一致），所以先转秒再用 fmtDuration 统一格式化。
   */
  const parseEtime = text => {
    const s = String(text || '').trim();
    if (!s) return null;
    const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(s);
    if (m) {
      const days = Number(m[1] || 0), hh = Number(m[2] || 0), mm = Number(m[3] || 0), ss = Number(m[4] || 0);
      return days * 86400 + hh * 3600 + mm * 60 + ss;
    }
    // 极短进程 ps 只给 `ss` 或 `mm:ss` 之外的纯秒数
    if (/^\d+$/.test(s)) return Number(s);
    return null;
  };
  /** 进程运行时长：机器格式 → 中文；解析不了就原样返回（不丢信息）。 */
  const fmtEtime = text => {
    const secs = parseEtime(text);
    return secs == null ? (text || '—') : fmtDuration(secs);
  };
  const pct = (used, total) => !total ? 0 : Math.min(100, Math.max(0, Math.round(used / total * 100)));
  const level = p => p >= 90 ? 'critical' : p >= 75 ? 'warn' : 'ok';

  /** 原地更新顶部资源监控带（不重建 DOM，点击下方分类/排序时不闪不跳）。 */
  function patchMonitor(host, meters, netInfo, gpus) {
    if (meters) {
      host.querySelectorAll('.remote-ov-mini').forEach((el, i) => {
        const m = meters[i];
        if (!m) return;
        if (el.dataset.level !== m.level) el.dataset.level = m.level;
        const bar = el.querySelector('.remote-ov-mini-bar > i');
        if (bar && bar.style.width !== m.percent + '%') bar.style.width = m.percent + '%';
        const figure = el.querySelector('.remote-ov-mini-head strong');
        if (figure && figure.textContent !== m.figure) figure.textContent = m.figure;
        const diskPct = el.querySelector('[data-ov-disk-pct]');
        if (diskPct && m.pctText && diskPct.textContent !== m.pctText) diskPct.textContent = m.pctText;
        const diskSub = el.querySelector('[data-ov-disk-sub]');
        if (diskSub && m.sub !== undefined && diskSub.textContent !== m.sub) diskSub.textContent = m.sub;
        const foot = el.querySelector('.remote-ov-mini-foot');
        if (foot && m.detail) {
          if (foot.textContent !== m.detail) foot.textContent = m.detail;
          if (foot.title !== m.detail) foot.title = m.detail;
        }
      });
    }
    const series = collectSparkSeries();
    syncSparkDom(host, 'cpu', series.cpu, (overviewHistory.at(-1)?.cpu ?? 0) + '%');
    syncSparkDom(host, 'mem', series.mem, (overviewHistory.at(-1)?.mem ?? 0) + '%');
    if (netInfo) {
      syncSparkDom(host, 'net', series.net, fmtRate(overviewRxLast + overviewTxLast));
      const setNet = (sel, text) => {
        const el = host.querySelector(sel);
        if (el && el.textContent !== text) el.textContent = text;
      };
      setNet('[data-ov-net="rx"]', netInfo.rx);
      setNet('[data-ov-net="tx"]', netInfo.tx);
      setNet('[data-ov-net="uptime"]', netInfo.uptime);
      setNet('[data-ov-net="time"]', netInfo.time);
    } else {
      syncSparkDom(host, 'net', series.net);
    }
    if (host.__sparkHover?.key) {
      const activeWrap = host.querySelector('[data-ov-spark-wrap="' + host.__sparkHover.key + '"]');
      if (activeWrap) updateSparkHover(host, activeWrap, host.__sparkHover.clientX);
      else clearSparkHover(host);
    }
    if (gpus !== undefined) {
      const monBand = host.querySelector('.remote-ov-band');
      if (monBand) {
        const oldGpu = monBand.querySelector('.remote-ov-gpu');
        const nextGpuHtml = buildGpuHtml(gpus);
        if (!nextGpuHtml) {
          if (oldGpu) oldGpu.remove();
        } else if (oldGpu) {
          oldGpu.outerHTML = nextGpuHtml;
        } else {
          monBand.insertAdjacentHTML('beforeend', nextGpuHtml);
        }
      }
    }
  }

  /**
   * 只更新已存在的行文本（骨架未变时使用）。
   * 关键：不碰 nodes，所以滚动位置、菜单展开状态、输入焦点都保留。
   */
  function patchOpsRows(host, rows, meters, netInfo) {
    const list = host.querySelector('#remote-ops-list');
    if (!list) return;
    const nodes = [...list.querySelectorAll('.remote-ops-row')];
    // 行数对不上说明骨架其实变了（理论上不会走到这），交给上层重建
    if (nodes.length !== rows.length) return;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i], r = rows[i];
      const set = (sel, text) => {
        const el = node.querySelector(sel);
        if (el && el.textContent !== text) el.textContent = text;
      };
      set('.remote-ops-name', r.name);
      const badge = node.querySelector('.remote-ops-badge');
      if (badge && r.badge && badge.textContent !== r.badge.text) {
        badge.textContent = r.badge.text;
        badge.dataset.level = r.badge.level || 'off';
      }
      if (r.cells) {
        for (const td of node.querySelectorAll('.remote-ops-td[data-col]')) {
          const cid = td.dataset.col;
          const raw = r.cells[cid];
          const text = raw === undefined || raw === '' ? '—' : String(raw);
          if (td.textContent !== text) td.textContent = text;
          const tip = (r.titles && r.titles[cid]) || text;
          if (td.title !== tip) td.title = tip;
          const isStatusCell = cid === 'status' || (opsCat === 'disk' && cid === 'percent');
          if (isStatusCell && r.badge) {
            const lv = r.badge.level || 'off';
            if (td.dataset.level !== lv) td.dataset.level = lv;
          }
        }
      }
      set('.remote-ops-meta', r.meta || '');
      set('.remote-ops-sub', r.sub || '');
      set('.remote-ops-key', r.keyText || '');
      const dot = node.querySelector('.remote-ops-dot');
      if (dot) dot.className = 'remote-ops-dot ' + r.state;
      node.classList.toggle('is-bad', !!r.bad);
    }
    patchMonitor(host, meters, netInfo);

    // 计数也要更新（排除维护/快捷辅助行，保证与胶囊计数一致）
    const count = host.querySelector('.remote-ops-count');
    if (count) {
      const realRaw = overviewLast ? opsRows(overviewLast).filter(x => !x.isMaint && !x.isQuick).length : null;
      const realShown = rows.filter(x => !x.isMaint && !x.isQuick).length;
      const total = realRaw ?? realShown;
      count.textContent = realShown === total ? '共 ' + total : '筛出 ' + realShown + ' / 共 ' + total;
    }

    // 分组头计数也要更新（2026-10-29）：折叠的组里数据变化时行不重建，
    // 但「运行中 30」这类数字必须跟着变，否则收起的组会一直显示旧数量。
    if (lastGroups) {
      for (const node of host.querySelectorAll('[data-ops-group]')) {
        const b = lastGroups.find(g => g.key === node.dataset.opsGroup);
        if (!b) continue;
        const em = node.querySelector('em');
        if (em && em.textContent !== String(b.rows.length)) em.textContent = b.rows.length;
        node.dataset.opsGroupCount = b.rows.length;
      }
    }

    // 告警带随之更新（2026-10-29）：新出现/消失的异常要立刻反映，
    // 否则「容器刚挂」这条要等到结构变化才显示出来。
    const alertSlot = host.querySelector('#remote-ov-alert');
    if (alertSlot) {
      const inner = buildAlertInner(collectAlerts(overviewLast || {}));
      if (alertSlot.dataset.sig !== inner) {
        alertSlot.dataset.sig = inner;
        alertSlot.innerHTML = inner;
      }
    }
  }

  /**
   * 顶部告警带的数据（方案 241 §3.5）：只在有异常时返回条目。
   *
   * 判据与 opsRows 里「异常」的定义保持一致（不健康 / 非 0 退出 / 重启中 / 服务失败），
   * 两处不能各写一套 —— 否则会出现「告警带说有 1 个容器异常，点进去只看异常却是空的」。
   */
  function collectAlerts(ov) {
    const out = [];
    const dockerBad = (c) => {
      if (c.health === 'unhealthy') return true;
      if (/Restarting|Dead/i.test(String(c.status || ''))) return true;
      const m = /Exited \((\d+)\)/.exec(String(c.status || ''));
      return !!m && m[1] !== '0';
    };
    const badDocker = (ov.docker || []).filter(dockerBad).length;
    if (badDocker) out.push({ cat: 'docker', text: badDocker + ' 个容器异常' });
    const badSvc = (ov.services || []).filter(s => s.sub === 'failed' || s.active === 'failed').length;
    if (badSvc) out.push({ cat: 'svc', text: badSvc + ' 个服务失败' });
    for (const d of ov.disks || []) {
      if (!d.total) continue;
      const percent = Math.round((d.used / d.total) * 100);
      if (percent < 90) continue;
      out.push({ cat: 'disk', text: (d.mount || '磁盘') + ' ' + percent + '%（剩余 ' + fmtBytes(Math.max(0, d.total - d.used)) + '）' });
    }
    return out;
  }

  /** 告警带 HTML；无异常时返回空串（整条不占位）。 */
  function buildAlertInner(items) {
    if (!items.length) return '';
    return '<span class="remote-ov-alert-ico"><span class="sr-only">⚠</span><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2 1.8 13.4h12.4z"/><path d="M8 6.4v3.4"/><circle class="fill" cx="8" cy="11.6" r=".7"/></svg></span>'
      + items.map((a, i) => (i ? '<span class="remote-ov-alert-sep">·</span>' : '')
        + '<button class="remote-ov-alert-item" data-alert-cat="' + esc(a.cat) + '">'
        + esc(a.text) + '</button>').join('');
  }

  function sameRowKeys(listEl, rows) {
    const nodes = listEl.querySelectorAll('.remote-ops-row');
    if (nodes.length !== rows.length) return false;
    for (let i = 0; i < nodes.length; i++) {
      const key = nodes[i].dataset.rowKey || nodes[i].querySelector('[data-ops-key]')?.dataset.opsKey || '';
      if (key !== String(rows[i].key)) return false;
    }
    return true;
  }

  /**
   * 渲染概览。
   * @param {object} ov   采集结果
   * @param {string} [cat] 指定运维台分类（自检/预览用；不传则沿用当前选择）
   */
  function renderOverview(ov, cat) {
    if (cat) opsCat = cat;
    const host = q('remote-overview'); if (!host) return;
    if (!ov) {
      host.innerHTML = '<div class="remote-empty">连接服务器后查看概览。</div>';
      overviewLast = null; overviewCpuPrev = null; overviewNetPrev = null; overviewLastAt = 0;
      overviewCpuLast = 0; overviewRxLast = 0; overviewTxLast = 0;
      overviewHistory = []; overviewHistorySid = null;
      host.__sparkMeta = null;
      clearSparkHover(host);
      return;
    }
    const isSameSample = ov === overviewLast;
    overviewLast = ov;
    const { os = {}, kernel = {}, cpu = {}, memory = {}, uptime, disks = [], listen = [], services = [], docker = [], du = [], net, gpu = [] } = ov;

    // CPU：用两次 /proc/stat 采样做差才算得准；点击交互重渲染同一份快照时沿用上次结果，避免进度条归零抖动。
    const now = Date.now();
    let cpuPercent = isSameSample ? overviewCpuLast : 0;
    if (!isSameSample && cpu.usage) {
      const prev = overviewCpuPrev;
      if (prev && cpu.usage === prev) {
        cpuPercent = overviewCpuLast;
      } else {
        overviewCpuPrev = cpu.usage;
        if (!prev) cpuPercent = Math.round((1 - cpu.usage.idle / Math.max(1, cpu.usage.total)) * 100);
        else {
          const dTotal = cpu.usage.total - prev.total, dIdle = cpu.usage.idle - prev.idle;
          cpuPercent = dTotal > 0 ? Math.round((1 - dIdle / dTotal) * 100) : overviewCpuLast;
        }
        cpuPercent = Math.max(0, Math.min(100, cpuPercent));
      }
      overviewCpuLast = cpuPercent;
    }
    // 网速：同样两次采样做差（点击交互重渲染同一份快照时保持上次速率，不闪回 0 B/s）。
    let rxRate = isSameSample ? overviewRxLast : 0;
    let txRate = isSameSample ? overviewTxLast : 0;
    if (!isSameSample) {
      if (net && overviewNetPrev && overviewLastAt && net !== overviewNetPrev) {
        const dt = Math.max(0.5, (now - overviewLastAt) / 1000);
        rxRate = Math.max(0, (net.rx - overviewNetPrev.rx) / dt);
        txRate = Math.max(0, (net.tx - overviewNetPrev.tx) / dt);
      }
      if (net) { overviewNetPrev = net; overviewLastAt = now; }
      overviewRxLast = rxRate;
      overviewTxLast = txRate;
    }

    const memPercent = pct(memory.used, memory.total);
    const diskTotal = disks.reduce((s, d) => s + d.total, 0);
    const diskUsed = disks.reduce((s, d) => s + d.used, 0);
    const diskPercent = pct(diskUsed, diskTotal);
    if (!isSameSample) {
      pushOverviewSample({ ts: now, cpu: cpuPercent, mem: memPercent, net: rxRate + txRate });
    }
    const memDetail = '可用 ' + fmtBytes(memory.available)
      + (memory.swapTotal ? ' · Swap ' + fmtBytes(memory.swapUsed || 0) + ' / ' + fmtBytes(memory.swapTotal) : '');

    // ── 顶部：1 行 4 格紧凑指标带（通铺 1px 分层，折线轻融对应格内）──
    const cpuDetail = (cpu.cores || '?') + ' 核 · 负载 ' + (cpu.load?.length ? cpu.load.map(n => n.toFixed(2)).join(' ') : '—');
    const diskAvail = disks.length ? Math.max(0, diskTotal - diskUsed) : 0;
    const diskSub = disks.length ? '可用 ' + fmtBytes(diskAvail) : '无分区数据';
    const diskDetail = disks.length + ' 个分区' + (disks[0]?.mount ? ' · 根 ' + disks[0].mount : '');
    const sparkSeries = collectSparkSeries();
    const sparkRangeHtml = key => {
      const range = formatSparkRange(key, sparkSeries[key]);
      return '<span class="remote-ov-spark-range" data-ov-spark-range="' + key + '" title="' + esc(range.title) + '">' + esc(range.text) + '</span>';
    };
    const sparkSvg = (key, cls, data) => {
      const gradId = 'remote-ov-grad-' + key;
      const last = data.last;
      const dotStyle = last
        ? ' style="left:' + ((last.x / SPARK_W) * 100).toFixed(2) + '%;top:' + ((last.y / SPARK_H) * 100).toFixed(2) + '%"'
        : ' hidden';
      return '<div class="remote-ov-spark-wrap ' + cls + '" data-ov-spark-wrap="' + key + '">'
        + '<svg class="remote-ov-spark ' + cls + '" viewBox="0 0 ' + SPARK_W + ' ' + SPARK_H + '" preserveAspectRatio="none" aria-hidden="true">'
        + '<defs><linearGradient id="' + gradId + '" x1="0" y1="0" x2="0" y2="1">'
        + '<stop offset="0%" stop-color="currentColor" stop-opacity="0.38"/>'
        + '<stop offset="100%" stop-color="currentColor" stop-opacity="0.03"/>'
        + '</linearGradient></defs>'
        + '<g class="remote-ov-spark-guides">'
        + '<line class="remote-ov-spark-mid" x1="' + SPARK_X_MIN + '" y1="12" x2="' + SPARK_X_MAX + '" y2="12"/>'
        + '<line class="remote-ov-spark-base" x1="' + SPARK_X_MIN + '" y1="' + SPARK_Y_BOT + '" x2="' + SPARK_X_MAX + '" y2="' + SPARK_Y_BOT + '"/>'
        + '</g>'
        + '<path class="remote-ov-spark-area" data-ov-spark-area="' + key + '" d="' + data.areaPath + '" fill="url(#' + gradId + ')"/>'
        + '<polyline data-ov-spark="' + key + '" points="' + data.pointsAttr + '"/>'
        + '<line class="remote-ov-spark-guide" data-ov-spark-guide="' + key + '" x1="0" y1="1.5" x2="0" y2="22.5"/>'
        + '</svg>'
        + '<span class="remote-ov-spark-dot" data-ov-spark-dot="' + key + '"' + dotStyle + '></span>'
        + '<span class="remote-ov-spark-hover-dot" data-ov-spark-hover-dot="' + key + '"></span>'
        + '</div>';
    };

    lastMeters = [
      { percent: cpuPercent, level: level(cpuPercent), figure: cpuPercent + '%', detail: cpuDetail },
      { percent: memPercent, level: level(memPercent), figure: fmtBytes(memory.used) + ' / ' + fmtBytes(memory.total), detail: memDetail },
      { percent: diskPercent, level: level(diskPercent), figure: fmtBytes(diskUsed) + ' / ' + fmtBytes(diskTotal), pctText: diskPercent + '%', sub: diskSub, detail: diskDetail },
    ];
    const netInfo = {
      rx: fmtRate(rxRate),
      tx: fmtRate(txRate),
      uptime: fmtDuration(uptime),
      time: kernel.serverTime ? new Date(kernel.serverTime * 1000).toLocaleString() : '—',
    };
    const monitor = '<section class="remote-ov-band" aria-label="服务器资源指标">'
      + '<div class="remote-ov-minis">'
      + '<div class="remote-ov-mini" data-level="' + level(cpuPercent) + '">'
      + '<div class="remote-ov-mini-head"><span class="remote-ov-mini-title"><span>CPU</span>' + sparkRangeHtml('cpu') + '</span><span class="remote-ov-mini-figs"><strong data-ov-trend-val="cpu">' + cpuPercent + '%</strong></span></div>'
      + '<div class="remote-ov-mini-viz"><div class="remote-ov-mini-bar"><i style="width:' + cpuPercent + '%"></i></div>'
      + sparkSvg('cpu', 'is-cpu', sparkSeries.cpu) + '</div>'
      + '<div class="remote-ov-mini-foot" title="' + esc(cpuDetail) + '">' + esc(cpuDetail) + '</div></div>'
      + '<div class="remote-ov-mini" data-level="' + level(memPercent) + '">'
      + '<div class="remote-ov-mini-head"><span class="remote-ov-mini-title"><span>内存</span>' + sparkRangeHtml('mem') + '</span><span class="remote-ov-mini-figs"><strong>' + fmtBytes(memory.used) + ' / ' + fmtBytes(memory.total) + '</strong><em class="remote-ov-pct" data-ov-trend-val="mem">' + memPercent + '%</em></span></div>'
      + '<div class="remote-ov-mini-viz"><div class="remote-ov-mini-bar"><i style="width:' + memPercent + '%"></i></div>'
      + sparkSvg('mem', 'is-mem', sparkSeries.mem) + '</div>'
      + '<div class="remote-ov-mini-foot" title="' + esc(memDetail) + '">' + esc(memDetail) + '</div></div>'
      + '<div class="remote-ov-mini" data-level="' + level(diskPercent) + '">'
      + '<div class="remote-ov-mini-head"><span>磁盘</span><span class="remote-ov-mini-figs"><strong>' + fmtBytes(diskUsed) + ' / ' + fmtBytes(diskTotal) + '</strong><em class="remote-ov-pct" data-ov-disk-pct>' + diskPercent + '%</em></span></div>'
      + '<div class="remote-ov-mini-viz"><div class="remote-ov-mini-bar"><i style="width:' + diskPercent + '%"></i></div>'
      + '<div class="remote-ov-mini-sub" data-ov-disk-sub>' + esc(diskSub) + '</div></div>'
      + '<div class="remote-ov-mini-foot" title="' + esc(diskDetail) + '">' + esc(diskDetail) + '</div></div>'
      + '<div class="remote-ov-mini" data-level="ok">'
      + '<div class="remote-ov-mini-head"><span class="remote-ov-mini-title"><span>网卡</span>' + sparkRangeHtml('net') + '</span><span class="remote-ov-mini-figs"><strong data-ov-trend-val="net">' + fmtRate(rxRate + txRate) + '</strong></span></div>'
      + '<div class="remote-ov-mini-viz is-spark-only">' + sparkSvg('net', 'is-net', sparkSeries.net) + '</div>'
      + '<div class="remote-ov-mini-foot"><span>入站 <strong data-ov-net="rx">' + netInfo.rx + '</strong></span> · <span>出站 <strong data-ov-net="tx">' + netInfo.tx + '</strong></span></div></div>'
      + '</div>'
      + '<div class="remote-ov-band-foot">'
      + '<span>运行 <strong data-ov-net="uptime">' + esc(netInfo.uptime) + '</strong></span>'
      + '<span class="remote-ov-band-sep">·</span>'
      + '<span>采样 <span data-ov-net="time">' + esc(netInfo.time) + '</span></span>'
      + '</div>'
      + buildGpuHtml(gpu)
      + '<div class="remote-ov-spark-tip" data-ov-spark-tip aria-hidden="true">'
      + '<span class="remote-ov-spark-tip-dot"></span>'
      + '<span class="remote-ov-spark-tip-name" data-ov-tip-name></span>'
      + '<strong class="remote-ov-spark-tip-val" data-ov-tip-val></strong>'
      + '<span class="remote-ov-spark-tip-sep">·</span>'
      + '<span class="remote-ov-spark-tip-time" data-ov-tip-time></span>'
      + '</div>'
      + '</section>';

    const opsHtml = buildOpsPanel(ov);

    const alertInner = buildAlertInner(collectAlerts(ov));
    const alertSlot = '<div class="remote-ov-alert" id="remote-ov-alert"'
      + (alertInner ? ' data-sig="' + esc(alertInner) + '"' : '') + '>'
      + alertInner + '</div>';

    // 原地增量更新：外层已挂载时不再整页 innerHTML 重建（避免资源监控闪动、搜索框失焦与滚动条跳顶）。
    const opsEl = host.querySelector('.remote-ops');
    const opsScroll = opsEl?.querySelector('.remote-ops-scroll');
    const currentList = opsEl?.querySelector('#remote-ops-list');
    if (opsEl && opsScroll && currentList && lastOpsMeta) {
      patchMonitor(host, lastMeters, netInfo, gpu);
      const existingAlert = host.querySelector('#remote-ov-alert');
      if (existingAlert && (existingAlert.dataset.sig || '') !== alertInner) {
        existingAlert.dataset.sig = alertInner;
        existingAlert.innerHTML = alertInner;
      }
      // 1) 分段标签原地切高亮与计数
      for (const btn of opsEl.querySelectorAll('.remote-ops-seg[data-ops-cat]')) {
        const cid = btn.dataset.opsCat;
        btn.classList.toggle('active', cid === lastOpsMeta.cat);
        const em = btn.querySelector('em');
        const cnt = String(lastOpsMeta.counts[cid] ?? 0);
        if (em && em.textContent !== cnt) em.textContent = cnt;
      }
      // 2) 工具栏原地同步（不销毁搜索框，保留输入焦点与输入法组合态）
      const searchBox = opsEl.querySelector('.remote-ops-search');
      if (searchBox) {
        searchBox.dataset.opsSearch = lastOpsMeta.cat;
        if (document.activeElement !== searchBox && searchBox.value !== lastOpsMeta.st.q) {
          searchBox.value = lastOpsMeta.st.q;
        }
      }
      const badBox = opsEl.querySelector('[data-ops-onlybad]');
      if (badBox) {
        badBox.dataset.opsOnlybad = lastOpsMeta.cat;
        if (badBox.checked !== !!lastOpsMeta.st.onlyBad) badBox.checked = !!lastOpsMeta.st.onlyBad;
      }
      const sortSel = opsEl.querySelector('.remote-ops-sort');
      if (sortSel) {
        const optSig = lastOpsMeta.opts.map(([v, l]) => v + ':' + l).join('|');
        sortSel.dataset.opsSort = lastOpsMeta.cat;
        if (sortSel.dataset.optSig !== optSig) {
          sortSel.dataset.optSig = optSig;
          sortSel.innerHTML = lastOpsMeta.opts.map(([v, label]) =>
            '<option value="' + esc(v) + '">' + esc(label) + '</option>').join('');
        }
        if (sortSel.value !== lastOpsMeta.sortKey) sortSel.value = lastOpsMeta.sortKey;
      }
      const countEl = opsEl.querySelector('.remote-ops-count');
      if (countEl && countEl.textContent !== lastOpsMeta.countText) {
        countEl.textContent = lastOpsMeta.countText;
      }
      // 3) 表格主体：分类/排序/分组/行键全部未变时原地补丁；变化时只替换表格滚区并保留滚动位置
      if (opsEl.dataset.opsSig === lastOpsMeta.structSig && sameRowKeys(currentList, lastOpsRows)) {
        patchOpsRows(host, lastOpsRows, null, null);
        return;
      }
      const outerTop = host.scrollTop;
      const sameCat = opsEl.dataset.currentCat === lastOpsMeta.cat;
      const innerTop = opsScroll.scrollTop;
      const innerLeft = opsScroll.scrollLeft;
      opsScroll.innerHTML = '<div class="remote-ops-table">'
        + lastOpsMeta.head
        + '<div class="remote-ops-list" id="remote-ops-list">' + lastOpsMeta.body + '</div>'
        + '</div>';
      opsEl.dataset.currentCat = lastOpsMeta.cat;
      opsEl.dataset.opsSig = lastOpsMeta.structSig;
      opsScroll.scrollTop = sameCat ? innerTop : 0;
      opsScroll.scrollLeft = sameCat ? innerLeft : 0;
      host.scrollTop = outerTop;
      return;
    }

    const nextHtml = '<div class="remote-ov-grid single">' + monitor + alertSlot + opsHtml + '</div>';
    host.innerHTML = nextHtml;
    host.__sparkMeta = { cpu: sparkSeries.cpu, mem: sparkSeries.mem, net: sparkSeries.net };
    clearSparkHover(host);
    bindOverviewClicks(host);
  }

  // ── 运维台（2026-10-28）────────────────────────────────────────────────
  // 分类 → 列表 → 行内操作。数据来自概览采集（只读），动作走 remote.op 通道。
  // 动作表按「对象状态」动态给按钮：已停止的容器给「启动」，运行中的给「停止」——
  // 之前固定四个按钮，导致已停止的容器永远没有启动入口。
  let opsCat = 'docker';
  // 每个分类各自记住「搜索词 / 排序 / 只看异常」，切回来不重置（2026-10-28）
  const listState = {};
  // 分组折叠状态（2026-10-29 P1-2）：键是「分类:组名」，只记在内存里。
  // 为什么不用 localStorage：折叠是「本次查看时的临时视点」，不是偏好；
  // 下次打开服务器还沿用上次收起的组，反而会把异常藏起来。
  const collapsedGroups = {};
  // 哪些分类按状态分组（方案 241 §4.3：服务、进程按状态分组）
  const GROUPED_CATS = new Set(['svc', 'proc']);
  // 组的显示顺序：异常组永远在前 —— 用分组就是为了「问题一眼可见」，
  // 把「失败」压到最下面等于白分。
  const GROUP_ORDER = {
    svc: ['失败', '运行中', '已停止'],
    proc: ['高占用', '运行中', '内核线程'],
  };
  /** 各分类的默认排序：按用户最关心的字段，而不是字母序 */
  const defaultSort = cat => ({
    docker: 'status',   // 异常优先
    svc: 'status',
    proc: 'cpu',        // 看进程就是为了找谁在吃 CPU
    port: 'name',       // 端口号升序
    disk: 'name',
    cron: 'keep',
    logs: 'keep',
    du: 'disk',
    sys: 'name',
  }[cat] || 'name');
  /**
   * 表格列定义（2026-10-28 用户要求改成表格）。
   *
   * 为什么用表格而不是「一行两层的卡片式」：卡片式只能塞两行文字，字段一多就变成
   * 「镜像 · 状态 · 时长」糊在一行里，读不出哪一列是什么。表格有表头，每个字段
   * 各归各位，宽度可控，还能按列排序。
   *
   * 列定义：{ id, label, width, align, sortable, cell(row) }
   *
   * ── 列名规范（2026-10-29 用户要求「把字段同步下名字」）──
   * 同一个含义在各分类里必须用同一个名字。之前服务写「已运行」、Docker 与进程写
   * 「运行时长」，用户得自己猜这是不是同一回事。现在统一：
   *   运行时长   —— 对象已经运行了多久（Docker / 服务 / 进程）
   *   内存       —— 占用内存的绝对大小（三个分类都是）
   *   占比       —— 百分比形式（只在需要与绝对大小并列时出现）
   * 交叉验证：改列名时全局搜一遍 label，别只看当前分类。
   */
  const tableColumns = cat => ({
    docker: [
      { id: 'name', label: '名称', width: '10.5em', min: '7.5em', grow: 1.2, sortable: true },
      { id: 'status', label: '状态', width: '4.8em', align: 'left' },
      { id: 'cpu', label: 'CPU', width: '4.4em', align: 'right', sortable: true },
      { id: 'mem', label: '内存', width: '5.6em', align: 'right', sortable: true },
      { id: 'ports', label: '端口', width: '7.2em', prio: 3 },
      { id: 'uptime', label: '运行时长', width: '5.2em', align: 'right', prio: 3 },
      { id: 'restarts', label: '重启', width: '3.4em', align: 'right', prio: 1 },
      { id: 'image', label: '镜像', width: '9.5em', min: '6.5em', grow: 1, fade: true, prio: 2 },
    ],
    svc: [
      { id: 'name', label: '服务', width: '11.5em', min: '8.5em', grow: 1.2, sortable: true },
      { id: 'status', label: '状态', width: '4.8em' },
      { id: 'mem', label: '内存', width: '5.2em', align: 'right', sortable: true },
      { id: 'uptime', label: '运行时长', width: '6.8em', align: 'right', prio: 3 },
      { id: 'enabled', label: '自启', width: '3.4em', align: 'center', prio: 1 },
      { id: 'desc', label: '描述', width: '10.5em', min: '6.5em', grow: 1, fade: true, prio: 2 },
    ],
    proc: [
      { id: 'name', label: '进程', width: '9.5em', min: '7em', grow: 1, sortable: true },
      { id: 'pid', label: 'PID', width: '5.0em', align: 'right' },
      { id: 'cpu', label: 'CPU', width: '4.4em', align: 'right', sortable: true },
      { id: 'rss', label: '内存', width: '5.4em', align: 'right', sortable: true },
      { id: 'mem', label: '占比', width: '4.2em', align: 'right', sortable: true, prio: 3 },
      { id: 'etime', label: '运行时长', width: '6.8em', align: 'right', prio: 1 },
      { id: 'args', label: '命令行', width: '11em', min: '7em', grow: 1.3, fade: true, mono: true, prio: 2 },
    ],
    port: [
      { id: 'port', label: '端口', width: '4.8em', align: 'right', sortable: true },
      { id: 'proto', label: '协议', width: '3.8em', align: 'center' },
      { id: 'address', label: '监听地址', width: '8.5em', min: '6.5em', grow: 1 },
      { id: 'process', label: '进程', width: '7em', min: '5.5em', grow: 1 },
      { id: 'pid', label: 'PID', width: '4.8em', align: 'right', prio: 2 },
      { id: 'owner', label: '所属容器', width: '8.5em', min: '6em', grow: 1, fade: true, prio: 1 },
    ],
    disk: [
      { id: 'name', label: '挂载点 / 项目', width: '10.5em', min: '7.5em', grow: 1.1, sortable: true },
      { id: 'percent', label: '占比', width: '4.5em', align: 'right', sortable: true },
      { id: 'used', label: '已用', width: '5.2em', align: 'right' },
      { id: 'avail', label: '可用', width: '5.2em', align: 'right', prio: 3 },
      { id: 'total', label: '总量', width: '5.2em', align: 'right', prio: 3 },
      { id: 'fs', label: '设备 / 说明', width: '10.5em', min: '7em', grow: 1, fade: true, prio: 2 },
    ],
    cron: [
      { id: 'name', label: '任务 / 定时器', width: '12em', min: '8em', grow: 1.2, sortable: true },
      { id: 'type', label: '类型', width: '4.4em', align: 'center' },
      { id: 'schedule', label: '计划 / 下次触发', width: '11em', min: '7.5em', grow: 1 },
      { id: 'target', label: '触发目标 / 命令', width: '11em', min: '7em', grow: 1, mono: true, fade: true, prio: 1 },
    ],
    logs: [
      { id: 'name', label: '日志 / 诊断项', width: '13em', min: '9em', grow: 1.1, sortable: true },
      { id: 'source', label: '来源 / 范围', width: '12em', min: '8em', grow: 1, prio: 3 },
      { id: 'cmd', label: '采集方式', width: '13em', min: '8em', grow: 1, mono: true, fade: true, prio: 2 },
    ],
    sys: [
      { id: 'name', label: '值', width: '16em', min: '10em', grow: 1.5 },
      { id: 'field', label: '项目', width: '10em', min: '7em', grow: 0.7 },
    ],
  }[cat] || []);

  /** 列的统一 flex 值：grow 列按最小可读宽度平滑缩放省略，固定数值列不抖动。
   *  表头与单元格必须都走同一 helper，保证 0px 列对齐。 */
  const colFlex = c => (c.grow ? (typeof c.grow === 'number' ? c.grow : 1) + ' 1 ' + c.width : '0 0 ' + c.width);
  const colStyle = c => (c.align ? 'text-align:' + c.align + ';' : '')
    + 'flex:' + colFlex(c) + ';'
    + (c.min ? 'min-width:' + c.min + ';' : '');

  /**
   * 排序可选项（给下拉用）。
   * 标签与表头列名保持一致：表头写「内存」这里就别写「内存占用」，
   * 否则用户要在两个词之间做一次翻译（2026-10-29 统一）。
   */
  const sortOptions = cat => ({
    docker: [['status', '异常优先'], ['name', '名称'], ['mem', '内存']],
    svc: [['status', '异常优先'], ['name', '名称'], ['mem', '内存']],
    proc: [['cpu', 'CPU'], ['rss', '内存'], ['mem', '占比'], ['name', '名称']],
    port: [['name', '端口号']],
    disk: [['name', '挂载点'], ['percent', '占比']],
    cron: [['keep', '默认顺序'], ['name', '名称']],
    logs: [['keep', '默认顺序'], ['name', '名称']],
    sys: [['name', '名称']],
  }[cat] || [['name', '名称']]);

  const dockerActions = (running, paused = false) => [
    { label: '日志', action: 'docker.logs', kind: 'logs', primary: true },
    paused
      ? { label: '恢复', action: 'docker.unpause', primary: true }
      : running
        ? { label: '重启', action: 'docker.restart', primary: true }
        : { label: '启动', action: 'docker.start', primary: true },
    (running || paused)
      ? { label: '停止', action: 'docker.stop', danger: true }
      : { label: '删除', action: 'docker.remove', danger: true },
    running ? { label: '暂停', action: 'docker.pause', danger: true } : null,
    { label: '详情', action: 'docker.inspect', kind: 'info' },
  ].filter(Boolean);

  // 服务动作分「主操作」与「更多」两档（2026-10-28）：
  // 之前每行 5 个按钮横着排，32 个服务就是 160 个按钮，整片区域被按钮占满，
  // 反而看不清服务本身。现在行内只留最高频的 日志 + 重启/启动，
  // 停止/重载/状态收进「更多」下拉，视觉噪音降一个量级。
  const svcActions = (running) => [
    { label: '日志', action: 'systemd.logs', kind: 'logs', primary: true },
    running
      ? { label: '重启', action: 'systemd.restart', primary: true }
      : { label: '启动', action: 'systemd.start', primary: true },
    running ? { label: '停止', action: 'systemd.stop', danger: true } : null,
    running ? { label: '重载', action: 'systemd.reload', danger: true } : null,
    { label: '状态', action: 'systemd.status', kind: 'info' },
  ].filter(Boolean);

  // 磁盘分类不是「对象列表」，是「可清理项清单」：每项自带预计释放空间的探测动作。

  /** 每类的行数据：从概览结果里取，保持与列表一致。 */
  /**
   * 每个分类的行数据（2026-10-28 重做）。
   *
   * 每行三层，让「不看详情就能判断」：
   *   name    名称
   *   badge   状态徽标（健康/不健康/异常退出/已停止…）
   *   key     第一层右侧的关键指标（端口映射 / CPU 内存 / 时长）
   *   meta    第二层身份信息（镜像 / 命令行 / 描述）
   *   sub     第二层次要指标（重启次数 / 自启 / PID）
   *   bad     是否异常（异常置顶 + 红边）
   */
  /**
   * 每行的单元格值（按列 id 取）。表格渲染时逐列取用，
   * 与 tableColumns 的 id 一一对应。
   */
  function opsCells(r) {
    return r.cells || {};
  }

  function opsRows(ov) {
    // ── Docker ──
    if (opsCat === 'docker') {
      return (ov.docker || []).map(c => {
        const paused = /\(Paused\)/i.test(c.status);
        const running = /^Up /i.test(c.status) && !paused;
        const exited = /Exited|Dead/i.test(c.status);
        const restarting = /Restarting/i.test(c.status);
        // 退出码非 0 = 异常退出（这是最需要被看见的状态）
        const exitCode = /Exited \((\d+)\)/.exec(c.status);
        const badExit = !!exitCode && exitCode[1] !== '0';
        const unhealthy = c.health === 'unhealthy';

        const badge = unhealthy ? { text: '不健康', level: 'bad' }
          : badExit ? { text: '异常退出', level: 'bad' }
          : exited ? { text: '已停止', level: 'off' }
          : restarting ? { text: '重启中', level: 'warn' }
          : paused ? { text: '已暂停', level: 'warn' }
          : c.health === 'healthy' ? { text: '健康', level: 'ok' }
          : running ? { text: '运行中', level: 'ok' }
          : { text: '未知', level: 'off' };

        // 关键指标改成「CPU + 内存」（2026-10-28）：
        // 原来显示端口映射和 "7 days ago"，前者是配置不是状态，后者和下一行的
        // Up 7 days 完全重复 —— 用户看了等于没看。资源占用才是要判断的东西。
        // 防御：老版本采集或夹具可能没有这些字段，不能因为缺字段就崩
        const cpuVal = typeof c.cpu === 'number' ? c.cpu : null;
        const memVal = typeof c.memBytes === 'number' ? c.memBytes : null;
        const key = running
          ? [(cpuVal !== null ? 'CPU ' + cpuVal.toFixed(1) + '%' : ''),
             (memVal !== null ? fmtBytes(memVal) : '')].filter(Boolean).join('　')
          : '';

        // 状态文本中文化：把 Docker 的英文时长（"23 hours ago" / "2 weeks ago"）
        // 转成中文，而不是「已运行 23 hours ago」这种半截翻译。
        const zhAge = text => {
          const t = String(text || '').trim();
          const m = /^(\d+)\s*(second|minute|hour|day|week|month|year)s?\s*ago$/i.exec(t);
          if (!m) return t;
          const n = Number(m[1]);
          const unit = { second: '秒', minute: '分钟', hour: '小时', day: '天', week: '周', month: '个月', year: '年' }[m[2].toLowerCase()];
          return n + ' ' + unit;
        };
        const runText = (() => {
          if (/^Up /.test(c.status)) {
            const age = zhAge(c.runningFor);
            return paused ? (age ? '已暂停（已运行 ' + age + '）' : '已暂停') : (age ? '已运行 ' + age : '运行中');
          }
          const e = /^Exited \((\d+)\)/.exec(c.status);
          if (e) return '已退出，代码 ' + e[1];
          if (/^Created/.test(c.status)) return '未启动';
          if (/^Restarting/.test(c.status)) return '重启中';
          return c.status;
        })();
        // 端口放第二行，去重后只显示对外端口
        const portsText = c.ports && c.ports.length
          ? c.ports.map(pt => ':' + pt.host + '→' + pt.container).join('  ')
          : '';

        return {
          key: c.name, name: c.name,
          cpuNum: c.cpu || 0, memNum: c.memBytes || 0,
          badge, bad: unhealthy || badExit,
          keyText: key,
          meta: c.image,
          // 表格单元格（2026-10-28）
          cells: {
            name: c.name,
            status: badge.text, statusLevel: badge.level,
            cpu: cpuVal !== null ? cpuVal.toFixed(1) + "%" : "—",
            mem: memVal !== null ? fmtBytes(memVal) : "—",
            ports: portsText || "—",
            uptime: running ? (runText.indexOf('已运行 ') === 0 ? runText.slice(4) : '—') : (paused && c.runningFor ? zhAge(c.runningFor) : '—'),
            restarts: c.restarts ? String(c.restarts) : "—",
            image: c.image,
          },
          sub: [
            portsText,
            runText,
            c.restarts ? '重启 ' + c.restarts + ' 次' : '',
          ].filter(Boolean).join(' · '),
          state: running ? 'on' : exited ? 'off' : 'warn',
          args: { name: c.name }, actions: dockerActions(running, paused),
        };
      });
    }

    // ── 服务 ──
    if (opsCat === 'svc') {
      return (ov.services || []).map(sv => {
        const running = sv.sub === 'running';
        const failed = sv.sub === 'failed' || sv.active === 'failed';
        const badge = failed ? { text: '失败', level: 'bad' }
          : running ? { text: '运行中', level: 'ok' }
          : { text: '已停止', level: 'off' };
        // 关键指标：内存占用（服务最关心的资源）
        const key = running && sv.memory ? fmtBytes(sv.memory) : '';
        const since = sv.startedAt && running ? '已运行 ' + fmtDuration((Date.now() - sv.startedAt) / 1000) : '';
        return {
          key: sv.unit, name: sv.unit,
          cpuNum: 0, memNum: sv.memory || 0,
          badge, bad: failed,
          // 分组用（方案 241 §4.3）：失败 / 运行中 / 已停止
          group: failed ? '失败' : running ? '运行中' : '已停止',
          keyText: key,
          meta: sv.description || sv.unit,
          cells: {
            name: sv.unit,
            status: badge.text, statusLevel: badge.level,
            mem: sv.memory ? fmtBytes(sv.memory) : "—",
            uptime: since ? since.replace(/^已运行 /, "") : "—",
            enabled: sv.enabled === true ? "✓" : sv.enabled === false ? "—" : "?",
            desc: sv.description || "",
          },
          sub: [since, sv.enabled === true ? '开机自启' : sv.enabled === false ? '不自启' : ''].filter(Boolean).join(' · '),
          state: running ? 'on' : 'off',
          args: { unit: sv.unit }, actions: svcActions(running),
        };
      });
    }

    // ── 进程 ──
    if (opsCat === 'proc') {
      return (ov.procs || []).map(pr => {
        const hot = pr.cpu >= 50 || pr.mem >= 50;
        // ps 的 %CPU 是「按核心累计」的：多线程进程可超 100%，4 核满打满算 400%。
        // 直接把 199.0% 摆出来会被当成算错（用户截图圈过它），
        // 所以数值照实显示，tooltip 里补「≈2.0 核 / 共 4 核」把口径说清。
        const cores = Number(ov.cpu?.cores) || 0;
        const cpuTitle = pr.cpu > 100 && cores
          ? pr.cpu.toFixed(1) + '% ≈ ' + (pr.cpu / 100).toFixed(1) + ' 核（共 ' + cores + ' 核；ps 按核心累计，可超 100%）'
          : pr.cpu.toFixed(1) + '%';
        return {
          key: 'pid-' + pr.pid,
          name: pr.comm,
          cpuNum: pr.cpu, memNum: pr.mem, rssNum: pr.rss,
          badge: pr.kernelThread ? { text: '内核线程', level: 'off' }
            : hot ? { text: '高占用', level: 'warn' }
            : { text: '运行中', level: 'ok' },
          bad: false,           // 进程高占用不算故障，用徽标提示即可
          // 分组用（方案 241 §4.3）：内核线程单独成组，默认收起免得淹没真实进程
          group: pr.kernelThread ? '内核线程' : hot ? '高占用' : '运行中',
          keyText: 'CPU ' + pr.cpu.toFixed(1) + '%　内存 ' + pr.mem.toFixed(1) + '%',
          meta: pr.args,
          // 单元格 title 覆盖（默认用单元格文本）：CPU 解释「按核心累计」口径，
          // 命令行给全文（列里会被省略号截断）
          titles: { cpu: cpuTitle, args: pr.args },
          cells: {
            name: pr.comm,
            pid: String(pr.pid),
            cpu: pr.cpu.toFixed(1) + "%",
            // 「内存」= 绝对大小（与 Docker/服务一致），百分比放到「占比」列
            rss: pr.rss ? fmtBytes(pr.rss * 1024) : '—',
            mem: pr.mem.toFixed(1) + "%",
            // ps 的 `4-11:00:23` 转成「4 天 11 小时」再显示
            etime: fmtEtime(pr.etime),
            // 内核线程本来就没有命令行，显示「（无命令行）」是多余占位 ——
            // 它的名字（ksoftirqd/0 之类）已经在第一列，这里留空即可。
            args: pr.kernelThread ? '' : (pr.args || ''),
          },
          sub: 'PID ' + pr.pid + ' · ' + fmtBytes(pr.rss * 1024) + ' · 运行 ' + fmtEtime(pr.etime),
          state: hot ? 'warn' : 'on',
          args: { pid: String(pr.pid) },
          actions: [
            { label: '详情', action: 'proc.detail', kind: 'info', primary: true },
            { label: '结束', action: 'proc.kill', danger: true },
          ],
          // 内核线程默认过滤（对用户无意义），但提供开关显示
          kernelThread: pr.kernelThread || pr.unknown,
        };
      });
    }

    // ── 端口 ──
    if (opsCat === 'port') {
      // 端口 → 反查所属容器，这是「谁占了这个端口」的答案
      const dockerByPort = new Map();
      for (const c of ov.docker || []) {
        for (const pt of c.ports || []) dockerByPort.set(pt.host, c.name);
      }
      return (ov.listen || []).map(p => {
        const owner = dockerByPort.get(p.port);
        return {
          key: 'port-' + p.port + '-' + p.proto,
          name: String(p.port),
          badge: owner ? { text: 'Docker', level: 'ok' }
            : p.process ? { text: p.process, level: 'off' }
            : { text: '未知', level: 'off' },
          bad: false,
          keyText: p.proto.toUpperCase() + '　' + p.address,
          meta: owner ? '由容器 ' + owner + ' 映射' : (p.process || '未知进程'),
          cells: {
            port: String(p.port),
            proto: p.proto.toUpperCase(),
            address: p.address,
            process: p.process || "—",
            pid: p.pid ? String(p.pid) : "—",
            owner: owner || "—",
          },
          sub: p.pid ? 'PID ' + p.pid : '',
          state: 'on',
          args: p.pid ? { pid: String(p.pid) } : {},
          actions: p.pid ? [{ label: '进程详情', action: 'proc.detail', kind: 'info', primary: true }] : [],
        };
      });
    }

    // ── 目录 ──
    // ── 目录 ──
    // 2026-10-29：独立「目录」分类已并入「磁盘」（见 opsCat === 'disk' 分支）。
    // 这个分支保留为兼容层 —— 老的书签式状态（listState / opsCat 缓存在内存里）
    // 可能还是 'du'，直接返回磁盘分类的行，不至于打开一片空白。
    if (opsCat === 'du') {
      opsCat = 'disk';
      return opsRows(ov);
    }

    // ── 系统 ──
    if (opsCat === 'sys') {
      const k = ov.kernel || {}, o = ov.os || {};
      // 系统信息：纯展示，每行一个字段（2026-10-28 表格化）
      const sysRows = [
        { field: "发行版", value: o.name || "—", extra: o.version ? "版本 " + o.version : "" },
        { field: "内核", value: k.release || "—", extra: "" },
        { field: "架构", value: k.arch || "—", extra: "" },
        { field: "主机名", value: k.hostname || "—", extra: "" },
        { field: "运行时长", value: ov.uptime ? fmtDuration(ov.uptime) : "—", extra: "" },
        { field: "CPU 核心", value: ((ov.cpu && ov.cpu.cores) || "?") + " 核", extra: "" },
      ];
      return sysRows.map((it, i) => ({
        key: "sys-" + i, name: it.value,
        cells: { name: it.value, field: it.extra ? it.field + "（" + it.extra + "）" : it.field },
        args: {}, actions: [], state: "on", bad: false,
      }));
    }

    // ── 磁盘：分区 + 可清理项 ──
    if (opsCat === 'disk') {
      const diskRows = (ov.disks || []).map(d => {
        const p = Number.isFinite(d.percent) ? d.percent : pct(d.used, d.total);
        const availB = Number.isFinite(d.avail) ? d.avail : Math.max(0, (d.total || 0) - (d.used || 0));
        const bad = p >= 90;
        const lv = p >= 90 ? 'bad' : p >= 75 ? 'warn' : 'ok';
        return {
          key: 'disk-' + d.mount,
          name: d.mount,
          percentNum: p,
          memNum: d.used || 0,
          badge: { text: p + '%', level: lv },
          bad,
          keyText: p + '%',
          meta: d.fs || '',
          sub: fmtBytes(d.used) + ' / ' + fmtBytes(d.total),
          cells: {
            name: d.mount,
            percent: p + '%',
            used: fmtBytes(d.used),
            avail: fmtBytes(availB),
            total: fmtBytes(d.total),
            fs: d.fs || '—',
          },
          state: p >= 75 ? 'warn' : 'on',
          args: { path: d.mount },
          actions: [
            { label: '目录占比', action: 'disk.usage', kind: 'info', primary: true, args: { path: d.mount }, name: d.mount },
            { label: '浏览', browse: d.mount, primary: true },
            { label: '大文件', action: 'disk.bigFiles', kind: 'info', args: { path: d.mount }, name: d.mount },
          ],
        };
      });
      const maintRows = [
        {
          key: 'disk-maint-apt',
          name: 'APT 缓存',
          isMaint: true,
          percentNum: -1,
          cells: { name: 'APT 缓存', percent: '—', used: '—', avail: '—', total: '—', fs: '/var/cache/apt 安装包缓存' },
          meta: '清理已下载的安装包缓存（/var/cache/apt）',
          state: 'off',
          bad: false,
          args: {},
          actions: [
            { label: '清理缓存', action: 'disk.cleanApt', danger: true, probe: 'disk.aptCache', primary: true, args: {}, name: 'APT 缓存' },
            { label: '查看占用', action: 'disk.aptCache', kind: 'info', args: {}, name: 'APT 缓存占用' },
          ],
        },
        {
          key: 'disk-maint-journal',
          name: 'Systemd 日志',
          isMaint: true,
          percentNum: -1,
          cells: { name: 'Systemd 日志', percent: '—', used: '—', avail: '—', total: '—', fs: 'journalctl 保留最近 200M' },
          meta: '清理历史 systemd 日志（保留最近 200M）',
          state: 'off',
          bad: false,
          args: { size: '200M' },
          actions: [
            { label: '清理日志', action: 'disk.vacuumJournal', danger: true, probe: 'disk.journalSize', primary: true, args: { size: '200M' }, name: 'Systemd 日志' },
            { label: '查看占用', action: 'disk.journalSize', kind: 'info', args: {}, name: 'Systemd 日志占用' },
          ],
        },
      ];
      if (ov.dockerSupported !== false) {
        maintRows.push({
          key: 'disk-maint-docker',
          name: 'Docker 悬空镜像',
          isMaint: true,
          percentNum: -1,
          cells: { name: 'Docker 悬空镜像', percent: '—', used: '—', avail: '—', total: '—', fs: '未被容器引用的镜像层' },
          meta: '清理未被任何容器引用的悬空 Docker 镜像层',
          state: 'off',
          bad: false,
          args: {},
          actions: [
            { label: '清理镜像', action: 'docker.pruneImages', danger: true, probe: 'docker.df', primary: true, args: {}, name: 'Docker 悬空镜像' },
            { label: '空间统计', action: 'docker.df', kind: 'info', args: {}, name: 'Docker 空间统计' },
          ],
        });
      }
      return [...diskRows, ...maintRows];
    }

    // ── 定时任务：systemd timers + crontab ──
    if (opsCat === 'cron') {
      const timerRows = (ov.timers || []).map(t => ({
        key: 'timer-' + t.unit,
        name: t.unit,
        cells: {
          name: t.unit,
          type: 'Timer',
          schedule: t.schedule || '—',
          target: t.activates || '—',
        },
        meta: [t.schedule, t.activates ? '触发 ' + t.activates : ''].filter(Boolean).join(' · '),
        state: 'on',
        bad: false,
        args: { unit: t.unit },
        actions: [
          { label: '状态', action: 'systemd.timerStatus', kind: 'info', primary: true, args: { unit: t.unit }, name: t.unit },
          ...(t.activates && /\.service$/i.test(t.activates)
            ? [{ label: '日志', action: 'systemd.logs', kind: 'logs', primary: true, args: { unit: t.activates, tail: 200 }, name: t.activates }]
            : []),
        ],
      }));
      const cronRows = (ov.cron || []).map((c, i) => ({
        key: 'cron-' + i,
        name: c.command || '—',
        cells: {
          name: c.command || '—',
          type: 'Cron',
          schedule: c.schedule || '—',
          target: c.source || 'crontab',
        },
        meta: [c.schedule, c.source || 'crontab'].filter(Boolean).join(' · '),
        state: 'on',
        bad: false,
        args: {},
        actions: [
          { label: '完整清单', action: 'cron.list', kind: 'info', primary: true, args: {}, name: '定时任务清单' },
        ],
      }));
      const quickRow = {
        key: 'cron-quick-entry',
        name: '查看完整定时任务',
        isQuick: true,
        cells: {
          name: '查看完整定时任务',
          type: '入口',
          schedule: '用户 crontab / 系统目录',
          target: '/etc/crontab · /etc/cron.d · list-timers',
        },
        meta: '用户与系统 Cron 清单 / 全部 Systemd Timer',
        state: 'on',
        bad: false,
        args: {},
        actions: [
          { label: 'Cron 清单', action: 'cron.list', kind: 'info', primary: true, args: {}, name: '用户与系统 Cron' },
          { label: '全部 Timer', action: 'systemd.timers', kind: 'info', primary: true, args: {}, name: '全部 Timer' },
        ],
      };
      return [...timerRows, ...cronRows, quickRow];
    }

    // ── 日志与诊断快捷入口 ──
    if (opsCat === 'logs') {
      const items = [
        {
          key: 'log-journal-all',
          name: '系统日志（最近 200 行）',
          source: 'systemd journal',
          cmd: 'journalctl -n 200',
          action: 'sys.journal',
          kind: 'logs',
          args: { tail: 200 },
        },
        {
          key: 'log-journal-err',
          name: '系统错误日志（err+）',
          source: 'err / crit / alert / emerg',
          cmd: 'journalctl -n 200 -p err',
          action: 'sys.journal',
          kind: 'logs',
          args: { tail: 200, priority: 'err' },
        },
        {
          key: 'log-dmesg',
          name: '内核日志（dmesg）',
          source: 'Linux 内核环形缓冲区',
          cmd: 'dmesg -T | tail -n 200',
          action: 'sys.dmesg',
          kind: 'logs',
          args: { tail: 200 },
        },
        {
          key: 'log-cron-list',
          name: '定时任务清单',
          source: 'crontab / /etc/crontab / /etc/cron.d',
          cmd: 'crontab -l & /etc/cron*',
          action: 'cron.list',
          kind: 'info',
          args: {},
        },
        {
          key: 'log-docker-df',
          name: 'Docker 空间统计',
          source: '镜像 / 容器 / 卷占用',
          cmd: 'docker system df',
          action: 'docker.df',
          kind: 'info',
          args: {},
        },
      ];
      return items.map(it => ({
        key: it.key,
        name: it.name,
        cells: { name: it.name, source: it.source, cmd: it.cmd },
        meta: it.source + ' · ' + it.cmd,
        state: 'on',
        bad: false,
        args: it.args,
        actions: [{ label: '查看', action: it.action, kind: it.kind, primary: true, args: it.args, name: it.name }],
      }));
    }

    return [];
  }

  // buildOpsPanel 渲染时把行数据与结构元数据留在这里，供原地增量更新使用
  let lastOpsRows = [];
  let lastOpsMeta = null;
  // 分组块（2026-10-29）：增量补丁用它更新「收起的组」里的计数
  let lastGroups = null;
  // 资源摘要条的状态（百分比/配色/文案），同样供增量补丁更新
  let lastMeters = [];

  function buildOpsPanel(ov) {
    const rawRows = opsRows(ov);

    // 列表状态（2026-10-28）：每个分类各自记住搜索词、排序、只看异常
    const st = listState[opsCat] || (listState[opsCat] = { q: '', sort: '', onlyBad: false });

    // ① 过滤：只看异常 + 搜索
    let rows = rawRows;
    if (st.onlyBad) rows = rows.filter(r => r.bad);
    if (st.q) {
      const terms = st.q.toLowerCase().split(/\s+/).filter(Boolean);
      rows = rows.filter(r => {
        const hay = (r.name + ' ' + (r.meta || '') + ' ' + (r.sub || '') + ' ' + (r.keyText || '')).toLowerCase();
        return terms.every(t => hay.includes(t));
      });
    }

    // ② 排序：默认「异常优先 + 名称」，其余按分类给有意义的选择
    const sorters = {
      keep: () => 0,
      name: (a, b) => {
        const ma = (a.isMaint || a.isQuick) ? 1 : 0;
        const mb = (b.isMaint || b.isQuick) ? 1 : 0;
        if (ma !== mb) return ma - mb;
        return String(a.name).localeCompare(String(b.name), 'zh-CN', { numeric: true });
      },
      cpu: (a, b) => (b.cpuNum || 0) - (a.cpuNum || 0),
      mem: (a, b) => (b.memNum || 0) - (a.memNum || 0),
      // 进程的「内存」列（rss，绝对字节）与「占比」列（mem，百分比）分开排 ——
      // 两列都挂 memKey 会变成同一个排序，用户点哪个都没区别。
      rss: (a, b) => (b.rssNum || 0) - (a.rssNum || 0),
      percent: (a, b) => {
        const ma = (a.isMaint || a.isQuick) ? 1 : 0;
        const mb = (b.isMaint || b.isQuick) ? 1 : 0;
        if (ma !== mb) return ma - mb;
        return (b.percentNum ?? -1) - (a.percentNum ?? -1);
      },
      status: (a, b) => (a.bad === b.bad ? 0 : a.bad ? -1 : 1),
    };
    const sortKey = st.sort || defaultSort(opsCat);
    rows = [...rows].sort(sorters[sortKey] || sorters.name);
    // 异常永远置顶（不论选了什么排序）——有问题的必须先被看到
    rows.sort((a, b) => (a.bad === b.bad ? 0 : a.bad ? -1 : 1));
    const counts = {
      docker: (ov.docker || []).length,
      svc: (ov.services || []).length,
      proc: (ov.procs || []).length,
      port: (ov.listen || []).length,
      disk: (ov.disks || []).length,
      cron: (ov.timers || []).length + (ov.cron || []).length,
      logs: 5,
      sys: 6,
    };
    const seg = [['docker', 'Docker'], ['svc', '服务'], ['proc', '进程'],
      ['port', '端口'], ['disk', '磁盘'], ['cron', '定时任务'], ['logs', '日志'], ['sys', '系统']].map(([id, label]) =>
      '<button class="remote-ops-seg' + (opsCat === id ? ' active' : '') + '" data-ops-cat="' + id + '">'
      + label + '<em>' + counts[id] + '</em></button>').join('');

    // 工具行（2026-10-28）：搜索 / 只看异常 / 排序 / 计数
    const opts = sortOptions(opsCat);
    const optSig = opts.map(([v, label]) => v + ':' + label).join('|');
    const realRawCount = rawRows.filter(r => !r.isMaint && !r.isQuick).length;
    const realShownCount = rows.filter(r => !r.isMaint && !r.isQuick).length;
    const countText = realShownCount === realRawCount
      ? '共 ' + realRawCount
      : '筛出 ' + realShownCount + ' / 共 ' + realRawCount;
    const bar = '<div class="remote-ops-bar">'
      + '<div class="remote-ops-segs">' + seg + '</div>'
      + '<div class="remote-ops-tools">'
      + '<input class="remote-ops-search" type="search" placeholder="搜索名称 / 镜像 / 端口…"'
      + ' value="' + esc(st.q) + '" data-ops-search="' + esc(opsCat) + '" aria-label="搜索">'
      + '<label class="remote-ops-onlybad"><input type="checkbox" data-ops-onlybad="' + esc(opsCat) + '"'
      + (st.onlyBad ? ' checked' : '') + '><span>只看异常</span></label>'
      + '<select class="remote-ops-sort" data-ops-sort="' + esc(opsCat) + '" data-opt-sig="' + esc(optSig) + '" aria-label="排序">'
      + opts.map(([v, label]) => '<option value="' + esc(v) + '"'
        + (sortKey === v ? ' selected' : '') + '>' + esc(label) + '</option>').join('')
      + '</select>'
      + '<span class="remote-ops-count">' + countText + '</span>'
      + '</div>'
      + '</div>';

    // 每行带自己的动作表（按对象状态生成），不再用全局 OPS_SPEC
    const cols = tableColumns(opsCat);
    const hasActs = opsCat !== 'sys';
    const cellValue = (r, id) => {
      const cells = r.cells || {};
      return cells[id] === undefined || cells[id] === '' ? '—' : String(cells[id]);
    };

    const head = cols.length
      ? '<div class="remote-ops-thead' + (hasActs ? '' : ' is-no-acts') + '" role="row">'
        + cols.map(c => {
          const sortable = c.sortable;
          const active = sortKey === (c.id === 'name' ? 'name' : c.id);
          return '<span class="remote-ops-th' + (c.align === 'right' ? ' is-num' : '') + (c.sortable ? ' is-sortable' : '')
            + (active ? ' is-active' : '') + '"'
            + ' data-col="' + esc(c.id) + '"'
            + (c.prio ? ' data-prio="' + c.prio + '"' : '')
            + ' style="' + colStyle(c) + '"'
            + (sortable ? ' data-ops-sortcol="' + esc(opsCat) + ':' + esc(c.id) + '"' : '')
            + '>' + esc(c.label) + (active ? '<svg class="ic remote-ops-sort-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 6.5L8 10l3.5-3.5"/></svg>' : '') + '</span>';
        }).join('')
        + (hasActs ? '<span class="remote-ops-th remote-ops-th-acts">操作</span>' : '')
        + '</div>'
      : '';

    const rowHtml = r => {
      const btn = (o) => {
        if (o.browse) {
          return '<button class="remote-ops-act" data-ov-browse="' + esc(o.browse) + '">' + esc(o.label) + '</button>';
        }
        return '<button class="remote-ops-act' + (o.danger ? ' danger' : '') + '"'
          + ' data-ops-run="' + esc(o.action) + '"'
          + ' data-ops-key="' + esc(r.key) + '"'
          + ' data-ops-args="' + esc(JSON.stringify(o.args || r.args || {})) + '"'
          + ' data-ops-name="' + esc(o.name || r.name) + '"'
          + (o.danger ? ' data-ops-danger="1"' : '')
          + (o.kind ? ' data-ops-kind="' + o.kind + '"' : '')
          + (o.probe ? ' data-ops-probe="' + esc(o.probe) + '"' : '')
          + '>' + esc(o.label) + '</button>';
      };
      const all = r.actions || [];
      const primary = all.filter(o => o.primary).length
        ? all.filter(o => o.primary)
        : all.slice(0, 1);
      const rest = all.filter(o => !primary.includes(o));
      const acts = primary.map(btn).join('')
        + (rest.length
          ? '<button class="remote-ops-act remote-ops-more" data-ops-more="' + esc(r.key) + '"'
            + ' title="更多操作" aria-label="更多操作" aria-haspopup="true"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle class="fill" cx="3.5" cy="8" r="1.1"/><circle class="fill" cx="8" cy="8" r="1.1"/><circle class="fill" cx="12.5" cy="8" r="1.1"/></svg></button>'
            + '<div class="remote-ops-menu hidden" data-ops-menu="' + esc(r.key) + '">'
            + rest.map(btn).join('') + '</div>'
          : '');

      const nameCol = cols.find(c => c.id === 'name');
      const nameCell = nameCol
        ? '<span class="remote-ops-td remote-ops-td-name" data-col="name"'
          + (nameCol.prio ? ' data-prio="' + nameCol.prio + '"' : '')
          + ' style="' + colStyle(nameCol) + '">'
          + '<i class="remote-ops-dot ' + r.state + '"></i>'
          + '<span class="remote-ops-name" title="' + esc(r.name) + '">' + esc(r.name) + '</span>'
          + '</span>'
        : '';

      const otherCells = cols.filter(c => c.id !== 'name').map(c => {
        const v = cellValue(r, c.id);
        const isStatusCell = c.id === 'status' || (opsCat === 'disk' && c.id === 'percent');
        const cls = 'remote-ops-td' + (c.align === 'right' ? ' is-num' : '')
          + (isStatusCell && r.badge ? ' is-status' : '')
          + (c.mono ? ' is-mono' : '')
          + (c.fade ? ' is-fade' : '');
        const level = isStatusCell && r.badge ? ' data-level="' + (r.badge.level || 'off') + '"' : '';
        const tip = (r.titles && r.titles[c.id]) || v;
        return '<span class="' + cls + '" data-col="' + esc(c.id) + '"'
          + (c.prio ? ' data-prio="' + c.prio + '"' : '')
          + ' style="' + colStyle(c) + '"' + level
          + ' title="' + esc(tip) + '">' + esc(v) + '</span>';
      }).join('');

      return '<div class="remote-ops-row' + (r.bad ? ' is-bad' : '') + (hasActs ? '' : ' is-no-acts') + '" data-row-key="' + esc(r.key) + '" role="row">'
        + nameCell + otherCells
        + (hasActs ? '<span class="remote-ops-td remote-ops-td-acts"><div class="remote-ops-acts">' + acts + '</div></span>' : '')
        + '</div>';
    };

    // 分组折叠（2026-10-29 P1-2，方案 241 §4.3）：服务 / 进程按状态分组，组头可点收起。
    // 折叠的组「行不进 DOM」而不是 CSS 隐藏 —— 行数直接变少，顺带减轻大列表负担；
    // 增量补丁按「实际渲染的行」对齐（lastOpsRows 用 renderRows），不会错位。
    let blocks = null;
    let renderRows = rows;
    if (GROUPED_CATS.has(opsCat) && rows.length) {
      const buckets = new Map();
      for (const r of rows) {
        const g = r.group || '其他';
        if (!buckets.has(g)) buckets.set(g, []);
        buckets.get(g).push(r);
      }
      const order = GROUP_ORDER[opsCat] || [];
      const names = [...buckets.keys()].sort((a, b) => {
        const ia = order.indexOf(a), ib = order.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      });
      blocks = names.map(name => {
        const key = opsCat + ':' + name;
        // 内核线程默认收起：它们动辄几十上百条，且几乎没有可操作性，
        // 全展开会把真实进程挤到看不见。用户手动展开过就按用户的来。
        const fallback = name === '内核线程';
        return { name, key, rows: buckets.get(name),
          collapsed: collapsedGroups[key] === undefined ? fallback : !!collapsedGroups[key] };
      });
      renderRows = blocks.flatMap(b => (b.collapsed ? [] : b.rows));
    }
    lastGroups = blocks;

    const groupHeader = b =>
      '<button class="remote-ops-group' + (b.collapsed ? ' is-collapsed' : '') + '"'
      + ' data-ops-group="' + esc(b.key) + '" data-ops-group-count="' + b.rows.length + '"'
      + ' aria-expanded="' + (b.collapsed ? 'false' : 'true') + '">'
      + '<span class="remote-ops-group-caret" aria-hidden="true"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 6.5L8 10l3.5-3.5"/></svg></span>'
      + '<span class="remote-ops-group-name">' + esc(b.name) + '</span>'
      + '<em>' + b.rows.length + '</em></button>';

    // 有分组时即使全部收起也要渲染组头 —— 否则用户再也点不开
    const body = blocks
      ? blocks.map(b => groupHeader(b) + (b.collapsed ? '' : b.rows.map(rowHtml).join(''))).join('')
      : (renderRows.length ? renderRows.map(rowHtml).join('')
        : '<div class="remote-empty">这一类没有可显示的对象。</div>');

    lastOpsRows = renderRows;
    const structSig = opsCat + '|' + sortKey + '|' + (blocks ? blocks.map(b => b.key + ':' + (b.collapsed ? 1 : 0)).join(',') : '');
    lastOpsMeta = { cat: opsCat, counts, st, sortKey, opts, countText, head, body, structSig };
    return '<div class="remote-ops" data-current-cat="' + esc(opsCat) + '" data-ops-sig="' + esc(structSig) + '">'
      + bar
      + '<div class="remote-ops-scroll">'
      + '<div class="remote-ops-table">'
      + head
      + '<div class="remote-ops-list" id="remote-ops-list">' + body + '</div>'
      + '</div>'
      + '</div>'
      + '<div class="remote-ops-foot" id="remote-ops-state"></div>'
      + '</div>';
  }

  /**
   * 执行一个运维动作（2026-10-28）。
   *
   * 流程：只读动作直接跑；写动作先弹确认框（写清对象、影响、当前状态），
   * 确认后调 remote.op，结果以「退出码 + 状态回读」呈现。
   *
   * 为什么不复用 runInTerminal：终端拿不到退出码，也没法把结果结构化显示，
   * 无法判断操作到底成没成 —— 那正是这次要解决的问题。
   */
  async function runOpsAction(btn) {
    const action = btn.dataset.opsRun;
    const name = btn.dataset.opsName;
    const kind = btn.dataset.opsKind;
    let args = {};
    try { args = JSON.parse(btn.dataset.opsArgs || '{}'); } catch {}

    // 是否弹确认，按「动作是不是只读」判断，而不是看按钮有没有 danger 标记。
    // 2026-10-28 修：原来只对 danger 按钮弹确认，结果「重启」这种写操作直接执行了 ——
    // 危险标记只用来标红，不能当权限判据。用户明确要求「全部操作都要确认」。
    // 确认放在「连接检查」之前：先让用户看清要做什么，再判断能不能做，
    // 否则断开连接时点重启会直接提示"请先连接"，用户不知道刚才点的是什么操作。
    const readOnly = kind === 'logs' || kind === 'info';
    if (!connected()) { MI.toast('请先连接服务器', 'err'); return; }
    if (!readOnly) {
      // 清理类操作先探测「能释放多少」，把数字写进确认框 ——
      // 用户需要知道自己在删什么、删掉能腾出多少空间，而不是盲点确认。
      let probeText = '';
      const probe = btn.dataset.opsProbe;
      if (probe) {
        try {
          // 同 runOpsAction：call() 已解包，直接读内层字段
          const pr = await call('op', sid, probe, args);
          if (pr) {
            const raw = String(pr.stdout || pr.stderr || '').trim();
            const first = raw.split(String.fromCharCode(10)).filter(Boolean)[0] || '';
            if (first) probeText = first.slice(0, 120);
          }
        } catch { /* 探测失败不影响确认流程 */ }
      }
      // 重启/停止前先看最近错误：让用户知道「为什么要重启、重启前发生了什么」。
      // 只在 Docker/systemd 的写操作上做，且失败不影响确认流程。
      let recentError = '';
      if (/^(docker|systemd)\.(restart|stop|start)$/.test(action)) {
        try {
          const logAction = action.startsWith('docker') ? 'docker.logs' : 'systemd.logs';
          const logArgs = action.startsWith('docker')
            ? { name, tail: 40 } : { unit: name, tail: 40 };
          const logRes = await call('op', sid, logAction, logArgs);
          const errorLines = String(logRes.stdout || '').split(String.fromCharCode(10))
            .filter(l => /(ERROR|ERR|FATAL|Exception|Traceback|failed)/i.test(l))
            .slice(-3);
          if (errorLines.length) recentError = errorLines.map(l => l.trim().slice(0, 120)).join(String.fromCharCode(10));
        } catch { /* 取不到就留空，不阻断确认 */ }
      }
      const ok = await confirmOps(action, name, args, probeText, recentError);
      if (!ok) return;
    }
    setOpsState('正在执行：' + action + ' ' + name + '…');
    btn.disabled = true;
    try {
      // call() 已经把 {ok,data} 解包过，返回的就是内层结果（含 stdout/code/state）。
      // 原来这里又取了一次 res.data，拿到 undefined → 结果全变空，
      // 界面显示「（无输出）」（2026-10-28 真实点击自检发现）。
      const data = await call('op', sid, action, args);
      if (kind === 'logs' || kind === 'info') {
        // 只读结果：弹只读查看层，不写终端
        showOpsOutput(action, name, data, args);
        setOpsState('');
      } else {
        // 写操作：退出码 + 状态回读
        const code = data.code === null ? '—' : data.code;
        const st = data.state?.text ? '　·　回读：' + data.state.text : '';
        const good = data.ok;
        setOpsState((good ? '已执行 ' : '执行失败 ') + action + ' ' + name
          + '　·　退出码 ' + code + st, good ? 'ok' : 'err');
        if (!good) MI.toast('执行失败：' + (data.stderr || action), 'err');
        // 写操作后刷新概览（拿到真实新状态），不靠猜。
        // ⚠ 但刷新会重建整个概览 DOM，把刚写好的回执冲掉 —— 用户根本看不到
        // 「退出码 0 / 回读 running」这两句（2026-10-28 真实点击自检发现）。
        // 所以先记下回执文本，刷新后重新写回同一个位置。
        const receipt = document.getElementById('remote-ops-state')?.textContent || '';
        const receiptKind = good ? 'ok' : 'err';
        await loadOverview({ silent: true });
        setOpsState(receipt, receiptKind);
      }
    } catch (error) {
      setOpsState('执行失败：' + ((error && error.message) || error), 'err');
      MI.toast('执行失败：' + ((error && error.message) || error), 'err');
    } finally {
      btn.disabled = false;
    }
  }

  function setOpsState(text, kind) {
    const el = document.getElementById('remote-ops-state');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'remote-ops-foot' + (kind ? ' ' + kind : '');
  }

  /** 写操作确认框：对象、影响、当前状态三件事必须写清。 */
  function confirmOps(action, name, args, probeText, recentError) {
    const info = {
      'docker.restart': { title: '重启容器', impact: '服务中断约 3–10 秒，正在处理的请求会失败。' },
      'docker.stop': { title: '停止容器', impact: '停止后该服务不可用，直到手动启动。' },
      'docker.start': { title: '启动容器', impact: '容器将开始运行，可能占用内存与端口。' },
      'docker.pause': { title: '暂停容器', impact: '冻结容器内全部进程，释放 CPU 但保留内存，期间不响应请求。' },
      'docker.unpause': { title: '恢复容器', impact: '恢复已暂停容器的进程调度，使其继续提供服务。' },
      'docker.remove': { title: '删除容器', impact: '容器将被移除且不可恢复（仅限已停止的容器）。' },
      'systemd.restart': { title: '重启服务', impact: '服务中断数秒，依赖它的功能会一并受影响。' },
      'systemd.stop': { title: '停止服务', impact: '停止后不会自动恢复，需手动启动。' },
      'systemd.start': { title: '启动服务', impact: '服务将开始运行。' },
      'systemd.reload': { title: '重载配置', impact: '仅重读配置，通常不中断连接（取决于服务实现）。' },
      'proc.kill': { title: '结束进程', impact: '进程会被终止；若由系统服务管理会自动重启，建议改用「停止服务」。' },
      'disk.cleanApt': { title: '清理 APT 缓存', impact: '删除已下载的安装包缓存，不影响已安装的软件。' },
      'disk.vacuumJournal': { title: '清理 systemd 日志', impact: '只保留最近 ' + ((args && args.size) || '200M') + ' 日志，更早的会被删除。' },
      'docker.pruneImages': { title: '清理悬空镜像', impact: '删除未被任何容器引用的镜像层，不可恢复。' },
    }[action] || { title: '确认操作', impact: '' };

    const cur = (overviewLast?.docker || []).find(c => c.name === name)?.status
      || (overviewLast?.services || []).find(s => s.unit === name)?.sub || '—';

    return new Promise(resolve => {
      const box = document.createElement('div');
      box.className = 'remote-ops-dlg-mask';
      box.innerHTML = '<div class="remote-ops-dlg">'
        + '<h3>' + esc(info.title) + '：' + esc(name) + '</h3>'
        + '<div class="remote-ops-dlg-body">'
        + (info.impact ? '<p class="impact">影响：' + esc(info.impact) + '</p>' : '')
        + (probeText ? '<p class="cur">预计可释放：' + esc(probeText) + '</p>' : '')
        + (recentError ? '<p class="cur" style="margin-top:.5em">最近错误：</p><pre class="remote-ops-pre" style="font-size:.85em;color:var(--red);max-height:5.5em;overflow:auto">'
          + esc(recentError) + '</pre>' : '')
        + '<p class="cur">当前状态：' + esc(cur) + '</p>'
        + '</div>'
        + '<div class="remote-ops-dlg-foot">'
        + '<button class="tb-btn" data-dlg="0">取消</button>'
        + '<button class="tb-btn ' + (/(停止|删除|结束|清理|暂停)/.test(info.title) ? 'remote-ops-danger' : 'm-ok') + '" data-dlg="1">' + esc(info.title) + '</button>'
        + '</div></div>';
      const close = ok => { box.remove(); document.removeEventListener('keydown', onKey); resolve(ok); };
      const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(false); } };
      box.addEventListener('click', e => {
        const b = e.target.closest('[data-dlg]');
        if (b) return close(b.dataset.dlg === '1');
        if (e.target === box) close(false);
      });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(box);
    });
  }

  /** 只读结果查看层（日志/详情）：不写终端，便于复制。 */
  /**
   * 日志 / 只读结果查看层（2026-10-28 重做成抽屉）。
   *
   * 之前是居中弹窗塞一段纯文本 —— 等于把终端输出搬进弹窗，没有行号、没有级别着色、
   * 不能筛、不能跟，200 行里找一个 ERROR 得靠眼睛扫。
   *
   * 现在：右侧抽屉 + 行号 + 级别着色 + 级别筛选 + 关键字过滤 + 增量跟随。
   * 跟随用「短连接增量轮询」而不是常驻 docker logs -f：
   * 后者会长期占用 SSH 通道，断线恢复也复杂；轮询用 --since 续读，行为可预期。
   */
  function showOpsOutput(action, name, data, reqArgs) {
    const isLog = action === 'docker.logs' || action === 'systemd.logs' || action === 'sys.journal' || action === 'sys.dmesg';
    const raw = String(data.stdout || data.stderr || '');
    const termCmd = action === 'docker.logs'
      ? 'docker logs -f --tail 200 ' + shellQuote((reqArgs && reqArgs.name) || name)
      : action === 'systemd.logs'
        ? 'journalctl -u ' + shellQuote((reqArgs && reqArgs.unit) || name) + ' -f --no-pager'
        : action === 'sys.journal'
          ? 'journalctl -f -n 200' + (reqArgs && reqArgs.priority ? ' -p ' + shellQuote(reqArgs.priority) : '') + ' --no-pager'
          : action === 'sys.dmesg'
            ? 'dmesg -wT 2>/dev/null || (dmesg -T 2>/dev/null || dmesg) | tail -n 200'
            : (data && data.command ? String(data.command) : '');
    const box = document.createElement('div');
    box.className = 'remote-drawer-mask';
    box.innerHTML = '<div class="remote-drawer">'
      + '<header class="remote-drawer-head">'
      + '<span class="remote-drawer-title">' + esc(name) + ' · ' + (isLog ? '日志' : '输出') + '</span>'
      + (isLog ? '<label class="remote-drawer-follow"><input type="checkbox" data-drw="follow"> 跟随</label>' : '')
      + (isLog ? '<select class="remote-drawer-level" data-drw="level" aria-label="级别">'
        + '<option value="">全部级别</option><option value="ERROR">只看错误</option>'
        + '<option value="WARN">警告以上</option><option value="INFO">信息以上</option></select>' : '')
      + '<input class="remote-drawer-search" type="search" placeholder="过滤…" data-drw="q">'
      + '<span class="remote-drawer-count" data-drw="count"></span>'
      + '<button class="tb-btn" data-drw="copy">复制</button>'
      + (termCmd ? '<button type="button" class="tb-btn" data-drw="term">在终端打开</button>' : '')
      + '<button type="button" class="x" data-drw="close" aria-label="关闭" title="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>'
      + '</header>'
      + '<div class="remote-drawer-body"><div class="remote-drawer-lines" data-drw="lines"></div></div>'
      + '</div>';

    // 原始行（保留供筛选）；追加时只往这里 push
    const lines = raw.split('\n').map(l => l.replace(/\r$/, ''));
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();

    /** 级别识别：ERROR / WARN / INFO / DEBUG / TRACE，大小写无关；识别不到归 other */
    const levelOf = line => {
      const m = /\b(ERROR|ERR|FATAL|WARN|WARNING|INFO|DEBUG|TRACE)\b/i.exec(line);
      if (!m) return '';
      const v = m[1].toUpperCase();
      return v === 'WARN' || v === 'WARNING' ? 'WARN'
        : v === 'ERR' || v === 'FATAL' ? 'ERROR' : v;
    };
    const LEVEL_ORDER = { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3, TRACE: 4 };

    const body = box.querySelector('[data-drw="lines"]');
    const countEl = box.querySelector('[data-drw="count"]');

    /** 按当前筛选条件重绘（跟随追加时也走这里，保证视图一致） */
    const paint = () => {
      const level = box.querySelector('[data-drw="level"]')?.value || '';
      const q = (box.querySelector('[data-drw="q"]')?.value || '').toLowerCase();
      const maxLevel = level ? LEVEL_ORDER[level] : null;
      const shown = [];
      lines.forEach((line, idx) => {
        const lv = levelOf(line);
        if (maxLevel !== null) {
          // 「只看错误」= 只要 ERROR；「警告以上」= ERROR+WARN；依此类推
          if (!lv || LEVEL_ORDER[lv] === undefined || LEVEL_ORDER[lv] > maxLevel) return;
        }
        if (q && !line.toLowerCase().includes(q)) return;
        shown.push({ line, idx, lv });
      });
      body.innerHTML = shown.length
        ? shown.map(it => '<div class="remote-drawer-line" data-level="' + (it.lv ? it.lv.toLowerCase() : '') + '">'
          + '<span class="remote-drawer-no">' + (it.idx + 1) + '</span>'
          + '<span class="remote-drawer-txt">' + esc(it.line) + '</span></div>').join('')
        : '<div class="remote-empty">没有匹配的行。</div>';
      countEl.textContent = shown.length === lines.length
        ? lines.length + ' 行'
        : shown.length + ' / ' + lines.length + ' 行';
      // 跟随：保持在底部
      if (box.querySelector('[data-drw="follow"]')?.checked) {
        const wrap = box.querySelector('.remote-drawer-body');
        if (wrap) wrap.scrollTop = wrap.scrollHeight;
      }
    };

    const close = () => {
      stopFollow();
      box.remove();
      document.removeEventListener('keydown', onKey);
    };
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };

    // ── 跟随：每 2 秒拉一次增量（用 --since 时间戳续读，不重复不丢） ──
    let followTimer = null;
    let followInFlight = false;
    let lastCount = lines.length;
    const stopFollow = () => { if (followTimer) { clearInterval(followTimer); followTimer = null; } };
    const startFollow = () => {
      stopFollow();
      followTimer = setInterval(async () => {
        if (!document.body.contains(box)) { stopFollow(); return; }
        if (document.visibilityState === 'hidden' || followInFlight || !connected()) return;
        followInFlight = true;
        try {
          // 只取最近 50 行做增量比较：.log 的 --since 需要时间戳，
          // 这里用「重新拉尾部 + 按已有行数截取」更稳（不依赖服务端时钟精度）
          // 参数名按对象类型区分：docker 用 name，systemd 用 unit
          const nextTail = Math.min(2000, lastCount + 100);
          const followArgs = action === 'systemd.logs'
            ? { unit: (reqArgs && reqArgs.unit) || name, tail: nextTail }
            : action === 'sys.journal'
              ? { ...(reqArgs && reqArgs.priority ? { priority: reqArgs.priority } : {}), tail: nextTail }
              : action === 'sys.dmesg'
                ? { tail: nextTail }
                : { name: (reqArgs && reqArgs.name) || name, tail: nextTail };
          const r = await call('op', sid, action, followArgs);
          const next = String(r.stdout || '').split('\n').map(l => l.replace(/\r$/, ''));
          while (next.length && !next[next.length - 1].trim()) next.pop();
          if (next.length > lines.length) {
            // 只追加新增的部分
            for (let k = lines.length; k < next.length; k++) lines.push(next[k]);
            lastCount = lines.length;
            paint();
          }
        } catch { /* 跟随失败静默重试，不打断阅读 */ }
        finally { followInFlight = false; }
      }, 2000);
    };

    box.querySelector('[data-drw="follow"]')?.addEventListener('change', e => {
      if (e.target.checked) startFollow(); else stopFollow();
    });
    box.querySelector('[data-drw="level"]')?.addEventListener('change', paint);
    box.querySelector('[data-drw="q"]')?.addEventListener('input', paint);
    box.querySelector('[data-drw="copy"]').addEventListener('click', () => {
      // 复制的是「当前筛选后的内容」，不是全量 —— 用户看到什么就复制什么
      const text = [...body.querySelectorAll('.remote-drawer-txt')].map(e => e.textContent).join('\n');
      void window.myIDE.clip.copy(text);
    });
    box.querySelector('[data-drw="term"]')?.addEventListener('click', () => {
      if (!termCmd) return;
      close();
      runInTerminal(termCmd, (isLog ? '日志 ' : '输出 ') + name);
    });
    box.querySelector('[data-drw="close"]').addEventListener('click', close);
    box.addEventListener('click', e => { if (e.target === box) close(); });
    document.addEventListener('keydown', onKey);

    document.body.appendChild(box);
    paint();
    if (data.truncated) {
      lines.push('', '（输出已截断，只显示前 512KB）');
      paint();
    }
  }


  function bindOverviewClicks(host) {
    if (host.__ovBound) return;
    host.__ovBound = true;
    host.addEventListener('click', event => {
      // 运维台：分类切换
      const cat = event.target.closest('[data-ops-cat]');
      if (cat) {
        opsCat = cat.dataset.opsCat;
        if (overviewLast) renderOverview(overviewLast);
        return;
      }

      // 告警带点击（2026-10-29）：切到对应分类并自动勾上「只看异常」。
      // 从「看到问题」到「处理问题」一步到位，不用先自己切分类再勾筛选。
      const alertBtn = event.target.closest('[data-alert-cat]');
      if (alertBtn) {
        opsCat = alertBtn.dataset.alertCat;
        const st = listState[opsCat] || (listState[opsCat] = { q: '', sort: '', onlyBad: false });
        st.onlyBad = true;
        if (overviewLast) renderOverview(overviewLast);
        return;
      }

      // 分组头折叠（2026-10-29）：点一下收起/展开该状态组
      const groupHead = event.target.closest('[data-ops-group]');
      if (groupHead) {
        const key = groupHead.dataset.opsGroup;
        collapsedGroups[key] = !collapsedGroups[key];
        if (overviewLast) renderOverview(overviewLast);
        return;
      }

      // 运维台：排序下拉（change 事件不走 click，这里兜底）
      // 只看异常
      const onlyBad = event.target.closest('[data-ops-onlybad]');
      if (onlyBad && event.target.type === 'checkbox') {
        const k = onlyBad.dataset.opsOnlybad;
        listState[k] = listState[k] || { q: '', sort: '', onlyBad: false };
        listState[k].onlyBad = event.target.checked;
        if (overviewLast) renderOverview(overviewLast);
        return;
      }
      // 运维台：表头点击排序（2026-10-28 表格化后，列头就是排序入口）
      const th = event.target.closest('[data-ops-sortcol]');
      if (th) {
        const [cat, colId] = th.dataset.opsSortcol.split(':');
        const st = listState[cat] || (listState[cat] = { q: '', sort: '', onlyBad: false });
        // 映射列到排序键；点同一列再点一次切回默认。
        // rss 列（进程的「内存」，绝对大小）→ rss 排序键；
        // mem 列（进程的「占比」/其它分类的「内存」）→ mem 排序键。
        const map = { name: 'name', cpu: 'cpu', mem: 'mem', rss: 'rss', size: 'mem',
          percent: cat === 'disk' ? 'percent' : 'mem', port: 'name', restarts: 'mem' };
        const key = map[colId] || 'name';
        st.sort = st.sort === key ? '' : key;
        if (cat === opsCat && overviewLast) renderOverview(overviewLast);
        return;
      }

      // 运维台：「更多」展开次要操作
      const more = event.target.closest('[data-ops-more]');
      if (more) {
        event.stopPropagation();
        const key = more.dataset.opsMore;
        const menu = host.querySelector('[data-ops-menu="' + CSS.escape(key) + '"]');
        // 先关掉其它已展开的，保证同时只有一个菜单
        host.querySelectorAll('[data-ops-menu]').forEach(m => { if (m !== menu) m.classList.add('hidden'); });
        if (!menu) return;
        const opening = menu.classList.contains('hidden');
        menu.classList.toggle('hidden');
        // 菜单改用 fixed 定位（2026-10-29 修「⋯ 点了没反应」）。
        //
        // 原来菜单是 position:absolute + right:0;top:100%，定位基准是**整份滚动内容**：
        // 实测第 1 行菜单 top=499（可见），但第 15 行 top=1086、第 30 行 top=1673，
        // 而列表容器底部只有 977 —— 靠下的行菜单全部渲染到列表下方看不见的地方，
        // 用户看到的就是「点了什么都不出现」。
        //
        // 现在按按钮的视口坐标算位置，菜单脱离滚动内容的坐标系；同时做贴边修正，
        // 保证不会超出窗口。
        if (opening) {
          const r = more.getBoundingClientRect();
          menu.style.position = 'fixed';
          menu.style.right = 'auto';
          menu.style.top = '0px';
          menu.style.left = '0px';
          // 必须先在可见状态下量尺寸：hidden 时 offsetWidth 恒为 0，
          // 拿 0 去算贴边会把菜单推到屏幕外（实测踩过）。
          const mw = menu.offsetWidth || 120, mh = menu.offsetHeight || 100;
          const vw = window.innerWidth, vh = window.innerHeight;
          let left = r.right - mw;            // 右对齐按钮，像下拉一样贴着
          let top = r.bottom + 4;
          // 下方放不下就往上翻（贴着按钮上沿）
          if (top + mh > vh - 8) top = r.top - mh - 4;
          // 最后无条件钳到视口内：按钮可能在滚动容器的可视区之外，
          // 此时 r.top 本身就 > vh，往上翻也还是看不见 —— 钳制能保证至少可见。
          left = Math.max(8, Math.min(left, vw - mw - 8));
          top = Math.max(8, Math.min(top, vh - mh - 8));
          menu.style.left = Math.round(left) + 'px';
          menu.style.top = Math.round(top) + 'px';
        }
        return;
      }
      // 点菜单外任意处收起
      if (!event.target.closest('[data-ops-menu]')) {
        host.querySelectorAll('[data-ops-menu]').forEach(m => m.classList.add('hidden'));
      }

      // 运维台：动作按钮
      const act = event.target.closest('[data-ops-run]');
      if (act) { void runOpsAction(act); return; }

      const row = event.target.closest('[data-ov-browse]');
      if (!row) return;
      const dir = row.dataset.ovBrowse;
      mode = 'files'; renderMode();
      void browse('remote', dir).catch(error => MI.toast('打开目录失败：' + error.message, 'err'));
    });
    // 工具行事件（2026-10-28）：搜索输入、排序切换、只看异常
    host.addEventListener('input', event => {
      const box = event.target.closest('[data-ops-search]');
      if (!box) return;
      const k = box.dataset.opsSearch;
      listState[k] = listState[k] || { q: '', sort: '', onlyBad: false };
      listState[k].q = box.value;
      // 原地更新会保留搜索框节点，仅在意外失焦时恢复焦点与光标位置
      const pos = box.selectionStart;
      if (overviewLast) renderOverview(overviewLast);
      const again = host.querySelector('[data-ops-search]');
      if (again && document.activeElement !== again) {
        again.focus(); try { again.setSelectionRange(pos, pos); } catch {}
      }
    });
    host.addEventListener('change', event => {
      const sel = event.target.closest('[data-ops-sort]');
      if (!sel) return;
      const k = sel.dataset.opsSort;
      listState[k] = listState[k] || { q: '', sort: '', onlyBad: false };
      listState[k].sort = sel.value;
      if (overviewLast) renderOverview(overviewLast);
    });
    const onSparkMove = event => {
      const wrap = event.target.closest?.('[data-ov-spark-wrap]');
      if (wrap) updateSparkHover(host, wrap, event.clientX);
      else if (host.__sparkHover) clearSparkHover(host);
    };
    host.addEventListener('pointermove', onSparkMove);
    host.addEventListener('mousemove', onSparkMove);
    host.addEventListener('mouseout', event => {
      const wrap = event.target.closest?.('[data-ov-spark-wrap]');
      if (wrap && (!event.relatedTarget || !wrap.contains(event.relatedTarget))) {
        clearSparkHover(host);
      }
    });
    host.addEventListener('mouseleave', () => clearSparkHover(host));

  }

  // 在终端里投递一条命令。复用已有终端（用户能看输出、能 Ctrl+C 中断），
  // 不另造命令执行通道 —— 这样也符合「远程操作必须可见」这个原则。
  const shellQuote = value => "'" + String(value).replace(/'/g, "'\\''") + "'";
  async function runInTerminal(command, label) {
    if (!connected()) { MI.toast('请先连接服务器', 'err'); return; }
    try {
      mode = 'terminal'; renderMode();
      // 复用当前活动终端；没有就新建一个。
      if (!activeTerm || terminals.get(activeTerm)?.closed) await newTerminal();
      const t = terminals.get(activeTerm);
      if (!t) throw Error('没有可用终端');
      // 新起一行再发，避免和用户正在输入的命令粘在一起。
      await call('input', t.sid, t.id, '\r' + command + '\r');
      t.term?.focus?.();
    } catch (error) {
      MI.toast('执行失败：' + ((error && error.message) || error), 'err');
    }
  }

  async function loadOverview({ silent = false } = {}) {
    if (!connected()) { renderOverview(null); return; }
    const serial = ++overviewSerial;
    const host = q('remote-overview');
    if (!silent && host && !host.querySelector('.remote-ov-grid')) host.innerHTML = '<div class="remote-empty">正在采集…</div>';
    try {
      const result = await call('overview', sid);
      if (serial !== overviewSerial) return;
      renderOverview(result);
    } catch (error) {
      if (serial !== overviewSerial) return;
      if (host) host.innerHTML = '<div class="remote-empty">概览未载入</div>';
      if (!silent) notify('概览采集失败：' + error.message, true);
    }
  }

  function stopOverviewTimer() { if (overviewTimer) { clearInterval(overviewTimer); overviewTimer = null; } }
  // 交互状态探测（2026-10-28）：用户正在操作列表时不要抢刷新。
  // 采用「降频」而不是「暂停」——暂停会让用户以为数据不更新了（方案 §7.2 定为降频）。
  function overviewBusy() {
    const host = document.getElementById('remote-overview');
    if (!host) return false;
    // 有菜单打开、搜索框聚焦、鼠标悬停在列表上、或正在执行写操作
    if (host.querySelector('[data-ops-menu]:not(.hidden)')) return true;
    const ae = document.activeElement;
    if (ae && host.contains(ae) && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) return true;
    if (host.matches(':hover')) return true;
    if (document.querySelector('.remote-drawer, .remote-ops-dlg')) return true;
    return false;
  }
  let overviewTick = 0;
  function startOverviewTimer() {
    stopOverviewTimer();
    // 5 秒一档；交互中降到 20 秒一档（每 4 跳只刷 1 次）
    overviewTimer = setInterval(() => {
      if (document.visibilityState === 'hidden' || !(mode === 'overview' && visible && connected() && !Modal.stack.length)) return;
      overviewTick++;
      if (overviewBusy()) {
        if (overviewTick % 4 !== 0) return;   // 降频：20 秒一次
      }
      void loadOverview({ silent: true });
    }, 5000);
  }

  // 大小格式化统一走 fmtBytes：B/KB/MB/GB/TB 自动进位。
  // 2026-10-29 用户指出「文件过大显示应该转为 G」—— 原来写死 MB，
  // 7 GB 的 /data 会显示成 7162.7 MB，/proc 那种更是夸张到 134217712.1 MB。
  function displaySize(value) { return fmtBytes(value); }
  const fileNames = new Intl.Collator(undefined, { numeric: true });
  function fmtMode(mode) {
    if (!Number.isFinite(mode)) return '—';
    const perm = mode & 0o7777;
    const bits = [0o400, 0o200, 0o100, 0o040, 0o020, 0o010, 0o004, 0o002, 0o001];
    const chars = 'rwxrwxrwx';
    const out = bits.map((b, i) => (perm & b ? chars[i] : '-'));
    if (perm & 0o4000) out[2] = out[2] === 'x' ? 's' : 'S';
    if (perm & 0o2000) out[5] = out[5] === 'x' ? 's' : 'S';
    if (perm & 0o1000) out[8] = out[8] === 'x' ? 't' : 'T';
    return out.join('');
  }
  function mtimeMs(e) {
    const v = Number(e?.mtime);
    if (!Number.isFinite(v) || v <= 0) return 0;
    return v < 1e12 ? v * 1000 : v;
  }
  function fmtMtime(mtime) {
    const ms = mtimeMs({ mtime });
    if (!ms) return '—';
    const d = new Date(ms);
    const pad = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
      + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function fmtEta(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '';
    if (seconds === 0) return '即将完成';
    if (seconds < 60) return '剩余 ' + Math.round(seconds) + ' 秒';
    const m = Math.floor(seconds / 60), s = Math.round(seconds % 60);
    if (m < 60) return '剩余 ' + m + ' 分' + (s ? ' ' + s + ' 秒' : '');
    const h = Math.floor(m / 60), rm = m % 60;
    return '剩余 ' + h + ' 小时' + (rm ? ' ' + rm + ' 分' : '');
  }
  function fileRow(pane, e, top) {
    const isRemote = pane === panes.remote;
    const measured = pane.sizes.get(e.path);
    const sizeText = e.link
      ? '—'
      : e.directory
        ? (measured != null ? displaySize(measured) : '—')
        : displaySize(e.size);
    const sizeTitle = e.link
      ? (e.linkTarget?.directory ? '符号链接 → 目录（可双击进入）' : e.linkTarget === null ? '符号链接：目标不存在（悬空链接）' : '符号链接：不显示大小')
      : e.directory
        ? (measured != null ? displaySize(measured) + '（已计算）' : '点击计算目录大小')
        : '';
    const modeText = fmtMode(e.mode);
    const modeOctal = Number.isFinite(e.mode) ? '0' + (e.mode & 0o7777).toString(8).padStart(3, '0') : '';
    const mtimeText = fmtMtime(e.mtime);
    const ms = mtimeMs(e);
    const mtimeTitle = ms ? new Date(ms).toLocaleString() : '';
    const canCalc = e.directory && !e.link && measured == null;
    const modeCol = isRemote
      ? `<span class="remote-file-mode"${modeOctal ? ' title="' + esc(modeOctal) + '"' : ''}>${esc(modeText)}</span>`
      : '';
    const sizeCol = canCalc
      ? `<span class="remote-file-size-wrap is-calc"><small class="remote-file-size" data-calc-trigger="${esc(e.path)}" title="点击计算目录大小">—</small><button type="button" class="remote-file-calc" data-calc="${esc(e.path)}" title="算大小：递归统计这个目录的占用，目录越大越慢">算大小</button></span>`
      : `<span class="remote-file-size-wrap"><small class="remote-file-size"${sizeTitle ? ' title="' + esc(sizeTitle) + '"' : ''}>${esc(sizeText)}</small></span>`;
    // 行本身是 div 而不是 button：里面要放行内按钮，button 套 button 会被 HTML
    // 解析器直接拆开（外层提前闭合），整行结构就散了。
    return `<div class="remote-file${pane.selected.has(e.path) ? ' selected' : ''}" role="option" aria-selected="${pane.selected.has(e.path) ? 'true' : 'false'}" tabindex="-1" data-path="${esc(e.path)}" data-dir="${e.directory ? '1' : '0'}" draggable="true" title="${esc(e.path)}"${top === undefined ? '' : ' style="top:' + top + 'px"'}><span class="remote-file-icon">${icons[e.directory ? 'folder' : 'file']}</span><span class="remote-file-name">${esc(e.name)}${e.link ? ' ↗' : ''}</span>${modeCol}<span class="remote-file-mtime"${mtimeTitle ? ' title="' + esc(mtimeTitle) + '"' : ''}>${esc(mtimeText)}</span>${sizeCol}</div>`;
  }
  // 只重画一行：算完单个大小不能整表重绘 —— renderPane 会把 scrollTop 归零，
  // 用户在大目录里点第 300 行会瞬间跳回顶部。
  function repaintRow(side, path) {
    const pane = panes[side], root = q('remote-' + side + '-pane');
    const entry = pane.byPath?.get(path);
    if (!root || !entry) return;
    const row = [...root.querySelectorAll('[data-path]')].find(r => r.dataset.path === path);
    if (!row) return;   // 虚拟列表里不在视口内：滚到时 paintFiles 会按新缓存重画
    const top = pane.virtual ? parseFloat(row.style.top) : undefined;
    const box = document.createElement('div');
    box.innerHTML = fileRow(pane, entry, top);
    row.replaceWith(box.firstElementChild);
  }
  function paintFiles(side) {
    const pane = panes[side], root = q('remote-' + side + '-pane'), list = root.querySelector('.remote-file-list');
    if (!pane.virtual || !pane.window) return;
    const rowHeight = (parseFloat(getComputedStyle(list).fontSize) || 13) * 2.6;
    const start = Math.max(0, Math.floor(list.scrollTop / rowHeight) - 5), end = Math.min(pane.ordered.length, Math.ceil((list.scrollTop + list.clientHeight) / rowHeight) + 5);
    const key = start + ':' + end + ':' + rowHeight; if (pane.paintKey === key) return;
    pane.paintKey = key; pane.rowHeight = rowHeight;
    const focused = list.contains(document.activeElement) && document.activeElement.closest('[data-path]')?.dataset.path;
    pane.window.style.height = pane.ordered.length * rowHeight + 'px';
    // 大目录只创建视口及前后5行，保留全部路径和选择状态；滚动到末尾仍能访问每个文件。
    pane.window.innerHTML = pane.ordered.slice(start, end).map((e, i) => fileRow(pane, e, (start + i) * rowHeight)).join('');
    if (focused) ([...list.querySelectorAll('[data-path]')].find(row => row.dataset.path === focused) || list).focus({ preventScroll: true });
  }
  function requestFilePaint(side) {
    const pane = panes[side]; if (pane.frame) return;
    pane.frame = requestAnimationFrame(() => { pane.frame = 0; paintFiles(side); });
  }
  function sortFileEntries(pane) {
    const sort = pane.sort || { key: 'name', dir: 'asc' };
    const sign = sort.dir === 'desc' ? -1 : 1;
    return [...pane.entries].sort((a, b) => {
      const dirDiff = Number(b.directory) - Number(a.directory);
      if (dirDiff) return dirDiff;
      if (sort.key === 'size') {
        const sa = a.link ? -1 : a.directory ? (pane.sizes.get(a.path) ?? -1) : (Number(a.size) || 0);
        const sb = b.link ? -1 : b.directory ? (pane.sizes.get(b.path) ?? -1) : (Number(b.size) || 0);
        if (sa !== sb) return (sa - sb) * sign;
      } else if (sort.key === 'mtime') {
        const ma = mtimeMs(a), mb = mtimeMs(b);
        if (ma !== mb) return (ma - mb) * sign;
      } else {
        const cmp = fileNames.compare(a.name, b.name);
        if (cmp) return cmp * sign;
      }
      return fileNames.compare(a.name, b.name);
    });
  }
  function renderPane(side) {
    const pane = panes[side], root = q('remote-' + side + '-pane'); if (!root) return;
    root.querySelector('input').value = pane.path;
    const sort = pane.sort || { key: 'name', dir: 'asc' };
    pane.ordered = sortFileEntries(pane);
    pane.byPath = new Map(pane.entries.map(e => [e.path, e])); pane.virtual = pane.entries.length > 200; pane.paintKey = null;
    for (const colBtn of root.querySelectorAll('.remote-col-btn[data-sort]')) {
      const on = colBtn.dataset.sort === sort.key;
      colBtn.classList.toggle('is-active', on);
      colBtn.setAttribute('aria-sort', on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
      const ind = colBtn.querySelector('.remote-sort-ind');
      if (ind) ind.textContent = on ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : '';
    }
    const list = root.querySelector('.remote-file-list'); list.scrollTop = 0; list.tabIndex = pane.virtual ? 0 : -1;
    if (pane.virtual) { list.innerHTML = '<div class="remote-file-window"></div>'; pane.window = list.firstElementChild; paintFiles(side); }
    else {
      pane.window = null;
      if (pane.ordered.length) {
        list.innerHTML = pane.ordered.map(e => fileRow(pane, e)).join('');
      } else if (side === 'remote' && !connected()) {
        const profile = profiles.find(p => p.id === selected);
        list.innerHTML = profile
          ? `<div class="remote-empty remote-file-empty">${icons.server}<strong>${esc(profile.name)}</strong><span>${esc(profile.username)}@${esc(profile.host)}:${profile.port}</span><button type="button" class="vt-btn remote-primary" data-file-connect="connect"${connecting ? ' disabled' : ''}>${connecting ? '正在连接…' : '连接 ' + esc(profile.name)}</button></div>`
          : `<div class="remote-empty remote-file-empty">${icons.server}<strong>还没有配置远程服务器</strong><span>添加服务器后即可浏览并传输远程文件</span><button type="button" class="vt-btn remote-primary" data-file-connect="add">新建服务器</button></div>`;
      } else {
        list.innerHTML = '<div class="remote-empty">此目录没有文件。</div>';
      }
    }
    root.querySelector('.remote-file-status').textContent = formatFileStatus(pane); controls();
  }
  async function browse(side, target) {
    const pane = panes[side], serial = ++pane.serial, requestedSession = sid;
    const root = q('remote-' + side + '-pane'); root.querySelector('.remote-file-status').textContent = '正在读取…';
    try {
      const result = side === 'local' ? await call('localList', target) : await call('list', requestedSession, target);
      if (serial !== pane.serial || side === 'remote' && requestedSession !== sid) return;
      pane.path = result.path; pane.entries = result.entries; pane.selected.clear(); pane.anchor = null;
      if (side === 'remote') pane.searchDir = result.path;
      renderPane(side);
    } catch (error) { if (serial !== pane.serial) return; root.querySelector('.remote-file-status').textContent = ''; throw error; }
  }
  const parent = (side, target) => { if (side === 'remote') return target.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/'; const value = target.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, ''); return /^[A-Za-z]:$/.test(value) ? value + '\\' : value || target; };
  const joined = (side, dir, name) => dir.replace(/[\\/]+$/, '') + (side === 'remote' ? '/' : '\\') + name;
  function askTransferConflict(conflicts) {
    return new Promise(resolve => {
      const box = document.createElement('div');
      box.className = 'remote-form remote-conflict-dlg';
      box.dataset.selfEsc = '1';
      const shown = conflicts.slice(0, 8);
      const extra = conflicts.length - shown.length;
      box.innerHTML = `<div class="m-head">目标文件已存在<button type="button" class="x" data-cf="cancel" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>`
        + `<div class="m-body"><p class="remote-conflict-msg">以下 ${conflicts.length} 个目标文件已存在，请选择处理方式：</p>`
        + `<div class="remote-conflict-list">${shown.map(p => `<div class="remote-conflict-item" title="${esc(p)}">${esc(p)}</div>`).join('')}${extra > 0 ? `<div class="remote-conflict-more">及另外 ${extra} 个文件</div>` : ''}</div>`
        + `<div class="m-foot"><button type="button" class="tb-btn" data-cf="cancel">取消</button><span class="spacer"></span><button type="button" class="tb-btn" data-cf="skip">跳过冲突</button><button type="button" class="tb-btn m-ok" data-cf="overwrite">覆盖全部</button></div></div>`;
      Modal.show(box);
      let settled = false;
      const finish = value => { if (settled) return; settled = true; closeModal(box); resolve(value); };
      box.onModalHide = () => { if (!settled) { settled = true; resolve(null); } };
      box.addEventListener('click', ev => {
        const btn = ev.target.closest('[data-cf]');
        if (btn) finish(btn.dataset.cf === 'cancel' ? null : btn.dataset.cf);
      });
      box.addEventListener('keydown', ev => { if (ev.key === 'Escape') { ev.stopPropagation(); finish(null); } });
    });
  }
  async function enqueue(direction, sources) {
    if (!connected()) throw Error('请先连接服务器'); if (!sources.length) throw Error('请先选择文件');
    const target = panes[direction === 'upload' ? 'remote' : 'local'].path, requestedSession = sid;
    let result = await call('enqueue', requestedSession, direction, sources, target, false);
    if (result.conflicts?.length) {
      const strategy = await askTransferConflict(result.conflicts);
      if (!strategy) return;
      result = await call('enqueue', requestedSession, direction, sources, target, { conflictStrategy: strategy });
    }
    if (result.filtered?.length) notify('已自动过滤 ' + result.filtered.length + ' 个绿盾密文文件', true);
    if (result.skipped?.length) notify('已跳过 ' + result.skipped.length + ' 个冲突文件' + (result.jobs.length ? '，其余 ' + result.jobs.length + ' 项加入队列' : ''), false);
    if (result.jobs.length) {
      for (const job of result.jobs) jobs.set(job.id, job);
      renderJobs();
      openTransfersPopover(true);
    } else if (result.directories?.length) {
      notify('已创建 ' + result.directories.length + ' 个目录', false);
      void browse(direction === 'upload' ? 'remote' : 'local', target).catch(() => {});
    }
  }
  /**
   * 算**一项**的大小，返回字节数；算不出来返回 null。
   *
   * 本地走 localSize（主进程递归），远程走白名单动作 disk.size（`du -sxb`，只读）。
   * ⚠ 空输出必须判成 null 而不是 0：远程对 procfs/sysfs 这类虚拟文件系统故意
   * 什么都不输出（那里 du 拿到的是 /proc/kcore 这种伪文件的名义大小，实测
   * 134217712 MB），Number('') === 0 会把它当成「0 字节」缓存下来。
   */
  async function sizeOf(side, path) {
    if (side === 'local') {
      const result = await call('localSize', path);
      const bytes = result?.data?.bytes;
      return Number.isFinite(bytes) ? bytes : null;
    }
    const out = await call('op', sid, 'disk.size', { path });
    const text = String(out?.stdout || '').trim();
    if (!text) return null;
    const bytes = Number(text);
    return Number.isFinite(bytes) && bytes >= 0 ? bytes : null;
  }

  // 行内「算大小」：只算这一项，算完只重画这一行。
  // 按钮自身进入「计算中…」状态，用户能看出点的是哪一项、还在跑。
  async function measureOne(side, entry, button) {
    const pane = panes[side];
    const status = q('remote-' + side + '-pane')?.querySelector('.remote-file-status');
    const wrap = button?.closest('.remote-file-size-wrap');
    const busy = on => {
      if (wrap) wrap.classList.toggle('is-busy', on);
      if (!button) return;
      button.disabled = on;
      button.setAttribute('aria-busy', String(on));
      button.textContent = on ? '计算中…' : '算大小';
    };
    busy(true);
    if (status) status.textContent = '正在计算 ' + entry.name + ' 的大小…';
    try {
      const bytes = await sizeOf(side, entry.path);
      if (bytes == null) notify('算不出 ' + entry.name + ' 的大小（无权限，或不是真实文件系统）', true);
      else { pane.sizes.set(entry.path, bytes); notify(entry.name + '：' + displaySize(bytes)); }
      // 重画这一行会换掉按钮节点，busy(false) 作用在已脱离文档的旧节点上无副作用。
      busy(false);
      repaintRow(side, entry.path);
    } catch (error) {
      notify('计算大小失败：' + error.message, true);
      busy(false);
    } finally {
      if (status) status.textContent = formatFileStatus(pane);
    }
  }

  /**
   * 算当前目录下每一项的大小（工具栏「算大小」）。
   *
   * 为什么是「按需」而不是自动：远程目录的大小必须递归 `du`，不能像本地那样
   * 从 dirent 直接拿到。进目录就自动算的话，大目录（node_modules、.git）会让
   * 每次切目录都卡几秒。所以做成显式按钮 —— 只想看某一项就用行内的「算大小」。
   *
   * 实现要点：远程**逐项**走白名单动作（渲染层拿不到裸 exec，只有白名单这一条路，
   * 这是安全边界），所以这里做并发限流：一次 4 个，既压得住延迟也不会打满 SSH 通道。
   * 结果缓存在 pane.sizes 里（按路径），刷新目录不会丢，避免重复算。
   */
  async function measurePane(side, pane) {
    // 只算目录：文件的大小 dirent 里本来就有（fileRow 直接显示 e.size），
    // 再对每个文件跑一次 du 是纯浪费 —— 100 个文件的目录要多发 100 条 SSH 往返。
    const items = pane.entries.filter(e => e.directory && !e.link);
    if (!items.length) { notify('这个目录是空的', true); return; }
    const root = q('remote-' + side + '-pane');
    const status = root.querySelector('.remote-file-status');
    const list = root.querySelector('.remote-file-list');
    // renderPane 会把 scrollTop 归零：批量算完在大目录里点一下就被弹回顶部，
    // 用户还得重新滚回来找刚才看的那一项。记下来再还回去。
    const keepScroll = list ? list.scrollTop : 0;
    root.dataset.measuring = '1';
    if (status) status.textContent = '正在计算 ' + items.length + ' 项的大小…';
    try {
      if (side === 'local') {
        // 本地：走主进程递归统计（大目录遍历放渲染进程会卡界面）
        const result = await call('localSizes', pane.path);
        for (const [p, bytes] of Object.entries(result?.data || {})) pane.sizes.set(p, bytes);
        if (result?.truncated) notify('目录过大，已计算部分结果', true);
      } else {
        const queue = items.slice();
        const worker = async () => {
          while (queue.length) {
            const entry = queue.shift();
            try {
              const bytes = await sizeOf(side, entry.path);
              if (bytes != null) pane.sizes.set(entry.path, bytes);
            } catch { /* 无权限的单项目跳过，不影响其它项 */ }
            if (status) status.textContent = '正在计算… ' + (items.length - queue.length) + '/' + items.length;
          }
        };
        await Promise.all(Array.from({ length: 4 }, worker));
      }
      renderPane(side);
      // renderPane 重置了 scrollTop；批量算完把它还回去，别把用户弹回顶部。
      if (list && keepScroll) { list.scrollTop = keepScroll; paintFiles(side); }
      const missing = items.filter(e => !pane.sizes.has(e.path)).length;
      notify('已计算 ' + (items.length - missing) + ' 项大小' + (missing ? '（' + missing + ' 项无权限或失败）' : ''), missing > 0);
    } catch (error) {
      notify('计算大小失败：' + error.message, true);
    } finally {
      delete root.dataset.measuring;
      if (status) status.textContent = formatFileStatus(pane);
    }
  }

  async function renameSelected(side) {
    const pane = panes[side];
    if (pane.selected.size !== 1) throw Error('请选择一个项目');
    const target = [...pane.selected][0];
    const name = await Modal.prompt('重命名', '新名称', pane.byPath.get(target)?.name);
    if (!name) return;
    if (side === 'local') await call('localRename', target, name);
    else await call('rename', sid, target, name);
    await browse(side, pane.path);
  }

  async function removeSelected(side) {
    const pane = panes[side];
    if (!pane.selected.size) throw Error('请选择要删除的项目');
    const paths = [...pane.selected];
    const summary = side === 'local'
      ? await call('localRemoveSummary', paths)
      : await call('removeSummary', sid, paths);
    const targets = paths.map(p => ({ name: p, title: p, isDir: !!pane.byPath.get(p)?.directory }));
    const parts = [];
    if (summary?.directories) parts.push(summary.directories + ' 个目录');
    if (summary?.files) parts.push(summary.files + ' 个文件');
    if (summary?.links) parts.push(summary.links + ' 个符号链接');
    const countText = parts.length ? parts.join('、') : paths.length + ' 项';
    const sizeText = summary?.bytes ? '（共约 ' + displaySize(summary.bytes) + '）' : '';
    const truncText = summary?.truncated ? '（目录较大，统计已截断）' : '';
    const detail = summary?.directories > 0
      ? `即将递归删除 ${countText}${sizeText}${truncText}，目录内的所有子项也将一并永久移除。`
      : `即将永久删除 ${countText}${sizeText}。`;
    const ok = await Modal.confirm('确认删除', esc(detail), {
      targets,
      warn: summary?.directories > 0 ? '非空目录将被递归永久删除，不可撤销' : '删除后不可撤销',
      okText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    if (side === 'local') await call('localRemoveRecursive', paths);
    else await call('removeRecursive', sid, paths);
    await browse(side, pane.path);
  }

  async function openChmodModal(targets) {
    if (!connected()) throw Error('请先连接服务器');
    if (!targets || !targets.length) throw Error('请选择要修改权限的项目');
    const first = panes.remote.byPath?.get(targets[0]);
    const initial = Number.isFinite(first?.mode) ? (first.mode & 0o7777) : 0o644;
    const initialStr = initial > 0o777
      ? initial.toString(8).padStart(4, '0')
      : '0' + initial.toString(8).padStart(3, '0');

    const box = document.createElement('div');
    box.className = 'remote-form remote-chmod-dlg';
    box.dataset.selfEsc = '1';
    const targetLabel = targets.length === 1 ? targets[0] : `已选 ${targets.length} 个项目`;
    const rows = [
      { label: '所有者 (User)', bits: [['r', 0o400], ['w', 0o200], ['x', 0o100]] },
      { label: '所属组 (Group)', bits: [['r', 0o040], ['w', 0o020], ['x', 0o010]] },
      { label: '其他人 (Other)', bits: [['r', 0o004], ['w', 0o002], ['x', 0o001]] },
    ];
    box.innerHTML = `<div class="m-head">权限设置 (chmod)<button type="button" class="x" data-ch="close" aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>`
      + `<form class="m-body">`
      + `<div class="remote-chmod-target" title="${esc(targets.join('\n'))}">${esc(targetLabel)}</div>`
      + `<div class="remote-chmod-top"><label>八进制权限<input type="text" name="octal" class="remote-chmod-octal" maxlength="4" value="${esc(initialStr)}" autocomplete="off" spellcheck="false"></label><div class="remote-chmod-preview-wrap"><span>字符表示</span><code class="remote-chmod-rwx">${esc(fmtMode(initial))}</code></div></div>`
      + `<div class="remote-chmod-grid">${rows.map(r => `<div class="remote-chmod-row"><span class="remote-chmod-role">${esc(r.label)}</span>${r.bits.map(([k, bit]) => `<label class="remote-chmod-bit"><input type="checkbox" data-bit="${bit}"${(initial & bit) ? ' checked' : ''}><span>${k}</span></label>`).join('')}</div>`).join('')}</div>`
      + `<div class="remote-form-error" role="status"></div>`
      + `<div class="m-foot"><span class="spacer"></span><button type="button" class="tb-btn" data-ch="close">取消</button><button type="submit" class="tb-btn m-ok">应用权限</button></div>`
      + `</form>`;
    Modal.show(box);

    const octalInput = box.querySelector('input[name="octal"]');
    const rwxEl = box.querySelector('.remote-chmod-rwx');
    const errEl = box.querySelector('.remote-form-error');
    const checkboxes = [...box.querySelectorAll('input[data-bit]')];
    let specialBits = initial & 0o7000;
    let busy = false;

    const syncFromCheckboxes = () => {
      let perm9 = 0;
      for (const cb of checkboxes) if (cb.checked) perm9 |= Number(cb.dataset.bit);
      const total = specialBits | perm9;
      octalInput.value = specialBits
        ? total.toString(8).padStart(4, '0')
        : '0' + perm9.toString(8).padStart(3, '0');
      rwxEl.textContent = fmtMode(total);
      errEl.textContent = '';
    };
    const syncFromOctal = () => {
      const val = octalInput.value.trim();
      if (!/^[0-7]{3,4}$/.test(val)) {
        errEl.textContent = '请输入 3~4 位八进制权限（如 644 或 0755）';
        rwxEl.textContent = '—';
        return null;
      }
      const n = parseInt(val, 8);
      specialBits = n & 0o7000;
      for (const cb of checkboxes) cb.checked = (n & Number(cb.dataset.bit)) !== 0;
      rwxEl.textContent = fmtMode(n);
      errEl.textContent = '';
      return val;
    };

    for (const cb of checkboxes) cb.onchange = syncFromCheckboxes;
    octalInput.oninput = syncFromOctal;

    const close = () => { if (!busy) closeModal(box); };
    box.addEventListener('click', ev => { if (ev.target.closest('[data-ch="close"]')) close(); });
    box.addEventListener('keydown', ev => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } });
    box.querySelector('form').onsubmit = async ev => {
      ev.preventDefault();
      if (busy) return;
      const valid = syncFromOctal();
      if (!valid) return;
      busy = true;
      box.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        for (const t of targets) await call('chmod', sid, t, valid);
        closeModal(box);
        await browse('remote', panes.remote.path);
        notify('已将 ' + targets.length + ' 项权限设为 ' + valid);
      } catch (error) {
        if (box.isConnected) errEl.textContent = error.message;
      } finally {
        busy = false;
        if (box.isConnected) box.querySelectorAll('button').forEach(b => { b.disabled = false; });
      }
    };
    octalInput.focus();
    octalInput.select();
  }

  function clearRemoteSearch() {
    const root = q('remote-remote-pane');
    if (!root) return;
    const resBox = root.querySelector('[data-search-results]');
    if (resBox) {
      resBox.innerHTML = '';
      resBox.classList.add('hidden');
    }
  }

  function openRemoteSearch(dir) {
    if (!connected()) { notify('请先连接服务器', true); return; }
    const root = q('remote-remote-pane');
    const bar = root?.querySelector('[data-search-bar]');
    if (!bar) return;
    panes.remote.searchDir = dir || panes.remote.path || '/';
    bar.classList.remove('hidden');
    const input = bar.querySelector('[data-search-query]');
    if (input) {
      input.title = '搜索目录：' + panes.remote.searchDir;
      input.focus();
      input.select();
    }
  }

  async function runRemoteSearch() {
    if (!connected()) throw Error('请先连接服务器');
    const root = q('remote-remote-pane');
    const bar = root?.querySelector('[data-search-bar]');
    const resBox = root?.querySelector('[data-search-results]');
    if (!bar || !resBox) return;
    const searchMode = bar.querySelector('[data-search-mode]')?.value || 'name';
    const query = String(bar.querySelector('[data-search-query]')?.value || '').trim();
    if (!query) throw Error('请输入搜索关键词');
    const targetDir = panes.remote.searchDir || panes.remote.path || '/';
    resBox.classList.remove('hidden');
    resBox.innerHTML = `<div class="remote-search-head"><span>正在搜索 ${esc(targetDir)}…</span></div>`;
    const result = await call('searchRemote', sid, targetDir, { mode: searchMode, query });
    const items = result?.items || [];
    const head = `<div class="remote-search-head"><span>在 ${esc(result.dir)} 中找到 ${items.length} 条结果${result.truncated ? '（已达上限，仅显示前 200 条）' : ''}</span><button type="button" class="vt-btn" data-search-clear>清空</button></div>`;
    const rows = items.length
      ? items.map(it => {
          const ic = icons[it.directory ? 'folder' : 'file'];
          const lineTag = it.line ? `:${it.line}` : '';
          const snippet = it.text ? `<div class="remote-search-snippet">${esc(it.text)}</div>` : '';
          return `<div class="remote-search-item">`
            + `<button type="button" class="remote-search-open" data-search-open="${esc(it.path)}" data-search-dir="${it.directory ? '1' : '0'}" data-search-line="${it.line || ''}" title="${esc(it.path)}">`
            + `<span class="remote-file-icon">${ic}</span>`
            + `<span class="remote-search-main"><strong>${esc(it.name)}${esc(lineTag)}</strong><small>${esc(it.path)}</small>${snippet}</span>`
            + `</button>`
            + `<button type="button" class="vt-btn remote-search-loc" data-search-locate="${esc(it.path)}" data-search-dir="${it.directory ? '1' : '0'}" title="在文件列表定位">定位</button>`
            + `</div>`;
        }).join('')
      : '<div class="remote-search-empty">未找到匹配结果</div>';
    resBox.innerHTML = head + `<div class="remote-search-list">${rows}</div>`;
    controls();
  }

  function installFiles() {
    q('remote-files').innerHTML = ['local', 'remote'].map(side => {
      const isRemote = side === 'remote';
      const searchBtn = isRemote
        ? `<button type="button" class="vt-btn remote-pane-ic" data-action="search" title="按文件名或内容搜索远程目录" aria-label="搜索远程文件">${icons.search}</button>`
        : '';
      const searchHtml = isRemote
        ? `<div class="remote-search-bar hidden" data-search-bar><select class="remote-search-mode" data-search-mode aria-label="检索方式"><option value="name">文件名</option><option value="content">内容</option></select><input class="remote-search-input" type="search" data-search-query placeholder="输入文件名关键字（如 *.conf）…" autocomplete="off" spellcheck="false" aria-label="远程搜索关键词"><button type="button" class="vt-btn" data-search-run>检索</button><button type="button" class="vt-btn" data-search-close title="关闭搜索">关闭</button></div><div class="remote-search-results hidden" data-search-results></div>`
        : '';
      return `<section id="remote-${side}-pane" class="remote-file-pane" data-side="${side}">`
        + `<div class="remote-pane-bar">`
        + `<span class="remote-pane-tag">${isRemote ? '远程' : '本地'}</span>`
        + `<form class="remote-path-bar"><button type="button" class="vt-btn remote-path-ic" data-action="up" title="上级目录 (Backspace)" aria-label="上级目录">${icons.up}</button><input aria-label="${isRemote ? '远程路径' : '本地路径'}" autocomplete="off" spellcheck="false"><button type="button" class="vt-btn remote-path-ic" data-action="refresh" title="刷新 (F5)" aria-label="刷新">${icons.refresh}</button></form>`
        + `<button type="button" class="vt-btn remote-transfer-action" data-action="${isRemote ? 'download' : 'upload'}" title="${isRemote ? '下载选中项到本地' : '上传选中项到远程'}">${icons[isRemote ? 'download' : 'upload']}<span>${isRemote ? '下载' : '上传'}</span></button>`
        + `<button type="button" class="vt-btn remote-pane-ic" data-action="mkdir" title="新建目录" aria-label="新建目录">${icons.newDir}</button>`
        + searchBtn
        + `<button type="button" class="vt-btn remote-pane-ic" data-action="more" title="更多操作" aria-label="更多操作" aria-haspopup="menu" aria-expanded="false">${icons.more}</button>`
        + `</div>`
        + searchHtml
        + `<div class="remote-file-columns"><button type="button" class="remote-col-btn remote-col-name" data-sort="name">名称<span class="remote-sort-ind"></span></button>${isRemote ? '<span class="remote-col-label remote-file-mode">权限</span>' : ''}<button type="button" class="remote-col-btn remote-col-mtime" data-sort="mtime">修改时间<span class="remote-sort-ind"></span></button><button type="button" class="remote-col-btn remote-col-size" data-sort="size">大小<span class="remote-sort-ind"></span></button></div>`
        + `<div class="remote-file-list" role="listbox" aria-label="${isRemote ? '远程文件' : '本地文件'}"></div>`
        + `<div class="remote-file-status" role="status"></div>`
        + `</section>`;
    }).join('');
    for (const side of ['local', 'remote']) {
      const root = q('remote-' + side + '-pane'), pane = panes[side];
      const list = root.querySelector('.remote-file-list'); list.onscroll = () => requestFilePaint(side);
      if (window.ResizeObserver) new ResizeObserver(() => requestFilePaint(side)).observe(list);
      root.onkeydown = attempt(async event => {
        if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
        if (event.key === 'F5') {
          event.preventDefault(); event.stopPropagation();
          if (side === 'local' || connected()) await browse(side, pane.path);
          return;
        }
        if (event.key === 'Backspace') {
          event.preventDefault(); event.stopPropagation();
          if (side === 'local' || connected()) await browse(side, parent(side, pane.path));
          return;
        }
        if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'a') {
          event.preventDefault(); event.stopPropagation();
          pane.selected.clear();
          for (const e of pane.ordered || pane.entries) pane.selected.add(e.path);
          pane.anchor = (pane.ordered || pane.entries)[0]?.path || null;
          paintSelection(side);
          return;
        }
        if (event.key === 'F2') {
          event.preventDefault(); event.stopPropagation();
          if (side === 'local' || connected()) await renameSelected(side);
          return;
        }
        if (event.key === 'Delete') {
          event.preventDefault(); event.stopPropagation();
          if (side === 'local' || connected()) await removeSelected(side);
          return;
        }
        if (event.target !== list && !event.target.closest('[data-path]')) return;
        const path = event.target.closest('[data-path]')?.dataset.path || [...pane.selected].at(-1), index = pane.ordered.findIndex(e => e.path === path);
        if (event.key === 'Enter') {
          const entry = pane.byPath.get(path);
          if (entry?.directory) { event.preventDefault(); event.stopPropagation(); await browse(side, entry.path); }
          else if (entry) { event.preventDefault(); event.stopPropagation(); await editEntry(side, entry); }
          return;
        }
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? pane.ordered.length - 1 : event.key === 'ArrowDown' ? index + 1 : event.key === 'ArrowUp' ? index - 1 : -1;
        if (next < 0 || next >= pane.ordered.length || !['Home', 'End', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation(); const entry = pane.ordered[next];
        if (pane.virtual) { const offset = next * pane.rowHeight; if (offset < list.scrollTop) list.scrollTop = offset; else if (offset + pane.rowHeight > list.scrollTop + list.clientHeight) list.scrollTop = offset + pane.rowHeight - list.clientHeight; paintFiles(side); }
        const row = [...list.querySelectorAll('[data-path]')].find(r => r.dataset.path === entry.path); row?.focus({ preventScroll: pane.virtual }); row?.click();
      });
      root.querySelector('form').onsubmit = attempt(async event => { event.preventDefault(); await browse(side, root.querySelector('input').value); });
      if (side === 'remote') {
        const searchModeEl = root.querySelector('[data-search-mode]');
        const searchInputEl = root.querySelector('[data-search-query]');
        if (searchModeEl && searchInputEl) {
          searchModeEl.onchange = () => {
            searchInputEl.placeholder = searchModeEl.value === 'content'
              ? '输入文件内容关键字（grep -rnI）…'
              : '输入文件名关键字（如 *.conf）…';
          };
          searchInputEl.onkeydown = attempt(async ev => {
            if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); await runRemoteSearch(); }
            else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); root.querySelector('[data-search-bar]')?.classList.add('hidden'); clearRemoteSearch(); }
          });
        }
      }
      // 右键：就地操作某个文件（编辑 / 上传下载 / 重命名 / 删除 / 复制路径）。
      // 先把它选中再弹菜单 —— 否则会出现「右键 A、删掉 B」这种最糟糕的误操作。
      root.addEventListener('contextmenu', event => {
        const row = event.target.closest('[data-path]');
        event.preventDefault(); event.stopPropagation();
        if (row && !pane.selected.has(row.dataset.path)) {
          pane.selected.clear(); pane.selected.add(row.dataset.path);
          pane.anchor = row.dataset.path;
          paintSelection(side);
        }
        openFileMenu(side, event);
      });
      // 双击：目录进入，文件打开（远程进入多标签编辑工作区）。
      root.addEventListener('dblclick', attempt(async event => {
        const row = event.target.closest('[data-path]'); if (!row) return;
        const entry = pane.byPath.get(row.dataset.path); if (!entry) return;
        event.preventDefault(); event.stopPropagation();
        // 指向目录的符号链接也能进入（2026-11-04）。主进程 list() 已对链接补过一次
        // stat，`entry.directory` 对"链接指向目录"也是 true，这里直接用即可。
        if (entry.directory) { await browse(side, entry.path); return; }
        await editEntry(side, entry);
      }));
      root.onclick = attempt(async event => {
        const sortBtn = event.target.closest('[data-sort]');
        if (sortBtn) {
          const key = sortBtn.dataset.sort;
          const prev = pane.sort || { key: 'name', dir: 'asc' };
          const nextDir = prev.key === key ? (prev.dir === 'asc' ? 'desc' : 'asc') : (key === 'name' ? 'asc' : 'desc');
          pane.sort = { key, dir: nextDir };
          renderPane(side);
          return;
        }
        if (event.target.closest('[data-search-run]')) { await runRemoteSearch(); return; }
        if (event.target.closest('[data-search-close]')) { root.querySelector('[data-search-bar]')?.classList.add('hidden'); clearRemoteSearch(); return; }
        if (event.target.closest('[data-search-clear]')) { clearRemoteSearch(); return; }
        const locateBtn = event.target.closest('[data-search-locate]');
        if (locateBtn) {
          const targetPath = locateBtn.dataset.searchLocate;
          const isDir = locateBtn.dataset.searchDir === '1';
          if (isDir) await browse('remote', targetPath);
          else {
            await browse('remote', parent('remote', targetPath));
            panes.remote.selected.clear();
            panes.remote.selected.add(targetPath);
            panes.remote.anchor = targetPath;
            paintSelection('remote');
            const targetRow = [...root.querySelectorAll('[data-path]')].find(r => r.dataset.path === targetPath);
            targetRow?.scrollIntoView?.({ block: 'nearest' });
          }
          return;
        }
        const openBtn = event.target.closest('[data-search-open]');
        if (openBtn) {
          const targetPath = openBtn.dataset.searchOpen;
          const isDir = openBtn.dataset.searchDir === '1';
          const line = openBtn.dataset.searchLine ? Number(openBtn.dataset.searchLine) : undefined;
          if (isDir) await browse('remote', targetPath);
          else await editEntry('remote', { name: targetPath.split('/').pop(), path: targetPath, directory: false }, line);
          return;
        }
        const fileConnect = event.target.closest('[data-file-connect]');
        if (fileConnect) {
          if (fileConnect.dataset.fileConnect === 'add') q('remote-add')?.click();
          else await connect();
          return;
        }
        // 行内「算大小」或「—」点击在行内部：必须比行点击先判，否则点它只会把行选中。
        const calc = event.target.closest('[data-calc]');
        const calcTrig = !calc && event.target.closest('[data-calc-trigger]');
        if (calc || calcTrig) {
          event.preventDefault(); event.stopPropagation();
          const rowEl = (calc || calcTrig).closest('[data-path]');
          const targetPath = calc ? calc.dataset.calc : calcTrig.dataset.calcTrigger;
          const entry = pane.byPath.get(targetPath);
          const btnEl = calc || rowEl?.querySelector('[data-calc]');
          if (entry && !btnEl?.disabled) await measureOne(side, entry, btnEl);
          return;
        }
        const row = event.target.closest('[data-path]');
        if (row) {
          // Shift+点击 = 范围多选（与文件树一致；原来只有 Ctrl 点选，选 30 个文件要按 30 次）。
          // 锚点是上一次普通/Ctrl 点击的行。
          const path = row.dataset.path;
          if (event.shiftKey && pane.anchor && pane.anchor !== path) {
            const ordered = pane.ordered || pane.entries;
            const a = ordered.findIndex(e => e.path === pane.anchor), b = ordered.findIndex(e => e.path === path);
            if (a >= 0 && b >= 0) {
              if (!event.ctrlKey && !event.metaKey) pane.selected.clear();
              const [lo, hi] = a <= b ? [a, b] : [b, a];
              for (let i = lo; i <= hi; i++) pane.selected.add(ordered[i].path);
              paintSelection(side);
              row.focus({ preventScroll: true });
              return;
            }
          }
          if (!event.ctrlKey && !event.metaKey) pane.selected.clear();
          if (pane.selected.has(path)) pane.selected.delete(path); else pane.selected.add(path);
          pane.anchor = path;
          paintSelection(side);
          row.focus({ preventScroll: true });
          return;
        }
        const actionBtn = event.target.closest('[data-action]');
        const action = actionBtn?.dataset.action; if (!action) return;
        if (action === 'more') { event.stopPropagation(); openPaneMoreMenu(side, actionBtn); return; }
        if (action === 'up' || action === 'refresh') return browse(side, action === 'up' ? parent(side, pane.path) : pane.path);
        if (action === 'upload' || action === 'download') return enqueue(action, [...pane.selected]);
        if (action === 'mkdir') { const name = await Modal.prompt('新建目录', '目录名称', ''); if (!name) return; if (/[\\/\0\r\n]/.test(name) || name === '.' || name === '..') throw Error('请输入目录名称，不能包含路径分隔符'); if (side === 'local') await call('localMkdir', joined(side, pane.path, name)); else await call('mkdir', sid, joined(side, pane.path, name)); await browse(side, pane.path); return; }
        if (action === 'rename') { await renameSelected(side); return; }
        if (action === 'remove') { await removeSelected(side); return; }
        if (action === 'chmod') { await openChmodModal([...pane.selected]); return; }
        if (action === 'search') { openRemoteSearch(pane.path); return; }
        if (action === 'measure') { await measurePane(side, pane); return; }
      });
      root.ondragstart = event => { const row = event.target.closest('[data-path]'); if (!row) return; const paths = pane.selected.has(row.dataset.path) ? [...pane.selected] : [row.dataset.path]; event.dataTransfer.setData('application/x-myide-' + side, JSON.stringify({ paths, sid })); event.dataTransfer.effectAllowed = 'copy'; };
      root.ondragover = event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; };
      root.ondrop = attempt(async event => {
        event.preventDefault(); event.stopPropagation(); const opposite = side === 'local' ? 'remote' : 'local', internal = event.dataTransfer.getData('application/x-myide-' + opposite);
        if (internal) { const parsed = JSON.parse(internal); if (side === 'local' && parsed.sid !== sid) throw Error('拖入内容来自其他会话，请切回原服务器'); await enqueue(side === 'local' ? 'download' : 'upload', parsed.paths); }
        else if (side === 'remote' && event.dataTransfer.files.length) await enqueue('upload', [...event.dataTransfer.files].map(file => window.myIDE.fs.pathOfDroppedFile(file)).filter(Boolean));
      });
      renderPane(side);
    }
  }
  function copyTunnelAddr(text) {
    if (!text) return;
    try {
      if (window.myIDE?.clip?.copy) void window.myIDE.clip.copy(text);
      else if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text);
      notify('已复制监听地址：' + text);
    } catch {
      notify('复制监听地址失败', true);
    }
  }
  function renderTunnelBadge() {
    const badge = q('remote-tunnels-badge');
    if (!badge) return;
    const list = connected() ? (tunnelsBySession.get(sid) || []) : [];
    const activeCount = list.filter(t => t.state === 'active').length;
    badge.textContent = String(activeCount);
    badge.classList.toggle('hidden', activeCount === 0);
  }
  function closeTunnelPopover() {
    if (!tunnelPopover) return;
    tunnelPopover.remove();
    tunnelPopover = null;
    tunnelCreateOpen = false;
    document.removeEventListener('pointerdown', onTunnelPopoverDown, true);
    document.removeEventListener('keydown', onTunnelPopoverKey, true);
    const btn = q('remote-tunnels-btn');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  function onTunnelPopoverDown(event) {
    const btn = q('remote-tunnels-btn');
    if (tunnelPopover && !tunnelPopover.contains(event.target) && (!btn || !btn.contains(event.target))) {
      closeTunnelPopover();
    }
  }
  function onTunnelPopoverKey(event) {
    if (event.key === 'Escape' && tunnelPopover) {
      event.preventDefault();
      event.stopPropagation();
      closeTunnelPopover();
    }
  }
  function positionTunnelPopover() {
    if (!tunnelPopover) return;
    positionAnchorPopover(tunnelPopover, q('remote-tunnels-btn'), { align: 'right', gap: 6 });
  }
  function renderTunnelPopover() {
    if (!tunnelPopover) return;
    const list = connected() ? (tunnelsBySession.get(sid) || []) : [];
    const activeCount = list.filter(t => t.state === 'active').length;
    const modeVal = tunnelDraftType;
    const stateLabel = { active: '运行中', starting: '启动中', stopped: '已停止', error: '异常' };
    tunnelPopover.innerHTML = `<div class="remote-tp-head"><strong>端口转发隧道</strong><span class="remote-tp-summary">${activeCount} 运行中 / 共 ${list.length} 条</span><button type="button" class="tb-btn" data-tp-new>${tunnelCreateOpen ? '收起' : '+ 新建'}</button></div>`
      + (tunnelCreateOpen ? `<form class="remote-tp-create" id="remote-tp-form">
          <div class="remote-tp-grid"><label>模式<select name="type"><option value="L"${modeVal === 'L' ? ' selected' : ''}>本地 (L)</option><option value="R"${modeVal === 'R' ? ' selected' : ''}>远程 (R)</option><option value="D"${modeVal === 'D' ? ' selected' : ''}>SOCKS5 (D)</option></select></label><label>名称<input name="name" placeholder="可选" autocomplete="off"></label></div>
          <div class="remote-tp-grid"><label>${modeVal === 'R' ? '远程监听地址' : '本地监听地址'}<input name="bindHost" value="127.0.0.1" autocomplete="off"></label><label>${modeVal === 'R' ? '本地目标端口' : '本地端口'}<input name="localPort" type="number" min="1" max="65535" required placeholder="8080"></label></div>
          ${modeVal === 'D' ? '' : `<div class="remote-tp-grid"><label>${modeVal === 'R' ? '本地目标主机' : '远程目标主机'}<input name="targetHost" value="127.0.0.1" autocomplete="off"></label><label>${modeVal === 'R' ? '远程监听端口' : '远程目标端口'}<input name="targetPort" type="number" min="1" max="65535" required placeholder="80"></label></div>`}
          <div class="remote-tp-create-foot"><button type="button" class="tb-btn" data-tp-cancel>取消</button><button type="submit" class="tb-btn m-ok">创建并启动</button></div>
        </form>` : '')
      + `<div class="remote-tp-list">`
      + (list.length ? list.map(t => {
          const active = t.state === 'active';
          const copyAddr = t.listenAddress || ((t.bindHost || '127.0.0.1') + ':' + (t.boundPort ?? (t.type === 'R' ? t.targetPort : t.localPort)));
          return `<div class="remote-tp-item" data-tunnel-id="${esc(t.id)}" data-state="${esc(t.state)}">`
            + `<div class="remote-tp-row1"><span class="remote-tp-dot" data-state="${esc(t.state)}"></span><span class="remote-tunnel-mode" data-mode="${esc(t.type)}">${t.type === 'D' ? 'SOCKS5' : esc(t.type)}</span><strong title="${esc(t.name)}">${esc(t.name)}</strong><span class="remote-tp-state">${stateLabel[t.state] || esc(t.state)}</span></div>`
            + `<div class="remote-tp-mapping">${esc(formatTunnelSummary(t))}</div>`
            + `<div class="remote-tp-row2"><span class="remote-tp-meta">${t.error ? `<span class="remote-tp-err">${esc(t.error)}</span>` : active ? `活跃连接 ${t.activeConnections || 0}` : '未启动'}</span>`
            + `<span class="remote-tp-acts">`
            + (copyAddr ? `<button type="button" class="vt-btn" data-tunnel-copy="${esc(copyAddr)}" title="复制监听地址 ${esc(copyAddr)}" aria-label="复制监听地址"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.4" y="2.6" width="8" height="9.4" rx="1.2"/><path d="M10.6 12.2v1.2H3.4a1 1 0 0 1-1-1V5.6h1.2"/></svg></button>` : '')
            + `<button type="button" class="vt-btn" data-tunnel-toggle="${esc(t.id)}">${active ? '停止' : '启动'}</button>`
            + `<button type="button" class="vt-btn remote-tp-del" data-tunnel-remove="${esc(t.id)}" title="删除隧道" aria-label="删除隧道"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>`
            + `</span></div></div>`;
        }).join('') : '<div class="remote-empty">当前会话暂无隧道规则，点击上方「+ 新建」添加。</div>')
      + `</div>`;
    positionTunnelPopover();
  }
  async function openTunnelPopover() {
    if (!connected()) return;
    if (tunnelPopover) { closeTunnelPopover(); return; }
    closeAllPopups('tunnel');
    const main = q('remote-main');
    if (!main) return;
    const pop = document.createElement('div');
    pop.id = 'remote-tunnels-popover';
    pop.className = 'remote-tunnels-popover';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '端口转发隧道');
    main.append(pop);
    tunnelPopover = pop;
    q('remote-tunnels-btn')?.setAttribute('aria-expanded', 'true');
    pop.addEventListener('change', event => {
      const sel = event.target.closest('#remote-tp-form select[name="type"]');
      if (sel) { tunnelDraftType = sel.value; renderTunnelPopover(); }
    });
    pop.addEventListener('submit', attempt(async event => {
      if (event.target.id !== 'remote-tp-form') return;
      event.preventDefault();
      const fd = Object.fromEntries(new FormData(event.target));
      const rule = {
        name: String(fd.name || '').trim(),
        type: fd.type,
        bindHost: String(fd.bindHost || '127.0.0.1').trim() || '127.0.0.1',
        localPort: Number(fd.localPort),
        targetHost: fd.type === 'D' ? '' : (String(fd.targetHost || '127.0.0.1').trim() || '127.0.0.1'),
        targetPort: fd.type === 'D' ? 0 : Number(fd.targetPort),
        autoStart: false,
      };
      await call('tunnelAdd', sid, rule, { start: true });
      tunnelCreateOpen = false;
      const latest = await call('tunnelList', sid);
      tunnelsBySession.set(sid, latest || []);
      renderTunnelBadge();
      renderTunnelPopover();
    }));
    pop.addEventListener('click', attempt(async event => {
      if (event.target.closest('[data-tp-new]')) { tunnelCreateOpen = !tunnelCreateOpen; renderTunnelPopover(); return; }
      if (event.target.closest('[data-tp-cancel]')) { tunnelCreateOpen = false; renderTunnelPopover(); return; }
      const copyBtn = event.target.closest('[data-tunnel-copy]');
      if (copyBtn) { copyTunnelAddr(copyBtn.dataset.tunnelCopy); return; }
      const toggleBtn = event.target.closest('[data-tunnel-toggle]');
      if (toggleBtn) {
        const id = toggleBtn.dataset.tunnelToggle;
        const item = (tunnelsBySession.get(sid) || []).find(t => t.id === id);
        if (!item) return;
        toggleBtn.disabled = true;
        try {
          await call(item.state === 'active' ? 'tunnelStop' : 'tunnelStart', sid, id);
          const latest = await call('tunnelList', sid);
          tunnelsBySession.set(sid, latest || []);
          renderTunnelBadge();
          renderTunnelPopover();
        } finally { if (toggleBtn.isConnected) toggleBtn.disabled = false; }
        return;
      }
      const delBtn = event.target.closest('[data-tunnel-remove]');
      if (delBtn) {
        const id = delBtn.dataset.tunnelRemove;
        const latest = await call('tunnelRemove', sid, id);
        tunnelsBySession.set(sid, latest || []);
        renderTunnelBadge();
        renderTunnelPopover();
      }
    }));
    document.addEventListener('pointerdown', onTunnelPopoverDown, true);
    document.addEventListener('keydown', onTunnelPopoverKey, true);
    renderTunnelPopover();
    if (api().tunnelList) {
      try {
        const latest = await call('tunnelList', sid);
        if (tunnelPopover === pop) {
          tunnelsBySession.set(sid, latest || []);
          renderTunnelBadge();
          renderTunnelPopover();
        }
      } catch {}
    }
  }
  async function openSshImportModal() {
    const preview = await call('sshConfigPreview');
    const entries = Array.isArray(preview?.entries) ? preview.entries : [];
    const box = document.createElement('div');
    box.className = 'remote-form remote-import-modal';
    box.dataset.selfEsc = '1';
    const conflictText = c => c.type === 'both' ? '同名且同地址冲突' : c.type === 'name' ? '同名冲突' : '同地址冲突';
    box.innerHTML = `<div class="m-head">导入 ~/.ssh/config<button type="button" class="x" data-imp-close aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>`
      + `<div class="m-body">`
      + `<div class="remote-import-meta"><span title="${esc(preview?.path || '')}">${esc(preview?.path || '~/.ssh/config')}</span><span>${entries.length ? `识别 ${entries.length} 台主机` : '未找到可导入主机'}</span></div>`
      + (preview?.warnings?.length ? `<div class="remote-import-warn">${esc(preview.warnings.join('；'))}</div>` : '')
      + (entries.length ? `<div class="remote-import-bar"><button type="button" class="tb-btn" data-imp-sel="all">全选</button><button type="button" class="tb-btn" data-imp-sel="none">全不选</button><button type="button" class="tb-btn" data-imp-sel="clean">仅选无冲突</button><span class="spacer"></span><span id="rem-imp-count" class="remote-import-count"></span></div>`
        + `<div class="remote-import-list">${entries.map((e, idx) => {
            const keyBadge = e.identityFile
              ? `<span class="remote-imp-tag ${e.identityFileExists ? 'ok' : 'warn'}" title="${esc(e.identityFile)}">私钥: ${esc(e.identityFile.split(/[\\/]/).pop())}${e.identityFileExists ? '（存在）' : '（未找到）'}</span>`
              : `<span class="remote-imp-tag">${e.auth === 'agent' ? 'SSH Agent' : '密码认证'}</span>`;
            const jumpBadge = e.proxyJump
              ? `<span class="remote-imp-tag ${e.proxyJumpInfo?.resolved ? 'ok' : 'warn'}">跳板机: ${esc(e.proxyJump)}${e.proxyJumpInfo?.resolved ? '' : '（未映射）'}</span>`
              : '';
            const conflictBadge = e.conflict
              ? `<span class="remote-imp-tag warn">${conflictText(e.conflict)}</span>`
              : '';
            const actionSelect = e.conflict
              ? `<select data-imp-action="${idx}" aria-label="冲突处理"><option value="skip" selected>跳过</option><option value="update">覆盖更新</option></select>`
              : '';
            return `<div class="remote-imp-row${e.conflict ? ' is-conflict' : ''}" data-imp-idx="${idx}">`
              + `<input type="checkbox" data-imp-check="${idx}"${e.conflict ? '' : ' checked'}>`
              + `<div class="remote-imp-info">`
              + `<div class="remote-imp-title"><strong>${esc(e.name)}</strong>${e.aliases?.length > 1 ? `<small>别名 ${esc(e.aliases.slice(1).join(', '))}</small>` : ''}</div>`
              + `<div class="remote-imp-endpoint">${esc(e.username || '(未指定用户)')}@${esc(e.host)}:${e.port}</div>`
              + `<div class="remote-imp-tags">${keyBadge}${jumpBadge}${conflictBadge}</div>`
              + `</div>`
              + actionSelect
              + `</div>`;
          }).join('')}</div>`
        : `<div class="remote-empty">${preview?.exists ? '文件中未解析出具体 Host 条目（通配符 * 已自动过滤）。' : '未找到 ~/.ssh/config 文件。'}</div>`)
      + `<div class="remote-form-error" role="status"></div>`
      + `</div>`
      + `<div class="m-foot"><button type="button" class="tb-btn" data-imp-close>取消</button><button type="button" class="tb-btn m-ok" id="rem-imp-submit"${entries.length ? '' : ' disabled'}>导入所选</button></div>`;
    Modal.show(box);
    const close = () => closeModal(box);
    box.querySelectorAll('[data-imp-close]').forEach(b => { b.onclick = close; });
    box.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } });
    const updateCount = () => {
      const checks = [...box.querySelectorAll('[data-imp-check]')];
      const n = checks.filter(c => c.checked).length;
      const el = box.querySelector('#rem-imp-count');
      if (el) el.textContent = `已选 ${n} / ${checks.length}`;
      const sub = box.querySelector('#rem-imp-submit');
      if (sub) sub.disabled = n === 0;
    };
    updateCount();
    box.addEventListener('change', event => {
      const act = event.target.closest('[data-imp-action]');
      if (act) {
        const cb = box.querySelector(`[data-imp-check="${act.dataset.impAction}"]`);
        if (cb && act.value === 'update') cb.checked = true;
      }
      updateCount();
    });
    box.addEventListener('click', event => {
      const selBtn = event.target.closest('[data-imp-sel]');
      if (!selBtn) return;
      const kind = selBtn.dataset.impSel;
      box.querySelectorAll('[data-imp-check]').forEach(cb => {
        const idx = Number(cb.dataset.impCheck);
        const item = entries[idx];
        if (kind === 'all') {
          cb.checked = true;
          const sel = box.querySelector(`[data-imp-action="${idx}"]`);
          if (sel && sel.value === 'skip') sel.value = 'update';
        } else if (kind === 'none') {
          cb.checked = false;
        } else {
          cb.checked = !item?.conflict;
        }
      });
      updateCount();
    });
    box.querySelector('#rem-imp-submit').onclick = async () => {
      const errEl = box.querySelector('.remote-form-error');
      errEl.textContent = '';
      const selectedItems = [];
      box.querySelectorAll('[data-imp-check]').forEach(cb => {
        if (!cb.checked) return;
        const idx = Number(cb.dataset.impCheck);
        const entry = entries[idx];
        if (!entry) return;
        const actEl = box.querySelector(`[data-imp-action="${idx}"]`);
        selectedItems.push({ ...entry, conflictAction: actEl ? actEl.value : 'import' });
      });
      if (!selectedItems.length) { errEl.textContent = '请至少选择一台服务器'; return; }
      const submitBtn = box.querySelector('#rem-imp-submit');
      submitBtn.disabled = true;
      try {
        const res = await call('sshConfigImport', selectedItems, version);
        profiles = res.profiles;
        version = res.version;
        if (!profiles.some(p => p.id === selected)) selected = profiles[0]?.id || null;
        close();
        renderSessions();
        notify(`已导入 ${res.created} 台、更新 ${res.updated} 台服务器`);
      } catch (error) {
        errEl.textContent = error.message;
        submitBtn.disabled = false;
      }
    };
  }
  function closeTransfersPopover() {
    if (!transfersOpen) return;
    transfersOpen = false;
    const pop = q('remote-transfers-popover');
    if (pop) { pop.hidden = true; pop.classList.add('hidden'); }
    q('remote-transfers-btn')?.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onTransfersDown, true);
    document.removeEventListener('keydown', onTransfersKey, true);
  }
  function onTransfersDown(event) {
    const pop = q('remote-transfers-popover'), btn = q('remote-transfers-btn');
    if (transfersOpen && pop && !pop.contains(event.target) && (!btn || !btn.contains(event.target))) closeTransfersPopover();
  }
  function onTransfersKey(event) {
    if (event.key === 'Escape' && transfersOpen) { event.preventDefault(); event.stopPropagation(); closeTransfersPopover(); }
  }
  function positionTransfersPopover() {
    if (!transfersOpen) return;
    positionAnchorPopover(q('remote-transfers-popover'), q('remote-transfers-btn'), { align: 'right', gap: 6, avoidPet: true });
  }
  function openTransfersPopover(forceOpen) {
    const pop = q('remote-transfers-popover'), btn = q('remote-transfers-btn');
    if (!pop || !btn) return;
    const next = typeof forceOpen === 'boolean' ? forceOpen : !transfersOpen;
    if (!next) { closeTransfersPopover(); return; }
    closeAllPopups('transfers');
    transfersOpen = true;
    pop.hidden = false;
    pop.classList.remove('hidden');
    btn.setAttribute('aria-expanded', 'true');
    positionTransfersPopover();
    document.addEventListener('pointerdown', onTransfersDown, true);
    document.addEventListener('keydown', onTransfersKey, true);
  }
  function renderJobs() {
    q('remote-transfer-count').textContent = jobs.size;
    const active = [...jobs.values()].filter(j => ['running', 'queued'].includes(j.state)).length, completed = [...jobs.values()].filter(j => j.state === 'completed').length, failed = [...jobs.values()].filter(j => j.state === 'failed').length;
    q('remote-transfer-summary').textContent = active ? `${active} 项正在传输` : jobs.size ? `${completed} 项已完成` + (failed ? ` · ${failed} 项失败` : '') : '尚无传输';
    const badge = q('remote-transfer-badge');
    if (badge) {
      const count = active > 0 ? active : jobs.size;
      badge.textContent = String(count);
      badge.classList.toggle('hidden', jobs.size === 0);
      badge.classList.toggle('is-active', active > 0);
      badge.classList.toggle('is-error', active === 0 && failed > 0);
    }
    q('remote-transfer-jobs').innerHTML = jobs.size ? [...jobs.values()].map(job => {
      const speedText = job.speed > 0 && (job.state === 'running' || job.state === 'completed') ? ' · ' + fmtRate(job.speed) : '';
      const etaText = job.state === 'running' && job.eta != null ? ' · ' + fmtEta(job.eta) : '';
      return `<div class="remote-transfer" data-state="${esc(job.state)}"><span class="remote-transfer-icon">${icons[job.direction]}</span><div class="remote-transfer-body"><div class="remote-transfer-label"><strong>${job.direction === 'upload' ? '上传' : '下载'} · ${esc(job.from.split(/[\\/]/).pop())}</strong><span class="remote-job-state">${labels[job.state]}</span></div><div class="remote-transfer-dest" title="${esc(job.to)}">${esc(job.to)}</div><div class="remote-progress-row"><progress max="${Math.max(job.total || job.bytes, 1)}" value="${job.bytes}"></progress><span>${displaySize(job.bytes)} / ${displaySize(job.total || 0)}${esc(speedText + etaText)}</span></div>${job.error ? '<div class="remote-form-error">' + esc(job.error) + '</div>' : ''}</div>${['running', 'queued'].includes(job.state) ? '<button class="vt-btn" data-cancel-job="' + esc(job.id) + '">取消</button>' : ['failed', 'cancelled'].includes(job.state) && !job.retried ? '<button class="vt-btn" data-retry-job="' + esc(job.id) + '">重试</button>' : ''}</div>`;
    }).join('') : '<div class="remote-empty">尚无传输。</div>';
    if (transfersOpen) positionTransfersPopover();
  }
  const browseRefreshTimers = { local: null, remote: null };
  function scheduleBrowseRefresh(side) {
    if (browseRefreshTimers[side]) return;
    browseRefreshTimers[side] = setTimeout(() => {
      browseRefreshTimers[side] = null;
      const target = panes[side].path;
      if (target && (side === 'local' || connected())) void browse(side, target).catch(() => {});
    }, 80);
  }
  function onEvent(event) {
    if (event.type === 'session') {
      sessions.set(event.session.id, event.session);
      if (event.session.state === 'disconnected') tunnelsBySession.delete(event.session.id);
      if (event.session.id === sid && event.session.state === 'disconnected') {
        panes.remote.serial++;
        panes.remote.entries = [];
        panes.remote.selected.clear();
        panes.remote.path = '';
        notify('连接已断开' + (event.session.error ? '：' + event.session.error : ''), !!event.session.error);
      }
      renderSessions();
    }
    if (event.type === 'session-disconnected' && event.unexpected) { plus?.reconnect.handleUnexpectedDisconnect(event); }
    if (event.type === 'tunnels') { tunnelsBySession.set(event.sessionId, event.tunnels || []); if (event.sessionId === sid) { renderTunnelBadge(); if (tunnelPopover) renderTunnelPopover(); } }
    if (event.type === 'terminal-open') {
      if (window.Terminal && window.FitAddon) {
        try { const t = mountTerminal(event.terminalId, event.sessionId, true); t.opened = true; } catch (error) { notify(error.message, true); }
      } else {
        const pending = pendingTerminals.get(event.terminalId) || { sessionId: event.sessionId, data: [], closed: false, pendingShow: false };
        pending.sessionId = event.sessionId;
        pendingTerminals.set(event.terminalId, pending);
        void ensureXtermLoaded().then(() => {
          const entry = pendingTerminals.get(event.terminalId);
          pendingTerminals.delete(event.terminalId);
          if (!entry) return;
          if (!sessions.has(event.sessionId)) {
            for (const chunk of entry.data) void call('ack', chunk.sessionId, event.terminalId, chunk.seq).catch(() => {});
            return;
          }
          const t = mountTerminal(event.terminalId, event.sessionId, true);
          t.opened = true;
          for (const chunk of entry.data) {
            t.term.write(chunk.data, () => { void call('ack', chunk.sessionId, event.terminalId, chunk.seq).catch(() => {}); });
          }
          if (entry.closed) {
            t.closed = true;
            t.term.writeln('\r\n[终端已关闭]');
            plus?.workspace.syncBroadcast(terminals);
            renderTerminals();
          }
          if (entry.pendingShow) selectTerminal(event.terminalId);
        }).catch(error => {
          const entry = pendingTerminals.get(event.terminalId);
          pendingTerminals.delete(event.terminalId);
          if (entry) {
            for (const chunk of entry.data) void call('ack', chunk.sessionId, event.terminalId, chunk.seq).catch(() => {});
          }
          notify(error.message, true);
        });
      }
    }
    if (event.type === 'terminal-data') {
      const t = terminals.get(event.terminalId);
      if (t) {
        t.term.write(event.data, () => { void call('ack', event.sessionId, event.terminalId, event.seq).catch(() => {}); });
      } else {
        const pending = pendingTerminals.get(event.terminalId);
        if (pending) pending.data.push({ sessionId: event.sessionId, seq: event.seq, data: event.data });
        else void call('ack', event.sessionId, event.terminalId, event.seq).catch(() => {});
      }
    }
    if (event.type === 'terminal-close') {
      const t = terminals.get(event.terminalId);
      if (t) { t.closed = true; t.term.writeln('\r\n[终端已关闭]'); plus?.workspace.syncBroadcast(terminals); renderTerminals(); }
      else {
        const pending = pendingTerminals.get(event.terminalId);
        if (pending) pending.closed = true;
      }
    }
    if (event.type === 'terminal-error') notify(event.error, true);
    if (event.type === 'transfer') {
      jobs.set(event.job.id, event.job);
      renderJobs();
      if (event.job.state === 'completed' && event.job.sessionId === sid) {
        scheduleBrowseRefresh(event.job.direction === 'upload' ? 'remote' : 'local');
      }
    }
  }
  function init() {
    if (initialized || !q('remote-main') || !window.myIDE?.remote) return; initialized = true; installFiles(); api().onEvent(onEvent);
    if (window.RemoteTerminalPlus) {
      plus = window.RemoteTerminalPlus.mount({
        call,
        notify,
        confirm: (title, body) => Modal.confirm(title, body),
        getTerminals: () => terminals,
        getActiveTermId: () => activeTerm,
        getSelectedProfile: () => profiles.find(p => p.id === selected) || null,
        isSessionConnected: id => sessions.get(id)?.state === 'connected',
        isTerminalModeVisible: () => visible && mode === 'terminal',
        hasModalOpen: () => Modal.stack.length > 0,
        requestFit,
        renderTerminalsOnly: renderTerminals,
        toggleSplit,
        sendToTerminal: (t, data) => t.__sendInput ? t.__sendInput(data) : call('input', t.sid, t.id, data),
        onReconnected: (newSession, oldSessionId) => restoreSessionAfterReconnect(newSession, oldSessionId),
        onManualReconnect: (profileId, oldSessionId) => connectProfile(profileId, oldSessionId),
      });
      plus.bindDom();
    }
    q('remote-add').onclick = () => form();
    q('remote-side-more')?.addEventListener('click', event => { event.stopPropagation(); openSideMoreMenu(); });
    const importBtn = q('remote-import-ssh');
    if (importBtn) importBtn.onclick = attempt(async () => { closeSideMoreMenu(); await openSshImportModal(); });
    const searchInput = q('remote-profile-search'), searchClear = q('remote-profile-search-clear');
    if (searchInput) {
      const syncSearchClear = () => { if (searchClear) searchClear.classList.toggle('hidden', !searchInput.value); };
      searchInput.oninput = () => { profileQuery = searchInput.value; syncSearchClear(); renderProfiles(); };
      if (searchClear) searchClear.onclick = () => { searchInput.value = ''; profileQuery = ''; syncSearchClear(); renderProfiles(); searchInput.focus(); };
    }
    q('remote-session-pill')?.addEventListener('click', event => { event.stopPropagation(); openSessionMenu(); });
    q('remote-transfers-btn')?.addEventListener('click', event => { event.stopPropagation(); openTransfersPopover(); });
    const tunnelsBtn = q('remote-tunnels-btn');
    if (tunnelsBtn) tunnelsBtn.onclick = attempt(openTunnelPopover);
    q('remote-refresh').onclick = attempt(async () => { closeSideMoreMenu(); await refresh(); });
    q('remote-connect').onclick = attempt(connect);
    q('remote-disconnect').onclick = attempt(() => disconnectSession(sid));
    q('remote-new-terminal').onclick = attempt(newTerminal);
    q('remote-terminal-empty')?.addEventListener('click', event => {
      const btn = event.target.closest('[data-empty-act]');
      if (!btn || btn.disabled) return;
      const act = btn.dataset.emptyAct;
      if (act === 'connect') q('remote-connect')?.click();
      else if (act === 'add') q('remote-add')?.click();
      else if (act === 'new-terminal') q('remote-new-terminal')?.click();
      else if (act === 'snippets') plus?.openSnippets(true);
    });
    renderEmptyTerminal();
    q('remote-profiles').onclick = attempt(async event => {
      const grp = event.target.closest('[data-remote-group]');
      if (grp) {
        const key = grp.dataset.remoteGroup || '';
        collapsedProfileGroups[key] = !collapsedProfileGroups[key];
        renderProfiles();
        return;
      }
      const cardEl = event.target.closest('[data-profile]');
      if (!cardEl) return;
      const id = cardEl.dataset.profile;
      const act = event.target.closest('[data-profile-act]')?.dataset.profileAct;
      if (act) {
        event.stopPropagation();
        const profile = profiles.find(p => p.id === id);
        if (!profile) return;
        if (act === 'edit') { form(profile); return; }
        if (act === 'delete') { await deleteProfile(profile); return; }
        if (act === 'connect') { selected = id; await connectProfile(id); return; }
        if (act === 'disconnect') {
          const live = [...sessions.values()].filter(s => s.profileId === id && s.state !== 'disconnected');
          const targetSid = (current()?.profileId === id && sid) ? sid : live.at(-1)?.id;
          await disconnectSession(targetSid);
          return;
        }
      }
      selected = id;
      const found = [...sessions.values()].find(s => s.profileId === id && s.state === 'connected');
      await activateSession(found?.id || null);
    });
    q('remote-profiles').onkeydown = event => {
      if (event.target.closest('button')) return;
      if (event.key === 'Enter' || event.key === ' ') {
        const cardEl = event.target.closest('[data-profile]');
        if (!cardEl) return;
        event.preventDefault();
        cardEl.click();
      }
    };
    q('remote-profiles').oncontextmenu = event => {
      const cardEl = event.target.closest('[data-profile]');
      if (!cardEl) return;
      const profile = profiles.find(p => p.id === cardEl.dataset.profile);
      if (!profile) return;
      event.preventDefault();
      event.stopPropagation();
      if (selected !== profile.id) {
        selected = profile.id;
        for (const el of q('remote-profiles').querySelectorAll('.remote-profile')) {
          const on = el.dataset.profile === selected;
          el.classList.toggle('selected', on);
          el.setAttribute('aria-selected', on ? 'true' : 'false');
        }
      }
      openProfileMenu(profile, event);
    };
    q('remote-sessions').onchange = attempt(event => activateSession(event.target.value));
    q('remote-terminal-tabs').onclick = attempt(async event => { const close = event.target.closest('[data-close-term]')?.dataset.closeTerm; if (close) { const t = terminals.get(close); if (!t) return; if (!t.closed && !await Modal.confirm('关闭终端', '关闭会结束这个SSH终端；终端前台任务可能随之结束。')) return; await call('closeTerminal', t.sid, t.id); t.__disposeLinks?.(); t.term.dispose(); t.container.remove(); terminals.delete(close); if (activeTerm === close) { activeTerm = [...terminals.keys()].at(-1) || null; if (activeTerm) selectTerminal(activeTerm); } plus?.workspace.onTerminalClosed(close, terminals, activeTerm); renderTerminals(); requestFit(); } else { const id = event.target.closest('[data-term]')?.dataset.term; if (id) selectTerminal(id); } });
    for (const tab of ['terminal', 'files', 'overview']) {
      const btn = q('remote-tab-' + tab);
      if (!btn) continue;
      btn.onclick = () => {
        mode = tab; renderMode(); requestFit();
        if (tab === 'files' && !panes.local.path) void browse('local', '').catch(error => notify(error.message, true));
      };
    }
    const concSel = q('remote-transfer-concurrency');
    if (concSel) {
      concSel.onclick = ev => ev.stopPropagation();
      if (typeof api().getTransferConcurrency === 'function') {
        void call('getTransferConcurrency').then(n => { if (Number(n) >= 2 && Number(n) <= 3) concSel.value = String(n); }).catch(() => {});
      }
      concSel.onchange = attempt(async () => {
        await call('setTransferConcurrency', Number(concSel.value));
        notify('传输并发已调整为 ' + concSel.value + ' 路');
      });
    }
    q('remote-transfer-jobs').onclick = attempt(async event => { const cancel = event.target.closest('[data-cancel-job]')?.dataset.cancelJob, retry = event.target.closest('[data-retry-job]')?.dataset.retryJob; const button = event.target.closest('button'); if (button) button.disabled = true; try { if (cancel) { const result = await call('cancel', cancel); if (result?.reason) notify(result.reason); } if (retry) await call('retry', retry, sid); } finally { if (button?.isConnected) button.disabled = false; } });
    q('remote-clear-transfers').onclick = attempt(async event => { event.preventDefault(); const result = await call('clearFinished'); jobs.clear(); result.forEach(j => jobs.set(j.id, j)); renderJobs(); });
    // 主题和自定义调色都更新 body；xterm 的 Canvas 配色也必须同步。
    const appearance = new MutationObserver(requestAppearance);
    appearance.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
    appearance.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    if (window.ResizeObserver) new ResizeObserver(requestFit).observe(q('remote-terminal-panes'));
    void refresh().catch(error => notify(error.message, true));
    void call('snapshot').then(value => { value.sessions.forEach(s => sessions.set(s.id, s)); value.jobs.forEach(j => jobs.set(j.id, j)); if (value.tunnels) for (const [k, v] of Object.entries(value.tunnels)) tunnelsBySession.set(k, v); renderSessions(); renderJobs(); renderTunnelBadge(); }).catch(error => notify(error.message, true));
  }
  function getSessionName(sessionId) {
    const s = sessions.get(sessionId);
    if (!s) return '';
    const prof = profiles.find(p => p.id === s.profileId);
    return prof?.name || s.name || s.host || '';
  }
  async function locateRemotePath(sessionId, targetPath) {
    if (window.App?.getTool?.() !== 'remote') window.App?.setTool?.('remote');
    if (sessionId && sessions.has(sessionId) && sid !== sessionId) {
      await activateSession(sessionId);
    }
    mode = 'files'; renderMode(); requestFit();
    if (!panes.local.path) void browse('local', '').catch(() => {});
    if (!targetPath || !connected()) return;
    const clean = String(targetPath).replace(/\/+$/, '') || '/';
    const existing = panes.remote.byPath?.get(clean);
    const targetDir = existing?.directory ? clean : parent('remote', clean);
    if (panes.remote.path !== targetDir) {
      await browse('remote', targetDir).catch(error => notify(error.message, true));
    }
    if (panes.remote.byPath?.has(clean)) {
      panes.remote.selected.clear();
      panes.remote.selected.add(clean);
      panes.remote.anchor = clean;
      paintSelection('remote');
      const root = q('remote-remote-pane');
      const row = [...(root?.querySelectorAll('[data-path]') || [])].find(r => r.dataset.path === clean);
      row?.scrollIntoView?.({ block: 'nearest' });
    }
  }
  function syncVisible(value) {
    visible = value;
    if (value) { if (appearanceDirty) syncTerminalAppearance(); requestFit(); }
    else closeAllPopups();
    // 面板整个被切走时也要停概览轮询：用户看不见它，没必要每 5 秒跑一次 SSH 采集。
    if (!value) stopOverviewTimer();
    else if (mode === 'overview' && connected()) startOverviewTimer();
  }
  function getPageContext() {
    const profile = profiles.find(p => p.id === selected);
    // 白名单字段：页面定位不能把密码、私钥、终端输出或文件内容带入模型请求。
    return { mode, server: profile ? { id:profile.id, name:profile.name, host:profile.host,
      port:profile.port, username:profile.username } : null, sessionId:sid || null, terminalId:activeTerm || null };
  }
  // renderOverview 暴露出来是给自检用的：真实采集要连服务器，而概览的渲染骨架
  // （卡片、进度条、阈值配色、空态）可以拿一份同构样本单独验证。
  // openRemoteEditor / closeRemoteEditor 也暴露出来：弹框要能端到端驱动
  // （真实 SSH → 真实 fs 路由 → 回读服务器文件校验），否则只能分段验证。
  /**
   * 仅自检/预览用：返回完整概览的 HTML 字符串，不碰全局状态、不发请求。
   *
   * 为什么需要它：真实渲染要连服务器，而 loadOverview 是异步的，
   * 截图/预览时会被「空结果」覆盖（我为此踩过两次，截出来的都是白板）。
   * 这里把 renderOverview 塞进一个游离容器跑一遍，取出 innerHTML，
   * 于是渲染结果与异步刷新彻底解耦。
   */
  function __renderOverviewHtml(ov, cat) {
    const real = document.getElementById('remote-overview');
    // 面板里已有 #remote-overview 时，getElementById 只会返回它，
    // 所以临时把它的内容清空、跑一遍渲染、取走 HTML、再恢复原状。
    // 这样既不改全局状态，也不会污染用户正在看的页面。
    if (cat) opsCat = cat;
    if (real) {
      const backup = real.innerHTML;
      const wasHidden = real.classList.contains('hidden');
      try {
        renderOverview(ov || null);
        return real.innerHTML;
      } finally {
        real.innerHTML = backup;
        real.classList.toggle('hidden', wasHidden);
      }
    }
    // 面板尚未初始化（自检早期）：临时挂一个同名容器
    const probe = document.createElement('div');
    probe.id = 'remote-overview';
    probe.style.display = 'none';
    document.body.appendChild(probe);
    try {
      renderOverview(ov || null);
      return probe.innerHTML;
    } finally {
      probe.remove();
    }
  }

  return { init, syncVisible, refresh, showTerminal, getPageContext, getSessionName, locateRemotePath, renderOverview, loadOverview, openRemoteEditor, closeRemoteEditor,
    __renderOverviewHtml,
    // 仅自检用：单独打开日志抽屉，验证着色/筛选/行号，不依赖真实连接
    __testOutput: (action, name, data, reqArgs) => showOpsOutput(action, name, data, reqArgs),
    // 仅自检用：大小格式化是纯函数，单独验单位进位（GB/TB）不必造 128GB 的真实目录
    __testDisplaySize: displaySize,
    __testOverviewHistory: () => overviewHistory.map(p => ({ ...p })),
    __getPlus: () => plus };
})();
