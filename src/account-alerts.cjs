'use strict';
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs');
const {createHash,randomUUID}=require('node:crypto');
const {sendNotification}=require('./notifications.cjs');
const {statement,transaction}=require('./sql.cjs');
const terminal=new Set(['LOGGED_OUT','AUTH_REQUIRED','AUTH_SAVE_FAILED','CONNECTION_REPLACED','ACCESS_DENIED','cloud_auth']);
const transient=new Set(['FAILED','RECONNECTING','STARTING','SCAN_QR_CODE','STOPPED','unavailable','cloud_unavailable']);
const targetOf=s=>createHash('sha256').update(JSON.stringify([s.format,s.url,s.secret||''])).digest('hex');
const configOn=s=>!!(s?.enabled&&s.url&&s.accountHealth!==false);
// Isolated, persistent outbox; no customer content or credentials are stored.
function createAccountAlerts({file,getSettings,fetchImpl=globalThis.fetch,now=Date.now,delayMs=90000}){
 let db=null,closed=false,flight=null;
 function open(){
  if(db)return db;
  db=new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS incidents(account TEXT PRIMARY KEY,target TEXT NOT NULL,first INTEGER NOT NULL,last INTEGER NOT NULL,announced INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS alerts(seq INTEGER PRIMARY KEY,id TEXT UNIQUE NOT NULL,account TEXT NOT NULL,target TEXT NOT NULL,body TEXT NOT NULL,state TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,due INTEGER NOT NULL,created INTEGER NOT NULL,error TEXT NOT NULL DEFAULT ''); CREATE INDEX IF NOT EXISTS alerts_due ON alerts(due,seq) WHERE state='pending'; CREATE INDEX IF NOT EXISTS alerts_pending_account ON alerts(target,account,seq) WHERE state IN ('pending','sending'); UPDATE alerts SET state='pending' WHERE state='sending';");
  return db;
 }
 function syncTarget(s){
  if(!db&&!configOn(s)&&file!==':memory:'&&!fs.existsSync(file))return '';
  const d=open(),target=configOn(s)?targetOf(s):'';
  statement(d,"DELETE FROM incidents WHERE target<>?").run(target);
  statement(d,"UPDATE alerts SET state='cancelled',error='通知配置已变更' WHERE state='pending' AND target<>?").run(target);
  return target;
 }
 function queue(d,target,sample,recovered,since,clock){
  const id=randomUUID(),message={event:recovered?'whatsapp.account.recovered':'whatsapp.account.abnormal',id,account:sample.account,accountName:String(sample.label||sample.account).slice(0,100),accountKind:sample.kind,state:recovered?'WORKING':sample.state,accountNumber:String(sample.number||'').slice(0,80),proxyConfigured:sample.proxyConfigured===true,received:clock,since};
  statement(d,"INSERT INTO alerts(id,account,target,body,state,due,created) VALUES(?,?,?,?,'pending',?,?)").run(id,sample.account,target,JSON.stringify(message),clock,clock);
 }
 function observe(samples,{activeAccounts}={}){
  if(closed)return;
  const s=getSettings(),target=syncTarget(s);if(!target)return;
  const d=open(),clock=now();
  transaction(d,()=>{
   if(Array.isArray(activeAccounts)){
    const active=new Set(activeAccounts);
    for(const {account} of statement(d,'SELECT account FROM incidents').all())if(!active.has(account))statement(d,'DELETE FROM incidents WHERE account=?').run(account);
    for(const {account} of statement(d,"SELECT DISTINCT account FROM alerts WHERE state='pending'").all())if(!active.has(account))statement(d,"UPDATE alerts SET state='cancelled',error='账号已停止监控' WHERE account=? AND state='pending'").run(account);
   }
   for(const sample of samples){
    if(!sample||typeof sample.account!=='string'||!sample.account||!Number.isFinite(sample.checked))continue;
    const old=statement(d,'SELECT * FROM incidents WHERE account=?').get(sample.account);
    if(old&&sample.checked<=old.last)continue;
    if(sample.state==='WORKING'){
     if(old?.announced)queue(d,target,sample,true,old.first,clock);
     if(old)statement(d,'DELETE FROM incidents WHERE account=?').run(sample.account);
     continue;
    }
    if(!terminal.has(sample.state)&&!transient.has(sample.state))continue;
    // Persist the first observation; repeated polls or state flapping within
    // one outage do not create duplicate incidents. Terminal failures bypass debounce.
    const first=old?.first??sample.checked,announced=old?.announced===1;
    const due=!announced&&(terminal.has(sample.state)||sample.checked-first>=delayMs);
    if(due)queue(d,target,sample,false,first,clock);
    statement(d,"INSERT INTO incidents(account,target,first,last,announced) VALUES(?,?,?,?,?) ON CONFLICT(account) DO UPDATE SET last=excluded.last,announced=excluded.announced").run(sample.account,target,first,sample.checked,announced||due?1:0);
   }
   statement(d,"DELETE FROM alerts WHERE state NOT IN ('pending','sending') AND created<?").run(clock-7*86400000);
   statement(d,"DELETE FROM alerts WHERE state NOT IN ('pending','sending') AND seq IN (SELECT seq FROM alerts WHERE state NOT IN ('pending','sending') ORDER BY seq DESC LIMIT -1 OFFSET 500)").run();
   statement(d,"UPDATE alerts SET state='failed',error='通知已过期' WHERE state='pending' AND created<?").run(clock-86400000);
  });
 }
 async function deliver(){
  if(closed)return;
  const s=getSettings(),target=syncTarget(s);if(!target)return;
  const d=open();
  // Preserve incident/recovery order for each account, while other accounts
  // remain independent. Bound each tick and avoid holding the monitor open.
  for(let i=0;i<4&&!closed;i++){
   const current=getSettings();if(!configOn(current)||targetOf(current)!==target)break;
   const row=statement(d,"SELECT a.* FROM alerts a WHERE a.state='pending' AND a.target=? AND a.due<=? AND NOT EXISTS(SELECT 1 FROM alerts p WHERE p.account=a.account AND p.target=a.target AND p.seq<a.seq AND p.state IN ('pending','sending')) ORDER BY a.due,a.seq LIMIT 1").get(target,now());
   if(!row)break;
   statement(d,"UPDATE alerts SET state='sending' WHERE seq=?").run(row.seq);
   try{
    await sendNotification(current,JSON.parse(row.body),fetchImpl);
    statement(d,"UPDATE alerts SET state='sent',error='' WHERE seq=?").run(row.seq);
   }catch(e){
    // Operational alerts use bounded at-least-once delivery after a network
    // outage; the stable event ID permits deduplication by JSON consumers.
    const attempt=row.attempts+1,retry=e?.status===429||!e?.rejected;
    const wait=Math.max([30000,120000,300000][attempt-1]||0,Math.min(86400000,Math.max(0,Number(e?.retryAfterMs)||0)));
    if(retry&&attempt<4)statement(d,"UPDATE alerts SET state='pending',attempts=?,due=?,error='通知待重试' WHERE seq=?").run(attempt,now()+wait,row.seq);
    else statement(d,"UPDATE alerts SET state='failed',attempts=?,error=? WHERE seq=?").run(attempt,Number.isInteger(e?.status)?'HTTP '+e.status:'通知发送失败',row.seq);
   }
  }
 }
 function flush(){
  if(closed)return Promise.resolve();
  if(!flight)flight=deliver().finally(()=>{flight=null;if(closed&&db){db.close();db=null;}});
  return flight;
 }
 function rows(){if(closed||!db&&!configOn(getSettings())&&(file===':memory:'||!fs.existsSync(file)))return [];return statement(open(),"SELECT id,account,state,attempts,created,error,json_extract(body,'$.event') AS event,json_extract(body,'$.state') AS account_state,json_extract(body,'$.accountName') AS account_name FROM alerts ORDER BY seq DESC LIMIT 100").all();}
 function queueHealth(){if(closed||!db)return null;const pending=statement(db,"SELECT COUNT(*) AS n FROM (SELECT 1 FROM alerts WHERE state='pending' LIMIT 1001)").get().n;return {pending,delivering:!!flight};}
 return {observe,flush,rows,queueHealth,idle:()=>!flight,close(){closed=true;if(!flight&&db){db.close();db=null;}}};
}
module.exports={createAccountAlerts};
