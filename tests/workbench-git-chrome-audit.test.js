'use strict';
// Wave 2 审计回归单测：覆盖 Git 面板/日志并发竞态、错误兜底、SVG 右键菜单、
// 编辑器 Blame/分屏拖拽清理、文件树目录竞态与 Esc/IME 防护、快速启动右键菜单监听防泄漏。
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'renderer/index.html'), 'utf8');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('ok ' + name);
}

function makeGitPanelFixture() {
  const dom = new JSDOM(INDEX_HTML, { url: 'https://git.test', runScripts: 'outside-only' });
  const w = dom.window;
  const notices = [];
  const calls = [];
  let confirmImpl = async () => true;
  w.MI = { toast: (text, type) => notices.push({ text, type }), copyText: () => true };
  w.App = {
    updateStatusbar() {},
    showTool: (t) => calls.push(['showTool', t]),
    getTool: () => 'git',
    resetCtxMenu() {
      const m = w.document.getElementById('ctx-menu');
      if (m) { m.innerHTML = ''; m.className = 'hidden'; }
    },
  };
  w.Viewer = { openTabs: [], openFile: (p) => calls.push(['openFile', p]) };
  w.Tree = { setGitStatus() {} };
  w.Modal = {
    stack: [],
    show: (box) => {
      w.document.querySelector('#br-box')?.remove();
      w.document.querySelector('#au-box')?.remove();
      w.document.querySelector('#pc-box')?.remove();
      w.document.body.append(box);
      w.Modal.stack.push(box);
    },
    hide() {
      const top = w.Modal.stack.pop();
      if (top) top.remove();
    },
    confirm: async (...args) => confirmImpl(...args),
    prompt: async () => '',
  };
  const fsFiles = {};
  w.myIDE = {
    fs: {
      readFile: async (p) => {
        if (typeof fsFiles[p] === 'function') return fsFiles[p]();
        if (fsFiles[p] != null) return { content: fsFiles[p], version: { schema: 1, stamp: '1', hash: 'h', target: p } };
        return { error: 'ENOENT' };
      },
      writeFile: async () => ({ ok: true }),
      mkdir: async () => ({ ok: true }),
    },
    git: new Proxy({
      status: async (cwd) => ({
        isRepo: true,
        root: cwd,
        branch: 'feature/very-long-branch-name-中文测试分支',
        completeness: 'complete',
        changed: [{ file: 'src/中文目录/深层文件.js', status: 'modified', label: '已修改' }],
      }),
      aheadBehind: async () => ({ ahead: 0, behind: 0 }),
      opState: async () => ({ state: 'NORMAL' }),
      conflicts: async () => ({ files: [] }),
      branches: async () => ({
        current: 'feature/very-long-branch-name-中文测试分支',
        branches: ['feature/very-long-branch-name-中文测试分支', 'main'],
        remotes: [],
      }),
      backendInfo: async () => ({ caps: { merge: true, rebase: true } }),
      listTags: async () => ({ tags: [] }),
      listRemotes: async () => ({ remotes: [{ name: 'origin', url: 'https://git.test/a.git' }] }),
      log: async () => ({ commits: [{ fullMessage: 'feat: 上次提交' }] }),
    }, {
      get: (target, key) => target[key] || (async (...args) => { calls.push([key, ...args]); return { ok: true }; }),
    }),
  };
  w.eval(readSrc('renderer/git-panel.js'));
  return {
    w,
    notices,
    calls,
    fsFiles,
    setConfirm(fn) { confirmImpl = fn; },
    q: (sel) => w.document.querySelector(sel),
    close: () => w.close(),
  };
}

