'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
const extract=(from,to)=>{const a=source.indexOf(from),b=source.indexOf(to,a);assert.ok(a>=0&&b>a);return source.slice(a,b);};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};

test('inbox discards a response for an outdated search and schedules the current search',async()=>{
 const requests=[],controls={'customer-search':{value:''},'category-filter':{value:''},'level-filter':{value:''},'unread-only':{checked:false},'pending-only':{checked:false},'customer-sort':{value:''},'search-messages':{checked:false}};
 const code=extract('function inboxQuery(){','async function loadConversation(older=false){');
 const setup=new Function('controls','requests','deferred',`
  let account='A',revision=0,selectedCustomer='',page=1,scheduled=0;
  const snapshot=()=>({account,revision}),isCurrent=s=>s.account===account&&s.revision===revision;
  const $=id=>{if(!Object.hasOwn(controls,id))throw Error('Stale request tried rendering '+id);return controls[id];};
  const api=(name,data,query)=>{const d=deferred();requests.push({...d,query});return d.promise;};
  const scheduleRefresh=()=>scheduled++;
  ${code}
  return {loadInbox,select:id=>selectedCustomer=id,get:()=>({page,scheduled,refreshing:!!inboxFlight})};
 `);
 const h=setup(controls,requests,deferred),p=h.loadInbox();controls['customer-search'].value='new';requests[0].resolve({});await p;assert.deepEqual(h.get(),{page:1,scheduled:1,refreshing:false});
 const p2=h.loadInbox();h.select('lid:123456');requests[1].resolve({});await p2;assert.equal(h.get().scheduled,2);
 const p3=h.loadInbox();controls['customer-sort'].value='latest';requests[2].resolve({});await p3;assert.equal(h.get().scheduled,3);
 const p4=h.loadInbox();assert.equal(requests[3].query.sort,'latest');controls['search-messages'].checked=true;requests[3].resolve({});await p4;assert.equal(h.get().scheduled,4);
 const p5=h.loadInbox();assert.equal(requests[4].query.scope,'messages');controls['search-messages'].checked=false;requests[4].resolve({});await p5;assert.equal(h.get().scheduled,5);
});
test('empty last page automatically moves back without rendering the empty result',async()=>{
 const requests=[],controls={'customer-search':{value:''},'category-filter':{value:''},'level-filter':{value:''},'unread-only':{checked:false},'pending-only':{checked:false},'customer-sort':{value:''},'search-messages':{checked:false}};
 const code=extract('function inboxQuery(){','async function loadConversation(older=false){');
 const setup=new Function('controls','requests','deferred',`
  let account='A',revision=0,selectedCustomer='',page=2,scheduled=0;
  const snapshot=()=>({account,revision}),isCurrent=s=>s.account===account&&s.revision===revision;
  const $=id=>{if(!Object.hasOwn(controls,id))throw Error('Empty page tried rendering '+id);return controls[id];};
  const api=()=>{const d=deferred();requests.push(d);return d.promise;};const scheduleRefresh=()=>scheduled++;
  ${code}
  return {loadInbox,get:()=>({page,scheduled,refreshing:!!inboxFlight})};
 `);
 const h=setup(controls,requests,deferred),p=h.loadInbox();requests[0].resolve({contacts:[]});await p;assert.deepEqual(h.get(),{page:1,scheduled:1,refreshing:false});
});
test('older conversation request cannot render after a later request starts for the same customer',async()=>{
 const requests=[],code=extract('function conversationDecision(raw,state){','let searchTimer;');
 const setup=new Function('requests','deferred',`
  let account='A',accountRevision=1,selectedCustomer='12345',conversationRequest=0;
  const manualPendingIds=new Set(['0123456789abcdef0123456789abcdef']);
  const api=(name,data,query,scope)=>{const d=deferred();requests.push({...d,query,scope});return d.promise;};
  const $=()=>{throw Error('Outdated conversation tried to render');};
  ${code}
  return {loadConversation,invalidate:()=>conversationRequest++};
 `);
 const h=setup(requests,deferred),first=h.loadConversation(),second=h.loadConversation();assert.equal(requests[0].scope,'A');assert.equal(requests[0].query.pending,'0123456789abcdef0123456789abcdef');requests[0].resolve({});await first;h.invalidate();requests[1].resolve({});await second;
});

