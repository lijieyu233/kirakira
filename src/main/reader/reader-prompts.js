// 阅读空间专属可自定义 AI 伴读提示词模板服务：内置 6 套模板，支持 CRUD / 排序 / 重置与原子持久化。
'use strict';

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const FileWrite = require('../files/file-write');

const SCHEMA_VERSION = 1;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TEMPLATES = 100;
const MAX_NAME_LEN = 120;
const MAX_ICON_LEN = 48;
const MAX_PROMPT_LEN = 12000;
const ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

const OUTPUT_TARGETS = Object.freeze(['chat', 'append_index', 'new_md', 'new_drawio']);
const OUTPUT_TARGET_SET = new Set(OUTPUT_TARGETS);

const TEMPLATE_VARS = Object.freeze([
  Object.freeze({
    key: 'book_title',
    token: '{{book_title}}',
    label: '书名',
    description: '当前阅读书籍标题',
    sample: '深入理解计算机系统',
  }),
  Object.freeze({
    key: 'chapter_title',
    token: '{{chapter_title}}',
    label: '章节标题',
    description: '当前所在章节名称',
    sample: '第 3 章 程序的机器级表示',
  }),
  Object.freeze({
    key: 'anchor_uri',
    token: '{{anchor_uri}}',
    label: '原文回跳锚点',
    description: '可点击回跳至原文位置的 kira-book:// 链接',
    sample: 'kira-book://book-01?ch=2&block=4&page=12',
  }),
  Object.freeze({
    key: 'selection',
    token: '{{selection}}',
    label: '选中原文',
    description: '当前选中的段落或摘录文本',
    sample: '抽象层把复杂的底层硬件状态封装为简洁的接口。',
  }),
  Object.freeze({
    key: 'context',
    token: '{{context}}',
    label: '当前章节上下文',
    description: '当前阅读位置附近的上下文内容',
    sample: '本节讨论栈帧布局、寄存器约定与过程调用开销。',
  }),
  Object.freeze({
    key: 'companion_dir',
    token: '{{companion_dir}}',
    label: '伴读目录',
    description: '当前书籍绑定的伴读笔记目录路径',
    sample: '`阅读笔记/深入理解计算机系统`',
  }),
  Object.freeze({
    key: 'index_path',
    token: '{{index_path}}',
    label: '主笔记路径',
    description: '伴读目录主笔记 index.md 路径',
    sample: '`阅读笔记/深入理解计算机系统/index.md`',
  }),
  Object.freeze({
    key: 'diagram_path',
    token: '{{diagram_path}}',
    label: '架构图路径',
    description: '伴读目录 .drawio 概念图输出路径',
    sample: '`阅读笔记/深入理解计算机系统/概念关系图.drawio`',
  }),
  Object.freeze({
    key: 'note_path',
    token: '{{note_path}}',
    label: '专题笔记路径',
    description: '伴读目录新建专题 .md 笔记路径',
    sample: '`阅读笔记/深入理解计算机系统/专题笔记.md`',
  }),
]);

