'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{Readable}=require('node:stream');
const {number,lid,toJid,fromJid}=require('../src/message-address.cjs'),{readAttachment,MAX}=require('../src/inbound-media.cjs');
test('common addresses preserve direct recipients and exclude groups or mismatched domains',()=>{
 for(const domain of ['c.us','s.whatsapp.net']){
  for(const id of ['123456789','lid:123456789'])assert.equal(fromJid(toJid(id,domain),domain),id);
  for(const value of ['123@g.us','123456789@g.us','123456789@broadcast','123456789@lid@other','123456789012345678901@'+domain])assert.equal(fromJid(value,domain),'');
 }
 assert.equal(number('lid:123456789'),false);assert.equal(lid('lid:123456789'),true);assert.equal(toJid(undefined,'c.us'),'');
});
test('shared media reader limits bytes, preserves allowed type and closes oversize streams',async()=>{
 const result=await readAttachment(Readable.from([Buffer.from('ab'),Buffer.from('cd')]),'IMAGE/PNG; charset=binary','test.png');
 assert.equal(result.data.toString(),'abcd');assert.equal(result.mime,'image/png');
 const fallback=await readAttachment(Readable.from([Buffer.from('x')]),'text/html','x');assert.equal(fallback.mime,'application/octet-stream');
 const huge=Readable.from([Buffer.alloc(MAX),Buffer.from('x')]);await assert.rejects(readAttachment(huge,'image/png','x'),/附件过大/);assert.equal(huge.destroyed,true);
});
