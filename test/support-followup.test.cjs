'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {supportFollowup}=require('../src/support-followup.cjs');
const paused={intent:'Support',paused:true};
test('local support follow-up suggestions cover all supported languages',()=>{
 for(const [locale,message] of Object.entries({en:"He is not answering me!",zh:'技术支持还没回复我。',es:'Todavía no me ha respondido',fr:'Il ne me répond pas',pt:'Ele ainda não me respondeu',ar:'الدعم الفني لا يرد علي؟',bn:'তিনি আমাকে উত্তর দিচ্ছেন না।',ne:'उहाँले मलाई अझै जवाफ दिनुभएको छैन',ms:'Dia masih belum balas mesej saya',id:'Dia belum membalas pesan saya',vi:'Anh ấy chưa trả lời tôi'})){
  const result=supportFollowup(message,paused);
  assert.equal(result?.language,locale,message);assert.ok(result.reply.length>25);
 }
});
test('support draft does not override other intents or new requests',()=>{
 for(const message of ['Can you send an admin password?', 'He is not answering me. I need 50 cameras.', 'He is not answering me\nCan you quote?', 'Dia balas mesej saya', 'OK'])assert.equal(supportFollowup(message,paused),null,message);
 for(const context of [{...paused,paused:false},{...paused,intent:'Purchase'},{...paused,attachment:'{}'}])assert.equal(supportFollowup('He is not answering me',context),null);
});
