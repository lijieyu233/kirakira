// src/main/browser/bili-purify.js —— KiraKira 主浏览器专属 B 站推荐净化引擎
// 仅挂载到主浏览器 WebContentsView（createBwView），严禁绑定学习空间小窗 ensureStudyBiliView。
// 注入策略：仅在标签页导航命中 B 站主站时按需懒激活 CDP，通过 Page.addScriptToEvaluateOnNewDocument
// 在 document_start 零闪烁拦截，并用 Runtime.addBinding（配每视图随机 token）回传统计与「屏蔽 UP」持久化。
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { atomicWrite } = require('../files/file-write');

const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  minDurationSec: 180,
  minViews: 3000,
  minLikeRatioPct: 0,
  blockAdsAndLive: true,
  disableHoverPreview: true,
  blockedKeywords: [],
  blockedAuthors: [],
});

const MAX_BACKFILL_PAGES = 2;
const TARGET_MIN_FEED_ITEMS = 6;
const WBI_MIN_FEED_ITEMS = 4;
const BACKFILL_TIMEOUT_MS = 700;
const WBI_BACKFILL_TIMEOUT_MS = 650;
const EMPTY_BACKFILL_TIMEOUT_MS = 400;
const PREFETCH_POOL_MAX = 30;
const PREFETCH_POOL_TTL_MS = 30000;
const GLOBAL_SEEN_MAX = 500;
const SOFT_FALLBACK_MIN_ITEMS = 4;
const SOFT_FALLBACK_KEYS_MAX = 200;
const SYNC_DEDUP_WINDOW_MS = 1200;
const LOAD_URL_CDP_WAIT_MS = 500;
const BRIDGE_NAME = '__kkBiliPurifyBridge';

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampFloat(value, min, max, fallback, decimals = 1) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.max(min, Math.min(max, n));
  const factor = Math.pow(10, decimals);
  return Math.round(clamped * factor) / factor;
}

function normalizeStringList(list, maxItems, maxLen) {
  const raw = Array.isArray(list) ? list : [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const trimmed = String(item ?? '').trim().slice(0, maxLen);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeConfig(input, prior = DEFAULT_CONFIG) {
  const base = prior && typeof prior === 'object' ? prior : DEFAULT_CONFIG;
  const src = input && typeof input === 'object' ? input : {};
  return {
    enabled: src.enabled !== undefined ? !!src.enabled : !!base.enabled,
    minDurationSec: src.minDurationSec !== undefined
      ? clampInt(src.minDurationSec, 0, 86400, DEFAULT_CONFIG.minDurationSec)
      : clampInt(base.minDurationSec, 0, 86400, DEFAULT_CONFIG.minDurationSec),
    minViews: src.minViews !== undefined
      ? clampInt(src.minViews, 0, 1000000000, DEFAULT_CONFIG.minViews)
      : clampInt(base.minViews, 0, 1000000000, DEFAULT_CONFIG.minViews),
    minLikeRatioPct: src.minLikeRatioPct !== undefined
      ? clampFloat(src.minLikeRatioPct, 0, 100, DEFAULT_CONFIG.minLikeRatioPct, 1)
      : clampFloat(base.minLikeRatioPct, 0, 100, DEFAULT_CONFIG.minLikeRatioPct, 1),
    blockAdsAndLive: src.blockAdsAndLive !== undefined ? !!src.blockAdsAndLive : !!base.blockAdsAndLive,
    disableHoverPreview: src.disableHoverPreview !== undefined ? !!src.disableHoverPreview : !!base.disableHoverPreview,
    blockedKeywords: src.blockedKeywords !== undefined
      ? normalizeStringList(src.blockedKeywords, 200, 80)
      : normalizeStringList(base.blockedKeywords, 200, 80),
    blockedAuthors: src.blockedAuthors !== undefined
      ? normalizeStringList(src.blockedAuthors, 500, 80)
      : normalizeStringList(base.blockedAuthors, 500, 80),
  };
}

function emptyStats() {
  return {
    total: 0,
    shortDuration: 0,
    adsAndLive: 0,
    lowViewsOrRatio: 0,
    blockedAuthor: 0,
    blockedKeyword: 0,
    softFallbacks: 0,
  };
}

function isBiliMainSiteUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    return /^https?:$/i.test(u.protocol) && /^(?:www\.)?bilibili\.com$/i.test(u.hostname);
  } catch {
    return false;
  }
}

// ============================================================================
// 以下纯函数同时供 Node 单元测试与页面注入脚本共享（单一真相源）
// ============================================================================

function isBiliHomePathname(pathname) {
  const p = String(pathname || '/').trim() || '/';
  if (p === '/' || p === '/index.html') return true;
  // 兼容代理/海外节点自动跳转的多语言首页路径（如 /zh-Hans），严禁匹配 /video/ 等子路径
  return /^\/(?:zh-hans|zh-hant|zh-cn|zh-tw|zh-hk|en)(?:\/index\.html|\/)?$/i.test(p);
}

function isRcmdApiUrl(rawUrl) {
  const s = String(rawUrl || '');
  return /\/x\/web-interface\/(?:wbi\/)?index\/top\/(?:feed\/)?rcmd(?:\?|$)/i.test(s);
}

function isWbiRcmdUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''), 'https://www.bilibili.com');
    return u.searchParams.has('w_rid');
  } catch {
    return /[?&]w_rid=/.test(String(rawUrl || ''));
  }
}

function configFingerprint(cfg) {
  if (!cfg || typeof cfg !== 'object') return '';
  const kws = Array.isArray(cfg.blockedKeywords)
    ? cfg.blockedKeywords.map(s => String(s ?? '').trim().toLowerCase()).filter(Boolean)
    : [];
  const ups = Array.isArray(cfg.blockedAuthors)
    ? cfg.blockedAuthors.map(s => String(s ?? '').trim().toLowerCase()).filter(Boolean)
    : [];
  return JSON.stringify([
    !!cfg.enabled,
    Number(cfg.minDurationSec) || 0,
    Number(cfg.minViews) || 0,
    Number(cfg.minLikeRatioPct) || 0,
    !!cfg.blockAdsAndLive,
    !!cfg.disableHoverPreview,
    kws,
    ups,
  ]);
}

function parseDurationSec(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  const text = String(raw ?? '').trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
  const parts = text.split(':').map(p => Number(p.trim()));
  if (parts.length < 2 || parts.length > 3 || parts.some(n => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

function parseCountNumber(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  const text = String(raw ?? '').replace(/,/g, '').trim();
  if (!text || text === '-' || text === '--') return null;
  const m = /^(\d+(?:\.\d+)?)\s*([万亿wWkKmM])?/.exec(text);
  if (!m) return null;
  const base = Number(m[1]);
  if (!Number.isFinite(base)) return null;
  const unit = (m[2] || '').toLowerCase();
  if (unit === '万' || unit === 'w') return Math.round(base * 10000);
  if (unit === '亿') return Math.round(base * 100000000);
  if (unit === 'k') return Math.round(base * 1000);
  if (unit === 'm') return Math.round(base * 1000000);
  return Math.round(base);
}

function isAdOrNonVideoItem(item) {
  if (!item || typeof item !== 'object') return true;
  const gotoVal = String(item.goto || '').trim().toLowerCase();
  if (gotoVal && gotoVal !== 'av') return true;
  if (item.is_ad || item.is_ad_loc || item.is_story || item.cm_info) return true;
  if (item.ad_info && typeof item.ad_info === 'object' && Object.keys(item.ad_info).length > 0) return true;
  if (item.business_info && typeof item.business_info === 'object' && Object.keys(item.business_info).length > 0) return true;
  const uri = String(item.uri || item.url || '').toLowerCase();
  if (uri && /(?:cm\.bilibili\.com|live\.bilibili\.com|game\.bilibili\.com|mall\.bilibili\.com|show\.bilibili\.com|\/cheese\/|\/bangumi\/|\/blackboard\/|\/activity\/|\/story\/|ad_cb=)/i.test(uri)) {
    return true;
  }
  const rcmdText = String(item.rcmd_reason?.content || item.rcmd_reason || '').trim();
  if (/^(?:广告|创作推广|推广|直播中|课堂)$/i.test(rcmdText)) return true;
  return false;
}

function evaluateRcmdItem(item, config) {
  if (!config || !config.enabled) return { keep: true, reason: null };
  if (config.blockAdsAndLive && isAdOrNonVideoItem(item)) {
    return { keep: false, reason: 'adsAndLive' };
  }
  const author = String(item?.owner?.name || item?.author || item?.up_name || '').trim();
  if (author && Array.isArray(config.blockedAuthors) && config.blockedAuthors.length) {
    const authorLower = author.toLowerCase();
    for (let i = 0; i < config.blockedAuthors.length; i++) {
      if (String(config.blockedAuthors[i] || '').trim().toLowerCase() === authorLower) {
        return { keep: false, reason: 'blockedAuthor' };
      }
    }
  }
  const title = String(item?.title || '').trim();
  if (title && Array.isArray(config.blockedKeywords) && config.blockedKeywords.length) {
    const titleLower = title.toLowerCase();
    for (let i = 0; i < config.blockedKeywords.length; i++) {
      const kw = String(config.blockedKeywords[i] || '').trim().toLowerCase();
      if (kw && titleLower.includes(kw)) {
        return { keep: false, reason: 'blockedKeyword' };
      }
    }
  }
  const minDuration = Number(config.minDurationSec) || 0;
  if (minDuration > 0) {
    const dur = parseDurationSec(item?.duration);
    if (dur !== null && dur < minDuration) {
      return { keep: false, reason: 'shortDuration' };
    }
  }
  const view = parseCountNumber(item?.stat?.view ?? item?.play ?? item?.view);
  const minViews = Number(config.minViews) || 0;
  if (minViews > 0 && view !== null && view < minViews) {
    return { keep: false, reason: 'lowViewsOrRatio' };
  }
  const minLikeRatio = Number(config.minLikeRatioPct) || 0;
  if (minLikeRatio > 0 && view !== null && view > 0) {
    const like = parseCountNumber(item?.stat?.like ?? item?.like);
    if (like !== null) {
      const ratioPct = (like / view) * 100;
      if (ratioPct < minLikeRatio) {
        return { keep: false, reason: 'lowViewsOrRatio' };
      }
    }
  }
  return { keep: true, reason: null };
}

function isHardBlockReason(reason) {
  return reason === 'adsAndLive' || reason === 'blockedAuthor' || reason === 'blockedKeyword';
}

function itemDedupKey(item) {
  if (!item || typeof item !== 'object') return '';
  if (item.bvid) return 'bv:' + String(item.bvid).trim();
  if (item.id !== undefined && item.id !== null && String(item.id).trim()) return 'id:' + String(item.id).trim();
  if (item.uri) return 'uri:' + String(item.uri).trim();
  if (item.title) return 't:' + String(item.title).trim();
  return '';
}

function selectSoftFallbackItems(candidates, config, maxCount) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (!list.length) return [];
  const limit = Math.max(1, Number(maxCount) || 4);
  const minViews = Number(config?.minViews) || 0;
  const minDuration = Number(config?.minDurationSec) || 0;
  const seen = new Set();
  const scored = [];
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    const item = entry && entry.item ? entry.item : entry;
    const reason = entry && entry.reason ? entry.reason : '';
    if (!item || typeof item !== 'object' || isHardBlockReason(reason)) continue;
    // 二次确认绝不放行任何硬拦截项（广告/直播/拉黑 UP/黑名单词）
    const recheck = evaluateRcmdItem(item, config);
    if (!recheck.keep && isHardBlockReason(recheck.reason)) continue;
    const key = (entry && entry.key) || itemDedupKey(item);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);

    const dur = parseDurationSec(item.duration);
    const view = parseCountNumber(item.stat?.view ?? item.play ?? item.view);
    const like = parseCountNumber(item.stat?.like ?? item.like);
    const meetsViews = minViews <= 0 || view === null || view >= minViews;
    const meetsDuration = minDuration <= 0 || dur === null || dur >= minDuration;
    const tier = (meetsViews && meetsDuration) ? 3 : (meetsViews ? 2 : (meetsDuration ? 1 : 0));
    const ratio = (view !== null && view > 0 && like !== null) ? (like / view) : -1;
    scored.push({
      entry: { item, reason: reason || recheck.reason || 'lowViewsOrRatio', key },
      tier,
      ratio,
      view: view !== null ? view : -1,
      dur: dur !== null ? dur : -1,
      idx: i,
    });
  }
  scored.sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier;
    if (b.ratio !== a.ratio) return b.ratio - a.ratio;
    if (b.view !== a.view) return b.view - a.view;
    if (b.dur !== a.dur) return b.dur - a.dur;
    return a.idx - b.idx;
  });
  return scored.slice(0, Math.min(limit, scored.length)).map(s => s.entry);
}

function filterRcmdItems(items, config, seenKeys) {
  const list = Array.isArray(items) ? items : [];
  const seen = seenKeys || new Set();
  const kept = [];
  const softRejected = [];
  const delta = {
    total: 0,
    shortDuration: 0,
    adsAndLive: 0,
    lowViewsOrRatio: 0,
    blockedAuthor: 0,
    blockedKeyword: 0,
  };
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const key = itemDedupKey(item);
    if (key && seen.has(key)) continue;
    const verdict = evaluateRcmdItem(item, config);
    if (verdict.keep) {
      if (key) seen.add(key);
      kept.push(item);
    } else {
      if (key) seen.add(key);
      delta.total++;
      if (verdict.reason && Object.prototype.hasOwnProperty.call(delta, verdict.reason)) {
        delta[verdict.reason]++;
      }
      if (!isHardBlockReason(verdict.reason)) {
        softRejected.push({ item, reason: verdict.reason, key });
      }
    }
  }
  return { kept, delta, softRejected };
}

