'use strict';

// 主进程 I/O、异步原子写、目录监听聚合与日志缓冲模块
// 集中治理主进程同步阻塞（writeFileSync / fsyncSync / koffi / appendFileSync）与
// 无并发上限 stat 风暴（打满 libuv 4 线程池并穿透绿盾驱动饿死 fs:readFile）。
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const READ_DIR_CONCURRENCY = 8;
const HIDDEN_ALWAYS = new Set(['.git', 'node_modules']);
const WATCH_IGNORE = new Set([
  '.git', 'node_modules', '.obsidian', '.next', '.nuxt', '.cache',
  '.pytest_cache', '__pycache__', '.turbo',
  '.myide', 'dist', 'build', 'out', '.venv', 'venv',
  '.idea', '.vscode', 'target', 'coverage', '.gradle',
  '.dart_tool', '.ui-check-trash', 'tmp', '.tmp',
]);
// 学习库 watcher 需要感知 .myide/study/ 内部缓存更新，因此仅排除其余高频构建/缓存目录
const STUDY_WATCH_IGNORE = new Set([...WATCH_IGNORE].filter((name) => name !== '.myide'));
const INTERNAL_TEMP_RE = /(?:^|\/)\.myide-(?:write|copy)-[^/]*\.tmp$/i;
const RETRYABLE_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

let tempSeq = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runWithConcurrency(items, concurrency, worker) {
  if (!Array.isArray(items) || !items.length) return;
  const limit = Math.max(1, Math.min(Number(concurrency) || 1, items.length));
  let cursor = 0;
  const runners = new Array(limit);
  for (let i = 0; i < limit; i++) {
    runners[i] = (async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await worker(items[idx], idx);
      }
    })();
  }
  await Promise.all(runners);
}

/**
 * 读取目录条目（支持限流全量 stat 与 lite 轻量模式）。
 * 参数兼容：
 *   - readDir(dir, true/false)
 *   - readDir(dir, { showHidden, lite, concurrency })
 *   - readDir(dir, showHidden, { lite, concurrency })
 */
