// 每书伴读目录服务：管理默认伴读总根、单书换绑、自动生成 index.md 与严格防穿越文件 CRUD。
const fs = require('fs');
const p = fs.promises;
const path = require('path');
const workspace = require('./reader-workspace');
const FileWrite = require('../files/file-write');

const DEFAULT_ROOT_FOLDER = '阅读笔记';
const INDEX_FILENAME = 'index.md';
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_CONFIG_BYTES = 4 * 1024 * 1024;
const MAX_LIST_FILES = 500;
const ALLOWED_WRITE_EXT = /\.(?:md|markdown|drawio|txt|json|csv|yml|yaml|html|svg|mmd)$/i;
const RESERVED_WIN_NAMES = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
const BOOK_ID_RE = /^[a-zA-Z0-9-]{1,80}$/;

const normPath = (target) => {
  const resolved = path.resolve(String(target || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

function sanitizeBookFolderName(title, bookId = '') {
  let clean = String(title || '')
    .replace(/\.(txt|epub|cbz|cbr|zip|mobi|azw3|pdf|md|markdown|docx)$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80)
    .trim();
  if (!clean) clean = 'book-' + String(bookId || 'note').slice(0, 8);
  if (RESERVED_WIN_NAMES.test(clean)) clean += '_book';
  return clean;
}

function sanitizeFolderSegment(rawSeg) {
  const raw = String(rawSeg || '').trim();
  if (!raw || raw === '.' || raw === '..' || raw.includes('\0') || raw.includes('\\') || raw.includes('/')) {
    throw Error('文件夹名称包含非法字符');
  }
  const clean = raw
    .replace(/[<>:"|?*\x00-\x1f]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120)
    .trim();
  if (!clean || clean === '.' || clean === '..') throw Error('文件夹名称不能为空');
  if (RESERVED_WIN_NAMES.test(clean)) throw Error('文件夹名称使用了系统保留名称');
  return clean;
}

function sanitizeFileName(rawName, defaultExt = '.md') {
  const raw = String(rawName || '').trim();
  if (!raw || raw.includes('\0') || raw.includes('..') || raw.includes('\\') || raw.includes('/')) {
    throw Error('文件名不能包含路径分隔符或非法字符');
  }
  let clean = raw
    .replace(/[<>:"|?*\x00-\x1f]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120)
    .trim();
  if (!clean) throw Error('文件名不能为空');
  if (defaultExt && !path.extname(clean)) clean += defaultExt;
  const stem = path.basename(clean, path.extname(clean));
  if (!stem || RESERVED_WIN_NAMES.test(stem)) throw Error('文件名使用了系统保留名称');
  if (!ALLOWED_WRITE_EXT.test(clean)) throw Error('不支持的伴读文件扩展名');
  return clean;
}

function sanitizeRelativeFolderPath(rawPath) {
  const raw = String(rawPath || '').trim();
  if (!raw || raw.includes('\0') || path.isAbsolute(raw) || /^[a-zA-Z]:/.test(raw)) {
    throw Error('文件夹路径必须为合法相对路径');
  }
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) throw Error('文件夹名称不能为空');
  const rawSegs = normalized.split('/');
  if (rawSegs.length > 4) throw Error('伴读子目录层级不能超过 4 层');
  const cleanSegs = rawSegs.map((seg) => sanitizeFolderSegment(seg));
  return cleanSegs.join('/');
}

function sanitizeRelativeFilePath(rawPath, defaultExt = '.md') {
  const raw = String(rawPath || '').trim();
  if (!raw || raw.includes('\0') || path.isAbsolute(raw) || /^[a-zA-Z]:/.test(raw) || /[\\/]$/.test(raw)) {
    throw Error('文件路径必须为合法相对路径');
  }
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized) throw Error('文件名不能为空');
  const rawSegs = normalized.split('/');
  if (rawSegs.length > 5) throw Error('伴读目录层级不能超过 4 层');
  if (rawSegs.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw Error('路径包含非法片段，已拦截越界访问');
  }
  if (rawSegs.length === 1) {
    return sanitizeFileName(rawSegs[0], defaultExt);
  }
  const dirSegs = rawSegs.slice(0, -1).map((seg) => sanitizeFolderSegment(seg));
  const leafName = sanitizeFileName(rawSegs[rawSegs.length - 1], defaultExt);
  return [...dirSegs, leafName].join('/');
}

async function ensureParentDirsSafe(realBase, relPath) {
  const segs = String(relPath || '').split('/').filter(Boolean);
  if (segs.length <= 1) return realBase;
  let cursor = realBase;
  for (let i = 0; i < segs.length - 1; i++) {
    cursor = path.join(cursor, segs[i]);
    try {
      const st = await p.lstat(cursor);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw Error('路径中间段不是普通目录或包含符号链接');
      }
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      await p.mkdir(cursor);
      const st = await p.lstat(cursor);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw Error('创建子目录失败');
      }
    }
  }
  return cursor;
}

function validateBookId(bookId) {
  if (typeof bookId !== 'string' || !BOOK_ID_RE.test(bookId)) {
    throw Error('无效的书籍标识');
  }
  return bookId;
}

async function configLocation(root, create = false) {
  const loc = await workspace.location(root, create);
  const file = path.join(loc.dir, 'companions.json');
  try {
    if ((await p.lstat(file)).isSymbolicLink()) throw Error('伴读配置文件不能是符号链接');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  return { ...loc, configFile: file };
}

function readConfig(loc) {
  const snap = FileWrite.readSnapshot(loc.configFile, fs, MAX_CONFIG_BYTES);
  if (snap.tooLarge) throw Error('伴读配置文件超过限制');
  if (snap.absent) {
    return { data: { schema: 1, defaultRoot: '', bindings: {} }, version: snap.version };
  }
  let parsed;
  try { parsed = JSON.parse(snap.bytes.toString('utf8')); }
  catch { throw Error('伴读配置文件无法解析，已保留原文件'); }
  if (!parsed || parsed.schema !== 1 || typeof parsed !== 'object') {
    throw Error('伴读配置文件格式不兼容');
  }
  const defaultRoot = typeof parsed.defaultRoot === 'string' && parsed.defaultRoot.trim()
    ? parsed.defaultRoot.trim()
    : '';
  const bindings = {};
  if (parsed.bindings && typeof parsed.bindings === 'object' && !Array.isArray(parsed.bindings)) {
    for (const [k, v] of Object.entries(parsed.bindings)) {
      if (BOOK_ID_RE.test(k) && typeof v === 'string' && v.trim() && path.isAbsolute(v.trim())) {
        bindings[k] = path.resolve(v.trim());
      }
    }
  }
  return { data: { schema: 1, defaultRoot, bindings }, version: snap.version };
}

function saveConfig(loc, data, expectedVersion) {
  const bytes = Buffer.from(JSON.stringify({
    schema: 1,
    defaultRoot: data.defaultRoot || '',
    bindings: data.bindings || {},
  }, null, 2) + '\n', 'utf8');
  if (bytes.length > MAX_CONFIG_BYTES) throw Error('伴读配置文件超过限制');
  return FileWrite.atomicWrite(loc.configFile, bytes, { expectedVersion, requireVersion: true });
}

function formatDateTime(ts = Date.now()) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function buildIndexTemplate(bookMeta = {}) {
  const title = String(bookMeta.title || '未命名书籍').trim();
  const author = String(bookMeta.author || '').trim();
  const source = String(bookMeta.relativePath || bookMeta.path || '').trim();
  const bookId = String(bookMeta.id || '').trim();
  const created = formatDateTime(Date.now());
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const lines = [
    '---',
    `title: "${esc(title)}"`,
    ...(author ? [`author: "${esc(author)}"`] : []),
    ...(bookId ? [`book_id: "${esc(bookId)}"`] : []),
    ...(source ? [`source: "${esc(source)}"`] : []),
    `created: "${created}"`,
    'tags: [reading-notes, kirakira]',
    '---',
    '',
    `# 《${title}》伴读笔记`,
    '',
  ];
  return lines.join('\n');
}

function buildDrawioTemplate(name, bookTitle = '') {
  const label = String(name || bookTitle || '核心概念')
    .replace(/\.drawio$/i, '')
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return [
    '<mxfile host="KiraKira" modified="' + new Date().toISOString() + '" agent="KiraKira Reader" version="24.0.0">',
    '  <diagram id="page-1" name="概念图">',
    '    <mxGraphModel dx="920" dy="560" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169" math="0" shadow="0">',
    '      <root>',
    '        <mxCell id="0" />',
    '        <mxCell id="1" parent="0" />',
    `        <mxCell id="n1" value="${label}" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;fontSize=14;fontStyle=1;" vertex="1" parent="1">`,
    '          <mxGeometry x="280" y="160" width="180" height="56" as="geometry" />',
    '        </mxCell>',
    '      </root>',
    '    </mxGraphModel>',
    '  </diagram>',
    '</mxfile>',
    '',
  ].join('\n');
}

function buildMarkdownTemplate(name, bookTitle = '') {
  const stem = String(name || '学习笔记').replace(/\.(md|markdown)$/i, '').trim() || '学习笔记';
  const lines = [
    `# ${stem}`,
    '',
    ...(bookTitle ? [`> 所属书籍：《${bookTitle}》`, ''] : []),
  ];
  return lines.join('\n');
}

async function ensureDirSafe(dirPath) {
  await p.mkdir(dirPath, { recursive: true });
  const st = await p.lstat(dirPath);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw Error('伴读目录不能是符号链接或普通文件');
  }
  return p.realpath(dirPath);
}

async function resolveInside(baseDir, relPath, { allowMissingLeaf = false } = {}) {
  if (typeof relPath !== 'string' || !relPath.trim() || relPath.length > 512 || relPath.includes('\0')) {
    throw Error('无效的伴读文件路径');
  }
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || path.isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath)) {
    throw Error('伴读文件必须使用相对路径');
  }
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || /[<>:"|?*\x00-\x1f]/.test(seg)) {
      throw Error('路径包含非法片段，已拦截越界访问');
    }
  }
  const realBase = await p.realpath(baseDir);
  const fullTarget = path.resolve(realBase, ...segments);
  const rel = path.relative(realBase, fullTarget);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw Error('文件路径越出当前书籍伴读目录');
  }

  let cursor = realBase;
  for (let i = 0; i < segments.length; i++) {
    cursor = path.join(cursor, segments[i]);
    const isLeaf = i === segments.length - 1;
    try {
      const st = await p.lstat(cursor);
      if (st.isSymbolicLink()) throw Error('伴读目录不允许访问符号链接');
      if (!isLeaf && !st.isDirectory()) throw Error('路径中间段不是目录');
    } catch (e) {
      if (e.code === 'ENOENT' && allowMissingLeaf) {
        break;
      }
      if (e.code === 'ENOENT') throw Error('文件不存在：' + normalized);
      throw e;
    }
  }
  return { realBase, fullPath: fullTarget, relPath: segments.join('/') };
}

