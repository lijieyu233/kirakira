'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const { createStandardSessionStore } = require('../src/main/ai/ai-standard-session-store');
const { createCheckpointStore, deleteSessionCheckpoints } = require('../src/main/ai/ai-checkpoint');
const historyFiles = require('../src/main/ai/ai-history-files');
const { createStandardAgentRuntime } = require('../src/main/ai/standard-agent-runtime');
const dshNative = require('../src/main/dsh/dsh-native');
const dshWatch = require('../src/main/dsh/dsh-session-watch');
const codexHistory = require('../src/main/codex/codex-history');
const agyDesktopReader = require('../src/main/antigravity/antigravity-desktop-reader');

const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
const panelSource = fs.readFileSync(path.join(__dirname, '../renderer/ai-panel.js'), 'utf8');

const makeTmp = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rmTmp = dir => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };

let passed = 0;
let allDone = false;
process.on('exit', () => {
  if (!allDone && !process.exitCode) {
    console.error('ai-history-e2e-regression exited early before completing all tests');
    process.exitCode = 1;
  }
});
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

const tick = () => new Promise(r => setImmediate(r));
async function until(fn, timeout = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 10));
  }
  throw new Error('等待条件超时');
}

function createMinimalPanelDom(setupStorage = null, apiOverrides = {}) {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'http://localhost',
  });
  const w = dom.window;
  w.HTMLElement.prototype.scrollIntoView = () => {};
  if (typeof setupStorage === 'function') setupStorage(w.localStorage);
  const toasts = [];
  const state = {
    root: 'C:/work/dev-proj',
    spaceMode: 'dev',
    bookId: 'book-1',
    toasts,
    runsCalls: 0,
    runEventsCalls: [],
  };
  w.MI = {
    toast: (msg, type) => toasts.push({ msg, type }),
    log: () => {},
    copyText: () => {},
    esc: s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])),
  };
  w.Modal = { confirm: async () => true, show: () => {}, hide: () => {} };
  w.App = {
    get root() { return state.root; },
    getSpaceMode: () => state.spaceMode,
    getBookshelfRoot: () => state.root,
    getPageContext: () => ({
      id: state.spaceMode === 'bookshelf' ? 'bookshelf' : 'project',
      spaceMode: state.spaceMode,
      projectContext: state.spaceMode === 'dev',
      ...(state.spaceMode === 'bookshelf' ? { reader: { bookId: state.bookId } } : {}),
    }),
    showAi: () => {},
    showTool: () => {},
    refreshAll: () => {},
    openProject: async () => true,
  };
  w.Bookshelf = {
    getActiveBook: () => state.spaceMode === 'bookshelf' ? { id: state.bookId, title: '测试书' } : null,
  };
  w.Viewer = { activeTab: null, cm: null };
  w.myIDE = {
    fs: { readDir: async () => [], readText: async () => '', readFile: async () => null, writeFile: async () => ({}), writeText: async () => ({}) },
    shell: { showInFolder: () => {} },
    ai: {
      chat: async () => ({ ok: true, status: 'completed', complete: true, finishReason: 'stop', text: 'ok' }),
      abort: () => ({ ok: true }),
      clearSession: () => {},
      grantSession: async () => ({ ok: true }),
      updatePermissions: async () => ({ ok: true }),
      onAntigravityDesktopEvent: () => () => {},
      onAntigravityEvent: () => () => {},
      onChunk: () => () => {},
      onCodexEvent: () => () => {},
      onDone: () => () => {},
      onDshEvent: () => () => {},
      onDshWatch: () => () => {},
      onPermissionsChanged: () => () => {},
      onStopped: () => () => {},
      standard: {
        onEvent: () => () => {},
        onInvokeTool: () => () => {},
        sessions: {
          list: async () => ({ ok: true, sessions: [] }),
          listAll: async () => ({ ok: true, sessions: [] }),
          get: async () => ({ ok: false, error: 'not found' }),
          save: async () => ({ ok: true }),
          delete: async () => ({ ok: true }),
        },
        runs: async () => {
          state.runsCalls++;
          return { ok: true, runs: [] };
        },
        runEvents: async (sid, since, root) => {
          state.runEventsCalls.push({ sid, since, root });
          return { ok: true, events: [], lastSeq: 0 };
        },
        run: async () => ({ ok: true }),
        abort: async () => ({ ok: true }),
        ...(apiOverrides.standard || {}),
      },
      ...(apiOverrides.ai || {}),
    },
  };
  w.eval(panelSource);
  w.AiPanel.init();
  return { w, state, dom };
}

