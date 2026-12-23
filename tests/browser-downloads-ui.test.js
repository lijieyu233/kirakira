// 浏览器下载管理器前端单测（jsdom）。
// 只依赖 jsdom 与本地渲染脚本，不触碰 Electron / child_process，方便在沙箱里快速跑。
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function fixture(options = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8'), {
    url: 'https://dl.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const d = w.document;
  const calls = [];
  let downloadsCb = null;
  const settings = { dir: 'C:\\Users\\me\\Downloads', askEveryTime: false };
  // 共享的“后端状态”：fixture 的 getDownloads/controlDownload 都回读它，
  // 免得 refresh() 的异步空列表把测试里 push 的状态覆盖回空
  const items = options.initialItems ? options.initialItems.slice() : [];
  let currentItems = items;
  const setItems = next => { currentItems = next; };

  w.MI = { toast(msg, type) { calls.push({ op: 'toast', msg, type }); } };
  w.App = {
    getSpaceMode: () => options.spaceMode || 'browser',
    switchSpace: async space => { calls.push({ op: 'switchSpace', space }); return true; },
    getBookshelfRoot: () => options.bookshelfRoot ?? '',
    getBookshelfLibraries: () => options.bookshelfLibraries || [],
    enterBookshelfSpace: async () => { calls.push({ op: 'enterBookshelfSpace' }); return true; },
    openBookshelfLibrary: async root => { calls.push({ op: 'openBookshelfLibrary', root }); return true; },
  };
  w.Reader = {
    workspaceInfo: () => ({ root: options.readerRoot ?? '' }),
    open: async p => { calls.push({ op: 'Reader.open', path: p }); return { ok: true }; },
  };
  w.ReadingSpace = {
    openBook: async p => { calls.push({ op: 'ReadingSpace.openBook', path: p }); return { ok: true }; },
  };
  w.Viewer = { openFile: async (p, opts) => { calls.push({ op: 'Viewer.openFile', path: p, opts }); return { ok: true }; } };

  w.myIDE = {
    browser: {
      pauseMedia: async arg => { calls.push({ op: 'pauseMedia', arg }); return { ok: true }; },
      // 延后一拍再读 currentItems：init() 里的首次 refresh 若同步快照空列表，
      // 会在用例 push 之后才 resolve，把列表覆盖回空
      getDownloads: async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
        return { ok: true, items: currentItems.slice(), settings: { ...settings } };
      },
      saveDownloadSettings: async patch => {
        Object.assign(settings, patch);
        calls.push({ op: 'saveDownloadSettings', patch });
        return { ok: true, settings: { ...settings } };
      },
      pickDownloadDir: async () => {
        settings.dir = 'D:\\Downloads2';
        calls.push({ op: 'pickDownloadDir' });
        return { ok: true, settings: { ...settings } };
      },
      controlDownload: async (id, action) => {
        calls.push({ op: 'controlDownload', id, action });
        return { ok: true, items: currentItems.slice(), settings: { ...settings } };
      },
      openDownloadFile: async id => {
        calls.push({ op: 'openDownloadFile', id });
        return options.openFileResult || { ok: true };
      },
      showDownloadInFolder: async id => {
        calls.push({ op: 'showDownloadInFolder', id });
        return options.showFolderResult || { ok: true };
      },
      openDownloadFolder: async () => {
        calls.push({ op: 'openDownloadFolder' });
        return options.openFolderResult || { ok: true };
      },
      onDownloadsState: cb => {
        downloadsCb = cb;
        return () => { downloadsCb = null; };
      },
    },
  };

  w.eval(fs.readFileSync(path.join(__dirname, '../renderer/browser-downloads.js'), 'utf8'));
  w.BrowserDownloads.init({
    onBeforeOpen: () => { calls.push({ op: 'hook', name: 'beforeOpen' }); options.onBeforeOpen && options.onBeforeOpen(); },
    onVisibilityChange: () => { calls.push({ op: 'hook', name: 'visibility' }); options.onVisibilityChange && options.onVisibilityChange(); },
  });

  return {
    w, d, calls,
    push(payload) {
      if (Array.isArray(payload && payload.items)) currentItems = payload.items.slice();
      if (downloadsCb) downloadsCb(payload);
    },
    items,
    settings,
    setItems,
    q: sel => d.querySelector(sel),
    qa: sel => Array.from(d.querySelectorAll(sel)),
    close() { w.BrowserDownloads.__test._resetForTest(); w.close(); },
  };
}

