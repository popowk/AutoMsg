'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createReception}=require('../src/whatsapp.cjs'),{validateFlow,start,advance}=require('../src/flows.cjs'),{periods}=require('../src/workbench.cjs');
test('branch forward or end; reject backward',()=>{
 const raw={id:'r',intent:'buy',reply:'',steps:[{field:'type',question:'Type?',type:'choice',choices:['A','B'],branches:[{answer:'B',target:'@end'}]},{field:'amount',question:'Amount?',type:'number'}],completion:'Done'};
 const r={...raw,...validateFlow(raw)},state=start(r,1000,'12345').state;
 assert.equal(advance(r,state,'2',2000).done,true);assert.equal(advance(r,state,'1',2000).state.index,1);
 assert.throws(()=>validateFlow({...raw,steps:[{...raw.steps[0],branches:[{answer:'B',target:'type'}]},raw.steps[1]]}));
});
test('manual reply requires pause and deduplicates; stats and customer search',async()=>{
 const clock=1800000000000,calls=[],phone='123456789',id='0123456789abcdef';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:'12345',version:'v25.0',token:'test'}),getRules:()=>[],fetchImpl:async(url,opt)=>{calls.push(opt);return {ok:true,json:async()=>({messages:[{id:'out'}]})};}});
 s.enqueue([{id:'m1',from:phone,name:'Customer',text:'Hi',timestamp:clock}]);
 await assert.rejects(s.manualReply(phone,'Hello',id),/人工接管/);s.pause(phone,true);
 assert.equal((await s.manualReply(phone,'Hello',id)).state,'sent');assert.equal((await s.manualReply(phone,'Hello',id)).state,'sent');assert.equal(calls.length,1);
 assert.equal(s.conversation(phone).outgoing.length,1);assert.equal(s.search('Customer').length,1);assert.equal(s.stats().all.manual,1);assert.equal(s.stats().all.messages,1);assert.equal(periods(clock).lastWeek[1],periods(clock).week[0]);s.close();
});

test('statistics preserve all six period results using two cached prepared statements',()=>{
 const {DatabaseSync}=require('node:sqlite'),{createWorkbench}=require('../src/workbench.cjs'),clock=1800000000000;
 const raw=new DatabaseSync(':memory:'),prepared=[];
 raw.exec('CREATE TABLE messages(id TEXT PRIMARY KEY,phone TEXT NOT NULL,received INTEGER NOT NULL,state TEXT NOT NULL,unread INTEGER NOT NULL DEFAULT 0)');
 const db=new Proxy(raw,{get(target,key){if(key==='prepare')return sql=>{if(/FROM messages WHERE received>=\?/.test(sql)||/FROM outgoing WHERE created>=\?/.test(sql))prepared.push(sql);return target.prepare(sql);};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
 const wb=createWorkbench(db,{getSettings:()=>null,fetchImpl:globalThis.fetch,now:()=>clock,media:{get:()=>null}});
 try{
  const ranges=periods(clock),insert=raw.prepare('INSERT INTO messages(id,phone,received,state) VALUES(?,?,?,?)');
  const samples=[
   ['a','111',ranges.lastMonth[0]+100,'sent'],['b','111',ranges.lastWeek[0]+100,'failed'],
   ['c','222',ranges.week[0]+100,'interrupted'],['d','222',ranges.today[0]+100,'sent'],
   ['e','333',clock,'uncertain'],['f','333',clock+1,'sent']
  ];
  for(const row of samples)insert.run(...row);
  const put=raw.prepare("INSERT INTO outgoing(id,phone,body,created,state) VALUES(?,?,?,?,'sent')");
  put.run('o1','111','reply',ranges.lastWeek[0]+100);put.run('o2','222','reply',clock);
  const expected={};
  for(const [key,[from,to]] of Object.entries(ranges)){
   const m=raw.prepare("SELECT COUNT(*) messages,COUNT(DISTINCT phone) customers,COALESCE(SUM(state='sent'),0) automatic,COALESCE(SUM(state IN ('failed','uncertain','interrupted')),0) errors FROM messages WHERE received>=? AND received<?").get(from,to);
   const o=raw.prepare("SELECT COUNT(*) total FROM outgoing WHERE created>=? AND created<? AND state='sent'").get(from,to);
   expected[key]={...m,manual:o.total};
  }
  prepared.length=0;const actual=Object.fromEntries(Object.entries(wb.stats()).map(([key,row])=>[key,{...row}]));assert.deepEqual(actual,expected);assert.equal(prepared.length,2); // One cached statement per table; each is reused across six periods.
 }finally{raw.close();}
});
