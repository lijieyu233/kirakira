// 全书术语表 / 人物速查引擎：零外部依赖，支持 glossary.md 标准 Markdown 表格双向解析与保真序列化
// （保留表格外全部自定义注释段落），以及正文最长优先、英文整词边界、中文精准不重叠高亮匹配。
'use strict';

const fs = require('fs');
const p = fs.promises;
const path = require('path');
const FileWrite = require('../files/file-write');

const GLOSSARY_FILENAME = 'glossary.md';
const MAX_GLOSSARY_BYTES = 8 * 1024 * 1024;
const MAX_TERMS = 5000;

const DEFAULT_HEADER_LINES = [
  '# 全书术语与人物表',
  '',
  '> 采用标准 Markdown 表格存储，支持人工或 AI 直接编辑；表格外的自定义笔记段落会自动保留。',
  '',
];

const TABLE_HEADER_ROW = '| 术语 | 别名 | 释义 | 分类 | 来源锚点 |';
const TABLE_DIVIDER_ROW = '| --- | --- | --- | --- | --- |';

const COLUMN_ALIASES = Object.freeze({
  term: ['术语', '词条', '名称', '人物', '概念', 'term', 'name', 'entry'],
  aliases: ['别名', '简称', '同义词', '又名', 'alias', 'aliases', 'aka'],
  definition: ['释义', '解释', '说明', '定义', '简介', '描述', 'definition', 'description', 'meaning'],
  category: ['分类', '类别', '类型', '标签', 'category', 'type', 'tag'],
  anchorUri: ['来源锚点', '锚点', '来源', '出处', '定位', 'anchor', 'anchoruri', 'source', 'uri'],
});

function escapeCell(value) {
  return String(value == null ? '' : value)
    .replace(/\r\n|\r|\n/g, '<br>')
    .replace(/\|/g, '\\|')
    .trim();
}

function unescapeCell(cell) {
  return String(cell == null ? '' : cell)
    .trim()
    .replace(/\\\|/g, '|')
    .replace(/<br\s*\/?>/gi, '\n')
    .trim();
}

/**
 * 拆分 Markdown 表格行，正确保留转义竖线 `\|`（不能直接用 split('|')）。
 */
function splitTableRow(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed.includes('|')) return null;

  let inner = trimmed;
  if (inner.startsWith('|')) inner = inner.slice(1);
  if (inner.endsWith('|') && !inner.endsWith('\\|')) inner = inner.slice(0, -1);

  const cells = [];
  let buf = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '\\' && inner[i + 1] === '|') {
      buf += '\\|';
      i++;
      continue;
    }
    if (ch === '|') {
      cells.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  cells.push(buf.trim());
  return cells;
}

function isDividerRow(line, minCols = 2) {
  const cells = splitTableRow(line);
  if (!cells || cells.length < minCols) return false;
  return cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')));
}

function mapHeaderColumns(headerCells) {
  const map = { term: -1, aliases: -1, definition: -1, category: -1, anchorUri: -1 };
  headerCells.forEach((rawCell, idx) => {
    const normalized = unescapeCell(rawCell).toLowerCase().replace(/\s+/g, '');
    for (const [field, names] of Object.entries(COLUMN_ALIASES)) {
      if (map[field] !== -1) continue;
      if (names.includes(normalized)) {
        map[field] = idx;
      }
    }
  });
  return map;
}

function parseAliasesCell(rawValue, primaryTerm = '') {
  if (Array.isArray(rawValue)) {
    return dedupeAliases(rawValue, primaryTerm);
  }
  const text = unescapeCell(rawValue);
  if (!text || text === '-' || text === '—') return [];
  const parts = text.split(/[、,，;；\n]+/);
  return dedupeAliases(parts, primaryTerm);
}

function dedupeAliases(items, primaryTerm = '') {
  const primaryLower = String(primaryTerm || '').trim().toLowerCase();
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const clean = String(item || '').trim().slice(0, 120);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (key === primaryLower || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 30) break;
  }
  return out;
}

