'use strict';
const {performance}=require('node:perf_hooks'),assert=require('node:assert/strict');
const {compileRules,matchIntent}=require('../src/rules.cjs');
const {DatabaseSync}=require('node:sqlite'),{statement}=require('../src/sql.cjs');
const rules=Array.from({length:500},(_,i)=>({id:String(i),intent:'intent'+i,reply:'reply',mode:'contains',priority:i,keywords:['keyword-'+i+'-end'],exclusions:['ignore']}));
const inputs=Array.from({length:5000},(_,i)=>'keyword-'+(i%500)+'-end');
const compiled=compileRules(rules);
function measure(fn){const start=performance.now();for(const value of inputs)fn(value);return +(performance.now()-start).toFixed(2);}
for(const input of inputs.slice(0,500))assert.deepEqual(compiled.match(input),matchIntent(input,rules));
const cold=measure(x=>matchIntent(x,rules)),cached=measure(x=>compiled.match(x));
const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE sample(id INTEGER PRIMARY KEY); INSERT INTO sample VALUES(1)');
const uncached=measure(()=>db.prepare('SELECT id FROM sample WHERE id=?').get(1)),prepared=measure(()=>statement(db,'SELECT id FROM sample WHERE id=?').get(1));db.close();
console.log(JSON.stringify({iterations:inputs.length,ruleCount:rules.length,ruleCompileEachMs:cold,ruleReuseMs:cached,ruleSpeedup:+(cold/Math.max(cached,0.001)).toFixed(2),sqlPrepareEachMs:uncached,sqlReuseMs:prepared},null,2));

