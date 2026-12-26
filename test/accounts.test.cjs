'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {migrate,createAccounts}=require('../src/accounts.cjs');
const {device}=require('./scan-fixture.cjs');
test('retired connections keep isolated history without credentials, auto-start or a send path',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-accounts-'));
 let config=migrate({rules:[],whatsapp:{phone:'12345',token:'private',enabled:true}});
 config.accounts.push({phone:'67890',kind:'gateway',enabled:true,rules:[],key:'private'});
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v,nativeLoader:device().nativeLoader});
 try{
  assert.equal(config.accounts[0].legacy,true);
  for(const row of accounts.list()){
   assert.equal(row.archived,true);assert.equal(row.kind,'history');assert.equal(row.enabled,false);
   assert.doesNotMatch(JSON.stringify(row),/private/);
   assert.throws(()=>accounts.put({kind:'native'},row.phone));
   assert.throws(()=>accounts.archive(row.phone,false));
   await assert.rejects(accounts.gatewayAction(row.phone,'start'));
   assert.equal(accounts.gatewayMonitor(row.phone).state,'ARCHIVED');
  }
  for(const kind of ['cloud','gateway'])assert.throws(()=>accounts.put({kind}));
  const old=require('../src/whatsapp.cjs').createReception({file:path.join(dir,'messages.sqlite'),getSettings:()=>({enabled:false}),getRules:()=>[]});
  old.enqueue([{id:'one',name:'Old',from:'123456789',text:'first',timestamp:Date.now(),history:true}]);old.close();
  const first=accounts.service('12345'),second=accounts.service('67890');
  assert.equal(first.summary().messages.length,1);assert.equal(second.summary().messages.length,0);
  await assert.rejects(first.manualReply('123456789','Hi','0123456789abcdef','',true));
  assert.equal(fs.existsSync(path.join(dir,'messages.sqlite')),true);
  assert.equal(fs.existsSync(path.join(dir,'messages-67890.sqlite')),true);
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('exit probes release isolated transports and never fall back to direct networking',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-probe-')),created=[],direct=[];
 let config={rules:[],accounts:[],proxyProfiles:[]},fail=false,broken=false;
 const proxy='http://127.0.0.1:7890/';
 const accounts=createAccounts({dataDir:dir,nativeLoader:device().nativeLoader,getConfig:()=>config,save:v=>config=v,
  fetchImpl:async url=>{direct.push(url);throw Error('unexpected direct request');},
  transportFactory:url=>{
   if(broken)throw Error('proxy init failure');
   const t={url,closed:0,requests:[],fetch:async url=>{t.requests.push(url);if(fail)throw Error('proxy offline');return {ok:true,json:async()=>url.includes('ipwho.is')?{success:true,ip:'203.0.113.1',country_code:'US'}:{id:'12345'}};},close:()=>{t.closed++;}};
   created.push(t);return t;
  }});
 try{
  const {phone}=accounts.put({kind:'native',enabled:false,networkMode:'proxy',networkProxy:proxy});
  assert.equal((await accounts.networkCheck(phone)).country,'US');
  assert.equal(created.length,1);assert.equal(created[0].closed,1);
  fail=true;assert.deepEqual(await accounts.networkCheck(phone),{ok:false,mode:'proxy'});
  assert.equal(created[1].closed,1);
  broken=true;assert.deepEqual(await accounts.networkCheck(phone),{ok:false,mode:'proxy'});
  assert.equal(direct.length,0);
  broken=false;fail=false;
  const {id}=accounts.proxyAdd({label:'US',url:proxy});
  assert.equal((await accounts.proxyCheck(id)).ok,true);assert.equal(created[2].closed,1);
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
 assert.ok(created.every(t=>t.closed===1));
});

test('native migration creates a new archived account atomically and never imports credentials',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-native-migrate-'));
 const {createReception}=require('../src/whatsapp.cjs'),{seal,open}=require('../src/portable-backup.cjs');
 const source=createReception({file:':memory:',backupRoot:path.join(dir,'source'),getSettings:()=>({enabled:false}),getRules:()=>[]});
 let config={rules:[],accounts:[]},failSave=false;
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>{if(failSave)throw Error('save failed');config=v;},nativeLoader:async()=>{throw Error('must not start native engine');}});
 try{
  const clock=Date.now(),phone='123456789';
  source.enqueue([{id:'m1',from:phone,name:'Customer',text:'hello',timestamp:clock}]);
  const rules=[{id:'r',intent:'问价',keywords:['price'],reply:'Hi',mode:'contains',priority:1,enabled:true}];
  const value=await open(await seal({...source.backups.portableData(rules),source:{kind:'native',label:'销售',token:'not imported',networkProxy:'not imported'}},'password123'),'password123');
  const before=fs.readdirSync(dir).sort();
  failSave=true;assert.throws(()=>accounts.portableNewNative(value),/save failed/);assert.equal(config.accounts.length,0);assert.deepEqual(fs.readdirSync(dir).sort(),before);
  failSave=false;
  const bad=structuredClone(value);bad.tables.quick_replies.push({id:'bad',body:42});assert.throws(()=>accounts.portableNewNative(bad));assert.equal(config.accounts.length,0);assert.deepEqual(fs.readdirSync(dir).sort(),before);
  assert.throws(()=>accounts.portableNewNative({...value,source:{kind:'cloud'}}),/仅内置扫码/);
  const result=accounts.portableNewNative(value),a=accounts.find(result.phone);
  assert.equal(a.label,'销售');assert.equal(a.archived,true);assert.equal(a.enabled,false);assert.equal(a.nativeRunning,false);assert.equal(a.networkProxy,'');assert.equal(a.token,undefined);assert.equal(a.rules[0].enabled,false);
  assert.equal(accounts.service(result.phone).conversation(phone).customer.paused,1);
  assert.equal(accounts.service(result.phone).unreadCount().messages,0);
  assert.throws(()=>accounts.portableImport(result.phone,{...value,source:{kind:'gateway'}}),/类型不一致/);
 }finally{source.close();accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('direct account deletion does not require archive or wait for unrelated native startup',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-delete-'));
 let config={rules:[],accounts:[]},finish,entered;
 const loading=new Promise(r=>{entered=r;});
 const lib={default:()=>({ev:new (require('node:events').EventEmitter)(),end(){}}),useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}})};
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v,nativeLoader:()=>{entered();return new Promise(r=>{finish=r;});}});
 let pending;
 try{
  accounts.put({kind:'native',label:'Other',enabled:false});
  const other=config.accounts[0].phone;
  accounts.put({kind:'native',label:'Delete me',enabled:false});
  const target=config.accounts[1].phone;
  accounts.service(target);
  const folder=path.join(dir,'native-sessions',target);fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'test'),'credential');
  pending=accounts.gatewayAction(other,'start','');await loading;
  assert.throws(()=>accounts.deleteAccount(other),/正在处理/);
  assert.equal(accounts.deleteAccount(target).ok,true);
  assert.equal(accounts.find(target),undefined);assert.ok(accounts.find(other));
  assert.equal(fs.existsSync(folder),false);
  assert.equal(fs.existsSync(path.join(dir,'messages-'+target+'.sqlite')),false);
  finish(lib);await pending;pending=null;
 }finally{if(pending){finish?.(lib);await pending.catch(()=>{});}accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('authenticated direct deletion requires password and explicit confirmation',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-delete-api-'));
 const {createServer}=require('../src/server.cjs');
 const host=createServer({dataDir:dir,bindHost:'127.0.0.1',port:0,nativeLoader:async()=>{throw Error('not started');}});
 try{
  const base='http://127.0.0.1:'+(await host.listen());
  const post=(route,data,cookie)=>fetch(base+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(data)});
  assert.equal((await post('/api/setup',{password:'test-pass'})).status,200);
  const login=await post('/api/login',{password:'test-pass'}),cookie=login.headers.get('set-cookie').split(';')[0];
  const created=await post('/api/whatsapp',{kind:'native',label:'Delete me',enabled:false},cookie);
  assert.equal(created.status,200);
  const a=(await created.json()).account;
  const route='/api/account-delete?account='+encodeURIComponent(a.phone);
  assert.equal((await post(route,{password:'test-pass',confirmation:'DELETE'})).status,401);
  assert.equal((await post(route,{password:'test-pass'},cookie)).status,400);
  assert.equal((await post(route,{password:'wrong',confirmation:'DELETE'},cookie)).status,401);
  assert.equal((await post(route,{password:'test-pass',confirmation:'DELETE'},cookie)).status,200);
  const rows=await fetch(base+'/api/accounts',{headers:{Cookie:cookie}}).then(r=>r.json());
  assert.equal(rows.accounts.length,0);
 }finally{host.stopEvents();await new Promise(r=>host.server.close(r));fs.rmSync(dir,{recursive:true,force:true});}
});

