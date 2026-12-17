// tests/db-er-readability.test.js —— 数据库 ER 图可读性重整单元测试（锚点方向 / 截断展开 / 悬停提示 / 主题导出 / 字号缩放）
// 运行：node tests/db-er-readability.test.js
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok', name);
  } catch (err) {
    failed++;
    console.error('  FAIL', name, '->', err.stack || err.message);
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok', name);
  } catch (err) {
    failed++;
    console.error('  FAIL', name, '->', err.stack || err.message);
  }
}

function makeDbPanelDom() {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div id="panel-db">
      <select id="db-conn-select"></select>
      <span id="db-status"></span>
      <button id="db-connect-btn" type="button"></button>
      <button id="db-conn-edit" type="button"></button>
      <button id="db-conn-del" type="button"></button>
      <button id="db-tables-refresh" type="button"></button>
      <input id="db-table-filter" type="text">
      <button id="db-table-filter-clear" type="button"></button>
      <div id="db-tables"></div>
    </div>
    <div id="db-panel">
      <div class="db-tabs">
        <button id="db-tab-data" type="button"></button>
        <button id="db-tab-ddl" type="button"></button>
        <button id="db-tab-er" type="button"></button>
        <button id="db-tab-sql" type="button"></button>
        <button id="db-close" type="button"></button>
      </div>
      <div id="db-data-wrap"><div id="db-data"></div></div>
      <div id="db-ddl" class="hidden"></div>
      <div id="db-er"></div>
      <div id="db-sql" class="hidden"></div>
    </div>
  </body></html>`, { url: 'https://er.test/', runScripts: 'outside-only', pretendToBeVisual: true });

  const w = dom.window;
  w.eval(`
    var MI = { toast() {}, copyText() {}, log() {} };
    var Modal = { show() {}, hide() {}, confirm: async () => true, prompt: async () => null };
    var App = { switchTool() {} };
    var AiWorkbench = { stateHash: async () => 'h', fail: (c, m) => { throw new Error(c + ':' + m); } };
    var Theme = { isLight: () => document.body.classList.contains('theme-light-family') };
    window.myIDE = {
      db: {
        connect: async () => ({ ok: true, data: { id: 1 } }),
        close: async () => ({ ok: true }),
        tables: async () => ({ ok: true, data: [] }),
        er: async () => ({ ok: true, data: { tables: [], relations: [] } }),
      },
      fs: { pickSave: async () => null, write: async () => ({ ok: true }) },
    };
  `);
  const code = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'db-panel.js'), 'utf8');
  w.eval(code);
  return { dom, w, er: w.DbPanel._er };
}

(async () => {
  const { dom, w, er } = makeDbPanelDom();
  const erHost = w.document.getElementById('db-er');

  // 1. 锚点方向选择（left / right / overlap / self）
  test('目标表在左侧 (b.x + w < a.x)：from 左缘 → to 右缘，不穿入表框', () => {
    const g = er.erEdgeGeometry({
      a: { x: 400, y: 100 }, b: { x: 40, y: 140 },
      wa: 244, wb: 244, y1: 150, y2: 190,
    });
    assert.equal(g.mode, 'left');
    assert.equal(g.sx, 400);
    assert.equal(g.tx, 40 + 244);
    assert.equal(g.sy, 150);
    assert.equal(g.ty, 190);
    assert(g.c1x < g.sx && g.c1x >= g.tx, 'c1x 位于两表间距之间');
    assert(g.c2x > g.tx && g.c2x <= g.sx, 'c2x 位于两表间距之间');
    assert(g.d.startsWith('M 400 150 C '), '路径起点必须是 from 左缘');
    assert(g.d.endsWith('284 190'), '路径终点必须是 to 右缘');
  });

  test('目标表在右侧 (b.x > a.x + w)：from 右缘 → to 左缘，不穿入表框', () => {
    const g = er.erEdgeGeometry({
      a: { x: 40, y: 100 }, b: { x: 400, y: 160 },
      wa: 244, wb: 244, y1: 145, y2: 205,
    });
    assert.equal(g.mode, 'right');
    assert.equal(g.sx, 40 + 244);
    assert.equal(g.tx, 400);
    assert(g.c1x > g.sx && g.c1x <= g.tx);
    assert(g.c2x < g.tx && g.c2x >= g.sx);
  });

  test('横向重叠（上下叠放 / 交错）时统一从右侧外凸绕出，不穿越表框内部', () => {
    const stacked = er.erEdgeGeometry({
      a: { x: 100, y: 20 }, b: { x: 100, y: 260 },
      wa: 244, wb: 244, y1: 80, y2: 310,
    });
    assert.equal(stacked.mode, 'overlap-right');
    assert.equal(stacked.sx, 100 + 244);
    assert.equal(stacked.tx, 100 + 244);
    assert(stacked.c1x > stacked.sx && stacked.c2x > stacked.tx, '控制点必须严格位于右缘外侧');

    const partial = er.erEdgeGeometry({
      a: { x: 100, y: 20 }, b: { x: 220, y: 260 },
      wa: 244, wb: 244, y1: 80, y2: 310,
    });
    assert.equal(partial.mode, 'overlap-right');
    assert.equal(partial.sx, 100 + 244);
    assert.equal(partial.tx, 220 + 244);
    assert(partial.c1x > partial.tx && partial.c2x > partial.tx, '控制点在两表最右缘之外');
  });

  test('自关联（from === to）走同侧外凸弧线，且同行自关联不塌缩、多条平行边错开', () => {
    const g1 = er.erEdgeGeometry({
      a: { x: 60, y: 40 }, b: { x: 60, y: 40 },
      wa: 244, wb: 244, y1: 110, y2: 110, selfRef: true, pairIndex: 0, pairTotal: 2,
    });
    const g2 = er.erEdgeGeometry({
      a: { x: 60, y: 40 }, b: { x: 60, y: 40 },
      wa: 244, wb: 244, y1: 150, y2: 90, selfRef: true, pairIndex: 1, pairTotal: 2,
    });
    assert.equal(g1.mode, 'self-right');
    assert(g1.c1x > g1.sx && g1.c2x > g1.tx);
    assert(g1.c1y < g1.sy && g1.c2y > g1.ty, '同行自关联纵向张开弧线');
    assert(g2.c1x > g1.c1x, '第二条自关联外凸更远避免重叠');
  });

  // 2. 长列截断、展开/收起与尺寸/锚点动态计算
  test('超长表折叠与展开时 erNodeSize 与 erColY 动态同步更新', () => {
    er.ER.expanded.clear();
    const bigTable = {
      name: 'audit_logs_archive_2026_very_long_table_name_overflow_check',
      columns: Array.from({ length: 18 }, (_, i) => ({
        name: i === 0 ? 'id' : `very_long_column_name_number_${i}_with_details`,
        type: i === 15 ? 'character varying(1024) NOT NULL' : 'VARCHAR(255)',
        pk: i === 0,
      })),
    };
    const m = er.erMetrics(13);
    const collapsedSize = er.erNodeSize(bigTable, { metrics: m });
    assert.equal(collapsedSize.w, er.ER.W_COL);
    // 12 列 + 1 行「…还有 6 列」= 13 行
    assert.equal(collapsedSize.h, m.hTitle + m.padY * 2 + 13 * m.hCol);
    const foldedColY = er.erColY(bigTable, bigTable.columns[15].name, { metrics: m });
    assert.equal(foldedColY, m.hTitle + m.padY + 12 * m.hCol + m.hCol / 2, '折叠列锚点落到提示行中心');

    er.ER.expanded.add(bigTable.name);
    const expandedSize = er.erNodeSize(bigTable, { metrics: m });
    // 18 列 + 1 行「收起多余列」= 19 行
    assert.equal(expandedSize.h, m.hTitle + m.padY * 2 + 19 * m.hCol);
    assert(expandedSize.h > collapsedSize.h);
    const revealedColY = er.erColY(bigTable, bigTable.columns[15].name, { metrics: m });
    assert.equal(revealedColY, m.hTitle + m.padY + 15 * m.hCol + m.hCol / 2, '展开后锚点落到第 16 列中心');
    er.ER.expanded.clear();
  });

  test('erTruncateText 截断长表名/长列名/长类型名并附带省略号，绝不超宽', () => {
    const longTitle = 'super_extremely_long_enterprise_tenant_configuration_history_table_v2';
    const truncTitle = er.erTruncateText(longTitle, 160, 12, { bold: true, mono: false });
    assert(truncTitle.endsWith('…'), '超长表名截断带省略号');
    assert(er.erMeasureText(truncTitle, 12, { bold: true, mono: false }) <= 160, '截断后宽度不超过限制');

    const longCol = 'organization_department_sub_unit_hierarchical_code_identifier';
    const truncCol = er.erTruncateText(longCol, 110, 11, { mono: true });
    assert(truncCol.endsWith('…'));
    assert(er.erMeasureText(truncCol, 11, { mono: true }) <= 110);

    assert.equal(er.erTruncateText('id', 110, 11, { mono: true }), 'id', '短文本不截断');
  });

  // 3. DOM 渲染：clipPath / 表头 / 双列排版 / FK 高亮 / 箭头 / 展开收起 / 悬停 Tooltip
  test('DOM 渲染含独立 clipPath、表头框与分隔线、PK/FK 双列、箭头与可点击展开/收起', () => {
    er.ER.expanded.clear();
    er.ER.data = {
      tables: [
        {
          name: 'users',
          columns: [
            { name: 'id', type: 'INTEGER', pk: true },
            { name: 'display_name_extra_long_identifier', type: 'VARCHAR(128)' },
          ],
        },
        {
          name: 'orders_with_an_extraordinarily_long_table_name_for_clipping',
          columns: Array.from({ length: 16 }, (_, i) => ({
            name: i === 0 ? 'id' : i === 1 ? 'user_id' : `attr_col_extra_long_name_${i}`,
            type: i === 1 ? 'BIGINT UNSIGNED' : 'CHARACTER VARYING(512)',
            pk: i === 0,
          })),
        },
      ],
      relations: [
        { from: 'orders_with_an_extraordinarily_long_table_name_for_clipping', fromCol: 'user_id', to: 'users', toCol: 'id' },
        { from: 'users', fromCol: 'id', to: 'users', toCol: 'id' },
      ],
    };
    er.ER.pos = {
      users: { x: 40, y: 40 },
      orders_with_an_extraordinarily_long_table_name_for_clipping: { x: 420, y: 40 },
    };
    er.erDraw(erHost);

    const svg = erHost.querySelector('svg.er-svg');
    assert(svg, 'er-svg 已渲染');
    assert(svg.querySelector('defs marker#er-arrow'), '存在常态 marker#er-arrow');
    assert(svg.querySelector('defs marker#er-arrow-hl'), '存在高亮 marker#er-arrow-hl');
    const clips = svg.querySelectorAll('defs clipPath');
    assert.equal(clips.length, 2, '每张表都有独立 clipPath');

    const nodes = svg.querySelectorAll('g.er-node');
    assert.equal(nodes.length, 2);
    nodes.forEach((node, i) => {
      assert(node.querySelector('.er-title-bg'), `节点 ${i} 存在表头背景框 er-title-bg`);
      assert(node.querySelector('line.er-title-sep'), `节点 ${i} 存在 1px 分隔线`);
      assert(node.querySelector('.er-node-clip[clip-path^="url(#er-clip-"]'), `节点 ${i} 绑定独立 clipPath`);
    });

    const ordersNode = svg.querySelector('g.er-node[data-table="orders_with_an_extraordinarily_long_table_name_for_clipping"]');
    assert(ordersNode.querySelector('.er-title').textContent.endsWith('…'), '长表名被截断带省略号');
    assert(ordersNode.querySelector('.er-col-row.fk[data-col="user_id"] .er-badge-fk'), 'FK 列渲染温和 FK 标签与高亮');
    assert(ordersNode.querySelector('.er-col-row[data-col="user_id"] .er-col-type'), '双列右侧渲染类型');

    // 验证展开/收起交互
    const moreBtn = ordersNode.querySelector('.er-more-btn');
    assert(moreBtn && moreBtn.textContent.includes('还有 4 列'), '初始显示「…还有 4 列」');
    assert.equal(ordersNode.querySelectorAll('.er-col-row').length, 12);

    // mousedown 在展开按钮上不得启动拖拽
    moreBtn.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, button: 0 }));
    assert.equal(er.ER.dragging, null, '点击展开按钮不触发节点拖拽');
    moreBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const ordersExpanded = erHost.querySelector('g.er-node[data-table="orders_with_an_extraordinarily_long_table_name_for_clipping"]');
    assert.equal(ordersExpanded.querySelectorAll('.er-col-row').length, 16, '点击展开后显示全部 16 列');
    assert(ordersExpanded.querySelector('.er-more-btn').textContent.includes('收起多余列'), '末尾显示「收起多余列」');

    // 再次点击收起
    ordersExpanded.querySelector('.er-more-btn').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const ordersCollapsed = erHost.querySelector('g.er-node[data-table="orders_with_an_extraordinarily_long_table_name_for_clipping"]');
    assert.equal(ordersCollapsed.querySelectorAll('.er-col-row').length, 12, '再次点击收起回 12 列');
    assert(ordersCollapsed.querySelector('.er-more-btn').textContent.includes('还有 4 列'));
  });

  test('悬停外键连线立即显示跟手 Tooltip 并同步高亮两端表节点与该连线', () => {
    const edgeHit = erHost.querySelector('g.er-edge-group[data-edge-idx="0"] path.er-edge-hit');
    const tip = erHost.querySelector('.er-canvas .er-tooltip');
    assert(edgeHit && tip, '存在命中路径与 Tooltip');
    assert(tip.classList.contains('hidden'), '初始 Tooltip 隐藏');

    edgeHit.dispatchEvent(new w.MouseEvent('mouseover', { bubbles: true, clientX: 280, clientY: 120 }));
    assert(!tip.classList.contains('hidden'), '悬停连线后 Tooltip 立即可见');
    assert.equal(tip.textContent, 'orders_with_an_extraordinarily_long_table_name_for_clipping.user_id → users.id');

    const edgePath = erHost.querySelector('g.er-edge-group[data-edge-idx="0"] path.er-edge');
    assert(edgePath.classList.contains('hl'), '悬停连线同步高亮');
    assert.equal(edgePath.getAttribute('marker-end'), 'url(#er-arrow-hl)', '高亮连线切换为高亮箭头');
    assert(erHost.querySelector('g.er-node[data-table="users"]').classList.contains('hl'), '目标表节点同步高亮');
    assert(erHost.querySelector('g.er-node[data-table="orders_with_an_extraordinarily_long_table_name_for_clipping"]').classList.contains('hl'), '源表节点同步高亮');
    assert(erHost.querySelector('g.er-node[data-table="users"] g.er-col-row[data-col="id"]').classList.contains('hl'), '目标列高亮');
    assert(erHost.querySelector('g.er-node[data-table="orders_with_an_extraordinarily_long_table_name_for_clipping"] g.er-col-row[data-col="user_id"]').classList.contains('hl'), '源列高亮');

    erHost.querySelector('.er-canvas').dispatchEvent(new w.MouseEvent('mouseleave', { bubbles: false }));
    assert(tip.classList.contains('hidden'), '离开画布后 Tooltip 隐藏');
    assert(!erHost.querySelector('path.er-edge.hl'), '离开画布后连线高亮清除');
    assert(!erHost.querySelector('g.er-node.hl'), '离开画布后节点高亮清除');
  });

  // 4. 主题自适配导出 & --ui-font-size 跟随
  test('主题自适配 SVG 导出读取实时 CSS 变量并生成深浅主题匹配配色与画布背景', () => {
    const svg = erHost.querySelector('svg.er-svg');
    // 深色主题（Codex 风格）
    w.document.body.classList.remove('theme-light-family');
    const darkVars = {
      '--bg': '#1f2223', '--bg-panel': '#16191a', '--bg-input': '#24282a',
      '--border-mid': '#3d4446', '--text': '#d3d9d7', '--text-bright': '#f1f4f2',
      '--text-dim': '#9da8a7', '--accent': '#68bb78', '--yellow': '#dbba73',
    };
    Object.entries(darkVars).forEach(([k, v]) => w.document.body.style.setProperty(k, v));
    w.document.documentElement.style.setProperty('--ui-font-size', '14px');

    const darkColors = er.erCollectThemeColors(erHost);
    assert.equal(darkColors.bg, '#1f2223');
    assert.equal(darkColors.bgPanel, '#16191a');
    assert.equal(darkColors.bgInput, '#24282a');
    assert.equal(darkColors.accent, '#68bb78');
    assert.equal(darkColors.yellow, '#dbba73');
    assert.equal(darkColors.uiFontPx, 14);

    const darkXml = er.erBuildExportSvg(svg, {
      tables: er.ER.data.tables,
      relations: er.ER.data.relations,
      pos: er.ER.pos,
      themeEl: erHost,
      expanded: er.ER.expanded,
    });
    assert(darkXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), '深色导出含 XML 头');
    assert(darkXml.includes('<rect class="er-export-bg"') && darkXml.includes('fill="#24282a"'), '深色导出含匹配的画布背景矩形');
    assert(darkXml.includes('.er-node-bg{fill:#1f2223') && darkXml.includes('.er-title-bg{fill:#16191a}'), '深色导出内嵌匹配节点与表头样式');
    assert(!darkXml.includes('er-edge-hit'), '导出 SVG 移除交互热区路径');
    assert(darkXml.includes('viewBox='), '导出 SVG 包含完整图元 viewBox');

    // 浅色主题（WorkBuddy 风格）
    w.document.body.classList.add('theme-light-family');
    const lightVars = {
      '--bg': '#ffffff', '--bg-panel': '#f5f5f5', '--bg-input': '#f8fafc',
      '--border-mid': '#d4d4d8', '--text': '#262626', '--text-bright': '#111111',
      '--text-dim': '#737373', '--accent': '#18181b', '--yellow': '#ca8a04',
    };
    Object.entries(lightVars).forEach(([k, v]) => w.document.body.style.setProperty(k, v));
    w.document.documentElement.style.setProperty('--ui-font-size', '16px');

    const lightXml = er.erBuildExportSvg(svg, {
      tables: er.ER.data.tables,
      relations: er.ER.data.relations,
      pos: er.ER.pos,
      themeEl: erHost,
      expanded: er.ER.expanded,
    });
    assert(lightXml.includes('fill="#f8fafc"'), '浅色导出画布背景矩形切换为浅色 --bg-input');
    assert(lightXml.includes('.er-node-bg{fill:#ffffff') && lightXml.includes('.er-title{fill:#111111'), '浅色导出内嵌浅色文字与卡片底色');
    assert(lightXml.includes('.er-col.pk,.er-col-name.pk{fill:#ca8a04'), '浅色导出 PK 色跟随 --yellow');
    assert(!lightXml.includes('#1f2223'), '浅色导出不残留深色硬编码配色');
  });

  test('ER 图表字体比例与行高优雅跟随 --ui-font-size 缩放', () => {
    const m11 = er.erMetrics(11);
    const m13 = er.erMetrics(13);
    const m18 = er.erMetrics(18);
    assert(m11.titleFontPx < m13.titleFontPx && m13.titleFontPx < m18.titleFontPx, '标题字号随 --ui-font-size 单调递增');
    assert(m11.colFontPx < m13.colFontPx && m13.colFontPx < m18.colFontPx, '列字号随 --ui-font-size 单调递增');
    assert(m11.typeFontPx < m13.typeFontPx && m13.typeFontPx < m18.typeFontPx, '类型字号随 --ui-font-size 单调递增');
    assert(m11.hCol <= m13.hCol && m13.hCol < m18.hCol, '列行高随字号优雅缩放避免拥挤');
    assert(m11.w <= m13.w && m13.w < m18.w, '卡片宽度随大字号适度放宽保持清晰');

    const sampleTable = { name: 't', columns: [{ name: 'a', type: 'INT', pk: true }, { name: 'b', type: 'TEXT' }] };
    assert(er.erNodeSize(sampleTable, { uiFontPx: 18 }).h > er.erNodeSize(sampleTable, { uiFontPx: 13 }).h);
  });

  await testAsync('样式表包含 #db-er 字号跟随与 .er-tooltip / .er-title-bg / .er-badge-fk 规则', async () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
    assert(/#db-er\s*\{[^}]*--ui-font-size/s.test(css), '#db-er 绑定 --ui-font-size');
    assert(/\.er-title-bg\b/.test(css) && /\.er-title-sep\b/.test(css), '包含表头框与分隔线样式');
    assert(/\.er-badge-fk\b/.test(css) && /\.er-col-row\.fk\b/.test(css), '包含外键温和语义高亮样式');
    assert(/\.er-tooltip\b/.test(css), '包含浮层 Tooltip 样式');
  });

  console.log(`\n[db-er-readability.test] passed=${passed}, failed=${failed}`);
  if (failed > 0) process.exit(1);
})();
