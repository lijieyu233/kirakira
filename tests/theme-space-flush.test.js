// tests/theme-space-flush.test.js —— 浏览器空间整窗贴边与开发 / 学习 / 阅读空间浮岛布局的静态契约。
//
// 背景：开发、学习与阅读空间均是「浮岛」布局，#main 上留 4–6px 的 --seam 暗槽、外壳带圆角和描边，
// 这是刻意设计。仅浏览器空间是整窗即画布，同样的外壳会变成
// 四周露出的底板缝（截图里表现为内容外面套一圈厚边框）。
//
// 这里只做纯文本断言：读 CSS 源码、按选择器切块、校验声明、校验花括号配平。
// 纯 Node 单进程，不启动 Electron、不用 jsdom、不跑浏览器。

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const SPACES = ['browser'];
const STYLES = 'renderer/styles.css';
const THEMES = [
  'renderer/themes/family-geometric.css',
  'renderer/themes/family-artistic.css',
  'renderer/themes/family-scifi.css',
];
const ALL_THEMES = [
  ...THEMES,
  'renderer/themes/family-anime-bright.css',
  'renderer/themes/family-anime-edge.css',
];
const ALL_CSS = [STYLES, 'renderer/reader-plus.css', ...ALL_THEMES];

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('PASS ' + name);
}

/** 去掉 CSS 注释，避免注释里的示例声明被当成真实规则命中。 */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * 抽出所有「选择器 { 声明 }」规则块（不递归解析 @media，够用即可）。
 * @returns {{selector: string, body: string, index: number}[]}
 */
function ruleBlocks(css) {
  const src = stripComments(css);
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(src))) {
    out.push({ selector: m[1].trim(), body: m[2], index: m.index });
  }
  return out;
}

/** 统计花括号配平（忽略注释与字符串里的假括号，CSS 里字符串主要是 url() 和 content）。 */
function braceBalance(css) {
  const src = stripComments(css)
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''");
  let depth = 0;
  let min = 0;
  for (const ch of src) {
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth < min) min = depth;
    }
  }
  return { depth, min };
}

/** 选择器是否命中某个非开发空间（同时接受属性选择器的三种写法）。 */
function targetsSpace(selector, space) {
  return (
    selector.includes(`[data-app-space="${space}"]`) ||
    selector.includes(`data-app-space=${space}`)
  );
}

/** 从一条规则块里取某属性的值（取最后一次声明，CSS 后写覆盖）。 */
function decl(body, prop) {
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'gi');
  let value = null;
  let m;
  while ((m = re.exec(body))) value = m[1].trim();
  return value;
}