test('manual retry reuses request identity across lost responses and account switches',async()=>{
 const code=extract('const manualRequests=new Map()',"$('check-account').onclick");
 const requests=[],controls={'manual-text':{value:'Hi'},'manual-media':{value:''},'manual-form':{querySelector:()=>button},'manual-reconcile':{},error:{textContent:''}},button={disabled:false};
 let n=0;
 const setup=new Function('controls','requests','random',`
  let account='A',selectedCustomer='12345',accountRevision=1;
  const $=id=>controls[id],action=fn=>fn,messageState=s=>s,loadConversation=async()=>{};
  const crypto={getRandomValues:random};
  const api=async(path,data,params,scope)=>{requests.push({scope,...data});if(requests.length===1)throw Error('network');return {state:requests.length===2?'sending':'sent'};};
  ${code}
  return {send:controls['manual-form'].onsubmit,select:(a)=>{account=a;accountRevision++;},manualRequest};
 `);
 const h=setup(controls,requests,arr=>arr.fill(++n));
 await assert.rejects(h.send(),/沿用原请求编号/);
 assert.equal(button.disabled,false);
 h.select('B');assert.notEqual(h.manualRequest('B','12345','Hi','').id,requests[0].id);h.select('A');
 await h.send();assert.equal(requests[1].id,requests[0].id);assert.equal(controls['manual-text'].value,'Hi');
 await h.send();assert.equal(requests[2].id,requests[0].id);assert.equal(controls['manual-text'].value,'');
 assert.notEqual(h.manualRequest('A','12345','Hi','').id,requests[0].id);
});

test('pending manual IDs survive reload without storing customer addresses or message text',async()=>{
 const code=extract('const manualRequests=new Map()',"$('check-account').onclick");
 const storage=new Map(),sessionStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
 const setup=new Function('sessionStorage','random',`
  const $=()=>({}),action=fn=>fn,crypto={getRandomValues:random};
  ${code}
  return {manualRequest,recoverManualResults,forgetManualRequest,clearManualRequests};
 `);
 let n=0;const random=arr=>arr.fill(++n),phone='123456789',text='private caption',asset='asset1';
 const first=setup(sessionStorage,random),pending=first.manualRequest('A',phone,text,asset);
 assert.deepEqual(JSON.parse([...storage.values()][0]),[pending.id]);
 const second=setup(sessionStorage,random);
 assert.equal(second.recoverManualResults('A','different',[{id:pending.id,phone,body:'[附件] a.pdf\n'+text,media_id:asset,state:'sent'}]).length,0);
 const row={id:pending.id,phone,body:'[附件] a.pdf\n'+text,media_id:asset,state:'interrupted'};
 assert.equal(second.recoverManualResults('A',phone,[row])[0].state,'interrupted');
 const retry=second.manualRequest('A',phone,text,asset);assert.equal(retry.id,pending.id);
 second.forgetManualRequest(retry.key,retry.id);assert.deepEqual(JSON.parse([...storage.values()][0]),[]);
 const next=second.manualRequest('A',phone,text,asset);assert.notEqual(next.id,pending.id);
 second.clearManualRequests();assert.deepEqual(JSON.parse([...storage.values()][0]),[]);
});

test('failed read acknowledgement keeps a recovered conversation usable',async()=>{
 const code=extract('const replyLanguages=','\nconst modeNames=')+'\n'+extract('function conversationDecision(raw,state){','let searchTimer;');
 const setup=new Function(`
  let account='A',accountRevision=1,selectedCustomer='12345',conversationRequest=0,archivedAccount=false;
  const phone=selectedCustomer,row={id:'abc',unread:1},outgoing=[],pendingOutgoing=[{id:'old',state:'sent'}],customer={name:'Customer',paused:true},data={customer,inbound:[row],outgoing,pendingOutgoing};
  let chatFingerprint=JSON.stringify([account,phone,[{id:'abc'}],outgoing,customer.paused,customer.opted_out,archivedAccount]);
  const controls=new Map(),reads=[],recovered=[];
  const $=id=>{if(!controls.has(id))controls.set(id,{hidden:true,textContent:'',querySelectorAll:()=>[],classList:{add(){}},replaceChildren(){}});return controls.get(id);};
  const refreshQuickOptions=()=>{},avatarElement=()=>({}),document={visibilityState:'visible',querySelector:()=>({hidden:false})},manualPendingIds=new Set(),originLabel=()=>'',action=fn=>fn,messageState=s=>s;
  const recoverManualResults=(scope,phone,rows)=>{recovered.push({scope,phone,rows});return rows;};
  const api=async(name,body,query,scope)=>{if(name==='conversation')return data;if(name==='read'){reads.push({body,scope,formHidden:$('manual-form').hidden,recovery:$('reply-hint').textContent});throw Error('network');}throw Error(name);};
  ${code}
  return {loadConversation,controls,reads,recovered};
 `);
 const h=setup();await h.loadConversation();
 assert.equal(h.controls.get('conversation').hidden,false);
 assert.equal(h.controls.get('manual-form').hidden,false);
 assert.equal(h.reads[0].scope,'A');assert.equal(h.reads[0].formHidden,false);
 assert.match(h.reads[0].recovery,/上次发送：sent/);
 assert.equal(h.recovered[0].rows[0].id,'old');
 await h.loadConversation();assert.equal(h.reads.length,2);
});

