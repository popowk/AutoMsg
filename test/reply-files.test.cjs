'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {prepareReplyFile,MAX}=require('../src/media.cjs');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
const extract=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i);assert.ok(i>=0&&j>i);return source.slice(i,j);};
test('only supported reply formats pass byte checks and per-file limits',()=>{
 const pdf=Buffer.from('%PDF-1.4');
 assert.equal(prepareReplyFile('报价.PDF',pdf).kind,'document');
 assert.equal(prepareReplyFile('清单.csv',Buffer.from('型号,数量\nA,3')).mime,'text/csv');
 const office=Buffer.from('PK\x03\x04[Content_Types].xml\x00xl/workbook.xml');
 assert.match(prepareReplyFile('list.xlsx',office).mime,/spreadsheet/);
 const maxPhoto=Buffer.alloc(5*1048576+1);maxPhoto.set([255,216,255]);
 assert.equal(prepareReplyFile('out.jpg',maxPhoto.subarray(0,-1)).kind,'image');
 for(const [name,bytes] of [['not.docx',office],['code.html',pdf],['price.pdf.exe',pdf],['file.svg',pdf],['test.jpg',maxPhoto],['bad.csv',Buffer.from([1,0,1])],['photo.png',pdf],['large.txt',Buffer.alloc(MAX+1)],['blank.pdf',Buffer.alloc(0)],['bad\nname.pdf',pdf],['foo/quote.pdf',pdf],['x.docx',Buffer.from('x')]]){
  assert.throws(()=>prepareReplyFile(name,bytes),/文件格式/);
 }
});

function setup(){
 const events={},controls=new Map(),calls=[],replies=[],revoked=[],storage=new Map(),previews=[];
 const sessionStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
 const el=()=>({value:'',children:[],classList:{toggle(){},remove(){}},hidden:false,disabled:false,
  addEventListener(k,fn){this[k]=fn;},setAttribute(k,v){this[k]=v;},click(){this.onclick?.();},focus(){},
  append(...children){this.children.push(...children);},remove(){this.removed=true;},querySelector(){return $('manual-send');}});
 function $(id){if(!controls.has(id))controls.set(id,el());return controls.get(id);}
 $('conversation').contains=t=>t===$('manual-text')||t===$('conversation');
 $('history-search').closest=()=>$('history-search');
 const document={createElement:el,addEventListener:(k,fn)=>{events[k]=fn;},querySelector:()=>null,body:el()};
 const URL={createObjectURL:b=>'blob:'+b.size,revokeObjectURL:v=>revoked.push(v)};
 const fetch=async(url,opts)=>{
  const meta=JSON.parse(opts.body.get('message'));
  calls.push({url,meta,file:opts.body.get('file'),headers:opts.headers});
  const result=await (replies.shift()||{state:'sent'});
  if(result instanceof Error)throw result;
  return {ok:!result.rejected,status:result.rejected?400:200,json:async()=>result};
 };
 const code=extract('async function api(','// Global settings')+
  extract('function element(tag,','function labeled(')+extract('function hasReplyDraft(){','function hasAccountUnsavedWork(){')+
  extract('function bindReplyFiles(){',"$('check-account').onclick");
 const build=new Function('$','document','URL','fetch','sessionStorage','previews',
  "let selectedCustomer='12345',account='A',accountRevision=1,archivedAccount=false,allowed=true;"+
  "const requestSignals={timeout:()=>({})},snapshot=()=>({account,revision:accountRevision}),isCurrent=s=>s.account===account&&s.revision===accountRevision;"+
  "const activePanel=()=>'inbox',messageState=s=>s,action=f=>f,loadConversation=async()=>{},previewFile=(file,name)=>previews.push(name),confirm=()=>allowed;"+
  code+";return {hasReplyDraft,allow:x=>allowed=x,switchChat:()=>{selectedCustomer='54321';$('manual-form').replyFiles.clear();}}");
 const app=build($,document,URL,fetch,sessionStorage,previews);
 const fire=(type,files,target=$('manual-text'))=>{
  let prevented=false;events[type]({preventDefault(){prevented=true;},target,dataTransfer:{files,types:['Files']},clipboardData:{files}});return prevented;
 };
 const choose=files=>{$('pick-reply-files').onclick();$('manual-files').files=files;$('manual-files').onchange();};
 return {...app,$,calls,revoked,replies,storage,previews,fire,choose,queue:$('manual-form').replyFiles,submit:$('manual-form').onsubmit};
}
const png=()=>new File(['picture'],'截图.png',{type:'image/png'}),pdf=()=>new File(['%PDF-1.4'],'quote.pdf',{type:'application/pdf'});

