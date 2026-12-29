'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const { createService, normalizeSessionConfig, extractValidUsage } = require('../src/main/acp/acp-cli-service');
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