test('silent SSE connection is replaced after missed heartbeats and old streams cannot affect the new connection',()=>{
 const disconnect=extract('let heartbeatTimer=null;','function scheduleRefresh(){');
 const connect=extract('function connectEvents(){','let bootIdentity=');
 const setup=new Function(`
  let events=null,live=false,eventTimer=null,pollTimer=null,account='A',accountLoadFailed=false,refreshes=0,polls=0,sequence=0;
  const timers=new Map(),streams=[],status={textContent:''},dashboard={hidden:false};
  const $=id=>id==='dashboard'?dashboard:status;
  const setTimeout=(fn,ms)=>{timers.set(++sequence,{fn,ms});return sequence;},clearTimeout=id=>timers.delete(id);
  const scheduleRefresh=()=>refreshes++,armPoll=()=>polls++,watchUpdate=async()=>{};
  const URLSearchParams=class{constructor(value){this.value=value;}toString(){return 'account='+this.value.account;}};
  class EventSource{constructor(url){this.url=url;this.handlers={};this.closed=false;streams.push(this);}addEventListener(name,fn){this.handlers[name]=fn;}close(){this.closed=true;}emit(name){this.handlers[name]?.();}}
  ${disconnect}
  ${connect}
  return {connectEvents,disconnectEvents,streams,timers,status,select:value=>{account=value;},live:()=>live,counts:()=>({refreshes,polls}),fire:()=>{const [id,t]=[...timers.entries()][0];timers.delete(id);t.fn();}};
 `);
 const h=setup();h.connectEvents();const first=h.streams[0];assert.equal(h.timers.size,1);
 // A handshake that never receives ready must not remain stuck forever.
 h.fire();assert.equal(first.closed,true);assert.equal(h.streams.length,2);assert.equal(h.live(),false);assert.equal(h.timers.size,1);
 const second=h.streams[1];second.emit('ready');assert.equal(h.live(),true);assert.equal(h.timers.size,1);
 const oldTimer=[...h.timers.keys()][0];second.emit('heartbeat');assert.equal(h.timers.size,1);assert.ok(!h.timers.has(oldTimer));assert.equal([...h.timers.values()][0].ms,45000);
 h.fire();assert.equal(second.closed,true);assert.equal(h.streams.length,3);assert.equal(h.live(),false);assert.match(h.status.textContent,/定时补偿/);
 assert.deepEqual(h.counts(),{refreshes:3,polls:3});
 first.emit('ready');first.onerror();assert.equal(h.live(),false);assert.equal(h.timers.size,1);
 const third=h.streams[2];third.emit('ready');assert.equal(h.live(),true);third.onerror();assert.equal(h.live(),false);assert.equal(h.timers.size,1);
 const deadline=[...h.timers.keys()][0];third.onerror();third.onerror();assert.equal([...h.timers.keys()][0],deadline);
 h.fire();assert.equal(third.closed,true);assert.equal(h.streams.length,4);
 const fourth=h.streams[3];fourth.emit('ready');assert.equal(h.live(),true);assert.equal(h.timers.size,1);
 h.disconnectEvents();assert.equal(fourth.closed,true);assert.equal(h.timers.size,0);fourth.emit('heartbeat');assert.equal(h.timers.size,0);
 // Simulate long-running account switches and reconnect cycles. Old handlers
 // may still execute after close, but cannot replace the current stream.
 for(let n=0;n<200;n++){
  h.select('account-'+n);h.connectEvents();const active=h.streams.at(-1);
  active.emit('ready');active.emit('heartbeat');assert.equal(h.timers.size,1);
  const prior=h.streams.at(-2);prior.emit('ready');prior.emit('heartbeat');prior.onerror();
  assert.equal(h.live(),true);assert.equal(h.timers.size,1);
  assert.equal(h.streams.filter(s=>!s.closed).length,1);
 }
 h.disconnectEvents();assert.equal(h.streams.filter(s=>!s.closed).length,0);assert.equal(h.timers.size,0);
});

