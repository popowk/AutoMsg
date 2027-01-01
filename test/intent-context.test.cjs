'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compileRules}=require('../src/rules.cjs');
const {routeIntent,routeImage,semanticMode}=require('../src/intent-menu.cjs');
const {runConversation}=require('../src/reception-tools.cjs');
const {MIN_SCORE,MIN_MARGIN,LEARNED_MIN}=require('../src/cloud-intent.cjs');
const {buyingRequest,faultReport,asksForPerson}=require('../src/intent-evidence.cjs');
const rules=['Purchase','Distributor','OEM/ODM','Support'].map((intent,i)=>({
 id:'r'+i,intent,mode:'contains',receptionMode:'quick',priority:10,keywords:[['buy'],['dealer'],['oem'],['support']][i],
 handoff:true,reply:intent,completion:intent,completionMediaId:i===0?'catalog-pdf':''
}));
const matcher=compileRules(rules);
const clock=1800000000000,opts={first:true,account:'test',clock};
const route=(text,options={},m=matcher)=>routeIntent(m,text,{...opts,...options});
const turn=(...messages)=>runConversation(matcher,messages,{clock}).at(-1);
test('pure multilingual holiday messages never trigger a lead, attachment or semantic call',()=>{
 for(const [text,words] of [['🎉 Happy New Year 2027!',/Thank you/],['新年快乐！',/谢谢/],['¡Feliz Año Nuevo!',/gracias/],['শুভ নববর্ষ',/ধন্যবাদ/],['كل عام وأنتم بخير',/شكر/],['Bonne année !',/Merci/],['Eid Mubarak',/wishes/],['Selamat tahun baru',/Terima kasih/]]){
  for(const x of [route(text),routeImage(matcher,text,opts,'product')]){
   assert.equal(x.reason.kind,'holiday_greeting',text);assert.match(x.plan.reply,words);
   assert.equal(x.plan.mediaId,'');assert.equal(x.plan.sideReply,true);assert.equal(x.plan.handoff,false);
   assert.equal(semanticMode(matcher,text,clock,x.reason,true),'');
  }
 }
 for(const text of ['Happy new year! I want to buy 6 cameras','Happy holidays. My camera is offline','New Year offer 2027','新年快乐，想代理你们的产品','Happy new year?']){
  assert.notEqual(route(text)?.reason?.kind,'holiday_greeting',text);
 }
 const custom=compileRules([{...rules[0],keywords:['happy new year'],intent:'Custom'}]);
 assert.equal(route('Happy New Year',{},custom).match.intent,'Custom');
 assert.notEqual(route('Happy new year',{advertisement:true})?.reason?.kind,'holiday_greeting');
 const state=route('Hi').plan.state;
 assert.ok(state.menu);assert.notEqual(route('Happy new year',{state})?.reason?.kind,'holiday_greeting');
 assert.equal(route('4',{state}).rule.intent,'Support');
});
test('standalone document requests keep the sales flow but identify what was requested',()=>{
 for(const text of ['Please share the product catalogue','请给我一份产品目录','ক্যাটালগ পাঠান','Por favor enviar catálogo']){
  const r=turn(text);assert.equal(r.intent,'Purchase');assert.equal(r.mediaId,'catalog-pdf');assert.equal(r.reason.recognizedIntent,'Catalog');
 }
 for(const text of ['Please send the catalogue and a price quote','Please send me the catalog. I want to buy 20 cameras.','I want to become a dealer and need a catalog','Please send the catalog and technical support']){
  assert.notEqual(turn(text).reason?.recognizedIntent,'Catalog',text);
 }
 assert.notEqual(turn('Do not send a catalog').reason?.recognizedIntent,'Catalog');
});
test('device failures need a device or a live menu with recent equipment context',()=>{
 for(const text of ['My recorder keeps restarting','My NVR will not boot','My camera does not record','The device is already bound to another user','আমার ক্যামেরা দেখতে পারছি না','我家的录像机无法回放','كاميرا لا تعمل','Kamera saya tidak bisa login']){
  const r=turn('Hello',text);assert.equal(r.intent,'Support',text);assert.equal(r.mediaId,'');
 }
 const background='Our NVR is installed in the warehouse',fault='It keeps restarting';
 const state=route(background).plan.state;
 assert.ok(state.equipmentUntil>clock);assert.ok(!JSON.stringify(state).includes('warehouse'));
 assert.equal(turn(background,fault).intent,'Support');
 for(const s of ["It won't turn on","I cannot view the live feed",'Still not recording','看不了回放'])assert.equal(turn(background,s).intent,'Support',s);
 for(const s of ['My printer keeps restarting','My order keeps showing an error','I have a problem with my invoice'])assert.notEqual(turn(background,s).intent,'Support',s);
 assert.notEqual(turn('Hello',fault).intent,'Support');
 assert.notEqual(turn(background,'A different subject',fault).intent,'Support');
 assert.notEqual(route(fault,{state,account:'other'}).rule.intent,'Support');
 assert.notEqual(route(fault,{state,clock:clock+600000}).rule.intent,'Support');
 assert.equal(route('2',{state}).rule.intent,'Distributor');
 assert.equal(routeImage(matcher,fault,{...opts,state}).rule.intent,'Support');
});
test('new fault evidence ignores hypothetical, resolved and unrelated problems',()=>{
 for(const s of ['If my camera fails to connect can you help?','My recorder keeps restarting, now fixed','My camera has no issues','We need a camera that does not record sound','My printer keeps restarting','Do you offer cameras that work with a DVR?','The cable has a problem','Does it support ONVIF?','The display keeps flickering every night']){
  assert.equal(faultReport(s),false,s);
 }
 const r=route('My camera keeps restarting');assert.equal(semanticMode(matcher,'My camera keeps restarting',clock,r.reason,true),'');
 assert.deepEqual([MIN_SCORE,LEARNED_MIN,MIN_MARGIN],[.76,.84,.10]);
});
test('clear equipment sourcing is distinct from accessories, partial specifications, and faults',()=>{
 for(const s of ['Looking for outdoor IP cameras','Can I get a wireless DVR?','Do you sell CCTV systems?','I need cameras for a house','I am looking for a security camera with remote viewing','ক্যামেরা নিতে চাই']){
  assert.equal(turn(s).intent,'Purchase',s);
 }
 for(const s of ['I am not looking for cameras','I need service for my NVR','Camera','I need a camera bag','Looking for an installer for my camera','I need help with a camera','I need a camera repair','I want to get my camera fixed','I am looking for your camera to get repaired','Can I get the DVR to connect?','I want to get a job installing cameras','I need to reset my camera','I need an app for my camera','I need a DVR but it will not boot']){
  assert.equal(buyingRequest(s),false,s);
 }
 assert.equal(turn('My camera stopped working. I am looking for a replacement').intent,'Support');
});
test('explicit agent requests hand off once with no attachment, including after the menu',()=>{
 for(const s of ['Can I talk with your sales team?','Please transfer me to an agent','I want to speak to a person','请转人工客服']){
  const r=turn('Hi',s);assert.equal(r.intent,'Human assistance',s);assert.equal(r.mediaId,'');assert.equal(r.state,'handoff');
  assert.equal(turn('Hi',s,'2').state,'paused');
 }
 for(const s of ['Someone was here','I do not want to speak to an agent','I already asked to speak to your manager','I need a job','Can you help me?','Do you have an agent in my town?']){
  assert.equal(asksForPerson(s),false,s);
 }
 assert.equal(turn('I want to become a distributor').intent,'Distributor');
});
test('project work requires sector and contractor or bidding evidence',()=>{
 for(const text of ['We are security systems integrators handling hotel projects','Our company is bidding for a CCTV tender','We install CCTV for large hotel projects','We are working on a video surveillance project']){
  const r=turn(text);assert.equal(r.intent,'Commercial inquiry',text);assert.equal(r.mediaId,'');
 }
 for(const text of ['Hotels and public tenders','I am looking for projects','I need a job working on CCTV projects','We are not bidding on any CCTV project','A CCTV camera on the project keeps restarting']){
  assert.notEqual(turn(text).intent,'Commercial inquiry',text);
 }
 assert.equal(turn('We are CCTV installers','We work on projects').intent,'Commercial inquiry');
});
test('sample acquisition needs a concrete sourcing verb and a trial purpose',()=>{
 for(const text of ['How many camera samples may we obtain for evaluation?', 'Could you provide a sample for a trial?', 'Can we get two samples to test?']){
  assert.equal(turn(text).intent,'Purchase',text);
  assert.equal(turn('Hi',text).intent,'Purchase',text);
 }
 for(const text of ['Samples for an evaluation','We provide samples for testing','How many samples should I take for a blood test?','Can I get some samples to test the software?', 'Can we get sample footage?', 'I do not need a sample for a trial']){
  assert.equal(buyingRequest(text),false,text);
 }
});
test('requests for the sales team are not contact databases, hiring or past events',()=>{
 for(const text of ['Please send me your sales contact number','I need a sales contact for a meeting','Could you share the regional sales contact?']){
  const r=turn(text);assert.equal(r.intent,'Human assistance',text);assert.equal(r.mediaId,'');
 }
 for(const text of ['We sell a sales contact list','I need a sales contact for a job','We already have a sales contact','I do not need a sales contact','Can I get your sales contact database?']){
  assert.equal(asksForPerson(text),false,text);
 }
});
test('reset spelling and Bengali unbinding variants need a device plus actual help evidence',()=>{
 for(const text of ['Our DVR was resat','My recorder keeps resetting on its own','ক্যামেরা কীভাবে আনবাইন্ড করব?', 'dvrআন ভাইন করবো কিভাবে','NVR কি ভাবে আনভাই করবো']){
  const r=turn('Hi',text);assert.equal(r.intent,'Support',text);assert.equal(r.mediaId,'');
 }
 for(const text of ['Our test was resat','My recorder was reset and now works','The camera has a reset button','How many cameras have a reset function?','আনবাইন্ড করবো কিভাবে', 'DVR কীভাবে কিনতে পারি?', 'NVR অনলাইন করবো কি ভাবে']){
  assert.equal(faultReport(text),false,text);
 }
});
test('project purpose asks for the equipment list without assuming an ad purchase',()=>{
 const text='For our CCTV project contract';
 const r=turn(text);
 assert.equal(r.reason.recognizedIntent,'Commercial inquiry');assert.equal(r.state,'directory');assert.equal(r.mediaId,'');
 assert.match(r.reply,/need for the project/i);assert.doesNotMatch(r.reply,/how can we help/i);
 assert.equal(semanticMode(matcher,text,clock,r.reason,true),'');
 assert.equal(turn(text,'2').intent,'Distributor');
 assert.equal(turn('Hi',text).intent,'Commercial inquiry');
 const ad=runConversation(matcher,['Hello','Yes',text],{advertisement:true,clock}).at(-1);
 assert.equal(ad.reason.recognizedIntent,'Commercial inquiry');assert.equal(ad.reason.kind,'ad_project');
 assert.equal(ad.intent,'Commercial inquiry');assert.equal(ad.mediaId,'');assert.match(ad.reply,/equipment/i);
 assert.equal(runConversation(matcher,['Hello','I want to buy 10 cameras for our project contract'],{advertisement:true,clock}).at(-1).intent,'Purchase');
 for(const other of ['For a project','Not for a project contract','I need a job for a project contract','Our project contract was cancelled']){
  assert.notEqual(turn(other).reason?.recognizedIntent,'Commercial inquiry',other);
 }
});
test('fallback respects disabled, excluded, ambiguous, custom and out-of-menu rules',()=>{
 const text='My recorder keeps restarting',support=rules[3];
 for(const changed of [[{...support,enabled:false}],[{...support,exclusions:['restarting']}],[support,{...support,id:'other'}],[{...support,menu:false}]]){
  const m=compileRules([...rules.slice(0,3),...changed]);
  assert.notEqual(route(text,{},m)?.rule.intent,'Support');
 }
 const m=compileRules([...rules,{id:'custom',mode:'exact',keywords:[text],intent:'Custom repair',priority:20,reply:'Custom'}]);
 assert.equal(route(text,{},m).rule.id,'custom');
 const state=route('Hello',{advertisement:true}).plan.state;
 const r=route(text,{first:false,state});assert.equal(r.plan.handoff,true);assert.equal(r.plan.mediaId,'');assert.equal(r.rule.intent,'Technical support');
 assert.notEqual(route('Looking for new cameras',{first:false,state}).rule.intent,'Purchase');
 assert.equal(route('1',{first:false,state}).rule.intent,'Purchase');
});