function parseAnchorCell(rawCell) {
  const text = unescapeCell(rawCell);
  if (!text || text === '-' || text === '—') {
    return { anchorUri: '', anchorLabel: '' };
  }
  const mdLink = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(text);
  if (mdLink) {
    return {
      anchorLabel: mdLink[1].trim(),
      anchorUri: mdLink[2].trim(),
    };
  }
  return { anchorUri: text, anchorLabel: '' };
}

function formatAnchorCell(anchorUri, anchorLabel = '') {
  const uri = String(anchorUri || '').trim();
  if (!uri) return '';
  const label = String(anchorLabel || '').trim();
  if (label) {
    return `[${escapeCell(label)}](${escapeCell(uri)})`;
  }
  return escapeCell(uri);
}

function normalizeTermEntry(entry) {
  if (!entry || typeof entry !== 'object') throw Error('术语条目格式无效');
  const term = String(entry.term || '').trim();
  if (!term) throw Error('术语名称不能为空');
  if (term.length > 120) throw Error('术语名称不能超过 120 字');
  const aliases = Array.isArray(entry.aliases)
    ? dedupeAliases(entry.aliases, term)
    : parseAliasesCell(entry.aliases || '', term);
  const definition = String(entry.definition == null ? '' : entry.definition).trim();
  if (definition.length > 4000) throw Error('术语释义不能超过 4000 字');
  const category = String(entry.category == null ? '' : entry.category).trim().slice(0, 60);
  let anchorUri = String(entry.anchorUri == null ? '' : entry.anchorUri).trim().slice(0, 512);
  let anchorLabel = String(entry.anchorLabel == null ? '' : entry.anchorLabel).trim().slice(0, 120);
  if (!anchorLabel && /^\[([^\]]+)\]\(([^)\s]+)\)$/.test(anchorUri)) {
    const parsed = parseAnchorCell(anchorUri);
    anchorUri = parsed.anchorUri;
    anchorLabel = parsed.anchorLabel;
  }
  return {
    term,
    aliases,
    definition,
    category,
    anchorUri,
    ...(anchorLabel ? { anchorLabel } : {}),
  };
}

/**
 * 解析 glossary.md：提取术语数组，并精确保留表格之前的 prefix 与表格之后的 suffix。
 */
function parseGlossaryMarkdown(markdown = '') {
  const raw = String(markdown || '');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const normalized = raw.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  let tableStart = -1;
  let tableEnd = -1; // exclusive
  let colMap = null;

  for (let i = 0; i < lines.length - 1; i++) {
    const headerCells = splitTableRow(lines[i]);
    if (!headerCells || headerCells.length < 2) continue;
    if (!isDividerRow(lines[i + 1], 2)) continue;
    const mapped = mapHeaderColumns(headerCells);
    if (mapped.term === -1) continue;
    tableStart = i;
    colMap = mapped;
    let j = i + 2;
    while (j < lines.length) {
      const line = lines[j];
      if (!line.trim() || !line.includes('|')) break;
      const rowCells = splitTableRow(line);
      if (!rowCells || rowCells.length < 2) break;
      j++;
    }
    tableEnd = j;
    break;
  }

  if (tableStart === -1) {
    return {
      terms: [],
      prefix: normalized,
      suffix: '',
      hasTable: false,
      eol,
    };
  }

  const terms = [];
  const seen = new Set();
  for (let i = tableStart + 2; i < tableEnd; i++) {
    const cells = splitTableRow(lines[i]);
    if (!cells) continue;
    const term = unescapeCell(cells[colMap.term] ?? '');
    if (!term) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const aliases = colMap.aliases !== -1 ? parseAliasesCell(cells[colMap.aliases] ?? '', term) : [];
    const definition = colMap.definition !== -1 ? unescapeCell(cells[colMap.definition] ?? '') : '';
    const category = colMap.category !== -1 ? unescapeCell(cells[colMap.category] ?? '') : '';
    const anchor = colMap.anchorUri !== -1 ? parseAnchorCell(cells[colMap.anchorUri] ?? '') : { anchorUri: '', anchorLabel: '' };

    terms.push({
      term,
      aliases,
      definition,
      category,
      anchorUri: anchor.anchorUri,
      ...(anchor.anchorLabel ? { anchorLabel: anchor.anchorLabel } : {}),
    });
  }

  const prefix = lines.slice(0, tableStart).join('\n');
  const suffix = lines.slice(tableEnd).join('\n');
  return {
    terms,
    prefix,
    suffix,
    hasTable: true,
    eol,
  };
}

