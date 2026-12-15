'use strict';
// Keep speech and vision validation in one place. Speech historically treats
// a blank URL/model as "keep previous"; vision accepts an explicit empty value.
const CLOUDFLARE_MODEL='@cf/openai/whisper-large-v3-turbo';
const SPEECH_LANGUAGES=new Set(['auto','en','bn','ne','gu','hi','ur','ar','fr','es','pt']);
function cloudflareSpeechUrl(url){
 try{const u=new URL(url);return u.origin==='https://api.cloudflare.com'&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/run\/@cf\/openai\/whisper-large-v3-turbo$/i.test(u.pathname);}catch{return false;}
}
function validateRecognition(input,previous={},kind){
 const speech=kind==='speech',label=speech?'语音':'图片',endpoint=speech?'/audio/transcriptions':'/chat/completions';
 if(!input||typeof input!=='object')throw Error(label+'识别配置无效');
 if(input.clear===true)return {enabled:false,video:false,url:'',model:'',key:'',...(speech?{language:'auto'}:{})};
 const value=k=>String((speech?input[k]||previous[k]||'':input[k]??previous[k]??'')).trim();
 const enabled=input.enabled===true,url=value('url'),model=value('model'),key=input.clearKey===true?'':String(input.key||(url===previous.url?previous.key:'')||'').trim();
 const dailyRequests=input.dailyRequests??previous.dailyRequests;
 if(speech&&dailyRequests!==undefined&&(!Number.isSafeInteger(dailyRequests)||dailyRequests<1||dailyRequests>100000))throw Error('语音每日请求预算无效');
 const language=speech?String(input.language??previous.language??'auto').trim():'auto';
 if(speech&&!SPEECH_LANGUAGES.has(language))throw Error('语音识别语言设置无效');
 if(url){const u=new URL(url);if(url.length>2048||u.username||u.password||u.hash||u.search||!(u.protocol==='https:'||(u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))||!(u.pathname.endsWith(endpoint)||speech&&cloudflareSpeechUrl(url)))throw Error(speech?'请填写完整语音转文字接口（HTTPS 或本机 HTTP）':'请填写完整视觉识别接口（HTTPS 或本机 HTTP）');}
 if(model.length>128||key.length>8192||/[\r\n]/.test(key))throw Error('模型或密钥无效');
 if(speech&&url&&cloudflareSpeechUrl(url)&&(model!==CLOUDFLARE_MODEL||enabled&&!key))throw Error('请填写完整 Cloudflare 模型及 API Token');
 if(enabled&&(!url||!model))throw Error('启用前请填写识别接口及模型');
 return {enabled,video:input.video===undefined?previous.video===true:input.video===true,url,model,key,...(speech?{language,...(dailyRequests===undefined?{}:{dailyRequests})}:{})};
}
function publicRecognition(s){return {enabled:s?.enabled===true,video:s?.video===true,url:s?.url||'',model:s?.model||'',language:s?.language||'auto',hasKey:!!s?.key,...(s?.dailyRequests===undefined?{}:{dailyRequests:s.dailyRequests})};}
module.exports={validateRecognition,publicRecognition,cloudflareSpeechUrl,CLOUDFLARE_MODEL,SPEECH_LANGUAGES};
