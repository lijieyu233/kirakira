'use strict';

const path = require('path');

const ID = 'trae-cli';
const LABEL = 'Trae CLI';
const SHORT_LABEL = 'Trae';
const INSTALL_CMD = 'irm https://trae.cn/trae-cli/install.ps1 | iex';

function executableNames(platform = process.platform) {
  return platform === 'win32'
    ? ['traex.exe', 'traecli.cmd', 'traecli.exe', 'trae-cli.cmd']
    : ['traecli', 'traex'];
}

function defaultPaths({ env = process.env, platform = process.platform, api = path.win32 } = {}) {
  const out = [];
  if (platform === 'win32' && env.LOCALAPPDATA) {
    out.push(api.join(env.LOCALAPPDATA, 'Programs', 'TraeCLI', 'bin', 'traex.exe'));
    out.push(api.join(env.LOCALAPPDATA, 'Programs', 'TraeCLI', 'bin', 'traecli.cmd'));
  } else if (env.HOME) {
    out.push(api.join(env.HOME, '.local', 'bin', 'traecli'));
    out.push(api.join(env.HOME, '.trae-cli', 'bin', 'traecli'));
  }
  return out;
}

function buildSpawnArgs({ permissionMode = 'ask', platform = process.platform } = {}) {
  const args = ['acp', 'serve'];
  // Trae CLI 0.226.0 on Windows fails session/new when managed deny_read carveouts
  // collide with the AGENTS.md fs_sandbox walk; skipping project doc loading avoids the crash.
  if (platform === 'win32') {
    args.push('-c', 'project_doc_max_bytes=0');
  }
  // On Windows, --yolo sets approval_policy=never which hard-blocks PowerShell fallback under App
  // credential protection. Leave approval_policy at default on win32 so acp-cli-service can
  // auto-approve allow_once via session/request_permission when the main-process store is full-access.
  if (permissionMode === 'full-access' && platform !== 'win32') {
    args.push('--yolo');
  }
  return args;
}

function buildProviderEnv() {
  return {};
}

function probeUrl() {
  return 'https://trae.cn/';
}

function initializeParams() {
  return {
    protocolVersion: 1,
    clientCapabilities: {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
    },
    clientInfo: { name: 'kirakira', version: '1.0.0' },
  };
}

function classifyRemoteError(error, method) {
  const code = error?.code;
  const message = String(error?.message || '');
  const data = error?.data;
  const dataStr = typeof data === 'string' ? data : (data ? JSON.stringify(data) : '');
  if (code === -32000 && /authentication required|not logged in|unauthorized/i.test(message)) {
    return {
      code: 'ACP_AUTH_REQUIRED',
      kind: 'authenticationRequired',
      message: '请先登录 Trae CLI（可在设置中点「终端登录」）',
    };
  }
  if (/filesystem sandbox cannot be enforced/i.test(dataStr) || /filesystem sandbox cannot be enforced/i.test(message)) {
    return {
      code: 'ACP_SANDBOX_SETUP_REQUIRED',
      kind: 'sandboxSetupRequired',
      message: 'Trae CLI 需首次初始化本地沙箱，请在终端运行 traecli 并按回车创建沙箱',
    };
  }
  if (code === -32601 || /method not found/i.test(message) || /method not found/i.test(dataStr)) {
    return {
      code: 'ACP_METHOD_UNSUPPORTED',
      kind: 'unsupportedMethod',
      message: `${LABEL} 不支持 ${method}`,
    };
  }
  if (code === -32002 || /resource not found|session.*not found|no such session/i.test(`${message} ${dataStr}`)) {
    return {
      code: 'ACP_SESSION_NOT_FOUND',
      kind: 'sessionNotFound',
      message: `${LABEL} 未找到该会话`,
    };
  }
  if (/corrupt or unreadable/i.test(dataStr)) {
    return {
      code: 'ACP_SESSION_ERROR',
      kind: 'remoteError',
      message: 'Trae CLI 创建会话失败，请检查本地状态或重新登录',
    };
  }
  return {
    code: code ?? 'ACP_REMOTE_ERROR',
    kind: 'remoteError',
    message: `${LABEL} 请求失败`,
  };
}

function terminalActionArgs(action, { platform = process.platform } = {}) {
  if (action === 'login') return ['login', '--personal'];
  if (action === 'login-app') return ['login', '--from-app'];
  if (action === 'login-browser') return ['login', '--personal'];
  if (action === 'sandbox-setup') return platform === 'win32' ? ['-c', 'project_doc_max_bytes=0'] : [];
  return null;
}

module.exports = Object.freeze({
  id: ID,
  label: LABEL,
  shortLabel: SHORT_LABEL,
  permissionKey: 'traePermission',
  pathCfgKey: 'traePath',
  proxyCfgKey: 'traeProxy',
  modelCfgKey: 'traeModel',
  reasoningCfgKey: 'traeReasoning',
  installCommand: INSTALL_CMD,
  allowedEnvKeys: Object.freeze(['TRAECLI_PERSONAL_ACCESS_TOKEN', 'TRAECLI_HOST']),
  versionArgs: Object.freeze(['--version']),
  acpHelpArgs: Object.freeze(['acp', '--help']),
  acpHelpPattern: /\bagent client protocol\b|\bacp server\b|\bserve\b/i,
  requiresLocalSessionCheckBeforeLoad: false,
  exitNeedsKill: true,
  supportsSteering: true,
  // Gate 2 real probe (v0.226.0, originator=traex-acp): advertises mcpCapabilities.http=true
  // but ignores session/new.mcpServers (session.mcp_server_count=0, 0 HTTP requests).
  supportsHttpMcp: false,
  executableNames,
  defaultPaths,
  buildSpawnArgs,
  buildProviderEnv,
  probeUrl,
  initializeParams,
  classifyRemoteError,
  terminalActionArgs,
  configFingerprintExtras: () => ({}),
});
