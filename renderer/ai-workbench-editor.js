(()=>{
  // 保留用户已保存的 Markdown 阅读样式启动恢复
  const STYLE_KEY='myide-md-reading-style';
  function reading(){try{return JSON.parse(localStorage.getItem(STYLE_KEY)||'{}');}catch{return {};}}
  function applyReading(value){const style=document.documentElement.style;for(const [key,name,suffix]of [['titleColor','--md-title',''],['lineHeight','--md-line-height',''],['readingWidth','--md-reading-width','em']]){if(value[key]!=null)style.setProperty(name,value[key]+suffix);else style.removeProperty(name);}if(value.fontSize)Viewer.applyFontSize(value.fontSize);}
  document.addEventListener('DOMContentLoaded',()=>applyReading(reading()));

  const W=AiWorkbench,F=W.fail;
  const tabs=()=>Viewer.openTabs.map(t=>({id:String(t.id),path:t.path,name:t.name,dirty:!!t.dirty,revision:t.editRevision,mode:t.mode,error:t.error||null}));
  const find=id=>{const t=id?Viewer.openTabs.find(t=>String(t.id)===id):Viewer.activeTab;if(!t)F('TAB_NOT_FOUND','标签不存在，请先读取editor_state');return t;};
  function range(t){const cm=Viewer.cm;if(cm?.__tab===t){const s=cm.view.state.selection.main;return {from:s.from,to:s.to,head:s.head};}return {from:t.ta?.selectionStart||0,to:t.ta?.selectionEnd||0,head:t.ta?.selectionEnd||0};}
  function editorState(){const t=Viewer.activeTab;return {project:W.root(),tabs:tabs(),active:t?String(t.id):null,layout:Viewer.paneState?.()||null,selection:t?range(t):null,content:t?.content??null};}
  function headings(t){let at=0,fence=null;const out=[];for(const line of String(t.content||'').split('\n')){const marker=/^\s*(`{3,}|~{3,})/.exec(line);if(marker){if(!fence)fence=marker[1][0];else if(fence===marker[1][0])fence=null;}const m=!fence&&/^(#{1,6})\s+(.+?)\s*$/.exec(line);if(m)out.push({id:'heading-'+out.length,title:m[2],level:m[1].length,from:at,to:at+line.length});at+=line.length+1;}return out;}
  W.register('editor',{state:editorState,async operate(call){
    const a=call.args;
    if(call.name==='editor_state'&&!a.tab&&!Viewer.activeTab)return W.observe('editor',{tabs:tabs(),active:null,layout:Viewer.paneState?.()||null,text:'',total:0,complete:true});
    const t=find(a.tab);
    const content=String(t.content??''),offset=a.offset||0,limit=a.limit||30000;
    return W.observe('editor',{tabs:tabs(),layout:Viewer.paneState?.()||null,active:String(Viewer.activeTab?.id||''),tab:String(t.id),path:t.path,revision:t.editRevision,dirty:!!t.dirty,mode:t.mode,selection:range(t),offset,text:content.slice(offset,offset+limit),nextOffset:Math.min(offset+limit,content.length),total:content.length,complete:offset+limit>=content.length,headings:headings(t)});
  }});
})();