test('short failed login statements require a standalone report, including on the ad menu',()=>{
 for(const text of ["I can't log in", 'Cannot login', 'I cannot sign in to my account.', 'Unable to log in']){
  assert.equal(turn(text).intent,'Support',text);
  const ad=runConversation(matcher,['Hello',text],{clock,advertisement:true}).at(-1);
  assert.equal(ad.intent,'Technical support',text);assert.equal(ad.mediaId,'');assert.equal(ad.state,'handoff');
 }
 for(const text of ['How can I login?', 'I cannot login to my bank', 'I can login now', 'If I cannot log in', 'Can I sign in to your store?']){
  assert.equal(faultReport(text),false,text);
 }
});
test('a country question, including a misspelling, is not a request for distribution rights',()=>{
 for(const text of ['Distributer Ghana?', 'Distributor Sri Lanka?', 'Dealer in Kenya?', '哪里有销售网点？','当地有没有销售门店？']){
  const r=turn('Hello',text);
  assert.equal(r.intent,'Local distributor inquiry',text);assert.equal(r.state,'handoff');assert.equal(r.mediaId,'');
 }
 assert.equal(turn('Distributer Ghana?').fields[0].value,'Ghana');
 for(const text of ['Distributor price?','Dealer program?','Distributor?', 'I want to become a dealer in Kenya','我们想开设销售门店']){
  assert.notEqual(turn(text).intent,'Local distributor inquiry',text);
 }
 assert.equal(turn('I want to become a dealer in Kenya').intent,'Distributor');
});
test('a rejected manufacturing proposal and software identification stay with people and no PDF',()=>{
 const all=compileRules(rules.map(r=>({...r,completionMediaId:'sales-pdf'})));
 for(const [text,intent] of [
  ['我们不是找 OEM 代工，也不是要贴牌，希望讨论项目合作。','Commercial inquiry'],
  ['不是代工，是讨论生产方案。','Commercial inquiry'],
  ['What is the name of your desktop software?','Technical parameter inquiry']
 ]){
  for(const advertisement of [true,false]){
   const r=runConversation(all,['Hi',text],{clock,advertisement}).at(-1);
   assert.equal(r.intent,intent,text);assert.equal(r.mediaId,'');assert.equal(r.state,'handoff');
  }
 }
 for(const text of ['我们需要设计授权和工艺转移','不是要采购成品，需要贴牌生产','是不是做 OEM 代工？','不只是 OEM 代工，还需要包装定制']){
  assert.equal(turn(text).intent,'OEM/ODM',text);
 }
 assert.notEqual(turn('What is the price of the software?').reason?.kind,'technical_parameters');
 assert.equal(turn('I forgot my password. What is the name of your software?').intent,'Support');
});
test('connecting a person is distinct from connecting equipment, sales lists and job applications',()=>{
 for(const text of ['Please connect with your sales manager','I want to connect with someone','Can someone connect with me?','Is there anyone I can connect with?','I need someone to connect with']){
  const r=turn(text);assert.equal(r.intent,'Human assistance',text);assert.equal(r.mediaId,'');
 }
 for(const text of ['Can someone connect my camera?', 'I want someone to connect the NVR','Connect to the network','I cannot connect with a camera','I want someone to connect with for a job','We have someone to connect with']){
  assert.equal(asksForPerson(text),false,text);
 }
});
test('channel count stock questions need a product or an explicit availability request',()=>{
 for(const text of ['Do you have 16ch?', 'Do you sell 8-ch recorders?', 'Do you have a network decoder 32ch?']){
  assert.equal(turn('Hello',text).intent,'Purchase',text);
 }
 for(const text of ['32ch', 'Do you have support for 16ch?', 'How many channels?', 'Do you have 16ch replacement parts?', 'Do you have a training course about 32ch?']){
  assert.equal(buyingRequest(text),false,text);
 }
});
test('an expired ad cannot swallow a returning captionless image',()=>{
 const state=route('Hi',{advertisement:true}).plan.state;
 const r=routeImage(matcher,'',{...opts,first:false,state,clock:state.expires});
 assert.equal(r.plan.menu,true);assert.ok(!r.plan.state.adChoice);assert.match(r.plan.reply,/image|photo/i);
});

