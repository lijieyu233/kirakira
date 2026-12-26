'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const aiSrc = fs.readFileSync(path.join(root, 'renderer/ai-panel.js'), 'utf8');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  await test('ai-panel.js 流式节流、thinking slice 与 historyUnchanged 跳过历史重刷源码契约', () => {
    assert.match(aiSrc, /LIVE_PAINT_INTERVAL_MS=32/);
    assert.match(aiSrc, /!state\.paintedOnce\|\|\(text\.length<=LIVE_TEXT_LIMIT&&!state\.timer&&\(plain\|\|\(liveNow\(\)-state\.lastPaintAt\)>=LIVE_PAINT_INTERVAL_MS\)\)/);
    assert.match(aiSrc, /firstActivityLine\(state\.preview\.thinking\.slice\(0,512\)\)/);
    assert.match(aiSrc, /if \(histChanged\) refreshHistInPlace\(\);/);
  });

  await test('paintLiveText 突发 60 个首 8KB chunk 首字 0ms 渲染且合并为 ≤2 次 marked.parse，final 100% 刷齐', async () => {
    const html = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8');
    const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost' });
    const w = dom.window;
    let parseCalls = 0;
    w.marked = {
      parse: (s) => { parseCalls++; return '<p>' + String(s).replace(/</g, '&lt;') + '</p>'; },
      use() {},
    };
    w.MI = { toast() {}, log() {}, copyText() {}, esc: (s) => String(s ?? '') };
    w.Modal = { confirm: async () => true, show() {}, hide() {} };
    w.App = { root: null, getSpaceMode: () => 'dev', getPageContext: () => ({ id: 'project', spaceMode: 'dev', projectContext: true }), showAi() {}, showTool() {} };
    w.Viewer = { activeTab: null, cm: null };
    w.myIDE = {
      fs: { readDir: async () => [], readText: async () => '' },
      shell: { showInFolder() {} },
      ai: {
        chat: async () => ({ ok: true, status: 'completed', complete: true, text: 'ok' }),
        abort: () => ({ ok: true }),
        clearSession() {},
        onChunk() { return () => {}; },
        onDone() { return () => {}; },
        onStopped() { return () => {}; },
        onDshEvent() { return () => {}; },
        onDshWatch() { return () => {}; },
        onCodexEvent() { return () => {}; },
        onAntigravityEvent() { return () => {}; },
        onAntigravityDesktopEvent() { return () => {}; },
        onPermissionsChanged() { return () => {}; },
      },
    };
    w.HTMLElement.prototype.scrollIntoView = () => {};

    // 直接抽取并验证 paintLiveText 核心节流逻辑
    const startIdx = aiSrc.indexOf('const livePaints=new WeakMap()');
    const endIdx = aiSrc.indexOf('function finishLiveText(row)');
    assert.ok(startIdx > 0 && endIdx > startIdx);
    const snippet = aiSrc.slice(startIdx, endIdx);
    const paintLiveText = w.eval(`(() => {
      const msgsEl = document.getElementById('ai-msgs') || document.body;
      const renderMd = (t) => window.marked.parse(t);
      const renderMarkdownImages = () => {};
      const decorateCodeBlocks = () => {};
      const renderVisualizations = () => {};
      const scrollBottom = () => {};
      ${snippet}
      return paintLiveText;
    })()`);

    const row = w.document.createElement('div');
    const md = w.document.createElement('div');
    md.className = 'ai-md';
    row.appendChild(md);
    w.document.body.appendChild(row);

    let acc = '';
    for (let i = 0; i < 60; i++) {
      acc += 'token' + i + ' ';
      paintLiveText(row, acc, { cursor: true });
    }
    assert.equal(parseCalls, 1, '首字 0ms 即时渲染，其余 59 个同步突发 chunk 应被合并进定时器');
    await new Promise((r) => setTimeout(r, 55));
    assert.equal(parseCalls, 2, '定时器触发后应只再解析 1 次最新全文');
    assert.ok(md.textContent.includes('token59'), '合并后应包含最新 token59');

    paintLiveText(row, acc + 'END_SENTINEL', { final: true });
    assert.equal(parseCalls, 3, 'final 应立即刷齐');
    assert.ok(md.textContent.includes('END_SENTINEL'));
    w.close();
  });

  console.log(`perf-ai-stream-throttle: ${passed} 通过 / 0 失败`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
