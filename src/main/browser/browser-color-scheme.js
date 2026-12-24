// 通过 nativeTheme.themeSource 让所有网页（含免附着 CDP 的站点）原生获得 prefers-color-scheme；仅在需要强制反色且非豁免站点时附着 CDP，且 CDP 只作用于网页视图，不改 IDE 或反转整个窗口。
// 深色模式下同时设置原生 WebContentsView 底色与 Blink 默认文档画布底色，避免新建标签、跨源导航或慢载时闪白屏。
const DARK_BG_HEX = '#121316';
const LIGHT_BG_HEX = '#ffffff';
const DARK_BG_RGBA = { r: 18, g: 19, b: 22, a: 1 };
const CDP_EXEMPT_SUFFIXES = ['google.com', 'googleusercontent.com', 'googleapis.com'];
function isCdpExemptUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let host = '';
  try { host = new URL(rawUrl).hostname.toLowerCase(); } catch { return false; }
  if (!host) return false;
  return CDP_EXEMPT_SUFFIXES.some((suffix) => host === suffix || host.endsWith('.' + suffix));
}

function createService({nativeTheme,onError=()=>{}}){
  let mode='dark',hostDark=null,queue=Promise.resolve();
  let syncingNativeTheme=false;
  const syncNativeTheme=(source=mode)=>{
    if(!nativeTheme||typeof nativeTheme!=='object')return;
    const target=source==='dark'?'dark':source==='light'?'light':'system';
    if(nativeTheme.themeSource===target)return;
    syncingNativeTheme=true;
    try{nativeTheme.themeSource=target;}catch{}finally{syncingNativeTheme=false;}
  };
  const contents=new Set();
  const views=new Map();
  const states=new WeakMap();
  const unbinders=new Map();
  const getState=wc=>{
    let st=states.get(wc);
    if(!st){st={navId:0,lastAppliedNavId:-1,lastAppliedUrl:'',lastAppliedKey:'',attachedBySelf:false,detachingSelf:false,appliedCdp:false};states.set(wc,st);}
    return st;
  };
  const currentUrlOf=(wc,explicitUrl)=>{
    if(typeof explicitUrl==='string'&&explicitUrl)return explicitUrl;
    try{return typeof wc?.getURL==='function'?String(wc.getURL()||''):'';}catch{return '';}
  };
  const isSurfaceDark=(source=mode)=>source==='dark'?true:source==='light'?false:(hostDark!==null?(hostDark||!!nativeTheme.shouldUseDarkColors):!!nativeTheme.shouldUseDarkColors);
  const isAutoDark=(source=mode)=>source==='dark'?true:source==='light'?false:!!nativeTheme.shouldUseDarkColors;
  const mediaColorScheme=(source=mode)=>source==='dark'?'dark':source==='light'?'light':(hostDark===true?'dark':'');
  const isAlive = wc => {
    try { return !!(wc && !wc.isDestroyed()); } catch { return false; }
  };
  // debugger 句柄本身可能整个缺位（页面已销毁、或该 wc 不支持调试协议）。
  // 任何直接点属性都可能抛 TypeError 并把异常带进首帧渲染路径，统一走这个安全取值。
  const debuggerOf = wc => {
    try { return wc && wc.debugger ? wc.debugger : null; } catch { return null; }
  };
  const isAttached = wc => {
    const dbg = debuggerOf(wc);
    if (!dbg || typeof dbg.isAttached !== 'function') return false;
    try { return !!dbg.isAttached(); } catch { return false; }
  };
  const syncSurface=(target,surfaceDark)=>{
    const bg=surfaceDark?DARK_BG_HEX:LIGHT_BG_HEX;
    const targets=target?[target]:[...contents];
    for(const wc of targets){
      if(!isAlive(wc))continue;
      const view=views.get(wc);
      if(view&&typeof view.setBackgroundColor==='function'){
        try{view.setBackgroundColor(bg);}catch{}
      }
    }
  };
  // 新标签 / 空白页还没有可调试的页面，Google 域名对常驻 CDP 敏感；这两类都不主动挂调试器。
  const isUnnavigatedBlank=(wc,explicitUrl)=>{
    if(typeof explicitUrl==='string'&&explicitUrl)return explicitUrl==='about:blank';
    if(typeof wc?.getURL!=='function')return false;
    const u=currentUrlOf(wc);
    return !u||u==='about:blank';
  };
  const needsCdp=(wc,url,autoDark)=>!!autoDark&&!isUnnavigatedBlank(wc,url)&&!isCdpExemptUrl(currentUrlOf(wc,url));
  // 只卸载自己附着的调试器，外部 DevTools / AI 自动化占用的会话绝不 detach。
  const detachSelf=(wc,st)=>{
    const dbg=debuggerOf(wc);
    if(st.attachedBySelf&&dbg&&isAttached(wc)&&typeof dbg.detach==='function'){
      st.detachingSelf=true;
      st.attachedBySelf=false;
      st.appliedCdp=false;
      st.lastAppliedKey='';
      st.lastAppliedNavId=-1;
      try{dbg.detach();}catch{}finally{st.detachingSelf=false;}
      return true;
    }
    return false;
  };
  const apply=(target,{force=false,url=''}={})=>{
    syncSurface(target,isSurfaceDark());
    const next=queue.catch(()=>{}).then(async()=>{
      const source=mode,surfaceDark=isSurfaceDark(source),autoDark=isAutoDark(source),mediaVal=mediaColorScheme(source);
      const key=source+'|'+(surfaceDark?'1':'0')+'|'+(autoDark?'1':'0')+'|'+mediaVal;
      syncSurface(target,surfaceDark);
      const targets=target?[target]:[...contents];let applied=0;
      // 单个 target 的 CDP 失败不能中断其余 target 的暗色覆盖（否则一个崩掉的标签会让整窗不变暗、
      // 甚至因为异常穿到导航事件回调里打断首帧）。先记下首个错误，全部处理完再抛，语义与原来一致。
      let firstError=null;
      for(const wc of targets){
        if(!isAlive(wc))continue;
        const st=getState(wc);
        const curUrl=currentUrlOf(wc,url);
        const wantCdp=needsCdp(wc,curUrl,autoDark);
        const dbg=debuggerOf(wc);
        if(!wantCdp){
          if(detachSelf(wc,st)){applied++;continue;}
          if(isAttached(wc)){
            if(st.appliedCdp){
              if(!dbg||typeof dbg.sendCommand!=='function'){continue;}
              // 外部会话不强卸，但自己之前下发的暗色覆盖要撤掉，否则页面会一直被强制暗色。
              try{
                await Promise.all([
                  dbg.sendCommand('Emulation.setDefaultBackgroundColorOverride',{}),
                  dbg.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:mediaVal}]}),
                  dbg.sendCommand('Emulation.setAutoDarkModeOverride',{enabled:false}),
                ]);
                st.appliedCdp=false;
                st.lastAppliedKey=key;
                st.lastAppliedNavId=st.navId;
                st.lastAppliedUrl=curUrl;
                applied++;
              }catch(error){
                st.lastAppliedKey='';
                if(!isAlive(wc))continue;
                if(!firstError)firstError=error;
              }
              continue;
            }
            // 外部 DevTools 占用或之前没挂过 CDP：不强改也不强附着。
            st.lastAppliedKey='';
            applied++;
            continue;
          }
          st.lastAppliedKey='';
          applied++;
          continue;
        }
        const alreadyAttached=isAttached(wc);
        // 同一导航周期内 URL 与深浅模式未变且 debugger 仍附着时，跳过重复下发 3 条完全相同的 Emulation 命令
        if(!force&&alreadyAttached&&curUrl&&st.lastAppliedNavId===st.navId&&st.lastAppliedUrl===curUrl&&st.lastAppliedKey===key){
          applied++;
          continue;
        }
        if(!dbg||typeof dbg.sendCommand!=='function'){continue;}
        try{
          if(!isAttached(wc)){
            try{
              dbg.attach('1.3');
              st.attachedBySelf=true;
            }catch{
              // attach 失败最常见的原因是「已有别的客户端（DevTools / 扩展）占着调试目标」，
              // 这属于「不变暗」这一视觉降级，绝不能抛出异常打断页面首帧渲染 ——
              // 直接跳过本 target，等下一次导航/主题切换再试。
              st.lastAppliedKey='';
              continue;
            }
          }
          if(!isAlive(wc))continue;
          await Promise.all([
            dbg.sendCommand('Emulation.setDefaultBackgroundColorOverride',surfaceDark?{color:DARK_BG_RGBA}:{}),
            dbg.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:mediaVal}]}),
            dbg.sendCommand('Emulation.setAutoDarkModeOverride',{enabled:!!autoDark}),
          ]);
          st.appliedCdp=true;
          st.lastAppliedNavId=st.navId;
          st.lastAppliedUrl=curUrl;
          st.lastAppliedKey=key;
          applied++;
        }catch(error){
          st.lastAppliedKey='';
          if(!isAlive(wc))continue;
          if(!firstError)firstError=error;
          continue;
        }
      }
      if(firstError)throw firstError;
      return {ok:true,source,dark:!!surfaceDark,...(!applied?{pending:true}:{})};
    });queue=next;return next;
  };
  const refresh=()=>{apply(null,{force:true}).catch(onError);};
  const updated=()=>{if(!syncingNativeTheme&&mode==='system')refresh();};nativeTheme.on('updated',updated);
  return {
    bind(wc,view){
      contents.add(wc);
      if(view)views.set(wc,view);
      const st=getState(wc);
      syncNativeTheme(mode);
      syncSurface(wc,isSurfaceDark());
      const update=(opts)=>apply(wc,opts).catch(onError);
      const onStartNav=(_e,navUrl,isInPlace,isMainFrame)=>{
        if(!isInPlace&&isMainFrame!==false){
          st.navId++;
          st.lastAppliedNavId=-1;
          syncSurface(wc,isSurfaceDark());
          const nextUrl=typeof navUrl==='string'?navUrl:'';
          if(!needsCdp(wc,nextUrl,isAutoDark()))detachSelf(wc,st);
          update({force:true,url:nextUrl});
        }
      };
      const onDidNavigate=(_e,navUrl)=>{
        update({url:typeof navUrl==='string'?navUrl:''});
      };
      wc.on('did-start-navigation',onStartNav);
      wc.on('did-navigate',onDidNavigate);
      wc.on('dom-ready',()=>update());
      // 跨进程导航 / 渲染进程替换后 Chromium 会把 Emulation 覆盖重置成浅色，而去重缓存仍以为「已应用」，
      // 网页就会莫名其妙变白。加载完成时若 debugger 已脱落或深浅键不一致，强制补发一次。
      const expectedKey=()=>mode+'|'+(isSurfaceDark(mode)?'1':'0')+'|'+(isAutoDark(mode)?'1':'0')+'|'+mediaColorScheme(mode);
      const onDidFinishLoad=()=>{
        if(!needsCdp(wc,'',isAutoDark())){syncSurface(wc,isSurfaceDark());return;}
        if(!isAttached(wc)||st.lastAppliedKey!==expectedKey())update({force:true});
        else update();
      };
      wc.on('did-finish-load',onDidFinishLoad);
      // debugger 断开（跨进程切换、目标重建）后自愈：清掉去重缓存，短防抖后重新下发用户选定的深浅模式。
      // DevTools 抢占或目标已关闭时不重连，避免与 DevTools 互相抢占死循环。
      let reattachTimer=null;
      const clearReattach=()=>{if(reattachTimer){clearTimeout(reattachTimer);reattachTimer=null;}};
      const onDetach=(_e,reason)=>{
        st.attachedBySelf=false;
        st.appliedCdp=false;
        if(st.detachingSelf||!needsCdp(wc,'',isAutoDark()))return;
        st.lastAppliedKey='';
        st.lastAppliedNavId=-1;
        if(!isAlive(wc))return;
        const r=String(reason||'');
        if(r==='target closed'||r==='replaced_with_devtools')return;
        clearReattach();
        reattachTimer=setTimeout(()=>{
          reattachTimer=null;
          if(!isAlive(wc)||!contents.has(wc))return;
          apply(wc,{force:true}).catch(()=>{});
        },80);
        if(typeof reattachTimer.unref==='function')reattachTimer.unref();
      };
      const dbg=debuggerOf(wc);
      if(dbg&&typeof dbg.on==='function'){try{dbg.on('detach',onDetach);}catch{}}
      const unbind=()=>{
        clearReattach();
        try{if(dbg&&typeof dbg.removeListener==='function')dbg.removeListener('detach',onDetach);}catch{}
        try{if(typeof wc.removeListener==='function')wc.removeListener('did-finish-load',onDidFinishLoad);}catch{}
      };
      unbinders.set(wc,unbind);
      wc.once('destroyed',()=>{unbind();unbinders.delete(wc);contents.delete(wc);views.delete(wc);states.delete(wc);});
      update({force:true});
    },
    set(value,opts){
      mode=['dark','light','system'].includes(value)?value:'dark';
      syncNativeTheme(mode);
      if(opts&&typeof opts.hostDark==='boolean')hostDark=opts.hostDark;
      return apply(null,{force:true});
    },
    setHostDark(value){
      hostDark=Boolean(value);
      if(mode==='system')return apply(null,{force:true});
      return Promise.resolve({ok:true,source:mode,hostDark});
    },
    getSurfaceBg(){return isSurfaceDark()?DARK_BG_HEX:LIGHT_BG_HEX;},
    dispose(){nativeTheme.removeListener('updated',updated);for(const fn of unbinders.values()){try{fn();}catch{}}unbinders.clear();contents.clear();views.clear();},
  };
}
module.exports={createService,DARK_BG_HEX,LIGHT_BG_HEX,DARK_BG_RGBA,isCdpExemptUrl};
