'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { ReadableStream } = require('node:stream/web');
const vm = require('node:vm');

const { createRouter } = require('../src/main/ai/ai-owner-router');
const { createRegistry } = require('../src/main/ai/ai-runs');
const { createService: createDshService } = require('../src/main/dsh/ai-dsh');
const { createService: createCodexService } = require('../src/main/codex/ai-codex');
const { observe } = require('../src/main/dsh/dsh-session-watch');
const { foldHistory } = require('../src/main/dsh/dsh-native');
const MyIdeNativeBridge = require('../src/main/dsh/dsh-native-plugin.cjs');

const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'myide-wave-c3-')));
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

async function until(predicate, label = 'condition', timeoutMs = 3000) {
  const end = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > end) throw new Error('等待超时: ' + label);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

(async () => {
  try {
    // ── 三.8 Concurrent Standard Agent owner isolation ────────────────────────
    await test('三.8 standard-runtime 会话级 owner 隔离且兼容旧版 standard', async () => {
      const router = createRouter();
      const runs = createRegistry();
      const rootA = path.join(temp, 'std-a');
      const rootB = path.join(temp, 'std-b');
      const ctxA = { requestId: 'run-a', sessionId: 'sess-a', rootId: rootA, generation: 1, round: 0 };
      const ctxB = { requestId: 'run-b', sessionId: 'sess-b', rootId: rootB, generation: 2, round: 0 };
      const ownerA = router.register(7, ctxA, 'standard-runtime');
      const ownerB = router.register(7, ctxB, 'standard-runtime');
      assert.equal(ownerA, JSON.stringify([7, 'standard-runtime', rootA, 'sess-a']));
      assert.equal(ownerB, JSON.stringify([7, 'standard-runtime', rootB, 'sess-b']));
      assert.notEqual(ownerA, ownerB);
      assert.equal(router.owner(7, ctxA), ownerA);
      assert.equal(router.owner(7, ctxB), ownerB);
      assert.equal(router.owner(7, { engine: 'standard-runtime', rootId: rootA, sessionId: 'sess-a' }), ownerA);
      assert.equal(router.host(ownerA), 7);
      runs.begin(ownerA, ctxA);
      runs.begin(ownerB, ctxB);
      runs.assert(ownerA, ctxA);
      runs.assert(ownerB, ctxB);
      // 停止会话 B 不得影响会话 A
      runs.finish(ownerB, ctxB, 'cancelled');
      runs.assert(ownerA, ctxA);
      assert.throws(() => runs.assert(ownerB, ctxB), { code: 'CANCELLED_AI_REQUEST' });

      // 旧版 standard 保持单宿主 owner 向后兼容
      const legacyCtx = { requestId: 'legacy-1', sessionId: 'legacy-sess', rootId: rootA, generation: 1, round: 0 };
      assert.equal(router.register(8, legacyCtx, 'standard'), 8);
      assert.equal(router.owner(8, { engine: 'standard', rootId: rootA, sessionId: 'legacy-sess' }), 8);
      assert.notEqual(ownerA, 7);

      // reset(host) 清理该宿主下全部 standard-runtime owner
      const cleared = router.reset(7);
      assert(cleared.includes(ownerA));
      assert(cleared.includes(ownerB));
      assert.equal(router.owner(7, ctxA), 7);
      assert.equal(router.owner(7, { engine: 'standard-runtime', rootId: rootA, sessionId: 'sess-a' }), ownerA);
      assert.equal(router.owner(8, legacyCtx), 8);

      // 确认 main.js 中 ai:standard:run 使用 standard-runtime
      const mainSrc = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
      assert.match(mainSrc, /ipcMain\.handle\('ai:standard:run'[\s\S]{0,1200}aiOwners\.register\(e\.sender\.id,\s*authContext,\s*'standard-runtime'\)/);
    });

    // ── 三.9 DSH abort & cleanup reply null for pending question ──────────────
    await test('三.9 ai-dsh.js abort 与 finally 清理对 question 发 null、对 permission 发 cancelled', async () => {
      for (const mode of ['abort', 'finally']) {
        const replies = [];
        const pendingPrompts = [];
        const home = path.join(temp, 'dsh-home-' + mode);
        const ws = path.join(temp, 'dsh-ws-' + mode);
        fs.mkdirSync(home, { recursive: true });
        fs.mkdirSync(ws, { recursive: true });
        const rpc = new EventEmitter();
        rpc.closed = false;
        rpc.request = async (method, params) => {
          if (method === 'session/new') return { sessionId: 'session-q-' + mode, configOptions: [] };
          if (method === 'session/prompt') {
            return new Promise((resolve, reject) => {
              pendingPrompts.push({ resolve, reject, params });
            });
          }
          return {};
        };
        rpc.notify = () => {};
        rpc.reply = (id, value) => replies.push({ id, value });
        rpc.close = () => { rpc.closed = true; rpc.emit('closed'); };

        const service = createDshService({
          homeDir: () => home,
          resolveRuntime: async () => ({ executable: 'node', args: [], launcher: 'fixture' }),
          connectNative: async () => rpc,
        });
        const ctx = { requestId: 'req-q-' + mode, sessionId: 'local-q-' + mode, rootId: ws, generation: 1, round: 0, page: { id: 'project', projectContext: true } };
        const chatPromise = service.chat({}, [{ role: 'user', content: 'hi' }], [], ctx, () => {}, () => {});
        await until(() => pendingPrompts.length === 1, 'session/prompt');

        rpc.emit('notification', {
          method: 'myide/question',
          params: { sessionId: 'session-q-' + mode, id: 'q-1', questions: [{ id: 'f1', question: '继续?' }] },
        });
        rpc.emit('request', {
          id: 99,
          method: 'session/request_permission',
          params: { sessionId: 'session-q-' + mode, toolCall: { title: 'shell' }, options: [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }] },
        });

        if (mode === 'abort') {
          assert.equal(service.abort(ctx.requestId), true);
          pendingPrompts[0].resolve({ stopReason: 'cancelled' });
        } else {
          pendingPrompts[0].resolve({ stopReason: 'end_turn' });
        }
        await chatPromise;
        await service.dispose();

        assert.deepEqual(replies, [
          { id: 'q-1', value: null },
          { id: 99, value: { outcome: { outcome: 'cancelled' } } },
        ]);
      }
    });

    await test('三.9 dsh-native-plugin.cjs /api/myide/answer 对 question 的 null 正常取消，不返回 400', async () => {
      const sessionId = 'session-00000000-0000-4000-8000-000000000099';
      const root = path.join(temp, 'plugin-q');
      const cwd = path.join(root, 'ws');
      const runtimeRoot = path.join(root, 'runtime');
      const modFile = path.join(runtimeRoot, 'node_modules/@deepseek-ai/dsh-mcp-client/lib/index.js');
      fs.mkdirSync(cwd, { recursive: true });
      fs.mkdirSync(path.dirname(modFile), { recursive: true });
      fs.writeFileSync(modFile, 'module.exports={};\n');
      const routes = new Map();
      const agentListeners = new Map();
      const agent = {
        id: sessionId,
        status: 'idle',
        session: { snapshotEvents: () => [] },
        ctx: {
          plugin: async () => ({ dispose: async () => {} }),
          on: (name, fn) => {
            agentListeners.set(name, fn);
            return () => agentListeners.delete(name);
          },
        },
      };
      const ctx = {
        webServer: { port: 32124 },
        connection: { browserPeer: { principal: { kind: 'owner' } }, authenticatedUrl: u => u, fetch: { register: r => routes.set(r.path, r) } },
        effect: () => {},
        on: () => () => {},
        get: () => undefined,
        sessionController: { list: async () => ({ items: [{ sessionId, cwd }] }), resolveAgent: async () => ({ agent }) },
        agents: { get: id => id === sessionId ? agent : undefined, roots: () => [agent] },
        typertGateway: {
          stream: async ({ signal }) => {
            let ended = false;
            return {
              async *[Symbol.asyncIterator]() {
                while (!ended && !signal.aborted) {
                  await new Promise(resolve => setTimeout(resolve, 20));
                }
              },
              return: async () => { ended = true; return { done: true }; },
            };
          },
        },
      };
      new MyIdeNativeBridge(ctx, { runtimeRoot, discoveryFile: path.join(root, 'disc.json'), revision: 'test' });
      const attach = await routes.get('/api/myide/attach').fetch({
        json: async () => ({
          type: 'client-request', rpcId: '1', method: 'myide/attach',
          payload: { args: { request: { sessionId, cwd, url: 'http://127.0.0.1:43210/mcp', headers: { Authorization: 'Bearer tok', 'X-MyIDE-Session': 's' } } } },
        }),
      });
      assert.equal((await attach.json()).result.value.attached, true);

      const followAbort = new AbortController();
      const followRes = await routes.get('/api/myide/follow').fetch({ json: async () => ({ sessionId }), signal: followAbort.signal });
      const reader = followRes.body.getReader();
      const decoder = new TextDecoder();
      const readFrame = async () => {
        const { value } = await reader.read();
        return JSON.parse(decoder.decode(value).trim().split('\n')[0]);
      };

      const qHandler = agentListeners.get('user-questions/request');
      const pHandler = agentListeners.get('approval/request');
      const qPromise = qHandler({ agent, questions: [{ id: 'q1', question: 'ok?', options: [{ label: 'yes' }] }], signal: new AbortController().signal }, () => {});
      const qFrame = await readFrame();
      assert.equal(qFrame.type, 'question');

      // 非 null 的无效答案仍应返回 400
      const badAns = await routes.get('/api/myide/answer').fetch({
        json: async () => ({ sessionId, id: qFrame.id, value: { outcome: { outcome: 'cancelled' } } }),
      });
      assert.equal(badAns.status, 400);

      // null 对 question 应返回 200 并取消问题
      const cancelAns = await routes.get('/api/myide/answer').fetch({
        json: async () => ({ sessionId, id: qFrame.id, value: null }),
      });
      assert.equal(cancelAns.status, 200);
      assert.equal((await cancelAns.json()).ok, true);
      await assert.rejects(() => qPromise, /已取消/);

      // null 对 permission 仍应返回 400
      const pPromise = pHandler({ agent, kind: 'shell', signal: new AbortController().signal }, () => {});
      const pFrame = await readFrame();
      assert.equal(pFrame.type, 'permission');
      const badPerm = await routes.get('/api/myide/answer').fetch({
        json: async () => ({ sessionId, id: pFrame.id, value: null }),
      });
      assert.equal(badPerm.status, 400);
      followAbort.abort();
      await reader.cancel().catch(() => {});
      assert.equal(await pPromise, 'cancelled');
    });

    // ── 三.10 dshWatches leak cleanup on resetAi ─────────────────────────────
    await test('三.10 resetAi 关闭当前宿主全部 dshWatches 且不误关其他宿主', async () => {
      const mainSrc = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
      const lineMatch = mainSrc.match(/^\s*const resetAi = .*$/m);
      assert(lineMatch, '应在 main.js 中找到 resetAi 定义');
      const closed = [];
      const dshWatches = new Map([
        [JSON.stringify([10, 'w1']), { close() { closed.push('10:w1'); dshWatches.delete(JSON.stringify([10, 'w1'])); } }],
        [JSON.stringify([10, 'w2']), { close() { closed.push('10:w2'); dshWatches.delete(JSON.stringify([10, 'w2'])); } }],
        [JSON.stringify([20, 'w3']), { close() { closed.push('20:w3'); dshWatches.delete(JSON.stringify([20, 'w3'])); } }],
      ]);
      const sandbox = {
        aiHostId: 10,
        aiOwners: { reset: () => [] },
        aiRuns: { reset: () => null },
        aiTools: { reset: () => {} },
        aiPermissionsBridge: { reset: () => {} },
        AI: { abortChat: () => {} },
        DSH: { abort: () => {} },
        CODEX: { detach: () => {} },
        CODEX_CLI: { detach: () => {} },
        ANTIGRAVITY: { detach: () => {} },
        cancelAiSearch: () => {},
        dshWatches,
        antigravityQueueReady: new Map([['k', 1]]),
        standardRunAuthMap: new Map([['s', 1]]),
        standardAuthGenBySender: new Map([[10, 3], [20, 4]]),
      };
      vm.runInNewContext(lineMatch[0] + '\nresetAi();', sandbox);
      assert.deepEqual(closed.sort(), ['10:w1', '10:w2']);
      assert.equal(dshWatches.size, 1);
      assert(dshWatches.has(JSON.stringify([20, 'w3'])));
    });

    // ── 三.14 Codex thread/tokenUsage/updated & DSH watch request/context ────
    await test('三.14 Codex thread/tokenUsage/updated 转发为 usage_update', async () => {
      const ws = path.join(temp, 'codex-usage-ws');
      const home = path.join(temp, 'codex-usage-home');
      fs.mkdirSync(ws, { recursive: true });
      fs.mkdirSync(home, { recursive: true });
      const events = [];
      let childRef;
      const send = obj => childRef.stdout.write(JSON.stringify(obj) + '\n');
      const service = createCodexService({
        homeDir: () => home,
        turnTimeoutMs: 5000,
        requestTimeoutMs: 1000,
        resolveRuntime: async () => ({ executable: 'fixture-codex', args: [], env: {}, launcher: 'fixture-codex' }),
        spawn: () => {
          const c = new EventEmitter();
          c.stdin = new PassThrough();
          c.stdout = new PassThrough();
          c.stderr = new PassThrough();
          c.exitCode = null;
          c.kill = () => { c.exitCode = 0; c.emit('exit', 0); };
          childRef = c;
          c.stdin.on('data', data => {
            for (const line of data.toString().trim().split('\n')) {
              const r = JSON.parse(line);
              if (r.method === 'initialize') send({ id: r.id, result: { userAgent: 'codex-fixture/1' } });
              else if (r.method === 'model/list') send({ id: r.id, result: { data: [{ id: 'm1', model: 'm1', displayName: 'M1', isDefault: true, defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'medium', description: 'm' }] }], nextCursor: null } });
              else if (r.method === 'account/gatewayOAuth/read') send({ id: r.id, result: { providerId: 'openai', providerName: 'OpenAI', required: false, status: null } });
              else if (r.method === 'account/read') send({ id: r.id, result: { account: { type: 'chatgpt' }, requiresOpenaiAuth: true } });
              else if (r.method === 'project/list') send({ id: r.id, result: { data: [], nextCursor: null } });
              else if (r.method === 'project/create') send({ id: r.id, result: { project: { id: 'p-1', name: r.params.name, roots: r.params.roots } } });
              else if (r.method === 'thread/start') send({ id: r.id, result: { thread: { id: 't-1', cwd: ws }, cwd: ws, model: 'm1', reasoningEffort: 'medium' } });
              else if (r.method === 'turn/start') {
                send({ id: r.id, result: { turn: { id: 'turn-1', items: [], status: 'inProgress' } } });
                // 优先取 last 而非累计 total
                send({ method: 'thread/tokenUsage/updated', params: { threadId: 't-1', turnId: 'turn-1', tokenUsage: { total: { totalTokens: 500000 }, last: { totalTokens: 12345 }, modelContextWindow: 258400 } } });
                // 缺 turnId 的线程级用量更新也应被接收
                send({ method: 'thread/tokenUsage/updated', params: { threadId: 't-1', tokenUsage: { lastTokenUsage: { totalTokens: 20000 }, modelContextWindow: 200000 } } });
                // 其他 turnId 不得污染当前 run
                send({ method: 'thread/tokenUsage/updated', params: { threadId: 't-1', turnId: 'other-turn', tokenUsage: { last: { totalTokens: 99999 }, modelContextWindow: 200000 } } });
                // 无效 contextWindow 忽略
                send({ method: 'thread/tokenUsage/updated', params: { threadId: 't-1', turnId: 'turn-1', tokenUsage: { last: { totalTokens: 100 }, modelContextWindow: 0 } } });
                send({ method: 'turn/completed', params: { threadId: 't-1', turn: { id: 'turn-1', status: 'completed' } } });
              }
            }
          });
          return c;
        },
      });
      try {
        const res = await service.chat({}, [{ role: 'user', content: 'hi' }], [], {
          requestId: 'codex-u-1', sessionId: 's-1', rootId: ws, generation: 1, round: 0, page: { id: 'project', projectContext: true },
        }, ev => events.push(ev), () => {});
        assert.equal(res.status, 'completed', JSON.stringify(res));
        const usageUpdates = events.filter(e => e.type === 'native' && e.update?.sessionUpdate === 'usage_update').map(e => e.update);
        assert.deepEqual(usageUpdates, [
          { sessionUpdate: 'usage_update', used: 12345, size: 258400 },
          { sessionUpdate: 'usage_update', used: 20000, size: 200000 },
        ]);
      } finally {
        await service.dispose?.();
      }
    });

    await test('三.14 dsh-session-watch.js 跟踪 request/context 并输出 usage_update', async () => {
      let controller;
      const body = new ReadableStream({ start(c) { controller = c; } });
      const write = frame => controller.enqueue(Buffer.from(JSON.stringify(frame) + '\n'));
      const states = [];
      const rpc = {
        raw: async () => new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } }),
        call: async () => ({}),
      };
      write({
        type: 'session',
        value: {
          type: 'snapshot',
          cursor: 2,
          records: [
            { type: 'event', event: { seq: 1, type: 'request/context', data: { inputTokens: 1200, contextWindow: 64000 } } },
            { type: 'event', event: { seq: 2, type: 'request/context', data: { inputTokens: 2400, contextWindow: 64000 } } },
          ],
          projections: { asOfSeq: 2, values: { title: 't' } },
        },
      });
      const handle = await observe(rpc, { hostId: 'h1', cwd: temp }, state => states.push(state), undefined, foldHistory);
      try {
        assert.deepEqual(states[0].usage, { sessionUpdate: 'usage_update', used: 2400, size: 64000 });
        write({ type: 'session', value: { type: 'event', event: { seq: 3, type: 'request/context', data: { inputTokens: 3600, contextWindow: 128000 } } } });
        await until(() => states.length >= 2, 'live request/context');
        assert.deepEqual(states[1].usage, { sessionUpdate: 'usage_update', used: 3600, size: 128000 });
        assert.equal(states[1].historyUnchanged, true);
        // 无效 contextWindow 不覆盖已有用量
        write({ type: 'session', value: { type: 'event', event: { seq: 4, type: 'request/context', data: { inputTokens: 500, contextWindow: 0 } } } });
        await until(() => states.some(s => s.cursor === 4), 'invalid request/context');
        assert.deepEqual(states.at(-1).usage, { sessionUpdate: 'usage_update', used: 3600, size: 128000 });
      } finally {
        handle.close();
        controller.close();
        await handle.completion;
      }
    });

    // ── 三.15 Missing ANTIGRAVITY.abort() on supersede ────────────────────────
    await test('三.15 main.js 在 run supersede 时调用 ANTIGRAVITY.abort', async () => {
      const mainSrc = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
      const handlers = new Map();
      const aborts = [];
      const sender = { id: 1, mainFrame: { processId: 1, routingId: 1 }, isDestroyed: () => false, send: () => {} };
      const sandbox = {
        ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
        mainWindow: { webContents: sender },
        aiOwners: createRouter(),
        aiRuns: createRegistry(),
        DSH: { hasRun: () => false, abort: id => aborts.push(['dsh', id]) },
        CODEX: { abort: id => aborts.push(['codex', id]) },
        ANTIGRAVITY: { abort: id => aborts.push(['antigravity', id]) },
        AI: { abortChat: id => aborts.push(['ai', id]), chatStream: async (_cfg, _msgs, _sys, _tools, c) => ({ ok: true, status: 'completed', complete: true, context: c }) },
        aiTools: { bind() {} },
        aiPermissionsBridge: { initialize: async () => {}, cancel() {}, newSession() {} },
        cancelAiSearch: id => aborts.push(['search', id]),
        standardAuthGenBySender: new Map(),
        nativeEnginesSetHas: eng => ['dsh', 'dsh-cli', 'codex', 'codex-cli', 'antigravity'].includes(eng),
        AbortController,
        console,
      };
      vm.runInNewContext(mainSrc.slice(mainSrc.indexOf('// AI 助手：流式对话'), mainSrc.indexOf("ipcMain.handle('ai:abort'")), sandbox);
      const event = { sender, senderFrame: sender.mainFrame };
      const root = path.join(temp, 'supersede-root');
      const ctx1 = { requestId: 'r-1', sessionId: 's-1', rootId: root, generation: 1, round: 0 };
      const ctx2 = { requestId: 'r-2', sessionId: 's-1', rootId: root, generation: 2, round: 0 };
      await handlers.get('ai:chat')(event, { engine: 'standard' }, [{ role: 'user', content: '1' }], [], ctx1);
      aborts.length = 0;
      await handlers.get('ai:chat')(event, { engine: 'standard' }, [{ role: 'user', content: '2' }], [], ctx2);
      assert(aborts.some(([eng, id]) => eng === 'antigravity' && id === 'r-1'), 'supersede 应调用 ANTIGRAVITY.abort(r-1)');
    });

    console.log('Wave C-3 tests passed: ' + passed);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error?.stack || error);
  process.exit(1);
});
