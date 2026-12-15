// 阅读时长统计与日历热力图引擎：零外部依赖，实现基于 atomicWrite 的统计持久化、
// 按日与按书阅读会话增量累加、连续 N 天热力图分级、今日/本周/Streak/累计/Top5 汇总与旧 localStorage 迁移导入。
'use strict';

const fs = require('fs');
const p = fs.promises;
const path = require('path');
const FileWrite = require('../files/file-write');

const SCHEMA_VERSION = 1;
const MAX_STATS_BYTES = 16 * 1024 * 1024;
const DEFAULT_HEATMAP_DAYS = 180;
const MAX_HEATMAP_DAYS = 730;
const DEFAULT_TOP_BOOKS = 5;
const MAX_BOOK_TITLE_LEN = 240;
const MAX_SINGLE_SESSION_SECONDS = 24 * 60 * 60; // 单次会话合理上限 24 小时
const MAX_CONFLICT_RETRIES = 5;

// 热力图强度分级阈值（单位：分钟）：0=无阅读，1=(0,15)，2=[15,30)，3=[30,60)，4=[60,+∞)
const HEATMAP_THRESHOLDS_MINUTES = Object.freeze([0, 15, 30, 60]);

// =============================================================================
// 1. 纯日历日期工具（规避 UTC 偏移与夏令时抖动）
// =============================================================================

function pad2(n) {
  return n < 10 ? `0${n}` : String(n);
}

function isValidCalendarDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1970 || year > 2999 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && (dt.getUTCMonth() + 1) === month && dt.getUTCDate() === day;
}

function parseDateKeyParts(dateKey) {
  if (typeof dateKey !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!isValidCalendarDate(year, month, day)) return null;
  return { year, month, day };
}

function formatDateKey(input) {
  if (input == null || input === '') {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const parts = parseDateKeyParts(trimmed);
    if (parts) {
      return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw Error(`无效的日期格式：${input}`);
    }
    return `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}`;
  }
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) throw Error('无效的 Date 对象');
    return `${input.getFullYear()}-${pad2(input.getMonth() + 1)}-${pad2(input.getDate())}`;
  }
  if (typeof input === 'number' && Number.isFinite(input)) {
    const dt = new Date(input);
    if (Number.isNaN(dt.getTime())) throw Error('无效的时间戳');
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }
  throw Error('无效的日期输入');
}

function addDays(dateKey, deltaDays) {
  const parts = parseDateKeyParts(dateKey);
  if (!parts) throw Error(`无效的日期键：${dateKey}`);
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function getDayOfWeek(dateKey) {
  const parts = parseDateKeyParts(dateKey);
  if (!parts) throw Error(`无效的日期键：${dateKey}`);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function secondsToMinutes(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return round1(seconds / 60);
}

// =============================================================================
// 2. 数据结构规范化与热力图强度分级
// =============================================================================

function createEmptyStats() {
  return {
    schema: SCHEMA_VERSION,
    updatedAt: 0,
    legacyImportedAt: 0,
    daily: Object.create(null),
    books: Object.create(null),
  };
}

function sanitizeBookId(bookId) {
  const clean = String(bookId == null ? '' : bookId).trim();
  if (!clean || clean.length > 200) {
    throw Error('书籍标识 bookId 不能为空且不能超过 200 字符');
  }
  return clean;
}

function sanitizeBookTitle(bookTitle, fallbackId = '') {
  const clean = String(bookTitle == null ? '' : bookTitle)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, MAX_BOOK_TITLE_LEN);
  return clean || fallbackId;
}

function sanitizeNonNegativeNumber(value, fieldName, { max = Infinity, integer = false } = {}) {
  if (value == null || value === '') return 0;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0 || num > max) {
    throw Error(`${fieldName} 无效或超出允许范围`);
  }
  return integer ? Math.floor(num) : Math.round(num);
}

