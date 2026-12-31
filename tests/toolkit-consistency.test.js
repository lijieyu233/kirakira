'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const Router = require('../src/main/ai/ai-tool-router');
const Contract = require('../src/main/ai/ai-tool-contract');
const AcpMcp = require('../src/main/acp/acp-workbench-mcp');
const Browser = require('../renderer/ai-browser-tools');
const Ssh = require('../renderer/ai-ssh-tools');
const Launch = require('../renderer/ai-launch-tools');
const Project = require('../renderer/ai-project-tools');
const Workbench = require('../renderer/ai-workbench-tools');

function sortNames(list) {
  return [...list].sort();
}

test('7 域 56 工具单一真源：Router / Renderer 模块 / ACP MCP 精确名称集合一致', () => {
  const expectedDomains = ['browser', 'database', 'ssh', 'launch', 'study', 'reader', 'editor'];
  assert.deepEqual(Object.keys(Router.TOOLKIT_CATALOG), expectedDomains);

  const routerNames = [];
  for (const tk of Object.values(Router.TOOLKIT_CATALOG)) {
    for (const t of tk.tools) routerNames.push(t.function.name);
  }
  assert.equal(routerNames.length, 56, `期望 56 个工具，实际 ${routerNames.length}`);
  assert.equal(new Set(routerNames).size, 56, '工具名不可重复');

  const rendererNames = [
    ...Browser.tools,
    ...Ssh.tools,
    ...Launch.tools,
    ...Project.tools,
    ...Workbench.tools,
  ].map(t => t.function.name);
  assert.deepEqual(sortNames(rendererNames), sortNames(routerNames));

  const mcp = AcpMcp.createAcpWorkbenchMcp({ getToolkitPolicy: () => ({}) });
  const mcpNames = mcp.listAllowedTools({ pageContext: { projectContext: true } }).map(t => t.name);
  assert.deepEqual(sortNames(mcpNames), sortNames(routerNames));
});

test('读写分类一致性（含参数级 database_query / database_job）', () => {
  assert.equal(Router.isReadOnlyTool('database_query', { write: false }), true);
  assert.equal(Router.isReadOnlyTool('database_query', {}), true);
  assert.equal(Router.isReadOnlyTool('database_query', { write: true }), false);
  assert.equal(Workbench.effect({ name: 'database_query', args: { write: false } }), null);
  assert.equal(Workbench.effect({ name: 'database_query', args: { write: true } }), 'run');

  assert.equal(Router.isReadOnlyTool('database_job', { operation: 'read' }), true);
  assert.equal(Router.isReadOnlyTool('database_job', { operation: 'export' }), false);
  assert.equal(Router.isReadOnlyTool('database_job', { operation: 'cancel' }), false);
  assert.equal(Workbench.effect({ name: 'database_job', args: { operation: 'read' } }), null);
  assert.equal(Workbench.effect({ name: 'database_job', args: { operation: 'export' } }), 'write');

  // editor 域纯只读，旧值 readonly 自动归一为 enabled
  const normalized = Router.normalizeToolkitPolicy({ editor: 'readonly', git: 'enabled', project: 'enabled', browser: 'readonly' });
  assert.equal(normalized.editor, 'enabled');
  assert.equal(normalized.browser, 'readonly');
  assert.equal(Object.hasOwn(normalized, 'git'), false);
  assert.equal(Object.hasOwn(normalized, 'project'), false);
});

test('settings.js 7 域元数据与 editor 二态对齐', () => {
  const src = fs.readFileSync(path.join(ROOT, 'renderer', 'settings.js'), 'utf8');
  for (const dom of ['browser', 'database', 'ssh', 'launch', 'study', 'reader', 'editor']) {
    assert.match(src, new RegExp(`\\bid:\\s*'${dom}'`));
  }
  assert.doesNotMatch(src, /\{\s*id:\s*'git'\s*,/);
  assert.doesNotMatch(src, /\{\s*id:\s*'project'\s*,/);
  assert.match(src, /id="ai-cfg-toolkits-wrap"[^>]*data-open-sub="toolkits"/);
  assert.doesNotMatch(src, /ai-cfg-toolkits-wrap['"]?\)\?\.classList\.toggle\('hidden'/);
  assert.match(src, /id:\s*'editor'[\s\S]{0,80}readOnlyOnly:\s*true/);
});

test('project_tree 保持内部 Contract 可用但绝不进入 56 对外工具清单', () => {
  const validated = Contract.validate({ id: 't-pt', name: 'project_tree', args: { path: '.' } });
  assert.equal(validated.name, 'project_tree');
  assert.equal(Project.has('project_tree'), true);
  assert.equal(Project.publicHas('project_tree'), false);
  assert.equal(Project.tools.some(t => t.function.name === 'project_tree'), false);
  assert.equal(Router.getWorkbenchToolDomain('project_tree'), null);
});

test('dead 文件已移除且 myide-md-reading-style 启动恢复完好', () => {
  for (const rel of [
    'renderer/ai-settings-registry.js',
    'renderer/ai-workbench-settings.js',
    'renderer/ai-workbench-ai.js',
  ]) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), false, `${rel} 应已删除`);
  }
  const editorSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'ai-workbench-editor.js'), 'utf8');
  assert.match(editorSrc, /myide-md-reading-style/);
  assert.match(editorSrc, /DOMContentLoaded/);
});

test('已移除工具在 Contract 与 Router 中均拒绝', () => {
  for (const removed of ['git_state', 'git_control', 'ui_state', 'workbench_state', 'settings_keys', 'settings_write', 'ai_session_state', 'translation_start', 'quick_launch_state', 'database_config', 'remote_profile', 'editor_control', 'markdown_control', 'browser_back']) {
    assert.throws(() => Contract.validate({ id: 'x', name: removed, args: {} }), /未知工具名称/);
    assert.equal(Router.getWorkbenchToolDomain(removed), null);
  }
});
