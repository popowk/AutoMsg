'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {migrate,createAccounts}=require('../src/accounts.cjs');
test('legacy migration and separate account databases and signature routing',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-accounts-'));
 let config=migrate({rules:[],whatsapp:{phone:'12345',version:'v25.0',token:'a',secret:'secret-a',verifyToken:'verify-a',enabled:false}});
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v});
 try{
  assert.equal(config.accounts[0].legacy,true);
  accounts.put({phone:'67890',version:'v25.0',token:'b',secret:'secret-b',verifyToken:'verify-b',enabled:false,label:'Second'},'');
  assert.equal(accounts.list().length,2);assert.equal(accounts.list()[0].token,undefined);
  assert.throws(()=>accounts.put({phone:'67890',version:'v25.0'},'12345'));
  const msg=phone=>({field:'messages',value:{metadata:{phone_number_id:phone},messages:[{id:'same-id',from:'123456789',timestamp:String(Math.floor(Date.now()/1000)),type:'text',text:{body:'hello'}}]}});
  const raw=Buffer.from(JSON.stringify({object:'whatsapp_business_account',entry:[{changes:[msg('12345'),msg('67890')]}]}));
  const sign=secret=>'sha256='+crypto.createHmac('sha256',secret).update(raw).digest('hex');
  assert.equal(accounts.receive(raw,sign('wrong')),false);
  assert.equal(accounts.receive(raw,sign('secret-a')),true);
  assert.equal(accounts.service('12345').summary().messages.length,1);
  assert.equal(accounts.service('67890').summary().messages.length,0);
  assert.equal(accounts.receive(raw,sign('secret-b')),true);
  assert.equal(accounts.service('67890').summary().messages.length,1);
  assert.equal(accounts.challenge('verify-b'),true);
  assert.equal(fs.existsSync(path.join(dir,'messages.sqlite')),true);
  assert.equal(fs.existsSync(path.join(dir,'messages-67890.sqlite')),true);
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('exit probes release isolated transports and never fall back to direct networking',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-probe-')),created=[],direct=[];
 let config={rules:[],accounts:[],proxyProfiles:[]},fail=false,broken=false;
 const proxy='http://127.0.0.1:7890/';
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v,
  fetchImpl:async url=>{direct.push(url);throw Error('unexpected direct request');},
  transportFactory:url=>{
   if(broken)throw Error('proxy init failure');
   const t={url,closed:0,requests:[],fetch:async url=>{t.requests.push(url);if(fail)throw Error('proxy offline');return {ok:true,json:async()=>url.includes('ipwho.is')?{success:true,ip:'203.0.113.1',country_code:'US'}:{id:'12345'}};},close:()=>{t.closed++;}};
   created.push(t);return t;
  }});
 try{
  accounts.put({phone:'12345',version:'v25.0',token:'a',secret:'secret-a',verifyToken:'verify-a',enabled:false,networkMode:'proxy',networkProxy:proxy});
  assert.equal((await accounts.check('12345')).ok,true);
  assert.equal((await accounts.networkCheck('12345')).country,'US');
  assert.equal(created.length,2);assert.equal(created[0].closed,0);assert.equal(created[1].closed,1);
  fail=true;assert.deepEqual(await accounts.networkCheck('12345'),{ok:false,mode:'proxy'});
  assert.equal(created[2].closed,1);
  broken=true;assert.deepEqual(await accounts.networkCheck('12345'),{ok:false,mode:'proxy'});
  assert.equal(direct.length,0);
  broken=false;fail=false;
  const {id}=accounts.proxyAdd({label:'US',url:proxy});
  assert.equal((await accounts.proxyCheck(id)).ok,true);assert.equal(created[3].closed,1);
  accounts.archive('12345',true);assert.equal(created[0].closed,1);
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
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v,fetchImpl:async()=>{direct++;throw Error('unexpected direct');},transportFactory:()=>{created++;return {fetch:async()=>new Promise(r=>{release=r;}),close:()=>closed++};}});
 try{
  accounts.put({phone:'12345',version:'v25.0',token:'a',secret:'secret-a',verifyToken:'verify-a',enabled:false,networkMode:'proxy',networkProxy:proxy});
  const {id}=accounts.proxyAdd({label:'US',url:proxy});
  const one=accounts.networkCheck('12345'),two=accounts.proxyCheck(id),three=accounts.networkCheck('12345');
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
test('failed deletion does not leave an active external gateway excluded from monitoring',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-gateway-rollback-'));let config={rules:[],accounts:[]},fail=false,checks=0;
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>{if(fail)throw Error('disk write failed');config=v;},fetchImpl:async()=>{checks++;return {ok:true,json:async()=>({status:'WORKING'})};}});
 try{
  accounts.put({kind:'gateway',label:'Gateway',port:3000,session:'default',key:'test',gatewaySecret:'1234567890123456',enabled:false});
  const phone=config.accounts[0].phone;await accounts.monitorTick();assert.equal(checks,1);
  fail=true;assert.throws(()=>accounts.archive(phone,true),/disk write failed/);
  await accounts.monitorTick();assert.equal(checks,2);
  assert.throws(()=>accounts.deleteAccount(phone),/disk write failed/);
  await accounts.monitorTick();assert.equal(checks,3);assert.equal(accounts.gatewayMonitor(phone).state,'WORKING');
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('manual attachment downloads hold the account busy and archive releases the idle reception database',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-archive-download-'));let config={rules:[],accounts:[]},release;
 const entered=new Promise(r=>{release=r;});let unblock,requests=0;
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v,fetchImpl:async url=>{
  requests++;
  if(url.startsWith('https://graph.facebook.com/'))return Response.json({url:'https://lookaside.fbsbx.com/media',mime_type:'video/mp4',file_size:3});
  if(url==='https://lookaside.fbsbx.com/media'){return new Promise(r=>{unblock=r;release();});}
  throw Error('unexpected request');
 }});
 let download;
 try{
  accounts.put({phone:'12345',version:'v25.0',token:'test',secret:'secret-a',verifyToken:'verify-a',enabled:false});
  const service=accounts.service('12345'),phone='123456789';
  service.enqueue([{id:'video',from:phone,name:'Customer',text:'',timestamp:Date.now(),attachment:{id:'123',kind:'video',mime:'video/mp4',name:'video.mp4'}}]);
  // Receipt now starts a background download; the manual read shares it.
  await entered;
  download=service.downloadAttachment('video');
  assert.equal(service.idle(),false);assert.equal(accounts.idle(),false);
  assert.throws(()=>accounts.archive('12345',true),/正在处理/);
  assert.throws(()=>accounts.deleteAccount('12345'),/正在处理/);
  assert.equal(service.maintain(),false);
  unblock(new Response(new Uint8Array([1,2,3])));assert.deepEqual((await download).data,Buffer.from([1,2,3]));download=null;
  for(let i=0;i<100&&!service.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(service.idle(),true);assert.equal(requests,2);
  assert.deepEqual((await service.downloadAttachment('video')).data,Buffer.from([1,2,3]));assert.equal(requests,2);
  accounts.archive('12345',true);
  assert.equal(accounts.find('12345').archived,true);
  assert.throws(()=>service.health());
  const reopened=accounts.service('12345');assert.notEqual(reopened,service);
  assert.equal(reopened.conversation(phone).inbound[0].id,'video');
  accounts.archive('12345',false);assert.equal(accounts.find('12345').enabled,false);
  assert.equal(accounts.service('12345').conversation(phone).inbound.length,1);
 }finally{if(download){unblock?.(new Response(new Uint8Array([1,2,3])));await download.catch(()=>{});}accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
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
 let config={rules:[],accounts:[{phone:'12345',kind:'cloud',enabled:false,token:'a',secret:'s',verifyToken:'v',version:'v25.0',rules:[]}]};
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v,now:()=>time});
 try{
  const first=accounts.service('12345');
  first.enqueue([{id:'m1',from:'123456789',name:'Customer',text:'hello',timestamp:Date.now()}]);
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
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v});
 const input={version:'v25.0',token:'a',secret:'secret',verifyToken:'verify',enabled:false};
 try{
  accounts.put({...input,phone:'12345',replyDelay:{min:2,max:5}},'');
  accounts.put({...input,phone:'67890',replyDelay:{min:8,max:12}},'');
  assert.deepEqual(accounts.list().map(a=>a.replyDelay),[{min:2,max:5},{min:8,max:12}]);
  accounts.put({...input,phone:'12345',label:'renamed'},'12345');
  assert.deepEqual(accounts.find('12345').replyDelay,{min:2,max:5});
  assert.throws(()=>accounts.put({...input,phone:'12345',replyDelay:{min:10,max:1}},'12345'));
  assert.deepEqual(accounts.find('67890').replyDelay,{min:8,max:12});
  accounts.put({...input,phone:'12345',replyDelay:{min:0,max:0}},'12345');
  assert.deepEqual(accounts.find('12345').replyDelay,{min:0,max:0});
  assert.deepEqual(accounts.find('67890').replyDelay,{min:8,max:12});
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('account monitoring reports a running gateway outage and recovery separately from inbound notifications',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-account-health-'));
 let clock=1800000000000,state='WORKING',config={rules:[],accounts:[],notification:{enabled:true,format:'json',url:'https://example.test/alerts'}};
 const events=[];
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v,now:()=>clock,fetchImpl:async(url,opts)=>{
  if(String(url)==='https://example.test/alerts'){events.push(JSON.parse(opts.body));return {ok:true};}
  return {ok:true,json:async()=>({status:state,me:{id:'60123456789',pushName:'Sales'}})};
 }});
 const tick=async()=>{await accounts.monitorTick();for(let i=0;i<30&&!accounts.idle();i++)await new Promise(r=>setImmediate(r));};
 try{
  accounts.put({kind:'gateway',label:'Sales',port:3000,session:'default',key:'test',gatewaySecret:'1234567890123456',enabled:true});
  const phone=config.accounts[0].phone;
  await tick();assert.equal(events.length,0);
  state='FAILED';clock+=30000;await tick();clock+=90000;await tick();
  assert.equal(events.length,1);assert.equal(events[0].event,'whatsapp.account.abnormal');assert.equal(events[0].account_id,phone);assert.equal(events[0].account_name,'Sales');
  state='WORKING';clock+=30000;await tick();assert.equal(events[1].event,'whatsapp.account.recovered');
  await accounts.gatewayAction(phone,'stop','');state='FAILED';clock+=30000;await tick();clock+=120000;await tick();
  assert.equal(events.length,2);assert.equal(accounts.accountAlertRows().length,2);
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});


