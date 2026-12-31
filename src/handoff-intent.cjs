'use strict';
const {statement}=require('./sql.cjs');
const {isCountryName}=require('./customer-attribution.cjs');
const {faultReport,mentionsEquipment}=require('./intent-evidence.cjs');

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
const origin=t=>t.length<=600&&/\b(?:camera|recorder|[dnx]vr)s?\b/u.test(t)&&
 /\b(?:is (?:this|the) (?:product|camera) manufactured by|(?:do you|your company) (?:actually )?manufactures? (?:or (?:supply|supplies) )?(?:this|these|such))\b/u.test(t)&&
 !/\b(?:not|no|cannot|can't|broken|problem|failure|refund|replacement)\b/u.test(t);

function continuation(body,{prior,staff,received}){
 const t=clean(body);
 if(!t||t.length>600)return null;
 const result=(intent,context)=>({intent,context});
 // A delayed answer can still follow a specific quantity question overnight.
 // An unconfirmed send, an intervening customer turn or a new topic ends it.
 const previous=prior[0],lastStaff=staff&&(!previous||staff.created>=previous.received);
 if(lastStaff){
  if(!['sent','device_sent'].includes(staff.state)||staff.created>=received||staff.created<=received-1440*minute||staff.created===previous?.received)return null;
  const prompt=clean(staff.body);
  if(amountPrompt.test(prompt)&&quantity.test(t)&&(!previous||!['Support','Technical support'].includes(previous.intent)))return result('Purchase','quantity');
  if(received-staff.created<30*minute&&equipmentPrompt.test(prompt)&&offline.test(t))return result('Support','status');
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
  if(age<120*minute&&p.intent==='OEM/ODM'&&origin(t))return result('OEM/ODM','origin');
  if(age>=30*minute)break;
  if(p.intent==='Support'||p.intent==='Technical support'){
   if(help.test(t)||offline.test(t)||faultReport(t,true))return result('Support','symptom');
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
function handoffIntent(db,matcher,m,clock,resumedAt=0){
 if(!m.body||m.body.length>600||m.received<=resumedAt)return null;
 const start=Math.max(resumedAt,m.received-1440*minute);
 const prior=statement(db,`SELECT received,state,intent,substr(body,1,601) body,attachment<>'' media,
   CASE WHEN json_valid(decision_trace) THEN json_extract(decision_trace,'$.kind') END kind
   FROM messages WHERE phone=? AND received>? AND received<=? AND (received<? OR rowid<?)
   ORDER BY received DESC,rowid DESC LIMIT ?`).all(m.phone,start,m.received,m.received,m.seq,
    deviceNote.test(clean(m.body))?20:8);
 const staff=statement(db,`SELECT created,state,substr(body,1,201) body FROM outgoing
   WHERE phone=? AND created>? AND created<=? ORDER BY created DESC,rowid DESC LIMIT 1`).get(m.phone,start,m.received);
 const found=continuation(m.body,{prior,staff,received:m.received});
 if(!found)return null;
 const role=roles.get(found.intent);
 if(role){
  const rule=matcher.quickFor(role,m.body,clock)||matcher.semanticFor(role,m.body,clock);
  if(!rule||rule.intent!==found.intent||rule.menu===false)return null;
 }
 return found;
}
// Only a fresh, concrete request can replace a previously automatic category.
// Carrying a topic forward can fill a gap, never displace another business.
function pausedDecision(db,matcher,m,route,clock,resumedAt){
 const kind=route?.reason?.kind;
 // A linked device may have asked the question before any inbound existed.
 // In that case the normal router only proposes its unsent welcome menu.
 if(!route||kind==='fallback'||kind==='directory'&&!route.reason.recognizedIntent){
  if(matcher.decide(m.body,clock).candidates.length)return null;
  const context=handoffIntent(db,matcher,m,clock,resumedAt);
  if(context)return {...context,replace:false};
  // A manufacturer / supply enquiry without an OEM brief is commercial.
  // It does not imply either a private-label order or a sales attachment.
  const t=clean(m.body);
  if(origin(t)&&/\b(?:suppl(?:y|ies)|currently sell|cooperation|available for sale)\b/u.test(t)){
   return {intent:'Commercial inquiry',context:'supplier',replace:false};
  }
  return null;
 }
 if(route.plan?.menu||!route.match||route.reason?.recognizedIntent==='Catalog')return null;
 const intent=route.match.intent;
 if(!roles.has(intent)&&!['Local distributor inquiry','Technical parameter inquiry','Commercial inquiry'].includes(intent))return null;
 const replace=['explicit_request','device_fault','local_dealer','project','buying_request'].includes(kind);
 if(!replace&&!['match','product','product_list','technical_parameters','contractor_project'].includes(kind))return null;
 return {intent,replace};
}
module.exports={handoffIntent,continuation,pausedDecision};
