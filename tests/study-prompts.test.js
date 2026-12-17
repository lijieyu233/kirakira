// tests/study-prompts.test.js —— 学习台 AI 提示词可配置模块单元测试
// 运行：node tests/study-prompts.test.js
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');
const StudyPrompts = require('../renderer/study-prompts.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok', name);
  } catch (err) {
    failed++;
    console.error('  FAIL', name, '->', err && err.stack ? err.stack : err);
  }
}

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };
}

function installMockStorage() {
  const storage = createMemoryStorage();
  globalThis.localStorage = storage;
  return storage;
}

function createDomEnv(storage) {
  const dom = new JSDOM('<!DOCTYPE html><html><head></head><body><div id="modal-mask" class="hidden"></div></body></html>', {
    url: 'http://localhost/',
  });
  const mask = dom.window.document.getElementById('modal-mask');
  const modalStack = [];
  let showCount = 0;
  let hideCount = 0;
  const mockModal = {
    stack: modalStack,
    show(box) {
      showCount++;
      mask.classList.remove('hidden');
      box.classList.add('modal-panel');
      mask.appendChild(box);
      modalStack.push(box);
    },
    hide() {
      hideCount++;
      const top = modalStack.pop();
      if (top) top.remove();
      if (!modalStack.length) mask.classList.add('hidden');
      if (top && typeof top.onModalHide === 'function') top.onModalHide();
    },
    get counts() {
      return { showCount, hideCount };
    },
  };
  Object.defineProperty(dom.window, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  dom.window.Modal = mockModal;

  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: globalThis.localStorage,
    Event: globalThis.Event,
  };
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.localStorage = storage;
  globalThis.Event = dom.window.Event;

  return {
    dom,
    mockModal,
    restore() {
      if (prev.window === undefined) delete globalThis.window;
      else globalThis.window = prev.window;
      if (prev.document === undefined) delete globalThis.document;
      else globalThis.document = prev.document;
      if (prev.localStorage === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = prev.localStorage;
      if (prev.Event === undefined) delete globalThis.Event;
      else globalThis.Event = prev.Event;
      dom.window.close();
    },
  };
}

console.log('[study-prompts] 开始测试');

// ---------- 1. 默认 7 项模板与变量替换 ----------
const FULL_VARS = {
  title: '线性代数本质',
  time: '14:09',
  seek_anchor: '[V1 14:09](#study-seek=v1@849)',
  seek_hint: '`[mm:ss](#study-seek=秒数)`',
  frame_hint: '与附带的当前画面截图',
  notes_path: '`D:/study/notes.md`',
  transcript_path: '`D:/study/.myide/study/transcript-v1.json`',
  outline_path: '`D:/study/.myide/study/outline-v1.json`',
  outline_doc_path: '`D:/study/线性代数本质-大纲.md`',
  diagram_path: '`D:/study/linear-diagram.drawio`',
  demo_path: '`D:/study/linear-demo.html`',
  source: 'D:/videos/linear.mp4',
  video_id: 'v1',
};

test('内置 7 项默认提示词完整、顺序正确且深拷贝隔离', () => {
  installMockStorage();
  const defaults = StudyPrompts.getBuiltinDefaults();
  assert.deepEqual(Object.keys(defaults), ['explain', 'outline', 'summary', 'drawio', 'html', 'quiz', 'whisper']);
  assert.equal(defaults.explain.label, '问这一段');
  assert.equal(defaults.outline.label, '总结章节大纲（自动刷新）');
  assert.equal(defaults.summary.label, '一键总结写入笔记');
  assert.equal(defaults.drawio.label, '生成知识架构图 (.drawio)');
  assert.equal(defaults.html.label, '生成交互式演示 (.html)');
  assert.equal(defaults.quiz.label, '出自测思考题');
  assert.equal(defaults.whisper.label, '让 AI 调本地 Whisper 转写字幕');
  // 修改返回副本不应污染内置默认模板
  defaults.explain.template = '被篡改';
  assert.notEqual(StudyPrompts.getBuiltinDefaults().explain.template, '被篡改');
});

test('TEMPLATE_VARS 包含全部 13 个规定变量', () => {
  const keys = StudyPrompts.TEMPLATE_VARS.map((v) => v.key);
  assert.deepEqual(keys, [
    'title',
    'time',
    'seek_anchor',
    'seek_hint',
    'frame_hint',
    'notes_path',
    'transcript_path',
    'outline_path',
    'outline_doc_path',
    'diagram_path',
    'demo_path',
    'source',
    'video_id',
  ]);
});

test('默认 7 项结构化图表优先提示词渲染正确（含截帧/无截帧分支、保留 JSON/XML 协议字段）', () => {
  installMockStorage();

  const explainWithFrame = StudyPrompts.buildPrompt('explain', FULL_VARS);
  assert.ok(explainWithFrame.includes('「线性代数本质」'));
  assert.ok(explainWithFrame.includes('[V1 14:09](#study-seek=v1@849) 附近的字幕与附带的当前画面截图，以结构化、图表为主'));
  assert.ok(explainWithFrame.includes('Mermaid'));
  assert.ok(explainWithFrame.includes('Markdown 表格'));
  assert.ok(explainWithFrame.includes('双引号包裹'));
  assert.ok(explainWithFrame.includes('`[mm:ss](#study-seek=秒数)`'));

  const explainNoFrame = StudyPrompts.buildPrompt('explain', { ...FULL_VARS, frame_hint: '' });
  assert.ok(explainNoFrame.includes('[V1 14:09](#study-seek=v1@849) 附近的字幕，以结构化、图表为主'));
  assert.ok(!explainNoFrame.includes('画面截图'));

  const summary = StudyPrompts.buildPrompt('summary', FULL_VARS);
  assert.ok(summary.includes('「线性代数本质」'));
  assert.ok(summary.includes('`D:/study/notes.md`'));
  assert.ok(summary.includes('`D:/study/.myide/study/transcript-v1.json`'));
  assert.ok(summary.includes('`[mm:ss](#study-seek=秒数)`'));
  assert.ok(summary.includes('以图表为主'));
  assert.ok(summary.includes('Mermaid'));
  assert.ok(summary.includes('Markdown 表格'));
  assert.ok(summary.includes('双引号包裹'));

  const outline = StudyPrompts.buildPrompt('outline', FULL_VARS);
  assert.ok(outline.includes('`D:/study/.myide/study/transcript-v1.json`'));
  assert.ok(outline.includes('`D:/study/.myide/study/outline-v1.json`'));
  assert.ok(outline.includes('`D:/study/线性代数本质-大纲.md`'));
  assert.ok(outline.includes('study_open_artifact'));
  assert.ok(outline.includes('"generatedBy": "ai"'));
  assert.ok(outline.includes('"sections"'));
  assert.ok(outline.includes('Mermaid'));
  assert.ok(outline.includes('Markdown 章节速览表'));
  assert.ok(!outline.includes('4–10 个'));

  const drawio = StudyPrompts.buildPrompt('drawio', FULL_VARS);
  assert.ok(drawio.includes('「线性代数本质」'));
  assert.ok(drawio.includes('`D:/study/linear-diagram.drawio`'));
  assert.ok(drawio.includes('draw.io XML'));
  assert.ok(drawio.includes('Markdown 模块对照表'));

  const html = StudyPrompts.buildPrompt('html', FULL_VARS);
  assert.ok(html.includes('「线性代数本质」'));
  assert.ok(html.includes('14:09'));
  assert.ok(html.includes('`D:/study/linear-demo.html`'));
  assert.ok(html.includes('图表优先'));
  assert.ok(html.includes('SVG/Canvas'));

  const quiz = StudyPrompts.buildPrompt('quiz', FULL_VARS);
  assert.ok(quiz.includes('「线性代数本质」'));
  assert.ok(quiz.includes('14:09'));
  assert.ok(quiz.includes('`[mm:ss](#study-seek=秒数)`'));
  assert.ok(quiz.includes('先出题不剧透答案'));
  assert.ok(quiz.includes('Mermaid'));
  assert.ok(quiz.includes('Markdown 表格'));
  assert.ok(!quiz.includes('1 道'));
  assert.ok(!quiz.includes('费曼'));

  const whisper = StudyPrompts.buildPrompt('whisper', FULL_VARS);
  assert.ok(whisper.includes('`D:/videos/linear.mp4`'));
  assert.ok(whisper.includes('`D:/study/.myide/study/transcript-v1.json`'));
  assert.ok(whisper.includes('"cues"'));
  assert.ok(whisper.includes('Markdown 表格'));
});

test('renderTemplate 支持全部 13 变量、null/undefined 视为空串、未知变量原样保留', () => {
  const tpl =
    '{{title}}|{{time}}|{{seek_anchor}}|{{seek_hint}}|{{frame_hint}}|{{notes_path}}|{{transcript_path}}|{{outline_path}}|{{outline_doc_path}}|{{diagram_path}}|{{demo_path}}|{{source}}|{{video_id}}|{{unknown_var}}|{{null_var}}|{{undef_var}}';
  const rendered = StudyPrompts.renderTemplate(tpl, {
    ...FULL_VARS,
    null_var: null,
    undef_var: undefined,
  });
  assert.equal(
    rendered,
    '线性代数本质|14:09|[V1 14:09](#study-seek=v1@849)|`[mm:ss](#study-seek=秒数)`|与附带的当前画面截图|`D:/study/notes.md`|`D:/study/.myide/study/transcript-v1.json`|`D:/study/.myide/study/outline-v1.json`|`D:/study/线性代数本质-大纲.md`|`D:/study/linear-diagram.drawio`|`D:/study/linear-demo.html`|D:/videos/linear.mp4|v1|{{unknown_var}}||'
  );
  // 变量值含 $& / {{time}} 时不做二次替换
  assert.equal(
    StudyPrompts.renderTemplate('标题={{title}}', { title: '$& {{time}}' }),
    '标题=$& {{time}}'
  );
});

test('buildPrompt 支持 explicitCustomPrompt 直通、极简无变量模板与 title 回退 source', () => {
  installMockStorage();
  assert.equal(
    StudyPrompts.buildPrompt('explain', FULL_VARS, '这是用户直接手写的临时指令'),
    '这是用户直接手写的临时指令'
  );
  // 允许极简无变量自由发挥模板
  StudyPrompts.setOverride('explain', '讲一下');
  assert.equal(StudyPrompts.buildPrompt('explain', FULL_VARS), '讲一下');

  const fallbackTitle = StudyPrompts.buildPrompt('drawio', {
    title: '',
    source: 'https://www.bilibili.com/video/BV1test',
    diagram_path: '`out.drawio`',
  });
  assert.ok(fallbackTitle.includes('「https://www.bilibili.com/video/BV1test」'));
});

// ---------- 2. 持久化读写、autoSend、覆盖、重置与损坏 JSON 容错 ----------
test('setOverride / resetBuiltin / resetAll / autoSend 与 localStorage 持久化正常', () => {
  const storage = installMockStorage();

  // autoSend 默认为 true
  assert.equal(StudyPrompts.loadConfig().autoSend, true);
  assert.equal(StudyPrompts.getAutoSend(), true);

  StudyPrompts.setAutoSend(false);
  assert.equal(StudyPrompts.getAutoSend(), false);
  assert.equal(StudyPrompts.loadConfig().autoSend, false);

  StudyPrompts.setOverride('explain', '自定义讲解 {{title}} @ {{time}}');
  StudyPrompts.setOverride('quiz', '出 3 道硬核面试题：{{title}}');

  assert.equal(StudyPrompts.isOverridden('explain'), true);
  assert.equal(StudyPrompts.isOverridden('quiz'), true);
  assert.equal(StudyPrompts.isOverridden('html'), false);
  assert.equal(StudyPrompts.getTemplate('explain'), '自定义讲解 {{title}} @ {{time}}');
  assert.equal(StudyPrompts.buildPrompt('explain', FULL_VARS), '自定义讲解 线性代数本质 @ 14:09');

  // 核对底层持久化键与 JSON 结构
  const rawJson = storage.getItem(StudyPrompts.STORAGE_KEY);
  assert.ok(rawJson);
  const parsed = JSON.parse(rawJson);
  assert.equal(parsed.autoSend, false);
  assert.equal(parsed.overrides.explain, '自定义讲解 {{title}} @ {{time}}');
  assert.equal(parsed.overrides.quiz, '出 3 道硬核面试题：{{title}}');

  // 与默认完全一致时自动清理 override
  StudyPrompts.setOverride('explain', StudyPrompts.BUILTIN_PROMPTS.explain.template);
  assert.equal(StudyPrompts.isOverridden('explain'), false);

  // resetBuiltin 单独恢复
  StudyPrompts.resetBuiltin('quiz');
  assert.equal(StudyPrompts.isOverridden('quiz'), false);
  assert.equal(StudyPrompts.getTemplate('quiz'), StudyPrompts.BUILTIN_PROMPTS.quiz.template);

  // resetAll 清空内置覆盖，默认保留自定义指令与 autoSend
  StudyPrompts.setOverride('drawio', '只画流程图 {{diagram_path}}');
  StudyPrompts.setOverride('html', '只做暗黑演示 {{demo_path}}');
  const custom = StudyPrompts.addCustomPrompt({ label: '保留项', template: '保留' });
  StudyPrompts.resetAll();
  assert.deepEqual(StudyPrompts.loadConfig().overrides, {});
  assert.equal(StudyPrompts.listCustomPrompts().length, 1);
  assert.equal(StudyPrompts.listCustomPrompts()[0].id, custom.id);
  assert.equal(StudyPrompts.getAutoSend(), false);

  // resetAll({ includeCustom: true }) 全量复位
  StudyPrompts.resetAll({ includeCustom: true });
  assert.deepEqual(StudyPrompts.loadConfig(), { overrides: {}, custom: [], autoSend: true });

  // 未知内置 ID 不应崩溃或写入脏键
  assert.equal(StudyPrompts.setOverride('not_exist', 'abc'), null);
  assert.deepEqual(StudyPrompts.loadConfig().overrides, {});
});

test('localStorage 含损坏 JSON 或异常结构时安全容错不崩溃', () => {
  const storage = installMockStorage();

  storage.setItem(StudyPrompts.STORAGE_KEY, '{broken json!!!');
  assert.deepEqual(StudyPrompts.loadConfig(), { overrides: {}, custom: [], autoSend: true });

  storage.setItem(StudyPrompts.STORAGE_KEY, 'null');
  assert.deepEqual(StudyPrompts.loadConfig(), { overrides: {}, custom: [], autoSend: true });

  storage.setItem(StudyPrompts.STORAGE_KEY, '["not-an-object"]');
  assert.deepEqual(StudyPrompts.loadConfig(), { overrides: {}, custom: [], autoSend: true });

  storage.setItem(
    StudyPrompts.STORAGE_KEY,
    JSON.stringify({
      autoSend: 'not-a-bool',
      overrides: { explain: '合法覆盖', unknownKey: '应被过滤', quiz: 123, html: '   ' },
      custom: [
        null,
        { id: 'explain', label: '试图撞名内置', template: 'bad' },
        { id: 'c1', label: '正常项', template: '极简翻译' },
        { id: 'c1', label: '重复ID应忽略', template: 'dup' },
        { id: '', label: '空ID应忽略', template: 'empty' },
      ],
    })
  );
  const cfg = StudyPrompts.loadConfig();
  assert.equal(cfg.autoSend, true);
  assert.deepEqual(cfg.overrides, { explain: '合法覆盖' });
  assert.deepEqual(cfg.custom, [{ id: 'c1', label: '正常项', template: '极简翻译' }]);
});

// ---------- 3. 自定义提示词 CRUD 与渲染 ----------
test('自定义提示词增改查删与 buildPrompt(customId, vars) 渲染（含无变量极简模板）', () => {
  installMockStorage();

  const added = StudyPrompts.addCustomPrompt({
    label: '提炼面试考点',
    template: '请针对「{{title}}」（{{video_id}}）在 {{time}} 的内容整理面试高频追问并写入 {{notes_path}}。',
  });
  assert.ok(added.id && added.id.startsWith('custom-'));
  assert.equal(added.label, '提炼面试考点');
  assert.equal(StudyPrompts.listCustomPrompts().length, 1);

  assert.equal(
    StudyPrompts.buildPrompt(added.id, FULL_VARS),
    '请针对「线性代数本质」（v1）在 14:09 的内容整理面试高频追问并写入 `D:/study/notes.md`。'
  );

  // 更新为不含任何变量的极简模板
  const updated = StudyPrompts.updateCustomPrompt(added.id, {
    label: '一句话概括',
    template: '用一句话概括刚才的内容',
  });
  assert.equal(updated.label, '一句话概括');
  assert.equal(StudyPrompts.buildPrompt(added.id, FULL_VARS), '用一句话概括刚才的内容');

  assert.equal(StudyPrompts.updateCustomPrompt('missing-id', { label: 'x' }), null);
  assert.equal(StudyPrompts.removeCustomPrompt('missing-id'), false);

  assert.equal(StudyPrompts.removeCustomPrompt(added.id), true);
  assert.equal(StudyPrompts.listCustomPrompts().length, 0);

  // 删除后查未知 ID 兜底到 explain
  assert.equal(StudyPrompts.getTemplate(added.id), StudyPrompts.BUILTIN_PROMPTS.explain.template);
});

// ---------- 4. 弹窗配置器渲染与完整交互 ----------
test('弹窗渲染、切换条目、点击变量胶囊插入光标、发送方式切换、修改保存与取消、恢复默认、自定义增删', () => {
  const storage = installMockStorage();
  const env = createDomEnv(storage);
  try {
    let changedCalls = 0;
    let lastChangedCfg = null;
    const handle = StudyPrompts.openPromptManagerModal({
      onChanged(cfg) {
        changedCalls++;
        lastChangedCfg = cfg;
      },
    });
    assert.ok(handle && handle.box);
    assert.equal(env.mockModal.counts.showCount, 1);
    assert.equal(env.dom.window.document.querySelectorAll('#study-prompts-style').length, 1);

    const box = handle.box;
    const builtinBtns = box.querySelectorAll('.sp-item[data-prompt-group="builtin"]');
    assert.equal(builtinBtns.length, 7);

    const nameInput = box.querySelector('#sp-name-input');
    const tplInput = box.querySelector('#sp-tpl-input');
    const previewBox = box.querySelector('.sp-preview-box');
    const sendCheck = box.querySelector('#sp-manual-send-check');
    const resetBtn = box.querySelector('[data-action="reset-builtin"]');
    const deleteBtn = box.querySelector('[data-action="delete-custom"]');
    const cancelBtn = box.querySelector('[data-action="cancel"]');

    // 默认选中 explain，名称只读，恢复默认禁用，删除隐藏，先填输入框微调默认不勾选（autoSend=true）
    assert.equal(nameInput.value, '问这一段');
    assert.equal(nameInput.readOnly, true);
    assert.equal(resetBtn.hidden, false);
    assert.equal(resetBtn.disabled, true);
    assert.equal(deleteBtn.hidden, true);
    assert.equal(sendCheck.checked, false);
    assert.ok(previewBox.textContent.includes(StudyPrompts.SAMPLE_VARS.title));

    // 勾选「先填入输入框微调」后点取消，不应持久化
    sendCheck.checked = true;
    sendCheck.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));

    // 切换到 quiz
    box.querySelector('.sp-item[data-prompt-id="quiz"]').click();
    assert.equal(nameInput.value, '出自测思考题');
    assert.equal(tplInput.value, StudyPrompts.BUILTIN_PROMPTS.quiz.template);

    // 修改 quiz 模板并在指定光标位置点击变量胶囊 {{video_id}}
    tplInput.value = '前缀-后缀';
    tplInput.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
    tplInput.selectionStart = 3;
    tplInput.selectionEnd = 3;
    const vidChip = box.querySelector('.sp-var-chip[data-var-key="video_id"]');
    assert.ok(vidChip);
    vidChip.click();

    assert.equal(tplInput.value, '前缀-{{video_id}}后缀');
    assert.equal(tplInput.selectionStart, 3 + '{{video_id}}'.length);
    assert.equal(previewBox.textContent, '前缀-v1后缀');
    assert.equal(resetBtn.disabled, false);

    // 左侧列表应显示「已修改」小标记
    const quizItem = box.querySelector('.sp-item[data-prompt-id="quiz"]');
    assert.ok(quizItem.querySelector('.sp-badge-mod'));
    assert.equal(quizItem.querySelector('.sp-badge-mod').textContent, '已修改');

    // 先点取消：不应持久化也不触发 onChanged
    cancelBtn.click();
    assert.equal(env.mockModal.counts.hideCount, 1);
    assert.equal(changedCalls, 0);
    assert.equal(StudyPrompts.isOverridden('quiz'), false);
    assert.equal(StudyPrompts.getAutoSend(), true);

    // 再次打开弹窗：样式不重复注入；修改 quiz + 勾选先填输入框微调 并保存
    const handle2 = StudyPrompts.openPromptManagerModal({
      initialId: 'quiz',
      onChanged(cfg) {
        changedCalls++;
        lastChangedCfg = cfg;
      },
    });
    assert.equal(env.dom.window.document.querySelectorAll('#study-prompts-style').length, 1);
    const box2 = handle2.box;
    const tpl2 = box2.querySelector('#sp-tpl-input');
    tpl2.value = '新自测：{{title}} @ ';
    tpl2.selectionStart = tpl2.value.length;
    tpl2.selectionEnd = tpl2.value.length;
    box2.querySelector('.sp-var-chip[data-var-key="time"]').click();
    assert.equal(tpl2.value, '新自测：{{title}} @ {{time}}');

    const sendCheck2 = box2.querySelector('#sp-manual-send-check');
    sendCheck2.checked = true;
    sendCheck2.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));

    box2.querySelector('[data-action="save"]').click();
    assert.equal(changedCalls, 1);
    assert.equal(StudyPrompts.isOverridden('quiz'), true);
    assert.equal(StudyPrompts.getTemplate('quiz'), '新自测：{{title}} @ {{time}}');
    assert.equal(StudyPrompts.getAutoSend(), false);
    assert.equal(lastChangedCfg.autoSend, false);
    assert.equal(lastChangedCfg.overrides.quiz, '新自测：{{title}} @ {{time}}');

    // 再次打开：验证 sendCheck 已回显勾选、恢复默认 + 新增极简自定义指令 + 保存
    const handle3 = StudyPrompts.openPromptManagerModal({
      initialId: 'quiz',
      onChanged(cfg) {
        changedCalls++;
        lastChangedCfg = cfg;
      },
    });
    const box3 = handle3.box;
    assert.equal(box3.querySelector('#sp-manual-send-check').checked, true);
    assert.ok(box3.querySelector('.sp-item[data-prompt-id="quiz"] .sp-badge-mod'));
    box3.querySelector('[data-action="reset-builtin"]').click();
    assert.equal(box3.querySelector('.sp-item[data-prompt-id="quiz"] .sp-badge-mod'), null);
    assert.equal(box3.querySelector('#sp-tpl-input').value, StudyPrompts.BUILTIN_PROMPTS.quiz.template);

    // 新增自定义指令（不带变量也支持保存，且默认模板即结构化图表优先）
    box3.querySelector('[data-action="add-custom"]').click();
    const name3 = box3.querySelector('#sp-name-input');
    const tpl3 = box3.querySelector('#sp-tpl-input');
    assert.equal(name3.readOnly, false);
    assert.ok(tpl3.value.includes('Mermaid'), '新增自定义指令默认模板应包含 Mermaid 图表要求');
    assert.ok(tpl3.value.includes('对比表'), '新增自定义指令默认模板应包含结构化表格要求');
    assert.equal(box3.querySelector('[data-action="delete-custom"]').hidden, false);
    assert.equal(box3.querySelector('[data-action="reset-builtin"]').hidden, true);

    name3.value = '生成闪卡';
    name3.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
    tpl3.value = '为「{{title}}」制作闪卡并写入 ';
    tpl3.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
    tpl3.selectionStart = tpl3.value.length;
    tpl3.selectionEnd = tpl3.value.length;
    box3.querySelector('.sp-var-chip[data-var-key="notes_path"]').click();
    assert.equal(tpl3.value, '为「{{title}}」制作闪卡并写入 {{notes_path}}');

    // 取消勾选恢复自动发送
    const sendCheck3 = box3.querySelector('#sp-manual-send-check');
    sendCheck3.checked = false;
    sendCheck3.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));

    box3.querySelector('[data-action="save"]').click();
    assert.equal(changedCalls, 2);
    assert.equal(StudyPrompts.isOverridden('quiz'), false);
    assert.equal(StudyPrompts.getAutoSend(), true);
    const customs = StudyPrompts.listCustomPrompts();
    assert.equal(customs.length, 1);
    assert.equal(customs[0].label, '生成闪卡');
    assert.equal(
      StudyPrompts.buildPrompt(customs[0].id, FULL_VARS),
      '为「线性代数本质」制作闪卡并写入 `D:/study/notes.md`'
    );

    // 再次打开选中该自定义指令并删除保存
    const handle4 = StudyPrompts.openPromptManagerModal({
      initialId: customs[0].id,
      onChanged(cfg) {
        changedCalls++;
        lastChangedCfg = cfg;
      },
    });
    const box4 = handle4.box;
    assert.equal(box4.querySelector('#sp-name-input').value, '生成闪卡');
    box4.querySelector('[data-action="delete-custom"]').click();
    // 删除后自动切回内置首项
    assert.equal(box4.querySelector('#sp-name-input').readOnly, true);
    assert.equal(box4.querySelector('#sp-name-input').value, '问这一段');
    box4.querySelector('[data-action="save"]').click();

    assert.equal(changedCalls, 3);
    assert.equal(StudyPrompts.listCustomPrompts().length, 0);
  } finally {
    env.restore();
  }
});

console.log(`[study-prompts] 完成：${passed} 通过，${failed} 失败`);
if (failed > 0) process.exit(1);