test('runtime health snapshots do not open cold databases or expose account credentials or messages',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-runtime-health-'));
 let config={rules:[],accounts:[]},network=0;
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v,fetchImpl:async()=>{network++;throw Error('unexpected network');}});
 try{
  accounts.put({phone:'12345',version:'v25.0',token:'private-token',secret:'private-secret',verifyToken:'private-verify',enabled:false,label:'Sales'});
  const first=accounts.runtimeHealth();assert.equal(first.loadedServices,0);assert.equal(first.accounts[0].queue,null);assert.equal(first.accounts[0].databaseBytes,0);
  assert.equal(fs.existsSync(path.join(dir,'messages-12345.sqlite')),false);
  const s=accounts.service('12345');s.enqueue([{id:'x',from:'123456789',name:'Private Customer',text:'private message',timestamp:Date.now()}]);
  const snapshot=accounts.runtimeHealth();assert.equal(snapshot.loadedServices,1);assert.equal(snapshot.accounts[0].loaded,true);assert.equal(snapshot.accounts[0].databaseBytes>0,true);
  assert.ok(snapshot.accounts[0].queue);assert.equal(typeof snapshot.accounts[0].queue.pending,'number');
  assert.doesNotMatch(JSON.stringify(snapshot),/private-token|private-secret|private-verify|Private Customer|private message|123456789/);assert.equal(network,0);
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});


