const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const presets = require('../src/main/launch/launch-presets');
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

    console.log(`启动预设：${passed} 通过 / 0 失败`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
