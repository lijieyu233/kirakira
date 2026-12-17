const { randomUUID } = require('crypto');

const fail = (code, message) => Object.assign(Error(message), { code });
const CHUNK_LIMIT = 20000;
const SENSITIVE_HEADER_RE = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token|x-xsrf-token)$/i;
const SENSITIVE_QUERY_RE = /^(token|access_token|refresh_token|id_token|secret|password|passwd|pwd|api_key|apikey|key|sig|signature|cookie|auth|session)$/i;
const TRACKED_TYPES = new Set(['XHR', 'Fetch', 'EventSource']);
const STATIC_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|otf|css|mp4|webm|m4s|mp3|wav)(?:$|\?)/i;

function isWcAlive(wc) {
  try {
    return !!(wc && (typeof wc.isDestroyed !== 'function' || !wc.isDestroyed()));
  } catch {
    return false;
  }
}

function parseSafeHttpUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    if (u.username || u.password) return null;
    return u;
  } catch {
    return null;
  }
}

function redactUrl(rawUrl) {
  const u = parseSafeHttpUrl(rawUrl);
  if (!u) return '';
  let changed = false;
  for (const key of [...u.searchParams.keys()]) {
    if (SENSITIVE_QUERY_RE.test(key)) {
      u.searchParams.set(key, '[REDACTED]');
      changed = true;
    }
  }
  return changed ? u.toString() : u.href;
}

function redactHeaders(headers) {
  const out = {};
  if (!headers || typeof headers !== 'object') return out;
  for (const [k, v] of Object.entries(headers)) {
    const key = String(k || '').slice(0, 120);
    if (!key) continue;
    out[key] = SENSITIVE_HEADER_RE.test(key)
      ? '[REDACTED]'
      : String(v ?? '').slice(0, 1000);
  }
  return out;
}

function isTextualMime(mimeType) {
  const m = String(mimeType || '').toLowerCase();
  if (!m) return true;
  if (m.startsWith('text/')) return true;
  return /(?:json|javascript|ecmascript|xml|yaml|x-www-form-urlencoded|graphql|ndjson|svg\+xml)/i.test(m);
}

function formatRemoteArg(arg) {
  if (!arg || typeof arg !== 'object') return '';
  if (Object.hasOwn(arg, 'value')) {
    return typeof arg.value === 'string' ? arg.value : JSON.stringify(arg.value);
  }
  if (arg.unserializableValue) return String(arg.unserializableValue);
  if (arg.preview && Array.isArray(arg.preview.properties)) {
    const pairs = arg.preview.properties.slice(0, 8).map(p => `${p.name}: ${p.value ?? p.type}`);
    return `{${pairs.join(', ')}${arg.preview.overflow ? ', ...' : ''}}`;
  }
  return String(arg.description || arg.className || arg.type || '');
}

