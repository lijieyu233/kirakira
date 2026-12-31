'use strict';

const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { getProvider } = require('./providers');
const { createStore } = require('./acp-cli-store');
const { AcpTransport } = require('./acp-transport');
const acpPermissions = require('./acp-permissions');
const {
  resolveCliExecutable,
  resolveProxyEnvironment,
  spawnAcpCli,
  probeAcpCli,
  stopChildProcess,
  normalizeProxyUrl,
} = require('./acp-cli-runtime');

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 256;
const ALLOWED_IMAGE_MIME = /^image\/(?:png|jpeg|jpg|webp|gif)$/i;

function boundedMapSet(map, key, value, max = MAX_CACHE_ENTRIES) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}
const norm = value => (process.platform === 'win32'
  ? path.normalize(String(value || '')).replace(/^\\\\\?\\/, '').toLowerCase()
  : path.normalize(String(value || '')));

function fail(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function compactTurnUpdate(update) {
  if (!update || typeof update !== 'object') return update;
  if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') return update;
  const out = { ...update };
  for (const field of ['rawInput', 'rawOutput']) {
    if (out[field] === undefined || out[field] === null) continue;
    const val = out[field];
    const encoded = typeof val === 'string' ? val : JSON.stringify(val);
    if (typeof encoded === 'string' && Buffer.byteLength(encoded) > 4096) {
      out[field] = typeof val === 'string' ? val.slice(0, 2048) + '…' : { _truncated: true, bytes: Buffer.byteLength(encoded) };
    }
  }
  if (Array.isArray(out.content)) {
    out.content = out.content.map(block => {
      if (!block || typeof block !== 'object') return block;
      if (block.type === 'diff' && (String(block.oldText || '').length + String(block.newText || '').length) > 2048) {
        return { type: 'diff', path: block.path, truncated: true };
      }
      if (block.type === 'text' && typeof block.text === 'string' && block.text.length > 2048) {
        return { ...block, text: block.text.slice(0, 2048) + '…', truncated: true };
      }
      return block;
    });
  }
  return out;
}

function extractValidUsage(update) {
  if (!update || update.sessionUpdate !== 'usage_update') return null;
  if (!Number.isFinite(update.used) || !Number.isFinite(update.size)) return null;
  if (update.used < 0 || update.size <= 0) return null;
  return { sessionUpdate: 'usage_update', used: update.used, size: update.size };
}

function normalizeAvailableCommands(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rawName = typeof item.name === 'string' ? item.name.trim().replace(/^\/+/, '') : '';
    if (!/^[^\s\x00-\x1f\x7f/]{1,64}$/.test(rawName)) continue;
    const key = rawName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name: rawName,
      description: typeof item.description === 'string' ? item.description.trim().slice(0, 300) : '',
      ...(typeof item.input?.hint === 'string' && item.input.hint.trim()
        ? { inputHint: item.input.hint.trim().slice(0, 120) }
        : {}),
    });
    if (out.length >= 64) break;
  }
  return out;
}

// Normalize ACP configOptions + models + modes into one unified option array.
// Always strips elevated modes (bypass_permissions, fullAccess, yolo, dontAsk, etc.) from ordinary mode selector.
function normalizeSessionConfig(sessionResult = {}) {
  const options = [];
  const seenIds = new Set();
  const rawConfig = Array.isArray(sessionResult.configOptions) ? sessionResult.configOptions : [];
  for (const opt of rawConfig) {
    if (!opt || typeof opt !== 'object' || !opt.id) continue;
    const category = opt.category || opt.id;
    // Skip sandbox/multitask internal toggles unless relevant; keep model, thought_level, mode.
    if (!['model', 'thought_level', 'reasoning', 'reasoning_effort', 'mode'].includes(category)
        && !['model', 'thought_level', 'mode'].includes(opt.id)) {
      continue;
    }
    let choices = Array.isArray(opt.options) ? opt.options.map(c => ({
      value: String(c.value ?? c.id ?? ''),
      name: String(c.name ?? c.label ?? c.value ?? ''),
      ...(c.description ? { description: String(c.description) } : {}),
    })) : [];
    if (category === 'mode' || opt.id === 'mode') {
      choices = choices.filter(c => !acpPermissions.isElevatedAcpMode(c.value));
    }
    if (!choices.length) continue;
    const currentValue = acpPermissions.isElevatedAcpMode(String(opt.currentValue || '')) && (category === 'mode' || opt.id === 'mode')
      ? (choices[0]?.value || '')
      : String(opt.currentValue ?? '');
    options.push({
      id: opt.id,
      configId: opt.id,
      category,
      name: String(opt.name || opt.id),
      currentValue,
      options: choices,
      via: 'configOption',
    });
    seenIds.add(category);
  }

  if (!seenIds.has('model') && Array.isArray(sessionResult.models?.availableModels) && sessionResult.models.availableModels.length) {
    options.push({
      id: 'model',
      configId: 'model',
      category: 'model',
      name: 'Model',
      currentValue: String(sessionResult.models.currentModelId || sessionResult.models.availableModels[0].modelId || ''),
      options: sessionResult.models.availableModels.map(m => ({
        value: String(m.modelId || m.id || ''),
        name: String(m.name || m.modelId || ''),
        ...(m.description ? { description: String(m.description) } : {}),
      })),
      via: 'models',
    });
  }

  if (!seenIds.has('mode') && Array.isArray(sessionResult.modes?.availableModes) && sessionResult.modes.availableModes.length) {
    const safeModes = sessionResult.modes.availableModes
      .filter(m => !acpPermissions.isElevatedAcpMode(String(m.id || m.modeId || '')))
      .map(m => ({
        value: String(m.id || m.modeId || ''),
        name: String(m.name || m.id || ''),
        ...(m.description ? { description: String(m.description) } : {}),
      }));
    if (safeModes.length) {
      const rawCur = String(sessionResult.modes.currentModeId || '');
      options.push({
        id: 'mode',
        configId: 'mode',
        category: 'mode',
        name: 'Mode',
        currentValue: acpPermissions.isElevatedAcpMode(rawCur) ? safeModes[0].value : rawCur,
        options: safeModes,
        via: 'modes',
      });
    }
  }

  return options;
}

function parseDataUrlImage(url) {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(url || '').trim());
  if (!m) return null;
  const mimeType = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
  if (!ALLOWED_IMAGE_MIME.test(mimeType)) return null;
  const data = m[2].replace(/\s+/g, '');
  return { mimeType, data };
}

