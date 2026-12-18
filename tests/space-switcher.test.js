// tests/space-switcher.test.js —— 四空间居中弹窗切换、MRU、原生视图白名单与底栏样式契约
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const rootDir = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
const plain = (list) => Array.from(list || []);

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('PASS ' + name);
  } catch (error) {
    console.error('FAIL ' + name);
    throw error;
  }
}

function createFixture(options = {}) {
  const dom = new JSDOM(read('renderer/index.html'), {
    url: 'https://space-switcher.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  const switched = [];
  let spaceMode = options.spaceMode || 'dev';
  let capturing = false;
  let effectiveKeys = options.effectiveKeys || ['alt+q'];

  w.Modal = { stack: [] };
  w.App = {
    getSpaceMode: () => spaceMode,
    switchSpace: (next) => { switched.push(next); spaceMode = next; return true; },
  };
  w.Shortcuts = {
    effectiveKeys: () => effectiveKeys,
    isCapturing: () => capturing,
  };
  w.BrowserPanel = { syncOverlay: () => {} };

  if (options.storage) {
    for (const [key, value] of Object.entries(options.storage)) w.localStorage.setItem(key, value);
  }

  w.eval(read('renderer/space-switcher.js'));

  const q = (selector) => d.querySelector(selector);
  const cards = () => [...(q('.space-sw-row')?.children || [])];
  const selectedCard = () => cards().find((card) => card.classList.contains('selected'));
  const keydown = (key, mods = {}, target = d) => {
    const event = new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods });
    target.dispatchEvent(event);
    return event;
  };
  const keyup = (key, mods = {}, target = d) => {
    const event = new w.KeyboardEvent('keyup', { key, bubbles: true, cancelable: true, ...mods });
    target.dispatchEvent(event);
    return event;
  };
  const setSpaceMode = (next) => { spaceMode = next; };
  const setCapturing = (next) => { capturing = !!next; };
  return { dom, w, d, q, cards, selectedCard, keydown, keyup, switched, setSpaceMode, setCapturing, setEffectiveKeys: (next) => { effectiveKeys = next; } };
}

