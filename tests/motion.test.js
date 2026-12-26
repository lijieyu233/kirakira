const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

function createFixture({ saved = {}, reducedMedia = false, withViewTransition = false } = {}) {
  const html = read('renderer/index.html');
  const dom = new JSDOM(html, {
    url: 'https://motion.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  for (const [k, v] of Object.entries(saved)) w.localStorage.setItem(k, v);

  w.matchMedia = (q) => ({
    matches: /prefers-reduced-motion:\s*reduce/.test(q) ? reducedMedia : false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  });

  w.myIDE = {
    clip: { copy: () => true },
    fs: { pickImage: async () => '' },
    plugins: { loadAll: async () => [], onChanged: () => {} },
    browser: { setToolKeys: async () => ({ ok: true }), onToolShortcut: () => {} },
  };
  w.DocumentPaths = { key: (v) => v || null };
  w.Viewer = {
    openTabs: [],
    activeTab: null,
    applyFontSize: () => {},
    getTabLineMode: () => 'wrap',
  };
  w.App = {
    root: 'D:/project',
    tool: 'project',
    showTool() {},
    getTool() { return this.tool; },
  };
  w.Modal = {
    stack: [],
    show(box) {
      const mask = d.getElementById('modal-mask');
      mask.classList.remove('hidden');
      box.classList.add('modal-panel');
      mask.appendChild(box);
      this.stack.push(box);
    },
    hide() {
      const top = this.stack.pop();
      top?.remove();
      if (!this.stack.length) d.getElementById('modal-mask').classList.add('hidden');
      top?.onModalHide?.();
    },
    confirm: async () => true,
    prompt: async () => null,
  };

  let vtCalls = 0;
  let animCalls = 0;
  if (withViewTransition) {
    d.startViewTransition = (cb) => {
      vtCalls++;
      cb();
      return { ready: Promise.resolve() };
    };
    d.documentElement.animate = () => {
      animCalls++;
      return {};
    };
  }

  for (const file of [
    'renderer/theme.js',
    'renderer/themes/theme-fx.js',
    'renderer/themes/fx-geometric.js',
    'renderer/themes/fx-artistic.js',
    'renderer/themes/fx-scifi.js',
    'renderer/plugin-loader.js',
    'renderer/shortcuts.js',
    'renderer/settings.js',
    'renderer/ai-settings-registry.js',
    'renderer/motion.js',
  ]) {
    w.eval(read(file));
  }

  return {
    w,
    d,
    getVtCalls: () => vtCalls,
    getAnimCalls: () => animCalls,
    close: () => w.close(),
  };
}

(async () => {
  await test('motion.css 包含完整 Motion Token、7 大家族联动与三档降级规则', async () => {
    const css = read('renderer/motion.css');
    assert(!css.startsWith('%TSD-Header'), '不应含绿盾密文头');
    assert(!css.includes('\uFFFD'), '不应含损坏字节');
    for (const token of [
      '--dur-instant',
      '--dur-fast',
      '--dur-normal',
      '--dur-slow',
      '--ease-out',
      '--ease-spring',
      '--motion-press-scale',
    ]) {
      assert(css.includes(token), '缺少变量 ' + token);
    }
    for (const styleCls of [
      'body.style-jelly',
      'body.style-pop',
      'body.style-pixel',
      'body.style-construct',
      'body.style-impress',
      'body.style-atom',
      'body.style-cyber',
    ]) {
      assert(css.includes(styleCls), '缺少风格联动 ' + styleCls);
    }
    assert(css.includes('body.motion-reduced'));
    assert(css.includes('body.motion-off'));
    assert(css.includes('@media (prefers-reduced-motion: reduce)'));
    assert(css.includes('::view-transition-new(root)'));

    const html = read('renderer/index.html');
    assert(html.indexOf('styles.css') < html.indexOf('motion.css'), 'motion.css 应在 styles.css 之后引入');
    assert(html.indexOf('app.js') < html.indexOf('motion.js'), 'motion.js 应在 app.js 之后引入');
  });

  await test('Motion 档位切换、非法值回退与系统减弱动效自动降级', async () => {
    const f1 = createFixture();
    try {
      const { w, d } = f1;
      assert.equal(w.Motion.getLevel(), 'standard');
      assert.equal(w.Motion.effectiveLevel(), 'standard');
      assert(d.body.classList.contains('motion-standard'));

      w.Motion.setLevel('reduced');
      assert.equal(w.localStorage.getItem('myide-motion'), 'reduced');
      assert(d.body.classList.contains('motion-reduced'));
      assert(!d.body.classList.contains('motion-standard'));

      w.Motion.setLevel('off');
      assert.equal(w.localStorage.getItem('myide-motion'), 'off');
      assert(d.body.classList.contains('motion-off'));

      w.Motion.setLevel('invalid-value');
      assert.equal(w.Motion.getLevel(), 'standard');
      assert(d.body.classList.contains('motion-standard'));

      await tick(60);
      assert(d.body.classList.contains('motion-ready'));
    } finally {
      f1.close();
    }

    const f2 = createFixture({ reducedMedia: true });
    try {
      assert.equal(f2.w.Motion.getLevel(), 'standard');
      assert.equal(f2.w.Motion.effectiveLevel(), 'reduced');
      assert(f2.d.body.classList.contains('motion-reduced'));
    } finally {
      f2.close();
    }
  });

  await test('SettingKeys 注册 motion.level 并支持校验读写', async () => {
    const f = createFixture();
    try {
      const { w } = f;
      const keys = w.SettingKeys.list('motion');
      assert.equal(keys.length, 1);
      assert.equal(keys[0].key, 'motion.level');
      const readRes = w.SettingKeys.readValues(['motion.level']);
      assert.equal(readRes['motion.level'].type, 'string');
      assert.equal(readRes['motion.level'].value, 'standard');

      const okRes = w.SettingKeys.writeValues({ 'motion.level': 'reduced' });
      assert.equal(okRes['motion.level'].value, 'reduced');
      assert.equal(w.Motion.getLevel(), 'reduced');

      assert.throws(
        () => w.SettingKeys.writeValues({ 'motion.level': 'turbo' }),
        /只能是/
      );
      assert.equal(w.Motion.getLevel(), 'reduced');
    } finally {
      f.close();
    }
  });

  await test('设置→外观自动注入动效分段卡片并支持交互切换', async () => {
    const f = createFixture();
    try {
      const { w, d } = f;
      w.Settings.open('font');
      await tick(20);
      const group = d.getElementById('set-motion-group');
      assert(group, '应自动注入 #set-motion-group');
      const opts = [...group.querySelectorAll('.mi-motion-opt[data-motion-level]')];
      assert.equal(opts.length, 3);
      assert.equal(opts[0].getAttribute('aria-checked'), 'true');

      opts[1].click();
      assert.equal(w.Motion.getLevel(), 'reduced');
      assert.equal(opts[1].getAttribute('aria-checked'), 'true');
      assert.equal(opts[0].getAttribute('aria-checked'), 'false');

      // 切到其他分类再切回外观，仍应存在且状态同步
      d.querySelector('.set-cat[data-cat="keys"]').click();
      await tick(20);
      assert(!d.getElementById('set-motion-group'));
      d.querySelector('.set-cat[data-cat="font"]').click();
      await tick(20);
      const group2 = d.getElementById('set-motion-group');
      assert(group2);
      assert.equal(
        group2.querySelector('.mi-motion-opt[data-motion-level="reduced"]').getAttribute('aria-checked'),
        'true'
      );
      w.Modal.hide();
    } finally {
      f.close();
    }
  });

  await test('活动栏滑动指示条不增子节点，拖拽分隔条正确切换 motion-resizing', async () => {
    const f = createFixture();
    try {
      const { w, d } = f;
      const strip = d.getElementById('tool-strip');
      const childCountBefore = strip.children.length;
      const activeBtn = d.getElementById('tool-project');
      activeBtn.classList.add('active');
      Object.defineProperty(activeBtn, 'offsetTop', { value: 44, configurable: true });
      Object.defineProperty(activeBtn, 'offsetHeight', { value: 36, configurable: true });

      w.Motion.syncToolIndicator();
      assert.equal(strip.children.length, childCountBefore, '绝不能向 #tool-strip 插入额外子元素');
      assert(strip.classList.contains('mi-ind-ready'));
      assert.equal(strip.style.getPropertyValue('--tool-ind-y'), '53px');
      assert.equal(strip.style.getPropertyValue('--tool-ind-h'), '18px');
      assert.equal(strip.style.getPropertyValue('--tool-ind-o'), '1');

      const resizer = d.getElementById('sidebar-resizer');
      resizer.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true }));
      assert(d.body.classList.contains('motion-resizing'));
      w.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true }));
      assert(!d.body.classList.contains('motion-resizing'));
    } finally {
      f.close();
    }
  });

  await test('Theme.set 支持 View Transition 并在 motion-off 时降级直切', async () => {
    const f = createFixture({ withViewTransition: true });
    try {
      const { w, d } = f;
      const btn = d.createElement('button');
      btn.className = 'theme-opt';
      btn.dataset.theme = 'antigravity';
      d.body.appendChild(btn);
      btn.dispatchEvent(new w.Event('pointerdown', { bubbles: true }));

      w.Theme.set('antigravity');
      await tick(10);
      assert.equal(w.Theme.current(), 'antigravity');
      assert.equal(f.getVtCalls(), 1);
      assert.equal(f.getAnimCalls(), 1);

      w.Motion.setLevel('off');
      w.Theme.set('codex');
      await tick(10);
      assert.equal(w.Theme.current(), 'codex');
      assert.equal(f.getVtCalls(), 1, 'motion-off 下应直接同步切主题，不触发 View Transition');

      // 内置浏览器显示网页时跳过 root View Transition，避免与原生 WebContentsView 交错闪烁
      w.Motion.setLevel('standard');
      const bwPanel = d.getElementById('browser-panel');
      const bwView = d.getElementById('browser-view');
      const bwEmpty = d.getElementById('browser-empty');
      bwPanel.classList.remove('hidden');
      bwView.classList.remove('hidden');
      if (bwEmpty) bwEmpty.classList.add('hidden');
      w.Theme.set('antigravity');
      await tick(10);
      assert.equal(w.Theme.current(), 'antigravity');
      assert.equal(f.getVtCalls(), 1, '内置浏览器显示网页时应直切主题，不触发 View Transition');
    } finally {
      f.close();
    }
  });

  await test('MI.toast 退场使用 .toast-out 并按档位清理 DOM', async () => {
    const f = createFixture();
    try {
      const { w, d } = f;
      w.Motion.setLevel('off');
      const wrap = d.getElementById('toast-wrap');
      const origSetTimeout = w.setTimeout;
      const delays = [];
      const cbs = [];
      w.setTimeout = (fn, ms) => {
        delays.push(ms);
        cbs.push(fn);
        return origSetTimeout(() => {}, 0);
      };
      const toast = w.MI.toast('测试通知', 'ok');
      assert(toast);
      assert.equal(wrap.children.length, 1);
      assert.deepEqual(delays, [2200, 2220]);
      cbs[0]();
      assert(toast.classList.contains('toast-out'));
      cbs[1]();
      assert.equal(wrap.children.length, 0);
    } finally {
      f.close();
    }
  });

  await test('Theme L1/L2/L3 风格浓度状态、持久化、自定义主题继承与双入口双向联动', async () => {
    const f = createFixture();
    try {
      const { w, d } = f;
      assert.equal(w.Theme.STYLE_LEVELS.length, 3);
      assert.equal(w.Theme.getStyleLevel(), 'l2', '默认风格浓度应为 l2');
      assert(d.body.classList.contains('style-level-l2'));
      assert.equal(d.body.dataset.styleLevel, 'l2');

      const events = [];
      const onEv = (e) => events.push(e.detail);
      w.addEventListener('myide:style-level-change', onEv);

      // 合法切换 + 持久化 + 非法值回退 l2
      assert.equal(w.Theme.setStyleLevel('l3'), 'l3');
      assert.equal(w.localStorage.getItem('myide-style-level'), 'l3');
      assert(d.body.classList.contains('style-level-l3'));
      assert(!d.body.classList.contains('style-level-l2'));
      assert.equal(d.body.dataset.styleLevel, 'l3');
      assert.equal(events.at(-1).level, 'l3');

      assert.equal(w.Theme.setStyleLevel('unknown-level'), 'l2');
      assert.equal(w.localStorage.getItem('myide-style-level'), 'l2');
      assert(d.body.classList.contains('style-level-l2'));

      // user:* 自定义主题继承基底 style-* 与全局 style-level-*
      w.Theme.set('cyber-nightcity');
      w.Theme.setStyleLevel('l3');
      const uid = w.Theme.addUserTheme('我的赛博主题');
      w.Theme.set('codex');
      assert(!d.body.classList.contains('style-cyber'));
      assert(!d.body.classList.contains('has-visual-style'));
      assert(d.body.classList.contains('style-level-l3'), '默认内置主题也保留全局浓度类');
      w.Theme.set('user:' + uid);
      assert(d.body.classList.contains('theme-cyber-nightcity'));
      assert(d.body.classList.contains('style-cyber'), '自定义主题应自动继承基底 style-cyber');
      assert(d.body.classList.contains('style-level-l3'), '自定义主题应保留全局 style-level-l3');
      assert.equal(d.body.dataset.styleLevel, 'l3');

      // 双入口双向同步：顶栏 #theme-menu + 设置页外观
      const trigger = d.getElementById('btn-theme');
      w.Theme.initPicker(trigger);
      w.Settings.open('font');
      await tick(20);
      const setGroup = d.getElementById('set-style-level-group');
      assert(setGroup, '设置页外观应渲染风格浓度分段控件');
      assert.equal(setGroup.querySelector('.set-style-level-opt[data-style-level="l3"]').getAttribute('aria-checked'), 'true');

      trigger.click();
      const menu = d.getElementById('theme-menu');
      assert(!menu.hidden, '顶栏主题菜单已打开');
      const l1Btn = menu.querySelector('.theme-level-btn[data-style-level="l1"]');
      assert(l1Btn, '顶栏菜单顶部应含 L1/L2/L3 浓度切控');
      l1Btn.click();
      assert(!menu.hidden, '切换风格浓度不应关闭顶栏主题菜单，便于实时预览');
      assert.equal(w.Theme.getStyleLevel(), 'l1');
      assert.equal(l1Btn.getAttribute('aria-pressed'), 'true');
      assert.equal(setGroup.querySelector('.set-style-level-opt[data-style-level="l1"]').getAttribute('aria-checked'), 'true', '顶栏切浓度应实时同步设置页');

      setGroup.querySelector('.set-style-level-opt[data-style-level="l3"]').click();
      assert.equal(w.Theme.getStyleLevel(), 'l3');
      assert.equal(menu.querySelector('.theme-level-btn[data-style-level="l3"]').getAttribute('aria-pressed'), 'true', '设置页切浓度应实时同步顶栏菜单');

      w.removeEventListener('myide:style-level-change', onEv);
      w.Modal.hide();
    } finally {
      f.close();
    }
  });

  await test('ThemeFX 在 L1/L2/motion-reduced/motion-off 下不激活，在 L3 标准动效下正确挂载与安全清理', async () => {
    const f1 = createFixture();
    try {
      const { w, d } = f1;
      let mounts = 0;
      let unmounts = 0;
      let timerFired = 0;
      let overlayEl = null;

      w.ThemeFX.register('style-cyber', {
        mount(ctx) {
          mounts++;
          overlayEl = ctx.spawnOverlayContainer('cyber-test');
          ctx.setTimeout(() => { timerFired++; }, 30);
        },
        unmount() {
          unmounts++;
        },
      });

      // 默认 codex + l2 不激活
      assert.equal(w.ThemeFX.isActive('style-cyber'), false);
      assert.equal(mounts, 0);

      // 切到 cyber-nightcity + l2（仍不激活）
      w.Theme.set('cyber-nightcity');
      w.Theme.setStyleLevel('l2');
      assert.equal(w.ThemeFX.isActive('style-cyber'), false);
      assert.equal(mounts, 0);

      // 切到 l1（仍不激活）
      w.Theme.setStyleLevel('l1');
      assert.equal(w.ThemeFX.isActive('style-cyber'), false);
      assert.equal(mounts, 0);

      // 切到 l3 + standard（应激活并挂载 overlay）
      w.Theme.setStyleLevel('l3');
      assert.equal(w.ThemeFX.isActive('style-cyber'), true);
      assert.equal(mounts, 1);
      assert(overlayEl && overlayEl.isConnected, '应创建固定透传 overlay 容器');
      assert.equal(overlayEl.style.pointerEvents, 'none');

      // 切到 motion-reduced → 自动卸载并清理 overlay 与定时器
      w.Motion.setLevel('reduced');
      assert.equal(w.ThemeFX.isActive('style-cyber'), false);
      assert.equal(unmounts, 1);
      assert(!overlayEl.isConnected, '卸载后应自动清理 overlay DOM');

      // 切到 motion-off 仍不激活
      w.Motion.setLevel('off');
      assert.equal(w.ThemeFX.isActive('style-cyber'), false);
      assert.equal(mounts, 1);

      // 恢复 standard → 重新激活
      w.Motion.setLevel('standard');
      assert.equal(w.ThemeFX.isActive('style-cyber'), true);
      assert.equal(mounts, 2);

      // 切换主题为 codex → 自动卸载
      w.Theme.set('codex');
      assert.equal(w.ThemeFX.isActive('style-cyber'), false);
      assert.equal(unmounts, 2);

      // 验证 isInsideEditor 保护编辑器正文不触发特效
      const cm = d.createElement('div');
      cm.className = 'cm-editor';
      const inner = d.createElement('span');
      cm.appendChild(inner);
      d.body.appendChild(cm);
      assert.equal(w.ThemeFX.isInsideEditor(inner), true);
      assert.equal(w.ThemeFX.isInsideEditor(d.getElementById('toolbar')), false);

      await tick(45);
      assert.equal(timerFired, 0, '卸载时应清理未触发的定时器，无泄露');
    } finally {
      f1.close();
    }

    // 系统 prefers-reduced-motion: reduce 下即使 L3 也严禁激活
    const f2 = createFixture({ reducedMedia: true });
    try {
      let mounts = 0;
      f2.w.Theme.set('cyber-nightcity');
      f2.w.Theme.setStyleLevel('l3');
      f2.w.ThemeFX.register('style-cyber', { mount() { mounts++; } });
      assert.equal(f2.w.ThemeFX.isActive('style-cyber'), false);
      assert.equal(mounts, 0);
    } finally {
      f2.close();
    }
  });

  await test('模块化主题文件加载顺序与浅色色板校准契约检查', async () => {
    const html = read('renderer/index.html');
    const orderCss = [
      'styles.css',
      'motion.css',
      'themes/base-controls.css',
    ];
    for (let i = 1; i < orderCss.length; i++) {
      assert(html.indexOf(orderCss[i - 1]) < html.indexOf(orderCss[i]), `${orderCss[i]} 应在 ${orderCss[i - 1]} 之后引入`);
    }
    const themeSrc = read('renderer/theme.js');
    assert(themeSrc.includes("themes/family-geometric.css") && themeSrc.includes("themes/family-artistic.css") && themeSrc.includes("themes/family-scifi.css"), 'theme.js 应登记三大主题族 CSS 按需加载映射');
    assert(themeSrc.includes("link[rel=\"stylesheet\"][href=\"themes/base-controls.css\"]"), 'theme.js 应在 themes/base-controls.css 之后插入按需主题族 CSS');
    const orderJs = [
      'theme.js',
      'themes/theme-fx.js',
      'themes/fx-geometric.js',
      'themes/fx-artistic.js',
      'themes/fx-scifi.js',
    ];
    for (let i = 1; i < orderJs.length; i++) {
      assert(html.indexOf(orderJs[i - 1]) < html.indexOf(orderJs[i]), `${orderJs[i]} 应在 ${orderJs[i - 1]} 之后引入`);
    }
    const palettesCss = read('renderer/themes/palettes.css');
    const soraDayBlock = (palettesCss.match(/body\.theme-sora-day\s*\{[^}]*\}/) || [''])[0];
    assert(soraDayBlock.includes('--ui-slider-track: #d8e9fb'), 'sora-day 应补齐 --ui-slider-track: #d8e9fb');
    const baseCss = read('renderer/themes/base-controls.css');
    assert(!/body\[class\*=["']style-["']\]/.test(baseCss), '禁止宽泛匹配 body[class*="style-"] 以免误伤挂有 style-level-* 的默认内置主题');
  });

  console.log(`ALL ${passed} motion tests passed`);
})().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
