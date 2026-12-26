const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const rootDir = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(rootDir, 'renderer/index.html'), 'utf8');
const cssSource = fs.readFileSync(path.join(rootDir, 'renderer/project-hub.css'), 'utf8');
const stylesSource = fs.readFileSync(path.join(rootDir, 'renderer/styles.css'), 'utf8');
const jsSource = fs.readFileSync(path.join(rootDir, 'renderer/project-hub.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(rootDir, 'renderer/app.js'), 'utf8');

const tick = (ms = 12) => new Promise((r) => setTimeout(r, ms));
const wait = async (fn) => {
  for (let i = 0; i < 200; i++) {
    if (fn()) return;
    await tick(5);
  }
  throw new Error('等待界面状态超时');
};

function makeFixture(opts = {}) {
  const now = Date.now();
  const hubData = opts.hubData || {
    version: 1,
    scanRoots: ['D:\\code\\mh', 'D:\\code\\tools'],
    maxDepth: 3,
    excludeRules: ['node_modules', '.git', 'dist'],
    projects: [
      {
        id: 'proj-admin',
        name: 'mh_admin_suite',
        path: 'D:\\code\\mh\\mh_admin_suite',
        note: '管理后台',
        stacks: ['Vue 3', 'Vite'],
        candidates: [],
      },
      {
        id: 'proj-server',
        name: 'mh_server_api',
        path: 'D:\\code\\mh\\mh_server_api',
        note: '业务接口服务',
        stacks: ['Python', 'FastAPI'],
        candidates: [],
      },
      {
        id: 'proj-mobile',
        name: 'mh_mobile_app',
        path: 'D:\\code\\mh\\mh_mobile_app',
        note: '',
        stacks: ['Vue 3'],
        candidates: [{ name: '预览服务', command: 'pnpm preview --port 4174', port: 4174, source: 'package.json' }],
      },
    ],
    groups: [
      { id: 'grp-mh', name: '心理健康联调组', members: ['proj-admin', 'proj-server', 'proj-mobile'] },
    ],
    updatedAt: now,
  };

  let launchCfg = opts.launchCfg || {
    apiOrigins: [],
    keepOnExit: true,
    entries: [
      { id: 'ent-admin', name: 'Admin Dev', command: 'pnpm dev', cwd: 'D:\\code\\mh\\mh_admin_suite', port: 5173, openUrl: 'http://127.0.0.1:5173' },
      { id: 'ent-server', name: 'API Server', command: 'uvicorn app.main:app --port 8000', cwd: 'D:\\code\\mh\\mh_server_api', port: 8000, openUrl: 'http://127.0.0.1:8000/docs' },
    ],
  };

  let launchStatus = opts.launchStatus || {
    'ent-admin': { alive: true, processAlive: true, by: 'proc', ownership: 'owned', canStop: true, pid: 18420 },
    'ent-server': { alive: true, processAlive: false, by: 'port', ownership: 'external', canStop: false, pid: 9348 },
  };

  let portsList = opts.portsList || [
    {
      port: 5173, pid: 18420, processName: 'node.exe',
      commandLine: 'node vite --port 5173', creationTime: '2026-12-25T01:00:00Z',
      cwd: 'D:\\code\\mh\\mh_admin_suite', projectId: 'proj-admin', projectName: 'mh_admin_suite',
      entryId: 'ent-admin', ownership: 'owned', url: 'http://127.0.0.1:5173',
    },
    {
      port: 8000, pid: 9348, processName: 'python.exe',
      commandLine: 'python -m uvicorn app.main:app --reload --port 8000 --host 127.0.0.1', creationTime: '2026-12-25T01:05:00Z',
      cwd: 'D:\\code\\mh\\mh_server_api', projectId: 'proj-server', projectName: 'mh_server_api',
      entryId: 'ent-server', ownership: 'external', url: 'http://127.0.0.1:8000/docs',
    },
  ];

  const logsMap = {
    'ent-admin': { lines: ['VITE ready in 400ms'], records: [{ seq: 1, text: 'VITE ready in 400ms', ts: now }] },
    'ent-server': { lines: ['Uvicorn running on http://127.0.0.1:8000'], records: [{ seq: 1, text: 'Uvicorn running on http://127.0.0.1:8000', ts: now }] },
  };

  const calls = {
    start: [],
    stop: [],
    launchSave: [],
    hubSave: [],
    killExternal: [],
    openFolder: [],
    analyzeLaunch: [],
    openProject: [],
    backToEditor: 0,
  };

  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://myide.test' });
  const w = dom.window;
  if (opts.layoutMode) {
    try { w.localStorage.setItem('myide-ph-layout', opts.layoutMode); } catch {}
  }

  w.myIDE = {
    openFolder: async (purpose) => {
      calls.openFolder.push(purpose);
      return 'D:\\code\\picked_root';
    },
    projectHub: {
      load: async () => ({ ok: true, data: JSON.parse(JSON.stringify(hubData)) }),
      save: async (data) => {
        calls.hubSave.push(JSON.parse(JSON.stringify(data)));
        Object.assign(hubData, JSON.parse(JSON.stringify(data)));
        return { ok: true, data: JSON.parse(JSON.stringify(hubData)) };
      },
      scan: async () => ({ ok: true, data: JSON.parse(JSON.stringify(hubData)), addedIds: [] }),
      ports: async () => ({ ok: true, ports: JSON.parse(JSON.stringify(portsList)) }),
      killExternal: async (payload) => {
        calls.killExternal.push(payload);
        portsList = portsList.filter((p) => Number(p.pid) !== Number(payload.pid));
        delete launchStatus['ent-server'];
        return { ok: true };
      },
      analyzeLaunch: async (projectPath) => {
        calls.analyzeLaunch.push(projectPath);
        return {
          ok: true,
          suggestion: {
            name: '移动端 H5 调试',
            command: 'pnpm dev:h5 --port 5175',
            port: 5175,
            openUrl: 'http://127.0.0.1:5175',
          },
        };
      },
    },
    launch: {
      config: async () => JSON.parse(JSON.stringify(launchCfg)),
      save: async (cfg) => {
        calls.launchSave.push(JSON.parse(JSON.stringify(cfg)));
        launchCfg = JSON.parse(JSON.stringify(cfg));
        return JSON.parse(JSON.stringify(launchCfg));
      },
      start: async (entry) => {
        calls.start.push(entry.id);
        launchStatus[entry.id] = { alive: true, processAlive: true, by: 'proc', ownership: 'owned', canStop: true, pid: 33333 };
        return { ok: true };
      },
      stop: async (entry) => {
        calls.stop.push(entry.id);
        launchStatus[entry.id] = { alive: false, processAlive: false, ownership: 'none', canStop: false };
        portsList = portsList.filter((p) => p.entryId !== entry.id);
        return { ok: true };
      },
      restart: async (entry) => {
        calls.stop.push(entry.id);
        calls.start.push(entry.id);
        return { ok: true };
      },
      status: async () => (opts.statusAsArray
        ? Object.entries(launchStatus).map(([id, v]) => ({ id, ...v }))
        : JSON.parse(JSON.stringify(launchStatus))),
      logs: async (id) => logsMap[id] || { lines: [], records: [] },
      clearLogs: async (id) => { logsMap[id] = { lines: [], records: [] }; return { ok: true }; },
      openUrl: () => {},
      getKeep: async () => launchCfg.keepOnExit,
      setKeep: async (v) => { launchCfg.keepOnExit = Boolean(v); return true; },
      onChanged: () => () => {},
    },
  };

  w.App = {
    getDevProjects: () => opts.openDevProjects || [],
    openProject: async (p) => {
      calls.openProject.push(p);
      return opts.openProjectResult !== undefined ? opts.openProjectResult : true;
    },
    backToEditor: () => { calls.backToEditor += 1; },
  };

  w.eval(jsSource);
  return {
    dom, w, calls,
    q: (id) => w.document.getElementById(id),
    qa: (sel) => Array.from(w.document.querySelectorAll(sel)),
    close: () => {
      try { if (w.ProjectHub && typeof w.ProjectHub.hide === 'function') w.ProjectHub.hide(); } catch {}
      dom.window.close();
    },
  };
}

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

(async () => {
  await test('静态铁律：零硬编码色值、无 .ph-avatar、无 Win32_Process、保留隐藏/特异性守卫', () => {
    const hexRe = /#[0-9a-fA-F]{3,8}\b/g;
    assert.deepEqual(cssSource.match(hexRe) || [], [], 'project-hub.css 不得含硬编码十六进制色值');
    assert.deepEqual(jsSource.match(hexRe) || [], [], 'project-hub.js 不得含硬编码十六进制色值');
    assert.equal(/ph-avatar/.test(cssSource + jsSource), false);
    assert.equal(/Win32_Process/.test(cssSource + jsSource), false);
    assert.match(cssSource, /#ph-modal-root\[hidden\]/);
    assert.match(cssSource, /:where\(#project-hub-main,/);
    assert.match(cssSource, /theme-light-family/);
    assert.match(cssSource, /\.ph-cards-stage\s*\{[\s\S]*flex-direction:\s*column/);
    assert.match(cssSource, /\.ph-card-drawer\s*\{[\s\S]*border-top:/);
    assert.match(cssSource, /\.ph-drawer-resizer\s*\{/);
    assert.match(cssSource, /\.ph-sb-ports\s*\{/);
    assert.match(cssSource, /\.ph-group-section\s*\{/);
    assert.match(cssSource, /\.ph-tree-group\s*\{/);
    assert.match(cssSource, /#ph-strip-badge[\s\S]*background:\s*var\(--green\)/, '#ph-strip-badge 位于工具条内必须直接引用全局 var(--green)');
    assert.match(stylesSource, /#toolbar #ph-topbar-service[\s\S]*-webkit-app-region:\s*no-drag/, 'styles.css 必须放行 #ph-topbar-service no-drag');
    assert.match(cssSource, /\.ph-svc-anchor[\s\S]*-webkit-app-region:\s*no-drag/);
    assert.match(cssSource, /\.ph-top-ports-btn[\s\S]*-webkit-app-region:\s*no-drag/);
    assert.match(cssSource, /\.ph-svc-pill-btn[\s\S]*-webkit-app-region:\s*no-drag/);
    assert.equal(/--ph-bg-console:\s*var\(--code-bg/.test(cssSource), false, '深色终端底色不得引用偏亮的 --code-bg');
    assert.match(cssSource, /body\.ph-active #content[\s\S]*box-shadow:\s*none/);
    assert.ok(html.indexOf('id="ph-topbar-service"') > html.indexOf('id="navigation-forward"'), '#ph-topbar-service 应靠右侧主题/设置区放置');
    assert.ok(html.indexOf('id="ph-topbar-service"') < html.indexOf('id="btn-theme"'));
    assert.match(appSrc, /hasProjectHub && sideTool === 'launch'/);
    assert.match(appSrc, /getDevProjects:\s*\(\)\s*=>\s*knownDevProjects\(\)/);
  });

  await test('唯一主入口 #tool-launch 且默认卡片总览；切双栏列表后按统一分组树展示且去掉独立项目组 Tab', async () => {
    const f = makeFixture();
    await f.w.ProjectHub.show();
    await wait(() => f.qa('.ph-proj-card').length === 3);
    assert.equal(f.q('tool-launch').getAttribute('aria-label'), '项目与服务');
    assert.ok(f.q('ph-strip-badge'));
    assert.ok(f.q('panel-launch'));
    assert.ok(f.q('launch-main'));
    assert.equal(f.qa('[data-ph-scope="groups"], [data-ph-card-scope="groups"]').length, 0, '不应再有独立的项目组 Tab');
    assert.equal(f.q('ph-nav-island').hidden, true, '默认进入卡片总览时隐藏左栏');
    assert.ok(f.q('ph-btn-ports'), '端口监控按钮应存在');
    assert.ok(f.q('statusbar').contains(f.q('ph-btn-ports')), '端口监控应位于底部状态栏');
    assert.match(f.q('ph-btn-ports').textContent, /端口/, '底部状态栏端口监控应带清晰文字标签');
    assert.equal(f.q('ph-topbar-service').hidden, true, '项目与服务视图内不得占用全局顶栏');

    // 切双栏列表
    f.q('ph-card-mode-list').click();
    await wait(() => f.qa('.ph-nav-item').length === 3 && f.q('ph-console-body') !== null);
    assert.equal(f.qa('.ph-tree-group').length, 1, '双栏列表同步按统一分组渲染');
    assert.equal(f.q('ph-console-body') !== null, true, '右侧主画布应展示全高日志控制台');
    f.close();
  });

  await test('卡片模式点卡保留卡片墙并在右侧滑出抽屉，支持放大/还原、原地切卡与 Esc 关闭；去噪不渲染原始命令行', async () => {
    const f = makeFixture();
    await f.w.ProjectHub.show();
    await wait(() => f.qa('.ph-proj-card').length === 3);
    assert.equal(f.q('ph-nav-island').hidden, true, '卡片模式下隐藏左侧栏');
    assert.equal(f.q('ph-card-drawer').hidden, true, '默认不展开右侧日志抽屉');
    assert.equal(f.qa('.ph-card-cmd').length, 0, '卡片上不得渲染原始命令行字符串');
    const serverCard = f.qa('.ph-proj-card').find((el) => el.dataset.phCard === 'proj-server');
    assert.ok(serverCard);
    assert.ok(serverCard.querySelector('.ph-badge'), '每张卡片应包含专属识别徽章');
    assert.equal(serverCard.textContent.includes('uvicorn app.main:app'), false, '卡片文案不应包含原始启动命令');
    assert.equal(serverCard.querySelector('[data-ph-stop]'), null, '外部进程卡片严禁直接停止');
    assert.match(serverCard.textContent, /查看端口/);
    serverCard.click();
    await wait(() => f.q('ph-card-drawer').hidden === false && f.q('ph-card-drawer').textContent.includes('mh_server_api'));
    assert.equal(f.q('ph-nav-island').hidden, true, '抽屉展开时不得切回双栏列表');
    assert.equal(f.qa('.ph-proj-card').length, 3, '左侧卡片墙必须保留可见');
    assert.equal(f.qa('.ph-proj-card.selected')[0].dataset.phCard, 'proj-server');
    assert.ok(f.q('ph-console-body'), '底部终端面板应展示实时日志');
    const resizer = f.q('ph-drawer-resizer');
    assert.ok(resizer, '底部终端面板应包含顶边拖拽调高手柄');
    resizer.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientY: 500 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { bubbles: true, clientY: 420 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mouseup', { bubbles: true, clientY: 420 }));
    assert.equal(f.q('ph-card-drawer').style.getPropertyValue('--ph-drawer-h'), '380px');
    assert.equal(f.w.localStorage.getItem('ph.cardDrawerHeight'), '380');
    resizer.dispatchEvent(new f.w.MouseEvent('dblclick', { bubbles: true }));
    assert.equal(f.q('ph-card-drawer').style.getPropertyValue('--ph-drawer-h'), '300px');
    assert.equal(f.w.localStorage.getItem('ph.cardDrawerHeight'), '300');

    // 原地切卡
    f.qa('.ph-proj-card').find((el) => el.dataset.phCard === 'proj-admin').click();
    await wait(() => f.q('ph-card-drawer').textContent.includes('mh_admin_suite'));
    assert.equal(f.qa('.ph-proj-card.selected')[0].dataset.phCard, 'proj-admin');

    // 放大与 Esc 分层收起（先退出放大，再关闭抽屉）
    f.q('ph-drawer-expand').click();
    assert.equal(f.q('ph-card-drawer').classList.contains('expanded'), true);
    f.w.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape' }));
    assert.equal(f.q('ph-card-drawer').classList.contains('expanded'), false);
    assert.equal(f.q('ph-card-drawer').hidden, false);
    f.w.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape' }));
    await wait(() => f.q('ph-card-drawer').hidden === true);
    f.close();
  });

  await test('列表模式统一分组树支持折叠、无旧横条成员表；全部停止跳过外部进程', async () => {
    const f = makeFixture({ layoutMode: 'list' });
    await f.w.ProjectHub.show();
    await wait(() => f.qa('.ph-tree-group').length === 1 && f.qa('.ph-nav-item').length === 3);
    assert.equal(f.q('ph-group-members'), null, '不得再渲染旧版宽横条成员表');
    assert.equal(f.qa('.ph-group-tabs-inline').length, 0, '不得再渲染旧版横向成员标签条');
    assert.ok(f.q('ph-console-body'), '右侧直接展示 100% 全高服务日志');
    f.qa('[data-ph-toggle-grp]')[0].click();
    assert.equal(f.qa('.ph-tree-group.collapsed').length, 1, '组标题点击应可折叠');
    f.qa('[data-ph-toggle-grp]')[0].click();
    assert.equal(f.qa('.ph-tree-group.collapsed').length, 0);
    f.qa('[data-ph-sec-stop]')[0].click();
    await wait(() => f.calls.stop.length === 1 && f.q('ph-toast-wrap').textContent.includes('跳过 1 项外部进程'));
    assert.deepEqual(f.calls.stop, ['ent-admin']);
    f.close();
  });

  await test('卡片模式全部视图直接按统一分组完整展示全部成员卡片（无截断），点击展开右侧抽屉并保留卡片墙', async () => {
    const f = makeFixture({
      hubData: {
        version: 1,
        scanRoots: [],
        maxDepth: 3,
        excludeRules: [],
        projects: [
          { id: 'p1', name: '一体机', path: 'D:\\c\\p1', note: '', stacks: [], candidates: [] },
          { id: 'p2', name: '医疗终端', path: 'D:\\c\\p2', note: '', stacks: [], candidates: [] },
          { id: 'p3', name: '平台后台', path: 'D:\\c\\p3', note: '', stacks: [], candidates: [] },
          { id: 'p4', name: '机构后台', path: 'D:\\c\\p4', note: '', stacks: [], candidates: [] },
        ],
        groups: [{ id: 'grp-4', name: '心理', entryIds: ['e1', 'e2', 'e3', 'e4'] }],
        updatedAt: Date.now(),
      },
      launchCfg: {
        apiOrigins: [],
        keepOnExit: true,
        entries: [
          { id: 'e1', projectId: 'p1', name: '一体机', command: 'pnpm dev', cwd: 'D:\\c\\p1', port: 5173 },
          { id: 'e2', projectId: 'p2', name: '医疗终端', command: 'pnpm dev', cwd: 'D:\\c\\p2', port: 5174 },
          { id: 'e3', projectId: 'p3', name: '平台后台', command: 'pnpm dev', cwd: 'D:\\c\\p3', port: 5301 },
          { id: 'e4', projectId: 'p4', name: '机构后台', command: 'pnpm dev', cwd: 'D:\\c\\p4', port: 5302 },
        ],
      },
      launchStatus: {},
      portsList: [],
    });
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('.ph-group-section').length === 1);
      assert.equal(f.qa('.ph-proj-card').length, 4, '分组区块应完整横排 4 个成员卡片，不得截断');
      assert.equal(f.q('ph-card-drawer').hidden, true, '默认不常驻空日志抽屉');
      f.qa('.ph-proj-card')[3].click();
      await wait(() => f.q('ph-card-drawer').hidden === false && f.q('ph-card-drawer').textContent.includes('机构后台'));
      assert.equal(f.qa('.ph-proj-card').length, 4, '点击成员卡后左侧卡片墙继续保留');
      assert.equal(f.q('ph-nav-island').hidden, true);
    } finally { f.close(); }
  });

  await test('顶栏右上角端口监控原地切换 480px 强杀确认并传递 { pid, creationTime, port }', async () => {
    const f = makeFixture();
    await f.w.ProjectHub.show();
    await wait(() => !!f.q('ph-btn-ports'));
    f.q('ph-btn-ports').click();
    await wait(() => f.qa('[data-ph-port-kill]').length === 1);
    f.qa('[data-ph-port-kill]')[0].click();
    await wait(() => !!f.w.document.querySelector('.ph-modal-480'));
    assert.equal(f.qa('.ph-modal').length, 1, '严禁弹窗叠加弹窗');
    assert.match(f.q('ph-modal-root').textContent, /返回列表/);
    f.q('ph-m-ok').click();
    await wait(() => f.calls.killExternal.length === 1);
    assert.deepEqual({ ...f.calls.killExternal[0] }, {
      pid: 9348,
      creationTime: '2026-12-25T01:05:00Z',
      port: 8000,
    });
    f.close();
  });

  await test('常规启停静默无 Toast，且点击/启停不改变列表顺序', async () => {
    const f = makeFixture({ layoutMode: 'list' });
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('.ph-nav-item').length === 3);
      const before = f.qa('.ph-nav-item').map((el) => el.dataset.phNavProj);
      f.q('ph-act-stop').click();
      await wait(() => f.calls.stop.includes('ent-admin') && !!f.q('ph-act-start'));
      assert.deepEqual(f.qa('.ph-nav-item').map((el) => el.dataset.phNavProj), before);
      f.q('ph-act-start').click();
      await wait(() => f.calls.start.includes('ent-admin') && !!f.q('ph-act-stop'));
      assert.deepEqual(f.qa('.ph-nav-item').map((el) => el.dataset.phNavProj), before);
      assert.equal(f.q('ph-toast-wrap').hidden, true, '常规启停零 Toast');
    } finally { f.close(); }
  });

  await test('编辑配置弹窗支持原生选文件夹与删除撤销；扫描目录移除支持撤销', async () => {
    const f = makeFixture({ layoutMode: 'list' });
    await f.w.ProjectHub.show();
    await wait(() => !!f.q('ph-act-edit'));
    f.q('ph-act-edit').click();
    await wait(() => !!f.q('ph-ed-pick-dir'));
    f.q('ph-ed-pick-dir').click();
    await wait(() => f.calls.openFolder.includes('project-hub-dir') && f.q('ph-ed-cwd').value === 'D:\\code\\picked_root');
    f.q('ph-ed-delete').click();
    await wait(() => !!f.q('ph-toast-undo-btn'));
    f.q('ph-toast-undo-btn').click();
    await wait(() => f.calls.launchSave.length >= 2);

    f.q('ph-btn-scan-settings').click();
    await wait(() => f.qa('[data-ph-rm-root]').length === 2);
    f.qa('[data-ph-rm-root]')[0].click();
    await wait(() => f.qa('[data-ph-rm-root]').length === 1 && !!f.q('ph-toast-undo-btn'));
    f.q('ph-toast-undo-btn').click();
    await wait(() => f.qa('[data-ph-rm-root]').length === 2);
    f.close();
  });

  await test('未配置项目支持一键采纳候选与 AI 识别启动方式', async () => {
    const f = makeFixture({ layoutMode: 'list' });
    await f.w.ProjectHub.show();
    await wait(() => f.qa('.ph-nav-item').length === 3);
    f.qa('[data-ph-nav-proj="proj-mobile"]')[0].click();
    await wait(() => !!f.q('ph-btn-ai'));
    f.q('ph-btn-ai').click();
    await wait(() => !!f.q('ph-btn-adopt-ai'));
    f.q('ph-btn-adopt-ai').click();
    await wait(() => f.calls.launchSave.length === 1 && f.calls.start.length === 1);
    assert.ok(f.calls.launchSave[0].entries.some((e) => e.command.includes('5175')));
    f.close();
  });

  await test('不自动注入已打开目录，仅在导入目录弹窗中手动勾选加入；随机系统端口不虚增角标', async () => {
    const extraPorts = Array.from({ length: 40 }, (_, i) => ({
      port: 49000 + i, pid: 1000 + i, processName: 'svchost.exe', ownership: 'external',
    }));
    const f = makeFixture({
      layoutMode: 'list',
      hubData: { version: 1, scanRoots: [], maxDepth: 3, excludeRules: [], projects: [], groups: [], appearances: {}, updatedAt: 0 },
      portsList: [
        { port: 5173, pid: 18420, processName: 'node.exe', cwd: 'D:\\code\\mh\\mh_admin_suite', ownership: 'owned' },
        ...extraPorts,
      ],
      openDevProjects: ['D:\\code\\my_opened_repo', 'D:\\code'],
      statusAsArray: true,
    });
    await f.w.ProjectHub.show();
    await wait(() => f.qa('.ph-nav-item').length === 2);
    const txt = f.q('ph-nav-scroll').textContent;
    assert.match(txt, /Admin Dev/);
    assert.match(txt, /API Server/);
    assert.doesNotMatch(txt, /my_opened_repo/, '当前已打开的目录不得自动混入主列表');
    assert.equal(Number(f.q('ph-strip-badge').textContent) <= 3, true, '随机系统端口不得虚增角标');

    // 打开「导入目录」弹窗勾选导入
    f.q('ph-btn-scan-settings').click();
    await wait(() => f.qa('[data-ph-open-cand]').length === 2);
    const targetCb = f.qa('[data-ph-open-cand]').find((cb) => cb.value === 'D:\\code\\my_opened_repo');
    assert.ok(targetCb);
    targetCb.checked = true;
    f.q('ph-import-open-btn').click();
    await wait(() => f.qa('.ph-nav-item').length === 3 && f.q('ph-nav-scroll').textContent.includes('my_opened_repo'));
    f.close();
  });

  await test('外观自定义：预设图片自动匹配、编辑切换预设/色板与上传图片持久化渲染 .ph-badge-img', async () => {
    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const f = makeFixture({
      hubData: {
        version: 1,
        scanRoots: [],
        maxDepth: 3,
        excludeRules: [],
        projects: [],
        groups: [],
        appearances: {
          'ent-img': { kind: 'image', imageData: tinyPng, color: 'violet' },
        },
        updatedAt: Date.now(),
      },
      launchCfg: {
        apiOrigins: [],
        keepOnExit: true,
        entries: [
          { id: 'scrcpy01', name: '手机投屏 (scrcpy)', category: '手机工具', command: 'scrcpy.exe', cwd: 'C:\\scrcpy', port: 0 },
          { id: 'ent-img', name: '自定义封面服务', category: '自研工具', command: 'node app.js', cwd: 'D:\\work\\img', port: 3000 },
        ],
      },
      launchStatus: {},
      portsList: [],
    });
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('.ph-proj-card').length === 2 && f.qa('.ph-group-section').length === 2);
      const imgEl = f.w.document.querySelector('.ph-badge-img');
      assert.ok(imgEl && imgEl.getAttribute('src') === tinyPng, '已上传自定义图片必须渲染为 .ph-badge-img');

      // 打开手机投屏编辑弹窗切换预设图标与色板并保存
      const editBtn = f.qa('[data-ph-card-edit]').find((b) => b.dataset.phCardEdit.includes('scrcpy01'));
      assert.ok(editBtn);
      editBtn.click();
      await wait(() => !!f.q('ph-ap-preview'));
      f.qa('[data-ph-preset-pick="bolt"]')[0].click();
      f.qa('[data-ph-tone-pick="orange"]')[0].click();
      f.q('ph-edit-form').dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true }));
      await wait(() => f.calls.hubSave.length >= 1);
      const lastHub = f.calls.hubSave[f.calls.hubSave.length - 1];
      assert.deepEqual(lastHub.appearances.scrcpy01, { kind: 'preset', presetId: 'bolt', color: 'orange' });
    } finally { f.close(); }
  });

  await test('代码视图 62px 顶栏胶囊打开浮层并拉起底部日志抽屉；键盘 / 与 Esc 分层响应', async () => {
    const f = makeFixture({ layoutMode: 'list' });
    await f.w.ProjectHub.show();
    await wait(() => f.q('ph-strip-badge').textContent === '2');
    f.w.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: '/' }));
    f.w.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: '/' }));
    assert.equal(f.w.document.activeElement.id, 'ph-search');
    f.q('ph-btn-ports').click();
    await wait(() => f.q('ph-modal-root').hidden === false);
    f.w.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape' }));
    assert.equal(f.q('ph-modal-root').hidden, true);

    f.w.ProjectHub.hide();
    f.w.ProjectHub.syncActiveProject('D:\\code\\mh\\mh_admin_suite');
    await wait(() => !!f.q('ph-svc-pill-btn'));
    f.q('ph-svc-pill-btn').click();
    await wait(() => !!f.q('ph-svc-popover'));
    f.w.document.querySelector('[data-ph-pop="log"]').click();
    await wait(() => f.q('ph-code-log-drawer').hidden === false);
    assert.match(f.q('ph-code-log-drawer').textContent, /VITE ready in 400ms/);
    f.close();
  });

  await test('P0 回归：「打开代码」在列表与卡片模式均调用 openProject + backToEditor，失败时不退出总览', async () => {
    const f = makeFixture({ layoutMode: 'list' });
    try {
      await f.w.ProjectHub.show();
      await wait(() => !!f.q('ph-act-code'));
      f.q('ph-act-code').click();
      await wait(() => f.calls.openProject.length === 1 && f.calls.backToEditor === 1);
      f.q('ph-mode-cards').click();
      await wait(() => f.qa('[data-ph-card-code]').length >= 1);
      f.qa('[data-ph-card-code]')[0].click();
      await wait(() => f.calls.openProject.length === 2 && f.calls.backToEditor === 2);
    } finally { f.close(); }

    const f2 = makeFixture({ layoutMode: 'list', openProjectResult: false });
    try {
      await f2.w.ProjectHub.show();
      await wait(() => !!f2.q('ph-act-code'));
      f2.q('ph-act-code').click();
      await tick(30);
      assert.equal(f2.calls.openProject.length, 1);
      assert.equal(f2.calls.backToEditor, 0, 'openProject 返回 false 时不得调 backToEditor');
    } finally { f2.close(); }
  });

  await test('P1 回归：卡片模式搜索输入不重建 #ph-card-search 节点（保护 IME 组合态与光标）', async () => {
    const f = makeFixture();
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('.ph-proj-card').length === 3);
      const inpBefore = f.q('ph-card-search');
      inpBefore.focus();
      inpBefore.value = 'server';
      inpBefore.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      await wait(() => f.qa('.ph-proj-card').length === 1);
      assert.equal(f.q('ph-card-search'), inpBefore, '输入过滤不得重建 input DOM 节点');
      assert.equal(f.w.document.activeElement, inpBefore);
    } finally { f.close(); }
  });

  await test('P1 回归：模态框打开及 contenteditable 聚焦时拦截 /、↑/↓、Enter 穿透', async () => {
    const f = makeFixture({ layoutMode: 'list' });
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('.ph-nav-item').length === 3);
      const initialTitle = f.w.document.querySelector('.ph-detail-title').textContent;
      f.q('ph-btn-ports').click();
      await wait(() => f.q('ph-modal-root').hidden === false);
      f.w.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: '/' }));
      f.w.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'ArrowDown' }));
      f.w.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter' }));
      await tick(25);
      assert.notEqual(f.w.document.activeElement && f.w.document.activeElement.id, 'ph-search', '弹窗打开时 / 不得抢焦点');
      assert.equal(f.w.document.querySelector('.ph-detail-title').textContent, initialTitle, '弹窗打开时 ↓/Enter 不得切换背后项目');
      f.w.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape' }));
      await wait(() => f.q('ph-modal-root').hidden === true);

      const ce = f.w.document.createElement('div');
      ce.setAttribute('contenteditable', 'true');
      Object.defineProperty(ce, 'isContentEditable', { value: true });
      f.w.document.body.appendChild(ce);
      ce.focus();
      f.w.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: '/' }));
      f.w.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'ArrowDown' }));
      assert.equal(f.w.document.activeElement, ce, 'contenteditable 聚焦时不得触发快捷键');
      assert.equal(f.w.document.querySelector('.ph-detail-title').textContent, initialTitle);
    } finally { f.close(); }
  });

  await test('P1 回归：首次 show() 校正 selectedEntryId 归属并在首屏渲染真实运行日志', async () => {
    const f = makeFixture({ layoutMode: 'list' });
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.q('ph-console-body') && f.q('ph-console-body').textContent.includes('VITE ready in 400ms'));
      assert.doesNotMatch(f.q('ph-main-island').textContent, /终端日志\s*0\s*行/, '首屏不得因 stale selectedEntryId 显示 0 行');
    } finally { f.close(); }
  });

  await test('P1/P2 回归：日志级别拆分不把 WARN 染红、URL 安全链接化、详情头无空备注占位、body.ph-active 与状态栏运行计数', async () => {
    const f = makeFixture({
      layoutMode: 'list',
      hubData: { version: 1, scanRoots: [], maxDepth: 3, excludeRules: [], projects: [], groups: [], appearances: {}, updatedAt: 0 },
      launchCfg: {
        apiOrigins: [],
        keepOnExit: true,
        entries: [
          { id: 'ent-raw', name: 'Legacy Service', command: 'node app.js', cwd: 'D:\\work\\svc-alpha', port: 9001 },
        ],
      },
      launchStatus: {
        'ent-raw': { alive: true, processAlive: true, by: 'proc', ownership: 'owned', canStop: true, pid: 5511 },
      },
      portsList: [],
    });
    const opened = [];
    f.w.myIDE.launch.openUrl = (u) => opened.push(u);
    f.w.myIDE.launch.logs = async () => ({
      records: [
        { ts: Date.now(), stream: 'stderr', text: 'WARNING slow query <script>alert(1)</script> http://127.0.0.1:9001/docs?a=1&b=2' },
        { ts: Date.now(), stream: 'stdout', text: 'INFO server listening http://127.0.0.1:9001' },
      ],
    });
    try {
      await f.w.ProjectHub.show();
      await wait(() => !!f.q('ph-console-body') && f.qa('.ph-log-lvl').length === 2);
      assert.equal(f.w.document.body.classList.contains('ph-active'), true);
      assert.equal(f.q('ph-main-island').textContent.includes('点击添加备注'), false, '无备注时详情头不得展示空占位文案');
      const warnLine = f.qa('.ph-log-line')[0];
      assert.equal(warnLine.classList.contains('stderr'), false, 'stderr 中的 WARN 行不得染红');
      assert.ok(warnLine.querySelector('.ph-log-lvl.warn'));
      assert.match(warnLine.querySelector('.ph-log-msg').textContent, /^slow query/, 'WARNING 前缀必须完整剥离，不得残留 ING');
      assert.equal(f.q('ph-console-body').querySelector('script'), null, '日志必须先转义防止 XSS');
      const link = warnLine.querySelector('.ph-log-link');
      assert.ok(link, '日志 URL 必须渲染为可点击链接');
      const bodyBefore = f.q('ph-console-body');
      const clickEv = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
      link.dispatchEvent(clickEv);
      assert.equal(clickEv.defaultPrevented, true, '详情页日志 .ph-log-link 点击必须 preventDefault 阻止 href="#" 跳转');
      assert.equal(f.q('ph-console-body'), bodyBefore, '点击日志链接不得多余重建 #ph-console-body');
      assert.equal(opened[0], 'http://127.0.0.1:9001/docs?a=1&b=2');

      assert.equal(f.q('ph-nav-scroll').querySelector('.ph-nav-item-sub'), null, '无备注且非外部/未配置条目不应重复显示多余副标题');

      assert.equal(f.q('ph-sb-running').hidden, false);
      assert.match(f.q('ph-sb-running').textContent, /1 个服务运行中/);

      f.w.ProjectHub.hide();
      assert.equal(f.w.document.body.classList.contains('ph-active'), false);
    } finally { f.close(); }
  });

  await test('P0 回归：列表模式分组树下日志 .ph-log-link 点击同样 preventDefault 且不重建控制台', async () => {
    const f = makeFixture({ layoutMode: 'list' });
    const opened = [];
    f.w.myIDE.launch.openUrl = (u) => opened.push(u);
    f.w.myIDE.launch.logs = async () => ({
      records: [{ ts: Date.now(), stream: 'stdout', text: 'OK Ready at http://127.0.0.1:5173/dashboard' }],
    });
    try {
      await f.w.ProjectHub.show();
      await wait(() => !!f.q('ph-console-body') && !!f.q('ph-console-body').querySelector('.ph-log-link'));
      const bodyBefore = f.q('ph-console-body');
      const link = bodyBefore.querySelector('.ph-log-link');
      const clickEv = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
      link.dispatchEvent(clickEv);
      assert.equal(clickEv.defaultPrevented, true, '分组树日志 .ph-log-link 必须 preventDefault');
      assert.equal(f.q('ph-console-body'), bodyBefore, '点击日志链接不得多余重建控制台');
      assert.equal(opened[0], 'http://127.0.0.1:5173/dashboard');
    } finally { f.close(); }
  });

  await test('全面排查回归：base-controls.css 含搜索栏单层框守卫', () => {
    const baseControls = fs.readFileSync(path.join(rootDir, 'renderer/themes/base-controls.css'), 'utf8');
    assert.match(baseControls, /\.ph-search-box\s+\.ph-search-input[\s\S]*border:\s*0\s*!important/);
    assert.match(baseControls, /\.ph-search-box\s+\.ph-search-input[\s\S]*box-shadow:\s*none\s*!important/);
  });

  await test('全面排查回归：by=port 但 ownership=owned 必须识别为自有托管可停止；同端口共享服务不串台且计数精确', async () => {
    const f = makeFixture({
      hubData: { version: 1, scanRoots: [], maxDepth: 3, excludeRules: [], projects: [], groups: [], appearances: {}, updatedAt: 0 },
      launchCfg: {
        apiOrigins: [],
        keepOnExit: true,
        entries: [
          { id: 'xiaozhi01', name: '小智桌面副屏桥接', category: '硬件工具', command: 'pwsh start.ps1', cwd: 'D:\\iot\\xiaozhi-pc-bridge', port: 18765, readiness: { mode: 'port', timeoutSeconds: 15 } },
          { id: 'osu-manager01', name: 'osu!Manager', category: '自研工具', command: 'python -m backend.server', cwd: 'D:\\game\\osu-manager', port: 18765, openUrl: 'http://127.0.0.1:18765', openInInternalBrowser: true, readiness: { mode: 'http', url: 'http://127.0.0.1:18765/api/health', expectJsonOk: true, timeoutSeconds: 20 } },
        ],
      },
      launchStatus: {
        xiaozhi01: { alive: true, by: 'port', ownership: 'owned', processAlive: true, portResponding: true, canStop: true, pid: 27212 },
        'osu-manager01': { alive: true, by: 'port', ownership: 'none', processAlive: false, portResponding: true, canStop: false, pid: 0 },
      },
      portsList: [
        { port: 18765, pid: 20800, processName: 'python.exe', commandLine: 'python -m bridge', creationTime: '2026-12-25T17:22:27.5095230Z', cwd: 'D:\\iot\\xiaozhi-pc-bridge', entryId: 'xiaozhi01', projectName: '小智桌面副屏桥接', ownership: 'owned' },
      ],
    });
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('.ph-proj-card').length === 2);
      const xzCard = f.qa('.ph-proj-card').find((el) => el.textContent.includes('小智桌面副屏桥接'));
      const osuCard = f.qa('.ph-proj-card').find((el) => el.textContent.includes('osu!Manager'));
      assert.ok(xzCard && xzCard.classList.contains('run'), 'xiaozhi01 应显示为自有托管运行中');
      assert.ok(xzCard.querySelector('[data-ph-stop="xiaozhi01"]'), 'xiaozhi01 应直接显示停止按钮，不得误判外部');
      assert.ok(osuCard && osuCard.classList.contains('idle'), '共享端口已被 xiaozhi01 占用时 osu!Manager 不得误报运行中');
      assert.equal(f.q('ph-strip-badge').textContent, '1', '角标运行计数必须严格为 1');
    } finally { f.close(); }
  });

  await test('全面排查回归：外部进程强杀严格取同源 ports 快照字段，且编辑保存保留 readiness 对象与 stopCommand，openInInternalBrowser 走内置浏览器', async () => {
    const f = makeFixture({
      hubData: { version: 1, scanRoots: [], maxDepth: 3, excludeRules: [], projects: [], groups: [], appearances: {}, updatedAt: 0 },
      launchCfg: {
        apiOrigins: [],
        keepOnExit: true,
        entries: [
          {
            id: 'ditto-wsl',
            name: 'Ditto 数字人',
            category: '自研工具',
            command: 'wsl.exe start',
            stopCommand: 'wsl.exe stop',
            cwd: 'D:\\ai\\ditto',
            port: 8020,
            openUrl: 'http://127.0.0.1:8020/client/preview',
            openInInternalBrowser: true,
            readiness: { mode: 'http', url: 'http://127.0.0.1:8020/healthz', expectReadyState: true, timeoutSeconds: 120 },
          },
        ],
      },
      launchStatus: {
        'ditto-wsl': { alive: true, by: 'port', ownership: 'external', processAlive: true, portResponding: true, canStop: false, pid: 11111 },
      },
      portsList: [
        { port: 8020, pid: 22222, processName: 'wslrelay.exe', commandLine: 'wslrelay --port 8020', creationTime: '2026-12-25T18:10:00.0000000Z', cwd: 'D:\\ai\\ditto', entryId: 'ditto-wsl', ownership: 'external' },
      ],
    });
    const browserCalls = [];
    const shownTools = [];
    f.w.BrowserPanel = { newTab: (url, title) => browserCalls.push({ url, title }) };
    f.w.App.showTool = (tool) => shownTools.push(tool);
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('.ph-proj-card').length === 1);

      // 1. 点击卡片打开页面应走内置浏览器
      f.qa('[data-ph-open-url]')[0].click();
      assert.deepEqual(shownTools, ['browser']);
      assert.deepEqual(browserCalls, [{ url: 'http://127.0.0.1:8020/client/preview', title: 'Ditto 数字人' }]);

      // 2. 编辑服务并保存应完整保留 readiness 对象与 stopCommand
      f.qa('[data-ph-card-edit]')[0].click();
      await wait(() => !!f.q('ph-ed-ready'));
      assert.equal(f.q('ph-ed-ready').value, 'http', '编辑弹窗必须正确反显 http 就绪模式');
      assert.equal(f.q('ph-ed-internal-browser').classList.contains('on'), true, '内置浏览器开关应反显开启');
      f.q('ph-edit-form').dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true }));
      await wait(() => f.calls.launchSave.length === 1);
      const savedEntry = f.calls.launchSave[0].entries[0];
      assert.deepEqual(savedEntry.readiness, { mode: 'http', url: 'http://127.0.0.1:8020/healthz', expectReadyState: true, timeoutSeconds: 120 });
      assert.equal(savedEntry.stopCommand, 'wsl.exe stop');
      assert.equal(savedEntry.openInInternalBrowser, true);

      // 3. 切到抽屉点击「结束外部进程」，强杀参数 pid/creationTime/port 必须全部同源来自 ports 快照 (pid=22222, 而非 st.pid=11111)
      f.qa('.ph-proj-card')[0].click();
      await wait(() => !!f.q('ph-act-ext-kill'));
      f.q('ph-act-ext-kill').click();
      await wait(() => !!f.q('ph-m-ok'));
      f.q('ph-m-ok').click();
      await wait(() => f.calls.killExternal.length === 1);
      assert.deepEqual({ ...f.calls.killExternal[0] }, {
        pid: 22222,
        creationTime: '2026-12-25T18:10:00.0000000Z',
        port: 8020,
      });
    } finally { f.close(); }
  });

  console.log(`\nproject-hub-dom.test.js: ${passed} passed`);
  process.exit(process.exitCode || 0);
})();
