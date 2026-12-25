const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function run() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log('ok ' + name);
  }

  // ------------------------------------------------------------------
  // 1. P0: PDF offscreen staging + detached gap + dispose cancellation
  // ------------------------------------------------------------------
  await test('P0 PDF 异步加载：离屏 staging 内完成时外层 shell 引用不变且挂载成功', async () => {
    const dom = new JSDOM('<!doctype html><html><head></head><body><div id="viewer"></div></body></html>', {
      url: 'file:///' + root.replace(/\\/g, '/') + '/renderer/index.html',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    let pdfRenderer = null;
    const loadGate = deferred();
    const mountedLog = [];
    w.MI = {
      registerRenderer(exts, fn) { if (exts.includes('pdf')) pdfRenderer = fn; },
      registerCommand() {},
      registerPanel() {},
      toast() {},
    };
    w.VendorLoader = {
      loadGroup(name) {
        assert.equal(name, 'pdfReader');
        return loadGate.promise.then(() => {
          w.PdfReader = {
            mount({ path: p }) {
              const el = w.document.createElement('div');
              el.className = 'pdf-reader-shell mounted-inner';
              el.dataset.pdfPath = p;
              el.__pdfApi = { getPageText: () => 'ok:' + p };
              el.textContent = 'PDF:' + p;
              el.previewDispose = () => { mountedLog.push('dispose:' + p); };
              mountedLog.push('mount:' + p);
              return el;
            },
          };
        });
      },
    };
    // Extract exact pdf renderer block from plugin-loader.js
    const src = read('renderer/plugin-loader.js');
    const start = src.indexOf("MI.registerRenderer(['pdf']");
    const end = src.indexOf('// ---------- Office 预览');
    assert(start > 0 && end > start, 'pdf renderer block not found');
    w.eval(src.slice(start, end));
    assert.equal(typeof pdfRenderer, 'function');

    // Scenario A: resolves while still inside offscreen .preview-staging
    const shellA = pdfRenderer({ path: 'C:/a.pdf', buffer: new ArrayBuffer(8) });
    const stage = w.document.createElement('div');
    stage.className = 'preview-staging';
    stage.appendChild(shellA);
    w.document.body.appendChild(stage);
    const preparedRef = shellA; // simulates candidate.preparedPreview = prepared
    loadGate.resolve();
    await new Promise(r => setTimeout(r, 20));
    stage.remove();
    const viewer = w.document.getElementById('viewer');
    viewer.appendChild(preparedRef);
    const pdfShells = viewer.querySelectorAll('.pdf-reader-shell');
    assert.equal(pdfShells.length, 1, 'viewer must contain exactly one .pdf-reader-shell (no nested wrapper)');
    assert.equal(pdfShells[0].dataset.pdfPath, 'C:/a.pdf');
    assert.equal(pdfShells[0].__pdfApi?.getPageText?.(), 'ok:C:/a.pdf');
    assert.equal(preparedRef.querySelector('.mounted-inner')?.textContent, 'PDF:C:/a.pdf');
    assert.equal(mountedLog.includes('dispose:C:/a.pdf'), false);
    preparedRef.previewDispose();
    assert.equal(mountedLog.includes('dispose:C:/a.pdf'), true);

    // Scenario B: resolves in detached gap between stage.remove() and viewer.appendChild()
    delete w.PdfReader;
    const gapGate = deferred();
    w.VendorLoader.loadGroup = () => gapGate.promise.then(() => {
      w.PdfReader = {
        mount({ path: p }) {
          const el = w.document.createElement('div');
          el.className = 'pdf-reader-shell mounted-gap';
          el.textContent = 'GAP:' + p;
          el.previewDispose = () => { mountedLog.push('dispose:' + p); };
          return el;
        },
      };
    });
    const shellB = pdfRenderer({ path: 'C:/b.pdf', buffer: new ArrayBuffer(8) });
    const stageB = w.document.createElement('div');
    stageB.appendChild(shellB);
    stageB.remove(); // detached!
    gapGate.resolve();
    await new Promise(r => setTimeout(r, 20));
    viewer.appendChild(shellB);
    assert.equal(shellB.querySelector('.mounted-gap')?.textContent, 'GAP:C:/b.pdf');

    // Scenario C: previewDispose() called BEFORE loadGroup resolves -> never mounts
    delete w.PdfReader;
    const cancelGate = deferred();
    let leakedMount = false;
    w.VendorLoader.loadGroup = () => cancelGate.promise.then(() => {
      w.PdfReader = {
        mount() {
          leakedMount = true;
          return w.document.createElement('div');
        },
      };
    });
    const shellC = pdfRenderer({ path: 'C:/c.pdf', buffer: new ArrayBuffer(8) });
    shellC.previewDispose();
    cancelGate.resolve();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(leakedMount, false);

    w.close();
  });

  // ------------------------------------------------------------------
  // 2. P1: Remote terminal xterm lazy-load buffering & empty state
  // ------------------------------------------------------------------
  await test('P1 remote-panel：xterm 加载期缓冲 terminal-data（延迟 ack）、terminal-close 与空态恢复', async () => {
    const src = read('renderer/remote-panel.js');
    // Verify static wiring invariants + behavior in a minimal harness extracted from source
    const loadStart = src.indexOf('let xtermLoading = null;');
    const loadEnd = src.indexOf('function renderEmptyTerminal()');
    const evStart = src.indexOf("if (event.type === 'terminal-open')");
    const evEnd = src.indexOf("if (event.type === 'terminal-error')");
    assert(loadStart > 0 && loadEnd > loadStart, 'xterm loader block not found');
    assert(evStart > 0 && evEnd > evStart, 'terminal event block not found');

    const dom = new JSDOM('<div id="remote-terminal-empty"><div class="remote-empty">OLD</div></div>');
    const w = dom.window;
    const acks = [];
    const writes = [];
    let emptyRestores = 0;
    let selectedId = null;
    const terminals = new Map();
    const sessions = new Map([['s1', { id: 's1', state: 'connected' }]]);
    const gate = deferred();
    const context = {
      window: w,
      activeTerm: null,
      visible: false, // simulate early return in newTerminal
      sid: 's1',
      mode: 'terminal',
      Modal: { stack: [] },
      terminals,
      sessions,
      plus: null,
      crypto: { randomUUID: () => 't-new' },
      q: (id) => w.document.getElementById(id),
      connected: () => true,
      notify: () => {},
      renderTerminals: () => {},
      renderEmptyTerminal: () => { emptyRestores++; w.document.getElementById('remote-terminal-empty').innerHTML = '<div class="remote-empty">RESTORED</div>'; },
      selectTerminal: (id) => { selectedId = id; },
      fit: () => {},
      call: async (op, sid, tid, seq) => { if (op === 'ack') acks.push(`${tid}:${seq}`); },
      mountTerminal: (id, sid, opened) => {
        const t = {
          id, sid, opened, closed: false,
          term: {
            cols: 80, rows: 24, focus() {},
            write(d, cb) { writes.push(d); if (cb) cb(); },
            writeln(d) { writes.push(d); },
          },
        };
        terminals.set(id, t);
        return t;
      },
    };
    w.VendorLoader = {
      loadGroup(name) {
        assert.equal(name, 'xterm');
        return gate.promise.then(() => { w.Terminal = function () {}; w.FitAddon = { FitAddon: function () {} }; });
      },
    };

    const fn = new Function(
      'ctx',
      `with (ctx) {
        ${src.slice(loadStart, loadEnd)}
        function onEvent(event) {
          ${src.slice(evStart, evEnd)}
        }
        return { ensureXtermLoaded, newTerminal, showTerminal, onEvent, pendingTerminals };
      }`,
    );
    const api = fn(context);

    // Fire terminal-open, data, showTerminal, close while xterm is still loading
    api.onEvent({ type: 'terminal-open', sessionId: 's1', terminalId: 't1' });
    api.onEvent({ type: 'terminal-data', sessionId: 's1', terminalId: 't1', seq: 1, data: 'hello ' });
    api.onEvent({ type: 'terminal-data', sessionId: 's1', terminalId: 't1', seq: 2, data: 'world' });
    // showTerminal while pending must not throw
    assert.doesNotThrow(() => api.showTerminal('s1', 't1'));
    api.onEvent({ type: 'terminal-close', sessionId: 's1', terminalId: 't1' });

    // No acks sent before xterm finishes loading!
    assert.deepEqual(acks, []);
    assert.equal(api.pendingTerminals.has('t1'), true);
    assert.match(w.document.getElementById('remote-terminal-empty').textContent, /正在加载终端组件/);

    gate.resolve();
    await new Promise(r => setTimeout(r, 20));

    assert.equal(api.pendingTerminals.has('t1'), false);
    assert.deepEqual(writes, ['hello ', 'world', '\r\n[终端已关闭]']);
    assert.deepEqual(acks, ['t1:1', 't1:2']);
    assert.equal(terminals.get('t1')?.closed, true);
    assert.equal(selectedId, 't1');
    // finally must restore empty state because activeTerm is still null
    assert.equal(emptyRestores, 1);
    assert.match(w.document.getElementById('remote-terminal-empty').textContent, /RESTORED/);
    w.close();
  });

  // ------------------------------------------------------------------
  // 3. P1: Standard sendNow pure-attachment + session-switch recovery
  // ------------------------------------------------------------------
  await test('P1 ai-panel：普通助手立即发送支持纯文件附件，切会话未发出时回放原队列不丢消息', async () => {
    const src = read('renderer/ai-panel.js');
    const fnStart = src.indexOf('let standardPendingSendNow = null;');
    const fnEnd = src.indexOf('async function submitCodexInput(');
    assert(fnStart > 0 && fnEnd > fnStart, 'sendStandardQueueNow block not found');

    const toasts = [];
    const reQueued = [];
    const dispatched = [];
    let currentKey = 'view-A';
    let stopCalls = 0;
    const run = {
      status: 'active',
      standardRuntime: true,
      identity: { sessionId: 'sess-1' },
      standardQueue: [],
      standardSteers: [],
      standardSendNowDraft: null,
    };
    let chipsRendered = 0;
    const ctx = {
      currentRun: run,
      nativeInputPending: false,
      busy: false,
      inputEl: { value: '' },
      pendingImages: [],
      ctxFiles: [],
      autoGrowInput: () => {},
      renderImages: () => {},
      renderChips: () => { chipsRendered++; },
      renderUsage: () => {},
      MI: { toast: (msg, kind) => toasts.push({ msg, kind }) },
      window: {
        myIDE: {
          ai: {
            standard: {
              dequeue: async () => ({ ok: true, queue: [] }),
              removeSteer: async () => ({ ok: true, steers: [] }),
              queue: async (sid, payload) => { reQueued.push({ op: 'queue', sid, payload }); return { ok: true, queue: [payload] }; },
              steer: async (sid, payload) => { reQueued.push({ op: 'steer', sid, payload }); return { ok: true, steers: [payload] }; },
            },
          },
        },
      },
      inputViewKey: () => currentKey,
      isStandardEngine: () => true,
      renderNativeInputUI: () => {},
      runIsCurrent: () => true,
      stopRun: () => { stopCalls++; },
      send: async (opts) => { dispatched.push(opts.directDraft); },
    };
    const api = new Function('ctx', `with (ctx) { ${src.slice(fnStart, fnEnd)}; return { sendStandardQueueNow, recoverStandardSendNowDraft, flushRecoveredStandardDraft }; }`)(ctx);

    // Pure file attachment item (no text, no imgs) must NOT be rejected
    await api.sendStandardQueueNow({
      id: 'q1',
      mode: 'queue',
      text: '',
      attachments: [{ type: 'text', path: 'notes.md', text: 'file body' }],
    });
    assert.equal(stopCalls, 1);
    assert.equal(run.standardSendNowDraft?.attachments?.length, 1);
    assert.equal(run.standardSendNowDraft?.attachments?.[0]?.path, 'notes.md');
    assert.equal(toasts.filter(t => /为空/.test(t.msg)).length, 0);

    // Switching away while run still active recovers back to original session queue
    currentKey = 'view-B';
    await api.recoverStandardSendNowDraft(run, run.standardSendNowDraft);
    assert.equal(reQueued.length, 1);
    assert.equal(reQueued[0].sid, 'sess-1');
    assert.equal(reQueued[0].op, 'queue');
    assert.equal(reQueued[0].payload.attachments[0].path, 'notes.md');
    assert.equal(toasts.some(t => /放回原会话队列/.test(t.msg)), true);

    // Switching away after run already ended stashes draft (including pure file attachments) and restores on return
    run.status = 'cancelled';
    await api.recoverStandardSendNowDraft(run, {
      key: 'view-A',
      itemId: 'q2',
      mode: 'queue',
      text: 'keep me',
      imgs: [],
      attachments: [{ path: 'restored.md', content: 'body', kind: 'file' }],
      rawAttachments: [{ type: 'text', path: 'restored.md', text: 'body' }],
    });
    assert.equal(toasts.some(t => /已暂存/.test(t.msg)), true);
    currentKey = 'view-A';
    api.flushRecoveredStandardDraft();
    assert.equal(ctx.inputEl.value, 'keep me');
    assert.equal(ctx.ctxFiles.length, 1);
    assert.equal(ctx.ctxFiles[0].path, 'restored.md');
    assert.equal(ctx.ctxFiles[0].content, 'body');
    assert.equal(chipsRendered, 1);
  });

  // ------------------------------------------------------------------
  // 4. P2: VendorLoader.loadCss anchor insertion
  // ------------------------------------------------------------------
  await test('P2 VendorLoader：loadGroup("pdfReader") 将 pdf-reader.css 插在 reader-plus.css 之前', async () => {
    const dom = new JSDOM(
      '<!doctype html><html><head><link rel="stylesheet" href="reader.css"><link rel="stylesheet" href="reader-plus.css"></head><body></body></html>',
      { url: 'file:///' + root.replace(/\\/g, '/') + '/renderer/index.html', runScripts: 'dangerously' },
    );
    const w = dom.window;
    w.eval(read('renderer/vendor-loader.js'));
    // Resolve inserted link/script tags synchronously on append
    const origAppend = w.document.head.appendChild.bind(w.document.head);
    const origInsert = w.document.head.insertBefore.bind(w.document.head);
    const triggerLoad = (el) => { queueMicrotask(() => { if (typeof el.onload === 'function') el.onload(); }); return el; };
    w.document.head.appendChild = (el) => triggerLoad(origAppend(el));
    w.document.head.insertBefore = (el, ref) => triggerLoad(origInsert(el, ref));

    await w.VendorLoader.loadGroup('pdfReader');
    const hrefs = [...w.document.head.querySelectorAll('link[rel="stylesheet"]')].map(l => l.getAttribute('href'));
    assert.deepEqual(hrefs, ['reader.css', 'pdf-reader.css', 'reader-plus.css']);
    w.close();
  });

  // ------------------------------------------------------------------
  // 5. P2: ThemeBus observes data-style-level
  // ------------------------------------------------------------------
  await test('P2 ThemeBus：监听 body[data-style-level] 变化并通知订阅者', async () => {
    const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { runScripts: 'dangerously' });
    const w = dom.window;
    w.eval(read('renderer/theme-bus.js'));
    let calls = 0;
    const unsub = w.ThemeBus.onThemeChange(() => { calls++; });
    w.document.body.dataset.styleLevel = 'rich';
    await new Promise(r => setTimeout(r, 30));
    assert.equal(calls, 1);
    unsub();
    w.ThemeBus.dispose();
    w.close();
  });

  console.log(`review-regressions: ${passed} passed / 0 failed`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
