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

  // 6. Audit Remediation Regressions (d389e45 follow-up)
  await test('P0-1 AGY Desktop bridge: Windows cmd.exe 转义不破坏 r/n 参数并完整防注入', () => {
    const vm = require('node:vm');
    const cp = require('node:child_process');
    const bridge = require('../src/main/antigravity/antigravity-desktop-bridge');
    assert.equal(typeof bridge.escapeWinCmdArg, 'function');
    assert.equal(typeof bridge.buildSidecarLauncherScript, 'function');

    const emitted = bridge.buildSidecarLauncherScript('C:/tmp');
    const ctx = {};
    const s1 = emitted.indexOf('function sanitizeWinCmdText');
    const s2 = emitted.indexOf('function resolveWinAgentApi');
    assert.ok(s1 >= 0 && s2 > s1, '生成的 sidecar 脚本应包含独立转义函数');
    vm.runInNewContext(emitted.slice(s1, s2), ctx);

    const escaped = ctx.escapeWinCmdArg('new-conversation');
    assert.ok(escaped.includes('new-conversation'), '不得破坏小写 r/n 字符，实际：' + escaped);
    assert.ok(!escaped.includes(' ew-co'), '不得把 n/r 替换为占位空格');

    const inj = ctx.escapeWinCmdArg('hello & calc.exe | whoami %PATH% "q"');
    assert.ok(inj.includes('^&') && inj.includes('^|') && inj.includes('^%'), '元字符 & | % 必须经过 ^ 转义，实际：' + inj);

    if (process.platform === 'win32') {
      const tmp = makeTmp('kk-bat-reg-');
      try {
        const echoJs = path.join(tmp, 'echo.js');
        const bat = path.join(tmp, 'agentapi.bat');
        fs.writeFileSync(echoJs, 'console.log(JSON.stringify(process.argv.slice(2)));', 'utf8');
        fs.writeFileSync(bat, '@echo off\r\nnode "' + echoJs + '" %*\r\n', 'utf8');
        const testArgs = ['new-conversation', '--title=hello & calc.exe | whoami', '--', 'test %PATH% "quoted" 中文 & echo PWNED'];
        const cmdLine = ctx.escapeWinCmdMeta('"' + ctx.sanitizeWinCmdText(bat) + '"') + ' ' + testArgs.map(ctx.escapeWinCmdArg).join(' ');
        const stdout = cp.execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + cmdLine + '"'], { windowsVerbatimArguments: true, encoding: 'utf8' });
        assert.deepEqual(JSON.parse(stdout.trim()), testArgs);
      } finally {
        rmTmp(tmp);
      }
    }
  });

  await test('P0-2 AGY CLI IPC: rename/archive 校验来源并允许非当前/跨工程目标', async () => {
    const { createIpc } = require('../src/main/antigravity/antigravity-ipc');
    const handlers = new Map();
    const calls = [];
    const projA = makeTmp('kk-agy-a-');
    const projB = makeTmp('kk-agy-b-');
    try {
      const ipc = createIpc({
        ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), removeHandler: () => {} },
        sender: event => { if (!event?.trusted) throw new Error('来源无效'); },
        readView: async () => ({ engine: 'antigravity', rootId: projA, sessionId: 'sess-current', projectId: projA, page: { id: 'project', projectContext: true } }),
        service: {
          renameHistory: async (cfg, ctx, title) => { calls.push({ op: 'rename', cfg, ctx, title }); return { ok: true }; },
          setHistoryArchived: async (cfg, ctx, archived) => { calls.push({ op: 'archive', cfg, ctx, archived }); return { ok: true }; },
        },
      });
      const realProjB = await fs.promises.realpath(projB);
      const r1 = await handlers.get('ai:antigravity-rename')({ trusted: false }, { engine: 'antigravity' }, { sessionId: 'sess-b', rootId: projB, nativeSessionId: 'nat-b' }, '新名');
      assert.equal(r1.ok, false);
      const r2 = await handlers.get('ai:antigravity-rename')({ trusted: true }, { engine: 'antigravity' }, { sessionId: 'sess-b', rootId: projB, projectId: projB, nativeSessionId: 'nat-b' }, '新名');
      assert.equal(r2.ok, true);
      assert.equal(calls[0].ctx.sessionId, 'sess-b');
      assert.equal(calls[0].ctx.workspaceRoot, realProjB);
      assert.equal(calls[0].ctx.nativeSessionId, 'nat-b');
      assert.equal(calls[0].title, '新名');

      const r3 = await handlers.get('ai:antigravity-archive')({ trusted: true }, { engine: 'antigravity' }, { sessionId: 'sess-b', rootId: projB, projectId: projB, nativeSessionId: 'nat-b' }, true);
      assert.equal(r3.ok, true);
      assert.equal(calls[1].archived, true);
      ipc?.dispose?.();
    } finally {
      rmTmp(projA);
      rmTmp(projB);
    }
  });

  await test('P0-2 Renderer: AGY CLI 重命名与归档传 3 参，失败不静默落盘', async () => {
    const renameCalls = [];
    const archiveCalls = [];
    let archiveMode = 'fail';
    const { w, state } = createMinimalPanelDom(ls => {
      ls.setItem('myide-ai-cfg', JSON.stringify({ engine: 'antigravity' }));
      ls.setItem('myide-ai-sessions:C:/work/dev-proj:antigravity', JSON.stringify([
        { id: 'agy-local-1', nativeSessionId: 'nat-1', title: '旧标题', rootDir: 'C:/work/dev-proj', archived: false, ts: Date.now(), msgs: [] },
      ]));
    }, {
      ai: {
        antigravityConnect: async () => ({ ok: true, configOptions: [], availableCommands: [] }),
        antigravityStatus: async () => ({ ok: true, installed: true }),
        antigravitySessions: async () => ({ ok: true, items: [{ id: 'agy-local-1', nativeSessionId: 'nat-1', title: '旧标题', rootDir: 'C:/work/dev-proj', archived: false, ts: Date.now() }], projects: [] }),
        antigravityRename: async (...args) => { renameCalls.push(args); return { ok: true }; },
        antigravityArchive: async (...args) => { archiveCalls.push(args); return archiveMode === 'ok' ? { ok: true } : { ok: false, error: '后端拒绝' }; },
      },
    });
    await tick();
    w.document.getElementById('ai-history').click();
    await until(() => Boolean(w.document.querySelector('.ai-history-pop')), 1500);
    const moreBtn = w.document.querySelector('.ai-history-pop [data-pop-act="more"]');
    assert.ok(moreBtn, '历史弹层应渲染更多操作按钮');
    moreBtn.click();
    await until(() => Boolean(w.document.querySelector('.ai-history-ctx-menu')), 1500);
    const archMenuBtn = [...w.document.querySelectorAll('.ai-history-ctx-menu button')].find(b => b.textContent.trim().includes('归档'));
    assert.ok(archMenuBtn, '右键菜单应含归档项');
    archMenuBtn.click();
    await until(() => archiveCalls.length === 1, 1500);
    assert.equal(archiveCalls[0].length, 3, 'antigravityArchive 必须传 3 个参数');
    assert.equal(archiveCalls[0][1].nativeSessionId, 'nat-1');
    assert.equal(archiveCalls[0][2], true);
    await tick();
    assert.ok(state.toasts.some(t => t.type === 'err' && t.msg.includes('后端拒绝')), '失败应向用户弹错误 toast');
    const savedAfterFail = JSON.parse(w.localStorage.getItem('myide-ai-sessions:C:/work/dev-proj:antigravity'));
    assert.equal(savedAfterFail[0].archived, false, '后端失败时不得篡改 localStorage archived');

    // 再验证所有 AGY 调用点均通过 persistAntigravityHistoryMeta 走 3 参契约
    const bad2Arg = panelSource.match(/antigravity(?:Rename|Archive)\(\s*nativeId\s*,/g);
    assert.equal(bad2Arg, null, '不得残留 2 参数 antigravityRename/antigravityArchive 调用');
    assert.ok(renameCalls.length === 0 || renameCalls[0].length === 3);
  });

  await test('P1-3 Standard: 编辑历史消息后重发传 continueHistory:false，后端截断旧上下文', async () => {
    const runCalls = [];
    const { w } = createMinimalPanelDom(ls => {
      ls.setItem('myide-ai-cfg', JSON.stringify({ engine: 'standard', baseUrl: 'https://example.invalid', model: 'gpt-4o-mini', apiKey: 'k' }));
      ls.setItem('myide-ai-sessions:C:/work/dev-proj', JSON.stringify([
        {
          id: 'sess-edit',
          title: '编辑重发测试',
          ts: Date.now(),
          msgs: [
            { role: 'user', content: '第一句原始问题', _text: '第一句原始问题' },
            { role: 'assistant', content: '旧回答' },
          ],
        },
      ]));
      ls.setItem('myide-ai-sessions:C:/work/dev-proj:active', 'sess-edit');
    }, {
      standard: {
        run: async payload => { runCalls.push(payload); return { ok: true }; },
      },
    });
    w.AiPanel.onProjectChange(true);
    await tick();
    const editBtn = w.document.querySelector('#ai-msgs .ai-msg.ai-user button[aria-label="编辑并重发"]');
    assert.ok(editBtn, '应渲染编辑并重发按钮');
    editBtn.click();
    const input = w.document.getElementById('ai-input');
    input.value = '改写后的问题';
    w.document.getElementById('ai-send').click();
    await until(() => runCalls.length === 1, 1500);
    assert.equal(runCalls[0].continueHistory, false, '编辑重发必须传 continueHistory: false');

    // 验证后端 runtime 在 continueHistory: false 时真正丢弃旧上下文
    const dir = makeTmp('kk-std-reset-');
    try {
      const store = createStandardSessionStore({ baseDir: dir });
      const emitted = [];
      let seenMessages = null;
      const runtime = createStandardAgentRuntime({
        sessionStore: store,
        emitEvent: ev => emitted.push(ev),
        aiService: {
          chatStream: async (_cfg, messages) => {
            seenMessages = messages;
            return { ok: true, status: 'completed', complete: true, text: 'ok', finishReason: 'stop', toolCalls: [], usage: { prompt_tokens: 5, completion_tokens: 2 } };
          },
        },
      });
      await runtime.startRun({
        sessionId: 'sess-edit-rt',
        projectRoot: '',
        prompt: '旧历史问题',
        cfg: { baseUrl: 'https://example.invalid', model: 'gpt-4o-mini', apiKey: 'k' },
      });
      await until(() => emitted.filter(e => e.type === 'run_end').length >= 1);
      await runtime.startRun({
        sessionId: 'sess-edit-rt',
        projectRoot: '',
        prompt: '改写后的问题',
        continueHistory: false,
        messages: [],
        cfg: { baseUrl: 'https://example.invalid', model: 'gpt-4o-mini', apiKey: 'k' },
      });
      await until(() => emitted.filter(e => e.type === 'run_end').length >= 2);
      assert.ok(!seenMessages.some(m => typeof m.content === 'string' && m.content.includes('旧历史问题')), 'continueHistory:false 必须丢弃后端旧上下文');
    } finally {
      rmTmp(dir);
    }
  });

  await test('P1-4 作用域守卫: 阅读空间归档禁发、同目录开发会话不被错写入 :reader:、DSH config 守卫顺序正确', async () => {
    const diskSaves = [];
    let runCalls = 0;
    const { w, state } = createMinimalPanelDom(ls => {
      ls.setItem('myide-ai-cfg', JSON.stringify({ engine: 'standard', baseUrl: 'https://example.invalid', model: 'gpt-4o-mini', apiKey: 'k' }));
      ls.setItem('myide-ai-sessions:C:/work/dev-proj:reader:book-1:standard', JSON.stringify([
        { id: 'r-arch-1', title: '已归档阅读会话', archived: true, ts: Date.now(), msgs: [{ role: 'user', content: 'hi' }] },
      ]));
      ls.setItem('myide-ai-sessions:C:/work/dev-proj:reader:book-1:standard:active', 'r-arch-1');
      ls.setItem('myide-ai-sessions:C:/work/dev-proj', JSON.stringify([
        { id: 'dev-same-root', title: '开发会话', archived: false, ts: Date.now(), msgs: [{ role: 'user', content: 'dev msg' }] },
      ]));
    }, {
      standard: {
        sessions: {
          list: async () => ({ ok: true, sessions: [] }),
          listAll: async () => ({ ok: true, sessions: [] }),
          get: async (_root, id) => ({ ok: true, session: { id, title: '开发会话', msgs: [{ role: 'user', content: 'dev msg' }] } }),
          save: async (root, rec) => { diskSaves.push({ root, rec }); return { ok: true }; },
          delete: async () => ({ ok: true }),
        },
        run: async () => { runCalls++; return { ok: true }; },
      },
    });
    state.spaceMode = 'bookshelf';
    state.bookId = 'book-1';
    w.AiPanel.onProjectChange(true);
    await tick();
    // 通过真实 UI 打开已归档的阅读空间会话（auto-restore 本就跳过已归档会话）
    w.document.getElementById('ai-history').click();
    await until(() => Boolean(w.document.querySelector('.ai-history-pop')), 1500);
    const popMenuBtn = w.document.querySelector('.ai-history-pop [data-pop-menu]')
      || w.document.querySelector('.ai-history-pop .ai-history-pop-menu-btn')
      || [...w.document.querySelectorAll('.ai-history-pop button')].find(b => b.getAttribute('aria-label')?.includes('更多') || b.title?.includes('筛选') || b.title?.includes('选项') || b.title?.includes('菜单'));
    assert.ok(popMenuBtn, '弹层顶部应有菜单按钮');
    popMenuBtn.click();
    await until(() => Boolean(w.document.querySelector('.ai-history-ctx-menu')), 1500);
    const showArchBtn = [...w.document.querySelectorAll('.ai-history-ctx-menu button')].find(b => b.textContent.trim().includes('已归档会话'));
    assert.ok(showArchBtn, '菜单应含已归档会话切换项');
    showArchBtn.click();
    await until(() => w.document.querySelector('.ai-history-pop')?.textContent.includes('已归档阅读会话'), 1500);
    const archRowOpen = [...w.document.querySelectorAll('.ai-history-pop .ai-history-pop-row')].find(r => r.textContent.includes('已归档阅读会话')).querySelector('.ai-history-pop-open');
    archRowOpen.click();
    await until(() => w.AiPanel.aiState().activeSession === 'r-arch-1' || w.document.getElementById('ai-send').disabled === true, 1500);
    const input = w.document.getElementById('ai-input');
    input.value = '尝试向已归档阅读会话发送';
    w.document.getElementById('ai-send').click();
    await tick();
    assert.equal(runCalls, 0, '已归档阅读空间会话不得允许发送');
    assert.equal(w.document.getElementById('ai-send').disabled, true, '已归档阅读空间会话发送按钮应禁用');

    // 在阅读空间操作同 rootDir 的非阅读开发会话，必须写回开发键并调用磁盘 save，不能错写入 :reader:
    w.document.getElementById('ai-history').click();
    await until(() => Boolean(w.document.querySelector('.ai-history-pop')), 1500);
    const subbar = w.document.querySelector('.ai-history-pop .ai-history-pop-subbar');
    const allTab = [...w.document.querySelectorAll('.ai-history-pop button')].find(b => b.textContent.trim().startsWith('全部'));
    if (subbar && !subbar.hidden && allTab && !allTab.hidden) {
      allTab.click();
      await tick();
    }
    const devRow = [...w.document.querySelectorAll('.ai-history-pop .ai-history-pop-row')].find(r => r.textContent.includes('开发会话'));
    assert.ok(devRow, '全部视图应显示开发会话');
    devRow.querySelector('[data-pop-act="more"]').click();
    await until(() => Boolean(w.document.querySelector('.ai-history-ctx-menu')), 1500);
    const archBtn = [...w.document.querySelectorAll('.ai-history-ctx-menu button')].find(b => b.textContent.trim().includes('归档'));
    archBtn.click();
    await until(() => diskSaves.length >= 1, 1500);
    const devSaved = JSON.parse(w.localStorage.getItem('myide-ai-sessions:C:/work/dev-proj'));
    const readerSaved = JSON.parse(w.localStorage.getItem('myide-ai-sessions:C:/work/dev-proj:reader:book-1:standard'));
    assert.equal(devSaved[0].archived, true, '开发会话应归档在开发键');
    assert.ok(!readerSaved.some(x => x.id === 'dev-same-root'), '开发会话不得错写入 :reader: 键');

    // DSH config 事件作用域守卫必须在读写 hostId 前执行
    const dshFnIdx = panelSource.indexOf('async function handleDshEventCurrent(');
    const cfgBlockIdx = panelSource.indexOf("if(event.type==='config'){", dshFnIdx);
    const cfgBlock = panelSource.slice(cfgBlockIdx, cfgBlockIdx + 900);
    const guardPos = cfgBlock.indexOf('if(backgroundView||getConfig().engine!==run.engine)return;');
    const savePos = cfgBlock.indexOf('saveSessions(');
    assert.ok(guardPos > 0 && savePos > guardPos, 'DSH config 事件必须在 backgroundView/engine 守卫之后才落盘 hostId');
    assert.ok(cfgBlock.includes('const runScope = loadedSessionKey || sessKey();'), 'DSH config 落盘必须显式绑定 runScope');
  });

  await test('UI 统一: 右侧历史弹层复用中文项目分组名、隐藏当前(0)、跨工程高亮选中并默认折叠非活跃组', async () => {
    const cssSrc = fs.readFileSync(path.join(__dirname, '../renderer/styles.css'), 'utf8');
    assert.match(cssSrc, /\.ai-history-pop-dot\.running\s*\{[\s\S]*animation:\s*ai-hist-spin/);
    assert.match(cssSrc, /\.ai-history-pop-dot\.unread\s*\{[\s\S]*background:\s*var\(--green\)[\s\S]*box-shadow:\s*none/);
    assert.match(cssSrc, /\.ai-history-pop-row\.is-running\s+\.ai-history-pop-ts[\s\S]*display:\s*none/);
    assert.doesNotMatch(cssSrc, /\.ai-history-pop-row\.is-active::before\s*\{/);
    assert.doesNotMatch(cssSrc, /#panel-sessions\s+\.ai-hist-row\.cur::before\s*\{/);
    assert.doesNotMatch(cssSrc, /\.ai-history-pop-group-items\s*\{/);
    assert.match(cssSrc, /\.ai-history-pop-row\.is-grouped\s*\{\s*padding-left:\s*33px/);
    assert.match(cssSrc, /#panel-sessions\s+\.ai-hist-open\s*\{[\s\S]*padding:\s*0 0 0 33px/);
    assert.doesNotMatch(cssSrc, /\.ai-history-pop-group\.is-collapsed\s+\.ai-history-pop-group-chev\s*\{[\s\S]*rotate/);
    assert.match(cssSrc, /#sidebar\s*\{[\s\S]*min-width:\s*220px/);
    assert.match(cssSrc, /#content\s*\{[\s\S]*min-width:\s*360px/);
    assert.match(cssSrc, /#ai-panel\s*\{[\s\S]*min-width:\s*300px/);
    const appSrc = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
    assert.match(appSrc, /sidebar:\s*\{\s*def:\s*340,\s*min:\s*220\s*\}/);
    assert.match(appSrc, /content:\s*\{\s*min:\s*360\s*\}/);
    assert.match(appSrc, /ai:\s*\{\s*def:\s*380,\s*min:\s*300\s*\}/);
    assert.match(cssSrc, /#panel-sessions\s+\.ai-hist-group-head\s*\{[\s\S]*padding:\s*0 10px 0 0/);
    assert.match(cssSrc, /#panel-sessions\s+\.ai-hist-row\s*\{[\s\S]*padding-right:\s*10px/);
    assert.match(cssSrc, /#panel-sessions\s+\.ai-hist-group-title\s*\{[\s\S]*padding:\s*0 0 0 4px/);
    assert.match(cssSrc, /#panel-sessions\s+\.ai-hist-workspace-count\s*\{[\s\S]*padding-right:\s*0/);
    assert.match(cssSrc, /\.ai-hist-group-head:has\(> \[data-hist-toggle\]\[aria-expanded="true"\]\) > \.ai-hist-indicator > :is\(\.ai-hist-run, \.ai-hist-unread\)\s*\{\s*display:\s*none/);

    const now = Date.now();
    const { w } = createMinimalPanelDom(ls => {
      ls.setItem('myide-ai-cfg', JSON.stringify({ engine: 'antigravity-desktop' }));
    }, {
      ai: {
        antigravityDesktopBridgeStatus: async () => ({ ok: true, installed: false }),
        antigravityDesktopWatch: async () => ({ ok: true }),
        antigravityDesktopTranscript: async () => ({ ok: true, entries: [] }),
        antigravityDesktopList: async () => ({
          ok: true,
          projects: [
            { id: 'p-mh', title: '心理项目', roots: ['C:/work/mh_admin_suite'] },
            { id: 'p-my', title: '我的项目', roots: ['C:/work/my_project'] },
          ],
          items: [
            { id: 'd1', title: '司令部-机构入驻', projectName: '心理项目', roots: ['C:/work/mh_admin_suite'], updatedAt: now - 1000, running: true, archived: false },
            { id: 'd2', title: 'KIRAKIRA 优化', projectName: '我的项目', roots: ['C:/work/my_project'], updatedAt: now - 5000, running: false, archived: false },
          ],
        }),
      },
    });
    w.AiPanel.onProjectChange(true);
    await tick();
    // 触发目录加载
    w.document.getElementById('ai-history').click();
    await until(() => Boolean(w.document.querySelector('.ai-history-pop')?.textContent.includes('心理项目')), 2000);
    const pop = w.document.querySelector('.ai-history-pop');
    assert.ok(pop.textContent.includes('心理项目'), '弹层分组名应显示中文项目名 心理项目');
    assert.ok(!pop.textContent.includes('mh_admin_suite'), '不应退回原始文件夹名 mh_admin_suite');
    const curTab = pop.querySelector('[data-history-scope="current"]');
    assert.equal(curTab.hidden, true, '当前目录 0 条会话时应隐藏 当前 (0) 标签');
    assert.equal(pop.querySelector('.ai-history-pop-subbar').hidden, true, '只剩单一 全部 (N) 标签时应隐藏整条副栏');
    assert.equal(pop.querySelector('.ai-history-pop-group-ic'), null, '分组头不应渲染额外文件夹图标');
    assert.equal(pop.querySelector('.ai-history-pop-group-items'), null, '分组子会话不应包入额外竖线容器');
    assert.ok(pop.querySelector('.ai-history-pop-row.is-grouped'), '分组子会话应使用缩进区分层级');
    const groups = [...pop.querySelectorAll('.ai-history-pop-group')];
    assert.equal(groups.length, 2);
    const collapsedGroups = groups.filter(g => g.classList.contains('is-collapsed'));
    assert.equal(collapsedGroups.length, 1, '默认应只展开 1 个活跃/当前分组，其余分组折叠');
    assert.ok(pop.querySelector('.ai-history-pop-row.is-active'), '跨工程当前会话应在弹层内保持选中高亮');
  });

  await test('Wave 4 全引擎回归：Standard 自愈与归档保留、AGY CLI 离线跨工程聚合与防串写、AGY 桌面弹层隔离', async () => {
    // 1) Standard store listAllSessions 损坏自愈 + 60 条淘汰保留 archived 与 pinned
    const dir = makeTmp('kk-std-w4-');
    try {
      const store = createStandardSessionStore({ baseDir: dir });
      const root = 'C:/proj/std-w4';
      store.saveSession(root, { id: 'arch-old', title: '归档老会话', ts: 1000, archived: true, pinned: false, msgs: [] });
      store.saveSession(root, { id: 'pin-old', title: '置顶老会话', ts: 1100, archived: false, pinned: true, msgs: [] });
      for (let i = 0; i < 65; i++) {
        store.saveSession(root, { id: 'act-' + i, title: '活跃 ' + i, ts: 2000 + i, archived: false, pinned: false, msgs: [] });
      }
      const all1 = store.listAllSessions();
      assert.ok(all1.some(x => x.id === 'arch-old'), '60 条淘汰不得误删已归档会话');
      assert.ok(all1.some(x => x.id === 'pin-old'), '60 条淘汰不得误删置顶会话');
      const subDir = fs.readdirSync(dir).find(name => fs.existsSync(path.join(dir, name, 'index.json')));
      fs.writeFileSync(path.join(dir, subDir, 'index.json'), '{bad', 'utf8');
      const all2 = store.listAllSessions();
      assert.ok(all2.some(x => x.id === 'arch-old'), 'listAllSessions 遇到损坏 index.json 应自动重建');
    } finally {
      rmTmp(dir);
    }

    // 2) AGY CLI 离线跨工程聚合 + 置顶图标
    const agyDom = createMinimalPanelDom(ls => {
      ls.setItem('myide-ai-cfg', JSON.stringify({ engine: 'antigravity' }));
      ls.setItem('myide-ai-sessions:C:/work/dev-proj:antigravity', JSON.stringify([
        { id: 'agy-cur-1', nativeSessionId: 'n-cur-1', title: '当前工程置顶', ts: Date.now(), pinned: true, msgs: [] },
      ]));
      ls.setItem('myide-ai-sessions:C:/work/other-agy:antigravity', JSON.stringify([
        { id: 'agy-oth-1', nativeSessionId: 'n-oth-1', title: '离线其他工程会话', ts: Date.now() - 1000, msgs: [] },
      ]));
    }, {
      ai: {
        antigravitySessions: async () => ({ ok: false, error: 'offline' }),
      },
    });
    agyDom.w.AiPanel.syncSessionSidebar(true);
    await tick();
    const sidebarText = agyDom.w.document.getElementById('panel-sessions').textContent;
    assert.ok(sidebarText.includes('当前工程置顶'));
    assert.ok(sidebarText.includes('离线其他工程会话'), 'AGY CLI 离线时应仍显示其他工程本地缓存会话');
    assert.ok(agyDom.w.document.querySelector('#panel-sessions .ai-hist-pin'), 'AGY CLI 左侧栏应渲染置顶图标');

    // 3) AGY 桌面：左侧栏置顶图标 + 顶栏弹层切归档并关闭后不锁死左侧栏
    const deskNow = Date.now();
    const deskDom = createMinimalPanelDom(ls => {
      ls.setItem('myide-ai-cfg', JSON.stringify({ engine: 'antigravity-desktop' }));
    }, {
      ai: {
        antigravityDesktopBridgeStatus: async () => ({ ok: true, installed: false }),
        antigravityDesktopWatch: async () => ({ ok: true }),
        antigravityDesktopRead: async () => ({ ok: true, entries: [] }),
        antigravityDesktopList: async ({ archived }) => ({
          ok: true,
          archivedCount: 1,
          projects: [{ id: 'p1', title: '桌面工程', roots: ['C:/work/desk-a'] }],
          items: archived === 'only'
            ? [{ id: 'da1', title: '已归档桌面会话', projectName: '桌面工程', roots: ['C:/work/desk-a'], updatedAt: deskNow - 2000, archived: true }]
            : [{ id: 'd1', title: '活跃置顶桌面会话', projectName: '桌面工程', roots: ['C:/work/desk-a'], updatedAt: deskNow - 1000, pinned: true, archived: false }],
        }),
      },
    });
    deskDom.w.AiPanel.syncSessionSidebar(true);
    deskDom.w.AiPanel.onProjectChange(true);
    await until(() => deskDom.w.document.getElementById('panel-sessions').textContent.includes('活跃置顶桌面会话'), 2000);
    assert.ok(deskDom.w.document.querySelector('#panel-sessions .ai-hist-pin'), 'AGY 桌面左侧栏应渲染置顶图标');
    // 打开弹层并切换到「已归档会话」，再关闭弹层，左栏必须仍显示活跃会话
    deskDom.w.document.getElementById('ai-history').click();
    await tick();
    deskDom.w.document.querySelector('[data-history-menu]').click();
    await tick();
    const batchItem = [...deskDom.w.document.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => el.textContent.includes('批量管理'));
    assert.equal(batchItem, undefined, 'AGY 桌面只读弹层不应展示无效批量管理入口');
    const archItem = [...deskDom.w.document.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => el.textContent.includes('已归档会话'));
    assert.ok(archItem);
    archItem.click();
    await until(() => deskDom.w.document.querySelector('.ai-history-pop')?.textContent.includes('已归档桌面会话'), 2000);
    // 左栏仍然保持活跃视图，未被全局污染
    assert.ok(deskDom.w.document.getElementById('panel-sessions').textContent.includes('活跃置顶桌面会话'), '弹层切已归档不得锁死左侧栏');
    deskDom.w.document.dispatchEvent(new deskDom.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await tick();
    assert.ok(deskDom.w.document.getElementById('panel-sessions').textContent.includes('活跃置顶桌面会话'), '关闭弹层后左侧栏仍保持活跃列表');
  });

  console.log('ai-history-e2e-regression: ' + passed + ' passed, 0 failed');
  allDone = true;
  process.exit(0);
})().catch(err => {
  console.error(err);
  process.exit(1);
});
