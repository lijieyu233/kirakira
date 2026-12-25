'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const { createDaemonServer } = require('../src/main/antigravity/antigravity-host-daemon');
const { createSharedHost } = require('../src/main/antigravity/antigravity-shared-host');
const { createService } = require('../src/main/antigravity/ai-antigravity');

async function test(name, fn) {
  try {
    await fn();
    console.log('PASS', name);
  } catch (error) {
    console.error('FAIL', name);
    console.error(error?.stack || error);
    process.exitCode = 1;
  }
}

async function until(predicate, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(25);
  }
  throw new Error('Timed out waiting for condition');
}

const fakeAcpScript = `
const { TextDecoder } = require('util');
let seq = 0;
const sessions = new Map();

function write(msg) {
  process.stdout.write(JSON.stringify(msg) + '\\n');
}

function defaultOptions() {
  return [
    { id: 'model', category: 'model', type: 'select', currentValue: 'gemini-4-neon', options: [{ value: 'gemini-4-neon', name: 'Gemini 4 Neon' }] },
  ];
}

function handle(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.method === 'initialize') {
    write({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } },
        agentInfo: { name: 'fake-agy', version: '1.5.21' },
        authMethods: [],
      },
    });
    return;
  }
  if (msg.method === 'session/new') {
    const id = 'fake-native-' + (++seq);
    const cwd = msg.params.cwd;
    sessions.set(id, { sessionId: id, cwd, updates: [] });
    write({ jsonrpc: '2.0', id: msg.id, result: { sessionId: id, configOptions: defaultOptions() } });
    return;
  }
  if (msg.method === 'session/list') {
    const list = [...sessions.values()].map(s => ({
      sessionId: s.sessionId,
      cwd: process.platform === 'win32' ? '/' + s.cwd.replace(/\\\\/g, '/') : s.cwd,
      title: 'Fake Session',
      updatedAt: Date.now(),
    }));
    write({ jsonrpc: '2.0', id: msg.id, result: { sessions: list } });
    return;
  }
  if (msg.method === 'session/load' || msg.method === 'session/resume') {
    const s = sessions.get(msg.params.sessionId);
    if (!s) {
      write({ jsonrpc: '2.0', id: msg.id, error: { code: -32002, message: 'Session not found' } });
      return;
    }
    if (msg.method === 'session/load') {
      for (const u of s.updates) write({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: s.sessionId, update: u } });
    }
    write({ jsonrpc: '2.0', id: msg.id, result: { sessionId: s.sessionId, configOptions: defaultOptions() } });
    return;
  }
  if (msg.method === 'session/prompt') {
    const sid = msg.params.sessionId;
    const s = sessions.get(sid);
    const text = (msg.params.prompt || []).map(b => b.text || '').join('');
    s.updates.push({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } });
    const waitMs = text.includes('DETACH_ME') ? 220 : 20;
    setTimeout(() => {
      const msgUpd = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'reply:' + text } };
      s.updates.push(msgUpd);
      write({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: msgUpd } });
      write({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    }, waitMs);
  }
}

const decoder = new TextDecoder('utf-8');
let acc = '';
process.stdin.on('data', chunk => {
  acc += decoder.decode(chunk, { stream: true });
  while (true) {
    const idx = acc.indexOf('\\n');
    if (idx < 0) break;
    const line = acc.slice(0, idx).trim();
    acc = acc.slice(idx + 1);
    if (line) handle(JSON.parse(line));
  }
});
`;

