'use strict';
const {supportFollowup,supportFollowupPlan}=require('./support-followup.cjs');
const crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {compileRules}=require('./rules.cjs');
const {purchaseDetails,purchasePrefill,prefillCount,canPrefillPurchase,startFromMessage,rememberKnown,readKnown}=require('./flows.cjs');
const {delayMs}=require('./reply-delay.cjs');
const {statement,cachedQuery,transaction,pendingStop,pendingPhones,maintainWal}=require('./sql.cjs');
const {assistanceLabel,confirmConflict,semanticMode,routeIntent,imageTextRoute,routeImage,routeMedia,callReply,language,adPrefillReplyLanguage,isGreeting,isAcknowledgement,isQuietAcknowledgement,isPeerAwayReply,postAttachmentState}=require('./intent-menu.cjs');
const {callAsset,notCall}=require('./call-events.cjs');
const {MAX_IMAGE,imageAsset,visualCandidate,classifyImage,classifyVideo,withVisionSlot}=require('./vision.cjs');
const {sendNotification,linkMinutes,handoffMinutes}=require('./notifications.cjs');
const {translate}=require('./translation.cjs');
const {createCloudGuard}=require('./cloud-guard.cjs');
const {createWorkbench}=require('./workbench.cjs');
const {createMedia,deliver}=require('./media.cjs');
const {captionText,readAttachment,MAX,discardBody,mediaKind}=require('./inbound-media.cjs');
const {audioAsset,videoAsset,speechAsset,transcribeWithLanguageRecovery,withSpeechSlot,createSpeechLimiter}=require('./speech.cjs');
const {classifyDetailed}=require('./cloud-intent.cjs');
const {createLearning}=require('./intent-learning.cjs');
const {reviewPlan,suspect}=require('./first-review.cjs');
const {createCorrections,adStoreQuestion}=require('./handoff-correction.cjs');
const {pausedDecision,shortContext}=require('./handoff-intent.cjs');
const {pendingReply}=require('./special-requests.cjs');
const {lid}=require('./message-address.cjs');
const {digits,referral,attribution,country}=require('./customer-attribution.cjs');
const {createUtilities}=require('./reception-tools.cjs');
const {createBackups}=require('./backup.cjs');
const {createChatCache,inlineTypes}=require('./chat-cache.cjs');
const {renderReply}=require('./reply-policy.cjs');
function createReception({file,getSettings,getRules,getPresentation=()=>null,getNotification=()=>null,getSpeech=()=>null,getIntentRecognition=()=>null,intentFetchImpl=globalThis.fetch,getTranslation=()=>null,translationFetchImpl=globalThis.fetch,cloudGuard=createCloudGuard(),getVision=()=>null,getReplyDelay=()=>null,account='',getAccountName=()=>account,issueNotificationLink=()=>'',backupRoot=null,cacheRoot=null,onChange=()=>{},onInbound=()=>{},fetchImpl=globalThis.fetch,now=Date.now,parallel=3,burstDelayMs=0,translationNotificationWaitMs=2500,isDraining=()=>false}){
  const db=new DatabaseSync(file),chatCache=createChatCache(cacheRoot,{now});
  const mediaFlight=new Map(),prefetchQueue=new Set(),avatarFlight=new Map(),avatarMiss=new Map(),avatarLimiter=createSpeechLimiter({limit:3,maxQueue:61,waitMs:45000});let prefetchRunning=false;
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS contacts(phone TEXT PRIMARY KEY,name TEXT NOT NULL,intent TEXT NOT NULL DEFAULT '',paused INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,phone TEXT NOT NULL,name TEXT NOT NULL,body TEXT NOT NULL,received INTEGER NOT NULL,state TEXT NOT NULL,intent TEXT NOT NULL DEFAULT '',reply TEXT NOT NULL DEFAULT '',remote_id TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT ''); CREATE INDEX IF NOT EXISTS messages_phone ON messages(phone,received); UPDATE contacts SET paused=1 WHERE phone IN (SELECT phone FROM messages WHERE state='sending'); UPDATE messages SET state='interrupted' WHERE state='sending';");
  db.exec("CREATE TABLE IF NOT EXISTS notifications(message_id TEXT PRIMARY KEY, state TEXT NOT NULL, error TEXT NOT NULL DEFAULT ''); UPDATE notifications SET state='interrupted' WHERE state='sending';");
  db.exec("CREATE TABLE IF NOT EXISTS notifications_secondary(message_id TEXT PRIMARY KEY,state TEXT NOT NULL,error TEXT NOT NULL DEFAULT '',attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL DEFAULT 0,target TEXT NOT NULL DEFAULT ''); UPDATE notifications_secondary SET state='interrupted' WHERE state='sending'; CREATE INDEX IF NOT EXISTS notifications_secondary_retry_due ON notifications_secondary(next_at) WHERE state='retry_wait'; CREATE INDEX IF NOT EXISTS notifications_secondary_pending ON notifications_secondary(message_id) WHERE state='pending'; CREATE TRIGGER IF NOT EXISTS notifications_secondary_delete AFTER DELETE ON messages BEGIN DELETE FROM notifications_secondary WHERE message_id=OLD.id; END;");
  const notificationColumns=new Set(statement(db,'PRAGMA table_info(notifications)').all().map(c=>c.name));
  for(const [column,type] of [['attempts','INTEGER NOT NULL DEFAULT 0'],['next_at','INTEGER NOT NULL DEFAULT 0'],['target','TEXT NOT NULL DEFAULT \'\'']])if(!notificationColumns.has(column))db.exec('ALTER TABLE notifications ADD COLUMN '+column+' '+type);
  db.exec("CREATE INDEX IF NOT EXISTS notifications_retry_due ON notifications(next_at) WHERE state='retry_wait'");
  db.exec("CREATE TABLE IF NOT EXISTS flows(phone TEXT PRIMARY KEY, state TEXT NOT NULL); CREATE TABLE IF NOT EXISTS leads(phone TEXT PRIMARY KEY, level TEXT NOT NULL DEFAULT 'normal', fields TEXT NOT NULL DEFAULT '[]', completed INTEGER NOT NULL DEFAULT 0);");
  if(!statement(db,'PRAGMA table_info(contacts)').all().some(c=>c.name==='opted_out')){db.exec("BEGIN IMMEDIATE; ALTER TABLE contacts ADD COLUMN opted_out INTEGER NOT NULL DEFAULT 0; UPDATE contacts SET opted_out=1,paused=1 WHERE phone IN (SELECT phone FROM messages WHERE state='opted_out'); COMMIT;");}
  if(!statement(db,'PRAGMA table_info(contacts)').all().some(c=>c.name==='language'))db.exec("ALTER TABLE contacts ADD COLUMN language TEXT NOT NULL DEFAULT ''");
  if(!statement(db,'PRAGMA table_info(contacts)').all().some(c=>c.name==='known_customer'))db.exec("ALTER TABLE contacts ADD COLUMN known_customer TEXT NOT NULL DEFAULT ''");
  if(!statement(db,'PRAGMA table_info(contacts)').all().some(c=>c.name==='automation_resumed_at'))db.exec('ALTER TABLE contacts ADD COLUMN automation_resumed_at INTEGER NOT NULL DEFAULT 0');
  db.exec('DELETE FROM flows WHERE phone IN (SELECT phone FROM contacts WHERE paused=1)');
  const readFlow=statement(db,'SELECT state FROM flows WHERE phone=?');
  const clearFlow=statement(db,'DELETE FROM flows WHERE phone=?');
  // Ordinary menus and forms expire without a timer. Keep the raw snapshot
  // for the in-flight check, and let confirmations and PDF handoffs handle
  // their own deadlines. A returning customer is still not a first contact.
  function routingState(row,clock){
    if(!row)return null;
    const state=JSON.parse(row.state);
    if(state?.confirmIntent||state?.postAttachment)return state;
    return state?.expires<=clock?null:state;
  }
  const saveFlow=statement(db,'INSERT INTO flows(phone,state) VALUES(?,?) ON CONFLICT(phone) DO UPDATE SET state=excluded.state');
  const saveLead=statement(db,'INSERT INTO leads(phone,level,fields,completed) VALUES(?,?,?,?) ON CONFLICT(phone) DO UPDATE SET level=excluded.level,fields=excluded.fields,completed=excluded.completed');
  const media=createMedia(db,now);
  if(!statement(db,'PRAGMA table_info(contacts)').all().some(c=>c.name==='intent_manual'))db.exec("ALTER TABLE contacts ADD COLUMN intent_manual INTEGER NOT NULL DEFAULT 0");
  const workbench=createWorkbench(db,{getSettings,fetchImpl,now,media,chatCache,matcher});
  const putReceipt=statement(db,"INSERT INTO outbound_receipts(phone,remote_id,level) VALUES(?,?,?) ON CONFLICT(phone,remote_id) DO UPDATE SET level=excluded.level WHERE excluded.level>outbound_receipts.level");
  function recordReceipt(phone,id,level){
    if(closed||!(digits(phone)||lid(phone))||typeof id!=='string'||!id||id.length>256||![1,2].includes(level))return false;
    const canonical=digits(phone)||digits(statement(db,'SELECT phone_number FROM contacts WHERE phone=?').get(phone)?.phone_number);
    const related=statement(db,"SELECT phone FROM contacts WHERE phone=? OR (?<>'' AND (phone=? OR phone_number=?))").all(phone,canonical,canonical,canonical);
    if(!related.length)return false;
    let changed=0;for(const row of related)changed+=Number(putReceipt.run(row.phone,id,level).changes);
    if(changed)onChange();return !!changed;
  }
  function classifyCustomer(phone,intent,manual=true){
    if(closed||getSettings()?.archived)throw Error('账号不可修改');
    if(typeof phone!=='string'||typeof manual!=='boolean'||typeof intent!=='string'||intent.length>200)throw Error('分类无效');
    const previous=statement(db,'SELECT intent,intent_manual FROM contacts WHERE phone=?').get(phone);
    if(!previous)throw Error('客户不存在');
    corrections.cancel(phone);
    if(manual){
      statement(db,'UPDATE contacts SET intent=?,intent_manual=1 WHERE phone=?').run(intent.trim(),phone);
      if(previous.intent&&previous.intent!==intent.trim()){
        const latest=statement(db,"SELECT id,decision_trace FROM messages WHERE phone=? AND intent=? AND decision_trace<>'' ORDER BY received DESC,rowid DESC LIMIT 1").get(phone,previous.intent);
        if(latest)utilities.task(latest.id,'intent',performance.now(),'corrected','manual_category');
        if(!previous.intent_manual&&intent.trim()){
          let trace;try{trace=JSON.parse(latest?.decision_trace||'null');}catch{}
          utilities.recordCorrection(previous.intent,intent.trim(),trace?.intent===previous.intent?trace:null);
        }
      }
    }
    else statement(db,'UPDATE contacts SET intent_manual=0 WHERE phone=?').run(phone);
    onChange();return {ok:true};
  }
  const setTakeover=statement(db,'UPDATE contacts SET paused=1,takeover_reason=?,takeover_at=? WHERE phone=? AND paused=0');
  const pauseContact={run:(_paused,phone,reason='uncertain',at=now())=>setTakeover.run(reason,at,phone)};
  if(!statement(db,'PRAGMA table_info(messages)').all().some(c=>c.name==='attachment'))db.exec("ALTER TABLE messages ADD COLUMN attachment TEXT NOT NULL DEFAULT ''");
  if(!statement(db,'PRAGMA table_info(messages)').all().some(c=>c.name==='decision_trace'))db.exec("ALTER TABLE messages ADD COLUMN decision_trace TEXT NOT NULL DEFAULT ''");
  if(!statement(db,'PRAGMA table_info(messages)').all().some(c=>c.name==='purchase_group'))db.exec("ALTER TABLE messages ADD COLUMN purchase_group TEXT NOT NULL DEFAULT ''");
  if(!statement(db,'PRAGMA table_info(messages)').all().some(c=>c.name==='reply_media_id'))db.exec("ALTER TABLE messages ADD COLUMN reply_media_id TEXT NOT NULL DEFAULT ''");
  const messageColumns=new Set(statement(db,'PRAGMA table_info(messages)').all().map(c=>c.name));
  for(const [column,type] of [['translation','TEXT NOT NULL DEFAULT \'\''],['translation_language','TEXT NOT NULL DEFAULT \'\''],['translation_state','TEXT NOT NULL DEFAULT \'\''],['ingested_at','INTEGER NOT NULL DEFAULT 0']])if(!messageColumns.has(column))db.exec('ALTER TABLE messages ADD COLUMN '+column+' '+type);
  if(!messageColumns.has('auto_sent_at'))db.exec('ALTER TABLE messages ADD COLUMN auto_sent_at INTEGER NOT NULL DEFAULT 0');
  for(const key of ['auto_delay_ms','auto_queue_ms'])if(!messageColumns.has(key))db.exec('ALTER TABLE messages ADD COLUMN '+key+' INTEGER NOT NULL DEFAULT -1');
  db.exec("CREATE INDEX IF NOT EXISTS messages_translation_pending ON messages(ingested_at,received) WHERE translation_state='pending'");
  db.exec("UPDATE messages SET translation_state='failed' WHERE translation_state='manual_pending'");

  const saveReplyMedia=statement(db,'UPDATE messages SET reply_media_id=? WHERE id=?');
  const saveDecision=statement(db,'UPDATE messages SET decision_trace=? WHERE id=?');
  const utilities=createUtilities(db,now);
  const backups=backupRoot?createBackups(db,{root:backupRoot,account,now}):null;
  let running=false,closed=false,dbClosed=false,compiled,ruleSource,downloads=0;
  const burstWaits=new Map(),replyWaitIds=new Map();const notifyingSlots=new Set(),notificationTimers=new Map();let burstTimer=null,readTimer=null,handoffTimer=null,readFlushing=false;
  const active=new Set(),limit=Math.max(1,Math.min(3,Number.isInteger(parallel)?parallel:3));
  // One timer per reception worker. The deadline lives in SQLite, so it
  // survives restarts. Never send unsolicited messages when it expires.
  const waitingHandoffs=statement(db,"SELECT phone,CAST(json_extract(state,'$.expires') AS INTEGER) AS expires FROM flows WHERE CASE WHEN json_valid(state) THEN json_extract(state,'$.postAttachment')=1 ELSE 0 END");
  function armHandoff(){
    clearTimeout(handoffTimer);handoffTimer=null;if(closed)return;
    const clock=now(),rows=waitingHandoffs.all();let next=Infinity,changed=false;
    for(const row of rows){
      if(row.expires<=clock&&!active.has(row.phone)){
        transaction(db,()=>{pauseContact.run(1,row.phone,'followup_expired');clearFlow.run(row.phone);});changed=true;
      }else next=Math.min(next,row.expires<=clock?clock+1000:row.expires);
    }
    if(changed)onChange();
    if(Number.isFinite(next)){handoffTimer=setTimeout(armHandoff,Math.max(1,Math.min(2147483647,next-clock)));handoffTimer.unref?.();}
  }
  function matcher(){const rules=getRules(),presentation=getPresentation();if(rules!==ruleSource||!compiled||presentation!==compiled.presentation){ruleSource=rules;compiled=compileRules(rules,presentation);}return compiled;}
  db.exec("CREATE INDEX IF NOT EXISTS messages_pending_order ON messages(received) WHERE state='pending'; CREATE INDEX IF NOT EXISTS messages_pending_phone ON messages(phone,received) WHERE state='pending'; DROP INDEX IF EXISTS messages_pending; CREATE INDEX IF NOT EXISTS messages_received ON messages(received); CREATE INDEX IF NOT EXISTS messages_cooldown ON messages(phone,received) WHERE state IN ('sent','sending','uncertain'); CREATE INDEX IF NOT EXISTS notifications_pending ON notifications(message_id) WHERE state='pending'; CREATE INDEX IF NOT EXISTS contacts_updated ON contacts(updated DESC,phone)");
  const slots=['primary','secondary'];
  const notificationTable=slot=>slot==='secondary'?'notifications_secondary':'notifications';
  for(const slot of slots){
    const table=notificationTable(slot),names=new Set(statement(db,'PRAGMA table_info('+table+')').all().map(c=>c.name));
    if(!names.has('handoff_at'))db.exec('ALTER TABLE '+table+' ADD COLUMN handoff_at INTEGER NOT NULL DEFAULT 0');
    if(!names.has('handoff_batch'))db.exec("ALTER TABLE "+table+" ADD COLUMN handoff_batch TEXT NOT NULL DEFAULT ''");
    db.exec("CREATE INDEX IF NOT EXISTS "+table+"_handoff_batch ON "+table+"(handoff_batch) WHERE handoff_batch<>''");
    if(!names.has('handoff_minutes'))db.exec('ALTER TABLE '+table+' ADD COLUMN handoff_minutes INTEGER NOT NULL DEFAULT 0');
    db.exec("CREATE INDEX IF NOT EXISTS "+table+"_handoff_due ON "+table+"(next_at) WHERE state='handoff_wait'");
  }
  const notificationSettings=slot=>slot==='secondary'?getNotification()?.secondary:getNotification();
  const handoffContact=statement(db,'SELECT paused,opted_out,takeover_at,phone_number,automation_resumed_at FROM contacts WHERE phone=?');
  // The exact mapped number allows an observed linked-device reply to cancel
  // a wait even if it arrived under the numeric address rather than the LID.
  const repliedSince=statement(db,"SELECT 1 FROM outgoing WHERE phone IN (SELECT phone FROM contacts WHERE phone=? OR (?<>'' AND (phone=? OR phone_number=?))) AND created>=? AND state IN ('sent','device_sent','device_history') LIMIT 1");
  function queueNotification(m,body){
    const slotsNow=slots.map(slot=>[slot,notificationSettings(slot)]).filter(([,settings])=>settings?.enabled&&settings.url);
    if(!slotsNow.length)return;
    const inbound=!!body.trim()||!!m.attachment,clock=now();
    const c=slotsNow.some(([,s])=>s.handoffReminder===true)&&inbound&&!callAsset(m.attachment)?handoffContact.get(m.from):null;
    // Platform messages may carry second precision while takeover uses ms.
    const at=c?.paused&&!c.opted_out&&c.takeover_at>0&&c.takeover_at<=clock&&m.timestamp+999>=c.takeover_at?c.takeover_at:0;
    for(const [slot,settings] of slotsNow){
      const wait=at&&settings.handoffReminder===true?handoffMinutes(settings.handoffMinutes):0;
      const table=notificationTable(slot),target=notificationTarget(settings);
      // The first local arrival anchors the window. Once due (or answered),
      // this reminder will never absorb later messages, including on retry.
      const leader=wait?statement(db,"SELECT m.id,m.phone,m.received,n.handoff_at AS notification_handoff_at FROM "+table+" n JOIN messages m ON m.id=n.message_id WHERE m.phone=? AND n.state='handoff_wait' AND n.handoff_at=? AND n.target=? AND n.next_at>? ORDER BY m.ingested_at DESC,m.rowid DESC LIMIT 1").get(m.from,at,target,clock):null;
      const group=leader&&handoffStillUnanswered(leader,settings)?leader.id:'';
      statement(db,"INSERT OR IGNORE INTO "+table+"(message_id,state,target,next_at,handoff_at,handoff_minutes,handoff_batch) VALUES(?,?,?,?,?,?,?)").run(m.id,group?'handoff_grouped':wait?'handoff_wait':'pending',target,wait&&!group?clock+wait*60000:0,wait?at:0,wait,group);
    }
  }
  function handoffStillUnanswered(m,settings){
    if(!m.notification_handoff_at)return true;
    if(settings.handoffReminder!==true||getSettings()?.archived)return false;
    const c=handoffContact.get(m.phone);
    if(!c?.paused||c.opted_out||c.takeover_at!==m.notification_handoff_at||c.automation_resumed_at>=m.notification_handoff_at||pendingStop(db,m.phone))return false;
    const phone=digits(m.phone)||digits(c.phone_number);
    return !repliedSince.get(m.phone,phone,phone,phone,m.received);
  }
  const translationFlight=new Map();
  const learning=createLearning(db,{now,matcher,getConfig:getIntentRecognition,fetchImpl:intentFetchImpl,cloudGuard,utilities,
    writable:()=>!closed&&!isDraining()&&!!getSettings()&&!getSettings().archived,onChange,onIdle:()=>finish()});
  const idle=()=>!learning.busy()&&!running&&!active.size&&!notifyingSlots.size&&!readFlushing&&!workbench.active()&&!downloads&&!prefetchRunning&&!avatarFlight.size&&!translationFlight.size;
  // Unlike restart-idle, eviction must also preserve durable delayed work.
  const canEvict=()=>!closed&&idle()&&!burstWaits.size&&!notificationTimers.size&&!readTimer&&!handoffTimer&&!corrections.pending()&&!statement(db,"SELECT 1 FROM messages WHERE state='pending' LIMIT 1").get()&&!slots.some(slot=>statement(db,"SELECT 1 FROM "+notificationTable(slot)+" WHERE state IN ('pending','retry_wait','handoff_wait','sending') LIMIT 1").get());
  const finish=()=>{if(closed&&idle()&&!dbClosed){dbClosed=true;db.close();}};
  const corrections=createCorrections(db,{getSettings,matcher,now,active,supportReplyBlocked,stopped:()=>closed||isDraining(),
    wake:()=>{void drain().catch(()=>console.error('AutoMsg correction worker failed'));},notify:onChange,finish,utilities});
  // Read receipts are idempotent. Persist before clearing local unread status,
  // so a disconnect or application restart cannot silently discard the intent.
  db.exec("CREATE TABLE IF NOT EXISTS native_read_queue(phone TEXT NOT NULL,id TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(phone,id)); CREATE INDEX IF NOT EXISTS native_read_queue_created ON native_read_queue(created); CREATE TRIGGER IF NOT EXISTS native_read_queue_delete AFTER DELETE ON messages BEGIN DELETE FROM native_read_queue WHERE id=OLD.id AND phone=OLD.phone; END;");
  const queueRead=statement(db,"INSERT OR IGNORE INTO native_read_queue(phone,id,created) SELECT phone,id,? FROM messages WHERE phone=? AND id=? AND unread=1 AND "+notCall);
  const deleteRead=statement(db,'DELETE FROM native_read_queue WHERE phone=? AND id=?');
  function trimReadQueue(){
    statement(db,'DELETE FROM native_read_queue WHERE created<?').run(now()-7*86400000);
    statement(db,'DELETE FROM native_read_queue WHERE rowid IN (SELECT rowid FROM native_read_queue ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET 10000)').run();
  }
  function readSettings(){const s=getSettings();return s?.kind==='native'&&!s.archived&&typeof s.nativeRead==='function'?s:null;}
  function armRead(){
    clearTimeout(readTimer);readTimer=null;
    if(closed||isDraining()||!readSettings()?.nativeReady?.()||!statement(db,'SELECT 1 FROM native_read_queue LIMIT 1').get())return;
    readTimer=setTimeout(()=>{readTimer=null;void flushReads().catch(()=>{});},30000);readTimer.unref?.();
  }
  async function flushReads(){
    if(readFlushing||closed||isDraining())return;
    const initial=readSettings();if(!initial?.nativeReady?.())return;
    clearTimeout(readTimer);readTimer=null;readFlushing=true;
    try{
      trimReadQueue();
      for(let batch=0;batch<20&&!closed&&!isDraining();batch++){
        const settings=readSettings();if(!settings?.nativeReady?.())break;
        const first=statement(db,'SELECT phone FROM native_read_queue ORDER BY created,rowid LIMIT 1').get();if(!first)break;
        const ids=statement(db,'SELECT id FROM native_read_queue WHERE phone=? ORDER BY created,rowid LIMIT 200').all(first.phone).map(r=>r.id);
        let ok=false;try{ok=await settings.nativeRead(first.phone,ids);}catch{}
        if(ok!==true)break;
        transaction(db,()=>{for(const id of ids)deleteRead.run(first.phone,id);});
      }
    }finally{readFlushing=false;if(!closed)armRead();finish();}
  }
  function markRead(phone,ids,forward=false){
    // Validate before writing the durable queue; never queue another customer's message.
    if(!Array.isArray(ids)||ids.length>200||ids.some(id=>typeof id!=='string'||id.length>512))throw Error('已读参数无效');
    if(forward&&readSettings()&&ids.length)transaction(db,()=>{for(const id of new Set(ids))queueRead.run(now(),phone,id);trimReadQueue();});
    const n=workbench.markRead(phone,ids);if(n)onChange();
    if(forward)void flushReads().catch(()=>{});
    return n;
  }
  // Translation is display-only. Never rewrite body, intent, fields or reply.
  function ensureTranslation(id,{probe=false,manual=false}={}){
    if(translationFlight.has(id))return translationFlight.get(id);
    const cfg=getTranslation(),row=statement(db,'SELECT body,state,received,ingested_at,translation_state FROM messages WHERE id=?').get(id),enabledAt=Number(cfg?.enabledAt);
    if(closed||isDraining()||!cfg?.enabled||!Number.isSafeInteger(enabledAt)||enabledAt<=0||!row?.body?.trim()||getSettings()?.archived)return Promise.resolve();
    if(manual?row.translation_state!=='manual_pending':row.received<enabledAt||row.ingested_at<enabledAt||!['','pending'].includes(row.translation_state))return Promise.resolve();
    const pendingState=manual?'manual_pending':'pending';
    if(translationFlight.size>=120){statement(db,"UPDATE messages SET translation_state='pending' WHERE id=? AND translation_state=''").run(id);return Promise.resolve();}
    statement(db,'UPDATE messages SET translation_state=? WHERE id=?').run(pendingState,id);
    const task=(async()=>{
      let value=null;const started=performance.now();
      const allowed=()=>!closed&&!isDraining()&&getTranslation()===cfg&&cfg.enabled===true&&!getSettings()?.archived;
      try{value=await translate(cfg,row.body,translationFetchImpl,{allowed,cloudGuard,probe});}catch{}
      if(closed||isDraining())return;
      const current=getTranslation(),stillCurrent=current===cfg&&current?.enabled===true&&!getSettings()?.archived;
      if(!stillCurrent)value=null;
      const changed=statement(db,"UPDATE messages SET translation=?,translation_language=?,translation_state=? WHERE id=? AND body=? AND translation_state=?").run(value?.text||'',value?.language||'',stillCurrent?(value?(value.text?'translated':'same_language'):'failed'):'disabled',id,row.body,pendingState);
      if(changed.changes){utilities.task(id,'translation',started,stillCurrent?(value?(value.text?'translated':'same_language'):'failed'):'disabled');onChange();}
    })().finally(()=>{translationFlight.delete(id);if(!closed&&!isDraining())queueMicrotask(resumeTranslations);finish();});
    translationFlight.set(id,task);return task;
  }
  async function retryTranslation(phone,id){
    if(closed||isDraining())throw Error('服务正在关闭或更新');
    const cfg=getTranslation(),enabledAt=Number(cfg?.enabledAt);
    if(!cfg?.enabled||!Number.isSafeInteger(enabledAt)||enabledAt<=0||getSettings()?.archived)throw Error('请先启用消息翻译');
    const row=statement(db,'SELECT body,received,ingested_at,translation_state FROM messages WHERE phone=? AND id=?').get(phone,id);
    if(!row?.body?.trim()||row.received<enabledAt||row.ingested_at<enabledAt)throw Error('仅支持重新翻译启用后的新消息');
    if(translationFlight.has(id)||translationFlight.size>=120)throw Error('翻译处理中，请稍后重试');
    if(row.translation_state!=='failed')throw Error('该消息不能重新翻译');
    statement(db,"UPDATE messages SET translation_state='pending' WHERE phone=? AND id=? AND translation_state='failed'").run(phone,id);
    onChange();
    await ensureTranslation(id,{probe:true});
    if(closed||isDraining())throw Error('服务正在关闭或更新');
    const result=statement(db,'SELECT translation_state FROM messages WHERE phone=? AND id=?').get(phone,id);
    if(!['translated','same_language'].includes(result?.translation_state))throw Error('重新翻译失败，请检查翻译服务');
    return {ok:true};
  }
  async function translateMessage(phone,id){
    if(closed||isDraining())throw Error('服务正在关闭或更新');
    const cfg=getTranslation();
    if(!cfg?.enabled||!Number.isSafeInteger(cfg.enabledAt)||cfg.enabledAt<=0||getSettings()?.archived)throw Error('请先启用消息翻译');
    const row=statement(db,'SELECT body,translation_state FROM messages WHERE phone=? AND id=?').get(phone,id);
    if(!row?.body?.trim())throw Error('该消息没有可翻译的文字');
    if(translationFlight.has(id)||translationFlight.size>=120)throw Error('翻译处理中，请稍后重试');
    if(!['','failed','disabled','same_language'].includes(row.translation_state))throw Error('该消息不能重新翻译');
    statement(db,"UPDATE messages SET translation_state='manual_pending' WHERE phone=? AND id=?").run(phone,id);
    onChange();await ensureTranslation(id,{manual:true,probe:true});
    if(closed||isDraining())throw Error('服务正在关闭或更新');
    const result=statement(db,'SELECT translation_state FROM messages WHERE phone=? AND id=?').get(phone,id);
    if(!['translated','same_language'].includes(result?.translation_state))throw Error('重新翻译失败，请检查翻译服务');
    return {ok:true};
  }
  let translationWindow=null;
  function resumeTranslations(){
    if(closed||isDraining())return;
    const cfg=getTranslation(),enabledAt=Number(cfg?.enabledAt);
    const window=cfg?.enabled&&Number.isSafeInteger(enabledAt)&&enabledAt>0&&!getSettings()?.archived?enabledAt:0;
    // A previously queued message must not remain "translating" forever after
    // disabling translation or starting a new activation window. Do not backfill.
    if(translationWindow!==window){
      const changed=window
        ?statement(db,"UPDATE messages SET translation_state='disabled' WHERE translation_state='pending' AND (received<? OR ingested_at<?)").run(window,window)
        :statement(db,"UPDATE messages SET translation_state='disabled' WHERE translation_state='pending'").run();
      translationWindow=window;
      if(changed.changes)onChange();
    }
    if(!window)return;
    const rows=statement(db,"SELECT id FROM messages WHERE translation_state='pending' AND body<>'' AND received>=? AND ingested_at>=? ORDER BY received LIMIT 500").all(enabledAt,enabledAt);
    for(const row of rows){if(translationFlight.size>=120)break;if(!translationFlight.has(row.id))void ensureTranslation(row.id).catch(()=>{});}
  }
  const notificationTarget=s=>crypto.createHash('sha256').update(JSON.stringify([s.url,s.format,s.secret||''])).digest('hex');
  function armNotification(slot){
    const table=notificationTable(slot);
    clearTimeout(notificationTimers.get(slot));notificationTimers.delete(slot);
    if(closed||isDraining())return;
    const next=statement(db,"SELECT MIN(n.next_at) AS due FROM "+table+" n JOIN messages m ON m.id=n.message_id WHERE n.state IN ('retry_wait','handoff_wait') AND NOT (m.state='pending' AND m.body='' AND CASE WHEN json_valid(m.attachment) THEN ((? AND (COALESCE(json_extract(m.attachment,'$.kind'),'')='audio' OR lower(COALESCE(json_extract(m.attachment,'$.mime'),'')) LIKE 'audio/%')) OR (? AND (COALESCE(json_extract(m.attachment,'$.kind'),'')='video' OR lower(COALESCE(json_extract(m.attachment,'$.mime'),'')) LIKE 'video/mp4%'))) ELSE 0 END)").get(getSpeech()?.enabled?1:0,getSpeech()?.enabled&&getSpeech()?.video?1:0).due;
    if(next===null)return;
    const timer=setTimeout(()=>{notificationTimers.delete(slot);void notifySlot(slot).catch(()=>console.error('AutoMsg notification worker failed'));},Math.max(1,Math.min(2147483647,next-now())));
    timer.unref?.();notificationTimers.set(slot,timer);
  }
  async function waitForNotificationTranslation(id,deadline){
    // Translation continues independently. Never delay a whole notification
    // burst by the per-message cloud retry/queue timeout.
    const task=ensureTranslation(id),remaining=deadline-performance.now();
    if(remaining<=0){void task.catch(()=>{});return;}
    let timer;
    try{await Promise.race([task.catch(()=>{}),new Promise(resolve=>{timer=setTimeout(resolve,Math.ceil(remaining));})]);}
    finally{clearTimeout(timer);}
  }
  // LID mappings often arrive just after the message. Wait once per burst,
  // not once per customer, and never hold a notification indefinitely.
  let identityWait=null;
  function wakeIdentity(phone){if(identityWait&&(!phone||identityWait.phone===phone))identityWait.done();}
  function waitIdentity(phone,ms){
    if(closed||isDraining()||ms<=0||digits(statement(db,'SELECT phone_number FROM contacts WHERE phone=?').get(phone)?.phone_number))return Promise.resolve();
    return new Promise(resolve=>{
      const entry={phone,done:()=>{clearTimeout(timer);if(identityWait===entry)identityWait=null;resolve();}};
      const timer=setTimeout(entry.done,Math.ceil(ms));identityWait=entry;
    });
  }
  function notify(){return Promise.all(slots.map(notifySlot));}
  async function notifySlot(slot){
    if(notifyingSlots.has(slot)||closed||isDraining())return;notifyingSlots.add(slot);const table=notificationTable(slot);
    const deadline=performance.now()+Math.max(0,Math.min(5000,Number.isFinite(translationNotificationWaitMs)?translationNotificationWaitMs:2500));
    const identityDeadline=performance.now()+1500;
    try{
      for(;;){
        if(closed||isDraining())break;
        const m=statement(db,"SELECT m.*,c.phone_number,c.referral AS customer_referral,n.attempts AS notification_attempts,n.target AS notification_target,n.handoff_at AS notification_handoff_at,n.handoff_minutes AS notification_handoff_minutes FROM "+table+" n JOIN messages m ON m.id=n.message_id LEFT JOIN contacts c ON c.phone=m.phone WHERE (n.state='pending' OR (n.state IN ('retry_wait','handoff_wait') AND n.next_at<=?)) AND NOT (m.state='pending' AND m.body='' AND CASE WHEN json_valid(m.attachment) THEN ((? AND (COALESCE(json_extract(m.attachment,'$.kind'),'')='audio' OR lower(COALESCE(json_extract(m.attachment,'$.mime'),'')) LIKE 'audio/%')) OR (? AND (COALESCE(json_extract(m.attachment,'$.kind'),'')='video' OR lower(COALESCE(json_extract(m.attachment,'$.mime'),'')) LIKE 'video/mp4%'))) ELSE 0 END) ORDER BY m.received,m.rowid LIMIT 1").get(now(),getSpeech()?.enabled?1:0,getSpeech()?.enabled&&getSpeech()?.video?1:0);
        if(!m)break;
        const settings=notificationSettings(slot);
        const mark=(state,error='')=>{statement(db,'UPDATE '+table+' SET state=?,error=? WHERE message_id=?').run(state,error,m.id);onChange();};
        if(!settings?.enabled||!settings.url){mark('disabled');continue;}
        const target=notificationTarget(settings);
        if(m.notification_target&&m.notification_target!==target){mark('failed','Webhook 配置已变更，未重试');continue;}
        if(!handoffStillUnanswered(m,settings)){mark('cancelled');continue;}
        const readHandoffRecords=()=>m.notification_handoff_at?statement(db,"SELECT m.id,substr(m.body,1,1200) AS body,m.received,substr(m.translation,1,1200) AS translation,m.translation_language,m.translation_state,CASE WHEN json_valid(m.attachment) THEN json_object('kind',json_extract(m.attachment,'$.kind'),'mime',json_extract(m.attachment,'$.mime'),'caption',substr(json_extract(m.attachment,'$.caption'),1,1200)) ELSE '' END AS attachment FROM "+table+" n JOIN messages m ON m.id=n.message_id WHERE n.handoff_batch<>'' AND n.handoff_batch=? AND m.phone=? AND n.handoff_at=? AND n.target=? ORDER BY m.ingested_at,m.rowid LIMIT 12").all(m.id,m.phone,m.notification_handoff_at,target):[];
        if(getTranslation()?.enabled){
          const ids=[...(m.body?[m.id]:[]),...readHandoffRecords().filter(row=>row.body).map(row=>row.id)];
          if(ids.length)await Promise.all(ids.map(id=>waitForNotificationTranslation(id,deadline)));
          if(closed||isDraining())break;
          const current=notificationSettings(slot);if(!current?.enabled||!current.url||notificationTarget(current)!==target)continue;
        }
        if(getSettings()?.kind==='native'&&lid(m.phone)&&!digits(m.phone_number)){if(slot==='primary')await waitIdentity(m.phone,identityDeadline-performance.now());else await new Promise(resolve=>setTimeout(resolve,Math.max(0,Math.ceil(identityDeadline-performance.now()))));}
        if(closed||isDraining())break;
        const latest=notificationSettings(slot);if(!latest?.enabled||!latest.url||notificationTarget(latest)!==target)continue;
        if(!handoffStillUnanswered(m,latest)){mark('cancelled');continue;}
        const identity=statement(db,'SELECT name,phone_number,referral AS customer_referral FROM contacts WHERE phone=?').get(m.phone)||{};
        const translated=statement(db,'SELECT translation,translation_language,translation_state FROM messages WHERE id=?').get(m.id)||{};
        const grouped=m.notification_handoff_at?statement(db,"SELECT COUNT(*) AS count FROM "+table+" n JOIN messages m ON m.id=n.message_id WHERE n.handoff_batch<>'' AND n.handoff_batch=? AND m.phone=? AND n.handoff_at=? AND n.target=?").get(m.id,m.phone,m.notification_handoff_at,target).count:0;
        const handoffRecords=readHandoffRecords();
        statement(db,'UPDATE '+table+' SET target=? WHERE message_id=?').run(target,m.id);mark('sending');const started=performance.now(),timing={ingestedAt:m.ingested_at,dispatchAt:now(),slot};
        try{await sendNotification(latest,{...m,...identity,...translated,account,accountName:getAccountName(),handoffMinutes:m.notification_handoff_minutes,handoffRecords,handoffCount:grouped+1,chatUrl:latest.loginLink?issueNotificationLink(m.phone,slot):'',chatLinkMinutes:linkMinutes(latest.loginLinkMinutes)},fetchImpl);mark('sent');utilities.task(m.id,'webhook',started,'sent','',timing);}
        catch(e){
          // Retry only an explicit HTTP 429 rejection, not a timeout or an
          // ambiguous connection failure that might already have delivered.
          utilities.task(m.id,'webhook',started,e.rejected===true?'failed':'uncertain',Number.isInteger(e.status)&&e.status>=100&&e.status<=599?'HTTP '+e.status:'',timing);
          const attempt=m.notification_attempts;
          const delay=Math.max([5000,15000,45000][attempt]||0,e.retryAfterMs||0);
          if(e.status===429&&attempt<3&&delay<=900000){
            statement(db,"UPDATE "+table+" SET state='retry_wait',error='HTTP 429',attempts=?,next_at=?,target=? WHERE message_id=?").run(attempt+1,now()+delay,target,m.id);
            onChange();
          }else mark(e.rejected===true?'failed':'uncertain',e.rejected===true&&/^HTTP \d+$|^(飞书|钉钉)返回错误$/.test(e.message)?e.message:'通知结果未确认，请核对接收端');
        }
      }
    }finally{notifyingSlots.delete(slot);try{armNotification(slot);}finally{finish();}}
  }
  function notificationFailures(){
    return slots.flatMap(slot=>{
    const cfg=notificationSettings(slot),target=cfg?.enabled&&cfg.url?notificationTarget(cfg):'',table=notificationTable(slot);
    return statement(db,"SELECT n.message_id,m.name,m.phone,m.received,n.state,n.error,n.target FROM "+table+" n JOIN messages m ON m.id=n.message_id WHERE n.state IN ('failed','uncertain','interrupted') ORDER BY m.received DESC,m.rowid DESC LIMIT 100").all().map(({target:stored,...row})=>({...row,destination:slot,canRetry:row.state==='failed'&&!!target&&stored===target&&/^(?:HTTP (?:400|401|403|404|410|413|415|422|429)|飞书返回错误|钉钉返回错误)$/.test(row.error)}));
    }).sort((a,b)=>b.received-a.received).slice(0,100);
  }
  function retryNotification(id,slot='primary'){
    if(!slots.includes(slot))throw Error('通知目标无效');const table=notificationTable(slot);
    if(closed||isDraining()||getSettings()?.archived||typeof id!=='string'||id.length>512)throw Error('通知不可补发');
    const cfg=notificationSettings(slot);if(!cfg?.enabled||!cfg.url)throw Error('请启用通知');
    const target=notificationTarget(cfg),row=statement(db,'SELECT state,error,target FROM '+table+' WHERE message_id=?').get(id);
    if(!row||row.state!=='failed'||row.target!==target||!/^(?:HTTP (?:400|401|403|404|410|413|415|422|429)|飞书返回错误|钉钉返回错误)$/.test(row.error))throw Error('通知结果未知、已处理或配置变更，请先核对接收端');
    statement(db,"UPDATE "+table+" SET state='pending',error='',attempts=0,next_at=0 WHERE message_id=?").run(id);onChange();void notify().catch(()=>{});return {ok:true};
  }
  const contact=statement(db,"INSERT INTO contacts(phone,name,updated,phone_number,referral) VALUES(?,?,?,?,?) ON CONFLICT(phone) DO UPDATE SET name=CASE WHEN excluded.name='' OR excluded.name=excluded.phone OR excluded.name=excluded.phone_number OR excluded.name=contacts.phone_number THEN contacts.name WHEN excluded.updated>=contacts.updated OR contacts.name='' OR contacts.name=contacts.phone OR contacts.name=contacts.phone_number THEN excluded.name ELSE contacts.name END,updated=MAX(contacts.updated,excluded.updated),phone_number=CASE WHEN excluded.phone_number<>'' THEN excluded.phone_number ELSE contacts.phone_number END,referral=CASE WHEN contacts.referral='' THEN excluded.referral ELSE contacts.referral END");
  const insert=statement(db,"INSERT OR IGNORE INTO messages(id,phone,name,body,received,state,attachment,unread,referral,translation_state,ingested_at,quiet_ack) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)");
  const updateMessage=statement(db,"UPDATE messages SET state=?,intent=?,reply=?,remote_id=?,error=?,auto_sent_at=? WHERE id=?");
  const saveAutoDelay=statement(db,"UPDATE messages SET auto_delay_ms=? WHERE id=? AND state='pending'");
  const saveAutoQueueTime=statement(db,"UPDATE messages SET auto_queue_ms=?-ingested_at WHERE id=? AND state='pending' AND ingested_at>0 AND ingested_at<=?");
  // Record the time the transport confirms a real automatic send. Failed,
  // uncertain and suppressed replies must not inherit the inbound time.
  const update={run:(state,intent,reply,remoteId,error,id)=>updateMessage.run(state,intent,reply,remoteId,error,state==='sent'&&remoteId?now():0,id)};
  const enrichMessage=statement(db,"UPDATE messages SET referral=? WHERE id=? AND phone=? AND referral=''");
  const enrichContent=statement(db,"UPDATE messages SET body=CASE WHEN body='' THEN ? ELSE body END,attachment=CASE WHEN attachment='' THEN ? ELSE attachment END WHERE id=? AND phone=? AND ((body='' AND ?<>'') OR (attachment='' AND ?<>''))");
  const enrichDevice=statement(db,"UPDATE outgoing SET attachment=? WHERE remote_id=? AND phone=? AND state IN ('device_sent','device_history') AND attachment=''");
  const enrichContact=statement(db,"UPDATE contacts SET phone_number=CASE WHEN phone_number='' THEN ? ELSE phone_number END,referral=CASE WHEN referral='' THEN ? ELSE referral END WHERE phone=? AND ((phone_number='' AND ?<>'') OR (referral='' AND ?<>'')) AND EXISTS(SELECT 1 FROM messages WHERE id=? AND phone=contacts.phone)");
  db.exec("CREATE INDEX IF NOT EXISTS messages_remote ON messages(remote_id) WHERE remote_id<>''; CREATE INDEX IF NOT EXISTS outgoing_remote ON outgoing(remote_id) WHERE remote_id<>''");
  const externalOutgoing=statement(db,"INSERT OR IGNORE INTO outgoing(id,phone,body,created,state,remote_id,attachment) VALUES(?,?,?,?,?,?,?)");
  const knownOutbound=statement(db,"SELECT 1 FROM outgoing WHERE remote_id=? UNION ALL SELECT 1 FROM messages WHERE remote_id=? LIMIT 1");
  const deviceEcho=statement(db,"SELECT o.phone,c.phone_number FROM outgoing o LEFT JOIN contacts c ON c.phone=o.phone WHERE o.remote_id=? AND o.state IN ('device_sent','device_history')");
  const storedNumber=statement(db,"SELECT phone_number FROM contacts WHERE phone=?");
  const promoteDevice=statement(db,"UPDATE outgoing SET state='device_sent' WHERE remote_id=? AND phone=? AND state='device_history'");
  const relatedContacts=statement(db,"SELECT phone,name,paused,opted_out,automation_resumed_at FROM contacts WHERE phone=? OR (?<>'' AND (phone_number=? OR phone=?))");
  // Reconcile a human reply recovered from history only when there was
  // already local automation to interrupt. Initial imports and older
  // replays must not pause customers or undo an explicit later resume.
  function recoveredTakeover(phone,timestamp,prior){
    if(!prior||prior.paused||prior.opted_out||timestamp<=prior.automation_resumed_at||timestamp>now()+60000||now()-timestamp>=86400000)return false;
    const activeFlow=readFlow.get(phone),pending=statement(db,"SELECT 1 FROM messages WHERE phone=? AND state='pending' AND received<=? LIMIT 1").get(phone,timestamp);
    if(!activeFlow&&!pending)return false;
    const latest=statement(db,"SELECT MAX(received) AS t FROM messages WHERE phone=? AND state IN ('sent','sending','uncertain')").get(phone).t;
    if(latest!==null&&timestamp<=latest)return false;
    // An equal-second timestamp is ambiguous; do not overwrite a more
    // recent explicit resume or known automated message.
    return true;
  }
  function deviceTakeover(m,phone,takeovers){
    // Only exact, already known number mappings are trusted. Do not merge
    // chat records or change the address used to send a reply.
    for(const prior of relatedContacts.all(m.from,phone,phone,phone)){
      const recent=!m.history&&Math.abs(now()-m.timestamp)<=120000;
      if(prior.paused||prior.opted_out||m.timestamp<=prior.automation_resumed_at)continue;
      if(recent||recoveredTakeover(prior.phone,m.timestamp,prior)){
        pauseContact.run(1,prior.phone,'device',m.timestamp);clearFlow.run(prior.phone);takeovers.add(prior.phone);
      }
    }
  }
  function enqueue(items){
    if(!items.length)return;
    const result=transaction(db,()=>{
      let added=0,enriched=0,liveAdded=0;const takeovers=new Set();
      for(const m of items){
        const source=referral(m.referral),meta=source?JSON.stringify(source):'',phone=digits(m.phoneNumber)||digits(m.from)||(m.outgoing?digits(storedNumber.get(m.from)?.phone_number):'');
        if(m.outgoing){
          if(!m.id)continue;
          if(knownOutbound.get(m.id,m.id)){
            // A history batch and its realtime echo may use different routing
            // addresses. Only reconcile an exact, known number mapping; retain
            // the original conversation and never treat an automated echo as human.
            const canonical=phone;
            const echoes=deviceEcho.all(m.id);
            for(const echo of echoes){
              const original=digits(echo.phone)||digits(echo.phone_number);
              if(echo.phone!==m.from&&(!canonical||canonical!==original))continue;
              if(m.attachment)enriched+=Number(enrichDevice.run(JSON.stringify(m.attachment),m.id,echo.phone).changes);
              if(!m.history&&promoteDevice.run(m.id,echo.phone).changes){
                enriched++;deviceTakeover({...m,from:echo.phone},canonical||original,takeovers);
              }
            }
            continue;
          }
          const body=m.attachment?'[附件] '+String(m.attachment.name||'attachment').slice(0,120)+(m.text?'\n'+m.text:''):m.text;if(!body)continue;
          const id='device-'+crypto.createHash('sha256').update(m.id).digest('hex');
          if(externalOutgoing.run(id,m.from,body,m.timestamp,m.history?'device_history':'device_sent',m.id,m.attachment?JSON.stringify(m.attachment):'').changes){
            const prior=statement(db,'SELECT name,paused,opted_out,automation_resumed_at FROM contacts WHERE phone=?').get(m.from);contact.run(m.from,prior?.name||phone||m.from,m.timestamp,phone,'');added++;
            // Historical messages imported for a new contact are not evidence
            // of an ongoing human takeover. Existing active chats are checked.
            if(!m.history||prior)deviceTakeover(m,phone,takeovers);
            else if(phone)for(const related of relatedContacts.all(m.from,phone,phone,phone))if(related.phone!==m.from&&recoveredTakeover(related.phone,m.timestamp,related)){pauseContact.run(1,related.phone,'device',m.timestamp);clearFlow.run(related.phone);takeovers.add(related.phone);}
          }
          continue;
        }
        const name=callAsset(m.attachment)?statement(db,'SELECT name FROM contacts WHERE phone=?').get(m.from)?.name||m.name:m.name;
        const body=captionText(m.text,m.attachment),translationConfig=getTranslation(),translationEnabledAt=Number(translationConfig?.enabledAt),kind=m.attachment?mediaKind(m.attachment):'';
        const translationPending=!!translationConfig?.enabled&&Number.isSafeInteger(translationEnabledAt)&&translationEnabledAt>0&&now()>=translationEnabledAt&&m.timestamp>=translationEnabledAt&&(!!body.trim()||kind==='audio'||kind==='video'&&!(m.attachment.size>MAX));
        const quiet=!m.history&&!m.attachment&&isQuietAcknowledgement(body);
        if(insert.run(m.id,m.from,name,body,m.timestamp,m.history?'history':'pending',m.attachment?JSON.stringify(m.attachment):'',m.history?0:1,meta,translationPending?'pending':'',now(),quiet?1:0).changes){
          added++;contact.run(m.from,name,m.timestamp,phone,meta);if(!m.history&&!quiet){liveAdded++;queueNotification(m,body);}
        }else{
          // Fill only absent fields. Do not re-open processed messages,
          // change unread flags or overwrite an existing transcription.
          const body=captionText(m.text,m.attachment),asset=m.attachment?JSON.stringify(m.attachment):'';
          if(body||asset)enriched+=Number(enrichContent.run(body,asset,m.id,m.from,body,asset).changes);
          // Replay may contain metadata that was absent on the first delivery.
          // Only fill missing values for the same message and routing address.
          if(meta)enriched+=Number(enrichMessage.run(meta,m.id,m.from).changes);
          if(phone||meta)enriched+=Number(enrichContact.run(phone,meta,m.from,phone,meta,m.id).changes);
          if(name&&name!==m.from&&name!==phone)enriched+=Number(statement(db,"UPDATE contacts SET name=? WHERE phone=? AND (name='' OR name=phone OR name=phone_number) AND EXISTS(SELECT 1 FROM messages WHERE id=? AND phone=contacts.phone)").run(name,m.from,m.id).changes);
        }
      }
      return {added,enriched,liveAdded,takeovers};
    });
    for(const phone of result.takeovers){burstWaits.delete(phone);replyWaitIds.delete(phone);}
    if(result.added||result.enriched){if(identityWait&&digits(statement(db,'SELECT phone_number FROM contacts WHERE phone=?').get(identityWait.phone)?.phone_number))wakeIdentity(identityWait.phone);onChange();}
    if(result.liveAdded)try{onInbound(result.liveAdded);}catch{}
    if(getTranslation()?.enabled)for(const m of items)if(!m.outgoing)void ensureTranslation(m.id).catch(()=>{});
    if(cacheRoot&&(result.added||result.enriched)){
      for(const m of items){
        if(!m.attachment||!['image','audio','video','sticker'].includes(mediaKind(m.attachment))||m.history&&now()-m.timestamp>86400000)continue;
        const id=m.outgoing?'device-'+crypto.createHash('sha256').update(m.id).digest('hex'):m.id;
        if(prefetchQueue.size<64&&!chatCache.has('media',id))prefetchQueue.add(id);
      }
      void prefetchMedia();
    }
    void drain().catch(()=>console.error('AutoMsg reception worker failed'));
    void notify().catch(()=>console.error('AutoMsg notification worker failed'));
  }
  async function downloadAsset(asset,settings,maxBytes){
    if(settings?.kind==='native'&&asset.provider==='native')return settings.nativeDownload(asset,maxBytes);
    throw Error('历史附件未缓存');
  }
  async function cachedDownload(id,asset,s,max=MAX){
    const checked=value=>{if(value.data.length>max)throw Error('附件超过识别大小限制');return value;};
    const existing=id&&chatCache.get('media',id);if(existing)return checked(existing);
    if(!id||!cacheRoot)return downloadAsset(asset,s,max);
    const key=id+':'+max;
    if(mediaFlight.has(key))return checked(await mediaFlight.get(key));
    // A full-size prefetch can satisfy a concurrent smaller recognition request.
    if(max!==MAX&&mediaFlight.has(id+':'+MAX))return checked(await mediaFlight.get(id+':'+MAX));
    if(downloads>=3)throw Error('附件下载任务过多');
    downloads++;
    const pending=Promise.resolve().then(()=>downloadAsset(asset,s,max)).then(value=>{chatCache.put('media',id,value);return value;}).finally(()=>{downloads--;mediaFlight.delete(key);finish();});
    mediaFlight.set(key,pending);return checked(await pending);
  }
  function attachmentRow(id){
    if(/^manual:[a-f0-9]{32}$/.test(id))return statement(db,"SELECT phone,attachment FROM outgoing WHERE id=? AND media_id LIKE 'local:%' AND attachment<>''").get(id.slice(7));
    return /^device-[a-f0-9]{64}$/.test(id)?statement(db,"SELECT phone,attachment FROM outgoing WHERE id=? AND state IN ('device_sent','device_history')").get(id):statement(db,'SELECT phone,attachment FROM messages WHERE id=?').get(id);
  }
  function restorePrefetch(){
    if(!cacheRoot)return;
    const rows=statement(db,"SELECT id FROM (SELECT id,received AS ts FROM messages WHERE attachment<>'' UNION ALL SELECT id,created AS ts FROM outgoing WHERE attachment<>'' AND state IN ('device_sent','device_history')) WHERE ts>=? ORDER BY ts DESC LIMIT 24").all(now()-86400000);
    for(const row of rows)if(prefetchQueue.size<64&&!chatCache.has('media',row.id))prefetchQueue.add(row.id);
    void prefetchMedia();
  }
  async function prefetchMedia(){
    if(prefetchRunning||closed||isDraining()||!cacheRoot)return;
    prefetchRunning=true;
    try{
      while(prefetchQueue.size&&!closed&&!isDraining()&&!getSettings()?.archived){
        const settings=getSettings();if(settings?.kind==='native'&&settings.nativeReady&&!settings.nativeReady())break;
        const id=prefetchQueue.values().next().value;prefetchQueue.delete(id);
        const row=attachmentRow(id);
        if(!row?.attachment||chatCache.has('media',id))continue;
        try{const asset=JSON.parse(row.attachment);if(['image','video','audio','sticker'].includes(mediaKind(asset)))await cachedDownload(id,asset,settings);}catch{if(settings?.kind==='native'&&settings.nativeReady&&!settings.nativeReady()){prefetchQueue.add(id);break;}}
      }
    }finally{prefetchRunning=false;finish();}
  }
  async function customerAvatar(phone){
    if(closed)throw Error('头像不可用');
    const contact=statement(db,'SELECT phone_number FROM contacts WHERE phone=?').get(phone);if(!contact)throw Error('客户不存在');
    const verified=digits(contact.phone_number),key=verified||phone;
    const saved=chatCache.get('avatar',key)||chatCache.get('avatar',phone);if(saved)return saved;
    const s=getSettings();if(isDraining()||s?.archived||typeof s?.nativeAvatar!=='function'||!cacheRoot||s.nativeReady?.()===false||avatarMiss.get(key)>now())throw Error('头像不可用');
    if(avatarFlight.has(key))return avatarFlight.get(key);
    if(avatarFlight.size>=64)throw Error('头像请求过多');
    let attempted=false;
    const job=avatarLimiter.run(async()=>{
      const current=getSettings();if(closed||isDraining()||current?.archived||current?.nativeReady?.()===false||typeof current?.nativeAvatar!=='function')throw Error('头像不可用');
      attempted=true;const url=new URL(await current.nativeAvatar(phone,verified));
      if(url.protocol!=='https:'||!['pps.whatsapp.net','mmg.whatsapp.net','media.whatsapp.net'].includes(url.hostname)||url.username||url.password||url.port)throw Error('头像地址无效');
      const response=await fetchImpl(url.href,{redirect:'error',signal:AbortSignal.timeout(10000)});
      const mime=String(response.headers.get('content-type')||'').split(';')[0].toLowerCase();
      if(!response.ok||!response.body||!['image/jpeg','image/png','image/webp'].includes(mime)||Number(response.headers.get('content-length'))>512*1024){await discardBody(response);throw Error('头像不可用');}
      const value=await readAttachment(response.body,mime,'avatar',512*1024);chatCache.put('avatar',key,value);avatarMiss.delete(key);return value;
    }).catch(e=>{if(attempted&&!closed&&getSettings()?.nativeReady?.()!==false){if(avatarMiss.size>=256)avatarMiss.delete(avatarMiss.keys().next().value);avatarMiss.set(key,now()+5*60000);}throw e;}).finally(()=>{avatarFlight.delete(key);finish();});
    avatarFlight.set(key,job);return job;
  }
  async function recognizeVoice(asset,s,speech,phone,id,{probe=false,languageOverride=''}={}){
    const allowed=()=>!closed&&!isDraining()&&getSpeech()===speech&&!getSettings()?.archived&&(!phone||!statement(db,'SELECT opted_out FROM contacts WHERE phone=?').get(phone)?.opted_out&&!pendingStop(db,phone));
    const contact=statement(db,'SELECT phone_number FROM contacts WHERE phone=?').get(phone),region=country(contact?.phone_number||phone).region;
    let metadata={language:'',confidence:null};
    const text=await withSpeechSlot(()=>cloudGuard.run('speech',speech,async()=>{
      if(!allowed())throw Error('语音识别配置已变更');
      const audio=await cachedDownload(id,asset,s);
      if(!allowed())throw Error('语音识别配置已变更');
      return transcribeWithLanguageRecovery(speech,audio.mime==='application/octet-stream'&&/^(audio\/|video\/mp4)/i.test(asset.mime||'')?{...audio,mime:asset.mime}:audio,fetchImpl,{region,languageOverride,allowed,recordUsage:delta=>cloudGuard.reserveRequests('speech',speech,delta),onMetadata:value=>{metadata=value;}});
    },{probe}));
    return {text,metadata};
  }
  // Manual retries only recover the transcript; never replay an old reception flow.
  async function retryVoice(phone,id,languageOverride=''){
    if(closed||isDraining())throw Error('服务正在关闭或更新');
    const speech=getSpeech(),s=getSettings();if(!speech?.enabled||!s||s.archived)throw Error('请先启用语音识别');
    const m=statement(db,'SELECT * FROM messages WHERE phone=? AND id=?').get(phone,id);
    const guided=['语音引导','视频引导'].includes(m?.intent)&&['sent','cooldown'].includes(m.state);
    const asset=m&&!m.body&&(guided||!m.reply&&((m.state==='failed'&&m.error.startsWith('语音识别'))||['unsupported','expired'].includes(m.state)))?speechAsset(m.attachment,speech):null;
    if(!asset)throw Error('该消息不能重新识别');
    if(active.has(phone)||active.size>=limit)throw Error('消息处理中，请稍后重试');
    active.add(phone);
    try{
      const recognized=await recognizeVoice(asset,s,speech,phone,id,{probe:true,languageOverride}),text=recognized.text;
      if(closed||getSpeech()!==speech||getSettings()?.archived)throw Error('语音识别配置已变更');
      const attachment=JSON.stringify({...asset,...(videoAsset(m.attachment)?{speech:'recognized'}:{}),speechRecognition:recognized.metadata});
      const result=statement(db,"UPDATE messages SET body=?,attachment=?,state=?,error='' WHERE id=? AND phone=? AND body='' AND state=?").run(text,attachment,guided?m.state:'recognized',id,phone,m.state);
      if(!result.changes)throw Error('消息状态已变更');
      onChange();void ensureTranslation(id).catch(()=>{});return {ok:true};
    }catch{throw Error('重新识别失败，请检查识别服务或语音附件');}
    finally{active.delete(phone);if(!closed){void drain().catch(()=>{});void notify().catch(()=>{});}finish();}
  }
  async function retranscribeVoice(phone,id,languageOverride=''){
    if(closed||isDraining())throw Error('服务正在关闭或更新');
    const speech=getSpeech(),settings=getSettings();
    if(!speech?.enabled||!settings||settings.archived)throw Error('请先启用语音识别');
    const m=statement(db,'SELECT * FROM messages WHERE phone=? AND id=?').get(phone,id),asset=m?speechAsset(m.attachment,speech):null;
    if(!m?.body?.trim()||!asset||m.state==='pending')throw Error('该消息不能重新识别');
    if(active.has(phone)||active.size>=limit)throw Error('消息处理中，请稍后重试');
    active.add(phone);
    try{
      const recognized=await recognizeVoice(asset,settings,speech,phone,id,{probe:true,languageOverride});
      if(closed||getSpeech()!==speech||getSettings()?.archived)throw Error('语音识别配置已变更');
      const attachment=JSON.stringify({...asset,...(videoAsset(m.attachment)?{speech:'recognized'}:{}),speechRecognition:recognized.metadata});
      const changed=statement(db,"UPDATE messages SET body=?,attachment=?,translation='',translation_language='',translation_state='' WHERE id=? AND phone=? AND body=? AND state=?").run(recognized.text,attachment,id,phone,m.body,m.state);
      if(!changed.changes)throw Error('消息状态已变更');
      onChange();void ensureTranslation(id).catch(()=>{});return {ok:true};
    }catch(error){if(error?.message==='语音识别配置已变更'||error?.message==='服务正在关闭或更新')throw error;throw Error('重新识别失败，请检查识别服务、语言设置或语音附件');}
    finally{active.delete(phone);if(!closed){void drain().catch(()=>console.error('AutoMsg reception worker failed'));void notify().catch(()=>console.error('AutoMsg notification worker failed'));}finish();}
  }
  function recognizeVisual(m,s,source,vision,kind){
    const allowed=()=>!closed&&!isDraining()&&getVision()===vision&&getSettings()?.enabled&&!getSettings()?.archived&&!statement(db,'SELECT paused OR opted_out AS blocked FROM contacts WHERE phone=?').get(m.phone)?.blocked&&!pendingStop(db,m.phone);
    if(!allowed())return processMessage(m,s);
    return (async()=>{
      const started=performance.now();let analysis={category:'unknown',model:'',description:'',status:'failed'};
      try{
        analysis=await withVisionSlot(async()=>{
          if(!allowed())throw Error('识别已取消');
          const asset=await cachedDownload(m.id,source,s,MAX_IMAGE);
          if(!allowed())throw Error('识别已取消');
          return {...await (kind==='video'?classifyVideo:classifyImage)(vision,asset,fetchImpl),status:'ok'};
        });
      }catch{}
      if(closed)return;
      if(!allowed())analysis={category:'unknown',model:'',description:'',status:'skipped'};
      utilities.task(m.id,'vision',started,analysis.status);
      const attachment=JSON.stringify({...source,vision:analysis});
      const saved=statement(db,"UPDATE messages SET attachment=? WHERE id=? AND state='pending'").run(attachment,m.id);
      if(!saved.changes)return;
      onChange();if(!isDraining())return processMessage({...m,attachment},getSettings());
    })();
  }
  function processIncoming(m,s){
    const call=callAsset(m.attachment);if(call)return processCall(m,s,call);
    // Also normalize pending records saved by older versions.
    const caption=captionText(m.body,m.attachment);
    if(caption!==m.body){
      statement(db,"UPDATE messages SET body=? WHERE id=? AND state='pending'").run(caption,m.id);
      m={...m,body:caption};
    }
    const image=imageAsset(m.attachment);
    if(image){
      const vision=getVision(),customer=statement(db,'SELECT paused,opted_out FROM contacts WHERE phone=?').get(m.phone);
      const state=routingState(readFlow.get(m.phone),now());
      // A recent successful image directory already asks what the customer
      // needs. More captionless images need no additional AI or reply.
      if(!caption&&(!state||Array.isArray(state.menu))&&s?.enabled&&!s.archived&&customer&&!customer.paused&&!customer.opted_out&&!pendingStop(db,m.phone)&&m.received&&m.received<=now()+60000&&now()-m.received<86400000){
        const recent=statement(db,"SELECT 1 FROM messages WHERE phone=? AND state='sent' AND intent='业务目录' AND received>=? AND received<=? AND CASE WHEN json_valid(attachment) THEN (json_extract(attachment,'$.kind')='image' OR lower(COALESCE(json_extract(attachment,'$.mime'),'')) LIKE 'image/%') ELSE 0 END LIMIT 1").get(m.phone,m.received-60000,m.received);
        if(recent){update.run('cooldown','业务目录','','','已发送图片引导',m.id);onChange();return;}
      }
      const options={state,clock:now(),account:s?.phone};
      if(!vision?.enabled||image.vision||!visualCandidate(image,'image')||!s?.enabled||s.archived||!customer||customer.paused||customer.opted_out||pendingStop(db,m.phone)||!m.received||m.received>now()+60000||now()-m.received>=86400000||imageTextRoute(matcher(),m.body,options)||/^(stop|unsubscribe|退订|取消订阅|start|subscribe|重新订阅)$/i.test(m.body))return processMessage(m,s);
      return recognizeVisual(m,s,image,vision,'image');
    }
    // Do not charge ASR, feed a failed video into the welcome flow, or
    // leave a blank transcript waiting for translation. Keep captions routable.
    const largeVideo=!m.body&&videoAsset(m.attachment);
    if(largeVideo?.size>MAX&&s?.enabled&&!s.archived&&m.received&&m.received<=now()+60000&&now()-m.received<86400000){
      const contact=statement(db,'SELECT opted_out FROM contacts WHERE phone=?').get(m.phone);
      if(!contact||contact.opted_out||pendingStop(db,m.phone))return processMessage(m,s);
      statement(db,"UPDATE messages SET translation_state='' WHERE id=? AND translation_state='pending'").run(m.id);
      saveDecision.run(JSON.stringify({kind:'oversize_video'}),m.id);
      update.run('failed','','','','视频超过 16 MiB，未下载或识别。可请客户改发短片、截图或文字。',m.id);
      onChange();return;
    }
    const speech=getSpeech(),asset=!m.body&&speech?.enabled&&!s?.archived?speechAsset(m.attachment,speech):null;
    if(!asset){
      const video=!caption?videoAsset(m.attachment):null,vision=getVision();
      if(!video||video.vision||!visualCandidate(video,'video')||!vision?.enabled||!vision.video||!s?.enabled||s.archived||!m.received||m.received>now()+60000||now()-m.received>=86400000)return processMessage(m,s);
      return recognizeVisual(m,s,video,vision,'video');
    }
    const customer=statement(db,'SELECT opted_out FROM contacts WHERE phone=?').get(m.phone);
    if(customer?.opted_out||pendingStop(db,m.phone))return processMessage(m,s);
    if(!m.received||m.received>now()+60000||now()-m.received>=86400000){update.run('expired','','','','',m.id);onChange();return;}
    return (async()=>{
      let text,speechRecognition;const started=performance.now();
      try{
        const recognized=await recognizeVoice(asset,s,speech,m.phone,m.id);text=recognized.text;speechRecognition=recognized.metadata;utilities.task(m.id,'speech',started,'recognized');
      }catch(error){
        if(!closed)utilities.task(m.id,'speech',started,'failed',Number.isInteger(error?.status)&&error.status>=100&&error.status<=599?'HTTP '+error.status:'');
        if(closed||isDraining())return;
        if(getSpeech()!==speech||getSettings()?.archived){update.run('disabled','','','','语音识别配置已变更，未自动回复',m.id);onChange();return;}
        if(pendingStop(db,m.phone)||statement(db,'SELECT opted_out FROM contacts WHERE phone=?').get(m.phone)?.opted_out)return processMessage(m,getSettings());
        const reason=[429,502,503,504].includes(error?.status)?'服务暂不可用':error?.status===401||error?.status===403?'请检查接口密钥或权限':'请查看语音或人工回复';
        update.run('failed','','','','语音识别失败：'+reason,m.id);onChange();return;
      }
      // Persist text and its reply eligibility together. A configuration
      // change must remain effective even if a hot update is draining.
      const attachment=JSON.stringify({...asset,...(videoAsset(m.attachment)?{speech:'recognized'}:{}),speechRecognition});
      const settings=getSettings(),changed=getSpeech()!==speech||!settings||settings.archived;
      if(changed){
        statement(db,"UPDATE messages SET body=?,attachment=?,state='disabled',error=? WHERE id=? AND state='pending'").run(text,attachment,'语音识别配置已变更，未自动回复',m.id);
        onChange();return;
      }
      const saved=statement(db,"UPDATE messages SET body=?,attachment=? WHERE id=? AND state='pending'").run(text,attachment,m.id);
      if(!saved.changes)return;
      onChange();void ensureTranslation(m.id).catch(()=>{});
      if(closed||isDraining())return;
      return processMessage({...m,body:text,attachment},settings);
    })();
  }
  // Calls are observations, not ordinary inbound messages: they never
  // open/extend a service window or consume a question in an active flow.
  function processCall(m,s,call){
    const c=statement(db,'SELECT paused,opted_out,language,referral FROM contacts WHERE phone=?').get(m.phone),intent=call.name;
    const set=(state,reply='',id='',error='')=>{update.run(state,intent,reply,id,error,m.id);onChange();};
    if(!c||!s?.enabled||s.archived||c.paused||c.opted_out||pendingStop(db,m.phone)||!m.received||m.received>now()+60000||now()-m.received>120000){set('call_received');return;}
    if(statement(db,"SELECT 1 FROM messages WHERE phone=? AND received>=? AND state IN ('sent','sending','uncertain') AND intent IN ('语音来电','视频来电') LIMIT 1").get(m.phone,now()-300000)){set('cooldown');return;}
    const state=routingState(readFlow.get(m.phone),now());
    if(state?.postAttachment){set('call_received');return;}
    let advertisement=false;try{advertisement=referral(JSON.parse(c.referral||'null'))?.type==='ad';}catch{}
    const options={state,clock:now(),account:s.phone,previousLanguage:c.language,advertisement};
    const route=routeMedia(matcher(),options,'call'),text=route.plan.reply;
    return (async()=>{
      set('sending',text);
      try{
        const result=await deliver({settings:s,phone:m.phone,text,fetchImpl,canSend:()=>{const customer=statement(db,'SELECT paused,opted_out FROM contacts WHERE phone=?').get(m.phone),settings=getSettings();return !!customer&&!customer.paused&&!customer.opted_out&&!!settings?.enabled&&!settings.archived&&!pendingStop(db,m.phone);}});
        if(result.cancelled)set('call_received');
        else if(!result.ok)set('failed',text,'','HTTP '+result.status);
        else {if(result.id&&route.plan.state&&(!state||state.expires<=now()))saveFlow.run(m.phone,JSON.stringify(route.plan.state));set(result.id?'sent':'uncertain',text,result.id||'');}
      }catch{set('uncertain',text,'','请求中断，避免重复发送');}
    })();
  }
  function supportReplyBlocked(m){
    // Do not race a newer human reply or repeat even after an uncertain send.
    if(statement(db,"SELECT 1 FROM outgoing WHERE phone=? AND created>=? AND state IN ('pending','sending','sent','uncertain','interrupted','device_sent','device_history') LIMIT 1").get(m.phone,m.received))return true;
    return !!statement(db,"SELECT 1 FROM messages WHERE phone=? AND id<>? AND max(received,coalesce(auto_sent_at,0))>=? AND state IN ('sent','sending','uncertain','interrupted') AND CASE WHEN json_valid(decision_trace) THEN json_extract(decision_trace,'$.kind') END='support_no_reply' LIMIT 1").get(m.phone,m.id,now()-86400000);
  }
  function processMessage(m,s,cloud=null){
        const c=statement(db,'SELECT * FROM contacts WHERE phone=?').get(m.phone);
        if(!c){update.run('failed','','','','客户不存在',m.id);onChange();return;}
        const set=(state,intent='',reply='',id='',error='')=>{update.run(state,intent,reply,id,error,m.id);onChange();};
        if(/^(stop|unsubscribe|退订|取消订阅)$/i.test(m.body.trim())){statement(db,'UPDATE contacts SET opted_out=1,paused=1,takeover_reason=\'\',takeover_at=0 WHERE phone=?').run(m.phone);clearFlow.run(m.phone);set('opted_out');return;}
        if(/^(start|subscribe|重新订阅)$/i.test(m.body.trim())&&c.opted_out){statement(db,'UPDATE contacts SET opted_out=0,paused=1,takeover_reason=\'\',takeover_at=0 WHERE phone=?').run(m.phone);clearFlow.run(m.phone);set('opted_in');return;}
        if(c.opted_out){set('opted_out_hold');return;}
        const image=imageAsset(m.attachment),audio=audioAsset(m.attachment);let video=false;try{const a=JSON.parse(m.attachment||'null');video=mediaKind(a)==='video'||/^video\//i.test(a?.mime||'');}catch{}
        const rules=matcher(),existing=readFlow.get(m.phone);
        const clock=now(),state=routingState(existing,clock);
        if(state?.confirmIntent&&state.account===s?.phone&&!c.paused&&state.ignoreThrough>=m.seq){
          set('grouped','','','','确认询问前已收到，保留原消息');return;
        }
        if(!m.body&&!image&&!audio&&!video&&!state?.postAttachment){set('unsupported');return;}
        if(!m.received||m.received>now()+60000||now()-m.received>=86400000){set('expired');return;}
        // A courtesy exchange does not consume the customer's first business turn.
        const first=!statement(db,"SELECT 1 FROM messages WHERE phone=? AND state NOT IN ('grouped','peer_away_reply') AND COALESCE(CASE WHEN intent='节日问候' AND json_valid(decision_trace) THEN json_extract(decision_trace,'$.kind') END,'')<>'holiday_greeting' AND "+notCall+" AND (received<? OR (received=? AND rowid<?)) LIMIT 1").get(m.phone,m.received,m.received,m.seq);
        const oldLang=c.language||(state&&state.account===s?.phone&&clock<state.expires?state.lang:'');
        let lang=language(m.body,oldLang);
        let prefillInput;
        if(m.purchase_group&&JSON.parse(m.purchase_group).kind==='opening'){
          m={...m,body:JSON.parse(m.purchase_group).input};
        }else if(m.purchase_group&&JSON.parse(m.purchase_group).kind==='quick'){
          const group=JSON.parse(m.purchase_group),rule=rules.find(group.ruleId);
          if(!s?.enabled||s.archived||c.paused||state||!rule||rule.receptionMode!=='quick'){
            set(c.paused?'paused':'failed','','','','连续接待配置已变更，请人工查看');return;
          }
          const check=routeIntent(rules,group.input,{first,clock:now(),account:s.phone,previousLanguage:lang});
          if(check?.rule?.id!==group.ruleId||!check.reason?.quick){
            set('failed','','','','连续消息意向已变更，请人工查看');return;
          }
          m={...m,body:group.input};prefillInput=group.input;
        }else if(m.purchase_group){
          const group=JSON.parse(m.purchase_group);
          if(!s?.enabled||s.archived||c.paused||(rules.decide(m.body,now()).match?.id||(()=>{const route=routeIntent(rules,m.body,{first,clock:now(),account:s.phone,previousLanguage:lang});return route?.reason?.kind==='product'?route.rule.id:null;})())!==group.ruleId){set(c.paused?'paused':'failed','','','','合并接待规则或账号状态已变更，请人工查看');return;}
          const rule=rules.find(group.ruleId),details=purchasePrefill(group.input),check=startFromMessage(rule,now(),s.phone,group.input,lang);
          if(!details||check.fields.length!==prefillCount(details)){set('failed','','','','合并接待流程已变更，请人工查看');return;}
          prefillInput=group.input;
        }
        let ad=null;
        try{
          const inlineAd=referral(JSON.parse(m.referral||'null'));
          const storedAd=first?referral(JSON.parse(c.referral||'null')):null;
          ad=inlineAd?.type==='ad'?(inlineAd.headline||storedAd?.type!=='ad'?inlineAd:storedAd):storedAd?.type==='ad'?storedAd:null;
        }catch{}
        const phoneInfo=country(c.phone_number||c.phone),advertisement=!!ad;
        const adPrefillLanguage=!m.attachment?adPrefillReplyLanguage(m.body,{first,ad,previousLanguage:oldLang,region:phoneInfo.region}):'';
        const supportOptions={intent:c.intent,attachment:m.attachment,previousLanguage:oldLang,clock,subject:corrections.subject(c,m)};
        const followup=!state&&!advertisement&&supportFollowup(m.body,supportOptions);
        const supportRoute=followup&&supportFollowupPlan(rules,m.body,supportOptions);
        lang=followup?.language||adPrefillLanguage||language(m.body,oldLang);
        // A provisional reply language is not a stored customer preference.
        if(m.body&&!adPrefillLanguage&&lang!==c.language)statement(db,'UPDATE contacts SET language=? WHERE phone=?').run(lang,m.phone);
        const options={state,first,clock,account:s?.phone,previousLanguage:lang,adPrefillLanguage,prefillInput,knownCustomer:readKnown(c.known_customer,now()),advertisement,phoneCountry:phoneInfo.countryEn,phoneCountryCode:phoneInfo.region};
        if(!c.paused&&!advertisement&&!state?.adChoice&&!state?.confirmIntent&&!state?.postAttachment&&(!state||Array.isArray(state.menu))){
          options.shortContext=shortContext(db,m,c.automation_resumed_at);
        }
        let route=state?.postAttachment||state?.confirmIntent?routeIntent(rules,m.body,options):image?routeImage(rules,m.body,options,image.vision?.status==='ok'&&getVision()?.enabled?image.vision.category:'unknown'):!m.body&&(audio||video)?routeMedia(rules,options,audio?'audio':'video'):routeIntent(rules,m.body,options);
        if(supportRoute){
          if(s?.enabled&&!s.archived&&supportReplyBlocked(m)){set('cooldown','Support');return;}
          route=supportRoute;
        }
        const intentConfig=getIntentRecognition(),preferSemantic=intentConfig?.priority==='ai';
        const activeMenu=!!state&&state.account===s?.phone&&clock<state.expires&&Array.isArray(state.menu);
        const menuWait=activeMenu&&route?.reason?.kind===(state.adChoice?'ad_wait':'menu_wait')&&!m.attachment&&!!intentConfig?.key;
        const eligible=intentConfig?.enabled&&s?.enabled&&!s.archived&&!c.paused&&!pendingStop(db,m.phone)&&!image&&
          (menuWait||!state&&!advertisement);
        const mode=eligible&&semanticMode(rules,m.body,clock,route?.reason,preferSemantic);
        if(cloud&&(cloud.mode!==mode||cloud.config!==intentConfig||cloud.rules!==rules||cloud.flow!==existing?.state))return set('paused','','','','识别期间接待配置或流程已变化');
        if(mode){
          if(!cloud)return (async()=>{
            const allowed=()=>!closed&&!isDraining()&&getIntentRecognition()===intentConfig&&!!getSettings()?.enabled&&!getSettings()?.archived&&!statement(db,'SELECT paused OR opted_out AS blocked FROM contacts WHERE phone=?').get(m.phone)?.blocked&&!pendingStop(db,m.phone);
            const started=performance.now(),epoch=learning.epoch();
            const {result,diagnostic}=await classifyDetailed(intentConfig,m.body,intentFetchImpl,{allowed,cloudGuard,mixed:mode==='mixed',samples:learning.active});
            if(!closed)utilities.task(m.id,'intent',started,result?'matched':'unresolved',result?.intent||diagnostic.reason);
            if(closed||isDraining()||statement(db,'SELECT state FROM messages WHERE id=?').get(m.id)?.state!=='pending')return;
            const latest=statement(db,'SELECT paused,opted_out,intent,intent_manual,automation_resumed_at,takeover_at FROM contacts WHERE phone=?').get(m.phone);
            // Do not deliver an old AI result if a human changed the classification
            // or took over and resumed while the network request was in flight.
            if(latest&&!latest.paused&&!latest.opted_out&&
              (latest.intent_manual&&(latest.intent!==c.intent||!c.intent_manual)||latest.automation_resumed_at!==c.automation_resumed_at||latest.takeover_at!==c.takeover_at)){
              set('paused','','','','识别期间人工操作，已取消本次自动回复');return;
            }
            // A disabled or removed sample must not trigger a late reply.
            const changed=diagnostic.source==='sample'&&epoch!==learning.epoch();
            return processMessage(m,getSettings(),{config:intentConfig,rules,result:changed?null:result,diagnostic:{...diagnostic,mode,...(changed?{reason:'cancelled'}:{})},mode,flow:existing?.state});
          })();
          if(mode==='ad'||mode==='menu'){
            route=routeIntent(rules,m.body,{...options,adReviewed:mode==='ad',menuReviewed:mode==='menu',semanticIntent:cloud.result?.intent});
          }else if(cloud.result){
            const {intent}=cloud.result;
            if(['human','technical','dealer','project'].includes(intent)&&mode==='unmatched'){
              const name=assistanceLabel(intent),reply=pendingReply(lang),rule={intent:name};
              route={rule,match:{intent:name,reply},plan:{reply,mediaId:'',state:null,fields:[],done:true,handoff:true,sideReply:true},reason:{kind:'cloud_intent'}};
            }else{
              const candidate=routeIntent(rules,m.body,{...options,semanticIntent:intent,preferSemantic});
              if(candidate?.reason?.kind==='cloud_intent'){
                if(mode==='mixed')candidate.reason.from=route?.rule?.intent;
                route=candidate;
              }
            }
          }
        }
        if(!c.paused&&s?.enabled&&!s.archived&&route?.rule?.id&&!state?.confirmIntent){
          // A pinned CRM category is neither a user request nor an opt-out.
          // Only recent, actually delivered business turns can be the prior.
          const prior=statement(db,"SELECT CASE WHEN json_valid(decision_trace) THEN json_extract(decision_trace,'$.ruleId') END AS ruleId FROM messages WHERE phone=? AND state='sent' AND intent IN ('Support','Purchase','Distributor','OEM/ODM') AND received>=? AND (received<? OR (received=? AND rowid<?)) AND CASE WHEN json_valid(decision_trace) THEN json_extract(decision_trace,'$.ruleId') END IS NOT NULL ORDER BY received DESC,rowid DESC LIMIT 1")
            .get(m.phone,Math.max(m.received-1800000,c.automation_resumed_at||0)+1,m.received,m.received,m.seq);
          const following=route.plan?.handoff?statement(db,"SELECT substr(body,1,4096) AS body FROM messages WHERE phone=? AND state='pending' AND (received>? OR (received=? AND rowid>?)) AND received<=? ORDER BY received,rowid LIMIT 8")
            .all(m.phone,m.received,m.received,m.seq,m.received+30000).map(row=>row.body):[];
          route=confirmConflict(rules,m.body,options,route,prior?.ruleId,following);
        }
        // Classification is local and separate from delivery. Keep the existing
        // opt-in support follow-up path, never resume a flow or send a file here.
        const extension=c.paused&&!supportRoute&&!followup&&!state&&!cloud&&corrections.extend(m,s);
        const paused=extension?.context?{intent:'Support',context:extension.context,replace:false}:
          c.paused&&s?.enabled&&!s.archived&&!supportRoute&&!followup&&!cloud&&
          (!m.attachment||m.body.trim()&&(audio||image||video))&&!m.quiet_ack&&!state&&
          (!advertisement||route?.reason?.kind==='local_dealer'&&adStoreQuestion(m.body))&&m.received>c.automation_resumed_at&&
          m.received+999>=c.takeover_at&&!pendingStop(db,m.phone)&&
          pausedDecision(db,rules,m,route,clock,c.automation_resumed_at);
        if(paused?.context){
          route={reason:{kind:'handoff_context',context:paused.context},match:{intent:paused.intent},plan:{}};
        }
        const {rule,match,plan}=route||{},switching=route?.reason?.kind==='switch';
        // Record the actual local decision, not a guessed confidence or a
        // successful-delivery claim. Never include raw attachment locators.
        const reason=(followup?{kind:'support_no_reply'}:route?.reason)||(!route?{kind:'unmatched'}:image?{kind:'image'}:audio||video?{kind:'media'}:null);
        if(reason){
          const trace={kind:reason.kind,intent:String(followup?'Support':match?.intent||'').slice(0,120),...(rule?.id?{ruleId:rule.id}:{}),language:lang,...(adPrefillLanguage?{languageEvidence:'ad_prefill_crosscheck'}:{}),...(reason.quick?{quick:true}:{})};
          if(activeMenu&&!state.confirmIntent&&!state.postAttachment){
            trace.menuMode=state.adChoice?'ad':'menu';
            if(reason.kind==='selection'||state.menu.some(x=>x.label&&x.label.trim().toLowerCase()===m.body.trim().toLowerCase())||/^[1-9]\d?$/.test(m.body.trim())&&Number(m.body)<=state.menu.length)trace.menuChoice=true;
          }
          if(trace.menuChoice&&['selection','ad_sales'].includes(reason.kind)&&/^[1-9]$/.test(m.body.trim())&&state.menu.length<=20){
            trace.offered=state.menu.map(e=>({id:e.id,intent:rules.find(e.id)?.intent||''}));
          }
          if(!c.paused&&plan?.handoff&&!plan.menu&&!plan.postAttachment&&!m.attachment&&(!cloud||reason.kind==='match')&&
            (rule?.receptionMode==='quick'||['local_dealer','technical_parameters'].includes(reason.kind)))trace.correctionSource=true;
          if((!state||activeMenu&&!state.adChoice&&!trace.menuChoice)&&!advertisement&&!c.paused&&!c.intent_manual&&!m.attachment&&!m.quiet_ack&&
             rule?.receptionMode==='quick'&&rule.mode==='contains'&&plan?.handoff&&!plan.menu&&
             ['match','explicit_request','cloud_intent','buying_request','project'].includes(reason.kind)){
            const check=reviewPlan(rules,corrections.brief(c,m),match.intent,lang,clock);
            if(check)trace.firstReview={target:check.target,ruleId:check.ruleId};
            else if(suspect(m.body,match.intent,cloud?.diagnostic))trace.reviewManual=true;
          }
          if(reason.recognizedIntent)trace.recognizedIntent=reason.recognizedIntent;
          if(reason.kind==='handoff_context')trace.context=reason.context;
          if(cloud?.diagnostic)trace.diagnostic={...cloud.diagnostic,route:reason.kind};
          if(cloud?.result&&['cloud_intent','ad_handoff','menu_handoff'].includes(reason.kind)){trace.semantic={intent:cloud.result.intent,score:Number(cloud.result.score.toFixed(3)),margin:Number(cloud.result.margin.toFixed(3))};}
          if(reason.from)trace.from=String(reason.from).slice(0,120);
          if(Array.isArray(reason.evidence))trace.evidence=reason.evidence.slice(0,10).map(e=>({kind:e.kind,keyword:String(e.keyword||'').slice(0,120),matched:String(e.matched||'').slice(0,120)}));
          if(Array.isArray(reason.candidates))trace.candidates=reason.candidates.slice(0,20).map(x=>String(x).slice(0,100));
          const reused=plan?.reusedKnown||plan?.state?.reusedKnown;if(reused?.length)trace.reusedFields=reused.slice(0,20);
          saveDecision.run(JSON.stringify(trace),m.id);
        }
        if(s?.enabled&&!s.archived&&c.paused&&supportRoute){
          const status=corrections.support(m,s,supportRoute,true);
          if(status!=='send'){
            set('paused','Support','','',status==='wait'?'技术支持跟进 · 接管满 5 分钟后复核':'人工接管中 · 仅建议话术');
            return;
          }
        }
        if(!s?.enabled||s.archived||(c.paused&&!supportRoute)){
          if(paused&&!c.intent_manual&&paused.intent!==c.intent){
            statement(db,`UPDATE contacts SET intent=? WHERE phone=? AND paused=1 AND opted_out=0 AND intent_manual=0
              AND (intent IN ('','Human assistance') OR ?=1)
              AND NOT EXISTS(SELECT 1 FROM messages WHERE phone=? AND (received>? OR (received=? AND rowid>?)))`)
              .run(paused.intent,m.phone,Number(paused.replace),m.phone,m.received,m.received,m.seq);
          }
          if(match&&!plan.menu&&!plan.sideReply&&!c.paused)statement(db,'UPDATE contacts SET intent=? WHERE phone=? AND intent_manual=0').run(match.intent,m.phone);
          if(paused&&!extension&&!m.attachment&&!m.quiet_ack)corrections.consider(m,s,paused.intent,lang);
          set(c.paused?'paused':'disabled',followup?'Support':plan?.menu?'':match?.intent||'','','',c.paused?(c.takeover_reason==='device'?'其他设备已发送消息 · 自动回复已暂停':'人工接管中 · 未自动回复'):'');return;
        }
        if(!rule){if(existing)clearFlow.run(m.phone);set('unmatched');return;}
        if(!plan.menu&&!plan.sideReply&&!switching)statement(db,'UPDATE contacts SET intent=? WHERE phone=? AND intent_manual=0').run(rule.intent,m.phone);
        const commitPlan=(delivered=true)=>{
          // An administrator may pause the customer while an outbound request is in flight.
          if(statement(db,'SELECT paused FROM contacts WHERE phone=?').get(m.phone).paused||getSettings()?.phone!==s.phone)return;
          if(plan.sideReply){
            if(plan.dealerLocation&&plan.state)saveFlow.run(m.phone,JSON.stringify(plan.state));
            if(plan.handoff){
              statement(db,"UPDATE contacts SET intent=? WHERE phone=? AND intent_manual=0 AND intent=''").run(rule.intent,m.phone);
              if(plan.dealerLocation&&plan.fields?.length){const lead=statement(db,'SELECT level,fields,completed FROM leads WHERE phone=?').get(m.phone);let fields=[];try{fields=JSON.parse(lead?.fields||'[]');}catch{}if(!Array.isArray(fields))fields=[];const keys=new Set(plan.fields.map(f=>f.field));saveLead.run(m.phone,lead?.level||'medium',JSON.stringify([...fields.filter(f=>!keys.has(f.field)),...plan.fields]),lead?.completed||0);}
              pauseContact.run(1,m.phone,!delivered?'delivery_failed':plan.postAttachment?'followup_complete':'special_request');clearFlow.run(m.phone);if(plan.postAttachment)armHandoff();
            }return;}
          const post=delivered?postAttachmentState(rule,plan,s.phone,lang,now()):null;
          if(reason?.kind==='intent_confirmation'){
            plan.state.ignoreThrough=statement(db,'SELECT max(rowid) AS seq FROM messages WHERE phone=?').get(m.phone).seq;
          }
          if(post||plan.state)saveFlow.run(m.phone,JSON.stringify(post||plan.state));else clearFlow.run(m.phone);
          if(plan.menu)return;
          if(switching)statement(db,'UPDATE contacts SET intent=? WHERE phone=? AND intent_manual=0').run(rule.intent,m.phone);
          if(rule.steps?.length||switching||rule.receptionMode==='quick')saveLead.run(m.phone,rule.level||'normal',JSON.stringify(plan.fields),plan.done?1:0);
          else statement(db,"INSERT INTO leads(phone,level) VALUES(?,?) ON CONFLICT(phone) DO UPDATE SET level=excluded.level").run(m.phone,rule.level||'normal');
          if(plan.done&&rule.steps?.some(step=>step.reuseKnown===true)){
            const remembered=JSON.stringify(rememberKnown(rule,plan,c.known_customer,now()));
            if(remembered!==c.known_customer)statement(db,'UPDATE contacts SET known_customer=? WHERE phone=?').run(remembered,m.phone);
          }
          if(post)armHandoff();else if(plan.handoff)pauseContact.run(1,m.phone,delivered?'flow_complete':'delivery_failed');
        };
        let asset=plan.mediaId?media.get(plan.mediaId):null;
        const quickPdfWarning=rule.receptionMode==='quick'&&rule.intent!=='Support'&&plan.mediaId&&asset?.mime!=='application/pdf'?'产品 PDF 不存在或类型不符，仅发送话术，请重新关联 PDF':'';
        if(quickPdfWarning){asset=null;utilities.task(m.id,'delivery',performance.now(),'skipped','pdf_missing');}
        if(plan.mediaId&&!quickPdfWarning)saveReplyMedia.run(plan.mediaId,m.id);
        if(plan.mediaId&&!asset&&!quickPdfWarning){if(plan.handoff)commitPlan(false);pauseContact.run(1,m.phone,'delivery_failed');clearFlow.run(m.phone);set('failed',rule.intent,'[附件未发送]','','素材不存在，请重新关联产品目录');return;}
        const text=renderReply(plan.reply,{name:c.name,phone:m.phone,fields:plan.fields}).slice(0,asset?1024:4096);
        const reply=asset?'[附件] '+asset.name+(text?'\n'+text:''):text;
        if(!reply.trim()){commitPlan();set(plan.done?'completed':'unmatched',rule.intent);return;}
        // Identical configured questions may belong to different steps. A
        // valid continuation must advance, while invalid answers and
        // repeated standalone responses retain the ordinary cooldown.
        const advancing=route?.reason?.kind==='flow'&&!plan.invalid&&!plan.menu;
        if(!plan.handoff&&!plan.postAttachment&&!advancing&&!switching&&!['language_preference','intent_confirmation','intent_confirmed'].includes(route?.reason?.kind)&&statement(db,"SELECT 1 FROM messages WHERE phone=? AND reply=? AND state IN ('sent','sending','uncertain') AND received>=? LIMIT 1").get(m.phone,reply,now()-60000)){set('cooldown',rule.intent,reply);return;}
        return (async()=>{
        set('sending',match.intent,reply);const started=performance.now();
        try{
          const result=await deliver({settings:s,phone:m.phone,text,asset,fetchImpl,canSend:()=>{const customer=statement(db,'SELECT paused,opted_out,intent,takeover_at FROM contacts WHERE phone=?').get(m.phone),settings=getSettings();
            if(!customer||customer.opted_out||!settings?.enabled||settings.archived||pendingStop(db,m.phone))return false;
            if(!supportRoute)return !customer.paused;
            const fresh=supportFollowupPlan(matcher(),m.body,{...supportOptions,intent:customer.intent,clock:now()});
            return settings.phone===s.phone&&customer.paused===c.paused&&customer.takeover_at===c.takeover_at&&fresh?.rule.id===rule.id&&fresh?.plan.reply===plan.reply&&!supportReplyBlocked(m)&&(!c.paused||corrections.support(m,settings,fresh)==='send');
          }});
          utilities.task(m.id,'delivery',started,result.cancelled?'cancelled':result.uncertain?'uncertain':!result.ok?'failed':result.id?'sent':'uncertain',asset?'attachment':'text');
          if(result.cancelled){const latest=statement(db,'SELECT takeover_reason FROM contacts WHERE phone=?').get(m.phone);set('paused',match.intent,'','',latest?.takeover_reason==='device'?'其他设备已发送消息 · 自动回复已取消':'自动回复已取消，未发送');return;}
          if(!result.ok){if(plan.handoff)commitPlan(false);if(asset||reason?.kind==='intent_confirmation'){pauseContact.run(1,m.phone,'delivery_failed');clearFlow.run(m.phone);}set(result.uncertain?'uncertain':'failed',match.intent,reply,result.id||'',result.error||'HTTP '+result.status);return;}
          const id=result.id;
          if(id)commitPlan();
          else if(plan.handoff)commitPlan(false);
          else if(asset||plan.menu||rule.steps?.length||switching){pauseContact.run(1,m.phone);clearFlow.run(m.phone);}
          set(id?'sent':'uncertain',match.intent,reply,id||'',!id&&asset?'附件发送结果未确认，请核对手机端':quickPdfWarning);
          if(id&&plan.handoff&&!c.paused&&rule.receptionMode==='quick'){
            // A review failure must never change a confirmed delivery.
            try{corrections.initial(m.id,s);}catch{console.error('AutoMsg handoff review skipped');}
          }
        }catch{utilities.task(m.id,'delivery',started,'uncertain',asset?'attachment':'text');if(plan.handoff)commitPlan(false);else if(asset||plan.menu||rule.steps?.length||switching){pauseContact.run(1,m.phone);clearFlow.run(m.phone);}set('uncertain',match.intent,reply,'',asset?'附件发送结果未知，请核对手机端，避免重复发送':'请求中断，避免重复发送');}
        })();
  }
  // Only first-contact greetings or bare images may wait briefly. Explicit
  // requests, ongoing flows and opt-out commands retain normal processing.
  const preamble=m=>(!m.attachment&&isGreeting(m.body))||(!m.body.trim()&&!!imageAsset(m.attachment));
  function armBurst(){
    clearTimeout(burstTimer);burstTimer=null;
    if(closed||isDraining()||!burstWaits.size||active.size>=limit)return;
    const s=getSettings();if(s?.kind==='native'&&(s.nativeReceptionReady||s.nativeReady)&&!(s.nativeReceptionReady||s.nativeReady)())return;
    const pending=pendingPhones(db,[...burstWaits.keys()]);
    for(const phone of burstWaits.keys())if(!pending.has(phone)){burstWaits.delete(phone);replyWaitIds.delete(phone);}
    if(!burstWaits.size)return;
    burstTimer=setTimeout(()=>{burstTimer=null;void drain().catch(()=>console.error('AutoMsg burst worker failed'));},Math.max(1,Math.min(...burstWaits.values())-Date.now()));
    burstTimer.unref?.();
  }
  function groupPreamble(m,s){
    if(!(burstDelayMs>0)||!s?.enabled||s.archived||m.purchase_group||pendingStop(db,m.phone)||routingState(readFlow.get(m.phone),now()))return false;
    const customer=statement(db,'SELECT paused,opted_out FROM contacts WHERE phone=?').get(m.phone);
    if(!customer||customer.paused||customer.opted_out||matcher().direct(m.body,now()))return false;
    if(statement(db,"SELECT 1 FROM messages WHERE phone=? AND state NOT IN ('grouped','peer_away_reply') AND "+notCall+" AND (received<? OR (received=? AND rowid<?)) LIMIT 1").get(m.phone,m.received,m.received,m.seq))return false;
    if(!m.received||Math.abs(now()-m.received)>3000)return false;
    const opts={first:true,clock:now(),account:s.phone};
    const command=text=>/^(?:stop|unsubscribe|退订|取消订阅|start|subscribe|重新订阅)$/iu.test(text.trim());
    const plain=row=>!row.attachment&&!row.purchase_group&&!row.referral&&!!row.body.trim()&&!command(row.body);
    const openingText=(row,route)=>plain(row)&&route?.reason?.kind==='directory'&&!route.plan.state?.purchaseDraft;
    if(!preamble(m)&&!openingText(m,routeIntent(matcher(),m.body,opts)))return false;
    const prefix=[m],following=statement(db,"SELECT rowid AS seq,* FROM messages WHERE phone=? AND state='pending' AND (received>? OR (received=? AND rowid>?)) AND received<=? ORDER BY received,rowid LIMIT 8").all(m.phone,m.received,m.received,m.seq,m.received+3000);
    for(const next of following){
      if(!next.attachment&&isPeerAwayReply(next.body))break;
      const text=next.body.trim();
      const route=text&&!next.attachment?routeIntent(matcher(),text,opts):null;
      const explicit=matcher().direct(text,now())||['product','product_list','project','catalogue_sales','email','website','location','local_dealer','support_contact','special_followup','device_fault','human_request','buying_request'].includes(route?.reason?.kind);
      if(text&&!/^(?:stop|unsubscribe|退订|取消订阅|start|subscribe|重新订阅)$/iu.test(text)&&explicit){
        transaction(db,()=>{
          let lang=statement(db,'SELECT language FROM contacts WHERE phone=?').get(m.phone)?.language||'';
          for(const row of prefix){
            if(row.body&&isGreeting(row.body))lang=language(row.body,lang);
            update.run('grouped','','','','连续来信，已优先处理后续明确需求',row.id);
          }
          if(lang)statement(db,'UPDATE contacts SET language=? WHERE phone=?').run(lang,m.phone);
        });
        burstWaits.delete(m.phone);onChange();return true;
      }
      if(!preamble(next)&&!openingText(next,route))break;
      prefix.push(next);
    }
    if(burstWaits.has(m.phone)){
      // Keep each inbound message, but give this short opening burst one
      // routing decision. Store the aggregate before dispatch for restart safety.
      if(prefix.length>1&&prefix.every(plain)){
        const input=prefix.map(row=>row.body).join('\n');
        if(input.length<=6000){
          const group=JSON.stringify({kind:'opening',input});
          transaction(db,()=>{
            statement(db,"UPDATE messages SET purchase_group=? WHERE id=? AND state='pending'").run(group,m.id);
            for(const row of prefix.slice(1))update.run('grouped','','','','连续来信，已合并接待',row.id);
          });
          m.purchase_group=group;onChange();
        }
      }
      return false;
    }
    if(burstWaits.size>=1000)return false;
    burstWaits.set(m.phone,Date.now()+Math.min(1500,burstDelayMs));return true;
  }
  // Only combine a bounded first-contact burst after an independently
  // matched purchase rule. Keep every original message and persist the
  // combined input before sending, so a restart cannot lose the details.
  function groupPurchase(m,s){
    if(!(burstDelayMs>0)||!s?.enabled||s.archived||m.attachment||m.purchase_group||pendingStop(db,m.phone)||routingState(readFlow.get(m.phone),now()))return false;
    if(!m.received||Math.abs(now()-m.received)>3000)return false;
    const customer=statement(db,'SELECT paused,opted_out,language FROM contacts WHERE phone=?').get(m.phone);
    if(!customer||customer.paused||customer.opted_out)return false;
    if(statement(db,"SELECT 1 FROM messages WHERE phone=? AND state NOT IN ('grouped','peer_away_reply') AND "+notCall+" AND (received<? OR (received=? AND rowid<?)) LIMIT 1").get(m.phone,m.received,m.received,m.seq))return false;
    const rules=matcher(),decision=rules.decide(m.body,now()),direct=rules.find(decision.match?.id);
    const route=!direct&&!decision.candidates.length?routeIntent(rules,m.body,{first:true,clock:now(),account:s.phone,previousLanguage:customer.language}):null;
    const rule=direct||(route?.reason?.kind==='product'?route.rule:null);
    if(!canPrefillPurchase(rule))return false;
    const following=statement(db,"SELECT rowid AS seq,* FROM messages WHERE phone=? AND state='pending' AND (received>? OR (received=? AND rowid>?)) AND received<=? ORDER BY received,rowid LIMIT 3").all(m.phone,m.received,m.received,m.seq,m.received+3000);
    const parts=[m.body],included=[];let best=null;
    const lang=language(m.body,customer.language);
    for(const row of following){
      if((!row.attachment&&isPeerAwayReply(row.body))||row.attachment||!row.body.trim()||row.purchase_group||/^(?:stop|unsubscribe|退订|取消订阅|start|subscribe|重新订阅)$/iu.test(row.body.trim()))break;
      const other=rules.decide(row.body,now());
      if(other.candidates.length||other.match&&other.match.id!==rule.id)break;
      parts.push(row.body);included.push(row);
      const input=parts.join('\n'),details=purchasePrefill(input);
      if(!details)continue;
      const plan=startFromMessage(rule,now(),s.phone,input,lang);
      if(plan.fields.length===prefillCount(details))best={input,rows:[...included],count:plan.fields.length};
    }
    // An already queued concrete product may be followed by a count in
    // the same burst. Wait only once and never beyond the existing deadline.
    if(best?.count===1&&best.rows.length===following.length&&!burstWaits.has(m.phone)&&burstWaits.size<1000){
      burstWaits.set(m.phone,Date.now()+Math.min(1500,burstDelayMs));return true;
    }
    if(best){
      const group=JSON.stringify({ruleId:rule.id,input:best.input});
      transaction(db,()=>{
        statement(db,"UPDATE messages SET purchase_group=? WHERE id=? AND state='pending'").run(group,m.id);
        for(const row of best.rows)update.run('grouped','','','','连续采购信息，已合并接待',row.id);
      });
      m.purchase_group=group;onChange();return false;
    }
    // A short wait lets separately delivered product/count fragments arrive.
    // Do not hold when an unrelated next message is already queued.
    if(!following.length&&(!purchaseDetails(m.body)||route?.plan?.state?.index===1)&&!burstWaits.has(m.phone)&&burstWaits.size<1000){
      burstWaits.set(m.phone,Date.now()+Math.min(1500,burstDelayMs));return true;
    }
    return false;
  }
  // Quick sales must also see the rest of the first customer burst, not
  // just the initial fragment. Preserve individual messages/notifications.
  function groupQuick(m,s){
    if(!(burstDelayMs>0)||!s?.enabled||s.archived||m.attachment||m.purchase_group||!m.body.trim()||pendingStop(db,m.phone)||routingState(readFlow.get(m.phone),now()))return false;
    if(!m.received||Math.abs(now()-m.received)>3000)return false;
    const customer=statement(db,'SELECT paused,opted_out,language FROM contacts WHERE phone=?').get(m.phone);
    if(!customer||customer.paused||customer.opted_out)return false;
    if(statement(db,"SELECT 1 FROM messages WHERE phone=? AND state NOT IN ('grouped','peer_away_reply') AND "+notCall+" AND (received<? OR (received=? AND rowid<?)) LIMIT 1").get(m.phone,m.received,m.received,m.seq))return false;
    const rules=matcher(),opts={first:true,clock:now(),account:s.phone,previousLanguage:customer.language};
    const route=routeIntent(rules,m.body,opts);
    if(!route?.reason?.quick||route.rule.intent==='Support'||!route.plan.handoff)return false;
    if(!burstWaits.has(m.phone)&&burstWaits.size<1000){
      burstWaits.set(m.phone,Date.now()+Math.min(1500,burstDelayMs));return true;
    }
    const following=statement(db,"SELECT rowid AS seq,* FROM messages WHERE phone=? AND state='pending' AND (received>? OR (received=? AND rowid>?)) AND received<=? ORDER BY received,rowid LIMIT 5").all(m.phone,m.received,m.received,m.seq,m.received+3000);
    const parts=[m.body],included=[];
    for(const row of following){
      if((!row.attachment&&isPeerAwayReply(row.body))||row.attachment||row.purchase_group||!row.body.trim()||/^(?:stop|unsubscribe|退订|取消订阅|start|subscribe|重新订阅)$/iu.test(row.body.trim())||isGreeting(row.body)||isAcknowledgement(row.body))break;
      const other=routeIntent(rules,row.body,opts);
      if(other?.rule?.id&&other.rule.id!==route.rule.id||other?.plan?.sideReply||other?.reason?.kind==='conflict')break;
      const input=[...parts,row.body].join('\n');
      if(input.length>6000)break;
      const combined=routeIntent(rules,input,opts);
      if(combined?.rule?.id!==route.rule.id||!combined.reason?.quick)break;
      parts.push(row.body);included.push(row);
    }
    if(included.length){
      const group=JSON.stringify({kind:'quick',ruleId:route.rule.id,input:parts.join('\n')});
      transaction(db,()=>{
        statement(db,"UPDATE messages SET purchase_group=? WHERE id=? AND state='pending'").run(group,m.id);
        for(const row of included)update.run('grouped','','','','连续需求，已合并接待',row.id);
      });
      m.purchase_group=group;onChange();
    }
    return false;
  }
  // Delay pending work before dispatch, not inside a sender or recognition
  // slot. Existing FIFO/stop checks remain in force; no reply is marked
  // sending until actual delivery begins.
  function holdReply(m,s){
    if(replyWaitIds.get(m.phone)===m.id){replyWaitIds.delete(m.phone);return false;}
    if(!s?.enabled||s.archived||pendingStop(db,m.phone)||/^(?:stop|unsubscribe|退订|取消订阅|start|subscribe|重新订阅)$/iu.test(m.body.trim()))return false;
    const c=statement(db,'SELECT paused,opted_out,intent FROM contacts WHERE phone=?').get(m.phone);
    if(!c||c.opted_out||!m.received||now()-m.received>=86400000||burstWaits.size>=1000)return false;
    if(c.paused&&(!supportFollowupPlan(matcher(),m.body,{intent:c.intent,attachment:m.attachment,clock:now()})||supportReplyBlocked(m)))return false;
    const ms=delayMs(getReplyDelay());saveAutoDelay.run(ms,m.id);if(!ms)return false;
    replyWaitIds.set(m.phone,m.id);burstWaits.set(m.phone,Date.now()+ms);onChange();return true;
  }
  async function drain(){
    if(running||closed||isDraining())return;running=true;
    try{
      while(!closed&&!isDraining()&&active.size<limit){
        const s=getSettings();if(s?.kind==='native'&&(s.nativeReceptionReady||s.nativeReady)&&!(s.nativeReceptionReady||s.nativeReady)())break;
        const excluded=[...active];while(excluded.length<3)excluded.push('');
        const clock=Date.now(),waiting=[...burstWaits].filter(([,due])=>due>clock).map(([phone])=>phone);
        const stops=pendingPhones(db,waiting,true),held=waiting.filter(phone=>!stops.has(phone));
        const m=statement(db,"SELECT rowid AS seq,* FROM messages WHERE state='pending' AND phone NOT IN (?,?,?) AND phone NOT IN (SELECT value FROM json_each(?)) ORDER BY received,rowid LIMIT 1").get(...excluded,JSON.stringify(held));
        if(!m)break;
        let task;const started=performance.now();
        const logReception=()=>{try{if(closed)return;const state=statement(db,'SELECT state FROM messages WHERE id=?').get(m.id)?.state;if(state&&state!=='pending')utilities.task(m.id,'reception',started,state);}catch{}};
        try{
          if(!m.attachment&&isPeerAwayReply(m.body)){
            burstWaits.delete(m.phone);replyWaitIds.delete(m.phone);
            saveDecision.run(JSON.stringify({kind:'peer_away_reply'}),m.id);
            update.run('peer_away_reply','','','','',m.id);onChange();logReception();continue;
          }
          if(groupPreamble(m,s)||groupQuick(m,s)||groupPurchase(m,s)){replyWaitIds.delete(m.phone);continue;}
          if(holdReply(m,s))continue;burstWaits.delete(m.phone);
          const dispatchedAt=now();saveAutoQueueTime.run(dispatchedAt,m.id,dispatchedAt);task=processIncoming(m,s);
        }
        catch{
          const prior=statement(db,'SELECT state FROM messages WHERE id=?').get(m.id)?.state;
          if(prior==='sending'){pauseContact.run(1,m.phone);clearFlow.run(m.phone);}
          update.run(prior==='sending'?'uncertain':'failed','','','','接待处理异常',m.id);onChange();
        }
        if(task){
          active.add(m.phone);
          void task.catch(()=>{
            const prior=statement(db,'SELECT state FROM messages WHERE id=?').get(m.id)?.state;
            if(prior==='sending'){pauseContact.run(1,m.phone);clearFlow.run(m.phone);update.run('uncertain','','','','发送状态处理异常',m.id);onChange();}else if(prior==='pending'){update.run('failed','','','','接待处理异常',m.id);onChange();}
          }).finally(()=>{logReception();active.delete(m.phone);if(!closed){void drain().catch(()=>console.error('AutoMsg reception worker failed'));void notify().catch(()=>console.error('AutoMsg notification worker failed'));}finish();}).catch(()=>console.error('AutoMsg reception completion failed'));
        }else logReception();
      }
      if(!closed&&!isDraining()&&active.size<limit)corrections.poll();
    }finally{running=false;armBurst();corrections.arm();finish();}
  }
  const inboxCounts=allowed=>allowed?statement(db,'SELECT state,COUNT(*) AS total FROM messages WHERE phone IN (SELECT value FROM json_each(?)) GROUP BY state').all(JSON.stringify(allowed)):allCounts();
  const allCounts=cachedQuery(db,()=>statement(db,'SELECT state,COUNT(*) AS total FROM messages GROUP BY state').all());
  const recentMessages=()=>statement(db,"SELECT m.*,c.phone_number,COALESCE(n.state,'') AS notification_state FROM messages m LEFT JOIN notifications n ON n.message_id=m.id LEFT JOIN contacts c ON c.phone=m.phone ORDER BY m.received DESC LIMIT 200").all().map(({ingested_at,...row})=>attribution(row));
  // List previews never need the stored attachment locator or native message envelope.
  let previewKey='',previewRows=null;
  function recentPreviewPage(limit,offset,allowed){
   const key=JSON.stringify([limit,offset,allowed]);
   if(previewKey!==key||!previewRows){previewKey=key;previewRows=cachedQuery(db,()=>statement(db,"SELECT m.id,m.phone,m.name,m.received,m.state,substr(m.body,1,240) AS body,substr(m.reply,1,240) AS reply,substr(m.translation,1,240) AS translation,m.unread,CASE WHEN m.attachment<>'' THEN 1 ELSE 0 END AS attachment,CASE WHEN json_valid(m.attachment) THEN json_extract(m.attachment,'$.kind') ELSE '' END AS message_kind,m.referral,c.phone_number,COALESCE(n.state,'') AS notification_state FROM messages m LEFT JOIN notifications n ON n.message_id=m.id LEFT JOIN contacts c ON c.phone=m.phone"+(allowed?' WHERE m.phone IN (SELECT value FROM json_each(?))':'')+" ORDER BY m.received DESC,m.rowid DESC LIMIT ? OFFSET ?").all(...(allowed?[JSON.stringify(allowed)]:[]),limit,offset).map(attribution));}
   return structuredClone(previewRows());
  }
  const recentPreviews=(page,allowed)=>page===undefined?recentPreviewPage(200,0,allowed):recentPreviewPage(31,(Math.max(1,Math.min(10000,Math.floor(Number(page)||1)))-1)*30,allowed);
  async function downloadAttachment(id){
    if(closed||isDraining())throw Error('服务正在关闭或更新');
    const row=attachmentRow(id);
    if(!row?.attachment||callAsset(row.attachment))throw Error('附件不存在');
    if(/^manual:[a-f0-9]{32}$/.test(id)){
      const asset=JSON.parse(row.attachment);
      const saved=asset.provider==='manual'&&chatCache.get('manual',id.slice(7)+':'+asset.digest);
      if(!saved)throw Error('历史附件未缓存');
      return saved;
    }
    if(cacheRoot)return cachedDownload(id,JSON.parse(row.attachment),getSettings());
    if(downloads>=3)throw Error('附件下载任务过多');
    downloads++;
    try{return await downloadAsset(JSON.parse(row.attachment),getSettings());}
    finally{downloads--;finish();}
  }
  // Diagnostic snapshots read only indexed pending work and bounded recent logs.
  function queueHealth(){
    if(closed)return null;
    const count=sql=>Number(statement(db,sql).get().n),pending=count("SELECT COUNT(*) AS n FROM (SELECT 1 FROM messages WHERE state='pending' LIMIT 1001)"),oldest=statement(db,"SELECT received FROM messages WHERE state='pending' ORDER BY received LIMIT 1").get()?.received;
    const webhook=Object.fromEntries(slots.map(slot=>{const table=notificationTable(slot);return [slot,{pending:count("SELECT COUNT(*) AS n FROM (SELECT 1 FROM "+table+" WHERE state IN ('pending','handoff_wait') LIMIT 1001)"),retry:count("SELECT COUNT(*) AS n FROM (SELECT 1 FROM "+table+" WHERE state='retry_wait' LIMIT 1001)")}];}));
    const lastError=statement(db,'SELECT time FROM diagnostic_log ORDER BY time DESC,id DESC LIMIT 1').get()?.time||null;
    return {pending,oldestPendingAgeMs:Number.isFinite(oldest)?Math.max(0,now()-oldest):null,translations:count("SELECT COUNT(*) AS n FROM (SELECT 1 FROM messages WHERE translation_state='pending' LIMIT 1001)"),webhook,workers:{reception:active.size,translation:translationFlight.size,notification:notifyingSlots.size,downloads,avatar:avatarFlight.size,prefetch:prefetchQueue.size,manual:workbench.active()},lastError};
  }
  resumeTranslations();
  return {learning,attachmentOwner:id=>attachmentRow(id)?.phone,queueHealth,inboxCounts,recentMessages,recentPreviews,notificationFailures,retryNotification,enqueue,drain,recordReceipt,classifyCustomer,retryVoice,retranscribeVoice,retryTranslation,translateMessage,resumeTranslations,unknownPhones:()=>closed?[]:statement(db,"SELECT phone FROM contacts WHERE phone LIKE 'lid:%' AND phone_number='' ORDER BY updated DESC LIMIT 500").all().map(row=>row.phone),learnNumber:(from,number)=>{if(closed||!lid(from)||!digits(number))return;const changed=statement(db,"UPDATE contacts SET phone_number=? WHERE phone=? AND phone_number<>?").run(digits(number),from,digits(number)).changes;if(changed){wakeIdentity(from);onChange();}},health:()=>{const rows=statement(db,'PRAGMA quick_check(1)').all();if(rows.some(r=>Object.values(r)[0]!=='ok'))throw Error('数据库检查失败');return true;},recover:()=>{resumeTranslations();armHandoff();void flushReads().catch(()=>{});void drain().catch(()=>{});void notify().catch(()=>{});restorePrefetch();},backups,idle,canEvict,maintain:()=>!closed&&idle()&&maintainWal(db,file),media,utilities,downloadAttachment,customerAvatar,conversation:(phone,...args)=>{const data=workbench.conversation(phone,...args);if(data){try{const state=JSON.parse(readFlow.get(phone)?.state||'null');data.awaitingFollowup=!!(!data.customer.paused&&state?.postAttachment===true&&state.expires>now());}catch{data.awaitingFollowup=false;}}return data;},conversationOriginal:workbench.conversationOriginal,search:workbench.search,categories:workbench.categories,contactRow:workbench.contactRow,unreadCount:workbench.unreadCount,pendingCount:workbench.pendingCount,pendingSummary:workbench.pendingSummary,markRead,stats:workbench.stats,dashboardTrend:workbench.dashboardTrend,intentDistribution:workbench.intentDistribution,receptionStats:workbench.receptionStats,profile:workbench.profile,diagnostics:utilities.logs,exportCustomers:workbench.exportCustomers,manualReply:async(...args)=>{if(closed)throw Error('服务已关闭');try{return await workbench.reply(...args);}finally{onChange();finish();}},summary:()=>({contacts:statement(db,"SELECT c.*,COALESCE(l.level,'normal') AS level,COALESCE(l.fields,'[]') AS fields,COALESCE(l.completed,0) AS completed FROM contacts c LEFT JOIN leads l ON l.phone=c.phone ORDER BY c.updated DESC LIMIT 200").all(),messages:recentMessages(),counts:inboxCounts()}),pause:(phone,paused)=>{if(!paused){if(statement(db,'SELECT opted_out FROM contacts WHERE phone=?').get(phone)?.opted_out||pendingStop(db,phone))throw Error('客户已退订');if(statement(db,"SELECT 1 FROM outgoing WHERE phone=? AND state='sending'").get(phone))throw Error('已有消息正在发送');}corrections.cancel(phone);if(paused){pauseContact.run(1,phone,'manual');statement(db,"UPDATE contacts SET takeover_reason='manual' WHERE phone=? AND takeover_reason IN ('flow_complete','special_request')").run(phone);}else statement(db,"UPDATE contacts SET paused=0,automation_resumed_at=?,takeover_reason='',takeover_at=0 WHERE phone=?").run(now(),phone);clearFlow.run(phone);if(paused){burstWaits.delete(phone);replyWaitIds.delete(phone);void drain().catch(()=>{});}onChange();},close:()=>{closed=true;corrections.close();wakeIdentity();for(const timer of notificationTimers.values())clearTimeout(timer);notificationTimers.clear();clearTimeout(burstTimer);clearTimeout(readTimer);clearTimeout(handoffTimer);burstWaits.clear();replyWaitIds.clear();prefetchQueue.clear();finish();}};
}
module.exports={createReception};