async function backfillRcmdItems({
  initialItems,
  config,
  fetchNextPage,
  targetCount = TARGET_MIN_FEED_ITEMS,
  maxPages = MAX_BACKFILL_PAGES,
  timeoutMs,
  isWbi = false,
}) {
  const safeMaxPages = Math.max(0, Math.min(isWbi ? 1 : MAX_BACKFILL_PAGES, Number(maxPages) || 0));
  const seen = new Set();
  const first = filterRcmdItems(initialItems, config, seen);
  const kept = first.kept.slice();
  const softRejected = first.softRejected.slice();
  const delta = { ...first.delta };
  const rawTarget = Math.max(1, Math.min(12, Number(targetCount) || TARGET_MIN_FEED_ITEMS));
  // WBI 签名接口无法安全改翻页参数，首批已有 >= 4 条有效视频直接 0ms 放行，避免无谓阻塞首屏
  const target = isWbi ? Math.min(rawTarget, WBI_MIN_FEED_ITEMS) : rawTarget;
  let pagesFetched = 0;
  let timedOut = false;
  if (!config || !config.enabled || typeof fetchNextPage !== 'function' || safeMaxPages <= 0) {
    return { kept, delta, softRejected, pagesFetched, timedOut };
  }
  if (kept.length >= target) {
    return { kept, delta, softRejected, pagesFetched, timedOut };
  }

  // WBI 接口最多发 1 路（严禁并发 2 路打同一 URL 浪费带宽）；非 WBI 接口 < 3 条时并发 2 路（总耗时仍为 1 次 RTT）
  const reqCount = isWbi ? Math.min(1, safeMaxPages) : (kept.length < 3 ? Math.min(2, safeMaxPages) : 1);
  const defaultTimeout = isWbi ? WBI_BACKFILL_TIMEOUT_MS : BACKFILL_TIMEOUT_MS;
  const resolvedTimeout = timeoutMs === undefined ? defaultTimeout : Number(timeoutMs);
  const effectiveTimeout = Number.isFinite(resolvedTimeout) && resolvedTimeout > 0 ? resolvedTimeout : 0;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const settledResults = new Array(reqCount).fill(null);
  let timer = null;

  const timeoutPromise = effectiveTimeout > 0
    ? new Promise((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        try { if (controller) controller.abort(); } catch {}
        resolve();
      }, effectiveTimeout);
    })
    : null;

  const requests = [];
  for (let idx = 1; idx <= reqCount; idx++) {
    pagesFetched++;
    const slotIdx = idx - 1;
    requests.push(
      Promise.resolve()
        .then(() => fetchNextPage(idx, { signal: controller ? controller.signal : undefined }))
        .then((nextItems) => {
          settledResults[slotIdx] = nextItems;
          return nextItems;
        })
        .catch(() => null)
    );
  }

  try {
    const allDone = Promise.all(requests);
    if (timeoutPromise) {
      await Promise.race([allDone, timeoutPromise]);
    } else {
      await allDone;
    }
  } finally {
    if (timer) clearTimeout(timer);
  }

  for (let b = 0; b < settledResults.length; b++) {
    const nextItems = settledResults[b];
    if (!Array.isArray(nextItems) || !nextItems.length) continue;
    const batch = filterRcmdItems(nextItems, config, seen);
    for (let i = 0; i < batch.kept.length; i++) kept.push(batch.kept[i]);
    for (let i = 0; i < batch.softRejected.length; i++) softRejected.push(batch.softRejected[i]);
    delta.total += batch.delta.total;
    delta.shortDuration += batch.delta.shortDuration;
    delta.adsAndLive += batch.delta.adsAndLive;
    delta.lowViewsOrRatio += batch.delta.lowViewsOrRatio;
    delta.blockedAuthor += batch.delta.blockedAuthor;
    delta.blockedKeyword += batch.delta.blockedKeyword;
  }

  return { kept, delta, softRejected, pagesFetched, timedOut };
}

function buildNextBackfillUrl(rawUrl, pageOffset) {
  try {
    const u = new URL(String(rawUrl || ''), 'https://www.bilibili.com');
    // WBI 签名接口携带 w_rid 时不能篡改参数，直接复用原签名地址即可拿到随机新批次
    if (u.searchParams.has('w_rid')) return u.toString();
    const cur = Number(u.searchParams.get('fresh_idx') || 0);
    if (Number.isFinite(cur)) u.searchParams.set('fresh_idx', String(cur + pageOffset));
    const cur1h = Number(u.searchParams.get('fresh_idx_1h') || 0);
    if (u.searchParams.has('fresh_idx_1h') && Number.isFinite(cur1h)) {
      u.searchParams.set('fresh_idx_1h', String(cur1h + pageOffset));
    }
    return u.toString();
  } catch {
    return String(rawUrl || '');
  }
}

function evaluateDomCard(cardInfo, config) {
  if (!config || !config.enabled) return { keep: true, reason: null };
  if (config.blockAdsAndLive && cardInfo?.isAdOrNonVideo) {
    return { keep: false, reason: 'adsAndLive' };
  }
  const author = String(cardInfo?.author || '').trim();
  if (author && Array.isArray(config.blockedAuthors) && config.blockedAuthors.length) {
    const lower = author.toLowerCase();
    for (let i = 0; i < config.blockedAuthors.length; i++) {
      if (String(config.blockedAuthors[i] || '').trim().toLowerCase() === lower) {
        return { keep: false, reason: 'blockedAuthor' };
      }
    }
  }
  const title = String(cardInfo?.title || '').trim();
  if (title && Array.isArray(config.blockedKeywords) && config.blockedKeywords.length) {
    const lower = title.toLowerCase();
    for (let i = 0; i < config.blockedKeywords.length; i++) {
      const kw = String(config.blockedKeywords[i] || '').trim().toLowerCase();
      if (kw && lower.includes(kw)) {
        return { keep: false, reason: 'blockedKeyword' };
      }
    }
  }
  const minDuration = Number(config.minDurationSec) || 0;
  if (minDuration > 0) {
    const dur = parseDurationSec(cardInfo?.durationText);
    if (dur !== null && dur < minDuration) {
      return { keep: false, reason: 'shortDuration' };
    }
  }
  const minViews = Number(config.minViews) || 0;
  if (minViews > 0) {
    const views = parseCountNumber(cardInfo?.viewsText);
    if (views !== null && views < minViews) {
      return { keep: false, reason: 'lowViewsOrRatio' };
    }
  }
  return { keep: true, reason: null };
}

