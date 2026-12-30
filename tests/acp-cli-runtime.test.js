'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const {
  resolveCliExecutable,
  parseShimTarget,
  buildCleanEnvironment,
  quotePowerShell,
  resolvePowerShellExe,
  buildPowerShellEncodedCommand,
  buildInteractiveTerminalLauncher,
  stopChildProcess,
  normalizeProxyUrl,
} = require('../src/main/acp/acp-cli-runtime');
const { getProvider } = require('../src/main/acp/providers');
const { EventEmitter } = require('node:events');

function makeTmpDir(prefix = 'acp-rt-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('traecli.cmd resolves cleanly to real traex.exe outside project', async () => {
  const binDir = makeTmpDir('acp-trae-bin 空格中文-');
  const projDir = makeTmpDir('acp-proj-');
  try {
    const exe = path.join(binDir, 'traex.exe');
    const cmd = path.join(binDir, 'traecli.cmd');
    fs.writeFileSync(exe, 'MZ-fake');
    fs.writeFileSync(cmd, '@echo off\r\n"%~dp0traex.exe" %*\r\n');
    const resolved = await resolveCliExecutable({
      provider: getProvider('trae-cli'),
      executablePath: cmd,
      projectRoot: projDir,
    });
    const realExe = (fs.realpathSync.native || fs.realpathSync)(exe);
    assert.equal(resolved.command.toLowerCase(), realExe.toLowerCase());
    assert.deepEqual([...resolved.baseArgs], []);
    assert.equal(resolved.source, 'explicit');
  } finally {
    fs.rmSync(binDir, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
  }
});

test('codebuddy.cmd npm wrapper resolves to node.exe + single JS entry without forwarding shim flags', async () => {
  const binDir = makeTmpDir('acp-cb-bin-');
  const projDir = makeTmpDir('acp-proj-');
  try {
    const pkgDir = path.join(binDir, 'node_modules', '@tencent-ai', 'codebuddy-code');
    fs.mkdirSync(pkgDir, { recursive: true });
    const entry = path.join(pkgDir, 'cli.js');
    const fakeNode = path.join(binDir, process.platform === 'win32' ? 'node.exe' : 'node');
    const cmd = path.join(binDir, 'codebuddy.cmd');
    fs.writeFileSync(entry, 'console.log("ok")');
    fs.writeFileSync(fakeNode, 'fake-node');
    fs.writeFileSync(
      cmd,
      '@ECHO off\r\n"%~dp0node.exe" --eval "evil()" -r malicious "%~dp0node_modules\\@tencent-ai\\codebuddy-code\\cli.js" %*\r\n'
    );
    const resolved = await resolveCliExecutable({
      provider: getProvider('workbuddy-cli'),
      executablePath: cmd,
      projectRoot: projDir,
    });
    const realNode = (fs.realpathSync.native || fs.realpathSync)(fakeNode);
    const realEntry = (fs.realpathSync.native || fs.realpathSync)(entry);
    assert.equal(resolved.command.toLowerCase(), realNode.toLowerCase());
    assert.equal(resolved.baseArgs.length, 1);
    assert.equal(resolved.baseArgs[0].toLowerCase(), realEntry.toLowerCase());
  } finally {
    fs.rmSync(binDir, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
  }
});

test('rejects executables or shim targets located inside projectRoot', async () => {
  const projDir = makeTmpDir('acp-proj-inside-');
  try {
    const fakeExe = path.join(projDir, 'traex.exe');
    fs.writeFileSync(fakeExe, 'evil');
    await assert.rejects(
      resolveCliExecutable({
        provider: getProvider('trae-cli'),
        executablePath: fakeExe,
        projectRoot: projDir,
      }),
      err => err.code === 'ACP_INVALID_PATH'
    );
  } finally {
    fs.rmSync(projDir, { recursive: true, force: true });
  }
});

test('buildCleanEnvironment strips NODE_OPTIONS and filters extraEnv by allowedEnvKeys', () => {
  const wb = getProvider('workbuddy-cli');
  const clean = buildCleanEnvironment(
    {
      PATH: process.env.PATH,
      NODE_OPTIONS: '--inspect=9229',
      RANDOM_SECRET: 'should-not-leak',
      CODEBUDDY_INTERNET_ENVIRONMENT: 'internal',
    },
    {
      allowedEnvKeys: wb.allowedEnvKeys,
      extraEnv: {
        ...wb.buildProviderEnv({ workbuddyEnv: 'invalid-injected' }),
        UNLISTED_EXTRA: 'must-be-dropped',
      },
    }
  );
  assert.equal(clean.NODE_OPTIONS, undefined);
  assert.equal(clean.RANDOM_SECRET, undefined);
  assert.equal(clean.UNLISTED_EXTRA, undefined);
  assert.equal(clean.CODEBUDDY_INTERNET_ENVIRONMENT, 'internal');

  const safeEnv = wb.buildProviderEnv({ workbuddyEnv: 'external' });
  assert.deepEqual(safeEnv, { CODEBUDDY_INTERNET_ENVIRONMENT: 'external' });
  const badEnv = wb.buildProviderEnv({ workbuddyEnv: 'evil;rm -rf /' });
  assert.deepEqual(badEnv, {});
});

test('buildPowerShellEncodedCommand safely encodes special chars without cmd.exe parsing', () => {
  const cmd = 'C:\\Users\\a & b 中文\\traex.exe';
  const args = ['login', '--from-app'];
  const encoded = buildPowerShellEncodedCommand(cmd, args);
  const decoded = Buffer.from(encoded, 'base64').toString('utf16le');
  assert.equal(decoded, "& 'C:\\Users\\a & b 中文\\traex.exe' 'login' '--from-app'");
});

test('buildInteractiveTerminalLauncher uses Start-Process with real TTY and strips TERM/NODE_OPTIONS', () => {
  const cmd = "C:\\Users\\O'Brien & 中文\\traex.exe";
  const cwd = "D:\\work\\a\u2019 & b\\proj";
  const { powershellExe, innerEncoded, launcherEncoded } = buildInteractiveTerminalLauncher(cmd, ['login', '--from-app'], {
    cwd,
    title: 'Trae CLI - KiraKira',
  });
  const inner = Buffer.from(innerEncoded, 'base64').toString('utf16le');
  const outer = Buffer.from(launcherEncoded, 'base64').toString('utf16le');
  assert.match(inner, /Remove-Item Env:TERM -ErrorAction SilentlyContinue/);
  assert.match(inner, /Remove-Item Env:NODE_OPTIONS -ErrorAction SilentlyContinue/);
  assert.match(inner, /WindowTitle = 'Trae CLI - KiraKira'/);
  assert.match(inner, /& 'C:\\Users\\O''Brien & 中文\\traex\.exe' 'login' '--from-app'/);
  assert.ok(outer.includes(`Start-Process -FilePath '${powershellExe}'`));
  if (process.platform === 'win32') {
    assert.match(powershellExe, /\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);
  }
  assert.match(outer, /-WindowStyle Normal/);
  assert.match(outer, /-WorkingDirectory 'D:\\work\\a\u2019\u2019 & b\\proj'/);
  assert.match(outer, /-PassThru; \$p\.Id/);
  const noCwd = buildInteractiveTerminalLauncher(cmd, []);
  const noCwdOuter = Buffer.from(noCwd.launcherEncoded, 'base64').toString('utf16le');
  assert.doesNotMatch(noCwdOuter, /-WorkingDirectory/);
});

test('quotePowerShell escapes all 5 PowerShell 5.1 single-quote delimiters and rejects NUL', () => {
  assert.throws(() => quotePowerShell('bad\0arg'), err => err.code === 'ACP_INVALID_ARG');
  const payload = "a'b\u2018c\u2019d\u201ae\u201bf; Write-Output INJECTED; #";
  const quoted = quotePowerShell(payload);
  assert.equal(quoted, "'a''b\u2018\u2018c\u2019\u2019d\u201a\u201ae\u201b\u201bf; Write-Output INJECTED; #'");
  if (process.platform === 'win32') {
    const { execFileSync } = require('node:child_process');
    const psExe = resolvePowerShellExe();
    const encoded = Buffer.from(`Write-Output ${quoted}`, 'utf16le').toString('base64');
    const out = execFileSync(psExe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      encoding: 'utf8',
    }).trim();
    assert.equal(out, payload);
  }
});

