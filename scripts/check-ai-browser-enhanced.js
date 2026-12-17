// 真实 Electron 离屏浏览器端到端自检：验证 CDP 共存、操控增强、结构化提取、网络抓包与标注截图
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert/strict');
const { app, BrowserWindow, nativeImage, nativeTheme } = require('electron');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-ai-browser-e2e-'));
app.setPath('userData', path.join(temp, 'profile'));

const Contract = require('../src/main/ai/ai-tool-contract');
const Adapter = require('../src/main/ai/ai-browser-tools');
const Execution = require('../src/main/ai/ai-tool-execution');
const Authority = require('../src/main/ai/ai-tool-authority');
const { createRegistry } = require('../src/main/ai/ai-runs');
const BrowserColorScheme = require('../src/main/browser/browser-color-scheme');
const BrowserInteractions = require('../src/main/browser/browser-interactions');
const BrowserNetwork = require('../src/main/browser/browser-network');

const sleep = ms => new Promise(r => setTimeout(r, ms));
let seq = 0;
const call = (name, args = {}) => Contract.validate({ id: 'e2e-' + (++seq), name, args });

let server = null;
let win = null;
let bgWin = null;
let closing = false;

function cleanup(code) {
  if (closing) return;
  closing = true;
  try { server?.close(); } catch {}
  try { if (win && !win.isDestroyed()) win.destroy(); } catch {}
  try { if (bgWin && !bgWin.isDestroyed()) bgWin.destroy(); } catch {}
  try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
  app.exit(code);
}

const watchdog = setTimeout(() => {
  console.error('check-ai-browser-enhanced 超时');
  cleanup(2);
}, 60000);

(async () => {
  const bigItems = Array.from({ length: 800 }, (_, i) => ({ id: i + 1, name: '指标项_' + (i + 1) + '_数据'.repeat(3) }));
  server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/api/data') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Set-Cookie', 'sid=SECRET_COOKIE_VAL; HttpOnly');
      res.end(JSON.stringify({ ok: true, items: bigItems }));
      return;
    }
    if (pathname === '/bg') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<!doctype html><title>后台标签</title><body><main><h1>后台报表</h1><table><thead><tr><th>列A</th><th>列B</th></tr></thead><tbody><tr><td>行1</td><td>999</td></tr></tbody></table></main></body>');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>真实浏览器增强自检</title>
  <style>
    body { font: 14px sans-serif; margin: 16px; }
    #scroll-box { height: 80px; overflow-y: auto; border: 1px solid #888; }
    #scroll-inner { height: 400px; padding: 8px; }
    #hover-menu { display: inline-block; padding: 6px 10px; border: 1px solid #999; }
  </style>
</head>
<body>
  <nav><a href="https://example.test/nav">顶部导航噪音</a></nav>
  <main>
    <h1>主内容标题</h1>
    <p>包含 <a href="https://example.test/guide">操作指南</a> 的正文段落。</p>
    <table>
      <thead><tr><th>模块</th><th>状态</th></tr></thead>
      <tbody><tr><td>抓包</td><td>正常</td></tr></tbody>
    </table>
    <div role="tab" aria-selected="true">概览页</div>
    <select id="sel" aria-label="视图模式">
      <option value="compact">紧凑</option>
      <option value="detail">详细</option>
    </select>
    <div id="hover-menu" role="menuitem">悬浮菜单</div>
    <span id="hover-state">未悬停</span>
    <div id="rich" contenteditable="true" aria-label="富文本备注">SECRET_INITIAL_RICH</div>
    <input id="search" aria-label="搜索关键词" placeholder="回车提交">
    <div id="submit-state">未提交</div>
    <div id="scroll-box"><div id="scroll-inner"><button id="inner-btn">容器按钮</button></div></div>
    <div id="async-box">等待前</div>
  </main>
  <script>
    document.getElementById('hover-menu').addEventListener('mouseover', () => {
      document.getElementById('hover-state').textContent = '已悬停';
    });
    document.getElementById('search').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        document.getElementById('submit-state').textContent = '回车已提交:' + e.target.value;
      }
    });
    fetch('/api/data?token=SECRET_QS', {
      headers: { Authorization: 'Bearer SECRET_TOKEN_HEADER' },
    }).catch(() => {});
    console.error('CHECK_ERR_MARKER');
    setTimeout(() => {
      document.getElementById('async-box').textContent = '异步内容就绪';
    }, 120);
  </script>
