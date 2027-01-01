'use strict';
const {oversizeDraft}=require('./customer-context.cjs');
const {followupHint}=require('./handoff-intent.cjs');
const {followupDraft}=require('./support-followup.cjs');
const {statement,cachedQuery,transaction,pendingStop,columns}=require('./sql.cjs');
const {notCall,callAsset}=require('./call-events.cjs');
const {deliver}=require('./media.cjs');
const {number,lid}=require('./message-address.cjs');
const {attribution,ensureAttributionColumns}=require('./customer-attribution.cjs');
function periods(clock=Date.now()){
 const offset=8*3600000,d=new Date(clock+offset);
 const day=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())-offset,week=day-((d.getUTCDay()+6)%7)*86400000;
 const month=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1)-offset,lastMonth=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()-1,1)-offset;
 return {all:[0,clock+1],today:[day,clock+1],week:[week,clock+1],lastWeek:[week-7*86400000,week],month:[month,clock+1],lastMonth:[lastMonth,month]};
}
function createWorkbench(db,{getSettings,fetchImpl,now,media,chatCache,matcher}){
 ensureAttributionColumns(db);
 const contactColumns=new Set(columns(db,'contacts').map(c=>c.name));
 if(contactColumns.size&&!contactColumns.has('takeover_reason'))db.exec("ALTER TABLE contacts ADD COLUMN takeover_reason TEXT NOT NULL DEFAULT ''");
 if(contactColumns.size&&!contactColumns.has('takeover_at'))db.exec("ALTER TABLE contacts ADD COLUMN takeover_at INTEGER NOT NULL DEFAULT 0");
 db.exec("CREATE TABLE IF NOT EXISTS outgoing(id TEXT PRIMARY KEY,phone TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL,state TEXT NOT NULL,remote_id TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT ''); CREATE INDEX IF NOT EXISTS outgoing_phone ON outgoing(phone,created); UPDATE outgoing SET state='interrupted' WHERE state='sending';");
 db.exec("CREATE TABLE IF NOT EXISTS profiles(phone TEXT PRIMARY KEY, tags TEXT NOT NULL DEFAULT '[]', note TEXT NOT NULL DEFAULT '', stage TEXT NOT NULL DEFAULT 'new');");
 if(!statement(db,'PRAGMA table_info(profiles)').all().some(c=>c.name==='owner'))db.exec("ALTER TABLE profiles ADD COLUMN owner TEXT NOT NULL DEFAULT ''");
 if(!statement(db,'PRAGMA table_info(messages)').all().some(c=>c.name==='unread'))db.exec("ALTER TABLE messages ADD COLUMN unread INTEGER NOT NULL DEFAULT 0");
 if(!columns(db,'messages').some(c=>c.name==='quiet_ack'))db.exec('ALTER TABLE messages ADD COLUMN quiet_ack INTEGER NOT NULL DEFAULT 0');
 db.exec('CREATE INDEX IF NOT EXISTS messages_unread ON messages(phone,unread); CREATE INDEX IF NOT EXISTS unread_only ON messages(phone) WHERE unread=1');
 if(!statement(db,'PRAGMA table_info(outgoing)').all().some(c=>c.name==='media_id'))db.exec("ALTER TABLE outgoing ADD COLUMN media_id TEXT NOT NULL DEFAULT ''");
 if(!statement(db,'PRAGMA table_info(outgoing)').all().some(c=>c.name==='attachment'))db.exec("ALTER TABLE outgoing ADD COLUMN attachment TEXT NOT NULL DEFAULT ''");
 db.exec("CREATE INDEX IF NOT EXISTS outgoing_manual_created ON outgoing(created) WHERE state IN ('sent','device_sent','device_history'); CREATE INDEX IF NOT EXISTS outgoing_confirmed_phone ON outgoing(phone,created DESC) WHERE state IN ('sent','device_sent','device_history'); DROP INDEX IF EXISTS outgoing_sent;");
 if(!statement(db,'PRAGMA table_info(messages)').all().some(c=>c.name==='remote_id'))db.exec("ALTER TABLE messages ADD COLUMN remote_id TEXT NOT NULL DEFAULT ''");
 db.exec("CREATE TABLE IF NOT EXISTS outbound_receipts(phone TEXT NOT NULL,remote_id TEXT NOT NULL,level INTEGER NOT NULL,PRIMARY KEY(phone,remote_id))");
 if(!columns(db,'outgoing').some(c=>c.name==='sender'))db.exec("ALTER TABLE outgoing ADD COLUMN sender TEXT NOT NULL DEFAULT ''");
 const receiptSql=table=>"COALESCE((SELECT r.level FROM outbound_receipts r WHERE r.phone="+table+".phone AND r.remote_id="+table+".remote_id),0) AS receipt_level";
 let active=0,compactSql;
 // Never return the native download envelope in conversation responses.
 const outgoingSql="SELECT id,phone,body,created,state,remote_id,error,media_id,sender,"+receiptSql('outgoing')+",CASE WHEN attachment<>'' AND json_valid(attachment) THEN json_object('name',substr(json_extract(attachment,'$.name'),1,120),'caption',substr(json_extract(attachment,'$.caption'),1,4096),'kind',substr(json_extract(attachment,'$.kind'),1,32),'mime',substr(json_extract(attachment,'$.mime'),1,100)) ELSE '' END AS attachment FROM outgoing WHERE phone=? ORDER BY created DESC,rowid DESC LIMIT 200";
 function compactConversationSql(){
  if(compactSql)return compactSql;
  // Build after reception migrations finish. The SQLite result must not
  // materialize the native encrypted-media envelope in JavaScript.
  const names=columns(db,'messages').map(c=>c.name);
  const field=(name,max)=>"CASE WHEN json_type(attachment,'$."+name+"')='text' THEN substr(json_extract(attachment,'$."+name+"'),1,"+max+") ELSE NULL END";
  const vision="CASE WHEN json_type(attachment,'$.vision')='object' THEN json_object('category',"+field('vision.category',40)+",'status',"+field('vision.status',20)+",'model',"+field('vision.model',120)+",'description',"+field('vision.description',400)+") ELSE NULL END";
  const speechRecognition="CASE WHEN json_type(attachment,'$.speechRecognition')='object' THEN json_object('language',"+field('speechRecognition.language',12)+",'confidence',CASE WHEN json_type(attachment,'$.speechRecognition.confidence') IN ('integer','real') THEN json_extract(attachment,'$.speechRecognition.confidence') ELSE NULL END) ELSE NULL END";
  const metadata="CASE WHEN attachment<>'' AND json_valid(attachment) THEN json_object('name',"+field('name',120)+",'caption',"+field('caption',4096)+",'kind',"+field('kind',32)+",'mime',"+field('mime',100)+",'speech'," +field('speech',20)+",'speechRecognition',json("+speechRecognition+"),'vision',json("+vision+")) ELSE '' END AS attachment";
  compactSql='SELECT rowid AS seq,'+names.filter(name=>!['attachment','purchase_group','ingested_at'].includes(name)).join(',')+','+receiptSql('messages')+(names.includes('attachment')?','+metadata:'')+' FROM messages WHERE phone=? ORDER BY received DESC,rowid DESC LIMIT 200';
  return compactSql;
 }
 // Timeline keyset paging orders both tables by (time, source, rowid).
 // Source 1 is manual/device outgoing, source 0 is inbound (including its auto reply).
 function parseTimelineCursor(raw){
  if(raw==='')return null;
  if(typeof raw!=='string'||raw.length>100||!/^[A-Za-z0-9_-]+$/.test(raw))throw Error('历史消息游标无效');
  let v;try{v=JSON.parse(Buffer.from(raw,'base64url').toString('utf8'));}catch{throw Error('历史消息游标无效');}
  if(!Array.isArray(v)||v.length!==3||!Number.isSafeInteger(v[0])||v[0]<0||![0,1].includes(v[1])||!Number.isSafeInteger(v[2])||v[2]<1)throw Error('历史消息游标无效');
  return v;
 }
 function timelineRows(phone,compact,limit,timeline){
  const cursor=parseTimelineCursor(timeline.cursor??''),q=String(timeline.q??'').trim();
  if(q.length>200)throw Error('搜索内容最多 200 字符');
  const read=(sql,time,source,searchFields)=>{
   const conditions=[],params=[phone];
   if(cursor){
    const [t,s,seq]=cursor;
    if(source===s){conditions.push('('+time+'<? OR ('+time+'=? AND rowid<?))');params.push(t,t,seq);}
    else{conditions.push(time+(source<s?'<=?':'<?'));params.push(t);}
   }
   if(q){conditions.push('('+searchFields.map(field=>"instr(lower(COALESCE("+field+",'')),lower(?))>0").join(' OR ')+')');params.push(...searchFields.map(()=>q));}
   const clause=conditions.length?' AND '+conditions.join(' AND '):'';
   return statement(db,sql.replace('WHERE phone=? ORDER BY','WHERE phone=?'+clause+' ORDER BY').replace('LIMIT 200','LIMIT ?')).all(...params,limit+1);
  };
  const inbound=read(compact?compactConversationSql():'SELECT rowid AS seq,*,'+receiptSql('messages')+' FROM messages WHERE phone=? ORDER BY received DESC,rowid DESC LIMIT 200','received',0,['body','reply','translation']);
  const outgoing=read(outgoingSql.replace('SELECT id,','SELECT rowid AS seq,id,'),'created',1,['body']);
  const rows=[...inbound.map(row=>({row,source:0,time:row.received})),...outgoing.map(row=>({row,source:1,time:row.created}))].sort((a,b)=>b.time-a.time||b.source-a.source||b.row.seq-a.row.seq);
  const page=rows.slice(0,limit),last=page.at(-1),moreHistory=rows.length>limit;
  return {inbound:page.filter(x=>x.source===0).map(x=>x.row),outgoing:page.filter(x=>x.source===1).map(x=>x.row),moreHistory,nextCursor:moreHistory&&last?Buffer.from(JSON.stringify([last.time,last.source,last.row.seq])).toString('base64url'):''};
 }
 function readConversation(phone,compact,limit,timeline=null){
  const customer=statement(db,"SELECT c.*,COALESCE(p.tags,'[]') AS tags,COALESCE(p.note,'') AS note,COALESCE(p.stage,'new') AS stage,COALESCE(p.owner,'') AS owner,COALESCE(l.level,'normal') AS level,COALESCE(l.fields,'[]') AS fields,COALESCE(l.completed,0) AS completed,"+manualColumns+" FROM contacts c LEFT JOIN profiles p ON p.phone=c.phone LEFT JOIN leads l ON l.phone=c.phone WHERE c.phone=?").get(phone);
  if(!customer)return null;
  const page=timeline?timelineRows(phone,compact,limit,timeline):null;
  const outgoing=page?page.outgoing:statement(db,outgoingSql.replace('LIMIT 200','LIMIT ?')).all(phone,limit+1);
  const inbound=page?page.inbound:statement(db,(compact?compactConversationSql():'SELECT rowid AS seq,*,'+receiptSql('messages')+' FROM messages WHERE phone=? ORDER BY received DESC,rowid DESC LIMIT 200').replace('LIMIT 200','LIMIT ?')).all(phone,limit+1);
  const moreHistory=page?page.moreHistory:outgoing.length>limit||inbound.length>limit;
  const hint=matcher&&customer.pending_manual?followupHint(db,matcher,customer,now()):'';
  return {...(hint?{followupHint:hint}:{}),customer:attribution(customer),inbound:inbound.slice(0,limit).map(row=>{if(compact&&row.attachment){try{const a=JSON.parse(row.attachment);row.attachment=JSON.stringify({name:typeof a?.name==='string'?a.name.slice(0,120):'attachment',caption:typeof a?.caption==='string'?a.caption.slice(0,4096):'',...(a?.speech==='recognized'?{speech:'recognized'}:{}),...(a?.speechRecognition&&typeof a.speechRecognition==='object'?{speechRecognition:{language:String(a.speechRecognition.language||'').slice(0,12),confidence:typeof a.speechRecognition.confidence==='number'?Math.max(0,Math.min(1,a.speechRecognition.confidence)):null}}:{}),...(a?.vision&&typeof a.vision==='object'?{vision:{category:a.vision.category??undefined,status:a.vision.status??undefined,model:String(a.vision.model||'').slice(0,120),description:String(a.vision.description||'').slice(0,400)}}:{}),...(callAsset(a)?{kind:a.kind}:['image','audio','video','document','sticker'].includes(a?.kind)?{kind:a.kind}:/^audio\//i.test(a?.mime||'')?{kind:'audio'}:{})});}catch{row.attachment='';}}return attribution({...row,phone_number:customer.phone_number});}),outgoing:outgoing.slice(0,limit),moreHistory,historyLimit:limit,...(page?{nextCursor:page.nextCursor}:{})};
 }
 // Cache one compact conversation per account connection, not full attachment envelopes.
 // Pending reply lookups stay separate and are scoped to the requested customer.
 let compactPhone=null,compactLimit=0,compactRows=null;
 function conversation(phone,compact=false,pendingIds=[],requestedLimit=200,timeline=null){
  const requested=Number(requestedLimit),limit=Number.isSafeInteger(requested)?Math.min(1000,Math.max(200,requested)):200;
  let data;
  if(timeline)data=readConversation(phone,compact,Math.min(limit,200),timeline);
  else if(compact){
   if(compactPhone!==phone||compactLimit!==limit||!compactRows){compactPhone=phone;compactLimit=limit;compactRows=cachedQuery(db,()=>readConversation(phone,true,limit));}
   data=structuredClone(compactRows());
  }else data=readConversation(phone,false,limit);
  if(!data)return null;
  data.manualWindowRequired=false;
  const {customer,inbound,outgoing}=data;
  const last=inbound[0];
  if(customer.pending_manual&&last?.state==='sent'&&!outgoing.some(o=>o.created>=last.received)){
   try{const trace=JSON.parse(last.decision_trace||'{}');
    if(trace.reviewManual||trace.firstReview)data.followupHint='业务诉求与首次回复可能不符，请核对后跟进';
   }catch{}
  }
  if(!customer.opted_out&&!timeline?.cursor&&!timeline?.q&&last?.state==='failed'&&last.error?.startsWith('视频超过 16 MiB')&&
    now()-last.received<86400000&&!outgoing.some(o=>o.created>=last.received)){
   last.support_suggested_reply=oversizeDraft[customer.language]||oversizeDraft.en;
  }
  // Drafts are generated at read time: older paused messages can use the
  // current wording without rewriting history or sending anything.
  if(customer.paused&&!customer.opted_out&&!timeline?.cursor&&!timeline?.q){
   const staffAt=Math.max(0,...outgoing.map(m=>m.created)),autoAt=Math.max(0,...inbound.filter(m=>m.reply).map(m=>m.auto_sent_at||m.received));
   const rules=matcher?.();
   for(const row of inbound){
    if(row.state!=='paused'||row.received<=staffAt||row.received<autoAt||row.received+999<customer.takeover_at)continue;
    const suggestion=followupDraft(rules,row.body,{intent:customer.intent,attachment:row.attachment,clock:now(),previousLanguage:customer.language});
    if(suggestion&&(row===inbound[0]||!timeline&&suggestion.report))row.support_suggested_reply=suggestion.reply;
   }
  }
  // Recover only explicitly supplied request IDs, scoped to this customer and database.
  if(Array.isArray(pendingIds)&&pendingIds.length<=64){
   const visible=new Set(outgoing.map(row=>row.id)),ids=[...new Set(pendingIds)].filter(id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)&&!visible.has(id));
   if(ids.length){const find=statement(db,'SELECT * FROM outgoing WHERE id=? AND phone=?');data.pendingOutgoing=ids.map(id=>find.get(id,phone)).filter(Boolean).sort((a,b)=>b.created-a.created);}
  }
  return data;
 }
 // One authenticated, account-local snapshot. Never export translation, raw
 // attachment envelopes, filenames, pending replies, or unrelated contacts.
 function conversationOriginal(phone){
  if(!statement(db,'SELECT 1 FROM contacts WHERE phone=?').get(phone))return null;
  const meta=field=>"CASE WHEN json_valid(attachment) THEN json_extract(attachment,'$."+field+"') END";
  const caption="CASE WHEN typeof("+meta('caption')+")='text' THEN "+meta('caption')+" ELSE '' END";
  const audioOrTranscript="("+meta('kind')+"='audio' OR "+meta('mime')+" LIKE 'audio/%' OR "+meta('speech')+"='recognized' OR "+meta('speechRecognition')+" IS NOT NULL)";
  const text="CASE WHEN trim("+caption+")<>'' THEN "+caption+" WHEN "+audioOrTranscript+" THEN '' ELSE body END";
  const attachmentText=field=>"CASE WHEN substr("+field+",1,5)='[附件] ' THEN CASE WHEN instr("+field+",char(10))>0 THEN substr("+field+",instr("+field+",char(10))+1) ELSE '' END ELSE "+field+" END";
  const outbound="CASE WHEN attachment<>'' OR media_id<>'' THEN CASE WHEN trim("+caption+")<>'' THEN "+caption+" ELSE "+attachmentText('body')+" END ELSE body END";
  const auto="CASE WHEN reply_media_id<>'' THEN "+attachmentText('reply')+" ELSE reply END";
  const rows=statement(db,`SELECT side,original FROM (
   SELECT received AS clock,0 AS side,rowid AS seq,${text} AS original FROM messages WHERE phone=? AND ${notCall}
   UNION ALL SELECT received+1,1,rowid,${auto} FROM messages WHERE phone=? AND state='sent' AND reply<>''
   UNION ALL SELECT created,2,rowid,${outbound} FROM outgoing WHERE phone=? AND state IN ('sent','device_sent','device_history')
  ) WHERE trim(original)<>'' ORDER BY clock,side,seq LIMIT 10001`);
  let size=0,scanned=0;
  const lines=[];
  for(const {side,original} of rows.iterate(phone,phone,phone)){
   if(++scanned>10000)return {tooLarge:true};
   if(!original.trim())continue;
   const line=(side===0?'客户：':'我方：')+original;
   size+=Buffer.byteLength(line)+2;
   if(size>2*1024*1024)return {tooLarge:true};
   lines.push(line);
  }
  return {text:lines.join('\n\n'),count:lines.length};
 }
 const stages=['new','following','won','closed'];
 function profile(phone,input){
  if(!statement(db,'SELECT 1 FROM contacts WHERE phone=?').get(phone))throw Error('客户不存在');
  const prior=statement(db,'SELECT tags,owner,stage FROM profiles WHERE phone=?').get(phone);
 if(input&&typeof input.note==='string'&&input.tags===undefined&&input.stage===undefined&&input.owner===undefined){
  input={...input,tags:JSON.parse(prior?.tags||'[]'),stage:prior?.stage||'new',owner:prior?.owner||''};
 }
  if(!input||!Array.isArray(input.tags)||input.tags.length>30||input.tags.some(t=>typeof t!=='string'||!t.trim()||t.length>60)||typeof input.note!=='string'||input.note.length>4000||!stages.includes(input.stage))throw Error('客户资料无效');
  const owner=input.owner??statement(db,'SELECT owner FROM profiles WHERE phone=?').get(phone)?.owner??'';if(typeof owner!=='string'||owner.length>100)throw Error('跟进人无效');
  const tags=[...new Set(input.tags.map(t=>t.trim()))];
  statement(db,'INSERT INTO profiles(phone,tags,note,stage,owner) VALUES(?,?,?,?,?) ON CONFLICT(phone) DO UPDATE SET tags=excluded.tags,note=excluded.note,stage=excluded.stage,owner=excluded.owner').run(phone,JSON.stringify(tags),input.note,input.stage,owner.trim());
 }
 // Pending manual work is independent of unread messages. Only a confirmed
 // human/device reply clears the latest inbound request. Do not count calls.
 const resumed=contactColumns.has('automation_resumed_at')?' AND m.received>c.automation_resumed_at':'';
 const pendingWhere="m.phone=c.phone"+resumed+" AND m.quiet_ack=0 AND m.state NOT IN ('history','opted_out','opted_in','opted_out_hold','call_received') AND "+notCall+" AND m.received>COALESCE((SELECT MAX(o.created) FROM outgoing o WHERE o.phone=c.phone AND o.state IN ('sent','device_sent','device_history')),-1)";
 const supportsPending=contactColumns.has('paused')&&contactColumns.has('opted_out');
 const pendingSince=supportsPending?"CASE WHEN c.paused=1 AND c.opted_out=0 THEN (SELECT MIN(m.received) FROM messages m WHERE "+pendingWhere+") ELSE NULL END":"NULL";
 const pendingManual="("+pendingSince+" IS NOT NULL)";
 const lastHuman=supportsPending?"CASE WHEN c.paused=1 AND c.opted_out=0 AND c.takeover_at>0 THEN (SELECT MAX(o.created) FROM outgoing o WHERE o.phone=c.phone AND o.created>=c.takeover_at AND o.state IN ('sent','device_sent','device_history')) END":"NULL";
 const manualColumns=pendingManual+" AS pending_manual,"+pendingSince+" AS pending_since,"+lastHuman+" AS last_manual_at";
 const base="SELECT c.*,"+manualColumns+",(SELECT COUNT(*) FROM messages u WHERE u.phone=c.phone AND u.unread=1) AS unread,COALESCE(l.level,'normal') AS level,COALESCE(l.fields,'[]') AS fields,COALESCE(l.completed,0) AS completed,COALESCE(p.tags,'[]') AS tags,COALESCE(p.note,'') AS note,COALESCE(p.stage,'new') AS stage,COALESCE(p.owner,'') AS owner FROM contacts c LEFT JOIN leads l ON l.phone=c.phone LEFT JOIN profiles p ON p.phone=c.phone";
 const markOne=statement(db,'UPDATE messages SET unread=0 WHERE phone=? AND unread=1 AND id=?');
 let jsonEach=false;try{jsonEach=statement(db,"SELECT COUNT(*) AS n FROM json_each('[]')").get().n===0;}catch{}
 const markMany=jsonEach?statement(db,'UPDATE messages SET unread=0 WHERE phone=? AND unread=1 AND id IN (SELECT value FROM json_each(?))'):null;
 function markRead(phone,ids){
  if(!Array.isArray(ids)||ids.length>200||ids.some(id=>typeof id!=='string'||id.length>512))throw Error('已读参数无效');
  if(!ids.length)return 0;const unique=[...new Set(ids)];if(!unique.length)return 0;
  if(unique.length>=20&&markMany)return Number(markMany.run(phone,JSON.stringify(unique)).changes);
  return transaction(db,()=>{let count=0;for(const id of unique)count+=Number(markOne.run(phone,id).changes);return count;});
 }
 const allUnread=cachedQuery(db,()=>statement(db,'SELECT COUNT(*) AS messages,COUNT(DISTINCT phone) AS customers FROM messages WHERE unread=1').get());
 // Cache just the most recent query for this connection. Never reuse results
 // after a write, a different search, or an uncommitted transaction.
 function unreadCount(allowed){
  return allowed?statement(db,'SELECT COUNT(*) AS messages,COUNT(DISTINCT phone) AS customers FROM messages WHERE unread=1 AND phone IN (SELECT value FROM json_each(?))').get(JSON.stringify(allowed)):allUnread();
 }
 // Group the same customers as the inbox filter, after applying permissions.
 // The grouping suggests who should follow up and does not assign ownership.
 const sales=new Set(['purchase','sales','采购','购买','采购询价','销售','询价','distributor','dealer','partner','代理','代理商','经销商','代理合作','oem/odm','oem','odm','定制','catalog','catalogue','产品目录','local distributor inquiry','commercial inquiry','shipping inquiry']);
 const technical=new Set(['support','technical support','technical support contact','technical parameter inquiry','技术支持','技术参数','售后','售后支持']);
 function readPending(allowed){
  const category=contactColumns.has('intent')?'lower(trim(c.intent))':"''";
  const scope=allowed?' AND c.phone IN (SELECT value FROM json_each(?))':'';
  const rows=statement(db,'SELECT '+category+' AS category,COUNT(*) AS n FROM contacts c WHERE '+pendingManual+scope+' GROUP BY 1').all(...(allowed?[JSON.stringify(allowed)]:[]));
  const counts={sales:0,technical:0,other:0};
  for(const {category,n} of rows)counts[sales.has(category)?'sales':technical.has(category)?'technical':'other']+=n;
  return counts;
 }
 const allPending=cachedQuery(db,()=>readPending());
 function pendingSummary(allowed){
  const pendingGroups=allowed?readPending(allowed):{...allPending()};
  return {pending:pendingGroups.sales+pendingGroups.technical+pendingGroups.other,pendingGroups};
 }
 function pendingCount(allowed){return pendingSummary(allowed).pending;}
 let searchKey='',searchRows=null;
 function search(q,stage='',level='',page=1,unread=false,category='',lookahead=false,pending=false,sort='',scope='',allowed=null){
  // Keep existing defaults. Intent ranking uses the configured lead level,
  // not an invented score or an automatic change to the customer's category.
  const levelOrder="CASE WHEN "+(contactColumns.has('opted_out')?"c.opted_out=0 AND ":"")+"COALESCE(p.stage,'new') NOT IN ('won','closed') THEN CASE l.level WHEN 'high' THEN 2 WHEN 'medium' THEN 1 ELSE 0 END ELSE -1 END DESC";
  const order=sort==='latest'?'c.updated DESC,c.phone':sort==='pending'?'pending_manual DESC,unread DESC,c.updated DESC,c.phone':sort==='priority'?'pending_manual DESC,'+levelOrder+',unread DESC,c.updated DESC,c.phone':sort==='waiting'?'pending_manual DESC,pending_since ASC,c.updated DESC,c.phone':'unread DESC,c.updated DESC,c.phone';
  const searchMessages=scope==='messages'&&columns(db,'messages').some(c=>c.name==='body');
  const t=String(q||'').trim().slice(0,100),offset=Math.floor((Math.max(1,Math.min(10000,Number(page)||1))-1)*50);
  const key=JSON.stringify([t,stage,level,offset,!!unread,category,!!lookahead,!!pending,order,searchMessages,allowed]);
  if(key!==searchKey||!searchRows){
   const clauses=[],args=[];
   if(allowed){clauses.push('c.phone IN (SELECT value FROM json_each(?))');args.push(JSON.stringify(allowed));}
   if(t){
    const phone=t.replace(/^\+/,'');
    const matches=['instr(lower(c.name),lower(?))>0','instr(c.phone,?)>0'];
    args.push(t,t);
    if(phone){matches.push('instr(c.phone_number,?)>0');args.push(phone);}
    matches.push('instr(lower(c.intent),lower(?))>0',"instr(lower(COALESCE(p.tags,'')),lower(?))>0","instr(lower(COALESCE(p.owner,'')),lower(?))>0");args.push(t,t,t);
    if(searchMessages){matches.push('EXISTS(SELECT 1 FROM messages m WHERE m.phone=c.phone AND instr(lower(COALESCE(m.body,\'\')),lower(?))>0)','EXISTS(SELECT 1 FROM outgoing o WHERE o.phone=c.phone AND instr(lower(COALESCE(o.body,\'\')),lower(?))>0)');args.push(t,t);}
    clauses.push('('+matches.join(' OR ')+')');
   }
   if(category==='__unclassified__')clauses.push("COALESCE(c.intent,'')=''");
   else if(category){clauses.push('c.intent=?');args.push(String(category).slice(0,200));}
   if(stage){clauses.push("COALESCE(p.stage,'new')=?");args.push(stage);}
   if(level){clauses.push("COALESCE(l.level,'normal')=?");args.push(level);}
   if(pending)clauses.push(pendingManual);
   if(unread)clauses.push('EXISTS(SELECT 1 FROM messages u WHERE u.phone=c.phone AND u.unread=1)');
   const sql=base+(clauses.length?' WHERE '+clauses.join(' AND '):'')+' ORDER BY '+order+' LIMIT ? OFFSET ?';
   args.push(lookahead?51:50,offset);searchKey=key;
   searchRows=cachedQuery(db,()=>statement(db,sql).all(...args).map(attribution));
  }
  // Callers must not mutate the cached data (including nested referral metadata).
  return structuredClone(searchRows());
 }
 function categories(allowed){return statement(db,"SELECT intent,COUNT(*) AS count FROM contacts"+(allowed?' WHERE phone IN (SELECT value FROM json_each(?))':'')+" GROUP BY intent ORDER BY count DESC,intent LIMIT 500").all(...(allowed?[JSON.stringify(allowed)]:[]));}
 // Count customers, not messages: a contact can belong to only one current category.
 function readIntentDistribution(start=null,end=null,allowed=null){
  const totals={purchase:0,distributor:0,oem:0,support:0};
  const keys=new Map([['purchase','purchase'],['采购','purchase'],['购买','purchase'],['distributor','distributor'],['代理','distributor'],['代理商','distributor'],['oem/odm','oem'],['oem','oem'],['odm','oem'],['support','support'],['技术支持','support'],['售后支持','support']]);
  const values=[...keys.keys()];
  const received=start===null?'':" AND EXISTS(SELECT 1 FROM messages m WHERE m.phone=contacts.phone AND m.received>=? AND m.received<?)";
  const groups=statement(db,"SELECT lower(trim(intent)) AS category,COUNT(*) AS total FROM contacts WHERE lower(trim(intent)) IN ("+values.map(()=>'?').join(',')+")"+received+(allowed?' AND phone IN (SELECT value FROM json_each(?))':'')+" GROUP BY 1").all(...values,...(start===null?[]:[start,end]),...(allowed?[JSON.stringify(allowed)]:[]));
  for(const {category,total} of groups)totals[keys.get(category)]+=total;
  return totals;
 }
 const intentDistributionSnapshot=cachedQuery(db,()=>readIntentDistribution());
 const periodIntentSnapshots=new Map(Object.entries({today:1,'7d':7,'30d':30}).map(([key,days])=>[key,cachedQuery(db,clock=>{
  const day=periods(clock).today[0],start=day-(days-1)*86400000;
  const next=statement(db,'SELECT MIN(received) AS due FROM messages WHERE received>?').get(clock).due;
  return {totals:readIntentDistribution(start,clock+1),clock,until:Math.min(day+86400000,next??Infinity)};
 },(snapshot,clock)=>clock>=snapshot.clock&&clock<snapshot.until)]));
 function intentDistribution(period='all',allowed=null){
  if(allowed){
   const clock=now(),days=new Map([['today',1],['7d',7],['30d',30]]).get(period);
   return readIntentDistribution(days?periods(clock).today[0]-(days-1)*86400000:null,clock+1,allowed);
  }
  const ranged=periodIntentSnapshots.get(period);
  return {...(ranged?ranged(now()).totals:intentDistributionSnapshot())};
 }
 function contactRow(phone){const row=statement(db,base+' WHERE c.phone=?').get(phone);return row?attribution(row):null;}
 function exportCustomers(){
  // JSON avoids spreadsheet formula injection and includes complete records.
  return statement(db,base+' ORDER BY c.updated DESC,c.phone LIMIT 10000').all().map(attribution);
 }
 function readStats(clock,allowed=null){
  const filter=allowed?' AND phone IN (SELECT value FROM json_each(?))':'';
  const params=range=>allowed?[...range,JSON.stringify(allowed)]:range;
  const ranges=periods(clock),entries=Object.entries(ranges);
  const adSource="CASE WHEN json_valid(referral) THEN json_extract(referral,'$.type')='ad' ELSE 0 END";
  const messageSql=entries.map(([key])=>"SELECT '"+key+"' AS period,COUNT(*) AS messages,COUNT(DISTINCT phone) AS customers,COUNT(DISTINCT CASE WHEN "+adSource+" THEN phone END) AS adCustomers,COALESCE(SUM(state='sent'),0) AS automatic,COALESCE(SUM(state IN ('failed','uncertain','interrupted')),0) AS errors FROM messages WHERE received>=? AND received<?"+filter).join(' UNION ALL ');
  const outgoingSql=entries.map(([key])=>"SELECT '"+key+"' AS period,COUNT(*) AS manual FROM outgoing WHERE created>=? AND created<? AND state IN ('sent','device_sent','device_history')"+filter).join(' UNION ALL ');
  const messages=statement(db,messageSql).all(...entries.flatMap(([,range])=>params(range)));
  const outgoing=statement(db,outgoingSql).all(...entries.flatMap(([,range])=>params(range)));
  const manual=new Map(outgoing.map(row=>[row.period,row.manual]));
  const value=Object.fromEntries(messages.map(row=>[row.period,{
   messages:row.messages,customers:row.customers,adCustomers:row.adCustomers,automatic:row.automatic,errors:row.errors,manual:manual.get(row.period)
  }]));
  // Incoming timestamps may be slightly ahead of the local clock. Invalidate
  // exactly when the next stored future message becomes eligible, or at the
  // next Beijing midnight, even if no SQL write occurs.
  const next=statement(db,"SELECT MIN(t) AS next FROM (SELECT MIN(received) AS t FROM messages WHERE received>? UNION ALL SELECT MIN(created) AS t FROM outgoing WHERE state IN ('sent','device_sent','device_history') AND created>?)").get(clock,clock).next;
  return {value,clock,until:Math.min(ranges.today[0]+86400000,next??Infinity)};
 }
 const statsSnapshot=cachedQuery(db,readStats,(snapshot,clock)=>clock>=snapshot.clock&&clock<snapshot.until);
 const dayMs=86400000;
 function readTrend(clock,allowed=null){
  const day=periods(clock).today[0],start=day-6*dayMs;
  const points=Array.from({length:7},(_,i)=>({date:new Date(start+i*dayMs+8*3600000).toISOString().slice(0,10),messages:0}));
  const rows=statement(db,"SELECT CAST((received-?)/86400000 AS INTEGER) AS bucket,COUNT(*) AS total FROM messages WHERE received>=? AND received<=?"+(allowed?' AND phone IN (SELECT value FROM json_each(?))':'')+" GROUP BY 1").all(start,start,clock,...(allowed?[JSON.stringify(allowed)]:[]));
  for(const {bucket,total} of rows)points[bucket].messages=total;
  const next=statement(db,"SELECT MIN(received) AS due FROM messages WHERE received>?").get(clock).due;
  return {points,clock,until:Math.min(day+dayMs,next??Infinity)};
 }
 const trendSnapshot=cachedQuery(db,readTrend,(snapshot,clock)=>clock>=snapshot.clock&&clock<snapshot.until);
 function dashboardTrend(allowed){return allowed?readTrend(now(),allowed).points:structuredClone(trendSnapshot(now()).points);}
 function stats(allowed){return allowed?readStats(now(),allowed).value:structuredClone(statsSnapshot(now()).value);}
 // A period cohort measures from the first eligible inbound in that
 // period, not from takeover time. Only confirmed live manual sends count.
 // Ad coverage is customer-level and is not a purchase/conversion metric.
 function readReceptionStats(clock){
  const ranges=periods(clock),entries=Object.entries(ranges);
  const values=entries.map(()=>'(?,?,?)').join(',');
  const eligible="state NOT IN ('history','call_received','opted_out','opted_in','opted_out_hold') AND "+notCall;
  const ad="CASE WHEN json_valid(referral) THEN json_extract(referral,'$.type')='ad' ELSE 0 END";
  const sql="WITH ranges(period,lo,hi) AS (VALUES "+values+"), cohort AS MATERIALIZED ("+
   "SELECT r.period,r.hi,m.phone,MIN(m.received) AS first_in,MIN(CASE WHEN "+ad+" THEN m.received END) AS first_ad FROM ranges r JOIN messages m ON m.received>=r.lo AND m.received<r.hi WHERE "+eligible+" GROUP BY r.period,m.phone), "+
   "observations AS MATERIALIZED (SELECT c.*, (SELECT MIN(o.created) FROM outgoing o WHERE o.phone=c.phone AND o.created>=c.first_in AND o.created<c.hi AND o.state IN ('sent','device_sent')) AS first_manual, "+
   "CASE WHEN c.first_ad IS NOT NULL AND (EXISTS(SELECT 1 FROM messages m WHERE m.phone=c.phone AND m.received>=c.first_ad AND m.received<c.hi AND m.state='sent' AND "+notCall+") OR EXISTS(SELECT 1 FROM outgoing o WHERE o.phone=c.phone AND o.created>=c.first_ad AND o.created<c.hi AND o.state IN ('sent','device_sent'))) THEN 1 ELSE 0 END AS ad_replied FROM cohort c) "+
   "SELECT period,COUNT(*) AS eligibleCustomers,COUNT(first_manual) AS manualCustomers,ROUND(AVG(first_manual-first_in)) AS avgManualMs,COUNT(first_ad) AS adCustomers,SUM(ad_replied) AS adRepliedCustomers FROM observations GROUP BY period";
  const rows=statement(db,sql).all(...entries.flatMap(([key,range])=>[key,...range]));
  const value=Object.fromEntries(entries.map(([key])=>[key,{eligibleCustomers:0,manualCustomers:0,avgManualMs:null,adCustomers:0,adRepliedCustomers:0}]));
  for(const {period,...row} of rows)value[period]=row;
  const next=statement(db,"SELECT MIN(t) AS next FROM (SELECT MIN(received) AS t FROM messages WHERE received>? UNION ALL SELECT MIN(created) AS t FROM outgoing WHERE state IN ('sent','device_sent') AND created>?)").get(clock,clock).next;
  return {value,clock,until:Math.min(ranges.today[0]+86400000,next??Infinity)};
 }
 const receptionSnapshot=cachedQuery(db,readReceptionStats,(snapshot,clock)=>clock>=snapshot.clock&&clock<snapshot.until);
 function receptionStats(){return structuredClone(receptionSnapshot(now()).value);}
 async function reply(phone,text,id,mediaId='',takeover=false,sender='',file=null){
  if(file&&(file.id!==mediaId||!/^[a-f0-9]{32}$/.test(id)))throw Error('无效消息');
  if(!(number(phone)||lid(phone))||typeof text!=='string'||(!text.trim()&&!mediaId)||text.length>(mediaId?1024:4096)||typeof mediaId!=='string'||typeof id!=='string'||!/^[a-zA-Z0-9-]{16,80}$/.test(id))throw Error('无效消息');
  const prior=statement(db,'SELECT * FROM outgoing WHERE id=?').get(id);
  if(prior){const storedText=prior.media_id?(prior.body.includes('\n')?prior.body.slice(prior.body.indexOf('\n')+1):''):prior.body;if(prior.phone!==phone||prior.media_id!==mediaId||storedText!==text||file&&JSON.parse(prior.attachment||'{}').digest!==file.digest)throw Error('请求 ID 重复');return prior;}
  const c=statement(db,'SELECT * FROM contacts WHERE phone=?').get(phone),s=getSettings();
  if(!c||s?.kind!=='native')throw Error('客户或账号不存在');
  if(c.opted_out||pendingStop(db,phone))throw Error('客户已退订');
  if(s.archived)throw Error('账号已归档');if(s.kind==='native'&&s.nativeReady&&!s.nativeReady())throw Error('扫码账号未连接');
  if(!c.paused&&takeover!==true)throw Error('请先人工接管');
  if(statement(db,"SELECT 1 FROM messages WHERE phone=? AND state='sending'").get(phone)||statement(db,"SELECT 1 FROM outgoing WHERE phone=? AND state IN ('sending','review_sending')").get(phone))throw Error('已有消息正在发送');
  const asset=file||(mediaId?media.get(mediaId):null);if(mediaId&&!asset)throw Error('素材不存在');
  let attachment='';
  if(file){
   // The cache is bounded and private to the account. A chat entry is
   // required for access, and the content digest binds retries to these bytes.
   const {name,mime,kind,digest}=file;
   if(!chatCache?.put('manual',id+':'+digest,file))throw Error('无法保存聊天附件');
   attachment=JSON.stringify({provider:'manual',name,mime,kind,digest,caption:text});
  }
  const body=asset?'[附件] '+asset.name+(text?'\n'+text:''):text;
  transaction(db,()=>{
   if(!c.paused){
    statement(db,"UPDATE contacts SET paused=1,takeover_reason='manual_send',takeover_at=? WHERE phone=?").run(now(),phone);
    statement(db,'DELETE FROM flows WHERE phone=?').run(phone);
   }
   statement(db,"INSERT INTO outgoing(id,phone,body,created,state,media_id,sender,attachment) VALUES(?,?,?,?,'sending',?,?,?)").run(id,phone,body,now(),mediaId,sender,attachment);
  });active++;
  const mark=(state,remote='',error='')=>statement(db,'UPDATE outgoing SET state=?,remote_id=?,error=? WHERE id=?').run(state,remote,error,id);
  try{
   const r=await deliver({settings:s,phone,text,asset,fetchImpl,canSend:()=>{const c=statement(db,'SELECT paused,opted_out FROM contacts WHERE phone=?').get(phone);return !!c?.paused&&!c.opted_out&&!getSettings()?.archived&&!pendingStop(db,phone);}});
   if(r.cancelled)mark('failed','','客户已恢复自动回复');
   else if(!r.ok)mark(r.uncertain?'uncertain':'failed',r.id||'',r.error||'HTTP '+r.status);
   else mark(r.id?'sent':'uncertain',r.id||'',!r.id&&asset?'附件发送结果未确认，请核对手机端':'');
  }catch{mark('uncertain','',asset?'附件发送结果未知，请核对手机端，避免重复发送':'发送结果未知，避免重复发送');}
  finally{active--;}
  return statement(db,'SELECT * FROM outgoing WHERE id=?').get(id);
 }
 return {conversation,conversationOriginal,search,categories,contactRow,stats,dashboardTrend,intentDistribution,receptionStats,reply,profile,exportCustomers,markRead,unreadCount,pendingCount,pendingSummary,active:()=>active};
}
module.exports={periods,createWorkbench};
