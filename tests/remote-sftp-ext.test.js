const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert/strict');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');
const { createService } = require('../src/main/remote/remote-service');
const { installRemoteFs } = require('../src/main/remote/remote-fs');
const TextFormat = require('../src/main/files/text-format');
const { start } = require('./fixtures/remote-ssh');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-remote-p2-'));
const remoteRoot = path.join(root, 'server');
const localRoot = path.join(root, 'local');
fs.mkdirSync(remoteRoot, { recursive: true });
fs.mkdirSync(localRoot, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = fn();
    if (val) return val;
    await sleep(20);
  }
  throw Error('等待超时');
}

let passed = 0;
const check = (name, cond, detail) => {
  assert(cond, detail ? `${name} (${detail})` : name);
  passed++;
  console.log('ok ' + name);
};

const secretKey = crypto.randomBytes(32);
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: str => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', secretKey, iv);
    const data = Buffer.concat([c.update(str), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), data]);
  },
  decryptString: buf => {
    const d = crypto.createDecipheriv('aes-256-gcm', secretKey, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString();
  },
};

(async () => {
  let server;
  let service;
  let bridgeListeners = [];
  const events = [];
  const transferEvents = [];

  try {
    server = await start(remoteRoot, {});
    service = createService({
      file: path.join(root, 'remote.json'),
      crypto: storage,
      verifyHost: () => true,
      transferConcurrency: 2,
      emit: event => {
        events.push(event);
        if (event.type === 'transfer') transferEvents.push(event.job);
        if (event.type === 'terminal-data') service.ack(event.sessionId, event.terminalId, event.seq);
        for (const cb of bridgeListeners) {
          try { cb(event); } catch {}
        }
      },
    });
    const remoteFs = installRemoteFs(service);

    const cfg = service.save({
      name: '二期测试机',
      host: '127.0.0.1',
      port: server.port,
      username: 'fixture',
      auth: 'password',
      remember: true,
      password: 'fixture-secret',
    }, service.load().version);
    const profile = cfg.profiles[0];
    const sess = await service.connect(profile.id);
    const sid = sess.id;

    // ── 1. 文件夹递归上传（混合文件 + 嵌套目录 + 空目录 + 绿盾过滤 + 符号链接防死循环） ──
    const upRoot = path.join(localRoot, 'upload-src');
    const pkgDir = path.join(upRoot, 'pkg');
    const nestedDir = path.join(pkgDir, 'sub');
    const emptyDir = path.join(pkgDir, 'empty');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.mkdirSync(emptyDir, { recursive: true });
    const singleFile = path.join(upRoot, 'single.txt');
    const aBytes = Buffer.from('hello recursive upload\n');
    const bBytes = crypto.randomBytes(65539);
    fs.writeFileSync(singleFile, 'top-single');
    fs.writeFileSync(path.join(pkgDir, 'a.txt'), aBytes);
    fs.writeFileSync(path.join(nestedDir, 'b.bin'), bBytes);
    fs.writeFileSync(path.join(pkgDir, 'secret-tsd.txt'), '%TSD-Header-###%ciphertext-never-upload');
    let loopCreated = false;
    try {
      fs.symlinkSync(pkgDir, path.join(nestedDir, 'loop-back'), 'junction');
      loopCreated = true;
    } catch {}

    const upRes = await service.enqueue(sid, 'upload', [singleFile, pkgDir], '/');
    check('混合上传返回创建任务与过滤密文列表',
      upRes.jobs.length === 3 && upRes.filtered.some(p => p.endsWith('secret-tsd.txt')),
      `jobs=${upRes.jobs.length}, filtered=${upRes.filtered.length}`);
    await until(() => upRes.jobs.every(j => {
      const cur = service.snapshot().jobs.find(x => x.id === j.id);
      return cur && ['completed', 'failed', 'cancelled'].includes(cur.state);
    }));
    check('文件夹递归上传文件字节一致且保留空目录',
      fs.readFileSync(path.join(remoteRoot, 'single.txt'), 'utf8') === 'top-single'
      && fs.readFileSync(path.join(remoteRoot, 'pkg', 'a.txt')).equals(aBytes)
      && fs.readFileSync(path.join(remoteRoot, 'pkg', 'sub', 'b.bin')).equals(bBytes)
      && fs.existsSync(path.join(remoteRoot, 'pkg', 'empty')));
    check('递归上传过滤 %TSD-Header 密文文件不上传到远程',
      !fs.existsSync(path.join(remoteRoot, 'pkg', 'secret-tsd.txt')));
    if (loopCreated) {
      check('递归上传不跟随符号链接/防成环',
        !fs.existsSync(path.join(remoteRoot, 'pkg', 'sub', 'loop-back')));
    }

    // ── 2. 并发路数（2~3 路）与实时速度 / ETA ────────────────────────
    assert.throws(() => service.setTransferConcurrency(0), /1~3/);
    assert.throws(() => service.setTransferConcurrency(4), /1~3/);
    check('支持配置 3 路并发并校验范围', service.setTransferConcurrency(3).concurrency === 3 && service.getTransferConcurrency() === 3);

    const concDir = path.join(localRoot, 'conc');
    fs.mkdirSync(concDir, { recursive: true });
    const concFiles = [];
    for (let i = 0; i < 3; i++) {
      const p = path.join(concDir, `c${i}.bin`);
      fs.writeFileSync(p, crypto.randomBytes(384 * 1024));
      concFiles.push(p);
    }
    server.control.delayWrite = 60;
    let maxParallelRunning = 0;
    const concStartIdx = transferEvents.length;
    const concRes = await service.enqueue(sid, 'upload', concFiles, '/');
    const concIds = new Set(concRes.jobs.map(j => j.id));
    while (true) {
      const snapJobs = service.snapshot().jobs.filter(j => concIds.has(j.id));
      const runningNow = snapJobs.filter(j => j.state === 'running').length;
      if (runningNow > maxParallelRunning) maxParallelRunning = runningNow;
      if (snapJobs.every(j => j.state === 'completed' || j.state === 'failed')) break;
      await sleep(15);
    }
    server.control.delayWrite = 0;
    const concDone = service.snapshot().jobs.filter(j => concIds.has(j.id));
    const concProgressEvents = transferEvents.slice(concStartIdx).filter(j => concIds.has(j.id));
    check('传输队列真正并发执行（>= 2 路同时 running）', maxParallelRunning >= 2, 'maxRunning=' + maxParallelRunning);
    check('传输事件与完成态携带速度与 ETA 字段',
      concDone.every(j => j.state === 'completed' && Number.isFinite(j.speed) && j.speed > 0 && j.eta === 0)
      && concProgressEvents.some(j => j.state === 'running' && typeof j.speed === 'number' && 'eta' in j));

    // ── 3. 文件夹递归下载与冲突策略（prompt / skip / overwrite） ──────
    const dlDest = path.join(localRoot, 'dl-dest');
    fs.mkdirSync(dlDest, { recursive: true });
    const dlFirst = await service.enqueue(sid, 'download', ['/pkg'], dlDest);
    await until(() => dlFirst.jobs.every(j => service.snapshot().jobs.find(x => x.id === j.id)?.state === 'completed'));
    check('文件夹递归下载字节与空目录一致',
      fs.readFileSync(path.join(dlDest, 'pkg', 'a.txt')).equals(aBytes)
      && fs.readFileSync(path.join(dlDest, 'pkg', 'sub', 'b.bin')).equals(bBytes)
      && fs.existsSync(path.join(dlDest, 'pkg', 'empty')));

    fs.writeFileSync(path.join(dlDest, 'pkg', 'a.txt'), 'local-modified');
    fs.writeFileSync(path.join(remoteRoot, 'pkg', 'extra.txt'), 'new-remote-file');
    const dlPrompt = await service.enqueue(sid, 'download', ['/pkg'], dlDest);
    check('未指定覆盖策略时返回冲突清单且不创建任务',
      dlPrompt.conflicts.length === 2 && dlPrompt.jobs.length === 0);

    const dlSkip = await service.enqueue(sid, 'download', ['/pkg'], dlDest, { conflictStrategy: 'skip' });
    check('skip 策略跳过冲突文件并仅传输新增文件',
      dlSkip.skipped.length === 2 && dlSkip.jobs.length === 1 && dlSkip.jobs[0].to.endsWith('extra.txt'));
    await until(() => service.snapshot().jobs.find(x => x.id === dlSkip.jobs[0].id)?.state === 'completed');
    check('skip 策略保留本地已有冲突文件内容且下载新增文件',
      fs.readFileSync(path.join(dlDest, 'pkg', 'a.txt'), 'utf8') === 'local-modified'
      && fs.readFileSync(path.join(dlDest, 'pkg', 'extra.txt'), 'utf8') === 'new-remote-file');

    const dlOverwrite = await service.enqueue(sid, 'download', ['/pkg'], dlDest, { conflictStrategy: 'overwrite' });
    await until(() => dlOverwrite.jobs.every(j => service.snapshot().jobs.find(x => x.id === j.id)?.state === 'completed'));
    check('overwrite 策略覆盖已有冲突文件',
      fs.readFileSync(path.join(dlDest, 'pkg', 'a.txt')).equals(aBytes));

    // ── 4. 递归删除统计与安全边界 ─────────────────────────────────────
    const remSummary = await service.removeSummary(sid, ['/pkg']);
    check('removeSummary 准确统计目录/文件/字节数',
      remSummary.directories >= 3 && remSummary.files === 3 && remSummary.bytes > 65000);
    await assert.rejects(() => service.removeRecursive(sid, ['/']), /根目录/);
    await assert.rejects(() => service.removeRecursive(sid, ['/etc']), /关键目录/);
    await assert.rejects(() => service.localRemoveRecursive([path.parse(localRoot).root]), /根目录/);
    await assert.rejects(() => service.localRemoveRecursive([os.homedir()]), /主目录/);
    check('递归删除拒绝危险根路径与用户主目录', true);

    const remResult = await service.removeRecursive(sid, ['/pkg']);
    check('removeRecursive 删除非空远程目录成功',
      remResult.removedDirs >= 3 && remResult.removedFiles === 3 && !fs.existsSync(path.join(remoteRoot, 'pkg')));

    const locTarget = path.join(localRoot, 'loc-keep');
    fs.mkdirSync(locTarget, { recursive: true });
    fs.writeFileSync(path.join(locTarget, 'keep.txt'), 'stay');
    const locDelTree = path.join(localRoot, 'loc-del');
    fs.mkdirSync(path.join(locDelTree, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(locDelTree, 'sub', 'item.txt'), 'bye');
    try { fs.symlinkSync(locTarget, path.join(locDelTree, 'link-to-keep'), 'junction'); } catch {}
    const locSum = await service.localRemoveSummary([locDelTree]);
    check('localRemoveSummary 统计本地待删结构', locSum.directories >= 2 && locSum.files === 1);
    await service.localRemoveRecursive([locDelTree]);
    check('localRemoveRecursive 删除非空目录且不穿透符号链接目标',
      !fs.existsSync(locDelTree) && fs.existsSync(path.join(locTarget, 'keep.txt')));

    // ── 5. chmod 八进制权限修改 ───────────────────────────────────────
    fs.writeFileSync(path.join(remoteRoot, 'run.sh'), '#!/bin/sh\necho hi\n');
    const chRes = await service.chmod(sid, '/run.sh', '0755');
    const listedAfterChmod = (await service.list(sid, '/')).entries.find(e => e.name === 'run.sh');
    check('chmod 修改权限为 0755 且 list 反映新 mode',
      chRes.octal === '0755' && (listedAfterChmod.mode & 0o777) === 0o755);
    const chRes2 = await service.chmod(sid, '/run.sh', '644');
    const listedAfterChmod2 = (await service.list(sid, '/')).entries.find(e => e.name === 'run.sh');
    check('chmod 支持 3 位八进制 644',
      chRes2.octal === '0644' && (listedAfterChmod2.mode & 0o777) === 0o644);
    await assert.rejects(() => service.chmod(sid, '/run.sh', '888'), /八进制/);
    await assert.rejects(() => service.chmod(sid, '/run.sh', '755; id'), /八进制/);
    await assert.rejects(() => service.chmod(sid, '/', '0755'), /根目录/);
    check('chmod 拒绝非法八进制权限与根目录', true);

    // ── 6. searchRemote 远程文件名 / 内容检索与安全校验 ───────────────
    server.control.execLog = [];
    server.control.execReply = [
      {
        match: 'find ',
        out: [
          'f\t128\t1700000010\t/app/frp/frps.toml',
          'd\t4096\t1700000020\t/app/frp',
        ].join('\n') + '\n',
        code: 0,
      },
      {
        match: 'grep ',
        out: [
          '/app/frp/frps.toml:12:serverPort = 7000',
          '/app/src/index.js:4:const token = "abc";',
        ].join('\n') + '\n',
        code: 0,
      },
    ];
    const nameSearch = await service.searchRemote(sid, '/app', { mode: 'name', query: "frp's" });
    const findCmd = server.control.execLog.at(-1)?.command || '';
    check('searchRemote 文件名检索严格单引号转义并解析条目',
      findCmd.includes('find ') && findCmd.includes("'*frp'\\''s*'")
      && nameSearch.items.length === 2
      && nameSearch.items[0].path === '/app/frp/frps.toml'
      && nameSearch.items[1].directory === true);

    const contentSearch = await service.searchRemote(sid, '/app', { mode: 'content', query: '-token', filePattern: '*.js' });
    const grepCmd = server.control.execLog.at(-1)?.command || '';
    check('searchRemote 内容检索防参数注入(-e/--)并解析行号摘要',
      grepCmd.includes('grep -rnIHi') && grepCmd.includes("-e '-token'") && grepCmd.includes("--include='*.js'") && grepCmd.includes("-- '/app'")
      && contentSearch.items.length === 2
      && contentSearch.items[1].line === 4
      && contentSearch.items[1].text.includes('token'));

    // 200 条上限截断验证
    server.control.execReply = [
      {
        match: 'find ',
        out: Array.from({ length: 200 }, (_, i) => `f\t10\t1700000000\t/app/f${i}.txt`).join('\n') + '\n',
        code: 0,
      },
    ];
    const cappedSearch = await service.searchRemote(sid, '/app', { mode: 'name', query: 'f' });
    check('searchRemote 上限 200 条且标记 truncated', cappedSearch.items.length === 200 && cappedSearch.truncated === true);

    server.control.execLog = [];
    await assert.rejects(() => service.searchRemote(sid, '/app', { mode: 'name', query: '' }), /关键词/);
    await assert.rejects(() => service.searchRemote(sid, '/app', { mode: 'name', query: 'a\nb' }), /关键词/);
    await assert.rejects(() => service.searchRemote(sid, '/app', { mode: 'content', query: 'x', filePattern: '*.js;id' }), /过滤/);
    await assert.rejects(() => service.searchRemote(sid, '/app', { mode: 'exec', query: 'x' }), /模式/);
    check('searchRemote 拒绝空/换行/非法过滤与未知模式且零命令发出', server.control.execLog.length === 0);

    // ── 7. 前端多标签「编辑」工作区 & SFTP 文件面板升级（JSDOM + 真实 service） ──
    fs.mkdirSync(path.join(remoteRoot, 'workspace', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(remoteRoot, 'workspace', 'alpha.conf'), 'alpha=1\n');
    fs.writeFileSync(path.join(remoteRoot, 'workspace', 'beta.js'), 'const x = 1;\n');
    fs.writeFileSync(path.join(remoteRoot, 'workspace', 'zeta.txt'), 'hello zeta world\n');

    const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
    const dom = new JSDOM(html, { url: 'https://t.test', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;

    const viewerOpens = [];
    let backToEditorCalls = 0;

    w.MI = { toast() {}, log() {}, perf: (_n, f) => f() };
    w.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    w.Viewer = { openFile: async p => { viewerOpens.push(p); return { ok: true }; } };
    w.App = { backToEditor: () => { backToEditorCalls++; } };

    // Modal 轻量真实实现（支持 show / hide / confirm / prompt，含 #cf-yes / #pf-input / #pf-yes）
    let confirmDecision = true;
    let promptValue = null;
    const mask = w.document.getElementById('modal-mask');
    w.Modal = {
      stack: [],
      show(box) {
        mask.classList.remove('hidden');
        box.classList.add('modal-panel');
        mask.appendChild(box);
        w.Modal.stack.push(box);
      },
      hide() {
        const top = w.Modal.stack.pop();
        if (top) top.remove();
        if (!w.Modal.stack.length) mask.classList.add('hidden');
        top?.onModalHide?.();
      },
      confirm(title, text, opts = {}) {
        return new Promise(resolve => {
          const box = w.document.createElement('div');
          box.className = 'modal-compact modal-confirm';
          box.innerHTML = `<div class="m-head"><div class="nm-title">${w.esc(title)}</div></div>`
            + `<div class="m-body">${opts.targets ? `<div class="nm-targets">${opts.targets.map(t => `<div class="nm-target-row">${w.esc(t.name)}</div>`).join('')}</div>` : ''}<div class="nm-text">${text || ''}</div>${opts.warn ? `<div class="nm-warn-banner">${w.esc(opts.warn)}</div>` : ''}</div>`
            + `<div class="m-foot"><button type="button" id="cf-no">取消</button><button type="button" id="cf-yes">${w.esc(opts.okText || '确定')}</button></div>`;
          w.Modal.show(box);
          box.querySelector('#cf-yes').onclick = () => { w.Modal.hide(); resolve(true); };
          box.querySelector('#cf-no').onclick = () => { w.Modal.hide(); resolve(false); };
          if (confirmDecision !== null) {
            setTimeout(() => {
              if (!box.isConnected) return;
              const btn = confirmDecision ? box.querySelector('#cf-yes') : box.querySelector('#cf-no');
              btn?.click();
            }, 10);
          }
        });
      },
      prompt(_title, _label, value) {
        return new Promise(resolve => {
          const box = w.document.createElement('div');
          box.innerHTML = `<input id="pf-input" value="${w.esc(value ?? '')}"><button id="pf-no">取消</button><button id="pf-yes">确定</button>`;
          w.Modal.show(box);
          setTimeout(() => {
            if (!box.isConnected) return;
            if (promptValue === null) { box.querySelector('#pf-no').click(); resolve(null); }
            else { box.querySelector('#pf-input').value = promptValue; box.querySelector('#pf-yes').click(); resolve(promptValue); }
          }, 10);
        });
      },
    };

    const wrapIpc = fn => async (...args) => {
      try { return { ok: true, data: await fn(...args) }; }
      catch (error) { return { ok: false, error: error.message }; }
    };
    const remoteMethods = [
      'load', 'save', 'remove', 'connect', 'disconnect', 'openTerminal', 'input', 'resize', 'ack', 'closeTerminal',
      'list', 'mkdir', 'createFile', 'rename', 'removeFile', 'enqueue', 'cancel', 'retry', 'clearFinished', 'snapshot',
      'localList', 'localMkdir', 'localCreateFile', 'localRename', 'localRemove', 'localSizes', 'localSize', 'forgetHost',
      'move', 'localMove', 'overview', 'op', 'opIsRead', 'opActions',
      'enqueueRecursive', 'setTransferConcurrency', 'getTransferConcurrency',
      'removeSummary', 'removeRecursive', 'localRemoveSummary', 'localRemoveRecursive', 'chmod', 'searchRemote',
    ];
    const remoteBridge = Object.fromEntries(remoteMethods.map(op => [op, wrapIpc((...a) => service[op](...a))]));
    remoteBridge.onEvent = cb => { bridgeListeners.push(cb); return () => { bridgeListeners = bridgeListeners.filter(x => x !== cb); }; };
    remoteBridge.virtualPath = (sId, remotePath) => 'remote://' + encodeURIComponent(String(sId)) + remotePath;

    w.myIDE = {
      remote: remoteBridge,
      fs: {
        readFile: (p, enc) => remoteFs.readFile(p, enc, TextFormat.decodeText),
        fileVersion: p => remoteFs.fileVersion(p),
        writeFile: (p, c, fmt, cond) => remoteFs.writeFile(p, c, fmt, cond, TextFormat.encodeText),
        pathOfDroppedFile: () => '',
      },
      clip: { copy: async () => {}, readText: async () => '' },
    };

    w.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'remote-editor-tabs.js'), 'utf8'));
    w.eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'remote-panel.js'), 'utf8'));
    w.RemotePanel.init();
    await sleep(60);

    // 激活测试会话并浏览 /workspace
    const sel = w.document.getElementById('remote-sessions');
    sel.value = sid;
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await until(() => w.document.querySelector('#remote-remote-pane .remote-file-status')?.textContent.includes('项'));

    const pathForm = w.document.querySelector('#remote-remote-pane .remote-path-bar');
    pathForm.querySelector('input').value = '/workspace';
    pathForm.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await until(() => w.document.querySelectorAll('#remote-remote-pane [data-path]').length === 4);

    // 表头列与排序（名称 / 修改时间 / 大小）
    const firstRow = w.document.querySelector('#remote-remote-pane [data-path]');
    check('文件列表显示权限(rwxr-xr-x)与修改时间列',
      !!firstRow.querySelector('.remote-file-mode')
      && /^[rwxstST-]{9}$/.test(firstRow.querySelector('.remote-file-mode').textContent)
      && !!firstRow.querySelector('.remote-file-mtime')
      && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(firstRow.querySelector('.remote-file-mtime').textContent));

    const sizeColBtn = w.document.querySelector('#remote-remote-pane [data-sort="size"]');
    sizeColBtn.click();
    const fileOrderDesc = [...w.document.querySelectorAll('#remote-remote-pane [data-path]')]
      .map(el => el.dataset.path);
    check('点击大小表头按降序排列（目录仍置顶）',
      fileOrderDesc[0] === '/workspace/sub' && fileOrderDesc[1] === '/workspace/zeta.txt'
      && sizeColBtn.getAttribute('aria-sort') === 'descending');
    sizeColBtn.click();
    const fileOrderAsc = [...w.document.querySelectorAll('#remote-remote-pane [data-path]')]
      .map(el => el.dataset.path);
    check('再次点击大小表头切换为升序',
      fileOrderAsc[0] === '/workspace/sub' && fileOrderAsc[1] === '/workspace/alpha.conf'
      && sizeColBtn.getAttribute('aria-sort') === 'ascending');
    const mtimeColBtn = w.document.querySelector('#remote-remote-pane [data-sort="mtime"]');
    mtimeColBtn.click();
    check('点击修改时间表头切换排序状态', mtimeColBtn.getAttribute('aria-sort') === 'descending' && mtimeColBtn.classList.contains('is-active'));
    mtimeColBtn.click();
    check('再次点击修改时间表头切换升序', mtimeColBtn.getAttribute('aria-sort') === 'ascending');
    w.document.querySelector('#remote-remote-pane [data-sort="name"]').click();

    // 传输抽屉显示速度与并发选择控件
    check('传输抽屉渲染速率信息与并发选择器',
      /\/s/.test(w.document.getElementById('remote-transfer-jobs').textContent)
      && w.document.getElementById('remote-transfer-concurrency')?.value === '3');

    // 键盘快捷键：Ctrl+A / F2 / Delete / Backspace / F5
    const remoteList = w.document.querySelector('#remote-remote-pane .remote-file-list');
    remoteList.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
    check('Ctrl+A 全选文件区全部条目',
      w.document.querySelectorAll('#remote-remote-pane [data-path].selected').length === 4);

    // 单选 alpha.conf 后按 F2 重命名
    const alphaRow = [...w.document.querySelectorAll('#remote-remote-pane [data-path]')].find(el => el.dataset.path === '/workspace/alpha.conf');
    alphaRow.click();
    promptValue = 'alpha2.conf';
    alphaRow.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }));
    await until(() => fs.existsSync(path.join(remoteRoot, 'workspace', 'alpha2.conf')));
    check('F2 快捷键重命名远程文件', !fs.existsSync(path.join(remoteRoot, 'workspace', 'alpha.conf')));

    // Delete 强确认递归删除非空目录
    fs.writeFileSync(path.join(remoteRoot, 'workspace', 'sub', 'inside.txt'), 'inside');
    remoteList.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'F5', bubbles: true, cancelable: true }));
    await until(() => w.document.querySelector('#remote-remote-pane [data-path="/workspace/sub"]'));
    const subRow = w.document.querySelector('#remote-remote-pane [data-path="/workspace/sub"]');
    subRow.click();
    confirmDecision = null; // 暂停手动检查确认框内容后再点 #cf-yes
    subRow.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    await until(() => w.document.getElementById('cf-yes'));
    const confirmText = w.document.querySelector('.modal-confirm')?.textContent || '';
    check('Delete 删除目录弹出强确认并列出路径与子项统计',
      confirmText.includes('/workspace/sub') && confirmText.includes('1 个目录') && confirmText.includes('1 个文件'));
    w.document.getElementById('cf-yes').click();
    await until(() => !fs.existsSync(path.join(remoteRoot, 'workspace', 'sub')));
    check('强确认后执行递归删除非空目录', true);
    confirmDecision = true;

    // Backspace 返回上级目录
    const listBeforeBack = w.document.querySelector('#remote-remote-pane .remote-file-list');
    listBeforeBack.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    await until(() => w.document.querySelector('#remote-remote-pane .remote-path-bar input').value === '/');
    check('Backspace 返回上级目录 /', true);

    // 回到 /workspace 验证 chmod 弹窗联动与搜索栏
    pathForm.querySelector('input').value = '/workspace';
    pathForm.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await until(() => w.document.querySelector('#remote-remote-pane [data-path="/workspace/beta.js"]'));

    w.document.querySelector('#remote-remote-pane [data-path="/workspace/beta.js"]').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
    const ctxText = w.document.querySelector('.remote-file-menu')?.textContent || '';
    check('右键菜单包含权限(chmod)与搜索远程文件入口',
      ctxText.includes('权限 (chmod)') && ctxText.includes('搜索远程文件'));
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    w.document.querySelector('#remote-remote-pane [data-path="/workspace/beta.js"]').click();
    w.document.querySelector('#remote-remote-pane [data-action="chmod"]').click();
    await until(() => w.document.querySelector('.remote-chmod-dlg'));
    const chmodDlg = w.document.querySelector('.remote-chmod-dlg');
    const octalInput = chmodDlg.querySelector('.remote-chmod-octal');
    octalInput.value = '0750';
    octalInput.dispatchEvent(new w.Event('input', { bubbles: true }));
    const ownerX = chmodDlg.querySelector('input[data-bit="64"]'); // 0o100
    const otherR = chmodDlg.querySelector('input[data-bit="4"]');
    check('chmod 八进制输入联动 rwx 勾选框',
      ownerX.checked === true && otherR.checked === false
      && chmodDlg.querySelector('.remote-chmod-rwx').textContent === 'rwxr-x---');
    otherR.checked = true;
    otherR.dispatchEvent(new w.Event('change', { bubbles: true }));
    check('chmod rwx 勾选联动回八进制输入', octalInput.value === '0754');
    chmodDlg.querySelector('form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await until(() => !w.document.querySelector('.remote-chmod-dlg'));
    const betaAfter = (await service.list(sid, '/workspace')).entries.find(e => e.name === 'beta.js');
    check('chmod 弹窗提交更新远程文件权限', (betaAfter.mode & 0o777) === 0o754);

    // 远程搜索栏：定位目录 & 在「编辑」页打开文件
    server.control.execReply = [
      { match: 'find ', out: 'f\t17\t1700000000\t/workspace/zeta.txt\n', code: 0 },
      { match: 'grep ', out: '/workspace/beta.js:1:const x = 1;\n', code: 0 },
    ];
    w.document.querySelector('#remote-remote-pane [data-action="search"]').click();
    const searchBar = w.document.querySelector('#remote-remote-pane [data-search-bar]');
    check('点击搜索按钮显示搜索远程文件栏', !searchBar.classList.contains('hidden'));
    searchBar.querySelector('[data-search-query]').value = 'zeta';
    searchBar.querySelector('[data-search-run]').click();
    await until(() => w.document.querySelector('#remote-remote-pane [data-search-locate="/workspace/zeta.txt"]'));
    w.document.querySelector('#remote-remote-pane [data-search-locate="/workspace/zeta.txt"]').click();
    await until(() => w.document.querySelector('#remote-remote-pane [data-path="/workspace/zeta.txt"].selected'));
    check('搜索结果点击「定位」选中目标文件', true);

    // 切换为内容搜索并点击打开进入「编辑」工作区
    const modeSel = searchBar.querySelector('[data-search-mode]');
    modeSel.value = 'content';
    modeSel.dispatchEvent(new w.Event('change', { bubbles: true }));
    searchBar.querySelector('[data-search-query]').value = 'const x';
    searchBar.querySelector('[data-search-run]').click();
    await until(() => w.document.querySelector('#remote-remote-pane [data-search-open="/workspace/beta.js"]'));
    w.document.querySelector('#remote-remote-pane [data-search-open="/workspace/beta.js"]').click();
    await until(() => w.RemoteEditorTabs.getState().tabs.length === 1 && !w.RemoteEditorTabs.getState().tabs[0].loading);
    check('搜索结果点击文件切入多标签「编辑」工作区',
      w.document.getElementById('remote-tab-editor').classList.contains('active')
      && !w.document.getElementById('remote-editor-area').classList.contains('hidden')
      && w.document.getElementById('remote-editor-tab-badge').textContent === '1');

    // 再从文件列表双击第二个文件，实现多标签同时编辑
    w.document.getElementById('remote-tab-files').click();
    const zetaRow = w.document.querySelector('#remote-remote-pane [data-path="/workspace/zeta.txt"]');
    zetaRow.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    await until(() => w.RemoteEditorTabs.getState().tabs.length === 2 && !w.RemoteEditorTabs.getState().tabs[1].loading);
    check('双击第二个远程文件在同一「编辑」工作区新增标签并更新计数',
      w.document.getElementById('remote-editor-tab-badge').textContent === '2'
      && w.document.querySelectorAll('.remote-ed-tab').length === 2);

    // 在第 2 个标签中修改内容 -> 脏状态 * -> Ctrl+S 直写 SFTP
    const activeTa = w.document.querySelector('.remote-ed-pane:not(.hidden) .remote-ed-textarea');
    activeTa.value = 'updated via multi-tab editor\n';
    activeTa.dispatchEvent(new w.Event('input', { bubbles: true }));
    check('修改后标签显示脏状态 * 与未保存红点',
      w.RemoteEditorTabs.getState().tabs[1].dirty === true
      && w.document.querySelector('.remote-ed-tab.active .remote-ed-dirty')?.textContent === '*'
      && w.document.getElementById('remote-editor-dirty-dot').hidden === false);

    w.document.getElementById('remote-editor-area').dispatchEvent(new w.KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
    await until(() => w.RemoteEditorTabs.getState().tabs[1].dirty === false && !w.RemoteEditorTabs.getState().tabs[1].saving);
    check('Ctrl+S 直写 SFTP 并清除脏标记',
      fs.readFileSync(path.join(remoteRoot, 'workspace', 'zeta.txt'), 'utf8') === 'updated via multi-tab editor\n'
      && w.document.getElementById('remote-editor-dirty-dot').hidden === true);

    // 切回第 1 个标签并点击「在主编辑器打开」
    const firstTabBtn = w.document.querySelectorAll('.remote-ed-tab-btn')[0];
    firstTabBtn.click();
    w.document.querySelector('[data-ed-act="open-main"]').click();
    await sleep(20);
    check('点击「在主编辑器打开」调用 Viewer.openFile(virtualPath) 并切出主编辑区',
      viewerOpens.length === 1
      && viewerOpens[0] === remoteBridge.virtualPath(sid, '/workspace/beta.js')
      && backToEditorCalls >= 1);

    // 制造未保存修改，切换会话 -> 给出清晰只读提示且不丢失未保存缓冲区；切回原会话恢复可写
    const betaTa = w.document.querySelector('.remote-ed-pane:not(.hidden) .remote-ed-textarea');
    betaTa.value = 'unsaved-buffer-must-survive';
    betaTa.dispatchEvent(new w.Event('input', { bubbles: true }));

    const sess2 = await service.connect(profile.id);
    await until(() => [...sel.options].some(o => o.value === sess2.id));
    sel.value = sess2.id;
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await until(() => w.RemoteEditorTabs.getState().tabs[0].readOnly === true);
    const roBannerSwitch = w.document.querySelector('[data-ed-readonly]');
    check('切换会话后显示只读保护提示且保留未保存缓冲区',
      !roBannerSwitch.classList.contains('hidden')
      && /切换会话/.test(roBannerSwitch.textContent)
      && betaTa.readOnly === true
      && w.RemoteEditorTabs.getState().tabs[0].content === 'unsaved-buffer-must-survive');

    sel.value = sid;
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await until(() => w.RemoteEditorTabs.getState().tabs[0].readOnly === false);
    check('切回原会话后恢复可编辑并保留原未保存内容',
      betaTa.readOnly === false && w.RemoteEditorTabs.getState().tabs[0].content === 'unsaved-buffer-must-survive');
    service.disconnect(sess2.id);

    // 断开连接 -> 给出清晰只读提示且不丢失缓冲区
    service.disconnect(sid);
    await until(() => w.RemoteEditorTabs.getState().tabs[0].readOnly === true);
    const roBanner = w.document.querySelector('[data-ed-readonly]');
    check('断线后显示清晰只读提示且不丢失未保存缓冲区',
      !roBanner.classList.contains('hidden')
      && /只读/.test(roBanner.textContent)
      && betaTa.readOnly === true
      && w.RemoteEditorTabs.getState().tabs[0].content === 'unsaved-buffer-must-survive');

    // 关闭未保存标签触发二次确认；取消保留，确认关闭
    confirmDecision = false;
    w.document.querySelector('.remote-ed-tab.active .remote-ed-tab-close').click();
    await sleep(40);
    check('关闭未保存标签取消时保留标签页与缓冲区', w.RemoteEditorTabs.getState().tabs.length === 2);

    confirmDecision = true;
    w.document.querySelector('.remote-ed-tab.active .remote-ed-tab-close').click();
    await until(() => w.RemoteEditorTabs.getState().tabs.length === 1);
    check('关闭未保存标签确认后关闭标签页', w.RemoteEditorTabs.getState().tabs.length === 1);

    // 兼容性保留检查：RemotePanel.openRemoteEditor 依然存在
    check('保留 openRemoteEditor 兼容导出', typeof w.RemotePanel.openRemoteEditor === 'function');

    console.log('远程二期扩展：' + passed + ' 通过 / 0 失败');
  } finally {
    service?.dispose();
    await server?.close();
    if (path.dirname(root) !== path.resolve(os.tmpdir()) || !path.basename(root).startsWith('myide-remote-p2-')) {
      throw Error('清理路径越界');
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
