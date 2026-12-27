// space-switcher.js —— 居中四空间快速切换：按住修饰键呼出并循环预选，松开即提交
// 为什么单独维护 heldMods 而不只读 KeyboardEvent：从内置浏览器/学习空间原生视图呼出时，
// 物理 Alt 键在原生层被拦截，渲染层收不到那次 keydown，只能靠 keyup/兜底回调提交。
window.SpaceSwitcher = (() => {
  const MRU_KEY = 'myide-space-mru';
  // 固定 4 空间与底栏 #sb-space-dock 同源，避免两处图标/文案漂移
  const SPACES = [
    { id: 'dev', name: '开发', fullName: '开发空间', icon: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3l-2 10"/></svg>' },
    { id: 'bookshelf', name: '阅读', fullName: '阅读空间', icon: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5C5.8 2.1 3.5 2 1.5 2.8v10C3.6 12 5.8 12.2 8 13.5c2.2-1.3 4.4-1.5 6.5-.7v-10C12.5 2 10.2 2.1 8 3.5zM8 3.5v10"/></svg>' },
    { id: 'study', name: '学习', fullName: '学习空间', icon: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.8" width="12" height="10.4" rx="1.6"/><path d="M6.4 5.7l4.2 2.3-4.2 2.3z"/></svg>' },
    { id: 'browser', name: '浏览器', fullName: '浏览器空间', icon: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><path d="M2.4 8h11.2M8 2.4c1.8 2 1.8 9.2 0 11.2M8 2.4c-1.8 2-1.8 9.2 0 11.2"/></svg>' },
  ];
  const SPACE_BY_ID = new Map(SPACES.map((space) => [space.id, space]));
  const DEFAULT_ORDER = SPACES.map((space) => space.id);
  let open = false;
  let order = [];
  let selectedIdx = 0;
  let holdModifier = null;
  let overlay = null;
  const heldMods = new Set();

  function readOrder() {
    let stored = [];
    try {
      const raw = JSON.parse(localStorage.getItem(MRU_KEY) || '[]');
      stored = Array.isArray(raw) ? raw : [];
    } catch {}
    const cleaned = [];
    for (const id of stored) {
      if (typeof id === 'string' && SPACE_BY_ID.has(id) && !cleaned.includes(id)) cleaned.push(id);
    }
    for (const id of DEFAULT_ORDER) if (!cleaned.includes(id)) cleaned.push(id);
    return cleaned;
  }

  function saveOrder(list) {
    try { localStorage.setItem(MRU_KEY, JSON.stringify(list)); } catch {}
  }

  function getOrder() {
    const list = readOrder();
    const current = window.App?.getSpaceMode?.();
    // 当前所在空间永远排在首位，正向 trigger 选索引 1 才是「上一次空间」
    if (current && SPACE_BY_ID.has(current)) {
      const idx = list.indexOf(current);
      if (idx > 0) {
        list.splice(idx, 1);
        list.unshift(current);
      }
    }
    return list;
  }

  function recordSpace(mode) {
    if (!SPACE_BY_ID.has(mode)) return;
    const list = readOrder();
    if (list[0] === mode) return;
    list.splice(list.indexOf(mode), 1);
    list.unshift(mode);
    saveOrder(list);
  }

  function ensureOverlay() {
    if (overlay && overlay.isConnected) return overlay;
    overlay = document.getElementById('space-switcher-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'space-switcher-overlay';
      overlay.className = 'hidden';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-label', '切换工作空间');
      overlay.innerHTML = '<div class="space-sw-dialog"><div class="space-sw-title">工作空间</div><div class="space-sw-row" role="listbox"></div><div class="space-sw-footer"></div></div>';
      document.body.appendChild(overlay);
    }
    if (!overlay.__spaceSwClickBound) {
      overlay.__spaceSwClickBound = true;
      overlay.addEventListener('click', (event) => {
        if (event.target === overlay) cancel();
      });
    }
    return overlay;
  }

  function resolveBindModifier() {
    const keys = window.Shortcuts?.effectiveKeys?.('space-switcher');
    if (!Array.isArray(keys) || !keys.length) return null;
    const parts = String(keys[0] || '').toLowerCase().split('+');
    if (parts.includes('alt')) return 'alt';
    if (parts.includes('ctrl')) return 'ctrl';
    return null;
  }

  function modifierLabel(modifier) {
    if (modifier === 'ctrl') return 'Ctrl';
    if (modifier === 'alt') return 'Alt';
    return '';
  }

  function footerText() {
    const label = modifierLabel(holdModifier);
    if (label) return '松开 ' + label + ' 切换 · Q / ← → 选择 · Shift+Q 反向 · Esc 取消';
    return 'Enter / 点击切换 · ← → 选择 · Esc 取消';
  }

  // 原地切换选中态：只更新 .selected 与 aria-selected，不销毁重建卡片。
  function syncSelection() {
    const el = overlay;
    const row = el && el.querySelector('.space-sw-row');
    if (!row) return;
    for (const card of row.children) {
      const idx = Number(card.dataset.spaceIndex);
      const on = idx === selectedIdx;
      card.classList.toggle('selected', on);
      card.setAttribute('aria-selected', String(on));
    }
    const footer = el.querySelector('.space-sw-footer');
    if (footer) footer.textContent = footerText();
  }

  // 弹窗打开时只构建一次 4 张 .space-sw-card；后续选中切换走 syncSelection() 原地更新。
  function render() {
    const el = ensureOverlay();
    const row = el.querySelector('.space-sw-row');
    const footer = el.querySelector('.space-sw-footer');
    if (!row) return;
    const current = window.App?.getSpaceMode?.();
    const sameOrder = row.children.length === order.length &&
      order.every((id, idx) => row.children[idx] && row.children[idx].dataset.space === id);
    if (sameOrder) {
      syncSelection();
      return;
    }
    row.replaceChildren();
    order.forEach((id, idx) => {
      const space = SPACE_BY_ID.get(id);
      if (!space) return;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'space-sw-card' + (idx === selectedIdx ? ' selected' : '');
      card.dataset.space = id;
      card.dataset.spaceIndex = String(idx);
      card.setAttribute('role', 'option');
      card.setAttribute('aria-selected', String(idx === selectedIdx));
      card.title = space.fullName;
      card.innerHTML = space.icon + '<span class="space-sw-name">' + space.name + '</span>' +
        (id === current ? '<span class="space-sw-current-dot" aria-hidden="true"></span>' : '');
      card.addEventListener('mouseenter', () => {
        const index = Number(card.dataset.spaceIndex);
        if (!open || selectedIdx === index) return;
        selectedIdx = index;
        syncSelection();
      });
      card.addEventListener('click', (event) => {
        event.stopPropagation();
        selectedIdx = Number(card.dataset.spaceIndex);
        commit();
      });
      row.appendChild(card);
    });
    if (footer) footer.textContent = footerText();
  }

  function closeVisual() {
    if (overlay) overlay.classList.add('hidden');
    open = false;
    holdModifier = null;
    selectedIdx = 0;
    order = [];
    window.BrowserPanel?.syncOverlay?.();
  }

  function cancel() {
    if (!open) return;
    closeVisual();
  }

  function commit() {
    if (!open) return;
    const pickedId = order[selectedIdx];
    const current = window.App?.getSpaceMode?.();
    closeVisual();
    if (!pickedId || pickedId === current) return;
    window.App?.switchSpace?.(pickedId);
  }

  function trigger(direction = 1) {
    if (window.Modal?.stack?.length) return;
    if (window.Shortcuts?.isCapturing?.()) return;
    if (document.querySelector('dialog[open]')) return;
    if (document.querySelector('.img-lightbox')) return;
    if (!open) {
      order = getOrder();
      const size = order.length;
      if (!size) return;
      selectedIdx = ((0 + direction) % size + size) % size;
      holdModifier = heldMods.has('alt') ? 'alt' : heldMods.has('ctrl') ? 'ctrl' : resolveBindModifier();
      open = true;
      ensureOverlay().classList.remove('hidden');
      render();
      window.BrowserPanel?.syncOverlay?.();
      return;
    }
    const len = order.length;
    if (!len) return;
    selectedIdx = ((selectedIdx + direction) % len + len) % len;
    render();
  }

  function handleModifierRelease(mod) {
    if (!open) return;
    if (!mod || mod === holdModifier) commit();
  }

  document.addEventListener('keydown', (event) => {
    const key = String(event.key || '').toLowerCase();
    if (key === 'alt' || event.altKey) heldMods.add('alt');
    if (key === 'control' || key === 'meta' || event.ctrlKey || event.metaKey) heldMods.add('ctrl');
    if (!open) return;
    if (key === 'alt' || key === 'control' || key === 'meta' || key === 'shift') {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // 展开期间必须把键盘事件截在宿主层，不能让方向/回车穿透到编辑器或终端
    event.preventDefault();
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (key === 'escape') { cancel(); return; }
    // 弹窗展开后 Q 继续在本轮固定快照内循环；真实宿主已由 Shortcuts 的 toolJump 先拦走，
    // 这里同时兜住未初始化 ToolStrip 的场景（否则捕获层 stopPropagation 会吞掉第二次 Q）。
    if (key === 'q' || event.code === 'KeyQ') {
      selectedIdx = ((selectedIdx + (event.shiftKey ? -1 : 1)) % order.length + order.length) % order.length;
      render();
      return;
    }
    if (key === 'arrowright' || key === 'arrowdown' || (key === 'tab' && !event.shiftKey)) {
      selectedIdx = ((selectedIdx + 1) % order.length + order.length) % order.length;
      render();
      return;
    }
    if (key === 'arrowleft' || key === 'arrowup' || (key === 'tab' && event.shiftKey)) {
      selectedIdx = ((selectedIdx - 1) % order.length + order.length) % order.length;
      render();
      return;
    }
    if (key === 'enter' || key === ' ' || event.code === 'Space') commit();
  }, true);

  document.addEventListener('keyup', (event) => {
    const key = String(event.key || '').toLowerCase();
    const mod = key === 'alt' ? 'alt' : (key === 'control' || key === 'meta') ? 'ctrl' : null;
    if (key === 'alt') heldMods.delete('alt');
    if (key === 'control' || key === 'meta') heldMods.delete('ctrl');
    if (!open) return;
    if (mod && (!holdModifier || mod === holdModifier)) {
      event.preventDefault();
      event.stopPropagation();
      commit();
    }
  }, true);

  window.addEventListener('blur', () => {
    heldMods.clear();
    if (open) cancel();
  });

  return { trigger, recordSpace, getOrder, commit, cancel, handleModifierRelease, isOpen: () => open };
})();