test('equipment supply briefs and price sheets survive secondary support and dealer words',()=>{
 const commercial=rules.map((r,i)=>({...r,keywords:[...r.keywords,...[['price','quote'],['wholesale'],[],[]][i]]}));
 const project='We need the supply of video surveillance equipment for a school project. Please prepare a quotation with unit prices. Can you support us with this project?';
 const prices='Please send the price catalogue with wholesale and dealer prices for the new cameras.';
 const play=(messages,rs=commercial)=>runConversation(compileRules(rs),messages,{clock,preferSemantic:true}).at(-1);
 for(const [text,kind] of [[project,'project'],[prices,'price_catalogue']]){
  for(const input of [[text],['Hello',text]]){
   const r=play(input);
   assert.equal(r.intent,'Purchase');assert.equal(r.reason.kind,kind);assert.equal(r.mediaId,'catalog-pdf');
  }
  assert.notEqual(play([text],[{...commercial[0],exclusions:['please']},...commercial.slice(1)]).reason?.kind,kind);
  assert.notEqual(play([text],[...commercial,{id:'custom',mode:'exact',keywords:[text],priority:100,intent:'Special',reply:'Custom'}]).reason?.kind,kind);
 }
 assert.equal(play(['I want to become an authorized dealer. '+prices]).intent,'Distributor');
 for(const extra of [' I forgot my password.', ' Our existing camera is broken.', ' We need technical support.']){
  assert.notEqual(play([project+extra]).intent,'Purchase');
 }
 for(const extra of [' We are looking for a dealership.', ' What are your distributor terms?', ' I need a repair.']){
  assert.notEqual(play([prices+extra]).reason?.kind,'price_catalogue');
 }
});
test('a counted product sample is a purchase only in the active sales menu',()=>{
 const ad=(input,m=matcher)=>runConversation(m,['Hello',input],{clock,advertisement:true}).at(-1);
 for(const text of ['Would you please send me three samples?', 'Can you plz ship us 2 camera samples?','Kindly provide us one sample']){
  assert.equal(ad(text).intent,'Purchase');assert.equal(ad(text).reason.kind,'ad_sales');
  assert.notEqual(turn(text).intent,'Purchase');
 }
 for(const text of ['I only need a video sample','Will you please send two samples of video?','Two samples','Do not send us 2 samples','Can you send me two sample reports?', 'Will you send us two samples of water?']){
  assert.equal(ad(text).mediaId,'',text);
 }
 const excluded=compileRules([{...rules[0],exclusions:['samples']},...rules.slice(1)]);
 assert.equal(ad('Could you send us two samples?',excluded).mediaId,'');
});
test('unbind requests and split password spelling require device evidence',()=>{
 for(const text of ['Please help us unbound our camera','I need to unbound my device','DVR pass word reset plz']){
  assert.equal(turn(text).intent,'Support',text);
  assert.equal(turn('Hi',text).mediaId,'');
 }
 for(const text of ['I have unbound my camera', 'I want to unbound my bank card','Does this device support unbinding?', 'The unit is now unbound']){
  assert.equal(faultReport(text),false,text);
 }
});
test('local agents, app versions and RAM limits get human review without a price list',()=>{
 for(const message of ['Where can I find your local agents?', 'Local dealers, where?', 'Local agents where?']){
  assert.equal(turn(message).intent,'Local distributor inquiry');
  assert.equal(turn(message).mediaId,'');
 }
 for(const text of ['Has your mobile app been updated? Please tell me the current version.','Which version is the latest for the CloudSEE app?', 'Can you confirm the maximum RAM capacity per slot?']){
  const t=turn(text);assert.equal(t.intent,'Technical parameter inquiry',text);
  assert.equal(t.mediaId,'');assert.equal(t.state,'handoff');
  assert.equal(routeImage(matcher,text,opts).rule.intent,'Technical parameter inquiry');
 }
 for(const text of ['The latest version of your app is not working', 'What is the latest version of the banking software?', 'Please quote 100 memory modules.','I want to become your local dealer']){
  assert.notEqual(turn(text).reason?.kind,'technical_parameters',text);
 }
 assert.equal(turn('I want to become your local dealer').intent,'Distributor');
});
test('new sourcing phrases keep clear manufacturing requests separate from equipment purchases',()=>{
 for(const text of ['We need a manufacturing partner to develop a new CCTV camera line.', 'Looking for a production partner to help launch a security camera series']){
  assert.equal(turn(text).intent,'OEM/ODM',text);
 }
 for(const text of ['We are looking for suppliers of network cameras', 'Do you have an 8CH AI box?', 'Have you got 16-channel AI boxes in stock?']){
  assert.equal(turn('Hi',text).intent,'Purchase',text);
 }
 for(const text of ['We already have a manufacturing partner', 'We are seeking a new job with a manufacturing partner', 'Can an AI box support 16 channels?', 'Do you have 16-channel sample footage?', 'Looking for suppliers of camera accessories']){
  assert.notEqual(turn(text).reason?.kind,'buying_request',text);
  assert.notEqual(turn(text).intent,'OEM/ODM',text);
 }
});
test('combined Spanish greetings do not spend a semantic lookup or hide a concrete request',()=>{
 const {isGreeting}=require('../src/intent-menu.cjs');
 for(const s of ['Hola buenos dias', 'Hola, buenas tardes!', 'Hola buen día']){
  assert.equal(isGreeting(s),true);assert.equal(semanticMode(matcher,s,clock,{kind:'directory'},true),'');
 }
 assert.equal(isGreeting('Hola buenas tardes, necesito ayuda con mi cámara'),false);
});

