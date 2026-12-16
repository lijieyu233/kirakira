// launch-presets.js —— 伴生应用默认启动预设发现（仅在尚无用户配置文件时提供开箱条目）
// 设计要点：
//   · Windows 上位于 D 盘项目目录的 Electron 35 二进制易受本机 WDAC / 策略影响秒退（0x80000003），
//     而安装在 %LOCALAPPDATA%\Live2DStudio 的便携版/解压版可稳定无拦截拉起，且能被 taskkill /T /F 整树清理；
//     因此检测顺序优先使用 %LOCALAPPDATA%\Live2DStudio，其次才回退到同级工作区工程。
//   · 不写死用户名或机器私有路径，未检测到本机安装时返回空数组，避免给无此工具的环境注入死条目。
const fs = require('fs');
const os = require('os');
const path = require('path');

const LIVE2D_STUDIO_LAUNCH_ID = 'live2d-studio01';
const LIVE2D_STUDIO_QUICK_ID = 'qdev_live2d_studio';
const LIVE2D_STUDIO_NAME = 'Live2D Studio';
const LIVE2D_STUDIO_CATEGORY = '自研工具';
const LIVE2D_STUDIO_GROUP_ID = 'group-dev-tools';

const DITTO_1080P_LAUNCH_ID = 'ditto-1080p-wsl01';
const DITTO_1080P_NAME = 'Ditto 数字人 (1080p)';
const DITTO_CLIENT_QUICK_ID = 'qdev_ditto_client';
const DITTO_ADMIN_QUICK_ID = 'qdev_ditto_admin';
const DITTO_CONSOLE_QUICK_ID = 'qdev_ditto_console';
const DITTO_DEFAULT_PORT = 8020;
const DITTO_DEFAULT_WSL_DISTRO = 'Ditto-TRT';

const AGY_RUNNER_LAUNCH_ID = 'agy-runner01';
const AGY_RUNNER_QUICK_ID = 'qdev_agy_runner';
const AGY_RUNNER_NAME = 'AGY 限额跑批';
const AGY_RUNNER_DEFAULT_PORT = 18799;

const OSU_MANAGER_LAUNCH_ID = 'osu-manager01';
const OSU_MANAGER_QUICK_ID = 'qdev_osu_manager';
const OSU_MANAGER_DESKTOP_QUICK_ID = 'qdev_osu_manager_desktop';
const OSU_MANAGER_NAME = 'osu!Manager';
const OSU_MANAGER_DESKTOP_NAME = 'osu!Manager (独立窗)';
const OSU_MANAGER_DEFAULT_PORT = 18765;

function isFile(filePath, fsImpl = fs) {
  try {
    return !!filePath && fsImpl.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function findNewestExe(dir, pattern, fsImpl = fs) {
  try {
    const names = fsImpl.readdirSync(dir)
      .filter((name) => pattern.test(name))
      .map((name) => {
        const full = path.join(dir, name);
        let mtimeMs = 0;
        try {
          const st = fsImpl.statSync(full);
          if (!st.isFile()) return null;
          mtimeMs = st.mtimeMs || 0;
        } catch {
          return null;
        }
        return { name, full, mtimeMs };
      })
      .filter(Boolean);
    if (!names.length) return '';
    names.sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true, sensitivity: 'base' }) || b.mtimeMs - a.mtimeMs);
    return names[0].full;
  } catch {
    return '';
  }
}

