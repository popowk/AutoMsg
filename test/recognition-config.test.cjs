'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateSpeech,publicSpeech}=require('../src/speech.cjs'),{validateVision,publicVision}=require('../src/vision.cjs');
const {readBounded}=require('../src/bounded-body.cjs');
test('shared recognition validator preserves endpoint, blank-field and secret semantics',()=>{
 const speech={enabled:true,video:true,url:'https://example.com/v1/audio/transcriptions',model:'whisper',key:'secret',language:'auto'};
 const vision={...speech,url:'https://example.com/v1/chat/completions'};
 assert.deepEqual(validateSpeech({enabled:true,url:'',model:''},speech),speech);
 assert.throws(()=>validateVision({enabled:true,url:'',model:''},vision),/启用前/);
 for(const [validate,publicView,config] of [[validateSpeech,publicSpeech,speech],[validateVision,publicVision,vision]]){
  assert.equal(validate({...config,key:'',clearKey:true}).key,'');
  assert.equal(validate({enabled:true,url:config.url.replace('example.com','other.example'),model:'new'},config).key,'');
  assert.throws(()=>validate({...config,url:'http://example.com'+new URL(config.url).pathname}),/接口/);
  assert.equal(publicView(config).hasKey,true);assert.equal(Object.hasOwn(publicView(config),'key'),false);
  assert.deepEqual(validate({clear:true},config),validate===validateSpeech?{enabled:false,video:false,url:'',model:'',key:'',language:'auto'}:{enabled:false,video:false,url:'',model:'',key:''});
 }
 assert.throws(()=>validateSpeech(vision),/语音转文字接口/);
 assert.throws(()=>validateVision(speech),/视觉识别接口/);
});
test('shared bounded reader accepts exact byte limit and aborts oversized media',async()=>{
 const stream=async function*(){yield Buffer.from('12');yield new Uint8Array([51,52]);};
 assert.equal((await readBounded(stream(),4,'too big')).toString(),'1234');
 let destroyed=0;const excess=stream();excess.destroy=()=>destroyed++;
 await assert.rejects(readBounded(excess,3,'too big',{destroy:true}),/too big/);assert.equal(destroyed,1);
});