test('concurrent checks of the same proxy share one isolated probe and allow a fresh retry',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-probe-singleflight-'));
 let config={rules:[],accounts:[],proxyProfiles:[]},created=0,closed=0,direct=0,release;
 const proxy='http://127.0.0.1:7890/';
 const accounts=createAccounts({dataDir:dir,nativeLoader:device().nativeLoader,getConfig:()=>config,save:v=>config=v,fetchImpl:async()=>{direct++;throw Error('unexpected direct');},transportFactory:()=>{created++;return {fetch:async()=>new Promise(r=>{release=r;}),close:()=>closed++};}});
 try{
  const {phone}=accounts.put({kind:'native',enabled:false,networkMode:'proxy',networkProxy:proxy});
  const {id}=accounts.proxyAdd({label:'US',url:proxy});
  const one=accounts.networkCheck(phone),two=accounts.proxyCheck(id),three=accounts.networkCheck(phone);
  await new Promise(r=>setImmediate(r));assert.equal(created,1);
  release({ok:true,json:async()=>({success:true,ip:'203.0.113.1',country_code:'US'})});
  const results=await Promise.all([one,two,three]);assert.ok(results.every(x=>x.ok&&x.country==='US'));assert.equal(closed,1);
  const again=accounts.proxyCheck(id);await new Promise(r=>setImmediate(r));assert.equal(created,2);
  release({ok:false});assert.equal((await again).ok,false);assert.equal(closed,2);assert.equal(direct,0);
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('failed archive preserves the running native session and failed deletion restores files and reconnects',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-account-rollback-')),sockets=[];
 let config={rules:[],accounts:[]},fail=false;
 const lib={default:()=>{const socket={ev:new (require('node:events').EventEmitter)(),ended:0,end(){this.ended++;}};sockets.push(socket);return socket;},useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}})};
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>{if(fail)throw Error('disk write failed');config=v;},nativeLoader:async()=>lib});
 try{
  accounts.put({kind:'native',label:'Active',enabled:false});const phone=config.accounts[0].phone;
  await accounts.gatewayAction(phone,'start','');sockets[0].ev.emit('connection.update',{connection:'open'});
  const folder=path.join(dir,'native-sessions',phone),credential=path.join(folder,'test');
  fs.writeFileSync(credential,'credential');const received=Date.now(),service=accounts.service(phone);
  service.enqueue([{id:'m1',from:'123456789',name:'Customer',text:'history',timestamp:received}]);
  fail=true;
  assert.throws(()=>accounts.archive(phone,true),/disk write failed/);
  assert.equal(accounts.find(phone).archived,false);assert.equal(accounts.gatewayMonitor(phone).state,'WORKING');assert.equal(sockets[0].ended,0);
  assert.throws(()=>accounts.deleteAccount(phone),/disk write failed/);
  assert.equal(accounts.find(phone).nativeRunning,true);assert.equal(fs.readFileSync(credential,'utf8'),'credential');
  assert.equal(fs.readdirSync(dir).some(x=>x.startsWith('.deleted-account-')),false);
  for(let i=0;i<20&&sockets.length<2;i++)await new Promise(r=>setImmediate(r));
  assert.equal(sockets.length,2);assert.equal(sockets[0].ended,1);
  sockets[1].ev.emit('connection.update',{connection:'open'});
  assert.equal(accounts.gatewayMonitor(phone).state,'WORKING');
  assert.equal(accounts.service(phone).summary().messages[0].body,'history');
  fail=false;accounts.archive(phone,true);
  assert.equal(accounts.find(phone).archived,true);assert.equal(accounts.gatewayMonitor(phone).state,'STOPPED');
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('manual attachment downloads hold the account busy and archive releases the idle reception database',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-archive-download-'));let config={rules:[],accounts:[]},release;
 const entered=new Promise(r=>{release=r;});let unblock,requests=0;
 const dev=device(),lib=await dev.nativeLoader();
 lib.downloadMediaMessage=async()=>{requests++;return new Promise(r=>{unblock=r;release();});};
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v,nativeLoader:async()=>lib});
 let download;
 try{
  const {phone:id}=accounts.put({kind:'native',enabled:false});await accounts.gatewayAction(id,'start');dev.open();
  const service=accounts.service(id),phone='123456789';
  service.enqueue([{id:'video',from:phone,name:'Customer',text:'',timestamp:Date.now(),attachment:{provider:'native',raw:'{}',id:'123',kind:'video',mime:'video/mp4',name:'video.mp4'}}]);
  // Receipt now starts a background download; the manual read shares it.
  await entered;
  download=service.downloadAttachment('video');
  assert.equal(service.idle(),false);assert.equal(accounts.idle(),false);
  assert.throws(()=>accounts.archive(id,true),/正在处理/);
  assert.throws(()=>accounts.deleteAccount(id),/正在处理/);
  assert.equal(service.maintain(),false);
  unblock(require('node:stream').Readable.from([Buffer.from([1,2,3])]));assert.deepEqual((await download).data,Buffer.from([1,2,3]));download=null;
  for(let i=0;i<100&&!service.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(service.idle(),true);assert.equal(requests,1);
  assert.deepEqual((await service.downloadAttachment('video')).data,Buffer.from([1,2,3]));assert.equal(requests,1);
  accounts.archive(id,true);
  assert.equal(accounts.find(id).archived,true);
  assert.throws(()=>service.health());
  const reopened=accounts.service(id);assert.notEqual(reopened,service);
  assert.equal(reopened.conversation(phone).inbound[0].id,'video');
  accounts.archive(id,false);assert.equal(accounts.find(id).enabled,false);
  assert.equal(accounts.service(id).conversation(phone).inbound.length,1);
 }finally{if(download){unblock?.(require('node:stream').Readable.from([Buffer.from([1,2,3])]));await download.catch(()=>{});}accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('manual attachment downloads are bounded and release reservations after failure',async()=>{
 const {createReception}=require('../src/whatsapp.cjs'),clock=1800000000000,phone='123456789',releases=[];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,kind:'native',phone:'12345',nativeDownload:()=>new Promise((resolve,reject)=>releases.push({resolve,reject}))}),getRules:()=>[]});
 const pending=[];
 try{
  s.enqueue([{id:'media',from:phone,name:'Customer',text:'',timestamp:clock,attachment:{provider:'native',kind:'video',mime:'video/mp4',name:'video.mp4'}}]);
  for(let i=0;i<3;i++)pending.push(s.downloadAttachment('media'));
  await assert.rejects(s.downloadAttachment('media'),/任务过多/);assert.equal(releases.length,3);
  const failed=assert.rejects(pending[0],/offline/);releases[0].reject(Error('offline'));await failed;
  const retry=s.downloadAttachment('media');pending.push(retry);assert.equal(releases.length,4);
  for(const r of releases.slice(1))r.resolve({data:Buffer.from('video')});
  await Promise.allSettled(pending);assert.equal(s.idle(),true);
 }finally{for(const r of releases)r.resolve({data:Buffer.from('video')});await Promise.allSettled(pending);s.close();}
});

