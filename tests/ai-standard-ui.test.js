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

function createPanelFixture(extraFiles = {}) {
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

  await test('6. 普通助手运行中：待发队列展示编辑/插入/撤回，已插入指令展示「下一步」并支持撤回与注入消失', async () => {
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

  await test('7. 切到学习目录/工程时切换到目标项目会话而不把旧项目运行中会话写入新项目', async () => {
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

  await test('8. 开发空间切换项目保持当前会话，仅学习与阅读空间切换并在返回开发后恢复锚点会话', async () => {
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

      // 4) 进入阅读空间：先测试未选书库时的独立 :reader 会话（且不写虚假磁盘目录），再切 libA -> libB
      spaceMode = 'bookshelf';
      shelfRoot = '';
      f.w.App.root = devC;
      f.w.AiPanel.onEditorProjectChange({ followEditor: true });
      await tick();
      assert.equal(f.w.AiPanel.aiState().scope, 'myide-ai-sessions:reader');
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
      assert.equal(f.w.AiPanel.aiState().scope, 'myide-ai-sessions:' + libA);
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
      assert.equal(f.w.AiPanel.aiState().scope, 'myide-ai-sessions:' + libB);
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

  await test('9. 顶栏 #ai-history 下拉弹层支持在学习/全空间原地切换、搜索、新建、改名与删除历史会话', async () => {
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

      // 在其他工程预置 1 条跨工作区历史会话
      f.w.localStorage.setItem('myide-ai-sessions:' + otherDevRoot, JSON.stringify([{
        id: 's-other-1',
        title: '其他项目旧讨论',
        ts: Date.now() - 60000,
        msgs: [
          { role: 'user', content: '其他项目旧讨论', _text: '其他项目旧讨论' },
          { role: 'assistant', content: '其他项目回答内容' },
        ],
      }]));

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

      // 左侧 #panel-sessions 始终隐藏，直接点击右侧 AI 顶栏 #ai-history 打开弹层
      assert.equal(doc.getElementById('panel-sessions').classList.contains('hidden'), true);
      const histBtn = doc.getElementById('ai-history');
      assert(histBtn, 'AI 面板顶栏存在 #ai-history 按钮');
      histBtn.click();
      await tick();

      const pop = doc.querySelector('.ai-history-pop');
      assert(pop, '点击后弹出 .ai-history-pop');
      assert.equal(histBtn.getAttribute('aria-expanded'), 'true');
      let rows = [...pop.querySelectorAll('.ai-history-pop-row')];
      assert.equal(rows.length, 2, '默认仅列出当前学习目录的 2 条会话');
      assert.equal(pop.querySelector('.ai-history-pop-row.is-active')?.dataset.sessionId, s2);

      // 搜索过滤并点击第 1 条会话切换（同时自动关闭弹层，且停留在 study 空间）
      const filterInput = pop.querySelector('.ai-history-pop-filter');
      filterInput.value = '第一课';
      filterInput.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      rows = [...pop.querySelectorAll('.ai-history-pop-row')];
      assert.equal(rows.length, 1);
      rows[0].querySelector('.ai-history-pop-open').click();
      await until(() => f.w.AiPanel.aiState().current === s1);
      assert.equal(doc.querySelector('.ai-history-pop'), null, '点击切换后自动关闭弹层');
      assert(doc.getElementById('ai-msgs').textContent.includes('第一课回复正文'));
      assert.equal(spaceMode, 'study', '原地切换会话后仍留在学习空间');

      // 重新打开弹层：行内重命名 s2
      histBtn.click();
      await tick();
      const pop2 = doc.querySelector('.ai-history-pop');
      const rowS2 = [...pop2.querySelectorAll('.ai-history-pop-row')].find(el => el.dataset.sessionId === s2);
      rowS2.querySelector('[data-pop-act="ren"]').click();
      const renameInput = pop2.querySelector('.ai-history-pop-rename');
      assert(renameInput, '展开行内重命名输入框');
      renameInput.value = '第二课精讲-已改名';
      renameInput.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await until(() => [...doc.querySelectorAll('.ai-history-pop-title')].some(el => el.textContent === '第二课精讲-已改名'));

      // 行内删除已改名的 s2
      const rowRenamed = [...doc.querySelectorAll('.ai-history-pop-row')].find(el => el.dataset.sessionId === s2);
      rowRenamed.querySelector('[data-pop-act="del"]').click();
      await tick();
      assert.equal(doc.querySelectorAll('.ai-history-pop-row').length, 1, '删除后当前目录仅剩 1 条会话');
      const savedStudy = JSON.parse(f.w.localStorage.getItem('myide-ai-sessions:' + studyRoot) || '[]');
      assert.equal(savedStudy.some(x => x.id === s2), false);

      // 切换到「全部」标签并点击跨工程会话 s-other-1
      doc.querySelector('.ai-history-pop [data-history-scope="all"]').click();
      await tick();
      const rowOther = [...doc.querySelectorAll('.ai-history-pop-row')].find(el => el.dataset.sessionId === 's-other-1');
      assert(rowOther, '全部视图包含其他工作区会话');
      rowOther.querySelector('.ai-history-pop-open').click();
      await until(() => f.w.AiPanel.aiState().current === 's-other-1');
      assert(doc.getElementById('ai-msgs').textContent.includes('其他项目回答内容'));

      // 再次打开后点弹层「+ 新建」，开启新对话并关闭弹层；再开按 Escape 关闭
      histBtn.click();
      await tick();
      doc.querySelector('.ai-history-pop [data-history-new]').click();
      await tick();
      assert.equal(doc.querySelector('.ai-history-pop'), null);
      assert.notEqual(f.w.AiPanel.aiState().current, 's-other-1');

      histBtn.click();
      await tick();
      doc.querySelector('.ai-history-pop').dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assert.equal(doc.querySelector('.ai-history-pop'), null, 'Escape 关闭弹层');
      assert.equal(histBtn.getAttribute('aria-expanded'), 'false');
    } finally {
      f.close();
    }
  });

  console.log(`ai-standard-ui: ${passed} 通过 / 0 失败`);
})().catch(err => {
  console.error(err.stack || err);
  process.exitCode = 1;
});
