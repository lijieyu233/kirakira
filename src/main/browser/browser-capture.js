const fs = require('fs'), path = require('path'), { randomUUID, createHash } = require('crypto');
const { pageOperation } = require('../ai/ai-browser-page');
const fail = (code, message) => Object.assign(Error(message), { code });

async function capture(wc, options, { directory, verify, timeoutMs = 5000 }) {
  const annotate = !!options?.annotate;
  const hasRect = ['x', 'y', 'width', 'height'].every(k => Object.hasOwn(options || {}, k));
  const region = hasRect ? { x: options.x, y: options.y, width: options.width, height: options.height } : {};
  let timer;
  const bounded = task => Promise.race([task, new Promise((_, reject) => {
    timer = setTimeout(() => reject(fail('BROWSER_TIMEOUT', '截图超时，未保存截图')), timeoutMs);
  })]).finally(() => clearTimeout(timer));

  verify();
  const viewport = await bounded(wc.executeJavaScriptInIsolatedWorld(999, [{ code: '({width:innerWidth,height:innerHeight})' }]));
  verify();
  const rect = hasRect ? region : { x: 0, y: 0, width: viewport.width, height: viewport.height };
  if (rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1 || rect.x + rect.width > viewport.width || rect.y + rect.height > viewport.height || rect.width * rect.height > 16 * 1024 * 1024) {
    throw fail('INVALID_TOOL_ARGS', '截图区域必须位于当前网页视口内，最多1600万像素');
  }

  let ann = null;
  let shot;
  try {
    if (annotate) {
      ann = await bounded(wc.executeJavaScriptInIsolatedWorld(999, [{
        code: '(' + pageOperation.toString() + ')("annotate",' + JSON.stringify({ newSnapshot: randomUUID() }) + ')',
      }]));
      verify();
    }
    shot = await bounded(wc.capturePage(rect, { stayHidden: true, stayAwake: true }));
    verify();
  } finally {
    if (annotate) {
      try {
        if (wc && (typeof wc.isDestroyed !== 'function' || !wc.isDestroyed())) {
          await Promise.race([
            wc.executeJavaScriptInIsolatedWorld(999, [{
              code: '(' + pageOperation.toString() + ')("clear_annotate",{})',
            }]).catch(() => {}),
            new Promise(resolve => setTimeout(resolve, 400)),
          ]);
        }
      } catch {}
    }
  }

  if (shot.isEmpty()) throw fail('BROWSER_CAPTURE_EMPTY', '网页尚无可截取画面，请等待页面显示');
  const bytes = shot.toPNG();
  if (!bytes.length || bytes.length > 16 * 1024 * 1024) throw fail('BROWSER_CAPTURE_LIMIT', '截图超过16MiB限制');
  // 只创建随机命名的新文件，不接受网页或模型提供的路径，也不覆盖旧文件。
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'browser-' + randomUUID() + '.png');
  verify();
  fs.writeFileSync(file, bytes, { flag: 'wx' });

  const result = {
    ok: true,
    committed: true,
    path: file,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    ...shot.getSize(),
    region: rect,
    note: '已保存网页截图；未截取IDE或桌面。',
  };
  if (annotate && ann?.ok) {
    result.annotated = true;
    result.snapshot = ann.snapshot;
    result.annotations = ann.annotations || [];
    result.elements = ann.elements || [];
    result.note = '已保存带 [e1][e2] 元素标注的网页截图；可使用返回的 snapshot 与元素 ID 直接操作。';
  }
  return result;
}

module.exports = { capture };
