'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const {
  TOOLKIT_CATALOG,
  normalizeToolkitPolicy,
  isReadOnlyTool,
  getWorkbenchToolDomain,
} = require('../ai/ai-tool-router');

const MCP_SERVER_NAME = 'kirakira';
const SUPPORTED_PROTOCOLS = new Set(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 100 * 1024;

// 严格跟随 5 个渲染工具模块对外导出的精确 schema（单一真源：7 域 / 56 工具，不含内部 project_tree）
function loadPublicToolSchemaMap() {
  const modules = [
    require('../../../renderer/ai-browser-tools'),
    require('../../../renderer/ai-ssh-tools'),
    require('../../../renderer/ai-launch-tools'),
    require('../../../renderer/ai-project-tools'),
    require('../../../renderer/ai-workbench-tools'),
  ];
  const map = new Map();
  for (const mod of modules) {
    for (const tool of (mod?.tools || [])) {
      const name = tool?.function?.name;
      if (name) map.set(name, tool);
    }
  }
  return map;
}

const PROJECT_BOUND_TOOLS = new Set([
  'editor_state',
  'outline_read',
  'outline_section',
  'study_open_artifact',
]);

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function truncateUtf8(text, maxBytes = MAX_OUTPUT_BYTES) {
  const str = String(text ?? '');
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str;
  const suffix = '\n...(输出超出 100 KiB 预算已截断)';
  const limit = Math.max(0, maxBytes - Buffer.byteLength(suffix, 'utf8'));
  const rawBuf = Buffer.from(str, 'utf8');
  let end = limit;
  let dropped = 0;
  // 退回至多字节 UTF-8 字符首字节，仅在字符被截断时才丢弃该字符
  while (end > 0 && (rawBuf[end - 1] & 0xc0) === 0x80) {
    end--;
    dropped++;
  }
  let cut = limit;
  if (end > 0 && (rawBuf[end - 1] & 0x80) !== 0) {
    const lead = rawBuf[end - 1];
    const need = (lead & 0xe0) === 0xc0 ? 2 : (lead & 0xf0) === 0xe0 ? 3 : (lead & 0xf8) === 0xf0 ? 4 : 1;
    if (dropped + 1 < need) {
      cut = end - 1;
    }
  }
  return rawBuf.subarray(0, cut).toString('utf8') + suffix;
}

function stripKirakiraMcpPrefix(rawName) {
  const name = String(rawName || '').trim().replace(/^Run\s+/i, '');
  const match = /^mcp(?:__|_)kirakira(?:__|_)(.+)$/i.exec(name);
  return match ? match[1] : null;
}

function createAcpWorkbenchMcp({
  getToolkitPolicy = () => ({}),
  dispatchTool,
} = {}) {
  const schemaMap = loadPublicToolSchemaMap();
  const serverToken = crypto.randomBytes(32).toString('hex'); // 64-hex, strictly in-memory
  const sessions = new Map(); // sessionKey -> { key, engineId, sessionToken, pageContext, activeRun }
  let server = null;
  let starting = null;
  let disposed = false;
  let policyVer = 1;

  function policySnapshot() {
    let raw = {};
    try { raw = getToolkitPolicy?.() || {}; } catch {}
    return normalizeToolkitPolicy(raw);
  }

  function hasAnyEnabledDomain() {
    const policy = policySnapshot();
    return Object.values(policy).some(v => v !== 'disabled');
  }

  function isKnownKirakiraMcpTool(rawName) {
    const base = stripKirakiraMcpPrefix(rawName);
    if (!base) return false;
    return schemaMap.has(base) && Boolean(getWorkbenchToolDomain(base));
  }

  function listAllowedTools(session) {
    const policy = policySnapshot();
    const projectAllowed = session?.pageContext?.projectContext !== false;
    const out = [];
    for (const tk of Object.values(TOOLKIT_CATALOG)) {
      const domPolicy = policy[tk.domain] || 'enabled';
      if (domPolicy === 'disabled') continue;
      for (const routerTool of tk.tools) {
        const name = routerTool.function.name;
        const spec = schemaMap.get(name);
        if (!spec) continue;
        if (!projectAllowed && PROJECT_BOUND_TOOLS.has(name)) continue;
        if (domPolicy === 'readonly' && !isReadOnlyTool(name)) continue;
        out.push({
          name,
          description: spec.function.description,
          inputSchema: spec.function.parameters,
        });
      }
    }
    return out;
  }

  function findSessionByToken(headerToken) {
    if (typeof headerToken !== 'string' || !headerToken) return null;
    let matched = null;
    for (const entry of sessions.values()) {
      // 始终常量时间遍历比较，避免 Map.get(token) 提前短路泄漏时序
      if (constantTimeEqual(headerToken, entry.sessionToken)) {
        matched = entry;
      }
    }
    return matched;
  }

  function sendJson(res, status, body) {
    if (res.writableEnded || res.destroyed) return;
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  }

  async function handleRequest(req, res) {
    if (disposed || !server) return sendJson(res, 503);
    const port = server.address()?.port;
    if (req.url !== '/mcp') return sendJson(res, 404);
    if (req.method !== 'POST') return sendJson(res, 405);
    if (!port || req.headers.host !== `127.0.0.1:${port}`) return sendJson(res, 404);
    if (req.headers.origin !== undefined) return sendJson(res, 403);

    const authHeader = String(req.headers.authorization || '');
    const bearerMatch = /^Bearer ([a-f0-9]{64})$/.exec(authHeader);
    if (!bearerMatch || !constantTimeEqual(bearerMatch[1], serverToken)) {
      return sendJson(res, 403);
    }

    const sessionTokenHeader = String(req.headers['x-myide-session'] || '');
    const session = findSessionByToken(sessionTokenHeader);
    if (!session) return sendJson(res, 403);

    const chunks = [];
    let byteCount = 0;
    try {
      for await (const chunk of req) {
        byteCount += chunk.length;
        if (byteCount > MAX_BODY_BYTES) return sendJson(res, 413);
        chunks.push(chunk);
      }
    } catch {
      return sendJson(res, 400);
    }

    let rpc;
    try {
      rpc = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return sendJson(res, 400);
    }
    if (!rpc || typeof rpc !== 'object' || Array.isArray(rpc) || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
      return sendJson(res, 400);
    }
    if (!Object.hasOwn(rpc, 'id') || rpc.id === undefined) {
      return sendJson(res, 202);
    }
    if (rpc.id !== null && typeof rpc.id !== 'string' && !Number.isSafeInteger(rpc.id)) {
      return sendJson(res, 400);
    }

    const reply = result => sendJson(res, 200, { jsonrpc: '2.0', id: rpc.id, result });
    const replyError = (code, message) => sendJson(res, 200, { jsonrpc: '2.0', id: rpc.id, error: { code, message } });

    if (rpc.method === 'initialize') {
      const requested = rpc.params?.protocolVersion;
      return reply({
        protocolVersion: SUPPORTED_PROTOCOLS.has(requested) ? requested : '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: MCP_SERVER_NAME, version: '1.0.0' },
      });
    }
    if (rpc.method === 'ping') return reply({});
    if (rpc.method === 'tools/list') {
      return reply({ tools: listAllowedTools(session) });
    }
    if (rpc.method === 'tools/call') {
      const activeRun = session.activeRun;
      if (!activeRun || activeRun.settled || activeRun.abortController?.signal?.aborted) {
        return replyError(-32000, '当前会话没有正在运行的 KiraKira 请求');
      }
      const toolName = String(rpc.params?.name || '').trim();
      const args = rpc.params?.arguments ?? {};
      if (!args || typeof args !== 'object' || Array.isArray(args)) {
        return replyError(-32602, '工具参数必须是 JSON 对象');
      }
      const domain = getWorkbenchToolDomain(toolName);
      if (!domain || !schemaMap.has(toolName)) {
        return replyError(-32601, `未知或已下线的工作台工具：${toolName}`);
      }
      if (session.pageContext?.projectContext === false && PROJECT_BOUND_TOOLS.has(toolName)) {
        return reply({
          isError: true,
          content: [{ type: 'text', text: `当前页面不附带项目上下文，禁止调用 ${toolName}` }],
        });
      }
      const policy = policySnapshot();
      const domPolicy = policy[domain] || 'enabled';
      if (domPolicy === 'disabled') {
        return reply({
          isError: true,
          content: [{ type: 'text', text: `工作台工具域 ${domain} 已在设置中关闭，禁止调用 ${toolName}` }],
        });
      }
      const isRead = isReadOnlyTool(toolName, args);
      if (domPolicy === 'readonly' && !isRead) {
        return reply({
          isError: true,
          content: [{ type: 'text', text: `工作台工具域 ${domain} 当前为仅只读，禁止执行写入或副作用操作 ${toolName}` }],
        });
      }
      if (typeof dispatchTool !== 'function') {
        return reply({
          isError: true,
          content: [{ type: 'text', text: '主窗口未挂载工作台工具执行通道' }],
        });
      }

      const callId = `${activeRun.requestId}:acp:${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
      const isRunCancelled = () => disposed || session.activeRun !== activeRun || activeRun.settled || activeRun.abortController?.signal?.aborted;
      const runDispatch = async () => {
        if (isRunCancelled()) return { __cancelled: true };
        return dispatchTool({
          engineId: session.engineId,
          sessionKey: session.key,
          sessionId: activeRun.sessionId,
          requestId: activeRun.requestId,
          authContext: activeRun.authContext,
          callId,
          name: toolName,
          args,
          isWrite: !isRead,
          signal: activeRun.abortController.signal,
        });
      };
      let resData;
      try {
        if (isRead) {
          resData = await runDispatch();
        } else {
          const prev = session.writeQueue || Promise.resolve();
          const current = prev.then(runDispatch, runDispatch);
          session.writeQueue = current.then(() => undefined, () => undefined);
          resData = await current;
        }
      } catch (err) {
        if (isRunCancelled()) {
          return replyError(-32000, '请求已中止，结果已丢弃');
        }
        return reply({
          isError: true,
          content: [{ type: 'text', text: truncateUtf8(err?.message || '工作台工具执行失败') }],
        });
      }

      if (resData?.__cancelled || isRunCancelled()) {
        return replyError(-32000, '请求已中止，结果已丢弃');
      }
      const ok = resData?.ok === true;
      const rawText = typeof resData?.text === 'string'
        ? resData.text
        : (resData?.error ? String(resData.error) : JSON.stringify(resData ?? {}));
      return reply({
        isError: !ok,
        content: [{ type: 'text', text: truncateUtf8(rawText || (ok ? '操作完成' : '操作失败')) }],
      });
    }
    return replyError(-32601, `不支持的 MCP 方法：${rpc.method}`);
  }

  async function ensureStarted() {
    if (disposed) throw new Error('ACP 工作台 MCP 服务已关闭');
    if (server?.listening) return server.address().port;
    if (starting) return starting;
    starting = new Promise((resolve, reject) => {
      const next = http.createServer((req, res) => {
        void handleRequest(req, res);
      });
      next.headersTimeout = 5000;
      next.requestTimeout = 10000;
      next.maxConnections = 32;
      next.once('error', err => {
        starting = null;
        reject(err);
      });
      next.listen(0, '127.0.0.1', () => {
        server = next;
        starting = null;
        resolve(server.address().port);
      });
    });
    return starting;
  }

  function registerSession(key, { engineId, pageContext = null } = {}) {
    if (!server?.listening) throw new Error('ACP 工作台 MCP 服务尚未启动');
    const port = server.address().port;
    let entry = sessions.get(key);
    if (!entry) {
      entry = {
        key,
        engineId: String(engineId || ''),
        sessionToken: crypto.randomBytes(24).toString('hex'), // 48-hex, strictly in-memory
        pageContext,
        activeRun: null,
        writeQueue: Promise.resolve(),
      };
      sessions.set(key, entry);
    } else {
      if (engineId) entry.engineId = String(engineId);
      if (pageContext !== undefined) entry.pageContext = pageContext;
    }
    return {
      serverConfig: {
        type: 'http',
        name: MCP_SERVER_NAME,
        url: `http://127.0.0.1:${port}/mcp`,
        headers: [
          { name: 'Authorization', value: `Bearer ${serverToken}` },
          { name: 'X-MyIDE-Session', value: entry.sessionToken },
        ],
      },
      policyVersion: policyVer,
    };
  }

  function updateSessionPage(key, pageContext) {
    const entry = sessions.get(key);
    if (entry) entry.pageContext = pageContext || null;
  }

  function hasSession(key) {
    return sessions.has(key);
  }

  function activateRun(key, { requestId, sessionId, authContext, abortController }) {
    const entry = sessions.get(key);
    if (!entry) return false;
    entry.activeRun = {
      requestId,
      sessionId,
      authContext,
      abortController: abortController || new AbortController(),
      settled: false,
    };
    return true;
  }

  function deactivateRun(key, requestId) {
    const entry = sessions.get(key);
    if (!entry?.activeRun) return;
    if (requestId && entry.activeRun.requestId !== requestId) return;
    const run = entry.activeRun;
    run.settled = true;
    try {
      if (!run.abortController.signal.aborted) run.abortController.abort();
    } catch {}
    entry.activeRun = null;
  }

  function revokeSession(key) {
    const entry = sessions.get(key);
    if (!entry) return;
    if (entry.activeRun) deactivateRun(key, entry.activeRun.requestId);
    sessions.delete(key);
  }

  function bumpPolicyVersion() {
    policyVer++;
    return policyVer;
  }

  async function dispose() {
    disposed = true;
    for (const key of [...sessions.keys()]) revokeSession(key);
    const activeServer = server;
    server = null;
    if (activeServer) {
      try { activeServer.closeIdleConnections?.(); } catch {}
      try { activeServer.closeAllConnections?.(); } catch {}
      await new Promise(resolve => {
        try { activeServer.close(() => resolve()); } catch { resolve(); }
      });
    }
  }

  return {
    serverName: MCP_SERVER_NAME,
    ensureStarted,
    hasAnyEnabledDomain,
    isKnownKirakiraMcpTool,
    stripKirakiraMcpPrefix,
    registerSession,
    updateSessionPage,
    hasSession,
    activateRun,
    deactivateRun,
    revokeSession,
    policyVersion: () => policyVer,
    bumpPolicyVersion,
    listAllowedTools,
    dispose,
    _internal: {
      schemaMap,
      getPort: () => server?.address?.()?.port || null,
      getServer: () => server,
      sessions,
    },
  };
}

module.exports = {
  MCP_SERVER_NAME,
  SUPPORTED_PROTOCOLS,
  MAX_BODY_BYTES,
  MAX_OUTPUT_BYTES,
  truncateUtf8,
  stripKirakiraMcpPrefix,
  createAcpWorkbenchMcp,
};