test('manual acknowledgement releases only reviewed terminal requests for the current customer',()=>{
 const code=extract('const manualRequests=new Map()',"$('check-account').onclick");
 let n=0;const storage=new Map(),sessionStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
 const setup=new Function('sessionStorage','random',`
  const $=()=>({}),action=fn=>fn,crypto={getRandomValues:random};
  ${code}
  return {manualRequest,recoverManualResults,acknowledgeManualResults,manualPendingIds};
 `);
 const h=setup(sessionStorage,a=>a.fill(++n)),a=h.manualRequest('A','12345','sent',''),b=h.manualRequest('A','12345','pending',''),c=h.manualRequest('B','12345','other','');
 const rows=[{id:a.id,phone:'12345',body:'sent',state:'sent'},{id:b.id,phone:'12345',body:'pending',state:'sending'},{id:c.id,phone:'12345',body:'other',state:'uncertain'}];
 assert.equal(h.acknowledgeManualResults('A','other',rows),0);
 assert.equal(h.acknowledgeManualResults('A','12345',rows),1);
 assert.equal(h.manualPendingIds.has(a.id),false);assert.equal(h.manualPendingIds.has(b.id),true);assert.equal(h.manualPendingIds.has(c.id),true);
 assert.notEqual(h.manualRequest('A','12345','sent','').id,a.id);
 assert.equal(h.manualRequest('A','12345','pending','').id,b.id);
});
test('overview requests coalesce within one account revision and obsolete completions cannot schedule refresh',async()=>{
 const code=extract('let statsFlight=null;','async function readStats(');
 const h=new Function(`
  let account='A',revision=0,refreshes=0,calls=[];
  const snapshot=()=>({account,revision}),isCurrent=s=>s.account===account&&s.revision===revision,activePanel=()=> 'overview',scheduleRefresh=()=>refreshes++;
  const readStats=scope=>new Promise(resolve=>calls.push({scope,resolve}));
  ${code}
  return {loadStats,calls,refreshes:()=>refreshes,switchAccount:()=>{account='B';revision++;}};
 `)();
 const a=h.loadStats(),b=h.loadStats();assert.equal(a,b);await Promise.resolve();assert.equal(h.calls.length,1);
 h.calls[0].resolve();await a;assert.equal(h.refreshes(),1);
 const old=h.loadStats();h.loadStats();await Promise.resolve();h.switchAccount();const current=h.loadStats();await Promise.resolve();
 assert.equal(h.calls.length,3);assert.equal(h.calls[2].scope.account,'B');
 h.calls[1].resolve();await old;assert.equal(h.refreshes(),1);h.calls[2].resolve();await current;assert.equal(h.refreshes(),1);
});

test('manual recovery deduplicates repeated rows and reconciles distinct reviewed IDs for identical text',()=>{
 const code=extract('const manualRequests=new Map()',"$('check-account').onclick");
 const a='a'.repeat(32),b='b'.repeat(32),other='c'.repeat(32),storage=new Map([['automsg.pendingManualIds.v1',JSON.stringify([a,b,other])]]);
 const h=new Function('sessionStorage',`
  const $=()=>({}),action=fn=>fn;
  ${code}
  return {recoverManualResults,acknowledgeManualResults,manualPendingIds};
 `)({getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)});
 const rows=[{id:a,phone:'12345',body:'same',state:'sent'},{id:b,phone:'12345',body:'same',state:'uncertain'},{id:other,phone:'12345',body:'pending',state:'sending'}];
 assert.equal(h.recoverManualResults('A','12345',[...rows,...rows]).length,3);
 assert.equal(h.recoverManualResults('B','12345',rows).length,0);
 assert.equal(h.acknowledgeManualResults('B','12345',rows),0);
 assert.equal(h.acknowledgeManualResults('A','12345',rows),2);
 assert.deepEqual([...h.manualPendingIds],[other]);
});

test('global manual reconciliation releases only requested IDs actually confirmed by the server',()=>{
 const code=extract('const manualRequests=new Map()',"$('check-account').onclick");
 const a='a'.repeat(32),b='b'.repeat(32),other='c'.repeat(32),storage=new Map([['automsg.pendingManualIds.v1',JSON.stringify([a,b,other])]]);
 const h=new Function('sessionStorage',`
  const $=()=>({}),action=fn=>fn;
  ${code}
  return {releaseMissingManualIds,manualPendingIds};
 `)({getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)});
 assert.equal(h.releaseMissingManualIds([a,b],[a,a,other]),1);
 assert.deepEqual([...h.manualPendingIds],[b,other]);
 assert.throws(()=>h.releaseMissingManualIds([b],null),/响应异常/);
 assert.deepEqual([...h.manualPendingIds],[b,other]);
});

