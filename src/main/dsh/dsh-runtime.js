const fs=require('fs/promises'),path=require('path'),os=require('os');
const {execFile}=require('child_process'),{promisify}=require('util');
const runFile=promisify(execFile);
const LAUNCHER_PARTS=['resources','runtime','cli','bin','dsh.cmd'];

async function windowsInstallations(env){
  // 只读取本机进程与安装登记，不执行PATH中的启动器；限制查询时间，失败仍可检查常见目录。
  const script=`$ErrorActionPreference='SilentlyContinue'
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$found=@()
$found+=@(Get-CimInstance Win32_Process -Filter "Name = 'DeepSeek Harness.exe'" | ForEach-Object { $_.ExecutablePath })
foreach($key in @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\DeepSeek Harness.exe','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\DeepSeek Harness.exe')){
  $item=Get-Item -LiteralPath $key; if($item){$found+=$item.GetValue('')}
}
foreach($root in @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall')){
  Get-ItemProperty -Path ($root+'\\*') | Where-Object { $_.DisplayName -eq 'DeepSeek Harness' } | ForEach-Object { if($_.InstallLocation){$found+=$_.InstallLocation} }
}
ConvertTo-Json -Compress -InputObject @($found | Where-Object { $_ } | Select-Object -Unique)`;
  try{
    const shell=path.join(env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const {stdout}=await runFile(shell,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:5000,maxBuffer:128*1024,encoding:'utf8'});
    const found=JSON.parse(stdout.replace(/^\uFEFF/,'').trim());
    return Array.isArray(found)?found.filter(value=>typeof value==='string'):[];
  }catch{return [];}
}
function candidateLauncher(location){
  const value=String(location||'').trim().replace(/^"(.*)"$/,'$1');
  if(!path.isAbsolute(value))return null;
  if(path.basename(value).toLowerCase()==='dsh.cmd')return value;
  const root=path.basename(value).toLowerCase()==='deepseek harness.exe'?path.dirname(value):value;
  return path.join(root,...LAUNCHER_PARTS);
}
async function inspectLauncher(launcher){
  const executable=path.resolve(path.dirname(launcher),'../../../..','DeepSeek Harness.exe');
  const runtimeRoot=path.resolve(path.dirname(launcher),'../../..','app.asar','dsh');
  const cli=path.join(runtimeRoot,'node_modules','@deepseek-ai','dsh-desktop-host','lib','cli.js');
  // 桌面运行时位于同一安装目录；拒绝碰巧叫dsh.cmd的文件或残缺安装。
  for(const file of [launcher,executable]){
    if(!(await fs.stat(file)).isFile())throw Error('DSH 安装文件无效');
  }
  // Electron把asar展示为虚拟目录，根目录access也会报ENOENT；stat同时接受实际文件和虚拟目录。
  const archive=await fs.stat(path.join(path.dirname(executable),'resources','app.asar'));
  if(!archive.isFile()&&!archive.isDirectory())throw Error('DSH 运行时归档无效');
  return {executable,args:['--expose-internals',cli],launcher,env:{ELECTRON_RUN_AS_NODE:'1'},runtimeRoot,source:'desktop-cli'};
}
async function resolveNodeExecutable(env,options={}){
  if(options.nodeExecutable){
    if((await fs.stat(options.nodeExecutable)).isFile())return await fs.realpath(options.nodeExecutable);
    throw Error('指定的 Node.js 可执行文件不可用');
  }
  const names=process.platform==='win32'?['node.exe']:['node'];
  const dirs=[...(env.PATH||env.Path||'').split(path.delimiter).filter(Boolean),env.NVM_SYMLINK,env.ProgramFiles&&path.join(env.ProgramFiles,'nodejs')].filter(Boolean);
  for(const dir of dirs){
    const clean=dir.replace(/^"(.*)"$/,'$1');
    for(const name of names){
      const candidate=path.join(clean,name);
      try{if((await fs.stat(candidate)).isFile())return await fs.realpath(candidate);}catch{}
    }
  }
  throw Error('未找到本机 Node.js（需要 node 运行 npm 版 @deepseek-ai/dsh）');
}
async function inspectNpmWrapper(wrapper,env,options={}){
  const base=path.basename(wrapper).toLowerCase();
  if(!['dsh.cmd','dsh.ps1','dsh'].includes(base)||!path.isAbsolute(wrapper))throw Error('DSH npm 启动器无效');
  if(!(await fs.stat(wrapper)).isFile())throw Error('DSH npm 启动器不存在');
  const dir=path.dirname(wrapper);
  const candidates=[path.join(dir,'node_modules','@deepseek-ai','dsh'),path.join(dir,'..','node_modules','@deepseek-ai','dsh')];
  try{
    const real=await fs.realpath(wrapper);
    if(path.basename(real).toLowerCase()==='bin.js'&&path.basename(path.dirname(real)).toLowerCase()==='lib'){
      candidates.unshift(path.dirname(path.dirname(real)));
    }
  }catch{}
  for(const pkgRoot of candidates){
    try{
      const pkg=JSON.parse(await fs.readFile(path.join(pkgRoot,'package.json'),'utf8'));
      if(pkg?.name!=='@deepseek-ai/dsh')continue;
      const rel=(typeof pkg.bin==='string'?pkg.bin:pkg.bin?.dsh)||'lib/bin.js';
      const cli=path.resolve(pkgRoot,rel);
      if(!(await fs.stat(cli)).isFile())continue;
      const nodeExe=await resolveNodeExecutable(env,options);
      return {executable:nodeExe,args:[await fs.realpath(cli)],launcher:wrapper,env:{},runtimeRoot:await fs.realpath(pkgRoot),source:'npm'};
    }catch{}
  }
  throw Error('未找到 @deepseek-ai/dsh 运行时包');
}
async function resolveRuntime(launcher,options={}){
  if(launcher!=null&&typeof launcher!=='string')throw Error('请选择 DeepSeek Harness 桌面版的 dsh.cmd 启动器');
  const configured=(launcher||'').trim();
  if(configured){
    if(!path.isAbsolute(configured)||path.basename(configured).toLowerCase()!=='dsh.cmd')throw Error('请选择 DeepSeek Harness 桌面版的 dsh.cmd 启动器');
    try{return await inspectLauncher(configured);}catch{/* 跨设备带来的旧绝对路径失效时，继续查找本机安装，不改写用户配置。 */}
  }
  const env=options.env||process.env,home=options.home||os.homedir();
  const locations=options.installations?await options.installations():process.platform==='win32'?await windowsInstallations(env):[];
  const candidates=[env.MYIDE_DSH_PATH,...locations];
  for(const base of [env.LOCALAPPDATA&&path.join(env.LOCALAPPDATA,'Programs'),env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA,path.join(home,'AppData','Local','Programs')].filter(Boolean)){
    for(const name of ['DeepSeek Harness','deepseek'])candidates.push(path.join(base,name));
  }
  for(const folder of (env.PATH||env.Path||'').split(path.delimiter).filter(Boolean))candidates.push(path.join(folder.replace(/^"(.*)"$/,'$1'),'dsh.cmd'));
  const seen=new Set();
  for(const candidate of candidates){
    const target=candidateLauncher(candidate);if(!target||seen.has(target.toLowerCase()))continue;seen.add(target.toLowerCase());
    try{return await inspectLauncher(target);}catch{}
  }
  const error=new Error((configured?'原 DSH 启动器在本机不可用，且':'')+'未找到本机 DeepSeek Harness 安装。请打开本机 DeepSeek Harness 后点击“重新连接”，或在设置 → AI 助手 → DSH 启动器选择本机的 resources\\runtime\\cli\\bin\\dsh.cmd。');
  error.code='DSH_INSTALL_NOT_FOUND';throw error;
}
async function resolveCliRuntime(launcher,options={}){
  if(launcher!=null&&typeof launcher!=='string')throw Error('请选择有效的 DSH CLI 启动器（dsh.cmd / dsh.ps1 / dsh）');
  const env=options.env||process.env,home=options.home||os.homedir();
  const configured=(launcher||'').trim();
  if(configured){
    const base=path.basename(configured).toLowerCase();
    if(!path.isAbsolute(configured)||!['dsh.cmd','dsh.ps1','dsh'].includes(base))throw Error('请选择有效的 DSH CLI 启动器（dsh.cmd / dsh.ps1 / dsh）');
    if(base==='dsh.cmd'){try{return await inspectLauncher(configured);}catch{}}
    try{return await inspectNpmWrapper(configured,env,options);}catch{}
  }
  const npmCandidates=[];
  if(env.MYIDE_DSH_CLI_PATH)npmCandidates.push(env.MYIDE_DSH_CLI_PATH);
  if(env.MYIDE_DSH_PATH)npmCandidates.push(env.MYIDE_DSH_PATH);
  if(env.APPDATA)npmCandidates.push(path.join(env.APPDATA,'npm','dsh.cmd'));
  const pathDirs=(env.PATH||env.Path||'').split(path.delimiter).filter(Boolean).map(folder=>folder.replace(/^"(.*)"$/,'$1'));
  for(const folder of pathDirs){
    for(const name of process.platform==='win32'?['dsh.cmd','dsh.ps1']:['dsh'])npmCandidates.push(path.join(folder,name));
  }
  const seenNpm=new Set();
  for(const candidate of npmCandidates){
    const value=String(candidate||'').trim().replace(/^"(.*)"$/,'$1');
    if(!path.isAbsolute(value))continue;
    const key=process.platform==='win32'?value.toLowerCase():value;
    if(seenNpm.has(key))continue;seenNpm.add(key);
    try{return await inspectNpmWrapper(value,env,options);}catch{}
  }
  const locations=options.installations?await options.installations():process.platform==='win32'?await windowsInstallations(env):[];
  const desktopCandidates=[env.MYIDE_DSH_CLI_PATH,env.MYIDE_DSH_PATH,...locations];
  for(const base of [env.LOCALAPPDATA&&path.join(env.LOCALAPPDATA,'Programs'),env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA,path.join(home,'AppData','Local','Programs')].filter(Boolean)){
    for(const name of ['DeepSeek Harness','deepseek'])desktopCandidates.push(path.join(base,name));
  }
  for(const folder of pathDirs)desktopCandidates.push(path.join(folder,'dsh.cmd'));
  const seenDesktop=new Set();
  for(const candidate of desktopCandidates){
    const target=candidateLauncher(candidate);if(!target||seenDesktop.has(target.toLowerCase()))continue;seenDesktop.add(target.toLowerCase());
    try{return await inspectLauncher(target);}catch{}
  }
  const error=new Error((configured?'原 DSH CLI 启动器在本机不可用，且':'')+'未找到本机 DeepSeek Harness CLI（桌面版 dsh.cmd 或 npm 版 @deepseek-ai/dsh）。请在设置 → AI 助手 → DSH 启动器选择本机的 dsh.cmd。');
  error.code='DSH_INSTALL_NOT_FOUND';throw error;
}
module.exports={resolveRuntime,resolveCliRuntime};
