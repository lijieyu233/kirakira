const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const AI = require('../src/main/ai/ai-service');
const { createSearchService } = require('../src/main/search/search-service');
const ToolRouter = require('../src/main/ai/ai-tool-router');
const Compaction = require('../src/main/ai/ai-compaction');

const openaiFrame = obj => 'data: ' + JSON.stringify(obj) + '\n\n';
const anthropicFrame = (event, obj) => `event: ${event}\ndata: ${JSON.stringify(obj)}\n\n`;

function mockStreamResponse(chunks, extra = {}) {
  const arr = (Array.isArray(chunks) ? chunks : [chunks]).map(c => Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
  let i = 0;
  return {
    ok: true,
    status: 200,
    headers: new Headers(extra.headers || {}),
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

function mockErrorResponse(status, payload, headers = {}) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return {
    ok: false,
    status,
    headers: new Headers(headers),
    text: async () => body,
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-standard-core-'));
  try {
    // ── 1. ai-service: 模型上下文窗口 & 推理支持 & 协议判定 ──────────────
    await test('getModelContextWindow 与 supportsReasoning 准确匹配常见模型', async () => {
      assert.equal(AI.getModelContextWindow('claude-sonnet-4-20250514'), 200000);
      assert.equal(AI.getModelContextWindow('claude-3-7-sonnet'), 200000);
      assert.equal(AI.getModelContextWindow('gpt-4.1-mini'), 1000000);
      assert.equal(AI.getModelContextWindow('gemini-2.5-pro'), 1000000);
      assert.equal(AI.getModelContextWindow('gemini-1.5-pro'), 1000000);
      assert.equal(AI.getModelContextWindow('gpt-4o'), 128000);
      assert.equal(AI.getModelContextWindow('o3-mini'), 200000);
      assert.equal(AI.getModelContextWindow('deepseek-chat'), 128000);
      assert.equal(AI.getModelContextWindow('qwen-max'), 128000);
      assert.equal(AI.getModelContextWindow('glm-4-plus'), 128000);
      assert.equal(AI.getModelContextWindow('kimi-k2'), 128000);
      assert.equal(AI.getModelContextWindow('unknown-local-model'), 64000);
      assert.equal(AI.getModelContextWindow('unknown-local-model', 32768), 32768);

      assert.equal(AI.supportsReasoning('deepseek-reasoner'), true);
      assert.equal(AI.supportsReasoning('deepseek-r1'), true);
      assert.equal(AI.supportsReasoning('o1'), true);
      assert.equal(AI.supportsReasoning('o3-mini'), true);
      assert.equal(AI.supportsReasoning('o4-mini'), true);
      assert.equal(AI.supportsReasoning('claude-3-7-sonnet'), true);
      assert.equal(AI.supportsReasoning('claude-sonnet-4-20250514'), true);
      assert.equal(AI.supportsReasoning('gemini-2.5-pro'), true);
      assert.equal(AI.supportsReasoning('qwen3-32b'), true);
      assert.equal(AI.supportsReasoning('qwq-32b'), true);
      assert.equal(AI.supportsReasoning('gpt-4o'), false);
      assert.equal(AI.supportsReasoning('claude-3-5-sonnet'), false);

      assert.equal(AI.resolveProtocol({ protocol: 'anthropic', baseUrl: 'https://proxy.example', model: 'foo' }), 'anthropic');
      assert.equal(AI.resolveProtocol({ protocol: 'auto', baseUrl: 'https://api.anthropic.com', model: 'custom' }), 'anthropic');
      assert.equal(AI.resolveProtocol({ protocol: 'auto', baseUrl: 'https://proxy.example/v1/messages', model: 'custom' }), 'anthropic');
      assert.equal(AI.resolveProtocol({ protocol: 'auto', baseUrl: 'https://proxy.example/messages', model: 'custom' }), 'anthropic');
      // 自建 OpenAI 兼容网关跑 claude-* 模型在 auto 下保持 openai 协议，不被误判为 anthropic
      assert.equal(AI.resolveProtocol({ protocol: 'auto', baseUrl: 'https://proxy.example/v1', model: 'claude-sonnet-4' }), 'openai');
      assert.equal(AI.resolveProtocol({ protocol: 'auto', baseUrl: 'http://134.175.67.86/workbuddy-gateway', model: 'claude-sonnet-4' }), 'openai');
      assert.equal(AI.resolveProtocol({ protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'claude-sonnet-4' }), 'openai');
      assert.equal(AI.resolveEndpoint({ baseUrl: 'https://api.anthropic.com' }, 'anthropic', 'chat'), 'https://api.anthropic.com/v1/messages');
      assert.equal(AI.resolveEndpoint({ baseUrl: 'https://api.anthropic.com/v1' }, 'anthropic', 'chat'), 'https://api.anthropic.com/v1/messages');
      assert.equal(AI.resolveEndpoint({ baseUrl: 'https://api.anthropic.com/v1/messages' }, 'anthropic', 'chat'), 'https://api.anthropic.com/v1/messages');
    });

    // ── 2. OpenAI 流式 reasoning_content + cached_tokens + reasoning_effort 降级 ─
    await test('OpenAI 流式 reasoning_content、cached_tokens 与 reasoning_effort 400 自动降级', async () => {
      const requests = [];
      const events = [];
      let deltas = '';
      AI.init({
        fetch: async (_url, opts) => {
          const parsed = JSON.parse(opts.body);
          requests.push(parsed);
          if (requests.length === 1) {
            return mockErrorResponse(400, {
              error: { code: 'unsupported_parameter', param: 'reasoning_effort', message: 'Unsupported parameter: reasoning_effort' },
            });
          }
          const wire = openaiFrame({ choices: [{ delta: { reasoning_content: '第一步思考；' } }] })
            + openaiFrame({ choices: [{ delta: { reasoning: '第二步验证' } }] })
            + openaiFrame({ choices: [{ delta: { content: '最终结论' }, finish_reason: 'stop' }] })
            + openaiFrame({
              choices: [],
              usage: {
                prompt_tokens: 1200,
                completion_tokens: 150,
                total_tokens: 1350,
                prompt_tokens_details: { cached_tokens: 900 },
              },
            })
            + 'data: [DONE]\n\n';
          return mockStreamResponse(wire);
        },
      });

      const res = await AI.chatStream(
        { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', model: 'o3-mini', protocol: 'openai', reasoningEffort: 'high' },
        [{ role: 'user', content: '分析代码' }],
        d => { deltas += d; },
        [],
        { requestId: 'oai-reasoning' },
        { onEvent: ev => events.push(ev), retryBaseMs: 5 }
      );

      assert.equal(res.ok, true);
      assert.equal(res.protocol, 'openai');
      assert.equal(requests.length, 2);
      assert.equal(requests[0].reasoning_effort, 'high');
      assert.equal(requests[1].reasoning_effort, undefined);
      assert.equal(res.capabilities.downgrades.length, 1);
      assert.equal(res.capabilities.downgrades[0].feature, 'reasoningEffort');
      assert.equal(res.content, '最终结论');
      assert.equal(res.text, '最终结论');
      assert.equal(deltas, '最终结论');
      assert.equal(res.reasoning, '第一步思考；第二步验证');
      assert.equal(res.reasoningBlocks.length, 1);
      assert.equal(res.reasoningBlocks[0].thinking, '第一步思考；第二步验证');
      assert.equal(res.usage.promptTokens, 1200);
      assert.equal(res.usage.completionTokens, 150);
      assert.equal(res.usage.totalTokens, 1350);
      assert.equal(res.usage.cachedTokens, 900);
      assert.equal(res.usage.cache_hit, 900);
      assert.equal(res.usage.cache_miss, 300);
      assert.deepEqual(
        events.filter(e => e.type === 'thinking_delta').map(e => e.delta),
        ['第一步思考；', '第二步验证']
      );
      assert(events.some(e => e.type === 'text_delta' && e.delta === '最终结论'));
      assert(events.some(e => e.type === 'usage' && e.usage.cachedTokens === 900));
    });

    // ── 3. OpenAI 429 / 503 / 提前 EOF 指数退避重试，以及 401 / 已输出后断流 / Abort 不重试 ─
    await test('429(Retry-After) + 503 + 未输出提前 EOF 指数退避重试成功', async () => {
      let attempt = 0;
      const retries = [];
      AI.init({
        fetch: async () => {
          attempt++;
          if (attempt === 1) return mockErrorResponse(429, { error: { message: 'rate limit' } }, { 'retry-after': '0' });
          if (attempt === 2) return mockErrorResponse(503, { error: { message: 'service unavailable' } });
          if (attempt === 3) return mockStreamResponse([]); // 未输出任何内容前提前 EOF
          return mockStreamResponse(
            openaiFrame({ choices: [{ delta: { content: '重试后成功' }, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n'
          );
        },
      });

      const res = await AI.chatStream(
        { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', model: 'gpt-4o', protocol: 'openai' },
        [{ role: 'user', content: 'hi' }],
        null,
        [],
        { requestId: 'retry-ok' },
        { retryBaseMs: 5, onEvent: ev => { if (ev.type === 'retry') retries.push(ev); } }
      );

      assert.equal(res.ok, true);
      assert.equal(res.content, '重试后成功');
      assert.equal(attempt, 4);
      assert.equal(retries.length, 3);
      assert.equal(retries[0].attempt, 1);
      assert.equal(retries[0].delayMs, 0); // 尊重 Retry-After: 0
      assert.equal(retries[1].attempt, 2);
      assert.equal(retries[2].attempt, 3);
    });

    await test('401 不重试、已输出文本后提前断流不重试、Abort 立即取消重试', async () => {
      // 401 不重试
      let calls401 = 0;
      AI.init({ fetch: async () => { calls401++; return mockErrorResponse(401, { error: { message: 'bad key' } }); } });
      const r401 = await AI.chatStream(
        { baseUrl: 'https://api.example.com/v1', apiKey: 'bad', model: 'gpt-4o', protocol: 'openai' },
        [{ role: 'user', content: 'hi' }],
        null,
        [],
        { requestId: 'no-retry-401' },
        { retryBaseMs: 5 }
      );
      assert.equal(r401.ok, false);
      assert.equal(r401.httpStatus, 401);
      assert.equal(calls401, 1);

      // 已输出部分文本后的断流绝不重试
      let callsPartial = 0;
      AI.init({
        fetch: async () => {
          callsPartial++;
          return mockStreamResponse(openaiFrame({ choices: [{ delta: { content: '半截正文' } }] }));
        },
      });
      const rPartial = await AI.chatStream(
        { baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'gpt-4o', protocol: 'openai' },
        [{ role: 'user', content: 'hi' }],
        null,
        [],
        { requestId: 'no-retry-partial' },
        { retryBaseMs: 5 }
      );
      assert.equal(rPartial.status, 'incomplete');
      assert.equal(rPartial.errorCode, 'AI_UNEXPECTED_EOF');
      assert.equal(rPartial.content, '半截正文');
      assert.equal(callsPartial, 1);

      // 重试退避等待期间 Abort 立即终止，不再发起下一次请求
      let callsAbort = 0;
      const ac = new AbortController();
      AI.init({
        fetch: async () => {
          callsAbort++;
          return mockErrorResponse(503, { error: { message: 'busy' } });
        },
      });
      const pAbort = AI.chatStream(
        { baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'gpt-4o', protocol: 'openai' },
        [{ role: 'user', content: 'hi' }],
        null,
        [],
        { requestId: 'abort-retry' },
        {
          retryBaseMs: 5000,
          signal: ac.signal,
          onEvent: ev => {
            if (ev.type === 'retry') setTimeout(() => ac.abort(), 15);
          },
        }
      );
      const rAbort = await pAbort;
      assert.equal(rAbort.aborted, true);
      assert.equal(callsAbort, 1);
    });

    // ── 4. Anthropic Messages 请求转换与 SSE 流式解析 ────────────────────
    await test('Anthropic 请求体转换：system/tools cache_control、thinking+signature、tool_result 合并与图片', async () => {
      const inputMessages = [
        { role: 'system', content: '系统提示 A' },
        { role: 'system', content: '系统提示 B' },
        {
          role: 'user',
          content: [
            { type: 'text', text: '看看这张图' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
          ],
        },
        {
          role: 'assistant',
          content: '我来检查两个文件',
          reasoningBlocks: [{ type: 'thinking', thinking: '需要同时读 a 和 b', signature: 'sig_prev_1' }],
          tool_calls: [
            { id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.js"}' } },
            { id: 'call_2', type: 'function', function: { name: 'read_file', arguments: '{"path":"b.js"}' } },
          ],
        },
        { role: 'tool', tool_call_id: 'call_1', name: 'read_file', content: 'content A' },
        { role: 'tool', tool_call_id: 'call_2', name: 'read_file', content: 'content B' },
      ];
      const inputTools = [
        { type: 'function', function: { name: 'read_file', description: '读文件', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
        { type: 'function', function: { name: 'list_files', description: '列目录', parameters: { type: 'object', properties: {} } } },
      ];

      const body = AI.buildAnthropicRequestBody(
        { model: 'claude-sonnet-4-20250514', reasoningEffort: 'high', maxTokens: 4096 },
        inputMessages,
        inputTools
      );

      // system 合并且最后一块带 cache_control
      assert.equal(body.system.length, 2);
      assert.equal(body.system[0].cache_control, undefined);
      assert.deepEqual(body.system[1].cache_control, { type: 'ephemeral' });

      // tools 转换且最后一个带 cache_control
      assert.equal(body.tools.length, 2);
      assert.equal(body.tools[0].name, 'read_file');
      assert.deepEqual(body.tools[0].input_schema.required, ['path']);
      assert.equal(body.tools[0].cache_control, undefined);
      assert.deepEqual(body.tools[1].cache_control, { type: 'ephemeral' });

      // thinking 预算与 max_tokens > budget_tokens
      assert.deepEqual(body.thinking, { type: 'enabled', budget_tokens: 16384 });
      assert(body.max_tokens > body.thinking.budget_tokens);

      // user/assistant 严格交替且多条 tool_result 合并到同一 user turn
      assert.deepEqual(body.messages.map(m => m.role), ['user', 'assistant', 'user']);
      // 图片转换
      assert.deepEqual(body.messages[0].content[1], {
        type: 'image',
        source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' },
      });
      // assistant 保留 thinking + signature、text、tool_use
      assert.deepEqual(body.messages[1].content[0], { type: 'thinking', thinking: '需要同时读 a 和 b', signature: 'sig_prev_1' });
      assert.deepEqual(body.messages[1].content[1], { type: 'text', text: '我来检查两个文件' });
      assert.equal(body.messages[1].content[2].type, 'tool_use');
      assert.deepEqual(body.messages[1].content[2].input, { path: 'a.js' });
      // 合并后的两个 tool_result
      assert.equal(body.messages[2].content.length, 2);
      assert.equal(body.messages[2].content[0].type, 'tool_result');
      assert.equal(body.messages[2].content[0].tool_use_id, 'call_1');
      assert.equal(body.messages[2].content[1].tool_use_id, 'call_2');
    });

    await test('Anthropic Messages SSE 流式解析 thinking/signature/text/tool_use/usage', async () => {
      let capturedUrl = '', capturedHeaders = null;
      const events = [];
      let streamedText = '';

      const wire = anthropicFrame('message_start', {
        type: 'message_start',
        message: { id: 'msg_1', usage: { input_tokens: 200, cache_read_input_tokens: 800, cache_creation_input_tokens: 100 } },
      })
        + anthropicFrame('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } })
        + anthropicFrame('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '先读取' } })
        + anthropicFrame('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '目标文件' } })
        + anthropicFrame('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig_part_1' } })
        + anthropicFrame('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: '_part_2' } })
        + anthropicFrame('content_block_stop', { type: 'content_block_stop', index: 0 })
        + anthropicFrame('content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } })
        + anthropicFrame('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '正在查看 ' } })
        + anthropicFrame('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'package.json' } })
        + anthropicFrame('content_block_stop', { type: 'content_block_stop', index: 1 })
        + anthropicFrame('content_block_start', { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_01', name: 'read_file', input: {} } })
        + anthropicFrame('content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"path":' } })
        + anthropicFrame('content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"package.json"}' } })
        + anthropicFrame('content_block_stop', { type: 'content_block_stop', index: 2 })
        + anthropicFrame('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 75 } })
        + anthropicFrame('message_stop', { type: 'message_stop' });

      // 故意按小块切片验证跨 chunk UTF-8 与 SSE 行拼接
      const rawBytes = Buffer.from(wire, 'utf8');
      const chunks = [];
      for (let off = 0; off < rawBytes.length; off += 19) chunks.push(rawBytes.subarray(off, off + 19));

      AI.init({
        fetch: async (url, opts) => {
          capturedUrl = url;
          capturedHeaders = opts.headers;
          return mockStreamResponse(chunks);
        },
      });

      const res = await AI.chatStream(
        { baseUrl: 'https://api.anthropic.com', apiKey: 'sk-ant-test', model: 'claude-sonnet-4-20250514', protocol: 'auto', reasoningEffort: 'low' },
        [{ role: 'user', content: '读一下 package.json' }],
        d => { streamedText += d; },
        [{ type: 'function', function: { name: 'read_file', description: '读文件', parameters: { type: 'object', properties: { path: { type: 'string' } } } } }],
        { requestId: 'anth-1' },
        { onEvent: ev => events.push(ev) }
      );

      assert.equal(capturedUrl, 'https://api.anthropic.com/v1/messages');
      assert.equal(capturedHeaders['x-api-key'], 'sk-ant-test');
      assert.equal(capturedHeaders['anthropic-version'], '2023-06-01');
      assert.equal(res.ok, true);
      assert.equal(res.protocol, 'anthropic');
      assert.equal(res.finishReason, 'tool_calls');
      assert.equal(res.content, '正在查看 package.json');
      assert.equal(streamedText, '正在查看 package.json');
      assert.equal(res.reasoning, '先读取目标文件');
      assert.deepEqual(res.reasoningBlocks, [{ type: 'thinking', thinking: '先读取目标文件', signature: 'sig_part_1_part_2' }]);
      assert.equal(res.toolCalls.length, 1);
      assert.deepEqual(res.toolCalls[0], { id: 'toolu_01', name: 'read_file', args: { path: 'package.json' } });
      assert.equal(res.usage.promptTokens, 1100);
      assert.equal(res.usage.completionTokens, 75);
      assert.equal(res.usage.totalTokens, 1175);
      assert.equal(res.usage.cachedTokens, 800);
      assert.equal(res.usage.cacheWriteTokens, 100);
      assert.equal(events.filter(e => e.type === 'thinking_delta').length, 2);
      assert.equal(events.filter(e => e.type === 'text_delta').length, 2);
    });

    // ── 5. fetchModels 双协议解析 ────────────────────────────────────────
    await test('fetchModels 支持 OpenAI 与 Anthropic 双协议模型列表解析', async () => {
      const seen = [];
      AI.init({
        fetch: async (url, opts) => {
          seen.push({ url, headers: opts.headers });
          if (url.includes('anthropic.com')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                data: [
                  { id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4' },
                  { id: 'claude-3-5-haiku', display_name: 'Claude 3.5 Haiku' },
                ],
              }),
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: [
                { id: 'gpt-4.1', context_length: 1000000 },
                { id: 'deepseek-reasoner' },
              ],
            }),
          };
        },
      });

      const oai = await AI.fetchModels({ baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-oai', protocol: 'openai' });
      assert.equal(oai.ok, true);
      assert.equal(seen[0].url, 'https://api.openai.com/v1/models');
      assert.equal(seen[0].headers.Authorization, 'Bearer sk-oai');
      assert.equal(oai.models.length, 2);
      assert.equal(oai.models[0].contextWindow, 1000000);
      assert.equal(oai.models[1].supportsReasoning, true);

      const anth = await AI.fetchModels({ baseUrl: 'https://api.anthropic.com', apiKey: 'sk-ant', protocol: 'auto' });
      assert.equal(anth.ok, true);
      assert.equal(seen[1].url, 'https://api.anthropic.com/v1/models');
      assert.equal(seen[1].headers['x-api-key'], 'sk-ant');
      assert.equal(seen[1].headers['anthropic-version'], '2023-06-01');
      assert.equal(anth.models[0].label, 'Claude Sonnet 4');
      assert.equal(anth.models[0].contextWindow, 200000);
      assert.equal(anth.models[0].supportsReasoning, true);
      assert.equal(anth.models[1].supportsReasoning, false);
    });

    await test('fetchModels / chatStream 裸网关自动回退 /v1、HTML 诊断、401 脱敏与 testConnection', async () => {
      // 1) 裸网关 /models 404 -> 自动回退 /v1/models 并返回 resolvedBaseUrl，兼容嵌套 data.models
      const urls1 = [];
      AI.init({
        fetch: async (url) => {
          urls1.push(url);
          if (url === 'http://134.175.67.86/workbuddy-gateway/models') {
            return { ok: false, status: 404, headers: new Headers(), text: async () => 'Not Found' };
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'Content-Type': 'application/json' }),
            text: async () => JSON.stringify({ data: { models: [{ id: 'claude-sonnet-4' }, { id: 'gpt-4o' }] } }),
          };
        },
      });
      const r1 = await AI.fetchModels({ baseUrl: 'http://134.175.67.86/workbuddy-gateway', apiKey: 'sk-gw', protocol: 'auto' });
      assert.equal(r1.ok, true);
      assert.equal(r1.protocol, 'openai');
      assert.deepEqual(urls1, [
        'http://134.175.67.86/workbuddy-gateway/models',
        'http://134.175.67.86/workbuddy-gateway/v1/models',
      ]);
      assert.equal(r1.resolvedBaseUrl, 'http://134.175.67.86/workbuddy-gateway/v1');
      assert.deepEqual(r1.models.map(m => m.id), ['claude-sonnet-4', 'gpt-4o']);

      // 2) 裸网关 /models 返回 200 HTML 登录/首页 -> 自动回退 /v1/models 成功
      const urls2 = [];
      AI.init({
        fetch: async (url) => {
          urls2.push(url);
          if (url === 'http://127.0.0.1:8080/models') {
            return {
              ok: true,
              status: 200,
              headers: new Headers({ 'Content-Type': 'text/html; charset=utf-8' }),
              text: async () => '<!doctype html><html><body>Gateway Home</body></html>',
            };
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            text: async () => JSON.stringify({ result: [{ id: 'qwen3-coder' }] }),
          };
        },
      });
      const r2 = await AI.fetchModels({ baseUrl: 'http://127.0.0.1:8080', protocol: 'auto' });
      assert.equal(r2.ok, true);
      assert.equal(r2.resolvedBaseUrl, 'http://127.0.0.1:8080/v1');
      assert.deepEqual(r2.models.map(m => m.id), ['qwen3-coder']);
      assert.equal(urls2.length, 2);

      // 3) 全部候选均返回 HTML -> 清晰可读的 HTML 人话诊断（含 /v1 提示）
      AI.init({
        fetch: async () => ({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/html' }),
          text: async () => '<html><title>Login</title></html>',
        }),
      });
      const rHtml = await AI.fetchModels({ baseUrl: 'http://134.175.67.86/workbuddy-gateway', protocol: 'auto' });
      assert.equal(rHtml.ok, false);
      assert.match(rHtml.error, /HTML/);
      assert.match(rHtml.error, /\/v1/);

      // 4) HTTP 401 -> 清晰提示 API Key 无效且脱敏不泄漏 key
      let calls401 = 0;
      AI.init({
        fetch: async () => {
          calls401++;
          return { ok: false, status: 401, headers: new Headers(), text: async () => JSON.stringify({ error: { message: 'invalid token sk-secret-123' } }) };
        },
      });
      const r401 = await AI.fetchModels({ baseUrl: 'http://134.175.67.86/workbuddy-gateway', apiKey: 'sk-secret-123' });
      assert.equal(r401.ok, false);
      assert.equal(r401.httpStatus, 401);
      assert.equal(calls401, 1);
      assert.match(r401.error, /API Key 无效/);
      assert(!r401.error.includes('sk-secret-123'));

      // 5) 误粘贴完整端点 /v1/chat/completions -> 规范化为 /v1
      let seenNorm = '';
      AI.init({
        fetch: async (url) => {
          seenNorm = url;
          return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ data: [{ id: 'gpt-4.1' }] }) };
        },
      });
      const rNorm = await AI.fetchModels({ baseUrl: 'https://gw.example/v1/chat/completions' });
      assert.equal(rNorm.ok, true);
      assert.equal(seenNorm, 'https://gw.example/v1/models');
      assert.equal(rNorm.resolvedBaseUrl, 'https://gw.example/v1');

      // 6) chatStream 裸网关 404 自动回退 /v1/chat/completions 成功
      const chatUrls = [];
      AI.init({
        fetch: async (url) => {
          chatUrls.push(url);
          if (url === 'http://134.175.67.86/workbuddy-gateway/chat/completions') {
            return mockErrorResponse(404, 'Not Found');
          }
          return mockStreamResponse(
            openaiFrame({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n'
          );
        },
      });
      const chatRes = await AI.chatStream(
        { baseUrl: 'http://134.175.67.86/workbuddy-gateway', apiKey: 'sk-gw', model: 'claude-sonnet-4', protocol: 'auto' },
        [{ role: 'user', content: 'hi' }],
        null,
        [],
        { requestId: 'gw-fallback' }
      );
      assert.equal(chatRes.ok, true);
      assert.equal(chatRes.protocol, 'openai');
      assert.equal(chatRes.content, 'OK');
      assert.equal(chatRes.resolvedBaseUrl, 'http://134.175.67.86/workbuddy-gateway/v1');
      assert.deepEqual(chatUrls, [
        'http://134.175.67.86/workbuddy-gateway/chat/completions',
        'http://134.175.67.86/workbuddy-gateway/v1/chat/completions',
      ]);

      // 7) testConnection 无 model 走 models，有 model 走 chat
      const connChat = await AI.testConnection({
        baseUrl: 'http://134.175.67.86/workbuddy-gateway',
        apiKey: 'sk-gw',
        model: 'claude-sonnet-4',
        protocol: 'auto',
      });
      assert.equal(connChat.ok, true);
      assert.equal(connChat.mode, 'chat');
      assert.equal(connChat.resolvedBaseUrl, 'http://134.175.67.86/workbuddy-gateway/v1');
    });

    // ── 6. search-service: 正则、非法正则、零宽防死循环、filePattern、contextLines ─
    await test('search-service 支持正则、非法正则安全返回、零宽防死循环、glob 与上下文行', async () => {
      const root = path.join(tempRoot, 'search-proj');
      fs.mkdirSync(path.join(root, 'src', 'nested'), { recursive: true });
      fs.mkdirSync(path.join(root, 'styles'), { recursive: true });
      fs.writeFileSync(path.join(root, 'src', 'app.js'), 'line1\nconst foo123 = 1;\nconst foo456 = 2;\nline4\nline5\n');
      fs.writeFileSync(path.join(root, 'src', 'nested', 'util.ts'), 'export function foo999() {}\n');
      fs.writeFileSync(path.join(root, 'styles', 'main.css'), '.foo777 { color: red; }\n');

      const service = createSearchService();
      const mkReq = (id, query, options) => ({ requestId: id, root, projectGeneration: 1, query, options });

      // 正则 + contextLines
      const reRes = await service.start(1, mkReq('re-1', 'foo\\d+', { regex: true, contextLines: 1 }));
      assert.equal(reRes.doneReason, 'complete');
      assert.equal(reRes.results.length, 4);
      const appHits = reRes.results.filter(h => h.file === 'src/app.js');
      assert.equal(appHits.length, 2);
      assert.equal(appHits[0].match, 'foo123');
      assert.deepEqual(appHits[0].before, ['line1']);
      assert.deepEqual(appHits[0].after, ['const foo456 = 2;']);

      // 非法正则不抛异常，返回明确错误
      const badRe = await service.start(1, mkReq('re-bad', '[unclosed(', { regex: true }));
      assert.equal(badRe.doneReason, 'error');
      assert.equal(badRe.ok, false);
      assert.deepEqual(badRe.matches, []);
      assert(badRe.error.includes('无效的正则表达式'));

      // 零宽匹配不死循环
      const zeroWidth = await service.start(1, mkReq('re-zw', '^', { regex: true, filePattern: '*.css' }));
      assert.equal(zeroWidth.doneReason, 'complete');
      assert.equal(zeroWidth.results.length, 1);
      assert.equal(zeroWidth.results[0].startColumn, 1);

      const zeroWidthStar = await service.start(1, mkReq('re-zw2', 'z*', { regex: true, filePattern: '*.css' }));
      assert.equal(zeroWidthStar.doneReason, 'complete');
      assert(zeroWidthStar.results.length > 0 && zeroWidthStar.results.length <= 50);

      // filePattern glob: *.{js,css} 与 src/**/*.ts
      const globBrace = await service.start(1, mkReq('glob-1', 'foo\\d+', { regex: true, filePattern: '*.{js,css}' }));
      assert.equal(globBrace.doneReason, 'complete');
      assert.deepEqual([...new Set(globBrace.results.map(h => h.file))].sort(), ['src/app.js', 'styles/main.css']);

      const globDeep = await service.start(1, mkReq('glob-2', 'foo\\d+', { regex: true, filePattern: 'src/**/*.ts' }));
      assert.equal(globDeep.doneReason, 'complete');
      assert.deepEqual(globDeep.results.map(h => h.file), ['src/nested/util.ts']);
    });

    // ── 7. ai-tool-router: 模式过滤、只读判定、工具包按需激活与 MCP 挂载 ──
    await test('ai-tool-router 模式过滤(ask/plan/agent)、isReadOnlyTool、toolkit 激活与 MCP 挂载', async () => {
      assert.equal(ToolRouter.CORE_TOOLS.length, 17);
      assert.equal(Object.keys(ToolRouter.TOOLKIT_CATALOG).length, 7);

      // ask 模式仅只读核心工具
      const askNames = ToolRouter.getToolsForSession({ mode: 'ask', activeToolkits: ['ssh'] }).map(t => t.function.name);
      assert.deepEqual(askNames.sort(), ['glob_files', 'list_files', 'read_file', 'read_image', 'search_files', 'web_fetch', 'web_search']);
      assert(askNames.every(n => ToolRouter.isReadOnlyTool(n)));

      // plan 模式：只读核心 + todo_write/ask_user/spawn_subagent/activate_toolkit + 只读工作台查询（绝不含写工具）
      const planNames = ToolRouter.getToolsForSession({ mode: 'plan', activeToolkits: ['editor', 'database'] }).map(t => t.function.name);
      assert(planNames.includes('read_file'));
      assert(planNames.includes('todo_write'));
      assert(planNames.includes('ask_user'));
      assert(planNames.includes('spawn_subagent'));
      assert(planNames.includes('editor_state'));
      assert(planNames.includes('outline_read'));
      assert(planNames.includes('database_state'));
      assert(planNames.includes('database_query'));
      assert(!planNames.includes('write_file'));
      assert(!planNames.includes('generate_image'));
      assert(!planNames.includes('replace_edit'));
      assert(!planNames.includes('run_command'));
      assert(!planNames.includes('database_connect'));

      // agent 模式：全部核心 + 激活的 toolkit + 已连接 MCP 工具
      const agentTools = ToolRouter.getToolsForSession({
        mode: 'agent',
        activeToolkits: ['ssh', 'study'],
        mcpTools: [
          { serverId: 'github', name: 'create_issue', description: '创建 Issue', inputSchema: { type: 'object', properties: { title: { type: 'string' } } } },
        ],
      });
      const agentNames = agentTools.map(t => t.function.name);
      assert(agentNames.includes('write_file'));
      assert(agentNames.includes('generate_image'));
      assert(agentNames.includes('activate_toolkit'));
      assert(agentNames.includes('ssh_sessions'));
      assert(agentNames.includes('remote_op'));
      assert(agentNames.includes('study_transcript'));
      assert(!agentNames.includes('browser_open')); // 未激活域不注入
      assert(agentNames.includes('mcp__github__create_issue'));

      // isReadOnlyTool 判定（含参数级 database_query / database_job）
      assert.equal(ToolRouter.isReadOnlyTool('read_file'), true);
      assert.equal(ToolRouter.isReadOnlyTool('read_command_output'), true);
      assert.equal(ToolRouter.isReadOnlyTool('activate_toolkit'), true);
      assert.equal(ToolRouter.isReadOnlyTool('editor_state'), true);
      assert.equal(ToolRouter.isReadOnlyTool('database_query', { sql: 'SELECT 1', write: false }), true);
      assert.equal(ToolRouter.isReadOnlyTool('database_query', { sql: 'DELETE FROM t', write: true }), false);
      assert.equal(ToolRouter.isReadOnlyTool('database_job', { job: 'j1', operation: 'read' }), true);
      assert.equal(ToolRouter.isReadOnlyTool('database_job', { job: 'j1', operation: 'export' }), false);
      assert.equal(ToolRouter.isReadOnlyTool('write_file'), false);
      assert.equal(ToolRouter.isReadOnlyTool('run_command'), false);
      assert.equal(ToolRouter.isReadOnlyTool('remote_op'), false);

      // buildToolkitSummaryPrompt
      const summaryPrompt = ToolRouter.buildToolkitSummaryPrompt([{ id: 'github', toolCount: 5, description: 'GitHub 仓库协作' }]);
      assert(summaryPrompt.includes('activate_toolkit'));
      assert(summaryPrompt.includes('browser'));
      assert(summaryPrompt.includes('mcp:github'));
    });

    // ── 8. ai-compaction: 估算、清洗、阈值判定、LLM 摘要与降级 ────────────
    await test('ai-compaction Token 估算、阈值判定与孤立 tool_call/tool_result 清洗', async () => {
      // 图片约 1000 tokens
      const imgTokens = Compaction.estimateTokens([
        { role: 'user', content: [{ type: 'text', text: '分析截图' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA=' } }] },
      ]);
      assert(imgTokens >= 1000 && imgTokens < 1100);

      // 阈值判定（优先结合真实 lastPromptTokens）
      const check1 = Compaction.shouldCompact({
        messages: [{ role: 'user', content: '短消息' }],
        model: 'gpt-4o',
        lastPromptTokens: 105000,
        threshold: 0.78,
      });
      assert.equal(check1.windowTokens, 128000);
      assert.equal(check1.needed, true);
      assert(check1.ratio >= 0.78);

      const check2 = Compaction.shouldCompact({
        messages: [{ role: 'user', content: '短消息' }],
        model: 'claude-sonnet-4',
        lastPromptTokens: 10000,
      });
      assert.equal(check2.needed, false);
      assert.equal(check2.windowTokens, 200000);

      // 历史清洗：孤立 tool_result + 缺结果 tool_call + 重复 tool_result
      const dirty = [
        { role: 'tool', tool_call_id: 'orphan_0', name: 'read_file', content: '孤立结果' },
        { role: 'user', content: '请检查' },
        {
          role: 'assistant',
          content: '调用两个工具',
          tool_calls: [
            { id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.js"}' } },
            { id: 'c2', type: 'function', function: { name: 'read_file', arguments: '{"path":"b.js"}' } },
          ],
        },
        { role: 'tool', tool_call_id: 'c1', name: 'read_file', content: 'ok a' },
        { role: 'tool', tool_call_id: 'c1', name: 'read_file', content: 'duplicate a' },
        { role: 'tool', tool_call_id: 'orphan_mid', name: 'read_file', content: '不匹配 id' },
        {
          role: 'assistant',
          content: '无结果的调用',
          tool_calls: [{ id: 'c3', type: 'function', function: { name: 'run_command', arguments: '{"command":"ls"}' } }],
        },
        { role: 'user', content: '继续' },
      ];

      const clean = Compaction.sanitizeHistory(dirty);
      assert.equal(clean[0].role, 'user');
      assert.equal(clean[1].role, 'assistant');
      assert.equal(clean[1].tool_calls.length, 1);
      assert.equal(clean[1].tool_calls[0].id, 'c1');
      assert.equal(clean[2].role, 'tool');
      assert.equal(clean[2].tool_call_id, 'c1');
      assert.equal(clean[3].role, 'assistant');
      assert.equal(clean[3].tool_calls, undefined);
      assert.equal(clean[3].content, '无结果的调用');
      assert.equal(clean[4].role, 'user');
    });

    await test('ai-compaction LLM 摘要压缩保留最近工具组完整性，LLM 报错时优雅降级', async () => {
      const longOutput = 'const x = 1;\n'.repeat(400);
      const history = [
        { role: 'system', content: '你是 KiraKira 助手' },
        { role: 'user', content: '请修复 src/main/ai/ai-service.js 的重试问题' },
        {
          role: 'assistant',
          content: '我先读取文件',
          tool_calls: [{ id: 't1', type: 'function', function: { name: 'read_file', arguments: '{"path":"src/main/ai/ai-service.js"}' } }],
        },
        { role: 'tool', tool_call_id: 't1', name: 'read_file', content: longOutput },
        { role: 'assistant', content: '发现缺少 429 重试逻辑。' },
        { role: 'user', content: '顺便看下 tests/ai-runs.test.js' },
        {
          role: 'assistant',
          content: '读取测试文件',
          tool_calls: [{ id: 't2', type: 'function', function: { name: 'read_file', arguments: '{"path":"tests/ai-runs.test.js"}' } }],
        },
        { role: 'tool', tool_call_id: 't2', name: 'read_file', content: 'AssertionError: 429 error sample' },
        { role: 'user', content: '开始修改' },
        { role: 'assistant', content: '正在准备修改方案' },
      ];

      // 1) LLM 摘要压缩成功，且 keepRecent=3 落在 tool(t2) 上时会自动回退包含 assistant(t2)
      let passedTools = null;
      const mockAiOk = {
        async chatStream(_cfg, _msgs, _onDelta, tools) {
          passedTools = tools;
          return {
            ok: true,
            complete: true,
            content: '## 当前目标\n修复重试问题\n\n## 已修改/关键文件\n- src/main/ai/ai-service.js\n\n## 关键结论与约束\n保持向后兼容\n\n## 待办与下一步\n实现退避重试',
          };
        },
      };

      const llmRes = await Compaction.compactMessages({
        cfg: { baseUrl: 'https://api.example.com/v1', model: 'gpt-4o' },
        messages: history,
        aiService: mockAiOk,
        keepRecent: 3,
      });

      assert.equal(llmRes.compacted, true);
      assert.equal(llmRes.method, 'llm');
      assert.deepEqual(passedTools, []);
      assert(llmRes.summary.includes('## 当前目标'));
      assert(llmRes.summary.includes('## 待办与下一步'));
      assert.equal(llmRes.messages[0].role, 'system');
      assert(llmRes.messages[1].content.includes('上下文摘要'));
      // 最近保留部分必须完整保留 assistant(t2) + tool(t2)，没有拆散！
      const t2Call = llmRes.messages.find(m => m.role === 'assistant' && m.tool_calls?.some(c => c.id === 't2'));
      const t2Tool = llmRes.messages.find(m => m.role === 'tool' && m.tool_call_id === 't2');
      assert(t2Call && t2Tool);
      assert(llmRes.afterTokens < llmRes.beforeTokens);

      // 2) LLM 抛错时优雅降级为 fallback，保留关键路径与错误摘要且绝不崩溃
      const mockAiFail = {
        async chatStream() {
          throw new Error('network offline');
        },
      };
      const fbRes = await Compaction.compactMessages({
        cfg: { baseUrl: 'https://api.example.com/v1', model: 'gpt-4o' },
        messages: history,
        aiService: mockAiFail,
        keepRecent: 2,
      });

      assert.equal(fbRes.compacted, true);
      assert.equal(fbRes.method, 'fallback');
      assert(fbRes.summary.includes('## 当前目标'));
      assert(fbRes.summary.includes('## 已修改/关键文件'));
      assert(fbRes.summary.includes('src/main/ai/ai-service.js'));
      assert(fbRes.summary.includes('AssertionError'));
      assert(fbRes.afterTokens < fbRes.beforeTokens);
    });

    // ── 12. 逐模型思考强度（含 off/xhigh/max）与 /v1/models 能力/上下文窗口解析 ──
    await test('fetchModels 解析网关 capabilities/effective，并支持逐模型思考强度与窗口覆盖', async () => {
      AI.init({
        fetch: async () => ({
          ok: true,
          status: 200,
          headers: new Map([['content-type', 'application/json']]),
          async text() {
            return JSON.stringify({
              object: 'list',
              data: [
                {
                  id: 'deepseek-v4.1-flash',
                  capabilities: {
                    reasoning: true,
                    canDisableThinking: true,
                    supportedEfforts: ['low', 'high', 'max'],
                    defaultEffort: 'high',
                    contextLengths: [300000, 600000, 1000000],
                    maxInputTokens: 1000000,
                  },
                  effective: {
                    reasoningEffort: 'high',
                    disableThinking: false,
                    contextLength: 1000000,
                  },
                },
                {
                  id: 'deepseek-v4-pro',
                  capabilities: {
                    reasoning: true,
                    canDisableThinking: true,
                    supportedEfforts: ['high', 'xhigh'],
                    contextLengths: [300000, 600000, 1000000],
                    maxInputTokens: 300000,
                  },
                },
              ],
            });
          },
        }),
      });
      const fetched = await AI.fetchModels({ baseUrl: 'http://127.0.0.1:8787/v1', apiKey: 'sk-wb', protocol: 'openai' });
      assert.equal(fetched.ok, true);
      assert.equal(fetched.models.length, 2);
      assert.equal(fetched.models[0].contextWindow, 1000000);
      assert.deepEqual(fetched.models[0].contextLengths, [300000, 600000, 1000000]);
      assert.deepEqual(fetched.models[0].supportedEfforts, ['low', 'high', 'max']);
      assert.equal(fetched.models[0].canDisableThinking, true);
      assert.equal(fetched.models[0].effectiveEffort, 'high');
      assert.equal(fetched.models[1].contextWindow, 300000);
      assert.deepEqual(fetched.models[1].supportedEfforts, ['high', 'xhigh']);

      assert.equal(AI.resolveModelContextWindow({
        model: 'deepseek-v4.1-flash',
        modelSettings: { 'deepseek-v4.1-flash': { contextWindow: 600000 } },
        modelCatalog: { 'deepseek-v4.1-flash': { contextWindow: 1000000 } },
      }), 600000);
      assert.equal(AI.resolveModelContextWindow({
        model: 'deepseek-v4.1-flash',
        modelCatalog: { 'deepseek-v4.1-flash': { contextWindow: 1000000 } },
      }), 1000000);

      // 发送逐模型 reasoning_effort='xhigh' 与 reasoningEffort='off' (thinking.disabled)
      const sent = [];
      AI.init({
        fetch: async (_url, opts) => {
          sent.push(JSON.parse(opts.body));
          return mockStreamResponse(openaiFrame({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n');
        },
      });
      await AI.chatStream(
        {
          baseUrl: 'http://127.0.0.1:8787/v1',
          apiKey: 'sk-wb',
          model: 'deepseek-v4-pro',
          protocol: 'openai',
          modelSettings: { 'deepseek-v4-pro': { reasoningEffort: 'xhigh' } },
        },
        [{ role: 'user', content: 'hi' }],
        () => {},
        [],
        { requestId: 'wb-xhigh' },
        { retryBaseMs: 5 }
      );
      assert.equal(sent[0].reasoning_effort, 'xhigh');
      assert.equal(sent[0].thinking, undefined);

      await AI.chatStream(
        {
          baseUrl: 'http://127.0.0.1:8787/v1',
          apiKey: 'sk-wb',
          model: 'deepseek-v4.1-flash',
          protocol: 'openai',
          modelSettings: { 'deepseek-v4.1-flash': { reasoningEffort: 'off' } },
        },
        [{ role: 'user', content: 'hi' }],
        () => {},
        [],
        { requestId: 'wb-off' },
        { retryBaseMs: 5 }
      );
      assert.deepEqual(sent[1].thinking, { type: 'disabled' });
      assert.equal(sent[1].reasoning_effort, undefined);
    });

    // ── 13. OpenAI & Anthropic 网关协议兼容性边界 ─────────────────────────
    await test('OpenAI SSE 空 choices、续传 tool_calls 空 id、空参数 packing 与 stream_options 降级', async () => {
      let call = 0;
      const bodies = [];
      AI.init({
        fetch: async (_url, opts) => {
          call++;
          bodies.push(JSON.parse(opts.body));
          if (call === 1) {
            return mockErrorResponse(400, { error: { message: 'Unknown field: stream_options is not supported' } });
          }
          return mockStreamResponse([
            openaiFrame({ choices: [] }),
            openaiFrame({
              choices: [{
                delta: {
                  tool_calls: [{ index: 0, id: 'call_empty_args', type: 'function', function: { name: 'ui_state', arguments: '' } }],
                },
                finish_reason: null,
              }],
            }),
            openaiFrame({
              choices: [{
                delta: {
                  tool_calls: [{ index: 0, id: '', type: '', function: { arguments: '{}' } }],
                },
                finish_reason: 'tool_calls',
              }],
            }),
            'data: [DONE]\n\n',
          ]);
        },
      });
      const res = await AI.chatStream(
        { baseUrl: 'https://gateway.example.com/v1', apiKey: 'sk-1', model: 'gpt-4o', protocol: 'openai' },
        [{ role: 'user', content: '查看状态' }],
        () => {},
        [{ type: 'function', function: { name: 'ui_state', parameters: { type: 'object', properties: {} } } }],
        { requestId: 'req-oai-edge' },
        { retryBaseMs: 5 }
      );
      assert.equal(call, 2);
      assert.equal(bodies[1].stream_options, undefined);
      assert.equal(res.ok, true);
      assert.equal(res.toolCalls.length, 1);
      assert.equal(res.toolCalls[0].id, 'call_empty_args');
      assert.equal(res.toolCalls[0].args && typeof res.toolCalls[0].args, 'object');
    });

    await test('Anthropic 过滤无签名 thinking、非推理模型跳过 body.thinking、清理空文本块', async () => {
      let sentBody = null;
      AI.init({
        fetch: async (_url, opts) => {
          sentBody = JSON.parse(opts.body);
          return mockStreamResponse([
            anthropicFrame('message_start', { message: { usage: { input_tokens: 12, output_tokens: 0 } } }),
            anthropicFrame('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
            anthropicFrame('content_block_delta', { index: 0, delta: { type: 'text_delta', text: '完成' } }),
            anthropicFrame('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } }),
            anthropicFrame('message_stop', {}),
          ]);
        },
      });
      const msgs = [
        { role: 'user', content: '' },
        {
          role: 'assistant',
          content: '',
          thinkingBlocks: [{ type: 'thinking', thinking: 'no sig' }],
        },
        { role: 'user', content: '继续' },
      ];
      const res = await AI.chatStream(
        { baseUrl: 'https://anthropic.example.com', apiKey: 'sk-ant', model: 'claude-3-5-sonnet-20241022', protocol: 'anthropic' },
        msgs,
        () => {},
        [],
        { requestId: 'req-ant-edge' },
        { retryBaseMs: 5 }
      );
      assert.equal(res.ok, true);
      assert.equal(sentBody.thinking, undefined);
      for (const m of sentBody.messages) {
        assert.ok(!Array.isArray(m.content) || m.content.every(b => !(b.type === 'text' && b.text === '') && !(b.type === 'thinking' && !b.signature)));
      }
    });

    // ── 14. 7 域策略、56 项契约一致性、MCP toolName 归一化、plan submit_plan、预剪裁与桥接防连续 user ──
    await test('toolkitPolicy 7 域策略过滤、MCP toolName 归一、plan submit_plan、预剪裁与压缩桥接', async () => {
      assert.equal(ToolRouter.TOOLKIT_DOMAINS.length, 7);
      const policy = ToolRouter.normalizeToolkitPolicy({ browser: 'disabled', ssh: 'readonly', editor: 'readonly' });
      assert.equal(policy.browser, 'disabled');
      assert.equal(policy.ssh, 'readonly');
      assert.equal(policy.editor, 'enabled'); // 纯只读域归一化为 enabled

      const summary = ToolRouter.buildToolkitSummaryPrompt([], policy);
      assert.equal(summary.includes('- browser（'), false);
      assert.ok(summary.includes('- ssh（') && summary.includes('（仅只读）'));

      const sshReadOnlyTools = ToolRouter.getToolsForSession({
        mode: 'agent',
        activeToolkits: ['browser', 'ssh'],
        toolkitPolicy: policy,
        mcpTools: [
          { serverId: 'gh', toolName: 'list_prs', description: 'List PRs', inputSchema: { type: 'object', properties: {} } },
          { serverId: 'gh', name: 'mcp__gh__get_pr', description: 'Get PR', inputSchema: { type: 'object', properties: {} } },
        ],
      }).map(t => t.function.name);
      assert.equal(sshReadOnlyTools.includes('browser_open'), false);
      assert.ok(sshReadOnlyTools.includes('ssh_sessions'));
      assert.equal(sshReadOnlyTools.includes('remote_op'), false);
      assert.ok(sshReadOnlyTools.includes('mcp__gh__list_prs'));
      assert.ok(sshReadOnlyTools.includes('mcp__gh__get_pr'));
      assert.equal(sshReadOnlyTools.includes('submit_plan'), false);

      const planTools = ToolRouter.getToolsForSession({ mode: 'plan' }).map(t => t.function.name);
      assert.ok(planTools.includes('submit_plan'));
      assert.equal(ToolRouter.isReadOnlyTool('submit_plan'), true);

      // 56 个工作台工具 Schema 字段与渲染端契约逐一核对
      const fsRead = name => fs.readFileSync(path.join(__dirname, '../renderer', name), 'utf8');
      const rendererCode = [
        'ai-workbench-tools.js',
        'ai-project-tools.js',
        'ai-browser-tools.js',
        'ai-ssh-tools.js',
        'ai-launch-tools.js',
      ].map(fsRead).join('\n');
      let total = 0;
      for (const meta of Object.values(ToolRouter.TOOLKIT_CATALOG)) {
        total += meta.tools.length;
        for (const t of meta.tools) {
          assert.ok(rendererCode.includes(t.function.name), `缺少渲染端定义: ${t.function.name}`);
        }
      }
      assert.equal(total, 56);

      // 预剪裁超长旧工具输出 + 压缩后防连续 user 消息
      const bloated = [
        { role: 'user', content: '问题1' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'old_1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'old_1', name: 'read_file', content: 'A'.repeat(20000) },
        { role: 'assistant', content: '', tool_calls: [{ id: 'new_1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'new_1', name: 'read_file', content: 'B'.repeat(500) },
        { role: 'user', content: '问题2' },
        { role: 'assistant', content: '收尾回复' },
      ];
      const pruned = Compaction.pruneOversizedToolResults(bloated, { maxToolChars: 4000, keepTailTools: 1 });
      assert.ok(Array.isArray(pruned));
      assert.equal(pruned[2]._pruned, true);
      assert.ok(pruned[2].content.length <= 4200);
      assert.equal(pruned[4].content, 'B'.repeat(500));

      const compactRes = await Compaction.compactMessages({
        cfg: { baseUrl: 'https://api.example.com/v1', model: 'gpt-4o' },
        messages: bloated,
        keepRecent: 2,
        aiService: { async chatStream() { return { ok: true, complete: true, content: '## 当前目标\n测试摘要' }; } },
      });
      const nonSys = compactRes.messages.filter(m => m.role !== 'system');
      assert.equal(nonSys[0].role, 'user');
      assert.equal(nonSys[1].role, 'assistant');
      assert.equal(nonSys[2].role, 'user');
    });

    await test('aiService.generateImage 支持 /v1/images/generations 回退、b64_json 与 URL 下载', async () => {
      const pngBuf = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
      const seen = [];
      AI.init({
        async fetch(url, init) {
          seen.push({ url: String(url), method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null });
          if (String(url) === 'http://127.0.0.1:8787/images/generations') {
            return mockErrorResponse(404, { error: { message: 'not found' } });
          }
          if (String(url) === 'http://127.0.0.1:8787/v1/images/generations') {
            return {
              ok: true,
              status: 200,
              headers: new Headers({ 'content-type': 'application/json' }),
              text: async () => JSON.stringify({
                model: 'hunyuan-image-v3.0',
                data: [{ b64_json: pngBuf.toString('base64') }, { url: 'https://cos.example.invalid/pic.png' }],
                usage: { credit: 5.5 },
              }),
            };
          }
          if (String(url) === 'https://cos.example.invalid/pic.png') {
            return {
              ok: true,
              status: 200,
              headers: new Headers({ 'content-type': 'image/png' }),
              arrayBuffer: async () => pngBuf.buffer.slice(pngBuf.byteOffset, pngBuf.byteOffset + pngBuf.byteLength),
            };
          }
          throw Error('unexpected url: ' + url);
        },
      });
      const res = await AI.generateImage({ baseUrl: 'http://127.0.0.1:8787', apiKey: 'agt_key' }, { prompt: '星空猫', n: 2 });
      assert.equal(res.ok, true);
      assert.equal(res.model, 'hunyuan-image-v3.0');
      assert.equal(res.usage.credit, 5.5);
      assert.equal(res.images.length, 2);
      assert.equal(res.images[0].mimeType, 'image/png');
      assert.equal(res.images[0].ext, '.png');
      assert.equal(Buffer.compare(res.images[1].buffer, pngBuf), 0);
      assert.deepEqual(seen.map(x => x.url), [
        'http://127.0.0.1:8787/images/generations',
        'http://127.0.0.1:8787/v1/images/generations',
        'https://cos.example.invalid/pic.png',
      ]);
    });

    console.log(`结果: ${passed} 通过, 0 失败`);
  } finally {
    if (path.dirname(fs.realpathSync(tempRoot)) !== fs.realpathSync(os.tmpdir()) || !path.basename(tempRoot).startsWith('myide-standard-core-')) {
      throw Error('清理目标越界');
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
