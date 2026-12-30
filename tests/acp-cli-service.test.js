'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const { createService, normalizeSessionConfig, extractValidUsage, promptBlocksFromMessages } = require('../src/main/acp/acp-cli-service');
const { createDaemonServer } = require('../src/main/acp/acp-cli-daemon');
const acpPermissions = require('../src/main/acp/acp-permissions');
const { getProvider } = require('../src/main/acp/providers');

function makeTmpDir(prefix = 'acp-svc-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeMockAcpScript(dir) {
  const script = path.join(dir, 'mock-acp.js');
  const code = `
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });
const sessions = new Map();
let seq = 0;
let cancelled = false;
function send(obj) { process.stdout.write(JSON.stringify(obj) + '\\n'); }
rl.on('line', line => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    return send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: false }, sessionCapabilities: { list: {} } }, agentInfo: { name: 'mock', version: '1.0.0' } } });
  }
  if (msg.method === 'session/new') {
    const id = 'sess-' + (++seq);
    sessions.set(id, { cwd: msg.params.cwd, mcpServers: msg.params.mcpServers });
    return send({
      jsonrpc: '2.0', id: msg.id,
      result: {
        sessionId: id,
        models: { currentModelId: 'm1', availableModels: [{ modelId: 'm1', name: 'Model 1' }] },
        modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }, { id: 'bypass_permissions', name: 'Bypass' }] },
        configOptions: [{ id: 'thought_level', category: 'thought_level', name: 'Effort', currentValue: 'high', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] }],
      },
    });
  }
  if (msg.method === 'session/list') {
    return send({ jsonrpc: '2.0', id: msg.id, result: { sessions: [...sessions.entries()].map(([sessionId, v]) => ({ sessionId, cwd: v.cwd, title: 'Listed' })) } });
  }
  if (msg.method === 'session/load') {
    return send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: msg.params.sessionId, messages: [] } });
  }
  if (msg.method === 'session/set_model') {
    return send({ jsonrpc: '2.0', id: msg.id, result: { modelId: msg.params.modelId } });
  }
  if (msg.method === 'session/set_mode') {
    return send({ jsonrpc: '2.0', id: msg.id, result: {} });
  }
  if (msg.method === 'session/cancel') {
    cancelled = true;
    return;
  }
  if (msg.method === 'session/prompt') {
    const text = (msg.params.prompt || []).map(p => p.text || '').join('');
    // CodeBuddy-like null update custom notification
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: msg.params.sessionId, update: null } });
    if (text === 'RESTRICTED') {
      return send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: 'Internal error', data: { statusCode: 403, displayMsg: { zh: '账号存在异常行为，已被限制使用' }, traceId: 'SECRET_TRACE' } } });
    }
    if (text === 'SANDBOX_ERR') {
      return send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: 'Internal error', data: 'filesystem sandbox cannot be enforced on this executor' } });
    }
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'usage_update', used: 1200, size: 100000 } } });
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'OK' } } } });
    return send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: cancelled ? 'cancelled' : 'end_turn' } });
  }
});
`;
  fs.writeFileSync(script, code);
  return script;
}

test('normalizeSessionConfig strips elevated bypass modes from ordinary dropdown', () => {
  const opts = normalizeSessionConfig({
    modes: {
      currentModeId: 'bypassPermissions',
      availableModes: [
        { id: 'default', name: 'Ask' },
        { id: 'plan', name: 'Plan' },
        { id: 'bypassPermissions', name: 'Bypass' },
        { id: 'fullAccess', name: 'Full' },
      ],
    },
    models: {
      currentModelId: 'hy4std',
      availableModels: [{ modelId: 'hy4std', name: 'Hy4' }],
    },
  });
  const modeOpt = opts.find(o => o.category === 'mode');
  assert.ok(modeOpt);
  assert.deepEqual(modeOpt.options.map(o => o.value), ['default', 'plan']);
  assert.equal(modeOpt.currentValue, 'default');
  assert.equal(acpPermissions.isElevatedAcpMode('bypass_permissions'), true);
  assert.equal(acpPermissions.isElevatedAcpMode('plan'), false);
});