(async () => {
  await test('MRU 清洗、去重、补齐缺失项并持久化，recordSpace 与 getOrder 保持当前空间在队首', async () => {
    const f = createFixture({ storage: { 'myide-space-mru': JSON.stringify(['study', 'bogus', 'study', 42, 'dev']) } });
    try {
      const sw = f.w.SpaceSwitcher;
      assert.deepEqual(plain(sw.getOrder()), ['dev', 'study', 'bookshelf', 'browser']);
      f.setSpaceMode('study');
      assert.deepEqual(plain(sw.getOrder()), ['study', 'dev', 'bookshelf', 'browser']);

      sw.recordSpace('browser');
      assert.deepEqual(plain(JSON.parse(f.w.localStorage.getItem('myide-space-mru'))), ['browser', 'study', 'dev', 'bookshelf']);
      const before = f.w.localStorage.getItem('myide-space-mru');
      sw.recordSpace('browser');
      assert.equal(f.w.localStorage.getItem('myide-space-mru'), before, '队首相同不重复写回');
      sw.recordSpace('unknown');
      assert.equal(f.w.localStorage.getItem('myide-space-mru'), before, '非法空间忽略');
      assert.deepEqual(plain(sw.getOrder()), ['study', 'browser', 'dev', 'bookshelf'], '当前空间固定排到队首');

      const broken = createFixture({ storage: { 'myide-space-mru': '{bad-json' } });
      try {
        assert.deepEqual(plain(broken.w.SpaceSwitcher.getOrder()), ['dev', 'bookshelf', 'study', 'browser']);
      } finally { broken.dom.window.close(); }
    } finally { f.dom.window.close(); }
  });

  await test('Alt+Q 首次默认选中索引 1，连续 trigger 循环且保持本轮快照顺序', async () => {
    const f = createFixture({ storage: { 'myide-space-mru': JSON.stringify(['bookshelf', 'study', 'browser', 'dev']) } });
    try {
      const sw = f.w.SpaceSwitcher;
      f.setSpaceMode('dev');
      f.keydown('Alt', { altKey: true });
      sw.trigger(1);
      assert.equal(sw.isOpen(), true);
      const overlay = f.q('#space-switcher-overlay');
      assert.equal(overlay.classList.contains('hidden'), false);
      assert.equal(overlay.getAttribute('role'), 'dialog');
      assert.equal(overlay.getAttribute('aria-modal'), 'true');
      assert.equal(overlay.getAttribute('aria-label'), '切换工作空间');
      assert.deepEqual(plain(f.cards()).map((card) => card.dataset.space), ['dev', 'bookshelf', 'study', 'browser']);
      assert.equal(f.selectedCard().dataset.space, 'bookshelf', '正切默认落到上一次空间（索引 1）');
      assert(f.q('.space-sw-current-dot').closest('.space-sw-card').dataset.space === 'dev', '当前空间卡片显示圆点');
      assert(f.q('.space-sw-footer').textContent.includes('松开 Alt 切换'));

      sw.recordSpace('browser');
      sw.trigger(1);
      assert.equal(f.selectedCard().dataset.space, 'study', '重复按下在当前快照内向前移动');
      assert.deepEqual(plain(f.cards()).map((card) => card.dataset.space), ['dev', 'bookshelf', 'study', 'browser'], '展开期间不重排快照');
      sw.trigger(1);
      assert.equal(f.selectedCard().dataset.space, 'browser');
      sw.trigger(1);
      assert.equal(f.selectedCard().dataset.space, 'dev', '循环回队首');
      sw.trigger(1);
      assert.equal(f.selectedCard().dataset.space, 'bookshelf');
      sw.cancel();
    } finally { f.dom.window.close(); }
  });

  await test('Alt+Shift+Q 反向选择并保持绑定键方向', async () => {
    const f = createFixture({ storage: { 'myide-space-mru': JSON.stringify(['dev', 'bookshelf', 'study', 'browser']) } });
    try {
      const sw = f.w.SpaceSwitcher;
      f.setSpaceMode('dev');
      f.keydown('Alt', { altKey: true });
      sw.trigger(-1);
      assert.equal(f.selectedCard().dataset.space, 'browser', '反向从索引 0 退到队尾');
      sw.trigger(1);
      assert.equal(f.selectedCard().dataset.space, 'dev');
      sw.cancel();
      f.keyup('Alt', { altKey: false });
      f.setEffectiveKeys(['ctrl+q']);
      sw.trigger(1);
      assert(f.q('.space-sw-footer').textContent.includes('松开 Ctrl 切换'), '无真实按住键时回落到绑定主键名');
      assert.equal(f.selectedCard().dataset.space, 'bookshelf');
      sw.cancel();
    } finally { f.dom.window.close(); }
  });

  await test('松开 Alt 提交切换，切到自身时不重复调用 switchSpace', async () => {
    const f = createFixture({ storage: { 'myide-space-mru': JSON.stringify(['dev', 'bookshelf', 'study', 'browser']) } });
    try {
      const sw = f.w.SpaceSwitcher;
      f.setSpaceMode('dev');
      f.keydown('Alt', { altKey: true });
      sw.trigger(1);
      assert.equal(f.selectedCard().dataset.space, 'bookshelf');
      f.keyup('Alt', { altKey: false });
      assert.equal(sw.isOpen(), false);
      assert.equal(f.q('#space-switcher-overlay').classList.contains('hidden'), true);
      assert.deepEqual(plain(f.switched), ['bookshelf']);

      f.setSpaceMode('dev');
      f.keydown('Alt', { altKey: true });
      sw.trigger(1);
      sw.trigger(1);
      sw.trigger(1);
      sw.trigger(1);
      assert.equal(f.selectedCard().dataset.space, 'dev');
      f.keyup('Alt', { altKey: false });
      assert.equal(sw.isOpen(), false);
      assert.deepEqual(plain(f.switched), ['bookshelf'], '选回当前空间只关闭弹窗');
    } finally { f.dom.window.close(); }
  });

  await test('Esc、blur、点击遮罩取消；点击卡片提交；handleModifierRelease 兜底提交', async () => {
    const f = createFixture({ storage: { 'myide-space-mru': JSON.stringify(['dev', 'bookshelf', 'study', 'browser']) } });
    try {
      const sw = f.w.SpaceSwitcher;
      f.setSpaceMode('dev');
      f.keydown('Alt', { altKey: true });
      sw.trigger(1);
      const esc = f.keydown('Escape');
      assert.equal(esc.defaultPrevented, true);
      assert.equal(sw.isOpen(), false);
      assert.equal(f.q('#space-switcher-overlay').classList.contains('hidden'), true);

      sw.trigger(1);
      f.w.dispatchEvent(new f.w.Event('blur'));
      assert.equal(sw.isOpen(), false);
      assert.equal(f.switched.length, 0);

      sw.trigger(1);
      f.q('#space-switcher-overlay').dispatchEvent(new f.w.MouseEvent('click', { bubbles: true, cancelable: true }));
      assert.equal(sw.isOpen(), false);
      assert.equal(f.switched.length, 0);

      sw.trigger(1);
      const studyCard = f.cards().find((card) => card.dataset.space === 'study');
      studyCard.click();
      assert.equal(sw.isOpen(), false);
      assert.deepEqual(plain(f.switched), ['study']);

      f.setSpaceMode('dev');
      f.keydown('Alt', { altKey: true });
      sw.trigger(1);
      sw.handleModifierRelease('ctrl');
      assert.equal(sw.isOpen(), true, '非当前按住修饰键不提交');
      sw.handleModifierRelease('alt');
      assert.equal(sw.isOpen(), false);
      assert.deepEqual(plain(f.switched), ['study', 'bookshelf']);

      f.setSpaceMode('dev');
      sw.trigger(1);
      sw.handleModifierRelease();
      assert.equal(sw.isOpen(), false);
      assert.deepEqual(plain(f.switched), ['study', 'bookshelf', 'bookshelf']);
    } finally { f.dom.window.close(); }
  });

  await test('Modal.stack、Shortcuts.isCapturing、dialog[open] 与图片灯箱存在时不呼出', async () => {
    const f = createFixture();
    try {
      const sw = f.w.SpaceSwitcher;
      f.w.Modal.stack.push({});
      sw.trigger(1);
      assert.equal(sw.isOpen(), false);
      f.w.Modal.stack.pop();

      f.setCapturing(true);
      sw.trigger(1);
      assert.equal(sw.isOpen(), false);
      f.setCapturing(false);

      const dialog = f.d.createElement('dialog');
      dialog.open = true;
      f.d.body.appendChild(dialog);
      sw.trigger(1);
      assert.equal(sw.isOpen(), false);
      dialog.remove();

      const lightbox = f.d.createElement('div');
      lightbox.className = 'img-lightbox';
      f.d.body.appendChild(lightbox);
      sw.trigger(1);
      assert.equal(sw.isOpen(), false);
      lightbox.remove();

      sw.trigger(1);
      assert.equal(sw.isOpen(), true);
      sw.cancel();
    } finally { f.dom.window.close(); }
  });

  await test('原生浏览器白名单包含 space-switcher 与 space-switcher-prev', async () => {
    const service = require('../src/main/browser/tool-shortcuts').createService();
    assert.equal(service.set([
      { id: 'space-switcher', combos: ['alt+q'] },
      { id: 'space-switcher-prev', combos: ['alt+shift+q'] },
    ]).ok, true);
    assert.equal(service.match({ type: 'keyDown', key: 'q', alt: true }), 'space-switcher');
    assert.equal(service.match({ type: 'keyDown', key: 'Q', alt: true, shift: true }), 'space-switcher-prev');
    const nativeService = read('src/main/browser/tool-shortcuts.js');
    assert(nativeService.includes("'space-switcher'"));
    assert(nativeService.includes("'space-switcher-prev'"));
  });

  await test('reader-plus.css 底栏胶囊四边等距 2px、按钮撑满且无亚像素图标缺陷，并含居中弹窗样式', async () => {
    const css = read('renderer/reader-plus.css');
    const dockRule = css.match(/\.sb-space-dock\s*\{([^}]*)\}/) || [];
    assert(dockRule[1], '存在 .sb-space-dock 规则');
    assert(/padding:\s*2px\s*;/.test(dockRule[1]), '底栏胶囊四边等距 padding: 2px');
    assert(/box-sizing:\s*border-box\s*;/.test(dockRule[1]), '高度按 border-box 计算避免内容裁切');
    assert(/height:\s*clamp\(20px,\s*calc\(100%\s*-\s*4px\),\s*24px\)/.test(dockRule[1]));

    const btnRule = css.match(/(?:^|\n)\.sb-space-btn\s*\{([^}]*)\}/) || [];
    assert(btnRule[1], '存在 .sb-space-btn 规则');
    assert(/height:\s*100%\s*;/.test(btnRule[1]), '按钮吃满去掉 padding 后的内高');
    assert(/align-self:\s*stretch\s*;/.test(btnRule[1]));
    assert(/box-sizing:\s*border-box\s*;/.test(btnRule[1]));
    assert(!/\bheight:\s*16px\s*;/.test(btnRule[1]), '不再硬编码 16px 导致顶边切半像素');
    assert(!/\.sb-space-btn\s+\.ic\s*\{[^}]*11\.5px/.test(css), '图标使用整数像素');
    const iconRule = css.match(/\.sb-space-btn\s+\.ic\s*\{([^}]*)\}/) || [];
    assert(/width:\s*12px\s*;/.test(iconRule[1]) && /height:\s*12px\s*;/.test(iconRule[1]));

    const overlayRule = css.match(/#space-switcher-overlay\s*\{([^}]*)\}/) || [];
    assert(overlayRule[1], '存在 #space-switcher-overlay 规则');
    assert(/position:\s*fixed\s*;/.test(overlayRule[1]));
    assert(/z-index:\s*9500\s*;/.test(overlayRule[1]));
    assert(/padding-top:\s*30vh\s*;/.test(overlayRule[1]));
    assert(/#space-switcher-overlay\.hidden\s*\{\s*display:\s*none\s*;?\s*\}/.test(css));
    const cardRule = css.match(/\.space-sw-card\s*\{([^}]*)\}/) || [];
    assert(/width:\s*104px\s*;/.test(cardRule[1]) && /height:\s*96px\s*;/.test(cardRule[1]));
    const svgRule = css.match(/\.space-sw-card\s+\.ic\s*\{([^}]*)\}/) || [];
    assert(/width:\s*28px\s*;/.test(svgRule[1]) && /height:\s*28px\s*;/.test(svgRule[1]) && /stroke-width:\s*1\.4\s*;/.test(svgRule[1]));
    assert(!/(?:^|\n)\.space-sw-name\s*\{[^}]*flex:\s*1/.test(css), '顶栏菜单 .space-sw-name 必须限定在 .space-sw-item 内，防止污染弹窗卡片');
    assert(/\.space-sw-item\s+\.space-sw-name\s*\{[^}]*flex:\s*1/.test(css));
    assert(/\.space-sw-card\s+\.space-sw-name\s*\{[^}]*flex:\s*0\s+0\s+auto/.test(css));
    assert(/\.space-sw-card\.selected\s+\.ic\s*\{[^}]*color:\s*var\(--accent\)/.test(css));
    assert(/\.space-sw-current-dot\s*\{[^}]*width:\s*6px\s*;[^}]*height:\s*6px\s*;/.test(css));
  });

  console.log(`ALL PASS (${passed}) space-switcher tests`);
})();
