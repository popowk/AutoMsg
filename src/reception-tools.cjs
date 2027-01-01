'use strict';
const {statement,transaction,columns}=require('./sql.cjs');
const {languages}=require('./localization.cjs');
const {country}=require('./customer-attribution.cjs');
const {compileRules,validateRules,keywordAliasKey}=require('./rules.cjs');
const {assistanceLabel,confirmConflict,semanticMode,routeIntent,language,postAttachmentState}=require('./intent-menu.cjs');
const {classifyDetailed}=require('./cloud-intent.cjs');
const {supportFollowupPlan}=require('./support-followup.cjs');
const {supportDetail}=require('./support-context.cjs');
const {pendingReply}=require('./special-requests.cjs');
const {rememberKnown}=require('./flows.cjs');
const {renderReply}=require('./reply-policy.cjs');
function simulate(rules,messages,options={}){
 return runConversation(compileRules(validateRules(rules),options.presentation),messages,options);
}
function runConversation(matcher,messages,{advertisement=false,semantic=null,reviewIndex=-1,preferSemantic=false,clock=Date.now(),phone='',shortContext=''}={}){
 if(!Array.isArray(messages)||!messages.length||messages.length>30||messages.some(m=>typeof m!=='string'||!m.trim()||m.length>4096))throw Error('请输入 1 至 30 条消息');
 if(typeof phone!=='string'||(phone&&!/^\+?[1-9]\d{6,14}$/.test(phone)))throw Error('模拟号码请输入国际格式，或留空');
 const phoneInfo=country(phone);
 let state=null,priorId=null,paused=false,optedOut=false,previousLanguage,knownCustomer={},contactIntent='',supportSent=false,pending=null;const result=[];
 // Preview the final decision for one burst, including withdrawal of a
 // provisional response when a subsequent turn changes the request.
 const withdraw=()=>{if(pending){Object.assign(pending,{reply:'',deferred:false,state:'paused'});pending=null;}};
 for(const [i,message] of messages.entries()){
  if(/^(stop|unsubscribe|退订|取消订阅)$/i.test(message.trim())){withdraw();paused=true;optedOut=true;state=null;result.push({message,state:'opted_out'});continue;}
  if(optedOut&&/^(start|subscribe|重新订阅)$/i.test(message.trim())){optedOut=false;result.push({message,state:'opted_in'});continue;}
  const followup=!optedOut&&!state&&supportFollowupPlan(matcher,message,{intent:contactIntent,previousLanguage,clock:clock+i});
  if(followup){
   withdraw();
   const {language,rule:{intent}}=followup;
   result.push({message,language,intent,reason:followup.reason,deferred:paused&&!supportSent,state:supportSent?'cooldown':'answered',reply:supportSent?'':followup.plan.reply,fields:[],mediaId:''});
   if(paused&&!supportSent)pending=result.at(-1);
   else supportSent=true;
   previousLanguage=language;
   continue;
  }
  if(paused){
   const context=pending&&i-result.indexOf(pending)<=20&&supportDetail(message);
   if(!context)withdraw();
   result.push({message,state:'paused',...(context?{intent:'Support',reason:{kind:'handoff_context',context}}:{})});continue;
  }
  previousLanguage=language(message,previousLanguage);
  const options={state,first:i===0,clock:clock+i,shortContext:i===messages.length-1?shortContext:'',account:'simulation',previousLanguage,knownCustomer,advertisement:advertisement===true&&i===0,phoneCountry:phoneInfo.countryEn,phoneCountryCode:phoneInfo.region};
  let route=routeIntent(matcher,message,options);
  if(i===reviewIndex&&semanticMode(matcher,message,clock+i,route?.reason,false)===(advertisement?'ad':'menu')){
   route=routeIntent(matcher,message,{...options,adReviewed:advertisement,menuReviewed:!advertisement,semanticIntent:semantic?.intent});
  }
  const mode=reviewIndex<0&&i===0&&semantic&&!advertisement&&semanticMode(matcher,message,clock+i,route?.reason,preferSemantic);
  if(mode){
   if(['technical','human','dealer','project'].includes(semantic.intent)&&mode==='unmatched'){
    const intent=assistanceLabel(semantic.intent),reply=pendingReply(previousLanguage);
    route={rule:{intent},plan:{reply,mediaId:'',state:null,fields:[],done:true,handoff:true,sideReply:true},reason:{kind:'cloud_intent'}};
   }else{
    const candidate=routeIntent(matcher,message,{...options,semanticIntent:semantic.intent,preferSemantic});
    if(candidate?.reason?.kind==='cloud_intent'){
     if(mode==='mixed')candidate.reason.from=route?.rule?.intent;
     route=candidate;
    }
   }
  }
  route=confirmConflict(matcher,message,options,route,priorId);
  const {rule,plan,reason}=route||{};
  if(!plan){state=null;result.push({message,state:'unmatched'});continue;}
  if(!plan.menu&&!plan.sideReply){contactIntent=rule.intent;priorId=rule.id;}
  const post=postAttachmentState(rule,plan,'simulation',previousLanguage,clock+i);
  state=post||plan.state;paused=plan.handoff&&!post;if(plan.done&&!plan.menu&&!plan.sideReply)knownCustomer=rememberKnown(rule,plan,knownCustomer,clock+i);
  result.push({message,language:previousLanguage,intent:rule.intent,reason:reason||{kind:plan.menu?'directory':'flow'},reply:renderReply(plan.reply,{name:'Customer',phone:phoneInfo.number||'123456789',fields:plan.fields}),mediaId:plan.mediaId||'',fields:plan.fields,state:post?'awaiting_followup':paused?'handoff':plan.sideReply?(plan.dealerLocation&&!plan.done?'collecting':'answered'):plan.menu?'directory':plan.done?'completed':plan.invalid?'invalid':'collecting'});
 }
 return result;
}
// Reuse the same validated draft and clock for the local and model-assisted
// runs. Send only the first eligible ad menu answer or the ordinary first message.
async function simulateConversation(rules,messages,settings,{advertisement=false,phone='',compareAI=false,clock=Date.now(),presentation=null,cloudGuard,fetchImpl=globalThis.fetch,samples}={}){
 const matcher=compileRules(validateRules(rules),presentation),options={clock,phone,advertisement};
 const turns=runConversation(matcher,messages,options);
 if(!compareAI)return {turns};
 const local=turns[0],message=messages[0];
 const keepLocal=(semanticState,semantic,diagnostic)=>({turns,comparison:{local,semanticState,semantic,diagnostic}});
 const preferSemantic=settings?.priority==='ai';
 const eligible=!['opted_out','opted_in','paused'].includes(local.state)&&semanticMode(matcher,message,clock,local.reason,preferSemantic);
 // A project inquiry can be compared on request, but the protected route wins.
 const protectedProject=preferSemantic&&settings?.enabled&&settings.key&&local.reason?.kind==='project';
 const reviewIndex=!advertisement&&(eligible||protectedProject)?-1:turns.findIndex((turn,i)=>turn.reason?.kind===(advertisement?'ad_wait':'menu_wait')&&semanticMode(matcher,messages[i],clock+i,turn.reason,false)===(advertisement?'ad':'menu'));
 if(advertisement||reviewIndex>=0){
  if(reviewIndex<0)return keepLocal('advertisement');
  const comparison={local:turns[reviewIndex],turn:reviewIndex+1};
  if(!settings?.enabled||!settings.key)return {turns,comparison:{...comparison,semanticState:'disabled'}};
  const {result:semantic,diagnostic}=await classifyDetailed(settings,messages[reviewIndex],fetchImpl,{cloudGuard,samples});
  const assisted=runConversation(matcher,messages,{...options,semantic,reviewIndex});
  const matched=assisted[reviewIndex].reason?.kind==='cloud_intent';
  return {turns:assisted,comparison:{...comparison,semantic,diagnostic,semanticState:matched?'matched':advertisement?'ad_handoff':'menu_handoff'}};
 }
 if(!eligible&&!protectedProject)return keepLocal('local');
 if(!settings?.enabled)return keepLocal('disabled');
 const {result,diagnostic}=await classifyDetailed(settings,message,fetchImpl,{cloudGuard,samples,mixed:!!protectedProject||eligible==='mixed'});
 if(!result)return keepLocal('unresolved',undefined,diagnostic);
 const {intent,score,margin}=result,semantic={intent,score,margin};
 if(protectedProject)return keepLocal(intent==='purchase'?'confirmed':'protected',semantic,diagnostic);
 const assisted=runConversation(matcher,messages,{...options,semantic,preferSemantic});
 if(assisted[0].reason?.kind!=='cloud_intent')return keepLocal('no_rule',semantic,diagnostic);
 return {turns:assisted,comparison:{local,semantic,diagnostic,semanticState:'matched'}};
}
async function previewIntent(rules,message,settings,options={}){
 const {turns,comparison}=await simulateConversation(rules,[message],settings,{...options,compareAI:true});
 return {turn:turns[0],semanticState:comparison.semanticState,semantic:comparison.semantic,diagnostic:comparison.diagnostic};
}
// A bounded static audit reports possible conflicts, not a guarantee that
// arbitrary future natural-language messages will match a given rule.
function auditRules(input){
 const rules=validateRules(input).filter(r=>r.enabled!==false),issues=[],terms=new Map(),aliasTerms=new Map(),aliasPairs=new Set();
 const add=issue=>{if(issues.length<200)issues.push(issue);};
 for(const r of rules){
  if(['welcome','fallback'].includes(r.mode))continue;
  for(const keyword of r.keywords.slice(0,100)){
   const normalized=keyword.normalize('NFKC').trim().toLowerCase();
   const prior=terms.get(normalized)||[];
   for(const other of prior){
    if(other.intent!==r.intent)add({kind:'keyword_overlap',keyword:normalized,rule:r.intent,other:other.intent,priorityTie:r.priority===other.priority});
   }
   if(!prior.some(x=>x.id===r.id)){prior.push(r);terms.set(normalized,prior);}
   // Only contains rules expand aliases. Exact and all-mode rules are not
   // treated as alias-expanding candidates. One report per rule pair/group.
   if(r.mode==='contains'){
    const key=keywordAliasKey(normalized);
    if(key){
     const aliases=aliasTerms.get(key)||[];
     for(const entry of aliases){
      if(issues.length>=200)break;
      if(entry.rule.id===r.id||entry.rule.intent===r.intent||entry.keyword===normalized)continue;
      const pair=JSON.stringify([key,...[entry.rule.id,r.id].sort()]);
      if(aliasPairs.has(pair))continue;
      aliasPairs.add(pair);
      add({kind:'keyword_overlap',keyword:entry.keyword+' / '+normalized,rule:r.intent,other:entry.rule.intent,priorityTie:r.priority===entry.rule.priority,alias:true});
     }
     if(!aliases.some(x=>x.rule.id===r.id&&x.keyword===normalized)){aliases.push({rule:r,keyword:normalized});aliasTerms.set(key,aliases);}
    }
   }
  }
  if(r.receptionMode==='quick'){
   const missing=require('./localization.cjs').languages.filter(lang=>lang!=='en'&&(!r.locales?.[lang]?.reply||['Purchase','Distributor'].includes(r.intent)&&!r.locales?.[lang]?.completion));
   if(missing.length)add({kind:'missing_locale',rule:r.intent,languages:missing});
   if(['Purchase','Distributor'].includes(r.intent)&&!r.mediaId&&!r.completionMediaId)add({kind:'missing_pdf',rule:r.intent});
  }
 }
 return {issues,truncated:issues.length>=200};
}
function createUtilities(db,now=Date.now){
 db.exec("CREATE TABLE IF NOT EXISTS quick_replies(id TEXT PRIMARY KEY,title TEXT NOT NULL,body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS diagnostic_log(id INTEGER PRIMARY KEY,source TEXT NOT NULL,event_id TEXT NOT NULL,time INTEGER NOT NULL,state TEXT NOT NULL,error TEXT NOT NULL); CREATE INDEX IF NOT EXISTS diagnostic_time ON diagnostic_log(time); CREATE TABLE IF NOT EXISTS utility_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)");
 if(!columns(db,'quick_replies').some(c=>c.name==='language'))db.exec("ALTER TABLE quick_replies ADD COLUMN language TEXT NOT NULL DEFAULT ''");
 if(!statement(db,"SELECT 1 FROM utility_meta WHERE key='logs_initialized'").get()){
  db.exec("INSERT INTO diagnostic_log(source,event_id,time,state,error) SELECT 'automatic',id,received,state,error FROM messages WHERE state IN ('failed','uncertain','interrupted'); INSERT INTO diagnostic_log(source,event_id,time,state,error) SELECT 'manual',id,created,state,error FROM outgoing WHERE state IN ('failed','uncertain','interrupted'); INSERT INTO diagnostic_log(source,event_id,time,state,error) SELECT 'webhook',n.message_id,m.received,n.state,n.error FROM notifications n JOIN messages m ON m.id=n.message_id WHERE n.state IN ('failed','interrupted'); INSERT INTO utility_meta VALUES('logs_initialized','1')");
 }
 db.exec("CREATE TABLE IF NOT EXISTS task_log(id INTEGER PRIMARY KEY,event_id TEXT NOT NULL,stage TEXT NOT NULL,time INTEGER NOT NULL,duration_ms INTEGER NOT NULL,state TEXT NOT NULL,detail TEXT NOT NULL DEFAULT ''); CREATE INDEX IF NOT EXISTS task_log_time ON task_log(time);");
 db.exec("CREATE TABLE IF NOT EXISTS intent_corrections(id INTEGER PRIMARY KEY,time INTEGER NOT NULL,predicted TEXT NOT NULL,corrected TEXT NOT NULL,source TEXT NOT NULL,language TEXT NOT NULL,score REAL,margin REAL); CREATE INDEX IF NOT EXISTS intent_corrections_time ON intent_corrections(time);");
 function recordCorrection(predicted,corrected,trace){
  if(typeof predicted!=='string'||typeof corrected!=='string'||!predicted||!corrected||predicted===corrected)return;
  const source=trace?.kind==='cloud_intent'?'ai':trace?.kind?'local':'unknown',language=/^[a-zA-Z-]{1,16}$/.test(trace?.language||'')?trace.language:'';
  const score=Number.isFinite(trace?.semantic?.score)?trace.semantic.score:null,margin=Number.isFinite(trace?.semantic?.margin)?trace.semantic.margin:null;
  statement(db,'INSERT INTO intent_corrections(time,predicted,corrected,source,language,score,margin) VALUES(?,?,?,?,?,?,?)').run(now(),predicted.slice(0,200),corrected.slice(0,200),source,language,score,margin);
  statement(db,'DELETE FROM intent_corrections WHERE id <= (SELECT id FROM intent_corrections ORDER BY id DESC LIMIT 1 OFFSET 2000)').run();
 }
 function corrections(){
  const rows=statement(db,'SELECT time,predicted,corrected,source,language,score,margin FROM intent_corrections ORDER BY id DESC LIMIT 100').all();
  const totals=statement(db,'SELECT source,COUNT(*) AS count FROM intent_corrections GROUP BY source').all();
  // Repeated corrections are review signals, not training labels or accuracy
  // estimates. Group only retained metadata, never customer text or IDs.
  const suggestions=statement(db,"SELECT predicted,corrected,source,language,COUNT(*) AS count,MAX(time) AS lastAt FROM intent_corrections WHERE predicted<>corrected GROUP BY predicted,corrected,source,language HAVING COUNT(*)>=2 ORDER BY count DESC,lastAt DESC,predicted,corrected,source,language LIMIT 20").all();
  return {rows,totals,suggestions};
 }
 const putTask=statement(db,'INSERT INTO task_log(event_id,stage,time,duration_ms,state,detail) VALUES(?,?,?,?,?,?)');
 let taskWrites=0;
 function task(eventId,stage,start,state,detail='',timing=null){
  try{
   if(typeof eventId!=='string'||eventId.length>256||!['reception','intent','speech','vision','translation','delivery','webhook'].includes(stage)||!/^[a-z_]{1,40}$/.test(state)||!/^([a-z_]{1,60}|HTTP [0-9]{3})?$/.test(detail))return;
   if(stage==='webhook'&&timing){
    const stamp=t=>Number.isSafeInteger(t)&&t>0&&t<=8640000000000000-28800000?new Date(t+28800000).toISOString().slice(0,23).replace('T',' '):'';
    const {ingestedAt,dispatchAt,slot}=timing,ingested=stamp(ingestedAt),dispatch=stamp(dispatchAt);
    const wait=ingested&&dispatch&&dispatchAt>=ingestedAt?' · 等待 '+((dispatchAt-ingestedAt)/1000).toFixed(1)+' 秒':'';
    detail=[slot==='secondary'?'Webhook 2':'Webhook 1',detail,ingested?'本地接收：'+ingested:'',dispatch?'开始推送：'+dispatch+wait:''].filter(Boolean).join(' · ');
   }
   putTask.run(eventId,stage,now(),Math.max(0,Math.min(86400000,Math.round(performance.now()-start))),state,detail);
   if(++taskWrites%100===0)statement(db,'DELETE FROM task_log WHERE id <= (SELECT id FROM task_log ORDER BY id DESC LIMIT 1 OFFSET 10000)').run();
  }catch{}
 }
 const time="CAST(unixepoch('subsec')*1000 AS INTEGER)";
 const logTables=[['messages','automatic','id'],['outgoing','manual','id'],['notifications','webhook','message_id']];
 if(columns(db,'notifications_secondary').length){
  logTables.push(['notifications_secondary','webhook_secondary','message_id']);
  if(!statement(db,"SELECT 1 FROM utility_meta WHERE key='secondary_logs_initialized'").get())transaction(db,()=>{
   db.exec("INSERT INTO diagnostic_log(source,event_id,time,state,error) SELECT 'webhook_secondary',n.message_id,m.received,n.state,n.error FROM notifications_secondary n JOIN messages m ON m.id=n.message_id WHERE n.state IN ('failed','uncertain','interrupted'); INSERT INTO utility_meta VALUES('secondary_logs_initialized','1')");
  });
 }
 for(const [table,source,id] of logTables){
  db.exec("CREATE TRIGGER IF NOT EXISTS log_"+table+" AFTER UPDATE OF state ON "+table+" WHEN NEW.state IN ('failed','uncertain','interrupted') AND NEW.state<>OLD.state BEGIN INSERT INTO diagnostic_log(source,event_id,time,state,error) VALUES('"+source+"',NEW."+id+","+time+",NEW.state,NEW.error); END;");
 }
 function retention(){return Number(statement(db,"SELECT value FROM utility_meta WHERE key='retention'").get()?.value??7);}
 function clean(all=false){const days=retention();if(!all&&days===0)return 0;const cutoff=all?Number.MAX_SAFE_INTEGER:now()-days*86400000;const remove=()=>Number(statement(db,'DELETE FROM diagnostic_log WHERE time<=?').run(cutoff).changes)+Number(statement(db,'DELETE FROM task_log WHERE time<=?').run(cutoff).changes)+Number(statement(db,'DELETE FROM intent_corrections WHERE time<=?').run(cutoff).changes);return db.isTransaction?remove():transaction(db,remove);}
 function setRetention(days){if(![0,7,14,30,90].includes(days))throw Error('无效保留时间');statement(db,"INSERT INTO utility_meta VALUES('retention',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(days));clean();}
 function quick(){return statement(db,'SELECT * FROM quick_replies ORDER BY title,id LIMIT 100').all();}
 function setQuick(items){
  if(!Array.isArray(items)||items.length>100||items.some(x=>!x||typeof x.id!=='string'||!x.id||x.id.length>80||typeof x.title!=='string'||!x.title.trim()||x.title.length>100||typeof x.body!=='string'||!x.body.trim()||x.body.length>4096||(x.language!==undefined&&x.language!==''&&!languages.includes(x.language)))||new Set(items.map(x=>x.id)).size!==items.length)throw Error('快捷话术无效');
  transaction(db,()=>{db.exec('DELETE FROM quick_replies');const put=statement(db,'INSERT INTO quick_replies(id,title,body,language) VALUES(?,?,?,?)');for(const x of items)put.run(x.id,x.title.trim(),x.body,x.language||'');});
 }
 clean();
 return {retention,setRetention,clean,quick,setQuick,task,recordCorrection,corrections,tasks:()=>statement(db,'SELECT * FROM task_log ORDER BY time DESC,id DESC LIMIT 300').all(),logs:()=>statement(db,'SELECT * FROM diagnostic_log ORDER BY time DESC,id DESC LIMIT 200').all()};
}
module.exports={runConversation,simulate,simulateConversation,previewIntent,createUtilities,auditRules};
