'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createNative,parse,jid}=require('../src/native.cjs');
test('skip only the empty album container, never captions, media or unrelated unknown updates',()=>{
 const row=message=>parse({key:{fromMe:false,id:'album',remoteJid:'123456789@s.whatsapp.net'},messageTimestamp:1800000000,message},{});
 const albumMessage={expectedImageCount:3};
 assert.equal(row({albumMessage}),null);
 assert.equal(row({ephemeralMessage:{message:{albumMessage}}}),null);
 assert.equal(row({albumMessage,conversation:'A note'}).text,'A note');
 assert.equal(row({albumMessage,imageMessage:{caption:'label'}}).attachment.caption,'label');
 assert.equal(row({locationMessage:{}}).id,'album');
});
test('native socket lifecycle and direct inbound messages',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-native-')),rows=[],calls=[],ev=new EventEmitter();
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,end(){},user:{id:'1'},sendMessage:async(to,payload)=>{calls.push({to,payload});return {key:{id:'out'}};},logout:async()=>{}}),qr:async()=>Buffer.from('qr'),DisconnectReason:{loggedOut:401}};
 const engine=createNative({root,load:async()=>lib,onMessage:(id,m)=>rows.push(...m)});
 try{await engine.action('12345','start');ev.emit('connection.update',{qr:'pair'});assert.equal((await engine.qr('12345')).toString(),'qr');ev.emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').ok,true);
 ev.emit('messages.upsert',{type:'notify',messages:[{key:{id:'a',fromMe:false,remoteJid:'123456789@s.whatsapp.net'},messageTimestamp:1800000000,message:{conversation:'hi'}}]});assert.equal(rows[0].from,'123456789');
 assert.equal((await engine.send('12345','lid:123456789','hi')).id,'out');assert.equal(calls[0].to,'123456789@lid');engine.stop('12345');assert.equal(engine.status('12345').state,'STOPPED');ev.emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').state,'STOPPED');
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('reconnect waits for inflight send, ignores old socket events and clears its timer',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-reconnect-')),sockets=[],timers=new Map();
 let seq=0,resolveSend;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();sockets.push(ev);return {ev,end(){},sendMessage:()=>new Promise(r=>{resolveSend=r;})};}};
 const engine=createNative({root,load:async()=>lib,onMessage:()=>{},schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 const tick=()=>new Promise(r=>setImmediate(r)),runTimer=()=>{const [id,task]=timers.entries().next().value;timers.delete(id);task.fn();return task.delay;};
 try{
  await engine.start('12345');const first=sockets[0];first.emit('connection.update',{connection:'open'});
  const sending=engine.send('12345','123456789','hi');first.emit('connection.update',{connection:'close'});assert.equal(engine.status('12345').state,'RECONNECTING');
  first.emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').state,'RECONNECTING');
  assert.equal(runTimer(),2000);assert.equal(timers.size,1);assert.equal(sockets.length,1);
  resolveSend({key:{id:'out'}});await sending;assert.equal(runTimer(),250);await tick();
  assert.equal(sockets.length,2);assert.equal(timers.size,1);sockets[1].emit('connection.update',{connection:'open'});assert.equal(timers.size,0);assert.equal(engine.status('12345').state,'WORKING');
  engine.stop('12345');assert.equal(engine.canConfigure('12345'),true);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('reconnect retries transient initialization failure with bounded long-outage backoff',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-reconnect-failure-')),sockets=[],timers=new Map();
 let seq=0,fail=false,loads=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();sockets.push(ev);return {ev,end(){}};}};
 const engine=createNative({root,load:async()=>{loads++;if(fail)throw Error('temporary load failure');return lib;},onMessage:()=>{},schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 const runTimer=async delay=>{assert.equal(timers.size,1);const [id,task]=timers.entries().next().value;timers.delete(id);assert.equal(task.delay,delay);task.fn();await new Promise(r=>setImmediate(r));};
 try{
  await engine.start('12345');sockets[0].emit('connection.update',{connection:'open'});fail=true;
  sockets[0].emit('connection.update',{connection:'close'});
  await runTimer(2000);assert.equal(engine.status('12345').state,'RECONNECTING');
  fail=false;await runTimer(4000);assert.equal(sockets.length,2);
  sockets[1].emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').state,'WORKING');
  fail=true;sockets[1].emit('connection.update',{connection:'close'});
  for(const delay of [2000,4000,8000,16000,32000,64000,120000,120000])await runTimer(delay);
  assert.equal(engine.status('12345').state,'RECONNECTING');assert.equal(timers.size,1);assert.equal(loads,11);
  fail=false;await runTimer(120000);sockets.at(-1).emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').state,'WORKING');assert.equal(engine.status('12345').nextRetryAt,0);assert.equal(timers.size,0);engine.stop('12345');assert.equal(engine.canConfigure('12345'),true);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('native resolves cached LID numbers on reconnect and incoming messages without replacing routing ID',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-lid-')),ev=new EventEmitter(),rows=[],mapped=[];
 const store={getPNForLID:async id=>id==='123456789@lid'?'60123456789@s.whatsapp.net':null};
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,end(){},signalRepository:{lidMapping:store}})};
 const engine=createNative({root,load:async()=>lib,onMessage:(_id,m)=>rows.push(...m),unknownPhones:()=>['lid:123456789'],onPhoneMapping:(...args)=>mapped.push(args)});
 try{
  await engine.start('12345');ev.emit('connection.update',{connection:'open'});await new Promise(r=>setImmediate(r));
  assert.deepEqual(mapped[0],['12345','lid:123456789','60123456789']);
  ev.emit('messages.upsert',{type:'notify',messages:[{key:{id:'a',fromMe:false,remoteJid:'123456789@lid'},messageTimestamp:1800000000,message:{conversation:'hi'}}]});await new Promise(r=>setImmediate(r));assert.equal(rows[0].from,'lid:123456789');
  ev.emit('lid-mapping.update',{lid:'987654321@lid',pn:'919876543210@s.whatsapp.net'});
  assert.deepEqual(mapped.at(-1),['12345','lid:987654321','919876543210']);const before=mapped.length;engine.stop('12345');ev.emit('lid-mapping.update',{lid:'987654321@lid',pn:'919876543210@s.whatsapp.net'});assert.equal(mapped.length,before);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('persisted native session recovers after initial network failure, manual start still reports errors',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-startup-recovery-')),timers=new Map(),sockets=[];
 let seq=0,fail=true,clock=1800000000000;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();sockets.push(ev);return {ev,end(){}};}};
 const engine=createNative({root,load:async()=>{if(fail)throw Error('network unavailable');return lib;},onMessage:()=>{},now:()=>clock,schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 try{
  await assert.rejects(engine.start('12345'),/network unavailable/);
  assert.equal(engine.status('12345').state,'RECONNECTING');assert.equal(engine.status('12345').nextRetryAt,clock+2000);
  const [id,t]=timers.entries().next().value;timers.delete(id);clock+=t.delay;fail=false;t.fn();await new Promise(r=>setImmediate(r));
  assert.equal(sockets.length,1);sockets[0].emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').ok,true);assert.equal(engine.status('12345').nextRetryAt,0);
  fail=true;await assert.rejects(engine.action('67890','start'),/network unavailable/);assert.equal(engine.status('67890').state,'FAILED');assert.equal(timers.size,0);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('terminal disconnect reasons do not create reconnect loops',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-terminal-')),timers=new Map(),sockets=[];
 let seq=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();sockets.push(ev);return {ev,end(){}};}};
 const engine=createNative({root,load:async()=>lib,onMessage:()=>{},schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 try{
  for(const [code,state] of [[401,'LOGGED_OUT'],[440,'CONNECTION_REPLACED'],[403,'ACCESS_DENIED'],[411,'AUTH_REQUIRED'],[500,'AUTH_REQUIRED']]){
   await engine.action('12345','start');sockets.at(-1).emit('connection.update',{connection:'open'});sockets.at(-1).emit('connection.update',{connection:'close',lastDisconnect:{error:{output:{statusCode:code}}}});
   assert.equal(engine.status('12345').state,state);assert.equal(engine.status('12345').nextRetryAt,0);assert.equal(timers.size,0);assert.equal(engine.canConfigure('12345'),true);
  }
  await engine.action('12345','start');sockets.at(-1).emit('connection.update',{connection:'close',lastDisconnect:{error:{output:{statusCode:408}}}});assert.equal(timers.size,1);engine.stop('12345');assert.equal(timers.size,0);assert.equal(engine.status('12345').nextRetryAt,0);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('deleted native accounts release timers and cannot be revived by stale socket events',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-native-forget-')),sockets=[],timers=new Map(),changes=[];
 let seq=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();sockets.push(ev);return {ev,end(){}};}};
 const engine=createNative({root,load:async()=>lib,onMessage:()=>{},onChange:id=>changes.push(id),schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 try{
  for(let n=0;n<100;n++){
   const id=String(10000+n);await engine.start(id);const socket=sockets.at(-1);
   socket.emit('connection.update',{connection:'close'});assert.equal(timers.size,1);
   const old=[...timers.values()][0];assert.equal(engine.forget(id),true);assert.equal(timers.size,0);
   socket.emit('connection.update',{connection:'open'});old.fn();
   assert.equal(engine.status(id).state,'STOPPED');assert.equal(timers.size,0);
  }
  const count=changes.length;engine.close();assert.equal(changes.length,count);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('cannot forget a native session while its work remains active',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-native-forget-busy-'));let release;
 const engine=createNative({root,load:()=>new Promise(r=>{release=r;}),onMessage:()=>{}});
 try{
  const pending=engine.start('12345');assert.equal(engine.forget('12345'),false);
  engine.stop('12345');release({});await pending;assert.equal(engine.forget('12345'),true);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('native handshake watchdog reconnects silent sockets but never interrupts QR pairing',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-native-handshake-')),sockets=[],timers=new Map();
 let seq=0,ended=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();sockets.push(ev);return {ev,end(){ended++;}};}};
 const engine=createNative({root,load:async()=>lib,onMessage:()=>{},schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 const fire=delay=>{assert.equal(timers.size,1);const [id,task]=timers.entries().next().value;assert.equal(task.delay,delay);timers.delete(id);task.fn();return task.fn;};
 try{
  await engine.start('12345');assert.equal(engine.status('12345').state,'STARTING');
  const old=fire(60000);assert.equal(ended,1);assert.equal(engine.status('12345').state,'RECONNECTING');
  fire(2000);await new Promise(r=>setImmediate(r));assert.equal(sockets.length,2);assert.equal(timers.size,1);
  old();sockets[0].emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').state,'STARTING');assert.equal(timers.size,1);
  sockets[1].emit('connection.update',{qr:'pair'});assert.equal(engine.status('12345').state,'SCAN_QR_CODE');assert.equal(timers.size,0);
  sockets[1].emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').state,'WORKING');assert.equal(timers.size,0);
  engine.stop('12345');await engine.start('12345');assert.equal(timers.size,1);
  engine.stop('12345');assert.equal(timers.size,0);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('network address change and offline recovery reconnect working sessions without direct fallback',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-network-change-')),timers=new Map(),sockets=[];
 let seq=0,clock=1800000000000,address='192.168.1.10',ended=0,transports=0,closedTransports=0,release;
 const networkInterfaces=()=>address?{en0:[{family:'IPv4',internal:false,address}]}:{};
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:options=>{const ev=new EventEmitter();sockets.push({ev,options});return {ev,end(){ended++;},sendMessage:()=>new Promise(r=>{release=r;})};}};
 const engine=createNative({root,load:async()=>lib,networkInterfaces,network:async()=>{transports++;return {agent:{proxy:true},dispatcher:{proxy:true},close(){closedTransports++;}};},onMessage:()=>{},now:()=>clock,schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 const fire=async delay=>{const [id,t]=timers.entries().next().value;timers.delete(id);assert.equal(t.delay,delay);clock+=delay;t.fn();await new Promise(r=>setImmediate(r));};
 try{
  await engine.start('12345');sockets[0].ev.emit('connection.update',{connection:'open'});
  engine.checkNetwork();assert.equal(ended,0);
  const sending=engine.send('12345','123456789','hello');address='192.168.1.11';engine.checkNetwork();assert.equal(ended,0);
  assert.equal(engine.status('12345').ok,false);assert.equal(engine.receptionReady('12345'),false);
  await assert.rejects(engine.send('12345','123456789','must not enter stale socket'),/未连接/);
  engine.checkNetwork();assert.equal(ended,0);
  release({key:{id:'out'}});assert.equal((await sending).ok,true);engine.checkNetwork();
  assert.equal(engine.status('12345').state,'RECONNECTING');assert.equal(ended,1);assert.equal(closedTransports,1);
  await fire(1000);assert.equal(transports,2);assert.equal(sockets[1].options.agent.proxy,true);sockets[1].ev.emit('connection.update',{connection:'open'});
  address='';engine.checkNetwork();assert.equal(engine.status('12345').ok,false);assert.equal(engine.status('12345').state,'RECONNECTING');await assert.rejects(engine.send('12345','123456789','offline'),/未连接/);
  address='169.254.20.10';engine.checkNetwork();assert.equal(engine.status('12345').ok,false);assert.equal(ended,1);
  address='192.168.1.11';engine.checkNetwork();assert.equal(engine.status('12345').state,'RECONNECTING');await fire(1000);sockets[2].ev.emit('connection.update',{connection:'open'});
  engine.checkNetwork();assert.equal(timers.size,0);engine.stop('12345');address='192.168.1.12';engine.checkNetwork();assert.equal(timers.size,0);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('network recovery shortens backoff but never restarts terminal or pairing states',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-network-backoff-')),timers=new Map(),sockets=[];
 let seq=0,address='10.0.0.1',clock=1800000000000;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();sockets.push(ev);return {ev,end(){}};}};
 const engine=createNative({root,load:async()=>lib,onMessage:()=>{},networkInterfaces:()=>({eth:[{family:4,address,internal:false}]}),now:()=>clock,schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 try{
  await engine.start('12345');sockets[0].emit('connection.update',{connection:'close'});assert.equal(engine.status('12345').nextRetryAt,clock+2000);
  address='10.0.0.2';engine.checkNetwork();assert.equal(engine.status('12345').nextRetryAt,clock+1000);assert.equal(timers.size,1);
  engine.stop('12345');await engine.start('12345');sockets[1].emit('connection.update',{qr:'pair'});
  address='10.0.0.3';engine.checkNetwork();assert.equal(engine.status('12345').state,'SCAN_QR_CODE');assert.equal(timers.size,0);
  sockets[1].emit('connection.update',{connection:'close',lastDisconnect:{error:{output:{statusCode:401}}}});
  address='10.0.0.4';engine.checkNetwork();assert.equal(engine.status('12345').state,'LOGGED_OUT');assert.equal(timers.size,0);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('native history and append events import inbound rows separately from live notifications',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-history-')),ev=new EventEmitter(),rows=[];let options;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:o=>{options=o;return {ev,end(){}};}};
 const engine=createNative({root,load:async()=>lib,onMessage:(_id,m)=>rows.push(...m)});
 const msg=id=>({key:{id,fromMe:false,remoteJid:'123456789@s.whatsapp.net'},messageTimestamp:1800000000,message:{conversation:'hello'}});
 try{await engine.start('12345');assert.equal(options.syncFullHistory,true);
 ev.emit('messaging-history.set',{messages:[msg('old')]});ev.emit('messages.upsert',{type:'append',messages:[msg('append')]});ev.emit('messages.upsert',{type:'notify',messages:[msg('new')]});
 assert.deepEqual(rows.map(r=>[r.id,!!r.history]),[['old',true],['append',true],['new',false]]);
 engine.stop('12345');ev.emit('messaging-history.set',{messages:[msg('stale')]});assert.equal(rows.length,3);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('linked-device sends are collected while reserved local send IDs never trigger takeover',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-device-')),ev=new EventEmitter(),rows=[],reads=[],clock=1800000000000;
 const msg=(id,fromMe=true)=>({key:{id,fromMe,remoteJid:'123456789@s.whatsapp.net'},messageTimestamp:clock/1000,message:{conversation:'hello'}});
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),generateMessageIDV2:()=> 'local-id',default:()=>({ev,end(){},sendMessage:async(_to,_payload,opts)=>{ev.emit('messages.upsert',{type:'append',messages:[msg(opts.messageId)]});return {key:{id:opts.messageId}};}})};
 const engine=createNative({root,load:async()=>lib,now:()=>clock,onMessage:(_id,m)=>rows.push(...m),onRead:(...args)=>reads.push(args)});
 try{await engine.start('12345');ev.emit('connection.update',{connection:'open'});await engine.send('12345','123456789','hello');assert.equal(rows.length,0);
 ev.emit('messages.upsert',{type:'append',messages:[msg('phone')]});ev.emit('messaging-history.set',{messages:[msg('old')]});assert.deepEqual(rows.map(r=>[r.id,r.outgoing,r.history]),[['phone',true,false],['old',true,true]]);
 ev.emit('messages.update',[{key:msg('in',false).key,update:{status:4}},{key:msg('out').key,update:{status:4}}]);assert.deepEqual(reads,[['12345','123456789',['in']]]);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('desktop read forwards only explicit inbound message keys to the active native session',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-read-')),ev=new EventEmitter(),reads=[];
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,end(){},readMessages:async keys=>reads.push(keys)})};
 const engine=createNative({root,load:async()=>lib,onMessage:()=>{}});
 try{await engine.start('12345');ev.emit('connection.update',{connection:'open'});assert.equal(await engine.read('12345','123456789',['a','a','b']),true);assert.deepEqual(reads[0],[{remoteJid:'123456789@s.whatsapp.net',id:'a',fromMe:false},{remoteJid:'123456789@s.whatsapp.net',id:'b',fromMe:false}]);engine.stop('12345');assert.equal(await engine.read('12345','123456789',['c']),false);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('native history diagnostics report batches without claiming complete phone history',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-history-status-')),ev=new EventEmitter(),rows=[],clock=1800000000000;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,end(){}})};
 const engine=createNative({root,load:async()=>lib,now:()=>clock,onMessage:(_id,m)=>rows.push(...m)});
 try{await engine.start('12345');ev.emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').historySync.batches,0);
 ev.emit('messaging-history.set',{messages:[{key:{id:'a',fromMe:false,remoteJid:'123456789@s.whatsapp.net'},messageTimestamp:clock/1000,message:{conversation:'hello'}}],isLatest:false});
 ev.emit('messaging-history.set',{messages:[],isLatest:true});assert.deepEqual(engine.status('12345').historySync,{batches:2,received:1,lastAt:clock,latest:true,waiting:false});
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('reconnect holds automatic reception briefly for history but leaves manual transport ready',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-history-grace-')),ev=new EventEmitter(),timers=new Map(),rows=[];let seq=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,end(){}})};
 const engine=createNative({root,load:async()=>lib,historyGraceMs:5000,onMessage:(_id,batch)=>rows.push(batch.length),schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 try{await engine.start('12345');ev.emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').ok,true);assert.equal(engine.receptionReady('12345'),false);
 const messages=Array.from({length:405},(_,i)=>({key:{id:'m'+i,fromMe:false,remoteJid:'123456789@s.whatsapp.net'},messageTimestamp:1800000000,message:{conversation:'hello'}}));
 ev.emit('messaging-history.set',{messages,isLatest:true});assert.deepEqual(rows,[200,200,5]);assert.equal(engine.receptionReady('12345'),true);assert.equal(timers.size,0);
 engine.stop('12345');await engine.start('12345');ev.emit('connection.update',{connection:'open'});assert.equal(engine.receptionReady('12345'),false);
 const [id,task]=timers.entries().next().value;assert.equal(task.delay,5000);timers.delete(id);task.fn();assert.equal(engine.receptionReady('12345'),true);engine.stop('12345');assert.equal(timers.size,0);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('native PDF send passes document bytes and filename, and explicit rejection is not success',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-native-pdf-')),ev=new EventEmitter(),calls=[];let rejected=false;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,end(){},sendMessage:async(to,payload)=>{calls.push({to,payload});return {key:{id:'pdf-id'},status:rejected?0:1};}})};
 const engine=createNative({root,load:async()=>lib,onMessage:()=>{}});
 try{await engine.start('12345');ev.emit('connection.update',{connection:'open'});const data=Buffer.from('%PDF-1.4\ncatalogue'),asset={kind:'document',name:'Product Manual.pdf',mime:'application/pdf',data};
 assert.deepEqual(await engine.send('12345','123456789','Catalogue',asset),{ok:true,id:'pdf-id'});
 assert.equal(calls[0].payload.fileName,asset.name);assert.equal(calls[0].payload.mimetype,asset.mime);assert.deepEqual(calls[0].payload.document,data);assert.equal(calls[0].payload.caption,'Catalogue');
 rejected=true;assert.deepEqual(await engine.send('12345','123456789','Catalogue',asset),{ok:false,error:'平台拒绝发送附件',id:'pdf-id'});
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('native media sends use explicit MIME and upload timeout, classify pre-relay upload failures, and never auto-retry',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-media-diagnostics-')),ev=new EventEmitter(),calls=[];let failure='';
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,end(){},sendMessage:async(to,payload,options)=>{calls.push({to,payload,options});if(failure)throw Error(failure);return {key:{id:'sent'}};}})};
 const engine=createNative({root,load:async()=>lib,onMessage:()=>{}});
 try{
  await engine.start('12345');ev.emit('connection.update',{connection:'open'});
  const image={kind:'image',mime:'image/png',name:'test.png',data:Buffer.from('png')},pdf={kind:'document',mime:'application/pdf',name:'catalog.pdf',data:Buffer.from('%PDF-1.4')};
  assert.equal((await engine.send('12345','123456789','',image)).ok,true);assert.equal(calls[0].payload.mimetype,'image/png');assert.equal(calls[0].options.mediaUploadTimeoutMs,60000);
  failure='Media upload failed on all hosts';const r=await engine.send('12345','123456789','',pdf);assert.equal(r.ok,false);assert.match(r.error,/附件上传失败/);assert.equal(calls.length,2);
  failure='Connection closed';await assert.rejects(engine.send('12345','123456789','',pdf),/Connection closed/);assert.equal(calls.length,3);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('offline reconnect defers socket and proxy creation until a usable network returns',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-offline-guard-')),timers=new Map(),sockets=[];
 let seq=0,clock=1800000000000,address='10.0.0.1',transports=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:options=>{const ev=new EventEmitter();sockets.push({ev,options});return {ev,end(){}};}};
 const engine=createNative({root,load:async()=>lib,networkInterfaces:()=>address?{eth:[{family:4,address,internal:false}]}:{},network:async()=>{transports++;return {agent:{proxy:true},dispatcher:{proxy:true},close(){}};},onMessage:()=>{},now:()=>clock,schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 const fire=async delay=>{assert.equal(timers.size,1);const [id,t]=timers.entries().next().value;timers.delete(id);assert.equal(t.delay,delay);clock+=delay;t.fn();await new Promise(r=>setImmediate(r));};
 try{
  await engine.start('12345');sockets[0].ev.emit('connection.update',{connection:'open'});
  address='';sockets[0].ev.emit('connection.update',{connection:'close'});
  await fire(2000);assert.equal(sockets.length,1);assert.equal(transports,1);assert.equal(engine.status('12345').state,'RECONNECTING');
  await fire(5000);assert.equal(sockets.length,1);assert.equal(transports,1);
  address='10.0.0.2';engine.checkNetwork();await fire(1000);
  assert.equal(sockets.length,2);assert.equal(transports,2);assert.equal(sockets[1].options.agent.proxy,true);
  sockets[1].ev.emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').ok,true);
  address='';sockets[1].ev.emit('connection.update',{connection:'close'});await fire(2000);
  engine.stop('12345');address='10.0.0.3';engine.checkNetwork();assert.equal(timers.size,0);assert.equal(sockets.length,2);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});


test('outgoing delivery and read receipts exclude incoming, group, unrelated reader and stale sockets',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-receipts-')),ev=new EventEmitter(),receipts=[],reads=[];
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,end(){}})};
 const engine=createNative({root,load:async()=>lib,onMessage:()=>{},onRead:(...args)=>reads.push(args),onReceipt:(...args)=>receipts.push(args)});
 const key={id:'out',remoteJid:'123456789@s.whatsapp.net',fromMe:true};
 try{await engine.start('12345');ev.emit('connection.update',{connection:'open'});
 ev.emit('messages.update',[{key,update:{status:2}},{key,update:{status:3}},{key,update:{status:4}},{key:{...key,fromMe:false},update:{status:4}},{key:{...key,remoteJid:'123456@g.us'},update:{status:4}}]);
 ev.emit('message-receipt.update',[{key,receipt:{userJid:'987654321@s.whatsapp.net',readTimestamp:100}},{key,receipt:{userJid:key.remoteJid,readTimestamp:100}}]);
 assert.deepEqual(receipts,[['12345','123456789','out',1],['12345','123456789','out',2],['12345','123456789','out',2]]);assert.equal(reads.length,1);
 engine.stop('12345');ev.emit('messages.update',[{key,update:{status:4}}]);assert.equal(receipts.length,3);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});


test('avatar uses verified phone fallback for a LID and requests preview first',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-avatar-native-')),ev=new EventEmitter(),calls=[];
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,end(){},profilePictureUrl:async(address,kind)=>{calls.push([address,kind]);return address==='8801712345678@s.whatsapp.net'&&kind==='preview'?'https://pps.whatsapp.net/photo':undefined;}})};
 const engine=createNative({root,load:async()=>lib,onMessage:()=>{}});
 try{await engine.start('12345');ev.emit('connection.update',{connection:'open'});assert.equal(await engine.avatar('12345','lid:123456789','8801712345678'),'https://pps.whatsapp.net/photo');assert.deepEqual(calls,[['123456789@lid','preview'],['123456789@lid','image'],['8801712345678@s.whatsapp.net','preview']]);}finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('avatar lookup can fall back from phone number to verified LID',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-avatar-reverse-')),ev=new EventEmitter(),calls=[];
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,end(){},signalRepository:{lidMapping:{getLIDForPN:async pn=>pn==='8801712345678@s.whatsapp.net'?'123456789@lid':null}},profilePictureUrl:async(address,kind)=>{calls.push([address,kind]);return address==='123456789@lid'&&kind==='preview'?'https://pps.whatsapp.net/photo':undefined;}})};
 const engine=createNative({root,load:async()=>lib,onMessage:()=>{}});
 try{await engine.start('12345');ev.emit('connection.update',{connection:'open'});assert.equal(await engine.avatar('12345','8801712345678'),'https://pps.whatsapp.net/photo');assert.deepEqual(calls,[['8801712345678@s.whatsapp.net','preview'],['8801712345678@s.whatsapp.net','image'],['123456789@lid','preview']]);}finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('repeated simulated offline and address recovery cycles retain only one live connection and no orphan timers',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-network-cycle-')),timers=new Map(),sockets=[];
 let seq=0,clock=1800000000000,address='192.168.1.1',opened=0,ended=0,transportClosed=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();sockets.push(ev);opened++;return {ev,end(){ended++;}};}};
 const engine=createNative({root,load:async()=>lib,networkInterfaces:()=>address?{eth:[{family:4,address,internal:false}]}:{},network:async()=>({agent:{},dispatcher:{},close(){transportClosed++;}}),onMessage:()=>{},now:()=>clock,schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 try{
  await engine.start('12345');sockets.at(-1).emit('connection.update',{connection:'open'});
  for(let i=0;i<20;i++){
   address='';engine.checkNetwork();assert.equal(engine.status('12345').ok,false);
   address='192.168.1.'+(i+2);engine.checkNetwork();assert.equal(timers.size,1);
   const [id,t]=timers.entries().next().value;timers.delete(id);clock+=t.delay;t.fn();await new Promise(r=>setImmediate(r));
   sockets.at(-1).emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').ok,true);assert.equal(timers.size,0);
   assert.equal(opened-ended,1);assert.equal(transportClosed,ended);
  }
  engine.stop('12345');assert.equal(opened,ended);assert.equal(transportClosed,opened);assert.equal(timers.size,0);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});


test('cold offline start defers all initialization and resumes promptly with the configured proxy',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-cold-offline-')),timers=new Map(),sockets=[];
 let address='',clock=1800000000000,seq=0,loads=0,transports=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:options=>{const ev=new EventEmitter();sockets.push({ev,options});return {ev,end(){}};}};
 const engine=createNative({root,load:async()=>{loads++;return lib;},networkInterfaces:()=>address?{eth:[{family:4,address,internal:false}]}:{},network:async()=>{transports++;return {agent:{proxy:true},dispatcher:{},close(){}};},onMessage:()=>{},now:()=>clock,schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 const fire=async delay=>{assert.equal(timers.size,1);const [id,t]=timers.entries().next().value;timers.delete(id);assert.equal(t.delay,delay);clock+=delay;t.fn();await new Promise(r=>setImmediate(r));};
 try{
  await engine.action('12345','start');assert.equal(engine.status('12345').state,'RECONNECTING');assert.equal(loads,0);assert.equal(transports,0);
  await fire(5000);assert.equal(loads,0);assert.equal(transports,0);
  address='10.0.0.2';engine.checkNetwork();await fire(1000);assert.equal(loads,1);assert.equal(transports,1);
  sockets[0].ev.emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').ok,true);assert.equal(sockets[0].options.agent.proxy,true);
  assert.equal(timers.size,0);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('address change during async proxy initialization discards stale transport before socket creation',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-start-network-')),timers=new Map(),sockets=[];
 let address='10.0.0.1',seq=0,release,closed=0,attempt=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();sockets.push(ev);return {ev,end(){}};}};
 const engine=createNative({root,load:async()=>lib,networkInterfaces:()=>({eth:[{family:4,address,internal:false}]}),network:()=>{attempt++;const transport={agent:{},dispatcher:{},close(){closed++;}};return attempt===1?new Promise(r=>{release=()=>r(transport);}):transport;},onMessage:()=>{},schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 try{
  const starting=engine.start('12345');await new Promise(r=>setImmediate(r));assert.equal(typeof release,'function');
  address='10.0.0.2';engine.checkNetwork();release();await starting;
  assert.equal(sockets.length,0);assert.equal(closed,1);assert.equal(engine.status('12345').state,'RECONNECTING');
  const [id,t]=timers.entries().next().value;timers.delete(id);assert.equal(t.delay,1000);t.fn();await new Promise(r=>setImmediate(r));
  assert.equal(sockets.length,1);sockets[0].emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').ok,true);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('network change before socket open never marks a stale connection ready',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-stale-open-')),timers=new Map(),sockets=[];
 let address='10.0.0.1',seq=0,ended=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();sockets.push(ev);return {ev,end(){ended++;}};}};
 const engine=createNative({root,load:async()=>lib,networkInterfaces:()=>({eth:[{family:4,address,internal:false}]}),onMessage:()=>{},schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 try{
  await engine.start('12345');address='10.0.0.2';sockets[0].emit('connection.update',{connection:'open'});
  assert.equal(engine.status('12345').ok,false);assert.equal(engine.status('12345').state,'RECONNECTING');assert.equal(ended,1);
  assert.equal(timers.size,1);const [id,t]=timers.entries().next().value;timers.delete(id);assert.equal(t.delay,1000);t.fn();await new Promise(r=>setImmediate(r));
  sockets[1].emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').ok,true);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});


test('long monitor gap reconnects existing accounts on unchanged IP with staggered retries and leaves stopped or pairing sessions alone',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-wake-')),timers=new Map(),sockets=[];
 let clock=1800000000000,seq=0,ended=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();sockets.push(ev);return {ev,end(){ended++;}};}};
 const engine=createNative({root,load:async()=>lib,networkInterfaces:()=>({eth:[{family:4,address:'10.0.0.1',internal:false}]}),onMessage:()=>{},now:()=>clock,schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 try{
  await engine.start('12345');sockets[0].emit('connection.update',{connection:'open'});
  await engine.start('12346');sockets[1].emit('connection.update',{connection:'open'});
  await engine.start('12347');sockets[2].emit('connection.update',{qr:'pair'});
  await engine.start('12348');engine.stop('12348');
  engine.checkNetwork();clock+=30000;engine.checkNetwork();assert.equal(timers.size,0);
  clock+=3600000;engine.checkNetwork();
  assert.equal(ended,3);assert.equal(engine.status('12345').ok,false);assert.equal(engine.status('12346').ok,false);
  assert.equal(engine.status('12347').state,'SCAN_QR_CODE');assert.equal(engine.status('12348').state,'STOPPED');
  assert.deepEqual([...timers.values()].map(t=>t.delay),[1000,1250]);
  for(const [id,t] of [...timers]){timers.delete(id);clock+=t.delay;t.fn();await new Promise(r=>setImmediate(r));sockets.at(-1).emit('connection.update',{connection:'open'});}
  assert.equal(engine.status('12345').ok,true);assert.equal(engine.status('12346').ok,true);assert.equal(timers.size,0);
  engine.checkNetwork();assert.equal(timers.size,0);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('obsolete same-epoch retry callback cannot clear or duplicate the replacement timer',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-retry-owner-')),timers=new Map(),sockets=[];
 let clock=1800000000000,seq=0,address='10.0.0.1';
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();sockets.push(ev);return {ev,end(){}};}};
 const engine=createNative({root,load:async()=>lib,networkInterfaces:()=>({eth:[{family:4,address,internal:false}]}),onMessage:()=>{},now:()=>clock,schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 try{
  await engine.start('12345');sockets[0].emit('connection.update',{connection:'open'});sockets[0].emit('connection.update',{connection:'close'});
  const stale=[...timers.values()][0].fn;address='10.0.0.2';engine.checkNetwork();assert.equal(timers.size,1);
  stale();await new Promise(r=>setImmediate(r));assert.equal(sockets.length,1);assert.equal(timers.size,1);assert.equal(engine.status('12345').nextRetryAt,clock+1000);
  const [id,t]=timers.entries().next().value;timers.delete(id);t.fn();await new Promise(r=>setImmediate(r));assert.equal(sockets.length,2);sockets[1].emit('connection.update',{connection:'open'});assert.equal(timers.size,0);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});


test('three-account simulated 72-hour soak releases owned listeners, transports and timers on every reconnect',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-soak-')),timers=new Map(),sockets=[],ids=['12345','12346','12347'];
 let clock=1800000000000,seq=0,address='10.0.0.1',created=0,released=0,transports=0,closedTransports=0,rows=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{const ev=new EventEmitter();ev.on('connection.update',()=>{});const socket={ev,end(){released++;}};sockets.push(socket);created++;return socket;}};
 const engine=createNative({root,load:async()=>lib,networkInterfaces:()=>address?{eth:[{family:4,address,internal:false}]}:{},network:async()=>{transports++;return {agent:{},dispatcher:{},close(){closedTransports++;}};},onMessage:(_id,batch)=>{rows+=batch.length;},now:()=>clock,schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 try{
  for(const id of ids){await engine.start(id);sockets.at(-1).ev.emit('connection.update',{connection:'open'});}
  for(let hour=0;hour<72;hour++){
   const old=sockets.slice(-3);clock+=3600000;address='';engine.checkNetwork();
   for(const id of ids)assert.equal(engine.status(id).ok,false);
   address='10.0.0.'+(hour+2);engine.checkNetwork();assert.equal(timers.size,3);
   for(const [key,t] of [...timers]){timers.delete(key);clock+=t.delay;t.fn();await new Promise(r=>setImmediate(r));sockets.at(-1).ev.emit('connection.update',{connection:'open'});}
   for(const id of ids)assert.equal(engine.status(id).ok,true);
   assert.equal(timers.size,0);assert.equal(created-released,3);assert.equal(transports-closedTransports,3);
   for(const socket of old){
    assert.deepEqual(socket.ev.eventNames(),['connection.update']);assert.equal(socket.ev.listenerCount('connection.update'),1);
    socket.ev.emit('messages.upsert',{type:'notify',messages:[{key:{id:'stale',fromMe:false,remoteJid:'123456789@s.whatsapp.net'},messageTimestamp:Math.floor(clock/1000),message:{conversation:'stale'}}]});
   }
   sockets.at(-1).ev.emit('messages.upsert',{type:'notify',messages:[{key:{id:'live-'+hour,fromMe:false,remoteJid:'123456789@s.whatsapp.net'},messageTimestamp:Math.floor(clock/1000),message:{conversation:'live'}}]});
   assert.equal(rows,hour+1);
  }
  for(const id of ids)engine.stop(id);
  assert.equal(created,219);assert.equal(created,released);assert.equal(transports,closedTransports);assert.equal(timers.size,0);
  assert.ok(sockets.every(socket=>socket.ev.eventNames().length===1&&socket.ev.listenerCount('connection.update')===1));
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});


test('native retries failed local ingestion in order across monitor ticks and exposes bounded backlog',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-ingest-retry-')),ev=new EventEmitter(),received=[];let fail=true,clock=1800000000000;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,end(){}})};
 const engine=createNative({root,load:async()=>lib,now:()=>clock,onMessage:(_id,rows)=>{if(fail)throw Error('database busy');received.push(...rows.map(r=>r.id));}});
 const msg=i=>({key:{id:'m'+i,fromMe:false,remoteJid:'123456789@s.whatsapp.net'},messageTimestamp:1800000000,message:{conversation:'hello'}});
 try{
  await engine.start('12345');ev.emit('connection.update',{connection:'open'});
  ev.emit('messages.upsert',{type:'notify',messages:[msg(1)]});ev.emit('messages.upsert',{type:'notify',messages:[msg(2)]});
  assert.equal(engine.receptionReady('12345'),false);assert.equal(engine.status('12345').ingest.pending,2);assert.equal(received.length,0);
  clock+=1000;engine.checkNetwork();assert.equal(engine.status('12345').ingest.failures,2);
  fail=false;clock+=1000;engine.checkNetwork();assert.deepEqual(received,['m1','m2']);assert.equal(engine.status('12345').ingest.pending,0);assert.equal(engine.receptionReady('12345'),true);
  fail=true;ev.emit('messages.upsert',{type:'notify',messages:Array.from({length:401},(_,i)=>msg(i+10))});
  assert.equal(engine.status('12345').ingest.pending,400);assert.equal(engine.status('12345').ingest.dropped,1);
  fail=false;engine.checkNetwork();assert.equal(engine.status('12345').ingest.pending,0);assert.equal(received.length,402);
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});


test('encrypted native ingestion backlog survives process recreation without plaintext or duplicate automatic work',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-ingest-persist-')),key=require('node:crypto').randomBytes(32),{keyVault}=require('../scripts/lite-host.cjs'),vault=keyVault(key),received=[];let fail=true,ev,engine;
 const lib={BufferJSON:{replacer:(k,v)=>v,reviver:(k,v)=>v},initAuthCreds:()=>({}),default:()=>{ev=new EventEmitter();return {ev,end(){}};}};
 const make=()=>createNative({root,vault,load:async()=>lib,now:()=>1800000000000,networkInterfaces:()=>({eth0:[{address:'192.0.2.1',family:'IPv4'}]}),onMessage:(_id,rows)=>{if(fail)throw Error('database busy');received.push(...rows.map(r=>r.id));}});
 const msg={key:{id:'persisted',fromMe:false,remoteJid:'123456789@s.whatsapp.net'},messageTimestamp:1800000000,message:{conversation:'secret customer text'}};
 const file=path.join(root,'12345','.ingest-v1');
 try{
  engine=make();await engine.start('12345');ev.emit('connection.update',{connection:'open'});ev.emit('messages.upsert',{type:'notify',messages:[msg]});
  assert.equal(engine.status('12345').ingest.storage,'durable');assert.equal(engine.status('12345').ingest.pending,1);
  assert.ok(fs.existsSync(file));assert.doesNotMatch(fs.readFileSync(file,'utf8'),/secret customer text|123456789/);
  engine.close();engine=make();await engine.start('12345');ev.emit('connection.update',{connection:'open'});
  assert.equal(engine.receptionReady('12345'),false);assert.equal(engine.status('12345').ingest.pending,1);
  fail=false;engine.checkNetwork();assert.deepEqual(received,['persisted']);assert.equal(engine.receptionReady('12345'),true);assert.equal(fs.existsSync(file),false);
  engine.close();engine=make();await engine.start('12345');ev.emit('connection.update',{connection:'open'});engine.checkNetwork();assert.deepEqual(received,['persisted']);
 }finally{engine?.close();key.fill(0);fs.rmSync(root,{recursive:true,force:true});}
});
