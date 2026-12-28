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

      list.appendChild(btn);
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

    const parentRect = ownerBtn.getBoundingClientRect();
    const subW = submenuEl.offsetWidth || 184;
    const subH = submenuEl.offsetHeight || 100;
    let left = parentRect.right - 2;
    if (left + subW > viewportW - VIEWPORT_MARGIN) {
      left = parentRect.left - subW + 2;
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
