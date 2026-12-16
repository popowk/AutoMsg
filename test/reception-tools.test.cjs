'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {simulate}=require('../src/reception-tools.cjs'),{createReception,extract}=require('../src/whatsapp.cjs'),{download}=require('../src/inbound-media.cjs');
test('simulate conversation without sending',()=>{
 const rules=[{id:'r',intent:'buy',mode:'contains',keywords:['buy'],priority:1,reply:'Hi',steps:[{field:'quantity',type:'number',question:'Quantity?'}],completion:'Done',handoff:true}];
 const r=simulate(rules,['buy','abc','100','hi']);assert.equal(r[1].state,'invalid');assert.equal(r[2].state,'handoff');assert.equal(r[2].fields[0].value,'100');assert.equal(r[3].state,'paused');
});
test('quick replies and log cleanup retain message history',async()=>{
 const clock=Date.now(),s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,phone:'12345',version:'v25.0',token:'x'}),getRules:()=>[{id:'r',intent:'x',keywords:['hi'],priority:1,mode:'contains',reply:'hello'}],fetchImpl:async()=>({ok:false,status:403,json:async()=>({})})});
 s.utilities.setQuick([{id:'a',title:'Hello',body:'Hi'}]);assert.equal(s.utilities.quick()[0].body,'Hi');assert.equal(s.utilities.retention(),7);
 s.enqueue([{id:'m1',from:'123456789',name:'A',text:'hi',timestamp:clock}]);await new Promise(r=>setImmediate(r));assert.equal(s.utilities.logs().length,1);assert.ok(s.utilities.tasks().some(row=>row.stage==='delivery'&&row.state==='failed'&&row.duration_ms>=0));assert.ok(s.utilities.tasks().some(row=>row.stage==='reception'&&row.state==='failed'));s.utilities.clean(true);assert.equal(s.utilities.tasks().length,0);assert.equal(s.utilities.logs().length,0);assert.equal(s.summary().messages.length,1);s.close();
});
test('media metadata and trusted download only',async()=>{
 const payload={object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:'12345'},messages:[{id:'m1',from:'123456789',type:'document',timestamp:'1800000000',document:{id:'123456',filename:'file.pdf',mime_type:'application/pdf'}}]}}]}]};
 const asset=extract(payload,'12345')[0].attachment;assert.equal(asset.name,'file.pdf');
 const settings={phone:'12345',version:'v25.0',token:'test'};
 await assert.rejects(download(settings,asset,async()=>({ok:true,json:async()=>({url:'https://example.com/file'})})),/地址无效/);
 const file=await download(settings,asset,async url=>url.startsWith('https://graph.facebook.com')?{ok:true,json:async()=>({url:'https://lookaside.fbsbx.com/file',mime_type:'application/pdf'})}:new Response('PDF'));
 assert.equal(file.data.toString(),'PDF');
});


test('semantic first-message preview uses local rules first and never sends WhatsApp replies',async()=>{
 const {previewIntent}=require('../src/reception-tools.cjs'),{SAMPLES}=require('../src/cloud-intent.cjs');
 const rules=[{id:'p',intent:'Purchase',priority:10,mode:'contains',keywords:['buy'],reply:'Which product?'}],settings={enabled:true,key:'test'},lookup=new Map(Object.values(SAMPLES).flatMap((items,i)=>items.map(t=>[t,i])));let calls=0;
 const fetchImpl=async(url,opts)=>{calls++;assert.match(url,/embeddings$/);const {input}=JSON.parse(opts.body);return Response.json({data:input.map((t,index)=>({index,embedding:Array.from({length:1024},(_,i)=>i===(lookup.get(t)??0)?1:0)}))});};
 assert.equal((await previewIntent(rules,'buy cameras',settings,{fetchImpl})).semanticState,'local');assert.equal(calls,0);
 assert.equal((await previewIntent(rules,'Some other request',null,{fetchImpl})).semanticState,'disabled');assert.equal(calls,0);
 const value=await previewIntent(rules,'Some other request',settings,{fetchImpl});assert.equal(value.semanticState,'matched');assert.equal(value.turn.intent,'Purchase');assert.equal(value.turn.reply,'Which product?');assert.ok(calls>0);
});


test('common multilingual thanks do not call cloud intent recognition',async()=>{
 const {previewIntent}=require('../src/reception-tools.cjs');const rules=[{id:'x',intent:'Purchase',mode:'contains',priority:1,keywords:['buy'],reply:'Buy?'}];
 for(const message of ['thank you very much','terima kasih','ধন্যবাদ','धन्यवाद','शुक्रिया','شکریہ','ठीक है','ٹھیک ہے','merci beaucoup']){const result=await previewIntent(rules,message,{enabled:true,key:'test'},{fetchImpl:async()=>{throw Error('should not call provider');}});assert.equal(result.semanticState,'local',message);}
});

