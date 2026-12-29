'use strict';

const MODES = Object.freeze(['ask', 'workspace-auto', 'full-access']);
const defaultMode = 'ask';

const LABELS = Object.freeze({
  ask: '按操作确认',
  'workspace-auto': '工作区自动',
  'full-access': '完全权限',
});

const ELEVATED_ACP_MODES = new Set([
  'bypass_permissions',
  'bypasspermissions',
  'fullaccess',
  'full-access',
  'full_access',
  'yolo',
  'dontask',
  'dont_ask',
  'danger-full-access',
  'danger_full_access',
]);

function valid(mode) {
  return typeof mode === 'string' && MODES.includes(mode);
}

function rank(mode) {
  const idx = MODES.indexOf(mode);
  return idx >= 0 ? idx : 0;
}

function describe(mode) {
  const safe = valid(mode) ? mode : defaultMode;
  return {
    mode: safe,
    label: LABELS[safe],
    autoWorkspace: safe === 'workspace-auto' || safe === 'full-access',
    skipPermissions: safe === 'full-access',
  };
}

function isElevatedAcpMode(modeId) {
  if (typeof modeId !== 'string') return false;
  const key = modeId.trim().toLowerCase();
  if (!key) return false;
  return ELEVATED_ACP_MODES.has(key) || /bypass|full[_-]?access|yolo|dont[_-]?ask/.test(key);
}

module.exports = {
  MODES,
  LABELS,
  defaultMode,
  valid,
  rank,
  describe,
  isElevatedAcpMode,
};
