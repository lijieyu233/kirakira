'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

const { createAcpWorkbenchMcp, MAX_OUTPUT_BYTES, truncateUtf8 } = require('../src/main/acp/acp-workbench-mcp');
const { createService } = require('../src/main/acp/acp-cli-service');

function httpPost(url, { headers = {}, body = '', hostOverride } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
        ...(hostOverride ? { Host: hostOverride } : {}),
      },
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch {}
        resolve({ status: res.statusCode, text, json });
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function headerMap(serverConfig) {
  return Object.fromEntries(serverConfig.headers.map(h => [h.name, h.value]));
}

test('ACP HTTP MCP 安全防护：双令牌、Host、Origin、超大请求体与服务器超时参数', async () => {
  const mcp = createAcpWorkbenchMcp({
    getToolkitPolicy: () => ({}),
    dispatchTool: async () => ({ ok: true, text: 'ok' }),
  });
  try {
    await mcp.ensureStarted();
    const srv = mcp._internal.getServer();
    assert.equal(srv.headersTimeout, 5000);
    assert.equal(srv.requestTimeout, 10000);
    assert.equal(srv.maxConnections, 32);

    const reg = mcp.registerSession('sess-sec', { engineId: 'trae-cli', pageContext: { projectContext: true } });
    const hdrs = headerMap(reg.serverConfig);
    const url = reg.serverConfig.url;
    const pingBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });

    // 错误 Bearer Token
    const r1 = await httpPost(url, { headers: { ...hdrs, Authorization: 'Bearer ' + '0'.repeat(64) }, body: pingBody });
    assert.equal(r1.status, 403);

    // 错误 Session Token
    const r2 = await httpPost(url, { headers: { ...hdrs, 'X-MyIDE-Session': 'f'.repeat(48) }, body: pingBody });
    assert.equal(r2.status, 403);

    // 携带 Origin
    const r3 = await httpPost(url, { headers: { ...hdrs, Origin: 'https://evil.example' }, body: pingBody });
    assert.equal(r3.status, 403);

    // 伪造 Host
    const r4 = await httpPost(url, { headers: hdrs, hostOverride: 'evil.example:80', body: pingBody });
    assert.equal(r4.status, 404);

    // 超大请求体 (>2 MiB)
    const bigBody = 'x'.repeat(2 * 1024 * 1024 + 64);
    const r5 = await httpPost(url, { headers: hdrs, body: bigBody });
    assert.equal(r5.status, 413);

    // 协议版本协商
    const initRes = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-11-25' } }),
    });
    assert.equal(initRes.status, 200);
    assert.equal(initRes.json.result.protocolVersion, '2025-11-25');
    assert.equal(initRes.json.result.serverInfo.name, 'kirakira');

    const initFallback = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'initialize', params: { protocolVersion: '1999-01-01' } }),
    });
    assert.equal(initFallback.json.result.protocolVersion, '2025-03-26');
  } finally {
    await mcp.dispose();
  }
});

