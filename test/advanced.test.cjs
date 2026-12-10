'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {validateRules}=require('../src/rules.cjs'),{simulate}=require('../src/reception-tools.cjs'),g=require('../src/gateway.cjs');
test('multi-turn attachments follow branches',()=>{
 const id=crypto.randomUUID(),other=crypto.randomUUID();
 const rules=validateRules([{id:'r',intent:'buy',mode:'contains',keywords:['buy'],priority:1,reply:'Hello',steps:[{field:'product',type:'choice',question:'Product?',choices:['A','B']},{field:'quantity',type:'number',question:'Quantity?',mediaId:id}],completion:'Done',completionMediaId:other}]);
 const turns=simulate(rules,['buy','1','10']);assert.equal(turns[1].mediaId,id);assert.equal(turns[2].mediaId,other);
});
test('gateway authenticates and only handles direct inbound text',async()=>{
 const secret='1234567890123456',p={event:'message',session:'default',payload:{id:'m1',from:'123456789@c.us',fromMe:false,body:'hi',timestamp:1800000000}};
 const raw=Buffer.from(JSON.stringify(p)),mac=crypto.createHmac('sha512',secret).update(raw).digest('hex');
 assert.equal(g.authenticated(raw,mac,'sha512',secret),true);assert.equal(g.authenticated(raw,mac,'sha256',secret),false);assert.equal(g.extract(p,'default')[0].from,'123456789');
 assert.equal(g.extract({...p,payload:{...p.payload,fromMe:true}},'default').length,0);assert.equal(g.extract({...p,payload:{...p.payload,from:'123@g.us'}},'default').length,0);
 const result=await g.send({port:3000,session:'default',key:'key'},'123456789','hello',async(url,options)=>{assert.equal(url,'http://127.0.0.1:3000/api/sendText');assert.equal(JSON.parse(options.body).chatId,'123456789@c.us');assert.equal(options.headers['X-Api-Key'],'key');return {ok:true,json:async()=>({id:'out'})};});assert.equal(result.id,'out');
});
