// project-hub-service.js —— 项目中枢索引、异步工作区扫描、懒加载 Git 状态、端口监控与三重核验结束外部进程
// 设计要点：
//   · 独立落盘 ~/.myide/project-hub.json，绝不写入业务仓库或改动 launch.json
//   · 冷启动 load() 直接读缓存，不扫盘；原子写（tmp + renameSync）
//   · 外部进程结束严格执行 pid + creationTime + port 三重实时核验，不碰 launchService.stopEntry() 的 owned-only 边界
const { execFile } = require('child_process');
const { createHash } = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_EXCLUDE_RULES = [
  'node_modules',
  '.git',
  'target',
  '.venv',
  'venv',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '__pycache__',
];

const PROJECT_MARKERS = [
  '.git',
  'package.json',
  'pyproject.toml',
  'Cargo.toml',
  'go.mod',
  'docker-compose.yml',
  'docker-compose.yaml',
];

const NODE_KEEP_SCRIPT_RE = /(?:^|[:\-_])(dev|start|serve|preview|watch|worker)(?:$|[:\-_])/i;
const NODE_EXCLUDE_RE = /(?:^|[^a-z0-9])(build|lint|test|format|check|typecheck|sync|deploy|clean|shield|migrate|eslint|prettier|tsc)(?:$|[^a-z0-9])|cap\s+sync/i;
const ANALYZE_CMD_RE = /\b(uvicorn|fastapi|conda\s+run|npm\s+run\s+dev|pnpm\s+(?:run\s+)?dev|yarn\s+(?:run\s+)?dev|cargo\s+run|go\s+run|docker\s+compose\s+up|python\s+-m)\b/i;

const MAX_CANDIDATES = 8;
const MAX_NOTE_LEN = 90;
const MAX_READ_BYTES = 16 * 1024;
const MAX_PKG_BYTES = 64 * 1024;
const GIT_CONCURRENCY = 4;
const MAX_APPEARANCES = 500;
const MAX_IMAGE_DATA_URL_LEN = 180000;
const APPEARANCE_KINDS = new Set(['auto', 'preset', 'image', 'emoji']);
const APPEARANCE_COLORS = new Set(['cyan', 'amber', 'orange', 'violet', 'rose', 'coral', 'indigo', 'emerald', 'sky', 'slate']);
const APPEARANCE_PRESET_RE = /^[a-z0-9_-]{1,40}$/i;
const APPEARANCE_IMAGE_RE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

let configDir = path.join(os.homedir(), '.myide');
let hubFile = path.join(configDir, 'project-hub.json');
let launchService = null;
let systemQueryImpl = defaultSystemQuery;
let portSnapshotProviderImpl = defaultPortSnapshotProvider;
let killRunnerImpl = defaultKillRunner;
let gitRunnerImpl = defaultGitRunner;

function setConfigDir(dir) {
  if (!dir) return;
  configDir = path.resolve(String(dir));
  hubFile = path.join(configDir, 'project-hub.json');
}

function setLaunchService(service) {
  launchService = service || null;
}

function setSystemQuery(fn) {
  systemQueryImpl = typeof fn === 'function' ? fn : defaultSystemQuery;
}

function setPortSnapshotProvider(fn) {
  portSnapshotProviderImpl = typeof fn === 'function' ? fn : defaultPortSnapshotProvider;
}

function setKillRunner(fn) {
  killRunnerImpl = typeof fn === 'function' ? fn : defaultKillRunner;
}

function setGitRunner(fn) {
  gitRunnerImpl = typeof fn === 'function' ? fn : defaultGitRunner;
}

function paths() {
  return { configDir, hubFile };
}

function clampDepth(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 3;
  return Math.max(1, Math.min(3, Math.floor(num)));
}

function normalizePath(p) {
  if (typeof p !== 'string') return '';
  const trimmed = p.trim();
  if (!trimmed) return '';
  return path.resolve(trimmed);
}

function pathKey(p) {
  const norm = normalizePath(p);
  return process.platform === 'win32' ? norm.toLowerCase() : norm;
}

function isUnderRoot(targetPath, rootPath) {
  const t = pathKey(targetPath);
  const r = pathKey(rootPath);
  if (!t || !r) return false;
  if (t === r) return true;
  const sep = r.endsWith(path.sep) ? '' : path.sep;
  return t.startsWith(r + sep);
}

function makeProjectId(projectPath) {
  return 'proj-' + createHash('sha1').update(pathKey(projectPath)).digest('hex').slice(0, 12);
}

function defaultHubData() {
  return {
    version: 1,
    scanRoots: [],
    maxDepth: 3,
    excludeRules: [...DEFAULT_EXCLUDE_RULES],
    projects: [],
    groups: [],
    appearances: {},
    updatedAt: 0,
  };
}

function sanitizeCandidates(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const command = String(item.command || '').trim();
    if (!command || seen.has(command)) continue;
    seen.add(command);
    const portNum = Number(item.port);
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 0;
    out.push({
      name: String(item.name || command).trim().slice(0, 80),
      command,
      port,
      reason: String(item.reason || '').trim().slice(0, 80),
    });
    if (out.length >= MAX_CANDIDATES) break;
  }
  return out;
}

