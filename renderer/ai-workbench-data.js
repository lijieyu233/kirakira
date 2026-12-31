(()=>{
  const W=AiWorkbench;
  W.register('database',{state:()=>DbPanel.aiState(),async operate(call,context){
    const a=call.args;
    if(call.name==='database_state'){
      const s=await DbPanel.aiState();
      let schema={};
      if(a.connection)schema=await DbPanel.aiOperate(a);
      const jobs=await myIDE.ai.workbenchDatabase(context,call,s.handle);
      if(!jobs.ok)W.fail(jobs.errorCode||'DATABASE_QUERY',jobs.error);
      return W.observe('database',{...s,...schema,...jobs});
    }
    await W.checkpoint(call,context);
    if(call.name==='database_connect')return DbPanel.aiOperate(a);
    const s=await DbPanel.aiState();
    if(call.name==='database_query'&&(!s.handle||s.active!==a.connection))W.fail('DATABASE_CONNECTION','请先连接指定配置');
    const r=await myIDE.ai.workbenchDatabase(context,call,s.handle);
    if(!r.ok)W.fail(r.errorCode||'DATABASE_QUERY',r.error);
    return r;
  }});
})();
