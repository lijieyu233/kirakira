// 解包、编码识别和XML解析不能占用Electron主线程；图片按页读取，不解压整本漫画到磁盘。
const {parentPort,workerData}=require('worker_threads'),fs=require('fs'),os=require('os'),path=require('path'),crypto=require('crypto');
const yauzl=require('yauzl'),{DOMParser,XMLSerializer}=require('@xmldom/xmldom'),Text=require('../files/text-format'),extraFormats=require('./reader-extra-formats');
const fail=(code,message)=>Object.assign(Error(message),{code});
const MAX_ENTRY=20*1024*1024,MAX_TEXT=32*1024*1024,MAX_MOBI=128*1024*1024;
let zip,entries=new Map(),chapters=[],kind,title,author='',tocTree=[],stamp,source,segmentation,cbrDir=null,cbrFiles=new Map();
const images=/\.(png|jpe?g|webp|gif|bmp)$/i;
const statStamp=s=>[s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':');
function safeName(name){if(!name||name.includes('\\')||name.startsWith('/')||/[\x00-\x1f:]/.test(name)||name.split('/').includes('..'))throw fail('READER_ARCHIVE_PATH','书籍中含无效资源路径');return name;}
function resolve(base,href){const raw=decodeURIComponent(href.split('#')[0]);if(/^[a-z][a-z\d+.-]*:/i.test(raw)||raw.startsWith('//'))throw fail('READER_EXTERNAL_RESOURCE','不加载书籍中的外部资源');return safeName(path.posix.normalize(path.posix.join(path.posix.dirname(base),raw)));}
function xml(bytes){const text=bytes.toString('utf8');if(/<!ENTITY|<!DOCTYPE[\s\S]*?\[/i.test(text))throw fail('READER_XML_UNSUPPORTED','书籍XML包含不支持的实体声明');let broken=false;const doc=new DOMParser({errorHandler:{warning(){},error(){broken=true;},fatalError(){broken=true;}}}).parseFromString(text,'application/xml');if(broken)throw fail('READER_XML_INVALID','书籍XML无法解析');return doc;}
const nodes=(doc,name)=>Array.from(doc.getElementsByTagName('*')).filter(n=>n.localName===name);
function readEntry(name,max=MAX_ENTRY){const entry=entries.get(name);if(!entry)throw fail('READER_RESOURCE_MISSING','书籍资源不存在：'+name);if(entry.uncompressedSize>max)throw fail('READER_ENTRY_LIMIT','单个书籍资源超过读取上限');return new Promise((ok,no)=>zip.openReadStream(entry,(error,stream)=>{if(error)return no(error);const chunks=[];let size=0;stream.on('data',b=>{size+=b.length;if(size>max)stream.destroy(fail('READER_ENTRY_LIMIT','资源解压超出上限'));else chunks.push(b);});stream.on('error',no);stream.on('end',()=>ok(Buffer.concat(chunks)));}));}
async function archive(file){zip=await new Promise((ok,no)=>yauzl.open(file,{lazyEntries:true,autoClose:false,validateEntrySizes:true},(e,z)=>e?no(e):ok(z)));await new Promise((ok,no)=>{let count=0,total=0;zip.on('error',no);zip.on('end',ok);zip.on('entry',entry=>{try{safeName(entry.fileName);if(++count>10000||(total+=entry.uncompressedSize)>1024*1024*1024)throw fail('READER_ARCHIVE_LIMIT','书籍条目或解压体积超过上限');if(entry.generalPurposeBitFlag&1)throw fail('READER_ENCRYPTED','暂不支持加密书籍');if(entries.has(entry.fileName))throw fail('READER_ARCHIVE_DUPLICATE','书籍中有重复资源路径');entries.set(entry.fileName,entry);zip.readEntry();}catch(e){no(e);}});zip.readEntry();});}
function textHeading(line){
 const value=line.trim();if(!value||value.length>100)return null;
 const markdown=/^#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?$/.exec(value);
 if(markdown)return markdown[1].trim();
 if(/[。！？!?；;]$/.test(value))return null;
 return /^(第[ \t]*[零〇一二两三四五六七八九十百千万0-9０-９]+[ \t]*[章节回卷部篇].{0,60}|(?:序章|楔子|前言|后记|尾声|番外).{0,50}|chapter[ \t]+[0-9０-９]+.{0,60})$/i.test(value)?value:null;
}
function splitText(text){const lines=text.replace(/\r\n?/g,'\n').split('\n');let buffer=[],size=0,label='正文',part=1,headings=0,fence=null;
 const flush=()=>{if(!buffer.length||!buffer.some(line=>line.trim())){buffer=[];size=0;return;}chapters.push({title:label+(part>1?' · '+part:''),text:buffer.join('\n')});buffer=[];size=0;};
 for(const line of lines){
  // TXT也可能带Markdown标题，但代码示例里的标题不能成为小说目录。
  const marker=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if(marker){if(!fence)fence=marker[1];else if(marker[1][0]===fence[0]&&marker[1].length>=fence.length&&!marker[2].trim())fence=null;}
  const heading=marker||fence?null:textHeading(line);
  if(heading){flush();label=heading;part=1;headings++;}
  // 无章节的长文本也分块，不能为整本小说创建一个超大DOM。
  for(let from=0;from<Math.max(1,line.length);from+=20000){const piece=line.slice(from,from+20000);if(size+piece.length>24000||buffer.length>=1000){flush();part++;}buffer.push(piece);size+=piece.length+1;}
  if(chapters.length>10000)throw fail('READER_CHAPTER_LIMIT','章节数量超过10000');
 }flush();if(!chapters.length)chapters.push({title:'正文',text:''});segmentation={mode:headings?'headings':chapters.length>1?'chunks':'single',headings};}
function splitMarkdown(text){
 const lines=text.replace(/\r\n?/g,'\n').split('\n');
 let startIdx=0,frontmatter='';
 if(lines[0]&&lines[0].trim()==='---'){
  for(let i=1;i<Math.min(lines.length,80);i++){
   if(lines[i].trim()==='---'||lines[i].trim()==='...'){
    frontmatter=lines.slice(0,i+1).join('\n');
    for(const fmLine of lines.slice(1,i)){
     const m=/^(title|author)\s*:\s*(.+)$/i.exec(fmLine.trim());
     if(m){
      const val=m[2].trim().replace(/^["']|["']$/g,'').trim();
      if(m[1].toLowerCase()==='title'&&val)title=val.slice(0,300);
      if(m[1].toLowerCase()==='author'&&val)author=val.slice(0,120);
     }
    }
    startIdx=i+1;
    break;
   }
  }
 }
 let buffer=[],size=0,label='正文',level=1,part=1,headings=0,fence=null,pendingFrontmatter=frontmatter;
 const flatToc=[];
 const flush=()=>{
  if(!buffer.length||!buffer.some(line=>line.trim())){buffer=[];size=0;return;}
  const chIdx=chapters.length;
  const chTitle=label+(part>1?' · '+part:'');
  const body=pendingFrontmatter?(pendingFrontmatter+'\n\n'+buffer.join('\n')):buffer.join('\n');
  pendingFrontmatter='';
  chapters.push({title:chTitle,text:body});
  if(part===1)flatToc.push({title:label,level,index:chIdx});
  buffer=[];size=0;
 };
 for(let i=startIdx;i<lines.length;i++){
  const line=lines[i];
  const marker=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if(marker){if(!fence)fence=marker[1];else if(marker[1][0]===fence[0]&&marker[1].length>=fence.length&&!marker[2].trim())fence=null;}
  const mdMatch=marker||fence?null:/^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?$/.exec(line.trim());
  if(mdMatch){
   flush();
   level=mdMatch[1].length;
   label=mdMatch[2].trim().slice(0,200);
   part=1;
   headings++;
  }
  for(let from=0;from<Math.max(1,line.length);from+=20000){
   const piece=line.slice(from,from+20000);
   if(size+piece.length>48000||buffer.length>=1500){flush();part++;}
   buffer.push(piece);size+=piece.length+1;
  }
  if(chapters.length>10000)throw fail('READER_CHAPTER_LIMIT','章节数量超过10000');
 }
 flush();
 if(!chapters.length)chapters.push({title:'正文',text:''});
 // 构建嵌套目录树（支持 H1-H4 层级折叠）
 const rootTree=[],stack=[];
 for(const item of flatToc){
  const node={title:item.title,index:item.index,children:[]};
  while(stack.length&&stack[stack.length-1].level>=item.level)stack.pop();
  if(stack.length)stack[stack.length-1].node.children.push(node);
  else rootTree.push(node);
  stack.push({level:item.level,node});
 }
 tocTree=rootTree;
 segmentation={mode:headings?'headings':chapters.length>1?'chunks':'single',headings};
}
function escHtml(s){return String(s||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
function parseNavOl(olNode,baseHref,chapterMap,depth=0){
 if(!olNode||depth>6)return [];
 const out=[];
 for(let c=olNode.firstChild;c;c=c.nextSibling){
  if(c.nodeType!==1||c.localName.toLowerCase()!=='li')continue;
  let link=null,subOl=null;
  for(let k=c.firstChild;k;k=k.nextSibling){
   if(k.nodeType!==1)continue;
   const t=k.localName.toLowerCase();
   if(t==='a'&&!link)link=k;
   else if((t==='ol'||t==='ul')&&!subOl)subOl=k;
  }
  const label=(link?.textContent||'').replace(/\s+/g,' ').trim().slice(0,200);
  const href=link?.getAttribute('href')||'';
  let idx=null;
  if(href){try{const target=resolve(baseHref,href);const found=chapterMap.get(target);if(found!=null)idx=found;}catch{}}
  const children=subOl?parseNavOl(subOl,baseHref,chapterMap,depth+1):[];
  if(label)out.push({title:label,index:idx,children});
 }
 return out;
}
function parseNcxNavPoints(parent,baseHref,chapterMap,depth=0){
 if(!parent||depth>6)return [];
 const out=[];
 for(let c=parent.firstChild;c;c=c.nextSibling){
  if(c.nodeType!==1||c.localName.toLowerCase()!=='navpoint')continue;
  const lblNode=nodes(c,'text')[0];
  const label=(lblNode?.textContent||'').replace(/\s+/g,' ').trim().slice(0,200);
  let src='';
  for(let k=c.firstChild;k;k=k.nextSibling){if(k.nodeType===1&&k.localName.toLowerCase()==='content'){src=k.getAttribute('src')||'';break;}}
  let idx=null;
  if(src){try{const target=resolve(baseHref,src);const found=chapterMap.get(target);if(found!=null)idx=found;}catch{}}
  const children=parseNcxNavPoints(c,baseHref,chapterMap,depth+1);
  if(label)out.push({title:label,index:idx,children});
 }
 return out;
}
function sanitizeInlineStyle(styleStr){
 if(typeof styleStr!=='string'||!styleStr.trim())return '';
 const ALLOWED=new Set(['font-weight','font-style','text-decoration','text-align','color','background-color','vertical-align','font-size','white-space']);
 const safe=[];
 for(const part of styleStr.split(';')){
  const idx=part.indexOf(':');if(idx<=0)continue;
  const prop=part.slice(0,idx).trim().toLowerCase();
  const val=part.slice(idx+1).trim();
  if(!ALLOWED.has(prop)||!val||val.length>80)continue;
  if(/url\s*\(|expression\s*\(|javascript:|import/i.test(val))continue;
  safe.push(`${prop}:${val}`);
 }
 return safe.join(';');
}
function sanitizeSubtreeHtml(xmlNode){
 try{
  const raw=new XMLSerializer().serializeToString(xmlNode);
  return extraFormats.sanitizeRichHtml(raw)
   .replace(/<\s*foreignObject[^>]*>[\s\S]*?<\s*\/\s*foreignObject\s*>/gi,'')
   .replace(/\s+xmlns(?:[:a-z0-9_-]+)?\s*=\s*("[^"]*"|'[^']*')/gi,(m,val)=>/http:\/\/www\.w3\.org\/(?:2000\/svg|1998\/Math\/MathML)/i.test(val)?m:'');
 }catch{return '';}
}
function parseHtmlDocumentSafe(rawHtml){
 const safe=String(rawHtml||'').replace(/<!ENTITY|<!DOCTYPE[\s\S]*?\[/gi,'');
 let broken=false;
 const doc=new DOMParser({errorHandler:{warning(){},error(){broken=true;},fatalError(){broken=true;}}}).parseFromString(safe,'application/xml');
 if(!broken&&doc&&doc.documentElement)return doc;
 const wrapped=`<html xmlns="http://www.w3.org/1999/xhtml"><body>${safe.replace(/&(?!(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);)/g,'&amp;')}</body></html>`;
 let broken2=false;
 const doc2=new DOMParser({errorHandler:{warning(){},error(){},fatalError(){broken2=true;}}}).parseFromString(wrapped,'text/html');
 return (!broken2&&doc2)?doc2:null;
}
function buildRichPageFromHtml(rawHtml,baseResource=''){
 const fnRes=extraFormats.extractEpubFootnotes(String(rawHtml||''),{removeDefinitions:true});
 let doc=null;
 try{doc=xml(Buffer.from(fnRes.html,'utf8'));}catch{doc=parseHtmlDocumentSafe(fnRes.html);}
 if(!doc){
  const fallbackText=extraFormats.htmlToPlainText(fnRes.html);
  const blocks=fallbackText?[{type:'text',text:fallbackText}]:[];
  const richBlocks=fallbackText?fallbackText.split(/\n{2,}/).map(t=>t.trim()).filter(Boolean).map(t=>({type:'text',tag:'p',text:t,html:escHtml(t)})):[];
  return {blocks,richBlocks,footnotes:fnRes.footnotes||{}};
 }
 const body=nodes(doc,'body')[0]||doc.documentElement,blocks=[],richBlocks=[];let count=0,plainBuf='';
 const DROP=new Set(['script','style','iframe','object','embed','form','audio','video','noscript']);
 const BLOCK_TAGS=new Set(['p','h1','h2','h3','h4','h5','h6','li','blockquote','figcaption','dt','dd']);
 const INLINE_MAP={code:'code',strong:'strong',b:'strong',em:'em',i:'em',sub:'sub',sup:'sup',del:'del',s:'del',mark:'mark',u:'u',small:'small'};
 const flushPlain=()=>{if(plainBuf.trim())blocks.push({type:'text',text:plainBuf.trim()});plainBuf='';};
 function serializeInline(node,depth=0){
  if(depth>60||++count>100000)throw fail('READER_CHAPTER_LIMIT','章节结构过于复杂');
  if(node.nodeType===3)return {text:node.data,html:escHtml(node.data)};
  if(node.nodeType!==1)return {text:'',html:''};
  const tag=node.localName.toLowerCase();
  if(DROP.has(tag))return {text:'',html:''};
  if(tag==='br')return {text:'\n',html:'<br>'};
  if(tag==='img')return {text:'',html:''};
  if(tag==='math'){const mh=sanitizeSubtreeHtml(node);const mt=(node.textContent||'').replace(/\s+/g,' ').trim();return {text:mt,html:mh?`<span class="reader-mathml-inline">${mh}</span>`:escHtml(mt)};}
  if(tag==='svg'){const sh=sanitizeSubtreeHtml(node);return {text:'',html:sh?`<span class="reader-svg-inline">${sh}</span>`:''};}
  let t='',h='';
  for(let c=node.firstChild;c;c=c.nextSibling){const r=serializeInline(c,depth+1);t+=r.text;h+=r.html;}
  if(tag==='a'){
   const fnId=(node.getAttribute('data-reader-footnote-id')||'').trim();
   if(fnId){
    const label=h||escHtml(t.trim()||'[注]');
    return {text:t,html:`<a class="reader-footnote-ref" href="#" data-reader-footnote-id="${escHtml(fnId)}" role="button">${label}</a>`};
   }
  }
  const safeStyle=sanitizeInlineStyle(node.getAttribute?.('style')||'');
  const styleAttr=safeStyle?` style="${escHtml(safeStyle)}"`:'';
  const mapped=INLINE_MAP[tag];
  if(mapped&&h)return {text:t,html:`<${mapped}${styleAttr}>${h}</${mapped}>`};
  if(tag==='span'&&styleAttr&&h)return {text:t,html:`<span${styleAttr}>${h}</span>`};
  return {text:t,html:h};
 }
 function serializeTable(tableNode,depth=0){
  if(depth>60||++count>100000)throw fail('READER_CHAPTER_LIMIT','章节结构过于复杂');
  const ALLOWED_TABLE_TAGS=new Set(['table','caption','thead','tbody','tfoot','colgroup','col','tr','th','td']);
  const plainRows=[];
  const walkTable=(el,d=0)=>{
   if(d>40||++count>100000)return '';
   if(el.nodeType===3)return escHtml(el.data);
   if(el.nodeType!==1)return '';
   const t=el.localName.toLowerCase();
   if(DROP.has(t))return '';
   if(!ALLOWED_TABLE_TAGS.has(t))return serializeInline(el,d+1).html;
   if(t==='tr'){
    const rowCells=[];
    let rowHtml='<tr>';
    for(let c=el.firstChild;c;c=c.nextSibling){
     if(c.nodeType!==1)continue;
     const ct=c.localName.toLowerCase();
     if(ct==='td'||ct==='th'){
      const cs=parseInt(c.getAttribute('colspan')||'',10);
      const rs=parseInt(c.getAttribute('rowspan')||'',10);
      const attrs=[];
      if(Number.isSafeInteger(cs)&&cs>1&&cs<=50)attrs.push(`colspan="${cs}"`);
      if(Number.isSafeInteger(rs)&&rs>1&&rs<=50)attrs.push(`rowspan="${rs}"`);
      const st=sanitizeInlineStyle(c.getAttribute('style')||'');
      if(st)attrs.push(`style="${escHtml(st)}"`);
      const cellRes=serializeInline(c,d+1);
      rowCells.push(cellRes.text.replace(/\s+/g,' ').trim());
      rowHtml+=`<${ct}${attrs.length?' '+attrs.join(' '):''}>${cellRes.html}</${ct}>`;
     }
    }
    rowHtml+='</tr>';
    if(rowCells.some(Boolean))plainRows.push(rowCells.join(' | '));
    return rowHtml;
   }
   if(t==='col'){
    const st=sanitizeInlineStyle(el.getAttribute('style')||'');
    return st?`<col style="${escHtml(st)}">`:'<col>';
   }
   let inner='';
   for(let c=el.firstChild;c;c=c.nextSibling)inner+=walkTable(c,d+1);
   if(t==='table'){
    const st=sanitizeInlineStyle(el.getAttribute('style')||'');
    return `<table class="reader-epub-table"${st?` style="${escHtml(st)}"`:''}>${inner}</table>`;
   }
   return `<${t}>${inner}</${t}>`;
  };
  const tableHtml=walkTable(tableNode,depth+1);
  const plainText=plainRows.join('\n').trim();
  if(tableHtml&&plainText){
   plainBuf+='\n'+plainText+'\n';
   richBlocks.push({type:'table',html:tableHtml,text:plainText});
  }
 }
 function extractCode(preNode){
  let codeText='',lang='';
  const cls=(preNode.getAttribute('class')||'')+' ';
  const codeChild=nodes(preNode,'code')[0];
  const fullCls=cls+(codeChild?.getAttribute('class')||'');
  const m=/(?:language-|lang-|highlight-)([a-z0-9_+-]+)/i.exec(fullCls);
  if(m)lang=m[1].toLowerCase();
  const walk=(n,d=0)=>{if(d>60||++count>100000)throw fail('READER_CHAPTER_LIMIT','章节结构过于复杂');if(n.nodeType===3){codeText+=n.data;return;}if(n.nodeType!==1)return;const t=n.localName.toLowerCase();if(DROP.has(t))return;if(t==='br'){codeText+='\n';return;}for(let c=n.firstChild;c;c=c.nextSibling)walk(c,d+1);};
  walk(codeChild||preNode);
  codeText=codeText.replace(/^\n+|\n+$/g,'');
  if(codeText){
   plainBuf+='\n'+codeText+'\n';
   richBlocks.push({type:'code',lang,text:codeText});
  }
 }
 function hasBlockDescendant(node){
  for(let c=node.firstChild;c;c=c.nextSibling){
   if(c.nodeType!==1)continue;
   const t=c.localName.toLowerCase();
   if(t==='pre'||t==='img'||t==='table'||BLOCK_TAGS.has(t)||t==='div'||t==='section'||t==='article'||t==='figure'||t==='ul'||t==='ol')return true;
  }
  return false;
 }
 let looseText='',looseHtml='';
 const flushLoose=()=>{if(looseText.trim()){const t=looseText.trim();plainBuf+='\n'+t+'\n';richBlocks.push({type:'text',tag:'p',text:t,html:looseHtml.trim()});}looseText='';looseHtml='';};
 function visit(n,depth=0){
  if(depth>100||++count>100000)throw fail('READER_CHAPTER_LIMIT','章节结构过于复杂');
  if(n.nodeType===3){if(n.data.trim()){looseText+=n.data;looseHtml+=escHtml(n.data);}return;}
  if(n.nodeType!==1)return;
  const tag=n.localName.toLowerCase();
  if(DROP.has(tag))return;
  if(tag==='img'){flushLoose();flushPlain();const src=n.getAttribute('src');if(src&&baseResource){try{const resource=resolve(baseResource,src);if(images.test(resource)){const alt=(n.getAttribute('alt')||'').slice(0,200);blocks.push({type:'image',resource});richBlocks.push({type:'image',resource,alt});}}catch{}}return;}
  if(tag==='pre'){flushLoose();extractCode(n);return;}
  if(tag==='table'){flushLoose();serializeTable(n,depth+1);return;}
  if(tag==='math'||tag==='svg'){flushLoose();const sh=sanitizeSubtreeHtml(n);if(sh){const txt=(n.textContent||'').replace(/\s+/g,' ').trim();if(txt)plainBuf+='\n'+txt+'\n';richBlocks.push({type:'html',tag,html:sh,text:txt});}return;}
  if(BLOCK_TAGS.has(tag)&&!hasBlockDescendant(n)){
   flushLoose();
   const imgs=nodes(n,'img');
   if(imgs.length&&baseResource){for(let c=n.firstChild;c;c=c.nextSibling)visit(c,depth+1);flushLoose();return;}
   const {text:bt,html:bh}=serializeInline(n,depth+1);
   const clean=bt.replace(/\s+\n/g,'\n').trim();
   const st=sanitizeInlineStyle(n.getAttribute?.('style')||'');
   if(clean){plainBuf+='\n'+clean+'\n';richBlocks.push({type:'text',tag,text:clean,html:bh.trim(),...(st?{style:st}:{})});}
   return;
  }
  if(tag==='br'){looseText+='\n';looseHtml+='<br>';return;}
  const isContainer=/^(div|section|article|main|header|footer|aside|figure|ul|ol|dl|blockquote|li|p)$/.test(tag);
  if(isContainer)flushLoose();
  for(let c=n.firstChild;c;c=c.nextSibling)visit(c,depth+1);
  if(isContainer)flushLoose();
 }
 visit(body);flushLoose();flushPlain();
 if(blocks.reduce((n,b)=>n+(b.type==='text'?b.text.split(/\n+/).length:1),0)>2000||blocks.reduce((n,b)=>n+(b.text?.length||0),0)>256000)throw fail('READER_CHAPTER_LIMIT','单章内容超过首版显示预算（25.6万字符或2000个资源），请拆分章节');
 return {blocks,richBlocks,footnotes:fnRes.footnotes||{}};
}
async function open(){source=await fs.promises.realpath(workerData.path);const st=await fs.promises.stat(source);if(!st.isFile())throw fail('READER_NOT_FILE','请打开书籍文件');if(st.size>512*1024*1024)throw fail('READER_SIZE_LIMIT','首版支持512MB以内书籍');stamp=statStamp(st);title=path.basename(source);author='';tocTree=[];cbrDir=null;cbrFiles.clear();const ext=path.extname(source).toLowerCase();
 if(ext==='.txt'||ext==='.md'||ext==='.markdown'){kind=ext==='.txt'?'text':'markdown';if(st.size>MAX_TEXT)throw fail('READER_SIZE_LIMIT','文本书籍支持32MB以内');const bytes=await fs.promises.readFile(source);if(bytes.subarray(0,16).toString().startsWith('%TSD-Header'))throw fail('TSD_ENCRYPTED','书籍尚未解密，请使用绿盾解密工具处理后重试');const decoded=Text.decodeText(bytes).content;if(kind==='markdown')splitMarkdown(decoded);else splitText(decoded);}
 else if(ext==='.mobi'||ext==='.azw3'){
  if(st.size>MAX_MOBI)throw fail('READER_SIZE_LIMIT','MOBI/AZW3 书籍支持 128MB 以内');
  const bytes=await fs.promises.readFile(source);
  if(bytes.subarray(0,16).toString().startsWith('%TSD-Header'))throw fail('TSD_ENCRYPTED','书籍尚未解密，请使用绿盾解密工具处理后重试');
  const parsed=extraFormats.parseMobiBuffer(bytes,{fileName:path.basename(source)});
  if(!parsed.ok)throw fail(parsed.drmProtected?'READER_DRM_PROTECTED':'READER_MOBI_INVALID',parsed.error||'无法解析 MOBI/AZW3 电子书');
  kind=parsed.format==='azw3'?'azw3':'mobi';
  title=parsed.title||title;
  author=parsed.author||'';
  chapters=(parsed.chapters||[]).map((ch,idx)=>({title:ch.title||(`第 ${idx+1} 章`),text:ch.text||'',html:ch.html||''}));
  tocTree=chapters.map((c,i)=>({title:c.title,index:i,children:[]}));
  segmentation={mode:'headings',headings:chapters.length};
 }
 else if(ext==='.cbr'){
  const fd=fs.openSync(source,'r');let head;
  try{head=Buffer.alloc(16);const n=fs.readSync(fd,head,0,16,0);head=head.subarray(0,n);}finally{fs.closeSync(fd);}
  const det=extraFormats.detectArchiveFormat(head);
  if(det.format==='zip'){
   await archive(source);
   kind='comic';
   chapters=[...entries.keys()].filter(n=>images.test(n)&&!n.startsWith('__MACOSX/')).sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true})).map(n=>({title:path.posix.basename(n),resource:n}));
  }else{
   const outDir=path.join(os.tmpdir(),'kirakira-cbr-'+crypto.createHash('sha1').update(source+'|'+stamp).digest('hex').slice(0,16));
   const res=await extraFormats.extractCbrArchive(source,outDir);
   if(!res.ok)throw fail(res.errorCode||'READER_CBR_UNSUPPORTED',(res.error||'无法解压 CBR 漫画包')+(res.guide?'。'+res.guide:''));
   cbrDir=path.resolve(outDir);
   const imgFiles=(res.files||[]).filter(f=>images.test(f)&&!f.includes('__MACOSX'));
   chapters=imgFiles.map((full,idx)=>{
    const rel=path.relative(cbrDir,full).split(path.sep).join('/');
    const keyName=rel||(`page-${idx+1}${path.extname(full)||'.jpg'}`);
    cbrFiles.set(keyName,full);
    return {title:path.posix.basename(keyName),resource:keyName};
   });
   kind='comic';
  }
 }
 else if(ext==='.cbz'||ext==='.epub'||ext==='.zip'){await archive(source);
  if(ext==='.cbz'||ext==='.zip'){kind='comic';chapters=[...entries.keys()].filter(n=>images.test(n)&&!n.startsWith('__MACOSX/')).sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true})).map(n=>({title:path.posix.basename(n),resource:n}));}
  else{kind='epub';if(entries.has('META-INF/encryption.xml'))throw fail('READER_ENCRYPTED','此EPUB含加密资源，首版暂不支持');const container=xml(await readEntry('META-INF/container.xml',1024*1024)),opf=safeName(nodes(container,'rootfile')[0]?.getAttribute('full-path')||'');const doc=xml(await readEntry(opf,4*1024*1024));title=nodes(doc,'title')[0]?.textContent?.trim()||title;author=(nodes(doc,'creator')[0]?.textContent||'').trim().slice(0,120);
   const manifest=new Map(nodes(doc,'item').map(n=>[n.getAttribute('id'),{href:resolve(opf,n.getAttribute('href')),type:n.getAttribute('media-type'),properties:n.getAttribute('properties')||''}]));
   chapters=nodes(doc,'itemref').filter(n=>n.getAttribute('linear')!=='no').map(n=>manifest.get(n.getAttribute('idref'))).filter(n=>n&&['application/xhtml+xml','text/html'].includes(n.type)).map(n=>({title:path.posix.basename(n.href),resource:n.href}));
   const chapterMap=new Map(chapters.map((c,i)=>[c.resource,i]));
   const nav=[...manifest.values()].find(n=>n.properties.split(/\s+/).includes('nav'));
   if(nav){const navDoc=xml(await readEntry(nav.href,4*1024*1024));for(const link of nodes(navDoc,'a')){const href=link.getAttribute('href');if(!href)continue;const target=resolve(nav.href,href),chapter=chapters.find(n=>n.resource===target);if(chapter)chapter.title=link.textContent.trim().slice(0,300)||chapter.title;}const navEl=nodes(navDoc,'nav').find(el=>/(^|\s)toc(\s|$)/i.test(el.getAttribute('epub:type')||el.getAttribute('type')||''))||nodes(navDoc,'nav')[0];const rootOl=navEl?nodes(navEl,'ol')[0]:null;if(rootOl)tocTree=parseNavOl(rootOl,nav.href,chapterMap);}
   if(!tocTree.length){const ncx=[...manifest.values()].find(n=>n.type==='application/x-dtbncx+xml'||/\.ncx$/i.test(n.href));if(ncx){try{const ncxDoc=xml(await readEntry(ncx.href,4*1024*1024));const navMap=nodes(ncxDoc,'navMap')[0];if(navMap){tocTree=parseNcxNavPoints(navMap,ncx.href,chapterMap);for(const item of tocTree){if(item.index!=null&&chapters[item.index]&&/^[^a-z]*\.(x?html?)$/i.test(chapters[item.index].title))chapters[item.index].title=item.title;}}}catch{}}}
  }
 }else throw fail('READER_FORMAT_UNSUPPORTED','支持TXT、MD、EPUB、MOBI、AZW3、CBZ、CBR、ZIP');
 if(!chapters.length)throw fail('READER_EMPTY','书籍没有可阅读的章节或图片');
 await verify();return {title:title.slice(0,300),author,kind,segmentation,version:crypto.createHash('sha256').update(source+'|'+stamp).digest('hex'),chapters:chapters.map((c,i)=>({id:i,title:c.title.slice(0,300)})),tocTree};
}
async function verify(){if(await fs.promises.realpath(workerData.path)!==source||statStamp(await fs.promises.stat(source))!==stamp)throw fail('READER_SOURCE_CHANGED','书籍文件已变化，请关闭后重新打开');}
async function page(index){await verify();if(!Number.isSafeInteger(index)||index<0||index>=chapters.length)throw fail('READER_PAGE_INVALID','章节或页码无效');const chapter=chapters[index];if(kind==='text'||kind==='markdown')return {blocks:[{type:'text',text:chapter.text}]};if(kind==='comic')return {blocks:[{type:'image',resource:chapter.resource}]};
 if(kind==='mobi'||kind==='azw3'){
  if(chapter.html&&chapter.html.trim())return buildRichPageFromHtml(chapter.html,'');
  return {blocks:[{type:'text',text:chapter.text||''}]};
 }
 const rawBytes=await readEntry(chapter.resource,2*1024*1024);
 return buildRichPageFromHtml(rawBytes.toString('utf8'),chapter.resource);
}
async function resource(name){await verify();safeName(name);if(!images.test(name))throw fail('READER_RESOURCE_INVALID','只允许读取书籍内图片');
 const mime=/\.png$/i.test(name)?'image/png':/\.webp$/i.test(name)?'image/webp':/\.gif$/i.test(name)?'image/gif':/\.bmp$/i.test(name)?'image/bmp':'image/jpeg';
 if(cbrDir&&cbrFiles.has(name)){
  const full=path.resolve(cbrFiles.get(name));
  if(!full.startsWith(cbrDir+path.sep))throw fail('READER_ARCHIVE_PATH','书籍中含无效资源路径');
  const bytes=await fs.promises.readFile(full);
  if(bytes.length>MAX_ENTRY)throw fail('READER_ENTRY_LIMIT','单个书籍资源超过读取上限');
  return {bytes,mime};
 }
 const bytes=await readEntry(name);return {bytes,mime};
}
let sequence=Promise.resolve();parentPort.on('message',({id,op,args})=>{sequence=sequence.then(async()=>{try{const result=op==='open'?await open():op==='page'?await page(args.index):op==='resource'?await resource(args.name):null;parentPort.postMessage({id,ok:true,result});}catch(e){parentPort.postMessage({id,ok:false,error:e.message,code:e.code||'READER_READ_FAILED'});}});});
