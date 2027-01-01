'use strict';
const {storeLocale,waitingLocale}=require('./customer-context.cjs');
const {detailed,focusText}=require('./business-brief.cjs');
const {start,advance,startFromMessage,splitProductQuantity,reuseKnown,explicitProduct,purchaseList,startPurchaseList}=require('./flows.cjs');
const {active:inSchedule}=require('./reply-policy.cjs');
const {localized,localDigits}=require('./localization.cjs');
const {specialRequest,requestsEmail,dealerReply,pendingReply}=require('./special-requests.cjs');
const {templateLocaleCopy,quickSalesReply}=require('./sales-templates.js');
const {dealerDisclaimer,dealerApplicationQuestion,distributorTypo,explicitRequestRole,mixedSalesSupport,catalogueRequest,isCatalogueRule}=require('./rules.cjs');
const {contractorProfile,projectScope,isHelloVariant,productInterest,briefRole,businessContext,echoedQuote,onlyCatalogue,asksForPerson,mentionsEquipment,faultReport,buyingRequest,commercialBrief,directSampleOrder,manufacturingPartner}=require('./intent-evidence.cjs');
const {receptionText,specialField}=require('./reception-presentation.cjs');
const norm=s=>localDigits(String(s??'').normalize('NFKC')).trim().toLowerCase();
const label=(r,lang)=>String(localized(r,lang,'label')||r.intent||'').replace(/[\r\n\t]+/g,' ').trim().slice(0,100);
const special=r=>['welcome','fallback'].includes(r.mode);
// Built-in prompts and explicitly configured language variants use local text.
const copy={
 bn:["হ্যালো! আমরা কীভাবে আপনাকে সাহায্য করতে পারি?","অনুগ্রহ করে একটি বিকল্প বেছে নিন।","কোন বিকল্পটি আপনার প্রয়োজনের সঙ্গে মেলে?","নম্বর দিয়ে উত্তর দিন অথবা আপনার প্রয়োজন জানান।","ছবি পাঠানোর জন্য ধন্যবাদ। আমরা কীভাবে সাহায্য করতে পারি?","পণ্যের ছবির জন্য ধন্যবাদ। আপনি কি মূল্য জানতে চান, নাকি পণ্যের তথ্য চান?","ছবির জন্য ধন্যবাদ। আপনার কি প্রযুক্তিগত সহায়তা নাকি পণ্যের তথ্য প্রয়োজন?","অনুগ্রহ করে আপনার প্রয়োজন জানান।"],
 ne:["नमस्कार! हामी तपाईंलाई कसरी सहयोग गर्न सक्छौँ?","कृपया उपलब्ध विकल्प छान्नुहोस्।","यीमध्ये कुन विकल्प तपाईंको आवश्यकतासँग मिल्छ?","नम्बर लेखेर जवाफ दिनुहोस् वा आफ्नो आवश्यकता बताउनुहोस्।","तस्बिर पठाउनुभएकोमा धन्यवाद। हामी कसरी सहयोग गर्न सक्छौँ?","उत्पादनको तस्बिरका लागि धन्यवाद। तपाईंलाई मूल्य विवरण वा उत्पादनको जानकारी चाहिन्छ?","तस्बिरका लागि धन्यवाद। तपाईंलाई प्राविधिक सहायता वा उत्पादनको जानकारी चाहिन्छ?","कृपया आफ्नो आवश्यकता बताउनुहोस्।"],
 ms:["Helo! Bagaimanakah kami boleh membantu anda?","Sila pilih pilihan yang tersedia.","Antara pilihan ini, yang manakah paling sesuai dengan keperluan anda?","Balas dengan nombor atau nyatakan keperluan anda.","Terima kasih atas gambar tersebut. Bagaimanakah kami boleh membantu?","Terima kasih atas gambar produk. Adakah anda memerlukan sebut harga atau maklumat produk?","Terima kasih atas gambar tersebut. Adakah anda memerlukan sokongan teknikal atau maklumat produk?","Sila nyatakan keperluan anda."],
 id:["Halo! Apa yang bisa kami bantu?","Silakan pilih opsi yang tersedia.","Opsi mana yang paling sesuai dengan kebutuhan Anda?","Balas dengan nomor atau jelaskan kebutuhan Anda.","Terima kasih atas gambarnya. Apa yang bisa kami bantu?","Terima kasih atas foto produk. Apakah Anda memerlukan penawaran harga atau informasi produk?","Terima kasih atas gambarnya. Apakah Anda memerlukan dukungan teknis atau informasi produk?","Silakan jelaskan kebutuhan Anda."],
 vi:["Xin chào! Chúng tôi có thể giúp gì cho bạn?","Vui lòng chọn một lựa chọn có sẵn.","Lựa chọn nào phù hợp nhất với nhu cầu của bạn?","Hãy trả lời bằng số hoặc mô tả nhu cầu của bạn.","Cảm ơn bạn đã gửi hình ảnh. Chúng tôi có thể giúp gì cho bạn?","Cảm ơn bạn đã gửi ảnh sản phẩm. Bạn cần báo giá hay thông tin sản phẩm?","Cảm ơn bạn đã gửi hình ảnh. Bạn cần hỗ trợ kỹ thuật hay thông tin sản phẩm?","Vui lòng mô tả nhu cầu của bạn."],
 en:['Hello! How can we help you?','Please choose an available option.','Which of these best describes what you need?','Reply with a number or tell us what you need.','Thank you for sharing the image. How can we help you?','Thank you for the product image. Would you like a quote or other product information?','Thank you for the image. Do you need technical support or product information?','Please tell us what you need.'],
 zh:['您好！请问需要什么帮助？','请选择有效选项。','请确认您需要哪项服务？','请回复序号，或直接描述您的需求。','感谢您发送图片，请问需要什么帮助？','感谢您发送产品图片，请问需要报价还是产品资料？','感谢您发送图片，请问需要技术支持还是产品资料？','请告诉我们您的需求。'],
 es:['¡Hola! ¿En qué podemos ayudarle?','Elija una opción disponible.','¿Cuál de estas opciones describe mejor lo que necesita?','Responda con un número o cuéntenos qué necesita.','Gracias por la imagen. ¿En qué podemos ayudarle?','Gracias por la imagen del producto. ¿Desea una cotización o información del producto?','Gracias por la imagen. ¿Necesita soporte técnico o información del producto?','Cuéntenos qué necesita.'],
 fr:['Bonjour ! Comment pouvons-nous vous aider ?','Veuillez choisir une option disponible.','Quelle option correspond le mieux à votre besoin ?','Répondez par un numéro ou décrivez votre besoin.','Merci pour votre image. Comment pouvons-nous vous aider ?','Merci pour la photo du produit. Souhaitez-vous un devis ou des informations sur le produit ?','Merci pour votre image. Avez-vous besoin d’une assistance technique ou d’informations sur le produit ?','Dites-nous ce dont vous avez besoin.'],
 pt:['Olá! Como podemos ajudar?','Escolha uma opção disponível.','Qual destas opções descreve melhor o que você precisa?','Responda com um número ou diga o que precisa.','Obrigado pela imagem. Como podemos ajudar?','Obrigado pela imagem do produto. Deseja uma cotação ou informações sobre o produto?','Obrigado pela imagem. Precisa de suporte técnico ou informações sobre o produto?','Diga-nos o que precisa.'],
 ar:['مرحبًا! كيف يمكننا مساعدتك؟','يرجى اختيار خيار متاح.','أي من هذه الخيارات يصف احتياجك بشكل أفضل؟','يرجى الرد برقم أو توضيح ما تحتاجه.','شكرًا لإرسال الصورة. كيف يمكننا مساعدتك؟','شكرًا لصورة المنتج. هل تريد عرض سعر أم معلومات عن المنتج؟','شكرًا للصورة. هل تحتاج إلى دعم فني أم معلومات عن المنتج؟','يرجى توضيح ما تحتاجه.']
};
// Recognize standalone language requests without swallowing business details.
const languageNames={
 en:'english|英语|英文|ইংরেজি|الإنجليزية|inglés|anglais|inglês',bn:'bengali|bangla|বাংলা(?:য়|য়|তে)?|孟加拉语',ne:'nepali|नेपाली(?:मा)?|尼泊尔语',
 ar:'arabic|العربية|عربي|阿拉伯语',zh:'chinese|mandarin|中文|普通话',es:'spanish|español|西班牙语',fr:'french|français|法语',pt:'portuguese|português|葡萄牙语',ms:'malay|bahasa melayu|马来语',id:'indonesian|bahasa indonesia|印尼语',vi:'vietnamese|tiếng việt|越南语'
};
function requestedLanguage(message){
 const lines=norm(message).split(/\n+/u).map(x=>x.trim()).filter(Boolean);
 if(!lines.length||lines.slice(0,-1).some(x=>!isGreeting(x)&&!isAcknowledgement(x)))return '';
 const input=lines.at(-1).replace(/[.!?。！？،؟।]+$/u,'').trim();
 if(input.length>120)return '';
 const chatRequest=input.replace(/^(?:u can|can u|you can) (?=talk |speak |chat |communicate )/u,'can you ')
  .replace(/\bmanderin\b/u,'mandarin').replace(/^please[ ,]+(?=(?:can|could|would) (?:you|we) )/u,'').replace(/ (?:to|for) (?:chat(?:ting)?|talk(?:ing)?|speak(?:ing)?) with me(?=,? please$|$)/u,'').replace(/, please$/u,' please');
 for(const [lang,names] of Object.entries(languageNames)){
  if(new RegExp('^(?:(?:(?:can|could|would) (?:you|we) )?(?:please )?(?:(?:speak|talk|reply|respond|chat|communicate) (?:to me )?(?:in )?|use )|in )?(?:'+names+')(?: please)?$','u').test(chatRequest))return lang;
 }
 if(/^(?:ভাই[,، ]+)?(?:দয়া করে |দয়া করে )?বাংলা(?:য়|য়|তে)? (?:বলুন|বলেন|বলো|লিখুন|লিখেন|কথা বলুন|উত্তর দিন|কথা বলেন)$/u.test(input))return 'bn';
 if(/^(?:please )?(?:b(?:hai|haiya)[, ]+)?bangla(?: te| e)? (?:bolen|bolun|bolo)$/u.test(input))return 'bn';
 if(/^(?:कृपया )?नेपालीमा (?:बोल्नुहोस्|भन्नुहोस्|लेख्नुहोस्|जवाफ दिनुहोस्)$/u.test(input))return 'ne';
 if(/^(?:من فضلك )?(?:(?:تحدث|تكلم|رد|أجب|اكتب) )?بالعربية(?: من فضلك)?$/u.test(input))return 'ar';
 if(/^(?:麻烦|请)?(?:用|说|讲)(中文|普通话|英文|英语|孟加拉语|尼泊尔语|阿拉伯语|西班牙语|法语|葡萄牙语|越南语|马来语|印尼语)(?:回复|沟通|说|讲|回答)?(?:吧|可以吗|好吗)?$/u.test(input)){
  const name=input.match(/中文|普通话|英文|英语|孟加拉语|尼泊尔语|阿拉伯语|西班牙语|法语|葡萄牙语|越南语|马来语|印尼语/u)[0];return requestedLanguage(name);
 }
 for(const [lang,re] of Object.entries({
  es:/^(?:por favor[, ]+)?(?:habla|hable|escribe|escriba|responde|responda|puedes hablar|puede hablar) en español(?:[, ]+por favor)?$/u,
  fr:/^(?:parlez|parle|répondez|réponds|écrivez|écris) en français(?:[, ]+s'il vous plaît)?$/u,
  pt:/^(?:por favor[, ]+)?(?:fale|fala|responda|escreva|pode falar) em português(?:[, ]+por favor)?$/u,
  ms:/^(?:sila |tolong )?(?:balas|jawab|cakap|tulis) (?:dalam )?bahasa melayu$/u,
  id:/^(?:tolong )?(?:balas|jawab|bicara|tulis) (?:dalam )?bahasa indonesia$/u,
  vi:/^(?:vui lòng |xin )?(?:nói|trả lời|viết) (?:bằng )?tiếng việt$/u
 }))if(re.test(input))return lang;
 return '';
}
function language(message,previous){
 const input=norm(message),requested=requestedLanguage(input);
 if(requested)return requested;
 const locale=storeLocale(input)||waitingLocale(input);if(locale)return locale;
 const holiday=holidayLanguage(message,previous);if(holiday)return holiday;
 // A short English greeting or acknowledgement does not reset a switched
 // conversation; an actual English request (or explicit language choice) can.
 if(previous&&Object.hasOwn(copy,previous)&&(isAcknowledgement(input)||isHelloVariant(input)||/^(?:hi|hello|hey)[.!?\s]*$/u.test(input)))return previous;
 if(/\p{Script=Han}/u.test(input))return 'zh';
 if(/\p{Script=Arabic}/u.test(input))return 'ar';
 if(/\p{Script=Bengali}/u.test(input))return 'bn';
 // Devanagari is shared with Hindi; Nepali is the supported script fallback.
 if(/\p{Script=Devanagari}/u.test(input))return 'ne';
 // Malay and Indonesian share many words; prefer distinctive cues and
 // retain the prior language on ambiguous shared vocabulary.
 if(/(?:^|[^\p{L}])(?:xin chào|cảm ơn|bao nhiêu|báo giá|hỗ trợ kỹ thuật|bảo hành|không cần|không hoạt động|đặt hàng|mua hàng|danh mục(?: sản phẩm)?|đại lý|nhà phân phối|tài liệu kỹ thuật|bảng thông số|tờ rơi sản phẩm|đặt lại|mật khẩu|hủy liên kết|huỷ liên kết)(?=$|[^\p{L}])/u.test(input))return 'vi';
 if(/(?:^|[^\p{L}])(?:selamat pagi|selamat petang|sebut harga|sokongan teknikal|penghantaran|pengedar|boleh|mahu|mesej|kata laluan|set semula|nyahpaut|nak beli|helaian data|spesifikasi teknikal)(?=$|[^\p{L}])/u.test(input))return 'ms';
 if(/(?:^|[^\p{L}])(?:selamat siang|selamat sore|penawaran harga|dukungan teknis|ongkos kirim|pengiriman|garansi|silakan|butuh|mau|pesan suara|kata sandi|atur ulang|pengaturan ulang|putuskan tautan|ingin membeli|pembelian|lembar data|spesifikasi teknis|distribusi)(?=$|[^\p{L}])/u.test(input))return 'id';
 if(/(?:^|[^\p{L}])(?:harga|katalog|terima kasih|halo|beli|membeli|brosur)(?=$|[^\p{L}])/u.test(input))return ['ms','id'].includes(previous)?previous:'id';
 if(/(?:^|[^\p{L}])(?:olá|obrigad[oa]|bom dia|boa tarde|gostaria|preciso de|cotação|preço|quanto custa|não quero|suporte técnico|senha|resetar|redefinir|não funciona|garantia|catálogo de produtos|folheto|distribuição|revendedor)(?=$|[^\p{L}])/u.test(input))return 'pt';
 if(/(?:^|[^\p{L}])(?:bonjour|bonsoir|merci|je voudrais|s'il vous plaît|devis|combien ça coûte|frais de livraison|assistance technique|mot de passe|réinitialiser|reinitialiser|désassocier|desassocier|dissocier|ne fonctionne pas|achat|acheter|revendeur|distributeur|catalogue (?:de )?produits|brochure produit|fiche technique|prix)(?=$|[^\p{L}])/u.test(input))return 'fr';
 if(/(?:^|[^\p{L}])(?:hola|buenos días|buenas tardes|gracias|quisiera|necesito|cotización|precio|soporte técnico|contraseña|contrasena|restablecer|reiniciar|no funciona|garantía|precios|folleto|distribución)(?=$|[^\p{L}])/u.test(input))return 'es';
 // Recover from a prior language guess when the customer writes a full English sentence.
 if(/\b(?:i (?:like to|am looking for|am interested in|work (?:as|with)|installed|also repair|don['’]t understand)|i['’]d like to|(?:be|become) your (?:dealer|distributor|partner))\b/u.test(input))return 'en';
 if(/^(?:hi|hello|hey|good morning|good afternoon|good evening)(?:[.!?\s]|$)/u.test(input)||/(?:^|[^\p{L}])(?:i (?:need|want|would like)|how much|please (?:send|quote|help|provide)|thank you|can you|could you|not working)(?=$|[^\p{L}])/u.test(input))return 'en';
 // Shared short words cannot uniquely identify the language. Keep the
 // customer's established language when compatible, otherwise use a stable fallback.
 if(/(?:^|[^\p{L}])(?:catálogo|catalogo|comprar|compra|distribuidor|desvincular|ficha técnica|ficha tecnica)(?=$|[^\p{L}])/u.test(input))return ['es','pt'].includes(previous)?previous:'es';
 if(/(?:^|[^\p{L}])garantie(?=$|[^\p{L}])/u.test(input))return previous&&Object.hasOwn(copy,previous)?previous:'fr';
 return Object.hasOwn(copy,previous)?previous:'en';
}
// An exact, generic Chinese price opener can be ad prefill. Cross-check it
// against identifiable English ad copy; a phone prefix never proves language.
function adPrefillReplyLanguage(message,{first,ad,previousLanguage,region}={}){
 if(!first||ad?.type!=='ad'||previousLanguage||['CN','HK','MO','TW'].includes(region))return '';
 const input=norm(message).replace(/[\s!?。！]+$/u,'');
 if(!/^(?:请问[，, ]*)?(?:(?:能|可以)(?:帮我|帮忙)(?:查看|看|查)(?:一下)?(?:一件|某件)?(?:商品|产品)的价格吗|我想了解(?:一件|某件)?(?:商品|产品)的价格)$/u.test(input))return '';
 const headline=norm(ad.headline);
 if(!headline||!/^[-a-z0-9 .'’/,:&!()]+$/iu.test(headline)||language(headline,'')!=='en')return '';
 return /\b(?:looking for|wanted|become (?:a|our)|buy (?:our|from)|shop (?:now|our)|request a quote|wholesale prices)\b/iu.test(headline)?'en':'';
}
// Whole-message wishes only. Dates, numbers, product names, offers and
// requests must stay with the business router, even on a holiday.
const holidayWishes=[
 ['en',/^(?:hi |hello )?(?:wishing you (?:and your family )?a )?(?:merry christmas(?: and (?:a )?happy new year)?|happy (?:new year|holidays)|season['’]s greetings|eid mubarak|happy diwali)(?: (?:to you(?: and your family)?|everyone|too))?$/u,'Thank you for your wishes! Wishing you and your family all the best.'],
 ['zh',/^(?:祝(?:你|您|大家)?(?:和家人)?)?(?:新年快乐|元旦快乐|春节快乐|新春快乐|圣诞快乐|节日快乐|恭喜发财)(?: 万事如意)?$/u,'谢谢您的祝福！也祝您和家人节日快乐，万事如意！'],
 ['es',/^(?:feliz año nuevo|feliz navidad(?: y próspero año nuevo)?|felices fiestas)$/u,'¡Muchas gracias! Le deseamos lo mejor a usted y a su familia.'],
 ['fr',/^(?:bonne année|joyeux noël|bonnes fêtes)$/u,'Merci pour vos vœux ! Tous nos meilleurs vœux à vous et à votre famille.'],
 ['pt',/^(?:feliz ano novo|feliz natal|boas festas)$/u,'Agradecemos os votos! Tudo de bom para você e sua família.'],
 ['ar',/^(?:سنة جديدة سعيدة|عام سعيد|كل عام وأنتم بخير|عيد مبارك)$/u,'شكرًا على التهنئة، وكل عام وأنتم بخير!'],
 ['bn',/^(?:শুভ নববর্ষ|শুভ নতুন বছর|ঈদ মোবারক)$/u,'শুভেচ্ছার জন্য ধন্যবাদ! আপনাকে ও আপনার পরিবারকেও শুভেচ্ছা।'],
 ['ne',/^(?:नयाँ वर्षको शुभकामना|नव वर्षको शुभकामना)$/u,'धन्यवाद! तपाईं र तपाईंको परिवारलाई पनि हार्दिक शुभकामना।'],
 ['vi',/^chúc mừng năm mới$/u,'Cảm ơn lời chúc của bạn! Chúc bạn và gia đình mọi điều tốt đẹp.'],
 ['ms',/^(?:selamat tahun baru|selamat hari raya|selamat hari natal)$/u,'Terima kasih atas ucapan anda! Semoga anda dan keluarga sentiasa bahagia.'],
 ['id',/^selamat natal$/u,'Terima kasih atas ucapannya! Semoga Anda dan keluarga selalu bahagia.']
];
function holidayLanguage(message,previous){
 if(!message||message.length>180)return '';
 const phrase=message.normalize('NFKC').toLowerCase().replace(/[\p{Extended_Pictographic}\uFE0F\u200D!,，。¡！.،।\s]+/gu,' ').trim()
  .replace(/^20[2-9]\d\s*/u,'').replace(/\s*20[2-9]\d$/u,'');
 const lang=holidayWishes.find(([,pattern])=>pattern.test(phrase))?.[0];
 return lang==='ms'&&previous==='id'?'id':lang||'';
}
function holidayReply(lang){
 const reply=(holidayWishes.find(([code])=>code===lang)||holidayWishes[0])[2],intent='节日问候';
 return {rule:{intent},match:{intent,reply},plan:{reply,mediaId:'',state:null,fields:[],done:true,handoff:false,sideReply:true},reason:{kind:'holiday_greeting'}};
}
function isGreeting(message){
 return !!holidayLanguage(message)||isHelloVariant(message)||/^(?:hi(?: vai| bhai)?|hello|hey|good morning|good afternoon|good evening|how are you(?: doing)?|how(?: is|[’\x27]s) it going|how are things|hola|(?:hola[, ]+)?(?:buenos d[ií]as|buen d[ií]a|buenas tardes|buenas noches)|bonjour|bonsoir|olá|bom dia|boa tarde|你好|您好|selamat pagi|selamat petang|selamat siang|selamat sore|halo|xin chào|مرحبا|مرحبًا|السلام عليكم|হ্যালো|নমস্কার|আসসালামু আলাইকুম|नमस्कार|नमस्ते|नमस्ते जी|سلام|السلام علیکم)[!！.。?？\s]*$/u.test(norm(message));
}
function isAcknowledgement(message){
 return /^(?:thanks(?: a lot)?|thank u|thank you(?: very much)?|ok(?:ay)?|got it|understood|noted|well noted|acknowledged|received|thx|ty|alright|明白|知道了|谢谢(?:你|您)?|好的|收到|明白了|merci(?: beaucoup)?|d'accord|gracias|muchas gracias|entendido|obrigad[oa]|entendi|terima kasih|baik|cảm ơn|đã hiểu|شكرا|شكرًا|تمام|ধন্যবাদ|ঠিক আছে|ठीक छ|धन्यवाद|ठीक है|शुक्रिया|شکریہ|ٹھیک ہے)[!！.。?\s]*$/iu.test(norm(message));
}
// Only exact, standalone acknowledgments are quiet. Questions and substantive
// words following an acknowledgment must still reach the normal notification path.
function isPeerAwayReply(message){
 const value=norm(message).replace(/[’]/g,"'").replace(/\s+/gu,' ').replace(/[.!。！]+$/u,'');
 return /^thank you for your message[.!] ?(?:we're|we are) unavailable right now,? but will respond as soon as possible$/u.test(value);
}
function isQuietAcknowledgement(message){
 const input=norm(message).replace(/[’]/g,"'").replace(/\s+/gu,' ');
 if(!input||input.length>100||/[?؟]/u.test(input))return false;
 if(/^(?:[👍👌]\uFE0F?[🏻-🏿]?[ !.。…]*)+$/u.test(input))return true;
 const text=input.replace(/(?:\s*[👍👌]\uFE0F?[🏻-🏿]?\s*)+$/u,'').trim().replace(/[!。.…\s]+$/u,'');
 if(/^(?:ok(?:ay)?|noted|got it) (?:thanks|thank you|thx|ty)$/u.test(text)||/^(?:好的|好|收到|明白)(?:谢谢|感谢)$/u.test(text))return true;
 const pieces=text.split(/[,;、]+/u).map(x=>x.trim()).filter(Boolean);
 return pieces.length>0&&pieces.length<=4&&pieces.every(isAcknowledgement);
}
function switchRequest(message){
 const input=norm(message).replace(/[’]/g,"'");
 if(/^(?:back to (?:the )?menu|return to (?:the )?menu|show (?:the )?menu|返回(?:业务)?目录|返回菜单|volver al menú|retour au menu|voltar ao menu|kembali ke menu|trở về menu|quay lại menu)[.!?。！\s]*$/u.test(input))return {menu:true};
 const prefix=/^(?:actually[,\s]+(?:i (?:need|want|would like)(?: to)?\s+)|instead[,\s]+(?:i (?:need|want|would like)(?: to)?\s+)?|(?:i )?(?:changed my mind|change my request)[,:;\s]+(?:i (?:need|want)\s+)?|(?:我)?(?:改为|改成|改问|改咨询|改一下需求[，,:：\s]*|现在想咨询|其实我想(?:问|咨询)?)[，,:：\s]*|en realidad[,\s]+(?:necesito|quiero)\s+|en fait[,\s]+(?:je veux|je voudrais)\s+|na verdade[,\s]+(?:preciso de|quero)\s+)/u;
 const m=input.match(prefix);return m?{text:input.slice(m[0].length).trim(),explicit:/^(?:instead|(?:i )?chang(?:ed my mind|e my request)|(?:我)?改)/u.test(input)}:null;
}
function eligible(rule,clock){return !!rule&&rule.enabled!==false&&rule.menu!==false&&!special(rule)&&inSchedule(rule.schedule,clock);}
function directory(matcher,clock,ids=null,lang='en'){
 const seen=new Set(),items=[];
 for(const rule of matcher.menu(clock)){
  if(ids&&!ids.has(rule.id))continue;
  const name=label(rule,lang),key=norm(name);if(!key||seen.has(key))continue;
  seen.add(key);items.push({id:rule.id,label:name});if(items.length===20)break;
 }
 return items;
}
function menuCopy(matcher,clock,lang){
 const words=copy[lang]||copy.en,setting=matcher.presentation;
 return {
  welcome:receptionText(setting,lang,'welcome',String(localized(matcher.welcome(clock),lang,'reply')||words[0]).trim().slice(0,1200)),
  invalid:receptionText(setting,lang,'invalid',words[1]),
  prompt:receptionText(setting,lang,'prompt',words[3]),
  clarify:words[2]
 };
}
function specialCopy(matcher,result,lang){
 if(!result)return null;
 const field=specialField(result.kind,result.intent),reply=receptionText(matcher.presentation,result.lang||lang,field,result.reply);
 return reply===result.reply?result:{...result,reply,custom:true};
}
function localCopy(matcher,lang,index,country='',code=''){
 const key=index===0?'local_unknown':index===2?'local_known':'';
 return receptionText(matcher.presentation,lang,key,dealerReply(lang,index,country,code));
}
function guide(matcher,clock,account,retry=false,candidates=null,lang='en',intro=''){
 const ids=candidates&&new Set(candidates.map(r=>r.id)),filtered=ids?directory(matcher,clock,ids,lang):[];
 const items=filtered.length>=2?filtered:directory(matcher,clock,null,lang);if(!items.length)return null;
 const words=menuCopy(matcher,clock,lang);
 const list=items.map((item,i)=>(i+1)+'. '+item.label).join('\n');
 const reply=[candidates?words.clarify:retry?words.invalid:intro||words.welcome,list,words.prompt].join('\n\n');
 return {rule:{intent:'业务目录'},match:{intent:'业务目录',reply},plan:{reply,mediaId:'',state:{menu:items,account,lang,expires:clock+30*60000},fields:[],done:false,handoff:false,menu:true}};
}
const adCopy={"en":["Which option best describes your needs?","Buy products","Become a distributor"],"zh":["您好，请问您是想采购产品，还是成为我们的代理商？","采购产品","代理合作"],"ms":["Adakah anda ingin membeli produk atau menjadi pengedar kami?","Membeli produk","Menjadi pengedar"],"id":["Apakah Anda ingin membeli produk atau menjadi distributor kami?","Membeli produk","Menjadi distributor"],"vi":["Bạn muốn mua sản phẩm hay trở thành đại lý của chúng tôi?","Mua sản phẩm","Trở thành đại lý"],"es":["¿Desea comprar productos o convertirse en nuestro distribuidor?","Comprar productos","Ser distribuidor"],"fr":["Souhaitez-vous acheter des produits ou devenir notre distributeur ?","Acheter des produits","Devenir distributeur"],"pt":["Você deseja comprar produtos ou se tornar nosso distribuidor?","Comprar produtos","Ser distribuidor"],"ar":["هل ترغب في شراء المنتجات أم أن تصبح موزعًا لدينا؟","شراء المنتجات","أن تصبح موزعًا"],"bn":["আপনি কি পণ্য কিনতে চান, নাকি আমাদের পরিবেশক হতে চান?","পণ্য কিনতে চাই","পরিবেশক হতে চাই"],"ne":["तपाईं उत्पादन किन्न चाहनुहुन्छ कि हाम्रो वितरक बन्न चाहनुहुन्छ?","उत्पादन किन्न","वितरक बन्न"]};
function adGuide(rules,clock,account,lang,draft){
 const words=lang==='en'&&rules.every(r=>r.receptionMode==='quick')?[adCopy.en[0],'Purchase','Become distributor/dealer']:(adCopy[lang]||adCopy.en),items=rules.map((rule,i)=>({id:rule.id,label:words[i+1]}));
 const reply=[words[0],...items.map((item,i)=>(i+1)+'. '+item.label),(copy[lang]||copy.en)[3]].join('\n');
 return {rule:{intent:'广告销售接待'},match:{intent:'广告销售接待',reply},reason:{kind:'ad_choice'},plan:{reply,mediaId:'',state:{menu:items,adChoice:true,account,lang,expires:clock+30*60000,...(draft?{purchaseDraft:draft}:{})},fields:[],done:false,handoff:false,menu:true}};
}
// Explicit requests for our contact address only; never interpret a
// customer's own email, a quoted address, or unrelated email problems as a request.
// A successful sales completion with an attachment permits one short
// follow-up, never another attachment or another round of data collection.
const FOLLOWUP_MS=10*60000;
function postAttachmentState(rule,plan,account,lang,clock){
 if(rule?.receptionMode==='quick'||!plan?.done||!plan.handoff||!plan.mediaId||plan.sideReply||!/^(?:purchase|distributor|oem\/odm|采购订购|采购询价|代理合作)$/iu.test(String(rule?.intent||'').trim()))return null;
 return {postAttachment:true,account,intent:rule.intent,lang:lang||'en',expires:clock+FOLLOWUP_MS};
}
function postAttachmentRoute(matcher,message,state,clock,lang,phoneCountry='',phoneCountryCode=''){
 const intent=state.intent||'Sales',rule={intent};
 if(clock>=state.expires)return {rule,match:{intent,reply:''},plan:{reply:'',mediaId:'',state:null,fields:[],done:true,handoff:true,sideReply:true,postAttachment:true},reason:{kind:'post_attachment',expired:true}};
 const special=specialCopy(matcher,specialRequest(message,lang),lang);
 if(special?.kind==='location'||special?.kind==='local_dealer'){
  const country=String(phoneCountry||'').trim().slice(0,80),fields=[{field:'Customer location request',value:'Check for a suitable local distributor'}];
  if(special.place)fields.unshift({field:'Requested dealer location',value:special.place});
  if(country)fields.push({field:'Phone country (unconfirmed)',value:country});
  const reply=localCopy(matcher,special.lang||lang,special.place||country?2:0);
  const localIntent='Local distributor inquiry';
  return {rule:{intent:localIntent},match:{intent:localIntent,reply},plan:{reply,mediaId:'',state:null,fields,done:true,handoff:true,sideReply:true,postAttachment:true,dealerLocation:true},reason:{kind:'post_attachment',followup:'local_dealer'}};
 }
 const clauses=norm(message).split(/[,，;；]+/u).filter(x=>x.trim());
 const thanks=isAcknowledgement(message)||clauses.length>1&&clauses.every(isAcknowledgement);
 const reply=clock>=state.expires?'':special&&['email','website','headquarters','support_contact','contact_details','special_followup','technical_parameters'].includes(special.kind)?special.reply:thanks?(templateLocaleCopy[lang]?.[5]||'Thank you. Our team will follow up.'):pendingReply(lang);
 return {rule,match:{intent,reply},plan:{reply,mediaId:'',state:null,fields:[],done:true,handoff:true,sideReply:true,postAttachment:true},reason:{kind:'post_attachment'}};
}
// The live queue and both previews must agree on which local decisions
// are eligible for review. Callers separately enforce consent and state.
function semanticMode(matcher,message,clock,reason,preferSemantic){
 if(reason?.recognizedIntent||dealerDisclaimer(message))return '';
 if(['ad_wait','menu_wait'].includes(reason?.kind)){
  // Only review substantive free text after a delivered ad menu. Never let
  // semantics override a local selection, explicit request or rule conflict.
  const text=norm(message).replace(/[.!?。，！？،؟\s]+$/u,'').trim();
  if(!/\p{L}.*\p{L}/su.test(text)||text.length<3||isGreeting(text)||isAcknowledgement(text)||isQuietAcknowledgement(text)||isPeerAwayReply(text)||
    /\b(?:not interested|no need|not looking for|(?:do not|don['’]?t|never) (?:want|need|wish|intend))\b|不感兴趣|不想|不需要|无意/u.test(text)||
    /^(?:yes|yeah|yep|no|nope|sure|maybe|both|neither|interested|(?:i['’]?m|i am) interested|option\s*\d+|是的?|好的?|可以|都要|感兴趣|oui|non|sí|sim|نعم|لا|হ্যাঁ|না)$/u.test(text))return '';
  if(/^[1-9]\d{0,4}\s*(?:pcs?|pieces?|units?|pic|台|个|套)$/u.test(text))return '';
  if(explicitRequestRole(message)||/^(?:https?:\/\/\S+|\S+@\S+|(?:tel|phone|whatsapp)\s*[:+ .\d-]+)$/iu.test(text))return '';
  const decision=matcher.decide(message,clock);
  return decision.match||decision.candidates.length?'':reason.kind==='ad_wait'?'ad':'menu';
 }
 if(message.trim().length<5||isGreeting(message)||isAcknowledgement(message)||!/\p{L}/u.test(message)||
    /^(?:https?:\/\/\S+|\S+@\S+|(?:tel|phone|whatsapp)\s*[:+ .\d-]+)$/iu.test(message.trim()))return '';
 if(preferSemantic&&reason?.kind==='explicit_request'&&reason.role==='support'){
  return mixedSalesSupport(message)&&matcher.quickFor('purchase',message,clock)?'mixed':'';
 }
 if(reason&&!['directory','fallback','match','conflict'].includes(reason.kind))return '';
 // A disabled or excluded partner rule must not fall back to an AI support reply.
 if(explicitRequestRole(message)==='distributor')return '';
 const decision=matcher.decide(message,clock);
 if(!decision.match&&!decision.candidates.length)return !reason||['directory','fallback'].includes(reason.kind)?'unmatched':'';
 if(!preferSemantic)return '';
 if(decision.match?.intent==='Support'&&/^(?:(?:hi|hello|good morning|good afternoon|good evening)[, ]+)?support[.!? ]*$/u.test(norm(message)))return '';
 const quick=rule=>rule?.receptionMode==='quick'&&rule.mode==='contains';
 const eligible=reason?.kind==='match'&&quick(matcher.find(decision.match?.id))||
  reason?.kind==='conflict'&&decision.candidates.length&&decision.candidates.every(quick);
 if(!eligible)return '';
 return mixedSalesSupport(message)?'mixed':'quick';
}
// Only business routes can conflict. A quantity, contact detail, side reply
// or operator message must never be interpreted as a second business.
const businesses=['Support','Purchase','Distributor','OEM/ODM'];
const confirmationCopy={
 en:['Which can we help you with first?','Technical support','Buying products','Becoming a distributor'],
 zh:['请确认您希望优先处理哪一项？','技术支持','采购产品','申请成为代理商'],
 bn:['আপনি প্রথমে কোন বিষয়ে সহায়তা চান?','প্রযুক্তিগত সহায়তা','পণ্য কেনা','পরিবেশক হতে চাই'],
 ne:['पहिले कुन विषयमा सहयोग चाहनुहुन्छ?','प्राविधिक सहायता','उत्पादन खरिद','वितरक बन्ने'],
 ar:['بماذا نساعدك أولاً؟','الدعم الفني','شراء المنتجات','أن تصبح موزعًا'],
 es:['¿En qué podemos ayudarle primero?','Soporte técnico','Comprar productos','Ser distribuidor'],
 fr:['Quel sujet souhaitez-vous traiter en premier ?','Assistance technique','Acheter des produits','Devenir distributeur'],
 pt:['Como podemos ajudar primeiro?','Suporte técnico','Comprar produtos','Ser distribuidor'],
 ms:['Apakah yang anda perlukan dahulu?','Sokongan teknikal','Membeli produk','Menjadi pengedar'],
 id:['Apa yang ingin Anda bahas terlebih dahulu?','Dukungan teknis','Membeli produk','Menjadi distributor'],
 vi:['Bạn cần hỗ trợ việc nào trước?','Hỗ trợ kỹ thuật','Mua sản phẩm','Trở thành nhà phân phối']
};
function confirmConflict(matcher,message,options,route,priorId,following=[]){
 const {clock,account,state,previousLanguage}=options;
 if(state?.confirmIntent||state?.postAttachment||route?.plan?.sideReply||switchRequest(message))return route;
 const active=state?.account===account&&state.expires>clock;
 const prior=matcher.find(active&&state.ruleId||priorId);
 const business=r=>eligible(r,clock)&&businesses.includes(r.intent);
 const candidate=r=>!r?.plan?.menu&&!r?.plan?.sideReply&&business(r?.rule)?r.rule:null;
 const first=candidate(route);
 const lang=language(message,previousLanguage),words=confirmationCopy[lang]||confirmationCopy.en;
 function ask(a,b){
  const menu=[a,b].map(r=>({id:r.id,intent:r.intent,label:words[businesses.indexOf(r.intent)+1]||r.intent}));
  const reply=[words[0],...menu.map((e,i)=>(i+1)+'. '+e.label),(copy[lang]||copy.en)[3]].join('\n');
  const intent='业务目录';
  return {rule:{intent},match:{intent,reply},reason:{kind:'intent_confirmation',candidates:menu.map(e=>e.label)},
   plan:{menu:true,reply,mediaId:'',fields:[],done:false,handoff:false,state:{confirmIntent:true,menu,account,lang,expires:clock+30*60000}}};
 }
 if(business(prior)){
  let next=first;
  if(active&&state.ruleId&&route?.reason?.kind==='flow'&&explicitRequestRole(message)){
   next=candidate(routeIntent(matcher,message,{...options,state:null}));
  }
  if(next&&prior.intent!==next.intent)return ask(prior,next);
 }
 // Inspect only incoming messages already waiting before a quick handoff.
 if(first&&route.plan.handoff){
  for(const text of following){
   if(!text||isAcknowledgement(text)||isGreeting(text)||/^[+\d\s().-]{7,}$/u.test(norm(text)))continue;
   if(/^\d+$/u.test(norm(text))&&!(active&&state.menu))continue;
   const next=candidate(routeIntent(matcher,text,{...options,first:false,advertisement:false,shortContext:''}));
   if(next&&first.intent!==next.intent)return ask(first,next);
  }
 }
 return route;
}
// A short statement of purpose can identify a project without specifying
// the product. Ad and regular menus have different next steps.
const contractUse=/^(?:for (?:an? |our |the |my )?(?:(?:cctv|security|surveillance) )?project contracts?|用于项目合同|项目合同|工程项目)[.!。！]*$/iu;
// Experience describes the customer, not a request for a PDF or dealership.
// Keep only a flag in the current menu. Never forward earlier turns to a model.
function contractorReply(matcher,message,options,decision,purchase){
 const {state,clock,account,lang}=options;
 if(lang!=='en'||!purchase?.handoff||purchase.receptionMode!=='quick'||!eligible(purchase,clock))return null;
 if(state&&(!state.menu?.some(item=>item.id===purchase.id)||state.adChoice||state.confirmIntent))return null;
 if(decision.candidates.length||decision.match&&decision.match.id!==purchase.id)return null;
 const text=norm(message).replace(/\s+/gu,' ');
 if(text.length>600||/[?？]|\b(?:not|no|never|cannot|can't|stopped|failed|broken|problems?|issues?|offline|repair|password|support|need|want|looking|buy|order|purchase|quote|pricing|price|catalog(?:ue)?|dealer|distributor|oem|odm|apply|jobs?|vacanc(?:y|ies))\b/iu.test(text))return null;
 const intro=contractorProfile(text);
 const projects=/\b(?:projects?|tenders?|bids?)\b/u.test(text);
 const bidding=projects&&/\b(?:cctv|video surveillance|security cameras?|surveillance systems?)\b/u.test(text)&&
  /\b(?:we|i|our (?:team|company)) (?:are |am |is |have |currently ){0,3}(?:bidding (?:on|for)|preparing (?:an? |our |the )?(?:bid|tender)|working on|won|undertaking|handling|install(?:ing)?|implement(?:ing)?)\b/u.test(text);
 const contract=contractUse.test(text)&&!decision.match&&matcher.quickFor?.('purchase',message,clock)?.id===purchase.id;
 if(!intro&&!bidding&&!contract&&!(state?.contractorIntro&&state.scopeUntil>clock))return null;
 if(!intro&&!projects)return null;
 const intent='Commercial inquiry',rule={intent};
 if(contract&&!state){
  const menu=guide(matcher,clock,account,false,null,lang,'What do you need for the project?');
  if(!menu||!menu.plan.state.menu.some(item=>item.id===purchase.id))return null;
  menu.plan.state.contractorIntro=true;menu.plan.state.scopeUntil=clock+120000;
  return {...menu,reason:{kind:'directory',recognizedIntent:intent}};
 }
 if(projects){
  const reply=state?.contractorIntro?'':(contract?'':'Thank you for sharing your background. ')+'Could you send the equipment list or specifications for a current project? Our regional sales team can help with product selection.';
  return {rule,match:{intent,reply},reason:{kind:'contractor_project'},plan:{reply,state:null,mediaId:'',fields:[],done:true,handoff:true}};
 }
 const next=state||guide(matcher,clock,account,false,null,lang)?.plan.state;
 if(!next)return null;
 const reply=state?.contractorIntro?'':'Thanks for sharing your background. Are you sourcing equipment for a current project or exploring a longer-term partnership? For a project, could you share the equipment list or specifications?';
 return {rule,match:{intent,reply},reason:{kind:'contractor_intro',recognizedIntent:intent},plan:{reply,state:{...next,contractorIntro:true,scopeOnly:!state||!!state.scopeOnly,scopeUntil:clock+120000},menu:true,mediaId:'',fields:[],done:false,handoff:false}};
}
function assistanceLabel(role){
 return ({technical:'Technical parameter inquiry',dealer:'Local distributor inquiry',project:'Commercial inquiry',human:'Human assistance'})[role]||'Human assistance';
}
function routeIntent(matcher,message,{state=null,first=false,clock=Date.now(),account,previousLanguage,adPrefillLanguage,prefillInput,knownCustomer,advertisement=false,phoneCountry='',phoneCountryCode='',semanticIntent='',preferSemantic=false,adReviewed=false,menuReviewed=false,shortContext=''}={}){
 const valid=state&&state.account===account&&clock<state.expires;
 const current=valid&&!state.menu?matcher.find(state.ruleId):null;
 const requested=requestedLanguage(message),lang=requested||adPrefillLanguage||language(message,previousLanguage||(valid?state.lang:'')),change=valid?switchRequest(message):null;
 if(requested&&valid&&!state.confirmIntent){
  const rule=current||{intent:state.intent||'业务目录'},reason={kind:'language_preference'};
  const result=(reply,next=state)=>({rule,match:{id:rule.id,intent:rule.intent,reply},plan:{reply,mediaId:'',state:next,fields:state.fields||[],done:false,handoff:false,menu:true},reason});
  if(requested===state.lang||state.postAttachment)return result('');
  if(Array.isArray(state.menu)){
   const menu=state.menu.map((item,i)=>{
    const entry=matcher.find(item.id);
    return {...item,label:state.adChoice?(adCopy[lang]||adCopy.en)[i+1]||item.label:entry?label(entry,lang):item.label};
   });
   const words=menuCopy(matcher,clock,lang);
   return result([state.adChoice?(adCopy[lang]||adCopy.en)[0]:words.welcome,menu.map((x,i)=>(i+1)+'. '+x.label).join('\n'),state.adChoice?(copy[lang]||copy.en)[3]:words.prompt].join('\n\n'),{...state,lang,menu});
  }
  if(current&&current.receptionMode!=='quick'){
   const prompt=advance(current,{...state,lang},'',clock);
   if(prompt?.invalid)return result(prompt.reply.split('\n').slice(1).join('\n'),{...state,lang});
  }
  return result('',{...state,lang});
 }
 if(state?.postAttachment===true&&state.account===account)return postAttachmentRoute(matcher,message,state,clock,lang,phoneCountry,phoneCountryCode);
 const reviewHandoff=(kind,role=semanticIntent)=>{
    const intent=role==='support'||kind==='ad_fault'?'Technical support':assistanceLabel(role);
    const reply=kind==='technical_parameters'?receptionText(matcher.presentation,lang,kind,pendingReply(lang)):pendingReply(lang);
    return {rule:{intent},match:{intent,reply},plan:{reply,mediaId:'',state:null,fields:[],done:true,handoff:true,sideReply:true},reason:{kind}};
 };
 const adContext=advertisement||!!(valid&&state.adChoice);
 const choose=(rule,reason,prefill='')=>{
  // A PDF request can share the sales action without claiming the visitor
  // asked to buy. Preserve rule IDs, follow-up state and contact assignment.
  if(rule.intent==='Purchase'&&(reason.kind==='catalogue_sales'||reason.kind==='cloud_intent'&&semanticIntent==='catalog')&&onlyCatalogue(message)){
   reason={...reason,recognizedIntent:'Catalog'};
  }
  if(rule.receptionMode==='quick'){
   const support=rule.intent==='Support', sales=['Purchase','Distributor'].includes(rule.intent);
   // A short request for a quotation gives an intent, not requirements.
   // Keep the short close for actual project briefs or a product with a quantity.
   const input=String(prefill||message);
   const listedQuantity=/\b[1-9]\d{0,5}\s+(?:(?:solar|4g|wifi|wi-fi|ip|cctv|outdoor|ptz)\s+){0,3}(?:cameras?|nvrs?|dvrs?|xvrs?|recorders?)\b/iu.test(input);
   const hasDetails=detailed(input)||reason.kind==='project'||reason.kind==='product_list'||Boolean(splitProductQuantity(input))||listedQuantity;
   const reply=sales&&(adContext||!hasDetails)?(localized(rule,lang,'completion')||quickSalesReply(lang,true)):localized(rule,lang,'reply');
   const mediaId=support?'':rule.completionMediaId||rule.mediaId||'';
   const fields=support?[]:[{field:'Customer requirements',value:input.length>2000?focusText(input):input}];
   return {rule,match:{id:rule.id,intent:rule.intent,reply},plan:{reply,mediaId,state:null,fields,done:true,handoff:!!rule.handoff},reason:{...reason,quick:true}};
  }
  let plan=prefill?startFromMessage(rule,clock,account,prefill,lang):start(rule,clock,account,lang);plan=reuseKnown(rule,plan,knownCustomer,clock,prefill||message,phoneCountry);if(plan.state)plan.state={...plan.state,lang};return {rule,match:{id:rule.id,intent:rule.intent,reply:rule.reply},plan,reason};
 };
 if(state?.confirmIntent&&state.account===account){
  const input=norm(message);
  if(!valid)return reviewHandoff('confirmation_handoff');
  if(!input||isGreeting(message)||isAcknowledgement(message)||/^[+\d\s().-]{7,}$/u.test(input)){
   const intent='业务目录';
   return {rule:{intent},match:{intent,reply:''},plan:{reply:'',mediaId:'',state,fields:[],done:false,handoff:false,menu:true},reason:{kind:'confirmation_wait'}};
  }
  const direct=/^\d+$/u.test(input)?null:routeIntent(matcher,message,{account,clock,previousLanguage:lang});
  const entry=/^[12]$/u.test(input)?state.menu[Number(input)-1]:state.menu.find(e=>norm(e.label)===input||e.id===direct?.rule?.id);
  const chosen=entry&&matcher.find(entry.id);
  if(!eligible(chosen,clock)||chosen.intent!==entry.intent)return reviewHandoff('confirmation_handoff');
  return choose(chosen,{kind:'intent_confirmed'},chosen.receptionMode==='quick'?(/^[12]$/u.test(input)?entry.label:message):'');
 }
 if(!valid&&!advertisement&&holidayLanguage(message,previousLanguage)){
  const decision=matcher.decide(message,clock);
  if(!decision.match&&!decision.candidates.length)return holidayReply(lang);
 }
 // Route explicit requests before secondary keywords such as warranty or
 // password configuration. A project quote already includes product detail.
 const role=explicitRequestRole(message);
 // Inferred priorities in a multi-topic brief only resolve ties among
 // built-in quick routes. Leave configured decisions and forms intact.
 const standard=hit=>{
  const rule=matcher.find(hit.id);
  return rule?.mode==='contains'&&rule.receptionMode==='quick'&&businesses.includes(rule.intent);
 };
 const standardOnly=check=>(!check.match||standard(check.match))&&check.candidates.every(standard);
 const application=role==='distributor'&&dealerApplicationQuestion(message);
 const inferred=application||role&&role!=='support'&&briefRole(message);
 const useStandard=role&&(!inferred||standardOnly(matcher.decide(message,clock)));
 const strong=useStandard&&
  (matcher.quickFor?.(role,message,clock)||(!current&&role==='distributor'&&matcher.semanticFor?.(role,message,clock)));
 if(application&&useStandard&&!current&&(!strong||valid&&state.menu&&!state.menu.some(item=>item.id===strong.id))){
  // A disabled or replaced option must never cause a different sales reply.
  return reviewHandoff(adContext?'ad_handoff':'menu_handoff','human');
 }
 if(strong&&(!current||current.receptionMode==='quick')){
  if(preferSemantic&&role==='support'&&['purchase','support'].includes(semanticIntent)&&mixedSalesSupport(message)){
   const reviewed=matcher.quickFor(semanticIntent,message,clock);
   if(reviewed)return choose(reviewed,{kind:'cloud_intent',from:strong.intent},prefillInput||message);
  }
  return choose(strong,{kind:role==='purchase'?'project':'explicit_request',role},prefillInput||message);
 }
 // Do not turn a seller's prefilled question or a contractor introduction
 // into a purchase. Forms, custom rules and explicit actions take precedence.
 if(!current&&!role&&!change&&(!valid||Array.isArray(state.menu))){
  const topic=businessContext(message),echo=adContext&&echoedQuote(message);
  if(topic||echo){
   const check=matcher.decide(message,clock);
   if(standardOnly(check)&&matcher.menu(clock).some(r=>r.handoff)){
    if(echo||topic==='contractor'||topic==='project_background'){
     const sales=adContext?matcher.adSales(clock):[];
     const buyer=matcher.quickFor?.('purchase',message,clock);
     const opening=valid?null:!adContext?guide(matcher,clock,account,false,null,lang):
      sales.length===2?adGuide(sales,clock,account,lang,''):null;
     const next=valid?state:opening?.plan.state;
     if(buyer&&next?.menu?.some(item=>item.id===buyer.id)&&(echo||!check.match&&!check.candidates.length)&&
         !(topic==='project_background'&&valid&&state.contractorIntro&&!state.adChoice)){
      if(echo&&opening)return opening;
      const question=lang==='zh'?'请问项目涉及哪些场景？如有设备清单、数量或技术要求，也可以一并发给我们。':
       lang==='en'?'What type of project are you working on? If you have an equipment list, quantities or specifications, please share them with us.':'';
      const intent=echo?'广告销售接待':'Commercial inquiry';
      const reply=echo||adContext||!question?opening?.plan.reply||'':next.contractorIntro?'':question;
      const reason=echo?{kind:'ad_prefill'}:{kind:'contractor_intro',recognizedIntent:intent};
      return {rule:{intent},match:{intent,reply},reason,plan:{reply,mediaId:'',state:echo?next:{...next,contractorIntro:true,scopeOnly:!!next.scopeOnly||!!(opening&&question&&!adContext),scopeUntil:clock+120000},fields:[],menu:true,done:false,handoff:false}};
     }
    }else if(topic==='integration'){
     const maker=matcher.quickFor?.('oem',message,clock);
     if(maker?.handoff&&eligible(maker,clock)&&(!valid||state.menu.some(e=>e.id===maker.id))){
      const intent=maker.intent,reply=pendingReply(lang);
      return {rule:{intent},match:{intent,reply},reason:{kind:'integration'},plan:{reply,state:null,mediaId:'',fields:[],done:true,handoff:true}};
     }
    }else{
     const result=reviewHandoff(topic,'project');
     if(topic==='licensing'||topic==='visit')result.plan.sideReply=false;
     return result;
    }
   }
  }
 }
 const special=specialCopy(matcher,specialRequest(message,lang),lang);
 // A short price / customization question about an adjacent photo or
 // voice transcript supplies context, not consent for another catalogue.
 if(!special&&!current&&!role&&!change&&!adContext&&['media_price','media_brand','media_spec'].includes(shortContext)){
  const check=matcher.decide(message,clock);
  if(!check.match&&!check.candidates.length){
   const roleName=shortContext==='media_brand'?'oem':'purchase',sale=matcher.quickFor?.(roleName,message,clock);
   if(eligible(sale,clock)&&sale.handoff&&(!valid||state.menu?.some(e=>e.id===sale.id))){
    if(shortContext==='media_spec')return reviewHandoff('technical_parameters','technical');
    const intent=sale.intent,reply=pendingReply(lang);
    return {rule:{intent},match:{intent,reply},reason:{kind:shortContext},plan:{reply,state:null,mediaId:'',fields:[],done:true,handoff:true}};
   }
  }
 }
 const dealerPlan=(reply,next,fields=[],handoff=false)=>{const intent='Local distributor inquiry',rule={intent};return {rule,match:{intent,reply},plan:{reply,mediaId:'',state:next,fields,done:handoff,handoff,sideReply:true,dealerLocation:true},reason:{kind:'local_dealer'}};};
 if(special?.kind==='location'||special?.kind==='local_dealer'){
  const country=String(phoneCountry||'').trim().slice(0,80),replyLang=special.lang||lang,fields=[];
  if(special.place)fields.push({field:'Requested dealer location',value:special.place});
  if(country)fields.push({field:'Phone country (unconfirmed)',value:country});
  if(!special.place)fields.unshift({field:'Customer location request',value:'Check for a suitable local distributor'});
  // Existing overseas dealer matching is always a human task. Ask for
  // location only if unknown, without keeping an automated collection flow.
  return dealerPlan(localCopy(matcher,replyLang,special.place||country?2:0),null,fields,true);
 }
 // A specification question is not an order. Preserve the configured
 // answer without silently switching to a purchase and attaching a PDF.
 if(special&&!special.custom&&!special.manualOnly&&(!current||current.receptionMode==='quick')&&
    (special.kind==='special_followup'||special.kind==='technical_parameters'&&buyingRequest(message)&&standardOnly(matcher.decide(message,clock)))){
  const sales=matcher.quickFor?.('purchase',message,clock)||matcher.quickFor?.('catalog',message,clock);
  if(sales&&(special.kind==='special_followup'||!valid||state.menu?.some(e=>e.id===sales.id&&e.label===label(sales,state.lang)))){
    return choose(sales,{kind:special.kind==='special_followup'?special.kind:'buying_request'},prefillInput||message);
   }
 }
 if(special){const {intent,reply,kind,handoff=false}=special,rule={intent};return {rule,match:{intent,reply},plan:{reply,mediaId:'',state:handoff?null:valid?state:null,fields:[],done:handoff||!valid,handoff,sideReply:true},reason:{kind}};}
 if(valid&&state.localDealer){
  const value=String(message??'').trim();
  if(isAcknowledgement(value)||isGreeting(value)||!value)return dealerPlan(localCopy(matcher,state.lang||lang,state.phoneCountry?1:0,state.phoneCountry,state.phoneCountryCode),state);
  if(!change&&!matcher.decide(message,clock).match&&!explicitProduct(message,true)&&!splitProductQuantity(message)&&value.length<=120&&!/[?？\r\n@]/u.test(value)&&/\p{L}/u.test(value)&&!/^(?:yes|no|ok|sure|not sure|unknown|不知道|不清楚)$/iu.test(value)){
   return dealerPlan(localCopy(matcher,state.lang||lang,2),null,[{field:'Requested dealer location',value},...(state.phoneCountry?[{field:'Phone country (unconfirmed)',value:state.phoneCountry}]:[])],true);
  }
  // Avoid endless location questioning. A different explicit sales intent is
  // handled below; ambiguous answers go to a person without guessing a city.
  if(!matcher.decide(message,clock).match&&!change)return dealerPlan(localCopy(matcher,state.lang||lang,2),null,[],true);
 }
 const menuFollowup=valid&&Array.isArray(state.menu)&&isGreeting(message);
 if(valid&&(isAcknowledgement(message)||menuFollowup)){const rule=current||{intent:'业务目录'};return {rule,match:{id:rule.id,intent:rule.intent,reply:''},plan:{reply:'',mediaId:'',state,fields:state.fields||[],done:false,handoff:false,menu:true},reason:{kind:menuFollowup?'menu_followup':'acknowledgement'}};}
 const list=purchaseList(message);
 const listRule=list?matcher.purchaseFor?.(message,clock):null;
 if(listRule&&(!current||current.id===listRule.id&&state.index<2)){
  const decision=matcher.decide(message,clock);
  if((!decision.match||decision.match.id===listRule.id)&&!decision.candidates.length){
   if(listRule.receptionMode==='quick')return choose(listRule,{kind:'product_list'},prefillInput||message);
   let plan=startPurchaseList(listRule,clock,account,list,lang);
   if(plan){plan=reuseKnown(listRule,plan,knownCustomer,clock,message,phoneCountry);return {rule:listRule,match:{id:listRule.id,intent:listRule.intent,reply:listRule.reply},plan,reason:{kind:'product_list'}};}
  }
 }
 const continuation=current&&current.receptionMode!=='quick'?advance(current,{...state,previousLang:state.lang,lang},isGreeting(message)?'':message,clock):null;

 if(change?.menu){
  const route=guide(matcher,clock,account,false,null,lang);
  if(route)return {...route,reason:{kind:'directory'}};
 }
 if(continuation){
  if(change?.text){
   const decision=matcher.decide(change.text,clock);
   if(decision.match&&decision.match.id!==current.id)return choose(matcher.find(decision.match.id),{kind:'switch',from:current.intent,evidence:decision.evidence},change.text);
   // Do not consume an explicitly changed but ambiguous request as a field.
   // A normal "actually I need ..." product answer can still be valid.
   if(change.explicit||decision.candidates.length){
    const plan=advance(current,{...state,lang},'',clock);if(plan.state)plan.state={...plan.state,lang};
    return {rule:current,match:{id:current.id,intent:current.intent,reply:current.reply},plan,reason:{kind:'flow'}};
   }
  }
  if(continuation.state)continuation.state={...continuation.state,lang};
  return {rule:current,match:{id:current.id,intent:current.intent,reply:current.reply},plan:reuseKnown(current,continuation,knownCustomer,clock,message,phoneCountry),reason:{kind:'flow'}};
 }
 const input=norm(message);
 const waiting=valid&&Array.isArray(state.menu);
 const decision0=matcher.decide(message,clock),purchaseRule=matcher.purchaseFor?.(message,clock);
 // Third-party media pitches mention distributors as the intended audience.
 // Preserve explicit business requests, custom rules and active forms.
 if(!role&&(!valid||waiting)&&input.length<=2500&&
    /\b(?:our team (?:handles|offers|provides)|we (?:offer|provide|speciali[sz]e in))\b/u.test(input)&&
    /\b(?:article writing|editorial (?:article|services)|media placement)\b/u.test(input)&&
    /\b(?:publication (?:options|management)|media selection|press coverage)\b/u.test(input)&&
    !/\b(?:need|want|seeking|looking for|buy|purchase|quote|order|repair|password|fault|failed)\b/u.test(input)&&
    matcher.menu(clock).some(r=>r.handoff)&&!decision0.candidates.length&&
    (!decision0.match||decision0.match.intent==='Distributor'&&matcher.find(decision0.match.id)?.receptionMode==='quick')){
   const offer=reviewHandoff('service_offer');
   offer.reason.recognizedIntent='Commercial inquiry';
   return offer;
 }
 // A local free-text fallback must respect menu scope, custom matches,
 // exclusions, hours, and ongoing forms. Never use a contact's pinned label.
 // A pricing assessment without any request should not send a catalog.
 if(!role&&!change&&!valid&&!adContext&&decision0.match?.intent==='Purchase'&&standard(decision0.match)&&
    /(?:价格|价钱)(?:上)?(?:没|没有|不具备)(?:什么|任何)?优势/u.test(input)&&
    /(?:没(?:怎么)?出货|滞销|卖不动|过时|老掉牙)/u.test(input)&&
    !/[?？]|请|想|需要|采购|购买|询价|报价|多少钱|怎么卖|能否|能不能|能给|要买|给我|发我/u.test(input))return null;
 const capabilityOnly=decision0.match?.intent==='Support'&&matcher.find(decision0.match.id)?.receptionMode==='quick'&&
  decision0.evidence?.length&&decision0.evidence.every(e=>e.kind==='alias'&&/^(?:remote viewing|mobile view)$/iu.test(e.matched));
 // Resolve only specific overlaps between the standard quick routes.
 // A request for help on a tender is different from a device fault.
 if(!role&&!change&&!adContext&&(!valid||waiting)){
  const brief=commercialBrief(message);
  if(brief&&!faultReport(message)){
   const sale=matcher.quickFor?.('purchase',message,clock);
   const competing=brief==='price_catalogue'?'Distributor':'Support';
   const hits=decision0.match?[decision0.match]:decision0.candidates;
   const standard=hits.every(hit=>{
    const r=matcher.find(hit.id);
    return r?.mode==='contains'&&r.receptionMode==='quick'&&(r.id===sale?.id||r.intent===competing||isCatalogueRule(r));
   });
   if(standard&&eligible(sale,clock)&&(!waiting||state.menu.some(e=>e.id===sale.id&&e.label===label(sale,state.lang)))&&
      (brief!=='price_catalogue'||catalogueRequest(message)))return choose(sale,{kind:brief},prefillInput||message);
  }
 }
 if(!role&&(!decision0.match||capabilityOnly)&&!decision0.candidates.length&&!change&&(!valid||waiting)){
  const available=rule=>eligible(rule,clock)&&(!waiting||state.menu.some(item=>item.id===rule.id&&item.label===label(rule,state.lang)));
  const equipment=waiting&&state.equipmentUntil>clock;
  if(!adContext&&!decision0.match&&projectScope(message)&&
     (shortContext==='project_scope'||waiting&&state.contractorIntro&&state.scopeUntil>clock)){
   const buyer=matcher.quickFor?.('purchase',message,clock);
   if(buyer?.handoff&&available(buyer)){
    const intent='Commercial inquiry',rule={intent};
    // If the project question was already sent, hand over silently.
    const reply=waiting&&state.contractorIntro?'':pendingReply(lang);
    return {rule,match:{intent,reply},reason:{kind:'project_scope'},plan:{reply,state:null,mediaId:'',fields:[],done:true,handoff:true}};
   }
  }
  if(shortContext==='device_status'||faultReport(message,equipment)){
   const support=matcher.quickFor?.('support',message,clock);
   if(available(support))return choose(support,{kind:shortContext==='device_status'?'device_status':'device_fault'},message);
   if(adContext&&support)return reviewHandoff('ad_fault');
  }else if(!decision0.match&&asksForPerson(message)&&matcher.menu(clock).some(r=>r.handoff)){
   return reviewHandoff('human_request');
  }else if(!decision0.match&&!adContext&&manufacturingPartner(message)){
   const oem=matcher.quickFor?.('oem',message,clock);
   if(available(oem))return choose(oem,{kind:'explicit_request',role:'oem'},message);
  }else if(!adContext&&!catalogueRequest(message)&&buyingRequest(message)){
   const sales=matcher.semanticFor?.('purchase',message,clock);
   if(available(sales)&&(!capabilityOnly||sales.receptionMode==='quick'))return choose(sales,{kind:'buying_request'},message);
  }
 }
 // A structured project inquiry already contains actionable detail. Keep the
 // original brief intact and only auto-handoff standard sales flows that
 // already enable human takeover. Never invent quantities or a company name.
 const projectText=String(message||'').trim();
 const structuredProject=role==='purchase'||projectText.length>=200&&/\b(?:procurement|purchasing|purchase|quotation|request a quote)\b/i.test(projectText)&&/\b(?:project|tender|bulk order|large.scale)\b/i.test(projectText)&&/\b\d[\d,]*\s*(?:units?|pcs|pieces)\b/i.test(projectText)&&/(?:^|\n)\s*\d+[.)]\s*\S/m.test(projectText);
 const standardProject=purchaseRule?.handoff&&purchaseRule.steps?.length>=2&&/^(?:product|产品|产品型号)$/iu.test(purchaseRule.steps[0].field)&&/^(?:quantity|数量|采购数量)$/iu.test(purchaseRule.steps[1].field)&&!purchaseRule.mediaId&&!purchaseRule.steps.some(s=>s.mediaId||s.branches?.length||s.type==='choice');
 if(structuredProject&&purchaseRule?.receptionMode==='quick'&&(!decision0.match||decision0.match.id===purchaseRule.id||/^catalog$/i.test(decision0.match.intent))&&decision0.candidates.every(r=>r.id===purchaseRule.id||/^catalog$/i.test(r.intent)))return choose(purchaseRule,{kind:'project'},prefillInput||message);
 if(structuredProject&&standardProject&&(!decision0.match||decision0.match.id===purchaseRule.id||/^catalog$/i.test(decision0.match.intent))&&decision0.candidates.every(r=>r.id===purchaseRule.id||/^catalog$/i.test(r.intent))){
  const reply=localized(purchaseRule,lang,'completion')||localized(purchaseRule,lang,'reply');
  return {rule:purchaseRule,match:{id:purchaseRule.id,intent:purchaseRule.intent,reply},reason:{kind:'project'},plan:{reply,mediaId:purchaseRule.completionMediaId||'',state:null,fields:[{field:'Project brief',value:projectText.slice(0,2000)}],done:true,handoff:true}};
 }
 // Catalog is sales material, not a separate reception branch. Keep
 // explicit support/OEM/partner requests and existing menu numbering.
 if(catalogueRequest(message)){
  const partner=role==='distributor'?matcher.semanticFor?.('distributor',message,clock):null;
  if(partner)return choose(partner,{kind:'catalogue_sales'},prefillInput||message);
  const salesDecision=matcher.decide(message,clock,rule=>!isCatalogueRule(rule));
  const matched=salesDecision.match&&matcher.find(salesDecision.match.id);
  if(matched)return choose(matched,{kind:matched.id===purchaseRule?.id&&onlyCatalogue(message)?'catalogue_sales':'match',evidence:salesDecision.evidence},prefillInput||message);
  if(!salesDecision.candidates.length){
   const sales=role==='distributor'?matcher.semanticFor?.('distributor',message,clock):purchaseRule;
   if(sales)return choose(sales,{kind:'catalogue_sales'},prefillInput||message);
  }else{
   const route=guide(matcher,clock,account,false,salesDecision.candidates,lang);
   if(route)return {...route,reason:{kind:'conflict',candidates:salesDecision.candidates.slice(0,20).map(r=>label(r,lang))}};
  }
 }
 if(!role&&!adContext&&(waiting||!valid)){
  const contractor=contractorReply(matcher,message,{state:waiting?state:null,clock,account,lang},decision0,purchaseRule);
  if(contractor&&(first||waiting||contractor.reason.kind!=='directory'))return contractor;
 }
 // A bare product family says nothing about buying, repair or resale.
 // Keep the displayed list stable and do not repeat it on a second fragment.
 if(!current&&!role&&!change&&!decision0.match&&!decision0.candidates.length&&
    purchaseRule?.receptionMode==='quick'&&
    /^(?:(?:solar|4g|wireless|outdoor|ip|cctv) (?:cctv|cameras?)|太阳能监控|太阳能摄像头)[.!。！]*$/iu.test(input)){
  const reason={kind:'product_clarify'};
  if(waiting){
   const intent=state.adChoice?'广告销售接待':'业务目录';
   return {rule:{intent},match:{intent,reply:''},plan:{reply:'',mediaId:'',state,fields:[],done:false,handoff:false,menu:true},reason};
  }
  const sales=adContext?matcher.adSales(clock):[],prompt=sales.length===2?adGuide(sales,clock,account,lang,''):guide(matcher,clock,account,false,null,lang);
  return prompt?{...prompt,reason}:null;
 }
 const cataloguePair=splitProductQuantity(message);
 if(purchaseRule&&(explicitProduct(message,true)||cataloguePair&&explicitProduct(cataloguePair.product,true))&&!decision0.match&&!decision0.candidates.length)return choose(purchaseRule,{kind:'product'},prefillInput||message);
 // Ad entrants are sales leads, not automatically retail purchasers.
 // Honor explicit requests first. Only an unclear sales lead gets one
 // focused purchase/distributor question, not the full business menu.
 if(advertisement||valid&&state.adChoice){
  const sales=matcher.adSales(clock),decision=matcher.decide(message,clock);
  if(decision.match){const rule=matcher.find(decision.match.id);const draft=valid&&state.adChoice&&state.menu[0]?.id===rule.id&&sales.length===2&&state.purchaseDraft&&decision.evidence?.some(e=>norm(e.matched)===input);return choose(rule,{kind:'match',evidence:decision.evidence},draft?state.purchaseDraft:prefillInput||message);}
  const entry=valid&&state.adChoice&&(/^\d{1,2}$/.test(input)?state.menu[Number(input)-1]:state.menu.find(x=>norm(x.label)===input));
  if(entry){const rule=sales.find(r=>r.id===entry.id);if(rule)return choose(rule,{kind:'ad_sales'},state.menu[0].id===rule.id&&sales.length===2?state.purchaseDraft||'':'');}
  // An intended project alone does not establish an order. Ask for the
  // brief before sending a catalogue, even after a sales advertisement.
  if(contractUse.test(input)&&!decision.candidates.length&&purchaseRule&&sales[0]?.id===purchaseRule.id&&
    (!valid||!state.adChoice||state.menu.some(item=>item.id===purchaseRule.id))){
   if(purchaseRule.handoff&&purchaseRule.receptionMode==='quick'){
    const inquiry=reviewHandoff('ad_project','project');
    inquiry.reason.recognizedIntent='Commercial inquiry';
    inquiry.plan.sideReply=false;
    const ask=lang==='zh'?'请问项目需要哪些设备？如有设备清单、数量或技术要求，可以发给我们。':
     lang==='en'?'What equipment do you need for the project? Please share any quantities or specifications you have.':'';
    if(ask)inquiry.plan.reply=inquiry.match.reply=ask;
    return inquiry;
   }
   // Preserve the administrator's guided form for non-quick accounts.
   if(purchaseRule.receptionMode!=='quick')return choose(purchaseRule,{kind:'ad_project',recognizedIntent:'Commercial inquiry'},prefillInput||message);
  }
  if(valid&&state.adChoice){
   // Only a narrow question about available lens configurations is a
   // specification inquiry. Keep price, order, and fault reports separate.
   const answer=input.replace(/\s+/gu,' ');
   if(!decision.candidates.length&&/^do you (?:have|offer|carry) (?:the |a |any |both )?(?:(?:dual|double|triple)(?:[ -]lens(?:es)?)? (?:and|or) )?(?:dual|double|triple)[ -]lens(?:es)?(?: (?:models?|cameras?))?[.?!]*$/u.test(answer)){
    return reviewHandoff('technical_parameters','technical');
   }
   // Traditional Chinese purchase replies must be affirmative, tied to
   // the delivered option and checked against its original exclusions.
   // Distinguish the customer's own use from an application to resell.
   // A country, a number, "yes" or a shop name alone remains ambiguous.
   const use=answer.replace(/[?!。.!]+$/u,'').trim();
   const personal=/^(?:(?:i |we )?(?:just |only )?(?:want|need)(?: to (?:buy|purchase))? (?:one|a|[1-9]\d?) (?:cctv |solar |ip |4g )?cameras? for (?:my|our) (?:own use|home|shop|office|farm)|(?:for )?my own (?:personal |private )?use|(?:我想买|我要买|买来)(?:一台)?(?:自己用|自用|家用)|saya (?:nak|mahu) beli untuk (?:kegunaan sendiri|rumah saya)|আমি নিজের জন্য কিনতে চাই)$/u.test(use);
   const channel=/^(?:(?:i|we) (?:want|would like) to (?:resell|distribute) your (?:cctv |security )?(?:products|cameras) (?:in (?:my|our) (?:country|region|city|market)|as (?:a |an |your )?(?:local |authorized )?(?:dealer|distributor|reseller))|(?:想|我想|我们想)(?:在当地)?经销你们的(?:产品|摄像机)|saya (?:ingin|mahu) menjual semula produk anda|আমি আপনাদের পণ্য বিক্রি করতে চাই)$/u.test(use);
   if(!decision.candidates.length&&(personal||channel)){
    const index=channel?1:0,rule=matcher.semanticFor?.(channel?'distributor':'purchase',message,clock);
    if(eligible(rule,clock)&&sales[index]?.id===rule.id&&state.menu[index]?.id===rule.id)return choose(rule,{kind:'ad_sales'},message);
   }
   const purchaseAnswer=/^(?:我(?:們|们)?(?:想|要|打算|希望|需要)?|想|要|需要)?先?(?:採購|購買)(?:(?:一批|一台|幾台|一些|一套)?(?:產品|攝影機|監控設備|攝像機|樣機|商品)|一台|一批|一套)?(?:吧|好了|就好)?[.!。]*$/u.test(answer);
   if(!decision.candidates.length&&(purchaseAnswer||directSampleOrder(message))){
    const order=matcher.semanticFor?.('purchase',message,clock);
    if(eligible(order,clock)&&sales[0]?.id===order.id&&state.menu[0]?.id===order.id)return choose(order,{kind:'ad_sales'},purchaseAnswer&&state.purchaseDraft||message);
   }
   // For a misspelled one-word answer, resolve only an eligible option
   // from the menu that was actually sent. Keep the original for exclusions.
   if(!decision.candidates.length&&distributorTypo(input.replace(/[.!?]+$/u,''))){
    const dealer=matcher.semanticFor?.('distributor',message,clock);
    if(dealer&&state.menu.some(item=>item.id===dealer.id))return choose(dealer,{kind:'ad_sales'},message);
   }
   if(adReviewed&&!decision.candidates.length){
    const index=semanticIntent==='purchase'?0:semanticIntent==='distributor'?1:-1;
    const selected=index>=0&&matcher.semanticFor?.(semanticIntent,message,clock);
    if(selected&&state.menu[index]?.id===selected.id&&sales.some(r=>r.id===selected.id)){
     return choose(selected,{kind:'cloud_intent'},index===0&&state.purchaseDraft?state.purchaseDraft:prefillInput||message);
    }
    // Uncertain, unavailable or outside the two choices. Acknowledge once
    // and leave the customer for a person, without sending a sales file.
    return reviewHandoff('ad_handoff');
   }
   // The menu has already been delivered. A vague answer or invalid option
   // does not choose a role and must not generate another copy of the menu.
   const rule={intent:'广告销售接待'};
   const next=splitProductQuantity(message)?{...state,purchaseDraft:message}:state;
   return {rule,match:{intent:rule.intent,reply:''},plan:{reply:'',mediaId:'',state:next,fields:[],done:false,handoff:false,menu:true},reason:{kind:'ad_wait'}};
  }
  if(!sales.length)return null;
  if(decision.candidates.length&&decision.candidates.some(rule=>!sales.some(r=>r.id===rule.id)))return null;
  if(sales.length===1&&dealerDisclaimer(message))return reviewHandoff('ad_handoff');
  if(sales.length===1)return choose(sales[0],{kind:'ad_sales'},prefillInput||message);
  const opening=adGuide(sales,clock,account,lang,splitProductQuantity(message)?message:'');
  // Product interest identifies the topic, not a completed menu choice.
  if(productInterest(message)&&matcher.quickFor?.('purchase',message,clock)?.id===sales[0].id)opening.reason.recognizedIntent='Purchase';
  return opening;
 }
 if(waiting){
  const n=/^\d{1,2}$/.test(input)?Number(input):null;
  // A question about a project has no numbered options. A bare quantity
  // cannot select a hidden sales option or authorize a catalogue.
  if(n!==null&&state.scopeOnly&&!state.adChoice)return state.contractorIntro&&state.scopeUntil>clock?
   reviewHandoff('project_scope','project'):guide(matcher,clock,account,false,null,lang);
  const localizedEntries=n===null&&lang!==state.lang?state.menu.filter(x=>{const r=matcher.find(x.id);return eligible(r,clock)&&norm(label(r,lang))===input;}):[];
  const entry=n!==null?state.menu[n-1]:state.menu.find(x=>norm(x.label)===input)||(localizedEntries.length===1?localizedEntries[0]:null);
  if(entry){
   const rule=matcher.find(entry.id);
   if(eligible(rule,clock)&&label(rule,state.lang)===entry.label)return choose(rule,{kind:'selection'},state.purchaseDraft||'');
   return guide(matcher,clock,account,true,null,lang);
  }
  if(n!==null){
   const route=guide(matcher,clock,account,true,null,lang);
   if(route&&state.purchaseDraft)route.plan.state.purchaseDraft=state.purchaseDraft;
   return route;
  }
 }
 const decision=matcher.decide(message,clock);
 const allowSemantic=role!=='purchase'&&role!=='distributor'&&semanticIntent&&!advertisement&&input;
 if(allowSemantic&&preferSemantic&&!valid){
  const candidate=semanticIntent==='catalog'?(!decision.match||isCatalogueRule(decision.match)?purchaseRule:null):matcher.quickFor?.(semanticIntent,message,clock);
  if(candidate&&(!decision.match||matcher.find(decision.match.id)?.receptionMode==='quick'&&matcher.find(decision.match.id)?.mode==='contains')&&decision.candidates.every(r=>r.receptionMode==='quick'&&r.mode==='contains'))return choose(candidate,{kind:'cloud_intent'},prefillInput||message);
 }
 if(decision.match){
  const confirmation=waiting&&state.purchaseDraft&&decision.evidence?.some(e=>norm(e.matched)===input.replace(/[?!。！？]+$/u,'').trim());
  return choose(matcher.find(decision.match.id),{kind:'match',evidence:decision.evidence},confirmation?state.purchaseDraft:prefillInput||message);
 }
 if(decision.candidates.length){const route=guide(matcher,clock,account,false,decision.candidates,lang);return route?{...route,reason:{kind:'conflict',candidates:decision.candidates.slice(0,20).map(r=>label(r,lang))}}:null;}
 if((allowSemantic&&(!valid||waiting&&!state.adChoice))||(waiting&&menuReviewed)){
  const rule=semanticIntent==='support'?matcher.quickFor?.('support',message,clock):semanticIntent==='catalog'?purchaseRule:matcher.semanticFor?.(semanticIntent,message,clock);
  const offered=!waiting||eligible(rule,clock)&&state.menu.some(item=>item.id===rule.id&&item.label===label(rule,state.lang));
  if(rule&&offered)return choose(rule,{kind:'cloud_intent'},prefillInput||message);
  if(waiting&&menuReviewed)return reviewHandoff('menu_handoff');
 }
 if(input&&waiting){
  // Keep the original choices for unrecognized follow-ups instead of
  // sending an automatic reminder on every incoming message.
  const rule={intent:'业务目录'};
  const draft=splitProductQuantity(message)?String(message).normalize('NFKC').trim():'';
  const next={...state};if(draft)next.purchaseDraft=draft;else delete next.purchaseDraft;
  delete next.contractorIntro;delete next.scopeUntil;
  if(mentionsEquipment(message))next.equipmentUntil=clock+10*60000;
  else delete next.equipmentUntil;
  return {rule,match:{intent:rule.intent,reply:''},plan:{reply:'',mediaId:'',state:next,fields:[],done:false,handoff:false,menu:true},reason:{kind:'menu_wait'}};
 }
 if(input&&first){
  const menu=guide(matcher,clock,account,false,null,lang);
  if(menu){
   // Remember a strictly parsed bare pair only until the customer chooses
   // the actual business. A new unrelated message discards the draft.
   if(splitProductQuantity(message))menu.plan.state.purchaseDraft=String(message).normalize('NFKC').trim();
   if(mentionsEquipment(message))menu.plan.state.equipmentUntil=clock+10*60000;
   return {...menu,reason:{kind:'directory'}};
  }
 }
 const fallback=matcher.match(message,{first,clock}),rule=matcher.find(fallback?.id);
 return rule?choose(rule,{kind:'fallback'}):null;
}
// Images never supply fabricated answers to a question or start a rule by themselves.
function imageTextRoute(matcher,message,options){
 const {state,clock=Date.now(),account}=options,valid=state&&state.account===account&&clock<state.expires;
 if(valid&&!state.menu){
  const current=matcher.find(state.ruleId),continuation=current?advance(current,state,message,clock):null;
  if(continuation)return routeIntent(matcher,message,options);
 }
 const input=norm(message);
 if(!input)return null;
 if((explicitRequestRole(message)==='support'||faultReport(message,valid&&state.equipmentUntil>clock))&&matcher.quickFor?.('support',message,clock))return routeIntent(matcher,message,options);
 if(holidayLanguage(message,options.previousLanguage)||specialRequest(message,language(message,options.previousLanguage)))return routeIntent(matcher,message,options);
 if(valid&&Array.isArray(state.menu)&&(switchRequest(message)?.menu||/^\d{1,2}$/.test(input)||state.menu.some(x=>norm(x.label)===input)))return routeIntent(matcher,message,options);
 const decision=matcher.decide(message,clock);
 return decision.match||decision.candidates.length?routeIntent(matcher,message,options):null;
}
function routeImage(matcher,message,options,category='unknown'){
 const activeAd=options.state?.adChoice&&options.state.account===options.account&&options.state.expires>(options.clock??Date.now());
 if(options.advertisement||activeAd)return routeIntent(matcher,message,options);
 const direct=imageTextRoute(matcher,message,options);if(direct)return direct;
 const {clock=Date.now(),account,state,previousLanguage}=options,lang=language(message,state&&state.account===account&&clock<state.expires?previousLanguage||state.lang:previousLanguage),items=directory(matcher,clock,null,lang),words=copy[lang];
 if(category==='greeting'&&!message.trim()&&!(state&&state.account===account&&clock<state.expires))return holidayReply(lang);
 const intro=words[category==='technical_issue'?6:category==='product'?5:4];
 const reply=[intro,...(items.length?[items.map((item,i)=>(i+1)+'. '+item.label).join('\n'),words[3]]:[words[7]])].join('\n\n');
 return {rule:{intent:'业务目录'},match:{intent:'业务目录',reply},plan:{reply,mediaId:'',state:items.length?{menu:items,account,lang,expires:clock+30*60000}:null,fields:[],done:false,handoff:false,menu:true}};
}
const mediaCopy={
 bn:["ভয়েস মেসেজের জন্য ধন্যবাদ। অনুগ্রহ করে আপনার প্রয়োজন লিখে জানান।","ভিডিও পাঠানোর জন্য ধন্যবাদ। অনুগ্রহ করে আপনার প্রয়োজন লিখে জানান।","কল করার জন্য ধন্যবাদ। অনুগ্রহ করে মেসেজে আপনার প্রয়োজন জানান।"],
 ne:["भ्वाइस सन्देशका लागि धन्यवाद। कृपया आफ्नो आवश्यकता लेखेर पठाउनुहोस्।","भिडियो पठाउनुभएकोमा धन्यवाद। कृपया आफ्नो आवश्यकता लेखेर पठाउनुहोस्।","फोन गर्नुभएकोमा धन्यवाद। कृपया सन्देशमा आफ्नो आवश्यकता बताउनुहोस्।"],
 ms:["Terima kasih atas mesej suara anda. Sila nyatakan keperluan anda dalam teks.","Terima kasih atas video tersebut. Sila nyatakan keperluan anda dalam teks.","Terima kasih kerana menghubungi kami. Sila hantar mesej tentang keperluan anda."],
 id:["Terima kasih atas pesan suara Anda. Silakan jelaskan kebutuhan Anda melalui teks.","Terima kasih atas videonya. Silakan jelaskan kebutuhan Anda melalui teks.","Terima kasih telah menelepon. Silakan kirim pesan mengenai kebutuhan Anda."],
 vi:["Cảm ơn bạn đã gửi tin nhắn thoại. Vui lòng mô tả nhu cầu bằng văn bản.","Cảm ơn bạn đã gửi video. Vui lòng mô tả nhu cầu bằng văn bản.","Cảm ơn bạn đã gọi. Vui lòng gửi tin nhắn mô tả nhu cầu của bạn."],
 en:['Thank you for your voice message. Please describe your request in text so we can help.','Thank you for the video. Please describe what you need in text.','Thank you for calling. Please send your request in a message so our team can assist.'],
 zh:['感谢您的语音留言，请用文字描述您的需求，方便我们为您服务。','感谢您发送视频，请用文字说明您的需求。','感谢您的来电，请发送文字说明需求，我们会为您服务。'],
 es:['Gracias por su mensaje de voz. Describa su solicitud por escrito.','Gracias por el video. Describa su necesidad por escrito.','Gracias por llamar. Envíenos su solicitud por mensaje.'],
 fr:['Merci pour votre message vocal. Décrivez votre demande par écrit.','Merci pour la vidéo. Décrivez votre besoin par écrit.','Merci pour votre appel. Envoyez-nous votre demande par message.'],
 pt:['Obrigado pela mensagem de voz. Descreva seu pedido por escrito.','Obrigado pelo vídeo. Descreva sua necessidade por escrito.','Obrigado pela ligação. Envie seu pedido por mensagem.'],
 ar:['شكرًا على رسالتك الصوتية. يرجى توضيح طلبك كتابةً.','شكرًا على الفيديو. يرجى توضيح احتياجك كتابةً.','شكرًا لاتصالك. يرجى إرسال طلبك في رسالة.']
};
const apologies={"en":["Sorry, we cannot listen to voice messages right now. Please tell us what you need in text.","Sorry, we cannot take voice or video calls right now. Please send us a message."],"zh":["抱歉，目前无法收听语音留言，请用文字告诉我们您的需求。","抱歉，暂时无法接听语音或视频来电，请发送文字消息。"],"ms":["Maaf, kami tidak dapat mendengar mesej suara buat masa ini. Sila nyatakan keperluan anda secara bertulis.","Maaf, kami tidak dapat menerima panggilan suara atau video buat masa ini. Sila hantar mesej."],"id":["Maaf, saat ini kami tidak dapat mendengarkan pesan suara. Silakan jelaskan kebutuhan Anda melalui teks.","Maaf, saat ini kami tidak dapat menerima panggilan suara atau video. Silakan kirim pesan."],"vi":["Xin lỗi, hiện tại chúng tôi chưa thể nghe tin nhắn thoại. Vui lòng nhắn tin về nhu cầu của bạn.","Xin lỗi, hiện tại chúng tôi không thể nghe cuộc gọi thoại hoặc video. Vui lòng gửi tin nhắn."],"es":["Lo sentimos, ahora no podemos escuchar mensajes de voz. Indíquenos por escrito qué necesita.","Lo sentimos, ahora no podemos atender llamadas de voz o vídeo. Envíenos un mensaje."],"fr":["Désolés, nous ne pouvons pas écouter les messages vocaux pour le moment. Décrivez votre demande par écrit.","Désolés, nous ne pouvons pas répondre aux appels audio ou vidéo pour le moment. Envoyez-nous un message."],"pt":["Desculpe, não podemos ouvir mensagens de voz no momento. Informe sua necessidade por escrito.","Desculpe, não podemos atender chamadas de voz ou vídeo no momento. Envie uma mensagem."],"ar":["نعتذر، لا يمكننا الاستماع إلى الرسائل الصوتية حاليًا. يرجى كتابة طلبك.","نعتذر، لا يمكننا الرد على المكالمات الصوتية أو المرئية حاليًا. يرجى إرسال رسالة."],"bn":["দুঃখিত, এখন আমরা ভয়েস মেসেজ শুনতে পারছি না। অনুগ্রহ করে লিখে আপনার প্রয়োজন জানান।","দুঃখিত, এখন আমরা ভয়েস বা ভিডিও কল ধরতে পারছি না। অনুগ্রহ করে মেসেজ পাঠান।"],"ne":["माफ गर्नुहोस्, अहिले हामी भ्वाइस सन्देश सुन्न सक्दैनौँ। कृपया आफ्नो आवश्यकता लेखेर पठाउनुहोस्।","माफ गर्नुहोस्, अहिले हामी भ्वाइस वा भिडियो कल उठाउन सक्दैनौँ। कृपया सन्देश पठाउनुहोस्।"]};
function callReply(lang){return (apologies[lang]||apologies.en)[1];}
function routeMedia(matcher,{state=null,clock=Date.now(),account,previousLanguage,advertisement=false},kind){
 const valid=state&&state.account===account&&clock<state.expires,lang=language('',valid?previousLanguage||state.lang:previousLanguage),words=mediaCopy[lang],intent=kind==='audio'?'语音引导':kind==='call'?'来电引导':'视频引导';
 const apology=kind==='call'?callReply(lang):kind==='audio'?apologies[lang][0]:words[1];
 if((advertisement||valid&&state.adChoice)&&!(valid&&!state.menu)){const route=routeIntent(matcher,'',{state,clock,account,previousLanguage,advertisement});if(route){const reply=apology+'\n\n'+route.plan.reply;return route.plan.menu?{...route,rule:{intent},match:{intent,reply},plan:{...route.plan,reply}}:{...route,plan:{...route.plan,reply}};}}
 if(!valid&&(kind==='call'||kind==='audio')){const route=guide(matcher,clock,account,false,null,lang);if(route)return {...route,rule:{intent},match:{intent,reply:apology+'\n\n'+route.plan.reply},plan:{...route.plan,reply:apology+'\n\n'+route.plan.reply}};}
 // No transcript: ask for text but do not advance, clear or fill an active flow.
 const reply=apology;
 return {rule:{intent},match:{intent,reply},plan:{reply,mediaId:'',state:valid?state:null,fields:[],done:false,handoff:false,menu:true}};
}
module.exports={assistanceLabel,confirmConflict,semanticMode,language,requestedLanguage,adPrefillReplyLanguage,menuCopy,isGreeting,isAcknowledgement,isQuietAcknowledgement,isPeerAwayReply,routeIntent,directory,imageTextRoute,routeImage,routeMedia,callReply,postAttachmentState,FOLLOWUP_MS};