function sanitizeProject(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const normPath = normalizePath(raw.path);
  if (!normPath) return null;
  const stacks = [];
  if (Array.isArray(raw.stacks)) {
    for (const s of raw.stacks) {
      const label = String(s || '').trim();
      if (label && !stacks.includes(label)) stacks.push(label);
      if (stacks.length >= 2) break;
    }
  }
  const dirtyNum = Number(raw.dirty);
  const lastCommitNum = Number(raw.lastCommitAt);
  const item = {
    id: String(raw.id || '').trim() || makeProjectId(normPath),
    name: String(raw.name || path.basename(normPath) || normPath).trim().slice(0, 120),
    path: normPath,
    note: String(raw.note || '').trim().slice(0, MAX_NOTE_LEN),
    category: String(raw.category || '').trim().slice(0, 40),
    pinned: raw.pinned === true,
    stacks,
    branch: String(raw.branch || '').trim().slice(0, 120),
    dirty: Number.isFinite(dirtyNum) && dirtyNum > 0 ? Math.floor(dirtyNum) : 0,
    lastCommitAt: Number.isFinite(lastCommitNum) && lastCommitNum > 0 ? Math.floor(lastCommitNum) : 0,
    candidates: sanitizeCandidates(raw.candidates),
  };
  if (raw.isNew === true) item.isNew = true;
  return item;
}

function sanitizeGroup(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || '').trim().slice(0, 80);
  if (!name) return null;
  const id = String(raw.id || '').trim() || ('grp-' + createHash('sha1').update(name).digest('hex').slice(0, 10));
  const members = [];
  const seen = new Set();
  if (Array.isArray(raw.members)) {
    for (const m of raw.members) {
      const member = String(m || '').trim();
      if (member && !seen.has(member)) {
        seen.add(member);
        members.push(member);
      }
    }
  }
  const entryIds = [];
  const entrySeen = new Set();
  if (Array.isArray(raw.entryIds)) {
    for (const eid of raw.entryIds) {
      const val = String(eid || '').trim();
      if (val && !entrySeen.has(val)) {
        entrySeen.add(val);
        entryIds.push(val);
      }
    }
  }
  const out = { id, name, members };
  if (entryIds.length || Array.isArray(raw.entryIds)) out.entryIds = entryIds;
  return out;
}

function sanitizeAppearances(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  let count = 0;
  for (const [rawKey, val] of Object.entries(raw)) {
    if (count >= MAX_APPEARANCES) break;
    const key = String(rawKey || '').trim().slice(0, 160);
    if (!key || !val || typeof val !== 'object' || Array.isArray(val)) continue;
    const rawKind = String(val.kind || '').trim();
    const kind = APPEARANCE_KINDS.has(rawKind) ? rawKind : 'auto';
    const cleaned = { kind };
    let hasCustom = kind !== 'auto';
    if (typeof val.presetId === 'string') {
      const pid = val.presetId.trim();
      if (APPEARANCE_PRESET_RE.test(pid)) {
        cleaned.presetId = pid;
        hasCustom = true;
      }
    }
    if (typeof val.color === 'string') {
      const col = val.color.trim().toLowerCase();
      if (APPEARANCE_COLORS.has(col)) {
        cleaned.color = col;
        hasCustom = true;
      }
    }
    if (typeof val.emoji === 'string') {
      const em = val.emoji.trim().slice(0, 12);
      if (em) {
        cleaned.emoji = em;
        hasCustom = true;
      }
    }
    if (typeof val.imageData === 'string') {
      const img = val.imageData.trim();
      if (img.length <= MAX_IMAGE_DATA_URL_LEN && APPEARANCE_IMAGE_RE.test(img)) {
        cleaned.imageData = img;
        hasCustom = true;
      }
    }
    if (kind === 'image' && !cleaned.imageData) continue;
    if (kind === 'emoji' && !cleaned.emoji) continue;
    if (!hasCustom) continue;
    out[key] = cleaned;
    count += 1;
  }
  return out;
}

function sanitizeHubData(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaultHubData();
  const scanRoots = [];
  const rootSeen = new Set();
  if (Array.isArray(raw.scanRoots)) {
    for (const r of raw.scanRoots) {
      const norm = normalizePath(r);
      const key = pathKey(norm);
      if (norm && !rootSeen.has(key)) {
        rootSeen.add(key);
        scanRoots.push(norm);
      }
    }
  }
  let excludeRules = [...DEFAULT_EXCLUDE_RULES];
  if (Array.isArray(raw.excludeRules)) {
    const cleaned = [];
    const exSeen = new Set();
    for (const rule of raw.excludeRules) {
      const val = String(rule || '').trim();
      const key = process.platform === 'win32' ? val.toLowerCase() : val;
      if (val && !exSeen.has(key)) {
        exSeen.add(key);
        cleaned.push(val);
      }
    }
    excludeRules = cleaned;
  }
  const projects = [];
  const projSeen = new Set();
  if (Array.isArray(raw.projects)) {
    for (const p of raw.projects) {
      const item = sanitizeProject(p);
      if (!item) continue;
      const key = pathKey(item.path);
      if (!projSeen.has(key)) {
        projSeen.add(key);
        projects.push(item);
      }
    }
  }
  const groups = [];
  const grpSeen = new Set();
  if (Array.isArray(raw.groups)) {
    for (const g of raw.groups) {
      const item = sanitizeGroup(g);
      if (!item || grpSeen.has(item.id)) continue;
      grpSeen.add(item.id);
      groups.push(item);
    }
  }
  const updatedNum = Number(raw.updatedAt);
  return {
    version: 1,
    scanRoots,
    maxDepth: clampDepth(raw.maxDepth),
    excludeRules,
    projects,
    groups,
    appearances: sanitizeAppearances(raw.appearances),
    updatedAt: Number.isFinite(updatedNum) && updatedNum >= 0 ? Math.floor(updatedNum) : 0,
  };
}

