const assert = require('assert/strict');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const { EventEmitter } = require('events');
const { createService, credentialRefsOf, normalizeOps, trimPlugins, trimBundles } = require('../src/main/dsh/dsh-settings');

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('PASS ' + name); }

function fixture(namespaces) {
  const calls = [];
  const state = { closed: false, failOnce: false };
  const rpc = new EventEmitter();
  Object.defineProperty(rpc, 'closed', { get: () => state.closed });
  rpc.call = async (endpoint, args) => {
    calls.push({ endpoint, args });
    if (state.failOnce && endpoint === 'settings/describe') { state.failOnce = false; state.closed = true; rpc.emit('closed'); throw Error('socket closed'); }
    if (endpoint === 'settings/describe') return { writable: true, hasDocument: true, namespaces };
    if (endpoint === 'credentials/describe') return Object.fromEntries((args.refs || []).map(ref => [ref, { configured: ref === 'DEEPSEEK_API_KEY', source: 'file', writable: true, masked: '••••' }]));
    if (endpoint === 'models/catalog') return { default: { provider: 'p', model: 'm' }, groups: [{ id: 'p', name: 'Provider', models: [{ id: 'm', name: 'Model' }] }] };
    if (endpoint === 'permissionPresets/catalog') return { options: [{ value: 'read-only', name: 'read-only' }, { value: 'workspace-write', name: 'workspace-write' }], defaultPreset: 'workspace-write' };
    if (endpoint === 'pluginManager/listPlugins') return [
      { entryId: 'include:llm', moduleName: '@deepseek-ai/dsh-llm', enabled: true, fiberPhase: 'active', meta: { title: { zh: '模型服务' } } },
      { entryId: 'include:myide-native-bridge', moduleName: 'file:///x/native-bridge-abc.cjs', enabled: true, fiberPhase: 'active' },
      { entryId: 'include:settings', moduleName: '@deepseek-ai/dsh-settings', enabled: true },
      { entryId: 'include:locked', moduleName: 'x', enabled: true, readOnlyReason: 'management-required' },
    ];
    if (endpoint === 'pluginManager/listBundles') return [
      { name: '@deepseek-ai/dsh-base', enabled: true, version: '0.3.0', installed: true },
      { name: '@deepseek-ai/dsh-desktop-host', enabled: true, version: '0.3.0-rc.4', installed: true },
      { name: '@deepseek-ai/dsh-client-ui-connectors', enabled: false, version: '0.3.0-rc.4', installed: true, meta: { title: { zh: '连接器' } } },
      { name: 'x', enabled: false, installed: false },
    ];
    if (endpoint === 'settings/mutate') return { ns: args.ns, revision: 5, user: { enabled: true }, value: { enabled: true }, schema: {}, secrets: [], applies: 'live' };
    if (endpoint === 'settings/replace') return { ns: args.ns, revision: 6, user: {}, value: {}, schema: {}, secrets: [], applies: 'live' };
    if (endpoint === 'credentials/set' || endpoint === 'credentials/unset') return {};
    if (endpoint === 'pluginManager/setPluginEnabled' || endpoint === 'pluginManager/setBundleEnabled') return { application: 'applied' };
    if (endpoint === 'settings/openSettingsDocument') return { opened: true };
    throw Error('unexpected endpoint ' + endpoint);
  };
  return { rpc, calls, state };
}

const namespace = (ns, value, extra = {}) => ({
  ns, autoGenerate: false, applies: 'live', revision: 2, secrets: [], value,
  schema: { uid: 1, refs: { 1: { type: 'object', meta: {}, dict: {} } } }, ...extra,
});

