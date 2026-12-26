'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  await test('theme-fx.js 在 document.hidden === true 时暂停 ctx.setInterval，恢复可见后继续执行', async () => {
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://fx.test', runScripts: 'outside-only' });
    const w = dom.window;
    let hidden = true;
    Object.defineProperty(w.document, 'hidden', { configurable: true, get: () => hidden });
    let ticks = 0;
    w.eval(read('renderer/themes/theme-fx.js'));
    w.ThemeFX.register('style-cyber', {
      mount(ctx) { ctx.setInterval(() => { ticks++; }, 20); },
    });
    w.document.body.classList.add('style-cyber', 'style-level-l3', 'has-visual-style');
    w.ThemeFX.sync(true);

    await new Promise((r) => setTimeout(r, 75));
    assert.equal(ticks, 0, 'document.hidden === true 时不应执行周期特效回调');

    hidden = false;
    await new Promise((r) => setTimeout(r, 90));
    assert.ok(ticks >= 1, `恢复可见后应继续执行特效回调，实际 ticks=${ticks}`);
    w.close();
  });

  await test('5 个渲染层模块均含后台隐藏态守卫，project-hub 含防重入与控制台日志签名去重', () => {
    const ph = read('renderer/project-hub.js');
    assert.match(ph, /if \(document\.visibilityState === 'hidden' \|\| logPollInFlight\) return;/);
    assert.match(ph, /if \(sig !== lastConsoleSig\)/);
    assert.match(ph, /if \(sig !== lastCodeConsoleSig\)/);

    const lp = read('renderer/launch-panel.js');
    assert.match(lp, /if \(document\.visibilityState === 'hidden' \|\| lpPolling \|\| !isOpen\(\)\) return;/);

    const rm = read('renderer/remote-panel.js');
    assert.match(rm, /if \(document\.visibilityState === 'hidden' \|\| followInFlight \|\| !connected\(\)\) return;/);
    assert.match(rm, /if \(document\.visibilityState === 'hidden' \|\| !\(mode === 'overview'/);

    const st = read('renderer/study.js');
    assert.match(st, /biliPollTimer = setInterval\(\(\) => \{\s*if \(document\.visibilityState === 'hidden'\) return;/);

    const ai = read('renderer/ai-panel.js');
    assert.match(ai, /if \(document\.visibilityState !== 'hidden' && !document\.hidden\)/);
  });

  await test('antigravity-desktop-bridge createHookEventWatcher 支持防重入、新事件派发、空闲退避与彻底停表', async () => {
    const src = read('src/main/antigravity/antigravity-desktop-bridge.js');
    assert.match(src, /const delay = idleTicks >= 10 \? maxIdleMs : baseMs;/);
    assert.match(src, /if \(stopped \|\| polling\) return;/);

    const bridge = require('../src/main/antigravity/antigravity-desktop-bridge');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-w4-bridge-'));
    try {
      const paths = bridge.bridgePaths(tmp);
      fs.mkdirSync(path.dirname(paths.eventsFile), { recursive: true });
      fs.writeFileSync(paths.eventsFile, '');
      const seen = [];
      const watcher = bridge.createEventTailer({
        geminiDir: tmp,
        pollMs: 500,
        onEvent: (e) => seen.push(e),
      });
      watcher.start();
      await new Promise((r) => setTimeout(r, 40));
      fs.appendFileSync(paths.eventsFile, JSON.stringify({ kind: 'ping', n: 1 }) + '\n');
      await new Promise((r) => setTimeout(r, 650));
      watcher.stop();
      assert.equal(seen.length, 1);
      assert.equal(seen[0].event.kind, 'ping');

      fs.appendFileSync(paths.eventsFile, JSON.stringify({ kind: 'after-stop', n: 2 }) + '\n');
      await new Promise((r) => setTimeout(r, 600));
      assert.equal(seen.length, 1, 'stop() 后不应继续触发事件');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  console.log(`perf-wave4-idle-and-console: ${passed} 通过 / 0 失败`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
