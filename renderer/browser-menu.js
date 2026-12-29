(() => {
  const backdrop = document.getElementById('bm-backdrop');
  const menuEl = document.getElementById('bm-menu');
  const submenuEl = document.getElementById('bm-submenu');
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const VIEWPORT_MARGIN = 8;

  const TOKEN_KEYS = [
    '--bg-panel', '--panel-strong', '--btn-bg', '--bg-hover', '--bg-selected',
    '--text', '--text-bright', '--text-dim',
    '--border', '--border-mid', '--menu-border', '--ui-line',
    '--accent', '--on-accent', '--red', '--green', '--yellow',
    '--ui-radius', '--ui-font-size',
  ];

  let activeToken = '';
  let viewportW = 1280;
  let viewportH = 720;
  let mainItems = [];
  let mainButtons = [];
  let mainActiveIndex = -1;
  let openSubmenuOwnerBtn = null;
  let subButtons = [];
  let subActiveIndex = -1;
  let focusInSub = false;
  let appliedVars = [];

  function svgEl(paths, extraAttrs = {}) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.4');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const [k, v] of Object.entries(extraAttrs)) svg.setAttribute(k, v);
    for (const d of paths) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  function makeIcon(name) {
    if (name === 'folder') {
      return svgEl(['M1.8 4.2a1.2 1.2 0 0 1 1.2-1.2h3l1.3 1.5h5.7a1.2 1.2 0 0 1 1.2 1.2v6.1a1.2 1.2 0 0 1-1.2 1.2H3a1.2 1.2 0 0 1-1.2-1.2z']);
    }
    if (name === 'bookmark') {
      return svgEl(['M4 2.5h8a1 1 0 0 1 1 1v10l-5-3-5 3v-10a1 1 0 0 1 1-1z']);
    }
    if (name === 'open-all') {
      return svgEl(['M5 3.5h8v8', 'M3.5 6.5h7v6h-7z']);
    }
    if (name === 'manage') {
      return svgEl(['M2.5 4.5h11', 'M2.5 8h7.5', 'M2.5 11.5h5.5', 'M12.2 10.2l1.6 1.6-1.6 1.6']);
    }
    if (name === 'check') {
      return svgEl(['M3.2 8.2l3.1 3.1 6.5-6.6'], { 'stroke-width': '1.8' });
    }
    if (name === 'caret') {
      return svgEl(['M6 3.8l4.2 4.2L6 12.2'], { 'stroke-width': '1.6' });
    }
    if (name === 'find') {
      const svg = svgEl(['M10.4 10.4l3.2 3.2']);
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('cx', '7');
      c.setAttribute('cy', '7');
      c.setAttribute('r', '4.3');
      svg.insertBefore(c, svg.firstChild);
      return svg;
    }
    if (name === 'zoom') {
      const svg = svgEl(['M7 5.2v3.6', 'M5.2 7h3.6', 'M10.4 10.4l3.2 3.2']);
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('cx', '7');
      c.setAttribute('cy', '7');
      c.setAttribute('r', '4.3');
      svg.insertBefore(c, svg.firstChild);
      return svg;
    }
    if (name === 'appearance') {
      return svgEl(['M13.2 9.8A5.5 5.5 0 0 1 6.2 2.8a5.5 5.5 0 1 0 7 7z']);
    }
    if (name === 'fullscreen') {
      return svgEl(['M6 2H2v4', 'M10 2h4v4', 'M2 10v4h4', 'M14 10v4h-4']);
    }
    if (name === 'popout') {
      const svg = svgEl([]);
      const r1 = document.createElementNS(SVG_NS, 'rect');
      r1.setAttribute('x', '2.2'); r1.setAttribute('y', '3.2');
      r1.setAttribute('width', '11.6'); r1.setAttribute('height', '9.6');
      r1.setAttribute('rx', '1.4');
      const r2 = document.createElementNS(SVG_NS, 'rect');
      r2.setAttribute('x', '7.4'); r2.setAttribute('y', '6.8');
      r2.setAttribute('width', '5'); r2.setAttribute('height', '4.4');
      r2.setAttribute('rx', '.8');
      svg.appendChild(r1);
      svg.appendChild(r2);
      return svg;
    }
    if (name === 'open-default') {
      return svgEl(['M9 2h5v5', 'M14 2L7 9', 'M6 3H3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-3']);
    }
    if (name === 'proxy') {
      const svg = svgEl(['M2.6 8h10.8', 'M8 2.4c1.6 1.5 2.4 3.4 2.4 5.6S9.6 12.1 8 13.6', 'M8 2.4C6.4 3.9 5.6 5.8 5.6 8s.8 4.1 2.4 5.6']);
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('cx', '8');
      c.setAttribute('cy', '8');
      c.setAttribute('r', '5.6');
      svg.insertBefore(c, svg.firstChild);
      return svg;
    }
    if (name === 'bili-purify') {
      return svgEl(['M2.4 3.2h11.2L9.4 8.1v4.2l-2.8 1.3V8.1z']);
    }
    if (name === 'favbar') {
      return svgEl(['M2.2 4.2h11.6', 'M2.2 8h8', 'M2.2 11.8h5.5', 'M11.6 8.2l.8 1.7 1.9.3-1.4 1.3.3 1.9-1.6-.9-1.6.9.3-1.9-1.4-1.3 1.9-.3z']);
    }
    if (name === 'history') {
      return svgEl(['M3 8a5 5 0 1 0 1.5-3.6L3 5.8', 'M3 2.8v3h3', 'M8 5.2V8l2 1.4']);
    }
    if (name === 'trash') {
      return svgEl(['M3 4.5h10', 'M6 4.5V3h4v1.5', 'M4.5 4.5l.6 8.5h5.8l.6-8.5']);
    }
    if (name === 'devtools') {
      return svgEl(['M5.8 4.8L2.6 8l3.2 3.2', 'M10.2 4.8L13.4 8l-3.2 3.2', 'M9 3.2L7 12.8']);
    }
    if (name === 'pin') {
      return svgEl(['M5.6 2.8h4.8', 'M6.4 2.8l-.4 4.2-2.2 2.2v1h8.4v-1l-2.2-2.2-.4-4.2', 'M8 10.2v3.6']);
    }
    if (name === 'pin-filled') {
      const svg = svgEl(['M8 10.2v3.6']);
      const body = document.createElementNS(SVG_NS, 'path');
      body.setAttribute('d', 'M5.6 2.4h4.8v.8l-.7.2.4 3.6 2.1 2v1.2H3.8V9l2.1-2 .4-3.6-.7-.2z');
      body.setAttribute('fill', 'currentColor');
      body.setAttribute('stroke', 'currentColor');
      body.setAttribute('stroke-width', '0.8');
      svg.insertBefore(body, svg.firstChild);
      return svg;
    }
    return null;
  }

  function applyAppearance(appearance = {}) {
    const body = document.body;
    const hostStyle = body.style;
    for (const k of appliedVars) hostStyle.removeProperty(k);
    appliedVars = [];

    body.className = '';
    if (appearance.light === true) body.classList.add('is-light');
    if (typeof appearance.styleClass === 'string' && /^style-[a-z0-9-]+$/.test(appearance.styleClass)) {
      body.classList.add(appearance.styleClass);
    }
    if (typeof appearance.styleLevel === 'string' && /^l[123]$/.test(appearance.styleLevel)) {
      body.classList.add('style-level-' + appearance.styleLevel);
    }

    const tokens = appearance.tokens && typeof appearance.tokens === 'object' ? appearance.tokens : {};
    for (const key of TOKEN_KEYS) {
      const val = tokens[key];
      if (typeof val === 'string' && val.trim()) {
        hostStyle.setProperty(key, val.trim());
        appliedVars.push(key);
      }
    }
    if (typeof appearance.fontFamily === 'string' && appearance.fontFamily.trim()) {
      hostStyle.setProperty('--font-ui', appearance.fontFamily.trim());
      appliedVars.push('--font-ui');
    }
  }

  function clampPosition(left, top, width, height, vw, vh) {
    const maxL = Math.max(VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN);
    const maxT = Math.max(VIEWPORT_MARGIN, vh - height - VIEWPORT_MARGIN);
    return {
      left: Math.max(VIEWPORT_MARGIN, Math.min(Math.round(left), maxL)),
      top: Math.max(VIEWPORT_MARGIN, Math.min(Math.round(top), maxT)),
    };
  }

  function hidePanel(panel) {
    if (!panel) return;
    panel.hidden = true;
    panel.classList.remove('is-animating');
    panel.style.visibility = '';
    panel.innerHTML = '';
  }

  function closeSubmenu({ restoreFocus = false } = {}) {
    hidePanel(submenuEl);
    if (openSubmenuOwnerBtn) {
      openSubmenuOwnerBtn.setAttribute('aria-expanded', 'false');
    }
    openSubmenuOwnerBtn = null;
    subButtons = [];
    subActiveIndex = -1;
    focusInSub = false;
    if (restoreFocus && mainActiveIndex >= 0 && mainButtons[mainActiveIndex]) {
      setActiveButton(mainButtons, mainActiveIndex, true);
    }
  }

  function setActiveButton(buttons, nextIdx, isMain) {
    buttons.forEach((btn, idx) => {
      btn.classList.toggle('is-active', idx === nextIdx);
    });
    if (isMain) mainActiveIndex = nextIdx;
    else subActiveIndex = nextIdx;
    const btn = buttons[nextIdx];
    if (btn && typeof btn.scrollIntoView === 'function') {
      btn.scrollIntoView({ block: 'nearest' });
    }
  }

  function pickItem(item) {
    if (!activeToken || !item || item.enabled === false) return;
    const token = activeToken;
    resetView();
    window.browserMenu?.pick?.(token, item.id);
  }

  function dismissMenu(click = null) {
    if (!activeToken) return;
    const token = activeToken;
    resetView();
    window.browserMenu?.dismiss?.(token, click);
  }

  function resetView() {
    activeToken = '';
    mainItems = [];
    mainButtons = [];
    mainActiveIndex = -1;
    closeSubmenu();
    hidePanel(menuEl);
  }

  function renderPinIcon(pinBtn, item) {
    if (!pinBtn || !item) return;
    const pinned = Boolean(item.pinned);
    pinBtn.classList.toggle('is-pinned', pinned);
    pinBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
    const tip = pinned ? '从工具栏取消固定' : '固定到工具栏';
    pinBtn.title = tip;
    pinBtn.setAttribute('aria-label', tip);
    pinBtn.innerHTML = '';
    const ic = makeIcon(pinned ? 'pin-filled' : 'pin');
    if (ic) pinBtn.appendChild(ic);
  }

  async function togglePinItem(item, pinBtn) {
    if (!activeToken || !item || !item.pinKey || !pinBtn || pinBtn.dataset.busy === '1') return;
    const token = activeToken;
    pinBtn.dataset.busy = '1';
    try {
      const res = await window.browserMenu?.togglePin?.(token, item.id);
      if (activeToken !== token) return;
      if (res && res.ok) {
        item.pinned = Boolean(res.pinned);
        renderPinIcon(pinBtn, item);
      }
    } catch {
      // 忽略异常，保留原状态
    } finally {
      if (pinBtn) delete pinBtn.dataset.busy;
    }
  }

  function buildList(panel, items, { header = null, isSubmenu = false } = {}) {
    panel.innerHTML = '';
    if (header && header.title) {
      const head = document.createElement('div');
      head.className = 'bm-head';
      const ic = document.createElement('span');
      ic.className = 'bm-head-ic';
      ic.appendChild(makeIcon('folder'));
      const title = document.createElement('span');
      title.className = 'bm-head-title';
      title.textContent = header.title;
      head.appendChild(ic);
      head.appendChild(title);
      if (Number.isFinite(header.count)) {
        const cnt = document.createElement('span');
        cnt.className = 'bm-head-count';
        cnt.textContent = String(header.count);
        head.appendChild(cnt);
      }
      panel.appendChild(head);
    }

    const list = document.createElement('div');
    list.className = 'bm-list';
    const hasLead = items.some((it) => it && it.type !== 'separator' && (it.icon || it.type === 'radio' || it.type === 'checkbox'));
    const hasPin = !isSubmenu && items.some((it) => it && it.type !== 'separator' && it.pinKey);
    const buttons = [];

    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'separator') {
        const sep = document.createElement('div');
        sep.className = 'bm-sep';
        sep.setAttribute('role', 'separator');
        list.appendChild(sep);
        continue;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bm-item';
      btn.dataset.id = item.id;
      const hasSub = Array.isArray(item.submenu) && item.submenu.length > 0;
      const role = item.type === 'radio' ? 'menuitemradio' : (item.type === 'checkbox' ? 'menuitemcheckbox' : 'menuitem');
      btn.setAttribute('role', role);
      if (item.type === 'radio' || item.type === 'checkbox') {
        btn.setAttribute('aria-checked', item.checked ? 'true' : 'false');
        if (item.checked) btn.classList.add('is-checked');
      }
      if (hasSub) {
        btn.setAttribute('aria-haspopup', 'menu');
        btn.setAttribute('aria-expanded', 'false');
      }
      if (item.danger) btn.classList.add('is-danger');
      if (item.enabled === false) btn.disabled = true;
      if (item.toolTip) btn.title = item.toolTip;

      if (hasLead) {
        const lead = document.createElement('span');
        lead.className = 'bm-lead';
        if (item.type === 'radio' && item.checked) {
          const dot = document.createElement('span');
          dot.className = 'bm-radio-dot';
          lead.appendChild(dot);
        } else if (item.type === 'checkbox' && item.checked) {
          lead.appendChild(makeIcon('check'));
        } else if (item.icon) {
          const ic = makeIcon(item.icon);
          if (ic) lead.appendChild(ic);
        }
        btn.appendChild(lead);
      }

      const labelEl = document.createElement('span');
      labelEl.className = 'bm-label';
      labelEl.textContent = item.label || '';
      btn.appendChild(labelEl);

      if (item.shortcut && !hasSub) {
        const kbd = document.createElement('span');
        kbd.className = 'bm-kbd';
        kbd.textContent = item.shortcut;
        btn.appendChild(kbd);
      }

      if (hasSub) {
        const caret = document.createElement('span');
        caret.className = 'bm-caret';
        caret.appendChild(makeIcon('caret'));
        btn.appendChild(caret);
      }

      const idx = buttons.length;
      btn._bmItem = item;
      buttons.push(btn);

      btn.addEventListener('mouseenter', () => {
        if (btn.disabled) return;
        if (!isSubmenu) {
          focusInSub = false;
          setActiveButton(mainButtons, idx, true);
          if (hasSub) {
            openSubmenu(btn, item.submenu);
          } else {
            closeSubmenu();
          }
        } else {
          focusInSub = true;
          setActiveButton(subButtons, idx, false);
        }
      });

      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (btn.disabled) return;
        if (hasSub) {
          if (openSubmenuOwnerBtn === btn && !submenuEl.hidden) {
            closeSubmenu();
          } else {
            openSubmenu(btn, item.submenu);
          }
          return;
        }
        pickItem(item);
      });

      if (hasPin) {
        const row = document.createElement('div');
        row.className = 'bm-row';
        row.appendChild(btn);
        if (item.pinKey) {
          const pinBtn = document.createElement('button');
          pinBtn.type = 'button';
          pinBtn.className = 'bm-pin-btn';
          pinBtn.dataset.pinKey = item.pinKey;
          renderPinIcon(pinBtn, item);
          btn._bmPinBtn = pinBtn;
          pinBtn.addEventListener('mouseenter', () => {
            focusInSub = false;
            setActiveButton(mainButtons, idx, true);
            closeSubmenu();
          });
          pinBtn.addEventListener('mousedown', (ev) => {
            ev.stopPropagation();
          });
          pinBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            ev.preventDefault();
            void togglePinItem(item, pinBtn);
          });
          row.appendChild(pinBtn);
        } else {
          const spacer = document.createElement('span');
          spacer.className = 'bm-pin-spacer';
          spacer.setAttribute('aria-hidden', 'true');
          row.appendChild(spacer);
        }
        list.appendChild(row);
      } else {
        list.appendChild(btn);
      }
    }

    panel.appendChild(list);
    return buttons;
  }

  function openSubmenu(ownerBtn, items, { focusFirst = false } = {}) {
    if (!ownerBtn || !Array.isArray(items) || !items.length) return;
    if (openSubmenuOwnerBtn && openSubmenuOwnerBtn !== ownerBtn) {
      openSubmenuOwnerBtn.setAttribute('aria-expanded', 'false');
    }
    openSubmenuOwnerBtn = ownerBtn;
    ownerBtn.setAttribute('aria-expanded', 'true');
    subButtons = buildList(submenuEl, items, { isSubmenu: true });
    subActiveIndex = -1;

    submenuEl.style.visibility = 'hidden';
    submenuEl.hidden = false;
    submenuEl.style.left = '0px';
    submenuEl.style.top = '0px';

    const rowEl = ownerBtn.closest('.bm-row');
    const parentRect = (rowEl || ownerBtn).getBoundingClientRect();
    const menuRect = menuEl.getBoundingClientRect();
    const subW = submenuEl.offsetWidth || 184;
    const subH = submenuEl.offsetHeight || 100;
    let left = rowEl ? menuRect.right + 4 : parentRect.right - 2;
    if (left + subW > viewportW - VIEWPORT_MARGIN) {
      left = rowEl ? menuRect.left - subW - 4 : parentRect.left - subW + 2;
    }
    const top = parentRect.top - 5;
    const pos = clampPosition(left, top, subW, subH, viewportW, viewportH);
    submenuEl.style.left = pos.left + 'px';
    submenuEl.style.top = pos.top + 'px';
    submenuEl.style.visibility = 'visible';
    submenuEl.classList.remove('is-animating');
    void submenuEl.offsetWidth;
    submenuEl.classList.add('is-animating');

    if (focusFirst) {
      const firstIdx = subButtons.findIndex((b) => !b.disabled);
      if (firstIdx >= 0) {
        focusInSub = true;
        setActiveButton(subButtons, firstIdx, false);
      }
    }
  }

  function openMenu(data) {
    if (!data || !Array.isArray(data.items)) return;
    resetView();
    activeToken = String(data.token || '');
    viewportW = Math.max(100, Number(data.viewportWidth) || window.innerWidth || 1280);
    viewportH = Math.max(100, Number(data.viewportHeight) || window.innerHeight || 720);
    mainItems = data.items;

    applyAppearance(data.appearance || {});
    mainButtons = buildList(menuEl, mainItems, { header: data.header || null, isSubmenu: false });
    mainActiveIndex = -1;

    menuEl.style.visibility = 'hidden';
    menuEl.hidden = false;
    menuEl.style.left = '0px';
    menuEl.style.top = '0px';

    const menuW = menuEl.offsetWidth || 200;
    const menuH = menuEl.offsetHeight || 120;
    const anchorX = Number.isFinite(data.x) ? data.x : VIEWPORT_MARGIN;
    const anchorY = Number.isFinite(data.y) ? data.y : VIEWPORT_MARGIN;
    let left = data.alignRight ? anchorX - menuW : anchorX;
    let top = anchorY;
    if (top + menuH > viewportH - VIEWPORT_MARGIN && anchorY - menuH >= VIEWPORT_MARGIN) {
      top = anchorY - menuH;
    }
    const pos = clampPosition(left, top, menuW, menuH, viewportW, viewportH);
    menuEl.style.left = pos.left + 'px';
    menuEl.style.top = pos.top + 'px';
    menuEl.style.visibility = 'visible';
    menuEl.classList.remove('is-animating');
    void menuEl.offsetWidth;
    menuEl.classList.add('is-animating');
    menuEl.focus?.();
  }

  function moveFocus(buttons, currentIdx, delta, isMain) {
    if (!buttons.length) return;
    const enabled = [];
    for (let i = 0; i < buttons.length; i++) {
      if (!buttons[i].disabled) enabled.push(i);
    }
    if (!enabled.length) return;
    if (currentIdx < 0) {
      setActiveButton(buttons, delta >= 0 ? enabled[0] : enabled[enabled.length - 1], isMain);
      return;
    }
    const pos = enabled.indexOf(currentIdx);
    const nextPos = pos < 0 ? 0 : (pos + delta + enabled.length) % enabled.length;
    setActiveButton(buttons, enabled[nextPos], isMain);
  }

  backdrop?.addEventListener('mousedown', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const modifiers = [];
    if (ev.shiftKey) modifiers.push('shift');
    if (ev.ctrlKey) modifiers.push('control');
    if (ev.altKey) modifiers.push('alt');
    if (ev.metaKey) modifiers.push('meta');
    dismissMenu({
      x: Math.round(ev.clientX),
      y: Math.round(ev.clientY),
      button: ev.button,
      modifiers,
    });
  });

  document.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
  });

  document.addEventListener('keydown', (ev) => {
    if (!activeToken) return;
    const inSub = focusInSub && !submenuEl.hidden && subButtons.length > 0;
    const buttons = inSub ? subButtons : mainButtons;
    const cur = inSub ? subActiveIndex : mainActiveIndex;
    const isMain = !inSub;

    if (ev.key === 'Escape') {
      ev.preventDefault();
      if (inSub) {
        closeSubmenu({ restoreFocus: true });
      } else {
        dismissMenu();
      }
      return;
    }
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      moveFocus(buttons, cur, 1, isMain);
      return;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      moveFocus(buttons, cur, -1, isMain);
      return;
    }
    if (ev.key === 'Home') {
      ev.preventDefault();
      const first = buttons.findIndex((b) => !b.disabled);
      if (first >= 0) setActiveButton(buttons, first, isMain);
      return;
    }
    if (ev.key === 'End') {
      ev.preventDefault();
      for (let i = buttons.length - 1; i >= 0; i--) {
        if (!buttons[i].disabled) {
          setActiveButton(buttons, i, isMain);
          break;
        }
      }
      return;
    }
    if (ev.key === 'ArrowRight' && isMain && cur >= 0) {
      const btn = mainButtons[cur];
      const item = btn?._bmItem;
      if (item && Array.isArray(item.submenu) && item.submenu.length) {
        ev.preventDefault();
        openSubmenu(btn, item.submenu, { focusFirst: true });
      }
      return;
    }
    if (ev.key === 'ArrowLeft' && inSub) {
      ev.preventDefault();
      closeSubmenu({ restoreFocus: true });
      return;
    }
    if (isMain && cur >= 0 && (ev.key === 'p' || ev.key === 'P') && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      const btn = mainButtons[cur];
      const item = btn?._bmItem;
      if (btn?._bmPinBtn && item?.pinKey) {
        ev.preventDefault();
        void togglePinItem(item, btn._bmPinBtn);
      }
      return;
    }
    if ((ev.key === 'Enter' || ev.key === ' ') && cur >= 0) {
      ev.preventDefault();
      const btn = buttons[cur];
      const item = btn?._bmItem;
      if (!btn || btn.disabled || !item) return;
      if (Array.isArray(item.submenu) && item.submenu.length) {
        openSubmenu(btn, item.submenu, { focusFirst: true });
      } else {
        pickItem(item);
      }
    }
  });

  window.browserMenu?.onOpen?.(openMenu);
  window.browserMenu?.onClose?.((token) => {
    if (token && activeToken && token !== activeToken) return;
    resetView();
  });
})();