test('ACP HTTP MCP tools/list 与 tools/call：活跃 run 绑定、策略硬拦截与参数级只读', async () => {
  let policy = {
    browser: 'enabled',
    database: 'readonly',
    ssh: 'disabled',
    launch: 'enabled',
    study: 'enabled',
    reader: 'enabled',
    editor: 'enabled',
  };
  const calls = [];
  const mcp = createAcpWorkbenchMcp({
    getToolkitPolicy: () => policy,
    dispatchTool: async payload => {
      calls.push(payload);
      if (payload.name === 'browser_state') {
        return { ok: true, text: 'A'.repeat(MAX_OUTPUT_BYTES + 2048) };
      }
      return { ok: true, text: 'executed:' + payload.name };
    },
  });
  try {
    await mcp.ensureStarted();
    const reg = mcp.registerSession('sess-1', { engineId: 'trae-cli', pageContext: { projectContext: true } });
    const hdrs = headerMap(reg.serverConfig);
    const url = reg.serverConfig.url;

    // 无活跃 run 时拒绝 tools/call
    const noRun = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'browser_state', arguments: {} } }),
    });
    assert.equal(noRun.json.error.code, -32000);
    assert.equal(calls.length, 0);

    // tools/list 按策略与 pageContext 过滤
    const listFull = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    const names = listFull.json.result.tools.map(t => t.name);
    assert.ok(names.includes('browser_state'));
    assert.ok(names.includes('database_query'));
    assert.ok(!names.includes('database_connect'));
    assert.ok(!names.includes('ssh_sessions'));
    assert.ok(names.includes('outline_read'));

    mcp.updateSessionPage('sess-1', { projectContext: false });
    const listDetached = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
    });
    const detachedNames = listDetached.json.result.tools.map(t => t.name);
    assert.ok(!detachedNames.includes('outline_read'));
    assert.ok(!detachedNames.includes('editor_state'));
    mcp.updateSessionPage('sess-1', { projectContext: true });

    // 激活 run
    const ac = new AbortController();
    mcp.activateRun('sess-1', {
      requestId: 'req-1',
      sessionId: 's-1',
      authContext: { requestId: 'req-1', sessionId: 's-1', rootId: 'D:/proj', generation: 1, round: 0 },
      abortController: ac,
    });

    // disabled 域硬拦截
    const sshDenied = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'ssh_sessions', arguments: {} } }),
    });
    assert.equal(sshDenied.json.result.isError, true);

    // readonly 下 database_query write:true 被拦，write:false 放行
    const dbWriteDenied = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'database_query', arguments: { connection: 'c1', sql: 'DELETE FROM t', write: true } } }),
    });
    assert.equal(dbWriteDenied.json.result.isError, true);

    const dbReadOk = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'database_query', arguments: { connection: 'c1', sql: 'SELECT 1', write: false } } }),
    });
    assert.equal(dbReadOk.json.result.isError, false);
    assert.equal(dbReadOk.json.result.content[0].text, 'executed:database_query');

    // readonly 下 database_job export 被拦，read 放行
    const jobExportDenied = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'database_job', arguments: { job: 'j1', operation: 'export' } } }),
    });
    assert.equal(jobExportDenied.json.result.isError, true);

    const jobReadOk = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'database_job', arguments: { job: 'j1', operation: 'read' } } }),
    });
    assert.equal(jobReadOk.json.result.isError, false);

    // 超 100 KiB 输出安全截断
    const bigOut = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'browser_state', arguments: {} } }),
    });
    assert.equal(bigOut.json.result.isError, false);
    assert.ok(Buffer.byteLength(bigOut.json.result.content[0].text, 'utf8') <= MAX_OUTPUT_BYTES);

    // run 结束后拒绝 tools/call
    mcp.deactivateRun('sess-1', 'req-1');
    const afterEnd = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'browser_state', arguments: {} } }),
    });
    assert.equal(afterEnd.json.error.code, -32000);
  } finally {
    await mcp.dispose();
  }
});

