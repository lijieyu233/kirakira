(function(host,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else host.AiProjectTools=api;})(typeof window==='object'?window:globalThis,()=>{
  // 内部 schemas 保留 project_tree 仅供主进程 Antigravity 项目 MCP 复用（不暴露给公共 AI 工具清单）。
  const schemas={project_tree:{path:['path',false]},outline_read:{},outline_section:{snapshot:['selector',true],heading:['selector',true]}};
  const publicNames=['outline_read','outline_section'];
  const labels={project_tree:'查看项目文件树',outline_read:'读取当前大纲',outline_section:'读取大纲章节'};
  const descriptions={
    project_tree:'列出当前项目内指定目录的直接子项，默认根目录。最多250项，truncated=true表示未列全；不递归、不读取文件正文。',
    outline_read:'读取当前Markdown标题或JSON对象/数组大纲，最多500项；返回snapshot和heading ID、结构类型、子项、树展开状态、编辑器折叠状态及同步开关。使用当前未保存正文；普通JSON字段不进入大纲。',
    outline_section:'按outline_read快照读取Markdown整节或JSON结构的原文，最多20000字符；JSON片段从字段名开始，不保证能单独JSON.parse。不修改正文或剪贴板。',
  };
  const tools=publicNames.map(name=>({type:'function',function:{name,description:descriptions[name],parameters:{type:'object',additionalProperties:false,properties:Object.fromEntries(Object.entries(schemas[name]).map(([k])=>[k,{type:'string',description:k==='path'?'项目内相对路径':'outline_read返回的标识，不可猜测'}])),required:Object.entries(schemas[name]).filter(([,v])=>v[1]).map(([k])=>k)}}}));
  const projectOnly=['project_tree','outline_read','outline_section'];
  function createController({App,Viewer,Outline,uuid=()=>crypto.randomUUID()}){
    let observation=null;
    const fail=(code,message)=>{throw Object.assign(Error(message),{code});};
    const key=value=>String(value||'').replace(/\\/g,'/').replace(/\/$/,'').toLowerCase();
    function guard(context){if(key(App.root)!==key(context.rootId))fail('PROJECT_CHANGED','项目已变化，请重新查看当前页面');if(!App.getPageContext().projectContext)fail('PROJECT_PAGE_REQUIRED','当前页面不附带项目，请先返回项目页面');}
    function current(){const tab=Viewer.activeTab;if(!tab||tab.error||tab.dir||!/\.(md|markdown|json)$/i.test(tab.name||''))fail('OUTLINE_UNAVAILABLE','请先打开可读取的Markdown或JSON文件');if(!key(tab.path).startsWith(key(App.root)+'/'))fail('OUTSIDE_AI_ROOT','当前文件不属于当前项目');return tab;}
    function stateResult(tab){const state=Outline.controlState(),items=state.items;return {format:/\.json$/i.test(tab.name||'')?'json':'markdown',syncEnabled:state.syncEnabled??false,canFold:state.canFold??false,items:items.slice(0,500).map((h,i)=>{
      const item={...h};delete item.key;return {...item,id:'heading-'+i,text:h.text.slice(0,300)};
    }),truncated:items.length>500||items.some(h=>h.text.length>300),total:items.length};}
    function observed(a){const tab=current();if(!observation||key(App.root)!==key(observation.root)||a.snapshot!==observation.snapshot||tab.id!==observation.id||tab.path!==observation.path||tab.editRevision!==observation.revision||tab.content!==observation.content)fail('OUTLINE_CHANGED','大纲所属项目、文件或正文已变化，请重新读取大纲');const index=a.heading==null?null:observation.items.findIndex(item=>item.id===a.heading);if(index===-1)fail('OUTLINE_HEADING_INVALID','章节不在当前大纲结果中');return {tab,index};}
    async function operate(call,context,target){
      guard(context);const a=call.args;
      if(call.name==='project_guard')return {ok:true};
      if(call.name==='outline_guard')return {ok:true,path:current().path};
      if(call.name.startsWith('outline_')&&target&&current().path!==target)fail('OUTLINE_CHANGED','主进程核验后切换了文件，请重新读取大纲');
      if(call.name==='outline_read'){const tab=current();await Outline.refresh(tab);guard(context);if(tab!==Viewer.activeTab)fail('OUTLINE_CHANGED','读取时切换了文件');const state=stateResult(tab);observation={snapshot:uuid(),root:App.root,id:tab.id,path:tab.path,revision:tab.editRevision,content:tab.content,items:state.items};return {ok:true,...state,snapshot:observation.snapshot,path:tab.path,dirty:!!tab.dirty,items:observation.items};}
      const {tab,index}=observed(a);
      if(call.name==='outline_section'){const text=Outline.sectionText(index,'full');return {ok:true,path:tab.path,heading:a.heading,text:text.slice(0,20000),truncated:text.length>20000};}
      fail('INVALID_TOOL_ARGS','不是大纲读取操作');
    }
    return {operate};
  }
  let controller;
  async function operate(call,context,target){controller ||= createController({App:window.App,Viewer:window.Viewer,Outline:window.Outline});return controller.operate(call,context,target);}
  return {schemas,tools,labels,projectOnly,publicNames,publicHas:name=>publicNames.includes(name),has:name=>Object.hasOwn(schemas,name),createController,operate};
});
