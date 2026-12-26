// settings-store.js —— 本地设置（localStorage）的容错层
//
// 为什么必须有这一层（2026-09-30 实测，用户原话「上次的记录没有保存」）：
//   本应用全部设置都存 localStorage，而它落在 Chromium profile（%APPDATA%\my-ide）。
//   本机的 electron.exe 继承仓库的 Low 完整性标记，主进程不能写 Medium 的 profile。
//   Allow RX 条目不是拒写原因；应核对实际进程令牌和文件 SACL，不能只看用户名称：
//     · `setItem` 在内存里照样成功，**落盘静默失败**：渲染层 57 处 `catch {}` 一处都发现不了；
//     · 下次启动 localStorage 近乎为空 → 主题 / 项目 / 标签页全部"没保存"。
//   原先既没有备份、也没有自愈，**坏了就一直坏**（数据其实还完好地躺在 leveldb 的 .ldb 里，
//   只是索引读不到 —— 这个现场是用手写的 leveldb 解析器救回来的）。
//
// 这一层做四件事：
//   ① 兜底镜像：每次写 myide-* 设置，防抖同步一份到 `~/.myide/settings.json`
//      （带单键体积护栏 512KB 与脏状态去重，防止单个异常膨胀键拖垮全部设置镜像或在主线程反复白算 JSON.stringify）
//   ② 启动自愈：镜像里有、本地没有的键，开机同步补回来 ——「坏了就一直坏」到此为止
//      ⚠ 只补缺失、**绝不覆盖**：本地可能已有更新的值（镜像只是还没跟上），覆盖会倒退回旧设置
//   ③ 失败可见：向主进程查 profile 到底能不能写，不能写就明确告诉用户，不再当没发生
//   ④ 手动导出 / 导入：把全部设置存成一份 JSON（这轮救数据走的就是同一条路径）
//
// ⚠ 为什么打 `Storage.prototype` 而不是替换 `window.localStorage`：
//   全仓 57 处 setItem 散在 20 个文件里；写原型方法能**无侵入**覆盖所有现存与将来的调用点，
//   而替换 window.localStorage 在 Electron 里不一定可配置（还可能踩到只读属性）。
const SettingsStore = (() => {
  const PREFIX = 'myide-';
  const HISTORY_CACHE_MAX = 16;
  const SINGLE_KEY_MAX = 512 * 1024;
  // 上限 4MB：正常全量设置实测 65KB（最大一项 myide-ai-sessions 约 24KB）。
  // 单个异常键（> 512KB）会被单键护栏精确剥离并记日志，其余正常设置仍可安全写入镜像。
  const MIRROR_MAX = 4 * 1024 * 1024;

  const LS = window.localStorage;
  const proto = Object.getPrototypeOf(LS);

  // 保存原始实现：内部读写一律走它们，避免触发自己打的钩子（否则递归）
  const raw = {
    getItem: proto.getItem,
    setItem: proto.setItem,
    removeItem: proto.removeItem,
    clear: proto.clear,
    key: proto.key,
  };
  let lenGetter = null;
  try { lenGetter = Object.getOwnPropertyDescriptor(proto, 'length').get; } catch {}

  const bridge = () => (window.myIDE && window.myIDE.settings) || null;

  // 小型活动会话、草稿标识仍属于设置。只有会话列表正文需要独立存储。
  const isHistory = k => typeof k === 'string' && (k === 'myide-ai-sessions' ||
    k.startsWith('myide-ai-sessions:') && !/:(active|draft|draft-project|last-active)$/.test(k));
  const pointerPrefix = '@myide-ai-history/v1:';
  const historyCache = new Map();
  const unreadableHistory = new Set();
  const inFlightHistoryWrites = new Map();
  let historyWriteSeq = 0;
  function isMissingHistoryError(error) {
    if (!error) return false;
    if (error.code === 'ENOENT') return true;
    return /\bENOENT\b|no such file or directory|不存在/i.test(String(error.message || ''));
  }
  function historyFile(op, key, value) {
    const result = bridge().aiHistory(op, key, value);
    if (!result?.ok) {
      const err = new Error(result?.error || '无法访问对话历史');
      if (result?.code) err.code = result.code;
      throw err;
    }
    return result.value;
  }
  function cacheHistory(key, marker, value) {
    historyCache.delete(key);
    historyCache.set(key, { marker, value });
    if (historyCache.size > HISTORY_CACHE_MAX) historyCache.delete(historyCache.keys().next().value);
  }
  function logicalValue(key, stored) {
    if (!isHistory(key) || !stored?.startsWith(pointerPrefix)) return stored;
    const cached = historyCache.get(key);
    if (cached?.marker === stored) return cached.value;
    try {
      const value = historyFile('read', key);
      cacheHistory(key, stored, value);
      unreadableHistory.delete(key);
      return value;
    } catch (error) {
      if (isMissingHistoryError(error)) {
        historyCache.delete(key);
        unreadableHistory.delete(key);
        try { raw.removeItem.call(LS, key); } catch {}
        return null;
      }
      unreadableHistory.add(key);
      throw error;
    }
  }
  function storeValue(key, value) {
    if (!isHistory(key) || !bridge()?.aiHistory) return raw.setItem.call(LS, key, value);
    if (unreadableHistory.has(key)) throw Error('原对话历史无法读取，请重试后保存');
    if (typeof bridge()?.aiHistoryWriteAsync === 'function') {
      const seq = ++historyWriteSeq;
      const marker = pointerPrefix + 'a' + seq + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      raw.setItem.call(LS, key, marker);
      cacheHistory(key, marker, value);
      inFlightHistoryWrites.set(key, { value, seq });
      Promise.resolve(bridge().aiHistoryWriteAsync(key, value, marker))
        .catch(() => {})
        .finally(() => {
          if (inFlightHistoryWrites.get(key)?.seq === seq) inFlightHistoryWrites.delete(key);
        });
      return;
    }
    const marker = pointerPrefix + historyFile('write', key, value);
    raw.setItem.call(LS, key, marker);
    cacheHistory(key, marker, value);
  }
  function flushPendingHistorySync() {
    if (!inFlightHistoryWrites.size || !bridge()?.aiHistory) return;
    for (const [k, entry] of [...inFlightHistoryWrites.entries()]) {
      inFlightHistoryWrites.delete(k);
      try { historyFile('write', k, entry.value); } catch {}
    }
  }

  const read = (k) => { try { return raw.getItem.call(LS, k); } catch { return null; } };
  const write = (k, v) => { try { storeValue(k, String(v)); return true; } catch { return false; } };
  const allKeys = () => {
    const out = [];
    try {
      const n = lenGetter ? lenGetter.call(LS) : LS.length;
      for (let i = 0; i < n; i++) { const k = raw.key.call(LS, i); if (k != null) out.push(k); }
    } catch {}
    return out;
  };

  // 全部 myide-* 设置（导出与诊断用的完整形状）
  function snapshot() {
    const o = {};
    for (const k of allKeys()) if (k.startsWith(PREFIX)) o[k] = read(k);
    return o;
  }

  // ---------- ① 镜像写入（防抖 + 脏状态去重 + 单键体积护栏） ----------
  // 防抖 800ms：设置页拖滑块 / 编辑器改字号会连续写，没必要每次都落盘。
  // 另外页面隐藏 / 卸载时强制 flush 一次，把丢失窗口压到最小。
  let timer = null;
  let dirty = true;
  let hasFlushedOnce = false;
  let lastBodyJson = '';
  let lastResult = { ok: false, skipped: true };
  let oversized = false;
  const warnedLargeKeys = new Map();
  let lastSkippedKeys = [];

  function buildMirrorPayload() {
    const body = {};
    const skipped = [];
    let approxTotal = 2;
    const keys = allKeys().filter((k) => k.startsWith(PREFIX)).sort();
    for (const k of keys) {
      const v = read(k);
      if (v == null) continue;
      if (typeof v === 'string' && v.length > SINGLE_KEY_MAX) {
        const kb = Math.round(v.length / 1024);
        skipped.push({ key: k, kb, bytes: v.length });
        const prevKb = warnedLargeKeys.get(k);
        if (prevKb === undefined || Math.abs(kb - prevKb) >= 64) {
          warnedLargeKeys.set(k, kb);
          try {
            if (window.MI && MI.log) {
              MI.log('ERROR', 'settings', '跳过超大设置键镜像: ' + k + '（' + kb + 'KB，上限 ' + Math.round(SINGLE_KEY_MAX / 1024) + 'KB）');
            }
          } catch {}
        }
        continue;
      }
      if (warnedLargeKeys.has(k)) warnedLargeKeys.delete(k);
      body[k] = v;
      approxTotal += k.length + String(v).length + 6;
    }
    // 清理已经删除的超大键告警记录
    const presentSkipped = new Set(skipped.map((it) => it.key));
    for (const oldKey of [...warnedLargeKeys.keys()]) {
      if (!presentSkipped.has(oldKey)) warnedLargeKeys.delete(oldKey);
    }
    return { body, skipped, approxTotal, count: Object.keys(body).length };
  }

  function flushMirror(force = false) {
    clearTimeout(timer); timer = null;
    const b = bridge();
    if (!b || !b.mirrorWrite) return Promise.resolve({ ok: false, error: 'no-bridge' });
    // 无任何键变化且已执行过一次检查时，直接跳过 snapshot 与主线程 JSON.stringify
    if (!force && !dirty && hasFlushedOnce) {
      return Promise.resolve(lastResult);
    }

    const { body, skipped, approxTotal, count } = buildMirrorPayload();
    lastSkippedKeys = skipped;
    hasFlushedOnce = true;

    // 粗算已明显超全量上限时，直接定位 Top-3 键并跳过，不在主线程白算大 JSON.stringify
    if (approxTotal > MIRROR_MAX) {
      dirty = false;
      if (!oversized) {
        oversized = true;
        const top = Object.entries(body)
          .map(([k, v]) => [k, Math.round(String(v).length / 1024)])
          .sort((a, b2) => b2[1] - a[1])
          .slice(0, 3)
          .map(([k, kb]) => k + '=' + kb + 'KB')
          .join(', ');
        try {
          if (window.MI && MI.log) {
            MI.log('ERROR', 'settings', '设置镜像过大（约 ' + Math.round(approxTotal / 1024) + 'KB，最大项: ' + top + '），已跳过本次写入');
          }
        } catch {}
      }
      lastResult = { ok: false, error: 'too-large', skippedKeys: skipped };
      return Promise.resolve(lastResult);
    }

    // 先对不含 __meta.at 的纯键值做序列化去重，避免 Date.now() 每次变化导致无变化也反复落盘
    const bodyJson = JSON.stringify(body);
    if (!force && bodyJson === lastBodyJson && !oversized) {
      dirty = false;
      return Promise.resolve(lastResult);
    }
    if (bodyJson.length > MIRROR_MAX) {
      dirty = false;
      if (!oversized) {
        oversized = true;
        try {
          if (window.MI && MI.log) {
            MI.log('ERROR', 'settings', '设置镜像过大（' + Math.round(bodyJson.length / 1024) + 'KB），已跳过本次写入');
          }
        } catch {}
      }
      lastResult = { ok: false, error: 'too-large', skippedKeys: skipped };
      return Promise.resolve(lastResult);
    }

    oversized = false;
    dirty = false;
    lastBodyJson = bodyJson;
    const data = Object.assign({}, body, { __meta: { at: Date.now(), count } });
    return Promise.resolve(b.mirrorWrite(data))
      .then((r) => { lastResult = r || { ok: false }; return lastResult; })
      .catch((e) => { lastResult = { ok: false, error: String(e) }; return lastResult; });
  }
  function scheduleMirror() {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => { void flushMirror(false); }, 800);
  }

  // ---------- ② 启动自愈（同步，必须早于任何设置读取） ----------
  // 用 sendSync 而不是 async：theme.js / app.js 启动时立刻就要读设置，
  // 异步补写会晚一拍，表现为"主题先闪一下默认色再变"。
  let healResult = { healed: 0, total: 0, reason: 'not-run' };
  function healFromMirror() {
    const b = bridge();
    if (!b || !b.mirrorReadSync) { healResult = { healed: 0, total: 0, reason: 'no-bridge' }; return healResult; }
    let r = null;
    try { r = b.mirrorReadSync(); } catch { r = null; }
    const data = r && r.ok && r.data;
    if (!data) { healResult = { healed: 0, total: 0, reason: 'no-mirror' }; return healResult; }

    const mine = {};
    for (const [k, v] of Object.entries(data)) {
      if (k.startsWith(PREFIX) && typeof v === 'string') mine[k] = v;
    }
    const total = Object.keys(mine).length;
    if (!total) { healResult = { healed: 0, total: 0, reason: 'mirror-empty' }; return healResult; }

    const have = new Set(allKeys());
    const missing = Object.keys(mine).filter((k) => !have.has(k));
    let healed = 0;
    for (const k of missing) {
      // 同机镜像保留引用。旧版镜像中仍是正文，按新格式写入。
      if (isHistory(k) && mine[k].startsWith(pointerPrefix)) {
        try {
          const val = logicalValue(k, mine[k]);
          if (val !== null) {
            raw.setItem.call(LS, k, mine[k]);
            healed++;
          }
        } catch {}
      } else if (write(k, mine[k])) healed++;
    }
    healResult = { healed, total, reason: healed ? 'restored' : 'intact' };
    return healResult;
  }

  // ---------- ③ 健康检查（异步，启动后跑） ----------
  let health = null;
  let warned = false;
  function warnDegraded(h) {
    if (warned) return;
    warned = true;
    // 目录探针成功也不等于镜像已落盘；失败时更不能承诺重启后设置仍在。
    const mirrorHint = h.mirrorOk === true
      ? '兜底镜像目录可写；请确认镜像写入成功，或先导出设置。'
      : '兜底镜像也不可写；改动可能在重启后丢失，请立即导出设置。';
    const msg = '⚠ 设置无法保存到磁盘：' + (h.userData || '') + '\n'
      + '（' + (h.error || '目录不可写') + '）\n'
      + mirrorHint + ' 镜像路径：' + (h.mirror || '未知');
    try { if (window.MI && MI.log) MI.log('ERROR', 'settings', msg.replace(/\n/g, ' ')); } catch {}
    // MI 可能还没就绪：等一小会儿再弹，避免启动早期 toast 被后续渲染吞掉
    const fire = () => { try { if (window.MI && MI.toast) MI.toast('本地存储不可写。' + mirrorHint, 'err'); } catch {} };
    if (window.MI && MI.toast) fire(); else setTimeout(fire, 2500);
  }
  async function checkHealth() {
    const b = bridge();
    if (!b || !b.probe) return null;
    try { health = await b.probe(); } catch { return null; }
    if (health && health.writable === false) warnDegraded(health);
    return health;
  }

  // ---------- ④ 导出 / 导入 ----------
  function exportPayload() {
    const keys = snapshot();
    for (const key of Object.keys(keys)) keys[key] = logicalValue(key, keys[key]);
    return { app: 'my-ide', kind: 'settings-export', at: new Date().toISOString(), keys };
  }
  // 导入：只认 myide-* 的字符串值，其余一律丢弃（别让一份脏 JSON 写坏别的键）
  function applyImport(obj) {
    const keys = (obj && obj.keys) || obj || {};
    let n = 0;
    for (const [k, v] of Object.entries(keys)) {
      if (!k.startsWith(PREFIX) || typeof v !== 'string') continue;
      if (write(k, v)) n++;
    }
    if (n > 0) scheduleMirror();
    return n;
  }

  // ---------- 安装钩子 ----------
  let installed = false;
  function install() {
    if (installed) return;
    installed = true;
    try {
      proto.getItem = function (k) {
        const stored = raw.getItem.call(this, k);
        return this === LS ? logicalValue(k, stored) : stored;
      };
      proto.setItem = function (k, v) {
        const strVal = String(v);
        const isPrefixed = this === LS && typeof k === 'string' && k.startsWith(PREFIX);
        const prevRaw = isPrefixed ? read(k) : undefined;
        const r = this === LS ? storeValue(k, strVal) : raw.setItem.call(this, k, v);
        if (isPrefixed) {
          const nextRaw = read(k);
          if (prevRaw !== nextRaw) scheduleMirror();
        }
        return r;
      };
      proto.removeItem = function (k) {
        const isPrefixed = this === LS && typeof k === 'string' && k.startsWith(PREFIX);
        const existed = isPrefixed && read(k) !== null;
        const r = raw.removeItem.call(this, k);
        if (existed) scheduleMirror();
        return r;
      };
      proto.clear = function () {
        const r = raw.clear.call(this);
        if (this === LS) scheduleMirror();
        return r;
      };
    } catch (e) {
      // 打不上钩子也不能让应用起不来：退化成"没有镜像"，但至少不崩
      try { if (window.MI && MI.log) MI.log('ERROR', 'settings', '无法安装存储钩子: ' + e); } catch {}
    }
    // 丢失窗口兜底：页面隐藏/卸载时把镜像补上（仅在有脏改动时触发，不重复序列化）
    try {
      window.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { flushPendingHistorySync(); flushMirror(false); } });
      window.addEventListener('pagehide', () => { flushPendingHistorySync(); flushMirror(false); });
    } catch {}
  }

  // 启动顺序：先自愈（同步，让 theme/app 读到正确的值），再挂钩子，最后异步查健康
  install();
  if (bridge()?.aiHistory) {
    let migrated = false;
    for (const key of allKeys().filter(isHistory)) {
      const value = read(key);
      if (value !== null && !value.startsWith(pointerPrefix) && write(key, value)) migrated = true;
    }
    if (migrated) scheduleMirror();
  }
  healFromMirror();
  try { if (window.MI && MI.log && healResult.healed) MI.log('INFO', 'settings', '已从兜底镜像恢复 ' + healResult.healed + ' 项设置（本地存储不可用）'); } catch {}
  setTimeout(checkHealth, 1200);

  return {
    snapshot, flushMirror, healFromMirror, checkHealth, exportPayload, applyImport,
    get health() { return health; },
    get healResult() { return healResult; },
    getLastSkippedKeys: () => lastSkippedKeys.slice(),
    PREFIX,
    SINGLE_KEY_MAX,
    HISTORY_CACHE_MAX,
  };
})();
window.SettingsStore = SettingsStore;
