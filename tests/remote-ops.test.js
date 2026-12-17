// 注入防护自检：参数白名单 + 引号转义
const Ops = require('../src/main/remote/remote-ops.js');

const cases = [
  // [动作, 参数, 期望]
  ['docker.restart', { name: 'x`id`' }, 'block'],
  ['docker.restart', { name: 'x$(id)' }, 'block'],
  ['docker.restart', { name: "x'; id" }, 'block'],
  ['docker.restart', { name: 'x; rm -rf /' }, 'block'],
  ['docker.restart', { name: 'a b' }, 'block'],
  ['docker.restart', { name: '' }, 'block'],
  ['systemd.restart', { unit: 'x.service; reboot' }, 'block'],
  ['systemd.restart', { unit: 'notaservice' }, 'block'],
  ['proc.kill', { pid: '1' }, 'block'],
  ['proc.kill', { pid: '0' }, 'block'],
  ['proc.kill', { pid: 'abc' }, 'block'],
  ['proc.kill', { pid: '12; id' }, 'block'],
  ['disk.usage', { path: '/tmp && rm -rf /' }, 'block'],
  ['disk.usage', { path: 'relative/path' }, 'block'],
  ['disk.usage', { path: '/tmp\nrm -rf /' }, 'block'],
  ['disk.vacuumJournal', { size: '1G; reboot' }, 'block'],
  ['disk.vacuumJournal', { size: '200' }, 'block'],
  ['nope.action', {}, 'block'],
  // 合法输入必须通过
  ['docker.restart', { name: 'smart-gallery-api' }, 'ok'],
  ['docker.restart', { name: 'a_b.c-d' }, 'ok'],
  ['systemd.restart', { unit: 'mcsm-web.service' }, 'ok'],
  ['proc.kill', { pid: '65411' }, 'ok'],
  ['disk.usage', { path: '/home/ubuntu' }, 'ok'],
  ['disk.vacuumJournal', { size: '200M' }, 'ok'],
  ['docker.logs', { name: 'gitea', tail: 200 }, 'ok'],
  ['proc.detail', { pid: '923' }, 'ok'],
  // 一期新增动作白名单与注入拦截
  ['docker.pause', { name: 'web' }, 'ok'],
  ['docker.unpause', { name: 'web' }, 'ok'],
  ['docker.unpause', { name: 'web; id' }, 'block'],
  ['docker.pruneImages', {}, 'ok'],
  ['docker.df', {}, 'ok'],
  ['sys.journal', { tail: 200 }, 'ok'],
  ['sys.journal', { tail: 200, priority: 'err' }, 'ok'],
  ['sys.journal', { tail: 200, priority: '0' }, 'ok'],
  ['sys.journal', { tail: 200, priority: 0 }, 'ok'],
  ['sys.journal', { tail: 200, priority: 'err; id' }, 'block'],
  ['sys.journal', { tail: 200, priority: '8' }, 'block'],
  ['sys.journal', { tail: 200, priority: '   ' }, 'block'],
  ['sys.dmesg', { tail: 200 }, 'ok'],
  ['cron.list', {}, 'ok'],
  ['systemd.timers', {}, 'ok'],
  ['systemd.timerStatus', { unit: 'logrotate.timer' }, 'ok'],
  ['systemd.timerStatus', { unit: 'apt-daily@1.timer' }, 'ok'],
  ['systemd.timerStatus', { unit: 'logrotate.service' }, 'block'],
  ['systemd.timerStatus', { unit: 'x.timer; reboot' }, 'block'],
  ['systemd.timerStatus', { unit: '' }, 'block'],
  ['gpu.status', {}, 'ok'],
];

let pass = 0, fail = 0;
for (const [action, args, expect] of cases) {
  let blocked = false, command = '', code = '';
  try { command = Ops.plan(action, args).command; }
  catch (e) { blocked = true; code = e.code; }
  const got = blocked ? 'block' : 'ok';
  if (got === expect) { pass++; console.log('ok  ' + action + ' ' + JSON.stringify(args) + ' → ' + (blocked ? '拒绝(' + code + ')' : '通过')); }
  else { fail++; console.log('FAIL ' + action + ' ' + JSON.stringify(args) + ' 期望 ' + expect + ' 实际 ' + got + ' ' + code + (command ? ' → ' + command : '')); }
}

// 命令行必须不含裸控制字符（换行/CR/NUL）
const allCommands = Object.keys(Ops.ACTIONS);
for (const action of allCommands) {
  try {
    const unit = action === 'systemd.timerStatus' ? 'x.timer' : 'x.service';
    const plan = Ops.plan(action, { name: 'x', unit, pid: '9', path: '/tmp', size: '200M', tail: 100, priority: 'err' });
    if (/[\0\r\n]/.test(plan.command)) { fail++; console.log('FAIL 动作 ' + action + ' 的命令含控制字符'); }
  } catch { /* 缺参数的动作跳过 */ }
}

// 读写权限分类必须严格准确
const readActions = [
  'docker.logs', 'docker.inspect', 'docker.df',
  'systemd.status', 'systemd.logs', 'systemd.isEnabled', 'systemd.timers', 'systemd.timerStatus',
  'proc.list', 'proc.detail',
  'disk.usage', 'disk.size', 'disk.bigFiles', 'disk.aptCache', 'disk.journalSize',
  'sys.journal', 'sys.dmesg', 'cron.list', 'gpu.status',
];
const writeActions = [
  'docker.start', 'docker.stop', 'docker.restart', 'docker.pause', 'docker.unpause', 'docker.remove', 'docker.pruneImages',
  'systemd.start', 'systemd.stop', 'systemd.restart', 'systemd.reload',
  'proc.kill', 'disk.cleanApt', 'disk.vacuumJournal',
];
for (const a of readActions) {
  if (Ops.isRead(a) === true) pass++;
  else { fail++; console.log('FAIL 期望只读动作：' + a); }
}
for (const a of writeActions) {
  if (Ops.isRead(a) === false) pass++;
  else { fail++; console.log('FAIL 期望写动作：' + a); }
}
if (Ops.isRead('unknown.action') === false) pass++;
else { fail++; console.log('FAIL 未知动作不得判为只读'); }

console.log('\n注入防护：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
