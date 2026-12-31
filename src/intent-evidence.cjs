'use strict';
// Text-only evidence for the current turn. Never treat a customer category,
// a reply from staff, or the content of a training label as a request.
const clean=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[’]/gu,"'").replace(/[\u200b-\u200d]/gu,'').replace(/\s+/gu,' ').trim().replace(/ ([.!?]+)$/u,'$1');
const device=/\b(?:cameras?|cctv|[dnx]vrs?|recorders?|ipcs?|cloudsee|jvs-[a-z0-9-]+)\b|摄像[机头]|录像机|监控设备|ক্যামেরা|ডিভিআর|এনভিআর|क्यामेरा|كاميرا|kamera\b/iu;
const owned=/\b(?:my|our|(?:i|we) (?:have|use)|using|installed|bought|purchased|already)\b|我的|我家|在用|已安装|আমার|আমাদের|ব্যবহার|কিনেছি|मेरो|saya\b/iu;
const negative=/\b(?:don't|do not|not (?:interested|looking|wanting|buying|need|want)|no need|no longer|never)\b|不需要|不想|不要|无需|চাই না/u;
const commercial=/\b(?:buy|purchase|order|prices?|pricing|rfq|quot(?:e|ation)|how much|dealer|distributor|oem|odm)\b|购买|采购|价格|多少钱|报价|代理|贴牌|দাম|মূল্য|কিনতে/u;
const human=/\b(?:(?:talk|speak|chat) (?:to|with)|(?:connect|put|transfer|refer) (?:me|us) (?:through )?(?:to|with)|(?:need|want|would like) to (?:contact|call|reach)) (?:(?:a|an|your|the|real|live|regional|local) ){0,3}(?:agent|human|person|representative|sales(?:person| (?:manager|team|rep|representative|executive))?|someone)(?! (?:about|for) (?:a |an )?(?:job|vacancy))\b|^(?:please )?(?:(?:call|contact) (?:me|us)(?: back)?|human (?:agent|assistance)|live agent)(?: please)?[.!?]*$|(?:转接?|联系|找)(?:一下)?(?:人工客服|人工服务|销售经理)|(?:সেলস|ম্যানেজার|প্রতিনিধি).{0,20}কথা বলতে চাই/u;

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
 if(/^(?:my |our |the )?(?:[dnx]vr|camera|recorder) pass wor(?:d)? (?:reset|resset|resett|resetting|recovery|recover|forgot(?:ten)?|forget|change)(?: pl[sz]| please)?[.!?]*$/u.test(t))return true;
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
function buyingRequest(message){
 const t=clean(message);
 if(!t||t.length>300||negative.test(t)||/\b(?:help|repairs?|repaired|fixed|fix|support|problems?|issues?|already|installed|password|broken|warranty|replacement|service|used|jobs?|if|malfunction)\b/u.test(t))return false;
 if(/\b(?:bags?|cases?|cables?|adapters?|mounts?|chargers?|parts?|lenses|manuals?|installation|firmware|technicians?|software|apps?|accounts?|tutorials?|training|courses?|installers?|not|can't|cannot|failed|doesn't|trouble)\b/u.test(t))return false;
 if(/\b(?:looking for|seeking|need) (?:a |an |reliable |new ){0,2}suppliers? (?:of|for) (?:(?:ai|network|ip|outdoor|indoor|surveillance|security|cctv|poe|wireless|solar|4g) ){0,5}(?:cameras?|nvrs?|dvrs?)\b(?=[.?!]*$| (?:in|for|from) )/u.test(t)&&!/\b(?:become|apply|spares?|accessories|supply us with leads|list|job|recruit)\b/u.test(t))return true;
 if(/^(?:do you have|do you sell|have you got) (?:(?:an?|any|the) )?(?:4|8|16|24|32|64|128|256)[ -]?(?:ch|channels?) ai box(?:es)?(?: in stock| available)?[.?!]*$/u.test(t))return true;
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
module.exports={onlyCatalogue,asksForPerson,mentionsEquipment,faultReport,buyingRequest,rejectsManufacturing,commercialBrief,directSampleOrder,manufacturingPartner};
