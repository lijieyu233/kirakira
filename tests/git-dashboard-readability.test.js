'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const { JSDOM } = require('jsdom');

const rootDir = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
const html = read('renderer/index.html');
const gitLogSrc = read('renderer/git-log.js');
const readerSrc = read('renderer/reader.js');
const bookshelfSrc = read('renderer/bookshelf.js');
const stylesCss = read('renderer/styles.css');
const readerPlusCss = read('renderer/reader-plus.css');

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(fn, msg = '等待异步状态超时') {
  for (let i = 0; i < 150; i++) {
    if (fn()) return;
    await wait(10);
  }
  throw Error(msg);
}

function createGitLogFixture({ commits, branch = 'main', branchHeads = {}, headOid }) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost' });
  const w = dom.window;
  w.MI = { toast() {}, copyText() {} };
  w.App = { getTool: () => 'log', showTool() {}, switchTool() {} };
  w.GitPanel = { esc: (s) => String(s), fmtDate: () => '2026-01-01', renderDiffView() {} };
  w.myIDE = {
    git: {
      logGraph: async () => ({
        isRepo: true,
        commits,
        branch,
        branchHeads,
        headOid,
        truncated: false,
      }),
      branches: async () => ({ branches: Object.values(branchHeads).flat() }),
      commitFiles: async () => ({ files: [] }),
      diffCommit: async () => ({ file: '', hunks: [] }),
    },
  };
  w.eval(gitLogSrc);
  return { dom, w, d: w.document, close: () => dom.window.close() };
}