(async () => {
  await test('GitPanel: 切项目后按新项目加载 precommit 配置且拒绝旧项目慢响应回写', async () => {
    const f = makeGitPanelFixture();
    try {
      const slowA = deferred();
      f.fsFiles['C:/projA/.myide/precommit.json'] = () => slowA.promise;
      f.fsFiles['C:/projB/.myide/precommit.json'] = JSON.stringify({ maxSubject: 42, messageRegex: '^feat:' });
      f.w.GitPanel.rootDir = 'C:/projA';
      await tick();
      f.w.GitPanel.rootDir = 'C:/projB';
      await tick(10);
      assert.equal(f.w.GitPanel.preCfg.maxSubject, 42, '切到 projB 必须读取 projB 的 precommit.json');
      assert.equal(f.w.GitPanel.preCfg.messageRegex, '^feat:');
      // 模拟 projA 的慢响应迟到：不得覆盖 projB 配置
      slowA.resolve({ content: JSON.stringify({ maxSubject: 99, messageRegex: '^old:' }) });
      await tick(10);
      assert.equal(f.w.GitPanel.preCfg.maxSubject, 42, '旧项目慢响应不得覆盖新项目 preCfg');
      assert.equal(f.w.GitPanel.preCfg.messageRegex, '^feat:');
    } finally {
      f.close();
    }
  });

  await test('GitPanel: onAmendToggle 与 doAbort 在切项目后丢弃过期响应，不错绑新仓库', async () => {
    const f = makeGitPanelFixture();
    try {
      const logGate = deferred();
      f.w.myIDE.git.log = async () => logGate.promise;
      f.w.GitPanel.rootDir = 'C:/projA';
      await f.w.GitPanel.refresh();
      const amd = f.q('#commit-amend');
      const msg = f.q('#commit-msg');
      amd.checked = true;
      amd.dispatchEvent(new f.w.Event('change'));
      await tick();
      // 切到 projB，旧 log 晚到不得回填到 projB 输入框
      f.w.GitPanel.rootDir = 'C:/projB';
      logGate.resolve({ commits: [{ fullMessage: '来自 projA 的旧提交' }] });
      await tick(10);
      assert.equal(msg.value, '', '旧项目 amend 响应不得覆盖新项目提交消息');

      // doAbort 等待确认弹窗期间切项目：不得在新项目上调用 abortOp
      const confirmGate = deferred();
      f.setConfirm(() => confirmGate.promise);
      const abortCalls = [];
      f.w.myIDE.git.abortOp = async (cwd) => { abortCalls.push(cwd); return { ok: true }; };
      const pendingAbort = f.w.GitPanel.doAbort();
      await tick();
      f.w.GitPanel.rootDir = 'C:/projC';
      confirmGate.resolve(true);
      await pendingAbort;
      assert.equal(abortCalls.length, 0, '确认期间切项目不得向新仓库下发 abortOp');
    } finally {
      f.close();
    }
  });

  await test('GitPanel: 分支弹窗长分支 tooltip、IME 组合态回车保护与切换防竞态', async () => {
    const f = makeGitPanelFixture();
    try {
      const longBranch = 'feature/super-long-branch-name-中文路径截断验证-2026';
      const created = [];
      f.w.myIDE.git.branches = async () => ({ current: longBranch, branches: [longBranch, 'main'], remotes: [] });
      f.w.myIDE.git.createBranch = async (cwd, name) => { created.push([cwd, name]); return { ok: true }; };
      f.w.GitPanel.rootDir = 'C:/projA';
      await f.w.GitPanel.openBranchDialog();
      const curRow = f.q('#br-list .br-item.current');
      assert(curRow, '当前分支行已渲染');
      assert(curRow.title.includes(longBranch), '当前分支悬停 tooltip 应包含完整长分支名');
      assert.equal(curRow.querySelector('.rm-name')?.title, longBranch, '分支名节点应带完整 title');

      // IME 组合态按 Enter 不得误创建分支
      const inp = f.q('#br-new-input');
      inp.value = 'ime-draft';
      inp.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
      inp.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true }));
      await tick();
      assert.equal(created.length, 0, 'IME 组合态 Enter 不得触发新建分支');

      // 切换项目后点旧弹窗的新建按钮不得污染新项目
      f.w.GitPanel.rootDir = 'C:/projB';
      f.q('#br-new-btn').click();
      await tick();
      assert.equal(created.length, 0, '项目切换后旧分支弹窗不得在新仓库建分支');
    } finally {
      f.close();
    }
  });

  await test('GitPanel: 文件右键菜单改用 1.4px 线性 SVG 且无原生 Emoji 残留，discard 抛错不未捕获', async () => {
    const f = makeGitPanelFixture();
    try {
      f.w.GitPanel.rootDir = 'C:/projA';
      await f.w.GitPanel.refresh();
      const row = f.q('.git-file');
      assert(row, '变更文件行存在');
      row.dispatchEvent(new f.w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }));
      const menu = f.q('#ctx-menu');
      const items = [...menu.querySelectorAll('.ctx-item')];
      assert(items.length >= 6, '右键菜单包含操作项');
      assert.ok(items.every((el) => el.querySelector('.ctx-item-ic svg.ic')), '所有菜单项均带线性 SVG 图标');
      assert.ok(!/[🔍📂📋🕘📁✅🚫🗄🗑]/u.test(menu.textContent), 'Git 文件右键菜单不得残留原生 Emoji');

      // discard 抛错时应 toast 提示而非未捕获 rejection
      f.w.myIDE.git.discard = async () => { throw new Error('permission denied'); };
      const revertItem = items.find((el) => el.textContent.includes('回滚'));
      assert(revertItem, '找到回滚菜单项');
      revertItem.click();
      await tick(10);
      assert.ok(f.notices.some((n) => n.type === 'err' && n.text.includes('permission denied')), 'discard 异常应优雅提示错误');
    } finally {
      f.close();
    }
  });

  await test('GitLog: 提交右键菜单 SVG 图标 + 切项目防误操作 + 长分支/提交标题 tooltip + IPC 异常兜底', async () => {
    const dom = new JSDOM(INDEX_HTML, { url: 'https://gitlog.test', runScripts: 'outside-only' });
    const w = dom.window;
    const notices = [];
    const reverted = [];
    const confirmGate = deferred();
    w.MI = { toast: (t, type) => notices.push({ t, type }), copyText: () => true };
    w.Modal = { confirm: () => confirmGate.promise, prompt: async () => '   ' };
    w.App = { resetCtxMenu() { const m = w.document.getElementById('ctx-menu'); if (m) { m.innerHTML = ''; m.className = 'hidden'; } } };
    w.GitPanel = {
      esc: (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
      fmtDate: () => '刚刚',
      renderDiffView() {},
      refresh() {},
    };
    const longBr = 'release/2026-q4-very-long-branch-name-中文分支';
    w.myIDE = {
      git: {
        logGraph: async () => ({
          isRepo: true,
          branch: longBr,
          headOid: 'aaaa1111',
          branchHeads: { aaaa1111: [longBr] },
          commits: [{ oid: 'aaaa1111', short: 'aaaa111', message: 'fix: 一条很长的中文提交消息用于验证截断提示', fullMessage: 'fix: 一条很长的中文提交消息', author: 'dev', timestamp: Date.now(), parents: [] }],
        }),
        branches: async () => ({ branches: [longBr] }),
        commitDetail: async () => ({ files: [] }),
        revert: async (cwd, oid) => { reverted.push([cwd, oid]); return { ok: true }; },
      },
    };
    try {
      w.eval(readSrc('renderer/git-log.js'));
      w.GitLog.setRoot('C:/repoA');
      w.GitLog.open();
      await tick(20);
      const badge = w.document.querySelector('.gl-branch');
      assert.equal(badge?.title, longBr, '长分支徽章应有完整 title');

      // 右键菜单无 Emoji 且含 SVG
      const row = w.document.querySelector('.gl-row');
      row.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
      const menu = w.document.getElementById('ctx-menu');
      const items = [...menu.querySelectorAll('.ctx-item')];
      assert.ok(items.every((el) => el.querySelector('.ctx-item-ic svg.ic')), 'GitLog 右键菜单全为 SVG 图标');
      assert.ok(!/[🍒🏷📋]/u.test(menu.textContent), 'GitLog 右键菜单不得残留原生 Emoji');

      // 点还原后弹窗确认期间切项目：不得在新项目上 revert
      items.find((el) => el.textContent.includes('还原此提交')).click();
      await tick();
      w.GitLog.setRoot('C:/repoB');
      confirmGate.resolve(true);
      await tick(10);
      assert.equal(reverted.length, 0, '确认期间切项目不得向新仓库执行 revert');

      // logGraph 抛错时应优雅展示错误空态，不留加载中或未捕获 rejection
      w.myIDE.git.logGraph = async () => { throw new Error('git crashed'); };
      await w.GitLog.refresh();
      assert(w.document.getElementById('gl-list').textContent.includes('历史未载入'), 'logGraph 异常应落入历史未载入空态');
      assert(notices.some((n) => n.t.includes('git crashed')), 'logGraph 异常应 toast 告知原因');
    } finally {
      w.close();
    }
  });

  await test('Tree: loadDir 切项目防缓存污染、readDir 抛错不崩溃、搜索 Esc 阻止冒泡', async () => {
    const dom = new JSDOM(INDEX_HTML, { url: 'https://tree.test', runScripts: 'outside-only' });
    const w = dom.window;
    w.MI = { toast() {}, copyText: () => true };
    w.DocumentPaths = { key: (p) => String(p || '').replace(/\\/g, '/').toLowerCase() };
    w.App = { ftIcon: () => '<svg class="ic"></svg>' };
    w.Viewer = { openTabs: [], openFile() {}, previewEnabled: () => false };
    w.Modal = { stack: [] };
    const gateA = deferred();
    w.myIDE = {
      fs: {
        readDir: async (p) => {
          if (p === 'C:/repoA') return gateA.promise;
          if (p === 'C:/repoErr') throw new Error('EACCES');
          return [{ name: 'b.js', path: 'C:/repoB/b.js', type: 'file' }];
        },
        listAll: async () => ({ files: ['C:/repoB/b.js'] }),
      },
      onFsChanged() {},
    };
    try {
      w.eval(readSrc('renderer/tree.js'));
      w.Tree.setRoot('C:/repoA');
      await tick();
      w.Tree.setRoot('C:/repoB');
      await tick(20);
      gateA.resolve([{ name: 'stale-a.js', path: 'C:/repoA/stale-a.js', type: 'file' }]);
      await tick(20);
      assert.ok(!w.document.getElementById('tree').textContent.includes('stale-a.js'), '旧项目慢目录不得污染新项目树');
      assert.ok(w.document.getElementById('tree').textContent.includes('b.js'), '新项目文件正常显示');

      // 搜索框 Esc 必须 stopPropagation，不误触外层监听器
      let leakedEsc = false;
      w.document.addEventListener('keydown', (e) => { if (e.key === 'Escape') leakedEsc = true; });
      const search = w.document.getElementById('tree-search');
      search.value = 'b';
      search.dispatchEvent(new w.Event('input'));
      search.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(search.value, '', '搜索框 Esc 应清空');
      assert.equal(leakedEsc, false, '搜索框 Esc 不应继续冒泡到外层');

      // readDir 抛错不导致未处理异常
      w.Tree.setRoot('C:/repoErr');
      await tick(20);
    } finally {
      w.close();
    }
  });

  await test('QuickLaunch: 同步关闭右键菜单不泄漏延迟监听，搜索框 Esc 与更多浮层不冲突', async () => {
    const dom = new JSDOM(INDEX_HTML, { url: 'https://ql.test', runScripts: 'outside-only' });
    const w = dom.window;
    w.MI = { toast() {}, copyText: async () => true };
    w.Modal = { stack: [], confirm: async () => false };
    w.App = {
      backToEditor() {},
      resetCtxMenu() {
        const m = w.document.getElementById('ctx-menu');
        if (!m) return;
        const c = m.__ctxCleanup;
        m.__ctxCleanup = null;
        if (typeof c === 'function') c();
        m.className = 'hidden';
        m.innerHTML = '';
      },
    };
    w.myIDE = {
      quickLaunch: {
        load: async () => ({
          ok: true,
          config: {
            groups: [{ id: 'g1', name: '常用' }],
            entries: [{ id: 'e1', groupId: 'g1', name: '测试文档', type: 'file', target: 'C:/docs/a.md' }],
          },
          configFile: 'C:/cfg/quick-launch.json',
        }),
        icon: async () => ({ data: '' }),
        reveal: async () => { throw new Error('disk offline'); },
      },
    };
    try {
      w.eval(readSrc('renderer/quick-launch.js'));
      await w.QuickLaunch.show();
      await tick(10);
      // 右键打开入口菜单，并在 setTimeout(0) 执行前立刻被其它面板接管 #ctx-menu
      const card = w.document.querySelector('[data-id="e1"]');
      card.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }));
      w.App.resetCtxMenu();
      // 另一面板打开 #ctx-menu
      const menu = w.document.getElementById('ctx-menu');
      menu.classList.remove('hidden');
      await tick(15);
      // 若旧 setTimeout 泄漏了 onEsc，按 Escape 会把新面板的 menu 误隐藏
      w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(menu.classList.contains('hidden'), false, '已关闭的 QuickLaunch 右键菜单不得泄漏延迟 Esc 监听');

      // 搜索框里有词且「更多」浮层打开时，首次 Esc 先收起更多浮层、保留搜索词，第二次 Esc 再清空搜索词
      const search = w.document.getElementById('ql-search');
      search.value = '文档';
      search.dispatchEvent(new w.Event('input'));
      w.document.getElementById('ql-more-btn').click();
      assert.equal(w.document.getElementById('ql-more-wrap').classList.contains('is-open'), true, '更多浮层已展开');
      search.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(w.document.getElementById('ql-more-wrap').classList.contains('is-open'), false, '首次 Esc 应先收起更多浮层');
      assert.equal(search.value, '文档', '收起更多浮层时不应同时清空搜索词');
      search.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      assert.equal(search.value, '', '再次 Esc 应清空搜索词');
    } finally {
      w.close();
    }
  });

  await test('Viewer & SpaceSwitcher 静态与行为防护：Blame 切页竞态、编辑器菜单 SVG、SpaceSwitcher IME 229', async () => {
    const viewerSrc = readSrc('renderer/viewer.js');
    assert.ok(viewerSrc.includes('activePane !== group || viewGeneration !== epoch || currentTab() !== tab || cmApi !== targetApi'), 'toggleBlame 必须校验 pane/generation/tab/cmApi 竞态');
    assert.ok(viewerSrc.includes("window.addEventListener('blur', () => stop(true)"), 'md-split 拖拽必须监听 blur 避免遮罩卡死');
    assert.ok(!/mk\(['"](?:✨|✏️|🔧|📄|🕘|⑂)/.test(viewerSrc.slice(viewerSrc.indexOf('function showEditorMenu'), viewerSrc.indexOf('function renderMarkdownCm'))), 'showEditorMenu 不得残留原生 Emoji');

    const spaceSrc = readSrc('renderer/space-switcher.js');
    assert.ok(spaceSrc.includes('event.isComposing || event.keyCode === 229'), 'space-switcher 需同时防护 keyCode === 229');
  });

  console.log('工作台 Git 与外壳审计回归 ' + passed + ' 通过 / 0 失败');
})().catch((e) => {
  console.error(e && e.stack ? e.stack : e);
  process.exitCode = 1;
});