test('new account revision starts a fresh inbox read and old flight cannot clear it',async()=>{
 const requests=[],controls={'customer-search':{value:''},'category-filter':{value:''},'level-filter':{value:''},'unread-only':{checked:false},'pending-only':{checked:false},'customer-sort':{value:''},'search-messages':{checked:false}};
 const code=extract('function inboxQuery(){','async function loadConversation(older=false){');
 const h=new Function('requests','controls','deferred',`
  let account='A',revision=0,selectedCustomer='',page=1,scheduled=0;
  const snapshot=()=>({account,revision}),isCurrent=s=>s.account===account&&s.revision===revision;
  const $=id=>{if(!Object.hasOwn(controls,id))throw Error('Stale read rendered '+id);return controls[id];};
  const api=(name,data,query,scope)=>{const d=deferred();requests.push({...d,scope});return d.promise;};
  const scheduleRefresh=()=>scheduled++;
  ${code}
  return {loadInbox,select:id=>{account=id;revision++;},flight:()=>inboxFlight?.scope,scheduled:()=>scheduled};
 `)(requests,controls,deferred);
 const a=h.loadInbox();assert.equal(h.loadInbox(),a);assert.equal(requests.length,1);
 h.select('B');const b=h.loadInbox();assert.equal(requests.length,2);assert.equal(requests[1].scope,'B');
 requests[0].resolve({});await a;assert.deepEqual(h.flight(),{account:'B',revision:1});assert.equal(h.scheduled(),0);
 h.select('B');const c=h.loadInbox();assert.equal(requests.length,3);
 requests[1].resolve({});await b;assert.deepEqual(h.flight(),{account:'B',revision:2});
 controls['customer-search'].value='changed';requests[2].resolve({});await c;
 assert.equal(h.flight(),undefined);assert.equal(h.scheduled(),1);
});

test('chat history patches only changed bubbles and drops rows from previous conversations',()=>{
 const code=extract('function patchChatHistory(history,scope,items,render){','async function loadConversation(older=false){');
 const patch=new Function(code+';return patchChatHistory;')();
 const children=[],history={replaceChildren(){children.splice(0);},get firstElementChild(){return children[0]||null;},insertBefore(node,cursor){node.remove();const i=cursor===null?children.length:children.indexOf(cursor);children.splice(i,0,node);}};
 let renders=0;
 const render=item=>({text:item.text,get nextElementSibling(){return children[children.indexOf(this)+1]||null;},remove(){const i=children.indexOf(this);if(i>=0)children.splice(i,1);},sequence:++renders});
 const a={key:'in:1',text:'hello'},b={key:'auto:1',text:'sending'},c={key:'in:2',text:'price'};
 patch(history,'A',[a,b],render);const original=children[0];assert.equal(renders,2);
 patch(history,'A',[a,{...b,text:'sent'},c],render);assert.equal(renders,4);assert.equal(children[0],original);assert.deepEqual(children.map(n=>n.text),['hello','sent','price']);
 patch(history,'A',[c,a],render);assert.equal(renders,4);assert.deepEqual(children.map(n=>n.text),['price','hello']);
 patch(history,'B',[a],render);assert.equal(renders,5);assert.notEqual(children[0],original);
});

test('terminal uncertain send can be explicitly retried with a new ID while inflight requests remain idempotent',async()=>{
 const code=extract('const manualRequests=new Map()',"$('check-account').onclick");
 const calls=[],prompts=[],button={disabled:false},controls={'manual-text':{value:''},'manual-media':{value:'pdf'},'manual-form':{querySelector:()=>button},'manual-reconcile':{},error:{textContent:''}};
 let n=0,allow=false;
 const setup=new Function('controls','calls','prompts','random','approve',`
  let account='A',selectedCustomer='12345',accountRevision=1;
  const $=id=>controls[id],action=fn=>fn,messageState=s=>s,loadConversation=async()=>{};
  const sessionStorage={getItem:()=>null,setItem:()=>{}},confirm=message=>{prompts.push(message);return approve();},crypto={getRandomValues:random};
  const api=async(path,data,params,scope)=>{calls.push({scope,...data});return {state:calls.length===1?'uncertain':'sent'};};
  ${code}
  return {send:controls['manual-form'].onsubmit,manualPendingIds};
 `);
 const h=setup(controls,calls,prompts,a=>a.fill(++n),()=>allow);
 await h.send();assert.equal(calls.length,1);assert.equal(controls['manual-media'].value,'pdf');
 await h.send();assert.equal(calls.length,1);assert.equal(prompts.length,1);assert.equal(button.disabled,false);
 allow=true;await h.send();assert.equal(calls.length,2);assert.notEqual(calls[0].id,calls[1].id);assert.equal(calls[1].mediaId,'pdf');assert.equal(controls['manual-media'].value,'');assert.equal(h.manualPendingIds.size,0);
});

test('account search is case-insensitive and keeps active accounts ahead of archived accounts without mutating the original list',()=>{
 const code=extract('function visibleManagedAccounts(items,query){','function renderAccountChoices(){');
 const visible=new Function(code+';return visibleManagedAccounts;')();
 const items=[{label:'Sales EU',archived:true},{label:'Sales Asia',archived:false},{label:'海外销售',archived:false},{label:'sales US',archived:true}];
 assert.deepEqual(visible(items,' SALES ').map(x=>x.label),['Sales Asia','Sales EU','sales US']);
 assert.deepEqual(visible(items,'海外').map(x=>x.label),['海外销售']);
 assert.deepEqual(visible(items,'not found'),[]);
 assert.deepEqual(visible(items,'').map(x=>x.label),['Sales Asia','海外销售','Sales EU','sales US']);
 assert.equal(items[0].label,'Sales EU');
});

