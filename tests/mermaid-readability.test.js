// tests/mermaid-readability.test.js —— Mermaid 主题调色板、缓存签名失效与宽图内联滚动单测
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

function parseHex(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  assert.ok(m, `应为标准 6 位十六进制颜色, got ${JSON.stringify(hex)}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relLum(hex) {
  const [r, g, b] = parseHex(hex).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(c1, c2) {
  const l1 = relLum(c1);
  const l2 = relLum(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function createEnv() {
  const html = read('renderer/index.html');
  const dom = new JSDOM(html, {
    url: 'https://mermaid-readability.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  w.myIDE = {
    log: { write() {} },
    clip: { copy: () => true },
    fs: { pickImage: async () => '' },
  };
  w.marked = {
    use() {},
    parse: (s) => `<pre><code class="language-mermaid">${String(s || '').replace(/^```mermaid\s*|\s*```$/g, '')}</code></pre>`,
    parseInline: (s) => String(s || ''),
  };
  w.eval(read('renderer/theme.js'));
  w.eval(read('renderer/plugin-loader.js'));
  return { dom, w, d };
}

const SKIN_FIXTURES = [
  {
    name: 'Codex（经典深灰）',
    isLight: false,
    tokens: {
      bg: '#1f2223', bgPanel: '#16191a', bgHover: '#24292b',
      text: '#d3d9d7', textBright: '#f1f4f2', textDim: '#9da8a7',
      borderMid: '#3d4446', accent: '#68bb78', green: '#83c78e', yellow: '#dbba73', red: '#e5898a', uiFontSize: '13px',
    },
  },
  {
    name: '反重力深色',
    isLight: false,
    tokens: {
      bg: '#17171a', bgPanel: '#101013', bgHover: '#1e1e20',
      text: '#d9d9dc', textBright: '#f3f3f4', textDim: '#96969b',
      borderMid: '#3b3b3f', accent: '#79adff', green: '#83c7a2', yellow: '#e3bb77', red: '#f08a95', uiFontSize: '13px',
    },
  },
  {
    name: '石墨（低饱和深灰自定义）',
    isLight: false,
    tokens: {
      bg: '#26292e', bgPanel: '#1d2024', bgHover: '#31353c',
      text: '#cfd5df', textBright: '#eef1f6', textDim: '#8d96a5',
      borderMid: '#4c5360', accent: '#94a3b8', green: '#74c69d', yellow: '#e0b86b', red: '#e57373', uiFontSize: '14px',
    },
  },
  {
    name: '赛博夜之城（亮黄强调色）',
    isLight: false,
    tokens: {
      bg: '#131926', bgPanel: '#0f131d', bgHover: '#212b40',
      text: '#c2cce0', textBright: '#f0f4ff', textDim: '#7987a3',
      borderMid: '#00f0ff', accent: '#fcee0a', green: '#3be898', yellow: '#fcee0a', red: '#ff2a6d', uiFontSize: '13px',
    },
  },
  {
    name: '绯红（暗红自定义）',
    isLight: false,
    tokens: {
      bg: '#281117', bgPanel: '#1e0c11', bgHover: '#391922',
      text: '#efd3da', textBright: '#fff0f3', textDim: '#b88b97',
      borderMid: '#6b3242', accent: '#fb7185', green: '#4ade80', yellow: '#fbbf24', red: '#f43f5e', uiFontSize: '13px',
    },
  },
  {
    name: 'WorkBuddy（极简纸白）',
    isLight: true,
    tokens: {
      bg: '#ffffff', bgPanel: '#f5f5f5', bgHover: '#ebebed',
      text: '#262626', textBright: '#111111', textDim: '#737373',
      borderMid: '#d4d4d8', accent: '#18181b', green: '#16a34a', yellow: '#ca8a04', red: '#dc2626', uiFontSize: '13px',
    },
  },
  {
    name: '暖纸（构成主义先锋红黑）',
    isLight: true,
    tokens: {
      bg: '#f5f3ed', bgPanel: '#eceae3', bgHover: '#e2dfd7',
      text: '#22211e', textBright: '#141413', textDim: '#5c5850',
      borderMid: '#5c5850', accent: '#d62424', green: '#246342', yellow: '#b57a09', red: '#d62424', uiFontSize: '13px',
    },
  },
  {
    name: '樱雾（柔粉浅色自定义）',
    isLight: true,
    tokens: {
      bg: '#fdf2f6', bgPanel: '#f8e6ed', bgHover: '#f3d9e3',
      text: '#472a36', textBright: '#29151e', textDim: '#7f5b69',
      borderMid: '#cfa9b8', accent: '#db2777', green: '#15803d', yellow: '#b45309', red: '#be123c', uiFontSize: '15px',
    },
  },
  {
    name: '掌机液晶绿（GameBoy）',
    isLight: true,
    tokens: {
      bg: '#cadc9f', bgPanel: '#b6c28b', bgHover: '#a5b876',
      text: '#163f16', textBright: '#0f380f', textDim: '#36572b',
      borderMid: '#36572b', accent: '#306230', green: '#1e5420', yellow: '#4d6616', red: '#7a261d', uiFontSize: '13px',
    },
  },
];

(async () => {
  await test('buildMermaidThemeVars：全部明暗与自定义皮肤均满足高对比度与子图/时序/ER规范', async () => {
    const { dom, w } = createEnv();
    try {
      const build = w.MI.MermaidLayout.buildThemeVars;
      assert.equal(typeof build, 'function', '应导出 MI.MermaidLayout.buildThemeVars');
      assert.equal(w.MI.buildMermaidThemeVars, build, '应同时挂在 MI.buildMermaidThemeVars');

      for (const skin of SKIN_FIXTURES) {
        const tv = build(skin.tokens, skin.isLight);
        assert.equal(tv.darkMode, !skin.isLight, `${skin.name} darkMode 应精确匹配`);

        // 所有派生色必须是干净 6 位 hex（防止 var()/color-mix()/rgba 破坏 Mermaid khroma 计算）
        for (const [k, v] of Object.entries(tv)) {
          if (typeof v === 'string' && (v.startsWith('#') || /color|bkg|border|fill|stroke|line|text|pie|scale|git|odd|even|alt/i.test(k))) {
            assert.match(v, /^#[0-9a-f]{6}$/i, `${skin.name} 的 ${k}=${v} 必须是标准 hex`);
          }
        }

        // 核心 WCAG 对比度检验
        assert.ok(contrastRatio(tv.primaryTextColor, tv.primaryColor) >= 4.5, `${skin.name} 节点文字/底色对比度不足`);
        assert.ok(contrastRatio(tv.textColor, tv.background) >= 4.5, `${skin.name} 主文/画布对比度不足`);
        assert.ok(contrastRatio(tv.titleColor, tv.clusterBkg) >= 4.5, `${skin.name} 子图标题/背景对比度不足`);
        assert.ok(contrastRatio(tv.lineColor, tv.background) >= 4.5, `${skin.name} 连线/画布对比度不足`);
        assert.ok(contrastRatio(tv.lineColor, tv.clusterBkg) >= 4.5, `${skin.name} 连线/子图对比度不足`);
        assert.ok(contrastRatio(tv.primaryBorderColor, tv.primaryColor) >= 2.2, `${skin.name} 节点边框清晰度不足`);
        assert.notEqual(tv.clusterBkg.toLowerCase(), tv.primaryColor.toLowerCase(), `${skin.name} 子图与节点背景必须有区分度`);
        assert.notEqual(tv.clusterBkg.toLowerCase(), tv.background.toLowerCase(), `${skin.name} 子图与卡片背景必须有区分度`);

        // 时序图 / 状态图 / ER 图关键对比度
        assert.ok(contrastRatio(tv.noteTextColor, tv.noteBkgColor) >= 4.5, `${skin.name} 时序 Note 文字对比度不足`);
        assert.ok(contrastRatio(tv.sequenceNumberColor, tv.signalColor) >= 4.5, `${skin.name} 时序序号与信号圆底对比度不足`);
        assert.notEqual(tv.stateLabelColor.toLowerCase(), tv.stateBkg.toLowerCase(), `${skin.name} stateLabelColor 不能与 stateBkg 同色`);
        assert.ok(contrastRatio(tv.stateLabelColor, tv.stateBkg) >= 4.5, `${skin.name} 状态图标签对比度不足`);
        assert.ok(contrastRatio(tv.primaryTextColor, tv.rowOdd) >= 4.5, `${skin.name} ER 奇数行文字对比度不足`);
        assert.ok(contrastRatio(tv.primaryTextColor, tv.rowEven) >= 4.5, `${skin.name} ER 偶数行文字对比度不足`);
        assert.notEqual(tv.rowOdd.toLowerCase(), tv.rowEven.toLowerCase(), `${skin.name} ER 奇偶行应可区分`);
        assert.ok(contrastRatio(tv.relationLabelColor, tv.relationLabelBackground) >= 4.5, `${skin.name} 关系标签对比度不足`);
      }

      // 支持 CSS 变量键名形式传参及字号随 --ui-font-size 联动
      const cssKeyVars = build({ '--bg': '#f6efe2', '--text': '#3a2e22', '--accent': '#b45309', '--ui-font-size': '16px' });
      assert.equal(cssKeyVars.darkMode, false, '未显式传 isLight 时应按浅底自动识别');
      assert.equal(cssKeyVars.fontSize, '17px', 'fontSize 应随 --ui-font-size 联动');
      assert.ok(contrastRatio(cssKeyVars.primaryTextColor, cssKeyVars.primaryColor) >= 4.5);
    } finally {
      dom.window.close();
    }
  });

  await test('readMermaidThemeTokens：从 getComputedStyle(documentElement) 与 body 覆写层读取实时 CSS 变量', async () => {
    const { dom, w, d } = createEnv();
    try {
      const origGcs = w.getComputedStyle;
      // 1) 模拟 getComputedStyle(document.documentElement) 返回实时 CSS 变量
      w.getComputedStyle = (el) => {
        if (el === d.documentElement) {
          return {
            getPropertyValue: (name) => ({
              '--bg': '#f6efe2',
              '--bg-panel': '#ece3d2',
              '--bg-hover': '#e2d7c2',
              '--text': '#3a2e22',
              '--text-bright': '#1f1810',
              '--text-dim': '#6e5e4d',
              '--border-mid': '#9c8c78',
              '--accent': '#b45309',
              '--green': '#2f7a4d',
              '--yellow': '#b45309',
              '--red': '#b91c1c',
              '--ui-font-size': '15px',
            }[name] || ''),
          };
        }
        return { getPropertyValue: () => '' };
      };
      const tokensFromRoot = w.MI.readMermaidThemeTokens();
      assert.equal(tokensFromRoot.bg, '#f6efe2');
      assert.equal(tokensFromRoot.accent, '#b45309');
      assert.equal(tokensFromRoot.uiFontSize, '15px');

      // 2) 还原原生 getComputedStyle，验证 body inline style 覆写生效
      w.getComputedStyle = origGcs;
      d.documentElement.style.setProperty('--bg', '#1f2223');
      d.documentElement.style.setProperty('--ui-font-size', '14px');
      d.body.style.setProperty('--bg', '#281117');
      d.body.style.setProperty('--accent', '#fb7185');
      const tokensFromCascade = w.MI.readMermaidThemeTokens();
      assert.equal(tokensFromCascade.bg, '#281117', 'body 覆写应优于 :root');
      assert.equal(tokensFromCascade.accent, '#fb7185');
      assert.equal(tokensFromCascade.uiFontSize, '14px', '继承自 documentElement 的 --ui-font-size 应被读取');
    } finally {
      dom.window.close();
    }
  });

  await test('缓存键与主题签名同步：切换任意皮肤立即失效缓存并用 theme: base 重绘', async () => {
    const { dom, w, d } = createEnv();
    try {
      const initCalls = [];
      let renderCount = 0;
      w.mermaid = {
        initialize(cfg) { initCalls.push(cfg); },
        async render(id, src) {
          renderCount++;
          return { svg: `<svg viewBox="0 0 240 80" data-render="${renderCount}"><rect width="240" height="80"/></svg>` };
        },
      };

      const code = 'flowchart TD\n  A-->B';
      // 1) 默认 Codex（深色）渲染一次
      w.Theme.set('codex');
      d.body.style.setProperty('--bg', '#1f2223');
      d.body.style.setProperty('--accent', '#68bb78');
      const sigCodex = w.MI.MermaidLayout.currentTheme();
      const svg1 = await w.MI.MermaidLayout.render(code, 'auto');
      assert.equal(renderCount, 1);
      assert.equal(initCalls.at(-1).theme, 'base', '必须使用 theme: base 初始化 Mermaid');
      assert.equal(initCalls.at(-1).themeVariables.darkMode, true);
      assert.ok(w.MI.MermaidLayout.getCached(code, 'auto') === svg1, '同主题下应命中缓存');

      // 再渲染同图应走缓存
      await w.MI.MermaidLayout.render(code, 'auto');
      assert.equal(renderCount, 1, '同皮肤重复渲染不应触发 mermaid.render');

      // 2) 切换到另一套深色皮肤（antigravity）：即使同为 dark，也必须立即失效缓存！
      w.Theme.set('antigravity');
      d.body.style.setProperty('--bg', '#17171a');
      d.body.style.setProperty('--accent', '#79adff');
      const sigAg = w.MI.MermaidLayout.currentTheme();
      assert.notEqual(sigAg, sigCodex, '两个不同深色皮肤的主题签名必须不同');
      assert.equal(w.MI.MermaidLayout.getCached(code, 'auto'), null, '切到另一深色皮肤时旧缓存必须立即失效');

      const svg2 = await w.MI.MermaidLayout.render(code, 'auto');
      assert.equal(renderCount, 2, '切换深色皮肤后应重新渲染');
      assert.notEqual(svg2, svg1);
      assert.equal(initCalls.at(-1).theme, 'base');

      // 3) 切换到浅色皮肤 workbuddy -> 再切到另一浅色皮肤 construct-red
      w.Theme.set('workbuddy');
      d.body.style.setProperty('--bg', '#ffffff');
      d.body.style.setProperty('--accent', '#18181b');
      assert.equal(w.MI.MermaidLayout.getCached(code, 'auto'), null);
      await w.MI.MermaidLayout.render(code, 'auto');
      assert.equal(renderCount, 3);
      assert.equal(initCalls.at(-1).themeVariables.darkMode, false);

      w.Theme.set('construct-red');
      d.body.style.setProperty('--bg', '#f5f3ed');
      d.body.style.setProperty('--accent', '#d62424');
      assert.equal(w.MI.MermaidLayout.getCached(code, 'auto'), null, '两个不同浅色皮肤间切换也必须立即失效缓存');
      await w.MI.MermaidLayout.render(code, 'auto');
      assert.equal(renderCount, 4);

      // 4) 同皮肤下微调 CSS 变量也应使缓存立即失效
      d.body.style.setProperty('--accent', '#9333ea');
      assert.equal(w.MI.MermaidLayout.getCached(code, 'auto'), null, '实时 CSS 变量变更必须失效缓存');
    } finally {
      dom.window.close();
    }
  });

  await test('Markdown 预览开图时切换同极性皮肤自动重绘', async () => {
    const { dom, w, d } = createEnv();
    try {
      let seq = 0;
      w.mermaid = {
        initialize() {},
        async render() {
          seq++;
          return { svg: `<svg viewBox="0 0 200 80" data-seq="${seq}"><rect width="200" height="80"/></svg>` };
        },
      };
      w.Theme.set('codex');
      const mdRenderer = w.MI.renderFor({ name: 'test.md' });
      const view = mdRenderer({ path: 'C:/test.md', content: '```mermaid\ngraph TD;A-->B;\n```' });
      d.body.appendChild(view);
      for (let i = 0; i < 15 && !view.querySelector('.mermaid-box svg'); i++) await tick();
      assert.equal(view.querySelector('.mermaid-box svg').getAttribute('data-seq'), '1');

      // 切换到另一套深色皮肤 antigravity -> 自动失效并触发重绘
      w.Theme.set('antigravity');
      for (let i = 0; i < 20 && view.querySelector('.mermaid-box svg')?.getAttribute('data-seq') !== '2'; i++) await tick();
      assert.equal(view.querySelector('.mermaid-box svg').getAttribute('data-seq'), '2', '切换同为深色的新皮肤后已挂载图应自动重绘');
    } finally {
      dom.window.close();
    }
  });

  await test('宽图内联滚动判定：阈值 < 0.68 触发 .mmd-wide-scroll 并兼容 .mmd-layout-lr 与全屏查看', async () => {
    const { dom, w, d } = createEnv();
    try {
      const evalWide = w.MI.MermaidLayout.evaluateWideScroll;
      assert.equal(typeof evalWide, 'function');

      // 1) 纯判定边界测试
      const narrow = evalWide({ naturalWidth: 600, containerWidth: 680 });
      assert.equal(narrow.wide, false);

      const boundary = evalWide({ naturalWidth: 1000, containerWidth: 680 }); // 680/1000 = 0.68
      assert.equal(boundary.wide, false, '刚好 0.68 不应强行加横向滚动');

      const wide = evalWide({ naturalWidth: 1050, containerWidth: 680 }); // ~0.648 < 0.68
      assert.equal(wide.wide, true, '缩放 < 0.68 应触发宽图横向滚动');
      assert.ok(wide.targetWidth > 680 && wide.targetWidth <= 1050, `targetWidth=${wide.targetWidth} 应介于容器宽与自然宽之间`);

      const veryWide = evalWide({ naturalWidth: 1800, containerWidth: 680 });
      assert.equal(veryWide.wide, true);
      assert.ok(veryWide.targetWidth >= Math.round(1800 * 0.85), '超宽图目标宽度应保证文字可读倍率');

      const zeroContainer = evalWide({ naturalWidth: 1800, containerWidth: 0 });
      assert.equal(zeroContainer.wide, false, '未完成布局(containerWidth=0)时不得误判');

      // 2) DOM 挂载与 .mmd-layout-lr / 全屏兼容
      const box = d.createElement('div');
      box.className = 'mermaid-box';
      Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => 680 });
      box.innerHTML = '<svg viewBox="0 0 1500 320" width="100%" style="max-width: 1500px;"><rect width="1500" height="320"/></svg>';
      d.body.appendChild(box);
      const svg = box.querySelector('svg');

      w.MI.attachMermaidFullscreen(box, svg, {
        code: 'flowchart LR\n  A-->B',
        mode: 'lr',
        onRenderMode() {},
      });
      assert.equal(box.classList.contains('mmd-layout-lr'), true, '应保留 mmd-layout-lr');
      assert.equal(box.classList.contains('mmd-wide-scroll'), true, '宽图应挂载 .mmd-wide-scroll');
      assert.ok(parseInt(box.style.getPropertyValue('--mmd-wide-w'), 10) > 680, '应设置可控最小显示宽度 --mmd-wide-w');
      const scrollHint = box.querySelector('.mmd-scroll-hint');
      assert.ok(scrollHint && scrollHint.textContent.includes('滚动'), '应挂载轻量横向滚动提示');

      // 点击打开全屏后，全屏副本不应被内联 minWidth 锁死
      box.click();
      const ov = d.querySelector('.svg-fullscreen');
      assert.ok(ov, '宽图依然可点击全屏查看');
      const fsSvg = ov.querySelector('.svg-fs-card svg');
      assert.equal(fsSvg.style.maxWidth, 'none');
      assert.equal(fsSvg.style.minWidth, '');
      ov.remove();

      // 重绘为窄图（例如切回竖排且宽度收窄至 420px）应自动撤销 .mmd-wide-scroll 与提示
      box.innerHTML = '<svg viewBox="0 0 420 260" width="100%" style="max-width: 420px;"><rect width="420" height="260"/></svg>';
      w.MI.attachMermaidFullscreen(box, box.querySelector('svg'), {
        code: 'flowchart TD\n  A-->B',
        mode: 'td-compact',
        onRenderMode() {},
      });
      assert.equal(box.classList.contains('mmd-layout-lr'), false);
      assert.equal(box.classList.contains('mmd-wide-scroll'), false, '窄图应撤销 .mmd-wide-scroll');
      assert.equal(box.style.getPropertyValue('--mmd-wide-w'), '');
      assert.equal(box.querySelector('.mmd-scroll-hint'), null, '窄图不应残留横向滚动提示');
    } finally {
      dom.window.close();
    }
  });

  await test('styles.css：点阵底噪降至 6% 且含宽图横向滚动样式规则', async () => {
    const css = read('renderer/styles.css');
    assert.ok(
      /\.mermaid-box,\s*\.cm-md-mermaid-card\s*\{[^}]*color-mix\(in srgb,\s*var\(--text\)\s*6%,\s*transparent\)/s.test(css),
      '.mermaid-box / .cm-md-mermaid-card 点阵透明度应降至 6%'
    );
    assert.ok(
      !/\.mermaid-box,\s*\.cm-md-mermaid-card\s*\{[^}]*11%/s.test(css),
      '.mermaid-box / .cm-md-mermaid-card 不应再保留 11% 点阵底噪'
    );
    assert.ok(/\.mermaid-box\.mmd-wide-scroll/.test(css), 'styles.css 应包含 .mmd-wide-scroll 规则');
    assert.ok(/\.mmd-scroll-hint/.test(css), 'styles.css 应包含 .mmd-scroll-hint 规则');
    assert.ok(/\.mermaid-box\.mmd-layout-lr\s*>\s*svg/.test(css), 'styles.css 应继续兼容 .mmd-layout-lr');
  });

  await test('错误抑制与临时节点清理：suppressErrorRendering 开启且报错不向 body 泄漏炸弹 SVG', async () => {
    const { dom, w, d } = createEnv();
    try {
      const initCalls = [];
      let lastId = '';
      w.mermaid = {
        initialize(cfg) { initCalls.push(cfg); },
        async render(id) {
          lastId = id;
          const wrap = d.createElement('div');
          wrap.id = 'd' + id;
          const svg = d.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('id', id);
          svg.setAttribute('aria-roledescription', 'error');
          const icon = d.createElementNS('http://www.w3.org/2000/svg', 'g');
          icon.setAttribute('class', 'error-icon');
          svg.appendChild(icon);
          wrap.appendChild(svg);
          d.body.appendChild(wrap);
          throw new Error('Syntax error in text');
        },
      };

      // 提前放置一个历史遗留的炸弹 SVG 节点验证兜底清理
      const orphan = d.createElement('div');
      orphan.id = 'dmmd-orphan123';
      orphan.innerHTML = '<svg aria-roledescription="error"><g class="error-icon"></g></svg>';
      d.body.appendChild(orphan);

      let rejected = null;
      try {
        await w.MI.MermaidLayout.render('flowchart TD\n  A-->', 'auto');
      } catch (e) {
        rejected = e;
      }

      assert.ok(rejected && /Syntax error/.test(String(rejected.message || rejected)), 'render 仍应 reject 把错误交给卡片处理');
      assert.equal(initCalls.at(-1)?.suppressErrorRendering, true, 'MI.MermaidLayout.ensureTheme 必须设置 suppressErrorRendering: true');
      assert.equal(d.getElementById('d' + lastId), null, '不得残留 #d<id> 临时容器');
      assert.equal(d.getElementById(lastId), null, '不得残留 #<id> 节点');
      assert.equal(d.getElementById('dmmd-orphan123'), null, '应兜底清理遗留的炸弹 SVG 孤儿容器');
      assert.equal(d.querySelector('svg[aria-roledescription="error"]'), null, 'document.body 不得残留 error SVG');

      const mdEditorSrc = read('renderer/md-editor.js');
      assert.match(mdEditorSrc, /suppressErrorRendering:\s*true/, 'md-editor.js 降级初始化也必须开启 suppressErrorRendering: true');
      assert.match(mdEditorSrc, /getElementById\('d'\s*\+\s*id\)/, 'md-editor.js 降级渲染也必须清理临时节点');
    } finally {
      dom.window.close();
    }
  });

  console.log(`\nALL PASSED (${passed}/${passed})`);
})().catch((e) => {
  console.error('FAIL:', e && e.stack ? e.stack : e);
  process.exit(1);
});
