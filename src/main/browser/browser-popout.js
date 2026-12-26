// src/main/browser/browser-popout.js —— 独立小窗网页预览（带轻量顶部控制栏、右键菜单、UA 清洗与媒体防双音）
'use strict';

const BAR_HEIGHT = 36;

function createService({
  BrowserWindow: BrowserWindowCtor,
  WebContentsView: WebContentsViewCtor,
  Menu,
  clipboard,
  shell,
  ipcMain,
  session,
  partition,
  preloadPath,
  htmlPath,
  ensureCleanUA,
  bindPermissions,
  classifyWindowOpenUrl,
  bindColorScheme,
  getSurfaceBg,
  bindContextMenu,
  getMainWindow,
  onReturnToMain,
  onOpenInNewTab,
  onTranslate,
  onActionError,
} = {}) {
  let popWin = null;
  let popView = null;
  let currentUrl = '';
  let pinned = false;
  let ipcRegistered = false;

  const isWinAlive = (w) => !!(w && !w.isDestroyed?.());
  const isWcAlive = (wc) => !!(wc && !wc.isDestroyed?.());
  const isViewAlive = (v) => !!(v && isWcAlive(v.webContents));

  function getPopoutWebContents() {
    if (isViewAlive(popView)) return popView.webContents;
    if (isWinAlive(popWin) && isWcAlive(popWin.webContents)) return popWin.webContents;
    return null;
  }

  function themeModeFromBg() {
    const bg = String(getSurfaceBg?.() || '#121316').toLowerCase();
    return bg === '#ffffff' || bg === '#fff' ? 'light' : 'dark';
  }

  function snapshotState() {
    const wc = isViewAlive(popView) ? popView.webContents : null;
    const url = (wc ? wc.getURL() : '') || currentUrl || '';
    return {
      url,
      title: wc ? wc.getTitle() : '',
      loading: wc ? !!wc.isLoading() : false,
      canBack: wc ? !!wc.navigationHistory?.canGoBack?.() : false,
      pinned: !!pinned,
      theme: themeModeFromBg(),
    };
  }

  function pushBarState() {
    if (!isWinAlive(popWin) || !isWcAlive(popWin.webContents)) return;
    try { popWin.webContents.send('browser:popout-state', snapshotState()); } catch {}
  }

  function syncViewBounds() {
    if (!isWinAlive(popWin) || !isViewAlive(popView)) return;
    const size = typeof popWin.getContentSize === 'function' ? popWin.getContentSize() : [980, 680];
    const width = Math.max(0, Math.round(Number(size[0]) || 0));
    const height = Math.max(0, Math.round(Number(size[1]) || 0));
    const zoom = Number(popWin.webContents?.getZoomFactor?.() || 1) || 1;
    const barH = Math.max(0, Math.round(BAR_HEIGHT * zoom));
    try {
      popView.setBounds({
        x: 0,
        y: barH,
        width,
        height: Math.max(0, height - barH),
      });
    } catch {}
  }

  function validateUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) throw Error('缺少网页地址');
    const parsed = new URL(trimmed);
    if (!['http:', 'https:', 'file:'].includes(parsed.protocol)) {
      throw Error('不支持的网页协议');
    }
    return parsed.href;
  }

  function registerPopoutIpc() {
    if (ipcRegistered || !ipcMain) return;
    ipcRegistered = true;
    const isFromPopout = (event) => isWinAlive(popWin) && event?.sender === popWin.webContents;

    ipcMain.handle('browser:popout-get-state', (event) => {
      if (!isFromPopout(event)) return null;
      return snapshotState();
    });

    ipcMain.handle('browser:popout-nav', (event, cmd) => {
      if (!isFromPopout(event) || !isViewAlive(popView)) return { ok: false };
      const wc = popView.webContents;
      try {
        if (cmd === 'back' && wc.navigationHistory?.canGoBack?.()) wc.navigationHistory.goBack();
        else if (cmd === 'reload') wc.reload();
        else if (cmd === 'stop') wc.stop();
        return { ok: true };
      } catch (error) {
        return { ok: false, error: String(error?.message || error) };
      }
    });

    ipcMain.handle('browser:popout-copy-url', (event) => {
      if (!isFromPopout(event)) return { ok: false };
      const url = snapshotState().url;
      if (!url) return { ok: false };
      try {
        clipboard?.writeText?.(url);
        return { ok: true, url };
      } catch (error) {
        return { ok: false, error: String(error?.message || error) };
      }
    });

    ipcMain.handle('browser:popout-toggle-pin', (event, nextPinned) => {
      if (!isFromPopout(event)) return { ok: false };
      return pin(typeof nextPinned === 'boolean' ? nextPinned : !pinned);
    });

    ipcMain.handle('browser:popout-return-main', (event) => {
      if (!isFromPopout(event)) return { ok: false };
      const url = snapshotState().url;
      close();
      try { onReturnToMain?.(url); } catch {}
      return { ok: true, url };
    });

    ipcMain.handle('browser:popout-self-close', (event) => {
      if (!isFromPopout(event)) return { ok: false };
      close();
      return { ok: true };
    });
  }

  function close() {
    const view = popView;
    const win = popWin;
    popView = null;
    popWin = null;
    if (view && isWcAlive(view.webContents)) {
      try { view.webContents.close(); } catch {}
    }
    if (win && !win.isDestroyed?.()) {
      try { win.close(); } catch {}
    }
  }

  function pin(nextPinned) {
    pinned = !!nextPinned;
    if (isWinAlive(popWin)) {
      try { popWin.setAlwaysOnTop(pinned); } catch {}
      pushBarState();
      return { ok: true, pinned };
    }
    return { ok: false, pinned };
  }

  async function open(payload) {
    registerPopoutIpc();
    const rawUrl = typeof payload === 'string' ? payload : String(payload?.url || '').trim();
    const href = validateUrl(rawUrl);
    const width = Math.max(420, Math.min(1800, Number(payload?.width) || 980));
    const height = Math.max(320, Math.min(1200, Number(payload?.height) || 680));
    const alwaysOnTop = Boolean(payload?.alwaysOnTop);

    const ses = session?.fromPartition?.(partition);
    if (ses) {
      try { ensureCleanUA?.(ses); } catch {}
      try { bindPermissions?.(ses); } catch {}
    }

    if (!isWinAlive(popWin)) {
      pinned = alwaysOnTop;
      popWin = new BrowserWindowCtor({
        width,
        height,
        minWidth: 420,
        minHeight: 320,
        show: false,
        title: 'KiraKira 网页小窗预览',
        autoHideMenuBar: true,
        alwaysOnTop: pinned,
        backgroundColor: getSurfaceBg?.() || '#121316',
        webPreferences: {
          preload: preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });

      popView = new WebContentsViewCtor({
        webPreferences: {
          partition,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          backgroundThrottling: false,
        },
      });
      try { popView.setBackgroundColor?.(getSurfaceBg?.() || '#121316'); } catch {}

      const popWc = popView.webContents;
      try { bindColorScheme?.(popWc, popView); } catch {}

      try {
        bindContextMenu?.({
          webContents: popWc,
          Menu,
          clipboard,
          getWindow: () => popWin,
          translate: (text) => { try { onTranslate?.(text); } catch {} },
          openExternal: (url) => {
            Promise.resolve(shell?.openExternal?.(url)).catch((error) => {
              try { onActionError?.(String(error?.message || error)); } catch {}
            });
          },
          openInNewTab: (url) => {
            try { onOpenInNewTab?.(url); } catch {}
          },
          inspectElement: (x, y) => {
            if (!isWcAlive(popWc)) return;
            try { popWc.inspectElement?.(x, y); } catch {}
          },
        });
      } catch {}

      popWc.setWindowOpenHandler(({ url: nextUrl }) => {
        const openerUrl = isWcAlive(popWc) ? popWc.getURL() : '';
        const decision = classifyWindowOpenUrl
          ? classifyWindowOpenUrl(nextUrl, openerUrl)
          : (/^https?:/i.test(nextUrl || '') ? { action: 'new-tab', url: nextUrl } : { action: 'deny' });
        if (decision.action === 'new-tab' && decision.url) {
          try { popWc.loadURL(decision.url); } catch {}
        } else if (decision.action === 'open-external' && decision.url) {
          Promise.resolve(shell?.openExternal?.(decision.url)).catch(() => {});
        }
        return { action: 'deny' };
      });

      popWc.on('before-input-event', (ev, input) => {
        if (!isWcAlive(popWc) || input.type !== 'keyDown') return;
        const k = String(input.key || '').toLowerCase();
        if (input.alt && !input.control && k === 'arrowleft' && popWc.navigationHistory?.canGoBack?.()) {
          ev.preventDefault();
          popWc.navigationHistory.goBack();
        } else if (k === 'f5' || (input.control && !input.alt && !input.shift && k === 'r')) {
          ev.preventDefault();
          popWc.reload();
        } else if (input.control && input.shift && !input.alt && k === 'r') {
          ev.preventDefault();
          popWc.reloadIgnoringCache();
        } else if (k === 'f12' && !input.control && !input.alt && !input.shift) {
          ev.preventDefault();
          try { popWc.openDevTools?.({ mode: 'detach' }); } catch {}
        }
      });

      const updateNav = () => {
        if (!isWcAlive(popWc)) return;
        const u = popWc.getURL();
        if (u) currentUrl = u;
        const t = popWc.getTitle();
        if (t && isWinAlive(popWin)) {
          try { popWin.setTitle(t + ' — KiraKira 小窗预览'); } catch {}
        }
        pushBarState();
      };
      popWc.on('did-navigate', updateNav);
      popWc.on('did-navigate-in-page', updateNav);
      popWc.on('page-title-updated', updateNav);
      popWc.on('did-start-loading', pushBarState);
      popWc.on('did-stop-loading', updateNav);

      popWin.contentView.addChildView(popView);
      popWin.on('resize', syncViewBounds);
      popWin.on('closed', () => {
        if (popView && isWcAlive(popView.webContents)) {
          try { popView.webContents.close(); } catch {}
        }
        popView = null;
        popWin = null;
      });

      await popWin.loadFile(htmlPath);
      if (!isWinAlive(popWin) || !isViewAlive(popView)) return { ok: false, closed: true };
      syncViewBounds();
    } else {
      if (typeof payload?.alwaysOnTop === 'boolean') pin(alwaysOnTop);
      if (popWin.isMinimized?.()) popWin.restore?.();
      syncViewBounds();
    }

    currentUrl = href;
    pushBarState();
    try {
      await popView.webContents.loadURL(href);
    } catch (error) {
      // 真实站点 302 / SPA 跳转常触发 ERR_ABORTED (-3)，不应误报打开失败或跳过窗口展示
      if (error?.code !== 'ERR_ABORTED' && error?.errno !== -3) {
        if (!isWinAlive(popWin) || !isViewAlive(popView)) return { ok: false, closed: true };
        throw error;
      }
    }
    if (!isWinAlive(popWin)) return { ok: false, closed: true };
    pushBarState();
    popWin.show();
    popWin.focus();
    return { ok: true, url: href, pinned };
  }

  function syncTheme() {
    if (!isWinAlive(popWin)) return false;
    try { popWin.setBackgroundColor?.(getSurfaceBg?.() || '#121316'); } catch {}
    pushBarState();
    return true;
  }

  return {
    open,
    pin,
    close,
    syncTheme,
    getWebContents: getPopoutWebContents,
    isOpen: () => isWinAlive(popWin),
    dispose: close,
  };
}

module.exports = { createService, BAR_HEIGHT };
