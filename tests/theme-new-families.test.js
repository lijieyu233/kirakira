// tests/theme-new-families.test.js —— 6 大新视觉风格 / 14 套子主题 + 8 套旧主题下架的专项契约单测
// 纯 Node + jsdom 单进程直跑（不启动 Electron、不使用 child_process）
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

function makeDom(html = '<!doctype html><html><head></head><body></body></html>') {
  return new JSDOM(html, { url: 'https://theme-families.test', runScripts: 'outside-only', pretendToBeVisual: true });
}

// 已下架的 8 套旧主题（必须彻底不存在，且 set() 安全回退 codex）
const REMOVED = [
  'workbuddy', 'jelly-light', 'jelly-dark', 'impress-monet',
  'impress-starry', 'pixel-gameboy', 'atom-googie', 'atom-vault',
];
// 本轮新增的 6 大风格 / 14 套子主题 → 风格类 + 是否浅色
const NEW_THEMES = {
  'tactical-light':  { style: 'style-tactical', light: true },
  'tactical-dark':   { style: 'style-tactical', light: false },
  'tactical-arctic': { style: 'style-tactical', light: true },
  'arcana-dark':     { style: 'style-arcana',   light: false },
  'arcana-light':    { style: 'style-arcana',   light: true },
  'sora-day':        { style: 'style-sora',     light: true },
  'sora-dusk':       { style: 'style-sora',     light: true },
  'sora-night':      { style: 'style-sora',     light: false },
  'phantom-dark':    { style: 'style-phantom',  light: false },
  'phantom-light':   { style: 'style-phantom',  light: true },
  'y2k-miku':        { style: 'style-y2k',      light: true },
  'y2k-sakura':      { style: 'style-y2k',      light: true },
  'washi-light':     { style: 'style-washi',    light: true },
  'washi-dark':      { style: 'style-washi',    light: false },
};