test('punctuation between two parts of a local dealer lookup does not turn it into a sales application',()=>{
 for(const text of ['Local distributors? Where are they?', 'Your local resellers？\nWhere?', 'Local agents?! Where can I find them?', 'Local dealers ?  Where ?']){
  for(const r of [turn(text),turn('Hello',text)]){
   assert.equal(r.intent,'Local distributor inquiry',text);
   assert.equal(r.mediaId,'');
  }
 }
 for(const text of ['Local dealers? Where can I apply?', 'Local agents?\nWhere can I find a job?', 'Local agents? Where? I want to become a dealer.', 'Local agents? Where is my order?']){
  assert.notEqual(turn(text).intent,'Local distributor inquiry',text);
 }
});
test('spaces before terminal punctuation preserve device evidence and menu restrictions',()=>{
 for(const text of ['Have you got a 16CH AI box ?', 'Do you have 8-channel AI boxes in stock  ？']){
  assert.equal(turn('Hello',text).intent,'Purchase',text);
 }
 for(const text of ["We couldn't find your official desktop app to sign in on our laptop.",'I haven’t found the Jovision desktop client to log in .','DVR pass wor reset please !']){
  assert.equal(turn(text).intent,'Support',text);assert.equal(turn('Hello',text).mediaId,'');
 }
 for(const text of ['I found the official desktop app to log in','I cannot find the desktop app for banking', 'Can I get your official desktop app for a distributor?', 'What is the pass word for this training course?']){
  assert.equal(faultReport(text),false,text);
 }
 assert.notEqual(turn('Please ship me two samples ?').intent,'Purchase');
 assert.equal(turn('Do you have 16CH AI box manuals ?').mediaId,'');
});

test('explicit local agency applications stay distinct from lookups, jobs and customer support',()=>{
 for(const text of ['How do I become a local agent?', 'Can we apply as your regional agent?', 'I would like to become an authorized agent for Jovision.']){
  assert.equal(turn(text).intent,'Distributor',text);
  assert.equal(runConversation(matcher,['Hello',text],{clock,advertisement:true}).at(-1).intent,'Distributor',text);
 }
 for(const text of ['I am a local agent','Are you hiring a local agent?', 'I do not want to become your agent', 'How do I become a local agent for an insurance company?', 'Please connect me to your agent']){
  assert.notEqual(turn(text).intent,'Distributor',text);
 }
});

const {continuation}=require('../src/handoff-intent.cjs');
const {verifyAdMenu}=require('../src/ad-verification.cjs');
const previous=(intent,body='',age=15000,more={})=>({intent,body,received:clock-age,state:'sent',...more});
const asked=(body,state='sent',age=1000)=>({body,state,created:clock-age});
const follow=(body,prior=[],staff)=>continuation(body,{prior,staff,received:clock})?.intent;