async function withEnv(fn) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-agy-reconcile-'));
  const workspace = path.join(temp, 'workspace');
  const fakeBin = path.join(temp, 'fake-bin');
  const fakeScriptFile = path.join(fakeBin, 'fake-acp.js');
  const exePath = path.join(fakeBin, process.platform === 'win32' ? 'agy.exe' : 'agy');
  const stateDir = path.join(temp, 'host-state');
  const storePath = path.join(temp, 'antigravity-sessions.json');
  await fs.mkdir(workspace, { recursive: true });
  await fs.mkdir(fakeBin, { recursive: true });
  await fs.writeFile(fakeScriptFile, fakeAcpScript);
  await fs.writeFile(exePath, 'stub');

  const runtime = {
    resolveAgyExecutable: async () => ({ executablePath: exePath }),
    probeAgy: async () => ({ ok: true, version: '1.5.21', processPerSession: false }),
    buildAgyEnvironment: env => env,
  };
  const spawnedChildren = [];
  const spawnAgyImpl = () => {
    const child = spawn(process.execPath, [fakeScriptFile], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    spawnedChildren.push(child);
    return child;
  };
  try {
    await fn({ temp, workspace, exePath, stateDir, storePath, runtime, spawnAgyImpl });
  } finally {
    for (const c of spawnedChildren) { try { c.kill(); } catch {} }
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}

async function seedUnknownStore({ storePath, workspace, localSessionId = 'local-1', nativeSessionId = 'fake-native-1', unknownSince }) {
  const canonicalRoot = await fs.realpath(workspace);
  const normRoot = process.platform === 'win32' ? canonicalRoot.toLowerCase() : canonicalRoot;
  const key = JSON.stringify(['antigravity', workspace, normRoot, localSessionId]);
  const data = {
    version: 1,
    sessions: {
      [key]: {
        id: nativeSessionId,
        localSessionId,
        projectId: workspace,
        cwd: canonicalRoot,
        clean: false,
        unknown: true,
        unknownSince,
        pendingInput: [{ type: 'text', text: 'turn-2' }],
        history: [],
        createdAt: unknownSince - 10000,
        lastLoadedAt: unknownSince - 5000,
      },
    },
    outbox: {
      [key]: {
        paused: true,
        items: [
          {
            id: 'item-in-flight',
            state: 'unknown',
            message: { role: 'user', content: 'turn-2', _text: 'turn-2' },
          },
          {
            id: 'item-queued',
            state: 'queued',
            message: { role: 'user', content: 'turn-3-queued', _text: 'turn-3-queued' },
          },
        ],
      },
    },
  };
  await fs.writeFile(storePath, JSON.stringify(data, null, 2));
  return { key, canonicalRoot };
}

function makeFakeAttachedHost({ initialCompleted = [], getRemoteTurn }) {
  const { PassThrough } = require('node:stream');
  const { EventEmitter } = require('node:events');
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const child = new EventEmitter();
  child.stdin = stdin;
  child.stdout = stdout;
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.kill = () => { child.emit('exit', 0); };

  const consumed = [];
  const promptCalls = [];
  let acc = '';
  stdin.on('data', chunk => {
    acc += chunk.toString('utf8');
    while (true) {
      const idx = acc.indexOf('\n');
      if (idx < 0) break;
      const line = acc.slice(0, idx).trim();
      acc = acc.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.method === 'initialize') {
        stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: 1,
            agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } },
            agentInfo: { name: 'fake-agy', version: '1.5.21' },
            authMethods: [],
          },
        }) + '\n');
      } else if (msg.method === 'session/list') {
        stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            sessions: [{
              sessionId: 'fake-native-1',
              cwd: msg.params.cwd,
              title: 'Fake',
              updatedAt: Date.now(),
            }],
          },
        }) + '\n');
      } else if (msg.method === 'session/load') {
        stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { sessionId: msg.params.sessionId, configOptions: [] },
        }) + '\n');
      } else if (msg.method === 'session/prompt') {
        promptCalls.push(msg);
        stdout.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { stopReason: 'end_turn' },
        }) + '\n');
      }
    }
  });

  const sharedHost = {
    isRunningSync: () => true,
    attach: async () => ({
      child,
      activeTurns: [],
      completedTurns: initialCompleted,
    }),
    collectTurn: async (root, sessionId, consume = false) => {
      if (consume) consumed.push({ root, sessionId });
      return getRemoteTurn(root, sessionId, consume);
    },
    closeWorker: async () => ({ ok: true }),
    shutdown: async () => ({ ok: true }),
  };
  return { sharedHost, consumed, promptCalls };
}

