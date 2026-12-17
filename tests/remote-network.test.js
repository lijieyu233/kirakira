const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const assert = require('assert/strict');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');
const { utils } = require('ssh2');
const { AgentProtocol } = require('../node_modules/ssh2/lib/agent.js');

const { start } = require('./fixtures/remote-ssh');
const SshConfig = require('../src/main/remote/remote-ssh-config');
const { createService } = require('../src/main/remote/remote-service');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-remote-net-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = fn();
    if (res) return res;
    await sleep(20);
  }
  throw Error('等待超时');
}

let passed = 0;
function check(name, ok, detail) {
  assert(ok, detail ? `${name} (${detail})` : name);
  passed++;
  console.log('ok ' + name);
}

const secretKey = crypto.randomBytes(32);
const fakeCrypto = {
  isEncryptionAvailable: () => true,
  encryptString: str => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', secretKey, iv);
    const data = Buffer.concat([cipher.update(str, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]);
  },
  decryptString: buf => {
    const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey, buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
  },
};

function startEchoServer(host = '127.0.0.1') {
  const sockets = new Set();
  const server = net.createServer(sock => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => {});
    sock.pipe(sock);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => {
      resolve({
        port: server.address().port,
        close: () => new Promise(r => {
          for (const s of sockets) try { s.destroy(); } catch {}
          server.close(r);
        }),
      });
    });
  });
}

function tcpEcho(host, port, payload) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    const chunks = [];
    let total = 0;
    const expected = Buffer.from(payload);
    sock.on('error', reject);
    sock.once('connect', () => sock.write(expected));
    sock.on('data', chunk => {
      chunks.push(chunk);
      total += chunk.length;
      if (total >= expected.length) {
        sock.end();
        resolve(Buffer.concat(chunks));
      }
    });
  });
}

function expectRefused(host, port) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(Error('端口仍处于监听状态'));
    }, 1000);
    sock.on('connect', () => {
      clearTimeout(timer);
      sock.destroy();
      reject(Error('端口未被关闭，仍可连接'));
    });
    sock.on('error', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

function socks5ConnectAndEcho({ proxyHost = '127.0.0.1', proxyPort, atyp, dstHost, dstPort, payload }) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: proxyHost, port: proxyPort });
    let stage = 'greeting';
    let buf = Buffer.alloc(0);
    const body = Buffer.from(payload);
    const chunks = [];

    const buildRequest = () => {
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(dstPort, 0);
      if (atyp === 0x01) {
        const octets = dstHost.split('.').map(Number);
        return Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x01, ...octets]), portBuf]);
      }
      if (atyp === 0x03) {
        const dom = Buffer.from(dstHost, 'utf8');
        return Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, dom.length]), dom, portBuf]);
      }
      if (atyp === 0x04) {
        const v6 = Buffer.from([0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,1]); // ::1
        return Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x04]), v6, portBuf]);
      }
      throw Error('未知 atyp');
    };

    sock.on('error', reject);
    sock.once('connect', () => {
      sock.write(Buffer.from([0x05, 0x01, 0x00]));
    });
    sock.on('data', chunk => {
      if (stage === 'data') {
        chunks.push(chunk);
        const got = Buffer.concat(chunks);
        if (got.length >= body.length) {
          sock.end();
          resolve(got);
        }
        return;
      }
      buf = Buffer.concat([buf, chunk]);
      if (stage === 'greeting' && buf.length >= 2) {
        if (buf[0] !== 0x05 || buf[1] !== 0x00) {
          sock.destroy();
          return reject(Error('SOCKS5 握手失败'));
        }
        buf = buf.subarray(2);
        stage = 'reply';
        sock.write(buildRequest());
      }
      if (stage === 'reply' && buf.length >= 10) {
        if (buf[0] !== 0x05 || buf[1] !== 0x00) {
          sock.destroy();
          return reject(Error('SOCKS5 CONNECT 被拒: ' + buf[1]));
        }
        const rest = buf.subarray(10);
        stage = 'data';
        if (rest.length) chunks.push(rest);
        sock.write(body);
      }
    });
  });
}

function startMockAgent(keyPairPem) {
  const parsedKey = utils.parseKey(keyPairPem);
  const pipePath = process.platform === 'win32'
    ? `\\\\.\\pipe\\myide-test-agent-${process.pid}-${crypto.randomUUID()}`
    : path.join(root, 'agent.sock');

  const sockets = new Set();
  const server = net.createServer(sock => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => {});
    const proto = new AgentProtocol(false);
    proto.on('error', () => {});
    sock.pipe(proto).pipe(sock);
    proto.on('identities', req => {
      proto.getIdentitiesReply(req, [{ pubKey: parsedKey }]);
    });
    proto.on('sign', (req, _pubKey, data, flags) => {
      const sig = parsedKey.sign(data, flags?.hash);
      if (sig instanceof Error) proto.failureReply(req);
      else proto.signReply(req, sig);
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(pipePath, () => {
      resolve({
        pipePath,
        publicKey: parsedKey.type + ' ' + parsedKey.getPublicSSH().toString('base64'),
        close: () => new Promise(r => {
          for (const s of sockets) try { s.destroy(); } catch {}
          server.close(r);
        }),
      });
    });
  });
}

