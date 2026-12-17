const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert/strict');
const { EventEmitter } = require('events'), { JSDOM } = require('jsdom');
const Contract = require('../src/main/ai/ai-tool-contract');
const Names = require('../renderer/ai-browser-tools');
const Adapter = require('../src/main/ai/ai-browser-tools');
const Execution = require('../src/main/ai/ai-tool-execution');
const Authority = require('../src/main/ai/ai-tool-authority');
const { createRegistry } = require('../src/main/ai/ai-runs');
const NetworkService = require('../src/main/browser/browser-network');
const Router = require('../src/main/ai/ai-tool-router');

let sequence = 0, passed = 0;
const fixtures = [];
const call = (name, args = {}) => ({ id: 'enhanced-' + (++sequence), name, args });

function makeWc(html, url = 'https://example.test/') {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
  const w = dom.window;
  w.HTMLElement.prototype.getClientRects = function () {
    return this.hidden || this.style?.visibility === 'hidden' || this.style?.display === 'none'
      ? []
      : [{ left: 10, top: 10, width: 120, height: 24 }];
  };
  w.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.hidden || this.style?.visibility === 'hidden' || this.style?.display === 'none') {
      return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    }
    const top = Number.isFinite(this.__mockTop) ? this.__mockTop : 20;
    return { left: 10, top, right: 130, bottom: top + 24, width: 120, height: 24 };
  };
  w.scrollTo = ({ top } = {}) => { if (Number.isFinite(top)) w.scrollY = top; };
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', {
    configurable: true,
    get() { return this.textContent; },
  });

  const dbg = new EventEmitter();
  dbg.attached = false;
  dbg.isAttached = () => dbg.attached;
  dbg.attach = () => { dbg.attached = true; };
  dbg.sendCommand = async (method, params) => {
    if (method === 'Network.getResponseBody') {
      return dbg.__bodies?.get(params.requestId) || { body: '', base64Encoded: false };
    }
    return {};
  };

  const wc = new EventEmitter();
  Object.assign(wc, {
    id: Math.floor(Math.random() * 10000),
    destroyed: false,
    url,
    loading: false,
    debugger: dbg,
    inputEvents: [],
    getURL() { return this.url; },
    getTitle() { return w.document.title; },
    isLoading() { return this.loading; },
    isDestroyed() { return this.destroyed; },
    focus() {},
    sendInputEvent(ev) { this.inputEvents.push(ev); },
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
    executeJavaScriptInIsolatedWorld: async (_id, scripts) => JSON.parse(JSON.stringify(w.eval(scripts[0].code))),
  });
  fixtures.push(dom);
  return { dom, w, wc, dbg };
}

function createHarness(html, url = 'https://example.test/') {
  const main = makeWc(html, url);
  const bg = makeWc('<title>后台标签</title><body><main><h1>后台报告</h1><table><tr><th>指标</th><th>数值</th></tr><tr><td>活跃</td><td>42</td></tr></table></main></body>', 'https://bg.example.test/');
  const views = new Map([['tab-main', { webContents: main.wc }], ['tab-bg', { webContents: bg.wc }]]);
  const network = NetworkService.createService({ timeoutMs: 200 });
  network.bind(main.wc);
  network.bind(bg.wc);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kk-browser-enhanced-'));
  const prompts = [];
  const state = { policy: { revision: 0, run: 'auto' }, answer: { approved: true, scope: 'once' } };

  const adapter = Adapter.createService({
    timeoutMs: 2000,
    getView: () => views.get('tab-main'),
    ensureView: () => views.get('tab-main'),
    getTabView: id => views.get(id),
    network,
    artifactDirectory: () => tempDir,
    panel: async () => ({ ok: true, changed: true, favorites: [] }),
  });

  const registry = createRegistry();
  const context = { rootId: '', sessionId: 's', requestId: 'r', generation: 1, round: 0 };
  registry.begin(1, context);
  const tools = Execution.createService(registry, { application: (c, ctx) => adapter.prepare(c, ctx) });
  tools.bind(1, context);
  const authority = Authority.createAuthority({
    tools,
    readPolicy: () => state.policy,
    confirm: async data => { prompts.push(data); return state.answer; },
    remember: () => { throw Error('不可记忆浏览器权限'); },
  });

  return {
    main, bg, network, tempDir, prompts, registry, context, tools,
    approve: c => authority.authorize(1, context, c),
    execute: c => tools.once(1, context, c, 'application', ({ proof, verify }) => adapter.execute(proof, verify, a => authority.assert(1, context, c, a))),
    async perform(c) { await this.approve(c); return this.execute(c); },
    cleanup() { fs.rmSync(tempDir, { recursive: true, force: true }); },
  };
}

