'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateRules,compileRules}=require('../src/rules.cjs');
const {routeIntent,routeMedia,language}=require('../src/intent-menu.cjs');
const {createReception}=require('../src/whatsapp.cjs');
const clock=1800000000000,account='12345';
const raw={id:'purchase',intent:'Purchase',keywords:['price'],priority:1,mode:'contains',reply:'Welcome',steps:[{field:'Product',question:'Product?',type:'choice',choices:['Camera','NVR'],branches:[{answer:'Camera',target:'@end'}]},{field:'Quantity',question:'Quantity?',type:'number'}],completion:'Thanks',locales:{zh:{label:'采购',reply:'您好',completion:'感谢咨询',steps:[{field:'Product',question:'请选择产品',choices:['摄像机','录像机']},{field:'Quantity',question:'需要多少台？'}]},es:{label:'Compra',reply:'Hola',completion:'Gracias',steps:[{field:'Product',question:'¿Qué producto?',choices:['Cámara','NVR']},{field:'Quantity',question:'¿Cuántos?'}]}}};
test('localized menu, reply, questions, canonical choices and completion',()=>{
 const m=compileRules(validateRules([raw])),opts={first:true,clock,account};
 const menu=routeIntent(m,'您好',opts);assert.match(menu.plan.reply,/1\. 采购/);
 const a=routeIntent(m,'1',{state:menu.plan.state,clock,account});assert.match(a.plan.reply,/您好\n\n请选择产品/);
 const b=routeIntent(m,'录像机',{state:a.plan.state,clock,account});assert.equal(b.plan.reply,'需要多少台？');assert.equal(b.plan.fields[0].value,'NVR');
 const c=routeIntent(m,'4',{state:b.plan.state,clock,account});assert.equal(c.plan.reply,'感谢咨询');assert.equal(c.plan.fields[1].value,'4');
 const es=routeIntent(m,'precio',opts);assert.match(es.plan.reply,/¿Qué producto/);const end=routeIntent(m,'Cámara',{state:es.plan.state,clock,account});assert.equal(end.plan.done,true);assert.equal(end.plan.fields[0].value,'Camera');assert.equal(end.plan.reply,'Gracias');
 const en=routeIntent(m,'price',opts);assert.match(en.plan.reply,/Welcome/);
 assert.match(routeMedia(m,{account,clock,previousLanguage:'zh'},'audio').plan.reply,/语音/);
 assert.equal(language('4','es'),'es');
});
test('invalid locales are rejected and original rules stay compatible',()=>{
 assert.throws(()=>validateRules([{...raw,locales:{xx:{reply:'x'}}}]),/多语言/);
 assert.throws(()=>validateRules([{...raw,locales:{zh:{steps:[{field:'Product',choices:['摄像机']}]}}}]),/数量/);
 assert.equal(validateRules([{...raw,locales:undefined}])[0].locales,undefined);
});
test('customer language is remembered after a completed flow',async()=>{
 const rule={...raw,steps:[],locales:{es:{reply:'Gracias por su consulta'},zh:{reply:'感谢咨询'}}};
 const calls=[],s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({kind:'native',phone:account,enabled:true,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>validateRules([rule])});
 try{
  for(const [id,text] of [['a','precio'],['b','price']]){
   s.enqueue([{id,from:'123456789',name:'Customer',text,timestamp:clock}]);for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);
  }
  assert.equal(calls[0],'Gracias por su consulta');assert.equal(s.conversation('123456789').customer.language,'es');
 }finally{s.close();}
});

