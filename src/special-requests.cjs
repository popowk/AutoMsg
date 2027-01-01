'use strict';
const {storeLocale}=require('./customer-context.cjs');
const {localDigits}=require('./localization.cjs');
const {isCountryName}=require('./customer-attribution.cjs');
const {rejectsManufacturing}=require('./intent-evidence.cjs');
const norm=s=>localDigits(String(s??'').normalize('NFKC')).trim().toLowerCase();
function requestsEmail(message){
 const t=norm(message).replace(/[?!？。！.]+$/u,'').trim();
 if(!t||t.length>180||t.includes('@')||/[\r\n]/.test(t))return false;
 return /^(?:mail id|email id|email pls|(?:please )?(?:send|share|provide|give)(?: me)? (?:your )?(?:mail|email) id|e-?mail(?: address| id)?(?: please| pls)?|(?:your|company|sales|contact|official) e-?mail(?: address)?|(?:what(?: is|'s)|may i have|can i (?:have|get)|could i have|(?:please )?(?:send|share|provide|give)(?: me)?|(?:can|could) you (?:send|share|provide|give)(?: me)?|i (?:need|want)) (?:your |the |company |sales |contact |official )*e-?mail(?: address| id)?(?: please| pls)?|(?:请问|请提供|请发|发一下|给我)?(?:你们的|贵公司的|公司|官方|联系)?(?:邮箱|电子邮箱|电子邮件地址)(?:是多少|是什么|地址|吗)?|(?:votre |adresse )?(?:e-mail|email|courriel)(?: professionnel)?(?: s'il vous plaît)?|(?:quelle est |donnez-moi )votre adresse (?:e-mail|email|courriel)|(?:su |tu |el )?correo(?: electrónico)?(?: por favor)?|(?:cuál es|cual es) (?:su|tu) correo(?: electrónico)?|(?:seu |o )?e-mail(?: por favor)?|qual é o seu e-mail|(?:alamat )?emel(?: anda)?|(?:alamat )?email(?: anda| perusahaan)?|(?:cho tôi )?(?:địa chỉ )?email(?: của bạn)?|(?:البريد الإلكتروني|بريدكم الإلكتروني|ما هو بريدكم الإلكتروني)|(?:ইমেইল|ইমেল|আপনার ইমেইল|ইমেইল ঠিকানা)|(?:इमेल|ईमेल|तपाईंको इमेल|इमेल ठेगाना))$/iu.test(t);
}

// Only verified public corporate details. No inferred local offices,
// commercial commitments, bank details, stock, prices or technical specs.
// Overseas website and headquarters confirmed by the account administrator.
const facts={email:'info@jovision.com',website:'https://www.jovisionsecurity.com',support:'+86 136 9860 6826'};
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
// General company-location questions are handled as local-distributor lookups.
// Only an explicit headquarters question receives the verified Jinan address.
const headquartersLocation=[
 ['en',/^(?:where (?:is|are) (?:your )?(?:headquarters|head office|main office)(?: located)?|(?:your )?(?:headquarters|head office|main office) (?:address|location)|what is (?:your )?(?:headquarters|head office) address)$/iu],
 ['zh',/^(?:请问|请提供|发一下)?(?:你们(?:的)?|贵公司|公司)?(?:中国)?(?:总部|总公司)(?:在哪里|哪儿|在哪|地址|位置|在什么地方)?$/u],
 ['fr',/^(?:où (?:se trouve|est) votre siège social|adresse de votre siège social)$/iu],
 ['es',/^(?:dónde está su sede central|dirección de su sede central)$/iu],
 ['pt',/^(?:onde fica (?:a )?sua sede|endereço da sede)$/iu]
];
const location=[
 ['en',/^(?:(?:hi[ ,]+)?where (?:are you(?: located| based| from)?|is (?:your|the) (?:company|office)(?: located)?|(?:do you|is jovision) (?:operate|located))|(?:your |company |office )?(?:location|address)(?: please| pls)?|(?:what is|what's|please (?:send|share)|can you (?:send|share)) (?:me )?your (?:company |office )?(?:address|location)|which country (?:are you in|are you from)|which city (?:are you in|are you based in))$/iu],
 ['zh',/^(?:请问|请提供|发一下)?(?:你们(?:的)?(?:公司)?|贵公司|公司)(?:在|位于)?(?:哪里|哪儿|哪个国家|哪个城市|地址|位置)(?:呢|是哪里|是什么|是多少|吗)?$|^(?:公司地址|公司位置|你们在哪|你们是哪里的)$/u],
 ['fr',/^(?:où (?:êtes-vous|se trouve votre entreprise)|votre adresse|adresse de votre entreprise)$/iu],
 ['es',/^(?:dónde (?:están|está su empresa|se encuentra su empresa)|de dónde son|su dirección|dirección de la empresa)$/iu],
 ['pt',/^(?:onde (?:vocês ficam|fica a empresa|fica sua empresa|vocês estão)|qual é o endereço da empresa|seu endereço)$/iu],
 ['vi',/^(?:công ty (?:bạn |của bạn )?ở đâu|địa chỉ công ty|bạn ở đâu)$/iu],
 ['ms',/^(?:di mana (?:syarikat anda|anda berada)|alamat syarikat anda)$/iu],
 ['id',/^(?:di mana (?:perusahaan anda|lokasi anda)|alamat perusahaan(?: anda)?)$/iu],
 ['ar',/^(?:أين (?:تقع شركتكم|أنتم)|ما هو عنوان شركتكم|عنوان الشركة)$/u],
 ['bn',/^(?:আপনাদের কোম্পানি কোথায়|আপনাদের ঠিকানা|কোম্পানির ঠিকানা)$/u],
 ['ne',/^(?:तपाईंको कम्पनी कहाँ छ|कम्पनीको ठेगाना|तपाईं कहाँ हुनुहुन्छ)$/u]
];
// Questions about an office in a named market are not headquarters questions.
const internationalOffice=[
 ['fr',/^(?:o[uù] (?:est|se trouve) votre (?:bureau|entreprise)|adresse de votre (?:bureau|entreprise))\s+(?:en|à|au|aux)\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu],
 ['es',/^(?:d[oó]nde (?:est[aá]|se encuentra) su (?:oficina|empresa)|direcci[oó]n de su (?:oficina|empresa))\s+en\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu],
 ['pt',/^(?:onde fica (?:a )?sua (?:empresa|loja)|endere[cç]o (?:da|de sua) (?:empresa|loja))\s+(?:em|no|na)\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu],
 ['ms',/^(?:alamat|lokasi) (?:syarikat|pejabat) (?:anda )?di\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu],
 ['id',/^(?:alamat|lokasi) (?:perusahaan|kantor) (?:anda )?di\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu],
 ['vi',/^(?:địa chỉ|vị trí) (?:công ty|văn phòng) (?:của bạn )?ở\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu],
 ['ar',/^(?:أين (?:تقع شركتكم|يقع مكتبكم)|عنوان (?:الشركة|المكتب))\s+في\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[؟?!.]*$/u]
];
function explicitLocation(raw){
 const text=String(raw??'').normalize('NFKC').trim().replace(/^[¿¡]+/u,'');
 for(const [lang,re] of internationalOffice){const match=text.match(re);if(match)return {lang,place:match[1].trim().replace(/[.]+$/u,'')};}
 const en=text.match(/^(?:where (?:are you|is (?:your )?(?:company|office))(?: located| based)?|(?:(?:what is|what's) )?(?:your |company )?(?:address|location))\s+(?:in|at)\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu);
 if(en)return {lang:'en',place:en[1].trim().replace(/[.]+$/u,'')};
 const zh=text.match(/^(?:请问)?(?:你们(?:的)?公司?|贵公司|公司)(?:在|位于)([\p{L}\p{M}]{2,30})(?:哪里|哪儿|地址|位置)[？?！!。.]?$/u);
 return zh?{lang:'zh',place:zh[1]}:null;
}
const website=/^(?:website|web site|official website|(?:your|company) (?:website|web site)|(?:what is|what's|please (?:send|share)|can you (?:send|share)) (?:me )?your (?:official )?website|官网|公司官网|你们的官网|网站地址|site web|votre site web|sitio web|su sitio web|site oficial|situs web|laman web|trang web|الموقع الإلكتروني|ওয়েবসাইট|वेबसाइट)(?: please| pls)?$/iu;
const technical=/^(?:(?:your )?(?:technical support|after.sales|service) (?:phone|number|contact|whatsapp)(?: number)?|(?:what is|what's|please (?:send|share)) (?:me )?your (?:technical support|service) (?:phone|number|contact|whatsapp)|技术支持(?:电话|联系方式|微信|whatsapp)|售后(?:电话|联系方式))(?: please)?$/iu;
const topics=[
 ['commercial',/\b(?:moq|minimum (?:order|quantity|purchase)|sample (?:price|cost|fee|policy|availability)|free samples?|payment (?:method|terms|conditions|options)|bank (?:account|details)|credit terms|discount (?:policy|rate)|dealer (?:fee|fees|requirements|policy|policies|terms)|distributor (?:fee|fees|requirements|policy|policies|terms)|exclusiv(?:e|ity)|warranty (?:period|terms|policy)|certifications?|ce certification|fcc certification|oem (?:cost|fee|moq)|(?:cost|fee|fees) to (?:be|become) (?:one of )?(?:your |a )?(?:distributors?|dealers?))\b|起订量|最低订购量|样品(?:费用|价格|政策)|免费样品|付款方式|支付方式|付款条件|银行账户|代理(?:费用|政策|条件|要求)|独家代理|质保(?:多久|期限|政策)|认证证书|价格表/iu],
 ['logistics',/\b(?:shipping (?:cost|fee|fees|charges|time|method|options)|delivery (?:time|cost|fee|lead time|schedule)|lead time|in stock|stock availability|ready stock|freight|customs (?:duty|fees)|shipping to|ship to|deliver to|sample delivery)\b|运费|交货期|交期|发货时间|多久发货|多久到货|有现货|库存|能发到|可以发到|海关费用|到货时间/iu],
 ['local',/\b(?:local (?:dealer|distributor|agent|office|store|warehouse|service center)|(?:dealer|distributor|agent|office|store|warehouse|branch) (?:in|near) |(?:your|the) factory address|where is (?:your|the) factory|visit (?:your|the) (?:factory|office|company)|factory tour|(?:map|gps) (?:location|link))\b|当地(?:代理|经销商|门店|仓库|办事处)|附近(?:代理|门店)|(?:参观|拜访)(?:你们|贵公司|工厂|公司)|工厂地址|工厂在哪|工厂在哪里|地图定位|技术支持微信|微信号/iu],
 ['commercial',/^(?:quantidade mínima|pedido mínimo|formas? de pagamento|conditions de paiement|quantité minimale|cantidad mínima|formas? de pago|minimum order quantity|jumlah minimum|ขั้นต่ำ|số lượng tối thiểu|الحد الأدنى للطلب|طريقة الدفع|সর্বনিম্ন অর্ডার|न्यूनतम अर्डर)$/iu],
 ['logistics',/^(?:frais de livraison|délai de livraison|tiempo de entrega|costo de envío|coste de envío|prazo de entrega|frete|ongkos kirim|biaya pengiriman|kos penghantaran|phí vận chuyển|thời gian giao hàng|تكلفة الشحن|مدة التسليم|ডেলিভারি খরচ|ढुवानी खर्च)$/iu]
];
const dealerCopy={
 en:['Which country and city are you located in? We will check for a suitable local distributor.','Which city are you located in? We will check for a suitable local distributor.','Thank you. We will check for a suitable distributor in your area and get back to you.'],
 zh:['请问您在哪个国家和城市？我们会帮您确认合适的当地代理商。','请问您在哪个城市？我们会帮您确认合适的当地代理商。','感谢您的咨询，我们会根据您的所在地确认合适的代理商，再尽快回复您。'],
 ms:['Di negara dan bandar manakah anda berada? Kami akan menyemak pengedar yang sesuai.','Di bandar manakah anda berada? Kami akan menyemak pengedar yang sesuai.','Terima kasih. Kami akan menyemak pengedar di kawasan anda dan menghubungi anda semula.'],
 id:['Anda berada di negara dan kota mana? Kami akan mencari distributor yang sesuai.','Anda berada di kota mana? Kami akan mencari distributor yang sesuai.','Terima kasih. Kami akan memeriksa distributor di wilayah Anda dan segera menghubungi Anda kembali.'],
 vi:['Bạn ở quốc gia và thành phố nào? Chúng tôi sẽ kiểm tra đại lý phù hợp.','Bạn ở thành phố nào? Chúng tôi sẽ kiểm tra đại lý phù hợp.','Cảm ơn bạn. Chúng tôi sẽ kiểm tra đại lý phù hợp tại khu vực của bạn và phản hồi.'],
 es:['¿En qué país y ciudad se encuentra? Buscaremos un distribuidor adecuado.','¿En qué ciudad se encuentra? Buscaremos un distribuidor adecuado.','Gracias. Consultaremos qué distribuidor puede atenderle en su zona y le responderemos.'],
 fr:['Dans quel pays et quelle ville êtes-vous ? Nous vérifierons quel distributeur peut vous aider.','Dans quelle ville êtes-vous ? Nous vérifierons quel distributeur peut vous aider.','Merci. Nous vérifierons quel distributeur peut vous aider dans votre région et vous répondrons.'],
 pt:['Em que país e cidade você está? Vamos verificar um distribuidor adequado.','Em que cidade você está? Vamos verificar um distribuidor adequado.','Obrigado. Vamos verificar um distribuidor adequado na sua região e retornar o contato.'],
 ar:['في أي دولة ومدينة أنت؟ سنتحقق من الموزع المناسب لك.','في أي مدينة أنت؟ سنتحقق من الموزع المناسب لك.','شكرًا لك. سنتحقق من الموزع المناسب في منطقتك ونرد عليك.'],
 bn:['আপনি কোন দেশ ও শহরে আছেন? আমরা উপযুক্ত স্থানীয় পরিবেশক যাচাই করব।','আপনি কোন শহরে আছেন? আমরা উপযুক্ত স্থানীয় পরিবেশক যাচাই করব।','ধন্যবাদ। আমরা আপনার এলাকার উপযুক্ত পরিবেশক যাচাই করে জানাব।'],
 ne:['तपाईं कुन देश र सहरमा हुनुहुन्छ? हामी उपयुक्त स्थानीय वितरक खोज्नेछौँ।','तपाईं कुन सहरमा हुनुहुन्छ? हामी उपयुक्त स्थानीय वितरक खोज्नेछौँ।','धन्यवाद। हामी तपाईंको क्षेत्रमा उपयुक्त वितरकबारे जाँच गरेर जवाफ दिनेछौँ।']
};
const partnerApplication=t=>/^(?:[¿¡]\s*)?(?:comment devenir|je (?:veux|souhaite|voudrais) devenir|(?:c[oó]mo puedo|c[oó]mo ser|quiero|quisiera|deseo) (?:ser|convertirme en)|como (?:posso|ser) (?:ser |me tornar )?|(?:quero|gostaria de) (?:ser|me tornar)|(?:bagaimana cara|macam mana nak|(?:saya|kami) (?:ingin|mahu|mau|nak)) (?:menjadi|jadi)|(?:tôi|chúng tôi) muốn trở thành|làm sao để trở thành|كيف أصبح|أريد أن أصبح|আমি .*হতে চাই|কিভাবে .*হতে পারি|म .*बन्न चाहन्छु|कसरी .*बन्न सकिन्छ)/iu.test(t);
const becomingDealer=t=>/(?:\b(?:become|becoming|be|work as|apply (?:as|to be|to become)|want to be|want to become|interested in becoming|looking to become|hope to become|plan to become)\s+(?:your |a |an |one of your )?(?:local |authorized )?(?:dealer|distributor|agent|reseller)|\b(?:interested in|looking to|applying to)\s+(?:becoming|be|join)\s+(?:your |a |an )?(?:dealer|distributor|agent|reseller)|想(?:成为|做|当)(?:你们的|当地)?代理|申请代理)/iu.test(t);
function localDealerRequest(raw,lang='en'){
 const store=storeLocale(raw);
 if(store)return {kind:'local_dealer',intent:'Local distributor inquiry',copy:dealerCopy[store]||dealerCopy.en,lang:store,place:''};
 const t=norm(raw).replace(/[?？؟!！.。]+$/u,'').trim();
 if(!t||t.length>500||t.includes('@'))return null;
 // A short location question may be split by a question mark or a line break.
 // Match the whole request before relaxing whitespace for this form alone.
 const short=t.replace(/\s+/gu,' ');
 if(/^(?:(?:where (?:are|can i find)|do you have) (?:your |any )?local (?:agents|dealers|distributors|resellers)|(?:your )?local (?:agents?|dealers?|distributors?|resellers?)[ ,:.?!؟。-]+where(?: (?:are they|can i find them))?)$/u.test(short)){
  return {kind:'local_dealer',intent:'Local distributor inquiry',copy:dealerCopy[lang]||dealerCopy.en,lang,place:''};
 }
 if(/[\r\n]/.test(t))return null;
 // Becoming a distributor is a different sales intent from finding one.
 if(becomingDealer(t)||partnerApplication(t))return null;
 // Short country questions are easy to mistake for a menu selection.
 // Require a real place, not a fee, job title or application keyword.
 const brief=String(raw).normalize('NFKC').trim().match(/^(?:distribut[oe]rs?|dealers?|resellers?|agents?)\s+(?:(?:in|for)\s+)?([\p{L}\p{M} .,'’-]{2,60}?)\s*\?+$/iu);
 if(brief&&isCountryName(brief[1]))return {kind:'local_dealer',intent:'Local distributor inquiry',copy:dealerCopy.en,lang:'en',place:brief[1].trim()};
 // Distribution channels refer to existing partners, not recorder channels.
 const channel=String(raw).normalize('NFKC').trim().replace(/[,!.?\s]+(?:thank you|thanks)(?: very much)?[.!\s]*$/iu,'');
 const lookup=channel.match(/\b(?:do you have|does (?:jovision|your company) have|is there|are there|where (?:is|are)|looking for|can you share)\s+(?:(?:your|an?|any|the|official|authori[sz]ed|local)\s+)*(?:distribution (?:channels?|partners?|networks?)|distributors?|dealers?)\s+(?:in|for|near)\s+([\p{L}\p{M}][\p{L}\p{M} ’'-]{0,75})[?!.]*$/iu);
 if(lookup)return {kind:'local_dealer',intent:'Local distributor inquiry',copy:dealerCopy.en,lang:'en',place:lookup[1].trim()};
 // A named importer address is a lookup for an existing partner, not an application.
 const importer=String(raw).normalize('NFKC').trim().match(/^where\s+(?:is|are)\s+(?:(?:your|the)\s+)?(?:importer|distributor|dealer)(?:['’]s)?\s+(?:(?:location|address|located)\s+)?(?:in|near)\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?！!.\s]*$/iu);
 if(importer){const place=importer[1].trim().replace(/[.!,]+$/u,'').trim();if(place)return {kind:'local_dealer',intent:'Local distributor inquiry',copy:dealerCopy.en,lang:'en',place};}
 const cues=[
 ['en',/\b(?:local (?:dealer|distributor|agent|reseller|store)|(?:dealer|distributor|agent|reseller|store) (?:in|near) |(?:where|how) (?:can|do) i (?:buy|find|contact) (?:your |a |the )?(?:dealer|distributor|agent|reseller)|(?:dealer|distributor|agent|reseller) (?:near me|in my country)|(?:do you|does (?:jovision|your company)) have (?:a |an |any |your )?(?:local )?(?:dealers?|distributors?|agents?|resellers?)|(?:i|we) (?:need|want|am looking for|are looking for) (?:a |an |your |local )?(?:dealer|distributor|agent|reseller)|(?:buy|purchase|order) from (?:your|a|the) (?:local )?(?:dealer|distributor|agent|reseller))\b/iu],
 ['zh',/(?:当地|本地|附近)(?:代理商?|经销商|门店)|(?:哪里|哪儿|有没有|有无|怎么找|想找|需要|寻找)(?:你们的|当地|本地)?(?:代理商|经销商|代理|经销)|(?:有|有没有)(?:你们的|当地|本地)?(?:代理商|经销商|代理|经销)(?:吗|呢)?|(?:代理商|经销商)(?:在哪里|在哪儿|联系方式|地址)|(?:在|位于)[\p{L}\p{M}]{2,25}(?:有|是否有)?(?:当地|本地)?(?:代理商|经销商|代理|经销)(?:吗|呢)?/u],
 ['fr',/\b(?:distributeur|revendeur) (?:local|près de chez moi|dans mon pays|à |en |au |aux )/iu],
 ['es',/\b(?:distribuidor|revendedor) (?:local|cerca de mí|en mi país|en )/iu],
 ['pt',/\b(?:distribuidor|revendedor) (?:local|perto de mim|no meu país|em |no |na )/iu],
 ['vi',/(?:đại lý|nhà phân phối) (?:địa phương|gần tôi|ở )/iu],
 ['ms',/(?:pengedar|ejen) (?:tempatan|berdekatan|di )/iu],
 ['id',/(?:distributor|agen) (?:lokal|terdekat|di )/iu],
 ['ar',/(?:موزع محلي|وكيل محلي|موزع في|وكيل في|أقرب موزع)/u],
 ['bn',/(?:স্থানীয় পরিবেশক|স্থানীয় ডিলার|নিকটস্থ ডিলার|(?:পরিবেশক|ডিলার|ডিস্ট্রিবিউটর)(?:ের)?\s+(?:কোথায়|ঠিকানা|ফোন নম্বর)|[\p{L}\p{M}]+(?:ে|য়|তে)\s+(?:আপনাদের\s+)?(?:পরিবেশক|ডিলার)\s+আছে)/u],
 ['ne',/(?:(?:स्थानीय|नजिकको)\s+(?:[वब]ितरक|ड[िी]लर)|[\p{L}\p{M}]+मा\s+(?:तपाईंको\s+)?(?:[वब]ितरक|ड[िी]लर)\s+छ|(?:[वब]ितरक|ड[िी]लर)(?:को)?\s+(?:कहाँ|कता|को हो|सम्पर्क नम्बर|फोन नम्बर|ठेगाना))/u]];
 if(/(?:哪里|在哪|哪家|有没|是否有|谁|有没有).{0,12}(?:销售网点|销售渠道|销售点|销售门店|门店|经销网点)|(?:销售网点|销售渠道|销售点|销售门店|门店|经销网点).{0,10}(?:在哪|哪里|有吗)/u.test(t)&&!/(?:不是|不要|不想|成为|加入|加盟|开设|设立|开店|招聘|工作|故障|坏了|密码)/u.test(t)){
  return {kind:'local_dealer',intent:'Local distributor inquiry',copy:dealerCopy.zh,lang:'zh',place:''};
 }
 const hit=cues.find(([,re])=>re.test(t));if(!hit)return null;
 const language=hit[0]==='en'?lang:hit[0],copy=dealerCopy[language]||dealerCopy.en;
 // Record only a place explicitly supplied by the customer; phone country is a hint.
 const text=String(raw).normalize('NFKC').trim();
 const en=[
  text.match(/\b(?:dealer|distributor|agent|reseller|store)\s+(?:in|near)\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu),
  text.match(/\b(?:i am|i'm|we are|currently located|located|based)\s+(?:currently\s+)?(?:in|at)\s+(?:the\s+)?([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,59}?)(?=\s*(?:[,;!?]|\.|and\s+(?:i|we|do|is|are|looking|need|want)\b|$))/iu),
  text.match(/^\s*(?:in|from)\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,59}?)(?=\s*(?:[,;!?]|\.|do you\b|is there\b|are there\b|$))/iu)
 ].find(Boolean);
 const zh=text.match(/(?:在|位于)([\p{L}\p{M}]{2,25}?)(?:是否有|有)?(?:当地|本地)?(?:代理商|经销商|代理|经销)/u);
 const placePatterns={
  fr:/\b(?:distributeur|revendeur)\s+(?:en|à|au|aux)\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu,
  es:/\b(?:distribuidor|revendedor)\s+en\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu,
  pt:/\b(?:distribuidor|revendedor)\s+(?:em|no|na)\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu,
  ms:/(?:pengedar|ejen)\s+di\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu,
  id:/(?:distributor|agen)\s+di\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu,
  vi:/(?:đại lý|nhà phân phối)\s+ở\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[?!.]*$/iu,
  ar:/(?:موزع|وكيل)\s+في\s+([\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})[؟?!.]*$/u
 };
 const precedingPlace=language==='bn'?text.match(/^([\p{L}\p{M} .,'’-]{2,60}?)\s+(?:আপনাদের\s+)?(?:পরিবেশক|ডিলার)\s+আছে[?!.]*$/u)?.[1]:language==='ne'?text.match(/^([\p{L}\p{M} .,'’-]{2,60}?)\s+(?:तपाईंको\s+)?(?:[वब]ितरक|ड[िी]लर)\s+छ[?!.]*$/u)?.[1]:'';
 const localizedPlace=placePatterns[language]?.exec(text)?.[1]||precedingPlace;
 let place=(en?.[1]||zh?.[1]||localizedPlace||'').trim().replace(/^the\s+/iu,'').replace(/[.。!?！？؟,，;；]+$/u,'').trim();
 if(/^(?:my (?:country|city|area|region)|me|here|this (?:country|city|area)|your (?:country|city)|the country|mon pays|ma ville|mi país|mi ciudad|meu país|minha cidade|negara saya|bandar saya|kota saya|nước tôi|thành phố của tôi|بلدي|مدينتي|আমার দেশে|আমার শহরে|मेरो देशमा|मेरो सहरमा)$/iu.test(place))place='';
 return {kind:'local_dealer',intent:'Local distributor inquiry',copy,lang:language,place};
}
const dealerCountryCopy={
 en:'Your WhatsApp number appears to be registered in {country}. Which city are you currently in? If you are elsewhere, please share your current country and city.',
 zh:'您的 WhatsApp 号码归属地似乎是 {country}。请问您目前在哪个城市？如果您现在不在该国家，请告知当前国家和城市。',
 ms:'Nombor WhatsApp anda kelihatan berdaftar di {country}. Di bandar manakah anda berada sekarang? Kami akan menyemak pengedar tempatan yang sesuai.',
 id:'Nomor WhatsApp Anda tampaknya terdaftar di {country}. Anda berada di kota mana saat ini? Kami akan memeriksa distributor lokal yang sesuai.',
 vi:'Số WhatsApp của bạn có vẻ được đăng ký tại {country}. Hiện bạn đang ở thành phố nào? Chúng tôi sẽ kiểm tra đại lý địa phương phù hợp.',
 es:'Su número de WhatsApp parece estar registrado en {country}. ¿En qué ciudad se encuentra actualmente? Buscaremos un distribuidor local adecuado.',
 fr:'Votre numéro WhatsApp semble être enregistré en {country}. Dans quelle ville vous trouvez-vous actuellement ? Nous vérifierons quel distributeur local peut vous aider.',
 pt:'Seu número do WhatsApp parece estar registrado em {country}. Em qual cidade você está atualmente? Vamos verificar um distribuidor local adequado.',
 ar:'يبدو أن رقم واتساب الخاص بك مسجل في {country}. في أي مدينة تقيم حاليًا؟ سنتحقق من الموزع المحلي المناسب.',
 bn:'আপনার WhatsApp নম্বরটি {country}-এ নিবন্ধিত বলে মনে হচ্ছে। আপনি বর্তমানে কোন শহরে আছেন? আমরা উপযুক্ত স্থানীয় পরিবেশক যাচাই করব।',
 ne:'तपाईंको WhatsApp नम्बर {country} मा दर्ता भएको देखिन्छ। तपाईं अहिले कुन सहरमा हुनुहुन्छ? हामी उपयुक्त स्थानीय वितरक जाँच गर्नेछौँ।'
};
const countryLocales={zh:'zh-CN',ms:'ms',id:'id',vi:'vi',es:'es',fr:'fr',pt:'pt',ar:'ar',bn:'bn',ne:'ne'};
function dealerReply(lang,index,country='',countryCode=''){
 if(index===1&&country){
  let label=String(country).slice(0,80);
  if(/^[A-Z]{2}$/.test(countryCode))try{label=new Intl.DisplayNames([countryLocales[lang]||'en'],{type:'region'}).of(countryCode)||label;}catch{}
  return (dealerCountryCopy[lang]||dealerCountryCopy.en).replace('{country}',label);
 }
 return (dealerCopy[lang]||dealerCopy.en)[index];
}
// Anchored multilingual FAQ phrases: no free-form guessing and no customer-owned details.
const internationalFAQ=[
 ['ms','E-mel','Laman web',/^(?:boleh (?:anda )?kongsikan |sila (?:berikan|kongsi) )?(?:alamat )?(?:e-mel|emel|email)(?: syarikat| anda)?$/iu,/^(?:boleh (?:anda )?kongsikan |sila (?:berikan|kongsi) )?(?:pautan |alamat )?laman web(?: rasmi| anda| syarikat)?$/iu,/^(?:di mana (?:letaknya )?ibu pejabat (?:anda|syarikat anda)|alamat ibu pejabat(?: anda)?)$/iu,/^(?:nombor|telefon|whatsapp) sokongan teknikal$/iu,/^(?:berapakah |berapa |apakah )?(?:jumlah pesanan minimum|kuantiti minimum|kaedah pembayaran|syarat pembayaran|tempoh jaminan|kos sampel)$/iu,/^(?:berapakah |berapa )?(?:kos penghantaran|tempoh penghantaran|masa penghantaran|ada stok)$/iu,/\s+(?:dan|serta)\s+/u],
 ['id','Email','Situs web',/^(?:tolong (?:kirim|berikan) |mohon (?:kirim|berikan) )?(?:alamat )?(?:email|e-mail)(?: anda| perusahaan)?$/iu,/^(?:tolong (?:kirim|berikan) |mohon (?:kirim|berikan) )?(?:tautan |alamat )?(?:situs web|website)(?: resmi| anda| perusahaan)?$/iu,/^(?:di mana kantor pusat(?: anda| perusahaan)?|alamat kantor pusat(?: anda)?)$/iu,/^(?:nomor|kontak|whatsapp) dukungan teknis$/iu,/^(?:berapa |apa )?(?:jumlah minimum|minimum pemesanan|metode pembayaran|syarat pembayaran|masa garansi|biaya sampel)$/iu,/^(?:berapa |apakah )?(?:ongkos kirim|biaya pengiriman|waktu pengiriman|stok tersedia|ada stok)$/iu,/\s+(?:dan|serta)\s+/u],
 ['vi','Email','Trang web',/^(?:cho tôi |vui lòng (?:gửi|cung cấp) )?(?:địa chỉ )?email(?: của bạn| của công ty)?$/iu,/^(?:cho tôi |vui lòng (?:gửi|cung cấp) )?(?:đường dẫn |địa chỉ )?(?:trang web|website)(?: chính thức| của bạn| của công ty)?$/iu,/^(?:trụ sở chính(?: của bạn| của công ty)? ở đâu|địa chỉ trụ sở chính)$/iu,/^(?:số điện thoại|liên hệ|whatsapp) hỗ trợ kỹ thuật$/iu,/^(?:cho tôi hỏi |xin hỏi )?(?:số lượng tối thiểu|phương thức thanh toán|điều khoản thanh toán|thời hạn bảo hành|giá mẫu)(?: là bao nhiêu)?$/iu,/^(?:cho tôi hỏi |xin hỏi )?(?:phí vận chuyển|thời gian giao hàng|còn hàng)(?: là bao nhiêu| không)?$/iu,/\s+(?:và|cùng)\s+/u],
 ['es','Correo electrónico','Sitio web',/^(?:(?:puede|puedes) (?:enviar|compartir)(?:me)? |(?:envíeme|envieme|comparta) )?(?:su |tu |el )?(?:correo(?: electrónico)?|email|e-mail)(?: por favor)?$/iu,/^(?:(?:puede|puedes) (?:enviar|compartir)(?:me)? |(?:envíeme|envieme|comparta) |cu[aá]l es )?(?:su |tu |el )?(?:enlace (?:del|al) )?(?:sitio web|p[aá]gina web|web oficial)(?: oficial)?(?: por favor)?$/iu,/^(?:d[oó]nde (?:est[aá]|se encuentra) su sede central|direcci[oó]n de su sede central)$/iu,/^(?:tel[eé]fono|contacto|whatsapp|n[uú]mero) de soporte t[eé]cnico$/iu,/^(?:cu[aá]l es |cu[aá]nto cuesta |cu[aá]les son )?(?:cantidad m[ií]nima(?: de pedido)?|pedido m[ií]nimo|formas? de pago|m[eé]todos? de pago|condiciones de pago|per[ií]odo de garant[ií]a|precio de muestra)$/iu,/^(?:cu[aá]l es |cu[aá]nto cuesta |cu[aá]nto es )?(?:el |la )?(?:env[ií]o|tiempo de entrega|plazo de entrega|cost[eo] de env[ií]o|hay existencias|disponibilidad de stock)$/iu,/\s+(?:y|e)\s+/u],
 ['fr','E-mail','Site web',/^(?:pouvez-vous (?:m'envoyer|me communiquer|partager) |(?:envoyez-moi|donnez-moi) )?(?:votre |l'adresse )?(?:adresse )?(?:e-mail|email|courriel)(?: professionnel)?(?: s'il vous plaît)?$/iu,/^(?:pouvez-vous (?:m'envoyer|me communiquer|partager) |(?:envoyez-moi|donnez-moi) |quel est )?(?:votre |le )?(?:lien (?:du|vers le) )?site web(?: officiel)?(?: s'il vous plaît)?$/iu,/^(?:o[uù] (?:se trouve|est) votre si[eè]ge social|adresse de votre si[eè]ge social)$/iu,/^(?:num[eé]ro|contact|t[eé]l[eé]phone|whatsapp) (?:de |du )?(?:support|assistance) technique$/iu,/^(?:quel(?:le)? est |quels sont |quelles sont |combien co[uû]te )?(?:quantit[eé] minimale(?: de commande)?|commande minimale|modes? de paiement|conditions de paiement|dur[eé]e de garantie|prix de l'échantillon)$/iu,/^(?:quel(?:le)? est |quels sont |quelles sont |combien co[uû]te )?(?:les |le |la )?(?:frais de livraison|d[eé]lai de livraison|stock disponible|disponibilit[eé] en stock)$/iu,/\s+et\s+/u],
 ['pt','E-mail','Site',/^(?:pode (?:enviar|compartilhar) |(?:envie|mande) )?(?:seu |o )?(?:e-mail|email|endere[cç]o de e-mail)(?: por favor)?$/iu,/^(?:pode (?:enviar|compartilhar) |(?:envie|mande) |qual [eé] )?(?:seu |o )?(?:link do )?(?:site|website|site oficial)(?: oficial)?(?: por favor)?$/iu,/^(?:onde fica (?:a )?sua sede|endere[cç]o da sede)$/iu,/^(?:telefone|contato|whatsapp|n[uú]mero) (?:do|de) suporte t[eé]cnico$/iu,/^(?:qual [eé] |quais s[aã]o |quanto custa )?(?:quantidade m[ií]nima|pedido m[ií]nimo|formas? de pagamento|condi[cç][oõ]es de pagamento|prazo de garantia|pre[cç]o da amostra)$/iu,/^(?:qual [eé] |quanto custa )?(?:o |a )?(?:prazo de entrega|tempo de entrega|frete|custo de envio|tem estoque|disponibilidade em estoque)$/iu,/\s+e\s+/u],
 ['ar','البريد الإلكتروني','الموقع الإلكتروني',/^(?:يرجى (?:إرسال|مشاركة) |هل يمكنك إرسال )?(?:عنوان )?(?:البريد الإلكتروني|بريدكم الإلكتروني|بريد الشركة)$/u,/^(?:يرجى (?:إرسال|مشاركة) |هل يمكنك إرسال )?(?:رابط )?(?:الموقع الإلكتروني|موقعكم الإلكتروني|موقع الشركة)(?: الرسمي)?$/u,/^(?:أين يقع (?:مقر(?:كم| الشركة) الرئيسي|المقر الرئيسي)|عنوان المقر الرئيسي)$/u,/^(?:رقم|هاتف|واتساب) الدعم الفني$/u,/^(?:ما (?:هو|هي) |كم )?(?:الحد الأدنى للطلب|طريقة الدفع|طرق الدفع|شروط الدفع|مدة الضمان|سعر العينة)$/u,/^(?:ما (?:هو|هي) |كم )?(?:تكلفة الشحن|مدة التسليم|مدة الشحن|هل المنتج متوفر)$/u,/\s+و\s*|\s+و(?=\S)/u],
 ['bn','ইমেইল','ওয়েবসাইট',/^(?:দয়া করে )?(?:আপনার |কোম্পানির )?(?:ইমেইল|ইমেল)(?: ঠিকানা)?(?: দিন| পাঠান)?$/u,/^(?:দয়া করে )?(?:আপনার |কোম্পানির )?(?:ওয়েবসাইট|ওয়েবসাইট)(?: লিংক| লিঙ্ক)?(?: দিন| পাঠান)?$/u,/^(?:আপনাদের প্রধান কার্যালয় কোথায়|প্রধান কার্যালয়ের ঠিকানা)$/u,/^(?:টেকনিক্যাল সাপোর্ট|প্রযুক্তিগত সহায়তা)(?: নম্বর| ফোন নম্বর)$/u,/^(?:সর্বনিম্ন অর্ডার|পেমেন্ট পদ্ধতি|পেমেন্টের শর্ত|ওয়ারেন্টির মেয়াদ|নমুনার দাম)(?: কত| কী)?$/u,/^(?:ডেলিভারি খরচ|ডেলিভারি সময়|শিপিং খরচ|স্টক আছে)(?: কত| কি)?$/u,/\s+(?:এবং|ও)\s+/u],
 ['ne','इमेल','वेबसाइट',/^(?:कृपया )?(?:तपाईंको |कम्पनीको )?(?:इमेल|ईमेल)(?: ठेगाना)?(?: दिनुहोस्| पठाउनुहोस्)?$/u,/^(?:कृपया )?(?:तपाईंको |कम्पनीको )?वेबसाइट(?: लिंक| लिङ्क)?(?: दिनुहोस्| पठाउनुहोस्)?$/u,/^(?:तपाईंको मुख्यालय कहाँ छ|मुख्यालयको ठेगाना)$/u,/^(?:प्राविधिक सहायता|प्राविधिक सहयोग)(?: फोन नम्बर| नम्बर)$/u,/^(?:न्यूनतम अर्डर|भुक्तानी विधि|भुक्तानी सर्तहरू|वारेन्टी अवधि|नमुनाको मूल्य)(?: कति| के हो)?$/u,/^(?:ढुवानी खर्च|डेलिभरी समय|ढुवानी समय|स्टक उपलब्ध छ)(?: कति| के हो)?$/u,/\s+(?:र|तथा)\s+/u]
];
function multilingualFAQ(t,preferred){
 const ordered=[...internationalFAQ].sort((a,b)=>Number(b[0]===preferred)-Number(a[0]===preferred));
 for(const [lang,emailLabel,webLabel,email,web,hq,support,commercial,shipping,join] of ordered){
  const clean=t.replace(/^[¿¡]+/u,'').replace(/^[،, ]+|[،, ]+$/gu,'');
  const parts=clean.split(join);
  if(parts.length===2&&((email.test(parts[0])&&web.test(parts[1]))||(web.test(parts[0])&&email.test(parts[1]))))return {kind:'contact_details',intent:'Contact details',lang,reply:emailLabel+': '+facts.email+'\n'+webLabel+': '+facts.website};
  if(email.test(clean))return {kind:'email',intent:'Email',lang,reply:facts.email};
  if(web.test(clean))return {kind:'website',intent:'Website',lang,reply:facts.website};
  if(hq.test(clean))return {kind:'headquarters',intent:'Headquarters',lang,reply:headquarters[lang]};
  if(support.test(clean))return {kind:'support_contact',intent:'Technical support contact',lang,reply:'WhatsApp: '+facts.support};
  if(commercial.test(clean)||shipping.test(clean))return {kind:'special_followup',intent:commercial.test(clean)?'Commercial inquiry':'Shipping inquiry',lang,reply:followup[lang],handoff:true};
 }
 return null;
}
// Technical questions are different from requesting an existing datasheet or
// stating a product preference. Never invent a model's specifications.
const parameterQuestions=[
 ['zh',/(?:请问|支持吗|支持不支持|是否支持|能否|可以吗|有没有|是多少|多少|多大|多远|多久|什么|哪种|几路|几倍|多高|多宽|能不能|怎么|是否|吗|呢)/u,/(?:技术参数|产品参数|分辨率|像素|夜视距离|红外距离|焦距|视角|防水等级|防护等级|供电|功耗|电池容量|续航|帧率|编码|存储容量|最大容量|兼容性|工作温度|网口|变焦|通道数|带宽|双向语音|音频|ONVIF|PoE|4G|Wi-?Fi|H\.?26[45]|IP6[5678])/iu],
 ['en',/\b(?:what|which|how (?:many|much|far|long|wide|high)|does|do|is|are|can|could|will|would|supports?)\b/iu,/\b(?:technical (?:specifications?|parameters?|data)|resolution|megapixels?|night vision (?:range|distance)|how far can (?:this |the |your )?camera see at night|infrared (?:range|distance)|focal length|field of view|viewing angle|waterproof(?: rating)?|ip rating|power supply|power consumption|battery (?:life|capacity)|frame rate|codec|storage (?:capacity|limit)|operating temperature|optical zoom|channels?|bandwidth|two.way audio|onvif|poe|4g|wi-?fi|h\.?26[45]|ip6[5678])\b/iu],
 ['ms',/\b(?:berapa|apakah|adakah|bolehkah|boleh|menyokong|bagaimana)\b/iu,/(?:spesifikasi teknikal|resolusi|megapiksel|jarak penglihatan malam|panjang fokus|sudut pandangan|kalis air|bekalan kuasa|penggunaan kuasa|kapasiti bateri|hayat bateri|kadar bingkai|kapasiti storan|suhu operasi|zum optik)/iu],
 ['id',/\b(?:berapa|apakah|bisakah|mendukung|bagaimana|apa)\b/iu,/(?:spesifikasi teknis|resolusi|megapiksel|jarak penglihatan malam|panjang fokus|sudut pandang|tahan air|catu daya|konsumsi daya|kapasitas baterai|daya tahan baterai|kecepatan bingkai|kapasitas penyimpanan|suhu operasi|zoom optik)/iu],
 ['vi',/(?:bao nhiêu|có hỗ trợ|hỗ trợ .* không|có .* không|là gì|thế nào|bao xa|bao lâu|xin hỏi)/iu,/(?:thông số kỹ thuật|độ phân giải|megapixel|tầm nhìn ban đêm|khoảng cách hồng ngoại|tiêu cự|góc nhìn|chống nước|nguồn điện|công suất|dung lượng pin|thời lượng pin|tốc độ khung hình|dung lượng lưu trữ|nhiệt độ hoạt động|zoom quang)/iu],
 ['es',/(?:cu[aá]l|cu[aá]nt[oa]s?|qu[eé]|admite|soporta|compatible|tiene|puede)/iu,/(?:especificaciones? t[eé]cnicas?|resoluci[oó]n|megap[ií]xeles|alcance (?:de visi[oó]n nocturna|infrarrojo)|distancia focal|[aá]ngulo de visi[oó]n|resistencia al agua|alimentaci[oó]n|consumo de energ[ií]a|capacidad de la bater[ií]a|duraci[oó]n de la bater[ií]a|tasa de fotogramas|capacidad de almacenamiento|temperatura de funcionamiento|zoom [oó]ptico)/iu],
 ['fr',/(?:quel(?:le)?s?|combien|est-ce que|prend en charge|compatible|peut.on|peut-il|dispose-t-il)/iu,/(?:caract[eé]ristiques techniques|sp[eé]cifications techniques|r[eé]solution|m[eé]gapixels|port[eé]e (?:infrarouge|de vision nocturne)|distance focale|angle de vision|[eé]tanch[eé]it[eé]|alimentation|consommation [eé]lectrique|capacit[eé] de la batterie|autonomie|fr[eé]quence d.images|capacit[eé] de stockage|temp[eé]rature de fonctionnement|zoom optique)/iu],
 ['pt',/(?:qual|quant[oa]s?|suporta|compat[ií]vel|tem|pode)/iu,/(?:especifica[cç][oõ]es t[eé]cnicas|resolu[cç][aã]o|megapixels|alcance (?:da vis[aã]o noturna|infravermelho)|dist[aâ]ncia focal|[aâ]ngulo de vis[aã]o|resist[eê]ncia [aà] [aá]gua|alimenta[cç][aã]o|consumo de energia|capacidade da bateria|dura[cç][aã]o da bateria|taxa de quadros|capacidade de armazenamento|temperatura de opera[cç][aã]o|zoom [oó]ptico)/iu],
 ['ar',/(?:ما|كم|هل|يدعم|يمكن|ماذا)/u,/(?:المواصفات الفنية|الدقة|ميجابكسل|ميغابكسل|مدى الرؤية الليلية|البعد البؤري|زاوية الرؤية|مقاومة الماء|مصدر الطاقة|استهلاك الطاقة|سعة البطارية|عمر البطارية|معدل الإطارات|سعة التخزين|درجة حرارة التشغيل|التقريب البصري)/u],
 ['bn',/(?:কত|কী|কি|সমর্থন করে|আছে|পারবে)/u,/(?:প্রযুক্তিগত তথ্য|স্পেসিফিকেশন|রেজোলিউশন|মেগাপিক্সেল|নাইট ভিশন|ফোকাল দৈর্ঘ্য|দেখার কোণ|ওয়াটারপ্রুফ|বিদ্যুৎ সরবরাহ|বিদ্যুৎ খরচ|ব্যাটারির ক্ষমতা|ব্যাটারি লাইফ|ফ্রেম রেট|স্টোরেজ ক্ষমতা|অপারেটিং তাপমাত্রা|অপটিক্যাল জুম)/u],
 ['ne',/(?:कति|के हो|कस्तो|गर्छ|छ|सक्छ|हुन्छ)/u,/(?:प्राविधिक विवरण|स्पेसिफिकेसन|रिजोलुसन|रिजोल्युसन|मेगापिक्सेल|नाइट भिजन|फोकल लम्बाइ|हेर्ने कोण|वाटरप्रुफ|विद्युत् आपूर्ति|बिजुली खपत|ब्याट्री क्षमता|ब्याट्री आयु|फ्रेम दर|स्टोरेज क्षमता|सञ्चालन तापक्रम|अप्टिकल जुम)/u]
];
const sharedParameters=/(?:^|[^\p{L}\p{N}])(?:ONVIF|PoE|4G|Wi-?Fi|H\.?26[45]|IP6[5678]|RTSP|WDR)(?=$|[^\p{L}\p{N}])/iu;
function technicalParameterRequest(raw,t,preferred){
 // Do not intercept direct orders, quote requests, or a negated specification request.
 if(/(?:\b(?:price|quote|quotation|buy|purchase|order|precio|devis|prix|pre[cç]o|harga|báo giá)\b|采购|订购|报价|询价|价格|多少钱|لا أريد|لا أحتاج|不需要|不要|无需|(?:^|\s)(?:no necesito|pas besoin de|não preciso de|tidak perlu|không cần)\s)/iu.test(t)||/\b(?:i|we)\s+(?:need|want|have)\b/iu.test(t)&&!/[?？؟]/u.test(raw))return null;
 // Explicit sales language and unit counts take precedence even if a
 // customer includes a technical question in the same purchase request.
 if(/(?:\b(?:comprar|compra|acheter|achat|beli|membeli|pembelian|sebut harga|cotiza(?:ci[oó]n|r)|or[cç]amento|commander|pedido)\b|mua hàng|đặt hàng|muốn mua|nak beli|شراء|طلب شراء|عرض سعر|কিনতে চাই|ক্রয়|अर्डर|खरिद|किन्न चाहन्छु|(?:需要|想要|要买|购买).{0,40}\d+\s*(?:台|个|套))/iu.test(t))return null;
 if(/(?:^|[^\p{L}\p{N}])\d+\s*(?:pcs?|pieces?|units?|nos|unidades?|pi[eè]ces?|unit|buah|c[aá]i|chi[eế]c|台|个|套|قطعة|قطع|টি|वटा)(?=$|[^\p{L}\p{N}])/iu.test(t)&&!/(?:how many|combien|cu[aá]nt[oa]s?|berapa|多少|几路|几台)/iu.test(t))return null;
 const punct=/[?？؟¿]/u.test(raw);
 const shared=sharedParameters.test(t);
 const ordered=[...parameterQuestions].sort((a,b)=>Number(b[0]===preferred)-Number(a[0]===preferred));
 // First prefer language-specific question words and features; only then
 // fall back to punctuation or shared protocol acronyms.
 const detected=ordered.find(([,question,feature])=>question.test(t)&&feature.test(t))||ordered.find(([,question])=>shared&&question.test(t))||ordered.find(([, ,feature])=>punct&&feature.test(t));
 if(detected){const [lang]=detected;return {kind:'technical_parameters',intent:'Technical parameter inquiry',lang,reply:followup[lang],handoff:true};}
 return null;
}
function specialRequest(message,lang='en'){
 const raw=String(message??'').normalize('NFKC').trim(),t=norm(raw).replace(/[?？؟!！.。]+$/u,'').trim();
 if(!t||t.length>500||t.includes('@'))return null;
 // Product information only. Do not invent a release number or a hardware limit.
 const info=t.replace(/\s+/gu,' ');
 if(!/\b(?:oem|odm|reseller|purchase|buying)\b/u.test(info)&&/^(?:what(?: is|'s|’s)|which)\b.{0,60}\b(?:name of (?:the |your |our )?(?:\w+ ){0,3}software|software name|software (?:is it|do (?:you|we|i) use|should (?:we|i) use))\b/iu.test(info)&&
    !/\b(?:password|buy|order|price|quote|license|error|failed|issue|problem|cannot|not|dealer|oem|odm)\b/iu.test(info)){
  return {kind:'technical_parameters',intent:'Technical parameter inquiry',lang:'en',reply:followup.en,handoff:true,manualOnly:true};
 }
 const appVersion=/\b(?:(?:jovision|cloudsee|your) (?:mobile |desktop )?(?:app|application|software)|mobile app)\b/u.test(info)&&
  /\b(?:current|latest|newest|which|what) (?:app |software )?version\b/u.test(info);
 const memoryLimit=/\b(?:ram|memory)\b/u.test(info)&&/\b(?:max(?:imum)?|limit|capacity)\b/u.test(info)&&/\b(?:per|each) (?:ram |memory )?slot\b/u.test(info);
 if((appVersion||memoryLimit)&&/\b(?:is|which|what|how|please|pls|can|could|tell|confirm|check|let me know)\b/u.test(info)&&
    !/\b(?:not|can['’]t|cannot|unable|failed|stuck|problems?|issues?|errors?|crash(?:es|ing)?|broken|password|support|repair|buy|order|prices?|quote|quotation|cost|oem|odm|dealer|distributor|catalog(?:ue)?|license|log ?in|won['’]t|doesn['’]t|missing|stopped|working)\b/u.test(info)){
  return {kind:'technical_parameters',intent:'Technical parameter inquiry',lang:'en',reply:followup.en,handoff:true,manualOnly:true};
 }
 const dealerAnswer=()=>{
  const dealer=localDealerRequest(raw,lang);
  return dealer?{...dealer,reply:dealer.copy[dealer.place?2:0],handoff:!!dealer.place}:null;
 };
 if(/[\r\n]/.test(t))return dealerAnswer();
 // A single request for both verified contact channels must not be
 // mistaken for a product answer in an active purchase flow.
 const channels=/^(?:(?:(?:what (?:is|are)|what's|can you|could you|please|may i|can i|could i) )?(?:(?:send|share|provide|give|get|have) (?:me )?)?(?:your |the |company |official )?(?:e-?mail(?: address| id)?\s*(?:and|&|,)\s*(?:your |official |company )?(?:website|web site)(?: (?:address|link))?|(?:website|web site)(?: (?:address|link))?\s*(?:and|&|,)\s*(?:your |company )?e-?mail(?: address| id)?)(?: please| pls)?|(?:请问|请提供|请发|发一下|给我)?(?:你们的|贵公司的|公司|官方)?(?:邮箱(?:地址)?(?:和|及|、|与)官网(?:地址)?|官网(?:地址)?(?:和|及|、|与)邮箱(?:地址)?))$/iu;
 if(channels.test(t))return {kind:'contact_details',intent:'Contact details',reply:/\p{Script=Han}/u.test(t)?'邮箱：'+facts.email+'\n官网：'+facts.website:'Email: '+facts.email+'\nWebsite: '+facts.website};
 // These shared bare spellings inherit the conversation language.
 if(/^e-?mail(?: (?:address|id))?$/iu.test(t))return {kind:'email',intent:'Email',lang,reply:facts.email};
 if(/^(?:website|web site)$/iu.test(t))return {kind:'website',intent:'Website',lang,reply:facts.website};
 const multilingual=multilingualFAQ(t,lang);if(multilingual)return multilingual;
 if(requestsEmail(raw))return {kind:'email',intent:'Email',reply:facts.email};
 if(website.test(t)||/^(?:(?:what is|what's|please (?:send|share|provide)|(?:can|could) you (?:send|share|provide)) (?:me )?)?(?:your |company |official )*(?:website|web site) (?:address|link|url)(?: please| pls)?$/iu.test(t))return {kind:'website',intent:'Website',reply:facts.website};
 if(technical.test(t)&&!/微信/u.test(t))return {kind:'support_contact',intent:'Technical support contact',reply:'WhatsApp: '+facts.support};
 for(const [code,re] of headquartersLocation)if(re.test(t))return {kind:'headquarters',intent:'Headquarters',lang:code,reply:headquarters[code]||headquarters.en};
 const explicit=explicitLocation(raw);
 if(explicit)return {kind:'location',intent:'Location',lang:explicit.lang,place:explicit.place};
 for(const [code,re] of location)if(re.test(t))return {kind:'location',intent:'Location',lang:code};
 if(partnerApplication(t))return null;
 const dealer=dealerAnswer();if(dealer)return dealer;
 // These need a person to confirm the request. Preserve configured FAQ
 // wording without routing them through the default sales attachment.
 if(rejectsManufacturing(t)&&!/(?:报价|价格|询价|采购|购买|代理|故障|维修|无法|密码)/u.test(t)){
  return {kind:'special_followup',intent:'Commercial inquiry',lang:'zh',reply:followup.zh,handoff:true,manualOnly:true};
 }

 // A quotation request with identifiable product/count belongs to purchase.
 // Only explicit special topics, or a clear enquiry about them, defer.
 if(/^(?:my|our)\s+(?:address|location|payment|shipping|warehouse|stock)\b|^(?:i|we)\s+(?:have|offer|provide|sell|ship)\b|^(?:我的|我们的)(?:地址|库存|付款方式)/iu.test(t))return null;
 const parameter=technicalParameterRequest(raw,t,lang);if(parameter)return parameter;
 const topic=topics.find(([,re])=>re.test(t));
 const partnerIntent=/\b(?:dealers?|dealerships?|distributors?|distribution partners?|resellers?|oem|odm|private label|custom(?:ization|isation| brand| logo)?)\b|代理|经销|分销|贴牌|代工|定制/iu.test(t);
 // Partner fees, eligibility and OEM/ODM pricing belong to their configured
 // partner flow; do not short-circuit them with a generic "we'll check" reply.
 if(!topic||topic[0]==='local'&&becomingDealer(t)||topic[0]==='commercial'&&partnerIntent)return null;
 const question=/[?？]/u.test(raw)||/^(?:what|where|when|which|how|can|could|do|does|is|are|will|please|may|would|i (?:need|want|would like)|tell me|send|share|请问|请提供|能否|可以|是否|有没有|多久|多少)/iu.test(t);
 // Avoid consuming a normal product/quantity answer mentioning a preference.
 const short=t.length<=80&&!/\b(?:pcs|units|pieces|nos)\b|\d+\s*台/iu.test(t);
 if(!question&&!short)return null;
 const cues=[['fr',/frais de livraison|délai de livraison|conditions de paiement|quantité minimale/iu],['es',/tiempo de entrega|cost[eo] de envío|cantidad mínima|formas? de pago/iu],['pt',/prazo de entrega|frete|quantidade mínima|formas? de pagamento/iu],['vi',/phí vận chuyển|thời gian giao hàng|số lượng tối thiểu/iu],['ms',/kos penghantaran/iu],['id',/ongkos kirim|biaya pengiriman|jumlah minimum/iu]];
 const answerLang=cues.find(([,re])=>re.test(t))?.[0]||lang;
 return {kind:'special_followup',intent:({commercial:'Commercial inquiry',logistics:'Shipping inquiry',local:'Location inquiry'})[topic[0]],lang:answerLang,reply:followup[answerLang]||followup.en,handoff:true};
}
function pendingReply(lang){return followup[lang]||followup.en;}
function specialDefaults(lang){
 const international=internationalFAQ.find(row=>row[0]===lang),labels=lang==='zh'?['邮箱','官网']:international?international.slice(1,3):['Email','Website'];
 return {email:facts.email,website:facts.website,contact_details:labels[0]+': '+facts.email+'\n'+labels[1]+': '+facts.website,headquarters:headquarters[lang]||headquarters.en,
  support_contact:'WhatsApp: '+facts.support,local_unknown:dealerReply(lang,0),local_known:dealerReply(lang,2),
  commercial:pendingReply(lang),shipping:pendingReply(lang),technical_parameters:pendingReply(lang)};
}
module.exports={specialRequest,requestsEmail,localDealerRequest,dealerReply,pendingReply,specialDefaults};
