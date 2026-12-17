// 文件类型图标统一（18 类语义 SVG）、明暗双主题对比度与去 Emoji 化验证
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const readRenderer = (f) => fs.readFileSync(path.join(root, 'renderer', f), 'utf8');

const CASES = [
  ['README.md', 'md'],
  ['config.json', 'json'],
  ['index.js', 'code'],
  ['styles.css', 'css'],
  ['index.html', 'html'],
  ['cover.png', 'img'],
  ['clip.mp4', 'video'],
  ['voice.mp3', 'audio'],
  ['table.csv', 'data'],
  ['pack.zip', 'zip'],
  ['app.apk', 'apk'],
  ['setup.exe', 'exe'],
  ['report.docx', 'doc'],
  ['spec.pdf', 'pdf'],
  ['deck.pptx', 'ppt'],
  ['memory.db', 'db'],
  ['novel.epub', 'book'],
  ['notes.txt', 'file'],
];

function parseRgb(color) {
  const m = String(color).match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}
function relLuminance([r, g, b]) {
  const c = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrastRatio(rgbA, rgbB) {
  const la = relLuminance(rgbA);
  const lb = relLuminance(rgbB);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

(async () => {
  const appJs = readRenderer('app.js');
  const viewerJs = readRenderer('viewer.js');
  const treeJs = readRenderer('tree.js');
  const toolStripJs = readRenderer('tool-strip.js');
  const stylesCss = readRenderer('styles.css');
  const docPathsJs = readRenderer('document-paths.js');
  const html = readRenderer('index.html');

  await test('App.ftIcon 输出 18 类语义类名 SVG 且不含硬编码内联样式', () => {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const w = dom.window;
    try {
      const ftBlock = appJs.match(/const FT_SVG = \{[\s\S]*?function dirIcon\(open\) \{[\s\S]*?\}/);
      assert.ok(ftBlock, 'app.js 应包含 FT_SVG / ftIcon / dirIcon 代码块');
      w.eval(ftBlock[0] + '\nwindow.__ftIcon = ftIcon;');
      const seenSvg = new Set();
      for (const [fileName, kind] of CASES) {
        const svg = w.__ftIcon(fileName);
        assert.match(svg, /^<svg\s/, fileName + ' 应返回 <svg>');
        assert.ok(svg.includes(`class="ic ft-ic ft-ic-${kind}"`), `${fileName} 应带有 ft-ic-${kind} 类: ${svg}`);
        assert.doesNotMatch(svg, /\sstyle=/i, `${fileName} 不应包含内联 style 属性: ${svg}`);
        assert.doesNotMatch(svg, /#e5c07b|#98c379|#7c9cf5|#e08fb0/i, `${fileName} 不应包含硬编码十六进制色`);
        seenSvg.add(svg);
      }
      assert.equal(seenSvg.size, 18, '18 类文件类型应各自生成独立图标');
      assert.equal(w.__ftIcon('README'), w.__ftIcon('notes.txt'), '无扩展名文件回退通用 file 图标');
      assert.equal(w.__ftIcon('dir.js/Makefile'), w.__ftIcon('notes.txt'), '父目录含点但文件无扩展名时不应误判扩展名');
    } finally {
      w.close();
    }
  });

  await test('Viewer.ftIcon 与 Tree.fileIcon 在有无 App.ftIcon 时均返回同源 18 类 SVG', async () => {
    // 1) 独立上下文（无 window.App.ftIcon）：Viewer 与 Tree 兜底函数各自覆盖全部 18 类且与 App 同源
    const appDom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    const appW = appDom.window;
    const ftBlock = appJs.match(/const FT_SVG = \{[\s\S]*?function dirIcon\(open\) \{[\s\S]*?\}/);
    appW.eval(ftBlock[0] + '\nwindow.__appFtIcon = ftIcon;');

    const viewerBlock = viewerJs.match(/const FT_IC = \{[\s\S]*?function ftIcon\(name\) \{[\s\S]*?\n  \}/);
    assert.ok(viewerBlock, 'viewer.js 应包含 FT_IC / ftIcon 定义');
    const viewerDom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    viewerDom.window.eval(viewerBlock[0] + '\nwindow.__viewerFtIcon = ftIcon;');

    const treeDom = new JSDOM('<!DOCTYPE html><body><div id="tree"></div><input id="tree-search"><div id="tree-search-clear"></div><div id="tree-open-count"></div></body>', {
      url: 'http://localhost',
      runScripts: 'outside-only',
    });
    treeDom.window.MI = { toast() {}, copyText() {} };
    treeDom.window.Modal = { stack: [] };
    treeDom.window.Viewer = { openTabs: [], activeTab: null, openFile: async () => {} };
    treeDom.window.myIDE = {
      fs: {
        readDir: async () => CASES.map(([name]) => ({ name, path: 'C:/proj/' + name, type: 'file', size: 128, mtime: 1000 })),
      },
    };
    treeDom.window.eval(docPathsJs);
    treeDom.window.eval(treeJs);

    try {
      await treeDom.window.Tree.setRoot('C:/proj');
      await new Promise((r) => setTimeout(r, 25));
      const normHtml = (markup) => {
        const box = treeDom.window.document.createElement('div');
        box.innerHTML = markup;
        return box.innerHTML.trim();
      };
      for (const [fileName, kind] of CASES) {
        const expected = appW.__appFtIcon(fileName);
        const viewerFallback = viewerDom.window.__viewerFtIcon(fileName);
        assert.equal(viewerFallback, expected, `Viewer 兜底图标应与 App.ftIcon 一致 (${fileName})`);
        assert.doesNotMatch(viewerFallback, /\sstyle=/i);

        const row = [...treeDom.window.document.querySelectorAll('.tree-row')]
          .find((r) => r.dataset.path === 'C:/proj/' + fileName);
        assert.ok(row, `无 App.ftIcon 时树行仍应渲染 ${fileName}`);
        const icHtml = row.querySelector('.ic-file').innerHTML.trim();
        assert.ok(icHtml.includes(`ft-ic-${kind}`), `Tree 兜底图标 ${fileName} 应含 ft-ic-${kind}: ${icHtml}`);
        assert.equal(icHtml, normHtml(expected), `Tree 兜底图标应与 App.ftIcon 同源 (${fileName})`);
      }
    } finally {
      appW.close();
      viewerDom.window.close();
      treeDom.window.close();
    }

    // 2) 完整委托路径：Viewer.ftIcon 优先委托 window.App.ftIcon
    const delegateDom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
    try {
      delegateDom.window.App = { ftIcon: (name) => `<svg class="ic ft-ic delegated" data-name="${name}"></svg>` };
      delegateDom.window.eval(viewerBlock[0] + '\nwindow.__viewerFtIcon = ftIcon;');
      assert.equal(delegateDom.window.__viewerFtIcon('spec.pdf'), '<svg class="ic ft-ic delegated" data-name="spec.pdf"></svg>');
    } finally {
      delegateDom.window.close();
    }
  });

  await test('styles.css 明暗双主题 .ft-ic-* 配色完整且浅色主题满足高对比度', () => {
    const dom = new JSDOM(html, { url: 'http://localhost', runScripts: 'outside-only' });
    const w = dom.window;
    const d = w.document;
    const st = d.createElement('style');
    st.textContent = stylesCss;
    d.head.appendChild(st);

    try {
      for (const [, kind] of CASES) {
        assert.match(stylesCss, new RegExp(`\\.ft-ic-${kind}\\s*\\{[^}]*color:`), `缺少深色 .ft-ic-${kind} 规则`);
        assert.match(stylesCss, new RegExp(`body\\.theme-light-family\\s+\\.ft-ic-${kind}\\s*\\{[^}]*color:`), `缺少浅色 body.theme-light-family .ft-ic-${kind} 规则`);
      }

      const container = d.createElement('div');
      d.body.appendChild(container);
      const els = CASES.map(([name, kind]) => {
        const el = d.createElement('span');
        el.className = `ic ft-ic ft-ic-${kind}`;
        el.dataset.name = name;
        el.dataset.kind = kind;
        container.appendChild(el);
        return el;
      });

      // 深色主题对比度校验（Codex / 默认暗面板）
      d.body.className = 'theme-codex';
      const darkBg = [22, 25, 26]; // #16191a
      const darkLuminance = new Map();
      for (const el of els) {
        const rgb = parseRgb(w.getComputedStyle(el).color);
        assert.ok(rgb, `深色下应能解析 .ft-ic-${el.dataset.kind} 颜色`);
        const ratio = contrastRatio(rgb, darkBg);
        assert.ok(ratio >= 4.5, `深色主题 .ft-ic-${el.dataset.kind} 对比度不足: ${ratio.toFixed(2)}`);
        darkLuminance.set(el.dataset.kind, relLuminance(rgb));
      }

      // 浅色主题对比度校验（WorkBuddy 白底 / 浅面板底）
      d.body.className = 'theme-workbuddy theme-light-family';
      const whiteBg = [255, 255, 255];
      const lightPanelBg = [245, 245, 245];
      for (const el of els) {
        const rgb = parseRgb(w.getComputedStyle(el).color);
        assert.ok(rgb, `浅色下应能解析 .ft-ic-${el.dataset.kind} 颜色`);
        const ratioWhite = contrastRatio(rgb, whiteBg);
        const ratioPanel = contrastRatio(rgb, lightPanelBg);
        assert.ok(ratioWhite >= 4.5 && ratioPanel >= 4.5,
          `浅色主题 .ft-ic-${el.dataset.kind} 对比度不足 (white=${ratioWhite.toFixed(2)}, panel=${ratioPanel.toFixed(2)})`);
        if (el.dataset.kind !== 'file') {
          assert.ok(relLuminance(rgb) < darkLuminance.get(el.dataset.kind),
            `浅色主题 .ft-ic-${el.dataset.kind} 应加深饱和，亮度应低于深色版本`);
        }
      }
    } finally {
      w.close();
    }
  });

  await test('.media-view.audio::before、tree.js 与 tool-strip.js 无残余系统 emoji', () => {
    const audioRule = stylesCss.match(/\.media-view\.audio::before\s*\{[\s\S]*?\}/);
    assert.ok(audioRule, 'styles.css 应包含 .media-view.audio::before 规则');
    assert.doesNotMatch(audioRule[0], /🎵/, '.media-view.audio::before 不得保留 🎵 emoji');
    assert.match(audioRule[0], /data:image\/svg\+xml/, '.media-view.audio::before 应使用 SVG data-URI');
    assert.match(audioRule[0], /var\(--accent\)|var\(--text-dim\)/, '.media-view.audio::before 应关联主题 CSS 变量');

    assert.doesNotMatch(treeJs, /[🎬🎵📝🌐🖼📊🗜📄]/, 'tree.js 不得残余文件类型系统 emoji');
    assert.doesNotMatch(toolStripJs, /[👁📌✨⌨⬅⬇↔↕]/, 'tool-strip.js 不得残余界面菜单 emoji');

    // 验证 tool-strip 菜单项使用 SVG 图标且中文文案无损
    const dom = new JSDOM(html, { url: 'https://tools.test', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    try {
      w.DocumentPaths = { key: (v) => v || null };
      w.Viewer = { openTabs: [], activeTab: null };
      w.App = { root: 'D:/proj', tool: 'project', showTool() {}, getTool() { return 'project'; } };
      w.MI = { toast() {} };
      w.Modal = { stack: [], show() {}, hide() {} };
      w.eval(readRenderer('shortcuts.js'));
      w.eval(readRenderer('settings.js'));
      w.eval(toolStripJs);
      w.ToolStrip.init();
      w.document.getElementById('tool-db').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
      const items = [...w.document.querySelectorAll('#ctx-menu .ctx-item')];
      assert.ok(items.length >= 3, '工具按钮右键菜单应正常渲染');
      for (const item of items) {
        assert.ok(item.querySelector('.ctx-item-ic svg.ic'), '工具条菜单项应使用一致的 SVG 图标');
        assert.doesNotMatch(item.textContent, /[👁📌✨⌨⬅⬇↔↕]/);
      }
    } finally {
      w.close();
    }
  });

  console.log(`文件类型图标统一与对比度验证 ${passed} 通过 / 0 失败`);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