test('AI-first preview may correct a standard quick keyword match, but respects explicit requests and local fallback',async()=>{
 const {previewIntent,simulate}=require('../src/reception-tools.cjs'),{SAMPLES}=require('../src/cloud-intent.cjs');
 const rules=[{id:'p',intent:'Purchase',priority:10,mode:'contains',receptionMode:'quick',keywords:['price','buy','purchase'],reply:'Sales',handoff:true},{id:'o',intent:'OEM/ODM',priority:10,mode:'contains',receptionMode:'quick',keywords:['OEM'],reply:'Customization',handoff:true},{id:'s',intent:'Support',priority:10,mode:'contains',receptionMode:'quick',keywords:['password'],reply:'Support contact',handoff:true}];
 const clock=1800000000000,semantic={intent:'oem',score:.95,margin:.3};
 const message='Please send a price for this arrangement';
 assert.equal(simulate(rules,[message],{clock})[0].intent,'Purchase');
 const ai=simulate(rules,[message],{clock,semantic,preferSemantic:true})[0];assert.equal(ai.intent,'OEM/ODM');assert.equal(ai.reason.kind,'cloud_intent');
 assert.equal(simulate(rules,['I forgot my password'],{clock,semantic,preferSemantic:true})[0].intent,'Support');
 assert.notEqual(simulate(rules,['不采购整板'],{clock,semantic:{intent:'purchase'},preferSemantic:true})[0].intent,'Purchase');
 assert.equal(simulate(rules,[message],{clock,semantic})[0].intent,'Purchase');
 const lookup=new Map(Object.values(SAMPLES).flatMap((items,i)=>items.map(t=>[t,i])));
 const fetchImpl=async(url,opts)=>{const {input}=JSON.parse(opts.body);return Response.json({data:input.map((t,index)=>({index,embedding:Array.from({length:1024},(_,i)=>i===(lookup.get(t)??5)?1:0)}))});};
 const result=await previewIntent(rules,message,{enabled:true,key:'test',priority:'ai'},{fetchImpl,clock});
 assert.equal(result.semanticState,'matched');assert.equal(result.turn.intent,'OEM/ODM');
 const fallback=await previewIntent(rules,message,{enabled:true,key:'test',priority:'ai'},{fetchImpl:async()=>{throw Error('offline');},clock});
 assert.equal(fallback.turn.intent,'Purchase');
});

test('rule audit flags shared keywords and missing quick translations or catalog attachments',()=>{
 const {auditRules}=require('../src/reception-tools.cjs');
 const rules=[{id:'a',intent:'Purchase',mode:'contains',keywords:['Price'],priority:1,receptionMode:'quick',reply:'Sales',handoff:true},{id:'b',intent:'Support',mode:'contains',keywords:['price'],priority:1,receptionMode:'quick',reply:'Support'},{id:'c',intent:'Disabled',mode:'contains',keywords:['price'],priority:1,reply:'Disabled',enabled:false}];
 const result=auditRules(rules);
 assert.ok(result.issues.some(x=>x.kind==='keyword_overlap'&&x.priorityTie&&x.keyword==='price'));
 assert.ok(result.issues.some(x=>x.kind==='missing_locale'&&x.rule==='Purchase'&&x.languages.includes('bn')));
 assert.ok(result.issues.some(x=>x.kind==='missing_pdf'&&x.rule==='Purchase'));
 assert.ok(!JSON.stringify(result).includes('Disabled'));
});

test('intent correction audit stores only bounded label and score metadata and follows log cleanup',()=>{
 const s=createReception({file:':memory:',now:()=>1800000000000,getSettings:()=>({enabled:false}),getRules:()=>[]});
 try{
  s.utilities.recordCorrection('Purchase','OEM/ODM',{kind:'cloud_intent',language:'en',semantic:{score:.8,margin:.2},body:'private client request',phone:'123456789'});
  s.utilities.recordCorrection('Support','Support',{kind:'match'});
  const audit=s.utilities.corrections();assert.equal(audit.rows.length,1);assert.equal(audit.rows[0].source,'ai');assert.equal(audit.rows[0].score,.8);assert.equal(audit.totals[0].count,1);
  assert.doesNotMatch(JSON.stringify(audit),/private client request|123456789/);
  s.utilities.clean(true);assert.equal(s.utilities.corrections().rows.length,0);
 }finally{s.close();}
});


test('rule audit detects configured alias collisions without treating exact or disabled rules as expanding aliases',()=>{
 const {auditRules}=require('../src/reception-tools.cjs');
 const make=(id,intent,keyword,extra={})=>({id,intent,keywords:[keyword],priority:1,mode:'contains',reply:'Reply',...extra});
 const result=auditRules([make('a','Sales A','buy'),make('b','Sales B','purchase'),make('c','Exact','purchasing',{mode:'exact'}),make('d','Disabled','comprar',{enabled:false})]);
 const aliases=result.issues.filter(x=>x.alias);
 assert.equal(aliases.length,1);
 assert.equal(aliases[0].keyword,'buy / purchase');
 assert.equal(aliases[0].priorityTie,true);
 assert.doesNotMatch(JSON.stringify(aliases),/Exact|Disabled/);
});