const {createWorkbench,periods}=require('../src/workbench.cjs');
const statsDb=new DatabaseSync(':memory:');
statsDb.exec('CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT NOT NULL,received INTEGER NOT NULL,state TEXT NOT NULL,unread INTEGER NOT NULL DEFAULT 0)');
const statsNow=Date.now(),stats= createWorkbench(statsDb,{getSettings:()=>null,fetchImpl:globalThis.fetch,now:()=>statsNow,media:{get:()=>null}});
const putMessage=statsDb.prepare('INSERT INTO messages(id,phone,received,state,referral) VALUES(?,?,?,?,?)'),putOutgoing=statsDb.prepare("INSERT INTO outgoing(id,phone,body,created,state) VALUES(?,?,?,'sent')".replace(",'sent')",",?,'sent')"));
for(let i=0;i<20000;i++){const time=statsNow-(i%180)*86400000;putMessage.run('m'+i,'p'+(i%1000),time,i%9===0?'failed':i%3===0?'sent':'disabled',i%7===0?JSON.stringify({type:'ad'}):i%11===0?'invalid-json':'');if(i%4===0)putOutgoing.run('o'+i,'p'+(i%1000),'reply',time);}
const ranges=periods(statsNow);
const messageSql="SELECT COUNT(*) AS messages,COUNT(DISTINCT phone) AS customers,COUNT(DISTINCT CASE WHEN CASE WHEN json_valid(referral) THEN json_extract(referral,'$.type')='ad' ELSE 0 END THEN phone END) AS adCustomers,COALESCE(SUM(state='sent'),0) AS automatic,COALESCE(SUM(state IN ('failed','uncertain','interrupted')),0) AS errors FROM messages WHERE received>=? AND received<?";
const outgoingSql="SELECT COUNT(*) AS total FROM outgoing WHERE created>=? AND created<? AND state='sent'";
function legacyStats(){const result={};for(const [key,[from,to]] of Object.entries(ranges)){const m=statement(statsDb,messageSql).get(from,to),manual=statement(statsDb,outgoingSql).get(from,to).total;result[key]={messages:m.messages,customers:m.customers,adCustomers:m.adCustomers,automatic:m.automatic,errors:m.errors,manual};}return result;}
const entries=Object.entries(ranges),messageUnion=entries.map(([key])=>"SELECT '"+key+"' AS period,COUNT(*) AS messages,COUNT(DISTINCT phone) AS customers,COUNT(DISTINCT CASE WHEN CASE WHEN json_valid(referral) THEN json_extract(referral,'$.type')='ad' ELSE 0 END THEN phone END) AS adCustomers,COALESCE(SUM(state='sent'),0) AS automatic,COALESCE(SUM(state IN ('failed','uncertain','interrupted')),0) AS errors FROM messages WHERE received>=? AND received<?").join(' UNION ALL '),outgoingUnion=entries.map(([key])=>"SELECT '"+key+"' AS period,COUNT(*) AS manual FROM outgoing WHERE created>=? AND created<? AND state='sent'").join(' UNION ALL ');
function unionStats(){const m=statement(statsDb,messageUnion).all(...entries.flatMap(([,range])=>range)),o=statement(statsDb,outgoingUnion).all(...entries.flatMap(([,range])=>range)),manual=new Map(o.map(x=>[x.period,x.manual]));return Object.fromEntries(m.map(x=>[x.period,{messages:x.messages,customers:x.customers,adCustomers:x.adCustomers,automatic:x.automatic,errors:x.errors,manual:manual.get(x.period)}]));}
function aggregateStats(){
 const messageFields=[],messageArgs=[],outgoingFields=[],outgoingArgs=[];
 for(const [key,[from,to]] of entries){
  const range='received>=? AND received<?';
  messageFields.push('COUNT(CASE WHEN '+range+' THEN 1 END) AS '+key+'_messages','COUNT(DISTINCT CASE WHEN '+range+' THEN phone END) AS '+key+'_customers',"COUNT(DISTINCT CASE WHEN "+range+" AND CASE WHEN json_valid(referral) THEN json_extract(referral,'$.type')='ad' ELSE 0 END THEN phone END) AS "+key+'_adCustomers',"COALESCE(SUM(CASE WHEN "+range+" AND state='sent' THEN 1 ELSE 0 END),0) AS "+key+'_automatic',"COALESCE(SUM(CASE WHEN "+range+" AND state IN ('failed','uncertain','interrupted') THEN 1 ELSE 0 END),0) AS "+key+'_errors');
  for(let i=0;i<5;i++)messageArgs.push(from,to);
  outgoingFields.push("COALESCE(SUM(CASE WHEN created>=? AND created<? AND state='sent' THEN 1 ELSE 0 END),0) AS "+key+'_manual');outgoingArgs.push(from,to);
 }
 const [from,to]=ranges.all,m=statement(statsDb,'SELECT '+messageFields.join(',')+' FROM messages WHERE received>=? AND received<?').get(...messageArgs,from,to),o=statement(statsDb,'SELECT '+outgoingFields.join(',')+' FROM outgoing WHERE created>=? AND created<?').get(...outgoingArgs,from,to);
 return Object.fromEntries(entries.map(([key])=>[key,{messages:m[key+'_messages'],customers:m[key+'_customers'],adCustomers:m[key+'_adCustomers'],automatic:m[key+'_automatic'],errors:m[key+'_errors'],manual:o[key+'_manual']}]));
}
const normalizeStats=value=>Object.fromEntries(Object.entries(value).map(([key,row])=>[key,{...row}]));
assert.deepEqual(normalizeStats(stats.stats()),legacyStats());assert.deepEqual(unionStats(),legacyStats());assert.deepEqual(aggregateStats(),legacyStats());
const timeStats=fn=>{for(let i=0;i<5;i++)fn();const t=performance.now();for(let i=0;i<50;i++)fn();return +(performance.now()-t).toFixed(2);};
const legacyMs=timeStats(legacyStats),productionMs=timeStats(()=>stats.stats()),aggregateMs=timeStats(aggregateStats),unionMs=timeStats(unionStats);
console.log(JSON.stringify({statistics:{iterations:50,legacyCachedMs:legacyMs,productionIndexedUnionMs:productionMs,fullScanAggregateMs:aggregateMs,indexedUnionReferenceMs:unionMs,productionSpeedupVsLegacy:+(legacyMs/Math.max(productionMs,.001)).toFixed(2),aggregateSpeedVsLegacy:+(legacyMs/Math.max(aggregateMs,.001)).toFixed(2),productionStatements:2,productionExecutions:2,legacyStatements:2,legacyExecutions:12}},null,2));
statsDb.close();