test('idle maintenance releases cold reception services without removing customer history or delayed work',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-evict-'));let time=Date.now();
 let config={rules:[],accounts:[{phone:'12345',kind:'native',enabled:false,rules:[]}]};
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v,now:()=>time});
 try{
  const first=accounts.service('12345');
  first.enqueue([{id:'m1',history:true,from:'123456789',name:'Customer',text:'hello',timestamp:Date.now()}]);
  assert.equal(first.canEvict(),true);
  accounts.cleanup();assert.equal(accounts.service('12345'),first);
  time+=16*60000;accounts.cleanup();const reopened=accounts.service('12345');
  assert.notEqual(reopened,first);assert.equal(reopened.summary().messages[0].id,'m1');
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('reception with queued native messages or deferred notification is not evictable',()=>{
 const {createReception}=require('../src/whatsapp.cjs');
 const s=createReception({file:':memory:',getSettings:()=>({kind:'native',nativeReady:()=>false}),getRules:()=>[]});
 try{s.enqueue([{id:'pending',from:'123456789',name:'Customer',text:'hi',timestamp:Date.now()}]);assert.equal(s.idle(),true);assert.equal(s.canEvict(),false);}finally{s.close();}
});

test('reply delay belongs to each account and survives unrelated account edits',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-account-delay-'));let config={rules:[],accounts:[]};
 const accounts=createAccounts({dataDir:dir,nativeLoader:device().nativeLoader,getConfig:()=>config,save:v=>config=v});
 const input={kind:'native',enabled:false};
 try{
  const {phone:first}=accounts.put({...input,replyDelay:{min:2,max:5}});
  const {phone:second}=accounts.put({...input,replyDelay:{min:8,max:12}});
  assert.deepEqual(accounts.list().map(a=>a.replyDelay),[{min:2,max:5},{min:8,max:12}]);
  accounts.put({...input,label:'renamed'},first);
  assert.deepEqual(accounts.find(first).replyDelay,{min:2,max:5});
  assert.throws(()=>accounts.put({...input,replyDelay:{min:10,max:1}},first));
  assert.deepEqual(accounts.find(second).replyDelay,{min:8,max:12});
  accounts.put({...input,replyDelay:{min:0,max:0}},first);
  assert.deepEqual(accounts.find(first).replyDelay,{min:0,max:0});
  assert.deepEqual(accounts.find(second).replyDelay,{min:8,max:12});
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('account monitoring reports a running linked device outage and recovery separately from inbound notifications',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-account-health-'));
 let clock=1800000000000,config={rules:[],accounts:[],notification:{enabled:true,format:'json',url:'https://example.test/alerts'}};
 const dev=device(),events=[];
 const accounts=createAccounts({dataDir:dir,nativeLoader:dev.nativeLoader,getConfig:()=>config,save:v=>config=v,now:()=>clock,fetchImpl:async(url,opts)=>{
  if(String(url)==='https://example.test/alerts'){events.push(JSON.parse(opts.body));return {ok:true};}
  throw Error('unexpected request');
 }});
 const tick=async()=>{await accounts.monitorTick();for(let i=0;i<30&&!accounts.idle();i++)await new Promise(r=>setImmediate(r));};
 try{
  const {phone}=accounts.put({kind:'native',label:'Sales',enabled:true});
  await accounts.gatewayAction(phone,'start');dev.open();
  await tick();assert.equal(events.length,0);
  dev.ev.emit('connection.update',{connection:'close',lastDisconnect:{error:{output:{statusCode:401}}}});clock+=30000;await tick();clock+=90000;await tick();
  assert.equal(events.length,1);assert.equal(events[0].event,'whatsapp.account.abnormal');assert.equal(events[0].account_id,phone);assert.equal(events[0].account_name,'Sales');
  await accounts.gatewayAction(phone,'start');dev.open();clock+=30000;await tick();assert.equal(events[1].event,'whatsapp.account.recovered');
  await accounts.gatewayAction(phone,'stop','');clock+=30000;await tick();clock+=120000;await tick();
  assert.equal(events.length,2);assert.equal(accounts.accountAlertRows().length,2);
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});


test('runtime health snapshots do not open cold databases or expose account credentials or messages',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-runtime-health-'));
 let config={rules:[],accounts:[]},network=0;
 const accounts=createAccounts({dataDir:dir,nativeLoader:device().nativeLoader,getConfig:()=>config,save:v=>config=v,fetchImpl:async()=>{network++;throw Error('unexpected network');}});
 try{
  const {phone}=accounts.put({kind:'native',enabled:false,label:'Sales'});
  const first=accounts.runtimeHealth();assert.equal(first.loadedServices,0);assert.equal(first.accounts[0].queue,null);assert.equal(first.accounts[0].databaseBytes,0);
  assert.equal(fs.existsSync(path.join(dir,'messages-'+phone+'.sqlite')),false);
  const s=accounts.service(phone);s.enqueue([{id:'x',from:'123456789',name:'Private Customer',text:'private message',timestamp:Date.now()}]);
  const snapshot=accounts.runtimeHealth();assert.equal(snapshot.loadedServices,1);assert.equal(snapshot.accounts[0].loaded,true);assert.equal(snapshot.accounts[0].databaseBytes>0,true);
  assert.ok(snapshot.accounts[0].queue);assert.equal(typeof snapshot.accounts[0].queue.pending,'number');
  assert.doesNotMatch(JSON.stringify(snapshot),/private-token|private-secret|private-verify|Private Customer|private message|123456789/);assert.equal(network,0);
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});
