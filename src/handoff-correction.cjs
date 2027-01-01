'use strict';
const {statement,transaction,pendingStop}=require('./sql.cjs');
const {deliver}=require('./media.cjs');
const {supportFollowupPlan}=require('./support-followup.cjs');
const {randomUUID}=require('node:crypto');
const {reviewPlan}=require('./first-review.cjs');
const {storeLocale}=require('./customer-context.cjs');
const {supportDetail}=require('./support-context.cjs');
const {renderReply}=require('./reply-policy.cjs');
const {routeIntent}=require('./intent-menu.cjs');
const {faultReport}=require('./intent-evidence.cjs');
const {digits}=require('./customer-attribution.cjs');

const wait=300000;
const roles=new Map([['Purchase','purchase'],['Distributor','distributor'],['OEM/ODM','oem'],['Support','support'],['Local distributor inquiry','dealer'],['Technical parameter inquiry','technical']]);
const {prompts,directRequest}=require('./followup-copy.cjs');
const safeParse=s=>{try{return JSON.parse(s)||{};}catch{return {};}};
const excluded=/\b(?:stop|unsubscribe|cancel|ignore|do not|don't|not interested|no longer|never|already solved|resolved|fixed|wrong number|instead of|hypothetically|if|unless|refund|complaint)\b|退订|不要|取消|不想|不需要|已解决|如果|不用了|চাই না/iu;
function clearRequest(body,role){
 if(!body||body.length>480||excluded.test(body)||/(?:https?:|www\.|@|["“”]|[\r\n]|(?:^|\b)(?:he|she|they) (?:said|asked)|转发|比如|例如)/iu.test(body))return false;
 if(role==='dealer'&&storeLocale(body))return true;
 const request=directRequest(body);
 if(request)return request.role===role;
 const t=body.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
 // A bare option, product, keyword, a prediction, or a staff answer
 // is insufficient. Require exactly one affirmative request in this turn.
 const signals={
  support:faultReport(t)||/\b(?:i|we) (?:need|want|require) (?:technical support|help (?:with|fixing) (?:my|our) (?:camera|[ndx]vr))\b|(?:我要|我需要|请提供)技术支持|টেকনিক্যাল সাপোর্ট দরকার/u.test(t),
  distributor:/\b(?:i|we) (?:want|wish|would like|need) to (?:be(?:come)? (?:an? |your |the |local |authorized |regional ){0,4}(?:dealer|distributor|reseller)|(?:resell|distribute) your (?:products|cameras))\b|(?:我|我们)(?:想|要|希望)(?:在当地|在本地)?(?:经销|代理|分销)(?:你们的|贵司的?|贵公司的)(?:产品|摄像机|监控)|(?:我|我们)(?:想|要|希望)(?:成为|做)(?:你们的|贵司的)?(?:代理商|经销商)|saya (?:mahu|ingin|nak) menjadi pengedar|(?:ডিলার|পরিবেশক) হতে চাই/u.test(t),
  purchase:/\b(?:i|we) (?:want|need|would like|wish) to (?:buy|purchase|order) (?:[\w-]+ ){0,6}(?:cameras?|[ndx]vrs?|recorders?|cctv)\b|(?:我想|我要|我们需要)(?:购买|采购|买)(?:.{0,16})(?:摄像|录像机|监控)|ক্যামেরা কিনতে চাই|saya (?:mahu|ingin|nak) beli kamera/u.test(t),
  oem:/\b(?:i|we) (?:need|want|require) (?:oem|odm|private label|custom branding)\b|(?:我想|我要|我们需要)(?:贴牌|定制品牌)/u.test(t),
  dealer:/\b(?:where (?:is|can i find)|how can i contact) (?:my |a |the |your |nearest |local ){1,4}(?:distributor|dealer|reseller|store|shop)\b|(?:你们的|附近的|当地的)(?:门店|经销商|代理商)(?:在哪|在哪里|怎么联系)/u.test(t),
  technical:/\b(?:what is the (?:resolution|night vision range)|does (?:this|the) camera support (?:onvif|poe))\b|(?:这款|这台)(?:摄像头|摄像机)(?:的分辨率|支持onvif|夜视距离)/u.test(t)
 };
 if(/\b(?:not (?:a |an |your )?(?:dealer|distributor|buying|looking|interested)|no (?:need|support|problem)|do not|can't buy|cannot buy|or (?:become|buy)|quotation or|i was)\b|不是|并非/u.test(t))return false;
 if(role==='support'&&/\b(?:price|quote|buy|purchase|dealer|distributor|oem|warranty terms)\b|报价|采购/u.test(t))return false;
 return !!signals[role]&&Object.values(signals).filter(Boolean).length===1;
}

// One row per conversation, without message text. Only new inbound events
// can enqueue work. Recovery checks existing deadlines and never scans back
// for old conversations that might qualify.
function adStoreQuestion(body){
 if(storeLocale(body)||directRequest(body)?.role==='dealer')return true;
 return /^(?:(?:请问)?(?:你们的|附近的|当地的)(?:门店|经销商|代理商)(?:在哪|在哪里|怎么联系)|where (?:is|can i find) (?:my |a |the |your |nearest |local ){1,4}(?:distributor|dealer|reseller|store|shop))[?？.。!！]*$/iu.test(body.trim());
}
function createCorrections(db,{getSettings,matcher,now,active,stopped,wake,notify,finish,utilities,supportReplyBlocked}){
 db.exec("CREATE TABLE IF NOT EXISTS correction_wait(phone TEXT PRIMARY KEY,account TEXT NOT NULL,inbound TEXT NOT NULL,anchor TEXT NOT NULL,due INTEGER NOT NULL,target TEXT NOT NULL,lang TEXT NOT NULL); CREATE INDEX IF NOT EXISTS correction_due ON correction_wait(due)");
 // A crash after claiming a correction must not resend it.
 db.exec("UPDATE outgoing SET state='review_uncertain',error='自动纠正结果未确认，请核对手机端' WHERE state='review_sending'");
 let timer=null,running=false;
 const cancel=phone=>statement(db,'DELETE FROM correction_wait WHERE phone=?').run(phone);
 const next=()=>statement(db,'SELECT * FROM correction_wait ORDER BY due,phone LIMIT 1').get();
 const getContact=phone=>statement(db,'SELECT * FROM contacts WHERE phone=?').get(phone);
 const received=id=>statement(db,'SELECT rowid AS seq,* FROM messages WHERE id=?').get(id);
 const systemHandoff=c=>c&&c.paused&&!c.intent_manual&&!c.opted_out&&c.takeover_at>c.automation_resumed_at&&['flow_complete','special_request'].includes(c.takeover_reason);
 const validAccount=(s,key)=>s?.enabled&&!s.archived&&s.kind==='native'&&s.phone===key;
 function uninterrupted(c,m,checkTailSeparately=false,ownReview=''){
  const canonical=digits(c.phone)||digits(c.phone_number)||'';
  const related=statement(db,"SELECT phone,opted_out,intent_manual FROM contacts WHERE phone=? OR (?<>'' AND (phone_number=? OR phone=?))").all(c.phone,canonical,canonical,canonical);
  for(const a of related){
   if(a.opted_out||a.intent_manual||pendingStop(db,a.phone))return false;
   if(statement(db,'SELECT 1 FROM outgoing WHERE phone=? AND id<>? AND (created>=? OR state IN (\'pending\',\'sending\',\'review_sending\')) LIMIT 1').get(a.phone,ownReview,Math.min(m.received,c.takeover_at-999)))return false;
   // Later inbound rows of this exact chat are checked individually below.
   // Never relax staff, opt-out, manual classification or linked-number checks.
   const separate=Number(checkTailSeparately&&a.phone===m.phone);
   if(statement(db,"SELECT 1 FROM messages WHERE phone=? AND id<>? AND (?=0 OR rowid<=?) AND (state IN ('pending','sending') OR rowid>? OR received>? OR (auto_sent_at>? AND state='sent')) LIMIT 1").get(a.phone,m.id,separate,m.seq,m.seq,m.received,c.takeover_at+999))return false;
  }
  return true;
 }
 function proposal(c,m,anchor,target,lang,clock){
  const to=roles.get(target),from=roles.get(anchor?.intent);
  if(!from||!to||to===from||!prompts[lang]?.[to]||anchor.phone!==m.phone||anchor.state!=='sent'||!anchor.remote_id||
     !anchor.reply||!anchor.auto_sent_at||Math.abs(anchor.auto_sent_at-c.takeover_at)>1000||
     anchor.seq>=m.seq||anchor.received>m.received||m.received+999<anchor.auto_sent_at||
     !safeParse(anchor.decision_trace).correctionSource||!clearRequest(m.body,to))return null;
  const set=matcher(),decision=routeIntent(set,m.body,{account:getSettings().phone,clock,first:false,previousLanguage:lang});
  if(!decision?.plan?.handoff||decision.plan.menu||decision.match?.intent!==target||
     !['explicit_request','match','buying_request','device_fault','local_dealer','project','technical_parameters'].includes(decision.reason?.kind))return null;
  if(!['technical','dealer'].includes(to)){
   const rule=set.quickFor?.(to,m.body,clock);
   if(!rule||rule.id!==decision.rule?.id||rule.menu===false||rule.intent!==target||!rule.handoff||rule.mode!=='contains')return null;
  }
  return prompts[lang][to];
 }
 function preceding(m){
  return statement(db,"SELECT rowid AS seq,* FROM messages WHERE phone=? AND rowid<? AND state IN ('sent','sending','uncertain','failed','interrupted') ORDER BY rowid DESC LIMIT 1").get(m.phone,m.seq);
 }
 function supportAllowed(c,m,anchor,s,clock,checkTailSeparately=false){
  return validAccount(s,s?.phone)&&systemHandoff(c)&&c.intent==='Support'&&
   m.ingested_at>=c.takeover_at&&m.received+999>=c.takeover_at&&m.received<=clock+999&&clock-m.received<86400000&&
   !m.attachment&&!m.quiet_ack&&safeParse(m.referral).type!=='ad'&&
   anchor?.intent==='Support'&&anchor.phone===m.phone&&anchor.seq<m.seq&&anchor.received<=m.received&&
   anchor.state==='sent'&&anchor.remote_id&&anchor.reply&&anchor.auto_sent_at&&Math.abs(anchor.auto_sent_at-c.takeover_at)<=1000&&
   !supportReplyBlocked(m)&&uninterrupted(c,m,checkTailSeparately);
 }
 function support(m,s,route,enqueue=false){
  const c=getContact(m.phone),clock=now(),anchor=preceding(m);
  const defer=enqueue&&clock<c?.takeover_at+wait;
  if(!supportAllowed(c,m,anchor,s,clock,defer))return 'blocked';
  if(clock>=c.takeover_at+wait)return 'send';
  if(enqueue)statement(db,'INSERT OR REPLACE INTO correction_wait(phone,account,inbound,anchor,due,target,lang) VALUES(?,?,?,?,?,?,?)')
   .run(m.phone,s.phone,m.id,anchor.id,c.takeover_at+wait,'Support',route.language);
  return 'wait';
 }
 // Only a live, queued support complaint can carry context. Preserve its
 // inbound id and five-minute deadline across details, photos and restarts.
 // Validate every later row, including messages processed in the same batch.
 function tailContext(report,job,clock,current=null){
  const tail=statement(db,"SELECT rowid AS seq,state,received,ingested_at,body,attachment,quiet_ack,referral,intent,reply,remote_id FROM messages WHERE phone=? AND rowid>? ORDER BY rowid LIMIT 21").all(report.phone,report.seq);
  if(tail.length>20)return '';
  let previous=report,context='support_no_reply';
  for(const row of tail){
   if(current&&row.seq>current.seq)break;
   const processing=current&&row.seq===current.seq;
   if(row.received<previous.received||row.received>Math.min(job.due,clock+999)||
      row.ingested_at<previous.ingested_at||row.ingested_at>job.due||row.quiet_ack||row.reply||row.remote_id||
      row.state!==(processing?'pending':'paused')||row.intent&&row.intent!=='Support'||safeParse(row.referral).type==='ad')return '';
   context=supportDetail(row.body,row.attachment);
   if(!context)return '';
   previous=row;
  }
  return current&&previous.seq!==current.seq?'':context;
 }
 function extend(m,s){
  const job=statement(db,"SELECT * FROM correction_wait WHERE phone=? AND target='Support'").get(m.phone);
  if(!job||job.inbound===m.id)return null;
  const report=received(job.inbound);
  // An unrelated correction *to* Support keeps the strict old interruption policy.
  if(!report||safeParse(report.decision_trace).kind!=='support_no_reply')return null;
  const c=getContact(m.phone),clock=now();
  const context=validAccount(s,job.account)&&systemHandoff(c)&&job.due===c.takeover_at+wait&&report.state==='paused'&&
   supportAllowed(c,report,received(job.anchor),s,clock,true)&&tailContext(report,job,clock,m);
  if(!context)cancel(m.phone);
  return {context:context||''};
 }
 function subject(c,m){
  if(!systemHandoff(c)||c.intent!=='Support'||m.attachment||!m.body||m.body.length>100||!m.seq)return '';
  const prior=statement(db,'SELECT state,received,ingested_at,body,attachment,referral,reply,quiet_ack FROM messages WHERE phone=? AND rowid<? ORDER BY rowid DESC LIMIT 1').get(m.phone,m.seq);
  if(!prior||prior.state!=='paused'||prior.attachment||prior.reply||prior.quiet_ack||prior.body.length>60||
     safeParse(prior.referral).type==='ad'||prior.received+999<c.takeover_at||prior.received>m.received||
     m.received-prior.received>30000||prior.ingested_at<c.takeover_at||prior.ingested_at>m.ingested_at||
     m.ingested_at-prior.ingested_at>30000)return '';
  return prior.body;
 }
 function supportText(c,m,anchor,s,job,clock){
  if(!supportAllowed(c,m,anchor,s,clock,true)||!tailContext(m,job,clock))return '';
  const route=supportFollowupPlan(matcher(),m.body,{intent:c.intent,attachment:m.attachment,previousLanguage:c.language,clock,subject:subject(c,m)});
  if(!route||route.language!==job.lang||route.rule.id!==safeParse(m.decision_trace).ruleId)return '';
  return renderReply(route.plan.reply,{name:c.name,phone:m.phone,fields:[]}).slice(0,4096);
 }
 function consider(m,s,intent,lang){
  cancel(m.phone);
  const c=getContact(m.phone),clock=now();
  if(!validAccount(s,s?.phone)||!systemHandoff(c)||clock>=c.takeover_at+wait||m.ingested_at<c.takeover_at||
     m.received+999<c.takeover_at||m.received>clock+999||m.attachment||!m.body||m.quiet_ack||!roles.has(intent)||
     (safeParse(m.referral).type==='ad'&&!(intent==='Local distributor inquiry'&&adStoreQuestion(m.body)))||!uninterrupted(c,m))return;
  const anchor=preceding(m);
  if(safeParse(m.referral).type==='ad'&&anchor?.intent!=='Purchase')return;
  lang=directRequest(m.body)?.language||lang;
  if(!proposal(c,m,anchor,intent,lang,clock))return;
  statement(db,'INSERT INTO correction_wait(phone,account,inbound,anchor,due,target,lang) VALUES(?,?,?,?,?,?,?)')
   .run(m.phone,s.phone,m.id,anchor.id,c.takeover_at+wait,intent,lang);
 }
 // The first reply stays immutable. A self-review has the same inbound
 // and anchor; only a freshly confirmed quick handoff can create one.
 function brief(c,m){
  // Review an immediately preceding free-text turn only when it got no
  // business answer. Do not borrow staff language or an earlier session.
  const prev=statement(db,'SELECT id,body,received,ingested_at,state,attachment,quiet_ack,referral,decision_trace FROM messages WHERE phone=? AND rowid<? ORDER BY rowid DESC LIMIT 1').get(m.phone,m.seq);
  if(!prev||!prev.body||prev.body.length>2000||prev.attachment||prev.quiet_ack||prev.received<=c.automation_resumed_at||
     m.received-prev.received>60000||prev.received>m.received||prev.ingested_at>m.ingested_at||m.ingested_at-prev.ingested_at>60000||
     safeParse(prev.referral).type==='ad'||!(prev.state==='unmatched'||prev.state==='sent'&&safeParse(prev.decision_trace).kind==='directory')||
     statement(db,"SELECT 1 FROM outgoing WHERE phone=? AND created>=? AND created<? LIMIT 1").get(m.phone,prev.received,m.received))return m.body;
  return prev.body+'\n'+m.body;
 }
 function firstProposal(c,m,s,job,clock,ownReview=''){
  if(!m||!systemHandoff(c)||c.takeover_reason!=='flow_complete'||!validAccount(s,job.account)||stopped()||
     job.due!==c.takeover_at+wait||m.phone!==job.phone||c.intent!==m.intent||job.target===m.intent||
     m.state!=='sent'||!m.reply||!m.remote_id||!m.auto_sent_at||Math.abs(m.auto_sent_at-c.takeover_at)>1000||
     m.received>clock+999||clock-m.received>=86400000||m.attachment||m.quiet_ack||safeParse(m.referral).type==='ad'||
     !uninterrupted(c,m,false,ownReview))return null;
  const trace=safeParse(m.decision_trace),set=matcher(),source=set.find(trace.ruleId);
  if(!trace.firstReview||trace.language!==job.lang||trace.intent!==m.intent||source?.intent!==m.intent||
     !source.handoff||source.receptionMode!=='quick'||source.mode!=='contains'||source.menu===false)return null;
  const plan=reviewPlan(set,brief(c,m),m.intent,job.lang,clock);
  return plan?.target===job.target&&plan.ruleId===trace.firstReview.ruleId?plan:null;
 }
 function initial(id,s){
  const m=received(id),trace=safeParse(m?.decision_trace);
  if(!trace.firstReview)return;
  const c=getContact(m.phone),clock=now(),job={account:s.phone,phone:m.phone,lang:trace.language,target:trace.firstReview.target,due:c.takeover_at+wait};
  if(clock>=job.due||!firstProposal(c,m,s,job,clock))return;
  statement(db,'INSERT OR IGNORE INTO correction_wait(phone,account,inbound,anchor,due,target,lang) VALUES(?,?,?,?,?,?,?)')
   .run(m.phone,s.phone,id,id,job.due,job.target,job.lang);
 }
 function eligible(job,clock){
  if(job.inbound===job.anchor){
   const m=received(job.anchor),c=getContact(job.phone),s=getSettings();
   if(clock<job.due||clock>=job.due+60000||(s?.nativeReceptionReady||s?.nativeReady)?.()===false)return null;
   const plan=firstProposal(c,m,s,job,clock);
   return plan?{m,s,text:plan.text,level:plan.level,reviewId:'review-'+randomUUID()}:null;
  }
  const c=getContact(job.phone),m=received(job.inbound),s=getSettings();
  if(stopped()||!validAccount(s,job.account)||!systemHandoff(c)||c.takeover_at+wait!==job.due||clock<job.due||
     clock>=job.due+60000||!m||m.phone!==job.phone||m.state!=='paused'||m.intent!==job.target||
     m.attachment||m.reply||m.remote_id||m.received>clock||clock-m.received>=86400000||
     (s.nativeReceptionReady||s.nativeReady)?.()===false)return null;
  const anchor=received(job.anchor);
  if(c.intent&&![anchor?.intent,job.target,'Human assistance'].includes(c.intent))return null;
  if(job.target==='Support'&&safeParse(m.decision_trace).kind==='support_no_reply'){
   const text=supportText(c,m,anchor,s,job,clock);
   return text.trim()?{m,anchor,text,s,supplement:true}:null;
  }
  if(!uninterrupted(c,m))return null;
  const text=proposal(c,m,anchor,job.target,job.lang,clock);
  if(!text)return null;
  return {m,anchor,text,s};
 }
 function claim(job){
  return transaction(db,()=>{
   const ok=statement(db,'DELETE FROM correction_wait WHERE phone=? AND inbound=? AND due=?').run(job.phone,job.inbound,job.due).changes;
   const data=ok&&eligible(job,now());
   if(!data)return null;
   if(data.reviewId){
    statement(db,"INSERT INTO outgoing(id,phone,body,created,state) VALUES(?,?,?,?,'review_sending')").run(data.reviewId,job.phone,data.text,now());
    return data;
   }
   const {m,anchor,text}=data,trace=safeParse(m.decision_trace);
   const meta=JSON.stringify({...trace,kind:data.supplement?'support_no_reply':'handoff_correction',priorKind:trace.kind,from:anchor.intent,intent:job.target,language:job.lang});
   const changed=statement(db,"UPDATE messages SET state='sending',reply=?,error='',decision_trace=? WHERE id=? AND state='paused' AND reply=''").run(text,meta,m.id);
   return changed.changes?data:null;
  });
 }
 async function dispatch(job,data){
  const {m,text,s}=data,started=performance.now();
  let state='uncertain',error='纠正回复结果未知，请人工核对',id='';
  try{
   const result=await deliver({settings:s,phone:m.phone,text,canSend:()=>{
    const c=getContact(m.phone),current=getSettings();
    if(stopped()||!validAccount(current,job.account)||!systemHandoff(c)||c.takeover_at+wait!==job.due||now()>=job.due+60000)return false;
    if(data.reviewId)return firstProposal(c,received(job.anchor),current,job,now(),data.reviewId)?.text===text;
    return data.supplement?supportText(c,m,data.anchor,current,job,now())===text:uninterrupted(c,m);
   }});
   id=result.id||'';
   if(result.cancelled){state='paused';error='纠正回复已取消';}
   else if(result.ok&&id){state='sent';error='';}
   else if(!result.ok&&!result.uncertain){state='failed';error='纠正回复未发送，请人工核对';}
  }catch{}
  transaction(db,()=>{
   if(data.reviewId){
    if(state==='paused')statement(db,"DELETE FROM outgoing WHERE id=? AND state='review_sending'").run(data.reviewId);
    else statement(db,"UPDATE outgoing SET state=?,remote_id=?,error=? WHERE id=? AND state='review_sending'").run('review_'+state,id,error,data.reviewId);
    if(state==='sent'&&uninterrupted(getContact(m.phone),m,false,data.reviewId)){
     const updated=statement(db,"UPDATE contacts SET intent=? WHERE phone=? AND intent=? AND paused=1 AND intent_manual=0 AND opted_out=0 AND takeover_at=? AND takeover_reason='flow_complete'").run(job.target,m.phone,m.intent,job.due-wait);
     if(updated.changes)statement(db,"UPDATE leads SET level=? WHERE phone=?").run(data.level,m.phone);
    }
    return;
   }
   statement(db,"UPDATE messages SET state=?,reply=?,remote_id=?,error=?,auto_sent_at=? WHERE id=? AND state='sending'")
    .run(state,state==='paused'?'':text,id,error,state==='sent'?now():0,m.id);
   if(state==='sent'&&!data.supplement)statement(db,"UPDATE contacts SET intent=? WHERE phone=? AND intent_manual=0 AND paused=1 AND takeover_at=? AND opted_out=0 AND NOT EXISTS(SELECT 1 FROM messages WHERE phone=? AND rowid>?)")
    .run(job.target,m.phone,job.due-wait,m.phone,m.seq);
  });
  utilities.task(m.id,'delivery',started,state,data.supplement?'text':'correction');
  notify();
 }
 function arm(){
  clearTimeout(timer);timer=null;
  if(running||stopped())return;
  const job=next();if(!job)return;
  const ms=job.due-now();
  timer=setTimeout(()=>{timer=null;wake();},Math.min(2147483647,Math.max(ms,ms<=0?500:1)));
  timer.unref?.();
 }
 function poll(){
  if(running||stopped())return;
  const job=next();if(!job||job.due>now()||active.has(job.phone))return;
  const data=claim(job);if(!data)return;
  running=true;active.add(job.phone);
  void dispatch(job,data).catch(()=>console.error('AutoMsg correction delivery failed')).finally(()=>{
   running=false;active.delete(job.phone);if(!stopped())wake();finish();
  });
 }
 return {initial,brief,subject,consider,support,extend,poll,arm,cancel,pending:()=>!!timer||running,close:()=>clearTimeout(timer)};
}
module.exports={createCorrections,clearRequest,adStoreQuestion};