// 构造 document_start 注入脚本（仅在 www.bilibili.com / bilibili.com 生效）
function buildInjectedScript(config, bridgeToken) {
  const safeConfig = normalizeConfig(config);
  const helpersSource = [
    isBiliHomePathname.toString(),
    isRcmdApiUrl.toString(),
    isWbiRcmdUrl.toString(),
    configFingerprint.toString(),
    parseDurationSec.toString(),
    parseCountNumber.toString(),
    isAdOrNonVideoItem.toString(),
    isHardBlockReason.toString(),
    evaluateRcmdItem.toString(),
    itemDedupKey.toString(),
    selectSoftFallbackItems.toString(),
    filterRcmdItems.toString(),
    backfillRcmdItems.toString(),
    buildNextBackfillUrl.toString(),
    evaluateDomCard.toString(),
  ].join('\n');

  return `(() => {
  try {
    const host = String(location.hostname || '').toLowerCase();
    if (host !== 'www.bilibili.com' && host !== 'bilibili.com') return;

    const MAX_BACKFILL_PAGES = ${MAX_BACKFILL_PAGES};
    const TARGET_MIN_FEED_ITEMS = ${TARGET_MIN_FEED_ITEMS};
    const WBI_MIN_FEED_ITEMS = ${WBI_MIN_FEED_ITEMS};
    const BACKFILL_TIMEOUT_MS = ${BACKFILL_TIMEOUT_MS};
    const WBI_BACKFILL_TIMEOUT_MS = ${WBI_BACKFILL_TIMEOUT_MS};
    const EMPTY_BACKFILL_TIMEOUT_MS = ${EMPTY_BACKFILL_TIMEOUT_MS};
    const PREFETCH_POOL_MAX = ${PREFETCH_POOL_MAX};
    const PREFETCH_POOL_TTL_MS = ${PREFETCH_POOL_TTL_MS};
    const GLOBAL_SEEN_MAX = ${GLOBAL_SEEN_MAX};
    const SOFT_FALLBACK_MIN_ITEMS = ${SOFT_FALLBACK_MIN_ITEMS};
    const SOFT_FALLBACK_KEYS_MAX = ${SOFT_FALLBACK_KEYS_MAX};
    const BRIDGE_NAME = ${JSON.stringify(BRIDGE_NAME)};
    const BRIDGE_TOKEN = ${JSON.stringify(String(bridgeToken || ''))};
    let CFG = ${JSON.stringify(safeConfig)};

    if (window.__kkBiliPurifyInstalled) {
      if (typeof window.__kkBiliPurifyUpdateConfig === 'function') {
        window.__kkBiliPurifyUpdateConfig(CFG);
      }
      return;
    }
    window.__kkBiliPurifyInstalled = true;

    ${helpersSource}

    const LOCAL_STATS = {
      total: 0,
      shortDuration: 0,
      adsAndLive: 0,
      lowViewsOrRatio: 0,
      blockedAuthor: 0,
      blockedKeyword: 0,
      softFallbacks: 0,
    };

    const PERF = {
      scanCount: 0,
      fullScanCount: 0,
      incrementalScanCount: 0,
      totalScanMs: 0,
      maxScanMs: 0,
      skippedCards: 0,
      processedCards: 0,
      onMutationsCount: 0,
      onMutationsTotalMs: 0,
      onMutationsMaxMs: 0,
      rcmdCount: 0,
      rcmdBackfillRounds: 0,
      rcmdBackfillPages: 0,
      rcmdZeroKeptBackfills: 0,
      rcmdSoftFallbackRounds: 0,
      rcmdSoftFallbackItems: 0,
      rcmdPrefetchTriggered: 0,
      rcmdPrefetchHits: 0,
      rcmdTimedOutCount: 0,
      rcmdTotalMs: 0,
      rcmdMaxMs: 0,
      skelCollapseCount: 0,
    };
    const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
    const INSTALL_META = {
      readyState: typeof document !== 'undefined' ? String(document.readyState || '') : '',
      hasBody: typeof document !== 'undefined' ? !!document.body : false,
      perfNowMs: Math.round(nowMs()),
    };

    const isHome = () => {
      try { return isBiliHomePathname(location.pathname); } catch { return false; }
    };

    function sendBridge(payload) {
      try {
        const fn = window[BRIDGE_NAME];
        if (typeof fn === 'function') {
          fn(JSON.stringify({ ...payload, token: BRIDGE_TOKEN }));
        }
      } catch {}
    }

    function reportDelta(delta) {
      if (!delta || (!delta.total && !delta.softFallbacks)) return;
      LOCAL_STATS.total += delta.total || 0;
      LOCAL_STATS.shortDuration += delta.shortDuration || 0;
      LOCAL_STATS.adsAndLive += delta.adsAndLive || 0;
      LOCAL_STATS.lowViewsOrRatio += delta.lowViewsOrRatio || 0;
      LOCAL_STATS.blockedAuthor += delta.blockedAuthor || 0;
      LOCAL_STATS.blockedKeyword += delta.blockedKeyword || 0;
      LOCAL_STATS.softFallbacks += delta.softFallbacks || 0;
      sendBridge({ type: 'stats', delta });
    }

    // ---------- 1. 拦截 fetch / XHR 推荐流接口：0ms 零阻塞放行 + 异步预取池 + 跨批去重 + 空批软保底 ----------
    const rawFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
    const globalSeen = new Set();
    const softFallbackKeys = new Set();
    const prefetchPool = [];
    let prefetchInFlight = false;
    let skelCollapseRounds = 0;

    function trimBoundedSet(setObj, maxSize) {
      while (setObj.size > maxSize) {
        const oldest = setObj.values().next().value;
        if (oldest === undefined) break;
        setObj.delete(oldest);
      }
    }

    function trimGlobalSeen() {
      trimBoundedSet(globalSeen, GLOBAL_SEEN_MAX);
    }

    function addGlobalSeen(key) {
      if (!key) return;
      globalSeen.add(key);
      if (globalSeen.size > GLOBAL_SEEN_MAX) trimGlobalSeen();
    }

    function extractBvLower(str) {
      const m = /(BV[0-9A-Za-z]+)/i.exec(String(str || ''));
      return m ? m[1].toLowerCase() : '';
    }

    function addSoftFallbackItem(item) {
      if (!item || typeof item !== 'object') return;
      const bv = extractBvLower(item.bvid || item.uri || item.url);
      if (bv) softFallbackKeys.add('bv:' + bv);
      const title = String(item.title || '').trim();
      if (title) softFallbackKeys.add('t:' + title);
      if (softFallbackKeys.size > SOFT_FALLBACK_KEYS_MAX) {
        trimBoundedSet(softFallbackKeys, SOFT_FALLBACK_KEYS_MAX);
      }
    }

    function isSoftFallbackDomCard(info) {
      if (!softFallbackKeys.size || !info) return false;
      const bv = extractBvLower(info.key);
      if (bv && softFallbackKeys.has('bv:' + bv)) return true;
      const title = String(info.title || '').trim();
      if (title && softFallbackKeys.has('t:' + title)) return true;
      return false;
    }

    function prunePrefetchPool(now) {
      for (let i = prefetchPool.length - 1; i >= 0; i--) {
        const entry = prefetchPool[i];
        if (!entry || (now - entry.ts) > PREFETCH_POOL_TTL_MS || (entry.key && globalSeen.has(entry.key))) {
          prefetchPool.splice(i, 1);
        }
      }
    }

    function resetFeedCaches() {
      prefetchPool.length = 0;
      globalSeen.clear();
      softFallbackKeys.clear();
      skelCollapseRounds = 0;
    }

    function buildRcmdFetchOpts(initOpts, signal) {
      const nextOpts = {
        method: 'GET',
        credentials: (initOpts && initOpts.credentials) || 'include',
        mode: (initOpts && initOpts.mode) || 'cors',
        cache: 'no-store',
      };
      if (initOpts && initOpts.headers) nextOpts.headers = initOpts.headers;
      if (signal) nextOpts.signal = signal;
      return nextOpts;
    }

    function triggerBackgroundPrefetch(reqUrl, initOpts) {
      if (!rawFetch || !CFG.enabled || !isHome() || prefetchInFlight) return;
      const now = Date.now();
      prunePrefetchPool(now);
      if (prefetchPool.length >= TARGET_MIN_FEED_ITEMS) return;
      const startFp = currentConfigFp;
      prefetchInFlight = true;
      PERF.rcmdPrefetchTriggered++;
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = setTimeout(() => {
        try { if (controller) controller.abort(); } catch {}
      }, 2500);
      const nextUrl = buildNextBackfillUrl(reqUrl, 1);
      const nextOpts = buildRcmdFetchOpts(initOpts, controller ? controller.signal : undefined);
      Promise.resolve()
        .then(() => rawFetch(nextUrl, nextOpts))
        .then((resp) => (resp && resp.ok ? resp.json() : null))
        .then((nextJson) => {
          if (!CFG.enabled || !isHome() || currentConfigFp !== startFp) return;
          const nextItems = nextJson && nextJson.code === 0 && nextJson.data && Array.isArray(nextJson.data.item)
            ? nextJson.data.item
            : null;
          if (!nextItems || !nextItems.length) return;
          const tsNow = Date.now();
          prunePrefetchPool(tsNow);
          const poolKeys = new Set();
          for (let i = 0; i < prefetchPool.length; i++) {
            if (prefetchPool[i].key) poolKeys.add(prefetchPool[i].key);
          }
          const preDelta = {
            total: 0,
            shortDuration: 0,
            adsAndLive: 0,
            lowViewsOrRatio: 0,
            blockedAuthor: 0,
            blockedKeyword: 0,
          };
          for (let i = 0; i < nextItems.length; i++) {
            const item = nextItems[i];
            const key = itemDedupKey(item);
            if (key && (globalSeen.has(key) || poolKeys.has(key))) continue;
            const verdict = evaluateRcmdItem(item, CFG);
            if (verdict.keep) {
              if (key) poolKeys.add(key);
              prefetchPool.push({ item, key, ts: tsNow });
              while (prefetchPool.length > PREFETCH_POOL_MAX) prefetchPool.shift();
            } else {
              if (key) addGlobalSeen(key);
              preDelta.total++;
              if (verdict.reason && Object.prototype.hasOwnProperty.call(preDelta, verdict.reason)) {
                preDelta[verdict.reason]++;
              }
            }
          }
          if (preDelta.total > 0) reportDelta(preDelta);
        })
        .catch(() => {})
        .finally(() => {
          clearTimeout(timer);
          prefetchInFlight = false;
        });
    }

    async function processRcmdPayload(reqUrl, initOpts, json) {
      if (!CFG.enabled || !isHome()) return { modified: false, json };
      const items = json && json.code === 0 && json.data && Array.isArray(json.data.item) ? json.data.item : null;
      if (!items || !items.length) return { modified: false, json };
      const t0 = nowMs();

      // 1) 同步过滤当前批次并写入跨批次有界 globalSeen 去重集合
      const first = filterRcmdItems(items, CFG, globalSeen);
      trimGlobalSeen();
      const kept = first.kept.slice();
      const softCandidates = first.softRejected.slice();
      const delta = { ...first.delta, softFallbacks: 0 };

      // 2) 零等待合并后台预取池中尚未展示且未过期的合规卡片
      const nowTs = Date.now();
      prunePrefetchPool(nowTs);
      const mergeLimit = Math.max(TARGET_MIN_FEED_ITEMS, items.length);
      while (prefetchPool.length > 0 && kept.length < mergeLimit) {
        const entry = prefetchPool.shift();
        if (!entry || (nowTs - entry.ts) > PREFETCH_POOL_TTL_MS) continue;
        if (entry.key && globalSeen.has(entry.key)) continue;
        const recheck = evaluateRcmdItem(entry.item, CFG);
        if (!recheck.keep) {
          if (entry.key) addGlobalSeen(entry.key);
          if (!isHardBlockReason(recheck.reason)) {
            softCandidates.push({ item: entry.item, reason: recheck.reason, key: entry.key });
          }
          continue;
        }
        if (entry.key) addGlobalSeen(entry.key);
        kept.push(entry.item);
        PERF.rcmdPrefetchHits++;
      }

      // 3) 只要 kept.length >= 1 即 0ms 放行渲染；仅整批全军覆没 (0 条) 时做最多 1 次 400ms 极短兜底补页
      let pagesFetched = 0;
      let timedOut = false;
      if (kept.length === 0 && rawFetch) {
        PERF.rcmdZeroKeptBackfills++;
        const fallbackRes = await backfillRcmdItems({
          initialItems: [],
          config: CFG,
          targetCount: 1,
          maxPages: 1,
          timeoutMs: EMPTY_BACKFILL_TIMEOUT_MS,
          isWbi: true,
          fetchNextPage: async (pageOffset, opts) => {
            const nextUrl = buildNextBackfillUrl(reqUrl, pageOffset);
            const resp = await rawFetch(nextUrl, buildRcmdFetchOpts(initOpts, opts && opts.signal));
            if (!resp || !resp.ok) return null;
            const nextJson = await resp.json();
            if (!nextJson || nextJson.code !== 0 || !nextJson.data || !Array.isArray(nextJson.data.item)) return null;
            return nextJson.data.item;
          },
        });
        pagesFetched = fallbackRes.pagesFetched;
        timedOut = fallbackRes.timedOut;
        for (let i = 0; i < fallbackRes.kept.length; i++) {
          const item = fallbackRes.kept[i];
          const key = itemDedupKey(item);
          if (key && globalSeen.has(key)) continue;
          if (key) addGlobalSeen(key);
          kept.push(item);
        }
        if (Array.isArray(fallbackRes.softRejected)) {
          for (let i = 0; i < fallbackRes.softRejected.length; i++) {
            softCandidates.push(fallbackRes.softRejected[i]);
          }
        }
        delta.total += fallbackRes.delta.total;
        delta.shortDuration += fallbackRes.delta.shortDuration;
        delta.adsAndLive += fallbackRes.delta.adsAndLive;
        delta.lowViewsOrRatio += fallbackRes.delta.lowViewsOrRatio;
        delta.blockedAuthor += fallbackRes.delta.blockedAuthor;
        delta.blockedKeyword += fallbackRes.delta.blockedKeyword;
      }

      // 3.5) 空批软降级保底：绝不向 B 站前端返回 item: []（会锁死 Pinia/Vue 为永久灰骨架且卸载 .load-more-anchor）
      // 仅从通过硬拦截（非广告/直播/拉黑 UP/黑名单词）的正常视频中按质量高分保底放行至少 min(4, candidates) 条
      if (kept.length === 0 && softCandidates.length > 0) {
        const picked = selectSoftFallbackItems(softCandidates, CFG, SOFT_FALLBACK_MIN_ITEMS);
        for (let i = 0; i < picked.length; i++) {
          const entry = picked[i];
          const fbItem = { ...entry.item, softFallback: true };
          kept.push(fbItem);
          addSoftFallbackItem(entry.item);
          if (entry.key) addGlobalSeen(entry.key);
          if (delta.total > 0) delta.total--;
          if (entry.reason && Object.prototype.hasOwnProperty.call(delta, entry.reason) && delta[entry.reason] > 0) {
            delta[entry.reason]--;
          }
        }
        if (picked.length > 0) {
          delta.softFallbacks += picked.length;
          PERF.rcmdSoftFallbackRounds++;
          PERF.rcmdSoftFallbackItems += picked.length;
        }
      }

      const elapsed = nowMs() - t0;
      PERF.rcmdCount++;
      PERF.rcmdTotalMs += elapsed;
      if (elapsed > PERF.rcmdMaxMs) PERF.rcmdMaxMs = elapsed;
      if (pagesFetched > 0) {
        PERF.rcmdBackfillRounds++;
        PERF.rcmdBackfillPages += pagesFetched;
      }
      if (timedOut) PERF.rcmdTimedOutCount++;
      if (delta.total > 0 || delta.softFallbacks > 0) reportDelta(delta);

      // 4) 响应放行后，若本轮未触发兜底补页且未触发软保底且放行条数不足 TARGET_MIN_FEED_ITEMS，后台异步静默预取 1 批供下一轮 0ms 命中
      if (pagesFetched === 0 && !timedOut && delta.softFallbacks === 0 && kept.length < TARGET_MIN_FEED_ITEMS && prefetchPool.length < TARGET_MIN_FEED_ITEMS) {
        triggerBackgroundPrefetch(reqUrl, initOpts);
      }

      const nextJson = {
        ...json,
        data: {
          ...json.data,
          item: kept,
        },
      };
      return { modified: true, json: nextJson };
    }

    if (rawFetch) {
      window.fetch = async function kkPurifyFetch(input, init) {
        const reqUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
        const response = await rawFetch(input, init);
        if (!CFG.enabled || !isHome() || !isRcmdApiUrl(reqUrl) || !response || !response.ok) {
          return response;
        }
        try {
          const cloned = response.clone();
          const json = await cloned.json();
          const result = await processRcmdPayload(reqUrl, init, json);
          if (!result.modified) return response;
          const headers = new Headers(response.headers);
          headers.delete('content-length');
          headers.set('content-type', 'application/json; charset=utf-8');
          return new Response(JSON.stringify(result.json), {
            status: response.status,
            statusText: response.statusText,
            headers,
          });
        } catch {
          return response;
        }
      };
    }

    if (typeof window.XMLHttpRequest === 'function') {
      const XHRProto = window.XMLHttpRequest.prototype;
      const origOpen = XHRProto.open;
      const origSend = XHRProto.send;
      const origSetHeader = XHRProto.setRequestHeader;
      const origAbort = XHRProto.abort;
      XHRProto.open = function kkPurifyXhrOpen(method, url, asyncFlag) {
        try {
          this.__kkMethod = String(method || 'GET').toUpperCase();
          this.__kkUrl = String(url || '');
          this.__kkAsync = asyncFlag !== false;
          this.__kkHeaders = {};
          this.__kkAborted = false;
          this.__kkAbortController = null;
        } catch {}
        return origOpen.apply(this, arguments);
      };
      XHRProto.setRequestHeader = function kkPurifyXhrHeader(k, v) {
        try {
          if (this.__kkHeaders && k) this.__kkHeaders[String(k)] = String(v ?? '');
        } catch {}
        return origSetHeader.apply(this, arguments);
      };
      XHRProto.abort = function kkPurifyXhrAbort() {
        this.__kkAborted = true;
        try {
          if (this.__kkAbortController) {
            this.__kkAbortController.abort();
            this.__kkAbortController = null;
          }
        } catch {}
        return origAbort.apply(this, arguments);
      };
      function completeXhrFromFetch(xhr, resp, reqUrl, finalText, finalObj, forceJsonHeader) {
        const rawHeaderLines = [];
        const headerMap = {};
        try {
          if (resp && resp.headers && typeof resp.headers.forEach === 'function') {
            resp.headers.forEach((v, k) => {
              headerMap[String(k).toLowerCase()] = v;
              rawHeaderLines.push(k + ': ' + v);
            });
          }
        } catch {}
        if (forceJsonHeader) {
          headerMap['content-type'] = 'application/json; charset=utf-8';
        }
        const status = resp && typeof resp.status === 'number' ? resp.status : 200;
        const statusText = (resp && typeof resp.statusText === 'string') ? resp.statusText : (status >= 200 && status < 300 ? 'OK' : '');
        Object.defineProperty(xhr, 'readyState', { configurable: true, get: () => 4 });
        Object.defineProperty(xhr, 'status', { configurable: true, get: () => status });
        Object.defineProperty(xhr, 'statusText', { configurable: true, get: () => statusText });
        Object.defineProperty(xhr, 'responseURL', { configurable: true, get: () => (resp && resp.url) || reqUrl });
        Object.defineProperty(xhr, 'responseText', { configurable: true, get: () => finalText });
        Object.defineProperty(xhr, 'response', {
          configurable: true,
          get: () => (xhr.responseType === 'json' ? finalObj : finalText),
        });
        xhr.getResponseHeader = (name) => headerMap[String(name || '').toLowerCase()] ?? null;
        xhr.getAllResponseHeaders = () => rawHeaderLines.join('\\r\\n');
        xhr.dispatchEvent(new Event('readystatechange'));
        xhr.dispatchEvent(new ProgressEvent('load'));
        xhr.dispatchEvent(new ProgressEvent('loadend'));
      }
      XHRProto.send = function kkPurifyXhrSend(body) {
        const xhr = this;
        const reqUrl = xhr.__kkUrl || '';
        const method = xhr.__kkMethod || 'GET';
        if (rawFetch && CFG.enabled && isHome() && xhr.__kkAsync !== false && method === 'GET' && isRcmdApiUrl(reqUrl)) {
          const controller = typeof AbortController === 'function' ? new AbortController() : null;
          xhr.__kkAbortController = controller;
          const fetchOpts = {
            method: 'GET',
            credentials: xhr.withCredentials ? 'include' : 'same-origin',
            headers: xhr.__kkHeaders || {},
          };
          if (controller) fetchOpts.signal = controller.signal;
          rawFetch(reqUrl, fetchOpts).then(async (resp) => {
            if (xhr.__kkAbortController === controller) xhr.__kkAbortController = null;
            if (xhr.__kkAborted) return;
            if (!resp) {
              origSend.call(xhr, body);
              return;
            }
            // 一旦已拿到真实 HTTP 响应（含 4xx/5xx 或非 JSON），绝不再调用 origSend 重发第二次重复网络请求
            let rawText = '';
            let parsedJson = null;
            let hasJson = false;
            try {
              if (typeof resp.text === 'function') {
                rawText = await resp.text();
                try {
                  parsedJson = JSON.parse(rawText);
                  hasJson = true;
                } catch {}
              } else if (typeof resp.json === 'function') {
                parsedJson = await resp.json();
                hasJson = true;
                rawText = JSON.stringify(parsedJson);
              }
            } catch {
              rawText = '';
            }
            if (xhr.__kkAborted) return;
            if (!resp.ok || !hasJson) {
              completeXhrFromFetch(xhr, resp, reqUrl, rawText, hasJson ? parsedJson : null, false);
              return;
            }
            const processed = await processRcmdPayload(reqUrl, fetchOpts, parsedJson);
            if (xhr.__kkAborted) return;
            const finalObj = processed.json;
            const finalText = processed.modified ? JSON.stringify(finalObj) : rawText;
            completeXhrFromFetch(xhr, resp, reqUrl, finalText, finalObj, true);
          }).catch(() => {
            if (xhr.__kkAbortController === controller) xhr.__kkAbortController = null;
            // 仅在 rawFetch 本身抛网络异常（未拿到任何响应）且未被主动 abort 时才回退原生 XHR
            if (!xhr.__kkAborted) {
              try { origSend.call(xhr, body); } catch {}
            }
          });
          return;
        }
        return origSend.apply(this, arguments);
      };
    }

    // ---------- 2. 禁止首页封面悬停自动预览播放（三层轻量防线，严禁波及 /video/） ----------
    const CARD_MEDIA_SELECTOR = '.bili-video-card, .feed-card, .bili-feed-card, .v-inline-player';

    if (typeof HTMLMediaElement !== 'undefined' && HTMLMediaElement.prototype && typeof HTMLMediaElement.prototype.play === 'function') {
      const origPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function kkPurifyPlay() {
        try {
          if (CFG.enabled && CFG.disableHoverPreview && isHome() && this && typeof this.closest === 'function' && this.closest(CARD_MEDIA_SELECTOR)) {
            try { this.pause(); } catch {}
            try { this.muted = true; } catch {}
            return Promise.resolve();
          }
        } catch {}
        return origPlay.apply(this, arguments);
      };
    }

    // 仅挂极轻量 mouseenter 捕获监听（移除高频冒泡的 mouseover / pointerover），且用 className 快速判定零 closest()
    function isHoverPreviewTarget(t) {
      if (!t || t.nodeType !== 1) return false;
      const cls = t.className;
      if (typeof cls !== 'string' || !cls) return false;
      if (cls.indexOf('kk-bili-block-up-btn') !== -1) return false;
      return cls.indexOf('bili-video-card__image') !== -1 || cls.indexOf('v-inline-player') !== -1;
    }

    function blockHoverEvent(ev) {
      if (!CFG.enabled || !CFG.disableHoverPreview || !isHome()) return;
      if (!isHoverPreviewTarget(ev.target)) return;
      ev.stopImmediatePropagation();
    }

    document.addEventListener('mouseenter', blockHoverEvent, true);

    document.addEventListener('play', (ev) => {
      if (!CFG.enabled || !CFG.disableHoverPreview || !isHome()) return;
      const t = ev.target;
      if (t && typeof t.closest === 'function' && t.closest(CARD_MEDIA_SELECTOR)) {
        try { t.pause(); } catch {}
        try { t.muted = true; } catch {}
      }
    }, true);

    // ---------- 3. 样式注入（隐藏被过滤卡片、禁预览层、克制的「× 屏蔽 UP」按钮） ----------
    const STYLE_ID = 'kk-bili-purify-style';
    function ensureStyle() {
      const root = document.head || document.documentElement;
      if (!root) return;
      if (document.getElementById(STYLE_ID)) return;
      const st = document.createElement('style');
      st.id = STYLE_ID;
      st.textContent = [
        '[data-kk-bili-hidden="1"] { display: none !important; }',
        '[data-kk-bili-skel-collapse="1"] { display: none !important; }',
        'html.kk-bili-no-hover-preview .bili-video-card .v-inline-player,',
        'html.kk-bili-no-hover-preview .bili-video-card .bili-video-card__image--hover,',
        'html.kk-bili-no-hover-preview .bili-video-card video,',
        'html.kk-bili-no-hover-preview .bili-video-card bwp-video,',
        'html.kk-bili-no-hover-preview .bili-video-card .bpx-player-container {',
        '  display: none !important;',
        '  visibility: hidden !important;',
        '  pointer-events: none !important;',
        '}',
        '.kk-bili-card-host { position: relative !important; }',
        '.kk-bili-block-up-btn {',
        '  position: absolute !important;',
        '  top: 8px !important;',
        '  right: 8px !important;',
        '  z-index: 9999 !important;',
        '  display: inline-flex !important;',
        '  align-items: center !important;',
        '  gap: 3px !important;',
        '  padding: 3px 8px !important;',
        '  border: 1px solid rgba(255, 255, 255, 0.22) !important;',
        '  border-radius: 6px !important;',
        '  background: rgba(18, 19, 24, 0.88) !important;',
        '  color: #f4f5f7 !important;',
        '  font-size: 11px !important;',
        '  font-weight: 500 !important;',
        '  line-height: 1.35 !important;',
        '  cursor: pointer !important;',
        '  opacity: 0;',
        '  pointer-events: none;',
        '  transition: opacity 0.14s ease, background-color 0.14s ease, border-color 0.14s ease !important;',
        '  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28) !important;',
        '}',
        '.bili-video-card:hover .kk-bili-block-up-btn,',
        '.feed-card:hover .kk-bili-block-up-btn,',
        '.bili-feed-card:hover .kk-bili-block-up-btn,',
        '.kk-bili-block-up-btn:hover,',
        '.kk-bili-block-up-btn:focus-visible,',
        '.kk-bili-card-host.kk-force-hover .kk-bili-block-up-btn {',
        '  opacity: 1 !important;',
        '  pointer-events: auto !important;',
        '}',
        '.kk-bili-card-host.kk-force-hover .kk-bili-block-up-btn {',
        '  transition: none !important;',
        '}',
        '.kk-bili-block-up-btn:hover {',
        '  background: rgba(217, 54, 62, 0.92) !important;',
        '  border-color: rgba(255, 160, 165, 0.5) !important;',
        '  color: #ffffff !important;',
        '}',
      ].join('\\n');
      root.appendChild(st);
    }

    // 仅在 noHover 状态变化或首次进入首页时改类/停播，严禁每次扫描都全页 querySelectorAll('video')
    let lastNoHoverState = null;
    function syncHtmlFlags(forcePause) {
      const html = document.documentElement;
      if (!html) return;
      const noHover = !!(CFG.enabled && CFG.disableHoverPreview && isHome());
      const changed = noHover !== lastNoHoverState;
      if (changed) {
        html.classList.toggle('kk-bili-no-hover-preview', noHover);
      }
      if (noHover && (changed || forcePause)) {
        try {
          document.querySelectorAll('.bili-video-card video, .bili-video-card bwp-video, .feed-card video').forEach(v => {
            try { v.pause(); } catch {}
            try { v.muted = true; } catch {}
          });
        } catch {}
      }
      lastNoHoverState = noHover;
    }

    // ---------- 4. DOM 层增量扫描 + 版本号指纹缓存 + 读写分离 + 卡片「× 屏蔽 UP」按钮 ----------
    const countedDomKeys = new Set();
    let cfgVersion = 1;
    let currentConfigFp = configFingerprint(CFG);

    const FEED_GRID_CONTAINER_SELECTOR = '.feed2, .bili-feed4-layout, .container.is-version8, .recommended-container_floor-aside, .feed-list, .video-card-list';
    const FEED_OBSERVER_CONTAINERS = ['.feed2', '.bili-feed4-layout', '.recommended-container_floor-aside', '#i_cecream main'];

    function resolveGridSlot(card) {
      if (!card || !card.parentElement) return card;
      const wrapper = card.closest('.feed-card, .bili-feed-card, .floor-single-card');
      if (wrapper) return wrapper;
      const parent = card.parentElement;
      if (parent && parent !== document.body && parent !== document.documentElement && parent.childElementCount === 1) {
        const grand = parent.parentElement;
        if (grand && grand.matches) {
          const isGrid = grand.matches(FEED_GRID_CONTAINER_SELECTOR)
            || (grand.classList && grand.classList.contains('container') && !!grand.closest('.feed2, .bili-feed4-layout, .recommended-container_floor-aside'));
          if (isGrid) return parent;
        }
      }
      return card;
    }

    // 轻量 O(1) 指纹（缓存标题/UP/时长节点引用，避免已扫描卡片反复 7 次 querySelector）
    function getCardQuickFingerprint(card) {
      let refs = card.__kkRefs;
      if (
        !refs
        || (refs.titleEl && !refs.titleEl.isConnected)
        || (refs.authorEl && !refs.authorEl.isConnected)
        || (refs.durEl && !refs.durEl.isConnected)
      ) {
        refs = {
          titleEl: card.querySelector('.bili-video-card__info--tit a, .bili-video-card__info--tit, h3[title]'),
          authorEl: card.querySelector('.bili-video-card__info--author'),
          durEl: card.querySelector('.bili-video-card__stats__duration'),
        };
        card.__kkRefs = refs;
      }
      const title = refs.titleEl ? String(refs.titleEl.getAttribute('title') || refs.titleEl.textContent || '').trim() : '';
      const author = refs.authorEl ? String(refs.authorEl.textContent || '').trim() : '';
      const durationText = refs.durEl ? String(refs.durEl.textContent || '').trim() : '';
      return title + '\\u0001' + author + '\\u0001' + durationText;
    }

    function extractDomCardInfo(card) {
      const slot = resolveGridSlot(card);
      const isFloorOrLive = slot.classList.contains('floor-single-card')
        || !!slot.querySelector('.bili-live-card, .floor-single-card, .bili-video-card__info--ad, .bili-video-card__info--creative-ad, .bili-video-card__info--ad-img, .ad-card, [data-ad]');
      let isAdLink = false;
      const links = card.querySelectorAll('a[href]');
      let hrefKey = '';
      for (let i = 0; i < links.length; i++) {
        const href = String(links[i].getAttribute('href') || '');
        if (!hrefKey && /\\/video\\/BV[0-9A-Za-z]+/i.test(href)) hrefKey = href;
        if (/(?:cm\\.bilibili\\.com|live\\.bilibili\\.com|game\\.bilibili\\.com|mall\\.bilibili\\.com|show\\.bilibili\\.com|\\/cheese\\/|\\/bangumi\\/|\\/blackboard\\/|\\/activity\\/|\\/story\\/|ad_cb=)/i.test(href)) {
          isAdLink = true;
          break;
        }
      }
      const badgeEl = card.querySelector('.bili-video-card__info--icon-text, .bili-video-card__info--ad, .bili-video-card__info--creative-ad, .living-tag');
      const badgeText = String(badgeEl?.textContent || '').trim();
      const isAdBadge = /^(?:广告|创作推广|推广|直播中|直播|课堂|番剧|国创|纪录片|电影|电视剧|综艺)$/i.test(badgeText);

      const titleEl = card.querySelector('.bili-video-card__info--tit a, .bili-video-card__info--tit, h3[title]');
      const title = String(titleEl?.getAttribute('title') || titleEl?.textContent || '').trim();

      const authorEl = card.querySelector('.bili-video-card__info--author');
      const author = String(authorEl?.textContent || '').trim();

      const durEl = card.querySelector('.bili-video-card__stats__duration');
      const durationText = String(durEl?.textContent || '').trim();

      card.__kkRefs = { titleEl, authorEl, durEl };

      const statItems = card.querySelectorAll('.bili-video-card__stats--left .bili-video-card__stats--item, .bili-video-card__stats--item');
      const viewsText = statItems.length ? String(statItems[0].textContent || '').trim() : '';

      return {
        slot,
        key: hrefKey || (author + '|' + title),
        isAdOrNonVideo: isFloorOrLive || isAdLink || isAdBadge,
        title,
        author,
        durationText,
        viewsText,
        fingerprint: title + '\\u0001' + author + '\\u0001' + durationText,
      };
    }

    function attachBlockUpButton(card, author) {
      if (!author || !CFG.enabled) {
        const existing = card.querySelector('.kk-bili-block-up-btn');
        if (existing) existing.remove();
        return;
      }
      // 挂在 .bili-video-card__wrap 或卡片本体上，避免嵌套进 <a> 链接内部或被封面层 stacking context 裁切
      const host = card.querySelector('.bili-video-card__wrap')
        || card;
      if (!host) return;
      if (!host.classList.contains('kk-bili-card-host')) host.classList.add('kk-bili-card-host');
      let btn = host.querySelector('.kk-bili-block-up-btn');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'kk-bili-block-up-btn';
        btn.textContent = '× 屏蔽 UP';
        const stopOnly = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          ev.stopImmediatePropagation();
        };
        btn.addEventListener('pointerdown', stopOnly, true);
        btn.addEventListener('mousedown', stopOnly, true);
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          ev.stopImmediatePropagation();
          const targetAuthor = String(btn.dataset.kkAuthor || '').trim();
          if (!targetAuthor) return;
          blockAuthorInPage(targetAuthor);
        }, true);
        host.appendChild(btn);
      }
      if (btn.dataset.kkAuthor !== author) {
        btn.dataset.kkAuthor = author;
        btn.title = '屏蔽 UP 主「' + author + '」（不再在 B 站首页推荐）';
        btn.setAttribute('aria-label', '屏蔽 UP 主 ' + author);
      }
    }

    function restoreCollapsedSkeletons() {
      const collapsed = document.querySelectorAll('[data-kk-bili-skel-collapse="1"]');
      for (let i = 0; i < collapsed.length; i++) {
        collapsed[i].removeAttribute('data-kk-bili-skel-collapse');
      }
    }

    function clearAllPurifyMarks() {
      const hidden = document.querySelectorAll('[data-kk-bili-hidden="1"]');
      for (let i = 0; i < hidden.length; i++) {
        hidden[i].removeAttribute('data-kk-bili-hidden');
        hidden[i].__kkPurifyNvVer = 0;
      }
      restoreCollapsedSkeletons();
      const btns = document.querySelectorAll('.kk-bili-block-up-btn');
      for (let i = 0; i < btns.length; i++) btns[i].remove();
      const cards = document.querySelectorAll('.bili-video-card');
      for (let i = 0; i < cards.length; i++) {
        cards[i].__kkPurifyVer = 0;
      }
    }

    function blockAuthorInPage(author) {
      const clean = String(author || '').trim();
      if (!clean) return;
      const lower = clean.toLowerCase();
      if (!CFG.blockedAuthors.some(a => String(a).trim().toLowerCase() === lower)) {
        CFG = { ...CFG, blockedAuthors: [...CFG.blockedAuthors, clean] };
      }
      currentConfigFp = configFingerprint(CFG);
      cfgVersion++;
      resetFeedCaches();
      sendBridge({ type: 'blockAuthor', author: clean });
      cancelPendingScan();
      scanDomCards(null, null);
    }

    const pendingCards = new Set();
    const pendingNonVideo = new Set();
    const pendingAddedNodes = new Set();
    const pendingMutTargets = new Set();
    const pendingSkeletonCards = new Set();
    const skelToCard = typeof WeakMap === 'function' ? new WeakMap() : new Map();
    let pendingFullScan = false;
    let scanRaf = null;
    let scanRafFallback = null;
    let skeletonFallbackTimer = null;
    let mo = null;
    let moObserving = false;
    let moTarget = null;
    let containerGuardMo = null;
    let skeletonMo = null;
    let skeletonMoObserving = false;

    function disconnectContainerGuard() {
      if (containerGuardMo) {
        try { containerGuardMo.disconnect(); } catch {}
        containerGuardMo = null;
      }
    }

    function clearSkeletonTracking() {
      if (skeletonFallbackTimer) {
        clearTimeout(skeletonFallbackTimer);
        skeletonFallbackTimer = null;
      }
      if (skeletonMo && skeletonMoObserving) {
        try { skeletonMo.disconnect(); } catch {}
        skeletonMoObserving = false;
      }
      for (const card of pendingSkeletonCards) {
        try {
          if (card.__kkSkelEl) {
            skelToCard.delete(card.__kkSkelEl);
            card.__kkSkelEl.__kkSkelObs = false;
            card.__kkSkelEl = null;
          }
        } catch {}
      }
      pendingSkeletonCards.clear();
    }

    function releaseSkeletonCard(card) {
      if (!pendingSkeletonCards.has(card)) return;
      pendingSkeletonCards.delete(card);
      try {
        if (card.__kkSkelEl) {
          skelToCard.delete(card.__kkSkelEl);
          card.__kkSkelEl.__kkSkelObs = false;
          card.__kkSkelEl = null;
        }
      } catch {}
      if (!pendingSkeletonCards.size) {
        if (skeletonFallbackTimer) {
          clearTimeout(skeletonFallbackTimer);
          skeletonFallbackTimer = null;
        }
        if (skeletonMo && skeletonMoObserving) {
          try { skeletonMo.disconnect(); } catch {}
          skeletonMoObserving = false;
        }
      }
    }

    // 单次轻量兜底（彻底移除 80ms 全集合轮询），仅防极少数骨架 DOM 静默脱离未触发属性变更
    function scheduleSkeletonSingleFallback() {
      if (!CFG.enabled || !pendingSkeletonCards.size || skeletonFallbackTimer) return;
      skeletonFallbackTimer = setTimeout(() => {
        skeletonFallbackTimer = null;
        if (!CFG.enabled || !isHome() || !pendingSkeletonCards.size) {
          if (!CFG.enabled) clearSkeletonTracking();
          return;
        }
        let queued = false;
        for (const card of Array.from(pendingSkeletonCards)) {
          if (!card || !card.isConnected) {
            releaseSkeletonCard(card);
            continue;
          }
          const skel = card.__kkSkelEl;
          const gone = !skel || !skel.isConnected
            || (skel.classList && skel.classList.contains('hide'))
            || (skel.style && skel.style.display === 'none');
          if (gone) {
            releaseSkeletonCard(card);
            pendingCards.add(card);
            queued = true;
          }
        }
        if (queued) scheduleScan(false);
      }, 1000);
    }

    function trackSkeletonCard(card, skelEl) {
      if (!card || !card.isConnected) return;
      pendingSkeletonCards.add(card);
      if (skelEl && typeof MutationObserver === 'function') {
        skelToCard.set(skelEl, card);
        card.__kkSkelEl = skelEl;
        if (!skeletonMo) {
          skeletonMo = new MutationObserver((muts) => {
            if (!CFG.enabled || !isHome()) return;
            let queued = false;
            for (let i = 0; i < muts.length; i++) {
              const skel = muts[i].target;
              const c = skelToCard.get(skel);
              if (!c) continue;
              if (!c.isConnected) {
                releaseSkeletonCard(c);
                continue;
              }
              const hidden = !skel.isConnected
                || (skel.classList && skel.classList.contains('hide'))
                || (skel.style && skel.style.display === 'none');
              if (hidden) {
                releaseSkeletonCard(c);
                pendingCards.add(c);
                queued = true;
              }
            }
            if (queued) scheduleScan(false);
          });
        }
        if (!skelEl.__kkSkelObs) {
          try {
            skeletonMo.observe(skelEl, { attributes: true, attributeFilter: ['class', 'style'] });
            skelEl.__kkSkelObs = true;
            skeletonMoObserving = true;
          } catch {}
        }
      }
      scheduleSkeletonSingleFallback();
    }

    // 传入 cardsList / nonVideoList 时仅局部增量扫描；传入 null 时做全页扫描（仅首次、配置变更、popstate）
    // 采用「批量只读提取 + 统一写入」两阶段处理，避免循环内读写交替引发 Layout Thrashing
    function scanDomCards(cardsList, nonVideoList) {
      if (!CFG.enabled) return;
      if (!isHome()) return;
      ensureStyle();
      syncHtmlFlags(false);

      const isFull = !cardsList && !nonVideoList;
      const t0 = nowMs();

      const delta = {
        total: 0,
        shortDuration: 0,
        adsAndLive: 0,
        lowViewsOrRatio: 0,
        blockedAuthor: 0,
        blockedKeyword: 0,
      };

      // ---------- 阶段 1：纯读取（收集判定与待写操作，不写 DOM） ----------
      const nvOps = [];
      const extraNonVideo = nonVideoList || (isFull ? document.querySelectorAll('.floor-single-card, .bili-live-card') : null);
      if (extraNonVideo) {
        const nvList = Array.isArray(extraNonVideo) ? extraNonVideo : Array.from(extraNonVideo);
        for (let i = 0; i < nvList.length; i++) {
          const node = nvList[i];
          if (!node || !node.isConnected) continue;
          const slot = resolveGridSlot(node);
          if (slot.__kkPurifyNvVer === cfgVersion) continue;
          slot.__kkPurifyNvVer = cfgVersion;
          const isHidden = slot.getAttribute('data-kk-bili-hidden') === '1';
          if (CFG.blockAdsAndLive) {
            if (!isHidden) {
              nvOps.push({ slot, hide: true, keyText: (slot.textContent || '').trim().slice(0, 60) });
            }
          } else if (isHidden) {
            nvOps.push({ slot, hide: false, keyText: '' });
          }
        }
      }

      const cardOps = [];
      let sampleCard = null;
      const cards = cardsList || (isFull ? document.querySelectorAll('.bili-video-card') : null);
      if (cards) {
        const cardArr = Array.isArray(cards) ? cards : Array.from(cards);
        for (let i = 0; i < cardArr.length; i++) {
          const card = cardArr[i];
          if (!card || !card.isConnected) {
            releaseSkeletonCard(card);
            continue;
          }
          if (!sampleCard) sampleCard = card;
          if (card.__kkPurifyVer === cfgVersion) {
            const quickFp = getCardQuickFingerprint(card);
            if (quickFp === card.__kkPurifyFp) {
              PERF.skippedCards++;
              continue;
            }
          }
          // 骨架屏尚未渲染出标题时挂 O(1) WeakMap 属性监听，骨架一退立刻隐藏
          const skelEl = card.querySelector('.bili-video-card__skeleton:not(.hide)');
          if (skelEl) {
            trackSkeletonCard(card, skelEl);
            continue;
          }
          const info = extractDomCardInfo(card);
          if (!info.title && !info.isAdOrNonVideo) continue;
          releaseSkeletonCard(card);
          card.__kkPurifyVer = cfgVersion;
          card.__kkPurifyFp = info.fingerprint;
          PERF.processedCards++;

          let verdict = evaluateDomCard(info, CFG);
          if (!verdict.keep && !isHardBlockReason(verdict.reason) && isSoftFallbackDomCard(info)) {
            verdict = { keep: true, reason: null };
          }
          const curHidden = info.slot.getAttribute('data-kk-bili-hidden') === '1';
          cardOps.push({ card, info, verdict, curHidden, idx: i });
        }
      }

      // ---------- 阶段 2：统一写入（集中修改 DOM 属性与挂载「屏蔽 UP」按钮） ----------
      for (let i = 0; i < nvOps.length; i++) {
        const op = nvOps[i];
        if (op.hide) {
          op.slot.setAttribute('data-kk-bili-hidden', '1');
          const k = 'nv:' + op.keyText;
          if (!countedDomKeys.has(k)) {
            countedDomKeys.add(k);
            delta.total++;
            delta.adsAndLive++;
          }
        } else {
          op.slot.removeAttribute('data-kk-bili-hidden');
        }
      }

      for (let i = 0; i < cardOps.length; i++) {
        const op = cardOps[i];
        if (op.info.slot.getAttribute('data-kk-bili-skel-collapse') === '1') {
          op.info.slot.removeAttribute('data-kk-bili-skel-collapse');
        }
        if (!op.verdict.keep) {
          if (!op.curHidden) {
            op.info.slot.setAttribute('data-kk-bili-hidden', '1');
          }
          const domKey = 'card:' + (op.info.key || ('idx:' + op.idx));
          if (!countedDomKeys.has(domKey)) {
            countedDomKeys.add(domKey);
            delta.total++;
            if (op.verdict.reason && Object.prototype.hasOwnProperty.call(delta, op.verdict.reason)) {
              delta[op.verdict.reason]++;
            }
          }
        } else {
          if (op.curHidden) {
            op.info.slot.removeAttribute('data-kk-bili-hidden');
          }
          attachBlockUpButton(op.card, op.info.author);
        }
      }

      const elapsed = nowMs() - t0;
      PERF.scanCount++;
      if (isFull) PERF.fullScanCount++;
      else PERF.incrementalScanCount++;
      PERF.totalScanMs += elapsed;
      if (elapsed > PERF.maxScanMs) PERF.maxScanMs = elapsed;

      if (sampleCard && (!moTarget || moTarget === document.body || moTarget === document.documentElement || !moTarget.isConnected)) {
        tryNarrowObserver(sampleCard);
      }

      reconcileViewportSkeletons();

      if (delta.total > 0) reportDelta(delta);
    }

    // 首屏 SSR 过滤后若将屏外空占位骨架拉入视口而 .load-more-anchor 仍卡在屏外，非破坏性折叠挡路空占位骨架，
    // 让 .load-more-anchor 自然上浮进入视口触发 B 站原生 IntersectionObserver 自动补满首屏（绝不删除 Vue DOM 节点）
    function isPlaceholderSkeletonCard(card) {
      if (!card || !card.isConnected) return false;
      if (card.closest && card.closest('.recommended-swipe, .recommended-swipe-shim')) return false;
      const skel = card.querySelector('.bili-video-card__skeleton:not(.hide)');
      if (!skel) return false;
      const titleEl = card.querySelector('.bili-video-card__info--tit a, .bili-video-card__info--tit, h3[title]');
      const title = String(titleEl?.getAttribute('title') || titleEl?.textContent || '').trim();
      if (title) return false;
      if (card.querySelector('a[href*="/video/BV"]')) return false;
      return true;
    }

    function reconcileViewportSkeletons() {
      if (!CFG.enabled || !isHome()) {
        restoreCollapsedSkeletons();
        return;
      }
      const anchor = document.querySelector('.load-more-anchor');
      if (!anchor || !anchor.isConnected) {
        // 无 .load-more-anchor（例如点击「换一换」整页刷新过渡态）时绝不折叠骨架
        restoreCollapsedSkeletons();
        return;
      }
      const scopeRoot = anchor.parentElement || document;
      const cards = scopeRoot.querySelectorAll('.bili-video-card');
      let visibleReal = 0;
      let hiddenCount = 0;
      const placeholders = [];
      for (let i = 0; i < cards.length; i++) {
        const card = cards[i];
        if (card.closest && card.closest('.recommended-swipe, .recommended-swipe-shim')) continue;
        const slot = resolveGridSlot(card);
        if (slot.getAttribute('data-kk-bili-hidden') === '1') {
          hiddenCount++;
          continue;
        }
        if (isPlaceholderSkeletonCard(card)) {
          placeholders.push({ card, slot });
        } else {
          const titleEl = card.querySelector('.bili-video-card__info--tit a, .bili-video-card__info--tit, h3[title]');
          const title = String(titleEl?.getAttribute('title') || titleEl?.textContent || '').trim();
          if (title) visibleReal++;
        }
      }
      // 首屏已补满 (>= 10 张真实视频) 或从未执行过任何 DOM/API 过滤时，恢复屏外占位骨架以保持后续无限滚动 100% 原生
      const hasFiltered = hiddenCount > 0 || LOCAL_STATS.total > 0 || LOCAL_STATS.softFallbacks > 0;
      if (visibleReal >= 10 || !hasFiltered) {
        restoreCollapsedSkeletons();
        return;
      }
      if (visibleReal < 1 || !placeholders.length || skelCollapseRounds >= 4) return;

      const vh = window.innerHeight || document.documentElement?.clientHeight || 800;
      const anchorRect = typeof anchor.getBoundingClientRect === 'function' ? anchor.getBoundingClientRect() : null;
      const anchorBelowViewport = !anchorRect || anchorRect.top >= (vh - 20);
      let anyPlaceholderVisible = false;
      const toCollapse = [];
      for (let i = 0; i < placeholders.length; i++) {
        const { card, slot } = placeholders[i];
        const beforeAnchor = typeof slot.compareDocumentPosition === 'function'
          ? !!(slot.compareDocumentPosition(anchor) & 4)
          : true;
        const rect = typeof slot.getBoundingClientRect === 'function' ? slot.getBoundingClientRect() : null;
        const inView = !!(rect && rect.height > 0 && rect.top < vh && rect.bottom > 0);
        if (inView) anyPlaceholderVisible = true;
        if (beforeAnchor || inView) {
          toCollapse.push({ card, slot });
        }
      }
      if (!anchorBelowViewport && !anyPlaceholderVisible) return;
      let newlyCollapsed = 0;
      for (let i = 0; i < toCollapse.length; i++) {
        const { card, slot } = toCollapse[i];
        if (slot.getAttribute('data-kk-bili-skel-collapse') !== '1') {
          slot.setAttribute('data-kk-bili-skel-collapse', '1');
          newlyCollapsed++;
        }
        const skelEl = card.querySelector('.bili-video-card__skeleton:not(.hide)');
        if (skelEl) trackSkeletonCard(card, skelEl);
      }
      if (newlyCollapsed > 0) {
        skelCollapseRounds++;
        PERF.skelCollapseCount += newlyCollapsed;
      }
    }

    function cancelPendingScan() {
      if (scanRaf && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(scanRaf);
        scanRaf = null;
      }
      if (scanRafFallback) {
        clearTimeout(scanRafFallback);
        scanRafFallback = null;
      }
      pendingCards.clear();
      pendingNonVideo.clear();
      pendingAddedNodes.clear();
      pendingMutTargets.clear();
      pendingFullScan = false;
    }

    // 在单次 rAF 批处理回调中统一对 pendingAddedNodes 做祖先去重裁剪，再提取待扫卡片（彻底消除微任务同步查询风暴）
    function drainPendingNodes() {
      if (moObserving && moTarget && moTarget !== document.body && moTarget !== document.documentElement && !moTarget.isConnected) {
        ensureObserver(true);
      }
      if (pendingAddedNodes.size) {
        const roots = [];
        for (const node of pendingAddedNodes) {
          if (!node || !node.isConnected) continue;
          let p = node.parentElement;
          let covered = false;
          while (p) {
            if (pendingAddedNodes.has(p)) {
              covered = true;
              break;
            }
            p = p.parentElement;
          }
          if (!covered) roots.push(node);
        }
        pendingAddedNodes.clear();
        const parentCardCache = new Map();
        const resolveParentCard = (el) => {
          const parent = el.parentElement;
          if (!parent) return null;
          if (parentCardCache.has(parent)) return parentCardCache.get(parent);
          const found = parent.closest ? parent.closest('.bili-video-card') : null;
          parentCardCache.set(parent, found);
          return found;
        };
        for (let i = 0; i < roots.length; i++) {
          const n = roots[i];
          if (!n.isConnected) continue;
          const cls = typeof n.className === 'string' ? n.className : '';
          if (cls.indexOf('bili-video-card') !== -1 && n.matches && n.matches('.bili-video-card')) {
            pendingCards.add(n);
            continue;
          }
          if (
            (cls.indexOf('floor-single-card') !== -1 || cls.indexOf('bili-live-card') !== -1)
            && n.matches && n.matches('.floor-single-card, .bili-live-card')
          ) {
            pendingNonVideo.add(n);
            continue;
          }
          const parentCard = resolveParentCard(n);
          if (parentCard) {
            pendingCards.add(parentCard);
            continue;
          }
          if (n.childElementCount > 0 && n.querySelectorAll) {
            const subCards = n.querySelectorAll('.bili-video-card');
            for (let k = 0; k < subCards.length; k++) pendingCards.add(subCards[k]);
            const subNv = n.querySelectorAll('.floor-single-card, .bili-live-card');
            for (let k = 0; k < subNv.length; k++) pendingNonVideo.add(subNv[k]);
          }
        }
      }
      if (pendingMutTargets.size) {
        const targetCardCache = new Map();
        for (const t of pendingMutTargets) {
          if (!t || !t.isConnected) continue;
          let tc;
          if (targetCardCache.has(t)) {
            tc = targetCardCache.get(t);
          } else {
            tc = t.closest ? t.closest('.bili-video-card') : null;
            targetCardCache.set(t, tc);
          }
          if (tc) pendingCards.add(tc);
        }
        pendingMutTargets.clear();
      }
    }

    function flushPendingScan() {
      if (!CFG.enabled || !isHome()) {
        pendingCards.clear();
        pendingNonVideo.clear();
        pendingAddedNodes.clear();
        pendingMutTargets.clear();
        pendingFullScan = false;
        return;
      }
      if (pendingFullScan) {
        pendingFullScan = false;
        pendingCards.clear();
        pendingNonVideo.clear();
        pendingAddedNodes.clear();
        pendingMutTargets.clear();
        scanDomCards(null, null);
        return;
      }
      drainPendingNodes();
      if (!pendingCards.size && !pendingNonVideo.size) return;
      const cardsBatch = pendingCards.size ? Array.from(pendingCards) : [];
      const nvBatch = pendingNonVideo.size ? Array.from(pendingNonVideo) : [];
      pendingCards.clear();
      pendingNonVideo.clear();
      scanDomCards(cardsBatch, nvBatch);
    }

    // 取消 180ms 硬等待，改为当帧 rAF 合并批处理（~16ms 内隐藏，消除卡片闪现）
    function scheduleScan(full) {
      if (full) pendingFullScan = true;
      if (!CFG.enabled) return;
      if (scanRaf || scanRafFallback) return;
      const run = () => {
        if (scanRaf && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(scanRaf);
        }
        scanRaf = null;
        if (scanRafFallback) {
          clearTimeout(scanRafFallback);
          scanRafFallback = null;
        }
        flushPendingScan();
      };
      if (typeof window.requestAnimationFrame === 'function' && document.visibilityState !== 'hidden') {
        scanRaf = window.requestAnimationFrame(run);
        // 防止隐藏窗口/后台标签页 rAF 挂起，最多 24ms 兜底立即执行
        scanRafFallback = setTimeout(run, 24);
      } else {
        scanRafFallback = setTimeout(run, 16);
      }
    }

    // 热路径快速跳过纯媒体/样式/脚本叶子节点与明显无关顶层区域（零同步 querySelectorAll / closest）
    const SKIP_LEAF_TAGS = {
      SVG: 1, PATH: 1, CIRCLE: 1, RECT: 1, LINE: 1, POLYGON: 1, G: 1, USE: 1, DEFS: 1,
      IMG: 1, PICTURE: 1, SOURCE: 1, SCRIPT: 1, STYLE: 1, LINK: 1, META: 1,
      BR: 1, HR: 1, CANVAS: 1, VIDEO: 1, AUDIO: 1, IFRAME: 1, NOSCRIPT: 1, TEMPLATE: 1,
    };
    const SKIP_REGION_TAGS = {
      HEADER: 1, FOOTER: 1, NAV: 1,
    };

    function onMutations(mutations) {
      if (!CFG.enabled || !isHome()) return;
      const t0 = nowMs();
      let queued = false;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type !== 'childList') continue;
        const target = m.target;
        if (target && target.nodeType === 1) {
          const tTag = target.tagName;
          if (tTag && SKIP_REGION_TAGS[tTag]) continue;
          const tCls = target.className;
          if (typeof tCls === 'string' && tCls.indexOf('kk-bili-block-up-btn') !== -1) continue;
        }
        const added = m.addedNodes;
        if (added && added.length) {
          let sawNonSelf = false;
          for (let j = 0; j < added.length; j++) {
            const n = added[j];
            if (!n) continue;
            if (n.nodeType === 1) {
              const cls = n.className;
              if (typeof cls === 'string' && cls.indexOf('kk-bili-block-up-btn') !== -1) continue;
              sawNonSelf = true;
              const tag = n.tagName;
              if (tag && (SKIP_LEAF_TAGS[tag] || SKIP_REGION_TAGS[tag])) {
                if (target && target.nodeType === 1) {
                  pendingMutTargets.add(target);
                  queued = true;
                }
                continue;
              }
              pendingAddedNodes.add(n);
              queued = true;
            } else if (n.nodeType === 3) {
              sawNonSelf = true;
              if (target && target.nodeType === 1) {
                pendingMutTargets.add(target);
                queued = true;
              }
            }
          }
          if (!sawNonSelf) continue;
        } else if (m.removedNodes && m.removedNodes.length) {
          let allSelfBtn = true;
          for (let j = 0; j < m.removedNodes.length; j++) {
            const rn = m.removedNodes[j];
            const rCls = rn && rn.nodeType === 1 ? rn.className : '';
            if (!(typeof rCls === 'string' && rCls.indexOf('kk-bili-block-up-btn') !== -1)) {
              allSelfBtn = false;
              break;
            }
          }
          if (allSelfBtn) continue;
          if (target && target.nodeType === 1) {
            pendingMutTargets.add(target);
            queued = true;
          }
        }
      }
      const dt = nowMs() - t0;
      PERF.onMutationsCount++;
      PERF.onMutationsTotalMs += dt;
      if (dt > PERF.onMutationsMaxMs) PERF.onMutationsMaxMs = dt;
      if (queued) scheduleScan(false);
    }

    function findFeedContainer(sampleCard) {
      for (let i = 0; i < FEED_OBSERVER_CONTAINERS.length; i++) {
        const el = document.querySelector(FEED_OBSERVER_CONTAINERS[i]);
        if (!el || !el.isConnected) continue;
        if (sampleCard && sampleCard.isConnected) {
          if (el.contains(sampleCard)) return el;
        } else if (el.querySelector('.bili-video-card')) {
          return el;
        }
      }
      return null;
    }

    function watchNarrowedContainer(container) {
      disconnectContainerGuard();
      if (!container || container === document.body || container === document.documentElement) return;
      const parent = container.parentElement;
      if (!parent || typeof MutationObserver !== 'function') return;
      containerGuardMo = new MutationObserver(() => {
        if (!moTarget || !moTarget.isConnected) {
          disconnectContainerGuard();
          if (CFG.enabled && isHome()) {
            ensureObserver(true);
            scheduleScan(true);
          }
        }
      });
      try {
        containerGuardMo.observe(parent, { childList: true, subtree: false });
      } catch {
        disconnectContainerGuard();
      }
    }

    function tryNarrowObserver(sampleCard) {
      if (!CFG.enabled || !isHome()) return;
      const container = findFeedContainer(sampleCard);
      if (!container || container === moTarget) return;
      if (mo && moObserving) {
        try { mo.disconnect(); } catch {}
        moObserving = false;
      }
      if (!mo) mo = new MutationObserver(onMutations);
      mo.observe(container, { childList: true, subtree: true });
      moObserving = true;
      moTarget = container;
      watchNarrowedContainer(container);
    }

    function ensureObserver(forceFallbackBody) {
      if (!CFG.enabled) return;
      if (typeof MutationObserver !== 'function') return;
      const bodyTarget = document.body || document.documentElement;
      if (!bodyTarget) return;
      let target = bodyTarget;
      if (!forceFallbackBody) {
        if (moTarget && moTarget.isConnected && moTarget !== document.body && moTarget !== document.documentElement) {
          target = moTarget;
        } else {
          const narrowed = findFeedContainer(null);
          if (narrowed) target = narrowed;
        }
      }
      if (moObserving && moTarget === target) return;
      if (mo && moObserving) {
        try { mo.disconnect(); } catch {}
        moObserving = false;
      }
      disconnectContainerGuard();
      if (!mo) mo = new MutationObserver(onMutations);
      mo.observe(target, { childList: true, subtree: true });
      moObserving = true;
      moTarget = target;
      if (target !== document.body && target !== document.documentElement) {
        watchNarrowedContainer(target);
      }
    }

    function stopObserver() {
      cancelPendingScan();
      clearSkeletonTracking();
      disconnectContainerGuard();
      if (mo && moObserving) {
        try { mo.disconnect(); } catch {}
        moObserving = false;
        moTarget = null;
      }
    }

    function startObserver() {
      if (!CFG.enabled) {
        stopObserver();
        syncHtmlFlags(false);
        return;
      }
      ensureStyle();
      syncHtmlFlags(true);
      scanDomCards(null, null);
      ensureObserver(false);
    }

    window.__kkBiliPurifyUpdateConfig = function kkUpdateConfig(nextCfg) {
      if (!nextCfg || typeof nextCfg !== 'object') return;
      const merged = { ...CFG, ...nextCfg };
      const nextFp = configFingerprint(merged);
      // 配置等价时直接跳过无效 cfgVersion++ 与全页重扫（根治 dom-ready 二次下发 & 拉黑 UP 回推重扫）
      if (nextFp === currentConfigFp) return;
      const wasEnabled = !!CFG.enabled;
      CFG = merged;
      currentConfigFp = nextFp;
      cfgVersion++;
      resetFeedCaches();
      if (!CFG.enabled) {
        stopObserver();
        syncHtmlFlags(false);
        if (wasEnabled) clearAllPurifyMarks();
        return;
      }
      ensureStyle();
      syncHtmlFlags(true);
      cancelPendingScan();
      clearSkeletonTracking();
      scanDomCards(null, null);
      ensureObserver(false);
    };

    window.__kkBiliPurifyDebug = function kkDebug() {
      return {
        installed: true,
        installMeta: { ...INSTALL_META },
        isHome: isHome(),
        observerActive: moObserving,
        observerNarrowed: !!(moTarget && moTarget !== document.body && moTarget !== document.documentElement),
        prefetchPoolSize: prefetchPool.length,
        globalSeenSize: globalSeen.size,
        softFallbackKeysSize: softFallbackKeys.size,
        collapsedSkeletons: document.querySelectorAll('[data-kk-bili-skel-collapse="1"]').length,
        config: { ...CFG },
        stats: { ...LOCAL_STATS },
        perf: {
          ...PERF,
          avgScanMs: PERF.scanCount ? +(PERF.totalScanMs / PERF.scanCount).toFixed(3) : 0,
          avgRcmdMs: PERF.rcmdCount ? +(PERF.rcmdTotalMs / PERF.rcmdCount).toFixed(2) : 0,
        },
        hiddenCards: document.querySelectorAll('[data-kk-bili-hidden="1"]').length,
        visibleVideoCards: Array.from(document.querySelectorAll('.bili-video-card')).filter(el => {
          const slot = resolveGridSlot(el);
          return slot.getAttribute('data-kk-bili-hidden') !== '1' && !el.querySelector('.bili-video-card__skeleton:not(.hide)');
        }).length,
        blockButtons: document.querySelectorAll('.kk-bili-block-up-btn').length,
      };
    };

    window.addEventListener('popstate', () => {
      syncHtmlFlags(true);
      if (CFG.enabled && isHome()) {
        ensureObserver(!moTarget || !moTarget.isConnected);
        scheduleScan(true);
      }
    });
    // document_start 阶段即刻注入样式、html 标志与 Observer，不再干等 DOMContentLoaded（消灭首屏 300ms~1500ms 闪现）
    if (CFG.enabled) {
      ensureStyle();
      syncHtmlFlags(false);
      ensureObserver(false);
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startObserver, { once: true });
    } else {
      startObserver();
    }
  } catch {}
})();`;
}

