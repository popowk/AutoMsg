'use strict';
const {createHmac}=require('node:crypto');
function dingURL(value){
 const u=new URL(value);
 if(u.protocol!=='https:'||u.hostname!=='oapi.dingtalk.com'||u.port||u.username||u.password||u.hash||u.pathname!=='/robot/send'||!u.searchParams.get('access_token'))throw Error('请输入钉钉群机器人 Webhook 地址');
 u.searchParams.delete('timestamp');u.searchParams.delete('sign');return u;
}
function validateNotification(input,previous={}){
 if(!input||typeof input!=='object')throw Error('无效通知配置');
 const enabled=input.enabled===true,format=input.format;
 if(!['json','feishu','dingtalk'].includes(format))throw Error('无效通知格式');
 let url=input.clear===true?'':String(input.url||previous.url||'').trim();
 if(url){const target=new URL(url);if(target.protocol!=='https:'||target.username||target.password||target.hash||url.length>4096)throw Error('请输入 HTTPS Webhook 地址');if(format==='dingtalk')url=dingURL(url).href;}
 if(enabled&&!url)throw Error('启用通知前请填写 Webhook');
 const secret=format!=='dingtalk'||input.clear===true||input.clearSecret===true?'':String(input.secret||previous.secret||'').trim();
 if(secret&&(!/^SEC[^\s]{1,509}$/.test(secret)))throw Error('钉钉加签密钥格式无效');
 return {enabled,url,format,secret,desktop:input.desktop===undefined?previous.desktop===true:input.desktop===true,silent:input.silent===undefined?previous.silent!==false:input.silent===true};
}
function publicNotification(s){return {enabled:!!s?.enabled,configured:!!s?.url,format:s?.format||'dingtalk',signed:!!s?.secret&&s?.format==='dingtalk',desktop:s?.desktop===true,silent:s?.silent!==false};}
function payload(message,format){
 const data={event:'whatsapp.inbound',account_id:message.account||'',customer_name:message.name,customer_phone:message.phone,message_id:message.id,message:message.body,received_at:message.received?new Date(new Date(message.received).getTime()+8*3600000).toISOString().replace('Z','+08:00'):null};
 const text=[message.test?'AutoMsg · 通知测试':'AutoMsg · WhatsApp 新消息','账号：'+(data.account_id||'默认'),'客户：'+data.customer_name,'号码：'+data.customer_phone,'时间：'+(data.received_at?data.received_at.slice(0,19).replace('T',' ')+'（北京时间）':'-'),'内容：'+(data.message||'非文本消息')].join('\n');
 if(format==='dingtalk'){
  let content=text;while(Buffer.byteLength(content,'utf8')>19000)content=content.slice(0,Math.floor(content.length*0.9));return {msgtype:'text',text:{content},at:{isAtAll:false}};
 }
 return format==='feishu'?{msg_type:'text',content:{text}}:data;
}
function signedURL(settings,now=Date.now()){
 if(settings.format!=='dingtalk')return settings.url;
 const u=dingURL(settings.url);
 if(settings.secret){const timestamp=String(now);u.searchParams.set('timestamp',timestamp);u.searchParams.set('sign',createHmac('sha256',settings.secret).update(timestamp+'\n'+settings.secret).digest('base64'));}
 return u.href;
}
async function sendNotification(settings,message,fetchImpl=globalThis.fetch){
 const response=await fetchImpl(signedURL(settings),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload(message,settings.format)),redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!response.ok){try{await response.body?.cancel?.();}catch{}throw Error('HTTP '+response.status);}
 if(settings.format==='feishu'){const value=await response.json();if((value.code??value.StatusCode)!==0)throw Error('飞书返回错误');}
 else if(settings.format==='dingtalk'){const value=await response.json();if(value?.errcode!==0&&value?.errcode!=='0')throw Error('钉钉返回错误');}
 else try{await response.body?.cancel?.();}catch{}
}
module.exports={validateNotification,publicNotification,payload,sendNotification,signedURL};
