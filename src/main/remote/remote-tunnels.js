const net = require('net');
const { randomUUID } = require('crypto');

const message = error => String(error?.message || error || '隧道操作失败');

function defaultRuleName(type, bindHost, localPort, targetHost, targetPort) {
  if (type === 'D') return `SOCKS5 ${bindHost}:${localPort}`;
  if (type === 'R') return `远程 ${bindHost}:${targetPort} → ${targetHost}:${localPort}`;
  return `本地 ${bindHost}:${localPort} → ${targetHost}:${targetPort}`;
}

function normalizeTunnelRule(input = {}) {
  const type = String(input.type || '').trim().toUpperCase();
  if (!['L', 'R', 'D'].includes(type)) throw Error('隧道模式必须是 L（本地）、R（远程）或 D（SOCKS5）');

  const bindHost = String(input.bindHost ?? '127.0.0.1').trim() || '127.0.0.1';
  if (/[\s\0]/.test(bindHost)) throw Error('监听地址无效');

  const localPort = Number(input.localPort);
  if (!Number.isInteger(localPort) || localPort < (type === 'R' ? 1 : 0) || localPort > 65535) {
    throw Error(type === 'R' ? '本地目标端口必须是 1..65535 的整数' : '本地监听端口必须是 0..65535 的整数');
  }

  let targetHost = '';
  let targetPort = 0;
  if (type !== 'D') {
    targetHost = String(input.targetHost ?? '127.0.0.1').trim() || '127.0.0.1';
    if (/[\s\0]/.test(targetHost)) throw Error('目标主机无效');
    targetPort = Number(type === 'R' ? (input.remotePort ?? input.targetPort) : input.targetPort);
    if (!Number.isInteger(targetPort) || targetPort < (type === 'L' ? 1 : 0) || targetPort > 65535) {
      throw Error(type === 'L' ? '远程目标端口必须是 1..65535 的整数' : '远程监听端口必须是 0..65535 的整数');
    }
  }

  const name = String(input.name || '').trim() || defaultRuleName(type, bindHost, localPort, targetHost, targetPort);
  return {
    id: String(input.id || randomUUID()),
    name,
    type,
    bindHost,
    localPort,
    targetHost,
    targetPort,
    autoStart: Boolean(input.autoStart),
  };
}

function formatIPv6(buf, offset) {
  const parts = [];
  for (let i = 0; i < 8; i++) {
    parts.push(buf.readUInt16BE(offset + i * 2).toString(16));
  }
  return parts.join(':');
}

