'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compileRules,validateRules,matchIntent}=require('../src/rules.cjs');
const {routeIntent}=require('../src/intent-menu.cjs');
const rule=(id,keywords,extra={})=>({id,intent:id,keywords,reply:'Reply '+id,priority:10,mode:'contains',...extra});
const rules=validateRules([rule('询价',['price']),rule('报价',['quotation']),rule('目录',['catalog']),rule('代理',['distributor']),rule('售后',['broken']),rule('问候',['hi']),rule('物流',['shipping'])]);
const matcher=compileRules(rules),clock=Date.now(),account='sales';
test('configured business keywords recognize common phrasing, languages and known spelling errors',()=>{
 const samples=[['How much for 4 cameras?','询价'],['What is your best PRCIE?','询价'],['¿Cuál es el precio?','询价'],['多少钱一台？','询价'],['发一下目录','目录'],['كم السعر؟','询价'],['RFQ please','报价'],['Send your catalogue please','目录'],['catlog please','目录'],['Can I become a dealer?','代理'],['My camera does not work','售后'],['shipping please','物流']];
 for(const [input,intent] of samples)assert.equal(matcher.direct(input)?.intent,intent,input);
 assert.equal(matcher.direct('this thing')?.intent,undefined);
 assert.equal(matcher.direct('priceless')?.intent,undefined);
 assert.equal(matcher.direct('shipping')?.intent,'物流');
 assert.equal(compileRules([rule('hi',['hi'])]).direct('shipping'),null);
 assert.equal(compileRules([rule('custom',['custom'])]).direct('how much'),null);
 assert.equal(compileRules([rule('quote',['询价'])]).direct('how much')?.id,'quote');
});
test('explicit refusals suppress only the rejected intent',()=>{
 for(const [input,intent] of [["I don't need a catalogue, how much?",'询价'],['Not interested in your catalog, price please','询价'],['不要目录，我想问价格','询价'],['No quiero catálogo, precio por favor','询价'],['I am not a dealer, send catalog','目录']])assert.equal(matcher.direct(input)?.intent,intent,input);
 assert.equal(matcher.direct('I do not want a catalog'),null);
 assert.equal(matcher.direct('catalog is nice; I need catalog')?.intent,'目录');
 assert.equal(matcher.direct('My camera does not work')?.intent,'售后');
});
test('exact mode, all-term mode, exclusions and priority remain deterministic',()=>{
 const exact=rule('exact',['price'],{mode:'exact'});
 assert.equal(matchIntent(' PRICE ',[exact])?.id,'exact');
 assert.equal(matchIntent('how much',[exact]),null);
 const all=rule('all',['camera','price'],{mode:'all',exclusions:['repair']});
 assert.equal(matchIntent('camera price',[all])?.id,'all');
 assert.equal(matchIntent('camera how much',[all]),null);
 assert.equal(matchIntent('camera price repair',[all]),null);
 assert.equal(matchIntent('pricing',[rule('price',['price'],{priority:100}),rule('pricing',['pricing'])])?.id,'pricing');
 assert.equal(matchIntent('price catalog',[rule('price',['price'],{priority:20}),rule('catalog',['catalog'])])?.id,'price');
 assert.equal(matchIntent('price',[rule('disabled',['price'],{enabled:false})]),null);
 assert.equal(matchIntent('price',[rule('closed',['price'],{schedule:{mode:'inside',zone:'UTC',days:[],start:'00:00',end:'23:59'}})]),null);
});
test('equally supported conflicting intents prompt the relevant menu rather than picking an arbitrary rule',()=>{
 const d=matcher.decide('price and catalog',clock);assert.equal(d.match,null);assert.deepEqual(d.candidates.map(x=>x.id),['询价','目录']);
 const prompt=routeIntent(matcher,'price and catalog',{first:true,clock,account});
 assert.equal(prompt.plan.menu,true);assert.deepEqual(prompt.plan.state.menu.map(x=>x.id),['询价','目录']);
 assert.match(prompt.plan.reply,/Which of these/);
 assert.equal(routeIntent(matcher,'2',{state:prompt.plan.state,clock,account}).rule.id,'目录');
 assert.equal(routeIntent(matcher,'how much',{state:prompt.plan.state,clock,account}).rule.id,'询价');
 const later=routeIntent(matcher,'price and catalog',{first:false,clock,account});assert.equal(later.plan.menu,true);
});
test('unknown intent retains existing directory fallback, and intent aliases cannot override an active flow',()=>{
 const unknown=routeIntent(matcher,'Good morning',{first:true,clock,account});assert.equal(unknown.plan.menu,true);
 const m=compileRules(validateRules([rule('purchase',['buy'],{steps:[{field:'product',question:'Product?',type:'text'}],completion:'Done'}),rule('price',['price'])]));
 const start=routeIntent(m,'buy',{first:true,clock,account});
 const follow=routeIntent(m,'price',{state:start.plan.state,clock:clock+1,account});assert.equal(follow.rule.id,'purchase');assert.equal(follow.plan.fields[0].value,'price');
});