function promptBlocksFromMessages(messages, { allowImage = false } = {}) {
  const latest = Array.isArray(messages) ? messages.findLast(m => m?.role === 'user') : null;
  if (!latest) throw fail('ACP_INPUT', '没有用户请求');
  const raw = typeof latest.content === 'string' ? [{ type: 'text', text: latest.content }] : (latest.content || []);
  const blocks = [];
  let imageBytes = 0;

  // Include editor selection / file context chips attached via _dshAttachments
  if (Array.isArray(latest._dshAttachments) && latest._dshAttachments.length) {
    for (const att of latest._dshAttachments) {
      if (!att || typeof att !== 'object') continue;
      const attPath = String(att.path || att.name || '附件').trim();
      const attContent = typeof att.content === 'string' ? att.content : (typeof att.text === 'string' ? att.text : '');
      if (attContent) {
        blocks.push({ type: 'text', text: `[附带上下文: ${attPath}]\n${attContent}` });
      }
    }
  }

  for (const part of raw) {
    if (part?.type === 'text' && typeof part.text === 'string') {
      if (part.text) blocks.push({ type: 'text', text: part.text });
    } else if (part?.type === 'image' && typeof part.data === 'string' && typeof part.mimeType === 'string') {
      if (!allowImage) {
        throw fail('ACP_IMAGE_UNSUPPORTED', '当前 CLI 不支持图片输入，请移除图片后发送');
      }
      imageBytes += Buffer.byteLength(part.data);
      if (imageBytes > MAX_IMAGE_BYTES) {
        throw fail('ACP_IMAGE_LIMIT', '图片总大小超过 8MB 限制');
      }
      blocks.push({ type: 'image', mimeType: part.mimeType, data: part.data });
    } else if (part?.type === 'image_url' && typeof part.image_url?.url === 'string') {
      if (!allowImage) {
        throw fail('ACP_IMAGE_UNSUPPORTED', '当前 CLI 不支持图片输入，请移除图片后发送');
      }
      const parsed = parseDataUrlImage(part.image_url.url);
      if (!parsed) {
        throw fail('ACP_IMAGE_INVALID', '图片格式不受支持，仅支持 PNG / JPEG / WebP / GIF');
      }
      imageBytes += Buffer.byteLength(parsed.data);
      if (imageBytes > MAX_IMAGE_BYTES) {
        throw fail('ACP_IMAGE_LIMIT', '图片总大小超过 8MB 限制');
      }
      blocks.push({ type: 'image', mimeType: parsed.mimeType, data: parsed.data });
    }
  }
  if (!blocks.length) throw fail('ACP_INPUT', '消息内容为空');
  return blocks;
}

function promptTextSummary(messages) {
  const latest = Array.isArray(messages) ? messages.findLast(m => m?.role === 'user') : null;
  if (!latest) return '';
  if (typeof latest.content === 'string') return latest.content.trim().slice(0, 120);
  const textPart = (latest.content || []).find(p => p?.type === 'text' && typeof p.text === 'string');
  return textPart ? textPart.text.trim().slice(0, 120) : '';
}

