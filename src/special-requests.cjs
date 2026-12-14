'use strict';
const {localDigits}=require('./localization.cjs');
const norm=s=>localDigits(String(s??'').normalize('NFKC')).trim().toLowerCase();
function requestsEmail(message){
 const t=norm(message).replace(/[?!？。！.]+$/u,'').trim();
 if(!t||t.length>180||t.includes('@')||/[\r\n]/.test(t))return false;
 return /^(?:mail id|email id|email pls|(?:please )?(?:send|share|provide|give)(?: me)? (?:your )?(?:mail|email) id|e-?mail(?: address| id)?(?: please| pls)?|(?:your|company|sales|contact|official) e-?mail(?: address)?|(?:what(?: is|'s)|may i have|can i (?:have|get)|could i have|(?:please )?(?:send|share|provide|give)(?: me)?|(?:can|could) you (?:send|share|provide|give)(?: me)?|i (?:need|want)) (?:your |the |company |sales |contact |official )*e-?mail(?: address| id)?(?: please| pls)?|(?:请问|请提供|请发|发一下|给我)?(?:你们的|贵公司的|公司|官方|联系)?(?:邮箱|电子邮箱|电子邮件地址)(?:是多少|是什么|地址|吗)?|(?:votre |adresse )?(?:e-mail|email|courriel)(?: professionnel)?(?: s'il vous plaît)?|(?:quelle est |donnez-moi )votre adresse (?:e-mail|email|courriel)|(?:su |tu |el )?correo(?: electrónico)?(?: por favor)?|(?:cuál es|cual es) (?:su|tu) correo(?: electrónico)?|(?:seu |o )?e-mail(?: por favor)?|qual é o seu e-mail|(?:alamat )?emel(?: anda)?|(?:alamat )?email(?: anda| perusahaan)?|(?:cho tôi )?(?:địa chỉ )?email(?: của bạn)?|(?:البريد الإلكتروني|بريدكم الإلكتروني|ما هو بريدكم الإلكتروني)|(?:ইমেইল|ইমেল|আপনার ইমেইল|ইমেইল ঠিকানা)|(?:इमेल|ईमेल|तपाईंको इमेल|इमेल ठेगाना))$/iu.test(t);
}

// Only verified public corporate details. No inferred local offices,
// commercial commitments, bank details, stock, prices or technical specs.
// Sources: https://ke.jovision.com/contact.html and /about_us.html.
const facts={email:'info@jovision.com',website:'https://www.jovision.com/',support:'+86 136 9860 6826'};
const headquarters={
 en:'Our headquarters is in Jinan, Shandong, China.',
 zh:'我们的总部位于中国山东省济南市。',
 ms:'Ibu pejabat kami terletak di Jinan, Shandong, China.',
 id:'Kantor pusat kami berada di Jinan, Shandong, Tiongkok.',
 vi:'Trụ sở chính của chúng tôi tại Tế Nam, Sơn Đông, Trung Quốc.',
 es:'Nuestra sede central está en Jinan, Shandong, China.',
 fr:'Notre siège social se trouve à Jinan, dans le Shandong, en Chine.',
 pt:'Nossa sede fica em Jinan, Shandong, China.',
 ar:'يقع مقرنا الرئيسي في جينان، شاندونغ، الصين.',
 bn:'আমাদের প্রধান কার্যালয় চীনের শানডং প্রদেশের জিনানে।',
 ne:'हाम्रो मुख्यालय चीनको शानडोङ प्रान्तको जिनानमा छ।'
};
const followup={
 en:'Thank you for your question. We will check the details and get back to you as soon as possible.',
 zh:'感谢您的咨询，我们会先确认具体情况，再尽快回复您。',
 ms:'Terima kasih atas pertanyaan anda. Kami akan menyemak maklumat dan menghubungi anda semula secepat mungkin.',
 id:'Terima kasih atas pertanyaan Anda. Kami akan memastikan detailnya dan segera menghubungi Anda kembali.',
 vi:'Cảm ơn bạn đã hỏi. Chúng tôi sẽ kiểm tra thông tin và phản hồi bạn sớm nhất có thể.',
 es:'Gracias por su consulta. Confirmaremos los detalles y le responderemos lo antes posible.',
 fr:'Merci pour votre question. Nous allons vérifier les informations et vous répondrons dès que possible.',
 pt:'Obrigado pela sua consulta. Vamos confirmar os detalhes e responder assim que possível.',
 ar:'شكرًا لاستفسارك. سنتحقق من التفاصيل ونرد عليك في أقرب وقت ممكن.',
 bn:'আপনার প্রশ্নের জন্য ধন্যবাদ। আমরা বিস্তারিত যাচাই করে যত দ্রুত সম্ভব আপনাকে জানাব।',
 ne:'तपाईंको प्रश्नका लागि धन्यवाद। हामी विवरण जाँच गरी सकेसम्म छिटो जवाफ दिनेछौँ।'
};
// Anchored direct company-information requests, not a customer's own address
// or shipping destination. Distinct language cues override ambiguous defaults.
const location=[
 ['en',/^(?:(?:hi[ ,]+)?where (?:are you(?: located| based| from)?|is (?:your|the) (?:company|office|headquarters)(?: located)?|(?:do you|is jovision) (?:operate|located))|(?:your |company |office |headquarters )?(?:location|address)(?: please| pls)?|(?:what is|what's|please (?:send|share)|can you (?:send|share)) (?:me )?your (?:company |office )?(?:address|location)|which country (?:are you in|are you from)|which city (?:are you in|are you based in))$/iu],
 ['zh',/^(?:请问|请提供|发一下)?(?:你们(?:的)?(?:公司|总部)?|贵公司|公司|总部)(?:在|位于)?(?:哪里|哪儿|哪个国家|哪个城市|地址|位置)(?:呢|是哪里|是什么|是多少|吗)?$|^(?:公司地址|公司位置|总部地址|你们在哪|你们是哪里的)$/u],
 ['fr',/^(?:où (?:êtes-vous|se trouve votre (?:entreprise|siège))|votre adresse|adresse de votre entreprise)$/iu],
 ['es',/^(?:dónde (?:están|está su empresa|se encuentra su empresa)|de dónde son|su dirección|dirección de la empresa)$/iu],
 ['pt',/^(?:onde (?:vocês ficam|fica a empresa|fica sua empresa|vocês estão)|qual é o endereço da empresa|seu endereço)$/iu],
 ['vi',/^(?:công ty (?:bạn |của bạn )?ở đâu|địa chỉ công ty|bạn ở đâu)$/iu],
 ['ms',/^(?:di mana (?:syarikat anda|anda berada)|alamat syarikat anda)$/iu],
 ['id',/^(?:di mana (?:perusahaan anda|lokasi anda)|alamat perusahaan(?: anda)?)$/iu],
 ['ar',/^(?:أين (?:تقع شركتكم|مقر شركتكم|أنتم)|ما هو عنوان شركتكم|عنوان الشركة)$/u],
 ['bn',/^(?:আপনাদের কোম্পানি কোথায়|আপনাদের ঠিকানা|কোম্পানির ঠিকানা)$/u],
 ['ne',/^(?:तपाईंको कम्पनी कहाँ छ|कम्पनीको ठेगाना|तपाईं कहाँ हुनुहुन्छ)$/u]
];
const website=/^(?:website|web site|official website|(?:your|company) (?:website|web site)|(?:what is|what's|please (?:send|share)|can you (?:send|share)) (?:me )?your (?:official )?website|官网|公司官网|你们的官网|网站地址|site web|votre site web|sitio web|su sitio web|site oficial|situs web|laman web|trang web|الموقع الإلكتروني|ওয়েবসাইট|वेबसाइट)(?: please| pls)?$/iu;
const technical=/^(?:(?:your )?(?:technical support|after.sales|service) (?:phone|number|contact|whatsapp)(?: number)?|(?:what is|what's|please (?:send|share)) (?:me )?your (?:technical support|service) (?:phone|number|contact|whatsapp)|技术支持(?:电话|联系方式|微信|whatsapp)|售后(?:电话|联系方式))(?: please)?$/iu;
const topics=[
 ['commercial',/\b(?:moq|minimum (?:order|quantity|purchase)|sample (?:price|cost|fee|policy|availability)|free samples?|payment (?:method|terms|conditions|options)|bank (?:account|details)|credit terms|discount (?:policy|rate)|dealer (?:fee|fees|requirements|policy|policies|terms)|distributor (?:fee|fees|requirements|policy|policies|terms)|exclusiv(?:e|ity)|warranty (?:period|terms|policy)|certifications?|ce certification|fcc certification|oem (?:cost|fee|moq)|(?:cost|fee|fees) to (?:be|become) (?:one of )?(?:your |a )?(?:distributors?|dealers?))\b|起订量|最低订购量|样品(?:费用|价格|政策)|免费样品|付款方式|支付方式|付款条件|银行账户|代理(?:费用|政策|条件|要求)|独家代理|质保(?:多久|期限|政策)|认证证书|价格表/iu],
 ['logistics',/\b(?:shipping (?:cost|fee|fees|charges|time|method|options)|delivery (?:time|cost|fee|lead time|schedule)|lead time|in stock|stock availability|ready stock|freight|customs (?:duty|fees)|shipping to|ship to|deliver to|sample delivery)\b|运费|交货期|交期|发货时间|多久发货|多久到货|有现货|库存|能发到|可以发到|海关费用|到货时间/iu],
 ['local',/\b(?:local (?:dealer|distributor|agent|office|store|warehouse|service center)|(?:dealer|distributor|agent|office|store|warehouse|branch) (?:in|near) |(?:your|the) factory address|where is (?:your|the) factory|visit (?:your|the) (?:factory|office|company)|factory tour|(?:map|gps) (?:location|link))\b|当地(?:代理|经销商|门店|仓库|办事处)|附近(?:代理|门店)|(?:参观|拜访)(?:你们|贵公司|工厂|公司)|工厂地址|工厂在哪|工厂在哪里|地图定位|技术支持微信|微信号/iu],
 ['commercial',/^(?:quantidade mínima|pedido mínimo|formas? de pagamento|conditions de paiement|quantité minimale|cantidad mínima|formas? de pago|minimum order quantity|jumlah minimum|ขั้นต่ำ|số lượng tối thiểu|الحد الأدنى للطلب|طريقة الدفع|সর্বনিম্ন অর্ডার|न्यूनतम अर्डर)$/iu],
 ['logistics',/^(?:frais de livraison|délai de livraison|tiempo de entrega|costo de envío|coste de envío|prazo de entrega|frete|ongkos kirim|biaya pengiriman|kos penghantaran|phí vận chuyển|thời gian giao hàng|تكلفة الشحن|مدة التسليم|ডেলিভারি খরচ|ढुवानी खर्च)$/iu]
];
function specialRequest(message,lang='en'){
 const raw=String(message??'').normalize('NFKC').trim(),t=norm(raw).replace(/[?？!！.。]+$/u,'').trim();
 if(!t||t.length>500||/[\r\n]/.test(t)||t.includes('@'))return null;
 if(requestsEmail(raw))return {kind:'email',intent:'Email',reply:facts.email};
 if(website.test(t))return {kind:'website',intent:'Website',reply:facts.website};
 if(technical.test(t)&&!/微信/u.test(t))return {kind:'support_contact',intent:'Technical support contact',reply:'WhatsApp: '+facts.support};
 for(const [code,re] of location)if(re.test(t))return {kind:'location',intent:'Location',reply:headquarters[code]||headquarters.en};
 // A quotation request with identifiable product/count belongs to purchase.
 // Only explicit special topics, or a clear enquiry about them, defer.
 if(/^(?:my|our)\s+(?:address|location|payment|shipping|warehouse|stock)\b|^(?:i|we)\s+(?:have|offer|provide|sell|ship)\b|^(?:我的|我们的)(?:地址|库存|付款方式)/iu.test(t))return null;
 const topic=topics.find(([,re])=>re.test(t));
 if(!topic)return null;
 const question=/[?？]/u.test(raw)||/^(?:what|where|when|which|how|can|could|do|does|is|are|will|please|may|would|i (?:need|want|would like)|tell me|send|share|请问|请提供|能否|可以|是否|有没有|多久|多少)/iu.test(t);
 // Avoid consuming a normal product/quantity answer mentioning a preference.
 const short=t.length<=80&&!/\b(?:pcs|units|pieces|nos)\b|\d+\s*台/iu.test(t);
 if(!question&&!short)return null;
 const cues=[['fr',/frais de livraison|délai de livraison|conditions de paiement|quantité minimale/iu],['es',/tiempo de entrega|cost[eo] de envío|cantidad mínima|formas? de pago/iu],['pt',/prazo de entrega|frete|quantidade mínima|formas? de pagamento/iu],['vi',/phí vận chuyển|thời gian giao hàng|số lượng tối thiểu/iu],['ms',/kos penghantaran/iu],['id',/ongkos kirim|biaya pengiriman|jumlah minimum/iu]];
 const answerLang=cues.find(([,re])=>re.test(t))?.[0]||lang;
 return {kind:'special_followup',intent:({commercial:'Commercial inquiry',logistics:'Shipping inquiry',local:'Location inquiry'})[topic[0]],reply:followup[answerLang]||followup.en,handoff:true};
}
module.exports={specialRequest,requestsEmail};
