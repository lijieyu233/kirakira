// 间隔复习闪卡与费曼抽查引擎：零外部依赖，实现 SM-2 / 简化 FSRS 四档记忆曲线调度、
// 伴读目录 flashcards.json 原子读写与跨书今日待复习队列汇总。
'use strict';

const fs = require('fs');
const p = fs.promises;
const path = require('path');
const { randomUUID } = require('crypto');
const FileWrite = require('../files/file-write');

const FLASHCARDS_FILENAME = 'flashcards.json';
const SCHEMA_VERSION = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
const AGAIN_DELAY_MS = 10 * 60 * 1000; // 点「重来」后 10 分钟内重现巩固
const DEFAULT_EASE_FACTOR = 2.5;
const MIN_EASE_FACTOR = 1.3;
const MAX_EASE_FACTOR = 4.0;
const EASY_BONUS = 1.3;
const MAX_CARDS_PER_DECK = 5000;
const MAX_DECK_BYTES = 16 * 1024 * 1024;
const MAX_HISTORY_ENTRIES = 50;
const VALID_CARD_TYPES = new Set(['basic', 'feynman', 'cloze']);
const VALID_STATES = new Set(['new', 'learning', 'review', 'relearning']);

const RATINGS = Object.freeze({
  AGAIN: 1,
  HARD: 2,
  GOOD: 3,
  EASY: 4,
});

const RATING_LABELS = Object.freeze({
  1: '重来',
  2: '困难',
  3: '良好',
  4: '简单',
});

const RATING_ALIASES = Object.freeze({
  1: 1,
  again: 1,
  重来: 1,
  2: 2,
  hard: 2,
  困难: 2,
  3: 3,
  good: 3,
  良好: 3,
  4: 4,
  easy: 4,
  简单: 4,
});

function round2(n) {
  return Math.round(n * 100) / 100;
}

function normalizeNow(now) {
  const ts = now == null ? Date.now() : Number(now);
  if (!Number.isFinite(ts) || ts < 0) throw Error('无效的时间戳');
  return Math.floor(ts);
}

function normalizeRating(rating) {
  const key = typeof rating === 'string' ? rating.trim().toLowerCase() : rating;
  const resolved = RATING_ALIASES[key];
  if (!resolved) {
    throw Error('无效的复习评分，应为 1(重来)/2(困难)/3(良好)/4(简单)');
  }
  return resolved;
}

function sanitizeText(value, fieldName, maxLen, { required = false } = {}) {
  const str = value == null ? '' : String(value).trim();
  if (required && !str) throw Error(`${fieldName}不能为空`);
  if (str.length > maxLen) throw Error(`${fieldName}超过 ${maxLen} 字长度限制`);
  return str;
}

