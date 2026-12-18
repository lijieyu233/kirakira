// 内置浏览器下载管理服务（主进程）：接管 BROWSER_PARTITION 的 will-download，
// 统一处理保存路径、历史记录、进度广播与文件操作。
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_ITEMS = 200;
const MAX_FILENAME = 120;
const SPEED_SAMPLE_MS = 200;
const BROADCAST_THROTTLE_MS = 250;
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
const VALID_STATUS = new Set(['progressing', 'paused', 'completed', 'failed', 'cancelled']);
const ACTIONS = new Set(['pause', 'resume', 'cancel', 'retry', 'remove', 'clear-done']);
const RETRY_PROTOCOLS = new Set(['http:', 'https:', 'file:']);

function clampNumber(value) {
  const n = Number(value);
  // 防止 Electron 返回 NaN / Infinity 污染持久化 JSON（stringify 后会变 null）
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function safeFilename(raw) {
  // 先统一成 / 再 basename：Windows 下 item.getFilename() 可能自带路径，直接 basename 会保留盘符片段
  let name = path.basename(String(raw ?? '').replace(/\\/g, '/'))
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();
  if (!name || name === '.' || name === '..') name = 'download';

  let ext = path.extname(name);
  let base = name.slice(0, name.length - ext.length);
  if (!base) {
    base = name;
    ext = '';
  }
  // Windows 保留设备名即使带扩展名也写不进去（CON.txt 同样被拒）
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) base = 'file-' + base;
  // 超长文件名保留扩展名，避免目录很深时整条路径超过 Windows 260 字符上限
  if (base.length + ext.length > MAX_FILENAME) {
    if (ext.length > 24) ext = ext.slice(0, 24);
    base = base.slice(0, Math.max(1, MAX_FILENAME - ext.length));
  }
  const out = base + ext;
  return !out || out === '.' || out === '..' ? 'download' : out;
}

