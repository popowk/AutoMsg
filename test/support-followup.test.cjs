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
 for(const context of [{...paused,intent:'Purchase'},{...paused,attachment:'{}'}])assert.equal(supportFollowup('He is not answering me',context),null);
});

test('simulation previews this one exception and leaves all other manual messages alone',()=>{
 const {simulate}=require('../src/reception-tools.cjs');
 const rules=[{id:'support',intent:'Support',mode:'contains',priority:1,receptionMode:'quick',handoff:true,keywords:['warranty'],reply:'WhatsApp support'}];
 const [,first,duplicate,unrelated]=simulate(rules,['warranty','He is not answering me','Ils ne répondent pas','Need a new password']);
 assert.equal(first.state,'answered');
 assert.match(first.reply,/Due to the time difference/);
 assert.equal(duplicate.state,'paused');
 assert.equal(unrelated.state,'paused');
 const repeated=simulate(rules,['warranty','He is not answering me','He is not answering me']);
 assert.equal(repeated[2].state,'cooldown');assert.equal(repeated[2].reply,'');
});

test('long support reports need technician context and must not answer mixed or resolved requests',()=>{
 for(const text of ["He didn't respond to me","The technician didn't reply to me.","I contacted your technical support.\nThey have not answered yet.","I have not received a response from your technician."])assert.equal(supportFollowup(text,paused)?.language,'en',text);
 for(const text of ["My camera didn't respond to me.","I called my dealer but he didn't respond to me.","The technician didn't reply. I need a quote.","He didn't respond to me. I need 50 cameras.","The technician didn't respond, but he replied now.","The technician responded to me."])assert.equal(supportFollowup(text,paused),null,text);
});