(async () => {
  await test('1. Theme.ORDER 恰好 29 套、8 套旧主题不存在、14 套新主题极性全对', async () => {
    const dom = makeDom();
    const w = dom.window;
    try {
      w.eval(read('renderer/theme.js'));
      const order = [...w.Theme.ORDER];
      assert.equal(order.length, 29, 'ORDER 应恰好 29 套，实有 ' + order.length + '：' + order.join(','));
      assert.equal(new Set(order).size, 29, 'ORDER 不应有重复项');
      for (const dead of REMOVED) {
        assert.equal(order.includes(dead), false, 'ORDER 不应再含已删主题 ' + dead);
        assert.equal(w.Theme.NAMES[dead], undefined, 'NAMES 不应再含已删主题 ' + dead);
      }
      // 浅色 15 / 深色 14
      const light = order.filter((id) => w.Theme.isLightBase(id));
      assert.equal(light.length, 15, '浅色主题应 15 套，实有 ' + light.length + '：' + light.join(','));
      assert.equal(29 - light.length, 14, '深色主题应 14 套');
      // 14 套新主题：存在 + 极性 100% 准确
      for (const [id, expect] of Object.entries(NEW_THEMES)) {
        assert.ok(order.includes(id), '新主题 ' + id + ' 应在 ORDER 中');
        assert.equal(w.Theme.isLightBase(id), expect.light,
          id + ' 的浅色极性应为 ' + expect.light + '，实际 ' + w.Theme.isLightBase(id));
      }
    } finally { w.close(); }
  });

  await test('2. Theme.set 后 STYLE_CLS / theme-light-family / isLight 与 14 套新主题映射 100% 一致', async () => {
    const dom = makeDom();
    const w = dom.window, d = w.document;
    try {
      w.eval(read('renderer/theme.js'));
      for (const [id, expect] of Object.entries(NEW_THEMES)) {
        w.Theme.set(id);
        assert.equal(w.Theme.current(), id, 'set(' + id + ') 应生效');
        assert.ok(d.body.classList.contains('theme-' + id), id + ' 应挂 theme-* 类');
        assert.ok(d.body.classList.contains(expect.style),
          id + ' 应挂 ' + expect.style + '，实际 ' + d.body.className);
        assert.equal(d.body.classList.contains('theme-light-family'), expect.light,
          id + ' 的 theme-light-family 应为 ' + expect.light);
        assert.equal(w.Theme.isLight(), expect.light, id + ' 的 Theme.isLight() 应为 ' + expect.light);
        // 12 个风格类里只能有当前家族那一个，切主题不能残留上一个家族
        const styleCls = [...d.body.classList].filter((c) => c.startsWith('style-') && !c.startsWith('style-level-'));
        assert.deepEqual(styleCls, [expect.style], id + ' 不应残留其他风格类，实际 ' + styleCls.join(','));
        assert.ok(d.body.classList.contains('has-visual-style'), id + ' 应带 has-visual-style');
      }
    } finally { w.close(); }
  });

  await test('3. Theme.GROUPS 13 组且覆盖全部 29 套，无重复无遗漏', async () => {
    const dom = makeDom();
    const w = dom.window;
    try {
      w.eval(read('renderer/theme.js'));
      const groups = w.Theme.GROUPS;
      assert.equal(Array.isArray(groups), true, 'GROUPS 应为数组');
      assert.equal(groups.length, 13, 'GROUPS 应为 13 组，实有 ' + groups.length);
      const flat = [];
      for (const grp of groups) {
        assert.ok(grp.id && grp.label, '每组必须有 id 与 label');
        assert.ok(Array.isArray(grp.ids) && grp.ids.length > 0, '组 ' + grp.id + ' 必须有主题');
        flat.push(...grp.ids);
      }
      assert.equal(flat.length, 29, '分组展开应恰好 29 套，实有 ' + flat.length);
      assert.equal(new Set(flat).size, 29, '分组内不应有重复主题');
      assert.deepEqual([...flat].sort(), [...w.Theme.ORDER].sort(), '分组应无遗漏地覆盖 ORDER');
      // 14 套新主题必须落在各自家族分组里
      const byId = new Map(groups.map((g) => [g.id, g.ids]));
      const familyOf = {
        tactical: 'tactical', arcana: 'arcana', sora: 'sora',
        phantom: 'phantom', y2k: 'y2k', washi: 'washi',
      };
      for (const id of Object.keys(NEW_THEMES)) {
        const fam = familyOf[id.slice(0, id.indexOf('-'))];
        assert.ok(byId.get(fam)?.includes(id), id + ' 应落在 ' + fam + ' 分组');
      }
    } finally { w.close(); }
  });

  await test('4. styles.css：8 套旧主题零残留，14 套新主题三类钩子齐全', async () => {
    const css = read('renderer/styles.css');
    for (const dead of REMOVED) {
      assert.equal(css.includes('theme-' + dead), false, 'styles.css 不应残留旧主题类 theme-' + dead);
    }
    for (const id of Object.keys(NEW_THEMES)) {
      assert.ok(new RegExp('body\\.theme-' + id + '\\s*\\{').test(css),
        'styles.css 应含 body.theme-' + id + ' 主题块');
      assert.ok(css.includes('.set-mini-ide[data-theme-base="' + id + '"]'),
        'styles.css 应含 .set-mini-ide[data-theme-base="' + id + '"]');
      assert.ok(css.includes('.set-theme-swatch[data-theme-base="' + id + '"]'),
        'styles.css 应含 .set-theme-swatch[data-theme-base="' + id + '"]');
    }
  });

  await test('5. base-controls.css 涵盖 12 个 style-*，且不含 .style-jelly', async () => {
    const css = read('renderer/themes/base-controls.css');
    const STYLES = [
      'style-construct', 'style-impress', 'style-pixel', 'style-pop',
      'style-atom', 'style-cyber', 'style-tactical', 'style-arcana',
      'style-sora', 'style-phantom', 'style-y2k', 'style-washi',
    ];
    assert.equal(STYLES.length, 12, '应为 12 大视觉风格');
    assert.equal(css.includes('style-jelly'), false, 'base-controls.css 不应残留 .style-jelly');
    const block = (css.match(/body:is\(([^)]*)\)/) || [])[1] || '';
    assert.ok(block, 'base-controls.css 应有 body:is(...) 风格选择器');
    for (const style of STYLES) {
      assert.ok(css.includes('.' + style), 'base-controls.css 应涵盖 .' + style);
      assert.ok(block.includes('.' + style), 'body:is(...) 应涵盖 .' + style);
    }
    assert.equal(/7 大视觉风格/.test(css), false, '注释不应再写「7 大视觉风格」');
    assert.ok(css.includes('12 大视觉风格'), '注释应更新为「12 大视觉风格」');
  });

  await test('6. fx-anime-bright / fx-anime-edge 注册 6 个新处理器，L3 挂载/切换/卸载零残留', async () => {
    const dom = makeDom('<!doctype html><html><body><button class="tb-btn primary" id="fx-target">x</button></body></html>');
    const w = dom.window, d = w.document;
    try {
      w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
      w.eval(read('renderer/themes/theme-fx.js'));
      w.eval(read('renderer/themes/fx-anime-bright.js'));
      w.eval(read('renderer/themes/fx-anime-edge.js'));
      // 6 个新风格必须都已注册：L3 + 对应 style-* 激活时能真正挂载
      for (const [id, expect] of Object.entries(NEW_THEMES)) {
        if (id === 'tactical-arctic' || id === 'sora-dusk' || id === 'sora-night') continue; // 同族已覆盖
        d.body.className = expect.style + ' style-level-l3';
        w.ThemeFX.sync();
        assert.deepEqual([...w.ThemeFX.mountedStyles()], [expect.style],
          expect.style + ' 在 L3 下应挂载，实际 ' + [...w.ThemeFX.mountedStyles()].join(','));
        // overlay 必须 pointer-events:none，绝不遮挡正文
        const overlays = d.querySelectorAll('.theme-fx-overlay');
        assert.ok(overlays.length >= 1, expect.style + ' 应生成 overlay');
        for (const ov of overlays) {
          assert.equal(ov.style.pointerEvents, 'none', expect.style + ' 的 overlay 必须 pointer-events:none');
          assert.equal(ov.getAttribute('aria-hidden'), 'true', expect.style + ' 的 overlay 应 aria-hidden');
        }
        // 切到 L2：必须完全卸载、零残留
        d.body.className = expect.style + ' style-level-l2';
        w.ThemeFX.sync();
        assert.deepEqual([...w.ThemeFX.mountedStyles()], [], expect.style + ' 切 L2 后应零挂载');
        assert.equal(d.querySelectorAll('.theme-fx-overlay').length, 0,
          expect.style + ' 切 L2 后不应残留 overlay，实有 ' + d.querySelectorAll('.theme-fx-overlay').length);
      }
      // 家族互切：style-sora -> style-washi 不应互相残留
      d.body.className = 'style-sora style-level-l3';
      w.ThemeFX.sync();
      assert.deepEqual([...w.ThemeFX.mountedStyles()], ['style-sora']);
      d.body.className = 'style-washi style-level-l3';
      w.ThemeFX.sync();
      assert.deepEqual([...w.ThemeFX.mountedStyles()], ['style-washi'], '家族互切应只保留当前家族');
      assert.equal(d.querySelectorAll('.theme-fx-overlay').length, 1,
        '家族互切后应只剩 1 个 overlay，实有 ' + d.querySelectorAll('.theme-fx-overlay').length);
      // 点击主按钮触发的特效路径也不能抛错
      d.getElementById('fx-target').click();
      await tick(30);
      // 彻底清场：全卸载后零残留
      d.body.className = '';
      w.ThemeFX.sync();
      assert.deepEqual([...w.ThemeFX.mountedStyles()], [], '清空 style 类后应零挂载');
      assert.equal(d.querySelectorAll('.theme-fx-overlay').length, 0, '清空后不应残留 overlay');
      assert.equal(d.querySelectorAll('.theme-fx-[class*="fx-"]').length, 0, '清空后不应残留特效节点');
    } finally { w.close(); }
  });

  await test('7. localStorage 持久化已删旧主题时 Theme.init() 平滑回退 codex', async () => {
    for (const dead of REMOVED) {
      const dom = makeDom();
      const w = dom.window, d = w.document;
      try {
        // theme.js 末尾会立刻执行 Theme.init()，因此必须先把旧值写进 localStorage 再 eval
        w.localStorage.setItem('myide-theme', dead);
        w.eval(read('renderer/theme.js'));
        assert.equal(w.Theme.current(), 'codex', '持久化旧主题 ' + dead + ' 后应回退 codex，实为 ' + w.Theme.current());
        assert.ok(d.body.classList.contains('theme-codex'), '回退后应挂 theme-codex，实际 ' + d.body.className);
        assert.equal(d.body.classList.contains('theme-' + dead), false, '回退后不应挂 theme-' + dead);
        assert.equal(w.localStorage.getItem('myide-theme'), dead,
          'init 只做内存回退，不擅自改写用户持久值（' + dead + '）');
        // 显式 set 也必须是安全回退，不抛错
        w.Theme.set(dead);
        assert.equal(w.Theme.current(), 'codex', 'set(' + dead + ') 应安全回退 codex');
      } finally { w.close(); }
    }
  });

  console.log(`\nALL PASSED (${passed}/${passed})`);
})().catch((err) => {
  console.error('FAIL:', err && err.stack ? err.stack : err);
  process.exit(1);
});