</body>
</html>`);
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = 'http://127.0.0.1:' + server.address().port;

  await app.whenReady();

  win = new BrowserWindow({
    show: false,
    skipTaskbar: true,
    width: 1024,
    height: 768,
    webPreferences: { offscreen: true, contextIsolation: true, sandbox: true },
  });
  bgWin = new BrowserWindow({
    show: false,
    skipTaskbar: true,
    width: 800,
    height: 600,
    webPreferences: { offscreen: true, contextIsolation: true, sandbox: true },
  });

  const colorScheme = BrowserColorScheme.createService({ nativeTheme });
  const interactions = BrowserInteractions.createService({ directory: () => path.join(temp, 'downloads') });
  const network = BrowserNetwork.createService();

  colorScheme.bind(win.webContents, win);
  interactions.bind(win.webContents);
  network.bind(win.webContents);
  network.bind(bgWin.webContents);

  const views = new Map([['main', win], ['bg', bgWin]]);
  const adapter = Adapter.createService({
    getView: () => win,
    ensureView: () => win,
    getTabView: id => views.get(id),
    interactions,
    network,
    artifactDirectory: () => path.join(temp, 'shots'),
    panel: async () => ({ ok: true, changed: true, favorites: [] }),
    timeoutMs: 5000,
  });

  const registry = createRegistry();
  const context = { rootId: '', sessionId: 'e2e', requestId: 'e2e-req', generation: 1, round: 0 };
  registry.begin(1, context);
  const tools = Execution.createService(registry, { application: (c, ctx) => adapter.prepare(c, ctx) });
  tools.bind(1, context);
  const authority = Authority.createAuthority({
    tools,
    readPolicy: () => ({ revision: 0, run: 'auto' }),
    confirm: async () => ({ approved: true, scope: 'once' }),
    remember: () => { throw Error('不允许记忆'); },
  });

  const exec = c => tools.once(1, context, c, 'application', ({ proof, verify }) => adapter.execute(proof, verify, a => authority.assert(1, context, c, a)));
  const perform = async c => { await authority.authorize(1, context, c); return exec(c); };

  await Promise.all([win.loadURL(baseUrl + '/'), bgWin.loadURL(baseUrl + '/bg')]);
  await sleep(300);

  // 1. 等待异步文本与网络空闲
  const waitRes = await exec(call('browser_wait', { text: '异步内容就绪', idle: true, timeout_ms: 4000 }));
  assert(waitRes.ok && waitRes.matched, 'browser_wait 应命中异步文本与网络空闲');
  console.log('PASS 1. 真实 Chromium browser_wait 异步文本与网络空闲通过');

  // 2. 网络抓包与脱敏 + 分页读取 + 控制台日志
  const netList = await exec(call('browser_network', { url_contains: '/api/data' }));
  assert(netList.ok && netList.requests.length >= 1, 'browser_network 应捕获 fetch 请求');
  const netText = JSON.stringify(netList);
  for (const sec of ['SECRET_COOKIE_VAL', 'SECRET_TOKEN_HEADER', 'SECRET_QS']) {
    assert(!netText.includes(sec), '网络列表不得泄露敏感字段: ' + sec);
  }
  let bodyPage = await exec(call('browser_network', { request_id: netList.requests[0].id }));
  assert(bodyPage.ok && bodyPage.formatted === 'json', '应返回格式化 JSON 响应');
  let fullJson = bodyPage.body;
  while (bodyPage.hasMore) {
    bodyPage = await exec(call('browser_network', { snapshot: bodyPage.snapshot, cursor: bodyPage.nextCursor }));
    fullJson += bodyPage.body;
  }
  assert(bodyPage.complete && JSON.parse(fullJson).items.length === 800, '分页续读应拿到完整 800 条 JSON');

  const conRes = await exec(call('browser_console', { level: 'error', query: 'CHECK_ERR_MARKER' }));
  assert(conRes.ok && conRes.logs.length >= 1, 'browser_console 应捕获 console.error');
  console.log('PASS 2. CDP 共存下 browser_network 抓包脱敏续读与 browser_console 通过');

  // 3. 现代交互增强：find / select / hover / fill(contenteditable) / press(Enter) / 局部 scroll
  let found = await exec(call('browser_find', { query: '视图模式', role: 'select' }));
  assert(found.ok && found.elements.length === 1);
  const selRes = await perform(call('browser_select', { snapshot: found.snapshot, element: found.elements[0].id, label: '详细' }));
  assert(selRes.ok && selRes.selected.value === 'detail');
  assert.equal(await win.webContents.executeJavaScript('document.getElementById("sel").value'), 'detail');

  found = await exec(call('browser_find', { query: '悬浮菜单', role: 'menuitem' }));
  const hovRes = await perform(call('browser_hover', { snapshot: found.snapshot, element: found.elements[0].id }));
  assert(hovRes.ok);
  assert.equal(await win.webContents.executeJavaScript('document.getElementById("hover-state").textContent'), '已悬停');

  const readInit = await exec(call('browser_read'));
  assert(!JSON.stringify(readInit).includes('SECRET_INITIAL_RICH'), 'browser_read 不得泄漏 contenteditable 内容');
  const richEl = readInit.elements.find(e => e.label === '富文本备注');
  assert(richEl && richEl.fillable && richEl.editable);
  const fillRich = await perform(call('browser_fill', { snapshot: readInit.snapshot, element: richEl.id, text: 'AI富文本写入' }));
  assert(fillRich.ok);
  assert.equal(await win.webContents.executeJavaScript('document.getElementById("rich").textContent'), 'AI富文本写入');

  found = await exec(call('browser_find', { query: '搜索关键词' }));
  const fillSearch = await perform(call('browser_fill', { snapshot: found.snapshot, element: found.elements[0].id, text: 'KiraKira' }));
  assert(fillSearch.ok);
  found = await exec(call('browser_find', { query: '搜索关键词' }));
  const pressRes = await perform(call('browser_press', { key: 'Enter', snapshot: found.snapshot, element: found.elements[0].id }));
  assert(pressRes.ok);
  await sleep(50);
  assert.equal(await win.webContents.executeJavaScript('document.getElementById("submit-state").textContent'), '回车已提交:KiraKira');

  found = await exec(call('browser_find', { query: '容器按钮' }));
  const scrRes = await perform(call('browser_scroll', { direction: 'down', snapshot: found.snapshot, element: found.elements[0].id }));
  assert(scrRes.ok);
  assert((await win.webContents.executeJavaScript('document.getElementById("scroll-box").scrollTop')) > 0);
  console.log('PASS 3. browser_find/select/hover/fill/press/局部scroll 在真实 Chromium 中全部生效');

  // 4. 结构化提取与跨标签提取
  const md = await exec(call('browser_extract', { mode: 'markdown', main_only: true }));
  assert(md.ok && md.text.includes('# 主内容标题') && md.text.includes('[操作指南](https://example.test/guide)') && !md.text.includes('顶部导航噪音'));
  const tbl = await exec(call('browser_extract', { mode: 'tables' }));
  assert.equal(JSON.parse(tbl.text).tables[0].rows[0][1], '正常');
  const lnk = await exec(call('browser_extract', { mode: 'links' }));
  assert(JSON.parse(lnk.text).links.some(l => l.href === 'https://example.test/guide'));
  const vp = await exec(call('browser_extract', { mode: 'viewport' }));
  assert(vp.ok && vp.elements.length > 0);
  const bgTbl = await exec(call('browser_extract', { mode: 'tables', tab_id: 'bg' }));
  assert.equal(JSON.parse(bgTbl.text).tables[0].rows[0][1], '999');
  console.log('PASS 4. browser_extract 五种模式与跨标签后台提取通过');

  // 5. Set-of-Mark 标注截图 + 零 DOM 残留 + 可用 snapshot 点击
  const shotRes = await perform(call('browser_capture', { annotate: true }));
  assert(shotRes.ok && shotRes.annotated && shotRes.snapshot && shotRes.annotations.length > 0);
  const img = nativeImage.createFromPath(shotRes.path);
  assert(!img.isEmpty() && shotRes.width > 0 && shotRes.height > 0);
  assert.equal(await win.webContents.executeJavaScript('document.getElementById("__kk_ai_som_overlay__")'), null);
  const tabEl = shotRes.annotations.find(a => a.label === '概览页');
  assert(tabEl, '标注结果应包含概览页元素');
  const clickAnnotated = await perform(call('browser_click', { snapshot: shotRes.snapshot, element: tabEl.id }));
  assert(clickAnnotated.ok);
  console.log('PASS 5. browser_capture annotate=true 标注截图、零残留清理与后续点击通过');

  clearTimeout(watchdog);
  console.log('AI浏览器增强真实Chromium自检：5 通过 / 0 失败');
  cleanup(0);
})().catch(err => {
  clearTimeout(watchdog);
  console.error(err.stack || err);
  cleanup(1);
});
