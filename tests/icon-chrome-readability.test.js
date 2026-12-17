const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

(async () => {
  const html = read('renderer/index.html');
  const css = read('renderer/styles.css');
  const iconsSrc = read('renderer/icons.js');

  await test('常态对比度抬升与图钉按钮权重拉平（取消 #tool-strip 0.65 双重降暗）', async () => {
    assert(!/#tool-strip\s+\.tool-btn\s+svg\.ic\s*\{[^}]*opacity:\s*\.65/.test(css),
      '不得保留 #tool-strip .tool-btn svg.ic 的 opacity: .65 双重降暗');
    const stripSvgRule = (css.match(/#tool-strip\s+\.tool-btn\s+svg\.ic\s*\{[^}]*\}/) || [''])[0];
    assert(stripSvgRule.includes('opacity: 1'), '#tool-strip .tool-btn svg.ic 常态应保持 opacity: 1');

    const bottomSvgRule = (css.match(/#tool-strip-bottom\s+\.tool-btn\s+svg\.ic\s*\{[^}]*\}/) || [''])[0];
    assert(bottomSvgRule.includes('opacity: 1'), '#tool-strip-bottom .tool-btn svg.ic 常态应保持 opacity: 1');

    const pinRule = (css.match(/\.tool-pin-btn\s*\{[^}]*\}/) || [''])[0];
    assert(pinRule.includes('border: 1px solid transparent'), '.tool-pin-btn 未激活态边框应透明通透');
    assert(pinRule.includes('background: color-mix(in srgb, var(--text) 0%, transparent)'),
      '.tool-pin-btn 未激活态背景应弱化至透明并与 test:tool-strip 兼容');
    assert(!/box-shadow\s*:/.test(pinRule), '.tool-pin-btn 未激活态不应带内高光框阴影');

    const topPinRule = (css.match(/#btn-toolbar-autohide\.chrome-pin-btn\s*\{[^}]*\}/) || [''])[0];
    assert(topPinRule.includes('background: transparent') && topPinRule.includes('border: 1px solid transparent'),
      '#btn-toolbar-autohide 未激活态应与顶栏相邻幽灵按钮同权通透');

    const pinActiveRule = (css.match(/\.chrome-pin-btn\.active\s*\{[^}]*\}/) || [''])[0];
    assert(pinActiveRule.includes('background: var(--accent)') && pinActiveRule.includes('color: var(--on-accent)'),
      '.chrome-pin-btn.active 应以强调色高对比度突出');

    const disabledRule = (css.match(/#toolbar\s*>\s*\.tb-btn:disabled\s*\{[^}]*\}/) || [''])[0];
    const disabledOpacity = parseFloat((disabledRule.match(/opacity:\s*([0-9.]+)/) || ['', '0'])[1]);
    assert(disabledOpacity >= 0.42 && disabledOpacity <= 0.6,
      '#toolbar > .tb-btn:disabled 透明度应在 0.42-0.60 之间保证可辨且区隔可用态，实际: ' + disabledOpacity);
  });

  await test('图标尺寸与 stroke-width 接入 --ui-font-size 温和响应式 clamp/em 缩放', async () => {
    const icRule = (css.match(/(?:^|\n)svg\.ic\s*\{[^}]*\}/) || [''])[0];
    assert(icRule.includes('clamp(') && icRule.includes('--ui-font-size'), 'svg.ic 宽高应基于 clamp 与 --ui-font-size');
    assert(/stroke-width:\s*clamp\([^;]*--ui-font-size/.test(icRule), 'svg.ic stroke-width 应随 --ui-font-size 温和缩放');

    const tbIcRule = (css.match(/\.tb-btn\.tb-ic\s*\{[^}]*\}/) || [''])[0];
    assert(/width:\s*clamp\([^;]*em/.test(tbIcRule) && /height:\s*clamp\([^;]*em/.test(tbIcRule),
      '.tb-btn.tb-ic 尺寸应使用 clamp + em 跟随顶栏字号');

    const tbSvgRule = (css.match(/\.tb-btn\s+svg\.ic\s*\{[^}]*\}/) || [''])[0];
    assert(/width:\s*clamp\([^;]*em/.test(tbSvgRule) && /height:\s*clamp\([^;]*em/.test(tbSvgRule),
      '.tb-btn svg.ic 尺寸应使用 clamp + em');

    const toolBtnRule = (css.match(/(?:^|\n)\.tool-btn\s*\{[^}]*\}/) || [''])[0];
    assert(toolBtnRule.includes('clamp(') && toolBtnRule.includes('--ui-font-size'),
      '.tool-btn 高度与基准字号应随 --ui-font-size 温和缩放');

    const stripSvgRule = (css.match(/#tool-strip\s+\.tool-btn\s+svg\.ic\s*\{[^}]*\}/) || [''])[0];
    assert(/width:\s*clamp\([^;]*em/.test(stripSvgRule) && /height:\s*clamp\([^;]*em/.test(stripSvgRule),
      '#tool-strip .tool-btn svg.ic 应使用 clamp + em 缩放');
  });

  await test('核心导航与工具栏 16×16 线框图标重绘且无撞脸/糊成一团旧形状', async () => {
    const dom = new JSDOM(html, { url: 'https://icons.test', runScripts: 'outside-only' });
    const d = dom.window.document;
    try {
      const targetIds = [
        'navigation-back', 'navigation-forward', 'btn-editor-collapse', 'btn-settings',
        'tool-sidebar', 'tool-project', 'tool-outline', 'tool-git', 'tool-launch',
        'tool-quick-launch', 'tool-log', 'rs-act-outline', 'ai-cfg',
      ];
      for (const id of targetIds) {
        const el = d.getElementById(id);
        assert(el, '缺少元素 #' + id);
        const svg = el.querySelector('svg.ic');
        assert(svg, '#' + id + ' 必须包含 svg.ic');
        assert.equal(svg.getAttribute('viewBox'), '0 0 16 16', '#' + id + ' 必须保持 16×16 viewBox');
      }

      // 导航返回/前进与侧栏收起按钮不再撞脸
      const navBackSvg = norm(d.getElementById('navigation-back').innerHTML);
      const navFwdSvg = norm(d.getElementById('navigation-forward').innerHTML);
      const sidebarSvg = norm(d.getElementById('tool-sidebar').innerHTML);
      assert.notEqual(navBackSvg, sidebarSvg, '#navigation-back 不得与 #tool-sidebar 共用同一路径');
      assert.notEqual(navBackSvg, navFwdSvg, '#navigation-back 与 #navigation-forward 方向应不同');

      // #btn-editor-collapse 去掉 7 段双折线，改为侧栏+单箭头清晰剪影
      const collapseHtml = norm(d.getElementById('btn-editor-collapse').innerHTML);
      assert(!collapseHtml.includes('M5.5 3v10M10.5 3v10'), '#btn-editor-collapse 不得残留 7 段挤压旧路径');
      assert.equal(d.getElementById('btn-editor-collapse').dataset.collapseIcon, 'in');

      // #tool-project 为经典文件夹，不再是双页复制矩形
      const projectSvg = norm(d.getElementById('tool-project').innerHTML);
      assert(!/<rect\b/.test(projectSvg), '#tool-project 应为单一经典文件夹轮廓，不得残留双页 rect');
      assert(/<path\b/.test(projectSvg), '#tool-project 应包含文件夹路径');

      // #tool-outline 与 #rs-act-outline 为一致的带缩进大纲结构，不再是三条等起汉堡线
      const outlineSvg = norm(d.getElementById('tool-outline').innerHTML);
      const rsOutlineSvg = norm(d.getElementById('rs-act-outline').innerHTML);
      assert.equal(outlineSvg, rsOutlineSvg, '#tool-outline 与 #rs-act-outline 应保持一致大纲图标');
      assert(!outlineSvg.includes('M2.8 4.2h10.4M2.8 8h10.4'), '#tool-outline 不得残留汉堡菜单旧路径');

      // #tool-launch 明显区别于 #tool-study（方框播放）与 #tool-remote（带底座显示器）
      const launchSvg = norm(d.getElementById('tool-launch').innerHTML);
      const studySvg = norm(d.getElementById('tool-study').innerHTML);
      const remoteSvg = norm(d.getElementById('tool-remote').innerHTML);
      assert.notEqual(launchSvg, studySvg);
      assert.notEqual(launchSvg, remoteSvg);
      assert(!launchSvg.includes('M4.2 3.2l7 4.8-7 4.8z'), '#tool-launch 不得使用旧的孤立三角播放图标');

      // #tool-quick-launch 改为干净 2×2 圆角四宫格（不再是 9 个 2.4px 小点）
      const qlRects = [...d.querySelectorAll('#tool-quick-launch rect')];
      assert.equal(qlRects.length, 4, '#tool-quick-launch 应为 4 个圆角方块（2×2 四宫格）');
      for (const r of qlRects) {
        assert(parseFloat(r.getAttribute('width')) >= 4, '四宫格单个方块宽度应 ≥4');
        assert(parseFloat(r.getAttribute('height')) >= 4, '四宫格单个方块高度应 ≥4');
      }

      // #tool-log 清晰时间线节点图，明确区别于 #tool-git 与旧孤立竖线
      const logSvg = norm(d.getElementById('tool-log').innerHTML);
      const gitSvg = norm(d.getElementById('tool-git').innerHTML);
      assert.notEqual(logSvg, gitSvg, '#tool-log 必须区别于 #tool-git');
      assert(!logSvg.includes('M8 1.6v3.8M8 10.6v3.8'), '#tool-log 不得残留旧竖线孤圆图标');
      assert(d.querySelectorAll('#tool-log circle').length >= 2, '#tool-log 应包含多节点时间线');

      // #btn-settings 与 #ai-cfg 语义清楚且统一（不再是 #ai-cfg 太阳辐射线）
      const settingsSvg = norm(d.getElementById('btn-settings').innerHTML);
      const aiCfgSvg = norm(d.getElementById('ai-cfg').innerHTML);
      assert.equal(settingsSvg, aiCfgSvg, '#btn-settings 与 #ai-cfg 应采用统一清晰的配置/设置图标');
      assert(!aiCfgSvg.includes('M8 2v1.4M8 12.6V14'), '#ai-cfg 不得残留旧太阳辐射线图标');
    } finally {
      dom.window.close();
    }
  });

  await test('icons.js 保持兼容导出并可在 DOM 下防止 #btn-editor-collapse 回退旧图标', async () => {
    const dom = new JSDOM(html, { url: 'https://icons-sync.test', runScripts: 'outside-only' });
    const w = dom.window;
    const d = w.document;
    try {
      w.eval(iconsSrc);
      const Icons = w.Icons;
      assert(Icons && typeof Icons === 'object');
      for (const k of ['expandAll', 'collapseAll', 'foldOpen', 'foldClose', 'editorCollapse', 'editorExpand']) {
        assert.equal(typeof Icons[k], 'string', 'Icons 应导出 ' + k);
        assert(/^<svg class="ic" viewBox="0 0 16 16"/.test(Icons[k]), k + ' 应符合 svg.ic 规范');
      }
      assert.notEqual(Icons.expandAll, Icons.collapseAll);
      assert.notEqual(Icons.editorCollapse, Icons.editorExpand);

      // 与项目树静态 SVG 保持一致
      const parseNorm = (s) => { const t = d.createElement('template'); t.innerHTML = s; return norm(t.innerHTML); };
      assert.equal(norm(d.getElementById('tree-expand').innerHTML), parseNorm(Icons.expandAll));
      assert.equal(norm(d.getElementById('tree-collapse').innerHTML), parseNorm(Icons.collapseAll));

      // 模拟 app.js 写入旧 SVG 后，icons.js 的 DOM 同步机制自动修正为新版剪影
      const btn = d.getElementById('btn-editor-collapse');
      const legacyOut = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.2"/><path d="M5.5 3v10M10.5 3v10M7.8 6.6 6.6 8l1.2 1.4M8.2 6.6 9.4 8l-1.2 1.4"/></svg>';
      btn.dataset.collapseIcon = 'out';
      btn.setAttribute('aria-expanded', 'false');
      btn.innerHTML = legacyOut;
      await new Promise((r) => setTimeout(r, 10));
      assert(!btn.innerHTML.includes('M5.5 3v10'), '展开态切换后不应回退为旧 7 段路径');
      assert(btn.innerHTML.includes('M5.6 2.8v10.4M7.8 8h3.8'), '收起编辑区后应同步为 Icons.editorExpand 路径');

      btn.dataset.collapseIcon = 'in';
      btn.setAttribute('aria-expanded', 'true');
      btn.innerHTML = legacyOut;
      await new Promise((r) => setTimeout(r, 10));
      assert(btn.innerHTML.includes('M5.6 2.8v10.4M11.6 8H7.8'), '恢复编辑区后应同步为 Icons.editorCollapse 路径');
    } finally {
      dom.window.close();
    }
  });

  await test('foldOpen / foldClose 成对方向清晰且导出完整', async () => {
    const icons = require(path.join(root, 'renderer', 'icons.js'));
    assert.notEqual(icons.foldOpen, icons.foldClose, '单层展开与收起方向不得相同');
    assert(/^<svg class="ic" viewBox="0 0 16 16"/.test(icons.foldOpen));
    assert(/^<svg class="ic" viewBox="0 0 16 16"/.test(icons.foldClose));
  });

  console.log(`图标与壳层可读性 ${passed} 通过 / 0 失败`);
})().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
