'use strict';
function validateNotification(input,previous={}){
  if(!input||typeof input!=='object')throw Error('无效通知配置');
  const enabled=input.enabled===true,format=input.format;
  if(!['json','feishu'].includes(format))throw Error('无效通知格式');
  const url=input.clear===true?'':String(input.url||previous.url||'').trim();
  if(url){const target=new URL(url);if(target.protocol!=='https:'||target.username||target.password||target.hash||url.length>4096)throw Error('请输入 HTTPS Webhook 地址');}
  if(enabled&&!url)throw Error('启用通知前请填写 Webhook');
  return {enabled,url,format,desktop:input.desktop===undefined?previous.desktop===true:input.desktop===true,silent:input.silent===undefined?previous.silent!==false:input.silent===true};
}
function publicNotification(s){return {enabled:!!s?.enabled,configured:!!s?.url,format:s?.format||'json',desktop:s?.desktop===true,silent:s?.silent!==false};}
function payload(message,format){
  const data={event:'whatsapp.inbound',account_id:message.account||'',customer_name:message.name,customer_phone:message.phone,message_id:message.id,message:message.body,received_at:message.received?new Date(message.received).toISOString():null};
  return format==='feishu'?{msg_type:'text',content:{text:['AutoMsg · WhatsApp 新消息','账号：'+(data.account_id||'默认'),'客户：'+data.customer_name,'号码：'+data.customer_phone,'内容：'+(data.message||'非文本消息')].join('\n')}}:data;
}
async function sendNotification(settings,message,fetchImpl=globalThis.fetch){
  const response=await fetchImpl(settings.url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload(message,settings.format)),redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('HTTP '+response.status);
  if(settings.format==='feishu'){const value=await response.json();if((value.code??value.StatusCode)!==0)throw Error('飞书返回错误');}
}
module.exports={validateNotification,publicNotification,payload,sendNotification};
