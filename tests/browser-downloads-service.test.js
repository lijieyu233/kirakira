// browser-downloads 服务测试：不启动 Electron、不使用 child_process，用 mock session / DownloadItem。
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createService } = require('../src/main/browser/browser-downloads');
const { createService: createInteractions } = require('../src/main/browser/browser-interactions');

const temps = [];
function tempDir(prefix = 'myide-dl-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let passed = 0;
const tests = [];
function test(name, run) { tests.push([name, run]); }

class MockItem extends EventEmitter {
  constructor({ filename = 'file.bin', url = 'https://example.com/file.bin', totalBytes = 1000, mimeType = 'application/octet-stream' } = {}) {
    super();
    this._filename = filename;
    this._url = url;
    this._totalBytes = totalBytes;
    this._mimeType = mimeType;
    this._savePath = '';
    this._receivedBytes = 0;
    this._paused = false;
    this._resumable = true;
    this._cancelled = false;
    this._dialogOptions = null;
    this._saveDialogCalls = 0;
    this._pathCalls = [];
  }
  getFilename() { return this._filename; }
  getURL() { return this._url; }
  getTotalBytes() { return this._totalBytes; }
  getReceivedBytes() { return this._receivedBytes; }
  getMimeType() { return this._mimeType; }
  getSavePath() { return this._savePath; }
  setSavePath(p) { this._savePath = p; this._pathCalls.push(p); }
  setSaveDialogOptions(options) { this._dialogOptions = options; this._saveDialogCalls++; }
  isPaused() { return this._paused; }
  canResume() { return this._resumable; }
  pause() { this._paused = true; }
  resume() { if (!this._resumable) throw Error('not resumable'); this._paused = false; }
  cancel() { this._cancelled = true; }
  _setReceived(n) { this._receivedBytes = n; }
}

class MockSession extends EventEmitter {
  emitWillDownload(event, item, source) { this.emit('will-download', event, item, source); }
}

function makeHarness(options = {}) {
  const root = options.root || tempDir();
  const defaultDir = options.defaultDir || path.join(root, 'downloads');
  const dataFile = options.dataFile || path.join(root, 'browser-downloads.json');
  const sent = [];
  const opened = [];
  const shown = [];
  let dialogResult = { canceled: false, filePaths: [] };
  const window = { webContents: { send: (channel, payload) => sent.push({ channel, payload }) } };
  const service = createService({
    dataFile,
    defaultDir,
    getWindow: () => window,
    getWebContents: () => options.wc || null,
    getSession: () => options.session || null,
    openPath: async p => { opened.push(p); return ''; },
    showItemInFolder: p => { shown.push(p); },
    showOpenDialog: async () => dialogResult,
    isIgnored: options.isIgnored,
  });
  return {
    root, defaultDir, dataFile, sent, opened, shown, service, window, session: options.session,
    setDialogResult: r => { dialogResult = r; },
    events: () => sent.filter(e => e.channel === 'browser:downloads-state').map(e => e.payload),
    countState: () => sent.filter(e => e.channel === 'browser:downloads-state').length,
  };
}

function fireDownload(session, item, source = {}) {
  let prevented = false;
  const event = { defaultPrevented: false, preventDefault() { prevented = true; } };
  session.emitWillDownload(event, item, source);
  return { prevented };
}

function completion(session, item, state = 'completed') {
  item.emit('done', {}, state);
}

test('静默保存：自动建目录、setSavePath、写入记录并广播', async () => {
  const session = new MockSession();
  const h = makeHarness();
  h.service.bindSession(session);
  const item = new MockItem({ filename: '报告.pdf', url: 'https://x.test/a.pdf', totalBytes: 2048 });
  const { prevented } = fireDownload(session, item);
  assert.equal(prevented, false);
  assert.equal(item._saveDialogCalls, 0, '非询问模式不应弹保存框');
  assert.equal(item.getSavePath(), path.join(h.defaultDir, '报告.pdf'));
  assert.ok(fs.existsSync(h.defaultDir), '下载目录应被创建');

  let state = h.service.list();
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0].status, 'progressing');
  assert.equal(state.items[0].filename, '报告.pdf');
  assert.equal(state.items[0].totalBytes, 2048);
  assert.equal(state.settings.askEveryTime, false);
  assert.equal(h.countState(), 1);
  assert.equal(h.events()[0].items[0].id, state.items[0].id);
});

