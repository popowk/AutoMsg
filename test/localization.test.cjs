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
