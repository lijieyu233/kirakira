const assert=require('assert/strict'),fs=require('fs'),path=require('path'),os=require('os');
const C=require('../src/main/ai/ai-tool-contract'),Names=require('../renderer/ai-project-tools'),{createService}=require('../src/main/ai/ai-project-tools'),{createRegistry}=require('../src/main/ai/ai-runs');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'myide-project-tools-')),context={requestId:'r',sessionId:'s',rootId:root,generation:1,round:0};let count=0;
const call=(name,args={})=>C.validate({id:name+Math.random(),name,args});const test=async(name,fn)=>{await fn();count++;console.log('PASS '+name);};
function outlineFixture(markdown=false){
 const {JSDOM}=require('jsdom'),dom=new JSDOM('<div id="panel-outline"><div class="panel-title">大纲</div><div id="outline"></div></div><div id="ctx-menu"></div>',{url:'https://outline.test',runScripts:'outside-only'}),w=dom.window;
 for(const file of ['vendor/cm6-bundle.min.js','code-editor.js'])w.eval(fs.readFileSync(path.join(__dirname,'../renderer',file),'utf8'));
 const content=markdown?'# 根\n正文\n## 子\n内部\n':JSON.stringify({audio:{emotion:{anger:0.4,happy:0.2},scores:[1,2,3]},other:{status:'live'},empty:{}},null,2);
 const file=path.join(root,markdown?'ops.md':'ops.json'),disk=markdown?'# 磁盘版\n':'{"disk":true}';fs.writeFileSync(file,disk);
 const tab={id:101,path:file,name:path.basename(file),content,editRevision:1,dirty:true},Language=w.CM6.Language;
 const view={state:w.CM6.State.EditorState.create({doc:content,extensions:[markdown?w.CM6.Md.markdown():w.CM6.CodeLangs.json(),Language.codeFolding()]}),dispatch(spec){this.state=this.state.update(spec).state;w.Outline?.syncFromEditor(this);}};
 w.App={root,getPageContext:()=>({projectContext:true}),showTool(){},getProjects:()=>[{path:root}]};w.Viewer={activeTab:tab,cm:{__tab:tab,view,fold:options=>w.CodeEditor.setFold(view,options)},navigateTo:async location=>({ok:true,...location})};w.MI={toast(){},copyText(){}};w.eval(fs.readFileSync(path.join(__dirname,'../renderer/outline.js'),'utf8'));
 let sequence=0;const controller=Names.createController({App:w.App,Viewer:w.Viewer,Outline:w.Outline,uuid:()=>String(++sequence)});
 return {w,tab,view,content,disk,controller,run:(name,args={},ctx=context)=>controller.operate(call(name,args),ctx),close:()=>w.close()};
}
(async()=>{try{
await test('精简后仅公开 2 个只读大纲工具，project_tree 仅保留内部 schemas 与 projectOnly',()=>{
 assert.equal(Names.tools.length,2);
 assert.deepEqual(Names.tools.map(t=>t.function.name),['outline_read','outline_section']);
 assert.deepEqual(Names.publicNames,['outline_read','outline_section']);
 assert.equal(Names.publicHas('outline_read'),true);
 assert.equal(Names.publicHas('outline_section'),true);
 assert.equal(Names.publicHas('project_tree'),false);
 assert.equal(Names.has('project_tree'),true);
 assert.deepEqual(Names.projectOnly,['project_tree','outline_read','outline_section']);
 for(const deleted of ['project_open_file','project_reveal','project_directory','project_list','outline_fold','outline_sync','outline_jump','outline_expand']){
  assert.equal(Names.has(deleted),false,deleted);
  assert.throws(()=>call(deleted,{}),e=>e.code==='INVALID_TOOL_ARGS');
 }
 assert.throws(()=>call('outline_section',{snapshot:'s',heading:3}),e=>e.code==='INVALID_TOOL_ARGS');
 assert.throws(()=>call('outline_read',{script:'evil'}),e=>e.code==='INVALID_TOOL_ARGS');
 assert.equal(call('project_tree',{path:'.'}).args.path,'.');
});
await test('内部 project_tree 有界枚举，绝对目标与类型由主进程验证，链接不能越界',async()=>{
 fs.mkdirSync(path.join(root,'dir'));fs.writeFileSync(path.join(root,'doc.md'),'# test');
 const service=createService({panel:async()=>({ok:true})});
 let proof=service.prepare(call('project_tree',{path:'.'}),context),result=await service.execute(proof,proof.verify);
 assert(result.items.some(x=>x.path==='doc.md'));
 for(let i=0;i<255;i++)fs.writeFileSync(path.join(root,'dir',String(i)),'.');
 proof=service.prepare(call('project_tree',{path:'dir'}),context);
 result=await service.execute(proof,proof.verify);
 assert.equal(result.items.length,250);assert(result.truncated);
 const outside=fs.mkdtempSync(path.join(os.tmpdir(),'myide-outside-'));
 try{
  fs.symlinkSync(outside,path.join(root,'link'),process.platform==='win32'?'junction':'dir');
  assert.throws(()=>service.prepare(call('project_tree',{path:'link'}),context),e=>e.code==='OUTSIDE_AI_ROOT');
  fs.unlinkSync(path.join(root,'link'));
 }finally{fs.rmdirSync(outside);}
});
await test('取消运行、调用ID重发不会重复派发大纲读取操作',async()=>{
 const registry=createRegistry();registry.begin(1,context);let dispatched=0;
 const tab={id:1,path:path.join(root,'doc.md'),name:'doc.md',content:'# 根\n正文',editRevision:1,dirty:true};
 const adapter=createService({panel:async(c)=>{if(c.name==='outline_guard')return {path:tab.path};if(c.name==='outline_read'){dispatched++;return {ok:true,items:[]};}return {ok:true};}});
 const tools=require('../src/main/ai/ai-tool-execution').createService(registry,{application:(c,ctx)=>adapter.prepare(c,ctx)});
 tools.bind(1,context);
 const c=call('outline_read',{});
 const execute=()=>tools.once(1,context,c,'application',({proof,verify})=>adapter.execute(proof,verify));
 await Promise.all([execute(),execute()]);assert.equal(dispatched,1);
 registry.finish(1,context,'cancelled');await assert.rejects(execute());assert.equal(dispatched,1);
});
await test('大纲绑定当前未保存正文，旧快照/文件切换/独立页面拒绝读取',async()=>{
 const tab={id:1,path:path.join(root,'doc.md'),name:'doc.md',content:'# 未保存\n正文',editRevision:4,dirty:true};let page=true;
 const App={root,getPageContext:()=>({projectContext:page}),getProjects:()=>[{path:root}]},Viewer={activeTab:tab},Outline={refresh:async()=>{},controlState:()=>({items:[{text:'未保存',line:1,level:1}]}),sectionText:()=>tab.content};
 const controller=Names.createController({App,Viewer,Outline,uuid:()=>String(Math.random())});
 const snapshot=await controller.operate(call('outline_read'),context);
 assert(snapshot.dirty);assert.equal(snapshot.items[0].text,'未保存');
 const target={snapshot:snapshot.snapshot,heading:'heading-0'};
 const section=await controller.operate(call('outline_section',target),context);
 assert(section.text.includes('未保存'));
 tab.content+='改';await assert.rejects(controller.operate(call('outline_section',target),context),e=>e.code==='OUTLINE_CHANGED');
 tab.content='# 未保存\n正文';Viewer.activeTab={...tab,id:2};await assert.rejects(controller.operate(call('outline_section',target),context),e=>e.code==='OUTLINE_CHANGED');
 page=false;await assert.rejects(controller.operate(call('outline_read'),context),e=>e.code==='PROJECT_PAGE_REQUIRED');
});
await test('大纲路径由主进程核验，不读取项目外文件的正文',async()=>{
 const outside=fs.mkdtempSync(path.join(os.tmpdir(),'myide-outline-outside-')),file=path.join(outside,'secret.md');fs.writeFileSync(file,'# outside');
 let reads=0;
 const service=createService({panel:async c=>{if(c.name==='outline_guard')return {path:file};if(c.name==='outline_read')reads++;return {ok:true};}});
 const proof=service.prepare(call('outline_read'),context);
 try{await assert.rejects(service.execute(proof,proof.verify),e=>e.code==='OUTSIDE_AI_ROOT');assert.equal(reads,0);}
 finally{fs.rmSync(outside,{recursive:true,force:true});}
});
await test('JSON 与 Markdown 读取未保存结构与原文，不修改磁盘或编辑器',async()=>{
 const f=outlineFixture();
 try{
  const read=await f.run('outline_read');
  assert.equal(read.format,'json');assert.equal(read.syncEnabled,false);assert(read.canFold&&read.dirty);
  assert(read.items.every(h=>['Object','Array'].includes(h.type)));
  assert(!read.items.some(h=>h.text==='anger'));
  const emotion=read.items.find(h=>h.text==='emotion');
  const section=await f.run('outline_section',{snapshot:read.snapshot,heading:emotion.id});
  assert(section.text.includes('anger'));assert(!section.text.includes('disk'));
  assert.equal(fs.readFileSync(f.tab.path,'utf8'),f.disk);
 }finally{f.close();}
 const md=outlineFixture(true);
 try{
  const read=await md.run('outline_read');
  assert.equal(read.format,'markdown');
  const section=await md.run('outline_section',{snapshot:read.snapshot,heading:read.items[0].id});
  assert(section.text.includes('正文'));
 }finally{md.close();}
});
await test('主进程向面板绑定核验过的确切文件，等待期间切页不能读取其他文件',async()=>{
 const f=outlineFixture();
 try{
  const service=createService({panel:async(c,ctx,target)=>{if(c.name==='project_guard')return {ok:true};if(c.name==='outline_guard')return {path:f.tab.path};assert.equal(target,f.tab.path);f.w.Viewer.activeTab={...f.tab,id:102,path:path.join(root,'another.json')};return f.controller.operate(c,ctx,target);}});
  const proof=service.prepare(call('outline_read'),context);await assert.rejects(service.execute(proof,proof.verify),e=>e.code==='OUTLINE_CHANGED');
 }finally{f.close();}
});
await test('JSON超长字段名按300字符预算返回，不从内部树key绕过截断',async()=>{
 const f=outlineFixture();
 try{
  const label='长'.repeat(10000),content=JSON.stringify({[label]:{value:1}});
  f.view.dispatch({changes:{from:0,to:f.view.state.doc.length,insert:content}});f.tab.content=content;f.tab.editRevision++;
  const read=await f.run('outline_read');
  assert(read.truncated);assert.equal(read.items[1].text.length,300);assert(!Object.hasOwn(read.items[1],'key'));assert(JSON.stringify(read).length<5000);
 }finally{f.close();}
});
console.log('AI项目与大纲：'+count+' 通过 / 0 失败');
}finally{fs.rmSync(root,{recursive:true,force:true});}})().catch(error=>{console.error(error.stack);process.exitCode=1;});