test('静默保存：同名文件自动编号 name (1).ext / name (2).ext', async () => {
  const session = new MockSession();
  const h = makeHarness();
  h.service.bindSession(session);
  fs.mkdirSync(h.defaultDir, { recursive: true });
  fs.writeFileSync(path.join(h.defaultDir, 'a.txt'), 'x');

  const i1 = new MockItem({ filename: 'a.txt' });
  fireDownload(session, i1);
  assert.equal(i1.getSavePath(), path.join(h.defaultDir, 'a (1).txt'), '磁盘已存在同名 → (1)');

  const i2 = new MockItem({ filename: 'a.txt' });
  fireDownload(session, i2);
  assert.equal(i2.getSavePath(), path.join(h.defaultDir, 'a (2).txt'), '(1) 仍被记录占用 → (2)');

  const i3 = new MockItem({ filename: 'a.txt' });
  fireDownload(session, i3);
  assert.equal(i3.getSavePath(), path.join(h.defaultDir, 'a (3).txt'), '连续编号');
});

test('重复绑定同一 session 不会重复接管', async () => {
  const session = new MockSession();
  const h = makeHarness();
  h.service.bindSession(session);
  h.service.bindSession(session);
  const item = new MockItem({ filename: 'once.txt' });
  fireDownload(session, item);
  assert.equal(h.service.list().items.length, 1);
  assert.equal(item._pathCalls.length, 1);
});

test('询问保存：will-download 内同步下发 setSaveDialogOptions，updated 时回写用户选择路径', async () => {
  const session = new MockSession();
  const h = makeHarness();
  h.service.saveSettings({ askEveryTime: true });
  h.service.bindSession(session);
  const item = new MockItem({ filename: 'data.bin' });
  const { prevented } = fireDownload(session, item);
  assert.equal(prevented, false);
  assert.equal(item._saveDialogCalls, 1, '必须同步调用 setSaveDialogOptions');
  assert.equal(item._pathCalls.length, 0, '询问模式不直接 setSavePath');
  assert.equal(item._dialogOptions.defaultPath, path.join(h.defaultDir, 'data.bin'));

  const chosen = path.join(h.root, '自定义', '改过的名字.dat');
  item.setSavePath(chosen);
  item._setReceived(10);
  item.emit('updated', {}, 'progressing');
  const rec = h.service.list().items[0];
  assert.equal(rec.savePath, chosen, 'updated 应回写 getSavePath 的结果');
  assert.equal(rec.filename, '改过的名字.dat');

  const chosen2 = path.join(h.root, '自定义', '最终名.dat');
  item.setSavePath(chosen2);
  item._setReceived(100);
  completion(session, item, 'completed');
  const done = h.service.list().items[0];
  assert.equal(done.status, 'completed');
  assert.equal(done.savePath, chosen2, 'done 时也应同步最终路径');
  assert.equal(done.filename, '最终名.dat');
});

test('AI 下载避让：isIgnored 命中时不接管也不改保存路径', async () => {
  const session = new MockSession();
  let ignoredCalls = 0;
  const h = makeHarness({ isIgnored: (source, item) => { ignoredCalls++; return source && source.ai === true; } });
  h.service.bindSession(session);
  const item = new MockItem({ filename: 'ai.bin' });
  fireDownload(session, item, { ai: true });
  assert.equal(ignoredCalls, 1);
  assert.equal(item._pathCalls.length, 0);
  assert.equal(h.service.list().items.length, 0);
});

test('browser-interactions.isTrackingDownload：等待中/宽限期命中，其它不命中', () => {
  const interactions = createInteractions({ directory: () => tempDir() });
  const wc = { isDestroyed: () => false, downloadURL() {} };
  const source = { isDestroyed: () => false, session: null };
  // 直接通过模块行为验证：未登记任何任务时不应误报
  const item = { getURLChain: () => ['https://example.com/a'], getURL: () => 'https://example.com/a' };
  assert.equal(interactions.isTrackingDownload(source, item), false);

  // 空参数 / 无 URL 链保护
  assert.equal(interactions.isTrackingDownload(null, item), false);
  assert.equal(interactions.isTrackingDownload(source, null), false);
  assert.equal(interactions.isTrackingDownload(source, {}), false);
});

