const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict'),{JSDOM}=require('jsdom');
const Contract=require('../src/main/ai/ai-tool-contract'),Names=require('../renderer/ai-workbench-tools');
const {createService}=require('../src/main/ai/ai-workbench-tools'),{createRegistry}=require('../src/main/ai/ai-runs'),{createService:createExecution}=require('../src/main/ai/ai-tool-execution');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'myide-workbench-test-'));let passed=0;
async function test(name,run){await run();passed++;console.log('ok '+name);}
const call=(name,args={},id='call')=>({id,name,args});
(async()=>{
  await test('共用schema保留 26 个精简工作台工具，拒绝已删工具与未知字段',async()=>{
    assert.equal(Names.tools.length,26);
    assert(Contract.isApplication('editor_state'));
    assert(Contract.isApplication('reader_library'));
    assert(Contract.isApplication('study_state'));
    assert(Contract.isApplication('database_query'));
    assert.equal(Names.effect({name:'editor_state',args:{}}),null);
    assert.equal(Names.effect({name:'database_query',args:{connection:'c1',sql:'SELECT 1'}}),null);
    assert.equal(Names.effect({name:'database_query',args:{connection:'c1',sql:'SELECT 1',write:false}}),null);
    assert.equal(Names.effect({name:'database_query',args:{connection:'c1',sql:'DELETE FROM t',write:true}}),'run');
    assert.equal(Names.effect({name:'database_job',args:{job:'j1',operation:'read'}}),null);
    assert.equal(Names.effect({name:'database_job',args:{job:'j1',operation:'export',snapshot:'s'}}),'write');
    for(const deleted of ['editor_control','outline_change','ui_state','workbench_state','ui_dialogs','ui_dialog_action','ui_selection','markdown_control','git_state','git_control']){
      assert.equal(Names.has(deleted),false,deleted);
      assert.throws(()=>Contract.validate(call(deleted,{})),e=>e.code==='INVALID_TOOL_ARGS',deleted);
    }
    assert.throws(()=>Contract.validate(call('editor_state',{script:'x'})),/未知字段/);
  });
  const dom=new JSDOM('<div id="sidebar"></div><div id="ai-panel"></div>',{runScripts:'outside-only',url:'http://localhost'}),w=dom.window;
  Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
  const tab={id:1,path:root+'/a.md',name:'a.md',content:'# One\n\nbody\n# Two\nlast',editRevision:1,dirty:false,mode:'source'};
  let doc=tab.content,sel={from:0,to:0,head:0};
  const cm={__tab:tab,view:{hasFocus:true,state:{get selection(){return {main:sel};},sliceDoc:(a,b)=>doc.slice(a,b),readOnly:false},dispatch(){}},setCursor(a,b){sel={from:a,to:b??a,head:b??a};}};
  Object.assign(w,{TextEncoder,App:{root,getPageContext:()=>({id:'project',projectContext:true}),getTool:()=> 'project',getProjects:()=>[{path:root}],openProject:async p=>{w.App.root=p;return true;}},Viewer:{activeTab:tab,openTabs:[tab],cm,applyFontSize:()=>{},renderActive:()=>{},revealLine:()=>{},saveTab:async()=>({ok:true}),saveAllDirty:async()=>({ok:true}),closeTab:async()=>{throw Error('dirty不应关闭');}},Outline:{refresh:async()=>{}},Tree:{getExpandedPaths:()=>[]},Modal:{stack:[]}});
  for(const file of ['ai-workbench-tools.js','ai-workbench.js','ai-workbench-editor.js'])w.eval(fs.readFileSync(path.join(__dirname,'../renderer',file),'utf8'));
  const context={rootId:root,requestId:'request',sessionId:'session',generation:1,round:0};
  const panel=(operation,payload)=>w.AiWorkbench.dispatch(operation,JSON.parse(JSON.stringify(payload)));
  const invoke=(name,args={})=>panel('operate',{call:call(name,args),context});
  await test('只读 editor_state 准确返回未保存缓冲区与标题',async()=>{
    const r=await invoke('editor_state');
    assert.equal(r.text,doc);
    assert.equal(r.headings.length,2);
    assert.equal(r.headings[0].title,'One');
    assert.equal(r.headings[1].title,'Two');
  });
  await test('项目变化后旧请求不能读取新项目缓冲区',async()=>{
    w.App.root=root+'/other';
    await assert.rejects(invoke('editor_state'),/项目/);
    w.App.root=root;
  });
  await test('editor_state 经主进程执行账本只读运行且取消后拒绝',async()=>{
    const registry=createRegistry();registry.begin(1,context);let adapter,reads=0;
    const execution=createExecution(registry,{application:(c,x)=>adapter.prepare(c,x)});execution.bind(1,context);
    adapter=createService({panel:async(operation,payload)=>{if(operation==='operate')reads++;return panel(operation,payload);},rootDirectory:()=>root});
    const c=call('editor_state',{},'read-once');
    const run=()=>execution.once(1,context,c,'application',({proof,verify})=>adapter.execute(proof,verify));
    const results=await Promise.all([run(),run()]);assert(results.every(r=>r.ok));assert.equal(reads,1);
    registry.finish(1,context,'cancelled');const stopped=await run().catch(e=>({errorCode:e.code}));assert(stopped.errorCode);
  });
  dom.window.close();
  console.log('工作台接口：'+passed+' 通过 / 0 失败');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{if(path.dirname(path.resolve(root))!==path.resolve(os.tmpdir())||!path.basename(root).startsWith('myide-workbench-test-'))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});});
