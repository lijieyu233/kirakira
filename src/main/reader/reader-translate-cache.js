// 沉浸式双语对照翻译服务引擎：零外部依赖，段落级 sha256 磁盘缓存 + 容量上限 LRU 淘汰 + 可控并发队列。
'use strict';

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const FileWrite = require('../files/file-write');

const SCHEMA_VERSION = 1;
const BOOK_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const DEFAULT_TARGET_LANG = 'zh-CN';
const DEFAULT_CONCURRENCY = 3;
const MAX_CONCURRENCY = 16;
const DEFAULT_MAX_ENTRIES = 2000;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const MAX_MEMORY_BOOKS = 16;

// 按 (cacheDir, bookId) 缓存已加载的翻译字典，已译段落 0 I/O 毫秒级命中。
const memoryBookCaches = new Map();

const PURE_NUMERIC_OR_SYMBOL_RE = /^[\d\s.,:%+\-–—/\\()[\]{}#№°=<>~·•*!?'"`|_§¶$€£¥]+$/;
const FENCED_CODE_RE = /^\s*(?:`{3,}|~{3,})/;
const INLINE_CODE_ONLY_RE = /^`[^`\n]+`$/;
const PURE_URL_RE = /^(?:https?|ftp|file):\/\/\S+$/i;
const PURE_PATH_RE = /^(?:[a-zA-Z]:\\[^\s]+|\/(?:[\w.-]+\/)+[\w.-]*)$/;
const CODE_DECL_LINE_RE = /^\s*(?:const|let|var|function|async\s+function|class|export|import|def|from|package|public|private|protected|interface|type|struct|enum|fn|impl|#include|SELECT|INSERT|UPDATE|DELETE|CREATE\s+TABLE)\b/;
const CODE_SYNTAX_TOKEN_RE = /(?:=>|===|!==|::|->|\{\s*$|\}\s*;?$|\);\s*$|\bconsole\.\w+\(|\breturn\s+[^.;]+;)/;

function validateBookId(bookId) {
  const id = bookId == null ? 'default' : String(bookId);
  if (!BOOK_ID_RE.test(id)) {
    throw new Error('无效的书籍标识');
  }
  return id;
}

function normalizeLang(targetLang) {
  const clean = typeof targetLang === 'string' ? targetLang.trim() : '';
  return clean || DEFAULT_TARGET_LANG;
}

function normalizeParagraphText(text) {
  return String(text == null ? '' : text).replace(/\r\n/g, '\n').trim();
}

function computeParagraphHash(text) {
  const normalized = normalizeParagraphText(text);
  return createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16);
}

function buildCacheKey(text, targetLang) {
  return `${computeParagraphHash(text)}:${normalizeLang(targetLang)}`;
}

function looksLikeJsonLiteral(trimmed) {
  if (!((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']')))) {
    return false;
  }
  try {
    const parsed = JSON.parse(trimmed);
    return parsed !== null && typeof parsed === 'object';
  } catch {
    return false;
  }
}

function shouldSkipTranslation(text, meta = null) {
  if (meta && (meta.isCode === true || meta.type === 'code' || meta.skip === true)) {
    return { skip: true, reason: meta.skipReason || 'code' };
  }

  const raw = String(text == null ? '' : text).replace(/\r\n/g, '\n');
  const trimmed = raw.trim();
  if (!trimmed) {
    return { skip: true, reason: 'empty' };
  }

  if (PURE_NUMERIC_OR_SYMBOL_RE.test(trimmed)) {
    return { skip: true, reason: 'numeric' };
  }

  if (FENCED_CODE_RE.test(trimmed) || INLINE_CODE_ONLY_RE.test(trimmed)) {
    return { skip: true, reason: 'code' };
  }

  if (PURE_URL_RE.test(trimmed) || PURE_PATH_RE.test(trimmed) || looksLikeJsonLiteral(trimmed)) {
    return { skip: true, reason: 'code' };
  }

  const nonEmptyLines = raw.split('\n').filter((line) => line.trim().length > 0);
  if (nonEmptyLines.length > 0) {
    // 整段为 4 空格或 Tab 缩进代码块，且含明显代码符号时跳过。
    const allIndented = nonEmptyLines.every((line) => /^(?:\t| {4})/.test(line));
    if (allIndented && nonEmptyLines.some((line) => CODE_DECL_LINE_RE.test(line) || CODE_SYNTAX_TOKEN_RE.test(line) || /[{};=()]/.test(line))) {
      return { skip: true, reason: 'code' };
    }

    // 多行片段中超过半数行呈现强代码语法特征，则判定为代码块。
    let codeLineCount = 0;
    for (const line of nonEmptyLines) {
      const hasDecl = CODE_DECL_LINE_RE.test(line) && /[=({;:<>\[\]]/.test(line);
      const hasToken = CODE_SYNTAX_TOKEN_RE.test(line);
      if (hasDecl || hasToken) codeLineCount++;
    }
    if (nonEmptyLines.length >= 2 && codeLineCount / nonEmptyLines.length >= 0.5) {
      return { skip: true, reason: 'code' };
    }
    if (nonEmptyLines.length === 1 && codeLineCount === 1 && (/[{};]|=>|\(\s*\)/.test(trimmed))) {
      return { skip: true, reason: 'code' };
    }
  }

  return { skip: false, reason: null };
}

function getCacheFilePath(cacheDir, bookId) {
  if (typeof cacheDir !== 'string' || !cacheDir.trim()) {
    throw new Error('无效的翻译缓存目录');
  }
  const safeId = validateBookId(bookId);
  return path.join(path.resolve(cacheDir), `${safeId}.tr.json`);
}

function makeMemoryKey(cacheDir, bookId) {
  const dirKey = cacheDir ? path.resolve(cacheDir).toLowerCase() : '__mem__';
  return `${dirKey}::${bookId}`;
}

function touchMemoryBookCache(key, state) {
  if (memoryBookCaches.has(key)) memoryBookCaches.delete(key);
  memoryBookCaches.set(key, state);
  while (memoryBookCaches.size > MAX_MEMORY_BOOKS) {
    const oldest = memoryBookCaches.keys().next().value;
    memoryBookCaches.delete(oldest);
  }
}

function createEmptyBookCache(bookId) {
  return {
    schema: SCHEMA_VERSION,
    bookId,
    updatedAt: Date.now(),
    entries: Object.create(null),
  };
}

function loadBookCache(cacheDir, bookId) {
  const safeId = validateBookId(bookId);
  const memKey = makeMemoryKey(cacheDir, safeId);
  const mem = memoryBookCaches.get(memKey);
  if (mem) {
    touchMemoryBookCache(memKey, mem);
    return mem;
  }

  const fresh = createEmptyBookCache(safeId);
  if (!cacheDir) {
    touchMemoryBookCache(memKey, fresh);
    return fresh;
  }

  const filePath = getCacheFilePath(cacheDir, safeId);
  try {
    if (fs.lstatSync(filePath).isSymbolicLink()) {
      touchMemoryBookCache(memKey, fresh);
      return fresh;
    }
  } catch (e) {
    if (e.code === 'ENOENT') {
      touchMemoryBookCache(memKey, fresh);
      return fresh;
    }
    touchMemoryBookCache(memKey, fresh);
    return fresh;
  }

  try {
    const snap = FileWrite.readSnapshot(filePath, fs, DEFAULT_MAX_BYTES * 2);
    if (!snap.absent && !snap.tooLarge && snap.bytes) {
      const parsed = JSON.parse(snap.bytes.toString('utf8'));
      if (parsed && parsed.schema === SCHEMA_VERSION && parsed.bookId === safeId && parsed.entries && typeof parsed.entries === 'object') {
        for (const [k, v] of Object.entries(parsed.entries)) {
          if (v && typeof v.translated === 'string') {
            fresh.entries[k] = {
              translated: v.translated,
              targetLang: typeof v.targetLang === 'string' ? v.targetLang : DEFAULT_TARGET_LANG,
              updatedAt: Number.isFinite(v.updatedAt) ? Number(v.updatedAt) : 0,
            };
          }
        }
        fresh.updatedAt = Number.isFinite(parsed.updatedAt) ? Number(parsed.updatedAt) : Date.now();
      }
    }
  } catch {
    // 翻译缓存损坏时按空缓存自愈，不阻断阅读。
  }

  touchMemoryBookCache(memKey, fresh);
  return fresh;
}

function enforceCapacity(bookCache, { maxEntries = DEFAULT_MAX_ENTRIES, maxBytes = DEFAULT_MAX_BYTES } = {}) {
  const safeMaxEntries = Math.max(1, Number.isFinite(maxEntries) ? Math.floor(maxEntries) : DEFAULT_MAX_ENTRIES);
  const safeMaxBytes = Math.max(4096, Number.isFinite(maxBytes) ? Math.floor(maxBytes) : DEFAULT_MAX_BYTES);

  const keys = Object.keys(bookCache.entries);
  if (keys.length > safeMaxEntries) {
    keys.sort((a, b) => (bookCache.entries[a].updatedAt || 0) - (bookCache.entries[b].updatedAt || 0));
    const removeCount = keys.length - safeMaxEntries;
    for (let i = 0; i < removeCount; i++) {
      delete bookCache.entries[keys[i]];
    }
  }

  // 若序列化体积仍超过字节上限，继续按 LRU 淘汰最旧条目直到落入安全边界。
  let serialized = JSON.stringify({
    schema: SCHEMA_VERSION,
    bookId: bookCache.bookId,
    updatedAt: bookCache.updatedAt,
    entries: bookCache.entries,
  });

  if (Buffer.byteLength(serialized, 'utf8') > safeMaxBytes) {
    const remaining = Object.keys(bookCache.entries).sort(
      (a, b) => (bookCache.entries[a].updatedAt || 0) - (bookCache.entries[b].updatedAt || 0)
    );
    let idx = 0;
    while (idx < remaining.length && Buffer.byteLength(serialized, 'utf8') > safeMaxBytes) {
      const batch = Math.max(1, Math.ceil((remaining.length - idx) * 0.2));
      for (let j = 0; j < batch && idx < remaining.length; j++, idx++) {
        delete bookCache.entries[remaining[idx]];
      }
      serialized = JSON.stringify({
        schema: SCHEMA_VERSION,
        bookId: bookCache.bookId,
        updatedAt: bookCache.updatedAt,
        entries: bookCache.entries,
      });
    }
  }

  return serialized;
}

function flushBookCache(cacheDir, bookCache, limits = {}) {
  bookCache.updatedAt = Date.now();
  const serialized = enforceCapacity(bookCache, limits);
  if (!cacheDir) return { flushed: false, bytes: Buffer.byteLength(serialized, 'utf8') };

  const resolvedDir = path.resolve(cacheDir);
  fs.mkdirSync(resolvedDir, { recursive: true });
  const filePath = getCacheFilePath(resolvedDir, bookCache.bookId);
  try {
    if (fs.lstatSync(filePath).isSymbolicLink()) {
      throw new Error('翻译缓存文件不能是符号链接');
    }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const bytes = Buffer.from(serialized, 'utf8');
  FileWrite.atomicWrite(filePath, bytes, {});
  return { flushed: true, filePath, bytes: bytes.length };
}

function getCachedTranslation(cacheDir, bookId, text, targetLang = DEFAULT_TARGET_LANG) {
  const bookCache = loadBookCache(cacheDir, bookId);
  const key = buildCacheKey(text, targetLang);
  const hit = bookCache.entries[key];
  if (!hit) return null;
  hit.updatedAt = Date.now();
  return hit.translated;
}

function setCachedTranslation(cacheDir, bookId, text, targetLang, translated, limits = {}) {
  const bookCache = loadBookCache(cacheDir, bookId);
  const lang = normalizeLang(targetLang);
  const key = buildCacheKey(text, lang);
  bookCache.entries[key] = {
    translated: String(translated),
    targetLang: lang,
    updatedAt: Date.now(),
  };
  return flushBookCache(cacheDir, bookCache, limits);
}

function getCacheStats(cacheDir, bookId) {
  const bookCache = loadBookCache(cacheDir, bookId);
  const entryCount = Object.keys(bookCache.entries).length;
  let diskBytes = 0;
  if (cacheDir) {
    const filePath = getCacheFilePath(cacheDir, bookCache.bookId);
    try {
      const st = fs.statSync(filePath);
      if (st.isFile()) diskBytes = st.size;
    } catch {}
  }
  return {
    bookId: bookCache.bookId,
    entryCount,
    diskBytes,
    updatedAt: bookCache.updatedAt,
  };
}

function invalidateBookCache(cacheDir, bookId) {
  const safeId = validateBookId(bookId);
  memoryBookCaches.delete(makeMemoryKey(cacheDir, safeId));
  memoryBookCaches.delete(makeMemoryKey(null, safeId));
  if (cacheDir) {
    const filePath = getCacheFilePath(cacheDir, safeId);
    try {
      if (fs.lstatSync(filePath).isFile()) fs.unlinkSync(filePath);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
}

function clearMemoryCache() {
  memoryBookCaches.clear();
}

function normalizeTranslatorOutput(raw) {
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object') {
    if (typeof raw.error === 'string' && raw.error) {
      throw new Error(raw.error);
    }
    if (typeof raw.translated === 'string') return raw.translated.trim();
    if (typeof raw.translation === 'string') return raw.translation.trim();
    if (typeof raw.text === 'string') return raw.text.trim();
  }
  throw new Error('翻译接口返回格式无效');
}

function raceWithSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(Object.assign(new Error('翻译已取消'), { name: 'AbortError', code: 'ABORT_ERR' }));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(Object.assign(new Error('翻译已取消'), { name: 'AbortError', code: 'ABORT_ERR' }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

function isAbortError(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
}

function createLlmTranslator(llmChatFn, { config = {}, systemPrompt = null } = {}) {
  if (typeof llmChatFn !== 'function') {
    throw new Error('llmChatFn 必须是函数');
  }
  return async (text, ctx = {}) => {
    const targetLang = normalizeLang(ctx.targetLang);
    const sourceHint = ctx.sourceLang ? `（原文语言：${ctx.sourceLang}）` : '';
    const sys = systemPrompt || `你是精准流畅的图书翻译助手。请将用户提供的段落自然翻译为${targetLang}${sourceHint}，仅输出译文正文，不要添加解释、前缀或多余引号。`;
    const res = await llmChatFn(
      config,
      [
        { role: 'system', content: sys },
        { role: 'user', content: text },
      ],
      { signal: ctx.signal }
    );
    return normalizeTranslatorOutput(res);
  };
}

async function translateParagraphs(paragraphs, options = {}) {
  if (!Array.isArray(paragraphs)) {
    throw new Error('paragraphs 必须是数组');
  }
  const {
    bookId = 'default',
    targetLang = DEFAULT_TARGET_LANG,
    sourceLang = '',
    translatorFn = null,
    fallbackTranslatorFn = null,
    cacheDir = null,
    concurrency = DEFAULT_CONCURRENCY,
    signal = null,
    onProgress = null,
    maxEntries = DEFAULT_MAX_ENTRIES,
    maxBytes = DEFAULT_MAX_BYTES,
  } = options;

  const safeBookId = validateBookId(bookId);
  const lang = normalizeLang(targetLang);
  const workerLimit = Math.max(1, Math.min(MAX_CONCURRENCY, Number.isFinite(concurrency) ? Math.floor(concurrency) : DEFAULT_CONCURRENCY));
  const bookCache = loadBookCache(cacheDir, safeBookId);
  const limits = { maxEntries, maxBytes };

  const total = paragraphs.length;
  const results = new Array(total);
  const stats = {
    total,
    completed: 0,
    cached: 0,
    translated: 0,
    skipped: 0,
    failed: 0,
    aborted: 0,
  };

  let dirtyCount = 0;
  let aborted = Boolean(signal && signal.aborted);

  const emitProgress = (index, item) => {
    if (typeof onProgress === 'function') {
      try {
        onProgress({
          index,
          total,
          completed: stats.completed,
          cached: stats.cached,
          translated: stats.translated,
          skipped: stats.skipped,
          failed: stats.failed,
          aborted: aborted || stats.aborted > 0,
          item,
        });
      } catch {}
    }
  };

  const pendingQueue = [];
  // 同批次内重复原文去重复用同一在途 Promise，避免并发浪费配额。
  const inFlightByKey = new Map();

  for (let i = 0; i < total; i++) {
    const rawItem = paragraphs[i];
    const isObj = rawItem && typeof rawItem === 'object';
    const text = isObj ? String(rawItem.text == null ? '' : rawItem.text) : String(rawItem == null ? '' : rawItem);
    const id = isObj && rawItem.id !== undefined ? rawItem.id : i;
    const hash = computeParagraphHash(text);
    const key = `${hash}:${lang}`;

    const skipCheck = shouldSkipTranslation(text, isObj ? rawItem : null);
    if (skipCheck.skip) {
      const item = {
        index: i,
        id,
        source: text,
        translated: text,
        status: 'skipped',
        fromCache: false,
        skipped: true,
        skipReason: skipCheck.reason,
        hash,
      };
      results[i] = item;
      stats.skipped++;
      stats.completed++;
      emitProgress(i, item);
      continue;
    }

    const cached = bookCache.entries[key];
    if (cached && typeof cached.translated === 'string') {
      cached.updatedAt = Date.now();
      const item = {
        index: i,
        id,
        source: text,
        translated: cached.translated,
        status: 'cached',
        fromCache: true,
        skipped: false,
        skipReason: null,
        hash,
      };
      results[i] = item;
      stats.cached++;
      stats.completed++;
      emitProgress(i, item);
      continue;
    }

    pendingQueue.push({ index: i, id, text, hash, key });
  }

  if (pendingQueue.length > 0 && !aborted && typeof translatorFn !== 'function' && typeof fallbackTranslatorFn !== 'function') {
    throw new Error('存在未命中缓存的段落，必须提供 translatorFn');
  }

  let cursor = 0;
  // 自增时钟确保同一毫秒内写入的条目仍保留严格的 LRU 先后顺序。
  let seqClock = Date.now();

  async function invokeTranslators(task) {
    const ctx = {
      index: task.index,
      id: task.id,
      bookId: safeBookId,
      targetLang: lang,
      sourceLang,
      signal,
    };
    const primary = typeof translatorFn === 'function' ? translatorFn : fallbackTranslatorFn;
    try {
      const raw = await raceWithSignal(primary(task.text, ctx), signal);
      return normalizeTranslatorOutput(raw);
    } catch (err) {
      if (isAbortError(err) || (signal && signal.aborted)) throw err;
      if (typeof translatorFn === 'function' && typeof fallbackTranslatorFn === 'function') {
        const rawFallback = await raceWithSignal(fallbackTranslatorFn(task.text, ctx), signal);
        return normalizeTranslatorOutput(rawFallback);
      }
      throw err;
    }
  }

  async function runWorker() {
    while (true) {
      if (signal && signal.aborted) {
        aborted = true;
        return;
      }
      const nextIdx = cursor++;
      if (nextIdx >= pendingQueue.length) return;
      const task = pendingQueue[nextIdx];

      // 再次检查缓存（可能在等待队列期间被相同原文任务填充）。
      const lateHit = bookCache.entries[task.key];
      if (lateHit && typeof lateHit.translated === 'string') {
        lateHit.updatedAt = ++seqClock;
        const item = {
          index: task.index,
          id: task.id,
          source: task.text,
          translated: lateHit.translated,
          status: 'cached',
          fromCache: true,
          skipped: false,
          skipReason: null,
          hash: task.hash,
        };
        results[task.index] = item;
        stats.cached++;
        stats.completed++;
        emitProgress(task.index, item);
        continue;
      }

      try {
        let inflight = inFlightByKey.get(task.key);
        const isOwner = !inflight;
        if (!inflight) {
          inflight = invokeTranslators(task);
          inFlightByKey.set(task.key, inflight);
        }
        let translated;
        try {
          translated = await inflight;
        } finally {
          if (isOwner) inFlightByKey.delete(task.key);
        }

        if (isOwner) {
          const nowTs = Math.max(Date.now(), ++seqClock);
          seqClock = nowTs;
          bookCache.entries[task.key] = {
            translated,
            targetLang: lang,
            updatedAt: nowTs,
          };
          dirtyCount++;
        }

        const item = {
          index: task.index,
          id: task.id,
          source: task.text,
          translated,
          status: isOwner ? 'translated' : 'cached',
          fromCache: !isOwner,
          skipped: false,
          skipReason: null,
          hash: task.hash,
        };
        results[task.index] = item;
        if (isOwner) stats.translated++;
        else stats.cached++;
        stats.completed++;
        emitProgress(task.index, item);

        if (dirtyCount > 0 && dirtyCount % 10 === 0) {
          flushBookCache(cacheDir, bookCache, limits);
          dirtyCount = 0;
        }
      } catch (err) {
        if (isAbortError(err) || (signal && signal.aborted)) {
          aborted = true;
          const item = {
            index: task.index,
            id: task.id,
            source: task.text,
            translated: null,
            status: 'aborted',
            fromCache: false,
            skipped: false,
            skipReason: null,
            hash: task.hash,
          };
          results[task.index] = item;
          stats.aborted++;
          emitProgress(task.index, item);
          return;
        }
        const item = {
          index: task.index,
          id: task.id,
          source: task.text,
          translated: null,
          status: 'error',
          fromCache: false,
          skipped: false,
          skipReason: null,
          hash: task.hash,
          error: String(err && err.message ? err.message : err),
        };
        results[task.index] = item;
        stats.failed++;
        stats.completed++;
        emitProgress(task.index, item);
      }
    }
  }

  if (pendingQueue.length > 0 && !aborted) {
    const workerCount = Math.min(workerLimit, pendingQueue.length);
    const workers = [];
    for (let w = 0; w < workerCount; w++) {
      workers.push(runWorker());
    }
    await Promise.all(workers);
  }

  // 为所有因中止尚未启动的队列任务补齐明确状态。
  for (let q = 0; q < pendingQueue.length; q++) {
    const task = pendingQueue[q];
    if (!results[task.index]) {
      aborted = true;
      const item = {
        index: task.index,
        id: task.id,
        source: task.text,
        translated: null,
        status: 'aborted',
        fromCache: false,
        skipped: false,
        skipReason: null,
        hash: task.hash,
      };
      results[task.index] = item;
      stats.aborted++;
    }
  }

  // 即使中途取消，也将已完成段落刷盘，下次打开零重复消耗。
  if (dirtyCount > 0) {
    flushBookCache(cacheDir, bookCache, limits);
  }

  return {
    bookId: safeBookId,
    targetLang: lang,
    aborted,
    results,
    stats,
  };
}

module.exports = {
  SCHEMA_VERSION,
  DEFAULT_TARGET_LANG,
  DEFAULT_CONCURRENCY,
  DEFAULT_MAX_ENTRIES,
  DEFAULT_MAX_BYTES,
  computeParagraphHash,
  buildCacheKey,
  shouldSkipTranslation,
  getCacheFilePath,
  loadBookCache,
  getCachedTranslation,
  setCachedTranslation,
  getCacheStats,
  invalidateBookCache,
  clearMemoryCache,
  createLlmTranslator,
  translateParagraphs,
};