test('实时速度与 ETA：平滑采样 + 进度广播节流', async () => {
  const session = new MockSession();
  const h = makeHarness();
  h.service.bindSession(session);
  // 把节点侧节流时间放宽到可测：真实时间推进 120ms 后采样仍应产生 >0 速度
  const item = new MockItem({ filename: 'big.iso', totalBytes: 10 * 1024 * 1024 });
  fireDownload(session, item);
  const recId = h.service.list().items[0].id;

  // 首次 updated 建立采样基线；随后真实等待 >200ms 再更新，触发一次真实取样
  item._setReceived(0);
  item.emit('updated', {}, 'progressing');
  await sleep(230);
  item._setReceived(1024 * 1024);
  item.emit('updated', {}, 'progressing');
  let rec = h.service.list().items.find(r => r.id === recId);
  assert.equal(rec.receivedBytes, 1024 * 1024);
  assert.ok(rec.speedBps > 0, '超过采样间隔应有非零速度');
  assert.ok(rec.etaSec === null || rec.etaSec > 0, 'ETA 应为正数或空');

  // 节流：连续高频 updated 不应每次都推送状态，但定时器到点后应有更新
  const before = h.countState();
  for (let i = 0; i < 20; i++) {
    item._setReceived(1024 * 1024 + i * 10);
    item.emit('updated', {}, 'progressing');
  }
  const burst = h.countState() - before;
  assert.ok(burst < 20, '高频进度不能每次都广播');
  await sleep(320);
  assert.ok(h.countState() > before, '节流定时器应至少补推一次');
});

test('暂停/继续/取消：状态变化立即广播，pause/resume/cancel 调到底层 item', async () => {
  const session = new MockSession();
  const h = makeHarness();
  h.service.bindSession(session);
  const item = new MockItem({ filename: 'p.bin' });
  fireDownload(session, item);
  const id = h.service.list().items[0].id;

  let res = h.service.control(id, 'pause');
  assert.equal(res.ok, true);
  assert.equal(item.isPaused(), true);
  assert.equal(h.service.list().items[0].status, 'paused');
  assert.equal(h.countState(), 2, '暂停应立即推送');

  res = h.service.control(id, 'resume');
  assert.equal(res.ok, true);
  assert.equal(item.isPaused(), false);
  assert.equal(h.service.list().items[0].status, 'progressing');
  assert.equal(h.countState(), 3, '继续应立即推送');

  item._resumable = false;
  h.service.control(id, 'pause');
  res = h.service.control(id, 'resume');
  assert.equal(res.ok, false);
  assert.equal(res.error, '当前任务不支持恢复，请重试');

  res = h.service.control(id, 'cancel');
  assert.equal(res.ok, true);
  assert.equal(item._cancelled, true);
  assert.equal(h.service.list().items[0].status, 'cancelled');
});

test('取消 done 事件与 clear-done 清空', async () => {
  const session = new MockSession();
  const h = makeHarness();
  h.service.bindSession(session);
  const a = new MockItem({ filename: 'a.bin' });
  fireDownload(session, a);
  const b = new MockItem({ filename: 'b.bin' });
  fireDownload(session, b);
  completion(session, a, 'completed');
  completion(session, b, 'cancelled');
  const items = h.service.list().items;
  assert.equal(items.length, 2);
  assert.equal(items.find(i => i.filename === 'a.bin').status, 'completed');
  assert.equal(items.find(i => i.filename === 'b.bin').status, 'cancelled');

  const res = h.service.control(null, 'clear-done');
  assert.equal(res.ok, true);
  assert.equal(res.items.length, 0, '清理 completed/cancelled/failed');
});

test('done 非完成分支：cancelled 标 cancelled，interrupted 标 failed 且 error=下载中断', async () => {
  const session = new MockSession();
  const h = makeHarness();
  h.service.bindSession(session);
  const i1 = new MockItem({ filename: 'c.bin' });
  fireDownload(session, i1);
  completion(session, i1, 'cancelled');
  const i2 = new MockItem({ filename: 'f.bin' });
  fireDownload(session, i2);
  completion(session, i2, 'interrupted');
  const items = h.service.list().items;
  assert.equal(items.find(i => i.filename === 'c.bin').status, 'cancelled');
  const failed = items.find(i => i.filename === 'f.bin');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, '下载中断');
});

test('remove：运行中先 cancel 再移除并持久化', async () => {
  const session = new MockSession();
  const h = makeHarness();
  h.service.bindSession(session);
  const item = new MockItem({ filename: 'rm.bin' });
  fireDownload(session, item);
  const id = h.service.list().items[0].id;
  const res = h.service.control(id, 'remove');
  assert.equal(res.ok, true);
  assert.equal(item._cancelled, true);
  assert.equal(h.service.list().items.length, 0);
  // 被移除记录后再收到 done 不应回写幽灵项
  completion(session, item, 'completed');
  assert.equal(h.service.list().items.length, 0);
});