function atomicWriteJson(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch (err) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

function load() {
  try {
    const raw = fs.readFileSync(hubFile, 'utf8');
    const parsed = JSON.parse(raw);
    return { ok: true, data: sanitizeHubData(parsed) };
  } catch {
    return { ok: true, data: defaultHubData() };
  }
}

function save(data) {
  try {
    const clean = sanitizeHubData(data);
    clean.updatedAt = Date.now();
    atomicWriteJson(hubFile, clean);
    return { ok: true, data: clean };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

function readBounded(filePath, maxBytes = MAX_READ_BYTES) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    const len = Math.min(stat.size, maxBytes);
    if (len <= 0) return '';
    const buf = Buffer.alloc(len);
    const bytesRead = fs.readSync(fd, buf, 0, len, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function readJsonBounded(filePath, maxBytes = MAX_PKG_BYTES) {
  const text = readBounded(filePath, maxBytes);
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function truncateLine(text, maxLen = MAX_NOTE_LEN) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? clean.slice(0, maxLen - 1).trimEnd() + '…' : clean;
}

function extractReadmeSummary(dir) {
  let readmeName = '';
  try {
    const entries = fs.readdirSync(dir);
    readmeName = entries.find(name => /^readme(?:\.md|\.markdown|\.txt)?$/i.test(name)) || '';
  } catch {
    return '';
  }
  if (!readmeName) return '';
  const text = readBounded(path.join(dir, readmeName), MAX_READ_BYTES);
  if (!text) return '';
  const lines = text.split(/\r?\n/);
  let inCode = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^```/.test(line)) { inCode = !inCode; continue; }
    if (inCode || !line) continue;
    if (/^#{1,6}\s/.test(line)) continue;
    if (/^!\[|^\[!\[/.test(line)) continue;
    if (/^<[^>]+>/.test(line)) continue;
    if (/^\|/.test(line) || /^>/.test(line)) continue;
    if (/^[-*_]{3,}$/.test(line)) continue;
    if (/^[-*+]\s+\[.\]\s/.test(line)) continue;
    const stripped = line
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (stripped.length >= 4) return truncateLine(stripped, MAX_NOTE_LEN);
  }
  return '';
}

function inferPortFromCommand(cmd) {
  if (!cmd) return 0;
  const text = String(cmd);
  const patterns = [
    /--port[=\s]+(\d{2,5})\b/i,
    /(?:^|\s)-p[=\s]+(\d{2,5})\b/,
    /\bPORT=(\d{2,5})\b/i,
    /(?:127\.0\.0\.1|localhost|0\.0\.0\.0):(\d{2,5})\b/i,
  ];
  for (const re of patterns) {
    const match = text.match(re);
    if (match) {
      const port = Number(match[1]);
      if (Number.isInteger(port) && port >= 1 && port <= 65535) return port;
    }
  }
  return 0;
}

function detectNodePackageManager(dir, entriesSet) {
  if (entriesSet.has('pnpm-lock.yaml')) return 'pnpm';
  if (entriesSet.has('yarn.lock')) return 'yarn';
  if (entriesSet.has('bun.lockb') || entriesSet.has('bun.lock')) return 'bun';
  return 'npm';
}

function detectStacksAndCandidates(dir, entriesSet) {
  const stacks = [];
  const candidates = [];
  const addStack = (label) => {
    if (stacks.length < 2 && !stacks.includes(label)) stacks.push(label);
  };
  let note = '';

  const hasPkg = entriesSet.has('package.json');
  const hasPyproject = entriesSet.has('pyproject.toml');
  const hasManagePy = entriesSet.has('manage.py');
  const hasRequirements = entriesSet.has('requirements.txt');
  const hasCargo = entriesSet.has('Cargo.toml');
  const hasGo = entriesSet.has('go.mod');
  const hasDockerCompose = entriesSet.has('docker-compose.yml') || entriesSet.has('docker-compose.yaml');

  if (hasPkg) {
    const pkg = readJsonBounded(path.join(dir, 'package.json'));
    if (pkg) {
      if (typeof pkg.description === 'string' && pkg.description.trim()) {
        note = truncateLine(pkg.description, MAX_NOTE_LEN);
      }
      const deps = Object.assign({}, pkg.dependencies, pkg.devDependencies);
      if (deps.electron) addStack('Electron');
      if (deps.next) addStack('Next.js');
      if (deps.vue) addStack('Vue');
      if (deps.react) addStack('React');
      if (deps.vite) addStack('Vite');
      if (stacks.length === 0) addStack('Node.js');

      const pm = detectNodePackageManager(dir, entriesSet);
      const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
      for (const [scriptName, scriptCmd] of Object.entries(scripts)) {
        if (typeof scriptCmd !== 'string' || !scriptCmd.trim()) continue;
        if (!NODE_KEEP_SCRIPT_RE.test(scriptName)) continue;
        if (NODE_EXCLUDE_RE.test(scriptName) || NODE_EXCLUDE_RE.test(scriptCmd)) continue;
        const port = inferPortFromCommand(scriptCmd);
        candidates.push({
          name: scriptName,
          command: `${pm} run ${scriptName}`,
          port,
          reason: `package.json (${pm})`,
        });
        if (candidates.length >= MAX_CANDIDATES) break;
      }
    } else {
      addStack('Node.js');
    }
  }

  if (hasPyproject || hasManagePy) {
    const pyText = (hasPyproject ? readBounded(path.join(dir, 'pyproject.toml'), MAX_READ_BYTES) : '')
      + '\n'
      + (hasRequirements ? readBounded(path.join(dir, 'requirements.txt'), MAX_READ_BYTES) : '');
    const isFastApi = /\bfastapi\b|\buvicorn\b/i.test(pyText);
    const isDjango = hasManagePy || /\bdjango\b/i.test(pyText);
    if (isFastApi) addStack('FastAPI');
    if (isDjango) addStack('Django');
    addStack('Python');

    const hasWinVenvPy = fs.existsSync(path.join(dir, '.venv', 'Scripts', 'python.exe'));
    const hasPosixVenvPy = fs.existsSync(path.join(dir, '.venv', 'bin', 'python'));
    const pyCmd = hasWinVenvPy ? '.venv\\Scripts\\python.exe' : hasPosixVenvPy ? '.venv/bin/python' : 'python';

    if (isFastApi) {
      const hasAppMain = fs.existsSync(path.join(dir, 'app', 'main.py'));
      const hasRootMain = fs.existsSync(path.join(dir, 'main.py'));
      const target = hasAppMain ? 'app.main:app' : hasRootMain ? 'main:app' : '';
      if (target) {
        const uvicornCmd = hasWinVenvPy
          ? '.venv\\Scripts\\uvicorn.exe'
          : hasPosixVenvPy
            ? '.venv/bin/uvicorn'
            : 'uvicorn';
        candidates.push({
          name: 'FastAPI 开发服务',
          command: `${uvicornCmd} ${target} --reload --port 8000`,
          port: 8000,
          reason: 'pyproject.toml (FastAPI)',
        });
      }
    } else if (isDjango && hasManagePy) {
      candidates.push({
        name: 'Django 开发服务',
        command: `${pyCmd} manage.py runserver 8000`,
        port: 8000,
        reason: 'manage.py (Django)',
      });
    }
  }

  if (hasCargo) {
    addStack('Rust');
    candidates.push({
      name: 'Rust 运行',
      command: 'cargo run',
      port: 0,
      reason: 'Cargo.toml',
    });
  }

  if (hasGo) {
    addStack('Go');
    candidates.push({
      name: 'Go 运行',
      command: 'go run .',
      port: 0,
      reason: 'go.mod',
    });
  }

  if (hasDockerCompose) {
    addStack('Docker');
    const composeFile = entriesSet.has('docker-compose.yml') ? 'docker-compose.yml' : 'docker-compose.yaml';
    const port = extractComposePort(readBounded(path.join(dir, composeFile), MAX_READ_BYTES));
    candidates.push({
      name: 'Docker Compose',
      command: 'docker compose up',
      port,
      reason: composeFile,
    });
  }

  if (!note) note = extractReadmeSummary(dir);

  return {
    stacks: stacks.slice(0, 2),
    candidates: sanitizeCandidates(candidates),
    note,
  };
}

function extractComposePort(text) {
  if (!text) return 0;
  const match = text.match(/["']?(?:127\.0\.0\.1:)?(\d{2,5}):\d{2,5}["']?/);
  if (match) {
    const port = Number(match[1]);
    if (Number.isInteger(port) && port >= 1 && port <= 65535) return port;
  }
  return 0;
}

function isExcludedName(name, excludeSet) {
  const key = process.platform === 'win32' ? name.toLowerCase() : name;
  return excludeSet.has(key);
}

async function scan(options) {
  try {
    const current = load().data;
    const rawRoots = options && Array.isArray(options.scanRoots) ? options.scanRoots : current.scanRoots;
    const scanRoots = [];
    const rootSeen = new Set();
    for (const r of rawRoots) {
      const norm = normalizePath(r);
      const key = pathKey(norm);
      if (norm && !rootSeen.has(key)) {
        rootSeen.add(key);
        scanRoots.push(norm);
      }
    }
    const maxDepth = clampDepth(options && options.maxDepth !== undefined ? options.maxDepth : current.maxDepth);
    const excludeRules = options && Array.isArray(options.excludeRules)
      ? options.excludeRules.map(v => String(v || '').trim()).filter(Boolean)
      : current.excludeRules;
    const excludeSet = new Set(excludeRules.map(v => (process.platform === 'win32' ? v.toLowerCase() : v)));

    const existingByPath = new Map(current.projects.map(p => [pathKey(p.path), p]));
    const discovered = [];
    const visitedDirs = new Set();

    async function walk(dir, depth) {
      const key = pathKey(dir);
      if (visitedDirs.has(key)) return;
      visitedDirs.add(key);

      let names;
      try {
        names = await fs.promises.readdir(dir);
      } catch {
        return;
      }
      const entriesSet = new Set(names);
      const hasMarker = PROJECT_MARKERS.some(marker => entriesSet.has(marker));
      if (hasMarker) {
        discovered.push({ dir, entriesSet });
        return;
      }
      if (depth >= maxDepth) return;

      for (const name of names) {
        if (isExcludedName(name, excludeSet)) continue;
        const child = path.join(dir, name);
        let stat;
        try {
          stat = await fs.promises.lstat(child);
        } catch {
          continue;
        }
        if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
        await walk(child, depth + 1);
      }
    }

    for (const rootDir of scanRoots) {
      let stat;
      try {
        stat = await fs.promises.lstat(rootDir);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
      await walk(rootDir, 0);
    }

    const nextProjects = [];
    const nextKeys = new Set();
    const addedIds = [];

    for (const { dir, entriesSet } of discovered) {
      const normDir = normalizePath(dir);
      const key = pathKey(normDir);
      if (nextKeys.has(key)) continue;
      nextKeys.add(key);

      const detected = detectStacksAndCandidates(normDir, entriesSet);
      const prev = existingByPath.get(key);
      if (prev) {
        const merged = {
          ...prev,
          path: normDir,
          name: prev.name || path.basename(normDir) || normDir,
          note: prev.note || detected.note,
          stacks: detected.stacks,
          candidates: detected.candidates,
        };
        if (prev.isNew === true) merged.isNew = true;
        else delete merged.isNew;
        nextProjects.push(merged);
      } else {
        const id = makeProjectId(normDir);
        addedIds.push(id);
        nextProjects.push({
          id,
          name: path.basename(normDir) || normDir,
          path: normDir,
          note: detected.note,
          category: '',
          pinned: false,
          stacks: detected.stacks,
          branch: '',
          dirty: 0,
          lastCommitAt: 0,
          isNew: true,
          candidates: detected.candidates,
        });
      }
    }

    // 保留仍位于当前 scanRoots 下或已置顶的历史项目，防止根目录暂时离线导致元数据丢失
    for (const prev of current.projects) {
      const key = pathKey(prev.path);
      if (nextKeys.has(key)) continue;
      if (prev.pinned || scanRoots.some(r => isUnderRoot(prev.path, r))) {
        nextKeys.add(key);
        nextProjects.push(prev);
      }
    }

    const saved = save({
      ...current,
      version: 1,
      scanRoots,
      maxDepth,
      excludeRules,
      projects: nextProjects,
    });
    if (!saved.ok) return saved;
    return { ok: true, data: saved.data, addedIds };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

function defaultGitRunner(cwd, args) {
  return new Promise(resolve => {
    execFile(
      'git',
      args,
      { cwd, windowsHide: true, timeout: 4000, maxBuffer: 512 * 1024, encoding: 'utf8' },
      (error, stdout) => {
        resolve({
          ok: !error,
          stdout: String(stdout || ''),
          error: error ? String(error.message || error) : '',
        });
      },
    );
  });
}

async function inspectGitDir(targetPath) {
  const norm = normalizePath(targetPath);
  const empty = { branch: '', dirty: 0, lastCommitAt: 0 };
  if (!norm) return empty;
  try {
    const [branchRes, statusRes, logRes] = await Promise.all([
      gitRunnerImpl(norm, ['rev-parse', '--abbrev-ref', 'HEAD']),
      gitRunnerImpl(norm, ['status', '--porcelain']),
      gitRunnerImpl(norm, ['log', '-1', '--format=%ct']),
    ]);
    if (!branchRes || !branchRes.ok) return empty;
    const branch = String(branchRes.stdout || '').trim();
    const dirty = statusRes && statusRes.ok
      ? String(statusRes.stdout || '').split(/\r?\n/).filter(line => line.trim().length > 0).length
      : 0;
    let lastCommitAt = 0;
    if (logRes && logRes.ok) {
      const sec = Number(String(logRes.stdout || '').trim());
      if (Number.isFinite(sec) && sec > 0) lastCommitAt = Math.floor(sec * 1000);
    }
    return { branch, dirty, lastCommitAt };
  } catch {
    return empty;
  }
}

async function gitRefresh(inputPaths) {
  const current = load().data;
  const targets = Array.isArray(inputPaths) && inputPaths.length
    ? inputPaths.map(normalizePath).filter(Boolean)
    : current.projects.map(p => p.path);

  const unique = [];
  const seen = new Set();
  for (const p of targets) {
    const key = pathKey(p);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(p);
    }
  }

  const updates = {};
  let cursor = 0;
  const workerCount = Math.min(GIT_CONCURRENCY, unique.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (cursor < unique.length) {
      const index = cursor++;
      const dir = unique[index];
      updates[dir] = await inspectGitDir(dir);
    }
  }));

  let changed = false;
  const nextProjects = current.projects.map(proj => {
    const matchKey = Object.keys(updates).find(k => pathKey(k) === pathKey(proj.path));
    if (!matchKey) return proj;
    const nextInfo = updates[matchKey];
    if (
      proj.branch === nextInfo.branch &&
      proj.dirty === nextInfo.dirty &&
      proj.lastCommitAt === nextInfo.lastCommitAt
    ) {
      return proj;
    }
    changed = true;
    return {
      ...proj,
      branch: nextInfo.branch,
      dirty: nextInfo.dirty,
      lastCommitAt: nextInfo.lastCommitAt,
    };
  });
  if (changed) save({ ...current, projects: nextProjects });

  return { ok: true, updates };
}

function defaultSystemQuery(file, args) {
  return new Promise(resolve => {
    execFile(
      file,
      args,
      { encoding: 'utf8', windowsHide: true, timeout: 8000, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout) => {
        resolve({
          ok: !error,
          stdout: String(stdout || ''),
          error: error ? String(error.message || error) : '',
        });
      },
    );
  });
}

function parseNetstatListeners(stdout) {
  const byPid = new Map();
  for (const rawLine of String(stdout || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = line.match(/^TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)$/i);
    if (!match) continue;
    const port = Number(match[1]);
    const pid = Number(match[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    if (!Number.isSafeInteger(pid) || pid <= 0) continue;
    if (!byPid.has(pid)) byPid.set(pid, new Set());
    byPid.get(pid).add(port);
  }
  return byPid;
}

function extractCwdHint(commandLine) {
  const cmd = String(commandLine || '');
  const match = cmd.match(/(?:--cwd|--root|-C)(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/i);
  return match ? (match[1] || match[2] || match[3] || '') : '';
}

async function defaultPortSnapshotProvider() {
  if (process.platform !== 'win32') return [];
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding',
    '$listeners=@()',
    'if(Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue){',
    '  $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | ForEach-Object { @{ port=[int]$_.LocalPort; pid=[int]$_.OwningProcess } })',
    '}',
    '$procs=@(Get-CimInstance Win32_Process -Filter "ProcessId>0" | ForEach-Object {',
    "  $birth=if($_.CreationDate){$_.CreationDate.ToUniversalTime().ToString('o')}else{''}",
    '  @{ pid=[int]$_.ProcessId; processName=[string]$_.Name; executablePath=[string]$_.ExecutablePath; commandLine=[string]$_.CommandLine; creationTime=$birth }',
    '})',
    '@{ listeners=$listeners; processes=$procs } | ConvertTo-Json -Depth 4 -Compress',
  ].join('; ');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const res = await systemQueryImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded]);
  if (!res.ok) return [];
  let parsed;
  try {
    parsed = JSON.parse(String(res.stdout || '').replace(/^\uFEFF/, ''));
  } catch {
    return [];
  }
  const portsByPid = new Map();
  const listeners = Array.isArray(parsed && parsed.listeners) ? parsed.listeners : [];
  for (const item of listeners) {
    if (!item) continue;
    const port = Number(item.port);
    const pid = Number(item.pid);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    if (!Number.isSafeInteger(pid) || pid <= 0) continue;
    if (!portsByPid.has(pid)) portsByPid.set(pid, new Set());
    portsByPid.get(pid).add(port);
  }
  if (!portsByPid.size) {
    const netstatRes = await systemQueryImpl('netstat.exe', ['-ano', '-p', 'TCP']);
    if (netstatRes.ok) {
      for (const [pid, portSet] of parseNetstatListeners(netstatRes.stdout).entries()) {
        portsByPid.set(pid, portSet);
      }
    }
  }
  const procs = Array.isArray(parsed && parsed.processes) ? parsed.processes : [];
  const snapshot = [];
  for (const proc of procs) {
    if (!proc) continue;
    const pid = Number(proc.pid);
    if (!portsByPid.has(pid)) continue;
    const commandLine = String(proc.commandLine || '');
    snapshot.push({
      pid,
      processName: String(proc.processName || ''),
      executablePath: String(proc.executablePath || ''),
      commandLine,
      creationTime: String(proc.creationTime || ''),
      cwd: extractCwdHint(commandLine),
      ports: [...portsByPid.get(pid)].sort((a, b) => a - b),
    });
  }
  return snapshot;
}

function matchProjectByText(projects, cwd, commandLine, entryCwd) {
  const candidates = [];
  if (entryCwd) candidates.push(pathKey(entryCwd));
  if (cwd) candidates.push(pathKey(cwd));
  const cmdLower = String(commandLine || '').toLowerCase();

  let best = null;
  let bestLen = 0;
  for (const proj of projects) {
    const pKey = pathKey(proj.path);
    if (!pKey) continue;
    let matched = false;
    for (const c of candidates) {
      if (c && (c === pKey || c.startsWith(pKey + path.sep) || pKey.startsWith(c + path.sep))) {
        matched = true;
        break;
      }
    }
    if (!matched && cmdLower) {
      const normalizedCmd = process.platform === 'win32' ? cmdLower.replace(/\//g, '\\') : cmdLower;
      if (normalizedCmd.includes(pKey)) matched = true;
    }
    if (matched && pKey.length > bestLen) {
      best = proj;
      bestLen = pKey.length;
    }
  }
  return best;
}

const SYSTEM_CRITICAL_NAMES = new Set([
  'system',
  'svchost.exe',
  'lsass.exe',
  'services.exe',
  'csrss.exe',
  'wininit.exe',
  'smss.exe',
]);

function isProtectedPid(pid) {
  return !Number.isSafeInteger(pid) || pid <= 4 || pid === process.pid || (process.ppid > 0 && pid === process.ppid);
}

function isProtectedProcessName(name) {
  return SYSTEM_CRITICAL_NAMES.has(String(name || '').trim().toLowerCase());
}

function pickMatchingEntryForProcess(candidates, proc) {
  if (!Array.isArray(candidates) || !candidates.length) return null;
  if (candidates.length === 1) return candidates[0];
  const procCwd = proc && proc.cwd ? pathKey(proc.cwd) : '';
  const cmdLower = String((proc && proc.commandLine) || '').toLowerCase();
  const normalizedCmd = process.platform === 'win32' ? cmdLower.replace(/\//g, '\\') : cmdLower;

  let best = null;
  let bestScore = 0;
  for (const entry of candidates) {
    if (!entry) continue;
    let score = 0;
    const eCwd = entry.cwd ? pathKey(entry.cwd) : '';
    if (eCwd) {
      if (procCwd && (procCwd === eCwd || procCwd.startsWith(eCwd + path.sep))) {
        score = Math.max(score, 100 + eCwd.length);
      }
      if (normalizedCmd && normalizedCmd.includes(eCwd)) {
        score = Math.max(score, 80 + eCwd.length);
      }
    }
    const idLow = String(entry.id || '').toLowerCase();
    const nameLow = String(entry.name || '').toLowerCase();
    if (idLow && idLow.length >= 4 && cmdLower.includes(idLow)) score = Math.max(score, 40);
    if (nameLow && nameLow.length >= 4 && cmdLower.includes(nameLow)) score = Math.max(score, 35);
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }
  return bestScore > 0 ? best : null;
}

async function ports() {
  const snapshot = await portSnapshotProviderImpl();
  const hubProjects = load().data.projects;

  let entries = [];
  let statuses = [];
  if (launchService && typeof launchService.loadConfig === 'function') {
    try {
      const cfg = launchService.loadConfig();
      entries = Array.isArray(cfg && cfg.entries) ? cfg.entries : [];
      if (entries.length && typeof launchService.statusOf === 'function') {
        statuses = await launchService.statusOf(entries);
      }
    } catch {
      entries = [];
      statuses = [];
    }
  }

  const statusById = new Map();
  for (const st of Array.isArray(statuses) ? statuses : []) {
    if (st && st.id) statusById.set(st.id, st);
  }
  const entriesByPort = new Map();
  const ownedByPid = new Map();
  const ownedByPort = new Map();
  const externalByPid = new Map();
  for (const entry of entries) {
    if (!entry) continue;
    const p = Number(entry.port);
    const st = statusById.get(entry.id);
    if (Number.isInteger(p) && p >= 1 && p <= 65535) {
      if (!entriesByPort.has(p)) entriesByPort.set(p, []);
      entriesByPort.get(p).push(entry);
    }
    if (st && st.ownership === 'owned' && st.processAlive) {
      if (Number.isSafeInteger(st.pid) && st.pid > 0) ownedByPid.set(st.pid, entry);
      if (Number.isInteger(p) && p >= 1 && p <= 65535) ownedByPort.set(p, entry);
    } else if (st && st.ownership === 'external' && st.externalProcess && Number.isSafeInteger(st.externalProcess.pid) && st.externalProcess.pid > 0) {
      externalByPid.set(st.externalProcess.pid, entry);
    }
  }

  const rows = [];
  const seen = new Set();
  for (const proc of Array.isArray(snapshot) ? snapshot : []) {
    if (!proc || isProtectedPid(proc.pid) || isProtectedProcessName(proc.processName)) continue;
    const procPorts = Array.isArray(proc.ports) ? proc.ports : [];
    for (const rawPort of procPorts) {
      const port = Number(rawPort);
      if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
      const key = `${proc.pid}:${port}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const ownedEntry = ownedByPid.get(proc.pid) || ownedByPort.get(port) || null;
      const candidates = entriesByPort.get(port) || [];
      const entry = ownedEntry || externalByPid.get(proc.pid) || pickMatchingEntryForProcess(candidates, proc) || null;
      const ownership = ownedEntry ? 'owned' : 'external';
      const project = matchProjectByText(hubProjects, proc.cwd, proc.commandLine, entry && entry.cwd);

      rows.push({
        port,
        pid: proc.pid,
        processName: String(proc.processName || ''),
        commandLine: String(proc.commandLine || ''),
        creationTime: String(proc.creationTime || ''),
        cwd: String(proc.cwd || (project && project.path) || (entry && entry.cwd) || ''),
        projectId: project ? project.id : '',
        projectName: project ? project.name : (entry && entry.name ? String(entry.name) : ''),
        entryId: entry && entry.id ? String(entry.id) : '',
        ownership,
        url: entry && entry.openUrl ? String(entry.openUrl) : `http://127.0.0.1:${port}`,
      });
    }
  }

  rows.sort((a, b) => a.port - b.port || a.pid - b.pid);
  return { ok: true, ports: rows };
}

function defaultKillRunner(pid) {
  return new Promise(resolve => {
    if (process.platform === 'win32') {
      execFile(
        'taskkill.exe',
        ['/PID', String(pid), '/T', '/F'],
        { windowsHide: true, timeout: 8000, encoding: 'utf8' },
        (error, stdout, stderr) => {
          resolve({
            ok: !error,
            error: error ? String(stderr || stdout || error.message || error).trim() : '',
          });
        },
      );
      return;
    }
    try {
      process.kill(pid, 'SIGTERM');
      resolve({ ok: true, error: '' });
    } catch (err) {
      resolve({ ok: false, error: String(err && err.message || err) });
    }
  });
}

async function killExternal(target) {
  const pid = target && target.pid;
  const creationTime = target && target.creationTime;
  const port = target && target.port;

  if (
    !Number.isSafeInteger(pid) || pid <= 0 ||
    typeof creationTime !== 'string' || !creationTime.trim() ||
    !Number.isSafeInteger(port) || port < 1 || port > 65535
  ) {
    return {
      ok: false,
      errorCode: 'INVALID_EXTERNAL_TARGET',
      error: '目标进程参数不完整，已中止操作',
    };
  }

  if (isProtectedPid(pid)) {
    return {
      ok: false,
      errorCode: 'SELF_OR_SYSTEM_PROCESS',
      error: '禁止结束 KiraKira 自身、父进程或系统关键进程',
    };
  }

  const snapshot = await portSnapshotProviderImpl();
  const live = Array.isArray(snapshot) ? snapshot.find(item => item && item.pid === pid) : null;
  if (
    !live ||
    live.pid !== pid ||
    live.creationTime !== creationTime ||
    !Array.isArray(live.ports) ||
    !live.ports.includes(port)
  ) {
    return {
      ok: false,
      errorCode: 'EXTERNAL_PROCESS_MISMATCH',
      error: '目标进程身份或端口已变化，已中止操作以防误杀',
    };
  }

  if (isProtectedProcessName(live.processName)) {
    return {
      ok: false,
      errorCode: 'SELF_OR_SYSTEM_PROCESS',
      error: '禁止结束系统关键进程',
    };
  }

  const killRes = await killRunnerImpl(pid);
  if (killRes === false || (killRes && killRes.ok === false)) {
    return {
      ok: false,
      errorCode: 'KILL_FAILED',
      error: (killRes && killRes.error) ? String(killRes.error) : `结束进程 PID ${pid} 失败`,
    };
  }
  return { ok: true };
}

function buildSuggestion(name, command, port, source) {
  const cleanCmd = String(command || '').replace(/^\s*[$>]\s*/, '').trim();
  const p = Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 0;
  let openUrl = '';
  if (p > 0) {
    openUrl = /uvicorn|fastapi/i.test(cleanCmd) ? `http://127.0.0.1:${p}/docs` : `http://127.0.0.1:${p}`;
  }
  return {
    name: String(name || '开发服务').trim().slice(0, 80),
    command: cleanCmd,
    port: p,
    openUrl,
    source: String(source || '').trim(),
  };
}

function findCommandInText(text, sourceLabel) {
  const lines = String(text || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.replace(/^\s*(?:[$>#]|REM\b)\s*/i, '').trim();
    if (!line || line.length > 260) continue;
    if (!ANALYZE_CMD_RE.test(line)) continue;
    if (NODE_EXCLUDE_RE.test(line) && !/\buvicorn\b|\bfastapi\b|\bcargo\s+run\b|\bgo\s+run\b|\bdocker\s+compose\s+up\b/i.test(line)) {
      continue;
    }
    const port = inferPortFromCommand(line);
    return { command: line, port, source: sourceLabel };
  }
  return null;
}

function findCommandInReadme(dir) {
  let readmeName = '';
  try {
    readmeName = fs.readdirSync(dir).find(name => /^readme(?:\.md|\.markdown)?$/i.test(name)) || '';
  } catch {
    return null;
  }
  if (!readmeName) return null;
  const text = readBounded(path.join(dir, readmeName), MAX_READ_BYTES);
  if (!text) return null;
  const blocks = [...text.matchAll(/```[^\r\n]*\r?\n([\s\S]*?)```/g)];
  for (const block of blocks) {
    const found = findCommandInText(block[1], readmeName);
    if (found) return found;
  }
  return null;
}

function analyzeLaunch(projectPath) {
  const normDir = normalizePath(projectPath);
  if (!normDir) return { ok: false, error: '项目路径无效' };
  let stat;
  try {
    stat = fs.statSync(normDir);
  } catch {
    return { ok: false, error: '项目目录不存在' };
  }
  if (!stat.isDirectory()) return { ok: false, error: '目标路径不是目录' };

  const baseName = path.basename(normDir) || '服务';

  const fromReadme = findCommandInReadme(normDir);
  if (fromReadme) {
    return {
      ok: true,
      suggestion: buildSuggestion(`${baseName} 开发服务`, fromReadme.command, fromReadme.port, fromReadme.source),
    };
  }

  const scriptsDir = path.join(normDir, 'scripts');
  if (fs.existsSync(scriptsDir)) {
    try {
      const startScripts = fs.readdirSync(scriptsDir)
        .filter(name => /^start.*\.(?:sh|bat|ps1)$/i.test(name))
        .sort();
      for (const name of startScripts) {
        const text = readBounded(path.join(scriptsDir, name), MAX_READ_BYTES);
        const found = findCommandInText(text, `scripts/${name}`);
        if (found) {
          return {
            ok: true,
            suggestion: buildSuggestion(`${baseName} 开发服务`, found.command, found.port, found.source),
          };
        }
      }
    } catch {}
  }

  let entriesSet;
  try {
    entriesSet = new Set(fs.readdirSync(normDir));
  } catch {
    return { ok: true, suggestion: null };
  }

  const detected = detectStacksAndCandidates(normDir, entriesSet);
  if (detected.candidates.length > 0) {
    const first = detected.candidates[0];
    return {
      ok: true,
      suggestion: buildSuggestion(first.name || `${baseName} 开发服务`, first.command, first.port, first.reason),
    };
  }

  return { ok: true, suggestion: null };
}

module.exports = {
  DEFAULT_EXCLUDE_RULES,
  setConfigDir,
  setLaunchService,
  setSystemQuery,
  setPortSnapshotProvider,
  setKillRunner,
  setGitRunner,
  paths,
  load,
  save,
  scan,
  gitRefresh,
  ports,
  killExternal,
  analyzeLaunch,
};
