const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const treeSource = read('renderer/tree.js');
const appSource = read('renderer/app.js');
const toolStripSource = read('renderer/tool-strip.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const all = [];

function fire(w, target, type, extra = {}) {
  const e = new w.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...extra });
  target.dispatchEvent(e);
  return e;
}

async function fixture(options = {}) {
  const dom = new JSDOM(read('renderer/index.html'), {
    url: 'https://myide.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  all.push(dom);
  const w = dom.window;
  const created = [];
  const prompts = [];
  const opened = [];
  const disk = options.disk || {
    'C:/root': [
      { name: 'alpha.txt', path: 'C:/root/alpha.txt', type: 'file' },
      { name: 'src', path: 'C:/root/src', type: 'dir' },
    ],
    'C:/root/src': [{ name: 'config.json', path: 'C:/root/src/config.json', type: 'file' }],
  };
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.MI = { toast: () => {} };
  w.Session = { save: () => {} };
  w.DocumentPaths = { key: (p) => String(p || '').replace(/\\/g, '/').toLowerCase(), contains: (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase() };
  w.App = {
    refreshGit: () => {},
    ftIcon: () => '<svg></svg>',
    ...(options.withAppReset ? { resetCtxMenu: null } : {}),
  };
  w.Modal = {
    prompt: async (title, label, def) => {
      prompts.push({ title, label, def });
      return options.promptAnswer ?? 'new-file';
    },
    stack: [],
    show() {},
    hide() {},
  };
  w.Viewer = {
    previewEnabled: () => false,
    openFile: (file, opts) => { opened.push({ file, opts }); return true; },
    openTabs: options.openTabs || [],
    activeTab: options.activeTab || null,
  };
  w.myIDE = {
    fs: {
      readDir: async (p) => (disk[p] || []).slice(),
      watch: () => {},
      createItem: async (projectRoot, baseDir, name, type) => {
        created.push({ projectRoot, baseDir, name, type });
        const full = baseDir + '/' + name;
        (disk[baseDir] = disk[baseDir] || []).push({ name, path: full, type });
        return { ok: true, path: full, after: null };
      },
      listAll: async (p) => ({
        files: options.files || ['C:/root/alpha.txt', 'C:/root/src/config.json'],
        truncated: false,
      }),
      onChanged: () => {},
    },
    shell: { showInFolder: () => {}, runFile: async () => ({ ok: true }) },
  };
  if (options.withAppReset) {
    // 使用真实 App.resetCtxMenu：只加载 app.js 的 IIFE（不调用 App.init，避免启动副作用）
    w.eval(appSource);
    w.App = w.App || {};
  }
  w.eval(read('renderer/document-paths.js'));
  w.eval(treeSource);
  w.Tree.setRoot(options.root || 'C:/root');
  await sleep(20);
  const el = w.document.getElementById('tree');
  const menu = w.document.getElementById('ctx-menu');
  const rowOf = (p) => [...el.querySelectorAll('.tree-row')].find((r) => r.dataset.path === p);
  const ctx = (target, x = 100, y = 100) => {
    const e = fire(w, target, 'contextmenu', { clientX: x, clientY: y });
    return e;
  };
  const menuItem = (text) => [...menu.querySelectorAll('.ctx-item')].find((d) => d.textContent.includes(text));
  const clickItem = (text) => {
    const item = menuItem(text);
    assert(item, '找不到菜单项: ' + text + '，当前项: ' + [...menu.querySelectorAll('.ctx-item')].map((d) => d.textContent).join('|'));
    item.click();
    return item;
  };
  const cleanup = async () => {
    try { w.close(); } catch {}
  };
  return { w, dom, el, menu, created, prompts, opened, rowOf, ctx, menuItem, clickItem, cleanup, disk, fire };
}

async function test(name, fn) {
  await fn();
  passed++;
  console.log('ok ' + name);
}

(async () => {
  try {
    await test('根目录行与子目录行右键弹出 #ctx-menu，点击「新建文件」正确调用 Modal.prompt 并在对应目录创建文件', async () => {
      const f = await fixture();
      try {
        const { w, el, menu, rowOf, ctx, clickItem, created, prompts } = f;
        // 根目录行右键
        const rootRow = rowOf('C:/root');
        assert(rootRow, '根目录行存在');
        const rootEv = ctx(rootRow, 60, 70);
        assert.equal(rootEv.defaultPrevented, true, '根行 contextmenu 被拦截');
        assert(!menu.classList.contains('hidden'), '根行右键弹出菜单');
        assert.equal(menu.querySelector('[role="menuitem"]')?.getAttribute('role'), 'menuitem');
        clickItem('新建文件');
        await sleep(10);
        assert.equal(prompts.length, 1, '调用一次 Modal.prompt');
        assert.equal(created.length, 1, '调用一次 createItem');
        assert.equal(created[0].projectRoot, 'C:/root');
        assert.equal(created[0].baseDir, 'C:/root', '根目录下新建');
        assert.equal(created[0].name, 'new-file.md', '无扩展名自动补 .md');
        assert.equal(created[0].type, 'file');

        // 子目录行右键
        const srcRow = rowOf('C:/root/src');
        assert(srcRow, '子目录行存在');
        // 先展开子目录
        srcRow.click();
        await sleep(15);
        const srcRow2 = rowOf('C:/root/src');
        assert(srcRow2, '展开后子目录行仍在');
        ctx(srcRow2, 80, 90);
        assert(!menu.classList.contains('hidden'), '子目录行右键弹出菜单');
        clickItem('新建文件');
        await sleep(10);
        assert.equal(prompts.length, 2, '再次调用 Modal.prompt');
        assert.equal(created.length, 2, '再次调用 createItem');
        assert.equal(created[1].baseDir, 'C:/root/src', '在子目录内新建');
      } finally {
        await f.cleanup();
      }
    });

    await test('鼠标手抖微移容错：mousedown 落在「新建文件」，mouseup 落在 .ctx-sep 或 #ctx-menu 自身时稳定触发 1 次；兼容无参 item.onclick()', async () => {
      const f = await fixture();
      try {
        const { w, menu, rowOf, ctx, menuItem, created, prompts } = f;
        const row = rowOf('C:/root/alpha.txt');
        ctx(row, 100, 100);
        const item = menuItem('新建文件');
        assert(item, '有新建文件项');
        // mousedown 在菜单项上（button 0）
        fire(w, item, 'mousedown', { button: 0 });
        // mouseup 落在 .ctx-sep（不是 .ctx-item，但 menu.contains(target)）
        const sep = menu.querySelector('.ctx-sep');
        assert(sep, '菜单里有分隔线');
        fire(w, sep, 'mouseup', { button: 0 });
        await sleep(10);
        assert.equal(prompts.length, 1, '手抖到分隔线松开仍触发一次');
        assert.equal(created.length, 1);

        // 第二次：mouseup 落在 #ctx-menu 自身（padding 区域）
        ctx(row, 100, 100);
        const item2 = menuItem('新建文件');
        fire(w, item2, 'mousedown', { button: 0 });
        fire(w, menu, 'mouseup', { button: 0 });
        await sleep(10);
        assert.equal(prompts.length, 2, '手抖到菜单内边距松开仍触发一次');
        assert.equal(created.length, 2);

        // 第三次：正常 mousedown + mouseup 在 item 上（原生 click 由浏览器合成），再调用 item.onclick() 不应重复触发
        ctx(row, 100, 100);
        const item3 = menuItem('新建文件');
        fire(w, item3, 'mousedown', { button: 0 });
        fire(w, item3, 'mouseup', { button: 0 });
        // 模拟原生 click 到达 item
        fire(w, item3, 'click', { button: 0 });
        // 再直接无参调用 onclick，验证幂等
        item3.onclick();
        await sleep(10);
        assert.equal(prompts.length, 3, '正常点击只触发一次，不重复');
        assert.equal(created.length, 3);

        // 第四次：移到了别的 .ctx-item 上松开 → 清空 pressedRun，不触发原项
        ctx(row, 100, 100);
        const item4 = menuItem('新建文件');
        const other = menuItem('新建文件夹');
        fire(w, item4, 'mousedown', { button: 0 });
        fire(w, other, 'mouseup', { button: 0 });
        await sleep(10);
        assert.equal(prompts.length, 3, '移开菜单项后不触发原项');
        assert.equal(created.length, 3);
      } finally {
        await f.cleanup();
      }
    });

    await test('#tree 空白区右键弹出根目录菜单；搜索结果行、已开视图行、虚拟滚动（>200 行）后右键均可用', async () => {
      const f = await fixture({ files: ['C:/root/alpha.txt', 'C:/root/src/config.json'] });
      try {
        const { w, el, menu, ctx, menuItem, clickItem, created, prompts } = f;
        // 空白区右键 → 根目录菜单（可新建到根）
        const emptyEv = ctx(el, 20, 300);
        assert.equal(emptyEv.defaultPrevented, true, '空白区右键被拦截');
        assert(!menu.classList.contains('hidden'), '空白区右键弹出菜单');
        // 菜单应包含根目录下可用的项
        clickItem('新建文件');
        await sleep(10);
        assert.equal(created.length, 1);
        assert.equal(created[0].baseDir, 'C:/root', '空白区右键新建到根目录');

        // 搜索结果行右键 → 对应文件菜单
        const input = w.document.getElementById('tree-search');
        input.value = 'config';
        input.dispatchEvent(new w.Event('input', { bubbles: true }));
        await sleep(190);
        const searchRow = el.querySelector('.tree-search-row');
        assert(searchRow, '搜索结果行存在');
        assert.equal(searchRow.dataset.path, 'C:/root/src/config.json');
        ctx(searchRow, 50, 60);
        assert(!menu.classList.contains('hidden'), '搜索结果行右键弹出菜单');
        clickItem('新建文件');
        await sleep(10);
        assert.equal(created.length, 2);
        assert.equal(created[1].baseDir, 'C:/root/src', '搜索结果文件右键新建到文件所在目录');
        // 退出搜索
        w.document.getElementById('tree-search').value = '';
        input.dispatchEvent(new w.Event('input', { bubbles: true }));
        await sleep(190);

        // 已开视图：切到 open 视图（真实按钮 [data-tree-view="open"]）
        const f2 = await fixture({ openTabs: [{ name: 'alpha.txt', path: 'C:/root/alpha.txt' }] });
        try {
          const openBtn = f2.w.document.querySelector('[data-tree-view="open"]');
          assert(openBtn, '已开视图切换按钮存在');
          openBtn.click();
          await sleep(20);
          const openRow = f2.el.querySelector('.tree-open-file');
          assert(openRow, '已开视图行存在');
          f2.ctx(openRow, 30, 40);
          assert(!f2.menu.classList.contains('hidden'), '已开视图行右键弹出菜单');
          f2.clickItem('新建文件');
          await sleep(10);
          assert.equal(f2.created.length, 1);
          assert.equal(f2.created[0].baseDir, 'C:/root', '已开视图文件右键新建到所在目录');
        } finally {
          await f2.cleanup();
        }

        // 虚拟滚动（>200 行）后右键仍可弹出菜单
        const many = Array.from({ length: 230 }, (_, i) => ({ name: 'f' + String(i).padStart(3, '0') + '.txt', path: 'C:/big/f' + String(i).padStart(3, '0') + '.txt', type: 'file' }));
        const f3 = await fixture({ root: 'C:/big', disk: { 'C:/big': many }, files: many.map((x) => x.path) });
        try {
          assert(f3.el.querySelector('.tree-virtual-spacer'), '虚拟滚动 spacer 存在');
          const vr = f3.el.querySelector('.tree-row');
          assert(vr, '虚拟滚动渲染了可见行');
          f3.ctx(vr, 40, 50);
          assert(!f3.menu.classList.contains('hidden'), '虚拟滚动后行右键弹出菜单');
          f3.clickItem('新建文件');
          await sleep(10);
          assert.equal(f3.created.length, 1);
          assert.equal(f3.created[0].baseDir, 'C:/big');
        } finally {
          await f3.cleanup();
        }
      } finally {
        await f.cleanup();
      }
    });

    await test('共享 #ctx-menu 状态污染与监听泄漏回归：project-picker 残留类/scrollTop 残留、__ctxCleanup 被调用、tool-strip 后不被吞', async () => {
      const f = await fixture();
      try {
        const { w, menu, rowOf, ctx, menuItem } = f;
        // 模拟上一个菜单的残留
        let cleaned = 0;
        menu.__ctxCleanup = () => { cleaned++; };
        menu.classList.add('project-picker');
        menu.scrollTop = 120;
        menu.dataset.toolOwner = 'tool-strip';
        const row = rowOf('C:/root/alpha.txt');
        ctx(row, 100, 100);
        assert.equal(cleaned, 1, '打开前调用并清空旧 __ctxCleanup');
        assert(!menu.classList.contains('project-picker'), '残留 project-picker 类被清掉');
        assert(!menu.dataset.toolOwner, '残留 toolOwner 被清掉');
        assert.equal(menu.scrollTop, 0, 'scrollTop 重置为 0');
        // 新菜单注册了 __ctxCleanup
        assert.equal(typeof menu.__ctxCleanup, 'function', '新菜单注册 __ctxCleanup');
        // 关闭时执行并置空
        const cleanupFn = menu.__ctxCleanup;
        let newCleaned = 0;
        menu.__ctxCleanup = () => { newCleaned++; cleanupFn(); };
        // 点击外部关闭
        fire(w, w.document.body, 'click');
        assert.equal(newCleaned, 1, 'hideCtxMenu 调用 __ctxCleanup');
      } finally {
        await f.cleanup();
      }

      // 加载 tool-strip.js，rightMenu/emptyMenu 点选/关闭后，树右键「新建文件」不被吞
      const f2 = await fixture();
      try {
        const w2 = f2.w;
        // tool-strip 依赖的全局：只需最小 Shortcuts/Settings 桩
        w2.Shortcuts = {
          bindings: () => [],
          effectiveKeys: () => [],
          register() {},
          markToolJumps() {},
          syncActions() {},
          onChanged() {},
          execute: async () => ({ ok: true }),
          isCapturing: () => false,
        };
        w2.Settings = { editShortcut: () => {} };
        w2.eval(toolStripSource);
        w2.ToolStrip.init();
        await sleep(10);
        // 打开右侧按钮右键菜单（rightMenu），再点隐藏项
        const ai = w2.document.getElementById('tool-ai');
        assert(ai, '右侧 AI 按钮存在');
        fire(w2, ai, 'contextmenu', { clientX: 300, clientY: 200 });
        assert(!f2.menu.classList.contains('hidden'), 'rightMenu 打开');
        const hideItem = [...f2.menu.querySelectorAll('.ctx-item')].find((b) => b.textContent.includes('隐藏'));
        assert(hideItem, 'rightMenu 有隐藏项');
        hideItem.click();
        assert(f2.menu.classList.contains('hidden'), '点选后菜单隐藏');
        // 树行右键 → 新建文件
        const row = f2.rowOf('C:/root/alpha.txt');
        f2.ctx(row, 100, 100);
        assert(!f2.menu.classList.contains('hidden'), '树右键菜单打开');
        const newItem = f2.menuItem('新建文件');
        assert(newItem, '树菜单有新建文件');
        newItem.click();
        await sleep(10);
        assert.equal(f2.prompts.length, 1, 'tool-strip 菜单后树右键新建不被吞');
        assert.equal(f2.created.length, 1);

        // emptyMenu（工具条空白处右键）打开后按 Esc 关闭，再右键树行仍不被吞
        const strip = w2.document.getElementById('tool-strip');
        f2.fire(w2, strip, 'contextmenu', { clientX: 10, clientY: 400 });
        assert(!f2.menu.classList.contains('hidden'), 'emptyMenu 打开');
        w2.document.body.dispatchEvent(new w2.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        assert(f2.menu.classList.contains('hidden'), 'emptyMenu 被 Esc 关闭');
        const row2 = f2.rowOf('C:/root/alpha.txt');
        f2.ctx(row2, 100, 100);
        assert(!f2.menu.classList.contains('hidden'), 'emptyMenu 关闭后树右键菜单打开');
        f2.clickItem('新建文件');
        await sleep(10);
        assert.equal(f2.prompts.length, 2, 'emptyMenu 关闭后树右键新建不被吞');
        assert.equal(f2.created.length, 2);
      } finally {
        await f2.cleanup();
      }
    });

    await test('矮窗口定位下界钳制（left >= 8、top >= 8）与根目录点击保持 dataset.expanded === "true"', async () => {
      const f = await fixture();
      try {
        const { w, el, menu, rowOf, ctx, fire } = f;
        // 矮窗口
        Object.defineProperty(w, 'innerWidth', { configurable: true, value: 320 });
        Object.defineProperty(w, 'innerHeight', { configurable: true, value: 120 });
        const row = rowOf('C:/root/alpha.txt');
        ctx(row, -50, -30);
        assert(!menu.classList.contains('hidden'));
        const left = parseFloat(menu.style.left);
        const top = parseFloat(menu.style.top);
        assert(left >= 8, 'left 下界 >= 8，实际 ' + menu.style.left);
        assert(top >= 8, 'top 下界 >= 8，实际 ' + menu.style.top);
        // 根行点击不折叠
        const rootRow = rowOf('C:/root');
        assert.equal(rootRow.dataset.expanded, 'true');
        fire(w, rootRow, 'click', { button: 0 });
        await sleep(10);
        const rootRow2 = rowOf('C:/root');
        assert(rootRow2, '根行仍在');
        assert.equal(rootRow2.dataset.expanded, 'true', '点击根行保持展开');
        // 根行子项仍存在
        assert(rowOf('C:/root/alpha.txt'), '根行点击后子项仍在');
      } finally {
        await f.cleanup();
      }
    });

    await test('源码 CSS 静态契约校验：#ctx-menu/#ctx-submenu/#modal-mask 与 motion.css', async () => {
      const styles = read('renderer/styles.css');
      const motion = read('renderer/motion.css');
      const ruleOf = (css, sel) => {
        const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}');
        return (css.match(re) || ['', ''])[1];
      };
      const ctxRule = ruleOf(styles, '#ctx-menu');
      assert(/-webkit-app-region:\s*no-drag/.test(ctxRule), '#ctx-menu 含 -webkit-app-region: no-drag');
      assert(/user-select:\s*none/.test(ctxRule), '#ctx-menu 含 user-select: none');
      const subRule = ruleOf(styles, '#ctx-submenu');
      assert(/-webkit-app-region:\s*no-drag/.test(subRule), '#ctx-submenu 含 -webkit-app-region: no-drag');
      assert(/user-select:\s*none/.test(subRule), '#ctx-submenu 含 user-select: none');
      const maskRule = ruleOf(styles, '#modal-mask');
      assert(/-webkit-app-region:\s*no-drag/.test(maskRule), '#modal-mask 含 -webkit-app-region: no-drag');
      const motionRule = ruleOf(motion, '#ctx-menu:not(.hidden)');
      assert(/animation:\s*mi-mask-in/.test(motionRule), 'motion.css 中 #ctx-menu:not(.hidden) 使用 mi-mask-in');
      assert(!/translateY|mi-pop-in/.test(motionRule), 'motion.css 中 #ctx-menu 不再使用位移 mi-pop-in');
    });

    console.log('tree-ctx-menu：' + passed + ' 通过 / 0 失败');
  } finally {
    for (const dom of all) {
      try { dom.window.close(); } catch {}
    }
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
