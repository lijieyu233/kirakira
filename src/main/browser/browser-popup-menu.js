'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { randomUUID } = require('crypto');

const SHORTCUT_RE = /\s+\(((?:Ctrl|Alt|Shift|Cmd|Meta)\+[^)]+|F\d{1,2})\)$/;
const ALLOWED_ICONS = new Set([
  'bookmark', 'open-all', 'manage', 'folder',
  'find', 'zoom', 'appearance', 'fullscreen', 'popout', 'open-default',
  'proxy', 'bili-purify', 'favbar', 'history', 'trash', 'devtools',
  '',
]);

function unescapeMnemonic(label) {
  return String(label || '').replace(/&&/g, '&');
}

function splitLabelAndShortcut(rawLabel, explicitShortcut) {
  const unescaped = unescapeMnemonic(rawLabel);
  if (typeof explicitShortcut === 'string' && explicitShortcut.trim()) {
    return { label: unescaped, shortcut: explicitShortcut.trim() };
  }
  const m = SHORTCUT_RE.exec(unescaped);
  if (!m) return { label: unescaped, shortcut: '' };
  return {
    label: unescaped.slice(0, m.index).trim(),
    shortcut: m[1].trim(),
  };
}

function serializeItems(template) {
  const actions = new Map();
  const pinActions = new Map();
  const build = (list, prefix) => {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item !== 'object') continue;
      if (item.visible === false) continue;
      const type = ['normal', 'separator', 'radio', 'checkbox'].includes(item.type)
        ? item.type
        : 'normal';
      if (type === 'separator') {
        if (out.length === 0 || out[out.length - 1].type === 'separator') continue;
        out.push({ id: `${prefix}${i}`, type: 'separator' });
        continue;
      }
      const id = `${prefix}${i}`;
      const { label, shortcut } = splitLabelAndShortcut(item.label, item.shortcut);
      const hasSubmenu = Array.isArray(item.submenu) && item.submenu.length > 0;
      const submenu = hasSubmenu ? build(item.submenu, `${id}-`) : null;
      const icon = typeof item.icon === 'string' && ALLOWED_ICONS.has(item.icon) ? item.icon : '';
      const serialized = {
        id,
        type,
        label,
        enabled: item.enabled !== false,
        checked: Boolean(item.checked),
        toolTip: typeof item.toolTip === 'string' ? item.toolTip : '',
        icon,
        danger: Boolean(item.danger),
        shortcut,
      };
      if (typeof item.pinKey === 'string' && item.pinKey.trim() && typeof item.onTogglePin === 'function') {
        serialized.pinKey = item.pinKey.trim();
        serialized.pinned = Boolean(item.pinned);
        pinActions.set(id, item.onTogglePin);
      }
      if (submenu && submenu.length > 0) {
        serialized.submenu = submenu;
      } else if (typeof item.click === 'function') {
        actions.set(id, item.click);
      }
      out.push(serialized);
    }
    while (out.length > 0 && out[out.length - 1].type === 'separator') {
      out.pop();
    }
    return out;
  };
  return { items: build(template, 'm'), actions, pinActions };
}

const ALLOWED_MODIFIERS = new Set(['shift', 'control', 'alt', 'meta']);
const BUTTON_NAMES = ['left', 'middle', 'right'];

function normalizeAnchorRect(rect) {
  if (!rect || typeof rect !== 'object') return null;
  const x = Number(rect.x);
  const y = Number(rect.y);
  const width = Number(rect.width);
  const height = Number(rect.height);
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

function isPointInRect(x, y, rect) {
  if (!rect) return false;
  return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
}

function sanitizeModifiers(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const m of list) {
    if (typeof m === 'string' && ALLOWED_MODIFIERS.has(m) && !out.includes(m)) {
      out.push(m);
    }
  }
  return out;
}

function findChildViewAt(win, x, y, excludeView) {
  const children = win?.contentView?.children;
  if (!Array.isArray(children) || !children.length) return null;
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i];
    if (!child || child === excludeView) continue;
    if (child.webContents && child.webContents === win.webContents) continue;
    if (typeof child.getVisible === 'function') {
      try { if (child.getVisible() === false) continue; } catch {}
    }
    let bounds = null;
    try { bounds = typeof child.getBounds === 'function' ? child.getBounds() : null; } catch {}
    if (!bounds || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) continue;
    if (bounds.width <= 0 || bounds.height <= 0) continue;
    if (isPointInRect(x, y, bounds)) {
      return { view: child, bounds };
    }
  }
  return null;
}

