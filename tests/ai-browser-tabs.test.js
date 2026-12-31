const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{EventEmitter}=require('events'),{JSDOM}=require('jsdom');
const Contract=require('../src/main/ai/ai-tool-contract'),Adapter=require('../src/main/ai/ai-browser-tools'),Execution=require('../src/main/ai/ai-tool-execution'),{createRegistry}=require('../src/main/ai/ai-runs');
let sequence=0,passed=0;const call=(name,args={})=>({id:'tabs-'+(++sequence),name,args});
function fixture(timeoutMs=1000){
  const dom=new JSDOM(fs.readFileSync(path.join(__dirname,'../renderer/index.html'),'utf8'),{url:'https://tabs.test',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,views=new Map(),actions=[];let active=null;
  w.MI={toast(){}};w.Theme={current:()=> 'crimson'};w.App={root:null,showTool(){w.BrowserPanel.show();}};w.Modal={stack:[]};
  const view=id=>{if(!views.has(id)){const wc=new EventEmitter();Object.assign(wc,{id:views.size+1,url:'',isDestroyed:()=>false,getURL(){return this.url;},getTitle:()=>'',isLoading:()=>false,navigationHistory:{canGoBack:()=>false,canGoForward:()=>false}});views.set(id,{webContents:wc});}return views.get(id);};
  w.myIDE={browser:{selectTab:async id=>{active=id;},viewOpen:async(url,id)=>{active=id;if(url)view(id).webContents.url=url;return{ok:true};},viewHide:async()=>({ok:true}),viewBounds(){},viewNav(){},closeTabs:async ids=>{ids.forEach(id=>views.delete(id));},setColorScheme:async()=>({ok:true}),onState(){},onCmd(){}}};
  for(const file of ['browser-tabs.js','browser.js'])w.eval(fs.readFileSync(path.join(__dirname,'../renderer',file),'utf8'));w.BrowserPanel.init();
  const f={w,actions,hang:false};
  const adapter=Adapter.createService({timeoutMs,getView:()=>views.get(active),ensureView:()=>view(active),panel:async(operation,args)=>{actions.push(operation);if(f.hang)return new Promise(()=>{});return w.BrowserPanel.aiOperation(operation,args);}});
  const registry=createRegistry(),context={rootId:'',sessionId:'s',requestId:'r',generation:1,round:0};registry.begin(1,context);const tools=Execution.createService(registry,{application:(c,ctx)=>adapter.prepare(c,ctx)});tools.bind(1,context);
  f.prepare=c=>tools.prepare(1,context,c);f.execute=c=>tools.once(1,context,c,'application',({proof,verify})=>adapter.execute(proof,verify,()=>{}));f.list=()=>f.execute(call('browser_tabs'));f.close=()=>{w.BrowserPanel.hide();w.close();};f.registry=registry;f.context=context;return f;
}
async function test(name,run){const f=fixture();try{await run(f);passed++;console.log('ok '+name);}finally{f.close();}}
(async()=>{
  await test('仅保留只读 browser_tabs，所有标签写操作工具均已从契约下线',async f=>{
    const s=await f.list();assert(s.ok);assert.equal(s.tabs.length,1);assert.equal(f.actions.filter(x=>x==='tab_open').length,0);
    for(const deleted of ['browser_tab_open','browser_tab_select','browser_tab_move','browser_tab_close','browser_tab_reopen','browser_tab_group_save','browser_tab_group_open','browser_tab_group_rename','browser_tab_group_delete']){
      assert.throws(()=>Contract.validate(call(deleted,{snapshot:s.snapshot})),e=>e.code==='INVALID_TOOL_ARGS',deleted);
    }
  });
  await test('本地地址与URL凭据不外泄，截断列表正确标记',async f=>{
    f.w.BrowserPanel.newTab('file:///private/secret.html');
    f.w.BrowserPanel.newTab('https://user:SECRET_TOKEN@example.test');
    const s=await f.list();
    assert(!JSON.stringify(s).includes('SECRET_TOKEN'));
    assert(!JSON.stringify(s).includes('/private'));
    assert(s.tabs.some(t=>!t.supported));

    const tabs=Array.from({length:101},(_,i)=>({id:'bt-fixture-'+i,url:'https://tab'+i+'.test',title:'标签'+i}));
    f.w.localStorage.setItem('myide-browser-session:@global',JSON.stringify({version:1,tabs,active:tabs[0].id,closed:[]}));
    f.w.BrowserPanel.__testReloadTabs();
    const truncated=await f.list();
    assert(truncated.tabsTruncated);
    assert.equal(truncated.tabs.length,100);
    assert.equal(truncated.tabCount,101);
  });
  await test('browser_tabs 面板超时有界结算',async f=>{
    f.hang=true;
    const result=await f.list();
    assert.equal(result.errorCode,'BROWSER_TIMEOUT');
  });
  console.log('AI多标签接口 '+passed+' 通过 / 0 失败');
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
