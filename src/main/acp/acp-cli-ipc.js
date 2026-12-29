'use strict';

const path = require('node:path');
const { realpath, stat } = require('node:fs/promises');
const acpPermissions = require('./acp-permissions');
const { isAcpCliEngine, getProvider } = require('./providers');

const MAX_PATH = 4096;

function reject(code, message) {
  return Object.assign(new Error(message), { code });
}

function identifier(value, message) {
  if (typeof value !== 'string' || !value || value.length > 200 || /[\x00-\x1f\x7f]/.test(value)) {
    throw reject('INVALID_ACP_TARGET', message);
  }
  return value;
}

async function workspaceDirectory(value) {
  if (typeof value !== 'string' || Buffer.byteLength(value) > MAX_PATH || !path.isAbsolute(value)
      || value.startsWith('\\\\') || value.startsWith('//')) {
    throw reject('INVALID_ACP_WORKSPACE', '请选择本地项目目录');
  }
  try {
    const root = await realpath(value);
    if (!(await stat(root)).isDirectory()) throw new Error();
    return root;
  } catch {
    throw reject('INVALID_ACP_WORKSPACE', '项目目录不存在或无法访问');
  }
}

function failure(error, label = 'ACP CLI') {
  if (error?.kind === 'authenticationRequired' || error?.code === 'ACP_AUTH_REQUIRED') {
    return { ok: false, errorCode: 'ACP_AUTH_REQUIRED', error: error.message || `请先登录 ${label}` };
  }
  if (error?.kind === 'sandboxSetupRequired' || error?.code === 'ACP_SANDBOX_SETUP_REQUIRED') {
    return { ok: false, errorCode: 'ACP_SANDBOX_SETUP_REQUIRED', error: error.message || `${label} 需首次初始化沙箱` };
  }
  if (error?.kind === 'accountRestricted' || error?.code === 'ACP_ACCOUNT_RESTRICTED') {
    return { ok: false, errorCode: 'ACP_ACCOUNT_RESTRICTED', error: error.message || `${label} 账号受限` };
  }
  if (typeof error?.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(error.code)
      && (error.code.startsWith('ACP_') || error.code.startsWith('INVALID_ACP_') || error.code.startsWith('INVALID_AI_'))) {
    return { ok: false, errorCode: error.code, error: String(error.message).slice(0, 500) };
  }
  return { ok: false, errorCode: 'ACP_FAILED', error: `${label} 操作未完成，请检查连接与会话状态` };
}

