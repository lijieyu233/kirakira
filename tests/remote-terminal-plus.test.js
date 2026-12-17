// tests/remote-terminal-plus.test.js —— 远程终端三期（片段库 / 原生查找 / 链接 / 断线重连 / 双分屏与安全广播）单元测试
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const { createSnippetStore, buildSnippetInputPayload } = require('../src/main/remote/remote-snippets');
const { createService } = require('../src/main/remote/remote-service');
const { start } = require('./fixtures/remote-ssh');
const Plus = require('../renderer/remote-terminal-plus');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await sleep(20);
  }
  throw Error('等待条件超时');
}

let passed = 0;
const check = (name, ok, detail = '') => {
  assert(ok, detail ? `${name} (${detail})` : name);
  passed++;
  console.log('ok ' + name);
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-remote-p3-test-'));

(async () => {
  let server = null;
  let service = null;
  try {
    // ── 1. 快捷命令片段库持久化与隔离/乐观锁/安全默认 ──────────────────────
    const snippetFile = path.join(root, '.myide', 'remote-snippets.json');
    const store = createSnippetStore({ file: snippetFile });
    const initLoad = store.load();
    check('片段库初次加载为空数组且带 SHA-256 版本号',
      Array.isArray(initLoad.snippets) && initLoad.snippets.length === 0 && /^[a-f0-9]{64}$/.test(initLoad.version));

    const g1 = store.save({
      title: '查看内存',
      command: 'free -h ',
      category: '系统',
      scope: 'global',
      password: 'should-not-be-stored',
      secret: 'top-secret',
    }, initLoad.version);
    check('全局片段默认 autoRun=false 且不持久化秘密字段',
      g1.snippets.length === 1 && g1.saved.autoRun === false && g1.saved.scope === 'global'
      && g1.saved.profileId === '' && !JSON.stringify(g1).includes('should-not-be-stored')
      && !fs.readFileSync(snippetFile, 'utf8').includes('top-secret'));
    check('文件保留故意尾随空格（不误删）', g1.saved.command === 'free -h ');

    assert.throws(() => store.save({ title: '缺服务器', command: 'ls', scope: 'profile' }, g1.version), /服务器/);
    check('服务器专属片段缺 profileId 被拒绝', true);

    const p1 = store.save({
      title: 'Nginx 重载',
      command: 'sudo nginx -t && sudo nginx -s reload',
      category: '网络',
      scope: 'profile',
      profileId: 'srv-1',
      autoRun: true,
    }, g1.version);
    const p2 = store.save({
      title: 'Redis 信息',
      command: 'redis-cli info',
      scope: 'profile',
      profileId: 'srv-2',
    }, p1.version);

    check('全局与服务器两级隔离：srv-1 只见全局+srv-1',
      store.load({ profileId: 'srv-1' }).snippets.map(s => s.title).join(',') === '查看内存,Nginx 重载');
    check('全局与服务器两级隔离：srv-2 只见全局+srv-2',
      store.load({ profileId: 'srv-2' }).snippets.map(s => s.title).join(',') === '查看内存,Redis 信息');
    check('仅查 global 只返回全局片段',
      store.load({ scope: 'global' }).snippets.length === 1);

    assert.throws(() => store.save({ title: '旧版本', command: 'id' }, initLoad.version), /已变化/);
    assert.throws(() => store.remove(g1.saved.id, initLoad.version), /已变化/);
    check('SHA-256 乐观锁拒绝过期版本覆盖或删除', true);

    const updated = store.save({
      id: g1.saved.id,
      title: '查看内存与负载',
      command: 'free -h && uptime',
      category: '系统',
      scope: 'global',
      autoRun: false,
    }, p2.version);
    check('编辑片段保留原 ID 且刷新版本号',
      updated.saved.id === g1.saved.id && updated.version !== p2.version && updated.snippets.length === 3);

    const afterDel = store.remove(p2.saved.id, updated.version);
    check('删除片段成功并无残留临时文件',
      afterDel.snippets.length === 2 && !fs.readdirSync(path.dirname(snippetFile)).some(n => n.endsWith('.tmp')));

    // 安全填入 vs autoRun
    check('安全默认 autoRun=false 剥离末尾与内嵌换行，绝不附带 \\r',
      buildSnippetInputPayload({ command: 'rm -rf /tmp/foo\r\n', autoRun: false }) === 'rm -rf /tmp/foo'
      && !/[\r\n]/.test(buildSnippetInputPayload({ command: 'line1\nline2\r', autoRun: false })));
    check('显式 autoRun=true 附带 \\r 直接执行',
      buildSnippetInputPayload({ command: 'uptime', autoRun: true }) === 'uptime\r');

    // ── 2. 真实 @xterm/xterm 6.0.0 检索与可点击链接测试 ────────────────────
    const xDom = new JSDOM('<div id="term-host"></div>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
    const xWin = xDom.window;
    xWin.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    xWin.ResizeObserver = class { observe() {} disconnect() {} };
    xWin.HTMLCanvasElement.prototype.getContext = () => ({
      fillRect() {}, clearRect() {}, save() {}, restore() {}, scale() {}, translate() {},
      measureText: () => ({ width: 8 }), fillText() {}, beginPath() {}, rect() {}, clip() {},
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {}, font: '',
    });
    xWin.eval(fs.readFileSync(path.join(__dirname, '..', 'node_modules', '@xterm', 'xterm', 'lib', 'xterm.js'), 'utf8'));
    const term = new xWin.Terminal({ cols: 30, rows: 6 });
    term.open(xWin.document.getElementById('term-host'));

    const writeTerm = text => new Promise(resolve => term.write(text, resolve));
    await writeTerm(
      '中文前缀 matchHere 结尾\r\n'
      + 'MATCHHERE 第二行\r\n'
      + '访问 https://example.com/docs/a?x=1，或 (https://sub.test.io/foo_(bar)).\r\n'
      + '超长换行链接 https://very-long-domain.example.com/path/segment/alpha/beta/gamma\r\n'
      + '尾部行 1\r\n尾部行 2\r\n尾部行 3\r\n尾部行 4\r\n'
    );

    const caseOff = Plus.findBufferMatches(term.buffer.active, 'matchhere', { caseSensitive: false, regex: false }, term.cols);
    const caseOn = Plus.findBufferMatches(term.buffer.active, 'matchhere', { caseSensitive: true, regex: false }, term.cols);
    const caseOnExact = Plus.findBufferMatches(term.buffer.active, 'matchHere', { caseSensitive: true, regex: false }, term.cols);
    check('大小写开关匹配准确（忽略大小写 2 个 / 区分大小写 0 vs 1）',
      caseOff.matches.length === 2 && caseOn.matches.length === 0 && caseOnExact.matches.length === 1);

    const invalidRx = Plus.findBufferMatches(term.buffer.active, '[unclosed', { regex: true }, term.cols);
    check('非法正则不抛异常且给出错误提示', invalidRx.matches.length === 0 && /正则/.test(invalidRx.error));

    const zeroRx = Plus.findBufferMatches(term.buffer.active, '^|a*', { regex: true }, term.cols);
    check('零宽正则不会死循环', Array.isArray(zeroRx.matches));

    const scrollCalls = [];
    const origScrollToLine = term.scrollToLine.bind(term);
    term.scrollToLine = line => { scrollCalls.push(line); return origScrollToLine(line); };

    Plus.jumpToBufferMatch(term, caseOff.matches[0]);
    check('宽字符中文前缀后 select 列偏移精确高亮原词',
      term.getSelection() === 'matchHere' && scrollCalls.length === 1);

    Plus.jumpToBufferMatch(term, caseOff.matches[1]);
    check('跳转到第二个匹配项且 scrollToLine 被调用',
      term.getSelection() === 'MATCHHERE' && scrollCalls.length === 2);

    // 换行文本匹配
    const wrapMatch = Plus.findBufferMatches(term.buffer.active, 'alpha/beta/gamma', {}, term.cols);
    check('跨自动换行文本仍可完整匹配', wrapMatch.matches.length === 1);
    Plus.jumpToBufferMatch(term, wrapMatch.matches[0]);
    check('跨自动换行选区准确选中全文', term.getSelection() === 'alpha/beta/gamma');

    // URL 提取与 LinkProvider 验证
    const urls = Plus.extractUrlsFromText('visit https://a.b/c, (https://en.wikipedia.org/wiki/Foo_(bar)). javascript:alert(1)');
    check('URL 提取保留平衡括号并剔除尾标点与非 HTTP 协议',
      urls.length === 2 && urls[0].url === 'https://a.b/c' && urls[1].url === 'https://en.wikipedia.org/wiki/Foo_(bar)');

    const openedLinks = [];
    let registeredProvider = null;
    const origRegister = term.registerLinkProvider.bind(term);
    term.registerLinkProvider = provider => { registeredProvider = provider; return origRegister(provider); };
    const linkDisp = Plus.attachTerminalLinks(term, { openExternal: u => openedLinks.push(u) });

    let line4Links = null;
    registeredProvider.provideLinks(4, res => { line4Links = res; });
    check('registerLinkProvider 识别行内多个 http(s) URL 且范围精确',
      Array.isArray(line4Links) && line4Links.length === 2
      && line4Links[0].text === 'https://example.com/docs/a?x=1'
      && line4Links[1].text === 'https://sub.test.io/foo_(bar)'
      && line4Links[0].range.start.x === 6 && line4Links[0].range.start.y === 3);

    line4Links[0].hover({ clientX: 50, clientY: 50 }, line4Links[0].text);
    check('链接悬停在终端内创建 xterm-hover 提示层',
      !!xWin.document.querySelector('#term-host .xterm-hover.remote-link-tip'));
    line4Links[0].leave();
    check('链接移出清理悬停提示层',
      !xWin.document.querySelector('#term-host .xterm-hover.remote-link-tip'));
    line4Links[0].activate({}, line4Links[0].text);
    check('点击链接调用 openExternal 安全打开',
      openedLinks.length === 1 && openedLinks[0] === 'https://example.com/docs/a?x=1');

    let wrappedLinks = null;
    registeredProvider.provideLinks(7, res => { wrappedLinks = res; });
    check('自动换行后的超长 URL 可跨行识别为完整链接',
      Array.isArray(wrappedLinks) && wrappedLinks[0]?.text === 'https://very-long-domain.example.com/path/segment/alpha/beta/gamma');
    linkDisp.dispose();
    term.dispose();

    // ── 3. 双分屏与安全广播状态机 ────────────────────────────────────────────
    const ws = Plus.createWorkspaceState();
    const tList = [
      { id: 't1', sid: 's1', name: 'A', closed: false },
      { id: 't2', sid: 's2', name: 'B', closed: false },
      { id: 't3', sid: 's2', name: 'C', closed: false },
    ];
    check('广播默认关闭且只发源终端',
      ws.getState().broadcastEnabled === false
      && ws.getBroadcastTargets('t1', tList).map(t => t.id).join(',') === 't1');

    ws.setSplitMode('horizontal', tList, 't1');
    check('左右分屏显示跨会话主副两个终端',
      ws.getState().splitMode === 'horizontal'
      && ws.getVisibleTerminalIds('t1', tList).join(',') === 't1,t2');

    ws.setSplitMode('vertical', tList, 't1', 't3');
    check('上下分屏支持指定副终端 t3',
      ws.getState().splitMode === 'vertical'
      && ws.getVisibleTerminalIds('t1', tList).join(',') === 't1,t3');

    ws.focusPane(1, tList);
    ws.selectTab('t2', tList);
    check('聚焦副窗格后点击新标签替换副窗格终端',
      ws.getVisibleTerminalIds('t2', tList).join(',') === 't1,t2');

    ws.setSplitMode('single', tList, 't1');
    check('一键恢复单屏只显示当前激活终端',
      ws.getState().splitMode === 'single'
      && ws.getVisibleTerminalIds('t1', tList).join(',') === 't1');

    ws.toggleBroadcast(tList, true);
    check('开启广播将当前活跃未关闭终端纳入目标',
      ws.getState().broadcastEnabled === true
      && ws.getBroadcastTargets('t1', tList).map(t => t.id).join(',') === 't1,t2,t3');

    ws.setBroadcastMember('t2', false, tList);
    tList[2].closed = true;
    check('移出 t2 且 t3 已关闭后，广播仅发送给活跃未关闭的 t1',
      ws.getBroadcastTargets('t1', tList).map(t => t.id).join(',') === 't1');

    ws.toggleBroadcast(tList, false);
    tList[2].closed = false;
    check('关闭广播立即恢复单终端输入',
      ws.getState().broadcastEnabled === false
      && ws.getBroadcastTargets('t2', tList).map(t => t.id).join(',') === 't2');

    // ── 4. 基于 tests/fixtures/remote-ssh.js 的断线事件与自动重连控制流 ──────
    const sshRoot = path.join(root, 'ssh-remote');
    fs.mkdirSync(sshRoot, { recursive: true });
    const secretKey = crypto.randomBytes(32);
    const fakeCrypto = {
      isEncryptionAvailable: () => true,
      encryptString: str => {
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', secretKey, iv);
        const data = Buffer.concat([cipher.update(str), cipher.final()]);
        return Buffer.concat([iv, cipher.getAuthTag(), data]);
      },
      decryptString: buf => {
        const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey, buf.subarray(0, 12));
        decipher.setAuthTag(buf.subarray(12, 28));
        return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString();
      },
    };
    const events = [];
    server = await start(sshRoot);
    service = createService({
      file: path.join(root, 'remote.json'),
      crypto: fakeCrypto,
      verifyHost: () => true,
      emit: e => events.push(e),
    });
    const savedCfg = service.save({
      name: '本地夹具',
      host: '127.0.0.1',
      port: server.port,
      username: 'fixture',
      auth: 'password',
      remember: true,
      password: 'fixture-secret',
    }, service.load().version);
    const prof = savedCfg.profiles[0];

    // 4a. 主动 disconnect 不触发 unexpected 断线事件
    const sManual = await service.connect(prof.id);
    await service.openTerminal(sManual.id, 'm1');
    service.disconnect(sManual.id);
    await sleep(60);
    check('主动 disconnect 不广播 session-disconnected 异常断线事件',
      !events.some(e => e.type === 'session-disconnected'));

    // 4b. 意外断开触发 session-disconnected 事件并驱动指数退避重连
    const sDrop = await service.connect(prof.id);
    await service.openTerminal(sDrop.id, 'd1');
    const fixedKey = server.key;
    const port = server.port;
    events.length = 0;

    // 模拟服务器意外掉线
    await server.close();
    await until(() => events.some(e => e.type === 'session-disconnected'));
    const dropEvent = events.find(e => e.type === 'session-disconnected');
    check('服务器意外断开广播明确 session-disconnected 事件',
      dropEvent.unexpected === true && dropEvent.sessionId === sDrop.id
      && dropEvent.profileId === prof.id && dropEvent.hasSecret === true && dropEvent.hostChanged === false);

    // 启动重连控制器：第 1 次失败（服务仍停），期间重启同指纹服务器，第 2 次成功
    const states = [];
    let reconnectedSession = null;
    const ctrl = Plus.createReconnectController({
      delays: [40, 80, 160],
      tickMs: 15,
      onReconnect: async profileId => {
        const nextSession = await service.connect(profileId, {});
        reconnectedSession = nextSession;
        return { ok: true };
      },
      onStateChange: st => states.push(st),
    });
    ctrl.handleUnexpectedDisconnect(dropEvent);
    check('断线后进入 waiting 状态且首次尝试=1',
      ctrl.getState().status === 'waiting' && ctrl.getState().attempt === 1);

    await until(() => states.some(s => s.status === 'waiting' && s.attempt === 2));
    server = await start(sshRoot, { port, key: fixedKey });
    await until(() => reconnectedSession && ctrl.getState().status === 'idle');
    check('指数退避在第 2 次重连成功恢复新会话并重置控制条状态',
      reconnectedSession.state === 'connected' && reconnectedSession.id !== sDrop.id);

    // 4c. 主机指纹变化时立即阻断自动重连
    await server.close();
    server = await start(sshRoot, { port }); // 新生成 RSA 主机密钥 → 指纹改变
    const blockedStates = [];
    const ctrlHost = Plus.createReconnectController({
      delays: [20, 40, 80],
      tickMs: 0,
      onReconnect: async profileId => service.connect(profileId, {}),
      onStateChange: st => blockedStates.push(st),
    });
    ctrlHost.handleUnexpectedDisconnect({
      unexpected: true,
      sessionId: reconnectedSession.id,
      profileId: prof.id,
      name: prof.name,
      hasSecret: true,
      hostChanged: false,
    });
    await until(() => ctrlHost.getState().status === 'blocked');
    check('重连阶段检测到主机指纹变化立即阻断并停止重试',
      ctrlHost.getState().status === 'blocked' && blockedStates.filter(s => s.status === 'reconnecting').length === 1);
    ctrlHost.cancel();

    // 4d. 未记住凭据不自动退避，走手动重连入口
    let manualCalled = 0;
    const ctrlManual = Plus.createReconnectController({
      delays: [20, 40],
      onManualConnect: async () => { manualCalled++; },
    });
    ctrlManual.handleUnexpectedDisconnect({
      unexpected: true,
      sessionId: 'x',
      profileId: prof.id,
      name: prof.name,
      hasSecret: false,
    });
    check('未记住凭据进入 manual 状态而非盲目自动重连', ctrlManual.getState().status === 'manual');
    await ctrlManual.reconnectNow();
    check('点击立即重连在未记住凭据时触发手动凭据连接', manualCalled === 1 && ctrlManual.getState().status === 'idle');

    // ── 5. RemotePanel + RemoteTerminalPlus 完整前端 DOM 集成测试 ───────────
    const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
    const panelDom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
    const pw = panelDom.window;
    pw.requestAnimationFrame = fn => setTimeout(() => fn(Date.now()), 0);
    pw.cancelAnimationFrame = id => clearTimeout(id);
    pw.crypto = { randomUUID: () => crypto.randomUUID() };
    pw.MI = { toast() {}, log() {}, perf: (_n, f) => f() };
    pw.Modal = { stack: [], show() {}, hide() {}, confirm: async () => true, prompt: async () => null };
    pw.Viewer = { openFile: async () => {} };

    // 轻量可控 Terminal 桩（支持 buffer/scrollToLine/select/registerLinkProvider/onData）
    const fakeTerms = [];
    pw.Terminal = class FakeTerminal {
      constructor(opts) {
        this.options = opts;
        this.cols = 80;
        this.rows = 24;
        this.lines = ['alpha beta gamma', '中文测试 findMe here'];
        this.scrolledTo = [];
        this.selections = [];
        this.dataHandlers = [];
        this.keyHandlers = [];
        this.written = [];
        const self = this;
        this.buffer = {
          active: {
            get length() { return self.lines.length; },
            getLine(i) {
              if (i < 0 || i >= self.lines.length) return undefined;
              return { isWrapped: false, translateToString: () => self.lines[i] };
            },
          },
        };
        fakeTerms.push(this);
      }
      loadAddon() {}
      open(el) {
        this.element = el;
        Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => 800 });
        el.innerHTML = '<div class="xterm"></div>';
      }
      onData(fn) { this.dataHandlers.push(fn); }
      attachCustomKeyEventHandler(fn) { this.keyHandlers.push(fn); }
      registerLinkProvider() { return { dispose() {} }; }
      write(data, cb) { this.written.push(data); cb?.(); }
      writeln(data) { this.written.push(data + '\n'); }
      scrollToLine(n) { this.scrolledTo.push(n); }
      select(col, row, len) { this.selections.push({ col, row, len }); }
      getSelection() { return ''; }
      clearSelection() { this.selections.length = 0; }
      focus() { this.focused = true; }
      dispose() { this.disposed = true; }
      triggerData(data) { for (const fn of this.dataHandlers) fn(data); }
    };
    pw.FitAddon = { FitAddon: class { fit() {} } };

    let remoteEventCb = null;
    const sentInputs = [];
    const snipMem = createSnippetStore({ file: path.join(root, '.myide', 'ui-snippets.json') });
    let reconnectSessionSeq = 0;
    let openTermCount = 0;
    const openExtCalls = [];

    pw.myIDE = {
      clip: { copy: async () => true, readText: async () => '' },
      shell: { openExternal: async u => { openExtCalls.push(u); return true; } },
      fs: { pickFile: async () => null, pathOfDroppedFile: () => '' },
      remote: {
        load: async () => ({ ok: true, data: { profiles: [{ id: 'p-ui', name: '腾讯测试机', host: '127.0.0.1', port: 22, username: 'ubuntu', auth: 'password', hasSecret: true }], version: 'v1' } }),
        snapshot: async () => ({ ok: true, data: { sessions: [], jobs: [] } }),
        localList: async () => ({ ok: true, data: { path: 'C:/', entries: [] } }),
        list: async () => ({ ok: true, data: { path: '/', entries: [] } }),
        connect: async pid => {
          reconnectSessionSeq++;
          return { ok: true, data: { id: 'sess-' + reconnectSessionSeq, profileId: pid, name: '腾讯测试机', host: '127.0.0.1', port: 22, username: 'ubuntu', state: 'connected', home: '/home/ubuntu' } };
        },
        disconnect: async () => ({ ok: true, data: true }),
        openTerminal: async () => { openTermCount++; return { ok: true, data: { id: 'ok' } }; },
        input: async (sid, tid, data) => { sentInputs.push({ sid, tid, data }); return { ok: true, data: true }; },
        resize: async () => ({ ok: true, data: true }),
        ack: async () => ({ ok: true, data: true }),
        closeTerminal: async () => ({ ok: true, data: true }),
        snippetsLoad: async (...args) => ({ ok: true, data: snipMem.load(...args) }),
        snippetsSave: async (...args) => ({ ok: true, data: snipMem.save(...args) }),
        snippetsRemove: async (...args) => ({ ok: true, data: snipMem.remove(...args) }),
        onEvent: cb => { remoteEventCb = cb; return () => {}; },
      },
    };

    pw.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'remote-terminal-plus.js'), 'utf8'));
    pw.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'remote-panel.js'), 'utf8'));
    pw.RemotePanel.init();
    pw.RemotePanel.syncVisible(true);
    await sleep(30);

    // 5a. 空状态片段入口可用，新建片段并检查安全默认
    pw.document.querySelector('[data-empty-act="snippets"]').click();
    await sleep(30);
    const drawerEl = pw.document.getElementById('remote-snippets-drawer');
    check('空状态点击片段按钮可打开抽屉', !drawerEl.hidden);

    drawerEl.querySelector('[data-snip-act="new"]').click();
    const formEl = pw.document.getElementById('remote-snip-form');
    check('新建片段表单默认 autoRun 未勾选', formEl.elements.autoRun.checked === false);
    formEl.elements.title.value = '安全命令';
    formEl.elements.command.value = 'docker ps';
    formEl.elements.scope.value = 'profile';
    formEl.dispatchEvent(new pw.Event('submit', { bubbles: true, cancelable: true }));
    await sleep(30);

    drawerEl.querySelector('[data-snip-act="new"]').click();
    const form2 = pw.document.getElementById('remote-snip-form');
    form2.elements.title.value = '自动执行命令';
    form2.elements.command.value = 'pwd';
    form2.elements.autoRun.checked = true;
    form2.dispatchEvent(new pw.Event('submit', { bubbles: true, cancelable: true }));
    await sleep(30);

    check('片段列表对安全填入与自动执行呈现明显不同图标与标签',
      drawerEl.querySelectorAll('.remote-snip-mode.is-auto').length === 1
      && drawerEl.querySelectorAll('.remote-snip-mode:not(.is-auto)').length === 1);

    // 连接并开两个终端
    pw.document.getElementById('remote-connect').click();
    await until(() => fakeTerms.length === 1 && openTermCount === 1);
    await sleep(10);
    pw.document.getElementById('remote-new-terminal').click();
    await until(() => fakeTerms.length === 2 && openTermCount === 2);
    await sleep(10);

    // 点击安全片段 vs autoRun 片段
    const runBtns = [...drawerEl.querySelectorAll('[data-snip-run]')];
    runBtns[0].click();
    await sleep(20);
    runBtns[1].click();
    await sleep(20);
    check('点击默认片段仅写入不带 \\r；点击 autoRun 片段才附带 \\r',
      sentInputs[0].data === 'docker ps' && sentInputs[1].data === 'pwd\r');

    // Ctrl+F 打开查找条并计数跳转
    const mainEl = pw.document.getElementById('remote-main');
    mainEl.dispatchEvent(new pw.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
    const findBar = pw.document.getElementById('remote-terminal-find');
    check('Ctrl+F 在终端工作区呼出原生查找条', !findBar.hidden);
    const findInput = pw.document.getElementById('remote-find-input');
    findInput.value = 'findMe';
    findInput.dispatchEvent(new pw.Event('input', { bubbles: true }));
    check('查找计数显示 第 1 / 1 个 并触发 scrollToLine 与 select',
      pw.document.getElementById('remote-find-count').textContent === '第 1 / 1 个'
      && fakeTerms[1].scrolledTo.length >= 1 && fakeTerms[1].selections.at(-1).row === 1);

    // 分屏与一键恢复单屏
    pw.document.getElementById('remote-term-split-h').click();
    await sleep(10);
    const panesEl = pw.document.getElementById('remote-terminal-panes');
    check('左右分屏同时显示两块终端容器',
      panesEl.dataset.split === 'horizontal'
      && pw.document.querySelectorAll('.remote-terminal:not(.hidden)').length === 2);
    pw.document.getElementById('remote-term-split-single').click();
    await sleep(10);
    check('一键单屏恢复单终端显示',
      panesEl.dataset.split === 'single'
      && pw.document.querySelectorAll('.remote-terminal:not(.hidden)').length === 1);

    // 广播输入开关与醒目横幅
    const bcBtn = pw.document.getElementById('remote-term-broadcast');
    const bcBanner = pw.document.getElementById('remote-broadcast-banner');
    check('UI 广播按钮默认关闭且警示横幅隐藏', bcBtn.getAttribute('aria-pressed') === 'false' && bcBanner.hidden);
    bcBtn.click();
    check('开启广播显示醒目警示横幅及激活终端数',
      !bcBanner.hidden && !!bcBanner.querySelector('svg.ic')
      && !/⚠/.test(bcBanner.textContent)
      && /广播模式开启中：输入将同时发送到 2 个激活终端/.test(bcBanner.textContent)
      && /关闭广播/.test(bcBanner.textContent));

    sentInputs.length = 0;
    fakeTerms[1].triggerData('whoami\r');
    await sleep(30);
    check('广播开启时一次键盘输入同时送达 2 个活跃终端',
      sentInputs.length === 2 && sentInputs.every(x => x.data === 'whoami\r'));

    bcBanner.querySelector('[data-bc-act="off"]').click();
    sentInputs.length = 0;
    fakeTerms[1].triggerData('ls\r');
    await sleep(30);
    check('点击「关闭广播」后警示条收起且立即恢复单终端输入',
      bcBanner.hidden && sentInputs.length === 1);

    // 异常断线广播 → 紧凑重连条 → 立即重连并恢复会话附着
    remoteEventCb({
      type: 'session-disconnected',
      sessionId: 'sess-1',
      profileId: 'p-ui',
      name: '腾讯测试机',
      reason: '网络闪断',
      unexpected: true,
      hasSecret: true,
      hostChanged: false,
      terminalCount: 2,
    });
    const rcBar = pw.document.getElementById('remote-reconnect-bar');
    check('意外断线后终端顶部显示紧凑重连状态条与操作按钮',
      !rcBar.hidden && /自动重连/.test(rcBar.textContent)
      && !!rcBar.querySelector('[data-reconnect-act="now"]')
      && !!rcBar.querySelector('[data-reconnect-act="cancel"]'));

    rcBar.querySelector('[data-reconnect-act="now"]').click();
    await until(() => rcBar.hidden && reconnectSessionSeq === 2);
    sentInputs.length = 0;
    fakeTerms[1].triggerData('date\r');
    await sleep(30);
    check('立即重连成功后恢复新会话上下文与终端附着（输入路由到 sess-2）',
      rcBar.hidden && sentInputs.length === 1 && sentInputs[0].sid === 'sess-2');

    console.log('远程终端三期：' + passed + ' 通过 / 0 失败');
  } finally {
    service?.dispose();
    await server?.close();
    if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('myide-remote-p3-test-')) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