test('extractValidUsage rejects invalid or fake sizes', () => {
  assert.equal(extractValidUsage({ sessionUpdate: 'usage_update', used: 10, size: 0 }), null);
  assert.equal(extractValidUsage({ sessionUpdate: 'usage_update', used: -1, size: 1000 }), null);
  assert.deepEqual(extractValidUsage({ sessionUpdate: 'usage_update', used: 50, size: 1000 }), {
    sessionUpdate: 'usage_update',
    used: 50,
    size: 1000,
  });
});

test('provider error classifiers sanitize CodeBuddy 403/MethodNotFound and Trae sandbox setup', () => {
  const wb = getProvider('workbuddy-cli');
  const mErr = wb.classifyRemoteError({ code: -32603, message: 'Internal error', data: { details: 'Method not found: session/list' } }, 'session/list');
  assert.equal(mErr.kind, 'unsupportedMethod');
  const fErr = wb.classifyRemoteError({ code: -32603, message: 'Internal error', data: { statusCode: 403, displayMsg: { zh: '账号存在异常行为，已被限制使用' }, traceId: 'abc' } }, 'session/prompt');
  assert.equal(fErr.code, 'ACP_ACCOUNT_RESTRICTED');
  assert.equal(fErr.message, '账号存在异常行为，已被限制使用');

  const trae = getProvider('trae-cli');
  const sErr = trae.classifyRemoteError({ code: -32603, message: 'Internal error', data: 'filesystem sandbox cannot be enforced on this executor' }, 'session/new');
  assert.equal(sErr.code, 'ACP_SANDBOX_SETUP_REQUIRED');
  const nfTrae = trae.classifyRemoteError({ code: -32002, message: 'Resource not found' }, 'session/load');
  assert.equal(nfTrae.code, 'ACP_SESSION_NOT_FOUND');
  assert.equal(nfTrae.kind, 'sessionNotFound');
  const nfWb = wb.classifyRemoteError({ code: -32002, message: 'Resource not found' }, 'session/load');
  assert.equal(nfWb.code, 'ACP_SESSION_NOT_FOUND');
  assert.equal(nfWb.kind, 'sessionNotFound');
});

