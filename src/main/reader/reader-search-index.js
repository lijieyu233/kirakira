// 全书全文/章节检索索引引擎：零外部依赖，中英文混合分词 + BM25 + 精准子串加权 + 磁盘缓存复用。
'use strict';

const fs = require('fs');
const path = require('path');
const FileWrite = require('../files/file-write');

const SCHEMA_VERSION = 1;
const BOOK_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const MAX_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_MEMORY_CACHE = 8;

const BM25_K1 = 1.5;
const BM25_B = 0.75;

const ASCII_WORD_RE = /[a-z0-9]+(?:['._-][a-z0-9]+)*/g;
const CJK_RUN_RE = /[\u3400-\u9fff\uf900-\ufaff]+/g;
const CJK_CHAR_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

// 轻量进程内 LRU 缓存，避免同会话反复反序列化大书索引。
const memoryCache = new Map();

function validateBookId(bookId) {
  if (typeof bookId !== 'string' || !BOOK_ID_RE.test(bookId)) {
    throw new Error('无效的书籍标识');
  }
  return bookId;
}

function normalizeText(text) {
  return String(text == null ? '' : text).normalize('NFC').toLowerCase();
}

function tokenize(text) {
  const norm = normalizeText(text);
  if (!norm) return [];
  const tokens = [];

  // 英文/数字词条：保留复合词并拆分内部连字符/下划线/点号片段，兼顾精确与拆词检索。
  let m;
  ASCII_WORD_RE.lastIndex = 0;
  while ((m = ASCII_WORD_RE.exec(norm)) !== null) {
    const word = m[0];
    tokens.push(word);
    if (/['._-]/.test(word)) {
      const parts = word.split(/['._-]+/);
      for (const part of parts) {
        if (part && part !== word) tokens.push(part);
      }
    }
  }

  // 中文/CJK 连续片段：长片段用 2-gram 兼顾精度与索引体积，单字片段保留 unigram。
  CJK_RUN_RE.lastIndex = 0;
  while ((m = CJK_RUN_RE.exec(norm)) !== null) {
    const run = m[0];
    if (run.length === 1) {
      tokens.push(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        tokens.push(run.slice(i, i + 2));
      }
    }
  }

  return tokens;
}

function splitChapterBlocks(chapter) {
  if (Array.isArray(chapter?.blocks) && chapter.blocks.length > 0) {
    const out = [];
    for (let i = 0; i < chapter.blocks.length; i++) {
      const b = chapter.blocks[i];
      const rawText = typeof b === 'string' ? b : (b && typeof b.text === 'string' ? b.text : '');
      const clean = rawText.replace(/\r\n/g, '\n').trim();
      if (!clean) continue;
      const explicitPage = b && typeof b === 'object' && Number.isSafeInteger(b.page) && b.page >= 1 ? b.page : null;
      out.push({ text: clean, page: explicitPage });
    }
    return out;
  }

  const raw = String(chapter?.text || '').replace(/\r\n/g, '\n');
  if (!raw.trim()) return [];

  // 若存在空行分段则优先按空行保留自然段，否则按单行切块。
  const splitter = /\n[ \t]*\n/.test(raw) ? /\n(?:[ \t]*\n)+/ : /\n+/;
  const parts = raw.split(splitter);
  const blocks = [];
  for (const part of parts) {
    const clean = part.trim();
    if (clean) blocks.push({ text: clean, page: null });
  }
  return blocks;
}

function computeBlockPage(chapter, chapterIndex, blockIndex, totalBlocks, explicitPage) {
  if (Number.isSafeInteger(explicitPage) && explicitPage >= 1) return explicitPage;
  const pageStart = Number.isSafeInteger(chapter?.pageStart) && chapter.pageStart >= 1
    ? chapter.pageStart
    : (Number.isSafeInteger(chapter?.page) && chapter.page >= 1 ? chapter.page : null);
  const pageEnd = Number.isSafeInteger(chapter?.pageEnd) && chapter.pageEnd >= 1
    ? chapter.pageEnd
    : null;

  if (pageStart !== null) {
    if (pageEnd !== null && pageEnd > pageStart && totalBlocks > 1) {
      const span = pageEnd - pageStart + 1;
      const offset = Math.min(pageEnd - pageStart, Math.floor((blockIndex * span) / totalBlocks));
      return pageStart + offset;
    }
    return pageStart;
  }
  return chapterIndex + 1;
}

function buildAnchorUri(bookId, { ch = 0, block = 0, page = 1 } = {}) {
  const safeBookId = validateBookId(bookId);
  const safeCh = Number.isSafeInteger(ch) && ch >= 0 ? ch : 0;
  const safeBlock = Number.isSafeInteger(block) && block >= 0 ? block : 0;
  const safePage = Number.isSafeInteger(page) && page >= 1 ? page : 1;
  return `kira-book://${encodeURIComponent(safeBookId)}?ch=${safeCh}&block=${safeBlock}&page=${safePage}`;
}

function buildBookIndex(inputOrBookId, chaptersArg, metaArg) {
  let bookId;
  let chapters;
  let fileMtime = 0;
  let fileSize = 0;

  if (inputOrBookId && typeof inputOrBookId === 'object' && !Array.isArray(inputOrBookId)) {
    bookId = inputOrBookId.bookId;
    chapters = inputOrBookId.chapters;
    fileMtime = Number.isFinite(inputOrBookId.fileMtime) ? Number(inputOrBookId.fileMtime) : 0;
    fileSize = Number.isFinite(inputOrBookId.fileSize) ? Number(inputOrBookId.fileSize) : 0;
  } else {
    bookId = inputOrBookId;
    chapters = chaptersArg;
    fileMtime = Number.isFinite(metaArg?.fileMtime) ? Number(metaArg.fileMtime) : 0;
    fileSize = Number.isFinite(metaArg?.fileSize) ? Number(metaArg.fileSize) : 0;
  }

  validateBookId(bookId);
  if (!Array.isArray(chapters)) {
    throw new Error('chapters 必须是章节数组');
  }

  const docs = [];
  const chaptersMeta = [];
  const postings = Object.create(null);
  let totalDocLen = 0;

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i] || {};
    const chapterIndex = Number.isSafeInteger(ch.index) && ch.index >= 0 ? ch.index : i;
    const chapterTitle = typeof ch.title === 'string' && ch.title.trim()
      ? ch.title.trim()
      : `第 ${chapterIndex + 1} 章`;

    let blocks = splitChapterBlocks(ch);
    if (blocks.length === 0 && chapterTitle) {
      blocks = [{ text: chapterTitle, page: null }];
    }

    chaptersMeta.push({
      index: chapterIndex,
      title: chapterTitle,
      blockCount: blocks.length,
      pageStart: Number.isSafeInteger(ch.pageStart) && ch.pageStart >= 1 ? ch.pageStart : null,
      pageEnd: Number.isSafeInteger(ch.pageEnd) && ch.pageEnd >= 1 ? ch.pageEnd : null,
    });

    const titleTokens = tokenize(chapterTitle);
    const titleTokenSet = new Set(titleTokens);

    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
      const blk = blocks[blockIndex];
      const page = computeBlockPage(ch, chapterIndex, blockIndex, blocks.length, blk.page);
      const docId = docs.length;
      const bodyTokens = tokenize(blk.text);

      const tfMap = new Map();
      for (const tok of bodyTokens) {
        tfMap.set(tok, (tfMap.get(tok) || 0) + 1);
      }
      // 仅对章节首块把标题词并入倒排表，确保纯标题查询也能命中章节入口且不重复膨胀。
      if (blockIndex === 0) {
        for (const tok of titleTokenSet) {
          tfMap.set(tok, (tfMap.get(tok) || 0) + 1);
        }
      }

      const docLen = Math.max(1, bodyTokens.length + (blockIndex === 0 ? titleTokenSet.size : 0));
      totalDocLen += docLen;

      docs.push({
        c: chapterIndex,
        t: chapterTitle,
        b: blockIndex,
        p: page,
        l: docLen,
        x: blk.text,
      });

      for (const [tok, tf] of tfMap.entries()) {
        if (!postings[tok]) postings[tok] = [];
        postings[tok].push([docId, tf]);
      }
    }
  }

  const docCount = docs.length;
  const avgDocLen = docCount > 0 ? totalDocLen / docCount : 1;

  return {
    schema: SCHEMA_VERSION,
    bookId,
    fileMtime,
    fileSize,
    builtAt: Date.now(),
    docCount,
    avgDocLen,
    chaptersMeta,
    docs,
    postings,
  };
}

function getCacheFilePath(cacheDir, bookId) {
  if (typeof cacheDir !== 'string' || !cacheDir.trim()) {
    throw new Error('无效的索引缓存目录');
  }
  const safeId = validateBookId(bookId);
  return path.join(path.resolve(cacheDir), `${safeId}.idx.json`);
}

function makeMemoryKey(cacheDir, bookId) {
  const dirKey = cacheDir ? path.resolve(cacheDir).toLowerCase() : '__mem__';
  return `${dirKey}::${bookId}`;
}

function touchMemoryCache(key, index) {
  if (memoryCache.has(key)) memoryCache.delete(key);
  memoryCache.set(key, index);
  while (memoryCache.size > MAX_MEMORY_CACHE) {
    const oldestKey = memoryCache.keys().next().value;
    memoryCache.delete(oldestKey);
  }
}

function isValidIndexShape(obj, expectedBookId) {
  if (!obj || typeof obj !== 'object') return false;
  if (obj.schema !== SCHEMA_VERSION) return false;
  if (expectedBookId && obj.bookId !== expectedBookId) return false;
  if (!BOOK_ID_RE.test(String(obj.bookId || ''))) return false;
  if (!Array.isArray(obj.docs) || !obj.postings || typeof obj.postings !== 'object') return false;
  return true;
}

function matchesFingerprint(index, opts = {}) {
  if (opts.fileMtime !== undefined && opts.fileMtime !== null) {
    if (Number(index.fileMtime) !== Number(opts.fileMtime)) return false;
  }
  if (opts.fileSize !== undefined && opts.fileSize !== null) {
    if (Number(index.fileSize) !== Number(opts.fileSize)) return false;
  }
  return true;
}

function serializeIndex(index) {
  return JSON.stringify({
    schema: SCHEMA_VERSION,
    bookId: index.bookId,
    fileMtime: index.fileMtime || 0,
    fileSize: index.fileSize || 0,
    builtAt: index.builtAt || Date.now(),
    docCount: index.docCount,
    avgDocLen: index.avgDocLen,
    chaptersMeta: index.chaptersMeta || [],
    docs: index.docs,
    postings: index.postings,
  });
}

function deserializeIndex(rawText, expectedBookId) {
  let parsed;
  try {
    parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  } catch {
    return null;
  }
  if (!isValidIndexShape(parsed, expectedBookId)) return null;
  // 防原型链污染：将 postings 转入无原型对象。
  const cleanPostings = Object.create(null);
  for (const key of Object.keys(parsed.postings)) {
    const list = parsed.postings[key];
    if (Array.isArray(list)) cleanPostings[key] = list;
  }
  return {
    schema: parsed.schema,
    bookId: parsed.bookId,
    fileMtime: Number(parsed.fileMtime) || 0,
    fileSize: Number(parsed.fileSize) || 0,
    builtAt: Number(parsed.builtAt) || 0,
    docCount: Number(parsed.docCount) || parsed.docs.length,
    avgDocLen: Number(parsed.avgDocLen) > 0 ? Number(parsed.avgDocLen) : 1,
    chaptersMeta: Array.isArray(parsed.chaptersMeta) ? parsed.chaptersMeta : [],
    docs: parsed.docs,
    postings: cleanPostings,
  };
}

function saveIndexToCache(index, cacheDir) {
  if (!isValidIndexShape(index)) throw new Error('索引对象无效，无法保存缓存');
  const resolvedDir = path.resolve(cacheDir);
  fs.mkdirSync(resolvedDir, { recursive: true });
  const cachePath = getCacheFilePath(resolvedDir, index.bookId);
  try {
    if (fs.lstatSync(cachePath).isSymbolicLink()) {
      throw new Error('索引缓存文件不能是符号链接');
    }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const bytes = Buffer.from(serializeIndex(index), 'utf8');
  if (bytes.length > MAX_CACHE_BYTES) {
    throw new Error('索引缓存超出 64MB 上限');
  }
  FileWrite.atomicWrite(cachePath, bytes, {});
  touchMemoryCache(makeMemoryKey(resolvedDir, index.bookId), index);
  return { cachePath, bytes: bytes.length };
}

function loadIndexFromCache(cacheDir, bookId, opts = {}) {
  validateBookId(bookId);
  const resolvedDir = path.resolve(cacheDir);
  const memKey = makeMemoryKey(resolvedDir, bookId);
  const cachedMem = memoryCache.get(memKey);
  if (cachedMem && matchesFingerprint(cachedMem, opts)) {
    touchMemoryCache(memKey, cachedMem);
    return cachedMem;
  }

  const cachePath = getCacheFilePath(resolvedDir, bookId);
  try {
    if (fs.lstatSync(cachePath).isSymbolicLink()) return null;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    return null;
  }

  let snap;
  try {
    snap = FileWrite.readSnapshot(cachePath, fs, MAX_CACHE_BYTES);
  } catch {
    return null;
  }
  if (snap.absent || snap.tooLarge || !snap.bytes) return null;

  const parsed = deserializeIndex(snap.bytes.toString('utf8'), bookId);
  if (!parsed || !matchesFingerprint(parsed, opts)) return null;

  touchMemoryCache(memKey, parsed);
  return parsed;
}

function getOrBuildIndex({
  bookId,
  chapters,
  cacheDir = null,
  fileMtime = 0,
  fileSize = 0,
  forceRebuild = false,
} = {}) {
  validateBookId(bookId);
  const fingerprint = { fileMtime, fileSize };

  if (!forceRebuild) {
    const memKey = makeMemoryKey(cacheDir, bookId);
    const cachedMem = memoryCache.get(memKey);
    if (cachedMem && matchesFingerprint(cachedMem, fingerprint)) {
      touchMemoryCache(memKey, cachedMem);
      return { index: cachedMem, fromCache: true, cacheSource: 'memory' };
    }

    if (cacheDir) {
      const diskIndex = loadIndexFromCache(cacheDir, bookId, fingerprint);
      if (diskIndex) {
        return { index: diskIndex, fromCache: true, cacheSource: 'disk' };
      }
    }
  }

  const resolvedChapters = typeof chapters === 'function' ? chapters() : chapters;
  const index = buildBookIndex({ bookId, chapters: resolvedChapters, fileMtime, fileSize });
  if (cacheDir) {
    saveIndexToCache(index, cacheDir);
  } else {
    touchMemoryCache(makeMemoryKey(null, bookId), index);
  }
  return { index, fromCache: false, cacheSource: 'build' };
}

function invalidateCache(cacheDir, bookId) {
  validateBookId(bookId);
  memoryCache.delete(makeMemoryKey(cacheDir, bookId));
  memoryCache.delete(makeMemoryKey(null, bookId));
  if (cacheDir) {
    const cachePath = getCacheFilePath(cacheDir, bookId);
    try {
      const st = fs.lstatSync(cachePath);
      if (st.isFile()) fs.unlinkSync(cachePath);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
}

function clearMemoryCache() {
  memoryCache.clear();
}

function countOccurrences(haystack, needle, maxCount = 5) {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while (count < maxCount) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count++;
    pos = idx + needle.length;
  }
  return count;
}

function buildSnippet(text, normQuery, phrases, tokens, snippetChars) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const maxLen = Math.max(24, Number.isFinite(snippetChars) ? Math.floor(snippetChars) : 140);
  if (clean.length <= maxLen) return clean;

  const lower = clean.toLowerCase();
  let matchIdx = -1;
  let matchLen = 0;

  // 优先定位完整查询子串，其次定位最长词组或首个命中词条。
  if (normQuery && lower.includes(normQuery)) {
    matchIdx = lower.indexOf(normQuery);
    matchLen = normQuery.length;
  } else {
    for (const phrase of phrases) {
      const idx = lower.indexOf(phrase);
      if (idx !== -1) {
        matchIdx = idx;
        matchLen = phrase.length;
        break;
      }
    }
    if (matchIdx === -1) {
      for (const tok of tokens) {
        const idx = lower.indexOf(tok);
        if (idx !== -1) {
          matchIdx = idx;
          matchLen = tok.length;
          break;
        }
      }
    }
  }

  if (matchIdx === -1) {
    return clean.slice(0, maxLen - 1).trimEnd() + '…';
  }

  const budget = maxLen - 2; // 预留前后省略号空间
  const leftBudget = Math.max(12, Math.floor((budget - matchLen) * 0.35));
  let start = Math.max(0, matchIdx - leftBudget);
  let end = Math.min(clean.length, start + budget);
  if (end - start < budget && start > 0) {
    start = Math.max(0, end - budget);
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  let body = clean.slice(start, end).trim();
  const maxBodyLen = maxLen - prefix.length - suffix.length;
  if (body.length > maxBodyLen) {
    body = body.slice(0, Math.max(1, maxBodyLen)).trimEnd();
  }
  return prefix + body + suffix;
}

function searchBook(index, query, { limit = 8, chapterIndex = null, snippetChars = 140 } = {}) {
  if (!isValidIndexShape(index)) {
    throw new Error('无效的书籍检索索引');
  }
  const rawQuery = typeof query === 'string' ? query.trim() : '';
  if (!rawQuery) return [];

  const safeLimit = Math.max(1, Math.min(200, Number.isFinite(limit) ? Math.floor(limit) : 8));
  const filterChapter = Number.isSafeInteger(chapterIndex) && chapterIndex >= 0 ? chapterIndex : null;

  const normQuery = normalizeText(rawQuery).replace(/\s+/g, ' ').trim();
  const phrases = normQuery.split(/\s+/).filter(Boolean);
  const uniqueTokens = Array.from(new Set(tokenize(normQuery)));

  const N = index.docCount || index.docs.length;
  if (N === 0) return [];
  const avgdl = index.avgDocLen > 0 ? index.avgDocLen : 1;

  const scores = new Map();
  const matchedTokenCounts = new Map();

  for (const tok of uniqueTokens) {
    const postingList = index.postings[tok];
    if (!Array.isArray(postingList) || postingList.length === 0) continue;
    const df = postingList.length;
    const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));

    for (let i = 0; i < postingList.length; i++) {
      const [docId, tf] = postingList[i];
      const doc = index.docs[docId];
      if (!doc) continue;
      if (filterChapter !== null && doc.c !== filterChapter) continue;

      const dl = doc.l || 1;
      const bm25 = idf * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (dl / avgdl))));
      scores.set(docId, (scores.get(docId) || 0) + bm25);
      matchedTokenCounts.set(docId, (matchedTokenCounts.get(docId) || 0) + 1);
    }
  }

  // 单字中文查询或倒排未命中时，执行轻量精准子串兜底扫描，保证 100% 召回。
  const hasSingleCjkPhrase = phrases.some((ph) => ph.length === 1 && CJK_CHAR_RE.test(ph));
  if (scores.size === 0 || hasSingleCjkPhrase) {
    for (let docId = 0; docId < index.docs.length; docId++) {
      const doc = index.docs[docId];
      if (!doc) continue;
      if (filterChapter !== null && doc.c !== filterChapter) continue;
      const normBody = normalizeText(doc.x);
      const normTitle = normalizeText(doc.t);
      let hits = 0;
      for (const ph of phrases) {
        if (normBody.includes(ph) || normTitle.includes(ph)) hits++;
      }
      if (hits > 0 && !scores.has(docId)) {
        scores.set(docId, 0.5 * hits);
        matchedTokenCounts.set(docId, hits);
      }
    }
  }

  if (scores.size === 0) return [];

  const ranked = [];
  for (const [docId, baseScore] of scores.entries()) {
    const doc = index.docs[docId];
    const normBody = normalizeText(doc.x);
    const normTitle = normalizeText(doc.t);
    let score = baseScore;

    // 多词覆盖率加权：命中查询词越多排名越靠前。
    if (uniqueTokens.length > 1) {
      const coverage = (matchedTokenCounts.get(docId) || 0) / uniqueTokens.length;
      score *= (0.75 + 0.5 * coverage);
    }

    // 完整查询精准子串加权：显著拉开中文精准短语与零散 2-gram 误命中的差距。
    const exactBodyHits = countOccurrences(normBody, normQuery, 4);
    if (exactBodyHits > 0) {
      score = score * 1.45 + 3.0 + Math.min(3, exactBodyHits - 1) * 0.8;
    } else if (phrases.length > 1) {
      let phraseHitCount = 0;
      for (const ph of phrases) {
        if (ph.length >= 2 && normBody.includes(ph)) phraseHitCount++;
      }
      if (phraseHitCount > 0) {
        score += phraseHitCount * 1.2;
      }
    }

    // 标题命中加权（仅作用于章节首块或标题自身包含完整查询时）。
    if (normTitle.includes(normQuery)) {
      score += doc.b === 0 ? 2.6 : 0.6;
    } else if (doc.b === 0) {
      for (const ph of phrases) {
        if (ph.length >= 2 && normTitle.includes(ph)) {
          score += 0.9;
        }
      }
    }

    ranked.push({
      docId,
      doc,
      score: Number(score.toFixed(4)),
    });
  }

  ranked.sort((a, b) => (
    (b.score - a.score) ||
    (a.doc.c - b.doc.c) ||
    (a.doc.b - b.doc.b)
  ));

  return ranked.slice(0, safeLimit).map(({ doc, score }) => ({
    chapterIndex: doc.c,
    chapterTitle: doc.t,
    blockIndex: doc.b,
    page: doc.p,
    score,
    snippet: buildSnippet(doc.x, normQuery, phrases, uniqueTokens, snippetChars),
    anchorUri: buildAnchorUri(index.bookId, { ch: doc.c, block: doc.b, page: doc.p }),
  }));
}

module.exports = {
  SCHEMA_VERSION,
  tokenize,
  buildAnchorUri,
  buildBookIndex,
  serializeIndex,
  deserializeIndex,
  getCacheFilePath,
  saveIndexToCache,
  loadIndexFromCache,
  getOrBuildIndex,
  invalidateCache,
  clearMemoryCache,
  searchBook,
};
