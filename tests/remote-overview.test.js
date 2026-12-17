// 概览页的「解析 + 渲染」单独测：真实采集要连服务器，但解析规则和卡片骨架
// 可以用固定样本验证。这里不起 Electron，只用 jsdom 加载 remote-panel.js。
const fs = require('fs'), path = require('path'), assert = require('assert/strict');
const { JSDOM } = require('jsdom');
const rendererDir = path.join(__dirname, '..', 'renderer');
const dom = new JSDOM(`<!doctype html><html><body>
  <div id="panel-remote"></div>
  <div id="remote-main"><div id="remote-overview"></div></div>
  <div id="remote-files" class="hidden"></div>
  <div id="remote-terminal-area" class="hidden"></div>
</body></html>`, { url: 'https://t.test', runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window;
let passed = 0;
const check = (name, ok) => { assert(ok, name); passed++; console.log('ok ' + name); };

// remote-panel.js 依赖一批全局（MI / Modal / esc / window.myIDE …），只测渲染的话给最小桩。
w.eval('var MI={toast(){},log(){},perf:(n,f)=>f()};var Modal={stack:[],prompt:async()=>null,confirm:async()=>false,hide(){},show(){}};'
  + 'function esc(s){return String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",\'"\':"&quot;"}[c]));}'
  + 'window.myIDE={remote:{snapshot:async()=>({ok:true,data:{sessions:[],jobs:[]}}),load:async()=>({ok:true,data:{profiles:[]}}),onEvent:()=>()=>{}}};'
  + 'window.Viewer={openFile:async()=>{}};');
w.eval(fs.readFileSync(path.join(rendererDir, 'remote-panel.js'), 'utf8'));

const panel = w.RemotePanel;
check('RemotePanel 暴露 renderOverview 供自检调用', typeof panel.renderOverview === 'function');

// ① 空数据：应显示空态，不抛错
panel.renderOverview(null);
const host = w.document.getElementById('remote-overview');
check('空数据渲染成空态提示', /连接服务器后查看概览/.test(host.textContent));

// ② 完整样本：七张卡片、三条进度条、阈值配色
const sample = {
  os: { name: 'Ubuntu 22.04.3 LTS', id: 'ubuntu', version: '22.04' },
  kernel: { release: '6.8.0-45', arch: 'x86_64', hostname: 'prod-01', serverTime: 1700000000 },
  cpu: { cores: 4, load: [0.42, 0.31, 0.22], usage: { idle: 150, total: 300 } },
  memory: { total: 8 * 1024 ** 3, used: 3.2 * 1024 ** 3, available: 4.8 * 1024 ** 3, swapTotal: 2 * 1024 ** 3, swapUsed: 0.1 * 1024 ** 3 },
  uptime: 86400 * 3 + 3600 * 5,
  disks: [{ fs: '/dev/sda1', mount: '/', total: 100 * 1024 ** 3, used: 52 * 1024 ** 3, percent: 52 }],
  listen: [{ proto: 'tcp', address: '0.0.0.0', port: 22, process: 'sshd', pid: 1234 }],
  services: [{ unit: 'ssh.service', active: 'active', sub: 'running', description: 'OpenBSD Secure Shell server' }],
  docker: [{ name: 'web', image: 'nginx:1.25', status: 'Up 3 days' }],
  du: [{ bytes: 1024 ** 3, path: '/home/u/projects' }],
  dockerSupported: true,
};
panel.renderOverview(sample);
// 2026-12 极简通铺重构：去掉厚圆角套盒 .remote-ov-card 与冗余「资源监控/服务器对象」大标题，
// 改为顶部 1 行 4 格指标带（.remote-ov-band）+ 下方单行工具条与粘性操作列表（.remote-ops）。
check('去圆角套盒：使用通铺 .remote-ov-band 与 .remote-ops，不再画 .remote-ov-card',
  host.querySelectorAll('.remote-ov-card').length === 0
  && !!host.querySelector('.remote-ov-band')
  && !!host.querySelector('.remote-ops'));
check('砍掉冗余大标题（资源监控 / 服务器对象 / 写操作会先确认）',
  !/资源监控/.test(host.textContent)
  && !/服务器对象/.test(host.textContent)
  && !/写操作会先确认/.test(host.textContent));
check('单列通铺布局（不再有右侧列）',
  !!host.querySelector('.remote-ov-grid.single') && !host.querySelector('.remote-ov-col.side'));
check('单行工具条 .remote-ops-bar 内含八个分类与筛选控件',
  !!host.querySelector('.remote-ops-bar .remote-ops-segs')
  && !!host.querySelector('.remote-ops-bar .remote-ops-tools')
  && ['Docker', '服务', '进程', '端口', '磁盘', '定时任务', '日志', '系统']
    .every(name => new RegExp(name).test(host.querySelector('.remote-ops-segs')?.textContent || '')));
check('不再有「目录」分类（已合并进磁盘）',
  !/目录/.test(host.querySelector('.remote-ops-segs')?.textContent || ''),
  host.querySelector('.remote-ops-segs')?.textContent);
check('CPU/内存/磁盘三格进度条都有宽度（网卡无百分比条）',
  [...host.querySelectorAll('.remote-ov-mini-bar>i')].map(e => e.style.width).join(',') === '50%,40%,52%');
check('CPU 由 /proc/stat 算出 50% 使用率', /50%/.test(host.querySelector('.remote-ov-mini').textContent));
check('内存显示 3.2 GB 与总量',
  /3\.2 GB/.test(host.textContent) && /8 GB/.test(host.textContent));
check('运行时长格式化为「3 天 5 小时」', /3 天 5 小时/.test(host.textContent));
// 「系统」分类里才有发行版/内核/架构/主机名（默认显示的是服务分类）
panel.renderOverview(sample, 'sys');
check('系统分类含发行版/内核/架构/主机名',
  /Ubuntu 22\.04\.3 LTS/.test(host.textContent) && /6\.8\.0-45/.test(host.textContent)
  && /x86_64/.test(host.textContent) && /prod-01/.test(host.textContent));
panel.renderOverview(sample);
panel.renderOverview(sample, 'port');
check('端口分类显示端口号与进程名',
  /22/.test(host.querySelector('.remote-ops-list')?.textContent || '')
  && /sshd/.test(host.querySelector('.remote-ops-list')?.textContent || ''));
panel.renderOverview(sample);

// ③ 阈值配色：95% 应该是 critical
panel.renderOverview({ ...sample, memory: { ...sample.memory, used: 7.8 * 1024 ** 3 } });
const levels = [...host.querySelectorAll('.remote-ov-mini')].map(e => e.dataset.level);
check('内存 97% 触发 critical 配色', levels.includes('critical'));

// ④ 没装 Docker：不画 Docker 卡片（而不是留空卡片）
panel.renderOverview({ ...sample, docker: [], dockerSupported: false });
check('没有容器时不画 Docker 卡片', !/Docker 容器/.test(host.textContent));

// ⑫ 布局：顶部 1 行 4 格指标带（CPU/内存/磁盘/网卡）在运维台上方。
const gridEl = host.querySelector('.remote-ov-grid.single');
const bandEl = gridEl?.querySelector('.remote-ov-band');
const opsSectionEl = gridEl?.querySelector('.remote-ops');
check('极简指标带在运维台上方',
  !!bandEl && !!opsSectionEl && bandEl.compareDocumentPosition(opsSectionEl) === 4);
check('顶部指标带为 1 行 4 格（CPU/内存/磁盘/网卡）',
  host.querySelectorAll('.remote-ov-band .remote-ov-mini').length === 4
  && ['CPU', '内存', '磁盘', '网卡'].every((t, i) => host.querySelectorAll('.remote-ov-mini')[i]?.textContent.includes(t)));
const cssNow = fs.readFileSync(path.join(rendererDir, 'remote.css'), 'utf8');
check('指标带采用通铺 1px 发丝线分层与 4 列网格',
  /\.remote-ov-minis\s*\{[^}]*repeat\(4,\s*minmax\(0,\s*1fr\)\)/.test(cssNow)
  && /#remote-overview\s*\{[^}]*padding:\s*0/.test(cssNow)
  && /\.remote-ov-band\s*\{[^}]*background:\s*var\(--bg-panel\)/.test(cssNow));

// ⑬ 交互：每一行都带得动后续操作所需的数据属性。
// 前置：前面几条测试会用「无 Docker」「空字段」等变体重渲染同一个 host，
// 所以这里必须先用完整样本再渲染一次，否则读到的是残局（Docker 行就没了）。
panel.renderOverview(sample);
check('disk 分类列挂载分区、支持浏览/目录占比/大文件及维护项，du 兼容转跳 disk', (() => {
  panel.renderOverview(sample, 'disk');
  const diskText = host.querySelector('#remote-ops-list')?.textContent || '';
  const hasPart = diskText.includes('/') && diskText.includes('/dev/sda1') && !!host.querySelector('[data-ov-browse="/"]');
  const hasActs = !!host.querySelector('[data-ops-run="disk.usage"]') && !!host.querySelector('[data-ops-run="disk.bigFiles"]');
  const hasMaint = !!host.querySelector('[data-ops-run="disk.cleanApt"][data-ops-probe="disk.aptCache"]')
    && !!host.querySelector('[data-ops-run="disk.vacuumJournal"][data-ops-probe="disk.journalSize"]')
    && !!host.querySelector('[data-ops-run="docker.pruneImages"][data-ops-probe="docker.df"]');
  panel.renderOverview(sample, 'du');
  const duRedirectOk = /磁盘/.test(host.querySelector('.remote-ops-segs .active')?.textContent || '')
    && host.querySelectorAll('#remote-ops-list .remote-ops-row').length >= 1;
  panel.renderOverview(sample, 'docker');
  return hasPart && hasActs && hasMaint && duRedirectOk;
})());
check('Docker 对象有运维按钮（日志/重启等）',
  host.querySelectorAll('[data-ops-run^="docker."]').length >= 1);
check('端口分类行带 PID 列', (() => {
  panel.renderOverview(sample, 'port');
  const heads = host.querySelector('.remote-ops-thead')?.textContent || '';
  const list = host.querySelector('.remote-ops-list')?.textContent || '';
  // PID 现在是独立一列（表头有 PID，行里是裸数字）
  const ok = /PID/.test(heads) && list.includes('22') && list.includes('sshd');
  panel.renderOverview(sample); return ok;
})());
panel.renderOverview(sample, 'svc');
const svcActions = [...host.querySelectorAll('.remote-ops-act')]
  .map(b => b.dataset.opsRun).filter(Boolean);
check('服务分类带操作按钮与「更多」',
  svcActions.includes('systemd.restart') && svcActions.includes('systemd.status')
  && host.querySelectorAll('[data-ops-more]').length >= 1);
panel.renderOverview(sample);
// 2026-10-28：原来的「可点行」用 data-ov-* + is-clickable 标记，
// 现在改为运维台的真实按钮，点击目标明确、可键盘聚焦，比整行可点更清楚。
check('运维台按钮可聚焦（键盘可达）',
  !!host.querySelector('button.remote-ops-act')) ;

// ⑭ 网速：两次采样做差
check('资源卡显示入站/出站速率', /入站/.test(host.textContent) && /出站/.test(host.textContent));


// ⑤ 关键：缺字段不崩
panel.renderOverview({ os: {}, kernel: {}, cpu: {}, memory: {}, disks: [], listen: [], services: [], docker: [], du: [] });
check('字段大量缺失时仍能渲染（服务端采集失败也不炸界面）',
  !!host.querySelector('.remote-ov-band') && !!host.querySelector('.remote-ops'));

// ⑥ 回归：viewer 写回远程后调用的刷新入口必须真实存在。
// 之前写的是 RemotePanel.refreshActive（不存在），可选链把错误吞了，刷新从未发生。
check('RemotePanel 导出 refresh（viewer 写回后靠它刷新，之前调了个不存在的名字）',
  typeof panel.refresh === 'function');
check('RemotePanel 导出 loadOverview', typeof panel.loadOverview === 'function');

// ⑦ 回归：概览轮询在断开/隐藏时必须停 —— syncVisible(false) 不可抛错
panel.syncVisible(false);
check('syncVisible(false) 不抛错（会顺带停掉概览轮询）', true);
panel.syncVisible(true);

// ⑧ 回归：#remote-notice 不能只在 .error 时可见。
// 原来 `#remote-notice{display:none}` + `.error{display:block}`，导致所有成功
// 提示（如「已打开 xx；保存后会自动传回服务器」）永远不显示 —— 用户点「编辑
// 远程文件」看不到任何反馈，以为功能没生效。
const css = fs.readFileSync(path.join(rendererDir, 'remote.css'), 'utf8');
const noticeRule = (css.match(/#remote-notice\s*\{[^}]*\}/) || [''])[0];
check('#remote-notice 默认可见（不是 display:none）', /display:\s*block/.test(noticeRule) || !/display:\s*none/.test(noticeRule));
check('#remote-notice 空内容时收起（:empty）', /#remote-notice:empty/.test(css));

// ⑨ 回归：打开文件时必须让远程面板让位。
// #remote-main 是 position:absolute;inset:0;z-index:40，不让位就整块盖住编辑器 ——
// 用户点「编辑远程文件」后只看得到远程面板，以为编辑没弹出（就是用户截图的现象）。
const viewerSrc = fs.readFileSync(path.join(rendererDir, 'viewer.js'), 'utf8');
const callSites = (viewerSrc.match(/App\.backToEditor\(\)/g) || []).length;
check('viewer 里有多处「打开文件先让工具让位」的调用点', callSites >= 3);
check('让位名单包含 remote（单条件多选一写法）', /'bookshelf',\s*'remote'/.test(viewerSrc));
check('让位名单包含 remote（|| 串联写法）', /tool === 'bookshelf' \|\| tool === 'remote'/.test(viewerSrc));
check('让位后仍能通过工具栏切回远程面板（backToEditor 只改 activeTool）',
  /activeTool === 'remote'/.test(fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8')));

// ⑩ 复用成熟主编辑区 Viewer：editEntry 通过 remote:// 虚拟路径直连 Viewer.openFile（同时保留 openRemoteEditor 兼容导出）。
const panelSrc = fs.readFileSync(path.join(rendererDir, 'remote-panel.js'), 'utf8');
check('存在 openRemoteEditor 弹框兼容入口', /async function openRemoteEditor/.test(panelSrc));
check('editEntry 统一复用 Viewer.openFile(remote://) 打开远程文件与图片预览',
  /Viewer\.openFile\(virtual/.test(panelSrc) && !/RemoteEditorTabs/.test(panelSrc));
check('RemotePanel 导出 getSessionName 与 locateRemotePath 供主编辑区「返回远程」联动',
  typeof panel.getSessionName === 'function' && typeof panel.locateRemotePath === 'function');
// CSS：必须用 .modal-panel.re-box 双类，否则被 .modal-panel 的 560px 压回去
const cssSrc = fs.readFileSync(path.join(rendererDir, 'remote.css'), 'utf8');
check('弹框尺寸用双类选择器覆盖 .modal-panel', /\.modal-panel\.re-box\s*\{/.test(cssSrc));
const boxRule = (cssSrc.match(/\.modal-panel\.re-box\s*\{[^}]*\}/) || [''])[0];
check('弹框宽度不再是 560px', /width:\s*min\(72vw,\s*1040px\)/.test(boxRule));
check('弹框高度用视口比例', /height:\s*min\(76vh,\s*760px\)/.test(boxRule));
check('motion.css 不再对 .remote-ov-card 施加悬停位移或点击缩放抖动',
  !/remote-ov-card/.test(fs.readFileSync(path.join(rendererDir, 'motion.css'), 'utf8')));

// ⑪ 回归：CodeEditor.create 的 canEdit 必须是函数，不是布尔值。
// code-editor.js 里写的是 `opts.canEdit && !opts.canEdit()`；传 true 会抛
// "opts.canEdit is not a function"，弹框打开即报错（实测就是这个错误）。
check('弹框把 canEdit 传成函数（不是 true）', /canEdit:\s*\(\)\s*=>\s*true/.test(panelSrc));
check('弹框没有把 canEdit 传成布尔值', !/canEdit:\s*true/.test(panelSrc));
check('onSave 走 saveOnce（避免与 keydown 重复写入）', /onSave:\s*\(\)\s*=>\s*\{\s*void saveOnce\(\)/.test(panelSrc));
check('保存按钮也走 saveOnce', /action === 'save'\) void saveOnce\(\)/.test(panelSrc));
check('CodeMirror 不可用时有 textarea 兜底', /re-textarea/.test(panelSrc));

// ⑫ 顶部告警带（2026-10-29 P1-2，方案 241 §3.5）
// 只在有异常时出现；每项可点，点了切到对应分类并自动勾「只看异常」。
const badSample = {
  ...sample,
  docker: [
    { name: 'web', image: 'nginx:1.25', status: 'Up 3 days' },
    { name: 'cron', image: 'busybox', status: 'Exited (1) 2 hours ago' },
    { name: 'db', image: 'postgres:16', status: 'Up 1 day', health: 'unhealthy' },
  ],
  services: [
    { unit: 'ssh.service', active: 'active', sub: 'running', description: 'ssh' },
    { unit: 'bad.service', active: 'failed', sub: 'failed', description: 'broken' },
  ],
  disks: [{ fs: '/dev/sda1', mount: '/', total: 100 * 1024 ** 3, used: 95 * 1024 ** 3, percent: 95 }],
};

// 无异常时：槽位在但内容为空（CSS :empty 让整条不占高度）
panel.renderOverview(sample);
const quietBand = host.querySelector('#remote-ov-alert');
check('无异常时告警带不显示任何项',
  !!quietBand && quietBand.textContent.trim() === '' && quietBand.querySelectorAll('[data-alert-cat]').length === 0);

panel.renderOverview(badSample);
const band = host.querySelector('#remote-ov-alert');
check('有异常时出现告警带', !!band && /⚠/.test(band.textContent || ''));
// 异常容器：cron 非 0 退出 + db 不健康 = 2 个（web 正常不计）
check('告警带统计 2 个容器异常', /2 个容器异常/.test(band.textContent));
check('告警带统计 1 个服务失败', /1 个服务失败/.test(band.textContent));
check('磁盘达到 90% 时进入告警带', /95%/.test(band.textContent) && /剩余/.test(band.textContent));
check('每条告警可点（带 data-alert-cat）',
  band.querySelectorAll('[data-alert-cat]').length === 3);

// 点「容器异常」→ 切到 Docker 分类 + 自动勾上只看异常
const bandDocker = [...band.querySelectorAll('[data-alert-cat]')].find(b => b.dataset.alertCat === 'docker');
bandDocker.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
check('点告警项切到 Docker 分类',
  /Docker/.test(host.querySelector('.remote-ops-segs .active')?.textContent || ''));
check('点告警项自动勾上「只看异常」',
  host.querySelector('[data-ops-onlybad]')?.checked === true);
check('只看异常后列表只剩 2 条异常容器',
  host.querySelectorAll('#remote-ops-list .remote-ops-row').length === 2);

// 告警带与列表的「异常」判据必须一致，否则会出现「说 2 个、点进去是空」
check('告警带计数与筛选出的行数一致（2 = 2）',
  /2 个容器异常/.test(host.querySelector('#remote-ov-alert').textContent)
  && host.querySelectorAll('#remote-ops-list .remote-ops-row').length === 2);

// ⑬ 分组折叠（2026-10-29 P1-2，方案 241 §4.3）
const svcSample = {
  ...sample,
  docker: [],
  services: [
    { unit: 'a.service', active: 'active', sub: 'running', description: 'A' },
    { unit: 'b.service', active: 'active', sub: 'running', description: 'B' },
    { unit: 'c.service', active: 'inactive', sub: 'dead', description: 'C' },
    { unit: 'd.service', active: 'failed', sub: 'failed', description: 'D' },
  ],
};
// 先把「服务」分类的只看异常关掉（上一步点告警时改的是 docker 的，这里保险起见重置）
panel.renderOverview(svcSample, 'svc');
const groupHeads = [...host.querySelectorAll('.remote-ops-group')];
const groupText = groupHeads.map(g => g.textContent.replace(/\s+/g, ''));
check('服务按状态分成三组（失败 / 运行中 / 已停止）', groupHeads.length === 3, );
check('组名含失败、运行中、已停止',
  groupText.some(t => /失败/.test(t)) && groupText.some(t => /运行中/.test(t)) && groupText.some(t => /已停止/.test(t)));
check('异常组排在最前（问题一眼可见）', /失败/.test(groupText[0]));
check('组头带成员计数', groupText.some(t => /运行中2/.test(t)));
check('分组不影响行总数（4 条都在）',
  host.querySelectorAll('#remote-ops-list .remote-ops-row').length === 4);

// 收起「运行中」组：行少 2 条，组头仍在（还能再展开）
const runningHead = groupHeads.find(g => /运行中/.test(g.textContent));
const runningKey = runningHead.dataset.opsGroup;
runningHead.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
check('收起一组后该组的行消失',
  host.querySelectorAll('#remote-ops-list .remote-ops-row').length === 2);
check('收起后组头依然在（可再展开）',
  host.querySelectorAll('.remote-ops-group').length === 3);
const collapsedHead = host.querySelector('[data-ops-group="' + runningKey + '"]');
check('收起的组头标记为 is-collapsed', collapsedHead.classList.contains('is-collapsed'));
check('收起的组头 aria-expanded=false', collapsedHead.getAttribute('aria-expanded') === 'false');

// 再点一次展开
collapsedHead.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
check('再点组头能展开回来',
  host.querySelectorAll('#remote-ops-list .remote-ops-row').length === 4);

// 折叠状态按分类隔离：切到 Docker 不受影响，且 Docker 本身不分组
panel.renderOverview(badSample, 'docker');
check('Docker 分类不分组（没有组头）',
  host.querySelectorAll('.remote-ops-group').length === 0);

// 进程分类：内核线程默认收起（否则真实进程会被淹没）
const procSample = {
  ...sample,
  docker: [],
  services: [],
  procs: [
    { pid: 1, comm: 'systemd', cpu: 0.1, mem: 0.2, args: '/sbin/init' },
    { pid: 2, comm: 'kthreadd', cpu: 0, mem: 0, args: '[kthreadd]', kernelThread: true },
    { pid: 3, comm: 'kworker/0:0', cpu: 0, mem: 0, args: '[kworker/0:0]', kernelThread: true },
    { pid: 42, comm: 'node', cpu: 88, mem: 9, args: 'node server.js' },
  ],
};
panel.renderOverview(procSample, 'proc');
const procGroups = [...host.querySelectorAll('.remote-ops-group')].map(g => g.textContent.replace(/\s+/g, ''));
check('进程按状态分组（高占用 / 运行中 / 内核线程）', procGroups.length === 3);
check('内核线程组默认收起',
  host.querySelector('[data-ops-group="proc:内核线程"]')?.classList.contains('is-collapsed') === true);
check('默认收起后只渲染非内核线程的 2 条',
  host.querySelectorAll('#remote-ops-list .remote-ops-row').length === 2);

// ⑭ 分组 + 增量刷新必须共存（2026-10-29）
// 风险点：折叠的组不渲染行，若增量补丁拿「全量行」对比就会永远不相等，
// 等于每次都全量重建 —— 「刷新不打断」直接失效。这里用「节点实例是否被保留」
// 来证明走的是补丁路径，同时验证收起组的计数仍会更新。
panel.renderOverview(svcSample, 'svc');
const runningHead2 = [...host.querySelectorAll('.remote-ops-group')].find(g => /运行中/.test(g.textContent));
runningHead2.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));   // 收起运行中组
const beforeNode = host.querySelector('#remote-ops-list .remote-ops-row');
beforeNode.__marker = 'keep-me';

// 收起组里少了一个服务：可见行没变（都被收着），只有计数该变
const svcSlim = {
  ...svcSample,
  services: [
    { unit: 'a.service', active: 'active', sub: 'running', description: 'A' },
    { unit: 'c.service', active: 'inactive', sub: 'dead', description: 'C' },
    { unit: 'd.service', active: 'failed', sub: 'failed', description: 'D' },
  ],
};
panel.renderOverview(svcSlim, 'svc');
check('分组下结构未变时走增量补丁（节点实例被保留）',
  host.querySelector('#remote-ops-list .remote-ops-row')?.__marker === 'keep-me');
check('收起组的计数跟着更新（运行中 2 → 1）',
  /运行中1/.test([...host.querySelectorAll('.remote-ops-group')]
    .find(g => /运行中/.test(g.textContent))?.textContent.replace(/\s+/g, '') || ''));

// ⑮ 表格横向滚动 + CPU 口径（2026-10-29，用户截图圈出的两处）
// ① 表头与列表必须在同一个横向滚动容器里：列宽固定且 flex-shrink: 0，
//    窗口窄时原来各列直接重叠（「内存端口」「运行时长 命令行」糊成一片）。
panel.renderOverview(procSample, 'proc');
const scroll = host.querySelector('.remote-ops-scroll');
check('表头与列表在同一个横向滚动容器内',
  !!scroll && !!scroll.querySelector('.remote-ops-thead') && !!scroll.querySelector('#remote-ops-list'));

// ② ps 的 %CPU 按核心累计，可超 100%。数值照实显示，但 title 要说明「≈几核」，
//    否则 199.0% 会被当成算错。
panel.renderOverview({
  ...procSample,
  cpu: { cores: 4, load: [1, 1, 1], usage: { idle: 100, total: 400 } },
  procs: [
    { pid: 3036595, comm: 'WebContent', cpu: 199, mem: 7, rss: 261, etime: '4-07:09', args: '(无命令行)', kernelThread: false },
  ],
}, 'proc');
const cpuCell = [...host.querySelectorAll('#remote-ops-list .remote-ops-td')]
  .find(el => el.textContent === '199.0%');
check('CPU 超过 100% 时数值照实显示', !!cpuCell);
check('CPU 超 100% 的 title 说明「按核心累计」',
  /≈\s*2\.0\s*核/.test(cpuCell?.title || '') && /共 4 核/.test(cpuCell?.title || ''),
  cpuCell?.title);

// ⑯ 「内存」列在三个分类里必须含义一致（2026-10-29 用户指出）
// 原来 Docker/服务显示 34.8 MB，进程却显示 7.0% —— 同一个列名两种含义。
// 现在统一为绝对大小；进程的百分比移到独立的「占比」列。
const headerOf = () => [...host.querySelectorAll('.remote-ops-th')].map(e => e.textContent.replace(/\s+/g, ''));

panel.renderOverview(badSample, 'docker');
const dockerHead = headerOf();
check('Docker 表头有「内存」列', dockerHead.some(t => t.startsWith('内存')), dockerHead.join('|'));

panel.renderOverview({ ...badSample, services: badSample.services }, 'svc');
const svcHead = headerOf();
check('服务表头有「内存」列', svcHead.some(t => t.startsWith('内存')), svcHead.join('|'));

// 进程样本必须带 rss（常驻字节）与 mem（百分比），否则「内存」列显示 —，
// 就验证不到「这一列是大小而不是百分比」这件事。
panel.renderOverview({
  ...procSample,
  procs: [{ pid: 42, comm: 'node', cpu: 88, mem: 9, rss: 1024 * 1024, etime: '3:12:40', args: 'node server.js' }],
}, 'proc');
const procHead = headerOf();
check('进程表头同时有「内存」与「占比」两列',
  procHead.some(t => t.startsWith('内存')) && procHead.some(t => t.startsWith('占比')), procHead.join('|'));

// 进程「内存」列显示的是大小（含单位），不是百分比
const procRow = host.querySelector('#remote-ops-list .remote-ops-row');
const procCells = [...procRow.querySelectorAll('.remote-ops-td')].map(e => e.textContent.trim());
check('进程「内存」列显示大小（带单位）',
  procCells.some(t => /^\d+(\.\d+)?\s*(B|KB|MB|GB)$/.test(t)), procCells.join('|'));
check('进程「占比」列显示百分比',
  procCells.some(t => /^\d+(\.\d+)?%$/.test(t)), procCells.join('|'));

// ⑰ 进程运行时长要中文化（ps 的 `4-11:00:23` → 「4 天 11 小时」）
// 表头里 Docker/服务/进程都是中文时长，只有进程原来照搬 ps 的机器格式。
panel.renderOverview({
  ...procSample,
  // 换个 pid：同键行会走「增量补丁」复用旧 DOM（结构没变），拿到的仍是上一段样本的文本，
  // 这里要验证的是新数据渲染结果，所以让行键变化触发重建。
  procs: [{ pid: 999001, comm: 'java', cpu: 1, mem: 5, rss: 1024 * 1024, etime: '116-2:00:00', args: 'java -jar x' }],
}, 'proc');
const etimeRow = host.querySelector('#remote-ops-list .remote-ops-row');
// 按表头里「运行时长」的下标取单元格，别用「含天/小时」模糊查找 ——
// 那样会命中别的列（比如内存 1 GB 里的单位）而误判。
const etimeIdx = headerOf().indexOf('运行时长');
const etimeCells = [...etimeRow.querySelectorAll('.remote-ops-td')];
check('进程时长已中文化（116 天 2 小时）',
  /116 天 2 小时/.test(etimeCells[etimeIdx]?.textContent || ''),
  'idx=' + etimeIdx + ' text=' + (etimeCells[etimeIdx]?.textContent || ''));

// 内核线程没有命令行时不再显示「（无命令行）」占位
panel.renderOverview({
  ...procSample,
  procs: [{ pid: 7, comm: 'ksoftirqd/0', cpu: 199, mem: 7, rss: 264 * 1024, etime: '4-11:00:23', args: '', kernelThread: true }],
}, 'proc');
const ktRow = host.querySelector('#remote-ops-list .remote-ops-row');
check('内核线程的命令行列留空（不显示占位符）',
  !/（无命令行）/.test(ktRow?.textContent || ''), ktRow?.textContent.slice(0, 80));

// ⑱ 列名跨分类必须一致（2026-10-29 用户要求「把字段同步下名字」）
// 同一个含义在不同分类里用不同名字，用户得自己猜是不是同一回事。
// （磁盘 / 目录分类已在同日整体移除，这里只核对剩下的三类。）
const headersFor = (cat) => {
  const ov = { ...sample, docker: sample.docker, services: sample.services, procs: procSample.procs };
  panel.renderOverview(ov, cat);
  return [...host.querySelectorAll('.remote-ops-th')].map(e => e.textContent.replace(/\s+/g, '').replace(/[▾▴]/g, ''));
};
const hDocker = headersFor('docker');
const hSvc = headersFor('svc');
const hProc = headersFor('proc');

check('Docker / 服务 / 进程 都用「运行时长」（不再有「已运行」）',
  hDocker.includes('运行时长') && hSvc.includes('运行时长') && hProc.includes('运行时长'),
  'docker=' + hDocker.join('|') + ' svc=' + hSvc.join('|') + ' proc=' + hProc.join('|'));
check('不再出现列名「已运行」',
  ![...hDocker, ...hSvc, ...hProc].some(t => t.includes('已运行')));
check('三个分类的「内存」列名一致',
  hDocker.includes('内存') && hSvc.includes('内存') && hProc.includes('内存'));

// ⑲ 文件页大小格式化（2026-10-29 用户：「文件过大显示应该转为 G」）
// 原来写死 MB 封顶，7 GB 的 /data 显示成 7162.7 MB，/proc 那种 128 TiB 的
// 名义大小更是变成 134217712.1 MB —— 用户截图问「这个正常吗」。
const size = panel.__testDisplaySize;
check('displaySize 暴露给自检', typeof size === 'function');
check('大目录进位到 GB', size(7 * 1024 ** 3) === '7.0 GB', size(7 * 1024 ** 3));
check('7 GB 不再显示成 7162.7 MB', !/MB/.test(size(7162.7 * 1024 ** 2)), size(7162.7 * 1024 ** 2));
check('超大值进位到 TB', size(3 * 1024 ** 4) === '3.0 TB', size(3 * 1024 ** 4));
check('KB / MB / B 仍按原样',
  size(2048) === '2.0 KB' && size(5 * 1024 ** 2) === '5.0 MB' && size(12) === '12 B',
  [size(2048), size(5 * 1024 ** 2), size(12)].join('|'));
check('≥100 时取整不留小数（对齐原有排版）', size(150 * 1024 ** 2) === '150 MB', size(150 * 1024 ** 2));
check('0 与非法值不产生 NaN', size(0) === '0 B' && size(undefined) === '0 B' && size(NaN) === '0 B');

// ⑳ 点击防抖动回归：表头排序图标同行、滚动槽稳定、点击切分类/排序不重建顶部监控卡也不清零 CPU/网速
check('remote.css：排序图标为 inline-block 避免换行撑高表头',
  /#remote-main\s+\.remote-ops-sort-ic\s*\{[^}]*display:\s*inline-block/.test(cssNow));
check('remote.css：概览页与表格滚动区均启用 scrollbar-gutter: stable 防横向跳动',
  /#remote-overview\s*\{[^}]*scrollbar-gutter:\s*stable/.test(cssNow)
  && /\.remote-ops-scroll\s*\{[^}]*scrollbar-gutter:\s*stable/.test(cssNow));
check('remote.css：分段按钮切换激活态不改 font-weight 防横向抖动',
  !/\.remote-ops-seg\.active\s*\{[^}]*font-weight\s*:/.test(cssNow));

const jitterSample = {
  ...sample,
  cpu: { cores: 4, load: [0.5, 0.4, 0.3], usage: { idle: 100, total: 200 } },
  net: { rx: 10000, tx: 5000 },
  docker: [
    { name: 'alpha', image: 'nginx:1', status: 'Up 1 hour', cpu: 1.2, memBytes: 10 * 1024 * 1024 },
    { name: 'beta', image: 'redis:7', status: 'Up 2 hours', cpu: 0.5, memBytes: 20 * 1024 * 1024 },
  ],
};
panel.renderOverview(null);
panel.renderOverview(jitterSample, 'docker');
const monitorCardEl = host.querySelector('.remote-ov-band');
const segBtnEl = host.querySelector('.remote-ops-seg[data-ops-cat="svc"]');
const searchEl = host.querySelector('.remote-ops-search');
const cpuBeforeClick = host.querySelector('.remote-ov-mini-head strong')?.textContent;
check('首次渲染算出非零 CPU 使用率（50%）', cpuBeforeClick === '50%', cpuBeforeClick);

// 点击「名称」列头：即使 alpha/beta 顺序未变，也必须切换表头高亮与排序下拉且不重建顶部卡片
const nameTh = host.querySelector('[data-ops-sortcol="docker:name"]');
nameTh.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
check('点列头排序（行序未变）仍正确高亮该列并同步下拉',
  host.querySelector('[data-ops-sortcol="docker:name"]')?.classList.contains('is-active')
  && host.querySelector('.remote-ops-sort')?.value === 'name');
check('点列头排序不重建顶部监控带、分段栏和搜索框 DOM',
  host.querySelector('.remote-ov-band') === monitorCardEl
  && host.querySelector('.remote-ops-seg[data-ops-cat="svc"]') === segBtnEl
  && host.querySelector('.remote-ops-search') === searchEl);
check('点击交互重渲染同份快照不会把 CPU 清零',
  host.querySelector('.remote-ov-mini-head strong')?.textContent === '50%',
  host.querySelector('.remote-ov-mini-head strong')?.textContent);

// 点击切换到「服务」分类：顶部监控带与分段按钮 DOM 仍保持原地复用
segBtnEl.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
check('点击切分类复用顶部监控带与分段栏且正确切换激活态',
  host.querySelector('.remote-ov-band') === monitorCardEl
  && host.querySelector('.remote-ops-seg[data-ops-cat="svc"]') === segBtnEl
  && segBtnEl.classList.contains('active'));

// ㉑ 一期新增能力全覆盖（Swap / 60点趋势图 / GPU / Docker 暂停态 / disk / cron / logs / showOpsOutput / CSS / 死代码清理）
// 先把前面点告警带时勾选的 docker onlyBad 关掉，保证后续 Docker 列表完整
panel.renderOverview(sample, 'docker');
const dockerBadToggle = host.querySelector('[data-ops-onlybad="docker"]');
if (dockerBadToggle?.checked) dockerBadToggle.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));

// 1) Swap 展示 + 60 点趋势折线图 + GPU 卡片及原地刷新
const p1Sample = {
  ...sample,
  cpu: { cores: 4, load: [0.5, 0.4, 0.3], usage: { idle: 100, total: 200 } },
  net: { rx: 102400, tx: 51200 },
  gpu: [{ index: 0, name: 'NVIDIA RTX 4090', util: 78, memUsed: 12 * 1024 ** 3, memTotal: 24 * 1024 ** 3, temp: 65 }],
  docker: [
    { name: 'web', image: 'nginx:1.25', status: 'Up 3 days (healthy)', runningFor: '3 days ago', cpu: 1.2, memBytes: 64 * 1024 ** 2 },
    { name: 'worker', image: 'python:3.12', status: 'Up 2 hours (Paused)', runningFor: '2 hours ago', cpu: 0, memBytes: 128 * 1024 ** 2 },
  ],
  disks: [
    { fs: '/dev/sda1', mount: '/', total: 100 * 1024 ** 3, used: 52 * 1024 ** 3, avail: 43 * 1024 ** 3, percent: 52 },
    { fs: '/dev/sdb1', mount: '/data', total: 200 * 1024 ** 3, used: 184 * 1024 ** 3, avail: 16 * 1024 ** 3, percent: 92 },
  ],
  timers: [
    { unit: 'logrotate.timer', activates: 'logrotate.service', schedule: 'Thu 4min left' },
    { unit: 'plain.timer', activates: '', schedule: 'n/a' },
  ],
  cron: [
    { schedule: '0 2 * * *', command: '/usr/local/bin/backup.sh', source: 'crontab' },
  ],
};
panel.renderOverview(null);
panel.renderOverview(p1Sample, 'docker');
const monCardBefore = host.querySelector('.remote-ov-band');
check('内存摘要格显示 Swap 已用/总量',
  /Swap\s+102\s*MB\s*\/\s*2(\.0)?\s*GB/i.test(host.querySelectorAll('.remote-ov-mini')[1]?.textContent || ''),
  host.querySelectorAll('.remote-ov-mini')[1]?.textContent);
check('微缩折线（CPU/内存/网卡速率）轻融进对应指标格内，不再另起独立趋势大框卡片',
  host.querySelectorAll('.remote-ov-trends').length === 0
  && !!host.querySelector('.remote-ov-mini [data-ov-spark="cpu"]')?.getAttribute('points')
  && !!host.querySelector('.remote-ov-mini [data-ov-spark="mem"]')?.getAttribute('points')
  && !!host.querySelector('.remote-ov-mini [data-ov-spark="net"]')?.getAttribute('points')
  && !!host.querySelector('.remote-ov-mini [data-ov-trend-val="cpu"]')
  && !!host.querySelector('.remote-ov-mini [data-ov-trend-val="mem"]')
  && !!host.querySelector('.remote-ov-mini [data-ov-trend-val="net"]'));
check('GPU 探测行显示算力/显存/温度及 gpu.status 详情按钮',
  host.querySelectorAll('.remote-ov-gpu .remote-ov-gpu-row').length === 1
  && /RTX 4090/.test(host.querySelector('.remote-ov-gpu').textContent)
  && /78%/.test(host.querySelector('.remote-ov-gpu').textContent)
  && /65°C/.test(host.querySelector('.remote-ov-gpu').textContent)
  && !!host.querySelector('.remote-ov-gpu [data-ops-run="gpu.status"]'));

// 连续采 62 个新样点验证原地更新与上限 60 点不溢出
const pts0 = host.querySelector('[data-ov-spark="cpu"]').getAttribute('points');
const net0 = host.querySelector('[data-ov-trend-val="net"]').textContent;
for (let k = 1; k <= 62; k++) {
  panel.renderOverview({
    ...p1Sample,
    cpu: { cores: 4, load: [0.5, 0.4, 0.3], usage: { idle: 100 + k * 10, total: 200 + k * 40 } },
    net: { rx: 102400 + k * 4096, tx: 51200 + k * 2048 },
    gpu: k === 62 ? [] : p1Sample.gpu,
  }, 'docker');
}
const ptsAfter = host.querySelector('[data-ov-spark="cpu"]').getAttribute('points');
check('趋势折线随新采样原地更新 points（不重建监控带）且最多保留 60 点',
  host.querySelector('.remote-ov-band') === monCardBefore
  && ptsAfter !== pts0
  && ptsAfter.trim().split(/\s+/).length === 60
  && host.querySelector('[data-ov-trend-val="cpu"]').textContent === '75%');
check('无 GPU 时原地移除 .remote-ov-gpu 行',
  host.querySelectorAll('.remote-ov-gpu').length === 0);

// 2) Docker 暂停态与恢复按钮
panel.renderOverview(p1Sample, 'docker');
const workerRow = [...host.querySelectorAll('#remote-ops-list .remote-ops-row')]
  .find(el => el.dataset.rowKey === 'worker');
const workerStatusCell = workerRow?.querySelector('[data-col="status"]');
check('Docker 暂停态识别为「已暂停」(level=warn) 并给恢复/停止按钮',
  workerStatusCell?.textContent === '已暂停'
  && workerStatusCell?.dataset.level === 'warn'
  && !!workerRow?.querySelector('[data-ops-run="docker.unpause"]')
  && !!workerRow?.querySelector('[data-ops-run="docker.stop"]')
  && !workerRow?.querySelector('[data-ops-run="docker.pause"]')
  && !workerRow?.querySelector('[data-ops-run="docker.remove"]'));
const webRow = [...host.querySelectorAll('#remote-ops-list .remote-ops-row')]
  .find(el => el.dataset.rowKey === 'web');
check('运行中 Docker 保留暂停按钮（docker.pause）',
  !!webRow?.querySelector('[data-ops-run="docker.pause"]'));

// 3) disk 分类：avail 显示、dockerSupported=false 隐藏镜像清理、按 percent 排序与告警跳转
panel.renderOverview(p1Sample, 'disk');
const diskHeadText = [...host.querySelectorAll('.remote-ops-th')].map(e => e.textContent).join('|');
check('disk 表头包含可用/已用/总量/占比/设备列',
  ['挂载点', '占比', '已用', '可用', '总量', '设备'].every(t => diskHeadText.includes(t)), diskHeadText);
check('disk 分区显示可用空间（43.0 GB / 16.0 GB）',
  /43(\.0)? GB/.test(host.querySelector('#remote-ops-list').textContent)
  && /16(\.0)? GB/.test(host.querySelector('#remote-ops-list').textContent));
const journalBtn = host.querySelector('[data-ops-run="disk.vacuumJournal"]');
check('disk Systemd 日志清理传参 size=200M 且挂探测',
  journalBtn?.dataset.opsArgs === '{"size":"200M"}' && journalBtn?.dataset.opsProbe === 'disk.journalSize');
const pctTh = host.querySelector('[data-ops-sortcol="disk:percent"]');
pctTh.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
check('disk 点击「占比」列头高亮并按占比降序（/data 92% 排在 / 52% 前）', (() => {
  const keys = [...host.querySelectorAll('#remote-ops-list .remote-ops-row')].map(e => e.dataset.rowKey);
  return host.querySelector('[data-ops-sortcol="disk:percent"]')?.classList.contains('is-active')
    && keys[0] === 'disk-/data' && keys[1] === 'disk-/';
})());
panel.renderOverview({ ...p1Sample, dockerSupported: false }, 'disk');
check('dockerSupported=false 时隐藏 Docker 悬空镜像维护项',
  !host.querySelector('[data-ops-run="docker.pruneImages"]'));
// 点磁盘告警条 → 切到 disk 并只看异常，只剩 92% 的 /data
const diskAlertBtn = [...host.querySelectorAll('#remote-ov-alert [data-alert-cat]')]
  .find(b => b.dataset.alertCat === 'disk');
diskAlertBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
check('点磁盘告警跳转 disk 分类且仅筛出异常分区',
  /磁盘/.test(host.querySelector('.remote-ops-segs .active')?.textContent || '')
  && host.querySelectorAll('#remote-ops-list .remote-ops-row').length === 1
  && host.querySelector('#remote-ops-list .remote-ops-row')?.dataset.rowKey === 'disk-/data');
// 恢复 disk onlyBad 状态
const diskBadToggle = host.querySelector('[data-ops-onlybad="disk"]');
if (diskBadToggle?.checked) diskBadToggle.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));

// 4) cron 分类：timers + cron + 快捷入口（按钮各自独立 args/name）
panel.renderOverview(p1Sample, 'cron');
const timerRow = host.querySelector('[data-row-key="timer-logrotate.timer"]');
const plainTimerRow = host.querySelector('[data-row-key="timer-plain.timer"]');
check('cron 分类展示 systemd timers、crontab 与快捷入口',
  !!timerRow && !!host.querySelector('[data-row-key="cron-0"]') && !!host.querySelector('[data-row-key="cron-quick-entry"]'));
check('timer 按钮分别携带各自的 unit 与 name（timerStatus 用 .timer，logs 用 .service）', (() => {
  const stBtn = timerRow?.querySelector('[data-ops-run="systemd.timerStatus"]');
  const logBtn = timerRow?.querySelector('[data-ops-run="systemd.logs"]');
  return stBtn?.dataset.opsName === 'logrotate.timer'
    && JSON.parse(stBtn.dataset.opsArgs || '{}').unit === 'logrotate.timer'
    && logBtn?.dataset.opsName === 'logrotate.service'
    && JSON.parse(logBtn.dataset.opsArgs || '{}').unit === 'logrotate.service'
    && !plainTimerRow?.querySelector('[data-ops-run="systemd.logs"]');
})());
check('cron 快捷入口提供 cron.list 与 systemd.timers 一键查看',
  !!host.querySelector('[data-row-key="cron-quick-entry"] [data-ops-run="cron.list"]')
  && !!host.querySelector('[data-row-key="cron-quick-entry"] [data-ops-run="systemd.timers"]'));

// 5) logs 分类：5 个日志与诊断项
panel.renderOverview(p1Sample, 'logs');
const logRuns = [...host.querySelectorAll('#remote-ops-list [data-ops-run]')].map(b => ({
  run: b.dataset.opsRun,
  kind: b.dataset.opsKind,
  args: JSON.parse(b.dataset.opsArgs || '{}'),
}));
check('logs 分类含 sys.journal / sys.journal(err) / sys.dmesg / cron.list / docker.df 五项',
  logRuns.length === 5
  && logRuns.some(x => x.run === 'sys.journal' && x.kind === 'logs' && x.args.tail === 200 && !x.args.priority)
  && logRuns.some(x => x.run === 'sys.journal' && x.kind === 'logs' && x.args.priority === 'err')
  && logRuns.some(x => x.run === 'sys.dmesg' && x.kind === 'logs' && x.args.tail === 200)
  && logRuns.some(x => x.run === 'cron.list' && x.kind === 'info')
  && logRuns.some(x => x.run === 'docker.df' && x.kind === 'info'));

// 6) showOpsOutput：sys.journal 与 sys.dmesg 享完整日志抽屉，非日志隐藏多余按钮
panel.__testOutput('sys.journal', '系统错误日志（err+）', { stdout: 'INFO skip\nERROR fatal boom\n' }, { tail: 200, priority: 'err' });
let drw = w.document.querySelector('.remote-drawer');
check('sys.journal 抽屉支持跟随、级别过滤与终端打开',
  !!drw && !!drw.querySelector('[data-drw="follow"]')
  && !!drw.querySelector('[data-drw="level"]')
  && !!drw.querySelector('[data-drw="term"]'));
drw.querySelector('[data-drw="close"]').click();

panel.__testOutput('sys.dmesg', '内核日志（dmesg）', { stdout: 'WARN kernel notice\n' }, { tail: 200 });
drw = w.document.querySelector('.remote-drawer');
check('sys.dmesg 抽屉同享跟随、级别过滤与终端打开',
  !!drw && !!drw.querySelector('[data-drw="follow"]')
  && !!drw.querySelector('[data-drw="level"]')
  && !!drw.querySelector('[data-drw="term"]'));
drw.querySelector('[data-drw="close"]').click();

panel.__testOutput('cron.list', '定时任务清单', { stdout: '0 2 * * * backup' });
drw = w.document.querySelector('.remote-drawer');
check('非日志且无 command 时隐藏跟随/级别与多余终端按钮',
  !!drw && !drw.querySelector('[data-drw="follow"]')
  && !drw.querySelector('[data-drw="level"]')
  && !drw.querySelector('[data-drw="term"]'));
drw.querySelector('[data-drw="close"]').click();

panel.__testOutput('docker.df', 'Docker 空间统计', { stdout: 'TYPE\nImages', command: 'docker system df 2>&1' });
drw = w.document.querySelector('.remote-drawer');
check('非日志但提供 data.command 时仍可在终端打开（不显示跟随/级别）',
  !!drw && !drw.querySelector('[data-drw="follow"]') && !!drw.querySelector('[data-drw="term"]'));
drw.querySelector('[data-drw="close"]').click();

// 7) CSS 与极简重整回归检查（Sticky 操作列 / 纯 em 缩放 / 窄区列优先级 / 常态静默操作 / 死代码清理）
const ovCssStart = cssNow.indexOf('/* ---------- 概览页');
const ovCssEnd = cssNow.indexOf('/* ── 二期增强', ovCssStart);
const ovCssBlock = cssNow.slice(ovCssStart, ovCssEnd > ovCssStart ? ovCssEnd : undefined);
check('remote.css 包含极简指标带、单行工具栏、折线与 GPU 样式',
  /\.remote-ov-band\s*\{/.test(ovCssBlock)
  && /\.remote-ops-bar\s*\{/.test(ovCssBlock)
  && /\.remote-ov-spark\s*\{/.test(ovCssBlock)
  && /--accent/.test(ovCssBlock) && /--green/.test(ovCssBlock) && /--yellow/.test(ovCssBlock)
  && /\.remote-ov-gpu\s*\{/.test(ovCssBlock)
  && /\.remote-ov-gpu-row\s*\{/.test(ovCssBlock));
check('操作列表头与单元格均配置 position: sticky; right: 0 及实底背景',
  /\.remote-ops-th-acts\s*\{[^}]*position:\s*sticky;[^}]*right:\s*0;[^}]*background:\s*var\(--bg-panel\)/.test(ovCssBlock)
  && /\.remote-ops-td-acts\s*\{[^}]*position:\s*sticky;[^}]*right:\s*0;[^}]*background:\s*var\(--bg\)/.test(ovCssBlock));
check('行内操作常态低存在感（opacity < 1），悬停/聚焦/展开菜单时提亮',
  /\.remote-ops-row\s+\.remote-ops-act\s*\{[^}]*opacity:\s*\.55/.test(ovCssBlock)
  && /\.remote-ops-row:hover\s+\.remote-ops-act/.test(ovCssBlock)
  && /\.remote-ops-row:focus-within\s+\.remote-ops-act/.test(ovCssBlock)
  && /\.remote-ops-row:has\(\[data-ops-menu\]:not\(\.hidden\)\)\s+\.remote-ops-act/.test(ovCssBlock));
check('概览区与 tableColumns 统一使用相对 em（无 rem 与字号 px 混用）',
  !/\drem\b/.test(ovCssBlock)
  && !/font-size:\s*[\d.]+px/.test(ovCssBlock)
  && !/tableColumns[\s\S]{0,2400}\drem/.test(panelSrc));
check('grow 列使用 flex: <grow> 1 <basis> 允许收缩并同步 min-width 与数据优先级', (() => {
  panel.renderOverview(p1Sample, 'docker');
  const thRestarts = host.querySelector('.remote-ops-th[data-col="restarts"]');
  const tdRestarts = host.querySelector('.remote-ops-td[data-col="restarts"]');
  const thImg = host.querySelector('.remote-ops-th[data-col="image"]');
  const tdImg = host.querySelector('.remote-ops-td[data-col="image"]');
  return thRestarts?.dataset.prio === '1' && tdRestarts?.dataset.prio === '1'
    && thImg?.dataset.prio === '2' && tdImg?.dataset.prio === '2'
    && thImg?.style.flex === tdImg?.style.flex
    && thImg?.style.minWidth === tdImg?.style.minWidth
    && /@container\s*\(max-width:\s*58em\)[\s\S]*\[data-prio="1"\]/.test(ovCssBlock)
    && /@container\s*\(max-width:\s*52\.5em\)[\s\S]*\[data-prio="2"\]/.test(ovCssBlock);
})());
check('系统信息分类无操作按钮时不渲染空操作列', (() => {
  panel.renderOverview(p1Sample, 'sys');
  return !host.querySelector('.remote-ops-th-acts') && !host.querySelector('.remote-ops-td-acts');
})());
check('全部分类表头列与单元格 data-col 数量和顺序一一对应（含无 name 列的端口分类）', (() => {
  const fullOv = {
    ...p1Sample,
    services: [...p1Sample.services, { unit: 'fail.service', active: 'failed', sub: 'failed', description: 'F' }],
    procs: procSample.procs,
  };
  return ['docker', 'svc', 'proc', 'port', 'disk', 'cron', 'logs', 'sys'].every(cat => {
    panel.renderOverview(fullOv, cat);
    const thCols = [...host.querySelectorAll('.remote-ops-thead .remote-ops-th:not(.remote-ops-th-acts)')].map(e => e.dataset.col);
    const row = host.querySelector('#remote-ops-list .remote-ops-row');
    if (!row) return false;
    const tdCols = [...row.querySelectorAll('.remote-ops-td:not(.remote-ops-td-acts)')].map(e => e.dataset.col);
    return thCols.length > 0 && thCols.length === tdCols.length && thCols.every((c, i) => c === tdCols[i]);
  });
})());
check('bindOverviewClicks 已清理失效的 data-ov-docker/port/unit 残留并保留 data-ov-browse',
  /data-ov-browse/.test(panelSrc)
  && !/data-ov-docker|data-ov-port|data-ov-unit/.test(panelSrc));
check('confirmOps 补全暂停/恢复/清理/杀进程全部确认文案',
  ['docker.unpause', 'docker.pause', 'docker.pruneImages', 'disk.cleanApt', 'disk.vacuumJournal', 'proc.kill']
    .every(a => panelSrc.includes("'" + a + "'")));

// ㉒ Sparkline 可读性升级（ts 采样结构 / 渐变面积 / 参考基线 / 末点圆点 / 峰值量程 / 悬停准星与浮动读数）
panel.renderOverview(null);
check('清空概览时同步重置 overviewHistory',
  typeof panel.__testOverviewHistory === 'function' && panel.__testOverviewHistory().length === 0);

const sparkBase = {
  ...sample,
  cpu: { cores: 4, load: [0.3, 0.2, 0.1], usage: { idle: 75, total: 100 } }, // 25%
  memory: { total: 8 * 1024 ** 3, used: 2 * 1024 ** 3, available: 6 * 1024 ** 3 }, // 25%
  net: { rx: 100000, tx: 50000 },
};
panel.renderOverview(sparkBase, 'docker');
const h1 = panel.__testOverviewHistory();
check('overviewHistory 每个采样点均记录有效数值型 ts 时间戳',
  h1.length === 1 && typeof h1[0].ts === 'number' && Number.isFinite(h1[0].ts) && h1[0].ts > 0);
check('初期单点采样时 cpu/mem/net 均具备线性渐变、面积填充、参考基线、末点圆点与峰值量程提示',
  ['cpu', 'mem', 'net'].every(k => {
    const svg = host.querySelector('.remote-ov-spark.is-' + k);
    const grad = svg?.querySelector('defs linearGradient#remote-ov-grad-' + k);
    const area = svg?.querySelector('[data-ov-spark-area="' + k + '"]');
    const mid = svg?.querySelector('line.remote-ov-spark-mid');
    const base = svg?.querySelector('line.remote-ov-spark-base');
    const dot = host.querySelector('[data-ov-spark-dot="' + k + '"]');
    const range = host.querySelector('[data-ov-spark-range="' + k + '"]');
    return !!grad && grad.querySelectorAll('stop').length >= 2
      && !!area && /^M\s+/.test(area.getAttribute('d') || '')
      && (area.getAttribute('fill') || '').includes('remote-ov-grad-' + k)
      && !!mid && !!base
      && !!dot && !!dot.style.left && !!dot.style.top
      && !!range && range.textContent.trim().length > 0;
  }));
check('初期峰值/量程提示克制准确（CPU/内存显示峰%，网卡 0 速率显示量程 1.0 KB/s）',
  host.querySelector('[data-ov-spark-range="cpu"]')?.textContent === '峰 25%'
  && host.querySelector('[data-ov-spark-range="mem"]')?.textContent === '峰 25%'
  && host.querySelector('[data-ov-spark-range="net"]')?.textContent === '量程 1.0 KB/s');

const sparkBandEl = host.querySelector('.remote-ov-band');
const cpuAreaBefore = host.querySelector('[data-ov-spark-area="cpu"]')?.getAttribute('d');
const cpuDotTopBefore = parseFloat(host.querySelector('[data-ov-spark-dot="cpu"]')?.style.top || '0');

// 第 2 次采样：CPU 跳到 80%，内存 60%，网卡流量显著上升
panel.renderOverview({
  ...sparkBase,
  cpu: { cores: 4, load: [1.4, 0.8, 0.5], usage: { idle: 95, total: 200 } }, // delta: idle 20 / total 100 -> 80%
  memory: { total: 8 * 1024 ** 3, used: 4.8 * 1024 ** 3, available: 3.2 * 1024 ** 3 }, // 60%
  net: { rx: 100000 + 204800, tx: 50000 + 102400 },
}, 'docker');
const h2 = panel.__testOverviewHistory();
check('连续采样后保留两个带递增 ts 的历史采样点',
  h2.length === 2 && h2[1].ts >= h2[0].ts && h2[0].cpu === 25 && h2[1].cpu === 80 && h2[1].net > 0);
check('增量更新原地刷新面积路径、末点位置与峰值量程（不重建监控带）',
  host.querySelector('.remote-ov-band') === sparkBandEl
  && host.querySelector('[data-ov-spark-area="cpu"]')?.getAttribute('d') !== cpuAreaBefore
  && parseFloat(host.querySelector('[data-ov-spark-dot="cpu"]')?.style.top || '100') < cpuDotTopBefore
  && host.querySelector('[data-ov-spark-range="cpu"]')?.textContent === '峰 80%'
  && host.querySelector('[data-ov-spark-range="mem"]')?.textContent === '峰 60%'
  && /峰\s+/.test(host.querySelector('[data-ov-spark-range="net"]')?.textContent || ''));

// 悬停交互测试：默认隐藏 → 移入左侧命中早期点 → 移入右侧命中最新点 → 切换指标 → 移出隐藏
const tipEl = host.querySelector('[data-ov-spark-tip]');
check('未悬停时浮动读数提示默认隐藏',
  !!tipEl && !tipEl.classList.contains('is-visible') && tipEl.getAttribute('aria-hidden') === 'true'
  && !host.querySelector('.remote-ov-spark-wrap.is-hover'));

const cpuWrap = host.querySelector('[data-ov-spark-wrap="cpu"]');
cpuWrap.dispatchEvent(new w.MouseEvent('mousemove', { bubbles: true, clientX: 0 }));
const guideLeft = host.querySelector('[data-ov-spark-guide="cpu"]')?.getAttribute('x1');
const hoverDotLeft = host.querySelector('[data-ov-spark-hover-dot="cpu"]')?.style.left;
check('悬停 CPU 左侧命中第 1 个采样点（25%）并展示垂直准星与时间 HH:mm:ss',
  cpuWrap.classList.contains('is-hover')
  && tipEl.classList.contains('is-visible')
  && tipEl.dataset.metric === 'cpu'
  && tipEl.querySelector('[data-ov-tip-name]')?.textContent === 'CPU'
  && tipEl.querySelector('[data-ov-tip-val]')?.textContent === '25%'
  && /^\d{2}:\d{2}:\d{2}$/.test(tipEl.querySelector('[data-ov-tip-time]')?.textContent || '')
  && guideLeft === '2.5'
  && !!hoverDotLeft);

cpuWrap.dispatchEvent(new w.MouseEvent('mousemove', { bubbles: true, clientX: 120 }));
const guideRight = host.querySelector('[data-ov-spark-guide="cpu"]')?.getAttribute('x1');
check('悬停 CPU 右侧命中最新采样点（80%）并移动准星与高亮圆点',
  guideRight === '117.5' && guideRight !== guideLeft
  && tipEl.querySelector('[data-ov-tip-val]')?.textContent === '80%');

const memWrap = host.querySelector('[data-ov-spark-wrap="mem"]');
memWrap.dispatchEvent(new w.MouseEvent('mousemove', { bubbles: true, clientX: 120 }));
check('悬停内存折线切换高亮并显示 60% 与 HH:mm:ss',
  !cpuWrap.classList.contains('is-hover')
  && memWrap.classList.contains('is-hover')
  && tipEl.dataset.metric === 'mem'
  && tipEl.querySelector('[data-ov-tip-name]')?.textContent === '内存'
  && tipEl.querySelector('[data-ov-tip-val]')?.textContent === '60%'
  && /^\d{2}:\d{2}:\d{2}$/.test(tipEl.querySelector('[data-ov-tip-time]')?.textContent || ''));

const netWrap = host.querySelector('[data-ov-spark-wrap="net"]');
netWrap.dispatchEvent(new w.MouseEvent('mousemove', { bubbles: true, clientX: 120 }));
const netLatestText = host.querySelector('[data-ov-trend-val="net"]')?.textContent;
check('悬停网卡折线按 fmtRate 精确显示速率与采样时间',
  netWrap.classList.contains('is-hover')
  && tipEl.dataset.metric === 'net'
  && tipEl.querySelector('[data-ov-tip-name]')?.textContent === '网卡'
  && tipEl.querySelector('[data-ov-tip-val]')?.textContent === netLatestText
  && /\/s$/.test(tipEl.querySelector('[data-ov-tip-val]')?.textContent || '')
  && /^\d{2}:\d{2}:\d{2}$/.test(tipEl.querySelector('[data-ov-tip-time]')?.textContent || ''));

// 悬停期间若后台推入新采样点，悬停提示同步刷新而不丢失
panel.renderOverview({
  ...sparkBase,
  cpu: { cores: 4, load: [0.4, 0.3, 0.2], usage: { idle: 155, total: 300 } }, // delta: idle 60 / total 100 -> 40%
  net: { rx: 100000 + 204800 + 102400, tx: 50000 + 102400 + 51200 },
}, 'docker');
check('悬停期间收到新采样更新时自动同步最新读数并保持悬停态',
  netWrap.classList.contains('is-hover') && tipEl.classList.contains('is-visible'));

netWrap.dispatchEvent(new w.MouseEvent('mouseout', { bubbles: true, relatedTarget: w.document.body }));
check('移出 Sparkline 后干净隐藏准星、高亮圆点与浮动读数提示',
  !netWrap.classList.contains('is-hover')
  && !tipEl.classList.contains('is-visible')
  && tipEl.getAttribute('aria-hidden') === 'true');

check('remote.css 新增 Sparkline 图层与悬停提示样式且严格遵循 em 缩放体系',
  ['.remote-ov-spark-wrap', '.remote-ov-spark-area', '.remote-ov-spark-mid', '.remote-ov-spark-base',
    '.remote-ov-spark-dot', '.remote-ov-spark-hover-dot', '.remote-ov-spark-guide', '.remote-ov-spark-tip', '.remote-ov-spark-range']
    .every(cls => ovCssBlock.includes(cls)));

console.log('远程概览：' + passed + ' 通过 / 0 失败');
