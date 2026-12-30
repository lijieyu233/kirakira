'use strict';

const fs = require('fs/promises');
const fsSync = require('fs');
const path = require('path');
const os = require('os');
const net = require('node:net');
const { spawn } = require('child_process');

const MAX_SHIM_BYTES = 16 * 1024;
const ALLOWED_SCRIPT_EXTS = new Set(['.js', '.cjs', '.mjs']);

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

function pathApi(platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

function envValue(env, key) {
  const found = Object.keys(env || {}).find(name => name.toLowerCase() === key.toLowerCase());
  return found ? env[found] : undefined;
}

function within(file, root, api, platform) {
  if (!file || !root) return false;
  const normalize = value => {
    let result = api.resolve(value).replace(/^\\\\\?\\/, '');
    if (platform === 'win32') result = result.toLowerCase();
    return result;
  };
  const relative = api.relative(normalize(root), normalize(file));
  return relative === '' || (!relative.startsWith('..' + api.sep) && relative !== '..' && !api.isAbsolute(relative));
}

function absoluteDirs(env, platform, projectRoot) {
  const api = pathApi(platform);
  const value = envValue(env, 'PATH') || '';
  return value.split(platform === 'win32' ? ';' : ':').filter(dir =>
    dir && api.isAbsolute(dir) && (!projectRoot || !within(dir, projectRoot, api, platform))
  );
}

async function resolveSafeFileOutside(candidatePath, { realRoot, projectRoot, api, platform }) {
  if (typeof candidatePath !== 'string' || !api.isAbsolute(candidatePath)) return null;
  if (projectRoot && within(candidatePath, projectRoot, api, platform)) return null;
  try {
    const resolved = await fs.realpath(candidatePath);
    if (realRoot && within(resolved, realRoot, api, platform)) return null;
    if (projectRoot && within(resolved, projectRoot, api, platform)) return null;
    const st = await fs.stat(resolved);
    if (!st.isFile()) return null;
    return resolved;
  } catch {
    return null;
  }
}

async function resolveNodeExecutable({ shimDir, env, platform, projectRoot, realRoot }) {
  const api = pathApi(platform);
  const nodeName = platform === 'win32' ? 'node.exe' : 'node';
  const dirs = [];
  if (shimDir && api.isAbsolute(shimDir)) dirs.push(shimDir);
  for (const dir of absoluteDirs(env, platform, projectRoot)) {
    if (!dirs.includes(dir)) dirs.push(dir);
  }
  for (const dir of dirs) {
    const resolved = await resolveSafeFileOutside(api.join(dir, nodeName), { realRoot, projectRoot, api, platform });
    if (resolved) return resolved;
  }
  return null;
}

function parseShimTarget(content, shimDir, api, platform) {
  // Reject oversized or empty shims
  if (typeof content !== 'string' || !content.trim()) return null;
  // Pattern 1: npm/pnpm .cmd or .ps1 wrapper pointing to a single JS entry relative to %dp0%/%~dp0%/$basedir
  // Deliberately ignore all extra flags inside the shim (never forward -r/--eval/--inspect/etc.).
  const jsMatches = [];
  const jsRe = /["']?(?:%~dp0|%dp0%|\$basedir[\\/])([^"'\r\n&|;<>`^]+?\.(?:mjs|cjs|js))(?=["'\s]|$)/gi;
  let m;
  while ((m = jsRe.exec(content)) !== null) {
    const relRaw = m[1];
    if (/[&|;<>`^]/.test(relRaw)) continue;
    const rel = relRaw.replace(/[\\/]+/g, api.sep);
    const full = api.resolve(shimDir, rel);
    const ext = api.extname(full).toLowerCase();
    if (!ALLOWED_SCRIPT_EXTS.has(ext)) continue;
    if (!jsMatches.includes(full)) jsMatches.push(full);
  }
  if (jsMatches.length === 1) {
    return { kind: 'js', target: jsMatches[0] };
  }
  if (jsMatches.length > 1) return null;
  // Pattern 2: native exe wrapper, e.g. "%~dp0traex.exe" %* (never treat node.exe alone as the target binary)
  const exeRe = /["']?(?:%~dp0|%dp0%|\$basedir[\\/])([^"'\r\n&|;<>`^]+?\.exe)(?=["'\s]|$)(?:\s+%\*|\s+\$args)?/i;
  const exeMatch = exeRe.exec(content);
  if (exeMatch && !/[&|;<>`^]/.test(exeMatch[1])) {
    const rel = exeMatch[1].replace(/[\\/]+/g, api.sep);
    const full = api.resolve(shimDir, rel);
    if (api.basename(full).toLowerCase() === 'node.exe') return null;
    return { kind: 'exe', target: full };
  }
  return null;
}

async function resolveWrapperOrBinary(candidateFile, { env, platform, projectRoot, realRoot, source, allowedBasenames }) {
  const api = pathApi(platform);
  if (typeof candidateFile !== 'string' || !api.isAbsolute(candidateFile)) return null;
  const base = api.basename(candidateFile).toLowerCase();
  if (allowedBasenames && !allowedBasenames.includes(base)) return null;
  const resolvedFile = await resolveSafeFileOutside(candidateFile, { realRoot, projectRoot, api, platform });
  if (!resolvedFile) return null;

  const ext = api.extname(resolvedFile).toLowerCase();
  if (ext === '.cmd' || ext === '.ps1' || ext === '.bat') {
    const st = await fs.stat(resolvedFile);
    if (st.size > MAX_SHIM_BYTES) {
      throw failure('ACP_INVALID_PATH', 'CLI 启动脚本超出安全体积限制');
    }
    const content = await fs.readFile(resolvedFile, 'utf8');
    const shimDir = api.dirname(resolvedFile);
    const parsed = parseShimTarget(content, shimDir, api, platform);
    if (!parsed) {
      throw failure('ACP_INVALID_PATH', '无法安全解析 CLI 包装脚本入口，请直接选择真实可执行文件');
    }
    const resolvedTarget = await resolveSafeFileOutside(parsed.target, { realRoot, projectRoot, api, platform });
    if (!resolvedTarget) {
      throw failure('ACP_INVALID_PATH', 'CLI 包装脚本目标无效或位于项目目录内');
    }
    if (parsed.kind === 'exe') {
      return Object.freeze({
        command: resolvedTarget,
        baseArgs: Object.freeze([]),
        resolvedPath: resolvedTarget,
        wrapperPath: resolvedFile,
        source,
      });
    }
    const nodeExe = await resolveNodeExecutable({ shimDir, env, platform, projectRoot, realRoot });
    if (!nodeExe) {
      throw failure('ACP_NODE_NOT_FOUND', '未找到安全可用的 node 运行时以执行 CLI 脚本');
    }
    return Object.freeze({
      command: nodeExe,
      baseArgs: Object.freeze([resolvedTarget]),
      resolvedPath: resolvedTarget,
      wrapperPath: resolvedFile,
      source,
    });
  }

  return Object.freeze({
    command: resolvedFile,
    baseArgs: Object.freeze([]),
    resolvedPath: resolvedFile,
    wrapperPath: null,
    source,
  });
}

async function resolveCliExecutable({
  provider,
  executablePath,
  env = process.env,
  platform = process.platform,
  projectRoot = process.cwd(),
  trustedPathDirs,
} = {}) {
  const api = pathApi(platform);
  const label = provider?.label || 'ACP CLI';
  const candidates = (typeof provider?.executableNames === 'function'
    ? provider.executableNames(platform)
    : provider?.executableNames) || [];
  const allowedBasenames = candidates.map(n => n.toLowerCase());
  let realRoot = projectRoot;
  if (projectRoot) {
    try { realRoot = await fs.realpath(projectRoot); } catch {}
  }

  if (executablePath !== undefined && executablePath !== null && String(executablePath).trim() !== '') {
    const raw = String(executablePath).trim();
    if (!api.isAbsolute(raw)) {
      throw failure('ACP_INVALID_PATH', `请选择项目目录之外有效的 ${label} 绝对路径`);
    }
    const ext = api.extname(raw).toLowerCase();
    const base = api.basename(raw).toLowerCase();
    const explicitAllowed = allowedBasenames.length
      ? [...new Set([...allowedBasenames, ...(platform === 'win32' ? [base] : [base])])]
      : null;
    if (platform === 'win32' && !['.exe', '.cmd', '.ps1', '.bat'].includes(ext)) {
      throw failure('ACP_INVALID_PATH', `${label} 路径必须指向 .exe、.cmd 或 .ps1 文件`);
    }
    if (allowedBasenames.length && !allowedBasenames.includes(base)) {
      throw failure('ACP_INVALID_PATH', `请选择有效的 ${label} 可执行文件（${candidates.join(' / ')}）`);
    }
    const resolved = await resolveWrapperOrBinary(raw, {
      env, platform, projectRoot, realRoot, source: 'explicit', allowedBasenames: explicitAllowed,
    });
    if (!resolved) {
      throw failure('ACP_INVALID_PATH', `请选择项目目录之外有效的 ${label} 绝对路径`);
    }
    return resolved;
  }

  const dirs = trustedPathDirs || absoluteDirs(env, platform, projectRoot);
  for (const dir of dirs) {
    if (typeof dir !== 'string' || !api.isAbsolute(dir)) continue;
    for (const name of candidates) {
      try {
        const resolved = await resolveWrapperOrBinary(api.join(dir, name), {
          env, platform, projectRoot, realRoot, source: 'path', allowedBasenames,
        });
        if (resolved) return resolved;
      } catch {
        continue;
      }
    }
  }

  const defaultCandidates = typeof provider?.defaultPaths === 'function'
    ? provider.defaultPaths({ env, platform, api })
    : [];
  for (const cand of defaultCandidates) {
    if (!cand || !api.isAbsolute(cand)) continue;
    try {
      const resolved = await resolveWrapperOrBinary(cand, {
        env, platform, projectRoot, realRoot, source: 'default', allowedBasenames,
      });
      if (resolved) return resolved;
    } catch {
      continue;
    }
  }

  throw failure('ACP_INSTALL_NOT_FOUND', `未找到 ${label}，请先安装或在设置中指定可执行文件路径`);
}

function buildCleanEnvironment(env = process.env, options = {}) {
  const inherited = new Set([
    'systemroot', 'windir', 'comspec', 'pathext', 'userprofile', 'home', 'homedrive', 'homepath',
    'localappdata', 'appdata', 'programdata', 'programfiles', 'programfiles(x86)',
    'temp', 'tmp', 'lang', 'lc_all', 'lc_ctype', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
    'ssl_cert_file', 'ssl_cert_dir', 'tz',
  ]);
  if (Array.isArray(options.allowedEnvKeys)) {
    for (const k of options.allowedEnvKeys) {
      if (typeof k === 'string' && !/^node_options$/i.test(k)) inherited.add(k.toLowerCase());
    }
  }
  const clean = {};
  for (const [key, value] of Object.entries(env || {})) {
    if (/^node_options$/i.test(key)) continue;
    if (inherited.has(key.toLowerCase()) && typeof value === 'string') clean[key] = value;
  }
  if (options.extraEnv && typeof options.extraEnv === 'object') {
    const allowedSet = Array.isArray(options.allowedEnvKeys)
      ? new Set(options.allowedEnvKeys.map(k => String(k).toLowerCase()))
      : null;
    for (const [key, value] of Object.entries(options.extraEnv)) {
      if (/^node_options$/i.test(key)) continue;
      if (allowedSet && !allowedSet.has(key.toLowerCase())) continue;
      if (typeof value === 'string') clean[key] = value;
    }
  }
  const platform = options.platform || process.platform;
  clean.PATH = absoluteDirs(env, platform, options.projectRoot).join(platform === 'win32' ? ';' : ':');
  return clean;
}

function normalizeProxyUrl(value, label = 'ACP CLI') {
  const input = String(value ?? '').trim();
  if (!input) return '';
  const match = /^(?:(https?|socks5h?):\/\/)?([a-z0-9.-]+|\[[0-9a-f:.]+\]):(\d{1,5})$/i.exec(input);
  const port = match ? Number(match[3]) : NaN;
  if (!match || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw failure('ACP_INVALID_PROXY', `${label} 代理地址格式无效，例如 http://127.0.0.1:10808`);
  }
  const scheme = (match[1] || 'http').toLowerCase();
  try {
    const parsed = new URL(`${scheme}://${match[2]}:${port}`);
    if (!parsed.hostname || parsed.username || parsed.password) throw new Error('invalid');
    return `${parsed.protocol}//${parsed.hostname}:${port}`;
  } catch {
    throw failure('ACP_INVALID_PROXY', `${label} 代理地址格式无效，例如 http://127.0.0.1:10808`);
  }
}

function environmentWithProxy(proxyUrl, env = process.env, label = 'ACP CLI') {
  const normalized = normalizeProxyUrl(proxyUrl, label);
  if (!normalized) return env;
  const next = {};
  for (const [key, val] of Object.entries(env || {})) {
    if (!/^(https?|all)_proxy$/i.test(key)) next[key] = val;
  }
  next.HTTPS_PROXY = normalized;
  next.HTTP_PROXY = normalized;
  next.ALL_PROXY = normalized;
  return next;
}

function environmentFromSystemProxy(proxy, env = process.env) {
  if (Object.keys(env || {}).some(name => /^(https|all)_proxy$/i.test(name) && env[name])) return env;
  const match = String(proxy || '').split(';')[0].trim().match(/^(PROXY|HTTPS) ([a-z0-9.\-]+|\[[a-f0-9:]+\]):(\d{1,5})$/i);
  if (!match || Number(match[3]) < 1 || Number(match[3]) > 65535) return env;
  const scheme = match[1].toUpperCase() === 'HTTPS' ? 'https' : 'http';
  return { ...env, HTTPS_PROXY: `${scheme}://${match[2]}:${match[3]}` };
}

async function verifyLocalProxy(proxy, label = 'ACP CLI') {
  const url = new URL(proxy);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) return;
  const fallbackPort = url.protocol === 'https:' ? 443 : url.protocol === 'http:' ? 80 : 0;
  const port = Number(url.port || fallbackPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw failure('ACP_INVALID_PROXY', `${label} 代理端口无效`);
  }
  await new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const timeout = setTimeout(unavailable, 1500);
    function unavailable() {
      clearTimeout(timeout);
      socket.destroy();
      reject(failure('ACP_PROXY_UNREACHABLE', `${label} 无法连接配置的本机代理，请启动代理后重试`));
    }
    socket.once('error', unavailable);
    socket.once('connect', () => {
      clearTimeout(timeout);
      socket.destroy();
      resolve();
    });
  });
}

async function resolveProxyEnvironment({ proxyUrl = '', probeUrl = '', resolveSystemProxy, env = process.env, label = 'ACP CLI' } = {}) {
  const explicit = normalizeProxyUrl(proxyUrl, label);
  if (explicit) {
    await verifyLocalProxy(explicit, label);
    return environmentWithProxy(explicit, env, label);
  }
  if (typeof resolveSystemProxy === 'function' && probeUrl) {
    const sysProxy = await resolveSystemProxy(probeUrl).catch(() => '');
    const nextEnv = environmentFromSystemProxy(sysProxy, env);
    if (nextEnv.HTTPS_PROXY) {
      await verifyLocalProxy(nextEnv.HTTPS_PROXY, label).catch(() => {});
    }
    return nextEnv;
  }
  return env;
}

function stopChildProcess(child, { graceMs = 300, killMs = 2000 } = {}) {
  if (!child || child.exitCode != null || child.signalCode != null) return Promise.resolve();
  return new Promise(resolve => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(graceTimer);
      clearTimeout(hardTimer);
      try { child.off?.('close', done); } catch {}
      try { child.off?.('exit', done); } catch {}
      resolve();
    };
    try { child.once?.('close', done); } catch { done(); return; }
    try { child.once?.('exit', done); } catch {}
    try { child.stdin?.end?.(); } catch {}
    const graceTimer = setTimeout(() => {
      try { child.kill?.(); } catch { done(); }
    }, Math.max(0, graceMs));
    const hardTimer = setTimeout(() => {
      try { child.kill?.('SIGKILL'); } catch {}
      done();
    }, Math.max(graceMs + 100, killMs));
  });
}

