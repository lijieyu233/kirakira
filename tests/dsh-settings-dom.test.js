const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname, '../renderer/dsh-settings.js'), 'utf8');
const settingsSource = fs.readFileSync(path.join(__dirname, '../renderer/settings.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
// jsdom 的 window 有自己的 Object 原型：跨 realm 对象要先转成本 realm 普通值再 deepEqual。
const plain = value => JSON.parse(JSON.stringify(value));

// 与 DSH 宿主 settings/describe 的真实形状一致的最小夹具：包含 enum、number、boolean、string、json、secret 与凭据引用。
function describeFixture() {
  const ns = (id, value, base, user, revision, schema, extra = {}) => ({
    ns: id, autoGenerate: false, applies: 'live', value, base, user, revision,
    schema, secrets: [], ...extra,
  });
  const obj = (dict, extraRefs = {}) => ({ uid: 1, refs: { ...extraRefs, 1: { type: 'object', meta: {}, dict } } });
  const refs = {
    2: { type: 'boolean', meta: { default: true } },
    3: { type: 'union', meta: {}, list: [31, 32, 33] },
    31: { type: 'const', meta: {}, value: 'light' },
    32: { type: 'const', meta: {}, value: 'dark' },
    33: { type: 'const', meta: {}, value: 'system' },
    4: { type: 'number', meta: { step: 1, min: 10, max: 22, default: 14 } },
    5: { type: 'string', meta: { default: '' } },
    6: { type: 'string', meta: { role: 'secret' } },
    7: { type: 'string', meta: { role: 'credential-ref', default: 'DEEPSEEK_API_KEY' } },
    8: { type: 'object', meta: {}, dict: { a: 4 } },
  };
  return {
    ok: true,
    profile: 'desktop',
    version: '0.3.0-rc.4',
    settings: {
      writable: true, hasDocument: true,
      namespaces: [
        ns('ui-theme', { preference: 'dark', fontSize: 14, codeFontSize: 11, terminalFontSize: 13, textFontFamily: '', codeFontFamily: '', terminalFontFamily: '' },
          { preference: 'system', fontSize: 14, codeFontSize: 11, terminalFontSize: 13, textFontFamily: '', codeFontFamily: '', terminalFontFamily: '' },
          { preference: 'dark' }, 4,
          obj({ preference: 3, fontSize: 4, codeFontSize: 4, terminalFontSize: 4, textFontFamily: 5, codeFontFamily: 5, terminalFontFamily: 5 }, refs)),
        ns('ui-chat', { transcriptView: 'standard', performanceUsage: 'compact' }, { transcriptView: 'standard', performanceUsage: 'detailed' }, { performanceUsage: 'compact' }, 1,
          { uid: 1, refs: {
            1: { type: 'object', dict: { transcriptView: 3, performanceUsage: 3 } },
            3: { type: 'union', list: [31, 32, 33, 34] },
            31: { type: 'const', value: 'compact' }, 32: { type: 'const', value: 'standard' }, 33: { type: 'const', value: 'detailed' }, 34: { type: 'const', value: 'verbose' },
          } }),
        ns('llm-pi-ai', { providers: { magpie: { baseURL: 'http://127.0.0.1:3425/v1' } } }, { providers: {} }, { providers: { magpie: {} } }, 0,
          { uid: 1, refs: { 1: { type: 'object', dict: { providers: 2 } }, 2: { type: 'object', meta: {}, dict: {} } } }),
        ns('web-search-deepseek', { apiKeyEnv: 'DEEPSEEK_API_KEY', model: 'deepseek-v4-flash' }, { apiKeyEnv: 'DEEPSEEK_API_KEY', model: 'deepseek-v4-flash' }, {}, 0,
          obj({ apiKey: 6, apiKeyEnv: 7, model: 5 }, refs), { secrets: [{ path: ['apiKey'], set: false }] }),
        ns('permission', { defaultPreset: 'workspace-write' }, {}, {}, 0, obj({ defaultPreset: 5 }, refs)),
        ns('ui-workspace', { recentViewLimit: 10 }, { recentViewLimit: 10 }, {}, 2, obj({ recentViewLimit: 4 }, refs)),
        ns('some-future-ns', { futureFlag: true, futureText: 'hello' }, { futureFlag: true, futureText: 'hello' }, {}, 0, obj({ futureFlag: 2, futureText: 5 }, refs)),
      ],
    },
    credentials: { DEEPSEEK_API_KEY: { configured: true, source: 'env', writable: true } },
    credentialRefs: ['DEEPSEEK_API_KEY'],
    models: { default: { provider: 'p', model: 'm' }, groups: [{ id: 'p', name: 'Provider', models: [{ id: 'm', name: 'Model' }] }] },
    permissions: { options: [{ value: 'read-only', name: 'read-only' }, { value: 'workspace-write', name: 'workspace-write' }], defaultPreset: 'workspace-write' },
    plugins: [
      { id: 'include:llm', moduleName: '@deepseek-ai/dsh-llm', title: '模型服务', description: 'LLM', enabled: true, phase: 'active', readOnlyReason: null },
      { id: 'include:locked', moduleName: 'x', title: '受管插件', description: '', enabled: true, phase: 'active', readOnlyReason: 'management-required' },
      { id: 'include:bash', moduleName: '@deepseek-ai/dsh-bash', title: 'Bash 工具', description: '', enabled: false, phase: null, readOnlyReason: null },
    ],
    bundles: [
      { name: '@deepseek-ai/dsh-base', title: 'base', description: '', version: '0.3.0', enabled: true, installed: true, official: true, removable: false, readOnlyReason: null, rows: 104 },
      { name: '@deepseek-ai/dsh-client-ui-connectors', title: '连接器', description: '', version: '0.3.0', enabled: false, installed: true, official: true, removable: false, readOnlyReason: null, rows: 2 },
    ],
  };
}

async function boot(options = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="set-box"><h2 id="set-title"></h2><div id="set-scroll"><div id="set-list"></div></div></div><button id="set-reset-all"></button></body></html>', { url: 'https://dsh-settings.invalid', runScripts: 'outside-only' });
  const w = dom.window;
  const calls = [];
  let fixture = options.fixture || describeFixture();
  w.MI = { toast: (text, tone) => calls.push({ kind: 'toast', text, tone }) };
  w.myIDE = { ai: {
    dshSettingsDescribe: async () => { calls.push({ kind: 'describe' }); return options.describeError ? { ok: false, error: options.describeError } : fixture; },
    dshSettingsMutate: async (ns, ops, rev) => {
      calls.push({ kind: 'mutate', ns, ops, rev });
      if (options.mutateConflict && !options._conflictSent) { options._conflictSent = true; return { ok: false, errorCode: 'settings/conflict', error: 'stale' }; }
      if (options.mutateError) return { ok: false, error: options.mutateError };
      const view = fixture.settings.namespaces.find(item => item.ns === ns);
      let user = { ...(view.user || {}) };
      for (const op of ops) {
        if (op.op === 'unset') { delete user[op.path[0]]; } else { user[op.path[0]] = op.value; }
      }
      const next = { ...view, user, value: { ...view.value, ...user }, revision: view.revision + 1 };
      fixture = { ...fixture, settings: { ...fixture.settings, namespaces: fixture.settings.namespaces.map(item => item.ns === ns ? next : item) } };
      return { ok: true, view: next };
    },
    dshSettingsCredentials: async refs => { calls.push({ kind: 'credentials', refs }); return { ok: true, credentials: fixture.credentials }; },
    dshSettingsCredential: async (ref, value) => {
      calls.push({ kind: 'credential', ref, value });
      if (options.credentialError) return { ok: false, error: options.credentialError };
      fixture = { ...fixture, credentials: { ...fixture.credentials, [ref]: { configured: !!value, source: value ? 'file' : undefined, writable: true } } };
      return { ok: true, configured: !!value };
    },
    dshSettingsPlugin: async (kind, id, enabled) => {
      calls.push({ kind: 'plugin', pluginKind: kind, id, enabled });
      if (options.pluginError) return { ok: false, error: options.pluginError };
      if (kind === 'bundle') fixture = { ...fixture, bundles: fixture.bundles.map(row => row.name === id ? { ...row, enabled } : row) };
      else fixture = { ...fixture, plugins: fixture.plugins.map(row => row.id === id ? { ...row, enabled } : row) };
      return { ok: true };
    },
    dshSettingsOpenDocument: async () => { calls.push({ kind: 'openDocument' }); return { ok: true, opened: true }; },
  } };
  w.eval(source);
  const box = w.document.getElementById('set-box');
  const list = w.document.getElementById('set-list');
  let title = '';
  const hooks = { box, list, alive: () => true, setTitle: t => { title = t; }, setSub: () => {}, setHint: () => {} };
  await w.DshSettings.render(hooks);
  await tick();
  const q = sel => w.document.querySelector(sel);
  const qa = sel => [...w.document.querySelectorAll(sel)];
  const click = el => { el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
  const input = (el, value) => { el.value = value; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
  const change = (el, value) => { if (value !== undefined) el.value = value; el.dispatchEvent(new w.Event('change', { bubbles: true })); };
  return { dom, w, calls, q, qa, click, input, change, title: () => title, list, getFixture: () => fixture };
}

(async () => {
  try {
    let passed = 0;
    const test = async (name, fn) => { await fn(); passed++; console.log('PASS ' + name); };

    await test('渲染：标题、分组标签、状态卡与外观字段（enum / number / string）', async () => {
      const h = await boot();
      assert.equal(h.title(), 'DSH 配置');
      assert.equal(h.qa('[data-dsh-tab]').length, 5);
      assert(h.q('#set-dsh-toolbar') && !h.q('#set-scroll').contains(h.q('#set-dsh-toolbar')), '5 分区标签条应固定在 #set-scroll 外部');
      assert(h.q('[data-dsh-tab="chat"]').classList.contains('active'));
      assert(h.q('#dsh-save').disabled, '没有改动时保存按钮禁用');
      assert.equal(h.q('#dsh-foot').hidden, true, '空闲态底部保存条应隐藏');
      assert(h.q('#dsh-body').textContent.includes('0.3.0-rc.4'));
      assert(h.q('[data-dsh-ns="ui-theme"]'), '外观分组应显示');
      assert(h.q('select[data-key="preference"]').value === 'dark');
      assert(h.q('input[data-key="fontSize"]').value === '14');
      assert(h.q('input[data-key="textFontFamily"]').value === '');
      // 「其他配置」自动收纳未登记命名空间
      h.click(h.q('[data-dsh-tab="other"]'));
      assert(h.q('[data-dsh-ns="some-future-ns"]'), '未登记命名空间应落进其他配置');
      assert(h.q('input[data-key="futureFlag"]').checked);
      h.dom.window.close();
    });

    await test('切换 tab 与搜索：按中文名/英文键过滤全部配置项', async () => {
      const h = await boot();
      h.click(h.q('[data-dsh-tab="models"]'));
      assert(h.q('[data-dsh-ns="llm-pi-ai"]'));
      assert(h.q('[data-dsh-ns="web-search-deepseek"]'));
      assert(!h.q('[data-dsh-ns="ui-theme"]'));
      const search = h.q('#dsh-search');
      h.input(search, '字号');
      assert(h.q('[data-dsh-ns="ui-theme"]'));
      assert(!h.q('[data-dsh-ns="ui-chat"]'));
      h.input(search, 'transcriptView');
      assert(h.q('select[data-key="transcriptView"]'));
      h.input(search, 'zzz-no-such-setting');
      assert(h.q('.dsh-empty').textContent.includes('没有匹配'));
      h.dom.window.close();
    });

    await test('修改草稿：布尔/枚举/数字写入草稿，保存后调用 mutate 并携带 revision，成功后清空草稿', async () => {
      const h = await boot();
      h.change(h.q('select[data-key="preference"]'), 'light');
      assert(!h.q('#dsh-save').disabled);
      assert(h.q('#dsh-dirty').textContent.includes('1'));
      const num = h.q('input[data-key="fontSize"]');
      h.input(num, '16');
      assert(h.q('#dsh-dirty').textContent.includes('2'));
      h.click(h.q('#dsh-save'));
      await tick(); await tick();
      const mutate = h.calls.find(c => c.kind === 'mutate');
      assert.equal(mutate.ns, 'ui-theme');
      assert.equal(mutate.rev, 4, '必须带读取时的 revision');
      assert.deepEqual(plain(mutate.ops), [
        { op: 'set', path: ['preference'], value: 'light' },
        { op: 'set', path: ['fontSize'], value: 16 },
      ]);
      assert(h.q('#dsh-save').disabled);
      assert(h.q('#dsh-save-state').textContent.includes('已保存'));
      assert(h.q('select[data-key="preference"]').value === 'light');
      h.dom.window.close();
    });

    await test('数值越界与 JSON 格式错误：内联报错且不提交', async () => {
      const h = await boot();
      const num = h.q('input[data-key="fontSize"]');
      h.input(num, '99');
      assert(h.q('[data-dsh-err="ui-theme/fontSize"]').textContent.includes('不能大于 22'));
      assert(h.q('#dsh-save').disabled, '非法值不应让保存可用');
      h.input(num, '14');
      assert(h.q('[data-dsh-err="ui-theme/fontSize"]').hidden);
      h.click(h.q('[data-dsh-tab="models"]'));
      const json = h.q('textarea[data-key="providers"]');
      assert(json, 'llm-pi-ai.providers 以 JSON 编辑');
      h.input(json, '{ broken json');
      assert(json.classList.contains('dsh-json-bad'));
      h.click(h.q('#dsh-save'));
      await tick();
      assert(!h.calls.some(c => c.kind === 'mutate'), '格式错误时不得提交');
      h.input(json, '{"magpie":{"baseURL":"http://127.0.0.1:3425/v1","displayName":"Magpie"}}');
      h.click(h.q('#dsh-save'));
      await tick(); await tick();
      const mutate = h.calls.find(c => c.kind === 'mutate');
      assert.deepEqual(plain(mutate.ops[0]), { op: 'set', path: ['providers'], value: { magpie: { baseURL: 'http://127.0.0.1:3425/v1', displayName: 'Magpie' } } });
      h.dom.window.close();
    });

    await test('恢复默认：已有覆盖值的字段显示按钮，点击后提交 unset 而不是写入默认值', async () => {
      const h = await boot();
      const btn = h.q('[data-dsh-reset="ui-chat/performanceUsage"]');
      assert(btn, '被覆盖的字段应有恢复默认按钮');
      assert.equal(h.q('[data-dsh-reset="ui-chat/transcriptView"]'), null, '未覆盖的字段没有恢复按钮');
      h.click(h.q('[data-dsh-tab="chat"]'));
      const btn2 = h.q('[data-dsh-reset="ui-chat/performanceUsage"]');
      h.click(btn2);
      assert(h.q('#dsh-dirty').textContent.includes('1'));
      h.click(h.q('#dsh-save'));
      await tick(); await tick();
      const mutate = h.calls.find(c => c.kind === 'mutate');
      assert.deepEqual(plain(mutate.ops), [{ op: 'unset', path: ['performanceUsage'] }]);
      assert.equal(mutate.rev, 1);
      h.dom.window.close();
    });

    await test('版本冲突：保留草稿、刷新最新值并给出明确提示', async () => {
      const h = await boot({ mutateConflict: true });
      h.change(h.q('select[data-key="preference"]'), 'light');
      h.click(h.q('#dsh-save'));
      for (let i = 0; i < 6; i++) await tick();
      assert(h.q('#dsh-save-state').textContent.includes('冲突') || h.q('#dsh-save-state').textContent.includes('刚被修改'), h.q('#dsh-save-state').textContent);
      assert(h.q('select[data-key="preference"]').value === 'light', '冲突后草稿必须保留');
      assert(!h.q('#dsh-save').disabled, '草稿仍在，可重试保存');
      const describes = h.calls.filter(c => c.kind === 'describe').length;
      assert(describes >= 2, '冲突后应重新读取基线');
      h.dom.window.close();
    });

    await test('保存失败：错误可见、草稿保留、按钮恢复可点', async () => {
      const h = await boot({ mutateError: 'settings rejected: invalid value' });
      h.change(h.q('select[data-key="preference"]'), 'light');
      h.click(h.q('#dsh-save'));
      await tick(); await tick();
      assert(h.q('#dsh-save-state').textContent.includes('invalid value'));
      assert(!h.q('#dsh-save').disabled);
      assert(h.q('select[data-key="preference"]').value === 'light');
      h.dom.window.close();
    });

    await test('凭据：已配置状态只显示来源与掩码，输入密钥走 credential 并只回读状态', async () => {
      const h = await boot();
      h.click(h.q('[data-dsh-tab="models"]'));
      const card = h.q('[data-dsh-cred-card]');
      assert(card.textContent.includes('DEEPSEEK_API_KEY'));
      assert(card.textContent.includes('已配置'));
      assert(card.textContent.includes('环境变量'));
      const input = h.q('input[data-dsh-cred-input="DEEPSEEK_API_KEY"]');
      assert.equal(input.type, 'password');
      input.value = 'sk-new-key-123';
      h.click(h.q('[data-dsh-cred-save="DEEPSEEK_API_KEY"]'));
      await tick(); await tick(); await tick();
      const call = h.calls.find(c => c.kind === 'credential');
      assert.deepEqual(call, { kind: 'credential', ref: 'DEEPSEEK_API_KEY', value: 'sk-new-key-123' });
      assert(h.calls.some(c => c.kind === 'credentials'), '保存后应重新读取配置状态');
      assert(!JSON.stringify(h.calls.filter(c => c.kind === 'credentials')).includes('sk-new-key-123'), '状态回读不得携带密钥');
      assert(h.q('[data-dsh-cred-card]').textContent.includes('已保存'));
      h.dom.window.close();
    });

    await test('插件与配置包：列表、筛选、启停调用宿主 RPC 并刷新；必需项与只读项禁用', async () => {
      const h = await boot();
      h.click(h.q('[data-dsh-tab="plugins"]'));
      const rows = h.qa('[data-dsh-plugin-row]');
      assert.equal(rows.length, 5);
      const locked = h.q('input[data-id="include:locked"]');
      assert(locked.disabled);
      const base = h.q('input[data-id="@deepseek-ai/dsh-base"]');
      assert(base.disabled, 'DSH 运行必需的配置包必须禁用');
      const bash = h.q('input[data-id="include:bash"]');
      assert(!bash.disabled);
      bash.checked = true;
      h.change(bash);
      await tick(); await tick(); await tick();
      const call = h.calls.find(c => c.kind === 'plugin');
      assert.deepEqual(call, { kind: 'plugin', pluginKind: 'plugin', id: 'include:bash', enabled: true });
      assert(h.q('input[data-id="include:bash"]').checked);
      // 筛选已启用只显示开启项
      h.click(h.q('[data-dsh-filter="on"]'));
      assert(!h.q('input[data-id="include:bash"]') || h.q('input[data-id="include:bash"]').checked);
      h.input(h.q('#dsh-plugin-search'), 'Bash');
      assert.equal(h.qa('[data-dsh-plugin-row]').length, 1, '搜索只保留匹配的插件');
      assert.equal(h.q('[data-dsh-plugin-row]').dataset.dshPluginRow, 'plugin:include:bash');
      h.dom.window.close();
    });

    await test('刷新与打开配置文件按钮', async () => {
      const h = await boot();
      h.click(h.q('[data-dsh-refresh]'));
      await tick(); await tick();
      assert(h.calls.filter(c => c.kind === 'describe').length >= 2);
      h.click(h.q('[data-dsh-open-doc]'));
      await tick();
      assert(h.calls.some(c => c.kind === 'openDocument'));
      assert(h.calls.some(c => c.kind === 'toast' && c.text.includes('配置文件')));
      h.dom.window.close();
    });

    await test('读取失败：显示错误与重试按钮，不崩溃', async () => {
      const h = await boot({ describeError: 'DSH 未运行' });
      assert(h.q('#dsh-body').textContent.includes('DSH 未运行'));
      assert(h.q('[data-dsh-refresh]'));
      h.dom.window.close();
    });

    await test('settings.js 侧栏包含「DSH 配置」分类并分派到 renderDsh', async () => {
      assert(settingsSource.includes('data-cat="dsh"'));
      assert(settingsSource.includes("cat.dataset.cat === 'dsh'") && settingsSource.includes('renderDsh('));
      assert(settingsSource.includes("window.DshSettings.render({"));
      assert(fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8').includes('dsh-settings.js'));
    });

    console.log(`DSH 配置页：${passed} 组断言全部通过`);
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
})();