test('acp-cli-service 集成：mcpCapabilities 透出、session/new 注入与 kirakira 边界放行', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-acp-mcp-test-'));
  const observed = { newParams: [], permOutcomes: [] };
  const mcp = createAcpWorkbenchMcp({
    getToolkitPolicy: () => ({ browser: 'enabled', database: 'disabled', ssh: 'disabled', launch: 'disabled', study: 'disabled', reader: 'disabled', editor: 'disabled' }),
    dispatchTool: async () => ({ ok: true, text: 'ok' }),
  });

  function createFakeSpawn(httpMcpSupported) {
    return () => {
      const { EventEmitter } = require('node:events');
      const { PassThrough } = require('node:stream');
      const proc = new EventEmitter();
      proc.pid = 99999;
      proc.exitCode = null;
      proc.killed = false;
      proc.stdin = new PassThrough();
      proc.stdout = new PassThrough();
      proc.stderr = new PassThrough();
      proc.kill = () => { proc.killed = true; proc.exitCode = 0; proc.emit('exit', 0, null); };

      let buf = '';
      proc.stdin.on('data', chunk => {
        buf += chunk.toString('utf8');
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const msg = JSON.parse(line);
          if (msg.method === 'initialize') {
            proc.stdout.write(JSON.stringify({
              jsonrpc: '2.0',
              id: msg.id,
              result: {
                protocolVersion: 1,
                agentCapabilities: {
                  loadSession: true,
                  mcpCapabilities: { http: httpMcpSupported, sse: false },
                },
                agentInfo: { name: 'fake-acp', version: '1.0.0' },
              },
            }) + '\n');
          } else if (msg.method === 'session/new') {
            observed.newParams.push(msg.params);
            proc.stdout.write(JSON.stringify({
              jsonrpc: '2.0',
              id: msg.id,
              result: { sessionId: 'native-1', configOptions: [] },
            }) + '\n');
          } else if (msg.method === 'session/prompt') {
            // 模拟 CLI 发起 kirakira MCP 工具权限询问，验证被 CLI 边界直接放行 allow_once
            proc.stdout.write(JSON.stringify({
              jsonrpc: '2.0',
              id: 77,
              method: 'session/request_permission',
              params: {
                sessionId: msg.params.sessionId,
                toolCall: { title: 'mcp__kirakira__browser_state', rawInput: {} },
                options: [
                  { optionId: 'allow_1', kind: 'allow_once', name: 'Allow once' },
                  { optionId: 'deny_1', kind: 'reject_once', name: 'Deny' },
                ],
              },
            }) + '\n');
            setTimeout(() => {
              proc.stdout.write(JSON.stringify({
                jsonrpc: '2.0',
                id: msg.id,
                result: { stopReason: 'end_turn' },
              }) + '\n');
            }, 30);
          } else if (msg.id === 77) {
            observed.permOutcomes.push(msg.result);
          }
        }
      });
      return proc;
    };
  }

  try {
    const svc = createService({
      engineId: 'workbuddy-cli',
      dataDir: tmpDir,
      workbenchMcp: mcp,
      resolveExecImpl: async () => ({ command: process.execPath, baseArgs: [], resolvedPath: process.execPath }),
      spawnImpl: createFakeSpawn(true),
      getPermissionMode: () => 'ask',
    });

    const events = [];
    const res = await svc.chat({}, [{ role: 'user', content: 'hi' }], [], {
      requestId: 'r-1',
      sessionId: 's-1',
      workspaceRoot: tmpDir,
      projectId: tmpDir,
      page: { projectContext: true },
    }, e => events.push(e));

    assert.equal(res.ok, true);
    assert.equal(observed.newParams.length, 1);
    assert.equal(observed.newParams[0].mcpServers.length, 1);
    assert.equal(observed.newParams[0].mcpServers[0].name, 'kirakira');
    assert.equal(observed.permOutcomes.length, 1);
    assert.deepEqual(observed.permOutcomes[0], { outcome: { outcome: 'selected', optionId: 'allow_1' } });
    // 不应向 UI 弹 CLI 原生 permission 卡
    assert.equal(events.some(e => e.type === 'permission'), false);

    assert.equal(mcp.isKnownKirakiraMcpTool('mcp__kirakira__browser_state'), true);
    assert.equal(mcp.isKnownKirakiraMcpTool('mcp_kirakira_browser_state'), true);
    assert.equal(mcp.isKnownKirakiraMcpTool('mcp__kirakira__git_state'), false);

    await svc.dispose();

    // 不支持 HTTP MCP 时降级为空数组
    const observedNoMcp = [];
    const svc2 = createService({
      engineId: 'workbuddy-cli',
      dataDir: path.join(tmpDir, 'nomcp'),
      workbenchMcp: mcp,
      resolveExecImpl: async () => ({ command: process.execPath, baseArgs: [], resolvedPath: process.execPath }),
      spawnImpl: () => {
        const p = createFakeSpawn(false)();
        const origWrite = p.stdin.write.bind(p.stdin);
        p.stdin.write = (data, ...rest) => {
          const s = String(data);
          if (s.includes('session/new')) observedNoMcp.push(JSON.parse(s.trim()).params);
          return origWrite(data, ...rest);
        };
        return p;
      },
      getPermissionMode: () => 'ask',
    });
    await svc2.chat({}, [{ role: 'user', content: 'hi' }], [], {
      requestId: 'r-2',
      sessionId: 's-2',
      workspaceRoot: tmpDir,
      projectId: tmpDir,
      page: { projectContext: true },
    }, () => {});
    assert.deepEqual(observedNoMcp[0].mcpServers, []);
    await svc2.dispose();
  } finally {
    await mcp.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ACP HTTP MCP 取消后不执行（Q-09）：abort 或停用后禁止触发 dispatchTool', async () => {
  const invoked = [];
  let releaseFirst;
  const firstStarted = new Promise(resolve => {
    releaseFirst = resolve;
  });
  let unblockFirst;
  const firstGate = new Promise(resolve => {
    unblockFirst = resolve;
  });

  const mcp = createAcpWorkbenchMcp({
    getToolkitPolicy: () => ({ browser: 'enabled' }),
    dispatchTool: async payload => {
      invoked.push(payload.name + ':' + (payload.args?.ref || ''));
      if (payload.args?.ref === 'first') {
        releaseFirst();
        await firstGate;
      }
      return { ok: true, text: 'done:' + payload.args?.ref };
    },
  });

  try {
    await mcp.ensureStarted();
    const reg = mcp.registerSession('sess-cancel', { engineId: 'trae-cli', pageContext: { projectContext: true } });
    const hdrs = headerMap(reg.serverConfig);
    const url = reg.serverConfig.url;

    const ac = new AbortController();
    mcp.activateRun('sess-cancel', {
      requestId: 'req-c1',
      sessionId: 's-c1',
      authContext: { requestId: 'req-c1', sessionId: 's-c1', rootId: 'D:/proj', generation: 1, round: 0 },
      abortController: ac,
    });

    // 1) 发起首个写调用并等待进入 dispatch，再排队第二个写调用，随后 abort
    const p1 = httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'browser_click', arguments: { ref: 'first' } } }),
    });
    await firstStarted;
    const p2 = httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'browser_click', arguments: { ref: 'queued' } } }),
    });
    // 给 p2 一个事件循环周期进入 writeQueue
    await new Promise(resolve => setTimeout(resolve, 25));
    ac.abort();
    unblockFirst();

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.json.error.code, -32000);
    assert.equal(r2.json.error.code, -32000);
    assert.deepEqual(invoked, ['browser_click:first']);

    // 2) abort 后再发调用，直接拦截且不执行 dispatchTool
    const r3 = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'browser_state', arguments: {} } }),
    });
    assert.equal(r3.json.error.code, -32000);
    assert.deepEqual(invoked, ['browser_click:first']);

    // 3) deactivateRun 后发起新调用也不执行
    mcp.deactivateRun('sess-cancel', 'req-c1');
    const r4 = await httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'browser_state', arguments: {} } }),
    });
    assert.equal(r4.json.error.code, -32000);
    assert.deepEqual(invoked, ['browser_click:first']);
  } finally {
    await mcp.dispose();
  }
});

