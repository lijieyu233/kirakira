'use strict';

const path = require('path');

const ID = 'workbuddy-cli';
const LABEL = 'WorkBuddy CLI';
const SHORT_LABEL = 'WorkBuddy';
const INSTALL_CMD = 'irm https://copilot.tencent.com/cli/install.ps1 | iex';

const ALLOWED_SITES = new Set(['', 'internal', 'external', 'iOA', 'selfhosted']);

function normalizeSite(site) {
  const raw = String(site ?? '').trim();
  return ALLOWED_SITES.has(raw) ? raw : '';
}

function executableNames(platform = process.platform) {
  return platform === 'win32'
    ? ['codebuddy.exe', 'codebuddy.cmd', 'codebuddy.ps1']
    : ['codebuddy'];
}

function defaultPaths({ env = process.env, platform = process.platform, api = path.win32 } = {}) {
  const out = [];
  if (platform === 'win32' && env.LOCALAPPDATA) {
    out.push(api.join(env.LOCALAPPDATA, 'codebuddy', 'bin', 'codebuddy.exe'));
  } else if (env.HOME) {
    out.push(api.join(env.HOME, '.local', 'bin', 'codebuddy'));
  }
  return out;
}

const PERM_MODE_MAP = Object.freeze({
  ask: 'default',
  'workspace-auto': 'acceptEdits',
  'full-access': 'bypassPermissions',
});

function buildSpawnArgs({ permissionMode = 'ask' } = {}) {
  const args = ['--acp'];
  const mapped = PERM_MODE_MAP[permissionMode];
  if (mapped) {
    args.push('--permission-mode', mapped);
  }
  return args;
}

function buildProviderEnv(cfg = {}) {
  const site = normalizeSite(cfg?.workbuddyEnv);
  return site ? { CODEBUDDY_INTERNET_ENVIRONMENT: site } : {};
}

function probeUrl(cfg = {}) {
  const site = normalizeSite(cfg?.workbuddyEnv);
  return site === 'external' ? 'https://www.codebuddy.ai/' : 'https://copilot.tencent.com/';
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

function sanitizeDisplayText(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/(?:bearer|token|secret|key)\s*[:=]\s*\S+/gi, '[已脱敏]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 200);
}

function classifyRemoteError(error, method) {
  const code = error?.code;
  const message = String(error?.message || '');
  const data = error?.data && typeof error.data === 'object' ? error.data : null;
  const details = typeof data?.details === 'string' ? data.details : (typeof error?.data === 'string' ? error.data : '');

  // Phase 0 real finding: CodeBuddy returns -32603 with data.details = "Method not found: session/list"
  if (code === -32601 || /method not found/i.test(message) || /method not found/i.test(details)) {
    return {
      code: 'ACP_METHOD_UNSUPPORTED',
      kind: 'unsupportedMethod',
      message: `${LABEL} 不支持 ${method}`,
    };
  }
  const statusCode = Number(data?.statusCode);
  const display = sanitizeDisplayText(data?.displayMsg?.zh || data?.displayMsg?.en || '');
  if (code === -32000 || statusCode === 401 || /authentication required|not logged in|unauthorized/i.test(`${message} ${details}`)) {
    return {
      code: 'ACP_AUTH_REQUIRED',
      kind: 'authenticationRequired',
      message: display || '请先登录 WorkBuddy CLI（可在设置中点「终端登录」）',
    };
  }
  if (code === -32002 || /resource not found|session.*not found|no such session/i.test(`${message} ${details}`)) {
    return {
      code: 'ACP_SESSION_NOT_FOUND',
      kind: 'sessionNotFound',
      message: `${LABEL} 未找到该会话`,
    };
  }
  if (statusCode === 403 && display) {
    return {
      code: 'ACP_ACCOUNT_RESTRICTED',
      kind: 'accountRestricted',
      message: display,
    };
  }
  if (display) {
    return {
      code: code ?? 'ACP_REMOTE_ERROR',
      kind: 'remoteError',
      message: display,
    };
  }
  return {
    code: code ?? 'ACP_REMOTE_ERROR',
    kind: 'remoteError',
    message: `${LABEL} 请求失败`,
  };
}

function terminalActionArgs(action) {
  if (action === 'login') return [];
  return null;
}

module.exports = Object.freeze({
  id: ID,
  label: LABEL,
  shortLabel: SHORT_LABEL,
  permissionKey: 'workbuddyPermission',
  pathCfgKey: 'workbuddyPath',
  proxyCfgKey: 'workbuddyProxy',
  modelCfgKey: 'workbuddyModel',
  reasoningCfgKey: 'workbuddyReasoning',
  installCommand: INSTALL_CMD,
  allowedEnvKeys: Object.freeze(['CODEBUDDY_INTERNET_ENVIRONMENT']),
  versionArgs: Object.freeze(['--version']),
  acpHelpArgs: Object.freeze(['--help']),
  acpHelpPattern: /--acp\b/i,
  // Phase 0 real finding: CodeBuddy silently creates an empty session on unknown UUID in session/load.
  requiresLocalSessionCheckBeforeLoad: true,
  // Phase 0 real finding: CodeBuddy does not exit on stdin EOF.
  exitNeedsKill: true,
  supportsSteering: false,
  // Gate 2 real probe (v2.192.0): completes initialize -> notifications/initialized -> tools/list (56 tools).
  supportsHttpMcp: true,
  allowedSites: ALLOWED_SITES,
  normalizeSite,
  executableNames,
  defaultPaths,
  buildSpawnArgs,
  buildProviderEnv,
  probeUrl,
  initializeParams,
  classifyRemoteError,
  terminalActionArgs,
  configFingerprintExtras: (cfg = {}) => ({ workbuddyEnv: normalizeSite(cfg?.workbuddyEnv) }),
});
