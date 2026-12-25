'use strict';

// DSH 桌面端配置：直接读写本机 DeepSeek Harness 宿主的 settings 文档（与 DSH 原生「设置 / 插件」页同源）。
//
// 为什么走宿主 RPC 而不是改 cordis.patch.yml：
//   ① 宿主运行期持有权威的 value/base/user/revision 与 schema；直接改文件既拿不到继承默认值，
//      也会和 DSH 自己的写入互相覆盖。② revision 乐观锁让「DSH 里刚改过」的并发冲突显式暴露，
//      不会静默覆盖用户的修改。③ 凭据（API Key）只允许写、不回读，必须走 credentials 命名空间。
// 只读/写配置不会新装连接器（skipInstall: true）：桌面桥由 AI 助手原生连接负责安装，
// 这里仅在用户打开 DSH 配置页时按需连上现有桥并复用其发现文件与鉴权 Cookie。
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const { connectNative } = require('./dsh-native');

const CREDENTIAL_REF = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PROTECTED_MODULES = new Set([
  '@deepseek-ai/dsh-settings',
  '@deepseek-ai/dsh-api-settings-controller',
  '@deepseek-ai/dsh-config-editor',
  '@deepseek-ai/dsh-plugin-manager',
]);
const PROTECTED_BUNDLES = new Set([
  '@deepseek-ai/dsh-base',
  '@deepseek-ai/dsh-web-app',
  '@deepseek-ai/dsh-desktop-host',
]);

function localized(value, fallback) {
  if (typeof value === 'string' && value) return value;
  if (value && typeof value === 'object') {
    for (const key of ['zh', 'zh-CN', 'en']) if (typeof value[key] === 'string' && value[key]) return value[key];
    for (const candidate of Object.values(value)) if (typeof candidate === 'string' && candidate) return candidate;
  }
  return fallback || '';
}

// schema 中 role=credential-ref 的字段值就是凭据引用名；未填写时用 schema 默认值（如 DEEPSEEK_API_KEY）。
function credentialRefsOf(namespace) {
  const refs = new Set();
  const schema = namespace?.schema;
  const table = schema?.refs || {};
  const walk = (id, value) => {
    const node = table[id];
    if (!node) return;
    if (node.meta?.role === 'credential-ref') {
      const candidate = typeof value === 'string' && value.trim() ? value.trim() : node.meta?.default;
      if (typeof candidate === 'string' && CREDENTIAL_REF.test(candidate)) refs.add(candidate);
      return;
    }
    if (node.type === 'object' && node.dict) {
      for (const [key, child] of Object.entries(node.dict)) {
        walk(child, value && typeof value === 'object' ? value[key] : undefined);
      }
    }
  };
  walk(schema?.uid, namespace?.value);
  // 动态键的对象（如 llm-pi-ai.providers 里每个服务商的 apiKeyEnv）不在静态 dict 里，
  // 再按值递归找 apiKeyEnv / *ApiKeyEnv 字符串，才能把 Magpie 这类自定义服务商的 Key 也列出来。
  const scanValue = (value, depth) => {
    if (!value || typeof value !== 'object' || depth > 12) return;
    for (const [key, child] of Object.entries(value)) {
      if (/^(?:apiKeyEnv|[a-z]+ApiKeyEnv)$/.test(key) && typeof child === 'string' && CREDENTIAL_REF.test(child.trim())) refs.add(child.trim());
      else scanValue(child, depth + 1);
    }
  };
  scanValue(namespace?.value, 0);
  return [...refs];
}

function trimPlugins(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter(row => row && typeof row.entryId === 'string')
    // 自己的桥不放进启停列表：关掉它 MyIDE 就再也连不上 DSH，只能去改配置文件才能恢复。
    .filter(row => !/myide-native-bridge/i.test(row.entryId) && !/myide[\\/].*native-bridge/i.test(String(row.moduleName || '')))
    .map(row => ({
      id: row.entryId,
      moduleName: String(row.moduleName || ''),
      title: localized(row.meta?.title, row.moduleName || row.entryId),
      description: localized(row.meta?.description, ''),
      enabled: row.enabled === true,
      phase: row.fiberPhase || null,
      readOnlyReason: row.readOnlyReason || null,
    }));
}

