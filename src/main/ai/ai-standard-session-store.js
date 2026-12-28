'use strict';

// 标准助手主进程磁盘会话与事件流存储：
// 按项目根目录隔离存储会话索引（index.json）、会话完整快照（<id>.json）与追加式 JSONL 事件日志（<id>.events.jsonl）。
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createHash, randomUUID } = require('crypto');

const MAX_SESSIONS_PER_PROJECT = 60;
const MAX_EVENTS_FILE_BYTES = 2 * 1024 * 1024;
const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function syncBackoff(ms) {
  try { Atomics.wait(SLEEP_BUF, 0, 0, ms); } catch {}
}

function sha256(data) {
  return createHash('sha256').update(String(data || '')).digest('hex');
}

function normalizeRootKey(projectRoot) {
  const raw = String(projectRoot || '').trim();
  if (!raw) return '__global__';
  const resolved = path.resolve(raw);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function safeSessionFileName(sessionId) {
  const raw = String(sessionId || '').trim();
  if (!raw) throw new Error('sessionId 不能为空');
  if (/^[A-Za-z0-9._-]+$/.test(raw) && raw !== '.' && raw !== '..' && raw.length <= 80) {
    return raw;
  }
  const prefix = raw.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 40) || 's';
  return `${prefix}-${sha256(raw).slice(0, 12)}`;
}

function writeFileAtomic(targetPath, data) {
  const abs = path.resolve(targetPath);
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = path.join(path.dirname(abs), `.myide-sess-${randomUUID()}.tmp`);
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    for (let off = 0; off < bytes.length;) {
      const written = fs.writeSync(fd, bytes, off, bytes.length - off, null);
      if (written <= 0) throw new Error('会话文件写入停滞');
      off += written;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        fs.renameSync(tmp, abs);
        break;
      } catch (renameErr) {
        if (attempt < 4 && renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY')) {
          syncBackoff(20 * (attempt + 1));
          continue;
        }
        throw renameErr;
      }
    }
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