function sanitizeTags(tags) {
  if (tags == null) return [];
  const raw = Array.isArray(tags) ? tags : String(tags).split(/[,，、;；]/);
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const clean = String(item || '').trim().slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

function normalizeCard(raw, fallbackNow = Date.now()) {
  if (!raw || typeof raw !== 'object') throw Error('闪卡数据格式无效');
  const now = normalizeNow(fallbackNow);
  const id = typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(raw.id.trim())
    ? raw.id.trim()
    : 'fc-' + randomUUID();
  const front = sanitizeText(raw.front, '卡片正面', 4000, { required: true });
  const back = sanitizeText(raw.back, '卡片背面', 10000, { required: true });
  const sourceQuote = sanitizeText(raw.sourceQuote, '原文摘录', 4000);
  const anchorUri = sanitizeText(raw.anchorUri, '原文锚点', 512);
  const tags = sanitizeTags(raw.tags);
  const cardType = VALID_CARD_TYPES.has(raw.cardType) ? raw.cardType : 'basic';

  const easeRaw = Number(raw.easeFactor);
  const easeFactor = Number.isFinite(easeRaw)
    ? Math.min(MAX_EASE_FACTOR, Math.max(MIN_EASE_FACTOR, round2(easeRaw)))
    : DEFAULT_EASE_FACTOR;
  const intervalRaw = Number(raw.intervalDays);
  const intervalDays = Number.isFinite(intervalRaw) && intervalRaw >= 0 ? round2(intervalRaw) : 0;
  const reps = Number.isSafeInteger(raw.reps) && raw.reps >= 0 ? raw.reps : 0;
  const lapses = Number.isSafeInteger(raw.lapses) && raw.lapses >= 0 ? raw.lapses : 0;
  const state = VALID_STATES.has(raw.state)
    ? raw.state
    : (reps > 0 ? 'review' : (lapses > 0 ? 'relearning' : 'new'));

  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Math.floor(Number(raw.createdAt)) : now;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Math.floor(Number(raw.updatedAt)) : createdAt;
  const dueAt = Number.isFinite(Number(raw.dueAt)) ? Math.floor(Number(raw.dueAt)) : createdAt;
  const lastReviewedAt = raw.lastReviewedAt != null && Number.isFinite(Number(raw.lastReviewedAt))
    ? Math.floor(Number(raw.lastReviewedAt))
    : null;

  const history = Array.isArray(raw.history)
    ? raw.history
      .filter((h) => h && typeof h === 'object' && RATING_ALIASES[h.rating] && Number.isFinite(Number(h.reviewedAt)))
      .slice(-MAX_HISTORY_ENTRIES)
      .map((h) => ({
        rating: RATING_ALIASES[h.rating],
        reviewedAt: Math.floor(Number(h.reviewedAt)),
        intervalDays: Number.isFinite(Number(h.intervalDays)) ? round2(Number(h.intervalDays)) : 0,
        easeFactor: Number.isFinite(Number(h.easeFactor)) ? round2(Number(h.easeFactor)) : DEFAULT_EASE_FACTOR,
      }))
    : [];

  return {
    id,
    front,
    back,
    sourceQuote,
    anchorUri,
    tags,
    cardType,
    easeFactor,
    intervalDays,
    reps,
    lapses,
    state,
    dueAt,
    lastReviewedAt,
    createdAt,
    updatedAt,
    history,
  };
}

/**
 * 标准 SM-2 / 简化 FSRS 4 档评分调度核心（纯函数，不修改原对象）。
 * 评分档位：
 *   1 (Again / 重来)：重置 reps=0、lapses+1、easeFactor -0.20（下限 1.3）、10 分钟后重现。
 *   2 (Hard  / 困难)：easeFactor -0.15（下限 1.3）、间隔温和递增（1.2x 且至少 +1 天，避免原地停滞）。
 *   3 (Good  / 良好)：标准 SM-2 曲线（首轮 1 天 -> 二轮 6 天 -> 后续 intervalDays * easeFactor）。
 *   4 (Easy  / 简单)：easeFactor +0.15（上限 4.0）、首轮 4 天 -> 二轮 10 天 -> 后续 * easeFactor * 1.3。
 */
function scheduleCard(card, ratingInput, nowInput = Date.now()) {
  const now = normalizeNow(nowInput);
  const rating = normalizeRating(ratingInput);
  const prev = {
    easeFactor: Number.isFinite(Number(card?.easeFactor))
      ? Math.min(MAX_EASE_FACTOR, Math.max(MIN_EASE_FACTOR, round2(Number(card.easeFactor))))
      : DEFAULT_EASE_FACTOR,
    intervalDays: Number.isFinite(Number(card?.intervalDays)) && Number(card.intervalDays) >= 0
      ? round2(Number(card.intervalDays))
      : 0,
    reps: Number.isSafeInteger(card?.reps) && card.reps >= 0 ? card.reps : 0,
    lapses: Number.isSafeInteger(card?.lapses) && card.lapses >= 0 ? card.lapses : 0,
    state: VALID_STATES.has(card?.state) ? card.state : 'new',
  };

  let easeFactor = prev.easeFactor;
  let intervalDays = prev.intervalDays;
  let reps = prev.reps;
  let lapses = prev.lapses;
  let state = prev.state;
  let dueAt = now;

  if (rating === RATINGS.AGAIN) {
    easeFactor = Math.max(MIN_EASE_FACTOR, round2(prev.easeFactor - 0.2));
    reps = 0;
    lapses = prev.lapses + 1;
    intervalDays = 0;
    state = prev.reps > 0 || prev.state === 'review' || prev.state === 'relearning' ? 'relearning' : 'learning';
    dueAt = now + AGAIN_DELAY_MS;
  } else if (rating === RATINGS.HARD) {
    easeFactor = Math.max(MIN_EASE_FACTOR, round2(prev.easeFactor - 0.15));
    if (prev.reps === 0) {
      intervalDays = 1;
    } else if (prev.reps === 1) {
      intervalDays = Math.max(2, Math.round(Math.max(1, prev.intervalDays) * 1.2));
    } else {
      intervalDays = Math.max(prev.intervalDays + 1, Math.round(prev.intervalDays * 1.2));
    }
    reps = prev.reps + 1;
    state = 'review';
    dueAt = now + Math.round(intervalDays * DAY_MS);
  } else if (rating === RATINGS.GOOD) {
    if (prev.reps === 0) {
      intervalDays = 1;
    } else if (prev.reps === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.max(prev.intervalDays + 1, Math.round(prev.intervalDays * easeFactor));
    }
    reps = prev.reps + 1;
    state = 'review';
    dueAt = now + Math.round(intervalDays * DAY_MS);
  } else if (rating === RATINGS.EASY) {
    easeFactor = Math.min(MAX_EASE_FACTOR, round2(prev.easeFactor + 0.15));
    if (prev.reps === 0) {
      intervalDays = 4;
    } else if (prev.reps === 1) {
      intervalDays = 10;
    } else {
      intervalDays = Math.max(prev.intervalDays + 2, Math.round(prev.intervalDays * easeFactor * EASY_BONUS));
    }
    reps = prev.reps + 1;
    state = 'review';
    dueAt = now + Math.round(intervalDays * DAY_MS);
  }

  return {
    easeFactor,
    intervalDays,
    reps,
    lapses,
    state,
    dueAt,
    lastReviewedAt: now,
    rating,
    ratingLabel: RATING_LABELS[rating],
  };
}

function previewIntervals(card, now = Date.now()) {
  const ts = normalizeNow(now);
  return {
    1: scheduleCard(card, 1, ts),
    2: scheduleCard(card, 2, ts),
    3: scheduleCard(card, 3, ts),
    4: scheduleCard(card, 4, ts),
  };
}

function getTodayRange(nowInput = Date.now()) {
  const ts = normalizeNow(nowInput);
  const d = new Date(ts);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
  return { start, end };
}

async function resolveDeckFile(companionDir, { ensureDir = false } = {}) {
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
  const filePath = path.join(realDir, FLASHCARDS_FILENAME);
  if (dirExists) {
    try {
      const fst = await p.lstat(filePath);
      if (fst.isSymbolicLink()) throw Error('闪卡文件 flashcards.json 不能是符号链接');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  return { dir: realDir, dirExists, filePath };
}

async function loadDeck(companionDir) {
  const loc = await resolveDeckFile(companionDir, { ensureDir: false });
  if (!loc.dirExists) {
    return {
      filePath: loc.filePath,
      schema: SCHEMA_VERSION,
      bookId: '',
      bookTitle: '',
      updatedAt: 0,
      cards: [],
      version: { schema: 1, target: loc.filePath, absent: true },
    };
  }
  const snap = FileWrite.readSnapshot(loc.filePath, fs, MAX_DECK_BYTES);
  if (snap.tooLarge) throw Error('闪卡文件超过 16MB 读取上限');
  if (snap.absent) {
    return {
      filePath: loc.filePath,
      schema: SCHEMA_VERSION,
      bookId: '',
      bookTitle: '',
      updatedAt: 0,
      cards: [],
      version: snap.version,
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(snap.bytes.toString('utf8'));
  } catch {
    throw Error('闪卡文件 flashcards.json 无法解析，原文件已保留');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.schema !== SCHEMA_VERSION || !Array.isArray(parsed.cards)) {
    throw Error('闪卡文件格式不兼容，原文件已保留');
  }
  const seen = new Set();
  const cards = [];
  for (const item of parsed.cards) {
    const card = normalizeCard(item);
    if (seen.has(card.id)) throw Error('闪卡文件包含重复卡片标识：' + card.id);
    seen.add(card.id);
    cards.push(card);
  }
  return {
    filePath: loc.filePath,
    schema: SCHEMA_VERSION,
    bookId: typeof parsed.bookId === 'string' ? parsed.bookId : '',
    bookTitle: typeof parsed.bookTitle === 'string' ? parsed.bookTitle : '',
    updatedAt: Number.isFinite(Number(parsed.updatedAt)) ? Math.floor(Number(parsed.updatedAt)) : 0,
    cards,
    version: snap.version,
  };
}

async function saveDeck(companionDir, deck, expectedVersion = null) {
  if (!deck || !Array.isArray(deck.cards)) throw Error('闪卡牌组数据无效');
  if (deck.cards.length > MAX_CARDS_PER_DECK) {
    throw Error(`单本书最多保存 ${MAX_CARDS_PER_DECK} 张闪卡`);
  }
  const loc = await resolveDeckFile(companionDir, { ensureDir: true });
  const now = Date.now();
  const payload = {
    schema: SCHEMA_VERSION,
    bookId: typeof deck.bookId === 'string' ? deck.bookId : '',
    bookTitle: typeof deck.bookTitle === 'string' ? deck.bookTitle : '',
    updatedAt: now,
    cards: deck.cards.map((c) => normalizeCard(c, now)),
  };
  const bytes = Buffer.from(JSON.stringify(payload, null, 2) + '\n', 'utf8');
  if (bytes.length > MAX_DECK_BYTES) throw Error('闪卡文件超过 16MB 写入上限');

  const condition = expectedVersion
    ? (expectedVersion.absent ? { expectedAbsent: true } : { expectedVersion, requireVersion: true })
    : {};
  const result = FileWrite.atomicWrite(loc.filePath, bytes, condition);
  return {
    filePath: loc.filePath,
    version: result.version,
    count: payload.cards.length,
    updatedAt: payload.updatedAt,
  };
}

async function addCard(companionDir, cardInput, opts = {}) {
  const deck = await loadDeck(companionDir);
  if (deck.cards.length >= MAX_CARDS_PER_DECK) {
    throw Error(`单本书最多保存 ${MAX_CARDS_PER_DECK} 张闪卡`);
  }
  const now = normalizeNow(cardInput?.now ?? opts.now);
  const card = normalizeCard({
    ...cardInput,
    reps: 0,
    lapses: 0,
    intervalDays: 0,
    easeFactor: DEFAULT_EASE_FACTOR,
    state: 'new',
    dueAt: cardInput?.dueAt != null ? cardInput.dueAt : now,
    lastReviewedAt: null,
    createdAt: now,
    updatedAt: now,
    history: [],
  }, now);
  if (deck.cards.some((c) => c.id === card.id)) {
    throw Error('闪卡标识已存在：' + card.id);
  }
  const nextDeck = {
    ...deck,
    bookId: opts.bookId ?? deck.bookId,
    bookTitle: opts.bookTitle ?? deck.bookTitle,
    cards: [...deck.cards, card],
  };
  const saved = await saveDeck(companionDir, nextDeck, deck.version);
  return {
    card,
    deck: { ...nextDeck, updatedAt: saved.updatedAt, version: saved.version },
    version: saved.version,
  };
}

async function updateCard(companionDir, cardId, patch = {}, opts = {}) {
  if (typeof cardId !== 'string' || !cardId.trim()) throw Error('无效的闪卡标识');
  const deck = await loadDeck(companionDir);
  const idx = deck.cards.findIndex((c) => c.id === cardId);
  if (idx === -1) throw Error('未找到指定闪卡：' + cardId);
  const now = normalizeNow(opts.now);
  const current = deck.cards[idx];
  const merged = {
    ...current,
    ...(patch.front !== undefined ? { front: patch.front } : {}),
    ...(patch.back !== undefined ? { back: patch.back } : {}),
    ...(patch.sourceQuote !== undefined ? { sourceQuote: patch.sourceQuote } : {}),
    ...(patch.anchorUri !== undefined ? { anchorUri: patch.anchorUri } : {}),
    ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
    ...(patch.cardType !== undefined ? { cardType: patch.cardType } : {}),
    ...(opts.resetProgress ? {
      easeFactor: DEFAULT_EASE_FACTOR,
      intervalDays: 0,
      reps: 0,
      lapses: 0,
      state: 'new',
      dueAt: now,
      lastReviewedAt: null,
      history: [],
    } : {}),
    id: current.id,
    createdAt: current.createdAt,
    updatedAt: now,
  };
  const updatedCard = normalizeCard(merged, now);
  const nextCards = deck.cards.slice();
  nextCards[idx] = updatedCard;
  const nextDeck = { ...deck, cards: nextCards };
  const saved = await saveDeck(companionDir, nextDeck, deck.version);
  return {
    card: updatedCard,
    deck: { ...nextDeck, updatedAt: saved.updatedAt, version: saved.version },
    version: saved.version,
  };
}

async function deleteCard(companionDir, cardId) {
  if (typeof cardId !== 'string' || !cardId.trim()) throw Error('无效的闪卡标识');
  const deck = await loadDeck(companionDir);
  const idx = deck.cards.findIndex((c) => c.id === cardId);
  if (idx === -1) throw Error('未找到指定闪卡：' + cardId);
  const nextCards = deck.cards.filter((c) => c.id !== cardId);
  const nextDeck = { ...deck, cards: nextCards };
  const saved = await saveDeck(companionDir, nextDeck, deck.version);
  return {
    deletedId: cardId,
    deck: { ...nextDeck, updatedAt: saved.updatedAt, version: saved.version },
    version: saved.version,
  };
}

async function reviewCard(companionDir, cardId, ratingInput, nowInput = Date.now()) {
  if (typeof cardId !== 'string' || !cardId.trim()) throw Error('无效的闪卡标识');
  const now = normalizeNow(nowInput);
  const deck = await loadDeck(companionDir);
  const idx = deck.cards.findIndex((c) => c.id === cardId);
  if (idx === -1) throw Error('未找到指定闪卡：' + cardId);

  const previous = deck.cards[idx];
  const scheduled = scheduleCard(previous, ratingInput, now);
  const nextHistory = [
    ...(previous.history || []),
    {
      rating: scheduled.rating,
      reviewedAt: now,
      intervalDays: scheduled.intervalDays,
      easeFactor: scheduled.easeFactor,
    },
  ].slice(-MAX_HISTORY_ENTRIES);

  const updatedCard = normalizeCard({
    ...previous,
    easeFactor: scheduled.easeFactor,
    intervalDays: scheduled.intervalDays,
    reps: scheduled.reps,
    lapses: scheduled.lapses,
    state: scheduled.state,
    dueAt: scheduled.dueAt,
    lastReviewedAt: now,
    updatedAt: now,
    history: nextHistory,
  }, now);

  const nextCards = deck.cards.slice();
  nextCards[idx] = updatedCard;
  const nextDeck = { ...deck, cards: nextCards };
  const saved = await saveDeck(companionDir, nextDeck, deck.version);
  return {
    card: updatedCard,
    previous,
    rating: scheduled.rating,
    ratingLabel: scheduled.ratingLabel,
    nextDueAt: updatedCard.dueAt,
    deck: { ...nextDeck, updatedAt: saved.updatedAt, version: saved.version },
    version: saved.version,
  };
}

function cardDuePriority(card) {
  // 重学/学习中优先，其次已到期的旧复习卡，最后新卡
  if (card.state === 'relearning' || card.state === 'learning') return 0;
  if (card.state === 'review') return 1;
  return 2;
}

function filterDueCards(cards, nowInput = Date.now(), opts = {}) {
  const now = normalizeNow(nowInput);
  const cutoff = opts.untilEndOfDay ? getTodayRange(now).end : now;
  const includeNew = opts.includeNew !== false;
  const tagFilter = typeof opts.tag === 'string' && opts.tag.trim() ? opts.tag.trim().toLowerCase() : '';
  const cardTypeFilter = typeof opts.cardType === 'string' && VALID_CARD_TYPES.has(opts.cardType) ? opts.cardType : '';
  const limit = Number.isSafeInteger(opts.limit) && opts.limit > 0 ? opts.limit : Infinity;

  const list = (Array.isArray(cards) ? cards : []).filter((c) => {
    if (!c) return false;
    if (!includeNew && c.state === 'new') return false;
    if (cardTypeFilter && c.cardType !== cardTypeFilter) return false;
    if (tagFilter && !(c.tags || []).some((t) => String(t).toLowerCase() === tagFilter)) return false;
    return Number(c.dueAt) <= cutoff;
  });

  list.sort((a, b) => {
    const pa = cardDuePriority(a);
    const pb = cardDuePriority(b);
    if (pa !== pb) return pa - pb;
    if (a.dueAt !== b.dueAt) return a.dueAt - b.dueAt;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });

  return limit < list.length ? list.slice(0, limit) : list;
}

async function getDueCards(companionDirOrDeck, now = Date.now(), opts = {}) {
  if (Array.isArray(companionDirOrDeck)) {
    return filterDueCards(companionDirOrDeck, now, opts);
  }
  if (companionDirOrDeck && typeof companionDirOrDeck === 'object' && Array.isArray(companionDirOrDeck.cards)) {
    return filterDueCards(companionDirOrDeck.cards, now, opts);
  }
  const deck = await loadDeck(companionDirOrDeck);
  return filterDueCards(deck.cards, now, opts);
}

function computeDeckStats(cards, nowInput = Date.now(), opts = {}) {
  const now = normalizeNow(nowInput);
  const list = Array.isArray(cards) ? cards : [];
  const todayRange = getTodayRange(now);
  const dueCutoff = opts.untilEndOfDay ? todayRange.end : now;

  let dueCount = 0;
  let newCount = 0;
  let learningCount = 0;
  let reviewCount = 0;
  let relearningCount = 0;
  let masteredCount = 0;
  let reviewedTodayCount = 0;
  let easeSum = 0;
  let nextDueAt = null;

  for (const c of list) {
    easeSum += Number(c.easeFactor) || DEFAULT_EASE_FACTOR;
    if (c.state === 'new') newCount++;
    else if (c.state === 'learning') learningCount++;
    else if (c.state === 'relearning') relearningCount++;
    else reviewCount++;

    if (c.state === 'review' && Number(c.intervalDays) >= 21) {
      masteredCount++;
    }
    if (Number(c.dueAt) <= dueCutoff) {
      dueCount++;
    } else if (nextDueAt === null || Number(c.dueAt) < nextDueAt) {
      nextDueAt = Number(c.dueAt);
    }
    if (c.lastReviewedAt != null && c.lastReviewedAt >= todayRange.start && c.lastReviewedAt <= todayRange.end) {
      reviewedTodayCount++;
    }
  }

  return {
    total: list.length,
    dueCount,
    newCount,
    learningCount,
    reviewCount,
    relearningCount,
    masteredCount,
    reviewedTodayCount,
    averageEaseFactor: list.length ? round2(easeSum / list.length) : DEFAULT_EASE_FACTOR,
    nextDueAt,
  };
}

async function getDeckStats(companionDirOrDeck, now = Date.now(), opts = {}) {
  if (Array.isArray(companionDirOrDeck)) {
    return computeDeckStats(companionDirOrDeck, now, opts);
  }
  if (companionDirOrDeck && typeof companionDirOrDeck === 'object' && Array.isArray(companionDirOrDeck.cards)) {
    return computeDeckStats(companionDirOrDeck.cards, now, opts);
  }
  const deck = await loadDeck(companionDirOrDeck);
  return computeDeckStats(deck.cards, now, opts);
}

/**
 * 跨书汇总多本伴读目录的「今日待复习」队列。
 * @param {Array<string|{companionDir:string, bookId?:string, bookTitle?:string}>} entries
 * @param {number} [now]
 * @param {object} [opts] { untilEndOfDay=true, includeNew=true, tag, cardType, bookId, limit }
 */
async function getCrossBookDueQueue(entries, nowInput = Date.now(), opts = {}) {
  const now = normalizeNow(nowInput);
  const untilEndOfDay = opts.untilEndOfDay !== false;
  const bookFilter = typeof opts.bookId === 'string' && opts.bookId.trim() ? opts.bookId.trim() : '';
  const limit = Number.isSafeInteger(opts.limit) && opts.limit > 0 ? opts.limit : Infinity;

  const queue = [];
  const byBook = [];
  const warnings = [];
  const seenDirs = new Set();

  for (const rawEntry of (Array.isArray(entries) ? entries : [])) {
    const entry = typeof rawEntry === 'string' ? { companionDir: rawEntry } : rawEntry;
    if (!entry || typeof entry.companionDir !== 'string' || !entry.companionDir.trim()) continue;
    const resolvedDir = path.resolve(entry.companionDir.trim());
    const dirKey = process.platform === 'win32' ? resolvedDir.toLowerCase() : resolvedDir;
    if (seenDirs.has(dirKey)) continue;
    seenDirs.add(dirKey);

    let deck;
    try {
      deck = await loadDeck(resolvedDir);
    } catch (err) {
      warnings.push({
        companionDir: resolvedDir,
        bookId: entry.bookId || '',
        bookTitle: entry.bookTitle || path.basename(resolvedDir),
        error: String(err?.message || err),
      });
      continue;
    }

    const bookId = entry.bookId || deck.bookId || '';
    if (bookFilter && bookId !== bookFilter) continue;
    const bookTitle = entry.bookTitle || deck.bookTitle || path.basename(resolvedDir);
    const dueCards = filterDueCards(deck.cards, now, {
      untilEndOfDay,
      includeNew: opts.includeNew,
      tag: opts.tag,
      cardType: opts.cardType,
    });
    const stats = computeDeckStats(deck.cards, now, { untilEndOfDay });

    byBook.push({
      bookId,
      bookTitle,
      companionDir: resolvedDir,
      dueCount: dueCards.length,
      totalCards: deck.cards.length,
      stats,
    });

    for (const card of dueCards) {
      queue.push({
        ...card,
        bookId,
        bookTitle,
        companionDir: resolvedDir,
      });
    }
  }

  queue.sort((a, b) => {
    const pa = cardDuePriority(a);
    const pb = cardDuePriority(b);
    if (pa !== pb) return pa - pb;
    if (a.dueAt !== b.dueAt) return a.dueAt - b.dueAt;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });

  const totalDue = queue.length;
  return {
    generatedAt: now,
    untilEndOfDay,
    totalDue,
    byBook,
    queue: limit < queue.length ? queue.slice(0, limit) : queue,
    warnings,
  };
}

module.exports = {
  FLASHCARDS_FILENAME,
  SCHEMA_VERSION,
  DAY_MS,
  AGAIN_DELAY_MS,
  DEFAULT_EASE_FACTOR,
  MIN_EASE_FACTOR,
  MAX_EASE_FACTOR,
  MAX_CARDS_PER_DECK,
  RATINGS,
  RATING_LABELS,
  normalizeRating,
  scheduleCard,
  previewIntervals,
  getTodayRange,
  loadDeck,
  saveDeck,
  addCard,
  updateCard,
  deleteCard,
  reviewCard,
  filterDueCards,
  getDueCards,
  computeDeckStats,
  getDeckStats,
  getCrossBookDueQueue,
};
