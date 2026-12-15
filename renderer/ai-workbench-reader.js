(()=>{
  const W=AiWorkbench;
  const currentReaderTab=()=>window.ReadingSpace?.isActive?.()?window.ReadingSpace.activeTab():window.Viewer?.activeTab;
  function requireCompanionContext(){
    const ctx=Reader.notesContext?.();
    if(!ctx?.root||!ctx?.book)W.fail('COMPANION_UNAVAILABLE','请先在书库工作区中打开一本书，再访问伴读目录');
    return ctx;
  }
  W.register('reader',{state:()=>Reader.workbenchState(),async operate(call){
    const a=call.args||{};
    await Reader.ensureWorkspace();
    if(call.name==='reader_state')return W.observe('reader',Reader.state());
    if(call.name==='reader_search_book'){
      const query=String(a.query||'').trim();
      if(!query)W.fail('INVALID_TOOL_ARGS','缺少检索关键词');
      const state=Reader.state();
      const tab=currentReaderTab();
      const ctx=Reader.notesContext?.();
      const filePath=tab?.path||state?.path||'';
      if(!filePath)W.fail('READER_NO_BOOK','请先打开一本书再执行全书检索');
      const bookId=ctx?.book||tab?.bookId||state?.book||'';
      let chapters=null;
      if(state.kind==='pdf'&&tab?.domEl?.__pdfApi?.getPageText){
        const total=Math.min(Number(state.count||tab?.pdfPageCount||0)||0,300);
        const list=[];
        for(let i=0;i<total;i++){
          let text='';
          try{text=await tab.domEl.__pdfApi.getPageText(i)||'';}catch{}
          if(text.trim())list.push({index:i,title:`第 ${i+1} 页`,pageStart:i+1,pageEnd:i+1,text});
        }
        chapters=list;
      }else if(state.kind==='docx'&&tab?.domEl){
        const blocks=[...tab.domEl.querySelectorAll('.rs-docx-article p, .rs-docx-article h1, .rs-docx-article h2, .rs-docx-article h3, .rs-docx-article li, .docx p, .docx h1, .docx h2, .docx h3, .docx li')]
          .map(el=>(el.textContent||'').trim()).filter(Boolean);
        chapters=[{index:0,title:state.title||'正文',pageStart:1,pageEnd:1,blocks}];
      }
      const res=await myIDE.reader.searchBook({
        bookId:bookId||undefined,
        filePath,
        workspaceRoot:ctx?.root||'',
        sessionId:tab?.readerSession||'',
        query,
        limit:a.limit||8,
        chapterIndex:Number.isSafeInteger(a.chapterIndex)?a.chapterIndex:undefined,
        snippetChars:a.snippetChars||160,
        chapters,
      });
      if(!res?.ok)W.fail('READER_SEARCH_ERROR',res?.error||'全书检索失败');
      return W.observe('reader',{
        bookId:res.bookId,
        title:state.title||tab?.title||'',
        query:res.query,
        fromCache:!!res.fromCache,
        cacheSource:res.cacheSource||'',
        docCount:res.docCount||0,
        totalHits:res.totalHits||0,
        hits:res.hits||[],
      });
    }
    if(call.name==='reader_notes'){Reader.state();return W.observe('reader',await ReaderNotes.read(a.offset||0,a.limit||10,a.kind||'all',a.query||''));}
    if(call.name==='reader_note_write'){Reader.state();return ReaderNotes.write(a);}
    if(call.name==='reader_companion_list'){
      const ctx=requireCompanionContext();
      const res=await myIDE.reader.companionListFiles(ctx.root,ctx.book);
      if(!res?.ok)W.fail('COMPANION_ERROR',res?.error||'读取伴读目录失败');
      return W.observe('reader',{book:ctx.book,dir:res.dir,dirName:res.dirName,isCustom:!!res.isCustom,files:res.files||[]});
    }
    if(call.name==='reader_companion_read'){
      const ctx=requireCompanionContext();
      const relPath=String(a.path||'index.md').trim()||'index.md';
      const res=await myIDE.reader.companionReadFile(ctx.root,ctx.book,relPath);
      if(!res?.ok)W.fail('COMPANION_ERROR',res?.error||'读取伴读文件失败');
      const full=String(res.content||''),offset=a.offset||0,limit=Math.min(a.limit||16000,24000);
      return W.observe('reader',{book:ctx.book,path:res.relPath,content:full.slice(offset,offset+limit),offset,nextOffset:Math.min(full.length,offset+limit),length:full.length});
    }
    if(call.name==='reader_companion_write'){
      const ctx=requireCompanionContext();
      const relPath=String(a.path||'').trim();
      if(!relPath)W.fail('INVALID_TOOL_ARGS','缺少伴读文件相对路径');
      const mode=a.mode||'write';
      const content=String(a.content??'');
      let res;
      if(mode==='create'){
        const tpl=/\.drawio$/i.test(relPath)?'drawio':'md';
        res=await myIDE.reader.companionCreateFile(ctx.root,ctx.book,relPath,tpl,content);
      }else if(mode==='append'){
        const cur=await myIDE.reader.companionReadFile(ctx.root,ctx.book,relPath);
        const base=cur?.ok?String(cur.content||''):'';
        const sep=base&&!base.endsWith('\n')?'\n\n':(base?'\n':'');
        res=await myIDE.reader.companionWriteFile(ctx.root,ctx.book,relPath,base+sep+content);
      }else{
        res=await myIDE.reader.companionWriteFile(ctx.root,ctx.book,relPath,content);
      }
      if(!res?.ok)W.fail('COMPANION_ERROR',res?.error||'写入伴读文件失败');
      window.ReadingSpace?.refreshCompanion?.(res.relPath||relPath);
      return {ok:true,book:ctx.book,path:res.relPath||relPath,size:res.size||0};
    }
    if(call.name==='reader_library'){
      const query=(a.query||'').toLowerCase(),all=Reader.library(a.includeRemoved===true).filter(b=>!query||(b.title+' '+b.path).toLowerCase().includes(query)),offset=a.offset||0,limit=a.limit||30;
      return W.observe('reader',{page:W.page().id,workspace:Reader.workspaceInfo(),total:all.length,books:all.slice(offset,offset+limit).map(b=>({...b,path:b.path.slice(0,512),pathTruncated:b.path.length>512})),offset,nextOffset:Math.min(all.length,offset+limit)});
    }
    if(call.name==='reader_library_control'){
      if(a.operation==='show'){
        if(window.ReadingSpace?.isActive?.())window.ReadingSpace.showShelf();
        else App.showTool('bookshelf');
        return {ok:true,page:'bookshelf',total:Reader.library().length};
      }
      if(!a.book)W.fail('INVALID_TOOL_ARGS','缺少书架中的book标识');
      if(a.operation==='open'){const result=await Bookshelf.openBook(a.book);if(!result?.ok)return {ok:false,error:result?.error||'书籍未打开'};await Reader.sync();return {ok:true,...Reader.state()};}
      if(a.operation==='remove'){const result=Bookshelf.removeBook(a.book);await Reader.sync();return result;}
      Reader.setListed(a.book,true);await Reader.sync();return {ok:true,restored:a.book,total:Reader.library().length};
    }
    if(call.name==='reader_read'){
      if(a.query==='toc'){
        const state=Reader.state(),offset=a.offset||0,limit=Math.min(a.limit||200,200),tab=currentReaderTab();
        let chapters=[];
        if(tab?.readerInfo?.chapters){
          chapters=tab.readerInfo.chapters;
        }else if(state.kind==='pdf'&&tab?.path){
          const flat=[];
          const walk=(items,depth=0)=>{for(const it of items||[]){flat.push({title:it.title,pageIndex:it.pageIndex,depth});if(it.items?.length)walk(it.items,depth+1);}};
          walk(Reader.getPdfOutline?.(tab.path)||[]);
          chapters=flat;
        }else if(state.kind==='docx'&&tab?.path){
          chapters=(Reader.getDocxOutline?.(tab.path)||[]).map((h,i)=>({title:h.text||h.title,index:i,level:h.level||1}));
        }
        return {ok:true,...state,chapters:chapters.slice(offset,offset+limit),offset,nextOffset:Math.min(chapters.length,offset+limit)};
      }
      return {ok:true,...await Reader.read(a.offset||0,a.limit||12000)};
    }
    const state=Reader.state();
    if(a.operation==='goto'){if(a.index==null)W.fail('INVALID_TOOL_ARGS','缺少章节或页码（从0开始）');await Reader.goto(a.index);}
    else if(a.operation==='next')await Reader.goto(state.index+1);
    else if(a.operation==='previous')await Reader.goto(state.index-1);
    else if(a.operation==='reload')await Reader.reload();
    else if(a.operation==='preferences')Reader.setPreferences(a);
    else if(a.operation==='bookmark_add')Reader.bookmark();
    else if(a.operation==='bookmark_remove'){if(!state.bookmarks.some(b=>b.id===a.bookmark))W.fail('BOOKMARK_NOT_FOUND','书签不属于当前书籍');Reader.bookmark(true,a.bookmark);}
    await Reader.sync();return {ok:true,...Reader.state()};
  }});
})();