test('disabled account records language without a live account or flow',()=>{
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 try{s.enqueue([{id:'disabled',from:'123456789',name:'Customer',text:'Bonjour',timestamp:clock}]);assert.equal(s.conversation('123456789').customer.language,'fr');assert.equal(s.summary().messages[0].state,'disabled');assert.equal(s.diagnostics().length,0);}finally{s.close();}
});
test('choice matching prioritizes the displayed language',()=>{
 const {choiceValue}=require('../src/localization.cjs');
 const step={field:'Product',choices:['A','B']},rule={locales:{es:{steps:[{field:'Product',choices:['Uno','Dos']}]},fr:{steps:[{field:'Product',choices:['Deux','Uno']}]}}};
 assert.equal(choiceValue(rule,step,'Uno','es','es'),'A');
 assert.equal(choiceValue(rule,step,'Uno','fr','es'),'A');
 assert.equal(choiceValue(rule,step,'Uno','en','en'),null);
});
test('simulation remembers language beyond completed replies',()=>{
 const {simulate}=require('../src/reception-tools.cjs');
 const turns=simulate([{...raw,steps:[],locales:{es:{reply:'Gracias'}}}],['precio','price']);
 assert.deepEqual(turns.map(t=>[t.language,t.reply]),[['es','Gracias'],['es','Gracias']]);
});

test('grouped multilingual greeting preserves customer language before a language-neutral product request',async()=>{
 const calls=[],rule={...raw,steps:[],locales:{es:{reply:'Gracias'},ms:{reply:'Terima kasih'},vi:{reply:'Cảm ơn'}}};
 const s=createReception({file:':memory:',now:()=>clock,burstDelayMs:1000,getSettings:()=>({kind:'native',phone:account,enabled:true,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push({to,text});return {ok:true,id:'out'+calls.length};}}),getRules:()=>validateRules([rule])});
 try{
  for(const [index,greeting,expected] of [[1,'Hola','Gracias'],[2,'Selamat pagi','Terima kasih'],[3,'Xin chào','Cảm ơn']]){
   const from='12345678'+index;
   s.enqueue([{id:'hello'+index,from,name:'Customer',text:greeting,timestamp:clock},{id:'price'+index,from,name:'Customer',text:'price',timestamp:clock}]);
   for(let j=0;j<100&&!s.idle();j++)await new Promise(r=>setImmediate(r));
   assert.equal(s.idle(),true);assert.deepEqual(calls.at(-1),{to:from,text:expected});
   assert.equal(s.conversation(from).inbound.find(m=>m.id==='hello'+index).state,'grouped');
  }
  assert.equal(calls.length,3);
 }finally{s.close();}
});

test('built-in technical support responds directly in supported languages and retains exact supplied English copy',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const ui=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
 const {templateLocaleCopy,supportReplies}=require('../src/sales-templates.js');
 const source=ui.slice(ui.indexOf('const customizationCopy='),ui.indexOf('function fillTemplateLocales('));
 const template=new Function('templateLocaleCopy','supportReplies',source+';return supportTemplate;')(templateLocaleCopy,supportReplies);
 const [rule]=validateRules([template('support')]),matcher=compileRules([rule]);
 assert.deepEqual(rule.keywords,['support','broken','warranty','reset','password','unbind']);
 assert.deepEqual(rule.steps,[]);assert.equal(rule.handoff,false);
 assert.equal(rule.reply,'You can add Whatsapp technical support:+86 136 9860 6826,he will help you solve it.');
 for(const [message,lang] of [['support','en'],['broken','en'],['warranty','en'],['reset','en'],['password','en'],['unbind','en'],['忘记密码','zh'],['kata laluan','ms'],['kata sandi','id'],['mật khẩu','vi'],['contraseña','es'],['mot de passe','fr'],['senha','pt'],['كلمة المرور','ar']]){
  const result=routeIntent(matcher,message,{first:true,clock,account});
  assert.equal(language(message),lang,message);assert.equal(result.rule.id,'support',message);assert.equal(result.plan.done,true);assert.equal(result.plan.reply,lang==='en'?rule.reply:rule.locales[lang].reply);assert.match(result.plan.reply,/\+86 136 9860 6826/);
 }
 assert.equal(compileRules(validateRules([{...rule,keywords:['price']}])).direct('password'),null);
});
test('brand uses a single valid PNG asset',()=>{
 const data=require('../src/brand.cjs');assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(data.readUInt32BE(16),128);assert.equal(data.readUInt32BE(20),128);
});

