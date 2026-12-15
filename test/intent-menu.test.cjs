'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compileRules,validateRules}=require('../src/rules.cjs');
const {routeIntent}=require('../src/intent-menu.cjs'),{simulate}=require('../src/reception-tools.cjs'),{createReception}=require('../src/whatsapp.cjs');
const clock=Date.parse('2026-12-11T08:00:00Z'),account='12345';
const purchase={id:'purchase',intent:'Purchase',priority:20,mode:'contains',keywords:['price','buy'],reply:'Thank you.',steps:[{field:'Product',question:'Which product?',type:'text'},{field:'Quantity',question:'How many?',type:'number'}],completion:'Our team will follow up.',handoff:true};
const support={id:'support',intent:'Support',priority:10,mode:'contains',keywords:['warranty','broken'],reply:'Please describe the issue.'};
const welcome={id:'welcome',intent:'Welcome',priority:1,mode:'welcome',keywords:[],reply:'Welcome to our company.'};
const rules=validateRules([purchase,support,welcome]);
test('direct first message enters flow and unknown first message generates numbered directory',()=>{
 const m=compileRules(rules);
 const direct=routeIntent(m,'I need a price',{first:true,clock,account});
 assert.equal(direct.rule.id,'purchase');assert.match(direct.plan.reply,/Which product/);assert.equal(direct.plan.menu,undefined);
 const unknown=routeIntent(m,'Hello',{first:true,clock,account});
 assert.equal(unknown.plan.menu,true);assert.match(unknown.plan.reply,/Welcome to our company/);assert.match(unknown.plan.reply,/1\. Purchase\n2\. Support/);
 assert.equal(routeIntent(m,'２',{state:unknown.plan.state,clock,account}).rule.id,'support');
 assert.equal(routeIntent(m,'Purchase',{state:unknown.plan.state,clock,account}).rule.id,'purchase');
 assert.equal(routeIntent(m,'What is the price?',{state:unknown.plan.state,clock,account}).rule.id,'purchase');
 assert.equal(routeIntent(m,'9',{state:unknown.plan.state,clock,account}).plan.menu,true);
 assert.equal(routeIntent(m,'2',{state:unknown.plan.state,clock:clock+1800001,account}),null);
 assert.equal(routeIntent(m,'2',{state:unknown.plan.state,clock,account:'other'}),null);
});
test('disabled and hidden rules are omitted and stale directory selections never switch to another business',()=>{
 const original=routeIntent(compileRules(rules),'Hello',{first:true,clock,account}).plan.state;
 const updated=compileRules(validateRules([{...purchase,enabled:false},{...support,priority:30},welcome]));
 const result=routeIntent(updated,'1',{state:original,clock,account});
 assert.equal(result.plan.menu,true);assert.match(result.plan.reply,/1\. Support/);
 const hidden=compileRules(validateRules([{...purchase,menu:false},support,welcome]));
 assert.equal(routeIntent(hidden,'buy',{first:true,clock,account}).rule.id,'purchase');
 assert.doesNotMatch(routeIntent(hidden,'Hi',{first:true,clock,account}).plan.reply,/Purchase/);
});
test('directory simulation enters actual workflow and preserves answer handling',()=>{
 const turns=simulate(rules,['Hi','1','Camera','10','Hello']);
 assert.equal(turns[0].state,'directory');assert.equal(turns[1].intent,'Purchase');
 assert.equal(turns[2].reply,'How many?');assert.equal(turns[3].state,'handoff');
 assert.deepEqual(turns[3].fields,[{field:'Product',value:'Camera'},{field:'Quantity',value:'10'}]);assert.equal(turns[4].state,'paused');
});
test('real reception sends directory once and follows its selection without misclassifying customer',async()=>{
 const calls=[],phone='123456789',other='987654321';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push({to,text});return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 const msg=(id,from,text)=>({id,from,text,name:'Customer',timestamp:clock});
 const settle=async()=>{for(let i=0;i<40&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  s.enqueue([msg('m1',phone,'Hello'),msg('m2',other,'price')]);await settle();
  assert.equal(s.conversation(phone).customer.intent,'');assert.equal(s.conversation(other).customer.intent,'Purchase');
  assert.match(calls.find(c=>c.to===phone).text,/1\. Purchase/);assert.match(calls.find(c=>c.to===other).text,/Which product/);
  s.enqueue([msg('m3',phone,'1'),msg('m4',phone,'Camera'),msg('m5',phone,'10')]);await settle();
  assert.equal(s.conversation(phone).customer.intent,'Purchase');assert.equal(s.conversation(phone).customer.paused,1);
  assert.deepEqual(calls.filter(c=>c.to===phone).slice(1).map(c=>c.text),['Thank you.\n\nWhich product?','How many?','Our team will follow up.']);
 }finally{s.close();}
});

test('simulation and reception collect product plus quantity in one customer answer',async()=>{
 const input='5 MP 4 nos',turns=simulate(rules,['buy',input]);
 assert.equal(turns[1].state,'handoff');assert.deepEqual(turns[1].fields,[{field:'Product',value:'5 MP'},{field:'Quantity',value:'4'}]);
 const calls=[],phone='123456789';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 const settle=async()=>{for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  for(const [i,text] of ['buy',input].entries()){s.enqueue([{id:'combined'+i,from:phone,name:'Customer',text,timestamp:clock}]);await settle();}
  assert.deepEqual(calls,['Thank you.\n\nWhich product?','Our team will follow up.']);
  const c=s.summary().contacts[0];assert.equal(c.paused,1);assert.equal(c.completed,1);assert.deepEqual(JSON.parse(c.fields),turns[1].fields);
 }finally{s.close();}
});

test('initial matched requests prefill only explicit product and quantity and keep the configured greeting',()=>{
 const m=compileRules(rules),opts={first:true,clock,account};
 for(const input of ['Price for 5 MP 4 nos','How much for 16CH NVR 2 pcs?','Buy JVS-N47-AOR 12 units','5 MP 4 nos price please']){
  const route=routeIntent(m,input,opts);
  assert.equal(route.rule.id,'purchase',input);assert.equal(route.plan.done,true,input);
  assert.equal(route.plan.handoff,true);assert.equal(route.plan.fields.length,2);
  assert.equal(route.plan.reply,'Thank you.\n\nOur team will follow up.');
 }
 for(const input of ['Price for 4MP','Price for NVR 2-4 pcs','Price for USD 100','Price for NVR 2 pcs and DVR 4 pcs','Price for not NVR 4 pcs']){
  const route=routeIntent(m,input,opts);assert.equal(route.plan.done,false,input);assert.deepEqual(route.plan.fields,[],input);assert.match(route.plan.reply,/Which product/);
 }
 const three=compileRules(validateRules([{...purchase,steps:[...purchase.steps,{field:'Country',type:'text',question:'Which country?'}]}]));
 const partial=routeIntent(three,'Price for 5 MP 4 nos',opts);
 assert.equal(partial.plan.state.index,2);assert.match(partial.plan.reply,/Which country/);
 assert.equal(routeIntent(three,'Malaysia',{state:partial.plan.state,clock,account}).plan.fields[2].value,'Malaysia');
 const attachment=compileRules(validateRules([{...purchase,steps:[{...purchase.steps[0],mediaId:'01234567-89ab-cdef-0123-456789abcdef'},purchase.steps[1]]}]));
 const kept=routeIntent(attachment,'Price for 5 MP 4 nos',opts);
 assert.equal(kept.plan.state.index,0);assert.ok(kept.plan.mediaId);
});
test('bare product and quantity waits for directory choice, survives invalid number, and is never assigned to unrelated flows',()=>{
 const m=compileRules(rules),opts={first:true,clock,account};
 const initial=routeIntent(m,'5 MP 4 nos',opts);
 assert.equal(initial.plan.menu,true);assert.deepEqual(initial.plan.fields,[]);
 const retry=routeIntent(m,'99',{state:initial.plan.state,clock,account});
 const purchaseRoute=routeIntent(m,'1',{state:retry.plan.state,clock,account});
 assert.equal(purchaseRoute.plan.done,true);assert.deepEqual(purchaseRoute.plan.fields,[{field:'Product',value:'5 MP'},{field:'Quantity',value:'4'}]);
 const other=routeIntent(m,'2',{state:initial.plan.state,clock,account});
 assert.equal(other.rule.id,'support');assert.deepEqual(other.plan.fields,[]);
 const changed=routeIntent(m,'Something else',{state:initial.plan.state,clock,account});
 const withoutDraft=routeIntent(m,'1',{state:changed.plan.state,clock,account});
 assert.equal(withoutDraft.plan.done,false);assert.deepEqual(withoutDraft.plan.fields,[]);
 const later=routeIntent(m,'1',{state:initial.plan.state,clock:clock+1800001,account});assert.equal(later,null);
});
test('first-message prefill is persisted and does not send intermediate questions',async()=>{
 const calls=[],phone='123456789';
 const service=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 try{
  service.enqueue([{id:'initial-purchase',from:phone,name:'Customer',text:'Price for 5 MP 4 nos',timestamp:clock}]);
  for(let i=0;i<100&&!service.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(service.idle(),true);assert.deepEqual(calls,['Thank you.\n\nOur team will follow up.']);
  const c=service.summary().contacts[0];assert.equal(c.completed,1);assert.equal(c.paused,1);
  assert.deepEqual(JSON.parse(c.fields),[{field:'Product',value:'5 MP'},{field:'Quantity',value:'4'}]);
 }finally{service.close();}
});

test('real reception exposes persisted decision evidence and collected fields without replaying or inventing history',async()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-trace-')),file=path.join(root,'messages.sqlite'),phone='123456789',calls=[];
 const make=()=>createReception({file,now:()=>clock,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 let service=make();
 try{
  for(const [i,text] of ['How much for 5 MP 4 nos?'].entries())service.enqueue([{id:'trace'+i,from:phone,name:'Customer',text,timestamp:clock}]);
  for(let i=0;i<100&&!service.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(service.idle(),true);
  const row=service.conversation(phone,true),trace=JSON.parse(row.inbound[0].decision_trace);
  assert.equal(trace.kind,'match');assert.equal(trace.intent,'Purchase');assert.deepEqual(trace.evidence,[{kind:'alias',keyword:'price',matched:'how much'}]);
  assert.deepEqual(JSON.parse(row.customer.fields),[{field:'Product',value:'5 MP'},{field:'Quantity',value:'4'}]);assert.equal(row.customer.completed,1);
  service.close();service=make();service.recover();
  assert.deepEqual(JSON.parse(service.conversation(phone,true).inbound[0].decision_trace),trace);assert.equal(calls.length,1);
 }finally{service.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('directory and unmatched decisions remain distinct from real customer intent',async()=>{
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false,phone:account}),getRules:()=>rules});
 try{
  s.enqueue([{id:'hello-trace',from:'123456789',name:'Customer',text:'Hello',timestamp:clock}]);
  for(let i=0;i<100&&!s.idle();i++)await new Promise(r=>setImmediate(r));
  const row=s.conversation('123456789',true);
  assert.equal(row.customer.intent,'');assert.equal(JSON.parse(row.inbound[0].decision_trace).kind,'directory');
  assert.deepEqual(JSON.parse(row.customer.fields),[]);
 }finally{s.close();}
});

test('standalone intent keyword confirms the purchase draft without overriding new request text',()=>{
 const m=compileRules(rules),opts={first:true,clock,account};
 const draft=routeIntent(m,'5 MP 4 nos',opts).plan.state;
 for(const input of ['price','buy','price?']){
  const result=routeIntent(m,input,{state:draft,clock,account});
  assert.equal(result.plan.done,true,input);
  assert.deepEqual(result.plan.fields,[{field:'Product',value:'5 MP'},{field:'Quantity',value:'4'}]);
 }
 assert.deepEqual(routeIntent(m,'Price for NVR 2 pcs',{state:draft,clock,account}).plan.fields,[{field:'Product',value:'NVR'},{field:'Quantity',value:'2'}]);
 const next=routeIntent(m,'price for 4MP',{state:draft,clock,account});assert.equal(next.plan.done,false);assert.deepEqual(next.plan.fields,[]);
 const other=routeIntent(m,'warranty',{state:draft,clock,account});assert.equal(other.rule.id,'support');assert.deepEqual(other.plan.fields,[]);
});

test('same configured question or completion text can advance distinct steps without disabling duplicate protection',async()=>{
 const repeated=validateRules([{...purchase,reply:'',steps:[{field:'First',type:'text',question:'Please specify.'},{field:'Second',type:'text',question:'Please specify.'}],completion:'Please specify.'}]);
 const calls=[],phone='123456789';
 const s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>repeated});
 try{
  for(const [index,text] of ['buy','first answer','second answer'].entries()){
   const msg={id:'same-question'+index,from:phone,name:'Customer',text,timestamp:clock};
   s.enqueue([msg,msg]);for(let k=0;k<100&&!s.idle();k++)await new Promise(r=>setImmediate(r));
   assert.equal(s.idle(),true);
  }
  assert.deepEqual(calls,['Please specify.','Please specify.','Please specify.']);
  const c=s.conversation(phone,true).customer;assert.equal(c.completed,1);assert.equal(c.paused,1);
  assert.deepEqual(JSON.parse(c.fields),[{field:'First',value:'first answer'},{field:'Second',value:'second answer'}]);
 }finally{s.close();}
});

test('explicit multiline product, quantity and country skip only configured compatible fields',()=>{
 const three=validateRules([{...purchase,steps:[...purchase.steps,{field:'Country',type:'text',question:'Which country?'}]}]);
 const m=compileRules(three),opts={first:true,clock,account};
 for(const text of ['Price\n5 MP\n4 nos\nCountry: Malaysia','Buy NVR 2 pcs; 国家：马来西亚']){
  const r=routeIntent(m,text,opts);assert.equal(r.plan.done,true,text);assert.equal(r.plan.fields.length,3);assert.doesNotMatch(r.plan.reply,/Which country/);
 }
 const noCountry=routeIntent(m,'Price for NVR 2 pcs\nMalaysia',opts);assert.equal(noCountry.plan.fields.length,0);
 const media=compileRules(validateRules([{...three[0],steps:three[0].steps.map((s,i)=>i===2?{...s,mediaId:'01234567-89ab-cdef-0123-456789abcdef'}:s)}]));
 const r=routeIntent(media,'Price\nNVR\n2 pcs\nCountry: Malaysia',opts);assert.equal(r.plan.fields.length,2);assert.equal(r.plan.state.index,2);assert.ok(r.plan.mediaId);
});
test('queued initial purchase fragments keep original messages and send one reply',async()=>{
 const three=validateRules([{...purchase,steps:[...purchase.steps,{field:'Country',type:'text',question:'Which country?'}]}]),calls=[],phone='123456789';
 const service=createReception({file:':memory:',now:()=>clock,burstDelayMs:1000,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>three});
 try{
  const texts=['Price','5 MP','4 nos','Country: Malaysia'];
  const messages=texts.map((text,i)=>({id:'burst'+i,from:phone,name:'Customer',text,timestamp:clock}));
  service.enqueue(messages);
  for(let i=0;i<100&&!service.idle();i++)await new Promise(r=>setImmediate(r));
  assert.equal(service.idle(),true);assert.deepEqual(calls,['Thank you.\n\nOur team will follow up.']);
  const c=service.conversation(phone,true);assert.equal(c.customer.completed,1);assert.equal(c.inbound.filter(m=>m.state==='grouped').length,3);
  for(const msg of messages)assert.equal(c.inbound.find(m=>m.id===msg.id).body,msg.text);
  assert.deepEqual(JSON.parse(c.customer.fields),[{field:'Product',value:'5 MP'},{field:'Quantity',value:'4'},{field:'Country',value:'Malaysia'}]);
  service.enqueue(messages);assert.equal(calls.length,1);
 }finally{service.close();}
});

test('explicit product-only purchase requests ask for quantity, not product',()=>{
 const m=compileRules(rules),opts={first:true,clock,account};
 for(const [input,product] of [['Price for NVR','NVR'],['Buy JVS-N47-AOR','JVS-N47-AOR'],['Price for 5 MP camera','5 MP camera']]){
  const r=routeIntent(m,input,opts);
  assert.equal(r.plan.state.index,1,input);assert.deepEqual(r.plan.fields,[{field:'Product',value:product}]);
  assert.match(r.plan.reply,/How many/);assert.doesNotMatch(r.plan.reply,/Which product/);
 }
 for(const input of ['Price for 4MP','Price for 16CH','Price for 4G','Price for USD 100','Price for not NVR','Price for NVR or DVR']){
  const r=routeIntent(m,input,opts);assert.equal(r.plan.state.index,0,input);assert.deepEqual(r.plan.fields,[],input);
 }
});
test('separate explicit product and count fragments are recognized without guessing ranges',()=>{
 const m=compileRules(rules),opts={first:true,clock,account};
 for(const text of ['Price\nNVR\n4','Price\nNVR\nQty: 4','Buy JVS-N47-AOR\nQuantity: 4']){
  const r=routeIntent(m,text,opts);assert.equal(r.plan.done,true,text);assert.equal(r.plan.fields[1].value,'4');
 }
 for(const text of ['Price\n4MP\n4','Price\nNVR\n4-8','Price\nNVR\nUSD 4']){
  const r=routeIntent(m,text,opts);assert.equal(r.plan.done,false,text);
 }
});
test('separately delivered product and count within one hold window produce one reply',async()=>{
 const calls=[],phone='123456789';
 const service=createReception({file:':memory:',now:()=>clock,burstDelayMs:50,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 try{
  const msg=(id,text)=>({id,from:phone,name:'Customer',text,timestamp:clock});
  service.enqueue([msg('partial1','Price'),msg('partial2','NVR')]);
  assert.equal(calls.length,0);
  service.enqueue([msg('partial3','Qty: 4')]);
  for(let i=0;i<50&&(!calls.length||!service.idle());i++)await new Promise(r=>setTimeout(r,10));
  assert.deepEqual(calls,['Thank you.\n\nOur team will follow up.']);
  assert.deepEqual(JSON.parse(service.conversation(phone).customer.fields),[{field:'Product',value:'NVR'},{field:'Quantity',value:'4'}]);
 }finally{service.close();}
});

test('returning customers reuse enabled identity fields but never old purchase details',async()=>{
 let now=clock;const calls=[],phone='123456789';
 const configured=validateRules([{...purchase,steps:[...purchase.steps,{field:'Country',question:'Which country?',type:'text',reuseKnown:true},{field:'Company',question:'Which company?',type:'text',reuseKnown:true}]}]);
 const s=createReception({file:':memory:',now:()=>now,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>configured});
 let id=0;const send=async(text)=>{s.enqueue([{id:'known'+(++id),from:phone,name:'Customer',text,timestamp:now}]);for(let k=0;k<100&&!s.idle();k++)await new Promise(r=>setImmediate(r));assert.equal(s.idle(),true);};
 try{
  await send('Price for NVR 2 pcs');assert.match(calls.at(-1),/Which country/);
  await send('Malaysia');await send('Example Trading');assert.equal(s.conversation(phone).customer.completed,1);
  const saved=JSON.parse(s.conversation(phone).customer.known_customer);assert.equal(saved.country.value,'Malaysia');assert.equal(saved.company.value,'Example Trading');
  now+=86400000;s.pause(phone,false);
  await send('Price for 5 MP camera');assert.match(calls.at(-1),/How many/);await send('8');
  const c=s.conversation(phone).customer;assert.equal(c.completed,1);assert.deepEqual(JSON.parse(c.fields),[{field:'Product',value:'5 MP camera'},{field:'Quantity',value:'8'},{field:'Country',value:'Malaysia'},{field:'Company',value:'Example Trading'}]);assert.equal(calls.at(-1),'Our team will follow up.');
  assert.deepEqual(JSON.parse(c.known_customer),saved);
  now=clock+31*86400000;s.pause(phone,false);await send('Price for NVR 9 pcs');assert.match(calls.at(-1),/Which country/);
 }finally{s.close();}
});
test('identity reuse requires explicit rule opt-in, skips no attachment and preserves fresh identity information',()=>{
 const {reuseKnown,start}=require('../src/flows.cjs'),known={country:{value:'Malaysia',at:clock},company:{value:'Example Trading',at:clock}};
 const r=validateRules([{...purchase,steps:[{field:'Country',type:'text',question:'Which country?',reuseKnown:true}]}])[0];
 assert.equal(reuseKnown(r,start(r,clock,account,'en'),known,clock).done,true);
 assert.equal(reuseKnown(r,start(r,clock,account,'en'),known,clock,'Country: Vietnam').done,false);
 assert.equal(reuseKnown(r,start(r,clock,account,'en'),known,clock+31*86400000).done,false);
 const disabled=validateRules([{...r,steps:[{...r.steps[0],reuseKnown:false}]}])[0];
 assert.equal(reuseKnown(disabled,start(disabled,clock,account,'en'),known,clock).done,false);
 for(const step of [{field:'Quantity',type:'number',question:'Quantity?'},{field:'Destination country',type:'text',question:'Destination?'},{field:'Country',type:'text',question:'Country?',mediaId:'01234567-89ab-cdef-0123-456789abcdef'}]){
  assert.throws(()=>validateRules([{...r,steps:[{...step,reuseKnown:true}]}]),/复用客户资料/);
 }
});

test('new identity statement prevents stale reuse throughout the current flow',()=>{
 const {reuseKnown,start,advance}=require('../src/flows.cjs');
 const rule=validateRules([{...purchase,steps:[...purchase.steps,{field:'Country',type:'text',question:'Which country?',reuseKnown:true}]}])[0],known={country:{value:'Malaysia',at:clock}};
 const a=reuseKnown(rule,start(rule,clock,account,'en'),known,clock,'Price; Country: Vietnam');
 assert.equal(a.state.noReuseKnown,true);
 const b=advance(rule,a.state,'NVR',clock),c=reuseKnown(rule,advance(rule,b.state,'4',clock),known,clock,'4');
 assert.equal(c.done,false);assert.equal(c.reply,'Which country?');
});

test('greetings during active collection do not become customer answers',()=>{
 const m=compileRules(rules),a=routeIntent(m,'buy',{first:true,clock,account});
 for(const text of ['Hello','您好','Bonjour']){
  const next=routeIntent(m,text,{state:a.plan.state,clock:clock+1,account});
  assert.equal(next.rule.id,'purchase');assert.equal(next.plan.invalid,true);
  assert.equal(next.plan.state.index,a.plan.state.index);assert.deepEqual(next.plan.fields,a.plan.fields);
 }
});

test('explicit company email requests are answered directly across supported languages without consuming active fields',()=>{
 const m=compileRules(rules),opts={first:true,clock,account};
 for(const text of ['Email','Your email address?','Can you send me your email?','请问你们的邮箱','Votre courriel','Correo electrónico','Seu e-mail','Alamat emel','Alamat email','Địa chỉ email','البريد الإلكتروني','ইমেইল ঠিকানা','इमेल ठेगाना']){
  const r=routeIntent(m,text,opts);assert.equal(r?.plan.reply,'info@jovision.com',text);assert.equal(r.reason.kind,'email');
 }
 const active=routeIntent(m,'buy',opts).plan.state;
 const r=routeIntent(m,'Your email?',{...opts,state:active});assert.deepEqual(r.plan.state,active);assert.deepEqual(r.plan.fields,[]);
 for(const text of ['my email is me@example.com','email not working','I do not want your email','buy email cameras'])assert.notEqual(routeIntent(m,text,opts)?.reason?.kind,'email',text);
});

test('catalogue product categories and concrete product counts enter purchase without a directory',()=>{
 const m=compileRules(rules),opts={first:true,clock,account};
 for(const product of ['Solar CCTV','ColorNext Pro','OculiNext','GreenNext','AI PoE Switch','VMS Server','LCD Video Wall Monitor','HD Analog Camera','Long Range Thermal Camera','LPR Camera','Fire Detection Camera','JVS-N47-AOR','JVS-ND7932-HV','JVS-S10-8P-120W','JVS-60W30AH-12V&5V']){
  const route=routeIntent(m,product,opts);
  assert.equal(route.rule.id,'purchase',product);assert.equal(route.reason.kind,'product',product);
  assert.deepEqual(route.plan.fields,[{field:'Product',value:product}],product);
  assert.match(route.plan.reply,/How many/);
 }
 for(const product of ['PoE Switch','JVS-N47-AOR','Thermal Camera']){
  const route=routeIntent(m,product+' 12 pcs',opts);
  assert.equal(route.rule.id,'purchase',product);assert.equal(route.plan.done,true);
  assert.deepEqual(route.plan.fields,[{field:'Product',value:product},{field:'Quantity',value:'12'}]);
 }
 for(const input of ['4MP','4G','AI','H.265+','5 MP 4 nos','switch','server','I do not want a camera']){
  assert.equal(routeIntent(m,input,opts).plan.menu,true,input);
 }
 assert.equal(routeIntent(m,'JVS-N47-AOR broken',opts).rule.id,'support');
});

test('explicit multi-product orders preserve every item and quantity and send the configured catalogue',()=>{
 const id='11111111-1111-4111-8111-111111111111';
 const m=compileRules(validateRules([{...purchase,completionMediaId:id},support,welcome]));
 const input='JVS-N47-AOR 12 pcs\nAI PoE Switch 4 pcs\nThermal Camera 2 units';
 const r=routeIntent(m,input,{first:true,clock,account});
 assert.equal(r.reason.kind,'product_list');assert.equal(r.plan.done,true);assert.equal(r.plan.handoff,true);assert.equal(r.plan.mediaId,id);
 assert.deepEqual(r.plan.fields,[{field:'Product',value:'JVS-N47-AOR × 12\nAI PoE Switch × 4\nThermal Camera × 2'},{field:'Quantity',value:'18'}]);
 const countryRule={...purchase,steps:[...purchase.steps,{field:'Country',question:'Which country?',type:'text'}],completionMediaId:id};
 const c=compileRules(validateRules([countryRule,support,welcome]));
 assert.equal(routeIntent(c,input,{first:true,clock,account}).plan.state.index,2);
 assert.equal(routeIntent(c,input,{first:true,clock,account,phoneCountry:'Malaysia'}).plan.mediaId,id);
 assert.equal(routeIntent(c,input+'\nCountry: Kenya',{first:true,clock,account}).plan.fields.at(-1).value,'Kenya');
 assert.notEqual(routeIntent(m,'4MP 2 pcs\n4G 3 pcs',{first:true,clock,account})?.reason?.kind,'product_list');
 assert.notEqual(routeIntent(m,'JVS-N47-AOR 12 pcs\nbroken camera',{first:true,clock,account})?.reason?.kind,'product_list');
});

test('polite acknowledgements in an active flow preserve fields and do not send a mechanical reply',()=>{
 const m=compileRules(rules),opts={first:true,clock,account},active=routeIntent(m,'buy',opts).plan.state;
 for(const input of ['Thank you','OK','Got it','谢谢','收到','Merci','Gracias','Obrigado','Terima kasih','Cảm ơn','شكرا','ধন্যবাদ','धन्यवाद']){
  const r=routeIntent(m,input,{...opts,state:active});assert.equal(r.reason.kind,'acknowledgement',input);assert.equal(r.plan.reply,'');assert.deepEqual(r.plan.state,active);assert.deepEqual(r.plan.fields,[]);
 }
 assert.equal(routeIntent(m,'NVR',{...opts,state:active}).plan.fields[0].value,'NVR');
});


test('semantic intent routes the original multilingual message without overriding local decisions or exclusions',()=>{
 const opts={first:true,clock,account,semanticIntent:'purchase'};
 const matcher=compileRules(rules);
 const result=routeIntent(matcher,'আমার কিছু দরকার',{...opts});
 assert.equal(result.reason.kind,'cloud_intent');assert.equal(result.rule.id,'purchase');assert.equal(result.plan.state.lang,'bn');
 const explicit=routeIntent(matcher,'camera broken',opts);assert.equal(explicit.rule.id,'support');assert.notEqual(explicit.reason.kind,'cloud_intent');
 const excluded=compileRules(validateRules([{...purchase,exclusions:['blocked']},support,welcome]));
 assert.notEqual(routeIntent(excluded,'blocked request',opts)?.reason?.kind,'cloud_intent');
 const tied=compileRules(validateRules([purchase,{...purchase,id:'other-purchase',intent:'Sales'},support,welcome]));
 assert.notEqual(routeIntent(tied,'unknown request',opts)?.reason?.kind,'cloud_intent');
});


test('greeting then explicit product and separate quantity produce one purchase reply without directory',async()=>{
 const calls=[],phone='123456789';
 const s=createReception({file:':memory:',now:()=>clock,burstDelayMs:50,getSettings:()=>({enabled:true,kind:'native',phone:account,nativeReady:()=>true,nativeSend:async(to,text)=>{calls.push(text);return {ok:true,id:'out'+calls.length};}}),getRules:()=>rules});
 try{
  const msg=(id,text)=>({id,from:phone,name:'Customer',text,timestamp:clock});
  s.enqueue([msg('hello','Hello')]);s.enqueue([msg('product','Solar CCTV'),msg('quantity','12 pcs')]);
  for(let i=0;i<100&&(!calls.length||!s.idle()||s.summary().messages.some(m=>m.state==='pending'));i++)await new Promise(r=>setTimeout(r,10));
  assert.deepEqual(calls,['Thank you.\n\nOur team will follow up.']);
  const c=s.conversation(phone,true);assert.deepEqual(JSON.parse(c.customer.fields),[{field:'Product',value:'Solar CCTV'},{field:'Quantity',value:'12'}]);assert.equal(c.inbound.find(m=>m.id==='hello').state,'grouped');assert.equal(c.inbound.find(m=>m.id==='quantity').state,'grouped');
 }finally{s.close();}
});


test('OEM semantics use only configured eligible customization rules and preserve explicit local choices',()=>{
 const oem={id:'custom',intent:'OEM/ODM',mode:'contains',priority:20,keywords:['oem'],reply:'Customization?',exclusions:['blocked']};
 const m=compileRules(validateRules([...rules,oem]));const opts={first:true,clock,account,semanticIntent:'oem'};
 assert.equal(routeIntent(m,'আমাদের কিছু বিশেষ দরকার',opts).rule.id,'custom');
 assert.notEqual(routeIntent(m,'blocked request',opts)?.reason?.kind,'cloud_intent');
 assert.equal(routeIntent(m,'buy',opts).rule.id,'purchase');
 assert.notEqual(routeIntent(compileRules(rules),'unresolved request',opts)?.reason?.kind,'cloud_intent');
});
