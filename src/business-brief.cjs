'use strict';
// A service policy in a sales brief and a request for help with a device
// are separate signals. Do not infer a fault just from "technical support".
const norm=s=>String(s||'').normalize('NFKC').replace(/[\u200b-\u200d]/gu,'').replace(/[’‘]/gu,"'").toLowerCase().trim();
const device=/\b(?:camera[s]?|recorder|[ndx]vr|device|cctv|cámaras?|câmeras?|caméras?|kamera|appareil|dispositivo|perangkat|peranti)\b|摄像|录像机|设备|监控|كاميرا|جهاز|ক্যামেরা|ডিভিআর|क्यामेरा|रेकर्डर/u;
const broken=/\b(?:not working|stopped working|does(?:n't| not) work|won't connect|cannot connect|can't connect|is (?:still )?(?:offline|broken)|no funciona|no se conecta|não funciona|não conecta|ne fonctionne (?:pas|plus)|ne se connecte (?:pas|plus)|(?:tidak|tak) (?:berfungsi|bisa terhubung|dapat disambungkan)|rusak|rosak|không (?:hoạt động|kết nối được))(?=$|[^\p{L}])|坏了|无法连接|不能用了|无法使用|已离线|لا تعمل|لا يعمل|لا تتصل|কাজ করছে না|কানেক্ট হচ্ছে না|चलेको छैन|काम गर्दैन|काम गरिरहेको छैन/u;
const hypothetical=/\b(?:if|in case|should a|what if|si|se|jika|kalau|nếu)\b|如果|假如|إذا|যদি|यदि/u;
const denied=/\b(?:do not|don't|not|never|no longer)\s+(?:(?:want|wish|intend|looking)\s+to\s+|interested\s+(?:in|to)\s+|looking\s+for\s+)?(?:become|becoming|be|work as|apply as|apply for|applying for|take|taking|obtain|obtaining|seek|seeking)?\s*(?:(?:an?|your|authorized|authorised|official|exclusive|local|regional|national|formal)\s+){0,6}(?:distributors?|dealers?|resellers?|dealership|distributorship|distribution rights|distribution partnership)\b|不(?:想|打算|愿意|考虑|是|要)(?:成为|做|当|申请)?(?:贵司|你们的)?(?:代理商|经销商)|\b(?:no (?:queremos|quiero)|não (?:quero|queremos)|ne (?:veux|voulons) pas|tidak (?:ingin|mau)|tak mahu|không muốn) (?:ser|devenir|menjadi|trở thành) (?:distribui\p{L}*|distributeur|distributor|pengedar|đại lý)|لا (?:أريد|نريد) أن (?:أصبح|نصبح) موزع|হতে চাই না|बन्न चाहन्न/u;
const policy=/\b(?:(?:warranty|after[- ]sales|technical support|customer support|service|training) (?:polic(?:y|ies)|terms|arrangements|conditions|period|coverage|options)|(?:policy|terms|arrangements) (?:on|for|of) (?:technical support|warranty)|(?:política|condiciones|condições) de (?:soporte|suporte|garantía|garantia)|(?:politique|conditions) (?:d'|de )(?:assistance|garantie)|dasar sokongan|kebijakan dukungan|chính sách hỗ trợ)|(?:售后|技术支持|质保|保修)(?:服务)?(?:政策|条款|安排|条件|期限)|سياسة (?:الضمان|الدعم)|সহায়তা নীতি|সহায়তা নীতি|सहायता नीति/u;
const trade=/\b(?:distribut(?:or|ion)|dealer|reseller|wholesale|partner(?:ship)?) (?:application|program|rights|opportunit(?:y|ies)|prices?|pricing|requirements?|price list|terms|conditions|agreements?|criteria)|(?:经销|代理|合作)(?:条款|条件|申请|政策|价格)|(?:conditions de distribution|condiciones de distribución|condições de distribuição|syarat pengedar|syarat distributor|điều kiện đại lý)|شروط التوزيع|ডিলারশিপের শর্ত|डिलरका सर्त/u;
const orders=/\b(?:bulk (?:purchase|order)|(?:buy|order|purchase|need|comprar|acheter|membeli|beli|mua)\s+[1-9]\d{0,5}\s+(?:(?:ip|cctv|security|solar|wifi|outdoor) ){0,3}(?:cameras?|cámaras?|câmeras?|caméras?|kamera)|wholesale quotation)|(?:采购|订购|购买)(?:一批|[1-9]\d{0,5}\s*[台套个])|(?:شراء|طلب) [1-9]\d{0,5} كاميرا|[\d০-৯]+টি ক্যামেরা কিন|[\d०-९]+ (?:वटा )?क्यामेरा किन्न/u;
const commercial=/\b(?:oem|odm|distributor|resellers?|dealer|partnership|partner|wholesale|purchas\w*|quotations?|bulk|prices?|pricing|moq|devenir|distribu\p{L}+|pengedar|beli|mua|đại lý)\b|采购|价格|询价|代理|经销|批发|贴牌|موزع|شراء|ডিলার|পরিবেশক|डिलर|वितरक/u;
const contact=/\b(?:support|warranty|after.sales|service|repair|soporte|suporte|garant\p{L}+|assistance|sokongan|dukungan|hỗ trợ)\b|售后|报修|技术支持|质保|保修|الدعم|الضمان|সহায়তা|সাপোর্ট|सहायता/u;
const wants=/\b(?:please|request|need|want|interested|becom(?:e|ing)|apply|intend|seek\w*|would like|require|wish|could you|can you|quiero|queremos|quisiera|preciso|gostaria|souhait\w*|voudrais|ingin|mahu|mau|muốn)\b|希望|请|想|申请|需要|أريد|نرغب|نريد|চাই|চাচ্ছি|चाहन्छ/u;
function clauses(t){return t.split(/[\r\n।。！？!?؛;]+|\.\s+/u).map(s=>s.trim()).filter(Boolean);}
function reportedFault(t){
 if(!device.test(t)||!broken.test(t))return false;
 return clauses(t).some(x=>device.test(x)&&broken.test(x)&&!hypothetical.test(x)&&
   !/\b(?:no longer offline|not broken|not an issue|resolved|fixed|replacement policy|if it fails)\b|已解决|修好了/u.test(x));
}
function scope(s){
 const t=norm(s);
 return {denied:denied.test(t),fault:reportedFault(t),sales:orders.test(t)&&policy.test(t)&&!denied.test(t)&&!/\b(?:not|never|no longer|don't) (?:buy|order|purchase)|不想买|不采购/u.test(t)};
}
function policyBrief(s){
 const t=norm(s);
 return policy.test(t)&&commercial.test(t)&&!reportedFault(t);
}
// Extract the purpose and consequential exceptions before applying any
// length cap. The caller supplies redacted text for all semantic requests.
function focusText(clean){
 const a=Array.from(clean);
 if(a.length<=1800)return clean;
 const ranked=clauses(clean).map((text,i)=>{
  const s=norm(text),goal=commercial.test(s),request=wants.test(s);
  const weight=reportedFault(s)||denied.test(s)?7:goal&&request?6:trade.test(s)||orders.test(s)?5:policy.test(s)?4:request?2:goal?1:0;
  return {text,i,weight};
 }).filter(x=>x.weight).sort((a,b)=>b.weight-a.weight||a.i-b.i);
 const mid=[],head=a.slice(0,410).join(''),tail=a.slice(-460).join('');
 for(const {text,i} of ranked){
  if(mid.length===4)break;
  const points=Array.from(text);
  const k=text.search(/(?:becom(?:e|ing)|distribut|dealer|partner|purchase|support|warranty|quote|代理|经销|报修|采购|موزع|ডিলার|डिलर|pengedar|đại lý)/iu);
  const start=Math.max(0,Array.from(text.slice(0,Math.max(0,k))).length-65);
  const part=points.slice(start,start+220).join('');
  if(!head.includes(part)&&!tail.includes(part))mid.push({i,part});
 }
 if(!mid.length)return a.slice(0,1200).join('')+'\n…\n'+a.slice(-597).join('');
 const focus=mid.sort((a,b)=>a.i-b.i).map(x=>x.part).join('\n');
 return a.slice(0,1800-Array.from(focus).length-606).join('')+'\n…\n'+focus+'\n…\n'+a.slice(-600).join('');
}
function businessClause(s){const t=norm(s);return trade.test(t)||orders.test(t)||wants.test(t)&&commercial.test(t)||reportedFault(t);}
function detailed(s){
 const t=norm(s);
 return trade.test(t)&&wants.test(t)||policy.test(t)&&orders.test(t);
}
module.exports={scope,policyBrief,focusText,businessClause,detailed,reportedFault,denied,commercial,contact,policy,trade,norm,clauses};
