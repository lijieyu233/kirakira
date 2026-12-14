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
    assert.equal(bp.isBiliHomePathname('/video/BV1xx411c7mD'), false);

    // 注入脚本文法完整校验（防止模板字符串转义丢失导致浏览器侧 SyntaxError）
    const injected = bp.buildInjectedScript(bp.DEFAULT_CONFIG, 'deadbeef');
    assert.doesNotThrow(() => new Function(injected), '生成的 document_start 注入脚本必须无语法错误');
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

  await test('自动补页：单页有效卡片偏少时自动补充去重，且硬上限 <= 3 次防死循环', async () => {
    const cfg = bp.normalizeConfig({ minDurationSec: 180, minViews: 3000 });
    const initial = [
      makeItem({ bvid: 'BV1good001', duration: 300 }),
      makeItem({ bvid: 'BV1short01', duration: 40 }),
      makeItem({ bvid: 'BV1ad00001', goto: 'ad' }),
    ];
    let calls = 0;
    const pages = [
      [
        makeItem({ bvid: 'BV1good001', duration: 300 }), // 重复应去重
        makeItem({ bvid: 'BV1good002', duration: 310 }),
        makeItem({ bvid: 'BV1good003', duration: 320 }),
        makeItem({ bvid: 'BV1good004', duration: 330 }),
      ],
      [
        makeItem({ bvid: 'BV1good005', duration: 340 }),
        makeItem({ bvid: 'BV1good006', duration: 350 }),
        makeItem({ bvid: 'BV1good007', duration: 360 }),
        makeItem({ bvid: 'BV1good008', duration: 370 }),
      ],
      [makeItem({ bvid: 'BV1good009', duration: 380 })],
    ];
    const res = await bp.backfillRcmdItems({
      initialItems: initial,
      config: cfg,
      targetCount: 8,
      maxPages: 3,
      fetchNextPage: async (n) => { calls++; return pages[n - 1] || []; },
    });
    assert.equal(calls, 2, '两页补满 8 条后停止请求第三页');
    assert.equal(res.kept.length, 8);
    assert.equal(new Set(res.kept.map(x => x.bvid)).size, 8, '补页合并去重无重复 bvid');
    assert.equal(res.delta.total, 2);
    assert.equal(res.delta.shortDuration, 1);
    assert.equal(res.delta.adsAndLive, 1);

    // 极端条件：全部被过滤时硬上限 <= 3 次
    let hardCalls = 0;
    const hardRes = await bp.backfillRcmdItems({
      initialItems: [makeItem({ bvid: 'BV0', duration: 10 })],
      config: cfg,
      targetCount: 8,
      maxPages: 99, // 即使传入 > 3 也会被夹到 MAX_BACKFILL_PAGES = 3
      fetchNextPage: async (n) => { hardCalls++; return [makeItem({ bvid: 'BVx' + n, duration: 15 })]; },
    });
    assert.equal(hardCalls, bp.MAX_BACKFILL_PAGES);
    assert.equal(hardRes.kept.length, 0);
    assert.equal(hardRes.delta.shortDuration, 4);

    // WBI 签名 URL 保持 w_rid 参数不被篡改；非 WBI URL 递增 fresh_idx
    const wbiUrl = 'https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd?fresh_idx=1&w_rid=deadbeef&wts=1700000000';
    assert.equal(bp.buildNextBackfillUrl(wbiUrl, 1), wbiUrl);
    const legacyUrl = 'https://api.bilibili.com/x/web-interface/index/top/feed/rcmd?fresh_idx=1&fresh_idx_1h=1';
    const nextLegacy = new URL(bp.buildNextBackfillUrl(legacyUrl, 2));
    assert.equal(nextLegacy.searchParams.get('fresh_idx'), '3');
    assert.equal(nextLegacy.searchParams.get('fresh_idx_1h'), '3');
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