function createService({
  dataFile,
  defaultDir,
  getWindow,
  getWebContents,
  getSession,
  openPath,
  showItemInFolder,
  showOpenDialog,
  isIgnored,
} = {}) {
  const boundSessions = new WeakSet();
  const active = new Map(); // recId -> Electron DownloadItem（仅在本次进程存活期间有效）
  const samples = new Map(); // recId -> 速度采样与节流定时器
  let items = [];
  const settings = { dir: '', askEveryTime: false };

  const resolveFile = () => {
    const file = typeof dataFile === 'function' ? dataFile() : dataFile;
    return file ? path.resolve(String(file)) : '';
  };
  const resolveDefaultDir = () => {
    const dir = typeof defaultDir === 'function' ? defaultDir() : defaultDir;
    return dir ? String(dir) : '';
  };
  const currentDir = () => settings.dir || resolveDefaultDir() || process.cwd();

  function normalizeItem(raw) {
    const status = VALID_STATUS.has(raw.status) ? raw.status : 'failed';
    return {
      id: String(raw.id),
      filename: typeof raw.filename === 'string' && raw.filename ? raw.filename : 'download',
      url: typeof raw.url === 'string' ? raw.url : '',
      savePath: typeof raw.savePath === 'string' ? raw.savePath : '',
      totalBytes: clampNumber(raw.totalBytes),
      receivedBytes: clampNumber(raw.receivedBytes),
      speedBps: 0,
      etaSec: null,
      status,
      error: typeof raw.error === 'string' && raw.error ? raw.error : null,
      fileMissing: raw.fileMissing === true,
      createdAt: clampNumber(raw.createdAt) || Date.now(),
      completedAt: Number.isFinite(raw.completedAt) ? raw.completedAt : null,
      mimeType: typeof raw.mimeType === 'string' ? raw.mimeType : '',
    };
  }

  function load() {
    const file = resolveFile();
    let saved = null;
    if (file) {
      try {
        saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        saved = null;
      }
    }
    const fallbackDir = resolveDefaultDir() || (file ? path.dirname(file) : '') || process.cwd();
    settings.dir = typeof saved?.settings?.dir === 'string' && saved.settings.dir.trim()
      ? saved.settings.dir.trim()
      : fallbackDir;
    settings.askEveryTime = saved?.settings?.askEveryTime === true;

    const rawItems = Array.isArray(saved?.items) ? saved.items : [];
    let migrated = false;
    const loaded = [];
    for (const entry of rawItems) {
      if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string') continue;
      const rec = normalizeItem(entry);
      // 上次进程没收到 done 事件的在途任务已不可能继续，归并为失败并标注原因
      if (rec.status === 'progressing' || rec.status === 'paused') {
        rec.status = 'failed';
        rec.error = '应用已重启';
        rec.speedBps = 0;
        rec.etaSec = null;
        migrated = true;
      }
      loaded.push(rec);
    }
    items = loaded
      .map((rec, index) => ({ rec, index }))
      .sort((a, b) => (b.rec.createdAt - a.rec.createdAt) || (a.index - b.index))
      .slice(0, MAX_ITEMS)
      .map(entry => entry.rec);
    if (migrated) persist();
  }

  function persist() {
    const file = resolveFile();
    if (!file) return;
    const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const payload = JSON.stringify({
        version: 1,
        settings: { dir: settings.dir, askEveryTime: settings.askEveryTime },
        items: items.slice(0, MAX_ITEMS),
      });
      fs.writeFileSync(tmp, payload, 'utf8');
      fs.renameSync(tmp, file);
    } catch {
      try { fs.unlinkSync(tmp); } catch {}
    }
  }

  function snapshotItems() {
    return items.map(rec => ({
      id: rec.id,
      filename: rec.filename,
      url: rec.url,
      savePath: rec.savePath,
      totalBytes: rec.totalBytes,
      receivedBytes: rec.receivedBytes,
      speedBps: rec.speedBps,
      etaSec: rec.etaSec,
      status: rec.status,
      error: rec.error ?? null,
      // 仅完成项按磁盘实时存在性计算；其它状态没有“文件被移除”的语义
      fileMissing: rec.status === 'completed' ? !(rec.savePath && fs.existsSync(rec.savePath)) : false,
      createdAt: rec.createdAt,
      completedAt: rec.completedAt ?? null,
      mimeType: rec.mimeType || '',
    }));
  }

  function statePayload(extra) {
    return { items: snapshotItems(), settings: { ...settings }, ...(extra || {}) };
  }

  function push(extra) {
    let wc = null;
    try {
      wc = getWindow?.()?.webContents || null;
      if (wc && typeof wc.isDestroyed === 'function' && wc.isDestroyed()) wc = null;
    } catch {
      wc = null;
    }
    if (!wc || typeof wc.send !== 'function') return;
    try {
      wc.send('browser:downloads-state', statePayload(extra));
    } catch {}
  }

  function targetTaken(target) {
    if (fs.existsSync(target)) return true;
    const key = path.resolve(target).toLowerCase();
    for (const rec of items) {
      if ((rec.status === 'progressing' || rec.status === 'paused') && rec.savePath
        && path.resolve(rec.savePath).toLowerCase() === key) return true;
    }
    return false;
  }

  function uniqueTarget(dir, name) {
    const direct = path.join(dir, name);
    if (!targetTaken(direct)) return direct;
    const ext = path.extname(name);
    const base = name.slice(0, name.length - ext.length);
    for (let i = 1; i < 10000; i++) {
      const candidate = path.join(dir, `${base} (${i})${ext}`);
      if (!targetTaken(candidate)) return candidate;
    }
    return path.join(dir, `${base} (${Date.now()})${ext}`);
  }

  function clearSample(id) {
    const sample = samples.get(id);
    if (sample?.timer) clearTimeout(sample.timer);
    samples.delete(id);
  }

  function updateFromItem(rec, item, state) {
    const chosen = typeof item.getSavePath === 'function' ? item.getSavePath() : '';
    if (chosen && chosen !== rec.savePath) {
      // 询问保存模式下用户在另存为对话框里改了路径/文件名，updated/done 时同步回写
      rec.savePath = chosen;
      const base = path.basename(chosen);
      if (base) rec.filename = base;
      persist();
    }

    const now = Date.now();
    const received = clampNumber(item.getReceivedBytes?.());
    const total = clampNumber(item.getTotalBytes?.());
    if (received > 0 || rec.receivedBytes === 0) rec.receivedBytes = received;
    if (total > 0) rec.totalBytes = total;

    let sample = samples.get(rec.id);
    if (!sample) {
      sample = { t: now, bytes: rec.receivedBytes, speed: 0, lastState: null, timer: null };
      samples.set(rec.id, sample);
    }

    const prevStatus = rec.status;
    if (!TERMINAL.has(rec.status)) {
      const paused = typeof item.isPaused === 'function' ? !!item.isPaused() : state === 'paused';
      rec.status = paused ? 'paused' : 'progressing';
    }

    if (rec.status === 'paused' || rec.status === 'completed' || rec.status === 'cancelled' || rec.status === 'failed') {
      rec.speedBps = 0;
      rec.etaSec = null;
      sample.speed = 0;
      sample.t = now;
      sample.bytes = rec.receivedBytes;
    } else {
      const dt = now - sample.t;
      if (dt >= SPEED_SAMPLE_MS) {
        const instant = Math.max(0, ((received - sample.bytes) / dt) * 1000);
        // 指数平滑：瞬时字节差抖动很大（尤其大文件分块到达不匀），直接展示会跳得看不清
        sample.speed = sample.speed > 0 ? sample.speed * 0.6 + instant * 0.4 : instant;
        sample.t = now;
        sample.bytes = received;
        rec.speedBps = Math.round(sample.speed);
        if (rec.totalBytes > rec.receivedBytes && rec.speedBps > 0) {
          rec.etaSec = Math.max(1, Math.ceil((rec.totalBytes - rec.receivedBytes) / rec.speedBps));
        } else {
          rec.etaSec = null;
        }
      }
    }

    const stateKey = `${state || (rec.status === 'paused' ? 'paused' : 'progressing')}:${rec.status}`;
    const statusChanged = rec.status !== prevStatus;
    if (stateKey !== sample.lastState) {
      sample.lastState = stateKey;
      if (sample.timer) {
        clearTimeout(sample.timer);
        sample.timer = null;
      }
      if (statusChanged) persist();
      push();
      return;
    }
    if (!sample.timer) {
      // 进度事件频率可达每秒数十次，节流到 ~250ms 减少 IPC 与渲染层重绘压力
      sample.timer = setTimeout(() => {
        sample.timer = null;
        if (!active.has(rec.id)) return;
        push();
      }, BROADCAST_THROTTLE_MS);
      sample.timer.unref?.();
    }
  }

  function bindItemHandlers(rec, item) {
    item.on('updated', (_event, state) => {
      if (!active.has(rec.id)) return;
      try { updateFromItem(rec, item, state); } catch {}
    });
    item.once('done', (_event, state) => {
      clearSample(rec.id);
      active.delete(rec.id);
      const index = items.indexOf(rec);
      if (index < 0) return; // 已被 remove/clear 的旧记录不再回写
      try {
        if (state === 'completed') {
          const chosen = typeof item.getSavePath === 'function' ? item.getSavePath() : '';
          if (chosen) {
            rec.savePath = chosen;
            const base = path.basename(chosen);
            if (base) rec.filename = base;
          }
          const received = clampNumber(item.getReceivedBytes?.());
          const total = clampNumber(item.getTotalBytes?.());
          rec.receivedBytes = received || rec.receivedBytes;
          if (total > 0) rec.totalBytes = total;
          rec.completedAt = Date.now();
          rec.status = 'completed';
          rec.speedBps = 0;
          rec.etaSec = null;
          rec.error = null;
          rec.fileMissing = false;
          persist();
          push({ justCompletedId: rec.id });
        } else {
          rec.status = state === 'cancelled' || rec.status === 'cancelled' ? 'cancelled' : 'failed';
          if (rec.status === 'failed') rec.error = '下载中断';
          rec.speedBps = 0;
          rec.etaSec = null;
          persist();
          push();
        }
      } catch {}
    });
  }

  function handleWillDownload(event, item, source) {
    if (!item) return;
    if (event?.defaultPrevented) return;
    const preset = typeof item.getSavePath === 'function' ? item.getSavePath() : '';
    if (preset) return;
    // AI 自动化下载由 browser-interactions 自己接管保存路径，这里必须让路
    if (isIgnored?.(source, item)) return;

    const dir = currentDir();
    const safeName = safeFilename(typeof item.getFilename === 'function' ? item.getFilename() : 'download');
    const rec = {
      id: 'dl-' + randomUUID(),
      filename: safeName,
      url: typeof item.getURL === 'function' ? (item.getURL() || '') : '',
      savePath: '',
      totalBytes: clampNumber(item.getTotalBytes?.()),
      receivedBytes: 0,
      speedBps: 0,
      etaSec: null,
      status: 'progressing',
      error: null,
      fileMissing: false,
      createdAt: Date.now(),
      completedAt: null,
      mimeType: typeof item.getMimeType === 'function' ? (item.getMimeType() || '') : '',
    };

    if (settings.askEveryTime) {
      // will-download 回调内不能 await 弹窗：Electron 会当作未处理而自动取消下载；
      // 同步下发 setSaveDialogOptions 由 Chromium 弹原生另存为对话框
      rec.savePath = path.join(dir, safeName);
      try { item.setSaveDialogOptions?.({ defaultPath: rec.savePath }); } catch {}
    } else {
      try { fs.mkdirSync(dir, { recursive: true }); } catch {}
      try {
        const target = uniqueTarget(dir, safeName);
        rec.savePath = target;
        rec.filename = path.basename(target);
        item.setSavePath?.(target);
      } catch (error) {
        // 未成功 setSavePath 时 Chromium 会回退成询问保存框；先拦截，保持“静默保存”模式不弹窗
        rec.status = 'failed';
        rec.error = '无法确定保存路径：' + String(error?.message || error);
        try { event?.preventDefault?.(); } catch {}
        try { item.cancel?.(); } catch {}
      }
    }

    items.unshift(rec);
    if (items.length > MAX_ITEMS) items = items.slice(0, MAX_ITEMS);
    if (!TERMINAL.has(rec.status)) {
      active.set(rec.id, item);
      samples.set(rec.id, { t: Date.now(), bytes: 0, speed: 0, lastState: null, timer: null });
      bindItemHandlers(rec, item);
    }
    persist();
    push();
  }

  function bindSession(ses) {
    if (!ses || typeof ses.on !== 'function' || boundSessions.has(ses)) return;
    boundSessions.add(ses);
    // 监听器内任何异常都不能冒泡回 Chromium 下载管线，否则会连带取消正常下载
    ses.on('will-download', (event, item, source) => {
      try { handleWillDownload(event, item, source); } catch {}
    });
  }

  function list() {
    return { ok: true, items: snapshotItems(), settings: { ...settings } };
  }

  function control(id, action) {
    if (!ACTIONS.has(action)) return { ok: false, error: '不支持的下载操作' };

    if (action === 'clear-done') {
      items = items.filter(rec => !TERMINAL.has(rec.status));
      persist();
      push();
      return { ok: true, items: snapshotItems(), settings: { ...settings } };
    }

    const rec = items.find(r => r.id === id);
    if (!rec) return { ok: false, error: '下载任务不存在' };
    const item = active.get(id);

    if (action === 'pause') {
      if (!item || typeof item.pause !== 'function' || TERMINAL.has(rec.status)) {
        return { ok: false, error: '当前任务无法暂停' };
      }
      try { item.pause(); } catch (error) {
        return { ok: false, error: String(error?.message || error) };
      }
      rec.status = 'paused';
      rec.speedBps = 0;
      rec.etaSec = null;
      persist();
      push();
      return { ok: true, items: snapshotItems(), settings: { ...settings } };
    }

    if (action === 'resume') {
      let canResume = false;
      if (item) {
        if (typeof item.canResume === 'function') canResume = !!item.canResume();
        else canResume = rec.status === 'paused';
      }
      if (!item || !canResume) return { ok: false, error: '当前任务不支持恢复，请重试' };
      try { item.resume(); } catch {
        return { ok: false, error: '当前任务不支持恢复，请重试' };
      }
      rec.status = 'progressing';
      rec.error = null;
      const sample = samples.get(id);
      if (sample) {
        sample.t = Date.now();
        sample.bytes = rec.receivedBytes;
        sample.speed = 0;
        sample.lastState = null;
      }
      persist();
      push();
      return { ok: true, items: snapshotItems(), settings: { ...settings } };
    }

    if (action === 'cancel') {
      if (item && typeof item.cancel === 'function') {
        try { item.cancel(); } catch {}
      }
      if (item || rec.status === 'progressing' || rec.status === 'paused') {
        rec.status = 'cancelled';
        rec.speedBps = 0;
        rec.etaSec = null;
        clearSample(id);
        persist();
        push();
      }
      return { ok: true, items: snapshotItems(), settings: { ...settings } };
    }

    if (action === 'remove') {
      if (item && typeof item.cancel === 'function') {
        try { item.cancel(); } catch {}
      }
      clearSample(id);
      active.delete(id);
      items = items.filter(r => r.id !== id);
      persist();
      push();
      return { ok: true, items: snapshotItems(), settings: { ...settings } };
    }

    if (action === 'retry') {
      if (item || rec.status === 'progressing' || rec.status === 'paused') {
        return { ok: false, error: '该任务仍在进行中' };
      }
      let parsed = null;
      try { parsed = new URL(rec.url); } catch {}
      if (!parsed || !RETRY_PROTOCOLS.has(parsed.protocol)) {
        return { ok: false, error: '该下载地址不支持重试' };
      }
      let trigger = null;
      try {
        const wc = getWebContents?.();
        if (wc && typeof wc.downloadURL === 'function') trigger = () => wc.downloadURL(rec.url);
        else {
          const ses = getSession?.();
          if (ses && typeof ses.downloadURL === 'function') trigger = () => ses.downloadURL(rec.url);
        }
      } catch {}
      if (!trigger) return { ok: false, error: '当前浏览器不支持重新下载' };
      // 先触发再删旧记录：downloadURL 若同步抛出 will-download，新记录已入列，按旧 id 过滤不会误删
      try { trigger(); } catch (error) {
        return { ok: false, error: '重新下载失败：' + String(error?.message || error) };
      }
      items = items.filter(r => r.id !== id);
      persist();
      push();
      return { ok: true, items: snapshotItems(), settings: { ...settings } };
    }

    return { ok: false, error: '不支持的下载操作' };
  }

  function findMissing(id) {
    const rec = items.find(r => r.id === id);
    if (!rec) return { error: '下载任务不存在' };
    if (!rec.savePath || !fs.existsSync(rec.savePath)) {
      rec.fileMissing = true;
      persist();
      push();
      return { rec, missing: true };
    }
    return { rec, missing: false };
  }

  async function openFile(id) {
    const found = findMissing(id);
    if (found.error) return { ok: false, error: found.error };
    if (found.missing) return { ok: false, fileMissing: true, error: '文件已移除' };
    try {
      const err = typeof openPath === 'function' ? await openPath(found.rec.savePath) : '';
      if (err) return { ok: false, error: String(err) };
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  }

  async function showInFolder(id) {
    const found = findMissing(id);
    if (found.error) return { ok: false, error: found.error };
    if (found.missing) return { ok: false, fileMissing: true, error: '文件已移除' };
    try {
      await showItemInFolder?.(found.rec.savePath);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  }

  async function openFolder() {
    const dir = currentDir();
    try { fs.mkdirSync(dir, { recursive: true }); } catch (error) {
      return { ok: false, error: '无法创建下载目录：' + String(error?.message || error) };
    }
    try {
      const err = typeof openPath === 'function' ? await openPath(dir) : '';
      if (err) return { ok: false, error: String(err) };
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  }

  async function pickDir() {
    if (typeof showOpenDialog !== 'function') return { ok: false, error: '当前环境不支持选择目录' };
    let result = null;
    try {
      result = await showOpenDialog({
        title: '选择下载保存目录',
        defaultPath: currentDir(),
        properties: ['openDirectory', 'createDirectory'],
      });
    } catch (error) {
      return { ok: false, error: '选择目录失败：' + String(error?.message || error) };
    }
    const chosen = !result?.canceled && Array.isArray(result?.filePaths) && result.filePaths[0]
      ? String(result.filePaths[0]).trim()
      : '';
    if (!chosen) return { ok: true, cancelled: true, settings: { ...settings } };
    settings.dir = chosen;
    persist();
    push();
    return { ok: true, settings: { ...settings } };
  }

  function saveSettings(patch) {
    if (patch && typeof patch === 'object') {
      if (typeof patch.dir === 'string' && patch.dir.trim()) settings.dir = patch.dir.trim();
      if (typeof patch.askEveryTime === 'boolean') settings.askEveryTime = patch.askEveryTime;
    }
    persist();
    push();
    return { ok: true, settings: { ...settings } };
  }

  load();

  return {
    bindSession,
    list,
    control,
    openFile,
    showInFolder,
    openFolder,
    pickDir,
    saveSettings,
  };
}

module.exports = { createService };
