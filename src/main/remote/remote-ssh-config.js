const fs = require('fs');
const os = require('os');
const path = require('path');

function safeOsUser() {
  try {
    return os.userInfo().username || '';
  } catch {
    return process.env.USERNAME || process.env.USER || '';
  }
}

function expandHome(value, homeDir) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw === '~') return homeDir;
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    return path.join(homeDir, raw.slice(2));
  }
  return raw;
}

function expandTokens(value, { homeDir, host, alias, user }) {
  let out = expandHome(value, homeDir);
  if (!out.includes('%')) return out;
  // 按单次扫描展开 OpenSSH 常用占位符，避免替换值里含 % 时二次误替换。
  return out.replace(/%(%|d|h|n|r|u)/g, (_, code) => {
    if (code === '%') return '%';
    if (code === 'd') return homeDir;
    if (code === 'h') return host || alias || '';
    if (code === 'n') return alias || host || '';
    if (code === 'r' || code === 'u') return user || '';
    return '%' + code;
  });
}

function tokenizeSshLine(line) {
  const tokens = [];
  let current = '';
  let inToken = false;
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (!quote && ch === '#') break;
    if (!quote && /\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (!quote) {
        quote = ch;
        inToken = true;
        continue;
      }
      if (quote === ch) {
        quote = '';
        inToken = true;
        continue;
      }
    }
    current += ch;
    inToken = true;
  }
  if (inToken) tokens.push(current);
  if (!tokens.length) return null;

  let key = tokens[0];
  let args = tokens.slice(1);
  const eq = key.indexOf('=');
  if (eq > 0) {
    const inlineVal = key.slice(eq + 1);
    key = key.slice(0, eq);
    if (inlineVal) args = [inlineVal, ...args];
  } else if (args[0] === '=') {
    args = args.slice(1);
  }
  return { key: key.toLowerCase(), args };
}

function patternToRegex(pattern) {
  const escaped = String(pattern || '').replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp('^' + escaped.replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
}

function isWildcardPattern(pattern) {
  return /[*?!]/.test(pattern);
}

function matchesHostPatterns(alias, patterns) {
  let matchedPositive = false;
  for (const pat of patterns) {
    if (!pat) continue;
    if (pat.startsWith('!')) {
      if (patternToRegex(pat.slice(1)).test(alias)) return false;
    } else if (patternToRegex(pat).test(alias)) {
      matchedPositive = true;
    }
  }
  return matchedPositive;
}

function globSegmentRegex(seg) {
  const escaped = seg.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp('^' + escaped.replace(/\*/g, '.*').replace(/\?/g, '.') + '$', process.platform === 'win32' ? 'i' : '');
}

function expandIncludePattern(pattern, baseDirs, homeDir, fsImpl) {
  const expanded = expandHome(pattern, homeDir);
  if (!expanded) return [];

  const candidates = path.isAbsolute(expanded)
    ? [expanded]
    : baseDirs.map(dir => path.resolve(dir, expanded));

  const seen = new Set();
  const out = [];

  for (const candidate of candidates) {
    const normalized = path.resolve(candidate);
    if (!/[*?]/.test(normalized)) {
      try {
        if (fsImpl.statSync(normalized).isFile() && !seen.has(normalized)) {
          seen.add(normalized);
          out.push(normalized);
        }
      } catch {}
      continue;
    }

    const parsed = path.parse(normalized);
    const parts = normalized.slice(parsed.root.length).split(path.sep).filter(Boolean);
    let dirs = [parsed.root];

    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      const isLast = i === parts.length - 1;
      const next = [];
      if (!/[*?]/.test(seg)) {
        for (const d of dirs) {
          const p = path.join(d, seg);
          try {
            const st = fsImpl.statSync(p);
            if (isLast ? st.isFile() : st.isDirectory()) next.push(p);
          } catch {}
        }
      } else {
        const re = globSegmentRegex(seg);
        for (const d of dirs) {
          let entries = [];
          try {
            entries = fsImpl.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
          } catch {
            continue;
          }
          for (const entry of entries) {
            if (!re.test(entry.name)) continue;
            const p = path.join(d, entry.name);
            try {
              const st = entry.isSymbolicLink() ? fsImpl.statSync(p) : null;
              const isFile = st ? st.isFile() : entry.isFile();
              const isDir = st ? st.isDirectory() : entry.isDirectory();
              if (isLast ? isFile : isDir) next.push(p);
            } catch {}
          }
        }
      }
      dirs = next;
      if (!dirs.length) break;
    }

    for (const file of dirs) {
      if (!seen.has(file)) {
        seen.add(file);
        out.push(file);
      }
    }
    if (out.length) break;
  }

  return out;
}