/**
 * 将术语数组序列化回标准 glossary.md，原样保留表格外的自定义前缀与后缀段落。
 */
function serializeGlossaryMarkdown(terms, meta = {}) {
  const list = (Array.isArray(terms) ? terms : []).map(normalizeTermEntry);
  const rows = [
    TABLE_HEADER_ROW,
    TABLE_DIVIDER_ROW,
    ...list.map((item) => {
      const termCell = escapeCell(item.term);
      const aliasCell = escapeCell((item.aliases || []).join('、'));
      const defCell = escapeCell(item.definition);
      const catCell = escapeCell(item.category);
      const anchorCell = formatAnchorCell(item.anchorUri, item.anchorLabel);
      return `| ${termCell} | ${aliasCell} | ${defCell} | ${catCell} | ${anchorCell} |`;
    }),
  ];
  const tableText = rows.join('\n');

  const hasCustomPrefix = typeof meta.prefix === 'string';
  const hasCustomSuffix = typeof meta.suffix === 'string' && meta.suffix.length > 0;
  let result;

  if (hasCustomPrefix) {
    const cleanPrefix = meta.prefix.replace(/\r\n/g, '\n');
    if (meta.hasTable) {
      // 原文件已有表格：精确还原 prefix + table + suffix 之间的换行结构
      const before = cleanPrefix.length > 0 ? cleanPrefix + '\n' : '';
      const after = hasCustomSuffix ? '\n' + meta.suffix.replace(/\r\n/g, '\n') : '\n';
      result = before + tableText + after;
    } else if (cleanPrefix.trim().length > 0) {
      // 原文件只有手写注释、尚未建表：保留原注释并在其后空一行追加表格
      const trimmedEnd = cleanPrefix.replace(/\n+$/, '');
      result = trimmedEnd + '\n\n' + tableText + '\n';
    } else {
      result = DEFAULT_HEADER_LINES.join('\n') + tableText + '\n';
    }
  } else {
    const after = hasCustomSuffix ? '\n' + meta.suffix.replace(/\r\n/g, '\n') : '\n';
    result = DEFAULT_HEADER_LINES.join('\n') + tableText + after;
  }

  if (!result.endsWith('\n')) result += '\n';
  return result;
}