test('quick replies support validated language labels and retain legacy universal entries',()=>{
 const s=createReception({file:':memory:',now:()=>1800000000000,getSettings:()=>({enabled:false}),getRules:()=>[]});
 try{
  const items=[{id:'a',title:'A',body:'Legacy'},{id:'b',title:'B',body:'ধন্যবাদ',language:'bn'},{id:'c',title:'C',body:'धन्यवाद',language:'ne'}];
  s.utilities.setQuick(items);
  assert.deepEqual(s.utilities.quick().map(r=>r.language),['','bn','ne']);
  assert.throws(()=>s.utilities.setQuick([{...items[0],language:'invalid'}]),/快捷话术无效/);
  assert.deepEqual(s.utilities.quick().map(r=>r.body),items.map(r=>r.body));
 }finally{s.close();}
});


test('simulation uses the same phone-country attribution as live reception without guessing shared calling codes',()=>{
 const message='Do you have a local distributor?';
 const known=simulate([],[message],{phone:'+8801700000000'})[0];
 assert.equal(known.state,'handoff');
 assert.ok(known.fields.some(f=>f.field==='Phone country (unconfirmed)'&&f.value==='Bangladesh'));
 assert.match(known.reply,/check for a suitable distributor/);
 for(const phone of ['', '+12025550100']){
  const unknown=simulate([],[message],{phone})[0];
  assert.equal(unknown.state,'handoff');
  assert.match(unknown.reply,/country and city/);
  assert.ok(!unknown.fields.some(f=>f.field==='Phone country (unconfirmed)'));
 }
 assert.throws(()=>simulate([],[message],{phone:'bad'}),/模拟号码/);
});


test('log trimming retains newest IDs and secondary webhook errors are independently recorded',()=>{
 const {DatabaseSync}=require('node:sqlite'),{createUtilities}=require('../src/reception-tools.cjs'),db=new DatabaseSync(':memory:');
 const clock=Date.now();
 try{
  db.exec("CREATE TABLE messages(id TEXT PRIMARY KEY,received INTEGER,state TEXT,error TEXT); CREATE TABLE outgoing(id TEXT PRIMARY KEY,created INTEGER,state TEXT,error TEXT); CREATE TABLE notifications(message_id TEXT PRIMARY KEY,state TEXT,error TEXT); CREATE TABLE notifications_secondary(message_id TEXT PRIMARY KEY,state TEXT,error TEXT)");
  db.prepare("INSERT INTO messages VALUES('m',?,'sent','')").run(clock);
  db.exec("INSERT INTO notifications_secondary VALUES('m','failed','HTTP 503')");
  const u=createUtilities(db,()=>clock);
  assert.equal(u.logs().filter(r=>r.source==='webhook_secondary').length,1);
  createUtilities(db,()=>clock);
  assert.equal(u.logs().filter(r=>r.source==='webhook_secondary').length,1);
  db.exec("UPDATE notifications_secondary SET state='pending'; UPDATE notifications_secondary SET state='interrupted'");
  assert.equal(u.logs().filter(r=>r.source==='webhook_secondary').length,2);
  db.exec("WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<2050) INSERT INTO intent_corrections(id,time,predicted,corrected,source,language) SELECT i*2,0,'a','b','local','en' FROM seq");
  u.recordCorrection('New','Corrected',{kind:'match'});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM intent_corrections').get().n,2000);
  assert.equal(u.corrections().rows[0].predicted,'New');
  db.exec("WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<10020) INSERT INTO task_log(id,event_id,stage,time,duration_ms,state) SELECT i*2,'m','intent',0,0,'sent' FROM seq");
  for(let i=0;i<100;i++)u.task('new','intent',performance.now(),'sent');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM task_log').get().n,10000);
  u.clean(true);
  assert.equal(u.logs().length,0);assert.equal(u.tasks().length,0);assert.equal(u.corrections().rows.length,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM messages').get().n,1);
 }finally{db.close();}
});


test('repeated intent correction suggestions aggregate retained metadata without changing rules or exposing customer content',()=>{
 const s=createReception({file:':memory:',now:()=>1800000000000,getSettings:()=>({enabled:false}),getRules:()=>[]});
 try{
  for(let i=0;i<3;i++)s.utilities.recordCorrection('Purchase','OEM/ODM',{kind:'cloud_intent',language:'bn',body:'private message',phone:'123456789'});
  s.utilities.recordCorrection('Purchase','OEM/ODM',{kind:'match',language:'bn'});
  s.utilities.recordCorrection('Purchase','OEM/ODM',{kind:'cloud_intent',language:'en'});
  s.utilities.recordCorrection('Support','Purchase',{kind:'match',language:'en'});
  const value=s.utilities.corrections();assert.deepEqual(value.suggestions.map(row=>({...row})),[{predicted:'Purchase',corrected:'OEM/ODM',source:'ai',language:'bn',count:3,lastAt:1800000000000}]);
  assert.doesNotMatch(JSON.stringify(value.suggestions),/private message|123456789/);
  s.utilities.clean(true);assert.deepEqual(s.utilities.corrections().suggestions,[]);
 }finally{s.close();}
});