function spawnAcpCli(spec, { cwd, env = process.env, extraArgs = [], spawnImpl = spawn, platform = process.platform, allowedEnvKeys, extraEnv } = {}) {
  const api = pathApi(platform);
  if (!spec || typeof spec.command !== 'string' || !api.isAbsolute(spec.command)) {
    throw failure('ACP_INVALID_PATH', 'CLI 可执行文件路径无效');
  }
  if (typeof cwd !== 'string' || !api.isAbsolute(cwd)) {
    throw failure('ACP_INVALID_CWD', '项目路径必须是本地绝对路径');
  }
  try {
    const resolvedCmd = fsSync.realpathSync(spec.command);
    const realRoot = fsSync.realpathSync(cwd);
    if (!fsSync.statSync(resolvedCmd).isFile() || within(spec.command, cwd, api, platform) || within(resolvedCmd, realRoot, api, platform)) {
      throw failure('ACP_INVALID_PATH', 'CLI 可执行文件必须位于项目目录之外');
    }
    if (Array.isArray(spec.baseArgs) && spec.baseArgs[0]) {
      const resolvedEntry = fsSync.realpathSync(spec.baseArgs[0]);
      if (!fsSync.statSync(resolvedEntry).isFile() || within(resolvedEntry, realRoot, api, platform)) {
        throw failure('ACP_INVALID_PATH', 'CLI 脚本入口必须位于项目目录之外');
      }
    }
  } catch (err) {
    if (err?.code === 'ACP_INVALID_PATH') throw err;
    throw failure('ACP_INVALID_PATH', 'CLI 路径或项目目录无效');
  }
  const args = [...(spec.baseArgs || []), ...(extraArgs || [])];
  return spawnImpl(spec.command, args, {
    cwd,
    env: buildCleanEnvironment(env, { platform, projectRoot: cwd, allowedEnvKeys, extraEnv }),
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function runProbe(spec, args, { spawnImpl = spawn, env = process.env, platform = process.platform, timeoutMs = 5000, maxProbeBytes = 64 * 1024, allowedEnvKeys, extraEnv } = {}) {
  return new Promise((resolve, reject) => {
    let child, finished = false, bytes = 0;
    const out = [], err = [];
    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (error) { try { child?.kill(); } catch {} reject(error); }
      else resolve(result);
    };
    const timer = setTimeout(() => finish(failure('ACP_PROBE_TIMEOUT', 'CLI 检查超时')), Math.max(1, timeoutMs));
    try {
      child = spawnImpl(spec.command, [...(spec.baseArgs || []), ...args], {
        cwd: os.tmpdir(),
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: buildCleanEnvironment(env, { platform, allowedEnvKeys, extraEnv }),
      });
    } catch (error) {
      finish(failure(['EACCES', 'EPERM'].includes(error?.code) ? 'ACP_START_BLOCKED' : 'ACP_START_FAILED', 'CLI 无法启动'));
      return;
    }
    const push = (bag, chunk) => {
      if (finished) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buf.length;
      if (bytes > maxProbeBytes) finish(failure('ACP_PROBE_LIMIT', 'CLI 检查输出超出限制'));
      else bag.push(buf);
    };
    child.stdout?.on('data', chunk => push(out, chunk));
    child.stderr?.on('data', chunk => push(err, chunk));
    child.on('error', error => finish(failure(['EACCES', 'EPERM'].includes(error?.code) ? 'ACP_START_BLOCKED' : 'ACP_START_FAILED', 'CLI 无法启动')));
    child.on('close', code => finish(null, {
      code,
      stdout: Buffer.concat(out).toString('utf8'),
      stderr: Buffer.concat(err).toString('utf8'),
    }));
  });
}

async function probeAcpCli({ provider, executablePath, env = process.env, platform = process.platform, projectRoot, trustedPathDirs, spawnImpl } = {}) {
  const spec = await resolveCliExecutable({ provider, executablePath, env, platform, projectRoot, trustedPathDirs });
  const versionArgs = provider?.versionArgs || ['--version'];
  const versionRes = await runProbe(spec, versionArgs, { spawnImpl, env, platform, allowedEnvKeys: provider?.allowedEnvKeys });
  const combined = `${versionRes.stdout}\n${versionRes.stderr}`;
  const version = versionRes.code === 0 && combined.match(/(?:^|\s)v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)(?=\s|$)/)?.[1];
  if (!version) {
    throw failure('ACP_VERSION_FAILED', `无法读取 ${provider?.label || 'CLI'} 版本`);
  }
  const acpCheck = provider?.acpHelpArgs
    ? await runProbe(spec, provider.acpHelpArgs, { spawnImpl, env, platform, allowedEnvKeys: provider?.allowedEnvKeys })
    : { code: 0, stdout: '', stderr: '' };
  const acpText = `${acpCheck.stdout}\n${acpCheck.stderr}`;
  if (provider?.acpHelpPattern && (acpCheck.code !== 0 || !provider.acpHelpPattern.test(acpText))) {
    throw failure('ACP_UNAVAILABLE', `此 ${provider?.label || 'CLI'} 版本不支持 ACP 模式`);
  }
  return {
    ok: true,
    executablePath: spec.resolvedPath,
    command: spec.command,
    baseArgs: [...spec.baseArgs],
    source: spec.source,
    version,
    acpAvailable: true,
  };
}

function quotePowerShell(value) {
  const s = String(value);
  if (s.includes('\0')) throw failure('ACP_INVALID_ARG', '命令行参数包含非法空字符');
  return `'${s.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;
}

function resolvePowerShellExe(env = process.env, platform = process.platform) {
  if (platform === 'win32') {
    const candidate = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    try {
      if (fsSync.existsSync(candidate)) return candidate;
    } catch {}
  }
  return 'powershell.exe';
}

function buildPowerShellEncodedCommand(command, args = []) {
  const script = '& ' + [command, ...args].map(quotePowerShell).join(' ');
  return Buffer.from(script, 'utf16le').toString('base64');
}

function buildInteractiveTerminalLauncher(command, args = [], { cwd, title, env = process.env, platform = process.platform } = {}) {
  const powershellExe = resolvePowerShellExe(env, platform);
  const innerParts = [
    'Remove-Item Env:TERM -ErrorAction SilentlyContinue',
    'Remove-Item Env:NODE_OPTIONS -ErrorAction SilentlyContinue',
  ];
  if (title && typeof title === 'string') {
    const safeTitle = title.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 80);
    if (safeTitle) {
      innerParts.push(`try { $Host.UI.RawUI.WindowTitle = ${quotePowerShell(safeTitle)} } catch {}`);
    }
  }
  innerParts.push('& ' + [command, ...args].map(quotePowerShell).join(' '));
  const innerEncoded = Buffer.from(innerParts.join('; '), 'utf16le').toString('base64');
  const outerParts = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    `$p = Start-Process -FilePath ${quotePowerShell(powershellExe)} -ArgumentList @('-NoExit', '-EncodedCommand', ${quotePowerShell(innerEncoded)}) -WindowStyle Normal${cwd ? ` -WorkingDirectory ${quotePowerShell(cwd)}` : ''} -PassThru`,
    '$p.Id',
  ];
  return {
    powershellExe,
    innerEncoded,
    launcherEncoded: Buffer.from(outerParts.join('; '), 'utf16le').toString('base64'),
  };
}

module.exports = {
  resolveCliExecutable,
  parseShimTarget,
  buildCleanEnvironment,
  quotePowerShell,
  resolvePowerShellExe,
  buildPowerShellEncodedCommand,
  buildInteractiveTerminalLauncher,
  normalizeProxyUrl,
  environmentWithProxy,
  environmentFromSystemProxy,
  verifyLocalProxy,
  resolveProxyEnvironment,
  stopChildProcess,
  spawnAcpCli,
  probeAcpCli,
  within,
};
