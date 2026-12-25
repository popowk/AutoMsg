'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createNotificationLinks,shortLocator,validNotificationToken}=require('../src/notification-links.cjs');
const {createServer}=require('../src/server.cjs');
const origin='http://localhost:8765';
function scratch(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-short-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;
}
test('22-character codes have independent lifetimes and retain only a non-login target on disk',t=>{
 const targetFile=path.join(scratch(t),'links.sqlite'),key=crypto.randomBytes(32);
 const notification={enabled:true,loginLink:true,loginLinkMinutes:30,secondary:{enabled:true,loginLink:true,loginLinkMinutes:5}};
 let time=0;
 const make=()=>createNotificationLinks({getConfig:()=>({password:{},notification}),activeAccount:()=>true,getOrigin:()=>origin,getTargetKey:()=>key,targetFile,now:()=>time});
 let links=make();
 try{
  const row={account:'business-account',phone:'lid:1234567890123456'};
  const issue=slot=>{
   const url=links.issue(row.account,row.phone,slot);
   assert.equal(url.length,origin.length+24);assert.equal(url.split('#')[0],origin+'/');
   const code=new URL(url).hash.slice(1);assert.ok(validNotificationToken(code));assert.equal(Buffer.from(code,'base64url').length,16);return code;
  };
  const first=issue('primary'),second=issue('secondary'),third=issue('primary'),locator=shortLocator(first);
  assert.notEqual(first,third);assert.equal(validNotificationToken(first.slice(0,-1)+'b'),false);
  assert.equal(links.consume(first,origin,false),null);assert.equal(links.consume(first,origin+'x',true),null);
  assert.equal(links.consume(locator,origin,true),null);
  assert.deepEqual(links.consume(first,origin,true),row);assert.equal(links.consume(first,origin,true),null);
  time=300000;links.sweep();assert.equal(links.size(),1);assert.equal(links.consume(second,origin,true),null);
  assert.deepEqual(links.resolve(shortLocator(second)),row);
  links.close();
  const bytes=fs.readFileSync(targetFile);
  for(const value of [first,second,third,row.account,row.phone])assert.equal(bytes.includes(value),false);
  links=make();assert.equal(links.consume(third,origin,true),null);
  assert.equal(links.issuedAt(third,origin,true,row),0);
  assert.equal(links.issuedAt(third,origin+'x',true,row),null);
  assert.equal(links.issuedAt(second,origin,true,row),null);
  assert.deepEqual(links.resolve(locator),row);assert.deepEqual(links.resolve(shortLocator(third)),row);
  assert.equal(links.resolve(shortLocator('A'.repeat(22))),null);
  const revoked=issue('primary');links.clear();assert.equal(links.consume(revoked,origin,true),null);
  assert.deepEqual(links.resolve(shortLocator(revoked)),row);
  assert.equal(links.issuedAt(revoked,origin,true,row),null);
 }finally{links.close();}
});
test('if the local index cannot open, notifications keep working with self-contained links',t=>{
 const links=createNotificationLinks({getConfig:()=>({password:{},notification:{enabled:true,loginLink:true}}),activeAccount:()=>true,getOrigin:()=>origin,getTargetKey:()=>Buffer.alloc(32,11),targetFile:scratch(t)});
 try{
  const [,token,target]=/^#c=([\w-]{43})\.(v1\.[\w-]+)$/.exec(new URL(links.issue('A','12345')).hash);
  assert.deepEqual(links.consume(token,origin,true,links.resolve(target)),{account:'A',phone:'12345'});
 }finally{links.close();}
});
test('webhook short links never create a session and only valid tokens assign the exact customer',async t=>{
 const dataDir=scratch(t),send=globalThis.fetch,notifications=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  if(String(url)!=='https://example.invalid/notification')throw Error('unexpected external request');
  notifications.push(JSON.parse(opts.body));return Response.json({ok:true});
 });
 const service=createServer({dataDir,port:0,bindHost:'127.0.0.1'}),base='http://localhost:'+await service.listen();
 const post=(route,value,cookie='')=>send(base+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:base,Cookie:cookie},body:JSON.stringify(value)});
 try{
  await post('setup',{password:'fixture'});
  const login=await post('login',{password:'fixture'}),cookie=login.headers.get('set-cookie').split(';')[0];
  const account='12345',phone='123456789',secret='test-secret';
  assert.equal((await post('whatsapp',{kind:'cloud',phone:account,version:'v25.0',token:'test',secret,verifyToken:'verify',enabled:false},cookie)).status,200);
  assert.equal((await post('notification',{enabled:true,loginLink:true,loginLinkMinutes:1440,format:'json',url:'https://example.invalid/notification'},cookie)).status,200);
  const messages=[{id:'fixture',from:phone,type:'text',timestamp:String(Math.floor(Date.now()/1000)),text:{body:'Please quote a camera'}}];
  const raw=JSON.stringify({object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:account},messages}}]}]});
  const signature='sha256='+crypto.createHmac('sha256',secret).update(raw).digest('hex');
  assert.equal((await send(base+'/webhook/whatsapp',{method:'POST',headers:{'Content-Type':'application/json','X-Hub-Signature-256':signature},body:raw})).status,200);
  for(let i=0;i<100&&!notifications.length;i++)await new Promise(r=>setTimeout(r,30));
  assert.equal(notifications.length,1);assert.equal(notifications[0].chat_link_valid_minutes,10080);
  const token=new URL(notifications[0].chat_url).hash.slice(1),target=shortLocator(token);
  assert.equal(token.length,22);assert.ok(target);
  assert.equal((await post('notification-login',{token,target})).status,401);
  assert.equal((await post('notification-target',{target})).status,401);
  const signed=await post('notification-login',{token},cookie);
  assert.deepEqual(await signed.json(),{ok:true,account,phone});assert.equal(signed.headers.get('set-cookie'),null);
  const first=await post('notification-login',{token});
  assert.equal(first.status,401);assert.equal(first.headers.get('set-cookie'),null);
  const replay=await post('notification-login',{token});
  assert.equal(replay.status,401);assert.equal(replay.headers.get('set-cookie'),null);
  assert.deepEqual(await replay.json(),{error:'请先登录'});
  const actor={username:'sales',password:'test',role:'operator'};
  const {users}=await (await post('users',actor,cookie)).json(),id=users[1].id;
  const operator=(await post('login',actor)).headers.get('set-cookie').split(';')[0];
  assert.equal((await post('notification-target',{target},operator)).status,403);
  assert.equal((await post('notification-login',{token,target},operator)).status,403);
  const other={...actor,username:'second'};
  const created=await (await post('users',other,cookie)).json();
  const secondId=created.users.find(u=>u.username===other.username).id;
  const secondCookie=(await post('login',other)).headers.get('set-cookie').split(';')[0];
  const sessions=[operator,secondCookie],ids=[id,secondId];
  const result=await Promise.all(sessions.map(s=>post('notification-login',{token},s)));
  const winner=result.findIndex(r=>r.status===200),loser=1-winner;
  assert.deepEqual(result.map(r=>r.status).sort(),[200,403]);
  const assigned=await result[winner].json();
  assert.equal(assigned.assigned,true);assert.equal(assigned.phone,phone);assert.equal(assigned.account,account);
  const denied={error:'权限已分配，请管理员重新分配'};
  assert.deepEqual(await result[loser].json(),denied);
  for(const s of [sessions[winner],cookie]){
   assert.deepEqual(await (await post('notification-login',{token},s)).json(),{ok:true,account,phone});
   assert.equal((await post('notification-target',{target},s)).status,200);
  }
  assert.equal((await post('assignments',{id:ids[winner],account,phone,enabled:false},cookie)).status,200);
  for(const s of sessions)assert.deepEqual(await (await post('notification-login',{token},s)).json(),denied);
  assert.equal((await post('assignments',{id:ids[loser],account,phone,enabled:true},cookie)).status,200);
  assert.deepEqual(await (await post('notification-login',{token},sessions[loser])).json(),{ok:true,account,phone});
  assert.equal((await post('notification-target',{target},sessions[winner])).status,403);
  assert.equal((await post('notification-login',{token:target})).status,401);
  assert.deepEqual(await (await post('notification-target',{target},cookie)).json(),{ok:true,account,phone});
  const domain='https://chat.example.test:8443';
  assert.equal((await post('web-origin',{origin:domain},cookie)).status,200);
  const second=raw.replace('fixture','next-contact').replace(phone,'987654321');
  const hmac='sha256='+crypto.createHmac('sha256',secret).update(second).digest('hex');
  assert.equal((await send(base+'/webhook/whatsapp',{method:'POST',headers:{'Content-Type':'application/json','X-Hub-Signature-256':hmac},body:second})).status,200);
  for(let i=0;i<100&&notifications.length<2;i++)await new Promise(r=>setTimeout(r,30));
  assert.equal(new URL(notifications[1].chat_url).origin,domain);
 }finally{await new Promise(resolve=>service.server.close(resolve));}
});

test('seven-day automatic assignment expires independently from the persistent chat destination',t=>{
 let clock=1000;
 const targetFile=path.join(scratch(t),'links.sqlite'),row={account:'12345',phone:'987654321'};
 const settings={enabled:true,loginLink:true,loginLinkMinutes:1440};
 const make=()=>createNotificationLinks({targetFile,getConfig:()=>({password:{},notification:settings}),getOrigin:()=>origin,activeAccount:()=>true,getTargetKey:()=>Buffer.alloc(32,12),now:()=>clock});
 let links=make();
 const token=new URL(links.issue(row.account,row.phone)).hash.slice(1);
 links.close();links=make();
 try{
  clock+=7*86400000-1;
  assert.equal(links.issuedAt(token,origin,true,row),1000);
  clock++;
  assert.equal(links.issuedAt(token,origin,true,row),null);
  assert.deepEqual(links.resolve(shortLocator(token)),row);
 }finally{links.close();}
});
