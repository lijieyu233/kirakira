// 对话正文按工作区落盘。键仅参与哈希，不作为文件路径使用。
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const RETRYABLE_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function validateKey(key) {
  if (typeof key !== 'string' || !/^myide-ai-sessions(?:$|:)/.test(key))
    throw Error('无效的会话键');
}

function targetOf(directory, key) {
  const name = createHash('sha256').update(key).digest('hex');
  return { name, target: path.join(directory, name + '.json') };
}

function access(directory, op, key, value) {
  validateKey(key);
  const { name, target } = targetOf(directory, key);
  if (op === 'read') {
    try {
      return fs.readFileSync(target, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        const missing = new Error(`ENOENT: 会话历史文件不存在 (${name}.json)`);
        missing.code = 'ENOENT';
        throw missing;
      }
      throw err;
    }
  }
  if (op !== 'write' || typeof value !== 'string') throw Error('无效的会话写入');
  fs.mkdirSync(directory, { recursive: true });
  const temporary = path.join(directory, name + '.' + randomUUID() + '.tmp');
  try {
    fs.writeFileSync(temporary, value, { flag: 'wx', mode: 0o600, flush: true });
    fs.renameSync(temporary, target);
  } finally { fs.rmSync(temporary, { force: true }); }
  return randomUUID();
}

/**
 * 创建按会话键串行合并的异步落盘队列：
 * - 常规写入不阻塞主进程与渲染线程（无 sendSync、无同步 fsync）；
 * - 突发连续写入同一会话键只保留最新快照落盘；
 * - readSync 优先命中最新内存快照，杜绝写后读竞态；
 * - gen 代次护栏保证旧在途异步写绝不覆盖新同步 writeSync；
 * - before-quit 可调 flushSyncPending() 兜底尚未写完的数据。
 */
function createCoalescedHistoryWriter(getDirectory, opts = {}) {
  const maxRetries = Number.isInteger(opts.maxRetries) ? opts.maxRetries : 5;
  const baseDelayMs = Number.isFinite(opts.baseDelayMs) ? opts.baseDelayMs : 15;
  const latestPending = new Map(); // key -> { value, marker, gen }
  const latestValue = new Map();   // key -> { value, gen }
  const keyGen = new Map();        // key -> number
  const runningKeys = new Set();
  const waitersMap = new Map();    // key -> Array<resolve>
  let diskWrites = 0;

  const nextGen = (key) => {
    const g = (keyGen.get(key) || 0) + 1;
    keyGen.set(key, g);
    return g;
  };

  async function writeFileAsync(directory, key, value, gen) {
    const { name, target } = targetOf(directory, key);
    await fsp.mkdir(directory, { recursive: true });
    if (gen < (keyGen.get(key) || 0)) return false;
    const temporary = path.join(directory, name + '.' + randomUUID() + '.tmp');
    let renamed = false;
    try {
      await fsp.writeFile(temporary, value, { flag: 'wx', mode: 0o600 });
      if (gen < (keyGen.get(key) || 0)) return false;
      let lastErr = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (gen < (keyGen.get(key) || 0)) return false;
        try {
          await fsp.rename(temporary, target);
          renamed = true;
          lastErr = null;
          diskWrites++;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt >= maxRetries || !RETRYABLE_CODES.has(err?.code)) break;
          await sleep(baseDelayMs * Math.pow(2, attempt));
        }
      }
      if (!renamed && lastErr) throw lastErr;
      return renamed;
    } finally {
      if (!renamed) {
        try { await fsp.rm(temporary, { force: true }); } catch {}
      }
    }
  }

  async function drainKey(key) {
    if (runningKeys.has(key)) return;
    runningKeys.add(key);
    try {
      while (latestPending.has(key)) {
        const entry = latestPending.get(key);
        const batchWaiters = waitersMap.get(key) || [];
        latestPending.delete(key);
        waitersMap.delete(key);
        let result;
        try {
          if (entry.gen < (keyGen.get(key) || 0)) {
            result = { ok: true, marker: entry.marker, superseded: true };
          } else {
            const committed = await writeFileAsync(getDirectory(), key, entry.value, entry.gen);
            result = committed
              ? { ok: true, marker: entry.marker }
              : { ok: true, marker: entry.marker, superseded: true };
          }
        } catch (error) {
          result = { ok: false, error: error?.message || String(error), ...(error?.code ? { code: error.code } : {}) };
        }
        for (const resolve of batchWaiters) resolve(result);
      }
    } finally {
      runningKeys.delete(key);
      if (!latestPending.has(key)) {
        latestValue.delete(key);
      }
    }
  }

  function write(key, value, marker) {
    validateKey(key);
    if (typeof value !== 'string') throw Error('无效的会话写入');
    const gen = nextGen(key);
    latestPending.set(key, { value, marker, gen });
    latestValue.set(key, { value, gen });
    return new Promise((resolve) => {
      let list = waitersMap.get(key);
      if (!list) { list = []; waitersMap.set(key, list); }
      list.push(resolve);
      void drainKey(key);
    });
  }

  function readSync(key) {
    validateKey(key);
    if (latestPending.has(key)) return latestPending.get(key).value;
    if (latestValue.has(key)) return latestValue.get(key).value;
    return access(getDirectory(), 'read', key);
  }

  function writeSync(key, value) {
    validateKey(key);
    if (typeof value !== 'string') throw Error('无效的会话写入');
    const gen = nextGen(key);
    latestPending.delete(key);
    latestValue.set(key, { value, gen });
    const marker = access(getDirectory(), 'write', key, value);
    diskWrites++;
    if (!runningKeys.has(key) && !latestPending.has(key)) latestValue.delete(key);
    const batchWaiters = waitersMap.get(key);
    if (batchWaiters?.length) {
      waitersMap.delete(key);
      for (const resolve of batchWaiters) resolve({ ok: true, marker, synced: true });
    }
    return marker;
  }

  function flushSyncPending() {
    let flushed = 0;
    const directory = getDirectory();
    const keys = new Set([...latestPending.keys(), ...latestValue.keys()]);
    for (const key of keys) {
      const entry = latestPending.get(key) || latestValue.get(key);
      if (!entry) continue;
      latestPending.delete(key);
      nextGen(key);
      const batchWaiters = waitersMap.get(key) || [];
      waitersMap.delete(key);
      try {
        const marker = access(directory, 'write', key, entry.value);
        diskWrites++;
        flushed++;
        for (const resolve of batchWaiters) resolve({ ok: true, marker, flushed: true });
      } catch (error) {
        for (const resolve of batchWaiters) resolve({ ok: false, error: error?.message || String(error) });
      }
      if (!runningKeys.has(key)) latestValue.delete(key);
    }
    return flushed;
  }

  return {
    write,
    readSync,
    writeSync,
    flushSyncPending,
    stats: () => ({ diskWrites, pendingKeys: latestPending.size, runningKeys: runningKeys.size }),
  };
}

module.exports = { access, createCoalescedHistoryWriter };
