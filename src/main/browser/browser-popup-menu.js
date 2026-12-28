'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { randomUUID } = require('crypto');

const SHORTCUT_RE = /\s+\(((?:Ctrl|Alt|Shift|Cmd|Meta)\+[^)]+|F\d{1,2})\)$/;
const ALLOWED_ICONS = new Set(['bookmark', 'open-all', 'manage', 'folder', '']);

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
  return { items: build(template, 'm'), actions };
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
      try { entry.view.webContents.send('browser-menu:close'); } catch {}
    }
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
    ipcMain.handle('browser-menu:dismiss', (event, token) => {
      if (!isAuthorizedSender(event, token)) {
        return { ok: false, errorCode: 'INVALID_MENU_SENDER' };
      }
      closeActive('cancel');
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
    const onCancel = typeof options.onCancel === 'function' ? options.onCancel : null;
    if (!isWinAlive(win) || !WebContentsView) {
      if (onCancel) onCancel();
      return { cancelled: true };
    }
    if (active) closeActive('cancel');

    const { items, actions } = serializeItems(template);
    if (!items.length) {
      if (onCancel) onCancel();
      return { cancelled: true };
    }

    const [entry, appearance] = await Promise.all([
      ensureView(win),
      Promise.resolve(getAppearance(win)).catch(() => ({})),
    ]);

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
        onCancel,
        resolve,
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
