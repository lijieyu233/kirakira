'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { resolveCliRuntime } = require('./dsh-runtime');
const { stageBridgePlugin, nativeUrl } = require('./dsh-native');

const execute = promisify(execFile);

function isRunning(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

async function saveJsonAtomic(file, data) {
  const staging = file + '.tmp';
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(staging, JSON.stringify(data), { mode: 0o600 });
  await fs.rename(staging, file);
}

async function writeTextAtomic(file, text) {
  const staging = file + '.myide-tmp';
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(staging, text, 'utf8');
  await fs.rename(staging, file);
}

async function withLaunchLock(directory, task, processAlive = isRunning) {
  const lockPath = path.join(directory, 'launch.lock');
  let lock;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      lock = await fs.open(lockPath, 'wx');
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const owner = Number(await fs.readFile(lockPath, 'utf8').catch(err => {
        if (err.code !== 'ENOENT') throw err;
        return '';
      }));
      if (owner && !processAlive(owner)) {
        await fs.unlink(lockPath).catch(() => {});
        continue;
      }
      await delay(250);
    }
  }
  if (!lock) throw Error('DSH CLI 启停操作正在进行，请稍后重试');
  try {
    await lock.writeFile(String(process.pid));
    return await task();
  } finally {
    await lock.close().catch(() => {});
    await fs.unlink(lockPath).catch(() => {});
  }
}

async function writeBridgePatch({ home, runtime, discoveryFile }) {
  const staged = await stageBridgePlugin({ home, runtime, discoveryFile });
  const patchFile = path.join(staged.directory, 'cli-bridge-patch.yml');
  const lines = [
    '- insert:',
    '    - id: myide-native-bridge',
    '      name: ' + JSON.stringify(staged.plugin),
    '      config:',
    '        runtimeRoot: ' + JSON.stringify(staged.runtimeRoot),
    '        discoveryFile: ' + JSON.stringify(staged.discovery),
    '        revision: ' + JSON.stringify(staged.revision),
    '',
  ].join('\n');
  const existing = await fs.readFile(patchFile, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing !== lines) await writeTextAtomic(patchFile, lines);
  return { ...staged, patchFile };
}

async function waitForExit(pid, attempts, processAlive) {
  for (let i = 0; i < attempts; i++) {
    if (!processAlive(pid)) return true;
    await delay(200);
  }
  return !processAlive(pid);
}