const {attribution}=require('../src/customer-attribution.cjs');
const inboxDb=new DatabaseSync(':memory:');
inboxDb.exec("CREATE TABLE contacts(phone TEXT PRIMARY KEY,name TEXT NOT NULL,intent TEXT NOT NULL DEFAULT '',paused INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL); CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT NOT NULL,received INTEGER NOT NULL,state TEXT NOT NULL,unread INTEGER NOT NULL DEFAULT 0); CREATE TABLE leads(phone TEXT PRIMARY KEY,level TEXT NOT NULL DEFAULT 'normal',fields TEXT NOT NULL DEFAULT '[]',completed INTEGER NOT NULL DEFAULT 0)");
const inboxNow=Date.now(),inbox=createWorkbench(inboxDb,{getSettings:()=>null,fetchImpl:globalThis.fetch,now:()=>inboxNow,media:{get:()=>null}});
const addContact=inboxDb.prepare('INSERT INTO contacts(phone,name,intent,paused,updated) VALUES(?,?,?,?,?)'),addMessage=inboxDb.prepare('INSERT INTO messages(id,phone,received,state,unread) VALUES(?,?,?,?,?)');
inboxDb.exec('BEGIN');
for(let i=0;i<10000;i++)addContact.run('p'+String(i).padStart(5,'0'),'Customer '+i,'intent '+(i%20),0,inboxNow-(i%1000)*1000);
for(let i=0;i<20000;i++)addMessage.run('i'+i,'p'+String(i%10000).padStart(5,'0'),inboxNow-(i%180)*86400000,'disabled',i%3===0?1:0);
inboxDb.exec('COMMIT');
const inboxSql="WITH unread_counts AS (SELECT phone,COUNT(*) AS unread FROM messages WHERE unread=1 GROUP BY phone) SELECT c.*,0 AS pending_manual,NULL AS pending_since,COALESCE(u.unread,0) AS unread,COALESCE(l.level,'normal') AS level,COALESCE(l.fields,'[]') AS fields,COALESCE(l.completed,0) AS completed,COALESCE(p.tags,'[]') AS tags,COALESCE(p.note,'') AS note,COALESCE(p.stage,'new') AS stage,COALESCE(p.owner,'') AS owner FROM contacts c LEFT JOIN unread_counts u ON u.phone=c.phone LEFT JOIN leads l ON l.phone=c.phone LEFT JOIN profiles p ON p.phone=c.phone";
function cteSearch(q='',stage='',level='',page=1,unread=false){const t=String(q||'').trim().slice(0,100),offset=(Math.max(1,Math.min(10000,Number(page)||1))-1)*50;return statement(inboxDb,inboxSql+" WHERE (instr(lower(c.name),lower(?))>0 OR instr(c.phone,?)>0 OR (?<>'' AND instr(c.phone_number,?)>0) OR instr(lower(c.intent),lower(?))>0 OR instr(lower(COALESCE(p.tags,'')),lower(?))>0 OR instr(lower(COALESCE(p.owner,'')),lower(?))>0 OR ?='') AND (?='' OR COALESCE(p.stage,'new')=?) AND (?='' OR COALESCE(l.level,'normal')=?) AND (?=0 OR COALESCE(u.unread,0)>0) ORDER BY unread DESC,c.updated DESC,c.phone LIMIT 50 OFFSET ?").all(t,t,t.replace(/^\+/,''),t.replace(/^\+/,''),t,t,t,t,stage,stage,level,level,unread?1:0,Math.floor(offset)).map(attribution);}
inboxDb.prepare('UPDATE contacts SET phone_number=? WHERE phone=?').run('60123456789','p00042');
const inboxCases=[['+','','',1,false],['  Customer 42  ','','',1,false],['+60123456789','','',1,false],['','','',1,false],['Customer 42','','',1,false],['','','',1,true]];
for(const args of inboxCases)assert.deepEqual(cteSearch(...args),inbox.search(...args));
const inboxTime=fn=>{for(let i=0;i<5;i++)fn();const t=performance.now();for(let i=0;i<50;i++)fn();return +(performance.now()-t).toFixed(2);};
const inboxBench=inboxCases.map(args=>({case:args[0]|| (args[4]?'unread-only':'default-list'),cachedSearchMs:inboxTime(()=>inbox.search(...args)),querySwitchMs:inboxTime(()=>{inbox.search('__invalidate_query__');return inbox.search(...args);}),groupedCteMs:inboxTime(()=>cteSearch(...args))}));
console.log(JSON.stringify({inboxSearch:{contacts:10000,messages:20000,iterations:50,cases:inboxBench}},null,2));
inboxDb.close();