test('online speech presets preserve same-provider draft keys and clear keys on service changes',()=>{
 const fn=new Function(extract('function speechPreset(', 'function chooseSpeechPreset(')+';return speechPreset;')();
 const custom='https://speech.example/v1/audio/transcriptions',sf='https://api.siliconflow.cn/v1/audio/transcriptions';
 assert.deepEqual(fn(custom,custom,'whisper-test'),{url:custom,model:'whisper-test',clearDraftKey:false});
 assert.deepEqual(fn(custom,sf,'FunAudioLLM/SenseVoiceSmall'),{url:sf,model:'FunAudioLLM/SenseVoiceSmall',clearDraftKey:true});
 assert.equal(fn('',custom,'whisper-test').clearDraftKey,true);
});


test('receipt-only updates retain the outgoing bubble and embedded media node',()=>{
 const code=extract('function patchChatHistory(history,scope,items,render){','async function loadConversation(older=false){');
 const patch=new Function('const beijingTime=()=>"12:00",messageState=s=>s;'+code+';return patchChatHistory;')();
 const children=[],history={replaceChildren(){children.splice(0);},get firstElementChild(){return children[0]||null;},insertBefore(node,cursor){node.remove();const i=cursor===null?children.length:children.indexOf(cursor);children.splice(i,0,node);}};let renders=0,read=false;
 const status={textContent:'sent',classList:{toggle:(name,value)=>{read=value;}}};const render=()=>({querySelector:()=>status,get nextElementSibling(){return children[children.indexOf(this)+1]||null;},remove(){const i=children.indexOf(this);if(i>=0)children.splice(i,1);},sequence:++renders});
 const item={key:'manual:one',kind:'outgoing',text:'',state:'device_sent',attachment:'media',time:1,receipt_level:0};
 patch(history,'A',[item],render);const original=children[0];patch(history,'A',[{...item,receipt_level:1}],render);assert.match(status.textContent,/已送达/);patch(history,'A',[{...item,receipt_level:2}],render);assert.match(status.textContent,/对方已读/);assert.equal(read,true);assert.equal(renders,1);assert.equal(children[0],original);patch(history,'B',[item],render);assert.equal(renders,2);
});


test('jump-to-latest control only appears when viewing older conversation history',()=>{
 const code=extract('function updateChatJump(history){','let searchTimer;');const control={hidden:true};const loadConversation={historyState:{index:0,q:''}};const update=new Function('$','loadConversation',code+';return updateChatJump;')(()=>control,loadConversation);
 update({scrollHeight:1000,scrollTop:100,clientHeight:300});assert.equal(control.hidden,false);
 update({scrollHeight:1000,scrollTop:650,clientHeight:300});assert.equal(control.hidden,true);
 loadConversation.historyState.index=1;update({scrollHeight:1000,scrollTop:650,clientHeight:300});assert.equal(control.hidden,false);
 loadConversation.historyState={index:0,q:'test'};update({scrollHeight:1000,scrollTop:650,clientHeight:300});assert.equal(control.hidden,false);
});

test('speech provider detection recognizes presets and leaves legacy services intact',()=>{
 const code=extract("const cloudflareSpeechModel=","function updateSpeechProviderState(){");
 const {speechProvider,cloudflareSpeechEndpoint,cloudflareSpeechModel,siliconflowSpeechURL,siliconflowSpeechModel}=new Function(code+';return {speechProvider,cloudflareSpeechEndpoint,cloudflareSpeechModel,siliconflowSpeechURL,siliconflowSpeechModel};')();
 const endpoint=cloudflareSpeechEndpoint('a'.repeat(32));
 assert.equal(speechProvider(endpoint,cloudflareSpeechModel),'cloudflare');
 assert.equal(speechProvider('',cloudflareSpeechModel),'cloudflare');
 assert.equal(speechProvider(siliconflowSpeechURL,siliconflowSpeechModel),'siliconflow');
 assert.equal(speechProvider(siliconflowSpeechURL,'custom-model'),'legacy');
 assert.equal(speechProvider('https://other.example/v1/audio/transcriptions','whisper-custom'),'legacy');
 assert.equal(speechProvider('',''),'');
 assert.equal(cloudflareSpeechEndpoint('bad'),'');
});