function createCliHost({
  stateDirectory = () => path.join(process.env.LOCALAPPDATA || os.homedir(), 'MyIDE', 'dsh-cli'),
  homeDir = () => process.env.DSH_HOME || path.join(os.homedir(), '.dsh'),
  launcherPath = () => '',
  resolveRuntime = resolveCliRuntime,
  startProcess = spawn,
  runExec = execute,
  fetcher = fetch,
  processAlive = isRunning,
  startTimeoutMs = 25000,
} = {}) {
  const stateDir = () => path.resolve(typeof stateDirectory === 'function' ? stateDirectory() : stateDirectory);
  const dshHome = () => path.resolve(typeof homeDir === 'function' ? homeDir() : homeDir);
  const stateFile = () => path.join(stateDir(), 'host.json');
  const discoveryPath = () => path.join(dshHome(), 'myide-cli-native.json');

  const readState = () => fs.readFile(stateFile(), 'utf8').then(JSON.parse, error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });

  async function probeDiscovery(file, expectedPid, expectedRevision) {
    try {
      const info = JSON.parse(await fs.readFile(file, 'utf8'));
      if (info?.version !== 1 || info.profile !== 'web' || !Number.isSafeInteger(info.pid) || info.pid <= 0) return null;
      if (expectedPid && info.pid !== expectedPid) return null;
      if (!processAlive(info.pid)) return null;
      const url = nativeUrl(info.url);
      const authRes = await fetcher(url.href, { redirect: 'manual', signal: AbortSignal.timeout(1500) });
      const cookie = authRes.headers.get('set-cookie')?.split(';')[0];
      await authRes.body?.cancel();
      if (authRes.status !== 303 || !cookie) return null;
      const healthRes = await fetcher(url.origin + '/api/myide/health', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(1500),
      });
      if (!healthRes.ok) return null;
      const health = await healthRes.json().catch(() => null);
      if (health?.capabilities?.observe !== true) return null;
      if (expectedRevision && health.revision !== expectedRevision) return null;
      return { ok: true, pid: info.pid, url: url.origin, authUrl: url.href, revision: health.revision, profile: info.profile };
    } catch {
      return null;
    }
  }

  async function status() {
    const file = discoveryPath();
    const state = await readState().catch(() => null);
    if (!state || !processAlive(state.pid)) {
      return { cliRunning: false, pid: null, url: null, authUrl: null, profile: 'web', discoveryFile: file };
    }
    const probe = await probeDiscovery(state.discoveryFile || file, state.pid, state.revision);
    if (!probe) {
      return { cliRunning: false, pid: null, url: null, authUrl: null, profile: 'web', discoveryFile: state.discoveryFile || file };
    }
    return { cliRunning: true, pid: state.pid, url: probe.url, authUrl: probe.authUrl, profile: 'web', discoveryFile: state.discoveryFile || file };
  }

  async function change(task) {
    await fs.mkdir(stateDir(), { recursive: true });
    return withLaunchLock(stateDir(), task, processAlive);
  }

  async function terminatePid(pid) {
    if (!pid || !processAlive(pid)) return;
    try {
      process.kill(pid);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
    if (await waitForExit(pid, 25, processAlive)) return;
    if (process.platform === 'win32') {
      await runExec('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }).catch(() => {});
      if (await waitForExit(pid, 10, processAlive)) return;
    } else {
      try { process.kill(pid, 'SIGKILL'); } catch {}
      if (await waitForExit(pid, 10, processAlive)) return;
    }
    throw Error('DSH CLI 后台未能退出');
  }

  function start() {
    return change(async () => {
      const current = await status();
      if (current.cliRunning) return current;

      const prev = await readState().catch(() => null);
      if (prev?.pid && processAlive(prev.pid)) {
        throw Error('原 DSH CLI 后台进程仍在运行但尚未响应（PID ' + prev.pid + '），请稍后重试或关闭后重启');
      }

      const configured = await Promise.resolve(launcherPath()).catch(() => '');
      const runtime = await resolveRuntime((typeof configured === 'string' ? configured.trim() : '') || undefined);
      const home = dshHome();
      const discovery = discoveryPath();
      const patch = await writeBridgePatch({ home, runtime, discoveryFile: discovery });
      await fs.unlink(discovery).catch(err => { if (err.code !== 'ENOENT') throw err; });

      const env = { ...process.env, ...(runtime.env || {}), DSH_HOME: home };
      delete env.ELECTRON_ENABLE_LOGGING;
      delete env.ELECTRON_LOG_FILE;
      if (runtime.source !== 'desktop-cli') delete env.ELECTRON_RUN_AS_NODE;

      const args = [
        ...(runtime.args || []),
        '--profile', 'web',
        '--patch', patch.patchFile,
        '--no-open',
        '--host', '127.0.0.1',
        '--port', '0',
      ];

      let exited = false;
      let spawnError = null;
      const child = startProcess(runtime.executable, args, {
        cwd: home,
        env,
        detached: true,
        windowsHide: true,
        stdio: 'ignore',
      });
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', err => { spawnError = err; reject(err); });
      });
      child.once('exit', () => { exited = true; });
      child.unref();

      const deadline = Date.now() + startTimeoutMs;
      try {
        while (Date.now() < deadline) {
          if (spawnError || exited || !processAlive(child.pid)) break;
          const probe = await probeDiscovery(discovery, child.pid, patch.revision);
          if (probe) {
            await saveJsonAtomic(stateFile(), {
              version: 1,
              pid: child.pid,
              profile: 'web',
              discoveryFile: discovery,
              launcher: runtime.launcher,
              revision: patch.revision,
              startedAt: Date.now(),
            });
            return { cliRunning: true, pid: child.pid, url: probe.url, authUrl: probe.authUrl, profile: 'web', discoveryFile: discovery };
          }
          await delay(Math.min(200, Math.max(1, deadline - Date.now())));
        }
        throw Error('DSH CLI 后台启动失败或超时，请检查本机 DeepSeek Harness 与 Node.js 环境');
      } catch (error) {
        await terminatePid(child.pid).catch(() => {});
        throw error;
      }
    });
  }

  function stop() {
    return change(async () => {
      const state = await readState().catch(() => null);
      const discovery = state?.discoveryFile || discoveryPath();
      const pid = state?.pid;
      if (pid && processAlive(pid)) {
        await terminatePid(pid);
      }
      await fs.unlink(stateFile()).catch(err => { if (err.code !== 'ENOENT') throw err; });
      const info = await fs.readFile(discovery, 'utf8').then(JSON.parse, () => null);
      if (info && (!pid || info.pid === pid || !processAlive(info.pid))) {
        await fs.unlink(discovery).catch(err => { if (err.code !== 'ENOENT') throw err; });
      }
      return { cliRunning: false, pid: null, url: null, authUrl: null, profile: 'web', discoveryFile: discoveryPath() };
    });
  }

  return { status, start, stop, discoveryFile: discoveryPath };
}

module.exports = { createCliHost, writeBridgePatch };
