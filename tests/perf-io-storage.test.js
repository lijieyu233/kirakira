'use strict';

// 主进程 I/O、文件监听、设置存储瘦身、异步写盘与后台积压清理专项测试
const assert = require('assert/strict');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { JSDOM } = require('jsdom');

const FsIO = require('../src/main/files/fs-io');
const CopyJournal = require('../src/main/files/copy-journal');
const ClipboardIpc = require('../src/main/clipboard/clipboard-ipc');

const repoRoot = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-perf-io-'));
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

function write(p, content) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

(async () => {
  try {
    // ── 1. fs:readDir 限流与 lite 模式（含 symlink/junction）──────────────
    await test('fs:readDir 常规模式严格限流（<= 8）并保留完整元数据与排序', async () => {
      const dir = path.join(temp, 'readdir-regular');
      fs.mkdirSync(path.join(dir, 'sub-b'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'sub-a'), { recursive: true });
      fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
      write(path.join(dir, '.env'), 'SECRET=1');
      write(path.join(dir, '.hidden'), 'h');
      for (let i = 0; i < 40; i++) {
        write(path.join(dir, `file-${String(i).padStart(2, '0')}.txt`), 'hello-' + i);
      }

      let inFlight = 0;
      let maxInFlight = 0;
      let statCalls = 0;
      const trackedIo = {
        readdir: (...args) => fsp.readdir(...args),
        stat: async (p) => {
          statCalls++;
          inFlight++;
          if (inFlight > maxInFlight) maxInFlight = inFlight;
          await new Promise((r) => setTimeout(r, 4));
          try {
            return await fsp.stat(p);
          } finally {
            inFlight--;
          }
        },
      };

      const items = await FsIO.readDir(dir, { showHidden: false, lite: false, io: trackedIo });
      assert(maxInFlight <= FsIO.READ_DIR_CONCURRENCY, `最大并发 stat 不应超过 8，实际 ${maxInFlight}`);
      assert(maxInFlight >= 2, '应具备并行能力而非退化为串行');
      assert.equal(statCalls, 43, '2 子目录 + .env + 40 文件应全部完成 stat');
      assert.equal(items[0].name, 'sub-a');
      assert.equal(items[0].type, 'dir');
      assert.equal(items[1].name, 'sub-b');
      assert.equal(items[2].name, '.env');
      assert.equal(items.some((it) => it.name === '.hidden' || it.name === '.git' || it.name === 'node_modules'), false);
      assert(Number.isFinite(items[2].mtime) && Number.isFinite(items[2].ctime) && items[2].size === 8);
    });

    await test('fs:readDir lite 模式跳过普通项 stat，仅对符号链接/junction 有限并发 stat', async () => {
      const dir = path.join(temp, 'readdir-lite');
      const linkTarget = path.join(temp, 'readdir-link-target');
      fs.mkdirSync(path.join(dir, 'real-dir'), { recursive: true });
      fs.mkdirSync(linkTarget, { recursive: true });
      for (let i = 0; i < 20; i++) write(path.join(dir, `f-${i}.md`), 'md');
      const junctionPath = path.join(dir, 'linked-dir');
      fs.symlinkSync(linkTarget, junctionPath, process.platform === 'win32' ? 'junction' : 'dir');

      let statCalls = 0;
      const trackedIo = {
        readdir: (...args) => fsp.readdir(...args),
        stat: async (p) => {
          statCalls++;
          return fsp.stat(p);
        },
      };

      const items = await FsIO.readDir(dir, false, { lite: true, io: trackedIo });
      assert.equal(statCalls, 1, 'lite 模式应仅对 1 个符号链接目录调用 stat，普通文件与目录为 0 次');
      const linked = items.find((it) => it.name === 'linked-dir');
      assert(linked && linked.type === 'dir', '符号链接目录必须正确识别为 dir');
      const regular = items.find((it) => it.name === 'f-0.md');
      assert(regular && regular.type === 'file' && regular.mtime === undefined);
    });

    // ── 2. fs:setRecent 异步原子写、锁冲突退避重试与事件循环非阻塞 ────────
    await test('fs:setRecent（updateStateFile）纯异步原子写不阻塞事件循环且支持 EBUSY 重试', async () => {
      const statePath = path.join(temp, 'state', 'my-ide-state.json');
      let renameAttempts = 0;
      const flakyIo = {
        mkdir: (...a) => fsp.mkdir(...a),
        stat: (...a) => fsp.stat(...a),
        readFile: (...a) => fsp.readFile(...a),
        writeFile: (...a) => fsp.writeFile(...a),
        unlink: (...a) => fsp.unlink(...a),
        rename: async (from, to) => {
          renameAttempts++;
          if (renameAttempts <= 2) {
            throw Object.assign(new Error('resource busy'), { code: 'EBUSY' });
          }
          return fsp.rename(from, to);
        },
      };
      const update = FsIO.createStateUpdater({ io: flakyIo, baseDelayMs: 5, maxRetries: 4 });

      let timerTicks = 0;
      const ticker = setInterval(() => { timerTicks++; }, 5);
      try {
        const [r1, r2] = await Promise.all([
          update(statePath, (s) => ({ ...s, lastFolder: 'D:/proj-a' })),
          update(statePath, (s) => ({ ...s, lastFolder: 'D:/proj-b' })),
        ]);
        assert.equal(r1.ok, true);
        assert.equal(r2.ok, true);
      } finally {
        clearInterval(ticker);
      }

      assert(renameAttempts >= 3, '应在 EBUSY 后完成异步退避重试');
      assert(timerTicks >= 1, '退避重试与写盘期间事件循环应保持非阻塞');
      assert.deepEqual(JSON.parse(fs.readFileSync(statePath, 'utf8')), { lastFolder: 'D:/proj-b' });
      const leftovers = fs.readdirSync(path.dirname(statePath)).filter((n) => n.endsWith('.tmp'));
      assert.equal(leftovers.length, 0, '不应残留 .tmp 文件');

      // 无变化不重写
      const beforeAttempts = renameAttempts;
      const r3 = await update(statePath, (s) => (s.lastFolder === 'D:/proj-b' ? null : { ...s, lastFolder: 'D:/proj-b' }));
      assert.equal(r3.unchanged, true);
      assert.equal(renameAttempts, beforeAttempts);

      // 损坏原件拒绝覆写
      fs.writeFileSync(statePath, '{corrupt');
      await assert.rejects(() => update(statePath, () => ({ lastFolder: 'D:/proj-c' })));
      assert.equal(fs.readFileSync(statePath, 'utf8'), '{corrupt');
    });

    // ── 3. settings:mirror-write 串行合并队列 & log:write 异步缓冲队列 ───
    await test('settings:mirror-write 异步串行合并队列把高频写入收敛为最新状态', async () => {
      const mirrorPath = path.join(temp, 'mirror', 'settings.json');
      let writeCount = 0;
      const slowIo = {
        mkdir: (...a) => fsp.mkdir(...a),
        writeFile: async (...a) => {
          writeCount++;
          await new Promise((r) => setTimeout(r, 15));
          return fsp.writeFile(...a);
        },
        rename: (...a) => fsp.rename(...a),
        unlink: (...a) => fsp.unlink(...a),
      };
      const writer = FsIO.createCoalescedMirrorWriter(() => mirrorPath, { io: slowIo });
      const promises = [];
      for (let i = 1; i <= 10; i++) {
        promises.push(writer.write({ seq: i }));
      }
      const results = await Promise.all(promises);
      assert(results.every((r) => r.ok));
      assert(writeCount <= 3, `10 次高频并发写盘应被合并，实际写入 ${writeCount} 次`);
      assert.deepEqual(JSON.parse(fs.readFileSync(mirrorPath, 'utf8')), { seq: 10 });
    });

    await test('log:write 异步缓冲队列合并批次写盘并支持异步轮转', async () => {
      const logPath = path.join(temp, 'logs', 'usage.log');
      const logger = FsIO.createAsyncLogWriter({
        getFile: () => logPath,
        maxBytes: 256,
        flushDelayMs: 10,
        maxBufferLines: 32,
      });
      for (let i = 0; i < 10; i++) logger.write(`line-${i}-${'x'.repeat(25)}\n`);
      await logger.flush();
      assert(fs.existsSync(logPath));
      // 超过 256 字节后再写入应触发异步轮转到 .old
      logger.write('after-rotate\n');
      await logger.flush();
      assert(fs.existsSync(logPath + '.old'), '超过阈值应异步轮转出 usage.log.old');
      assert.equal(fs.readFileSync(logPath, 'utf8'), 'after-rotate\n');
    });

    // ── 4. WATCH_IGNORE 过滤与聚合防 fullRefresh ──────────────────────────
    await test('WATCH_IGNORE 精准过滤 .myide/dist/build/.venv 等高频目录并防止误升级 fullRefresh', () => {
      const ignoredSamples = [
        '.myide/study/cache.json',
        'dist/app.bundle.js',
        'sub/build/out.o',
        'out/index.js',
        '.venv/Lib/site-packages/a.py',
        'venv/bin/python',
        '.idea/workspace.xml',
        '.vscode/settings.json',
        'target/debug/main.exe',
        'coverage/lcov.info',
        '.gradle/caches/a',
        '.dart_tool/package_config.json',
        '.ui-check-trash/tmp.png',
        'tmp/cache.bin',
        '.tmp/x',
        'src/.myide-write-1234.tmp',
      ];
      for (const rel of ignoredSamples) {
        assert.equal(FsIO.shouldIgnoreWatchPath(rel), true, `应忽略 ${rel}`);
      }
      assert.equal(FsIO.shouldIgnoreWatchPath('src/index.js'), false);
      assert.equal(FsIO.shouldIgnoreWatchPath('packages/app/README.md'), false);

      const flushed = [];
      const root = path.join(temp, 'watch-root');
      const agg = FsIO.createWatchAggregator({
        rootPath: root,
        debounceMs: 50,
        maxDirtyDirs: 64,
        onFlush: (p) => flushed.push(p),
      });
      // 同目录下 200 个文件变动：只产生 1 个父目录，绝不升级 fullRefresh
      for (let i = 0; i < 200; i++) {
        agg.push('change', `src/mod/file-${i}.js`);
      }
      agg.push('change', '.myide/settings.json');
      agg.push('change', 'dist/bundle.js');
      agg.flushNow();
      assert.equal(flushed.length, 1);
      assert(Array.isArray(flushed[0].dirs), '不应误升级为 fullRefresh');
      assert.equal(flushed[0].dirs.length, 1);
      assert.equal(flushed[0].dirs[0], path.join(root, 'src', 'mod'));
      agg.dispose();
    });

    // ── 5. 软件渲染 nogpu 查询参数契约 ────────────────────────────────────
    await test('buildMainWindowLoadOptions 在 disable-gpu 时注入 nogpu=1 并保留已有 query', () => {
      assert.equal(FsIO.buildMainWindowLoadOptions(false), undefined);
      assert.deepEqual(FsIO.buildMainWindowLoadOptions(true), { query: { nogpu: '1' } });
      assert.deepEqual(
        FsIO.buildMainWindowLoadOptions(true, { query: { theme: 'dark' }, hash: 'top' }),
        { query: { theme: 'dark', nogpu: '1' }, hash: 'top' }
      );
    });

    // ── 6. Session 超大膨胀自动瘦身、无变化去重与非阻塞恢复 ───────────────
    await test('Session 自动将 9MB+ 膨胀旧数据瘦身回几十 KB 并去重跳写', async () => {
      const P = 'D:/document/code';
      const key = 'myide-session:' + P;
      const dom = new JSDOM('<!doctype html><body><footer id="statusbar"></footer></body>', {
        url: 'http://localhost/',
        runScripts: 'dangerously',
        storageQuota: 20 * 1024 * 1024,
      });
      try {
        const w = dom.window;
        w.DocumentPaths = require('../renderer/document-paths.js');
        w.App = { root: P, tool: 'project', getTool() { return this.tool; }, setTool(t) { this.tool = t; } };
        w.MI = { toast() {}, log() {} };
        w.Tree = { expanded: [], getExpandedPaths() { return this.expanded; }, setExpandedPaths(list) { this.expanded = [...list]; }, select() {} };
        w.Viewer = {
          openTabs: [], activeTab: null, cm: null,
          batchTabs(fn) { return fn(); },
          addLazyTab(p, o) { this.openTabs.push({ path: p, lazy: true, mode: null, scrollTop: o.scrollTop, restoreLine: o.line, pinned: !!o.pinned, retention: o.preview ? 'preview' : 'regular' }); },
          activate(i) { const t = this.openTabs[i]; this.activeTab = t; t.lazy = false; t.mode = 'edit'; },
          revealLine() {},
        };

        // 构造 ~9.5MB 膨胀历史 session（大量 expanded 目录 + 超限 tabs + 脏大字段）
        const hugeExpanded = [];
        for (let i = 0; i < 65000; i++) {
          hugeExpanded.push(`${P}/proj-${i % 20}/nested/deep/folder/segment-${i}/very-long-directory-name-${String(i).padStart(6, '0')}`);
        }
        const shallowDir = `${P}/top-keep`;
        hugeExpanded.push(shallowDir);
        const manyTabs = [];
        for (let i = 0; i < 240; i++) {
          manyTabs.push({
            p: `${P}/src/file-${i}.js`,
            s: i,
            l: 1,
            ...(i === 5 ? { f: true } : {}),
            junkBlob: 'Z'.repeat(2000),
          });
        }
        const bloated = JSON.stringify({
          tabs: manyTabs,
          active: `${P}/src/file-10.js`,
          tool: 'project',
          expanded: hugeExpanded,
        });
        assert(bloated.length > 6 * 1024 * 1024, `构造样本应超过 6MB，实际 ${(bloated.length / 1024 / 1024).toFixed(2)}MB`);
        w.localStorage.setItem(key, bloated);

        w.eval(fs.readFileSync(path.join(repoRoot, 'renderer/session.js'), 'utf8'));
        const t0 = performance.now();
        const report = await w.Session.restore();
        const elapsedMs = performance.now() - t0;

        assert.equal(report.status, 'ready');
        assert(report.slimmed, '应触发自动瘦身');
        const afterRaw = w.localStorage.getItem(key);
        assert(afterRaw.length < 64 * 1024, `瘦身后应小于 64KB，实际 ${Math.round(afterRaw.length / 1024)}KB`);
        const afterObj = JSON.parse(afterRaw);
        assert(afterObj.expanded.length <= w.Session.MAX_EXPANDED, `expanded 应 <= 200，实际 ${afterObj.expanded.length}`);
        assert(afterObj.expanded.includes(shallowDir), '超限时应优先保留浅层目录');
        assert(afterObj.tabs.length <= w.Session.MAX_TABS, `tabs 应 <= 120，实际 ${afterObj.tabs.length}`);
        assert(afterObj.tabs.some((t) => t.p === `${P}/src/file-5.js` && t.f === true), '应优先保留固定标签');
        assert(afterObj.tabs.some((t) => t.p === `${P}/src/file-10.js`), '应优先保留活动标签');
        assert(!afterRaw.includes('junkBlob'), '未知大字段应被彻底剔除');

        // 无变化 saveNow 应跳过写盘
        let setItemCalls = 0;
        const proto = Object.getPrototypeOf(w.localStorage);
        const origSet = proto.setItem;
        w.Session.saveNow(); // 先对齐一次当前状态
        proto.setItem = function (...args) { setItemCalls++; return origSet.apply(this, args); };
        const res = w.Session.saveNow();
        proto.setItem = origSet;
        assert.equal(res.ok, true);
        assert.equal(res.unchanged, true);
        assert.equal(setItemCalls, 0, '会话无变化时不应重复调用 localStorage.setItem');
        console.log(`    [实测] 膨胀 session ${(bloated.length / 1024 / 1024).toFixed(2)}MB -> ${(afterRaw.length / 1024).toFixed(1)}KB，restore 耗时 ${elapsedMs.toFixed(1)}ms`);
      } finally {
        dom.window.close();
      }
    });

    await test('Session.restore 遇到慢读活动标签不死等阻塞，且切项目后旧标签晚到不串台', async () => {
      const P1 = 'C:/proj-slow';
      const P2 = 'C:/proj-fast';
      const dom = new JSDOM('<!doctype html><body><footer id="statusbar"></footer></body>', {
        url: 'http://localhost/',
        runScripts: 'dangerously',
        storageQuota: 20 * 1024 * 1024,
      });
      try {
        const w = dom.window;
        const calls = [];
        const slowGate = deferred();
        w.DocumentPaths = require('../renderer/document-paths.js');
        w.App = { root: P1, tool: 'project', getTool() { return this.tool; }, setTool(t) { this.tool = t; calls.push(['tool', t]); } };
        w.MI = { toast() {}, log() {} };
        w.Tree = { expanded: [], getExpandedPaths() { return this.expanded; }, setExpandedPaths(list) { this.expanded = [...list]; calls.push(['expanded', list.length]); }, select(p) { calls.push(['select', p]); } };
        w.Viewer = {
          openTabs: [], activeTab: null, cm: null,
          batchTabs(fn) { return fn(); },
          addLazyTab(p, o) { this.openTabs.push({ path: p, lazy: true, mode: null, scrollTop: o.scrollTop, restoreLine: o.line }); },
          activate(i) {
            const t = this.openTabs[i];
            this.activeTab = t;
            t.loadPromise = slowGate.promise.then(() => { t.lazy = false; t.mode = 'edit'; });
            calls.push(['activate', t.path]);
          },
          revealLine(l) { calls.push(['line', l]); },
        };
        w.localStorage.setItem('myide-session:' + P1, JSON.stringify({
          tabs: [{ p: P1 + '/huge.md', l: 42 }],
          active: P1 + '/huge.md',
          expanded: [P1 + '/docs'],
          tool: 'outline',
        }));

        w.eval(fs.readFileSync(path.join(repoRoot, 'renderer/session.js'), 'utf8'));
        const t0 = performance.now();
        const r = await w.Session.restore({ waitBudgetMs: 25 });
        const dt = performance.now() - t0;

        assert.equal(r.status, 'ready');
        assert.equal(r.asyncLoading, true, '慢加载标签应触发解耦异步恢复');
        assert(dt < 200, `不应死等挂起的 loadPromise，实际耗时 ${dt.toFixed(1)}ms`);
        assert(calls.some((c) => c[0] === 'expanded' && c[1] === 1), '目录展开应已立即恢复');
        assert(calls.some((c) => c[0] === 'tool' && c[1] === 'outline'), '工具视图应已立即恢复');

        // 模拟用户在慢标签读完前快速切换到新项目 P2
        w.App.root = P2;
        slowGate.resolve();
        await new Promise((res) => setTimeout(res, 20));
        assert(!calls.some((c) => c[0] === 'line'), '切项目后旧标签晚到严禁再调用 revealLine 串台');
      } finally {
        dom.window.close();
      }
    });

    // ── 7. SettingsStore 单大键隔离、去重防白算与 historyCache=16 ─────────
    await test('SettingsStore 跳过超大单键不拖死其余设置、无变化不重复序列化且 historyCache 容量为 16', async () => {
      const dom = new JSDOM('<!doctype html><body></body>', {
        url: 'http://localhost/',
        runScripts: 'dangerously',
      });
      try {
        const w = dom.window;
        const logs = [];
        const writes = [];
        const historyReads = [];
        const historyDisk = new Map();
        w.MI = { log: (lvl, tag, msg) => logs.push({ lvl, tag, msg }), toast() {} };
        w.myIDE = {
          settings: {
            mirrorReadSync: () => ({ ok: false, data: null }),
            mirrorWrite: async (data) => { writes.push(data); return { ok: true }; },
            probe: async () => ({ writable: true, mirrorOk: true }),
            aiHistory: (op, key, val) => {
              if (op === 'write') { historyDisk.set(key, val); return { ok: true, value: 'v-' + val.length }; }
              if (op === 'read') { historyReads.push(key); return { ok: true, value: historyDisk.get(key) }; }
              return { ok: false, error: 'unsupported' };
            },
          },
        };
        w.localStorage.setItem('myide-theme', 'dark');
        w.localStorage.setItem('myide-session:D:\\huge', 'X'.repeat(900 * 1024));

        w.eval(fs.readFileSync(path.join(repoRoot, 'renderer/settings-store.js'), 'utf8'));
        assert.equal(w.SettingsStore.HISTORY_CACHE_MAX, 16);

        const r1 = await w.SettingsStore.flushMirror();
        assert.equal(r1.ok, true, '单键超限时其余正常设置仍应成功镜像');
        assert.equal(writes.length, 1);
        assert.equal(writes[0]['myide-theme'], 'dark');
        assert(!('myide-session:D:\\huge' in writes[0]), '超过 512KB 的单键必须被隔离出全量镜像');
        assert(logs.some((l) => l.msg.includes('myide-session:D:\\huge') && l.msg.includes('900KB')), '日志应精确点名超大键名与占用 KB');

        // 连续 flushMirror 且无改动：零 mirrorWrite、零重复告警
        const r2 = await w.SettingsStore.flushMirror();
        assert.equal(r2.ok, true);
        assert.equal(writes.length, 1, '无变化时不得因 __meta.at 时间戳重复写镜像');

        // 写入相同值不触发新写入
        w.localStorage.setItem('myide-theme', 'dark');
        await w.SettingsStore.flushMirror();
        assert.equal(writes.length, 1);

        // 写入真实变更后立即同步
        w.localStorage.setItem('myide-theme', 'light');
        await w.SettingsStore.flushMirror();
        assert.equal(writes.length, 2);
        assert.equal(writes[1]['myide-theme'], 'light');

        // historyCache 容量 16：写入 16 个项目对话历史后再读不触发同步 IPC
        for (let i = 0; i < 16; i++) {
          w.localStorage.setItem('myide-ai-sessions:proj-' + i, JSON.stringify([{ id: i }]));
        }
        historyReads.length = 0;
        for (let i = 0; i < 16; i++) {
          const v = w.localStorage.getItem('myide-ai-sessions:proj-' + i);
          assert(v && v.includes('"id":' + i));
        }
        assert.equal(historyReads.length, 0, '16 个项目内全部命中 historyCache，零同步 IPC 读取');
      } finally {
        dom.window.close();
      }
    });

    // ── 8. file-operations 过期清理安全性 ─────────────────────────────────
    await test('CopyJournal.pruneExpiredJournalsAsync 只清理已完结且过期/超额记录，绝不误删未完结/暂存/损坏记录', async () => {
      const home = fs.mkdtempSync(path.join(temp, 'prune-'));
      const project = path.join(home, 'project');
      const source = path.join(home, 'source');
      const cache = path.join(home, 'file-operations');
      fs.mkdirSync(project, { recursive: true });
      fs.mkdirSync(source, { recursive: true });
      const svc = CopyJournal.createService(cache);
      const src = write(path.join(source, 'a.txt'), 'payload');

      const day = 24 * 60 * 60 * 1000;
      const now = Date.now();

      // 构造 4 条已完结记录（2 条超 7 天、2 条最近）
      const finishedIds = [];
      for (let i = 0; i < 4; i++) {
        const p = svc.prepare(project, [src], project);
        assert(p.ok);
        assert(svc.commit(project, p.operationId, true).ok);
        finishedIds.push(p.operationId);
      }

      // 构造 1 条未完结记录（仅 prepared，未 commit）
      const pending = svc.prepare(project, [src], project);
      assert(pending.ok);

      // 构造 1 条带暂存 .tmp 残留的已完结记录（极端防御场景）
      const withTmp = svc.prepare(project, [src], project);
      assert(withTmp.ok);
      assert(svc.commit(project, withTmp.operationId, true).ok);
      const leftoverTmp = path.join(project, `.myide-copy-${withTmp.operationId}-0.tmp`);
      write(leftoverTmp, 'tmp-guard');

      // 构造 1 条损坏 manifest 的记录
      const corrupt = svc.prepare(project, [src], project);
      assert(corrupt.ok);
      assert(svc.commit(project, corrupt.operationId, true).ok);
      fs.writeFileSync(path.join(cache, corrupt.operationId, 'manifest.json'), '{broken');

      // 构造 1 个非 UUID 目录
      const customDir = path.join(cache, 'not-a-uuid');
      fs.mkdirSync(customDir, { recursive: true });

      // 调整前 2 条已完结记录的 createdAt 为 10 天前并重新计算合法 checksum
      const crypto = require('crypto');
      const backdate = (id, createdAt) => {
        const mf = path.join(cache, id, 'manifest.json');
        const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
        m.createdAt = createdAt;
        const { checksum: _c, ...body } = m;
        m.checksum = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
        fs.writeFileSync(mf, JSON.stringify(m));
      };
      backdate(finishedIds[0], now - 10 * day);
      backdate(finishedIds[1], now - 9 * day);
      backdate(finishedIds[2], now - 2 * day);
      backdate(finishedIds[3], now - 1 * day);
      backdate(withTmp.operationId, now - 15 * day);

      // 同时测试 maxKeepFinished = 1：2 条过期 + 1 条超最近 1 条配额 = 应精准清理 3 条（finishedIds[0,1,2]）
      const res = await CopyJournal.pruneExpiredJournalsAsync(cache, {
        now,
        maxAgeMs: 7 * day,
        maxKeepFinished: 1,
        scanBatchSize: 2,
        deleteBatchSize: 2,
        yieldMs: 1,
      });

      assert.equal(res.ok, true);
      assert.equal(res.removed, 3, `应精准清理 3 条已完结过期/超额目录，实际 ${JSON.stringify(res)}`);
      assert(!fs.existsSync(path.join(cache, finishedIds[0])), '10 天前已完结目录应清理');
      assert(!fs.existsSync(path.join(cache, finishedIds[1])), '9 天前已完结目录应清理');
      assert(!fs.existsSync(path.join(cache, finishedIds[2])), '超出最近配额的较早完结目录应清理');
      assert(fs.existsSync(path.join(cache, finishedIds[3])), '最新 1 条已完结目录应保留');
      assert(fs.existsSync(path.join(cache, pending.operationId)), '未完结事务绝不能被清理');
      assert(fs.existsSync(path.join(cache, withTmp.operationId)), '存在暂存 .tmp 残留的记录绝不能被清理');
      assert(fs.existsSync(path.join(cache, corrupt.operationId)), '损坏记录绝不能被静默清理');
      assert(fs.existsSync(customDir), '非 UUID 目录绝不能被清理');
      fs.unlinkSync(leftoverTmp);
    });

    // ── 9. clipboard-ipc 序列号预检防空转 ─────────────────────────────────
    await test('clipboard-ipc 在剪贴板序号未变时短路跳过 availableFormats/readImage/readText', async () => {
      const userData = fs.mkdtempSync(path.join(temp, 'clip-'));
      let seq = 100;
      let formatCalls = 0;
      let imageCalls = 0;
      let textCalls = 0;
      let currentText = 'initial';
      const handlers = new Map();
      const fakeApp = { getPath: () => userData, on() {} };
      const fakeIpc = { handle: (ch, fn) => handlers.set(ch, fn) };
      const fakeClipboard = {
        availableFormats: () => { formatCalls++; return ['text/plain']; },
        readImage: () => { imageCalls++; return { isEmpty: () => true }; },
        readText: () => { textCalls++; return currentText; },
      };
      const reg = ClipboardIpc.register({
        app: fakeApp,
        ipcMain: fakeIpc,
        clipboard: fakeClipboard,
        getWindow: () => null,
        getSequenceNumber: () => seq,
      });
      try {
        await reg.store.ready();
        // 关闭定时轮询的外部干扰，等初始基准完成
        await new Promise((r) => setTimeout(r, 40));
        reg.stopWatch();
        const f0 = formatCalls;
        const i0 = imageCalls;
        const t0 = textCalls;
        // 开启后若 seq 保持 100 不变，等待 1.5s 也不应产生任何剪贴板读取调用
        reg.startWatch();
        await new Promise((r) => setTimeout(r, 1450));
        assert.equal(formatCalls, f0, '序号未变时不应调用 availableFormats');
        assert.equal(imageCalls, i0, '序号未变时不应调用 readImage');
        assert.equal(textCalls, t0, '序号未变时不应调用 readText');
        // 序号变更后应立即恢复采集
        currentText = 'copied-after-change';
        seq = 101;
        await new Promise((r) => setTimeout(r, 1450));
        assert(formatCalls > f0, '序号变更后应恢复检测');
        const list = await reg.store.list();
        assert(list.entries.some((e) => e.text === 'copied-after-change'), '新文本应正常入库');
      } finally {
        reg.stopWatch();
      }
    });

    console.log('结果: ' + passed + ' 通过, 0 失败');
  } finally {
    if (path.dirname(path.resolve(temp)) !== path.resolve(os.tmpdir()) || !path.basename(temp).startsWith('myide-perf-io-')) {
      throw Error('Unsafe cleanup');
    }
    try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
})().catch((e) => {
  console.error(e.stack || e);
  process.exitCode = 1;
});