test('project details need a recent contractor thread and cannot behave as a hidden sales menu',()=>{
 const background='We work on installation projects.',detail='Public tenders, hospitals and hotel projects.';
 const a=route(background),state=a.plan.state;
 assert.match(a.plan.reply,/type of project/i);assert.doesNotMatch(a.plan.reply,/1\.\s|catalog/i);
 for(const msg of [detail,'School projects','Airports and offices','政府、酒店和学校项目']){
  const b=route(msg,{state,clock:clock+16000});
  assert.equal(b.rule.intent,'Commercial inquiry',msg);assert.equal(b.plan.handoff,true);
  assert.equal(b.plan.mediaId,'');assert.equal(b.plan.reply,'');
 }
 for(const msg of ['1','2','4']){
  const b=route(msg,{state});assert.equal(b.rule.intent,'Commercial inquiry');assert.equal(b.plan.mediaId,'');
 }
 for(const msg of ['Hotels','Tenders cancelled','We are hiring','Looking for hotel jobs','My order has not arrived']){
  assert.notEqual(route(msg,{state})?.reason?.kind,'project_scope',msg);
 }
 assert.notEqual(route(detail,{state,clock:clock+120000})?.reason?.kind,'project_scope');
 const late=route('2',{state,clock:clock+120000});
 assert.equal(late.plan.menu,true);assert.equal(late.plan.mediaId,'');assert.match(late.plan.reply,/1\./);
 assert.notEqual(turn(background,'Something else',detail).reason?.kind,'project_scope');
 assert.equal(turn(background,'I forgot my recorder password').intent,'Support');
 assert.equal(turn(background,'I want to become a dealer').intent,'Distributor');
 assert.equal(turn(background,'I need to buy 60 cameras').intent,'Purchase');
});
test('project continuity considers only adjacent factual customer messages or a confirmed staff question',()=>{
 const a=previous('Commercial inquiry','We work on projects',20000,{kind:'contractor_project',state:'completed'});
 const details='Tenders, hospitals and public projects.';
 assert.equal(follow(details,[a]),'Commercial inquiry');
 assert.equal(follow(details,[a],asked('What types of projects do you handle?')),'Commercial inquiry');
 assert.equal(follow(details,[a],asked('What types of projects do you handle?','uncertain')),undefined);
 assert.equal(follow(details,[a],asked('How many units?')),undefined);
 const p=previous('','We work on projects.',18000,{state:'unmatched'});
 const q=previous('','We have worked in video surveillance for 8 years.',25000,{state:'unmatched'});
 assert.equal(follow(details,[p,q]),'Commercial inquiry');
 for(const prior of [[p],[q],[{...p,media:true},q],[{...a,received:clock-120000}],[{...q,body:'hotel reservation'},a],[previous('Commercial inquiry')],[p,{...q,body:'We stopped working with CCTV 8 years ago'}]]){
  assert.equal(follow(details,prior),undefined);
 }
 assert.equal(follow('Hotels, please quote a DVR',[a]),undefined);
 assert.equal(follow('After a reboot',[a]),undefined);
});
test('technical replies and sales attachments stay aligned on a first turn and after a menu',()=>{
 for(const input of ['What is the night vision range?','这款摄像头支持ONVIF吗？','¿Cuál es la resolución?','রেজোলিউশন কত?']){
  for(const d of [turn(input),turn('Hi',input),runConversation(matcher,['Hello',input],{clock,advertisement:true}).at(-1)]){
   assert.equal(d.intent,'Technical parameter inquiry',input);assert.equal(d.mediaId,'');assert.equal(d.state,'handoff');
   assert.notEqual(d.reply,'Purchase');
  }
 }
 for(const input of ['Buy 20 4G cameras, does it support PoE?', 'We want to buy 12 IP cameras. Do they support ONVIF?', 'Have you got 16-channel AI boxes in stock?']){
  for(const d of [turn(input),turn('Hi',input)]){
   assert.equal(d.intent,'Purchase',input);assert.equal(d.mediaId,'catalog-pdf');
  }
 }
 for(const text of ['Do not buy 12 IP cameras. Do they support ONVIF?', 'Can I get help with a camera I already bought?', 'Can this NVR support 16 channels?']){
  assert.notEqual(turn(text).reason?.kind,'buying_request');
 }
});
test('a fragment needs a matching recent topic, never just a customer category',()=>{
 const support=previous('Support'),sales=previous('Purchase'),agent=previous('Distributor'),location=previous('Local distributor inquiry');
 for(const s of ['Not online','Still offline','Pless help','sin conexión','还是离线','offline দেখাচ্ছে']){
  assert.equal(follow(s,[support]),'Support',s);
  assert.equal(follow(s,[sales]),undefined,s);
  assert.equal(follow(s,[]),undefined,s);
 }
 assert.equal(follow('Not online',[previous('','I installed my NVR')]),'Support');
 assert.equal(follow('For Ghana',[agent]),'Distributor');
 assert.equal(follow('For Ghana',[location]),'Local distributor inquiry');
 assert.equal(follow('Please send English translation',[location]),'Local distributor inquiry');
 assert.equal(follow('For Ghana',[sales]),undefined);
 assert.equal(follow('For a project',[agent]),undefined);
 assert.equal(follow('Do you sell solar panels?',[sales]),'Purchase');
 assert.equal(follow('6 pcs',[sales]),'Purchase');
 for(const answer of ['6','yes','[number]','Thank you','What is your name?', 'Can you send pictures?', 'My order is not online','Please help with my delivery']){
  for(const prior of [support,sales,agent])assert.equal(follow(answer,[prior]),undefined,answer);
 }
});
test('only a recent original case and media allow abbreviated equipment details',()=>{
 const media=previous('','',2000,{state:'paused',media:1}),support=previous('Support');
 for(const text of ['Este es mi equipo','Fecha 02/07/2025','Jovisión']){
  assert.equal(follow(text,[media,support]),'Support');
  assert.equal(follow(text,[media,previous('Purchase')]),undefined);
  assert.equal(follow(text,[support]),undefined);
 }
 assert.equal(follow('Offline',[previous('Support','',1800000)]),undefined);
 assert.equal(follow('Offline',[previous('Support','',-1000)]),undefined);
 assert.equal(follow('Offline',[previous('Support','',1000,{kind:'handoff_context'})]),undefined);
 for(const state of ['history','failed','opted_out','opted_in','pending']){
  assert.equal(follow('Offline',[previous('Support','',20,{state}),support]),undefined,state);
 }
});
test('staff questions constrain an adjacent answer and cannot manufacture a business on their own',()=>{
 const prompt='How many units do you need?';
 assert.equal(follow('8 pic',[],asked(prompt,'device_sent',13*3600000)),'Purchase');
 assert.equal(follow('5 台',[],asked('您需要多少台？')),'Purchase');
 assert.equal(follow('8 pic',[previous('Purchase')]),undefined);
 assert.equal(follow('8 pic',[previous('Support')],asked(prompt)),undefined);
 assert.equal(follow('8 pic',[],asked(prompt,'sent',86400000)),undefined);
 assert.equal(follow('8 pic',[],asked('How many pictures do you need?')),undefined);
 for(const state of ['failed','sending','uncertain','device_history'])assert.equal(follow('8 pic',[],asked(prompt,state)),undefined);
 assert.equal(follow('8 pic',[previous('','another topic',5)],asked(prompt)),undefined);
 assert.equal(follow('Not online',[],asked('Is your device online?')),'Support');
 assert.equal(follow('Thank u',[],asked('Is your device online?')),undefined);
 assert.equal(follow('Not online',[previous('Support')],asked('Do you want our price list?')),undefined);
});
test('manufacturer questions continue a recent OEM request but a sample alone does not establish OEM',()=>{
 const s='Is this camera manufactured by your factory?';
 assert.equal(follow(s,[previous('OEM/ODM','',85*60000)]),'OEM/ODM');
 assert.equal(follow(s,[previous('OEM/ODM','',120*60000)]),undefined);
 assert.equal(follow(s,[previous('Purchase')]),undefined);
 assert.equal(follow('Can you send a sample?',[previous('OEM/ODM')]),undefined);
});
test('separate service offers from channel applications and preserve explicit recovery requests',()=>{
 const pitch='We offer media placement and publication management for your security distributors.';
 for(const ad of [false,true]){
  const simulate=s=>runConversation(matcher,ad?['Hello',s]:[s],{clock,advertisement:ad}).at(-1);
  assert.equal(simulate(pitch).intent,'Human assistance');
  assert.equal(simulate(pitch).mediaId,'');
  assert.equal(simulate('We are interested in a formal distributorship instead of purchasing a single unit.').intent,'Distributor');
  assert.notEqual(simulate('We are not interested in a formal distributorship.').intent,'Distributor');
  assert.equal(simulate(pitch+' I forgot my recorder password.').intent,'Support');
 }
 assert.equal(turn('I lost my phone. Please unbind my old account so I can view my cameras.').intent,'Support');
 assert.notEqual(turn('If I get a new phone, will I need to unbind my old account for my camera?').intent,'Support');
 assert.equal(semanticMode(matcher,'Good evening support',clock,turn('Good evening support').reason,true),'');
});
test('advertising checks require a real opening and never treat greetings or units as menu selections',()=>{
 const report=verifyAdMenu(matcher,clock);
 assert.equal(report.available,true);assert.equal(report.rows.length,36);
 assert.deepEqual(report.rows.filter(r=>!r.passed),[]);
 assert.equal(verifyAdMenu(compileRules([rules[0]]),clock).available,false);
 for(const text of ['U can talk manderin?','Can you communicate in English?','Thank u','4 pic','5 pcs']){
  const last=runConversation(matcher,['Hi',text],{advertisement:true,clock}).at(-1);
  assert.equal(last.state,'directory');assert.equal(last.mediaId,'');
  assert.equal(semanticMode(matcher,text,clock,last.reason,true),'');
 }
 const switched=runConversation(matcher,['Hello','Can u speak manderin?','2'],{advertisement:true,clock});
 assert.equal(switched[1].language,'zh');assert.equal(switched[2].intent,'Distributor');
});