(async () => {
  const servers = [];
  const cleanups = [];
  let service;
  const origAuthSock = process.env.SSH_AUTH_SOCK;

  try {
    // ── 1. ~/.ssh/config 解析、Include、多别名过滤通配符、私钥存在性、ProxyJump 与冲突导入 ──
    const fakeHome = path.join(root, 'home');
    const sshDir = path.join(fakeHome, '.ssh');
    const confDir = path.join(sshDir, 'conf.d');
    fs.mkdirSync(confDir, { recursive: true });
    const existingKey = path.join(sshDir, 'id_ed25519_test');
    fs.writeFileSync(existingKey, 'dummy-key');
    fs.writeFileSync(path.join(sshDir, 'config'), [
      '# 顶部注释',
      'Include conf.d/*.conf',
      '',
      'Host bastion jump-alias *.ignore-me',
      '  HostName 10.0.0.10',
      '  User ops',
      '  Port 2222',
      '  IdentityFile ~/.ssh/id_ed25519_test',
      '',
      'Host app-box',
      '  HostName 10.0.1.20',
      '  User deploy',
      '  ProxyJump jump-alias',
      '  IdentityFile ~/.ssh/non_existent_key',
      '',
      'Host *',
      '  User fallback-user',
      '  Port 2200',
    ].join('\n'), 'utf8');
    fs.writeFileSync(path.join(confDir, '01-prod.conf'), [
      'Host prod-db',
      '  HostName 10.0.2.30',
      '  ProxyJump bastion,app-box',
    ].join('\n'), 'utf8');

    const parsed = SshConfig.readSshConfig({ configPath: path.join(sshDir, 'config'), homeDir: fakeHome });
    check('SSH config 解析过滤 Host * 通配符并保留具名条目',
      parsed.entries.length === 3 && !parsed.entries.some(e => e.name.includes('*')));
    const bastionEntry = parsed.entries.find(e => e.name === 'bastion');
    check('多别名 Host 提取主名与全部别名且过滤通配符',
      !!bastionEntry && bastionEntry.aliases.join(',') === 'bastion,jump-alias' && bastionEntry.host === '10.0.0.10' && bastionEntry.port === 2222);
    check('IdentityFile 展开 ~ 并检测私钥文件存在',
      bastionEntry.identityFile === existingKey && bastionEntry.identityFileExists === true);
    const appEntry = parsed.entries.find(e => e.name === 'app-box');
    check('不存在的 IdentityFile 标记 identityFileExists=false',
      !!appEntry && appEntry.identityFile.endsWith('non_existent_key') && appEntry.identityFileExists === false && appEntry.proxyJump === 'jump-alias');
    const prodDbEntry = parsed.entries.find(e => e.name === 'prod-db');
    check('Include 子目录配置正确加载且继承 Host * 默认 User/Port',
      !!prodDbEntry && prodDbEntry.host === '10.0.2.30' && prodDbEntry.username === 'fallback-user' && prodDbEntry.port === 2200 && prodDbEntry.proxyJumpChain.length === 2);

    const edgeParsed = SshConfig.parseSshConfig([
      'Host web1.internal web2.internal',
      '  HostName=%h.corp',
      '  User=edge',
      '  Port=2202',
      'Match host web1.internal',
      '  User should-not-override',
    ].join('\n'), { homeDir: fakeHome });
    check('支持 Key=Value、%h 占位符展开并隔离 Match 块',
      edgeParsed.entries.length === 2
      && edgeParsed.entries[0].host === 'web1.internal.corp'
      && edgeParsed.entries[1].host === 'web2.internal.corp'
      && edgeParsed.entries[0].username === 'edge'
      && edgeParsed.entries[0].port === 2202);

    // ── 2. 初始化 remote-service + 冲突预览/批量导入 + 无损迁移旧 remote.json ──
    const remoteJsonPath = path.join(root, 'remote.json');
    fs.writeFileSync(remoteJsonPath, JSON.stringify({
      profiles: [{ id: 'legacy-1', name: 'bastion', host: '10.0.0.10', port: 2222, username: 'ops', auth: 'password', privateKey: '' }],
      hosts: {},
    }, null, 2), 'utf8');

    const events = [];
    service = createService({
      file: remoteJsonPath,
      crypto: fakeCrypto,
      verifyHost: async () => true,
      emit: e => events.push(e),
    });

    const loadedLegacy = service.load();
    check('兼容旧版 remote.json 无损读取并补齐默认分组/跳板机/隧道字段',
      loadedLegacy.profiles.length === 1 && loadedLegacy.profiles[0].group === '' && loadedLegacy.profiles[0].jumpProfileId === '' && Array.isArray(loadedLegacy.profiles[0].tunnels));

    const preview = SshConfig.previewSshConfig({ configPath: path.join(sshDir, 'config'), profiles: loadedLegacy.profiles, homeDir: fakeHome });
    const bastionPrev = preview.entries.find(e => e.name === 'bastion');
    const appPrev = preview.entries.find(e => e.name === 'app-box');
    check('预览检测已存在同名/同端点冲突并标出 ProxyJump 映射',
      !!bastionPrev.conflict && bastionPrev.defaultAction === 'skip' && !!appPrev.proxyJumpInfo?.resolved);

    const imported = service.sshConfigImport([
      { ...bastionPrev, conflictAction: 'update', group: '跳板区' },
      { ...appPrev, conflictAction: 'import', group: '业务区' },
      { ...preview.entries.find(e => e.name === 'prod-db'), conflictAction: 'import', group: '业务区' },
    ], loadedLegacy.version);
    const importedBastion = imported.profiles.find(p => p.name === 'bastion');
    const importedApp = imported.profiles.find(p => p.name === 'app-box');
    const importedDb = imported.profiles.find(p => p.name === 'prod-db');
    check('批量导入更新冲突项并两趟解析 ProxyJump 到跳板机配置 ID',
      imported.updated === 1 && imported.created === 2
      && importedBastion.group === '跳板区' && importedBastion.auth === 'key'
      && importedApp.jumpProfileId === importedBastion.id
      && importedDb.jumpProfileId === importedApp.id);

    // ── 3. SSH Agent 认证连通性（真实 named pipe / unix socket OpenSSH Agent）──
    const agentKeyPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const agentPem = agentKeyPair.privateKey.export({ type: 'pkcs1', format: 'pem' });
    const mockAgent = await startMockAgent(agentPem);
    cleanups.push(() => mockAgent.close());
    process.env.SSH_AUTH_SOCK = mockAgent.pipePath;

    const agentDir = path.join(root, 'srv-agent');
    fs.mkdirSync(agentDir);
    const agentServer = await start(agentDir, { publicKey: mockAgent.publicKey });
    servers.push(agentServer);

    const savedAgent = service.save({
      name: 'Agent服务器',
      group: '研发',
      host: '127.0.0.1',
      port: agentServer.port,
      username: 'fixture',
      auth: 'agent',
    }, service.load().version);
    const agentProfile = savedAgent.profiles.find(p => p.name === 'Agent服务器');
    const agentSession = await service.connect(agentProfile.id);
    check('SSH Agent 认证通过真实 SSH_AUTH_SOCK 完成签名并建立 SFTP 会话',
      agentSession.state === 'connected' && (await service.list(agentSession.id, '/')).path === '/');
    await service.disconnect(agentSession.id);

    if (process.platform === 'win32') {
      const capturedConfigs = [];
      const { EventEmitter } = require('events');
      const probeSvc = createService({
        file: remoteJsonPath,
        crypto: fakeCrypto,
        verifyHost: async () => true,
        clientFactory: () => {
          const ee = new EventEmitter();
          ee.destroy = () => {};
          ee.connect = cfg => {
            capturedConfigs.push(cfg);
            setImmediate(() => ee.emit('error', Error('probe-stop')));
          };
          return ee;
        },
      });
      const prevSock = process.env.SSH_AUTH_SOCK;
      delete process.env.SSH_AUTH_SOCK;
      try {
        await assert.rejects(() => probeSvc.connect(agentProfile.id), /probe-stop/);
      } finally {
        if (prevSock !== undefined) process.env.SSH_AUTH_SOCK = prevSock;
        probeSvc.dispose();
      }
      check('Windows 未设置 SSH_AUTH_SOCK 时自动回退 \\\\.\\pipe\\openssh-ssh-agent',
        capturedConfigs.at(-1)?.agent === '\\\\.\\pipe\\openssh-ssh-agent');
    }

    // ── 4. ProxyJump 多跳链式连接（A -> B -> C）与环路拦截/断线清理 ──
    const dirA = path.join(root, 'srv-a'), dirB = path.join(root, 'srv-b'), dirC = path.join(root, 'srv-c');
    fs.mkdirSync(dirA); fs.mkdirSync(dirB); fs.mkdirSync(dirC);
    fs.writeFileSync(path.join(dirC, 'from-c.txt'), 'target-c');
    const srvA = await start(dirA, { username: 'userA', password: 'pwA' });
    const srvB = await start(dirB, { username: 'userB', password: 'pwB' });
    const srvC = await start(dirC, { username: 'userC', password: 'pwC' });
    servers.push(srvA, srvB, srvC);

    let cfg = service.save({ name: '跳板A', host: '127.0.0.1', port: srvA.port, username: 'userA', auth: 'password', remember: true, password: 'pwA' }, service.load().version);
    const profA = cfg.profiles.at(-1);
    cfg = service.save({ name: '跳板B', host: '127.0.0.1', port: srvB.port, username: 'userB', auth: 'password', remember: true, password: 'pwB', jumpProfileId: profA.id }, cfg.version);
    const profB = cfg.profiles.at(-1);
    cfg = service.save({ name: '目标C', host: '127.0.0.1', port: srvC.port, username: 'userC', auth: 'password', remember: true, password: 'pwC', jumpProfileId: profB.id }, cfg.version);
    const profC = cfg.profiles.at(-1);

    // 保存时拦截循环引用（A -> C -> B -> A）
    assert.throws(() => service.save({ ...profA, jumpProfileId: profC.id }, service.load().version), /循环/);
    check('保存配置时拦截 ProxyJump 循环引用', true);

    // 直接注入磁盘环路（A <-> B）时连接报错并清理
    const rawDisk = JSON.parse(fs.readFileSync(remoteJsonPath, 'utf8'));
    rawDisk.profiles.push(
      { id: 'cyc-a', name: '环A', host: '127.0.0.1', port: srvA.port, username: 'userA', auth: 'password', privateKey: '', jumpProfileId: 'cyc-b' },
      { id: 'cyc-b', name: '环B', host: '127.0.0.1', port: srvB.port, username: 'userB', auth: 'password', privateKey: '', jumpProfileId: 'cyc-a' }
    );
    fs.writeFileSync(remoteJsonPath, JSON.stringify(rawDisk, null, 2), 'utf8');
    await assert.rejects(() => service.connect('cyc-a'), /循环/);
    check('连接时检测 ProxyJump 环路立即报错且零连接泄漏',
      srvA.clients.size === 0 && srvB.clients.size === 0);

    // 中间跳失败时清理上游连接
    await assert.rejects(() => service.connect(profC.id, { jumpCredentials: { [profB.id]: { password: 'wrong' } } }));
    await sleep(60);
    check('多跳中间节点认证失败时自动清理上游跳板机 Client', srvA.clients.size === 0 && srvB.clients.size === 0);

    // 完整 A -> B -> C 连通
    const sessC = await service.connect(profC.id);
    const filesC = await service.list(sessC.id, '/');
    check('ProxyJump A -> B -> C 多跳链式 forwardOut 连通并正常列出目标服务器文件',
      sessC.state === 'connected'
      && filesC.entries.some(e => e.name === 'from-c.txt')
      && srvA.control.tcpipLog.some(l => l.destPort === srvB.port)
      && srvB.control.tcpipLog.some(l => l.destPort === srvC.port));
    await service.disconnect(sessC.id);
    await sleep(80);
    check('断开多跳会话时级联关闭上游全部跳板机 Client',
      srvA.clients.size === 0 && srvB.clients.size === 0 && srvC.clients.size === 0);

    // ── 5. 端口转发隧道（L / D SOCKS5 / R）真实 TCP 收发、活动计数与断线清理 ──
    const echo = await startEchoServer('127.0.0.1');
    cleanups.push(() => echo.close());

    let echoV6 = null;
    try { echoV6 = await startEchoServer('::1'); cleanups.push(() => echoV6.close()); } catch {}

    const tunDir = path.join(root, 'srv-tun');
    fs.mkdirSync(tunDir);
    const tunServer = await start(tunDir);
    servers.push(tunServer);

    cfg = service.save({
      name: '隧道服务器',
      group: '研发',
      host: '127.0.0.1',
      port: tunServer.port,
      username: 'fixture',
      auth: 'password',
      remember: true,
      password: 'fixture-secret',
      tunnels: [
        { name: '预设本地映射', type: 'L', bindHost: '127.0.0.1', localPort: 0, targetHost: '127.0.0.1', targetPort: echo.port, autoStart: true },
        { name: '预设未自启规则', type: 'D', bindHost: '127.0.0.1', localPort: 0, targetHost: '', targetPort: 0, autoStart: false },
      ],
    }, service.load().version);
    const tunProfile = cfg.profiles.at(-1);

    const tunSession = await service.connect(tunProfile.id);
    const initialTunnels = service.tunnelList(tunSession.id);
    const localRule = initialTunnels.find(t => t.name === '预设本地映射');
    const idleRule = initialTunnels.find(t => t.name === '预设未自启规则');
    check('连接后 autoStart 隧道自动启动，非自启规则保持 stopped',
      localRule?.state === 'active' && localRule.boundPort > 0 && idleRule?.state === 'stopped');

    // 本地转发 (L) 真实 TCP 收发
    const lEcho = await tcpEcho('127.0.0.1', localRule.boundPort, 'hello-local-forward');
    await sleep(40);
    const afterLocalList = service.tunnelList(tunSession.id);
    const localAfter = afterLocalList.find(t => t.id === localRule.id);
    check('本地转发 (L) 真实 TCP 往返字节一致且统计连接计数',
      lEcho.toString() === 'hello-local-forward' && localAfter.totalConnections >= 1 && localAfter.activeConnections === 0);

    // 动态 SOCKS5 (D) IPv4 + 域名 + IPv6
    const socksRule = await service.tunnelStart(tunSession.id, idleRule.id);
    check('运行中一键启动 SOCKS5 隧道成功', socksRule.state === 'active' && socksRule.boundPort > 0);
    const v4Echo = await socks5ConnectAndEcho({ proxyPort: socksRule.boundPort, atyp: 0x01, dstHost: '127.0.0.1', dstPort: echo.port, payload: 'socks5-ipv4' });
    const domEcho = await socks5ConnectAndEcho({ proxyPort: socksRule.boundPort, atyp: 0x03, dstHost: 'localhost', dstPort: echo.port, payload: 'socks5-domain' });
    let v6Ok = true;
    if (echoV6) {
      const v6Echo = await socks5ConnectAndEcho({ proxyPort: socksRule.boundPort, atyp: 0x04, dstHost: '::1', dstPort: echoV6.port, payload: 'socks5-ipv6' });
      v6Ok = v6Echo.toString() === 'socks5-ipv6';
    }
    check('动态 SOCKS5 (D) 支持 IPv4 / 域名 / IPv6 并真实转发数据',
      v4Echo.toString() === 'socks5-ipv4' && domEcho.toString() === 'socks5-domain' && v6Ok);

    // 远程转发 (R) 真实 TCP 收发
    const remoteRule = await service.tunnelAdd(tunSession.id, {
      name: '运行中远程映射',
      type: 'R',
      bindHost: '127.0.0.1',
      localPort: echo.port,
      targetHost: '127.0.0.1',
      targetPort: 0,
    }, { start: true });
    check('运行中新增并启动远程转发 (R) 隧道成功', remoteRule.state === 'active' && remoteRule.boundPort > 0);
    const rEcho = await tcpEcho('127.0.0.1', remoteRule.boundPort, 'hello-remote-forward');
    check('远程转发 (R) 真实 TCP 往返字节一致', rEcho.toString() === 'hello-remote-forward');

    // 停止单个隧道验证释放端口
    const lPort = localRule.boundPort, dPort = socksRule.boundPort, rPort = remoteRule.boundPort;
    await service.tunnelStop(tunSession.id, localRule.id);
    await expectRefused('127.0.0.1', lPort);
    check('停止单条隧道后彻底关闭 net.Server 释放本地端口', true);

    // 断开会话清理全部残留隧道端口
    await service.disconnect(tunSession.id);
    await sleep(60);
    await expectRefused('127.0.0.1', dPort);
    await expectRefused('127.0.0.1', rPort);
    check('会话断开后自动销毁全部 L/D/R 隧道句柄并释放端口无泄漏', true);

    // ── 6. 前端 DOM 交互测试（侧栏分组/筛选、配置弹窗、SSH导入预览、顶栏隧道气泡与角标） ──
    const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
    const dom = new JSDOM(html, { url: 'https://t.test', runScripts: 'outside-only', pretendToBeVisual: true });
    cleanups.push(() => dom.window.close());
    const w = dom.window;
    Object.defineProperty(w, 'crypto', { value: crypto.webcrypto });

    let eventCb = null;
    const copiedTexts = [];
    let modalStackRef = [];
    const domState = {
      profiles: [
        { id: 'p1', name: '生产网关', group: '生产环境', host: '10.1.0.1', port: 22, username: 'ops', auth: 'agent', privateKey: '', jumpProfileId: '', tunnels: [], hasSecret: false },
        { id: 'p2', name: '内网应用', group: '生产环境', host: '10.1.0.2', port: 22, username: 'app', auth: 'password', privateKey: '', jumpProfileId: 'p1', tunnels: [{ id: 't1', name: 'Web', type: 'L', bindHost: '127.0.0.1', localPort: 18080, targetHost: '127.0.0.1', targetPort: 80, autoStart: true }], hasSecret: true },
        { id: 'p3', name: '测试机', group: '', host: '10.2.0.3', port: 22, username: 'dev', auth: 'password', privateKey: '', jumpProfileId: '', tunnels: [], hasSecret: true },
      ],
      version: 'v1',
      sessions: [],
      tunnels: {},
    };

    const wrapOk = data => ({ ok: true, data });
    w.MI = { toast() {}, log() {}, perf: (_n, fn) => fn() };
    w.Modal = {
      stack: modalStackRef,
      show(box) {
        const mask = w.document.getElementById('modal-mask');
        mask.classList.remove('hidden');
        box.classList.add('modal-panel');
        mask.append(box);
        modalStackRef.push(box);
      },
      hide() {
        const top = modalStackRef.pop();
        if (top) top.remove();
        if (!modalStackRef.length) w.document.getElementById('modal-mask').classList.add('hidden');
        top?.onModalHide?.();
      },
      confirm: async () => true,
      prompt: async () => null,
    };
    w.Viewer = { openFile: async () => {} };
    w.Terminal = class { constructor() { this.options = { theme: {} }; } loadAddon() {} open() {} onData() {} attachCustomKeyEventHandler() {} writeln() {} dispose() {} focus() {} };
    w.FitAddon = { FitAddon: class { fit() {} } };

    w.myIDE = {
      clip: { copy: async text => { copiedTexts.push(text); } },
      fs: { pickFile: async () => null },
      remote: {
        load: async () => wrapOk({ profiles: domState.profiles, version: domState.version }),
        save: async (input) => {
          const id = input.id || 'p-' + (domState.profiles.length + 1);
          const next = {
            id,
            name: input.name,
            group: input.group || '',
            host: input.host,
            port: Number(input.port || 22),
            username: input.username,
            auth: input.auth,
            privateKey: input.privateKey || '',
            jumpProfileId: input.jumpProfileId || '',
            tunnels: input.tunnels || [],
            hasSecret: !!input.remember,
          };
          const idx = domState.profiles.findIndex(p => p.id === id);
          if (idx >= 0) domState.profiles[idx] = next; else domState.profiles.push(next);
          domState.version = 'v-' + Math.random();
          return wrapOk({ profiles: domState.profiles, version: domState.version });
        },
        remove: async (id) => {
          domState.profiles = domState.profiles.filter(p => p.id !== id);
          return wrapOk({ profiles: domState.profiles, version: domState.version });
        },
        connect: async (profileId) => {
          const p = domState.profiles.find(x => x.id === profileId);
          const s = { id: 'sess-' + profileId, profileId, name: p.name, host: p.host, port: p.port, username: p.username, group: p.group, jumpProfileId: p.jumpProfileId, state: 'connected', error: '', home: '/home/app' };
          domState.sessions.push(s);
          domState.tunnels[s.id] = (p.tunnels || []).map(t => ({
            ...t,
            sessionId: s.id,
            state: t.autoStart ? 'active' : 'stopped',
            boundPort: t.autoStart ? t.localPort : null,
            listenAddress: t.autoStart ? `${t.bindHost}:${t.localPort}` : '',
            activeConnections: 0,
            totalConnections: 0,
            error: '',
          }));
          eventCb?.({ type: 'session', session: s });
          eventCb?.({ type: 'tunnels', sessionId: s.id, tunnels: domState.tunnels[s.id] });
          return wrapOk(s);
        },
        disconnect: async (id) => {
          domState.tunnels[id] = [];
          eventCb?.({ type: 'tunnels', sessionId: id, tunnels: [] });
          return wrapOk(true);
        },
        openTerminal: async () => wrapOk({ id: 'term-1' }),
        list: async () => wrapOk({ path: '/home/app', entries: [] }),
        localList: async () => wrapOk({ path: 'C:\\', entries: [] }),
        snapshot: async () => wrapOk({ sessions: domState.sessions, jobs: [], tunnels: domState.tunnels }),
        sshConfigPreview: async () => wrapOk({
          path: '~/.ssh/config',
          exists: true,
          warnings: [],
          entries: [
            { name: '新跳板', aliases: ['新跳板'], host: '10.9.0.1', port: 22, username: 'jump', auth: 'key', privateKey: '/k', identityFile: '/k', identityFileExists: true, proxyJump: '', proxyJumpInfo: null, conflict: null },
            { name: '测试机', aliases: ['测试机'], host: '10.2.0.3', port: 22, username: 'dev', auth: 'agent', privateKey: '', identityFile: '', identityFileExists: null, proxyJump: '新跳板', proxyJumpInfo: { resolved: true, immediateTarget: '新跳板' }, conflict: { type: 'both', existingId: 'p3', existingName: '测试机' } },
          ],
        }),
        sshConfigImport: async (items) => {
          let created = 0, updated = 0;
          for (const it of items) {
            if (it.conflictAction === 'update') updated++;
            else {
              created++;
              domState.profiles.push({ id: 'imp-' + created, name: it.name, group: '', host: it.host, port: it.port, username: it.username, auth: it.auth, privateKey: it.privateKey || '', jumpProfileId: '', tunnels: [], hasSecret: false });
            }
          }
          domState.version = 'v-imp';
          return wrapOk({ profiles: domState.profiles, version: domState.version, created, updated, skipped: 0 });
        },
        tunnelList: async (id) => wrapOk(domState.tunnels[id] || []),
        tunnelAdd: async (id, rule, opts) => {
          const item = {
            ...rule,
            id: 'rt-' + ((domState.tunnels[id]?.length || 0) + 1),
            sessionId: id,
            state: opts?.start ? 'active' : 'stopped',
            boundPort: opts?.start ? rule.localPort : null,
            listenAddress: opts?.start ? `${rule.bindHost}:${rule.localPort}` : '',
            activeConnections: 0,
            totalConnections: 0,
            error: '',
          };
          domState.tunnels[id] = [...(domState.tunnels[id] || []), item];
          eventCb?.({ type: 'tunnels', sessionId: id, tunnels: domState.tunnels[id] });
          return wrapOk(item);
        },
        tunnelStart: async (id, tid) => {
          domState.tunnels[id] = domState.tunnels[id].map(t => t.id === tid ? { ...t, state: 'active', boundPort: t.localPort || 19090, listenAddress: `${t.bindHost}:${t.localPort || 19090}` } : t);
          eventCb?.({ type: 'tunnels', sessionId: id, tunnels: domState.tunnels[id] });
          return wrapOk(domState.tunnels[id].find(t => t.id === tid));
        },
        tunnelStop: async (id, tid) => {
          domState.tunnels[id] = domState.tunnels[id].map(t => t.id === tid ? { ...t, state: 'stopped', boundPort: null, listenAddress: '' } : t);
          eventCb?.({ type: 'tunnels', sessionId: id, tunnels: domState.tunnels[id] });
          return wrapOk(domState.tunnels[id].find(t => t.id === tid));
        },
        tunnelRemove: async (id, tid) => {
          domState.tunnels[id] = domState.tunnels[id].filter(t => t.id !== tid);
          eventCb?.({ type: 'tunnels', sessionId: id, tunnels: domState.tunnels[id] });
          return wrapOk(domState.tunnels[id]);
        },
        onEvent: cb => { eventCb = cb; return () => { eventCb = null; }; },
      },
    };

    w.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'remote-panel.js'), 'utf8'));
    w.RemotePanel.init();
    await sleep(30);

    // 侧栏分组展示与折叠
    const groupHeads = [...w.document.querySelectorAll('.remote-group-head')];
    check('侧栏按 group 分组展示（默认分组 + 生产环境）',
      groupHeads.length === 2 && groupHeads.some(g => g.textContent.includes('默认分组')) && groupHeads.some(g => g.textContent.includes('生产环境')));
    const prodGroupBtn = groupHeads.find(g => g.textContent.includes('生产环境'));
    prodGroupBtn.click();
    check('点击分组头可折叠隐藏该组服务器列表',
      w.document.querySelectorAll('.remote-profile').length === 1 && w.document.querySelector('[data-remote-group="生产环境"]').classList.contains('is-collapsed'));
    w.document.querySelector('[data-remote-group="生产环境"]').click();
    check('再次点击分组头展开服务器列表', w.document.querySelectorAll('.remote-profile').length === 3);

    // 侧栏即时搜索筛选（支持按分组/主机/名称/用户名）
    const searchEl = w.document.getElementById('remote-profile-search');
    searchEl.value = '生产环境';
    searchEl.dispatchEvent(new w.Event('input', { bubbles: true }));
    check('侧栏搜索支持按分组名即时筛选',
      w.document.querySelectorAll('.remote-profile').length === 2 && !w.document.getElementById('remote-profile-search-clear').classList.contains('hidden'));
    w.document.getElementById('remote-profile-search-clear').click();
    check('清空搜索恢复完整列表', w.document.querySelectorAll('.remote-profile').length === 3);

    // 编辑配置弹窗：卡片 hover/选中编辑入口、分组、SSH Agent、前置跳板机排除自身、预设隧道
    w.document.querySelector('[data-profile="p2"]').click();
    await sleep(20);
    w.document.querySelector('[data-profile="p2"] [data-profile-act="edit"]').click();
    const formEl = w.document.querySelector('.remote-form form');
    const jumpOptionIds = [...formEl.elements.jumpProfileId.options].map(o => o.value);
    check('编辑弹窗前置跳板机下拉列出其它服务器且排除自身',
      jumpOptionIds.includes('p1') && jumpOptionIds.includes('p3') && !jumpOptionIds.includes('p2'));
    formEl.elements.auth.value = 'agent';
    formEl.elements.auth.dispatchEvent(new w.Event('change', { bubbles: true }));
    check('切换认证方式为 SSH Agent 时显示提示并隐藏密码/私钥与记住复选框',
      formEl.querySelector('[data-auth="password"]').hidden === true
      && formEl.querySelector('[data-auth="key"]').hidden === true
      && formEl.querySelector('[data-auth="agent"]').hidden === false
      && formEl.querySelector('[data-remember-wrap]').hidden === true);

    // 表单内新增预设端口转发隧道并保存分组
    formEl.querySelector('#rem-tunnel-add-btn').click();
    const comp = formEl.querySelector('#rem-tunnel-composer');
    comp.querySelector('[data-tf="name"]').value = 'Redis通道';
    comp.querySelector('[data-tf="localPort"]').value = '16379';
    comp.querySelector('[data-tf="targetPort"]').value = '6379';
    comp.querySelector('[data-tf="autoStart"]').checked = false;
    comp.querySelector('#rem-tunnel-save-btn').click();
    check('配置弹窗可添加预设隧道规则并显示映射摘要',
      formEl.querySelector('#rem-tunnels-list').textContent.includes('Redis通道')
      && formEl.querySelector('#rem-tunnels-list').textContent.includes('127.0.0.1:16379 → 127.0.0.1:6379'));
    formEl.elements.group.value = '核心生产';
    formEl.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await until(() => !w.document.querySelector('.remote-form'));
    check('保存弹窗写入分组与预设隧道并刷新侧栏分组',
      domState.profiles.find(p => p.id === 'p2')?.group === '核心生产'
      && domState.profiles.find(p => p.id === 'p2')?.tunnels.some(t => t.name === 'Redis通道' && t.autoStart === false)
      && [...w.document.querySelectorAll('.remote-group-head')].some(g => g.textContent.includes('核心生产')));

    // ~/.ssh/config 导入预览弹窗（经由侧栏 ⋯ 更多菜单）
    w.document.getElementById('remote-side-more').click();
    check('侧栏 ⋯ 更多菜单展开后包含导入与刷新入口',
      !w.document.getElementById('remote-side-more-menu').classList.contains('hidden')
      && !!w.document.getElementById('remote-import-ssh')
      && !!w.document.getElementById('remote-refresh'));
    w.document.getElementById('remote-import-ssh').click();
    await until(() => w.document.querySelector('.remote-import-modal'));
    const impModal = w.document.querySelector('.remote-import-modal');
    check('导入预览弹窗展示私钥存在状态、ProxyJump 映射与冲突标记',
      impModal.textContent.includes('新跳板')
      && impModal.textContent.includes('私钥: k（存在）')
      && impModal.textContent.includes('跳板机: 新跳板')
      && impModal.textContent.includes('同名且同地址冲突'));
    w.document.getElementById('rem-imp-submit').click();
    await until(() => !w.document.querySelector('.remote-import-modal'));
    check('确认导入后新增服务器立即出现在侧栏',
      domState.profiles.some(p => p.name === '新跳板') && w.document.querySelectorAll('.remote-profile').length === 4);

    // 连接含预设隧道的服务器 p2 -> 顶栏已连接态隐藏「连接」、显示「隧道」按钮、角标与气泡弹层交互
    w.document.querySelector('[data-profile="p2"]').click();
    await sleep(20);
    check('未连接态隐藏断开/隧道/新终端按钮，仅保留连接按钮',
      !w.document.getElementById('remote-connect').classList.contains('hidden')
      && w.document.getElementById('remote-disconnect').classList.contains('hidden')
      && w.document.getElementById('remote-tunnels-btn').classList.contains('hidden')
      && w.document.getElementById('remote-new-terminal').classList.contains('hidden'));
    w.document.getElementById('remote-connect').click();
    await until(() => w.document.getElementById('remote-tunnels-badge').textContent === '1' && !w.document.getElementById('remote-tunnels-btn').disabled);
    check('连接后顶栏隐藏连接按钮，隧道按钮可用且角标同步显示活跃隧道数 1',
      w.document.getElementById('remote-connect').classList.contains('hidden')
      && !w.document.getElementById('remote-tunnels-badge').classList.contains('hidden')
      && w.document.getElementById('remote-tunnels-badge').textContent === '1');

    w.document.getElementById('remote-tunnels-btn').click();
    const pop = w.document.getElementById('remote-tunnels-popover');
    check('点击顶栏隧道按钮展开气泡弹层并显示当前规则',
      !!pop && pop.textContent.includes('127.0.0.1:18080 → 127.0.0.1:80'));

    // 一键复制监听地址
    pop.querySelector('[data-tunnel-copy]').click();
    check('隧道弹层一键复制本地监听地址', copiedTexts.at(-1) === '127.0.0.1:18080');

    // 弹层内新建隧道规则 -> 角标变为 2
    pop.querySelector('[data-tp-new]').click();
    const tpForm = pop.querySelector('#remote-tp-form');
    tpForm.elements.type.value = 'D';
    tpForm.elements.type.dispatchEvent(new w.Event('change', { bubbles: true }));
    const tpFormNow = pop.querySelector('#remote-tp-form');
    tpFormNow.elements.name.value = '代理';
    tpFormNow.elements.localPort.value = '11080';
    tpFormNow.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await until(() => w.document.getElementById('remote-tunnels-badge').textContent === '2');
    check('弹层新建 SOCKS5 隧道后列表更新且角标同步增至 2',
      pop.textContent.includes('SOCKS5 127.0.0.1:11080') && w.document.getElementById('remote-tunnels-badge').textContent === '2');

    // 停止两条隧道 -> 角标自动隐藏
    for (let i = 0; i < 4; i++) {
      const activeToggle = [...pop.querySelectorAll('[data-tunnel-toggle]')].find(b => b.textContent === '停止');
      if (!activeToggle) break;
      activeToggle.click();
      await sleep(20);
    }
    await until(() => w.document.getElementById('remote-tunnels-badge').classList.contains('hidden'));
    check('全部隧道停止后角标自动隐藏', w.document.getElementById('remote-tunnels-badge').classList.contains('hidden'));

    // 重新启动第一条隧道 -> 角标恢复显示 1
    pop.querySelector('[data-tunnel-toggle]').click();
    await until(() => !w.document.getElementById('remote-tunnels-badge').classList.contains('hidden') && w.document.getElementById('remote-tunnels-badge').textContent === '1');
    check('再次启动隧道后角标恢复显示 1', w.document.getElementById('remote-tunnels-badge').textContent === '1');

    // 弹层删除一条隧道规则并按 Esc 收起弹层
    const countBeforeDel = pop.querySelectorAll('.remote-tp-item').length;
    pop.querySelector('[data-tunnel-remove]').click();
    await until(() => pop.querySelectorAll('.remote-tp-item').length === countBeforeDel - 1);
    check('弹层删除隧道规则后列表与角标同步更新',
      pop.querySelectorAll('.remote-tp-item').length === countBeforeDel - 1);
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check('按 Esc 可收起隧道气泡弹层', !w.document.getElementById('remote-tunnels-popover'));

    // 服务器卡片右键菜单：连接/断开、编辑、复制地址、删除
    w.document.querySelector('[data-profile="p2"]').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
    const profileCtx = w.document.querySelector('.remote-profile-menu');
    const profileCtxText = profileCtx?.textContent || '';
    check('服务器卡片右键菜单包含断开/编辑/复制地址/删除',
      profileCtxText.includes('断开连接') && profileCtxText.includes('编辑配置')
      && profileCtxText.includes('复制地址') && profileCtxText.includes('删除'));
    [...profileCtx.querySelectorAll('.ctx-item')].find(b => b.textContent.includes('复制地址')).click();
    check('服务器卡片右键复制地址写入 user@host:port', copiedTexts.at(-1) === 'app@10.1.0.2:22');

    console.log('远程网络进阶：' + passed + ' 通过 / 0 失败');
  } finally {
    if (origAuthSock === undefined) delete process.env.SSH_AUTH_SOCK;
    else process.env.SSH_AUTH_SOCK = origAuthSock;
    service?.dispose();
    for (const s of servers) try { await s.close(); } catch {}
    for (const fn of cleanups) try { await fn(); } catch {}
    if (path.dirname(root) !== path.resolve(os.tmpdir()) || !path.basename(root).startsWith('myide-remote-net-')) {
      throw Error('清理路径无效');
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