test('purchase, distributor and catalogue templates detect local intent and reply in the detected language',()=>{
 const fs=require('node:fs'),path=require('node:path'),ui=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
 const {stepsFor,templateLocales}=require('../src/sales-templates.js');
 const code=ui.slice(ui.indexOf('function fillTemplateLocales('),ui.indexOf("$('add-templates').onclick="));
 const fillTemplateLocales=new Function(code+';return fillTemplateLocales;')();
 const definitions=[['Purchase',['buy','purchase','price','quotation']],['Distributor',['distributor','dealer','reseller']],['Catalog',['catalog','brochure','datasheet']]];
 const configured=validateRules(definitions.map(([intent,keywords])=>({...raw,id:intent,intent,keywords,reply:intent==='Catalog'?'Thank you. Our team will follow up.':'Thank you for contacting us.',completion:'Thank you. Our team will follow up.',steps:stepsFor(intent),locales:templateLocales(intent)})));
 const matcher=compileRules(configured);
 for(const [message,lang,intent] of [
 ['报价','zh','Purchase'],['代理合作','zh','Distributor'],['规格书','zh','Catalog'],
 ['sebut harga','ms','Purchase'],['pengedar','ms','Distributor'],['helaian data','ms','Catalog'],
 ['penawaran harga','id','Purchase'],['distribusi','id','Distributor'],['lembar data','id','Catalog'],
 ['mua hàng','vi','Purchase'],['đại lý','vi','Distributor'],['danh mục sản phẩm','vi','Purchase'],
 ['precio','es','Purchase'],['distribución','es','Distributor'],['folleto','es','Purchase'],
 ['devis','fr','Purchase'],['distributeur','fr','Distributor'],['fiche technique','fr','Catalog'],
 ['cotação','pt','Purchase'],['distribuição','pt','Distributor'],['folheto','pt','Purchase'],
 ['السعر','ar','Purchase'],['موزع','ar','Distributor'],['ورقة المواصفات','ar','Catalog']
 ]){
  assert.equal(language(message),lang,message);
  const result=routeIntent(matcher,message,{first:true,clock,account});
  assert.equal(result.rule?.id,intent,message);
  const expected=result.rule.locales[lang];assert.ok(result.plan.reply.startsWith(expected.reply),message);
  if(expected.steps.length)assert.ok(result.plan.reply.includes(expected.steps[0].question),message);else assert.equal(result.plan.mediaId,'');
 }
 assert.equal(language('catálogo','pt'),'pt');assert.equal(language('catálogo','es'),'es');assert.equal(language('katalog','ms'),'ms');
 const edited={locales:{fr:{reply:'Bonjour personnalisé',steps:[{field:'Product',question:'Votre produit ?'}]}}};
 const defaults=templateLocales('Purchase',['Product','Quantity','Country']);
 fillTemplateLocales(edited,defaults);assert.equal(edited.locales.fr.reply,'Bonjour personnalisé');assert.equal(edited.locales.fr.steps[0].question,'Votre produit ?');assert.equal(edited.locales.fr.steps.length,2);assert.ok(edited.locales.vi.reply);
});

