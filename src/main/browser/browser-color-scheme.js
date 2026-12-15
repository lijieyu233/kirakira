// 网站未实现prefers-color-scheme时也需要变暗；CDP只作用于网页视图，不改IDE或反转整个窗口。
// 深色模式下同时设置原生 WebContentsView 底色与 Blink 默认文档画布底色，避免新建标签、跨源导航或慢载时闪白屏。
const DARK_BG_HEX = '#121316';
const LIGHT_BG_HEX = '#ffffff';
const DARK_BG_RGBA = { r: 18, g: 19, b: 22, a: 1 };

function createService({nativeTheme,onError=()=>{}}){
  let mode='dark',queue=Promise.resolve();
  const contents=new Set();
  const views=new Map();
  const states=new WeakMap();
  const getState=wc=>{
    let st=states.get(wc);
    if(!st){st={navId:0,lastAppliedNavId:-1,lastAppliedUrl:'',lastAppliedKey:''};states.set(wc,st);}
    return st;
  };
  const currentUrlOf=(wc,explicitUrl)=>{
    if(typeof explicitUrl==='string'&&explicitUrl)return explicitUrl;
    try{return typeof wc?.getURL==='function'?String(wc.getURL()||''):'';}catch{return '';}
  };
  const isDark=(source=mode)=>source==='dark'||(source==='system'&&!!nativeTheme.shouldUseDarkColors);
  const isAlive = wc => {
    try { return !!(wc && !wc.isDestroyed()); } catch { return false; }
  };
  const syncSurface=(target,dark)=>{
    const bg=dark?DARK_BG_HEX:LIGHT_BG_HEX;
    const targets=target?[target]:[...contents];
    for(const wc of targets){
      if(!isAlive(wc))continue;
      const view=views.get(wc);
      if(view&&typeof view.setBackgroundColor==='function'){
        try{view.setBackgroundColor(bg);}catch{}
      }
    }
  };
  const apply=(target,{force=false,url=''}={})=>{
    syncSurface(target,isDark());
    const next=queue.catch(()=>{}).then(async()=>{
      const source=mode,dark=isDark(source),key=source+'|'+(dark?'1':'0');
      syncSurface(target,dark);
      const targets=target?[target]:[...contents];let applied=0;
      for(const wc of targets){
        if(!isAlive(wc))continue;
        const st=getState(wc);
        const curUrl=currentUrlOf(wc,url);
        const alreadyAttached=!!(wc.debugger&&wc.debugger.isAttached());
        // 同一导航周期内 URL 与深浅模式未变且 debugger 仍附着时，跳过重复下发 3 条完全相同的 Emulation 命令
        if(!force&&alreadyAttached&&curUrl&&st.lastAppliedNavId===st.navId&&st.lastAppliedUrl===curUrl&&st.lastAppliedKey===key){
          applied++;
          continue;
        }
        try{
          if(!wc.debugger.isAttached())wc.debugger.attach('1.3');
          if(!isAlive(wc))continue;
          await Promise.all([
            wc.debugger.sendCommand('Emulation.setDefaultBackgroundColorOverride',dark?{color:DARK_BG_RGBA}:{}),
            wc.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:source==='system'?'':source}]}),
            wc.debugger.sendCommand('Emulation.setAutoDarkModeOverride',{enabled:!!dark}),
          ]);
          st.lastAppliedNavId=st.navId;
          st.lastAppliedUrl=curUrl;
          st.lastAppliedKey=key;
          applied++;
        }catch(error){
          st.lastAppliedKey='';
          if(!isAlive(wc))continue;
          throw error;
        }
      }
      return {ok:true,source,dark:!!dark,...(!applied?{pending:true}:{})};
    });queue=next;return next;
  };
  const refresh=()=>{apply(null,{force:true}).catch(onError);};
  const updated=()=>{if(mode==='system')refresh();};nativeTheme.on('updated',updated);
  return {
    bind(wc,view){
      contents.add(wc);
      if(view)views.set(wc,view);
      const st=getState(wc);
      syncSurface(wc,isDark());
      const update=(opts)=>apply(wc,opts).catch(onError);
      const onStartNav=(_e,navUrl,isInPlace,isMainFrame)=>{
        if(!isInPlace&&isMainFrame!==false){
          st.navId++;
          st.lastAppliedNavId=-1;
          update({force:true,url:typeof navUrl==='string'?navUrl:''});
        }
      };
      const onDidNavigate=(_e,navUrl)=>{
        update({url:typeof navUrl==='string'?navUrl:''});
      };
      wc.on('did-start-navigation',onStartNav);
      wc.on('did-navigate',onDidNavigate);
      wc.on('dom-ready',()=>update());
      wc.on('did-finish-load',()=>update());
      wc.once('destroyed',()=>{contents.delete(wc);views.delete(wc);states.delete(wc);});
      update({force:true});
    },
    set(value){mode=['dark','light','system'].includes(value)?value:'dark';return apply(null,{force:true});},
    dispose(){nativeTheme.removeListener('updated',updated);contents.clear();views.clear();},
  };
}
module.exports={createService,DARK_BG_HEX,LIGHT_BG_HEX,DARK_BG_RGBA};