const BUILTIN_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'deep_explain',
    name: '精讲拆解',
    icon: 'sparkles',
    prompt:
      '请结合《{{book_title}}》当前章节「{{chapter_title}}」的上下文与选中片段「{{selection}}」，由浅入深拆解核心概念、论证逻辑与隐含前提，并举一个贴近实际的例子帮助理解；引用原文位置时请附带锚点 {{anchor_uri}}。',
    outputTarget: 'chat',
    builtin: true,
    enabled: true,
  }),
  Object.freeze({
    id: 'chapter_summary',
    name: '章节核心总结',
    icon: 'list',
    prompt:
      '请提炼《{{book_title}}》「{{chapter_title}}」的核心观点、知识脉络与关键结论，整理为结构化 Markdown 小节追加到主笔记 {{index_path}}，重要论点旁附上可回跳的原文锚点 {{anchor_uri}}。',
    outputTarget: 'append_index',
    builtin: true,
    enabled: true,
  }),
  Object.freeze({
    id: 'concept_diagram',
    name: '概念关系图（直出 .drawio 到伴读目录）',
    icon: 'diagram',
    prompt:
      '请梳理《{{book_title}}》「{{chapter_title}}」中的核心概念、层级结构与因果/依赖关系，生成清晰可读的标准 draw.io XML 图表并直接写入伴读目录 {{diagram_path}}（保持布局整洁、节点简洁、连线无交叉）。',
    outputTarget: 'new_drawio',
    builtin: true,
    enabled: true,
  }),
  Object.freeze({
    id: 'topic_note',
    name: '专题笔记沉淀（直出 .md 到伴读目录）',
    icon: 'note',
    prompt:
      '请围绕《{{book_title}}》「{{chapter_title}}」及当前重点片段，沉淀一篇独立的专题 Markdown 笔记并保存到伴读目录 {{note_path}}，包含核心结论、要点展开、延伸思考与原文回跳链接 {{anchor_uri}}。',
    outputTarget: 'new_md',
    builtin: true,
    enabled: true,
  }),
  Object.freeze({
    id: 'bilingual_translate',
    name: '双语精译与长难句解析',
    icon: 'translate',
    prompt:
      '请对《{{book_title}}》「{{chapter_title}}」的选中文本进行准确自然的逐句双语对照翻译，并对关键术语、长难句语法结构及语境细节做简明解析。',
    outputTarget: 'chat',
    builtin: true,
    enabled: true,
  }),
  Object.freeze({
    id: 'feynman_quiz',
    name: '费曼自测出题',
    icon: 'quiz',
    prompt:
      '请基于《{{book_title}}》「{{chapter_title}}」的内容，用费曼学习法出 3 道由浅入深的自测思考题考考我（先只出题不给答案，等我回答后再逐题点评，并附上对应原文锚点 {{anchor_uri}}）。',
    outputTarget: 'chat',
    builtin: true,
    enabled: true,
  }),
]);

const BUILTIN_ID_SET = new Set(BUILTIN_TEMPLATES.map((t) => t.id));

function cloneTemplate(tpl) {
  return {
    id: tpl.id,
    name: tpl.name,
    icon: tpl.icon,
    prompt: tpl.prompt,
    outputTarget: tpl.outputTarget,
    builtin: Boolean(tpl.builtin),
    enabled: Boolean(tpl.enabled),
  };
}

function getBuiltinDefaults() {
  return BUILTIN_TEMPLATES.map(cloneTemplate);
}

function validateTemplate(tpl, { allowBuiltinFlag = true } = {}) {
  if (!tpl || typeof tpl !== 'object' || Array.isArray(tpl)) {
    throw new Error('提示词模板必须是对象');
  }
  const id = typeof tpl.id === 'string' ? tpl.id.trim() : '';
  if (!ID_RE.test(id)) {
    throw new Error('提示词模板 ID 无效（仅支持字母、数字、下划线与连字符）');
  }

  const name = typeof tpl.name === 'string' ? tpl.name.trim() : '';
  if (!name || name.length > MAX_NAME_LEN) {
    throw new Error(`提示词模板名称不能为空且不超过 ${MAX_NAME_LEN} 字符`);
  }

  const icon = typeof tpl.icon === 'string' && tpl.icon.trim()
    ? tpl.icon.trim().slice(0, MAX_ICON_LEN)
    : 'sparkles';

  const prompt = typeof tpl.prompt === 'string' ? tpl.prompt : '';
  if (!prompt.trim() || prompt.length > MAX_PROMPT_LEN) {
    throw new Error(`提示词内容不能为空且不超过 ${MAX_PROMPT_LEN} 字符`);
  }

  const outputTarget = typeof tpl.outputTarget === 'string' ? tpl.outputTarget.trim() : '';
  if (!OUTPUT_TARGET_SET.has(outputTarget)) {
    throw new Error(`无效的输出目标：${outputTarget || '(空)'}`);
  }

  const builtin = allowBuiltinFlag ? Boolean(tpl.builtin && BUILTIN_ID_SET.has(id)) : false;
  const enabled = typeof tpl.enabled === 'boolean' ? tpl.enabled : true;

  return {
    id,
    name,
    icon,
    prompt,
    outputTarget,
    builtin,
    enabled,
  };
}

