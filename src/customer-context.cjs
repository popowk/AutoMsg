'use strict';
// Exact, short questions only: a store location is not a dealership application.
const stores={
 en:/^(?:where(?:'s| is| can i find) (?:your |the |a |my )?(?:nearest |local |nearby )?(?:showroom|shop|store|dealer)|(?:nearest |local )?(?:showroom|shop|store|dealer) (?:near me|address|location))$/u,
 zh:/^(?:请问)?(?:你们的?|本地|附近|最近的?)?(?:线下)?(?:展厅|门店|专卖店|经销商|代理商)(?:的?地址|在?哪(?:里|儿)?|怎么走|怎么联系)(?:呢|吗)?$/u,
 es:/^¿?dónde (?:está|queda|puedo encontrar) (?:su |la |el |una? )?(?:sala de exposición|tienda|distribuidor)(?: más cercan[oa]| local)?$/u,
 fr:/^où (?:se trouve|est|trouver) (?:votre |le |un )?(?:magasin|showroom|revendeur)(?: le plus proche| local)?$/u,
 pt:/^onde (?:fica|está|encontro) (?:a |o |sua |seu )?(?:loja|showroom|revendedor)(?: mais próxim[oa]| local)?$/u,
 ar:/^(?:أين|اين|وين) (?:يوجد |يقع )?(?:أقرب |اقرب )?(?:معرض|متجر|وكيل|موزع)(?: لكم| محلي| قريب)?$/u,
 bn:/^(?:(?:আপনাদের|কাছের) )?(?:শো ?রুম|দোকান|ডিলার)(?:টি)? কোথা(?:য়|য়)(?: আছে)?$|^(?:i understand this[, ]+)?(?:(?:apnader |nearest )?(?:show ?room|shop|dealer) (?:kothay|kothai|kothae|kata[iï]|kothay ache))(?:[, ]+(?:show ?room|shop|dealer) (?:kothay|kothai|kothae|kata[iï]))?$/u,
 ne:/^(?:(?:तपाईंको|नजिकको) )?(?:शोरुम|शोरूम|डिलर|पसल) (?:कहाँ|कहा)(?: छ)?$|^(?:najik ko |najikko )?(?:show ?room|pasal|dealer) (?:kata|kaha|kahaan)(?: cha| chha)?$/u,
 ms:/^(?:di mana|kat mana) (?:lokasi )?(?:bilik pameran|kedai|pengedar)(?: anda| terdekat| yang terdekat)?$/u,
 id:/^(?:di mana|dimana) (?:lokasi )?(?:ruang pamer|toko|distributor)(?: anda| terdekat| yang terdekat)?$/u,
 vi:/^(?:phòng trưng bày|cửa hàng|đại lý)(?: gần nhất| của bạn)? (?:ở đâu|nằm ở đâu)$/u
};
const waiting={
 en:/^(?:i(?: am|'m) still waiting for (?:the |your )?(?:technician|engineer|support team)(?: to (?:answer|respond|reply))?|(?:your |the )?(?:support agent|technician|engineer) (?:has still not|still hasn't|hasn't yet) (?:answered|replied|responded))$/u,
 zh:/^(?:我)?(?:还在|一直在)等(?:你们的?)?(?:技术人员|技术支持|工程师)(?:回消息|回复|联系我)$/u,
 es:/^sigo esperando (?:la )?respuesta del (?:técnico|soporte técnico)$/u,
 fr:/^j'attends toujours (?:la |une )?réponse (?:du technicien|du support technique)$/u,
 pt:/^ainda (?:estou )?(?:aguardo|aguardando) (?:a )?resposta do (?:técnico|suporte técnico)$/u,
 ar:/^(?:ما زلت|لا أزال) (?:أنتظر|انتظر) رد (?:الفني|الدعم الفني)$/u,
 bn:/^(?:আমি )?(?:এখনও|এখনো) (?:টেকনিশিয়ান|সাপোর্ট টিম|টেকনিক্যাল সাপোর্ট)(?:ের| এর) (?:উত্তরের|জবাবের) অপেক্ষায় আছি$/u,
 ne:/^(?:म )?अझै प्राविधिकको (?:जवाफ|उत्तर) पर्खिरहेको छु$/u,
 ms:/^saya masih (?:menunggu|tunggu) (?:balasan|jawapan) (?:daripada )?(?:juruteknik|sokongan teknikal)$/u,
 id:/^saya masih menunggu (?:jawaban|balasan) (?:dari )?(?:teknisi|dukungan teknis)$/u,
 vi:/^tôi vẫn (?:đang )?(?:đợi|chờ) (?:phản hồi|trả lời) (?:từ|của) (?:kỹ thuật viên|bộ phận kỹ thuật)$/u
};
function shortLocale(value,map){
 if(!value||value.length>180||/[\r\n]/u.test(value))return '';
 const s=value.normalize('NFKC').toLowerCase().replace(/[’‘]/gu,"'").replace(/\s+/gu,' ').trim().replace(/[.!?。！？।؟۔]+$/u,'').trim();
 return Object.keys(map).find(lang=>map[lang].test(s))||'';
}
const storeLocale=value=>shortLocale(value,stores),waitingLocale=value=>shortLocale(value,waiting);
const oversizeDraft={
 en:'The video is too large to process here. Could you send a shorter clip, a screenshot or a short description of what you need?',
 zh:'视频过大，暂时无法处理。方便发一段短视频、截图，或用文字简单说明需求吗？',
 es:'El vídeo es demasiado grande para procesarlo aquí. ¿Podría enviar un vídeo más corto, una captura de pantalla o una breve descripción?',
 fr:'La vidéo est trop volumineuse. Pourriez-vous envoyer un extrait plus court, une capture d’écran ou une brève description de votre demande ?',
 pt:'O vídeo é muito grande. Poderia enviar um trecho mais curto, uma captura de tela ou uma breve descrição do que precisa?',
 ar:'حجم الفيديو كبير ولا يمكن معالجته هنا. هل يمكنك إرسال مقطع أقصر أو لقطة شاشة أو وصف مختصر لطلبك؟',
 bn:'ভিডিওটি খুব বড় হওয়ায় এখানে প্রক্রিয়া করা যাচ্ছে না। ছোট একটি ভিডিও, স্ক্রিনশট বা আপনার প্রয়োজনের সংক্ষিপ্ত বিবরণ পাঠাবেন কি?',
 ne:'भिडियो निकै ठूलो भएकाले यहाँ हेर्न सकिएन। कृपया छोटो भिडियो, स्क्रिनसट वा आफ्नो आवश्यकताको छोटो विवरण पठाउन सक्नुहुन्छ?',
 ms:'Video ini terlalu besar untuk diproses. Boleh hantarkan klip yang lebih pendek, tangkapan skrin atau penerangan ringkas tentang keperluan anda?',
 id:'Video ini terlalu besar untuk diproses. Bisakah Anda mengirim klip yang lebih pendek, tangkapan layar, atau penjelasan singkat tentang kebutuhan Anda?',
 vi:'Video quá lớn nên không thể xử lý tại đây. Bạn có thể gửi đoạn video ngắn hơn, ảnh chụp màn hình hoặc mô tả ngắn về nhu cầu của mình không?'
};
module.exports={storeLocale,waitingLocale,oversizeDraft};
