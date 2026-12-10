'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),g=require('../src/gateway.cjs'),{deliver}=require('../src/media.cjs');
test('gateway media delivery and LID',async()=>{
 const settings={kind:'gateway',gateway:{port:3000,session:'default',key:'key'}};
 for(const [kind,mime,endpoint] of [['image','image/png','sendImage'],['video','video/mp4','sendVideo'],['document','application/pdf','sendFile']]){
  const r=await deliver({settings,phone:'lid:123456789012345',text:'caption',asset:{kind,mime,name:'file',data:Buffer.from('asset')},fetchImpl:async(url,opt)=>{assert.equal(url,'http://127.0.0.1:3000/api/'+endpoint);assert.equal(JSON.parse(opt.body).chatId,'123456789012345@lid');assert.equal(JSON.parse(opt.body).file.data,'YXNzZXQ=');return {ok:true,json:async()=>({id:'out'})};}});assert.equal(r.id,'out');
 }
});
test('download stays on configured local gateway',async()=>{
 const row=g.extract({event:'message',session:'default',payload:{id:'a',from:'123456789012345@lid',fromMe:false,body:'caption',timestamp:1800000000,hasMedia:true,media:{url:'http://untrusted.example/api/files/photo.jpg',mimetype:'image/jpeg'}}},'default')[0];
 assert.equal(row.from,'lid:123456789012345');
 const r=await g.download({port:3001,key:'key'},row.attachment,async(url,opts)=>{assert.equal(url,'http://127.0.0.1:3001/api/files/photo.jpg');assert.equal(opts.redirect,'error');return new Response('photo',{headers:{'Content-Type':'image/jpeg'}});});
 assert.equal(r.mime,'image/jpeg');assert.equal(g.mediaPath('http://localhost/api/files/%2e%2e%2fsecret'),'');
});
