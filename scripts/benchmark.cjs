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

const {createWorkbench}=require('../src/workbench.cjs');
const statsDb=new DatabaseSync(':memory:');
statsDb.exec('CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT NOT NULL,received INTEGER NOT NULL,state TEXT NOT NULL,unread INTEGER NOT NULL DEFAULT 0)');
const statsNow=Date.now(),stats= createWorkbench(statsDb,{getSettings:()=>null,fetchImpl:globalThis.fetch,now:()=>statsNow,media:{get:()=>null}});
const putMessage=statsDb.prepare('INSERT INTO messages(id,phone,received,state,referral) VALUES(?,?,?,?,?)'),putOutgoing=statsDb.prepare("INSERT INTO outgoing(id,phone,body,created,state) VALUES(?,?,?,'sent')".replace(",'sent')",",?,'sent')"));
for(let i=0;i<20000;i++){const time=statsNow-(i%180)*86400000;putMessage.run('m'+i,'p'+(i%1000),time,i%9===0?'failed':i%3===0?'sent':'disabled',i%7===0?JSON.stringify({type:'ad'}):i%11===0?'invalid-json':'');if(i%4===0)putOutgoing.run('o'+i,'p'+(i%1000),'reply',time);}
const timeStats=fn=>{for(let i=0;i<5;i++)fn();const t=performance.now();for(let i=0;i<50;i++)fn();return +(performance.now()-t).toFixed(2);};
console.log(JSON.stringify({statistics:{iterations:50,productionMs:timeStats(()=>stats.stats())}},null,2));
statsDb.close();

const inboxDb=new DatabaseSync(':memory:');
inboxDb.exec("CREATE TABLE contacts(phone TEXT PRIMARY KEY,name TEXT NOT NULL,intent TEXT NOT NULL DEFAULT '',paused INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL); CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT NOT NULL,received INTEGER NOT NULL,state TEXT NOT NULL,unread INTEGER NOT NULL DEFAULT 0); CREATE TABLE leads(phone TEXT PRIMARY KEY,level TEXT NOT NULL DEFAULT 'normal',fields TEXT NOT NULL DEFAULT '[]',completed INTEGER NOT NULL DEFAULT 0)");
const inboxNow=Date.now(),inbox=createWorkbench(inboxDb,{getSettings:()=>null,fetchImpl:globalThis.fetch,now:()=>inboxNow,media:{get:()=>null}});
const addContact=inboxDb.prepare('INSERT INTO contacts(phone,name,intent,paused,updated) VALUES(?,?,?,?,?)'),addMessage=inboxDb.prepare('INSERT INTO messages(id,phone,received,state,unread) VALUES(?,?,?,?,?)');
inboxDb.exec('BEGIN');
for(let i=0;i<10000;i++)addContact.run('p'+String(i).padStart(5,'0'),'Customer '+i,'intent '+(i%20),0,inboxNow-(i%1000)*1000);
for(let i=0;i<20000;i++)addMessage.run('i'+i,'p'+String(i%10000).padStart(5,'0'),inboxNow-(i%180)*86400000,'disabled',i%3===0?1:0);
inboxDb.exec('COMMIT');
const inboxCases=[['+','','',1,false],['  Customer 42  ','','',1,false],['+60123456789','','',1,false],['','','',1,false],['Customer 42','','',1,false],['','','',1,true]];
const inboxBench=inboxCases.map(args=>({case:args[0]|| (args[4]?'unread-only':'default-list'),cachedSearchMs:timeStats(()=>inbox.search(...args)),querySwitchMs:timeStats(()=>{inbox.search('__invalidate_query__');return inbox.search(...args);})}));
console.log(JSON.stringify({inboxSearch:{contacts:10000,messages:20000,iterations:50,cases:inboxBench}},null,2));
inboxDb.close();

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