function trimBundles(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter(row => row && typeof row.name === 'string')
    .map(row => ({
      name: row.name,
      title: localized(row.meta?.title, row.name),
      description: localized(row.meta?.description, ''),
      version: row.version || '',
      enabled: row.enabled === true,
      installed: row.installed !== false,
      official: row.official === true,
      removable: row.removable === true,
      readOnlyReason: row.readOnlyReason || null,
      rows: Array.isArray(row.rows) ? row.rows.length : 0,
    }));
}

function normalizeOps(ops) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 1000) throw Error('配置变更内容无效');
  const normalized = ops.map(op => {
    if (!op || typeof op !== 'object' || Array.isArray(op)) throw Error('配置变更项无效');
    if (!Array.isArray(op.path) || !op.path.length || op.path.length > 16
      || op.path.some(seg => typeof seg !== 'string' || !seg || seg.length > 200)) throw Error('配置路径无效');
    if (op.op === 'unset') return { op: 'unset', path: [...op.path] };
    if (op.op !== 'set') throw Error('不支持的配置操作');
    if (op.value === undefined) throw Error('配置值无效');
    return { op: 'set', path: [...op.path], value: op.value };
  });
  if (Buffer.byteLength(JSON.stringify(normalized), 'utf8') > 2 * 1024 * 1024) throw Error('配置变更内容过大');
  return normalized;
}

function assertRevision(value) {
  if (value === undefined || value === null) return undefined;
  if (!Number.isSafeInteger(value) || value < 0) throw Error('配置版本号无效');
  return value;
}