function unwrapStatsInput(input) {
  if (input && typeof input === 'object' && input.data && typeof input.data === 'object' && input.data.schema === SCHEMA_VERSION) {
    return input.data;
  }
  return input;
}

function normalizeStats(raw) {
  const base = createEmptyStats();
  if (raw == null) return base;
  const src = unwrapStatsInput(raw);
  if (typeof src !== 'object' || Array.isArray(src)) {
    throw Error('阅读统计数据格式无效');
  }
  if (src.schema != null && src.schema !== SCHEMA_VERSION) {
    throw Error(`不支持的阅读统计数据版本：${src.schema}`);
  }

  base.updatedAt = Number.isFinite(Number(src.updatedAt)) && Number(src.updatedAt) >= 0
    ? Math.floor(Number(src.updatedAt))
    : 0;
  base.legacyImportedAt = Number.isFinite(Number(src.legacyImportedAt)) && Number(src.legacyImportedAt) >= 0
    ? Math.floor(Number(src.legacyImportedAt))
    : 0;

  // 1. 规范化按书累计记录
  const rawBooks = src.books && typeof src.books === 'object' ? src.books : {};
  for (const [rawId, rawBook] of Object.entries(rawBooks)) {
    if (!rawId || !rawBook || typeof rawBook !== 'object') continue;
    const bookId = String(rawBook.bookId || rawId).trim();
    if (!bookId || bookId.length > 200) continue;
    const totalSeconds = Math.max(0, Math.round(Number(rawBook.totalSeconds) || 0));
    const legacySeconds = Math.max(0, Math.round(Number(rawBook.legacySeconds) || 0));
    const totalPagesRead = Math.max(0, Math.floor(Number(rawBook.totalPagesRead) || 0));
    const sessions = Math.max(0, Math.floor(Number(rawBook.sessions) || 0));
    const lastReadDate = parseDateKeyParts(rawBook.lastReadDate) ? rawBook.lastReadDate : '';
    const lastReadAt = Number.isFinite(Number(rawBook.lastReadAt)) && Number(rawBook.lastReadAt) > 0
      ? Math.floor(Number(rawBook.lastReadAt))
      : 0;
    base.books[bookId] = {
      bookId,
      bookTitle: sanitizeBookTitle(rawBook.bookTitle, bookId),
      totalSeconds: Math.max(totalSeconds, legacySeconds),
      legacySeconds,
      totalPagesRead,
      sessions,
      lastReadDate,
      lastReadAt,
    };
  }

  // 2. 规范化按日统计记录，并补齐缺失的按书索引
  const rawDaily = src.daily && typeof src.daily === 'object' ? src.daily : {};
  const derivedByBook = Object.create(null);

  for (const [dateKey, entry] of Object.entries(rawDaily)) {
    const parts = parseDateKeyParts(dateKey);
    if (!parts || !entry || typeof entry !== 'object') continue;
    const normKey = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
    const dayBooks = Object.create(null);
    let sumBookSec = 0;
    let sumBookPages = 0;
    let sumBookSessions = 0;

    if (entry.books && typeof entry.books === 'object') {
      for (const [bid, bEntry] of Object.entries(entry.books)) {
        const cleanBid = String(bid || '').trim();
        if (!cleanBid || !bEntry || typeof bEntry !== 'object') continue;
        const sec = Math.max(0, Math.round(Number(bEntry.seconds) || 0));
        const pages = Math.max(0, Math.floor(Number(bEntry.pagesRead) || 0));
        const sess = Math.max(0, Math.floor(Number(bEntry.sessions) || (sec > 0 || pages > 0 ? 1 : 0)));
        const title = sanitizeBookTitle(bEntry.bookTitle, cleanBid);
        if (sec === 0 && pages === 0 && sess === 0) continue;
        dayBooks[cleanBid] = { seconds: sec, pagesRead: pages, sessions: sess, bookTitle: title };
        sumBookSec += sec;
        sumBookPages += pages;
        sumBookSessions += sess;

        if (!derivedByBook[cleanBid]) {
          derivedByBook[cleanBid] = {
            bookId: cleanBid,
            bookTitle: title,
            seconds: 0,
            pagesRead: 0,
            sessions: 0,
            lastReadDate: '',
          };
        }
        derivedByBook[cleanBid].seconds += sec;
        derivedByBook[cleanBid].pagesRead += pages;
        derivedByBook[cleanBid].sessions += sess;
        if (title && title !== cleanBid) derivedByBook[cleanBid].bookTitle = title;
        if (!derivedByBook[cleanBid].lastReadDate || normKey > derivedByBook[cleanBid].lastReadDate) {
          derivedByBook[cleanBid].lastReadDate = normKey;
        }
      }
    }

    const seconds = Math.max(Math.round(Number(entry.seconds) || 0), sumBookSec);
    const pagesRead = Math.max(Math.floor(Number(entry.pagesRead) || 0), sumBookPages);
    const sessions = Math.max(Math.floor(Number(entry.sessions) || 0), sumBookSessions);
    if (seconds === 0 && pagesRead === 0 && sessions === 0 && Object.keys(dayBooks).length === 0) continue;

    base.daily[normKey] = {
      seconds,
      pagesRead,
      sessions,
      books: dayBooks,
    };
  }

  for (const [bid, derived] of Object.entries(derivedByBook)) {
    if (!base.books[bid]) {
      base.books[bid] = {
        bookId: bid,
        bookTitle: derived.bookTitle,
        totalSeconds: derived.seconds,
        legacySeconds: 0,
        totalPagesRead: derived.pagesRead,
        sessions: derived.sessions,
        lastReadDate: derived.lastReadDate,
        lastReadAt: 0,
      };
    } else {
      const existing = base.books[bid];
      existing.totalSeconds = Math.max(existing.totalSeconds, derived.seconds + existing.legacySeconds);
      existing.totalPagesRead = Math.max(existing.totalPagesRead, derived.pagesRead);
      existing.sessions = Math.max(existing.sessions, derived.sessions);
      if (!existing.lastReadDate || (derived.lastReadDate && derived.lastReadDate > existing.lastReadDate)) {
        existing.lastReadDate = derived.lastReadDate;
      }
    }
  }

  return base;
}

