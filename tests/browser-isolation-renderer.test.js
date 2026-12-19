// 渲染层「零干扰」回归测试：IDE 主题 ↔ 浏览器网页深浅彻底解耦 + 书签栏文件夹走原生菜单不摘除视频视图。
// 纯 Node/JSDOM，无 Electron 依赖。
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const DARK_KEY = 'myide-browser-darkmode';
let passed = 0;

function fixture({ light = false, withPopup = true } = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8'), {
    url: 'https://isolation.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  const calls = [];
  let popupResult = { action: 'cancel' };

  w.MI = { toast() {} };
  let ideLight = light;
  w.Theme = { current: () => (ideLight ? 'sora-day' : 'crimson'), isLight: () => ideLight };
  w.App = {
    root: null,
    getTool: () => 'browser',
    showTool() {},
    switchTool() {},
    closeBrowser() {},
    setEditorCollapsed() {},
    toggleSidebar() {},
    toggleRightSidebar() {},
    isEditorFullscreen: () => false,
    setEditorFullscreen() {},
    resetCtxMenu(extraClass = '') {
      const menu = d.getElementById('ctx-menu');
      if (!menu) return null;
      menu.className = extraClass ? extraClass + ' hidden' : 'hidden';
      menu.replaceChildren();
      return menu;
    },
  };
  w.Modal = { stack: [], show() {}, hide() {}, prompt: async () => '名称', confirm: async () => true };

  const browserBridge = {
    viewOpen: async () => ({ ok: true }),
    viewHide: async (opts) => {
      calls.push({ op: 'hide', snapshot: !!opts?.snapshot });
      return { ok: true, image: null };
    },
    viewBounds: () => {},
    viewNav: async (cmd) => calls.push({ op: 'nav', cmd }),
    closeTabs: async () => {},
    selectTab: async () => {},
    setColorScheme: async (mode) => {
      calls.push({ op: 'colorScheme', mode });
      return { ok: true };
    },
    onState(cb) { w.__browserState = cb; },
    onCmd: (cb) => { w.__browserCmd = cb; },
    onNewTab() {},
  };
  if (withPopup) {
    browserBridge.popupFavFolder = async (payload) => {
      calls.push({ op: 'popupFavFolder', payload });
      return popupResult;
    };
  }
  w.myIDE = { browser: browserBridge };

  w.eval(fs.readFileSync(path.join(__dirname, '../renderer/browser-tabs.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(__dirname, '../renderer/browser.js'), 'utf8'));
  w.BrowserPanel.init();

  const viewEl = d.getElementById('browser-view');
  Object.defineProperty(viewEl, 'getBoundingClientRect', {
    value: () => ({ x: 240, y: 72, left: 240, top: 72, right: 1200, bottom: 820, width: 960, height: 748 }),
    configurable: true,
  });

  return {
    w, d, calls,
    setLight: (next) => { ideLight = !!next; },
    setPopupResult: (next) => { popupResult = next; },
    q: (sel) => d.querySelector(sel),
    close() { w.close(); },
  };
}

async function testDom(name, fn, options) {
  const f = fixture(options);
  try {
    await fn(f);
    passed++;
    console.log('ok ' + name);
  } finally {
    f.close();
  }
}

function seedFolder(w, { folder = '工作', items = [] } = {}) {
  w.localStorage.setItem('myide-browser-folders', JSON.stringify([folder]));
  w.localStorage.setItem('myide-browser-favs', JSON.stringify(items.map((it) => ({
    url: it.url, title: it.title, ts: 1, folder,
  }))));
}

(async () => {
  // 1. 切 IDE 主题绝不下发 setColorScheme
  await testDom('切 IDE 明/暗主题：syncThemeColorScheme() 恒不下发 setColorScheme 干扰网页主题', async (f) => {
    const { w, calls } = f;
    assert.equal(calls.filter((c) => c.op === 'colorScheme').length, 1, '启动时仅下发 1 次初始深浅');

    calls.length = 0;
    // 强制首次运行无历史偏好：确认不再有「无偏好就跟 IDE 走」的后门
    w.localStorage.removeItem(DARK_KEY);
    assert.equal(w.BrowserPanel.syncThemeColorScheme(), false, 'syncThemeColorScheme() 恒返回 false');

    f.setLight(true);
    assert.equal(w.BrowserPanel.syncThemeColorScheme(), false, '切到浅色主题仍返回 false');
    f.setLight(false);
    assert.equal(w.BrowserPanel.syncThemeColorScheme(), false, '切回深色主题仍返回 false');
    for (let i = 0; i < 3; i++) w.BrowserPanel.syncThemeColorScheme();

    assert.equal(calls.filter((c) => c.op === 'colorScheme').length, 0, '反复切 IDE 主题 setColorScheme 调用次数必须为 0');
  });

  // 2. 深浅按钮仍生效并落盘
  await testDom('浏览器工具栏深浅按钮：照常下发 setColorScheme 并持久化 localStorage', async (f) => {
    const { w, d, calls } = f;
    const btn = d.getElementById('bw-dark');
    assert(btn, '工具栏存在网页深浅按钮');

    calls.length = 0;
    w.localStorage.removeItem(DARK_KEY);
    const before = w.BrowserPanel.darkMode;
    btn.click();
    await tick();

    const sent = calls.filter((c) => c.op === 'colorScheme');
    assert.equal(sent.length, 1, '用户点一次按钮下发 1 次 setColorScheme');
    const after = w.BrowserPanel.darkMode;
    assert.notEqual(after, before, '状态确实切换了');
    assert.equal(w.localStorage.getItem(DARK_KEY), after, '用户选择持久化到 localStorage');
    assert.equal(sent[0].mode, after, '下发的 mode 与当前状态一致');

    // 再点一次仍然生效（用户操作从不被 IDE 主题逻辑拦截）
    calls.length = 0;
    btn.click();
    await tick();
    assert.equal(calls.filter((c) => c.op === 'colorScheme').length, 1, '再次点击继续下发');
  });

  // 3. 首次运行初始化：立即持久化，避免下次又被 IDE 主题带跑
  await testDom('首次运行无历史偏好：initDarkMode 立即持久化初始值，之后不再跟 IDE 主题漂移', async (f) => {
    const { w, calls } = f;
    // fixture 走的就是「无历史记录 + IDE 深色」的一次冷启动
    const saved = w.localStorage.getItem(DARK_KEY);
    assert(['dark', 'light', 'system'].includes(saved), '首次启动立即落盘偏好, got ' + saved);
    assert.equal(saved, 'dark', 'IDE 深色首启 ⇒ 网页深色');
    assert.equal(calls.filter((c) => c.op === 'colorScheme').length, 1, '首启仅下发 1 次');

    // 落盘后切成浅色 IDE 主题：偏好不该被改写
    calls.length = 0;
    f.setLight(true);
    w.BrowserPanel.syncThemeColorScheme();
    assert.equal(w.localStorage.getItem(DARK_KEY), 'dark', 'IDE 主题切换不改写已落盘的网页深浅');
    assert.equal(calls.filter((c) => c.op === 'colorScheme').length, 0, '且不下发 colorScheme');
  });

  // 4. 书签栏文件夹走原生菜单
  await testDom('书签栏文件夹：popupFavFolder 存在时走原生菜单，0 次 viewHide、不展开 HTML 弹层', async (f) => {
    const { w, d, calls } = f;
    seedFolder(w, {
      folder: '工作',
      items: [
        { url: 'https://a.test/', title: 'A 站' },
        { url: 'https://b.test/', title: 'B 站' },
      ],
    });
    w.BrowserPanel.show();
    await tick();

    const btn = d.querySelector('#bw-favbar-items .bw-favbar-folder');
    assert(btn, '书签栏渲染出文件夹按钮');
    assert.equal(btn.dataset.favFolder, '工作');

    calls.length = 0;
    f.setPopupResult({ action: 'cancel' });
    btn.click();
    await tick(); await tick();

    const popup = calls.filter((c) => c.op === 'popupFavFolder');
    assert.equal(popup.length, 1, '调用了 popupFavFolder');
    const payload = popup[0].payload;
    assert.equal(payload.folderName, '工作');
    assert.equal(payload.items.length, 2, '传入文件夹内全部条目');
    // 跨 realm：渲染层里造的数组原型与 Node 侧不同，deepEqual 会误判，比较值即可
    assert.equal(payload.items.map((i) => i.url).join(','), 'https://a.test/,https://b.test/');
    assert.equal(payload.items[0].title, 'A 站');
    assert.equal(typeof payload.x, 'number');
    assert.equal(typeof payload.y, 'number');

    assert.equal(calls.filter((c) => c.op === 'hide').length, 0, '原生菜单路径 0 次 viewHide —— 正在播放的视频不被摘除');

    const ctxMenu = d.getElementById('ctx-menu');
    const opened = !ctxMenu.classList.contains('hidden') && ctxMenu.querySelector('.bw-fav-mlist');
    assert(!opened, '不展开会遮挡网页的 HTML 文件夹浮层');
  });

  // 5. open 动作正常导航
  await testDom('书签栏文件夹返回 { action: "open", url }：当前标签正常导航到目标 URL', async (f) => {
    const { w, d, calls } = f;
    seedFolder(w, { folder: '工作', items: [{ url: 'https://a.test/', title: 'A 站' }] });
    w.BrowserPanel.show();
    await tick();

    const btn = d.querySelector('#bw-favbar-items .bw-favbar-folder');
    assert(btn, '书签栏渲染出文件夹按钮');

    calls.length = 0;
    f.setPopupResult({ action: 'open', url: 'https://target.test/page' });
    btn.click();
    await tick(); await tick();

    assert.equal(calls.filter((c) => c.op === 'popupFavFolder').length, 1, '仍走原生菜单');
    assert.equal(calls.filter((c) => c.op === 'hide').length, 0, '导航也不摘除原生视图');
    assert.equal(w.BrowserPanel.url, 'https://target.test/page', '当前标签导航到 popupFavFolder 返回的 URL');
    assert.equal(w.BrowserPanel.tabs.length, 1, '不额外新开标签');
  });

  // 6. 无 popupFavFolder 时保留 HTML 降级
  await testDom('降级环境无 popupFavFolder：保留 HTML 文件夹浮层逻辑', async (f) => {
    const { w, d, calls } = f;
    seedFolder(w, { folder: '工作', items: [{ url: 'https://a.test/', title: 'A 站' }] });
    w.BrowserPanel.show();
    await tick();

    const btn = d.querySelector('#bw-favbar-items .bw-favbar-folder');
    assert(btn, '书签栏渲染出文件夹按钮');

    calls.length = 0;
    btn.click();
    await tick(); await tick();

    assert.equal(calls.filter((c) => c.op === 'popupFavFolder').length, 0, '无原生能力时不调用');
    const ctxMenu = d.getElementById('ctx-menu');
    assert(!ctxMenu.classList.contains('hidden'), '降级走 HTML 浮层');
    assert(ctxMenu.querySelector('.bw-fav-mlist'), '浮层内含文件夹条目列表');
  }, { withPopup: false });

  console.log('\n' + passed + ' 组用例全部通过');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
