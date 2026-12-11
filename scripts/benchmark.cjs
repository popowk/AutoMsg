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
const putMessage=statsDb.prepare('INSERT INTO messages(id,phone,received,state) VALUES(?,?,?,?)'),putOutgoing=statsDb.prepare("INSERT INTO outgoing(id,phone,body,created,state) VALUES(?,?,?,'sent')".replace(",'sent')",",?,'sent')"));
for(let i=0;i<20000;i++){const time=statsNow-(i%180)*86400000;putMessage.run('m'+i,'p'+(i%1000),time,i%9===0?'failed':i%3===0?'sent':'disabled');if(i%4===0)putOutgoing.run('o'+i,'p'+(i%1000),'reply',time);}
const ranges=periods(statsNow);
function legacyStats(){const result={};for(const [key,[from,to]] of Object.entries(ranges)){const m=statsDb.prepare("SELECT COUNT(*) AS messages,COUNT(DISTINCT phone) AS customers,COALESCE(SUM(state='sent'),0) AS automatic,COALESCE(SUM(state IN ('failed','uncertain','interrupted')),0) AS errors FROM messages WHERE received>=? AND received<?").get(from,to),manual=statsDb.prepare("SELECT COUNT(*) AS total FROM outgoing WHERE created>=? AND created<? AND state='sent'").get(from,to).total;result[key]={messages:m.messages,customers:m.customers,automatic:m.automatic,errors:m.errors,manual};}return result;}
assert.deepEqual(stats.stats(),legacyStats());
const timeStats=fn=>{const t=performance.now();for(let i=0;i<20;i++)fn();return +(performance.now()-t).toFixed(2);};
const oldStatsMs=timeStats(legacyStats),newStatsMs=timeStats(()=>stats.stats());
console.log(JSON.stringify({statistics:{iterations:20,legacyMs:oldStatsMs,aggregatedMs:newStatsMs,speedup:+(oldStatsMs/Math.max(newStatsMs,.001)).toFixed(2),periodQueries:12,aggregatedQueries:2}},null,2));
statsDb.close();