const markDb=new DatabaseSync(':memory:');
markDb.exec('CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT NOT NULL,unread INTEGER NOT NULL DEFAULT 0); CREATE INDEX messages_unread ON messages(phone,unread)');
const markPhone='p00000',markInsert=markDb.prepare('INSERT INTO messages(id,phone,unread) VALUES(?,?,1)');
markDb.exec('BEGIN');for(let i=0;i<20000;i++)markInsert.run('m'+String(i).padStart(5,'0'),'p'+String(i%100).padStart(5,'0'));markDb.exec('COMMIT');
const markIds=Array.from({length:200},(_,i)=>'m'+String(i*100).padStart(5,'0'));
const markOne=statement(markDb,'UPDATE messages SET unread=0 WHERE phone=? AND unread=1 AND id=?');
const markJson=statement(markDb,'UPDATE messages SET unread=0 WHERE phone=? AND unread=1 AND id IN (SELECT value FROM json_each(?))');
const markFixed=statement(markDb,'UPDATE messages SET unread=0 WHERE phone=? AND unread=1 AND id IN ('+Array(200).fill('?').join(',')+')');
const resetMarks=statement(markDb,'UPDATE messages SET unread=1 WHERE phone=? AND id IN (SELECT value FROM json_each(?))');
function markLoop(ids){markDb.exec('BEGIN IMMEDIATE');try{let n=0;for(const id of ids)n+=markOne.run(markPhone,id).changes;markDb.exec('COMMIT');return n;}catch(e){markDb.exec('ROLLBACK');throw e;}}
function markJsonBulk(ids){return markJson.run(markPhone,JSON.stringify(ids)).changes;}
function markFixedBulk(ids){return markFixed.run(markPhone,...ids,...Array(200-ids.length).fill(null)).changes;}
function timeMark(fn,ids){for(let i=0;i<5;i++){resetMarks.run(markPhone,JSON.stringify(ids));assert.equal(fn(ids),ids.length);}const t=performance.now();for(let i=0;i<50;i++){resetMarks.run(markPhone,JSON.stringify(ids));assert.equal(fn(ids),ids.length);}return +(performance.now()-t).toFixed(2);}
const markBench=[1,20,200].map(size=>{const ids=markIds.slice(0,size);return {selected:size,loopMs:timeMark(markLoop,ids),jsonBulkMs:timeMark(markJsonBulk,ids),fixedBulkMs:timeMark(markFixedBulk,ids)};});
console.log(JSON.stringify({markRead:{iterations:50,markBench}},null,2));
markDb.close();


// Measure actual JS-to-SQL crossings for a queue of waiting customers.
const {pendingPhones,pendingStop}=require('../src/sql.cjs');
const queueDb=new DatabaseSync(':memory:');
queueDb.exec("CREATE TABLE messages(phone TEXT,body TEXT,state TEXT,received INTEGER); CREATE INDEX messages_phone ON messages(phone,received); CREATE INDEX messages_pending_phone ON messages(phone,received) WHERE state='pending'");
const put=queueDb.prepare('INSERT INTO messages VALUES(?,?,?,?)'),waiting=Array.from({length:500},(_,i)=>'wait'+i);
queueDb.exec('BEGIN');
for(let i=0;i<50000;i++)put.run(waiting[i%waiting.length],'previous message','sent',i);
for(const [i,phone] of waiting.entries())put.run(phone,i%7===0?' STOP ':'new message','pending',50000+i);
queueDb.exec('COMMIT');
const individual=()=>waiting.filter(phone=>pendingStop(queueDb,phone)),batch=()=>[...pendingPhones(queueDb,waiting,true)];
assert.deepEqual(batch(),individual());
const individualMs=timeStats(individual),batchMs=timeStats(batch);
console.log(JSON.stringify({pendingQueue:{customers:waiting.length,historicalMessages:50000,iterations:50,individualMs,batchMs,individualQueriesPerIteration:waiting.length,batchQueriesPerIteration:1}},null,2));
queueDb.close();
