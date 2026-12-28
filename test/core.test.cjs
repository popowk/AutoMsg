'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {createServer}=require('../src/server.cjs');const {matchIntent,validateRules}=require('../src/rules.cjs');
const {createScan}=require('./scan-fixture.cjs');
const rules=[{id:'one',intent:'产品',keywords:['camera'],priority:1,mode:'contains',reply:'Hello',enabled:true},{id:'two',intent:'询价',keywords:['price'],priority:10,mode:'contains',reply:'Quantity?',enabled:true}];
test('rules use priority, case normalization and no AI',()=>{assert.equal(matchIntent('CAMERA PRICE',rules).id,'two');assert.equal(matchIntent('other',rules),null);assert.equal(validateRules(rules).length,2);assert.throws(()=>validateRules([rules[0],rules[0]]));});
test('setup, password-only access, origin protection and persisted rules',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-'));const service=createServer({nativeLoader:async()=>{},dataDir:dir,port:0});const port=await service.listen();t.after(async()=>{await new Promise(r=>service.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+port;
 const post=(route,value,cookie='',origin=base)=>fetch(base+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Cookie:cookie},body:JSON.stringify(value)});
 assert.equal((await fetch(base+'/api/status')).status,401);
 assert.equal((await post('setup',{password:'a'},'','http://evil.test')).status,403);
 assert.equal((await post('setup',{password:'a'})).status,200);
 assert.equal((await post('setup',{password:'b'})).status,403);
 assert.equal((await post('login',{password:'b'})).status,401);
 const login=await post('login',{password:'a'});assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await post('rules',{rules},cookie,'http://evil.test')).status,403);
 assert.equal((await post('rules',{rules},cookie)).status,200);
 const preview=await post('preview',{message:'price camera'},cookie);assert.equal((await preview.json()).match.id,'two');
 const stored=JSON.parse(fs.readFileSync(path.join(dir,'settings.json'),'utf8'));assert.equal(stored.rules.length,2);assert.equal(typeof stored.password.hash,'string');assert.equal(stored.password.hash.length,128);
 assert.equal((await post('rule-delete',{id:'one'})).status,401);
 assert.equal((await post('rule-delete',{id:'one'},cookie,'http://evil.test')).status,403);
 assert.equal((await post('rule-delete',{id:'one'},cookie)).status,200);
 assert.deepEqual((await (await fetch(base+'/api/rules',{headers:{Cookie:cookie}})).json()).rules.map(r=>r.id),['two']);
 assert.equal((await (await post('rule-delete',{id:'one'},cookie)).json()).deleted,false);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'settings.json'),'utf8')).rules.map(r=>r.id),['two']);
 assert.equal((await post('logout',{},cookie)).status,200);
 assert.equal((await fetch(base+'/api/status',{headers:{Cookie:cookie}})).status,401);
});