async function writeConfigFileAsync(file, normalized) {
  const dir = path.dirname(file);
  const data = Buffer.from(JSON.stringify(normalized, null, 2), 'utf8');
  await fs.promises.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.bili-purify-${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}.tmp`);
  try {
    await fs.promises.writeFile(tmp, data, { mode: 0o600 });
    try {
      await fs.promises.rename(tmp, file);
    } catch (renameErr) {
      // Windows 偶发杀软短暂占用目标文件时回退 atomicWrite 保证落盘成功
      if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY' || renameErr.code === 'EACCES')) {
        try { await fs.promises.unlink(tmp); } catch {}
        atomicWrite(file, data);
      } else {
        throw renameErr;
      }
    }
  } catch (err) {
    try { await fs.promises.unlink(tmp); } catch {}
    throw err;
  }
}

function createService({ configFile, onStateChanged = () => {} } = {}) {
  let config = normalizeConfig(DEFAULT_CONFIG);
  let configVersion = 1;
  let configFp = configFingerprint(config);
  let warning = '';
  let writeQueue = Promise.resolve();

  const stats = emptyStats();
  const tabStats = new Map();
  const boundViews = new Map(); // wc -> entry

  const isWcAlive = wc => {
    try { return !!(wc && (typeof wc.isDestroyed !== 'function' || !wc.isDestroyed())); } catch { return false; }
  };

  function snapshot() {
    const byTab = {};
    for (const [tid, st] of tabStats.entries()) byTab[tid] = { ...st };
    return {
      config: {
        ...config,
        blockedKeywords: [...config.blockedKeywords],
        blockedAuthors: [...config.blockedAuthors],
      },
      stats: { ...stats, byTab },
      warning,
    };
  }

  function emitState() {
    try { onStateChanged(snapshot()); } catch {}
  }

  function init() {
    if (typeof configFile !== 'function') return snapshot();
    const file = configFile();
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = JSON.parse(raw);
      config = normalizeConfig(parsed, DEFAULT_CONFIG);
      configFp = configFingerprint(config);
      configVersion++;
      warning = '';
    } catch (error) {
      if (error.code !== 'ENOENT') {
        warning = '读取 B 站推荐净化配置失败：' + error.message;
      }
      config = normalizeConfig(DEFAULT_CONFIG);
      configFp = configFingerprint(config);
    }
    return snapshot();
  }

  function persistConfig(nextConfig) {
    const normalized = normalizeConfig(nextConfig, config);
    const nextFp = configFingerprint(normalized);
    const changed = nextFp !== configFp;
    config = normalized;
    configFp = nextFp;
    if (changed) configVersion++;
    warning = '';
    // 后台非阻塞派发所有视图热同步，防止加载中或卡顿的后台 B 站标签页把用户设置面板卡在「保存中…」
    dispatchSyncAllViews();
    emitState();
    const snap = snapshot();
    if (typeof configFile !== 'function') {
      return Promise.resolve(snap);
    }
    const file = configFile();
    const task = writeQueue.then(async () => {
      await writeConfigFileAsync(file, normalized);
      return snap;
    });
    writeQueue = task.catch(() => {});
    return task;
  }

  function saveConfig(input) {
    return persistConfig(input);
  }

  function blockAuthor(author) {
    const clean = String(author || '').trim().slice(0, 80);
    if (!clean) return Promise.resolve(snapshot());
    const exists = config.blockedAuthors.some(a => a.toLowerCase() === clean.toLowerCase());
    if (exists) return Promise.resolve(snapshot());
    return persistConfig({ ...config, blockedAuthors: [...config.blockedAuthors, clean] });
  }

  function unblockAuthor(author) {
    const clean = String(author || '').trim().toLowerCase();
    if (!clean) return Promise.resolve(snapshot());
    const nextAuthors = config.blockedAuthors.filter(a => a.toLowerCase() !== clean);
    if (nextAuthors.length === config.blockedAuthors.length) return Promise.resolve(snapshot());
    return persistConfig({ ...config, blockedAuthors: nextAuthors });
  }

  function addStatsDelta(tabId, delta) {
    if (!delta || typeof delta !== 'object') return;
    const keys = ['shortDuration', 'adsAndLive', 'lowViewsOrRatio', 'blockedAuthor', 'blockedKeyword'];
    let addedTotal = 0;
    const tabBucket = tabId ? (tabStats.get(tabId) || emptyStats()) : null;
    for (const k of keys) {
      const v = clampInt(delta[k], 0, 5000, 0);
      if (v > 0) {
        stats[k] += v;
        if (tabBucket) tabBucket[k] += v;
        addedTotal += v;
      }
    }
    const softFb = clampInt(delta.softFallbacks, 0, 5000, 0);
    if (softFb > 0) {
      stats.softFallbacks += softFb;
      if (tabBucket) tabBucket.softFallbacks += softFb;
    }
    const reportedTotal = clampInt(delta.total, 0, 5000, 0);
    const inc = Math.max(addedTotal, reportedTotal);
    if (inc <= 0 && softFb <= 0) return;
    if (inc > 0) {
      stats.total += inc;
      if (tabBucket) tabBucket.total += inc;
    }
    if (tabBucket) {
      tabStats.set(tabId, tabBucket);
    }
    emitState();
  }

  function resetStats(tabId) {
    if (tabId) {
      tabStats.delete(tabId);
    } else {
      Object.assign(stats, emptyStats());
      tabStats.clear();
    }
    emitState();
    return snapshot();
  }

  // 仅在开启净化且命中 B 站主站时按需懒激活 CDP，且省略不必要的 Page.enable 以消除非 B 站标签页性能税与主进程事件风暴
  async function ensureCdpRegistration(wc, entry) {
    if (!entry || entry.disposed || !isWcAlive(wc)) return;
    if (!config.enabled && !entry.cdpActivated) return;
    const run = async () => {
      if (entry.disposed || !isWcAlive(wc)) return;
      const dbg = wc.debugger;
      if (!dbg) return;
      try {
        if (!config.enabled) {
          // 净化已关闭且此前注册过 document_start 脚本：仅移除脚本注册，不再开启 Runtime.enable
          if (entry.scriptId && dbg.isAttached()) {
            const oldScriptId = entry.scriptId;
            entry.scriptId = null;
            entry.scriptConfigVer = configVersion;
            try { await dbg.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier: oldScriptId }); } catch {}
          }
          return;
        }
        if (!entry.listenersAttached && typeof dbg.on === 'function') {
          if (entry.messageHandler) dbg.on('message', entry.messageHandler);
          if (entry.detachHandler) dbg.on('detach', entry.detachHandler);
          entry.listenersAttached = true;
        }
        if (!dbg.isAttached()) {
          dbg.attach('1.3');
          entry.runtimeReady = false;
          entry.scriptId = null;
          entry.scriptConfigVer = 0;
        }
        if (!isWcAlive(wc)) return;
        const needRuntime = !entry.runtimeReady;
        const needScript = !entry.scriptId || entry.scriptConfigVer !== configVersion;
        if (needRuntime || needScript) {
          const tasks = [];
          if (needRuntime) {
            // 实测结论（Electron 跨进程导航）：若省略 Page.enable，从 about:blank/他站跨进程切换到 bilibili.com
            // 时新 RenderFrameHost 的 InspectorPageAgent 默认未启用，Page.addScriptToEvaluateOnNewDocument 会在首次
            // 冷启动静默不执行；因此命中 B 站主站按需懒激活时必须与 Runtime.enable / addBinding / addScript 并行下发。
            tasks.push(
              dbg.sendCommand('Page.enable', {}),
              dbg.sendCommand('Runtime.enable', {}),
              dbg.sendCommand('Runtime.addBinding', { name: BRIDGE_NAME })
            );
          }
          let scriptTask = null;
          if (needScript) {
            const source = buildInjectedScript(config, entry.token);
            const oldScriptId = entry.scriptId;
            const targetVer = configVersion;
            entry.scriptId = null;
            scriptTask = (async () => {
              if (oldScriptId) {
                try { await dbg.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier: oldScriptId }); } catch {}
              }
              const res = await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source });
              return { identifier: res?.identifier || null, ver: targetVer };
            })();
            tasks.push(scriptTask);
          }
          await Promise.all(tasks);
          if (needRuntime) entry.runtimeReady = true;
          if (scriptTask) {
            const scriptRes = await scriptTask;
            entry.scriptId = scriptRes.identifier;
            entry.scriptConfigVer = scriptRes.ver;
          }
        }
        entry.cdpActivated = true;
      } catch {}
    };
    entry.cdpQueue = (entry.cdpQueue || Promise.resolve()).then(run, run);
    return entry.cdpQueue;
  }

  async function syncLoadedPage(wc, entry, { force = false } = {}) {
    if (!entry || entry.disposed || !isWcAlive(wc)) return;
    const url = typeof wc.getURL === 'function' ? wc.getURL() : '';
    if (!isBiliMainSiteUrl(url)) return;
    const curVer = configVersion;
    const curFp = configFp;
    const now = Date.now();
    // 同一文档生命周期内同 URL + 同配置指纹直接去重（不受 1200ms 窗口超时失效影响），避免重复 executeJavaScript
    if (
      !force
      && entry.lastSyncedUrl === url
      && entry.lastSyncedConfigFp === curFp
      && (entry.lastSyncedAt > 0 || (now - entry.lastSyncedAt) < SYNC_DEDUP_WINDOW_MS)
    ) {
      return;
    }
    if (!force && entry.syncInFlight && entry.syncInFlightUrl === url && entry.syncInFlightFp === curFp) {
      return entry.syncInFlight;
    }
    const cfgSnapshot = config;
    const job = (async () => {
      try {
        entry.lastSyncedUrl = url;
        entry.lastSyncedConfigVer = curVer;
        entry.lastSyncedConfigFp = curFp;
        entry.lastSyncedAt = Date.now();
        const updateCode = `(() => {
          try {
            if (typeof window.__kkBiliPurifyUpdateConfig === 'function') {
              window.__kkBiliPurifyUpdateConfig(${JSON.stringify(cfgSnapshot)});
              return true;
            }
            return false;
          } catch { return false; }
        })()`;
        const updated = await wc.executeJavaScript(updateCode, false);
        if (!updated && isWcAlive(wc)) {
          // 兜底：若页面在 CDP 脚本注册前已打开，直接注入一份
          await wc.executeJavaScript(buildInjectedScript(cfgSnapshot, entry.token), false);
        }
      } catch {
        // 失败时清空去重标记，允许后续事件重试
        if (entry.lastSyncedUrl === url && entry.lastSyncedConfigFp === curFp) {
          entry.lastSyncedAt = 0;
          entry.lastSyncedConfigFp = '';
        }
      } finally {
        if (entry.syncInFlight === job) {
          entry.syncInFlight = null;
          entry.syncInFlightUrl = '';
          entry.syncInFlightVer = 0;
          entry.syncInFlightFp = '';
        }
      }
    })();
    entry.syncInFlight = job;
    entry.syncInFlightUrl = url;
    entry.syncInFlightVer = curVer;
    entry.syncInFlightFp = curFp;
    return job;
  }

  function dispatchSyncAllViews() {
    for (const [wc, entry] of boundViews.entries()) {
      if (!isWcAlive(wc)) {
        boundViews.delete(wc);
        continue;
      }
      const curUrl = typeof wc.getURL === 'function' ? wc.getURL() : '';
      // 严禁因为修改配置而唤醒从未访问过 B 站的非 B 站标签页 CDP
      if (!entry.cdpActivated && !isBiliMainSiteUrl(curUrl)) continue;
      // 净化关闭且该视图从未激活过 CDP 时，保持零 CDP / 零脚本注入
      if (!config.enabled && !entry.cdpActivated) continue;
      // 并行非阻塞：立即推送当前页热更新 + 后台刷新下次导航的 CDP 注入脚本
      void syncLoadedPage(wc, entry, { force: true }).catch(() => {});
      void ensureCdpRegistration(wc, entry).catch(() => {});
    }
  }

  function bind(wc, { tabId = '' } = {}) {
    if (!isWcAlive(wc) || boundViews.has(wc)) return;
    const token = randomBytes(12).toString('hex');
    const entry = {
      tabId: String(tabId || ''),
      token,
      scriptId: null,
      scriptConfigVer: 0,
      cdpActivated: false,
      runtimeReady: false,
      listenersAttached: false,
      lastSyncedUrl: '',
      lastSyncedConfigVer: 0,
      lastSyncedConfigFp: '',
      lastSyncedAt: 0,
      syncInFlight: null,
      syncInFlightUrl: '',
      syncInFlightVer: 0,
      syncInFlightFp: '',
      disposed: false,
      loadSeq: 0,
      warmedUpBlank: false,
      origLoadURL: null,
      messageHandler: null,
      detachHandler: null,
      cdpQueue: null,
    };
    boundViews.set(wc, entry);

    // 拦截 loadURL：导航到 B 站主站前先完成 CDP document_start 脚本注册，根治冷启动延迟注入与首屏闪退；
    // 实测结论：全新未导航的 WebContents（getURL() === ''）尚未创建 RenderFrameHost，直接发 CDP 命令会挂到文档
    // 提交后才生效从而错过首次 document_start，因此仅在首次空视图直跳 B 站时先约 ~100ms 预热 about:blank 再注册；
    // 非 B 站网址 0ms 透传、零 CDP 附着。
    if (typeof wc.loadURL === 'function') {
      const origLoadURL = wc.loadURL;
      entry.origLoadURL = origLoadURL;
      wc.loadURL = function kkBiliPurifyLoadURL(url, options) {
        const seq = ++entry.loadSeq;
        const callOrig = () => (options === undefined ? origLoadURL.call(wc, url) : origLoadURL.call(wc, url, options));
        if (!entry.disposed && isWcAlive(wc) && config.enabled && isBiliMainSiteUrl(url)) {
          const needCdp = !entry.cdpActivated || !entry.scriptId || entry.scriptConfigVer !== configVersion;
          if (needCdp) {
            let waitTimer = null;
            const guard = new Promise((resolve) => {
              waitTimer = setTimeout(resolve, LOAD_URL_CDP_WAIT_MS);
            });
            const prepare = (async () => {
              const curUrl = typeof wc.getURL === 'function' ? String(wc.getURL() || '') : '';
              if (!curUrl) {
                try {
                  await origLoadURL.call(wc, 'about:blank');
                  entry.warmedUpBlank = true;
                } catch {}
              }
              if (entry.disposed || !isWcAlive(wc) || entry.loadSeq !== seq) return;
              await ensureCdpRegistration(wc, entry).catch(() => {});
            })();
            return Promise.race([prepare, guard]).then(() => {
              if (waitTimer) clearTimeout(waitTimer);
              if (entry.disposed || !isWcAlive(wc) || entry.loadSeq !== seq) return;
              return callOrig();
            });
          }
        }
        return callOrig();
      };
    }

    const onDebuggerMessage = (_event, method, params) => {
      if (entry.disposed || !isWcAlive(wc)) return;
      if (method !== 'Runtime.bindingCalled' || params?.name !== BRIDGE_NAME) return;
      const curUrl = typeof wc.getURL === 'function' ? wc.getURL() : '';
      if (!isBiliMainSiteUrl(curUrl)) return;
      let msg;
      try { msg = JSON.parse(String(params.payload || '')); } catch { return; }
      if (!msg || typeof msg !== 'object' || msg.token !== entry.token) return;
      if (msg.type === 'blockAuthor' && typeof msg.author === 'string') {
        void blockAuthor(msg.author).catch(() => {});
      } else if (msg.type === 'stats' && msg.delta) {
        addStatsDelta(entry.tabId, msg.delta);
      }
    };
    const onDebuggerDetach = () => {
      entry.runtimeReady = false;
      entry.scriptId = null;
      entry.scriptConfigVer = 0;
    };
    entry.messageHandler = onDebuggerMessage;
    entry.detachHandler = onDebuggerDetach;

    // 导航即将/开始命中 B 站主站时，提前按需注册 document_start 注入（不阻塞导航；关闭净化时零 CDP 注入）
    const onPotentialBiliNav = (e, url, isInPlace, isMainFrame) => {
      if (entry.disposed || !isWcAlive(wc)) return;
      const mainFrame = isMainFrame !== undefined ? isMainFrame : e?.isMainFrame;
      if (mainFrame === false) return;
      const inPlace = isInPlace !== undefined ? isInPlace : e?.isInPlace;
      if (!inPlace) {
        entry.lastSyncedAt = 0;
        entry.lastSyncedConfigFp = '';
      }
      if (!config.enabled) return;
      const targetUrl = url || e?.url || (typeof wc.getURL === 'function' ? wc.getURL() : '');
      if (isBiliMainSiteUrl(targetUrl)) {
        void ensureCdpRegistration(wc, entry);
      }
    };

    const onNavigateSync = (_e, url) => {
      if (entry.disposed || !isWcAlive(wc) || !config.enabled) return;
      const targetUrl = url || (typeof wc.getURL === 'function' ? wc.getURL() : '');
      if (isBiliMainSiteUrl(targetUrl)) {
        if (entry.warmedUpBlank) {
          entry.warmedUpBlank = false;
          try {
            const nh = wc.navigationHistory;
            if (nh && typeof nh.getEntryAtIndex === 'function' && typeof nh.removeEntryAtIndex === 'function') {
              const firstEntry = nh.getEntryAtIndex(0);
              if (firstEntry && firstEntry.url === 'about:blank') {
                nh.removeEntryAtIndex(0);
              }
            }
          } catch {}
        }
        void ensureCdpRegistration(wc, entry).then(() => syncLoadedPage(wc, entry));
      }
    };

    wc.on('did-start-navigation', onPotentialBiliNav);
    wc.on('will-navigate', (_e, url) => onPotentialBiliNav(_e, url, false, true));
    wc.on('did-navigate', onNavigateSync);
    wc.on('did-navigate-in-page', onNavigateSync);
    wc.on('dom-ready', () => {
      if (entry.disposed || !isWcAlive(wc) || !config.enabled) return;
      const curUrl = typeof wc.getURL === 'function' ? wc.getURL() : '';
      if (isBiliMainSiteUrl(curUrl)) {
        void ensureCdpRegistration(wc, entry).then(() => syncLoadedPage(wc, entry));
      }
    });

    wc.once('destroyed', () => {
      entry.disposed = true;
      boundViews.delete(wc);
      try {
        if (entry.origLoadURL && isWcAlive(wc)) wc.loadURL = entry.origLoadURL;
      } catch {}
      try {
        if (entry.listenersAttached && typeof wc.isDestroyed === 'function' && !wc.isDestroyed() && wc.debugger?.removeListener) {
          wc.debugger.removeListener('message', onDebuggerMessage);
          wc.debugger.removeListener('detach', onDebuggerDetach);
        }
      } catch {}
    });

    // 若绑定时开启净化且标签页已停留在 B 站主站则立即激活；未开启或非 B 站标签页保持零 CDP 开销
    const initialUrl = typeof wc.getURL === 'function' ? wc.getURL() : '';
    if (config.enabled && isBiliMainSiteUrl(initialUrl)) {
      void ensureCdpRegistration(wc, entry);
    }
  }

  function dispose() {
    for (const [wc, entry] of boundViews.entries()) {
      entry.disposed = true;
      try {
        if (entry.origLoadURL && isWcAlive(wc)) wc.loadURL = entry.origLoadURL;
      } catch {}
      try {
        if (entry.listenersAttached && isWcAlive(wc) && wc.debugger?.removeListener) {
          if (entry.messageHandler) wc.debugger.removeListener('message', entry.messageHandler);
          if (entry.detachHandler) wc.debugger.removeListener('detach', entry.detachHandler);
        }
      } catch {}
    }
    boundViews.clear();
  }

  return {
    init,
    bind,
    dispose,
    isCdpActivated: wc => !!boundViews.get(wc)?.cdpActivated,
    getConfig: () => snapshot().config,
    getStats: () => snapshot().stats,
    read: () => snapshot(),
    saveConfig,
    blockAuthor,
    unblockAuthor,
    resetStats,
  };
}

module.exports = {
  DEFAULT_CONFIG,
  MAX_BACKFILL_PAGES,
  TARGET_MIN_FEED_ITEMS,
  WBI_MIN_FEED_ITEMS,
  BACKFILL_TIMEOUT_MS,
  WBI_BACKFILL_TIMEOUT_MS,
  EMPTY_BACKFILL_TIMEOUT_MS,
  PREFETCH_POOL_MAX,
  PREFETCH_POOL_TTL_MS,
  GLOBAL_SEEN_MAX,
  SOFT_FALLBACK_MIN_ITEMS,
  BRIDGE_NAME,
  normalizeConfig,
  configFingerprint,
  isBiliMainSiteUrl,
  isBiliHomePathname,
  isRcmdApiUrl,
  isWbiRcmdUrl,
  parseDurationSec,
  parseCountNumber,
  isAdOrNonVideoItem,
  isHardBlockReason,
  evaluateRcmdItem,
  selectSoftFallbackItems,
  filterRcmdItems,
  backfillRcmdItems,
  buildNextBackfillUrl,
  evaluateDomCard,
  buildInjectedScript,
  createService,
};
