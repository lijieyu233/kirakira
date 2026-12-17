// 只监听回环地址；使用真实SSH协议，避免测试触碰用户服务器。
const fs = require('fs'), path = require('path'), net = require('net'), { generateKeyPairSync } = require('crypto');
const { Server, utils } = require('ssh2');
const { STATUS_CODE: S, flagsToString } = utils.sftp;
async function start(root, options = {}) {
  const key = options.key || generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
  const expectedUser = options.username || 'fixture';
  const expectedPass = options.password || 'fixture-secret';
  const clients = new Set(), forwardServers = new Set(), shells = [], modes = new Map(), control = { execReply: [], execLog: [], tcpipLog: [], failTcpip: false, failForwardIn: false, totalClients: 0, failWrite: false, delayWrite: 0, directoryEntries: new Map(), readDirBatchSize: 0, delayReadDir: 0, failReadDir: false, activeReads: 0, maxActiveReads: 0, readDirCalls: 0, closedDirs: 0, modes };
  const resolve = p => { const dest = path.resolve(root, '.' + path.posix.resolve('/', p)); if (dest !== root && !dest.startsWith(root + path.sep)) throw Error('越界'); return dest; };
  // follow=true 时走 statSync：SFTP 的 STAT 是跟随链接的，LSTAT 不跟随 ——
  // 两者结果不同正是「判断符号链接指向目录还是文件」的依据（2026-11-04 远程文件面板）。
  const attrs = (p, follow) => {
    const s = typeof p === 'number' ? fs.fstatSync(p) : (follow ? fs.statSync(p) : fs.lstatSync(p));
    const override = typeof p === 'string' ? modes.get(p) : undefined;
    const mode = override !== undefined ? ((s.mode & ~0o7777) | (override & 0o7777)) : s.mode;
    return { mode, uid: 0, gid: 0, size: s.size, atime: Math.floor(s.atimeMs / 1000), mtime: Math.floor(s.mtimeMs / 1000) };
  };
  const server = new Server({ hostKeys: [key] }, client => {
    clients.add(client); control.totalClients++;
    const clientForwards = new Map();
    client.on('error', () => {});
    client.on('close', () => {
      clients.delete(client);
      for (const entry of clientForwards.values()) {
        forwardServers.delete(entry);
        for (const sock of entry.sockets) try { sock.destroy(); } catch {}
        try { entry.server.close(); } catch {}
      }
      clientForwards.clear();
    });
    client.on('authentication', ctx => { const publicKey = options.publicKey && utils.parseKey(options.publicKey); if (ctx.username === expectedUser && (ctx.method === 'password' && ctx.password === expectedPass || ctx.method === 'publickey' && publicKey && ctx.key.data.equals(publicKey.getPublicSSH()) && (!ctx.signature || publicKey.verify(ctx.blob, ctx.signature, ctx.hashAlgo)))) ctx.accept(); else ctx.reject(); });
    client.on('tcpip', (accept, reject, info) => {
      control.tcpipLog.push({ srcIP: info.srcIP, srcPort: info.srcPort, destIP: info.destIP, destPort: info.destPort });
      if (control.failTcpip) return reject();
      const upstream = net.connect({ host: info.destIP, port: info.destPort });
      let opened = false;
      upstream.once('connect', () => {
        opened = true;
        const stream = accept();
        stream.on('error', () => { try { upstream.destroy(); } catch {} });
        upstream.on('error', () => { try { stream.destroy(); } catch {} });
        stream.on('close', () => { try { upstream.destroy(); } catch {} });
        upstream.on('close', () => { try { stream.destroy(); } catch {} });
        stream.pipe(upstream);
        upstream.pipe(stream);
      });
      upstream.on('error', () => { if (!opened) reject(); });
    });
    client.on('request', (accept, reject, name, info) => {
      if (name === 'tcpip-forward') {
        if (control.failForwardIn) return reject?.();
        const rawBind = info.bindAddr || '127.0.0.1';
        const listenHost = rawBind === '0.0.0.0' || rawBind === '::' || !rawBind ? '127.0.0.1' : rawBind;
        const sockets = new Set();
        const fwdServer = net.createServer(sock => {
          sockets.add(sock);
          sock.on('close', () => sockets.delete(sock));
          sock.on('error', () => { try { sock.destroy(); } catch {} });
          sock.pause();
          const addr = fwdServer.address();
          const boundPort = addr ? addr.port : info.bindPort;
          client.forwardOut(rawBind, boundPort, sock.remoteAddress || '127.0.0.1', sock.remotePort || 0, (err, stream) => {
            if (err || sock.destroyed) { try { sock.destroy(); } catch {} try { stream?.close?.(); } catch {} return; }
            stream.on('error', () => { try { sock.destroy(); } catch {} });
            stream.on('close', () => { try { sock.destroy(); } catch {} });
            sock.on('close', () => { try { stream.close?.(); stream.destroy?.(); } catch {} });
            stream.pipe(sock);
            sock.pipe(stream);
            sock.resume();
          });
        });
        fwdServer.on('error', () => reject?.());
        fwdServer.listen(info.bindPort || 0, listenHost, () => {
          const actualPort = fwdServer.address().port;
          const entry = { server: fwdServer, sockets, bindAddr: rawBind, port: actualPort };
          clientForwards.set(`${rawBind}:${actualPort}`, entry);
          forwardServers.add(entry);
          accept?.(actualPort);
        });
        return;
      }
      if (name === 'cancel-tcpip-forward') {
        const entry = clientForwards.get(`${info.bindAddr || '127.0.0.1'}:${info.bindPort}`) || clientForwards.get(`${info.bindAddr}:${info.bindPort}`);
        if (entry) {
          clientForwards.delete(`${entry.bindAddr}:${entry.port}`);
          forwardServers.delete(entry);
          for (const sock of entry.sockets) try { sock.destroy(); } catch {}
          entry.server.close(() => accept?.());
        } else {
          accept?.();
        }
        return;
      }
      reject?.();
    });
    client.on('ready', () => client.on('session', accept => {
      const session = accept(); let pty; const windowChanges = [];
      session.on('pty', (accept, _reject, info) => { pty = info; accept(); });
      session.on('window-change', (accept, _reject, info) => { windowChanges.push(info); if (pty) Object.assign(pty, info); accept?.(); });
      // exec：概览采集用（remote-service 的 OVERVIEW_SCRIPT）。
      // fixture 不真的跑 shell，而是回一段与真实服务器同格式的输出 —— 目的是验证
      // 「分段标记解析 + 各段解析逻辑」，不是验证 shell 本身。
      session.on('exec', (accept, _reject, info) => {
        const stream = accept();
        // 运维动作回放（2026-10-28）：control.execReply 里登记的规则优先命中。
        // 用于验证「remote.op → execOnce → 解析结果」这条链路，
        // 不需要真跑 docker/systemd，也不需要连真实服务器。
        const cmd = String(info && info.command || '');
        // 规则两种匹配方式：
        //   match  —— 命令里包含该子串（用于单个动作）
        //   whole  —— 整条命令完全等于该值（用于概览脚本这种多段拼装的大命令，
        //             否则任意一段命中都会把整条命令的回放吃掉，其余段就没有输出了）
        const rule = (control.execReply || []).find(r =>
          (r.whole && cmd === r.whole) || (!r.whole && r.match && cmd.includes(r.match)));
        if (rule) {
          control.execLog.push({ command: cmd, matched: rule.match });
          const body = typeof rule.out === 'function' ? rule.out(cmd) : String(rule.out ?? '');
          const code = rule.code === undefined ? 0 : rule.code;
          stream.write(body);
          setTimeout(() => { if (!stream.destroyed) { stream.exit(code); stream.end(); } }, 5);
          stream.on('error', () => {});
          return;
        }
        const mark = '@@MYIDE-OVERVIEW:';
        const out = [
          mark + 'os', 'NAME="Ubuntu"', 'VERSION_ID="22.04"', 'PRETTY_NAME="Ubuntu 22.04.3 LTS"',
          mark + 'kernel', '6.8.0-fixture', 'x86_64', 'fixture-host', '1700000000',
          mark + 'cpu', '4', '0.12 0.20 0.31 1/234 5678',
          mark + 'mem', 'MemTotal:        8000000 kB', 'MemFree:         2000000 kB',
          'MemAvailable:    4000000 kB', 'Buffers:          100000 kB', 'Cached:          800000 kB',
          mark + 'uptime', '3540.12',
          // cpu 行的数值刻意给一组能算出 25% 使用率的数字：
          // user=100 nice=0 system=50 idle=150 iowait=0 → idle/total=150/300=50%
          mark + 'stat', 'cpu  100 0 50 150 0 0 0 0 0 0',
          mark + 'disk', '/dev/sda1  10485760  5242880  5242880  50% /',
          mark + 'listen',
          'tcp   LISTEN 0      128          0.0.0.0:22         0.0.0.0:*    users:(("sshd",pid=1,fd=3))',
          'tcp   LISTEN 0      511          0.0.0.0:80         0.0.0.0:*    users:(("nginx",pid=2,fd=6))',
          mark + 'services',
          'ssh.service    loaded active running OpenBSD Secure Shell server',
          'nginx.service  loaded active running A high performance web server',
          mark + 'docker',
          // 真实格式：name, image, status, ports, runningFor（2026-10-28 扩展）
          ['web', 'nginx:1.25', 'Up 3 days (healthy)', '0.0.0.0:8080->80/tcp', '3 days ago'].join('\t'),
          ['db', 'postgres:16', 'Exited (1) 2 hours ago', '', '2 hours ago'].join('\t'),
          mark + 'stats',
          // 真实格式：Name	CPU%	MemUsage	Mem%
          'web	0.13%	73.93MiB / 256MiB	28.88%',
          'db	0%	0B / 0B	0%',
          mark + 'health',
          'web|healthy|2',
          'db||',
          mark + 'svcmeta',
          // 真实顺序：MemoryCurrent | UnitFileState | ActiveEnterTimestamp
          'ssh.service|184320|enabled|Sat 2026-07-04 21:17:00 CST',
          'nginx.service|52936704|disabled|Wed 2026-09-30 20:03:35 CST',
          mark + 'procs',
          // 列序：pid pcpu pmem rss etime comm args（2026-10-29 起 comm 在 args 之前）
          '    PID %CPU %MEM   RSS     ELAPSED COMMAND COMMAND',
          // args 为空、comm 有值：应显示 comm，而不是「未知进程」
          '3036595  199  7.0 267036 3-14:11:40 WebContent',
          '2334016  3.6 27.2 1036768 13-19:32:23 java /usr/bin/java -Xmx2G -jar server.jar nogui',
          '2726004  2.7  0.0    44 27-20:10:20 kworker/1:1 [kworker/1:1]',
          // comm 也是占位符时：退化成「PID <pid>」，至少能直接拿去查
          '3000001  0.5  0.1  1024 1:02:03 -',
          mark + 'du',
          '1048576\t/home/fixture/projects',
          '524288\t/home/fixture/downloads',
          mark + 'end',
        ].join('\n') + '\n';
        // 分两片写，顺带覆盖「data 事件多次到达」的情况。
        stream.write(out.slice(0, Math.floor(out.length / 2)));
        setTimeout(() => { if (!stream.destroyed) { stream.write(out.slice(Math.floor(out.length / 2))); stream.exit(0); stream.end(); } }, 10);
        stream.on('error', () => {});
      });
      session.on('shell', accept => {
        const stream = accept(), record = { stream, pty, input: '', windowChanges }; shells.push(record);
        const text = Buffer.from('\x1b[32m远程终端就绪\x1b[0m\r\n$ ');
        stream.write(text.subarray(0, 8)); setTimeout(() => { if (!stream.destroyed) stream.write(text.subarray(8)); }, 20);
        stream.on('data', data => { record.input += data.toString(); stream.write(data); }); stream.on('error', () => {});
      });
      session.on('sftp', accept => {
        const sftp = accept(), handles = new Map(); let next = 1;
        const wrap = (event, fn) => sftp.on(event, (id, ...args) => { try { fn(id, ...args); } catch (e) { sftp.status(id, e.code === 'ENOENT' ? S.NO_SUCH_FILE : S.FAILURE, e.message); } });
        const handle = (id, value) => { const b = Buffer.alloc(4); b.writeUInt32BE(next++); handles.set(b.toString('hex'), value); sftp.handle(id, b); };
        const get = b => { const h = handles.get(b.toString('hex')); if (!h) throw Error('句柄无效'); return h; };
        wrap('REALPATH', (id, p) => sftp.name(id, [{ filename: path.posix.resolve('/', p), longname: p, attrs: attrs(resolve(p)) }]));
        for (const op of ['STAT', 'LSTAT']) wrap(op, (id, p) => sftp.attrs(id, attrs(resolve(p), op === 'STAT')));
        wrap('OPENDIR', (id, p) => handle(id, { dir: resolve(p), offset: 0, entries: control.directoryEntries.get(path.posix.resolve('/', p)) }));
        wrap('READDIR', (id, h) => {
          const entry = get(h); entry.entries ||= fs.readdirSync(entry.dir).map(n => ({ filename: n, longname: n, attrs: attrs(path.join(entry.dir, n)) }));
          const files = entry.entries.slice(entry.offset, entry.offset + (control.readDirBatchSize || entry.entries.length)); entry.offset += files.length;
          control.readDirCalls++; control.activeReads++; control.maxActiveReads = Math.max(control.maxActiveReads, control.activeReads);
          setTimeout(() => { control.activeReads--; if (sftp.destroyed) return; if (control.failReadDir) sftp.status(id, S.FAILURE, '模拟目录读取失败'); else if (files.length) sftp.name(id, files); else sftp.status(id, S.EOF); }, typeof control.delayReadDir === 'function' ? control.delayReadDir(files, entry.offset) : control.delayReadDir);
        });
        wrap('OPEN', (id, p, flags, a) => handle(id, { fd: fs.openSync(resolve(p), flagsToString(flags), a.mode || 0o600) }));
        wrap('FSTAT', (id, h) => sftp.attrs(id, attrs(get(h).fd)));
        wrap('FSETSTAT', (id, h, a) => { if (a.size !== undefined) fs.ftruncateSync(get(h).fd, a.size); sftp.status(id, S.OK); });
        wrap('READ', (id, h, offset, length) => { const b = Buffer.alloc(length), read = fs.readSync(get(h).fd, b, 0, length, offset); if (read) sftp.data(id, b.subarray(0, read)); else sftp.status(id, S.EOF); });
        wrap('WRITE', (id, h, offset, data) => {
          if (control.failWrite) return sftp.status(id, S.FAILURE, '模拟写入失败');
          const fd = get(h).fd; fs.writeSync(fd, data, 0, data.length, offset);
          setTimeout(() => { if (!sftp.destroyed) sftp.status(id, S.OK); }, control.delayWrite);
        });
        wrap('CLOSE', (id, h) => { const entry = get(h); if (entry.fd !== undefined) fs.closeSync(entry.fd); else control.closedDirs++; handles.delete(h.toString('hex')); sftp.status(id, S.OK); });
        wrap('MKDIR', (id, p) => { fs.mkdirSync(resolve(p)); sftp.status(id, S.OK); });
        wrap('RMDIR', (id, p) => { const target = resolve(p); fs.rmdirSync(target); modes.delete(target); sftp.status(id, S.OK); });
        wrap('REMOVE', (id, p) => { const target = resolve(p); fs.unlinkSync(target); modes.delete(target); sftp.status(id, S.OK); });
        wrap('RENAME', (id, from, to) => { const src = resolve(from), dst = resolve(to); if (fs.existsSync(dst)) throw Error('目标已存在'); fs.renameSync(src, dst); if (modes.has(src)) { modes.set(dst, modes.get(src)); modes.delete(src); } sftp.status(id, S.OK); });
        wrap('SETSTAT', (id, p, a) => {
          const target = resolve(p);
          fs.lstatSync(target);
          if (a && a.mode !== undefined) {
            modes.set(target, a.mode & 0o7777);
            try { fs.chmodSync(target, a.mode & 0o777); } catch {}
          }
          sftp.status(id, S.OK);
        });
        sftp.on('error', () => {}); sftp.on('close', () => { for (const h of handles.values()) if (h.fd !== undefined) try { fs.closeSync(h.fd); } catch {} handles.clear(); });
      });
    }));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(options.port || 0, '127.0.0.1', resolve); });
  let closed = false;
  return { key, port: server.address().port, control, clients, shells, close: async () => { if (closed) return; closed = true; for (const entry of forwardServers) { for (const sock of entry.sockets) try { sock.destroy(); } catch {} try { entry.server.close(); } catch {} } forwardServers.clear(); clients.forEach(c => c.end()); await new Promise(r => server.close(r)); } };
}
module.exports = { start };
