'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
const panelSource = fs.readFileSync(path.join(__dirname, '../renderer/ai-panel.js'), 'utf8');

const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(fn, timeout = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 5));
  }
  throw new Error('等待条件超时');
}

function createFixture({ initialConfig = {}, initialStorage = {}, spaceMode = 'dev', bookId = 'book-1', diskSessions = {}, liveRuns = [], runEventsMap = {} } = {}) {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'http://localhost',
  });
  const w = dom.window;
  const projectRoot = 'C:/work/wave-a-proj';
  const state = {
    savedSessions: [],
    deletedSessions: [],
    listCalls: [],
    getCalls: [],
    runs: [],
    steers: [],
    queues: [],
    dshEvents: null,
    onStandardEvent: null,
    onDesktopEvent: null,
    onAgyEvent: null,
    toasts: [],
    currentSpace: spaceMode,
    currentBook: bookId,
    diskSessions: { ...diskSessions },
    liveRuns: liveRuns.slice(),
    runEventsMap: { ...runEventsMap },
    agyHistoryResp: null,
    dshHistoryResp: null,
    desktopReadResp: null,
    steerGate: null,
  };

  w.localStorage.setItem('myide-ai-cfg', JSON.stringify({
    engine: 'standard',
    baseUrl: 'https://api.example.com/v1',
    model: 'gpt-4.1',
    apiKey: 'sk-test',
    ...initialConfig,
  }));
  for (const [k, v] of Object.entries(initialStorage)) {
    w.localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
  }

  w.App = {
    root: projectRoot,
    showAi() { w.document.getElementById('ai-panel')?.classList.remove('hidden'); },
    refreshAll() {},
    getPageContext() {
      if (state.currentSpace === 'bookshelf') {
        return { id: 'reader', name: '阅读空间', projectContext: false, bookId: state.currentBook };
      }
      return { id: 'project', name: '项目', projectContext: true };
    },
    getSpaceMode() { return state.currentSpace; },
    getTool() { return state.currentSpace === 'bookshelf' ? 'reader' : 'project'; },
    showTool() {},
    hideSideTool() {},
  };
  w.ReadingSpace = {
    activeTab: () => state.currentSpace === 'bookshelf' ? { id: state.currentBook } : null,
    currentBook: () => state.currentSpace === 'bookshelf' ? { id: state.currentBook } : null,
  };
  w.Reader = {
    activeBookId: () => state.currentBook,
    currentBookId: () => state.currentBook,
  };
  w.Viewer = { activeTab: null };
  w.MI = {
    toast(message, type) { state.toasts.push({ message, type }); },
    log() {},
    copyText: async () => true,
  };
  w.Settings = { open() {} };
  w.Modal = { show() {}, hide() {}, confirm: async () => true };
  w.Shortcuts = { cancelCapture() {}, onChanged: () => () => {} };

  const policy = { permWrite: 'confirm', permRun: 'confirm', codexPermission: 'read-only', antigravityPermission: 'ask', allowPaths: [], denyCmds: [] };
  w.myIDE = {
    fs: {
      readFile: async () => ({ error: 'ENOENT', errorCode: 'ENOENT' }),
      readDir: async () => [],
      listAll: async () => ({ files: [] }),
      writeFile: async () => ({ ok: true }),
      remove: async () => ({ ok: true }),
    },
    ai: {
      permissions: async () => ({ ok: true, root: projectRoot, config: { ...policy }, permissions: {} }),
      updatePermissions: async (_r, cfg) => ({ ok: true, root: projectRoot, config: { ...policy, ...cfg }, permissions: {} }),
      forgetPermission: async () => ({ ok: true, root: projectRoot, config: { ...policy }, permissions: {} }),
      clearSession: async () => ({ ok: true }),
      grantSession: async () => ({ ok: true }),
      onPermissionsChanged() {},
      onStopped() {},
      onChunk() {},
      onDone() {},
      chat: async () => ({ ok: true, text: 'ok' }),
      finish: async () => ({ ok: true }),
      abort: async () => ({ ok: true }),
      dshOptions: async () => ({ ok: true, configOptions: [] }),
      dshCatalog: async () => ({ ok: true, sessions: [{ sessionId: 'host-1', title: 'DSH Session', cwd: projectRoot, updatedAt: 1000 }] }),
      dshHistory: async () => state.dshHistoryResp || ({ ok: true, turns: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }] }),
      dshBind: async () => ({ ok: true, canContinue: true }),
      dshWatch: async () => ({ ok: true }),
      dshStopWatch: async () => ({ ok: true }),
      dshStart: async () => ({ ok: true }),
      onDshEvent: cb => { state.dshEvents = cb; },
      onDshWatchEvent() {},
      codexCatalog: async () => ({ ok: true, items: [], threads: [] }),
      codexOptions: async () => ({ ok: true, configOptions: [] }),
      antigravityCatalog: async () => ({ ok: true, items: [], projects: [] }),
      antigravityOptions: async () => ({ ok: true, configOptions: [] }),
      antigravityHistory: async () => state.agyHistoryResp || ({
        ok: true,
        nativeSessionId: 'agy-1',
        rootDir: projectRoot,
        messages: [{ role: 'user', content: 'hi', _text: 'hi' }, { role: 'assistant', content: 'yo' }],
      }),
      antigravityQueue: async () => ({ ok: true, queue: { items: [], paused: false } }),
      antigravityDesktopStatus: async () => ({ ok: true, installed: false, sidecarAlive: false }),
      antigravityDesktopCatalog: async () => ({ ok: true, items: [], projects: [] }),
      antigravityDesktopWatch: async () => ({ ok: true }),
      antigravityDesktopRead: async () => state.desktopReadResp || ({
        ok: true,
        running: false,
        title: 'Desktop Chat',
        entries: [
          { kind: 'message', role: 'user', text: 'hello desktop' },
          { kind: 'message', role: 'assistant', text: 'A'.repeat(3200) },
        ],
        artifacts: [],
      }),
      onAntigravityEvent: cb => { state.onAgyEvent = cb; },
      onAntigravityDesktopEvent: cb => { state.onDesktopEvent = cb; },
      standard: {
        run: async params => {
          state.runs.push(params);
          return { ok: true, sessionId: params.sessionId, runId: 'run_1', turnId: params.turnId || 'turn_1', status: 'running' };
        },
        abort: async () => ({ ok: true }),
        steer: async (sessionId, payload) => {
          if (state.steerGate) await state.steerGate.promise;
          const item = { id: 'st_' + (state.steers.length + 1), text: payload.text };
          state.steers.push({ sessionId, payload, item });
          return { ok: true, steer: item, steers: state.steers.map(s => s.item), queue: [] };
        },
        queue: async (sessionId, payload) => {
          const item = { id: 'q_' + (state.queues.length + 1), text: payload.text };
          state.queues.push({ sessionId, payload, item });
          return { ok: true, item, queue: state.queues.map(q => q.item), steers: [] };
        },
        runs: async () => state.liveRuns,
        runEvents: async (sid) => ({ ok: true, sessionId: sid, events: state.runEventsMap[sid] || [], lastSeq: 0 }),
        compact: async () => ({
          ok: true,
          compacted: true,
          beforeTokens: 20000,
          afterTokens: 4000,
          messages: [{ role: 'user', content: 'summary' }],
        }),
        modelMeta: async (cfg) => ({
          ok: true,
          model: cfg.model,
          protocol: cfg.protocol || 'auto',
          contextWindow: Number(cfg?.modelSettings?.[cfg.model]?.contextWindow || cfg?.customContextWindow || 128000),
          supportsReasoning: false,
          supportedEfforts: [],
          contextLengths: [64000, 128000, 200000, 1000000],
        }),
        onEvent: cb => { state.onStandardEvent = cb; },
        sessions: {
          list: async root => {
            state.listCalls.push(root);
            return { ok: true, sessions: Object.values(state.diskSessions).filter(s => !root || s.projectRoot === root) };
          },
          listAll: async () => ({ ok: true, sessions: Object.values(state.diskSessions) }),
          get: async (root, id) => {
            state.getCalls.push({ root, id });
            const s = state.diskSessions[id];
            return s ? { ok: true, session: s } : { ok: false };
          },
          save: async (root, rec) => {
            state.savedSessions.push({ root, rec });
            state.diskSessions[rec.id] = { ...rec, projectRoot: root };
            return { ok: true };
          },
          delete: async (root, id) => {
            state.deletedSessions.push({ root, id });
            delete state.diskSessions[id];
            return { ok: true };
          },
        },
      },
    },
  };

  const instrumented = panelSource.replace(
    '  return {aiAfterResult,',
    '  window.__testWaveA = { send, getConfig, setConfig, getUsageSum: () => usageSum, setUsageSum: u => { usageSum = u; }, withBackgroundView, persistSession, openAntigravityDesktopSession, beginRun, setBackgroundView: v => { backgroundView = v; }, getCurrentRun: () => currentRun, setCurrentRun: r => { currentRun = r; }, setMsgs: m => { msgs = m; }, getMsgs: () => msgs, fillCtxPop, renderUsage, contextUsageText, contextPercentInfo, renderNativeInputUI, submitRunningInput, standardRecoveredDrafts, getSessionLoadTicket: () => sessionLoadTicket, getDshSessionAccess: () => dshSessionAccess, setDshSessionAccess: a => { dshSessionAccess = a; }, handleDshEventCurrent, openAntigravitySession, loadHostSession, getStandardModelMeta: () => standardModelMetaSync(), fmtK, msgChars, msgExtraChars };\n  return {aiAfterResult,'
  );
  w.eval(instrumented);
  w.AiPanel.init();
  w.AiPanel.onProjectChange();
  w.App.showAi();
  return {
    dom,
    w,
    state,
    projectRoot,
    close: () => dom.window.close(),
  };
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok ' + name);
  } catch (err) {
    failed++;
    console.error('  FAIL ' + name + '\n    ' + (err?.stack || err));
  }
}

