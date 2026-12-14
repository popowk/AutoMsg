'use strict';
const {readBounded,discardBody}=require('./bounded-body.cjs');
const {createSpeechLimiter}=require('./speech.cjs');
const limiter=createSpeechLimiter({limit:3,maxQueue:120,waitMs:2500});
const ENDPOINT='https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=zh-Hans';
function validateTranslation(input,previous={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('翻译配置无效');
 if(input.clear===true)return {enabled:false,key:'',region:''};
 const enabled=input.enabled===true,region=String(input.region??previous.region??'').trim().toLowerCase();
 if(region&&!/^[a-z0-9-]{2,40}$/.test(region))throw Error('Azure 区域无效');
 const key=String(input.key||previous.key||'').trim();
 if(key.length>8192||/[\r\n]/.test(key)||enabled&&!key)throw Error('请填写有效的 Azure Translator 密钥');
 return {enabled,key,region};
}
function publicTranslation(s){return {enabled:s?.enabled===true,region:s?.region||'',hasKey:!!s?.key};}
async function translate(settings,text,fetchImpl=globalThis.fetch){
 const s=validateTranslation(settings);const input=String(text??'').trim();
 if(!s.enabled||!input||input.length>8192)throw Error('翻译不可用或消息超限');
 return limiter.run(async()=>{
  const headers={'Content-Type':'application/json','Ocp-Apim-Subscription-Key':s.key};
  if(s.region&&s.region!=='global')headers['Ocp-Apim-Subscription-Region']=s.region;
  const r=await fetchImpl(ENDPOINT,{method:'POST',headers,body:JSON.stringify([{Text:input}]),redirect:'error',signal:AbortSignal.timeout(6500)});
  if(!r.ok||!r.body){await discardBody(r);throw Error('翻译接口请求失败');}
  const data=JSON.parse((await readBounded(r.body,128*1024,'翻译响应过大')).toString('utf8'));
  const item=data?.[0],output=item?.translations?.find(x=>x.to==='zh-Hans')?.text;
  if(typeof output!=='string'||!output.trim())throw Error('翻译响应无效');
  const lang=String(item.detectedLanguage?.language||'').slice(0,24);
  return {text:lang==='zh-Hans'||output.trim()===input?'':output.trim().slice(0,8192),language:lang};
 });
}
async function testTranslation(settings,fetchImpl=globalThis.fetch){
 const start=Date.now(),result=await translate({...settings,enabled:true},'Hello, this is a translation test.',fetchImpl);
 if(!result.text)throw Error('翻译测试未返回中文译文');
 return {ok:true,elapsedMs:Date.now()-start};
}
module.exports={validateTranslation,publicTranslation,translate,testTranslation};
