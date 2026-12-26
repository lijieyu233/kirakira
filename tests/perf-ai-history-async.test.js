'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const { access, createCoalescedHistoryWriter } = require('../src/main/ai/ai-history-files');
const storeSrc = fs.readFileSync(path.join(__dirname, '../renderer/settings-store.js'), 'utf8');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-ai-hist-async-'));
  try {
    await test('createCoalescedHistoryWriter 合并突发连续写入、零竞态 readSync 并落盘最终值', async () => {
      const dir = path.join(tmp, 'coalesce');
      const writer = createCoalescedHistoryWriter(() => dir);
      const promises = [];
      for (let i = 0; i < 20; i++) {
        promises.push(writer.write('myide-ai-sessions:bench', `payload-${i}`, `m-${i}`));
      }
      assert.equal(writer.readSync('myide-ai-sessions:bench'), 'payload-19', 'readSync 应立即命中最新快照');
      await Promise.all(promises);
      assert.equal(access(dir, 'read', 'myide-ai-sessions:bench'), 'payload-19');
      assert.ok(writer.stats().diskWrites < 20, `突发 20 次写入应合并，实际 ${writer.stats().diskWrites}`);
    });

    await test('writeSync 递增代次防止旧在途异步写入覆盖新同步写入', async () => {
      const dir = path.join(tmp, 'gen');
      const writer = createCoalescedHistoryWriter(() => dir);
      const p1 = writer.write('myide-ai-sessions:gen', 'old-async', 'm1');
      writer.writeSync('myide-ai-sessions:gen', 'new-sync');
      await p1;
      assert.equal(access(dir, 'read', 'myide-ai-sessions:gen'), 'new-sync');
    });

    await test('flushSyncPending 在退出前把未落盘数据安全写入磁盘', () => {
      const dir = path.join(tmp, 'flush');
      const writer = createCoalescedHistoryWriter(() => dir);
      void writer.write('myide-ai-sessions:exit', 'exit-safe', 'm-exit');
      const flushed = writer.flushSyncPending();
      assert.equal(flushed, 1);
      assert.equal(access(dir, 'read', 'myide-ai-sessions:exit'), 'exit-safe');
    });

    await test('settings-store 优先走 aiHistoryWriteAsync 零阻塞写入，无异步接口时回退同步', async () => {
      const domAsync = new JSDOM('<!doctype html><body></body>', { url: 'https://store-async.test', runScripts: 'outside-only' });
      const syncCalls = [];
      const asyncCalls = [];
      domAsync.window.myIDE = {
        settings: {
          aiHistory: (op, k, v) => { syncCalls.push({ op, k, v }); return { ok: true, value: 'sync-m' }; },
          aiHistoryWriteAsync: async (k, v, m) => { asyncCalls.push({ k, v, m }); return { ok: true, marker: m }; },
          mirrorReadSync: () => ({ ok: false, data: null }),
          mirrorWrite: async () => ({ ok: true }),
          probe: async () => ({ writable: true }),
        },
      };
      domAsync.window.eval(storeSrc);
      domAsync.window.localStorage.setItem('myide-ai-sessions:proj', '[{"id":"1"}]');
      assert.equal(syncCalls.length, 0, '有 aiHistoryWriteAsync 时不应调用同步 aiHistory');
      assert.equal(asyncCalls.length, 1);
      assert.equal(domAsync.window.localStorage.getItem('myide-ai-sessions:proj'), '[{"id":"1"}]');
      domAsync.window.close();

      const domSync = new JSDOM('<!doctype html><body></body>', { url: 'https://store-sync.test', runScripts: 'outside-only' });
      const syncFallback = [];
      domSync.window.myIDE = {
        settings: {
          aiHistory: (op, k, v) => { syncFallback.push({ op, k, v }); return { ok: true, value: 'm1' }; },
          mirrorReadSync: () => ({ ok: false, data: null }),
          mirrorWrite: async () => ({ ok: true }),
          probe: async () => ({ writable: true }),
        },
      };
      domSync.window.eval(storeSrc);
      domSync.window.localStorage.setItem('myide-ai-sessions:proj', '[{"id":"2"}]');
      assert.equal(syncFallback.length, 1);
      assert.equal(syncFallback[0].op, 'write');
      domSync.window.close();
    });

    console.log(`perf-ai-history-async: ${passed} 通过 / 0 失败`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