function parseJumpHop(rawHop) {
  const raw = String(rawHop || '').trim();
  if (!raw) return null;
  let rest = raw;
  let username = '';
  const at = rest.lastIndexOf('@');
  if (at > 0) {
    username = rest.slice(0, at).trim();
    rest = rest.slice(at + 1).trim();
  }
  let host = rest;
  let port = null;
  if (rest.startsWith('[')) {
    const close = rest.indexOf(']');
    if (close > 0) {
      host = rest.slice(1, close);
      const after = rest.slice(close + 1);
      if (after.startsWith(':')) {
        const n = Number(after.slice(1));
        if (Number.isInteger(n) && n >= 1 && n <= 65535) port = n;
      }
    }
  } else {
    const colon = rest.lastIndexOf(':');
    if (colon > 0 && rest.indexOf(':') === colon) {
      const n = Number(rest.slice(colon + 1));
      if (Number.isInteger(n) && n >= 1 && n <= 65535) {
        host = rest.slice(0, colon);
        port = n;
      }
    }
  }
  return { raw, host: host.trim(), port, username };
}

function createBlock(type, patterns = []) {
  return {
    type,
    patterns,
    directives: {
      hostName: '',
      user: '',
      port: null,
      proxyJump: '',
      identityAgent: '',
      identityFiles: [],
    },
  };
}

