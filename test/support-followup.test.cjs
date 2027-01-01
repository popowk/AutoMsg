'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {supportFollowup}=require('../src/support-followup.cjs');
const paused={intent:'Support',paused:true};
test('local support follow-up suggestions cover all supported languages',()=>{
 for(const [locale,message] of Object.entries({en:"He is not answering me!",zh:'技术支持还没回复我。',es:'Todavía no me ha respondido',fr:'Il ne me répond pas',pt:'Ele ainda não me respondeu',ar:'الدعم الفني لا يرد علي؟',bn:'তিনি আমাকে উত্তর দিচ্ছেন না।',ne:'उहाँले मलाई अझै जवाफ दिनुभएको छैन',ms:'Dia masih belum balas mesej saya',id:'Dia belum membalas pesan saya',vi:'Anh ấy chưa trả lời tôi'})){
  const result=supportFollowup(message,paused);
  assert.equal(result?.language,locale,message);assert.ok(result.reply.length>25);
 }
});
test('support draft does not override other intents or new requests',()=>{
 for(const message of ['Can you send an admin password?', 'He is not answering me. I need 50 cameras.', 'He is not answering me\nCan you quote?', 'Dia balas mesej saya', 'OK'])assert.equal(supportFollowup(message,paused),null,message);
 for(const context of [{...paused,intent:'Purchase'},{...paused,attachment:'{}'}])assert.equal(supportFollowup('He is not answering me',context),null);
});

test('simulation previews this one exception and leaves all other manual messages alone',()=>{
 const {simulate}=require('../src/reception-tools.cjs');
 const rules=[{id:'support',intent:'Support',mode:'contains',priority:1,receptionMode:'quick',handoff:true,keywords:['warranty'],reply:'WhatsApp support'}];
 const [,first]=simulate(rules,['warranty','He is not answering me']);
 assert.equal(first.state,'answered');
 assert.match(first.reply,/working hours/);
 assert.equal(first.deferred,true);
 const [,prior,duplicate,related]=simulate(rules,['warranty','He is not answering me','Ils ne répondent pas','Need a new password']);
 assert.equal(prior.state,'paused');assert.equal(prior.reply,'');
 assert.equal(duplicate.language,'fr');assert.equal(duplicate.deferred,true);
 assert.equal(related.state,'paused');assert.equal(related.intent,'Support');
 const repeated=simulate(rules,['warranty','He is not answering me','He is not answering me']);
 assert.equal(repeated.slice(1).filter(x=>x.reply).length,1);
 for(const extra of ['It works now','STOP','I want a quote','Thanks','Maybe']){
  const group=simulate(rules,['warranty','He is not answering me','My camera is still offline',extra,'JVS-X123']);
  assert.ok(!group.slice(1).some(row=>row.reply||row.deferred),extra);
 }
});

test('long support reports need technician context and must not answer mixed or resolved requests',()=>{
 for(const text of ["He didn't respond to me","The technician didn't reply to me.","I contacted your technical support.\nThey have not answered yet.","I have not received a response from your technician."])assert.equal(supportFollowup(text,paused)?.language,'en',text);
 for(const text of ["My camera didn't respond to me.","I called my dealer but he didn't respond to me.","The technician didn't reply. I need a quote.","He didn't respond to me. I need 50 cameras.","The technician didn't respond, but he replied now.","The technician responded to me."])assert.equal(supportFollowup(text,paused),null,text);
});


