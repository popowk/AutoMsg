'use strict';
// Shared standard sales templates: browser editor and server migration.
(function(root){
const templateLocaleCopy={bn:["পণ্য ক্রয় ও মূল্য","ডিলার বা পরিবেশক সহযোগিতা","প্রযুক্তিগত সহায়তা","পণ্যের ক্যাটালগ","আমাদের সঙ্গে যোগাযোগ করার জন্য ধন্যবাদ।","ধন্যবাদ। আমাদের দল আপনার সঙ্গে যোগাযোগ করবে।","আপনার কোন পণ্যটি প্রয়োজন?","কতটি ইউনিট প্রয়োজন?","আপনি কোন দেশে আছেন?","আপনার প্রতিষ্ঠানের নাম কী?","আপনার বিক্রয়ের মাধ্যম কী?","পণ্যের মডেল নম্বর কী?","অনুগ্রহ করে সমস্যাটি বর্ণনা করুন।"],ne:["खरिद र मूल्य सोधपुछ","डिलर वा वितरक सहकार्य","प्राविधिक सहायता","उत्पादन सूची","हामीलाई सम्पर्क गर्नुभएकोमा धन्यवाद।","धन्यवाद। हाम्रो टोलीले तपाईंलाई सम्पर्क गर्नेछ।","तपाईंलाई कुन उत्पादन चाहिन्छ?","कति वटा चाहिन्छ?","तपाईं कुन देशमा हुनुहुन्छ?","तपाईंको कम्पनीको नाम के हो?","तपाईंको बिक्री माध्यम के हो?","उत्पादनको मोडेल नम्बर के हो?","कृपया समस्या वर्णन गर्नुहोस्।"],"zh":["采购询价","代理合作","技术支持","产品目录","感谢您的联系。","感谢咨询，我们的团队会跟进。","您需要什么产品？","需要多少台？","您在哪个国家？","您的公司名称是什么？","您的销售渠道是什么？","产品型号是什么？","请描述问题。"],"ms":["Pembelian","Pengedar","Sokongan teknikal","Katalog","Terima kasih kerana menghubungi kami.","Terima kasih. Pasukan kami akan menghubungi anda.","Apakah produk yang anda perlukan?","Berapa unit?","Anda berada di negara mana?","Apakah nama syarikat anda?","Apakah saluran jualan anda?","Apakah model produk?","Sila terangkan masalahnya."],"id":["Pembelian","Distributor","Dukungan teknis","Katalog","Terima kasih telah menghubungi kami.","Terima kasih. Tim kami akan menghubungi Anda.","Produk apa yang Anda butuhkan?","Berapa unit?","Anda berada di negara mana?","Apa nama perusahaan Anda?","Apa saluran penjualan Anda?","Apa model produknya?","Silakan jelaskan masalahnya."],"vi":["Mua hàng","Đại lý","Hỗ trợ kỹ thuật","Danh mục sản phẩm","Cảm ơn bạn đã liên hệ với chúng tôi.","Cảm ơn bạn. Đội ngũ của chúng tôi sẽ liên hệ lại.","Bạn cần sản phẩm nào?","Bạn cần bao nhiêu sản phẩm?","Bạn ở quốc gia nào?","Tên công ty của bạn là gì?","Kênh bán hàng của bạn là gì?","Mã sản phẩm là gì?","Vui lòng mô tả vấn đề."],"es":["Compra","Distribución","Soporte técnico","Catálogo","Gracias por contactarnos.","Gracias. Nuestro equipo se pondrá en contacto con usted.","¿Qué producto necesita?","¿Cuántas unidades necesita?","¿En qué país se encuentra?","¿Cuál es el nombre de su empresa?","¿Cuál es su canal de venta?","¿Cuál es el modelo del producto?","Describa el problema, por favor."],"fr":["Achat","Distribution","Assistance technique","Catalogue","Merci de nous avoir contactés.","Merci. Notre équipe vous recontactera.","De quel produit avez-vous besoin ?","Combien d’unités souhaitez-vous ?","Dans quel pays êtes-vous ?","Quel est le nom de votre entreprise ?","Quel est votre canal de vente ?","Quel est le modèle du produit ?","Veuillez décrire le problème."],"pt":["Compra","Distribuição","Suporte técnico","Catálogo","Obrigado por entrar em contato.","Agradecemos. Nossa equipe entrará em contato.","De qual produto você precisa?","Quantas unidades você precisa?","Em que país você está?","Qual é o nome da sua empresa?","Qual é o seu canal de vendas?","Qual é o modelo do produto?","Descreva o problema, por favor."],"ar":["شراء","توزيع","دعم فني","كتالوج","شكرًا لتواصلك معنا.","شكرًا لك. سيتواصل معك فريقنا.","ما المنتج الذي تحتاجه؟","كم وحدة تحتاج؟","في أي دولة أنت؟","ما اسم شركتك؟","ما قناة البيع لديك؟","ما طراز المنتج؟","يرجى وصف المشكلة."]};

const distributorQuestions={en:'What products or distribution cooperation are you interested in?',zh:'请问您主要想代理哪些产品，或有什么合作需求？',ms:'Apakah produk atau kerjasama pengedaran yang anda minati?',id:'Produk atau kerja sama distribusi apa yang Anda minati?',vi:'Bạn quan tâm đến sản phẩm hoặc hình thức hợp tác phân phối nào?',es:'¿En qué productos o colaboración de distribución está interesado?',fr:'Quels produits ou quel type de partenariat de distribution vous intéressent ?',pt:'Quais produtos ou parceria de distribuição interessam a você?',ar:'ما المنتجات أو نوع التعاون في التوزيع الذي تهتم به؟',bn:'আপনি কোন পণ্য বা পরিবেশক সহযোগিতায় আগ্রহী?',ne:'तपाईं कुन उत्पादन वा वितरण सहकार्यमा रुचि राख्नुहुन्छ?'};
const oldFields=['Product','Quantity','Country','Company','Sales channel','Model','Issue'];
const names=['Purchase','Distributor','Support','Catalog'];
const greeting='Thank you for contacting us.',completion='Thank you. Our team will follow up.';
const rawSteps=intent=>intent==='Purchase'?[{field:'Product',type:'text',question:'What products do you need, and what quantity?'},{field:'Quantity',type:'number',question:'How many units do you need?'}]:intent==='Distributor'?[{field:'Distribution request',type:'text',question:distributorQuestions.en}]:[];
const stepsFor=intent=>rawSteps(intent).map(s=>({...s,choices:[],branches:[],mediaId:''}));
function templateLocales(intent){
 return Object.fromEntries(Object.entries(templateLocaleCopy).map(([lang,c])=>[lang,{label:c[names.indexOf(intent)],reply:intent==='Catalog'?c[5]:c[4],completion:c[5],steps:intent==='Purchase'?[{field:'Product',question:c[6]+' '+c[7]},{field:'Quantity',question:c[7]}]:intent==='Distributor'?[{field:'Distribution request',question:distributorQuestions[lang]}]:[]}]));
}
function standardSalesRule(rule){
 const intent=rule?.intent;if(!['Purchase','Distributor','Catalog'].includes(intent)||rule.mode!=='contains'||rule.handoff!==true)return false;
 const steps=rule.steps||[],fields=steps.map(x=>x.field).join('|');
 if(intent==='Purchase'&&!['Product|Quantity|Country','Product|Quantity'].includes(fields)||intent==='Distributor'&&!['Company|Country|Sales channel','Company|Country'].includes(fields)||intent==='Catalog'&&!['Product',''].includes(fields))return false;
 if(rule.reply!==greeting&&!(intent==='Catalog'&&rule.reply===completion)||rule.completion!==completion)return false;
 if(steps.some(x=>x.question!==x.field+'?'||x.type!==(x.field==='Quantity'?'number':'text')||x.mediaId||x.branches?.length||x.choices?.length))return false;
 return Object.entries(rule.locales||{}).every(([lang,l])=>{
  const c=templateLocaleCopy[lang];return !!c&&(!l.reply||l.reply===c[4]||intent==='Catalog'&&l.reply===c[5])&&(!l.completion||l.completion===c[5])&&(l.steps||[]).every(x=>x.question===c[6+oldFields.indexOf(x.field)]&&!x.choices?.length);
 });
}
function simplifyRules(rules){
 if(!Array.isArray(rules))return rules;
 const salesIds=new Set(rules.filter(r=>['Purchase','Distributor','OEM/ODM'].includes(r.intent)).flatMap(r=>[r.mediaId,r.completionMediaId]).filter(Boolean));
 let changed=false;
 const next=rules.map(r=>{
  if(!standardSalesRule(r))return r;
  const isCatalog=r.intent==='Catalog',legacyMedia=r.mediaId||r.completionMediaId;
  // A distinctly configured catalog attachment may be intentional. Only
  // remove the old blanket association shared with the sales rules.
  if(isCatalog&&!r.steps?.length&&(!legacyMedia||!salesIds.has(legacyMedia)))return r;
  const steps=stepsFor(r.intent),defaults=templateLocales(r.intent);
  const locales=Object.fromEntries(Object.entries(defaults).map(([lang,l])=>[lang,{...l,...r.locales?.[lang],...(isCatalog?{reply:l.reply}:{}),steps:l.steps}]));
  let result={...r,steps,locales,...(isCatalog?{reply:completion,menu:false}:{} )};
  if(isCatalog&&legacyMedia&&salesIds.has(legacyMedia))result={...result,mediaId:'',completionMediaId:''};
  changed=true;return result;
 });
 return changed?next:rules;
}
const quickSalesCopy={"en":["Explore our products! Our sales manager will contact you soon.","Leave a message with your requirements for faster assistance."],"zh":["欢迎了解我们的产品！销售经理将尽快与您联系。","请留言说明您的需求，以便我们更快为您提供帮助。"],"bn":["আমাদের পণ্যগুলো দেখে নিন! আমাদের বিক্রয় ব্যবস্থাপক শীঘ্রই আপনার সঙ্গে যোগাযোগ করবেন।","দ্রুত সহায়তার জন্য আপনার প্রয়োজন জানিয়ে বার্তা দিন।"],"ne":["हाम्रा उत्पादनहरू हेर्नुहोस्! हाम्रा बिक्री प्रबन्धकले चाँडै तपाईंलाई सम्पर्क गर्नुहुनेछ।","छिटो सहयोगका लागि आफ्नो आवश्यकता लेखेर सन्देश पठाउनुहोस्।"],"ms":["Terokai produk kami! Pengurus jualan kami akan menghubungi anda tidak lama lagi.","Tinggalkan mesej tentang keperluan anda untuk bantuan yang lebih cepat."],"id":["Jelajahi produk kami! Manajer penjualan kami akan segera menghubungi Anda.","Tinggalkan pesan berisi kebutuhan Anda agar kami dapat membantu lebih cepat."],"vi":["Hãy khám phá sản phẩm của chúng tôi! Quản lý kinh doanh sẽ sớm liên hệ với bạn.","Vui lòng để lại tin nhắn về nhu cầu của bạn để được hỗ trợ nhanh hơn."],"es":["¡Explore nuestros productos! Nuestro gerente de ventas se pondrá en contacto con usted pronto.","Deje un mensaje con sus necesidades para recibir atención más rápida."],"fr":["Découvrez nos produits ! Notre responsable commercial vous contactera bientôt.","Laissez un message précisant vos besoins pour une assistance plus rapide."],"pt":["Conheça nossos produtos! Nosso gerente de vendas entrará em contato em breve.","Deixe uma mensagem com suas necessidades para receber ajuda mais rapidamente."],"ar":["تعرّف على منتجاتنا! سيتواصل معك مدير المبيعات قريبًا.","اترك رسالة توضح احتياجاتك للحصول على مساعدة أسرع."]};
const supportReplies={"bn":"আপনি WhatsApp-এ আমাদের প্রযুক্তিগত সহায়তা দলের সঙ্গে যোগাযোগ করতে পারেন: +86 136 9860 6826। তিনি আপনার সমস্যা সমাধানে সাহায্য করবেন।","ne":"तपाईं WhatsApp मार्फत हाम्रो प्राविधिक सहायता टोलीलाई सम्पर्क गर्न सक्नुहुन्छ: +86 136 9860 6826। उहाँले तपाईंको समस्या समाधान गर्न सहयोग गर्नुहुनेछ।","en":"You can add Whatsapp technical support:+86 136 9860 6826,he will help you solve it.","zh":"您可以添加 WhatsApp 技术支持：+86 136 9860 6826，他会协助您解决问题。","ms":"Anda boleh menghubungi sokongan teknikal melalui WhatsApp: +86 136 9860 6826. Beliau akan membantu anda menyelesaikan masalah tersebut.","id":"Anda dapat menghubungi dukungan teknis melalui WhatsApp: +86 136 9860 6826. Beliau akan membantu Anda mengatasi masalah tersebut.","vi":"Bạn có thể liên hệ bộ phận hỗ trợ kỹ thuật qua WhatsApp: +86 136 9860 6826. Nhân viên hỗ trợ sẽ giúp bạn giải quyết vấn đề.","es":"Puede contactar con nuestro soporte técnico por WhatsApp: +86 136 9860 6826. Nuestro técnico le ayudará a resolver el problema.","fr":"Vous pouvez contacter notre assistance technique sur WhatsApp : +86 136 9860 6826. Notre technicien vous aidera à résoudre le problème.","pt":"Você pode entrar em contato com o suporte técnico pelo WhatsApp: +86 136 9860 6826. Nosso técnico ajudará você a resolver o problema.","ar":"يمكنك التواصل مع الدعم الفني عبر واتساب: ‎+86 136 9860 6826. سيساعدك الفني في حل المشكلة."};
const quickSalesNames=['Purchase','Distributor','OEM/ODM','Catalog'];
const quickRequestKeywords={
 'Purchase':['buy','purchase','price','quotation'],
 'Distributor':['become a distributor','become a dealer','代理商合作','申请代理商'],
 'OEM/ODM':['OEM','ODM','private label','custom logo','设计授权','工艺转移','技术转移','平台授权'],
 'Support':['forgot password','forgotten password','lost password','temporary password','找回密码','临时密码','পাসওয়ার্ড বের','পাসওয়ার্ড রিসেট'],
 'Catalog':['catalog','product catalog']
};
const quickKeywords=r=>[...new Set([...r.keywords,...(quickRequestKeywords[r.intent]||[])])];
function quickSalesReply(lang,advertisement=false){
 const words=quickSalesCopy[lang]||quickSalesCopy.en;
 return advertisement?words.join(' '):words[0];
}
// Update the named sales templates only; explicitly selected flow mode and
// customized branching/step-attachment workflows are preserved.
function updateQuickSales(rules){
 if(!Array.isArray(rules))return rules;
 let changed=false;
 const unique=name=>rules.filter(r=>r.intent===name).length===1;
 const linked=[...new Set(rules.filter(r=>['Purchase','Distributor','OEM/ODM'].includes(r.intent)&&r.enabled!==false).map(r=>r.completionMediaId||r.mediaId).filter(Boolean))];
 const shared=linked.length===1?linked[0]:'';
 const next=rules.map(r=>{
  if(r.intent==='Support'&&unique(r.intent)&&r.mode==='contains'&&!r.receptionMode&&!r.steps?.length&&!r.mediaId&&!r.completionMediaId){
   const locales={...r.locales};for(const [lang,reply] of Object.entries(supportReplies))if(lang!=='en'&&!locales[lang]?.reply)locales[lang]={...locales[lang],reply};
   changed=true;return {...r,receptionMode:'quick',keywords:quickKeywords(r),reply:r.reply||supportReplies.en,locales,handoff:true};
  }
  if(!quickSalesNames.includes(r.intent)||!unique(r.intent)||r.mode!=='contains'||r.receptionMode||r.steps?.some(s=>s.mediaId||s.type==='choice'||s.branches?.length||!['Product','Quantity','Country','Company','Sales channel','Distribution request','Customization request'].includes(s.field)))return r;
  const locales={...r.locales};
  for(const lang of Object.keys(quickSalesCopy)){
   if(lang==='en')continue;
   locales[lang]={...locales[lang],reply:quickSalesReply(lang),completion:quickSalesReply(lang,true)};
  }
  if(locales.en){locales.en={...locales.en};delete locales.en.reply;delete locales.en.completion;}
  changed=true;
  return {...r,receptionMode:'quick',keywords:quickKeywords(r),reply:quickSalesReply('en'),completion:quickSalesReply('en',true),locales,handoff:true,...(!r.mediaId&&!r.completionMediaId&&shared&&['Purchase','Distributor'].includes(r.intent)?{completionMediaId:shared}:{})};
 });
 return changed?next:rules;
}
function migrateSalesConfig(config){
 const rules=updateQuickSales(simplifyRules(config.rules));
 let changed=rules!==config.rules;
 const accounts=(config.accounts||[]).map(a=>{const next=updateQuickSales(simplifyRules(a.rules));if(next===a.rules)return a;changed=true;return {...a,rules:next};});
 return changed?{...config,rules,accounts}:config;
}
const supportFollowupReplies=Object.freeze({
 "en": "Sorry you’ve had to wait. Our technical team reviews WhatsApp messages during working hours. If you haven’t already, please leave the device model and a brief description of the issue in the support chat. No need to resend anything. Please don’t share passwords or verification codes.",
 "zh": "抱歉让您久等了。技术团队会在工作时间查看并回复 WhatsApp 留言。如果还没说明情况，请在技术支持的对话里留下设备型号和故障现象。已发过的内容无需重发，请勿发送密码或验证码。",
 "es": "Disculpe la espera. El equipo técnico atiende los mensajes de WhatsApp en horario laboral. Si aún no lo ha hecho, deje el modelo del equipo y una breve descripción del problema en el chat de soporte. No hace falta reenviar nada. No comparta contraseñas ni códigos de verificación.",
 "fr": "Veuillez nous excuser pour l’attente. L’équipe technique répond sur WhatsApp pendant les heures de travail. Si ce n’est pas déjà fait, indiquez le modèle et décrivez brièvement le problème dans la conversation avec le support. Inutile de renvoyer vos messages. Ne communiquez ni mot de passe ni code de vérification.",
 "pt": "Desculpe a demora. A equipe técnica responde pelo WhatsApp durante o horário de trabalho. Se ainda não fez isso, deixe o modelo e uma breve descrição do problema na conversa com o suporte. Não é preciso reenviar mensagens. Não compartilhe senhas nem códigos de verificação.",
 "ar": "نعتذر عن الانتظار. يرد فريق الدعم الفني على رسائل WhatsApp خلال ساعات العمل. إذا لم ترسل التفاصيل بعد، فاترك طراز الجهاز ووصفًا موجزًا للمشكلة في محادثة الدعم. لا حاجة لإعادة الإرسال. لا تشارك كلمات المرور أو رموز التحقق.",
 "bn": "আপনাকে অপেক্ষা করানোর জন্য দুঃখিত। আমাদের প্রযুক্তি সহায়তা দল কর্মসময়ে WhatsApp বার্তার উত্তর দেয়। আগে না জানিয়ে থাকলে সাপোর্টের চ্যাটে ডিভাইসের মডেল ও সমস্যার সংক্ষিপ্ত বিবরণ দিন। একই তথ্য আবার পাঠানোর দরকার নেই। পাসওয়ার্ড বা যাচাইকরণ কোড পাঠাবেন না।",
 "ne": "पर्खनुपरेकोमा क्षमा गर्नुहोस्। हाम्रो प्राविधिक टोलीले कार्यालय समयमा WhatsApp सन्देशहरूको जवाफ दिन्छ। पहिले पठाउनुभएको छैन भने प्राविधिक सहयोगको च्याटमा उपकरणको मोडेल र समस्याको छोटो विवरण पठाउनुहोस्। पठाइसकेको विवरण फेरि पठाउनु पर्दैन। पासवर्ड वा प्रमाणीकरण कोड नपठाउनुहोस्।",
 "ms": "Maaf kerana membuat anda menunggu. Pasukan teknikal kami membalas mesej WhatsApp pada waktu bekerja. Jika belum, sila nyatakan model peranti dan masalah secara ringkas dalam sembang sokongan teknikal. Maklumat yang telah dihantar tidak perlu diulang. Jangan kongsi kata laluan atau kod pengesahan.",
 "id": "Maaf sudah membuat Anda menunggu. Tim teknis kami membalas pesan WhatsApp pada jam kerja. Jika belum, tuliskan model perangkat dan penjelasan singkat tentang kendalanya di percakapan dengan tim dukungan. Tidak perlu mengirim ulang. Jangan bagikan kata sandi atau kode verifikasi.",
 "vi": "Xin lỗi vì đã để bạn chờ. Đội ngũ kỹ thuật trả lời tin nhắn WhatsApp trong giờ làm việc. Nếu chưa gửi, vui lòng để lại mã thiết bị và mô tả ngắn gọn sự cố trong cuộc trò chuyện với bộ phận hỗ trợ. Không cần gửi lại thông tin cũ. Không chia sẻ mật khẩu hoặc mã xác minh."
});
const api={supportFollowupReplies,templateLocaleCopy,stepsFor,templateLocales,standardSalesRule,simplifyRules,migrateSalesConfig,quickSalesReply,updateQuickSales,supportReplies};
if(typeof module==='object'&&module.exports)module.exports=api;else root.AutoMsgSalesTemplates=api;
})(typeof globalThis==='object'?globalThis:this);
