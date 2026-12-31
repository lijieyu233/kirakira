'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');

test('index.html 与 styles.css 包含会话切换加载遮罩及动效降级契约', () => {
  const html = fs.readFileSync(path.join(ROOT, 'renderer', 'index.html'), 'utf8');
  const dom = new JSDOM(html);
  const el = dom.window.document.getElementById('ai-session-loading');
  assert.ok(el, 'index.html 应包含 #ai-session-loading');
  assert.equal(el.getAttribute('role'), 'status');
  assert.equal(el.hidden, true);
  assert.ok(el.closest('.ai-transcript'), '#ai-session-loading 应挂载在 .ai-transcript 内');
  assert.ok(el.querySelector('.ai-session-loading-bar'), '应包含顶部进度条');
  assert.ok(el.querySelector('.ai-session-loading-spin'), '应包含旋转指示器');
  assert.ok(el.querySelector('.ai-session-loading-text'), '应包含主提示文案');
  assert.ok(el.querySelector('.ai-session-loading-sub'), '应包含副标题节点');
  dom.window.close();

  const css = fs.readFileSync(path.join(ROOT, 'renderer', 'styles.css'), 'utf8');
  assert.match(css, /\.ai-session-loading\s*\{/);
  assert.match(css, /\.ai-session-loading\[hidden\]\s*\{\s*display:\s*none;/);
  assert.match(css, /body\.motion-off\s+\.ai-session-loading-spin/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.ai-session-loading-spin/);
  assert.match(css, /#ai-history\.is-loading/);
});

test('ai-panel.js 全异步引擎切换路径接入 beginSessionSwitchUI / endSessionSwitchUI 且含竞态保护', () => {
  const src = fs.readFileSync(path.join(ROOT, 'renderer', 'ai-panel.js'), 'utf8');
  assert.match(src, /function beginSessionSwitchUI\(/);
  assert.match(src, /function endSessionSwitchUI\(/);
  // ACP CLI 路径具备 sessionLoadTicket 竞态守卫、非阻塞 refreshAcpOptions 与 finally 释放
  const acpBlockIdx = src.indexOf('else if(isAcpCli()){');
  assert.ok(acpBlockIdx > 0);
  const acpBlock = src.slice(acpBlockIdx, acpBlockIdx + 1600);
  assert.ok(acpBlock.includes('const ticket=++sessionLoadTicket;'), 'ACP 分支应递增 sessionLoadTicket');
  assert.ok(acpBlock.includes('const switchToken=beginSessionSwitchUI('), 'ACP 分支应立即开启加载遮罩');
  assert.ok(acpBlock.includes('if(ticket!==sessionLoadTicket||getConfig().engine!==eng)return;'), 'ACP 分支应拦截过期响应');
  assert.ok(acpBlock.includes('endSessionSwitchUI(switchToken);'), 'ACP 分支应在 finally 关闭加载遮罩');
  assert.ok(acpBlock.includes('void refreshAcpOptions(false);'), 'ACP 分支应将选项刷新后置非阻塞执行');
  // 其余异步引擎切换函数均接入 beginSessionSwitchUI / endSessionSwitchUI
  for (const fnStart of [
    'async function openAntigravitySession(',
    'async function openAntigravityDesktopSession(',
    'async function openStandardSession(',
    'async function openCodexHistory(',
    'async function loadHostSession(',
    'async function openForeignSession(',
  ]) {
    const idx = src.indexOf(fnStart);
    assert.ok(idx > 0, `未找到 ${fnStart}`);
    const body = src.slice(idx, idx + 5000);
    assert.ok(body.includes('beginSessionSwitchUI('), `${fnStart} 应开启 beginSessionSwitchUI`);
    assert.ok(body.includes('endSessionSwitchUI(switchToken)'), `${fnStart} 应在 finally 调用 endSessionSwitchUI`);
  }
});

test('会话切换加载控制行为：立即展示、快速连点 A→B 防错消、失败保留原消息', async () => {
  const dom = new JSDOM(`
    <div id="ai-panel">
      <button id="ai-history"></button>
      <div class="ai-transcript">
        <div id="ai-msgs"><div class="ai-msg">原始消息</div></div>
        <div id="ai-session-loading" class="ai-session-loading" role="status" aria-live="polite" hidden>
          <div class="ai-session-loading-bar"></div>
          <div class="ai-session-loading-card">
            <span class="ai-session-loading-spin"></span>
            <span class="ai-session-loading-text">正在加载会话…</span>
            <span class="ai-session-loading-sub" hidden></span>
          </div>
        </div>
      </div>
    </div>
  `);
  const document = dom.window.document;
  const src = fs.readFileSync(path.join(ROOT, 'renderer', 'ai-panel.js'), 'utf8');
  const start = src.indexOf('let activeSessionSwitchToken = 0;');
  const end = src.indexOf('function observeActivityGroup(', start);
  assert.ok(start > 0 && end > start);
  const snippet = src.slice(start, end);
  const msgsEl = document.getElementById('ai-msgs');
  const api = new Function('document', 'msgsEl', `${snippet}\nreturn { beginSessionSwitchUI, endSessionSwitchUI };`)(document, msgsEl);

  const loadingEl = document.getElementById('ai-session-loading');
  const histBtn = document.getElementById('ai-history');
  const subEl = loadingEl.querySelector('.ai-session-loading-sub');
  const toasts = [];
  let sessionLoadTicket = 0;
  let currentEngine = 'trae-cli';
  const acpResolvers = new Map();
  const acpCall = (id) => new Promise((resolve) => acpResolvers.set(id, resolve));

  async function switchAcp(target) {
    const eng = currentEngine;
    const ticket = ++sessionLoadTicket;
    const switchToken = api.beginSessionSwitchUI(target.title, '正在加载会话…');
    try {
      const res = await acpCall(target.id);
      if (ticket !== sessionLoadTicket || currentEngine !== eng) return 'stale';
      if (!res?.ok) { toasts.push(res?.error || 'err'); return 'failed'; }
      msgsEl.innerHTML = `<div class="ai-msg">${res.text}</div>`;
      return 'ok';
    } finally {
      api.endSessionSwitchUI(switchToken);
    }
  }

  // 1. 连点 A（慢）→ B（快）：B 立即更新副标题，B 完成后遮罩关闭；A 晚到被丢弃且不覆盖 B
  const pA = switchAcp({ id: 'A', title: '会话A' });
  assert.equal(loadingEl.hidden, false);
  assert.equal(subEl.hidden, false);
  assert.equal(subEl.textContent, '会话A');
  assert.equal(histBtn.getAttribute('aria-busy'), 'true');
  assert.equal(histBtn.classList.contains('is-loading'), true);

  const pB = switchAcp({ id: 'B', title: '会话B' });
  assert.equal(subEl.textContent, '会话B');
  acpResolvers.get('B')({ ok: true, text: '内容B' });
  assert.equal(await pB, 'ok');
  assert.equal(loadingEl.hidden, true);
  assert.equal(histBtn.getAttribute('aria-busy'), null);
  assert.equal(msgsEl.textContent, '内容B');

  acpResolvers.get('A')({ ok: true, text: '内容A' });
  assert.equal(await pA, 'stale');
  assert.equal(msgsEl.textContent, '内容B');

  // 2. 加载失败：关闭加载态、报错、保留原会话内容
  const pFail = switchAcp({ id: 'C', title: '新会话' });
  assert.equal(loadingEl.hidden, false);
  assert.equal(subEl.hidden, true, '默认占位标题「新会话」不重复展示在副标题');
  acpResolvers.get('C')({ ok: false, error: '连接超时' });
  assert.equal(await pFail, 'failed');
  assert.equal(loadingEl.hidden, true);
  assert.deepEqual(toasts, ['连接超时']);
  assert.equal(msgsEl.textContent, '内容B', '失败后原消息应完整保留');

  dom.window.close();
});

test('G1-M06/M07、后台隐藏面板静默恢复与浏览器底部提示带契约', () => {
  const aiSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'ai-panel.js'), 'utf8');
  assert.match(aiSrc, /const isAiPanelVisible = \(\) => !document\.getElementById\('ai-panel'\)\?\.classList\.contains\('hidden'\);/);
  assert.ok(aiSrc.includes('restoreDshSession(curSessionId,sessionLoadTicket,false,isAiPanelVisible());'), '切项目自动恢复 DSH 应按面板显隐控制 toast');
  assert.ok(aiSrc.includes('if (showNotice && isAiPanelVisible()) MI.toast(error,\'err\')'), 'loadHostSession 隐藏时不应误弹全局 toast');

  // G1-M06：openForeignSession 与 loadHostSession 中 refreshDshOptions 均在 finally 关闭遮罩之后调用
  for (const fnName of ['async function openForeignSession(', 'async function loadHostSession(']) {
    const start = aiSrc.indexOf(fnName);
    const chunk = aiSrc.slice(start, start + 3800);
    const beginIdx = chunk.indexOf('beginSessionSwitchUI(');
    const finEnd = chunk.indexOf('endSessionSwitchUI(switchToken);');
    assert.ok(beginIdx > 0 && finEnd > beginIdx, `${fnName} 应包含 begin/endSessionSwitchUI`);
    assert.ok(!chunk.slice(beginIdx, finEnd).includes('refreshDshOptions('), `${fnName} 的 try/finally 内不应阻塞等待 refreshDshOptions`);
    assert.ok(chunk.indexOf('refreshDshOptions()', finEnd) > finEnd, `${fnName} 应在 endSessionSwitchUI 之后后台刷新选项`);
  }

  // G1-M07：切换引擎清理 loading 遮罩
  const engIdx = aiSrc.indexOf('if (engine) engine.onchange = async () => {');
  assert.ok(engIdx > 0 && aiSrc.slice(engIdx, engIdx + 220).includes('endSessionSwitchUI()'));

  // G1-M03：共享 #ctx-submenu 清理 ctx-submenu-grouped
  const browserSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'browser.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'app.js'), 'utf8');
  assert.ok(browserSrc.includes("sub.classList.remove('ctx-submenu-grouped');"));
  assert.ok(browserSrc.includes("viewEl.classList.toggle('has-bottom-notice', Boolean(overlaps));"));
  assert.ok(appSrc.includes("sub.classList.remove('ctx-submenu-grouped');"));
  assert.ok(appSrc.includes('if(menu&&!menu.classList.contains(\'hidden\')){resetCtxMenu();return;}'));

  const css = fs.readFileSync(path.join(ROOT, 'renderer', 'styles.css'), 'utf8');
  assert.ok(css.includes('#browser-view.has-bottom-notice { background: var(--bg-panel); }'));
  assert.ok(css.includes('body:has(#browser-panel:not(.hidden)) #message-overlay { bottom: 28px; }'));
});