function validateTemplates(list) {
  if (!Array.isArray(list)) {
    throw new Error('提示词模板列表必须是数组');
  }
  if (list.length > MAX_TEMPLATES) {
    throw new Error(`提示词模板数量不能超过 ${MAX_TEMPLATES} 个`);
  }
  const seen = new Set();
  const clean = [];
  for (const item of list) {
    const normalized = validateTemplate(item, { allowBuiltinFlag: true });
    if (seen.has(normalized.id)) {
      throw new Error(`提示词模板 ID 重复：${normalized.id}`);
    }
    seen.add(normalized.id);
    clean.push(normalized);
  }
  return clean;
}

function ensureSafeFilePath(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('必须提供有效的提示词配置文件路径');
  }
  const resolved = path.resolve(filePath);
  try {
    if (fs.lstatSync(resolved).isSymbolicLink()) {
      throw new Error('提示词配置文件不能是符号链接');
    }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  return resolved;
}

function readRawState(filePath) {
  const resolved = ensureSafeFilePath(filePath);
  const snap = FileWrite.readSnapshot(resolved, fs, MAX_FILE_BYTES);
  if (snap.tooLarge) {
    throw new Error('提示词配置文件超过 2MB 上限，未覆盖原文件');
  }
  if (snap.absent) {
    return {
      resolved,
      templates: getBuiltinDefaults(),
      version: snap.version,
      absent: true,
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(snap.bytes.toString('utf8'));
  } catch {
    throw new Error('提示词配置文件无法解析，原文件已保留');
  }
  if (!parsed || parsed.schema !== SCHEMA_VERSION || !Array.isArray(parsed.templates)) {
    throw new Error('提示词配置文件格式不兼容，原文件已保留');
  }
  const valid = validateTemplates(parsed.templates);
  return {
    resolved,
    templates: valid,
    version: snap.version,
    absent: false,
  };
}

function writeTemplatesAtomic(resolved, templates, stateMeta = null) {
  const clean = validateTemplates(templates);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const payload = {
    schema: SCHEMA_VERSION,
    updatedAt: Date.now(),
    templates: clean,
  };
  const bytes = Buffer.from(JSON.stringify(payload, null, 2) + '\n', 'utf8');
  if (bytes.length > MAX_FILE_BYTES) {
    throw new Error('提示词配置文件超过 2MB 上限');
  }
  const condition = stateMeta
    ? (stateMeta.absent ? { expectedAbsent: true } : { expectedVersion: stateMeta.version, requireVersion: true })
    : {};
  FileWrite.atomicWrite(resolved, bytes, condition);
  return clean.map(cloneTemplate);
}

function list(filePath, { includeDisabled = true } = {}) {
  const state = readRawState(filePath);
  const items = state.templates.map(cloneTemplate);
  return includeDisabled ? items : items.filter((t) => t.enabled);
}

function save(filePath, templates) {
  const resolved = ensureSafeFilePath(filePath);
  return writeTemplatesAtomic(resolved, templates, null);
}

function add(filePath, input = {}) {
  const state = readRawState(filePath);
  if (state.templates.length >= MAX_TEMPLATES) {
    throw new Error(`提示词模板数量已达上限（${MAX_TEMPLATES}）`);
  }
  const rawId = typeof input.id === 'string' && input.id.trim()
    ? input.id.trim()
    : 'custom-' + randomUUID().slice(0, 8);
  if (BUILTIN_ID_SET.has(rawId) || state.templates.some((t) => t.id === rawId)) {
    throw new Error(`提示词模板 ID 已存在：${rawId}`);
  }
  const created = validateTemplate(
    {
      id: rawId,
      name: input.name,
      icon: input.icon || 'bookmark',
      prompt: input.prompt,
      outputTarget: input.outputTarget || 'chat',
      builtin: false,
      enabled: typeof input.enabled === 'boolean' ? input.enabled : true,
    },
    { allowBuiltinFlag: false }
  );
  const next = [...state.templates, created];
  const saved = writeTemplatesAtomic(state.resolved, next, state);
  return {
    template: cloneTemplate(created),
    templates: saved,
  };
}

function update(filePath, id, patch = {}) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new Error('必须指定要更新的提示词模板 ID');
  }
  const state = readRawState(filePath);
  const idx = state.templates.findIndex((t) => t.id === id);
  if (idx === -1) {
    throw new Error(`未找到提示词模板：${id}`);
  }
  const current = state.templates[idx];
  const merged = validateTemplate(
    {
      id: current.id,
      name: patch.name !== undefined ? patch.name : current.name,
      icon: patch.icon !== undefined ? patch.icon : current.icon,
      prompt: patch.prompt !== undefined ? patch.prompt : current.prompt,
      outputTarget: patch.outputTarget !== undefined ? patch.outputTarget : current.outputTarget,
      builtin: current.builtin,
      enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
    },
    { allowBuiltinFlag: true }
  );
  const next = state.templates.slice();
  next[idx] = merged;
  const saved = writeTemplatesAtomic(state.resolved, next, state);
  return {
    template: cloneTemplate(merged),
    templates: saved,
  };
}