test('shared account routes preserve unauthenticated, unselected and selected behavior',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-routes-')),service=createServer({nativeLoader:async()=>{},dataDir:dir,port:0});
 const base='http://127.0.0.1:'+await service.listen();t.after(async()=>{await new Promise(r=>service.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 let cookie='';
 const request=(route,data)=>fetch(base+'/api/'+route,{headers:{Cookie:cookie,...(data===undefined?{}:{Origin:base,'Content-Type':'application/json'})},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
 assert.equal((await request('quick')).status,401);
 await request('setup',{password:'pw'});cookie=(await request('login',{password:'pw'})).headers.get('set-cookie').split(';')[0];
 for(const [route,value] of Object.entries({backups:{items:[]},stats:{},customers:{contacts:[]},unread:{messages:0,customers:0},quick:{items:[]},'log-settings':{days:7},diagnostics:{rows:[],tasks:[]},'export-customers':{customers:[],limit:10000},media:{items:[]},inbox:{contacts:[],messages:[],counts:[]}}))assert.deepEqual(await (await request(route)).json(),value,route);
 for(const route of ['read','profile','quick','log-settings','log-clear','backup-delete','backup-restore','backup'])assert.equal((await request(route,{})).status,400,route);
 const q='?account='+await createScan(request);
 assert.equal((await request('log-settings'+q,{days:14})).status,200);assert.deepEqual(await (await request('log-settings'+q)).json(),{days:14});
 assert.equal((await request('quick'+q,{items:[{id:'q1',title:'Test',body:'Hello'}]})).status,200);
 assert.equal((await (await request('quick'+q)).json()).items[0].body,'Hello');
 assert.equal((await request('backup'+q,{})).status,200);
 assert.equal((await (await request('backups'+q)).json()).items.length,1);
 assert.equal((await request('constructor')).status,404);
});

test('account bootstrap preserves existing read contracts without exposing credentials',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-bootstrap-')),service=createServer({nativeLoader:async()=>{},dataDir:dir,port:0});
 const base='http://127.0.0.1:'+await service.listen();t.after(async()=>{await new Promise(r=>service.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 let cookie='';const request=(route,data)=>fetch(base+'/api/'+route,{headers:{Cookie:cookie,...(data===undefined?{}:{Origin:base,'Content-Type':'application/json'})},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
 assert.equal((await request('account-view')).status,401);
 await request('setup',{password:'pw'});cookie=(await request('login',{password:'pw'})).headers.get('set-cookie').split(';')[0];
 const id=await createScan(request);
 for(const scope of ['', '?account='+id]){
  const response=await request('account-view'+scope);assert.equal(response.status,200);const view=await response.json();
  for(const [route,key] of [['rules','rules'],['media','media'],['quick','quick'],['proxies','proxies'],['backups','backups'],['whatsapp','whatsapp']]){
   const value=await(await request(route+scope)).json();assert.deepEqual(view[key],route==='whatsapp'?value:route==='rules'?value.rules:value.items);
  }
  assert.doesNotMatch(JSON.stringify(view),/private-token|private-secret|private-verify/);
 }
 assert.equal((await request('account-view?account=missing')).status,404);
});

test('combined overview requires authentication and preserves existing read contracts',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-overview-')),service=createServer({nativeLoader:async()=>{},dataDir:dir,port:0});
 const base='http://127.0.0.1:'+await service.listen();t.after(async()=>{await new Promise(r=>service.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 let cookie='';const request=(route,data)=>fetch(base+'/api/'+route,{headers:{Cookie:cookie,...(data===undefined?{}:{Origin:base,'Content-Type':'application/json'})},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
 assert.equal((await request('overview-view')).status,401);await request('setup',{password:'pw'});cookie=(await request('login',{password:'pw'})).headers.get('set-cookie').split(';')[0];
 const id=await createScan(request);
 for(const scope of ['', '?account='+id]){const r=await request('overview-view'+scope);assert.equal(r.status,200);const data=await r.json();assert.deepEqual(data.summary,await(await request('overview'+scope)).json());assert.deepEqual(data.stats,await(await request('stats'+scope)).json());}
 const scoped=await(await request('overview-view?account='+id)).json();assert.equal(scoped.dashboard.pending,0);
 assert.deepEqual(scoped.intentDistribution,{purchase:0,distributor:0,oem:0,support:0});assert.equal('reception' in scoped,false);
});

test('combined recognition configuration validates atomically and never exposes keys',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-recognition-')),service=createServer({nativeLoader:async()=>{},dataDir:dir,port:0});
 const base='http://127.0.0.1:'+await service.listen();t.after(async()=>{await new Promise(r=>service.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 let cookie='';
 const request=(route,data)=>fetch(base+'/api/'+route,{headers:{Cookie:cookie,...(data===undefined?{}:{Origin:base,'Content-Type':'application/json'})},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
 assert.equal((await request('recognition')).status,401);
 await request('setup',{password:'pw'});cookie=(await request('login',{password:'pw'})).headers.get('set-cookie').split(';')[0];
 const speech={enabled:true,url:'https://example.test/v1/audio/transcriptions',model:'voice',key:'private-speech'},vision={enabled:true,url:'https://example.test/v1/chat/completions',model:'visual',key:'private-vision'};
 const result=await request('recognition',{speech,vision});assert.equal(result.status,200);
 const saved=await result.json();assert.equal(saved.speech.hasKey,true);assert.equal(saved.vision.hasKey,true);assert.doesNotMatch(JSON.stringify(saved),/private-speech|private-vision/);
 assert.equal((await request('recognition',{speech:{...speech,model:'new'},vision:{...vision,url:'https://example.test/wrong'}})).status,400);
 assert.deepEqual(await (await request('recognition')).json(),saved);
 assert.equal((await request('recognition',{speech:{...speech,enabled:false,key:''}})).status,200);
 const changed=await (await request('recognition')).json();assert.equal(changed.speech.enabled,false);assert.equal(changed.speech.hasKey,true);assert.deepEqual(changed.vision,saved.vision);
 assert.deepEqual(await (await request('vision')).json(),saved.vision);
 assert.equal((await request('recognition',{speech:{clear:true}})).status,200);
 const cleared=await (await request('recognition')).json();assert.equal(cleared.speech.hasKey,false);assert.deepEqual(cleared.vision,saved.vision);
 assert.equal((await request('recognition',{unknown:{}})).status,400);
});

test('notification API persists separate TTLs and rejects invalid edits atomically',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-notices-'));
 let service;
 t.after(async()=>{if(service?.server.listening)await new Promise(resolve=>service.server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});});
 for(const first of [true,false]){
  service=createServer({nativeLoader:async()=>{},dataDir:dir,port:0,bindHost:'127.0.0.1'});
  const base='http://127.0.0.1:'+await service.listen();
  let cookie='';
  const post=(path,value)=>fetch(base+'/api/'+path,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(value)});
  const get=()=>fetch(base+'/api/notification',{headers:{Cookie:cookie}}).then(r=>r.json());
  if(first)assert.equal((await post('setup',{password:'test'})).status,200);
  cookie=(await post('login',{password:'test'})).headers.get('set-cookie').split(';')[0];
  if(first){
   assert.equal((await get()).loginLinkMinutes,10080);
   const settings={enabled:true,loginLink:true,format:'json',url:'https://example.test/a',loginLinkMinutes:5,secondary:{enabled:true,loginLink:true,format:'json',url:'https://example.test/b',loginLinkMinutes:120}};
   assert.equal((await post('notification',settings)).status,200);
   assert.equal((await post('notification',{...settings,loginLinkMinutes:60,secondary:{...settings.secondary,loginLinkMinutes:-1}})).status,400);
  }
  const saved=await get();assert.equal(saved.loginLinkMinutes,5);assert.equal(saved.secondary.loginLinkMinutes,120);
  assert.equal(saved.url,undefined);assert.equal(saved.secondary.url,undefined);
  await new Promise(resolve=>service.server.close(resolve));
 }
});

test('rules-state and optimistic writes distinguish the latest active account rules from a stale browser draft',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-rules-sync-'));
 const service=createServer({nativeLoader:async()=>{},dataDir:dir,port:0,bindHost:'127.0.0.1'});
 const base='http://127.0.0.1:'+await service.listen();
 t.after(async()=>{await new Promise(r=>service.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 let cookie='';
 const request=(route,data)=>fetch(base+'/api/'+route,{headers:{Cookie:cookie,...(data===undefined?{}:{Origin:base,'Content-Type':'application/json'})},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
 assert.equal((await request('rules-state')).status,401);
 await request('setup',{password:'pw'});
 cookie=(await request('login',{password:'pw'})).headers.get('set-cookie').split(';')[0];
 const scope='?account='+await createScan(request),other='?account='+await createScan(request,'Other');
 const before=await (await request('rules-state'+scope)).json(),otherBefore=await (await request('rules-state'+other)).json();
 assert.match(before.version,/^[a-f0-9]{64}$/);
 assert.equal((await (await request('account-view'+scope)).json()).rulesVersion,before.version);
 const newest=(await (await request('rules'+scope,{version:before.version,rules})).json()).version;
 assert.notEqual(newest,before.version);
 assert.deepEqual(await (await request('rules-state'+scope+'&version='+newest)).json(),{version:newest});
 assert.equal((await request('rules'+scope,{version:before.version,rules:[]})).status,409);
 assert.equal((await request('rule-delete'+scope,{id:'one',version:before.version})).status,409);
 assert.deepEqual((await (await request('rules-state'+scope+'&version='+before.version)).json()).rules.map(r=>r.id),['one','two']);
 assert.deepEqual(await (await request('rules-state'+other)).json(),otherBefore);
 const deleted=await (await request('rule-delete'+scope,{id:'one',version:newest})).json();
 assert.equal(deleted.deleted,true);
 assert.notEqual(deleted.version,newest);
 assert.deepEqual(await (await request('rules-state'+scope+'&version='+deleted.version)).json(),{version:deleted.version});
});

test('expired notification links require normal login and then resolve the exact saved conversation across restart',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-chat-link-'));
 const {createNotificationLinks}=require('../src/notification-links.cjs'),{createReception}=require('../src/whatsapp.cjs');
 let srv;
 const close=async()=>{if(srv?.server.listening)await new Promise(resolve=>srv.server.close(resolve));};
 t.after(async()=>{await close();fs.rmSync(dir,{recursive:true,force:true});});
 const boot=async()=>{
  srv=createServer({nativeLoader:async()=>{},dataDir:dir,port:0,bindHost:'127.0.0.1'});
  const base='http://localhost:'+await srv.listen();
  return (route,value,cookie='',origin=base)=>fetch(base+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Cookie:cookie},body:JSON.stringify(value)});
 };
 let post=await boot();
 await post('setup',{password:'original'});
 let sid=(await post('login',{password:'original'})).headers.get('set-cookie').split(';')[0];
 const account=await createScan((r,v)=>post(r,v,sid)),phone='123456789';
 await close();
 const file=path.join(dir,'settings.json'),config=JSON.parse(fs.readFileSync(file,'utf8')),key=Buffer.alloc(32,23);
 config.notificationTargetKey=key.toString('hex');fs.writeFileSync(file,JSON.stringify(config));
 const reception=createReception({file:path.join(dir,'messages-'+account+'.sqlite'),getSettings:()=>({enabled:false}),getRules:()=>[]});
 reception.enqueue([{id:'fixture',from:phone,name:'Synthetic customer',text:'hello',timestamp:Date.now(),history:true}]);reception.close();
 const origin='http://localhost:8765';
 const fixture=createNotificationLinks({getConfig:()=>({password:{},notification:{enabled:true,loginLink:true}}),getOrigin:()=>origin,activeAccount:()=>true,getTargetKey:()=>key});
 const [,token,target]=/^#c=([\w-]{43})\.(v1\.[\w-]+)$/.exec(new URL(fixture.issue(account,phone)).hash);
 const stale=()=>post('notification-login',{token,target});
 post=await boot();
 let response=await stale();assert.equal(response.status,401);assert.equal(response.headers.get('set-cookie'),null);
 assert.equal((await post('notification-target',{target})).status,401);
 assert.equal((await post('login',{password:'wrong'})).status,401);
 sid=(await post('login',{password:'original'})).headers.get('set-cookie').split(';')[0];
 response=await post('notification-target',{target},sid);
 assert.equal(response.status,200);assert.equal(response.headers.get('set-cookie'),null);
 assert.deepEqual(await response.json(),{ok:true,account,phone});
 assert.equal((await post('notification-target',{target},sid,'http://wrong.test')).status,403);
 assert.equal((await post('notification-target',{target:target+'x'},sid)).status,404);
 assert.equal((await post('password',{current:'original',password:'updated'},sid)).status,200);
 assert.equal((await post('notification-target',{target},sid)).status,401);
 sid=(await post('login',{password:'updated'})).headers.get('set-cookie').split(';')[0];
 assert.deepEqual(await (await post('notification-target',{target},sid)).json(),{ok:true,account,phone});
});

test('reception presentation settings are versioned, account-specific and used by both simulation paths',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-reception-copy-'));
 const service=createServer({nativeLoader:async()=>{},dataDir:dir,port:0,bindHost:'127.0.0.1'});
 const base='http://127.0.0.1:'+await service.listen();
 t.after(async()=>{await new Promise(r=>service.server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 let cookie='';
 const request=(route,data)=>fetch(base+'/api/'+route,{headers:{Cookie:cookie,...(data===undefined?{}:{Origin:base,'Content-Type':'application/json'})},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
 assert.equal((await request('reception-presentation')).status,401);
 await request('setup',{password:'pw'});cookie=(await request('login',{password:'pw'})).headers.get('set-cookie').split(';')[0];
 const a='?account='+await createScan(request),b='?account='+await createScan(request,'Other');
 assert.equal((await request('rules'+a,{rules})).status,200);
 const initial=await (await request('reception-presentation'+a)).json();
 const settings={order:['one','two'],locales:{en:{welcome:'Welcome from account A.',email:'Business email reply'}}};
 const updated=await (await request('reception-presentation'+a,{version:initial.version,settings})).json();
 assert.deepEqual(updated.settings,settings);
 assert.equal((await request('reception-presentation'+a,{version:initial.version,settings:{}})).status,409);
 assert.deepEqual((await (await request('reception-presentation'+b)).json()).settings,{order:[],locales:{}});
 const simple=await (await request('simulate'+a,{messages:['Hello','Email']})).json();
 assert.match(simple.turns[0].reply,/Welcome from account A\./);
 assert.equal(simple.turns[1].reply,'Business email reply');
 const combined=await (await request('simulate'+a,{messages:['Hello','Email'],compareAI:true})).json();
 assert.deepEqual(combined.turns,simple.turns);
 assert.deepEqual(combined.comparison.local,simple.turns[0]);
 const smart=await (await request('intent-preview'+a,{message:'Email'})).json();
 assert.equal(smart.turn.reply,'Business email reply');assert.equal(smart.semanticState,'local');
 assert.equal((await request('whatsapp'+a,{kind:'native',label:'Renamed',enabled:false})).status,200);
 assert.deepEqual((await (await request('reception-presentation'+a)).json()).settings,settings);
});

test('a hot update separates UI paths even when a proxy caches unversioned scripts',async t=>{
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-webassets-'));
 t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 async function paths(version){
  const service=createServer({dataDir,version,port:0});
  const base='http://127.0.0.1:'+await service.listen();
  try{
   const home=await fetch(base);
   assert.match(home.headers.get('cache-control'),/no-store/);
   const html=await home.text();
   assert.match(html,/id="transfer-unassign"/);
   const urls=[...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(m=>m[1]);
   assert.deepEqual(urls.map(url=>path.basename(url)).sort(),['sales-templates.js','ui.css','ui.js']);
   for(const url of urls){
    assert.match(url,/^\/assets\/[0-9a-f]{20}\/[^/]+$/);
    const asset=await fetch(base+url);
    assert.equal(asset.status,200);
    assert.ok(asset.headers.get('content-type').startsWith(url.endsWith('.js')?'text/javascript':'text/css'));
    const body=await asset.text();
    assert.equal(body,fs.readFileSync(path.join(__dirname,'../src',path.basename(url)),'utf8'));
    assert.equal(await (await fetch(base+'/'+path.basename(url))).text(),body);
   }
   assert.notEqual((await fetch(base+path.dirname(urls[0])+'/server.cjs')).status,200);
   return urls;
  }finally{service.stopEvents();await new Promise(resolve=>service.server.close(resolve));}
 }
 const before=await paths('0.2.9'),after=await paths('0.2.10');
 assert.ok(after.every(url=>!before.includes(url)));
 assert.deepEqual(await paths('0.2.10'),after);
});
