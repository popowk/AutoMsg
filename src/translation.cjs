'use strict';
const {readBounded,discardBody}=require('./bounded-body.cjs');
const {createSpeechLimiter}=require('./speech.cjs');
const limiter=createSpeechLimiter({limit:3,maxQueue:120,waitMs:15000});
const ENDPOINT='https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=zh-Hans';
function validateTranslation(input,previous={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('翻译配置无效');
 if(input.clear===true)return {enabled:false,key:'',region:''};
 const enabled=input.enabled===true,region=String(input.region??previous.region??'').trim().toLowerCase();
 if(region&&!/^[a-z0-9-]{2,40}$/.test(region))throw Error('Azure 区域无效');
 const key=String(input.key||previous.key||'').trim();
 if(key.length>8192||/[\r\n]/.test(key)||enabled&&!key)throw Error('请填写有效的 Azure Translator 密钥');
 const monthlyCharacters=input.monthlyCharacters??previous.monthlyCharacters;
 if(monthlyCharacters!==undefined&&(!Number.isSafeInteger(monthlyCharacters)||monthlyCharacters<1||monthlyCharacters>100000000))throw Error('翻译每月字符预算无效');
 return {enabled,key,region,...(monthlyCharacters===undefined?{}:{monthlyCharacters})};
}
function publicTranslation(s){return {enabled:s?.enabled===true,region:s?.region||'',hasKey:!!s?.key,...(s?.monthlyCharacters===undefined?{}:{monthlyCharacters:s.monthlyCharacters})};}
function activateTranslation(input,previous={},now=Date.now()){
 const next=validateTranslation(input,previous);
 next.enabledAt=next.enabled?(previous.enabled===true&&Number.isSafeInteger(previous.enabledAt)&&previous.enabledAt>0&&previous.enabledAt<=now+60000?previous.enabledAt:now):0;
 return next;
}
function migrateTranslationConfig(settings,now=Date.now()){
 if(settings?.enabled!==true)return settings;
 if(Number.isSafeInteger(settings.enabledAt)&&settings.enabledAt>0&&settings.enabledAt<=now+60000)return settings;
 return {...settings,enabledAt:now};
}
function retryDelay(response,attempt){
 const raw=String(response.headers?.get('retry-after')||'').trim();
 const requested=/^\d+$/.test(raw)?Number(raw)*1000:raw?Date.parse(raw)-Date.now():0;
 if(Number.isFinite(requested)&&requested>2500)return null;
 const delay=Number.isFinite(requested)&&requested>0?requested:[350,900][attempt]||900;
 return Math.max(150,delay);
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function requestTranslation(settings,text,fetchImpl,allowed,recordUsage){
 for(let attempt=0;;attempt++){
  if(!allowed())throw Error('翻译任务已取消');
  let response;
  try{
   const headers={'Content-Type':'application/json','Ocp-Apim-Subscription-Key':settings.key};
   if(settings.region&&settings.region!=='global')headers['Ocp-Apim-Subscription-Region']=settings.region;
   recordUsage({requests:1,characters:Array.from(text).length});
   response=await fetchImpl(ENDPOINT,{method:'POST',headers,body:JSON.stringify([{Text:text}]),redirect:'error',signal:AbortSignal.timeout(6500)});
  }catch(err){
   if(err?.budget)throw err;
   if(attempt<1){await sleep(350);continue;}
   const error=Error('翻译服务暂不可用');error.transient=true;throw error;
  }
  if(!response.ok||!response.body){
   const status=response.status;const delay=retryDelay(response,attempt);
   await discardBody(response);
   if(attempt<1&&delay!==null&&[429,500,502,503,504].includes(status)){await sleep(delay);continue;}
   const error=Error('翻译接口请求失败');error.status=status;const raw=String(response.headers?.get('retry-after')||'').trim();const retry=/^\d+$/.test(raw)?Number(raw)*1000:raw?Date.parse(raw)-Date.now():0;error.retryAfterMs=Number.isFinite(retry)?Math.max(0,retry):0;throw error;
  }
  const data=JSON.parse((await readBounded(response.body,128*1024,'翻译响应过大')).toString('utf8'));
  const item=data?.[0],output=item?.translations?.find(x=>x.to==='zh-Hans')?.text;
  if(typeof output!=='string'||!output.trim())throw Error('翻译响应无效');
  const lang=String(item.detectedLanguage?.language||'').slice(0,24);
  const translated=output.trim(),han=/\p{Script=Han}/u,foreignScript=/[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Thai}\p{Script=Hangul}]/u;
  // An echoed foreign-language transcript is not a Chinese translation.
  if((foreignScript.test(text)||!han.test(text)&&/\p{L}/u.test(text))&&!han.test(translated))throw Error('翻译未返回中文译文');
  if(translated===text&&foreignScript.test(text))throw Error('翻译未返回中文译文');
  return {text:translated===text?'':translated.slice(0,8192),language:lang};
 }
}
async function translate(settings,text,fetchImpl=globalThis.fetch,{allowed=()=>true,cloudGuard=null,probe=false,recordUsage=delta=>cloudGuard?.reserveRequests('translation',settings,delta)}={}){
 const s=validateTranslation(settings),input=String(text??'').trim();
 if(!s.enabled||!input||input.length>8192)throw Error('翻译不可用或消息超限');
 // Standalone chat greeting, frequently mistranslated as the aviation abbreviation.
 if(/^helo[.!?！。？\s]*$/iu.test(input)&&allowed())return {text:'你好',language:''};
 return limiter.run(()=>cloudGuard?cloudGuard.run('translation',settings,()=>requestTranslation(s,input,fetchImpl,allowed,recordUsage),{probe}):requestTranslation(s,input,fetchImpl,allowed,recordUsage));
}
async function testTranslation(settings,fetchImpl=globalThis.fetch,options={}){
 const start=Date.now(),result=await translate({...settings,enabled:true},'Hello, this is a translation test.',fetchImpl,options);
 if(!result.text)throw Error('翻译测试未返回中文译文');
 return {ok:true,elapsedMs:Date.now()-start};
}
module.exports={validateTranslation,publicTranslation,activateTranslation,migrateTranslationConfig,translate,testTranslation};
