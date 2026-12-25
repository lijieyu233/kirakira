'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');
const { marked } = require('marked');

const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
const panelSource = fs.readFileSync(path.join(__dirname, '../renderer/ai-panel.js'), 'utf8');
const stylesSource = fs.readFileSync(path.join(__dirname, '../renderer/styles.css'), 'utf8');

const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(fn, timeout = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 5));
  }
  throw new Error('等待条件超时');
}

function createFixture({ initialConfig = {}, initialStorage = {}, spaceMode = 'dev', filesList = [] } = {}) {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'http://localhost',
  });
  const w = dom.window;
  const projectRoot = 'C:/work/wave-b-proj';
  w.marked = marked;

  const state = {
    toasts: [],
    currentSpace: spaceMode,
    filesList: filesList.slice(),
    listAllGate: null,
    dshQueueUpdateImpl: null,
    agyInputImpl: null,
    dshQuestionResultImpl: null,
    dshPermissionResultImpl: null,
    standardGetImpl: null,
    dshHostControlImpl: null,
    sentChats: [],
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
        return { id: 'reader', name: '阅读空间', projectContext: false, bookId: 'b1' };
      }
      return { id: 'project', name: '项目', projectContext: true };
    },
    getSpaceMode() { return state.currentSpace; },
    getTool() { return state.currentSpace === 'bookshelf' ? 'reader' : 'project'; },
    showTool() {},
    hideSideTool() {},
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
    clip: { readText: async () => '' },
    fs: {
      readFile: async () => ({ content: 'hello file' }),
      readDir: async () => [],
      listAll: async () => {
        if (state.listAllGate) await state.listAllGate.promise;
        return { files: state.filesList };
      },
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
      chat: async (cfg, msgs, tools, ctx) => { state.sentChats.push({ cfg, msgs, tools, ctx }); return { ok: true, text: 'ok', complete: true, status: 'completed', finishReason: 'stop', context: ctx }; },
      finish: async () => ({ ok: true }),
      abort: async () => ({ ok: true }),
      dshOptions: async () => ({ ok: true, configOptions: [] }),
      dshCatalog: async () => ({ ok: true, sessions: [] }),
      dshHistory: async () => ({ ok: true, turns: [] }),
      dshBind: async () => ({ ok: true, canContinue: true }),
      dshWatch: async () => ({ ok: true }),
      dshStopWatch: async () => ({ ok: true }),
      dshStart: async () => ({ ok: true }),
      dshSync: async () => ({ ok: true, connected: true, running: true, runId: 'run-host' }),
      dshHostControl: async (...args) => state.dshHostControlImpl ? state.dshHostControlImpl(...args) : { ok: true },
      dshQueueUpdate: async (...args) => state.dshQueueUpdateImpl ? state.dshQueueUpdateImpl(...args) : { ok: true, accepted: true, queue: { items: [], paused: false } },
      dshQuestionResult: async (...args) => state.dshQuestionResultImpl ? state.dshQuestionResultImpl(...args) : { ok: true },
      dshPermissionResult: async (...args) => state.dshPermissionResultImpl ? state.dshPermissionResultImpl(...args) : { ok: true },
      onDshEvent() {},
      onDshWatchEvent() {},
      codexCatalog: async () => ({ ok: true, items: [], threads: [] }),
      codexOptions: async () => ({ ok: true, configOptions: [] }),
      antigravityCatalog: async () => ({ ok: true, items: [], projects: [] }),
      antigravityOptions: async () => ({ ok: true, configOptions: [] }),
      antigravityHistory: async () => ({ ok: true, nativeSessionId: 'agy-1', rootDir: projectRoot, messages: [] }),
      antigravityQueue: async () => ({ ok: true, queue: { items: [], paused: false } }),
      antigravityInput: async (...args) => state.agyInputImpl ? state.agyInputImpl(...args) : { ok: true, queue: { items: [], paused: false } },
      antigravityQuestionResult: async () => ({ ok: true }),
      onAntigravityEvent() {},
      onAntigravityDesktopEvent() {},
      standard: {
        run: async params => ({ ok: true, sessionId: params.sessionId, runId: 'run_1', turnId: 'turn_1', status: 'running' }),
        abort: async () => ({ ok: true }),
        runs: async () => [],
        runEvents: async () => ({ ok: true, events: [], lastSeq: 0 }),
        modelMeta: async () => ({ ok: true, model: 'gpt-4.1', contextWindow: 128000, supportsReasoning: false, supportedEfforts: [], contextLengths: [128000] }),
        onEvent() {},
        sessions: {
          list: async () => ({ ok: true, sessions: [] }),
          listAll: async () => ({ ok: true, sessions: [] }),
          get: async (root, id) => state.standardGetImpl ? state.standardGetImpl(root, id) : { ok: false },
          save: async () => ({ ok: true }),
          delete: async () => ({ ok: true }),
        },
      },
    },
  };

  const instrumented = panelSource.replace(
    '  return {aiAfterResult,',
    `  window.__testWaveB = {
      ensureMentionList,
      openMention,
      onInputMention,
      onKeydownMention,
      getMentionState: () => mentionState,
      onInputSlash,
      onKeydownSlash,
      getSlashState: () => slashState,
      standardTodos,
      standardTodoKey,
      makeAntigravityQuestionCard,
      sendDshQueueNow,
      dshRecoveredDrafts,
      getDshPendingSendNow: () => dshPendingSendNow,
      setDshPendingSendNow: v => { dshPendingSendNow = v; },
      sendAntigravityQueueNow,
      getAgyPendingSendNow: () => agyPendingSendNow,
      setAgyPendingSendNow: v => { agyPendingSendNow = v; },
      antigravityStates,
      antigravityQueues,
      antigravityStateKey,
      setDshSessionAccess: a => { dshSessionAccess = a; },
      getCurSessionId: () => curSessionId,
      setCurSessionId: id => { curSessionId = id; },
      beginRun,
      endRun,
      handleDshEventCurrent,
      renderMd,
      renderStandardPlanCard,
      renderCompactDivider,
      switchSessionDraft,
      setPendingImages: arr => { pendingImages = arr; },
      getPendingImages: () => pendingImages,
      setCtxFiles: arr => { ctxFiles = arr; },
      getCtxFiles: () => ctxFiles,
      renderNativeInputUI,
      setConversationRoot: r => { conversationRoot = r; },
      getConversationRoot: () => conversationRoot,
      openStandardSession,
      parkDshRun,
      getBackgroundRuns: () => backgroundRuns,
      deleteHistoryRecords,
      setMsgs: m => { msgs = m; },
      getMsgs: () => msgs,
      setUsageSum: u => { usageSum = u; },
      getUsageSum: () => usageSum,
      setDshWatch: w => { dshWatch = w; },
      getDshWatchGeneration: () => dshWatchGeneration,
      inputViewKey,
      sessionDrafts,
    };
  return {aiAfterResult,`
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
  console.log('Wave B tests:');

  await test('2.10 @ multi-level subdirectory inclusion (a/b/c/d.js -> a, a/b, a/b/c)', async () => {
    const root = 'C:/work/wave-b-proj';
    const f = createFixture({
      filesList: [
        root + '/a/b/c/d.js',
        root + '/pkg.json',
      ],
    });
    try {
      await tick();
      const list = await f.w.__testWaveB.ensureMentionList();
      const dirs = Array.from(list.filter(x => x.isDir).map(x => x.rel)).sort();
      assert.deepEqual(dirs, ['a', 'a/b', 'a/b/c']);
    } finally {
      f.close();
    }
  });

  await test('2.11 @ non-project page filtering & stale activeMentionToken cancellation', async () => {
    const f = createFixture({ spaceMode: 'bookshelf' });
    try {
      await tick();
      const input = f.w.document.getElementById('ai-input');
      input.value = '@剪';
      input.setSelectionRange(2, 2);
      await f.w.__testWaveB.openMention({ query: '剪', start: 0 });
      const st = f.w.__testWaveB.getMentionState();
      assert.ok(st && Array.isArray(st.all) && st.all.length > 0, 'mentionState stores all list');
      input.value = '@';
      input.setSelectionRange(1, 1);
      f.w.__testWaveB.onInputMention();
      assert.ok(f.w.__testWaveB.getMentionState().items.length >= st.items.length, 'clearing query restores non-project specials from mentionState.all');
    } finally {
      f.close();
    }

    const f2 = createFixture({ filesList: ['C:/work/wave-b-proj/alpha.js', 'C:/work/wave-b-proj/beta.js'] });
    try {
      await tick();
      let resolveList;
      f2.state.listAllGate = { promise: new Promise(r => { resolveList = r; }) };
      const input = f2.w.document.getElementById('ai-input');
      input.value = '@alp';
      input.setSelectionRange(4, 4);
      const p = f2.w.__testWaveB.openMention({ query: 'alp', start: 0 });
      input.value = 'no mention anymore';
      input.setSelectionRange(18, 18);
      resolveList();
      await p;
      assert.equal(f2.w.__testWaveB.getMentionState(), null, 'stale async openMention must cancel when activeMentionToken is gone');

      // Also verify re-querying uses latest.query
      f2.state.listAllGate = null;
      let resolveList2;
      f2.state.listAllGate = { promise: new Promise(r => { resolveList2 = r; }) };
      input.value = '@alp';
      input.setSelectionRange(4, 4);
      const p2 = f2.w.__testWaveB.openMention({ query: 'alp', start: 0 });
      input.value = '@bet';
      input.setSelectionRange(4, 4);
      resolveList2();
      await p2;
      const items = f2.w.__testWaveB.getMentionState()?.items || [];
      assert.deepEqual(Array.from(items.filter(x => !x.special).map(x => x.name)), ['beta.js']);
    } finally {
      f2.close();
    }
  });

  await test('2.12 @ and / 0-match Enter does NOT swallow event and does NOT set sel = -1', async () => {
    const f = createFixture({ filesList: ['C:/work/wave-b-proj/alpha.js'] });
    try {
      await tick();
      const input = f.w.document.getElementById('ai-input');
      input.value = '@zzzzz';
      input.setSelectionRange(6, 6);
      await f.w.__testWaveB.openMention({ query: 'zzzzz', start: 0 });
      assert.equal(f.w.__testWaveB.getMentionState().items.length, 0);

      let prevented = false;
      const mkEvent = key => ({ key, shiftKey: false, preventDefault() { prevented = true; } });
      assert.equal(f.w.__testWaveB.onKeydownMention(mkEvent('ArrowDown')), false);
      assert.equal(f.w.__testWaveB.getMentionState().sel, 0, 'mention sel must not become -1');
      assert.equal(f.w.__testWaveB.onKeydownMention(mkEvent('Enter')), false, '0-match Enter must not swallow');
      assert.equal(prevented, false);
      assert.equal(f.w.__testWaveB.getMentionState(), null, '0-match Enter closes popup');

      // Slash 0-match
      input.value = '/zzzzz';
      input.setSelectionRange(6, 6);
      f.w.__testWaveB.onInputSlash(); // open with matches first if needed
      input.value = '/';
      input.setSelectionRange(1, 1);
      f.w.__testWaveB.onInputSlash();
      assert.ok(f.w.__testWaveB.getSlashState()?.items.length > 0);
      input.value = '/zzzzz';
      input.setSelectionRange(6, 6);
      f.w.__testWaveB.onInputSlash();
      assert.equal(f.w.__testWaveB.getSlashState().items.length, 0);

      prevented = false;
      assert.equal(f.w.__testWaveB.onKeydownSlash(mkEvent('ArrowDown')), false);
      assert.equal(f.w.__testWaveB.onKeydownSlash(mkEvent('Tab')), false);
      assert.equal(f.w.__testWaveB.getSlashState().sel, 0, 'slash sel must not become -1');
      assert.equal(f.w.__testWaveB.onKeydownSlash(mkEvent('Enter')), false, 'slash 0-match Enter must not swallow');
      assert.equal(prevented, false);
      assert.equal(f.w.__testWaveB.getSlashState(), null, 'slash 0-match Enter closes popup');
    } finally {
      f.close();
    }
  });

  await test('2.13 /目标 visible using standardTodoKey()', async () => {
    const f = createFixture({ initialConfig: { engine: 'standard' } });
    try {
      await tick();
      f.w.__testWaveB.setCurSessionId('s-goal-1');
      f.w.__testWaveB.standardTodos.set(f.w.__testWaveB.standardTodoKey(), { items: [{ title: 't1', status: 'in_progress' }], collapsed: false });
      const input = f.w.document.getElementById('ai-input');
      input.value = '/目标';
      input.setSelectionRange(3, 3);
      f.w.__testWaveB.onInputSlash();
      const items = f.w.__testWaveB.getSlashState()?.items || [];
      assert.ok(items.some(it => it.cmd === '/目标'), '/目标 must be visible when standardTodos has standardTodoKey()');
    } finally {
      f.close();
    }
  });

  await test('2.8 Antigravity required choice/array + paired *_other enables submit button', async () => {
    const f = createFixture({ initialConfig: { engine: 'antigravity' } });
    try {
      await tick();
      const run = f.w.__testWaveB.beginRun();
      const card1 = f.w.__testWaveB.makeAntigravityQuestionCard({
        id: 'q1',
        context: run.identity,
        message: 'Pick one',
        schema: {
          type: 'object',
          required: ['choice'],
          properties: {
            choice: { type: 'string', oneOf: [{ const: 'a', title: 'A' }, { const: 'b', title: 'B' }] },
            choice_other: { type: 'string', title: 'Other' },
          },
        },
      }, run);
      const send1 = card1.box.querySelector('button[type="submit"]');
      assert.equal(send1.disabled, true, 'initially disabled when required choice empty');
      const other1 = card1.box.querySelector('input[data-other-for="choice_other"]');
      other1.value = 'Custom choice';
      other1.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      assert.equal(send1.disabled, false, 'enabled once paired choice_other has text');

      const card2 = f.w.__testWaveB.makeAntigravityQuestionCard({
        id: 'q2',
        context: run.identity,
        message: 'Pick many',
        schema: {
          type: 'object',
          required: ['tags'],
          properties: {
            tags: { type: 'array', minItems: 1, items: { anyOf: [{ const: 'x', title: 'X' }] } },
            tags_other: { type: 'string', title: 'Other tags' },
          },
        },
      }, run);
      const send2 = card2.box.querySelector('button[type="submit"]');
      assert.equal(send2.disabled, true, 'array initially disabled when required & minItems=1');
      const other2 = card2.box.querySelector('input[data-other-for="tags_other"]');
      other2.value = 'custom tag';
      other2.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      assert.equal(send2.disabled, false, 'array enabled once paired tags_other has text');
      if (run.notice?.timer) clearInterval(run.notice.timer);
    } finally {
      f.close();
    }
  });

  await test('2.5 DSH sendDshQueueNow recovery on session switch and host still running', async () => {
    const f = createFixture({ initialConfig: { engine: 'dsh' } });
    try {
      await tick();
      f.w.__testWaveB.setCurSessionId('s-dsh-1');
      f.w.__testWaveB.setDshSessionAccess({ sessionId: 's-dsh-1', hostId: 'h1', state: 'ready', scope: 'project' });
      f.w.__testWaveB.setDshWatch({
        watchId: 'w-switch',
        generation: f.w.__testWaveB.getDshWatchGeneration(),
        sessionId: 's-dsh-1',
        hostId: 'h1',
        rootId: f.projectRoot,
        scope: 'project',
        state: { connected: true, running: false, runId: 'r-switch' },
      });
      const origKey = f.w.__testWaveB.inputViewKey();
      f.state.dshQueueUpdateImpl = async () => {
        // Switch session while queue removal is in flight
        f.w.__testWaveB.setCurSessionId('s-dsh-2');
        f.w.__testWaveB.setDshSessionAccess({ sessionId: 's-dsh-2', hostId: 'h2', state: 'ready', scope: 'project' });
        return { ok: true, accepted: true, queue: { items: [], paused: false } };
      };
      await f.w.__testWaveB.sendDshQueueNow({ id: 'qi-1', text: 'queued msg A' });
      assert.equal(f.w.__testWaveB.getDshPendingSendNow(), null, 'clears dshPendingSendNow');
      assert.ok(f.w.__testWaveB.dshRecoveredDrafts.has(origKey), 'stashes draft for original session');
      assert.ok(f.state.toasts.some(t => t.message.includes('切回原会话')), 'toasts clearly on session switch');
      // Switch back -> renderNativeInputUI flushes draft
      f.w.__testWaveB.setCurSessionId('s-dsh-1');
      f.w.__testWaveB.setDshSessionAccess({ sessionId: 's-dsh-1', hostId: 'h1', state: 'ready', scope: 'project' });
      f.w.__testWaveB.renderNativeInputUI(false);
      assert.equal(f.w.__testWaveB.dshRecoveredDrafts.size, 0, 'flushed on return');
      assert.equal(f.w.document.getElementById('ai-input').value, 'queued msg A', 'draft restored to input');
    } finally {
      f.close();
    }

    // Host still running after stopDshHost
    const f2 = createFixture({ initialConfig: { engine: 'dsh' } });
    try {
      await tick();
      f2.w.__testWaveB.setCurSessionId('s-dsh-r');
      f2.w.__testWaveB.setDshSessionAccess({ sessionId: 's-dsh-r', hostId: 'hr', state: 'ready', scope: 'project' });
      f2.w.__testWaveB.setDshWatch({
        watchId: 'w1',
        generation: f2.w.__testWaveB.getDshWatchGeneration(),
        sessionId: 's-dsh-r',
        hostId: 'hr',
        rootId: f2.projectRoot,
        scope: 'project',
        state: { connected: true, running: true, runId: 'run-host' },
      });
      f2.state.dshHostControlImpl = async () => ({ ok: false, error: 'still busy' });
      f2.w.document.getElementById('ai-input').value = '';
      await f2.w.__testWaveB.sendDshQueueNow({ id: 'qi-2', text: 'host busy msg' });
      assert.equal(f2.w.document.getElementById('ai-input').value, 'host busy msg', 'restored when host still running');
      assert.ok(f2.state.toasts.some(t => t.message.includes('仍在运行')), 'toasts when host still running');
    } finally {
      f2.close();
    }
  });

  await test('2.6 Antigravity sendAntigravityQueueNow clears agyPendingSendNow on session switch', async () => {
    const f = createFixture({ initialConfig: { engine: 'antigravity' } });
    try {
      await tick();
      f.w.__testWaveB.setCurSessionId('agy-1');
      f.w.__testWaveB.setDshSessionAccess({ sessionId: 'agy-1', hostId: 'n1', state: 'ready', scope: 'project' });
      const key1 = f.w.__testWaveB.antigravityStateKey();
      f.w.__testWaveB.antigravityStates.set(key1, { executionAllowed: true, queue: true });
      f.w.__testWaveB.antigravityQueues.set(key1, { paused: false, items: [{ id: 'a1', state: 'queued', text: 'first' }, { id: 'a2', state: 'queued', text: 'second' }] });
      f.state.agyInputImpl = async () => {
        f.w.__testWaveB.setCurSessionId('agy-2');
        f.w.__testWaveB.setDshSessionAccess({ sessionId: 'agy-2', hostId: 'n2', state: 'ready', scope: 'project' });
        return { ok: true, queue: { paused: false, items: [] } };
      };
      await f.w.__testWaveB.sendAntigravityQueueNow({ id: 'a2', state: 'queued', text: 'second' });
      assert.equal(f.w.__testWaveB.getAgyPendingSendNow(), null, 'agyPendingSendNow cleared on session switch');
    } finally {
      f.close();
    }
  });

  await test('2.7 DSH question/permission cards tracked in run.questionCards and closed on endRun', async () => {
    const f = createFixture({ initialConfig: { engine: 'dsh' } });
    try {
      await tick();
      const run = f.w.__testWaveB.beginRun();
      const streamEl = f.w.document.createElement('div');
      streamEl.innerHTML = '<div class="ai-md"></div>';
      const stream = { context: Object.freeze({ ...run.identity, round: 0 }), element: streamEl, text: '', finished: false, timeline: [], segment: null };
      run.stream = stream;

      await f.w.__testWaveB.handleDshEventCurrent({
        type: 'question',
        id: 'dq-1',
        context: stream.context,
        questions: [{ id: 'k1', question: 'Confirm?', options: [{ label: 'Yes' }] }],
      });
      assert.ok(run.questionCards.has('dq-1'), 'DSH question registered in run.questionCards');
      assert.equal(f.w.document.querySelectorAll('.ai-dsh-question').length, 1);
      // Duplicate ignored
      await f.w.__testWaveB.handleDshEventCurrent({
        type: 'question',
        id: 'dq-1',
        context: stream.context,
        questions: [{ id: 'k1', question: 'Confirm?', options: [{ label: 'Yes' }] }],
      });
      assert.equal(f.w.document.querySelectorAll('.ai-dsh-question').length, 1, 'deduped by event.id');

      // Permission card disables all buttons while in flight
      let resolvePerm;
      f.state.dshPermissionResultImpl = () => new Promise(r => { resolvePerm = r; });
      await f.w.__testWaveB.handleDshEventCurrent({
        type: 'permission',
        id: 'dp-1',
        context: stream.context,
        toolCall: { title: 'run_shell' },
        options: [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }],
      });
      assert.ok(run.questionCards.has('dp-1'), 'permission registered in run.questionCards');
      const permCard = run.questionCards.get('dp-1').box;
      const btns = [...permCard.querySelectorAll('button')];
      btns[0].click();
      assert.ok(btns.every(b => b.disabled), 'all permission buttons disabled while in flight');
      resolvePerm({ ok: false });
      await tick();
      await tick();
      assert.ok(btns.every(b => !b.disabled), 'buttons re-enabled on failed permission submit while run live');

      f.w.__testWaveB.endRun(run, 'cancelled');
      assert.equal(run.questionCards.size, 0, 'endRun closes all question & permission cards');
      assert.equal(f.w.document.querySelectorAll('.ai-dsh-question, .ai-dsh-permission').length, 0);
    } finally {
      f.close();
    }
  });

  await test('2.18 endRun() closes run.standardApprovals', async () => {
    const f = createFixture({ initialConfig: { engine: 'standard' } });
    try {
      await tick();
      const run = f.w.__testWaveB.beginRun();
      let closed = 0;
      run.standardApprovals = new Map([['ap1', { close: () => { closed++; } }]]);
      f.w.__testWaveB.endRun(run, 'completed');
      assert.equal(closed, 1, 'endRun must close standardApprovals');
    } finally {
      f.close();
    }
  });

  await test('2.20 renderMd() strips dangerous HTML and remote images while preserving visualization templates & safe tags', async () => {
    const f = createFixture();
    try {
      await tick();
      const vizMarker = '\uE200visualize\uE202{"path":"C:/tmp/demo.html"}\uE201\n';
      const md = [
        '# Hello',
        '',
        vizMarker,
        '<style>body{display:none}</style>',
        '<iframe src="https://evil.test"></iframe>',
        '<script>alert(1)</script>',
        '<object data="x"></object>',
        '<embed src="x">',
        '<form action="https://evil.test"><input name="pw"></form>',
        '<link rel="stylesheet" href="https://evil.test/x.css">',
        '<meta http-equiv="refresh" content="0;url=https://evil.test">',
        '<img src="https://evil.test/track.png" alt="track">',
        '<img src="//evil.test/proto.png" alt="proto">',
        '<img src="x" onerror="alert(2)">',
        '<a href="javascript:alert(3)" onclick="alert(4)">bad link</a>',
        '<details><summary>More</summary><p style="position:fixed">Details text</p></details>',
        '',
        '- [x] done item',
      ].join('\n');
      const out = f.w.__testWaveB.renderMd(md);
      assert.ok(out.includes('<h1>Hello</h1>'), 'preserves heading');
      assert.ok(out.includes('<template data-ai-visualization="C:/tmp/demo.html"></template>'), 'preserves visualization template');
      assert.ok(out.includes('<details>') && out.includes('<summary>More</summary>'), 'preserves details/summary');
      assert.ok(out.includes('type="checkbox"'), 'preserves GFM task list checkbox');
      assert.ok(!/<style\b/i.test(out), 'strips style tag');
      assert.ok(!/<iframe\b/i.test(out), 'strips iframe');
      assert.ok(!/<script\b/i.test(out), 'strips script');
      assert.ok(!/<object\b/i.test(out), 'strips object');
      assert.ok(!/<embed\b/i.test(out), 'strips embed');
      assert.ok(!/<form\b/i.test(out), 'strips form');
      assert.ok(!/<link\b/i.test(out), 'strips link');
      assert.ok(!/<meta\b/i.test(out), 'strips meta');
      assert.ok(!/<img[^>]+src=["']?(?:https?:|\/\/)/i.test(out), 'strips remote tracking images');
      assert.ok(!/onerror=/i.test(out), 'strips onerror');
      assert.ok(!/onclick=/i.test(out), 'strips onclick');
      assert.ok(!/javascript:/i.test(out), 'strips javascript: URL');
      assert.ok(!/style="/i.test(out), 'strips inline style attribute');
    } finally {
      f.close();
    }
  });

  await test('2.14 renderStandardPlanCard emitted classes all have CSS rules in styles.css', async () => {
    const f = createFixture();
    try {
      await tick();
      const card = f.w.__testWaveB.renderStandardPlanCard({
        title: 'Demo Plan',
        summary: 'Summary text',
        steps: [{ title: 'Step 1', detail: 'Details here' }],
        files: ['a.js'],
        risks: 'Minor risk',
      });
      const classes = new Set();
      for (const el of [card, ...card.querySelectorAll('*')]) {
        for (const c of el.classList) {
          if (c.startsWith('ai-plan-')) classes.add(c);
        }
      }
      assert.ok(classes.size >= 9, 'expected ai-plan-* classes');
      for (const c of classes) {
        assert.ok(new RegExp('\\.' + c + '\\b').test(stylesSource), `CSS rule missing for .${c}`);
      }
    } finally {
      f.close();
    }
  });

  await test('2.15 renderCompactDivider has column layout, .ai-compact-divider-line, and .ai-compact-summary-body rules', async () => {
    assert.match(stylesSource, /\.ai-compact-divider\s*\{[^}]*flex-direction:\s*column/);
    assert.match(stylesSource, /\.ai-compact-divider-line\s*\{[^}]*display:\s*flex/);
    assert.match(stylesSource, /\.ai-compact-divider-label\s*\{/);
    assert.match(stylesSource, /\.ai-compact-summary-body\s*\{[^}]*white-space:\s*pre-wrap/);
  });

  await test('2.21 styles.css defines .ai-code-act.is-copied and removes targeted raw hex fallbacks', async () => {
    assert.match(stylesSource, /\.ai-code-act\.is-copied\s*\{/);
    assert.match(stylesSource, /\.ai-md \.ai-code-head \.ai-code-act\.is-copied\s*\{/);
    const aiQueueSlice = stylesSource.slice(stylesSource.indexOf('.ai-queue-head'), stylesSource.indexOf('.ai-queue-editor'));
    assert.ok(!/#[0-9a-f]{3,6}/i.test(aiQueueSlice), 'no raw hex in .ai-queue-* block');
    const modeLine = stylesSource.match(/\.ai-std-mode-sel\.is-ask\s*\{[^}]*\}/)?.[0] || '';
    assert.ok(modeLine && !/#[0-9a-f]{3,6}/i.test(modeLine), 'no raw hex in .ai-std-mode-sel.is-ask');
    const tkLines = stylesSource.match(/\.ai-tk-seg button\.is-active\[data-tk-val="(?:readonly|disabled)"\][^\n]*/g) || [];
    assert.equal(tkLines.length, 2);
    for (const line of tkLines) assert.ok(!/#[0-9a-f]{3,6}/i.test(line), 'no raw hex in ' + line);
  });

  await test('2.17 switchSessionDraft clones arrays', async () => {
    const f = createFixture();
    try {
      await tick();
      f.w.__testWaveB.setCurSessionId('s-1');
      f.w.__testWaveB.setPendingImages(['data:image/png;base64,AA==']);
      f.w.__testWaveB.setCtxFiles([{ path: 'a.js', content: '1' }]);
      f.w.__testWaveB.switchSessionDraft('s-2', f.projectRoot, true);
      f.w.__testWaveB.setCurSessionId('s-2');
      f.w.__testWaveB.setPendingImages(['data:image/png;base64,BB==']);
      f.w.__testWaveB.switchSessionDraft('s-1', f.projectRoot, true);
      f.w.__testWaveB.setCurSessionId('s-1');
      const s1Key = JSON.stringify([f.projectRoot, 's-1']);
      const storedDraft = f.w.__testWaveB.sessionDrafts.get(s1Key);
      assert.ok(storedDraft, 's-1 draft stored');
      f.w.__testWaveB.getPendingImages().push('mutated');
      f.w.__testWaveB.getCtxFiles().push({ path: 'b.js', content: '2' });
      assert.equal(storedDraft.images.length, 1, 'mutating active pendingImages must not mutate stored draft.images');
      assert.equal(storedDraft.files.length, 1, 'mutating active ctxFiles must not mutate stored draft.files');
    } finally {
      f.close();
    }
  });

  await test('1.9 openStandardSession does not mutate state when sessions.get fails; parkDshRun clones msgs/usageSum', async () => {
    const f = createFixture({ initialConfig: { engine: 'standard' } });
    try {
      await tick();
      f.w.__testWaveB.setCurSessionId('s-keep');
      f.w.__testWaveB.setConversationRoot('C:/work/keep-root');
      f.state.standardGetImpl = async () => ({ ok: false });
      await f.w.__testWaveB.openStandardSession({ id: 'missing-id', rootDir: 'C:/work/missing-root' });
      assert.equal(f.w.__testWaveB.getCurSessionId(), 's-keep', 'curSessionId unchanged on missing session');
      assert.equal(f.w.__testWaveB.getConversationRoot(), 'C:/work/keep-root', 'conversationRoot unchanged on missing session');

      // parkDshRun clones msgs & usageSum
      f.w.__testWaveB.setConversationRoot(null);
      const run = f.w.__testWaveB.beginRun();
      run.standardRuntime = true;
      run.stream = { context: Object.freeze({ ...run.identity, round: 0 }), element: f.w.document.createElement('div'), text: '', finished: false };
      f.w.__testWaveB.setMsgs([{ role: 'user', content: 'hi' }]);
      f.w.__testWaveB.setUsageSum({ in: 42, out: 7, cacheHit: 0, cacheMiss: 42 });
      const parked = f.w.__testWaveB.parkDshRun();
      assert.equal(parked, true);
      f.w.__testWaveB.getMsgs().push({ role: 'user', content: 'fg-leak' });
      f.w.__testWaveB.getUsageSum().in = 9999;
      const rec = [...f.w.__testWaveB.getBackgroundRuns().values()][0];
      assert.equal(rec.view.msgs.length, 1, 'parked msgs must not be mutated by foreground push');
      assert.equal(rec.view.usageSum.in, 42, 'parked usageSum must not be mutated by foreground write');
    } finally {
      f.close();
    }
  });

  await test('1.14 deleteHistoryRecords removes matching non-standard backgroundRuns', async () => {
    const f = createFixture({ initialConfig: { engine: 'dsh' } });
    try {
      await tick();
      const run = f.w.__testWaveB.beginRun();
      run.engine = 'dsh';
      run.stream = { context: Object.freeze({ ...run.identity, round: 0 }), element: f.w.document.createElement('div'), text: '', finished: false };
      const sid = run.identity.sessionId;
      assert.equal(f.w.__testWaveB.parkDshRun(), true);
      assert.equal(f.w.__testWaveB.getBackgroundRuns().size, 1);
      f.w.__testWaveB.deleteHistoryRecords(new Set([sid]), f.projectRoot);
      assert.equal(f.w.__testWaveB.getBackgroundRuns().size, 0, 'non-standard parked run removed on delete');
    } finally {
      f.close();
    }
  });

  console.log(`\nWave B summary: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