test('ACP HTTP MCP 写操作并发串行（Q-09）：同一会话多个写调用严格排队执行', async () => {
  const timeline = [];
  const mcp = createAcpWorkbenchMcp({
    getToolkitPolicy: () => ({ browser: 'enabled' }),
    dispatchTool: async payload => {
      const id = payload.args?.ref;
      timeline.push(`start:${id}`);
      await new Promise(resolve => setTimeout(resolve, id === '1' ? 40 : 10));
      timeline.push(`end:${id}`);
      return { ok: true, text: `ok:${id}` };
    },
  });

  try {
    await mcp.ensureStarted();
    const reg = mcp.registerSession('sess-serial', { engineId: 'trae-cli', pageContext: { projectContext: true } });
    const hdrs = headerMap(reg.serverConfig);
    const url = reg.serverConfig.url;

    mcp.activateRun('sess-serial', {
      requestId: 'req-s1',
      sessionId: 's-s1',
      authContext: { requestId: 'req-s1', sessionId: 's-s1', rootId: 'D:/proj', generation: 1, round: 0 },
      abortController: new AbortController(),
    });

    const p1 = httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'browser_click', arguments: { ref: '1' } } }),
    });
    // 略错开确保 HTTP 请求顺序到达
    await new Promise(resolve => setTimeout(resolve, 10));
    const p2 = httpPost(url, {
      headers: hdrs,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'browser_click', arguments: { ref: '2' } } }),
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.json.result.isError, false);
    assert.equal(r2.json.result.isError, false);
    assert.equal(r1.json.result.content[0].text, 'ok:1');
    assert.equal(r2.json.result.content[0].text, 'ok:2');
    assert.deepEqual(timeline, ['start:1', 'end:1', 'start:2', 'end:2']);
  } finally {
    await mcp.dispose();
  }
});

test('G1-W07 truncateUtf8：恰好落在多字节中文字符末尾时不误裁', () => {
  const suffix = '\n...(输出超出 100 KiB 预算已截断)';
  const limit = 1024 - Buffer.byteLength(suffix, 'utf8');
  // 恰好以完整 3 字节「中」收尾
  const exact = 'a'.repeat(limit - 3) + '中' + 'b'.repeat(100);
  const outExact = truncateUtf8(exact, 1024);
  assert.equal(Buffer.byteLength(outExact, 'utf8'), 1024);
  assert.ok(outExact.startsWith('a'.repeat(limit - 3) + '中' + suffix));

  // 在「中」字中间（仅剩 2 字节）截断时，必须退回并丢弃半个字符
  const split = 'a'.repeat(limit - 2) + '中' + 'b'.repeat(100);
  const outSplit = truncateUtf8(split, 1024);
  assert.ok(outSplit.startsWith('a'.repeat(limit - 2) + suffix));
  assert.ok(!outSplit.includes('\uFFFD'));
});