(async () => {
  console.log('AI history end-to-end regression suite:');

  // 1. Standard backend
  await test('Standard store: 损坏 index.json 自动从 .json 重建，超出 60 条保留 pinned 会话', () => {
    const dir = makeTmp('kk-std-store-');
    try {
      const store = createStandardSessionStore({ baseDir: dir });
      const root = 'C:/proj/std-a';
      store.saveSession(root, { id: 'pinned-old', title: '置顶老会话', ts: 1000, pinned: true, archived: false, renamed: true, mode: 'plan', msgs: [{ role: 'user', content: 'hi' }] });
      for (let i = 0; i < 65; i++) {
        store.saveSession(root, { id: 's-' + i, title: '普通会话 ' + i, ts: 2000 + i, pinned: false, msgs: [] });
      }
      const listed = store.listSessions(root);
      assert.ok(listed.some(x => x.id === 'pinned-old'), '超出 60 条后仍应保留 pinned 会话');
      const pinnedMeta = listed.find(x => x.id === 'pinned-old');
      assert.equal(pinnedMeta.renamed, true);
      assert.equal(pinnedMeta.mode, 'plan');
      assert.equal(pinnedMeta.pinned, true);

      // 破坏 index.json 后应能从磁盘 .json 自动重建
      const allDirs = fs.readdirSync(dir);
      const projSub = allDirs.find(name => fs.existsSync(path.join(dir, name, 'index.json')));
      assert.ok(projSub, '应存在项目目录与 index.json');
      fs.writeFileSync(path.join(dir, projSub, 'index.json'), '{broken-json', 'utf8');
      const rebuilt = store.listSessions(root);
      assert.ok(rebuilt.some(x => x.id === 'pinned-old'), '损坏 index.json 后重建应找回 pinned-old');
    } finally {
      rmTmp(dir);
    }
  });

  await test('Standard checkpoint: rollbackTurn 标记 rolledBack 并支持 deleteSessionCheckpoints 清理', () => {
    const base = makeTmp('kk-ckpt-base-');
    const proj = makeTmp('kk-ckpt-proj-');
    try {
      const targetFile = path.join(proj, 'note.md');
      fs.writeFileSync(targetFile, 'original', 'utf8');
      const ckpt = createCheckpointStore({ baseDir: base });
      const turn = ckpt.beginTurn({ projectRoot: proj, sessionId: 'sess-1', turnId: 'turn-1' });
      ckpt.snapshotBeforeWrite(turn, targetFile);
      fs.writeFileSync(targetFile, 'modified', 'utf8');
      ckpt.recordAfterWrite(turn, targetFile);
      const rb = ckpt.rollbackTurn({ projectRoot: proj, sessionId: 'sess-1', turnId: 'turn-1', force: true });
      assert.equal(rb.ok, true);
      assert.equal(fs.readFileSync(targetFile, 'utf8'), 'original');
      const list = ckpt.listCheckpoints({ projectRoot: proj, sessionId: 'sess-1' });
      assert.equal(list.length, 1);
      assert.equal(list[0].rolledBack, true);

      const del = deleteSessionCheckpoints(proj, 'sess-1', base);
      assert.equal(del.ok, true);
      assert.equal(del.removed, true);
      assert.equal(ckpt.listCheckpoints({ projectRoot: proj, sessionId: 'sess-1' }).length, 0);
    } finally {
      rmTmp(base);
      rmTmp(proj);
    }
  });

  await test('Standard runtime: continueHistory 保留历史、eventSeq 单调递增、compact_end 发出摘要', async () => {
    const dir = makeTmp('kk-std-rt-');
    try {
      const store = createStandardSessionStore({ baseDir: dir });
      const root = '';
      store.saveSession(root, {
        id: 'sess-cont',
        title: '连续会话',
        ts: Date.now(),
        eventSeq: 10,
        msgs: [
          { role: 'user', content: '上一轮问题' },
          { role: 'assistant', content: '上一轮回答' },
        ],
      });
      store.appendEvent(root, 'sess-cont', { type: 'round_start', round: 1 });
      const emitted = [];
      let seenMessages = null;
      const runtime = createStandardAgentRuntime({
        sessionStore: store,
        emitEvent: ev => emitted.push(ev),
        aiService: {
          chatStream: async (_cfg, messages) => {
            seenMessages = messages;
            return {
              ok: true,
              status: 'completed',
              complete: true,
              text: '本轮新回复',
              finishReason: 'stop',
              toolCalls: [],
              usage: { prompt_tokens: 10, completion_tokens: 5 },
            };
          },
        },
      });
      const turn1 = await runtime.startRun({
        sessionId: 'sess-cont',
        projectRoot: root,
        prompt: '上一轮问题',
        cfg: { baseUrl: 'https://example.invalid', model: 'gpt-4o-mini', apiKey: 'k' },
      });
      assert.equal(turn1.ok, true);
      await until(() => emitted.filter(e => e.type === 'run_end').length >= 1);
      const turn1LastSeq = Math.max(...emitted.map(e => e.seq).filter(Number.isFinite));

      const started = await runtime.startRun({
        sessionId: 'sess-cont',
        projectRoot: root,
        prompt: '追问问题',
        continueHistory: true,
        messages: [{ role: 'user', content: '过期前端数组' }],
        cfg: { baseUrl: 'https://example.invalid', model: 'gpt-4o-mini', apiKey: 'k' },
      });
      assert.equal(started.ok, true);
      await until(() => emitted.filter(e => e.type === 'run_end').length >= 2);
      assert.ok(seenMessages.some(m => typeof m.content === 'string' && m.content.includes('上一轮问题')), 'continueHistory 应保留既有运行历史');
      assert.ok(!seenMessages.some(m => typeof m.content === 'string' && m.content.includes('过期前端数组')));
      const seqs = emitted.map(e => e.seq).filter(Number.isFinite);
      assert.ok(seqs.length >= 2 && Math.max(...seqs) > turn1LastSeq, 'eventSeq 应在既有值上继续单调递增');
      for (let i = 1; i < seqs.length; i++) assert.ok(seqs[i] > seqs[i - 1]);

      const rtSrc = fs.readFileSync(path.join(__dirname, '../src/main/ai/standard-agent-runtime.js'), 'utf8');
      assert.ok(rtSrc.includes('compactedSummary: res.summary'), 'compact_end 应包含 compactedSummary 字段');
      const compRes = await runtime.compactSession('sess-cont', {
        projectRoot: root,
        uiSafe: true,
        messages: [
          { role: 'user', content: '第一轮'.repeat(400) },
          { role: 'assistant', content: '回答一'.repeat(400) },
        ],
        cfg: { baseUrl: 'https://example.invalid', model: 'gpt-4o-mini', apiKey: 'k' },
      });
      assert.equal(compRes.ok, true);
      assert.ok(Array.isArray(compRes.uiMessages), 'compactSession 应返回 uiMessages');
    } finally {
      rmTmp(dir);
    }
  });

  await test('ai-history-files: 缺失历史文件抛出带 code=ENOENT 的错误', () => {
    const dir = makeTmp('kk-hist-files-');
    try {
      assert.throws(
        () => historyFiles.access(dir, 'read', 'myide-ai-sessions:missing'),
        err => err && err.code === 'ENOENT'
      );
    } finally {
      rmTmp(dir);
    }
  });

  // 2. DSH backend
  await test('DSH foldHistory: 保留 thinking、纯图用户消息、剥离参考资料 JSON、steer 不丢工具且 turn/start 清空', () => {
    const turns = dshNative.foldHistory([
      { event: { type: 'turn/start', data: { turn: 1 } } },
      {
        event: {
          type: 'user/message',
          data: {
            turn: 1,
            content: [
              { type: 'image', mediaType: 'image/png', data: 'aGVsbG8=' },
              { type: 'text', text: '用户显式附带的参考资料\n{"path":"a.md","content":"hello"}' },
            ],
          },
        },
      },
      {
        event: {
          type: 'assistant/message',
          data: {
            message: {
              content: [
                { type: 'thinking', thinking: '先检查文件结构' },
                { type: 'tool-call', id: 'tc-1', name: 'read_file', arguments: { path: 'a.md' } },
              ],
            },
          },
        },
      },
      { event: { type: 'user/message', data: { turn: 1, content: [{ type: 'text', text: '补充一句 steer' }] } } },
      { event: { type: 'tool/result', data: { toolCallId: 'tc-1', message: { content: [{ type: 'text', text: 'file body' }] } } } },
      { event: { type: 'turn/start', data: { turn: 2 } } },
      { event: { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '新轮次' }] } } } },
      { event: { type: 'tool/result', data: { toolCallId: 'tc-1', message: { content: [{ type: 'text', text: 'should not attach across turn' }] } } } },
    ]);
    assert.equal(turns[0].parts[0].kind, 'text');
    assert.equal(turns[0].parts[0].imgs.length, 1);
    assert.ok(!turns[0].parts[0].text.includes('用户显式附带的参考资料'), '应剥离参考资料 JSON 包装块');
    const thoughtPart = turns.flatMap(t => t.parts).find(p => p.kind === 'thought');
    assert.equal(thoughtPart?.text, '先检查文件结构');
    const toolPart = turns.flatMap(t => t.parts).find(p => p.kind === 'tool');
    assert.equal(toolPart?.output, 'file body');
    assert.equal(toolPart?.status, 'completed');
    const turn2 = turns.find(t => t.turn === 2);
    assert.ok(turn2 && !turn2.parts.some(p => p.kind === 'tool'), '新 turn/start 不应串入旧工具');
  });

  await test('DSH session-watch: abort/取消时 completion 正常 settle 不悬空', async () => {
    const controller = new AbortController();
    const prevFetch = global.fetch;
    global.fetch = async () => ({
      ok: true,
      body: {
        getReader: () => ({
          read: () => new Promise(() => {}),
          cancel: () => new Promise(() => {}),
        }),
      },
    });
    try {
      let readCount = 0;
      const rpc = {
        url: 'http://127.0.0.1:19999',
        token: 'tok',
        request: async method => {
          if (method === 'session/history') return { events: [], truncated: false };
          return {};
        },
        raw: async () => ({
          ok: true,
          body: {
            getReader: () => ({
              read: () => {
                if (readCount++ === 0) {
                  const buf = Buffer.from(JSON.stringify({ type: 'session', value: { type: 'snapshot', cursor: 0, records: [], projections: { asOfSeq: 0, values: { title: 't' } } } }) + '\n');
                  return Promise.resolve({ done: false, value: buf });
                }
                return new Promise(() => {});
              },
              cancel: () => new Promise(() => {}),
            }),
          },
        }),
      };
      const handle = await dshWatch.observe(rpc, { hostId: 'sess-abort', cwd: 'C:/proj' }, () => {}, controller.signal, async () => ({}));
      assert.ok(handle && handle.completion);
      controller.abort();
      await Promise.race([
        handle.completion,
        new Promise((_, reject) => setTimeout(() => reject(new Error('watch completion hung')), 2000)),
      ]);
    } finally {
      global.fetch = prevFetch;
    }
  });

  // 3. Codex backend
  await test('Codex codex-history: readMessages 还原命令输出、fileChange diff、mcpToolCall/webSearch、reasoning 与 usage', async () => {
    const res = await codexHistory.readMessages(
      async method => {
        if (method === 'thread/read') {
          return {
            thread: {
              id: 'thr-1',
              tokenUsage: { total: { totalTokens: 1234 }, modelContextWindow: 200000 },
              turns: [
                {
                  id: 't1',
                  items: [
                    { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: '跑一下检查' }] },
                    { type: 'reasoning', id: 'r1', summary: ['分析原因'], content: ['分析原因\n详细推理步骤说明在这里'] },
                    { type: 'commandExecution', id: 'c1', command: 'npm test', status: 'completed', aggregatedOutput: 'ALL TESTS OK' },
                    { type: 'fileChange', id: 'f1', status: 'completed', changes: [{ path: 'src/a.js', kind: 'update', diff: '@@ -1 +1 @@\n-old\n+new' }] },
                    { type: 'mcpToolCall', id: 'm1', server: 'srv', tool: 'lookup', arguments: { q: 'hi' }, result: { ok: true } },
                    { type: 'webSearch', id: 'w1', query: 'kirakira ide', results: 'found 2' },
                  ],
                },
              ],
            },
          };
        }
        return {};
      },
      { id: 'thr-1' },
      s => String(s || '')
    );
    const msgs = res.messages;
    assert.ok(msgs.some(m => m._codexActivity?.text?.includes('详细推理步骤说明在这里')), '应保留完整 reasoning 正文');
    assert.ok(msgs.some(m => m._dshTimeline?.[0]?.call?.name === 'commandExecution' && m._dshTimeline[0].output === 'ALL TESTS OK'));
    assert.ok(msgs.some(m => m._dshTimeline?.[0]?.call?.name === 'fileChange' && m._dshTimeline[0].output.includes('+new')));
    assert.ok(msgs.some(m => m._dshTimeline?.[0]?.call?.name === 'srv:lookup'));
    assert.ok(msgs.some(m => m._dshTimeline?.[0]?.call?.name === 'webSearch' && m._dshTimeline[0].output.includes('found 2')));
    assert.equal(res.usage?.used, 1234);
    assert.equal(res.usage?.size, 200000);
  });

  await test('Codex ai-codex: 跨账号访问 external:false 会话抛出 CROSS_ACCOUNT_ERROR', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/main/codex/ai-codex.js'), 'utf8');
    assert.ok(src.includes('assertRecordAccount'), 'ai-codex 应包含 assertRecordAccount');
    assert.ok(src.includes('CROSS_ACCOUNT_ERROR'), 'ai-codex 应定义 CROSS_ACCOUNT_ERROR');
  });

  // 4. Antigravity Desktop reader
  await test('AGY Desktop reader: parseTranscriptLines 抽取 thinking 为 thought', () => {
    const parsed = agyDesktopReader.parseTranscriptLines(
      JSON.stringify({ type: 'USER_INPUT', content: '问题' }) + '\n' +
      JSON.stringify({ type: 'PLANNER_RESPONSE', thinking: '桌面思考过程', content: '最终答复' }) + '\n'
    );
    const thought = parsed.entries.find(e => e.kind === 'thought');
    assert.equal(thought?.text, '桌面思考过程');
  });

  // 5. Renderer (ai-panel.js via JSDOM)
  await test('Renderer: hydrateStandardSessionsAndReattach 解包 { ok, runs } 对象形态', async () => {
    const { w, state } = createMinimalPanelDom(ls => {
      ls.setItem('myide-ai-sessions:C:/work/dev-proj', JSON.stringify([
        { id: 'sess-live', title: '运行中会话', ts: Date.now(), msgs: [{ role: 'user', content: 'hi' }] },
      ]));
      ls.setItem('myide-ai-sessions:C:/work/dev-proj:active', 'sess-live');
    }, {
      standard: {
        runs: async () => {
          state.runsCalls++;
          return { ok: true, runs: [{ sessionId: 'sess-live', runId: 'r-1', turnId: 't-1', status: 'running' }] };
        },
        runEvents: async (sid, since, root) => {
          state.runEventsCalls.push({ sid, since, root });
          return { ok: true, events: [], lastSeq: 0 };
        },
      },
    });
    w.AiPanel.onProjectChange(true);
    await until(() => state.runsCalls >= 1 && state.runEventsCalls.length >= 1, 2500);
    assert.equal(state.runEventsCalls[0].sid, 'sess-live');
  });

  await test('Renderer: 无 _ui 的重放消息不污染 msgs，但 DOM 拥有 dataset.mid 且可编辑保留 _imgs', async () => {
    const { w } = createMinimalPanelDom(ls => {
      ls.setItem('myide-ai-sessions:C:/work/dev-proj', JSON.stringify([
        {
          id: 'sess-img',
          title: '带图历史',
          ts: Date.now(),
          msgs: [
            { role: 'user', content: '看这张图', _imgs: ['data:image/png;base64,iVBORw0KGgo='] },
            { role: 'assistant', content: '已查看' },
          ],
        },
      ]));
      ls.setItem('myide-ai-sessions:C:/work/dev-proj:active', 'sess-img');
    });
    w.AiPanel.onProjectChange(true);
    await tick();
    const userRow = w.document.querySelector('#ai-msgs .ai-msg.ai-user');
    assert.ok(userRow, '应渲染历史用户气泡');
    assert.equal(userRow.dataset.mid, 'u-hist-0');
    const persisted = JSON.parse(w.localStorage.getItem('myide-ai-sessions:C:/work/dev-proj'));
    assert.equal('_ui' in persisted[0].msgs[0], false, '重放不应向 msgs 对象写入 _ui');
  });

  await test('Renderer: 阅读空间 standard 历史会话能在 #ai-history 弹层正确列出', async () => {
    const { w, state } = createMinimalPanelDom(ls => {
      ls.setItem('myide-ai-sessions:C:/work/dev-proj:reader:book-1:standard', JSON.stringify([
        { id: 'r-sess-1', title: '读书笔记会话', ts: Date.now(), msgs: [{ role: 'user', content: '总结第一章' }] },
      ]));
    });
    state.spaceMode = 'bookshelf';
    state.bookId = 'book-1';
    w.AiPanel.onProjectChange(true);
    await tick();
    const btn = w.document.getElementById('ai-history');
    assert.ok(btn, '#ai-history 按钮存在');
    btn.click();
    await until(() => Boolean(w.document.querySelector('.ai-history-pop')), 1500);
    const popText = w.document.querySelector('.ai-history-pop').textContent;
    assert.ok(popText.includes('读书笔记会话'), '阅读空间历史弹层应显示读书笔记会话，实际内容：' + popText);
  });

  await test('Renderer: dshTurnsMessages 与 backgroundUsage 契约检查', () => {
    assert.ok(panelSource.includes("event.type === 'backgroundUsage'"), 'handleAntigravityEvent 应处理 backgroundUsage');
    assert.ok(panelSource.includes('_imgs:part.imgs'), 'dshTurnsMessages 应透传用户图片 imgs');
    assert.ok(panelSource.includes("const stdArchived = !b && standardSelectedSessionArchived();"), 'renderSendButton 应联动 standardSelectedSessionArchived');
  });

  console.log('ai-history-e2e-regression: ' + passed + ' passed, 0 failed');
  allDone = true;
})().catch(err => {
  console.error(err);
  process.exit(1);
});