function createService({ maxRequests = 100, maxConsole = 80, maxBodyChars = 512 * 1024, timeoutMs = 5000 } = {}) {
  const states = new WeakMap();

  function getOrCreateState(wc) {
    let st = states.get(wc);
    if (!st) {
      st = {
        requests: [],
        byCdpId: new Map(),
        inFlightIds: new Set(),
        consoleLogs: [],
        bodySnapshots: new Map(),
        navRevision: 0,
        lastActivityAt: Date.now(),
        bound: false,
        enabling: null,
        domainsReady: false,
      };
      states.set(wc, st);
    }
    return st;
  }

  function pushLimited(arr, item, max) {
    arr.push(item);
    while (arr.length > max) {
      const removed = arr.shift();
      if (removed && removed.cdpRequestId) {
        // Keep map clean via caller if needed
      }
    }
  }

  async function ensureEnabled(wc) {
    if (!isWcAlive(wc)) throw fail('BROWSER_PAGE_CLOSED', '原网页已关闭');
    const st = getOrCreateState(wc);
    const dbg = wc.debugger;
    if (!dbg || typeof dbg.sendCommand !== 'function') return st;
    if (st.domainsReady && (typeof dbg.isAttached !== 'function' || dbg.isAttached())) return st;
    if (st.enabling) return st.enabling;
    st.enabling = (async () => {
      try {
        if (typeof dbg.isAttached === 'function' && !dbg.isAttached() && typeof dbg.attach === 'function') {
          dbg.attach('1.3');
        }
        await Promise.allSettled([
          dbg.sendCommand('Network.enable', {
            maxTotalBufferSize: 16 * 1024 * 1024,
            maxResourceBufferSize: 2 * 1024 * 1024,
          }),
          dbg.sendCommand('Runtime.enable', {}),
          dbg.sendCommand('Log.enable', {}),
        ]);
        st.domainsReady = true;
      } catch {
        // Ignore attach/enable failure in constrained environments
      } finally {
        st.enabling = null;
      }
      return st;
    })();
    return st.enabling;
  }

  function trimRequests(st) {
    while (st.requests.length > maxRequests) {
      const removed = st.requests.shift();
      if (removed?.cdpRequestId && st.byCdpId.get(removed.cdpRequestId) === removed) {
        st.byCdpId.delete(removed.cdpRequestId);
        st.inFlightIds.delete(removed.cdpRequestId);
      }
    }
  }

  function bind(wc) {
    if (!isWcAlive(wc)) return;
    const st = getOrCreateState(wc);
    if (st.bound) return;
    st.bound = true;

    const recordRequest = (cdpId, data) => {
      const rawUrl = data.url || '';
      const safeUrl = redactUrl(rawUrl);
      if (!safeUrl) return null;
      const rec = {
        id: 'bn-' + randomUUID(),
        cdpRequestId: cdpId,
        url: safeUrl,
        method: String(data.method || 'GET').toUpperCase(),
        resourceType: String(data.resourceType || 'Other'),
        status: data.status ?? null,
        statusText: String(data.statusText || ''),
        mimeType: String(data.mimeType || ''),
        ok: typeof data.status === 'number' ? data.status >= 200 && data.status < 400 : null,
        failed: false,
        errorText: '',
        encodedDataLength: 0,
        timestamp: Date.now(),
        completedAt: null,
        requestHeaders: redactHeaders(data.requestHeaders),
        responseHeaders: redactHeaders(data.responseHeaders),
      };
      st.requests.push(rec);
      st.byCdpId.set(cdpId, rec);
      trimRequests(st);
      return rec;
    };

    const onMessage = (_event, method, params = {}) => {
      if (!isWcAlive(wc)) return;
      st.lastActivityAt = Date.now();
      if (method === 'Network.requestWillBeSent') {
        const cdpId = params.requestId;
        const req = params.request || {};
        const type = String(params.type || 'Other');
        const safe = parseSafeHttpUrl(req.url);
        if (!safe) return;
        if (type === 'XHR' || type === 'Fetch') {
          st.inFlightIds.add(cdpId);
        }
        const looksApi = TRACKED_TYPES.has(type)
          || (!STATIC_EXT_RE.test(safe.pathname) && /(?:\/api\/|graphql|\/x\/|\.json(?:$|\?))/i.test(safe.pathname + safe.search));
        if (!looksApi) return;
        const existing = st.byCdpId.get(cdpId);
        if (existing) {
          existing.url = redactUrl(req.url);
          existing.method = String(req.method || existing.method).toUpperCase();
          existing.requestHeaders = redactHeaders(req.headers);
        } else {
          recordRequest(cdpId, {
            url: req.url,
            method: req.method,
            resourceType: type,
            requestHeaders: req.headers,
          });
        }
        return;
      }
      if (method === 'Network.responseReceived') {
        const cdpId = params.requestId;
        const resp = params.response || {};
        let rec = st.byCdpId.get(cdpId);
        const mime = String(resp.mimeType || '');
        if (!rec && /(?:json|graphql|ndjson)/i.test(mime)) {
          rec = recordRequest(cdpId, {
            url: resp.url,
            method: 'GET',
            resourceType: params.type || 'Other',
            status: resp.status,
            statusText: resp.statusText,
            mimeType: mime,
            responseHeaders: resp.headers,
          });
        }
        if (rec) {
          rec.status = typeof resp.status === 'number' ? resp.status : rec.status;
          rec.statusText = String(resp.statusText || rec.statusText || '');
          rec.mimeType = mime || rec.mimeType;
          rec.ok = typeof rec.status === 'number' ? rec.status >= 200 && rec.status < 400 : rec.ok;
          rec.responseHeaders = redactHeaders(resp.headers);
        }
        return;
      }
      if (method === 'Network.loadingFinished') {
        const cdpId = params.requestId;
        st.inFlightIds.delete(cdpId);
        const rec = st.byCdpId.get(cdpId);
        if (rec) {
          rec.encodedDataLength = Number(params.encodedDataLength || 0);
          rec.completedAt = Date.now();
        }
        return;
      }
      if (method === 'Network.loadingFailed') {
        const cdpId = params.requestId;
        st.inFlightIds.delete(cdpId);
        const rec = st.byCdpId.get(cdpId);
        if (rec) {
          rec.failed = true;
          rec.ok = false;
          rec.errorText = String(params.errorText || 'FAILED').slice(0, 300);
          rec.completedAt = Date.now();
        }
        return;
      }
      if (method === 'Runtime.consoleAPICalled') {
        const levelRaw = String(params.type || 'log').toLowerCase();
        const level = levelRaw === 'warning' ? 'warn' : (['log', 'info', 'warn', 'error'].includes(levelRaw) ? levelRaw : 'log');
        const text = (Array.isArray(params.args) ? params.args.map(formatRemoteArg).filter(Boolean).join(' ') : '').slice(0, 2000);
        const topFrame = params.stackTrace?.callFrames?.[0];
        pushLimited(st.consoleLogs, {
          id: 'bc-' + randomUUID(),
          level,
          text,
          url: redactUrl(topFrame?.url || ''),
          line: Number.isFinite(topFrame?.lineNumber) ? topFrame.lineNumber + 1 : undefined,
          timestamp: Date.now(),
        }, maxConsole);
        return;
      }
      if (method === 'Runtime.exceptionThrown') {
        const det = params.exceptionDetails || {};
        const desc = det.exception?.description || det.exception?.value || det.text || 'Uncaught Exception';
        pushLimited(st.consoleLogs, {
          id: 'bc-' + randomUUID(),
          level: 'error',
          text: String(desc).slice(0, 2000),
          url: redactUrl(det.url || ''),
          line: Number.isFinite(det.lineNumber) ? det.lineNumber + 1 : undefined,
          timestamp: Date.now(),
        }, maxConsole);
        return;
      }
      if (method === 'Log.entryAdded') {
        const entry = params.entry || {};
        const levelRaw = String(entry.level || 'info').toLowerCase();
        const level = levelRaw === 'warning' ? 'warn' : (['log', 'info', 'warn', 'error'].includes(levelRaw) ? levelRaw : 'info');
        pushLimited(st.consoleLogs, {
          id: 'bc-' + randomUUID(),
          level,
          text: String(entry.text || '').slice(0, 2000),
          url: redactUrl(entry.url || ''),
          line: Number.isFinite(entry.lineNumber) ? entry.lineNumber + 1 : undefined,
          timestamp: Date.now(),
        }, maxConsole);
      }
    };

    const onDetach = () => {
      st.domainsReady = false;
    };

    const onStartNav = (_e, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) {
        st.navRevision++;
        st.requests = [];
        st.byCdpId.clear();
        st.inFlightIds.clear();
        st.consoleLogs = [];
        st.bodySnapshots.clear();
        st.lastActivityAt = Date.now();
      }
    };

    try {
      if (wc.debugger && typeof wc.debugger.on === 'function') {
        wc.debugger.on('message', onMessage);
        wc.debugger.on('detach', onDetach);
      }
    } catch {}

    if (typeof wc.on === 'function') {
      wc.on('did-start-navigation', onStartNav);
    }

    if (typeof wc.once === 'function') {
      wc.once('destroyed', () => {
        st.requests = [];
        st.byCdpId.clear();
        st.inFlightIds.clear();
        st.consoleLogs = [];
        st.bodySnapshots.clear();
        try {
          if (typeof wc.isDestroyed === 'function' && !wc.isDestroyed() && wc.debugger?.removeListener) {
            wc.debugger.removeListener('message', onMessage);
            wc.debugger.removeListener('detach', onDetach);
          }
        } catch {}
      });
    }

    void ensureEnabled(wc).catch(() => {});
  }

  function pendingCount(wc) {
    const st = states.get(wc);
    if (!st) return 0;
    return st.inFlightIds.size;
  }

  function lastActivityAt(wc) {
    const st = states.get(wc);
    return st ? st.lastActivityAt : 0;
  }

  async function list(wc, { url_contains, method, status_min, status_max, limit = 30 } = {}) {
    if (!isWcAlive(wc)) throw fail('BROWSER_PAGE_CLOSED', '原网页已关闭');
    bind(wc);
    const st = await ensureEnabled(wc);
    const needle = url_contains ? String(url_contains).toLowerCase() : '';
    const methodFilter = method ? String(method).toUpperCase() : '';
    const maxItems = Math.max(1, Math.min(50, Number(limit) || 30));

    const filtered = [];
    for (let i = st.requests.length - 1; i >= 0; i--) {
      const r = st.requests[i];
      if (needle && !r.url.toLowerCase().includes(needle)) continue;
      if (methodFilter && r.method !== methodFilter) continue;
      if (Number.isInteger(status_min) && (typeof r.status !== 'number' || r.status < status_min)) continue;
      if (Number.isInteger(status_max) && (typeof r.status !== 'number' || r.status > status_max)) continue;
      filtered.push({
        id: r.id,
        url: r.url.slice(0, 1024),
        method: r.method,
        resourceType: r.resourceType,
        status: r.status,
        statusText: r.statusText,
        mimeType: r.mimeType,
        ok: r.ok,
        failed: r.failed,
        errorText: r.errorText || undefined,
        encodedDataLength: r.encodedDataLength,
        timestamp: r.timestamp,
        requestHeaders: r.requestHeaders,
        responseHeaders: r.responseHeaders,
      });
      if (filtered.length >= maxItems) break;
    }
    return {
      ok: true,
      url: typeof wc.getURL === 'function' ? wc.getURL() : '',
      totalRecorded: st.requests.length,
      inFlight: st.inFlightIds.size,
      requests: filtered,
      note: '请求列表与响应头已自动脱敏。传入 request_id 可分页读取响应体。',
    };
  }

  function sliceBody(cached, cursor) {
    if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > cached.text.length || cursor > cached.readThrough) {
      return { ok: false, errorCode: 'BROWSER_CURSOR_INVALID', error: '续读位置无效，请使用已返回的 nextCursor' };
    }
    let end = Math.min(cached.text.length, cursor + CHUNK_LIMIT);
    if (end < cached.text.length && /[\uD800-\uDBFF]/.test(cached.text[end - 1])) end--;
    const hasMore = end < cached.text.length;
    cached.readThrough = Math.max(cached.readThrough, end);
    return {
      ok: true,
      requestId: cached.requestId,
      url: cached.url,
      status: cached.status,
      mimeType: cached.mimeType,
      formatted: cached.formatted,
      snapshot: cached.snapshot,
      body: cached.text.slice(cursor, end),
      cursor,
      nextCursor: end,
      totalChars: cached.text.length,
      hasMore,
      sourceLimited: cached.sourceLimited,
      complete: !hasMore && !cached.sourceLimited,
      truncated: hasMore || cached.sourceLimited,
    };
  }

  async function readBody(wc, { request_id, snapshot, cursor } = {}) {
    if (!isWcAlive(wc)) throw fail('BROWSER_PAGE_CLOSED', '原网页已关闭');
    bind(wc);
    const st = await ensureEnabled(wc);
    if (snapshot) {
      const cached = st.bodySnapshots.get(snapshot);
      if (!cached || cached.wc !== wc || cached.revision !== st.navRevision) {
        throw fail('BROWSER_SNAPSHOT_CHANGED', '接口响应快照已失效，请重新获取网络列表');
      }
      if (request_id && cached.requestId !== request_id) {
        throw fail('INVALID_TOOL_ARGS', '续读响应体不能更换 request_id');
      }
      return sliceBody(cached, cursor);
    }

    const rec = st.requests.find(r => r.id === request_id);
    if (!rec) throw fail('BROWSER_NETWORK_NOT_FOUND', '未找到对应网络请求，请先调用 browser_network 获取最新列表');
    if (!isTextualMime(rec.mimeType)) {
      throw fail('BROWSER_BINARY_RESPONSE', '该响应为非文本/二进制内容（' + (rec.mimeType || 'unknown') + '），不支持文本读取');
    }

    const dbg = wc.debugger;
    if (!dbg || typeof dbg.sendCommand !== 'function') {
      throw fail('BROWSER_UNAVAILABLE', '网页调试通道不可用，无法读取响应体');
    }
    if (typeof dbg.isAttached === 'function' && !dbg.isAttached()) dbg.attach('1.3');

    let timer;
    let res;
    try {
      res = await Promise.race([
        dbg.sendCommand('Network.getResponseBody', { requestId: rec.cdpRequestId }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(fail('BROWSER_TIMEOUT', '读取接口响应体超时')), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }

    let rawText = String(res?.body || '');
    if (res?.base64Encoded) {
      try {
        rawText = Buffer.from(rawText, 'base64').toString('utf8');
      } catch {
        throw fail('BROWSER_BINARY_RESPONSE', '响应体解码失败，可能为二进制内容');
      }
    }

    let formatted = 'text';
    let text = rawText;
    if (/json|graphql/i.test(rec.mimeType) || /^\s*[\[{]/.test(rawText)) {
      try {
        const parsed = JSON.parse(rawText);
        text = JSON.stringify(parsed, null, 2);
        formatted = 'json';
      } catch {}
    }

    let sourceLimited = false;
    if (text.length > maxBodyChars) {
      text = text.slice(0, maxBodyChars);
      sourceLimited = true;
    }

    const snapId = 'bn-snap-' + randomUUID();
    const cached = {
      snapshot: snapId,
      wc,
      revision: st.navRevision,
      requestId: rec.id,
      url: rec.url,
      status: rec.status,
      mimeType: rec.mimeType,
      formatted,
      text,
      sourceLimited,
      readThrough: 0,
    };
    st.bodySnapshots.set(snapId, cached);
    while (st.bodySnapshots.size > 16) st.bodySnapshots.delete(st.bodySnapshots.keys().next().value);
    return sliceBody(cached, 0);
  }

  async function consoleList(wc, { level = 'all', query, limit = 50 } = {}) {
    if (!isWcAlive(wc)) throw fail('BROWSER_PAGE_CLOSED', '原网页已关闭');
    bind(wc);
    const st = await ensureEnabled(wc);
    const lvl = String(level || 'all').toLowerCase();
    const needle = query ? String(query).toLowerCase() : '';
    const maxItems = Math.max(1, Math.min(100, Number(limit) || 50));

    const logs = [];
    for (let i = st.consoleLogs.length - 1; i >= 0; i--) {
      const item = st.consoleLogs[i];
      if (lvl !== 'all' && item.level !== lvl) continue;
      if (needle && !item.text.toLowerCase().includes(needle)) continue;
      logs.push(item);
      if (logs.length >= maxItems) break;
    }
    return {
      ok: true,
      url: typeof wc.getURL === 'function' ? wc.getURL() : '',
      totalRecorded: st.consoleLogs.length,
      logs,
    };
  }

  return {
    bind,
    ensureEnabled,
    list,
    readBody,
    consoleList,
    pendingCount,
    lastActivityAt,
  };
}

module.exports = { createService, redactHeaders, redactUrl };
