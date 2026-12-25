const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const rootDir = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(rootDir, 'renderer/index.html'), 'utf8');
const cssSource = fs.readFileSync(path.join(rootDir, 'renderer/project-hub.css'), 'utf8');
const jsSource = fs.readFileSync(path.join(rootDir, 'renderer/project-hub.js'), 'utf8');

const tick = (ms = 12) => new Promise((r) => setTimeout(r, ms));
const wait = async (fn) => {
  for (let i = 0; i < 200; i++) {
    if (fn()) return;
    await tick(5);
  }
  throw new Error('等待界面状态超时');
};

function makeFixture() {
  const now = Date.now();
  const hubData = {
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
        category: '心理健康',
        pinned: true,
        stacks: ['Vue 3', 'Vite'],
        branch: 'dev',
        dirty: 1,
        lastCommitAt: now - 3 * 60000,
        candidates: [],
      },
      {
        id: 'proj-server',
        name: 'mh_server_api',
        path: 'D:\\code\\mh\\mh_server_api',
        note: '业务接口服务',
        category: '心理健康',
        pinned: true,
        stacks: ['Python', 'FastAPI'],
        branch: 'main',
        dirty: 0,
        lastCommitAt: now - 10 * 60000,
        candidates: [],
      },
      {
        id: 'proj-mobile',
        name: 'mh_mobile_app',
        path: 'D:\\code\\mh\\mh_mobile_app',
        note: '移动端 H5',
        category: '心理健康',
        pinned: false,
        stacks: ['Vue 3', 'Capacitor'],
        branch: 'feat/sync',
        dirty: 2,
        lastCommitAt: now - 30 * 60000,
        candidates: [{ name: '预览服务', command: 'pnpm preview --port 4174', port: 4174, reason: 'package.json' }],
      },
      {
        id: 'proj-lab',
        name: 'audio-emotion-lab',
        path: 'D:\\code\\tools\\audio-emotion-lab',
        note: '语音情绪分析',
        category: '实验归档',
        pinned: false,
        stacks: ['Python', 'PyTorch'],
        branch: 'exp/v2',
        dirty: 0,
        lastCommitAt: now - 86400000,
        candidates: [],
      },
    ],
    groups: [
      { id: 'grp-mh', name: '心理健康联调组', members: ['proj-admin', 'proj-server', 'proj-mobile'] },
    ],
    updatedAt: now,
  };

  let launchCfg = {
    apiOrigins: [],
    keepOnExit: true,
    entries: [
      { id: 'ent-admin', name: 'Admin Dev', command: 'pnpm dev', cwd: 'D:\\code\\mh\\mh_admin_suite', port: 5173, openUrl: 'http://127.0.0.1:5173' },
      { id: 'ent-server', name: 'API Server', command: 'uvicorn app.main:app --port 8000', cwd: 'D:\\code\\mh\\mh_server_api', port: 8000, openUrl: 'http://127.0.0.1:8000/docs' },
    ],
  };

  let launchStatus = {
    'ent-admin': { alive: true, processAlive: true, by: 'proc', ownership: 'owned', canStop: true, pid: 18420 },
    'ent-server': { alive: true, processAlive: false, by: 'port', ownership: 'external', canStop: false, pid: 9348 },
  };

  let portsList = [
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
    'ent-admin': { version: 1, generation: 'g1', runId: 'r1', lines: ['VITE ready in 400ms'], records: [{ seq: 1, text: 'VITE ready in 400ms', ts: now }] },
  };

  const calls = {
    start: [],
    stop: [],
    restart: [],
    launchSave: [],
    hubSave: [],
    killExternal: [],
    openUrl: [],
    analyzeLaunch: [],
    openProject: [],
    showTool: [],
  };

  let changedCb = null;
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://myide.test' });
  const w = dom.window;

  w.myIDE = {
    projectHub: {
      load: async () => ({ ok: true, data: JSON.parse(JSON.stringify(hubData)) }),
      save: async (data) => {
        calls.hubSave.push(JSON.parse(JSON.stringify(data)));
        Object.assign(hubData, JSON.parse(JSON.stringify(data)));
        return { ok: true, data: JSON.parse(JSON.stringify(hubData)) };
      },
      scan: async () => ({ ok: true, data: JSON.parse(JSON.stringify(hubData)), addedIds: [] }),
      gitRefresh: async () => ({ ok: true, updates: {} }),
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
            name: '情绪分析接口',
            command: 'python -m uvicorn serve.api:app --port 8088',
            port: 8088,
            openUrl: 'http://127.0.0.1:8088/docs',
            source: 'README.md 第 28 行',
          },
        };
      },
      paths: async () => ({ configDir: 'C:\\mock\\.myide', hubFile: 'C:\\mock\\.myide\\project-hub.json' }),
    },
    launch: {
      config: async () => JSON.parse(JSON.stringify(launchCfg)),
      save: async (cfg, expected) => {
        calls.launchSave.push({ cfg: JSON.parse(JSON.stringify(cfg)), expected });
        launchCfg = JSON.parse(JSON.stringify(cfg));
        return JSON.parse(JSON.stringify(launchCfg));
      },
      start: async (entry) => {
        calls.start.push(entry.id);
        launchStatus[entry.id] = { alive: true, processAlive: true, by: 'proc', ownership: 'owned', canStop: true, pid: 33333 };
        return { ok: true, accepted: true };
      },
      stop: async (entry) => {
        calls.stop.push(entry.id);
        launchStatus[entry.id] = { alive: false, processAlive: false, by: 'none', ownership: 'owned', canStop: false, pid: 0 };
        portsList = portsList.filter((p) => p.entryId !== entry.id);
        return { ok: true };
      },
      restart: async (entry) => {
        calls.restart.push(entry.id);
        return { ok: true };
      },
      status: async () => JSON.parse(JSON.stringify(launchStatus)),
      logs: async (id) => logsMap[id] || { version: 0, generation: null, runId: null, lines: [], records: [] },
      clearLogs: async (id) => { logsMap[id] = { version: 1, generation: 'g1', runId: 'r1', lines: [], records: [] }; return { ok: true }; },
      openUrl: async (u) => { calls.openUrl.push(u); },
      onChanged: (cb) => { changedCb = cb; return () => { changedCb = null; }; },
    },
  };

  w.App = {
    openProject: (p) => calls.openProject.push(p),
    showTool: (t) => calls.showTool.push(t),
  };

  w.eval(jsSource);
  return {
    dom, w, calls,
    emitChanged: () => changedCb && changedCb({}),
    setStatus: (id, st) => { launchStatus[id] = st; },
    addEntry: (e) => { launchCfg.entries.push(e); },
    q: (id) => w.document.getElementById(id),
    qa: (s) => [...w.document.querySelectorAll(s)],
    close: () => {
      w.ProjectHub.hide();
      dom.window.close();
    },
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  await test('静态铁律：零硬编码十六进制色值、无 .ph-avatar、无 Win32_Process 术语', () => {
    const hexRe = /#[0-9a-fA-F]{3,8}\b/g;
    assert.deepEqual(cssSource.match(hexRe) || [], [], 'project-hub.css 不得含硬编码十六进制色值');
    assert.deepEqual(jsSource.match(hexRe) || [], [], 'project-hub.js 不得含硬编码十六进制色值');
    assert.equal(/\.ph-avatar|ph-avatar/.test(cssSource + jsSource), false, '不得存在装饰性字母头像');
    assert.equal(/Win32_Process/.test(cssSource + jsSource), false, '不得向用户暴露 Win32_Process');
  });

  await test('唯一主入口 #tool-launch 且无重复 Hub 入口按钮；保留旧版 DOM 锚点', () => {
    const f = makeFixture();
    try {
      const stripBtn = f.q('tool-launch');
      assert.ok(stripBtn, '存在 #tool-launch');
      assert.equal(stripBtn.getAttribute('aria-label'), '项目与服务');
      assert.ok(f.q('ph-strip-badge'), '存在运行计数角标');
      assert.ok(f.q('panel-launch'), '保留旧版 #panel-launch');
      assert.ok(f.q('launch-main'), '保留旧版 #launch-main');
      assert.ok(f.q('project-hub-main'), '存在 #project-hub-main');
      assert.equal(f.w.document.querySelectorAll('#toolbar [id*="project-hub"], #statusbar [id*="project-hub"]').length, 0, '顶栏/状态栏无重复入口');
    } finally {
      f.close();
    }
  });

  await test('外部进程卡片仅显示「查看端口」且禁止直接「停止」', async () => {
    const f = makeFixture();
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('.ph-proj-card').length === 4);
      const serverCard = f.qa('.ph-proj-card').find((el) => el.dataset.phCard === 'proj-server');
      assert.ok(serverCard, '找到外部服务卡片');
      assert.match(serverCard.textContent, /外部 :8000/);
      assert.match(serverCard.textContent, /查看端口/);
      assert.equal(serverCard.querySelector('[data-ph-stop]'), null, '外部卡片严禁显示直接停止按钮');
    } finally {
      f.close();
    }
  });

  await test('项目组「全部停止」仅停止托管项、跳过外部进程并弹出单一提醒 Toast', async () => {
    const f = makeFixture();
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('[data-ph-group-stop]').length === 1);
      f.qa('[data-ph-group-stop]')[0].click();
      await wait(() => f.calls.stop.length === 1 && f.q('ph-toast-wrap').textContent.includes('跳过 1 项外部进程'));
      assert.deepEqual(f.calls.stop, ['ent-admin'], '仅停止 owned 服务');
      assert.match(f.q('ph-toast-wrap').textContent, /已停止 1 项，跳过 1 项外部进程/);
    } finally {
      f.close();
    }
  });

  await test('常规启动静默无 Toast，且点击/启停卡片绝不改变列表顺序', async () => {
    const f = makeFixture();
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('.ph-proj-card').length === 4);
      const before = f.qa('.ph-proj-card').map((el) => el.dataset.phCard);
      const adminCard = f.qa('.ph-proj-card').find((el) => el.dataset.phCard === 'proj-admin');
      adminCard.querySelector('[data-ph-stop]').click();
      await wait(() => {
        const card = f.qa('.ph-proj-card').find((el) => el.dataset.phCard === 'proj-admin');
        return f.calls.stop.includes('ent-admin') && card && !!card.querySelector('[data-ph-start]');
      });
      const afterStop = f.qa('.ph-proj-card').map((el) => el.dataset.phCard);
      assert.deepEqual(afterStop, before, '停止后顺序保持稳定');

      const adminCard2 = f.qa('.ph-proj-card').find((el) => el.dataset.phCard === 'proj-admin');
      adminCard2.querySelector('[data-ph-start]').click();
      await wait(() => {
        const card = f.qa('.ph-proj-card').find((el) => el.dataset.phCard === 'proj-admin');
        return f.calls.start.includes('ent-admin') && card && !!card.querySelector('[data-ph-stop]');
      });
      const afterStart = f.qa('.ph-proj-card').map((el) => el.dataset.phCard);
      assert.deepEqual(afterStart, before, '启动后顺序保持稳定');

      f.qa('.ph-proj-card')[2].click();
      await tick(20);
      const afterClick = f.qa('.ph-proj-card').map((el) => el.dataset.phCard);
      assert.deepEqual(afterClick, before, '点击选中后顺序保持稳定');
      assert.equal(f.q('ph-toast-wrap').children.length, 0, '常规启停零 Toast');
    } finally {
      f.close();
    }
  });

  await test('搜索时隐藏项目组，无匹配时显示「清空筛选」按钮并可恢复', async () => {
    const f = makeFixture();
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('.ph-proj-card').length === 4);
      assert.equal(f.q('ph-groups-section').hidden, false);
      const input = f.q('ph-search');
      input.value = 'no-such-project-xyz';
      input.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      assert.equal(f.q('ph-groups-section').hidden, true, '搜索期间隐藏项目组');
      assert.ok(f.q('ph-empty-clear-btn'), '空态显示清空筛选按钮');
      f.q('ph-empty-clear-btn').click();
      assert.equal(input.value, '');
      assert.equal(f.qa('.ph-proj-card').length, 4, '清空筛选后恢复列表');
    } finally {
      f.close();
    }
  });

  await test('扫描目录移除后支持 Toast「撤销」恢复并写回配置', async () => {
    const f = makeFixture();
    try {
      await f.w.ProjectHub.show();
      await wait(() => !!f.q('ph-btn-scan-settings'));
      f.q('ph-btn-scan-settings').click();
      await wait(() => f.qa('[data-ph-rm-root]').length === 2);
      f.qa('[data-ph-rm-root]')[0].click();
      await wait(() => f.qa('[data-ph-rm-root]').length === 1 && !!f.dom.window.document.querySelector('.ph-toast-undo'));
      f.dom.window.document.querySelector('.ph-toast-undo').click();
      await wait(() => f.qa('[data-ph-rm-root]').length === 2);
      assert.equal(f.calls.hubSave.length >= 2, true);
    } finally {
      f.close();
    }
  });

  await test('端口监控同框原位切换 480px 强杀确认并传递 { pid, creationTime, port }', async () => {
    const f = makeFixture();
    try {
      await f.w.ProjectHub.show();
      await wait(() => !!f.q('ph-btn-ports'));
      f.q('ph-btn-ports').click();
      await wait(() => f.qa('[data-ph-port-kill]').length === 1);
      f.qa('[data-ph-port-kill]')[0].click();
      await wait(() => !!f.dom.window.document.querySelector('.ph-modal-480'));
      const modalText = f.q('ph-modal-root').textContent;
      assert.match(modalText, /返回列表/);
      assert.match(modalText, /该进程非 KiraKira 启动/);
      assert.equal(/Win32_Process/.test(modalText), false);
      assert.equal(f.w.document.querySelectorAll('.ph-modal').length, 1, '严禁弹窗叠加弹窗');
      f.q('ph-m-ok').click();
      await wait(() => f.calls.killExternal.length === 1);
      assert.deepEqual({ ...f.calls.killExternal[0] }, {
        pid: 9348,
        creationTime: '2026-12-25T01:05:00Z',
        port: 8000,
      });
    } finally {
      f.close();
    }
  });

  await test('采纳自动探测候选与 AI 识别确认均调用 launch.save', async () => {
    const f = makeFixture();
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('[data-ph-adopt]').length === 1);
      f.qa('[data-ph-adopt]')[0].click();
      await wait(() => f.calls.launchSave.length === 1);
      assert.ok(f.calls.launchSave[0].cfg.entries.some((e) => e.command.includes('4174')));

      f.qa('[data-ph-ai]')[0].click();
      await wait(() => !!f.q('ph-m-ok'));
      f.q('ph-m-ok').click();
      await wait(() => f.calls.launchSave.length === 2);
      assert.ok(f.calls.launchSave[1].cfg.entries.some((e) => e.command.includes('8088')));
    } finally {
      f.close();
    }
  });

  await test('代码视图顶栏紧凑胶囊打开 Popover 并拉起底部日志抽屉', async () => {
    const f = makeFixture();
    try {
      f.w.ProjectHub.init();
      await wait(() => f.q('ph-strip-badge').textContent === '2');
      f.w.ProjectHub.syncActiveProject('D:\\code\\mh\\mh_admin_suite');
      f.w.ProjectHub.hide();
      assert.equal(f.q('ph-topbar-service').hidden, false);
      const pill = f.q('ph-svc-pill-btn');
      assert.ok(pill);
      assert.match(pill.textContent, /:5173/);
      pill.click();
      await wait(() => !!f.q('ph-svc-popover'));
      f.dom.window.document.querySelector('[data-ph-pop="log"]').click();
      await wait(() => f.q('ph-code-log-drawer').hidden === false);
      assert.match(f.q('ph-code-log-drawer').textContent, /VITE ready in 400ms/);
    } finally {
      f.close();
    }
  });

  await test('键盘导航：/ 聚焦搜索、↑/↓ 移动焦点、Enter 展开详情、Esc 逐层关闭', async () => {
    const f = makeFixture();
    try {
      await f.w.ProjectHub.show();
      await wait(() => f.qa('.ph-proj-card').length === 4);
      f.w.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: '/', bubbles: true }));
      assert.equal(f.w.document.activeElement.id, 'ph-search');
      f.w.document.activeElement.blur();

      f.w.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      assert.ok(f.dom.window.document.querySelector('.ph-proj-card.ph-kb-focus'));
      f.w.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      assert.equal(f.q('ph-inspector').hidden, false);

      f.q('ph-btn-ports').click();
      await wait(() => f.q('ph-modal-root').hidden === false);
      f.w.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assert.equal(f.q('ph-modal-root').hidden, true, 'Esc 第一层关闭弹窗');
      assert.equal(f.q('ph-inspector').hidden, false, '详情抽屉仍保留');

      f.w.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assert.equal(f.q('ph-inspector').hidden, true, 'Esc 第二层关闭详情抽屉');
      assert.equal(/\bundefined\b|\bnull\b/.test(f.q('project-hub-main').textContent), false, '界面无 null/undefined 泄露');
    } finally {
      f.close();
    }
  });

  await test('兼容 launch.status 数组返回值并守卫 hidden 遮罩与 :where 按钮特异性', async () => {
    assert.match(cssSource, /#ph-modal-root\[hidden\]/, '必须直接匹配 #ph-modal-root[hidden] 防止透明遮罩拦截点击');
    assert.match(cssSource, /:where\(#project-hub-main,/, '按钮重置必须包在 :where() 内以免压过 .ph-btn.*');
    assert.match(cssSource, /theme-light-family/, '必须适配 KiraKira 真实浅色主题类 theme-light-family');
    const f = makeFixture();
    try {
      f.w.myIDE.launch.status = async () => [
        { id: 'e-admin', alive: true, processAlive: true, ownership: 'owned', canStart: false, canStop: true, phase: 'running', pid: 18420 },
        { id: 'e-server', alive: true, processAlive: true, ownership: 'external', canStart: false, canStop: false, phase: 'running', pid: 9348 },
      ];
      await f.w.ProjectHub.show();
      await wait(() => f.q('ph-strip-badge').textContent === '2');
      assert.match(f.w.document.querySelector('[data-ph-card="proj-admin"]').textContent, /:5173/);
      assert.match(f.w.document.querySelector('[data-ph-card="proj-server"]').textContent, /外部 :8000/);
    } finally {
      f.close();
    }
  });

  await test('空项目台账时仍完整展示原有 launch.json 服务，且未匹配随机端口不虚增角标', async () => {
    const f = makeFixture();
    try {
      f.w.myIDE.projectHub.load = async () => ({
        ok: true,
        data: { version: 1, scanRoots: [], maxDepth: 3, excludeRules: ['node_modules'], projects: [], groups: [], updatedAt: 0 },
      });
      f.w.myIDE.projectHub.ports = async () => ({
        ok: true,
        ports: [
          { port: 5173, pid: 1001, processName: 'node.exe', commandLine: 'pnpm dev', creationTime: '2026-12-25T01:00:00Z', cwd: 'D:\\code\\mh\\mh_admin_suite', projectId: '', projectName: 'mh_admin_suite', entryId: 'e-admin', ownership: 'owned', url: 'http://127.0.0.1:5173' },
          ...Array.from({ length: 40 }, (_, i) => ({
            port: 49000 + i, pid: 2000 + i, processName: 'randomapp.exe', commandLine: '', creationTime: '2026-12-25T01:00:00Z', cwd: '', projectId: '', projectName: '', entryId: '', ownership: 'external', url: `http://127.0.0.1:${49000 + i}`,
          })),
        ],
      });
      await f.w.ProjectHub.show();
      await wait(() => f.qa('.ph-proj-card').length >= 2);
      const text = f.q('project-hub-main').textContent;
      assert.match(text, /Admin Dev/);
      assert.match(text, /API Server/);
      // 角标只计入 running launch 条目与已关联项目的外部端口，不包含 40 个未匹配随机系统端口
      assert.equal(Number(f.q('ph-strip-badge').textContent) <= 5, true, `角标被未匹配端口虚增: ${f.q('ph-strip-badge').textContent}`);

      // 端口监控默认仅展示开发/已关联端口，可切换「显示全部」
      f.q('ph-btn-ports').click();
      await wait(() => !!f.q('ph-m-toggle-ports') && f.w.document.querySelectorAll('.ph-port-row:not(.head)').length === 1);
      f.q('ph-m-toggle-ports').click();
      await wait(() => f.w.document.querySelectorAll('.ph-port-row:not(.head)').length === 41);
      f.q('ph-m-close').click();

      // 验证 app.js 在 ProjectHub 启用时彻底屏蔽旧 #panel-launch
      const appSrc = fs.readFileSync(path.join(rootDir, 'renderer/app.js'), 'utf8');
      assert.match(appSrc, /hasProjectHub && sideTool === 'launch'/);
      assert.match(appSrc, /if \(panelLaunch\) panelLaunch\.classList\.add\('hidden'\)/);
    } finally {
      f.close();
    }
  });

  console.log(`\nproject-hub-dom: ${passed} passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
