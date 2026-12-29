'use strict';
const assert = require('assert/strict');
const { EventEmitter } = require('events');
const path = require('path');
const { pathToFileURL } = require('url');
const { createService, serializeItems, unescapeMnemonic, splitLabelAndShortcut } = require('../src/main/browser/browser-popup-menu');
const { bind } = require('../src/main/browser/browser-context-menu');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('ok ' + name);
}

function createFakeEnv({ appearance = { light: false, tokens: { '--bg-panel': '#171717' } } } = {}) {
  const handlers = new Map();
  const createdViews = [];
  const eventsLog = [];
  const ipcMain = {
    handle(channel, fn) {
      assert.equal(handlers.has(channel), false, '禁止重复注册 IPC: ' + channel);
      handlers.set(channel, fn);
    },
  };

  class FakeWebContents extends EventEmitter {
    constructor() {
      super();
      this.mainFrame = { id: 'main' };
      this.url = '';
      this.destroyed = false;
      this.sent = [];
      this.focused = 0;
      this.closed = 0;
      this.zoom = 1;
      this.loadCount = 0;
      this.windowOpenHandler = null;
      this.inputEvents = [];
    }
    isDestroyed() { return this.destroyed; }
    getURL() { return this.url; }
    setWindowOpenHandler(fn) { this.windowOpenHandler = fn; }
    setZoomFactor(z) { this.zoom = z; }
    focus() { this.focused++; }
    send(ch, payload) { this.sent.push({ ch, payload }); }
    sendInputEvent(ev) { this.inputEvents.push(ev); }
    async loadFile(filePath) {
      this.loadCount++;
      this.url = pathToFileURL(filePath).href;
    }
    close() {
      this.closed++;
      this.destroyed = true;
      this.emit('destroyed');
    }
  }

  class FakeWebContentsView {
    constructor(opts) {
      this.opts = opts;
      this.webContents = new FakeWebContents();
      this.bg = '';
      this.bounds = { x: 0, y: 0, width: 0, height: 0 };
      this.visible = true;
      createdViews.push(this);
    }
    setBackgroundColor(c) { this.bg = c; eventsLog.push('bg:' + c); }
    setBounds(b) { this.bounds = b; }
    getBounds() { return this.bounds; }
    getVisible() { return this.visible; }
  }

  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      this.destroyed = false;
      this.visible = true;
      this.size = [1280, 720];
      this.webContents = new FakeWebContents();
      const children = [];
      this.contentView = {
        children,
        addChildView(v) {
          const i = children.indexOf(v);
          if (i >= 0) children.splice(i, 1);
          children.push(v);
          eventsLog.push('addChildView');
        },
        removeChildView(v) {
          const i = children.indexOf(v);
          if (i >= 0) {
            children.splice(i, 1);
            eventsLog.push('removeChildView');
          }
        },
      };
    }
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.visible; }
    getContentSize() { return this.size; }
  }

  const service = createService({
    ipcMain,
    WebContentsView: FakeWebContentsView,
    getAppearance: async () => appearance,
  });

  const makeSenderEvent = (wc, overrides = {}) => ({
    sender: overrides.sender || wc,
    senderFrame: overrides.senderFrame !== undefined ? overrides.senderFrame : wc.mainFrame,
  });

  return { handlers, createdViews, eventsLog, FakeWindow, service, makeSenderEvent };
}

