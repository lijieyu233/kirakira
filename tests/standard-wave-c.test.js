'use strict';

// tests/standard-wave-c.test.js —— Wave C-2 (三.5 / 三.6 / 三.7 / 三.11 / 三.12) 回归单测
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const AI = require('../src/main/ai/ai-service');
const Compaction = require('../src/main/ai/ai-compaction');
const { createStandardAgentRuntime } = require('../src/main/ai/standard-agent-runtime');

const openaiFrame = obj => 'data: ' + JSON.stringify(obj) + '\n\n';

function mockStreamResponse(chunks) {
  const arr = (Array.isArray(chunks) ? chunks : [chunks]).map(c => Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
  let i = 0;
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'text/event-stream' }),
    body: {
      getReader() {
        return {
          async read() {
            if (i >= arr.length) return { done: true };
            return { value: arr[i++], done: false };
          },
          async cancel() {},
          releaseLock() {},
        };
      },
    },
  };
}

function waitForEvent(events, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const hit = events.find(predicate);
      if (hit) return resolve(hit);
      if (Date.now() - start > timeoutMs) return reject(new Error('等待事件超时'));
      setTimeout(tick, 10);
    };
    tick();
  });
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-wave-c-'));
  try {
    // ── 三.5: compactSession() 忙态守卫 ─────────────────────────────────
    await test('三.5 compactSession() 在运行态返回 SESSION_BUSY', async () => {
      const events = [];
      let releaseStream;
      const streamGate = new Promise(r => { releaseStream = r; });

      const runtime = createStandardAgentRuntime({
        aiService: {
          resolveModelContextWindow: AI.resolveModelContextWindow,
          getModelContextWindow: AI.getModelContextWindow,
          async chatStream(_cfg, _msgs, _sys, _tools, _ctx, opts) {
            await streamGate;
            if (opts?.signal?.aborted) return { ok: false, aborted: true, status: 'aborted' };
            return { ok: true, status: 'completed', content: 'done', toolCalls: [] };
          },
        },
        emitEvent: ev => events.push(ev),
      });

      const started = runtime.startRun({
        sessionId: 'sess-busy-compact',
        projectRoot: tempRoot,
        prompt: 'hello',
        cfg: { model: 'gpt-4o', apiKey: 'k', baseUrl: 'https://example.invalid/v1' },
      });
      assert.equal(started.ok, true);

      await waitForEvent(events, ev => ev.type === 'round_start');
      const busyRes = await runtime.compactSession('sess-busy-compact');
      assert.equal(busyRes.ok, false);
      assert.equal(busyRes.code, 'SESSION_BUSY');
      assert.equal(busyRes.error, '当前会话正在运行，请停止后再压缩上下文');

      releaseStream();
      await waitForEvent(events, ev => ev.type === 'run_end');

      const idleRes = await runtime.compactSession('sess-busy-compact');
      assert.equal(idleRes.ok, true);
    });

    // ── 三.6: 统一 resolveModelContextWindow 与 MODEL_CONTEXT_RULES ───────
    await test('三.6 resolveModelContextWindow / MODEL_CONTEXT_RULES 统一口径与 4096 下限', async () => {
      // gpt-5 不再落回 64000
      assert.notEqual(AI.resolveModelContextWindow({ model: 'gpt-5' }), 64000);
      assert.equal(AI.resolveModelContextWindow({ model: 'gpt-5' }), 200000);
      assert.equal(AI.resolveModelContextWindow({ model: 'gpt-5-mini' }), 200000);
      assert.equal(AI.getModelContextWindow('gpt-5'), 200000);

      // o1 / o3 / o4 统一 200000
      assert.equal(AI.resolveModelContextWindow({ model: 'o1' }), 200000);
      assert.equal(AI.resolveModelContextWindow({ model: 'o3-mini' }), 200000);
      assert.equal(AI.resolveModelContextWindow({ model: 'o4-mini' }), 200000);
      assert.equal(AI.getModelContextWindow('o1-preview'), 200000);
      assert.equal(AI.getModelContextWindow('o3-mini'), 200000);
      assert.equal(AI.getModelContextWindow('o4-mini'), 200000);

      // < 4096 下限被忽略，不会覆盖有效候选或默认规则
      assert.equal(AI.getModelContextWindow('gpt-5', 2048), 200000);
      assert.equal(AI.getModelContextWindow('gpt-4o', 1024), 128000);
      assert.equal(AI.resolveModelContextWindow({ model: 'gpt-5', customWindow: 2048 }), 200000);
      assert.equal(AI.resolveModelContextWindow({ model: 'gpt-5', customContextWindow: 1024, customWindow: 96000 }), 96000);
      assert.equal(AI.resolveModelContextWindow({ model: 'gpt-5', modelSettings: { 'gpt-5': { contextWindow: 1024 } }, customWindow: 65536 }), 65536);

      // 优先级：modelSettings > explicitCustom > customContextWindow > customWindow > contextWindow > modelCatalog
      assert.equal(AI.resolveModelContextWindow({
        model: 'gpt-4o',
        customContextWindow: 50000,
        customWindow: 40000,
        contextWindow: 30000,
        modelCatalog: { 'gpt-4o': { contextWindow: 20000 } },
        modelSettings: { 'gpt-4o': { contextWindow: 80000 } },
      }), 80000);

      // runtime 尊重 customWindow 别名并透传至 usage 事件
      const events = [];
      const runtime = createStandardAgentRuntime({
        aiService: {
          resolveModelContextWindow: AI.resolveModelContextWindow,
          getModelContextWindow: AI.getModelContextWindow,
          async chatStream() {
            return {
              ok: true,
              status: 'completed',
              content: 'ok',
              toolCalls: [],
              usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
            };
          },
        },
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-custom-window',
        projectRoot: tempRoot,
        prompt: 'test customWindow',
        cfg: { model: 'gpt-4o', customWindow: 55000, apiKey: 'k', baseUrl: 'https://example.invalid/v1' },
      });
      const usageEv = await waitForEvent(events, ev => ev.type === 'usage');
      assert.equal(usageEv.contextWindow, 55000);
      await waitForEvent(events, ev => ev.type === 'run_end');
    });

    // ── 三.7: OpenAI SSE 末尾无空行 EOF flush ─────────────────────────────
    await test('三.7 OpenAI SSE 以 data: [DONE]（无尾随空行）结束仍正常完成并保留工具调用', async () => {
      const toolDelta = {
        content: '准备写入',
        tool_calls: [{
          index: 0,
          id: 'call_1',
          type: 'function',
          function: { name: 'write_file', arguments: '{"path":"a.txt","content":"ok"}' },
        }],
      };
      const baseCfg = {
        baseUrl: 'https://api.example.invalid/v1',
        apiKey: 'sk-test',
        model: 'gpt-4o',
        protocol: 'openai',
      };

      for (const suffix of ['data: [DONE]', 'data: [DONE]\n', 'data: [DONE]\r\n']) {
        AI.init({
          fetch: async () => mockStreamResponse(
            openaiFrame({ choices: [{ delta: toolDelta, finish_reason: 'tool_calls' }] }) + suffix
          ),
        });
        const r = await AI.chatStream(baseCfg, [{ role: 'user', content: 'go' }], null, [], { requestId: 'eof-ok' });
        assert.equal(r.status, 'completed');
        assert.equal(r.ok, true);
        assert.equal(r.content, '准备写入');
        assert.equal(r.toolCalls.length, 1);
        assert.equal(r.toolCalls[0].name, 'write_file');
        assert.deepEqual(r.toolCalls[0].args, { path: 'a.txt', content: 'ok' });
      }

      // 缺少 [DONE] 仍返回 AI_UNEXPECTED_EOF 并清空工具调用
      AI.init({
        fetch: async () => mockStreamResponse(
          openaiFrame({ choices: [{ delta: toolDelta, finish_reason: 'tool_calls' }] })
        ),
      });
      const rMissing = await AI.chatStream(baseCfg, [{ role: 'user', content: 'go' }], null, [], { requestId: 'eof-missing' });
      assert.equal(rMissing.status, 'incomplete');
      assert.equal(rMissing.errorCode, 'AI_UNEXPECTED_EOF');
      assert.deepEqual(rMissing.toolCalls, []);
    });

    // ── 三.11: 轻度裁剪扣减 freedTokens 避免不必要的全量压缩 ─────────────
    await test('三.11 soft pruning 后扣减释放的 token 估算，避免触发不必要全量压缩', async () => {
      const events = [];
      let round = 0;
      const hugeOutput = 'A'.repeat(28000); // ~7368 tokens each
      const bigHistory = [
        { role: 'user', content: '请检查文件' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"1.txt"}' } }] },
        { role: 'tool', tool_call_id: 'c1', name: 'read_file', content: hugeOutput },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'read_file', arguments: '{"path":"2.txt"}' } }] },
        { role: 'tool', tool_call_id: 'c2', name: 'read_file', content: hugeOutput },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c3', type: 'function', function: { name: 'read_file', arguments: '{"path":"3.txt"}' } }] },
        { role: 'tool', tool_call_id: 'c3', name: 'read_file', content: 'ok' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c4', type: 'function', function: { name: 'read_file', arguments: '{"path":"4.txt"}' } }] },
        { role: 'tool', tool_call_id: 'c4', name: 'read_file', content: 'ok' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c5', type: 'function', function: { name: 'read_file', arguments: '{"path":"5.txt"}' } }] },
        { role: 'tool', tool_call_id: 'c5', name: 'read_file', content: 'ok' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c6', type: 'function', function: { name: 'read_file', arguments: '{"path":"6.txt"}' } }] },
        { role: 'tool', tool_call_id: 'c6', name: 'read_file', content: 'ok' },
      ];
      const smallFile = path.join(tempRoot, 'tiny.txt');
      fs.writeFileSync(smallFile, 'tiny', 'utf8');
      const preTokens = Compaction.estimateTokens(bigHistory);
      const windowTokens = 16000;
      assert.ok(preTokens > windowTokens * 0.78, `前置估算 (${preTokens}) 应超过 78% 阈值`);

      const runtime = createStandardAgentRuntime({
        aiService: {
          resolveModelContextWindow: AI.resolveModelContextWindow,
          getModelContextWindow: AI.getModelContextWindow,
          async chatStream(_cfg, msgs) {
            round++;
            if (round === 1) {
              // 第 1 轮触发软裁剪后跳过全量压缩，并返回高 promptTokens 模拟上游计数
              const pruned = msgs.filter(m => m.role === 'tool' && m._pruned);
              assert.ok(pruned.length >= 2, '第 1 轮应裁剪至少两条早期超大工具输出');
              return {
                ok: true,
                status: 'completed',
                content: '',
                toolCalls: [{ id: 'call_r1', name: 'read_file', args: { path: 'tiny.txt' } }],
                usage: { promptTokens: 5000, completionTokens: 20, totalTokens: 5020 },
              };
            }
            return {
              ok: true,
              status: 'completed',
              content: 'round2 done',
              toolCalls: [],
              usage: { promptTokens: 5100, completionTokens: 10, totalTokens: 5110 },
            };
          },
        },
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-soft-prune',
        projectRoot: tempRoot,
        prompt: 'check',
        messages: bigHistory,
        cfg: { model: 'gpt-4o', customWindow: windowTokens, compactThreshold: 0.78, apiKey: 'k', baseUrl: 'https://example.invalid/v1' },
      });
      const endEv = await waitForEvent(events, ev => ev.type === 'run_end');
      assert.equal(endEv.status, 'done');
      const compactStarts = events.filter(ev => ev.type === 'compact_start');
      assert.equal(compactStarts.length, 0, '软裁剪后释放足够 token 时不应触发全量压缩');
    });

    // ── 三.11b: 高 lastUsage + 软裁剪释放 token 扣减后不触发全量压缩 ───
    await test('三.11b 当存在真实 lastUsage 时，软裁剪按 freedTokens 扣减 lastPromptTokens', async () => {
      const events = [];
      let round = 0;
      const hugeOutput = 'B'.repeat(28000);
      const history = [
        { role: 'user', content: 'start' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"1.txt"}' } }] },
        { role: 'tool', tool_call_id: 'c1', name: 'read_file', content: 'ok' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'read_file', arguments: '{"path":"2.txt"}' } }] },
        { role: 'tool', tool_call_id: 'c2', name: 'read_file', content: 'ok' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c3', type: 'function', function: { name: 'read_file', arguments: '{"path":"3.txt"}' } }] },
        { role: 'tool', tool_call_id: 'c3', name: 'read_file', content: 'ok' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c4', type: 'function', function: { name: 'read_file', arguments: '{"path":"4.txt"}' } }] },
        { role: 'tool', tool_call_id: 'c4', name: 'read_file', content: 'ok' },
      ];
      fs.writeFileSync(path.join(tempRoot, 'big1.txt'), hugeOutput, 'utf8');
      fs.writeFileSync(path.join(tempRoot, 'big2.txt'), hugeOutput, 'utf8');

      // 窗口设 22000（78% = 17160）：两份大输出（~14736 tokens）+ lastUsage 18000 会超 78%
      // 但若未先软裁剪，仅第 3 轮时第 1、2 份大输出落在 keepTailTools=4 外会被裁剪掉 ~11500 tokens
      const windowTokens = 22000;
      const runtime = createStandardAgentRuntime({
        aiService: {
          resolveModelContextWindow: AI.resolveModelContextWindow,
          getModelContextWindow: AI.getModelContextWindow,
          async chatStream(_cfg, msgs) {
            round++;
            if (round === 1) {
              return {
                ok: true,
                status: 'completed',
                content: '',
                toolCalls: [
                  { id: 'b1', name: 'read_file', args: { path: 'big1.txt' } },
                  { id: 'b2', name: 'read_file', args: { path: 'big2.txt' } },
                  { id: 's1', name: 'read_file', args: { path: 'tiny.txt' } },
                  { id: 's2', name: 'read_file', args: { path: 'tiny.txt' } },
                  { id: 's3', name: 'read_file', args: { path: 'tiny.txt' } },
                  { id: 's4', name: 'read_file', args: { path: 'tiny.txt' } },
                ],
                // 上报高 promptTokens（超过 22000 * 0.78 = 17160）
                usage: { promptTokens: 18500, completionTokens: 20, totalTokens: 18520 },
              };
            }
            const pruned = msgs.filter(m => m.role === 'tool' && m._pruned);
            assert.equal(pruned.length, 2, '应恰好裁剪 big1.txt 和 big2.txt 两条旧输出');
            return {
              ok: true,
              status: 'completed',
              content: 'survived without full compact',
              toolCalls: [],
              usage: { promptTokens: 7000, completionTokens: 10, totalTokens: 7010 },
            };
          },
        },
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-soft-prune-usage',
        projectRoot: tempRoot,
        prompt: 'read files',
        messages: history,
        cfg: { model: 'gpt-4o', customWindow: windowTokens, compactThreshold: 0.78, apiKey: 'k', baseUrl: 'https://example.invalid/v1' },
      });
      const endEv = await waitForEvent(events, ev => ev.type === 'run_end');
      assert.equal(endEv.status, 'done');
      assert.equal(events.filter(ev => ev.type === 'compact_start').length, 0, '软裁剪扣减 lastPromptTokens 后不应触发全量压缩');
    });

    // ── 三.12: 流式中止/失败后 totalUsage 单调且 lastUsage 不被污染 ───────
    await test('三.12 中止/失败流不会污染 run.lastUsage 或导致 totalUsage 回退', async () => {
      const events = [];
      let round = 0;
      const runtime = createStandardAgentRuntime({
        aiService: {
          resolveModelContextWindow: AI.resolveModelContextWindow,
          getModelContextWindow: AI.getModelContextWindow,
          async chatStream(_cfg, _msgs, _sys, _tools, _ctx, opts) {
            round++;
            if (round === 1) {
              // 第 1 轮正常提交并调用只读工具进入第 2 轮（同一 run 内验证跨轮 lastUsage / totalUsage）
              const u = { promptTokens: 100, completionTokens: 20, totalTokens: 120, cachedTokens: 0, cacheWriteTokens: 0 };
              opts.onEvent({ type: 'usage', usage: u });
              return {
                ok: true,
                status: 'completed',
                content: '',
                toolCalls: [{ id: 'tc_r1', name: 'read_file', args: { path: 'tiny.txt' } }],
                usage: u,
              };
            }
            // 第 2 轮先发出部分 preview usage（类似 Anthropic message_start），随后中止
            const partial = { promptTokens: 250, completionTokens: 0, totalTokens: 250, cachedTokens: 0, cacheWriteTokens: 0 };
            opts.onEvent({ type: 'usage', usage: partial });
            return { ok: false, aborted: true, status: 'aborted' };
          },
        },
        emitEvent: ev => events.push(ev),
      });

      runtime.startRun({
        sessionId: 'sess-usage-abort',
        projectRoot: tempRoot,
        prompt: 'first',
        cfg: { model: 'claude-sonnet-4', apiKey: 'k', baseUrl: 'https://example.invalid' },
      });
      const previewEv = await waitForEvent(events, ev => ev.type === 'usage' && ev.round === 2);
      const endEv = await waitForEvent(events, ev => ev.type === 'run_end');
      assert.equal(endEv.status, 'aborted');
      // totalUsage 不应回退到 120，必须 >= previewEv.totalUsage (370)
      assert.ok(
        endEv.totalUsage.totalTokens >= previewEv.totalUsage.totalTokens,
        `totalUsage 回退: run_end=${endEv.totalUsage.totalTokens} < preview=${previewEv.totalUsage.totalTokens}`
      );
      assert.equal(endEv.totalUsage.totalTokens, 370);
      // lastUsage 保持第 1 轮已提交值，不被第 2 轮中止请求的部分 usage 污染
      assert.equal(endEv.usage.promptTokens, 100);
      assert.equal(endEv.usage.completionTokens, 20);
      assert.equal(runtime.getRunState('sess-usage-abort').lastUsage.promptTokens, 100);

      // 首轮即失败且收到 preview usage：lastUsage 应保持 null，totalUsage 单调不回退
      const eventsFail = [];
      const runtimeFail = createStandardAgentRuntime({
        aiService: {
          resolveModelContextWindow: AI.resolveModelContextWindow,
          getModelContextWindow: AI.getModelContextWindow,
          async chatStream(_cfg, _msgs, _sys, _tools, _ctx, opts) {
            const partial = { promptTokens: 80, completionTokens: 0, totalTokens: 80, cachedTokens: 0, cacheWriteTokens: 0 };
            opts.onEvent({ type: 'usage', usage: partial });
            return { ok: false, status: 'failed', error: 'boom', errorCode: 'AI_STREAM_ERROR' };
          },
        },
        emitEvent: ev => eventsFail.push(ev),
      });
      runtimeFail.startRun({
        sessionId: 'sess-usage-fail',
        projectRoot: tempRoot,
        prompt: 'fail',
        cfg: { model: 'claude-sonnet-4', apiKey: 'k', baseUrl: 'https://example.invalid' },
      });
      const failPreview = await waitForEvent(eventsFail, ev => ev.type === 'usage');
      const failEnd = await waitForEvent(eventsFail, ev => ev.type === 'run_end');
      assert.equal(failEnd.status, 'error');
      assert.equal(failEnd.totalUsage.totalTokens, failPreview.totalUsage.totalTokens);
      assert.equal(failEnd.usage, null);
      assert.equal(runtimeFail.getRunState('sess-usage-fail').lastUsage, null);
    });

    console.log(`\nstandard-wave-c.test.js: ${passed} passed`);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
