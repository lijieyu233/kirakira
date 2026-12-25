'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const { createService } = require('../src/main/antigravity/ai-antigravity');
const { createDaemonServer } = require('../src/main/antigravity/antigravity-host-daemon');
const { createSharedHost } = require('../src/main/antigravity/antigravity-shared-host');
const { createProjectMcp, projectTreeToolName } = require('../src/main/antigravity/antigravity-project-mcp');
const { createCliTranscriptWatcher, transcriptPath } = require('../src/main/antigravity/antigravity-cli-watcher');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('PASS', name);
  } catch (error) {
    failed++;
    console.error('FAIL', name);
    console.error(error?.stack || error);
    process.exitCode = 1;
  }
}

function createFakeRpc({ onRequest, onNotify } = {}) {
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    closed: false,
    pending: new Map(),
    inbound: new Map(),
    emitEvent(event) { emitter.emit('notification', event); },
    async request(method, params, opts) {
      opts?.onWriteState?.('written');
      return onRequest(method, params, opts, emitter);
    },
    async notify(method, params) {
      return onNotify?.(method, params, emitter);
    },
    async close() {
      this.closed = true;
      emitter.emit('close');
    },
  });
}

function makeContext(cwd, sessionId, requestId, overrides = {}) {
  return {
    projectId: 'proj-wave-c',
    rootId: cwd,
    workspaceRoot: cwd,
    engine: 'antigravity',
    sessionId,
    requestId,
    generation: 1,
    round: 1,
    page: { id: 'project', projectContext: true, projectId: 'proj-wave-c' },
    ...overrides,
  };
}

function makeModelOptions(currentModel = 'model-a', currentThought = 'medium') {
  return [
    {
      id: 'model',
      category: 'model',
      type: 'select',
      currentValue: currentModel,
      options: [
        { value: 'model-a', name: 'Model A (1M)' },
        { value: 'model-b', name: 'Model B (200k)' },
      ],
    },
    {
      id: 'thought_level',
      category: 'thought_level',
      type: 'select',
      currentValue: currentThought,
      options: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
      ],
    },
  ];
}

async function withTempWorkspace(fn) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-agy-wave-c-'));
  const workspace = path.join(temp, 'workspace');
  const storePath = path.join(temp, 'sessions.json');
  const cliDataDir = path.join(temp, 'cli-data');
  await fs.mkdir(workspace, { recursive: true });
  await fs.mkdir(cliDataDir, { recursive: true });
  const realWorkspace = await fs.realpath(workspace);
  try {
    await fn({ temp, workspace: realWorkspace, storePath, cliDataDir });
  } finally {
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}

function stubRuntime() {
  return {
    resolveAgyExecutable: async () => ({ executablePath: 'fake-agy' }),
    probeAgy: async () => ({ ok: true, version: '1.5.21', processPerSession: true }),
    buildAgyEnvironment: env => env,
  };
}

