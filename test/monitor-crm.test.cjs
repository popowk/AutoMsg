'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createReception}=require('../src/whatsapp.cjs');
test('deduplicated unread, mark only selected messages and filter',()=>{
 const clock=1800000000000,phone='123456789',s=createReception({file:':memory:',now:()=>clock,getSettings:()=>({enabled:false}),getRules:()=>[]});
 const msg=id=>({id,from:phone,name:'Customer',text:'hello',timestamp:clock});
 s.enqueue([msg('a'),msg('a'),msg('b')]);assert.equal(s.unreadCount().messages,2);assert.equal(s.search('','','',1,true)[0].unread,2);
 assert.equal(s.markRead(phone,['a']),1);assert.equal(s.unreadCount().messages,1);assert.equal(s.markRead(phone,['a']),0);
 s.markRead(phone,['b']);assert.equal(s.search('','','',1,true).length,0);assert.equal(s.summary().messages.length,2);s.close();
});