function serializeStats(stats) {
  // 将 Object.create(null) 转为稳定有序的普通对象以便确定性 JSON 序列化
  const sortedDaily = {};
  for (const dateKey of Object.keys(stats.daily).sort()) {
    const d = stats.daily[dateKey];
    const sortedBooks = {};
    for (const bid of Object.keys(d.books || {}).sort()) {
      sortedBooks[bid] = d.books[bid];
    }
    sortedDaily[dateKey] = {
      seconds: d.seconds,
      pagesRead: d.pagesRead,
      sessions: d.sessions,
      books: sortedBooks,
    };
  }
  const sortedBooks = {};
  for (const bid of Object.keys(stats.books).sort()) {
    sortedBooks[bid] = stats.books[bid];
  }
  return {
    schema: SCHEMA_VERSION,
    updatedAt: stats.updatedAt,
    legacyImportedAt: stats.legacyImportedAt,
    daily: sortedDaily,
    books: sortedBooks,
  };
}

/**
 * 将单日阅读秒数映射为 0~4 强度等级。
 */
function computeIntensityLevel(seconds) {
  const sec = Number(seconds);
  if (!Number.isFinite(sec) || sec <= 0) return 0;
  const minutes = sec / 60;
  if (minutes < HEATMAP_THRESHOLDS_MINUTES[1]) return 1;
  if (minutes < HEATMAP_THRESHOLDS_MINUTES[2]) return 2;
  if (minutes < HEATMAP_THRESHOLDS_MINUTES[3]) return 3;
  return 4;
}

