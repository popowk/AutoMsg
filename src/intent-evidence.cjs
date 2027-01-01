'use strict';
// Text-only evidence for the current turn. Never treat a customer category,
// a reply from staff, or the content of a training label as a request.
const clean=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[’]/gu,"'").replace(/[\u200b-\u200d]/gu,'').replace(/\s+/gu,' ').trim().replace(/ ([.!?]+)$/u,'$1');
// Standalone chat spellings only. Keep model numbers and full requests intact.
const isHelloVariant=s=>/^(?:helo|hlw|hlo)[.!?。！？\s]*$/u.test(clean(s));
const device=/\b(?:cameras?|cctv|[dnx]vrs?|recorders?|ipcs?|cloudsee|jvs-[a-z0-9-]+)\b|摄像[机头]|录像机|监控设备|ক্যামেরা|ডিভিআর|এনভিআর|क्यामेरा|كاميرا|kamera\b/iu;
const owned=/\b(?:my|our|(?:i|we) (?:have|use)|using|installed|bought|purchased|already)\b|我的|我家|在用|已安装|আমার|আমাদের|ব্যবহার|কিনেছি|मेरो|saya\b/iu;
const negative=/\b(?:don't|do not|not (?:interested|looking|wanting|buying|need|want)|no need|no longer|never)\b|不需要|不想|不要|无需|চাই না/u;
const commercial=/\b(?:buy|purchase|order|prices?|pricing|rfq|quot(?:e|ation)|how much|dealer|distributor|oem|odm)\b|购买|采购|价格|多少钱|报价|代理|贴牌|দাম|মূল্য|কিনতে/u;
const human=/\b(?:(?:talk|speak|chat) (?:to|with)|(?:connect|put|transfer|refer) (?:me|us) (?:through )?(?:to|with)|(?:need|want|would like) to (?:contact|call|reach)) (?:(?:a|an|your|the|real|live|regional|local) ){0,3}(?:agent|human|person|representative|sales(?:person| (?:manager|team|rep|representative|executive))?|someone)(?! (?:about|for) (?:a |an )?(?:job|vacancy))\b|^(?:please )?(?:(?:call|contact) (?:me|us)(?: back)?|human (?:agent|assistance)|live agent)(?: please)?[.!?]*$|(?:转接?|联系|找)(?:一下)?(?:人工客服|人工服务|销售经理)|(?:সেলস|ম্যানেজার|প্রতিনিধি).{0,20}কথা বলতে চাই/u;

// A capability in a questionnaire is not necessarily the buying purpose.
// Give precedence to a concrete action, never to a mention in a feature list.
function briefRole(message){
 const t=clean(message);
 if(t.length>3200||t.length<28||negative.test(t)||/\b(?:not(?! (?:yet )?(?:familiar|well known)\b)|never|broken|forgot|locked|repair|failed|fault|malfunction|cannot connect|password|job|vacancy)\b/u.test(t))return '';
 if(/\b(?:looking for|seeking|need) (?:an? )?(?:reliable )?(?:manufacturing|production) partner\b/u.test(t)&&
    /\b(?:launch|develop|produce|build) (?:\w+ ){0,6}(?:cameras?|cctv|recorders?)\b.{0,65}\bunder (?:our|the|my) (?:[\w-]+ ){0,3}brand\b/u.test(t))return 'oem';
 if(/\b(?:own brand|custom(?:i[sz]ed)? (?:logo|packaging|firmware)|under (?:our|my) brand|oem (?:partner|order))\b/u.test(t))return '';
 if(/\bauthori[sz]ed (?:reseller|dealer)(?: or distributor)? opportunities\b/u.test(t)&&
    /\b(?:distributor|reseller) pricing\b/u.test(t)&&/\b(?:business partnership|distribution rights|distributorship)\b/u.test(t))return 'distributor';
 if(/\b(?:oem|odm|private label)\b/u.test(t)&&(
    /\b(?:interested in purchasing|want to buy|looking to purchase) (?:\w+ ){0,4}(?:cameras?|cctv|recorders?)\b/u.test(t)&&
    /\b(?:wholesale prices?|bulk order discounts?)\b/u.test(t)&&/\b(?:like to know about|information (?:about|on)|details (?:of|on))\b/u.test(t)||
    /\b(?:did you|have you) (?:ever )?suppl(?:y|ied)\b.{0,90}\b(?:oem|odm)\b.{0,75}\bbefore\b/u.test(t)&&
    /\b(?:samples? order|order (?:some )?samples?|(?:send|share|provide) (?:us )?(?:a |the |your )?price list)\b/u.test(t)&&
    !/\b(?:also|now|we) (?:need|request|want|seek|require) (?:an? )?(?:oem|odm|custom)\b/u.test(t)))return 'purchase';
 return '';
}
function technologyTransfer(message){
 const t=clean(message);
 const designOnly=/(?:不是|不需要|不找)\s*(?:oem|odm|代工|贴牌)/u.test(t)&&
  /(?:原理图|电路图|pcb\s*(?:文件|图纸))/u.test(t)&&/(?:授权费|方案费|生产资料)/u.test(t);
 // A manufacturing brief can include technology transfer. A licensing
 // conversation additionally needs proof of in-house production or fees.
 const inHouse=/(?:自建|自有|自己|自行|本地化).{0,15}(?:量产|组装|制造|产线|生产)|授权费|按台提成/u.test(t);
 return t.length<=1500&&(designOnly||inHouse&&/(?:设计|平台|技术)授权|(?:技术|工艺)转移/u.test(t))&&
  !/(?:委托|需要|想做|希望|同时|也要)\s*(?:贵司|你们)?\s*(?:oem|odm|贴牌|代工)|不需要(?:设计|技术|平台)授权|维修|报修|无法登录|密码/u.test(t);
}
// Prefilled seller-side copy can come back as inbound text. Only the
// complete prompt qualifies. An appended buyer request must survive.
function echoedQuote(message){
 return /^(?:can|could|would) you (?:please )?(?:briefly )?(?:outline|describe|share) your requirements[?.! ]+we (?:will|'ll|can) (?:arrange|prepare|provide) a quot(?:e|ation) for(?: you)?[.! ]*$/u.test(clean(message));
}
// Only explicit project sectors count. A venue on its own is not an enquiry.
function projectScope(message){
 const t=clean(message).replace(/[.!。！]+$/u,'');
 if(!t||t.length>160)return false;
 const parts=t.split(/\s*(?:[,，、/&;；]|\band\b|和|及)\s*/u).map(s=>s.trim());
 if(parts.length>8||parts.some(s=>!s))return false;
 const sector=/^(?:(?:public|government|municipal|school|hospital|hotel|residential|industrial|commercial|university|airport|retail|office)(?:s| buildings?)?(?: (?:projects?|contracts?|tenders?|bids?))?|(?:public |government )?(?:bids?|tenders?)|(?:政府|市政|酒店|学校|学校安防|医院|园区|校园|工厂|商场|小区)(?:项目|工程|招标)?|招投标|招标)$/u;
 return parts.every(s=>sector.test(s))&&(parts.length>1||/(?: (?:projects?|contracts?|tenders?|bids?)|项目|工程|招标)$/u.test(t));
}
function contractorProfile(text){
 return /\b(?:we|i|our company|our team)\b/u.test(text)&&
  /\b(?:cctv|video surveillance|security (?:cameras?|systems?)|surveillance systems?)\b/u.test(text)&&
  (/\b(?:work(?:ing|ed)?|install(?:ing|ed)?|experience|been in)\b/u.test(text)&&/\b(?:\d{1,2}\+?|one|two|three|five|ten|fifteen|twenty)\s*(?:years?|yrs?)\b/u.test(text)||
   /\b(?:system[s]? integrators?|installers?|contractors?)\b/u.test(text));
}
function businessContext(message){
 const t=clean(message);
 if(!t||t.length>2200||faultReport(t)||/\b(?:do not|don't|no longer|cancelled|not interested|jobs?|vacancy|password|broken|faulty|cannot|warranty claim|failed)\b/u.test(t))return '';
 if(technologyTransfer(t))return 'licensing';
 if(t.length<500&&/\b(?:(?:can|could|would) you|(?:(?:know|ask|check) |^)(?:if|whether) you (?:can|could)) (?:please )?make (?:these|those|your|the|our) (?:cameras|products|devices|recorders) compatible with\b/u.test(t)&&/\b(?:platform|system|mobile app|application|software|firmware|sdk|vms)\b/u.test(t)&&!/\b(?:not|no|already|trouble|install|repair|use|support)\b/u.test(t))return 'integration';
 if(/^(?:没有[, ]*|沒有[, ]*)?(?:我|我们|我們|本公司)(?:这边|這邊)?(?:是|主要)?(?:从事|從事|做|承接)(?:安防|监控|監控)?工程(?:项目|項目|的)?[。.!！]*$/u.test(t))return 'contractor';
 if(/^(?:(?:hi|hello)[, ]+(?:how (?:are )?(?:u|you)[, ]+)?)?(?:(?:can|could|would) you (?:please )?(?:send|share)(?: (?:for )?(?:me|us))? your (?:office |company )?(?:address|location)|(?:i|we) (?:want|would like) to visit your (?:place|office|company|factory|showroom))[?.!]*$/u.test(t))return 'visit';
 if(!/\b(?:want|need|ordering|buy|purchase|seeking|interested in|looking to|please quote|quotation|i am looking for)\b/u.test(t)&&(
    /(?:我们|我司).{0,30}(?:找海外买家|获客|推广服务)/u.test(t)&&/\bseo\b|独立站|营销服务/u.test(t)||
    /\bwe (?:are )?(?:providing|provide|offer) (?:air |sea )?(?:cargo|freight|logistics)\b/u.test(t)&&/\b(?:services?|shipping|ticketing)\b/u.test(t)||
    /\b(?:cctv|camera|[dnx]vr)\b.{0,18}\bavailable\b/u.test(t)&&/\bfeatures\b/u.test(t)&&/\b(?:dealer|sales|trade) inquir(?:y|ies)\b.{0,30}\bcontact\b/u.test(t)))return 'service_offer';
 // An industry list needs a previous contractor introduction. A statement
 // about the sender's own project work can open a menu without a sale.
 if(/^(?:we|i) (?:am |are )?(?:currently )?work(?:ing)? (?:for|on) (?:(?:cctv|surveillance|security|installation) )?projects[.!]*$/u.test(t)||
    /^(?:new|ongoing|current) (?:cctv |security )?project (?:with|using) (?:jovision|your cameras|your products)(?: continue[sd]?)?[.!]*$/u.test(t))return 'project_background';
 return '';
}
function onlyCatalogue(message){
 return !commercial.test(clean(message));
}
// A customer correcting the scope of a project may explicitly rule out
// several kinds of manufacturing. Do not suppress a positive alternative.
function rejectsManufacturing(message){
 const t=clean(message);
 if(!/不/u.test(t)||t.length>500||/是不是|要不要|做不做|是否|不是不|不仅|不只是|不单是|[?？]/u.test(t))return false;
 const rest=t.replace(/(?:不是|不需要|不要|不考虑|不做|不找|不接受|不想|不涉及)(?:做|找|要|简单的|单纯的|传统的|普通的|常规的)?\s*(?:(?:oem|odm)(?:\s*\/\s*(?:oem|odm))?\s*(?:代工|贴牌)?|代工|贴牌)(?:\s*(?:[、/]|或|和)\s*(?:oem|odm|代工|贴牌))*/gu,'');
 return rest!==t&&!/oem|odm|贴牌|代工|自有品牌|定制|(?:设计|平台|技术)授权|工艺转移|技术转移/u.test(rest);
}
function asksForPerson(message){
 const t=clean(message);
 if(t.length>300||negative.test(t)||/\b(?:already|yesterday|earlier|told|said|asked|cannot|unable|not|if|vacanc(?:y|ies)|jobs?|hiring|careers?)\b/u.test(t))return false;
 // Elliptical requests to be put in touch with staff. Do not match
 // requests to help connect a device or statements about past calls.
 if(/^(?:is (?:there )?(?:anyone|someone) available|anyone (?:there|available)|(?:please|kindly) help (?:me|us)|(?:when (?:you are )?free[, ]+)?(?:let'?s?|can we|could we) (?:have |arrange )?a call|(?:你们|你|您|贵司)(?:有|能加)(?:个)?微信吗(?:[?,。 ]{1,3}(?:用)?微信.{0,15})?)[.?!。？!]*$/u.test(t))return true;
 if(/(?:অনলাইন|অনলাইনে)\s*(?:সহায়তা|সহায়তা|সাহায্য|সাপোর্ট|সহযোগিতা).{0,25}(?:কিভাবে|কীভাবে|কি ভাবে|কেমন করে|পেতে|পাব|নেব|নিব|নিতে)/u.test(t)&&t.length<100)return true;
 if(/^is \p{L}{2,25}(?: \p{L}{2,25})? still (?:working )?(?:with|at) (?:jovision|your company)[.?!]*$/u.test(t))return true;
 const transfer=/^(?:(?:please|pls|kindly|can you|could you|would you|can i|may i|let me|(?:i|we) (?:need|want|would like|wish) to) ){0,2}connect (?:(?:me|us) )?(?:with|to) (?:(?:a|an|your|the|local|regional) ){0,3}(?:someone|somebody|anyone|person|agent|representative|sales(?:person|man| (?:manager|officer|team|rep|representative|executive))?)(?: please)?[.?!]*$/u;
 // A request to connect with someone can omit the recipient. Exclude
 // other objects such as equipment even when the sentence starts similarly.
 const callback=/\b(?:someone|somebody|anyone)\b/u.test(t)&&/\bconnect\b/u.test(t)&&
  /\b(?:can|could|please|pls|kindly|would|will|need|want|wish|looking|is there|do you have)\b/u.test(t)&&
  /^(?:[,.?! ]|\b(?:hi|hello|sir|i|we|me|us|you|can|could|may|will|would|want|need|wish|like|is|there|anyone|someone|somebody|who|that|to|with|connect|please|pls|kindly|do|have|get|find|help|am|are|looking|for|in|touch|now|back|thanks)\b)+$/u.test(t);
 if(transfer.test(t)||callback)return true;
 const contact=/\b(?:need|want|request|looking for|(?:please |can you |could you )?(?:share|provide|send)(?: me| us)?|can (?:i|we) get) (?:(?:a|the|your|local|regional) ){0,3}sales(?: (?:team|manager|rep))? (?:contact(?: details| information| number)?|phone number)(?=$|[.,!?]| (?:please|for|to|in)\b)/u;
 return human.test(t)||contact.test(t)&&!/\b(?:list|database|leads?|spreadsheet|recruitment)\b/u.test(t);
}
// The sole retained detail about equipment is that a recent customer turn
// referred to an installed device. Do not store or forward the earlier text.
function mentionsEquipment(message){
 const t=clean(message);
 return t.length<=400&&device.test(t)&&owned.test(t)&&!commercial.test(t)&&!negative.test(t);
}
function faultReport(message,equipment=false){
 const t=clean(message);
 if(!t||t.length>700)return false;
 // Account recovery on a replacement phone needs both a device and an
 // explicit unlink request. A pre-sales question about unbinding is not one.
 if(device.test(t)&&/\b(?:lost my phone|(?:a|my) new phone|changed my phone)\b/u.test(t)&&
   /\b(?:please|kindly|want to|need to|could you) (?:unbind|unlink) (?:my|our|the) (?:previous|old) account\b/u.test(t)&&
   !commercial.test(t)&&!negative.test(t)&&!/\b(?:if|already|before buying|resolved)\b/u.test(t))return true;
 // Unbound is often used as a verb. A device already unbound is not a request.
 if(/^(?:(?:hi|hello)[, ]+)?(?:(?:i|we) (?:want|need|would like) to |(?:please|pls|plz|kindly) (?:help (?:me|us) (?:to )?)?|how (?:do|can) (?:i|we) |(?:can|could) you (?:please )?)(?:unbind|unbound|unlink) (?:my|our|this|the) (?:jovision )?(?:devices?|cameras?|[dnx]vr|recorder)(?: from (?:my|the|an?) (?:old |previous )?account)?(?: please)?[.!?]*$/u.test(t))return true;
 if(/^(?:my |our |the )?(?:[dnx]vr|camera|recorder) pass wor(?:d)? (?:reset|resat[e]?|resset|resett|resetting|recovery|recover|forgot(?:ten)?|forget|change)(?: pl[sz]| please| ptz)?[.!?]*$/u.test(t))return true;
 if(/^(?:pw[de]?|pass ?word|login|device) error\s*[:#-]?\s*[a-z0-9-]{4,16}[.!]*$/u.test(t)&&/\d/u.test(t))return true;
 if(/^(?:(?:here|these|those) (?:is|are) (?:the |my )?)?(?:device |camera )?model (?:number|no\.?) and (?:the )?error code[.:!]*$/u.test(t))return true;
 // Missing official desktop software for signing in is a support issue.
 if(/^(?:i|we) (?:(?:have not|haven't) (?:found|located|downloaded)|(?:can't|cannot|couldn't|could not) (?:find|locate|download)) (?:the |your )?(?:official |jovision |official jovision )desktop (?:software|app|application|client) to (?:log ?in|sign ?in)(?: (?:on|from|using) (?:a |my |the |our )?(?:pc|computer|laptop|windows))?[.!?]*$/u.test(t))return true;
 // A short report of a failed login is actionable even without a model
 // number. A question about a feature or an unrelated account is not.
 if(/^(?:(?:i|we) )?(?:still )?(?:cannot|can't|can not|unable to) (?:log ?in|sign ?in)(?: (?:to|into|on|in) (?:(?:my|our|the|your) )?(?:account|app|cloudsee|jovision|device|[dnx]vr|camera))?(?: (?:anymore|again|now))?[.!]*$/u.test(t))return true;
 if(/\b(?:want|need|looking for|would like|can i get)\b[^.!?]{0,65}\b(?:that|which|with|without)\b/u.test(t)&&!owned.test(t))return false;
 if(/\b(?:if|in case|before buying|does it support|do you support|no problems?|no issues?|now works|works now|working (?:fine|now)|problem (?:is )?solved|now fixed|resolved)\b|如果|已经解决|কোন সমস্যা নেই/u.test(t))return false;
 if(/\bdevice (?:is )?already (?:bound|linked|registered) to (?:another|a different|other) (?:user|account)\b/u.test(t))return true;
 // The subject may be omitted on a follow-up. A different explicit subject
 // (such as a parcel or a printer) does not inherit the earlier equipment.
 if(!device.test(t)){
  if(!equipment)return false;
  if(!/^(?:(?:but|and|now|still|also|after restarting|after rebooting)[, ]+){0,2}(?:(?:it|they|this|that|the device|my device|i|we|no|not|cannot|can't|unable|won't|keeps?|doesn't|does|connection|password|invalid)\b|(?:它|还是|仍然|无法|不能|连不上|看不了|打不开|没有图像|不录像)|(?:এটা|এখন|আমি|দেখতে|ভিডিও|ছবি|রেকর্ডিং|লাইভ|লগইন|অ্যাড)|لا |tidak |tak )/u.test(t))return false;
  if(/\b(?:orders?|payments?|invoices?|parcels?|refunds?|printers?|shipments?|deliver(?:y|ies)|laptops?|websites?)\b/u.test(t))return false;
 }
 // Accept misspelled reset reports only with a concrete device and state.
 // Bengali users also join the Latin model name directly to the verb.
 if(!commercial.test(t)&&!negative.test(t)){
  if((owned.test(t)||equipment)&&/\b(?:[dnx]vr|camera|recorder|device|it) (?:is|was|has been|keeps) (?:getting )?(?:factory )?res[aei]t(?:ting)?(?=$|[.!?,]| (?:itself|again|automatically|repeatedly|on its own)\b)/u.test(t))return true;
  if(/(?:আন\s*[বভ]া(?:ই|য়|য়)(?:ন(?:্ড|ড)?)?(?![\p{L}\p{M}])|লিঙ্ক বিচ্ছিন্ন|রিসেট|unbind|unlink)/u.test(t)&&
     /(?:কি|কী)\s*ভাবে|কেমন করে/u.test(t)&&/(?:কর[বত]|করি|হবে)/u.test(t))return true;
 }
 const failure=/\b(?:can(?:not|'t)|unable to|fails? to|won't|does(?:n't| not)|not|stopped|keeps?) (?:connect(?:ing)?|log(?:ging)? in|start(?:ing)?|record(?:ing)?|boot(?:ing)?|turn(?:ing)? on|power(?:ing)? on|load(?:ing)?|play(?:ing)? back|work(?:ing)?|show(?:ing)? (?:up|video|images?)|(?:display|see|view) (?:the |any )?(?:live (?:feed|view|video)|playback|recordings?)|add(?:ing)? (?:my|the|this) device|restarting|disconnecting)\b|\b(?:no (?:video|picture|signal|recordings?)|connection failed|device (?:is )?(?:already )?(?:bound|locked)|password (?:is )?(?:wrong|incorrect)|invalid password)\b/u;
 const localFailure=/(?:无法|不能|没法)(?:观看|绑定|添加|连接|预览|回放|录像)|(?:连不[上到]|看不了|打不开|没有图像|不录像)|(?:দেখতে|চালাতে|যোগ করতে|লগইন করতে|অ্যাড করতে|খুলতে|দিতে|ঢুকতে)\s*(?:পারছি|পারতেছি|পারি)\s*না|(?:ভিডিও|ছবি|রেকর্ডিং|লাইভ)\s*(?:দেখা যাচ্ছে না|আসছে না|হচ্ছে না)|(?:चल्दैन|चलिरहेको छैन|जोडिँदैन)|لا (?:تعمل|تتصل)|(?:tidak|tak) (?:boleh|bisa|dapat) (?:sambung|terhubung|login)/u;
 const error=/\b(?:getting|showing|displays?|says?|shows?|has|have) (?:an? |the |this )?(?:error|fault|problem)\b|\b(?:device|recorder|camera|[ndx]vr) (?:is )?(?:malfunctioning|stuck|unreachable)\b/u;
 return failure.test(t)||localFailure.test(t)||((owned.test(t)||equipment)&&error.test(t));
}
// Short, explicit actions matter more than a mention of a product or partner.
// These narrow forms never override exclusions, forms, or a custom route.
function directSampleOrder(message){
 const t=clean(message);
 return /^(?:(?:hi|hello)[, ]+)?(?:(?:will|would|can|could) you (?:please |pl[sz] |kindly )?|(?:please|pl[sz]|kindly) )(?:send|provide|ship) (?:me|us) (?:one|two|three|four|five|[1-9]|10) (?:(?:camera|product) )?samples?(?: please)?[.?!]*$/u.test(t);
}
function commercialBrief(message){
 const t=clean(message);
 if(!t||t.length>2400||negative.test(t)||/\b(?:not(?! required\b)|no|without|decline|rejected|cancel(?:led)?|job|vacancy|hiring|broken|repairs?|servicing|claims?|faults?|errors?|failed|offline|can(?:not|'t)|issues?|problems?|password|not working|stopped|trouble|technical (?:support|assistance)|after.sales|refund|un(?:bind|link)|oem|odm|private label|dealership|distributorship|become|apply|partnership)\b/u.test(t))return '';
 if(/\b(?:we|i|our (?:company|team)) (?:require|request|need|are looking for|seek) (?:the )?supply of (?:[\w-]+ ){0,4}(?:cctv equipment|surveillance (?:equipment|systems?)|cameras?|nvrs?)\b/u.test(t)&&
    /\b(?:project|tender)\b/u.test(t)&&/\b(?:quotation|quote|rfq)\b/u.test(t)&&
    /\b(?:unit prices?|equipment list|bill of quantities)\b/u.test(t))return 'project';
 // A quantified order with a secondary capability question can contain
 // both standard "buy" and "support" keywords. Keep the grammar narrow.
 if(/^(?:(?:we|i) (?:want|need|would like) to |please )?(?:buy|purchase|order) [1-9]\d{0,4} (?:(?:ip|cctv|security|outdoor|4g|wi-?fi|solar|ptz|poe|wireless|[1-9]\d?mp) ){0,4}(?:cameras?|[dnx]vrs?|recorders?)[,.!? ]+(?:does (?:it|the (?:camera|recorder))|do (?:they|the cameras?)) support (?:poe|onvif|wi-?fi|4g|rtsp|h\.?26[45])[.?!]*$/u.test(t))return 'buying_request';
 // Wholesale/dealer prices describe the requested price sheet. An actual
 // application, program question or another business is handled separately.
 if(/\b(?:share|send|give|provide|request|do you have|need|want)\b/u.test(t)&&
    /\b(?:price catalog(?:ue)?|catalog(?:ue)? (?:with|including) (?:[\w-]+ ){0,2}prices?)\b/u.test(t)&&
    /\b(?:dealers?|distributors?|wholesale) (?:prices?|pricing)\b/u.test(t)&&
    !/\b(?:terms|policy|program|requirements?|rights|application|registration|join|sign up|fees?|exclusive|certified|authorized|authorised|local|nearby|contact|find|locate)\b/u.test(t))return 'price_catalogue';
 return '';
}
function manufacturingPartner(message){
 const t=clean(message);
 return t.length<=400&&!negative.test(t)&&!/\b(?:not|no|already|job|employee|hiring|maintenance|repair|issue|problem|looking for work)\b/u.test(t)&&
  /\b(?:looking for|seeking|need) (?:an? |your )?(?:reliable |experienced )?(?:manufacturing|production) partner\b/u.test(t)&&
  /\b(?:launch|produce|manufacture|develop|build|design) (?:[\w-]+ ){0,5}(?:security cameras?|cctv cameras?|camera (?:line|range|series)|video recorders?)\b/u.test(t);
}
function productInterest(message){
 const t=clean(message);
 return t.length<=300&&!negative.test(t)&&!/\b(?:not|failed|repair|error|warranty|job|problem|support|damaged|help|faulty|parts|want to sell)\b/u.test(t)&&
  /\b(?:i'm|i am|we are|we're) interested in (?:solar|wireless|ip|4g|outdoor|smart) (?:cctv|cameras?|video recorders?)[.!]*$/u.test(t);
}
function buyingRequest(message){
 const t=clean(message);
 if(!t||t.length>300||negative.test(t)||/\b(?:help|repairs?|repaired|fixed|fix|support|problems?|issues?|already|installed|password|broken|warranty|replacement|service|used|jobs?|if|malfunction)\b/u.test(t))return false;
 if(/\b(?:bags?|cases?|cables?|adapters?|mounts?|chargers?|parts?|lenses|manuals?|installation|firmware|technicians?|software|apps?|accounts?|tutorials?|training|courses?|installers?|not|can't|cannot|failed|doesn't|trouble)\b/u.test(t))return false;
 if(/\b(?:looking for|seeking|need) (?:a |an |reliable |new ){0,2}suppliers? (?:of|for) (?:(?:ai|network|ip|outdoor|indoor|surveillance|security|cctv|poe|wireless|solar|4g) ){0,5}(?:cameras?|nvrs?|dvrs?)\b(?=[.?!]*$| (?:in|for|from) )/u.test(t)&&!/\b(?:become|apply|spares?|accessories|supply us with leads|list|job|recruit)\b/u.test(t))return true;
 if(/^(?:do you have|do you sell|have you got) (?:(?:an?|any|the) )?(?:4|8|16|24|32|64|128|256)[ -]?(?:ch|channels?) ai box(?:es)?(?: in stock| available)?[.?!]*$/u.test(t))return true;
 if(/^(?:(?:please |kindly )?(?:send|issue|provide|prepare)(?: me| us)? (?:a |the )?pro ?forma invoice(?: (?:for|to) [^?]{1,90})?|(?:i|we) (?:need|want) (?:one|two|[1-9]\d{0,3}) \d{1,3}[ -]?ch(?: (?:recorder|[dnx]vr)s?)?|(?:we |i )?need (?:these |the )?products? (?:with ?in|in)[ .]*\d+ (?:days?|weeks?))[.!]*$/u.test(t))return true;
 if(/\b(?:i|we) (?:urgently )?need (?:these |the )?products? (?:with ?in|in)[ .]*\d+ (?:days?|weeks?)[.!]*$/u.test(t))return true;
 if(productInterest(t))return true;
 if(/^(?:(?:we|our company|jovision) )?requires? (?:several|multiple|many) (?:ip |hd )?(?:cameras?|[dxn]vrs?)(?: (?:with|that have) (?:a )?(?:resolution of )?\d+(?:p|mp|k))?[.!?]*$/u.test(t))return true;
 if(/^(?:that(?:'s| is)|this is) (?:a |the )?(?:kind of |type of )?(?:camera|recorder|[dnx]vr) (?:that |which )?(?:i|we) (?:need|want)[.!]*$/u.test(t))return true;
 // Trial units require a sourcing request and a purpose. A lone mention
 // of testing or samples (e.g. sample footage) is insufficient.
 const sample=/\b(?:how many (?:product |camera )?samples? (?:can|could|may) (?:i|we) (?:get|take|order|request|obtain|receive)|(?:(?:can|could|may) (?:we|i) (?:get|have|order|obtain|receive)|(?:can|could) you (?:send|provide)(?: me| us)?|(?:i|we) (?:need|would like to order)) (?:(?:a|some|one|two|three|a few|[1-9]\d?) )?(?:product |camera )?samples?) (?:for (?:a |an )?(?:test(?:ing)?|trial|evaluation)|to (?:test|evaluate|try))\b/u;
 if(sample.test(t)&&!/\b(?:laboratory|lab|blood|medical|water|soil|data|software|videos?|images?|footage|audio|code|dataset)\b/u.test(t))return true;
 // Product availability by channel count, not a capacity question or
 // an unrelated mention of a channel. Keep the grammar deliberately small.
 if(/^(?:hi[, ]+)?(?:do you have|have you got|do you sell) (?:(?:an?|any|the|[dnx]vr|ip|poe|hd|hybrid) ){0,4}(?:4|8|16|24|32|64|128|256)[ -]?(?:ch|channels?)(?: (?:[dnx]vrs?|recorders?|in stock|available|please))?[.?!]*$/u.test(t))return true;
 if(/^do you have [a-z0-9 /-]{0,68}\b(?:4|8|16|24|32|64|128|256)ch[.?!]*$/u.test(t)&&
    /\b(?:monitor|display|network|video|hybrid|recorder|switch|splitter|decoder|encoder|poe|gateway|kit|smart|lcd|ip)\b/u.test(t))return true;
 if(!device.test(t))return false;
 if(/\b(?:get|need) (?:an? |the |your )?(?:cameras?|[dnx]vr) to (?:work|connect|record|pair|show|start|run)\b/u.test(t))return false;
 const action=/\b(?:looking (?:for|to source)|interested in (?:buying|purchasing)|would like to order|want to (?:order|get)|need(?: to source)?|where (?:can|do) (?:i|we) (?:get|order)|can (?:i|we) get|do you sell|are you selling) (?:(?:an?|the|some|this|that|your|new|more|[1-9]\d{0,4}|[1-9]\d?mp|security|surveillance|outdoor|indoor|solar|4g|wi-?fi|ip|poe|wireless|ptz|dome|bullet|analog|cctv|jovision) ){0,6}(?:ipcs?|cameras?|[ndx]vrs?|cctv systems?)\b(?=$|[.!?,]| (?:for|with|that|which|to|please|in|from)\b)/u;
 return action.test(t)||/(?:ক্যামেরা|ডিভিআর|এনভিআর).{0,28}(?:কিনতে চাই|দাম কত|নিতে চাই)|(?:想买|哪里可以买|哪里有卖).{0,18}(?:摄像头|摄像机|录像机)/u.test(t);
}
module.exports={projectScope,contractorProfile,isHelloVariant,productInterest,briefRole,technologyTransfer,echoedQuote,businessContext,onlyCatalogue,asksForPerson,mentionsEquipment,faultReport,buyingRequest,rejectsManufacturing,commercialBrief,directSampleOrder,manufacturingPartner};
