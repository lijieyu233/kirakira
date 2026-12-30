'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsPromises = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { getProvider, isAcpCliEngine } = require('./providers');
const { resolveCliExecutable, spawnAcpCli, stopChildProcess } = require('./acp-cli-runtime');
const { AcpTransport } = require('./acp-transport');

const DAEMON_VERSION = 1;
const MAX_ACTIVE_BUFFER = 8 * 1024 * 1024;
const MAX_COMPLETED_TURNS = 32;

function sameToken(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function normRoot(value) {
  let resolved = path.normalize(String(value || '')).replace(/^\\\\\?\\/, '');
  try { resolved = (fs.realpathSync.native || fs.realpathSync)(resolved); } catch {}
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function writeLine(socket, payload) {
  if (!socket || socket.destroyed || socket.writableEnded) return false;
  try {
    socket.write(JSON.stringify(payload) + '\n');
    return true;
  } catch {
    return false;
  }
}

async function createDaemonServer({ engineId, stateDir, spawnCliImpl, resolveExecImpl = resolveCliExecutable, idleTimeoutMs = 30 * 60 * 1000, onShutdown } = {}) {
  // Gate 1 Q-04: strictly whitelist engineId and statically resolve provider; never accept arbitrary command/args.
  if (!isAcpCliEngine(engineId)) {
    throw Object.assign(new Error('非法的 ACP CLI 引擎标识'), { code: 'INVALID_ACP_ENGINE' });
  }
  const provider = getProvider(engineId);
  await fsPromises.mkdir(stateDir, { recursive: true });
  const tokenFile = path.join(stateDir, 'capability');
  const hostFile = path.join(stateDir, 'host.json');
  const token = crypto.randomBytes(32).toString('hex');
  await fsPromises.writeFile(tokenFile, token, { mode: 0o600 });

  const workers = new Map();
  const pendingWorkers = new Map();
  let shuttingDown = false;
  const startedAt = Date.now();

  function clearIdleTimer(w) {
    if (w?.idleTimer) {
      clearTimeout(w.idleTimer);
      w.idleTimer = null;
    }
  }

  function scheduleIdleTimer(w) {
    clearIdleTimer(w);
    if (!w || shuttingDown || w.transport?.closed) return;
    const ms = Number(idleTimeoutMs);
    if (!Number.isFinite(ms) || ms <= 0) return;
    const delay = Math.max(50, ms - (Date.now() - (w.lastUsedAt || Date.now())));
    w.idleTimer = setTimeout(async () => {
      w.idleTimer = null;
      if (shuttingDown || workers.get(w.key) !== w || w.transport?.closed) return;
      if (w.activeTurn || w.inboundRequests.size > 0) {
        w.lastUsedAt = Date.now();
        scheduleIdleTimer(w);
        return;
      }
      if (Date.now() - (w.lastUsedAt || 0) < ms - 40) {
        scheduleIdleTimer(w);
        return;
      }
      await destroyWorker(w);
    }, delay);
    w.idleTimer.unref?.();
  }

  function touchWorker(w) {
    if (!w) return;
    w.lastUsedAt = Date.now();
    scheduleIdleTimer(w);
  }

  function workerSnapshot(w) {
    return {
      key: w.key,
      cwd: w.cwd,
      configFingerprint: w.configFingerprint,
      busy: Boolean(w.activeTurn),
      initResult: w.initResult,
      pid: w.child?.pid || null,
    };
  }

  function broadcast(w, payload) {
    for (const sock of [...w.clients]) {
      if (!writeLine(sock, { type: 'event', engineId: provider.id, ...payload })) {
        w.clients.delete(sock);
      }
    }
  }

  async function destroyWorker(w) {
    clearIdleTimer(w);
    if (workers.get(w.key) === w) workers.delete(w.key);
    try { w.transport?.close(); } catch {}
    await stopChildProcess(w.child, { graceMs: provider.exitNeedsKill ? 50 : 300, killMs: 1500 });
    for (const sock of [...w.clients]) {
      try { sock.destroy(); } catch {}
    }
    w.clients.clear();
  }

  async function ensureWorker({ cwd, configFingerprint, cfg = {}, permissionMode = 'ask', env = {} }) {
    const key = normRoot(cwd);
    while (true) {
      const existing = workers.get(key);
      if (existing && !existing.transport?.closed && existing.configFingerprint === configFingerprint) {
        touchWorker(existing);
        return existing;
      }
      const inflight = pendingWorkers.get(key);
      if (inflight) {
        if (inflight.configFingerprint === configFingerprint) {
          const w = await inflight.promise;
          if (!w.transport?.closed && workers.get(key) === w) {
            touchWorker(w);
            return w;
          }
          continue;
        }
        await inflight.promise.catch(() => {});
        continue;
      }

      const promise = (async () => {
        const cur = workers.get(key);
        if (cur && !cur.transport?.closed) {
          if (cur.configFingerprint === configFingerprint) {
            touchWorker(cur);
            return cur;
          }
          if (cur.activeTurn) {
            throw Object.assign(
              new Error(`${provider.label} 当前任务仍在运行，请完成后再切换配置`),
              { code: 'ACP_WORKER_BUSY' }
            );
          }
          await destroyWorker(cur);
        }

        const explicitPath = cfg?.[provider.pathCfgKey] || '';
        const spec = await resolveExecImpl({
          provider,
          executablePath: explicitPath,
          projectRoot: cwd,
        });
        const extraArgs = provider.buildSpawnArgs({ permissionMode });
        const providerEnv = provider.buildProviderEnv(cfg);
        const child = spawnAcpCli(spec, {
          cwd,
          env: { ...process.env, ...env },
          extraArgs,
          allowedEnvKeys: provider.allowedEnvKeys,
          extraEnv: providerEnv,
          spawnImpl: spawnCliImpl,
        });
        const transport = new AcpTransport({
          child,
          label: provider.label,
          classifyRemoteError: provider.classifyRemoteError,
        });
        const worker = {
          key,
          cwd,
          configFingerprint,
          child,
          transport,
          initResult: null,
          clients: new Set(),
          activeTurn: null,
          completedTurns: new Map(),
          inboundRequests: new Map(),
          lastUsedAt: Date.now(),
          idleTimer: null,
        };

        transport.on('notification', msg => {
          touchWorker(worker);
          if (worker.activeTurn) {
            const size = Buffer.byteLength(JSON.stringify(msg));
            if (worker.activeTurn.bytes + size <= MAX_ACTIVE_BUFFER) {
              worker.activeTurn.updates.push(msg);
              worker.activeTurn.bytes += size;
            } else {
              worker.activeTurn.truncated = true;
            }
          }
          broadcast(worker, { event: 'notification', notification: msg });
        });

        transport.setRequestHandler(req => new Promise((resolve, reject) => {
          const reqId = crypto.randomUUID();
          worker.inboundRequests.set(reqId, { resolve, reject });
          broadcast(worker, { event: 'inboundRequest', reqId, request: { method: req.method, params: req.params } });
        }));

        transport.on('close', info => {
          clearIdleTimer(worker);
          if (workers.get(key) === worker) workers.delete(key);
          broadcast(worker, { event: 'closed', reason: info?.reason?.message || `${provider.label} 进程已退出` });
          for (const slot of worker.inboundRequests.values()) slot.reject({ code: -32800 });
          worker.inboundRequests.clear();
        });

        worker.initResult = await transport.request('initialize', provider.initializeParams(), { timeoutMs: 25000 });
        if (shuttingDown) {
          await destroyWorker(worker);
          throw Object.assign(new Error(`${provider.label} 守护进程正在关闭`), { code: 'ACP_CLI_STOPPED' });
        }
        const stale = workers.get(key);
        if (stale && stale !== worker) await destroyWorker(stale);
        workers.set(key, worker);
        touchWorker(worker);
        return worker;
      })();

      pendingWorkers.set(key, { configFingerprint, promise });
      try {
        return await promise;
      } finally {
        if (pendingWorkers.get(key)?.promise === promise) pendingWorkers.delete(key);
      }
    }
  }

  function handleClient(socket) {
    let buf = Buffer.alloc(0);
    let attachedWorker = null;
    let authed = false;

    const cleanup = () => {
      if (attachedWorker) attachedWorker.clients.delete(socket);
    };
    socket.once('close', cleanup);
    socket.once('error', cleanup);

    socket.on('data', chunk => {
      buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      while (true) {
        const nl = buf.indexOf(10);
        if (nl < 0) break;
        const line = buf.subarray(0, nl).toString('utf8');
        buf = buf.subarray(nl + 1);
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { socket.destroy(); return; }
        void processMessage(msg);
      }
    });

    async function processMessage(msg) {
      if (!authed) {
        if (!sameToken(msg.token, token) || msg.engineId !== provider.id) {
          writeLine(socket, { ok: false, errorCode: 'ACP_UNAUTHORIZED', error: '鉴权失败' });
          socket.destroy();
          return;
        }
        authed = true;
        if (msg.op === 'ping') {
          writeLine(socket, { ok: true, version: DAEMON_VERSION, engineId: provider.id, pid: process.pid, startedAt });
          socket.end();
          return;
        }
        if (msg.op === 'status') {
          writeLine(socket, { ok: true, version: DAEMON_VERSION, engineId: provider.id, workers: [...workers.values()].map(workerSnapshot) });
          socket.end();
          return;
        }
        if (msg.op === 'shutdown') {
          const hasBusy = [...workers.values()].some(w => Boolean(w.activeTurn));
          if (hasBusy) {
            writeLine(socket, { ok: false, errorCode: 'ACP_WORKER_BUSY', error: `${provider.label} 仍有活跃任务，暂不可关闭守护进程` });
            socket.end();
            return;
          }
          writeLine(socket, { ok: true, stopped: true });
          socket.end();
          await shutdown();
          return;
        }
        if (msg.op === 'attach') {
          try {
            // Never trust arbitrary command/args/path overrides from control client.
            if (msg.command || msg.args || msg.extraArgs || msg.executablePath || msg.resolvedPath) {
              throw Object.assign(new Error('禁止外部指定启动命令或路径'), { code: 'ACP_INVALID_REQUEST' });
            }
            const worker = await ensureWorker({
              cwd: msg.cwd,
              configFingerprint: String(msg.configFingerprint || ''),
              cfg: msg.cfg || {},
              permissionMode: msg.permissionMode || 'ask',
              env: msg.env || {},
            });
            attachedWorker = worker;
            worker.clients.add(socket);
            writeLine(socket, {
              ok: true,
              engineId: provider.id,
              initResult: worker.initResult,
              activeTurn: worker.activeTurn ? {
                sessionId: worker.activeTurn.sessionId,
                updates: worker.activeTurn.updates,
                truncated: worker.activeTurn.truncated,
              } : null,
            });
          } catch (error) {
            writeLine(socket, { ok: false, errorCode: error.code || 'ACP_HOST_ERROR', error: error.message });
            socket.end();
          }
          return;
        }
        writeLine(socket, { ok: false, errorCode: 'ACP_INVALID_OP', error: '不支持的控制操作' });
        socket.end();
        return;
      }

      if (!attachedWorker || !msg.id) return;
      try {
        if (msg.op === 'rpc') {
          const isPrompt = msg.method === 'session/prompt';
          if (isPrompt) {
            attachedWorker.activeTurn = {
              sessionId: msg.params?.sessionId || '',
              updates: [],
              bytes: 0,
              truncated: false,
            };
          }
          try {
            touchWorker(attachedWorker);
            const result = await attachedWorker.transport.request(msg.method, msg.params, { timeoutMs: msg.timeoutMs });
            writeLine(socket, { id: msg.id, ok: true, result });
          } finally {
            if (isPrompt) attachedWorker.activeTurn = null;
            touchWorker(attachedWorker);
          }
        } else if (msg.op === 'notify') {
          await attachedWorker.transport.notify(msg.method, msg.params);
          writeLine(socket, { id: msg.id, ok: true, result: null });
        } else if (msg.op === 'replyInbound') {
          const slot = attachedWorker.inboundRequests.get(msg.reqId);
          if (slot) {
            attachedWorker.inboundRequests.delete(msg.reqId);
            if (msg.error) slot.reject(msg.error);
            else slot.resolve(msg.result);
          }
          writeLine(socket, { id: msg.id, ok: true, result: null });
        } else {
          writeLine(socket, { id: msg.id, ok: false, errorCode: 'ACP_INVALID_OP', error: '未知操作' });
        }
      } catch (error) {
        writeLine(socket, { id: msg.id, ok: false, errorCode: error.code || 'ACP_RPC_ERROR', kind: error.kind, error: error.message });
      }
    }
  }

  const server = net.createServer(handleClient);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await fsPromises.writeFile(hostFile, JSON.stringify({
    version: DAEMON_VERSION,
    engineId: provider.id,
    pid: process.pid,
    port,
    tokenFile,
    startedAt,
  }));

  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    await Promise.allSettled([...pendingWorkers.values()].map(entry => entry.promise));
    for (const w of [...workers.values()]) {
      await destroyWorker(w);
    }
    server.close();
    try { await fsPromises.unlink(hostFile); } catch {}
    try { await fsPromises.unlink(tokenFile); } catch {}
    onShutdown?.();
  }

  return { server, port, stateDir, shutdown, workers, MAX_COMPLETED_TURNS };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const idxEng = args.indexOf('--engine');
  const idxDir = args.indexOf('--state-dir');
  const engineId = idxEng >= 0 ? args[idxEng + 1] : '';
  const stateDir = idxDir >= 0 ? args[idxDir + 1] : '';
  if (!isAcpCliEngine(engineId) || !stateDir) process.exit(1);
  createDaemonServer({
    engineId,
    stateDir,
    onShutdown: () => process.exit(0),
  }).catch(() => process.exit(1));
}

module.exports = { createDaemonServer, DAEMON_VERSION };