test('Bengali and Nepali business templates and localized quantities',()=>{
 const fs=require('node:fs'),path=require('node:path'),ui=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
 const {templateLocaleCopy,templateLocales,supportReplies}=require('../src/sales-templates.js');
 const code=ui.slice(ui.indexOf('const customizationCopy='),ui.indexOf('function fillTemplateLocales('));
 const supportTemplate=new Function('templateLocaleCopy','supportReplies',code+';return supportTemplate;')(templateLocaleCopy,supportReplies);
 const make=(intent,keywords,fields)=>({...raw,id:intent,intent,keywords,steps:fields.map(field=>({field,question:field+'?',type:field==='Quantity'?'number':'text'})),locales:Object.fromEntries(Object.entries(templateLocales(intent)).map(([lang,l])=>[lang,{...l,steps:fields.map(field=>({field,question:templateLocaleCopy[lang][6+['Product','Quantity','Country','Company'].indexOf(field)]}))}]))});
 const matcher=compileRules(validateRules([make('Purchase',['price','buy'],['Quantity']),make('Distributor',['dealer'],['Company']),make('Catalog',['catalog'],['Product']),supportTemplate('Support')]));
 for(const [message,lang,intent] of [['দাম','bn','Purchase'],['ডিলার','bn','Distributor'],['ক্যাটালগ','bn','Purchase'],['পাসওয়ার্ড','bn','Support'],['मूल्य','ne','Purchase'],['वितरक','ne','Distributor'],['क्याटलग','ne','Purchase'],['पासवर्ड','ne','Support'],['كلمة المرور','ar','Support']]){
  assert.equal(language(message),lang);const route=routeIntent(matcher,message,{first:true,clock,account});
  assert.equal(route.rule.id,intent,message);assert.ok(route.plan.reply.startsWith(route.rule.locales[lang].reply),message);
 }
 for(const [text,number] of [['দাম','৪ টি'],['मूल्य','४ वटा'],['السعر','٤ وحدات']]){
  const a=routeIntent(matcher,text,{first:true,clock,account}),b=routeIntent(matcher,number,{state:a.plan.state,clock,account});
  assert.equal(b.plan.fields[0].value,'4',number);assert.equal(b.plan.done,true);
 }
});
test('advertisement sends one focused sales question and recognizes explicit distributor or support requests',()=>{
 const purchase={...raw,id:'purchase',intent:'Purchase'},partner={...raw,id:'partner',intent:'Dealer',keywords:['dealer'],steps:[],locales:undefined},support={...raw,id:'support',intent:'Support',keywords:['password'],steps:[],locales:undefined},catalog={...raw,id:'catalog',intent:'Catalog',keywords:['catalog'],steps:[],locales:undefined};
 const m=compileRules(validateRules([purchase,partner,support,catalog])),opts={advertisement:true,first:true,clock,account};
 assert.equal(routeIntent(m,'dealer',opts).rule.id,'partner');
 assert.equal(routeIntent(m,'password',opts).rule.id,'support');
 assert.equal(routeIntent(m,'price',opts).rule.id,'purchase');
 const a=routeIntent(m,'Hi',opts);assert.equal(a.reason.kind,'ad_choice');assert.equal(a.plan.state.menu.length,2);assert.doesNotMatch(a.plan.reply,/Support|Catalog/);
 assert.equal(routeIntent(m,'2',{state:a.plan.state,clock,account}).rule.id,'partner');
 assert.equal(routeIntent(m,'dealer',{state:a.plan.state,clock,account}).rule.id,'partner');
 assert.equal(routeIntent(m,'Hi',{first:true,clock,account}).plan.state.menu.length,4);
 assert.equal(routeIntent(compileRules(validateRules([purchase])),'Hi',opts).rule.id,'purchase');
 assert.equal(routeIntent(compileRules(validateRules([support])),'Hi',opts),null);
});

test('ad clarification labels are localized even for custom rules without translated labels',()=>{
 const p={...raw,id:'p',intent:'My sales',adRole:'purchase',steps:[],locales:undefined},d={...raw,id:'d',intent:'My partner',adRole:'distributor',keywords:['dealer'],steps:[],locales:undefined};
 const m=compileRules(validateRules([p,d]));
 for(const [greeting,lang,numeral] of [['হ্যালো','bn','২'],['नमस्ते','ne','२'],['مرحبا','ar','٢']]){
  const a=routeIntent(m,greeting,{advertisement:true,first:true,clock,account});
  assert.equal(a.reason.kind,'ad_choice');assert.equal(a.plan.state.lang,lang);assert.doesNotMatch(a.plan.reply,/My sales|My partner/);
  assert.equal(routeIntent(m,numeral,{state:a.plan.state,clock,account}).rule.id,'d');
 }
 const turns=require('../src/reception-tools.cjs').simulate([p,d],['Hi','2'],{advertisement:true});assert.equal(turns[0].reason.kind,'ad_choice');assert.equal(turns[1].intent,'My partner');
});