(async () => {
  await test('daemon does NOT cache completedTurns when delivered directly to live attached client', async () => withEnv(async env => {
    const daemon = await createDaemonServer({ stateDir: env.stateDir, spawnAgyImpl: env.spawnAgyImpl });
    const sharedHost = createSharedHost({ stateDirectory: env.stateDir });
    const svc = createService({ storePath: env.storePath, runtime: env.runtime, sharedHost, connectionIdleMs: 0 });
    try {
      const ctx = {
        sessionId: 'local-1',
        rootId: env.workspace,
        workspaceRoot: env.workspace,
        projectId: env.workspace,
        page: { id: 'project', projectContext: true, projectId: env.workspace },
      };
      const res = await svc.chat({ antigravityPath: env.exePath }, [{ role: 'user', content: 'attached turn' }], [], { ...ctx, requestId: 'req-live-1' });
      assert.equal(res.status, 'completed');
      assert.equal(res.nativeSessionId, 'fake-native-1');

      const col = await sharedHost.collectTurn(env.workspace, 'fake-native-1', false);
      assert.equal(col.active, null);
      assert.equal(col.completed, null, 'live attached turn must not leave a stale completedTurns receipt');

      const status = await sharedHost.status();
      assert.deepEqual(status.workers[0].completedTurns, []);
    } finally {
      await svc.dispose();
      await daemon.close().catch(() => {});
    }
  }));

  await test('daemon DOES cache completedTurns with finite finishedAt when client detached mid-turn', async () => withEnv(async env => {
    const daemon = await createDaemonServer({ stateDir: env.stateDir, spawnAgyImpl: env.spawnAgyImpl });
    const sharedHost = createSharedHost({ stateDirectory: env.stateDir });
    const svc = createService({ storePath: env.storePath, runtime: env.runtime, sharedHost, connectionIdleMs: 0 });
    try {
      const ctx = {
        sessionId: 'local-1',
        rootId: env.workspace,
        workspaceRoot: env.workspace,
        projectId: env.workspace,
        page: { id: 'project', projectContext: true, projectId: env.workspace },
      };
      const events = [];
      const beforeStart = Date.now();
      const chatPromise = svc.chat({ antigravityPath: env.exePath }, [{ role: 'user', content: 'DETACH_ME now' }], [], { ...ctx, requestId: 'req-detach-1' }, e => events.push(e));
      await until(() => events.some(e => e.type === 'status' && e.phase === 'submitting'));
      await until(async () => (await sharedHost.status()).activeTurnCount === 1);

      await svc.dispose();
      const res = await chatPromise;
      assert.equal(res.submissionUnknown, true);

      let completed = null;
      await until(async () => {
        const col = await sharedHost.collectTurn(env.workspace, 'fake-native-1', false);
        completed = col.completed;
        return Boolean(completed);
      });
      assert.equal(Number.isFinite(completed.finishedAt), true);
      assert.equal(completed.finishedAt >= beforeStart, true);
      assert.equal(completed.result?.stopReason, 'end_turn');
    } finally {
      await daemon.close().catch(() => {});
    }
  }));

  await test('reconcileCompletedTurn rejects stale or timestamp-less receipts and accepts fresh receipts', async () => withEnv(async env => {
    const unknownSince = Date.now();
    const { key } = await seedUnknownStore({ storePath: env.storePath, workspace: env.workspace, unknownSince });
    const ctx = {
      sessionId: 'local-1',
      rootId: env.workspace,
      workspaceRoot: env.workspace,
      projectId: env.workspace,
      page: { id: 'project', projectContext: true, projectId: env.workspace },
    };

    // 1. Stale receipt (finishedAt < unknownSince) in both attach snapshot and collectTurn must be rejected.
    const staleReceipt = { sessionId: 'fake-native-1', result: { stopReason: 'end_turn' }, error: null, finishedAt: unknownSince - 5000 };
    const staleHost = makeFakeAttachedHost({
      initialCompleted: [staleReceipt],
      getRemoteTurn: () => ({ ok: true, active: null, completed: staleReceipt }),
    });
    const svcStale = createService({ storePath: env.storePath, runtime: env.runtime, sharedHost: staleHost.sharedHost, connectionIdleMs: 0 });
    try {
      const info = await svcStale.inspect({ antigravityPath: env.exePath }, ctx);
      assert.equal(info.unknown, true, 'stale receipt must NOT clear record.unknown');
      assert.equal(staleHost.consumed.length, 1, 'stale remote receipt must be purged from daemon');
      assert.equal(staleHost.promptCalls.length, 0, 'queued input must NOT be dispatched on stale receipt');

      const outbox = await svcStale.changeInput({ antigravityPath: env.exePath }, ctx, { kind: 'list' });
      assert.equal(outbox.items[0].state, 'unknown', 'in-flight outbox item must remain unknown');
      assert.equal(outbox.items[1].state, 'queued', 'queued item must remain queued');
      assert.equal(outbox.paused, true);
    } finally {
      await svcStale.dispose();
    }

    // 2. Receipt missing finite finishedAt must be rejected.
    const missingTsReceipt = { sessionId: 'fake-native-1', result: { stopReason: 'end_turn' }, error: null };
    const missingTsHost = makeFakeAttachedHost({
      initialCompleted: [],
      getRemoteTurn: () => ({ ok: true, active: null, completed: missingTsReceipt }),
    });
    const svcMissingTs = createService({ storePath: env.storePath, runtime: env.runtime, sharedHost: missingTsHost.sharedHost, connectionIdleMs: 0 });
    try {
      const info = await svcMissingTs.inspect({ antigravityPath: env.exePath }, ctx);
      assert.equal(info.unknown, true, 'receipt without finite finishedAt must NOT clear record.unknown');
      assert.equal(missingTsHost.consumed.length, 1, 'timestamp-less stale receipt must be purged from daemon');
      assert.equal(missingTsHost.promptCalls.length, 0);
    } finally {
      await svcMissingTs.dispose();
    }

    // 3. Stale local daemonCompletedTurns entry must NOT shadow a fresh remote receipt from collectTurn.
    const freshReceipt = { sessionId: 'fake-native-1', result: { stopReason: 'end_turn' }, error: null, finishedAt: unknownSince + 100 };
    const freshHost = makeFakeAttachedHost({
      initialCompleted: [staleReceipt],
      getRemoteTurn: (_root, _sid, consume) => ({ ok: true, active: null, completed: consume ? null : freshReceipt }),
    });
    const svcFresh = createService({ storePath: env.storePath, runtime: env.runtime, sharedHost: freshHost.sharedHost, connectionIdleMs: 0 });
    try {
      const info = await svcFresh.inspect({ antigravityPath: env.exePath }, ctx);
      assert.equal(info.unknown, false, 'fresh receipt must clear record.unknown');
      assert.equal(freshHost.consumed.length, 1, 'fresh receipt must be consumed once');

      await until(async () => {
        const raw = JSON.parse(await fs.readFile(env.storePath, 'utf8'));
        return raw.outbox[key]?.items?.[0]?.state === 'completed';
      });
      const raw = JSON.parse(await fs.readFile(env.storePath, 'utf8'));
      assert.equal(raw.sessions[key].unknown, false);
      assert.equal(raw.sessions[key].unknownSince, undefined, 'unknownSince must be cleared when reconciled');
      assert.equal(raw.outbox[key].items[0].state, 'completed');
      assert.equal(raw.outbox[key].items[1].state, 'queued');
      assert.equal(raw.outbox[key].paused, true, 'queue stays paused while remaining queued item awaits explicit resume');
    } finally {
      await svcFresh.dispose();
    }
  }));
})();