test('cross-account followup is oldest first, excludes archived accounts, and never creates empty databases',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-followup-overview-'));
 let clock=1800000000000,config={rules:[],accounts:[]};
 const accounts=createAccounts({dataDir:dir,getConfig:()=>config,save:v=>config=v,now:()=>clock});
 try{
  for(const phone of ['12345','67890','33333','44444'])accounts.put({phone,version:'v25.0',token:'token',secret:'secret',verifyToken:'verify',enabled:false,label:'Sales '+phone});
  function add(account,id,customer){const s=accounts.service(account);s.enqueue([{id,from:customer,name:customer,text:'private body',timestamp:clock}]);s.pause(customer,true);}
  add('67890','first','123456789');clock+=1000;add('12345','second','123456789');clock+=1000;add('33333','archived','987654321');
  accounts.archive('33333',true);
  const view=accounts.followupOverview();
  assert.deepEqual(view.items.map(x=>x.account),['67890','12345']);assert.equal(view.items[0].phone,view.items[1].phone);assert.equal(view.items[0].pendingSince,clock-2000);
  assert.equal(view.activeAccounts,3);assert.equal(view.accountsChecked,2);assert.equal(view.truncated,false);
  assert.equal(fs.existsSync(path.join(dir,'messages-44444.sqlite')),false);
  assert.doesNotMatch(JSON.stringify(view),/private body|verifyToken/);
 }finally{accounts.close();fs.rmSync(dir,{recursive:true,force:true});}
});
