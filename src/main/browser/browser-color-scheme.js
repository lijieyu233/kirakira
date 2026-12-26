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
  let mode='dark',hostDark=null;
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
    if(!st){st={navId:0,preCommitNavId:-1,committedNavId:-1,lastAppliedUrl:'',lastAppliedKey:'',attachedBySelf:false,detachingSelf:false,appliedCdp:false,pageEnabled:false,queue:Promise.resolve()};states.set(wc,st);}
    return st;
  };
  const currentUrlOf=(wc,explicitUrl)=>{
    if(typeof explicitUrl==='string'&&explicitUrl)return explicitUrl;
    try{return typeof wc?.getURL==='function'?String(wc.getURL()||''):'';}catch{return '';}
  };
  const originOf=(rawUrl)=>{
    if(!rawUrl||typeof rawUrl!=='string')return '';
    try{return new URL(rawUrl).origin;}catch{return '';}
  };
  const isSurfaceDark=(source=mode)=>source==='dark'?true:source==='light'?false:(hostDark!==null?(hostDark||!!nativeTheme.shouldUseDarkColors):!!nativeTheme.shouldUseDarkColors);
  // 跟随系统（system）仅传原生 prefers-color-scheme，不再启用 CDP 强制反色；只有显式「强制深色（dark）」才启用反色。
  const isAutoDark=(source=mode)=>source==='dark';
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
      st.pageEnabled=false;
      st.preCommitNavId=-1;
      st.committedNavId=-1;
      st.lastAppliedKey='';
      try{dbg.detach();}catch{}finally{st.detachingSelf=false;}
      return true;
    }
    return false;
  };
  const applyOne=(wc,{force=false,url='',stage='auto',expectedNavId=null}={})=>{
    const st=getState(wc);
    const next=st.queue.catch(()=>{}).then(async()=>{
      if(!isAlive(wc))return 0;
      const source=mode,surfaceDark=isSurfaceDark(source),autoDark=isAutoDark(source),mediaVal=mediaColorScheme(source);
      const key=source+'|'+(surfaceDark?'1':'0')+'|'+(autoDark?'1':'0')+'|'+mediaVal;
      syncSurface(wc,surfaceDark);
      const curUrl=currentUrlOf(wc,url);
      const wantCdp=needsCdp(wc,curUrl,autoDark);
      const navToken=expectedNavId!==null?expectedNavId:st.navId;
      const dbg=debuggerOf(wc);
      if(!wantCdp){
        if(detachSelf(wc,st))return 1;
        if(isAttached(wc)){
          if(st.appliedCdp){
            if(!dbg||typeof dbg.sendCommand!=='function')return 0;
            // 外部会话不强卸，但自己之前下发的暗色覆盖要撤掉，否则页面会一直被强制暗色。
            try{
              await Promise.all([
                dbg.sendCommand('Emulation.setDefaultBackgroundColorOverride',{}),
                dbg.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:mediaVal}]}),
                dbg.sendCommand('Emulation.setAutoDarkModeOverride',{enabled:false}),
              ]);
              st.appliedCdp=false;
              st.lastAppliedKey=key;
              st.lastAppliedUrl=curUrl;
              if(stage==='start')st.preCommitNavId=navToken;
              else st.committedNavId=navToken;
              return 1;
            }catch(error){
              st.lastAppliedKey='';
              st.committedNavId=-1;
              if(!isAlive(wc))return 0;
              throw error;
            }
          }
          // 外部 DevTools 占用或之前没挂过 CDP：不强改也不强附着。
          st.lastAppliedKey='';
          st.committedNavId=-1;
          return 1;
        }
        st.lastAppliedKey='';
        st.committedNavId=-1;
        return 1;
      }
      const alreadyAttached=isAttached(wc);
      // 仅信任「已提交」阶段的去重缓存：did-start-navigation 的预下发可能被 Chromium 在 commit 时丢弃，
      // 必须允许随后的 did-navigate 再次下发，而 dom-ready / did-finish-load 命中已提交缓存即可跳过。
      if(!force&&alreadyAttached&&curUrl&&st.committedNavId===navToken&&st.lastAppliedUrl===curUrl&&st.lastAppliedKey===key){
        return 1;
      }
      if(!dbg||typeof dbg.sendCommand!=='function')return 0;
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
            st.committedNavId=-1;
            return 0;
          }
        }
        if(!isAlive(wc))return 0;
        // 仅在需要强制暗色的非豁免页非阻塞开启 Page.enable，用于捕获跨源 iframe OOPIF 切换
        // （Page.frameDetached reason=swap）。不 await 阻塞 Emulation.* 首帧，也不影响浅色/免 CDP 页。
        if(!st.pageEnabled&&typeof dbg.on==='function'){
          st.pageEnabled=true;
          Promise.resolve(dbg.sendCommand('Page.enable',{})).catch(()=>{st.pageEnabled=false;});
        }
        await Promise.all([
          dbg.sendCommand('Emulation.setDefaultBackgroundColorOverride',surfaceDark?{color:DARK_BG_RGBA}:{}),
          dbg.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:mediaVal}]}),
          dbg.sendCommand('Emulation.setAutoDarkModeOverride',{enabled:!!autoDark}),
        ]);
        st.appliedCdp=true;
        st.lastAppliedUrl=curUrl;
        st.lastAppliedKey=key;
        if(stage==='start')st.preCommitNavId=navToken;
        else st.committedNavId=navToken;
        return 1;
      }catch(error){
        st.lastAppliedKey='';
        st.committedNavId=-1;
        if(!isAlive(wc))return 0;
        throw error;
      }
    });
    st.queue=next;
    return next;
  };
  const apply=async(target,opts={})=>{
    const source=mode,surfaceDark=isSurfaceDark(source);
    syncSurface(target,surfaceDark);
    const targets=target?[target]:[...contents];
    // 按 WebContents 独立队列并发下发：一个慢标签不会阻塞其他正在加载标签的深色注入。
    // 单个 target 的 CDP 失败也不能中断其余 target，全部完成后再抛出首个错误。
    const results=await Promise.allSettled(targets.map(wc=>applyOne(wc,opts)));
    let applied=0,firstError=null;
    for(const r of results){
      if(r.status==='fulfilled')applied+=r.value||0;
      else if(!firstError)firstError=r.reason;
    }
    if(firstError)throw firstError;
    return {ok:true,source,dark:!!surfaceDark,...(!applied?{pending:true}:{})};
  };
  const refresh=()=>{apply(null,{force:true,stage:'manual'}).catch(onError);};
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
          st.preCommitNavId=-1;
          st.committedNavId=-1;
          syncSurface(wc,isSurfaceDark());
          const nextUrl=typeof navUrl==='string'?navUrl:'';
          if(!needsCdp(wc,nextUrl,isAutoDark()))detachSelf(wc,st);
          update({force:true,url:nextUrl,stage:'start',expectedNavId:st.navId});
        }
      };
      const onRedirectNav=(_e,navUrl,isInPlace,isMainFrame)=>{
        if(!isInPlace&&isMainFrame!==false){
          st.committedNavId=-1;
          syncSurface(wc,isSurfaceDark());
          const nextUrl=typeof navUrl==='string'?navUrl:'';
          if(!needsCdp(wc,nextUrl,isAutoDark()))detachSelf(wc,st);
          update({force:true,url:nextUrl,stage:'start',expectedNavId:st.navId});
        }
      };
      const onDidNavigate=(_e,navUrl)=>{
        st.pageEnabled=false;
        syncSurface(wc,isSurfaceDark());
        const nextUrl=typeof navUrl==='string'?navUrl:'';
        if(!needsCdp(wc,nextUrl,isAutoDark())){
          detachSelf(wc,st);
          update({url:nextUrl,stage:'commit',expectedNavId:st.navId});
        }else{
          // 文档提交到新 RenderFrameHost 后 Chromium 可能已丢弃预下发的 AutoDarkModeOverride，
          // commit 阶段必须强制补发一次并写入 committedNavId。
          update({force:true,url:nextUrl,stage:'commit',expectedNavId:st.navId});
        }
      };
      const onDomReady=()=>{
        update({stage:'post',expectedNavId:st.navId});
      };
      // 跨进程导航 / 渲染进程替换后 Chromium 会把 Emulation 覆盖重置成浅色，而去重缓存仍以为「已应用」，
      // 网页就会莫名其妙变白。加载完成时交由 per-wc 队列按真实已提交状态与附着态判定是否补发，
      // 避免与排队中的 did-navigate 竞态产生冗余的 force 重发。
      const onDidFinishLoad=()=>{
        if(!needsCdp(wc,'',isAutoDark())){syncSurface(wc,isSurfaceDark());return;}
        update({stage:'post',expectedNavId:st.navId});
      };
      wc.on('did-start-navigation',onStartNav);
      wc.on('did-redirect-navigation',onRedirectNav);
      wc.on('did-navigate',onDidNavigate);
      wc.on('dom-ready',onDomReady);
      wc.on('did-finish-load',onDidFinishLoad);
      // debugger 断开（跨进程切换、目标重建）后自愈：清掉去重缓存，短防抖后重新下发用户选定的深浅模式。
      // DevTools 抢占或目标已关闭时不重连，避免与 DevTools 互相抢占死循环。
      let reattachTimer=null;
      const clearReattach=()=>{if(reattachTimer){clearTimeout(reattachTimer);reattachTimer=null;}};
      const onDetach=(_e,reason)=>{
        st.attachedBySelf=false;
        st.appliedCdp=false;
        st.pageEnabled=false;
        if(st.detachingSelf||!needsCdp(wc,'',isAutoDark()))return;
        st.preCommitNavId=-1;
        st.committedNavId=-1;
        st.lastAppliedKey='';
        if(!isAlive(wc))return;
        const r=String(reason||'');
        if(r==='target closed'||r==='replaced_with_devtools')return;
        clearReattach();
        reattachTimer=setTimeout(()=>{
          reattachTimer=null;
          if(!isAlive(wc)||!contents.has(wc))return;
          apply(wc,{force:true,stage:'manual'}).catch(()=>{});
        },80);
        if(typeof reattachTimer.unref==='function')reattachTimer.unref();
      };
      // Chromium 130 在跨源 iframe 发生 OOPIF 进程切换（Page.frameDetached reason='swap'）时，
      // 会把 WebPreferences(force_dark_mode_enabled=false) 同步回主帧渲染进程，静默冲掉已生效的
      // Emulation.setAutoDarkModeOverride，导致 B 站等含跨源 iframe 的页面突然翻白。
      // 关键：此处绝不进入 st.queue 排队等微任务（哪怕晚 10~30ms 也会漏出 1~3 帧白屏），
      // 而是同步直调 dbg.sendCommand 抢在下一帧合成前把深色覆盖打回去。
      const fireSwapDarkSync=()=>{
        if(!isAlive(wc)||!needsCdp(wc,'',isAutoDark()))return;
        const dbgNow=debuggerOf(wc);
        if(!dbgNow||typeof dbgNow.sendCommand!=='function')return;
        const source=mode,surfaceDark=isSurfaceDark(source),autoDark=isAutoDark(source),mediaVal=mediaColorScheme(source);
        const key=source+'|'+(surfaceDark?'1':'0')+'|'+(autoDark?'1':'0')+'|'+mediaVal;
        if(!isAttached(wc)){
          try{dbgNow.attach('1.3');st.attachedBySelf=true;st.pageEnabled=false;}catch{st.lastAppliedKey='';st.committedNavId=-1;return;}
        }
        if(!st.pageEnabled&&typeof dbgNow.on==='function'){
          st.pageEnabled=true;
          Promise.resolve(dbgNow.sendCommand('Page.enable',{})).catch(()=>{st.pageEnabled=false;});
        }
        try{
          // swap 瞬间优先直发 AutoDarkModeOverride 与默认深色底，不再重发 setEmulatedMedia，
          // 避免触发整页媒体查询重算额外拖出 1 帧白屏。
          Promise.resolve(dbgNow.sendCommand('Emulation.setAutoDarkModeOverride',{enabled:!!autoDark})).catch(()=>{});
          Promise.resolve(dbgNow.sendCommand('Emulation.setDefaultBackgroundColorOverride',surfaceDark?{color:DARK_BG_RGBA}:{})).catch(()=>{});
          st.appliedCdp=true;
          st.lastAppliedKey=key;
          st.committedNavId=st.navId;
        }catch{
          st.lastAppliedKey='';
          st.committedNavId=-1;
        }
      };
      const onDebuggerMessage=(_e,method,params)=>{
        if(method!=='Page.frameDetached'||params?.reason!=='swap')return;
        fireSwapDarkSync();
      };
      // 跨源子帧 did-frame-navigate 到 Page.frameDetached(swap) 之间存在 ~380-480ms 的窗口，
      // 在两端同时同步补发轻量 AutoDarkModeOverride + 默认深色底，封死 B 站等站点的 OOPIF 切换白窗。
      const onSubframeNavigate=(_e,subUrl,_code,_status,isMainFrame)=>{
        if(isMainFrame!==false)return;
        const subOrigin=originOf(subUrl),mainOrigin=originOf(currentUrlOf(wc));
        if(!subOrigin||!mainOrigin||subOrigin===mainOrigin)return;
        fireSwapDarkSync();
      };
      wc.on('did-frame-navigate',onSubframeNavigate);
      const dbg=debuggerOf(wc);
      if(dbg&&typeof dbg.on==='function'){
        try{
          dbg.on('detach',onDetach);
          dbg.on('message',onDebuggerMessage);
        }catch{}
      }
      const unbind=()=>{
        clearReattach();
        try{
          if(dbg&&typeof dbg.removeListener==='function'){
            dbg.removeListener('detach',onDetach);
            dbg.removeListener('message',onDebuggerMessage);
          }
        }catch{}
        try{
          if(typeof wc.removeListener==='function'){
            wc.removeListener('did-start-navigation',onStartNav);
            wc.removeListener('did-redirect-navigation',onRedirectNav);
            wc.removeListener('did-navigate',onDidNavigate);
            wc.removeListener('did-frame-navigate',onSubframeNavigate);
            wc.removeListener('dom-ready',onDomReady);
            wc.removeListener('did-finish-load',onDidFinishLoad);
          }
        }catch{}
      };
      unbinders.set(wc,unbind);
      wc.once('destroyed',()=>{unbind();unbinders.delete(wc);contents.delete(wc);views.delete(wc);states.delete(wc);});
      update({force:true,stage:'manual'});
    },
    set(value,opts){
      mode=['dark','light','system'].includes(value)?value:'dark';
      syncNativeTheme(mode);
      if(opts&&typeof opts.hostDark==='boolean')hostDark=opts.hostDark;
      return apply(null,{force:true,stage:'manual'});
    },
    setHostDark(value){
      hostDark=Boolean(value);
      if(mode==='system')return apply(null,{force:true,stage:'manual'});
      return Promise.resolve({ok:true,source:mode,hostDark});
    },
    getSurfaceBg(){return isSurfaceDark()?DARK_BG_HEX:LIGHT_BG_HEX;},
    dispose(){nativeTheme.removeListener('updated',updated);for(const fn of unbinders.values()){try{fn();}catch{}}unbinders.clear();contents.clear();views.clear();},
  };
}
module.exports={createService,DARK_BG_HEX,LIGHT_BG_HEX,DARK_BG_RGBA,isCdpExemptUrl};
