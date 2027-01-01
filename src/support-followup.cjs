'use strict';
const {waitingLocale}=require('./customer-context.cjs');
const {prompts}=require('./followup-copy.cjs');
const {supportFollowupReplies}=require('./sales-templates.js');

// Keep short localized reports separate from contextual English complaints.
const locales={
 en:/^(?:(?:he|she|they|support|technical support) (?:is not |isn't |are not |aren't )(?:answering|replying|responding)(?: (?:to )?me)?|(?:he|she|they|support|technical support) (?:has not|hasn't|have not|haven't) (?:answered|replied|responded)(?: (?:to )?me)?(?: yet)?|no (?:reply|response) (?:yet|from (?:him|her|them|support|technical support)))$/u,
 zh:/^(?:(?:他|她|他们|技术支持|技术|客服)?(?:还|一直)?(?:没|没有|不)(?:有)?(?:回复|回消息|回我|接电话|接我电话)(?:我|呢)?|(?:还)?没收到(?:技术支持的)?回复)$/u,
 es:/^(?:(?:él |ella |el soporte )?no (?:me )?(?:responde|contesta)|(?:todavía |aún )?no (?:me )?ha (?:respondido|contestado))$/u,
 fr:/^(?:(?:il|elle|le support) ne (?:me )?répond pas|(?:il|elle|le support) ne m'a pas (?:encore )?répondu|toujours pas de réponse)$/u,
 pt:/^(?:(?:ele |ela |o suporte )?não (?:me )?responde|(?:ele |ela |o suporte )?(?:ainda )?não (?:me )?respondeu|ainda sem resposta)$/u,
 ar:/^(?:(?:الدعم الفني |هو )?لا يرد(?: علي| عليّ)?|لم يرد(?: علي| عليّ)?(?: بعد)?|لم أتلق ردًا(?: بعد)?)$/u,
 bn:/^(?:(?:সে |তিনি |তারা |সাপোর্ট )?(?:আমাকে )?(?:উত্তর|জবাব|রিপ্লাই) (?:দিচ্ছে না|দিচ্ছেন না|দেয়নি|দেননি)|এখনো কোনো উত্তর পাইনি)$/u,
 ne:/^(?:(?:उहाँले |उनले |उनीहरूले |सपोर्टले )?(?:मलाई )?(?:अझै )?(?:जवाफ|उत्तर) (?:दिनुभएको छैन|दिएको छैन|दिएका छैनन्|दिँदैन)|अझै जवाफ आएको छैन)$/u,
 ms:/^(?:(?:dia |mereka |pihak sokongan )?(?:masih )?(?:belum |tidak |tak )(?:balas|jawab) mesej saya|belum dapat balasan)$/u,
 id:/^(?:(?:dia |mereka |dukungan teknis )?(?:belum|tidak|tak) (?:membalas|menjawab)(?: pesan saya)?|belum ada balasan)$/u,
 vi:/^(?:(?:anh ấy |cô ấy |họ |bộ phận hỗ trợ )?(?:chưa|không) (?:trả lời|phản hồi)(?: tôi)?|tôi chưa nhận được phản hồi)$/u
};
function englishNoReply(text){
 // In a longer message a pronoun alone might refer to a customer or a device.
 // Require a technician reference and exclude mixed sales / resolved requests.
 if(/\b(?:do not contact|don't contact|never contact|leave me alone|no need|already contacted|issue is gone|all good|problem is gone|buy|purchase|order|quote|quotation|price|catalog(?:ue)?|distributor|dealer|sales|refund|cancel|resolved|solved|fixed|ignore|never mind|no longer|stop|unsubscribe)\b|\b\d+\s*(?:cameras?|units?|pcs)\b/u.test(text))return false;
 if(/\b(?:finally|already|now|later|just|has|have|did) (?:responded|replied|answered|reply|answer|respond)|\b(?:he|she|they|support|technician|engineer) (?:replied|answered|responded|called|helped)\b/u.test(text))return false;
 const report=/\b(?:he|she|they|(?:the |your )?(?:technician|engineer|technical support|support team|support)) (?:still )?(?:(?:didn't|did not|didnt|doesn't|does not|doesnt) (?:reply|respond|answer)|(?:hasn't|has not|haven't|have not) (?:answered|replied|responded)|(?:isn't|is not|aren't|are not) (?:answering|replying|responding))(?: (?:to )?(?:me|my (?:message|call)s?))?(?: yet)?(?=$|[,.!?;])/u;
 const match=report.exec(text);
 if(match?.[0]===text)return true;
 if(!/\b(?:technician|engineer|technical support|support team|support number)\b/u.test(text))return false;
 return !!match||/\b(?:no (?:reply|response) (?:yet|from (?:the |your )?(?:technician|engineer|technical support|support team))|(?:i )?(?:haven't|have not|didn't|did not) (?:received?|got|had) (?:a |any )?(?:reply|response))\b/u.test(text);
}
// Availability must refer to a person. A bare "offline" or a failed
// device response is intentionally left to a human for clarification.
const availability={
 en:/^(?:(?:he|she|they|the technician|your technician|the engineer|technical support|the support team|support) (?:is |was |are |were |is still |are still |was still |has been |have been )?(?:not (?:yet )?(?:online|available|reachable)|unavailable|offline|not (?:picking up|responding|replying|answering)(?: (?:the phone|my calls?|my messages?|to me|me))?)(?: yet)?|(?:he|she|the technician|the engineer) (?:isn't|wasn't) (?:available|online|reachable)(?: yet)?|(?:i |we )?(?:can't|cannot|couldn't|could not) (?:reach|contact|get through to) (?:him|her|them|(?:your |the )?(?:technician|technical support|engineer|support team))|(?:i am |i'm )?(?:still )?waiting for (?:a |your |his |her |their )?(?:reply|response)(?: from (?:technical )?support)?|(?:still )?no (?:reply|response|answer)(?: yet)?|(?:he is|she is|they are) ignoring me|(?:nobody|no one) (?:answered|responded|replied|is answering|is replying)|(?:what (?:time|hours) does (?:your |the )?(?:technical )?support (?:open|start|work)|when (?:does|will) (?:the |your )?technician (?:start work|come online))|(?:what are|when are) (?:your |the )?(?:technical )?support (?:hours|working hours|office hours)|when (?:will (?:the technician|support|he|she|they) (?:be online|be available|reply|respond)|is (?:technical )?support (?:online|available)))$/u,
 zh:/^(?:(?:他|她|他们|技术员|技术人员|技术支持|技术|工程师|技术工程师|技术客服|师傅)(?:现在|一直|怎么|怎么还|还|也|都|也一直|一直都)?(?:不理我|没理我|没回|没回我|没回消息|还没回复|没有回复我?|没回复我?|不回复我?|不回我消息|不在线|没上线|没接电话|不接电话|没接我电话|没有回音|不回我|联系不上)|(?:我)?(?:一直|还是|还)?(?:联系不上|找不到|没联系上)(?:他|她|技术人员|技术员|技术支持|工程师|师傅)|(?:还|一直|怎么还)?(?:不理我|没人回我|没人回复|没有回复|没等到回复|没人理我|没人接电话)|(?:请问)?(?:你们的)?(?:技术支持|技术人员|工程师|技术员)(?:的)?(?:几点上班|什么时候上班|什么时候在线|什么时候回复|工作时间是几点|工作时间是什么时候|什么时候能回复))$/u,
 es:/^(?:(?:el técnico|el soporte técnico|soporte técnico) (?:no (?:me )?(?:responde|contesta|ha respondido|ha contestado)|no está (?:en línea|disponible))|(?:todavía |aún )?no (?:recibo|tengo|he recibido) respuesta|nadie me responde|no puedo contactar (?:al|con el) técnico|¿?cuál es el horario (?:de|del) soporte técnico)$/u,
 fr:/^(?:(?:le technicien|le support technique|l'assistance technique) (?:ne (?:me )?répond pas|n'est pas (?:disponible|en ligne)|ne m'a pas répondu)|je n'ai (?:toujours )?pas (?:de réponse|reçu de réponse)|(?:ils|elles) ne (?:me )?répondent pas|personne ne me répond|je n'arrive pas à joindre le technicien|quels sont les horaires (?:du support technique|de l'assistance technique))$/u,
 pt:/^(?:(?:o técnico|o suporte técnico) (?:não (?:me )?(?:responde|respondeu|atende)|não está (?:disponível|online))|(?:ainda )?não recebi (?:nenhuma )?resposta|ninguém me respondeu|não consigo falar com o técnico|qual (?:é )?o horário (?:de atendimento )?do suporte técnico)$/u,
 ar:/^(?:(?:الفني|الدعم الفني|المهندس) (?:لم يرد(?: عليّ?)?(?: بعد)?|لا يرد(?: عليّ?)?|غير متصل|غير متاح)|لا أحد يرد|لم أتلق (?:أي )?رد[ًا]* حتى الآن|لم أتمكن من التواصل مع الفني|(?:ما|متى) (?:هي )?(?:أوقات|ساعات|مواعيد) عمل الدعم الفني)$/u,
 bn:/^(?:(?:তিনি|সে|তারা|টেকনিশিয়ান|টেকনিশিয়ান|ইঞ্জিনিয়ার|সাপোর্ট টিম|টেকনিক্যাল সাপোর্ট) (?:এখনও |এখনো |আমাকে )?(?:অনলাইনে নেই|ফোন ধরছেন না|ফোন ধরছে না|(?:উত্তর|রিপ্লাই|জবাব) (?:দিচ্ছেন না|দিচ্ছে না|দেননি|দেয়নি|দেয়নি))|(?:এখনও |এখনো )?(?:কোনো |কোনও )?(?:উত্তর|রিপ্লাই|জবাব) পাইনি|কেউ উত্তর দিচ্ছে না|টেকনিক্যাল সাপোর্ট কখন পাওয়া যাবে|সাপোর্টের সময় কখন)$/u,
 ne:/^(?:(?:प्राविधिक|उहाँ|उनी) (?:अहिले |अझै )?(?:अनलाइन हुनुहुन्न|उपलब्ध हुनुहुन्न|अनलाइन छैनन्|फोन उठाउनुहुन्न)|प्राविधिकले (?:अझै )?(?:जवाफ|उत्तर) दिनुभएको छैन|(?:अझै )?(?:जवाफ|उत्तर) (?:आएको छैन|पाएको छैन)|प्राविधिक सहयोग कहिले उपलब्ध हुन्छ)$/u,
 ms:/^(?:(?:juruteknik|dia|pihak sokongan|sokongan teknikal) (?:masih )?(?:belum balas|tak balas|tidak membalas|belum membalas|tak angkat telefon|tidak dalam talian|belum dalam talian)(?: mesej saya)?|(?:saya )?(?:masih )?belum (?:dapat|terima) (?:sebarang )?balasan|saya tak dapat hubungi juruteknik|bila waktu operasi sokongan teknikal)$/u,
 id:/^(?:(?:teknisi|teknisinya|tim dukungan|dukungan teknis) (?:masih )?(?:belum membalas|tidak menjawab|belum merespons|tidak merespons|tidak mengangkat telepon|belum online|tidak online)(?: pesan saya)?|(?:saya )?belum (?:mendapat|menerima) (?:balasan|jawaban)|teknisi tidak bisa dihubungi|kapan jam kerja dukungan teknis)$/u,
 vi:/^(?:(?:kỹ thuật viên|bên kỹ thuật|nhân viên kỹ thuật|bộ phận kỹ thuật) (?:vẫn )?(?:chưa|không) (?:trả lời|phản hồi|nghe máy|trực tuyến)(?: tôi)?|(?:tôi )?vẫn chưa nhận được (?:phản hồi|trả lời)|tôi không liên lạc được với kỹ thuật viên|giờ làm việc của bộ phận kỹ thuật là khi nào)$/u
};
const normalize=message=>String(message??'').normalize('NFKC').toLowerCase().replace(/[’‘]/gu,"'").trim().replace(/[.!?。！？।؟۔]+$/u,'').trim().replace(/\s+/gu,' ');
const isSupport=intent=>intent==='Support'||intent==='Technical support';
// Short phrases such as "no responde" can describe a recorder or a
// technician. Require a person or an explicit message/reply in that case.
const unclearStatus=/^(?:no responde|no contesta|não responde|ne répond pas|لا يرد|không phản hồi|không trả lời|tidak menjawab|belum menjawab|not responding|not online|offline|不在线|没反应|无响应)$/u;
function complaintLanguage(text,previous){
 if(!text||text.length>2048||unclearStatus.test(text))return '';
 if(englishNoReply(text)&&!/已解决|不用回|退订|不要联系|取消|تم الحل|resuelto|résolu|resolvido|sudah selesai|đã giải quyết|সমাধান হয়েছে|समाधान भयो/u.test(text))return 'en';
 if(text.length>180)return '';
 const matches=Object.keys(locales).filter(k=>locales[k].test(text)||availability[k].test(text));
 return matches.includes(previous)?previous:matches[0]||'';
}

function supportFollowup(message,{intent,attachment,previousLanguage,subject=''}={}){
 if(!isSupport(intent)||attachment)return null;
 const value=String(message??'').normalize('NFKC').trim();
 if(!value||value.length>2048)return null;
 const normalized=normalize(value);
 if(/[\r\n]/u.test(value)&&!englishNoReply(normalized))return null;
 let language=waitingLocale(value)||complaintLanguage(normalized,previousLanguage);
 // Join only an isolated human subject to an otherwise ambiguous status.
 // A lone "support" menu choice or any device name cannot be a subject.
 const who=normalize(subject);
 if(!language&&/^(?:the technician|your technician|the engineer|the support team|技术人员|技术员|工程师|el técnico|le technicien|o técnico|الفني|المهندس|টেকনিশিয়ান|সাপোর্ট টিম|प्राविधिक|प्राविधिकले|juruteknik|teknisi|kỹ thuật viên)$/u.test(who)){
  const joined=who+(/\p{Script=Han}/u.test(who)?'':' ')+normalized;
  language=Object.keys(availability).find(k=>availability[k].test(joined));
 }
 return language?{language,reply:supportFollowupReplies[language]}:null;
}
function wording(rule,report){
 const {language}=report;
 const reply=rule?.locales?.[language]?.supportFollowupReply||(language==='en'&&rule?.supportFollowupReply)||report.reply;
 return {language,reply};
}
function supportFollowupPlan(matcher,message,options={}){
 const report=supportFollowup(message,options);
 if(!report)return null;
 const rule=matcher.quickFor?.('support',message,options.clock);
 if(!rule||rule.supportFollowupEnabled===false)return null;
 const {language,reply}=wording(rule,report);
 return {rule,language,reason:{kind:'support_no_reply'},match:{intent:rule.intent,reply},plan:{reply,mediaId:'',state:null,fields:[],done:true,handoff:false,sideReply:true}};
}
// Whole, short requests only. These expressions can prepare a draft but
// never select an automatic sales reply or change a customer's intent.
// Each locale has: unclear offline, waiting, quote, nearby store.
const draftRequests={
 en:[/^(?:not online|offline|not available|still offline|not responding)$/, /^(?:(?:i am |i'm )?still waiting|no one (?:has )?contacted me|any (?:news|updates?)|(?:still )?no (?:reply|response)(?: yet)?)$/, /^(?:how much(?: is it)?|(?:the )?price(?: please)?|please (?:quote|send (?:me )?(?:a )?quote)|can i get a quote)$/, /^(?:where (?:is|can i find) (?:your |the |a )?(?:nearest |local )?(?:shop|store|dealer|distributor)|where can i buy (?:it|this))$/],
 zh:[/^(?:不在线|离线了?|没在线|没反应|没上线|无响应)$/, /^(?:还在等|有消息了吗|没人联系我|还没回复|怎么没人回我|没人理我)$/, /^(?:多少钱|价格多少|什么价格|怎么卖|我想询价|请报价|报个价)$/, /^(?:你们的|附近的|当地的)?(?:门店|经销商|代理商)(?:在哪|在哪里|怎么联系)$/],
 es:[/^(?:no está en línea|sin conexión|no responde|no contesta)$/, /^(?:sigo esperando|alguna novedad|nadie me ha contactado|sin respuesta)$/, /^(?:cuánto cuesta|precio(?: por favor)?|necesito una cotización)$/, /^(?:dónde está (?:su |la )?tienda(?: más cercana)?|dónde puedo comprarlo)$/],
 fr:[/^(?:hors ligne|pas en ligne|ne répond pas)$/, /^(?:j'attends toujours|des nouvelles|aucune réponse|personne ne m'a contacté)$/, /^(?:combien ça coûte|quel est le prix|un devis svp)$/, /^(?:où est (?:votre magasin|le magasin le plus proche)|où puis-je l'acheter)$/],
 pt:[/^(?:offline|fora de linha|não está online|não responde)$/, /^(?:ainda estou (?:aguardando|esperando)|alguma novidade|ninguém me contatou|sem resposta)$/, /^(?:quanto custa|qual (?:é )?o preço|quero um orçamento)$/, /^(?:onde fica (?:a sua loja|a loja mais próxima)|onde posso comprar)$/],
 ar:[/^(?:غير متصل|غير متاح|لا يستجيب|لا يرد)$/, /^(?:ما زلت أنتظر|هل من جديد|لم يتواصل معي أحد|لا يوجد رد)$/, /^(?:كم السعر|بكم|أريد عرض سعر)$/, /^(?:أين أقرب (?:فرع|متجر|موزع)|أين يمكنني الشراء)$/],
 bn:[/^(?:অনলাইনে নেই|অফলাইন)$/, /^(?:এখনও অপেক্ষা করছি|কোনো খবর আছে|কেউ যোগাযোগ করেনি|উত্তর পাইনি)$/, /^(?:দাম কত|কত টাকা|দাম বলুন)$/, /^(?:কাছের দোকান কোথায়|আপনাদের দোকান কোথায়|কোথায় কিনতে পারি)$/],
 ne:[/^(?:अनलाइन छैन|अफलाइन|अफलाइन छ)$/, /^(?:अझै पर्खिरहेको छु|केही खबर छ|कसैले सम्पर्क गरेन|जवाफ आएन)$/, /^(?:कति पर्छ|मूल्य कति हो|मूल्य कति छ)$/, /^(?:नजिकको पसल कहाँ छ|कहाँ किन्न सकिन्छ)$/],
 ms:[/^(?:tidak dalam talian|luar talian|tak online)$/, /^(?:masih menunggu|saya masih menunggu|ada perkembangan|belum ada jawapan)$/, /^(?:berapa harga(?:nya)?|harga berapa|minta sebut harga)$/, /^(?:di mana kedai terdekat|kat mana boleh beli)$/],
 id:[/^(?:tidak online|belum online|luring|tidak menjawab|belum menjawab)$/, /^(?:saya masih menunggu|masih menunggu|ada kabar|belum ada jawaban)$/, /^(?:berapa harga(?:nya)?|harganya berapa|minta penawaran)$/, /^(?:di mana toko terdekat|di mana saya bisa beli)$/],
 vi:[/^(?:ngoại tuyến|không trực tuyến|không phản hồi|không trả lời)$/, /^(?:tôi vẫn đang đợi|có tin gì chưa|chưa ai liên hệ|chưa có phản hồi)$/, /^(?:giá bao nhiêu|bao nhiêu tiền|xin báo giá)$/, /^(?:cửa hàng gần nhất ở đâu|tôi có thể mua ở đâu)$/]
};
const draftRoles=new Map([['Purchase','purchase'],['Distributor','distributor'],['Local distributor inquiry','dealer'],['OEM/ODM','oem'],['Technical parameter inquiry','technical']]);
function followupDraft(matcher,message,options={}){
 const {intent,attachment,clock,previousLanguage}=options;
 if(attachment||!message||message.length>2048)return null;
 const report=supportFollowup(message,options);
 if(report)return {...wording(matcher?.quickFor?.('support',message,clock),report),report:true};
 if(message.length>100||/[\r\n]/u.test(message))return null;
 const t=normalize(message).replace(/^¿/u,'');
 // A shared status word such as "offline" is weak language evidence.
 if(isSupport(intent)&&/^(?:not online|offline)$/u.test(t)&&Object.hasOwn(draftRequests,previousLanguage))return {language:previousLanguage,reply:prompts[previousLanguage].clarify};
 for(const language of new Set([previousLanguage,...Object.keys(draftRequests)])){
  if(!Object.hasOwn(draftRequests,language))continue;
  const [offline,waiting,quote,shop]=draftRequests[language],copy=prompts[language];
  if(isSupport(intent)&&offline.test(t))return {language,reply:copy.clarify};
  const role=draftRoles.get(intent);
  if(!role)continue;
  if(waiting.test(t))return {language,reply:copy.waiting+' '+copy[role]};
  if(role==='purchase'&&quote.test(t)||role==='dealer'&&shop.test(t))return {language,reply:copy[role]};
 }
 return null;
}
module.exports={supportFollowup,supportFollowupPlan,followupDraft};
