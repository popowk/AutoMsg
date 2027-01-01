'use strict';
const {statement}=require('./sql.cjs');
const {isCountryName}=require('./customer-attribution.cjs');
const {supportFollowup}=require('./support-followup.cjs');
const {faultReport,mentionsEquipment,businessContext,contractorProfile,projectScope}=require('./intent-evidence.cjs');

const clean=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim().replace(/[.!?。！？।]+$/u,'').trim();
const minute=60000;
const roles=new Map([['Support','support'],['Purchase','purchase'],['Distributor','distributor'],['OEM/ODM','oem']]);
const quantity=/^(?:[1-9]\d{0,4}\s*(?:pcs?|pieces?|units?|cameras?|pic|台|个|套))$/u;
const amountPrompt=/^(?:(?:hi|hello|sir|please)[, ]+)?(?:how many(?: (?:units|cameras|pieces|pcs))? (?:do|would|will) you (?:need|want|like|require)|what quantity do you (?:need|require)|(?:请问)?(?:您|你)?(?:要|需要|采购)多少(?:台|个|套))$/u;
const equipmentPrompt=/^(?:is (?:your|the) (?:camera|device|[dnx]vr|recorder) (?:online|connected|working)|(?:你的|您的)?(?:设备|摄像头|录像机)(?:在线|联网)(?:了)?吗)$/u;
const offline=/^(?:(?:it is |it['’]s )?(?:still )?(?:offline|not online)|(?:还是|仍然)?(?:不在线|离线)|offline দেখাচ্ছে|sin conexi[oó]n|no est[aá] en l[ií]nea)$/u;
const help=/^(?:(?:please|pl[sz]|pless) help(?: me| us)?|help me(?: please)?|请帮帮我|ay[uú]dame(?: por favor)?)$/u;
const deviceNote=/^(?:[^\p{L}\p{N}]*este es mi equipo|fecha\s+(?:\[number\]|[\d./ -]{4,20})|jovisi[oó]n)$/u;
const translation=/^(?:(?:please|pl[sz]) )?(?:send|sent)(?: (?:it|this|that|me))?(?: in| to)? english translation$/u;
const accessory=/^do you (?:sell|sale|supply|have) (?:your own |a |any )?(?:power ?banks?|solar panels?|batter(?:y|ies)|power supplies|poe switches)$/u;
const availability=/^(?:he|she|they|the technician) (?:is|was|are|were) not (?:online|available)(?: yet)?$/u;
// Declining bundled storage while comparing the current offer with
// a previous order is different from reporting a fault in that order.
const repeatOrder=t=>t.length<350&&/\b(?:hdd|ssd|hard drives?)\b/u.test(t)&&
 /\b(?:we|i) (?:will|can) (?:put|install|supply|fit) (?:them |it |the drives? )?(?:ourselves|myself)\b/u.test(t)&&
 /\b(?:is|are)\b.{1,48}\b(?:the )?same as (?:what |the one )?(?:we|i) (?:purchased|ordered|bought) (?:last time|before|previously)\b/u.test(t)&&
 !/\b(?:repair|broken|refund|failed|faulty|replacement|error|password|support|return|damage|problem|cannot|not working)\b/u.test(t);
const origin=t=>t.length<=600&&/\b(?:camera|recorder|[dnx]vr)s?\b/u.test(t)&&
 /\b(?:is (?:this|the) (?:product|camera) manufactured by|(?:do you|your company) (?:actually )?manufactures? (?:or (?:supply|supplies) )?(?:this|these|such))\b/u.test(t)&&
 !/\b(?:not|no|cannot|can't|broken|problem|failure|refund|replacement)\b/u.test(t);

// Parse only an actual numbered staff menu. Require distinct options and
// unambiguous per-line labels, including translated labels with English glosses.
function staffOption(text,answer){
 if(!/^[1-4]$/u.test(answer)||text.length>900)return '';
 const choices=new Map();
 for(const line of text.normalize('NFKC').split(/\r?\n/u)){
  const parts=/^\s*([1-4১-৪])[.)、:]\s*(.{1,65})$/u.exec(line);
  if(!parts)continue;
  const index=parts[1].replace(/[১-৪]/u,c=>String(c.charCodeAt(0)-0x9e6));
  const label=clean(parts[2]).replace(/^[^a-z]{1,42}\((purchase|distributor|support|oem\/odm)\)$/u,'$1');
  const intent=({'purchase':'Purchase','buy products':'Purchase','采购询价':'Purchase','distributor':'Distributor','代理合作':'Distributor','oem/odm':'OEM/ODM','support':'Support','technical support':'Support','技术支持':'Support'})[label];
  if(typeof intent!=='string'||choices.has(index)||[...choices.values()].includes(intent))return '';
  choices.set(index,intent);
 }
 return choices.size>=2&&Array.from(choices.keys()).join('')==='1234'.slice(0,choices.size)?choices.get(answer)||'':'';
}
function staffAnswer(body,t,previous,age,staffTime){
 const prompt=clean(body);
 if(age<30*minute){
  const choice=staffOption(body,t);
  if(choice)return {intent:choice,context:'staff_menu'};
  if(projectScope(t)&&previous&&['paused','sent','completed'].includes(previous.state)&&
     (['contractor_intro','contractor_project','project_scope'].includes(previous.kind)||previous.kind==='handoff_context'&&previous.context==='contractor_intro')&&
     /^(?:(?:what|which) (?:type|types|kind|kinds) of projects? (?:do you (?:handle|work on)|are you working on)|请问项目涉及哪些场景|主要做哪些项目)[?？]*$/u.test(prompt))
   return {intent:'Commercial inquiry',context:'project_scope'};
  // Only a specific, delivered question can give a short answer its role.
  // A bare location never means an application to become a dealer.
  const known=previous&&['sent','completed','paused'].some(s=>s===previous.state)&&previous.received<staffTime&&previous.received>staffTime-120*minute;
  if(known&&['Purchase','Distributor','OEM/ODM','Local distributor inquiry','Commercial inquiry'].includes(previous.intent)&&
     /^(?:(?:please |may i )?(?:which|what) (?:city|country) (?:are you (?:from|in|based in)|do you live in)|where are you (?:based|located|from)|(?:请问)?(?:你|您)(?:来自|在哪个)(?:哪个)?(?:城市|国家))$/u.test(prompt)&&
     t.length<=60&&isCountryName(t.replace(/^(?:i am |i'm |we are )?(?:from |in )?/u,'')))return {intent:previous.intent,context:'region'};
  if(known&&['Purchase','OEM/ODM','Commercial inquiry','Technical parameter inquiry','Support'].includes(previous.intent)&&
     /^(?:(?:which|what) (?:camera |recorder )?model (?:do you (?:need|want|use|have)|are you (?:using|looking for))|(?:请问)?(?:你|您)(?:需要|使用|要)(?:的是)?(?:哪|什)么?型号)$/u.test(prompt)&&
     /^(?:jvs[- ][a-z0-9-]{3,28}|(?:[1-9]\d?\s?mp|4g|solar|wifi|wireless|ip|poe|ptz|cctv|outdoor|indoor|dome|bullet|[1-9]\d?\s?ch)(?: (?:solar|4g|wifi|wireless|ip|poe|ptz|cctv|dome|bullet|outdoor|indoor)){0,4} (?:cameras?|[ndx]vrs?|recorders?)|(?:太阳能|无线|室外|4g|网络){1,3}(?:摄像机|摄像头|录像机))$/u.test(t))
   return {intent:previous.intent,context:'model_detail'};
  if((!previous||!['Support','Technical support'].includes(previous.intent))&&
     /^(?:yes|yes please|correct|we do|i do|是的|是|有|有的|对)$/u.test(t)&&
     /^(?:do you (?:have your own brand|need (?:oem|private labeling|custom branding)|want (?:your own (?:brand|logo)|us to print your (?:brand|logo)))|(?:您|你)(?:们)?(?:有自己的品牌吗|需要贴牌吗|需要定制品牌吗))$/u.test(prompt))
   return {intent:'OEM/ODM',context:'brand_confirmation'};
  if(equipmentPrompt.test(prompt)&&offline.test(t))return {intent:'Support',context:'status'};
  const oem=/^(?:oem(?:\/odm)?|odm|private label|your own brand|贴牌|定制)$/u;
  if(oem.test(prompt)&&/^(?:can (?:your company|you)|does your company) (?:do|make|produce) (?:it|that|this)\b/u.test(t)&&!/\b(?:not|instead|repair|problem)\b/u.test(t))return {intent:'OEM/ODM',context:'custom_order'};
 }
 if(previous&&['Support','Technical support'].includes(previous.intent))return null;
 if(amountPrompt.test(prompt)&&(quantity.test(t)||age<30*minute&&/^[1-9]\d{1,3}$/u.test(t)&&/units|pieces|cameras|pcs|台|套/u.test(prompt)))return {intent:previous?.intent==='OEM/ODM'?'OEM/ODM':'Purchase',context:'quantity'};
 if(prompt.length>200||age>=120*minute)return null;
 if(/\b(?:how many (?:pcs|units|pieces) (?:do|would) (?:u|you) (?:need|want)|which model do you need and (?:how|hoe) many (?:pcs|pieces))$/u.test(prompt)&&
    !/\b(?:repair|replace|photos?|images?|pictures?|failed|faulty|broken|not|defective)\b/u.test(prompt)&&
    (quantity.test(t)||/^(?:i|we) (?:need|want) (?:one|two|three|\d{1,4}) \d{1,3}\s?ch$/u.test(t)))return {intent:'Purchase',context:'quantity'};
 if(/^(?:yes|correct|yes please|是的|对的)$/u.test(t)&&
    /\bare you looking (?:for|to buy) (?:an? |the )?(?:[dnx]vr|camera|recorder) (?:with (?:the )?)?model (?:number |no\.? )?[\w-]{3,35}$/u.test(prompt)&&
    !/\b(?:or|not|repair|problem|support|fault|broken|instead)\b/u.test(prompt.slice(prompt.lastIndexOf('are you looking'))))return {intent:'Purchase',context:'model_confirmation'};
 if(/\b(?:nearest|local) (?:branch|dealer|distributor)\b/u.test(prompt)&&/\b(?:location|address|city|country)\b/u.test(prompt)&&
    /^(?:[\p{L}.-]{2,30}[, ]+){0,2}[\p{L}.-]{2,30}$/u.test(t)&&isCountryName(t.split(/[, ]+/u).at(-1))&&
    !/\b(?:not|from|except|outside|instead|no|never|in|but)\b/u.test(t))return {intent:'Local distributor inquiry',context:'region'};
 const person=/^what(?:'s| is) (?:the )?(\p{L}{2,24})(?:'s)? (?:phone |whatsapp )?number$/u.exec(t);
 if(person&&prompt.split(/[^\p{L}]+/u).includes(person[1])&&/\b(?:will|can) (?:contact|provide|send|give)\b/u.test(prompt)&&/\b(?:quote|quotation|pricing|price)\b/u.test(prompt))return {intent:'Human assistance',context:'staff_contact'};
 return null;
}

// A staff reply about availability may separate two product questions.
// Require the customer's delivered OEM choice and the same concrete feature
// on both sides of the reply. Never infer OEM from the staff reply alone.
function sameManufacturingThread(t,prior,staff,received){
 const [question,choice]=prior;
 if(!choice||choice.state!=='sent'||choice.kind!=='selection'||choice.intent!=='OEM/ODM'||
    question.state!=='paused'||question.intent||question.media||question.received<=choice.received||
    choice.received<=received-720*minute||staff.created<=received-240*minute||
    !origin(t)||!/\b(?:sell|supply|ship|available|availability)\b/u.test(clean(staff.body)))return false;
 const earlier=clean(question.body);
 if(earlier.length>600||faultReport(earlier)||/\b(?:repair|broken|instead|different|other|refund|dealer|distributor|price|order|support|problem)\b/u.test(t+' '+earlier))return false;
 const spec=text=>/\b(?:camera|recorder|[dnx]vr) with (?:[\p{L}\p{N}()-]+ ){1,5}(?:recognition|detection|tracking|analytics|compression|recording|monitoring)\b/u.exec(text)?.[0];
 const feature=spec(earlier);
 return !!feature&&feature===spec(t);
}

// Incoming evidence only. Two minutes is the total span, not a sliding
// window that every unrelated fragment can keep alive.
const equipmentLine=/^(?:(?:my|our|this|the) )?(?:jovision )?(?:(?:ip|wifi|ptz|cctv) )?(?:cameras?|[ndx]vr|recorder|cloudsee)(?: (?:device|app))?$|^(?:我的|这台)?(?:摄像头|摄像机|硬盘录像机|录像机|监控设备)$/u;
const restartLine=/^(?:after (?:a )?(?:restart|reboot|restarting|rebooting)|(?:i |we )?(?:already )?(?:restarted|rebooted)(?: it)?|重启后|已经重启了|重启过了)$/u;
const statusLine=/^(?:(?:it is |it['’]s )?(?:still )?(?:not working|not connecting|cannot connect|not recording|no video|no image|won['’]t start)|(?:还是|仍然)?(?:无法连接|没有图像|连不上|不录像|无法预览))$/u;
// Use a caption or a stored speech transcript as text evidence. Never infer
// the subject of an attachment from its filename or from a contact label.
function mediaAnswer(body,p,staff,received){
 if(!p||!p.media||p.received>received||p.received<=received-2*minute||staff&&staff.created>=p.received||
    !['sent','paused','completed','unmatched','cooldown'].includes(p.state))return '';
 const photo=p.mediaType==='image',voice=['audio','video'].includes(p.mediaType)&&p.body&&mentionsEquipment(p.body);
 if(!photo&&!voice)return '';
 const t=clean(body);
 if((offline.test(t)||statusLine.test(t))&&(!p.intent||['业务目录','Support','Technical support'].includes(p.intent)))return 'device_status';
 if(/^(?:how much (?:is|for) (?:this|that)(?: one| camera| model)?|(?:what(?:'s| is) )?(?:the )?price (?:of|for) (?:this|that)(?: one| camera| model)?|(?:这个|这款|这台)(?:摄像机|摄像头)?(?:多少钱|怎么卖|价格多少)|এটার দাম কত)$/u.test(t))return 'media_price';
 if(/^(?:can you (?:put|print) (?:my|our) (?:logo|brand) on (?:this|these|it)|(?:this|these) with (?:our|my) own brand|(?:这款|这台|这个)(?:能|可以)(?:贴牌|印我们的标志)吗)$/u.test(t))return 'media_brand';
 if(/^(?:how many megapixels|what(?:'s| is) (?:its|the) (?:resolution|night vision range)|(?:这个|这款|这台)(?:多少像素|分辨率多少|夜视多远))$/u.test(t))return 'media_spec';
 return '';
}
const mediaLabels={media_price:'Purchase',media_brand:'OEM/ODM',media_spec:'Technical parameter inquiry',device_status:'Support'};
const fragment=s=>projectScope(s)?'project_scope':offline.test(clean(s))||statusLine.test(clean(s))?'device_status':'';
function linkedFragment(body,prior,staff,received){
 const p=prior[0],older=prior[1],media=mediaAnswer(body,p,staff,received);
 if(media)return media;
 const type=fragment(body);
 if(!type||!p)return '';
 const usable=x=>x&&x.received<=received&&x.received>received-2*minute&&!x.media&&
  ['sent','completed','paused','unmatched'].includes(x.state)&&(!staff||staff.created<x.received);
 if(!usable(p))return '';
 if(type==='device_status'){
  const device=restartLine.test(clean(p.body))?older:p;
  return usable(device)&&['','业务目录','Support','Technical support'].includes(device.intent||'')&&
   equipmentLine.test(clean(device.body))?type:'';
 }
 if((['contractor_intro','contractor_project','project_scope'].includes(p.kind)||p.kind==='handoff_context'&&p.context==='contractor_intro')&&
    (!p.intent||['Commercial inquiry','业务目录'].includes(p.intent)))return type;
 // Older versions sometimes saved neither the industry nor the project
 // statement. Require both adjacent customer turns to recover this case.
 if(!usable(older)||![p,older].every(x=>['','业务目录','Commercial inquiry'].includes(x.intent||'')))return '';
 const text=clean(older.body);
 if(businessContext(p.body)!=='project_background'||text.length>420||
    /[?？]|\b(?:not|never|no|cancelled|stopped|hiring|vacanc(?:y|ies)|jobs?|repair|broken|support|buy|price|order|quote|distributor|oem|odm)\b/u.test(text))return '';
 return contractorProfile(text)||businessContext(text)==='contractor'?type:'';
}
function continuation(body,{prior,staff,received}){
 const link=linkedFragment(body,prior,staff,received);
 if(link)return {intent:link==='project_scope'?'Commercial inquiry':mediaLabels[link],context:link};
 const t=clean(body);
 if(!t||t.length>600)return null;
 const result=(intent,context)=>({intent,context});
 // A delayed answer can still follow a specific quantity question overnight.
 // An unconfirmed send, an intervening customer turn or a new topic ends it.
 const previous=prior[0],lastStaff=staff&&(!previous||staff.created>=previous.received);
 if(lastStaff){
  if(!['sent','device_sent'].includes(staff.state)||staff.created>=received||staff.created<=received-1440*minute||staff.created===previous?.received)return null;
  const direct=staffAnswer(staff.body,t,previous,received-staff.created,staff.created);
  if(direct)return direct;
  if(sameManufacturingThread(t,prior,staff,received))return result('OEM/ODM','origin');
  return null;
 }
 // Read through a short burst of photos and diagnostic captions only.
 // Never take a category from the contact record, staff prose or a review label.
 let media=false,newer;
 for(const p of prior){
  if(p.received>received||staff&&p.received<=staff.created)break;
  // An image album can have an empty unsupported envelope just before the
  // pictures. Only bridge that adjacent pair for an equipment caption.
  if(p.state==='unsupported'&&!p.body&&!p.intent&&!p.media&&deviceNote.test(t)&&
     newer?.kind==='image'&&newer.media&&newer.received>=p.received&&newer.received-p.received<=2000){
   newer=null;
   continue;
  }
  if(!['sent','paused','unmatched'].includes(p.state))break;
  newer=p;
  if(p.kind==='handoff_context'){
   if(deviceNote.test(clean(p.body)))continue;
   break;
  }
  const age=received-p.received;
  if(age<30*minute&&p.intent==='OEM/ODM'&&/\b(?:can|could|would) you (?:please )?make (?:these|those|your|the|our) (?:cameras|products|devices|recorders) compatible with\b/u.test(t)&&!/\b(?:not|no|failed|cannot|defect|repair)\b/u.test(t))return result('OEM/ODM','compatibility');
  if(age<120*minute&&p.intent==='OEM/ODM'&&origin(t))return result('OEM/ODM','origin');
  if(age>=30*minute)break;
  // A short burst of photos can include a diagnostic caption even
  // when the old reception version saved no category for the image.
  if(age<10*minute&&!p.intent&&(p.media||media)&&availability.test(t)&&
     /\b(?:model (?:number|no\.?) and (?:the )?error code|error code and (?:the )?model number)\b/u.test(clean(p.body))&&
     faultReport(p.body))return result('Support','symptom');
  if(age<5*minute&&!p.intent&&/^(?:the|this|that) (?:camera|recorder|model) is (?:not here|not available|unavailable)$/u.test(clean(p.body))&&
     /^(?:it|this|that) (?:has|needs) to be (?:produced?|made|built|manufactured) (?:personally|specially|to order|for (?:me|us))$/u.test(t))return result('OEM/ODM','custom_order');
  if(p.intent==='Support'||p.intent==='Technical support'){
   if(help.test(t)||offline.test(t)||faultReport(t,true)||supportFollowup(t,{intent:'Support'})||availability.test(t))return result('Support','symptom');
   if(media&&deviceNote.test(t))return result('Support','equipment');
  }
  if(mentionsEquipment(p.body)&&(offline.test(t)||faultReport(t,true)))return result('Support','symptom');
  if(p.intent==='Purchase'&&(accessory.test(t)||quantity.test(t)&&!t.endsWith('pic')))return result('Purchase','purchase');
  if(p.intent==='Distributor'||p.intent==='Local distributor inquiry'){
   const place=t.replace(/^(?:for|in|from) /u,'');
   if(isCountryName(place))return result(p.intent,'region');
   if(translation.test(t))return result(p.intent,'translation');
  }
  const diagnostic=!p.body&&p.media||deviceNote.test(clean(p.body));
  if(p.intent||!diagnostic)break;
  media=media||!!p.media;
 }
 return null;
}

// Same-account SQLite connection, strict chronological cutoff (including ties).
// No prior body, identifier or contact details are added to the decision trace.
function recentThread(db,m,resumedAt){
 const start=Math.max(resumedAt,m.received-1440*minute);
 const prior=statement(db,`SELECT received,state,intent,substr(body,1,601) body,attachment<>'' media,
   CASE WHEN json_valid(attachment) THEN json_extract(attachment,'$.kind') END mediaType,
   CASE WHEN json_valid(decision_trace) THEN json_extract(decision_trace,'$.kind') END kind,
   CASE WHEN json_valid(decision_trace) THEN json_extract(decision_trace,'$.context') END context
   FROM messages WHERE phone=? AND received>? AND received<=? AND (received<? OR rowid<?)
   ORDER BY received DESC,rowid DESC LIMIT ?`).all(m.phone,start,m.received,m.received,m.seq,
    deviceNote.test(clean(m.body))?20:8);
 const staff=statement(db,`SELECT created,state,substr(body,1,901) body FROM outgoing
   WHERE phone=? AND created>? AND created<=? ORDER BY created DESC,rowid DESC LIMIT 1`).get(m.phone,start,m.received);
 return {prior,staff,received:m.received};
}
function shortContext(db,m,resumedAt=0){
 if(!m.body||m.body.length>180||m.attachment||m.received<=resumedAt||!fragment(m.body)&&!/(?:this|that|these|price|resolution|range|megapixels|our|my|这|এটার)/iu.test(m.body))return '';
 const {prior,staff}=recentThread(db,m,resumedAt);
 return linkedFragment(m.body,prior,staff,m.received);
}
function handoffIntent(db,matcher,m,clock,resumedAt=0){
 if(!m.body||m.body.length>600||m.received<=resumedAt)return null;
 const found=continuation(m.body,recentThread(db,m,resumedAt));
 if(!found)return null;
 if(found.context==='project_scope'){
  const sale=matcher.quickFor?.('purchase',m.body,clock);
  if(!sale?.handoff||sale.menu===false)return null;
 }
 const role=roles.get(found.intent);
 if(role){
  const rule=matcher.quickFor(role,m.body,clock)||matcher.semanticFor(role,m.body,clock);
  if(!rule||rule.intent!==found.intent||rule.menu===false)return null;
 }
 return found;
}
// Only a fresh, concrete request can replace a previously automatic category.
// Carrying a topic forward can fill a gap, never displace another business.
// A second digit is a suggestion, never permission to send, replace the
// customer's category or reuse a different menu's numbering.
function revisedChoice(db,matcher,m,clock,resumedAt){
 const digit=clean(m.body);
 if(!/^[1-9]$/u.test(digit)||m.attachment)return null;
 const row=statement(db,"SELECT received,body,auto_sent_at,decision_trace,state,intent FROM messages WHERE phone=? AND received>? AND (received<? OR (received=? AND rowid<?)) ORDER BY received DESC,rowid DESC LIMIT 1")
  .get(m.phone,Math.max(resumedAt||0,m.received-30001),m.received,m.received,m.seq);
 if(!row||row.state!=='sent'||!row.auto_sent_at||row.auto_sent_at>m.received+999||clean(row.body)===digit)return null;
 let meta;try{meta=JSON.parse(row.decision_trace);}catch{return null;}
 if(!meta?.menuChoice||!Array.isArray(meta.offered)||meta.offered[Number(clean(row.body))-1]?.id!==meta.ruleId)return null;
 if(statement(db,'SELECT 1 FROM outgoing WHERE phone=? AND created>=? AND created<=? LIMIT 1').get(m.phone,row.received,m.received))return null;
 const item=meta.offered[Number(digit)-1],rule=item&&matcher.find(item.id);
 if(!rule||!roles.has(rule.intent)||rule.intent!==item.intent||rule.intent===row.intent||
    !matcher.menu(clock).some(r=>r.id===rule.id))return null;
 return {intent:rule.intent,context:'menu_revision',replace:false};
}
function pausedDecision(db,matcher,m,route,clock,resumedAt){
 const revised=revisedChoice(db,matcher,m,clock,resumedAt);
 if(revised)return revised;
 // A model identifier supplied to staff is not necessarily a purchase.
 if(route?.reason?.kind==='product'||route?.reason?.kind==='technical_parameters'){
  const extra=handoffIntent(db,matcher,m,clock,resumedAt);
  if(extra?.context==='model_detail')return {...extra,replace:false};
 }
 const kind=route?.reason?.kind;
 // A linked device may have asked the question before any inbound existed.
 // In that case the normal router only proposes its unsent welcome menu.
 if(kind==='service_offer'||kind==='licensing'||kind==='visit'||kind==='contractor_intro'&&route.reason.recognizedIntent==='Commercial inquiry')return {intent:'Commercial inquiry',context:kind,replace:false};
 if(!route||kind==='fallback'||kind==='directory'&&!route.reason.recognizedIntent||kind==='human_request'){
  if(matcher.decide(m.body,clock).candidates.length)return null;
  const context=handoffIntent(db,matcher,m,clock,resumedAt);
  if(context)return {...context,replace:false};
  if(kind==='human_request')return null;
  // A manufacturer / supply enquiry without an OEM brief is commercial.
  // It does not imply either a private-label order or a sales attachment.
  const t=clean(m.body);
  if(repeatOrder(t)){
   const sale=matcher.quickFor?.('purchase',m.body,clock);
   if(sale?.intent==='Purchase'&&sale.menu!==false)return {intent:'Purchase',context:'repeat_order',replace:false};
  }
  if(origin(t)&&/\b(?:suppl(?:y|ies)|currently sell|cooperation|available for sale)\b/u.test(t)){
   return {intent:'Commercial inquiry',context:'supplier',replace:false};
  }
  return null;
 }
 if(route.plan?.menu||!route.match||route.reason?.recognizedIntent==='Catalog')return null;
 const intent=route.match.intent;
 if(!roles.has(intent)&&!['Local distributor inquiry','Technical parameter inquiry','Commercial inquiry'].includes(intent))return null;
 const replace=['explicit_request','device_fault','local_dealer','project','buying_request'].includes(kind);
 if(!replace&&!['match','product','product_list','technical_parameters','contractor_project','integration'].includes(kind))return null;
 return {intent,replace};
}
// A read-only cue for the newest unanswered turn. This also works for
// older messages originally recorded as unmatched. Never rewrite the trace.
function followupHint(db,getMatcher,c,clock){
 if(!c.paused||c.opted_out||!c.takeover_at||!c.pending_since)return '';
 const since=Math.max(c.pending_since,c.takeover_at-999,(c.automation_resumed_at||0)+1);
 const rows=statement(db,`SELECT rowid seq,phone,received,state,substr(body,1,601) body,
  attachment<>'' media,CASE WHEN json_valid(attachment) THEN json_extract(attachment,'$.kind') END kind,
  CASE WHEN json_valid(decision_trace) THEN json_extract(decision_trace,'$.context') END context
  FROM messages WHERE phone=? AND received>=? AND quiet_ack=0 AND state NOT IN ('history','call_received')
  ORDER BY received DESC,rowid DESC LIMIT 20`).all(c.phone,since);
 let photos=0;
 for(const row of rows){
  if(row.state!=='paused')break;
  if(row.kind==='image'&&!row.body){photos++;continue;}
  if(!row.body||row.media||row.body.length>600||photos&&rows[0].received-row.received>10*minute)break;
  const context=row.context||handoffIntent(db,getMatcher(),row,clock,c.automation_resumed_at)?.context;
  if(context==='menu_revision')return '客户短时间内改选了菜单，请核对第二次选择，不要重复发目录';
  if(context==='model_detail')return '客户补充了型号或规格，请结合前一个问题核对';
  if(context==='brand_confirmation'||context==='media_brand')return '客户确认了贴牌需求，请核对品牌、数量和包装';
  if(context==='media_price')return '客户在询问上一个产品的价格，请核对型号和数量';
  if(context==='media_spec')return '客户在询问上一个产品的参数，请核实具体型号';
  if(context==='project_scope')return '客户补充了工程场景，请核对项目清单、数量和时间安排';
  if(context==='device_status')return '客户补充了设备故障，请结合上文核对设备和连接状态';
  if(context==='translation')return '客户希望用英语了解上文，请用英语回复';
  if(context==='symptom'||context==='status'){
   if(availability.test(clean(row.body)))return '客户尚未联系上对接人，请确认技术人员是否在线';
   if(offline.test(clean(row.body)))return context==='status'?'客户反馈设备离线，请核对连接状态':'客户提到不在线，请先确认指设备还是技术人员';
   return '客户补充了故障信息，请核对处理进度';
  }
  if(context==='equipment')return '客户补充了设备资料，请结合前面的照片核对型号和故障';
  if(context==='quantity')return '客户已回复数量，请结合上一条询问核对需求';
  if(context==='region')return '客户已补充地区，请核对当地对接渠道';
  if(context==='staff_menu')return '客户已回答人工发送的菜单，请按上一条选项跟进';
  if(context==='custom_order'||context==='compatibility')return '客户补充了定制或兼容要求，请核对可行性';
  break;
 }
 return photos?'客户补充了 '+photos+' 张图片，请结合上文查看':'';
}
module.exports={handoffIntent,continuation,pausedDecision,followupHint,shortContext};
