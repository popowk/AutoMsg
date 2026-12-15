'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createAccountAlerts}=require('../src/account-alerts.cjs');
const {payload,validateNotification,publicNotification}=require('../src/notifications.cjs');
const start=1800000000000;
function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-account-alert-')),file=path.join(root,'alerts.sqlite'),calls=[];
 let clock=start,settings={enabled:true,format:'json',url:'https://example.test/notice'},fail=false;
 const create=()=>createAccountAlerts({file,now:()=>clock,getSettings:()=>settings,fetchImpl:async(url,opts)=>{calls.push({url,...JSON.parse(opts.body)});if(fail)throw Error('offline');return {ok:true};}});
 let alerts=create();
 return {calls,get alerts(){return alerts;},sample(state,account='12345'){return {account,label:'Sales',kind:'native',number:'60123456789',state,checked:clock};},advance(ms){clock+=ms;},fail(v){fail=v;},set(v){settings={...settings,...v};},restart(){alerts.close();alerts=create();},close(){alerts.close();fs.rmSync(root,{recursive:true,force:true});}};
}
test('short connection interruptions do not alert; persistent failures and recovery notify once',async()=>{
 const f=fixture();try{
  f.alerts.observe([f.sample('RECONNECTING')]);f.advance(30000);f.alerts.observe([f.sample('WORKING')]);await f.alerts.flush();assert.equal(f.calls.length,0);
  f.advance(1000);f.alerts.observe([f.sample('RECONNECTING')]);f.advance(89999);f.alerts.observe([f.sample('FAILED')]);await f.alerts.flush();assert.equal(f.calls.length,0);
  f.advance(1);f.alerts.observe([f.sample('FAILED')]);await f.alerts.flush();assert.equal(f.calls.length,1);assert.equal(f.calls[0].event,'whatsapp.account.abnormal');assert.equal(f.calls[0].duration_ms,90000);
  f.restart();f.advance(30000);f.alerts.observe([f.sample('RECONNECTING')]);await f.alerts.flush();assert.equal(f.calls.length,1);
  f.advance(30000);f.alerts.observe([f.sample('WORKING')]);await f.alerts.flush();assert.equal(f.calls.length,2);assert.equal(f.calls[1].event,'whatsapp.account.recovered');
  f.advance(30000);f.alerts.observe([f.sample('WORKING')]);await f.alerts.flush();assert.equal(f.calls.length,2);
 }finally{f.close();}
});
test('terminal failure alerts immediately; stopped or archived accounts cancel pending alerts',async()=>{
 const f=fixture();try{
  f.alerts.observe([f.sample('LOGGED_OUT')],{activeAccounts:['12345']});await f.alerts.flush();assert.equal(f.calls.length,1);
  f.advance(1);f.alerts.observe([],{activeAccounts:[]});
  f.advance(1);f.alerts.observe([f.sample('WORKING')],{activeAccounts:['12345']});await f.alerts.flush();assert.equal(f.calls.length,1);
  f.advance(1);f.alerts.observe([f.sample('ACCESS_DENIED','67890')],{activeAccounts:['12345','67890']});
  f.alerts.observe([],{activeAccounts:['12345']});await f.alerts.flush();assert.equal(f.calls.length,1);
  assert.ok(f.alerts.rows().some(r=>r.account==='67890'&&r.state==='cancelled'));
 }finally{f.close();}
});
test('network failure persists across restart, retries the same event id, and never uses a changed destination',async()=>{
 const f=fixture();try{
  f.fail(true);f.alerts.observe([f.sample('LOGGED_OUT')]);await f.alerts.flush();assert.equal(f.calls.length,1);
  f.restart();f.fail(false);f.advance(29999);await f.alerts.flush();assert.equal(f.calls.length,1);
  f.advance(1);await f.alerts.flush();assert.equal(f.calls.length,2);assert.equal(f.calls[0].event_id,f.calls[1].event_id);
  f.advance(1);f.fail(true);f.alerts.observe([f.sample('AUTH_REQUIRED','67890')]);await f.alerts.flush();assert.equal(f.calls.length,3);
  f.set({url:'https://other.test/notice'});f.fail(false);f.advance(30000);await f.alerts.flush();assert.equal(f.calls.length,3);
  assert.ok(f.alerts.rows().some(r=>r.account==='67890'&&r.state==='cancelled'));
 }finally{f.close();}
});
test('account health payloads have dedicated event schema and support existing robot formats',()=>{
 const m={event:'whatsapp.account.abnormal',id:'evt',account:'12345',accountName:'海外销售',accountKind:'native',accountNumber:'60123456789',state:'LOGGED_OUT',received:start,since:start,proxyConfigured:true};
 const p=payload(m,'json');assert.equal(p.event_id,'evt');assert.equal(p.account_name,'海外销售');assert.equal(p.description,'登录已失效');assert.equal(p.customer_name,undefined);assert.match(p.occurred_at,/\+08:00$/);
 assert.match(payload(m,'dingtalk').text.content,/账号异常提醒/);assert.match(payload(m,'feishu').content.text,/登录已失效/);
 const cfg=validateNotification({enabled:true,format:'json',url:'https://example.test/hook',accountHealth:false});
 assert.equal(publicNotification(cfg).accountHealth,false);assert.equal(publicNotification(cfg).url,undefined);
});


test('account alert retry delays only its own recovery while other accounts continue independently',async()=>{
 const f=fixture();
 try{
  f.fail(true);f.alerts.observe([f.sample('LOGGED_OUT','12345')]);await f.alerts.flush();
  const id=f.calls[0].event_id;f.fail(false);f.advance(1);
  f.alerts.observe([f.sample('WORKING','12345'),f.sample('AUTH_REQUIRED','67890')],{activeAccounts:['12345','67890']});
  await f.alerts.flush();assert.equal(f.calls.length,2);assert.equal(f.calls[1].account_id,'67890');
  f.advance(30000);await f.alerts.flush();
  assert.equal(f.calls.length,4);assert.equal(f.calls[2].event_id,id);assert.equal(f.calls[3].event,'whatsapp.account.recovered');
 }finally{f.close();}
});


test('health queue snapshot is read-only and does not create a dormant alert database',async()=>{
 const f=fixture();try{
  assert.equal(f.alerts.queueHealth(),null);f.alerts.observe([f.sample('LOGGED_OUT')]);
  assert.deepEqual(f.alerts.queueHealth(),{pending:1,delivering:false});assert.equal(f.calls.length,0);
  await f.alerts.flush();assert.deepEqual(f.alerts.queueHealth(),{pending:0,delivering:false});
 }finally{f.close();}
});
