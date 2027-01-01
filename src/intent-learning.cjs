'use strict';
// Account-local labels. Nothing here owns a sender, receipt handler or webhook.
const {randomUUID}=require('node:crypto');
const {statement,transaction}=require('./sql.cjs');
const {redact,vector,cosine,prepareExamples,assess,MIN_SCORE,MIN_MARGIN,LEARNED_MIN}=require('./cloud-intent.cjs');
const {routeIntent,isGreeting,isAcknowledgement,isQuietAcknowledgement,isPeerAwayReply,language,semanticMode}=require('./intent-menu.cjs');
const {runConversation}=require('./reception-tools.cjs');
const {verifyBriefs}=require('./brief-verification.cjs');
const {verifyAdMenu}=require('./ad-verification.cjs');
const {pausedDecision,shortContext}=require('./handoff-intent.cjs');
const {mentionsEquipment}=require('./intent-evidence.cjs');
const labels=Object.freeze({purchase:'Purchase',distributor:'Distributor',oem:'OEM/ODM',support:'Support',catalog:'Catalog',technical:'Technical parameter inquiry',dealer:'Local distributor inquiry',project:'Commercial inquiry',human:'Human assistance'});
const labelOf=name=>Object.keys(labels).find(k=>labels[k]===name)||(name==='Technical support'?'support':'');
const plain=text=>text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu,' ').trim();
function mask(text,name){
 let value=redact(text);
 if(name?.trim().length>=2)value=value.replace(new RegExp(RegExp.escape(name.trim()),'giu'),'[name]');
 return value.replace(/(?:www\.|wa\.me\/)\S+/giu,'[url]').replace(/(?:^|\s)@[\w.-]+/gu,' [user]').replace(/\b(?=[\w-]*\d)[A-Z\d_-]{10,}\b/giu,'[id]');
}
function useful(text){
 const words=plain(text.replace(/\[(?:email|url|number|name|user|id|redacted)\]/gi,''));
 return words.length>=3&&/\p{L}.*\p{L}/su.test(words)&&!isGreeting(text)&&!isAcknowledgement(text)&&!isQuietAcknowledgement(text)&&!isPeerAwayReply(text)&&
 !/^(?:stop|start|unsubscribe|退订|取消订阅|重新订阅|yes|no|sure|yeah|yep|option \d+|interested|both|maybe|neither|好的|可以|是的|都有)$/iu.test(words);
}
function parse(text){try{return JSON.parse(text)||{};}catch{return {};}}
function decode(row){
 if(!Object.hasOwn(labels,row.label)||row.embedding.length!==5464)return null;
 const bytes=Buffer.from(row.embedding,'base64'),base=parse(row.scores);
 if(bytes.length!==4096||Object.keys(base).length!==7||!['purchase','distributor','oem','support','catalog','technical','human'].every(k=>Number.isFinite(base[k])&&Math.abs(base[k])<=1))return null;
 try{return {id:row.id,phone:row.phone,text:row.text,label:row.label,lang:row.language,mode:row.mode,base,embedding:vector(Array.from(new Float32Array(bytes.buffer,bytes.byteOffset,1024)))};}catch{return null;}
}
const columns="m.id,m.phone,m.body,m.received,m.state,m.intent,m.decision_trace,c.name,c.intent AS category,c.intent_manual,c.language AS lang,c.opted_out,r.status,r.label,r.text,r.revision,r.updated,r.language,r.mode";
const join=" FROM messages m JOIN contacts c ON c.phone=m.phone LEFT JOIN intent_reviews r ON r.id=m.id ";
const confirmed="EXISTS(SELECT 1 FROM outgoing o WHERE o.phone=m.phone AND o.state IN ('sent','device_sent','device_history') AND o.created>=m.received)";
const aiMiss="EXISTS(SELECT 1 FROM task_log t WHERE t.event_id=m.id AND t.stage='intent' AND t.state='unresolved')";
const reviewable="m.body<>'' AND m.quiet_ack=0 AND m.state NOT IN ('pending','sending','opted_out','opted_in','opted_out_hold','call_received','peer_away_reply')";
// Keep unclassified replies visible even when a paused conversation stores
// "paused" in state or a maintenance run has already pruned its task logs.
const lowConfidence=['low_score','close_scores','disagreement'];
function reviewReason(m){
 if(m.status==='pending')return 'suggested';
 if(m.optedOut||m.status||!useful(m.body))return '';
 if(m.manual&&m.suggestion&&labelOf(m.original)&&m.suggestion!==labelOf(m.original))return 'manual';
 if(['intent_confirmation','conflict'].includes(m.kind))return 'conflict';
 if(lowConfidence.includes(m.diagnostic?.reason))return 'uncertain';
 if(['ad_handoff','menu_handoff'].includes(m.kind))return 'handoff';
 if(m.kind==='unmatched'||m.state==='unmatched')return m.state==='paused'?'paused':'unmatched';
 return '';
}
const filters={
 queue:"r.status='pending' OR (r.id IS NULL AND (c.intent_manual=1 OR (c.intent='' AND "+confirmed+") OR m.state='unmatched' OR "+aiMiss+" OR CASE WHEN json_valid(m.decision_trace) THEN json_extract(m.decision_trace,'$.kind') IN ('intent_confirmation','conflict','menu_handoff','ad_handoff','unmatched') OR json_extract(m.decision_trace,'$.diagnostic.reason') IN ('low_score','close_scores','disagreement') END))",
 manual:'c.intent_manual=1',uncategorized:"c.intent='' AND "+confirmed,miss:"m.state='unmatched' OR "+aiMiss,all:'1',
 pending:"r.status='pending'",labeled:"r.status='labeled'",library:"r.status IN ('active','disabled','labeled','validation')",active:"r.status='active'",validation:"r.status='validation'"
};
function createLearning(db,{now,matcher,getConfig,fetchImpl,cloudGuard,writable,onChange,onIdle,utilities}){
 db.exec("CREATE TABLE IF NOT EXISTS intent_reviews(id TEXT PRIMARY KEY,revision TEXT NOT NULL,label TEXT NOT NULL,status TEXT NOT NULL,text TEXT NOT NULL,language TEXT NOT NULL,mode TEXT NOT NULL,embedding TEXT NOT NULL,scores TEXT NOT NULL,updated INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS intent_reviews_status ON intent_reviews(status,updated); CREATE INDEX IF NOT EXISTS task_intent_event ON task_log(event_id) WHERE stage='intent';");
 let busy=false,cache=null,epoch=0;
 function active(){
  if(!cache)cache=statement(db,"SELECT r.*,m.phone FROM intent_reviews r JOIN messages m ON m.id=r.id WHERE r.status='active' ORDER BY r.updated DESC LIMIT 500").all().map(decode).filter(Boolean);
  return cache;
 }
 function row(id,phone){
  if(typeof id!=='string'||!id||typeof phone!=='string')throw Error('请选择客户来信');
  const item=statement(db,'SELECT '+columns+join+'WHERE m.id=? AND m.phone=? AND '+reviewable).get(id,phone);
  if(!item)throw Error('未找到可标注的客户来信');
  return item;
 }
 function present(m){
  const trace=parse(m.decision_trace),kind=trace.kind||'';
  const storedMode=kind==='ad_choice'?'first':trace.menuMode||m.mode||trace.diagnostic?.mode||(/^ad_(wait|handoff|project|sales)$/.test(kind)?'ad':/^menu_(wait|handoff)$/.test(kind)?'menu':'first');
  const mode=['menu','ad'].includes(storedMode)?storedMode:'first';
  const body=mask(m.body,m.name);
  return {id:m.id,phone:m.phone,received:m.received,body,text:m.text||body,mode,language:m.language||trace.language||language(body,m.lang)||'',
   original:trace.recognizedIntent||m.intent||trace.intent||'',category:m.category,manual:!!m.intent_manual,kind,state:m.state,diagnostic:trace.diagnostic||null,
   status:m.status||'',revision:m.revision||'',label:m.label||'',suggestion:labelOf(m.category),optedOut:!!m.opted_out};
 }
 function detail(id,phone){
  const m=row(id,phone),item=present(m);
  if(item.mode==='first'&&legacyAdAnswer(id))item.mode='ad';
  item.context=statement(db,"SELECT body FROM messages WHERE phone=? AND received>=? AND received<? AND body<>'' ORDER BY received DESC,rowid DESC LIMIT 2").all(phone,m.received-1800000,m.received).reverse().map(r=>mask(r.body,m.name).slice(0,300));
  return item;
 }
 // Bound work per request. Read the newest messages before filtering to
 // avoid scanning the entire chat archive or issuing per-message lookups.
 function priorityRows(lang,keyword){
  const clock=now(),limit=500,days=7;
  const rows=statement(db,'SELECT '+columns+join+'WHERE m.received BETWEEN ? AND ? AND '+reviewable+
   ' ORDER BY m.received DESC,m.rowid DESC LIMIT ?').all(clock-days*86400000,clock,limit+1);
  const rank=['suggested','manual','conflict','uncertain','handoff','unmatched','paused'];
  const reviewed=new Set(),groups=new Map(),key=m=>JSON.stringify([m.phone,m.mode,plain(m.body)]);
  const recent=rows.slice(0,limit).map(present);
  for(const m of recent)if(m.status&&m.status!=='pending')reviewed.add(key(m));
  const search=keyword.toLowerCase();
  let repeats=0;
  for(const m of recent){
   if(lang&&m.language!==lang||search&&![m.body,m.text].some(t=>t.toLowerCase().includes(search)))continue;
   const reason=reviewReason(m);
   if(!reason)continue;
   // Keep operator suggestions distinct. A different customer, menu or
   // locked classification can change the meaning of the same wording.
   const id=m.status==='pending'?m.id:key(m);
   if(!m.status&&reviewed.has(id)){repeats++;continue;}
   const prior=groups.get(id);
   if(prior)repeats++;
   const count=(prior?.repeatCount||0)+1;
   if(prior&&rank.indexOf(prior.reviewReason)<=rank.indexOf(reason))prior.repeatCount=count;
   else groups.set(id,{...m,reviewReason:reason,repeatCount:count});
  }
  const items=[...groups.values()].sort((a,b)=>rank.indexOf(a.reviewReason)-rank.indexOf(b.reviewReason)||b.repeatCount-a.repeatCount||b.received-a.received);
  return {items,review:{days,limit,scanned:recent.length,capped:rows.length>limit,total:items.length,repeats,customers:new Set(items.map(m=>m.phone)).size}};
 }
 function list({view='queue',page=1,lang='',keyword=''}={}){
  page=Number(page);
  if(!Number.isSafeInteger(page)||page<1||page>100000||(view!=='priority'&&!Object.hasOwn(filters,view))||typeof lang!=='string'||lang.length>16||typeof keyword!=='string'||keyword.length>100)throw Error('筛选条件无效');
  let rows,review;
  if(view==='priority'){
   const check=priorityRows(lang,keyword);
   review=check.review;
   rows=check.items.slice((page-1)*12,page*12+1);
  }else{
   const cond=' WHERE '+reviewable+' AND ('+filters[view]+')'+(lang?" AND COALESCE(r.language,CASE WHEN json_valid(m.decision_trace) THEN json_extract(m.decision_trace,'$.language') END,c.language)=?":'')+(keyword?' AND (instr(lower(m.body),lower(?))>0 OR instr(lower(r.text),lower(?))>0)':'');
   const args=[...(lang?[lang]:[]),...(keyword?[keyword,keyword]:[])];
   const order=view==='queue'?"(r.status IS 'pending') DESC,c.intent_manual DESC,":['library','active','validation','labeled'].includes(view)?'r.updated DESC,':'';
   rows=statement(db,'SELECT '+columns+join+cond+' ORDER BY '+order+'m.received DESC,m.rowid DESC LIMIT 13 OFFSET ?').all(...args,(page-1)*12);
  }
  const counts=statement(db,"SELECT count(*) total,sum(status='active') active,sum(status='validation') checks,sum(status='pending') pending FROM intent_reviews").get();
  const summary=statement(db,"SELECT count(*) total,sum(state='matched') matched,sum(state='unresolved') unresolved FROM task_log WHERE stage='intent' AND state IN ('matched','unresolved')").get();
  const signals=statement(db,"SELECT t.time,t.state,t.duration_ms,t.detail,CASE WHEN json_valid(m.decision_trace) THEN json_extract(m.decision_trace,'$.diagnostic') END AS signal FROM task_log t LEFT JOIN messages m ON m.id=t.event_id WHERE t.stage='intent' AND t.state IN ('matched','unresolved') ORDER BY t.id DESC LIMIT 100").all().map(({signal,...r})=>({...r,diagnostic:parse(signal)}));
  return {items:review?rows.slice(0,12):rows.slice(0,12).map(present),...(review?{review}:{}),more:rows.length>12,page,counts,summary,signals,thresholds:[MIN_SCORE,MIN_MARGIN,LEARNED_MIN]};
 }
 function proposed(m,entry,operator){
  if(entry.revision!==(m.revision||''))throw Error('标注已变更，请刷新后再试');
  const status=operator?'pending':entry.status;
  if(operator&&m.status)throw Error('已提交过该条来信，请由管理员复核');
  if(!['active','validation','labeled','disabled','pending','remove'].includes(status)||(!operator&&status==='pending'))throw Error('标注状态无效');
  if(status==='remove'||status==='disabled'){
   if(!m.status||status==='disabled'&&m.status!=='active')throw Error('样本状态已变化');
   return {...m,status,sync:false};
  }
  if(typeof entry.label!=='string'||!Object.hasOwn(labels,entry.label))throw Error('请选择正确意向');
  const item=present(m),text=operator?item.body:entry.text??item.text;
  if(typeof text!=='string'||text.length>2000)throw Error('样本文本无效');
  const clean=mask(text,m.name);
  if(!clean)throw Error('样本文本不能为空');
  if(item.mode==='first'&&legacyAdAnswer(m.id))item.mode='ad';
  const needsVector=status==='active'||status==='validation';
  if(needsVector&&(!useful(clean)||m.opted_out))throw Error('问候、确认、号码或已退订客户的消息不能用于学习');
  if(needsVector&&(entry.consent!==true||clean!==text))throw Error('请核对脱敏内容，确认后再生成向量');
  return {...m,mode:item.mode,language:item.language,label:entry.label,text:clean,status,needsVector,sync:!operator&&entry.sync===true};
 }
 function verifyBatch(items){
  const removed=new Set(items.map(i=>i.id)),peers=active().filter(r=>!removed.has(r.id));
  for(const item of items.filter(i=>i.status==='active')){
   for(const other of peers){
    const same=plain(item.text)===plain(other.text);
    const near=item.embedding&&cosine(item.embedding,other.embedding)>=.98;
    if(same||near)throw Error((other.label===item.label?'重复或高度相似的样本':'相同或近似表达存在分类冲突')+'，请核对样本库中的 '+labels[other.label]);
   }
   peers.push(item);
  }
  if(peers.length>500)throw Error('最多启用 500 条样本，请先停用旧样本');
 }
 async function save(items,{operator=false,allowed=()=>true}={}){
  if(busy)throw Error('正在处理其他标注，请稍后重试');
  if(!writable()||!allowed())throw Error('账号不可修改');
  if(!Array.isArray(items)||!items.length||items.length>(operator?1:12)||items.some(i=>!i||typeof i!=='object')||new Set(items.map(i=>i.id)).size!==items.length)throw Error('每批仅可处理 1 至 12 条不同来信');
  const batch=items.map(i=>proposed(row(i.id,i.phone),i,operator));
  if(batch.length>1&&batch.some(i=>i.sync))throw Error('批量标注不支持同步客户分类');
  const config=getConfig(),queued=batch.filter(i=>i.needsVector);
  verifyBatch(batch);
  busy=true;
  try{
   const valid=()=>writable()&&allowed()&&(!queued.length||config===getConfig());
   if(queued.length){
    const values=await prepareExamples(config,queued.map(m=>m.text),fetchImpl,{cloudGuard,allowed:valid});
    queued.forEach((m,i)=>{m.embedding=values[i].query;m.scores=values[i].base;});
    verifyBatch(batch);
   }
   if(!valid())throw Error('账号或权限已变更');
   transaction(db,()=>{
    for(const m of batch){
     const current=row(m.id,m.phone);
     if(current.revision!==m.revision||current.body!==m.body||current.opted_out!==m.opted_out||m.sync&&(current.category!==m.category||current.intent_manual!==m.intent_manual))throw Error('原消息或标注已变化，请刷新');
     if(m.status==='remove'){statement(db,'DELETE FROM intent_reviews WHERE id=?').run(m.id);continue;}
     if(m.status==='disabled'){statement(db,"UPDATE intent_reviews SET status='disabled',revision=?,updated=? WHERE id=?").run(randomUUID(),now(),m.id);continue;}
     const bytes=m.embedding?Buffer.from(m.embedding.buffer,m.embedding.byteOffset,m.embedding.byteLength).toString('base64'):'';
     statement(db,'INSERT OR REPLACE INTO intent_reviews(id,revision,label,status,text,language,mode,embedding,scores,updated) VALUES(?,?,?,?,?,?,?,?,?,?)').run(m.id,randomUUID(),m.label,m.status,m.text,m.language,m.mode,bytes,m.scores?JSON.stringify(m.scores):'',now());
     if(!operator&&(!current.status||current.status==='pending')&&m.intent){
      const trace=parse(m.decision_trace);
      utilities.recordCorrection(trace.recognizedIntent||m.intent,labels[m.label],trace);
     }
     if(m.sync)statement(db,'UPDATE contacts SET intent=?,intent_manual=1 WHERE phone=?').run(labels[m.label],m.phone);
    }
   });
   cache=null;epoch++;onChange();
   return {saved:batch.length};
  }finally{busy=false;onIdle();}
 }
 // Older decisions omitted menuMode on direct matches. Require the actual
 // preceding inbound to have delivered an ad menu, with no staff interruption.
 function legacyAdAnswer(id){
  const row=statement(db,`SELECT p.state,p.decision_trace,p.auto_sent_at,m.received,
   EXISTS(SELECT 1 FROM outgoing o WHERE o.phone=m.phone AND o.created BETWEEN p.received AND m.received
    AND o.state IN ('sent','device_sent','device_history')) AS interrupted
   FROM messages m JOIN messages p ON p.phone=m.phone
   WHERE m.id=? AND m.state NOT IN ('paused','history') AND p.received>m.received-1800000
   AND p.received<=m.received AND (p.received<m.received OR p.rowid<m.rowid)
   ORDER BY p.received DESC,p.rowid DESC LIMIT 1`).get(id);
  return !!row&&!row.interrupted&&row.state==='sent'&&row.auto_sent_at<=row.received&&parse(row.decision_trace).kind==='ad_choice';
 }
 // Rebuild a normal menu only from the immediately preceding customer turn
 // that actually opened it. Never use a later message, a label or staff text.
 function menuOpener(item,ruleSet,options){
  const previous=statement(db,`SELECT substr(p.body,1,601) AS body,p.state,p.decision_trace,
    EXISTS(SELECT 1 FROM outgoing o WHERE o.phone=m.phone AND o.created BETWEEN p.received AND m.received) AS interrupted
   FROM messages m JOIN messages p ON p.phone=m.phone
   WHERE m.id=? AND p.received>m.received-600000 AND p.received<=m.received
   AND (p.received<m.received OR p.rowid<m.rowid) ORDER BY p.received DESC,p.rowid DESC LIMIT 1`).get(item.id);
  if(!previous||previous.interrupted||previous.state!=='sent'||!previous.body?.trim()||previous.body.length>600)return '';
  const {kind,recognizedIntent}=parse(previous.decision_trace);
  if(kind!=='contractor_intro'&&(kind!=='directory'||recognizedIntent!=='Commercial inquiry'&&!mentionsEquipment(previous.body)))return '';
  const opening=runConversation(ruleSet,[previous.body],options)[0];
  return opening.state==='directory'&&opening.reason?.kind===kind?previous.body:'';
 }
 // Replay uses the saved query and public scores. No provider call and no
 // changes to delivery state. Exclude this customer and duplicate wording.
 function observed(clock){
  // Use only the decision saved at receipt. Never recalculate it from a
  // later reply, a review edit, a current contact label or a replay.
  const bucket=()=>({total:0,matched:0,unresolved:0});
  const groups={all:bucket(),natural:bucket(),menu:bucket(),paused:bucket(),recent:bucket()};
  const items=statement(db,`SELECT r.label,m.received,m.state,m.intent,m.decision_trace,substr(m.body,1,81) body
   FROM intent_reviews r JOIN messages m ON m.id=r.id
   WHERE r.status IN ('labeled','active','validation') AND m.quiet_ack=0
    AND m.state IN ('sent','completed','paused','unmatched','cooldown','failed','uncertain','interrupted')
    AND m.received<=? AND m.body<>''
   ORDER BY m.received DESC,m.rowid DESC LIMIT 500`).all(clock);
  let unavailable=0;
  for(const m of items){
   const trace=parse(m.decision_trace);
   if(!Object.hasOwn(labels,m.label)||(!trace.kind&&!m.intent&&m.state!=='unmatched')){unavailable++;continue;}
   const actual=labelOf(trace.recognizedIntent||m.intent||trace.intent);
   const choice=trace.kind==='selection'||trace.context==='staff_menu'||trace.menuChoice===true||
    ((trace.menuMode||trace.kind==='ad_sales')&&/^(?:[1-9]\d?|purchase|distributor|become distributor\/dealer|oem\/odm|support)$/iu.test(m.body.normalize('NFKC').trim()));
   const parts=['all',choice?'menu':'natural'];
   if(m.state==='paused')parts.push('paused');
   if(m.received>=clock-7*86400000)parts.push('recent');
   for(const key of parts){
    const g=groups[key];g.total++;g.matched+=Number(actual===m.label);g.unresolved+=Number(!actual);
   }
  }
  return {...groups,unavailable};
 }
 function replay(source='samples'){
  if(!['samples','active','labeled'].includes(source))throw Error('回放范围无效');
  // Label-only reviews have no saved vector. Do not read the sample cache,
  // use a predicted label as evidence, or count these as held-out tests.
  const localOnly=source==='labeled';
  const checks=source!=='samples'?[]:statement(db,"SELECT r.*,m.phone FROM intent_reviews r JOIN messages m ON m.id=r.id WHERE r.status='validation' ORDER BY r.updated DESC LIMIT 100").all().map(decode).filter(Boolean);
  const library=localOnly?[]:active(),ruleSet=matcher(),config=getConfig(),clock=now(),groups=new Map();
  const coverage={first:0,menu:0,ad:0};
  const heldOut=checks.length>0;
  const cases=localOnly?statement(db,`SELECT r.id,r.text,r.language AS lang,r.mode,r.label
    FROM intent_reviews r JOIN messages m ON m.id=r.id WHERE r.status='labeled'
    ORDER BY r.updated DESC,r.rowid DESC LIMIT 100`).all().filter(r=>Object.hasOwn(labels,r.label)&&r.text.trim()):heldOut?checks:library.slice(0,100);
  const rows=cases.map(item=>{
   const sourceRow=statement(db,`SELECT m.rowid AS seq,m.received,m.phone,m.state,m.attachment<>'' media,m.attachment,
     m.decision_trace,c.automation_resumed_at FROM messages m JOIN contacts c ON c.phone=m.phone WHERE m.id=?`).get(item.id);
   const trace=parse(sourceRow?.decision_trace);
   const modeHint=trace.menuMode||item.mode;
   const paused=sourceRow?.state==='paused';
   const advertisement=!paused&&trace.kind!=='ad_choice'&&(modeHint==='ad'||modeHint==='first'&&legacyAdAnswer(item.id));
   const context=paused?'paused':advertisement?'ad':modeHint==='menu'?'menu':'first';
   const menu=advertisement||context==='menu';
   coverage[context]=(coverage[context]||0)+1;
   if(paused){
    // Replay only what the local paused path can classify. Never pretend
    // that a live menu, attachment delivery or a model call happened here.
    const route=routeIntent(ruleSet,item.text,{first:false,clock,previousLanguage:item.lang});
    const attachment=parse(sourceRow.attachment);
    const withText=!sourceRow.media||/^(?:audio|image|video)(?:\/|$)/iu.test(attachment.kind||attachment.type||attachment.mime||'')&&item.text.trim();
    const decided=withText&&pausedDecision(db,ruleSet,{...sourceRow,body:item.text},route,clock,
     sourceRow.automation_resumed_at<sourceRow.received?sourceRow.automation_resumed_at:0);
    const actual=labelOf(decided?.intent||(!route?.plan?.menu&&route?.match?.intent));
    const common={text:item.text,lang:item.lang,mode:context,target:item.label,usedContext:!!decided?.context};
    if(localOnly)return {...common,actual,attachment:false,state:'paused'};
    return score(common,actual,actual,0);
   }
   const link=!advertisement&&!sourceRow.media?shortContext(db,{...sourceRow,body:item.text},
    sourceRow.automation_resumed_at<sourceRow.received?sourceRow.automation_resumed_at:0):'';
   const options={clock,advertisement,preferSemantic:config?.priority==='ai',shortContext:link};
   const opening=context==='menu'?menuOpener(item,ruleSet,options):'';
   const messages=menu?[opening||'Hello',item.text]:[item.text];
   const local=runConversation(ruleSet,messages,options).at(-1);
   const common={text:item.text,lang:item.lang,mode:context,target:item.label,usedContext:!!opening||!!(link&&local.reason?.kind===link)};
   if(localOnly)return {...common,actual:labelOf(local.reason?.recognizedIntent||local.intent),attachment:!!local.mediaId,state:local.state};
   const mode=semanticMode(ruleSet,item.text,clock,local.reason,options.preferSemantic);
   const peers=library.filter(s=>s.phone!==item.phone&&plain(s.text)!==plain(item.text));
   function predict(samples){
    if(!mode||!config?.enabled||menu&&mode!==context)return labelOf(local.reason?.recognizedIntent||local.intent);
    const {result}=assess(item.embedding,item.base,samples);
    const turn=runConversation(ruleSet,messages,{...options,semantic:result,reviewIndex:menu?1:-1}).at(-1);
    return labelOf(turn.reason?.recognizedIntent||turn.intent);
   }
   return score(common,predict([]),predict(peers),peers.length);
  });
  function score(common,before,after,peers){
   const {target,lang}=common;
   for(const group of ['all','lang:'+lang,'intent:'+target]){
    if(!groups.has(group))groups.set(group,{group,total:0,before:0,after:0,gained:0,lost:0,abstained:0});
    const g=groups.get(group);g.total++;g.before+=Number(before===target);g.after+=Number(after===target);
    g.gained+=Number(before!==target&&after===target);g.lost+=Number(before===target&&after!==target);g.abstained+=Number(!after);
   }
   return {...common,before,after,peers};
  }
  if(localOnly){
   const total=rows.length,matched=rows.filter(r=>r.actual===r.target).length,unresolved=rows.filter(r=>!r.actual).length;
   return {source,coverage,rows,summary:{total,matched,unresolved,different:total-matched-unresolved}};
  }
  return {source,coverage,heldOut,observed:observed(clock),enabled:!!config?.enabled,rows,groups:[...groups.values()],adChecks:verifyAdMenu(ruleSet,clock),briefChecks:verifyBriefs(ruleSet,clock)};
 }
 return {active,busy:()=>busy,epoch:()=>epoch,list,detail,save,replay,reset:()=>{cache=null;epoch++;}};
}
module.exports={createLearning,labels,mask,useful};
