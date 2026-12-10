'use strict';
const crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {matchIntent}=require('./rules.cjs');
const {sendNotification}=require('./notifications.cjs');
const equal=(a,b)=>{const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&crypto.timingSafeEqual(x,y);};
function verifySignature(raw,signature,secret){return !!secret&&equal(signature,'sha256='+crypto.createHmac('sha256',secret).update(raw).digest('hex'));}
function extract(payload,phone){
  const result=[];
  if(payload?.object!=='whatsapp_business_account')return result;
  for(const entry of payload.entry||[])for(const change of entry.changes||[]){
    const v=change.value;if(change.field!=='messages'||v?.metadata?.phone_number_id!==phone)continue;
    for(const m of v.messages||[]){
      if(typeof m.id!=='string'||typeof m.from!=='string'||!/^\d{5,20}$/.test(m.from))continue;
      const name=(v.contacts||[]).find(c=>c.wa_id===m.from)?.profile?.name||m.from;
      const body=m.type==='text'?m.text?.body:m.type==='interactive'?(m.interactive?.button_reply?.title||m.interactive?.list_reply?.title):'';
      result.push({id:m.id,from:m.from,name:String(name).slice(0,200),text:typeof body==='string'?body.slice(0,8192):'',timestamp:Number(m.timestamp)*1000||0});
    }
  }return result;
}
function validateSettings(input,previous={}){
  const next={phone:String(input.phone||'').trim(),version:String(input.version||'v25.0').trim(),enabled:input.enabled===true};
  if(!/^\d{5,30}$/.test(next.phone)||!/^v\d{1,3}\.0$/.test(next.version))throw Error('号码 ID 或 API 版本无效');
  for(const k of ['token','secret','verifyToken']){next[k]=typeof input[k]==='string'&&input[k].trim()?input[k].trim():previous[k]||'';if(!next[k]||next[k].length>8192)throw Error('请填写完整凭据');}
  return next;
}
function publicSettings(s){return {phone:s?.phone||'',version:s?.version||'v25.0',enabled:!!s?.enabled,configured:!!s?.token};}
function createReception({file,getSettings,getRules,getNotification=()=>null,fetchImpl=globalThis.fetch,now=Date.now}){
  const db=new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS contacts(phone TEXT PRIMARY KEY,name TEXT NOT NULL,intent TEXT NOT NULL DEFAULT '',paused INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,phone TEXT NOT NULL,name TEXT NOT NULL,body TEXT NOT NULL,received INTEGER NOT NULL,state TEXT NOT NULL,intent TEXT NOT NULL DEFAULT '',reply TEXT NOT NULL DEFAULT '',remote_id TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT ''); CREATE INDEX IF NOT EXISTS messages_phone ON messages(phone,received); UPDATE messages SET state='interrupted' WHERE state IN ('pending','sending');");
  db.exec("CREATE TABLE IF NOT EXISTS notifications(message_id TEXT PRIMARY KEY, state TEXT NOT NULL, error TEXT NOT NULL DEFAULT ''); UPDATE notifications SET state='interrupted' WHERE state IN ('pending','sending');");
  let running=false,notifying=false,closed=false;
  const queueNotification=db.prepare("INSERT OR IGNORE INTO notifications(message_id,state) VALUES(?,'pending')");
  const finish=()=>{if(closed&&!running&&!notifying)db.close();};
  async function notify(){
    if(notifying||closed)return;notifying=true;
    try{
      for(;;){
        if(closed)break;
        const m=db.prepare("SELECT m.* FROM notifications n JOIN messages m ON m.id=n.message_id WHERE n.state='pending' ORDER BY m.received,m.id LIMIT 1").get();
        if(!m)break;
        const settings=getNotification();
        const mark=(state,error='')=>db.prepare('UPDATE notifications SET state=?,error=? WHERE message_id=?').run(state,error,m.id);
        if(!settings?.enabled||!settings.url){mark('disabled');continue;}
        mark('sending');
        try{await sendNotification(settings,m,fetchImpl);mark('sent');}
        catch(e){mark('failed',/^HTTP \d+$|^飞书返回错误$/.test(e.message)?e.message:'通知发送失败');}
      }
    }finally{notifying=false;finish();}
  }
  const contact=db.prepare("INSERT INTO contacts(phone,name,updated) VALUES(?,?,?) ON CONFLICT(phone) DO UPDATE SET name=excluded.name,updated=MAX(contacts.updated,excluded.updated)");
  const insert=db.prepare("INSERT OR IGNORE INTO messages(id,phone,name,body,received,state) VALUES(?,?,?,?,?,'pending')");
  const update=db.prepare("UPDATE messages SET state=?,intent=?,reply=?,remote_id=?,error=? WHERE id=?");
  function enqueue(items){
    db.exec('BEGIN IMMEDIATE');
    try{for(const m of items){const r=insert.run(m.id,m.from,m.name,m.text,m.timestamp);if(r.changes){contact.run(m.from,m.name,m.timestamp);if(getNotification()?.enabled)queueNotification.run(m.id);}}db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
    void drain().catch(()=>console.error('AutoMsg reception worker failed'));
    void notify().catch(()=>console.error('AutoMsg notification worker failed'));
  }
  async function drain(){
    if(running||closed)return;running=true;
    try{
      for(;;){
        if(closed)break;
        const m=db.prepare("SELECT * FROM messages WHERE state='pending' ORDER BY received,id LIMIT 1").get();if(!m)break;
        const s=getSettings(),c=db.prepare('SELECT * FROM contacts WHERE phone=?').get(m.phone);
        const set=(state,intent='',reply='',id='',error='')=>update.run(state,intent,reply,id,error,m.id);
        if(/^(stop|unsubscribe|退订|取消订阅)$/i.test(m.body.trim())){db.prepare('UPDATE contacts SET paused=1 WHERE phone=?').run(m.phone);set('opted_out');continue;}
        if(!m.body){set('unsupported');continue;}
        if(!m.received||m.received>now()+60000||now()-m.received>=86400000){set('expired');continue;}
        const match=matchIntent(m.body,getRules());
        if(match)db.prepare('UPDATE contacts SET intent=? WHERE phone=?').run(match.intent,m.phone);
        if(!s?.enabled||c.paused){set(c.paused?'paused':'disabled',match?.intent||'');continue;}
        if(!match?.reply?.trim()){set('unmatched',match?.intent||'');continue;}
        const reply=match.reply.slice(0,4096);
        if(db.prepare("SELECT 1 FROM messages WHERE phone=? AND reply=? AND state IN ('sent','sending','uncertain') AND received>=? LIMIT 1").get(m.phone,reply,now()-60000)){set('cooldown',match.intent,reply);continue;}
        set('sending',match.intent,reply);
        try{
          const response=await fetchImpl('https://graph.facebook.com/'+s.version+'/'+s.phone+'/messages',{method:'POST',headers:{Authorization:'Bearer '+s.token,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:m.phone,type:'text',text:{body:reply}}),signal:AbortSignal.timeout(15000)});
          const value=await response.json();
          if(!response.ok){set('failed',match.intent,reply,'','HTTP '+response.status);continue;}
          const id=value?.messages?.[0]?.id;
          set(id?'sent':'uncertain',match.intent,reply,id||'');
        }catch{set('uncertain',match.intent,reply,'','请求中断，避免重复发送');}
      }
    }finally{running=false;finish();}
  }
  return {enqueue,drain,summary:()=>({contacts:db.prepare('SELECT * FROM contacts ORDER BY updated DESC LIMIT 200').all(),messages:db.prepare('SELECT m.*,COALESCE(n.state,'') AS notification_state FROM messages m LEFT JOIN notifications n ON n.message_id=m.id ORDER BY m.received DESC LIMIT 200').all(),counts:db.prepare('SELECT state,COUNT(*) AS total FROM messages GROUP BY state').all()}),pause:(phone,paused)=>db.prepare('UPDATE contacts SET paused=? WHERE phone=?').run(paused?1:0,phone),close:()=>{closed=true;finish();}};
}
module.exports={verifySignature,extract,validateSettings,publicSettings,createReception,equal};
