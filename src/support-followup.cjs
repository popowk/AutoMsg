'use strict';

// Exact, short follow-ups only. New requests (orders, questions, or attachments)
// must continue through normal intent matching rather than this manual suggestion.
const locales={
 en:[/^(?:(?:he|she|they|support|technical support) (?:is not |isn't |are not |aren't )(?:answering|replying|responding)(?: (?:to )?me)?|(?:he|she|they|support|technical support) (?:has not|hasn't|have not|haven't) (?:answered|replied|responded)(?: (?:to )?me)?(?: yet)?|no (?:reply|response) (?:yet|from (?:him|her|them|support|technical support)))$/u,'Sorry you haven’t heard back yet. Our technical support team may be in a different time zone. Please leave them a WhatsApp message if you haven’t already.'],
 zh:[/^(?:(?:他|她|他们|技术支持|技术|客服)?(?:还|一直)?(?:没|没有|不)(?:有)?(?:回复|回消息|回我|接电话|接我电话)(?:我|呢)?|(?:还)?没收到(?:技术支持的)?回复)$/u,'抱歉您还没收到回复。技术支持团队可能与您有时差。如果还没留言，请在技术支持的 WhatsApp 上留言。'],
 es:[/^(?:(?:él |ella |el soporte )?no (?:me )?(?:responde|contesta)|(?:todavía |aún )?no (?:me )?ha (?:respondido|contestado))$/u,'Lamentamos que aún no haya recibido respuesta. Nuestro equipo de soporte técnico puede estar en otra zona horaria. Si todavía no lo ha hecho, déjele un mensaje por WhatsApp.'],
 fr:[/^(?:(?:il|elle|le support) ne (?:me )?répond pas|(?:il|elle|le support) ne m'a pas (?:encore )?répondu|toujours pas de réponse)$/u,'Désolés que vous n’ayez pas encore reçu de réponse. Notre équipe d’assistance technique peut être dans un autre fuseau horaire. Si ce n’est pas déjà fait, laissez-lui un message sur WhatsApp.'],
 pt:[/^(?:(?:ele |ela |o suporte )?não (?:me )?responde|(?:ele |ela |o suporte )?(?:ainda )?não (?:me )?respondeu|ainda sem resposta)$/u,'Lamentamos que ainda não tenha recebido resposta. Nossa equipe de suporte técnico pode estar em outro fuso horário. Se ainda não fez isso, envie uma mensagem à equipe pelo WhatsApp.'],
 ar:[/^(?:(?:الدعم الفني |هو )?لا يرد(?: علي| عليّ)?|لم يرد(?: علي| عليّ)?(?: بعد)?|لم أتلق ردًا(?: بعد)?)$/u,'نأسف لأنك لم تتلقَّ ردًا بعد. قد يعمل فريق الدعم الفني في منطقة زمنية مختلفة. يمكنك ترك رسالة له على واتساب إذا لم تكن قد فعلت ذلك.'],
 bn:[/^(?:(?:সে |তিনি |তারা |সাপোর্ট )?(?:আমাকে )?(?:উত্তর|জবাব|রিপ্লাই) (?:দিচ্ছে না|দিচ্ছেন না|দেয়নি|দেননি)|এখনো কোনো উত্তর পাইনি)$/u,'এখনও উত্তর না পাওয়ায় আমরা দুঃখিত। আমাদের কারিগরি সহায়তা দল ভিন্ন সময় অঞ্চলে থাকতে পারে। আগে না করে থাকলে তাদের হোয়াটসঅ্যাপে একটি বার্তা দিন।'],
 ne:[/^(?:(?:उहाँले |उनले |उनीहरूले |सपोर्टले )?(?:मलाई )?(?:अझै )?(?:जवाफ|उत्तर) (?:दिनुभएको छैन|दिएको छैन|दिएका छैनन्|दिँदैन)|अझै जवाफ आएको छैन)$/u,'अझै जवाफ नपाउनुभएकोमा क्षमा चाहन्छौँ। हाम्रो प्राविधिक सहयोग टोली फरक समय क्षेत्रमा हुन सक्छ। पहिले नै नगर्नुभएको भए, कृपया टोलीलाई ह्वाट्सएपमा सन्देश छोड्नुहोस्।'],
 ms:[/^(?:(?:dia |mereka |pihak sokongan )?(?:masih )?(?:belum |tidak |tak )(?:balas|jawab) mesej saya|belum dapat balasan)$/u,'Maaf kerana anda belum menerima balasan. Pasukan sokongan teknikal kami mungkin berada di zon waktu yang berbeza. Jika belum, sila tinggalkan mesej kepada mereka di WhatsApp.'],
 id:[/^(?:(?:dia |mereka |dukungan teknis )?(?:belum|tidak|tak) (?:membalas|menjawab)(?: pesan saya)?|belum ada balasan)$/u,'Maaf Anda belum menerima balasan. Tim dukungan teknis kami mungkin berada di zona waktu yang berbeda. Jika belum, silakan tinggalkan pesan untuk mereka melalui WhatsApp.'],
 vi:[/^(?:(?:anh ấy |cô ấy |họ |bộ phận hỗ trợ )?(?:chưa|không) (?:trả lời|phản hồi)(?: tôi)?|tôi chưa nhận được phản hồi)$/u,'Rất tiếc vì bạn vẫn chưa nhận được phản hồi. Đội hỗ trợ kỹ thuật có thể ở múi giờ khác. Nếu chưa gửi, bạn có thể để lại tin nhắn cho họ trên WhatsApp.']
};
function supportFollowup(message,{intent,paused,attachment}={}){
 if(intent!=='Support'||!paused||attachment)return null;
 const value=String(message??'').normalize('NFKC').trim();
 if(!value||value.length>160||/[\r\n]/u.test(value))return null;
 const normalized=value.toLowerCase().replace(/[’‘]/gu,"'").replace(/[.!?。！？।؟۔]+$/u,'').trim();
 for(const [language,[match,reply]] of Object.entries(locales))if(match.test(normalized))return {language,reply};
 return null;
}
module.exports={supportFollowup};