test('match explanation reports actual configured keywords and aliases, not fabricated confidence',()=>{
 const a=routeIntent(matcher,'how much?',{first:true,clock,account});
 assert.deepEqual(a.reason,{kind:'match',evidence:[{keyword:'price',matched:'how much',kind:'alias'}]});
 const b=routeIntent(matcher,'price',{first:true,clock,account});
 assert.deepEqual(b.reason,{kind:'match',evidence:[{keyword:'price',matched:'price',kind:'literal'}]});
 const c=routeIntent(matcher,'price catalog',{first:true,clock,account});
 assert.deepEqual(c.reason,{kind:'conflict',candidates:['询价','目录']});
 assert.equal(routeIntent(matcher,'2',{state:c.plan.state,clock,account}).reason.kind,'selection');
 assert.equal(routeIntent(matcher,'good morning',{first:true,clock,account}).reason.kind,'directory');
});

test('explicit changes switch flows without consuming ordinary field answers',()=>{
 const m=compileRules(validateRules([rule('purchase',['buy'],{steps:[{field:'product',question:'Product?',type:'text'},{field:'quantity',question:'Quantity?',type:'number'}],completion:'Done'}),rule('support',['technical support']),rule('price',['price'])]));
 const started=routeIntent(m,'buy',{first:true,clock,account}),opts={state:started.plan.state,clock:clock+1,account};
 assert.equal(routeIntent(m,'price',opts).plan.fields[0].value,'price');
 assert.equal(routeIntent(m,'Actually I need a camera',opts).plan.fields[0].value,'Actually I need a camera');
 const changed=routeIntent(m,'Actually, I need technical support',opts);assert.equal(changed.rule.id,'support');assert.equal(changed.reason.kind,'switch');assert.equal(changed.reason.from,'purchase');
 assert.equal(routeIntent(m,'改为询价',opts).rule.id,'price');
 const unclear=routeIntent(m,'Instead, something else',opts);assert.equal(unclear.plan.invalid,true);assert.deepEqual(unclear.plan.fields,[]);
 const menu=routeIntent(m,'Back to menu',opts);assert.equal(menu.plan.menu,true);
 assert.equal(routeIntent(m,'2',{state:menu.plan.state,clock:clock+2,account}).rule.id,'support');
});
test('built-in guide localizes clear language cues, keeps configured labels, and remembers language in a menu',()=>{
 const m=compileRules(validateRules([rule('price',['price']),rule('support',['technical support'])]));
 for(const [input,lang,expected] of [['Hello','en',/Hello!/],['您好','zh',/您好/],['Hola','es',/¡Hola!/],['Bonjour','fr',/Bonjour/],['Olá','pt',/Olá/],['مرحبا','ar',/كيف يمكننا مساعدتك/]]){
  const a=routeIntent(m,input,{first:true,clock,account});assert.equal(a.plan.menu,true);assert.equal(a.plan.state.lang,lang);assert.match(a.plan.reply,expected);assert.match(a.plan.reply,/1\. price/);
  const retry=routeIntent(m,'99',{state:a.plan.state,clock:clock+1,account});assert.equal(retry.plan.state.lang,lang);
 }
 const custom=compileRules(validateRules([rule('price',['price']),rule('welcome',[],{mode:'welcome',reply:'Custom welcome'})]));
 assert.match(routeIntent(custom,'Hola',{first:true,clock,account}).plan.reply,/Custom welcome/);
});

test('Southeast Asian and additional Portuguese, Arabic and French aliases stay within configured intents',()=>{
 const m=compileRules(validateRules([rule('price',['price']),rule('quote',['quotation']),rule('catalog',['catalog']),rule('support',['technical support']),rule('shipping',['shipping']),rule('broken',['broken'])]));
 for(const [input,id] of [['berapa harga','price'],['cotação','quote'],['katalog produk','catalog'],['dukungan teknis','support'],['kos penghantaran','shipping'],['giá bao nhiêu','price'],['báo giá','quote'],['hỗ trợ kỹ thuật','support'],['không hoạt động','broken'],['quanto custa','price'],['cotação','quote'],['كم السعر','price'],['عرض سعر','quote'],['combien ça coûte','price']]){
  assert.equal(m.direct(input)?.id,id,input);
 }
 assert.deepEqual(m.decide('sebut harga',clock).candidates.map(x=>x.id),['price','quote']);
 assert.deepEqual(m.decide('penawaran harga',clock).candidates.map(x=>x.id),['price','quote']);
 for(const input of ['tidak mahu katalog','tidak mau katalog','không cần catalog','não quero catalog','لا أريد كتالوج'])assert.equal(m.direct(input),null,input);
 assert.equal(compileRules([rule('custom',['custom'])]).direct('berapa harga'),null);
});
test('localized built-in menus and media guidance retain Malay, Indonesian and Vietnamese language',()=>{
 const {routeMedia,callReply}=require('../src/intent-menu.cjs');
 const m=compileRules(validateRules([rule('price',['price']),rule('support',['technical support'])]));
 for(const [input,lang,prompt,media] of [['Selamat petang','ms',/Bagaimanakah/,/mesej suara/],['Selamat siang','id',/Apa yang bisa/,/pesan suara/],['Xin chào','vi',/Xin chào/,/tin nhắn thoại/]]){
  const a=routeIntent(m,input,{first:true,clock,account});assert.equal(a.plan.state.lang,lang);assert.match(a.plan.reply,prompt);
  assert.equal(routeIntent(m,'99',{state:a.plan.state,clock,account}).plan.state.lang,lang);
  assert.match(routeMedia(m,{state:a.plan.state,clock,account},'audio').plan.reply,media);
  assert.notEqual(callReply(lang),callReply('en'));
 }
});