test('local application questions resolve directly before and after ordinary and ad menus',()=>{
 const {pausedDecision}=require('../src/handoff-intent.cjs');
 const m=compileRules(rules.map(r=>r.intent==='Distributor'?{...r,completionMediaId:'partner-pdf'}:r));
 for(const [text,lang] of [
  ['बितरक बन्न के के गर्नु पर्ने हुन्छ?', 'ne'],['वितरक बन्न केके गर्नुपर्छ ?', 'ne'],
  ['वितरक कसरी बन्न सकिन्छ?', 'ne'],['नमस्ते, डिलर बन्ने प्रक्रिया के हो?', 'ne'],
  ['बि\u200dतरक बन्नको लागि के चाहिन्छ।','ne'],['डीलर बन्न चाहन्छु','ne'],
  ['ডিলার হতে কী কী করতে হবে?', 'bn'],['পরিবেশক হওয়ার শর্ত কী?', 'bn'],
  ['Macam mana nak jadi pengedar rasmi?', 'ms'],['Apakah syarat untuk menjadi pengedar?', 'ms']
 ]){
  for(const advertisement of [false,true])for(const messages of [[text],['Hello',text]]){
   const last=runConversation(m,messages,{clock,advertisement}).at(-1);
   assert.equal(last.intent,'Distributor',text);assert.equal(last.reason.kind,'explicit_request',text);
   assert.equal(last.language,lang);assert.equal(last.mediaId,'partner-pdf');
   assert.equal(semanticMode(m,text,clock,last.reason,true),'');
  }
  const decision=pausedDecision(null,m,{body:text},route(text,{},m),clock,0);
  assert.deepEqual(decision,{intent:'Distributor',replace:true});
 }
});
test('local partner lookups do not send sales files and cannot be displaced by a sales suggestion',()=>{
 const m=compileRules(rules.map(r=>r.intent==='Distributor'?{...r,completionMediaId:'partner-pdf'}:r));
 for(const text of ['नजिकको बितरक कहाँ छ?', 'वितरकको सम्पर्क नम्बर?', 'पोखरामा बितरक छ?', 'ডিলার কোথায় আছে?', 'পরিবেশকের ঠিকানা?', 'Ada pengedar tempatan?']){
  for(const messages of [[text],['Hi',text]]){
   const last=runConversation(m,messages,{clock,advertisement:messages.length>1}).at(-1);
   assert.equal(last.intent,'Local distributor inquiry',text);
   assert.equal(last.mediaId,'');assert.equal(last.state,'handoff');
   assert.equal(semanticMode(m,text,clock,last.reason,true),'');
  }
 }
});
test('negative answers and plain introductions do not recover a dealer alias or call the model',()=>{
 for(const text of ['म डिलर बन्न चाहन्न','वितरक बन्न मन छैन।','ডিলার হতে চাই না','আমি পরিবেশক হতে চাইনা','Saya tidak mahu menjadi pengedar','म वितरक हुँ','আমি একজন ডিলার','Saya sudah pengedar']){
  assert.notEqual(turn(text).intent,'Distributor',text);
  const last=runConversation(matcher,['Hi',text],{clock,advertisement:true}).at(-1);
  assert.equal(last.reason.kind,'ad_wait',text);assert.equal(last.mediaId,'');
  assert.equal(semanticMode(matcher,text,clock,last.reason,true),'');
  assert.equal(matcher.semanticFor('distributor',text,clock),null);
  assert.equal(matcher.quickFor('distributor',text,clock),null);
 }
 for(const text of ['डिलर बन्न चाहन्न, पासवर्ड बिर्सेँ','ডিলার হতে চাই না, ক্যামেরা কাজ করছে না']){
  assert.equal(turn(text).intent,'Support');assert.equal(turn(text).mediaId,'');
 }
});
test('local application questions honor exclusions, business hours, custom rules and the offered option',()=>{
 const text='बितरक बन्न के गर्नुपर्छ?',partner=rules[1],state=route('Hi',{advertisement:true}).plan.state;
 for(const variants of [[{...partner,enabled:false}],[{...partner,exclusions:['बितरक']}],[partner,{...partner,id:'duplicate'}],
  [{...partner,schedule:{mode:'inside',zone:'UTC',days:[0],start:'00:00',end:'00:01'}}]]){
  const m=compileRules([rules[0],...variants,...rules.slice(2)]);
  for(const options of [{},{advertisement:true},{state,first:false}]){
   const res=route(text,options,m);
   assert.equal(res.plan.mediaId,'');assert.equal(res.plan.handoff,true);
   assert.equal(semanticMode(m,text,clock,res.reason,true),'');
  }
 }
 const changed=compileRules(rules.map(r=>r===partner?{...r,id:'new'}:r));
 assert.equal(route(text,{state,first:false},changed).reason.kind,'ad_handoff');
 const custom=compileRules([...rules,{id:'custom',mode:'exact',keywords:[text],intent:'Regional team',priority:30,reply:'Custom'}]);
 assert.equal(route(text,{},custom).rule.id,'custom');
});
test('abbreviated greetings keep language and the active menu without consuming a choice',()=>{
 const {isGreeting,language}=require('../src/intent-menu.cjs');
 for(const t of ['HLW?', 'Hlo！', 'Helo', 'Ｈｌｗ。']){
  assert.equal(isGreeting(t),true);assert.equal(language(t,'ne'),'ne');
  assert.equal(semanticMode(matcher,t,clock,{kind:'ad_wait'},true),'');
  const seq=runConversation(matcher,['नमस्ते',t,'2'],{clock,advertisement:true});
  assert.equal(seq[1].reply,'');assert.equal(seq[1].language,'ne');
  assert.equal(seq[2].intent,'Distributor');
 }
 for(const t of ['Hlw, I forgot my password','HLO-401','HLW price?', 'hello world'])assert.equal(isGreeting(t),false);
 assert.equal(turn('Hlw, I forgot my password').intent,'Support');
});

test('an empty album envelope is transparent only beside an image and a device note',()=>{
 const photo=previous('','',2000,{state:'paused',media:1,kind:'image'});
 const marker=previous('','',3000,{state:'unsupported'}),support=previous('Support');
 const caption='Fecha 04/06/2026';
 assert.equal(follow(caption,[photo,marker,support]),'Support');
 assert.equal(follow('Offline',[photo,marker,support]),undefined);
 assert.equal(follow(caption,[photo,marker,marker,support]),undefined);
 assert.equal(follow(caption,[marker,photo,support]),undefined);
 assert.equal(follow(caption,[photo,marker,previous('Purchase')]),undefined);
 assert.equal(follow(caption,[photo,marker,support],asked('Do you want a quote?','sent',5000)),undefined);
 assert.equal(follow(caption,[{...photo,kind:'media'},marker,support]),undefined);
 for(const changed of [{received:clock-6000},{body:'help'},{intent:'Purchase'},{media:1},{state:'opted_out'}]){
  assert.equal(follow(caption,[photo,{...marker,...changed},support]),undefined);
 }
});

test('ad choices respect traditional Chinese exclusions and separate lens configurations from purchases',()=>{
 const ad=(text,m=matcher)=>runConversation(m,['Hello',text],{clock,advertisement:true}).at(-1);
 for(const t of ['我先採購一批產品吧！','購買攝影機','我們需要購買一套監控設備']){
  assert.equal(ad(t).intent,'Purchase');assert.equal(ad(t).mediaId,'catalog-pdf');
 }
 const excluded=compileRules([{...rules[0],exclusions:['攝影機']},...rules.slice(1)]);
 assert.equal(ad('購買攝影機',excluded).mediaId,'');
 for(const t of ['先不採購產品','想了解採購流程','我不想購買','是否可以購買？','不採購，想做代理','採購產品嗎？']){
  assert.notEqual(ad(t).intent,'Purchase',t);
 }
 for(const t of ['Do you have any double lens or triple lens cameras?', 'Do you offer dual-lens models?', 'Do you carry triple lenses?']){
  const a=ad(t);
  assert.equal(a.intent,'Technical parameter inquiry',t);
  assert.equal(a.mediaId,'');assert.equal(a.state,'handoff');
  assert.equal(semanticMode(matcher,t,clock,a.reason,true),'');
 }
 for(const t of ['Do you have dual lens cameras for repair?', 'My dual-lens camera is offline','Do you have a price list for dual lens models?', 'I want to buy triple lens cameras']){
  assert.notEqual(ad(t).intent,'Technical parameter inquiry',t);
 }
});