async function readDir(dir, showHiddenOrOpts, maybeOpts) {
  let showHidden = false;
  let lite = false;
  let concurrency = READ_DIR_CONCURRENCY;
  let io = fsp;

  if (showHiddenOrOpts && typeof showHiddenOrOpts === 'object') {
    showHidden = !!showHiddenOrOpts.showHidden;
    lite = showHiddenOrOpts.lite === true;
    if (Number.isInteger(showHiddenOrOpts.concurrency) && showHiddenOrOpts.concurrency > 0) {
      concurrency = showHiddenOrOpts.concurrency;
    }
    if (showHiddenOrOpts.io) io = showHiddenOrOpts.io;
  } else {
    showHidden = !!showHiddenOrOpts;
    if (maybeOpts && typeof maybeOpts === 'object') {
      lite = maybeOpts.lite === true;
      if (Number.isInteger(maybeOpts.concurrency) && maybeOpts.concurrency > 0) {
        concurrency = maybeOpts.concurrency;
      }
      if (maybeOpts.io) io = maybeOpts.io;
    }
  }

  let entries;
  try {
    entries = await io.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const items = [];
  const symlinks = [];
  for (const e of entries) {
    if (HIDDEN_ALWAYS.has(e.name)) continue;
    // .env 系列（.env / .env.local / .env.production …）不算隐藏文件
    if (!showHidden && e.name.startsWith('.') && !/^\.env($|\.)/.test(e.name)) continue;
    const isSymlink = typeof e.isSymbolicLink === 'function' && e.isSymbolicLink();
    const item = {
      name: e.name,
      type: e.isDirectory() ? 'dir' : 'file',
      path: path.join(dir, e.name),
    };
    items.push(item);
    if (isSymlink) symlinks.push(item);
  }

  if (lite) {
    // 轻量模式：普通文件与目录直接复用 Dirent，仅对符号链接做有限并发 stat 判断真实目标类型
    if (symlinks.length) {
      await runWithConcurrency(symlinks, concurrency, async (it) => {
        try {
          const st = await io.stat(it.path);
          if (st.isDirectory()) it.type = 'dir';
        } catch {}
      });
    }
  } else {
    // 常规模式：并发限流 stat（上限 8），避免大目录瞬间打满 libuv 线程池并饿死 fs:readFile
    const symlinkSet = symlinks.length ? new Set(symlinks) : null;
    await runWithConcurrency(items, concurrency, async (it) => {
      try {
        const st = await io.stat(it.path);
        it.mtime = st.mtimeMs;
        it.ctime = st.birthtimeMs;
        it.size = st.size;
        if (symlinkSet && symlinkSet.has(it) && st.isDirectory()) {
          it.type = 'dir';
        }
      } catch {}
    });
  }

  items.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  return items;
}

/**
 * 纯异步原子写（临时文件 + 异步指数退避 rename），不调用 fsyncSync / koffi / Atomics.wait，
 * 避免在 Windows + 绿盾环境下卡死 Electron 主进程事件循环。
 */
async function asyncAtomicWrite(filePath, content, opts = {}) {
  const io = opts.io || fsp;
  const maxRetries = Number.isInteger(opts.maxRetries) ? opts.maxRetries : 5;
  const baseDelayMs = Number.isFinite(opts.baseDelayMs) ? opts.baseDelayMs : 20;
  const dir = path.dirname(filePath);
  await io.mkdir(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${++tempSeq}.tmp`;
  let renamed = false;
  try {
    await io.writeFile(tmp, content);
    let lastError = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        await io.rename(tmp, filePath);
        renamed = true;
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        if (attempt >= maxRetries || !RETRYABLE_FS_CODES.has(err?.code)) break;
        await sleep(baseDelayMs * Math.pow(2, attempt));
      }
    }
    if (!renamed && lastError) throw lastError;
  } finally {
    if (!renamed) {
      try { await io.unlink(tmp); } catch {}
    }
  }
}

/**
 * 创建按目标文件路径串行化的异步状态文件更新器（用于 fs:setRecent 等轻量 JSON 状态）。
 */
function createStateUpdater(opts = {}) {
  const io = opts.io || fsp;
  const maxBytes = opts.maxBytes || 256 * 1024;
  const queues = new Map();

  function keyOf(filePath) {
    const abs = path.resolve(filePath);
    return process.platform === 'win32' ? abs.toLowerCase() : abs;
  }

  return function updateStateFile(filePath, mutator) {
    const qk = keyOf(filePath);
    const prev = queues.get(qk) || Promise.resolve();
    const run = prev.catch(() => {}).then(async () => {
      let state = {};
      try {
        const st = await io.stat(filePath);
        if (!st.isFile()) {
          throw Object.assign(new Error('目标不是普通文件'), { code: 'NOT_FILE' });
        }
        if (st.size > maxBytes) {
          throw Object.assign(new Error('记录超过读取预算'), { code: 'STATE_TOO_LARGE' });
        }
        const bytes = await io.readFile(filePath);
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw Object.assign(new Error('原记录格式损坏，已保留原件'), { code: 'STATE_CORRUPT' });
        }
        state = parsed;
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
        state = {};
      }

      const next = mutator(state);
      if (next === null || next === undefined) {
        return { ok: true, unchanged: true };
      }
      await asyncAtomicWrite(filePath, Buffer.from(JSON.stringify(next), 'utf8'), {
        io,
        maxRetries: opts.maxRetries,
        baseDelayMs: opts.baseDelayMs,
      });
      return { ok: true, unchanged: false };
    });

    const tail = run.catch(() => {}).finally(() => {
      if (queues.get(qk) === tail) queues.delete(qk);
    });
    queues.set(qk, tail);
    return run;
  };
}

const defaultUpdateStateFile = createStateUpdater();

/**
 * 创建纯异步串行合并队列镜像写入器（settings:mirror-write）。
 * 常规运行期间零同步写盘；若在途期间收到多次新写入，合并为最新一份串行落盘；
 * 退出前（before-quit）可调用 flushSyncPending() 兜底尚未写完的最后一份状态。
 */
function createCoalescedMirrorWriter(getFile, opts = {}) {
  const io = opts.io || fsp;
  let running = false;
  let hasPending = false;
  let pendingData = null;
  let pendingWaiters = [];

  async function drain() {
    if (running) return;
    running = true;
    try {
      while (hasPending) {
        const data = pendingData;
        const waiters = pendingWaiters;
        hasPending = false;
        pendingData = null;
        pendingWaiters = [];
        const file = getFile();
        let result;
        try {
          await asyncAtomicWrite(file, JSON.stringify(data), {
            io,
            maxRetries: opts.maxRetries,
            baseDelayMs: opts.baseDelayMs,
          });
          result = { ok: true, file };
        } catch (e) {
          result = { ok: false, error: String((e && e.message) || e), file };
        }
        for (const resolve of waiters) resolve(result);
      }
    } finally {
      running = false;
    }
  }

  function write(data) {
    return new Promise((resolve) => {
      hasPending = true;
      pendingData = data;
      pendingWaiters.push(resolve);
      void drain();
    });
  }

  function flushSyncPending() {
    if (!hasPending) return false;
    const data = pendingData;
    const waiters = pendingWaiters;
    hasPending = false;
    pendingData = null;
    pendingWaiters = [];
    const file = getFile();
    let result;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.exit.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
      result = { ok: true, file };
    } catch (e) {
      result = { ok: false, error: String((e && e.message) || e), file };
    }
    for (const resolve of waiters) resolve(result);
    return result.ok;
  }

  return { write, flushSyncPending };
}

/**
 * 纯异步串行缓冲日志写入器（替代 writeUsage 的 mkdirSync / statSync / appendFileSync）。
 */
function createAsyncLogWriter({
  getFile,
  maxBytes = 2 * 1024 * 1024,
  flushDelayMs = 50,
  maxBufferLines = 64,
  maxQueuedLines = 4096,
  io = fsp,
} = {}) {
  let queue = [];
  let timer = null;
  let flushing = null;
  let ensuredDir = '';
  let knownSize = -1;
  let lastFile = '';

  async function flushOnce() {
    while (queue.length) {
      const batch = queue.splice(0, queue.length);
      const chunk = batch.join('');
      const file = getFile();
      if (!file) continue;
      if (file !== lastFile) {
        lastFile = file;
        knownSize = -1;
      }
      const dir = path.dirname(file);
      try {
        if (ensuredDir !== dir) {
          await io.mkdir(dir, { recursive: true });
          ensuredDir = dir;
        }
        if (knownSize < 0) {
          try {
            const st = await io.stat(file);
            knownSize = st.size;
          } catch {
            knownSize = 0;
          }
        }
        if (knownSize > maxBytes) {
          try { await io.rm(file + '.old', { force: true }); } catch {}
          try { await io.rename(file, file + '.old'); } catch {}
          knownSize = 0;
        }
        await io.appendFile(file, chunk);
        knownSize += Buffer.byteLength(chunk, 'utf8');
      } catch {
        // 日志落盘失败不抛未捕获异常，重置目录/大小缓存以便下次自愈
        ensuredDir = '';
        knownSize = -1;
      }
    }
  }

  function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!flushing) {
      flushing = flushOnce().finally(() => {
        flushing = null;
        if (queue.length) schedule();
      });
    }
    return flushing;
  }

  function schedule() {
    if (timer || flushing) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, flushDelayMs);
    timer.unref?.();
  }

  function write(line) {
    if (typeof line !== 'string' || !line) return;
    if (queue.length >= maxQueuedLines) {
      // 极端日志风暴时丢弃最旧条目，保住最新错误现场并防止内存膨胀
      queue.splice(0, Math.max(1, queue.length - maxQueuedLines + 1));
    }
    queue.push(line);
    if (queue.length >= maxBufferLines) {
      void flush();
    } else {
      schedule();
    }
  }

  function flushSync() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!queue.length) return;
    const chunk = queue.splice(0, queue.length).join('');
    try {
      const file = getFile();
      if (!file) return;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, chunk);
    } catch {}
  }

  return { write, flush, flushSync };
}

function shouldIgnoreWatchPath(filename, ignoreSet = WATCH_IGNORE) {
  if (!filename) return false;
  const clean = String(filename).replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean) return true;
  if (INTERNAL_TEMP_RE.test(clean)) return true;
  const segs = clean.split('/');
  for (const s of segs) {
    if (!s) continue;
    if (ignoreSet.has(s) || ignoreSet.has(s.toLowerCase())) return true;
  }
  return false;
}

// 常见文件扩展名：用于判断 watch 变更项更可能是普通文件而非目录，
// 避免同目录下批量修改几十个源码文件时把每个文件路径都加进 dirtyDirs 导致误升级 fullRefresh。
const LIKELY_FILE_EXT_RE = /\.[a-z0-9]{1,8}$/i;

function collapseDirtyDirs(dirtyDirs, rootPath, targetLimit) {
  const rootResolved = path.resolve(rootPath);
  const rootKey = process.platform === 'win32' ? rootResolved.toLowerCase() : rootResolved;
  let current = new Set(dirtyDirs);
  // 最多向上折叠 4 轮，尝试把深层子目录归并到父目录，防止局部构建事件波及整棵树
  for (let round = 0; round < 4 && current.size > targetLimit; round++) {
    const next = new Set();
    let changed = false;
    for (const dir of current) {
      const resolved = path.resolve(dir);
      const rk = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      if (rk === rootKey) {
        next.add(resolved);
        continue;
      }
      const parent = path.dirname(resolved);
      if (parent && parent !== resolved) {
        next.add(parent);
        changed = true;
      } else {
        next.add(resolved);
      }
    }
    current = next;
    if (!changed) break;
  }
  return current;
}

function createWatchAggregator({
  rootPath,
  debounceMs = 300,
  maxDirtyDirs = 256,
  ignoreSet = WATCH_IGNORE,
  onFlush,
}) {
  let dirtyDirs = new Set();
  let fullRefresh = false;
  let timer = null;

  function flushNow() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    let dirs = null;
    if (!fullRefresh) {
      if (dirtyDirs.size > maxDirtyDirs) {
        dirtyDirs = collapseDirtyDirs(dirtyDirs, rootPath, maxDirtyDirs);
      }
      if (dirtyDirs.size <= maxDirtyDirs) {
        dirs = [...dirtyDirs];
      }
    }
    dirtyDirs = new Set();
    fullRefresh = false;
    if (typeof onFlush === 'function') {
      onFlush(dirs ? { root: rootPath, dirs } : { root: rootPath });
    }
  }

  function push(_evt, filename) {
    if (!filename) {
      fullRefresh = true;
    } else {
      if (shouldIgnoreWatchPath(filename, ignoreSet)) return false;
      if (!fullRefresh) {
        const full = path.join(rootPath, String(filename));
        const parent = path.dirname(full);
        dirtyDirs.add(parent);
        const base = path.basename(full);
        // 无扩展名（极可能是目录）时把自身也加入失效列表，覆盖空目录新建/删空/改名；
        // 带常见文件扩展名时只需失效其父目录，避免数百个文件变更迅速击穿上限。
        if (!LIKELY_FILE_EXT_RE.test(base)) {
          dirtyDirs.add(full);
        }
        if (dirtyDirs.size > maxDirtyDirs * 2) {
          dirtyDirs = collapseDirtyDirs(dirtyDirs, rootPath, maxDirtyDirs);
          if (dirtyDirs.size > maxDirtyDirs * 2) {
            fullRefresh = true;
          }
        }
      }
    }
    clearTimeout(timer);
    timer = setTimeout(flushNow, debounceMs);
    timer.unref?.();
    return true;
  }

  function dispose() {
    clearTimeout(timer);
    timer = null;
    dirtyDirs.clear();
    fullRefresh = false;
  }

  return { push, flushNow, dispose };
}

/**
 * 构造主窗口 loadFile 选项：
 * 当启用 --disable-gpu（软件渲染）时附带 ?nogpu=1，保留已有 query 参数不被覆盖。
 */
function buildMainWindowLoadOptions(hasDisableGpu, baseOpts) {
  const out = baseOpts && typeof baseOpts === 'object' ? { ...baseOpts } : {};
  if (hasDisableGpu) {
    out.query = { ...(out.query && typeof out.query === 'object' ? out.query : {}), nogpu: '1' };
  }
  return Object.keys(out).length ? out : undefined;
}

module.exports = {
  READ_DIR_CONCURRENCY,
  WATCH_IGNORE,
  STUDY_WATCH_IGNORE,
  runWithConcurrency,
  readDir,
  asyncAtomicWrite,
  createStateUpdater,
  updateStateFile: defaultUpdateStateFile,
  createCoalescedMirrorWriter,
  createAsyncLogWriter,
  shouldIgnoreWatchPath,
  collapseDirtyDirs,
  createWatchAggregator,
  buildMainWindowLoadOptions,
};