function normalizeFileUrl(raw) {
  const s = String(raw || '');
  return s.replace(/^(file:\/\/\/)([a-zA-Z])(:\/|%3A\/)/, (_m, p, d, sep) => `${p}${d.toLowerCase()}${sep}`);
}

function createService({ ipcMain, WebContentsView, getAppearance = async () => ({}) } = {}) {
  const menuHtmlPath = path.join(__dirname, '../../../renderer/browser-menu.html');
  const preloadPath = path.join(__dirname, 'browser-popup-menu-preload.js');
  const allowedURL = normalizeFileUrl(pathToFileURL(menuHtmlPath).href);
  const pool = new WeakMap();
  const entries = new Set();
  let active = null;
  let popupSeq = 0;
  let ipcBound = false;

  const isWinAlive = (win) => {
    try { return !!(win && !win.isDestroyed?.()); } catch { return false; }
  };
  const isWcAlive = (wc) => {
    try { return !!(wc && !wc.isDestroyed?.()); } catch { return false; }
  };

  function cleanupActiveListeners(state) {
    if (!state || !Array.isArray(state.unsubs)) return;
    for (const fn of state.unsubs) {
      try { fn(); } catch {}
    }
    state.unsubs.length = 0;
  }

  function detachActiveView(state) {
    if (!state) return;
    const { win, entry } = state;
    if (isWinAlive(win) && win.contentView && typeof win.contentView.removeChildView === 'function') {
      try { win.contentView.removeChildView(entry.view); } catch {}
    }
    if (entry && isWcAlive(entry.view?.webContents)) {
      try { entry.view.webContents.send('browser-menu:close', state.token); } catch {}
    }
  }

  function maybeForwardOutsideClick(snapshot, click) {
    if (!snapshot || !click || typeof click !== 'object') return false;
    const { win, entry, anchorRect, contentW, contentH } = snapshot;
    if (!isWinAlive(win)) return false;
    const x = Math.round(Number(click.x));
    const y = Math.round(Number(click.y));
    const button = Number(click.button);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (x < 0 || y < 0 || x >= contentW || y >= contentH) return false;
    if (button !== 0 && button !== 1 && button !== 2) return false;
    // 左键点回原触发按钮仅收起弹窗（toggle 语义），不穿透以免重复打开
    if (button === 0 && isPointInRect(x, y, anchorRect)) return false;

    const modifiers = sanitizeModifiers(click.modifiers);
    const buttonName = BUTTON_NAMES[button];
    const childHit = findChildViewAt(win, x, y, entry?.view);
    let targetWc = null;
    let tx = 0;
    let ty = 0;
    if (childHit) {
      // 网页区仅穿透右键以支持新位置弹出右键菜单；左/中键只关菜单防误触链接
      if (button !== 2) return false;
      targetWc = childHit.view?.webContents;
      const bw = Math.max(1, Math.round(childHit.bounds.width));
      const bh = Math.max(1, Math.round(childHit.bounds.height));
      tx = Math.max(0, Math.min(Math.round(x - childHit.bounds.x), bw - 1));
      ty = Math.max(0, Math.min(Math.round(y - childHit.bounds.y), bh - 1));
    } else {
      targetWc = win.webContents;
      tx = Math.max(0, Math.min(x, Math.max(0, contentW - 1)));
      ty = Math.max(0, Math.min(y, Math.max(0, contentH - 1)));
    }
    if (!isWcAlive(targetWc) || typeof targetWc.sendInputEvent !== 'function') return false;

    setImmediate(() => {
      if (active || !isWinAlive(win) || !isWcAlive(targetWc)) return;
      try { targetWc.focus?.(); } catch {}
      try {
        targetWc.sendInputEvent({ type: 'mouseMove', x: tx, y: ty, modifiers });
        targetWc.sendInputEvent({ type: 'mouseDown', x: tx, y: ty, button: buttonName, clickCount: 1, modifiers });
        targetWc.sendInputEvent({ type: 'mouseUp', x: tx, y: ty, button: buttonName, clickCount: 1, modifiers });
      } catch {}
    });
    return true;
  }

  function closeActive(reason, extra = {}) {
    if (!active) return false;
    const state = active;
    active = null;
    if (state.settled) return false;
    state.settled = true;
    cleanupActiveListeners(state);
    detachActiveView(state);
    if (reason === 'pick') {
      try {
        if (typeof extra.action === 'function') extra.action();
      } finally {
        state.resolve({ picked: true, id: extra.id });
      }
      return true;
    }
    try {
      if (typeof state.onCancel === 'function') state.onCancel();
    } finally {
      state.resolve({ cancelled: true });
    }
    return true;
  }

  function dismiss(win) {
    if (!active) return false;
    if (win && active.win !== win) return false;
    return closeActive('cancel');
  }

  function isAuthorizedSender(event, token) {
    if (!active || active.settled) return false;
    if (typeof token !== 'string' || token !== active.token) return false;
    const wc = active.entry?.view?.webContents;
    if (!isWcAlive(wc)) return false;
    if (!event || event.sender !== wc) return false;
    if (event.senderFrame !== event.sender.mainFrame) return false;
    let url = '';
    try { url = normalizeFileUrl(event.sender.getURL()); } catch { return false; }
    return url === allowedURL;
  }

  function bindIpc() {
    if (ipcBound || !ipcMain || typeof ipcMain.handle !== 'function') return;
    ipcBound = true;
    ipcMain.handle('browser-menu:pick', (event, token, id) => {
      if (!isAuthorizedSender(event, token)) {
        return { ok: false, errorCode: 'INVALID_MENU_SENDER' };
      }
      if (typeof id !== 'string' || !id) {
        return { ok: false, errorCode: 'INVALID_MENU_ITEM' };
      }
      const action = active.actions.get(id);
      if (!action) {
        return { ok: false, errorCode: 'MENU_ITEM_NOT_FOUND' };
      }
      closeActive('pick', { id, action });
      return { ok: true };
    });
    ipcMain.handle('browser-menu:toggle-pin', async (event, token, id) => {
      if (!isAuthorizedSender(event, token)) {
        return { ok: false, errorCode: 'INVALID_MENU_SENDER' };
      }
      if (typeof id !== 'string' || !id) {
        return { ok: false, errorCode: 'INVALID_MENU_ITEM' };
      }
      const handler = active.pinActions?.get(id);
      if (!handler) {
        return { ok: false, errorCode: 'PIN_ITEM_NOT_FOUND' };
      }
      try {
        const res = await handler();
        return { ok: true, pinned: Boolean(res?.pinned) };
      } catch {
        return { ok: false, errorCode: 'PIN_TOGGLE_FAILED' };
      }
    });
    ipcMain.handle('browser-menu:dismiss', (event, token, click) => {
      if (!isAuthorizedSender(event, token)) {
        return { ok: false, errorCode: 'INVALID_MENU_SENDER' };
      }
      const snapshot = active;
      closeActive('cancel');
      maybeForwardOutsideClick(snapshot, click);
      return { ok: true };
    });
  }

  function destroyEntry(win, entry) {
    if (!entry || entry.disposed) return;
    entry.disposed = true;
    if (active && active.entry === entry) {
      closeActive('cancel');
    }
    entries.delete(entry);
    if (win && pool.get(win) === entry) {
      pool.delete(win);
    }
    if (isWinAlive(win) && win.contentView && typeof win.contentView.removeChildView === 'function') {
      try { win.contentView.removeChildView(entry.view); } catch {}
    }
    const wc = entry.view?.webContents;
    if (isWcAlive(wc) && typeof wc.close === 'function') {
      try { wc.close(); } catch {}
    }
  }

  async function ensureView(win) {
    let entry = pool.get(win);
    if (entry && !entry.disposed && isWcAlive(entry.view?.webContents)) {
      if (entry.loadPromise) await entry.loadPromise;
      return entry;
    }
    if (entry) destroyEntry(win, entry);

    const view = new WebContentsView({
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        partition: 'browser-popup-menu',
      },
    });
    try { view.setBackgroundColor?.('#00000000'); } catch {}
    const wc = view.webContents;
    entry = {
      win,
      view,
      loaded: false,
      disposed: false,
      loadPromise: null,
    };
    pool.set(win, entry);
    entries.add(entry);

    if (typeof wc.setWindowOpenHandler === 'function') {
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    }
    if (typeof wc.on === 'function') {
      wc.on('will-navigate', (event, targetUrl) => {
        if (normalizeFileUrl(targetUrl) !== allowedURL) {
          try { event.preventDefault?.(); } catch {}
        }
      });
    }
    if (typeof wc.once === 'function') {
      const onGone = () => destroyEntry(win, entry);
      wc.once('destroyed', onGone);
      wc.once('render-process-gone', onGone);
    }
    if (typeof win.once === 'function') {
      win.once('closed', () => destroyEntry(win, entry));
    }

    entry.loadPromise = Promise.resolve()
      .then(() => wc.loadFile(menuHtmlPath))
      .then(() => {
        entry.loaded = true;
        entry.loadPromise = null;
        return entry;
      })
      .catch((error) => {
        entry.loadPromise = null;
        destroyEntry(win, entry);
        throw error;
      });
    return entry.loadPromise;
  }

  async function popup(win, template, options = {}) {
    bindIpc();
    const mySeq = ++popupSeq;
    const onCancel = typeof options.onCancel === 'function' ? options.onCancel : null;
    if (!isWinAlive(win) || !WebContentsView) {
      if (onCancel) onCancel();
      return { cancelled: true };
    }
    if (active) closeActive('cancel');

    const { items, actions, pinActions } = serializeItems(template);
    if (!items.length) {
      if (onCancel) onCancel();
      return { cancelled: true };
    }

    const [entry, appearance] = await Promise.all([
      ensureView(win),
      Promise.resolve(getAppearance(win)).catch(() => ({})),
    ]);

    if (mySeq !== popupSeq) {
      if (onCancel) onCancel();
      return { cancelled: true };
    }
    if (active) closeActive('cancel');

    if (!isWinAlive(win) || !entry || entry.disposed || !isWcAlive(entry.view?.webContents)) {
      if (onCancel) onCancel();
      return { cancelled: true };
    }

    const view = entry.view;
    const wc = view.webContents;
    const size = typeof win.getContentSize === 'function' ? win.getContentSize() : [1280, 720];
    const contentW = Math.max(1, Math.round(Number(size[0]) || 1));
    const contentH = Math.max(1, Math.round(Number(size[1]) || 1));

    try { view.setBackgroundColor?.('#00000000'); } catch {}
    try { view.setBounds?.({ x: 0, y: 0, width: contentW, height: contentH }); } catch {}
    try { if (typeof wc.setZoomFactor === 'function') wc.setZoomFactor(1); } catch {}
    try { win.contentView?.addChildView?.(view); } catch (error) {
      if (onCancel) onCancel();
      throw error;
    }

    const token = randomUUID();
    return await new Promise((resolve) => {
      const state = {
        token,
        win,
        entry,
        actions,
        pinActions,
        onCancel,
        resolve,
        anchorRect: normalizeAnchorRect(options.anchorRect),
        contentW,
        contentH,
        settled: false,
        unsubs: [],
      };
      active = state;

      const onWinEvent = () => {
        if (active === state) closeActive('cancel');
      };
      const events = ['blur', 'resize', 'move', 'minimize', 'hide', 'close', 'closed'];
      if (typeof win.on === 'function') {
        for (const ev of events) {
          win.on(ev, onWinEvent);
          state.unsubs.push(() => {
            try { win.removeListener?.(ev, onWinEvent); } catch {}
          });
        }
      }

      try {
        wc.send('browser-menu:open', {
          token,
          x: Number.isFinite(options.x) ? Math.round(options.x) : 0,
          y: Number.isFinite(options.y) ? Math.round(options.y) : 0,
          alignRight: Boolean(options.alignRight),
          header: options.header && typeof options.header === 'object' ? {
            title: String(options.header.title || ''),
            count: Number.isFinite(options.header.count) ? Number(options.header.count) : undefined,
          } : null,
          viewportWidth: contentW,
          viewportHeight: contentH,
          items,
          appearance: appearance && typeof appearance === 'object' ? appearance : {},
        });
        if (typeof win.isVisible !== 'function' || win.isVisible()) {
          wc.focus?.();
        }
      } catch {
        closeActive('cancel');
      }
    });
  }

  function getOverlayViews(win) {
    if (!active || active.settled) return [];
    if (win && active.win !== win) return [];
    const view = active.entry?.view;
    return view && isWcAlive(view.webContents) ? [view] : [];
  }

  function dispose() {
    closeActive('cancel');
    for (const entry of [...entries]) {
      destroyEntry(entry.win, entry);
    }
  }

  return { popup, dismiss, getOverlayViews, dispose };
}

module.exports = { createService, serializeItems, unescapeMnemonic, splitLabelAndShortcut };
