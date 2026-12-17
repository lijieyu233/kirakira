const defaultFs = require('fs');
const defaultPath = require('path');

/**
 * 定位回复链接目标文件/目录归属的项目根目录。
 * 优先级：当前激活项目 → 顶栏其他已打开项目 → 历史最近/AI 工作区/Git 仓库根 → 父目录兜底。
 */
async function locateFileProject(file, roots, options, deps = {}) {
  const fs = deps.fs || defaultFs;
  const path = deps.path || defaultPath;
  const findGitRoot = typeof deps.findGitRoot === 'function' ? deps.findGitRoot : async () => null;

  const absolute = value => typeof value === 'string' && value.length <= 4096 && path.isAbsolute(value);
  if (!absolute(file) || !Array.isArray(roots) || roots.length > 256) {
    return { ok: false, error: '文件路径无效' };
  }

  const containsTarget = (root, target) => {
    const relative = path.relative(root, target);
    return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
  };
  const normKey = value => (process.platform === 'win32' ? String(value || '').toLowerCase() : String(value || ''));

  const hasOptions = !!options && typeof options === 'object';
  const rawActive = hasOptions && absolute(options.activeRoot) ? options.activeRoot : '';
  const rawOpened = hasOptions && Array.isArray(options.openedRoots)
    ? options.openedRoots.filter(absolute).slice(0, 256)
    : [];

  try {
    const realFile = await fs.promises.realpath(file);
    const stat = await fs.promises.stat(realFile);
    const directory = stat.isDirectory();
    if (!directory && !stat.isFile()) return { ok: false, error: '链接目标不是文件或目录' };

    const allRoots = [...new Set([rawActive, ...rawOpened, ...roots].filter(absolute))].slice(0, 256);
    const resolved = await Promise.all(allRoots.map(async root => ({
      root,
      real: await fs.promises.realpath(root).catch(() => null),
    })));
    const realByRoot = new Map();
    for (const entry of resolved) {
      if (entry.real) realByRoot.set(entry.root, entry);
    }

    const dedupeByReal = (entries) => {
      const seen = new Set();
      const out = [];
      for (const entry of entries) {
        const key = normKey(entry.real);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(entry);
      }
      return out;
    };

    // Tier 1：当前激活项目优先（传 options 时文件与目录均优先留守；旧 2 参调用保持目录留守 roots[0]）
    const activeCandidate = hasOptions ? rawActive : (directory && absolute(roots[0]) ? roots[0] : '');
    const activeEntry = activeCandidate ? realByRoot.get(activeCandidate) : null;
    let project = activeEntry && containsTarget(activeEntry.real, realFile) ? activeEntry : null;

    // Tier 2：顶栏其他已打开项目次之（按最深路径匹配）
    if (!project && rawOpened.length > 0) {
      const openedMatches = dedupeByReal(
        rawOpened
          .map(root => realByRoot.get(root))
          .filter(entry => entry && containsTarget(entry.real, realFile))
      );
      openedMatches.sort((a, b) => b.real.length - a.real.length);
      project = openedMatches[0] || null;
    }

    // Tier 3：历史最近项目 / AI 工作区 / Git 仓库根（按最深路径匹配）
    if (!project) {
      const matches = dedupeByReal(
        [...realByRoot.values()].filter(entry => containsTarget(entry.real, realFile))
      );
      if (!directory || !matches.length) {
        const repo = await findGitRoot(directory ? realFile : path.dirname(realFile)).catch(() => null);
        if (repo) {
          const realRepo = await fs.promises.realpath(repo).catch(() => repo);
          if (!matches.some(entry => normKey(entry.real) === normKey(realRepo))) {
            matches.push({ root: repo, real: realRepo });
          }
        }
      }
      matches.sort((a, b) => b.real.length - a.real.length);
      project = matches[0] || null;
    }

    // Tier 4：兜底取文件直接父目录（或目录自身）
    return {
      ok: true,
      directory,
      root: project?.root || (directory ? realFile : path.dirname(realFile)),
      path: project ? path.join(project.root, path.relative(project.real, realFile)) : realFile,
    };
  } catch (error) {
    const missing = error.code === 'ENOENT' || error.code === 'ENOTDIR';
    return { ok: false, error: missing ? '链接目标不存在' : '无法打开链接目标：' + error.message };
  }
}

module.exports = { locateFileProject };
