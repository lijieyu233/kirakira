const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const presets = require('../src/main/launch/launch-presets');
const launchReadiness = require('../src/main/launch/launch-readiness');
const launchService = require('../src/main/launch/launch-service');
const quickLaunchService = require('../src/main/launch/quick-launch-service');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-launch-presets-'));
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

function touch(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, 'fixture');
  return filePath;
}

(async () => {
  try {
    await test('未检测到本机安装时返回空预设，不向新环境注入死条目', () => {
      const emptyDir = path.join(root, 'empty-env');
      fs.mkdirSync(emptyDir, { recursive: true });
      const opts = { platform: 'win32', env: {}, localAppData: emptyDir, homedir: emptyDir, repoDirs: [path.join(emptyDir, 'missing')] };
      assert.equal(presets.detectLive2DStudio(opts), null);
      assert.deepEqual(presets.buildLaunchPresets(opts), []);
      const base = quickLaunchService.defaults();
      assert.deepEqual(presets.buildQuickLaunchConfig(base, opts), base);
    });

    await test('检测优先级：环境变量覆盖 > %LOCALAPPDATA% 解压版 > 最新便携版 > 工作区兜底', () => {
      const box = path.join(root, 'priority');
      const localAppData = path.join(box, 'Local');
      const repoDir = path.join(box, 'repo');
      const runner = touch(path.join(repoDir, 'scripts', 'run-electron-app.mjs'));
      const baseOpts = { platform: 'win32', env: {}, localAppData, homedir: box, repoDirs: [repoDir] };

      // 仅存在脚本兜底
      let hit = presets.detectLive2DStudio(baseOpts);
      assert.equal(hit.mode, 'node');
      assert.equal(hit.cwd, repoDir);
      assert.equal(hit.command, 'node scripts/run-electron-app.mjs');
      assert.ok(fs.existsSync(runner));

      // LocalAppData 便携版按版本倒序优先
      const oldPortable = touch(path.join(localAppData, 'Live2DStudio', 'Live2DStudio-1.0.0.exe'));
      const newPortable = touch(path.join(localAppData, 'Live2DStudio', 'Live2DStudio-1.2.0.exe'));
      hit = presets.detectLive2DStudio(baseOpts);
      assert.equal(hit.exePath, newPortable);
      assert.equal(hit.cwd, path.dirname(oldPortable));
      assert.equal(hit.command, '"' + newPortable + '"');

      // LocalAppData 解压版优先于便携版
      const unpacked = touch(path.join(localAppData, 'Live2DStudio', 'Live2D Studio.exe'));
      hit = presets.detectLive2DStudio(baseOpts);
      assert.equal(hit.exePath, unpacked);

      // 显式环境变量最高优先
      const custom = touch(path.join(box, 'custom', 'Live2DStudio-custom.exe'));
      hit = presets.detectLive2DStudio({ ...baseOpts, env: { KIRAKIRA_LIVE2D_STUDIO_EXE: custom } });
      assert.equal(hit.exePath, custom);
    });

    await test('launch-service 首次无配置返回 Live2D Studio 预设；用户保存/清空后不再复活预设', () => {
      const box = path.join(root, 'launch-svc');
      const cfgDir = path.join(box, '.myide');
      const localAppData = path.join(box, 'Local');
      const exe = touch(path.join(localAppData, 'Live2DStudio', 'Live2DStudio-1.0.0.exe'));

      const prevDir = launchService.paths().configDir;
      try {
        launchService.setConfigDir(cfgDir);
        launchService.setPresetProvider(() => presets.buildLaunchPresets({
          platform: 'win32', env: {}, localAppData, homedir: box, repoDirs: [],
        }));

        const initial = launchService.loadConfig();
        assert.equal(initial.entries.length, 1);
        assert.equal(initial.entries[0].id, presets.LIVE2D_STUDIO_LAUNCH_ID);
        assert.equal(initial.entries[0].name, 'Live2D Studio');
        assert.equal(initial.entries[0].category, '自研工具');
        assert.equal(initial.entries[0].cwd, path.dirname(exe));
        assert.equal(initial.entries[0].command, '"' + exe + '"');
        assert.deepEqual(initial.entries[0].readiness, { mode: 'none' });
        assert.equal(fs.existsSync(launchService.paths().configFile), false);

        // 用户主动删除并保存空列表后，不得重新复活预设
        launchService.saveConfig({ apiOrigins: initial.apiOrigins, entries: [], keepOnExit: false });
        const afterClear = launchService.loadConfig();
        assert.deepEqual(afterClear.entries, []);
      } finally {
        launchService.setPresetProvider(null);
        launchService.setConfigDir(prevDir);
      }
    });

    await test('quick-launch-service 接入默认配置适配器：首次加载包含 Live2D Studio，删除保存后保持空列表', async () => {
      const box = path.join(root, 'quick-svc');
      const file = path.join(box, 'quick-launch.json');
      const localAppData = path.join(box, 'Local');
      const exe = touch(path.join(localAppData, 'Live2DStudio', 'Live2DStudio-1.0.0.exe'));

      const svc = quickLaunchService.createService(file, {
        defaultConfig: (base) => presets.buildQuickLaunchConfig(base, {
          platform: 'win32', env: {}, localAppData, homedir: box, repoDirs: [],
        }),
      });
      const first = await svc.load();
      assert.equal(first.ok, true);
      assert.equal(first.config.entries.length, 1);
      assert.equal(first.config.entries[0].id, presets.LIVE2D_STUDIO_QUICK_ID);
      assert.equal(first.config.entries[0].name, 'Live2D Studio');
      assert.equal(first.config.entries[0].target, exe);
      assert.equal(first.config.entries[0].cwd, path.dirname(exe));
      assert.equal(first.config.groups[0].name, '自研工具');
      assert.equal(fs.existsSync(file), false);

      // 删除保存后持久化生效
      const next = { ...first.config, entries: [] };
      const saved = await svc.save(next, first.version);
      assert.equal(saved.ok, true);
      const reloaded = await svc.load();
      assert.equal(reloaded.ok, true);
      assert.deepEqual(reloaded.config.entries, []);
    });

    await test('Ditto 1080p 预设发现：环境变量覆盖与同级目录自动发现、WSL路径转换、启动项及三张网页快捷卡片', () => {
      assert.equal(presets.winPathToWslPath('D:\\document\\code\\ditto\\scripts\\start_wsl_1080p.sh'), '/mnt/d/document/code/ditto/scripts/start_wsl_1080p.sh');
      assert.equal(presets.winPathToWslPath('/mnt/d/foo/bar.sh'), '/mnt/d/foo/bar.sh');

      const box = path.join(root, 'ditto-preset');
      const dittoRoot = path.join(box, 'ditto-talkinghead-benchmark');
      touch(path.join(dittoRoot, 'scripts', 'start_wsl_1080p.sh'));
      touch(path.join(dittoRoot, 'scripts', 'stop_wsl_1080p.sh'));

      const envHit = presets.detectDitto1080p({
        platform: 'win32',
        env: { KIRAKIRA_DITTO_ROOT: dittoRoot },
        dittoRepoDirs: [],
      });
      assert.ok(envHit);
      assert.equal(envHit.root, path.normalize(dittoRoot));
      assert.equal(envHit.port, 8020);
      assert.match(envHit.command, /^wsl\.exe -d Ditto-TRT -- bash "\/mnt\/[a-z]\/.*\/scripts\/start_wsl_1080p\.sh"$/);
      assert.match(envHit.stopCommand, /^wsl\.exe -d Ditto-TRT -- bash "\/mnt\/[a-z]\/.*\/scripts\/stop_wsl_1080p\.sh"$/);
      assert.deepEqual(envHit.readiness, {
        mode: 'http',
        url: 'http://127.0.0.1:8020/healthz',
        expectReadyState: true,
        timeoutSeconds: 120,
      });

      const entries = presets.buildLaunchPresets({
        platform: 'win32',
        env: { KIRAKIRA_DITTO_ROOT: dittoRoot },
        localAppData: path.join(box, 'empty-local'),
        homedir: box,
        repoDirs: [],
      });
      assert.equal(entries.length, 1);
      assert.equal(entries[0].id, presets.DITTO_1080P_LAUNCH_ID);
      assert.equal(entries[0].name, 'Ditto 数字人 (1080p)');
      assert.equal(entries[0].category, '自研工具');
      assert.equal(entries[0].port, 8020);
      assert.equal(entries[0].openUrl, 'http://127.0.0.1:8020/client/preview');
      assert.equal(entries[0].stopCommand, envHit.stopCommand);
      assert.deepEqual(entries[0].extraUrls, [
        { label: '实时交互', url: 'http://127.0.0.1:8020/client/preview' },
        { label: '管理后台', url: 'http://127.0.0.1:8020/admin' },
        { label: '控制台', url: 'http://127.0.0.1:8020/console' },
      ]);

      const base = quickLaunchService.defaults();
      const ql = presets.buildQuickLaunchConfig(base, {
        platform: 'win32',
        env: {},
        localAppData: path.join(box, 'empty-local'),
        homedir: box,
        repoDirs: [],
        dittoRepoDirs: [dittoRoot],
      });
      const devGroup = ql.groups.find((g) => g.id === presets.LIVE2D_STUDIO_GROUP_ID);
      assert.ok(devGroup && devGroup.name === '自研工具');
      assert.deepEqual(
        ql.entries.map((e) => [e.id, e.name, e.type, e.target, e.groupId]),
        [
          ['qdev_ditto_client', 'Ditto 实时交互', 'web', 'http://127.0.0.1:8020/client/preview', 'group-dev-tools'],
          ['qdev_ditto_admin', 'Ditto 管理后台', 'web', 'http://127.0.0.1:8020/admin', 'group-dev-tools'],
          ['qdev_ditto_console', 'Ditto 控制台', 'web', 'http://127.0.0.1:8020/console', 'group-dev-tools'],
        ]
      );
      // 幂等：再次合入不重复添加
      const qlAgain = presets.buildQuickLaunchConfig(ql, {
        platform: 'win32',
        env: {},
        localAppData: path.join(box, 'empty-local'),
        homedir: box,
        repoDirs: [],
        dittoRepoDirs: [dittoRoot],
      });
      assert.equal(qlAgain.entries.length, 3);
    });

    await test('AGY 限额跑批预设发现：环境变量覆盖与同级目录自动发现、服务进程与快速启动卡片（幂等）', () => {
      const box = path.join(root, 'agy-runner-preset');
      const agyRoot = path.join(box, 'agy-runner');
      touch(path.join(agyRoot, 'src', 'server.mjs'));

      const envHit = presets.detectAgyRunner({
        platform: 'win32',
        env: { KIRAKIRA_AGY_RUNNER_DIR: agyRoot },
        agyRunnerRepoDirs: [],
      });
      assert.ok(envHit);
      assert.equal(envHit.root, path.normalize(agyRoot));
      assert.equal(envHit.port, 18799);
      assert.equal(envHit.command, 'node src/server.mjs');
      assert.equal(envHit.openUrl, 'http://127.0.0.1:18799');
      assert.deepEqual(envHit.readiness, {
        mode: 'http',
        url: 'http://127.0.0.1:18799/healthz',
        expectReadyState: true,
        timeoutSeconds: 15,
      });

      const entries = presets.buildLaunchPresets({
        platform: 'win32',
        env: { KIRAKIRA_AGY_RUNNER_DIR: agyRoot },
        localAppData: path.join(box, 'empty-local'),
        homedir: box,
        repoDirs: [],
      });
      assert.equal(entries.length, 1);
      assert.equal(entries[0].id, presets.AGY_RUNNER_LAUNCH_ID);
      assert.equal(entries[0].name, 'AGY 限额跑批');
      assert.equal(entries[0].category, '自研工具');
      assert.equal(entries[0].cwd, path.normalize(agyRoot));
      assert.equal(entries[0].command, 'node src/server.mjs');
      assert.equal(entries[0].port, 18799);
      assert.equal(entries[0].openUrl, 'http://127.0.0.1:18799');
      assert.deepEqual(entries[0].readiness, envHit.readiness);

      const base = quickLaunchService.defaults();
      const ql = presets.buildQuickLaunchConfig(base, {
        platform: 'win32',
        env: {},
        localAppData: path.join(box, 'empty-local'),
        homedir: box,
        repoDirs: [],
        agyRunnerRepoDirs: [agyRoot],
      });
      const devGroup = ql.groups.find((g) => g.id === presets.LIVE2D_STUDIO_GROUP_ID);
      assert.ok(devGroup && devGroup.name === '自研工具');
      assert.deepEqual(
        ql.entries.map((e) => [e.id, e.name, e.type, e.target, e.groupId]),
        [['qdev_agy_runner', 'AGY 限额跑批', 'web', 'http://127.0.0.1:18799', 'group-dev-tools']]
      );

      // 幂等：再次合入不重复添加
      const qlAgain = presets.buildQuickLaunchConfig(ql, {
        platform: 'win32',
        env: {},
        localAppData: path.join(box, 'empty-local'),
        homedir: box,
        repoDirs: [],
        agyRunnerRepoDirs: [agyRoot],
      });
      assert.equal(qlAgain.entries.length, 1);
    });

    await test('osu!Manager 预设发现：venv-backend 优先/uv 回退、expectJsonOk 探活、内置浏览器与独立窗卡片（幂等且通过校验）', () => {
      const box = path.join(root, 'osu-manager-preset');
      const osuRoot = path.join(box, 'osu-manager');
      const emptyLocal = path.join(box, 'empty-local');
      fs.mkdirSync(emptyLocal, { recursive: true });

      // 缺少 backend/server.py 时不注入
      assert.equal(presets.detectOsuManager({
        platform: 'win32',
        env: {},
        localAppData: emptyLocal,
        homedir: box,
        osuManagerRepoDirs: [osuRoot],
      }), null);

      touch(path.join(osuRoot, 'backend', 'server.py'));

      // 无 venv-backend 时回退 uv 命令，无 vbs 时不生成独立窗卡片
      const uvHit = presets.detectOsuManager({
        platform: 'win32',
        env: { KIRAKIRA_OSU_MANAGER_DIR: osuRoot, KIRAKIRA_OSU_MANAGER_PORT: '19876' },
        localAppData: emptyLocal,
        homedir: box,
        osuManagerRepoDirs: [],
      });
      assert.ok(uvHit);
      assert.equal(uvHit.root, path.normalize(osuRoot));
      assert.equal(uvHit.port, 19876);
      assert.equal(uvHit.pythonPath, '');
      assert.equal(
        uvHit.command,
        'uv run --no-project --python 3.12 --with fastapi --with uvicorn --with pythonnet --with pillow python -m backend.server --host 127.0.0.1 --port 19876'
      );
      assert.equal(uvHit.openUrl, 'http://127.0.0.1:19876');
      assert.equal(uvHit.openInInternalBrowser, true);
      assert.equal(uvHit.desktopTarget, '');
      assert.deepEqual(uvHit.readiness, {
        mode: 'http',
        url: 'http://127.0.0.1:19876/api/health',
        expectJsonOk: true,
        timeoutSeconds: 20,
      });
      // 核验探活规则与 osu!Manager /api/health 返回格式 {"ok": true} 精准匹配
      const normalizedRule = launchReadiness.normalizeRule({ readiness: uvHit.readiness });
      assert.equal(launchReadiness.evaluateHttpResponse(normalizedRule, { ok: true, status: 200, body: '{"ok": true}' }), true);
      assert.equal(launchReadiness.evaluateHttpResponse(normalizedRule, { ok: true, status: 200, body: '{"ok": false}' }), false);

      const qlNoVbs = presets.buildQuickLaunchConfig(quickLaunchService.defaults(), {
        platform: 'win32',
        env: {},
        localAppData: emptyLocal,
        homedir: box,
        repoDirs: [],
        osuManagerRepoDirs: [osuRoot],
      });
      assert.deepEqual(
        qlNoVbs.entries.map((e) => [e.id, e.name, e.type, e.target, e.openInInternalBrowser, e.groupId]),
        [['qdev_osu_manager', 'osu!Manager', 'web', 'http://127.0.0.1:18765', true, 'group-dev-tools']]
      );

      // 存在 venv-backend 与 启动 osu-manager.vbs 时优先 venv python 并生成两张卡片
      const localAppData = path.join(box, 'Local');
      const venvPy = touch(path.join(localAppData, 'osu-manager', 'venv-backend', 'Scripts', 'python.exe'));
      const vbsPath = touch(path.join(osuRoot, '启动 osu-manager.vbs'));
      const entries = presets.buildLaunchPresets({
        platform: 'win32',
        env: { KIRAKIRA_OSU_MANAGER_DIR: osuRoot },
        localAppData,
        homedir: box,
        repoDirs: [],
      });
      assert.equal(entries.length, 1);
      assert.equal(entries[0].id, presets.OSU_MANAGER_LAUNCH_ID);
      assert.equal(entries[0].name, 'osu!Manager');
      assert.equal(entries[0].category, '自研工具');
      assert.equal(entries[0].cwd, path.normalize(osuRoot));
      assert.equal(entries[0].command, `"${venvPy}" -m backend.server --host 127.0.0.1 --port 18765`);
      assert.equal(entries[0].port, 18765);
      assert.equal(entries[0].openUrl, 'http://127.0.0.1:18765');
      assert.equal(entries[0].openInInternalBrowser, true);
      assert.deepEqual(entries[0].readiness, {
        mode: 'http',
        url: 'http://127.0.0.1:18765/api/health',
        expectJsonOk: true,
        timeoutSeconds: 20,
      });

      const ql = presets.buildQuickLaunchConfig(quickLaunchService.defaults(), {
        platform: 'win32',
        env: {},
        localAppData,
        homedir: box,
        repoDirs: [],
        osuManagerRepoDirs: [osuRoot],
      });
      const validated = quickLaunchService.validate(ql);
      assert.deepEqual(
        validated.entries.map((e) => [e.id, e.name, e.type, e.target, e.openInInternalBrowser || false, e.groupId]),
        [
          ['qdev_osu_manager', 'osu!Manager', 'web', 'http://127.0.0.1:18765/', true, 'group-dev-tools'],
          ['qdev_osu_manager_desktop', 'osu!Manager (独立窗)', 'app', vbsPath, false, 'group-dev-tools'],
        ]
      );

      // 幂等：再次合入不重复添加
      const qlAgain = presets.buildQuickLaunchConfig(validated, {
        platform: 'win32',
        env: {},
        localAppData,
        homedir: box,
        repoDirs: [],
        osuManagerRepoDirs: [osuRoot],
      });
      assert.equal(qlAgain.entries.length, 2);
    });

    console.log(`启动预设：${passed} 通过 / 0 失败`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