function parseSshConfig(content, options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const sshDir = options.sshDir || path.join(homeDir, '.ssh');
  const fsImpl = options.fs || fs;
  const defaultUser = options.defaultUser !== undefined ? options.defaultUser : safeOsUser();
  const visited = new Set();
  const warnings = [];
  const blocks = [];

  let current = createBlock('global', ['*']);
  blocks.push(current);

  const feedText = (text, filePath) => {
    const clean = String(text || '').replace(/^\uFEFF/, '');
    const lines = clean.split(/\r?\n/);
    const currentDir = filePath ? path.dirname(filePath) : sshDir;
    const baseDirs = [...new Set([sshDir, currentDir])];

    for (const rawLine of lines) {
      const parsed = tokenizeSshLine(rawLine);
      if (!parsed) continue;
      const { key, args } = parsed;

      if (key === 'include') {
        for (const pattern of args) {
          const files = expandIncludePattern(pattern, baseDirs, homeDir, fsImpl);
          for (const incFile of files) {
            const resolved = path.resolve(incFile);
            if (visited.has(resolved)) {
              warnings.push('检测到循环 Include，已跳过：' + resolved);
              continue;
            }
            visited.add(resolved);
            try {
              const incText = fsImpl.readFileSync(resolved, 'utf8');
              feedText(incText, resolved);
            } catch (error) {
              warnings.push('读取 Include 文件失败：' + resolved + '（' + (error.message || error) + '）');
            }
          }
        }
        continue;
      }

      if (key === 'host') {
        current = createBlock('host', args.filter(Boolean));
        blocks.push(current);
        continue;
      }

      if (key === 'match') {
        current = createBlock('match', args.filter(Boolean));
        blocks.push(current);
        continue;
      }

      // Match 块内的条件指令不纳入通用主机配置，避免污染上一个 Host 段。
      if (current.type === 'match') continue;

      const value = args.join(' ').trim();
      if (!value) continue;

      if (key === 'hostname') {
        if (!current.directives.hostName) current.directives.hostName = args[0];
      } else if (key === 'user') {
        if (!current.directives.user) current.directives.user = args[0];
      } else if (key === 'port') {
        const port = Number(args[0]);
        if (current.directives.port === null && Number.isInteger(port) && port >= 1 && port <= 65535) {
          current.directives.port = port;
        }
      } else if (key === 'identityfile') {
        current.directives.identityFiles.push(value);
      } else if (key === 'identityagent') {
        if (!current.directives.identityAgent) current.directives.identityAgent = value;
      } else if (key === 'proxyjump') {
        if (!current.directives.proxyJump) current.directives.proxyJump = value;
      }
    }
  };

  if (options.configPath) {
    visited.add(path.resolve(options.configPath));
  }
  feedText(content, options.configPath || path.join(sshDir, 'config'));

  // 从全部 Host 块提取具名主机（过滤通配符 * / ? / !）。
  const candidates = [];
  const seenAliases = new Set();

  for (const block of blocks) {
    if (block.type !== 'host') continue;
    const concrete = block.patterns.filter(p => p && !isWildcardPattern(p));
    if (!concrete.length) continue;

    // 同一 Host 段写了多个别名且指定固定 HostName（不含 %h）时合并为一条，避免导入重复服务器。
    const fixedHostName = block.directives.hostName && !block.directives.hostName.includes('%h');
    if (fixedHostName) {
      const primary = concrete[0];
      if (seenAliases.has(primary)) continue;
      for (const a of concrete) seenAliases.add(a);
      candidates.push({ primary, aliases: concrete });
    } else {
      for (const alias of concrete) {
        if (seenAliases.has(alias)) continue;
        seenAliases.add(alias);
        candidates.push({ primary: alias, aliases: [alias] });
      }
    }
  }

  const entries = candidates.map(({ primary, aliases }) => {
    let rawHostName = '';
    let user = '';
    let port = null;
    let proxyJump = '';
    let identityAgent = '';
    const rawIdentityFiles = [];

    // OpenSSH 采用「首次匹配优先」原则，按文件出现顺序合并所有匹配的 Host/全局块。
    for (const block of blocks) {
      if (block.type === 'match') continue;
      const matches = block.type === 'global' || matchesHostPatterns(primary, block.patterns);
      if (!matches) continue;
      const d = block.directives;
      if (!rawHostName && d.hostName) rawHostName = d.hostName;
      if (!user && d.user) user = d.user;
      if (port === null && d.port !== null) port = d.port;
      if (!proxyJump && d.proxyJump) proxyJump = d.proxyJump;
      if (!identityAgent && d.identityAgent) identityAgent = d.identityAgent;
      for (const idf of d.identityFiles) rawIdentityFiles.push(idf);
    }

    const host = rawHostName
      ? expandTokens(rawHostName, { homeDir, host: primary, alias: primary, user })
      : primary;
    const resolvedUser = user || defaultUser || '';
    const resolvedPort = port || 22;
    const normalizedJump = proxyJump && proxyJump.toLowerCase() !== 'none' ? proxyJump : '';
    const proxyJumpChain = normalizedJump
      ? normalizedJump.split(',').map(parseJumpHop).filter(Boolean)
      : [];

    const identityFiles = [];
    const seenKeys = new Set();
    for (const rawKey of rawIdentityFiles) {
      const expandedKey = expandTokens(rawKey, { homeDir, host, alias: primary, user: resolvedUser });
      const resolvedKey = path.isAbsolute(expandedKey) ? path.resolve(expandedKey) : path.resolve(sshDir, expandedKey);
      if (seenKeys.has(resolvedKey)) continue;
      seenKeys.add(resolvedKey);
      let exists = false;
      try {
        exists = fsImpl.statSync(resolvedKey).isFile();
      } catch {
        exists = false;
      }
      identityFiles.push({ raw: rawKey, path: resolvedKey, exists });
    }

    const chosenIdentity = identityFiles.find(k => k.exists) || identityFiles[0] || null;
    const hasAgent = !!(identityAgent && identityAgent.toLowerCase() !== 'none');
    const auth = chosenIdentity ? 'key' : (hasAgent ? 'agent' : 'password');

    return {
      name: primary,
      aliases,
      host,
      port: resolvedPort,
      username: resolvedUser,
      auth,
      privateKey: chosenIdentity ? chosenIdentity.path : '',
      identityFile: chosenIdentity ? chosenIdentity.path : '',
      identityFileExists: chosenIdentity ? chosenIdentity.exists : null,
      identityFiles,
      proxyJump: normalizedJump,
      proxyJumpChain,
      identityAgent: hasAgent ? identityAgent : '',
    };
  });

  return { entries, warnings };
}