test('operator menus need explicit numbered roles in the last confirmed send',()=>{
 const menu='How can we help?\n1. Distributor\n2. Technical support\n3. Purchase';
 assert.equal(follow('2',[],asked(menu)),'Support');
 assert.equal(follow('3',[],asked(menu,'device_sent')),'Purchase');
 assert.equal(follow('2',[],asked('১. পণ্য (Purchase)\n২. সহায়তা (Support)')),'Support');
 for(const prompt of ['1. Camera\n2. Support','2. Support','1. Purchase\n2. Purchase','1. Purchase\n2. OEM or Support','1. Purchase\n2. Distributor (Support)']){
  assert.equal(follow('2',[],asked(prompt)),undefined,prompt);
 }
 for(const state of ['uncertain','failed','device_history','pending'])assert.equal(follow('2',[],asked(menu,state)),undefined);
 assert.equal(follow('2',[],asked(menu,'sent',1800000)),undefined);
 assert.equal(follow('2',[previous('','hello',10)],asked(menu)),undefined);
 assert.equal(follow('2',[],asked('How many pieces do you need?')),undefined);
});
test('adjacent quantity, location and model questions require matching answer types',()=>{
 assert.equal(follow('16 pcs',[],asked('Hi, which model do you need and how many pcs?')),'Purchase');
 assert.equal(follow('12 pcs',[],asked('How many pcs do u need?')),'Purchase');
 assert.equal(follow('I need one 64ch',[],asked('For this order how many pcs do u need?')),'Purchase');
 assert.equal(follow('2 pcs',[],asked('How many faulty pcs do you need?')),undefined);
 const model='Just to confirm, are you looking for a camera with the model number TEST-42?';
 assert.equal(follow('Yes',[],asked(model)),'Purchase');
 for(const q of ['Need a camera?','Are you looking for a technician?','Is the device online?', 'Are you looking for a camera with model XYZ or a recorder?']){
  assert.equal(follow('Yes',[],asked(q)),undefined);
 }
 assert.equal(follow('Yes',[],asked(model,'sent',7200000)),undefined);
 const place='Please tell me your city so we can locate your nearest dealer.';
 assert.equal(follow('Kumasi, Ghana',[],asked(place)),'Local distributor inquiry');
 assert.equal(follow('Not Ghana',[],asked(place)),undefined);
 assert.equal(follow('Ghana',[],asked('What are your requirements?')),undefined);
});
test('context-only hints are not evidence after a topic change',()=>{
 assert.equal(follow('He was not available',[previous('Support')]),'Support');
 assert.equal(follow('She is not online yet',[previous('Purchase')]),undefined);
 assert.equal(follow('What is the Alex number?',[],asked('Alex will send you our quote.')),'Human assistance');
 assert.equal(follow('What is the order number?',[],asked('Alex will send a quote.')),undefined);
 assert.equal(follow('Can your company make that for me?',[],asked('OEM?')),'OEM/ODM');
 assert.equal(follow('Can your company make that for me?',[],asked('Can you share a quantity?')),undefined);
});
test('seller quote prompts only open the ad menu and never become purchase orders',()=>{
 const quote='Could you briefly describe your requirements? We can provide a quotation for you.';
 const a=runConversation(matcher,[quote,quote,'2'],{advertisement:true,clock});
 assert.equal(a[0].reason.kind,'ad_choice');
 assert.equal(a[1].reason.kind,'ad_prefill');
 for(const r of a.slice(0,2))assert.equal(r.mediaId,'');
 assert.equal(a[1].reply,'');assert.equal(a[2].intent,'Distributor');
 assert.equal(runConversation(matcher,[quote+' I want to buy 12 cameras.'],{advertisement:true,clock})[0].intent,'Purchase');
});
test('a list of optional services does not outweigh concrete wholesale sourcing',()=>{
 const buy='We are interested in purchasing outdoor cameras at wholesale prices. We would also like to know about OEM, warranty and technical support.';
 assert.equal(turn(buy).intent,'Purchase');
 assert.equal(turn(buy+' I lost my NVR password.').intent,'Support');
 assert.equal(turn('We are looking for a production partner to launch a new camera range under our brand with ONVIF support.').intent,'OEM/ODM');
 assert.equal(turn('We are seeking a business partnership. Please send reseller pricing, authorized dealer opportunities, OEM and warranty terms.').intent,'Distributor');
 assert.equal(turn('生产线需要平台设计授权和工艺转移。').intent,'OEM/ODM');
 assert.equal(turn('请问你们做平台设计授权和工艺转移吗？我们自行量产。').intent,'Commercial inquiry');
 assert.equal(turn('请问需要你们贴牌定制并提供平台技术授权').intent,'OEM/ODM');
});
test('pre-sales integration requests need an action and receive no sales file',()=>{
 const q='Could you make our devices compatible with another mobile platform?';
 const intent=turn(q);
 assert.equal(intent.intent,'OEM/ODM');assert.equal(intent.mediaId,'');
 assert.equal(turn('If you can make the cameras compatible with my platform?').intent,'OEM/ODM');
 assert.notEqual(turn('Are the cameras compatible with our mobile platform?').intent,'OEM/ODM');
 assert.notEqual(turn('Can you make our devices compatible with this platform? I forgot my password.').intent,'OEM/ODM');
});
test('do not route third-party promotions to sales or device support',()=>{
 for(const s of ['We provide logistics and freight services for importers.','我们帮客户找海外买家，也有独立站服务。','Camera available! Features include remote viewing. For sales inquiries please contact us.']){
  const r=turn(s);assert.equal(r.intent,'Commercial inquiry',s);assert.equal(r.mediaId,'');assert.equal(r.state,'handoff');
 }
 assert.equal(turn('We provide logistics services. I need to buy cameras.').intent,'Purchase');
});
test('project backgrounds, site visits and language-specific requests are distinct',()=>{
 for(const s of ['我们是做安防工程的','我這邊是做工程的','We are currently working on installation projects.']){
  const r=turn(s);assert.equal(r.reason.recognizedIntent||r.intent,'Commercial inquiry',s);assert.equal(r.mediaId,'');
 }
 for(const topic of ['School and hotel projects.','Tenders, schools and hospitals projects.','We work on unrelated projects.']){
  const r=turn('Hi',topic);assert.notEqual(r.reason?.recognizedIntent||r.intent,'Commercial inquiry');assert.ok(!r.mediaId);
 }
 assert.equal(turn('We install CCTV systems as contractors.','Tenders, schools and hospitals projects.').intent,'Commercial inquiry');
 const b=runConversation(matcher,['我們是做工程的。','1'],{clock,advertisement:true});
 assert.equal(b[1].intent,'Purchase');
 assert.equal(turn('Could you share your office address?').intent,'Commercial inquiry');
 assert.equal(turn('Anyone there?').intent,'Human assistance');
 assert.equal(turn('My camera is not working. Please help me.').intent,'Support');
 assert.equal(turn('Which software do we use?\nPlease show the interface.').intent,'Technical parameter inquiry');
});
test('short requests retain boundaries for products, credentials and support',()=>{
 for(const s of ['We require multiple NVRs with 4K','This is the type of camera that we want','Could you check? We need the products within 4 days.','Please send us the pro forma invoice.']){
  assert.equal(turn(s).intent,'Purchase',s);
 }
 for(const s of ['Recorder pass wor resate please','PWD error: 3f09e2','Here are the model number and error code'])assert.equal(turn(s).intent,'Support',s);
 for(const s of ['Please send the image files','My payment failed','Need DVRs for repair','The password reset was successful'])assert.equal(faultReport(s),false);
});