function createIpc({
  ipcMain,
  services,
  sender,
  readView,
  assertRun,
  openApproval,
  getPermissionMode,
  ensurePermissions,
  openTerminalAction,
} = {}) {
  const activeReviews = new Set();

  function resolveService(engineId) {
    if (!isAcpCliEngine(engineId)) throw reject('INVALID_ACP_ENGINE', '未知的 ACP CLI 引擎');
    const service = services[engineId];
    if (!service) throw reject('ACP_ENGINE_UNAVAILABLE', '当前 ACP CLI 引擎未启用');
    return { service, provider: getProvider(engineId) };
  }

  async function currentTarget(event, engineId, cfg, requested = {}, { requireSession = true, allowOtherMode = false, connectionOnly = false } = {}) {
    sender(event);
    resolveService(engineId);
    if (cfg?.engine && cfg.engine !== engineId && !allowOtherMode) {
      throw reject('ACP_DISABLED', '请切换至对应执行模式');
    }
    const view = await readView(event);
    if (!view?.page || (!allowOtherMode && view.engine !== engineId)) {
      throw reject('INVALID_ACP_TARGET', '会话视图已变化');
    }
    const projectPage = view.page.id === 'project' && view.page.projectContext === true;
    if (['reader', 'bookshelf', 'welcome'].includes(view.page.id) && !connectionOnly) {
      throw reject('INVALID_ACP_WORKSPACE', '需要在本地项目中使用');
    }
    if ((requested.sessionId !== undefined && requested.sessionId !== view.sessionId)
        || (requested.rootId !== undefined && requested.rootId !== view.rootId)
        || (requested.projectId !== undefined && requested.projectId !== view.projectId)) {
      throw reject('INVALID_ACP_TARGET', '会话视图已变化');
    }
    const root = await workspaceDirectory(view.rootId);
    const projectId = identifier(view.projectId || root, '项目标识无效');
    return {
      engine: engineId,
      rootId: view.rootId,
      workspaceRoot: root,
      projectId,
      page: { id: view.page.id, projectContext: projectPage, projectId },
      sessionId: identifier(view.sessionId || (!requireSession ? `${engineId}-catalog` : ''), '会话标识无效'),
    };
  }

  async function historyTarget(event, engineId, target, { allowMissingDir = true } = {}) {
    const requested = target && typeof target === 'object' ? target : {};
    const view = await readView(event);
    if (!view?.page || view.engine !== engineId) {
      throw reject('INVALID_ACP_TARGET', '会话视图已变化');
    }
    const targetRoot = requested.rootId || view.rootId;
    let root;
    try {
      root = await workspaceDirectory(targetRoot);
    } catch (err) {
      if (allowMissingDir && typeof targetRoot === 'string' && targetRoot.trim()) root = targetRoot.trim();
      else throw err;
    }
    return {
      engine: engineId,
      rootId: targetRoot,
      workspaceRoot: root,
      projectId: identifier(requested.projectId || root, '项目标识无效'),
      page: { id: 'project', projectContext: true, projectId: requested.projectId || root },
      sessionId: identifier(requested.sessionId || view.sessionId, '会话标识无效'),
      ...(requested.nativeSessionId === undefined ? {} : { nativeSessionId: identifier(requested.nativeSessionId, '原生会话标识无效') }),
    };
  }

  function register(name, fn) {
    ipcMain.handle('ai:acp-' + name, async (event, engineId, ...args) => {
      const label = isAcpCliEngine(engineId) ? getProvider(engineId).label : 'ACP CLI';
      try {
        sender(event);
        const resolved = resolveService(engineId);
        return await fn(event, engineId, resolved, ...args);
      } catch (error) {
        return failure(error, label);
      }
    });
  }

  register('status', async (event, _engineId, { service }, cfg) => {
    await ensurePermissions?.(event);
    return service.status(cfg);
  });

  register('connect', async (event, engineId, { service }, cfg, target) => {
    await ensurePermissions?.(event);
    const context = await currentTarget(event, engineId, cfg, target, { requireSession: false, allowOtherMode: true, connectionOnly: true });
    if (target?.reconnect === true) await service.disconnect(cfg, context);
    return service.connect(cfg, context, { start: true });
  });

  register('lifecycle', async (event, engineId, { service }, action, cfg, target) => {
    if (action === 'status') return service.cliStatus();
    if (action === 'start-cli') {
      const context = await currentTarget(event, engineId, cfg, target, { requireSession: false, connectionOnly: true });
      await service.connect(cfg, context, { start: true });
      return service.cliStatus();
    }
    if (action === 'stop-cli') {
      if ((await readView(event))?.engine !== engineId) throw reject('INVALID_ACP_TARGET', '会话视图已变化');
      return service.stopCli();
    }
    throw reject('INVALID_ACP_TARGET', 'CLI 操作无效');
  });

  register('account', async (_event, engineId, { provider }) => ({
    ok: true,
    engine: engineId,
    installCommand: provider.installCommand,
    permission: acpPermissions.describe(getPermissionMode?.(engineId) || acpPermissions.defaultMode),
  }));

  register('options', async (event, engineId, { service }, cfg, sessionId, apply) => {
    await ensurePermissions?.(event);
    const applying = apply && typeof apply === 'object';
    const context = await currentTarget(event, engineId, cfg, { sessionId }, { requireSession: false, connectionOnly: !applying });
    return applying ? service.setConfig(cfg, context, apply) : service.inspect(cfg, context);
  });

  register('sessions', async (event, engineId, { service }, cfg, target) => service.listHistory(
    cfg,
    await currentTarget(event, engineId, cfg, target, { requireSession: false }),
    { allWorkspaces: true }
  ));

  register('history', async (event, engineId, { service }, cfg, target) => {
    const context = await historyTarget(event, engineId, target, { allowMissingDir: false });
    const nativeSessionId = target?.nativeSessionId;
    return service.openHistory(cfg, {
      ...context,
      ...(nativeSessionId === undefined ? {} : { nativeSessionId: identifier(nativeSessionId, '原生会话标识无效') }),
    });
  });

  register('rename', async (event, engineId, { service }, cfg, target, title) => {
    const context = await historyTarget(event, engineId, target, { allowMissingDir: true });
    return service.renameHistory(cfg, context, title);
  });

  register('archive', async (event, engineId, { service }, cfg, target, archived) => {
    const context = await historyTarget(event, engineId, target, { allowMissingDir: true });
    return service.setHistoryArchived(cfg, context, archived === true);
  });

  register('delete', async (event, engineId, { service }, cfg, target) => {
    const context = await historyTarget(event, engineId, target, { allowMissingDir: true });
    return service.deleteHistory(cfg, context);
  });

  register('queue', async (event, engineId, { service }, cfg, target) => service.changeInput(
    cfg,
    await currentTarget(event, engineId, cfg, target),
    { kind: 'list' }
  ));

  register('input', async (event, engineId, { service }, cfg, target, action) => {
    const context = await currentTarget(event, engineId, cfg, target);
    if (!action || !['queue', 'enqueue', 'edit', 'remove', 'pause', 'resume', 'steer', 'reconcile', 'cancel-detached', 'prioritize'].includes(action.kind)) {
      throw reject('INVALID_ACP_INPUT', '待发操作无效');
    }
    return service.changeInput(cfg, context, action.kind === 'queue' ? { ...action, kind: 'enqueue' } : action);
  });

  register('review', async (event, engineId, { service, provider }, context, id) => {
    const { owner, scope } = assertRun(event, context, engineId);
    const view = await readView(event);
    if (view?.engine !== engineId || view.sessionId !== scope.sessionId || view.rootId !== scope.rootId
        || (view.projectId || scope.workspaceRoot) !== scope.projectId) {
      throw reject('INVALID_ACP_TARGET', `请回到请求所属的 ${provider.label} 会话`);
    }
    const request = service.permissionRequest(scope, id);
    if (request?.ok !== true) throw reject('ACP_REVIEW_EXPIRED', '此确认请求已失效');
    const key = JSON.stringify([owner, engineId, scope.requestId, id]);
    if (activeReviews.has(key)) throw reject('ACP_REVIEW_BUSY', '此请求正在确认');
    activeReviews.add(key);
    try {
      const accept = request.choices.find(c => String(c.kind || '') === 'allow_once');
      const decline = request.choices.find(c => String(c.kind || '') === 'reject_once')
        || request.choices.find(c => /reject|deny/i.test(String(c.kind || '')));
      const title = request.toolCall?.title || '工具操作';
      const details = [];
      const raw = request.toolCall?.rawInput;
      const fields = ['command', 'cmd', 'script', 'patch', 'diff', 'content', 'path', 'file_path', 'filePath', 'url'];
      if (request.toolCall?.kind === 'execute') fields.unshift('CommandLine');
      for (const field of fields) {
        if (typeof raw?.[field] === 'string') details.push(field + '\n' + raw[field]);
      }
      for (const part of Array.isArray(request.toolCall?.content) ? request.toolCall.content : []) {
        if (part.type === 'diff' && typeof part.path === 'string') {
          details.push(part.path + '\n− ' + (part.oldText || '') + '\n+ ' + (part.newText || ''));
        }
      }
      const canAllow = Boolean(accept && request.canAllow && details.length && details.join('').length <= 128000);
      const answer = await openApproval(owner, scope, {
        engineId,
        engineLabel: provider.label,
        title,
        details: canAllow ? details : [],
        canAllow,
        signal: request.signal,
      });
      assertRun(event, context, engineId);
      const latest = await readView(event);
      if (latest?.engine !== engineId || latest.sessionId !== scope.sessionId || latest.rootId !== scope.rootId
          || (latest.projectId || scope.workspaceRoot) !== scope.projectId) {
        throw reject('INVALID_ACP_TARGET', '会话已变化，未放行旧确认');
      }
      if (service.permissionRequest(scope, id)?.ok !== true) throw reject('ACP_REVIEW_EXPIRED', '此确认请求已失效');
      return service.permissionResult(scope, id, answer.approved && canAllow ? accept.optionId : decline?.optionId ?? null);
    } finally {
      activeReviews.delete(key);
    }
  });

  register('question-result', async (event, engineId) => {
    const view = await readView(event);
    if (view?.engine !== engineId) throw reject('INVALID_ACP_TARGET', '会话视图已变化');
    return { ok: false, errorCode: 'ACP_UNSUPPORTED', error: '当前 CLI 未启用结构化提问回传' };
  });

  register('terminal-action', async (event, engineId, { service, provider }, action, cfg) => {
    const view = await readView(event).catch(() => null);
    const projectRoot = view?.rootId ? await workspaceDirectory(view.rootId).catch(() => undefined) : undefined;
    const launch = await service.resolveTerminalLaunch(action, cfg, projectRoot);
    if (typeof openTerminalAction !== 'function') {
      throw reject('ACP_TERMINAL_UNAVAILABLE', '当前环境无法打开集成终端');
    }
    return openTerminalAction({ engineId, label: provider.label, cwd: projectRoot, ...launch });
  });

  return { currentTarget, failure };
}

module.exports = { createIpc, failure, workspaceDirectory };