function readSshConfig(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const configPath = options.configPath || path.join(homeDir, '.ssh', 'config');
  const fsImpl = options.fs || fs;
  let content = '';
  let exists = true;
  try {
    content = fsImpl.readFileSync(configPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { path: configPath, exists: false, entries: [], warnings: [] };
    }
    throw Error('读取 SSH 配置失败：' + (error.message || error));
  }
  const sshDir = options.sshDir || path.dirname(configPath);
  const parsed = parseSshConfig(content, { ...options, homeDir, sshDir, configPath, fs: fsImpl });
  return { path: configPath, exists, entries: parsed.entries, warnings: parsed.warnings };
}

function matchJumpTarget(hop, entries, profiles, selfName) {
  if (!hop || !hop.host) return { matchedEntryName: '', matchedProfileId: '', resolved: false };
  const target = hop.host.toLowerCase();
  const entryMatch = entries.find(e =>
    e.name !== selfName && (
      e.name.toLowerCase() === target
      || (Array.isArray(e.aliases) && e.aliases.some(a => a.toLowerCase() === target))
      || (e.host.toLowerCase() === target && (!hop.port || Number(e.port) === Number(hop.port)))
    )
  );
  const profileMatch = profiles.find(p =>
    String(p.name || '').trim().toLowerCase() === target
    || (String(p.host || '').trim().toLowerCase() === target && (!hop.port || Number(p.port || 22) === Number(hop.port)))
  );
  return {
    matchedEntryName: entryMatch ? entryMatch.name : '',
    matchedProfileId: profileMatch ? profileMatch.id : '',
    resolved: !!(entryMatch || profileMatch),
  };
}

function previewSshConfig({ configPath, profiles = [], homeDir, defaultUser, fs: fsImpl } = {}) {
  const result = readSshConfig({ configPath, homeDir, defaultUser, fs: fsImpl });
  const entries = result.entries.map(entry => {
    const nameLower = entry.name.toLowerCase();
    const hostLower = entry.host.toLowerCase();
    const portNum = Number(entry.port || 22);
    const sameName = profiles.find(p => String(p.name || '').trim().toLowerCase() === nameLower);
    const sameEndpoint = profiles.find(p =>
      String(p.host || '').trim().toLowerCase() === hostLower
      && Number(p.port || 22) === portNum
      && String(p.username || '').trim() === entry.username
    );

    let conflict = null;
    if (sameName || sameEndpoint) {
      const target = sameName || sameEndpoint;
      const type = sameName && sameEndpoint ? 'both' : sameName ? 'name' : 'endpoint';
      conflict = {
        type,
        existingId: target.id,
        existingName: target.name,
        sameNameId: sameName ? sameName.id : '',
        sameEndpointId: sameEndpoint ? sameEndpoint.id : '',
        endpoint: `${target.username}@${target.host}:${target.port}`,
      };
    }

    let proxyJumpInfo = null;
    if (entry.proxyJumpChain.length) {
      // ProxyJump j1,j2 表示先连 j1 再跳 j2，因此直接前置跳板机是链尾跳点。
      const immediate = entry.proxyJumpChain[entry.proxyJumpChain.length - 1];
      const matched = matchJumpTarget(immediate, result.entries, profiles, entry.name);
      proxyJumpInfo = {
        raw: entry.proxyJump,
        immediateTarget: immediate.host,
        hops: entry.proxyJumpChain,
        ...matched,
      };
    }

    return {
      ...entry,
      conflict,
      defaultAction: conflict ? 'skip' : 'import',
      proxyJumpInfo,
    };
  });

  return {
    path: result.path,
    exists: result.exists,
    entries,
    warnings: result.warnings,
  };
}

module.exports = {
  expandHome,
  parseJumpHop,
  parseSshConfig,
  readSshConfig,
  previewSshConfig,
};
