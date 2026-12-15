'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {specialRequest}=require('../src/special-requests.cjs');
const {compileRules,validateRules}=require('../src/rules.cjs'),{routeIntent}=require('../src/intent-menu.cjs'),{createReception}=require('../src/whatsapp.cjs');
test('verified business details and uncertain special requests are distinguished',()=>{
 for(const t of ['Email ID','mail id','Share your email ID','email pls'])assert.equal(specialRequest(t)?.reply,'info@jovision.com',t);
 for(const t of ['Where are you located?','Company address','你们公司在哪里','Où êtes-vous','Dónde está su empresa','Công ty bạn ở đâu'])assert.equal(specialRequest(t)?.kind,'location',t);
 assert.equal(specialRequest('Where are you located?').reply,undefined);
 assert.equal(specialRequest('Where are you located in Kenya?').place,'Kenya');
 assert.equal(specialRequest('Where is your headquarters?').kind,'headquarters');
 assert.match(specialRequest('Where is your headquarters?').reply,/Jinan/);
 assert.equal(specialRequest('总部地址').kind,'headquarters');
 assert.equal(specialRequest('Where is your factory?').kind,'special_followup');assert.match(specialRequest('frais de livraison').reply,/vérifier/);
 assert.equal(specialRequest('Your website?').reply,'https://www.jovisionsecurity.com');
 assert.match(specialRequest('technical support phone').reply,/136 9860 6826/);
 for(const t of ['What is your MOQ?','Can you ship to Ghana?','What is the delivery time?','How much is the sample cost?','Payment terms','多久发货']){
  const result=specialRequest(t,'en');assert.equal(result?.kind,'special_followup',t);assert.equal(result.handoff,true,t);assert.match(result.reply,/check the details/);
 }
 for(const t of ['my email is abc@example.com','I want to buy cameras','Solar CCTV 20 pcs','What is the price?','Price list','Malaysia','camera not working','my address is Nairobi','I have stock','What does it cost to be one of your distributors?','代理费用是多少','What is the OEM MOQ?'])assert.equal(specialRequest(t),null,t);
});
test('known FAQ preserves active purchase; company-location questions use customer location and hand off',async()=>{
 const clock=1800000000000,phone='123456789',calls=[],rules=validateRules([{id:'purchase',intent:'Purchase',priority:10,mode:'contains',keywords:['buy','price'],reply:'Thanks',steps:[{field:'Product',type:'text',question:'Which product?'},{field:'Quantity',type:'number',question:'How many?'}],completion:'Thank you',handoff:true}]);
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async(p,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 const push=async(id,text)=>{s.enqueue([{id,from:phone,name:'Customer',text,timestamp:clock}]);for(let i=0;i<80&&!s.idle();i++)await new Promise(r=>setImmediate(r));};
 try{
  await push('a','buy');await push('b','NVR');await push('c','Your email?');
  assert.equal(calls[2],'info@jovision.com');assert.equal(s.contactRow(phone).paused,0);
  await push('d','Where are you located?');
  assert.match(calls[3],/country and city/i);assert.equal(s.contactRow(phone).intent,'Purchase');assert.equal(s.contactRow(phone).paused,1);
  assert.match(s.contactRow(phone).fields,/NVR/);assert.match(s.contactRow(phone).fields,/Customer location request/);
  await push('e','What are your payment terms?');assert.equal(calls.length,4);
 }finally{s.close();}
 const m=compileRules(rules),opts={clock,account:'12345',first:true};
 const active=routeIntent(m,'buy',opts).plan.state,faq=routeIntent(m,'Your email?',{...opts,state:active});
 assert.deepEqual(faq.plan.state,active);assert.equal(faq.plan.sideReply,true);assert.equal(faq.plan.handoff,false);
});

test('local distributor enquiries collect the customer location and hand off; partner applications use the configured partner flow',()=>{
 const m=compileRules(validateRules([{id:'d',intent:'Distributor',priority:10,mode:'contains',keywords:['distributor','dealer'],reply:'What products are you interested in?'}])),opts={clock:1800000000000,account:'12345',first:true};
 const direct=routeIntent(m,'Do you have a local distributor in Kenya?',opts);assert.equal(direct.reason.kind,'local_dealer');assert.equal(direct.plan.handoff,true);assert.equal(direct.plan.fields[0].value,'Kenya');assert.match(direct.plan.reply,/check for a suitable distributor/);
 const ask=routeIntent(m,'Do you have a local distributor?',opts);assert.match(ask.plan.reply,/country and city/);assert.equal(ask.plan.handoff,true);assert.equal(ask.plan.state,null);
 const explicitQuestion=routeIntent(m,'Do you have a distributor in Kenya?',opts);assert.equal(explicitQuestion.plan.handoff,true);assert.deepEqual(explicitQuestion.plan.fields,[{field:'Requested dealer location',value:'Kenya'}]);
 const countryFirst=routeIntent(m,"I'm in Kenya, do you have a distributor?",opts);assert.equal(countryFirst.plan.handoff,true);assert.deepEqual(countryFirst.plan.fields,[{field:'Requested dealer location',value:'Kenya'}]);
 const zhLocal=routeIntent(m,'请问你们在肯尼亚有代理商吗？',opts);assert.equal(zhLocal.plan.handoff,true);assert.deepEqual(zhLocal.plan.fields,[{field:'Requested dealer location',value:'肯尼亚'}]);
 const zhUnknown=routeIntent(m,'有代理商吗？',opts);assert.match(zhUnknown.plan.reply,/国家和城市/);
 const known=routeIntent(m,'Do you have a local distributor?',{...opts,phoneCountry:'Kenya'});assert.match(known.plan.reply,/check for a suitable distributor/);assert.equal(known.plan.handoff,true);assert.equal(known.plan.state,null);assert.equal(known.plan.fields.at(-1).value,'Kenya');
 const companyLocation=routeIntent(m,'Where are you located?',{...opts,phoneCountry:'Kenya',phoneCountryCode:'KE'});assert.equal(companyLocation.reason.kind,'local_dealer');assert.equal(companyLocation.plan.handoff,true);assert.equal(companyLocation.plan.state,null);assert.equal(companyLocation.plan.fields.at(-1).value,'Kenya');
 const companyLocationZh=routeIntent(m,'你们公司在哪里？',{...opts,previousLanguage:'zh',phoneCountry:'Kenya',phoneCountryCode:'KE'});assert.match(companyLocationZh.plan.reply,/代理商/);assert.equal(companyLocationZh.plan.handoff,true);
 const explicit=routeIntent(m,'Where are you located in Kenya?',opts);assert.equal(explicit.plan.handoff,true);assert.deepEqual(explicit.plan.fields,[{field:'Requested dealer location',value:'Kenya'}]);
 const hq=routeIntent(m,'Where is your headquarters?',opts);assert.equal(hq.reason.kind,'headquarters');assert.match(hq.plan.reply,/Jinan/);
 const afterAttachment=routeIntent(m,'Where are you located?',{...opts,state:{postAttachment:true,account:'12345',intent:'Purchase',lang:'en',expires:opts.clock+60000},phoneCountry:'Kenya',phoneCountryCode:'KE'});
 assert.match(afterAttachment.plan.reply,/check for a suitable distributor/);assert.equal(afterAttachment.plan.handoff,true);assert.equal(afterAttachment.plan.mediaId,'');assert.equal(afterAttachment.plan.fields.at(-1).value,'Kenya');
 const expiredAttachment=routeIntent(m,'Where are you located?',{...opts,state:{postAttachment:true,account:'12345',intent:'Purchase',lang:'en',expires:opts.clock-1},phoneCountry:'Kenya',phoneCountryCode:'KE'});
 assert.equal(expiredAttachment.plan.reply,'');assert.equal(expiredAttachment.plan.handoff,true);assert.equal(expiredAttachment.plan.dealerLocation,undefined);
 // Existing pre-update location collection states remain readable.
 const legacy={localDealer:true,account:opts.account,lang:'en',phoneCountry:'Kenya',expires:opts.clock+60000};
 const answer=routeIntent(m,'Nairobi',{...opts,state:legacy});assert.equal(answer.plan.handoff,true);assert.deepEqual(answer.plan.fields,[{field:'Requested dealer location',value:'Nairobi'},{field:'Phone country (unconfirmed)',value:'Kenya'}]);
 assert.equal(routeIntent(m,'I want to become a local distributor',opts).rule.id,'d');
 const partner=compileRules(validateRules([{id:'partner',intent:'Distributor',priority:10,mode:'contains',keywords:['distributor','dealer'],reply:'Thanks',steps:[{field:'Distribution request',type:'text',question:'What products or distribution cooperation are you interested in?'}],completion:'Our team will follow up.',handoff:true}]));
 const fee=routeIntent(partner,'What does it cost to be one of your distributors?',opts);assert.equal(fee.rule.id,'partner');assert.match(fee.plan.reply,/What products or distribution cooperation/);assert.equal(fee.plan.handoff,false);
 const feeAnswer=routeIntent(partner,'Solar CCTV distribution',{...opts,state:fee.plan.state});assert.equal(feeAnswer.plan.handoff,true);assert.equal(feeAnswer.plan.fields[0].value,'Solar CCTV distribution');
 const chineseFee=routeIntent(partner,'代理费用是多少',opts);assert.equal(chineseFee.rule.id,'partner');assert.match(chineseFee.plan.reply,/What products or distribution cooperation/);
 const cn=routeIntent(m,'有当地代理商吗？',opts);assert.equal(cn.reason.kind,'local_dealer');assert.match(cn.plan.reply,/国家和城市/);
});

test('known overseas dealer enquiry is immediately assigned to a human even if reply delivery fails',async()=>{
 const clock=1800000000000,phone='254712345678',calls=[];
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',enabled:true,phone:'12345',nativeReady:()=>true,nativeSend:async(p,text)=>{calls.push(text);return {ok:false,error:'offline'};}}),getRules:()=>[]});
 const push=async(id,text)=>{s.enqueue([{id,from:phone,name:'Customer',text,timestamp:clock}]);for(let i=0;i<80&&!s.idle();i++)await new Promise(r=>setImmediate(r));};
 try{await push('dealer','Do you have a local distributor?');assert.equal(calls.length,1);assert.equal(s.contactRow(phone).paused,1);assert.match(s.contactRow(phone).fields,/Kenya/);assert.equal(s.contactRow(phone).intent,'Local distributor inquiry');await push('next','Nairobi');assert.equal(calls.length,1);}finally{s.close();}
});

test('combined verified contact channels preserve purchase state and complete a post-attachment follow-up',()=>{
 const rules=validateRules([{id:'purchase',intent:'Purchase',priority:10,mode:'contains',keywords:['buy'],reply:'Thanks',steps:[{field:'Product',type:'text',question:'Which product?'},{field:'Quantity',type:'number',question:'How many?'}],completion:'Thank you',handoff:true}]);
 const m=compileRules(rules),opts={clock:1800000000000,account:'12345',first:true},state=routeIntent(m,'buy',opts).plan.state;
 for(const text of ['Can you share your email and website?','Your website link and email address please','请提供贵公司的邮箱和官网']){
  const r=routeIntent(m,text,{...opts,state});assert.equal(r.reason.kind,'contact_details',text);assert.match(r.plan.reply,/info@jovision\.com/);assert.match(r.plan.reply,/www\.jovisionsecurity\.com/);assert.deepEqual(r.plan.state,state);assert.equal(r.plan.handoff,false);assert.equal(r.plan.mediaId,'');
 }
 for(const text of ['Please share your website link','What is your website address?'])assert.equal(specialRequest(text)?.reply,'https://www.jovisionsecurity.com',text);
 for(const text of ['My email and website','I sell email and website services','Buy 20 cameras and website','my email is me@example.com'])assert.equal(specialRequest(text),null,text);
 const after=routeIntent(m,'Email and website?',{...opts,state:{postAttachment:true,account:opts.account,intent:'Purchase',lang:'en',expires:opts.clock+60000}});
 assert.match(after.plan.reply,/info@jovision\.com/);assert.equal(after.plan.handoff,true);assert.equal(after.plan.mediaId,'');assert.equal(after.plan.state,null);
});

test('multilingual special FAQs identify their language without an existing customer language',()=>{
 const cases=[
 ['ms','Alamat emel dan laman web rasmi','Di mana ibu pejabat anda?','Nombor sokongan teknikal','Berapakah kos penghantaran?','Laman web'],
 ['id','Alamat email dan situs web resmi','Di mana kantor pusat perusahaan?','Nomor dukungan teknis','Apa metode pembayaran?','Situs web'],
 ['vi','Địa chỉ email và trang web chính thức','Trụ sở chính của công ty ở đâu?','Số điện thoại hỗ trợ kỹ thuật','Phí vận chuyển là bao nhiêu?','Trang web'],
 ['es','¿Puede enviarme su correo electrónico y su sitio web?','¿Dónde está su sede central?','Teléfono de soporte técnico','¿Cuánto cuesta el envío?','Sitio web'],
 ['fr','Votre courriel et votre site web','Où se trouve votre siège social ?','Numéro de support technique','Quels sont les frais de livraison ?','Site web'],
 ['pt','Seu e-mail e seu site oficial','Onde fica sua sede?','Telefone do suporte técnico','Qual é o prazo de entrega?','Site'],
 ['ar','البريد الإلكتروني والموقع الإلكتروني','أين يقع مقر الشركة الرئيسي؟','رقم الدعم الفني','ما هي تكلفة الشحن؟','الموقع الإلكتروني'],
 ['bn','আপনার ইমেইল ও ওয়েবসাইট','আপনাদের প্রধান কার্যালয় কোথায়?','টেকনিক্যাল সাপোর্ট নম্বর','ডেলিভারি খরচ কত?','ওয়েবসাইট'],
 ['ne','तपाईंको इमेल र वेबसाइट','तपाईंको मुख्यालय कहाँ छ?','प्राविधिक सहायता फोन नम्बर','ढुवानी खर्च कति?','वेबसाइट']
 ];
 for(const [lang,both,hq,support,shipping,label] of cases){
  const contact=specialRequest(both);assert.equal(contact?.kind,'contact_details',both);assert.equal(contact.lang,lang,both);assert.ok(contact.reply.includes(label+': '));assert.ok(contact.reply.includes('https://www.jovisionsecurity.com'));
  for(const [message,kind] of [[hq,'headquarters'],[support,'support_contact'],[shipping,'special_followup']]){
   const r=specialRequest(message);assert.equal(r?.kind,kind,message);assert.equal(r.lang,lang,message);assert.ok(r.reply);
  }
  assert.equal(specialRequest(shipping).handoff,true);
 }
 for(const [lang,message,place] of [['fr','Avez-vous un distributeur au Sénégal ?','Sénégal'],['es','¿Tienen un distribuidor en México?','México'],['pt','Tem distribuidor no Brasil?','Brasil'],['ms','Ada pengedar di Malaysia?','Malaysia'],['id','Ada agen di Indonesia?','Indonesia'],['vi','Có đại lý ở Việt Nam?','Việt Nam'],['ar','هل لديكم موزع في مصر؟','مصر']]){
  const r=specialRequest(message,lang);assert.equal(r?.kind,'local_dealer',message);assert.equal(r.place,place,message);assert.equal(r.lang,lang,message);
 }
 for(const text of ['Je veux devenir distributeur au Sénégal','Quiero ser distribuidor en México','Saya ingin menjadi agen di Indonesia','My email and website','20 pcs solar cameras','Mon email est moi@example.com'])assert.notEqual(specialRequest(text)?.kind,'local_dealer',text);
 const m=compileRules(validateRules([{id:'purchase',intent:'Purchase',priority:10,mode:'contains',keywords:['buy'],reply:'Thanks',steps:[{field:'Product',type:'text',question:'Which product?'},{field:'Quantity',type:'number',question:'How many?'}],completion:'Thank you',handoff:true}]));
 const opts={clock:1800000000000,account:'12345',first:true},state=routeIntent(m,'buy',opts).plan.state;
 for(const [lang,both,,,,label] of cases){
  const r=routeIntent(m,both,{...opts,state});assert.deepEqual(r.plan.state,state,both);assert.equal(r.plan.handoff,false);assert.ok(r.plan.reply.includes(label+': '),both);
  const after=routeIntent(m,both,{...opts,state:{postAttachment:true,account:opts.account,intent:'Purchase',lang:'en',expires:opts.clock+60000}});
  assert.equal(after.plan.handoff,true);assert.equal(after.plan.mediaId,'');assert.ok(after.plan.reply.includes(label+': '),both);
 }
});

test('multilingual local office and dealer lookups preserve explicit places without capturing partner applications',()=>{
 const cases=[['fr','Où se trouve votre bureau au Sénégal ?','Sénégal'],['es','¿Dónde está su oficina en México?','México'],['pt','Onde fica sua empresa no Brasil?','Brasil'],['ms','Alamat pejabat anda di Malaysia?','Malaysia'],['id','Alamat kantor anda di Indonesia?','Indonesia'],['vi','Địa chỉ văn phòng của bạn ở Việt Nam?','Việt Nam'],['ar','أين يقع مكتبكم في مصر؟','مصر']];
 for(const [lang,message,place] of cases){const r=specialRequest(message);assert.equal(r?.kind,'location',message);assert.equal(r.lang,lang,message);assert.equal(r.place,place,message);}
 for(const [lang,message,place] of [['bn','বাংলাদেশে আপনাদের পরিবেশক আছে?','বাংলাদেশে'],['ne','नेपालमा तपाईंको वितरक छ?','नेपालमा'],['bn','আমার দেশে পরিবেশক আছে?',''],['ne','मेरो देशमा वितरक छ?','']]){const r=specialRequest(message);assert.equal(r?.kind,'local_dealer',message);assert.equal(r.lang,lang,message);assert.equal(r.place,place,message);}
 for(const message of ['Comment devenir distributeur au Sénégal ?','¿Cómo puedo ser distribuidor en México?','كيف أصبح موزع في مصر؟','Bagaimana cara menjadi agen di Indonesia?','Làm sao để trở thành đại lý ở Việt Nam?','Como posso me tornar distribuidor no Brasil?','কিভাবে স্থানীয় পরিবেশক হতে পারি?','कसरी स्थानीय वितरक बन्न सकिन्छ?'])assert.equal(specialRequest(message),null,message);
 const m=compileRules(validateRules([{id:'d',intent:'Distributor',priority:10,mode:'contains',keywords:['distributor'],reply:'What products are you interested in?'}])),opts={clock:1800000000000,account:'12345',first:true};
 for(const [lang,message,place] of cases){
  const r=routeIntent(m,message,opts);assert.equal(r.plan.handoff,true,message);assert.equal(r.plan.state,null);assert.equal(r.plan.fields[0].value,place);assert.equal(r.plan.mediaId,'');
 }
});

test('technical parameter questions across eleven languages never steal explicit purchase or datasheet requests',()=>{
 const examples=[['en','What is the night vision range?'],['zh','这款摄像头支持ONVIF吗？'],['ms','Berapa jarak penglihatan malam?'],['id','Berapa kapasitas baterai?'],['vi','Độ phân giải bao nhiêu?'],['es','¿Cuál es la resolución?'],['fr','Quelle est la résolution ?'],['pt','Qual é a resolução?'],['ar','هل يدعم ONVIF؟'],['bn','রেজোলিউশন কত?'],['ne','ब्याट्री क्षमता कति?']];
 for(const [lang,message] of examples){const r=specialRequest(message);assert.equal(r?.kind,'technical_parameters',message);assert.equal(r.lang,lang,message);assert.equal(r.handoff,true);assert.ok(r.reply);}
 for(const message of ['Need 20 4G cameras with 5MP resolution','需要20台4G摄像头，分辨率500万','Buy 20 4G cameras, does it support PoE?','Quiero comprar 20 cámaras, ¿qué resolución tienen?','20 pcs 5 MP cameras?','4G solar CCTV','Please send the datasheet','I need 4G cameras','No need for a technical datasheet'])assert.equal(specialRequest(message),null,message);
 const m=compileRules(validateRules([{id:'purchase',intent:'Purchase',priority:10,mode:'contains',keywords:['buy'],reply:'Thanks',steps:[{field:'Product',type:'text',question:'Which product?'},{field:'Quantity',type:'number',question:'How many?'}],completion:'Thank you',handoff:true}]));
 const opts={clock:1800000000000,account:'12345',first:true};
 const purchase=routeIntent(m,'Buy 20 4G cameras, does it support PoE?',opts);assert.equal(purchase.rule.id,'purchase');
 const state={postAttachment:true,account:opts.account,intent:'Purchase',lang:'en',expires:opts.clock+60000};
 for(const [lang,message] of examples){const r=routeIntent(m,message,{...opts,state});assert.equal(r.plan.reply,specialRequest(message,lang).reply);assert.equal(r.plan.handoff,true);assert.equal(r.plan.mediaId,'');}
});