let passed = 0;
function assertOk(name, fn) {
  fn();
  passed++;
  console.log('ok ' + name);
}
async function testDom(name, fn, options) {
  const f = fixture(options);
  try {
    await tick(); // 让 init() 的首次 refresh 落在用例操作之前
    await fn(f);
    passed++;
    console.log('ok ' + name);
  } finally {
    f.close();
  }
}

(async () => {
  await testDom('顶栏：无任务隐藏圆环，有任务更新 dashoffset 与 title，完成触发脉冲', async f => {
    const btn = f.q('#bw-downloads-btn');
    const fill = f.q('#bw-dl-ring-fill');
    await tick(); // 等 init() 里异步 refresh() 落地
    assert.equal(btn.classList.contains('is-active'), false);
    assert.equal(Number(fill.style.strokeDashoffset), 62.83);

    f.push({
      items: [
        { id: 'a', filename: 'a.zip', status: 'progressing', totalBytes: 1000, receivedBytes: 250, speedBps: 1024 * 512, etaSec: 2 },
        { id: 'b', filename: 'b.zip', status: 'progressing', totalBytes: 1000, receivedBytes: 750, speedBps: 1024 * 512, etaSec: 1 },
      ],
      settings: { dir: 'C:\\d', askEveryTime: false },
    });
    assert.equal(btn.classList.contains('is-active'), true);
    // 合计 1000/2000 = 50%
    const off = Number(fill.style.strokeDashoffset);
    assert.ok(Math.abs(off - 62.83 * 0.5) < 0.05, '环形偏移应为半周长，实际 ' + off);
    assert.match(btn.title, /下载中 \(2\) · 50% · .*\/s/);

    // 有总大小未知的任务时走不确定动画
    f.push({ items: [{ id: 'u', filename: 'u.bin', status: 'progressing', totalBytes: 0, receivedBytes: 100, speedBps: 0 }] });
    assert.equal(btn.classList.contains('is-indeterminate'), true);
    assert.equal(btn.title, '下载中 (1)');

    // 仅剩已完成时，带 justCompletedId 触发脉冲且无成功 toast
    const before = f.calls.filter(c => c.op === 'toast').length;
    f.push({ items: [{ id: 'u', filename: 'u.bin', status: 'completed', totalBytes: 10, receivedBytes: 10 }], justCompletedId: 'u' });
    assert.equal(btn.classList.contains('is-active'), false);
    assert.equal(btn.classList.contains('is-pulse'), true);
    assert.equal(f.calls.filter(c => c.op === 'toast').length, before, '完成不应弹成功 Toast');
  });

  await testDom('筛选：全部/进行中切换只影响列表展示', async f => {
    f.push({
      items: [
        { id: 'p', filename: 'p.bin', status: 'progressing', receivedBytes: 10, totalBytes: 100 },
        { id: 'c', filename: 'c.bin', status: 'completed', receivedBytes: 5, totalBytes: 5 },
      ],
    });
    assert.equal(f.qa('#bw-dl-list .dl-item').length, 2);
    f.q('#bw-dl-filter-active').click();
    assert.equal(f.qa('#bw-dl-list .dl-item').length, 1);
    assert.equal(f.q('#bw-dl-list .dl-item').dataset.id, 'p');
    f.q('#bw-dl-filter-all').click();
    assert.equal(f.qa('#bw-dl-list .dl-item').length, 2);
  });

  await testDom('动作按钮调用 controlDownload：暂停/继续/取消/重试/清空已完成', async f => {
    f.push({
      items: [
        { id: 'p', filename: 'p.bin', status: 'progressing', receivedBytes: 10, totalBytes: 100 },
        { id: 'f', filename: 'f.bin', status: 'failed', error: '网络错误', receivedBytes: 0, totalBytes: 0 },
      ],
    });
    f.q('.dl-item[data-id="p"] [data-action="pause"]').click();
    assert.equal(f.calls.at(-1).op, 'controlDownload');
    assert.deepEqual([f.calls.at(-1).id, f.calls.at(-1).action], ['p', 'pause']);

    f.push({ items: [{ id: 'p', filename: 'p.bin', status: 'paused', receivedBytes: 10, totalBytes: 100 }] });
    f.q('.dl-item[data-id="p"] [data-action="resume"]').click();
    assert.equal(f.calls.at(-1).action, 'resume');

    f.push({ items: [{ id: 'p', filename: 'p.bin', status: 'paused', receivedBytes: 10, totalBytes: 100 }] });
    f.q('.dl-item[data-id="p"] [data-action="cancel"]').click();
    assert.equal(f.calls.at(-1).action, 'cancel');

    f.push({ items: [{ id: 'f', filename: 'f.bin', status: 'failed', error: '网络错误' }] });
    assert.match(f.q('.dl-item[data-id="f"] .dl-meta').textContent, /网络错误/);
    f.q('.dl-item[data-id="f"] [data-action="retry"]').click();
    assert.deepEqual([f.calls.at(-1).id, f.calls.at(-1).action], ['f', 'retry']);

    f.q('#bw-dl-clear-done').click();
    assert.equal(f.calls.at(-1).action, 'clear-done');
  });

  await testDom('齿轮展开设置并保存目录与每次询问开关', async f => {
    const gear = f.q('#bw-dl-toggle-settings');
    const settingsEl = f.q('#bw-dl-settings');
    assert.equal(settingsEl.hidden, true);
    gear.click();
    assert.equal(settingsEl.hidden, false);
    assert.equal(gear.getAttribute('aria-expanded'), 'true');

    f.q('#bw-dl-pick-dir').click();
    await tick();
    assert.equal(f.q('#bw-dl-dir-path').textContent, 'D:\\Downloads2');

    const chk = f.q('#bw-dl-ask-check');
    chk.checked = true;
    chk.dispatchEvent(new f.w.Event('change'));
    await tick();
    const call = f.calls.filter(c => c.op === 'saveDownloadSettings').at(-1);
    assert.equal(call.patch.askEveryTime, true);

    f.q('#bw-dl-open-folder').click();
    await tick();
    assert.equal(f.calls.filter(c => c.op === 'openDownloadFolder').length, 1);
  });

  await testDom('PDF 已完成在阅读空间打开（完整断言）', async f => {
    f.push({
      items: [{ id: 'pdf1', filename: '书.pdf', status: 'completed', savePath: 'D:\\books\\书.pdf', totalBytes: 2048, receivedBytes: 2048 }],
    });
    const btn = f.q('.dl-item[data-id="pdf1"] [data-action="open-reader"]');
    assert.ok(btn, '应渲染阅读空间按钮');
    btn.click();
    await tick(); await tick();
    const ops = f.calls.map(c => c.op);
    assert.ok(ops.includes('pauseMedia'), '应先暂停浏览器媒体');
    assert.ok(ops.includes('ReadingSpace.openBook'), '应调用 ReadingSpace.openBook');
    const pauseIdx = ops.indexOf('pauseMedia');
    const openIdx = ops.indexOf('ReadingSpace.openBook');
    assert.ok(pauseIdx < openIdx, '暂停媒体必须早于打开书籍');
    assert.equal(f.calls.find(c => c.op === 'ReadingSpace.openBook').path, 'D:\\books\\书.pdf');
    assert.equal(ops.includes('Viewer.openFile'), false, '有书库时不应回退到 Viewer');
  }, { spaceMode: 'browser', bookshelfRoot: 'D:\\books', readerRoot: 'D:\\books' });

  await testDom('PDF 无书库时回退到 Viewer.openFile', async f => {
    f.push({
      items: [{ id: 'pdf2', filename: '无库.pdf', status: 'completed', savePath: 'D:\\tmp\\无库.pdf', totalBytes: 1, receivedBytes: 1 }],
    });
    f.q('.dl-item[data-id="pdf2"] [data-action="open-reader"]').click();
    await tick(); await tick();
    const vf = f.calls.find(c => c.op === 'Viewer.openFile');
    assert.ok(vf, '无书库应回退 Viewer.openFile');
    assert.equal(vf.path, 'D:\\tmp\\无库.pdf');
    assert.equal(vf.opts.reveal, false);
  }, { spaceMode: 'browser', bookshelfRoot: '', readerRoot: '' });

  await testDom('MD 已完成在 KiraKira 中打开：先切 dev 再 Viewer.openFile', async f => {
    f.push({
      items: [{ id: 'md1', filename: '笔记.md', status: 'completed', savePath: 'D:\\doc\\笔记.md', totalBytes: 100, receivedBytes: 100 }],
    });
    const btn = f.q('.dl-item[data-id="md1"] [data-action="open-kirakira"]');
    assert.ok(btn, '应渲染 KiraKira 打开按钮');
    btn.click();
    await tick(); await tick();
    const sw = f.calls.find(c => c.op === 'switchSpace');
    assert.ok(sw && sw.space === 'dev', '应切换到 dev 空间');
    const vf = f.calls.find(c => c.op === 'Viewer.openFile');
    assert.ok(vf && vf.path === 'D:\\doc\\笔记.md' && vf.opts.reveal === false);
    assert.ok(f.calls.indexOf(sw) < f.calls.indexOf(vf), '切空间必须早于打开文件');
  }, { spaceMode: 'browser' });

  await testDom('已完成通用操作：打开文件/在文件夹中显示/从记录中移除', async f => {
    f.push({
      items: [{ id: 'x', filename: 'x.txt', status: 'completed', savePath: 'D:\\x.txt', totalBytes: 10, receivedBytes: 10 }],
    });
    f.q('.dl-item[data-id="x"] [data-action="open-file"]').click();
    await tick();
    assert.ok(f.calls.some(c => c.op === 'openDownloadFile' && c.id === 'x'));
    f.q('.dl-item[data-id="x"] [data-action="show-folder"]').click();
    await tick();
    assert.ok(f.calls.some(c => c.op === 'showDownloadInFolder' && c.id === 'x'));
    f.q('.dl-item[data-id="x"] [data-action="remove"]').click();
    await tick();
    const last = f.calls.at(-1);
    assert.equal(last.action, 'remove');
  });

  await testDom('fileMissing 项：加 is-missing、隐藏打开/联动按钮，仅保留重新下载与移除', async f => {
    f.push({
      items: [{ id: 'miss', filename: '删了.pdf', status: 'completed', savePath: 'D:\\删了.pdf', fileMissing: true, totalBytes: 5, receivedBytes: 5 }],
    });
    const row = f.q('.dl-item[data-id="miss"]');
    assert.ok(row.classList.contains('is-missing'));
    assert.match(row.querySelector('.dl-meta').textContent, /文件已移除/);
    assert.equal(row.querySelector('[data-action="open-file"]'), null);
    assert.equal(row.querySelector('[data-action="show-folder"]'), null);
    assert.equal(row.querySelector('[data-action="open-reader"]'), null);
    assert.ok(row.querySelector('[data-action="retry"]'));
    assert.ok(row.querySelector('[data-action="remove"]'));
  });

  await testDom('openDownloadFile 返回 fileMissing 时提示并同步为缺失态', async f => {
    f.push({
      items: [{ id: 'mf', filename: 'a.txt', status: 'completed', savePath: 'D:\\a.txt', totalBytes: 1, receivedBytes: 1 }],
    });
    f.q('.dl-item[data-id="mf"] [data-action="open-file"]').click();
    await tick(); await tick();
    assert.ok(f.calls.some(c => c.op === 'toast' && c.type === 'err'));
    const row = f.q('.dl-item[data-id="mf"]');
    assert.ok(row.classList.contains('is-missing'), '返回 fileMissing 后行应变为缺失态');
  }, { openFileResult: { ok: false, fileMissing: true } });

  await testDom('底栏只保留打开下载文件夹按钮，不包含右下角路径文字', async f => {
    f.push({
      items: [],
      settings: { dir: 'C:\\Users\\me\\Downloads', askEveryTime: false },
    });
    const foot = f.q('.bw-dl-panel .dl-foot');
    assert.ok(foot, '应有 .dl-foot');
    const buttons = foot.querySelectorAll('button');
    assert.equal(buttons.length, 1, '底栏只能有一个按钮（打开下载文件夹）');
    assert.equal(buttons[0].id, 'bw-dl-open-folder');
    assert.match(buttons[0].title, /C:\\Users\\me\\Downloads/);
    // 底栏除该按钮外不应出现路径文本
    const textWithoutBtn = foot.textContent.replace(buttons[0].textContent, '').trim();
    assert.equal(textWithoutBtn, '', '底栏不得渲染路径文字（应仅存在于 title）');
    assert.equal(foot.querySelector('.dl-foot-path'), null);
  });

  await testDom('弹层生命周期：open 调 onBeforeOpen 与 onVisibilityChange，Escape/外部点击关闭', async f => {
    const panel = f.q('#bw-downloads-panel');
    const btn = f.q('#bw-downloads-btn');
    assert.equal(panel.hidden, true);
    btn.click();
    await tick();
    assert.equal(panel.hidden, false);
    assert.equal(btn.getAttribute('aria-expanded'), 'true');
    assert.ok(f.calls.some(c => c.op === 'hook' && c.name === 'beforeOpen'));
    assert.ok(f.calls.some(c => c.op === 'hook' && c.name === 'visibility'));

    f.w.BrowserDownloads.close(true);
    assert.equal(panel.hidden, true);
    assert.equal(btn.getAttribute('aria-expanded'), 'false');

    btn.click();
    await tick();
    f.d.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(panel.hidden, true, 'Escape 应关闭弹层');

    btn.click();
    await tick();
    f.d.body.dispatchEvent(new f.w.MouseEvent('pointerdown', { bubbles: true }));
    assert.equal(panel.hidden, true, '点击外部应关闭弹层');
  }, {
    onBeforeOpen: () => {},
    onVisibilityChange: () => {},
  });

  assertOk('browser.js 浮层选择器与互斥接入断言', () => {
    const js = fs.readFileSync(path.join(__dirname, '../renderer/browser.js'), 'utf8');
    // 右侧推挤式停靠面板：不摘除原生 WebContentsView，绝不进入 OVERLAY_SELECTORS / GEOM_OVERLAY_SELECTORS
    const overlayBlock = js.slice(js.indexOf('const OVERLAY_SELECTORS = ['), js.indexOf('function isOverlayEffectivelyHidden'));
    const matches = overlayBlock.match(/'#bw-downloads-panel:not\(\[hidden\]\)'/g) || [];
    assert.equal(matches.length, 0, 'OVERLAY_SELECTORS 与 GEOM_OVERLAY_SELECTORS 都不应包含下载面板选择器');
    for (const sel of ['#bw-proxy-settings', '#bw-bili-purify-panel', '#bw-downloads-panel']) {
      assert.ok(!overlayBlock.includes(sel), sel + ' 不应出现在浮层摘除选择器中');
      assert.ok(!js.includes(`observeOverlayAttr(document.getElementById('${sel.slice(1)}')`), sel + ' 不应再被 observeOverlayAttr 监听');
    }
    assert.match(js, /function syncDrawerBounds\(\) \{/);
    assert.match(js, /onVisibilityChange: \(\) => syncDrawerBounds\(\),/);
    assert.match(js, /onBeforeOpen: \(\) => \{ setFavsPanelOpen\(false, \{ sync: false \}\);/);
    assert.match(js, /window\.BrowserDownloads\?\.init\?\.\(\{/);
    assert.match(js, /closeDownloadsPanel\(\)/);
    // 互斥点：代理设置打开、净化面板打开、地址栏下拉渲染
    assert.match(js, /closeBiliPurifyPanel\(\);\s*\n\s*closeDownloadsPanel\(\);\s*\n\s*proxyForm\.hidden = false;/);
    assert.match(js, /closeProxySettings\(\);\s*\n\s*closeDownloadsPanel\(\);\s*\n\s*biliPurifyForm\.hidden = false;/);
    assert.match(js, /function renderDd\(q\) \{[\s\S]*?closeDownloadsPanel\(\);/);
  });

  assertOk('index.html 下载按钮与脚本挂载顺序断言', () => {
    const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
    assert.match(html, /id="bw-favs-btn"[\s\S]*?id="bw-downloads-btn"[\s\S]*?id="bw-bili-purify"/);
    assert.match(html, /id="bw-downloads-panel"[\s\S]*?hidden/);
    const bodyStart = html.indexOf('<div class="browser-body">');
    const dlIdx = html.indexOf('id="bw-downloads-panel"');
    assert.ok(bodyStart > 0 && dlIdx > bodyStart, '#bw-downloads-panel 必须位于 .browser-body 内（右侧推挤停靠）');
    assert.match(html, /id="bw-dl-close"[^>]*title="关闭下载面板"/);
    const dlScript = html.indexOf('src="browser-downloads.js"');
    const browserScript = html.indexOf('src="browser.js"');
    assert.ok(dlScript > 0 && browserScript > dlScript, 'browser-downloads.js 必须在 browser.js 之前加载');
  });

  assertOk('styles.css 包含下载面板 hidden 规则与底栏样式', () => {
    const css = fs.readFileSync(path.join(__dirname, '../renderer/styles.css'), 'utf8');
    assert.match(css, /\.bw-dl-panel\[hidden\], \.dl-settings\[hidden\] \{ display: none; \}/);
    assert.match(css, /\.bw-dl-panel \{/);
    assert.match(css, /\.bw-dl-ring-fill/);
  });

  console.log(`\n通过 ${passed} 项浏览器下载管理器前端断言`);
})().catch(e => { console.error(e); process.exitCode = 1; });
