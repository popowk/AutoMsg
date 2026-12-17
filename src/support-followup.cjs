'use strict';
const {supportFollowupReplies}=require('./sales-templates.js');

// Exact, short follow-ups only. New requests (orders, questions, or attachments)
// must continue through normal intent matching rather than this manual suggestion.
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
function supportFollowup(message,{intent,attachment}={}){
 if(intent!=='Support'||attachment)return null;
 const value=String(message??'').normalize('NFKC').trim();
 if(!value||value.length>160||/[\r\n]/u.test(value))return null;
 const normalized=value.toLowerCase().replace(/[’‘]/gu,"'").replace(/[.!?。！？।؟۔]+$/u,'').trim();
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