// =============================================================================
// 3. 原子持久化（loadStats / saveStats）
// =============================================================================

async function resolveStatsPath(statsFile, { ensureDir = false } = {}) {
  if (typeof statsFile !== 'string' || !statsFile.trim() || !path.isAbsolute(statsFile)) {
    throw Error('统计文件路径 statsFile 必须是有效的绝对路径');
  }
  const resolved = path.resolve(statsFile);
  const dir = path.dirname(resolved);
  if (ensureDir) {
    await p.mkdir(dir, { recursive: true });
  }
  try {
    const lst = await p.lstat(resolved);
    if (lst.isSymbolicLink()) {
      throw Error('统计文件不能是符号链接');
    }
    if (!lst.isFile()) {
      throw Error('统计文件路径不是普通文件');
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return resolved;
}

async function loadStats(statsFile) {
  const filePath = await resolveStatsPath(statsFile, { ensureDir: false });
  const snap = FileWrite.readSnapshot(filePath, fs, MAX_STATS_BYTES);
  if (snap.tooLarge) {
    throw Error('阅读统计文件超过 16MB 读取上限，原文件已保留');
  }
  if (snap.absent) {
    return {
      filePath,
      data: createEmptyStats(),
      version: snap.version,
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(snap.bytes.toString('utf8'));
  } catch {
    throw Error('阅读统计文件无法解析，原文件已保留');
  }
  return {
    filePath,
    data: normalizeStats(parsed),
    version: snap.version,
  };
}

async function saveStats(statsFile, data, expectedVersion = null) {
  const filePath = await resolveStatsPath(statsFile, { ensureDir: true });
  const normalized = normalizeStats(data);
  if (!normalized.updatedAt) normalized.updatedAt = Date.now();
  const payload = serializeStats(normalized);
  const bytes = Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  if (bytes.length > MAX_STATS_BYTES) {
    throw Error('阅读统计文件超过 16MB 写入上限');
  }
  const condition = expectedVersion ? { expectedVersion, requireVersion: true } : {};
  const result = FileWrite.atomicWrite(filePath, bytes, condition);
  return {
    filePath,
    data: normalized,
    version: result.version,
  };
}

// =============================================================================
// 4. 会话增量累加与旧 localStorage 数据迁移
// =============================================================================

function applyReadingSession(data, { bookId, bookTitle = '', seconds = 0, pagesRead = 0, date, now } = {}) {
  const next = normalizeStats(data);
  const cleanBookId = sanitizeBookId(bookId);
  const cleanSeconds = sanitizeNonNegativeNumber(seconds, '阅读秒数 seconds', { max: MAX_SINGLE_SESSION_SECONDS });
  const cleanPages = sanitizeNonNegativeNumber(pagesRead, '阅读页数 pagesRead', { max: 100000, integer: true });
  const dateKey = formatDateKey(date != null ? date : now);
  const ts = now != null && Number.isFinite(Number(now)) ? Math.floor(Number(now)) : Date.now();

  if (cleanSeconds === 0 && cleanPages === 0) {
    return next;
  }

  const prevBook = next.books[cleanBookId];
  const resolvedTitle = sanitizeBookTitle(bookTitle, prevBook ? prevBook.bookTitle : cleanBookId);

  if (!next.daily[dateKey]) {
    next.daily[dateKey] = {
      seconds: 0,
      pagesRead: 0,
      sessions: 0,
      books: Object.create(null),
    };
  }
  const day = next.daily[dateKey];
  day.seconds += cleanSeconds;
  day.pagesRead += cleanPages;
  day.sessions += 1;

  if (!day.books[cleanBookId]) {
    day.books[cleanBookId] = {
      seconds: 0,
      pagesRead: 0,
      sessions: 0,
      bookTitle: resolvedTitle,
    };
  }
  day.books[cleanBookId].seconds += cleanSeconds;
  day.books[cleanBookId].pagesRead += cleanPages;
  day.books[cleanBookId].sessions += 1;
  if (resolvedTitle) {
    day.books[cleanBookId].bookTitle = resolvedTitle;
  }

  if (!prevBook) {
    next.books[cleanBookId] = {
      bookId: cleanBookId,
      bookTitle: resolvedTitle,
      totalSeconds: cleanSeconds,
      legacySeconds: 0,
      totalPagesRead: cleanPages,
      sessions: 1,
      lastReadDate: dateKey,
      lastReadAt: ts,
    };
  } else {
    prevBook.bookTitle = resolvedTitle || prevBook.bookTitle;
    prevBook.totalSeconds += cleanSeconds;
    prevBook.totalPagesRead += cleanPages;
    prevBook.sessions += 1;
    if (!prevBook.lastReadDate || dateKey >= prevBook.lastReadDate) {
      prevBook.lastReadDate = dateKey;
    }
    prevBook.lastReadAt = Math.max(prevBook.lastReadAt || 0, ts);
  }

  next.updatedAt = ts;
  return next;
}

function parseLegacyBookMap(rawMap) {
  if (rawMap == null) return Object.create(null);
  let source = rawMap;
  if (typeof source === 'string') {
    const trimmed = source.trim();
    if (!trimmed) return Object.create(null);
    try {
      source = JSON.parse(trimmed);
    } catch {
      throw Error('旧阅读时长数据 JSON 无法解析');
    }
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw Error('旧阅读时长数据必须是对象映射或 JSON 字符串');
  }
  return source;
}

function applyLegacyBookSeconds(data, legacyMap, { now } = {}) {
  const next = normalizeStats(data);
  const parsedMap = parseLegacyBookMap(legacyMap);
  const ts = now != null && Number.isFinite(Number(now)) ? Math.floor(Number(now)) : Date.now();

  let importedBooks = 0;
  let skippedEntries = 0;
  let addedSeconds = 0;

  for (const [rawBookId, rawVal] of Object.entries(parsedMap)) {
    const bookId = String(rawBookId || '').trim();
    if (!bookId || bookId.length > 200) {
      skippedEntries++;
      continue;
    }

    let incomingSeconds = NaN;
    let incomingTitle = '';
    if (typeof rawVal === 'number' || typeof rawVal === 'string') {
      incomingSeconds = Number(rawVal);
    } else if (rawVal && typeof rawVal === 'object') {
      const candidate = rawVal.seconds != null ? rawVal.seconds : rawVal.totalSeconds;
      incomingSeconds = Number(candidate);
      incomingTitle = rawVal.bookTitle || rawVal.title || '';
    }

    if (!Number.isFinite(incomingSeconds) || incomingSeconds <= 0) {
      skippedEntries++;
      continue;
    }

    const sec = Math.round(incomingSeconds);
    const existing = next.books[bookId];
    if (!existing) {
      next.books[bookId] = {
        bookId,
        bookTitle: sanitizeBookTitle(incomingTitle, bookId),
        totalSeconds: sec,
        legacySeconds: sec,
        totalPagesRead: 0,
        sessions: 0,
        lastReadDate: '',
        lastReadAt: 0,
      };
      importedBooks++;
      addedSeconds += sec;
    } else {
      if (incomingTitle && existing.bookTitle === bookId) {
        existing.bookTitle = sanitizeBookTitle(incomingTitle, bookId);
      }
      // 幂等导入：仅补齐高于历史已导入秒数的增量部分，防止重复迁移翻倍统计
      const prevLegacy = existing.legacySeconds || 0;
      if (sec > prevLegacy) {
        const delta = sec - prevLegacy;
        existing.legacySeconds = sec;
        existing.totalSeconds += delta;
        importedBooks++;
        addedSeconds += delta;
      }
    }
  }

  if (addedSeconds > 0 || !next.legacyImportedAt) {
    next.legacyImportedAt = ts;
    next.updatedAt = ts;
  }

  return {
    data: next,
    importedBooks,
    skippedEntries,
    addedSeconds,
  };
}

async function mutateStatsFile(statsFile, mutator) {
  let lastError = null;
  for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt++) {
    const loaded = await loadStats(statsFile);
    const outcome = mutator(loaded.data);
    try {
      const saved = await saveStats(statsFile, outcome.data, loaded.version);
      return {
        ...outcome,
        data: saved.data,
        version: saved.version,
        filePath: saved.filePath,
      };
    } catch (err) {
      if (err && err.code === 'VERSION_CONFLICT') {
        lastError = err;
        continue;
      }
      throw err;
    }
  }
  throw lastError || Error('并发写入阅读统计冲突，重试已耗尽');
}

/**
 * 增量记录单次阅读会话：
 * - 传 (statsFile, session)：原子加载、累加并落盘，返回 Promise<{ data, version, filePath, date }>
 * - 传 (data, session)：纯内存累加，返回更新后的 stats data
 * - 传 ({ statsFile?, data?, bookId, bookTitle, seconds, pagesRead, date })：自动按是否含 statsFile 分流
 */
function recordReadingSession(firstArg, secondArg) {
  if (typeof firstArg === 'string') {
    const entry = secondArg || {};
    const dateKey = formatDateKey(entry.date != null ? entry.date : entry.now);
    return mutateStatsFile(firstArg, (data) => ({
      data: applyReadingSession(data, entry),
      date: dateKey,
    }));
  }

  if (secondArg !== undefined) {
    return applyReadingSession(firstArg, secondArg);
  }

  if (firstArg && typeof firstArg === 'object') {
    if (typeof firstArg.statsFile === 'string' && firstArg.statsFile.trim()) {
      const dateKey = formatDateKey(firstArg.date != null ? firstArg.date : firstArg.now);
      return mutateStatsFile(firstArg.statsFile, (data) => ({
        data: applyReadingSession(data, firstArg),
        date: dateKey,
      }));
    }
    return applyReadingSession(firstArg.data || createEmptyStats(), firstArg);
  }

  throw Error('recordReadingSession 参数无效');
}

/**
 * 从旧 localStorage 单书秒数映射迁移导入历史阅读时长（天然幂等防重复翻倍）：
 * - 传 (statsFile, map, opts)：原子加载、合并并落盘，返回 Promise<{ data, version, filePath, importedBooks, skippedEntries, addedSeconds }>
 * - 传 (data, map, opts)：纯内存合并，返回更新后的 stats data
 * - 传 (map)：从空统计初始化导入，返回 stats data
 */
function importLegacyBookSeconds(firstArg, secondArg, thirdArg) {
  if (typeof firstArg === 'string' && secondArg !== undefined) {
    return mutateStatsFile(firstArg, (data) => applyLegacyBookSeconds(data, secondArg, thirdArg));
  }
  if (secondArg !== undefined) {
    return applyLegacyBookSeconds(firstArg, secondArg, thirdArg).data;
  }
  return applyLegacyBookSeconds(createEmptyStats(), firstArg).data;
}

// =============================================================================
// 5. 日历热力图与阅读汇总指标
// =============================================================================

/**
 * 生成连续 N 天每日阅读分钟数与 0~4 强度等级数组（按日期升序，末尾为 now 所在日）。
 */
function getHeatmapData(data, { days = DEFAULT_HEATMAP_DAYS, now } = {}) {
  const stats = normalizeStats(data);
  const count = Number(days);
  if (!Number.isInteger(count) || count < 1 || count > MAX_HEATMAP_DAYS) {
    throw Error(`热力图天数 days 须为 1~${MAX_HEATMAP_DAYS} 的整数`);
  }

  const endDate = formatDateKey(now);
  const startDate = addDays(endDate, -(count - 1));
  const series = [];

  for (let i = 0; i < count; i++) {
    const date = addDays(startDate, i);
    const entry = stats.daily[date];
    const seconds = entry ? entry.seconds : 0;
    const pagesRead = entry ? entry.pagesRead : 0;
    const sessions = entry ? entry.sessions : 0;
    series.push({
      date,
      dayOfWeek: getDayOfWeek(date),
      seconds,
      minutes: secondsToMinutes(seconds),
      pagesRead,
      sessions,
      level: computeIntensityLevel(seconds),
    });
  }

  return series;
}

function computeStreaks(daily, todayKey) {
  const activeDates = Object.keys(daily)
    .filter((d) => daily[d] && daily[d].seconds > 0)
    .sort();

  if (activeDates.length === 0) {
    return { streak: 0, longestStreak: 0, activeDays: 0 };
  }

  // 历史最长连续天数（统计截止至 todayKey，忽略异常未来日期）
  const validDates = activeDates.filter((d) => d <= todayKey);
  let longestStreak = 0;
  let running = 0;
  let prev = '';
  for (const d of validDates) {
    if (prev && addDays(prev, 1) === d) {
      running++;
    } else {
      running = 1;
    }
    if (running > longestStreak) longestStreak = running;
    prev = d;
  }

  // 当前连续阅读天数：今日已读则从今日倒推；今日未读但昨日已读则保留至今日结束前
  let cursor = '';
  if (daily[todayKey] && daily[todayKey].seconds > 0) {
    cursor = todayKey;
  } else {
    const yesterday = addDays(todayKey, -1);
    if (daily[yesterday] && daily[yesterday].seconds > 0) {
      cursor = yesterday;
    }
  }

  let streak = 0;
  while (cursor && daily[cursor] && daily[cursor].seconds > 0) {
    streak++;
    cursor = addDays(cursor, -1);
  }

  return {
    streak,
    longestStreak,
    activeDays: validDates.length,
  };
}

/**
 * 汇总今日阅读分钟、本周阅读分钟（周一至今日）、连续阅读天数（streak）、累计阅读时长与最常读书籍 Top 5。
 */
function getSummaryStats(data, { now, topLimit = DEFAULT_TOP_BOOKS } = {}) {
  const stats = normalizeStats(data);
  const todayKey = formatDateKey(now);
  const limit = Number.isInteger(topLimit) && topLimit >= 0 ? topLimit : DEFAULT_TOP_BOOKS;

  const todayEntry = stats.daily[todayKey];
  const todaySeconds = todayEntry ? todayEntry.seconds : 0;
  const todayPagesRead = todayEntry ? todayEntry.pagesRead : 0;

  // 自然周（ISO 周一为起点）
  const offsetFromMonday = (getDayOfWeek(todayKey) + 6) % 7;
  const weekStartKey = addDays(todayKey, -offsetFromMonday);
  let weekSeconds = 0;
  let weekPagesRead = 0;
  for (let i = 0; i <= offsetFromMonday; i++) {
    const d = addDays(weekStartKey, i);
    const entry = stats.daily[d];
    if (entry) {
      weekSeconds += entry.seconds;
      weekPagesRead += entry.pagesRead;
    }
  }

  // 滚动近 7 天
  let last7DaysSeconds = 0;
  for (let i = 0; i < 7; i++) {
    const d = addDays(todayKey, -i);
    const entry = stats.daily[d];
    if (entry) last7DaysSeconds += entry.seconds;
  }

  const { streak, longestStreak, activeDays } = computeStreaks(stats.daily, todayKey);

  // 累计阅读时长与最常读书籍 Top N
  const bookList = Object.values(stats.books);
  let totalBookSeconds = 0;
  let totalBookPages = 0;
  let totalBookSessions = 0;
  let totalLegacySeconds = 0;

  for (const book of bookList) {
    totalBookSeconds += book.totalSeconds;
    totalBookPages += book.totalPagesRead;
    totalBookSessions += book.sessions;
    totalLegacySeconds += book.legacySeconds || 0;
  }

  let totalDailySeconds = 0;
  let totalDailyPages = 0;
  let totalDailySessions = 0;
  for (const entry of Object.values(stats.daily)) {
    totalDailySeconds += entry.seconds;
    totalDailyPages += entry.pagesRead;
    totalDailySessions += entry.sessions;
  }

  const totalSeconds = Math.max(totalBookSeconds, totalDailySeconds + totalLegacySeconds);
  const totalPagesRead = Math.max(totalBookPages, totalDailyPages);
  const totalSessions = Math.max(totalBookSessions, totalDailySessions);

  const rankedBooks = bookList
    .filter((b) => b.totalSeconds > 0)
    .sort((a, b) => {
      if (b.totalSeconds !== a.totalSeconds) return b.totalSeconds - a.totalSeconds;
      if (b.sessions !== a.sessions) return b.sessions - a.sessions;
      if (b.lastReadAt !== a.lastReadAt) return b.lastReadAt - a.lastReadAt;
      return a.bookId.localeCompare(b.bookId);
    });

  const topBooks = rankedBooks.slice(0, limit).map((b) => ({
    bookId: b.bookId,
    bookTitle: b.bookTitle,
    totalSeconds: b.totalSeconds,
    totalMinutes: secondsToMinutes(b.totalSeconds),
    totalPagesRead: b.totalPagesRead,
    sessions: b.sessions,
    lastReadDate: b.lastReadDate,
    share: totalSeconds > 0 ? round2(b.totalSeconds / totalSeconds) : 0,
  }));

  return {
    asOfDate: todayKey,
    todaySeconds,
    todayMinutes: secondsToMinutes(todaySeconds),
    todayPagesRead,
    weekStartDate: weekStartKey,
    weekSeconds,
    weekMinutes: secondsToMinutes(weekSeconds),
    weekPagesRead,
    last7DaysSeconds,
    last7DaysMinutes: secondsToMinutes(last7DaysSeconds),
    streak,
    currentStreak: streak,
    longestStreak,
    activeDays,
    totalSeconds,
    totalMinutes: secondsToMinutes(totalSeconds),
    totalHours: round2(totalSeconds / 3600),
    totalPagesRead,
    totalSessions,
    bookCount: rankedBooks.length,
    topBooks,
  };
}

/**
 * 绑定到指定 <statsFile> 的持久化统计存储实例。
 */
function createStatsStore(statsFile) {
  if (typeof statsFile !== 'string' || !statsFile.trim() || !path.isAbsolute(statsFile)) {
    throw Error('statsFile 必须是有效的绝对路径');
  }
  const targetFile = path.resolve(statsFile);
  return {
    filePath: targetFile,
    load: () => loadStats(targetFile),
    save: (data, expectedVersion) => saveStats(targetFile, data, expectedVersion),
    recordReadingSession: (session) => recordReadingSession(targetFile, session),
    importLegacyBookSeconds: (map, opts) => importLegacyBookSeconds(targetFile, map, opts),
    async getHeatmapData(opts) {
      const { data } = await loadStats(targetFile);
      return getHeatmapData(data, opts);
    },
    async getSummaryStats(opts) {
      const { data } = await loadStats(targetFile);
      return getSummaryStats(data, opts);
    },
  };
}

module.exports = {
  SCHEMA_VERSION,
  MAX_STATS_BYTES,
  DEFAULT_HEATMAP_DAYS,
  DEFAULT_TOP_BOOKS,
  HEATMAP_THRESHOLDS_MINUTES,
  formatDateKey,
  addDays,
  computeIntensityLevel,
  createEmptyStats,
  normalizeStats,
  loadStats,
  saveStats,
  recordReadingSession,
  importLegacyBookSeconds,
  getHeatmapData,
  getSummaryStats,
  createStatsStore,
};