function createStandardSessionStore({ baseDir } = {}) {
  const rootDir = path.resolve(baseDir || path.join(os.homedir(), '.myide', 'ai-standard-sessions'));
  const seqMap = new Map();

  function projectDir(projectRoot) {
    return path.join(rootDir, sha256(normalizeRootKey(projectRoot)).slice(0, 16));
  }

  function indexPath(projectRoot) {
    return path.join(projectDir(projectRoot), 'index.json');
  }

  function sessionPath(projectRoot, sessionId) {
    return path.join(projectDir(projectRoot), safeSessionFileName(sessionId) + '.json');
  }

  function eventsPath(projectRoot, sessionId) {
    return path.join(projectDir(projectRoot), safeSessionFileName(sessionId) + '.events.jsonl');
  }

  function buildSummary(record, prevSummary = null) {
    const id = String(record.id);
    const updatedAt = Number(record.updatedAt) || Number(record.ts) || Date.now();
    const createdAt = Number(record.createdAt) || Number(record.ts) || updatedAt;
    const messageCount = Array.isArray(record.msgs)
      ? record.msgs.length
      : (Number(record.messageCount) || 0);
    return {
      id,
      title: String(record.title || prevSummary?.title || '新对话').slice(0, 120),
      projectRoot: String(record.projectRoot ?? prevSummary?.projectRoot ?? ''),
      mode: String(record.mode ?? prevSummary?.mode ?? 'agent'),
      status: String(record.status || prevSummary?.status || 'idle'),
      createdAt,
      updatedAt,
      ts: updatedAt,
      messageCount,
      usage: record.usage !== undefined ? (record.usage || null) : (prevSummary?.usage || null),
      compactedSummary: record.compactedSummary !== undefined
        ? (record.compactedSummary ? String(record.compactedSummary).slice(0, 600) : '')
        : (prevSummary?.compactedSummary ? String(prevSummary.compactedSummary).slice(0, 600) : ''),
      pendingPlan: record.pendingPlan !== undefined ? (record.pendingPlan || null) : (prevSummary?.pendingPlan || null),
      archived: record.archived !== undefined ? Boolean(record.archived) : Boolean(prevSummary?.archived),
      pinned: record.pinned !== undefined ? Boolean(record.pinned) : Boolean(prevSummary?.pinned),
      renamed: record.renamed !== undefined ? Boolean(record.renamed) : Boolean(prevSummary?.renamed),
    };
  }

  function rebuildIndexInDir(pDir, save = true) {
    let entries;
    try {
      entries = fs.readdirSync(pDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const rebuilt = [];
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      if (!ent.name.endsWith('.json') || ent.name === 'index.json') continue;
      try {
        const raw = fs.readFileSync(path.join(pDir, ent.name), 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.id) {
          rebuilt.push(buildSummary(parsed));
        }
      } catch {}
    }
    rebuilt.sort((a, b) => (Number(b.updatedAt) || Number(b.ts) || 0) - (Number(a.updatedAt) || Number(a.ts) || 0));
    if (save) {
      try {
        writeFileAtomic(path.join(pDir, 'index.json'), JSON.stringify(rebuilt, null, 2));
      } catch {}
    }
    return rebuilt;
  }

  function rebuildIndexFromFiles(projectRoot) {
    return rebuildIndexInDir(projectDir(projectRoot), true);
  }

  function readIndex(projectRoot) {
    try {
      const raw = fs.readFileSync(indexPath(projectRoot), 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        const rebuilt = rebuildIndexFromFiles(projectRoot);
        return rebuilt;
      }
    }
    return rebuildIndexFromFiles(projectRoot);
  }

  function writeIndex(projectRoot, list) {
    writeFileAtomic(indexPath(projectRoot), JSON.stringify(list, null, 2));
  }

  function listSessions(projectRoot) {
    return readIndex(projectRoot)
      .slice()
      .sort((a, b) => (Number(b?.updatedAt) || Number(b?.ts) || 0) - (Number(a?.updatedAt) || Number(a?.ts) || 0));
  }

  function getSession(projectRoot, sessionId) {
    if (!sessionId) return null;
    try {
      const raw = fs.readFileSync(sessionPath(projectRoot, sessionId), 'utf8');
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function saveSession(projectRoot, sessionData) {
    if (!sessionData || typeof sessionData !== 'object' || !sessionData.id) {
      throw new Error('会话数据缺少 id');
    }
    const id = String(sessionData.id);
    const now = Date.now();
    const record = {
      ...sessionData,
      id,
      projectRoot: String(projectRoot || sessionData.projectRoot || ''),
      updatedAt: Number(sessionData.updatedAt) || Number(sessionData.ts) || now,
      createdAt: Number(sessionData.createdAt) || Number(sessionData.ts) || now,
    };
    writeFileAtomic(sessionPath(projectRoot, id), JSON.stringify(record));

    const allExisting = readIndex(projectRoot);
    const prevSummary = allExisting.find((item) => item && item.id === id) || null;
    const summary = buildSummary(record, prevSummary);

    const existing = allExisting.filter((item) => item && item.id !== id);
    existing.unshift(summary);
    existing.sort((a, b) => (Number(b.updatedAt) || Number(b.ts) || 0) - (Number(a.updatedAt) || Number(a.ts) || 0));

    const protectedItems = existing.filter((item) => Boolean(item && (item.pinned || item.archived)));
    const activeItems = existing.filter((item) => !item || (!item.pinned && !item.archived));
    let kept;
    let pruned;
    if (activeItems.length <= MAX_SESSIONS_PER_PROJECT) {
      kept = existing;
      pruned = [];
    } else {
      kept = [...protectedItems, ...activeItems.slice(0, MAX_SESSIONS_PER_PROJECT)];
      pruned = activeItems.slice(MAX_SESSIONS_PER_PROJECT);
      kept.sort((a, b) => (Number(b.updatedAt) || Number(b.ts) || 0) - (Number(a.updatedAt) || Number(a.ts) || 0));
    }
    writeIndex(projectRoot, kept);
    for (const old of pruned) {
      try { fs.unlinkSync(sessionPath(projectRoot, old.id)); } catch {}
      try { fs.unlinkSync(eventsPath(projectRoot, old.id)); } catch {}
    }
    return { ok: true, session: summary };
  }

  function nextSeq(projectRoot, sessionId) {
    const cacheKey = `${normalizeRootKey(projectRoot)}::${sessionId}`;
    if (seqMap.has(cacheKey)) {
      const n = seqMap.get(cacheKey) + 1;
      seqMap.set(cacheKey, n);
      return n;
    }
    let last = 0;
    try {
      const raw = fs.readFileSync(eventsPath(projectRoot, sessionId), 'utf8');
      const lines = raw.trim().split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].trim()) continue;
        try {
          const parsed = JSON.parse(lines[i]);
          if (Number.isSafeInteger(parsed?.seq)) {
            last = parsed.seq;
            break;
          }
        } catch {}
      }
    } catch {}
    const n = last + 1;
    seqMap.set(cacheKey, n);
    return n;
  }

  function appendEvent(projectRoot, sessionId, event) {
    if (!sessionId || !event || typeof event !== 'object') return null;
    const ep = eventsPath(projectRoot, sessionId);
    fs.mkdirSync(path.dirname(ep), { recursive: true });
    try {
      const st = fs.statSync(ep);
      if (st.size > MAX_EVENTS_FILE_BYTES) {
        const raw = fs.readFileSync(ep, 'utf8');
        const lines = raw.split('\n').filter(Boolean);
        const kept = lines.slice(Math.floor(lines.length / 2)).join('\n') + '\n';
        writeFileAtomic(ep, kept);
      }
    } catch {}

    const seq = Number.isSafeInteger(event.seq) ? event.seq : nextSeq(projectRoot, sessionId);
    const entry = {
      ...event,
      seq,
      ts: Number(event.ts) || Date.now(),
    };
    fs.appendFileSync(ep, JSON.stringify(entry) + '\n', { encoding: 'utf8', mode: 0o600 });
    return { seq, ts: entry.ts };
  }

  function readEvents(projectRoot, sessionId, afterSeq = 0) {
    if (!sessionId) return { events: [], lastSeq: 0 };
    const ep = eventsPath(projectRoot, sessionId);
    let raw = '';
    try {
      raw = fs.readFileSync(ep, 'utf8');
    } catch {
      return { events: [], lastSeq: 0 };
    }
    const minSeq = Number.isSafeInteger(afterSeq) ? afterSeq : 0;
    const events = [];
    let lastSeq = minSeq;
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const ev = JSON.parse(line);
        if (Number.isSafeInteger(ev?.seq)) {
          if (ev.seq > lastSeq) lastSeq = ev.seq;
          if (ev.seq > minSeq) events.push(ev);
        } else {
          events.push(ev);
        }
      } catch {}
    }
    return { events, lastSeq };
  }

  function deleteSession(projectRoot, sessionId) {
    if (!sessionId) return { ok: true };
    const id = String(sessionId);
    const cacheKey = `${normalizeRootKey(projectRoot)}::${id}`;
    seqMap.delete(cacheKey);
    const next = readIndex(projectRoot).filter((item) => item && item.id !== id);
    writeIndex(projectRoot, next);
    try { fs.unlinkSync(sessionPath(projectRoot, id)); } catch {}
    try { fs.unlinkSync(eventsPath(projectRoot, id)); } catch {}
    return { ok: true };
  }

  function listAllSessions() {
    let dirs = [];
    try {
      dirs = fs.readdirSync(rootDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch {
      return [];
    }
    const byKey = new Map();
    for (const dir of dirs) {
      const pDir = path.join(rootDir, dir.name);
      let entries = null;
      try {
        const raw = fs.readFileSync(path.join(pDir, 'index.json'), 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) entries = parsed;
      } catch {}
      if (!entries) entries = rebuildIndexInDir(pDir, true);
      for (const item of entries) {
        if (!item || typeof item !== 'object' || !item.id) continue;
        const projRoot = String(item.projectRoot || '').trim();
        const k = `${normalizeRootKey(projRoot)}::${item.id}`;
        const prev = byKey.get(k);
        const ts = Number(item.updatedAt) || Number(item.ts) || 0;
        const prevTs = prev ? (Number(prev.updatedAt) || Number(prev.ts) || 0) : -1;
        if (!prev || ts >= prevTs) {
          byKey.set(k, item);
        }
      }
    }
    return [...byKey.values()]
      .sort((a, b) => (Number(b?.updatedAt) || Number(b?.ts) || 0) - (Number(a?.updatedAt) || Number(a?.ts) || 0));
  }

  return {
    listSessions,
    listAllSessions,
    getSession,
    saveSession,
    appendEvent,
    readEvents,
    deleteSession,
  };
}

module.exports = {
  createStandardSessionStore,
};