// ---------------------------------------------------------------------------
// 1. styles.css：非开发空间把 #main 的 padding 归零，且不被 chrome-autohide-* 干扰
// ---------------------------------------------------------------------------
test('1. styles.css 非开发空间 #main padding 归零且带 !important', () => {
  const blocks = ruleBlocks(read(STYLES));

  // 找到所有「只作用于非开发空间、且目标含 #main、声明了 padding」的规则。
  // 要求：每一条这样的规则都必须把 padding 压成 0 !important，不允许再留 --seam。
  const padRules = blocks.filter((b) => {
    if (!/(?:^|,)\s*#main(?![-\w])/.test(b.selector) && !b.selector.includes('#main')) return false;
    if (decl(b.body, 'padding') === null && decl(b.body, 'padding-top') === null) return false;
    return SPACES.some((s) => targetsSpace(b.selector, s));
  });
  assert(padRules.length > 0, 'styles.css 应存在非开发空间的 #main padding 规则');

  const zeroRules = padRules.filter((b) => /^0\s*!important$/.test(decl(b.body, 'padding') || ''));
  assert(
    zeroRules.length > 0,
    'styles.css 必须有 `padding: 0 !important` 的非开发空间 #main 规则，实际命中 ' +
      padRules.map((b) => b.selector).join(' | ')
  );

  // 关键回归：非开发空间的 #main 规则不得再对 --seam 补 padding（这正是漏缝根因）。
  const seamLeaks = padRules.filter((b) => /var\(--seam/.test(b.body));
  assert.equal(
    seamLeaks.length,
    0,
    '非开发空间的 #main 不应再用 --seam 补 padding：' + seamLeaks.map((b) => b.selector).join(' | ')
  );

  // 贴边空间（仅 browser）必须被覆盖到。
  for (const space of SPACES) {
    const hit = zeroRules.some((b) => targetsSpace(b.selector, space));
    assert(hit, `非开发空间 ${space} 缺少 #main { padding: 0 !important } 覆盖`);
  }
});

test('2. styles.css chrome-autohide-top/left 下非开发空间仍不给 #main 加 padding', () => {
  const blocks = ruleBlocks(read(STYLES));

  for (const cls of ['chrome-autohide-top', 'chrome-autohide-left']) {
    // 找出所有「chrome-autohide-* + #main + padding」的规则。
    const rules = blocks.filter(
      (b) =>
        b.selector.includes(cls) &&
        b.selector.includes('#main') &&
        (decl(b.body, 'padding-top') !== null || decl(b.body, 'padding') !== null)
    );
    assert(rules.length > 0, `styles.css 应存在 .${cls} 作用于 #main 的 padding 规则（开发空间浮出用）`);

    for (const rule of rules) {
      // 同一条规则里如果同时限定非开发空间，就必须是 0 !important。
      const constrained = SPACES.some((s) => targetsSpace(rule.selector, s));
      if (!constrained) continue; // 纯开发空间的浮出规则保持原样
      const pad =
        decl(rule.body, 'padding-top') !== null && rule.body.includes('padding-top')
          ? decl(rule.body, 'padding-top')
          : decl(rule.body, 'padding');
      assert(
        /^0\s*!important$/.test(pad || ''),
        `.${cls} 下的非开发空间 #main padding 必须是 0 !important，实际 ${pad}（${rule.selector}）`
      );
    }

    // 必须存在一条同时限定「非开发空间 + chrome-autohide-*」的 #main 归零规则，
    // 否则一旦顶栏自动收起开启，前面 L469-470 的 --seam 就会重新把缝补回来。
    const guard = rules.some((b) => {
      if (!SPACES.some((s) => targetsSpace(b.selector, s))) return false;
      const pad = decl(b.body, 'padding') || decl(b.body, 'padding-top');
      return /^0\s*!important$/.test(pad || '');
    });
    assert(guard, `.${cls} 下缺少非开发空间 #main 的 padding 归零守卫`);
  }

  // 开发空间的浮岛语义必须原样保留：基础 #main 仍有 --seam 内缩。
  const baseMain = blocks.find((b) => b.selector === '#main' && decl(b.body, 'padding'));
  assert(baseMain, 'styles.css 应保留基础 #main 的 padding 声明');
  assert(
    /var\(--seam/.test(decl(baseMain.body, 'padding')),
    '基础 #main 应继续使用 --seam 形成开发空间的浮岛缝隙'
  );
});

// ---------------------------------------------------------------------------
// 2. 所有 CSS 文件花括号配平
// ---------------------------------------------------------------------------
test('3. 所有 CSS 文件花括号配平', () => {
  for (const rel of ALL_CSS) {
    const { depth, min } = braceBalance(read(rel));
    assert.equal(min, 0, `${rel} 出现多余的 ` + '`}`' + `（提前闭合）`);
    assert.equal(depth, 0, `${rel} 花括号未配平，结尾深度 ${depth}`);
  }
});

test('4. styles.css 未被写坏（无 U+FFFD 坏字节 / 非空）', () => {
  const css = read(STYLES);
  assert(css.length > 1000, 'styles.css 内容不应为空');
  assert.equal(css.includes('\uFFFD'), false, 'styles.css 不应含 U+FFFD 坏字节');
});

// ---------------------------------------------------------------------------
// 3. 三个主题族：非开发空间不留外圈缝隙
// ---------------------------------------------------------------------------
for (const rel of THEMES) {
  const name = path.basename(rel);
  test(`5. ${name} 非开发空间 #main padding 归零`, () => {
    const blocks = ruleBlocks(read(rel));
    for (const space of SPACES) {
      const hit = blocks.some((b) => {
        if (!targetsSpace(b.selector, space)) return false;
        if (!b.selector.includes('#main')) return false;
        return /^0\s*!important$/.test(decl(b.body, 'padding') || '');
      });
      assert(hit, `${name} 缺少 ${space} 空间 #main { padding: 0 !important } 贴边覆盖`);
    }
  });

  test(`6. ${name} 非开发空间 #content 无外圈缩进与外圆角`, () => {
    const blocks = ruleBlocks(read(rel));
    const edgeProps = ['border-left', 'border-right', 'border-top', 'border-radius', 'margin'];
    for (const space of SPACES) {
      const hit = blocks.filter((b) => targetsSpace(b.selector, space) && b.selector.includes('#content'));
      assert(hit.length > 0, `${name} 缺少 ${space} 空间 #content 的贴边规则`);
      const merged = hit.map((b) => b.body).join(';');
      for (const prop of edgeProps) {
        const value = decl(merged, prop);
        assert(value !== null, `${name} 的 ${space} 空间 #content 缺少 ${prop} 归零声明`);
        assert(/^0\s*!important$/.test(value), `${name} 的 ${space} 空间 #content ${prop} 应为 0 !important，实际 ${value}`);
      }
    }
  });

  test(`7. ${name} 保留浏览器顶栏与状态栏的主题特色`, () => {
    const blocks = ruleBlocks(read(rel));
    // 贴边覆盖不得顺手把 #bw-htabs / .bw-htab.active / .browser-toolbar / #statusbar 拍平。
    for (const b of blocks) {
      if (!SPACES.some((s) => targetsSpace(b.selector, s))) continue;
      for (const keep of ['#bw-htabs', '.bw-htab', '.browser-toolbar', '#statusbar']) {
        assert(
          !b.selector.includes(keep),
          `${name} 的贴边覆盖不应命中主题特色元素 ${keep}（${b.selector}）`
        );
      }
    }
  });
}

// ---------------------------------------------------------------------------
// 4. 开发空间不受影响
// ---------------------------------------------------------------------------
test('8. 所有主题族与基础样式不为 dev / study / bookshelf 空间写 #main 贴边归零规则', () => {
  for (const rel of [STYLES, ...ALL_THEMES]) {
    const name = path.basename(rel);
    const blocks = ruleBlocks(read(rel));
    for (const islandSpace of ['dev', 'study', 'bookshelf']) {
      const flush = blocks.filter((b) => {
        if (!targetsSpace(b.selector, islandSpace)) return false;
        if (!b.selector.includes('#main')) return false;
        const pad = decl(b.body, 'padding');
        return /^0(?:\s*!important)?$/.test(pad || '');
      });
      assert.equal(flush.length, 0, `${name} 不应给 ${islandSpace} 空间写 #main 归零规则（会破坏浮岛布局）`);
    }
  }
  const rpBlocks = ruleBlocks(read('renderer/reader-plus.css'));
  for (const islandSpace of ['study', 'bookshelf']) {
    const mainRule = rpBlocks.find((b) =>
      b.selector === `body[data-app-space="${islandSpace}"] #main` && decl(b.body, 'padding')
    );
    assert(mainRule, `reader-plus.css 应定义 ${islandSpace} 空间 #main 的四周浮岛内边距`);
    assert(/var\(--seam/.test(decl(mainRule.body, 'padding')), `${islandSpace} 空间 #main 应使用 --seam 形成浮岛缝隙`);
  }
});

// ---------------------------------------------------------------------------
// 5. 非开发空间贴边模式下仍保留清晰的 1px 栏间与结构分割线
// ---------------------------------------------------------------------------
test('9. styles.css 非开发空间具备 1px 栏间分割线与居中拖拽热区', () => {
  const blocks = ruleBlocks(read(STYLES));
  const nonDevBlocks = blocks.filter((b) => SPACES.every((s) => targetsSpace(b.selector, s)));

  const aiPanelRule = nonDevBlocks.find((b) =>
    b.selector.endsWith('#ai-panel') && !b.selector.includes('data-workbench-layout') && !b.selector.includes('editor-collapsed')
  );
  assert(aiPanelRule, '非开发空间应有 #ai-panel 内侧分割线规则');
  assert.equal(decl(aiPanelRule.body, 'border-left'), '1px solid var(--ui-line)');

  const aiCenterRule = nonDevBlocks.find((b) =>
    b.selector.includes('data-workbench-layout="ai-center"') && b.selector.includes('#ai-panel')
  );
  assert(aiCenterRule, '非开发空间 ai-center/study-right 布局应切换 #ai-panel 至右侧分割线');
  assert.equal(decl(aiCenterRule.body, 'border-right'), '1px solid var(--ui-line)');

  const collapsedRule = nonDevBlocks.find((b) =>
    b.selector.includes('.editor-collapsed') && b.selector.includes('#ai-panel')
  );
  assert(collapsedRule, '非开发空间 editor-collapsed 时应去掉 #ai-panel 多余边框');
  assert.equal(decl(collapsedRule.body, 'border-left'), '0');
  assert.equal(decl(collapsedRule.body, 'border-right'), '0');

  const resizerRule = nonDevBlocks.find((b) =>
    b.selector.endsWith('#sidebar-resizer') && !b.selector.includes(':hover')
  );
  assert(resizerRule, '非开发空间应将 #sidebar-resizer 收窄为 1px 细线');
  assert.equal(decl(resizerRule.body, 'width'), '1px');
  assert.equal(decl(resizerRule.body, 'background'), 'var(--ui-line)');

  const aiResizeRule = nonDevBlocks.find((b) =>
    b.selector.endsWith('#ai-resize') && !b.selector.includes('data-workbench-layout')
  );
  assert(aiResizeRule, '非开发空间应将 #ai-resize 居中骑跨在 1px 分割线上');
  assert.equal(decl(aiResizeRule.body, 'left'), '-4px');
  assert.equal(decl(aiResizeRule.body, 'width'), '8px');
});

test('10. 折叠侧栏展开按钮声明 no-drag 且书架顶栏预留左内边距防遮挡', () => {
  const rpBlocks = ruleBlocks(read('renderer/reader-plus.css'));
  const styleBlocks = ruleBlocks(read(STYLES));

  const railExpandRule = rpBlocks.find((b) =>
    b.selector.includes('.study-rail-expand') && b.selector.includes('.rs-rail-expand') && !b.selector.includes('data-app-space')
  );
  assert(railExpandRule, 'reader-plus.css 应定义 .study-rail-expand / .rs-rail-expand 基础规则');
  assert.equal(decl(railExpandRule.body, '-webkit-app-region'), 'no-drag');

  const floatingExpandRule = rpBlocks.find((b) => b.selector === '.rs-floating-expand');
  assert(floatingExpandRule, 'reader-plus.css 应定义 .rs-floating-expand');
  assert.equal(decl(floatingExpandRule.body, '-webkit-app-region'), 'no-drag');
  assert(Number(decl(floatingExpandRule.body, 'z-index') || 0) >= 45, '.rs-floating-expand z-index 应 >= 45（压过 #bookshelf-main z-index:41）');

  const shelfPadRule = rpBlocks.find((b) =>
    b.selector.includes('[data-app-space="bookshelf"].sidebar-collapsed') && b.selector.includes('.shelf-header')
  );
  assert(shelfPadRule, 'reader-plus.css 应在书架侧栏折叠时给 .shelf-header 留出左内边距');
  const padLeft = parseFloat(decl(shelfPadRule.body, 'padding-left') || '0');
  assert(padLeft >= 48, `.shelf-header 折叠侧栏 padding-left 应 >= 48px，实际 ${padLeft}px`);

  const dragBlock = styleBlocks.find((b) => decl(b.body, '-webkit-app-region') === 'drag' && b.selector.includes('#bookshelf-main .shelf-header'));
  assert(dragBlock, 'styles.css 应定义非开发空间拖拽区规则');
  assert(
    dragBlock.selector.includes(':not(.sidebar-collapsed) #bookshelf-main .shelf-header')
      && dragBlock.selector.includes('.sidebar-collapsed #bookshelf-main .shelf-header .shelf-heading'),
    '折叠侧栏时 .shelf-header 拖拽区必须收窄至 .shelf-heading，避免压住左侧展开按钮'
  );
  assert(
    dragBlock.selector.includes(':not(.sidebar-collapsed) #tabbar')
      && dragBlock.selector.includes('.sidebar-collapsed #tabbar #tab-scroll'),
    '折叠侧栏时 #tabbar 拖拽区必须收窄至 #tab-scroll，避免压住左侧展开按钮'
  );

  const noDragBlock = styleBlocks.find((b) =>
    decl(b.body, '-webkit-app-region') === 'no-drag' && b.selector.includes('#bookshelf-main .shelf-header .shelf-actions')
  );
  assert(noDragBlock, 'styles.css 应包含非开发空间 no-drag 列表');
  for (const sel of ['.rs-rail-expand', '.study-rail-expand', '.shelf-settings-pop', '.rs-lib-menu']) {
    assert(noDragBlock.selector.includes(sel), `styles.css no-drag 列表应包含 ${sel}`);
  }
});

console.log(`\n${passed} 项全部通过`);