test('product-only requests bypass directory and keep the supplied product',()=>{
 const rule={...raw,id:'p',intent:'Purchase',steps:[{field:'Product',question:'Product?',type:'text'},{field:'Quantity',question:'Quantity?',type:'number'},{field:'Country',question:'Country?',type:'text'}],locales:undefined};
 const m=compileRules(validateRules([rule]));
 const a=routeIntent(m,'Solar CCTV',{first:true,clock,account,phoneCountry:'尼泊尔'});
 assert.equal(a.reason.kind,'product');assert.equal(a.plan.fields[0].value,'Solar CCTV');assert.equal(a.plan.state.index,1);
 const b=routeIntent(m,'4',{state:a.plan.state,clock,account,phoneCountry:'尼泊尔'});assert.equal(b.plan.done,true);assert.equal(b.plan.fields.at(-1).value,'尼泊尔');
 const c=routeIntent(m,'4',{state:a.plan.state,clock,account});assert.equal(c.plan.state.index,2);
});
test('legacy native captions and image types remain recognizable',()=>{
 const {captionText,mediaKind,unwrapMessage}=require('../src/inbound-media.cjs');
 const a={kind:'imageMessage',provider:'native',raw:JSON.stringify({message:{ephemeralMessage:{message:{imageMessage:{caption:'Here is my menu'}}}}})};
 assert.equal(mediaKind(a),'image');assert.equal(captionText('',a),'Here is my menu');assert.equal(unwrapMessage({ephemeralMessage:{message:{viewOnceMessage:{message:{imageMessage:{}}}}}}),null);
});

test('OEM/ODM template remains independently selectable and localized',()=>{
 const fs=require('node:fs'),path=require('node:path'),ui=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
 const {templateLocaleCopy,supportReplies}=require('../src/sales-templates.js');
 const source=ui.slice(ui.indexOf('const customizationCopy='),ui.indexOf('function fillTemplateLocales('));
 const make=new Function('templateLocaleCopy','supportReplies',source+';return customizationTemplate;')(templateLocaleCopy,supportReplies);
 const rule=validateRules([make('custom')])[0];
 assert.equal(rule.menu,true);assert.equal(Object.keys(rule.locales).length,10);
 const route=routeIntent(compileRules([rule]),'OEM',{first:true,clock,account,previousLanguage:'bn',advertisement:true});
 assert.equal(route.rule.id,'custom');assert.match(route.plan.reply,/কাস্টমাইজ/);
});

test('complete procurement project brief bypasses repetitive collection and is retained for sales',()=>{
 const p={...raw,id:'p',intent:'Purchase',keywords:['buy','purchase','price','quotation'],steps:[{field:'Product',question:'Product?',type:'text'},{field:'Quantity',question:'Quantity?',type:'number'}],handoff:true,locales:undefined};
 const c={...raw,id:'c',intent:'Catalog',keywords:['catalog'],steps:[],locales:undefined},s={...raw,id:'s',intent:'Support',keywords:['support'],steps:[],locales:undefined};
 const text='Dear Sales Team, we are an online marketplace looking for a manufacturer to support our large-scale CCTV procurement project. Our requirements:\n1. IP CCTV Cameras: 1000 units\n2. VMS\n3. NVR\nWe are interested in purchasing directly and would appreciate your product catalog and quotation for this project.';
 const matcher=compileRules(validateRules([p,c,s])),result=routeIntent(matcher,text,{first:true,clock,account});
 assert.equal(result.rule.id,'p');assert.equal(result.reason.kind,'project');assert.equal(result.plan.handoff,true);assert.equal(result.plan.fields[0].value,text);
 const excluded=compileRules(validateRules([{...p,exclusions:['solar']}]));
 assert.notEqual(routeIntent(excluded,'Solar CCTV',{first:true,clock,account})?.reason?.kind,'product');
});
