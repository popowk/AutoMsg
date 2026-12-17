'use strict';

// Exact, short follow-ups only. New requests (orders, questions, or attachments)
// must continue through normal intent matching rather than this manual suggestion.
const locales={
 en:[/^(?:(?:he|she|they|support|technical support) (?:is not |isn't |are not |aren't )(?:answering|replying|responding)(?: (?:to )?me)?|(?:he|she|they|support|technical support) (?:has not|hasn't|have not|haven't) (?:answered|replied|responded)(?: (?:to )?me)?(?: yet)?|no (?:reply|response) (?:yet|from (?:him|her|them|support|technical support)))$/u,'Due to the time difference, he may not be able to respond to you immediately; please feel free to leave a message on his WhatsApp, and he will get back to you once he is back online.'],
 zh:[/^(?:(?:他|她|他们|技术支持|技术|客服)?(?:还|一直)?(?:没|没有|不)(?:有)?(?:回复|回消息|回我|接电话|接我电话)(?:我|呢)?|(?:还)?没收到(?:技术支持的)?回复)$/u,'由于时差，他可能无法立即回复您。请放心在他的 WhatsApp 上留言，他上线后会回复您。'],
 es:[/^(?:(?:él |ella |el soporte )?no (?:me )?(?:responde|contesta)|(?:todavía |aún )?no (?:me )?ha (?:respondido|contestado))$/u,'Debido a la diferencia horaria, es posible que no pueda responderle de inmediato. Puede dejarle un mensaje por WhatsApp y le responderá cuando vuelva a estar en línea.'],
 fr:[/^(?:(?:il|elle|le support) ne (?:me )?répond pas|(?:il|elle|le support) ne m'a pas (?:encore )?répondu|toujours pas de réponse)$/u,'En raison du décalage horaire, il ne pourra peut-être pas vous répondre immédiatement. N’hésitez pas à lui laisser un message sur WhatsApp : il vous répondra dès qu’il sera de nouveau en ligne.'],
 pt:[/^(?:(?:ele |ela |o suporte )?não (?:me )?responde|(?:ele |ela |o suporte )?(?:ainda )?não (?:me )?respondeu|ainda sem resposta)$/u,'Por causa da diferença de fuso horário, talvez ele não consiga responder imediatamente. Fique à vontade para deixar uma mensagem no WhatsApp dele. Ele responderá assim que estiver on-line novamente.'],
 ar:[/^(?:(?:الدعم الفني |هو )?لا يرد(?: علي| عليّ)?|لم يرد(?: علي| عليّ)?(?: بعد)?|لم أتلق ردًا(?: بعد)?)$/u,'بسبب فرق التوقيت، قد لا يتمكن من الرد عليك فورًا. لا تتردد في ترك رسالة له على واتساب، وسيرد عليك عندما يتصل بالإنترنت مرة أخرى.'],
 bn:[/^(?:(?:সে |তিনি |তারা |সাপোর্ট )?(?:আমাকে )?(?:উত্তর|জবাব|রিপ্লাই) (?:দিচ্ছে না|দিচ্ছেন না|দেয়নি|দেননি)|এখনো কোনো উত্তর পাইনি)$/u,'সময়ের পার্থক্যের কারণে তিনি হয়তো সঙ্গে সঙ্গে উত্তর দিতে পারবেন না। নির্দ্বিধায় তাঁর হোয়াটসঅ্যাপে বার্তা দিন। তিনি আবার অনলাইনে এলে আপনাকে উত্তর দেবেন।'],
 ne:[/^(?:(?:उहाँले |उनले |उनीहरूले |सपोर्टले )?(?:मलाई )?(?:अझै )?(?:जवाफ|उत्तर) (?:दिनुभएको छैन|दिएको छैन|दिएका छैनन्|दिँदैन)|अझै जवाफ आएको छैन)$/u,'समयको फरकका कारण उहाँले तुरुन्तै जवाफ दिन नसक्न सक्नुहुन्छ। उहाँको ह्वाट्सएपमा सन्देश छोड्नुहोस्। उहाँ फेरि अनलाइन भएपछि जवाफ दिनुहुनेछ।'],
 ms:[/^(?:(?:dia |mereka |pihak sokongan )?(?:masih )?(?:belum |tidak |tak )(?:balas|jawab) mesej saya|belum dapat balasan)$/u,'Disebabkan perbezaan zon waktu, beliau mungkin tidak dapat membalas dengan segera. Jangan ragu untuk meninggalkan mesej di WhatsApp beliau. Beliau akan membalas apabila kembali dalam talian.'],
 id:[/^(?:(?:dia |mereka |dukungan teknis )?(?:belum|tidak|tak) (?:membalas|menjawab)(?: pesan saya)?|belum ada balasan)$/u,'Karena perbedaan zona waktu, beliau mungkin tidak bisa langsung membalas. Silakan tinggalkan pesan di WhatsApp beliau. Beliau akan membalas saat kembali online.'],
 vi:[/^(?:(?:anh ấy |cô ấy |họ |bộ phận hỗ trợ )?(?:chưa|không) (?:trả lời|phản hồi)(?: tôi)?|tôi chưa nhận được phản hồi)$/u,'Do chênh lệch múi giờ, anh ấy có thể chưa trả lời bạn ngay. Bạn cứ để lại tin nhắn qua WhatsApp; anh ấy sẽ phản hồi khi trực tuyến trở lại.']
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