test('trae-cli provider bypasses broken Windows AGENTS.md sandbox walk and uses personal login', () => {
  const trae = getProvider('trae-cli');
  assert.equal(trae.exitNeedsKill, true);
  assert.deepEqual(trae.buildSpawnArgs({ permissionMode: 'ask', platform: 'win32' }), ['acp', 'serve', '-c', 'project_doc_max_bytes=0']);
  assert.deepEqual(trae.buildSpawnArgs({ permissionMode: 'full-access', platform: 'win32' }), ['acp', 'serve', '-c', 'project_doc_max_bytes=0']);
  assert.deepEqual(trae.buildSpawnArgs({ permissionMode: 'full-access', platform: 'linux' }), ['acp', 'serve', '--yolo']);
  assert.deepEqual(trae.buildSpawnArgs({ permissionMode: 'ask', platform: 'linux' }), ['acp', 'serve']);
  assert.deepEqual(trae.terminalActionArgs('sandbox-setup', { platform: 'win32' }), ['-c', 'project_doc_max_bytes=0']);
  assert.deepEqual(trae.terminalActionArgs('sandbox-setup', { platform: 'linux' }), []);
  assert.deepEqual(trae.terminalActionArgs('login'), ['login', '--personal']);
  assert.deepEqual(trae.terminalActionArgs('login-app'), ['login', '--from-app']);
});

test('parseShimTarget ignores shell metacharacters', () => {
  const res = parseShimTarget('"%~dp0foo.js&calc.exe" %*', 'C:\\bin', path.win32, 'win32');
  assert.equal(res, null);
});

test('normalizeProxyUrl validates format strictly', () => {
  assert.equal(normalizeProxyUrl('http://127.0.0.1:7890', 'Trae CLI'), 'http://127.0.0.1:7890');
  assert.equal(normalizeProxyUrl('', 'Trae CLI'), '');
  assert.throws(() => normalizeProxyUrl('http://user:pass@127.0.0.1:7890', 'Trae CLI'), /代理地址格式无效/);
  assert.throws(() => normalizeProxyUrl('127.0.0.1:99999', 'Trae CLI'), /代理地址格式无效/);
});

test('stopChildProcess kills stubborn processes that ignore stdin EOF', async () => {
  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.stdin = { end() {} };
  let killed = false;
  child.kill = () => {
    killed = true;
    child.exitCode = 1;
    child.emit('exit', 1);
    child.emit('close', 1);
  };
  await stopChildProcess(child, { graceMs: 30, killMs: 120 });
  assert.equal(killed, true);
});