const test = async (name, fn) => { await fn(); passed++; console.log('ok ' + name); };

(async () => {
  await test('参数契约严密校验新增工具、枚举与跨字段约束', () => {
    assert.throws(() => Contract.validate(call('browser_select', { snapshot: 's', element: 'e1' })));
    assert.throws(() => Contract.validate(call('browser_press', { key: 'F12' })));
    assert.throws(() => Contract.validate(call('browser_press', { key: 'Enter', snapshot: 's' })));
    assert.throws(() => Contract.validate(call('browser_scroll', { direction: 'into_view' })));
    assert.throws(() => Contract.validate(call('browser_wait', { timeout_ms: 500 })));
    assert.throws(() => Contract.validate(call('browser_wait', { idle: false })));
    assert.throws(() => Contract.validate(call('browser_extract', { mode: 'invalid' })));
    assert.throws(() => Contract.validate(call('browser_network', { status_min: 500, status_max: 200 })));
    assert.doesNotThrow(() => Contract.validate(call('browser_capture', { annotate: true })));
    assert.doesNotThrow(() => Contract.validate(call('browser_extract', { mode: 'markdown', main_only: true })));
  });

  await test('现代 ARIA 控件识别、视口优先排序，且 contenteditable 绝不泄漏编辑内容', async () => {
    const h = createHarness(`
      <title>现代组件</title>
      <body>
        <button id="offscreen">底部导航</button>
        <div role="tab" aria-selected="false">分析面板</div>
        <div role="switch" aria-checked="true" aria-label="自动净化"></div>
        <div id="rich" contenteditable="true" aria-label="评论草稿">SECRET_RICH_DRAFT</div>
        <button id="inview">立即保存</button>
      </body>
    `);
    try {
      h.main.w.document.getElementById('offscreen').__mockTop = 2500;
      const r = await h.execute(call('browser_read'));
      assert(r.ok);
      assert(!JSON.stringify(r).includes('SECRET_RICH_DRAFT'));
      assert.equal(r.elements[0].label, '分析面板');
      assert(r.elements.some(e => e.role === 'switch' && e.checked === true));
      const rich = r.elements.find(e => e.label === '评论草稿');
      assert(rich && rich.fillable && rich.editable);
      assert.equal(r.elements.at(-1).label, '底部导航');

      const fillRes = await h.perform(call('browser_fill', { snapshot: r.snapshot, element: rich.id, text: '新评论正文' }));
      assert(fillRes.ok && fillRes.committed);
      assert.equal(h.main.w.document.getElementById('rich').textContent, '新评论正文');

      const found = await h.execute(call('browser_find', { query: '保存', viewport_only: true }));
      assert(found.ok && found.elements.length === 1 && found.elements[0].label === '立即保存');
    } finally {
      h.cleanup();
    }
  });

  await test('browser_select / browser_hover / browser_press / 局部 browser_scroll 均按快照与状态校验生效', async () => {
    const h = createHarness(`
      <title>交互增强</title>
      <body>
        <select id="sort" aria-label="排序方式">
          <option value="hot">按热度</option>
          <option value="time">最新发布</option>
        </select>
        <div id="menu" role="menuitem">更多选项</div>
        <input id="q" aria-label="检索框">
        <div id="box" style="overflow-y:auto;height:100px">
          <button id="inner">内部按钮</button>
        </div>
      </body>
    `);
    try {
      h.main.w.document.getElementById('sort').addEventListener('change', e => { h.main.w.lastSort = e.target.value; });
      h.main.w.document.getElementById('menu').addEventListener('mouseover', () => { h.main.w.hovered = true; });
      const box = h.main.w.document.getElementById('box');
      Object.defineProperty(box, 'scrollHeight', { value: 600 });
      Object.defineProperty(box, 'clientHeight', { value: 100 });
      box.scrollTop = 0;

      let r = await h.execute(call('browser_read'));
      const sel = r.elements.find(e => e.tag === 'select');
      assert(sel && sel.selectable && sel.options.length === 2);
      const selRes = await h.perform(call('browser_select', { snapshot: r.snapshot, element: sel.id, label: '最新发布' }));
      assert(selRes.ok && selRes.selected.value === 'time');
      assert.equal(h.main.w.lastSort, 'time');

      r = await h.execute(call('browser_read'));
      const menu = r.elements.find(e => e.label === '更多选项');
      const hovRes = await h.perform(call('browser_hover', { snapshot: r.snapshot, element: menu.id }));
      assert(hovRes.ok && h.main.w.hovered === true);

      r = await h.execute(call('browser_read'));
      const inp = r.elements.find(e => e.label === '检索框');
      const pressRes = await h.perform(call('browser_press', { key: 'Enter', snapshot: r.snapshot, element: inp.id }));
      assert(pressRes.ok);
      assert(h.main.wc.inputEvents.some(ev => ev.type === 'keyDown' && ev.keyCode === 'Return'));

      r = await h.execute(call('browser_read'));
      const inner = r.elements.find(e => e.label === '内部按钮');
      const scrRes = await h.perform(call('browser_scroll', { direction: 'down', snapshot: r.snapshot, element: inner.id }));
      assert(scrRes.ok && box.scrollTop > 0);
    } finally {
      h.cleanup();
    }
  });

  await test('browser_wait 支持文本出现、空闲等待与超时/运行取消打断', async () => {
    const h = createHarness('<title>等待</title><body><p id="status">加载中...</p></body>');
    try {
      setTimeout(() => { h.main.w.document.getElementById('status').textContent = '数据已就绪'; }, 60);
      const okRes = await h.execute(call('browser_wait', { text: '数据已就绪', gone: '加载中...', timeout_ms: 1000 }));
      assert(okRes.ok && okRes.matched);

      const toRes = await h.execute(call('browser_wait', { text: '永不出现的内容', timeout_ms: 150 }));
      assert(!toRes.ok && toRes.errorCode === 'BROWSER_WAIT_TIMEOUT');

      const pending = h.execute(call('browser_wait', { text: '取消中断测试', timeout_ms: 3000 }));
      setTimeout(() => h.registry.finish(1, h.context, 'cancelled'), 40);
      const cancelled = await pending;
      assert(['STALE_AI_REQUEST', 'CANCELLED_AI_REQUEST'].includes(cancelled.errorCode));
    } finally {
      h.cleanup();
    }
  });

  await test('browser_extract 支持 5 种模式、主内容降噪、跨标签后台提取且不破坏交互快照', async () => {
    const h = createHarness(`
      <title>结构化提取</title>
      <body>
        <nav><a href="https://example.test/nav">顶部菜单</a></nav>
        <main>
          <h1>主文章标题</h1>
          <p>第一段含<a href="https://example.test/doc">文档链接</a>和<code>npm test</code>。</p>
          <ul><li>条目一</li><li>条目二</li></ul>
          <table><thead><tr><th>名称</th><th>状态</th></tr></thead><tbody><tr><td>任务A</td><td>完成</td></tr></tbody></table>
          <img src="https://example.test/cover.png" alt="封面图" width="320" height="180">
        </main>
        <button id="act">提交操作</button>
      </body>
    `);
    try {
      const obs = await h.execute(call('browser_read'));
      const md = await h.execute(call('browser_extract', { mode: 'markdown', main_only: true }));
      assert(md.ok && md.text.includes('# 主文章标题') && md.text.includes('[文档链接](https://example.test/doc)') && !md.text.includes('顶部菜单'));

      const tbl = await h.execute(call('browser_extract', { mode: 'tables' }));
      const parsedTbl = JSON.parse(tbl.text);
      assert.equal(parsedTbl.tableCount, 1);
      assert.deepEqual(parsedTbl.tables[0].headers, ['名称', '状态']);
      assert.deepEqual(parsedTbl.tables[0].rows, [['任务A', '完成']]);

      const lnk = await h.execute(call('browser_extract', { mode: 'links' }));
      assert(JSON.parse(lnk.text).links.some(l => l.href === 'https://example.test/doc'));

      const imgs = await h.execute(call('browser_extract', { mode: 'images' }));
      assert(JSON.parse(imgs.text).images.some(i => i.alt === '封面图'));

      // 非 viewport 模式不能覆盖 browser_read 的交互快照
      const clickAfterExtract = await h.perform(call('browser_click', { snapshot: obs.snapshot, element: obs.elements.find(e => e.label === '提交操作').id }));
      assert(clickAfterExtract.ok);

      // 后台跨标签提取
      const bgTbl = await h.execute(call('browser_extract', { mode: 'tables', tab_id: 'tab-bg' }));
      assert(bgTbl.ok && JSON.parse(bgTbl.text).tables[0].rows[0][1] === '42');
      assert.throws(() => h.tools.prepare(1, h.context, call('browser_extract', { mode: 'markdown', tab_id: 'tab-missing' })), e => e.code === 'BROWSER_TAB_NOT_FOUND');
    } finally {
      h.cleanup();
    }
  });

  await test('browser_capture annotate=true 叠加编号标注并在 finally 清理零残留', async () => {
    const h = createHarness('<title>标注截图</title><body><button>确定</button><a href="https://example.test/a">跳转</a></body>');
    try {
      h.main.wc.capturePage = async rect => ({
        isEmpty: () => false,
        toPNG: () => Buffer.from('ANNOTATED_PNG'),
        getSize: () => ({ width: rect.width || 1280, height: rect.height || 720 }),
      });
      const res = await h.perform(call('browser_capture', { annotate: true }));
      assert(res.ok && res.annotated && res.snapshot);
      assert(res.annotations.length >= 2);
      assert.equal(h.main.w.document.getElementById('__kk_ai_som_overlay__'), null);

      const clickAnnotated = await h.perform(call('browser_click', { snapshot: res.snapshot, element: res.annotations[0].id }));
      assert(clickAnnotated.ok);
    } finally {
      h.cleanup();
    }
  });

  await test('browser_network 与 browser_console 捕获脱敏、JSON 续读、拒绝二进制及安全销毁', async () => {
    const h = createHarness('<title>网络抓包</title><body><p>SPA</p></body>');
    try {
      h.main.dbg.__bodies = new Map([
        ['req-1', { body: JSON.stringify({ items: Array.from({ length: 1200 }, (_, i) => ({ id: i, title: '记录' + i + '长文本'.repeat(4) })) }), base64Encoded: false }],
        ['req-bin', { body: 'AAAA', base64Encoded: true }],
      ]);
      h.main.dbg.emit('message', {}, 'Network.requestWillBeSent', {
        requestId: 'req-1',
        type: 'XHR',
        request: {
          url: 'https://api.example.test/v1/list?token=SECRET_Q&page=1',
          method: 'POST',
          headers: { Authorization: 'Bearer SECRET_AUTH', Cookie: 'sid=SECRET_COOKIE', 'Content-Type': 'application/json' },
        },
      });
      h.main.dbg.emit('message', {}, 'Network.responseReceived', {
        requestId: 'req-1',
        type: 'XHR',
        response: {
          url: 'https://api.example.test/v1/list?token=SECRET_Q&page=1',
          status: 200,
          statusText: 'OK',
          mimeType: 'application/json',
          headers: { 'Set-Cookie': 'a=SECRET_SET', 'Content-Type': 'application/json' },
        },
      });
      h.main.dbg.emit('message', {}, 'Network.loadingFinished', { requestId: 'req-1', encodedDataLength: 1024 });

      h.main.dbg.emit('message', {}, 'Network.requestWillBeSent', {
        requestId: 'req-bin',
        type: 'Fetch',
        request: { url: 'https://api.example.test/v1/export.pdf', method: 'GET', headers: {} },
      });
      h.main.dbg.emit('message', {}, 'Network.responseReceived', {
        requestId: 'req-bin',
        type: 'Fetch',
        response: { url: 'https://api.example.test/v1/export.pdf', status: 200, mimeType: 'application/pdf', headers: {} },
      });
      h.main.dbg.emit('message', {}, 'Network.loadingFinished', { requestId: 'req-bin', encodedDataLength: 4 });

      h.main.dbg.emit('message', {}, 'Runtime.consoleAPICalled', {
        type: 'warning',
        args: [{ value: 'API 限流警告' }, { value: 429 }],
      });
      h.main.dbg.emit('message', {}, 'Runtime.exceptionThrown', {
        exceptionDetails: { text: 'Uncaught TypeError: bad field' },
      });

      const listRes = await h.execute(call('browser_network', { url_contains: '/v1/list', method: 'POST', status_min: 200, status_max: 299 }));
      assert(listRes.ok && listRes.requests.length === 1);
      const serialized = JSON.stringify(listRes);
      for (const sec of ['SECRET_Q', 'SECRET_AUTH', 'SECRET_COOKIE', 'SECRET_SET']) assert(!serialized.includes(sec));

      let pageRes = await h.execute(call('browser_network', { request_id: listRes.requests[0].id }));
      assert(pageRes.ok && pageRes.formatted === 'json' && pageRes.hasMore);
      let fullBody = pageRes.body;
      while (pageRes.hasMore) {
        pageRes = await h.execute(call('browser_network', { snapshot: pageRes.snapshot, cursor: pageRes.nextCursor }));
        fullBody += pageRes.body;
      }
      assert(pageRes.complete && JSON.parse(fullBody).items.length === 1200);

      const allList = await h.execute(call('browser_network', {}));
      const binId = allList.requests.find(r => r.mimeType === 'application/pdf').id;
      const binErr = await h.execute(call('browser_network', { request_id: binId }));
      assert(!binErr.ok && binErr.errorCode === 'BROWSER_BINARY_RESPONSE');

      const conErr = await h.execute(call('browser_console', { level: 'error' }));
      assert(conErr.ok && conErr.logs.length === 1 && conErr.logs[0].text.includes('TypeError'));

      // 模拟真实 Electron 销毁时 debugger getter 抛错
      let dead = false;
      Object.defineProperty(h.main.wc, 'debugger', {
        get() { if (dead) throw new TypeError('Object has been destroyed'); return h.main.dbg; },
      });
      h.main.wc.isDestroyed = () => dead;
      dead = true;
      assert.doesNotThrow(() => h.main.wc.emit('destroyed'));
    } finally {
      h.cleanup();
    }
  });

  await test('TOOLKIT_CATALOG.browser 已注册全部增强工具与只读集合', () => {
    const browserTk = Router.TOOLKIT_CATALOG.browser;
    const names = browserTk.tools.map(t => t.function.name);
    for (const expected of ['browser_find', 'browser_select', 'browser_press', 'browser_hover', 'browser_wait', 'browser_extract', 'browser_network', 'browser_console']) {
      assert(names.includes(expected), '缺少工具: ' + expected);
    }
    for (const ro of ['browser_find', 'browser_wait', 'browser_extract', 'browser_network', 'browser_console']) {
      assert(Router.isReadOnlyTool(ro), '只读集合缺少: ' + ro);
    }
  });

  console.log('AI浏览器增强能力：' + passed + ' 通过 / 0 失败');
})().catch(e => {
  console.error(e.stack || e);
  process.exitCode = 1;
}).finally(() => fixtures.forEach(d => d.window.close()));