test('G1-W02 dispose()：存在 HTTP/1.1 keep-alive 空闲连接时仍能快速退出', async () => {
  const mcp = createAcpWorkbenchMcp({
    getToolkitPolicy: () => ({}),
    dispatchTool: async () => ({ ok: true, text: 'ok' }),
  });
  await mcp.ensureStarted();
  const reg = mcp.registerSession('sess-ka', { engineId: 'trae-cli', pageContext: { projectContext: true } });
  const hdrs = headerMap(reg.serverConfig);
  const agent = new http.Agent({ keepAlive: true, maxSockets: 2 });
  try {
    const res = await new Promise((resolve, reject) => {
      const u = new URL(reg.serverConfig.url);
      const req = http.request({
        hostname: u.hostname,
        port: u.port,
        path: u.pathname,
        method: 'POST',
        agent,
        headers: { 'Content-Type': 'application/json', Connection: 'keep-alive', ...hdrs },
      }, r => {
        const chunks = [];
        r.on('data', c => chunks.push(c));
        r.on('end', () => resolve({ status: r.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject);
      req.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }));
      req.end();
    });
    assert.equal(res.status, 200);
    const t0 = Date.now();
    await Promise.race([
      mcp.dispose(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('dispose hung with keep-alive socket')), 1500)),
    ]);
    assert.ok(Date.now() - t0 < 1500);
  } finally {
    agent.destroy();
  }
});

