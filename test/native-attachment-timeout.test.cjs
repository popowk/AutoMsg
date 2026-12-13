'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{Readable,PassThrough}=require('node:stream');
const {readNativeAttachment}=require('../src/inbound-media.cjs');
test('native attachment deadline covers a stalled stream and destroys it',async()=>{
 const stream=new PassThrough();let signal;
 await assert.rejects(readNativeAttachment(s=>{signal=s;stream.write('partial');return stream;},'audio/ogg','voice',20),/下载超时/);
 assert.equal(signal.aborted,true);assert.equal(stream.destroyed,true);
});
test('late native stream is disposed after the open deadline',async()=>{
 let resolve,signal;const late=new PassThrough();
 const pending=readNativeAttachment(s=>{signal=s;return new Promise(r=>resolve=r);},'audio/ogg','voice',20);
 await assert.rejects(pending,/下载超时/);assert.equal(signal.aborted,true);
 resolve(late);await new Promise(r=>setImmediate(r));assert.equal(late.destroyed,true);
});
test('successful native media read preserves full content and clears deadline',async()=>{
 let signal;const data=Buffer.from('voice');
 const asset=await readNativeAttachment(s=>{signal=s;return Readable.from([data]);},'audio/ogg; codecs=opus','voice',50);
 assert.deepEqual(asset.data,data);assert.equal(asset.mime,'audio/ogg');assert.equal(asset.name,'voice');
 await new Promise(r=>setTimeout(r,70));assert.equal(signal.aborted,false);
});
test('open rejection propagates without retaining timer or cancelling a subsequent request',async()=>{
 await assert.rejects(readNativeAttachment(()=>Promise.reject(Error('offline')),'audio/ogg','voice',50),/offline/);
 const asset=await readNativeAttachment(()=>Readable.from([Buffer.from('ok')]),'audio/ogg','voice',50);assert.equal(asset.data.toString(),'ok');
});

test('timeout never returns partial content when the engine closes its stream normally',async()=>{
 let finish;
 const stream={destroy(){finish();},async *[Symbol.asyncIterator](){yield Buffer.from('partial');await new Promise(resolve=>{finish=resolve;});}};
 await assert.rejects(readNativeAttachment(()=>stream,'audio/ogg','voice',20),/下载超时/);
});

test('recognition-specific media limit rejects a large stream and leaves manual download limit unchanged',async()=>{
 const {readAttachment,MAX}=require('../src/inbound-media.cjs');
 const large=Buffer.alloc(6*1024*1024);
 const stream=Readable.from([large]);
 await assert.rejects(readAttachment(stream,'image/png','photo',5*1024*1024),/附件过大/);
 assert.equal(stream.destroyed,true);
 assert.equal((await readAttachment(Readable.from([large]),'image/png','photo',MAX)).data.length,large.length);
});
test('cloud download stops after metadata when media exceeds recognition limit',async()=>{
 const {download}=require('../src/inbound-media.cjs');let requests=0;
 const fetchImpl=async()=>{requests++;return Response.json({url:'https://lookaside.fbsbx.com/test',file_size:6*1024*1024,mime_type:'image/png'});};
 await assert.rejects(download({token:'test',version:'v25.0',phone:'12345'},{id:'1',mime:'image/png',name:'photo'},fetchImpl,5*1024*1024),/识别大小限制/);
 assert.equal(requests,1);
});
