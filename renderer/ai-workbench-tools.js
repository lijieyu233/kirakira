(function(host,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else host.AiWorkbenchTools=api;})(typeof window==='object'?window:globalThis,()=>{
  const str=(maxLength=200)=>({type:'string',maxLength}), id={...str(),minLength:1}, text=str(256*1024), bool={type:'boolean'}, integer=(minimum=0,maximum=1000000)=>({type:'integer',minimum,maximum});
  const choice=(...values)=>({type:'string',enum:values}), list=(items=id,maxItems=200)=>({type:'array',items,maxItems}), object=properties=>({type:'object',properties,additionalProperties:false});
  const definitions={};
  function tool(name,module,description,properties={},kind=null,project=false,reads=[]){
    const required=Object.keys(properties).filter(k=>k.endsWith('!')).map(k=>k.slice(0,-1));
    const fields=Object.fromEntries(Object.entries(properties).map(([k,v])=>[k.replace(/!$/,''),v]));
    if(kind){fields.snapshot=id;required.push('snapshot');}
    definitions[name]={name,module,description,kind,project,reads,parameters:{...object(fields),required}};
  }
  // ── 编辑器感知（纯只读） ──
  tool('editor_state','editor','读取标签、未保存缓冲区、选区与文档版本；正文按offset/limit分页。',{tab:id,offset:integer(),limit:integer(1,30000)});
  // ── 阅读器与书架（10 个） ──
  tool('reader_library','reader','分页查询当前工作区书架、最近阅读和进度，返回稳定book标识、相对路径与资料目录；自动识别TXT、EPUB、CBZ。',{query:str(300),offset:integer(),limit:integer(1,50),includeRemoved:bool});
  tool('reader_state','reader','读取当前只读书籍、章节/页码、TXT分章方式及识别标题数量、阅读偏好和书签；不包含后台项目。');
  tool('reader_read','reader','分页读取当前小说章节纯文本或章节目录；漫画返回图片数量，不执行书内脚本。',{query:choice('text','toc'),offset:integer(),limit:integer(1,12000)});
  tool('reader_search_book','reader','跨章节全文检索当前书籍，返回带章节标题、页码、上下文摘要与 kira-book:// 回跳锚点的精准引用。',{'query!':str(300),limit:integer(1,50),chapterIndex:integer(0,9999),snippetChars:integer(40,500)});
  tool('reader_notes','reader','分页读取当前工作区书籍的摘录、阅读笔记和章节总结；kind=note包含有正文的原文笔记及独立笔记，原文笔记仍保留kind=excerpt及同一ID；返回reader模块快照。',{offset:integer(),limit:integer(1,10),kind:choice('all','excerpt','note','summary'),query:str(200)});
  tool('reader_note_write','reader','按reader_notes快照保存或删除当前书籍的阅读笔记、摘录与章节总结；note为空新建，提供note只更新给定字段，保存到工作区且不改原书。摘录附属笔记使用save并将body置空来清除；remove删除整条摘录及附属笔记。',{'operation!':choice('save','remove'),note:id,kind:choice('excerpt','note','summary'),title:str(120),body:str(10000),quote:str(4000)},'write');
  tool('reader_control','reader','使用reader_state快照翻页、跳转章节、重新读取磁盘书籍、设置阅读外观或增删书签；不会改写书籍。',{'operation!':choice('goto','next','previous','reload','preferences','bookmark_add','bookmark_remove'),index:integer(0,9999),bookmark:id,fontSize:integer(12,36),lineHeight:{type:'number',minimum:1.2,maximum:2.6},width:integer(320,1400),theme:choice('paper','sepia','green','eink','dark','oled','system'),fontFamily:choice('serif','sans','song','kai','fang'),direction:choice('ltr','rtl')},'write');
  tool('reader_companion_list','reader','列出当前书籍伴读目录的绑定信息与所有文件（含 index.md、*.md、*.drawio 等）；返回reader模块快照。');
  tool('reader_companion_read','reader','分页读取当前书籍伴读目录内指定相对路径文本文件（默认 index.md），仅限伴读目录内文件。',{path:str(512),offset:integer(),limit:integer(1,24000)});
  tool('reader_companion_write','reader','按reader模块快照在当前书籍伴读目录内创建、写入或追加 .md / .drawio 等伴读文件，不改动原书。',{'path!':str(512),'content!':text,mode:choice('write','append','create')},'write');
  // ── 学习工作台（5 个） ──
  tool('study_state','study','读取学习工作台当前视频标题、播放秒数、总时长、当前字幕句、笔记与字幕缓存路径；返回study模块快照。');
  tool('study_transcript','study','按时间区间(from/to 秒)或关键词分页读取学习工作台的同步字幕流；支持只读切片避免塞爆上下文。',{from:{type:'number',minimum:0,maximum:86400},to:{type:'number',minimum:0,maximum:86400},query:str(200),offset:integer(),limit:integer(1,120)});
  tool('study_capture_frame','study','截取学习工作台当前视频画面并保存到当前笔记同级 assets/ 目录，返回相对路径与当前时间戳。',{save:bool});
  tool('study_seek','study','使用study_state快照将学习工作台视频跳转到指定秒数，可选是否暂停。',{'seconds!':{type:'number',minimum:0,maximum:86400},pause:bool},'write');
  tool('study_open_artifact','study','使用study_state快照在编辑区打开或新建项目内学习产物（如 notes.md、*.drawio、*.html）。',{'path!':str(1024)},'write',true);
  // ── 服务进程管理（诊断，其余 5 个在 ai-launch-tools.js） ──
  tool('launch_diagnose','launch','核对指定程序配置、PID归属、端口、就绪状态与当前日志，不停止进程。',{'program!':id});
  // ── 远程服务器与运维（5 个，其余 6 个终端工具在 ai-ssh-tools.js） ──
  tool('remote_state','remote','读取服务器公开配置、会话、传输任务及指定本地/远程目录，不返回认证秘密。',{session:id,path:str(4096),local:bool});
  tool('remote_overview','remote','采集已连接远程服务器的系统概览（CPU/内存/Swap/磁盘/端口/服务/Docker/进程/GPU/定时任务），只读并返回remote快照。',{'session!':id});
  tool('remote_op_read','remote','在已连接远程服务器执行只读白名单运维查询（日志/状态/进程/磁盘/定时任务/GPU），禁止写操作。',{'session!':id,'action!':choice('docker.logs','docker.inspect','docker.df','systemd.status','systemd.logs','systemd.isEnabled','systemd.timers','systemd.timerStatus','proc.list','proc.detail','disk.usage','disk.size','disk.bigFiles','disk.aptCache','disk.journalSize','sys.journal','sys.dmesg','cron.list','gpu.status'),name:id,unit:id,pid:id,path:str(4096),tail:integer(1,2000),priority:choice('emerg','alert','crit','err','warning','notice','info','debug','0','1','2','3','4','5','6','7')});
  tool('remote_op','remote','在已连接远程服务器执行白名单运维写操作（容器/服务启停、结束进程、缓存与日志清理），需要remote快照并强制审批。',{'session!':id,'action!':choice('docker.start','docker.stop','docker.restart','docker.pause','docker.unpause','docker.remove','docker.pruneImages','systemd.start','systemd.stop','systemd.restart','systemd.reload','proc.kill','disk.cleanApt','disk.vacuumJournal'),name:id,unit:id,pid:id,size:str(32)},'run');
  tool('remote_transfer','remote','上传或下载明确文件列表，返回传输ID与冲突；覆盖需明确指定。',{'session!':id,'direction!':choice('upload','download'),'sources!':list(str(4096)),'destination!':str(4096),overwrite:bool},'run');
  // ── 数据库工作台（4 个） ──
  tool('database_state','database','读取脱敏连接配置、连接状态、表/字段结构及查询任务。',{connection:id,table:id,job:id});
  tool('database_connect','database','连接或断开一个已保存的数据库配置。',{'operation!':choice('connect','disconnect'),'connection!':id},'run');
  tool('database_query','database','异步执行SQL；默认数据库级只读约束，写入必须write=true且逐次确认。结果按页读取，可取消。',{'connection!':id,'sql!':str(100000),'write':bool,'params':list({type:['string','number','boolean','null']},1000)},'run');
  tool('database_job','database','分页读取查询结果、取消查询，或导出结果到指定文件。',{'operation!':choice('read','cancel','export'),'job!':id,'offset':integer(),'limit':integer(1,500),'destination':str(4096)},'write',false,['read']);
  function check(value,schema,key='args'){
    const types=Array.isArray(schema.type)?schema.type:[schema.type];const type=value===null?'null':Array.isArray(value)?'array':typeof value;
    if(!types.includes(type)&&!(types.includes('integer')&&Number.isSafeInteger(value)))throw Error(key+'类型无效');
    if(schema.enum&&!schema.enum.includes(value))throw Error(key+'值无效');
    if(typeof value==='string'&&(value.length>(schema.maxLength??4096)||value.length<(schema.minLength??0)||value.includes('\0')||schema.pattern&&!new RegExp(schema.pattern).test(value)))throw Error(key+'文本无效或超出预算');
    if(typeof value==='number'&&(!Number.isFinite(value)||value<(schema.minimum??-Infinity)||value>(schema.maximum??Infinity)))throw Error(key+'数值超出范围');
    if(type==='array'){if(value.length>(schema.maxItems??200))throw Error(key+'数组超出预算');value.forEach((v,i)=>check(v,schema.items,key+'['+i+']'));}
    if(type==='object'){
      const props=schema.properties||{},open=schema.additionalProperties!==false;
      if(![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw Error(key+'必须是普通对象');
      for(const k of Object.keys(value)){if(!Object.hasOwn(props,k)){if(!open)throw Error(key+'含未知字段 '+k);continue;}check(value[k],props[k],key+'.'+k);}
      for(const k of schema.required||[])if(!Object.hasOwn(value,k))throw Error(key+'缺少字段 '+k);
    }
  }
  const enabledModules=new Set(['editor','reader','study','launch','remote','database']);
  for(const [name,d] of Object.entries(definitions))if(!enabledModules.has(d.module))delete definitions[name];
  const has=name=>Object.hasOwn(definitions,name);
  const effect=call=>{
    if(!has(call.name))return null;
    // 与 ai-tool-router.js 参数级只读口径保持单一真源：database_query 在 write !== true 时为只读查询
    if(call.name==='database_query'&&call.args?.write!==true)return null;
    return definitions[call.name].reads.includes(call.args?.operation)?null:definitions[call.name].kind;
  };
  function validateCall(call){try{check(call.args,definitions[call.name].parameters);if(JSON.stringify(call.args).length>512*1024)throw Error('参数超过512KiB');return Object.freeze({id:call.id,name:call.name,args:JSON.parse(JSON.stringify(call.args))});}catch(error){error.code='INVALID_TOOL_ARGS';throw error;}}
  const tools=Object.values(definitions).map(d=>({type:'function',function:{name:d.name,description:d.description+(d.kind?' 修改前先读取对应模块状态，传回snapshot；快照过期需重新读取。':''),parameters:d.parameters}}));
  return {definitions,tools,schemas:Object.fromEntries(Object.keys(definitions).map(k=>[k,{}])),labels:Object.fromEntries(Object.values(definitions).map(d=>[d.name,d.description.split('，')[0].slice(0,32)])),has,effect,validateCall};
});
