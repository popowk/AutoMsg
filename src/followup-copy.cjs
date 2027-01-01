'use strict';
// Customer-facing prompts are also used by the draft picker. Only the
// verified correction path can send them without operator intervention.
const prompts={
 en:{
  support:'Sorry for the mix-up. For technical support, please share the model and the issue if you haven’t already. Please don’t send passwords or verification codes.',
  distributor:'Which country or region would you like to cover as a distributor? If you’ve already told us, there’s no need to repeat it.',
  purchase:'For a quote, please add any missing details about the model and quantity you need.',
  oem:'For customization, please add any missing details about your logo, packaging and estimated quantity.',
  dealer:'To help find a nearby dealer, please share your city and country if you haven’t already.',
  technical:'Which model should we check? If you’ve already sent the model, there’s no need to resend it.',
  clarify:'Do you mean the device is offline, or that you haven’t been able to reach the technician?',
  waiting:'Sorry to keep you waiting.'
 },
 zh:{
  support:'抱歉，刚才理解有误。请补充还没提供的设备型号和故障现象，方便技术人员排查。请勿发送密码或验证码。',
  distributor:'请问您计划在哪个国家或地区开展经销业务？已告知的地区无需重复发送。',
  purchase:'为了方便报价，请补充还没提供的产品型号和数量。',
  oem:'请补充还没提供的贴牌要求，例如品牌标识、包装和预计数量。',
  dealer:'为方便查找附近的经销商，请告知所在国家和城市。已经提供过就不用重复发送了。',
  technical:'请问需要核实哪个型号的参数？已经发过型号就不用重复发送了。',
  clarify:'您说的不在线，是指设备离线，还是暂时联系不上技术人员？',
  waiting:'抱歉让您久等了。'
 },
 es:{
  support:'Disculpe la confusión. Para recibir asistencia técnica, indique el modelo y el problema si aún no lo ha hecho. No envíe contraseñas ni códigos de verificación.',
  distributor:'¿En qué país o región desea distribuir nuestros productos? Si ya nos lo indicó, no hace falta repetirlo.',
  purchase:'Para preparar la cotización, indique el modelo y la cantidad si aún faltan esos datos.',
  oem:'Para la personalización, añada los datos que falten sobre el logotipo, el embalaje y la cantidad prevista.',
  dealer:'Para buscar un distribuidor cercano, indique su ciudad y país si aún no lo ha hecho.',
  technical:'¿De qué modelo necesita las especificaciones? Si ya lo indicó, no hace falta repetirlo.',
  clarify:'¿El dispositivo está sin conexión o no ha podido contactar con el técnico?',
  waiting:'Disculpe la espera.'
 },
 fr:{
  support:'Veuillez nous excuser pour la confusion. Pour l’assistance technique, précisez le modèle et la panne si nécessaire. N’envoyez ni mot de passe ni code de vérification.',
  distributor:'Dans quel pays ou quelle région souhaitez-vous distribuer nos produits ? Inutile de le répéter si vous l’avez déjà précisé.',
  purchase:'Pour le devis, merci de préciser le modèle et la quantité si ces informations manquent encore.',
  oem:'Pour la personnalisation, complétez si nécessaire les informations sur le logo, l’emballage et la quantité prévue.',
  dealer:'Pour trouver un revendeur proche de chez vous, indiquez votre ville et votre pays si ce n’est pas déjà fait.',
  technical:'Pour quel modèle souhaitez-vous les caractéristiques techniques ? Inutile de le répéter si vous l’avez déjà indiqué.',
  clarify:'Est-ce l’appareil qui est hors ligne ou n’arrivez-vous pas à joindre le technicien ?',
  waiting:'Veuillez nous excuser pour l’attente.'
 },
 pt:{
  support:'Desculpe a confusão. Para obter suporte técnico, informe o modelo e o problema, caso ainda não tenha feito isso. Não envie senhas nem códigos de verificação.',
  distributor:'Em que país ou região pretende distribuir nossos produtos? Se já informou, não precisa repetir.',
  purchase:'Para o orçamento, informe o modelo e a quantidade, caso esses dados ainda estejam faltando.',
  oem:'Para a personalização, complete os dados que faltam sobre o logotipo, a embalagem e a quantidade estimada.',
  dealer:'Para encontrar um revendedor próximo, informe sua cidade e país, caso ainda não tenha informado.',
  technical:'De qual modelo precisa das especificações? Se já enviou o modelo, não precisa repetir.',
  clarify:'O dispositivo está offline ou você não conseguiu falar com o técnico?',
  waiting:'Desculpe a demora.'
 },
 ar:{
  support:'نعتذر عن سوء الفهم. للمساعدة الفنية، يرجى ذكر طراز الجهاز ووصف المشكلة إن لم ترسلهما من قبل. لا ترسل كلمات المرور أو رموز التحقق.',
  distributor:'في أي بلد أو منطقة ترغب في توزيع منتجاتنا؟ لا حاجة إلى تكرار المعلومات التي أرسلتها.',
  purchase:'لإعداد عرض السعر، يرجى استكمال ما ينقص من معلومات عن الطراز والكمية المطلوبة.',
  oem:'للتصنيع بعلامتك التجارية، يرجى استكمال تفاصيل الشعار والتغليف والكمية المتوقعة إن لم ترسلها من قبل.',
  dealer:'للبحث عن موزع قريب، يرجى ذكر البلد والمدينة إن لم ترسلهما من قبل.',
  technical:'ما طراز الجهاز الذي تريد معرفة مواصفاته؟ لا حاجة لإعادة إرساله إذا ذكرته من قبل.',
  clarify:'هل تقصد أن الجهاز غير متصل بالإنترنت أم أنك لم تتمكن من التواصل مع الفني؟',
  waiting:'نعتذر عن طول الانتظار.'
 },
 bn:{
  support:'ভুল বোঝার জন্য দুঃখিত। প্রযুক্তিগত সহায়তার জন্য ডিভাইসের মডেল ও সমস্যাটি আগে না জানিয়ে থাকলে জানান। পাসওয়ার্ড বা যাচাইকরণ কোড পাঠাবেন না।',
  distributor:'আপনি কোন দেশ বা অঞ্চলে আমাদের পণ্য বিতরণ করতে চান? আগে জানিয়ে থাকলে আবার জানাতে হবে না।',
  purchase:'দাম জানাতে পণ্যের মডেল ও পরিমাণ প্রয়োজন। কোনো তথ্য বাকি থাকলে অনুগ্রহ করে জানান।',
  oem:'নিজস্ব ব্র্যান্ডে তৈরির জন্য লোগো, প্যাকেজিং ও সম্ভাব্য পরিমাণ সম্পর্কে যে তথ্যগুলো বাকি আছে তা জানান।',
  dealer:'কাছাকাছি ডিলার খুঁজতে আপনার দেশ ও শহরের নাম আগে না জানিয়ে থাকলে জানান।',
  technical:'কোন মডেলের স্পেসিফিকেশন জানতে চান? মডেলটি আগে পাঠিয়ে থাকলে আবার পাঠাতে হবে না।',
  clarify:'আপনি কি বোঝাচ্ছেন যে ডিভাইসটি অফলাইনে আছে, নাকি প্রযুক্তিবিদের সঙ্গে যোগাযোগ করতে পারছেন না?',
  waiting:'আপনাকে অপেক্ষা করানোর জন্য দুঃখিত।'
 },
 ne:{
  support:'गलत बुझाइका लागि क्षमा गर्नुहोस्। प्राविधिक सहयोगका लागि उपकरणको मोडेल र समस्या पहिले बताउनुभएको छैन भने बताउनुहोस्। पासवर्ड वा प्रमाणीकरण कोड नपठाउनुहोस्।',
  distributor:'तपाईं कुन देश वा क्षेत्रमा हाम्रा उत्पादन वितरण गर्न चाहनुहुन्छ? पहिले बताइसक्नुभएको छ भने दोहोर्‍याउनु पर्दैन।',
  purchase:'मूल्य प्रस्ताव तयार गर्न मोडेल र परिमाणमध्ये दिन बाँकी विवरण पठाउनुहोस्।',
  oem:'आफ्नो ब्रान्डमा उत्पादन गर्न लोगो, प्याकेजिङ र अनुमानित परिमाणको बाँकी विवरण पठाउनुहोस्।',
  dealer:'नजिकको विक्रेता खोज्न आफ्नो देश र सहरको नाम पहिले पठाउनुभएको छैन भने पठाउनुहोस्।',
  technical:'कुन मोडेलको प्राविधिक विवरण चाहिएको हो? मोडेल पठाइसक्नुभएको छ भने फेरि पठाउनु पर्दैन।',
  clarify:'उपकरण अफलाइन भएको हो कि प्राविधिकसँग सम्पर्क हुन नसकेको हो?',
  waiting:'पर्खनुपरेकोमा क्षमा गर्नुहोस्।'
 },
 ms:{
  support:'Maaf atas kekeliruan ini. Untuk bantuan teknikal, sila berikan model peranti dan terangkan masalah jika belum berbuat demikian. Jangan hantar kata laluan atau kod pengesahan.',
  distributor:'Di negara atau kawasan manakah anda ingin mengedarkan produk kami? Jika sudah dimaklumkan, tidak perlu diulangi.',
  purchase:'Untuk sebut harga, sila lengkapkan maklumat model dan kuantiti yang masih belum diberikan.',
  oem:'Untuk tempahan jenama sendiri, sila lengkapkan butiran logo, pembungkusan dan anggaran kuantiti yang masih belum diberikan.',
  dealer:'Untuk mencari pengedar berdekatan, sila nyatakan bandar dan negara anda jika belum berbuat demikian.',
  technical:'Model manakah yang perlu kami semak spesifikasinya? Jika sudah diberitahu, tidak perlu dihantar lagi.',
  clarify:'Adakah peranti anda di luar talian atau anda belum dapat menghubungi juruteknik?',
  waiting:'Maaf kerana membuat anda menunggu.'
 },
 id:{
  support:'Maaf atas kesalahpahaman ini. Untuk bantuan teknis, beri tahu kami model perangkat dan kendalanya jika belum disampaikan. Jangan kirim kata sandi atau kode verifikasi.',
  distributor:'Di negara atau wilayah mana Anda ingin mendistribusikan produk kami? Jika sudah disampaikan, tidak perlu diulang.',
  purchase:'Untuk penawaran harga, mohon lengkapi informasi model dan jumlah yang belum disampaikan.',
  oem:'Untuk produk bermerek sendiri, mohon lengkapi detail logo, kemasan, dan perkiraan jumlah yang belum disampaikan.',
  dealer:'Untuk mencari penjual terdekat, sebutkan kota dan negara Anda jika belum disampaikan.',
  technical:'Model mana yang ingin Anda periksa spesifikasinya? Jika sudah dikirim, tidak perlu diulang.',
  clarify:'Apakah perangkat Anda sedang offline atau Anda belum bisa menghubungi teknisi?',
  waiting:'Maaf sudah membuat Anda menunggu.'
 },
 vi:{
  support:'Xin lỗi vì đã hiểu nhầm. Để được hỗ trợ kỹ thuật, vui lòng cho biết mã thiết bị và mô tả sự cố nếu chưa gửi. Không gửi mật khẩu hoặc mã xác minh.',
  distributor:'Bạn muốn phân phối sản phẩm của chúng tôi tại quốc gia hoặc khu vực nào? Nếu đã cung cấp thông tin thì bạn không cần gửi lại.',
  purchase:'Để báo giá, vui lòng bổ sung mã sản phẩm và số lượng nếu còn thiếu.',
  oem:'Để đặt sản xuất theo thương hiệu riêng, vui lòng bổ sung thông tin còn thiếu về logo, bao bì và số lượng dự kiến.',
  dealer:'Để tìm đại lý gần bạn, vui lòng cho biết thành phố và quốc gia nếu bạn chưa cung cấp.',
  technical:'Bạn cần kiểm tra thông số của mẫu nào? Nếu đã gửi mã sản phẩm thì không cần gửi lại.',
  clarify:'Ý bạn là thiết bị đang ngoại tuyến hay bạn chưa liên lạc được với kỹ thuật viên?',
  waiting:'Xin lỗi vì đã để bạn chờ.'
 }
};
// Exact affirmative statements are a second check, never a routing rule.
// The selected local rule and the customer's own words must agree.
const requestRoles=['dealer','support','purchase','distributor','oem','technical'];
const directRequests={
 en:["Where is your nearest shop?","I need technical support","I want to buy cameras","I want to become a distributor","I need OEM","Does this camera support PoE?"],
 zh:["你们的门店在哪","我需要技术支持","我想买摄像机","我想成为经销商","我想贴牌","这款摄像机支持PoE吗？"],
 es:["¿Dónde está la tienda más cercana?","Necesito soporte técnico","Quiero comprar cámaras","Quiero ser distribuidor","Necesito personalización OEM","¿Esta cámara admite PoE?"],
 fr:["Où est le magasin le plus proche ?","J’ai besoin d’assistance technique","Je veux acheter des caméras","Je veux devenir distributeur","J’ai besoin de personnalisation OEM","Cette caméra prend-elle en charge le PoE ?"],
 pt:["Onde fica a loja mais próxima?","Preciso de suporte técnico","Quero comprar câmeras","Quero ser distribuidor","Preciso de personalização OEM","Esta câmera suporta PoE?"],
 ar:["أين أقرب موزع؟","أحتاج إلى دعم فني","أريد شراء كاميرات","أريد أن أصبح موزعا","أحتاج إلى تخصيص OEM","هل تدعم هذه الكاميرا PoE؟"],
 bn:["কাছের দোকান কোথায়?","আমার টেকনিক্যাল সাপোর্ট দরকার","আমি ক্যামেরা কিনতে চাই","আমি ডিলার হতে চাই","আমি OEM কাস্টমাইজেশন চাই","এই ক্যামেরা কি PoE সাপোর্ট করে?"],
 ne:["नजिकको पसल कहाँ छ?","मलाई प्राविधिक सहयोग चाहिन्छ","म क्यामेरा किन्न चाहन्छु","म वितरक बन्न चाहन्छु","मलाई OEM अनुकूलन चाहिन्छ","के यो क्यामेराले PoE समर्थन गर्छ?"],
 ms:["Di mana kedai terdekat?","Saya perlukan sokongan teknikal","Saya mahu beli kamera","Saya mahu menjadi pengedar","Saya perlukan penyesuaian OEM","Adakah kamera ini menyokong PoE?"],
 id:["Di mana toko terdekat?","Saya membutuhkan dukungan teknis","Saya ingin membeli kamera","Saya ingin menjadi distributor","Saya memerlukan kustomisasi OEM","Apakah kamera ini mendukung PoE?"],
 vi:["Cửa hàng gần nhất ở đâu?","Tôi cần hỗ trợ kỹ thuật","Tôi muốn mua camera","Tôi muốn làm nhà phân phối","Tôi cần tùy chỉnh OEM","Camera này có hỗ trợ PoE không?"]
};
const requestKey=body=>body.normalize('NFKC').trim().toLowerCase().replace(/[’‘]/gu,"'").replace(/^¿|[.?!。？！۔؟।]+$/gu,'').trim().replace(/\s+/gu,' ');
const requests=new Map(Object.entries(directRequests).flatMap(([language,list])=>list.map((body,i)=>[requestKey(body),{role:requestRoles[i],language}])));
const directRequest=body=>requests.get(requestKey(body));
module.exports={prompts,directRequest};
