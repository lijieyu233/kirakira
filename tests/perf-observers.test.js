'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  await test('settings.js 不再对 document.body 挂 subtree:true 观察器', () => {
    const src = read('renderer/settings.js');
    assert.equal(/mo\.observe\(document\.body,\s*\{\s*childList:\s*true,\s*subtree:\s*true\s*\}\)/.test(src), false);
    assert.match(src, /const host = box\.parentNode \|\| document\.getElementById\('modal-mask'\) \|\| document\.body;/);
    assert.match(src, /mo\.observe\(host,\s*\{\s*childList:\s*true\s*\}\);/);
  });

  await test('ai-panel.js visualizationObserver 作用域收窄且租约归零自动断开', () => {
    const src = read('renderer/ai-panel.js');
    assert.equal(/visualizationObserver\.observe\(document\.body,/.test(src), false);
    assert.match(src, /const visRoot=document\.getElementById\('ai-messages'\)\|\|document\.getElementById\('ai-panel'\)\|\|document\.body;/);
    assert.match(src, /if\(visualizationLeases\.size===0\|\|!mutations\.some\(m=>m\.removedNodes&&m\.removedNodes\.length>0\)\)return;/);
    assert.match(src, /if\(visualizationLeases\.size===0\)\{\s*visualizationObserver\.disconnect\(\);\s*visualizationObserver=null;\s*\}/);
  });

  await test('browser.js overlayMo 隐藏态早退且过滤无关 AI 流式消息变更，healTick 隐藏态早退', () => {
    const src = read('renderer/browser.js');
    assert.match(src, /function healTick\(\)\s*\{\s*if \(!visible \|\| !hasPage\) return;/);
    assert.match(src, /if \(!visible \|\| !hasPage\) \{[\s\S]{0,400}return;\s*\}/);
    assert.match(src, /m\.target\.closest\?\.\('#ai-messages, \.ai-messages'\)/);
  });

  await test('jsdom 行为验证：#ai-messages 高频插入普通节点不触发 viewHide，浮层弹出立即触发', async () => {
    const dom = new JSDOM(read('renderer/index.html'), {
      url: 'https://perf-observers.test',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    const hideCalls = [];
    w.MI = { toast() {} };
    w.Theme = { current: () => 'crimson', isLight: () => false };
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
    };
    w.myIDE = {
      browser: {
        viewOpen: async () => ({ ok: true }),
        viewHide: async (opts) => { hideCalls.push(opts); return { ok: true, detached: true }; },
        viewBounds() {},
        viewNav: async () => {},
        closeTabs: async () => {},
        selectTab: async () => {},
        setColorScheme: async () => ({ ok: true }),
        onState() {},
        onCmd() {},
        onNewTab() {},
      },
    };
    const rect = (x, y, width, height) => ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height });
    w.eval(read('renderer/browser-tabs.js'));
    w.eval(read('renderer/browser.js'));
    w.BrowserPanel.init();
    const view = d.getElementById('browser-view');
    Object.defineProperty(view, 'getBoundingClientRect', {
      value: () => rect(240, 72, 960, 748),
      configurable: true,
    });
    const settle = () => new Promise((r) => setTimeout(r, 25));

    const aiPanel = d.getElementById('ai-panel');
    aiPanel.classList.remove('hidden');
    let aiMessages = d.getElementById('ai-messages');
    if (!aiMessages) {
      aiMessages = d.createElement('div');
      aiMessages.id = 'ai-messages';
      aiPanel.appendChild(aiMessages);
    }

    // 浏览器隐藏态下插入流式消息不应触发 viewHide
    for (let i = 0; i < 20; i++) {
      const p = d.createElement('p');
      p.textContent = 'token-' + i;
      aiMessages.appendChild(p);
    }
    await settle();
    assert.equal(hideCalls.length, 0, '隐藏态下不应触发 viewHide');

    // 打开浏览器并导航以进入 hasPage = true
    w.BrowserPanel.show();
    w.BrowserPanel.open('https://example.com');
    await settle();
    hideCalls.length = 0;

    // 浏览器可见态下，#ai-messages 内部高频插入普通流式节点不应触发 viewHide
    for (let i = 0; i < 50; i++) {
      const span = d.createElement('span');
      span.textContent = 'chunk-' + i;
      aiMessages.appendChild(span);
    }
    await settle();
    assert.equal(hideCalls.length, 0, '#ai-messages 流式文本节点不应触发 viewHide');

    // 浏览器可见态下弹出 .ai-perm-pop 仍立即触发浮层让位
    const pop = d.createElement('div');
    pop.className = 'ai-perm-pop';
    Object.defineProperty(pop, 'getBoundingClientRect', {
      value: () => rect(500, 100, 260, 220),
      configurable: true,
    });
    aiMessages.appendChild(pop);
    await settle();
    assert.ok(hideCalls.length >= 1, '弹出 .ai-perm-pop 应触发 viewHide 让位');

    w.BrowserPanel.hide();
    w.close();
  });

  console.log(`perf-observers: ${passed} 通过 / 0 失败`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
