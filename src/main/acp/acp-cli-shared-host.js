'use strict';

const { EventEmitter } = require('node:events');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { getProvider } = require('./providers');

const DAEMON_VERSION = 1;

function isRunning(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function defaultStateDirectory(engineId) {
  const base = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || os.tmpdir())
    : (process.env.XDG_STATE_HOME || os.tmpdir());
  return path.join(base, 'MyIDE', 'acp-cli', engineId);
}

function createSharedHost({
  engineId,
  stateDirectory,
  daemonScript = path.join(__dirname, 'acp-cli-daemon.js'),
  execPath = process.execPath,
  spawnImpl = spawn,
  processAlive = isRunning,
  extraEnv = {},
} = {}) {
  const provider = getProvider(engineId);
  const dir = () => path.resolve(
    typeof stateDirectory === 'function' ? stateDirectory() : (stateDirectory || defaultStateDirectory(provider.id))
  );
  const stateFile = () => path.join(dir(), 'host.json');
  const lockFile = () => path.join(dir(), 'launch.lock');

  function readStateSync() {
    try {
      return JSON.parse(fsSync.readFileSync(stateFile(), 'utf8'));
    } catch {
      return null;
    }
  }

  async function readState() {
    try {
      return JSON.parse(await fs.readFile(stateFile(), 'utf8'));
    } catch {
      return null;
    }
  }

  async function readToken(state) {
    if (!state?.tokenFile) return '';
    return (await fs.readFile(state.tokenFile, 'utf8')).trim();
  }

  function isRunningSync() {
    const state = readStateSync();
    return Boolean(
      state && state.version === DAEMON_VERSION && state.engineId === provider.id
      && Number.isInteger(state.port) && processAlive(state.pid)
    );
  }

  async function controlRequest(payload, timeoutMs = 4000, explicitState = null) {
    const state = explicitState || await readState();
    if (!state || state.version !== DAEMON_VERSION || !Number.isInteger(state.port) || !processAlive(state.pid)) {
      throw Object.assign(new Error(`${provider.label} 后台尚未启动`), { code: 'ACP_CLI_STOPPED' });
    }
    const token = await readToken(state);
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: '127.0.0.1', port: state.port });
      let buf = Buffer.alloc(0);
      let settled = false;
      const done = (err, res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (err) reject(err);
        else resolve(res);
      };
      const timer = setTimeout(() => {
        done(Object.assign(new Error(`${provider.label} 后台控制请求超时`), { code: 'ACP_HOST_TIMEOUT' }));
      }, timeoutMs);
      socket.once('error', error => done(Object.assign(new Error(`无法连接 ${provider.label} 后台：` + error.message), { code: 'ACP_HOST_CONNECT' })));
      socket.once('connect', () => {
        socket.write(JSON.stringify({ ...payload, engineId: provider.id, token }) + '\n');
      });
      socket.on('data', chunk => {
        buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
        const nl = buf.indexOf(10);
        if (nl < 0) return;
        try {
          done(null, JSON.parse(buf.subarray(0, nl).toString('utf8')));
        } catch {
          done(Object.assign(new Error(`${provider.label} 后台返回无效响应`), { code: 'ACP_HOST_PROTOCOL' }));
        }
      });
      socket.once('close', () => {
        if (!settled) done(Object.assign(new Error(`${provider.label} 后台提前断开连接`), { code: 'ACP_HOST_CLOSED' }));
      });
    });
  }

  async function pingState(state) {
    if (!state || state.version !== DAEMON_VERSION || state.engineId !== provider.id || !Number.isInteger(state.port) || !processAlive(state.pid)) {
      return false;
    }
    try {
      const res = await controlRequest({ op: 'ping' }, 1500, state);
      return Boolean(res?.ok && res.version === DAEMON_VERSION && res.engineId === provider.id);
    } catch {
      return false;
    }
  }

  async function withLock(task) {
    const targetDir = dir();
    await fs.mkdir(targetDir, { recursive: true });
    const lp = lockFile();
    let handle = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        handle = await fs.open(lp, 'wx');
        break;
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
        const owner = Number(await fs.readFile(lp, 'utf8').catch(() => ''));
        if (owner && !processAlive(owner)) {
          await fs.unlink(lp).catch(() => {});
          continue;
        }
        await delay(150);
      }
    }
    if (!handle) {
      throw Object.assign(new Error(`${provider.label} 后台启动正在进行，请稍后重试`), { code: 'ACP_BUSY' });
    }
    try {
      await handle.writeFile(String(process.pid));
      return await task();
    } finally {
      await handle.close().catch(() => {});
      await fs.unlink(lp).catch(() => {});
    }
  }

  let startingPromise = null;

  async function ensureStarted() {
    const existing = await readState();
    if (await pingState(existing)) return existing;
    if (startingPromise) return startingPromise;
    startingPromise = withLock(async () => {
      const current = await readState();
      if (await pingState(current)) return current;
      const targetDir = dir();
      const child = spawnImpl(execPath, [daemonScript, '--engine', provider.id, '--state-dir', targetDir], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...extraEnv },
      });
      child.unref?.();
      for (let i = 0; i < 40; i++) {
        await delay(120);
        const next = await readState();
        if (await pingState(next)) return next;
      }
      throw Object.assign(new Error(`${provider.label} 后台守护启动超时`), { code: 'ACP_HOST_START_TIMEOUT' });
    }).finally(() => { startingPromise = null; });
    return startingPromise;
  }

  async function status() {
    const state = await readState();
    if (!await pingState(state)) return { running: false, engineId: provider.id };
    try {
      return { running: true, engineId: provider.id, ...(await controlRequest({ op: 'status' }, 2000, state)) };
    } catch {
      return { running: false, engineId: provider.id };
    }
  }

  async function stop() {
    const state = await readState();
    if (!await pingState(state)) return { ok: true, stopped: true };
    try {
      await controlRequest({ op: 'shutdown' }, 3000, state);
      return { ok: true, stopped: true };
    } catch (error) {
      return { ok: false, error: error.message, errorCode: error.code };
    }
  }

  class WorkerClient extends EventEmitter {
    constructor(socket) {
      super();
      this.socket = socket;
      this.closed = false;
      this.nextId = 1;
      this.pending = new Map();
      this.buf = Buffer.alloc(0);
      socket.on('data', chunk => this._onData(chunk));
      socket.once('close', () => this._closeAll(new Error(`${provider.label} 后台连接已断开`)));
      socket.once('error', err => this._closeAll(err));
    }

    _onData(chunk) {
      this.buf = Buffer.concat([this.buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      while (!this.closed) {
        const nl = this.buf.indexOf(10);
        if (nl < 0) break;
        const line = this.buf.subarray(0, nl).toString('utf8');
        this.buf = this.buf.subarray(nl + 1);
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.type === 'event') {
          this.emit('event', msg);
        } else if (msg.id && this.pending.has(msg.id)) {
          const slot = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(slot.timer);
          if (msg.ok === false) slot.reject(Object.assign(new Error(msg.error || `${provider.label} 操作失败`), { code: msg.errorCode || 'ACP_HOST_ERROR', kind: msg.kind }));
          else slot.resolve(msg.result);
        }
      }
    }

    _closeAll(err) {
      if (this.closed) return;
      this.closed = true;
      for (const slot of this.pending.values()) {
        clearTimeout(slot.timer);
        slot.reject(err);
      }
      this.pending.clear();
      this.emit('close', err);
    }

    request(op, payload = {}, timeoutMs = 60000) {
      if (this.closed) return Promise.reject(Object.assign(new Error(`${provider.label} 后台已断开`), { code: 'ACP_CLOSED' }));
      const id = this.nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(Object.assign(new Error(`${provider.label} 请求超时`), { code: 'ACP_TIMEOUT' }));
        }, timeoutMs);
        this.pending.set(id, { resolve, reject, timer });
        this.socket.write(JSON.stringify({ id, op, engineId: provider.id, ...payload }) + '\n');
      });
    }

    close() {
      this.closed = true;
      try { this.socket.destroy(); } catch {}
    }
  }

  async function openWorker({ cwd, configFingerprint, cfg, permissionMode, env }) {
    const state = await ensureStarted();
    const token = await readToken(state);
    const socket = net.createConnection({ host: '127.0.0.1', port: state.port });
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('error', reject);
    });
    const client = new WorkerClient(socket);
    const hello = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${provider.label} 握手超时`)), 10000);
      let buf = Buffer.alloc(0);
      const onData = chunk => {
        buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
        const nl = buf.indexOf(10);
        if (nl < 0) return;
        clearTimeout(timer);
        socket.off('data', onData);
        const line = buf.subarray(0, nl).toString('utf8');
        const remainder = buf.subarray(nl + 1);
        try {
          const parsed = JSON.parse(line);
          if (remainder.length) {
            queueMicrotask(() => client._onData(remainder));
          }
          resolve(parsed);
        } catch (err) {
          reject(err);
        }
      };
      socket.on('data', onData);
      socket.write(JSON.stringify({
        op: 'attach',
        engineId: provider.id,
        token,
        cwd,
        configFingerprint,
        cfg,
        permissionMode,
        env,
      }) + '\n');
    });
    if (!hello?.ok) {
      client.close();
      throw Object.assign(new Error(hello?.error || `${provider.label} 连接失败`), { code: hello?.errorCode || 'ACP_HOST_ERROR' });
    }
    return { client, workerInfo: hello };
  }

  return {
    engineId: provider.id,
    isRunningSync,
    ensureStarted,
    status,
    stop,
    openWorker,
    controlRequest,
    stateDir: dir,
  };
}

module.exports = { createSharedHost, defaultStateDirectory, DAEMON_VERSION };