test('service lifecycle: inspect, null update tolerance, tombstone防复活, local session check, elevated mode block', async () => {
  const toolDir = makeTmpDir('acp-mock-');
  const projDir = makeTmpDir('acp-proj-');
  const dataDir = makeTmpDir('acp-data-');
  const script = writeMockAcpScript(toolDir);
  const resolveMock = async () => ({ command: process.execPath, baseArgs: [script], resolvedPath: script, source: 'explicit' });

  const wbSvc = createService({
    engineId: 'workbuddy-cli',
    dataDir,
    resolveExecImpl: resolveMock,
    spawnImpl: spawn,
    getPermissionMode: () => 'ask',
  });
  try {
    const scope = { workspaceRoot: projDir, projectId: projDir, sessionId: 's1', requestId: 'r1' };
    const info = await wbSvc.inspect({}, scope);
    assert.equal(info.ok, true);
    assert.equal(info.capabilities.image, false);
    const modeOpt = info.options.find(o => o.category === 'mode');
    assert.deepEqual(modeOpt.options.map(o => o.value), ['default', 'plan']);

    // Elevated mode switch rejected
    await assert.rejects(
      wbSvc.setConfig({}, scope, { mode: 'bypass_permissions' }),
      err => err.code === 'ACP_PERMISSION_DENIED'
    );

    // Unknown session rejected before hitting CodeBuddy's silent empty-session load
    await assert.rejects(
      wbSvc.openHistory({}, { ...scope, nativeSessionId: '00000000-0000-0000-0000-000000000000' }),
      err => err.code === 'ACP_SESSION_NOT_FOUND'
    );

    // Normal chat works even when server emits params.update === null
    const chunks = [];
    const rOk = await wbSvc.chat({}, [{ role: 'user', content: 'hi' }], [], scope, e => chunks.push(e));
    assert.equal(rOk.ok, true);
    assert.equal(rOk.status, 'completed');
    assert.equal(rOk.finishReason, 'stop');
    assert.deepEqual(rOk.toolCalls, []);
    assert.ok(chunks.some(c => c.type === 'usage' && c.usage.used === 1200));

    // Delete writes tombstone -> listHistory does not resurrect even though mock session/list returns it
    await wbSvc.deleteHistory({}, { ...scope, nativeSessionId: info.nativeSessionId });
    const listAfter = await wbSvc.listHistory({}, scope, { allWorkspaces: true });
    assert.equal(listAfter.sessions.some(s => s.nativeSessionId === info.nativeSessionId), false);

    // Outbox queue prioritize fallback reported explicitly on workbuddy (supportsSteering === false)
    const q1 = await wbSvc.changeInput({}, scope, { kind: 'enqueue', text: 'first' });
    const q2 = await wbSvc.changeInput({}, scope, { kind: 'enqueue', text: 'second' });
    const steered = await wbSvc.changeInput({}, scope, { kind: 'steer', itemId: q2.item.id });
    assert.equal(steered.mode, 'prioritize');
    assert.equal(steered.queue.items[0].id, q2.item.id);
    assert.equal(steered.queue.items[1].id, q1.item.id);
  } finally {
    await wbSvc.dispose();
    fs.rmSync(toolDir, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('daemon rejects non-whitelisted engineId', async () => {
  const dir = makeTmpDir('acp-daemon-');
  try {
    await assert.rejects(
      createDaemonServer({ engineId: 'arbitrary-cmd', stateDir: dir }),
      err => err.code === 'INVALID_ACP_ENGINE'
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('G1-04: promptBlocksFromMessages handles image_url data URLs, _dshAttachments, and unsupported image error', () => {
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  // pure image allowed
  const pure = promptBlocksFromMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: tinyPng } }] }], { allowImage: true });
  assert.equal(pure.length, 1);
  assert.equal(pure[0].type, 'image');
  assert.equal(pure[0].mimeType, 'image/png');
  // text + image + _dshAttachments
  const mixed = promptBlocksFromMessages([{
    role: 'user',
    content: [{ type: 'text', text: 'Explain this' }, { type: 'image_url', image_url: { url: tinyPng } }],
    _dshAttachments: [{ path: 'src/a.js', content: 'const x = 1;' }],
  }], { allowImage: true });
  assert.equal(mixed.length, 3);
  assert.match(mixed[0].text, /src\/a\.js/);
  assert.equal(mixed[1].text, 'Explain this');
  assert.equal(mixed[2].type, 'image');
  // image rejected when unsupported
  assert.throws(
    () => promptBlocksFromMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: tinyPng } }] }], { allowImage: false }),
    err => err.code === 'ACP_IMAGE_UNSUPPORTED'
  );
});

test('G1-07/G1-08: outbox paused guard, empty edit reject, exact outbox key delete, native-only rename upsert', async () => {
  const dataDir = makeTmpDir('acp-q-');
  const projA = makeTmpDir('acp-pa-');
  const projB = makeTmpDir('acp-pb-');
  const svc = createService({ engineId: 'workbuddy-cli', dataDir });
  try {
    const scopeA = { workspaceRoot: projA, projectId: projA, sessionId: 'same-id' };
    const scopeB = { workspaceRoot: projB, projectId: projB, sessionId: 'same-id' };
    const qA = await svc.changeInput({}, scopeA, { kind: 'enqueue', text: 'hello A' });
    await svc.changeInput({}, scopeB, { kind: 'enqueue', text: 'hello B' });

    // Edit rejects empty/whitespace text
    await assert.rejects(
      svc.changeInput({}, scopeA, { kind: 'edit', itemId: qA.item.id, text: '   ' }),
      err => err.code === 'INVALID_ACP_INPUT'
    );

    // Pause blocks dispatchQueued
    await svc.changeInput({}, scopeA, { kind: 'pause' });
    await assert.rejects(
      svc.dispatchQueued({}, scopeA, qA.item.id),
      err => err.code === 'ACP_QUEUE_STALE'
    );

    // Delete scopeA removes ONLY scopeA outbox, not scopeB with same sessionId
    await svc.deleteHistory({}, scopeA);
    const listB = await svc.changeInput({}, scopeB, { kind: 'list' });
    assert.equal(listB.queue.items.length, 1);

    // Native-only rename upserts metadata override
    const ren = await svc.renameHistory({}, { ...scopeB, nativeSessionId: 'native-only-99' }, 'Renamed Native');
    assert.equal(ren.ok, true);
    const hist = await svc.listHistory({}, scopeB, { allWorkspaces: true });
    assert.ok(hist.sessions.some(s => s.nativeSessionId === 'native-only-99' && s.title === 'Renamed Native'));
  } finally {
    await svc.dispose();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(projA, { recursive: true, force: true });
    fs.rmSync(projB, { recursive: true, force: true });
  }
});

