'use strict';
const {mediaKind,captionText}=require('./inbound-media.cjs');

// These whole-turn patterns can only keep an existing, explicit report
// of unanswered support alive. They cannot start a conversation or trigger
// a reply on their own. Unrecognized or mixed requests fail closed.
const urgency=[
 /^(?:(?:please |pls |kindly )?(?:help(?: me| us)?|reply|respond|call me|hurry)(?: (?:please|asap|urgently|quickly|soon|now))?|(?:it is |it's |this is )?(?:very )?urgent(?: please)?|(?:i am |i'm |we are |we're )?still waiting(?: for (?:a |your )?(?:reply|response|call))?|(?:my |our |the )?(?:client|customer)s? (?:is |are )?(?:still )?waiting(?: for (?:me|us))?)$/u,
 /^(?:(?:but |and )?(?:i am|i'm|we are|we're) (?:with|at|to|visiting|helping|serving) (?:my |our |a |the )?(?:customer|client)s?(?:'s)?(?: (?:site|place|office))?(?: (?:so|that is why|that's why|that is the reason(?: why| that)?|and|because))? )?(?:i|we) (?:don't|do not|dont) have (?:much|a lot of|enough) time(?: to wait)?$/u,
 /^(?:很急|着急|比较急|急用|时间很紧|(?:请|麻烦)?(?:尽快|赶紧|快点)(?:回复|处理|联系我|帮忙|回我)(?:一下|我|啊)?|(?:我|我们)?(?:还在等|还在等回复|等着呢|没多少时间了)|客户还?在等(?:我|着)?|(?:我|我们)(?:正在|在)客户现场(?:很急|时间很紧)?)$/u,
 /^(?:(?:es |es muy )?urgente|sigo esperando|por favor (?:respondan|contesten|ayúdeme)|(?:mi |el )?cliente (?:sigue |está )?esperando|no tengo mucho tiempo)$/u,
 /^(?:c'est (?:très )?urgent|urgent|j'attends (?:toujours|encore)|(?:mon |le )?client attend|je n'ai pas beaucoup de temps|répondez vite s'il vous plaît)$/u,
 /^(?:(?:é |é muito )?urgente|ainda estou (?:esperando|aguardando)|(?:meu |o )?cliente está esperando|não tenho muito tempo|por favor responda)$/u,
 /^(?:الأمر عاجل|عاجل(?: جدا| جداً)?|ما زلت أنتظر|العميل ينتظر(?:ني)?|ليس لدي وقت كثير|أرجو الرد بسرعة|الرجاء الرد بسرعة)$/u,
 /^(?:খুব জরুরি|জরুরি|(?:আমি )?(?:এখনও|এখনো) অপেক্ষা করছি|দয়া করে দ্রুত উত্তর দিন|কাস্টমার অপেক্ষা করছে|আমার হাতে সময় কম|আমার বেশি সময় নেই)$/u,
 /^(?:अत्यन्त जरुरी छ|धेरै जरुरी छ|जरुरी छ|(?:म )?अझै पर्खिरहेको छु|ग्राहक पर्खिरहनुभएको छ|मसँग धेरै समय छैन|कृपया छिटो जवाफ दिनुहोस्)$/u,
 /^(?:sangat mendesak|(?:saya )?masih menunggu|pelanggan (?:saya )?(?:masih |sedang )?menunggu|saya tak ada banyak masa|tolong balas segera|mohon segera dibalas|saya tidak punya banyak waktu|tolong segera balas)$/u,
 /^(?:rất gấp|gấp lắm|tôi vẫn đang (?:chờ|đợi)|khách (?:hàng )?(?:của tôi )?đang đợi|tôi không có nhiều thời gian|vui lòng trả lời sớm)$/u
];

const symptom=[
 /^(?:(?:but|and|after restarting|after rebooting) )?(?:(?:my |the |our )?(?:device|camera|recorder|dvr|nvr|xvr|app|it) (?:is )?)?(?:still )?(?:offline|not working|not connecting|not recording|won't connect|doesn't work|isn't working|is not working|no (?:video|image|signal|picture)|(?:i |we )?(?:can't|cannot|can not|unable to) (?:connect|log ?in|sign in|record|see the video|view the camera)|showing an error)$/u,
 /^(?:(?:i |we )?(?:need (?:to )?|want to |please )?(?:reset|change|recover|forgot|forgotten) (?:my |the |a )?(?:(?:dvr|nvr|camera|device|recorder) )?password|(?:i |we )?need a new password|(?:the |this is the )?(?:same error|same issue|same problem)|(?:these are |here are |this is )?(?:the |my )?(?:(?:device |camera )?model (?:number |no )?and (?:the )?error code|error message|screenshot|error code|device|camera)|(?:error|error code) [a-z]?[0-9]{1,5})$/u,
 /^(?:(?:重启后|重启了)?(?:我的|这台)?(?:监控|设备|摄像头|摄像机|录像机|硬盘录像机|画面|手机)?(?:还|还是|仍然|仍|一直|依然)?(?:不行|离线(?:了)?|连不上(?:网)?|无法连接|连接失败|登不上|无法登录|没有画面|没画面|黑屏|不能录像|不录像|无法预览|看不了|无法绑定|无法添加|报错|提示密码错误)|(?:这是|这个是)?(?:我的|设备的)?(?:设备型号|设备|摄像机|摄像头|错误代码|报错截图|故障截图|截图)|忘记密码了?|需要重置密码)$/u,
 /^(?:(?:mi |la |el )?(?:cámara |equipo |dispositivo |dvr |nvr )?(?:sigue sin (?:conectarse|funcionar|grabar)|no (?:se conecta|funciona|graba)|está sin conexión|no hay imagen)|no puedo (?:conectarme|iniciar sesión)|necesito (?:generar una nueva|restablecer mi) contraseña|est[ae] es mi (?:equipo|cámara)|es el mismo error)$/u,
 /^(?:(?:(?:ma |la )?caméra |l'appareil )?(?:est toujours hors ligne|ne se connecte (?:toujours )?pas|ne fonctionne (?:toujours )?pas|n'enregistre pas)|je n'arrive pas à me connecter|toujours pas d'image|voici (?:mon appareil|la capture d'écran)|toujours la même erreur)$/u,
 /^(?:(?:a (?:minha )?câmera |o aparelho )?(?:continua (?:offline|sem funcionar)|não (?:conecta|funciona|grava)|está offline)|não consigo (?:conectar|entrar)|sem imagem|este é meu equipamento|o mesmo erro)$/u,
 /^(?:(?:الكاميرا|الجهاز) (?:لا (?:تعمل|يعمل|تتصل|يتصل|تسجل|يسجل)|(?:ما زالت |لا تزال |ما زال |لا يزال )?غير (?:متصلة|متصل))|لا أستطيع (?:تسجيل الدخول|الاتصال)|لا توجد صورة|هذه صورة الجهاز|نفس المشكلة)$/u,
 /^(?:(?:আমার )?(?:ক্যামেরা|ডিভাইস|ক্যামেরাটি|ক্যামেরাটা) (?:এখনো |এখনও )?(?:অফলাইনে? আছে|অফলাইন|কানেক্ট হচ্ছে না|কাজ করছে না|চলছে না|রেকর্ড হচ্ছে না)|(?:আমি )?লগইন করতে পারছি না|ছবি আসছে না|এটা আমার ডিভাইস|একই সমস্যা)$/u,
 /^(?:(?:मेरो )?(?:क्यामेरा|डिभाइस) (?:अझै )?(?:अफलाइन छ|जोडिएको छैन|जोडिँदैन|चल्दैन|चलेको छैन|काम गरिरहेको छैन)|लगइन गर्न सक्दिन|तस्बिर आउँदैन|यो मेरो उपकरण हो|उही समस्या छ)$/u,
 /^(?:(?:kamera|peranti|perangkat|dvr|nvr)(?: saya| ini)? (?:masih )?(?:offline|luar talian|tidak dalam talian|tidak tersambung|tidak terhubung|tidak dapat disambungkan|tidak berfungsi|tidak merekam|tak boleh sambung|tidak bisa terhubung|tak berfungsi)|saya (?:tidak boleh log masuk|tidak bisa masuk|tak boleh login|tidak bisa login)|tiada gambar|tidak ada gambar|ini (?:kamera|peranti|perangkat) saya|masalah yang sama)$/u,
 /^(?:(?:camera|thiết bị|đầu ghi)(?: của tôi)? (?:vẫn )?(?:ngoại tuyến|không kết nối được|không hoạt động|không ghi hình)|tôi không đăng nhập được|không có hình ảnh|đây là thiết bị của tôi|vẫn lỗi đó)$/u
];
// A bare digit, phone number or password is never a product identifier.
const model=/^(?:(?:model(?: number| no)?|modelo|modèle|型号|设备型号|الموديل|طراز الجهاز|মডেল|मोडेल|mẫu|mã thiết bị) *(?:is |是)? *)?(?:jvs[- ]?(?:[a-z]{0,5})|(?:ipc|nvr|dvr|xvr)[- ]?[a-z]{0,3}|[ngdkv])\d{1,5}(?:[a-z]{1,4})?(?:-[a-z0-9]{1,10}){0,4}(?: (?:pro|plus|max))?$/u;
function detail(text){
 if(typeof text!=='string'||text.length>260||/[\r\n]/u.test(text))return '';
 const t=text.normalize('NFKC').toLowerCase().trim().replace(/[‘’]/gu,"'").replace(/^[👇👆📷👉\uFE0F ]+/u,'').replace(/[.?!。！？，।؟۔]+$/gu,'').replace(/[,，:：،]+/gu,' ').replace(/\s+/gu,' ').trim();
 if(!t)return '';
 if(urgency.some(re=>re.test(t)))return 'support_urgency';
 if(symptom.some(re=>re.test(t)))return 'symptom';
 if(model.test(t))return 'model_detail';
 return '';
}
function supportDetail(body,attachment){
 if(!attachment)return detail(body);
 let media;try{media=typeof attachment==='string'?JSON.parse(attachment):attachment;}catch{return '';}
 if(mediaKind(media)!=='image'||media.vision?.category&&!['technical_issue','unknown'].includes(media.vision.category))return '';
 // Neither an image filename nor a vision description is customer text.
 // An explicit caption can cancel even when a separate body looks safe.
 const caption=captionText('',media).trim(),message=String(body||'').trim();
 if(caption&&!detail(caption)||message&&!detail(message))return '';
 return 'support_photo';
}
module.exports={supportDetail};