test('PDF inline rendering requires both PDF mime and file signature',async()=>{
 const isPDF=new Function(extract('async function isPreviewPDF(blob){','async function previewFile(url,name){')+';return isPreviewPDF;')();
 assert.equal(await isPDF(new Blob(['%PDF-1.7\nsample'],{type:'application/pdf'})),true);
 assert.equal(await isPDF(new Blob(['<html>invalid</html>'],{type:'application/pdf'})),false);
 assert.equal(await isPDF(new Blob(['%PDF-1.7'],{type:'text/html'})),false);
});
test('avatar retry backoff continues after transient failures without rapid retries',()=>{
 const delay=new Function(extract('function avatarRetryDelay(attempts){','function avatarElement(customer,scope){')+';return avatarRetryDelay;')();
 assert.equal(delay(1),60000);assert.equal(delay(2),330000);assert.equal(delay(3),900000);assert.equal(delay(20),900000);
});

test('notification deep link removes the fragment before exchanging its capability',async()=>{
 const code=extract('let pendingCode=null;','action(async()=>{try{');
 const events=[],location={hash:'#chat='+'a'.repeat(64),pathname:'/',search:''},history={replaceState:()=>events.push('clear')};
 const globalApi=async(name,body)=>{events.push(name);assert.equal(body.token,'a'.repeat(64));return {ok:true,account:'a',phone:'123456789'};};
 const {consume,pendingLink}=new Function('location','history','globalApi',code+';return {consume:consumeNotificationLink,pendingLink};')(location,history,globalApi);
 assert.equal(await consume(),null);assert.deepEqual(events,['clear']);assert.equal(pendingLink().token,'a'.repeat(64));
 location.hash='#chat=bad';assert.equal(await consume(),null);
});

test('localized quick suggestions use configured text, respect advertising, and never insert unresolved placeholders',()=>{
 const code=extract('function localizedQuickSuggestions(rules,customer){','function refreshQuickOptions(){');
 const suggest=new Function(code+';return localizedQuickSuggestions;')();
 const rules=[{intent:'Purchase',receptionMode:'quick',enabled:true,reply:'English',completion:'English ad',locales:{bn:{reply:'বাংলা',completion:'বাংলা বিজ্ঞাপন'},zh:{reply:'{{name}} 您好'}}}];
 assert.deepEqual(suggest(rules,{intent:'Purchase',language:'bn',source:'ad'}).map(x=>x.body),['বাংলা','বাংলা বিজ্ঞাপন']);
 assert.deepEqual(suggest(rules,{intent:'Purchase',language:'bn',source:'unknown'}).map(x=>x.body),['বাংলা']);
 assert.equal(suggest(rules,{intent:'Purchase',language:'ne'}).length,0);
 assert.equal(suggest(rules,{intent:'Purchase',language:'zh'}).length,0);
 assert.equal(suggest(rules,{intent:'Purchase',language:'en',opted_out:1}).length,0);
 assert.equal(suggest([...rules,...rules],{intent:'Purchase',language:'en'}).length,0);
});


test('background conversation refresh coalesces while a user read is pending and never schedules stale customer work',async()=>{
 const requests=[],code=extract('function conversationDecision(raw,state){','let searchTimer;');
 const setup=new Function('requests','deferred',`
  let account='A',accountRevision=1,selectedCustomer='12345',conversationRequest=0,scheduled=0;
  const manualPendingIds=new Set(),scheduleRefresh=()=>scheduled++;
  const api=(name,data,query,scope)=>{const d=deferred();requests.push({...d,query,scope});return d.promise;};
  const $=()=>{throw Error('unexpected render');};
  ${code}
  return {loadConversation,invalidate:()=>conversationRequest++,switchCustomer:()=>{selectedCustomer='67890';conversationRequest++;},scheduled:()=>scheduled};
 `);
 const h=setup(requests,deferred);
 const a=h.loadConversation();await h.loadConversation('refresh');await h.loadConversation('refresh');assert.equal(requests.length,1);
 requests[0].resolve({});await assert.rejects(a,/unexpected render/);assert.equal(h.scheduled(),1);
 const b=h.loadConversation();await h.loadConversation('refresh');h.switchCustomer();
 const c=h.loadConversation();await h.loadConversation('refresh');assert.equal(requests.length,3);
 requests[1].resolve({});await b;assert.equal(h.scheduled(),1);
 h.invalidate();requests[2].resolve({});await c;assert.equal(h.scheduled(),1);
});