function quoteCommand(executable) {
  return '"' + String(executable).replace(/"/g, '') + '"';
}

function winPathToWslPath(filePath) {
  const normalized = String(filePath || '').trim().replace(/\\/g, '/');
  const match = /^([A-Za-z]):\/(.*)$/.exec(normalized);
  if (match) return '/mnt/' + match[1].toLowerCase() + '/' + match[2].replace(/^\/+/, '');
  return normalized;
}

function detectDitto1080p(options = {}) {
  const fsImpl = options.fs || fs;
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const explicitRoot = String(options.dittoRootOverride || env.KIRAKIRA_DITTO_ROOT || '').trim();
  const distro = String(options.wslDistro || env.KIRAKIRA_DITTO_WSL_DISTRO || DITTO_DEFAULT_WSL_DISTRO).trim() || DITTO_DEFAULT_WSL_DISTRO;
  const port = Number(options.dittoPort || env.KIRAKIRA_DITTO_PORT || DITTO_DEFAULT_PORT) || DITTO_DEFAULT_PORT;

  const candidates = [];
  if (explicitRoot) {
    candidates.push(explicitRoot);
  } else if (platform === 'win32') {
    if (Array.isArray(options.dittoRepoDirs)) {
      candidates.push(...options.dittoRepoDirs);
    } else if (Array.isArray(options.repoDirs)) {
      // 测试传入 repoDirs 隔离环境时，不落回本机真实同级目录
      candidates.push(...options.repoDirs);
    } else {
      candidates.push(path.resolve(__dirname, '..', '..', '..', '..', '..', 'ai_digital_man', 'ditto-talkinghead-benchmark'));
    }
  }

  for (const dir of candidates) {
    if (!dir) continue;
    const root = path.normalize(dir);
    const startScript = path.join(root, 'scripts', 'start_wsl_1080p.sh');
    if (!isFile(startScript, fsImpl)) continue;
    const stopScript = path.join(root, 'scripts', 'stop_wsl_1080p.sh');
    const startScriptWsl = winPathToWslPath(startScript);
    const stopScriptWsl = winPathToWslPath(stopScript);
    const origin = 'http://127.0.0.1:' + port;
    return {
      root,
      distro,
      port,
      startScript,
      stopScript,
      startScriptWsl,
      stopScriptWsl,
      command: `wsl.exe -d ${distro} -- bash "${startScriptWsl}"`,
      stopCommand: `wsl.exe -d ${distro} -- bash "${stopScriptWsl}"`,
      openUrl: origin + '/client/preview',
      extraUrls: [
        { label: '实时交互', url: origin + '/client/preview' },
        { label: '管理后台', url: origin + '/admin' },
        { label: '控制台', url: origin + '/console' },
      ],
      readiness: {
        mode: 'http',
        url: origin + '/healthz',
        expectReadyState: true,
        timeoutSeconds: 120,
      },
    };
  }
  return null;
}

function detectAgyRunner(options = {}) {
  const fsImpl = options.fs || fs;
  const env = options.env || process.env;
  const explicitDir = String(options.agyRunnerDirOverride || env.KIRAKIRA_AGY_RUNNER_DIR || '').trim();
  const port = Number(options.agyRunnerPort || env.KIRAKIRA_AGY_RUNNER_PORT || env.AGY_RUNNER_PORT || AGY_RUNNER_DEFAULT_PORT) || AGY_RUNNER_DEFAULT_PORT;

  const candidates = [];
  if (explicitDir) {
    candidates.push(explicitDir);
  } else if (Array.isArray(options.agyRunnerRepoDirs)) {
    candidates.push(...options.agyRunnerRepoDirs);
  } else if (Array.isArray(options.repoDirs)) {
    // 测试传入 repoDirs 隔离环境时，不落回本机真实同级目录
    candidates.push(...options.repoDirs);
  } else {
    candidates.push(path.resolve(__dirname, '..', '..', '..', '..', '..', 'tools', 'agy-runner'));
  }

  for (const dir of candidates) {
    if (!dir) continue;
    const root = path.normalize(dir);
    const serverScript = path.join(root, 'src', 'server.mjs');
    if (!isFile(serverScript, fsImpl)) continue;
    const origin = 'http://127.0.0.1:' + port;
    return {
      root,
      serverScript,
      port,
      command: 'node src/server.mjs',
      openUrl: origin,
      readiness: {
        mode: 'http',
        url: origin + '/healthz',
        expectReadyState: true,
        timeoutSeconds: 15,
      },
    };
  }
  return null;
}

function detectOsuManager(options = {}) {
  const fsImpl = options.fs || fs;
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const homedir = options.homedir !== undefined ? options.homedir : os.homedir();
  const explicitDir = String(options.osuManagerDirOverride || env.KIRAKIRA_OSU_MANAGER_DIR || '').trim();
  const port = Number(options.osuManagerPort || env.KIRAKIRA_OSU_MANAGER_PORT || OSU_MANAGER_DEFAULT_PORT) || OSU_MANAGER_DEFAULT_PORT;

  const candidates = [];
  if (explicitDir) {
    candidates.push(explicitDir);
  } else if (Array.isArray(options.osuManagerRepoDirs)) {
    candidates.push(...options.osuManagerRepoDirs);
  } else if (Array.isArray(options.repoDirs)) {
    // 测试传入 repoDirs 隔离环境时，不落回本机真实同级目录
    candidates.push(...options.repoDirs);
  } else {
    candidates.push(path.resolve(__dirname, '..', '..', '..', '..', '..', 'game', 'osu', 'osu-manager'));
  }

  let venvPython = '';
  if (platform === 'win32') {
    const localAppData = options.localAppData !== undefined
      ? options.localAppData
      : (env.LOCALAPPDATA || (homedir ? path.join(homedir, 'AppData', 'Local') : ''));
    if (localAppData) {
      const candidatePy = path.join(localAppData, 'osu-manager', 'venv-backend', 'Scripts', 'python.exe');
      if (isFile(candidatePy, fsImpl)) venvPython = candidatePy;
    }
  }

  for (const dir of candidates) {
    if (!dir) continue;
    const root = path.normalize(dir);
    const serverScript = path.join(root, 'backend', 'server.py');
    if (!isFile(serverScript, fsImpl)) continue;
    const origin = 'http://127.0.0.1:' + port;
    // 优先使用放在 %LOCALAPPDATA%\osu-manager\venv-backend 的独立后端虚拟环境（避免项目目录内建 .venv）；
    // 缺失时回退 uv 按需拉起，保持新环境零配置可用。
    const command = venvPython
      ? `${quoteCommand(venvPython)} -m backend.server --host 127.0.0.1 --port ${port}`
      : `uv run --no-project --python 3.12 --with fastapi --with uvicorn --with pythonnet --with pillow python -m backend.server --host 127.0.0.1 --port ${port}`;
    const vbsPath = path.join(root, '启动 osu-manager.vbs');
    const desktopTarget = isFile(vbsPath, fsImpl) ? vbsPath : '';
    return {
      root,
      serverScript,
      port,
      pythonPath: venvPython,
      command,
      openUrl: origin,
      openInInternalBrowser: true,
      desktopTarget,
      readiness: {
        mode: 'http',
        url: origin + '/api/health',
        // /api/health 返回 {"ok": true}（无 state 字段），用 expectJsonOk 而非 expectReadyState 避免误判超时
        expectJsonOk: true,
        timeoutSeconds: 20,
      },
    };
  }
  return null;
}

function detectLive2DStudio(options = {}) {
  const fsImpl = options.fs || fs;
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const homedir = options.homedir !== undefined ? options.homedir : os.homedir();

  // 1. 显式环境变量覆盖（便于自定义安装位置或自动化验证）
  const explicitExe = String(options.exeOverride || env.KIRAKIRA_LIVE2D_STUDIO_EXE || '').trim();
  if (explicitExe && isFile(explicitExe, fsImpl)) {
    return {
      mode: 'exe',
      exePath: path.normalize(explicitExe),
      cwd: path.dirname(path.normalize(explicitExe)),
      command: quoteCommand(path.normalize(explicitExe)),
    };
  }

  // 2. 优先检测 %LOCALAPPDATA%\Live2DStudio（Windows 下可稳定绕过 D 盘二进制拦截）
  if (platform === 'win32') {
    const localAppData = options.localAppData !== undefined
      ? options.localAppData
      : (env.LOCALAPPDATA || (homedir ? path.join(homedir, 'AppData', 'Local') : ''));
    if (localAppData) {
      const installDir = path.join(localAppData, 'Live2DStudio');
      const unpackedExe = path.join(installDir, 'Live2D Studio.exe');
      if (isFile(unpackedExe, fsImpl)) {
        return {
          mode: 'exe',
          exePath: unpackedExe,
          cwd: installDir,
          command: quoteCommand(unpackedExe),
        };
      }
      const portableExe = findNewestExe(installDir, /^Live2DStudio-.*\.exe$/i, fsImpl);
      if (portableExe) {
        return {
          mode: 'exe',
          exePath: portableExe,
          cwd: installDir,
          command: quoteCommand(portableExe),
        };
      }
    }
  }

  // 3. 回退到同级开发工程目录（无独立安装时的开发态兜底）
  const repoDirs = Array.isArray(options.repoDirs)
    ? options.repoDirs
    : [path.resolve(__dirname, '..', '..', '..', '..', '..', 'ai_digital_man', 'live2d-studio')];
  for (const dir of repoDirs) {
    if (!dir) continue;
    const releaseDir = path.join(dir, 'release');
    const releasePortable = findNewestExe(releaseDir, /^Live2DStudio-.*\.exe$/i, fsImpl);
    if (releasePortable) {
      return {
        mode: 'exe',
        exePath: releasePortable,
        cwd: releaseDir,
        command: quoteCommand(releasePortable),
      };
    }
    const releaseUnpacked = path.join(releaseDir, 'win-unpacked', 'Live2D Studio.exe');
    if (isFile(releaseUnpacked, fsImpl)) {
      return {
        mode: 'exe',
        exePath: releaseUnpacked,
        cwd: path.dirname(releaseUnpacked),
        command: quoteCommand(releaseUnpacked),
      };
    }
    const runnerScript = path.join(dir, 'scripts', 'run-electron-app.mjs');
    if (isFile(runnerScript, fsImpl)) {
      return {
        mode: 'node',
        exePath: '',
        cwd: dir,
        command: 'node scripts/run-electron-app.mjs',
      };
    }
  }

  return null;
}

function isHeadlessIsolatedCheck(options) {
  return (!options || Object.keys(options).length === 0)
    && Array.isArray(process.argv)
    && process.argv.includes('--headless');
}

function buildLaunchPresets(options = {}) {
  if (isHeadlessIsolatedCheck(options)) return [];
  const entries = [];
  const target = detectLive2DStudio(options);
  if (target) {
    entries.push({
      id: LIVE2D_STUDIO_LAUNCH_ID,
      name: LIVE2D_STUDIO_NAME,
      category: LIVE2D_STUDIO_CATEGORY,
      cwd: target.cwd,
      command: target.command,
      port: 0,
      apiOrigin: '',
      openUrl: '',
      kind: '',
      python: 'python',
      script: '',
      readiness: {
        mode: 'none',
      },
    });
  }
  const ditto = detectDitto1080p(options);
  if (ditto) {
    entries.push({
      id: DITTO_1080P_LAUNCH_ID,
      name: DITTO_1080P_NAME,
      category: LIVE2D_STUDIO_CATEGORY,
      cwd: ditto.root,
      command: ditto.command,
      stopCommand: ditto.stopCommand,
      port: ditto.port,
      apiOrigin: '',
      openUrl: ditto.openUrl,
      extraUrls: ditto.extraUrls.map((item) => ({ ...item })),
      kind: '',
      python: 'python',
      script: '',
      readiness: { ...ditto.readiness },
    });
  }
  const agyRunner = detectAgyRunner(options);
  if (agyRunner) {
    entries.push({
      id: AGY_RUNNER_LAUNCH_ID,
      name: AGY_RUNNER_NAME,
      category: LIVE2D_STUDIO_CATEGORY,
      cwd: agyRunner.root,
      command: agyRunner.command,
      port: agyRunner.port,
      apiOrigin: '',
      openUrl: agyRunner.openUrl,
      kind: '',
      python: 'python',
      script: '',
      readiness: { ...agyRunner.readiness },
    });
  }
  const osuManager = detectOsuManager(options);
  if (osuManager) {
    entries.push({
      id: OSU_MANAGER_LAUNCH_ID,
      name: OSU_MANAGER_NAME,
      category: LIVE2D_STUDIO_CATEGORY,
      cwd: osuManager.root,
      command: osuManager.command,
      port: osuManager.port,
      apiOrigin: '',
      openUrl: osuManager.openUrl,
      openInInternalBrowser: true,
      kind: '',
      python: 'python',
      script: '',
      readiness: { ...osuManager.readiness },
    });
  }
  return entries;
}

function buildQuickLaunchConfig(baseConfig, options = {}) {
  const base = {
    format: 2,
    groups: Array.isArray(baseConfig?.groups) ? baseConfig.groups.map((g) => ({ ...g })) : [],
    entries: Array.isArray(baseConfig?.entries) ? baseConfig.entries.map((e) => ({ ...e })) : [],
  };
  if (isHeadlessIsolatedCheck(options)) return base;
  const target = detectLive2DStudio(options);
  const ditto = detectDitto1080p(options);
  const agyRunner = detectAgyRunner(options);
  const osuManager = detectOsuManager(options);
  const hasLive2D = !!(target && target.exePath);
  if (!hasLive2D && !ditto && !agyRunner && !osuManager) return base;

  let group = base.groups.find((g) => g.name === LIVE2D_STUDIO_CATEGORY || g.id === LIVE2D_STUDIO_GROUP_ID);
  if (!group) {
    group = { id: LIVE2D_STUDIO_GROUP_ID, name: LIVE2D_STUDIO_CATEGORY };
    base.groups.unshift(group);
  }
  if (hasLive2D) {
    const exists = base.entries.some((e) => e.id === LIVE2D_STUDIO_QUICK_ID
      || (e.type === 'app' && String(e.target || '').toLowerCase() === target.exePath.toLowerCase()));
    if (!exists) {
      base.entries.push({
        id: LIVE2D_STUDIO_QUICK_ID,
        name: LIVE2D_STUDIO_NAME,
        type: 'app',
        target: target.exePath,
        groupId: group.id,
        cwd: target.cwd,
      });
    }
  }
  if (ditto) {
    const origin = 'http://127.0.0.1:' + ditto.port;
    const dittoCards = [
      { id: DITTO_CLIENT_QUICK_ID, name: 'Ditto 实时交互', type: 'web', target: origin + '/client/preview', groupId: group.id },
      { id: DITTO_ADMIN_QUICK_ID, name: 'Ditto 管理后台', type: 'web', target: origin + '/admin', groupId: group.id },
      { id: DITTO_CONSOLE_QUICK_ID, name: 'Ditto 控制台', type: 'web', target: origin + '/console', groupId: group.id },
    ];
    for (const card of dittoCards) {
      const exists = base.entries.some((e) => e.id === card.id
        || (e.type === 'web' && String(e.target || '').toLowerCase() === card.target.toLowerCase()));
      if (!exists) base.entries.push(card);
    }
  }
  if (agyRunner) {
    const card = {
      id: AGY_RUNNER_QUICK_ID,
      name: AGY_RUNNER_NAME,
      type: 'web',
      target: agyRunner.openUrl,
      groupId: group.id,
    };
    const exists = base.entries.some((e) => e.id === card.id
      || (e.type === 'web' && String(e.target || '').replace(/\/+$/, '').toLowerCase() === card.target.toLowerCase()));
    if (!exists) base.entries.push(card);
  }
  if (osuManager) {
    const webCard = {
      id: OSU_MANAGER_QUICK_ID,
      name: OSU_MANAGER_NAME,
      type: 'web',
      target: osuManager.openUrl,
      openInInternalBrowser: true,
      groupId: group.id,
    };
    const webExists = base.entries.some((e) => e.id === webCard.id
      || (e.type === 'web' && String(e.target || '').replace(/\/+$/, '').toLowerCase() === webCard.target.toLowerCase()));
    if (!webExists) base.entries.push(webCard);

    if (osuManager.desktopTarget) {
      // 启动 osu-manager.vbs 内部已切换 CurrentDirectory 到脚本所在根目录，不附加 cwd 即可通过 quick-launch-service 校验并无黑框拉起独立窗
      const desktopCard = {
        id: OSU_MANAGER_DESKTOP_QUICK_ID,
        name: OSU_MANAGER_DESKTOP_NAME,
        type: 'app',
        target: osuManager.desktopTarget,
        groupId: group.id,
      };
      const desktopExists = base.entries.some((e) => e.id === desktopCard.id
        || (e.type === 'app' && String(e.target || '').toLowerCase() === desktopCard.target.toLowerCase()));
      if (!desktopExists) base.entries.push(desktopCard);
    }
  }
  return base;
}

module.exports = {
  LIVE2D_STUDIO_LAUNCH_ID,
  LIVE2D_STUDIO_QUICK_ID,
  LIVE2D_STUDIO_NAME,
  LIVE2D_STUDIO_CATEGORY,
  LIVE2D_STUDIO_GROUP_ID,
  DITTO_1080P_LAUNCH_ID,
  DITTO_1080P_NAME,
  DITTO_CLIENT_QUICK_ID,
  DITTO_ADMIN_QUICK_ID,
  DITTO_CONSOLE_QUICK_ID,
  AGY_RUNNER_LAUNCH_ID,
  AGY_RUNNER_QUICK_ID,
  AGY_RUNNER_NAME,
  AGY_RUNNER_DEFAULT_PORT,
  OSU_MANAGER_LAUNCH_ID,
  OSU_MANAGER_QUICK_ID,
  OSU_MANAGER_DESKTOP_QUICK_ID,
  OSU_MANAGER_NAME,
  OSU_MANAGER_DESKTOP_NAME,
  OSU_MANAGER_DEFAULT_PORT,
  winPathToWslPath,
  detectLive2DStudio,
  detectDitto1080p,
  detectAgyRunner,
  detectOsuManager,
  buildLaunchPresets,
  buildQuickLaunchConfig,
};