function remove(filePath, id) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new Error('必须指定要删除的提示词模板 ID');
  }
  const state = readRawState(filePath);
  const idx = state.templates.findIndex((t) => t.id === id);
  if (idx === -1) {
    throw new Error(`未找到提示词模板：${id}`);
  }
  if (state.templates[idx].builtin) {
    throw new Error('内置提示词模板不可删除，可通过禁用隐藏');
  }
  const next = state.templates.filter((t) => t.id !== id);
  const saved = writeTemplatesAtomic(state.resolved, next, state);
  return {
    deletedId: id,
    templates: saved,
  };
}

function reorder(filePath, orderedIds) {
  if (!Array.isArray(orderedIds)) {
    throw new Error('orderedIds 必须是模板 ID 数组');
  }
  const state = readRawState(filePath);
  const byId = new Map(state.templates.map((t) => [t.id, t]));
  const next = [];
  const used = new Set();

  for (const rawId of orderedIds) {
    if (typeof rawId !== 'string' || used.has(rawId)) continue;
    const found = byId.get(rawId);
    if (found) {
      next.push(found);
      used.add(rawId);
    }
  }
  // 未出现在 orderedIds 中的既有模板按原相对顺序保留在末尾，避免误删。
  for (const tpl of state.templates) {
    if (!used.has(tpl.id)) next.push(tpl);
  }
  return writeTemplatesAtomic(state.resolved, next, state);
}

function resetDefaults(filePath, { keepCustom = false } = {}) {
  const state = readRawState(filePath);
  const builtins = getBuiltinDefaults();
  const next = keepCustom
    ? [...builtins, ...state.templates.filter((t) => !t.builtin)]
    : builtins;
  return writeTemplatesAtomic(state.resolved, next, state);
}

function renderPrompt(templateOrText, vars = {}) {
  const raw = typeof templateOrText === 'string'
    ? templateOrText
    : (templateOrText && typeof templateOrText.prompt === 'string' ? templateOrText.prompt : '');
  if (!raw) return '';
  const data = vars && typeof vars === 'object' ? vars : {};
  // 单次扫描替换，避免变量值中自带 {{...}} 被二次误替换。
  return raw.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      const val = data[key];
      return val == null ? '' : String(val);
    }
    return match;
  });
}

function createPromptStore(filePath) {
  const resolved = ensureSafeFilePath(filePath);
  return {
    filePath: resolved,
    list: (opts) => list(resolved, opts),
    save: (templates) => save(resolved, templates),
    add: (input) => add(resolved, input),
    update: (id, patch) => update(resolved, id, patch),
    delete: (id) => remove(resolved, id),
    remove: (id) => remove(resolved, id),
    reorder: (orderedIds) => reorder(resolved, orderedIds),
    resetDefaults: (opts) => resetDefaults(resolved, opts),
    renderPrompt,
  };
}

module.exports = {
  SCHEMA_VERSION,
  OUTPUT_TARGETS,
  TEMPLATE_VARS,
  BUILTIN_TEMPLATES,
  getBuiltinDefaults,
  validateTemplate,
  validateTemplates,
  list,
  save,
  add,
  update,
  delete: remove,
  remove,
  reorder,
  resetDefaults,
  renderPrompt,
  createPromptStore,
};
