'use strict';
const {createHash}=require('node:crypto');
const {localized,localStep,choiceValue,localDigits}=require('./localization.cjs');
const validMedia=v=>typeof v==='string'&&(!v||/^[0-9a-f-]{36}$/.test(v));
const normalize=s=>localDigits(String(s??'').normalize('NFKC')).trim().toLowerCase();
// Only stable customer identity fields are eligible. Delivery destinations,
// products, quantities and support issues always belong to the current request.
function reusableKey(step){
 if(step?.type!=='text'||step.mediaId)return '';
 const field=normalize(step.field);
 if(/^(?:company|company name|公司|公司名称)$/u.test(field))return 'company';
 if(/^(?:country|country or region|国家|国家或地区)$/u.test(field))return 'country';
 return '';
}
const KNOWN_TTL=30*86400000;
function knownValue(value){
 const text=typeof value==='string'?value.trim():'';
 return text.length>0&&text.length<=160&&!/[\r\n]/.test(text)&&/\p{L}/u.test(text)?text:'';
}
function readKnown(raw,clock){
 let source;try{source=typeof raw==='string'?JSON.parse(raw):raw;}catch{return {};}
 const out={};
 for(const key of ['company','country']){
  const entry=source?.[key],value=knownValue(entry?.value);
  if(value&&Number.isSafeInteger(entry.at)&&entry.at<=clock&&clock-entry.at<KNOWN_TTL)out[key]={value,at:entry.at};
 }
 return out;
}
function rememberKnown(rule,plan,raw,clock){
 const known=readKnown(raw,clock),reused=new Set(plan.reusedKnown||plan.state?.reusedKnown||[]);
 if(!plan.done)return known;
 for(const field of plan.fields||[]){
  const step=rule.steps?.find(s=>s.field===field.field),key=reusableKey(step),value=knownValue(field.value);
  if(key&&step.reuseKnown===true&&!reused.has(field.field)&&value)known[key]={value,at:clock};
 }
 return known;
}
function validateFlow(rule){
  const steps=rule.steps??[];
  if(!Array.isArray(steps)||steps.length>20)throw Error('问答步骤无效');
  const keys=new Set();
  const cleaned=steps.map(s=>{
    if(!s||typeof s.field!=='string'||!s.field.trim()||s.field.length>60||keys.has(s.field.trim())||typeof s.question!=='string'||!s.question.trim()||s.question.length>2000||!['text','number','choice'].includes(s.type))throw Error('问答步骤无效');
    const choices=s.choices??[];
    if(!Array.isArray(choices)||choices.length>20||choices.some(c=>typeof c!=='string'||!c.trim()||c.length>120)||new Set(choices.map(normalize)).size!==choices.length|| (s.type==='choice'&&choices.length<2))throw Error('选项无效');
    const branches=s.branches??[];
    if(!Array.isArray(branches)||branches.length>20||branches.some(b=>!b||typeof b.answer!=='string'||typeof b.target!=='string'||!choices.some(c=>normalize(c)===normalize(b.answer)))||new Set(branches.map(b=>normalize(b.answer))).size!==branches.length||(branches.length&&s.type!=='choice'))throw Error('条件分支无效');
    const mediaId=s.mediaId??'';if(!validMedia(mediaId)||(mediaId&&s.question.length+choices.join('\n').length+choices.length*5>1024))throw Error('问答附件无效或说明过长');
    const reuseKnown=s.reuseKnown===true;
    if(reuseKnown&&!reusableKey({...s,mediaId}))throw Error('仅无附件的公司名称或所在国家文本步骤可以复用客户资料');
    keys.add(s.field.trim());
    return {field:s.field.trim(),question:s.question.trim(),type:s.type,mediaId,choices:s.type==='choice'?choices.map(c=>c.trim()):[],branches:branches.map(b=>({answer:b.answer.trim(),target:b.target.trim()})),...(reuseKnown?{reuseKnown:true}:{})};
  });
  for(const [i,s] of cleaned.entries())for(const b of s.branches)if(b.target!=='@end'&&cleaned.findIndex(x=>x.field===b.target)<=i)throw Error('分支只能跳转到后续步骤或结束');
  const completion=rule.completion??'';
  if(typeof completion!=='string'||completion.length>2000)throw Error('结束话术无效');
  const completionMediaId=rule.completionMediaId??'';if(!validMedia(completionMediaId)||(completionMediaId&&completion.length>1024))throw Error('结束附件无效');
  const level=rule.level??'normal';
  if(!['normal','medium','high'].includes(level))throw Error('意向级别无效');
  return {steps:cleaned,completion:completion.trim(),completionMediaId,handoff:rule.handoff===true,level};
}
function fingerprint(rule){return createHash('sha256').update(JSON.stringify([rule.id,rule.intent,rule.reply,rule.steps,rule.completion,rule.completionMediaId,rule.mediaId,rule.handoff,rule.level,...(rule.locales?[rule.locales]:[])])).digest('hex');}
function question(step){
  return step.question+(step.type==='choice'?'\n'+step.choices.map((c,i)=>(i+1)+'. '+c).join('\n'):'');
}
// Accept a single explicit count after a narrowly recognized CCTV
// product/specification. Never scan arbitrary prose for numbers.
const quantityOnly=/^(?:(?:qty|quantity|数量)\s*[:：=]?\s*)?(\d{1,12}|\d{1,3}(?:,\d{3}){1,3})\s*(?:pcs?\.?|pieces?|nos?\.?|units?|sets?|台|个|件|套|只|টি|টা|পিস|वटा|थान|युनिट|وحدات?|قطعة)?$/u;
const productQuantity=/^(.+?)\s+(\d{1,12}|\d{1,3}(?:,\d{3}){1,3})\s*(?:pcs?\.?|pieces?|nos?\.?|units?|sets?|台|个|件|套|只|টি|টা|পিস|वटा|थान|युनिट|وحدات?|قطعة)$/iu;
// Product vocabulary from Jovision Product Manual 20260916, pp. 15–48 (printed).
// Keep specifications distinct from devices; generic terms alone do not establish intent.
const productToken=/^(?:\d{1,3}(?:mp|ch|channels?|兆像素)|\d{1,3}(?:tb|gb|w|ah|v)|\d{1,2}(?:k|inch)|(?:4g|5g|wi-fi|wifi|poe|ip|ipc|ptz|cctv|aov|nvr|dvr|xvr|camera|cameras|cam|bullet|dome|turret|solar|wireless|outdoor|indoor|hd|analog|smart|home|ai|full-color|full-colour|starlight|dual|light|lens|multi-lens|motorized|zoom|thermal|laser|long|range|lpr|anpr|license|plate|recognition|fire|detection|ocr|meter|panel|panels|monitoring|people|visitor|flow|counting|statistics|led|lcd|video|wall|decoder|decoders|monitor|monitors|switch|switches|vms|server|servers|storage|hard|disk|drive|hdd|bracket|brackets|battery|batteries|solar-panel|colornext|pro|oculinext|greennext|agisense|jovision|摄像机|摄像头|球机|枪机|录像机|交换机|解码器|监视器|热成像|车牌识别|太阳能摄像头|硬盘|支架|太阳能板)|[a-z]{2,12}-[a-z0-9][a-z0-9-]{0,39}|jvs-[a-z0-9-]+&[a-z0-9]+)$/iu;
const concreteDevice=/^(?:nvr|dvr|xvr|cctv|ipc|cameras?|cam|bullet|dome|turret|decoders?|hdd|摄像机|摄像头|球机|枪机|录像机|交换机|解码器|监视器|太阳能摄像头|硬盘|支架|太阳能板)$/iu;
const concretePhrase=/(?:\b(?:poe|ai poe) switch(?:es)?\b|\b(?:led|lcd|cctv|video wall) monitors?\b|\bvms servers?\b|\bstorage servers?\b|\bvideo wall\b|\bhard (?:disk|drive)\b|\bsolar panels?\b|\b(?:camera|cctv) brackets?\b|\b(?:colornext|oculinext|greennext)\b)/iu;
function concreteProduct(text,tokens){
 return concretePhrase.test(text)||tokens.some(t=>concreteDevice.test(t)||/^[a-z]{2,12}-[a-z0-9-]*\d[a-z0-9&-]*$/iu.test(t));
}
function positiveQuantity(raw){
 const n=Number(String(raw).replace(/,/g,''));
 return Number.isSafeInteger(n)&&n>0?String(n):null;
}
function splitProductQuantity(body){
 const input=localDigits(String(body).normalize('NFKC')).trim();
 if(!input||input.length>200||/[\r\n]/.test(input))return null;
 const m=input.match(productQuantity);if(!m)return null;
 const product=m[1].trim();
 // Merge "5 MP" and "16 CH" for validation only; preserve original spelling.
 const tokens=product.replace(/(\d{1,3})\s+(mp|ch|channels?|兆像素)(?=\s|$)/giu,'$1$2').split(/\s+/);
 if(tokens.length>8||!tokens.every(t=>productToken.test(t)))return null;
 const quantity=positiveQuantity(m[2]);
 return quantity?{product,quantity}:null;
}
const namedProductField=s=>['text','choice'].includes(s?.type)&&/^(?:product|product name|product model|model|specification|specifications|产品|产品名称|产品型号|型号|规格)$/u.test(normalize(s.field));
const productField=s=>s?.type==='text'&&namedProductField(s);
const countryField=s=>s?.type==='text'&&/^(?:country|country or region|destination country|国家|国家或地区|目的国)$/u.test(normalize(s.field));
const productKey=s=>normalize(s).replace(/(\d{1,3})\s+(mp|ch|channels?|兆像素)(?=\s|$)/giu,'$1$2').replace(/\s+/g,' ');
const quantityField=s=>s?.type==='number'&&/^(?:qty|quantity|purchase quantity|order quantity|数量|采购数量|订购数量)$/u.test(normalize(s.field));
const invalidCopy={bn:'অনুগ্রহ করে একটি সঠিক উত্তর দিন।',ne:'कृपया मान्य उत्तर दिनुहोस्।',ms:'Sila berikan jawapan yang sah.',id:'Silakan berikan jawaban yang valid.',vi:'Vui lòng cung cấp câu trả lời hợp lệ.',en:'Please provide a valid answer.',zh:'请提供有效的答案。',es:'Por favor, proporcione una respuesta válida.',fr:'Veuillez fournir une réponse valide.',pt:'Por favor, forneça uma resposta válida.',ar:'يرجى تقديم إجابة صالحة.'};
function answer(step,body){
  const v=String(body).trim();
  if(!v||v.length>2000)return null;
  if(step.type==='number'){
    const n=normalize(v).match(quantityOnly);
    if(n)return positiveQuantity(n[1]);
    return quantityField(step)?splitProductQuantity(v)?.quantity??null:null;
  }
  if(step.type==='choice'){
    const n=normalize(v);if(/^\d{1,2}$/.test(n)&&step.choices[Number(n)-1])return step.choices[Number(n)-1];
    return step.choices.find(c=>normalize(c)===normalize(v))??null;
  }
  return v;
}
function start(rule,clock,account,lang){
  if(!rule?.steps?.length)return {reply:localized(rule,lang,'reply')||(rule?.completionMediaId?localized(rule,lang,'completion'):''),mediaId:rule?.mediaId||rule?.completionMediaId||'',state:null,fields:[],done:true,handoff:!!rule?.handoff};
  return {reply:[localized(rule,lang,'reply'),question(localStep(rule,rule.steps[0],lang))].filter(Boolean).join('\n\n'),mediaId:rule.mediaId||rule.steps[0].mediaId||'',state:{ruleId:rule.id,signature:fingerprint(rule),index:0,fields:[],expires:clock+30*60000,account,...(lang?{lang}:{})},fields:[],done:false,handoff:false};
}
function advance(rule,state,body,clock){
  if(!rule||rule.enabled===false||!rule.steps?.[state.index]||state.signature!==fingerprint(rule)||clock>=state.expires)return null;
  const step=rule.steps[state.index],nextStep=rule.steps[state.index+1];
  const pair=productField(step)&&quantityField(nextStep)?splitProductQuantity(body):null;
  const combined=pair&&!nextStep.mediaId?pair:null;
  const quantityPair=quantityField(step)?splitProductQuantity(body):null;
  const previous=quantityPair?[...state.fields].reverse().find(f=>rule.steps.some(s=>namedProductField(s)&&s.field===f.field)):null;
  // A different named product must not silently overwrite the quantity of the selected product.
  const conflict=previous&&productKey(previous.value)!==productKey(quantityPair.product);
  const value=conflict?null:pair?pair.product:step.type==='choice'?choiceValue(rule,step,body,state.lang,state.previousLang):answer(step,body);
  if(value===null)return {reply:(invalidCopy[state.lang]||invalidCopy.en)+'\n'+question(localStep(rule,step,state.lang)),state:{...state,expires:clock+30*60000},fields:state.fields,done:false,handoff:false,invalid:true};
  const fields=[...state.fields,{field:step.field,value}];
  if(combined)fields.push({field:nextStep.field,value:combined.quantity});
  const target=step.branches?.find(b=>normalize(b.answer)===normalize(value))?.target;
  const index=target==='@end'?rule.steps.length:target?rule.steps.findIndex(x=>x.field===target):state.index+(combined?2:1);
  if(index<=state.index)return null;
  if(index===rule.steps.length)return {reply:localized(rule,state.lang,'completion'),mediaId:rule.completionMediaId||'',state:null,fields,done:true,handoff:!!rule.handoff,...(state.reusedKnown?.length?{reusedKnown:state.reusedKnown}:{})};
  return {reply:question(localStep(rule,rule.steps[index],state.lang)),mediaId:rule.steps[index].mediaId||'',state:{...state,index,fields,expires:clock+30*60000},fields,done:false,handoff:false};
}
// Strip only a small set of explicit request wrappers, never arbitrary
// words or negations. The caller must independently match an intent rule.
function requestProductText(message){
 const text=String(message??'').normalize('NFKC').trim().replace(/[?!。！？]+$/u,'').trim();
 if(!text||text.length>240||/[\r\n]/.test(text))return null;
 const prefix=/^(?:(?:please\s+)?(?:price|quote|quotation|pricing|how much)\s+(?:(?:for|of)\s+)?|(?:please\s+)?(?:quote|buy|purchase|order)\s+|i\s+(?:need|want|would like)(?:\s+to\s+buy)?\s+|(?:请)?(?:报价|询价|采购|购买)\s*[:：]?\s*)/iu;
 const suffix=/\s+(?:price|quote|quotation)(?:\s+please)?$/iu;
 const stripped=text.replace(prefix,'').replace(suffix,'').trim();
 return {text:stripped,wrapped:stripped!==text};
}
function purchaseAnswer(message){
 const request=requestProductText(message);
 return request?splitProductQuantity(request.text):null;
}
// A specification alone (4MP, 16CH, 4G) is not a complete product.
// Require a concrete device category or a structured model containing digits.
function explicitProduct(message,allowBare=false){
 const request=requestProductText(message);
 if(!request||!request.text||!allowBare&&!request.wrapped)return null;
 const tokens=request.text.replace(/(\d{1,3})\s+(mp|ch|channels?|兆像素)(?=\s|$)/giu,'$1$2').split(/\s+/);
 if(tokens.length>8||!tokens.every(t=>productToken.test(t)))return null;
 if(!concreteProduct(request.text,tokens))return null;
 return request.text;
}
// Recognize only explicit product/count expressions and an optional
// separately labelled destination; do not infer country from a phone number.
function purchaseDetails(message){
 const input=String(message??'').normalize('NFKC').trim();
 if(!input||input.length>300)return null;
 const parts=input.split(/[\r\n;；]+/u).map(s=>s.trim()).filter(Boolean);
 if(!parts.length||parts.length>4)return null;
 let country='';
 const last=parts.at(-1).match(/^(?:country|destination country|国家|目的国)\s*[:：]\s*([\p{L}][\p{L}\p{M} .’'-]{1,59})$/iu);
 if(last){country=last[1].trim();parts.pop();}
 let pair=purchaseAnswer(parts.join(' '));
 // Separate count messages are unambiguous only after a concrete product
 // and an independently matched request. Never parse numbers in arbitrary prose.
 if(!pair&&parts.length>=2){
  const count=normalize(parts.at(-1)).match(quantityOnly);
  const product=count?explicitProduct(parts.slice(0,-1).join(' ')):null;
  const quantity=count?positiveQuantity(count[1]):null;
  if(product&&quantity)pair={product,quantity};
 }
 return pair?{...pair,country}:null;
}
// Parse an explicit itemized list without guessing the quantities in prose.
function purchaseList(message){
 const input=String(message??'').normalize('NFKC').trim();if(!input||input.length>1800)return null;
 const lines=input.split(/[\r\n;；]+/u).map(x=>x.trim()).filter(Boolean);
 if(lines.length<2||lines.length>13)return null;
 let country='';
 const destination=lines.at(-1).match(/^(?:country|destination country|国家|目的国)\s*[:：]\s*([\p{L}][\p{L}\p{M} .’'-]{1,59})$/iu);
 if(destination){country=destination[1];lines.pop();}
 if(lines.length<2||lines.length>12)return null;
 const items=[];
 for(const line of lines){
  const text=line.replace(/^(?:[-•]\s+|\d{1,2}[.)]\s+)/u,'');
  const pair=purchaseAnswer(text);
  if(!pair||!explicitProduct(pair.product,true))return null;
  items.push(pair);
 }
 const quantity=items.reduce((n,x)=>n+Number(x.quantity),0);
 if(!Number.isSafeInteger(quantity))return null;
 return {items,quantity:String(quantity),country};
}
function startPurchaseList(rule,clock,account,details,lang){
 const steps=rule?.steps||[];
 if(!details||!rule?.handoff||!canPrefillPurchase(rule)||steps.length<2||steps.length>3||steps.length===3&&!countryField(steps[2])||steps.some(s=>s.mediaId||s.branches?.length||s.type==='choice'))return null;
 const initial=start(rule,clock,account,lang);
 const fields=[{field:steps[0].field,value:details.items.map(x=>x.product+' × '+x.quantity).join('\n')},{field:steps[1].field,value:details.quantity}];
 let plan;
 if(steps.length===3){
  const state={...initial.state,index:2,fields};
  plan=details.country?advance(rule,state,details.country,clock):{reply:question(localStep(rule,steps[2],lang)),mediaId:'',state,fields,done:false,handoff:false};
 }else plan={reply:localized(rule,lang,'completion'),mediaId:rule.completionMediaId||'',state:null,fields,done:true,handoff:true};
 if(!plan||plan.invalid)return null;
 const reply=[localized(rule,lang,'reply'),plan.reply].filter(Boolean).join('\n\n');
 if(reply.length>(plan.mediaId?1024:4096))return null;
 return {...plan,reply};
}
function purchasePrefill(message){
 const pair=purchaseDetails(message);
 if(pair)return pair;
 const product=explicitProduct(String(message??'').normalize('NFKC').trim().split(/[\r\n;；]+/u).map(s=>s.trim()).filter(Boolean).join(' '),true);
 return product?{product,quantity:'',country:''}:null;
}
const prefillCount=details=>details?.quantity?(details.country?3:2):details?.product?1:0;
function canPrefillPurchase(rule){
 const [product,quantity]=rule?.steps||[];
 return !!(productField(product)&&quantityField(quantity)&&!rule.mediaId&&!product.mediaId&&!quantity.mediaId);
}
// Never skip an administrator-configured attachment or a choice step.
function startFromMessage(rule,clock,account,message,lang){
 const initial=start(rule,clock,account,lang);
 if(!initial.state||!canPrefillPurchase(rule))return initial;
 const pair=purchasePrefill(message);if(!pair)return initial;
 let plan=advance(rule,initial.state,pair.quantity?pair.product+' '+pair.quantity+' pcs':pair.product,clock);
 if(!plan||plan.invalid||plan.fields.length!==(pair.quantity?2:1))return initial;
 if(pair.country&&plan.state&&countryField(rule.steps[plan.state.index])&&!rule.steps[plan.state.index].mediaId){
  const next=advance(rule,plan.state,pair.country,clock);
  if(next&&!next.invalid&&next.fields.length===3)plan=next;
 }
 const reply=[localized(rule,lang,'reply'),plan.reply].filter(Boolean).join('\n\n');
 // A combined completion may be longer than a single media caption.
 if(reply.length>(plan.mediaId?1024:4096))return initial;
 return {...plan,reply};
}
// Skip only adjacent explicitly enabled identity steps, after a real
// intent match or continuation. Preserve any opening greeting and attachment.
function reuseKnown(rule,plan,raw,clock,message='',phoneCountry=''){
 if(!plan?.state||plan.menu)return plan;
 // Keep the suppression for the whole request, not only the message
 // containing a new identity statement.
 if(plan.state.noReuseKnown||/(?:company|country|公司|国家|目的国)\s*[:：=]/iu.test(String(message)))return {...plan,state:{...plan.state,noReuseKnown:true}};
 if(plan.invalid||plan.mediaId)return plan;
 const known=readKnown(raw,clock),initial=plan;
 const initialQuestion=question(localStep(rule,rule.steps[plan.state.index],plan.state.lang));
 if(!plan.reply.endsWith(initialQuestion))return plan;
 const prefix=plan.reply.slice(0,plan.reply.length-initialQuestion.length);
 while(plan.state&&!plan.mediaId){
  const step=rule.steps[plan.state.index],key=reusableKey(step),fromPhone=key==='country'&&phoneCountry,value=(step.reuseKnown===true?known[key]?.value:'')||fromPhone;
  if(!key||!value)break;
  const reusedKnown=[...(plan.state.reusedKnown||[]),step.field];
  const next=advance(rule,{...plan.state,reusedKnown},value,clock);
  if(!next||next.invalid)break;
  plan=next;
 }
 if(plan===initial)return initial;
 const reply=prefix+plan.reply;
 if(reply.length>(plan.mediaId?1024:4096))return initial;
 return {...plan,reply:reply.trimEnd()};
}
module.exports={purchaseList,startPurchaseList,explicitProduct,validateFlow,start,advance,startFromMessage,splitProductQuantity,purchaseDetails,purchasePrefill,prefillCount,canPrefillPurchase,reusableKey,readKnown,rememberKnown,reuseKnown};
