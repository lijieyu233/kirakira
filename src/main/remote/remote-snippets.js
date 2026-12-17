// remote-snippets.js —— 远程终端快捷命令片段库持久化服务
// 存储在 ~/.myide/remote-snippets.json（原子 0o600 写入 + SHA-256 乐观锁），绝不存储凭据秘密。
const fs = require('fs');
const path = require('path');
const os = require('os');
const { randomUUID, createHash } = require('crypto');

const ALLOWED_SCOPES = new Set(['global', 'profile']);
const DEFAULT_CATEGORY = '常用';
const MAX_COMMAND_BYTES = 16384;

const message = error => String(error?.message || error || '操作失败');

/**
 * 构造发送给远程终端的安全命令文本。
 * 默认（autoRun !== true）绝不附带 \r 或 \n，仅填入命令行等待用户手动核对回车；
 * 仅当显式勾选 autoRun === true 时才附带 \r 直接执行。
 */
function buildSnippetInputPayload(snippet) {
  const raw = String(snippet?.command ?? '');
  if (snippet?.autoRun === true) {
    return raw.replace(/\r?\n/g, '\r').replace(/\r+$/g, '') + '\r';
  }
  return raw.replace(/[\r\n]+$/g, '').replace(/[\r\n]+/g, ' ');
}

/**
 * 严格白名单规范化单个命令片段，只保留非秘密业务字段。
 */
function normalizeSnippet(input, fallbackId) {
  if (!input || typeof input !== 'object') throw Error('片段数据格式无效');
  const title = String(input.title ?? '').replace(/[\r\n\0]+/g, ' ').trim();
  if (!title) throw Error('请填写片段名称');
  if (title.length > 120) throw Error('片段名称不能超过 120 个字符');

  const command = String(input.command ?? '');
  if (command.includes('\0')) throw Error('片段命令不能包含空字符');
  if (!command.trim()) throw Error('请填写片段命令内容');
  if (Buffer.byteLength(command, 'utf8') > MAX_COMMAND_BYTES) throw Error('片段命令长度不能超过 16KB');

  const category = String(input.category ?? '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, 40) || DEFAULT_CATEGORY;
  const scope = input.scope === undefined || input.scope === '' ? 'global' : String(input.scope);
  if (!ALLOWED_SCOPES.has(scope)) throw Error('片段归属范围无效');

  const profileId = scope === 'profile' ? String(input.profileId ?? '').trim() : '';
  if (scope === 'profile' && !profileId) throw Error('当前服务器专属片段必须指定服务器');

  const idRaw = String(fallbackId || input.id || '').trim();
  const id = idRaw || randomUUID();
  const autoRun = input.autoRun === true;

  return { id, title, command, category, scope, profileId, autoRun };
}

function createSnippetStore({ file } = {}) {
  const targetFile = file || path.join(os.homedir(), '.myide', 'remote-snippets.json');

  const read = () => {
    try {
      const value = JSON.parse(fs.readFileSync(targetFile, 'utf8'));
      if (!value || typeof value !== 'object' || !Array.isArray(value.snippets)) throw Error('结构无效');
      // 读入时也做字段白名单投影，防止外部手工改写混入冗余/敏感字段。
      const snippets = value.snippets.map(item => normalizeSnippet(item, item?.id));
      return { snippets };
    } catch (error) {
      if (error.code === 'ENOENT') return { snippets: [] };
      throw Error('命令片段配置读取失败：' + message(error));
    }
  };

  const write = config => {
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    const temporary = targetFile + '.' + randomUUID() + '.tmp';
    const payload = {
      snippets: config.snippets.map(item => normalizeSnippet(item, item.id)),
    };
    try {
      fs.writeFileSync(temporary, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
      try { fs.chmodSync(temporary, 0o600); } catch {}
      fs.renameSync(temporary, targetFile);
    } finally {
      try { fs.unlinkSync(temporary); } catch {}
    }
  };

  const version = config => createHash('sha256').update(JSON.stringify(config.snippets)).digest('hex');

  const load = (filter = null) => {
    const config = read();
    const ver = version(config);
    let snippets = config.snippets;
    if (filter && typeof filter === 'object') {
      const scope = filter.scope || '';
      const profileId = String(filter.profileId || '').trim();
      if (scope === 'global') snippets = snippets.filter(s => s.scope === 'global');
      else if (scope === 'profile') snippets = snippets.filter(s => s.scope === 'profile' && s.profileId === profileId);
      else if (profileId) snippets = snippets.filter(s => s.scope === 'global' || (s.scope === 'profile' && s.profileId === profileId));
    }
    return { snippets, version: ver };
  };

  function save(input, expectedVersion) {
    const config = read();
    if (expectedVersion !== version(config)) throw Error('片段配置已变化，请刷新后重试');
    const existing = input?.id ? config.snippets.find(s => s.id === input.id) : null;
    const snippet = normalizeSnippet(input, existing?.id || undefined);
    config.snippets = existing
      ? config.snippets.map(s => (s.id === snippet.id ? snippet : s))
      : [...config.snippets, snippet];
    write(config);
    const next = load();
    return { ...next, saved: snippet };
  }

  function remove(id, expectedVersion) {
    const config = read();
    if (expectedVersion !== version(config)) throw Error('片段配置已变化，请刷新后重试');
    const targetId = String(id || '').trim();
    if (!targetId) throw Error('缺少片段标识');
    if (!config.snippets.some(s => s.id === targetId)) throw Error('命令片段不存在或已删除');
    config.snippets = config.snippets.filter(s => s.id !== targetId);
    write(config);
    return load();
  }

  return { file: targetFile, load, save, remove };
}

module.exports = { createSnippetStore, normalizeSnippet, buildSnippetInputPayload };
