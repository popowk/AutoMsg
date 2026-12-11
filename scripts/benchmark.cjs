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
const messageSql="SELECT COUNT(*) AS messages,COUNT(DISTINCT phone) AS customers,COALESCE(SUM(state='sent'),0) AS automatic,COALESCE(SUM(state IN ('failed','uncertain','interrupted')),0) AS errors FROM messages WHERE received>=? AND received<?";
const outgoingSql="SELECT COUNT(*) AS total FROM outgoing WHERE created>=? AND created<? AND state='sent'";
function legacyStats(){const result={};for(const [key,[from,to]] of Object.entries(ranges)){const m=statement(statsDb,messageSql).get(from,to),manual=statement(statsDb,outgoingSql).get(from,to).total;result[key]={messages:m.messages,customers:m.customers,automatic:m.automatic,errors:m.errors,manual};}return result;}
const entries=Object.entries(ranges),messageUnion=entries.map(([key])=>"SELECT '"+key+"' AS period,COUNT(*) AS messages,COUNT(DISTINCT phone) AS customers,COALESCE(SUM(state='sent'),0) AS automatic,COALESCE(SUM(state IN ('failed','uncertain','interrupted')),0) AS errors FROM messages WHERE received>=? AND received<?").join(' UNION ALL '),outgoingUnion=entries.map(([key])=>"SELECT '"+key+"' AS period,COUNT(*) AS manual FROM outgoing WHERE created>=? AND created<? AND state='sent'").join(' UNION ALL ');
function unionStats(){const m=statement(statsDb,messageUnion).all(...entries.flatMap(([,range])=>range)),o=statement(statsDb,outgoingUnion).all(...entries.flatMap(([,range])=>range)),manual=new Map(o.map(x=>[x.period,x.manual]));return Object.fromEntries(m.map(x=>[x.period,{messages:x.messages,customers:x.customers,automatic:x.automatic,errors:x.errors,manual:manual.get(x.period)}]));}
function aggregateStats(){
 const messageFields=[],messageArgs=[],outgoingFields=[],outgoingArgs=[];
 for(const [key,[from,to]] of entries){
  const range='received>=? AND received<?';
  messageFields.push('COUNT(CASE WHEN '+range+' THEN 1 END) AS '+key+'_messages','COUNT(DISTINCT CASE WHEN '+range+' THEN phone END) AS '+key+'_customers',"COALESCE(SUM(CASE WHEN "+range+" AND state='sent' THEN 1 ELSE 0 END),0) AS "+key+'_automatic',"COALESCE(SUM(CASE WHEN "+range+" AND state IN ('failed','uncertain','interrupted') THEN 1 ELSE 0 END),0) AS "+key+'_errors');
  for(let i=0;i<4;i++)messageArgs.push(from,to);
  outgoingFields.push("COALESCE(SUM(CASE WHEN created>=? AND created<? AND state='sent' THEN 1 ELSE 0 END),0) AS "+key+'_manual');outgoingArgs.push(from,to);
 }
 const [from,to]=ranges.all,m=statement(statsDb,'SELECT '+messageFields.join(',')+' FROM messages WHERE received>=? AND received<?').get(...messageArgs,from,to),o=statement(statsDb,'SELECT '+outgoingFields.join(',')+' FROM outgoing WHERE created>=? AND created<?').get(...outgoingArgs,from,to);
 return Object.fromEntries(entries.map(([key])=>[key,{messages:m[key+'_messages'],customers:m[key+'_customers'],automatic:m[key+'_automatic'],errors:m[key+'_errors'],manual:o[key+'_manual']}]));
}
const normalizeStats=value=>Object.fromEntries(Object.entries(value).map(([key,row])=>[key,{...row}]));
assert.deepEqual(normalizeStats(stats.stats()),legacyStats());assert.deepEqual(unionStats(),legacyStats());assert.deepEqual(aggregateStats(),legacyStats());
const timeStats=fn=>{for(let i=0;i<5;i++)fn();const t=performance.now();for(let i=0;i<50;i++)fn();return +(performance.now()-t).toFixed(2);};
const legacyMs=timeStats(legacyStats),productionMs=timeStats(()=>stats.stats()),aggregateMs=timeStats(aggregateStats),unionMs=timeStats(unionStats);
console.log(JSON.stringify({statistics:{iterations:50,legacyCachedMs:legacyMs,productionIndexedUnionMs:productionMs,fullScanAggregateMs:aggregateMs,indexedUnionReferenceMs:unionMs,productionSpeedupVsLegacy:+(legacyMs/Math.max(productionMs,.001)).toFixed(2),aggregateSpeedVsLegacy:+(legacyMs/Math.max(aggregateMs,.001)).toFixed(2),productionStatements:2,productionExecutions:2,legacyStatements:2,legacyExecutions:12}},null,2));
statsDb.close();