async function mcpPost(server, method, params = {}) {
  const res = await fetch(server.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: server.headers[0].value,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return res.json();
}

(async () => {
  // 1. Wave A carry-over P2: stale remote.completed receipt purged via collectTurn(..., true)
  await test('reconcileCompletedTurn purges stale remote.completed receipt with consume=true', async () => {
    await withTempWorkspace(async ({ workspace, storePath, cliDataDir }) => {
      const collectCalls = [];
      let shouldFailPrompt = true;
      const fakeHost = {
        async collectTurn(root, sid, consume) {
          collectCalls.push({ root, sid, consume });
          return {
            active: null,
            completed: {
              sessionId: sid,
              result: { stopReason: 'end_turn' },
              finishedAt: 1000, // stale: well before unknownSince
            },
          };
        },
        async cancelTurn() { return { ok: true, sent: false }; },
        async closeWorker() { return { ok: true }; },
      };

      const rpc = createFakeRpc({
        onRequest(method, params) {
          if (method === 'initialize') {
            return {
              protocolVersion: 1,
              agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } },
              agentInfo: { name: 'fake-agy', version: '1.5.21' },
              authMethods: [],
            };
          }
          if (method === 'session/new') {
            return { sessionId: 'native-stale-1', configOptions: makeModelOptions() };
          }
          if (method === 'session/list') {
            return { sessions: [{ sessionId: 'native-stale-1', cwd: params.cwd || workspace }] };
          }
          if (method === 'session/prompt') {
            if (shouldFailPrompt) {
              throw Object.assign(new Error('transport dropped'), { rpcResponseReceived: false, writeState: 'written' });
            }
            return { stopReason: 'end_turn' };
          }
          return {};
        },
      });

      const service = createService({
        storePath,
        cliDataDir,
        runtime: stubRuntime(),
        sharedHost: fakeHost,
        connectFactory: async () => ({
          rpc,
          detachedHost: true,
          workerMode: true,
          capabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } },
          agentInfo: { name: 'fake-agy', version: '1.5.21' },
          authMethods: [],
        }),
      });

      try {
        const ctx1 = makeContext(workspace, 'local-stale', 'req-1');
        const res1 = await service.chat({}, [{ role: 'user', content: 'hi' }], [], ctx1);
        assert.equal(res1.status, 'unknown');

        // Inspect triggers reconcileCompletedTurn -> sees stale finishedAt=1000 -> purges with consume=true
        const insp = await service.inspect({}, ctx1);
        assert.equal(insp.unknown, true);
        assert.deepEqual(
          collectCalls.map(c => c.consume),
          [false, true],
          'should fetch with consume=false and then purge stale receipt with consume=true'
        );
        assert.equal(collectCalls[1].sid, 'native-stale-1');
      } finally {
        await service.dispose();
      }
    });
  });

  // 2. 三.2 usage_update across replay, persistence/openHistory/inspect, outputTruncated, unsolicited, and model switch
  await test('usage_update preserved across all 4 paths and cleared only on model change', async () => {
    await withTempWorkspace(async ({ workspace, storePath, cliDataDir }) => {
      const bgEvents = [];
      let currentModel = 'model-a';
      let currentThought = 'medium';
      let turnMode = 'normal';
      let replayUsage = { sessionUpdate: 'usage_update', used: 4200, size: 1000000 };

      const rpc = createFakeRpc({
        onRequest(method, params, _opts, self) {
          if (method === 'initialize') {
            return {
              protocolVersion: 1,
              agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } },
              agentInfo: { name: 'fake-agy', version: '1.5.21' },
              authMethods: [],
            };
          }
          if (method === 'session/new') {
            return { sessionId: 'native-usage-1', configOptions: makeModelOptions(currentModel, currentThought) };
          }
          if (method === 'session/list') {
            return { sessions: [{ sessionId: 'native-usage-1', cwd: workspace }] };
          }
          if (method === 'session/load') {
            rpc.emitEvent({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'old q' } } } });
            rpc.emitEvent({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'usage_update', used: -5, size: 1000 } } });
            rpc.emitEvent({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'usage_update', used: 10, size: 0 } } });
            rpc.emitEvent({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'usage_update', used: NaN, size: 1000 } } });
            if (replayUsage) {
              rpc.emitEvent({ method: 'session/update', params: { sessionId: params.sessionId, update: replayUsage } });
            }
            return { sessionId: params.sessionId, configOptions: makeModelOptions(currentModel, currentThought) };
          }
          if (method === 'session/set_config_option') {
            if (params.configId === 'model') currentModel = params.value;
            if (params.configId === 'thought_level') currentThought = params.value;
            return { configOptions: makeModelOptions(currentModel, currentThought) };
          }
          if (method === 'session/prompt') {
            if (turnMode === 'normal') {
              rpc.emitEvent({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
              rpc.emitEvent({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'usage_update', used: 1234, size: 1000000, extra: 'ignored' } } });
            } else if (turnMode === 'truncated') {
              // Trigger maxTurnBytes (set to 256 below) with a big text chunk first
              rpc.emitEvent({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x'.repeat(512) } } } });
              rpc.emitEvent({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'usage_update', used: 8888, size: 1000000 } } });
            }
            return { stopReason: 'end_turn' };
          }
          return {};
        },
      });

      const service = createService({
        storePath,
        cliDataDir,
        maxTurnBytes: 256,
        bgFollowupSettleMs: 30,
        runtime: stubRuntime(),
        onBackgroundEvent: e => bgEvents.push(e),
        connectFactory: async () => ({
          rpc,
          workerMode: true,
          capabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } },
          agentInfo: { name: 'fake-agy', version: '1.5.21' },
          authMethods: [],
        }),
      });

      try {
        // Path 2: live turn persistence -> inspect & openHistory
        const ctx1 = makeContext(workspace, 'local-usage', 'req-u1');
        const r1 = await service.chat({}, [{ role: 'user', content: 'hello' }], [], ctx1);
        assert.equal(r1.status, 'completed');

        const insp1 = await service.inspect({}, ctx1);
        assert.deepEqual(insp1.lastUsage, { sessionUpdate: 'usage_update', used: 1234, size: 1000000 });

        // Path 1: session/load replay preserves valid usage_update (and ignores invalid ones)
        const hist1 = await service.openHistory({}, ctx1);
        assert.equal(hist1.ok, true);
        assert.deepEqual(hist1.lastUsage, { sessionUpdate: 'usage_update', used: 4200, size: 1000000 });
        const inspAfterLoad = await service.inspect({}, ctx1);
        assert.deepEqual(inspAfterLoad.lastUsage, { sessionUpdate: 'usage_update', used: 4200, size: 1000000 });

        // Path 3: outputTruncated branch still updates run.lastUsage and forwards usage_update
        turnMode = 'truncated';
        const liveEvents = [];
        const ctx2 = makeContext(workspace, 'local-usage', 'req-u2');
        const r2 = await service.chat({}, [{ role: 'user', content: 'big' }], [], ctx2, ev => liveEvents.push(ev));
        assert.equal(r2.status, 'completed');
        assert.equal(r2.outputTruncated, true);
        assert.ok(
          liveEvents.some(ev => ev.type === 'native' && ev.update?.sessionUpdate === 'usage_update' && ev.update.used === 8888 && ev.update.size === 1000000),
          'should forward usage_update event even when outputTruncated'
        );
        const insp2 = await service.inspect({}, ctx2);
        assert.deepEqual(insp2.lastUsage, { sessionUpdate: 'usage_update', used: 8888, size: 1000000 });

        // Path 4: handleUnsolicitedUpdate captures valid usage_update without phantom reply/completion
        bgEvents.length = 0;
        rpc.emitEvent({ method: 'session/update', params: { sessionId: 'native-usage-1', update: { sessionUpdate: 'usage_update', used: 9999, size: 1000000 } } });
        await delay(80);
        const insp3 = await service.inspect({}, ctx2);
        assert.deepEqual(insp3.lastUsage, { sessionUpdate: 'usage_update', used: 9999, size: 1000000 });
        assert.ok(bgEvents.some(e => e.type === 'backgroundUpdate' && e.update?.sessionUpdate === 'usage_update' && e.update.used === 9999));
        assert.ok(!bgEvents.some(e => e.type === 'backgroundReply' || e.type === 'backgroundCompleted'), 'must not emit phantom reply/completion for usage_update');

        // Model switch: changing thought_level must NOT clear lastUsage
        await service.setConfig({}, ctx2, { configId: 'thought_level', value: 'high' });
        assert.deepEqual((await service.inspect({}, ctx2)).lastUsage, { sessionUpdate: 'usage_update', used: 9999, size: 1000000 });

        // Model switch: setting same model must NOT clear lastUsage
        await service.setConfig({}, ctx2, { configId: 'model', value: 'model-a' });
        assert.deepEqual((await service.inspect({}, ctx2)).lastUsage, { sessionUpdate: 'usage_update', used: 9999, size: 1000000 });

        // Model switch: changing model MUST clear lastUsage so stale window size never lingers
        await service.setConfig({}, ctx2, { configId: 'model', value: 'model-b' });
        assert.equal((await service.inspect({}, ctx2)).lastUsage, null);

        // Reloading without a replay usage_update keeps lastUsage cleared
        replayUsage = null;
        const histAfterSwitch = await service.openHistory({}, ctx2);
        assert.equal(histAfterSwitch.lastUsage, null);
      } finally {
        await service.dispose();
      }
    });
  });

  // 3. 三.3 Daemon worker.initPromise timeout with AGY_INIT_TIMEOUT and worker cleanup
  await test('daemon initPromise times out with AGY_INIT_TIMEOUT and closes wedged worker', async () => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'myide-agy-init-timeout-'));
    const workspace = path.join(temp, 'workspace');
    const stateDir = path.join(temp, 'host-state');
    const fakeBin = path.join(temp, 'fake-bin');
    const fakeScript = path.join(fakeBin, 'fake-init.js');
    const exePath = path.join(fakeBin, process.platform === 'win32' ? 'agy.exe' : 'agy');
    await fs.mkdir(workspace, { recursive: true });
    await fs.mkdir(fakeBin, { recursive: true });
    await fs.writeFile(exePath, 'stub');

    // First spawn hangs on initialize; second spawn replies normally.
    await fs.writeFile(fakeScript, `
const hang = process.env.HANG_INIT === '1';
process.stdin.on('data', chunk => {
  for (const line of chunk.toString('utf8').split(/\\r?\\n/)) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === 'initialize' && !hang) {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: { protocolVersion: 1, agentCapabilities: {}, agentInfo: { name: 'ok-agy', version: '1.5.21' }, authMethods: [] },
      }) + '\\n');
    }
  }
});
`);

    let spawnCount = 0;
    const children = [];
    const daemon = await createDaemonServer({
      stateDir,
      initTimeoutMs: 500,
      spawnAgyImpl: () => {
        spawnCount++;
        const child = spawn(process.execPath, [fakeScript], {
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          env: { ...process.env, HANG_INIT: spawnCount === 1 ? '1' : '0' },
        });
        children.push(child);
        return child;
      },
    });
    const host = createSharedHost({ stateDirectory: stateDir });

    try {
      await assert.rejects(
        () => host.attach({ executablePath: exePath, cwd: workspace, workerMode: true, permissionMode: 'ask', skipPermissions: false }),
        err => err.code === 'AGY_INIT_TIMEOUT'
      );
      assert.equal(spawnCount, 1);

      // Give closeWorker a moment, then a subsequent attach must succeed with a fresh worker!
      await delay(50);
      const attached = await host.attach({ executablePath: exePath, cwd: workspace, workerMode: true, permissionMode: 'ask', skipPermissions: false });
      assert.equal(spawnCount, 2);
      assert.equal(attached.init.agentInfo.name, 'ok-agy');
      try { attached.child?.stdin?.end?.(); } catch {}
      try { attached.child?.kill?.(); } catch {}
      await delay(30);
      await host.shutdown().catch(() => {});
    } finally {
      for (const c of children) { try { c.kill(); } catch {} }
      await daemon.close().catch(() => {});
      await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  });

  // 4. 三.4 antigravity-cli-watcher releases foregroundActive on aborted/failed turns
  await test('cliWatcher releases foregroundActive on aborted and failed turns', async () => {
    await withTempWorkspace(async ({ workspace, storePath, cliDataDir }) => {
      const events = [];
      const watcher = createCliTranscriptWatcher({
        cliDataDir,
        pollMs: 60000,
        onEvent: e => events.push(e),
      });

      let promptMode = 'cancel';
      const rpc = createFakeRpc({
        onRequest(method) {
          if (method === 'initialize') {
            return {
              protocolVersion: 1,
              agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } },
              agentInfo: { name: 'fake-agy', version: '1.5.21' },
              authMethods: [],
            };
          }
          if (method === 'session/new') {
            return { sessionId: 'native-fg-1', configOptions: makeModelOptions() };
          }
          if (method === 'session/prompt') {
            if (promptMode === 'cancel') return { stopReason: 'cancelled' };
            throw Object.assign(new Error('boom'), { rpcResponseReceived: true, writeState: 'written' });
          }
          return {};
        },
      });

      const service = createService({
        storePath,
        cliDataDir,
        cliWatcher: watcher,
        runtime: stubRuntime(),
        connectFactory: async () => ({
          rpc,
          workerMode: true,
          capabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } },
          agentInfo: { name: 'fake-agy', version: '1.5.21' },
          authMethods: [],
        }),
      });

      try {
        const logFile = transcriptPath(cliDataDir, 'native-fg-1', false);
        await fs.mkdir(path.dirname(logFile), { recursive: true });
        await fs.writeFile(logFile, '');
        await watcher.watch('native-fg-1', { root: workspace, cwd: workspace });

        // Aborted turn -> foregroundActive must be released
        const ctx1 = makeContext(workspace, 'local-fg', 'req-fg1');
        const r1 = await service.chat({}, [{ role: 'user', content: 'abort me' }], [], ctx1);
        assert.equal(r1.status, 'aborted');

        await fs.appendFile(logFile, JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', content: 'after abort reply' }) + '\n');
        await watcher.pollAll();
        assert.ok(events.some(e => e.type === 'backgroundReply' && e.text === 'after abort reply'), 'watcher should emit backgroundReply after aborted turn');

        // Failed turn -> foregroundActive must also be released
        events.length = 0;
        promptMode = 'fail';
        const ctx2 = makeContext(workspace, 'local-fg', 'req-fg2');
        const r2 = await service.chat({}, [{ role: 'user', content: 'fail me' }], [], ctx2);
        assert.equal(r2.status, 'failed');

        await fs.appendFile(logFile, JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', content: 'after fail reply' }) + '\n');
        await watcher.pollAll();
        assert.ok(events.some(e => e.type === 'backgroundReply' && e.text === 'after fail reply'), 'watcher should emit backgroundReply after failed turn');
      } finally {
        watcher.dispose();
        await service.dispose();
      }
    });
  });

  // 5. 三.13 Project MCP permits under full-access (unit + ai-antigravity integration)
  await test('project MCP grants callLimit permits under full-access and keeps callLimit cap', async () => {
    const scope = {
      projectId: 'proj-mcp',
      workspaceRoot: 'fixture-root',
      sessionId: 'sess-mcp',
      generation: 1,
      round: 1,
      requestId: 'req-mcp',
    };
    let calls = 0;
    const mcp = createProjectMcp({
      maxCalls: 2,
      projectTree: () => ({ ok: true, n: ++calls }),
    });
    try {
      const [server] = await mcp.servers(scope, 1);

      // Default (non-full-access) starts at permits: 0
      assert.equal(mcp.activate(scope, 1), true);
      const denied = await mcpPost(server, 'tools/call', { name: projectTreeToolName, arguments: {} });
      assert.equal(denied.result.isError, true);
      assert.equal(calls, 0);
      mcp.deactivate(scope, 1);

      // fullAccess: true starts at permits: callLimit (2)
      assert.equal(mcp.activate(scope, 1, { fullAccess: true }), true);
      const c1 = await mcpPost(server, 'tools/call', { name: projectTreeToolName, arguments: {} });
      assert.equal(JSON.parse(c1.result.content[0].text).n, 1);
      const c2 = await mcpPost(server, 'tools/call', { name: projectTreeToolName, arguments: {} });
      assert.equal(JSON.parse(c2.result.content[0].text).n, 2);

      // 3rd call must still be blocked by callLimit hard cap!
      const c3 = await mcpPost(server, 'tools/call', { name: projectTreeToolName, arguments: {} });
      assert.equal(c3.result.isError, true);
      assert.equal(calls, 2);
      mcp.deactivate(scope, 1);
    } finally {
      await mcp.dispose();
    }
  });

  await test('ai-antigravity passes fullAccess to projectMcp.activate based on conn.skipPermissions', async () => {
    await withTempWorkspace(async ({ workspace, storePath, cliDataDir }) => {
      let currentMode = 'ask';
      const activateCalls = [];
      const mockProjectMcp = {
        servers: async () => [],
        activate: (_scope, _gen, opts) => { activateCalls.push(opts); return true; },
        deactivate: () => {},
        matchesPermission: () => false,
        permit: () => false,
        retire: () => {},
        dispose: async () => {},
      };

      const makeMcpRpc = () => createFakeRpc({
        onRequest(method) {
          if (method === 'initialize') {
            return {
              protocolVersion: 1,
              agentCapabilities: { loadSession: true, mcpCapabilities: { http: true }, sessionCapabilities: { list: {}, resume: {} } },
              agentInfo: { name: 'fake-agy', version: '1.5.21' },
              authMethods: [],
            };
          }
          if (method === 'session/new') {
            return { sessionId: 'native-mcp-1', configOptions: makeModelOptions() };
          }
          if (method === 'session/list') {
            return { sessions: [{ sessionId: 'native-mcp-1', cwd: workspace }] };
          }
          if (method === 'session/load' || method === 'session/resume') {
            return { sessionId: 'native-mcp-1', configOptions: makeModelOptions() };
          }
          if (method === 'session/prompt') {
            return { stopReason: 'end_turn' };
          }
          return {};
        },
      });

      const service = createService({
        storePath,
        cliDataDir,
        projectMcp: mockProjectMcp,
        getPermissionMode: () => currentMode,
        runtime: stubRuntime(),
        connectFactory: async () => ({
          rpc: makeMcpRpc(),
          workerMode: true,
          capabilities: { loadSession: true, mcpCapabilities: { http: true }, sessionCapabilities: { list: {}, resume: {} } },
          agentInfo: { name: 'fake-agy', version: '1.5.21' },
          authMethods: [],
        }),
      });

      try {
        const cfg = { antigravityProjectMcpEnabled: true };
        await service.chat(cfg, [{ role: 'user', content: 'ask mode' }], [], makeContext(workspace, 'local-mcp', 'req-m1'));
        currentMode = 'full-access';
        await service.syncPermissionMode();
        await service.chat(cfg, [{ role: 'user', content: 'full access' }], [], makeContext(workspace, 'local-mcp', 'req-m2'));

        assert.deepEqual(activateCalls, [
          { fullAccess: false },
          { fullAccess: true },
        ]);
      } finally {
        await service.dispose();
      }
    });
  });

  console.log(`\nWave C-1 summary: ${passed} passed, ${failed} failed`);
})();