test('Git 提交拓扑图：非当前分支胶囊颜色与所属轨道一致，且与行号同步响应 --ui-font-size', async () => {
  // 拓扑结构（新→旧）：
  // topic2 (feat-a, feat-b) -> topic1 -> base (合并分支上的老分叉)
  // mainHead (main, HEAD, merge base & mergedSide) -> mergedSide -> base
  const commits = [
    { oid: 'topic2', short: 'topic2', parents: ['topic1'], message: 'topic tip', fullMessage: 'topic tip', author: 'A', timestamp: 5000 },
    { oid: 'topic1', short: 'topic1', parents: ['base'], message: 'topic mid', fullMessage: 'topic mid', author: 'A', timestamp: 4000 },
    { oid: 'mainHead', short: 'mainHead', parents: ['base', 'mergedSide'], message: 'merge side', fullMessage: 'merge side', author: 'B', timestamp: 3000 },
    { oid: 'mergedSide', short: 'mergedSide', parents: ['base'], message: 'side work', fullMessage: 'side work', author: 'B', timestamp: 2000 },
    { oid: 'base', short: 'base', parents: [], message: 'root base', fullMessage: 'root base', author: 'A', timestamp: 1000 },
  ];
  const branchHeads = {
    topic2: ['alpha-branch', 'zeta-branch'],
    mainHead: ['main'],
  };
  const { w, d, close } = createGitLogFixture({
    commits,
    branch: 'main',
    branchHeads,
    headOid: 'mainHead',
  });

  try {
    w.GitLog.setRoot('D:/repo');
    w.GitLog.open();
    await until(() => d.querySelectorAll('#gl-list .gl-row').length === 5, '等待 Git 日志行渲染');

    const rows = [...d.querySelectorAll('#gl-list .gl-row')];
    const svg = d.querySelector('#gl-list .gl-svg');
    const circles = [...svg.querySelectorAll('circle')];

    // 1. 验证胶囊颜色与轨道圆点颜色一致（同提交上的两个不同分支名应同色，且等于所属 lane 颜色）
    const topicRow = d.querySelector('.gl-row[data-oid="topic2"]');
    const topicBadges = [...topicRow.querySelectorAll('.gl-branch')];
    assert.equal(topicBadges.length, 2);
    const topicDot = circles.find((c) => Number(c.getAttribute('cy')) === 19); // 第 0 行默认中心 y=19
    assert(topicDot, '第 0 行应存在提交点');
    const topicLaneColor = topicDot.getAttribute('fill');
    assert(topicLaneColor, '第 0 行提交点应有颜色');

    for (const badge of topicBadges) {
      assert.equal(badge.classList.contains('cur'), false);
      assert.equal(badge.style.getPropertyValue('--bc'), topicLaneColor, '非当前分支胶囊 --bc 必须与该行提交轨道色一致');
    }
    assert.equal(
      topicBadges[0].style.getPropertyValue('--bc'),
      topicBadges[1].style.getPropertyValue('--bc'),
      '挂在同一提交上的多个非当前分支不应按名字散列成不同颜色'
    );

    const mainRow = d.querySelector('.gl-row[data-oid="mainHead"]');
    const mainBadge = mainRow.querySelector('.gl-branch');
    assert.equal(mainBadge.classList.contains('cur'), true, '当前分支保留 .cur 样式');
    assert.equal(mainBadge.style.getPropertyValue('--bc'), '', '当前分支不应覆盖 --bc');

    // 2. 验证线宽为 1.75 且非 HEAD 祖先提交在图形线与节点层面轻度降透
    const linesAndPaths = [...svg.querySelectorAll('line, path')];
    assert(linesAndPaths.length > 0);
    for (const seg of linesAndPaths) {
      assert.equal(seg.getAttribute('stroke-width'), '1.75', '拓扑线与曲线应使用 1.75 线宽');
    }

    // topic2 (row 0, cy=19) 与 topic1 (row 1, cy=57) 不在 HEAD 祖先链上，应带 .gl-off 与 opacity=0.45
    assert.equal(rows[0].classList.contains('off-branch'), true);
    assert.equal(rows[1].classList.contains('off-branch'), true);
    assert.equal(rows[2].classList.contains('off-branch'), false);
    assert.equal(rows[3].classList.contains('off-branch'), false); // mergedSide 为 HEAD 第二父提交，属于 HEAD 祖先
    assert.equal(rows[4].classList.contains('off-branch'), false);

    const dotAt = (cy) => circles.find((c) => Number(c.getAttribute('cy')) === cy && c.getAttribute('fill') !== 'none');
    assert.equal(dotAt(19).classList.contains('gl-off'), true);
    assert.equal(dotAt(19).getAttribute('opacity'), '0.45');
    assert.equal(dotAt(57).classList.contains('gl-off'), true);
    assert.equal(dotAt(57).getAttribute('opacity'), '0.45');

    // mainHead (row 2, cy=95) 是合并提交：空心圆，非 off-branch
    const mainDot = dotAt(95);
    assert.equal(mainDot.classList.contains('gl-merge-dot'), true);
    assert.equal(mainDot.classList.contains('gl-off'), false);
    // mergedSide (row 3, cy=133) 与 base (row 4, cy=171) 为 HEAD 祖先，不得降透
    assert.equal(dotAt(133).classList.contains('gl-off'), false);
    assert.equal(dotAt(171).classList.contains('gl-off'), false);

    // 确认离枝线（连接 topic2->topic1 与 topic1->base 的线/曲线）确实降透，而 HEAD 主干线不降透
    const dimmedSegs = linesAndPaths.filter((el) => el.classList.contains('gl-off') && el.getAttribute('opacity') === '0.45');
    const brightSegs = linesAndPaths.filter((el) => !el.classList.contains('gl-off') && !el.getAttribute('opacity'));
    assert(dimmedSegs.length >= 2, '非 HEAD 分支连线应存在轻度降透片段');
    assert(brightSegs.length >= 2, 'HEAD 主线及其合并祖先连线应保持全不透明');

    // 3. 验证随 --ui-font-size 动态缩放，行高与 SVG 圆心严格对齐
    assert.equal(svg.getAttribute('height'), String(5 * 38));
    assert.equal(d.getElementById('gl-list').style.getPropertyValue('--gl-row-h'), '38px');

    w.document.documentElement.style.setProperty('--ui-font-size', '18px');
    await until(() => d.getElementById('gl-list').style.getPropertyValue('--gl-row-h') === '51px', '等待大字号下 GitLog 重排');
    const scaledSvg = d.querySelector('#gl-list .gl-svg');
    assert.equal(scaledSvg.getAttribute('height'), String(5 * 51));
    const scaledDots = [...scaledSvg.querySelectorAll('circle')].filter((c) => c.getAttribute('fill') !== 'none');
    assert.deepEqual(
      scaledDots.map((c) => Number(c.getAttribute('cy'))),
      [25.5, 76.5, 127.5, 178.5, 229.5],
      '大字号下圆心必须与行高中心严格对齐'
    );

    w.document.documentElement.style.setProperty('--ui-font-size', '11px');
    await until(() => d.getElementById('gl-list').style.getPropertyValue('--gl-row-h') === '36px', '等待小字号下 GitLog 重排');
    assert.equal(d.querySelector('#gl-list .gl-svg').getAttribute('height'), String(5 * 36));
  } finally {
    close();
  }
});

