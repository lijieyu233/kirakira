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
  await test('index.html 移除首屏 highlight.min.js 与全部 5 个 family-*.css', () => {
    const html = read('renderer/index.html');
    assert.equal(/src=["']vendor\/highlight\.min\.js["']/.test(html), false, '不应急切加载 highlight.min.js');
    for (const fam of ['family-geometric.css', 'family-artistic.css', 'family-scifi.css', 'family-anime-bright.css', 'family-anime-edge.css']) {
      assert.equal(html.includes(`themes/${fam}`), false, `不应急切加载 themes/${fam}`);
    }
    assert.equal(html.includes('themes/base-controls.css'), true, '应保留 base-controls.css 锚点');
    assert.equal(html.includes('pet.css'), true, '应保留 pet.css 锚点');
  });

  await test('Theme.set 默认挂载 0 个 family CSS，切换主题族按需挂载并禁用失活族', () => {
    const dom = new JSDOM(read('renderer/index.html'), {
      url: 'https://wave2.test',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    w.eval(read('renderer/theme.js'));
    w.Theme.init();

    const famLinks = () => [...d.head.querySelectorAll('link[data-theme-family]')];
    w.Theme.set('codex');
    assert.equal(famLinks().length, 0, '默认 codex 主题不应挂载任何 family CSS');

    w.Theme.set('cyber-nightcity');
    let links = famLinks();
    assert.equal(links.length, 1);
    assert.equal(links[0].dataset.themeFamily, 'themes/family-scifi.css');
    assert.equal(Boolean(links[0].disabled), false);

    // 验证插入位置位于 base-controls.css 与 pet.css 之间
    const allCss = [...d.head.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute('href'));
    const baseIdx = allCss.indexOf('themes/base-controls.css');
    const famIdx = allCss.indexOf('themes/family-scifi.css');
    const petIdx = allCss.indexOf('pet.css');
    assert.ok(baseIdx >= 0 && famIdx > baseIdx && famIdx < petIdx, 'family CSS 层叠顺序必须位于 base-controls.css 与 pet.css 之间');

    w.Theme.set('sora-day');
    links = famLinks();
    assert.equal(links.length, 2);
    const scifi = links.find((l) => l.dataset.themeFamily === 'themes/family-scifi.css');
    const bright = links.find((l) => l.dataset.themeFamily === 'themes/family-anime-bright.css');
    assert.equal(scifi.disabled, true, '离开 scifi 族后应禁用其样式表');
    assert.equal(bright.disabled, false, '进入 anime-bright 族后应启用其样式表');

    w.Theme.set('codex');
    for (const l of famLinks()) assert.equal(l.disabled, true, '切回内置 codex 后所有 family 样式表应全部禁用');
    w.close();
  });

  await test('VendorLoader 支持按需加载 hljs 并复用已有全局对象', async () => {
    const dom = new JSDOM('<!doctype html><head></head><body></body>', {
      url: 'https://vendor.test',
      runScripts: 'outside-only',
    });
    const w = dom.window;
    w.eval(read('renderer/vendor-loader.js'));
    w.hljs = { highlightElement() {}, getLanguage: () => true };
    const loaded = await w.VendorLoader.load('hljs');
    assert.strictEqual(loaded, w.hljs);
    assert.equal(w.document.querySelectorAll('script[src*="highlight"]').length, 0);
    w.close();
  });

  await test('probeCbrExtractor 在 Windows 无注入下走纯 JS 路径且缓存极速返回，注入参数保持原行为', () => {
    const { probeCbrExtractor } = require('../src/main/reader/reader-extra-formats');
    const injected = probeCbrExtractor({
      platform: 'win32',
      whichFn: (cmd) => (cmd === '7z.exe' ? 'C:\\fake\\7z.exe' : null),
      existsSync: () => false,
    });
    assert.equal(injected.available, true);
    assert.equal(injected.executablePath, 'C:\\fake\\7z.exe');

    const first = probeCbrExtractor();
    const t0 = performance.now();
    const second = probeCbrExtractor();
    const elapsed = performance.now() - t0;
    assert.deepEqual(second, first);
    assert.ok(elapsed < 20, `缓存命中耗时应 < 20ms，实际 ${elapsed.toFixed(2)}ms`);
  });

  await test('launch-service 源码包含 stopOwnedTrees 空闲停表与 O(P) childrenByParent 索引', () => {
    const src = read('src/main/launch/launch-service.js');
    assert.match(src, /function stopOwnedTrees\(\)/);
    assert.match(src, /if \(procs\.size === 0\) stopOwnedTrees\(\);/);
    assert.match(src, /const childrenByParent = new Map\(\);/);
    assert.match(src, /if \(sameDescendants\(descendants, saved\)\) continue;/);
    assert.match(src, /closing = true;\s*stopOwnedTrees\(\);/);
  });

  console.log(`perf-wave2-assets-bg: ${passed} 通过 / 0 失败`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