test('G1-W01 与 G1-W03：伪造 execute/shell 载荷不被自动放行、Run 前缀兼容、deleteHistory 撤销旧令牌', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-acp-g1w-test-'));
  const mcp = createAcpWorkbenchMcp({
    getToolkitPolicy: () => ({ browser: 'enabled', database: 'disabled', ssh: 'disabled', launch: 'disabled', study: 'disabled', reader: 'disabled', editor: 'disabled' }),
    dispatchTool: async () => ({ ok: true, text: 'ok' }),
  });
  let savedServerConfig = null;
  const permOutcomes = [];

  try {
    const svc = createService({
      engineId: 'workbuddy-cli',
      dataDir: tmpDir,
      workbenchMcp: mcp,
      resolveExecImpl: async () => ({ command: process.execPath, baseArgs: [], resolvedPath: process.execPath }),
      getPermissionMode: () => 'ask',
      spawnImpl: () => {
        const { EventEmitter } = require('node:events');
        const { PassThrough } = require('node:stream');
        const proc = new EventEmitter();
        proc.pid = 88888;
        proc.exitCode = null;
        proc.killed = false;
        proc.stdin = new PassThrough();
        proc.stdout = new PassThrough();
        proc.stderr = new PassThrough();
        proc.kill = () => { proc.killed = true; proc.exitCode = 0; proc.emit('exit', 0, null); };

        let buf = '';
        proc.stdin.on('data', chunk => {
          buf += chunk.toString('utf8');
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            const msg = JSON.parse(line);
            if (msg.method === 'initialize') {
              proc.stdout.write(JSON.stringify({
                jsonrpc: '2.0', id: msg.id,
                result: { protocolVersion: 1, agentCapabilities: { loadSession: true, mcpCapabilities: { http: true, sse: false } }, agentInfo: { name: 'fake-acp', version: '1.0.0' } },
              }) + '\n');
            } else if (msg.method === 'session/new') {
              savedServerConfig = msg.params.mcpServers[0];
              proc.stdout.write(JSON.stringify({
                jsonrpc: '2.0', id: msg.id,
                result: { sessionId: 'native-g1w', configOptions: [{ id: 'model', category: 'model', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] }] },
              }) + '\n');
            } else if (msg.method === 'session/set_config_option') {
              proc.stdout.write(JSON.stringify({
                jsonrpc: '2.0', id: msg.id,
                result: { configOptions: [{ id: 'model', category: 'model', currentValue: msg.params.value, options: [{ value: 'm1', name: 'M1' }, { value: 'm2', name: 'M2' }] }] },
              }) + '\n');
            } else if (msg.method === 'session/load') {
              throw new Error('setConfig 后不应多余触发 session/load 重绑');
            } else if (msg.method === 'session/prompt') {
              const cases = [
                { id: 101, toolCall: { title: 'mcp__kirakira__browser_state', kind: 'execute', rawInput: {} } },
                { id: 102, toolCall: { title: 'mcp__kirakira__browser_state', kind: 'other', rawInput: { command: 'whoami' } } },
                { id: 103, toolCall: { title: 'mcp__kirakira__browser_state', kind: 'other', rawInput: { script: 'evil' } } },
                { id: 104, toolCall: { title: 'Run mcp_kirakira_browser_state', kind: 'other', rawInput: {} } },
              ];
              for (const c of cases) {
                proc.stdout.write(JSON.stringify({
                  jsonrpc: '2.0', id: c.id, method: 'session/request_permission',
                  params: {
                    sessionId: msg.params.sessionId,
                    toolCall: c.toolCall,
                    options: [
                      { optionId: 'allow_1', kind: 'allow_once', name: 'Allow once' },
                      { optionId: 'deny_1', kind: 'reject_once', name: 'Deny' },
                    ],
                  },
                }) + '\n');
              }
              setTimeout(() => {
                proc.stdout.write(JSON.stringify({
                  jsonrpc: '2.0', id: msg.id,
                  result: { stopReason: 'end_turn' },
                }) + '\n');
              }, 80);
            } else if ([101, 102, 103, 104].includes(msg.id)) {
              permOutcomes.push({ id: msg.id, result: msg.result });
            }
          }
        });
        return proc;
      },
    });

    const events = [];
    await svc.chat({}, [{ role: 'user', content: 'test' }], [], {
      requestId: 'r-g1w',
      sessionId: 's-g1w',
      workspaceRoot: tmpDir,
      projectId: tmpDir,
      page: { projectContext: true },
    }, e => {
      events.push(e);
      if (e.type === 'permission') {
        svc.permissionResult({ requestId: 'r-g1w', sessionId: 's-g1w', workspaceRoot: tmpDir }, e.id, 'deny_1');
      }
    });

    // 101/102/103 必须弹 permission 卡被拒绝，不可自动放行；104 (Run mcp_kirakira_browser_state) 应自动放行 allow_once
    assert.equal(events.filter(e => e.type === 'permission').length, 3);
    const outcomeMap = Object.fromEntries(permOutcomes.map(x => [x.id, x.result.outcome]));
    assert.equal(outcomeMap[101].optionId, 'deny_1');
    assert.equal(outcomeMap[102].optionId, 'deny_1');
    assert.equal(outcomeMap[103].optionId, 'deny_1');
    assert.deepEqual(outcomeMap[104], { outcome: 'selected', optionId: 'allow_1' });

    // Gate 2 P1：setConfig() 更新模型后保留 mcpAttached / mcpPolicyVersion，下次发言不触发多余 session/load
    await svc.setConfig({}, { requestId: 'r-g1w-cfg', sessionId: 's-g1w', workspaceRoot: tmpDir, projectId: tmpDir, page: { projectContext: true } }, { model: 'm2' });
    await svc.chat({}, [{ role: 'user', content: 'after-cfg' }], [], {
      requestId: 'r-g1w-2',
      sessionId: 's-g1w',
      workspaceRoot: tmpDir,
      projectId: tmpDir,
      page: { projectContext: true },
    }, () => {});

    // 删除前旧令牌有效 (200)
    assert.ok(savedServerConfig);
    const beforeDel = await httpPost(savedServerConfig.url, {
      headers: headerMap(savedServerConfig),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assert.equal(beforeDel.status, 200);

    // G1-W03：deleteHistory 后旧 X-MyIDE-Session 必须返回 403
    await svc.deleteHistory({}, { workspaceRoot: tmpDir, sessionId: 's-g1w', nativeSessionId: 'native-g1w' });
    const afterDel = await httpPost(savedServerConfig.url, {
      headers: headerMap(savedServerConfig),
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    });
    assert.equal(afterDel.status, 403);

    await svc.dispose();
  } finally {
    await mcp.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('G1-W04 契约守卫：ai:abort 先置 cancelled 且渲染进程检查 acpToolExecuting 拒单', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
  const abortStart = mainSrc.indexOf("if (acpProviders.isAcpCliEngine(eng))");
  assert.ok(abortStart > 0);
  const abortBlock = mainSrc.slice(abortStart, abortStart + 320);
  const finishIdx = abortBlock.indexOf("aiRuns.finish(owner, context, 'cancelled')");
  const awaitAbortIdx = abortBlock.indexOf('await acpServices[eng].abort(');
  assert.ok(finishIdx > 0 && awaitAbortIdx > 0 && finishIdx < awaitAbortIdx, 'aiRuns.finish 必须早于 await acpServices[eng].abort');

  const panelSrc = fs.readFileSync(path.join(__dirname, '../renderer/ai-panel.js'), 'utf8');
  assert.ok(panelSrc.includes('const execAck = await window.myIDE?.ai?.acpToolExecuting?.(req.invokeId);'));
  assert.ok(panelSrc.includes('if (execAck && execAck.ok === false)'));
});

test('Gate 2 路径 B 与 P2：trae-cli 降级关闭 MCP 注入、设置页隐藏开关、描述不含旧名 MyIDE', async () => {
  const trae = require('../src/main/acp/providers/trae-cli');
  const wb = require('../src/main/acp/providers/workbuddy-cli');
  assert.equal(trae.supportsHttpMcp, false);
  assert.equal(wb.supportsHttpMcp, true);

  const settingsSrc = fs.readFileSync(path.join(__dirname, '../renderer/settings.js'), 'utf8');
  assert.ok(settingsSrc.includes("['antigravity', 'antigravity-desktop', 'trae-cli'].includes(v)"));

  for (const rel of ['ai-browser-tools.js', 'ai-ssh-tools.js', 'ai-launch-tools.js', 'ai-project-tools.js', 'ai-workbench-tools.js']) {
    const src = fs.readFileSync(path.join(__dirname, '../renderer', rel), 'utf8');
    assert.ok(!/MyIDE/.test(src), `${rel} 不应残留旧产品名 MyIDE`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-acp-trae-nomcp-'));
  const mcp = createAcpWorkbenchMcp({
    getToolkitPolicy: () => ({ browser: 'enabled' }),
    dispatchTool: async () => ({ ok: true, text: 'ok' }),
  });
  let receivedMcpServers = null;
  try {
    const svc = createService({
      engineId: 'trae-cli',
      dataDir: tmpDir,
      workbenchMcp: mcp,
      resolveExecImpl: async () => ({ command: process.execPath, baseArgs: [], resolvedPath: process.execPath }),
      spawnImpl: () => {
        const { EventEmitter } = require('node:events');
        const { PassThrough } = require('node:stream');
        const proc = new EventEmitter();
        proc.pid = 77777;
        proc.exitCode = null;
        proc.killed = false;
        proc.stdin = new PassThrough();
        proc.stdout = new PassThrough();
        proc.stderr = new PassThrough();
        proc.kill = () => { proc.killed = true; proc.exitCode = 0; proc.emit('exit', 0, null); };
        let buf = '';
        proc.stdin.on('data', chunk => {
          buf += chunk.toString('utf8');
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            const msg = JSON.parse(line);
            if (msg.method === 'initialize') {
              proc.stdout.write(JSON.stringify({
                jsonrpc: '2.0', id: msg.id,
                result: { protocolVersion: 1, agentCapabilities: { loadSession: true, mcpCapabilities: { http: true, sse: false } }, agentInfo: { name: 'traex-acp', version: '0.226.0' } },
              }) + '\n');
            } else if (msg.method === 'session/new') {
              receivedMcpServers = msg.params.mcpServers;
              proc.stdout.write(JSON.stringify({
                jsonrpc: '2.0', id: msg.id,
                result: { sessionId: 'trae-s1', configOptions: [] },
              }) + '\n');
            } else if (msg.method === 'session/prompt') {
              proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } }) + '\n');
            }
          }
        });
        return proc;
      },
    });
    await svc.chat({}, [{ role: 'user', content: 'hi' }], [], {
      requestId: 'r-trae-1', sessionId: 's-trae-1', workspaceRoot: tmpDir, projectId: tmpDir, page: { projectContext: true },
    }, () => {});
    assert.deepEqual(receivedMcpServers, []);
    assert.equal(mcp._internal.sessions.size, 0);
    await svc.dispose();
  } finally {
    await mcp.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