test('Git 拓扑图：off-branch 合并提交仅降低 stroke-opacity，且样式表包含所需规则', async () => {
  const commits = [
    { oid: 'offMerge', short: 'offM', parents: ['offBase', 'offSide'], message: 'off merge', fullMessage: 'off merge', author: 'X', timestamp: 4000 },
    { oid: 'offSide', short: 'offS', parents: ['offBase'], message: 'off side', fullMessage: 'off side', author: 'X', timestamp: 3000 },
    { oid: 'offBase', short: 'offB', parents: ['mainHead'], message: 'off base', fullMessage: 'off base', author: 'X', timestamp: 2000 },
    { oid: 'mainHead', short: 'main', parents: [], message: 'main head', fullMessage: 'main head', author: 'M', timestamp: 1000 },
  ];
  const { w, d, close } = createGitLogFixture({
    commits,
    branch: 'main',
    branchHeads: { offMerge: ['feature-x'], mainHead: ['main'] },
    headOid: 'mainHead',
  });
  try {
    w.GitLog.setRoot('D:/repo2');
    w.GitLog.open();
    await until(() => d.querySelectorAll('#gl-list .gl-row').length === 4);
    const mergeDot = d.querySelector('#gl-list .gl-svg circle.gl-merge-dot');
    assert(mergeDot, '存在合并提交空心点');
    assert.equal(mergeDot.classList.contains('gl-off'), true);
    assert.equal(mergeDot.getAttribute('stroke-opacity'), '0.45');
    assert.equal(mergeDot.getAttribute('opacity'), null, '空心点只降描边透明度，保持内部背景遮罩不透底');

    assert.match(stylesCss, /--gl-row-h:\s*clamp\(/);
    assert.match(stylesCss, /\.gl-svg\s+\.gl-off:not\(\.gl-merge-dot\)\s*\{\s*opacity:\s*0\.45;/);
    assert.match(stylesCss, /\.gl-svg\s+\.gl-off\.gl-merge-dot\s*\{\s*stroke-opacity:\s*0\.45;/);
  } finally {
    close();
  }
});

function buildCrossYearSeries(startDateStr, days) {
  const start = new Date(startDateStr + 'T00:00:00Z');
  const out = [];
  for (let i = 0; i < days; i++) {
    const dt = new Date(start.getTime() + i * 86400000);
    const yyyy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const dow = dt.getUTCDay();
    const level = i % 5;
    out.push({
      date: `${yyyy}-${mm}-${dd}`,
      dayOfWeek: dow,
      seconds: level * 600,
      minutes: level * 10,
      pagesRead: level * 3,
      sessions: level > 0 ? 1 : 0,
      level,
    });
  }
  return out;
}

function createDashboardFixture({ heatmap, topBooks }) {
  const dom = new JSDOM(html, {
    url: 'https://bookshelf-readability.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  Object.defineProperty(w, 'crypto', { value: webcrypto });

  w.MI = { toast() {}, log() {}, copyText: async () => {} };
  w.Modal = { prompt: async () => null };
  w.App = {
    root: 'D:/Code/Proj',
    getTool: () => 'bookshelf',
    getSpaceMode: () => 'bookshelf',
    showTool(name) { if (name === 'bookshelf') w.Bookshelf.show(); },
    backToEditor() {},
    getPageContext: () => ({ id: 'bookshelf', spaceMode: 'bookshelf' }),
  };
  w.Viewer = { activeTab: null, openFile: async () => ({ ok: true }) };
  w.myIDE = {
    fs: { openFolder: async () => 'D:/Lib', pickFile: async () => null, pickSave: async () => null },
    reader: {
      workspace: async (root) => ({
        ok: true,
        root,
        directory: root + '/.myide/reader',
        version: 'v1',
        preferences: { customShelves: [] },
        books: [
          { id: 'b1', path: 'D:/Lib/三体.txt', relativePath: '三体.txt', title: '三体', kind: 'text', total: 10, index: 3, updated: Date.now(), addedAt: 1, inShelf: true, present: true, shelves: [] },
          { id: 'b2', path: 'D:/Lib/沙丘.txt', relativePath: '沙丘.txt', title: '沙丘', kind: 'text', total: 10, index: 1, updated: Date.now(), addedAt: 1, inShelf: true, present: true, shelves: [] },
          { id: 'b3', path: 'D:/Lib/银河.txt', relativePath: '银河.txt', title: '银河', kind: 'text', total: 10, index: 1, updated: Date.now(), addedAt: 1, inShelf: true, present: true, shelves: [] },
          { id: 'b4', path: 'D:/Lib/基地.txt', relativePath: '基地.txt', title: '基地', kind: 'text', total: 10, index: 1, updated: Date.now(), addedAt: 1, inShelf: true, present: true, shelves: [] },
          { id: 'b5', path: 'D:/Lib/零.txt', relativePath: '零.txt', title: '微光笔记', kind: 'text', total: 10, index: 1, updated: Date.now(), addedAt: 1, inShelf: true, present: true, shelves: [] },
        ],
        warnings: [],
        truncated: false,
        filteredCount: 0,
      }),
      workspaceSave: async () => ({ ok: true, version: 'v2' }),
      statsGet: async () => ({
        ok: true,
        heatmap,
        summary: {
          todayMinutes: 80,
          todayPagesRead: 12,
          weekMinutes: 140,
          streak: 6,
          longestStreak: 12,
          totalHours: 10,
          topBooks,
        },
      }),
      flashcardsCrossDue: async () => ({ ok: true, totalDue: 0, queue: [], byBook: [] }),
      cover: async () => ({ ok: true, url: null }),
    },
  };

  w.eval(readerSrc);
  w.eval(bookshelfSrc);
  return { dom, w, d, close: () => dom.window.close() };
}

test('书架 180 天热力图：跨年显示年份前缀、采用响应式 --sd-cell-size 与 color-mix 主题色阶', async () => {
  // 2025-08-20 起连续 180 天 → 跨越 2025-12 到 2026-01 到 2026-02
  const heatmap = buildCrossYearSeries('2025-08-20', 180);
  const { w, d, close } = createDashboardFixture({ heatmap, topBooks: [] });

  try {
    w.Reader.setLibraryRoot('D:/Lib');
    w.Bookshelf.openDashboard();
    await until(() => d.querySelectorAll('.sd-heatmap-grid .sd-heat-cell').length > 0, '等待热力图渲染');

    // 1. 跨年月份标签：12月 -> 2026/1月 -> 2月
    const monthLabels = [...d.querySelectorAll('.sd-heatmap-months .sd-month-label')]
      .map((el) => el.textContent.trim())
      .filter(Boolean);
    assert(monthLabels.includes('12月'), '应包含 12月 标签: ' + JSON.stringify(monthLabels));
    assert(monthLabels.includes('2026/1月'), '跨年 1 月应带年份前缀 2026/1月: ' + JSON.stringify(monthLabels));
    assert(monthLabels.includes('2月'), '同一年后续月份应恢复简短月名 2月: ' + JSON.stringify(monthLabels));
    assert(!monthLabels.includes('2026/2月'), '非跨年切换月不应重复带年份前缀');

    // 2. 响应式 --sd-cell-size 替代脚本写死的 13px
    const monthRow = d.querySelector('.sd-heatmap-months');
    const grid = d.querySelector('.sd-heatmap-grid');
    assert.match(monthRow.style.gridTemplateColumns, /^repeat\(\d+,\s*var\(--sd-cell-size,\s*13px\)\)$/);
    assert.match(grid.style.gridTemplateColumns, /^repeat\(\d+,\s*var\(--sd-cell-size,\s*13px\)\)$/);
    assert.equal(/repeat\(\d+,\s*13px\)/.test(monthRow.style.gridTemplateColumns), false);
    assert.equal(/repeat\(\d+,\s*13px\)/.test(grid.style.gridTemplateColumns), false);

    // 3. CSS 规则校验：color-mix 主题变量色阶 + --sd-cell-size 响应式与字号跟随
    assert.match(readerPlusCss, /--sd-cell-size:\s*clamp\(/);
    assert.match(readerPlusCss, /--ui-font-size/);
    assert.match(readerPlusCss, /100cqi/);
    for (const lv of ['1', '2', '3', '4']) {
      const darkRule = new RegExp(`\\.sd-heat-cell\\[data-level="${lv}"\\]\\s*\\{[^}]*color-mix\\([^}]*var\\(--green`, 's');
      const lightRule = new RegExp(`body\\.theme-light-family\\s+\\.sd-heat-cell\\[data-level="${lv}"\\]\\s*\\{[^}]*color-mix\\([^}]*var\\(--green`, 's');
      assert.match(readerPlusCss, darkRule, `暗色 data-level="${lv}" 应基于 color-mix(--green)`);
      assert.match(readerPlusCss, lightRule, `浅色 data-level="${lv}" 应基于 color-mix(--green)`);
    }
    const heatBlockMatch = readerPlusCss.match(/\/\* 180 天热力图 \*\/([\s\S]*?)\/\* 下部双栏/);
    assert(heatBlockMatch, '应存在 180 天热力图样式区块');
    const heatBlock = heatBlockMatch[1];
    for (const legacyHex of ['#144d3e', '#157a5d', '#1fa87e', '#34d399', '#9be9a8', '#40c463', '#30a14e', '#216e39', '#262a32', '#ebedf0']) {
      assert.equal(heatBlock.includes(legacyHex), false, `热力图区块不应再残留写死色值 ${legacyHex}`);
    }
  } finally {
    close();
  }
});

test('Top 5 常读书籍横向柱条：展示占比百分比、真实宽度且仅 share > 0 保底可见', async () => {
  const heatmap = buildCrossYearSeries('2026-01-01', 30);
  const topBooks = [
    { bookId: 'b1', bookTitle: '三体', totalMinutes: 80, share: 0.55 },
    { bookId: 'b2', bookTitle: '沙丘', totalMinutes: 45, share: 0.38 },
    { bookId: 'b3', bookTitle: '银河', totalMinutes: 6, share: 0.02 },
    { bookId: 'b4', bookTitle: '基地', totalMinutes: 0.2, share: 0.002 },
    { bookId: 'b5', bookTitle: '微光笔记', totalMinutes: 0, share: 0 },
  ];
  const { w, d, close } = createDashboardFixture({ heatmap, topBooks });

  try {
    w.Reader.setLibraryRoot('D:/Lib');
    w.Bookshelf.openDashboard();
    await until(() => d.querySelectorAll('.sd-top-row').length === 5, '等待 Top 5 渲染');

    const rows = [...d.querySelectorAll('.sd-top-row')];
    const labels = rows.map((r) => r.querySelector('.sd-top-mins').textContent);
    const fills = rows.map((r) => r.querySelector('.sd-top-bar-fill'));

    assert.equal(labels[0], '1.3 小时 · 55%');
    assert.equal(labels[1], '45 分钟 · 38%');
    assert.equal(labels[2], '6 分钟 · 2%');
    assert.equal(labels[3], '0.2 分钟 · <1%');
    assert.equal(labels[4], '0 分钟 · 0%');

    assert.deepEqual(
      fills.map((f) => f.style.width),
      ['55%', '38%', '2%', '0%', '0%'],
      '柱条宽度应严格按真实比例 Math.round(share * 100)% 渲染，不得把 2% 强行拉高到 6%'
    );
    assert.deepEqual(
      fills.map((f) => f.classList.contains('has-share')),
      [true, true, true, true, false],
      '仅 share > 0 时附加 .has-share 以启用 4px 保底最小宽度'
    );
    assert.match(readerPlusCss, /\.sd-top-bar-fill\.has-share\s*\{\s*min-width:\s*4px;/);
  } finally {
    close();
  }
});

test('Top 5 常读书籍：后端 round2 将极小占比截为 0 时仍按 totalSeconds 精确计算并保底可见', async () => {
  const dom = new JSDOM(html, {
    url: 'https://bookshelf-readability-sec.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  Object.defineProperty(w, 'crypto', { value: webcrypto });
  w.MI = { toast() {}, log() {}, copyText: async () => {} };
  w.Modal = { prompt: async () => null };
  w.App = {
    root: 'D:/Code/Proj',
    getTool: () => 'bookshelf',
    getSpaceMode: () => 'bookshelf',
    showTool(name) { if (name === 'bookshelf') w.Bookshelf.show(); },
    backToEditor() {},
    getPageContext: () => ({ id: 'bookshelf', spaceMode: 'bookshelf' }),
  };
  w.Viewer = { activeTab: null, openFile: async () => ({ ok: true }) };
  w.myIDE = {
    fs: { openFolder: async () => 'D:/Lib', pickFile: async () => null, pickSave: async () => null },
    reader: {
      workspace: async (root) => ({
        ok: true, root, directory: root + '/.myide/reader', version: 'v1', preferences: { customShelves: [] },
        books: [{ id: 'tiny', path: 'D:/Lib/微光.txt', relativePath: '微光.txt', title: '微光', kind: 'text', total: 1, index: 0, updated: 1, addedAt: 1, inShelf: true, present: true, shelves: [] }],
        warnings: [], truncated: false, filteredCount: 0,
      }),
      workspaceSave: async () => ({ ok: true, version: 'v2' }),
      statsGet: async () => ({
        ok: true,
        heatmap: buildCrossYearSeries('2026-01-01', 14),
        summary: {
          todayMinutes: 10, todayPagesRead: 1, weekMinutes: 10, streak: 1, longestStreak: 1, totalHours: 100,
          totalSeconds: 360000,
          topBooks: [
            { bookId: 'tiny', bookTitle: '微光', totalSeconds: 600, totalMinutes: 10, share: 0 },
          ],
        },
      }),
      flashcardsCrossDue: async () => ({ ok: true, totalDue: 0, queue: [], byBook: [] }),
      cover: async () => ({ ok: true, url: null }),
    },
  };
  try {
    w.eval(readerSrc);
    w.eval(bookshelfSrc);
    w.Reader.setLibraryRoot('D:/Lib');
    w.Bookshelf.openDashboard();
    await until(() => d.querySelectorAll('.sd-top-row').length === 1, '等待极小占比书籍渲染');
    const row = d.querySelector('.sd-top-row');
    assert.equal(row.querySelector('.sd-top-mins').textContent, '10 分钟 · <1%');
    assert.equal(row.querySelector('.sd-top-bar-fill').style.width, '0%');
    assert.equal(row.querySelector('.sd-top-bar-fill').classList.contains('has-share'), true);
  } finally {
    dom.window.close();
  }
});