test('paste, drop and picker stage a private local draft and never send automatically',async()=>{
 const h=setup();
 assert.equal(h.fire('paste',[]),false);
 assert.equal(h.fire('paste',[png()],h.$('history-search')),false);
 assert.equal(h.fire('paste',[png()],h.$('contact-button')),true);
 assert.ok(h.hasReplyDraft());assert.equal(h.$('manual-media').disabled,true);
 h.fire('drop',[pdf()]);h.choose([new File(['Hello'],'spec.txt')]);
 assert.equal(h.queue.items.length,3);assert.equal(h.calls.length,0);
 await h.queue.items[0].row.children[0].onclick();assert.deepEqual(h.previews,['截图.png']);
 h.queue.items[0].cancel.onclick();assert.equal(h.revoked.length,1);
 h.switchChat();assert.equal(h.hasReplyDraft(),false);assert.equal(h.$('manual-media').disabled,false);
 assert.equal(h.calls.length,0);
});
test('invalid selections, hidden conversations and stale picker results cannot change the draft',()=>{
 const h=setup();h.$('manual-media').value='existing';h.allow(false);
 h.fire('drop',[png()]);assert.equal(h.$('manual-media').value,'existing');assert.equal(h.queue.items.length,0);
 h.allow(true);h.fire('drop',[png(),new File(['bad'],'s.exe')]);assert.equal(h.queue.items.length,0);
 h.choose(Array.from({length:10},pdf));assert.equal(h.queue.items.length,0);
 h.$('manual-form').hidden=true;h.fire('drop',[png()]);assert.equal(h.queue.items.length,0);
 h.$('manual-form').hidden=false;h.$('pick-reply-files').onclick();h.switchChat();
 h.$('manual-files').files=[png()];h.$('manual-files').onchange();assert.equal(h.queue.items.length,0);
});
test('batch stops at a failed file, retains unsent files and never repeats an earlier success',async()=>{
 const h=setup();h.choose([png(),pdf(),new File(['hello'],'notes.txt')]);h.$('manual-text').value='Caption';
 h.replies.push({state:'sent'},{state:'failed'});await h.submit();
 assert.equal(h.calls.length,2);assert.equal(h.queue.items.length,2);assert.equal(h.revoked.length,1);
 assert.deepEqual(h.calls.map(r=>r.meta.text),['Caption','']);assert.equal(h.$('manual-text').value,'');
 assert.equal(h.calls[0].headers,undefined);assert.equal(await h.calls[0].file.text(),'picture');
 assert.equal(h.calls[0].url,'/api/reply?account=A');assert.equal(h.calls[0].meta.phone,'12345');
 await h.submit();assert.equal(h.queue.items.length,0);
 assert.deepEqual(h.calls.map(r=>r.meta.name),['截图.png','quote.pdf','quote.pdf','notes.txt']);
 assert.notEqual(h.calls[1].meta.id,h.calls[2].meta.id);
});
test('unknown delivery keeps draft and ID, requires confirmation on ambiguous response',async()=>{
 const h=setup();h.choose([pdf()]);h.$('manual-text').value='x'.repeat(1025);
 await assert.rejects(h.submit(),/1024/);assert.equal(h.calls.length,0);
 h.$('manual-text').value='private quote';h.replies.push(Error('network'),{state:'uncertain'});
 await assert.rejects(h.submit(),/沿用原请求编号/);await h.submit();
 assert.equal(h.calls[0].meta.id,h.calls[1].meta.id);assert.equal(h.queue.items.length,1);
 assert.doesNotMatch([...h.storage.values()].join(),/quote|private/);
 h.allow(false);await h.submit();assert.equal(h.calls.length,2);
 h.allow(true);await h.submit();assert.equal(h.calls.length,3);assert.notEqual(h.calls[2].meta.id,h.calls[0].meta.id);
});
test('a late send result cannot send the next file to another customer or erase a newer draft',async()=>{
 const h=setup();let resolve;h.replies.push(new Promise(f=>resolve=f));h.choose([png(),pdf()]);
 const first=h.submit();await h.submit();assert.equal(h.calls.length,1);
 h.switchChat();h.$('manual-text').value='Next customer';resolve({state:'sent'});await first;
 assert.equal(h.calls.length,1);assert.equal(h.$('manual-text').value,'Next customer');assert.equal(h.revoked.length,1);
 assert.equal(h.$('manual-send').disabled,false);
});