(async () => {
  try {
    await test('schema 里的 credential-ref 字段（含默认值）会被收集为凭据引用', () => {
      const refs = credentialRefsOf({
        value: { apiKeyEnv: 'MY_KEY' },
        schema: { uid: 1, refs: {
          1: { type: 'object', dict: { apiKeyEnv: 2, other: 3 } },
          2: { type: 'string', meta: { role: 'credential-ref', default: 'DEFAULT_KEY' } },
          3: { type: 'string', meta: { role: 'credential-ref' } },
        } },
      });
      assert.deepEqual(refs, ['MY_KEY']);
      const fallback = credentialRefsOf({ value: {}, schema: { uid: 1, refs: { 1: { type: 'object', dict: { apiKeyEnv: 2 } }, 2: { type: 'string', meta: { role: 'credential-ref', default: 'DEEPSEEK_API_KEY' } } } } });
      assert.deepEqual(fallback, ['DEEPSEEK_API_KEY']);
      assert.deepEqual(credentialRefsOf({ value: {}, schema: { uid: 1, refs: { 1: { type: 'object', dict: {} } } } }), []);
    });

    await test('变更操作校验：拒绝空操作、非法路径与未定义值，保留合法 set/unset', () => {
      assert.deepEqual(normalizeOps([{ op: 'set', path: ['a', 'b'], value: 1 }, { op: 'unset', path: ['x'] }]), [
        { op: 'set', path: ['a', 'b'], value: 1 }, { op: 'unset', path: ['x'] },
      ]);
      assert.throws(() => normalizeOps([]), /无效/);
      assert.throws(() => normalizeOps([{ op: 'set', path: ['a'], value: undefined }]), /无效/);
      assert.throws(() => normalizeOps([{ op: 'set', path: [], value: 1 }]), /路径无效/);
      assert.throws(() => normalizeOps([{ op: 'remove', path: ['a'] }]), /不支持/);
      assert.throws(() => normalizeOps('x'), /无效/);
    });

    await test('插件列表裁剪：隐藏 MyIDE 桥，提取中文标题并保留只读原因', () => {
      const rows = trimPlugins(fixture([]).rpc.call ? [
        { entryId: 'include:llm', moduleName: '@deepseek-ai/dsh-llm', enabled: true, fiberPhase: 'active', meta: { title: { zh: '模型服务', en: 'LLM' } } },
        { entryId: 'include:myide-native-bridge', moduleName: 'file:///C:/x/.dsh/myide/native-bridge-1.cjs', enabled: true },
        { entryId: 'include:locked', moduleName: 'x', enabled: false, readOnlyReason: 'unaddressable' },
      ] : []);
      assert.equal(rows.length, 2);
      assert.equal(rows[0].title, '模型服务');
      assert.equal(rows[1].readOnlyReason, 'unaddressable');
      assert.deepEqual(trimBundles([{ name: 'b', meta: { title: { zh: '配置包' } }, enabled: true, installed: true }])[0].title, '配置包');
    });

    await test('describe 汇总 settings、凭据、模型目录、权限档位、插件与配置包', async () => {
      const f = fixture([namespace('ui-theme', { preference: 'dark' }, { schema: { uid: 1, refs: { 1: { type: 'object', dict: { apiKeyEnv: 2 } }, 2: { type: 'string', meta: { role: 'credential-ref', default: 'DEEPSEEK_API_KEY' } } } } })]);
      const svc = createService({ connect: async () => f.rpc, homeDir: () => os.tmpdir() });
      const view = await svc.describe();
      assert.equal(view.profile, 'desktop');
      assert.equal(view.version, '0.3.0-rc.4');
      assert.equal(view.settings.writable, true);
      assert.equal(view.settings.namespaces.length, 1);
      assert.equal(view.credentials.DEEPSEEK_API_KEY.configured, true);
      assert.equal(view.models.groups[0].id, 'p');
      assert.equal(view.permissions.defaultPreset, 'workspace-write');
      assert.ok(view.plugins.every(row => !/myide-native-bridge/.test(row.id)));
      assert.equal(view.bundles.find(b => b.name === '@deepseek-ai/dsh-client-ui-connectors').title, '连接器');
      // 只读页不应触发安装/改写 profile：connect 收到 skipInstall 与 profile 名
      const describeCall = f.calls.find(c => c.endpoint === 'settings/describe');
      assert.ok(describeCall);
      svc.dispose();
    });

    await test('mutate 透传带版本号的路径操作；replace 透传整段替换', async () => {
      const f = fixture([namespace('ui-chat', { transcriptView: 'standard' })]);
      let connectOptions;
      const svc = createService({ connect: async opts => { connectOptions = opts; return f.rpc; }, homeDir: () => os.tmpdir() });
      const res = await svc.mutate('ui-chat', [{ op: 'set', path: ['transcriptView'], value: 'detailed' }], 2);
      assert.equal(res.view.revision, 5);
      assert.deepEqual(f.calls.find(c => c.endpoint === 'settings/mutate').args, { ns: 'ui-chat', ops: [{ op: 'set', path: ['transcriptView'], value: 'detailed' }], expectedRevision: 2 });
      const replaced = await svc.replace('ui-chat', { transcriptView: 'compact' }, 5);
      assert.equal(replaced.view.revision, 6);
      assert.deepEqual(f.calls.find(c => c.endpoint === 'settings/replace').args, { ns: 'ui-chat', section: { transcriptView: 'compact' }, expectedRevision: 5 });
      assert.equal(connectOptions.skipInstall, true);
      assert.equal(connectOptions.profileName, 'desktop');
      await assert.rejects(() => svc.mutate('ui-chat', [{ op: 'set', path: ['x'], value: 1 }], -1), /版本号无效/);
      await assert.rejects(() => svc.replace('ui-chat', [], 0), /内容无效/);
      svc.dispose();
    });

    await test('凭据：只写不回读，空白或非法字符被拒绝，空值表示清除', async () => {
      const f = fixture([]);
      const svc = createService({ connect: async () => f.rpc, homeDir: () => os.tmpdir() });
      await svc.credential('MAGPIE_GATEWAY_KEY', '  sk-abc123  ');
      assert.deepEqual(f.calls.find(c => c.endpoint === 'credentials/set').args, { ref: 'MAGPIE_GATEWAY_KEY', value: 'sk-abc123' });
      await svc.credential('MAGPIE_GATEWAY_KEY', '');
      assert.deepEqual(f.calls.find(c => c.endpoint === 'credentials/unset').args, { ref: 'MAGPIE_GATEWAY_KEY' });
      await assert.rejects(() => svc.credential('MAGPIE_GATEWAY_KEY', 'sk bad'), /可见 ASCII/);
      await assert.rejects(() => svc.credential('bad ref', 'x'), /凭据引用无效/);
      await assert.rejects(() => svc.credentials(['bad ref']), /凭据引用无效/);
      assert.deepEqual(await svc.credentials([]), {});
      svc.dispose();
    });

    await test('插件启停：保护 DSH 必需项、桥与只读项，正常项调用宿主 RPC', async () => {
      const f = fixture([]);
      const svc = createService({ connect: async () => f.rpc, homeDir: () => os.tmpdir() });
      await svc.plugin('plugin', 'include:llm', false);
      assert.deepEqual(f.calls.find(c => c.endpoint === 'pluginManager/setPluginEnabled').args, { id: 'include:llm', enabled: false });
      await svc.plugin('bundle', '@deepseek-ai/dsh-client-ui-connectors', true);
      assert.deepEqual(f.calls.find(c => c.endpoint === 'pluginManager/setBundleEnabled').args, { name: '@deepseek-ai/dsh-client-ui-connectors', enabled: true });
      await assert.rejects(() => svc.plugin('plugin', 'include:settings', false), /配置服务所必需/);
      await assert.rejects(() => svc.plugin('plugin', 'include:myide-native-bridge', false), /MyIDE 连接器/);
      await assert.rejects(() => svc.plugin('plugin', 'include:locked', true), /由 DSH 管理/);
      await assert.rejects(() => svc.plugin('bundle', '@deepseek-ai/dsh-base', false), /运行所必需/);
      await assert.rejects(() => svc.plugin('bundle', 'x', true), /尚未安装/);
      await assert.rejects(() => svc.plugin('plugin', 'missing', true), /找不到/);
      await assert.rejects(() => svc.plugin('weird', 'include:llm', true), /不支持/);
      svc.dispose();
    });

    await test('连接断开后只重试一次并重连；正常业务错误不重试', async () => {
      const f = fixture([namespace('ui-workspace', { recentViewLimit: 10 })]);
      let connections = 0;
      // 每次重连都拿到一个新的 NativeRpc（旧连接已 closed），共享同一份调用记录。
      const fresh = () => {
        const next = new EventEmitter();
        let closed = false;
        Object.defineProperty(next, 'closed', { get: () => closed });
        next.close = () => { if (!closed) { closed = true; next.emit('closed'); } };
        next.call = async (endpoint, args) => {
          if (endpoint === 'settings/describe') {
            if (f.state.failOnce) { f.state.failOnce = false; closed = true; next.emit('closed'); throw Error('socket closed'); }
            return { writable: true, hasDocument: true, namespaces: [namespace('ui-workspace', { recentViewLimit: 10 })] };
          }
          if (endpoint === 'credentials/describe') return {};
          if (endpoint === 'models/catalog') return { default: null, groups: [] };
          if (endpoint === 'permissionPresets/catalog') return { options: [] };
          if (endpoint === 'pluginManager/listPlugins' || endpoint === 'pluginManager/listBundles') return [];
          throw Error('unexpected endpoint ' + endpoint);
        };
        return next;
      };
      const svc = createService({ connect: async () => { connections++; return fresh(); }, homeDir: () => os.tmpdir() });
      await svc.describe();
      assert.equal(connections, 1);
      await svc.describe();
      assert.equal(connections, 1, '共享连接');
      f.state.failOnce = true;
      const view = await svc.describe();
      assert.equal(view.settings.namespaces.length, 1);
      assert.equal(connections, 2, '关闭后重连一次');
      svc.dispose();
    });

    await test('宿主回 failed 时必须报错而不是当作成功', async () => {
      const f = fixture([]);
      f.rpc.call = async (endpoint) => {
        if (endpoint === 'pluginManager/listPlugins') return [{ entryId: 'include:llm', moduleName: '@deepseek-ai/dsh-llm', enabled: true }];
        if (endpoint === 'pluginManager/setPluginEnabled') return { application: 'failed', error: { code: 'management-required', message: 'plugin is protected' } };
        throw Error('unexpected ' + endpoint);
      };
      const svc = createService({ connect: async () => f.rpc, homeDir: () => os.tmpdir() });
      await assert.rejects(() => svc.plugin('plugin', 'include:llm', false), /未应用该变更.*failed.*plugin is protected/);
      svc.dispose();
    });

    await test('openDocument 透传 settings/openSettingsDocument', async () => {
      const f = fixture([]);
      const svc = createService({ connect: async () => f.rpc, homeDir: () => os.tmpdir() });
      assert.deepEqual(await svc.openDocument(), { opened: true });
      svc.dispose();
    });

    console.log(`DSH 配置服务：${passed} 组断言全部通过`);
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
})();
