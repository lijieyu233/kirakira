// tests/bili-purify.test.js —— 主浏览器 B 站推荐净化单元测试 + DOM 防遮挡验证
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { JSDOM } = require('jsdom');
const bp = require('../src/main/browser/bili-purify');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('ok ' + name);
}

const makeItem = (overrides = {}) => ({
  id: 1001,
  bvid: 'BV1xx411c7mD',
  goto: 'av',
  uri: 'https://www.bilibili.com/video/BV1xx411c7mD',
  title: '深度剖析现代渲染管线',
  duration: 620,
  owner: { mid: 42, name: '技术UP主' },
  stat: { view: 52000, like: 3600 },
  ...overrides,
});

(async () => {
  await test('工具函数：接口 URL 识别、时长解析与播放量单位换算', () => {
    assert.equal(bp.isRcmdApiUrl('https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd?ps=12&w_rid=abc'), true);
    assert.equal(bp.isRcmdApiUrl('https://api.bilibili.com/x/web-interface/index/top/feed/rcmd?fresh_idx=1'), true);
    assert.equal(bp.isRcmdApiUrl('https://api.bilibili.com/x/web-interface/view?bvid=BV1xx'), false);
    assert.equal(bp.isWbiRcmdUrl('https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd?ps=12&w_rid=abc'), true);
    assert.equal(bp.isWbiRcmdUrl('https://api.bilibili.com/x/web-interface/index/top/feed/rcmd?fresh_idx=1'), false);
    assert.equal(bp.BACKFILL_TIMEOUT_MS, 700, '普通非 WBI 补页默认超时压至 700ms');
    assert.equal(bp.WBI_BACKFILL_TIMEOUT_MS, 650, 'WBI 单路补页默认超时压至 650ms');
    assert.equal(bp.EMPTY_BACKFILL_TIMEOUT_MS, 400, '整批全滤空(0条)极短兜底补页超时为 400ms');
    assert.equal(bp.WBI_MIN_FEED_ITEMS, 4, 'WBI 免补页阈值 4 条');

    assert.equal(bp.parseDurationSec(185), 185);
    assert.equal(bp.parseDurationSec('03:05'), 185);
    assert.equal(bp.parseDurationSec('1:02:10'), 3730);
    assert.equal(bp.parseDurationSec(''), null);

    assert.equal(bp.parseCountNumber(3500), 3500);
    assert.equal(bp.parseCountNumber('1.2万'), 12000);
    assert.equal(bp.parseCountNumber('2.5w'), 25000);
    assert.equal(bp.parseCountNumber('1.5亿'), 150000000);
    assert.equal(bp.parseCountNumber('850'), 850);
    assert.equal(bp.parseCountNumber('--'), null);

    assert.equal(bp.isBiliHomePathname('/'), true);
    assert.equal(bp.isBiliHomePathname('/index.html'), true);
    assert.equal(bp.isBiliHomePathname('/zh-Hans'), true);
    assert.equal(bp.isBiliHomePathname('/zh-Hans/'), true);
    assert.equal(bp.isBiliHomePathname('/video/BV1xx411c7mD'), false);
    assert.equal(bp.isBiliHomePathname('/zh-Hans/video/BV1xx411c7mD'), false);

    // 注入脚本文法完整校验（防止模板字符串转义丢失导致浏览器侧 SyntaxError）
    const injected = bp.buildInjectedScript(bp.DEFAULT_CONFIG, 'deadbeef');
    assert.doesNotThrow(() => new Function(injected), '生成的 document_start 注入脚本必须无语法错误');
    assert(!injected.includes("'mouseover'") && !injected.includes("'pointerover'"), '不再挂载高频 mouseover/pointerover 捕获监听');
    assert(!injected.includes('backdrop-filter'), '移除按钮 backdrop-filter 避免多卡片额外 GPU 合成层');
  });

  await test('过滤规则全覆盖：总开关、广告/直播/课堂/竖屏、时长、播放量、赞播比、关键词与 UP 黑名单', () => {
    const baseCfg = bp.normalizeConfig({
      enabled: true,
      minDurationSec: 180,
      minViews: 3000,
      minLikeRatioPct: 5,
      blockAdsAndLive: true,
      blockedKeywords: ['震惊', 'ClickBait'],
      blockedAuthors: ['营销号UP'],
    });

    // 1. 优质视频放行（边界值 >= 阈值）
    assert.deepEqual(bp.evaluateRcmdItem(makeItem({ duration: 180, stat: { view: 3000, like: 150 } }), baseCfg), { keep: true, reason: null });

    // 2. 总开关关闭全部放行
    assert.equal(bp.evaluateRcmdItem(makeItem({ goto: 'ad', duration: 10 }), { ...baseCfg, enabled: false }).keep, true);

    // 3. 广告 / 直播 / 课堂 / 竖屏 / 商业推广拦截
    for (const bad of [
      makeItem({ goto: 'ad' }),
      makeItem({ goto: 'live' }),
      makeItem({ goto: 'vertical_av' }),
      makeItem({ goto: 'ogv' }),
      makeItem({ is_ad: true }),
      makeItem({ is_story: true }),
      makeItem({ business_info: { is_ad: true } }),
      makeItem({ ad_info: { creative_id: 1 } }),
      makeItem({ uri: 'https://live.bilibili.com/12345' }),
      makeItem({ uri: 'https://www.bilibili.com/cheese/play/ss123' }),
      makeItem({ uri: 'https://cm.bilibili.com/ad?id=1' }),
    ]) {
      assert.deepEqual(bp.evaluateRcmdItem(bad, baseCfg), { keep: false, reason: 'adsAndLive' });
    }
    // 关闭 blockAdsAndLive 时不拦截非广告项
    assert.equal(bp.evaluateRcmdItem(makeItem({ goto: 'live' }), { ...baseCfg, blockAdsAndLive: false }).keep, true);

    // 4. 短时长拦截
    assert.deepEqual(bp.evaluateRcmdItem(makeItem({ duration: 179 }), baseCfg), { keep: false, reason: 'shortDuration' });
    assert.equal(bp.evaluateRcmdItem(makeItem({ duration: 30 }), { ...baseCfg, minDurationSec: 0 }).keep, true);

    // 5. 低播放量 & 低赞播比拦截
    assert.deepEqual(bp.evaluateRcmdItem(makeItem({ stat: { view: 2999, like: 500 } }), baseCfg), { keep: false, reason: 'lowViewsOrRatio' });
    assert.deepEqual(bp.evaluateRcmdItem(makeItem({ stat: { view: 10000, like: 499 } }), baseCfg), { keep: false, reason: 'lowViewsOrRatio' });
    // 缺少 like 数据时赞播比不误杀
    assert.equal(bp.evaluateRcmdItem(makeItem({ stat: { view: 10000 } }), baseCfg).keep, true);

    // 6. 关键词黑名单（大小写不敏感）
    assert.deepEqual(bp.evaluateRcmdItem(makeItem({ title: '震惊！三秒学会' }), baseCfg), { keep: false, reason: 'blockedKeyword' });
    assert.deepEqual(bp.evaluateRcmdItem(makeItem({ title: 'super clickbait title' }), baseCfg), { keep: false, reason: 'blockedKeyword' });

    // 7. UP 主黑名单（大小写不敏感）
    assert.deepEqual(bp.evaluateRcmdItem(makeItem({ owner: { name: '营销号up' } }), baseCfg), { keep: false, reason: 'blockedAuthor' });

    // 8. DOM 卡片评估
    assert.deepEqual(bp.evaluateDomCard({ isAdOrNonVideo: false, title: '普通视频', author: '营销号UP', durationText: '05:00', viewsText: '1.2万' }, baseCfg), { keep: false, reason: 'blockedAuthor' });
    assert.deepEqual(bp.evaluateDomCard({ isAdOrNonVideo: false, title: '短视频', author: '正常UP', durationText: '01:20', viewsText: '1.2万' }, baseCfg), { keep: false, reason: 'shortDuration' });
    assert.deepEqual(bp.evaluateDomCard({ isAdOrNonVideo: false, title: '冷门视频', author: '正常UP', durationText: '05:20', viewsText: '980' }, baseCfg), { keep: false, reason: 'lowViewsOrRatio' });
    assert.deepEqual(bp.evaluateDomCard({ isAdOrNonVideo: true, title: '推广', author: 'A', durationText: '05:20', viewsText: '2万' }, baseCfg), { keep: false, reason: 'adsAndLive' });
  });

  await test('单轮并发补页与超时兜底：>=6 免补页、<3 并发 2 请求 1 RTT、超时 AbortController 立刻返回', async () => {
    const cfg = bp.normalizeConfig({ minDurationSec: 180, minViews: 3000 });

    // 1) 首批过滤后 >= 6 条 -> 0 补页立刻秒返
    let zeroCalls = 0;
    const enoughItems = Array.from({ length: 6 }, (_, i) => makeItem({ bvid: 'BV1enough0' + i, duration: 300 }));
    const zeroRes = await bp.backfillRcmdItems({
      initialItems: [...enoughItems, makeItem({ bvid: 'BV1bad01', duration: 20 })],
      config: cfg,
      fetchNextPage: async () => { zeroCalls++; return []; },
    });
    assert.equal(zeroCalls, 0, '首批有效卡片 >= 6 条时不发起补页请求');
    assert.equal(zeroRes.kept.length, 6);
    assert.equal(zeroRes.pagesFetched, 0);
    assert.equal(zeroRes.timedOut, false);
    assert.equal(zeroRes.delta.shortDuration, 1);

    // 2) 首批有效 3~5 条 -> 最多单轮 1 次补页
    let singleCalls = 0;
    const midItems = [
      makeItem({ bvid: 'BV1mid01', duration: 300 }),
      makeItem({ bvid: 'BV1mid02', duration: 300 }),
      makeItem({ bvid: 'BV1mid03', duration: 300 }),
      makeItem({ bvid: 'BV1midbad', duration: 30 }),
    ];
    const midRes = await bp.backfillRcmdItems({
      initialItems: midItems,
      config: cfg,
      fetchNextPage: async (n) => {
        singleCalls++;
        return [makeItem({ bvid: 'BV1midExtra' + n, duration: 360 })];
      },
    });
    assert.equal(singleCalls, 1, '首批有效 3~5 条时最多补 1 次，严禁串行多轮');
    assert.equal(midRes.kept.length, 4);
    assert.equal(midRes.pagesFetched, 1);

    // 3) 首批极端 < 3 条 -> 单轮并发 Promise.all 发 2 个请求（总耗时 ≈ 1 次 RTT），且合并去重
    const startTimes = [];
    const t0 = Date.now();
    const pages = [
      [
        makeItem({ bvid: 'BV1good001', duration: 300 }), // 与首批重复应去重
        makeItem({ bvid: 'BV1good002', duration: 310 }),
        makeItem({ bvid: 'BV1good003', duration: 320 }),
      ],
      [
        makeItem({ bvid: 'BV1good003', duration: 320 }), // 与第 1 路并发重复应去重
        makeItem({ bvid: 'BV1good004', duration: 330 }),
        makeItem({ bvid: 'BV1good005', duration: 340 }),
        makeItem({ bvid: 'BV1good006', duration: 350 }),
      ],
    ];
    const concRes = await bp.backfillRcmdItems({
      initialItems: [
        makeItem({ bvid: 'BV1good001', duration: 300 }),
        makeItem({ bvid: 'BV1short01', duration: 40 }),
        makeItem({ bvid: 'BV1ad00001', goto: 'ad' }),
      ],
      config: cfg,
      timeoutMs: 1000,
      fetchNextPage: async (n) => {
        startTimes.push(Date.now() - t0);
        await new Promise(r => setTimeout(r, 45));
        return pages[n - 1] || [];
      },
    });
    const elapsedConc = Date.now() - t0;
    assert.equal(concRes.pagesFetched, 2, '极端 < 3 条时并发发 2 个请求');
    assert.equal(startTimes.length, 2);
    assert(Math.abs(startTimes[1] - startTimes[0]) < 25, '两路补页请求必须同轮并发发出而非串行');
    assert(elapsedConc < 120, '并发 2 路总耗时应接近单次 RTT（实际 ' + elapsedConc + 'ms）');
    assert.equal(concRes.kept.length, 6);
    assert.equal(new Set(concRes.kept.map(x => x.bvid)).size, 6, '并发合并去重无重复 bvid');
    assert.equal(concRes.delta.total, 2);
    assert.equal(concRes.delta.shortDuration, 1);
    assert.equal(concRes.delta.adsAndLive, 1);

    // 4) 超时保护：慢请求触发 AbortController 中止并立刻返回已有有效卡片（含超时前已返回的并发分支）
    const signals = [];
    const tTimeout = Date.now();
    const timeoutRes = await bp.backfillRcmdItems({
      initialItems: [makeItem({ bvid: 'BV1init001', duration: 400 })],
      config: cfg,
      timeoutMs: 60,
      fetchNextPage: async (n, { signal } = {}) => {
        signals.push(signal);
        if (n === 1) {
          await new Promise(r => setTimeout(r, 15));
          return [makeItem({ bvid: 'BV1fast001', duration: 420 })];
        }
        // 第 2 路模拟卡死网络，直到 abort 或 500ms
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 500);
          if (signal) {
            signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
          }
        });
        return [makeItem({ bvid: 'BV1late001', duration: 420 })];
      },
    });
    const timeoutElapsed = Date.now() - tTimeout;
    assert.equal(timeoutRes.timedOut, true, '慢补页命中超时保护');
    assert(timeoutElapsed < 250, '超时后立即放行不卡死首屏（实际 ' + timeoutElapsed + 'ms）');
    assert(signals.every(s => s && s.aborted === true), '超时触发 AbortController.abort()');
    assert.deepEqual(timeoutRes.kept.map(x => x.bvid), ['BV1init001', 'BV1fast001'], '超时时保留首批与已返回分支的有效卡片');

    // WBI 签名 URL 保持 w_rid 参数不被篡改；非 WBI URL 递增 fresh_idx
    const wbiUrl = 'https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd?fresh_idx=1&w_rid=deadbeef&wts=1700000000';
    assert.equal(bp.buildNextBackfillUrl(wbiUrl, 1), wbiUrl);
    const legacyUrl = 'https://api.bilibili.com/x/web-interface/index/top/feed/rcmd?fresh_idx=1&fresh_idx_1h=1';
    const nextLegacy = new URL(bp.buildNextBackfillUrl(legacyUrl, 2));
    assert.equal(nextLegacy.searchParams.get('fresh_idx'), '3');
    assert.equal(nextLegacy.searchParams.get('fresh_idx_1h'), '3');

    // 5) WBI 智能补页：首批 >= 4 条 0ms 放行；< 4 条仅发 1 路（绝不发 2 次相同请求）
    let wbiSkipCalls = 0;
    const wbiEnough = Array.from({ length: 4 }, (_, i) => makeItem({ bvid: 'BV1wbiOk0' + i, duration: 300 }));
    const wbiSkipRes = await bp.backfillRcmdItems({
      initialItems: [...wbiEnough, makeItem({ bvid: 'BV1wbiBad', duration: 20 })],
      config: cfg,
      isWbi: true,
      fetchNextPage: async () => { wbiSkipCalls++; return []; },
    });
    assert.equal(wbiSkipCalls, 0, 'WBI 首批 >= 4 条有效视频直接 0 补页放行');
    assert.equal(wbiSkipRes.kept.length, 4);

    let wbiSingleCalls = 0;
    const wbiOneRes = await bp.backfillRcmdItems({
      initialItems: [makeItem({ bvid: 'BV1wbiOne', duration: 300 }), makeItem({ bvid: 'BV1wbiShort', duration: 15 })],
      config: cfg,
      isWbi: true,
      fetchNextPage: async () => {
        wbiSingleCalls++;
        return [makeItem({ bvid: 'BV1wbiFill1', duration: 400 })];
      },
    });
    assert.equal(wbiSingleCalls, 1, 'WBI 首批 < 4 条最多仅发 1 路补页，绝不并发 2 次相同 URL');
    assert.equal(wbiOneRes.kept.length, 2);
  });

  await test('网络拦截回归：0ms 首包零阻塞放行 + 后台异步预取下轮合并 + 跨批去重 + 0条兜底补页 + xhr.abort 中止', async () => {
    const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
      url: 'https://www.bilibili.com/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    if (typeof w.Headers !== 'function' && typeof globalThis.Headers === 'function') w.Headers = globalThis.Headers;
    if (typeof w.Response !== 'function' && typeof globalThis.Response === 'function') w.Response = globalThis.Response;
    if (typeof w.AbortController !== 'function' && typeof globalThis.AbortController === 'function') w.AbortController = globalThis.AbortController;
    const fetchCalls = [];
    let origXhrSendCalls = 0;

    // 注入前先挂可控的原始 fetch 与 XHR.prototype.send
    let fetchMode = 'zero-block-prefetch';
    let lastAbortSignal = null;
    w.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      fetchCalls.push({ url, init: init || {}, ts: Date.now() });
      const makeResp = (bodyObj) => {
        const text = JSON.stringify(bodyObj);
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          url,
          headers: new w.Headers({ 'content-type': 'application/json' }),
          clone() { return this; },
          async json() { return bodyObj; },
          async text() { return text; },
        };
      };
      if (fetchMode === 'zero-block-prefetch') {
        const idx = fetchCalls.length;
        if (idx === 1) {
          // 首批 12 条模拟仅 2 条合规：必须 0ms 立即放行，绝不阻塞等后台预取
          return makeResp({
            code: 0,
            data: {
              item: [
                makeItem({ bvid: 'BV1p1good1', duration: 400 }),
                makeItem({ bvid: 'BV1p1good2', duration: 420 }),
                ...Array.from({ length: 10 }, (_, i) => makeItem({ bvid: 'BV1p1bad' + i, duration: 25 })),
              ],
            },
          });
        }
        if (idx === 2) {
          // 后台异步预取请求（故意慢 80ms，验证绝不阻塞首批放行）
          await new Promise(r => setTimeout(r, 80));
          return makeResp({
            code: 0,
            data: {
              item: [
                makeItem({ bvid: 'BV1p1good1', duration: 400 }), // 与首批重复 -> 跨批 seen 去重
                makeItem({ bvid: 'BV1pre001', duration: 500 }),
                makeItem({ bvid: 'BV1pre002', duration: 510 }),
                makeItem({ bvid: 'BV1pre003', duration: 520 }),
                makeItem({ bvid: 'BV1preBad', duration: 20 }),
              ],
            },
          });
        }
        // 下一轮 rcmd 请求（带 1 条与首批重复的 BV1p1good2 + 1 条与预取池重复的 BV1pre001 + 1 条全新 BV1p2good1）
        return makeResp({
          code: 0,
          data: {
            item: [
              makeItem({ bvid: 'BV1p1good2', duration: 420 }),
              makeItem({ bvid: 'BV1pre001', duration: 500 }),
              makeItem({ bvid: 'BV1p2good1', duration: 460 }),
            ],
          },
        });
      }
      if (fetchMode === 'all-filtered-fallback') {
        const idx = fetchCalls.length;
        if (idx === 1) {
          // 整批全军覆没 (0 条合规) -> 触发单次极短兜底补页
          return makeResp({
            code: 0,
            data: {
              item: [
                makeItem({ bvid: 'BV1zeroBad1', duration: 15 }),
                makeItem({ bvid: 'BV1zeroBad2', goto: 'ad' }),
              ],
            },
          });
        }
        return makeResp({
          code: 0,
          data: {
            item: [
              makeItem({ bvid: 'BV1zeroSaved1', duration: 600 }),
              makeItem({ bvid: 'BV1zeroSaved2', duration: 620 }),
            ],
          },
        });
      }
      if (fetchMode === 'xhr-abort') {
        lastAbortSignal = init && init.signal;
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve(makeResp({ code: 0, data: { item: [] } })), 2000);
          if (lastAbortSignal) {
            lastAbortSignal.addEventListener('abort', () => {
              clearTimeout(timer);
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            }, { once: true });
          }
        });
      }
      if (fetchMode === 'http-403') {
        const text = JSON.stringify({ code: -403, message: 'access denied' });
        return {
          ok: false,
          status: 403,
          statusText: 'Forbidden',
          url,
          headers: new w.Headers({ 'content-type': 'application/json' }),
          async text() { return text; },
          async json() { return JSON.parse(text); },
        };
      }
      if (fetchMode === 'non-json') {
        const text = '<html>bad gateway</html>';
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          url,
          headers: new w.Headers({ 'content-type': 'text/html' }),
          async text() { return text; },
        };
      }
      throw new TypeError('network down');
    };

    const origOpen = w.XMLHttpRequest.prototype.open;
    w.XMLHttpRequest.prototype.send = function mockOrigSend() {
      origXhrSendCalls++;
    };

    try {
      const script = bp.buildInjectedScript({ ...bp.DEFAULT_CONFIG, minDurationSec: 180, minViews: 3000 }, 'tok-net');
      w.eval(script);

      // 1) 首批仅剩 2 条合规：0ms 立即放行（不等 80ms 后台预取），随后后台预取落入 prefetchPool，下一轮 0ms 合并且跨批去重
      const wbiUrl = 'https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd?ps=12&w_rid=abc123&wts=1700000000';
      const tFirst = Date.now();
      const resp1 = await w.fetch(wbiUrl, { method: 'GET', credentials: 'include' });
      const data1 = await resp1.json();
      const firstElapsed = Date.now() - tFirst;
      assert(firstElapsed < 50, '首批剩 2 条合规必须 0ms 立即放行，绝不等待 80ms 后台预取（实际 ' + firstElapsed + 'ms）');
      assert.deepEqual(data1.data.item.map(x => x.bvid), ['BV1p1good1', 'BV1p1good2']);

      // 等待后台预取完成进入 prefetchPool
      await new Promise(r => setTimeout(r, 120));
      assert.equal(fetchCalls.length, 2, '响应放行后后台仅发起 1 次异步预取');
      assert.equal(fetchCalls[1].init.cache, 'no-store', '后台预取显式携带 cache: no-store');
      assert.equal(w.__kkBiliPurifyDebug().prefetchPoolSize, 3, '预取池已缓存 3 条去重后的合规视频');

      // 第 2 轮 rcmd：0ms 合并预取池中尚未展示的视频，且跨批 globalSeen 杜绝重复
      const tSecond = Date.now();
      const resp2 = await w.fetch(wbiUrl, { method: 'GET', credentials: 'include' });
      const data2 = await resp2.json();
      const secondElapsed = Date.now() - tSecond;
      assert(secondElapsed < 50, '第 2 轮合并预取池 0ms 放行（实际 ' + secondElapsed + 'ms）');
      assert.deepEqual(
        data2.data.item.map(x => x.bvid),
        ['BV1pre001', 'BV1p2good1', 'BV1pre002', 'BV1pre003'],
        '第 2 轮同步合并预取池并严格跨批去重（不重复展示 BV1p1good2 / BV1pre001）'
      );
      assert(w.__kkBiliPurifyDebug().perf.rcmdPrefetchHits >= 2, '统计记录命中预取池');

      // 1.5) 整批全军覆没 (0 条合规且预取池为空) -> 触发最多 1 次极短兜底补页
      await new Promise(r => setTimeout(r, 30));
      w.__kkBiliPurifyUpdateConfig({ minDurationSec: 181 }); // 变更配置清空预取池与 seen
      fetchMode = 'all-filtered-fallback';
      fetchCalls.length = 0;
      const respZero = await w.fetch(wbiUrl, { method: 'GET', credentials: 'include' });
      const dataZero = await respZero.json();
      assert.equal(fetchCalls.length, 2, '0 条合规时触发 1 次极短兜底补页');
      assert.equal(fetchCalls[1].init.cache, 'no-store', '兜底补页携带 cache: no-store');
      assert.deepEqual(dataZero.data.item.map(x => x.bvid), ['BV1zeroSaved1', 'BV1zeroSaved2']);

      // 1.6) xhr.abort() 同步触发 AbortController.abort() 中止在途 rawFetch 且不回退 origSend
      fetchMode = 'xhr-abort';
      fetchCalls.length = 0;
      origXhrSendCalls = 0;
      lastAbortSignal = null;
      const xhrAbort = new w.XMLHttpRequest();
      xhrAbort.open('GET', wbiUrl, true);
      xhrAbort.send();
      assert(lastAbortSignal && lastAbortSignal.aborted === false, 'XHR 拦截为在途 rawFetch 挂载 AbortController');
      xhrAbort.abort();
      assert.equal(lastAbortSignal.aborted, true, 'xhr.abort() 同步中止在途 rawFetch');
      await new Promise(r => setTimeout(r, 25));
      assert.equal(origXhrSendCalls, 0, '主动 abort 后绝不回退 origSend');

      // 2) XHR 拿到 HTTP 403 响应：直接回填，绝不再调用 origSend 发双倍请求
      fetchMode = 'http-403';
      fetchCalls.length = 0;
      origXhrSendCalls = 0;
      await new Promise((resolve) => {
        const xhr = new w.XMLHttpRequest();
        origOpen.call(xhr, 'GET', wbiUrl, true);
        xhr.open('GET', wbiUrl, true);
        xhr.addEventListener('load', () => {
          assert.equal(xhr.status, 403);
          assert(xhr.responseText.includes('access denied'));
          resolve();
        });
        xhr.send();
      });
      assert.equal(fetchCalls.length, 1);
      assert.equal(origXhrSendCalls, 0, 'XHR 拿到 4xx/5xx 响应时不重发 origSend');

      // 3) XHR 拿到非 JSON 响应：直接原样回填，不重发 origSend
      fetchMode = 'non-json';
      fetchCalls.length = 0;
      origXhrSendCalls = 0;
      await new Promise((resolve) => {
        const xhr = new w.XMLHttpRequest();
        xhr.open('GET', wbiUrl, true);
        xhr.addEventListener('load', () => {
          assert.equal(xhr.responseText, '<html>bad gateway</html>');
          resolve();
        });
        xhr.send();
      });
      assert.equal(fetchCalls.length, 1);
      assert.equal(origXhrSendCalls, 0, 'XHR 拿到非 JSON 响应时不重发 origSend');

      // 4) 仅 rawFetch 抛网络异常时才回退 origSend
      fetchMode = 'network-error';
      origXhrSendCalls = 0;
      const xhrErr = new w.XMLHttpRequest();
      xhrErr.open('GET', wbiUrl, true);
      xhrErr.send();
      await new Promise(r => setTimeout(r, 20));
      assert.equal(origXhrSendCalls, 1, '仅在 rawFetch 抛网络异常时回退 origSend');
    } finally {
      try { w.__kkBiliPurifyUpdateConfig({ enabled: false }); } catch {}
      w.close();
    }
  });

  await test('按需懒激活 CDP：非 B 站标签页零激活、命中 B 站并行下发 CDP（含 Page.enable 保障首跳 document_start）、同 URL 短时去重', async () => {
    const svc = bp.createService({});
    svc.init();

    const makeMockWc = (initialUrl) => {
      const wc = new EventEmitter();
      const dbg = new EventEmitter();
      let attached = false;
      const cdpCalls = [];
      const execCalls = [];
      let curUrl = initialUrl;
      dbg.isAttached = () => attached;
      dbg.attach = () => { attached = true; };
      dbg.sendCommand = async (method, params) => {
        cdpCalls.push({ method, params });
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
          return { identifier: 'script-' + cdpCalls.length };
        }
        return {};
      };
      wc.debugger = dbg;
      wc.isDestroyed = () => false;
      wc.getURL = () => curUrl;
      wc.setURL = (u) => { curUrl = u; };
      wc.executeJavaScript = async (code) => { execCalls.push(code); return true; };
      return { wc, dbg, cdpCalls, execCalls };
    };

    // 1) 非 B 站标签页（about:blank -> github.com）全程零 CDP 激活
    const otherTab = makeMockWc('about:blank');
    svc.bind(otherTab.wc, { tabId: 'tab-other' });
    await new Promise(r => setTimeout(r, 15));
    assert.equal(otherTab.dbg.isAttached(), false, '非 B 站标签页 bind 时不 attach debugger');
    assert.equal(otherTab.cdpCalls.length, 0, '非 B 站标签页零 CDP 命令调用');
    assert.equal(svc.isCdpActivated(otherTab.wc), false);

    otherTab.wc.setURL('https://github.com/trending');
    otherTab.wc.emit('did-start-navigation', {}, 'https://github.com/trending', false, true);
    otherTab.wc.emit('did-navigate', {}, 'https://github.com/trending');
    otherTab.wc.emit('dom-ready');
    await new Promise(r => setTimeout(r, 15));
    await svc.saveConfig({ minDurationSec: 240 });
    assert.equal(otherTab.dbg.isAttached(), false, '访问普通网页与修改净化配置均不唤醒非 B 站标签页 CDP');
    assert.equal(otherTab.cdpCalls.length, 0);
    assert.equal(otherTab.execCalls.length, 0);

    // 2) 当同一标签页导航到 bilibili.com 时才按需激活 CDP（且省略 Page.enable，3 条命令并行下发）
    const cdpStartTimes = [];
    const origSendCmd = otherTab.dbg.sendCommand;
    const tCdp0 = Date.now();
    otherTab.dbg.sendCommand = async (method, params) => {
      cdpStartTimes.push({ method, start: Date.now() - tCdp0 });
      await new Promise(r => setTimeout(r, 25));
      return origSendCmd(method, params);
    };
    otherTab.wc.setURL('https://www.bilibili.com/');
    otherTab.wc.emit('did-start-navigation', {}, 'https://www.bilibili.com/', false, true);
    await new Promise(r => setTimeout(r, 60));
    const cdpTotal = Date.now() - tCdp0;
    otherTab.dbg.sendCommand = origSendCmd;
    assert.equal(otherTab.dbg.isAttached(), true, '命中 bilibili.com 后懒激活 CDP');
    assert.equal(svc.isCdpActivated(otherTab.wc), true);
    assert(otherTab.cdpCalls.some(c => c.method === 'Page.enable'), '命中 B 站时必须并行开启 Page.enable，否则跨进程导航首次 document_start 不执行');
    assert(otherTab.cdpCalls.some(c => c.method === 'Runtime.enable'));
    assert(otherTab.cdpCalls.some(c => c.method === 'Runtime.addBinding' && c.params.name === bp.BRIDGE_NAME));
    assert(otherTab.cdpCalls.some(c => c.method === 'Page.addScriptToEvaluateOnNewDocument'));
    assert.equal(cdpStartTimes.length, 4, '首次初始化并行下发 4 条 CDP 命令');
    assert(
      Math.max(...cdpStartTimes.map(x => x.start)) - Math.min(...cdpStartTimes.map(x => x.start)) < 20,
      'Page.enable / Runtime.enable / Runtime.addBinding / addScriptToEvaluateOnNewDocument 必须并行下发'
    );
    assert(cdpTotal < 110, '并行 CDP 初始化总耗时接近单次往返（实际 ' + cdpTotal + 'ms）');

    // 3) 同 URL 连续触发 did-navigate + dom-ready 时按指纹去重，仅执行 1 次 executeJavaScript
    otherTab.execCalls.length = 0;
    otherTab.wc.emit('did-navigate', {}, 'https://www.bilibili.com/');
    otherTab.wc.emit('dom-ready');
    await new Promise(r => setTimeout(r, 20));
    assert.equal(otherTab.execCalls.length, 1, '同一次加载的 did-navigate 与 dom-ready 去重为 1 次 executeJavaScript');

    // 配置变更时仍强制热同步，且不被后台慢标签页 executeJavaScript 阻塞 saveConfig 返回
    otherTab.wc.executeJavaScript = async (code) => {
      otherTab.execCalls.push(code);
      await new Promise(r => setTimeout(r, 400));
      return true;
    };
    const tSave = Date.now();
    await svc.saveConfig({ minDurationSec: 300 });
    const saveElapsed = Date.now() - tSave;
    assert.equal(otherTab.execCalls.length, 2, '配置更新强制热同步不受去重阻塞');
    assert(saveElapsed < 100, 'saveConfig 不被慢标签页 executeJavaScript 阻塞（实际 ' + saveElapsed + 'ms）');

    // 4) 关闭净化 (enabled: false) 访问 B 站：绝不 attach debugger 或触发 Runtime.enable；切回 true 时自动补注
    const svcDisabled = bp.createService({});
    svcDisabled.init();
    await svcDisabled.saveConfig({ enabled: false });
    const biliTab = makeMockWc('https://www.bilibili.com/');
    svcDisabled.bind(biliTab.wc, { tabId: 'tab-bili-off' });
    biliTab.wc.emit('did-start-navigation', {}, 'https://www.bilibili.com/', false, true);
    biliTab.wc.emit('did-navigate', {}, 'https://www.bilibili.com/');
    biliTab.wc.emit('dom-ready');
    await new Promise(r => setTimeout(r, 20));
    assert.equal(biliTab.dbg.isAttached(), false, 'enabled: false 访问 B 站不 attach debugger');
    assert.equal(biliTab.cdpCalls.length, 0, 'enabled: false 访问 B 站零 CDP 调用（无 Runtime.enable）');
    assert.equal(svcDisabled.isCdpActivated(biliTab.wc), false);

    // 从 false 切回 true -> 自动补注并热同步已有 B 站标签页
    await svcDisabled.saveConfig({ enabled: true });
    await new Promise(r => setTimeout(r, 25));
    assert.equal(biliTab.dbg.isAttached(), true, '切回 enabled: true 后自动为现有 B 站标签页补注 CDP');
    assert(biliTab.cdpCalls.some(c => c.method === 'Runtime.enable'));
    assert(biliTab.execCalls.length >= 1, '切回 enabled: true 后自动同步现有 B 站页面');
    svcDisabled.dispose();

    svc.dispose();
  });

  await test('document_start 零延迟注入与首屏防闪现：未触发 DOMContentLoaded 即注入样式与 Observer', async () => {
    const dom = new JSDOM('<!doctype html><html><head></head><body><div id="feed"></div></body></html>', {
      url: 'https://www.bilibili.com/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    // 模拟 document_start 阶段 readyState === 'loading'
    Object.defineProperty(d, 'readyState', { configurable: true, get: () => 'loading' });
    try {
      const script = bp.buildInjectedScript({ ...bp.DEFAULT_CONFIG, minDurationSec: 180, minViews: 3000 }, 'tok-ds');
      w.eval(script);

      // 不等待 DOMContentLoaded：样式、html 防预览标志与 Observer 必须已立即就绪
      assert(d.getElementById('kk-bili-purify-style'), 'document_start 立即注入净化样式');
      assert.equal(d.documentElement.classList.contains('kk-bili-no-hover-preview'), true, 'document_start 立即加禁预览标志');
      assert.equal(w.__kkBiliPurifyDebug().observerActive, true, 'document_start 立即启用 MutationObserver');

      // 在 DOMContentLoaded 触发前插入短视频卡片，当帧 < 50ms 自动隐藏
      const t0 = Date.now();
      const earlySlot = d.createElement('div');
      earlySlot.className = 'feed-card';
      earlySlot.id = 'early-short';
      earlySlot.innerHTML = `<div class="bili-video-card"><div class="bili-video-card__wrap">
        <a href="/video/BV1early001"><h3 class="bili-video-card__info--tit" title="首屏早插短视频">首屏早插短视频</h3></a>
        <span class="bili-video-card__info--author">水UP</span>
        <span class="bili-video-card__stats__duration">00:25</span>
        <span class="bili-video-card__stats--item">1万</span>
      </div></div>`;
      d.getElementById('feed').appendChild(earlySlot);

      let hiddenAt = null;
      while (Date.now() - t0 < 120) {
        if (earlySlot.getAttribute('data-kk-bili-hidden') === '1') {
          hiddenAt = Date.now() - t0;
          break;
        }
        await new Promise(r => setTimeout(r, 4));
      }
      assert(hiddenAt !== null && hiddenAt < 50, 'document_start 阶段插入的短视频应在 < 50ms 内隐藏（实际 ' + hiddenAt + 'ms）');
    } finally {
      try { w.__kkBiliPurifyUpdateConfig({ enabled: false }); } catch {}
      w.close();
    }
  });

  await test('增量 DOM 扫描：缓存跳过已处理卡片、新增卡片局部扫描、拉黑 UP 与禁用开关即时生效', async () => {
    const dom = new JSDOM(`<!doctype html><html><head></head><body>
      <div id="feed">
        <div class="feed-card" id="slot-1">
          <div class="bili-video-card">
            <div class="bili-video-card__wrap">
              <a href="/video/BV1ok000001"><h3 class="bili-video-card__info--tit" title="优质长视频教程">优质长视频教程</h3></a>
              <span class="bili-video-card__info--author">技术UP</span>
              <span class="bili-video-card__stats__duration">12:30</span>
              <span class="bili-video-card__stats--item">5.2万</span>
            </div>
          </div>
        </div>
        <div class="feed-card" id="slot-2">
          <div class="bili-video-card">
            <div class="bili-video-card__wrap">
              <a href="/video/BV1sh000002"><h3 class="bili-video-card__info--tit" title="一分钟水视频">一分钟水视频</h3></a>
              <span class="bili-video-card__info--author">短视频UP</span>
              <span class="bili-video-card__stats__duration">00:45</span>
              <span class="bili-video-card__stats--item">2万</span>
            </div>
          </div>
        </div>
      </div>
      <div id="unrelated-zone"></div>
    </body></html>`, {
      url: 'https://www.bilibili.com/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    const bridgeMsgs = [];
    w[bp.BRIDGE_NAME] = (raw) => bridgeMsgs.push(JSON.parse(raw));
    try {
      const script = bp.buildInjectedScript({
        ...bp.DEFAULT_CONFIG,
        minDurationSec: 180,
        minViews: 3000,
      }, 'tok123');
      w.eval(script);
      if (d.readyState === 'loading') {
        await new Promise((resolve) => {
          d.addEventListener('DOMContentLoaded', resolve, { once: true });
          setTimeout(resolve, 100);
        });
      }

      const dbg1 = w.__kkBiliPurifyDebug();
      assert.equal(dbg1.installed, true);
      assert.equal(dbg1.observerActive, true);
      assert.equal(d.getElementById('slot-1').getAttribute('data-kk-bili-hidden'), null, '优质卡片保留');
      assert.equal(d.getElementById('slot-2').getAttribute('data-kk-bili-hidden'), '1', '短视频卡片被隐藏');
      assert.equal(dbg1.perf.fullScanCount, 1);
      assert.equal(dbg1.perf.processedCards, 2);
      assert.equal(dbg1.blockButtons, 1);

      // 1) 无关 DOM 变更不触发任何扫描
      const scanBeforeNoise = dbg1.perf.scanCount;
      const noise = d.createElement('div');
      noise.textContent = 'header tooltip update';
      d.getElementById('unrelated-zone').appendChild(noise);
      await new Promise(r => setTimeout(r, 55));
      const dbgAfterNoise = w.__kkBiliPurifyDebug();
      assert.equal(dbgAfterNoise.perf.scanCount, scanBeforeNoise, '无关 DOM 变动零重扫');

      // 2) 新增卡片 -> 当帧局部增量扫描在 < 50ms 内完成（不再干等 180ms+），且不重扫旧卡片
      const tAdd = Date.now();
      const newSlot = d.createElement('div');
      newSlot.className = 'feed-card';
      newSlot.id = 'slot-3';
      newSlot.innerHTML = `<div class="bili-video-card"><div class="bili-video-card__wrap">
        <a href="/video/BV1new00003"><h3 class="bili-video-card__info--tit" title="第二条优质视频">第二条优质视频</h3></a>
        <span class="bili-video-card__info--author">技术UP</span>
        <span class="bili-video-card__stats__duration">08:00</span>
        <span class="bili-video-card__stats--item">1.5万</span>
      </div></div>`;
      const badSlot = d.createElement('div');
      badSlot.className = 'feed-card';
      badSlot.id = 'slot-bad-fast';
      badSlot.innerHTML = `<div class="bili-video-card"><div class="bili-video-card__wrap">
        <a href="/video/BV1bad00004"><h3 class="bili-video-card__info--tit" title="秒隐藏短视频">秒隐藏短视频</h3></a>
        <span class="bili-video-card__info--author">水UP</span>
        <span class="bili-video-card__stats__duration">00:30</span>
        <span class="bili-video-card__stats--item">2万</span>
      </div></div>`;
      d.getElementById('feed').appendChild(newSlot);
      d.getElementById('feed').appendChild(badSlot);
      let fastHiddenMs = null;
      while (Date.now() - tAdd < 120) {
        if (badSlot.getAttribute('data-kk-bili-hidden') === '1') {
          fastHiddenMs = Date.now() - tAdd;
          break;
        }
        await new Promise(r => setTimeout(r, 4));
      }
      assert(fastHiddenMs !== null && fastHiddenMs < 50, '增量插入的违规卡片必须在 < 50ms 内完成隐藏（实际 ' + fastHiddenMs + 'ms）');
      const dbgAfterAdd = w.__kkBiliPurifyDebug();
      assert.equal(dbgAfterAdd.perf.incrementalScanCount, 1, '同帧批量新增卡片合并为 1 次局部增量扫描');
      assert.equal(dbgAfterAdd.perf.processedCards, 4, '仅处理新增的 2 张卡片，跳过已处理卡片');
      assert.equal(dbgAfterAdd.blockButtons, 2);

      // 2.5) 骨架屏卡片：骨架在时跳过，骨架加 .hide 后当帧/极速复检隐藏
      const skelSlot = d.createElement('div');
      skelSlot.className = 'feed-card';
      skelSlot.id = 'slot-skel';
      skelSlot.innerHTML = `<div class="bili-video-card">
        <div class="bili-video-card__skeleton"></div>
        <div class="bili-video-card__wrap">
          <a href="/video/BV1skel0001"><h3 class="bili-video-card__info--tit" title="骨架转短视频">骨架转短视频</h3></a>
          <span class="bili-video-card__info--author">骨架UP</span>
          <span class="bili-video-card__stats__duration">00:40</span>
          <span class="bili-video-card__stats--item">5千</span>
        </div>
      </div>`;
      d.getElementById('feed').appendChild(skelSlot);
      await new Promise(r => setTimeout(r, 40));
      assert.equal(skelSlot.getAttribute('data-kk-bili-hidden'), null, '骨架屏期间暂不误隐藏');
      const tSkelHide = Date.now();
      skelSlot.querySelector('.bili-video-card__skeleton').classList.add('hide');
      let skelHiddenMs = null;
      while (Date.now() - tSkelHide < 160) {
        if (skelSlot.getAttribute('data-kk-bili-hidden') === '1') {
          skelHiddenMs = Date.now() - tSkelHide;
          break;
        }
        await new Promise(r => setTimeout(r, 4));
      }
      assert(skelHiddenMs !== null && skelHiddenMs < 60, '骨架屏消失后应极速隐藏（实际 ' + skelHiddenMs + 'ms）');

      // 3) 在卡片内部插入无关子节点（指纹不变）-> 命中 O(1) 版本号+指纹缓存直接跳过
      const processedBeforeMut = w.__kkBiliPurifyDebug().perf.processedCards;
      const badge = d.createElement('span');
      badge.className = 'hover-tip';
      d.querySelector('#slot-1 .bili-video-card').appendChild(badge);
      await new Promise(r => setTimeout(r, 50));
      const dbgAfterCardMut = w.__kkBiliPurifyDebug();
      assert(dbgAfterCardMut.perf.skippedCards >= 1, '版本号与指纹未变的卡片 O(1) 跳过');
      assert.equal(dbgAfterCardMut.perf.processedCards, processedBeforeMut, '未重复执行完整 extractDomCardInfo');

      // 3.5) 相同配置重复调用 __kkBiliPurifyUpdateConfig -> 零全页重扫
      const scanBeforeDupCfg = dbgAfterCardMut.perf.scanCount;
      const fullBeforeDupCfg = dbgAfterCardMut.perf.fullScanCount;
      w.__kkBiliPurifyUpdateConfig({ ...dbgAfterCardMut.config });
      const dbgAfterDupCfg = w.__kkBiliPurifyDebug();
      assert.equal(dbgAfterDupCfg.perf.scanCount, scanBeforeDupCfg, '等价配置不触发多余扫描');
      assert.equal(dbgAfterDupCfg.perf.fullScanCount, fullBeforeDupCfg, '等价配置不触发多余全页重扫');

      // 4) 点击「× 屏蔽 UP」-> 立即全页刷新隐藏该 UP 的所有卡片，并上报 blockAuthor；随后主进程回推等价配置不再二次全扫
      const btn = d.querySelector('#slot-1 .kk-bili-block-up-btn');
      assert(btn);
      btn.click();
      assert.equal(d.getElementById('slot-1').getAttribute('data-kk-bili-hidden'), '1', '点击屏蔽 UP 后同 UP 卡片 1 立即隐藏');
      assert.equal(d.getElementById('slot-3').getAttribute('data-kk-bili-hidden'), '1', '点击屏蔽 UP 后同 UP 卡片 3 立即隐藏');
      assert(bridgeMsgs.some(m => m.type === 'blockAuthor' && m.author === '技术UP' && m.token === 'tok123'));
      const fullAfterBlock = w.__kkBiliPurifyDebug().perf.fullScanCount;
      w.__kkBiliPurifyUpdateConfig({ ...w.__kkBiliPurifyDebug().config });
      assert.equal(w.__kkBiliPurifyDebug().perf.fullScanCount, fullAfterBlock, '拉黑 UP 后主进程回推等价配置不再触发第二次全页重扫');

      // 5) 关闭总开关 enabled=false -> 立即停止 MutationObserver（零开销）并恢复所有卡片
      w.__kkBiliPurifyUpdateConfig({ enabled: false });
      const dbgOff = w.__kkBiliPurifyDebug();
      assert.equal(dbgOff.observerActive, false, '关闭净化后停止 MutationObserver 做到零开销');
      assert.equal(d.getElementById('slot-1').getAttribute('data-kk-bili-hidden'), null);
      assert.equal(d.getElementById('slot-2').getAttribute('data-kk-bili-hidden'), null);
      assert.equal(dbgOff.blockButtons, 0);
      assert.equal(d.documentElement.classList.contains('kk-bili-no-hover-preview'), false);

      // 关闭期间再插入新卡片不触发扫描
      const offScanCount = dbgOff.perf.scanCount;
      const slot4 = d.createElement('div');
      slot4.className = 'feed-card';
      slot4.innerHTML = `<div class="bili-video-card"><h3 class="bili-video-card__info--tit" title="关闭后新卡">关闭后新卡</h3><span class="bili-video-card__stats__duration">00:10</span></div>`;
      d.getElementById('feed').appendChild(slot4);
      await new Promise(r => setTimeout(r, 55));
      assert.equal(w.__kkBiliPurifyDebug().perf.scanCount, offScanCount, '关闭状态下新增卡片零扫描开销');

      // 重新开启总开关 -> 恢复观察并立刻过滤
      w.__kkBiliPurifyUpdateConfig({ enabled: true });
      const dbgOn = w.__kkBiliPurifyDebug();
      assert.equal(dbgOn.observerActive, true);
      assert.equal(d.getElementById('slot-2').getAttribute('data-kk-bili-hidden'), '1');
      assert.equal(d.documentElement.classList.contains('kk-bili-no-hover-preview'), true);

      // 6) 大批量 DOM 插入（200 个无关 div 模拟 Hydration）时 onMutations 同步微任务耗时 < 5ms
      const frag = d.createDocumentFragment();
      for (let i = 0; i < 200; i++) {
        const div = d.createElement('div');
        div.className = 'hydration-noise';
        div.textContent = 'item-' + i;
        frag.appendChild(div);
      }
      d.getElementById('unrelated-zone').appendChild(frag);
      await new Promise(r => setTimeout(r, 40));
      const dbgHydration = w.__kkBiliPurifyDebug();
      assert(dbgHydration.perf.onMutationsCount > 0);
      assert(
        dbgHydration.perf.onMutationsMaxMs < 5,
        '200 个无关 div 插入时 onMutations 同步回调必须 < 5ms（实际 ' + dbgHydration.perf.onMutationsMaxMs.toFixed(3) + 'ms）'
      );
    } finally {
      try { w.__kkBiliPurifyUpdateConfig({ enabled: false }); } catch {}
      w.close();
    }
  });

  await test('Observer 动态收敛到推荐流容器 + SPA 卸载回退 body + resolveGridSlot 单子包装兜底', async () => {
    const dom = new JSDOM(`<!doctype html><html><head></head><body>
      <div id="i_cecream">
        <div class="bili-feed4-layout">
          <div class="custom-slot" id="slot-custom">
            <div class="bili-video-card">
              <div class="bili-video-card__wrap">
                <a href="/video/BV1slot0001"><h3 class="bili-video-card__info--tit" title="无feed-card包装的短视频">无feed-card包装的短视频</h3></a>
                <span class="bili-video-card__info--author">测试UP</span>
                <span class="bili-video-card__stats__duration">00:30</span>
                <span class="bili-video-card__stats--item">2万</span>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div id="header-noise"></div>
    </body></html>`, {
      url: 'https://www.bilibili.com/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    try {
      w.eval(bp.buildInjectedScript({ ...bp.DEFAULT_CONFIG, minDurationSec: 180, minViews: 3000 }, 'tok-narrow'));
      if (d.readyState === 'loading') {
        await new Promise((resolve) => {
          d.addEventListener('DOMContentLoaded', resolve, { once: true });
          setTimeout(resolve, 100);
        });
      }
      // 1) 无 .feed-card 包装但父级为网格容器内单子元素包装 -> 隐藏外层 custom-slot 避免留空壳
      assert.equal(d.getElementById('slot-custom').getAttribute('data-kk-bili-hidden'), '1', 'resolveGridSlot 兜底隐藏网格单子包装元素');
      // 2) Observer 已动态收敛到 .bili-feed4-layout，避开外部噪声
      const dbg1 = w.__kkBiliPurifyDebug();
      assert.equal(dbg1.observerNarrowed, true, 'Observer 动态收敛到推荐流外层容器');
      const mutBeforeHeader = dbg1.perf.onMutationsCount;
      const extNoise = d.createElement('div');
      extNoise.textContent = 'top header update';
      d.getElementById('header-noise').appendChild(extNoise);
      await new Promise(r => setTimeout(r, 30));
      assert.equal(w.__kkBiliPurifyDebug().perf.onMutationsCount, mutBeforeHeader, '容器外高频变更不再唤醒 onMutations');

      // 3) 模拟 SPA 路由销毁 .bili-feed4-layout 并新建新容器 -> 自动回退观察 document.body 并继续拦截新卡片
      const oldLayout = d.querySelector('.bili-feed4-layout');
      oldLayout.remove();
      await new Promise(r => setTimeout(r, 35));
      assert.equal(w.__kkBiliPurifyDebug().observerNarrowed, false, '容器被卸载后自动回退到 document.body');

      const newFeed = d.createElement('div');
      newFeed.className = 'feed2';
      newFeed.innerHTML = `<div class="feed-card" id="spa-short"><div class="bili-video-card"><div class="bili-video-card__wrap">
        <a href="/video/BV1spa00001"><h3 class="bili-video-card__info--tit" title="SPA新路由短视频">SPA新路由短视频</h3></a>
        <span class="bili-video-card__info--author">新UP</span>
        <span class="bili-video-card__stats__duration">00:20</span>
        <span class="bili-video-card__stats--item">5万</span>
      </div></div></div>`;
      d.getElementById('i_cecream').appendChild(newFeed);
      await new Promise(r => setTimeout(r, 50));
      assert.equal(d.getElementById('spa-short').getAttribute('data-kk-bili-hidden'), '1', 'SPA 卸载回退后新渲染短视频仍被正常拦截');
      assert.equal(w.__kkBiliPurifyDebug().observerNarrowed, true, '发现新推荐流容器 .feed2 后再次自动收敛');
    } finally {
      try { w.__kkBiliPurifyUpdateConfig({ enabled: false }); } catch {}
      w.close();
    }
  });

  await test('性能基准：100 张卡片同步规则过滤与 DOM 读写分离扫描 < 50ms', async () => {
    const cfg = bp.normalizeConfig({
      enabled: true,
      minDurationSec: 180,
      minViews: 3000,
      minLikeRatioPct: 2,
      blockAdsAndLive: true,
      blockedKeywords: ['震惊', '标题党', '三秒学会'],
      blockedAuthors: ['水军UP', '营销号A', '营销号B'],
    });
    const batch100 = Array.from({ length: 100 }, (_, i) => makeItem({
      bvid: 'BV1bench' + String(i).padStart(4, '0'),
      goto: i % 10 === 0 ? 'ad' : 'av',
      title: i % 7 === 0 ? '震惊！测试标题 ' + i : '深度源码解析第 ' + i + ' 期',
      duration: i % 3 === 0 ? 90 : 480,
      owner: { mid: i, name: i % 11 === 0 ? '水军UP' : 'UP_' + i },
      stat: { view: i % 5 === 0 ? 800 : 25000, like: 1500 },
    }));
    const t0 = performance.now();
    const res = bp.filterRcmdItems(batch100, cfg);
    const ruleMs = performance.now() - t0;
    assert(res.kept.length > 0 && res.delta.total > 0);
    assert(ruleMs < 50, '100 张卡片同步规则过滤耗时必须 < 50ms（实际 ' + ruleMs.toFixed(2) + 'ms）');

    // 同时验证 100 张卡片 JSDOM 读写分离全扫基准
    const cardsHtml = Array.from({ length: 100 }, (_, i) => `
      <div class="feed-card" id="b-${i}">
        <div class="bili-video-card"><div class="bili-video-card__wrap">
          <a href="/video/BV1dm${String(i).padStart(6, '0')}"><h3 class="bili-video-card__info--tit" title="${i % 7 === 0 ? '震惊标题' + i : '正常视频' + i}">${i % 7 === 0 ? '震惊标题' + i : '正常视频' + i}</h3></a>
          <span class="bili-video-card__info--author">${i % 11 === 0 ? '水军UP' : 'UP_' + i}</span>
          <span class="bili-video-card__stats__duration">${i % 3 === 0 ? '00:50' : '08:20'}</span>
          <span class="bili-video-card__stats--item">${i % 5 === 0 ? '900' : '3.2万'}</span>
        </div></div>
      </div>`).join('');
    const dom = new JSDOM(`<!doctype html><html><head></head><body><div id="feed">${cardsHtml}</div></body></html>`, {
      url: 'https://www.bilibili.com/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    try {
      w.eval(bp.buildInjectedScript(cfg, 'tok-bench'));
      if (d.readyState === 'loading') {
        await new Promise((resolve) => {
          d.addEventListener('DOMContentLoaded', resolve, { once: true });
          setTimeout(resolve, 100);
        });
      }
      const dbg = w.__kkBiliPurifyDebug();
      assert.equal(dbg.perf.processedCards, 100);
      assert(dbg.hiddenCards > 0 && dbg.visibleVideoCards > 0);
      assert(dbg.perf.maxScanMs < 150, '100 张卡片 JSDOM 首扫应在合理范围内（实际 ' + dbg.perf.maxScanMs.toFixed(2) + 'ms）');
    } finally {
      try { w.__kkBiliPurifyUpdateConfig({ enabled: false }); } catch {}
      w.close();
    }
  });

  await test('配置持久化、热更新同步与 CDP 安全桥接（含伪造 token / 非 B 站域名拒绝）', async () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-bili-purify-test-'));
    const cfgFile = path.join(temp, 'bili-purify.json');
    try {
      const stateEvents = [];
      const svc = bp.createService({
        configFile: () => cfgFile,
        onStateChanged: st => stateEvents.push(st),
      });
      svc.init();
      assert.equal(svc.getConfig().enabled, true);
      assert.equal(svc.getConfig().minDurationSec, 180);

      // 构造模拟 WebContents + CDP Debugger
      const wc = new EventEmitter();
      const dbg = new EventEmitter();
      let attached = false;
      const cdpCalls = [];
      const execCalls = [];
      let currentUrl = 'https://www.bilibili.com/';
      dbg.isAttached = () => attached;
      dbg.attach = () => { attached = true; };
      dbg.sendCommand = async (method, params) => {
        cdpCalls.push({ method, params });
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
          return { identifier: 'script-' + cdpCalls.length };
        }
        return {};
      };
      wc.debugger = dbg;
      wc.isDestroyed = () => false;
      wc.getURL = () => currentUrl;
      wc.executeJavaScript = async (code) => { execCalls.push(code); return true; };

      svc.bind(wc, { tabId: 'tab-1' });
      await new Promise(r => setTimeout(r, 15));

      assert(cdpCalls.some(c => c.method === 'Runtime.addBinding' && c.params.name === bp.BRIDGE_NAME));
      const addScript = cdpCalls.find(c => c.method === 'Page.addScriptToEvaluateOnNewDocument');
      assert(addScript && addScript.params.source.includes('kkPurifyFetch'));

      // 提取注入脚本中的随机 token
      const tokenMatch = /BRIDGE_TOKEN\s*=\s*"([a-f0-9]+)"/.exec(addScript.params.source);
      assert(tokenMatch, '注入脚本包含随机 bridge token');
      const token = tokenMatch[1];

      // 1) 伪造 token 被拒绝
      dbg.emit('message', {}, 'Runtime.bindingCalled', {
        name: bp.BRIDGE_NAME,
        payload: JSON.stringify({ type: 'blockAuthor', author: '伪造UP', token: 'wrong-token' }),
      });
      await new Promise(r => setTimeout(r, 15));
      assert.deepEqual(svc.getConfig().blockedAuthors, []);

      // 2) 非 B 站域名被拒绝
      currentUrl = 'https://evil.example.com/';
      dbg.emit('message', {}, 'Runtime.bindingCalled', {
        name: bp.BRIDGE_NAME,
        payload: JSON.stringify({ type: 'blockAuthor', author: '跨站UP', token }),
      });
      await new Promise(r => setTimeout(r, 15));
      assert.deepEqual(svc.getConfig().blockedAuthors, []);

      // 3) 合法 B 站域名 + 正确 token：拉黑 UP 并落盘 + 上报统计
      currentUrl = 'https://www.bilibili.com/';
      dbg.emit('message', {}, 'Runtime.bindingCalled', {
        name: bp.BRIDGE_NAME,
        payload: JSON.stringify({ type: 'blockAuthor', author: '标题党UP', token }),
      });
      dbg.emit('message', {}, 'Runtime.bindingCalled', {
        name: bp.BRIDGE_NAME,
        payload: JSON.stringify({ type: 'stats', delta: { total: 5, shortDuration: 3, adsAndLive: 2, softFallbacks: 4 }, token }),
      });
      await new Promise(r => setTimeout(r, 30));

      assert.deepEqual(svc.getConfig().blockedAuthors, ['标题党UP']);
      assert.equal(svc.getStats().total, 5);
      assert.equal(svc.getStats().shortDuration, 3);
      assert.equal(svc.getStats().adsAndLive, 2);
      assert.equal(svc.getStats().softFallbacks, 4, 'softFallbacks 统计独立累加不混入已过滤总数');
      assert(fs.existsSync(cfgFile), '配置文件已原子落盘');

      // 4) 保存配置（新增关键词、改阈值）并重新从磁盘实例化验证持久化
      await svc.saveConfig({
        enabled: true,
        minDurationSec: 300,
        minViews: 10000,
        minLikeRatioPct: 3.5,
        blockAdsAndLive: true,
        disableHoverPreview: true,
        blockedKeywords: ['营销号', '营销号', '震惊'],
        blockedAuthors: ['标题党UP'],
      });
      assert(execCalls.some(code => code.includes('__kkBiliPurifyUpdateConfig')), '配置变更热同步到已打开页面');

      await svc.unblockAuthor('标题党up');
      assert.deepEqual(svc.getConfig().blockedAuthors, []);

      const svc2 = bp.createService({ configFile: () => cfgFile });
      svc2.init();
      assert.equal(svc2.getConfig().minDurationSec, 300);
      assert.equal(svc2.getConfig().minViews, 10000);
      assert.equal(svc2.getConfig().minLikeRatioPct, 3.5);
      assert.deepEqual(svc2.getConfig().blockedKeywords, ['营销号', '震惊']);
      assert.deepEqual(svc2.getConfig().blockedAuthors, []);

      svc.dispose();
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  await test('DOM 集成：工具栏打开 B 站净化面板触发原生视图摘除防遮挡，增删规则并保存刷新', async () => {
    const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8'), {
      url: 'https://kirakira.test',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    const calls = [];
    let savedConfig = null;
    let stateCb = null;
    let activeTool = 'browser';

    w.MI = { toast() {} };
    w.Theme = { current: () => 'crimson', isLight: () => false };
    w.App = {
      root: null,
      getTool: () => activeTool,
      showTool(name) { activeTool = name; if (name === 'browser') w.BrowserPanel.show(); },
      switchTool(name) { this.showTool(name); },
      closeBrowser() { activeTool = 'project'; w.BrowserPanel.hide(); },
      setEditorCollapsed() {},
      toggleSidebar() {},
      toggleRightSidebar() {},
      isEditorFullscreen: () => false,
      setEditorFullscreen() {},
    };
    w.Modal = { stack: [] };
    w.myIDE = {
      browser: {
        viewOpen: async (url, id) => { calls.push({ op: 'open', url, id }); return { ok: true }; },
        viewHide: async (opts) => { calls.push({ op: 'hide', opts }); return { ok: true, image: null }; },
        viewBounds: () => {},
        viewNav: async (cmd) => { calls.push({ op: 'nav', cmd }); return { ok: true }; },
        closeTabs: async () => {},
        selectTab: async () => {},
        setColorScheme: async () => ({ ok: true }),
        getBiliPurify: async () => ({
          ok: true,
          config: savedConfig || { ...bp.DEFAULT_CONFIG },
          stats: { total: 9, shortDuration: 4, adsAndLive: 3, lowViewsOrRatio: 1, blockedAuthor: 1, blockedKeyword: 0 },
        }),
        saveBiliPurify: async (cfg) => {
          savedConfig = cfg;
          calls.push({ op: 'saveBiliPurify', cfg });
          return { ok: true, config: cfg, stats: { total: 9, shortDuration: 4, adsAndLive: 3, lowViewsOrRatio: 1, blockedAuthor: 1, blockedKeyword: 0 } };
        },
        onBiliPurifyState: (cb) => { stateCb = cb; return () => {}; },
        onState: () => {},
        onCmd: () => {},
        onNewTab: () => {},
      },
    };

    try {
      w.eval(fs.readFileSync(path.join(__dirname, '../renderer/browser-tabs.js'), 'utf8'));
      w.eval(fs.readFileSync(path.join(__dirname, '../renderer/browser.js'), 'utf8'));
      w.BrowserPanel.init();
      const viewEl = d.getElementById('browser-view');
      Object.defineProperty(viewEl, 'getBoundingClientRect', {
        value: () => ({ x: 40, y: 72, left: 40, top: 72, right: 1200, bottom: 820, width: 1160, height: 748 }),
        configurable: true,
      });

      w.BrowserPanel.show();
      w.BrowserPanel.go('https://www.bilibili.com/');
      await new Promise(r => setTimeout(r, 15));

      const btn = d.getElementById('bw-bili-purify');
      const panel = d.getElementById('bw-bili-purify-panel');
      const badge = d.getElementById('bw-bili-purify-badge');
      assert(btn && panel && badge);
      assert.equal(badge.hidden, false);
      assert.equal(badge.textContent, '9');

      // 点击入口打开面板 -> 必须 0ms 同步瞬开（不等 getBiliPurify IPC）并立即摘除原生 WebContentsView
      let resolveDelayedGet = null;
      const origGet = w.myIDE.browser.getBiliPurify;
      w.myIDE.browser.getBiliPurify = () => new Promise((resolve) => {
        resolveDelayedGet = resolve;
      });
      calls.length = 0;
      btn.click();
      // 同步断言：IPC 尚未返回，面板已 0ms 瞬开！且右侧停靠抽屉不摘除原生 WebContentsView（播放零打扰）
      assert.equal(panel.hidden, false, '净化设置面板 0ms 同步瞬开，无需等待 getBiliPurify IPC');
      assert.equal(calls.some(c => c.op === 'hide'), false, '右侧停靠设置面板不触发 viewHide（播放零中断）');
      assert.equal(btn.getAttribute('aria-expanded'), 'true', '展开态更新 aria-expanded');
      assert(btn.classList.contains('active'), '展开态高亮入口按钮');

      // 用户在后台校准返回前已编辑草稿 -> 后台返回旧/差异配置时严禁覆盖用户编辑
      d.querySelector('.bp-preset[data-bp-duration="300"]').click();
      assert.equal(d.getElementById('bp-min-duration').value, '300');
      resolveDelayedGet({
        ok: true,
        config: { ...bp.DEFAULT_CONFIG, minDurationSec: 120 },
        stats: { total: 11, shortDuration: 5, adsAndLive: 3, lowViewsOrRatio: 2, blockedAuthor: 1, blockedKeyword: 0 },
      });
      w.myIDE.browser.getBiliPurify = origGet;
      await new Promise(r => setTimeout(r, 15));
      assert.equal(d.getElementById('bp-min-duration').value, '300', '后台静默校准绝不覆盖用户正在编辑的草稿');
      assert.equal(badge.textContent, '11', '后台静默校准仍同步刷新统计数字');

      const kwInput = d.getElementById('bp-kw-input');
      kwInput.value = '标题党';
      d.getElementById('bp-kw-add').click();
      assert(d.getElementById('bp-kw-list').textContent.includes('标题党'));

      const upInput = d.getElementById('bp-up-input');
      upInput.value = '低质营销UP';
      d.getElementById('bp-up-add').click();
      assert(d.getElementById('bp-up-list').textContent.includes('低质营销UP'));

      d.getElementById('bp-min-like-ratio').value = '2.5';
      calls.length = 0;
      d.getElementById('bp-save-reload').click();
      await new Promise(r => setTimeout(r, 25));

      assert.equal(panel.hidden, true, '保存后自动关闭面板');
      assert.equal(savedConfig.minDurationSec, 300);
      assert.equal(savedConfig.minLikeRatioPct, 2.5);
      assert.deepEqual(Array.from(savedConfig.blockedKeywords), ['标题党']);
      assert.deepEqual(Array.from(savedConfig.blockedAuthors), ['低质营销UP']);
      assert(calls.some(c => c.op === 'nav' && c.cmd === 'reload'), 'B 站页保存并刷新触发 reload');
      assert.equal(btn.getAttribute('aria-expanded'), 'false', '关闭面板后还原 aria-expanded');

      // 主进程推送状态更新实时反映到工具栏计数与软保底温和提示
      const fbNote = d.getElementById('bp-soft-fallback-note');
      const ratioHint = d.getElementById('bp-ratio-hint');
      assert(fbNote && ratioHint);
      assert.equal(fbNote.hidden, true, '未触发软保底时不显示提示条');
      stateCb({
        config: savedConfig,
        stats: { total: 17, shortDuration: 8, adsAndLive: 5, lowViewsOrRatio: 2, blockedAuthor: 1, blockedKeyword: 1, softFallbacks: 4 },
      });
      assert.equal(badge.textContent, '17');
      assert.equal(fbNote.hidden, false, '触发软保底后显示温和提示条');
      assert(fbNote.textContent.includes('保底展示 4 条'), '提示条准确显示保底展示条数');

      // 赞播比输入框 >= 8 实时给出偏高提醒，< 8 恢复参考区间文案
      const ratioInput = d.getElementById('bp-min-like-ratio');
      ratioInput.value = '10';
      ratioInput.dispatchEvent(new w.Event('input', { bubbles: true }));
      assert.equal(ratioHint.classList.contains('is-warn'), true, '赞播比 >= 8 实时高亮温和提醒');
      assert(ratioHint.textContent.includes('10%'));
      ratioInput.value = '3.5';
      ratioInput.dispatchEvent(new w.Event('input', { bubbles: true }));
      assert.equal(ratioHint.classList.contains('is-warn'), false, '赞播比回落到合理区间后恢复普通提示');
      assert(ratioHint.textContent.includes('3%–5%'));
    } finally {
      w.BrowserPanel.hide();
      w.close();
    }
  });

  await test('根治 1：极端高赞播比(10%)绝不返回空数组，按质量高分软保底放行且严守硬拦截与 DOM 不二次误杀', async () => {
    const dom = new JSDOM('<!doctype html><html><head></head><body><div id="feed"></div></body></html>', {
      url: 'https://www.bilibili.com/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    if (typeof w.Headers !== 'function' && typeof globalThis.Headers === 'function') w.Headers = globalThis.Headers;
    if (typeof w.Response !== 'function' && typeof globalThis.Response === 'function') w.Response = globalThis.Response;
    if (typeof w.AbortController !== 'function' && typeof globalThis.AbortController === 'function') w.AbortController = globalThis.AbortController;

    const bridgeMsgs = [];
    w[bp.BRIDGE_NAME] = (raw) => bridgeMsgs.push(JSON.parse(raw));
    let scenario = 'strict-ratio';
    let callIdx = 0;

    w.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      callIdx++;
      let bodyObj;
      if (scenario === 'strict-ratio') {
        if (callIdx === 1) {
          // 模拟 B 站首页真实分布：广告+黑名单+正常视频但赞播比均 < 10%
          bodyObj = {
            code: 0,
            data: {
              item: [
                makeItem({ bvid: 'BV1hardAd01', goto: 'ad', title: '推广广告', duration: 600, stat: { view: 900000, like: 300000 } }),
                makeItem({ bvid: 'BV1hardUp01', owner: { name: '拉黑营销号' }, title: '高赞拉黑UP', duration: 600, stat: { view: 100000, like: 25000 } }),
                makeItem({ bvid: 'BV1hardKw01', title: '震惊标题党视频', duration: 600, stat: { view: 100000, like: 25000 } }),
                // 正常视频但赞播比不足 10%（3%~6%），同时满足 minViews & minDurationSec
                makeItem({ bvid: 'BV1softTop1', title: '高分保底1号', duration: 520, stat: { view: 50000, like: 3100 } }), // 6.2%
                makeItem({ bvid: 'BV1softTop2', title: '高分保底2号', duration: 480, stat: { view: 80000, like: 4400 } }), // 5.5%
                makeItem({ bvid: 'BV1softLow1', title: '普通视频3号', duration: 300, stat: { view: 10000, like: 200 } }),  // 2.0%
                // 时长不足的正常视频（层级低于同时满足 minViews & minDurationSec 的视频）
                makeItem({ bvid: 'BV1softShort', title: '短视频保底候选', duration: 95, stat: { view: 60000, like: 4800 } }),
              ],
            },
          };
        } else {
          // 0 条兜底补页同样全被 10% 赞播比拦下，提供一条高分 6.0% + 一条低分 1.5%
          bodyObj = {
            code: 0,
            data: {
              item: [
                makeItem({ bvid: 'BV1softTop3', title: '补页高分保底', duration: 400, stat: { view: 40000, like: 2400 } }), // 6.0%
                makeItem({ bvid: 'BV1softLow2', title: '补页普通候选', duration: 240, stat: { view: 5000, like: 75 } }),    // 1.5%
                makeItem({ bvid: 'BV1hardLive', goto: 'live', title: '直播间', duration: 0, stat: { view: 100000, like: 50000 } }),
              ],
            },
          };
        }
      } else {
        // 整批全是硬拦截（广告 + 拉黑 UP + 黑名单词），0 条正常视频
        bodyObj = {
          code: 0,
          data: {
            item: [
              makeItem({ bvid: 'BV1onlyAd', goto: 'ad', title: '纯广告' }),
              makeItem({ bvid: 'BV1onlyUp', owner: { name: '拉黑营销号' }, title: '拉黑UP' }),
              makeItem({ bvid: 'BV1onlyKw', title: '震惊全网' }),
            ],
          },
        };
      }
      const text = JSON.stringify(bodyObj);
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        url,
        headers: new w.Headers({ 'content-type': 'application/json' }),
        clone() { return this; },
        async json() { return bodyObj; },
        async text() { return text; },
      };
    };

    try {
      const cfg = bp.normalizeConfig({
        enabled: true,
        minDurationSec: 180,
        minViews: 3000,
        minLikeRatioPct: 10,
        blockAdsAndLive: true,
        blockedAuthors: ['拉黑营销号'],
        blockedKeywords: ['震惊'],
      });
      w.eval(bp.buildInjectedScript(cfg, 'tok-soft'));

      const wbiUrl = 'https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd?ps=12&w_rid=soft1&wts=1700000000';
      const resp = await w.fetch(wbiUrl, { method: 'GET', credentials: 'include' });
      const data = await resp.json();
      const ids = data.data.item.map(x => x.bvid);

      assert.equal(ids.length, 4, '空批必须自动软保底放行 4 条正常视频，绝不返回空数组锁死首页');
      assert.deepEqual(
        ids,
        ['BV1softTop1', 'BV1softTop3', 'BV1softTop2', 'BV1softLow1'],
        '保底排序：优先同时满足 minViews 与 minDurationSec，再按赞播比降序'
      );
      assert(data.data.item.every(x => x.softFallback === true), '保底放行项带 softFallback: true 标记');
      assert(!ids.includes('BV1hardAd01') && !ids.includes('BV1hardUp01') && !ids.includes('BV1hardKw01') && !ids.includes('BV1hardLive'), '硬拦截项（广告/直播/拉黑 UP/黑名单词）永不保底放行');

      const dbg = w.__kkBiliPurifyDebug();
      assert.equal(dbg.stats.softFallbacks, 4, '本地统计记录 softFallbacks = 4');
      assert(bridgeMsgs.some(m => m.type === 'stats' && m.delta && m.delta.softFallbacks === 4), 'softFallbacks 通过 bridge 上报主进程');

      // DOM 层绝不把刚通过软保底放行的视频再次隐藏（即使其时长/播放量低于软阈值）
      const fbSlot = d.createElement('div');
      fbSlot.className = 'feed-card';
      fbSlot.id = 'fb-dom-card';
      fbSlot.innerHTML = `<div class="bili-video-card"><div class="bili-video-card__wrap">
        <a href="/video/BV1softTop1"><h3 class="bili-video-card__info--tit" title="高分保底1号">高分保底1号</h3></a>
        <span class="bili-video-card__info--author">正常UP</span>
        <span class="bili-video-card__stats__duration">01:30</span>
        <span class="bili-video-card__stats--item">500</span>
      </div></div>`;
      const hardSlot = d.createElement('div');
      hardSlot.className = 'feed-card';
      hardSlot.id = 'hard-dom-card';
      hardSlot.innerHTML = `<div class="bili-video-card"><div class="bili-video-card__wrap">
        <a href="/video/BV1hardKw99"><h3 class="bili-video-card__info--tit" title="震惊！硬拦截标题">震惊！硬拦截标题</h3></a>
        <span class="bili-video-card__info--author">正常UP</span>
        <span class="bili-video-card__stats__duration">10:00</span>
        <span class="bili-video-card__stats--item">5万</span>
      </div></div>`;
      d.getElementById('feed').append(fbSlot, hardSlot);
      await new Promise(r => setTimeout(r, 45));
      assert.equal(fbSlot.getAttribute('data-kk-bili-hidden'), null, '软保底放行卡片在 DOM 层不被软阈值二次隐藏');
      assert.equal(hardSlot.getAttribute('data-kk-bili-hidden'), '1', '硬拦截卡片在 DOM 层仍立即隐藏');

      // 整批仅含硬拦截（0 条正常视频）时绝不放行任何广告或黑名单
      scenario = 'only-hard';
      callIdx = 0;
      const respHard = await w.fetch(wbiUrl, { method: 'GET', credentials: 'include' });
      const dataHard = await respHard.json();
      assert.equal(dataHard.data.item.length, 0, '整批全为硬拦截时 0 条放行，严守广告与黑名单红线');
    } finally {
      try { w.__kkBiliPurifyUpdateConfig({ enabled: false }); } catch {}
      w.close();
    }
  });

  await test('根治 2：冷启动 loadURL 命中 B 站前先完成 document_start CDP 注册，非 B 站与禁用态零附着', async () => {
    const svc = bp.createService({});
    svc.init();

    const makeLoadWc = (initialUrl = '') => {
      const wc = new EventEmitter();
      const dbg = new EventEmitter();
      let attached = false;
      const events = [];
      let curUrl = initialUrl;
      dbg.isAttached = () => attached;
      dbg.attach = () => { attached = true; events.push('cdp:attach'); };
      dbg.sendCommand = async (method) => {
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
          await new Promise(r => setTimeout(r, 20));
          events.push('cdp:addScript');
          return { identifier: 'sc-1' };
        }
        events.push('cdp:' + method);
        return {};
      };
      wc.debugger = dbg;
      wc.isDestroyed = () => false;
      wc.getURL = () => curUrl;
      const origLoadURL = async (url) => {
        curUrl = url;
        events.push('origLoadURL:' + url);
      };
      wc.loadURL = origLoadURL;
      wc.executeJavaScript = async () => true;
      return { wc, dbg, events, origLoadURL };
    };

    // 1) 普通网站 loadURL：零 CDP 附着、直接透传
    const tab = makeLoadWc('');
    svc.bind(tab.wc, { tabId: 'tab-cold' });
    await tab.wc.loadURL('https://example.com/');
    assert.equal(tab.dbg.isAttached(), false, '导航非 B 站零 CDP 附着');
    assert.deepEqual(tab.events, ['origLoadURL:https://example.com/']);

    // 2) 首次导航 B 站 loadURL：空视图先预热 about:blank 并完成 Page.enable + cdp:addScript，再发出 B 站主文档请求
    const freshBiliTab = makeLoadWc('');
    svc.bind(freshBiliTab.wc, { tabId: 'tab-fresh-bili' });
    await freshBiliTab.wc.loadURL('https://www.bilibili.com/');
    assert.equal(freshBiliTab.dbg.isAttached(), true, '首次导航 B 站完成 CDP 附着');
    const blankIdx = freshBiliTab.events.indexOf('origLoadURL:about:blank');
    const pageEnableIdx = freshBiliTab.events.indexOf('cdp:Page.enable');
    const addScriptIdx = freshBiliTab.events.indexOf('cdp:addScript');
    const loadIdx = freshBiliTab.events.indexOf('origLoadURL:https://www.bilibili.com/');
    assert(blankIdx !== -1 && blankIdx < addScriptIdx, '空视图直跳 B 站时先预热 about:blank 创建 RenderFrameHost');
    assert(pageEnableIdx !== -1 && addScriptIdx !== -1 && loadIdx !== -1 && pageEnableIdx < loadIdx && addScriptIdx < loadIdx, '必须在发出 B 站主文档请求前完成 Page.enable 与 Page.addScriptToEvaluateOnNewDocument，确保 100% 命中 document_start');

    // 2.5) 已有网页（example.com）切到 B 站时无需 about:blank 预热，直接完成 CDP 注册再跳转
    tab.events.length = 0;
    await tab.wc.loadURL('https://www.bilibili.com/');
    assert.equal(tab.events.includes('origLoadURL:about:blank'), false, '已有文档的标签页切 B 站无需 about:blank 预热');
    assert(tab.events.indexOf('cdp:addScript') < tab.events.indexOf('origLoadURL:https://www.bilibili.com/'));

    // 3) dispose 还原原始 loadURL
    svc.dispose();
    assert.equal(tab.wc.loadURL, tab.origLoadURL, 'dispose 还原原始 wc.loadURL');
    assert.equal(freshBiliTab.wc.loadURL, freshBiliTab.origLoadURL);

    // 4) enabled: false 时导航 B 站依然零 CDP 附着
    const svcOff = bp.createService({});
    svcOff.init();
    await svcOff.saveConfig({ enabled: false });
    const offTab = makeLoadWc('');
    svcOff.bind(offTab.wc, { tabId: 'tab-off' });
    await offTab.wc.loadURL('https://www.bilibili.com/');
    assert.equal(offTab.dbg.isAttached(), false, 'enabled: false 时 loadURL 访问 B 站零 CDP 附着');
    svcOff.dispose();
  });

  await test('根治 3：首屏 SSR 过滤后非破坏性折叠挡路空占位骨架让 .load-more-anchor 上浮，补满后自动还原', async () => {
    const goodCards = Array.from({ length: 6 }, (_, i) => `
      <div class="feed-card" id="ssr-good-${i}">
        <div class="bili-video-card"><div class="bili-video-card__wrap">
          <a href="/video/BV1ssrG000${i}"><h3 class="bili-video-card__info--tit" title="首屏好视频${i}">首屏好视频${i}</h3></a>
          <span class="bili-video-card__info--author">UP${i}</span>
          <span class="bili-video-card__stats__duration">08:00</span>
          <span class="bili-video-card__stats--item">2万</span>
        </div></div>
      </div>`).join('');
    const shortCards = Array.from({ length: 4 }, (_, i) => `
      <div class="feed-card" id="ssr-short-${i}">
        <div class="bili-video-card"><div class="bili-video-card__wrap">
          <a href="/video/BV1ssrS000${i}"><h3 class="bili-video-card__info--tit" title="首屏短视频${i}">首屏短视频${i}</h3></a>
          <span class="bili-video-card__info--author">水UP${i}</span>
          <span class="bili-video-card__stats__duration">00:35</span>
          <span class="bili-video-card__stats--item">2万</span>
        </div></div>
      </div>`).join('');
    const placeholders = Array.from({ length: 4 }, (_, i) => `
      <div class="bili-video-card" id="placeholder-skel-${i}">
        <div class="bili-video-card__skeleton"></div>
        <div class="bili-video-card__wrap"></div>
      </div>`).join('');

    const dom = new JSDOM(`<!doctype html><html><head></head><body>
      <div class="bili-feed4-layout">
        <div class="container is-version8" id="grid">
          <div class="recommended-swipe-shim">
            <div class="bili-video-card" id="swipe-shim-skel"><div class="bili-video-card__skeleton"></div></div>
          </div>
          ${goodCards}
          ${shortCards}
          ${placeholders}
          <div class="load-more-anchor" id="anchor"></div>
        </div>
      </div>
    </body></html>`, {
      url: 'https://www.bilibili.com/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const d = w.document;
    Object.defineProperty(w, 'innerHeight', { configurable: true, value: 820 });
    d.getElementById('anchor').getBoundingClientRect = () => ({ top: 980, bottom: 1200, left: 0, right: 200, width: 200, height: 220 });
    for (let i = 0; i < 4; i++) {
      d.getElementById('placeholder-skel-' + i).getBoundingClientRect = () => ({ top: 695, bottom: 930, left: 0, right: 200, width: 200, height: 235 });
    }

    try {
      w.eval(bp.buildInjectedScript({ ...bp.DEFAULT_CONFIG, minDurationSec: 180, minViews: 3000 }, 'tok-skel'));
      if (d.readyState === 'loading') {
        await new Promise((resolve) => {
          d.addEventListener('DOMContentLoaded', resolve, { once: true });
          setTimeout(resolve, 100);
        });
      }

      assert.equal(d.getElementById('swipe-shim-skel').getAttribute('data-kk-bili-skel-collapse'), null, '绝不折叠轮播图 recommended-swipe-shim 占位骨架');
      for (let i = 0; i < 4; i++) {
        const el = d.getElementById('placeholder-skel-' + i);
        assert(el && el.isConnected, '绝不删除 Vue DOM 节点');
        assert.equal(el.getAttribute('data-kk-bili-skel-collapse'), '1', '挡在 .load-more-anchor 前的空占位骨架被非破坏性折叠');
      }
      assert.equal(w.__kkBiliPurifyDebug().collapsedSkeletons, 4);

      // 模拟 .load-more-anchor 上浮后 B 站补入 5 张新真实视频卡（总可见真实卡达到 11 >= 10）-> 自动还原底部空骨架供后续无限滚动
      const anchor = d.getElementById('anchor');
      for (let i = 0; i < 5; i++) {
        const card = d.createElement('div');
        card.className = 'feed-card';
        card.innerHTML = `<div class="bili-video-card"><div class="bili-video-card__wrap">
          <a href="/video/BV1fill000${i}"><h3 class="bili-video-card__info--tit" title="补齐视频${i}">补齐视频${i}</h3></a>
          <span class="bili-video-card__info--author">新UP${i}</span>
          <span class="bili-video-card__stats__duration">09:00</span>
          <span class="bili-video-card__stats--item">3万</span>
        </div></div>`;
        d.getElementById('grid').insertBefore(card, anchor);
      }
      await new Promise(r => setTimeout(r, 50));
      assert.equal(w.__kkBiliPurifyDebug().collapsedSkeletons, 0, '首屏补满后自动解除占位骨架折叠，保持原生无限滚动');
    } finally {
      try { w.__kkBiliPurifyUpdateConfig({ enabled: false }); } catch {}
      w.close();
    }
  });

  console.log('\n全部通过：' + passed + ' 项');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
