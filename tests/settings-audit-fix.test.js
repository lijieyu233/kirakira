'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const settingsSource = fs.readFileSync(path.join(__dirname, '../renderer/settings.js'), 'utf8');
const shortcutsSource = fs.readFileSync(path.join(__dirname, '../renderer/shortcuts.js'), 'utf8');

const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

function createBaseFixture(opts = {}) {
  const dom = new JSDOM('<!doctype html><html><body><button id="open-trigger">打开设置</button><div id="modal-mask" class="hidden"></div></body></html>', {
    url: 'http://settings-audit.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const doc = w.document;
  const state = {
    toasts: [],
    confirms: [],
    confirmReturn: true,
  };
  w.MI = { toast(msg, type) { state.toasts.push({ msg, type }); } };
  w.App = { root: 'C:/work/demo', getPageContext: () => ({ id: 'project', projectContext: true }) };
  w.Viewer = {
    _preview: false,
    previewEnabled() { return this._preview; },
    setPreviewEnabled(v) { this._preview = !!v; },
    applyFontSize() {},
  };
  w.Theme = {
    _cur: 'codex',
    ORDER: ['codex'],
    GROUPS: [{ id: 'dark', label: '深色', ids: ['codex'] }],
    choices: () => [{ id: 'codex', name: 'Codex', base: 'codex', colors: {} }],
    current() { return this._cur; },
    set(id) { this._cur = id; },
    getCustom: () => ({}),
    getFields: () => ({ accent: { label: '强调色', group: '强调' } }),
    pick() {},
    clearCustom() {},
  };
  w.Bg = {
    _bg: { path: '', opacity: 0.15, fit: 'cover', pos: 'center' },
    get() { return { ...this._bg }; },
    set(p) { this._bg.path = p; },
    setOpacity(v) { this._bg.opacity = v; },
    setFit(v) { this._bg.fit = v; },
    setPos(v) { this._bg.pos = v; },
  };
  w.Modal = {
    stack: [],
    show(box) {
      box.modalOrigin = doc.activeElement;
      const mask = doc.getElementById('modal-mask');
      mask.classList.remove('hidden');
      mask.appendChild(box);
      this.stack.push(box);
    },
    hide() {
      const top = this.stack.pop();
      top?.remove();
      if (!this.stack.length) doc.getElementById('modal-mask').classList.add('hidden');
      top?.onModalHide?.();
    },
    async confirm(title, text) {
      state.confirms.push({ title, text });
      return typeof state.confirmReturn === 'function' ? state.confirmReturn(title, text) : state.confirmReturn;
    },
  };
  w.Shortcuts = {
    _bindings: [
      { id: 'quick-open', desc: '快速打开文件', combos: ['ctrl+p'], effectiveCombos: ['ctrl+p'], category: '工作台', custom: false },
      { id: 'save', desc: '保存当前文件', combos: ['ctrl+s'], effectiveCombos: ['ctrl+s'], category: '文件', custom: false },
      { id: 'md-table', desc: '创建表格', combos: ['ctrl+t'], effectiveCombos: ['ctrl+t'], category: 'Markdown', custom: false },
    ],
    bindings() { return this._bindings; },
    defaultsFor: () => [],
    bindingConflicts: () => [],
    cancelCapture() {},
    captureNext() {},
    isCapturing: () => false,
    onChanged: () => () => {},
  };
  if (opts.setup) opts.setup(w, doc, state);
  w.eval(settingsSource);
  return { dom, w, doc, state, q: s => doc.querySelector(s), close: () => w.close() };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  await test('1. 固定顶栏结构、焦点接管、Focus Trap、切 Tab 回顶与关闭恢复焦点', async () => {
    const f = createBaseFixture();
    try {
      const trigger = f.q('#open-trigger');
      trigger.focus();
      assert.equal(f.doc.activeElement, trigger);

      f.w.Settings.open('keys');
      const box = f.q('#set-box');
      const head = f.q('.set-page-head');
      const closeBtn = f.q('#set-x');
      const scroll = f.q('#set-scroll');
      assert(head && head.contains(closeBtn), '#set-x 应位于固定顶栏 .set-page-head 内');
      assert.equal(closeBtn.getAttribute('aria-label'), '关闭', '#set-x aria-label 应统一为「关闭」');
      assert(scroll && scroll.contains(f.q('#set-list')), '.set-scroll 应包裹 #set-list');
      assert(box.contains(f.doc.activeElement), '打开弹窗后焦点应移入弹窗内部');

      // Focus Trap: 从首个可聚焦控件（#set-global-search）Shift+Tab 循环到末尾，从末尾 Tab 循环回首位
      const tabEvt = (shiftKey) => {
        const e = new f.w.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
        f.doc.dispatchEvent(e);
        return e;
      };
      const firstFocusable = f.q('#set-global-search');
      assert(firstFocusable, '侧栏顶部应包含全局搜索框 #set-global-search');
      firstFocusable.focus();
      const eBack = tabEvt(true);
      assert(eBack.defaultPrevented, '首位 Shift+Tab 应被 Focus Trap 拦截');
      assert(box.contains(f.doc.activeElement) && f.doc.activeElement !== firstFocusable, 'Shift+Tab 应循环至末尾可聚焦控件');

      const lastFocused = f.doc.activeElement;
      const eFwd = tabEvt(false);
      assert(eFwd.defaultPrevented, '末位 Tab 应被 Focus Trap 拦截');
      assert.equal(f.doc.activeElement, firstFocusable, '末位 Tab 应循环回首个可聚焦控件');
      assert.notEqual(lastFocused, firstFocusable);

      // 侧栏 3 组心智分组（偏好 / AI / 工具与系统）+ 全局搜索（/ 聚焦、Esc 清空、点击直达）
      const sideLabels = [...f.doc.querySelectorAll('.set-side-label')].map(el => el.textContent.trim());
      assert.deepEqual(sideLabels, ['偏好', 'AI', '工具与系统'], '左侧边栏应划分为 3 组心智分组');
      const aiSvg = f.q('.set-cat[data-cat="ai"] svg')?.innerHTML;
      const dshSvg = f.q('.set-cat[data-cat="dsh"] svg')?.innerHTML;
      assert(aiSvg && dshSvg && aiSvg !== dshSvg, 'DSH 配置应使用与 AI 助手不同的独立图标');

      f.q('.set-cat[data-cat="keys"]').focus();
      const slashEvt = new f.w.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true });
      f.doc.dispatchEvent(slashEvt);
      assert(slashEvt.defaultPrevented, '按 / 应聚焦全局搜索框');
      assert.equal(f.doc.activeElement, firstFocusable);

      firstFocusable.value = '粘贴图片';
      firstFocusable.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      assert.equal(f.q('#set-side-nav').hidden, true);
      assert.equal(f.q('#set-global-results').hidden, false);
      const hit = f.q('#set-global-results .set-search-hit');
      assert(hit && hit.textContent.includes('Markdown 粘贴图片'));
      const escEvt = new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      firstFocusable.dispatchEvent(escEvt);
      assert(escEvt.defaultPrevented, '搜索框非空时按 Esc 应先清空搜索');
      assert.equal(firstFocusable.value, '');
      assert.equal(f.q('#set-side-nav').hidden, false);

      // 真机 app.js 捕获阶段 Esc 会走 box.onModalCancel：全局搜索非空时先清空而不关窗，空态再次触发才关闭
      assert.equal(typeof box.onModalCancel, 'function', '#set-box 必须挂接 onModalCancel 供 app.js 捕获层 Esc 调用');
      firstFocusable.value = '不存在的词xyz';
      firstFocusable.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      assert.equal(f.q('#set-side-nav').hidden, true);
      box.onModalCancel();
      assert.equal(firstFocusable.value, '', 'onModalCancel 遇到非空全局搜索应先清空输入框');
      assert.equal(f.q('#set-side-nav').hidden, false, '清空全局搜索后应恢复侧栏分类导航');
      assert(f.q('#set-box') && box.isConnected, '清空全局搜索后设置弹窗必须保持打开');

      // 点击全局搜索命中项直达对应分类
      firstFocusable.value = '粘贴图片';
      firstFocusable.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      f.q('#set-global-results .set-search-hit').click();
      assert.equal(box.dataset.category, 'editor');
      assert(f.q('#preview-tabs-setting'));

      // 切 Tab 自动滚动回顶
      scroll.scrollTop = 280;
      f.q('.set-cat[data-cat="keys"]').click();
      assert.equal(scroll.scrollTop, 0, '切换分类后 .set-scroll 应自动回顶');

      // 关闭弹窗恢复焦点到触发按钮
      closeBtn.click();
      assert.equal(f.q('#set-box'), null);
      assert.equal(f.doc.activeElement, trigger, '关闭设置弹窗后应恢复焦点至原触发按钮');
    } finally {
      f.close();
    }
  });

  await test('2. Git 页跨 Tab 异步竞态不覆写新页 + 错误重试 + 保存行内反馈 + 术语人话化', async () => {
    const firstCfg = deferred();
    let cfgCallCount = 0;
    const f = createBaseFixture({
      setup(w) {
        w.myIDE = {
          git: {
            getUserConfig: () => {
              cfgCallCount++;
              if (cfgCallCount === 1) return firstCfg.promise;
              if (cfgCallCount === 2) return Promise.reject(new Error('模拟磁盘忙'));
              return Promise.resolve({ isRepo: true, name: 'alice', email: 'alice@example.com' });
            },
            setUserConfig: async () => ({ ok: true }),
            backendInfo: async () => ({
              git: { available: false, error: 'not found', source: 'PATH' },
              fallback: { name: 'isomorphic-git', version: '1.27.0' },
              caps: { merge: false },
            }),
            testGitExe: async () => ({ ok: false, error: 'missing' }),
            setGitExe: async () => ({ git: { available: true, version: '2.47.0', exe: 'C:/git.exe', source: 'configured' }, caps: { merge: true }, fallback: {} }),
          },
        };
      },
    });
    try {
      f.w.Settings.open('git');
      assert.equal(f.q('.git-empty'), null, '加载态应使用统一 .set-note 而非 .git-empty');
      assert.match(f.q('#set-list').textContent, /正在读取/);

      // 在 Git 异步完成前切到编辑器页
      f.q('.set-cat[data-cat="editor"]').click();
      assert(f.q('#preview-tabs-setting'), '已切换到编辑器页');

      // 迟到的 Git 响应不得覆写编辑器页
      firstCfg.resolve({ isRepo: true, name: 'stale', email: 'stale@example.com' });
      await tick();
      assert(f.q('#preview-tabs-setting'), '迟到的 Git 响应不得覆盖编辑器页 DOM');
      assert.equal(f.q('#git-cfg-name'), null);

      // 切回 Git 页：第 2 次调用抛出异常 -> 显示错误态与重试按钮，不卡死
      f.q('.set-cat[data-cat="git"]').click();
      await tick();
      assert.match(f.q('#set-list').textContent, /读取仓库配置失败/);
      assert(f.q('#git-retry'), '读取失败时应展示重试按钮');

      // 点击重试 -> 第 3 次调用成功
      f.q('#git-retry').click();
      await tick();
      await tick();
      assert.equal(f.q('#git-cfg-name').value, 'alice');
      assert(f.q('label[for="git-exe"]'), '#git-exe 必须具备关联 label');
      assert(!f.q('#set-list').textContent.includes('isomorphic-git'), '不应暴露内部库名 isomorphic-git');
      assert.match(f.q('#set-list').textContent, /内置兼容模式/);

      // 保存作者后按钮旁显示绿色行内反馈
      f.q('#git-cfg-save').click();
      await tick();
      const saveStatus = f.q('#git-cfg-save-status');
      assert.equal(saveStatus.textContent, '已保存');
      assert(saveStatus.classList.contains('is-ok'));
    } finally {
      f.close();
    }
  });

  await test('3. AI 助手极简两分组、二级下钻、即时生效、智能脏保存条、未探测灰点、慢回包隔离与删除确认', async () => {
    let config = { engine: 'codex', baseUrl: '', apiKey: '', model: '', protocol: 'auto', maxRounds: 30 };
    let memories = [{ id: 'm1', title: '编码偏好', content: '使用简洁函数' }];
    let mcpServers = [{ id: 'local-srv', name: '本地检索', transport: 'http', url: 'http://127.0.0.1:9999', enabled: true }];
    const slowModels = deferred();
    const f = createBaseFixture({
      setup(w) {
        const providers = [{ id: 'custom', name: '自定义', baseUrl: '', models: [] }];
        w.AiPanel = {
          PROVIDERS: providers,
          providerOf: () => providers[0],
          getConfig: () => ({ ...config }),
          setConfig: async patch => { config = { ...config, ...patch }; return { ok: true }; },
        };
        w.myIDE = {
          fs: { pickFile: async () => '' },
          ai: {
            codexStatus: async () => ({ ok: true, version: '0.99.0' }),
            standard: {
              models: () => slowModels.promise,
              test: async () => ({ ok: true, protocol: 'openai', text: 'OK' }),
              modelMeta: async () => ({ ok: true, contextWindow: 128000, protocol: 'openai' }),
              mcp: {
                status: async () => ({ ok: true, servers: mcpServers.map(s => ({ ...s, status: 'disconnected' })) }),
                getConfig: async () => ({ ok: true, config: { servers: mcpServers.slice() } }),
                saveConfig: async cfg => { mcpServers = (cfg.servers || []).slice(); return { ok: true }; },
                disconnect: async () => ({ ok: true }),
              },
              skills: { list: async () => ({ ok: true, skills: [], rules: { sources: [] } }) },
              memory: {
                list: async () => ({ ok: true, items: memories.slice() }),
                remove: async (_r, id) => { memories = memories.filter(x => x.id !== id); return { ok: true }; },
              },
            },
          },
        };
      },
    });
    try {
      f.w.Settings.open('ai');
      // 1) 首屏 3 组（当前使用 / 各助手配置 / 常规），空闲态底部保存条 #ai-cfg-foot 彻底隐藏
      const homeGroups = [...f.doc.querySelectorAll('#ai-home-view > .set-group .set-group-title')].map(el => el.textContent.trim());
      assert.deepEqual(homeGroups, ['当前使用', '各助手配置', '常规'], 'AI 助手首屏应保留「当前使用」「各助手配置」「常规」3 组');
      assert.equal(f.q('#ai-cfg-foot').hidden, true, '空闲态底部保存条必须彻底隐藏');
      assert(f.q('#ai-engine-dot').classList.contains('muted'), 'Codex 未探测前引擎圆点应为 .muted');
      assert(f.q('#ai-codex-dot').classList.contains('muted'), 'Codex 状态栏未探测前圆点应为 .muted');
      assert.equal(f.q('[data-eng-group="codex"] .set-eng-current-badge').hidden, false, 'Codex 应显示「当前」徽标');
      assert.equal(f.q('[data-eng-group="standard"] .set-eng-current-badge').hidden, true, '非当前引擎不应显示「当前」徽标');

      // 点击「快捷栏与进程回收」进入二级下钻子页
      f.q('#ai-open-engines').click();
      assert.equal(f.q('#ai-home-view').hidden, true);
      assert.equal(f.q('.set-ai-subpage[data-subpage="engines"]').hidden, false);
      assert.equal(f.q('#set-crumb-back').hidden, false);
      assert.equal(f.q('#set-title').textContent, '快捷栏与进程回收');
      f.q('#set-crumb-back').click();
      assert.equal(f.q('#ai-home-view').hidden, false);

      // 点击「Codex」进入独立配置子页，探测成功后圆点切绿且不切换当前引擎
      f.q('#ai-open-eng-codex').click();
      assert.equal(f.q('.set-ai-subpage[data-subpage="eng-codex"]').hidden, false);
      assert.equal(f.q('#set-title').textContent, 'Codex');
      f.q('#ai-codex-detect').click();
      await tick();
      assert(!f.q('#ai-codex-dot').classList.contains('muted'), '探测成功后状态栏圆点应切绿');
      assert(!f.q('#ai-engine-dot').classList.contains('muted'), '探测成功后引擎圆点应切绿');
      f.q('#set-crumb-back').click();
      assert.equal(f.q('#ai-home-view').hidden, false);
      assert.equal(f.q('#set-title').textContent, 'AI 助手');

      // 三段式访问权限即时生效并与 #ai-cfg-perm-unified 双向同步
      f.q('#ai-cfg-perm-seg [data-perm-tier="auto"]').click();
      await tick();
      assert.equal(f.q('#ai-cfg-perm-unified').value, 'auto');
      assert.equal(config.codexPermission, 'workspace-write');
      assert(f.q('#set-saved-dot').classList.contains('show'), '即时生效后右上角轻闪「已保存」');
      assert.equal(f.q('#ai-cfg-foot').hidden, true, '即时生效开关不应弹出底部脏保存条');

      // 2) 不切换当前引擎（仍为 codex），直接下钻查看/编辑普通助手 API 表单与「更多能力」返回路径
      f.q('#ai-open-eng-standard').click();
      assert.equal(config.engine, 'codex', '打开普通助手配置子页不得切换当前执行引擎');
      assert.equal(f.q('.set-ai-subpage[data-subpage="eng-standard"]').hidden, false);
      assert(!f.q('#ai-cfg-standard-wrap').classList.contains('hidden'), '普通助手子页应直接展开 API 表单');
      assert.equal(f.q('#ai-cfg-foot').hidden, true, '未改文本时底部保存条仍隐藏');
      f.q('#ai-open-std-more').click();
      assert.equal(f.q('.set-ai-subpage[data-subpage="std-more"]').hidden, false);
      assert.equal(f.q('#set-crumb-parent').textContent, '普通助手（API）');
      f.q('#set-crumb-back').click();
      assert.equal(f.q('.set-ai-subpage[data-subpage="eng-standard"]').hidden, false, '更多能力返回应回到 eng-standard');

      // 3) 改动 Base URL 显露底部脏保存条，支持「放弃更改」回滚；慢回包不得反写 Base URL
      const urlInput = f.q('#ai-cfg-url');
      urlInput.value = 'http://draft-discard.invalid';
      urlInput.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      assert.equal(f.q('#ai-cfg-foot').hidden, false, '有未保存文本改动时应显露 #ai-cfg-foot');
      assert.equal(f.q('#ai-cfg-dirty').hidden, false);
      f.q('#ai-cfg-discard').click();
      assert.equal(urlInput.value, '', '点击放弃更改应还原 Base URL');
      assert.equal(f.q('#ai-cfg-foot').hidden, true, '放弃更改后应重新隐藏 #ai-cfg-foot');

      urlInput.value = 'http://old-gateway.invalid';
      urlInput.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      f.q('#ai-cfg-fetch-models').click();
      urlInput.value = 'http://new-gateway.invalid/v1';
      urlInput.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      slowModels.resolve({ ok: true, resolvedBaseUrl: 'http://old-gateway.invalid/v1', models: [{ id: 'stale-model' }] });
      await tick();
      assert.equal(urlInput.value, 'http://new-gateway.invalid/v1', '过期慢回包不得覆写用户新输入的 Base URL');

      // 4) 连接成功仅更新行内状态（即使当前执行引擎仍为 codex，也可直接测试普通助手连接）
      f.q('#ai-cfg-model').value = 'gpt-4o';
      f.q('#ai-cfg-model').dispatchEvent(new f.w.Event('input', { bubbles: true }));
      const toastBefore = f.state.toasts.length;
      f.q('#ai-cfg-test').click();
      await tick();
      assert.equal(config.engine, 'codex', '测试普通助手连接不得切换当前执行引擎');
      assert(f.q('#ai-cfg-conn-status').classList.contains('is-ok'));
      assert.equal(f.state.toasts.filter(t => t.type === 'ok').length, 0, '已有行内绿态提示时不再重复弹成功 Toast');
      assert.equal(f.state.toasts.length, toastBefore);

      // 切回首页并切换执行引擎至 standard，校验「当前」徽标随之迁移
      f.q('#set-crumb-back').click();
      const engSel = f.q('#ai-cfg-engine');
      engSel.value = 'standard';
      engSel.dispatchEvent(new f.w.Event('change'));
      await tick();
      assert.equal(config.engine, 'standard', '切换执行引擎应即时生效');
      assert.equal(f.q('[data-eng-group="standard"] .set-eng-current-badge').hidden, false, '切换后普通助手应显示「当前」徽标');
      assert.equal(f.q('[data-eng-group="codex"] .set-eng-current-badge').hidden, true, '切换后 Codex 应隐藏「当前」徽标');
      f.q('#ai-open-eng-standard').click();

      // 5) 越界 maxRounds / ctxWindow 保存时自动调整并明确提示，保存后清除脏标记
      f.q('#ai-cfg-standard-maxrounds').value = '999';
      f.q('#ai-cfg-standard-ctxwindow').value = '512';
      f.q('#ai-cfg-save').click();
      await tick();
      assert.equal(config.maxRounds, 100);
      assert.equal(config.customContextWindow, '');
      assert.equal(f.q('#ai-cfg-dirty').hidden, true, '保存成功后应隐藏未保存徽章');
      assert.match(f.q('#ai-cfg-save-state').textContent, /已调整为 100/);
      assert.match(f.q('#ai-cfg-save-state').textContent, /4096/);

      // 6) 删除本地 MCP / 本地长期记忆：取消确认不删除，确认后才删除且弹窗写明对象
      await tick();
      f.state.confirmReturn = false;
      f.q('[data-mcp-id="local-srv"] [data-mcp-op="delete"]').click();
      await tick();
      assert.equal(mcpServers.length, 1, '取消确认后不得删除 MCP');
      assert.match(f.state.confirms.at(-1).text, /本地检索/);

      f.q('[data-mem-id="m1"] [data-mem-del]').click();
      await tick();
      assert.equal(memories.length, 1, '取消确认后不得删除长期记忆');
      assert.match(f.state.confirms.at(-1).text, /编码偏好/);

      f.state.confirmReturn = true;
      f.q('[data-mem-id="m1"] [data-mem-del]').click();
      await tick();
      assert.equal(memories.length, 0, '确认后应删除长期记忆');
    } finally {
      f.close();
    }
  });

  await test('4. 本地设置页：立刻写入镜像带时间戳、无缺项恢复明确提示、导入不强行 reload', async () => {
    let healResult = { healed: 0, reason: 'intact' };
    let importCalled = 0;
    let scheduledReloadTimers = 0;
    const f = createBaseFixture({
      setup(w) {
        const origSetTimeout = w.setTimeout.bind(w);
        w.setTimeout = (fn, ms, ...args) => {
          if (String(fn).includes('reload')) scheduledReloadTimers++;
          return origSetTimeout(fn, ms, ...args);
        };
        w.SettingsStore = {
          health: { writable: true, userData: 'C:/ud', mirror: 'C:/mirror' },
          healResult: { reason: 'intact', total: 3 },
          snapshot: () => ({ a: '1', b: '2', c: '3' }),
          flushMirror: async () => ({ ok: true }),
          healFromMirror: () => healResult,
          applyImport: () => { importCalled++; return 3; },
          exportPayload: () => ({ keys: { a: '1' } }),
        };
        w.myIDE = {
          fs: {
            pickFile: async () => 'C:/backup.json',
            readFile: async () => ({ content: '{"keys":{"a":"1"}}' }),
          },
        };
      },
    });
    try {
      f.w.Settings.open('storage');
      assert(!f.q('#set-sub').textContent.includes('JSON 迁移'), '副标题不应残留 JSON 迁移');

      // 立刻写入镜像显示时间戳
      f.q('#st-mirror-now').click();
      await tick();
      assert.match(f.q('#st-action-status').textContent, /已于 \d{2}:\d{2}:\d{2} 同步到本地镜像/);

      // healed === 0 明确提示而非静默
      f.q('#st-heal').click();
      await tick();
      assert.match(f.q('#st-action-status').textContent, /所有本地设置已是最新，无需恢复/);

      // 导入设置不触发 600ms 强制 reload，提供「立即刷新界面」按钮
      f.q('#st-import').click();
      await tick();
      await tick();
      assert.equal(importCalled, 1);
      assert.equal(scheduledReloadTimers, 0, '导入成功后不得强行 setTimeout(location.reload)');
      assert(f.q('#st-reload-now'), '应展示「立即刷新界面」按钮由用户决定刷新时机');

      // 从镜像恢复有更新项时同样不强制 reload
      healResult = { healed: 2, reason: 'restored' };
      f.q('#st-heal').click();
      await tick();
      assert.equal(scheduledReloadTimers, 0, '恢复镜像后不得强行 reload');
      assert(f.q('#st-reload-now'));
    } finally {
      f.close();
    }
  });

  await test('5. 翻译页 Key 显隐切换、清理死按钮 #tr-cfg-save、删除确认写明目标名与服务商术语', async () => {
    const profiles = [
      { id: 'p1', name: 'DeepSeek 翻译', provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'sk-secret' },
    ];
    const f = createBaseFixture({
      setup(w) {
        w.Translate = {
          LANGUAGES: ['中文', '英文'],
          presets: () => [{ id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', models: ['deepseek-chat'] }, { id: 'custom', name: '自定义', baseUrl: '', models: [] }],
          getConfig: () => ({ ...profiles[0], target: '中文' }),
          getProfiles: () => profiles.map(p => ({ ...p })),
          saveProfiles() {},
        };
      },
    });
    try {
      f.w.Settings.open('translate');
      assert.equal(f.q('#tr-cfg-save'), null, '应清理隐藏无用的 #tr-cfg-save');
      assert.match(f.q('label[for="tr-cfg-preset"]').textContent, /服务商预设/);

      const keyInput = f.q('#tr-cfg-key');
      const eyeBtn = f.q('#tr-cfg-key-toggle');
      assert(eyeBtn, '翻译页 API Key 应配备显隐切换按钮');
      assert.equal(keyInput.type, 'password');
      eyeBtn.click();
      assert.equal(keyInput.type, 'text');
      eyeBtn.click();
      assert.equal(keyInput.type, 'password');

      f.state.confirmReturn = false;
      f.q('#tr-cfg-remove').click();
      await tick();
      assert.match(f.state.confirms.at(-1).text, /DeepSeek 翻译/);
      assert.match(f.state.confirms.at(-1).text, /无法恢复/);
    } finally {
      f.close();
    }
  });

  await test('6. 外观页锚点顺序与分组拆分对齐 + 快捷键搜索清空按钮 + 编辑器 COS 统一行内错误', async () => {
    const cosReq = deferred();
    const f = createBaseFixture({
      setup(w) {
        w.MdPasteImage = {
          readSetting: () => ({ mode: 'cos', dir: '', cos: { secretId: 'id', secretKey: 'sk', bucket: 'b', region: 'ap-gz', prefix: '', publicBase: '' } }),
          writeSetting() {},
        };
        w.myIDE = {
          cosUpload: () => cosReq.promise,
        };
      },
    });
    try {
      // 外观页锚点顺序：theme -> font -> pet -> background，且分组独立、无内部黑话
      f.w.Settings.open('font');
      const targets = [...f.doc.querySelectorAll('#set-appearance-links button')].map(b => b.dataset.target);
      assert.deepEqual(targets, ['theme', 'font', 'pet', 'background']);
      const fontGroup = f.q('#set-appearance-font').closest('.set-group');
      const petGroup = f.q('#set-appearance-pet').closest('.set-group');
      const bgGroup = f.q('#set-appearance-background').closest('.set-group');
      assert.notEqual(fontGroup, petGroup, '字号与玩宠应拆分为独立分组');
      assert.notEqual(petGroup, bgGroup, '玩宠与背景应拆分为独立分组');
      assert(!f.q('#set-list').textContent.includes('Calm UI'));
      assert(!f.q('#set-list').textContent.includes('Pico 贴纸'));
      const appearanceStyles = fs.readFileSync(path.join(__dirname, '../renderer/styles.css'), 'utf8');
      assert.match(appearanceStyles, /\.set-scroll\s*\{[\s\S]*?position:\s*relative/, '.set-scroll 需设 position: relative 防止绝对定位子元素逃逸撑高 #set-main');
      assert.match(appearanceStyles, /#set-box\s*\{[\s\S]*?overflow:\s*clip/, '#set-box 需使用 overflow: clip 防止变成隐式滚动容器');
      assert.match(appearanceStyles, /\.set-body\s*\{[^}]*overflow:\s*clip/, '.set-body 需使用 overflow: clip 防止变成隐式滚动容器');
      assert.match(appearanceStyles, /\.set-main\s*\{[\s\S]*?overflow:\s*clip/, '.set-main 需使用 overflow: clip 防止页头被 scrollIntoView 滚走');
      for (const tgt of ['theme', 'font', 'pet', 'background']) {
        f.q(`#set-appearance-links button[data-target="${tgt}"]`).click();
        assert.equal(f.doc.activeElement?.id, 'set-appearance-' + tgt, `点击「${tgt}」应聚焦对应分区锚点`);
      }
      assert.equal(f.q('#set-appearance-background').closest('details')?.open, true, '点击「背景」应展开折叠项');

      // 快捷键按模块分组展示、模块快筛胶囊切换、侧栏不重复单独列 Markdown，且行内不堆叠重复分类小字
      f.q('.set-cat[data-cat="keys"]').click();
      assert.equal(f.q('.set-cat[data-cat="markdown"]'), null, 'Markdown 已归并到快捷键模块，侧栏不再单独列重复标签');
      const groups = [...f.doc.querySelectorAll('.set-keys-group')].map(el => el.dataset.keyGroup);
      assert.deepEqual(groups, ['工作台', '文件', 'Markdown'], '快捷键应按模块分组卡片渲染');
      assert.equal(f.doc.querySelectorAll('.set-keys-card .set-desc').length, 0, '无冲突时行内不再重复显示模块小字');
      const toolbar = f.q('#set-keys-toolbar');
      const scroll = f.q('#set-scroll');
      const head = f.q('.set-page-head');
      assert(toolbar && !scroll.contains(toolbar), '固定页签工具栏应位于 #set-scroll 外部');
      assert(head.contains(f.q('#set-keys-filter-wrap')), '快捷键页内搜索框应位于页头右侧（紧邻恢复默认）');
      assert(!toolbar.contains(f.q('#set-keys-filter-wrap')) && toolbar.contains(f.q('#set-keys-modules')), '#set-keys-toolbar 应 100% 留给横向模块快筛条 #set-keys-modules');
      assert.equal(f.q('#set-keys-mod-trigger'), null, '模块筛选已改为横向页签，不应再保留下拉触发按钮');
      const mdModBtn = f.q('#set-keys-modules [data-key-module="Markdown"]');
      assert(mdModBtn, '应提供 Markdown 模块页签按钮');
      mdModBtn.click();
      assert.equal(mdModBtn.classList.contains('active'), false, '重渲染后原节点已替换');
      assert.equal(f.q('#set-keys-modules [data-key-module="Markdown"]').classList.contains('active'), true, 'Markdown 页签应处于激活态');
      assert.equal(f.doc.querySelectorAll('.set-row').length, 1);
      assert.equal(f.q('.set-row').dataset.keyAction, 'md-table');
      f.q('#set-keys-modules [data-key-module="all"]').click();
      assert.equal(f.doc.querySelectorAll('.set-row').length, 3);
      assert.equal(f.q('#set-side-storage').hidden, true, '存储健康时应隐藏底部存储状态条');
      assert.equal(f.q('.set-side-logo'), null, '设置侧栏标题不应包含装饰蓝底 logo 框');
      const stylesSrc = fs.readFileSync(path.join(__dirname, '../renderer/styles.css'), 'utf8');
      const motionSrc = fs.readFileSync(path.join(__dirname, '../renderer/motion.css'), 'utf8');
      assert.doesNotMatch(stylesSrc, /\.set-cat\.active::before\s*\{/, '侧栏选中项不得使用左侧竖条');
      assert.doesNotMatch(motionSrc, /\.set-side\.mi-ind-ready::after\s*\{/, 'motion.css 不得给设置侧栏叠加左侧竖条');
      assert.doesNotMatch(stylesSrc, /\.set-hero-eng\s*\{[^}]*linear-gradient/, 'AI 引擎头不得使用装饰渐变');
      assert.match(stylesSrc, /\.set-kbd\s*\{[\s\S]*?box-shadow:\s*none/, '独立键帽应为扁平样式无立体底影');
      const sampleKbds = [...f.q('[data-key-action="quick-open"] .set-combo').querySelectorAll('.set-kbd')].map(el => el.textContent);
      assert.deepEqual(sampleKbds, ['Ctrl', 'P'], '快捷键应拆分为独立键帽');

      // 快捷键搜索清空按钮
      const filter = f.q('#set-keys-filter');
      const clearBtn = f.q('#set-keys-clear');
      assert(clearBtn && clearBtn.hidden === true, '空搜索词时清空按钮应隐藏');
      filter.value = '快速打开';
      filter.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      assert.equal(clearBtn.hidden, false, '有搜索词时清空按钮应显示');
      assert.equal(f.doc.querySelectorAll('.set-row').length, 1);
      clearBtn.click();
      assert.equal(filter.value, '');
      assert.equal(clearBtn.hidden, true);
      assert.equal(f.doc.activeElement, filter, '清空搜索后焦点应回到搜索框');
      assert.equal(f.doc.querySelectorAll('.set-row').length, 3);

      // 编辑器 COS 测试上传防重入与统一行内失败提示
      f.q('.set-cat[data-cat="editor"]').click();
      const cosBtn = f.q('#cos-test');
      cosBtn.click();
      assert.equal(cosBtn.disabled, true, 'COS 测试期间按钮应禁用防重入');
      cosReq.resolve({ ok: false, error: 'SignatureDoesNotMatch' });
      await tick();
      assert.equal(cosBtn.disabled, false);
      const resEl = f.q('#cos-test-result');
      assert(resEl.classList.contains('is-err'), '失败应在行内显示错误样式');
      assert.match(resEl.textContent, /SignatureDoesNotMatch/);
      assert.equal(f.state.toasts.length, 0, 'COS 测试失败统一行内提示，不再清空改弹 Toast');
    } finally {
      f.close();
    }
  });

  await test('7. shortcuts.js 同时保留 Ctrl+Alt+S 并支持 Ctrl+, 打开设置', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://shortcuts-audit.test',
      runScripts: 'outside-only',
    });
    const w = dom.window;
    let opened = 0;
    w.Settings = { open() { opened++; } };
    w.DocumentPaths = { key: x => x || null };
    w.Modal = { stack: [] };
    w.Viewer = { openTabs: [], activeTab: null };
    w.App = { root: null, getTool: () => 'project' };
    try {
      w.eval(shortcutsSource);
      const binding = w.Shortcuts.bindings().find(b => b.id === 'settings');
      assert(binding.effectiveCombos.includes('ctrl+alt+s'), '必须保留 Ctrl+Alt+S');
      assert(binding.effectiveCombos.includes('ctrl+,'), '应支持 Ctrl+, 兼容快捷键');
      w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, bubbles: true, cancelable: true }));
      await tick();
      assert.equal(opened, 1, '按下 Ctrl+, 应打开设置');
    } finally {
      w.close();
    }
  });

  await test('8. AI 设置多选模型与已选标签脏状态、键盘切换、切服务商重置与重开持久化', async () => {
    let config = {
      engine: 'standard',
      provider: 'custom',
      baseUrl: 'http://127.0.0.1:18080/v1',
      apiKey: 'sk-test',
      model: 'alpha-1',
      enabledModels: ['alpha-1', 'beta-2'],
      protocol: 'auto',
      maxRounds: 30,
    };
    const providers = [
      { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', models: ['deepseek-chat', 'deepseek-reasoner'] },
      { id: 'custom', name: '自定义', baseUrl: '', models: [] },
    ];
    const f = createBaseFixture({
      setup(w) {
        w.AiPanel = {
          PROVIDERS: providers,
          providerOf: c => providers.find(p => p.id === c.provider) || providers[providers.length - 1],
          getConfig: () => ({ ...config }),
          setConfig: async patch => { config = { ...config, ...patch }; return { ok: true }; },
        };
        w.myIDE = {
          fs: { pickFile: async () => '' },
          ai: {
            standard: {
              models: async () => ({ ok: true, models: [{ id: 'alpha-1' }, { id: 'beta-2' }, { id: 'gamma-3' }] }),
              modelMeta: async () => ({ ok: true, contextWindow: 128000, protocol: 'openai' }),
            },
          },
        };
      },
    });
    try {
      f.w.Settings.open('ai');
      assert.equal(f.q('#ai-cfg-dirty').hidden, true);
      assert.equal(f.doc.querySelectorAll('.ai-selected-model-chip').length, 2, '重开设置应还原已选模型标签');
      assert.equal(f.q('.ai-selected-model-chip.is-default').dataset.chipModel, 'alpha-1');

      // 拉取模型并用键盘 Space 勾选 gamma-3
      f.q('#ai-cfg-fetch-models').click();
      await tick();
      const gammaItem = f.q('.ai-model-picker-item[data-model-id="gamma-3"]');
      gammaItem.focus();
      gammaItem.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      assert.equal(f.doc.querySelectorAll('.ai-selected-model-chip').length, 3);
      assert.equal(f.q('#ai-cfg-dirty').hidden, false, '勾选新模型应立即显示未保存徽章');

      // 保存并验证 enabledModels 顺序与内容
      f.q('#ai-cfg-save').click();
      await tick();
      assert.deepEqual([...config.enabledModels], ['alpha-1', 'beta-2', 'gamma-3']);
      assert.equal(f.q('#ai-cfg-dirty').hidden, true);

      // 切到预设服务商再切回自定义：预设自动填充预设模型，切自定义清空旧预设残留
      const provSel = f.q('#ai-cfg-prov');
      provSel.value = 'deepseek';
      provSel.dispatchEvent(new f.w.Event('change', { bubbles: true }));
      assert.deepEqual([...f.doc.querySelectorAll('.ai-selected-model-chip')].map(c => c.dataset.chipModel), ['deepseek-chat', 'deepseek-reasoner']);
      provSel.value = 'custom';
      provSel.dispatchEvent(new f.w.Event('change', { bubbles: true }));
      assert.equal(f.doc.querySelectorAll('.ai-selected-model-chip').length, 0, '切回自定义应清空旧预设模型列表');
      assert.equal(f.q('#ai-cfg-model').value, '');
    } finally {
      f.close();
    }
  });

  console.log(`settings-audit-fix: ${passed} 通过 / 0 失败`);
})().catch(err => {
  console.error(err.stack || err);
  process.exitCode = 1;
});
