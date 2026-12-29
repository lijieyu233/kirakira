// tests/browser-audit-optimizations.test.js —— 浏览器功能审核优化（P0/P1/P2）全覆盖单元与 DOM 测试
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { JSDOM } = require('jsdom');

const rootDir = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));

const perms = require('../src/main/browser/browser-permissions');
const tabViewsMod = require('../src/main/browser/browser-tab-views');
const colorSchemeMod = require('../src/main/browser/browser-color-scheme');
const popoutMod = require('../src/main/browser/browser-popout');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('ok ' + name);
}

function makeBrowserDom() {
  const dom = new JSDOM(read('renderer/index.html'), {
    url: 'https://kirakira-audit.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  const calls = {
    viewOpen: [], viewHide: [], viewBounds: [], viewNav: [],
    findInPage: [], stopFind: [], findBarState: [],
    viewZoom: [], openDevTools: [], popupMoreMenu: [], popupProxyMenu: [],
    colorScheme: [], popout: [], openDefault: [],
    proxySave: [], downloadsToggle: 0, downloadsClose: 0,
  };
  let moreMenuResult = { action: 'cancel' };
  let proxyMenuResult = { action: 'cancel' };
  let zoomFactor = 1;
  let stateCb = null;
  let cmdCb = null;
  let newTabCb = null;
  let findResultCb = null;
  let biliStateCb = null;
  let toolbarPinCb = null;
  let proxyConfig = { mode: 'system', server: '', bypass: '' };
  let biliConfig = { enabled: true, minDurationSec: 180, minViews: 3000, minLikeRatioPct: 0, blockAdsAndLive: true, disableHoverPreview: true, blockedKeywords: [], blockedAuthors: [] };

  w.MI = { toast() {}, log() {} };
  w.Theme = { isLight: () => false };
  w.Modal = { stack: [], confirm: async () => true, prompt: async () => '' };
  w.App = {
    root: 'D:/demo',
    getSpaceMode: () => d.body.dataset.appSpace || 'dev',
    showTool() {},
    switchTool() {},
    closeBrowser() { w.BrowserPanel.hide(); },
    setEditorCollapsed() {},
    syncFramelessChrome() {},
  };
  w.BrowserDownloads = {
    init() {},
    toggle() { calls.downloadsToggle++; },
    close() { calls.downloadsClose++; },
    isOpen: () => false,
  };
  w.myIDE = {
    browser: {
      viewOpen: async (url, tabId, bounds) => { calls.viewOpen.push({ url, tabId, bounds }); return { ok: true }; },
      viewHide: async (opts) => { calls.viewHide.push(opts); return { ok: true, detached: true }; },
      viewBounds: async (rect) => { calls.viewBounds.push(rect); return { ok: true }; },
      viewNav: async (cmd) => { calls.viewNav.push(cmd); },
      selectTab: async () => ({ ok: true, detached: false }),
      closeTabs: async () => ({ ok: true }),
      setColorScheme: async (mode, opts) => { calls.colorScheme.push({ mode, opts }); return { ok: true }; },
      findInPage: async (text, opts) => { calls.findInPage.push({ text, opts }); return { ok: true, requestId: 1 }; },
      stopFind: async (action) => { calls.stopFind.push(action); return { ok: true }; },
      setFindBarState: async (open) => { calls.findBarState.push(open); return { ok: true }; },
      onFindResult: (cb) => { findResultCb = cb; return () => {}; },
      viewZoom: async (action) => {
        calls.viewZoom.push(action);
        if (action === 'in') zoomFactor = Math.min(3, +(zoomFactor + 0.25).toFixed(2));
        else if (action === 'out') zoomFactor = Math.max(0.5, +(zoomFactor - 0.25).toFixed(2));
        else if (action === 'reset') zoomFactor = 1;
        return { ok: true, factor: zoomFactor, percent: Math.round(zoomFactor * 100) };
      },
      openDevTools: async () => { calls.openDevTools.push(1); return { ok: true }; },
      popupMoreMenu: async (payload) => { calls.popupMoreMenu.push(payload); return moreMenuResult; },
      popupProxyMenu: async (payload) => { calls.popupProxyMenu.push(payload); return proxyMenuResult; },
      onToolbarPinChange: (cb) => { toolbarPinCb = cb; return () => {}; },
      popout: async (url, opts) => { calls.popout.push({ url, opts }); return { ok: true, url }; },
      openDefault: async (url) => { calls.openDefault.push(url); return { ok: true, url }; },
      fullscreen: async (enabled) => ({ ok: true, fullscreen: !!enabled }),
      getProxy: async () => ({ ok: true, config: { ...proxyConfig } }),
      saveProxy: async (cfg) => { proxyConfig = { ...cfg }; calls.proxySave.push(cfg); return { ok: true, config: { ...proxyConfig } }; },
      getBiliPurify: async () => ({ ok: true, config: { ...biliConfig }, stats: { total: 0, byTab: {} } }),
      saveBiliPurify: async (cfg) => { biliConfig = { ...cfg }; return { ok: true, config: { ...biliConfig }, stats: { total: 0, byTab: {} } }; },
      onBiliPurifyState: (cb) => { biliStateCb = cb; return () => {}; },
      onState: (cb) => { stateCb = cb; },
      onCmd: (cb) => { cmdCb = cb; },
      onNewTab: (cb) => { newTabCb = cb; },
    },
  };

  w.eval(read('renderer/browser-tabs.js'));
  w.eval(read('renderer/browser.js'));
  w.BrowserPanel.init();
  const viewEl = d.getElementById('browser-view');
  viewEl.getBoundingClientRect = () => ({ left: 40, top: 72, right: 1200, bottom: 820, width: 1160, height: 748, x: 40, y: 72 });

  return {
    dom, w, d, calls,
    setMoreMenuResult: (r) => { moreMenuResult = r; },
    setProxyMenuResult: (r) => { proxyMenuResult = r; },
    pushState: (s) => stateCb?.(s),
    pushCmd: (c) => cmdCb?.(c),
    pushNewTab: (n) => newTabCb?.(n),
    pushFindResult: (r) => findResultCb?.(r),
    pushToolbarPin: (info) => toolbarPinCb?.(info),
    pushBiliState: (s) => biliStateCb?.(s),
    close: () => w.close(),
  };
}

(async () => {
  await test('P1 安全：BROWSER_PARTITION 权限白名单仅放行无害权限并拒绝敏感权限（幂等绑定）', () => {
    let reqHandler = null, checkHandler = null, bindCount = 0;
    const ses = {
      setPermissionRequestHandler: (fn) => { reqHandler = fn; bindCount++; },
      setPermissionCheckHandler: (fn) => { checkHandler = fn; },
    };
    assert.equal(perms.bindSessionPermissions(ses), true);
    assert.equal(perms.bindSessionPermissions(ses), false, '同一 session 幂等绑定不重复注册');
    assert.equal(bindCount, 1);

    const ask = (perm) => {
      let granted = null;
      reqHandler({}, perm, (ok) => { granted = ok; });
      return granted;
    };
    for (const allowed of ['fullscreen', 'clipboard-sanitized-write']) {
      assert.equal(ask(allowed), true, '放行无害权限 ' + allowed);
      assert.equal(checkHandler({}, allowed), true);
    }
    for (const denied of ['media', 'camera', 'microphone', 'geolocation', 'notifications', 'midi', 'midiSysex', 'clipboard-read', 'openExternal', 'display-capture', 'usb']) {
      assert.equal(ask(denied), false, '默认拒绝敏感权限 ' + denied);
      assert.equal(checkHandler({}, denied), false);
    }
  });

  await test('P1 安全：setWindowOpenHandler 分类禁止远端网页打开 file:，外部协议收紧为 mailto:/tel: 白名单', () => {
    assert.deepEqual(perms.classifyWindowOpenUrl('https://example.com/a', 'https://origin.test'), { action: 'new-tab', url: 'https://example.com/a' });
    assert.deepEqual(perms.classifyWindowOpenUrl('http://localhost:3000/', 'https://origin.test'), { action: 'new-tab', url: 'http://localhost:3000/' });
    assert.equal(perms.classifyWindowOpenUrl('file:///C:/Windows/win.ini', 'https://evil.test').action, 'deny', '远端网页严禁 window.open(file:...)');
    assert.equal(perms.classifyWindowOpenUrl('file:///D:/docs/a.html', 'file:///D:/docs/index.html').action, 'new-tab', '本地 file: 页面允许打开同协议本地链接');
    assert.deepEqual(perms.classifyWindowOpenUrl('mailto:dev@example.com', 'https://origin.test'), { action: 'open-external', url: 'mailto:dev@example.com' });
    assert.deepEqual(perms.classifyWindowOpenUrl('tel:+8613800138000', 'https://origin.test'), { action: 'open-external', url: 'tel:+8613800138000' });
    for (const bad of ['javascript:alert(1)', 'data:text/html,<script>', 'ms-msdt:/id', 'search-ms:query=x', 'smb://1.2.3.4/share', '', '   ']) {
      assert.equal(perms.classifyWindowOpenUrl(bad, 'https://origin.test').action, 'deny', '拒绝危险/非法协议: ' + bad);
    }
  });

  await test('P0 网页深色跟随系统：深色 OS 下 system 档仅传原生偏好、绝不附着 CDP 强制反色', async () => {
    const theme = new EventEmitter();
    theme.shouldUseDarkColors = true;
    theme.themeSource = 'system';
    const service = colorSchemeMod.createService({ nativeTheme: theme });
    let attached = false, attachCount = 0;
    const cmds = [], bgs = [];
    const wc = new EventEmitter();
    wc.isDestroyed = () => false;
    wc.getURL = () => 'https://example.org/';
    wc.debugger = {
      isAttached: () => attached,
      attach: () => { attached = true; attachCount++; },
      detach: () => { attached = false; },
      sendCommand: async (name, args) => cmds.push({ name, args }),
    };
    await service.set('system');
    service.bind(wc, { setBackgroundColor: (c) => bgs.push(c) });
    await tick();
    assert.equal(theme.themeSource, 'system');
    assert.equal(bgs.at(-1), colorSchemeMod.DARK_BG_HEX, '深色系统仍铺深色加载底防白闪');
    assert.equal(attachCount, 0, 'system 档深色系统下不附着 CDP');
    assert.equal(cmds.length, 0, 'system 档不发送 CDP 强制反色命令');
    await service.set('dark');
    assert.equal(attachCount, 1, '切到强制深色 dark 档才附着 CDP');
    assert.equal(cmds.at(-1).name, 'Emulation.setAutoDarkModeOverride');
    assert.equal(cmds.at(-1).args.enabled, true);
    await service.set('system');
    assert.equal(attached, false, '切回 system 档主动卸载 CDP');
    service.dispose();
  });

  await test('P2 后台标签节流治理：仅活跃可见标签或发声后台标签不节流，静默后台标签开启节流', () => {
    const makeView = (id) => {
      const throttling = [];
      let audible = false;
      const view = {
        id,
        setAudible: (v) => { audible = v; },
        throttling,
        webContents: {
          isDestroyed: () => false,
          isCurrentlyAudible: () => audible,
          setBackgroundThrottling: (v) => throttling.push(v),
          close: () => {},
        },
      };
      return view;
    };
    const views = new Map();
    const svc = tabViewsMod.createService({
      createView: (id) => { const v = makeView(id); views.set(id, v); return v; },
      getWindow: () => ({ isDestroyed: () => false, contentView: { children: [], removeChildView() {} } }),
    });
    const v1 = svc.activate('t1');
    const v2 = svc.ensure('t2');
    const v3 = svc.ensure('t3');
    v2.setAudible(true); // 后台正在放音乐/视频
    v3.setAudible(false); // 后台静默标签

    svc.syncBackgroundThrottling({ activeView: v1, hidden: false });
    assert.equal(v1.throttling.at(-1), false, '活跃可见标签关闭节流');
    assert.equal(v2.throttling.at(-1), false, '后台发声标签关闭节流');
    assert.equal(v3.throttling.at(-1), true, '后台静默标签开启节流');

    // 浏览器隐藏（切走空间/编辑区）
    svc.syncBackgroundThrottling({ activeView: v1, hidden: true });
    assert.equal(v1.throttling.at(-1), true, '隐藏后静默活跃标签也开启节流');
    assert.equal(v2.throttling.at(-1), false, '隐藏后后台发声标签仍保持不节流');

    // 后台标签停止发声
    v2.setAudible(false);
    svc.syncBackgroundThrottling({ activeView: v1, hidden: false });
    assert.equal(v2.throttling.at(-1), true, '停止发声后后台标签恢复开启节流');
    svc.dispose();
  });

  await test('P2 独立小窗预览：校验 URL、清洗 UA、绑右键与权限、支持顶部栏导航/复制/置顶/回主浏览器', async () => {
    const handlers = new Map();
    const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
    const created = { uaClean: 0, permsBound: 0, ctxBound: 0, colorBound: 0, returnedUrl: '', copied: '', sentStates: [], bgUpdates: [] };
    let popWinInst = null;
    let currentBg = '#121316';
    let loadBehavior = 'ok';
    class FakeWin extends EventEmitter {
      constructor(opts) {
        super();
        this.opts = opts;
        this.pinned = !!opts.alwaysOnTop;
        this.destroyed = false;
        this.webContents = Object.assign(new EventEmitter(), {
          isDestroyed: () => this.destroyed,
          getZoomFactor: () => 1,
          send: (_ch, payload) => { created.sentStates.push(payload); },
        });
        this.contentView = { children: [], addChildView: (v) => this.contentView.children.push(v) };
        popWinInst = this;
      }
      isDestroyed() { return this.destroyed; }
      getContentSize() { return [980, 680]; }
      setAlwaysOnTop(v) { this.pinned = !!v; }
      setBackgroundColor(c) { created.bgUpdates.push(c); }
      setTitle(t) { this.title = t; }
      isMinimized() { return false; }
      async loadFile(p) { this.loadedFile = p; if (loadBehavior === 'close-during-loadfile') this.close(); }
      show() { this.shown = true; }
      focus() { this.focused = true; }
      close() { this.destroyed = true; this.emit('closed'); }
    }
    class FakeView {
      constructor(opts) {
        this.opts = opts;
        this.url = '';
        this.bounds = null;
        this.webContents = Object.assign(new EventEmitter(), {
          isDestroyed: () => false,
          getURL: () => this.url,
          getTitle: () => '测试页',
          isLoading: () => false,
          navigationHistory: { canGoBack: () => true, goBack: () => { this.wentBack = true; } },
          reload: () => { this.reloaded = true; },
          stop: () => { this.stopped = true; },
          setWindowOpenHandler: (fn) => { this.windowOpenHandler = fn; },
          loadURL: async (u) => {
            this.url = u;
            if (loadBehavior === 'err-aborted') {
              const e = new Error('ERR_ABORTED (-3) loading ' + u);
              e.code = 'ERR_ABORTED';
              e.errno = -3;
              throw e;
            }
          },
          close: () => {},
        });
      }
      setBackgroundColor() {}
      setBounds(b) { this.bounds = b; }
    }
    const svc = popoutMod.createService({
      BrowserWindow: FakeWin,
      WebContentsView: FakeView,
      Menu: {},
      clipboard: { writeText: (t) => { created.copied = t; } },
      shell: { openExternal: async () => {} },
      ipcMain,
      session: { fromPartition: () => ({}) },
      partition: 'persist:browser',
      preloadPath: 'preload.js',
      htmlPath: 'browser-popout.html',
      ensureCleanUA: () => { created.uaClean++; },
      bindPermissions: () => { created.permsBound++; },
      classifyWindowOpenUrl: perms.classifyWindowOpenUrl,
      bindColorScheme: () => { created.colorBound++; },
      getSurfaceBg: () => currentBg,
      bindContextMenu: () => { created.ctxBound++; },
      onReturnToMain: (u) => { created.returnedUrl = u; },
    });

    await assert.rejects(() => svc.open({ url: 'javascript:alert(1)' }), /不支持的网页协议/);
    const res = await svc.open({ url: 'https://example.com/demo', alwaysOnTop: false });
    assert.equal(res.ok, true);
    assert.equal(popWinInst.opts.show, false, '小窗先隐藏创建，待顶部栏就绪再展示防闪烁');
    assert.equal(created.uaClean, 1, '弹出小窗时执行 UA 清洗');
    assert.equal(created.permsBound, 1, '弹出小窗时绑定会话权限');
    assert.equal(created.ctxBound, 1, '弹出小窗时绑定右键菜单');
    assert.equal(created.colorBound, 1, '弹出小窗时绑定深浅外观');
    assert.equal(popWinInst.contentView.children[0].bounds.y, popoutMod.BAR_HEIGHT, '网页视图位于顶部控制栏下方');

    // 真实站点 302/SPA 跳转触发 ERR_ABORTED(-3) 时不应误报错或跳过 show()
    loadBehavior = 'err-aborted';
    popWinInst.shown = false;
    const redirectRes = await svc.open({ url: 'https://b23.tv/demo' });
    assert.equal(redirectRes.ok, true, 'ERR_ABORTED(-3) 重定向仍正常返回 ok: true');
    assert.equal(popWinInst.shown, true, 'ERR_ABORTED(-3) 后仍正常展示小窗');
    loadBehavior = 'ok';

    // 深浅外观切换同步更新小窗顶部栏主题
    currentBg = '#ffffff';
    assert.equal(svc.syncTheme(), true);
    assert.equal(created.bgUpdates.at(-1), '#ffffff');
    assert.equal(created.sentStates.at(-1).theme, 'light', 'syncTheme 推送最新浅色主题给小窗顶栏');

    const fakeEvent = { sender: popWinInst.webContents };
    await handlers.get('browser:popout-copy-url')(fakeEvent);
    assert.equal(created.copied, 'https://b23.tv/demo', '控制栏一键复制当前地址');
    const pinRes = await handlers.get('browser:popout-toggle-pin')(fakeEvent, true);
    assert.equal(pinRes.pinned, true);
    assert.equal(popWinInst.pinned, true, '控制栏切换窗口置顶');
    await handlers.get('browser:popout-nav')(fakeEvent, 'back');
    assert.equal(popWinInst.contentView.children[0].wentBack, true, '控制栏后退生效');
    await handlers.get('browser:popout-return-main')(fakeEvent);
    assert.equal(created.returnedUrl, 'https://b23.tv/demo', '回到主浏览器传回当前地址并关闭小窗');
    assert.equal(svc.isOpen(), false);

    // loadFile 异步期间窗口被关闭时安全返回 closed: true，不抛 TypeError
    loadBehavior = 'close-during-loadfile';
    const closedRes = await svc.open({ url: 'https://example.com/closed-midway' });
    assert.equal(closedRes.ok, false);
    assert.equal(closedRes.closed, true);
    loadBehavior = 'ok';
  });

  await test('P0+P1+P2 渲染层：工具栏重排、场景显隐、按标签隔离 B 站角标、原生更多菜单、下拉键盘、快捷键、查找、缩放与历史抽屉', async () => {
    const f = makeBrowserDom();
    const { w, d, calls } = f;
    try {
      // 1. P0 DOM 结构与 CSS 契约
      const navGroup = d.querySelector('.bw-nav-group');
      const actGroup = d.querySelector('.bw-act-group');
      assert(!navGroup.querySelector('#bw-import-study'), '导入到学习不再放在左区 .bw-nav-group');
      assert(!navGroup.querySelector('#bw-clip-reader'), '剪藏到阅读不再放在左区 .bw-nav-group');
      assert(actGroup.querySelector('#bw-import-study') && actGroup.querySelector('#bw-clip-reader'), '场景按钮位于地址栏右侧 .bw-act-group');
      const navBtns = [...navGroup.querySelectorAll('button')].map((b) => b.id);
      assert(navBtns.indexOf('bw-back') < navBtns.indexOf('bw-tab-layout-btn'), '← → ↻ ⌂ 锚定在左区首位不漂移');
      assert(d.getElementById('bw-dark').getAttribute('aria-label'), '#bw-dark 具备 aria-label');
      assert(d.getElementById('bw-proxy-close'), '#bw-proxy-settings 头部具备 × 关闭按钮');
      assert(d.getElementById('bp-close'), '#bw-bili-purify-panel 头部具备 × 关闭按钮');
      const readerCss = read('renderer/reader-plus.css');
      const importStudyBlock = readerCss.slice(readerCss.indexOf('.bw-import-study{'), readerCss.indexOf('.bw-clip-reader{'));
      assert(importStudyBlock && !importStudyBlock.includes('#10b981') && importStudyBlock.includes('var(--green)'), '导入到学习按钮已改用 var(--green)');
      const mainSrc = read('main.js');
      const browserSrc = read('renderer/browser.js');
      assert(!mainSrc.includes('管理书签'), 'main.js 已清理「管理书签」残留文案');
      assert(!browserSrc.includes('书签会显示在这里'), 'browser.js 已清理「书签」残留文案');
      assert(/body\[data-app-space="browser"\][\s\S]*?#bw-immersive/.test(read('renderer/styles.css')), '浏览器空间隐藏 #bw-immersive');
      assert(/\.bw-dl-btn\.active/.test(read('renderer/styles.css')), '下载按钮补齐 .active 高亮样式');

      // 垂直标签展开态标记 data-vtabs-expanded="true" 隐藏重复布局按钮
      w.BrowserPanel.setVtabsExpanded(true);
      assert.equal(d.getElementById('browser-panel').dataset.vtabsExpanded, 'true');
      w.BrowserPanel.setVtabsExpanded(false);
      assert.equal(d.getElementById('browser-panel').dataset.vtabsExpanded, 'false');

      // 2. P0 B 站净化按域名显隐 + 按 activeTabId 隔离角标
      w.BrowserPanel.show();
      w.BrowserPanel.go('https://github.com/openai');
      await tick();
      const biliBtn = d.getElementById('bw-bili-purify');
      const biliBadge = d.getElementById('bw-bili-purify-badge');
      assert.equal(biliBtn.hidden, true, '非 B 站域名隐藏 #bw-bili-purify');

      w.BrowserPanel.newTab('https://www.bilibili.com/');
      const tabA = w.BrowserPanel.activeTabId;
      w.BrowserPanel.newTab('https://www.bilibili.com/video/BV1xx411c7mD');
      const tabB = w.BrowserPanel.activeTabId;
      f.pushBiliState({
        stats: {
          total: 15,
          byTab: {
            [tabA]: { total: 15, shortDuration: 5, adsAndLive: 4, lowViewsOrRatio: 3, blockedAuthor: 2, blockedKeyword: 1, softFallbacks: 0 },
            [tabB]: { total: 0, shortDuration: 0, adsAndLive: 0, lowViewsOrRatio: 0, blockedAuthor: 0, blockedKeyword: 0, softFallbacks: 0 },
          },
        },
      });
      await tick();
      assert.equal(biliBtn.hidden, false, 'B 站域名显示 #bw-bili-purify');
      assert.equal(biliBadge.hidden, true, '视频页 tabB 自身过滤 0 条，不泄漏首页 tabA 的角标');
      w.BrowserPanel.activateTab(tabA);
      await tick();
      assert.equal(biliBadge.hidden, false, '切回首页 tabA 准确显示本标签过滤计数');
      assert.equal(biliBadge.textContent, '15');

      // 3. P0 「⋯」原生菜单（零 viewHide）
      calls.viewHide.length = 0;
      f.setMoreMenuResult({ action: 'color-scheme', mode: 'system' });
      d.getElementById('bw-more-btn').click();
      await tick();
      assert.equal(calls.popupMoreMenu.length, 1, '点击 ⋯ 调用原生 popupMoreMenu IPC');
      assert.equal(calls.viewHide.length, 0, '原生菜单零 viewHide，不冻结播放');
      assert.equal(w.BrowserPanel.darkMode, 'system', '原生菜单三选一切换网页外观生效');

      // 4. P1 Reload ↔ Stop 按钮 + 错误详情显示 + hide() 关闭下载面板
      const reloadBtn = d.getElementById('bw-reload');
      f.pushState({ tabId: tabA, loading: true });
      await tick();
      assert.equal(reloadBtn.dataset.loading, 'true', '加载中切换为停止按钮');
      calls.viewNav.length = 0;
      reloadBtn.click();
      assert.deepEqual(calls.viewNav, ['stop'], '加载中点击 #bw-reload 发送 stop');
      f.pushState({ tabId: tabA, loading: false });
      await tick();
      assert.equal(reloadBtn.dataset.loading, 'false', '加载完成恢复刷新按钮');
      calls.viewNav.length = 0;
      reloadBtn.click();
      assert.deepEqual(calls.viewNav, ['reload'], '空闲态点击 #bw-reload 发送 reload');

      f.pushState({ tabId: tabA, err: 'ERR_NAME_NOT_RESOLVED', failedUrl: 'https://bad.invalid/' });
      await tick();
      assert.equal(d.getElementById('bw-err-detail').hidden, false);
      assert.equal(d.getElementById('bw-err-detail').textContent, 'ERR_NAME_NOT_RESOLVED', '错误页显示真实底层错误码');
      w.BrowserPanel.go('https://www.bilibili.com/');
      await tick();

      // 5. P1 地址栏下拉 ↑/↓/Enter/Esc 键盘导航
      w.BrowserPanel.addHistory('https://alpha.example.com', 'Alpha Docs');
      w.BrowserPanel.addHistory('https://beta.example.com', 'Beta Docs');
      const urlInput = d.getElementById('bw-url');
      urlInput.focus();
      urlInput.value = 'example.com';
      urlInput.dispatchEvent(new w.Event('input', { bubbles: true }));
      assert.equal(d.getElementById('bw-dd').classList.contains('hidden'), false);
      urlInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      urlInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      const activeItems = [...d.querySelectorAll('#bw-dd .bw-dd-item.is-active')];
      assert.equal(activeItems.length, 1, '方向键高亮唯一建议项');
      const expectedUrl = activeItems[0].title;
      urlInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick();
      assert.equal(w.BrowserPanel.url, expectedUrl, '回车直接导航到方向键选中的建议 URL');

      // 6. P2 页内查找条（Ctrl+F，非遮挡、计数与 Esc 关闭）
      calls.viewHide.length = 0;
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
      await tick();
      assert.equal(d.getElementById('bw-find-bar').hidden, false, 'Ctrl+F 打开内联查找条');
      assert.equal(calls.viewHide.length, 0, '页内查找条不摘除原生 WebContentsView');
      const findInput = d.getElementById('bw-find-input');
      findInput.value = 'kirakira';
      findInput.dispatchEvent(new w.Event('input', { bubbles: true }));
      assert.equal(calls.findInPage.at(-1).text, 'kirakira');
      f.pushFindResult({ tabId: w.BrowserPanel.activeTabId, activeMatchOrdinal: 2, matches: 7, finalUpdate: true });
      assert.equal(d.getElementById('bw-find-count').textContent, '2/7', '匹配计数实时更新');
      findInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }));
      assert.equal(calls.findInPage.at(-1).opts.forward, false, 'Shift+Enter 向上查找');
      findInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(d.getElementById('bw-find-bar').hidden, true, 'Esc 关闭查找条');
      assert.equal(calls.stopFind.at(-1), 'clearSelection');

      // 7. P2 网页独立缩放（Ctrl++ / Ctrl+- / Ctrl+0）
      d.body.focus?.();
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: '=', ctrlKey: true, bubbles: true, cancelable: true }));
      await tick();
      assert.equal(calls.viewZoom.at(-1), 'in');
      const pill = d.getElementById('bw-zoom-pill');
      assert.equal(pill.hidden, false, '非 100% 时显示缩放指示胶囊');
      assert.equal(pill.textContent, '125%');
      pill.click();
      await tick();
      assert.equal(calls.viewZoom.at(-1), 'reset');
      assert.equal(pill.hidden, true, '重置为 100% 后自动隐藏缩放胶囊');

      // 8. P1+P2 浏览历史抽屉（Ctrl+H）与主机快捷键（Ctrl+J / Ctrl+Shift+R / Ctrl+1 / F12）
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'h', ctrlKey: true, bubbles: true, cancelable: true }));
      await tick();
      assert.equal(d.getElementById('bw-history-panel').classList.contains('hidden'), false, 'Ctrl+H 打开浏览历史抽屉');
      assert(d.querySelectorAll('#bw-history-list .bw-history-item').length >= 2, '历史抽屉列出最近访问记录');
      d.getElementById('bw-history-clear').click();
      await tick();
      assert.equal(d.querySelectorAll('#bw-history-list .bw-history-item').length, 0, '清空历史后列表即时清空');
      d.getElementById('bw-history-close').click();
      assert.equal(d.getElementById('bw-history-panel').classList.contains('hidden'), true);

      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true, cancelable: true }));
      assert.equal(calls.downloadsToggle, 1, 'Ctrl+J 切换下载面板');
      calls.viewNav.length = 0;
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'r', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      assert.equal(calls.viewNav.at(-1), 'reload-hard', 'Ctrl+Shift+R 触发强刷');
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F12', bubbles: true, cancelable: true }));
      assert.equal(calls.openDevTools.length, 1, 'F12 打开独立网页 DevTools');

      // Ctrl+1 切换第一个标签；hide() 调用 closeDownloadsPanel()
      const firstId = w.BrowserPanel.tabs[0].id;
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: '1', ctrlKey: true, bubbles: true, cancelable: true }));
      assert.equal(w.BrowserPanel.activeTabId, firstId, 'Ctrl+1 切到第一个标签');

      // 9. 复核回归：同标签从 B 站首页跳转到视频页时，净化按钮保留但首页角标隐藏不残留
      w.BrowserPanel.activateTab(tabA);
      w.BrowserPanel.go('https://www.bilibili.com/');
      await tick();
      assert.equal(biliBadge.hidden, false, 'B 站首页显示本标签角标');
      f.pushState({ tabId: tabA, navigated: true, url: 'https://www.bilibili.com/video/BV1sameTabTest' });
      await tick();
      assert.equal(biliBtn.hidden, false, 'B 站视频页仍显示净化入口');
      assert.equal(biliBadge.hidden, true, '同标签离开 B 站首页进入视频页后角标清零隐藏，无陈旧首页计数泄漏');

      // 10. 复核回归：浏览器外部可编辑区（如 AI 输入框）聚焦时不劫持 Ctrl+F / Ctrl+H / Ctrl+D / Escape
      const externalInput = d.createElement('textarea');
      externalInput.id = 'ai-input-test';
      d.body.appendChild(externalInput);
      externalInput.focus();
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
      assert.equal(d.getElementById('bw-find-bar').hidden, true, '外部输入框聚焦时 Ctrl+F 不被浏览器查找栏劫持');
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'h', ctrlKey: true, bubbles: true, cancelable: true }));
      assert.equal(d.getElementById('bw-history-panel').classList.contains('hidden'), true, '外部输入框聚焦时 Ctrl+H 不被历史抽屉劫持');
      externalInput.remove();
      d.body.focus?.();

      // 11. 复核回归：历史搜索框有筛选词时首次 Esc 先清筛选不关抽屉，第二次 Esc 再关抽屉；地址栏下拉优先消费 Esc
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'h', ctrlKey: true, bubbles: true, cancelable: true }));
      assert.equal(d.getElementById('bw-history-panel').classList.contains('hidden'), false);
      const histSearch = d.getElementById('bw-history-search');
      histSearch.focus();
      histSearch.value = 'bilibili';
      histSearch.dispatchEvent(new w.Event('input', { bubbles: true }));
      histSearch.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(histSearch.value, '', '历史搜索框有词时首次 Esc 先清空筛选');
      assert.equal(d.getElementById('bw-history-panel').classList.contains('hidden'), false, '首次 Esc 不直接关闭历史抽屉');
      histSearch.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(d.getElementById('bw-history-panel').classList.contains('hidden'), true, '筛选为空时再次 Esc 关闭历史抽屉');

      // 地址栏下拉展开且历史抽屉同时开着时，Esc 先关地址栏下拉而不关历史抽屉
      w.BrowserPanel.addHistory('https://gamma.example.com', 'Gamma');
      w.BrowserPanel.setHistoryPanelOpen(true);
      urlInput.focus();
      urlInput.value = 'gamma';
      urlInput.dispatchEvent(new w.Event('input', { bubbles: true }));
      assert.equal(d.getElementById('bw-dd').classList.contains('hidden'), false);
      urlInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(d.getElementById('bw-dd').classList.contains('hidden'), true, 'Esc 优先关闭地址栏下拉');
      assert.equal(w.BrowserPanel.historyPanelOpen, true, '关闭地址栏下拉时不误关历史抽屉');
      w.BrowserPanel.setHistoryPanelOpen(false);
      d.body.focus?.();

      // 12. 复核回归：开发空间 Ctrl+1~9 让位给已绑定工具栏快捷键，浏览器空间独占切标签
      w.Shortcuts = { bindings: () => [{ id: 'tool-project', effectiveCombos: ['ctrl+1'] }] };
      const curBeforeDevDigit = w.BrowserPanel.activeTabId;
      const otherTab = w.BrowserPanel.tabs.find((t) => t.id !== curBeforeDevDigit);
      if (otherTab) w.BrowserPanel.activateTab(otherTab.id);
      const activeBeforeDev = w.BrowserPanel.activeTabId;
      d.body.dataset.appSpace = 'dev';
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: '1', ctrlKey: true, bubbles: true, cancelable: true }));
      assert.equal(w.BrowserPanel.activeTabId, activeBeforeDev, '开发空间 Ctrl+1 让位给已绑定的 IDE 工具栏快捷键');
      d.body.dataset.appSpace = 'browser';
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: '1', ctrlKey: true, bubbles: true, cancelable: true }));
      assert.equal(w.BrowserPanel.activeTabId, firstId, '独立浏览器空间 Ctrl+1 独占切换浏览器标签');
      delete w.Shortcuts;
      d.body.dataset.appSpace = 'dev';

      // 13. 复核回归：小窗右键新标签(fromPopout)绕过失效 sourceTabId，且从阅读/学习空间点「主浏览器」自动切回浏览器空间
      const tabCountBeforePopNew = w.BrowserPanel.tabs.length;
      f.pushNewTab({ url: 'https://popout-link.example.com/', sourceTabId: 'closed-tab-id', fromPopout: true });
      await tick();
      assert.equal(w.BrowserPanel.tabs.length, tabCountBeforePopNew + 1, '小窗右键「在新标签页中打开链接」不受失效 sourceTabId 拦截');

      let enteredBrowserSpace = 0;
      w.App.enterBrowserSpace = () => { enteredBrowserSpace++; d.body.dataset.appSpace = 'browser'; };
      d.body.dataset.appSpace = 'bookshelf';
      f.pushCmd({ type: 'open-url', url: 'https://return-main.example.com/', fromPopout: true });
      await tick();
      assert.equal(enteredBrowserSpace, 1, '阅读空间下点击小窗「主浏览器」自动切入浏览器空间');
      assert.equal(w.BrowserPanel.url, 'https://return-main.example.com/', '切回后在主浏览器打开小窗当前 URL');

      // 14. 复核回归：main.js 关键契约（菜单坐标按 zoom 缩放、bookshelf 节流、push 含 zoomFactor、color-scheme 同步小窗）
      assert(mainSrc.includes('payload.x * winZoom') && mainSrc.includes('payload.y * winZoom'), '原生菜单坐标按宿主窗口 zoomFactor 换算');
      assert(/if\s*\(nextSpace === 'bookshelf'\)[\s\S]{0,240}syncBrowserBackgroundThrottling\(\)/.test(mainSrc), '切入阅读空间同步启用后台标签节流');
      assert(/browser:state'[\s\S]{0,260}zoomFactor:/.test(mainSrc), 'createBwView push 实时附带 zoomFactor 防跨源导航残留');
      assert(mainSrc.includes('browserPopout.syncTheme?.()'), '切换深浅外观时同步刷新独立小窗顶部栏主题');

      // 15. 快速切换代理：工具栏胶囊、错误页一键切并重试、空自定义引导、抽屉分段直切
      const proxyQuickBtn = d.getElementById('bw-proxy-quick');
      assert(proxyQuickBtn && actGroup.contains(proxyQuickBtn), '#bw-proxy-quick 位于工具栏右侧 .bw-act-group');
      assert.equal(proxyQuickBtn.dataset.proxyMode, 'system');
      assert.equal(proxyQuickBtn.querySelector('.bw-proxy-quick-label').textContent, '系统');

      calls.viewHide.length = 0;
      calls.proxySave.length = 0;
      f.setProxyMenuResult({ action: 'proxy-mode', mode: 'direct' });
      proxyQuickBtn.click();
      await tick();
      assert.equal(calls.popupProxyMenu.length, 1, '点击代理胶囊调用原生 popupProxyMenu');
      assert.equal(calls.viewHide.length, 0, '代理原生菜单零 viewHide，不冻结播放');
      assert.equal(calls.proxySave.at(-1)?.mode, 'direct', '菜单选择直连直接保存生效');
      assert.equal(d.getElementById('bw-proxy-settings').hidden, true, '直切模式不打开右侧抽屉');
      assert.equal(proxyQuickBtn.dataset.proxyMode, 'direct');
      assert.equal(proxyQuickBtn.querySelector('.bw-proxy-quick-label').textContent, '直连');

      // 错误页一键切换代理并重试
      f.pushState({ tabId: w.BrowserPanel.activeTabId, err: 'ERR_CONNECTION_TIMED_OUT', failedUrl: 'https://linux.do/latest' });
      await tick();
      const errProxyBtn = d.getElementById('bw-err-proxy-switch');
      assert.equal(errProxyBtn.hidden, false, '网络错误页显示一键换代理按钮');
      assert.equal(errProxyBtn.textContent, '切跟随系统并重试');
      const opensBeforeRetry = calls.viewOpen.length;
      errProxyBtn.click();
      await tick();
      assert.equal(calls.proxySave.at(-1)?.mode, 'system', '错误页一键切回跟随系统');
      assert(calls.viewOpen.length > opensBeforeRetry, '切换代理后自动重试当前失败页面');

      // 崩溃页不显示代理切换按钮
      f.pushState({ tabId: w.BrowserPanel.activeTabId, err: 'CRASHED', crashed: true });
      await tick();
      assert.equal(errProxyBtn.hidden, true, '崩溃错误页隐藏代理切换按钮');
      w.BrowserPanel.go('https://example.com/');
      await tick();

      // 自定义代理未配置时自动打开抽屉并聚焦服务器输入框；配置后可 1 步直切
      f.setProxyMenuResult({ action: 'proxy-mode', mode: 'custom' });
      proxyQuickBtn.click();
      await tick();
      assert.equal(d.getElementById('bw-proxy-settings').hidden, false, '未配置自定义代理时引导打开抽屉');
      assert.equal(d.getElementById('bw-proxy-custom').hidden, false, '自动展开自定义配置字段');
      assert.equal(d.querySelector('.bw-proxy-actions').hidden, false, '自定义模式下显示保存/取消操作栏');
      d.getElementById('bw-proxy-server').value = 'http://127.0.0.1:7890';
      d.getElementById('bw-proxy-settings').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
      await tick();
      assert.equal(d.getElementById('bw-proxy-settings').hidden, true, '保存自定义代理后收起抽屉');
      assert.equal(proxyQuickBtn.dataset.proxyMode, 'custom');
      assert.equal(proxyQuickBtn.querySelector('.bw-proxy-quick-label').textContent, '代理');

      // 从抽屉分段直切直连立即保存并隐藏操作栏
      d.getElementById('bw-proxy').click();
      await tick();
      d.querySelector('.bw-proxy-seg-btn[data-proxy-mode="direct"]').click();
      await tick();
      assert.equal(calls.proxySave.at(-1)?.mode, 'direct', '抽屉分段点击直连立即生效免点保存');
      assert.equal(d.querySelector('.bw-proxy-actions').hidden, true, '非自定义分段隐藏保存按钮');

      // 已有 server 时快捷菜单选 custom 直接 1 步生效不打开抽屉
      d.getElementById('bw-proxy-close').click();
      await tick();
      f.setProxyMenuResult({ action: 'proxy-mode', mode: 'custom' });
      proxyQuickBtn.click();
      await tick();
      assert.equal(d.getElementById('bw-proxy-settings').hidden, true, '已配置服务器时选自定义 1 步直切不开抽屉');
      assert.equal(calls.proxySave.at(-1).mode, 'custom');
      assert.equal(calls.proxySave.at(-1).server, 'http://127.0.0.1:7890');

      // main.js 契约校验
      assert(mainSrc.includes("ipcMain.handle('browser:popup-proxy-menu'"), 'main.js 注册 browser:popup-proxy-menu');
      assert(mainSrc.includes('submenu: buildProxyMenuItems(proxyMode, proxyServer, done)'), '⋯ 更多菜单代理项已升级为二级直切菜单');

      // 16. 扩展式工具栏固定管理：默认仅固定代理、实时联动显隐/持久化、未固定代理恢复 ⋯ 圆点、B 站净化常驻固定、快捷按钮点击可用
      assert.deepEqual([...w.BrowserPanel.getPinnedTools()], ['proxy'], '默认仅固定浏览器代理');
      assert.equal(d.getElementById('bw-proxy-quick').hidden, false);
      assert.equal(d.getElementById('bw-dark').hidden, true);
      assert.equal(d.getElementById('bw-pin-find').hidden, true);
      assert.equal(d.getElementById('bw-pin-favbar').hidden, true);
      assert.equal(d.getElementById('bw-pin-history').hidden, true);
      assert.equal(d.getElementById('bw-pin-devtools').hidden, true);

      // 实时接收主进程 onToolbarPinChange 事件
      f.pushToolbarPin({ key: 'find', pinned: true });
      f.pushToolbarPin({ key: 'dark', pinned: true });
      f.pushToolbarPin({ key: 'favbar', pinned: true });
      f.pushToolbarPin({ key: 'history', pinned: true });
      f.pushToolbarPin({ key: 'devtools', pinned: true });
      f.pushToolbarPin({ key: 'bili-purify', pinned: true });
      assert.equal(d.getElementById('bw-pin-find').hidden, false);
      assert.equal(d.getElementById('bw-dark').hidden, false);
      assert.equal(d.getElementById('bw-pin-favbar').hidden, false);
      assert.equal(d.getElementById('bw-pin-history').hidden, false);
      assert.equal(d.getElementById('bw-pin-devtools').hidden, false);
      assert.equal(d.getElementById('bw-bili-purify').hidden, false, '固定 B 站净化后非 B 站域名也保持可见');
      const savedPins = JSON.parse(w.localStorage.getItem('myide-browser-pinned-tools') || '[]');
      assert(savedPins.includes('find') && savedPins.includes('dark') && savedPins.includes('devtools'), '固定状态持久化到 localStorage');

      // 取消固定代理后恢复 ⋯ 菜单代理覆盖圆点标记 class
      f.pushToolbarPin({ key: 'proxy', pinned: false });
      assert.equal(d.getElementById('bw-proxy-quick').hidden, true);
      assert.equal(d.getElementById('bw-more-btn').classList.contains('is-proxy-unpinned'), true);

      // openMoreMenu 传递最新 pinnedTools
      calls.popupMoreMenu.length = 0;
      f.setMoreMenuResult({ action: 'cancel' });
      d.getElementById('bw-more-btn').click();
      await tick();
      assert(Array.isArray(calls.popupMoreMenu[0]?.pinnedTools), 'popupMoreMenu 透传 pinnedTools');
      assert(!calls.popupMoreMenu[0].pinnedTools.includes('proxy'), '未固定代理不再出现在 pinnedTools');
      assert(calls.popupMoreMenu[0].pinnedTools.includes('find'), '已固定页内查找出现在 pinnedTools');

      // 点击已固定按钮直达功能
      d.getElementById('bw-pin-find').click();
      assert.equal(d.getElementById('bw-find-bar').hidden, false);
      assert.equal(d.getElementById('bw-pin-find').getAttribute('aria-pressed'), 'true');
      d.getElementById('bw-pin-find').click();
      assert.equal(d.getElementById('bw-find-bar').hidden, true);

      const favModeBefore = w.BrowserPanel.favBarMode;
      d.getElementById('bw-pin-favbar').click();
      assert.notEqual(w.BrowserPanel.favBarMode, favModeBefore, '固定收藏夹栏按钮一键切换显示模式');

      d.getElementById('bw-pin-history').click();
      assert.equal(w.BrowserPanel.historyPanelOpen, true);
      assert.equal(d.getElementById('bw-pin-history').getAttribute('aria-pressed'), 'true');
      d.getElementById('bw-pin-history').click();
      assert.equal(w.BrowserPanel.historyPanelOpen, false);

      const devBefore = calls.openDevTools.length;
      d.getElementById('bw-pin-devtools').click();
      assert.equal(calls.openDevTools.length, devBefore + 1, '固定开发者工具按钮点击直开 DevTools');

      const beforeDlClose = calls.downloadsClose;
      w.BrowserPanel.hide();
      assert(calls.downloadsClose > beforeDlClose, 'BrowserPanel.hide() 关闭下载面板防吞首次 Esc');
    } finally {
      f.close();
    }
  });

  console.log(`浏览器审核优化（P0/P1/P2）：${passed} 通过 / 0 失败`);
})().catch((err) => {
  console.error(err.stack || err);
  process.exit(1);
});