(async () => {
  console.log('Wave A-1 tests:');

  await test('1.12 fmtK formats M unit and guards non-finite values', async () => {
    assert.match(panelSource, /function fmtK\(n\)/);
    const fnMatch = panelSource.match(/function fmtK\(n\) \{[\s\S]*?\n  \}/);
    assert.ok(fnMatch, 'fmtK definition found');
    const fmtK = new Function(fnMatch[0] + '; return fmtK;')();
    assert.equal(fmtK(1048576), '1M');
    assert.equal(fmtK(1000000), '1M');
    assert.equal(fmtK(1500000), '1.5M');
    assert.equal(fmtK(12500), '12.5k');
    assert.equal(fmtK(500), '500');
    assert.equal(fmtK(NaN), '0');
    assert.equal(fmtK(undefined), '0');
    assert.ok(!panelSource.includes("'DSH 原生上下文 '"), 'hardcoded DSH 原生上下文 removed');
    assert.ok(panelSource.includes("nativeLabel() + ' 原生上下文 '"), 'uses nativeLabel()');
  });

  await test('1.1 getConfig overrides engine for any backgroundView.run.engine and persists parked standard run', async () => {
    const getCfgBody = panelSource.match(/function getConfig\(\) \{[\s\S]*?\n  \}/);
    assert.ok(getCfgBody, 'getConfig body found');
    assert.ok(getCfgBody[0].includes('const bgRun = backgroundView?.run;'));
    assert.ok(!getCfgBody[0].includes("backgroundView?.run.engine==='antigravity' ?"));

    const f = createFixture({ initialConfig: { engine: 'antigravity-desktop', model: 'gpt-4.1' } });
    try {
      await tick();
      const bgEl = f.w.document.createElement('div');
      const record = {
        run: { engine: 'standard', config: { model: 'gpt-4.1', customContextWindow: 200000 }, identity: { sessionId: 's-bg-std', rootId: f.projectRoot }, pageId: 'project', status: 'active' },
        scope: 'myide-ai-sessions:' + f.projectRoot,
        view: {
          msgsEl: bgEl,
          msgs: [{ role: 'user', content: 'bg msg', _text: 'bg msg' }, { role: 'assistant', content: 'bg reply' }],
          busy: true,
          currentRun: null,
          curSessionId: 's-bg-std',
          dshSessionAccess: null,
          lastUserAt: 0,
          uiSeq: 1,
          usageSum: { in: 120, out: 30, cacheHit: 0, cacheMiss: 120, stdUsed: 120, stdSize: 200000 },
          curStream: null,
          curText: '',
        },
      };
      f.w.__testWaveA.withBackgroundView(record, () => {
        assert.equal(f.w.__testWaveA.getConfig().engine, 'standard');
        assert.equal(f.w.__testWaveA.getConfig().customContextWindow, 200000);
        f.w.__testWaveA.persistSession();
      });
      assert.equal(f.state.savedSessions.length, 1, 'parked standard run must not be dropped by foreground antigravity-desktop');
      assert.equal(f.state.savedSessions[0].rec.id, 's-bg-std');
      assert.equal(f.state.savedSessions[0].rec.nativeSessionId, undefined);
      assert.equal(f.state.savedSessions[0].rec.hostId, undefined);
    } finally {
      f.close();
    }
  });

  await test('1.2 bookshelf :reader: key never saves/lists/gets/deletes standard disk store', async () => {
    const f = createFixture({
      spaceMode: 'bookshelf',
      bookId: 'book-42',
      initialConfig: { engine: 'standard' },
    });
    try {
      await tick();
      await tick();
      assert.equal(f.state.listCalls.length, 0, 'reader mode must not call standard.sessions.list');
      assert.equal(f.state.getCalls.length, 0, 'reader mode must not call standard.sessions.get');
      const input = f.w.document.getElementById('ai-input');
      input.value = 'reader question';
      input.dispatchEvent(new f.w.Event('input'));
      f.w.document.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      f.state.onStandardEvent({ type: 'turn_start', sessionId: f.state.runs[0].sessionId, runId: 'run_1', turnId: 't1', prompt: 'reader question' });
      f.state.onStandardEvent({ type: 'text_delta', sessionId: f.state.runs[0].sessionId, runId: 'run_1', turnId: 't1', delta: 'reader answer' });
      f.state.onStandardEvent({ type: 'turn_complete', sessionId: f.state.runs[0].sessionId, runId: 'run_1', turnId: 't1' });
      f.state.onStandardEvent({ type: 'run_end', sessionId: f.state.runs[0].sessionId, runId: 'run_1', turnId: 't1', status: 'done' });
      await tick();
      assert.equal(f.state.savedSessions.length, 0, 'reader mode must not save :reader: key to disk store');
      const readerKeys = [];
      for (let i = 0; i < f.w.localStorage.length; i++) {
        const k = f.w.localStorage.key(i);
        if (k && k.includes(':reader:')) readerKeys.push(k);
      }
      assert.ok(readerKeys.length > 0, 'persisted under :reader: localStorage key');
    } finally {
      f.close();
    }
  });

  await test('1.3 foreground usage_update calls renderUsage()', async () => {
    const match = panelSource.match(/if\(update\.sessionUpdate==='usage_update'[\s\S]*?\}/);
    assert.ok(match, 'usage_update branch found');
    assert.ok(match[0].includes('renderUsage()'), 'usage_update calls renderUsage()');
  });

  await test('1.4 msgChars counts timeline/attachments/tool_calls without double-counting mirrored text; fillCtxPop excludes unsent files when native', async () => {
    assert.ok(panelSource.includes('function timelinePartChars(part)'));
    assert.ok(panelSource.includes('function msgExtraChars(m)'));
    assert.ok(panelSource.includes("nm: '系统指令与工具定义'"));
    assert.ok(panelSource.includes("nm: '工具与思考记录'"));
    assert.ok(panelSource.includes('const knownTok = historyTok + extraTok + (info.native ? 0 : fileTok);'));

    const fnMatch = panelSource.match(/function safeJsonLen\(v\)[\s\S]*?\n  function fmtK\(n\)/);
    assert.ok(fnMatch, 'msgChars helpers extracted');
    const code = fnMatch[0].replace(/\n  function fmtK\(n\)$/, '') + '\nreturn { msgChars, msgExtraChars, timelinePartChars };';
    const { msgChars, msgExtraChars } = new Function(code)();

    const mirrored = {
      role: 'assistant',
      content: 'hello world',
      _dshTimeline: [
        { kind: 'text', text: 'hello world' },
        { kind: 'thought', text: 'thinking...' },
        { kind: 'tool', call: { args: { path: 'a.js' } }, output: 'x'.repeat(1000) },
      ],
    };
    assert.equal(msgExtraChars(mirrored), 'thinking...'.length + JSON.stringify({ path: 'a.js' }).length + 1000);
    assert.equal(msgChars(mirrored), 'hello world'.length + msgExtraChars(mirrored));

    const multiText = {
      role: 'assistant',
      content: 'part2',
      _dshTimeline: [
        { kind: 'text', text: 'part1' },
        { kind: 'text', text: 'part2' },
        { kind: 'edit', diffSummary: 'diff', beforeText: 'abc', afterText: 'abcdef' },
        { kind: 'plan', plan: [{ text: 'step 1' }] },
      ],
      _dshAttachments: [{ path: 'f.txt', content: 'attach123' }],
      tool_calls: [{ id: 'tc1', function: { name: 'read_file', arguments: '{}' } }],
    };
    const expected = 'part1'.length + 'part2'.length
      + 'diff'.length + 'abc'.length + 'abcdef'.length
      + JSON.stringify([{ text: 'step 1' }]).length
      + 'attach123'.length
      + JSON.stringify(multiText.tool_calls).length;
    assert.equal(msgChars(multiText), expected);

    const multimodal = {
      role: 'user',
      content: [{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: 'data:...' } }],
    };
    assert.equal(msgChars(multimodal), 4 + 2560);
  });

  await test('1.5 hasDsh guarded by nativeEngine() and stdWindow computed before hasStd', async () => {
    const f = createFixture({
      initialConfig: { engine: 'standard', model: 'gpt-4.1' },
      initialStorage: {
        'myide-ai-sessions:C:/work/wave-a-proj:active': 's-stale',
        'myide-ai-sessions:C:/work/wave-a-proj': [{
          id: 's-stale',
          title: 'stale',
          ts: Date.now(),
          msgs: [{ role: 'user', content: 'hi', _text: 'hi' }],
          usage: { in: 100, out: 50, cacheHit: 0, cacheMiss: 100, dshUsed: 90000, dshSize: 100000 },
        }],
      },
    });
    try {
      await tick();
      const pct = f.w.document.querySelector('#ai-context-details .ai-ctx-ring-pct')?.textContent || '';
      assert.notEqual(pct, '90%', 'stale dshUsed/dshSize must not hijack standard engine context ring');
      assert.ok(panelSource.includes("const hasDsh = nativeEngine() && Number.isFinite(usageSum.dshUsed)"));
      assert.ok(!panelSource.includes('usageSum.stdSize = null;'));
    } finally {
      f.close();
    }
  });

  await test('1.6 addUsage keys _roundUsage by turnId:round, removes dead previewTotal, and avoids reattach double-count', async () => {
    assert.ok(!panelSource.includes('previewTotal'), 'dead previewTotal removed from ai-panel.js');
    assert.ok(panelSource.includes("String(roundMeta.turnId || roundMeta.run.standardTurnId || '') + ':' + roundMeta.round"));
    assert.ok(panelSource.includes('stdRunUsage: { runId: currentRun.standardRunId, ...currentRun._runUsage }'));

    const f = createFixture({
      initialConfig: { engine: 'standard', model: 'gpt-4.1' },
    });
    try {
      await tick();
      const input = f.w.document.getElementById('ai-input');
      input.value = 'multi turn';
      input.dispatchEvent(new f.w.Event('input'));
      f.w.document.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      const sid = f.state.runs[0].sessionId;
      // Turn 1 round 1
      f.state.onStandardEvent({ type: 'run_start', sessionId: sid, runId: 'run_1', turnId: 'turn_1' });
      f.state.onStandardEvent({ type: 'turn_start', sessionId: sid, runId: 'run_1', turnId: 'turn_1', prompt: 'multi turn' });
      f.state.onStandardEvent({ type: 'round_start', sessionId: sid, runId: 'run_1', turnId: 'turn_1', round: 1 });
      f.state.onStandardEvent({ type: 'usage', sessionId: sid, runId: 'run_1', turnId: 'turn_1', round: 1, usage: { promptTokens: 1000, completionTokens: 100 }, contextWindow: 128000 });
      // Turn 2 round 1 (same round number, different turnId!)
      f.state.onStandardEvent({ type: 'turn_start', sessionId: sid, runId: 'run_1', turnId: 'turn_2', prompt: 'next' });
      f.state.onStandardEvent({ type: 'round_start', sessionId: sid, runId: 'run_1', turnId: 'turn_2', round: 1 });
      f.state.onStandardEvent({ type: 'usage', sessionId: sid, runId: 'run_1', turnId: 'turn_2', round: 1, usage: { promptTokens: 1500, completionTokens: 200 }, contextWindow: 128000 });
      f.state.onStandardEvent({ type: 'turn_complete', sessionId: sid, runId: 'run_1', turnId: 'turn_2' });
      f.state.onStandardEvent({ type: 'run_end', sessionId: sid, runId: 'run_1', turnId: 'turn_2', status: 'done' });
      await tick();

      const saved = JSON.parse(f.w.localStorage.getItem('myide-ai-sessions:' + f.projectRoot) || '[]');
      const rec = saved.find(x => x.id === sid);
      assert.ok(rec, 'session persisted');
      assert.equal(rec.usage.in, 2500, 'turn_1:1 and turn_2:1 must not collide');
      assert.equal(rec.usage.out, 300, 'completion tokens summed across turns');
      assert.equal(rec.usage.stdUsed, 1500, 'stdUsed tracks latest promptTokens');
      assert.equal(rec.stdRunUsage?.runId, 'run_1');
      assert.equal(rec.stdRunUsage?.in, 2500);
    } finally {
      f.close();
    }
  });

  await test('1.6b hydrateStandardSessionsAndReattach does not double-count persisted stdRunUsage', async () => {
    const root = 'C:/work/wave-a-proj';
    const f = createFixture({
      initialConfig: { engine: 'standard', model: 'gpt-4.1' },
      initialStorage: {
        ['myide-ai-sessions:' + root + ':active']: 's-reattach',
        ['myide-ai-sessions:' + root]: [{
          id: 's-reattach',
          title: 'reattach',
          ts: Date.now(),
          msgs: [{ role: 'user', content: 'go', _text: 'go' }],
          usage: { in: 3000, out: 400, cacheHit: 0, cacheMiss: 3000, stdUsed: 2000, stdSize: 128000 },
          stdRunUsage: { runId: 'run_live', in: 1000, out: 100, cacheHit: 0, cacheMiss: 1000 },
        }],
      },
      diskSessions: {
        's-reattach': {
          id: 's-reattach',
          projectRoot: root,
          title: 'reattach',
          ts: Date.now(),
          msgs: [{ role: 'user', content: 'go', _text: 'go' }],
          usage: { in: 3000, out: 400, cacheHit: 0, cacheMiss: 3000, stdUsed: 2000, stdSize: 128000 },
          stdRunUsage: { runId: 'run_live', in: 1000, out: 100, cacheHit: 0, cacheMiss: 1000 },
        },
      },
      liveRuns: [{ sessionId: 's-reattach', runId: 'run_live', turnId: 't2', status: 'running', round: 1 }],
      runEventsMap: {
        's-reattach': [
          { type: 'turn_start', sessionId: 's-reattach', runId: 'run_live', turnId: 't2', prompt: 'go' },
          { type: 'round_start', sessionId: 's-reattach', runId: 'run_live', turnId: 't2', round: 1 },
          { type: 'usage', sessionId: 's-reattach', runId: 'run_live', turnId: 't2', round: 1, usage: { promptTokens: 1000, completionTokens: 100 }, contextWindow: 128000 },
        ],
      },
    });
    try {
      await until(() => !!f.w.__testWaveA.getCurrentRun()?.standardRuntime);
      await tick();
      const usage = f.w.__testWaveA.getUsageSum();
      assert.equal(usage.in, 3000, 'must preserve prior 2k + live 1k = 3000 (not 4000)');
      assert.equal(usage.out, 400, 'must preserve prior 300 + live 100 = 400 (not 500)');
    } finally {
      f.close();
    }
  });

  await test('1.7 openAntigravitySession and loadHostSession preserve usageSum', async () => {
    const agyOpenMatch = panelSource.match(/async function openAntigravitySession[\s\S]*?renderUsage\(\);refreshHistInPlace\(\);/);
    assert.ok(agyOpenMatch, 'openAntigravitySession found');
    assert.ok(agyOpenMatch[0].includes('isSameReload'), 'preserves live usage on forceReload');
    assert.ok(agyOpenMatch[0].includes('usage:{...usageSum}'), 'saves usage back');

    const loadHostMatch = panelSource.match(/async function loadHostSession[\s\S]*?MI\.log\?\.?\('INFO', 'ai\.dsh'/);
    assert.ok(loadHostMatch, 'loadHostSession found');
    assert.ok(loadHostMatch[0].includes('...(prev?.usage || {})'), 'restores prev.usage in loadHostSession');
  });

  await test('1.7b openAntigravitySession forceReload switching from Session A to B does not inherit A dshUsed/dshSize', async () => {
    const root = 'C:/work/wave-a-proj';
    const f = createFixture({
      initialConfig: { engine: 'antigravity' },
      initialStorage: {
        ['myide-ai-sessions:' + root + ':antigravity:active']: 'agy-a',
        ['myide-ai-sessions:' + root + ':antigravity']: [
          { id: 'agy-a', nativeSessionId: 'native-a', title: 'Session A', ts: Date.now(), msgs: [{ role: 'user', content: 'A', _text: 'A' }], usage: { in: 10, out: 5, cacheHit: 0, cacheMiss: 10, dshUsed: 55000, dshSize: 100000 } },
          { id: 'agy-b', nativeSessionId: 'native-b', title: 'Session B', ts: Date.now() - 1000, msgs: [{ role: 'user', content: 'B', _text: 'B' }], usage: { in: 20, out: 8, cacheHit: 0, cacheMiss: 20 } },
        ],
      },
    });
    try {
      await tick();
      f.state.agyHistoryResp = {
        ok: true,
        nativeSessionId: 'native-b',
        rootDir: root,
        messages: [{ role: 'user', content: 'B', _text: 'B' }, { role: 'assistant', content: 'reply B' }],
      };
      f.w.__testWaveA.setUsageSum({ in: 10, out: 5, cacheHit: 0, cacheMiss: 10, dshUsed: 55000, dshSize: 100000 });
      await f.w.__testWaveA.openAntigravitySession({ id: 'agy-b', nativeSessionId: 'native-b', rootDir: root, forceReload: true }, false);
      const usageB = f.w.__testWaveA.getUsageSum();
      assert.equal(usageB.dshUsed, undefined, 'Session B must not inherit Session A dshUsed on forceReload');
      assert.equal(usageB.dshSize, undefined, 'Session B must not inherit Session A dshSize on forceReload');
      assert.equal(usageB.in, 20, 'Session B keeps its own saved usage.in');
    } finally {
      f.close();
    }
  });

  await test('1.8 openAntigravityDesktopSession resets usageSum and calls renderUsage; handleAntigravityDesktopEvent calls renderUsage', async () => {
    const f = createFixture({
      initialConfig: { engine: 'antigravity-desktop' },
    });
    try {
      await tick();
      await tick();
      assert.match(panelSource, /usageSum = \{ in: 0, out: 0, cacheHit: 0, cacheMiss: 0 \};\r?\n    msgs = agyDesktopEntriesToMsgs\(res\);/);
      await f.w.__testWaveA.openAntigravityDesktopSession({ id: 'agyd:desk-1', nativeSessionId: 'desk-1' }, false);
      await tick();
      const pct1 = f.w.document.querySelector('#ai-context-details .ai-ctx-ring-pct')?.textContent || '';
      assert.ok(pct1 && pct1 !== '0%', 'desktop session open should call renderUsage() and show non-zero usage, got: ' + pct1);
      f.state.onDesktopEvent({
        type: 'transcript',
        conversationId: 'desk-1',
        data: {
          ok: true,
          running: false,
          title: 'Desktop Chat',
          entries: [
            { kind: 'message', role: 'user', text: 'hello desktop' },
            { kind: 'message', role: 'assistant', text: 'B'.repeat(32000) },
          ],
          artifacts: [],
        },
      });
      await tick();
      const pct2 = f.w.document.querySelector('#ai-context-details .ai-ctx-ring-pct')?.textContent || '';
      assert.notEqual(pct2, pct1, 'transcript event should call renderUsage() and update ring pct');
      const fnStart = panelSource.indexOf('function handleAntigravityDesktopEvent(payload)');
      const fnSlice = panelSource.slice(fnStart, panelSource.indexOf("if (payload.type === 'hook'", fnStart));
      assert.ok(fnSlice.includes('renderUsage();'), 'handleAntigravityDesktopEvent calls renderUsage()');
    } finally {
      f.close();
    }
  });

  await test('1.11 compact button hidden for native engines; compressHistory calls persistSession; compact_end sets stdSize', async () => {
    assert.ok(panelSource.includes('const showCompact = isStandardEngine() && msgs.length > 0;'));
    const fallbackMatch = panelSource.match(/compressHistory\(\);\s*persistSession\(\);/);
    assert.ok(fallbackMatch, 'compressHistory calls persistSession()');
    const compactEndMatch = panelSource.match(/if \(ev\.type === 'compact_end'\) \{[\s\S]*?\n    \}/);
    assert.ok(compactEndMatch && compactEndMatch[0].includes('if (!usageSum.stdSize)'), 'compact_end populates stdSize');

    const f = createFixture({
      initialConfig: { engine: 'dsh' },
      initialStorage: {
        'myide-ai-sessions:C:/work/wave-a-proj:dsh:active': 's-dsh',
        'myide-ai-sessions:C:/work/wave-a-proj:dsh': [{
          id: 's-dsh',
          hostId: 'host-1',
          title: 'dsh chat',
          ts: Date.now(),
          msgs: [{ role: 'user', content: 'hi', _text: 'hi' }],
        }],
      },
    });
    try {
      await until(() => f.w.document.getElementById('ai-context-details'));
      f.w.document.getElementById('ai-context-details').click();
      await tick();
      assert.equal(f.w.document.getElementById('cb-compact'), null, 'compact button must be hidden on native engine');
    } finally {
      f.close();
    }
  });

  await test('1.13 setConfig refreshes usageSum.stdSize when model/customContextWindow/modelSettings changes', async () => {
    const f = createFixture({ initialConfig: { engine: 'standard', model: 'gpt-4.1' } });
    try {
      await tick();
      f.w.__testWaveA.setUsageSum({ in: 100, out: 20, cacheHit: 0, cacheMiss: 100, stdUsed: 100, stdSize: 64000 });
      await f.w.__testWaveA.setConfig({ customContextWindow: 200000 });
      assert.equal(f.w.__testWaveA.getUsageSum().stdSize, 200000, 'customContextWindow updates stdSize');
      await f.w.__testWaveA.setConfig({ modelSettings: { 'gpt-4.1': { contextWindow: 1000000 } } });
      assert.equal(f.w.__testWaveA.getUsageSum().stdSize, 1000000, 'modelSettings.contextWindow updates stdSize');
    } finally {
      f.close();
    }
  });

  await test('2.1 beginRun supports backgroundRecord without touching foreground DOM/ticket/timer', async () => {
    const f = createFixture({ initialConfig: { engine: 'antigravity-desktop' } });
    try {
      await tick();
      const ticketBefore = f.w.__testWaveA.getSessionLoadTicket();
      const stopEl = f.w.document.getElementById('ai-stop');
      stopEl?.classList.add('hidden');
      const runStateEl = f.w.document.getElementById('ai-runstate');
      runStateEl?.removeAttribute('data-native-phase');
      const bgRecord = {
        run: { engine: 'standard', identity: { rootId: 'C:/other/root' }, pageId: 'project', status: 'active' },
        scope: 'myide-ai-sessions:C:/other/root',
        view: {
          msgsEl: f.w.document.createElement('div'),
          msgs: [],
          busy: false,
          currentRun: null,
          curSessionId: 's-bg-run',
          dshSessionAccess: null,
          lastUserAt: null,
          uiSeq: 0,
          usageSum: { in: 0, out: 0, cacheHit: 0, cacheMiss: 0 },
          curStream: null,
          curText: '',
        },
      };
      let bgRun = null;
      f.w.__testWaveA.withBackgroundView(bgRecord, () => {
        bgRun = f.w.__testWaveA.beginRun({ backgroundRecord: bgRecord });
      });
      assert.equal(bgRun.engine, 'standard', 'inherits engine from backgroundRecord');
      assert.equal(bgRun.identity.rootId, 'C:/other/root', 'inherits rootId from backgroundRecord');
      assert.equal(bgRun.notice.timer, null, 'does not start 1s timer while backgrounded');
      assert.equal(f.w.__testWaveA.getSessionLoadTicket(), ticketBefore, 'does not bump foreground sessionLoadTicket');
      assert.equal(stopEl?.classList.contains('hidden'), true, 'does not reveal foreground #ai-stop');
      assert.equal(runStateEl?.hasAttribute('data-native-phase'), false, 'does not mutate foreground #ai-runstate dataset');
    } finally {
      f.close();
    }
  });

  await test('2.2 renderNativeInputUI guards backgroundView BEFORE flushRecoveredStandardDraft()', async () => {
    const m = panelSource.match(/function renderNativeInputUI\(b = busy\)\{[\s\S]{0,220}/);
    assert.ok(m, 'renderNativeInputUI found');
    const bgIdx = m[0].indexOf('if(backgroundView)return;');
    const flushIdx = m[0].indexOf('flushRecoveredStandardDraft()');
    assert.ok(bgIdx > 0 && flushIdx > bgIdx, 'backgroundView guard must come before flushRecoveredStandardDraft()');

    const f = createFixture({ initialConfig: { engine: 'standard' } });
    try {
      await tick();
      const input = f.w.document.getElementById('ai-input');
      input.value = '';
      const key = 'standard:' + f.projectRoot + ':new';
      f.w.__testWaveA.standardRecoveredDrafts.set(key, { text: 'recovered text', images: [], files: [] });
      const bgEl = f.w.document.createElement('div');
      const rec = { run: { engine: 'standard' }, view: { msgsEl: bgEl, msgs: [], busy: false, currentRun: null, curSessionId: null, dshSessionAccess: null, lastUserAt: null, uiSeq: 0, usageSum: { in: 0, out: 0, cacheHit: 0, cacheMiss: 0 }, curStream: null, curText: '' } };
      f.w.__testWaveA.withBackgroundView(rec, () => {
        f.w.__testWaveA.renderNativeInputUI(false);
      });
      assert.equal(f.w.__testWaveA.standardRecoveredDrafts.size, 1, 'must not flush recovered draft while backgrounded');
    } finally {
      f.close();
    }
  });

  await test('2.3 submitRunningInput snapshots currentRun before await and checks runIsCurrent(run)', async () => {
    const fnIdx = panelSource.indexOf('async function submitRunningInput(mode=');
    const slice = panelSource.slice(fnIdx, fnIdx + 1800);
    assert.ok(slice.includes('const run = currentRun;'), 'snapshots run');
    assert.ok(slice.includes('await fn(run.identity.sessionId, payload)'), 'uses snapshotted run.identity.sessionId');
    assert.ok(slice.includes('if (mode === \'steer\' && runIsCurrent(run)) setRunState(run,'), 'guards setRunState with runIsCurrent(run)');
    assert.ok(!slice.includes('currentRun.standardQueue'), 'does not mutate stale currentRun.standardQueue');
    assert.ok(!slice.includes('currentRun.standardSteers'), 'does not mutate stale currentRun.standardSteers');

    const f = createFixture({ initialConfig: { engine: 'standard' } });
    try {
      await tick();
      let resolveSteer;
      f.state.steerGate = { promise: new Promise(r => { resolveSteer = r; }) };
      const run1 = f.w.__testWaveA.beginRun();
      run1.standardRuntime = true;
      run1.standardQueue = [];
      run1.standardSteers = [];
      const run2 = { identity: { sessionId: 'other', rootId: f.projectRoot, requestId: 'r2', generation: 99 }, engine: 'standard', standardRuntime: true, status: 'active', standardQueue: [], standardSteers: [], notice: { element: f.w.document.getElementById('ai-runstate'), textEl: f.w.document.querySelector('#ai-runstate .ai-run-text') } };
      const input = f.w.document.getElementById('ai-input');
      input.value = 'steer this';
      const p = f.w.__testWaveA.submitRunningInput('steer');
      await tick();
      f.w.__testWaveA.setCurrentRun(run2);
      resolveSteer();
      await p;
      assert.equal(run1.standardSteers.length, 1, 'steer attaches to snapshotted run1');
      assert.equal(run2.standardSteers.length, 0, 'steer does not leak onto replacement run2');
      if (run1.notice?.timer) clearInterval(run1.notice.timer);
    } finally {
      f.close();
    }
  });

  await test('2.4 send({ directDraft }) allows attachment-only drafts', async () => {
    assert.ok(panelSource.includes('if (directDraft ? (!text && !(directDraft.imgs?.length) && !(directDraft.attachments?.length)) : !hasInputDraft(text)) return;'));
    const f = createFixture({ initialConfig: { engine: 'standard' } });
    try {
      await tick();
      await f.w.__testWaveA.send({
        directDraft: {
          text: '',
          imgs: [],
          attachments: [{ path: 'notes.md', kind: 'file', content: 'attachment body' }],
        },
      });
      await until(() => f.state.runs.length === 1);
      assert.equal(f.state.runs.length, 1, 'attachment-only directDraft must dispatch a run');
    } finally {
      f.close();
    }
  });

  console.log(`\nWave A-1 summary: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