const {followupDraft,supportFollowupPlan}=require('../src/support-followup.cjs');
const {prompts,directRequest}=require('../src/followup-copy.cjs');
const {supportFollowupReplies}=require('../src/sales-templates.js');
const cases={
 en:["He is not online yet","Offline","Still waiting","Price please","Where is your nearest shop?","I need technical support","I want to buy cameras","I want to become a distributor","I need OEM","Does this camera support PoE?"],
 zh:["技术人员一直不理我","不在线","还在等","多少钱","你们的门店在哪","我需要技术支持","我想买摄像机","我想成为经销商","我想贴牌","这款摄像机支持PoE吗？"],
 es:["El técnico no está disponible","Sin conexión","Sigo esperando","¿Cuánto cuesta?","¿Dónde está la tienda más cercana?","Necesito soporte técnico","Quiero comprar cámaras","Quiero ser distribuidor","Necesito personalización OEM","¿Esta cámara admite PoE?"],
 fr:["Le technicien n’est pas en ligne","Hors ligne","J’attends toujours","Quel est le prix ?","Où est le magasin le plus proche ?","J’ai besoin d’assistance technique","Je veux acheter des caméras","Je veux devenir distributeur","J’ai besoin de personnalisation OEM","Cette caméra prend-elle en charge le PoE ?"],
 pt:["O técnico não está disponível","Fora de linha","Ainda estou esperando","Quanto custa?","Onde fica a loja mais próxima?","Preciso de suporte técnico","Quero comprar câmeras","Quero ser distribuidor","Preciso de personalização OEM","Esta câmera suporta PoE?"],
 ar:["الفني غير متاح","غير متصل","ما زلت أنتظر","كم السعر؟","أين أقرب موزع؟","أحتاج إلى دعم فني","أريد شراء كاميرات","أريد أن أصبح موزعا","أحتاج إلى تخصيص OEM","هل تدعم هذه الكاميرا PoE؟"],
 bn:["তিনি এখনও অনলাইনে নেই","অনলাইনে নেই","এখনও অপেক্ষা করছি","দাম কত?","কাছের দোকান কোথায়?","আমার টেকনিক্যাল সাপোর্ট দরকার","আমি ক্যামেরা কিনতে চাই","আমি ডিলার হতে চাই","আমি OEM কাস্টমাইজেশন চাই","এই ক্যামেরা কি PoE সাপোর্ট করে?"],
 ne:["प्राविधिक उपलब्ध हुनुहुन्न","अनलाइन छैन","केही खबर छ?","कति पर्छ?","नजिकको पसल कहाँ छ?","मलाई प्राविधिक सहयोग चाहिन्छ","म क्यामेरा किन्न चाहन्छु","म वितरक बन्न चाहन्छु","मलाई OEM अनुकूलन चाहिन्छ","के यो क्यामेराले PoE समर्थन गर्छ?"],
 ms:["Juruteknik tak angkat telefon","Tidak dalam talian","Ada perkembangan?","Minta sebut harga","Di mana kedai terdekat?","Saya perlukan sokongan teknikal","Saya mahu beli kamera","Saya mahu menjadi pengedar","Saya perlukan penyesuaian OEM","Adakah kamera ini menyokong PoE?"],
 id:["Teknisi belum online","Belum online","Ada kabar?","Harganya berapa?","Di mana toko terdekat?","Saya membutuhkan dukungan teknis","Saya ingin membeli kamera","Saya ingin menjadi distributor","Saya memerlukan kustomisasi OEM","Apakah kamera ini mendukung PoE?"],
 vi:["Kỹ thuật viên chưa trả lời tôi","Ngoại tuyến","Có tin gì chưa?","Giá bao nhiêu?","Cửa hàng gần nhất ở đâu?","Tôi cần hỗ trợ kỹ thuật","Tôi muốn mua camera","Tôi muốn làm nhà phân phối","Tôi cần tùy chỉnh OEM","Camera này có hỗ trợ PoE không?"]
};
test('every supported locale has distinct follow-up, clarification, quote, dealer and correction wording',()=>{
 assert.deepEqual(Object.keys(cases).sort(),Object.keys(supportFollowupReplies).sort());
 assert.equal(Object.keys(cases).length,11);
 for(const [language,[report,offline,waiting,price,store,support,purchase,agency,custom,spec]] of Object.entries(cases)){
  const copy=prompts[language];
  const draft=(message,intent)=>followupDraft(null,message,{intent,previousLanguage:language});
  assert.equal(supportFollowup(report,paused)?.language,language,report);
  assert.equal(supportFollowup(report,paused)?.reply,supportFollowupReplies[language]);
  assert.equal(supportFollowup(offline,paused),null,offline);
  assert.equal(draft(offline,'Support')?.reply,copy.clarify,offline);
  assert.equal(draft(price,'Purchase')?.reply,copy.purchase,price);
  assert.equal(draft(store,'Local distributor inquiry')?.reply,copy.dealer,store);
  for(const [key,intent] of [['purchase','Purchase'],['oem','OEM/ODM'],['distributor','Distributor'],['technical','Technical parameter inquiry'],['dealer','Local distributor inquiry']]){
   assert.equal(draft(waiting,intent)?.reply,copy.waiting+' '+copy[key],waiting);
  }
  for(const [role,phrase] of Object.entries({support,purchase,distributor:agency,oem:custom,technical:spec,dealer:store})){
   assert.deepEqual(directRequest(phrase),{role,language},phrase);
   assert.ok(copy[role].length>12);
   if(language!=='en')assert.notEqual(copy[role],prompts.en[role]);
  }
 }
});
test('person-specific reports, availability questions and guards',()=>{
 for(const text of ['He is not answering me','He is not online yet','They didn’t answer me','He was not available','What are your support hours?','技术人员一直不理我','技术支持几点上班？','技术员没回复','技术人员没有回复我','What time does technical support open?','El técnico no me responde','الدعم الفني غير متصل','তিনি ফোন ধরছেন না']){
  assert.ok(supportFollowup(text,paused),text);
  assert.equal(supportFollowup(text,{intent:'Purchase'}),null);
 }
 for(const text of ['Not online','My camera is not online yet','The technician did not reply. Do not contact me.','The technician did not reply. 已解决','The device was not available','Support is online now','My camera is offline','He was not available but just called','He is offline. Please quote','技术不回我，想买设备','摄像头不在线','الكاميرا غير متصلة','Kamera tidak online','ক্যামেরা অনলাইনে নেই','El técnico ya me respondió','He was not available\nNever mind','STOP']){
  assert.equal(supportFollowup(text,paused),null,text);
 }
 for(const [message,lang] of [['No responde','es'],['Não responde','pt'],['Không phản hồi','vi'],['لا يرد','ar'],['Offline','bn'],['没反应','zh']]){
  assert.equal(supportFollowup(message,paused),null,message);
  assert.equal(followupDraft(null,message,{...paused,previousLanguage:lang})?.reply,prompts[lang].clarify);
 }
 const rule={intent:'Support',supportFollowupEnabled:false,locales:{zh:{supportFollowupReply:'本地自定义'}}};
 const matcher={quickFor:()=>rule};
 assert.equal(supportFollowupPlan(matcher,'技术人员一直不理我',paused),null);
 assert.equal(followupDraft(matcher,'技术人员一直不理我',paused).reply,'本地自定义');
 assert.equal(followupDraft(matcher,'How much for 10 units?',{intent:'Purchase'}),null);
 assert.equal(followupDraft(matcher,'Offline',{intent:'Purchase'}),null);
 assert.equal(followupDraft(matcher,'Where is your nearest shop?',{intent:'Distributor'}),null);
 assert.equal(followupDraft(matcher,'Still waiting',{intent:'Purchase',attachment:'{}'}),null);
});
