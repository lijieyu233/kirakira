const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function checkBalancedBraces(css, label) {
  let depth = 0;
  let inComment = false;
  let inStr = '';
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    const next = css[i + 1];
    if (inComment) {
      if (ch === '*' && next === '/') { inComment = false; i++; }
      continue;
    }
    if (inStr) {
      if (ch === '\\') { i++; continue; }
      if (ch === inStr) inStr = '';
      continue;
    }
    if (ch === '/' && next === '*') { inComment = true; i++; continue; }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      assert.ok(depth >= 0, `${label} 出现多余的右花括号`);
    }
  }
  assert.equal(depth, 0, `${label} 花括号未闭合（余 ${depth}）`);
  assert.ok(!css.includes('\uFFFD'), `${label} 不应含 U+FFFD 编码损坏字符`);
}

test('base-controls.css：组合式搜索框/输入框与 QuickOpen 单层框守卫完整覆盖', () => {
  const css = read('renderer/themes/base-controls.css');
  const requiredInnerSelectors = [
    '.browser-url #bw-url',
    '.ph-search-box .ph-search-input',
    '.ql-search-wrap #ql-search',
    '.ai-input-box #ai-input',
    '.cd-card #commit-msg',
    '.cm-search-input-wrap :is(.cm-textfield, .cm-search-input, .cm-search-replace-input)',
    '.tr-src-box .tr-src',
    '.fl-path-bar input',
    '.git-ignore-dialog .ig-input-wrap input',
    '.bw-favs-panel-search input',
    '.bw-sb-filter .bw-sb-filter-input',
    '.be-search-bar #be-search-input',
    '.project-picker-search input',
    '.clip-limit input',
    '.remote-path-bar input',
  ];
  for (const sel of requiredInnerSelectors) {
    assert.ok(css.includes(sel), `base-controls.css 应包含组合框单层守卫：${sel}`);
  }
  assert.ok(css.includes('clip-path: none !important'), '组合框内层输入应清除强主题 clip-path');
  assert.ok(css.includes('background-image: none !important'), '组合框内层输入应清除强主题斜角渐变 background-image');
  assert.ok(css.includes('#qo-box #qo-input'), 'QuickOpen 顶部通栏输入应有防四边双框守卫');
  assert.ok(css.includes('#qo-box #qo-input:is(:focus, :focus-visible)'), 'QuickOpen 聚焦态仅保留底部强调条');
});

test('styles.css：翻译错误态、Git Compare 语义变量、键盘焦点环与长分支截断', () => {
  const css = read('renderer/styles.css');
  assert.match(css, /\.tr-dst\.tr-error\s*\{[^}]*color:\s*var\(--red/, '.tr-dst.tr-error 应使用 --red 语义变量');
  assert.doesNotMatch(css, /\.gl-cmp-summary\s*\{[^}]*rgba\(79,\s*156,\s*214/, '.gl-cmp-summary 不应硬编码蓝色 rgba');
  assert.doesNotMatch(css, /\.gl-cmp-sec-title\s*\{[^}]*rgba\(255,\s*255,\s*255/, '.gl-cmp-sec-title 不应硬编码仅暗色可见的白色分隔线');
  assert.match(css, /#toolbar\s+\.tb-btn[\s\S]*#tabs\s+\.tclose[\s\S]*#qo-box\s+\.qo-item[\s\S]*:focus-visible\s*\{[^}]*outline:\s*2px\s+solid\s+var\(--accent\)/, '核心工作区交互控件应具备一致的 :focus-visible 焦点环');
  assert.match(css, /#sb-branch\s*\{[^}]*max-width:\s*220px[^}]*overflow:\s*hidden/, '#sb-branch 应约束最大宽度与 min-width: 0');
  assert.match(css, /#sb-branch\s+\.sb-br-nm\s*\{[^}]*min-width:\s*0[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis/, '#sb-branch .sb-br-nm 应承担长分支名省略截断');
  assert.match(css, /#sb-branch\s+\.ic\s*\{[^}]*flex-shrink:\s*0/, '#sb-branch .ic 不可被挤压');
  assert.match(css, /#sb-branch\s+\.sb-chg\s*\{[^}]*flex-shrink:\s*0/, '#sb-branch .sb-chg 变更数不可被挤出裁切');
});

test('新 6 大动漫风格族同步覆盖 #btn-editor-collapse 激活高亮且所有核心 CSS 花括号配平', () => {
  const bright = read('renderer/themes/family-anime-bright.css');
  const edge = read('renderer/themes/family-anime-edge.css');
  for (const fam of ['style-sora', 'style-y2k', 'style-washi']) {
    assert.match(bright, new RegExp(`body\\.${fam}[^\\n]*#btn-editor-collapse`), `${fam} 应同步 #btn-editor-collapse 激活态`);
  }
  for (const fam of ['style-tactical', 'style-arcana', 'style-phantom']) {
    assert.match(edge, new RegExp(`body\\.${fam}[^\\n]*#btn-editor-collapse`), `${fam} 应同步 #btn-editor-collapse 激活态`);
  }
  for (const rel of [
    'renderer/styles.css',
    'renderer/themes/base-controls.css',
    'renderer/themes/family-anime-bright.css',
    'renderer/themes/family-anime-edge.css',
    'renderer/ai-approval.css',
    'renderer/project-hub.css',
    'renderer/quick-launch.css',
    'renderer/clipboard.css',
  ]) {
    checkBalancedBraces(read(rel), rel);
  }
});