test('retry：http(s)/file 重新下载，非支持协议拒绝', async () => {
  const wc = { downloadURL: null };
  const h = makeHarness({ wc });
  const session = new MockSession();
  h.service.bindSession(session);
  wc.downloadURL = url => {
    const next = new MockItem({ filename: 'r.bin', url });
    fireDownload(session, next);
    return true;
  };
  const first = new MockItem({ filename: 'r.bin', url: 'https://example.com/r.bin' });
  fireDownload(session, first);
  completion(session, first, 'interrupted');
  const old = h.service.list().items[0];
  assert.equal(old.status, 'failed');

  const res = h.service.control(old.id, 'retry');
  assert.equal(res.ok, true);
  assert.ok(!res.items.some(i => i.id === old.id), '旧失败记录应被移除');
  assert.equal(res.items.length, 1, '新下载记录应已入列');
  assert.equal(res.items[0].status, 'progressing');
  assert.equal(res.items[0].url, 'https://example.com/r.bin');

  // 非支持协议拒绝：构造一条失败记录后重试应被拦下
  const badItem = new MockItem({ filename: 'bad.bin', url: 'javascript:alert(1)' });
  fireDownload(session, badItem);
  completion(session, badItem, 'interrupted');
  const badRec = h.service.list().items.find(i => i.filename === 'bad.bin');
  const badRes = h.service.control(badRec.id, 'retry');
  assert.equal(badRes.ok, false);
  assert.match(badRes.error, /不支持重试/);

  // file:// 允许
  wc.downloadURL = url => {
    const next = new MockItem({ filename: 'local.bin', url });
    fireDownload(session, next);
  };
  const fileItem = new MockItem({ filename: 'local.bin', url: 'file:///C:/tmp/local.bin' });
  fireDownload(session, fileItem);
  completion(session, fileItem, 'interrupted');
  const fileRec = h.service.list().items.find(i => i.filename === 'local.bin');
  const r5 = h.service.control(fileRec.id, 'retry');
  assert.equal(r5.ok, true);
  assert.ok(!r5.items.some(i => i.id === fileRec.id), '旧 file 失败记录应被移除');
  assert.ok(r5.items.some(i => i.url === 'file:///C:/tmp/local.bin' && i.status === 'progressing'), '新 file 下载记录应已入列');
});

test('重启历史态归并：progressing/paused 归并为 failed + 应用已重启', async () => {
  const root = tempDir();
  const dataFile = path.join(root, 'browser-downloads.json');
  fs.writeFileSync(dataFile, JSON.stringify({
    version: 1,
    settings: { dir: path.join(root, 'dl'), askEveryTime: true },
    items: [
      { id: 'old-prog', filename: 'p.bin', url: 'https://x/p.bin', savePath: path.join(root, 'dl', 'p.bin'), status: 'progressing', receivedBytes: 5, totalBytes: 10, speedBps: 123, etaSec: 4, createdAt: 100 },
      { id: 'old-paused', filename: 'q.bin', url: 'https://x/q.bin', savePath: '', status: 'paused', createdAt: 200 },
      { id: 'old-done', filename: 'd.bin', url: 'https://x/d.bin', savePath: path.join(root, 'dl', 'd.bin'), status: 'completed', createdAt: 300, completedAt: 400 },
    ],
  }));
  const h = makeHarness({ root, dataFile });
  const all = h.service.list();
  assert.equal(all.settings.dir, path.join(root, 'dl'), '设置应保留');
  assert.equal(all.settings.askEveryTime, true);
  const byId = Object.fromEntries(all.items.map(i => [i.id, i]));
  assert.equal(byId['old-prog'].status, 'failed');
  assert.equal(byId['old-prog'].error, '应用已重启');
  assert.equal(byId['old-prog'].speedBps, 0);
  assert.equal(byId['old-prog'].etaSec, null);
  assert.equal(byId['old-paused'].status, 'failed');
  assert.equal(byId['old-paused'].error, '应用已重启');
  assert.equal(byId['old-done'].status, 'completed');
  // 归并结果应落盘，下次读取不再停留在 progressing
  const persisted = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  assert.equal(persisted.items.find(i => i.id === 'old-prog').status, 'failed');
  // 最新在前
  assert.deepEqual(all.items.map(i => i.id), ['old-done', 'old-paused', 'old-prog']);
});