test('rules synchronization preserves drafts, ignores stale account reads, and only discards after explicit confirmation',async()=>{
 const code=extract("let rulesVersion=''", "$('rule-sync').onclick=");
 const make=new Function('code',`
  let account='A',revision=1,rules=[{id:'old'}],dirty=false,ruleWritePending=false,loadingAccount=false,accountLoadFailed=false,expandedStep=null,allowed=false,renders=0;
  const qs=new Map(),reads=[];
  const $=id=>{if(!qs.has(id))qs.set(id,{textContent:'',hidden:false,open:false,classList:{toggle(){}}});return qs.get(id);};
  const accountChoices=[{phone:'A',label:'Alpha'},{phone:'B',label:'Beta'}],beijingTime=()=>'',render=()=>renders++;
  const snapshot=()=>({account,revision}),isCurrent=s=>s.account===account&&s.revision===revision,confirm=()=>allowed;
  const api=(name,data,query,scope)=>new Promise(resolve=>reads.push({scope,query,resolve}));
  return eval(code+';({refreshRules,rememberRuleVersion,reads,$,draft:r=>{dirty=true;rules=r;},setAccount:id=>{account=id;revision++;},allow:()=>{allowed=true;},get:()=>({dirty,rules,renders,ruleConflict})})');
 `);
 const s=make(code);s.rememberRuleVersion('v1');
 let first=s.refreshRules();s.reads.shift().resolve({version:'v2',rules:[{id:'new'}]});await first;
 assert.deepEqual(s.get().rules,[{id:'new'}]);assert.equal(s.$('rule-scope').textContent,'Alpha');
 s.draft([{id:'draft'}]);let pending=s.refreshRules();s.reads.shift().resolve({version:'v3',rules:[{id:'remote'}]});await pending;
 assert.equal(s.get().ruleConflict,true);assert.equal(s.$('save').disabled,true);assert.deepEqual(s.get().rules,[{id:'draft'}]);
 await s.refreshRules(true);assert.equal(s.reads.length,0);
 s.allow();pending=s.refreshRules(true);const reader=s.reads.shift();assert.equal(reader.query.version,'');
 s.draft([{id:'later-draft'}]);reader.resolve({version:'v3',rules:[{id:'remote'}]});await assert.rejects(pending,/保留/);
 pending=s.refreshRules(true);s.reads.shift().resolve({version:'v3',rules:[{id:'remote'}]});await pending;
 assert.deepEqual(s.get().rules,[{id:'remote'}]);assert.equal(s.get().dirty,false);
 pending=s.refreshRules();const late=s.reads.shift();s.setAccount('B');s.rememberRuleVersion('v4');late.resolve({version:'v3-other',rules:[{id:'wrong-account'}]});await pending;
 assert.deepEqual(s.get().rules,[{id:'remote'}]);assert.equal(s.$('rule-scope').textContent,'Beta');
});

test('notification route survives login and exchanges the original code only when signed in',async()=>{
 const code=extract('function pendingNotificationTarget(){','action(async()=>{try{');
 const token='a'.repeat(64),target='v1.'+'b'.repeat(56);
 const boot=new Function('code',`
  let signedIn=false,account='wrong',selectedCustomer='',accountLoadFailed=false;
  const accountChoices=[{phone:'target-account',archived:false}],calls=[],location={hash:'#chat='+${JSON.stringify(token)}+'&target='+${JSON.stringify(target)},pathname:'/',search:''};
  const history={replaceState:(_,unused,path)=>{location.hash=path.includes('#')?path.slice(path.indexOf('#')):'';calls.push(['hash',location.hash]);}};
  const $=id=>id==='dashboard'?{hidden:!signedIn}:{inert:false};
  const globalApi=async(name,body)=>{calls.push([name,body]);if(name==='auth')return {authenticated:signedIn};if(name==='notification-login'&&signedIn)return {ok:true,account:'target-account',phone:'customer-id'};};
  const choose=async id=>{account=id;calls.push(['choose',id]);};
  const tab=id=>calls.push(['tab',id]);
  const openConversation=async id=>{selectedCustomer=id;calls.push(['open',id]);};
  return eval(code+';({consumeNotificationLink,openNotificationConversation,calls,location,signIn:()=>{signedIn=true;}})');
 `);
 const manual=boot(code);
 assert.equal(await manual.consumeNotificationLink(),null);
 assert.equal(manual.location.hash,'#target='+target);
 assert.equal(await manual.openNotificationConversation(),false);
 manual.signIn();
 assert.equal(await manual.openNotificationConversation(),true);
 assert.deepEqual(manual.calls.slice(-5),[['notification-login',{token,target}],['choose','target-account'],['tab','inbox'],['open','customer-id'],['hash','']]);
 const short=boot(code),compact='A'.repeat(43);
 short.location.hash='#c='+compact+'.'+target;
 assert.equal(await short.consumeNotificationLink(),null);
 assert.equal(short.location.hash,'#target='+target);
 assert.equal(short.calls.some(([name])=>name==='notification-login'),false);
 short.signIn();assert.equal(await short.openNotificationConversation(),true);
 assert.deepEqual(short.calls.find(([name])=>name==='notification-login'),['notification-login',{token:compact,target}]);
 const already=boot(code);already.signIn();
 await already.consumeNotificationLink();
 assert.equal(await already.openNotificationConversation(),true);
 assert.equal(already.calls.some(([name])=>name==='notification-login'),true);
 assert.equal(already.calls.some(([name,arg])=>name==='open'&&arg==='customer-id'),true);
});
