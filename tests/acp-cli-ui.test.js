'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { isNativeEngine, nativeEngines } = require('../src/main/ai/ai-owner-router');
const { checked } = require('../src/main/ai/ai-permission-store');
const { createUI } = require('../src/main/ai/ai-approval-ui');

test('ai-owner-router exports single source of truth including trae-cli and workbuddy-cli', () => {
  assert.equal(isNativeEngine('trae-cli'), true);
  assert.equal(isNativeEngine('workbuddy-cli'), true);
  assert.equal(isNativeEngine('antigravity'), true);
  assert.equal(isNativeEngine('standard'), false);
  assert.ok(nativeEngines.has('trae-cli'));
  assert.ok(nativeEngines.has('workbuddy-cli'));
});

test('ai-permission-store stays backward-compatible with schema v1 and isolates new engine keys', () => {
  const legacy = checked({
    schema: 1,
    revision: 2,
    config: { write: 'confirm', run: 'confirm', allowPaths: [], denyCommands: [] },
    projects: {},
  });
  assert.equal(legacy.config.traePermission, 'ask');
  assert.equal(legacy.config.workbuddyPermission, 'ask');

  const updated = checked({
    schema: 1,
    revision: 3,
    config: {
      write: 'confirm',
      run: 'confirm',
      allowPaths: [],
      denyCommands: [],
      codexPermission: 'read-only',
      antigravityPermission: 'ask',
      traePermission: 'workspace-auto',
      workbuddyPermission: 'full-access',
    },
    projects: {},
  });
  assert.equal(updated.config.traePermission, 'workspace-auto');
  assert.equal(updated.config.workbuddyPermission, 'full-access');
  assert.equal(updated.config.antigravityPermission, 'ask');

  assert.throws(() => checked({
    schema: 1,
    revision: 4,
    config: { write: 'confirm', run: 'confirm', allowPaths: [], denyCommands: [], traePermission: 'bad-mode' },
    projects: {},
  }), /Trae CLI 权限档位无效/);
});

test('renderer wiring contains both new engines, neutral queue aria-label, scroll cap, and no Antigravity mislabeling', () => {
  const root = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'renderer', 'styles.css'), 'utf8');
  const panel = fs.readFileSync(path.join(root, 'renderer', 'ai-panel.js'), 'utf8');
  const settings = fs.readFileSync(path.join(root, 'renderer', 'settings.js'), 'utf8');
  const approval = fs.readFileSync(path.join(root, 'renderer', 'ai-approval.js'), 'utf8');
  const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
  const pkgCheck = fs.readFileSync(path.join(root, 'scripts', 'check-package.js'), 'utf8');

  assert.match(html, /value="trae-cli">Trae（CLI）<\/option>/);
  assert.match(html, /value="workbuddy-cli">WorkBuddy（CLI）<\/option>/);
  assert.match(html, /id="ai-input-queue"[^>]*aria-label="待发消息队列"/);
  assert.match(css, /max-height:\s*min\(360px,\s*calc\(100vh\s*-\s*180px\)\)/);
  assert.match(css, /#ai-attach\[aria-disabled="true"\]/);
  assert.match(panel, /id: 'trae-cli'/);
  assert.match(panel, /id: 'workbuddy-cli'/);
  assert.match(panel, /插至队首/);
  assert.match(panel, /onAcpEvent/);
  assert.match(panel, /function changeAcpOption\(/);
  assert.match(panel, /function refreshAcpCatalog\(/);
  assert.match(panel, /function acpSessionsForHist\(/);
  assert.match(panel, /function renderAcpInputUI\(/);
  assert.match(settings, /id="ai-cfg-trae-wrap"/);
  assert.match(settings, /id="ai-cfg-workbuddy-wrap"/);
  assert.match(settings, /id="ai-cfg-workbuddy-env"/);
  assert.match(settings, /id="ai-cfg-cli-idle"/);
  assert.match(preload, /setCliIdleTimeout:/);
  const mainSrc = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.match(mainSrc, /ipcMain\.handle\('ai:cli-idle-timeout',\s*\(e,\s*minutes\)\s*=>\s*\{\s*try\s*\{\s*aiSender\(e\);/);
  assert.match(mainSrc, /get connectionIdleMs\(\)\s*\{\s*return currentCliIdleMs\(\);\s*\}/);
  assert.doesNotMatch(mainSrc, /connectionIdleMs:.*24 \* 60 \* 60 \* 1000/);
  assert.match(settings, /id="ai-trae-login" class="tb-btn set-ghost-btn set-btn-sm">终端登录<\/button>/);
  assert.match(settings, /id="ai-trae-sandbox" class="tb-btn set-ghost-btn set-btn-sm">打开 CLI 终端<\/button>/);
  assert.match(settings, /id="ai-workbuddy-login" class="tb-btn set-ghost-btn set-btn-sm">终端登录<\/button>/);
  assert.match(panel, /getAcpState:\s*\(engine\)\s*=>/);
  assert.match(settings, /traePermission:\s*'workspace-auto'/);
  assert.match(settings, /workbuddyPermission:\s*'full-access'/);
  assert.match(approval, /data\.type === 'acp'/);
  assert.match(approval, /data\.traeChanged/);
  assert.match(approval, /data\.workbuddyChanged/);
  assert.match(pkgCheck, /src\/main\/acp\/acp-cli-daemon\.js/);
  assert.equal(typeof createUI, 'function');
  assert.ok(os.tmpdir().length > 0);
});