function createTunnelManager({ sessionId, client, rules = [], emit = () => {} } = {}) {
  const entries = new Map();
  let disposed = false;

  for (const raw of Array.isArray(rules) ? rules : []) {
    try {
      const rule = normalizeTunnelRule(raw);
      entries.set(rule.id, makeEntry(rule));
    } catch {}
  }

  function makeEntry(rule) {
    return {
      rule,
      state: 'stopped',
      boundPort: null,
      server: null,
      sockets: new Set(),
      streams: new Set(),
      activeConnections: 0,
      totalConnections: 0,
      error: '',
    };
  }

  function listenAddressOf(entry) {
    const port = entry.boundPort ?? (entry.rule.type === 'R' ? entry.rule.targetPort : entry.rule.localPort);
    if (!port && entry.state !== 'active') return '';
    return `${entry.rule.bindHost}:${port}`;
  }

  function viewOf(entry) {
    return {
      ...entry.rule,
      sessionId,
      state: entry.state,
      boundPort: entry.boundPort,
      listenAddress: listenAddressOf(entry),
      activeConnections: entry.activeConnections,
      totalConnections: entry.totalConnections,
      error: entry.error,
    };
  }

  const list = () => [...entries.values()].map(viewOf);
  const report = () => {
    try { emit(list()); } catch {}
  };

  function bridgeStreams(entry, socket, stream, initialToRemote) {
    entry.sockets.add(socket);
    entry.streams.add(stream);
    entry.activeConnections++;
    entry.totalConnections++;
    report();

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      entry.sockets.delete(socket);
      entry.streams.delete(stream);
      entry.activeConnections = Math.max(0, entry.activeConnections - 1);
      try { if (!socket.destroyed) socket.destroy(); } catch {}
      try { stream.close?.(); } catch {}
      try { if (!stream.destroyed) stream.destroy?.(); } catch {}
      if (!disposed) report();
    };

    socket.on('error', cleanup);
    stream.on('error', cleanup);
    socket.on('close', cleanup);
    stream.on('close', cleanup);

    if (initialToRemote && initialToRemote.length) {
      try { stream.write(initialToRemote); } catch { cleanup(); return; }
    }
    socket.pipe(stream);
    stream.pipe(socket);
  }

  function handleLocalForward(entry, socket) {
    if (disposed || entry.state !== 'active') {
      try { socket.destroy(); } catch {}
      return;
    }
    entry.sockets.add(socket);
    socket.on('close', () => entry.sockets.delete(socket));
    socket.on('error', () => { try { socket.destroy(); } catch {} });
    socket.pause();

    try {
      client.forwardOut(
        socket.remoteAddress || '127.0.0.1',
        socket.remotePort || 0,
        entry.rule.targetHost,
        entry.rule.targetPort,
        (err, stream) => {
          if (err || disposed || entry.state !== 'active' || socket.destroyed) {
            entry.sockets.delete(socket);
            try { socket.destroy(); } catch {}
            try { stream?.close?.(); stream?.destroy?.(); } catch {}
            return;
          }
          bridgeStreams(entry, socket, stream);
          socket.resume();
        }
      );
    } catch {
      entry.sockets.delete(socket);
      try { socket.destroy(); } catch {}
    }
  }

  function handleSocks5(entry, socket) {
    if (disposed || entry.state !== 'active') {
      try { socket.destroy(); } catch {}
      return;
    }
    entry.sockets.add(socket);
    let stage = 'greeting';
    let buf = Buffer.alloc(0);

    const failAndClose = replyByte => {
      stage = 'closed';
      socket.off('data', onData);
      entry.sockets.delete(socket);
      try {
        if (replyByte !== undefined && !socket.destroyed && socket.writable) {
          socket.end(Buffer.from([0x05, replyByte, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        } else {
          socket.destroy();
        }
      } catch {
        try { socket.destroy(); } catch {}
      }
    };

    const onSocketError = () => failAndClose();
    const onSocketClose = () => {
      entry.sockets.delete(socket);
      stage = 'closed';
    };
    socket.on('error', onSocketError);
    socket.on('close', onSocketClose);

    const onData = chunk => {
      if (stage === 'closed' || stage === 'connected') return;
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;

      if (stage === 'greeting') {
        if (buf.length < 2) return;
        if (buf[0] !== 0x05) return failAndClose();
        const nmethods = buf[1];
        if (buf.length < 2 + nmethods) return;
        const methods = buf.subarray(2, 2 + nmethods);
        if (!methods.includes(0x00)) {
          stage = 'closed';
          socket.off('data', onData);
          entry.sockets.delete(socket);
          try { socket.end(Buffer.from([0x05, 0xff])); } catch {}
          return;
        }
        buf = buf.subarray(2 + nmethods);
        stage = 'request';
        try { socket.write(Buffer.from([0x05, 0x00])); } catch { return failAndClose(); }
      }

      if (stage === 'request') {
        if (buf.length < 4) return;
        if (buf[0] !== 0x05) return failAndClose(0x01);
        const cmd = buf[1];
        const atyp = buf[3];
        let dstHost = '';
        let dstPort = 0;
        let reqLen = 0;

        if (atyp === 0x01) {
          if (buf.length < 10) return;
          dstHost = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`;
          dstPort = buf.readUInt16BE(8);
          reqLen = 10;
        } else if (atyp === 0x03) {
          if (buf.length < 5) return;
          const domainLen = buf[4];
          if (domainLen === 0) return failAndClose(0x01);
          if (buf.length < 5 + domainLen + 2) return;
          dstHost = buf.subarray(5, 5 + domainLen).toString('utf8');
          dstPort = buf.readUInt16BE(5 + domainLen);
          reqLen = 5 + domainLen + 2;
        } else if (atyp === 0x04) {
          if (buf.length < 22) return;
          dstHost = formatIPv6(buf, 4);
          dstPort = buf.readUInt16BE(20);
          reqLen = 22;
        } else {
          return failAndClose(0x08);
        }

        if (cmd !== 0x01) return failAndClose(0x07);

        const rest = buf.subarray(reqLen);
        buf = Buffer.alloc(0);
        stage = 'connected';
        socket.off('data', onData);
        socket.off('error', onSocketError);
        socket.off('close', onSocketClose);
        socket.pause();

        try {
          client.forwardOut(
            socket.remoteAddress || '127.0.0.1',
            socket.remotePort || 0,
            dstHost,
            dstPort,
            (err, stream) => {
              if (err || disposed || entry.state !== 'active' || socket.destroyed) {
                entry.sockets.delete(socket);
                try {
                  if (!socket.destroyed && socket.writable) {
                    socket.end(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
                  } else {
                    socket.destroy();
                  }
                } catch {}
                try { stream?.close?.(); stream?.destroy?.(); } catch {}
                return;
              }
              try {
                socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
              } catch {
                entry.sockets.delete(socket);
                try { socket.destroy(); } catch {}
                try { stream.close?.(); stream.destroy?.(); } catch {}
                return;
              }
              bridgeStreams(entry, socket, stream, rest);
              socket.resume();
            }
          );
        } catch {
          failAndClose(0x01);
        }
      }
    };

    socket.on('data', onData);
  }

  function matchRemoteEntry(details) {
    for (const entry of entries.values()) {
      if (entry.rule.type !== 'R' || entry.state !== 'active') continue;
      if (entry.boundPort !== details.destPort) continue;
      const b = entry.rule.bindHost;
      if (!b || b === '0.0.0.0' || b === '::' || b === details.destIP) return entry;
      if ((b === 'localhost' && details.destIP === '127.0.0.1') || (b === '127.0.0.1' && details.destIP === 'localhost')) {
        return entry;
      }
    }
    return null;
  }

  const onTcpConnection = (details, accept, reject) => {
    if (disposed) { try { reject?.(); } catch {} return; }
    const entry = matchRemoteEntry(details);
    if (!entry) { try { reject?.(); } catch {} return; }
    let stream;
    try { stream = accept(); } catch { return; }
    const localSocket = net.connect({ host: entry.rule.targetHost, port: entry.rule.localPort });
    bridgeStreams(entry, localSocket, stream);
  };

  client?.on?.('tcp connection', onTcpConnection);

  async function start(id) {
    if (disposed) throw Error('会话已断开');
    const entry = entries.get(id);
    if (!entry) throw Error('隧道规则不存在');
    if (entry.state === 'active') return viewOf(entry);
    if (entry.state === 'starting') throw Error('隧道正在启动');

    entry.state = 'starting';
    entry.error = '';
    report();

    try {
      if (entry.rule.type === 'L' || entry.rule.type === 'D') {
        const handler = entry.rule.type === 'D' ? handleSocks5 : handleLocalForward;
        const server = net.createServer(socket => handler(entry, socket));
        entry.server = server;
        await new Promise((resolve, reject) => {
          const onErr = err => reject(err);
          server.once('error', onErr);
          server.listen(entry.rule.localPort, entry.rule.bindHost, () => {
            server.off('error', onErr);
            resolve();
          });
        });
        server.on('error', err => {
          if (entry.state === 'active') {
            entry.error = message(err);
            void stop(entry.rule.id, { preserveError: true });
          }
        });
        entry.boundPort = server.address()?.port ?? entry.rule.localPort;
        entry.state = 'active';
      } else {
        const actualPort = await new Promise((resolve, reject) => {
          try {
            client.forwardIn(entry.rule.bindHost, entry.rule.targetPort, (err, port) => {
              if (err) reject(err);
              else resolve(port || entry.rule.targetPort);
            });
          } catch (err) {
            reject(err);
          }
        });
        entry.boundPort = actualPort;
        entry.state = 'active';
      }
      report();
      return viewOf(entry);
    } catch (error) {
      await cleanupEntry(entry);
      entry.state = 'error';
      entry.error = message(error);
      report();
      throw Error('隧道启动失败（' + entry.rule.name + '）：' + entry.error);
    }
  }

  async function cleanupEntry(entry) {
    const srv = entry.server;
    entry.server = null;
    for (const sock of [...entry.sockets]) {
      try { sock.destroy(); } catch {}
    }
    entry.sockets.clear();
    for (const stream of [...entry.streams]) {
      try { stream.close?.(); } catch {}
      try { stream.destroy?.(); } catch {}
    }
    entry.streams.clear();
    entry.activeConnections = 0;

    if (srv) {
      await new Promise(resolve => {
        try { srv.close(() => resolve()); } catch { resolve(); }
      });
    }

    if (entry.rule.type === 'R' && entry.boundPort != null) {
      const boundPort = entry.boundPort;
      entry.boundPort = null;
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 250);
        timer.unref?.();
        try {
          client.unforwardIn(entry.rule.bindHost, boundPort, () => {
            clearTimeout(timer);
            resolve();
          });
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    } else {
      entry.boundPort = null;
    }
  }

  async function stop(id, { preserveError = false, silent = false } = {}) {
    const entry = entries.get(id);
    if (!entry) throw Error('隧道规则不存在');
    if (entry.state === 'stopped' && !entry.server && !entry.sockets.size && !entry.streams.size) {
      if (!preserveError) entry.error = '';
      return viewOf(entry);
    }
    entry.state = 'stopped';
    await cleanupEntry(entry);
    if (!preserveError) entry.error = '';
    if (!silent) report();
    return viewOf(entry);
  }

  async function add(ruleInput, { start: shouldStart = true } = {}) {
    if (disposed) throw Error('会话已断开');
    const rule = normalizeTunnelRule({ ...ruleInput, id: ruleInput?.id && !entries.has(ruleInput.id) ? ruleInput.id : randomUUID() });
    const entry = makeEntry(rule);
    entries.set(rule.id, entry);
    report();
    if (shouldStart) {
      return await start(rule.id);
    }
    return viewOf(entry);
  }

  async function remove(id) {
    const entry = entries.get(id);
    if (!entry) throw Error('隧道规则不存在');
    await stop(id, { silent: true });
    entries.delete(id);
    report();
    return list();
  }

  async function startAuto() {
    for (const entry of entries.values()) {
      if (disposed) break;
      if (entry.rule.autoStart) {
        try { await start(entry.rule.id); } catch {}
      }
    }
    return list();
  }

  async function dispose() {
    if (disposed) return;
    disposed = true;
    try { client?.off?.('tcp connection', onTcpConnection); } catch {}
    await Promise.all([...entries.values()].map(async entry => {
      entry.state = 'stopped';
      await cleanupEntry(entry);
    }));
  }

  return { list, add, start, stop, remove, startAuto, dispose };
}

module.exports = { normalizeTunnelRule, createTunnelManager };
