'use strict';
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
 if(/\b(?:buy|purchase|order|quote|quotation|price|catalog(?:ue)?|distributor|dealer|sales|refund|cancel|resolved|solved|fixed|ignore|never mind|no longer|stop|unsubscribe)\b|\b\d+\s*(?:cameras?|units?|pcs)\b/u.test(text))return false;
 if(/\b(?:finally|already|now|later|just|has|have|did) (?:responded|replied|answered|reply|answer|respond)|\b(?:he|she|they|support|technician|engineer) (?:replied|answered|responded|called|helped)\b/u.test(text))return false;
 const report=/\b(?:he|she|they|(?:the |your )?(?:technician|engineer|technical support|support team|support)) (?:still )?(?:(?:didn't|did not|didnt|doesn't|does not|doesnt) (?:reply|respond|answer)|(?:hasn't|has not|haven't|have not) (?:answered|replied|responded)|(?:isn't|is not|aren't|are not) (?:answering|replying|responding))(?: (?:to )?(?:me|my (?:message|call)s?))?(?: yet)?(?=$|[,.!?;])/u;
 const match=report.exec(text);
 if(match?.[0]===text)return true;
 if(!/\b(?:technician|engineer|technical support|support team|support number)\b/u.test(text))return false;
 return !!match||/\b(?:no (?:reply|response) (?:yet|from (?:the |your )?(?:technician|engineer|technical support|support team))|(?:i )?(?:haven't|have not|didn't|did not) (?:received?|got|had) (?:a |any )?(?:reply|response))\b/u.test(text);
}
function supportFollowup(message,{intent,attachment}={}){
 if(intent!=='Support'||attachment)return null;
 const value=String(message??'').normalize('NFKC').trim();
 if(!value||value.length>2048)return null;
 const normalized=value.toLowerCase().replace(/[’‘]/gu,"'").replace(/[.!?。！？।؟۔]+$/u,'').trim();
 if(englishNoReply(normalized.replace(/\s+/gu,' ')))return {language:'en',reply:supportFollowupReplies.en};
 if(value.length>160||/[\r\n]/u.test(value))return null;
 for(const [language,match] of Object.entries(locales))if(match.test(normalized))return {language,reply:supportFollowupReplies[language]};
 return null;
}
function supportFollowupPlan(matcher,message,{intent,attachment,clock}={}){
 const followup=supportFollowup(message,{intent,attachment});
 if(!followup)return null;
 const rule=matcher.quickFor?.('support',message,clock);
 if(!rule||rule.supportFollowupEnabled===false)return null;
 const reply=rule.locales?.[followup.language]?.supportFollowupReply||rule.supportFollowupReply&&followup.language==='en'&&rule.supportFollowupReply||followup.reply;
 return {rule,language:followup.language,reason:{kind:'support_no_reply'},match:{intent:rule.intent,reply},plan:{reply,mediaId:'',state:null,fields:[],done:true,handoff:false,sideReply:true}};
}
module.exports={supportFollowup,supportFollowupPlan};