function createService(options = {}) {
  const home = () => path.resolve(options.homeDir?.() || process.env.DSH_HOME || path.join(os.homedir(), '.dsh'));
  const profileName = options.profileName || 'desktop';
  const connect = options.connect || connectNative;
  let connection = null;
  let connecting = null;

  function close() {
    const own = connection;
    connection = null;
    connecting = null;
    try { own?.rpc?.close(); } catch { /* 已断开的连接无需再处理 */ }
  }

  async function connectOnce() {
    if (connection && !connection.rpc.closed) return connection;
    if (!connecting) {
      connecting = (async () => {
        const rpc = await connect({
          home: home(),
          skipInstall: true,
          profileName,
          discoveryFile: options.discoveryFile?.(),
          waitMs: options.waitMs ?? 8000,
          notRunningCode: 'DSH_NOT_RUNNING',
          notRunningMessage: '未连接到 DSH 桌面端。请先打开 DeepSeek Harness 桌面程序，再点击「刷新」。',
        });
        const own = { rpc };
        connection = own;
        rpc.on('closed', () => { if (connection === own) connection = null; });
        return own;
      })().finally(() => { connecting = null; });
    }
    return connecting;
  }

  // 连接可能因宿主重启而失效：只重连一次，且只在 RPC 已关闭时重试，避免把业务拒绝误判成掉线。
  async function call(endpoint, args = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const own = await connectOnce();
      try {
        return await own.rpc.call(endpoint, args);
      } catch (error) {
        if (attempt === 0 && own.rpc.closed) continue;
        throw error;
      }
    }
    throw Error('DSH 连接已断开，请重试');
  }

  async function describe() {
    const settings = await call('settings/describe', {});
    const namespaces = Array.isArray(settings?.namespaces) ? settings.namespaces : [];
    const refs = [...new Set(namespaces.flatMap(credentialRefsOf))];
    const settle = promise => promise.catch(() => null);
    const [credentials, models, permissions, pluginRows, bundleRows] = await Promise.all([
      refs.length ? settle(call('credentials/describe', { refs })) : Promise.resolve({}),
      settle(call('models/catalog', {})),
      settle(call('permissionPresets/catalog', {})),
      settle(call('pluginManager/listPlugins', {})),
      settle(call('pluginManager/listBundles', {})),
    ]);
    const bundles = trimBundles(bundleRows);
    const host = bundles.find(bundle => bundle.name === '@deepseek-ai/dsh-desktop-host');
    const permissionOptions = Array.isArray(permissions?.options)
      ? permissions.options.filter(item => item && typeof item.value === 'string').map(item => ({ value: item.value, name: String(item.name || item.value) }))
      : [];
    return {
      profile: profileName,
      version: host?.version || '',
      settings: { writable: settings?.writable === true, hasDocument: settings?.hasDocument === true, namespaces },
      credentials: credentials && typeof credentials === 'object' ? credentials : {},
      credentialRefs: refs,
      models: models && Array.isArray(models.groups) ? models : null,
      permissions: permissionOptions.length ? { options: permissionOptions, defaultPreset: permissions?.defaultPreset || null } : null,
      plugins: trimPlugins(pluginRows),
      bundles,
    };
  }

  async function mutate(ns, ops, expectedRevision) {
    if (typeof ns !== 'string' || !ns || ns.length > 200) throw Error('配置分组无效');
    const normalized = normalizeOps(ops);
    const revision = assertRevision(expectedRevision);
    const view = await call('settings/mutate', { ns, ops: normalized, ...(revision === undefined ? {} : { expectedRevision: revision }) });
    return { view };
  }

  async function replace(ns, section, expectedRevision) {
    if (typeof ns !== 'string' || !ns || ns.length > 200) throw Error('配置分组无效');
    if (!section || typeof section !== 'object' || Array.isArray(section)) throw Error('配置分组内容无效');
    const revision = assertRevision(expectedRevision);
    const view = await call('settings/replace', { ns, section, ...(revision === undefined ? {} : { expectedRevision: revision }) });
    return { view };
  }

  async function credentials(refs) {
    if (!Array.isArray(refs) || refs.length > 64 || refs.some(ref => typeof ref !== 'string' || !CREDENTIAL_REF.test(ref))) throw Error('凭据引用无效');
    if (!refs.length) return {};
    return await call('credentials/describe', { refs });
  }

  async function credential(ref, value) {
    if (typeof ref !== 'string' || !CREDENTIAL_REF.test(ref)) throw Error('凭据引用无效');
    if (value === undefined || value === null || value === '') {
      await call('credentials/unset', { ref });
      return { configured: false };
    }
    if (typeof value !== 'string' || value.length > 8192) throw Error('凭据内容无效');
    const secret = value.trim();
    if (!secret || !/^[\x21-\x7E]+$/.test(secret)) throw Error('API Key 只能包含可见 ASCII 字符（不含空格）');
    await call('credentials/set', { ref, value: secret });
    return { configured: true };
  }

  async function plugin(kind, id, enabled) {
    if (typeof id !== 'string' || !id || id.length > 300) throw Error('插件标识无效');
    const want = enabled === true;
    if (kind === 'bundle') {
      if (PROTECTED_BUNDLES.has(id)) throw Error('该配置包是 DSH 桌面运行所必需，不能在 MyIDE 中停用');
      const rows = await call('pluginManager/listBundles', {});
      const row = Array.isArray(rows) ? rows.find(item => item?.name === id) : null;
      if (!row) throw Error('找不到该配置包');
      if (row.readOnlyReason) throw Error('该配置包由 DSH 管理，不能在此启停');
      if (!row.installed && want) throw Error('该配置包尚未安装');
      const result = await call('pluginManager/setBundleEnabled', { name: id, enabled: want });
      return { result: assertApplied(result) };
    }
    if (kind !== 'plugin') throw Error('不支持的插件操作');
    const rows = await call('pluginManager/listPlugins', {});
    const row = Array.isArray(rows) ? rows.find(item => item?.entryId === id) : null;
    if (!row) throw Error('找不到该插件');
    if (row.readOnlyReason) throw Error('该插件由 DSH 管理，不能在此启停');
    if (/myide-native-bridge/i.test(row.entryId) || /myide[\\/].*native-bridge/i.test(String(row.moduleName || ''))) {
      throw Error('MyIDE 连接器由 MyIDE 自动维护，不能在此停用');
    }
    if (PROTECTED_MODULES.has(row.moduleName)) throw Error('该插件是 DSH 配置服务所必需，不能在此停用');
    const result = await call('pluginManager/setPluginEnabled', { id, enabled: want });
    return { result: assertApplied(result) };
  }

  async function openDocument() {
    const result = await call('settings/openSettingsDocument', {});
    return { opened: result?.opened === true };
  }

  function dispose() { close(); }

  return { describe, mutate, replace, credentials, credential, plugin, openDocument, dispose };
}

// 宿主可能回 applied（已生效）或 failed（拒绝/重启失败）。只认 applied，不能把拒绝当成功。
function assertApplied(result) {
  if (!result || typeof result !== 'object' || result.application === 'applied') return result || {};
  const detail = result.error?.message || result.error?.diagnostic || result.restartReason || result.error?.code;
  throw Error('DSH 未应用该变更' + (result.application ? '（' + result.application + '）' : '') + (detail ? '：' + detail : ''));
}

module.exports = { createService, credentialRefsOf, normalizeOps, trimPlugins, trimBundles, assertApplied };