(async () => {
  await test('serializeItems：处理分隔线折叠、&& 还原、快捷键拆分、子菜单与禁用回调隔离', () => {
    assert.equal(unescapeMnemonic('A && B'), 'A & B');
    assert.deepEqual(splitLabelAndShortcut('页内查找… (Ctrl+F)'), { label: '页内查找…', shortcut: 'Ctrl+F' });
    assert.deepEqual(splitLabelAndShortcut('网页开发者工具 (F12)'), { label: '网页开发者工具', shortcut: 'F12' });
    assert.deepEqual(splitLabelAndShortcut('自定义代理 (127.0.0.1:7890)'), { label: '自定义代理 (127.0.0.1:7890)', shortcut: '' });

    let clicked = '';
    const { items, actions } = serializeItems([
      { type: 'separator' },
      { label: 'Q && A', toolTip: 'https://example.com', icon: 'bookmark', click: () => { clicked = 'qa'; } },
      { type: 'separator' },
      { type: 'separator' },
      { label: '隐藏项', visible: false, click: () => { clicked = 'hidden'; } },
      { label: '页内查找… (Ctrl+F)', click: () => { clicked = 'find'; } },
      {
        label: '代理',
        submenu: [
          { type: 'radio', label: '直连', checked: true, click: () => { clicked = 'direct'; } },
          { type: 'separator' },
        ],
      },
      { type: 'separator' },
    ]);

    assert.equal(items.length, 4, '首尾及重复分隔线应折叠');
    assert.equal(items[0].label, 'Q & A');
    assert.equal(items[0].icon, 'bookmark');
    assert.equal(typeof items[0].click, 'undefined', '回调不得出现在序列化对象中');
    assert.equal(items[1].type, 'separator');
    assert.equal(items[2].label, '页内查找…');
    assert.equal(items[2].shortcut, 'Ctrl+F');
    assert.equal(items[3].submenu.length, 1, '子菜单尾部孤立分隔线应被裁剪');
    assert.equal(items[3].submenu[0].type, 'radio');
    assert.equal(items[3].submenu[0].checked, true);

    actions.get(items[3].submenu[0].id)();
    assert.equal(clicked, 'direct');
  });

  await test('popup：复用池化透明 WebContentsView、严格校验 IPC、先卸载浮层再执行 click', async () => {
    const env = createFakeEnv();
    const win = new env.FakeWindow();
    const order = [];

    const p1 = env.service.popup(win, [
      { label: '打开', click: () => order.push('click:open:' + win.contentView.children.length) },
    ], { x: 120, y: 80, header: { title: 'AI', count: 1 } });

    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.createdViews.length, 1);
    const view = env.createdViews[0];
    assert.equal(view.bg, '#00000000');
    assert.deepEqual(view.bounds, { x: 0, y: 0, width: 1280, height: 720 });
    assert.equal(view.webContents.loadCount, 1);
    assert.deepEqual(env.service.getOverlayViews(win), [view]);

    const openMsg = view.webContents.sent.find((m) => m.ch === 'browser-menu:open');
    assert.ok(openMsg);
    assert.equal(openMsg.payload.header.title, 'AI');
    const token = openMsg.payload.token;
    const itemId = openMsg.payload.items[0].id;

    // 校验非法 sender / 错误 token / 非主框架都被拒绝
    const pickHandler = env.handlers.get('browser-menu:pick');
    const badToken = await pickHandler(env.makeSenderEvent(view.webContents), 'wrong', itemId);
    assert.equal(badToken.ok, false);
    const badFrame = await pickHandler(env.makeSenderEvent(view.webContents, { senderFrame: { id: 'sub' } }), token, itemId);
    assert.equal(badFrame.ok, false);
    const badSender = await pickHandler({ sender: { isDestroyed: () => false, getURL: () => '' }, senderFrame: null }, token, itemId);
    assert.equal(badSender.ok, false);
    assert.equal(win.contentView.children.length, 1, '拒绝非法请求后菜单保持打开');

    // 模拟 Chromium 在 Windows 上返回大写盘符 file:///D:/...，仍应放行合法点击
    view.webContents.url = view.webContents.url.replace(/^(file:\/\/\/)([a-z])(:\/)/, (_m, p, d, s) => `${p}${d.toUpperCase()}${s}`);

    // 合法点击：先 removeChildView 再执行 action
    const okPick = await pickHandler(env.makeSenderEvent(view.webContents), token, itemId);
    assert.equal(okPick.ok, true);
    const res1 = await p1;
    assert.equal(res1.picked, true);
    assert.deepEqual(order, ['click:open:0'], '执行 click 前必须已摘除覆盖层');
    assert.deepEqual(env.service.getOverlayViews(win), []);

    // 第二次弹出复用同一视图，不重新 loadFile
    let cancelled = 0;
    const p2 = env.service.popup(win, [{ label: '测试' }], {
      x: 10,
      y: 20,
      onCancel: () => { cancelled++; },
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.createdViews.length, 1);
    assert.equal(view.webContents.loadCount, 1);
    win.emit('blur');
    const res2 = await p2;
    assert.equal(res2.cancelled, true);
    assert.equal(cancelled, 1);
    assert.equal(win.contentView.children.length, 0);

    // 窗口 resize 收起、closed 销毁池化视图
    const p3 = env.service.popup(win, [{ label: '测试2' }]);
    await new Promise((r) => setTimeout(r, 10));
    win.emit('resize');
    assert.equal((await p3).cancelled, true);
    win.emit('closed');
    assert.equal(view.webContents.closed, 1);
    assert.equal(path.basename(view.opts.webPreferences.preload), 'browser-popup-menu-preload.js');
    assert.equal(view.opts.webPreferences.contextIsolation, true);
    assert.equal(view.opts.webPreferences.sandbox, true);
    assert.equal(view.opts.webPreferences.nodeIntegration, false);
  });

  await test('dismiss：支持外部点击穿透切换、原锚点左键收起不重开、网页区仅穿透右键', async () => {
    const env = createFakeEnv();
    const win = new env.FakeWindow();
    const dismissHandler = env.handlers.get('browser-menu:dismiss');
    const waitTick = () => new Promise((r) => setImmediate(r));
    const pageView = {
      webContents: {
        isDestroyed: () => false,
        focused: 0,
        inputEvents: [],
        focus() { this.focused++; },
        sendInputEvent(ev) { this.inputEvents.push(ev); },
      },
      bounds: { x: 100, y: 120, width: 800, height: 500 },
      getBounds() { return this.bounds; },
      getVisible() { return true; },
    };
    win.contentView.children.push(pageView);

    const openWithAnchor = async () => {
      const p = env.service.popup(win, [{ label: '项1' }], {
        x: 20,
        y: 60,
        anchorRect: { x: 20, y: 20, width: 80, height: 32 },
      });
      await new Promise((r) => setTimeout(r, 10));
      const overlay = env.createdViews[0];
      const msg = overlay.webContents.sent.filter((m) => m.ch === 'browser-menu:open').at(-1);
      return { p, overlay, token: msg.payload.token };
    };

    const handler = () => env.handlers.get('browser-menu:dismiss');

    // 1. 外部左键点击宿主界面（anchorRect 外且不在子视图内）：先收起菜单，再转发左键及修饰键
    {
      const { p, overlay, token } = await openWithAnchor();
      win.webContents.inputEvents.length = 0;
      const res = await handler()(env.makeSenderEvent(overlay.webContents), token, {
        x: 240, y: 36, button: 0, modifiers: ['shift', 'bogus'],
      });
      assert.equal(res.ok, true);
      assert.equal((await p).cancelled, true);
      assert.equal(win.contentView.children.includes(overlay), false, '转发前必须已摘除覆盖层');
      await waitTick();
      assert.deepEqual(win.webContents.inputEvents, [
        { type: 'mouseMove', x: 240, y: 36, modifiers: ['shift'] },
        { type: 'mouseDown', x: 240, y: 36, button: 'left', clickCount: 1, modifiers: ['shift'] },
        { type: 'mouseUp', x: 240, y: 36, button: 'left', clickCount: 1, modifiers: ['shift'] },
      ]);
      const closeMsg = overlay.webContents.sent.filter((m) => m.ch === 'browser-menu:close').at(-1);
      assert.ok(closeMsg);
    }

    // 2. 左键点回 anchorRect 内：仅收起菜单，不转发点击（toggle 关闭）
    {
      const { p, overlay, token } = await openWithAnchor();
      win.webContents.inputEvents.length = 0;
      await handler()(env.makeSenderEvent(overlay.webContents), token, {
        x: 50, y: 35, button: 0, modifiers: [],
      });
      assert.equal((await p).cancelled, true);
      await waitTick();
      assert.equal(win.webContents.inputEvents.length, 0);
    }

    // 3. 右键点回 anchorRect 内：收起菜单并转发右键点击
    {
      const { p, overlay, token } = await openWithAnchor();
      win.webContents.inputEvents.length = 0;
      await handler()(env.makeSenderEvent(overlay.webContents), token, {
        x: 50, y: 35, button: 2, modifiers: [],
      });
      assert.equal((await p).cancelled, true);
      await waitTick();
      assert.deepEqual(win.webContents.inputEvents, [
        { type: 'mouseMove', x: 50, y: 35, modifiers: [] },
        { type: 'mouseDown', x: 50, y: 35, button: 'right', clickCount: 1, modifiers: [] },
        { type: 'mouseUp', x: 50, y: 35, button: 'right', clickCount: 1, modifiers: [] },
      ]);
    }

    // 4. 左键点击子 WebContentsView（网页区）内：仅收起菜单，不转发点击
    {
      const { p, overlay, token } = await openWithAnchor();
      win.webContents.inputEvents.length = 0;
      pageView.webContents.inputEvents.length = 0;
      await handler()(env.makeSenderEvent(overlay.webContents), token, {
        x: 300, y: 260, button: 0, modifiers: [],
      });
      assert.equal((await p).cancelled, true);
      await waitTick();
      assert.equal(win.webContents.inputEvents.length, 0);
      assert.equal(pageView.webContents.inputEvents.length, 0);
    }

    // 5. 右键点击子 WebContentsView（网页区）内：收起菜单并向子视图转发局部坐标右键点击
    {
      const { p, overlay, token } = await openWithAnchor();
      win.webContents.inputEvents.length = 0;
      pageView.webContents.inputEvents.length = 0;
      await handler()(env.makeSenderEvent(overlay.webContents), token, {
        x: 300, y: 260, button: 2, modifiers: ['control'],
      });
      assert.equal((await p).cancelled, true);
      await waitTick();
      assert.equal(win.webContents.inputEvents.length, 0);
      assert.deepEqual(pageView.webContents.inputEvents, [
        { type: 'mouseMove', x: 200, y: 140, modifiers: ['control'] },
        { type: 'mouseDown', x: 200, y: 140, button: 'right', clickCount: 1, modifiers: ['control'] },
        { type: 'mouseUp', x: 200, y: 140, button: 'right', clickCount: 1, modifiers: ['control'] },
      ]);
    }

    // 6. 无 click 参数的 dismiss（如 Escape）：仅收起菜单，不转发点击
    {
      const { p, overlay, token } = await openWithAnchor();
      win.webContents.inputEvents.length = 0;
      pageView.webContents.inputEvents.length = 0;
      assert.equal(typeof dismissHandler, 'undefined', 'bindIpc 在首次 popup 时延迟绑定');
      await handler()(env.makeSenderEvent(overlay.webContents), token);
      assert.equal((await p).cancelled, true);
      await waitTick();
      assert.equal(win.webContents.inputEvents.length, 0);
      assert.equal(pageView.webContents.inputEvents.length, 0);
    }

    win.emit('closed');
  });

  await test('togglePin：serializeItems 隔离回调且 browser-menu:toggle-pin 保持菜单打开实时切换', async () => {
    let pinnedState = false;
    let toggleCalls = 0;
    const { items, pinActions } = serializeItems([
      {
        label: '页内查找… (Ctrl+F)',
        icon: 'find',
        pinKey: 'find',
        pinned: false,
        onTogglePin: () => ({ pinned: true }),
        click: () => {},
      },
      {
        label: '网页缩放（100%）',
        icon: 'zoom',
        submenu: [{ label: '放大', click: () => {} }],
      },
    ]);
    assert.equal(items[0].icon, 'find');
    assert.equal(items[0].pinKey, 'find');
    assert.equal(items[0].pinned, false);
    assert.equal(typeof items[0].onTogglePin, 'undefined', 'onTogglePin 回调不得泄漏到序列化对象');
    assert.equal(typeof pinActions.get(items[0].id), 'function');
    assert.equal(items[1].pinKey, undefined);

    const env = createFakeEnv();
    const win = new env.FakeWindow();
    const p = env.service.popup(win, [
      {
        label: '浏览器代理（跟随系统）',
        icon: 'proxy',
        pinKey: 'proxy',
        pinned: pinnedState,
        onTogglePin: () => {
          toggleCalls++;
          pinnedState = !pinnedState;
          return { pinned: pinnedState };
        },
        click: () => {},
      },
    ], { x: 100, y: 60 });
    await new Promise((r) => setTimeout(r, 10));
    const view = env.createdViews[0];
    const openMsg = view.webContents.sent.find((m) => m.ch === 'browser-menu:open');
    const token = openMsg.payload.token;
    const itemId = openMsg.payload.items[0].id;
    const pinHandler = env.handlers.get('browser-menu:toggle-pin');
    assert.equal(typeof pinHandler, 'function');

    // 非法 sender / 错误 token 必须拒绝
    assert.equal((await pinHandler(env.makeSenderEvent(view.webContents), 'bad-token', itemId)).ok, false);
    assert.equal((await pinHandler(env.makeSenderEvent(view.webContents, { senderFrame: { id: 'sub' } }), token, itemId)).ok, false);
    assert.equal(toggleCalls, 0);

    // 连续切换两次，菜单浮层始终保持挂载不关闭
    const r1 = await pinHandler(env.makeSenderEvent(view.webContents), token, itemId);
    assert.deepEqual(r1, { ok: true, pinned: true });
    assert.equal(win.contentView.children.length, 1, '切换固定状态不得关闭弹窗');

    const r2 = await pinHandler(env.makeSenderEvent(view.webContents), token, itemId);
    assert.deepEqual(r2, { ok: true, pinned: false });
    assert.equal(toggleCalls, 2);
    assert.equal(win.contentView.children.length, 1, '第二次切换仍保持弹窗打开');

    // 最后正常关闭
    const dismissHandler = env.handlers.get('browser-menu:dismiss');
    await dismissHandler(env.makeSenderEvent(view.webContents), token);
    assert.equal((await p).cancelled, true);
    win.emit('closed');
  });

  await test('browser-context-menu：注入 popupMenu 时优先走主题化菜单，异常降级原生 Menu.popup', async () => {
    const wc = new EventEmitter();
    wc.isDestroyed = () => false;
    wc.navigationHistory = { canGoBack: () => false, canGoForward: () => false };
    let themedCalls = 0;
    let nativeCalls = 0;

    const unbind1 = bind({
      webContents: wc,
      Menu: { buildFromTemplate: () => ({ popup: () => { nativeCalls++; } }) },
      clipboard: { writeText: () => {} },
      getWindow: () => ({ isDestroyed: () => false }),
      translate: () => {},
      openExternal: () => {},
      popupMenu: async (_win, items) => {
        themedCalls++;
        assert.ok(items.some((i) => i.label === '全选'));
      },
    });
    wc.emit('context-menu', {}, {});
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(themedCalls, 1);
    assert.equal(nativeCalls, 0);
    unbind1();

    const unbind2 = bind({
      webContents: wc,
      Menu: { buildFromTemplate: () => ({ popup: () => { nativeCalls++; } }) },
      clipboard: { writeText: () => {} },
      getWindow: () => ({ isDestroyed: () => false }),
      translate: () => {},
      openExternal: () => {},
      popupMenu: async () => { throw new Error('overlay failed'); },
    });
    wc.emit('context-menu', {}, {});
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(nativeCalls, 1, '主题化菜单抛错时应自动降级到原生 Menu.popup');
    unbind2();
  });

  console.log(`主题化浏览器菜单：${passed} 通过 / 0 失败`);
})().catch((err) => {
  console.error(err.stack || err);
  process.exit(1);
});