test('separate sourcing from historic manufacturing and present design licensing',()=>{
 const order='Have you supplied any OEM products here before? This product is not well known. Could you send us a price list for a sample order?';
 assert.equal(turn(order).intent,'Purchase');
 assert.equal(turn(order+' We need an OEM partner.').intent,'OEM/ODM');
 assert.equal(turn('我们不是找代工，想付方案费，拿到主板的 PCB 文件和原理图。').intent,'Commercial inquiry');
 assert.equal(turn('我们需要代工，请问主板方案费和 PCB 文件交接怎么办？').intent,'OEM/ODM');
 const custom=compileRules([...rules,{id:'mine',intent:'Contract review',mode:'exact',keywords:[order],priority:100,reply:'OK'}]);
 assert.equal(route(order,{},custom).match.intent,'Contract review');
 const visit=turn('Hello how are you could you share for us your office location?');
 assert.equal(visit.intent,'Commercial inquiry');assert.equal(visit.mediaId,'');
 assert.equal(turn('I would like to know whether you can make our recorders compatible with our software.').intent,'OEM/ODM');
});
test('short follow-ups about unavailable equipment and technicians require matching context',()=>{
 const item=previous('','This model is unavailable.',5000,{state:'paused'});
 const request='It needs to be made to order.';
 assert.equal(follow(request,[item]),'OEM/ODM');
 assert.equal(follow(request,[{...item,received:clock-310000}]),undefined);
 assert.equal(follow(request,[previous('','Our manager is not here')]),undefined);
 const caption=previous('','Here are the model number and error code',10000,{state:'paused',media:1});
 assert.equal(follow('She is not available yet',[caption]),'Support');
 assert.equal(follow('She is not available yet',[{...caption,body:'See my invoice'}]),undefined);
 const opening=turn('We have been working with CCTV for five years.');
 assert.equal(opening.reason.recognizedIntent,'Commercial inquiry');
 assert.equal(opening.mediaId,'');
});
test('a comparison with a repeat order stays local and respects disabled routes',()=>{
 const {pausedDecision}=require('../src/handoff-intent.cjs');
 const body='We will install the drives ourselves. Is this SSD the same as the one we ordered before?';
 const stub={prepare:()=>({all:()=>[],get:()=>null})};
 const check=(body,m=matcher)=>pausedDecision(stub,m,{body,received:clock,seq:1,phone:'demo'},null,clock)?.intent;
 assert.equal(check(body),'Purchase');
 assert.equal(check(body+' The last one was faulty.'),undefined);
 assert.equal(check(body,compileRules(rules.slice(1))),undefined);
 assert.equal(check('Is this the same model that we bought before?'),undefined);
});
test('negative product feedback alone is not a price enquiry',()=>{
 const prices=compileRules([{...rules[0],keywords:['价格']}]);
 const msg='型号已经过时，也没怎么出货，价格没有优势。';
 assert.equal(route(msg,{},prices),null);
 assert.equal(route(msg+' 请给我新款报价。',{},prices).match.intent,'Purchase');
});

test('a delayed origin question needs a delivered choice and the same equipment feature',()=>{
 const maker=previous('OEM/ODM','3',600*60000,{kind:'selection'});
 const item=previous('','Do you sell this camera with automatic vehicle tracking?',510*60000,{state:'paused'});
 const reply=asked('This model is currently not available for export.','device_sent',150*60000);
 const q='Does your company manufacture this camera with automatic vehicle tracking?';
 assert.equal(follow(q,[item,maker],reply),'OEM/ODM');
 for(const change of [{kind:'match'},{state:'failed'},{intent:'Purchase'},{received:clock-721*60000}]){
  assert.equal(follow(q,[item,{...maker,...change}],reply),undefined);
 }
 assert.equal(follow(q.replace('vehicle','animal'),[item,maker],reply),undefined);
 assert.equal(follow(q,[item,maker],{...reply,state:'uncertain'}),undefined);
 assert.equal(follow(q,[item,maker],{...reply,created:clock-241*60000}),undefined);
 assert.equal(follow(q,[item,maker],asked('Please choose a country')),undefined);
});


test('short answers use the last successful staff question and its actual business context',()=>{
 const country=asked('Which country are you from?'),model=asked('Which model are you using?');
 for(const role of ['Distributor','Local distributor inquiry','Purchase'])assert.equal(follow('Ghana',[previous(role)],country),role);
 assert.equal(follow('Ghana',[],country),undefined);
 assert.equal(follow('Ghana',[previous('Distributor')],asked(country.body,'failed')),undefined);
 assert.equal(follow('JVS-N47-AOR',[previous('Support')],model),'Support');
 assert.equal(follow('JVS-N47-AOR',[],model),undefined);
 assert.equal(follow('Yes',[],asked('Do you need OEM?')),'OEM/ODM');
 assert.equal(follow('Yes',[previous('Support')],asked('Do you need OEM?')),undefined);
 assert.equal(follow('100',[],asked('How many units do you need?')),'Purchase');
 assert.equal(follow('2',[],asked('How many units do you need?')),undefined);
});

test('a generic product fragment keeps the same menu until there is a real request',()=>{
 for(const advertisement of [false,true]){
  for(const input of ['Solar CCTV','IP CAMERA','Cctv Camera','太阳能监控']){
   const r=route(input,{advertisement});
   assert.equal(r.reason.kind,'product_clarify');
   assert.equal(r.plan.mediaId,'');assert.ok(r.plan.menu);assert.ok(r.plan.reply);
   assert.equal(semanticMode(matcher,input,clock,r.reason,true),'');
   const follow=route(input,{state:r.plan.state,first:false});
   assert.equal(follow.plan.reply,'');assert.equal(follow.plan.mediaId,'');
   assert.equal(route('2',{state:r.plan.state,first:false}).match.intent,'Distributor');
  }
 }
 assert.equal(route('I want to buy a solar camera').match.intent,'Purchase');
 assert.equal(route('My IP camera is not working').match.intent,'Support');
});
test('image and transcript followups cannot inherit an intervening staff turn or a stale upload',()=>{
 const img=previous('','',10000,{media:true,mediaType:'image',state:'paused'});
 const voice=previous('','My camera',20000,{media:true,mediaType:'audio',state:'paused'});
 for(const prior of [img,voice]){
  assert.equal(follow('How much for this one?',[prior]),'Purchase');
  assert.equal(follow('Can you put our logo on this?',[prior]),'OEM/ODM');
  assert.equal(follow('How many megapixels?',[prior]),'Technical parameter inquiry');
  assert.equal(follow('Still not working',[prior]),'Support');
  assert.equal(follow('How much for this one?',[prior],asked('Which item?')),undefined);
  assert.equal(follow('How much for this one?',[{...prior,received:clock-120000}]),undefined);
 }
 assert.equal(follow('How much for this one?',[{...voice,body:''}]),undefined);
});