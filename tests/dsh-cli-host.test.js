'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { resolveCliRuntime } = require('../src/main/dsh/dsh-runtime');
const { createCliHost, writeBridgePatch } = require('../src/main/dsh/dsh-cli-host');
const { createService } = require('../src/main/dsh/ai-dsh');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

(async () => {
  const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'myide-dsh-cli-test-')));
  try {
    await test('resolveCliRuntime 支持桌面版 dsh.cmd 与 npm 版 @deepseek-ai/dsh，并拒绝非法路径', async () => {
      const desktopRoot = path.join(temp, 'desktop-dsh');
      const desktopLauncher = path.join(desktopRoot, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd');
      fs.mkdirSync(path.dirname(desktopLauncher), { recursive: true });
      fs.writeFileSync(desktopLauncher, 'fixture');
      fs.writeFileSync(path.join(desktopRoot, 'DeepSeek Harness.exe'), 'fixture');
      fs.writeFileSync(path.join(desktopRoot, 'resources', 'app.asar'), 'fixture');

      const npmBin = path.join(temp, 'npm-bin');
      const npmLauncher = path.join(npmBin, 'dsh.cmd');
      const pkgRoot = path.join(npmBin, 'node_modules', '@deepseek-ai', 'dsh');
      fs.mkdirSync(path.join(pkgRoot, 'lib'), { recursive: true });
      fs.writeFileSync(npmLauncher, 'fixture');
      fs.writeFileSync(path.join(pkgRoot, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', bin: { dsh: 'lib/bin.js' } }));
      fs.writeFileSync(path.join(pkgRoot, 'lib', 'bin.js'), '// cli');
      const nodeExe = path.join(temp, process.platform === 'win32' ? 'node.exe' : 'node');
      fs.writeFileSync(nodeExe, 'fixture');

      const desktopRt = await resolveCliRuntime(desktopLauncher, { env: {}, home: temp, installations: async () => [] });
      assert.equal(desktopRt.source, 'desktop-cli');
      assert.equal(desktopRt.env.ELECTRON_RUN_AS_NODE, '1');
      assert.equal(desktopRt.runtimeRoot, path.join(desktopRoot, 'resources', 'app.asar', 'dsh'));

      const npmRt = await resolveCliRuntime(npmLauncher, { env: {}, home: temp, nodeExecutable: nodeExe, installations: async () => [] });
      assert.equal(npmRt.source, 'npm');
      assert.equal(npmRt.executable, fs.realpathSync(nodeExe));
      assert.equal(npmRt.args[0], fs.realpathSync(path.join(pkgRoot, 'lib', 'bin.js')));
      assert.equal(npmRt.runtimeRoot, fs.realpathSync(pkgRoot));

      const autoNpm = await resolveCliRuntime(undefined, { env: { PATH: npmBin }, home: temp, nodeExecutable: nodeExe, installations: async () => [] });
      assert.equal(autoNpm.source, 'npm');
      assert.equal(autoNpm.launcher, npmLauncher);

      const autoDesktop = await resolveCliRuntime(undefined, { env: {}, home: temp, installations: async () => [desktopRoot] });
      assert.equal(autoDesktop.source, 'desktop-cli');
      assert.equal(autoDesktop.launcher, desktopLauncher);

      for (const bad of [123, 'relative/dsh.cmd', path.join(desktopRoot, 'DeepSeek Harness.exe')]) {
        await assert.rejects(resolveCliRuntime(bad, { env: {}, home: temp, installations: async () => [] }), /请选择/);
      }
      await assert.rejects(
        resolveCliRuntime(undefined, { env: {}, home: path.join(temp, 'empty'), installations: async () => [] }),
        err => err.code === 'DSH_INSTALL_NOT_FOUND'
      );
    });

    await test('writeBridgePatch 写出独立 cli-bridge-patch.yml 且不修改 profiles/web/cordis.patch.yml', async () => {
      const home = path.join(temp, 'patch-home');
      const webDir = path.join(home, 'profiles', 'web');
      fs.mkdirSync(webDir, { recursive: true });
      const userPatch = '- id: user-custom\n  config:\n    theme: dark\n';
      const userPatchFile = path.join(webDir, 'cordis.patch.yml');
      fs.writeFileSync(userPatchFile, userPatch);

      const runtime = { executable: 'node.exe', runtimeRoot: path.join(temp, 'pkg-root') };
      const discoveryFile = path.join(home, 'myide-cli-native.json');
      const first = await writeBridgePatch({ home, runtime, discoveryFile });
      const second = await writeBridgePatch({ home, runtime, discoveryFile });
      assert.equal(first.revision, second.revision);
      assert.equal(fs.readFileSync(userPatchFile, 'utf8'), userPatch);
      const text = fs.readFileSync(first.patchFile, 'utf8');
      assert.match(text, /^- insert:$/m);
      assert.match(text, /^    - id: myide-native-bridge$/m);
      assert(text.includes(first.revision));
      assert(fs.existsSync(first.plugin));
    });

    await test('createCliHost 完整管理启动、健康探测、幂等重入与停止清理', async () => {
      const home = path.join(temp, 'host-home');
      const stateDirectory = path.join(temp, 'host-state');
      const discoveryFile = path.join(home, 'myide-cli-native.json');
      fs.mkdirSync(home, { recursive: true });

      let alive = false;
      let spawnCount = 0;
      let killed = false;
      let spawnedArgs = null;
      let spawnedEnv = null;
      const fakePid = 43210;

      const host = createCliHost({
        stateDirectory,
        homeDir: home,
        launcherPath: () => 'C:\\fixture\\dsh.cmd',
        resolveRuntime: async launcher => ({
          executable: 'C:\\fixture\\node.exe',
          args: ['C:\\fixture\\bin.js'],
          launcher,
          env: { CUSTOM_DSH: '1' },
          runtimeRoot: path.join(temp, 'fake-runtime'),
          source: 'npm',
        }),
        processAlive: pid => alive && pid === fakePid,
        startProcess: (exe, args, opts) => {
          spawnCount++;
          spawnedArgs = args;
          spawnedEnv = opts.env;
          alive = true;
          const child = new EventEmitter();
          child.pid = fakePid;
          child.unref = () => {};
          setImmediate(() => {
            child.emit('spawn');
            fs.writeFileSync(discoveryFile, JSON.stringify({
              version: 1,
              profile: 'web',
              pid: fakePid,
              url: 'http://127.0.0.1:51234/?token=secret',
            }));
          });
          return child;
        },
        runExec: async (_cmd, args) => {
          if (args.includes(String(fakePid))) {
            killed = true;
            alive = false;
          }
          return { stdout: '', stderr: '' };
        },
        fetcher: async (url) => {
          if (String(url).includes('?token=')) {
            return new Response(null, { status: 303, headers: { 'set-cookie': 'dsh=cookie; HttpOnly' } });
          }
          if (String(url).endsWith('/api/myide/health')) {
            const patchText = fs.readFileSync(path.join(home, 'myide', 'cli-bridge-patch.yml'), 'utf8');
            const rev = /revision:\s*"([a-f0-9]+)"/.exec(patchText)[1];
            return Response.json({ revision: rev, capabilities: { observe: true } });
          }
          throw Error('unexpected url: ' + url);
        },
        startTimeoutMs: 3000,
      });

      // Override process.kill temporarily for fakePid so stop() triggers cleanly without touching real OS PIDs
      const origKill = process.kill;
      process.kill = (pid, sig) => {
        if (pid === fakePid) {
          if (sig === 0) {
            if (alive) return true;
            const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e;
          }
          killed = true;
          alive = false;
          return true;
        }
        return origKill.call(process, pid, sig);
      };

      try {
        assert.equal((await host.status()).cliRunning, false);
        assert.equal((await host.status()).authUrl, null);
        const started = await host.start();
        assert.equal(started.cliRunning, true);
        assert.equal(started.pid, fakePid);
        assert.equal(started.profile, 'web');
        assert(started.authUrl.startsWith('http://127.0.0.1:') && started.authUrl.includes('token='));
        const stRunning = await host.status();
        assert.equal(stRunning.cliRunning, true);
        assert.equal(stRunning.authUrl, started.authUrl);
        assert.equal(spawnCount, 1);
        assert(spawnedArgs.includes('--profile'));
        assert(spawnedArgs.includes('web'));
        assert(spawnedArgs.includes('--no-open'));
        assert.equal(spawnedEnv.DSH_HOME, path.resolve(home));
        assert.equal(spawnedEnv.CUSTOM_DSH, '1');

        // 幂等重入不重复拉起
        const again = await host.start();
        assert.equal(again.cliRunning, true);
        assert.equal(spawnCount, 1);

        const stopped = await host.stop();
        assert.equal(stopped.cliRunning, false);
        assert.equal(stopped.authUrl, null);
        assert.equal((await host.status()).authUrl, null);
        assert.equal(killed, true);
        assert.equal(fs.existsSync(path.join(stateDirectory, 'host.json')), false);
        assert.equal(fs.existsSync(discoveryFile), false);
      } finally {
        process.kill = origKill;
      }
    });

    await test('DSH_CLI 在未启动后台时快速报 DSH_CLI_OFF，运行中禁止关闭后台', async () => {
      let running = false;
      let rpcClosed = false;
      let releasePrompt;
      const service = createService({
        engine: 'dsh-cli',
        profileName: 'web',
        skipInstall: true,
        home: path.join(temp, 'svc-home'),
        resolveRuntime: async () => ({ executable: 'node.exe', launcher: 'dsh.cmd' }),
        ensureBackend: async () => {
          if (!running) {
            const e = Error('请点击「启动 CLI」启动独立 DSH CLI 后台');
            e.code = 'DSH_CLI_OFF';
            throw e;
          }
        },
        connectNative: async () => {
          const rpc = new EventEmitter();
          rpc.closed = false;
          rpc.close = () => { rpcClosed = true; rpc.closed = true; rpc.emit('closed'); };
          rpc.request = async (method) => {
            if (method === 'session/catalog' || method === 'session/new' || method === 'session/config_options') {
              return { sessionId: 'myide-cli-1', configOptions: [{ id: 'model', type: 'select', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }] }] };
            }
            if (method === 'session/prompt') {
              await new Promise(resolve => { releasePrompt = resolve; });
              return { stopReason: 'end_turn' };
            }
            return {};
          };
          return rpc;
        },
        stopBusyMessage: '请等待当前 DSH CLI 任务结束，再关闭 CLI',
      });

      try {
        await assert.rejects(
          service.inspect({}, { sessionId: 's1', rootId: temp, page: { id: 'project', projectContext: true } }, []),
          err => err.code === 'DSH_CLI_OFF'
        );

        running = true;
        const chatPromise = service.chat(
          {},
          [{ role: 'user', content: 'hello' }],
          [],
          { requestId: 'req-1', sessionId: 's1', rootId: temp, generation: 1, round: 0, page: { id: 'project', projectContext: true } },
          () => {},
          () => {}
        );
        while (!releasePrompt) await new Promise(r => setImmediate(r));
        assert.equal(service.hasAnyRun(), true);
        await assert.rejects(service.stopManagedBackend(async () => {}), /请等待当前 DSH CLI 任务结束/);
        releasePrompt();
        const chatRes = await chatPromise;
        assert.equal(chatRes.ok, true);
        assert.equal(chatRes.engine, 'dsh-cli');
        assert.equal(service.hasAnyRun(), false);

        let stoppedCalled = false;
        await service.stopManagedBackend(async () => { stoppedCalled = true; });
        assert.equal(rpcClosed, true);
        assert.equal(stoppedCalled, true);
      } finally {
        await service.dispose();
      }
    });

    console.log('DSH CLI 宿主与运行态测试：全部 ' + passed + ' 项通过');
  } finally {
    await fsp.rm(temp, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
