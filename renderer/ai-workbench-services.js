(()=>{
  const W=AiWorkbench,F=W.fail;
  const unwrap=r=>{if(!r?.ok)F(r?.errorCode||'SERVICE_FAILED',r?.error||'服务未确认成功');return r.data;};
  async function launchConfig(){
    const paths=await myIDE.launch.paths(),source=await myIDE.fs.readFile(paths.configFile);
    if(source?.error&&source.errorCode!=='ENOENT')F('LAUNCH_CONFIG_READ',source.error);
    let config;
    try{config=source?.error?{entries:[],apiOrigins:[],keepOnExit:false}:JSON.parse(source.content);}catch{F('INVALID_LAUNCH_CONFIG','启动配置损坏，未按空配置覆盖');}
    if(!Array.isArray(config?.entries)||config.entries.length>1000)F('INVALID_LAUNCH_CONFIG','启动配置无效');
    return {paths,source,config};
  }
  function entry(entries,id){
    const matches=entries.filter(e=>e.id===id||e.name===id);
    if(matches.length!==1)F('PROGRAM_NOT_FOUND','程序ID不存在或名称有歧义');
    return matches[0];
  }
  W.register('launch',{state:async()=>{const s=await launchConfig();return {config:s.config,version:s.source.version};},async operate(call){
    const a=call.args,s=await launchConfig();
    if(call.name==='launch_diagnose'){
      const e=entry(s.config.entries,a.program);
      return {ok:true,program:e,status:(await myIDE.launch.status([e]))[0],portListening:e.port?await myIDE.launch.portCheck(e.port):null,logs:await myIDE.launch.logs(e.id)};
    }
    F('INVALID_TOOL_ARGS','未知启动诊断操作');
  }});
  async function remoteState(){const config=unwrap(await myIDE.remote.load()),current=unwrap(await myIDE.remote.snapshot());return {config,...current};}
  W.register('remote',{state:remoteState,async operate(call,context){
    const a=call.args,s=await remoteState();
    if(AiWorkbenchTools.effect(call))await W.checkpoint(call,context);
    const requireConnectedSession=sessionId=>{const sess=s.sessions.find(p=>p.id===sessionId);if(!sess||sess.state!=='connected')F('SESSION_NOT_CONNECTED','会话不存在或未连接');return sess;};
    if(call.name==='remote_state'){
      let listing;
      if(a.path)listing=unwrap(await(a.local?myIDE.remote.localList(a.path):myIDE.remote.list(a.session,a.path)));
      return W.observe('remote',{...s,...(listing?{listing}:{})});
    }
    if(call.name==='remote_overview'){
      requireConnectedSession(a.session);
      const overview=unwrap(await myIDE.remote.overview(a.session));
      return W.observe('remote',{session:a.session,overview});
    }
    if(call.name==='remote_op_read'){
      requireConnectedSession(a.session);
      if(!unwrap(await myIDE.remote.opIsRead(a.action)))F('OP_PERMISSION_DENIED','只读运维工具禁止执行写操作：'+a.action);
      const opArgs={};for(const k of ['name','unit','pid','path','tail','priority'])if(Object.hasOwn(a,k))opArgs[k]=a[k];
      return {ok:true,session:a.session,...unwrap(await myIDE.remote.op(a.session,a.action,opArgs))};
    }
    if(call.name==='remote_op'){
      requireConnectedSession(a.session);
      if(unwrap(await myIDE.remote.opIsRead(a.action)))F('OP_PERMISSION_DENIED','写运维工具禁止混入只读操作：'+a.action);
      const opArgs={};for(const k of ['name','unit','pid','size'])if(Object.hasOwn(a,k))opArgs[k]=a[k];
      const result=unwrap(await myIDE.remote.op(a.session,a.action,opArgs));
      return {ok:result.ok!==false,committed:true,session:a.session,...result};
    }
    if(call.name==='remote_transfer')return {ok:true,...unwrap(await myIDE.remote.enqueue(a.session,a.direction,a.sources,a.destination,a.overwrite===true))};
    F('INVALID_TOOL_ARGS','未知远程操作');
  }});
})();
