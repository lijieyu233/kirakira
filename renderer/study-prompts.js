// renderer/study-prompts.js —— 学习台 AI 提示词模板管理与原生配置弹窗
// 独立模块：挂载到 window.StudyPrompts，并兼容 CommonJS 以便 Node 单测直接导入。
(function (root) {
  'use strict';

  const STORAGE_KEY = 'myide-study-ai-prompts-v1';
  const STYLE_EL_ID = 'study-prompts-style';

  const BUILTIN_ORDER = ['explain', 'outline', 'summary', 'drawio', 'html', 'quiz', 'whisper'];

  const BUILTIN_PROMPTS = Object.freeze({
    explain: Object.freeze({
      id: 'explain',
      label: '问这一段',
      description: '结合当前位置附近字幕与可选画面截图讲解这一段内容',
      template:
        '请结合当前视频「{{title}}」在 {{seek_anchor}} 附近的字幕{{frame_hint}}，讲解这一段的内容；引用视频位置时可用 {{seek_hint}}。',
    }),
    outline: Object.freeze({
      id: 'outline',
      label: '总结章节大纲（自动刷新）',
      description: '按课程实际节奏自由划分章节并写入大纲缓存',
      template:
        '请基于当前视频「{{title}}」的完整字幕（可调用 `study_transcript` 或读取 {{transcript_path}}），按内容实际节奏划分章节大纲，并按 JSON 格式 `{ "title": "{{title}}", "generatedBy": "ai", "sections": [{ "from": 0, "to": 120, "title": "章节标题", "summary": "要点", "keywords": ["关键词"] }] }` 写入 {{outline_path}}（写入后学习工作台会自动刷新大纲）。',
    }),
    summary: Object.freeze({
      id: 'summary',
      label: '一键总结写入笔记',
      description: '按视频实际内容自由整理并写入当前 Markdown 笔记',
      template:
        '请结合当前视频「{{title}}」的内容自由整理笔记并写入 {{notes_path}}（引用视频位置可用 {{seek_hint}}）；如需完整字幕可读取 {{transcript_path}} 或调用 `study_transcript` 工具查看。',
    }),
    drawio: Object.freeze({
      id: 'drawio',
      label: '生成知识架构图 (.drawio)',
      description: '围绕当前视频内容生成清晰可读的标准 draw.io XML 图表',
      template:
        '请围绕当前视频「{{title}}」的内容生成清晰可读的标准 draw.io XML 图表并写入 {{diagram_path}}，完成后可调用 `study_open_artifact` 或告知文件路径以便打开查看。',
    }),
    html: Object.freeze({
      id: 'html',
      label: '生成交互式演示 (.html)',
      description: '围绕当前讲解位置生成单文件交互式 HTML 演示',
      template:
        '请围绕当前视频「{{title}}」在 {{time}} 附近讲解的内容，生成一个单文件交互式 HTML 演示并保存为 {{demo_path}}，完成后在编辑器预览打开。',
    }),
    quiz: Object.freeze({
      id: 'quiz',
      label: '出自测思考题',
      description: '基于当前进度之前已讲内容出几道自测思考题，回答后再点评',
      template:
        '请基于当前视频「{{title}}」在 {{time}} 之前已讲的内容，出几道自测思考题考考我（先出题，等我回答后再点评，可附时间戳 {{seek_hint}}）。',
    }),
    whisper: Object.freeze({
      id: 'whisper',
      label: '让 AI 调本地 Whisper 转写字幕',
      description: '提取带时间戳字幕并写入字幕缓存文件',
      template:
        '请将本地视频 `{{source}}` 转写为带时间戳字幕，按 JSON 格式 `{ "title": "{{title}}", "cues": [{ "from": 0, "to": 5, "text": "..." }] }` 写入 {{transcript_path}}（写入后学习工作台会自动加载同步字幕）。',
    }),
  });

  const TEMPLATE_VARS = Object.freeze([
    Object.freeze({
      key: 'title',
      token: '{{title}}',
      label: '视频标题',
      description: '当前视频标题（回退 source）',
      sample: 'Transformer 注意力机制详解',
    }),
    Object.freeze({
      key: 'time',
      token: '{{time}}',
      label: '当前时间',
      description: '当前播放时间（如 14:09）',
      sample: '14:09',
    }),
    Object.freeze({
      key: 'seek_anchor',
      token: '{{seek_anchor}}',
      label: '当前时间戳',
      description: '当前位置可点击时间戳链接',
      sample: '[V1 14:09](#study-seek=v1@849)',
    }),
    Object.freeze({
      key: 'seek_hint',
      token: '{{seek_hint}}',
      label: '时间戳格式说明',
      description: '可点击时间戳格式说明',
      sample: '`[mm:ss](#study-seek=秒数)`',
    }),
    Object.freeze({
      key: 'frame_hint',
      token: '{{frame_hint}}',
      label: '画面截图短语',
      description: '附带画面截图时为「与附带的当前画面截图」，无截帧时为空',
      sample: '与附带的当前画面截图',
    }),
    Object.freeze({
      key: 'notes_path',
      token: '{{notes_path}}',
      label: '笔记路径',
      description: '当前笔记路径（带反引号）',
      sample: '`notes.md`',
    }),
    Object.freeze({
      key: 'transcript_path',
      token: '{{transcript_path}}',
      label: '字幕缓存路径',
      description: '完整字幕缓存路径（带反引号）',
      sample: '`.myide/study/transcript-v1.json`',
    }),
    Object.freeze({
      key: 'outline_path',
      token: '{{outline_path}}',
      label: '大纲缓存路径',
      description: '大纲缓存路径（带反引号）',
      sample: '`.myide/study/outline-v1.json`',
    }),
    Object.freeze({
      key: 'diagram_path',
      token: '{{diagram_path}}',
      label: '架构图路径',
      description: 'draw.io 图表输出路径（带反引号）',
      sample: '`transformer-diagram.drawio`',
    }),
    Object.freeze({
      key: 'demo_path',
      token: '{{demo_path}}',
      label: '交互演示路径',
      description: '交互式 HTML 输出路径（带反引号）',
      sample: '`transformer-demo.html`',
    }),
    Object.freeze({
      key: 'source',
      token: '{{source}}',
      label: '视频源',
      description: '视频文件路径或 B 站链接',
      sample: 'https://www.bilibili.com/video/BV1xx411c7mD',
    }),
    Object.freeze({
      key: 'video_id',
      token: '{{video_id}}',
      label: '视频编号',
      description: '当前视频编号（如 v1）',
      sample: 'v1',
    }),
  ]);

  const SAMPLE_VARS = Object.freeze(
    TEMPLATE_VARS.reduce((acc, item) => {
      acc[item.key] = item.sample;
      return acc;
    }, {})
  );

  function getStorage() {
    try {
      if (typeof window !== 'undefined' && window && window.localStorage) return window.localStorage;
    } catch {}
    try {
      if (typeof globalThis !== 'undefined' && globalThis && globalThis.localStorage) return globalThis.localStorage;
    } catch {}
    return null;
  }

  function isBuiltinId(id) {
    return typeof id === 'string' && Object.prototype.hasOwnProperty.call(BUILTIN_PROMPTS, id);
  }

  function normalizeConfig(raw) {
    const out = { overrides: {}, custom: [], autoSend: true };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;

    if (typeof raw.autoSend === 'boolean') {
      out.autoSend = raw.autoSend;
    }

    if (raw.overrides && typeof raw.overrides === 'object' && !Array.isArray(raw.overrides)) {
      for (const id of BUILTIN_ORDER) {
        const val = raw.overrides[id];
        if (typeof val === 'string' && val.trim() !== '' && val !== BUILTIN_PROMPTS[id].template) {
          out.overrides[id] = val;
        }
      }
    }

    if (Array.isArray(raw.custom)) {
      const seen = new Set();
      for (const item of raw.custom) {
        if (!item || typeof item !== 'object') continue;
        const id = typeof item.id === 'string' ? item.id.trim() : '';
        if (!id || isBuiltinId(id) || seen.has(id)) continue;
        seen.add(id);
        const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim() : '自定义指令';
        const template = typeof item.template === 'string' ? item.template : '';
        out.custom.push({ id, label, template });
      }
    }

    return out;
  }

  function loadConfig() {
    const storage = getStorage();
    if (!storage || typeof storage.getItem !== 'function') {
      return { overrides: {}, custom: [], autoSend: true };
    }
    try {
      const text = storage.getItem(STORAGE_KEY);
      if (!text) return { overrides: {}, custom: [], autoSend: true };
      const parsed = JSON.parse(text);
      return normalizeConfig(parsed);
    } catch {
      return { overrides: {}, custom: [], autoSend: true };
    }
  }

  function saveConfig(cfg) {
    const normalized = normalizeConfig(cfg);
    const storage = getStorage();
    if (storage && typeof storage.setItem === 'function') {
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
      } catch {}
    }
    return normalized;
  }

  function getBuiltinDefaults() {
    const copy = {};
    for (const id of BUILTIN_ORDER) {
      const item = BUILTIN_PROMPTS[id];
      copy[id] = {
        id: item.id,
        label: item.label,
        description: item.description,
        template: item.template,
      };
    }
    return copy;
  }

  function getTemplate(id, cfg) {
    const conf = cfg ? normalizeConfig(cfg) : loadConfig();
    if (isBuiltinId(id)) {
      if (typeof conf.overrides[id] === 'string' && conf.overrides[id].trim() !== '') {
        return conf.overrides[id];
      }
      return BUILTIN_PROMPTS[id].template;
    }
    if (typeof id === 'string' && id) {
      const customItem = conf.custom.find((c) => c.id === id);
      if (customItem && typeof customItem.template === 'string' && customItem.template.trim() !== '') {
        return customItem.template;
      }
    }
    if (typeof conf.overrides.explain === 'string' && conf.overrides.explain.trim() !== '') {
      return conf.overrides.explain;
    }
    return BUILTIN_PROMPTS.explain.template;
  }

  function isOverridden(id, cfg) {
    if (!isBuiltinId(id)) return false;
    const conf = cfg ? normalizeConfig(cfg) : loadConfig();
    return Object.prototype.hasOwnProperty.call(conf.overrides, id);
  }

  function setOverride(id, template) {
    if (!isBuiltinId(id)) return null;
    const cfg = loadConfig();
    const nextTpl = typeof template === 'string' ? template : '';
    if (!nextTpl.trim() || nextTpl === BUILTIN_PROMPTS[id].template) {
      delete cfg.overrides[id];
    } else {
      cfg.overrides[id] = nextTpl;
    }
    return saveConfig(cfg);
  }

  function resetBuiltin(id) {
    if (!isBuiltinId(id)) return loadConfig();
    const cfg = loadConfig();
    delete cfg.overrides[id];
    return saveConfig(cfg);
  }

  function resetAll(opts = {}) {
    const cfg = loadConfig();
    cfg.overrides = {};
    if (opts && opts.includeCustom) {
      cfg.custom = [];
      cfg.autoSend = true;
    }
    return saveConfig(cfg);
  }

  function getAutoSend(cfg) {
    const conf = cfg ? normalizeConfig(cfg) : loadConfig();
    return conf.autoSend !== false;
  }

  function setAutoSend(flag) {
    const cfg = loadConfig();
    cfg.autoSend = Boolean(flag);
    return saveConfig(cfg);
  }

  function listCustomPrompts(cfg) {
    const conf = cfg ? normalizeConfig(cfg) : loadConfig();
    return conf.custom.map((item) => ({
      id: item.id,
      label: item.label,
      template: item.template,
    }));
  }

  function generateCustomId(existingIds) {
    const used = new Set(existingIds || []);
    for (let i = 0; i < 12; i++) {
      const candidate =
        'custom-' +
        Date.now().toString(36) +
        '-' +
        Math.random().toString(36).slice(2, 6);
      if (!isBuiltinId(candidate) && !used.has(candidate)) return candidate;
    }
    let idx = 1;
    while (used.has('custom-' + idx)) idx++;
    return 'custom-' + idx;
  }

  function addCustomPrompt(input = {}) {
    const cfg = loadConfig();
    const usedIds = cfg.custom.map((c) => c.id);
    const rawId = typeof input.id === 'string' ? input.id.trim() : '';
    const id = rawId && !isBuiltinId(rawId) && !usedIds.includes(rawId)
      ? rawId
      : generateCustomId(usedIds);
    const label = typeof input.label === 'string' && input.label.trim()
      ? input.label.trim()
      : '自定义指令';
    const template = typeof input.template === 'string' ? input.template : '';
    const entry = { id, label, template };
    cfg.custom.push(entry);
    saveConfig(cfg);
    return { ...entry };
  }

  function updateCustomPrompt(id, patch = {}) {
    if (typeof id !== 'string' || !id) return null;
    const cfg = loadConfig();
    const target = cfg.custom.find((c) => c.id === id);
    if (!target) return null;
    if (patch && typeof patch.label === 'string') {
      target.label = patch.label.trim() || '自定义指令';
    }
    if (patch && typeof patch.template === 'string') {
      target.template = patch.template;
    }
    saveConfig(cfg);
    return { ...target };
  }

  function removeCustomPrompt(id) {
    if (typeof id !== 'string' || !id) return false;
    const cfg = loadConfig();
    const prevLen = cfg.custom.length;
    cfg.custom = cfg.custom.filter((c) => c.id !== id);
    if (cfg.custom.length === prevLen) return false;
    saveConfig(cfg);
    return true;
  }

  function renderTemplate(template, vars) {
    if (template == null) return '';
    const src = String(template);
    const map = vars && typeof vars === 'object' ? vars : {};
    return src.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
      if (!Object.prototype.hasOwnProperty.call(map, key)) {
        return match;
      }
      const val = map[key];
      return val == null ? '' : String(val);
    });
  }

  function buildPrompt(kindOrCustomId, vars, explicitCustomPrompt) {
    if (typeof explicitCustomPrompt === 'string' && explicitCustomPrompt.trim() !== '') {
      return explicitCustomPrompt;
    }
    const tpl = getTemplate(kindOrCustomId);
    const ctx = vars && typeof vars === 'object' ? { ...vars } : {};
    if ((!ctx.title || String(ctx.title).trim() === '') && ctx.source) {
      ctx.title = String(ctx.source);
    }
    if (
      !Object.prototype.hasOwnProperty.call(ctx, 'frame_hint') &&
      (Object.prototype.hasOwnProperty.call(ctx, 'withFrame') || Object.prototype.hasOwnProperty.call(ctx, 'hasFrame'))
    ) {
      ctx.frame_hint = ctx.withFrame || ctx.hasFrame ? '与附带的当前画面截图' : '';
    }
    return renderTemplate(tpl, ctx);
  }

  /* ---------- 原生弹窗配置器 UI ---------- */

  function ensureScopedStyles() {
    if (typeof document === 'undefined' || !document.head) return;
    if (document.getElementById(STYLE_EL_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_EL_ID;
    style.textContent = `
.modal-panel.sp-modal {
  width: min(760px, 94vw);
  height: min(650px, 86vh);
  max-height: 86vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.sp-modal .m-head {
  flex-shrink: 0;
  gap: 10px;
}
.sp-head-sub {
  font-size: 11.5px;
  font-weight: 400;
  color: var(--text-dim);
}
.sp-modal .m-body.sp-body {
  padding: 0;
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr);
  overflow: hidden;
}
.sp-sidebar {
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--ui-line);
  background: color-mix(in srgb, var(--bg-panel) 90%, var(--bg-title, var(--bg)));
  min-height: 0;
  overflow: hidden;
}
.sp-list {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sp-group-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-dim);
  padding: 8px 8px 4px;
  letter-spacing: 0.02em;
  user-select: none;
}
.sp-group-title:first-child {
  padding-top: 2px;
}
.sp-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 7px 9px;
  border: 1px solid transparent;
  border-radius: var(--ui-radius, 6px);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.sp-item:hover {
  background: var(--bg-hover);
  color: var(--text-bright);
}
.sp-item.active {
  background: var(--bg-selected);
  color: var(--text-bright);
  border-color: color-mix(in srgb, var(--accent) 44%, transparent);
}
.sp-item-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sp-badge-mod {
  flex-shrink: 0;
  font-size: 10.5px;
  line-height: 1.35;
  padding: 1px 5px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent);
}
.sp-empty-custom {
  padding: 6px 9px;
  font-size: 11.5px;
  color: var(--text-dim);
}
.sp-sidebar-foot {
  padding: 8px;
  border-top: 1px solid var(--ui-line);
  flex-shrink: 0;
}
.sp-add-btn {
  width: 100%;
  justify-content: center;
  padding: 6px 10px;
}
.sp-editor {
  padding: 14px 18px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  min-height: 0;
}
.sp-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex-shrink: 0;
}
.sp-field.sp-field-tpl {
  flex: 1 1 auto;
  min-height: 126px;
}
.sp-field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.sp-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-dim);
}
.sp-kind-tag {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--text) 8%, transparent);
  color: var(--text-dim);
}
.sp-input {
  width: 100%;
  padding: 7px 10px;
  border-radius: var(--ui-radius, 6px);
  border: 1px solid var(--btn-border, var(--ui-line));
  background: var(--bg-input);
  color: var(--text-bright);
  font: inherit;
  font-size: 13px;
  outline: none;
}
.sp-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--ui-focus, color-mix(in srgb, var(--accent) 18%, transparent));
}
.sp-input[readonly] {
  opacity: 0.84;
  cursor: default;
  background: color-mix(in srgb, var(--bg-input) 62%, var(--bg-panel));
}
.sp-desc {
  font-size: 11.5px;
  color: var(--text-dim);
  line-height: 18px;
  height: 18px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sp-vars {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.sp-var-chip {
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--ui-line);
  background: var(--btn-bg);
  color: var(--accent);
  font-family: var(--font-mono, Consolas, monospace);
  font-size: 11px;
  line-height: 1.5;
  cursor: pointer;
}
.sp-var-chip:hover {
  background: color-mix(in srgb, var(--accent) 14%, var(--btn-bg));
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
}
.sp-textarea {
  width: 100%;
  flex: 1 1 auto;
  min-height: 100px;
  padding: 9px 10px;
  border-radius: var(--ui-radius, 6px);
  border: 1px solid var(--btn-border, var(--ui-line));
  background: var(--bg-input);
  color: var(--text-bright);
  font-family: var(--font-mono, Consolas, monospace);
  font-size: 12.5px;
  line-height: 1.55;
  resize: none;
  overflow-y: auto;
  outline: none;
}
.sp-textarea:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--ui-focus, color-mix(in srgb, var(--accent) 18%, transparent));
}
.sp-preview-box {
  padding: 9px 11px;
  border-radius: var(--ui-radius, 6px);
  border: 1px solid var(--ui-line);
  background: color-mix(in srgb, var(--bg) 72%, var(--bg-panel));
  color: var(--text);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  height: 108px;
  flex-shrink: 0;
  overflow-y: auto;
  user-select: text;
}
.sp-modal .m-foot.sp-foot {
  flex-shrink: 0;
  justify-content: space-between;
}
.sp-send-bar {
  flex-shrink: 0;
  padding: 9px 18px;
  border-top: 1px solid var(--ui-line);
  background: color-mix(in srgb, var(--bg-panel) 94%, var(--bg));
  display: flex;
  align-items: center;
}
.sp-send-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text);
  cursor: pointer;
  user-select: none;
}
.sp-send-toggle input[type="checkbox"] {
  width: 14px;
  height: 14px;
  cursor: pointer;
}
.sp-foot-left,
.sp-foot-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
.sp-btn-delete {
  color: var(--red);
  border-color: color-mix(in srgb, var(--red) 42%, var(--btn-border, var(--ui-line)));
}
.sp-btn-delete:hover {
  background: color-mix(in srgb, var(--red) 14%, var(--btn-bg));
  color: var(--red);
  border-color: var(--red);
}
.sp-modal [hidden] {
  display: none !important;
}
.sp-modal button:disabled {
  opacity: 0.42;
  cursor: default;
  pointer-events: none;
}
@media (max-width: 640px) {
  .sp-modal .m-body.sp-body {
    grid-template-columns: 1fr;
    grid-template-rows: 168px minmax(0, 1fr);
  }
  .sp-sidebar {
    border-right: 0;
    border-bottom: 1px solid var(--ui-line);
  }
}
`;
    document.head.appendChild(style);
  }

  function insertAtCursor(textarea, token) {
    if (!textarea) return '';
    const value = String(textarea.value || '');
    const start = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : value.length;
    const end = typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : start;
    const next = value.slice(0, start) + token + value.slice(end);
    textarea.value = next;
    const pos = start + token.length;
    try {
      textarea.focus();
      if (typeof textarea.setSelectionRange === 'function') {
        textarea.setSelectionRange(pos, pos);
      } else {
        textarea.selectionStart = pos;
        textarea.selectionEnd = pos;
      }
    } catch {}
    return next;
  }

  function openPromptManagerModal(options = {}) {
    if (typeof document === 'undefined') return null;
    ensureScopedStyles();

    const onChanged = typeof options.onChanged === 'function' ? options.onChanged : null;
    const draft = loadConfig();
    let activeId =
      typeof options.initialId === 'string' &&
      (isBuiltinId(options.initialId) || draft.custom.some((c) => c.id === options.initialId))
        ? options.initialId
        : BUILTIN_ORDER[0];
    let closed = false;

    const box = document.createElement('div');
    box.className = 'sp-modal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', '学习台 AI 提示词配置');

    const head = document.createElement('div');
    head.className = 'm-head';
    const headTitle = document.createElement('span');
    headTitle.textContent = '学习台 AI 提示词配置';
    const headSub = document.createElement('span');
    headSub.className = 'sp-head-sub';
    headSub.textContent = '支持模板变量与自定义快捷指令';
    const closeX = document.createElement('button');
    closeX.type = 'button';
    closeX.className = 'x';
    closeX.setAttribute('aria-label', '关闭');
    closeX.title = '关闭 (Esc)';
    closeX.innerHTML =
      '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
    head.append(headTitle, headSub, closeX);

    const body = document.createElement('div');
    body.className = 'm-body sp-body';

    // 左侧列表
    const sidebar = document.createElement('aside');
    sidebar.className = 'sp-sidebar';
    const listEl = document.createElement('div');
    listEl.className = 'sp-list';
    listEl.setAttribute('role', 'tablist');
    listEl.setAttribute('aria-orientation', 'vertical');

    const sidebarFoot = document.createElement('div');
    sidebarFoot.className = 'sp-sidebar-foot';
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'tb-btn sp-add-btn';
    addBtn.dataset.action = 'add-custom';
    addBtn.innerHTML =
      '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg><span>新增自定义指令</span>';
    sidebarFoot.append(addBtn);
    sidebar.append(listEl, sidebarFoot);

    // 右侧编辑区
    const editor = document.createElement('section');
    editor.className = 'sp-editor';

    const nameField = document.createElement('div');
    nameField.className = 'sp-field';
    const nameHead = document.createElement('div');
    nameHead.className = 'sp-field-head';
    const nameLabel = document.createElement('label');
    nameLabel.className = 'sp-label';
    nameLabel.htmlFor = 'sp-name-input';
    nameLabel.textContent = '指令名称';
    const kindTag = document.createElement('span');
    kindTag.className = 'sp-kind-tag';
    nameHead.append(nameLabel, kindTag);
    const nameInput = document.createElement('input');
    nameInput.id = 'sp-name-input';
    nameInput.type = 'text';
    nameInput.className = 'sp-input';
    nameInput.placeholder = '输入指令名称，如：提炼面试考点';
    const descEl = document.createElement('div');
    descEl.className = 'sp-desc';
    nameField.append(nameHead, nameInput, descEl);

    const varsField = document.createElement('div');
    varsField.className = 'sp-field';
    const varsLabel = document.createElement('div');
    varsLabel.className = 'sp-label';
    varsLabel.textContent = '模板变量（点击插入光标处）';
    const varsBar = document.createElement('div');
    varsBar.className = 'sp-vars';
    for (const v of TEMPLATE_VARS) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'sp-var-chip';
      chip.dataset.varKey = v.key;
      chip.dataset.varToken = v.token;
      chip.textContent = v.token;
      chip.title = `${v.label}：${v.description}`;
      // 阻止 mousedown 抢走 textarea 焦点，让真实浏览器下光标位置保持稳定
      chip.addEventListener('mousedown', (e) => e.preventDefault());
      chip.addEventListener('click', () => {
        const nextVal = insertAtCursor(tplInput, v.token);
        applyTemplateChange(nextVal);
      });
      varsBar.append(chip);
    }
    varsField.append(varsLabel, varsBar);

    const tplField = document.createElement('div');
    tplField.className = 'sp-field sp-field-tpl';
    const tplLabel = document.createElement('label');
    tplLabel.className = 'sp-label';
    tplLabel.htmlFor = 'sp-tpl-input';
    tplLabel.textContent = '提示词模板';
    const tplInput = document.createElement('textarea');
    tplInput.id = 'sp-tpl-input';
    tplInput.className = 'sp-textarea';
    tplInput.rows = 6;
    tplInput.placeholder = '输入发送给 AI 的提示词模板，可使用上方 {{var}} 变量…';
    tplField.append(tplLabel, tplInput);

    const previewField = document.createElement('div');
    previewField.className = 'sp-field';
    const previewLabel = document.createElement('div');
    previewLabel.className = 'sp-label';
    previewLabel.textContent = '实时渲染预览（示例视频上下文）';
    const previewBox = document.createElement('div');
    previewBox.className = 'sp-preview-box';
    previewField.append(previewLabel, previewBox);

    editor.append(nameField, varsField, tplField, previewField);
    body.append(sidebar, editor);

    // 发送方式配置条（全局生效）
    const sendBar = document.createElement('div');
    sendBar.className = 'sp-send-bar';
    const sendLabel = document.createElement('label');
    sendLabel.className = 'sp-send-toggle';
    const sendCheck = document.createElement('input');
    sendCheck.id = 'sp-manual-send-check';
    sendCheck.type = 'checkbox';
    sendCheck.checked = draft.autoSend === false;
    const sendText = document.createElement('span');
    sendText.textContent = '点击按钮后先填入 AI 输入框微调（不直接自动发送）';
    sendLabel.append(sendCheck, sendText);
    sendBar.append(sendLabel);

    // 底部操作栏
    const foot = document.createElement('div');
    foot.className = 'm-foot sp-foot';
    const footLeft = document.createElement('div');
    footLeft.className = 'sp-foot-left';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'tb-btn sp-btn-reset';
    resetBtn.dataset.action = 'reset-builtin';
    resetBtn.textContent = '恢复默认';
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'tb-btn sp-btn-delete';
    deleteBtn.dataset.action = 'delete-custom';
    deleteBtn.textContent = '删除此指令';
    footLeft.append(resetBtn, deleteBtn);

    const footRight = document.createElement('div');
    footRight.className = 'sp-foot-right';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'tb-btn m-cancel';
    cancelBtn.dataset.action = 'cancel';
    cancelBtn.textContent = '取消';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'tb-btn primary m-ok';
    saveBtn.dataset.action = 'save';
    saveBtn.textContent = '保存配置';
    footRight.append(cancelBtn, saveBtn);
    foot.append(footLeft, footRight);

    box.append(head, body, sendBar, foot);

    function getDraftCustom(id) {
      return draft.custom.find((c) => c.id === id) || null;
    }

    function isDraftBuiltinModified(id) {
      return (
        isBuiltinId(id) &&
        typeof draft.overrides[id] === 'string' &&
        draft.overrides[id].trim() !== '' &&
        draft.overrides[id] !== BUILTIN_PROMPTS[id].template
      );
    }

    function getCurrentTemplate() {
      if (isBuiltinId(activeId)) {
        return typeof draft.overrides[activeId] === 'string'
          ? draft.overrides[activeId]
          : BUILTIN_PROMPTS[activeId].template;
      }
      const item = getDraftCustom(activeId);
      return item ? item.template : '';
    }

    function updatePreview() {
      previewBox.textContent = renderTemplate(tplInput.value, SAMPLE_VARS);
    }

    function updateFootButtons() {
      if (isBuiltinId(activeId)) {
        resetBtn.hidden = false;
        resetBtn.disabled = !isDraftBuiltinModified(activeId);
        deleteBtn.hidden = true;
      } else {
        resetBtn.hidden = true;
        deleteBtn.hidden = false;
        deleteBtn.disabled = !getDraftCustom(activeId);
      }
    }

    function renderList() {
      listEl.replaceChildren();

      const gBuiltin = document.createElement('div');
      gBuiltin.className = 'sp-group-title';
      gBuiltin.textContent = '内置指令';
      listEl.append(gBuiltin);

      for (const id of BUILTIN_ORDER) {
        const meta = BUILTIN_PROMPTS[id];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sp-item' + (activeId === id ? ' active' : '');
        btn.dataset.promptId = id;
        btn.dataset.promptGroup = 'builtin';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', activeId === id ? 'true' : 'false');

        const lbl = document.createElement('span');
        lbl.className = 'sp-item-label';
        lbl.textContent = meta.label;
        btn.append(lbl);

        if (isDraftBuiltinModified(id)) {
          const badge = document.createElement('span');
          badge.className = 'sp-badge-mod';
          badge.textContent = '已修改';
          btn.append(badge);
        }

        btn.addEventListener('click', () => {
          if (activeId === id) return;
          activeId = id;
          renderAll();
        });
        listEl.append(btn);
      }

      const gCustom = document.createElement('div');
      gCustom.className = 'sp-group-title';
      gCustom.textContent = '自定义指令';
      listEl.append(gCustom);

      if (!draft.custom.length) {
        const empty = document.createElement('div');
        empty.className = 'sp-empty-custom';
        empty.textContent = '暂无自定义指令';
        listEl.append(empty);
      } else {
        for (const item of draft.custom) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'sp-item' + (activeId === item.id ? ' active' : '');
          btn.dataset.promptId = item.id;
          btn.dataset.promptGroup = 'custom';
          btn.setAttribute('role', 'tab');
          btn.setAttribute('aria-selected', activeId === item.id ? 'true' : 'false');

          const lbl = document.createElement('span');
          lbl.className = 'sp-item-label';
          lbl.textContent = item.label || '未命名指令';
          btn.append(lbl);

          btn.addEventListener('click', () => {
            if (activeId === item.id) return;
            activeId = item.id;
            renderAll();
          });
          listEl.append(btn);
        }
      }
    }

    function renderEditor() {
      if (isBuiltinId(activeId)) {
        const meta = BUILTIN_PROMPTS[activeId];
        kindTag.textContent = '内置指令';
        nameInput.value = meta.label;
        nameInput.readOnly = true;
        descEl.textContent = meta.description;
        descEl.title = meta.description;
        descEl.hidden = false;
        tplInput.value = getCurrentTemplate();
      } else {
        const item = getDraftCustom(activeId);
        const customDesc = '自定义指令会出现在学习台「更多 AI 产出」菜单中，一键携带当前视频上下文发送。';
        kindTag.textContent = '自定义指令';
        nameInput.value = item ? item.label : '';
        nameInput.readOnly = false;
        descEl.textContent = customDesc;
        descEl.title = customDesc;
        descEl.hidden = false;
        tplInput.value = item ? item.template : '';
      }
      updatePreview();
      updateFootButtons();
    }

    function renderAll() {
      renderList();
      renderEditor();
    }

    function applyTemplateChange(nextVal) {
      if (isBuiltinId(activeId)) {
        if (!nextVal.trim() || nextVal === BUILTIN_PROMPTS[activeId].template) {
          delete draft.overrides[activeId];
        } else {
          draft.overrides[activeId] = nextVal;
        }
      } else {
        const item = getDraftCustom(activeId);
        if (item) item.template = nextVal;
      }
      updatePreview();
      renderList();
      updateFootButtons();
    }

    nameInput.addEventListener('input', () => {
      if (isBuiltinId(activeId)) return;
      const item = getDraftCustom(activeId);
      if (!item) return;
      item.label = nameInput.value;
      for (const btn of listEl.querySelectorAll('.sp-item')) {
        if (btn.dataset.promptId === activeId) {
          const btnLabel = btn.querySelector('.sp-item-label');
          if (btnLabel) btnLabel.textContent = item.label.trim() || '未命名指令';
          break;
        }
      }
    });

    tplInput.addEventListener('input', () => {
      applyTemplateChange(tplInput.value);
    });

    addBtn.addEventListener('click', () => {
      const nextNum = draft.custom.length + 1;
      const id = generateCustomId(draft.custom.map((c) => c.id));
      draft.custom.push({
        id,
        label: `自定义指令 ${nextNum}`,
        template: '请结合视频「{{title}}」在 {{seek_anchor}} 附近的内容，帮我整理重点并标注时间戳 {{seek_hint}}。',
      });
      activeId = id;
      renderAll();
      try {
        nameInput.focus();
        nameInput.select();
      } catch {}
    });

    resetBtn.addEventListener('click', () => {
      if (!isBuiltinId(activeId)) return;
      delete draft.overrides[activeId];
      renderAll();
    });

    deleteBtn.addEventListener('click', () => {
      if (isBuiltinId(activeId)) return;
      const idx = draft.custom.findIndex((c) => c.id === activeId);
      if (idx < 0) return;
      draft.custom.splice(idx, 1);
      if (draft.custom.length) {
        activeId = draft.custom[Math.min(idx, draft.custom.length - 1)].id;
      } else {
        activeId = BUILTIN_ORDER[0];
      }
      renderAll();
    });

    function closeModal() {
      if (closed) return;
      closed = true;
      const modalApi = typeof window !== 'undefined' ? window.Modal : null;
      if (modalApi && typeof modalApi.hide === 'function') {
        if (!Array.isArray(modalApi.stack) || modalApi.stack.includes(box)) {
          modalApi.hide();
        } else if (box.parentNode) {
          box.remove();
        }
      } else if (box.parentNode) {
        box.remove();
      }
    }

    sendCheck.addEventListener('change', () => {
      draft.autoSend = !sendCheck.checked;
    });

    box.onModalCancel = closeModal;
    closeX.addEventListener('click', closeModal);
    cancelBtn.addEventListener('click', closeModal);

    saveBtn.addEventListener('click', () => {
      const prepared = {
        overrides: { ...draft.overrides },
        custom: draft.custom.map((c) => ({
          id: c.id,
          label: String(c.label || '').trim() || '自定义指令',
          template: String(c.template || ''),
        })),
        autoSend: draft.autoSend !== false,
      };
      const saved = saveConfig(prepared);
      closeModal();
      if (onChanged) {
        try {
          onChanged(saved);
        } catch {}
      }
    });

    renderAll();

    const modalApi = typeof window !== 'undefined' ? window.Modal : null;
    if (modalApi && typeof modalApi.show === 'function') {
      modalApi.show(box);
    } else if (document.body) {
      document.body.appendChild(box);
    }

    return { box, close: closeModal };
  }

  const StudyPrompts = {
    STORAGE_KEY,
    BUILTIN_ORDER,
    BUILTIN_PROMPTS,
    TEMPLATE_VARS,
    SAMPLE_VARS,
    loadConfig,
    saveConfig,
    getBuiltinDefaults,
    getTemplate,
    isOverridden,
    setOverride,
    resetBuiltin,
    resetAll,
    getAutoSend,
    setAutoSend,
    listCustomPrompts,
    addCustomPrompt,
    updateCustomPrompt,
    removeCustomPrompt,
    renderTemplate,
    buildPrompt,
    openPromptManagerModal,
  };

  if (root && typeof root === 'object') {
    root.StudyPrompts = StudyPrompts;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = StudyPrompts;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