function createService({
  engineId,
  dataDir,
  resolveSystemProxy,
  sharedHost,
  onEvent,
  getPermissionMode,
  getIdleTimeoutMs = () => 30 * 60 * 1000,
  workbenchMcp = null,
  spawnImpl,
  resolveExecImpl = resolveCliExecutable,
  probeImpl = probeAcpCli,
} = {}) {
  const provider = getProvider(engineId);
  const storeFile = () => {
    const dir = typeof dataDir === 'function' ? dataDir() : dataDir;
    return dir ? path.join(dir, 'store.json') : null;
  };
  const store = createStore(storeFile, { engineId: provider.id });

  const workers = new Map(); // norm(cwd) -> { key, cwd, child, transport, initResult, configFingerprint, sessions: Map, ... }
  const pendingWorkers = new Map(); // norm(cwd) -> { fp, promise }
  const activeRuns = new Map(); // requestId -> { scope, worker, nativeSessionId, emit, aborted, settled, cancelSent }
  const pendingPermissions = new Map(); // id -> { scope, req, options, canAllow, toolCall, signal, resolve, reject }
  const commandsCache = new Map(); // nativeSessionId -> commands[]
  const loadingCaptures = new Map(); // nativeSessionId -> { messages: [] }
  let cliStopped = false;
  let disposed = false;

  const isWorkerBusy = worker => (
    [...activeRuns.values()].some(r => r.worker === worker && !r.settled)
    || [...pendingPermissions.values()].some(entry => entry.worker === worker)
    || [...loadingCaptures.values()].some(cap => cap.worker === worker)
  );

  function clearIdleTimer(worker) {
    if (worker?.idleTimer) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = null;
    }
  }

  function resolveIdleMs() {
    const raw = typeof getIdleTimeoutMs === 'function' ? getIdleTimeoutMs() : getIdleTimeoutMs;
    const ms = Number(raw);
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }

  function scheduleIdleTimer(worker) {
    clearIdleTimer(worker);
    if (!worker || disposed || worker.transport?.closed) return;
    const idleMs = resolveIdleMs();
    if (!idleMs) return;
    const elapsed = Date.now() - (worker.lastUsedAt || Date.now());
    const delay = Math.max(50, idleMs - elapsed);
    worker.idleTimer = setTimeout(async () => {
      worker.idleTimer = null;
      if (disposed || workers.get(worker.key) !== worker || worker.transport?.closed) return;
      if (isWorkerBusy(worker)) {
        worker.lastUsedAt = Date.now();
        scheduleIdleTimer(worker);
        return;
      }
      const curIdleMs = resolveIdleMs();
      if (!curIdleMs) return;
      if (Date.now() - (worker.lastUsedAt || 0) < curIdleMs - 40) {
        scheduleIdleTimer(worker);
        return;
      }
      await destroyWorker(worker);
      emitGlobal({ type: 'idleReclaimed', cwd: worker.cwd });
    }, delay);
    worker.idleTimer.unref?.();
  }

  function touchWorker(worker) {
    if (!worker) return;
    worker.lastUsedAt = Date.now();
    scheduleIdleTimer(worker);
  }

  function refreshIdleTimers() {
    for (const w of [...workers.values()]) scheduleIdleTimer(w);
  }

  const sessionKey = (cwd, sessionId) => JSON.stringify([norm(cwd), String(sessionId || '')]);
  const isCatalogId = id => typeof id === 'string' && (id === `${provider.id}-catalog` || id.endsWith('-catalog'));
  const currentPermMode = () => {
    const raw = typeof getPermissionMode === 'function' ? getPermissionMode() : acpPermissions.defaultMode;
    return acpPermissions.valid(raw) ? raw : acpPermissions.defaultMode;
  };

  function configFingerprint(cfg = {}, permMode = currentPermMode()) {
    return JSON.stringify({
      path: String(cfg?.[provider.pathCfgKey] || '').trim(),
      proxy: String(cfg?.[provider.proxyCfgKey] || '').trim(),
      perm: permMode,
      extras: provider.configFingerprintExtras(cfg),
    });
  }

  function emitGlobal(payload) {
    if (disposed) return;
    try { onEvent?.({ engine: provider.id, ...payload }); } catch {}
  }

  function buildCapabilities(initResult = {}) {
    const agentCaps = initResult?.agentCapabilities || {};
    const promptCaps = agentCaps.promptCapabilities || {};
    const mcpCaps = agentCaps.mcpCapabilities || {};
    return {
      send: true,
      loadSession: agentCaps.loadSession === true,
      listSessions: Boolean(agentCaps.sessionCapabilities?.list),
      forkSession: Boolean(agentCaps.sessionCapabilities?.fork),
      resumeSession: Boolean(agentCaps.sessionCapabilities?.resume),
      image: promptCaps.image === true,
      embeddedContext: promptCaps.embeddedContext === true,
      steering: provider.supportsSteering === true || initResult?._meta?.steering?.supported === true,
      mcpCapabilities: {
        http: mcpCaps.http === true,
        sse: mcpCaps.sse === true,
      },
    };
  }

  function formatStatusBase(extra = {}) {
    return {
      engine: provider.id,
      label: provider.label,
      installCommand: provider.installCommand,
      permission: acpPermissions.describe(currentPermMode()),
      ...extra,
    };
  }

  async function status(cfg = {}) {
    try {
      const explicitPath = cfg?.[provider.pathCfgKey] || '';
      const probed = await probeImpl({
        provider,
        executablePath: explicitPath,
        spawnImpl,
      });
      return formatStatusBase({
        ok: true,
        state: 'ready',
        installed: true,
        ...probed,
      });
    } catch (error) {
      const code = error?.code || 'ACP_PROBE_FAILED';
      const state = code === 'ACP_INSTALL_NOT_FOUND' ? 'not_installed'
        : code === 'ACP_UNAVAILABLE' ? 'unsupported_version'
          : code === 'ACP_AUTH_REQUIRED' ? 'auth_required'
            : code === 'ACP_SANDBOX_SETUP_REQUIRED' ? 'sandbox_setup_required'
              : 'error';
      return formatStatusBase({
        ok: false,
        state,
        installed: code !== 'ACP_INSTALL_NOT_FOUND',
        errorCode: code,
        error: error.message,
      });
    }
  }

  async function destroyWorker(worker) {
    clearIdleTimer(worker);
    if (workers.get(worker.key) === worker) workers.delete(worker.key);
    try { worker.transport?.close(); } catch {}
    await stopChildProcess(worker.child, { graceMs: provider.exitNeedsKill ? 50 : 300, killMs: 1500 });
    for (const [permId, entry] of [...pendingPermissions.entries()]) {
      if (entry.worker === worker) {
        pendingPermissions.delete(permId);
        entry.resolve({ outcome: { outcome: 'cancelled' } });
      }
    }
  }

  function handleNotification(worker, msg) {
    touchWorker(worker);
    if (msg?.method !== 'session/update') return;
    const params = msg.params;
    if (!params || typeof params !== 'object') return;
    const nativeId = params.sessionId;
    const update = params.update;
    // Phase 0 real finding: CodeBuddy sends custom notifications where params.update is null/undefined.
    if (!update || typeof update !== 'object') return;
    if (store.isDeleted(nativeId)) return;

    const kind = update.sessionUpdate;
    if (kind === 'available_commands_update') {
      const cmds = normalizeAvailableCommands(update.availableCommands);
      boundedMapSet(commandsCache, nativeId, cmds);
      emitGlobal({ type: 'commands', nativeSessionId: nativeId, commands: cmds });
      return;
    }

    const capture = loadingCaptures.get(nativeId);
    if (capture && capture.worker === worker && (kind === 'user_message_chunk' || kind === 'agent_message_chunk')) {
      const text = update.content?.type === 'text' ? String(update.content.text || '') : '';
      if (!text) return;
      const role = kind === 'user_message_chunk' ? 'user' : 'assistant';
      const last = capture.messages[capture.messages.length - 1];
      if (last && last.role === role) {
        if (last.content.length < 65536) {
          last.content = (last.content + text).slice(0, 65536);
        }
      } else if (capture.messages.length < 200) {
        capture.messages.push({ role, content: text.slice(0, 65536) });
      }
      return;
    }

    const active = [...activeRuns.values()].find(r => r.worker === worker && r.nativeSessionId === nativeId && !r.settled);
    if (!active) return;

    if (kind === 'agent_message_chunk') {
      const text = update.content?.type === 'text' ? update.content.text : '';
      if (text) active.emit({ type: 'text', delta: text, messageId: update.messageId || active.messageId });
      return;
    }
    if (kind === 'agent_thought_chunk') {
      const text = update.content?.type === 'text' ? update.content.text : '';
      if (text) active.emit({ type: 'thought', delta: text });
      return;
    }
    if (kind === 'usage_update') {
      const usage = extractValidUsage(update);
      if (usage) active.emit({ type: 'usage', usage });
      return;
    }
    if (kind === 'tool_call' || kind === 'tool_call_update') {
      active.emit({ type: 'tool', update: compactTurnUpdate(update) });
      return;
    }
    active.emit({ type: 'update', update: compactTurnUpdate(update) });
  }

  function handleInboundRequest(worker, req) {
    if (req.method !== 'session/request_permission') {
      return Promise.reject({ code: -32601, message: 'Method not found' });
    }
    const params = req.params || {};
    const nativeId = params.sessionId;
    const active = [...activeRuns.values()].find(r => r.worker === worker && r.nativeSessionId === nativeId && !r.settled);
    if (!active || active.aborted) {
      return Promise.resolve({ outcome: { outcome: 'cancelled' } });
    }
    const options = Array.isArray(params.options) ? params.options : [];
    // Gate 1 G1-03: strictly allow ONLY allow_once; never auto-map allow_always to "仅允许本次".
    const accept = options.find(o => String(o.kind || '') === 'allow_once');
    const toolCall = params.toolCall && typeof params.toolCall === 'object' ? params.toolCall : {};
    // KiraKira 自有 HTTP MCP 工具在主进程/渲染进程侧统一执行权限与写审批，
    // 在 CLI 边界仅对明确匹配注册表且非执行/非命令载荷的调用放行 allow_once，避免 ask 模式下死锁或双弹窗。
    const rawToolLabel = toolCall.title || toolCall.name || toolCall.toolName || '';
    const rawKind = String(toolCall.kind || '').toLowerCase();
    const rawInput = toolCall.rawInput && typeof toolCall.rawInput === 'object' ? toolCall.rawInput : null;
    const hasShellKeys = Boolean(rawInput && ['command', 'cmd', 'script'].some(k => Object.hasOwn(rawInput, k)));
    const sk = sessionKey(active.scope?.workspaceRoot, active.scope?.sessionId);
    if (
      accept
      && rawKind !== 'execute'
      && !hasShellKeys
      && workbenchMcp?.hasSession?.(sk)
      && workbenchMcp?.isKnownKirakiraMcpTool?.(rawToolLabel)
    ) {
      return Promise.resolve({ outcome: { outcome: 'selected', optionId: accept.optionId } });
    }
    // Authoritative main-process policy only: auto-approve allow_once when user enabled full-access.
    if (currentPermMode() === 'full-access' && accept) {
      return Promise.resolve({ outcome: { outcome: 'selected', optionId: accept.optionId } });
    }
    const permId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const entry = {
        id: permId,
        worker,
        scope: active.scope,
        nativeSessionId: nativeId,
        choices: options,
        toolCall,
        canAllow: Boolean(accept),
        signal: req.signal,
        resolve,
        reject,
      };
      pendingPermissions.set(permId, entry);
      req.signal?.addEventListener?.('abort', () => {
        if (pendingPermissions.delete(permId)) {
          resolve({ outcome: { outcome: 'cancelled' } });
        }
      }, { once: true });
      active.emit({
        type: 'permission',
        id: permId,
        toolCall: compactTurnUpdate({ sessionUpdate: 'tool_call', ...toolCall }),
        choices: options.map(o => ({ kind: o.kind, name: o.name })),
      });
    });
  }

  async function ensureWorker(cwd, cfg = {}) {
    if (cliStopped) throw fail('ACP_CLI_STOPPED', `${provider.label} 已关闭，请重新连接`);
    const permMode = currentPermMode();
    const fp = configFingerprint(cfg, permMode);
    const key = norm(cwd);
    while (true) {
      if (cliStopped || disposed) throw fail('ACP_CLI_STOPPED', `${provider.label} 已关闭，请重新连接`);
      const existing = workers.get(key);
      if (existing && !existing.transport?.closed && existing.configFingerprint === fp) {
        touchWorker(existing);
        return existing;
      }
      const inflight = pendingWorkers.get(key);
      if (inflight) {
        if (inflight.fp === fp) {
          const w = await inflight.promise;
          if (!w.transport?.closed && workers.get(key) === w) {
            touchWorker(w);
            return w;
          }
          continue;
        }
        await inflight.promise.catch(() => {});
        continue;
      }

      const promise = (async () => {
        const cur = workers.get(key);
        if (cur && !cur.transport?.closed) {
          if (cur.configFingerprint === fp) {
            touchWorker(cur);
            return cur;
          }
          const busy = [...activeRuns.values()].some(r => r.worker === cur && !r.settled);
          if (busy) throw fail('ACP_WORKER_BUSY', `${provider.label} 当前任务仍在运行，请完成后再切换配置`);
          await destroyWorker(cur);
        }

        const explicitPath = cfg?.[provider.pathCfgKey] || '';
        const spec = await resolveExecImpl({ provider, executablePath: explicitPath, projectRoot: cwd });
        const proxyRaw = String(cfg?.[provider.proxyCfgKey] || '').trim();
        if (proxyRaw) normalizeProxyUrl(proxyRaw, provider.label);
        const baseEnv = await resolveProxyEnvironment({
          proxyUrl: proxyRaw,
          probeUrl: provider.probeUrl(cfg),
          resolveSystemProxy,
          env: process.env,
          label: provider.label,
        });
        const extraArgs = provider.buildSpawnArgs({ permissionMode: permMode });
        const providerEnv = provider.buildProviderEnv(cfg);
        const child = spawnAcpCli(spec, {
          cwd,
          env: baseEnv,
          extraArgs,
          allowedEnvKeys: provider.allowedEnvKeys,
          extraEnv: providerEnv,
          spawnImpl,
        });
        const transport = new AcpTransport({
          child,
          label: provider.label,
          classifyRemoteError: provider.classifyRemoteError,
        });
        const worker = {
          key,
          cwd,
          spec,
          child,
          transport,
          configFingerprint: fp,
          initResult: null,
          capabilities: buildCapabilities({}),
          sessions: new Map(), // nativeId -> { options, createdAt }
          lastUsedAt: Date.now(),
          idleTimer: null,
        };
        transport.on('notification', msg => handleNotification(worker, msg));
        transport.setRequestHandler(req => handleInboundRequest(worker, req));
        transport.on('close', () => {
          clearIdleTimer(worker);
          if (workers.get(key) === worker) workers.delete(key);
          for (const [id, run] of [...activeRuns.entries()]) {
            if (run.worker === worker && !run.settled) {
              run.settled = true;
              activeRuns.delete(id);
            }
          }
          for (const [permId, entry] of [...pendingPermissions.entries()]) {
            if (entry.worker === worker) {
              pendingPermissions.delete(permId);
              entry.resolve({ outcome: { outcome: 'cancelled' } });
            }
          }
        });

        try {
          worker.initResult = await transport.request('initialize', provider.initializeParams(), { timeoutMs: 25000 });
          worker.capabilities = buildCapabilities(worker.initResult);
        } catch (error) {
          await destroyWorker(worker);
          throw error;
        }
        if (disposed || cliStopped) {
          await destroyWorker(worker);
          throw fail('ACP_CLI_STOPPED', `${provider.label} 已关闭，请重新连接`);
        }
        const stale = workers.get(key);
        if (stale && stale !== worker) await destroyWorker(stale);
        workers.set(key, worker);
        touchWorker(worker);
        return worker;
      })();

      pendingWorkers.set(key, { fp, promise });
      try {
        return await promise;
      } finally {
        if (pendingWorkers.get(key)?.promise === promise) pendingWorkers.delete(key);
      }
    }
  }

  async function resolveMcpServers(worker, sk, scope = {}) {
    if (provider.supportsHttpMcp === false || !workbenchMcp || worker?.capabilities?.mcpCapabilities?.http !== true || !workbenchMcp.hasAnyEnabledDomain()) {
      return { mcpServers: [], mcpAttached: false, mcpPolicyVersion: workbenchMcp?.policyVersion?.() || 0 };
    }
    await workbenchMcp.ensureStarted();
    const reg = workbenchMcp.registerSession(sk, {
      engineId: provider.id,
      pageContext: scope.page || null,
    });
    return {
      mcpServers: [reg.serverConfig],
      mcpAttached: true,
      mcpPolicyVersion: reg.policyVersion,
    };
  }

  async function ensureNativeSession(worker, scope, { forceNew = false, cfg = {} } = {}) {
    await store.load();
    const sk = sessionKey(scope.workspaceRoot, scope.sessionId);
    let rec = store.snapshot().sessions[sk];
    if (rec?.id && store.isDeleted(rec.id)) rec = null;

    if (!forceNew && rec?.id) {
      const cached = worker.sessions.get(rec.id);
      if (cached) {
        const curPolVer = workbenchMcp?.policyVersion?.() || 0;
        const canAttachMcp = Boolean(provider.supportsHttpMcp !== false && workbenchMcp && worker.capabilities?.mcpCapabilities?.http && workbenchMcp.hasAnyEnabledDomain());
        const needMcpRebind = (!cached.mcpAttached && canAttachMcp) || (cached.mcpAttached && cached.mcpPolicyVersion !== curPolVer);
        if (!needMcpRebind || !worker.capabilities.loadSession) {
          workbenchMcp?.updateSessionPage?.(sk, scope.page || null);
          return { nativeSessionId: rec.id, options: cached.options || [] };
        }
        try {
          const mcpInfo = await resolveMcpServers(worker, sk, scope);
          const reloaded = await worker.transport.request('session/load', {
            sessionId: rec.id,
            cwd: scope.workspaceRoot,
            mcpServers: mcpInfo.mcpServers,
          }, { timeoutMs: 20000 });
          const options = normalizeSessionConfig(reloaded || {});
          boundedMapSet(worker.sessions, rec.id, { options, createdAt: Date.now(), ...mcpInfo });
          return { nativeSessionId: rec.id, options };
        } catch (err) {
          const safeMsg = String(err?.message || err || '').replace(/Bearer\s+[a-f0-9]+/gi, 'Bearer [REDACTED]').slice(0, 200);
          console.warn('[acp-mcp] session/load rebind failed:', provider.id, err?.code || '', safeMsg);
          workbenchMcp?.updateSessionPage?.(sk, scope.page || null);
          return { nativeSessionId: rec.id, options: cached.options || [] };
        }
      }
      const skipEmptyCatalogLoad = (rec.catalog === true || isCatalogId(scope.sessionId)) && !rec.hasMessages;
      if (!skipEmptyCatalogLoad && worker.capabilities.loadSession) {
        try {
          const mcpInfo = await resolveMcpServers(worker, sk, scope);
          const loaded = await worker.transport.request('session/load', {
            sessionId: rec.id,
            cwd: scope.workspaceRoot,
            mcpServers: mcpInfo.mcpServers,
          }, { timeoutMs: 20000 });
          const options = normalizeSessionConfig(loaded || {});
          boundedMapSet(worker.sessions, rec.id, { options, createdAt: Date.now(), ...mcpInfo });
          return { nativeSessionId: rec.id, options };
        } catch (err) {
          // Gate 1 G1-08: never silently overwrite history on transient load failure (timeout/network/auth).
          // Only create a replacement session when explicitly confirmed not found.
          const isExplicitMissing = err.kind === 'sessionNotFound' || /session.*not found|no such session/i.test(String(err.message || ''));
          if (!isExplicitMissing) throw err;
        }
      }
    }

    const mcpInfo = await resolveMcpServers(worker, sk, scope);
    const created = await worker.transport.request('session/new', {
      cwd: scope.workspaceRoot,
      mcpServers: mcpInfo.mcpServers,
    }, { timeoutMs: 25000 });
    const nativeId = created?.sessionId;
    if (!nativeId || typeof nativeId !== 'string') {
      throw fail('ACP_SESSION_FAILED', `${provider.label} 未返回有效的会话标识`);
    }
    let options = normalizeSessionConfig(created);
    const preferredModel = provider.modelCfgKey ? String(cfg?.[provider.modelCfgKey] || '').trim() : '';
    if (preferredModel) {
      const modelOpt = options.find(o => o.id === 'model' || o.configId === 'model' || o.category === 'model');
      if (modelOpt && modelOpt.currentValue !== preferredModel && (modelOpt.options || []).some(c => c.value === preferredModel)) {
        try {
          const updated = await applyOneOption(worker, nativeId, modelOpt, preferredModel);
          if (updated) options = updated;
        } catch {}
      }
    }
    const preferredReasoning = provider.reasoningCfgKey ? String(cfg?.[provider.reasoningCfgKey] || '').trim() : '';
    if (preferredReasoning) {
      const effortOpt = options.find(o =>
        o.id === 'reasoning_effort' || o.configId === 'reasoning_effort' || ['thought_level', 'reasoning', 'reasoning_effort'].includes(o.category)
      );
      if (effortOpt && effortOpt.currentValue !== preferredReasoning && (effortOpt.options || []).some(c => c.value === preferredReasoning)) {
        try {
          const updated = await applyOneOption(worker, nativeId, effortOpt, preferredReasoning);
          if (updated) options = updated;
        } catch {}
      }
    }
    boundedMapSet(worker.sessions, nativeId, { options, createdAt: Date.now(), mcpAttached: mcpInfo.mcpAttached, mcpPolicyVersion: mcpInfo.mcpPolicyVersion });
    await store.transaction(next => {
      store.clearDeletedIn(next, nativeId);
      next.sessions[sk] = {
        id: nativeId,
        sessionId: scope.sessionId,
        cwd: scope.workspaceRoot,
        projectId: scope.projectId || scope.workspaceRoot,
        title: rec?.title || '',
        archived: Boolean(rec?.archived),
        catalog: isCatalogId(scope.sessionId),
        hasMessages: Boolean(rec?.hasMessages),
        updatedAt: Date.now(),
      };
    });
    return { nativeSessionId: nativeId, options };
  }

  async function connect(cfg = {}, context = {}, { start = true } = {}) {
    if (start) cliStopped = false;
    const worker = await ensureWorker(context.workspaceRoot, cfg);
    return formatStatusBase({
      ok: true,
      state: 'ready',
      capabilities: worker.capabilities,
      executionAllowed: true,
      agentInfo: worker.initResult?.agentInfo || null,
    });
  }

  async function disconnect(_cfg = {}, context = {}) {
    const worker = workers.get(norm(context?.workspaceRoot || ''));
    if (worker) await destroyWorker(worker);
    return { ok: true };
  }

  function cliStatus() {
    const hostRunning = typeof sharedHost === 'function' ? sharedHost()?.isRunningSync?.() : false;
    return {
      ok: true,
      engine: provider.id,
      stopped: cliStopped,
      activeWorkers: workers.size,
      sharedHostRunning: Boolean(hostRunning),
    };
  }

  async function stopCli() {
    cliStopped = true;
    await Promise.allSettled([...pendingWorkers.values()].map(entry => entry.promise));
    for (const w of [...workers.values()]) await destroyWorker(w);
    const host = typeof sharedHost === 'function' ? sharedHost() : null;
    if (host) await host.stop().catch(() => {});
    return { ok: true, stopped: true };
  }

  async function inspect(cfg = {}, context = {}) {
    const worker = await ensureWorker(context.workspaceRoot, cfg);
    const { nativeSessionId, options } = await ensureNativeSession(worker, context, { cfg });
    return formatStatusBase({
      ok: true,
      state: 'ready',
      nativeSessionId,
      options,
      capabilities: worker.capabilities,
      commands: commandsCache.get(nativeSessionId) || [],
      executionAllowed: true,
    });
  }

  async function applyOneOption(worker, nativeId, opt, value) {
    // Gate 1 Q-07: never allow switching into elevated bypass modes via ordinary config selector.
    if ((opt.category === 'mode' || opt.id === 'mode') && acpPermissions.isElevatedAcpMode(String(value || ''))) {
      throw fail('ACP_PERMISSION_DENIED', '提权模式必须通过权限菜单确认，禁止从模式控件直接切换');
    }
    if (opt.via === 'models') {
      await worker.transport.request('session/set_model', { sessionId: nativeId, modelId: String(value) }, { timeoutMs: 10000 });
      opt.currentValue = String(value);
      return null;
    }
    if (opt.via === 'modes') {
      await worker.transport.request('session/set_mode', { sessionId: nativeId, modeId: String(value) }, { timeoutMs: 10000 });
      opt.currentValue = String(value);
      return null;
    }
    const res = await worker.transport.request('session/set_config_option', {
      sessionId: nativeId,
      configId: opt.configId || opt.id,
      value: String(value),
    }, { timeoutMs: 10000 });
    if (Array.isArray(res?.configOptions)) {
      return normalizeSessionConfig({ configOptions: res.configOptions });
    }
    opt.currentValue = String(value);
    return null;
  }

  async function setConfig(cfg = {}, context = {}, apply = {}) {
    const worker = await ensureWorker(context.workspaceRoot, cfg);
    const { nativeSessionId, options } = await ensureNativeSession(worker, context, { cfg });
    let nextOptions = options;
    const entries = Object.entries(apply || {});
    for (const [k, v] of entries) {
      if (v === undefined || v === null || v === '') continue;
      const opt = nextOptions.find(o => o.id === k || o.configId === k || o.category === k);
      if (!opt) continue;
      const updated = await applyOneOption(worker, nativeSessionId, opt, v);
      if (updated) nextOptions = updated;
    }
    const prevSession = worker.sessions.get(nativeSessionId);
    boundedMapSet(worker.sessions, nativeSessionId, {
      ...(prevSession || {}),
      options: nextOptions,
      createdAt: Date.now(),
    });
    return formatStatusBase({
      ok: true,
      state: 'ready',
      nativeSessionId,
      options: nextOptions,
      capabilities: worker.capabilities,
      commands: commandsCache.get(nativeSessionId) || [],
      executionAllowed: true,
    });
  }

  async function chat(cfg = {}, messages = [], _tools = [], scope = {}, emit = () => {}) {
    const busySame = [...activeRuns.values()].some(r =>
      !r.settled && r.scope?.sessionId === scope.sessionId && norm(r.scope?.workspaceRoot) === norm(scope.workspaceRoot)
    );
    if (busySame) {
      throw fail('ACP_BUSY', `${provider.label} 当前会话仍在运行，请使用待发队列`);
    }
    const run = {
      scope,
      worker: null,
      nativeSessionId: null,
      messageId: crypto.randomUUID(),
      abortController: new AbortController(),
      emit,
      aborted: false,
      settled: false,
      cancelSent: false,
    };
    const sk = sessionKey(scope.workspaceRoot, scope.sessionId);
    activeRuns.set(scope.requestId, run);
    try {
      const worker = await ensureWorker(scope.workspaceRoot, cfg);
      run.worker = worker;
      if (run.aborted) {
        return { ok: false, status: 'cancelled', complete: false, cancelled: true, finishReason: 'cancelled', toolCalls: [] };
      }
      const prompt = promptBlocksFromMessages(messages, { allowImage: worker.capabilities.image });
      const { nativeSessionId } = await ensureNativeSession(worker, scope, { cfg });
      run.nativeSessionId = nativeSessionId;
      if (run.aborted) {
        return { ok: false, status: 'cancelled', complete: false, cancelled: true, finishReason: 'cancelled', toolCalls: [], nativeSessionId };
      }

      workbenchMcp?.activateRun?.(sk, {
        requestId: scope.requestId,
        sessionId: scope.sessionId,
        authContext: scope.authContext || scope,
        abortController: run.abortController,
      });

      const summary = promptTextSummary(messages);
      await store.transaction(next => {
        const sk = sessionKey(scope.workspaceRoot, scope.sessionId);
        if (next.sessions[sk]) {
          if (summary && !next.sessions[sk].title) next.sessions[sk].title = summary;
          next.sessions[sk].hasMessages = true;
          next.sessions[sk].catalog = false;
          next.sessions[sk].updatedAt = Date.now();
        }
      });

      const res = await worker.transport.request('session/prompt', {
        sessionId: nativeSessionId,
        prompt,
      }, { timeoutMs: 300000 });
      const stopReason = String(res?.stopReason || '');
      const cancelled = run.aborted || stopReason === 'cancelled';
      const validUsage = res?.usage ? extractValidUsage({ sessionUpdate: 'usage_update', ...res.usage }) : null;
      return {
        ok: !cancelled,
        status: cancelled ? 'cancelled' : 'completed',
        complete: !cancelled,
        cancelled,
        finishReason: cancelled ? 'cancelled' : 'stop',
        toolCalls: [],
        stopReason,
        nativeSessionId,
        ...(validUsage ? { usage: { used: validUsage.used, size: validUsage.size } } : {}),
      };
    } catch (error) {
      if (run.aborted) {
        return { ok: false, status: 'cancelled', complete: false, cancelled: true, finishReason: 'cancelled', toolCalls: [], ...(run.nativeSessionId ? { nativeSessionId: run.nativeSessionId } : {}) };
      }
      const unknown = error.submissionUnknown === true && !error.rpcResponseReceived;
      return {
        ok: false,
        status: unknown ? 'unknown' : 'failed',
        complete: false,
        finishReason: 'error',
        toolCalls: [],
        errorCode: error.code || 'ACP_PROMPT_FAILED',
        error: error.message || `${provider.label} 生成失败`,
        submissionUnknown: unknown,
        ...(run.nativeSessionId ? { nativeSessionId: run.nativeSessionId } : {}),
      };
    } finally {
      run.settled = true;
      workbenchMcp?.deactivateRun?.(sk, scope.requestId);
      activeRuns.delete(scope.requestId);
      for (const [permId, entry] of [...pendingPermissions.entries()]) {
        if (entry.scope?.requestId === scope.requestId) {
          pendingPermissions.delete(permId);
          entry.resolve({ outcome: { outcome: 'cancelled' } });
        }
      }
      if (run.worker) touchWorker(run.worker);
    }
  }

  async function abort(requestId) {
    const run = activeRuns.get(requestId);
    if (!run || run.settled) return false;
    run.aborted = true;
    try {
      if (run.abortController && !run.abortController.signal.aborted) run.abortController.abort();
    } catch {}
    if (run.cancelSent) return true;
    run.cancelSent = true;
    for (const [permId, entry] of [...pendingPermissions.entries()]) {
      if (entry.scope?.requestId === requestId) {
        pendingPermissions.delete(permId);
        entry.resolve({ outcome: { outcome: 'cancelled' } });
      }
    }
    if (!run.worker || !run.nativeSessionId) return true;
    try {
      await run.worker.transport.notify('session/cancel', { sessionId: run.nativeSessionId });
      return true;
    } catch {
      return false;
    }
  }

  function detach(requestId) {
    const run = activeRuns.get(requestId);
    if (!run || run.settled) {
      activeRuns.delete(requestId);
      return;
    }
    // Direct worker mode: cancel cleanly on reload/detach to prevent unstoppable ghost turns.
    void abort(requestId);
    activeRuns.delete(requestId);
  }

  async function listHistory(cfg = {}, context = {}, { allWorkspaces = true } = {}) {
    await store.load();
    const snap = store.snapshot();
    const merged = new Map();
    const catalogNativeIds = new Set();
    for (const rec of Object.values(snap.sessions || {})) {
      if (!rec?.id) continue;
      if (rec.catalog === true || isCatalogId(rec.sessionId)) {
        if (!rec.hasMessages && !String(rec.title || '').trim()) {
          catalogNativeIds.add(rec.id);
          continue;
        }
      }
      if (store.isDeleted(rec.id)) continue;
      if (!allWorkspaces && context.workspaceRoot && norm(rec.cwd) !== norm(context.workspaceRoot)) continue;
      if (!rec.hasMessages && !String(rec.title || '').trim()) continue;
      merged.set(rec.id, {
        id: rec.id,
        nativeSessionId: rec.id,
        sessionId: rec.sessionId,
        cwd: rec.cwd,
        rootDir: rec.cwd,
        projectId: rec.projectId || rec.cwd,
        title: rec.title || '新会话',
        archived: Boolean(rec.archived),
        updatedAt: rec.updatedAt || 0,
        source: 'local',
        running: [...activeRuns.values()].some(r => r.nativeSessionId === rec.id && !r.settled),
      });
    }

    let nativeListSupported = false;
    const worker = workers.get(norm(context?.workspaceRoot || ''));
    if (worker && !worker.transport?.closed) {
      try {
        const res = await worker.transport.request('session/list', allWorkspaces ? {} : { cwd: context.workspaceRoot }, { timeoutMs: 8000 });
        nativeListSupported = true;
        const rows = Array.isArray(res?.sessions) ? res.sessions : (Array.isArray(res?.items) ? res.items : []);
        for (const row of rows) {
          const nid = row?.sessionId || row?.id;
          if (!nid || store.isDeleted(nid) || catalogNativeIds.has(nid)) continue;
          const local = merged.get(nid);
          const remoteTitle = String(row.title || row.name || '').trim();
          if (!local && !remoteTitle) continue;
          merged.set(nid, {
            id: nid,
            nativeSessionId: nid,
            sessionId: local?.sessionId || `${provider.id}:${nid}`,
            cwd: row.cwd || local?.cwd || context.workspaceRoot || '',
            rootDir: row.cwd || local?.rootDir || context.workspaceRoot || '',
            projectId: local?.projectId || row.cwd || context.workspaceRoot || '',
            title: local?.title || remoteTitle || '新会话',
            archived: Boolean(local?.archived ?? row.archived),
            updatedAt: Math.max(Number(local?.updatedAt) || 0, Number(row.updatedAt) || Date.parse(row.updatedAt || '') || 0),
            source: local ? 'merged' : 'native',
            running: [...activeRuns.values()].some(r => r.nativeSessionId === nid && !r.settled),
          });
        }
      } catch (err) {
        if (err.kind !== 'unsupportedMethod' && err.code !== 'ACP_METHOD_UNSUPPORTED' && err.code !== -32601) {
          // Swallow transient native list errors when local ledger is already available.
        }
      }
    }

    const sessions = [...merged.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return { ok: true, engine: provider.id, sessions, nativeListSupported };
  }

  async function openHistory(cfg = {}, context = {}) {
    await store.load();
    const nativeId = context.nativeSessionId;
    if (!nativeId) throw fail('INVALID_ACP_TARGET', '缺少原生会话标识');
    if (store.isDeleted(nativeId)) throw fail('ACP_SESSION_DELETED', '该会话已被删除');
    if (provider.requiresLocalSessionCheckBeforeLoad && !store.hasSession(nativeId)) {
      throw fail('ACP_SESSION_NOT_FOUND', '本地账本中未找到该会话，已阻止静默创建空会话');
    }
    const worker = await ensureWorker(context.workspaceRoot, cfg);
    if (!worker.capabilities.loadSession) {
      throw fail('ACP_LOAD_UNSUPPORTED', `${provider.label} 当前版本不支持恢复历史会话`);
    }
    if (loadingCaptures.has(nativeId)) {
      throw fail('ACP_LOAD_BUSY', `${provider.label} 正在加载该历史会话，请稍候`);
    }
    const busySame = [...activeRuns.values()].some(r => !r.settled && r.worker === worker && r.nativeSessionId === nativeId);
    if (busySame) {
      throw fail('ACP_BUSY', `${provider.label} 当前会话仍在运行，无法重复加载`);
    }
    const capture = { worker, messages: [] };
    loadingCaptures.set(nativeId, capture);
    const sk = sessionKey(context.workspaceRoot, context.sessionId);
    let loaded;
    let mcpInfo = { mcpServers: [], mcpAttached: false, mcpPolicyVersion: 0 };
    try {
      mcpInfo = await resolveMcpServers(worker, sk, context);
      loaded = await worker.transport.request('session/load', {
        sessionId: nativeId,
        cwd: context.workspaceRoot,
        mcpServers: mcpInfo.mcpServers,
      }, { timeoutMs: 20000 });
    } finally {
      loadingCaptures.delete(nativeId);
    }
    const options = normalizeSessionConfig(loaded || {});
    boundedMapSet(worker.sessions, nativeId, { options, createdAt: Date.now(), mcpAttached: mcpInfo.mcpAttached, mcpPolicyVersion: mcpInfo.mcpPolicyVersion });
    await store.transaction(next => {
      const sk = sessionKey(context.workspaceRoot, context.sessionId);
      const prev = next.sessions[sk];
      next.sessions[sk] = {
        id: nativeId,
        sessionId: context.sessionId,
        cwd: context.workspaceRoot,
        projectId: context.projectId || context.workspaceRoot,
        title: prev?.title || '',
        archived: Boolean(prev?.archived),
        catalog: false,
        hasMessages: true,
        updatedAt: Date.now(),
      };
    });
    const replayed = Array.isArray(loaded?.messages) && loaded.messages.length ? loaded.messages : capture.messages;
    return { ok: true, engine: provider.id, nativeSessionId: nativeId, options, messages: replayed };
  }

  async function renameHistory(_cfg = {}, context = {}, title = '') {
    const clean = String(title || '').trim().slice(0, 120);
    if (!clean) throw fail('INVALID_ACP_INPUT', '标题不能为空');
    const nativeId = context.nativeSessionId;
    if (nativeId && store.isDeleted(nativeId)) throw fail('ACP_SESSION_DELETED', '该会话已被删除');
    await store.transaction(next => {
      let matched = false;
      for (const rec of Object.values(next.sessions)) {
        if ((nativeId && rec.id === nativeId) || rec.sessionId === context.sessionId) {
          rec.title = clean;
          rec.updatedAt = Date.now();
          matched = true;
        }
      }
      // Gate 1 G1-08: upsert metadata override for native-only sessions returned by session/list.
      if (!matched && nativeId && context.workspaceRoot) {
        const sk = sessionKey(context.workspaceRoot, context.sessionId || `${provider.id}:${nativeId}`);
        next.sessions[sk] = {
          id: nativeId,
          sessionId: context.sessionId || `${provider.id}:${nativeId}`,
          cwd: context.workspaceRoot,
          projectId: context.projectId || context.workspaceRoot,
          title: clean,
          archived: false,
          updatedAt: Date.now(),
        };
      }
    });
    return { ok: true, localOnly: true, title: clean };
  }

  async function setHistoryArchived(_cfg = {}, context = {}, archived = false) {
    const nativeId = context.nativeSessionId;
    if (nativeId && store.isDeleted(nativeId)) throw fail('ACP_SESSION_DELETED', '该会话已被删除');
    await store.transaction(next => {
      let matched = false;
      for (const rec of Object.values(next.sessions)) {
        if ((nativeId && rec.id === nativeId) || rec.sessionId === context.sessionId) {
          rec.archived = Boolean(archived);
          rec.updatedAt = Date.now();
          matched = true;
        }
      }
      if (!matched && nativeId && context.workspaceRoot) {
        const sk = sessionKey(context.workspaceRoot, context.sessionId || `${provider.id}:${nativeId}`);
        next.sessions[sk] = {
          id: nativeId,
          sessionId: context.sessionId || `${provider.id}:${nativeId}`,
          cwd: context.workspaceRoot,
          projectId: context.projectId || context.workspaceRoot,
          title: '',
          archived: Boolean(archived),
          updatedAt: Date.now(),
        };
      }
    });
    return { ok: true, localOnly: true, archived: Boolean(archived) };
  }

  async function deleteHistory(_cfg = {}, context = {}) {
    const nativeId = context.nativeSessionId;
    const isRunning = [...activeRuns.values()].some(r =>
      !r.settled && ((nativeId && r.nativeSessionId === nativeId) || r.scope?.sessionId === context.sessionId)
    );
    if (isRunning) {
      throw fail('ACP_SESSION_BUSY', '运行中的会话不能删除，请先停止');
    }
    const revokedKeys = new Set();
    if (context.workspaceRoot && context.sessionId) {
      revokedKeys.add(sessionKey(context.workspaceRoot, context.sessionId));
    }
    await store.transaction(next => {
      if (nativeId) store.markDeletedIn(next, nativeId);
      for (const [k, rec] of Object.entries(next.sessions)) {
        if ((nativeId && rec.id === nativeId) || rec.sessionId === context.sessionId) {
          if (rec.workspaceRoot && rec.sessionId) revokedKeys.add(sessionKey(rec.workspaceRoot, rec.sessionId));
          revokedKeys.add(k);
          delete next.sessions[k];
        }
      }
      // Gate 1 G1-07: match outbox keys precisely via JSON.parse([normRoot, sessionId]), never substring includes.
      const targetRootNorm = context.workspaceRoot ? norm(context.workspaceRoot) : '';
      for (const [k] of Object.entries(next.outbox)) {
        try {
          const parsed = JSON.parse(k);
          if (Array.isArray(parsed) && parsed[1] === context.sessionId && (!targetRootNorm || parsed[0] === targetRootNorm)) {
            revokedKeys.add(k);
            delete next.outbox[k];
          }
        } catch {}
      }
    });
    for (const k of revokedKeys) {
      try { workbenchMcp?.revokeSession?.(k); } catch {}
    }
    return { ok: true, deleted: true, nativeSessionId: nativeId || null };
  }

  async function changeInput(_cfg = {}, context = {}, action = {}) {
    await store.load();
    const sk = sessionKey(context.workspaceRoot, context.sessionId);
    const kind = action.kind || 'list';
    if (kind === 'list') {
      const q = store.snapshot().outbox[sk] || { paused: false, items: [] };
      return { ok: true, queue: q };
    }
    return store.transaction(next => {
      const q = next.outbox[sk] ||= { paused: false, items: [] };
      if (kind === 'enqueue') {
        const text = String(action.text || '').trim();
        if (!text) throw fail('INVALID_ACP_INPUT', '待发内容不能为空');
        const item = { id: crypto.randomUUID(), text, state: 'queued', createdAt: Date.now() };
        q.items.push(item);
        return { ok: true, item, queue: q };
      }
      if (kind === 'edit') {
        const text = String(action.text || '').trim();
        if (!text) throw fail('INVALID_ACP_INPUT', '待发内容不能为空');
        const item = q.items.find(x => x.id === action.itemId && x.state === 'queued');
        if (!item) throw fail('ACP_QUEUE_ITEM_MISSING', '待发消息不存在或已发送');
        item.text = text;
        return { ok: true, item, queue: q };
      }
      if (kind === 'remove') {
        q.items = q.items.filter(x => x.id !== action.itemId);
        return { ok: true, queue: q };
      }
      if (kind === 'pause') {
        q.paused = true;
        return { ok: true, queue: q };
      }
      if (kind === 'resume') {
        q.paused = false;
        return { ok: true, queue: q };
      }
      if (kind === 'prioritize' || kind === 'steer') {
        const idx = q.items.findIndex(x => x.id === action.itemId && x.state === 'queued');
        if (idx >= 0) {
          const [item] = q.items.splice(idx, 1);
          q.items.unshift(item);
        }
        // Explicitly report fallback mode when provider does not support mid-turn steering.
        const mode = kind === 'steer' && !provider.supportsSteering ? 'prioritize' : kind;
        return { ok: true, mode, queue: q };
      }
      if (kind === 'reconcile') {
        for (const item of q.items) {
          if (item.state === 'unknown') item.state = 'abandoned';
        }
        q.paused = false;
        return { ok: true, queue: q };
      }
      if (kind === 'cancel-detached') {
        q.items = q.items.filter(x => x.state !== 'unknown');
        q.paused = false;
        return { ok: true, queue: q };
      }
      throw fail('INVALID_ACP_INPUT', '待发操作无效');
    });
  }

  async function dispatchQueued(cfg = {}, scope = {}, itemId = '', emit = () => {}) {
    await store.load();
    const busySame = [...activeRuns.values()].some(r =>
      !r.settled && r.scope?.sessionId === scope.sessionId && norm(r.scope?.workspaceRoot) === norm(scope.workspaceRoot)
    );
    if (busySame) throw fail('ACP_BUSY', `${provider.label} 当前会话仍在运行`);
    const sk = sessionKey(scope.workspaceRoot, scope.sessionId);
    const claimed = await store.transaction(next => {
      const q = next.outbox[sk];
      if (!q || q.paused) return null;
      if (q.items.some(x => ['submitting', 'unknown'].includes(x.state))) return null;
      const item = q.items.find(x => x.id === itemId && x.state === 'queued');
      if (!item) return null;
      item.state = 'submitting';
      return { ...item };
    });
    if (!claimed) throw fail('ACP_QUEUE_STALE', '待发队列已暂停、存在待核对项或消息已失效');
    const result = await chat(cfg, [{ role: 'user', content: claimed.text }], [], scope, emit);
    await store.transaction(next => {
      const q = next.outbox[sk];
      const item = q?.items?.find(x => x.id === itemId);
      if (item) {
        item.state = result.ok ? 'completed' : (result.submissionUnknown ? 'unknown' : 'abandoned');
        if (result.submissionUnknown) q.paused = true;
      }
    });
    return result;
  }

  function permissionRequest(scope, id) {
    const entry = pendingPermissions.get(id);
    if (!entry || entry.scope?.requestId !== scope?.requestId || entry.scope?.sessionId !== scope?.sessionId) {
      return { ok: false };
    }
    return {
      ok: true,
      choices: entry.choices,
      toolCall: entry.toolCall,
      canAllow: entry.canAllow,
      signal: entry.signal,
    };
  }

  function permissionResult(scope, id, optionId) {
    const entry = pendingPermissions.get(id);
    if (!entry || entry.scope?.requestId !== scope?.requestId) return { ok: false, errorCode: 'ACP_REVIEW_EXPIRED' };
    pendingPermissions.delete(id);
    if (optionId && entry.choices.some(c => c.optionId === optionId)) {
      entry.resolve({ outcome: { outcome: 'selected', optionId } });
    } else {
      entry.resolve({ outcome: { outcome: 'cancelled' } });
    }
    return { ok: true };
  }

  async function syncPermissionMode() {
    const mode = currentPermMode();
    for (const w of [...workers.values()]) {
      const busy = [...activeRuns.values()].some(r => r.worker === w && !r.settled);
      if (!busy) await destroyWorker(w);
    }
    return { ok: true, mode };
  }

  async function resolveTerminalLaunch(action, cfg = {}, projectRoot) {
    const args = provider.terminalActionArgs(action);
    if (!args) throw fail('INVALID_ACP_ACTION', '不支持的终端操作');
    const spec = await resolveExecImpl({ provider, executablePath: cfg?.[provider.pathCfgKey] || '', projectRoot });
    return { command: spec.command, args: [...spec.baseArgs, ...args], resolvedPath: spec.resolvedPath };
  }

  async function dispose() {
    disposed = true;
    await Promise.allSettled([...pendingWorkers.values()].map(entry => entry.promise));
    for (const w of [...workers.values()]) await destroyWorker(w);
    await store.flush();
  }

  return {
    engineId: provider.id,
    provider,
    store,
    status,
    connect,
    disconnect,
    cliStatus,
    stopCli,
    inspect,
    setConfig,
    chat,
    dispatchQueued,
    abort,
    detach,
    listHistory,
    openHistory,
    renameHistory,
    setHistoryArchived,
    deleteHistory,
    changeInput,
    permissionRequest,
    permissionResult,
    syncPermissionMode,
    resolveTerminalLaunch,
    refreshIdleTimers,
    dispose,
    _internal: { workers, activeRuns, normalizeSessionConfig, compactTurnUpdate, extractValidUsage },
  };
}

module.exports = {
  createService,
  normalizeSessionConfig,
  compactTurnUpdate,
  extractValidUsage,
  normalizeAvailableCommands,
  promptBlocksFromMessages,
};
