// project-hub-ops.js —— 项目中枢与端口监控的 IPC 通道清单（同 launch-ops.js 模式）
// main.js 按这张表生成 project-hub:* handler；preload.js 显式暴露同名分组。
module.exports = [
  { ch: 'load', op: 'load' },
  { ch: 'save', op: 'save' },
  { ch: 'scan', op: 'scan' },
  { ch: 'git-refresh', op: 'gitRefresh' },
  { ch: 'ports', op: 'ports' },
  { ch: 'kill-external', op: 'killExternal' },
  { ch: 'analyze-launch', op: 'analyzeLaunch' },
  { ch: 'paths', op: 'paths' },
];
