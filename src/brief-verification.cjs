'use strict';
const {routeIntent,language}=require('./intent-menu.cjs');
const {supportFollowup}=require('./support-followup.cjs');
// Synthetic holdouts. Never included in the reference bank, learning cache
// or the denominator of customer validation metrics.
const scenarios={
 en:['We do not want to be limited to individual purchases. We want to become a distributor. Please explain your technical support policy.','I am already a distributor. My camera is not working. I need technical support.','Where is your nearest showroom?','I am still waiting for the technician to reply.'],
 zh:['我们不想只做零散采购，希望成为贵司经销商。请介绍技术支持政策。','我已经是经销商了，摄像机坏了，需要技术支持。','你们的展厅在哪里？','我还在等技术人员回复。'],
 es:['No queremos limitarnos a compras individuales. Queremos ser distribuidores oficiales. ¿Qué política de soporte técnico ofrecen?','Ya soy distribuidor. Mi cámara no funciona y necesito soporte técnico.','¿Dónde está la tienda más cercana?','Sigo esperando la respuesta del técnico.'],
 fr:['Nous ne voulons pas nous limiter à des achats ponctuels. Nous souhaitons devenir distributeur agréé. Quelle est votre politique d’assistance technique ?','Je suis déjà distributeur. Ma caméra ne fonctionne plus. J’ai besoin d’assistance technique.','Où se trouve votre showroom ?',"J’attends toujours une réponse du technicien."],
 pt:['Não queremos apenas comprar unidades. Queremos ser distribuidores oficiais. Qual é a política de suporte técnico?','Já sou distribuidor. Minha câmera não funciona e preciso de suporte técnico.','Onde fica a loja mais próxima?','Ainda aguardo a resposta do técnico.'],
 ms:['Kami tidak mahu sekadar membeli produk. Kami ingin menjadi pengedar rasmi. Apakah dasar sokongan teknikal anda?','Saya sudah menjadi pengedar. Kamera saya tidak berfungsi. Saya perlukan sokongan teknikal.','Di mana bilik pameran terdekat?','Saya masih menunggu balasan daripada juruteknik.'],
 id:['Kami tidak ingin hanya membeli produk. Kami ingin menjadi distributor resmi. Bagaimana kebijakan dukungan teknis Anda?','Saya sudah menjadi distributor. Kamera saya tidak berfungsi. Saya perlu dukungan teknis.','Di mana ruang pamer terdekat?','Saya masih menunggu jawaban dari teknisi.'],
 vi:['Chúng tôi không chỉ muốn mua hàng. Chúng tôi muốn trở thành đại lý chính thức. Chính sách hỗ trợ kỹ thuật là gì?','Tôi đã trở thành đại lý. Camera của tôi không hoạt động. Tôi cần hỗ trợ kỹ thuật.','Phòng trưng bày gần nhất ở đâu?','Tôi vẫn đang chờ phản hồi từ kỹ thuật viên.'],
 bn:['আমরা শুধু পণ্য কিনতে চাই না। আমরা পরিবেশক হতে চাই। প্রযুক্তিগত সহায়তা নীতি কী?','আমি ইতিমধ্যে ডিলার। আমার ক্যামেরা কাজ করছে না। টেকনিক্যাল সাপোর্ট দরকার।','আপনাদের শোরুম কোথায়?','আমি এখনও সাপোর্ট টিমের উত্তরের অপেক্ষায় আছি।'],
 ne:['हामी सामान मात्र किन्न चाहँदैनौँ। हामी डिलर बन्न चाहन्छौँ। प्राविधिक सहायता नीति के छ?','म पहिले नै डिलर हुँ। मेरो क्यामेरा चलेको छैन। मलाई प्राविधिक सहायता चाहिन्छ।','नजिकको शोरुम कहाँ छ?','म अझै प्राविधिकको जवाफ पर्खिरहेको छु।'],
 ar:['لا أريد الاكتفاء بشراء المنتجات. أريد أن أصبح موزعًا رسميًا. ما هي سياسة الدعم الفني لديكم؟','أنا موزع بالفعل. كاميرتي لا تعمل وأحتاج إلى الدعم الفني.','أين أقرب معرض؟','ما زلت أنتظر رد الفني.']
};
const intro='Our business supplies video systems to installers and retail stores. ';
const scope='Product documentation, training, product selection and logistics are important. ';
const longBrief=intro.repeat(25)+'We do not want to be limited to one-off purchases. We are interested in becoming an official national distributor. Please provide distributor pricing, recruitment requirements, warranty and technical support arrangements. '+scope.repeat(23);
function verifyBriefs(matcher,clock){
 const rows=[];
 function check(text,expected,lang){
  const turn=routeIntent(matcher,text,{first:true,clock,account:'simulation'});
  const actual=turn?.match?.intent||'',attachment=!!turn?.plan?.mediaId;
  const detected=language(text,'');
  rows.push({text,expected,actual,attachment,lang,detected,passed:actual===expected&&detected===lang&&
   !!turn?.plan?.reply&&(!attachment||['Distributor','Purchase','OEM/ODM'].includes(expected))});
 }
 for(const [lang,[apply,fault,store,waiting]] of Object.entries(scenarios)){
  check(apply,'Distributor',lang);check(fault,'Support',lang);check(store,'Local distributor inquiry',lang);
  const result=supportFollowup(waiting,{intent:'Support',previousLanguage:lang});
  rows.push({text:waiting,lang,expected:'Support',actual:result?'Support':'',detected:result?.language,attachment:false,passed:!!result?.reply&&result.language===lang});
 }
 check(longBrief,'Distributor','en');
 check('I do not want to become a dealer. I need technical support for a broken camera.','Support','en');
 check('We need 300 cameras. Please provide a bulk order quote and your technical support policy.','Purchase','en');
 check('We want private label cameras with our own brand. Please explain your technical support policy.','OEM/ODM','en');
 check('Showroom kothay?','Local distributor inquiry','bn');
 check('Najikko dealer kaha chha?','Local distributor inquiry','ne');
 return {available:true,rows};
}
module.exports={verifyBriefs};
