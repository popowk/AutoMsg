'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{createWorkbench}=require('../src/workbench.cjs');
test('copy across pages keeps only ordered original text from the selected contact',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE contacts(phone TEXT PRIMARY KEY); CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT,received INTEGER,body TEXT,state TEXT,reply TEXT DEFAULT '',reply_media_id TEXT DEFAULT '',attachment TEXT DEFAULT '',translation TEXT DEFAULT 'PRIVATE_TRANSLATION');");
  const workbench=createWorkbench(db,{getSettings:()=>null,now:()=>0,media:{}});
  db.exec("INSERT INTO contacts(phone) VALUES('123'),('456'),('empty')");
  const inMsg=db.prepare('INSERT INTO messages(id,phone,received,body,state,reply,reply_media_id,attachment,unread) VALUES(?,?,?,?,?,?,?,?,1)');
  const outMsg=db.prepare('INSERT INTO outgoing(id,phone,created,state,body,media_id,attachment) VALUES(?,?,?,?,?,?,?)');
  for(let i=1;i<=230;i++)inMsg.run('id'+i,'123',i,'line '+i,'history','','','');
  inMsg.run('chat','123',231,' سلام\nbonjour  ','sent','[附件] private-name.pdf\nHere is our brochure','asset','');
  inMsg.run('dupe','123',234,'What price?','cooldown','Unsent template','','');
  inMsg.run('voice','123',236,'Generated transcript','recognized','','',JSON.stringify({kind:'audio',raw:'privateRaw'}));
  inMsg.run('photo','123',237,'','history','','',JSON.stringify({kind:'image',caption:'我的安装位置',name:'private.png'}));
  inMsg.run('call','123',238,'Call descriptor','call_received','','','{"kind":"voice_call"}');
  outMsg.run('auto','123',233,'sent','A human reply','','');
  outMsg.run('device','123',239,'device_history','[附件] other.pdf\nDevice caption','','{"kind":"document","caption":"Device caption"}');
  outMsg.run('inflight','123',240,'uncertain','Not confirmed','','');
  outMsg.run('other','456',240,'sent','Other customer','','');
  const result=workbench.conversationOriginal('123');
  assert.equal(result.count,236);
  assert.match(result.text,/^客户：line 1\n\n客户：line 2/);
  assert.ok(result.text.endsWith('客户：line 230\n\n客户： سلام\nbonjour  \n\n我方：Here is our brochure\n\n我方：A human reply\n\n客户：What price?\n\n客户：我的安装位置\n\n我方：Device caption'));
  assert.doesNotMatch(result.text,/private|PRIVATE|Unsent|Other customer|Not confirmed|transcript|Call descriptor/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM messages WHERE phone='123' AND unread=1").get().n,235);
  assert.deepEqual(workbench.conversationOriginal('empty'),{text:'',count:0});
  assert.equal(workbench.conversationOriginal('missing'),null);
  inMsg.run('big','123',241,'国'.repeat(710000),'history','','','');
  assert.deepEqual(workbench.conversationOriginal('123'),{tooLarge:true});
 }finally{db.close();}
});
test('conversation original endpoint needs login and explicit account; reads do not mark messages',async()=>{
 const {createServer}=require('../src/server.cjs');
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-conversation-copy-'));
 const host=createServer({dataDir:dir,bindHost:'127.0.0.1',port:0});
 const base='http://127.0.0.1:'+await host.listen();
 let cookie='';
 const request=(route,data)=>fetch(base+'/api/'+route,{headers:{Cookie:cookie,...(data===undefined?{}:{Origin:base,'Content-Type':'application/json'})},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
 try{
  const endpoint='conversation-original?phone=789&account=12345';
  assert.equal((await request(endpoint)).status,401);
  assert.equal((await request('setup',{password:'fixture'})).status,200);
  cookie=(await request('login',{password:'fixture'})).headers.get('set-cookie').split(';')[0];
  for(const phone of ['12345','67890'])assert.equal((await request('whatsapp',{kind:'cloud',phone,version:'v25.0',token:'fixture',secret:'fixture',verifyToken:'fixture',enabled:false})).status,200);
  for(const [account,message] of [['12345','Selected original'],['67890','Different account']]){
   assert.equal((await request('conversation-original?phone=789&account='+account)).status,404);
   const file=fs.readdirSync(dir).find(f=>f==='messages-'+account+'.sqlite')||(account==='12345'?'messages.sqlite':'');
   const db=new DatabaseSync(path.join(dir,file));
   try{
    db.prepare("INSERT INTO contacts(phone,name,updated) VALUES('789','Test customer',1000)").run();
    db.prepare("INSERT INTO messages(id,phone,name,received,body,state,unread) VALUES('copy-test','789','Test customer',1000,?,'history',1)").run(message);
   }finally{db.close();}
  }
  const response=await request(endpoint);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{count:1,text:'客户：Selected original'});
  assert.deepEqual(await(await request('conversation-original?phone=789&account=67890')).json(),{count:1,text:'客户：Different account'});
  assert.equal((await request('conversation-original?phone=789')).status,404);
  assert.equal((await(await request('unread?account=12345')).json()).messages,1);
 }finally{await new Promise(resolve=>host.server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});}
});
