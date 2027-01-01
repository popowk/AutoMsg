'use strict';
const {assessFirst}=require('./first-review.cjs');
const {scope,denied:declinesDealer}=require('./business-brief.cjs');
const {validateFlow,start}=require('./flows.cjs');
const {briefRole,technologyTransfer,rejectsManufacturing}=require('./intent-evidence.cjs');
const {languages,validateLocales,localized,localStep}=require('./localization.cjs');
const {validateSchedule,active:inSchedule}=require('./reply-policy.cjs');
const mediaIds=r=>[r.mediaId,r.completionMediaId,...(r.steps||[]).map(s=>s.mediaId)].filter(Boolean);
function normalize(s) { return String(s ?? '').normalize('NFKC').toLowerCase().trim(); }
// Intent aliases expand only keywords the administrator has actually configured.
// Keep the vocabulary narrow: no generic product-to-intent assumptions.
const groups=[
['price','prices','pricing','price inquiry','price enquiry','best price','unit price','how much','precio','precios','prix','价格','询价','多少钱','كم السعر','prcie','pirce','harga','berapa harga','berapa harganya','berapa harga satu unit','giá bao nhiêu','giá bán','preço','quanto custa','combien ça coûte','بكم','السعر',"দাম","মূল্য","কত দাম","দাম কত","मूल्य","कति पर्छ","दाम","कीमत बताइए","दाम बताइए","कितने का है","قیمت بتائیں","کتنی قیمت ہے"],
['quote','quotation','quotations','request a quote','rfq','cotización','cotizacion','devis','报价','qoutation','quotaton','sebut harga','penawaran harga','báo giá','طلب عرض سعر','عرض سعر','cotação','orçamento',"মূল্য জানতে চাই","দরপত্র","মূল্যতালিকা","कोटेशन","मूल्य विवरण","कोटेशन भेजें","मूल्य सूची भेजें","کوٹیشن بھیجیں","قیمت کی فہرست بھیجیں"],
['buy','buying','purchase','purchasing','purchesh','purchse','purchace','procurement','procurement project','want to buy','place an order','purchase order','order products','need to purchase','looking to buy','comprar','acheter','购买','采购','beli','membeli','mua hàng','đặt hàng','شراء','comprar agora','ingin membeli','nak beli','pembelian','achat','compra',"কিনতে চাই","ক্রয়","অর্ডার","खरिद","किन्न चाहन्छु","अर्डर","खरीदना चाहता हूँ","खरीदना चाहती हूँ","खरीदने हैं","खरीदना है","خریدنا چاہتا ہوں","خریدنا چاہتی ہوں","خریدنے ہیں"],
['catalog','catalogue','catalogs','catalogues','product manual','product pdf','product catalogue pdf','catalogue pdf','send catalog','send catalogue','send brochure','enviar catálogo','envoyer le catalogue','kirim katalog','hantar katalog','gửi catalogue','أرسل الكتالوج','ক্যাটালগ পাঠান','क्याटलग पठाउनुहोस्','product brochure','product range','product catalog','product catalogue','product list','catálogo','catalogo','产品目录','产品清单','目录','كتالوج','catlog','catelog','katalog','katalog produk','daftar produk','danh mục sản phẩm','danh mục','catalogue produits','catalogue de produits','catálogo de produtos','قائمة المنتجات',"ক্যাটালগ","পণ্যের তালিকা","क्याटलग","उत्पादन सूची","कैटलॉग भेजें","उत्पाद कैटलॉग भेजें","کیٹلاگ بھیجیں","مصنوعات کی فہرست بھیجیں"],
['distributor','distributors','distributer','distribuidor','distributeur','dealer','dealers','dealership','dealership opportunity','become a distributor','become a dealer','distributor price','dealer price','dealer pricing','distribution partner','ser distribuidor','ser distribuidor autorizado','devenir revendeur','menjadi distributor','menjadi pengedar','trở thành đại lý','أصبح موزع','ডিলার হতে চাই','डिलर बन्न','authorized dealer','authorised dealer','reseller','resellers','revendeur','经销商','代理商','pengedar','đại lý','nhà phân phối','distribuidor autorizado','موزع','وكيل','代理合作','代理','distribusi','đăng ký đại lý','devenir distributeur','distribuição','distribución',"ডিলার","পরিবেশক","ডিস্ট্রিবিউটর","ডিলারশিপ","डिलर","वितरक","डिलरशिप","वितरक बनना चाहता हूँ","वितरक बनना चाहती हूँ","डीलर बनना चाहता हूँ","تقسیم کار بننا چاہتا ہوں","تقسیم کار بننا چاہتی ہوں","ڈیلر بننا چاہتا ہوں"],
['wholesale','wholesaler','bulk order','mayoreo','vente en gros','批发','borong','grosir','bán sỉ','bán buôn','atacado','جملة',"পাইকারি","थोक"],
['warranty','warranties','warrenty','garantía','garantia','garantie','质保','保修','jaminan','garansi','bảo hành','ضمان',"ওয়ারেন্টি","ওয়ারেন্টি","গ্যারান্টি","वारेन्टी","वारेन्टी अवधि","वारन्टी"],
['repair','repairs','repairing','reparación','reparacion','réparation','维修','pembaikan','perbaikan','sửa chữa','reparo','إصلاح',"মেরামত","मर्मत","मरम्मत में मदद चाहिए","مرمت میں مدد چاہیے"],
['support','technical support','customer support','technical assistance','mobile view','remote viewing','camera offline','device offline','camera disconnected','camera not connecting','cannot view camera','camera not recording','cámara sin conexión','caméra hors ligne','câmera offline','kamera offline','camera mất kết nối','الكاميرا لا تعمل','ক্যামেরা অফলাইন','क्यामेरा अफलाइन','cannot connect','connection failed','no video','no image','app not working','playback not working','remote access','connect to cloudsee','add device to cloudsee','忘记密码','手机远程查看','售后','技术支持','sokongan teknikal','dukungan teknis','hỗ trợ kỹ thuật','soporte técnico','suporte técnico','assistance technique','دعم فني',"প্রযুক্তিগত সহায়তা","টেকনিক্যাল সাপোর্ট","प्राविधिक सहायता","प्राविधिक सहयोग","तकनीकी सहायता चाहिए","कैमरा काम नहीं कर रहा","تکنیکی مدد چاہیے","کیمرہ کام نہیں کر رہا"],
['broken','not working','does not work','doesn’t work',"doesn't work",'malfunction','no funciona','ne fonctionne pas','不工作','无法使用','tidak berfungsi','tak berfungsi','không hoạt động','não funciona','لا يعمل',"নষ্ট","কাজ করছে না","बिग्रिएको","काम गर्दैन","कैमरा खराब है","کیمرہ خراب ہے","کیمرا خراب ہے"],
["reset","factory reset","reset device","restablecer","reiniciar","réinitialiser","reinitialiser","redefinir","resetar","重置","恢复出厂设置","set semula","atur ulang","pengaturan ulang","đặt lại","khôi phục cài đặt gốc","إعادة ضبط","إعادة تعيين","রিসেট","রিসেট করুন","रिसेट","फ्याक्ट्री रिसेट"],
["password","forgot password","contraseña","contrasena","mot de passe","senha","密码","忘记密码","kata laluan","kata sandi","mật khẩu","كلمة المرور","পাসওয়ার্ড","পাসওয়ার্ড","पासवर्ड"],
["unbind","unbinding","unlink device","desvincular","désassocier","desassocier","dissocier","解绑","解除绑定","nyahpaut","putuskan tautan","hủy liên kết","huỷ liên kết","فك الارتباط","إلغاء الربط","আনবাইন্ড","লিঙ্ক বিচ্ছিন্ন","अनबाइन्ड","लिङ्क हटाउनुहोस्"],
['brochure','brochures','产品手册','产品宣传册','brosur','broşür','tờ rơi sản phẩm','brochure produit','folleto','folleto de productos','folheto','folheto de produtos','كتيب المنتجات',"ব্রোশিওর","ब्रोसर"],
['datasheet','data sheet','spec sheet','technical datasheet','规格书','技术参数','参数表','lembar data','helaian data','spesifikasi teknikal','spesifikasi teknis','bảng thông số','tài liệu kỹ thuật','fiche technique','ficha técnica','ficha tecnica','ورقة المواصفات','المواصفات الفنية',"স্পেসিফিকেশন","প্রযুক্তিগত তথ্য","प्राविधिक विवरण","स्पेसिफिकेसन"],
['camera','cameras','caméra','cámara','camara','摄像机','摄像头','kamera','máy ảnh','camera giám sát','كاميرا',"ক্যামেরা","क्यामेरा"],
['shipping','freight','delivery cost','shipping cost','运费','运输费用','kos penghantaran','ongkos kirim','biaya pengiriman','phí vận chuyển','frete','frais de livraison','تكلفة الشحن',"পরিবহন খরচ","ढुवानी खर्च"],
 ['oem','original equipment manufacturer','贴牌','代工','private label','custom logo','custom brand','customization','customisation','定制','custom branding','own brand','marca propia','marque privée','marca própria','jenama sendiri','merek sendiri','thương hiệu riêng','علامة تجارية خاصة','নিজস্ব ব্র্যান্ড','आफ्नै ब्रान्ड',"हमारे ब्रांड के नाम से कैमरे बना सकते हैं","अपने ब्रांड के नाम से कैमरे बना सकते हैं","اپنے برانڈ کے نام سے کیمرے بنا سکتے ہیں"],
 ['odm','original design manufacturer','定制设计']
];
const aliasByTerm=new Map(groups.flatMap(group=>group.map(term=>[normalize(term),group.map(normalize)])));
const lexical=s=>normalize(s).replace(/[‘’]/g,"'").replace(/[^\p{L}\p{M}\p{N}']+/gu,' ').trim();
const wordTerm=s=>/^[\p{L}\p{M}\p{N}'’]+(?:\s+[\p{L}\p{M}\p{N}'’]+)*$/u.test(s)&&!/\p{Script=Han}/u.test(s);
const negativePrefix=/(?:^|[^\p{L}\p{N}])(?:no need(?: for)?|not interested(?: in)?|not looking for|not asking(?: about| for)?|not (?:buying|purchasing|ordering|a|an)|(?:do not|don't|dont|not|never)|(?:do not|don't|dont) (?:need|want)(?: to)?|(?:no quiero|no necesito)|(?:pas besoin de|ne veux pas)|(?:não preciso de|não quero|nao preciso de|nao quero)|(?:tidak perlu|tidak mahu|tidak mau|tak perlu|tak mahu|tidak ingin|tidak|tak)|(?:không cần|không muốn)|(?:لا أحتاج|لا أريد))\s*(?:(?:a|an|the|any|more|your)\s+)?$/u;
const chineseNegative=/(?:不需要|无需|不要|不想要|不想|不是要|不是|不考虑|不|并不|从不|无意)\s*$/;
function termSpec(term){const words=wordTerm(term);return {term,words,needle:words?' '+lexical(term)+' ':term};}
function phrasePresent(input,{words,needle},negation=true){
 const hay=words?input.words:input.raw;
 if(!needle.trim())return false;
 let at=-1;
 while((at=hay.indexOf(needle,at+1))!==-1){
  const prefix=hay.slice(Math.max(0,at-96),words?at+1:at);
  if(!negation||(!negativePrefix.test(prefix)&&!chineseNegative.test(prefix)))return true;
 }
 return false;
}
const catalogueTerms=[...groups[3].filter(x=>x!=='product manual'),...groups.find(group=>group[0]==='brochure')].map(termSpec);
const isCatalogueRule=rule=>['catalog','catalogue','产品目录','目录'].includes(normalize(rule?.intent));
function catalogueRequest(message){
 const raw=normalize(message);
 if(!raw||raw.length>1500)return false;
 const cleaned=raw.replace(/[?？!！.。؟]+$/u,'').trim(),input={raw:cleaned,words:' '+lexical(cleaned)+' '};
 if(catalogueTerms.some(t=>t.term===cleaned))return true;
 if(/\b(?:don't|do not|no need to)\s+(?:send|share|forward|provide)\b|(?:不用|不要|无需)(?:再)?(?:发|寄|发送)/iu.test(cleaned))return false;
 if(!catalogueTerms.some(t=>phrasePresent(input,t)))return false;
 return /\b(?:send|share|show|provide|give|request|need|want|have|see|looking for|download|can i get|please|por favor|env[ií]a|enviar|mande|envie|envoyez|envoyer|partagez|puis-je|kirim|hantar|minta|tolong|boleh)\b|(?:发|给我|需要|想看|有没有|请提供|要一份)|gửi|cho tôi|vui lòng|أرسل|أريد|ارسل|أحتاج|أعطني|পাঠান|দিন|চাই|पठाउनुहोस्|चाहिन्छ|भेजें|بھیجیں/u.test(cleaned);
}
function adRole(rule){
 if(rule.adRole)return rule.adRole==='none'?'':rule.adRole;
 const name=normalize(rule.intent);
 if(['purchase','sales','采购','采购询价','销售','询价'].includes(name))return 'purchase';
 if(['distributor','dealer','partner','代理合作','代理商','经销商'].includes(name))return 'distributor';
 return '';
}
// Require a buying action, a product and a count. Resolutions, time
// intervals and installed quantities alone aren't requests for a quote.
function projectQuote(t){
 if(!/(?:摄像[机头]|监控设备|录像机|\b(?:cameras?|cctv|[dnx]vrs?|recorders?)\b)/u.test(t))return false;
 if(!/(?:^|[^\d.])[1-9]\d{0,5}(?:,\d{3})?\s*(?:台|套|只|个|(?:units?|pcs|pieces|(?:(?:ip|cctv|outdoor|indoor|ptz|solar|\d+mp)\s+){0,4}cameras?|[dnx]vrs?)\b)/u.test(t))return false;
 if(/(?:不需要|无需|不要|不想|不是|不考虑|不)\s*(?:采购|购买|询价|报价)|\b(?:no need for|not interested in|not looking for|do not|don't|not)\s+(?:(?:want|need) to )?(?:buy|purchase|order|quote|request)\b/u.test(t))return false;
 if(/(?:维修|返修|修理|维护|更换配件)(?:费用|价格|报价|询价)|\b(?:repair|service)\s+(?:quote|quotation|cost|price)\b/u.test(t))return false;
 const chinese=/询价|(?:计划|准备|拟|欲|要|需|正在|打算|项目)(?:采购|购买)\s*\d|(?:请|希望)(?:贵司)?(?:提供|给我|给出)?(?:报价|单价|价格|报\s*\d)|(?:采购|购买)[^。！？\n]{0,80}(?:单价|样机价格|起订量|报价)/u;
 const english=/\b(?:rfq|request for quotation|please (?:quote|price)|(?:send|provide|request|need|like)\s+(?:us\s+)?(?:a\s+)?(?:quote|quotation|unit price)|(?:plan|want|need|looking) to (?:buy|purchase|order))\b/u;
 return chinese.test(t)||english.test(t);
}
// Accept one insertion, deletion, substitution or adjacent swap in this
// long role name only. Never rewrite message history or configured keywords.
function distributorTypo(word){
 const target='distributor';
 if(!/^[a-z]{10,12}$/u.test(word)||word===target||word==='distributors')return false;
 let i=0;
 while(word[i]===target[i])i++;
 if(word.length>target.length)return word.slice(i+1)===target.slice(i);
 if(word.length<target.length)return word.slice(i)===target.slice(i+1);
 return word.slice(i+1)===target.slice(i+1)||
  word[i]===target[i+1]&&word[i+1]===target[i]&&word.slice(i+2)===target.slice(i+2);
}
// Match an application or process question as a whole. Do not promote
// the alternative spelling of a role to a general sales keyword.
const dealerText=s=>normalize(s).replace(/[\u200b-\u200d]/gu,'').replace(/\s+/gu,' ').replace(/[.!?। ]+$/u,'');
function dealerApplicationQuestion(message){
 if(message.length>320)return false;
 const t=dealerText(message);
 const nepali=t.match(/^(?:(?:नमस्ते|नमस्कार),? )?(?:(?:म|हामी|मलाई) )?(?:(?:तपाईंको|तपाईको|जुभिजनको|jovision को|jovision) )?(?:स्थानीय |आधिकारिक )?(?:[वब]ितरक|ड[िी]लर|डिस्ट्रिब्युटर) (.+)$/u);
 if(nepali){
  const question=nepali[1];
  return /^बन्न (?:चाहन्छु|चाहन्छौं|चाहन्छौँ|के(?: ?के)? गर्नु ?(?:पर्छ|पर्ने (?:हुन्छ|हो|छ))|कसरी (?:सकिन्छ|मिल्छ))$/u.test(question)||
   /^कसरी बन्न(?:े| सकिन्छ| सक्छु| मिल्छ)$/u.test(question)||
   /^बन्न(?:को)? लागि (?:के(?: ?के)? (?:चाहिन्छ|गर्नु ?पर्छ)|(?:आवश्यक )?(?:शर्त|सर्त|प्रक्रिया) के (?:छ|हो)|कति लगानी चाहिन्छ)$/u.test(question)||
   /^बन्ने (?:प्रक्रिया|सर्त|शर्त) के (?:हो|छ)$/u.test(question);
 }
 return /^(?:আমি |আমরা )?(?:আপনাদের )?(?:ডিলার|পরিবেশক|ডিস্ট্রিবিউটর) (?:হতে (?:চাই|(?:কি|কী)(?: (?:কি|কী))? (?:করতে হবে|লাগবে))|হওয়ার (?:নিয়ম|শর্ত|প্রক্রিয়া) (?:কি|কী))$/u.test(t)||
  /^(?:macam mana (?:nak )?|bagaimana (?:cara )?|apa(?:kah)? (?:syarat|prosedur) (?:untuk )?|(?:saya|kami) (?:nak|mahu|ingin|mau) )(?:menjadi|jadi) (?:pengedar|distributor)(?: (?:rasmi|resmi))?(?: jovision)?$/u.test(t);
}
// Negation can follow the keyword. Do not recover a rejected role from a
// shorter alias or from a second semantic pass over the same message.
function dealerDisclaimer(message){
 if(!/[\p{Script=Devanagari}\p{Script=Bengali}]|\b(?:tak|tidak|bukan|saya)\b/iu.test(message))return false;
 const t=dealerText(message);
 return /(?:[वब]ितरक|ड[िी]लर|डिस्ट्रिब्युटर) बन्न (?:चाहन्न|चाहँदैन|चाहदैन|चाहेको होइन|मन छैन)/u.test(t)||
  /(?:ডিলার|পরিবেশক|ডিস্ট্রিবিউটর) হতে (?:চাই না|চাইনা|ইচ্ছুক নই)/u.test(t)||
  /\b(?:tak|tidak|bukan) (?:(?:nak|mahu|mau|ingin) )?(?:menjadi|jadi) (?:pengedar|distributor)\b/u.test(t)||
  /^(?:म (?:पहिले नै )?(?:[वब]ितरक|ड[िी]लर) हुँ|আমি (?:একজন )?(?:ডিলার|পরিবেশক)|saya (?:sudah )?(?:pengedar|distributor))$/u.test(t);
}
// Applying for distribution rights is different from asking for the address
// of a distributor or identifying oneself as an existing dealer.
function distributorApplication(t){
 if(dealerDisclaimer(t))return false;
 if(dealerApplicationQuestion(t))return true;
 // Scope negation to the role. "We do not want to be limited to retail"
 // does not negate a subsequent application for distribution rights.
 t=t.replace(/\b[a-z]{10,12}\b/gu,word=>distributorTypo(word)?'distributor':word);
 if(declinesDealer.test(t))return false;
 if(/(?:\b(?:become|becoming|be|apply as|apply to be|work as|register as)\s+(?:(?:an?|your|authorized|authorised|official|exclusive|local|regional|national|countrywide)\s+)*(?:distributor|dealer|reseller)\b|\b(?:distributorship|dealership)\s+(?:application|opportunity)\b|(?:想|希望|申请|如何|怎么)(?:成为|做|当)?(?:贵司|你们的)?(?:代理商|经销商)|ডিলার হতে চাই|পরিবেশক হতে চাই|^(?:我|我们)(?:想|希望|要)(?:在当地|在本地)?(?:经销|代理|分销)(?:你们的|贵司的?|贵公司的)(?:产品|摄像机|监控)[。！.! ]*$|डिलर बन्न|devenir (?:distributeur|revendeur)|ser distribuidor|menjadi (?:distributor|pengedar)|trở thành đại lý|أصبح موزع)/iu.test(t))return true;
 // Only an explicit agency application is a distribution request. An
 // existing agent, a vacancy, or a request to speak to one is insufficient.
 if(/^(?:(?:hi|hello)[, ]+)?(?:(?:how (?:can|do)|can|could) (?:i|we) |(?:i|we) (?:want|wish|would like) to )(?:become|apply (?:as|to be|to become)) (?:your (?:(?:local|regional|authorized|authorised) )?|(?:a|an) (?:local|regional|authorized|authorised) )agent(?: for (?:jovision|your products))?[ .!?]*$/u.test(t))return true;
 const rights=/\b(?:tak(?:e|ing)(?: up)?|obtain(?:ing)?|apply(?:ing)? for|seeking|looking for|interested in|want|need|get(?:ting)?)\s+(?:(?:an?|the|your|exclusive|local|official|formal|regional|national|authori[sz]ed)\s+){0,4}(?:distributorship|dealership|distribution rights|distribution partnership)\b/u;
 if(rights.test(t)&&!/\b(?:not|never|no longer) (?:interested in|seeking|looking for) (?:an? |the |your )?(?:formal |exclusive |local |official |regional )?(?:distributorship|dealership|distribution rights|distribution partnership)\b/u.test(t))return true;
 // A menu heading on its own is not enough to outweigh a support request.
 return /^(?:distributor|dealer|reseller)[ \t]*[:\r\n]/u.test(t)&&
  /\b(?:distributor|dealer|reseller)\s+(?:target|policy|program|requirements?|terms|price list)\b/u.test(t)&&
  /\b(?:moq|minimum order|trial order|sample order|fob)\b/u.test(t);
}
// Strong request evidence is narrower than an isolated keyword: product
// features and warranty terms do not by themselves indicate a support case.
// A failed connection is a fault report. A device name or a question
// about connectivity alone is not evidence of a support request.
function bengaliConnectionFailure(text){
 const t=text.replace(/[\u200b-\u200d]/gu,'').replace(/\s+/gu,' ');
 return /(?:কানেক্ট|কনেক্ট|connect|সংযোগ)\s*(?:(?:করতে|দিতে) (?:পারছি|পারতেছি|পারি)|হচ্ছে|হয়|হয়|হলো|হইতেছে|করে)\s*না(?![\p{L}\p{M}])/u.test(t)||
  /(?:ক্যামেরা|ক্যামেরাটি|camera|ডিভিআর|এনভিআর|\b[dnx]vr\b)[^।.!?]{0,36}(?:অফলাইন|কাজ করছে না|চলছে না|অনলাইনে আসছে না)(?![\p{L}\p{M}])/u.test(t);
}
function requestSignal(message){
 const t=normalize(message),quote=projectQuote(t);
 // Remove only explicitly requested capabilities. An actual recovery
 // request in another clause must still take precedence over the RFQ.
 const credentials=quote?t.replace(/(?:需|须|应|可)?支持(?:用户|管理员)?(?:自行)?(?:重置|找回|恢复)(?:管理员)?密码|\b(?:support(?:s|ing)?\s+(?:resetting\s+(?:the\s+)?(?:admin\s+)?passwords?|(?:admin\s+)?password reset)|password reset (?:feature|function|capability))\b/gu,' '):t;
 const reset=/(?:\b(?:forgot(?:ten)?|lost|reset|recover|temporary|retrieve|regain|find|generate|unlock)\b[\s\S]{0,90}\b(?:password|passcode)\b|\b(?:password|passcode)\b[\s\S]{0,55}\b(?:forgot(?:ten)?|lost|reset|recovery|not working)\b|(?:忘记|忘了|找回|重置|临时|恢复)[^。！？\n]{0,15}密码|密码[^。！？\n]{0,12}(?:忘了|忘记|找回|重置)|(?:পাসওয়ার্ড|পাসওয়ার্ড)[\s\S]{0,45}(?:বের|ভুলে|রিসেট|ফিরে)|(?:ভুলে|রিসেট)[\s\S]{0,45}পাসও[য়য়]ার্ড|(?:पासवर्ड|पासवर्डको)[\s\S]{0,40}(?:भुल|बिर्स|रिसेट|रीसेट)|(?:olvid|restablec|recuper)[\s\S]{0,35}contrase(?:ñ|n)a|(?:oubli|réinitialis|récupér)[\s\S]{0,35}mot de passe|(?:esqueci|recuperar|redefinir)[\s\S]{0,35}senha|(?:lupa|reset|atur ulang)[\s\S]{0,25}kata sandi|(?:lupa|set semula)[\s\S]{0,25}kata laluan|(?:quên|đặt lại|khôi phục)[\s\S]{0,25}mật khẩu|(?:نسيت|استعادة|إعادة تعيين)[\s\S]{0,35}كلمة المرور)/iu.test(credentials);
 if(reset&&(quote||!/\b(?:password protection|password policy|password feature)\b/iu.test(t)))return 'support';
 const lockedOut=/\b(?:locked out of|(?:can(?:not|'t)|unable to) (?:log ?in to|sign in to|access))\s+(?:(?:my|our|the|a|an)\s+)?(?:jovision\s+)?(?:xvr|nvr|dvr|recorder)\b/iu.test(t);
 if(bengaliConnectionFailure(t))return 'support';
 if(lockedOut||/(?:无法登录|登录不了|密码(?:错误|不正确|是多少)|(?:请|帮我)(?:提供|发送|查询)管理员密码)/u.test(t))return 'support';
 const brief=scope(t);
 if(brief.fault)return 'support';
 if(brief.sales&&!distributorApplication(t)&&!/(?:\boem\b|\bodm\b|private label|贴牌|代工|own brand)/u.test(t))return 'purchase';
 const focus=briefRole(t);
 if(focus)return focus;
 if(technologyTransfer(t))return '';
 const oem=/(?:\b(?:oem(?:\s*\/\s*odm)?|odm|private label|own brand|custom(?:ized)? (?:logo|branding|firmware|packaging))\b|贴牌|代工|自有品牌|(?:设计|平台|技术)授权|工艺转移|技术转移|marca propia|marca própria|marque privée|jenama sendiri|merek sendiri|thương hiệu riêng|নিজস্ব ব্র্যান্ড|आफ्नै ब्रान्ड|علامة تجارية خاصة)/iu;
 const negatedOEM=/(?:\b(?:no|not|don't need|do not need|not interested in|not looking for)\s+(?:oem|odm|private label)\b|(?:不需要|不要|不考虑|不做|无需)(?:贴牌|代工|定制|oem|odm))/iu;
 if(oem.test(t)&&!negatedOEM.test(t)&&!rejectsManufacturing(t))return 'oem';
 if(distributorApplication(t)||assessFirst(t,'Support')==='Distributor'){
  if(/\b(?:broken|stopped working|not working|cannot connect|need repairs?|(?:file|open|submit|make|need|have) (?:a |an? existing )?warranty claim)\b|坏了|无法使用|无法连接|需要维修|申请保修|报修/u.test(t))return 'support';
  return 'distributor';
 }
 if(quote){
  if(/(?:坏了|坏掉|无法使用|无法连接|需要维修|申请保修|报修)|\b(?:broken|not working|cannot connect|warranty claim|need repairs?)\b/u.test(t))return 'support';
  return 'purchase';
 }
 if(/\b(?:technical support|customer support|technical assistance)\b|技术支持|售后|প্রযুক্তিগত সহায়তা|টেকনিক্যাল সাপোর্ট|प्राविधिक सहायता|soporte técnico|suporte técnico|assistance technique|sokongan teknikal|dukungan teknis|hỗ trợ kỹ thuật|دعم (?:ال)?فني/iu.test(t)&&!/\b(?:need no|not need|no need for|not looking for)\s+(?:technical|customer) support\b/iu.test(t))return 'support_terms';
 return '';
}
function explicitRequestRole(message){
 const signal=requestSignal(message);
 return signal==='support_terms'?'support':signal;
}
// Only generic service terms can compete with a buying request. Never
// reinterpret explicit password recovery, malfunctions or repair requests.
function mixedSalesSupport(message){
 const t=normalize(message);
 if(!/(?:询价|报价|价格|单价|起订量|采购|样机|交期|\b(?:rfq|quotations?|quotes?|pricing|prices?|moq|lead time|procurement|bulk order|looking to buy)\b)/u.test(t))return false;
 if(!/(?:售后|技术支持|密码|质保|保修|\b(?:support|passwords?|warranty|technical assistance)\b)/u.test(t))return false;
 if(/(?:坏了|故障|无法|失效|不工作|维修|报修|求助|没回复|申请保修|\b(?:broken|repair|malfunction|offline|failed|not working|cannot|can't|warranty claim|stopped working|no response)\b)/u.test(t))return false;
 return ['','support_terms'].includes(requestSignal(t));
}
function compileRules(rules=[],presentation=null){
 const menuOrder=new Map((presentation?.order||[]).map((id,i)=>[id,i]));
 const byId=new Map(rules.map(r=>[r.id,r])),ordered=rules.filter(r=>r.enabled!==false).sort((a,b)=>b.priority-a.priority);
 const result=r=>({id:r.id,intent:r.intent,reply:r.reply,level:r.level||'normal'});
 const entries=ordered.filter(r=>!['fallback','welcome'].includes(r.mode)).map(rule=>({
  rule,terms:[...new Set(rule.keywords.map(normalize).filter(Boolean))].map(term=>({...termSpec(term),aliases:(aliasByTerm.get(term)||[]).filter(t=>t!==term).map(termSpec)})),exclusions:(rule.exclusions||[]).map(normalize).filter(Boolean).map(termSpec)
 }));
 const welcomes=ordered.filter(r=>r.mode==='welcome'),fallbacks=ordered.filter(r=>r.mode==='fallback');
 function decide(message,clock=Date.now(),accept=()=>true){
  const input={raw:normalize(message),words:' '+lexical(message)+' '};
  const hits=[];
  let role,disclaimed;
  const requestRole=()=>role??=explicitRequestRole(input.raw);
  for(const {rule,terms,exclusions} of entries){
   if(!accept(rule)||!terms.length||exclusions.some(t=>input.raw.includes(t.term)||phrasePresent(input,t,false))||!inSchedule(rule.schedule,clock))continue;
   if(rule.mode==='exact'){
    const exact=terms.find(({term})=>input.raw===term);if(exact)hits.push({rule,tier:3,count:1,evidence:[{keyword:exact.term,matched:exact.term,kind:'exact'}]});
    continue;
   }
   if(rule.mode==='contains'&&adRole(rule)==='distributor'&&(disclaimed??=dealerDisclaimer(input.raw)))continue;
   // Warranty policies in applications and specifications are not support
   // cases, even if the relevant sales rule is temporarily unavailable.
   if(rule.mode==='contains'&&rule.intent==='Support'&&['purchase','distributor'].includes(requestRole()))continue;
   const evidenceByTerm=new Map();
   for(const spec of terms){
    if(spec.term==='support'&&/\bsupport\s+(?:our|a|the)\s+(?:large.scale\s+)?(?:cctv\s+)?(?:procurement|purchase|project)/iu.test(input.raw))continue;
    if(spec.term==='support'&&requestRole()!=='support'&&/\b(?:onvif|poe|wifi|wi-fi|4g|codec|rtsp|h\.?26[45]|protocol|ai|audio|video)\s+support\b/iu.test(input.raw))continue;
    if(rule.receptionMode==='quick'&&rule.intent==='Support'&&spec.term==='warranty'&&requestRole()!=='support'&&/\b(?:warranty terms|warranty period|warranty policy|sample price|factory price)\b|质保条款|保修政策/iu.test(input.raw))continue;
    if(phrasePresent(input,spec))evidenceByTerm.set(spec.term,{keyword:spec.term,matched:spec.term,kind:'literal'});
    else if(rule.mode!=='all'){const alias=spec.aliases.find(t=>phrasePresent(input,t));if(alias&&!evidenceByTerm.has(alias.term))evidenceByTerm.set(alias.term,{keyword:spec.term,matched:alias.term,kind:'alias'});}
   }
   const allEvidence=[...evidenceByTerm.values()],literal=allEvidence.filter(e=>e.kind==='literal').length,expanded=allEvidence.length-literal,evidence=allEvidence.slice(0,10);
   const count=literal+expanded;
   if(!count||(rule.mode==='all'&&count!==terms.length))continue;
   // All-mode still requires every configured term literally. Alias-only
   // candidates cannot override an explicit match, regardless of priority.
   hits.push({rule,tier:literal?2:1,count:literal||expanded,evidence});
  }
  if(!hits.length)return {match:null,candidates:[]};
  hits.sort((a,b)=>(b.tier>1)-(a.tier>1)||b.rule.priority-a.rule.priority||b.tier-a.tier||b.count-a.count);
  const top=hits[0],tied=hits.filter(h=>h.tier===top.tier&&h.rule.priority===top.rule.priority&&h.count===top.count);
  if(new Set(tied.map(h=>normalize(h.rule.intent))).size>1)return {match:null,candidates:tied.map(h=>h.rule)};
  return {match:result(top.rule),candidates:[],evidence:top.evidence};
 }
 function direct(message,clock=Date.now()){return decide(message,clock).match;}
 function match(message,{first=false,clock=Date.now()}={}){
  const decision=decide(message,clock);if(decision.match)return decision.match;
  if(decision.candidates.length||!normalize(message))return null;
  const fallback=(first&&welcomes.find(r=>inSchedule(r.schedule,clock)))||fallbacks.find(r=>inSchedule(r.schedule,clock));
  return fallback?result(fallback):null;
 }
 // If all recognized terms of an intent were explicitly negated, neither AI nor a strong-request shortcut may resurrect it.
 function denied(terms,input){const specs=terms.flatMap(t=>[t,...t.aliases]);return specs.some(t=>phrasePresent(input,t,false))&&!specs.some(t=>phrasePresent(input,t));}
 function quickFor(role,message,clock=Date.now()){
  if(role==='distributor'&&dealerDisclaimer(message))return null;
  const input={raw:normalize(message),words:' '+lexical(message)+' '},name={purchase:'Purchase',distributor:'Distributor',oem:'OEM/ODM',support:'Support',catalog:'Catalog'}[role];
  const candidates=entries.filter(({rule,exclusions,terms})=>!denied(terms,input)&&rule.receptionMode==='quick'&&rule.mode==='contains'&&rule.intent===name&&inSchedule(rule.schedule,clock)&&!exclusions.some(t=>input.raw.includes(t.term)||phrasePresent(input,t,false)));
  return candidates.length===1||candidates.length>1&&candidates[0].rule.priority>candidates[1].rule.priority?candidates[0].rule:null;
 }
 function semanticFor(role,message,clock=Date.now()){
  if(role==='distributor'&&dealerDisclaimer(message))return null;
  const input={raw:normalize(message),words:' '+lexical(message)+' '};
  const candidates=entries.filter(({rule,exclusions,terms})=>!denied(terms,input)&&rule.mode==='contains'&&inSchedule(rule.schedule,clock)&&!exclusions.some(t=>input.raw.includes(t.term)||phrasePresent(input,t,false))&&(role==='catalog'?['catalog','catalogue','产品目录','目录'].includes(normalize(rule.intent)):role==='oem'?['oem/odm','oem','odm','定制','贴牌','oem/odm 定制'].includes(normalize(rule.intent)):['purchase','distributor'].includes(role)&&adRole(rule)===role));
  if(!candidates.length)return null;
  // Never guess between two administrator-defined rules of equal priority.
  if(candidates.length>1&&candidates[0].rule.priority===candidates[1].rule.priority)return null;
  return candidates[0].rule;
 }
 return {presentation,match,direct,decide,semanticFor,quickFor,purchaseFor:(message,clock)=>{const input={raw:normalize(message),words:' '+lexical(message)+' '};return entries.find(({rule,exclusions,terms})=>!denied(terms,input)&&rule.mode==='contains'&&adRole(rule)==='purchase'&&inSchedule(rule.schedule,clock)&&!exclusions.some(t=>input.raw.includes(t.term)||phrasePresent(input,t,false)))?.rule;},adSales:clock=>['purchase','distributor'].map(role=>entries.filter(({rule})=>adRole(rule)===role&&inSchedule(rule.schedule,clock)).sort((a,b)=>Number(b.rule.adRole===role)-Number(a.rule.adRole===role)||b.rule.priority-a.rule.priority)[0]?.rule).filter(Boolean),find:id=>byId.get(id),menu:clock=>entries.filter(({rule})=>rule.menu!==false&&inSchedule(rule.schedule,clock)).map(({rule})=>rule).sort((a,b)=>(menuOrder.get(a.id)??Infinity)-(menuOrder.get(b.id)??Infinity)),welcome:clock=>welcomes.find(r=>inSchedule(r.schedule,clock))};
}
function matchIntent(message,rules=[],options){return compileRules(rules).match(message,options);}
function validateRules(rules) {
  if (!Array.isArray(rules) || rules.length > 500) throw Error('无效规则列表');
  const ids = new Set(),special=new Set();
  return rules.map(r => {
    if (!r || typeof r.id !== 'string' || !r.id || ids.has(r.id) || typeof r.intent !== 'string' ||
        !r.intent.trim() || !Array.isArray(r.keywords) || (!r.keywords.length&&!['welcome','fallback'].includes(r.mode)) ||
        r.keywords.some(k => typeof k !== 'string' || !normalize(k)) ||
        typeof r.reply !== 'string' || !['exact','contains','all','welcome','fallback'].includes(r.mode) ||
        !Number.isSafeInteger(r.priority)) throw Error('无效规则');
    const exclusions=r.exclusions??[];
    if(!Array.isArray(exclusions)||exclusions.length>100||exclusions.some(k=>typeof k!=='string'||!normalize(k)))throw Error('无效排除词');
    if(['welcome','fallback'].includes(r.mode)){if(special.has(r.mode))throw Error('欢迎及默认规则各只能有一条');special.add(r.mode);}
    const mediaId=r.mediaId??'';
    if(typeof mediaId!=='string'||(mediaId&&!/^[0-9a-f-]{36}$/.test(mediaId))||(mediaId&&r.reply.length>1024))throw Error('附件说明最多 1024 字符');
    ids.add(r.id);
    const rule={...validateFlow(r),schedule:validateSchedule(r.schedule),id:r.id,mediaId,intent:r.intent,keywords:r.keywords,exclusions,reply:r.reply,mode:r.mode,priority:r.priority,menu:r.menu!==false,enabled:r.enabled !== false};
    if(r.adRole!==undefined&&r.adRole!==''){if(!['none','purchase','distributor'].includes(r.adRole))throw Error('广告接待入口无效');rule.adRole=r.adRole;}
    if(r.receptionMode!==undefined){if(!['quick','flow'].includes(r.receptionMode))throw Error('无效接待模式');rule.receptionMode=r.receptionMode;}
    if(rule.intent==='Support'){
      if(r.supportFollowupEnabled!==undefined&&typeof r.supportFollowupEnabled!=='boolean')throw Error('售后追问开关无效');
      if(r.supportFollowupReply!==undefined&&(typeof r.supportFollowupReply!=='string'||r.supportFollowupReply.length>2000))throw Error('售后追问话术无效或过长');
      if(r.supportFollowupEnabled!==undefined)rule.supportFollowupEnabled=r.supportFollowupEnabled;
      if(r.supportFollowupReply?.trim())rule.supportFollowupReply=r.supportFollowupReply.trim();
    }
    const locales=validateLocales(r.locales,rule);if(locales)rule.locales=locales;
    for(const lang of languages){const first=start(rule,0,'validation',lang);if(first.mediaId&&first.reply.length>1024)throw Error('多语言首轮附件说明超过 1024 字符');if(rule.completionMediaId&&localized(rule,lang,'completion').length>1024)throw Error('多语言结束附件说明超过 1024 字符');for(const step of rule.steps){const s=localStep(rule,step,lang);if(s.mediaId&&s.question.length+s.choices.join('\n').length+s.choices.length*5>1024)throw Error('多语言问答附件说明超过 1024 字符');}}
    const first=start(rule,0,'validation');if(first.mediaId&&first.reply.length>1024)throw Error('首轮附件说明超过 1024 字符');if(rule.mediaId&&rule.steps[0]?.mediaId)throw Error('首轮只能选择一个附件');return rule;
  });
}
// Static audit uses the same configured alias vocabulary as the runtime matcher.
function keywordAliasKey(keyword){return aliasByTerm.get(normalize(keyword))?.[0]||'';}
module.exports = {dealerDisclaimer,dealerApplicationQuestion,catalogueRequest,isCatalogueRule,matchIntent, compileRules, validateRules, mediaIds, distributorTypo, explicitRequestRole, mixedSalesSupport, keywordAliasKey};
