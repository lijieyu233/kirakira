// src/main/browser/browser-permissions.js —— 内置浏览器会话权限白名单与 window.open 协议治理
'use strict';

// 仅放行无害且高频需要的网页权限；摄像头/麦克风/定位/通知/剪贴板读取/外部协议等默认拒绝，
// 防止任意网页在无提示状态下静默获取敏感能力。
const ALLOWED_PERMISSIONS = new Set([
  'fullscreen',
  'clipboard-sanitized-write',
]);

// window.open 允许交给系统外部打开的非网页协议白名单（拒绝 file: / ms-msdt: / smb: 等任意 scheme）。
const SAFE_EXTERNAL_PROTOCOLS = new Set([
  'mailto:',
  'tel:',
]);

const boundSessions = new WeakSet();

function isPermissionAllowed(permission) {
  return typeof permission === 'string' && ALLOWED_PERMISSIONS.has(permission);
}

function bindSessionPermissions(ses) {
  if (!ses || typeof ses !== 'object' || boundSessions.has(ses)) return false;
  boundSessions.add(ses);
  if (typeof ses.setPermissionRequestHandler === 'function') {
    ses.setPermissionRequestHandler((_webContents, permission, callback) => {
      try { callback(isPermissionAllowed(permission)); } catch {}
    });
  }
  if (typeof ses.setPermissionCheckHandler === 'function') {
    ses.setPermissionCheckHandler((_webContents, permission) => isPermissionAllowed(permission));
  }
  return true;
}

function parseProtocol(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    return new URL(trimmed).protocol.toLowerCase();
  } catch {
    return '';
  }
}

// 统一分类 window.open 目标地址：
// 1. http:/https: → 交给宿主在内置浏览器新标签打开；
// 2. file: → 仅当来源页面本身也是 file: 协议时允许，严禁远端网页通过 window.open('file:...') 窥探/打开本地文件；
// 3. mailto:/tel: → 允许交给系统默认程序；
// 4. 其余任意协议（javascript:/data:/ms-msdt:/smb: 等）一律拒绝。
function classifyWindowOpenUrl(targetUrl, openerUrl = '') {
  const raw = typeof targetUrl === 'string' ? targetUrl.trim() : '';
  if (!raw) return { action: 'deny', url: '' };
  const proto = parseProtocol(raw);
  if (!proto) return { action: 'deny', url: raw };
  if (proto === 'http:' || proto === 'https:') {
    return { action: 'new-tab', url: raw };
  }
  if (proto === 'file:') {
    const openerProto = parseProtocol(openerUrl);
    if (openerProto === 'file:') return { action: 'new-tab', url: raw };
    return { action: 'deny', url: raw };
  }
  if (SAFE_EXTERNAL_PROTOCOLS.has(proto)) {
    return { action: 'open-external', url: raw };
  }
  return { action: 'deny', url: raw };
}

module.exports = {
  ALLOWED_PERMISSIONS,
  SAFE_EXTERNAL_PROTOCOLS,
  isPermissionAllowed,
  bindSessionPermissions,
  classifyWindowOpenUrl,
};