test('G1-03: allow_always is never mapped to allow_once in IPC permission review', async () => {
  const { createIpc } = require('../src/main/acp/acp-cli-ipc');
  const projDir = makeTmpDir('acp-perm-');
  let captured = null;
  let repliedOption = 'unset';
  const handlers = new Map();
  const mockIpcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  const mockSvc = {
    permissionRequest: () => ({
      ok: true,
      canAllow: false,
      choices: [{ kind: 'allow_always', optionId: 'perm-always' }, { kind: 'reject_once', optionId: 'rej-1' }],
      toolCall: { title: 'Edit file', rawInput: { path: 'a.js', content: 'x' } },
      signal: new AbortController().signal,
    }),
    permissionResult: (_scope, _id, optId) => { repliedOption = optId; return { ok: true }; },
  };
  createIpc({
    ipcMain: mockIpcMain,
    services: { 'trae-cli': mockSvc },
    sender: () => 1,
    readView: async () => ({ engine: 'trae-cli', sessionId: 's1', rootId: projDir, projectId: projDir }),
    assertRun: () => ({ owner: 1, scope: { requestId: 'r1', sessionId: 's1', rootId: projDir, workspaceRoot: projDir, projectId: projDir } }),
    openApproval: async (_o, _s, req) => { captured = req; return { approved: true }; },
  });
  try {
    const fn = handlers.get('ai:acp-review');
    await fn({}, 'trae-cli', { requestId: 'r1', sessionId: 's1' }, 'pid-1');
    assert.equal(captured.canAllow, false);
    assert.equal(repliedOption, 'rej-1');
  } finally {
    fs.rmSync(projDir, { recursive: true, force: true });
  }
});

test('terminal-action IPC forwards validated workspace cwd to openTerminalAction', async () => {
  const { createIpc } = require('../src/main/acp/acp-cli-ipc');
  const projDir = makeTmpDir('acp-term-');
  const realProj = (fs.realpathSync.native || fs.realpathSync)(projDir);
  let resolvedProjectRoot = null;
  let launchPayload = null;
  const handlers = new Map();
  createIpc({
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    services: {
      'trae-cli': {
        resolveTerminalLaunch: async (action, _cfg, projectRoot) => {
          resolvedProjectRoot = projectRoot;
          return { command: 'traex.exe', args: action === 'sandbox-setup' ? [] : ['login'] };
        },
      },
    },
    sender: () => 1,
    readView: async () => ({ engine: 'trae-cli', sessionId: 's1', rootId: projDir, projectId: projDir }),
    openTerminalAction: async payload => { launchPayload = payload; return { ok: true, launched: true }; },
  });
  try {
    const fn = handlers.get('ai:acp-terminal-action');
    const res = await fn({}, 'trae-cli', 'sandbox-setup', { engine: 'trae-cli' });
    assert.equal(res.ok, true);
    assert.equal(resolvedProjectRoot, realProj);
    assert.equal(launchPayload.cwd, realProj);
    assert.deepEqual(launchPayload.args, []);
  } finally {
    fs.rmSync(projDir, { recursive: true, force: true });
  }
});