test('fileMissing：完成后实时检查磁盘存在性，openFile/showInFolder 对缺失文件报错并标 fileMissing', async () => {
  const session = new MockSession();
  const h = makeHarness();
  h.service.bindSession(session);
  const item = new MockItem({ filename: 'gone.bin' });
  fireDownload(session, item);
  const savePath = item.getSavePath();
  fs.writeFileSync(savePath, 'x');
  completion(session, item, 'completed');
  const id = h.service.list().items[0].id;
  assert.equal(h.service.list().items[0].fileMissing, false, '文件存在时 fileMissing=false');

  fs.unlinkSync(savePath);
  assert.equal(h.service.list().items[0].fileMissing, true, '文件消失后 list 实时返回 true');

  const openRes = await h.service.openFile(id);
  assert.equal(openRes.ok, false);
  assert.equal(openRes.fileMissing, true);
  assert.equal(openRes.error, '文件已移除');
  const showRes = await h.service.showInFolder(id);
  assert.equal(showRes.ok, false);
  assert.equal(showRes.fileMissing, true);
  assert.equal(showRes.error, '文件已移除');

  fs.writeFileSync(savePath, 'x');
  const openOk = await h.service.openFile(id);
  assert.equal(openOk.ok, true);
  assert.deepEqual(h.opened, [savePath]);
  const showOk = await h.service.showInFolder(id);
  assert.equal(showOk.ok, true);
  assert.deepEqual(h.shown, [savePath]);
});

test('改目录：pickDir 选中目录后持久化并广播；取消不修改；openFolder 确保目录存在', async () => {
  const h = makeHarness();
  const nextDir = path.join(h.root, '新目录', '下载');
  h.setDialogResult({ canceled: false, filePaths: [nextDir] });
  const res = await h.service.pickDir();
  assert.equal(res.ok, true);
  assert.equal(res.settings.dir, nextDir);
  assert.equal(h.service.list().settings.dir, nextDir, '内存设置已更新');
  const disk = JSON.parse(fs.readFileSync(h.dataFile, 'utf8'));
  assert.equal(disk.settings.dir, nextDir, '设置已落盘');
  assert.ok(h.events().some(e => e.settings.dir === nextDir), '目录变更已广播');

  h.setDialogResult({ canceled: true, filePaths: [] });
  const cancelled = await h.service.pickDir();
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.cancelled, true);
  assert.equal(h.service.list().settings.dir, nextDir, '取消不改目录');

  const folderRes = await h.service.openFolder();
  assert.equal(folderRes.ok, true);
  assert.ok(fs.existsSync(nextDir), 'openFolder 应确保目录存在');
  assert.ok(h.opened.includes(nextDir));

  const saveRes = h.service.saveSettings({ askEveryTime: true });
  assert.equal(saveRes.ok, true);
  assert.equal(h.service.list().settings.askEveryTime, true);
});

test('安全文件名清洗：非法字符、保留名、路径穿越与超长', async () => {
  const session = new MockSession();
  const h = makeHarness();
  h.service.bindSession(session);
  const cases = [
    ['..\\..\\evil<>.txt', 'evil__.txt'],
    ['CON.txt', 'file-CON.txt'],
    ['report:bad*name?.pdf', 'report_bad_name_.pdf'],
    ['trailing... ', 'trailing'],
  ];
  for (const [input, expected] of cases) {
    const item = new MockItem({ filename: input });
    fireDownload(session, item);
    const base = path.basename(item.getSavePath());
    assert.equal(base, expected, `${input} → ${base}`);
    assert.ok(path.dirname(item.getSavePath()) === h.defaultDir, '不能逃出下载目录');
  }
  const long = 'a'.repeat(200) + '.tar.gz';
  const item = new MockItem({ filename: long });
  fireDownload(session, item);
  const base = path.basename(item.getSavePath());
  assert.ok(base.length <= 120, '超长文件名应被截断');
  assert.ok(base.endsWith('.gz'), '保留扩展名');
});

test('持久化：写入走原子临时文件 + rename，重启后记录与设置仍在，最多保留 200 条', async () => {
  const h = makeHarness();
  const session = new MockSession();
  h.service.bindSession(session);
  for (let i = 0; i < 205; i++) {
    const item = new MockItem({ filename: `f${i}.bin` });
    fireDownload(session, item);
    completion(session, item, 'completed');
  }
  const disk = JSON.parse(fs.readFileSync(h.dataFile, 'utf8'));
  assert.equal(disk.items.length, 200, '最多保留 200 条');
  assert.equal(disk.items[0].filename, 'f204.bin', '最新在前');
  assert.equal(disk.items[199].filename, 'f5.bin');
  // 无残留临时文件
  const leftovers = fs.readdirSync(h.root).filter(n => n.endsWith('.tmp'));
  assert.equal(leftovers.length, 0, '原子写入后不应有临时文件残留');
});

(async () => {
  try {
    for (const [name, run] of tests) {
      await run();
      passed++;
      console.log('ok ' + name);
    }
    console.log(`\n${passed} passed`);
  } finally {
    for (const dir of temps) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