async function ensureIndexFile(dir, bookMeta) {
  const indexPath = path.join(dir, INDEX_FILENAME);
  try {
    const st = await p.lstat(indexPath);
    if (st.isSymbolicLink()) throw Error('主笔记 index.md 不能是符号链接');
    if (st.isFile()) return indexPath;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const tpl = buildIndexTemplate(bookMeta);
  const snap = FileWrite.readSnapshot(indexPath, fs, MAX_FILE_BYTES);
  if (snap.absent) {
    FileWrite.atomicWrite(indexPath, Buffer.from(tpl, 'utf8'), { expectedAbsent: true });
  }
  return indexPath;
}

function findBookInLibrary(loc, bookId) {
  const lib = workspace.read(loc).data;
  const book = (lib.books || []).find((b) => b.id === bookId);
  if (!book) throw Error('书籍不属于当前书库工作区');
  return book;
}

async function getBinding(root, bookId, opts = {}) {
  validateBookId(bookId);
  const ensure = opts?.ensure !== false;
  const loc = await configLocation(root, ensure);
  const book = findBookInLibrary(loc, bookId);
  const { data } = readConfig(loc);
  const effectiveDefaultRoot = data.defaultRoot && path.isAbsolute(data.defaultRoot)
    ? path.resolve(data.defaultRoot)
    : path.join(loc.root, DEFAULT_ROOT_FOLDER);
  const customDir = data.bindings[bookId] || '';
  const folderTitle = book.title || path.basename(book.path || '', path.extname(book.path || '')) || bookId;
  const dir = customDir || path.join(effectiveDefaultRoot, sanitizeBookFolderName(folderTitle, bookId));
  const bookMeta = {
    id: bookId,
    title: folderTitle,
    author: book.author || opts?.author || '',
    relativePath: book.path || '',
    path: book.path ? path.join(loc.root, book.path) : '',
  };
  let realDir = dir;
  if (ensure) {
    realDir = await ensureDirSafe(dir);
    await ensureIndexFile(realDir, bookMeta);
  }
  return {
    bookId,
    bookTitle: folderTitle,
    dir: realDir,
    dirName: path.basename(realDir),
    isCustom: Boolean(customDir),
    defaultRoot: data.defaultRoot || '',
    effectiveDefaultRoot,
    indexFile: path.join(realDir, INDEX_FILENAME),
  };
}

async function migrateDirectoryContents(srcDir, dstDir) {
  const realSrc = await p.realpath(srcDir);
  const realDst = await p.realpath(dstDir);
  const normSrc = normPath(realSrc);
  const normDst = normPath(realDst);
  if (normSrc === normDst) return { migratedCount: 0, skippedCount: 0 };

  let migratedCount = 0;
  let skippedCount = 0;
  const copyWalk = async (curSrc, curDst, depth) => {
    if (depth > 6) return;
    let entries = [];
    try { entries = await p.readdir(curSrc, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const from = path.join(curSrc, entry.name);
      const to = path.join(curDst, entry.name);
      if (normPath(from) === normDst) continue;
      if (entry.isDirectory()) {
        try {
          const st = await p.lstat(to);
          if (st.isSymbolicLink() || !st.isDirectory()) { skippedCount++; continue; }
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
          await p.mkdir(to, { recursive: true });
        }
        await copyWalk(from, to, depth + 1);
      } else if (entry.isFile()) {
        try {
          await p.lstat(to);
          skippedCount++;
          continue;
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
        }
        const st = await p.stat(from);
        if (st.size > MAX_FILE_BYTES) { skippedCount++; continue; }
        await p.copyFile(from, to, fs.constants.COPYFILE_EXCL);
        migratedCount++;
      }
    }
  };
  await copyWalk(realSrc, realDst, 0);
  return { migratedCount, skippedCount };
}

async function setBinding(root, bookId, targetDir, opts = {}) {
  validateBookId(bookId);
  const loc = await configLocation(root, true);
  findBookInLibrary(loc, bookId);
  const prevBinding = await getBinding(root, bookId, { ensure: false });
  let prevDirExists = false;
  try {
    const pst = await p.lstat(prevBinding.dir);
    prevDirExists = !pst.isSymbolicLink() && pst.isDirectory();
  } catch {}

  const { data, version } = readConfig(loc);
  const next = { ...data, bindings: { ...data.bindings } };
  if (!targetDir || !String(targetDir).trim()) {
    delete next.bindings[bookId];
  } else {
    const clean = String(targetDir).trim();
    if (!path.isAbsolute(clean)) throw Error('伴读目录必须是绝对路径');
    const resolved = path.resolve(clean);
    await ensureDirSafe(resolved);
    next.bindings[bookId] = resolved;
  }
  saveConfig(loc, next, version);

  let migratedCount = 0;
  let skippedCount = 0;
  if (opts?.migrateExisting === true && prevDirExists) {
    const nextPending = await getBinding(root, bookId, { ensure: false });
    const nextDir = await ensureDirSafe(nextPending.dir);
    const mig = await migrateDirectoryContents(prevBinding.dir, nextDir);
    migratedCount = mig.migratedCount;
    skippedCount = mig.skippedCount;
  }
  const bound = await getBinding(root, bookId, { ensure: true });
  return { ...bound, migratedCount, skippedCount };
}

async function setDefaultRoot(root, dirPath) {
  const loc = await configLocation(root, true);
  const { data, version } = readConfig(loc);
  let nextDefault = '';
  if (dirPath && String(dirPath).trim()) {
    const clean = String(dirPath).trim();
    if (!path.isAbsolute(clean)) throw Error('默认伴读根目录必须是绝对路径');
    nextDefault = await ensureDirSafe(path.resolve(clean));
  }
  saveConfig(loc, { ...data, defaultRoot: nextDefault }, version);
  const effectiveDefaultRoot = nextDefault || path.join(loc.root, DEFAULT_ROOT_FOLDER);
  return { defaultRoot: nextDefault, effectiveDefaultRoot };
}

async function listFiles(root, bookId) {
  const binding = await getBinding(root, bookId, { ensure: true });
  const files = [];
  const folders = [];
  const cmpName = (a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true });

  const walk = async (curDir, prefix, depth) => {
    if (depth > 4 || (files.length + folders.length) >= MAX_LIST_FILES) return [];
    let entries = [];
    try { entries = await p.readdir(curDir, { withFileTypes: true }); }
    catch { return []; }
    const nodes = [];
    for (const entry of entries) {
      if ((files.length + folders.length) >= MAX_LIST_FILES) break;
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const full = path.join(curDir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        folders.push({ name: entry.name, relPath: rel, type: 'dir' });
        const children = await walk(full, rel, depth + 1);
        nodes.push({
          type: 'dir',
          name: entry.name,
          relPath: rel,
          children,
        });
      } else if (entry.isFile()) {
        let st;
        try { st = await p.stat(full); } catch { continue; }
        const ext = path.extname(entry.name).toLowerCase();
        const item = {
          type: 'file',
          name: entry.name,
          relPath: rel,
          ext,
          size: st.size,
          mtimeMs: st.mtimeMs,
          isIndex: rel.toLowerCase() === INDEX_FILENAME,
        };
        files.push(item);
        nodes.push(item);
      }
    }
    // 稳定排序：index.md 置顶 -> 文件夹按名称升序 -> 文件按名称升序（绝不按 mtimeMs 导致保存后乱跳）
    nodes.sort((a, b) => {
      const aIdx = a.type === 'file' && a.isIndex;
      const bIdx = b.type === 'file' && b.isIndex;
      if (aIdx !== bIdx) return aIdx ? -1 : 1;
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return cmpName(a, b);
    });
    return nodes;
  };

  const tree = await walk(binding.dir, '', 0);
  files.sort((a, b) => {
    if (a.isIndex !== b.isIndex) return a.isIndex ? -1 : 1;
    return a.relPath.localeCompare(b.relPath, 'zh-CN', { numeric: true });
  });
  folders.sort((a, b) => a.relPath.localeCompare(b.relPath, 'zh-CN', { numeric: true }));
  return { ...binding, files, folders, tree };
}

async function readFile(root, bookId, relPath) {
  const binding = await getBinding(root, bookId, { ensure: true });
  const target = await resolveInside(binding.dir, relPath, { allowMissingLeaf: false });
  const snap = FileWrite.readSnapshot(target.fullPath, fs, MAX_FILE_BYTES);
  if (snap.tooLarge) throw Error('文件超过 8MB 读取上限');
  if (snap.absent) throw Error('文件不存在：' + target.relPath);
  const st = await p.stat(target.fullPath);
  return {
    relPath: target.relPath,
    name: path.basename(target.relPath),
    ext: path.extname(target.relPath).toLowerCase(),
    content: snap.bytes.toString('utf8'),
    size: st.size,
    mtimeMs: st.mtimeMs,
    version: snap.version,
  };
}

async function writeFile(root, bookId, relPath, content, writeOpts = null) {
  if (typeof content !== 'string') throw Error('文件内容必须是文本');
  const bytes = Buffer.from(content, 'utf8');
  if (bytes.length > MAX_FILE_BYTES) throw Error('文件内容超过 8MB 写入上限');
  const binding = await getBinding(root, bookId, { ensure: true });
  const target = await resolveInside(binding.dir, relPath, { allowMissingLeaf: true });
  if (!ALLOWED_WRITE_EXT.test(target.relPath)) {
    throw Error('仅允许写入笔记或图表类文本文件（如 .md / .drawio / .txt / .json）');
  }
  await ensureParentDirsSafe(target.realBase, target.relPath);
  let opts;
  if (writeOpts && writeOpts.expectedVersion) {
    opts = { expectedVersion: writeOpts.expectedVersion, requireVersion: true };
  } else {
    const snap = FileWrite.readSnapshot(target.fullPath, fs, MAX_FILE_BYTES);
    opts = snap.absent ? { expectedAbsent: true } : { expectedVersion: snap.version, requireVersion: true };
  }
  const written = FileWrite.atomicWrite(target.fullPath, bytes, opts);
  const st = await p.stat(target.fullPath);
  return {
    relPath: target.relPath,
    name: path.basename(target.relPath),
    size: st.size,
    mtimeMs: st.mtimeMs,
    version: written.version,
  };
}

async function createFile(root, bookId, rawName, template = 'md', customContent = null) {
  const binding = await getBinding(root, bookId, { ensure: true });
  const tplKind = template === 'drawio' || /\.drawio$/i.test(String(rawName || '')) ? 'drawio' : 'md';
  const cleanRel = sanitizeRelativeFilePath(rawName, tplKind === 'drawio' ? '.drawio' : '.md');
  const fileName = path.basename(cleanRel);
  const target = await resolveInside(binding.dir, cleanRel, { allowMissingLeaf: true });
  try {
    await p.lstat(target.fullPath);
    throw Error('文件已存在：' + target.relPath);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  await ensureParentDirsSafe(target.realBase, target.relPath);
  const content = typeof customContent === 'string'
    ? customContent
    : (tplKind === 'drawio' ? buildDrawioTemplate(fileName, binding.bookTitle) : buildMarkdownTemplate(fileName, binding.bookTitle));
  const bytes = Buffer.from(content, 'utf8');
  if (bytes.length > MAX_FILE_BYTES) throw Error('文件内容超过 8MB 写入上限');
  const written = FileWrite.atomicWrite(target.fullPath, bytes, { expectedAbsent: true });
  const st = await p.stat(target.fullPath);
  return {
    relPath: target.relPath,
    name: fileName,
    ext: path.extname(fileName).toLowerCase(),
    content,
    size: st.size,
    mtimeMs: st.mtimeMs,
    version: written.version,
  };
}

async function createFolder(root, bookId, rawRelPath) {
  const binding = await getBinding(root, bookId, { ensure: true });
  const cleanRel = sanitizeRelativeFolderPath(rawRelPath);
  const target = await resolveInside(binding.dir, cleanRel, { allowMissingLeaf: true });
  try {
    await p.lstat(target.fullPath);
    throw Error('文件夹已存在：' + target.relPath);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  await ensureParentDirsSafe(target.realBase, target.relPath);
  await p.mkdir(target.fullPath);
  const st = await p.lstat(target.fullPath);
  if (st.isSymbolicLink() || !st.isDirectory()) throw Error('创建文件夹失败');
  return {
    relPath: target.relPath,
    name: path.basename(target.relPath),
    type: 'dir',
  };
}

async function renameEntry(root, bookId, oldRelPath, newRelPath) {
  const binding = await getBinding(root, bookId, { ensure: true });
  const src = await resolveInside(binding.dir, oldRelPath, { allowMissingLeaf: false });
  if (src.relPath.toLowerCase() === INDEX_FILENAME) {
    throw Error('主笔记 index.md 不可重命名');
  }
  const st = await p.lstat(src.fullPath);
  if (st.isSymbolicLink()) throw Error('不允许重命名符号链接');
  const isDir = st.isDirectory();
  if (!isDir && !st.isFile()) throw Error('仅支持重命名伴读目录内的普通文件或文件夹');

  const cleanNew = isDir
    ? sanitizeRelativeFolderPath(newRelPath)
    : sanitizeRelativeFilePath(newRelPath, path.extname(src.relPath) || '.md');
  if (!isDir && cleanNew.toLowerCase() === INDEX_FILENAME) {
    throw Error('不能重命名为 index.md');
  }
  if (isDir && cleanNew.toLowerCase().startsWith(src.relPath.toLowerCase() + '/')) {
    throw Error('不能将文件夹移动到自身子目录内');
  }

  const dst = await resolveInside(binding.dir, cleanNew, { allowMissingLeaf: true });
  if (dst.relPath === src.relPath) {
    return {
      oldRelPath: src.relPath,
      relPath: dst.relPath,
      name: path.basename(dst.relPath),
      type: isDir ? 'dir' : 'file',
      ext: isDir ? '' : path.extname(dst.relPath).toLowerCase(),
    };
  }
  if (normPath(dst.fullPath) !== normPath(src.fullPath)) {
    try {
      await p.lstat(dst.fullPath);
      throw Error('目标已存在：' + dst.relPath);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  await ensureParentDirsSafe(dst.realBase, dst.relPath);
  await p.rename(src.fullPath, dst.fullPath);
  return {
    oldRelPath: src.relPath,
    relPath: dst.relPath,
    name: path.basename(dst.relPath),
    type: isDir ? 'dir' : 'file',
    ext: isDir ? '' : path.extname(dst.relPath).toLowerCase(),
  };
}

async function deleteFile(root, bookId, relPath) {
  const binding = await getBinding(root, bookId, { ensure: true });
  const target = await resolveInside(binding.dir, relPath, { allowMissingLeaf: false });
  if (target.relPath.toLowerCase() === INDEX_FILENAME) {
    throw Error('主笔记 index.md 不可删除');
  }
  const st = await p.lstat(target.fullPath);
  if (st.isSymbolicLink() || !st.isFile()) throw Error('只能删除伴读目录中的普通文件');
  await p.unlink(target.fullPath);
  return { deleted: target.relPath };
}

async function deleteFolder(root, bookId, relPath) {
  const binding = await getBinding(root, bookId, { ensure: true });
  const target = await resolveInside(binding.dir, relPath, { allowMissingLeaf: false });
  const st = await p.lstat(target.fullPath);
  if (st.isSymbolicLink() || !st.isDirectory()) throw Error('只能删除伴读目录中的普通文件夹');
  await p.rm(target.fullPath, { recursive: true, force: false });
  return { deleted: target.relPath, type: 'dir' };
}

function buildAnchorUrl(bookId, { ch, block, page } = {}) {
  const params = [];
  if (Number.isSafeInteger(ch) && ch >= 0) params.push('ch=' + ch);
  if (Number.isSafeInteger(block) && block >= 0) params.push('block=' + block);
  if (Number.isSafeInteger(page) && page >= 1) params.push('page=' + page);
  return `kira-book://${encodeURIComponent(bookId)}${params.length ? '?' + params.join('&') : ''}`;
}

async function appendExcerpt(root, bookId, payload = {}) {
  const binding = await getBinding(root, bookId, { ensure: true });
  const quote = String(payload.quote || '').trim();
  const note = String(payload.note || '').trim();
  if (!quote && !note) throw Error('摘录或笔记内容不能为空');
  const ch = Number.isSafeInteger(payload.ch) && payload.ch >= 0 ? payload.ch : undefined;
  const block = Number.isSafeInteger(payload.block) && payload.block >= 0 ? payload.block : undefined;
  const page = Number.isSafeInteger(payload.page) && payload.page >= 1 ? payload.page : undefined;
  const locLabel = String(payload.chapterTitle || '').trim()
    || (page != null ? `第 ${page} 页` : (ch != null ? `第 ${ch + 1} 章` : '当前位置'));
  const anchorUrl = buildAnchorUrl(bookId, { ch, block, page });
  const timeStr = formatDateTime(Date.now());
  const chunks = [];
  if (quote) {
    const quoted = quote.split(/\r?\n/).map((line) => `> ${line}`).join('\n');
    chunks.push(quoted);
  }
  if (note) {
    chunks.push(note);
  }
  chunks.push(`— [定位原文 · ${locLabel}](${anchorUrl}) · ${timeStr}`);
  const blockText = '\n' + chunks.join('\n\n') + '\n';

  const current = await readFile(root, bookId, INDEX_FILENAME);
  const sep = current.content.endsWith('\n') ? '' : '\n';
  const nextContent = current.content + sep + blockText;
  const saved = await writeFile(root, bookId, INDEX_FILENAME, nextContent, { expectedVersion: current.version });
  return {
    relPath: INDEX_FILENAME,
    anchorUrl,
    appended: blockText,
    content: nextContent,
    version: saved.version,
  };
}

// 供书架扫描调用：返回伴读总根目录及所有自定义伴读目录的规范路径集合，防止笔记 .md 被扫回书架造成套娃。
function getExcludedDirsSync(root) {
  const excluded = new Set();
  if (typeof root !== 'string' || !path.isAbsolute(root)) return excluded;
  let realRoot;
  try { realRoot = fs.realpathSync(root); } catch { realRoot = path.resolve(root); }
  excluded.add(normPath(path.join(realRoot, DEFAULT_ROOT_FOLDER)));
  const configFile = path.join(realRoot, '.myide', 'reader', 'companions.json');
  try {
    const snap = FileWrite.readSnapshot(configFile, fs, MAX_CONFIG_BYTES);
    if (!snap.absent && !snap.tooLarge) {
      const parsed = JSON.parse(snap.bytes.toString('utf8'));
      if (parsed?.defaultRoot && typeof parsed.defaultRoot === 'string' && path.isAbsolute(parsed.defaultRoot)) {
        excluded.add(normPath(parsed.defaultRoot));
      }
      if (parsed?.bindings && typeof parsed.bindings === 'object') {
        for (const dir of Object.values(parsed.bindings)) {
          if (typeof dir === 'string' && path.isAbsolute(dir)) excluded.add(normPath(dir));
        }
      }
    }
  } catch {}
  return excluded;
}

module.exports = {
  DEFAULT_ROOT_FOLDER,
  INDEX_FILENAME,
  sanitizeBookFolderName,
  sanitizeFileName,
  sanitizeFolderSegment,
  sanitizeRelativeFilePath,
  sanitizeRelativeFolderPath,
  buildAnchorUrl,
  getBinding,
  setBinding,
  setDefaultRoot,
  listFiles,
  readFile,
  writeFile,
  createFile,
  createFolder,
  renameEntry,
  deleteFile,
  deleteFolder,
  appendExcerpt,
  getExcludedDirsSync,
};