test('openHistory captures replayed user/agent message chunks during session/load', async () => {
  const toolDir = makeTmpDir('acp-replay-mock-');
  const projDir = makeTmpDir('acp-replay-proj-');
  const dataDir = makeTmpDir('acp-replay-data-');
  const mockPath = path.join(toolDir, 'replay-mock.js');
  fs.writeFileSync(mockPath, `
    const readline = require('node:readline');
    const rl = readline.createInterface({ input: process.stdin });
    const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n');
    rl.on('line', line => {
      const m = JSON.parse(line);
      if (m.method === 'initialize') {
        send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: {} } } });
      } else if (m.method === 'session/load') {
        const sid = m.params.sessionId;
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '你' } } } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '好' } } } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking' } } } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '联' } } } });
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '通' } } } });
        send({ jsonrpc: '2.0', id: m.id, result: { models: { currentModelId: 'm1', availableModels: [{ modelId: 'm1', name: 'M1' }] } } });
      }
    });
  `, 'utf8');
  const svc = createService({
    engineId: 'trae-cli',
    dataDir,
    resolveExecImpl: async () => ({ command: process.execPath, baseArgs: [mockPath], resolvedPath: mockPath, source: 'explicit' }),
    spawnImpl: spawn,
    getPermissionMode: () => 'ask',
  });
  try {
    const scope = { workspaceRoot: projDir, projectId: projDir, sessionId: 's-replay', nativeSessionId: 'native-replay-1' };
    const res = await svc.openHistory({}, scope);
    assert.equal(res.ok, true);
    assert.deepEqual(res.messages, [
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '联通' },
    ]);
  } finally {
    await svc.dispose();
    fs.rmSync(toolDir, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('ensureNativeSession applies saved model and reasoning preferences on session/new and skips unknown values', async () => {
  const toolDir = makeTmpDir('acp-pref-mock-');
  const projDir = makeTmpDir('acp-pref-proj-');
  const dataDir = makeTmpDir('acp-pref-data-');
  const mockPath = path.join(toolDir, 'pref-mock.js');
  const logFile = path.join(toolDir, 'rpc.log');
  fs.writeFileSync(mockPath, `
    const fs = require('node:fs');
    const readline = require('node:readline');
    const rl = readline.createInterface({ input: process.stdin });
    const log = entry => fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(entry) + '\\n');
    const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n');
    let curModel = 'm1';
    let curEffort = 'high';
    const buildOpts = () => ([
      { id: 'model', category: 'model', name: 'Model', currentValue: curModel, options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] },
      { id: 'reasoning_effort', category: 'thought_level', name: 'Effort', currentValue: curEffort, options: curModel === 'm2' ? [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] : [{ value: 'high', name: 'High' }] },
    ]);
    rl.on('line', line => {
      const m = JSON.parse(line);
      log({ method: m.method, params: m.params });
      if (m.method === 'initialize') {
        send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: {} } } });
      } else if (m.method === 'session/new') {
        send({ jsonrpc: '2.0', id: m.id, result: { sessionId: 'pref-sess-1', configOptions: buildOpts() } });
      } else if (m.method === 'session/set_config_option') {
        if (m.params.configId === 'model') curModel = m.params.value;
        if (m.params.configId === 'reasoning_effort') curEffort = m.params.value;
        send({ jsonrpc: '2.0', id: m.id, result: { configOptions: buildOpts() } });
      } else if (m.method === 'session/prompt') {
        send({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } });
      }
    });
  `, 'utf8');
  const svc = createService({
    engineId: 'trae-cli',
    dataDir,
    resolveExecImpl: async () => ({ command: process.execPath, baseArgs: [mockPath], resolvedPath: mockPath, source: 'explicit' }),
    spawnImpl: spawn,
    getPermissionMode: () => 'ask',
  });
  try {
    const scope = { workspaceRoot: projDir, projectId: projDir, sessionId: 's-pref', requestId: 'r-pref' };
    const r1 = await svc.chat({ traeModel: 'm2', traeReasoning: 'low' }, [{ role: 'user', content: 'hi' }], [], scope, () => {});
    assert.equal(r1.ok, true);
    const events = fs.readFileSync(logFile, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    const seq = events.filter(e => ['session/new', 'session/set_config_option', 'session/prompt'].includes(e.method));
    assert.deepEqual(seq.map(e => e.method), ['session/new', 'session/set_config_option', 'session/set_config_option', 'session/prompt']);
    assert.equal(seq[1].params.configId, 'model');
    assert.equal(seq[1].params.value, 'm2');
    assert.equal(seq[2].params.configId, 'reasoning_effort');
    assert.equal(seq[2].params.value, 'low');

    // Unknown model should be skipped without throwing
    const r2 = await svc.chat({ traeModel: 'does-not-exist', traeReasoning: 'invalid' }, [{ role: 'user', content: 'hi2' }], [], { ...scope, sessionId: 's-pref-2', requestId: 'r-pref-2' }, () => {});
    assert.equal(r2.ok, true);
  } finally {
    await svc.dispose();
    fs.rmSync(toolDir, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('E2E-02/E2E-03/E2E-04: catalog filtering, full-access allow_once auto-approval, and pre-prompt abort', async () => {
  const toolDir = makeTmpDir('acp-e2e-mock-');
  const projDir = makeTmpDir('acp-e2e-proj-');
  const dataDir = makeTmpDir('acp-e2e-data-');
  const mockPath = path.join(toolDir, 'e2e-mock.js');
  fs.writeFileSync(mockPath, `
    const readline = require('node:readline');
    const rl = readline.createInterface({ input: process.stdin });
    const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n');
    let seq = 0;
    let permOutcome = null;
    rl.on('line', line => {
      const m = JSON.parse(line);
      if (m.method === 'initialize') {
        send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: {}, sessionCapabilities: { list: {} } } } });
      } else if (m.method === 'session/new') {
        send({ jsonrpc: '2.0', id: m.id, result: { sessionId: 'nid-' + (++seq), models: { currentModelId: 'm1', availableModels: [{ modelId: 'm1', name: 'M1' }] } } });
      } else if (m.method === 'session/list') {
        send({ jsonrpc: '2.0', id: m.id, result: { sessions: [{ sessionId: 'nid-1', cwd: m.params.cwd || '', title: '' }, { sessionId: 'nid-blank', cwd: m.params.cwd || '', title: '' }, { sessionId: 'nid-2', cwd: m.params.cwd || '', title: 'Real chat' }] } });
      } else if (m.method === 'session/prompt') {
        send({ jsonrpc: '2.0', id: 'perm-1', method: 'session/request_permission', params: { sessionId: m.params.sessionId, toolCall: { title: 'run' }, options: [{ kind: 'allow_once', optionId: 'opt-allow' }, { kind: 'reject_once', optionId: 'opt-deny' }] } });
        m._pending = setTimeout(() => {
          send({ jsonrpc: '2.0', id: m.id, result: { stopReason: permOutcome === 'opt-allow' ? 'end_turn' : 'refusal' } });
        }, 40);
      } else if (m.id === 'perm-1' && m.result) {
        permOutcome = m.result.outcome?.optionId || null;
      }
    });
  `, 'utf8');
  const svc = createService({
    engineId: 'trae-cli',
    dataDir,
    resolveExecImpl: async () => ({ command: process.execPath, baseArgs: [mockPath], resolvedPath: mockPath, source: 'explicit' }),
    spawnImpl: spawn,
    getPermissionMode: () => 'full-access',
  });
  try {
    // 1. Inspect with catalog sessionId creates nid-1 (empty catalog session)
    await svc.inspect({}, { workspaceRoot: projDir, projectId: projDir, sessionId: 'trae-cli-catalog' });
    // 2. Real chat creates nid-2, auto-approves allow_once without emitting permission card, returns finishReason:'stop', toolCalls:[]
    const emitted = [];
    const r = await svc.chat({}, [{ role: 'user', content: 'Real chat' }], [], { workspaceRoot: projDir, projectId: projDir, sessionId: 'real-1', requestId: 'req-real-1' }, ev => emitted.push(ev.type));
    assert.equal(r.ok, true);
    assert.equal(r.finishReason, 'stop');
    assert.deepEqual(r.toolCalls, []);
    assert.equal(emitted.includes('permission'), false);
    // 3. listHistory hides catalog nid-1 and blank nid-blank, keeping nid-2
    const hist = await svc.listHistory({}, { workspaceRoot: projDir, projectId: projDir, sessionId: 'real-1' });
    assert.deepEqual(hist.sessions.map(s => s.nativeSessionId), ['nid-2']);
    // 4. Pre-prompt abort returns true immediately
    const slowSvc = createService({
      engineId: 'trae-cli',
      dataDir,
      resolveExecImpl: async () => { await new Promise(res => setTimeout(res, 120)); return { command: process.execPath, baseArgs: [mockPath], resolvedPath: mockPath, source: 'explicit' }; },
      spawnImpl: spawn,
      getPermissionMode: () => 'ask',
    });
    try {
      const pChat = slowSvc.chat({}, [{ role: 'user', content: 'cancel early' }], [], { workspaceRoot: projDir, projectId: projDir, sessionId: 'real-2', requestId: 'req-early-1' }, () => {});
      await new Promise(res => setTimeout(res, 20));
      const aborted = await slowSvc.abort('req-early-1');
      assert.equal(aborted, true);
      const rCancel = await pChat;
      assert.equal(rCancel.cancelled, true);
      assert.equal(rCancel.finishReason, 'cancelled');
    } finally {
      await slowSvc.dispose();
    }
  } finally {
    await svc.dispose();
    fs.rmSync(toolDir, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('ensureWorker coalesces concurrent spawns and idle timeout reclaims idle workers only', async () => {
  const toolDir = makeTmpDir('acp-idle-mock-');
  const projDir = makeTmpDir('acp-idle-proj-');
  const dataDir = makeTmpDir('acp-idle-data-');
  const mockPath = path.join(toolDir, 'idle-mock.js');
  fs.writeFileSync(mockPath, `
    const readline = require('node:readline');
    const rl = readline.createInterface({ input: process.stdin });
    const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n');
    rl.on('line', line => {
      const m = JSON.parse(line);
      if (m.method === 'initialize') {
        setTimeout(() => {
          send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: {}, sessionCapabilities: { list: {} } } } });
        }, 50);
      } else if (m.method === 'session/new') {
        send({ jsonrpc: '2.0', id: m.id, result: { sessionId: 'nid-idle-1', models: { currentModelId: 'm1', availableModels: [{ modelId: 'm1', name: 'M1' }] } } });
      } else if (m.method === 'session/list') {
        send({ jsonrpc: '2.0', id: m.id, result: { sessions: [] } });
      } else if (m.method === 'session/prompt') {
        setTimeout(() => {
          send({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } });
        }, 260);
      }
    });
  `, 'utf8');
  let spawns = 0;
  let idleMs = 150;
  const events = [];
  const svc = createService({
    engineId: 'trae-cli',
    dataDir,
    resolveExecImpl: async () => ({ command: process.execPath, baseArgs: [mockPath], resolvedPath: mockPath, source: 'explicit' }),
    spawnImpl: (...args) => { spawns++; return spawn(...args); },
    getIdleTimeoutMs: () => idleMs,
    onEvent: ev => events.push(ev),
  });
  try {
    // 1. Concurrent inspect + listHistory must spawn EXACTLY ONE worker
    const scope = { workspaceRoot: projDir, projectId: projDir, sessionId: 's-idle-1' };
    await Promise.all([
      svc.inspect({}, scope),
      svc.inspect({}, scope),
      svc.listHistory({}, scope),
    ]);
    assert.equal(spawns, 1, 'concurrent ensureWorker calls must coalesce into 1 spawn');
    assert.equal(svc._internal.workers.size, 1);

    // 2. While chat() is running past idleMs, worker must NOT be reclaimed
    const chatPromise = svc.chat({}, [{ role: 'user', content: 'hold open' }], [], { ...scope, requestId: 'r-hold-1' }, () => {});
    await new Promise(res => setTimeout(res, 200));
    assert.equal(svc._internal.workers.size, 1, 'busy worker must not be reclaimed');
    const chatRes = await chatPromise;
    assert.equal(chatRes.ok, true);

    // 3. Disabling idle timeout via refreshIdleTimers(0) prevents reclaim
    idleMs = 0;
    svc.refreshIdleTimers();
    await new Promise(res => setTimeout(res, 220));
    assert.equal(svc._internal.workers.size, 1, 'worker must stay alive when idle timeout is 0');

    // 4. Re-enabling idle timeout reclaims the idle worker cleanly
    idleMs = 100;
    svc.refreshIdleTimers();
    await new Promise(res => setTimeout(res, 260));
    assert.equal(svc._internal.workers.size, 0, 'idle worker must be reclaimed after timeout');
    assert.ok(events.some(ev => ev.type === 'idleReclaimed'));
  } finally {
    await svc.dispose();
    fs.rmSync(toolDir, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
