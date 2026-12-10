'use strict';
function periods(clock=Date.now()){
 const d=new Date(clock);d.setHours(0,0,0,0);
 const shift=(date,n)=>{const x=new Date(date);x.setDate(x.getDate()+n);return x.getTime();};
 const week=shift(d,-((d.getDay()+6)%7));
 return {all:[0,clock+1],today:[+d,clock+1],week:[week,clock+1],lastWeek:[shift(week,-7),week],month:[+new Date(d.getFullYear(),d.getMonth(),1),clock+1],lastMonth:[+new Date(d.getFullYear(),d.getMonth()-1,1),+new Date(d.getFullYear(),d.getMonth(),1)]};
}
function createWorkbench(db,{getSettings,fetchImpl,now}){
 db.exec("CREATE TABLE IF NOT EXISTS outgoing(id TEXT PRIMARY KEY,phone TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL,state TEXT NOT NULL,remote_id TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT ''); CREATE INDEX IF NOT EXISTS outgoing_phone ON outgoing(phone,created); UPDATE outgoing SET state='interrupted' WHERE state='sending';");
 let active=0;
 function conversation(phone){
  const customer=db.prepare('SELECT * FROM contacts WHERE phone=?').get(phone);
  if(!customer)return null;
  return {customer,inbound:db.prepare('SELECT * FROM messages WHERE phone=? ORDER BY received DESC LIMIT 200').all(phone),outgoing:db.prepare('SELECT * FROM outgoing WHERE phone=? ORDER BY created DESC LIMIT 200').all(phone)};
 }
 function search(q){
  const t=String(q||'').slice(0,100);
  return db.prepare("SELECT c.*,COALESCE(l.level,'normal') AS level,COALESCE(l.fields,'[]') AS fields,COALESCE(l.completed,0) AS completed FROM contacts c LEFT JOIN leads l ON l.phone=c.phone WHERE instr(lower(c.name),lower(?))>0 OR instr(c.phone,?)>0 OR instr(lower(c.intent),lower(?))>0 OR ?='' ORDER BY c.updated DESC LIMIT 200").all(t,t,t,t);
 }
 function stats(){
  const result={};
  for(const [key,[from,to]] of Object.entries(periods(now()))){
   const data=db.prepare("SELECT COUNT(*) AS messages,COUNT(DISTINCT phone) AS customers,COALESCE(SUM(state='sent'),0) AS automatic,COALESCE(SUM(state IN ('failed','uncertain','interrupted')),0) AS errors FROM messages WHERE received>=? AND received<?").get(from,to);
   data.manual=db.prepare("SELECT COUNT(*) AS total FROM outgoing WHERE created>=? AND created<? AND state='sent'").get(from,to).total;
   result[key]=data;
  }return result;
 }
 async function reply(phone,text,id){
  if(typeof phone!=='string'||!/^\d{5,20}$/.test(phone)||typeof text!=='string'||!text.trim()||text.length>4096||typeof id!=='string'||!/^[a-zA-Z0-9-]{16,80}$/.test(id))throw Error('无效消息');
  const prior=db.prepare('SELECT * FROM outgoing WHERE id=?').get(id);
  if(prior){if(prior.phone!==phone||prior.body!==text)throw Error('请求 ID 重复');return prior;}
  const c=db.prepare('SELECT * FROM contacts WHERE phone=?').get(phone),s=getSettings();
  if(!c||!s?.token)throw Error('客户或账号不存在');
  if(!c.paused)throw Error('请先人工接管');
  const last=db.prepare('SELECT MAX(received) AS last FROM messages WHERE phone=?').get(phone).last;
  if(!last||last>now()+60000||now()-last>=86400000)throw Error('超过 24 小时服务窗口');
  if(db.prepare("SELECT 1 FROM messages WHERE phone=? AND state='sending'").get(phone)||db.prepare("SELECT 1 FROM outgoing WHERE phone=? AND state='sending'").get(phone))throw Error('已有消息正在发送');
  db.prepare("INSERT INTO outgoing(id,phone,body,created,state) VALUES(?,?,?,?,'sending')").run(id,phone,text,now());active++;
  const mark=(state,remote='',error='')=>db.prepare('UPDATE outgoing SET state=?,remote_id=?,error=? WHERE id=?').run(state,remote,error,id);
  try{
   const r=await fetchImpl('https://graph.facebook.com/'+s.version+'/'+s.phone+'/messages',{method:'POST',headers:{Authorization:'Bearer '+s.token,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:phone,type:'text',text:{body:text}}),signal:AbortSignal.timeout(15000)});
   if(!r.ok)mark('failed','','HTTP '+r.status);
   else{const data=await r.json(),remote=data?.messages?.[0]?.id;mark(remote?'sent':'uncertain',remote||'');}
  }catch{mark('uncertain','','发送结果未知，避免重复发送');}
  finally{active--;}
  return db.prepare('SELECT * FROM outgoing WHERE id=?').get(id);
 }
 return {conversation,search,stats,reply,active:()=>active};
}
module.exports={periods,createWorkbench};
