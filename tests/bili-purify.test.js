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
  });

  await test('按需懒激活 CDP：非 B 站标签页零激活、无 Page.enable、同 URL 短时去重', async () => {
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

    // 2) 当同一标签页导航到 bilibili.com 时才按需激活 CDP（且省略 Page.enable）
    otherTab.wc.setURL('https://www.bilibili.com/');
    otherTab.wc.emit('did-start-navigation', {}, 'https://www.bilibili.com/', false, true);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(otherTab.dbg.isAttached(), true, '命中 bilibili.com 后懒激活 CDP');
    assert.equal(svc.isCdpActivated(otherTab.wc), true);
    assert(!otherTab.cdpCalls.some(c => c.method === 'Page.enable'), '省略不必要的 Page.enable');
    assert(otherTab.cdpCalls.some(c => c.method === 'Runtime.enable'));
    assert(otherTab.cdpCalls.some(c => c.method === 'Runtime.addBinding' && c.params.name === bp.BRIDGE_NAME));
    assert(otherTab.cdpCalls.some(c => c.method === 'Page.addScriptToEvaluateOnNewDocument'));

    // 3) 同 URL 连续触发 did-navigate + dom-ready 时短时去重，仅执行 1 次 executeJavaScript
    otherTab.execCalls.length = 0;
    otherTab.wc.emit('did-navigate', {}, 'https://www.bilibili.com/');
    otherTab.wc.emit('dom-ready');
    await new Promise(r => setTimeout(r, 20));
    assert.equal(otherTab.execCalls.length, 1, '同一次加载的 did-navigate 与 dom-ready 去重为 1 次 executeJavaScript');

    // 配置变更时仍强制热同步
    await svc.saveConfig({ minDurationSec: 300 });
    assert.equal(otherTab.execCalls.length, 2, '配置更新强制热同步不受去重阻塞');

    svc.dispose();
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
      await new Promise(r => setTimeout(r, 240));
      const dbgAfterNoise = w.__kkBiliPurifyDebug();
      assert.equal(dbgAfterNoise.perf.scanCount, scanBeforeNoise, '无关 DOM 变动零重扫');

      // 2) 新增单张卡片 -> 局部增量扫描仅处理新增卡片，不重扫旧卡片
      const newSlot = d.createElement('div');
      newSlot.className = 'feed-card';
      newSlot.id = 'slot-3';
      newSlot.innerHTML = `<div class="bili-video-card"><div class="bili-video-card__wrap">
        <a href="/video/BV1new00003"><h3 class="bili-video-card__info--tit" title="第二条优质视频">第二条优质视频</h3></a>
        <span class="bili-video-card__info--author">技术UP</span>
        <span class="bili-video-card__stats__duration">08:00</span>
        <span class="bili-video-card__stats--item">1.5万</span>
      </div></div>`;
      d.getElementById('feed').appendChild(newSlot);
      await new Promise(r => setTimeout(r, 260));
      const dbgAfterAdd = w.__kkBiliPurifyDebug();
      assert.equal(dbgAfterAdd.perf.incrementalScanCount, 1, '新增卡片走局部增量扫描');
      assert.equal(dbgAfterAdd.perf.processedCards, 3, '仅处理新增的 1 张卡片，跳过已处理卡片');
      assert.equal(dbgAfterAdd.blockButtons, 2);

      // 3) 在卡片内部插入无关子节点（指纹不变）-> 命中 O(1) 版本号+指纹缓存直接跳过
      const badge = d.createElement('span');
      badge.className = 'hover-tip';
      d.querySelector('#slot-1 .bili-video-card').appendChild(badge);
      await new Promise(r => setTimeout(r, 260));
      const dbgAfterCardMut = w.__kkBiliPurifyDebug();
      assert(dbgAfterCardMut.perf.skippedCards >= 1, '版本号与指纹未变的卡片 O(1) 跳过');
      assert.equal(dbgAfterCardMut.perf.processedCards, 3, '未重复执行完整 extractDomCardInfo');

      // 4) 点击「× 屏蔽 UP」-> 立即全页刷新隐藏该 UP 的所有卡片，并上报 blockAuthor
      const btn = d.querySelector('#slot-1 .kk-bili-block-up-btn');
      assert(btn);
      btn.click();
      assert.equal(d.getElementById('slot-1').getAttribute('data-kk-bili-hidden'), '1', '点击屏蔽 UP 后同 UP 卡片 1 立即隐藏');
      assert.equal(d.getElementById('slot-3').getAttribute('data-kk-bili-hidden'), '1', '点击屏蔽 UP 后同 UP 卡片 3 立即隐藏');
      assert(bridgeMsgs.some(m => m.type === 'blockAuthor' && m.author === '技术UP' && m.token === 'tok123'));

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
      await new Promise(r => setTimeout(r, 240));
      assert.equal(w.__kkBiliPurifyDebug().perf.scanCount, offScanCount, '关闭状态下新增卡片零扫描开销');

      // 重新开启总开关 -> 恢复观察并立刻过滤
      w.__kkBiliPurifyUpdateConfig({ enabled: true });
      const dbgOn = w.__kkBiliPurifyDebug();
      assert.equal(dbgOn.observerActive, true);
      assert.equal(d.getElementById('slot-2').getAttribute('data-kk-bili-hidden'), '1');
      assert.equal(d.documentElement.classList.contains('kk-bili-no-hover-preview'), true);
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
        payload: JSON.stringify({ type: 'stats', delta: { total: 5, shortDuration: 3, adsAndLive: 2 }, token }),
      });
      await new Promise(r => setTimeout(r, 30));

      assert.deepEqual(svc.getConfig().blockedAuthors, ['标题党UP']);
      assert.equal(svc.getStats().total, 5);
      assert.equal(svc.getStats().shortDuration, 3);
      assert.equal(svc.getStats().adsAndLive, 2);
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

      // 点击入口打开面板 -> 必须摘除原生 WebContentsView（viewHide）
      calls.length = 0;
      btn.click();
      await new Promise(r => setTimeout(r, 20));
      assert.equal(panel.hidden, false, '净化设置面板已展开');
      assert(calls.some(c => c.op === 'hide'), '打开设置面板必须触发 viewHide 防止原生 WebContentsView 遮挡');

      // 预设时长 + 关键词 + UP 主增删 + 提交「保存并刷新」
      d.querySelector('.bp-preset[data-bp-duration="300"]').click();
      assert.equal(d.getElementById('bp-min-duration').value, '300');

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
      assert(calls.some(c => c.op === 'open'), '关闭面板后恢复原生视图挂载');

      // 主进程推送状态更新实时反映到工具栏计数
      stateCb({
        config: savedConfig,
        stats: { total: 17, shortDuration: 8, adsAndLive: 5, lowViewsOrRatio: 2, blockedAuthor: 1, blockedKeyword: 1 },
      });
      assert.equal(badge.textContent, '17');
    } finally {
      w.BrowserPanel.hide();
      w.close();
    }
  });

  console.log('\n全部通过：' + passed + ' 项');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
