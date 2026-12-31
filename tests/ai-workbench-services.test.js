const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict'),{JSDOM}=require('jsdom');
const {start}=require('./fixtures/remote-ssh'),{createService:createRemote}=require('../src/main/remote/remote-service');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'myide-workbench-services-'));let passed=0,remote,server,dom;
const test=async(name,run)=>{await run();passed++;console.log('ok '+name);};
(async()=>{
  dom=new JSDOM('<div id="modal-mask"></div>',{runScripts:'outside-only',url:'http://localhost'});const w=dom.window;
  Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});w.TextEncoder=TextEncoder;
  let checks=0;
  fs.mkdirSync(path.join(root,'remote'));server=await start(path.join(root,'remote'));
  remote=createRemote({file:path.join(root,'remote.json'),crypto:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()},verifyHost:async()=>true});
  const remoteApi=Object.fromEntries(['load','save','remove','connect','disconnect','snapshot','list','mkdir','rename','move','removeFile','enqueue','cancel','retry','clearFinished','localList','localMkdir','localRename','localMove','localRemove','overview','op','opIsRead'].map(name=>[name,async(...args)=>{try{return {ok:true,data:await remote[name](...args)};}catch(error){return {ok:false,error:error.message};}}]));
  w.App={root,getPageContext:()=>({id:'project',projectContext:true}),getTool:()=> 'project'};w.Modal={stack:[],show:()=>{},hide:()=>{}};
  w.MI={toast:()=>{},copyText:async()=>{}};w.Viewer={};
  w.myIDE={ai:{workbenchVerify:async()=>{checks++;return {ok:true};}},remote:remoteApi};
  for(const file of ['ai-workbench-tools.js','ai-workbench.js','ai-workbench-services.js'])w.eval(fs.readFileSync(path.join(__dirname,'../renderer',file),'utf8'));
  const context={rootId:root},invoke=(name,args={})=>w.AiWorkbench.dispatch('operate',JSON.parse(JSON.stringify({call:{id:require('crypto').randomUUID(),name,args},context})));
  await test('已下线的翻译/快速启动/远程配置与文件管理 AI 工具拒绝调用',async()=>{
    const Contract=require('../src/main/ai/ai-tool-contract');
    for(const deleted of ['translation_state','translation_config','translation_start','translation_job','quick_launch_state','quick_launch_control','remote_profile','remote_connect','remote_file_control','launch_batch']){
      assert.equal(w.AiWorkbenchTools.has(deleted),false,deleted);
      assert.throws(()=>Contract.validate({id:'d-'+deleted,name:deleted,args:{}}),e=>e.code==='INVALID_TOOL_ARGS',deleted);
    }
    const {redact}=require('../src/main/ai/ai-workbench-tools');
    assert(!JSON.stringify(redact({args:{apiKey:'fixture-a-key',profile:{password:'secret'}}})).includes('fixture-a-key'));
  });
  await test('远程结构化运维工具：概览只读、读写权限边界、审批快照、传输与SSH路由契约',async()=>{
    const Router=require('../src/main/ai/ai-tool-router'),Contract=require('../src/main/ai/ai-tool-contract');
    const sshTk=Router.TOOLKIT_CATALOG.ssh;
    assert.deepEqual(sshTk.readOnlyTools,['ssh_sessions','ssh_terminal_read','remote_state','remote_overview','remote_op_read']);
    const sshNames=sshTk.tools.map(t=>t.function.name);
    assert.equal(sshNames.length,11);
    for(const n of ['ssh_terminal_interrupt','ssh_terminal_close','remote_overview','remote_op_read','remote_op','remote_transfer'])assert(sshNames.includes(n),'缺少SSH路由工具：'+n);
    const remoteOpRouterTool=sshTk.tools.find(t=>t.function.name==='remote_op');
    assert(remoteOpRouterTool.function.parameters.required.includes('snapshot'));
    assert.equal(Router.isReadOnlyTool('remote_overview'),true);
    assert.equal(Router.isReadOnlyTool('remote_op_read'),true);
    assert.equal(Router.isReadOnlyTool('remote_op'),false);
    assert.equal(Router.isReadOnlyTool('remote_transfer'),false);
    assert.equal(Router.isReadOnlyTool('ssh_terminal_interrupt'),false);
    assert.equal(Router.isReadOnlyTool('ssh_terminal_close'),false);

    // Schema 校验：读写隔离、参数合法性、remote_op 强制 snapshot 与 effect='run'
    assert.equal(w.AiWorkbenchTools.effect({name:'remote_overview',args:{session:'s'}}),null);
    assert.equal(w.AiWorkbenchTools.effect({name:'remote_op_read',args:{session:'s',action:'sys.journal'}}),null);
    assert.equal(w.AiWorkbenchTools.effect({name:'remote_op',args:{session:'s',action:'docker.restart',snapshot:'snap'}}),'run');
    assert.throws(()=>Contract.validate({id:'c1',name:'remote_op_read',args:{session:'s',action:'docker.restart',name:'web'}}));
    assert.throws(()=>Contract.validate({id:'c2',name:'remote_op_read',args:{session:'s',action:'sys.journal',priority:'bad'}}));
    assert.throws(()=>Contract.validate({id:'c3',name:'remote_op_read',args:{session:'s',action:'sys.journal',tail:99999}}));
    assert.throws(()=>Contract.validate({id:'c4',name:'remote_op',args:{session:'s',action:'docker.logs',name:'web',snapshot:'snap'}}));
    assert.throws(()=>Contract.validate({id:'c5',name:'remote_op',args:{session:'s',action:'docker.restart',name:'web'}}));
    assert(Contract.validate({id:'c6',name:'remote_op_read',args:{session:'s',action:'sys.journal',tail:20,priority:'err'}}));
    assert(Contract.validate({id:'c7',name:'remote_op',args:{session:'s',action:'docker.restart',name:'web',snapshot:'snap'}}));

    // 通过底层 remote 服务保存连接配置并建立真实 SSH 会话（不泄露密码）
    const loaded=remote.load();
    const saved=remote.save({name:'fixture',host:'127.0.0.1',port:server.port,username:'fixture',auth:'password',password:'fixture-secret',remember:true},loaded.version);
    const profileId=saved.profiles[0].id;
    assert(!JSON.stringify(await invoke('remote_state')).includes('fixture-secret'));
    const session=await remote.connect(profileId);
    assert(session?.id);

    await assert.rejects(invoke('remote_overview',{session:'missing-sid'}),/未连接/);
    const ovRes=await invoke('remote_overview',{session:session.id});
    assert(ovRes.ok&&ovRes.snapshot&&ovRes.overview?.cpu?.cores>0&&Array.isArray(ovRes.overview?.disks));

    // 真实文件传输
    fs.mkdirSync(path.join(root,'remote','two'),{recursive:true});
    const src=path.join(root,'upload.txt');fs.writeFileSync(src,'真实传输');
    const stForTransfer=await invoke('remote_state');
    const transfer=await invoke('remote_transfer',{session:session.id,direction:'upload',sources:[src],destination:'/two',snapshot:stForTransfer.snapshot});
    assert.equal(transfer.jobs.length,1);
    for(let i=0;i<100;i++){const st=await invoke('remote_state');if(st.jobs.some(j=>j.id===transfer.jobs[0].id&&j.state==='done'))break;await new Promise(r=>setTimeout(r,20));}
    assert.equal(fs.readFileSync(path.join(root,'remote','two','upload.txt'),'utf8'),'真实传输');

    // 重新采集概览快照（传输完成后 jobs 已变化）
    const ovFresh=await invoke('remote_overview',{session:session.id});
    assert(ovFresh.ok&&ovFresh.snapshot);

    server.control.execReply=[
      {match:'docker system df',out:'TYPE\tTOTAL\nImages\t10\n',code:0},
      {match:'journalctl -n 5 -p err',out:'ERR line 1\n',code:0},
      {match:'docker restart',out:'demo-api\n',code:0},
      {match:'docker ps --filter',out:'running Up 1 second\n',code:0},
      {match:'systemctl restart',out:'Denied\n',code:1},
      {match:'systemctl is-active',out:'inactive\n',code:3},
    ];
    server.control.execLog=[];
    const checksBeforeRead=checks;
    const dfRes=await invoke('remote_op_read',{session:session.id,action:'docker.df'});
    assert(dfRes.ok&&String(dfRes.stdout).includes('Images')&&checks===checksBeforeRead);
    const jRes=await invoke('remote_op_read',{session:session.id,action:'sys.journal',tail:5,priority:'err'});
    assert(jRes.ok&&String(jRes.stdout).includes('ERR line 1'));

    // 服务层双保险：即使跳过 schema 校验直接 dispatch，也禁止跨权限调用
    const logLenBefore=server.control.execLog.length;
    await assert.rejects(invoke('remote_op_read',{session:session.id,action:'docker.restart',name:'demo-api'}),e=>e.code==='OP_PERMISSION_DENIED');
    await assert.rejects(invoke('remote_op',{session:session.id,action:'docker.logs',name:'demo-api',snapshot:ovFresh.snapshot}),e=>e.code==='OP_PERMISSION_DENIED');
    assert.equal(server.control.execLog.length,logLenBefore,'跨权限调用禁止向 SSH 发命令');

    // remote_op 写操作：需要快照并通过 checkpoint，返回退出码与状态回读
    const restartRes=await invoke('remote_op',{session:session.id,action:'docker.restart',name:'demo-api',snapshot:ovFresh.snapshot});
    assert(restartRes.ok&&restartRes.committed&&restartRes.code===0&&String(restartRes.state?.text).includes('running'));
    assert(checks>checksBeforeRead);
    const freshSt=await invoke('remote_state');
    const failRes=await invoke('remote_op',{session:session.id,action:'systemd.restart',unit:'x.service',snapshot:freshSt.snapshot});
    assert.equal(failRes.ok,false);assert.equal(failRes.committed,true);assert.equal(failRes.code,1);assert.equal(failRes.state?.text,'inactive');

    server.control.execReply=[];
    await remote.disconnect(session.id);
  });
  assert(checks>=2);console.log('工作台服务：'+passed+' 通过 / 0 失败');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{remote?.dispose();await server?.close();dom?.window.close();if(path.dirname(path.resolve(root))!==path.resolve(os.tmpdir())||!path.basename(root).startsWith('myide-workbench-services-'))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});});
