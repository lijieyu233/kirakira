'use strict';

const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const MAX_TOMBSTONES = 2000;
const clone = value => JSON.parse(JSON.stringify(value));

function emptyState(engineId) {
  return {
    version: 1,
    engineId,
    sessions: {},
    outbox: {},
    creations: {},
    tombstones: {},
  };
}

function pruneTombstones(tombstones) {
  const entries = Object.entries(tombstones || {});
  if (entries.length <= MAX_TOMBSTONES) return tombstones || {};
  entries.sort((a, b) => (Number(b[1]?.deletedAt) || 0) - (Number(a[1]?.deletedAt) || 0));
  const kept = {};
  for (const [id, meta] of entries.slice(0, MAX_TOMBSTONES)) {
    kept[id] = meta;
  }
  return kept;
}

// Atomic fsync + rename ledger per ACP CLI engine.
// Includes tombstones to prevent deleted sessions from resurrecting on list/scan/detached updates.
function createStore(fileValue, { engineId = 'acp-cli', fs: io = fs } = {}) {
  let file;
  const resolveFile = () => {
    if (file === undefined) file = (typeof fileValue === 'function' ? fileValue() : fileValue) || null;
    return file;
  };
  let state = emptyState(engineId);
  let loaded = false;
  let loading;
  let saving = Promise.resolve();

  async function load() {
    if (loaded) return;
    if (loading) return loading;
    loading = (async () => {
      resolveFile();
      if (file) {
        try {
          const data = JSON.parse(await io.readFile(file, 'utf8'));
          if (data?.version !== 1 || !data.sessions || !data.outbox || Array.isArray(data.sessions) || Array.isArray(data.outbox)) {
            throw new Error('invalid');
          }
          if (!data.creations || Array.isArray(data.creations)) data.creations = {};
          if (!data.tombstones || Array.isArray(data.tombstones)) data.tombstones = {};
          for (const [key, record] of Object.entries(data.sessions)) {
            if (!Array.isArray(JSON.parse(key)) || typeof record?.id !== 'string' || typeof record?.cwd !== 'string' || typeof record?.projectId !== 'string') {
              throw new Error('invalid');
            }
          }
          for (const queue of Object.values(data.outbox)) {
            if (!Array.isArray(queue?.items)) throw new Error('invalid');
            for (const item of queue.items) {
              if (['submitting', 'accepted'].includes(item.state)) item.state = 'unknown';
            }
            queue.paused = queue.items.some(item => !['completed', 'abandoned'].includes(item.state));
          }
          data.engineId = data.engineId || engineId;
          data.tombstones = pruneTombstones(data.tombstones);
          state = data;
        } catch (error) {
          if (error.code !== 'ENOENT') {
            throw Object.assign(
              new Error(`${engineId} 会话账本读取失败，已保留文件并禁止新建替代会话`),
              { code: 'ACP_STORE_READ' }
            );
          }
        }
      }
      loaded = true;
    })().finally(() => { loading = null; });
    return loading;
  }

  async function transaction(update) {
    await load();
    const job = saving.catch(() => {}).then(async () => {
      const next = clone(state);
      const result = await update(next);
      next.tombstones = pruneTombstones(next.tombstones);
      if (file) {
        await io.mkdir(path.dirname(file), { recursive: true });
        const temp = file + '.' + crypto.randomUUID() + '.tmp';
        let handle;
        try {
          handle = await io.open(temp, 'wx');
          await handle.writeFile(JSON.stringify(next), 'utf8');
          await handle.sync();
          await handle.close();
          handle = null;
          await io.rename(temp, file);
        } catch (cause) {
          await handle?.close().catch(() => {});
          await io.unlink(temp).catch(() => {});
          throw Object.assign(
            new Error(`${engineId} 会话账本保存失败，本次操作尚未确认`),
            { code: 'ACP_STORE_WRITE', cause }
          );
        }
      }
      state = next;
      return result;
    });
    saving = job;
    return job;
  }

  function isDeleted(nativeSessionId) {
    if (!nativeSessionId || typeof nativeSessionId !== 'string') return false;
    return Boolean(state.tombstones && Object.prototype.hasOwnProperty.call(state.tombstones, nativeSessionId));
  }

  function markDeletedIn(next, nativeSessionId) {
    if (!nativeSessionId || typeof nativeSessionId !== 'string') return;
    if (!next.tombstones || Array.isArray(next.tombstones)) next.tombstones = {};
    next.tombstones[nativeSessionId] = { deletedAt: Date.now() };
    next.tombstones = pruneTombstones(next.tombstones);
  }

  function clearDeletedIn(next, nativeSessionId) {
    if (!nativeSessionId || !next.tombstones) return;
    delete next.tombstones[nativeSessionId];
  }

  function hasSession(nativeSessionId) {
    if (!nativeSessionId || typeof nativeSessionId !== 'string') return false;
    if (isDeleted(nativeSessionId)) return false;
    return Object.values(state.sessions || {}).some(rec => rec?.id === nativeSessionId);
  }

  return {
    load,
    transaction,
    isDeleted,
    markDeletedIn,
    clearDeletedIn,
    hasSession,
    snapshot: () => clone(state),
    flush: () => saving.catch(() => {}),
  };
}

module.exports = { createStore, MAX_TOMBSTONES };
