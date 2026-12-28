'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
const panelSource = fs.readFileSync(path.join(__dirname, '../renderer/ai-panel.js'), 'utf8');
const settingsSource = fs.readFileSync(path.join(__dirname, '../renderer/settings.js'), 'utf8');

const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(fn, timeout = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 5));
  }
  throw new Error('等待条件超时');
}

function createPanelFixture(extraFiles = {}, beforeEval = null) {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'http://localhost',
  });
  const w = dom.window;
  const projectRoot = 'C:/work/kirakira-project';
  const files = {
    [projectRoot + '/src/demo.js']: Array.from({ length: 60 }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n'),
    ...extraFiles,
  };
  const state = {
    toasts: [],
    runs: [],
    aborts: [],
    continues: [],
    steers: [],
    queues: [],
    dequeues: [],
    answers: [],
    approves: [],
    compacts: [],
    rollbacks: [],
    turnRollbacks: [],
    confirmResult: true,
    rollbackConflictOnce: false,
    onEvent: null,
    onInvokeTool: null,
    toolResults: [],
  };

  w.App = {
    root: projectRoot,
    showAi() { w.document.getElementById('ai-panel').classList.remove('hidden'); },
    refreshAll() {},
    getPageContext() { return { id: 'project', name: '项目', projectContext: true }; },
    getTool() { return 'project'; },
    showTool() {},
    hideSideTool() {},
  };
  w.Viewer = { activeTab: null };
  w.MI = {
    toast(message, type) { state.toasts.push({ message, type }); },
    log() {},
    copyText: async () => true,
  };
  w.Settings = { open() {} };
  w.Modal = {
    stack: [],
    show(box) {
      this.stack.push(box);
      const mask = w.document.getElementById('modal-mask');
      mask.replaceChildren(box);
      mask.classList.remove('hidden');
    },
    hide() {
      const box = this.stack.pop();
      box?.onModalHide?.();
      const mask = w.document.getElementById('modal-mask');
      mask.replaceChildren();
      mask.classList.add('hidden');
    },
    async confirm() { return state.confirmResult; },
  };
  w.Shortcuts = { cancelCapture() {}, onChanged: () => () => {} };

  const policy = { permWrite: 'confirm', permRun: 'confirm', codexPermission: 'read-only', antigravityPermission: 'ask', allowPaths: [], denyCmds: [] };
  state.permissionUpdates = [];
  w.myIDE = {
    fs: {
      readFile: async p => {
        const key = String(p).replace(/\\/g, '/');
        if (Object.hasOwn(files, key)) return { content: files[key], encoding: 'utf8', textFormat: { encoding: 'utf8', bom: false } };
        return { error: 'ENOENT', errorCode: 'ENOENT' };
      },
      readDir: async () => [],
      listAll: async () => ({ files: Object.keys(files) }),
      writeFile: async () => ({ ok: true }),
      remove: async () => ({ ok: true }),
    },
    ai: {
      permissions: async () => ({ ok: true, root: projectRoot, config: { ...policy }, permissions: {} }),
      updatePermissions: async (_root, cfg) => {
        state.permissionUpdates.push({ ...cfg });
        Object.assign(policy, cfg);
        return { ok: true, root: projectRoot, config: { ...policy }, permissions: {} };
      },
      forgetPermission: async () => ({ ok: true, root: projectRoot, config: { ...policy }, permissions: {} }),
      clearSession: async () => ({ ok: true }),
      grantSession: async () => ({ ok: true }),
      onPermissionsChanged() {},
      onStopped() {},
      onChunk() {},
      onDone() {},
      chat: async () => { throw new Error('Standard 运行时可用时不应回退旧 ai.chat'); },
      finish: async () => ({ ok: true }),
      abort: async () => ({ ok: true }),
      standard: {
        run: async params => {
          state.runs.push(params);
          return { ok: true, sessionId: params.sessionId, runId: 'run_1', turnId: params.turnId || 'turn_1', status: 'running' };
        },
        continue: async (sessionId, extraRounds) => {
          state.continues.push({ sessionId, extraRounds });
          return { ok: true, sessionId, round: 30, maxRounds: 45, status: 'running' };
        },
        abort: async sessionId => {
          state.aborts.push(sessionId);
          return { ok: true, sessionId, aborted: true };
        },
        steer: async (sessionId, input) => {
          const item = { id: 'st_' + (state.steers.length + 1), text: input.text, createdAt: Date.now() };
          state.steers.push({ sessionId, input, item });
          return {
            ok: true,
            sessionId,
            steer: item,
            queue: state.queues.map(x => x.item),
            steers: state.steers.map(x => x.item),
          };
        },
        queue: async (sessionId, input) => {
          const item = { id: 'q_' + (state.queues.length + 1), text: input.text, createdAt: Date.now() };
          state.queues.push({ sessionId, input, item });
          return {
            ok: true,
            sessionId,
            item,
            queue: state.queues.map(x => x.item),
            steers: state.steers.map(x => x.item),
          };
        },
        dequeue: async (sessionId, itemId) => {
          state.dequeues.push({ sessionId, itemId });
          state.queues = state.queues.filter(x => x.item.id !== itemId);
          return {
            ok: true,
            sessionId,
            removed: true,
            queue: state.queues.map(x => x.item),
            steers: state.steers.map(x => x.item),
          };
        },
        steerQueued: async (sessionId, itemId) => {
          const idx = state.queues.findIndex(x => x.item.id === itemId);
          const [found] = idx >= 0 ? state.queues.splice(idx, 1) : [];
          const item = { id: 'st_' + (state.steers.length + 1), text: found?.item?.text || '', createdAt: Date.now() };
          if (found) state.steers.push({ sessionId, input: found.input, item });
          return {
            ok: true,
            sessionId,
            promoted: !!found,
            steer: item,
            queue: state.queues.map(x => x.item),
            steers: state.steers.map(x => x.item),
          };
        },
        removeSteer: async (sessionId, steerId) => {
          state.steers = state.steers.filter(x => x.item.id !== steerId);
          return {
            ok: true,
            sessionId,
            removed: true,
            queue: state.queues.map(x => x.item),
            steers: state.steers.map(x => x.item),
          };
        },
        editQueue: async (sessionId, itemId, text) => {
          const hit = state.steers.find(x => x.item.id === itemId) || state.queues.find(x => x.item.id === itemId);
          if (hit) hit.item.text = String(text || '').trim();
          return {
            ok: true,
            sessionId,
            updated: !!hit,
            queue: state.queues.map(x => x.item),
            steers: state.steers.map(x => x.item),
          };
        },
        answer: async (sessionId, questionId, answer) => {
          state.answers.push({ sessionId, questionId, answer });
          return { ok: true, sessionId, questionId };
        },
        approve: async (sessionId, approvalId, decision) => {
          state.approves.push({ sessionId, approvalId, decision });
          return { ok: true, sessionId, approvalId, approved: !!decision?.approved };
        },
        compact: async (sessionId, opts) => {
          state.compacts.push({ sessionId, opts });
          return {
            ok: true,
            sessionId,
            compacted: true,
            beforeTokens: 24000,
            afterTokens: 4800,
            messages: [
              { role: 'user', content: '历史摘要：保留关键结论' },
              { role: 'assistant', content: '已了解，继续处理。' },
            ],
          };
        },
        modelMeta: async cfgOrModel => {
          const model = typeof cfgOrModel === 'string' ? cfgOrModel : (cfgOrModel?.model || '');
          const custom = typeof cfgOrModel === 'object' ? Number(cfgOrModel?.customContextWindow || 0) : 0;
          return {
            ok: true,
            model,
            protocol: cfgOrModel?.protocol === 'anthropic' ? 'anthropic' : 'openai',
            contextWindow: custom || (model.includes('claude') ? 200000 : 128000),
            supportsReasoning: /reasoner|r1|o3|claude-sonnet-4/i.test(model),
          };
        },
        models: async () => ({
          ok: true,
          protocol: 'openai',
          models: [
            { id: 'deepseek-reasoner', contextWindow: 128000, supportsReasoning: true },
            { id: 'gpt-4o', contextWindow: 128000, supportsReasoning: false },
          ],
        }),
        checkpoints: async () => ({
          ok: true,
          checkpoints: [{ turnId: 'turn_1', rolledBack: false, files: [{ relPath: 'src/demo.js' }] }],
        }),
        rollbackFile: async params => {
          state.rollbacks.push(params);
          if (state.rollbackConflictOnce && !params.force) {
            return { ok: false, conflict: true, relPath: params.relPath };
          }
          return { ok: true, relPath: params.relPath };
        },
        rollbackTurn: async params => {
          state.turnRollbacks.push(params);
          return { ok: true, turnId: params.turnId };
        },
        toolResult: async (invokeId, res) => {
          state.toolResults.push({ invokeId, res });
          return { ok: true };
        },
        onEvent: cb => { state.onEvent = cb; return () => { state.onEvent = null; }; },
        onInvokeTool: cb => { state.onInvokeTool = cb; return () => { state.onInvokeTool = null; }; },
      },
    },
  };

  const instrumented = panelSource.replace(
    '  return {aiAfterResult,',
    '  window.__testReplay = (list, preserve) => { msgs = list; replayMsgs(preserve); }; window.__testGetMsgs = () => msgs; window.__testOpenSession = openSession;\n  return {aiAfterResult,'
  );
  if (typeof beforeEval === 'function') beforeEval(w, projectRoot);
  w.eval(instrumented);
  w.AiPanel.init();
  w.App.showAi();
  return { dom, w, state, projectRoot, close: () => dom.window.close() };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  await test('1. @file#L10-L50 行区间引用解析与边界兜底', async () => {
    const f = createPanelFixture();
    try {
      const { parseAtFileRef, sliceFileLinesWithNumbers } = f.w.AiPanel;
      const plain = obj => (obj ? { ...obj } : obj);
      assert.deepEqual(plain(parseAtFileRef('@src/demo.js#L10-L50')), { relPath: 'src/demo.js', startLine: 10, endLine: 50 });
      assert.deepEqual(plain(parseAtFileRef('src/demo.js#L10-50')), { relPath: 'src/demo.js', startLine: 10, endLine: 50 });
      assert.deepEqual(plain(parseAtFileRef('@src/demo.js#L12')), { relPath: 'src/demo.js', startLine: 12, endLine: 12 });
      assert.deepEqual(plain(parseAtFileRef('@src/demo.js#l25-l15')), { relPath: 'src/demo.js', startLine: 15, endLine: 25 });
      assert.deepEqual(plain(parseAtFileRef('@src/demo.js#invalid')), { relPath: 'src/demo.js#invalid', startLine: null, endLine: null });
      assert.deepEqual(plain(parseAtFileRef('@src/demo.js#L0-L5')), { relPath: 'src/demo.js', startLine: null, endLine: null });

      const sample = 'a\nb\nc\nd\ne';
      const normal = sliceFileLinesWithNumbers(sample, 2, 4);
      assert.equal(normal.text, '2 | b\n3 | c\n4 | d');
      assert.equal(normal.clamped, false);

      const single = sliceFileLinesWithNumbers(sample, 3, 3);
      assert.equal(single.text, '3 | c');

      const clampedEnd = sliceFileLinesWithNumbers(sample, 4, 99);
      assert.equal(clampedEnd.text, '4 | d\n5 | e');
      assert.equal(clampedEnd.clamped, true);

      const outOfRange = sliceFileLinesWithNumbers(sample, 50, 60);
      assert.equal(outOfRange.clamped, true);
      assert.match(outOfRange.text, /超出文件总行数 5 行/);

      // 发送消息含 @src/demo.js#L10-L12 时自动按行区间附带进 attachments
      await f.w.AiPanel.setConfig({ baseUrl: 'https://api.example.com/v1', model: 'deepseek-reasoner' });
      f.w.document.getElementById('ai-input').value = '检查 @src/demo.js#L10-L12 的逻辑';
      f.w.document.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      const att = f.state.runs[0].attachments.find(a => a.path === 'src/demo.js#L10-L12');
      assert(att, '应注入行区间附件');
      assert.match(att.text, /10 \| const line10 = 10;/);
      assert.match(att.text, /12 \| const line12 = 12;/);
      assert(!att.text.includes('13 | const line13'), '不应超出结束行');
    } finally {
      f.close();
    }
  });

  await test('2. _dshTimeline 实时流、工具组、Diff 卡片回滚、目标进度、提问与审批以及回放渲染', async () => {
    const f = createPanelFixture();
    try {
      await f.w.AiPanel.setConfig({ baseUrl: 'https://api.example.com/v1', model: 'deepseek-reasoner' });
      await tick();
      // 推理模型应展示 #ai-dsh-options 与挡位下拉
      assert.equal(f.w.document.getElementById('ai-dsh-options').classList.contains('hidden'), false);
      const effortSel = f.w.document.getElementById('ai-dsh-reasoning');
      effortSel.value = 'high';
      effortSel.dispatchEvent(new f.w.Event('change'));
      await tick();
      assert.equal(f.w.AiPanel.getConfig().reasoningEffort, 'high');

      f.w.document.getElementById('ai-input').value = '帮我重构 src/demo.js';
      f.w.document.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      const sid = f.state.runs[0].sessionId;
      const tid = f.state.runs[0].turnId;

      f.state.onEvent({ type: 'run_start', sessionId: sid, runId: 'run_1', turnId: tid });
      f.state.onEvent({ type: 'thinking_delta', sessionId: sid, delta: '先分析目标文件结构' });
      f.state.onEvent({
        type: 'todo_update',
        sessionId: sid,
        todo: {
          goal: '重构 demo.js',
          items: [
            { id: 't1', title: '读取源码', status: 'completed' },
            { id: 't2', title: '修改实现', status: 'in_progress' },
          ],
        },
      });
      const goalBox = f.w.document.getElementById('ai-codex-goal');
      assert.equal(goalBox.hidden, false);
      assert.match(goalBox.textContent, /1\/2/);
      assert.match(goalBox.textContent, /重构 demo\.js/);
      assert.equal(goalBox.querySelectorAll('.ai-goal-todo-item').length, 2);

      // 工具调用 + 图片预览 + 编辑 Diff 卡片
      f.state.onEvent({ type: 'tool_start', sessionId: sid, callId: 'c1', name: 'read_image', args: { path: 'ui.png' } });
      f.state.onEvent({
        type: 'tool_end',
        sessionId: sid,
        callId: 'c1',
        name: 'read_image',
        ok: true,
        text: '已读取图片',
        media: { kind: 'image', relPath: 'ui.png', dataUrl: 'data:image/png;base64,AAAA' },
      });
      f.state.onEvent({ type: 'tool_start', sessionId: sid, callId: 'c2', name: 'replace_edit', args: { path: 'src/demo.js' } });
      f.state.onEvent({
        type: 'tool_end',
        sessionId: sid,
        callId: 'c2',
        name: 'replace_edit',
        ok: true,
        text: '已替换',
        durationMs: 42,
        edit: {
          path: f.projectRoot + '/src/demo.js',
          relPath: 'src/demo.js',
          beforeText: 'const a = 1;\n',
          afterText: 'const a = 2;\nconst b = 3;\n',
          additions: 2,
          deletions: 1,
          turnId: tid,
          checkpointed: true,
        },
      });

      // 提问卡片复用 makeCodexQuestionCard
      f.state.onEvent({
        type: 'question',
        sessionId: sid,
        questionId: 'q1',
        question: '确认保留兼容导出吗？',
        options: [{ label: '保留兼容' }, { label: '直接移除' }],
        allowCustom: true,
      });
      const qCard = f.w.document.querySelector('.ai-codex-question');
      assert(qCard, '应复用 .ai-codex-question 渲染提问卡');
      qCard.querySelector('input[type="radio"]').checked = true;
      qCard.querySelector('input[type="radio"]').dispatchEvent(new f.w.Event('change', { bubbles: true }));
      qCard.dispatchEvent(new f.w.Event('submit', { cancelable: true }));
      await until(() => f.state.answers.length === 1);
      assert.equal(f.state.answers[0].answer.selected, '保留兼容');

      // 审批确认条复用 .ai-confirm
      f.state.onEvent({
        type: 'approval_request',
        sessionId: sid,
        approvalId: 'apr1',
        kind: 'command',
        summary: '执行命令: npm test',
        detail: { command: 'npm test' },
        danger: false,
      });
      const aprCard = f.w.document.querySelector('.ai-confirm.ai-confirm-inline');
      assert(aprCard, '应复用 .ai-confirm 渲染审批卡');
      aprCard.querySelector('[data-apr="session"]').click();
      await until(() => f.state.approves.length === 1);
      assert.deepEqual({ ...f.state.approves[0].decision }, { approved: true, scope: 'session' });

      // Usage 真实窗口 + 缓存统计
      f.state.onEvent({
        type: 'usage',
        sessionId: sid,
        usage: { promptTokens: 20000, completionTokens: 1200, cachedTokens: 12000 },
        contextWindow: 128000,
      });

      // 正文输出与结束
      f.state.onEvent({ type: 'text_delta', sessionId: sid, delta: '重构已完成。' });
      f.state.onEvent({ type: 'run_end', sessionId: sid, turnId: tid, status: 'done', text: '重构已完成。' });
      await tick();

      const msgs = f.w.__testGetMsgs();
      const lastAssistant = msgs.at(-1);
      assert(Array.isArray(lastAssistant._dshTimeline), '应持久化 _dshTimeline');
      const kinds = lastAssistant._dshTimeline.map(p => p.kind);
      assert(kinds.includes('thought'), '应含 thought');
      assert(kinds.includes('tool'), '应含 tool');
      assert(kinds.includes('codexMedia'), '应含 codexMedia');
      assert(kinds.includes('edit'), '应含 edit');
      assert(kinds.includes('text'), '应含 text');

      // 回放渲染：切换会话或重载后所有节点（含 Diff 卡片）都必须完整复现
      const serialized = JSON.parse(JSON.stringify(msgs));
      f.w.__testReplay(serialized);
      assert(f.w.document.querySelector('.ai-dsh-thought'), '回放应渲染思考块');
      assert(f.w.document.querySelector('.ai-tool-group'), '回放应渲染工具组');
      assert(f.w.document.querySelector('.ai-tool-images img'), '回放应渲染图片');
      const editCard = f.w.document.querySelector('.ai-edit');
      assert(editCard, '回放应渲染 Diff 卡片');
      assert.match(editCard.textContent, /src\/demo\.js/);
      assert.match(editCard.textContent, /\+2/);

      // 点击「回滚此文件」，测试冲突时二次确认带 force:true 重试
      f.state.rollbackConflictOnce = true;
      editCard.querySelector('.e-undo').click();
      await until(() => f.state.rollbacks.length === 2);
      assert.equal(f.state.rollbacks[0].force, false);
      assert.equal(f.state.rollbacks[1].force, true);
      assert(editCard.classList.contains('undone'), '回滚成功后应标记已撤销');

      // 上下文气泡应展示真实窗口、缓存命中率与压缩上下文按钮
      f.w.document.getElementById('ai-context-details').click();
      const ctxPop = f.w.document.querySelector('.ai-ctx-pop');
      assert(ctxPop, '应打开上下文气泡');
      assert.match(ctxPop.textContent, /128\.0k/);
      assert.match(ctxPop.textContent, /累计输入/);
      assert.match(ctxPop.textContent, /缓存命中 60%/);
      assert.match(ctxPop.textContent, /系统指令与工具/);
      assert(ctxPop.querySelector('#cb-compact'), '上下文气泡应含压缩上下文按钮');
      ctxPop.querySelector('#cb-x').click();

      // 回归测试：兼容 API 仅返回 cached_tokens 且 cache_miss 为 0 时，命中率按总输入计算（不能虚高到 100%）
      f.state.onEvent({
        type: 'usage',
        sessionId: sid,
        usage: { prompt_tokens: 3700, completion_tokens: 411, cache_hit: 256, cache_miss: 0 },
        contextWindow: 128000,
      });
      f.w.document.getElementById('ai-context-details').click();
      const ctxPop2 = f.w.document.querySelector('.ai-ctx-pop');
      assert.match(ctxPop2.textContent, /缓存命中 52%/); // (12000+256) / (20000+3700) = 51.7% -> 52%
      assert(!ctxPop2.textContent.includes('100%'), '缺少 cache_miss 时不得虚标 100%');
    } finally {
      f.close();
    }
  });

  await test('3. /规划 切换只读模式、统一紧凑权限浮层与跨模式双向同步以及 /压缩上下文', async () => {
    const f = createPanelFixture();
    try {
      await f.w.AiPanel.setConfig({ baseUrl: 'https://api.example.com/v1', model: 'gpt-4o' });
      assert.equal(f.w.AiPanel.getStandardMode(), 'agent');
      assert.equal(f.w.document.querySelector('#ai-perm .ai-perm-text').textContent, '按操作确认');

      const input = f.w.document.getElementById('ai-input');
      input.value = '/规划';
      input.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick();
      assert.equal(f.w.AiPanel.getStandardMode(), 'plan');
      assert.equal(f.w.document.querySelector('#ai-perm .ai-perm-text').textContent, '规划只读');
      assert.match(input.placeholder, /规划模式（只读）/);

      // 验证普通模式 .ai-perm-pop 彻底精简为唯一一排 3 档 .ai-seg，无旧细分权限面板
      f.w.document.getElementById('ai-perm').click();
      let permPop = f.w.document.querySelector('.ai-perm-pop');
      assert(permPop, '应打开权限气泡');
      assert(permPop.classList.contains('ai-perm-pop--compact'), '应使用 ai-perm-pop--compact 紧凑样式');
      assert.equal(permPop.querySelectorAll('.ai-seg').length, 1, '应仅保留 1 组 3 档 .ai-seg');
      const unifiedBtns = [...permPop.querySelectorAll('.ai-seg [data-set^="unifiedPermission:"]')];
      assert.deepEqual(unifiedBtns.map(b => b.textContent), ['按操作确认', '工作区自动', '完全权限']);
      assert.equal(permPop.querySelector('.ai-perm-local'), null, '不得再渲染 .ai-perm-local 折叠块');
      assert(!permPop.textContent.includes('细分权限'), '不得包含「细分权限」旧文案');
      assert(!permPop.textContent.includes('改文件'), '不得包含「改文件」旧面板');
      assert(!permPop.textContent.includes('执行命令'), '不得包含「执行命令」旧面板');
      assert.equal(permPop.querySelectorAll('select').length, 0, '严禁把权限气泡改为 <select>');
      assert.match(permPop.textContent, /规划只读/);

      // 切回执行模式
      permPop.querySelector('[data-standard-exit-plan]').click();
      await tick();
      assert.equal(f.w.AiPanel.getStandardMode(), 'agent');
      assert.equal(f.w.document.querySelector('#ai-perm .ai-perm-text').textContent, '按操作确认');

      // 点击统一 3 档「工作区自动」：一次同步 permWrite / permRun / codexPermission / antigravityPermission
      permPop = f.w.document.querySelector('.ai-perm-pop');
      permPop.querySelector('[data-set="unifiedPermission:auto"]').click();
      await until(() => f.w.document.querySelector('#ai-perm .ai-perm-text').textContent === '工作区自动');
      assert.equal(f.state.permissionUpdates.length, 1);
      assert.deepEqual(f.state.permissionUpdates[0], {
        permWrite: 'auto',
        permRun: 'auto',
        codexPermission: 'workspace-write',
        antigravityPermission: 'workspace-auto',
      });

      // 点击统一 3 档「完全权限」：同步所有 4 个权限字段
      permPop = f.w.document.querySelector('.ai-perm-pop');
      permPop.querySelector('[data-set="unifiedPermission:full"]').click();
      await until(() => f.w.document.querySelector('#ai-perm .ai-perm-text').textContent === '完全权限');
      assert.equal(f.state.permissionUpdates.length, 2);
      assert.deepEqual(f.state.permissionUpdates[1], {
        permWrite: 'full',
        permRun: 'full',
        codexPermission: 'danger-full-access',
        antigravityPermission: 'full-access',
      });

      // /压缩上下文 应触发 standard.compact 并更新会话消息
      input.value = '/压缩上下文';
      input.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await until(() => f.state.compacts.length === 1);
      await tick();
      assert.equal(f.w.__testGetMsgs().length, 2);
      assert(f.state.toasts.some(t => t.message.includes('已压缩上下文')));
    } finally {
      f.close();
    }
  });

  await test('4. 设置页新字段读写兼容 + MCP / Skills / 本地长期记忆联动', async () => {
    const dom = new JSDOM('<div id="modal-mask" class="hidden"></div>', {
      url: 'http://localhost',
      runScripts: 'outside-only',
    });
    const w = dom.window;
    let config = {
      engine: 'standard',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-fixture',
      model: 'deepseek-reasoner',
      protocol: 'auto',
      maxRounds: 30,
      reasoningEffort: 'medium',
    };
    const mcpServers = [
      { id: 'docs', name: 'Docs MCP', transport: 'http', url: 'http://127.0.0.1:9000/mcp', enabled: true },
    ];
    const externalMcpServers = [
      { id: 'agy-memory', name: 'Local Memory', transport: 'stdio', command: 'node', args: ['mem.js'], source: 'antigravity', readonly: true, enabled: true },
      { id: 'proj-github', name: 'GitHub', transport: 'http', url: 'https://mcp.github.invalid', source: 'project', readonly: true, enabled: true },
    ];
    let disabledExternalIds = [];
    let memories = [
      { id: 'mem_1', title: '代码风格', content: '使用简体中文注释' },
    ];
    const ops = [];

    w.App = { root: 'C:/work/kirakira-project' };
    w.MI = { toast(msg, type) { ops.push({ op: 'toast', msg, type }); } };
    w.Modal = {
      stack: [],
      show(box) { this.stack.push(box); w.document.getElementById('modal-mask').replaceChildren(box); },
      hide() { const box = this.stack.pop(); box?.onModalHide?.(); w.document.getElementById('modal-mask').replaceChildren(); },
    };
    w.Shortcuts = { cancelCapture() {}, onChanged: () => () => {} };
    const provider = { id: 'custom', name: '自定义', models: ['gpt-4o'], baseUrl: '' };
    w.AiPanel = {
      PROVIDERS: [provider],
      providerOf: () => provider,
      getConfig: () => ({ injectMyideRules: true, ...config }),
      setConfig: async patch => { config = { ...config, ...patch }; ops.push({ op: 'setConfig', patch }); return { ok: true }; },
      loadPerms: () => ({}),
    };
    w.myIDE = {
      fs: { pickFile: async () => '' },
      ai: {
        standard: {
          models: async () => ({ ok: true, models: [{ id: 'claude-sonnet-4-5' }, { id: 'deepseek-reasoner' }] }),
          modelMeta: async cfg => ({ ok: true, model: cfg.model, protocol: cfg.protocol === 'anthropic' ? 'anthropic' : 'openai', contextWindow: 200000, supportsReasoning: true }),
          mcp: {
            getConfig: async () => ({ ok: true, config: { servers: mcpServers.slice(), disabledExternalIds: disabledExternalIds.slice() } }),
            saveConfig: async cfg => {
              mcpServers.splice(0, mcpServers.length, ...(cfg.servers || []));
              disabledExternalIds = Array.isArray(cfg.disabledExternalIds) ? cfg.disabledExternalIds.slice() : [];
              ops.push({ op: 'mcpSave', cfg });
              return { ok: true, config: { servers: mcpServers.slice(), disabledExternalIds: disabledExternalIds.slice() } };
            },
            status: async () => ({
              ok: true,
              servers: [
                ...mcpServers.map(s => ({ ...s, status: 'connected', toolsCount: 3 })),
                ...externalMcpServers.map(s => ({
                  ...s,
                  enabled: !disabledExternalIds.includes(s.id),
                  status: disabledExternalIds.includes(s.id) ? 'disconnected' : 'connected',
                  toolsCount: disabledExternalIds.includes(s.id) ? 0 : 5,
                })),
              ],
            }),
            connect: async id => { ops.push({ op: 'mcpConnect', id }); return { ok: true }; },
            disconnect: async id => { ops.push({ op: 'mcpDisconnect', id }); return { ok: true }; },
          },
          skills: {
            list: async () => ({
              ok: true,
              skills: [
                { name: 'release-check', scope: 'project', source: 'project', description: '发布前检查流程', path: '.myide/skills/release-check/SKILL.md' },
                { name: 'agent-browser', scope: 'global', source: 'agents', description: '浏览器自动化技能', path: 'C:/Users/demo/.agents/skills/agent-browser/SKILL.md' },
                { name: 'plugin-dev', scope: 'global', source: 'antigravity', description: '插件开发指南', path: 'C:/Users/demo/.gemini/antigravity/builtin/skills/plugin/SKILL.md' },
              ],
              rules: {
                text: '规则',
                sources: [
                  { relPath: 'AGENTS.md', scope: 'project', source: 'project' },
                  { relPath: '~/.gemini/GEMINI.md', scope: 'global', source: 'antigravity' },
                ],
              },
            }),
          },
          memory: {
            list: async () => ({ ok: true, items: memories.slice() }),
            add: async (_root, item) => { const next = { id: 'mem_2', ...item }; memories.push(next); return { ok: true, item: next }; },
            remove: async (_root, id) => { memories = memories.filter(x => x.id !== id); return { ok: true }; },
          },
        },
      },
    };

    try {
      w.eval(settingsSource);
      w.Settings.open('ai');
      await until(() => w.document.querySelectorAll('[data-mcp-id]').length === 3);
      await until(() => w.document.getElementById('ai-std-skills-list').textContent.includes('release-check'));
      await until(() => w.document.querySelectorAll('[data-mem-id]').length === 1);

      // 校验外部同步 MCP 条目展示来源徽章，不显示「删除」，支持「停用 / 启用」切换并写入 disabledExternalIds
      const extRow = w.document.querySelector('[data-mcp-id="agy-memory"]');
      assert(extRow, '应渲染外部同步 MCP 条目');
      assert.match(extRow.textContent, /同步 · Antigravity/);
      assert.equal(extRow.querySelector('[data-mcp-op="delete"]'), null, '外部同步 MCP 不得显示删除按钮');
      const disableBtn = extRow.querySelector('[data-mcp-op="disable-external"]');
      assert(disableBtn, '外部同步 MCP 应显示停用按钮');
      disableBtn.click();
      await until(() => disabledExternalIds.includes('agy-memory'));
      await until(() => w.document.querySelector('[data-mcp-id="agy-memory"] [data-mcp-op="enable-external"]'));
      assert.equal(mcpServers.length, 1, '停用外部 MCP 不得误改本地 servers 列表');

      // 重新启用外部同步 MCP
      w.document.querySelector('[data-mcp-id="agy-memory"] [data-mcp-op="enable-external"]').click();
      await until(() => !disabledExternalIds.includes('agy-memory'));
      await until(() => w.document.querySelector('[data-mcp-id="agy-memory"] [data-mcp-op="disable-external"]'));

      // 项目 .mcp.json 来源徽章与本地删除按钮均正常
      const projRow = w.document.querySelector('[data-mcp-id="proj-github"]');
      assert.match(projRow.textContent, /项目 \.mcp\.json/);
      const localRow = w.document.querySelector('[data-mcp-id="docs"]');
      assert(localRow.querySelector('[data-mcp-op="delete"]'), '本地添加 MCP 保留删除按钮');

      // 校验 Skills 与规则来源徽章展示
      const skillsText = w.document.getElementById('ai-std-skills-list').textContent;
      assert.match(skillsText, /Antigravity/);
      assert.match(skillsText, /Agents/);
      assert.match(skillsText, /项目/);
      assert.match(skillsText, /~\/\.gemini\/GEMINI\.md/);

      // injectMyideRules 默认开启
      assert.equal(w.document.getElementById('ai-cfg-inject-rules').checked, true);

      // 拉取模型
      w.document.getElementById('ai-cfg-fetch-models').click();
      await until(() => w.document.querySelectorAll('#ai-model-list option').length === 2);

      // 设置页权限已精简为统一单档，无旧「文件写入 / 执行命令」拆分下拉
      assert.equal(w.document.getElementById('ai-cfg-permw'), null);
      assert.equal(w.document.getElementById('ai-cfg-permr'), null);
      const unifiedPermSel = w.document.getElementById('ai-cfg-perm-unified');
      assert(unifiedPermSel, '应提供统一访问权限档位选择');
      unifiedPermSel.value = 'auto';

      // 修改协议、最大轮次、自定义窗口并保存（不丢 reasoningEffort，并同步 4 个权限字段）
      w.document.getElementById('ai-cfg-standard-protocol').value = 'anthropic';
      w.document.getElementById('ai-cfg-standard-maxrounds').value = '45';
      w.document.getElementById('ai-cfg-standard-ctxwindow').value = '200000';
      w.document.getElementById('ai-cfg-inject-rules').checked = false;
      w.document.getElementById('ai-cfg-save').click();
      await tick();

      assert.equal(config.protocol, 'anthropic');
      assert.equal(config.maxRounds, 45);
      assert.equal(config.customContextWindow, 200000);
      assert.equal(config.injectMyideRules, false);
      assert.equal(config.reasoningEffort, 'medium');
      assert.equal(config.permWrite, 'auto');
      assert.equal(config.permRun, 'auto');
      assert.equal(config.codexPermission, 'workspace-write');
      assert.equal(config.antigravityPermission, 'workspace-auto');

      // 再次打开应尊重已显式关闭的 injectMyideRules: false
      w.Modal.hide();
      w.Settings.open('ai');
      assert.equal(w.document.getElementById('ai-cfg-inject-rules').checked, false);
      assert.equal(w.document.getElementById('ai-cfg-standard-protocol').value, 'anthropic');
      assert.equal(w.document.getElementById('ai-cfg-standard-maxrounds').value, '45');

      // 添加一条本地长期记忆
      w.document.getElementById('ai-std-mem-title').value = '测试约定';
      w.document.getElementById('ai-std-mem-content').value = '提交前执行 npm run test:ai';
      w.document.getElementById('ai-std-mem-add').click();
      await until(() => w.document.querySelectorAll('[data-mem-id]').length === 2);
      assert.equal(memories.length, 2);
    } finally {
      dom.window.close();
    }
  });

  await test('5. 设置页自定义网关四步表单顺序、清除残留模型、拉取回填 /v1 与免保存测试连接', async () => {
    const dom = new JSDOM('<div id="modal-mask" class="hidden"></div>', {
      url: 'http://localhost',
      runScripts: 'outside-only',
    });
    const w = dom.window;
    let config = {
      engine: 'standard',
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-ds-old',
      model: 'deepseek-chat',
      protocol: 'auto',
      maxRounds: 30,
    };
    const providers = [
      { id: 'deepseek', name: 'DeepSeek（深度求索）', baseUrl: 'https://api.deepseek.com/v1', models: ['deepseek-chat', 'deepseek-reasoner'] },
      { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', models: ['gpt-4o-mini', 'gpt-4o'] },
      { id: 'custom', name: '自定义（手动填写）', baseUrl: '', models: [] },
    ];
    const calls = { models: [], test: [], toasts: [] };

    w.App = { root: 'C:/work/kirakira-project' };
    w.MI = { toast(msg, type) { calls.toasts.push({ msg, type }); } };
    w.Modal = {
      stack: [],
      show(box) { this.stack.push(box); w.document.getElementById('modal-mask').replaceChildren(box); },
      hide() { const box = this.stack.pop(); box?.onModalHide?.(); w.document.getElementById('modal-mask').replaceChildren(); },
    };
    w.Shortcuts = { cancelCapture() {}, onChanged: () => () => {} };
    w.AiPanel = {
      PROVIDERS: providers,
      providerOf: cfg => providers.find(p => p.id === cfg.provider) || providers[providers.length - 1],
      getConfig: () => ({ injectMyideRules: true, ...config }),
      setConfig: async patch => { config = { ...config, ...patch }; return { ok: true }; },
      loadPerms: () => ({}),
    };
    w.myIDE = {
      fs: { pickFile: async () => '' },
      ai: {
        standard: {
          models: async draft => {
            calls.models.push({ ...draft });
            return {
              ok: true,
              protocol: 'openai',
              resolvedBaseUrl: 'http://134.175.67.86/workbuddy-gateway/v1',
              models: [
                { id: 'claude-sonnet-4', contextWindow: 200000, supportsReasoning: true },
                { id: 'gpt-4.1', contextWindow: 1000000, supportsReasoning: false },
              ],
            };
          },
          test: async draft => {
            calls.test.push({ ...draft });
            return { ok: true, mode: 'chat', protocol: draft.protocol === 'anthropic' ? 'anthropic' : 'openai', text: 'OK' };
          },
          modelMeta: async cfg => ({
            ok: true,
            model: cfg.model,
            protocol: cfg.protocol === 'anthropic' ? 'anthropic' : 'openai',
            contextWindow: cfg.model.includes('claude') ? 200000 : 128000,
            supportsReasoning: cfg.model.includes('claude-sonnet-4'),
          }),
        },
      },
    };

    try {
      w.eval(settingsSource);
      w.Settings.open('ai');

      const doc = w.document;
      const provSel = doc.getElementById('ai-cfg-prov');
      const protoSel = doc.getElementById('ai-cfg-standard-protocol');
      const urlInput = doc.getElementById('ai-cfg-url');
      const keyInput = doc.getElementById('ai-cfg-key');
      const keyToggle = doc.getElementById('ai-cfg-key-toggle');
      const modelInput = doc.getElementById('ai-cfg-model');
      const advFold = doc.getElementById('ai-cfg-adv');
      const fetchBtn = doc.getElementById('ai-cfg-fetch-models');
      const testBtn = doc.getElementById('ai-cfg-test');

      // 1) Base URL 直接在主表单可见，不再藏在高级选项折叠块内
      assert.equal(advFold.contains(urlInput), false, 'Base URL 不应隐藏在高级选项折叠块内');
      assert(!advFold.querySelector('summary').textContent.includes('Base URL'), '高级选项标题不应再包含 Base URL');
      assert.equal(advFold.open, false, '无高级配置时高级选项默认保持折叠');

      // 2) 严格四步 DOM 顺序：服务商/协议 -> Base URL -> API Key -> 模型 + 拉取模型
      const isBefore = (a, b) => Boolean(a.compareDocumentPosition(b) & w.Node.DOCUMENT_POSITION_FOLLOWING);
      assert(isBefore(provSel, urlInput), 'Base URL 应排在服务商之后');
      assert(isBefore(protoSel, urlInput), 'Base URL 应排在接口协议之后');
      assert(isBefore(urlInput, keyInput), 'API Key 应排在 Base URL 之后');
      assert(isBefore(keyInput, modelInput), '模型应排在 API Key 之后');
      assert(isBefore(keyInput, fetchBtn), '拉取模型按钮应排在 API Key 之后');

      // 3) API Key 小眼睛显隐切换
      assert.equal(keyInput.type, 'password');
      keyToggle.click();
      assert.equal(keyInput.type, 'text');
      keyToggle.click();
      assert.equal(keyInput.type, 'password');

      // 4) 切换到「自定义（手动填写）」自动清空内置预设 URL 与残留 deepseek-chat，并聚焦 Base URL
      provSel.value = 'custom';
      provSel.dispatchEvent(new w.Event('change'));
      assert.equal(urlInput.value, '', '切自定义时应清空内置预设 Base URL');
      assert.equal(modelInput.value, '', '切自定义时应清空旧内置服务商残留模型');
      assert.equal(doc.activeElement, urlInput, '切自定义后应自动聚焦 Base URL');

      // 5) 在内置服务商下手动输入自建网关地址，自动同步服务商下拉为 custom，并保留输入
      provSel.value = 'openai';
      provSel.dispatchEvent(new w.Event('change'));
      assert.equal(urlInput.value, 'https://api.openai.com/v1');
      assert.equal(modelInput.value, 'gpt-4o-mini');
      urlInput.value = 'http://134.175.67.86/workbuddy-gateway';
      urlInput.dispatchEvent(new w.Event('input'));
      assert.equal(provSel.value, 'custom', '输入自定义网关地址应自动切回 custom 服务商');
      assert.equal(urlInput.value, 'http://134.175.67.86/workbuddy-gateway', '应保留用户输入的自定义网关地址');

      // 6) 清空模型并直接点「测试连接」：免保存走草稿 + 无 model 时走 stdApi.models 校验并自动补全 /v1
      modelInput.value = '';
      keyInput.value = 'sk-draft-key';
      testBtn.click();
      await until(() => calls.models.length === 1);
      await tick();
      assert.equal(calls.models[0].baseUrl, 'http://134.175.67.86/workbuddy-gateway');
      assert.equal(calls.models[0].apiKey, 'sk-draft-key');
      assert.equal(urlInput.value, 'http://134.175.67.86/workbuddy-gateway/v1', '命中 resolvedBaseUrl 应自动更新 Base URL');
      const connStatus = doc.getElementById('ai-cfg-conn-status');
      assert.equal(connStatus.classList.contains('hidden'), false, '应显示内联连接状态');
      assert(connStatus.classList.contains('is-ok'), '连接成功应显示绿态');

      // 7) 模型快选列表已展开，支持搜索与多选勾选（点击不自动收起，支持手动收起再展开）
      const picker = doc.getElementById('ai-cfg-model-picker');
      assert.equal(picker.classList.contains('hidden'), false, '拉取模型后应展开快选面板');
      assert.equal(doc.querySelectorAll('.ai-model-picker-item').length, 2);
      const filterInput = doc.getElementById('ai-cfg-model-filter');
      filterInput.value = 'claude';
      filterInput.dispatchEvent(new w.Event('input'));
      assert.equal(doc.querySelectorAll('.ai-model-picker-item').length, 1);
      doc.querySelector('.ai-model-picker-item[data-model-id="claude-sonnet-4"]').click();
      assert.equal(modelInput.value, 'claude-sonnet-4', '勾选快选模型应写入默认模型框');
      assert.equal(picker.classList.contains('hidden'), false, '多选勾选后应保持快选面板展开以便连续勾选');
      assert.equal(doc.querySelector('.ai-model-picker-item[data-model-id="claude-sonnet-4"]').getAttribute('aria-selected'), 'true');
      doc.getElementById('ai-cfg-model-picker-close').click();
      assert.equal(picker.classList.contains('hidden'), true, '点击收起后应收起快选面板');
      assert.equal(doc.getElementById('ai-cfg-model-picker-open').classList.contains('hidden'), false, '收起后应显示展开列表按钮');

      // 8) 选中模型后点「测试连接」走 stdApi.test 且带上当前 protocol 草稿
      protoSel.value = 'openai';
      testBtn.click();
      await until(() => calls.test.length === 1);
      await tick();
      assert.equal(calls.test[0].baseUrl, 'http://134.175.67.86/workbuddy-gateway/v1');
      assert.equal(calls.test[0].model, 'claude-sonnet-4');
      assert.equal(calls.test[0].protocol, 'openai');
      assert.match(connStatus.textContent, /连接成功/);
    } finally {
      dom.window.close();
    }
  });

  await test('6. 普通助手模型多选/全选/筛选全选/设为默认/移除标签持久化，并同步右侧 #ai-model 与 aiState/aiControl', async () => {
    const f = createPanelFixture();
    const w = f.w;
    const doc = w.document;
    const mockModels = Array.from({ length: 17 }, (_, i) => ({
      id: i < 6 ? `claude-sonnet-4-${i + 1}` : (i < 12 ? `gpt-4.1-mini-${i - 5}` : `deepseek-reasoner-${i - 11}`),
      contextWindow: i < 6 ? 200000 : 128000,
      supportsReasoning: i >= 12 || i === 0,
    }));
    w.myIDE.ai.standard.models = async () => ({
      ok: true,
      protocol: 'openai',
      models: mockModels,
    });
    w.myIDE.fs.pickFile = async () => '';
    w.AiWorkbench = {
      fail(code, msg) { throw Object.assign(new Error(msg), { code }); },
      checkpoint: async () => {},
      startJob: (_m, fn) => fn(),
    };
    w.eval(settingsSource);
    try {
      await w.AiPanel.setConfig({
        engine: 'standard',
        provider: 'custom',
        baseUrl: 'http://127.0.0.1:18080/v1',
        apiKey: 'sk-test',
        model: '',
        enabledModels: [],
      });
      w.Settings.open('ai');

      const urlInput = doc.getElementById('ai-cfg-url');
      const modelInput = doc.getElementById('ai-cfg-model');
      const picker = doc.getElementById('ai-cfg-model-picker');
      const selectAllBtn = doc.getElementById('ai-cfg-model-select-all');
      const filterInput = doc.getElementById('ai-cfg-model-filter');
      const countEl = doc.getElementById('ai-cfg-model-picker-count');
      const dirtyBadge = doc.getElementById('ai-cfg-dirty');

      assert.equal(urlInput.value, 'http://127.0.0.1:18080/v1');
      assert.equal(dirtyBadge.hidden, true, '打开初始无未保存更改');

      // 拉取 17 个模型
      doc.getElementById('ai-cfg-fetch-models').click();
      await until(() => doc.querySelectorAll('.ai-model-picker-item').length === 17);
      assert.equal(picker.classList.contains('hidden'), false);
      assert.equal(countEl.textContent, '已选 0/17');
      assert.equal(selectAllBtn.textContent, '全选');

      // 逐个勾选 3 个模型：不关闭 picker，复选框与已选标签实时同步
      doc.querySelector('.ai-model-picker-item[data-model-id="claude-sonnet-4-1"]').click();
      doc.querySelector('.ai-model-picker-item[data-model-id="gpt-4.1-mini-1"]').click();
      doc.querySelector('.ai-model-picker-item[data-model-id="deepseek-reasoner-1"]').click();
      assert.equal(picker.classList.contains('hidden'), false, '连续多选不应自动收起面板');
      assert.equal(modelInput.value, 'claude-sonnet-4-1', '首勾模型自动设为默认模型');
      assert.equal(countEl.textContent, '已选 3/17');
      assert.equal(doc.querySelectorAll('.ai-selected-model-chip').length, 3);
      assert.equal(dirtyBadge.hidden, false, '勾选模型应触发有未保存更改');

      // 点击列表项中的「设为默认」不取消勾选
      const defBtn = doc.querySelector('.ai-model-picker-item[data-model-id="gpt-4.1-mini-1"] [data-picker-action="set-default"]');
      assert(defBtn, '已勾选非默认模型应展示设为默认按钮');
      defBtn.click();
      assert.equal(modelInput.value, 'gpt-4.1-mini-1');
      assert.equal(doc.querySelectorAll('.ai-selected-model-chip').length, 3, '设为默认不得取消勾选');
      assert.equal(doc.querySelector('.ai-selected-model-chip.is-default').dataset.chipModel, 'gpt-4.1-mini-1');

      // 点击「全选」启用全部 17 个模型
      selectAllBtn.click();
      assert.equal(countEl.textContent, '已选 17/17');
      assert.equal(selectAllBtn.textContent, '取消全选');
      assert.equal(doc.querySelectorAll('.ai-selected-model-chip').length, 17);

      // 筛选关键词 + 取消当前 / 全选当前
      filterInput.value = 'deepseek';
      filterInput.dispatchEvent(new w.Event('input'));
      assert.equal(doc.querySelectorAll('.ai-model-picker-item').length, 5);
      assert.equal(countEl.textContent, '匹配 5 · 已选 17/17');
      assert.equal(selectAllBtn.textContent, '取消当前');
      selectAllBtn.click();
      assert.equal(countEl.textContent, '匹配 5 · 已选 12/17');
      assert.equal(selectAllBtn.textContent, '全选当前');
      selectAllBtn.click();
      assert.equal(countEl.textContent, '匹配 5 · 已选 17/17');

      // 移除当前默认模型标签，自动切到剩余第一个
      filterInput.value = '';
      filterInput.dispatchEvent(new w.Event('input'));
      doc.querySelector('.ai-selected-model-chip[data-chip-model="gpt-4.1-mini-1"] [data-chip-action="remove"]').click();
      assert.equal(doc.querySelectorAll('.ai-selected-model-chip').length, 16);
      assert.equal(modelInput.value, 'claude-sonnet-4-1', '移除默认模型后自动回退至首项');

      // 手动输入新模型回车加入
      modelInput.value = 'custom-local-model';
      modelInput.dispatchEvent(new w.Event('input', { bubbles: true }));
      assert.equal(doc.getElementById('ai-cfg-model-add').classList.contains('hidden'), false, '输入未在列表的模型应显示 + 加入列表');
      modelInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      assert.equal(doc.querySelectorAll('.ai-selected-model-chip').length, 17);
      assert.equal(doc.getElementById('ai-cfg-model-add').classList.contains('hidden'), true);

      // 保存更改并核对持久化 + 右侧 #ai-model 同步
      doc.getElementById('ai-cfg-save').click();
      await until(() => dirtyBadge.hidden === true);
      const saved = JSON.parse(w.localStorage.getItem('myide-ai-cfg') || '{}');
      assert.equal(saved.model, 'custom-local-model');
      assert.equal(saved.enabledModels.length, 17);
      assert(saved.enabledModels.includes('deepseek-reasoner-5'));

      w.Modal.hide();
      const chatSel = doc.getElementById('ai-model');
      const chatOpts = [...chatSel.querySelectorAll('option')].map(o => o.value);
      assert.equal(chatOpts.length, 17, '右侧对话栏 #ai-model 应同步展示全部 17 个已选模型');
      assert.equal(chatSel.value, 'custom-local-model');
      assert.match(chatSel.title, /共 17 个可选模型/);

      // 在右侧对话栏切换模型，验证保留 enabledModels
      chatSel.value = 'deepseek-reasoner-3';
      chatSel.dispatchEvent(new w.Event('change', { bubbles: true }));
      await tick();
      const afterSwitch = JSON.parse(w.localStorage.getItem('myide-ai-cfg') || '{}');
      assert.equal(afterSwitch.model, 'deepseek-reasoner-3');
      assert.equal(afterSwitch.enabledModels.length, 17, '切模型不得丢弃 enabledModels');

      // aiState 与 aiControl 支持读取与切换任意已启用模型
      const st = w.AiPanel.aiState();
      assert.equal(st.models.length, 17);
      assert(st.models.some(m => m.id === 'claude-sonnet-4-6'));
      await w.AiPanel.aiControl({ id: 'c-model', name: 'ai_control', args: { operation: 'model', model: 'claude-sonnet-4-6' } }, { rootId: f.projectRoot });
      assert.equal(w.AiPanel.getConfig().model, 'claude-sonnet-4-6');
      assert.equal(w.AiPanel.getConfig().enabledModels.length, 17);

      // 重开设置页：即使未再次拉取模型，已选标签区仍展示全部 17 个模型及最新默认模型
      w.Settings.open('ai');
      assert.equal(doc.getElementById('ai-cfg-selected-models').classList.contains('hidden'), false);
      assert.equal(doc.querySelectorAll('.ai-selected-model-chip').length, 17);
      assert.equal(doc.querySelector('.ai-selected-model-chip.is-default').dataset.chipModel, 'claude-sonnet-4-6');
      assert.equal(doc.getElementById('ai-cfg-selected-models-count').textContent, '已选 17 个');

      // 点击清空按钮
      doc.getElementById('ai-cfg-model-clear').click();
      assert.equal(doc.querySelectorAll('.ai-selected-model-chip').length, 0);
      assert.equal(doc.getElementById('ai-cfg-model').value, '');
      assert.equal(doc.getElementById('ai-cfg-dirty').hidden, false);
    } finally {
      f.close();
    }
  });

  await test('7. 三模式切换(#ai-std-mode与/问答/执行)、重新生成、删除运行中会话不复活、压缩留卡与计划卡审批执行', async () => {
    const f = createPanelFixture();
    const w = f.w;
    const doc = w.document;
    try {
      await w.AiPanel.setConfig({
        engine: 'standard',
        baseUrl: 'https://api.example.com/v1',
        model: 'deepseek-reasoner',
      });
      w.AiPanel.refreshModelSel?.();

      // 1) #ai-std-mode 三模式切换 + /问答 / /执行
      const modeSel = doc.getElementById('ai-std-mode');
      assert(modeSel, '应存在三模式下拉框 #ai-std-mode');
      assert.equal(modeSel.classList.contains('hidden'), false);
      assert.equal(modeSel.value, 'agent');

      const input = doc.getElementById('ai-input');
      input.value = '/问答';
      input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick();
      assert.equal(w.AiPanel.getStandardMode(), 'ask');
      assert.equal(modeSel.value, 'ask');
      assert.equal(doc.querySelector('#ai-perm .ai-perm-text').textContent, '问答模式');

      input.value = '/执行';
      input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick();
      assert.equal(w.AiPanel.getStandardMode(), 'agent');
      assert.equal(modeSel.value, 'agent');

      // 2) 发送消息 -> 接收 plan_ready 卡片 -> 一键「批准并开始执行」
      input.value = '请规划并检查 src/demo.js';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      const sid = f.state.runs[0].sessionId;

      f.state.onEvent({ type: 'run_start', sessionId: sid, runId: 'run_1', turnId: 'turn_1' });
      f.state.onEvent({
        type: 'plan_ready',
        sessionId: sid,
        plan: { title: '结构改造计划', summary: '先读后改', steps: ['步骤一', '步骤二'], files: ['src/demo.js'] },
      });
      f.state.onEvent({ type: 'text_delta', sessionId: sid, delta: '这是初版规划说明' });
      f.state.onEvent({ type: 'run_end', sessionId: sid, status: 'done', turnId: 'turn_1' });
      await tick();

      const planCard = doc.querySelector('.ai-plan-card');
      assert(planCard, 'plan_ready 应渲染 .ai-plan-card');
      assert.match(planCard.textContent, /结构改造计划/);

      w.AiPanel.setStandardMode('plan');
      planCard.querySelector('[data-plan-action="approve"]').click();
      await until(() => f.state.runs.length === 2);
      assert.equal(w.AiPanel.getStandardMode(), 'agent');
      assert.match(f.state.runs[1].prompt, /已批准上述计划/);
      f.state.onEvent({ type: 'run_start', sessionId: sid, runId: 'run_2', turnId: 'turn_2' });
      f.state.onEvent({ type: 'text_delta', sessionId: sid, delta: '初次执行答复' });
      f.state.onEvent({ type: 'run_end', sessionId: sid, status: 'done', turnId: 'turn_2' });
      await tick();

      // 3) 点击「重新生成」必须清理旧计划/反馈并路由到 standard.run（而非旧 ai.chat）
      const regenBtn = doc.querySelector('.ai-regen');
      assert(regenBtn, '应渲染重新生成按钮');
      regenBtn.click();
      await until(() => f.state.runs.length === 3);
      assert.equal(f.state.runs[2].sessionId, sid);
      assert.match(f.state.runs[2].prompt, /已批准上述计划/);

      // 发出编辑 Diff 卡片后结束
      f.state.onEvent({ type: 'run_start', sessionId: sid, runId: 'run_3', turnId: 'turn_3' });
      f.state.onEvent({
        type: 'tool_end',
        sessionId: sid,
        callId: 'call_e1',
        name: 'replace_edit',
        ok: true,
        text: '已修改',
        edit: { relPath: 'src/demo.js', beforeText: 'a\n', afterText: 'b\n', additions: 1, deletions: 1, turnId: 'turn_3' },
      });
      f.state.onEvent({ type: 'text_delta', sessionId: sid, delta: '已完成修改' });
      f.state.onEvent({ type: 'run_end', sessionId: sid, status: 'done', turnId: 'turn_3' });
      await tick();
      assert(doc.querySelector('.ai-edit'), '应渲染 Diff 卡片');

      // 4) /压缩上下文 保留匹配尾部 Diff 卡并渲染 .ai-compact-divider，同时严格保持 msgs.length
      f.state.compacts.length = 0;
      w.myIDE.ai.standard.compact = async (sessionId, opts) => {
        f.state.compacts.push({ sessionId, opts });
        return {
          ok: true,
          sessionId,
          compacted: true,
          beforeTokens: 24000,
          afterTokens: 4800,
          messages: [
            { role: 'user', content: '早期摘要内容' },
            { role: 'assistant', content: '已完成修改' },
          ],
        };
      };
      input.value = '/压缩上下文';
      input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await until(() => f.state.compacts.length === 1);
      await tick();
      assert.equal(w.__testGetMsgs().length, 2);
      assert(doc.querySelector('.ai-compact-divider'), '压缩后首条摘要应渲染 .ai-compact-divider');
      assert(doc.querySelector('.ai-edit'), '压缩后匹配到的尾部消息应保留原有 Diff 卡片');

      // 5) 删除正在运行的会话：立即中止且延迟 run_end 不复活本地历史
      input.value = '启动长任务等待删除';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 4);
      f.state.onEvent({ type: 'run_start', sessionId: sid, runId: 'run_4', turnId: 'turn_4' });

      doc.getElementById('panel-sessions')?.classList.remove('hidden');
      w.AiPanel.syncSessionSidebar(true);
      await tick();
      const targetRow = doc.querySelector('.ai-hist-row');
      assert(targetRow, '历史栏应存在当前会话行');
      const scope = 'myide-ai-sessions:' + f.projectRoot;
      const beforeDel = JSON.parse(w.localStorage.getItem(scope) || '[]');
      assert.equal(beforeDel.length, 1);

      const triggerRow = targetRow.querySelector('.ai-hist-open') || targetRow;
      triggerRow.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
      await tick();
      const menuDel = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => /删除/.test(el.textContent));
      assert(menuDel, '右键菜单应含删除项');
      menuDel.click();
      await until(() => f.state.aborts.includes(sid));
      // 模拟迟到 run_end：绝不能把已删会话写回 localStorage
      f.state.onEvent({ type: 'run_end', sessionId: sid, status: 'aborted', turnId: 'turn_4' });
      await tick();
      const afterDel = JSON.parse(w.localStorage.getItem(scope) || '[]');
      assert.equal(afterDel.some(x => x.id === sid), false, '删除正在运行的会话后不得被 run_end 复活');
    } finally {
      f.close();
    }
  });

  await test('8. 设置页：9 域工具包策略读写、未改权限不误覆盖与 MCP 透传 App.root + toggleExternal', async () => {
    const f = createPanelFixture();
    const w = f.w;
    const doc = w.document;
    const mcpCalls = { getConfig: [], saveConfig: [], toggleExternal: [] };
    w.myIDE.fs.pickFile = async () => '';
    w.myIDE.ai.permissions = async () => ({
      ok: true,
      root: f.projectRoot,
      config: { permWrite: 'deny', permRun: 'deny', codexPermission: 'full-access', antigravityPermission: 'ask', allowPaths: [], denyCmds: [] },
      permissions: {},
    });
    let extEnabled = true;
    w.myIDE.ai.standard.mcp = {
      getConfig: async root => {
        mcpCalls.getConfig.push(root);
        return {
          ok: true,
          config: { servers: [], disabledExternalIds: extEnabled ? [] : ['ext-1'] },
        };
      },
      saveConfig: async (cfg, root) => {
        mcpCalls.saveConfig.push({ cfg, root });
        return { ok: true, config: { servers: cfg.servers || [], disabledExternalIds: cfg.disabledExternalIds || [] } };
      },
      toggleExternal: async (id, enabled, root) => {
        mcpCalls.toggleExternal.push({ id, enabled, root });
        if (id === 'ext-1') extEnabled = !!enabled;
        return { ok: true, id, enabled: extEnabled };
      },
      connect: async () => ({ ok: true }),
      disconnect: async () => ({ ok: true }),
      status: async () => ({
        ok: true,
        servers: [{
          id: 'ext-1',
          name: 'Ext MCP',
          source: 'antigravity',
          readonly: true,
          enabled: extEnabled,
          status: extEnabled ? 'connected' : 'disconnected',
          toolsCount: extEnabled ? 2 : 0,
          transport: 'stdio',
        }],
      }),
    };
    w.myIDE.ai.standard.skills = { list: async () => ({ ok: true, skills: [], rules: [] }) };
    w.myIDE.ai.standard.memory = { list: async () => ({ ok: true, items: [] }) };
    w.eval(settingsSource);
    try {
      await w.AiPanel.setConfig({
        engine: 'standard',
        baseUrl: 'https://api.example.com/v1',
        model: 'deepseek-chat',
        permWrite: 'deny',
        permRun: 'deny',
        codexPermission: 'full-access',
      });
      w.Settings.open('ai');
      await until(() => mcpCalls.getConfig.length === 1);
      assert.equal(mcpCalls.getConfig[0], f.projectRoot, 'MCP getConfig 应透传 App.root');

      // 切换外部 MCP 优先调 toggleExternal 并透传 App.root
      await until(() => doc.querySelector('[data-mcp-id="ext-1"] [data-mcp-op="disable-external"]'));
      const toggleBtn = doc.querySelector('[data-mcp-id="ext-1"] [data-mcp-op="disable-external"]');
      assert(toggleBtn);
      toggleBtn.click();
      await until(() => mcpCalls.toggleExternal.length === 1);
      assert.deepEqual(mcpCalls.toggleExternal[0], { id: 'ext-1', enabled: false, root: f.projectRoot });

      // 验证 9 个工具包域开关并修改 git='readonly', browser='disabled'
      const tkSegs = doc.querySelectorAll('.ai-tk-seg');
      assert.equal(tkSegs.length, 9, '设置页应渲染 9 个工作台工具域策略行');
      doc.querySelector('[data-tk-domain="git"] button[data-tk-val="readonly"]').click();
      doc.querySelector('[data-tk-domain="browser"] button[data-tk-val="disabled"]').click();

      // 仅改 apiKey 且未改动权限下拉框时，保存不得覆盖现有权限或跨引擎权限
      f.state.permissionUpdates.length = 0;
      doc.getElementById('ai-cfg-key').value = 'sk-new-key';
      doc.getElementById('ai-cfg-save').click();
      await tick();

      const saved = w.AiPanel.getConfig();
      assert.equal(saved.toolkitPolicy.git, 'readonly');
      assert.equal(saved.toolkitPolicy.browser, 'disabled');
      assert.equal(saved.permWrite, 'deny');
      assert.equal(saved.codexPermission, 'full-access');
      assert.equal(f.state.permissionUpdates.length, 0, '未手动改动权限下拉框时不得向主进程写入新权限');

      // 重开设置页回显 toolkitPolicy
      w.Modal.hide();
      w.Settings.open('ai');
      assert.equal(doc.querySelector('[data-tk-domain="git"] button.is-active').dataset.tkVal, 'readonly');
      assert.equal(doc.querySelector('[data-tk-domain="browser"] button.is-active').dataset.tkVal, 'disabled');
    } finally {
      f.close();
    }
  });

  await test('9. 统一工作台扩展工具策略：跨标准助手/Codex/DSH显隐一致并同步过滤原生注入工具', async () => {
    const dom = new JSDOM(html, {
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      url: 'http://localhost',
    });
    const w = dom.window;
    const doc = w.document;
    const codexCalls = [];
    const dshCalls = [];
    w.App = {
      root: 'C:/work/kirakira-project',
      showAi() { doc.getElementById('ai-panel').classList.remove('hidden'); },
      refreshAll() {},
      getPageContext() { return { id: 'project', name: '项目', projectContext: true }; },
      getTool() { return 'project'; },
      showTool() {},
      hideSideTool() {},
    };
    w.Viewer = { activeTab: null };
    w.MI = { toast() {}, log() {}, copyText: async () => true };
    w.Settings = { open() {} };
    w.Modal = {
      stack: [],
      show(box) { this.stack.push(box); doc.getElementById('modal-mask').replaceChildren(box); doc.getElementById('modal-mask').classList.remove('hidden'); },
      hide() { const box = this.stack.pop(); box?.onModalHide?.(); doc.getElementById('modal-mask').replaceChildren(); doc.getElementById('modal-mask').classList.add('hidden'); },
      async confirm() { return true; },
    };
    w.Shortcuts = { cancelCapture() {}, onChanged: () => () => {} };
    w.myIDE = {
      fs: { readFile: async () => ({ error: 'ENOENT' }), readDir: async () => [], listAll: async () => ({ files: [] }), pickFile: async () => '' },
      ai: {
        permissions: async () => ({ ok: true, root: w.App.root, config: { permWrite: 'confirm', permRun: 'confirm' }, permissions: {} }),
        updatePermissions: async (_r, cfg) => ({ ok: true, root: w.App.root, config: cfg, permissions: {} }),
        clearSession: async () => ({ ok: true }),
        onPermissionsChanged() {},
        onStopped() {},
        onChunk() {},
        onDone() {},
        codexOptions: async (_cfg, _sid, tools) => { codexCalls.push(tools); return { ok: true, configOptions: [] }; },
        dshOptions: async (_cfg, _sid, tools) => { dshCalls.push(tools); return { ok: true, configOptions: [] }; },
        standard: { onEvent() { return () => {}; }, onInvokeTool() { return () => {}; }, models: async () => ({ ok: true, models: [] }) },
      },
    };
    try {
      for (const rel of ['ai-workbench-tools.js', 'ai-project-tools.js', 'ai-browser-tools.js', 'ai-ssh-tools.js', 'ai-launch-tools.js']) {
        w.eval(fs.readFileSync(path.join(__dirname, '../renderer', rel), 'utf8'));
      }
      w.eval(panelSource);
      w.eval(settingsSource);
      w.AiPanel.init();
      w.App.showAi();

      // 1) 设置页跨引擎显隐校验：standard / codex / codex-cli / dsh / dsh-cli 均可见，antigravity* 隐藏
      w.Settings.open('ai');
      const wrap = doc.getElementById('ai-cfg-toolkits-wrap');
      assert(wrap, '设置页应存在独立 #ai-cfg-toolkits-wrap 分组');
      const clickEngine = id => doc.querySelector(`.set-eng-pill[data-eng="${id}"]`).click();
      for (const eng of ['standard', 'codex', 'codex-cli', 'dsh', 'dsh-cli']) {
        clickEngine(eng);
        assert.equal(wrap.classList.contains('hidden'), false, `${eng} 下工作台扩展工具应可见`);
      }
      for (const eng of ['antigravity', 'antigravity-desktop']) {
        clickEngine(eng);
        assert.equal(wrap.classList.contains('hidden'), true, `${eng} 下工作台扩展工具应隐藏`);
      }

      // 切回 codex 并在设置页设置 browser=disabled, git=readonly 后保存
      clickEngine('codex');
      doc.querySelector('[data-tk-domain="browser"] button[data-tk-val="disabled"]').click();
      doc.querySelector('[data-tk-domain="git"] button[data-tk-val="readonly"]').click();
      doc.getElementById('ai-cfg-save').click();
      await until(() => codexCalls.length >= 1);

      const codexNames = codexCalls[codexCalls.length - 1].map(t => t.function.name);
      assert.equal(codexNames.some(n => n.startsWith('browser_')), false, 'Codex 不得注入已关闭的 browser_* 工具');
      assert.ok(codexNames.includes('git_state'), 'Codex 仅只读域应保留 git_state');
      assert.equal(codexNames.includes('git_control'), false, 'Codex 仅只读域不得注入 git_control');

      // 切到 DSH 验证同样受统一 toolkitPolicy 过滤
      await w.AiPanel.setConfig({ engine: 'dsh' });
      await until(() => dshCalls.length >= 1);
      const dshNames = dshCalls[dshCalls.length - 1].map(t => t.function.name);
      assert.equal(dshNames.some(n => n.startsWith('browser_')), false, 'DSH 不得注入已关闭的 browser_* 工具');
      assert.ok(dshNames.includes('git_state'), 'DSH 仅只读域应保留 git_state');
      assert.equal(dshNames.includes('git_control'), false, 'DSH 仅只读域不得注入 git_control');
    } finally {
      dom.window.close();
    }
  });

  await test('10. 普通助手跨项目会话栏展示（默认折叠+其他工作区）、大小写变体一致改名/删除与新对话标题', async () => {
    const f = createPanelFixture();
    const w = f.w;
    const doc = w.document;
    const otherRoot = 'D:/work/other-project';
    const otherRootVariant = 'd:\\work\\other-project';
    const thirdRoot = 'C:/work/third-project';
    const thirdRootVariant = 'c:\\work\\third-project';
    const legacyRoot = 'E:/old/legacy-project';
    const diskSessions = [
      {
        id: 's-other-disk',
        title: '另一个项目的历史问答',
        projectRoot: otherRoot,
        ts: Date.now() - 5000,
        msgs: [
          { role: 'user', content: '另一个项目的问题', _text: '另一个项目的问题' },
          { role: 'assistant', content: '另一个项目的答复' },
        ],
      },
    ];
    let savedOther = null;
    let deletedOther = null;
    w.App.getProjects = () => [{ path: f.projectRoot }, { path: otherRoot }, { path: thirdRoot }];
    w.myIDE.ai.standard.sessions = {
      list: async root => ({ ok: true, sessions: diskSessions.filter(s => s.projectRoot === root) }),
      listAll: async () => ({ ok: true, sessions: diskSessions.map(({ id, title, projectRoot, ts }) => ({ id, title, projectRoot, ts })) }),
      get: async (root, id) => ({ ok: true, session: diskSessions.find(s => s.projectRoot === root && s.id === id) || null }),
      save: async (root, data) => { savedOther = { root, data }; return { ok: true }; },
      delete: async (root, id) => { deletedOther = { root, id }; return { ok: true }; },
    };

    try {
      // 预置当前项目、已登记跨项目（含大小写变体键）及未登记旧历史目录
      w.localStorage.setItem('myide-ai-sessions:' + f.projectRoot, JSON.stringify([
        { id: 's-cur-1', title: '当前项目讨论', ts: Date.now() - 1000, msgs: [{ role: 'user', content: 'hi', _text: 'hi' }] },
      ]));
      w.localStorage.setItem('myide-ai-sessions:' + thirdRootVariant, JSON.stringify([
        { id: 's-third-1', title: '第三个项目草稿', ts: Date.now() - 2000, msgs: [{ role: 'user', content: 'three', _text: 'three' }] },
      ]));
      w.localStorage.setItem('myide-ai-sessions:' + legacyRoot, JSON.stringify([
        { id: 's-legacy-1', title: '未登记旧目录会话', ts: Date.now() - 9000, msgs: [{ role: 'user', content: 'old', _text: 'old' }] },
      ]));
      w.localStorage.setItem('myide-ai-sessions:' + otherRootVariant, JSON.stringify([
        { id: 's-other-local', title: '另一个项目本地变体', ts: Date.now() - 6000, msgs: [{ role: 'user', content: 'v', _text: 'v' }] },
      ]));

      doc.getElementById('panel-sessions')?.classList.remove('hidden');
      w.AiPanel.syncSessionSidebar(true);
      await until(() => doc.querySelectorAll('.ai-hist-row').length === 5);

      // 默认仅展开当前项目分组，其余非当前已登记分组默认折叠；未登记旧目录收进「其他工作区」
      const normPath = p => String(p || '').replace(/\\/g, '/').toLowerCase();
      const curGroup = [...doc.querySelectorAll('.ai-hist-group')].find(g => normPath(g.dataset.root) === normPath(f.projectRoot));
      const otherGroup = [...doc.querySelectorAll('.ai-hist-group')].find(g => normPath(g.dataset.root) === normPath(otherRoot));
      const thirdGroup = [...doc.querySelectorAll('.ai-hist-group')].find(g => normPath(g.dataset.root) === normPath(thirdRoot));
      const legacyGroup = [...doc.querySelectorAll('.ai-hist-group')].find(g => normPath(g.dataset.root) === normPath(legacyRoot));
      assert(curGroup && !curGroup.querySelector('.ai-hist-items').hidden, '当前项目分组应默认展开');
      assert(otherGroup && otherGroup.querySelector('.ai-hist-items').hidden, '非当前项目分组应默认折叠');
      assert(thirdGroup && thirdGroup.querySelector('.ai-hist-items').hidden, '第三个非当前项目分组应默认折叠');
      assert(legacyGroup && legacyGroup.hidden, '未登记旧目录应默认折叠进其他工作区');

      const otherToggleBtn = doc.querySelector('[data-hist-other]');
      assert(otherToggleBtn, '存在未登记旧目录时应显示其他工作区抽屉按钮');
      assert.equal(otherToggleBtn.getAttribute('aria-expanded'), 'false');
      otherToggleBtn.click();
      await tick();
      assert.equal(legacyGroup.hidden, false, '展开其他工作区后应显示旧目录分组');

      // 新建空白会话：标题应为「新对话」，绝不出现「（空对话）」
      doc.getElementById('ai-new').click();
      await tick();
      assert.equal(doc.getElementById('ai-current-session').textContent, '新对话');

      // 先展开目标分组，再点击跨项目磁盘会话；打开后目标分组应保持展开并加载正文
      otherGroup.querySelector('[data-hist-toggle]').click();
      await tick();
      assert.equal(otherGroup.querySelector('.ai-hist-items').hidden, false);
      const diskRow = doc.querySelector('.ai-hist-row[data-id="s-other-disk"]');
      assert(diskRow);
      diskRow.querySelector('.ai-hist-open').click();
      await until(() => doc.getElementById('ai-current-session').textContent === '另一个项目的历史问答');
      assert(doc.getElementById('ai-msgs').textContent.includes('另一个项目的答复'));
      const reopenedOtherGroup = [...doc.querySelectorAll('.ai-hist-group')].find(g => normPath(g.dataset.root) === normPath(otherRoot));
      assert.equal(reopenedOtherGroup.querySelector('.ai-hist-items').hidden, false, '跨项目打开会话后目标分组必须展开');

      // 跨项目会话重命名同步磁盘与变体缓存
      const renamedTitle = '已重命名的跨项目会话';
      const diskRowAgain = doc.querySelector('.ai-hist-row[data-id="s-other-disk"]');
      diskRowAgain.querySelector('.ai-hist-open').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
      await tick();
      const renItem = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => /重命名/.test(el.textContent));
      assert(renItem, '跨项目会话右键菜单应含重命名');
      renItem.click();
      await tick();
      const renInput = doc.querySelector('.ai-hist-edit, input.ai-hist-rename, .ai-hist-row input');
      if (renInput) {
        renInput.value = renamedTitle;
        renInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await until(() => savedOther?.data?.title === renamedTitle);
      }

      // 跨项目会话删除：大小写/斜杠不同变体键也必须一并清理，不能复活
      thirdGroup.querySelector('[data-hist-toggle]').click();
      await tick();
      const thirdRow = doc.querySelector('.ai-hist-row[data-id="s-third-1"]');
      assert(thirdRow);
      thirdRow.querySelector('.ai-hist-open').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
      await tick();
      const delItem = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => /删除/.test(el.textContent));
      assert(delItem, '普通助手跨项目会话应支持删除本地记录');
      delItem.click();
      await until(() => deletedOther?.id === 's-third-1');
      assert.equal(doc.querySelector('.ai-hist-row[data-id="s-third-1"]'), null);
      assert.deepEqual(JSON.parse(w.localStorage.getItem('myide-ai-sessions:' + thirdRootVariant)), [], '大小写变体 localStorage 键下的记录也必须清空');
    } finally {
      f.close();
    }
  });

  await test('11. 工作台只读工具不得误调 authorize 且保持 round=0，写工具正常授权与学习空间透传 studyRoot', async () => {
    const f = createPanelFixture();
    const w = f.w;
    const authCalls = [];
    const workbenchCalls = [];
    const projectCalls = [];
    const studyRoot = 'D:/document/学习';
    try {
      w.eval(fs.readFileSync(path.join(__dirname, '../renderer/ai-workbench-tools.js'), 'utf8'));
      w.eval(fs.readFileSync(path.join(__dirname, '../renderer/ai-project-tools.js'), 'utf8'));
      w.AiPanel.init();
      w.App.showAi();
      await w.AiPanel.setConfig({ engine: 'standard', baseUrl: 'https://api.example.com/v1', model: 'deepseek-chat' });

      // 切到学习空间（无 projectContext），验证 askWithStudyContext 保留 study 上下文附件并透传 studyRoot
      w.App.getPageContext = () => ({ id: 'project', name: '学习工作台', projectContext: false, spaceMode: 'study', studyActive: true });
      w.App.getStudyRoot = () => studyRoot;
      w.myIDE.ai.authorize = async (ctx, call) => {
        authCalls.push({ ctx, call });
        const hasEffect = w.AiWorkbenchTools?.has(call.name) && Boolean(w.AiWorkbenchTools.effect?.(call));
        if (!hasEffect) return { ok: false, error: '只读应用工具无需批准' };
        return { ok: true };
      };
      w.myIDE.ai.workbench = async (ctx, call) => { workbenchCalls.push({ ctx, call }); return { ok: true, tool: call.name, state: { ok: true } }; };
      w.myIDE.ai.project = async (ctx, call) => { projectCalls.push({ ctx, call }); return { ok: true, current: studyRoot, projects: [studyRoot] }; };

      w.AiPanel.askWithStudyContext({
        prompt: '基于字幕生成大纲',
        attachment: { path: 'study-context-v4.json', content: '{"video":"v4"}' },
        autoSend: true,
      });
      await until(() => f.state.runs.length === 1);
      assert.equal(f.state.runs[0].projectRoot, studyRoot, '学习空间应透传 studyRoot 作为 projectRoot');
      assert.equal(f.state.runs[0].spaceMode, 'study', '学习空间应向标准助手运行时透传 spaceMode=study');
      assert(f.state.runs[0].attachments.some(a => a.name === 'study-context-v4.json'), '学习上下文附件不得被 !usesProjectContext 过滤掉');

      const sid = f.state.runs[0].sessionId;
      const registeredCtx = { requestId: 'run_1', sessionId: sid, rootId: studyRoot, generation: 1, round: 0 };
      f.state.onEvent({ type: 'run_start', sessionId: sid, runId: 'run_1', turnId: 'turn_1' });
      f.state.onEvent({ type: 'round_start', sessionId: sid, round: 3 });

      for (const [idx, call] of [
        { name: 'study_state', args: {} },
        { name: 'ui_state', args: {} },
        { name: 'workbench_state', args: { module: 'project' } },
        { name: 'project_list', args: {} },
      ].entries()) {
        await f.state.onInvokeTool({
          invokeId: `inv_ro_${idx}`,
          sessionId: sid,
          runId: 'run_1',
          callId: `c_ro_${idx}`,
          name: call.name,
          args: call.args,
          projectRoot: studyRoot,
          authContext: registeredCtx,
        });
      }

      assert.equal(authCalls.length, 0, '只读工作台/项目工具绝不得触发 ai.authorize');
      assert.equal(workbenchCalls.length, 3);
      assert.equal(projectCalls.length, 1);
      assert.equal(workbenchCalls[0].ctx.round, 0, 'workbench 调用的 authContext.round 必须严格保持为 0');
      assert.equal(projectCalls[0].ctx.round, 0, 'project 调用的 authContext.round 必须严格保持为 0');
      assert.equal(f.state.toolResults.length, 4);
      for (const item of f.state.toolResults) {
        assert.equal(item.res.ok, true, `只读工具 ${item.invokeId} 应成功返回`);
        assert(!String(item.res.text || '').includes('只读应用工具无需批准'));
      }

      // 写/控工作台工具必须触发 authorize 且 authContext.round 保持 0
      await f.state.onInvokeTool({
        invokeId: 'inv_wr_1',
        sessionId: sid,
        runId: 'run_1',
        callId: 'c_wr_1',
        name: 'settings_write',
        args: { operation: 'open', page: 'ai' },
        projectRoot: studyRoot,
        authContext: registeredCtx,
      });
      assert.equal(authCalls.length, 1, '带副作用的工作台工具必须调用 ai.authorize');
      assert.equal(authCalls[0].ctx.round, 0, 'authContext.round 必须严格保持为 0，不能被 run.round=3 覆盖');
      assert.equal(workbenchCalls.length, 4);
      assert.equal(f.state.toolResults.at(-1).res.ok, true);

      f.state.onEvent({ type: 'run_end', sessionId: sid, status: 'done', turnId: 'turn_1' });
      await tick();
    } finally {
      f.close();
    }
  });

  await test('12. 跨项目普通助手会话保留原项目 projectRoot 且只读工作台工具正常返回真实数据', async () => {
    const f = createPanelFixture();
    const w = f.w;
    const doc = w.document;
    const otherRoot = 'D:/work/other-ide';
    const authCalls = [];
    const diskSessions = [
      {
        id: 's-other-cross',
        title: '你好',
        projectRoot: otherRoot,
        ts: Date.now() - 2000,
        msgs: [
          { role: 'user', content: '你好', _text: '你好' },
          { role: 'assistant', content: '你好，当前项目是 other-ide。' },
        ],
      },
    ];
    try {
      w.eval(fs.readFileSync(path.join(__dirname, '../renderer/ai-workbench-tools.js'), 'utf8'));
      w.eval(fs.readFileSync(path.join(__dirname, '../renderer/ai-project-tools.js'), 'utf8'));
      w.AiPanel.init();
      w.App.showAi();
      await w.AiPanel.setConfig({ engine: 'standard', baseUrl: 'https://api.example.com/v1', model: 'deepseek-chat' });

      w.myIDE.ai.standard.sessions = {
        list: async root => ({ ok: true, sessions: diskSessions.filter(s => s.projectRoot === root) }),
        listAll: async () => ({ ok: true, sessions: diskSessions.map(({ id, title, projectRoot, ts }) => ({ id, title, projectRoot, ts })) }),
        get: async (root, id) => ({ ok: true, session: diskSessions.find(s => s.projectRoot === root && s.id === id) || null }),
        save: async () => ({ ok: true }),
        delete: async () => ({ ok: true }),
      };
      w.myIDE.ai.authorize = async (ctx, call) => {
        authCalls.push({ ctx, call });
        return { ok: false, error: '只读应用工具无需批准' };
      };
      w.myIDE.ai.project = async (_ctx, call) => ({ ok: true, tool: call.name, current: f.projectRoot, projects: [f.projectRoot, otherRoot] });
      w.myIDE.ai.workbench = async (_ctx, call) => ({ ok: true, tool: call.name, module: call.args?.module || 'ui', root: otherRoot });

      doc.getElementById('panel-sessions')?.classList.remove('hidden');
      w.AiPanel.syncSessionSidebar(true);
      await until(() => doc.querySelector('.ai-hist-row[data-id="s-other-cross"]'));
      const crossGroup = doc.querySelector('.ai-hist-row[data-id="s-other-cross"]').closest('.ai-hist-group');
      crossGroup.querySelector('[data-hist-toggle]').click();
      await tick();
      doc.querySelector('.ai-hist-row[data-id="s-other-cross"] .ai-hist-open').click();
      await until(() => doc.getElementById('ai-current-session').textContent === '你好');

      doc.getElementById('ai-input').value = '查看项目并生成图片';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      assert.equal(f.state.runs[0].projectRoot, otherRoot, '跨项目普通助手会话必须透传原会话所属项目的 projectRoot');

      const sid = f.state.runs[0].sessionId;
      const registeredCtx = { requestId: 'run_cross', sessionId: sid, rootId: otherRoot, generation: 1, round: 0 };
      f.state.onEvent({ type: 'run_start', sessionId: sid, runId: 'run_cross', turnId: 'turn_cross' });
      for (const [idx, call] of [
        { name: 'project_list', args: {} },
        { name: 'ui_state', args: {} },
        { name: 'workbench_state', args: { module: 'project' } },
      ].entries()) {
        await f.state.onInvokeTool({
          invokeId: `inv_cross_${idx}`,
          sessionId: sid,
          runId: 'run_cross',
          callId: `c_cross_${idx}`,
          name: call.name,
          args: call.args,
          projectRoot: otherRoot,
          authContext: registeredCtx,
        });
      }

      assert.equal(authCalls.length, 0);
      assert.equal(f.state.toolResults.length, 3);
      const parsed0 = JSON.parse(f.state.toolResults[0].res.text);
      const parsed1 = JSON.parse(f.state.toolResults[1].res.text);
      const parsed2 = JSON.parse(f.state.toolResults[2].res.text);
      assert.equal(f.state.toolResults[0].res.ok, true);
      assert.deepEqual(parsed0.projects, [f.projectRoot, otherRoot]);
      assert.equal(f.state.toolResults[1].res.ok, true);
      assert.equal(parsed1.tool, 'ui_state');
      assert.equal(f.state.toolResults[2].res.ok, true);
      assert.equal(parsed2.module, 'project');

      f.state.onEvent({ type: 'run_end', sessionId: sid, status: 'done', turnId: 'turn_cross' });
      await tick();
    } finally {
      f.close();
    }
  });

  await test('13. 普通助手支持项目分组归档、单条会话归档与「查看已归档」切换及取消归档', async () => {
    const f = createPanelFixture();
    const w = f.w;
    const doc = w.document;
    const otherRoot = 'D:/work/archive-project';
    const savedDisk = [];
    const diskSessions = [
      {
        id: 's-arch-proj-1',
        title: '归档项目下的会话',
        projectRoot: otherRoot,
        ts: Date.now() - 3000,
        msgs: [{ role: 'user', content: 'q1', _text: 'q1' }],
      },
    ];
    w.App.getProjects = () => [{ path: f.projectRoot }, { path: otherRoot }];
    w.myIDE.ai.standard.sessions = {
      list: async root => ({ ok: true, sessions: diskSessions.filter(s => s.projectRoot === root) }),
      listAll: async () => ({ ok: true, sessions: diskSessions.map(({ id, title, projectRoot, ts, archived }) => ({ id, title, projectRoot, ts, archived })) }),
      get: async (root, id) => ({ ok: true, session: diskSessions.find(s => s.projectRoot === root && s.id === id) || null }),
      save: async (root, data) => { savedDisk.push({ root, id: data.id, archived: Boolean(data.archived) }); return { ok: true }; },
      delete: async () => ({ ok: true }),
    };

    try {
      w.localStorage.setItem('myide-ai-sessions:' + f.projectRoot, JSON.stringify([
        { id: 's-cur-keep', title: '保留在主列表的会话', ts: Date.now() - 1000, msgs: [{ role: 'user', content: 'keep', _text: 'keep' }] },
        { id: 's-cur-arch', title: '待归档的单条会话', ts: Date.now() - 2000, msgs: [{ role: 'user', content: 'arch', _text: 'arch' }] },
      ]));

      doc.getElementById('panel-sessions')?.classList.remove('hidden');
      w.AiPanel.syncSessionSidebar(true);
      await until(() => doc.querySelector('.ai-hist-row[data-id="s-arch-proj-1"]'));

      // 1) 右键项目分组头部，应包含「新建会话」「在资源管理器中显示」「归档」，点击归档后整个分组从主列表消失
      const normPath = p => String(p || '').replace(/\\/g, '/').toLowerCase();
      const projGroup = [...doc.querySelectorAll('.ai-hist-group')].find(g => normPath(g.dataset.root) === normPath(otherRoot));
      assert(projGroup);
      projGroup.querySelector('.ai-hist-group-head').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 12, clientY: 12 }));
      await tick();
      const headMenuItems = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].map(el => el.textContent.trim());
      assert(headMenuItems.includes('新建会话'));
      assert(headMenuItems.includes('在资源管理器中显示'));
      assert(headMenuItems.includes('归档'));
      doc.querySelectorAll('#ctx-menu [role="menuitem"]').forEach(el => { if (el.textContent.trim() === '归档') el.click(); });
      await until(() => !doc.querySelector('.ai-hist-row[data-id="s-arch-proj-1"]'));

      // 2) 右键单条会话，点击「归档」后从主列表消失并落盘 archived: true
      const curArchRow = doc.querySelector('.ai-hist-row[data-id="s-cur-arch"]');
      assert(curArchRow);
      curArchRow.querySelector('.ai-hist-open').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 14, clientY: 14 }));
      await tick();
      const rowArchiveBtn = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => el.textContent.trim() === '归档');
      assert(rowArchiveBtn, '普通助手会话右键菜单应含归档');
      rowArchiveBtn.click();
      await until(() => savedDisk.some(x => x.id === 's-cur-arch' && x.archived === true));
      assert.equal(doc.querySelector('.ai-hist-row[data-id="s-cur-arch"]'), null);
      assert(doc.querySelector('.ai-hist-row[data-id="s-cur-keep"]'), '未归档会话应留在主列表');

      // 3) 点击右上角更多选项 -> 查看已归档：标题变为「已归档」，仅展示已归档项目分组与已归档会话
      doc.querySelector('[data-hist-options]').click();
      await tick();
      const viewArchBtn = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => /查看已归档/.test(el.textContent));
      assert(viewArchBtn, '普通助手会话列表选项应含查看已归档');
      viewArchBtn.click();
      await until(() => doc.querySelector('[data-hist-title]')?.textContent === '已归档');
      assert(doc.querySelector('.ai-hist-row[data-id="s-arch-proj-1"]'), '已归档视图应显示已归档项目下的会话');
      assert(doc.querySelector('.ai-hist-row[data-id="s-cur-arch"]'), '已归档视图应显示单条已归档会话');
      assert.equal(doc.querySelector('.ai-hist-row[data-id="s-cur-keep"]'), null, '未归档会话不应出现在已归档视图');

      // 4) 在已归档视图右键项目组与单条会话，点击「取消归档」，随后切回「返回会话列表」恢复正常显示
      const archProjGroup = [...doc.querySelectorAll('.ai-hist-group')].find(g => normPath(g.dataset.root) === normPath(otherRoot));
      archProjGroup.querySelector('.ai-hist-group-head').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 12, clientY: 12 }));
      await tick();
      const unarchProjBtn = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => el.textContent.trim() === '取消归档');
      assert(unarchProjBtn, '已归档项目分组右键应含取消归档');
      unarchProjBtn.click();
      await until(() => !doc.querySelector('.ai-hist-row[data-id="s-arch-proj-1"]'));

      doc.querySelector('.ai-hist-row[data-id="s-cur-arch"] .ai-hist-open').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 14, clientY: 14 }));
      await tick();
      const unarchRowBtn = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => el.textContent.trim() === '取消归档');
      assert(unarchRowBtn, '已归档会话右键应含取消归档');
      unarchRowBtn.click();
      await until(() => savedDisk.some(x => x.id === 's-cur-arch' && x.archived === false));

      doc.querySelector('[data-hist-options]').click();
      await tick();
      const backBtn = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => /返回会话列表/.test(el.textContent));
      assert(backBtn);
      backBtn.click();
      await until(() => doc.querySelector('[data-hist-title]')?.textContent === '会话');
      assert(doc.querySelector('.ai-hist-row[data-id="s-cur-arch"]'));
      assert(doc.querySelector('.ai-hist-row[data-id="s-arch-proj-1"]'));
    } finally {
      f.close();
    }
  });

  await test('14. 普通助手基础会话完整体验：置顶、分叉、折叠持久化、草稿保留、顶部改名、已归档禁发、跨项目批量删除与新建同步', async () => {
    const f = createPanelFixture();
    const w = f.w;
    const doc = w.document;
    const otherRoot = 'D:/work/exp-project';
    const savedDisk = [];
    const deletedDisk = [];
    const diskSessions = [
      {
        id: 's-other-1',
        title: '另一项目会话',
        projectRoot: otherRoot,
        ts: Date.now() - 5000,
        msgs: [{ role: 'user', content: 'other q', _text: 'other q' }],
      },
    ];
    const setupEnv = target => {
      target.App.getProjects = () => [{ path: f.projectRoot }, { path: otherRoot }];
      target.myIDE.ai.standard.sessions = {
        list: async root => ({ ok: true, sessions: diskSessions.filter(s => s.projectRoot === root) }),
        listAll: async () => ({ ok: true, sessions: diskSessions.map(({ id, title, projectRoot, ts, archived, pinned }) => ({ id, title, projectRoot, ts, archived, pinned })) }),
        get: async (root, id) => ({ ok: true, session: diskSessions.find(s => s.projectRoot === root && s.id === id) || null }),
        save: async (root, data) => { savedDisk.push({ root, id: data.id, archived: Boolean(data.archived), pinned: Boolean(data.pinned), title: data.title }); return { ok: true }; },
        delete: async (root, id) => { deletedDisk.push({ root, id }); return { ok: true }; },
      };
    };
    setupEnv(w);

    try {
      w.localStorage.setItem('myide-ai-sessions:' + f.projectRoot, JSON.stringify([
        { id: 's-cur-new', title: '较新普通会话', renamed: true, ts: Date.now() - 1000, msgs: [{ role: 'user', content: 'new q', _text: 'new q' }, { role: 'assistant', content: 'new a' }] },
        { id: 's-cur-old', title: '较早普通会话', renamed: true, ts: Date.now() - 4000, msgs: [{ role: 'user', content: 'old q', _text: 'old q' }, { role: 'assistant', content: 'old a' }] },
      ]));

      doc.getElementById('panel-sessions')?.classList.remove('hidden');
      w.AiPanel.syncSessionSidebar(true);
      await until(() => doc.querySelector('.ai-hist-row[data-id="s-other-1"]'));

      // 1) 置顶较早会话 -> 应排到较新会话之前、展示图钉，并持久化 pinned: true；取消置顶恢复原序
      const getCurRows = () => [...[...doc.querySelectorAll('.ai-hist-group')].find(g => g.dataset.root === f.projectRoot).querySelectorAll('.ai-hist-row')].map(r => r.dataset.id);
      const oldRow = doc.querySelector('.ai-hist-row[data-id="s-cur-old"]');
      oldRow.querySelector('.ai-hist-open').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
      await tick();
      const pinBtn = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => el.textContent.trim() === '置顶');
      assert(pinBtn, '普通助手会话右键应含置顶');
      pinBtn.click();
      await until(() => savedDisk.some(x => x.id === 's-cur-old' && x.pinned === true));
      assert.deepEqual(getCurRows(), ['s-cur-old', 's-cur-new'], '置顶会话应排在最前');
      assert(doc.querySelector('.ai-hist-row[data-id="s-cur-old"] .ai-hist-pin'), '置顶会话应渲染图钉');

      doc.querySelector('.ai-hist-row[data-id="s-cur-old"] .ai-hist-open').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
      await tick();
      [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => el.textContent.trim() === '取消置顶').click();
      await until(() => savedDisk.some(x => x.id === 's-cur-old' && x.pinned === false));
      assert.deepEqual(getCurRows(), ['s-cur-new', 's-cur-old'], '取消置顶后按时间恢复原顺序');

      // 2) 分叉会话 -> 生成「（分叉）」副本、保留原消息并自动打开
      doc.querySelector('.ai-hist-row[data-id="s-cur-old"] .ai-hist-open').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
      await tick();
      const forkBtn = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => el.textContent.trim() === '分叉会话');
      assert(forkBtn, '普通助手会话右键应含分叉会话');
      forkBtn.click();
      await until(() => doc.getElementById('ai-current-session').textContent === '较早普通会话（分叉）');
      assert(doc.getElementById('ai-msgs').textContent.includes('old a'), '分叉会话应完整继承原对话正文');

      // 3) 切换会话保留草稿，以及顶部 #ai-current-session 双击内联改名
      const forkId = w.AiPanel.aiState().current;
      doc.getElementById('ai-input').value = '分叉草稿未发送';
      doc.querySelector('.ai-hist-row[data-id="s-cur-new"] .ai-hist-open').click();
      await until(() => doc.getElementById('ai-current-session').textContent === '较新普通会话');
      assert.equal(doc.getElementById('ai-input').value, '', '切换到其他会话时不应混入原会话草稿');
      doc.getElementById('ai-input').value = '新会话草稿';
      doc.querySelector(`.ai-hist-row[data-id="${forkId}"] .ai-hist-open`).click();
      await until(() => doc.getElementById('ai-current-session').textContent === '较早普通会话（分叉）');
      assert.equal(doc.getElementById('ai-input').value, '分叉草稿未发送', '切回原会话应恢复草稿');

      const curTitleEl = doc.getElementById('ai-current-session');
      curTitleEl.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
      await tick();
      const topRenameInput = doc.getElementById('ai-session-name-input');
      assert(topRenameInput, '双击顶部会话标题应进入内联编辑');
      topRenameInput.value = '顶部改名后的分叉';
      topRenameInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await until(() => curTitleEl.textContent === '顶部改名后的分叉');

      // 4) 跨项目分组点击「+」新建会话：顶部立即同步显示「新对话」与目标项目名
      const otherGroup = [...doc.querySelectorAll('.ai-hist-group')].find(g => g.dataset.root.replace(/\\/g, '/').toLowerCase() === otherRoot.toLowerCase());
      otherGroup.querySelector('[data-hist-add-session]').click();
      await tick();
      assert.equal(doc.getElementById('ai-current-session').textContent, '新对话');
      assert(doc.getElementById('ai-session-origin').textContent.includes('exp-project'), '跨项目新建会话应同步更新顶部所属项目名');

      // 5) 在已归档会话下发送消息：拦截并提示「请先取消归档再发送」
      doc.querySelector('.ai-hist-row[data-id="s-cur-new"] .ai-hist-open').click();
      await until(() => doc.getElementById('ai-current-session').textContent === '较新普通会话');
      doc.querySelector('.ai-hist-row[data-id="s-cur-new"] .ai-hist-open').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
      await tick();
      [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => el.textContent.trim() === '归档').click();
      await until(() => savedDisk.some(x => x.id === 's-cur-new' && x.archived === true));
      await w.AiPanel.setConfig({ baseUrl: 'https://api.example.com/v1', model: 'deepseek-chat' });
      doc.getElementById('ai-input').value = '尝试在已归档会话发送';
      doc.getElementById('ai-send').click();
      await tick();
      assert(f.state.toasts.some(t => t.type === 'err' && t.message.includes('请先取消归档再发送')), '已归档会话禁止发送并弹出提示');
      assert.equal(f.state.runs.length, 0);

      // 6) 跨项目多选批量置顶与批量删除（验证跨项目目标也会被删除）
      const otherGroupAfter = [...doc.querySelectorAll('.ai-hist-group')].find(g => g.dataset.root.replace(/\\/g, '/').toLowerCase() === otherRoot.toLowerCase());
      if (otherGroupAfter.querySelector('.ai-hist-items').hidden) {
        otherGroupAfter.querySelector('[data-hist-toggle]').click();
        await tick();
      }
      doc.querySelector(`.ai-hist-row[data-id="${forkId}"] .ai-hist-open`).click();
      await until(() => doc.querySelector(`.ai-hist-row[data-id="${forkId}"]`)?.hasAttribute('aria-current'));
      doc.querySelector('.ai-hist-row[data-id="s-other-1"] .ai-hist-open').dispatchEvent(new w.MouseEvent('click', { bubbles: true, ctrlKey: true }));
      await tick();

      // 先批量置顶两条跨项目选中会话
      doc.querySelector('.ai-hist-row[data-id="s-other-1"] .ai-hist-open').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
      await tick();
      const batchMenuTexts = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].map(el => el.textContent.trim());
      assert(batchMenuTexts.some(t => /^置顶/.test(t)), '多选菜单应包含批量置顶');
      assert(batchMenuTexts.some(t => /^归档/.test(t)), '多选菜单应包含批量归档');
      assert(batchMenuTexts.some(t => /删除本地记录/.test(t)), '多选菜单应包含批量删除本地记录');
      const batchPinBtn = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => /^置顶/.test(el.textContent.trim()));
      batchPinBtn.click();
      await until(() => savedDisk.some(x => x.id === forkId && x.pinned === true) && savedDisk.some(x => x.id === 's-other-1' && x.pinned === true));

      // 重新多选两条并执行批量删除
      doc.querySelector(`.ai-hist-row[data-id="${forkId}"] .ai-hist-open`).click();
      await until(() => doc.querySelector(`.ai-hist-row[data-id="${forkId}"]`)?.hasAttribute('aria-current'));
      doc.querySelector('.ai-hist-row[data-id="s-other-1"] .ai-hist-open').dispatchEvent(new w.MouseEvent('click', { bubbles: true, ctrlKey: true }));
      await tick();
      doc.querySelector('.ai-hist-row[data-id="s-other-1"] .ai-hist-open').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
      await tick();
      const batchDelBtn = [...doc.querySelectorAll('#ctx-menu [role="menuitem"]')].find(el => /删除本地记录/.test(el.textContent));
      assert(batchDelBtn, '多选菜单应包含批量删除本地记录');
      batchDelBtn.click();
      await until(() => deletedDisk.some(x => x.id === 's-other-1') && deletedDisk.some(x => x.id === forkId));
      assert.equal(doc.querySelector('.ai-hist-row[data-id="s-other-1"]'), null, '跨项目会话应随批量删除一并清除');

      // 7) 折叠当前项目分组 -> 持久化到 localStorage，在新建实例中恢复时保持折叠
      const curGroupToFold = [...doc.querySelectorAll('.ai-hist-group')].find(g => g.dataset.root === f.projectRoot);
      curGroupToFold.querySelector('[data-hist-toggle]').click();
      await tick();
      const savedExp = JSON.parse(w.localStorage.getItem('myide-standard-sidebar-expansion') || '{}');
      assert.equal(savedExp[f.projectRoot.toLowerCase()], false, '手动折叠当前项目分组应持久化状态');

      const expRaw = w.localStorage.getItem('myide-standard-sidebar-expansion');
      const sessRaw = w.localStorage.getItem('myide-ai-sessions:' + f.projectRoot);
      const f2 = createPanelFixture({}, (w2, root2) => {
        w2.localStorage.setItem('myide-standard-sidebar-expansion', expRaw);
        w2.localStorage.setItem('myide-ai-sessions:' + root2, sessRaw);
      });
      try {
        setupEnv(f2.w);
        f2.w.document.getElementById('panel-sessions')?.classList.remove('hidden');
        f2.w.AiPanel.syncSessionSidebar(true);
        await until(() => f2.w.document.querySelector('.ai-hist-row[data-id="s-cur-old"]'));
        const curGroup2 = [...f2.w.document.querySelectorAll('.ai-hist-group')].find(g => g.dataset.root === f2.projectRoot);
        assert.equal(curGroup2.querySelector('.ai-hist-items').hidden, true, '重启恢复后应保留上次手动折叠状态');
      } finally {
        f2.close();
      }
    } finally {
      f.close();
    }
  });

  await test('15. 普通助手运行中：待发队列展示编辑/插入/撤回，已插入指令展示「下一步」并支持撤回与注入消失', async () => {
    const f = createPanelFixture();
    try {
      await f.w.AiPanel.setConfig({ baseUrl: 'https://api.example.com/v1', model: 'deepseek-chat' });
      const doc = f.w.document;
      const input = doc.getElementById('ai-input');
      input.value = '开始长任务';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      const sid = f.state.runs[0].sessionId;
      const tid = f.state.runs[0].turnId;
      f.state.onEvent({ type: 'run_start', sessionId: sid, runId: 'run_q', turnId: tid });
      await tick();

      // 1) 提交一条「排队」消息 -> 列表中显示 [下一轮] 及 编辑/插入/撤回 三个按钮
      input.value = '排队的第一件事';
      input.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      doc.getElementById('ai-queue-submit').click();
      await until(() => doc.querySelectorAll('#ai-input-queue .ai-queue-item').length === 1);
      let row = doc.querySelector('#ai-input-queue .ai-queue-item');
      assert.equal(row.querySelector('.ai-queue-mode').textContent, '下一轮');
      assert(row.querySelector('[data-queue-action="edit"]'), '排队项应有编辑按钮');
      assert(row.querySelector('[data-queue-action="steer"]'), '排队项应有插入按钮');
      assert(row.querySelector('[data-queue-action="remove"]'), '排队项应有撤回按钮');

      // 2) 点击队列项的「插入」按钮 -> 转为 [下一步] (is-steer)，不再重复显示「插入」按钮
      row.querySelector('[data-queue-action="steer"]').click();
      await until(() => row.querySelector('.ai-queue-mode')?.textContent === '下一步' || doc.querySelector('#ai-input-queue .ai-queue-mode.is-steer'));
      const steerRow = doc.querySelector('#ai-input-queue .ai-queue-item');
      assert.equal(steerRow.querySelector('.ai-queue-mode').textContent, '下一步');
      assert.equal(steerRow.querySelector('[data-queue-action="steer"]'), null);
      assert(steerRow.querySelector('[data-queue-action="edit"]'));
      assert(steerRow.querySelector('[data-queue-action="remove"]'));

      // 3) 底部 Ctrl+Enter / 「插入」按钮直接插入第二条，随后撤回第一条，注入后第二条消失
      input.value = '直接插入的要求';
      input.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      doc.getElementById('ai-steer-submit').click();
      await until(() => doc.querySelectorAll('#ai-input-queue .ai-queue-item').length === 2);

      const rows = [...doc.querySelectorAll('#ai-input-queue .ai-queue-item')];
      rows[0].querySelector('[data-queue-action="remove"]').click();
      await until(() => doc.querySelectorAll('#ai-input-queue .ai-queue-item').length === 1);
      const remainId = doc.querySelector('#ai-input-queue .ai-queue-item').dataset.queueId;
      assert.match(doc.querySelector('#ai-input-queue .ai-queue-text').textContent, /直接插入的要求/);

      f.state.onEvent({ type: 'steer_applied', sessionId: sid, steerId: remainId, text: '直接插入的要求', attachments: [] });
      await until(() => doc.getElementById('ai-input-queue').classList.contains('hidden'));
      f.state.onEvent({ type: 'run_end', sessionId: sid, turnId: tid, status: 'done', text: '全部完成' });
      await tick();
    } finally {
      f.close();
    }
  });

  await test('16. AI 回复中的行内文件路径与 HTTP(S) 网址自动转为可点击链接并跳转打开，且不误匹配模型名/命令/代码块', async () => {
    const f = createPanelFixture();
    const w = f.w;
    const doc = w.document;
    const opened = [];
    const revealedLines = [];
    const treeReveals = [];
    const locateCalls = [];
    const browserTabs = [];
    const shownTools = [];
    try {
      w.marked = {
        parse(md) {
          const escHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          let out = escHtml(md);
          out = out.replace(/```[\s\S]*?```/g, block => {
            const inner = block.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '');
            return '<pre><code>' + inner + '</code></pre>';
          });
          out = out.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, label, href) => `<a class="md-explicit-link" href="${href}">${label}</a>`);
          out = out.replace(/`([^`\n]+)`/g, (_m, c) => '<code>' + c + '</code>');
          return '<div>' + out + '</div>';
        },
      };
      w.DocumentPaths = { key: p => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() };
      w.App.knownProjects = () => [f.projectRoot];
      w.App.getSpaceMode = () => 'dev';
      w.App.showTool = (tool, opts) => { shownTools.push({ tool, opts }); };
      w.BrowserPanel = {
        newTab(url) { browserTabs.push(url); },
      };
      w.Viewer = {
        activeTab: null,
        async openFile(p) {
          opened.push(p);
          this.activeTab = { path: p };
          return { ok: true };
        },
        revealLine(line) {
          revealedLines.push(line);
        },
      };
      w.Tree = {
        async revealTarget(p) {
          treeReveals.push(p);
        },
      };
      w.myIDE.fs.locateFileProject = async (targetPath, roots) => {
        locateCalls.push({ targetPath, roots });
        return { ok: true, path: targetPath, root: f.projectRoot, directory: false };
      };

      const replyMd = [
        '- 产物路径：`generated-images/arisa-ichigaya.png`',
        '- 源码定位：`src/upstream.js:18` 与 `src/upstream.js:20-35`',
        '- 绝对路径：`C:\\work\\kirakira-project\\docs\\notes.md#L12`',
        '- 显式链接（仅文字含行号与裸 #行号）：[standard-agent-runtime.js:2600](file:///C:/work/kirakira-project/src/main/ai/standard-agent-runtime.js) 与 [runtime.js:392-405](src/main/ai/standard-agent-runtime.js#392)',
        '- 图标地址：`http://134.175.67.86/panel-static/icons/file-notes.svg` 与 `https://example.com/docs?tab=1#top`',
        '- 不应误匹配模型、命令与占位 URL：`hunyuan-image-v3.0`、`hy-image-3.5`、`window.myIDE.ai.run`、`npm run check:js`、`https://{host}/api`、`javascript:alert(1)`',
        '```txt\ngenerated-images/in-codeblock.png\n```',
      ].join('\n');

      w.__testReplay([{ role: 'assistant', content: replyMd }]);
      await tick();

      const links = [...doc.querySelectorAll('.ai-assistant .ai-md a.ai-inline-file-link')];
      assert.equal(links.length, 6, '应将 4 个有效行内路径与 2 个 HTTP(S) 网址包裹为可点击链接');
      const linkTexts = links.map(a => a.textContent.trim());
      assert.deepEqual(linkTexts, [
        'generated-images/arisa-ichigaya.png',
        'src/upstream.js:18',
        'src/upstream.js:20-35',
        'C:\\work\\kirakira-project\\docs\\notes.md#L12',
        'http://134.175.67.86/panel-static/icons/file-notes.svg',
        'https://example.com/docs?tab=1#top',
      ]);

      // 确认不会误匹配模型名、JS 表达式、命令、占位 URL、危险协议与 <pre> 代码块内容
      for (const bad of ['hunyuan-image-v3.0', 'hy-image-3.5', 'window.myIDE.ai.run', 'npm run check:js', 'https://{host}/api', 'javascript:alert(1)', 'generated-images/in-codeblock.png']) {
        assert.equal(links.some(a => a.textContent.includes(bad)), false, `不应误转换 ${bad}`);
      }

      // 点击图片相对路径链接 -> 自动拼接项目根并打开
      links[0].dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
      await until(() => opened.length === 1);
      assert.equal(opened[0], f.projectRoot + '/generated-images/arisa-ichigaya.png');
      await until(() => treeReveals.length === 1);

      // 点击带行号路径 -> 打开文件并跳转到第 18 行
      links[1].dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
      await until(() => revealedLines.length === 1);
      assert.equal(opened[1], f.projectRoot + '/src/upstream.js');
      assert.equal(revealedLines[0], 18);

      // 点击带行范围路径 `src/upstream.js:20-35` -> 提取起始行 20 并跳转
      links[2].dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
      await until(() => revealedLines.length === 2);
      assert.equal(revealedLines[1], 20);

      // 点击 Windows 绝对路径 `C:\...\notes.md#L12` -> 打开并跳转到第 12 行
      links[3].dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
      await until(() => revealedLines.length === 3);
      assert.equal(opened[3], 'C:/work/kirakira-project/docs/notes.md');
      assert.equal(revealedLines[2], 12);

      // 点击行内代码 HTTP/HTTPS URL -> 在内置浏览器新标签打开并切换工具页
      links[4].dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
      await until(() => browserTabs.length === 1);
      assert.equal(browserTabs[0], 'http://134.175.67.86/panel-static/icons/file-notes.svg');
      assert.equal(shownTools.at(-1)?.tool, 'browser');

      links[5].dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
      await until(() => browserTabs.length === 2);
      assert.equal(browserTabs[1], 'https://example.com/docs?tab=1#top');

      // 点击「href 不带 #L、仅显示文本带 :2600」的 Markdown 链接 -> 从文本兜底提取行号 2600 并跳转
      const explicitLinks = [...doc.querySelectorAll('.ai-assistant .ai-md a.md-explicit-link')];
      assert.equal(explicitLinks.length, 2);
      explicitLinks[0].dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
      await until(() => revealedLines.length === 4);
      assert.equal(opened.at(-1), 'C:/work/kirakira-project/src/main/ai/standard-agent-runtime.js');
      assert.equal(revealedLines[3], 2600);

      // 点击 `#392`（无 L 前缀）的相对路径 Markdown 链接 -> 同样精确跳到第 392 行
      explicitLinks[1].dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
      await until(() => revealedLines.length === 5);
      assert.equal(opened.at(-1), f.projectRoot + '/src/main/ai/standard-agent-runtime.js');
      assert.equal(revealedLines[4], 392);
    } finally {
      f.close();
    }
  });

  await test('17. 切到学习目录/工程时切换到目标项目会话而不把旧项目运行中会话写入新项目', async () => {
    const f = createPanelFixture();
    const studyRoot = 'D:/document/学习';
    try {
      await f.w.AiPanel.setConfig({ baseUrl: 'https://api.example.com/v1', model: 'deepseek-chat' });
      const doc = f.w.document;
      const input = doc.getElementById('ai-input');

      // 1) 在原项目发一条运行中的任务
      input.value = '原项目运行中任务';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      const oldSid = f.state.runs[0].sessionId;
      const oldTid = f.state.runs[0].turnId;
      f.state.onEvent({ type: 'run_start', sessionId: oldSid, runId: 'run_old', turnId: oldTid });
      f.state.onEvent({ type: 'text_delta', sessionId: oldSid, delta: '原项目输出中' });
      await tick();

      // 2) 切到「学习」目录并通知 onEditorProjectChange({ followEditor: true })（模拟从开发切入学习空间）
      f.w.App.root = studyRoot;
      f.w.AiPanel.onPageChange();
      f.w.AiPanel.onEditorProjectChange({ followEditor: true });
      await tick();

      // 原任务应保持在后台不中断，且学习目录不能被污染成原项目会话
      assert.equal(f.state.aborts.length, 0, '切入学习空间不得中止原项目运行中任务');
      assert.equal(doc.querySelector('#ai-session-origin b')?.textContent, '学习');
      assert.equal(doc.querySelectorAll('#ai-msgs .ai-msg').length, 0, '切到学习目录后应展示学习项目自身空/历史会话，而非继续显示原项目对话');
      const leakedStudy = JSON.parse(f.w.localStorage.getItem('myide-ai-sessions:' + studyRoot) || '[]');
      assert.equal(leakedStudy.some(s => s.id === oldSid), false, '原项目会话绝不能被跨项目保存到学习目录下');

      // 3) 即使此前切开发工程时 pinned 了 conversationRoot，显式进入学习空间仍应 followEditor 切走
      f.w.AiPanel.beforeProjectChange('D:/other-dev');
      f.w.App.root = 'D:/other-dev';
      f.w.AiPanel.onEditorProjectChange();
      f.w.App.root = studyRoot;
      f.w.AiPanel.onEditorProjectChange({ followEditor: true });
      await tick();
      assert.equal(doc.querySelector('#ai-session-origin b')?.textContent, '学习');
    } finally {
      f.close();
    }
  });

  await test('18. 开发空间切换项目保持当前会话，仅学习与阅读空间切换并在返回开发后恢复锚点会话', async () => {
    const f = createPanelFixture();
    const devA = f.projectRoot;
    const devB = 'D:/dev-b';
    const devC = 'D:/dev-c';
    const study1 = 'D:/study-1';
    const study2 = 'D:/study-2';
    const libA = 'D:/lib-a';
    const libB = 'D:/lib-b';
    const savedDiskRoots = [];
    let spaceMode = 'dev';
    let shelfRoot = '';
    try {
      f.w.myIDE.ai.standard.sessions = {
        save: async (rootDir) => { savedDiskRoots.push(rootDir); return { ok: true }; },
        list: async () => ({ ok: true, sessions: [] }),
        listAll: async () => ({ ok: true, sessions: [] }),
        get: async () => ({ ok: false }),
      };
      f.w.App.getSpaceMode = () => spaceMode;
      f.w.App.getBookshelfRoot = () => shelfRoot;
      f.w.App.getPageContext = () => {
        if (spaceMode === 'bookshelf') {
          return { id: 'bookshelf', name: '书架', tool: 'bookshelf', projectContext: false, spaceMode: 'bookshelf', bookshelfActive: true };
        }
        return { id: 'project', name: '项目', tool: spaceMode === 'study' ? 'study' : 'project', projectContext: true };
      };
      await f.w.AiPanel.setConfig({ baseUrl: 'https://api.example.com/v1', model: 'deepseek-chat' });
      const doc = f.w.document;
      const input = doc.getElementById('ai-input');

      // 1) 在开发空间项目 A 发送一条消息并完成（形成 A 会话）
      input.value = '开发A的问题';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      const devASid = f.state.runs[0].sessionId;
      f.state.onEvent({ type: 'run_start', sessionId: devASid, runId: 'r_a', turnId: f.state.runs[0].turnId });
      f.state.onEvent({ type: 'text_delta', sessionId: devASid, delta: '开发A的回答' });
      f.state.onEvent({ type: 'run_end', sessionId: devASid, turnId: f.state.runs[0].turnId, status: 'done', text: '开发A的回答' });
      await tick();

      // 2) 开发空间内 A -> B -> C 切换具体项目：会话始终停留在 A
      f.w.AiPanel.beforeProjectChange(devB);
      f.w.App.root = devB;
      f.w.AiPanel.onEditorProjectChange();
      await tick();
      assert.equal(f.w.AiPanel.aiState().current, devASid);
      assert.equal(f.w.AiPanel.aiState().scope, 'myide-ai-sessions:' + devA);
      assert(doc.getElementById('ai-msgs').textContent.includes('开发A的回答'));

      f.w.AiPanel.beforeProjectChange(devC);
      f.w.App.root = devC;
      f.w.AiPanel.onEditorProjectChange();
      await tick();
      assert.equal(f.w.AiPanel.aiState().current, devASid);
      assert.equal(f.w.AiPanel.aiState().scope, 'myide-ai-sessions:' + devA);
      assert(doc.getElementById('ai-msgs').textContent.includes('开发A的回答'));

      // 3) 进入学习空间（study1 -> study2）：各自切换到对应学习目录会话
      spaceMode = 'study';
      f.w.App.root = study1;
      f.w.AiPanel.onEditorProjectChange({ followEditor: true });
      await tick();
      assert.equal(f.w.AiPanel.aiState().scope, 'myide-ai-sessions:' + study1);
      assert.equal(doc.querySelector('#ai-session-origin b')?.textContent, 'study-1');
      assert(!doc.getElementById('ai-msgs').textContent.includes('开发A的回答'));

      input.value = '学习1笔记';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 2);
      const study1Sid = f.state.runs[1].sessionId;
      f.state.onEvent({ type: 'run_start', sessionId: study1Sid, runId: 'r_s1', turnId: f.state.runs[1].turnId });
      f.state.onEvent({ type: 'text_delta', sessionId: study1Sid, delta: '学习1回答' });
      f.state.onEvent({ type: 'run_end', sessionId: study1Sid, turnId: f.state.runs[1].turnId, status: 'done', text: '学习1回答' });
      await tick();

      f.w.App.root = study2;
      f.w.AiPanel.onEditorProjectChange({ followEditor: true });
      await tick();
      assert.equal(f.w.AiPanel.aiState().scope, 'myide-ai-sessions:' + study2);
      assert.equal(doc.querySelector('#ai-session-origin b')?.textContent, 'study-2');

      // 4) 进入阅读空间：先测试未选书库时的独立 reader 会话（且不写虚假磁盘目录），再切 libA -> libB
      spaceMode = 'bookshelf';
      shelfRoot = '';
      f.w.App.root = devC;
      f.w.AiPanel.onEditorProjectChange({ followEditor: true });
      await tick();
      assert.equal(f.w.AiPanel.aiState().scope, 'myide-ai-sessions::reader:shelf:standard');
      assert.equal(doc.querySelector('#ai-session-origin b')?.textContent, '阅读空间');
      input.value = '空书库阅读提问';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 3);
      f.state.onEvent({ type: 'run_start', sessionId: f.state.runs[2].sessionId, runId: 'r_r0', turnId: f.state.runs[2].turnId });
      f.state.onEvent({ type: 'text_delta', sessionId: f.state.runs[2].sessionId, delta: '空书库回答' });
      f.state.onEvent({ type: 'run_end', sessionId: f.state.runs[2].sessionId, turnId: f.state.runs[2].turnId, status: 'done', text: '空书库回答' });
      await tick();
      assert.equal(savedDiskRoots.includes('reader'), false, '空书库不应将 "reader" 当作真实磁盘目录调用 sessions.save');

      shelfRoot = libA;
      f.w.AiPanel.onEditorProjectChange({ followEditor: true });
      await tick();
      assert.equal(f.w.AiPanel.aiState().scope, 'myide-ai-sessions:' + libA + ':reader:shelf:standard');
      assert.equal(doc.querySelector('#ai-session-origin b')?.textContent, 'lib-a');
      input.value = '书库A提问';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 4);
      f.state.onEvent({ type: 'run_start', sessionId: f.state.runs[3].sessionId, runId: 'r_la', turnId: f.state.runs[3].turnId });
      f.state.onEvent({ type: 'text_delta', sessionId: f.state.runs[3].sessionId, delta: '书库A回答' });
      f.state.onEvent({ type: 'run_end', sessionId: f.state.runs[3].sessionId, turnId: f.state.runs[3].turnId, status: 'done', text: '书库A回答' });
      await tick();

      shelfRoot = libB;
      f.w.AiPanel.onEditorProjectChange({ followEditor: true });
      await tick();
      assert.equal(f.w.AiPanel.aiState().scope, 'myide-ai-sessions:' + libB + ':reader:shelf:standard');
      assert.equal(doc.querySelector('#ai-session-origin b')?.textContent, 'lib-b');
      assert(!doc.getElementById('ai-msgs').textContent.includes('书库A回答'));

      // 5) 返回开发空间（此时编辑器仍在 devC）：应精确恢复离开前锚定的 devA 会话，并在之后切开发项目仍保持不切
      spaceMode = 'dev';
      f.w.App.root = devC;
      f.w.AiPanel.onEditorProjectChange();
      await tick();
      assert.equal(f.w.AiPanel.aiState().scope, 'myide-ai-sessions:' + devA);
      assert.equal(f.w.AiPanel.aiState().current, devASid);
      assert(doc.getElementById('ai-msgs').textContent.includes('开发A的回答'));

      f.w.AiPanel.beforeProjectChange('D:/dev-d');
      f.w.App.root = 'D:/dev-d';
      f.w.AiPanel.onEditorProjectChange();
      await tick();
      assert.equal(f.w.AiPanel.aiState().scope, 'myide-ai-sessions:' + devA);
      assert.equal(f.w.AiPanel.aiState().current, devASid);
    } finally {
      f.close();
    }
  });

  await test('19. 顶栏 #ai-history 极简弹层：无标题栏/横幅、空白草稿过滤与静默切全部、⋯菜单、状态点右置、折叠蓝点透出与键盘导航', async () => {
    const f = createPanelFixture();
    const studyRoot = 'D:/study-hist-space';
    const otherDevRoot = 'D:/other-dev-project';
    let spaceMode = 'study';
    try {
      f.w.App.getSpaceMode = () => spaceMode;
      f.w.App.getPageContext = () => ({ id: 'project', name: '项目', tool: 'study', projectContext: true });
      f.w.App.root = studyRoot;
      f.w.AiPanel.onEditorProjectChange({ followEditor: true });
      await tick();

      await f.w.AiPanel.setConfig({ baseUrl: 'https://api.example.com/v1', model: 'deepseek-chat' });
      const doc = f.w.document;
      const input = doc.getElementById('ai-input');

      // 在当前学习目录创建第 1 条会话
      input.value = '学习第一课笔记';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      const s1 = f.state.runs[0].sessionId;
      f.state.onEvent({ type: 'run_start', sessionId: s1, runId: 'r_h1', turnId: f.state.runs[0].turnId });
      f.state.onEvent({ type: 'text_delta', sessionId: s1, delta: '第一课回复正文' });
      f.state.onEvent({ type: 'run_end', sessionId: s1, turnId: f.state.runs[0].turnId, status: 'done', text: '第一课回复正文' });
      await tick();

      // 点顶部「+」新建并在同一学习目录创建第 2 条会话
      doc.getElementById('ai-new').click();
      await tick();
      input.value = '学习第二课问题';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 2);
      const s2 = f.state.runs[1].sessionId;
      f.state.onEvent({ type: 'run_start', sessionId: s2, runId: 'r_h2', turnId: f.state.runs[1].turnId });
      f.state.onEvent({ type: 'text_delta', sessionId: s2, delta: '第二课回复正文' });
      f.state.onEvent({ type: 'run_end', sessionId: s2, turnId: f.state.runs[1].turnId, status: 'done', text: '第二课回复正文' });
      await tick();

      // 再点顶部「+」留下一个未发消息、未落盘的空白草稿；此时无跨项目会话，应隐藏第 2 行与空白草稿
      doc.getElementById('ai-new').click();
      await tick();
      assert.equal(doc.getElementById('panel-sessions').classList.contains('hidden'), true);
      const histBtn = doc.getElementById('ai-history');
      assert(histBtn, 'AI 面板顶栏存在 #ai-history 按钮');
      histBtn.click();
      await tick();

      const pop = doc.querySelector('.ai-history-pop');
      assert(pop, '点击后弹出 .ai-history-pop');
      assert.equal(histBtn.getAttribute('aria-expanded'), 'true');
      assert.equal(doc.activeElement, pop.querySelector('.ai-history-pop-filter'), '打开弹层自动聚焦搜索框');
      assert.equal(pop.querySelector('.ai-history-pop-head'), null, '彻底移除独立标题栏');
      assert.equal(pop.querySelector('[data-history-new]'), null, '彻底移除弹层内 + 新建按钮');
      assert.equal(pop.querySelector('.ai-history-pop-quick-new'), null, '彻底移除虚线新建横幅');
      assert.equal(pop.querySelector('.ai-history-pop-subbar').hidden, true, '无跨项目且未进归档/批量时隐藏第 2 行');

      let rows = [...pop.querySelectorAll('.ai-history-pop-row')];
      assert.equal(rows.length, 2, '空白「新会话」草稿被过滤，不占列表行');

      // 注入 1 条跨工作区历史会话并重绘
      f.w.localStorage.setItem('myide-ai-sessions:' + otherDevRoot, JSON.stringify([{
        id: 's-other-1',
        title: '其他项目旧讨论',
        ts: Date.now() - 60000,
        msgs: [
          { role: 'user', content: '其他项目旧讨论', _text: '其他项目旧讨论' },
          { role: 'assistant', content: '其他项目回答内容' },
        ],
      }]));
      histBtn.click();
      await tick();
      histBtn.click();
      await tick();

      const popWithCross = doc.querySelector('.ai-history-pop');
      assert.equal(popWithCross.querySelector('.ai-history-pop-subbar').hidden, false, '存在跨项目会话时显示第 2 行');
      assert.equal(popWithCross.querySelector('[data-history-scope="current"]').textContent, '当前 (2)', '空白草稿不计入 当前 (N)');
      assert.equal(popWithCross.querySelector('[data-history-scope="all"]').textContent, '全部 (3)');

      // 搜索过滤并用键盘 ↑/↓/Enter 导航打开第 1 条会话（静默切换不弹成功 Toast）
      const filterInput = popWithCross.querySelector('.ai-history-pop-filter');
      filterInput.value = '第一课';
      filterInput.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      rows = [...popWithCross.querySelectorAll('.ai-history-pop-row')];
      assert.equal(rows.length, 1);

      const toastBeforeSwitch = f.state.toasts.length;
      popWithCross.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      assert(rows[0].classList.contains('is-kbd-focus'), 'ArrowDown 高亮选中行');
      popWithCross.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await until(() => f.w.AiPanel.aiState().current === s1);
      assert.equal(doc.querySelector('.ai-history-pop'), null, 'Enter 打开高亮项并自动关闭弹层');
      assert(doc.getElementById('ai-msgs').textContent.includes('第一课回复正文'));
      assert.equal(spaceMode, 'study', '原地切换会话后仍留在学习空间');
      assert.equal(f.state.toasts.length, toastBeforeSwitch, '常规切换会话静默不弹成功 Toast');

      // 在 s1 发起一轮后台运行，同时切到 s2，验证 running 状态点在右侧紧邻时间戳且标题左对齐
      input.value = '后台运行任务';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 3);
      const s1RunTurn = f.state.runs[2].turnId;
      f.state.onEvent({ type: 'run_start', sessionId: s1, runId: 'r_h3', turnId: s1RunTurn });
      await tick();

      histBtn.click();
      await tick();
      const popRun = doc.querySelector('.ai-history-pop');
      const rowS2Open = [...popRun.querySelectorAll('.ai-history-pop-row')].find(el => el.dataset.sessionId === s2);
      rowS2Open.querySelector('.ai-history-pop-open').click();
      await until(() => f.w.AiPanel.aiState().current === s2);

      // 打开弹层检验运行态蓝点位置与行菜单 ⋯ 单按钮
      histBtn.click();
      await tick();
      const pop2 = doc.querySelector('.ai-history-pop');
      const rowS1 = [...pop2.querySelectorAll('.ai-history-pop-row')].find(el => el.dataset.sessionId === s1);
      const rowS2 = [...pop2.querySelectorAll('.ai-history-pop-row')].find(el => el.dataset.sessionId === s2);
      assert.equal(rowS1.querySelectorAll('.ai-history-pop-act').length, 1, '行悬浮动作区只保留单一 ⋯ 按钮');
      const s1OpenChildren = [...rowS1.querySelector('.ai-history-pop-open').children];
      assert.equal(s1OpenChildren[0].classList.contains('ai-history-pop-title'), true, '标题位于行最左侧以保持笔直左对齐');
      const s1Meta = rowS1.querySelector('.ai-history-pop-meta');
      assert(s1Meta && s1OpenChildren.indexOf(s1Meta) > 0, '状态点与时间戳位于标题右侧');
      const metaParts = [...s1Meta.children];
      assert(metaParts[0].classList.contains('ai-history-pop-dot') && metaParts[0].classList.contains('running'), '运行蓝点紧邻时间戳左侧');
      assert(metaParts[1].classList.contains('ai-history-pop-ts'), '时间戳位于最右侧');

      // 后台完成 s1：应转为未读蓝点（unread）
      f.state.onEvent({ type: 'text_delta', sessionId: s1, delta: '后台回答完成' });
      f.state.onEvent({ type: 'run_end', sessionId: s1, turnId: s1RunTurn, status: 'done', text: '后台回答完成' });
      await tick();
      const rowS1Unread = [...pop2.querySelectorAll('.ai-history-pop-row')].find(el => el.dataset.sessionId === s1);
      assert(rowS1Unread.querySelector('.ai-history-pop-meta .ai-history-pop-dot.unread'), '后台完成未查看时右侧显示未读蓝点');

      // 测试 ↑/↓ 多行导航
      pop2.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      pop2.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      assert.equal(pop2.querySelectorAll('.ai-history-pop-row.is-kbd-focus').length, 1);
      const secondIdxRow = [...pop2.querySelectorAll('.ai-history-pop-row')][1];
      assert(secondIdxRow.classList.contains('is-kbd-focus'), 'ArrowDown 移动到第 2 行');
      pop2.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      assert([...pop2.querySelectorAll('.ai-history-pop-row')][0].classList.contains('is-kbd-focus'), 'ArrowUp 移回第 1 行');

      // 通过行 ⋯ 菜单测试置顶、原地重命名（含 Esc 取消重命名）、删除与轻撤销
      const rowS2Live = [...pop2.querySelectorAll('.ai-history-pop-row')].find(el => el.dataset.sessionId === s2);
      rowS2Live.querySelector('[data-pop-act="more"]').click();
      await tick();
      const ctxMenu = doc.getElementById('ctx-menu');
      assert.equal(ctxMenu.classList.contains('hidden'), false, '点击行 ⋯ 打开完整上下文菜单');
      assert(rowS2Live.classList.contains('is-menu-open'), '行菜单展开时标记 .is-menu-open');
      const menuLabels = [...ctxMenu.querySelectorAll('.ctx-label')].map(el => el.textContent);
      assert.deepEqual(menuLabels, ['打开会话', '置顶会话', '分叉会话', '重命名', '归档会话', '删除本地记录']);

      // Esc 逐层关闭第 1 层：只关闭行子菜单，不关闭弹层
      pop2.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(ctxMenu.classList.contains('hidden'), true, 'Esc 第 1 层仅关闭行子菜单');
      assert(doc.querySelector('.ai-history-pop'), '关闭子菜单后弹层仍保持打开');
      assert.equal(rowS2Live.classList.contains('is-menu-open'), false, '关闭菜单后移除 .is-menu-open');

      // 再打开行 ⋯ 菜单点击置顶，验证置顶细图标也在右侧紧邻时间戳
      rowS2Live.querySelector('[data-pop-act="more"]').click();
      await tick();
      ctxMenu.querySelector('[data-ctx-act="pin"]').click();
      await tick();
      const rowS2Pinned = [...pop2.querySelectorAll('.ai-history-pop-row')].find(el => el.dataset.sessionId === s2);
      assert(rowS2Pinned.classList.contains('is-pinned'), '置顶后标记 .is-pinned');
      assert.equal(rowS2Pinned.querySelector('.ai-history-pop-open').firstElementChild.classList.contains('ai-history-pop-title'), true, '置顶会话标题仍保持第一列左对齐');
      assert(rowS2Pinned.querySelector('.ai-history-pop-meta .ai-history-pop-pin-ic'), '置顶图标位于右侧 meta 区紧邻时间戳');

      // 行菜单 -> 重命名：先 Esc 取消，再提交保存
      rowS2Pinned.querySelector('[data-pop-act="more"]').click();
      await tick();
      ctxMenu.querySelector('[data-ctx-act="ren"]').click();
      let renameInput = pop2.querySelector('.ai-history-pop-rename');
      assert(renameInput, '点击重命名展开行内输入框');
      renameInput.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      assert.equal(pop2.querySelector('.ai-history-pop-rename'), null, 'Esc 退出行内重命名且保持弹层打开');
      assert(doc.querySelector('.ai-history-pop'), '退出行内重命名后弹层仍打开');

      const rowS2ForRename = [...pop2.querySelectorAll('.ai-history-pop-row')].find(el => el.dataset.sessionId === s2);
      rowS2ForRename.querySelector('[data-pop-act="more"]').click();
      await tick();
      ctxMenu.querySelector('[data-ctx-act="ren"]').click();
      renameInput = pop2.querySelector('.ai-history-pop-rename');
      renameInput.value = '第二课精讲-已改名';
      renameInput.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await until(() => [...doc.querySelectorAll('.ai-history-pop-title')].some(el => el.textContent === '第二课精讲-已改名'));

      // 行菜单 -> 删除本地记录 + 轻撤销还原
      const rowRenamed = [...pop2.querySelectorAll('.ai-history-pop-row')].find(el => el.dataset.sessionId === s2);
      rowRenamed.querySelector('[data-pop-act="more"]').click();
      await tick();
      ctxMenu.querySelector('[data-ctx-act="del"]').click();
      await tick();
      assert.equal(pop2.querySelectorAll('.ai-history-pop-row').length, 1, '删除后当前目录仅剩 1 条会话');
      let savedStudy = JSON.parse(f.w.localStorage.getItem('myide-ai-sessions:' + studyRoot) || '[]');
      assert.equal(savedStudy.some(x => x.id === s2), false);
      const undoBar = pop2.querySelector('.ai-history-pop-undo');
      assert.equal(undoBar.hidden, false, '删除后显示轻撤销条');
      undoBar.querySelector('[data-history-undo]').click();
      await tick();
      assert.equal(undoBar.hidden, true, '点击撤销后收起撤销条');
      assert.equal(pop2.querySelectorAll('.ai-history-pop-row').length, 2, '撤销后恢复已删除的会话');
      savedStudy = JSON.parse(f.w.localStorage.getItem('myide-ai-sessions:' + studyRoot) || '[]');
      assert.equal(savedStudy.some(x => x.id === s2), true);

      // 切换到「全部」视图：验证分组展示、展开时不亮组头蓝点、折叠后组头透出蓝点、右上角 ⋯ 菜单切平铺/批量/归档
      pop2.querySelector('[data-history-scope="all"]').click();
      await tick();
      const studyGroupKey = studyRoot.toLowerCase();
      let studyGroup = pop2.querySelector(`[data-pop-group="${studyGroupKey}"]`);
      assert(studyGroup, '全部视图默认按项目分组展示');
      assert.equal(studyGroup.querySelector('.ai-history-pop-dot'), null, '分组展开时组头不亮蓝点');
      studyGroup.click();
      await tick();
      studyGroup = pop2.querySelector(`[data-pop-group="${studyGroupKey}"]`);
      assert.equal(studyGroup.classList.contains('is-collapsed'), true, '支持点击项目分组折叠');
      assert(studyGroup.querySelector('.ai-history-pop-dot'), '分组折叠且组内含未读/运行会话时，组头透出蓝点');
      studyGroup.click();
      await tick();

      // 顶栏 ⋯ 菜单：切换按时间平铺 -> 再切回分组
      pop2.querySelector('[data-history-menu]').click();
      await tick();
      assert(ctxMenu.querySelector('[data-ctx-act="group"]'), '全部视图 ⋯ 菜单含按项目分组开关');
      ctxMenu.querySelector('[data-ctx-act="group"]').click();
      await tick();
      assert.equal(pop2.querySelectorAll('[data-pop-group]').length, 0, '取消分组后切为按时间平铺');
      assert(pop2.querySelector('.ai-history-pop-ws'), '平铺态跨项目行显示工作区短标');
      pop2.querySelector('[data-history-menu]').click();
      await tick();
      ctxMenu.querySelector('[data-ctx-act="group"]').click();
      await tick();
      assert(pop2.querySelectorAll('[data-pop-group]').length >= 1, '再次勾选恢复按项目分组');

      // 顶栏 ⋯ 菜单：进入批量管理 -> Esc 退出批量 -> 再进批量归档当前目录会话 -> 切换已归档视图
      pop2.querySelector('[data-history-scope="current"]').click();
      await tick();
      pop2.querySelector('[data-history-menu]').click();
      await tick();
      ctxMenu.querySelector('[data-ctx-act="batch"]').click();
      await tick();
      assert.equal(pop2.querySelector('.ai-history-pop-batch-bar').hidden, false, '进入批量管理后展示底部批量操作栏');
      assert(pop2.querySelector('[data-history-exit-batch]'), '第 2 行右侧出现批量中退出胶囊');

      pop2.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(pop2.querySelector('.ai-history-pop-batch-bar').hidden, true, 'Esc 在批量模式下仅退出批量管理');
      assert(doc.querySelector('.ai-history-pop'), '退出批量后弹层仍保持打开');

      pop2.querySelector('[data-history-menu]').click();
      await tick();
      ctxMenu.querySelector('[data-ctx-act="batch"]').click();
      await tick();
      pop2.querySelector('[data-batch-all]').click();
      await tick();
      await pop2.querySelector('[data-batch-archive]').click();
      await tick();
      pop2.querySelector('[data-batch-done]').click();
      await tick();

      // ⋯ 菜单切入已归档会话视图（此时保留着 s-other-1 活跃会话），查看后再退出已归档
      pop2.querySelector('[data-history-menu]').click();
      await tick();
      const archEntry = ctxMenu.querySelector('[data-ctx-act="archived"]');
      assert(archEntry, '⋯ 菜单包含已归档入口');
      archEntry.click();
      await tick();
      assert(pop2.querySelector('[data-history-exit-archive]'), '第 2 行右侧露出已归档退出胶囊');
      assert(pop2.querySelectorAll('.ai-history-pop-row').length >= 1, '已归档视图展示刚才归档的会话');

      // Esc 最终关闭弹层并恢复焦点到 #ai-history
      pop2.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(doc.querySelector('.ai-history-pop'), null, '无子状态时 Esc 关闭弹层');
      assert.equal(histBtn.getAttribute('aria-expanded'), 'false');

      // 当前目录真实会话为 0 且存在跨项目会话时：静默切到全部（无横幅），手动点 当前 (0) 显示空态与查看全部按钮
      f.w.App.root = 'D:/empty-study-folder';
      f.w.AiPanel.onEditorProjectChange({ followEditor: true });
      await tick();
      histBtn.click();
      await tick();
      const popEmpty = doc.querySelector('.ai-history-pop');
      assert.equal(popEmpty.querySelector('.ai-history-pop-quick-new'), null, '静默切到全部时不展示提示横幅');
      assert(popEmpty.querySelector('[data-history-scope="all"]').classList.contains('is-active'), '当前目录 0 条时静默切到全部');
      assert.equal(popEmpty.querySelector('[data-history-scope="current"]').textContent, '当前 (0)');

      popEmpty.querySelector('[data-history-scope="current"]').click();
      await tick();
      const switchAllBtn = popEmpty.querySelector('[data-history-switch-all]');
      assert(switchAllBtn, '手动点 当前 (0) 显示极简空态 + 查看全部轻按钮');
      switchAllBtn.click();
      await tick();
      assert(popEmpty.querySelector('[data-history-scope="all"]').classList.contains('is-active'), '点击查看全部按钮切回全部');
    } finally {
      f.close();
    }
  });

  await test('17. 普通助手待发队列支持「立即发送」：移出队列并中止当前轮，随后发出且保留输入框新草稿', async () => {
    const f = createPanelFixture();
    try {
      await f.w.AiPanel.setConfig({ baseUrl: 'https://api.example.com/v1', model: 'deepseek-chat' });
      const doc = f.w.document;
      const input = doc.getElementById('ai-input');
      input.value = '慢任务';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      const sid = f.state.runs[0].sessionId;
      const tid = f.state.runs[0].turnId;
      f.state.onEvent({ type: 'run_start', sessionId: sid, runId: 'run_sn', turnId: tid });
      await tick();

      // 排队一条待发消息
      input.value = '立即打断并追问';
      input.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      doc.getElementById('ai-queue-submit').click();
      await until(() => doc.querySelectorAll('#ai-input-queue .ai-queue-item').length === 1);
      const sendNowBtn = doc.querySelector('#ai-input-queue [data-queue-action="sendNow"]');
      assert(sendNowBtn && sendNowBtn.textContent.includes('立即发送'), '普通助手待发队列应显示立即发送按钮');
      assert(sendNowBtn.classList.contains('ai-queue-send-now'));

      // 用户在输入框里继续输入新草稿，然后点立即发送
      input.value = '输入框保留的新草稿';
      input.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      sendNowBtn.click();

      await until(() => f.state.dequeues.length === 1 && f.state.aborts.length === 1);
      // 模拟主进程中止后派发 run_end(aborted)
      f.state.onEvent({ type: 'run_end', sessionId: sid, turnId: tid, status: 'aborted' });
      await until(() => f.state.runs.length === 2);

      assert.equal(f.state.runs[1].prompt, '立即打断并追问');
      assert.equal(input.value, '输入框保留的新草稿');
      assert.equal(f.state.dequeues.length, 1);

      // 校验 Alt+Enter 也能直接触发 steer 插入
      const tid2 = f.state.runs[1].turnId;
      f.state.onEvent({ type: 'run_start', sessionId: sid, runId: 'run_sn2', turnId: tid2 });
      await tick();
      input.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true }));
      await until(() => f.state.steers.length === 1);
      assert.equal(f.state.steers[0].input.text, '输入框保留的新草稿');

      f.state.onEvent({ type: 'run_end', sessionId: sid, turnId: tid2, status: 'done', text: '完成' });
      await tick();
    } finally {
      f.close();
    }
  });

  await test('18. AiCodeBlocks 封装代码块头部/语言/复制(1.2s 已复制)/插入到编辑器，并跳过已封装块与 Mermaid', async () => {
    const codeBlocksSource = fs.readFileSync(path.join(__dirname, '../renderer/ai-code-blocks.js'), 'utf8');
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { runScripts: 'outside-only' });
    const w = dom.window;
    w.eval(codeBlocksSource);
    const root = w.document.getElementById('root');
    root.innerHTML = [
      '<pre><code class="language-javascript">const x = 1;</code></pre>',
      '<pre><code class="language-mermaid">flowchart LR\nA-->B</code></pre>',
    ].join('');

    const copied = [];
    const inserted = [];
    const toasts = [];
    const mountedMermaid = [];
    const opts = {
      copyText: async txt => { copied.push(txt); return true; },
      toast: (msg, type) => toasts.push({ msg, type }),
      insertIntoEditor: txt => inserted.push(txt),
      detectMermaid: pre => {
        const c = pre.querySelector('code');
        return c && c.classList.contains('language-mermaid') ? c.textContent : null;
      },
      mountMermaid: (pre, code, bar) => mountedMermaid.push({ pre, code, bar }),
    };

    w.AiCodeBlocks.decorate(root, opts);
    // 重复调用不应二次包裹
    w.AiCodeBlocks.decorate(root, opts);

    const blocks = root.querySelectorAll('.ai-code-block');
    assert.equal(blocks.length, 1, '普通代码块包裹 1 个，Mermaid 不包裹');
    const block = blocks[0];
    assert.equal(block.querySelector('.ai-code-lang').textContent, 'javascript');
    const copyBtn = block.querySelector('[data-action="copy"]');
    const insertBtn = block.querySelector('[data-action="insert"]');
    assert(copyBtn && insertBtn, '头部应包含复制与插入到编辑器按钮');
    assert.equal(copyBtn.getAttribute('type'), 'button');
    assert.equal(insertBtn.getAttribute('type'), 'button');
    assert.equal(mountedMermaid.length, 1, 'Mermaid 走 mountMermaid 回调');
    assert(mountedMermaid[0].bar.classList.contains('ai-code-acts'));

    // 插入到编辑器
    insertBtn.click();
    assert.deepEqual(inserted, ['const x = 1;']);

    // 复制并验证 1.2s 内显示「已复制」，超时恢复为「复制」
    copyBtn.click();
    await until(() => copyBtn.textContent === '已复制');
    assert.deepEqual(copied, ['const x = 1;']);
    assert(copyBtn.classList.contains('is-copied'));
    await new Promise(r => setTimeout(r, 1300));
    assert.equal(copyBtn.textContent, '复制');
    assert(!copyBtn.classList.contains('is-copied'));
    assert.equal(toasts.length, 0);

    // 验证复制失败时弹 toast 且不变为「已复制」
    root.insertAdjacentHTML('beforeend', '<pre><code>plain snippet</code></pre>');
    w.AiCodeBlocks.decorate(root, {
      ...opts,
      copyText: async () => { throw new Error('clipboard denied'); },
    });
    const plainBlock = root.querySelectorAll('.ai-code-block')[1];
    assert.equal(plainBlock.querySelector('.ai-code-lang').textContent, 'text');
    const plainCopy = plainBlock.querySelector('[data-action="copy"]');
    plainCopy.click();
    await until(() => toasts.length === 1);
    assert.equal(plainCopy.textContent, '复制');
    assert.equal(toasts[0].msg, '复制失败');
    assert.equal(toasts[0].type, 'err');

    dom.window.close();
  });

  await test('20. 助手回答底部常驻复制按钮：流式全文/重新生成同行/历史回放原文拷贝与已复制反馈', async () => {
    const f = createPanelFixture();
    const w = f.w;
    const doc = w.document;
    const copiedTexts = [];
    w.MI.copyText = async (txt) => {
      copiedTexts.push(txt);
      return true;
    };
    try {
      await w.AiPanel.setConfig({
        engine: 'standard',
        baseUrl: 'https://api.example.com/v1',
        model: 'deepseek-reasoner',
      });
      const input = doc.getElementById('ai-input');
      input.value = '帮我总结优化项';
      doc.getElementById('ai-send').click();
      await until(() => f.state.runs.length === 1);
      const sid = f.state.runs[0].sessionId;
      f.state.onEvent({ type: 'run_start', sessionId: sid, runId: 'run_copy_1', turnId: 't_copy_1' });
      f.state.onEvent({ type: 'text_delta', sessionId: sid, delta: '### 总结\n\n- **P0**：第一项\n' });
      f.state.onEvent({ type: 'text_delta', sessionId: sid, delta: '| 优先级 | 说明 |\n| --- | --- |\n| P0 | 完整原文 |\n' });
      await tick();

      const streamingRow = [...doc.querySelectorAll('.ai-msg.ai-assistant')].at(-1);
      assert(streamingRow, '流式回答应已创建助手消息行');
      assert.equal(streamingRow.classList.contains('is-streaming'), true, '流式期间应标记 is-streaming');

      f.state.onEvent({ type: 'run_end', sessionId: sid, status: 'done', turnId: 't_copy_1' });
      await tick();

      const doneRow = [...doc.querySelectorAll('.ai-msg.ai-assistant')].at(-1);
      assert.equal(doneRow.classList.contains('is-streaming'), false, '结束后应移除 is-streaming');
      assert.equal(doneRow.dataset.empty, '', '非空回答不应标记 data-empty=1');
      const acts = doneRow.querySelector('.ai-msg-acts');
      assert(acts, '助手回答应包含底部操作栏 .ai-msg-acts');
      const copyBtn = acts.querySelector('.ai-copy');
      assert(copyBtn, '操作栏应包含复制按钮 .ai-copy');
      assert.equal(copyBtn.getAttribute('type'), 'button');
      assert.equal(copyBtn.querySelector('.ai-copy-lbl')?.textContent, '复制');
      const regenBtn = acts.querySelector('.ai-regen');
      assert(regenBtn, '最后一轮重新生成按钮应合流进同一 .ai-msg-acts 行内');
      assert.equal(copyBtn.nextElementSibling, regenBtn, '复制按钮应在重新生成按钮左侧紧邻排列');

      copyBtn.click();
      await until(() => copiedTexts.length === 1 && copyBtn.classList.contains('is-copied'));
      assert.equal(
        copiedTexts[0],
        '### 总结\n\n- **P0**：第一项\n| 优先级 | 说明 |\n| --- | --- |\n| P0 | 完整原文 |\n',
        '点击复制应写入完整的最新 Markdown 原文而非初始空串',
      );
      assert.equal(copyBtn.querySelector('.ai-copy-lbl')?.textContent, '已复制');
      assert(copyBtn.classList.contains('is-copied') && copyBtn.classList.contains('mi-copied'));

      // 历史回放（含 _dshTimeline 文本段）同样具备可用 .ai-copy
      w.__testReplay([
        { role: 'user', content: '问题' },
        {
          role: 'assistant',
          content: '旧摘要',
          _dshTimeline: [{ kind: 'text', text: '**回放回答**：完整内容' }],
        },
      ]);
      const replayRow = [...doc.querySelectorAll('.ai-msg.ai-assistant')].find(r => r.textContent.includes('回放回答'));
      assert(replayRow, '历史回放应渲染 _dshTimeline 助手文本段');
      const replayCopy = replayRow.querySelector('.ai-msg-acts .ai-copy');
      assert(replayCopy, '历史回放回答底部应有 .ai-copy');
      replayCopy.click();
      await until(() => copiedTexts.length === 2);
      assert.equal(copiedTexts[1], '**回放回答**：完整内容');
    } finally {
      f.close();
    }
  });

  console.log(`ai-standard-ui: ${passed} 通过 / 0 失败`);
})().catch(err => {
  console.error(err.stack || err);
  process.exitCode = 1;
});