async function resolveGlossaryFile(companionDir, { ensureDir = false } = {}) {
  if (typeof companionDir !== 'string' || !companionDir.trim()) {
    throw Error('伴读目录路径不能为空');
  }
  const resolvedDir = path.resolve(companionDir.trim());
  if (ensureDir) {
    await p.mkdir(resolvedDir, { recursive: true });
  }
  let dirExists = true;
  try {
    const st = await p.lstat(resolvedDir);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw Error('伴读目录不能是符号链接或普通文件');
    }
  } catch (e) {
    if (e.code === 'ENOENT' && !ensureDir) {
      dirExists = false;
    } else {
      throw e;
    }
  }
  const realDir = dirExists ? await p.realpath(resolvedDir) : resolvedDir;
  const filePath = path.join(realDir, GLOSSARY_FILENAME);
  if (dirExists) {
    try {
      const fst = await p.lstat(filePath);
      if (fst.isSymbolicLink()) throw Error('术语表 glossary.md 不能是符号链接');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  return { dir: realDir, dirExists, filePath };
}

async function loadGlossary(companionDir) {
  const loc = await resolveGlossaryFile(companionDir, { ensureDir: false });
  if (!loc.dirExists) {
    return {
      filePath: loc.filePath,
      terms: [],
      prefix: null,
      suffix: '',
      hasTable: false,
      version: { schema: 1, target: loc.filePath, absent: true },
    };
  }
  const snap = FileWrite.readSnapshot(loc.filePath, fs, MAX_GLOSSARY_BYTES);
  if (snap.tooLarge) throw Error('术语表超过 8MB 读取上限');
  if (snap.absent) {
    return {
      filePath: loc.filePath,
      terms: [],
      prefix: null,
      suffix: '',
      hasTable: false,
      version: snap.version,
    };
  }
  const parsed = parseGlossaryMarkdown(snap.bytes.toString('utf8'));
  return {
    filePath: loc.filePath,
    terms: parsed.terms,
    prefix: parsed.prefix,
    suffix: parsed.suffix,
    hasTable: parsed.hasTable,
    version: snap.version,
  };
}

async function saveGlossary(companionDir, terms, opts = {}) {
  const list = (Array.isArray(terms) ? terms : []).map(normalizeTermEntry);
  if (list.length > MAX_TERMS) throw Error(`单本书术语表最多保存 ${MAX_TERMS} 条`);
  const loc = await resolveGlossaryFile(companionDir, { ensureDir: true });
  const content = serializeGlossaryMarkdown(list, {
    prefix: opts.prefix,
    suffix: opts.suffix,
    hasTable: opts.hasTable,
  });
  const bytes = Buffer.from(content, 'utf8');
  if (bytes.length > MAX_GLOSSARY_BYTES) throw Error('术语表超过 8MB 写入上限');
  const expectedVersion = opts.expectedVersion || null;
  const condition = expectedVersion
    ? (expectedVersion.absent ? { expectedAbsent: true } : { expectedVersion, requireVersion: true })
    : {};
  const result = FileWrite.atomicWrite(loc.filePath, bytes, condition);
  return {
    filePath: loc.filePath,
    terms: list,
    content,
    version: result.version,
  };
}

async function upsertTerm(companionDir, entry, opts = {}) {
  const normalized = normalizeTermEntry(entry);
  const state = await loadGlossary(companionDir);
  const matchKey = String(opts.matchTerm || normalized.term).trim().toLowerCase();
  const existingIdx = state.terms.findIndex((t) => t.term.toLowerCase() === matchKey);

  // 如果重命名到另一个已存在词条，拒绝冲突
  if (opts.matchTerm && opts.matchTerm.trim().toLowerCase() !== normalized.term.toLowerCase()) {
    const conflictIdx = state.terms.findIndex((t, i) => i !== existingIdx && t.term.toLowerCase() === normalized.term.toLowerCase());
    if (conflictIdx !== -1) throw Error('术语名称已存在：' + normalized.term);
  }

  const nextTerms = state.terms.slice();
  let action = 'created';
  if (existingIdx !== -1) {
    nextTerms[existingIdx] = normalized;
    action = 'updated';
  } else {
    if (nextTerms.length >= MAX_TERMS) throw Error(`单本书术语表最多保存 ${MAX_TERMS} 条`);
    nextTerms.push(normalized);
  }

  const saved = await saveGlossary(companionDir, nextTerms, {
    prefix: state.prefix === null ? undefined : state.prefix,
    suffix: state.suffix,
    hasTable: state.hasTable,
    expectedVersion: state.version,
  });

  return {
    term: normalized,
    action,
    terms: saved.terms,
    content: saved.content,
    version: saved.version,
  };
}

async function deleteTerm(companionDir, termName) {
  const target = String(termName || '').trim();
  if (!target) throw Error('待删除术语名称不能为空');
  const state = await loadGlossary(companionDir);
  const key = target.toLowerCase();
  const idx = state.terms.findIndex((t) => t.term.toLowerCase() === key);
  if (idx === -1) throw Error('未找到指定术语：' + target);

  const removed = state.terms[idx];
  const nextTerms = state.terms.filter((_, i) => i !== idx);
  const saved = await saveGlossary(companionDir, nextTerms, {
    prefix: state.prefix === null ? undefined : state.prefix,
    suffix: state.suffix,
    hasTable: state.hasTable,
    expectedVersion: state.version,
  });

  return {
    deleted: removed,
    terms: saved.terms,
    content: saved.content,
    version: saved.version,
  };
}

// ASCII 字母数字下划线检测：用于英文与中英混合术语的整词边界判定，
// 避免简单使用正则 `\b` 导致 `C++` / `Node.js` / `C#` 边界失效或产生 ReDoS。
function isAsciiWordChar(ch) {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (code >= 48 && code <= 57) // 0-9
    || (code >= 65 && code <= 90) // A-Z
    || (code >= 97 && code <= 122) // a-z
    || code === 95; // _
}

function hasAsciiWordChar(str) {
  for (let i = 0; i < str.length; i++) {
    if (isAsciiWordChar(str[i])) return true;
  }
  return false;
}

function isValidBoundary(text, start, end, needle) {
  const firstChar = needle[0];
  const lastChar = needle[needle.length - 1];
  const prevChar = start > 0 ? text[start - 1] : '';
  const nextChar = end < text.length ? text[end] : '';

  if (isAsciiWordChar(firstChar) && isAsciiWordChar(prevChar)) {
    return false;
  }
  if (isAsciiWordChar(lastChar) && isAsciiWordChar(nextChar)) {
    return false;
  }
  // 针对 `C++` / `C#` 这类「以 ASCII 词字符开头、以符号结尾」的技术词：
  // 后接同符号（如 `C+++`）或紧接 ASCII 词字符（如 `C++20`）时不应截断误匹配。
  if (!isAsciiWordChar(lastChar) && hasAsciiWordChar(needle)) {
    if (nextChar && (nextChar === lastChar || isAsciiWordChar(nextChar))) {
      return false;
    }
  }
  return true;
}

/**
 * 在正文中查找所有术语（含主词与别名），遵循：
 * - 最长优先匹配（例如 `深度神经网络` 优先于 `神经网络`，`React Native` 优先于 `React`）
 * - 英文大小写不敏感 + 整词边界（不误匹配 `email` 中的 `ai`、`OpenAI` 中的 `AI`）
 * - 中文精准匹配
 * - 严格不重叠，按 `start` 升序返回
 */
function findTermsInText(text, terms, opts = {}) {
  const source = typeof text === 'string' ? text : '';
  if (!source || !Array.isArray(terms) || terms.length === 0) return [];

  const maxMatches = Number.isSafeInteger(opts.maxMatches) && opts.maxMatches > 0 ? opts.maxMatches : 1000;
  const firstOccurrenceOnly = Boolean(opts.firstOccurrenceOnly);

  // 1. 展开主词 + 别名候选表，按长度降序（同长度时主词优先于别名）
  const candidates = [];
  const seenNeedles = new Set();
  for (const entry of terms) {
    if (!entry || typeof entry.term !== 'string' || !entry.term.trim()) continue;
    const primary = entry.term.trim();
    const primaryLower = primary.toLowerCase();
    if (!seenNeedles.has(primaryLower)) {
      seenNeedles.add(primaryLower);
      candidates.push({
        needle: primary,
        needleLower: primaryLower,
        length: primary.length,
        isAlias: false,
        entry,
      });
    }
    const aliases = Array.isArray(entry.aliases) ? entry.aliases : [];
    for (const alias of aliases) {
      const cleanAlias = String(alias || '').trim();
      if (!cleanAlias) continue;
      const aliasLower = cleanAlias.toLowerCase();
      if (seenNeedles.has(aliasLower)) continue;
      seenNeedles.add(aliasLower);
      candidates.push({
        needle: cleanAlias,
        needleLower: aliasLower,
        length: cleanAlias.length,
        isAlias: true,
        entry,
      });
    }
  }

  if (candidates.length === 0) return [];

  candidates.sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    if (a.isAlias !== b.isAlias) return a.isAlias ? 1 : -1;
    return a.needleLower.localeCompare(b.needleLower);
  });

  // 按首字符分桶加速扫描（避免对每个字符位置遍历全部几百条术语）
  const buckets = new Map();
  for (const cand of candidates) {
    const first = cand.needleLower[0];
    let list = buckets.get(first);
    if (!list) {
      list = [];
      buckets.set(first, list);
    }
    list.push(cand);
  }

  // 2. 收集所有合法边界的候选命中，再按「最长优先 + 靠前优先」贪心去重不重叠
  //    实测说明：若仅从左到右贪心，遇到重叠后缀（如 `A` 与 `AB` 在同一位置正常，但 `甲乙` 在索引0 与 `乙丙丁` 在索引1）
  //    时，全局按长度降序选择才能确保「最长优先」在所有重叠场景严格成立。
  const lowerSource = source.toLowerCase();
  const rawHits = [];

  for (let i = 0; i < lowerSource.length; i++) {
    const bucket = buckets.get(lowerSource[i]);
    if (!bucket) continue;
    for (let k = 0; k < bucket.length; k++) {
      const cand = bucket[k];
      const end = i + cand.length;
      if (end > lowerSource.length) continue;
      if (!lowerSource.startsWith(cand.needleLower, i)) continue;
      if (!isValidBoundary(source, i, end, cand.needle)) continue;
      rawHits.push({ start: i, end, cand });
      // 同一位置 bucket 已按 length 降序排列，更短的同起点命中一定被当前更长命中覆盖，直接跳出
      break;
    }
  }

  if (rawHits.length === 0) return [];

  rawHits.sort((a, b) => {
    const lenDiff = (b.end - b.start) - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    if (a.start !== b.start) return a.start - b.start;
    return a.cand.isAlias === b.cand.isAlias ? 0 : (a.cand.isAlias ? 1 : -1);
  });

  const occupied = new Uint8Array(source.length);
  const selected = [];

  for (const hit of rawHits) {
    let overlaps = false;
    for (let pos = hit.start; pos < hit.end; pos++) {
      if (occupied[pos]) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    for (let pos = hit.start; pos < hit.end; pos++) {
      occupied[pos] = 1;
    }
    selected.push({
      start: hit.start,
      end: hit.end,
      matchedText: source.slice(hit.start, hit.end),
      matchedAlias: hit.cand.isAlias ? hit.cand.needle : null,
      term: hit.cand.entry.term,
      aliases: Array.isArray(hit.cand.entry.aliases) ? hit.cand.entry.aliases.slice() : [],
      definition: hit.cand.entry.definition || '',
      category: hit.cand.entry.category || '',
      anchorUri: hit.cand.entry.anchorUri || '',
    });
  }

  selected.sort((a, b) => a.start - b.start);

  if (!firstOccurrenceOnly) {
    return selected.length > maxMatches ? selected.slice(0, maxMatches) : selected;
  }

  const seenTermKeys = new Set();
  const deduped = [];
  for (const item of selected) {
    const key = item.term.toLowerCase();
    if (seenTermKeys.has(key)) continue;
    seenTermKeys.add(key);
    deduped.push(item);
    if (deduped.length >= maxMatches) break;
  }
  return deduped;
}

module.exports = {
  GLOSSARY_FILENAME,
  MAX_GLOSSARY_BYTES,
  MAX_TERMS,
  TABLE_HEADER_ROW,
  TABLE_DIVIDER_ROW,
  escapeCell,
  unescapeCell,
  splitTableRow,
  parseGlossaryMarkdown,
  serializeGlossaryMarkdown,
  loadGlossary,
  saveGlossary,
  upsertTerm,
  deleteTerm,
  findTermsInText,
};
