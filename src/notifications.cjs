'use strict';
const {createHmac}=require('node:crypto');
const {captionText,mediaKind}=require('./inbound-media.cjs');
const {digits,country,referral,displayCustomerName}=require('./customer-attribution.cjs');
function dingURL(value){
 const u=new URL(value);
 if(u.protocol!=='https:'||u.hostname!=='oapi.dingtalk.com'||u.port||u.username||u.password||u.hash||u.pathname!=='/robot/send'||!u.searchParams.get('access_token'))throw Error('请输入钉钉群机器人 Webhook 地址');
 u.searchParams.delete('timestamp');u.searchParams.delete('sign');return u;
}
const DEFAULT_LINK_MINUTES=7*24*60;
const LINK_MINUTES=[5,10,30,60,120,360,720,DEFAULT_LINK_MINUTES];
const handoffMinutes=value=>Number.isInteger(value)&&value>=1&&value<=60?value:1;
function linkMinutes(value){return LINK_MINUTES.includes(value)?value:DEFAULT_LINK_MINUTES;}
function linkDurationLabel(minutes){return minutes===DEFAULT_LINK_MINUTES?'7 天':minutes>=60?minutes/60+' 小时':minutes+' 分钟';}
function validateNotification(input,previous={}){
 if(!input||typeof input!=='object')throw Error('无效通知配置');
 const enabled=input.enabled===true,format=input.format;
 if(!['json','feishu','dingtalk'].includes(format))throw Error('无效通知格式');
 let url=input.clear===true?'':String(input.url||previous.url||'').trim();
 if(url){const target=new URL(url);if(target.protocol!=='https:'||target.username||target.password||target.hash||url.length>4096)throw Error('请输入 HTTPS Webhook 地址');if(format==='dingtalk')url=dingURL(url).href;}
 if(enabled&&!url)throw Error('启用通知前请填写 Webhook');
 // A saved signing key belongs to its original robot, not every future URL.
 let sameRobot=false;
 if(format==='dingtalk'&&previous.format==='dingtalk'&&url&&previous.url)try{sameRobot=dingURL(previous.url).href===url;}catch{}
 const secret=format!=='dingtalk'||!url||input.clear===true||input.clearSecret===true?'':String(input.secret||(sameRobot?previous.secret:'')||'').trim();
 if(input.clear!==true&&input.loginLinkMinutes!==undefined&&input.loginLinkMinutes!==1440&&!LINK_MINUTES.includes(input.loginLinkMinutes))throw Error('无效分配有效期');
 if(input.clear!==true&&input.handoffMinutes!==undefined&&handoffMinutes(input.handoffMinutes)!==input.handoffMinutes)throw Error('等待回复时间须为 1–60 分钟');
 if(secret&&(!/^SEC[^\s]{1,509}$/.test(secret)))throw Error('钉钉加签密钥格式无效');
 return {enabled,url,format,secret,handoffReminder:input.clear!==true&&(input.handoffReminder===undefined?previous.handoffReminder===true:input.handoffReminder===true),handoffMinutes:input.clear===true?1:handoffMinutes(input.handoffMinutes??previous.handoffMinutes),accountHealth:input.clear===true?true:input.accountHealth===undefined?previous.accountHealth!==false:input.accountHealth===true,loginLink:input.clear===true?false:input.loginLink===undefined?previous.loginLink===true:input.loginLink===true,loginLinkMinutes:input.clear===true?DEFAULT_LINK_MINUTES:linkMinutes(input.loginLinkMinutes??previous.loginLinkMinutes)};
}
function publicNotification(s){return {enabled:!!s?.enabled,configured:!!s?.url,format:s?.format||'dingtalk',signed:!!s?.secret&&s?.format==='dingtalk',handoffReminder:s?.handoffReminder===true,handoffMinutes:handoffMinutes(s?.handoffMinutes),accountHealth:s?.accountHealth!==false,loginLink:s?.loginLink===true,loginLinkMinutes:linkMinutes(s?.loginLinkMinutes)};}
function validateNotificationSet(input,previous={}){
 const primary=validateNotification(input,previous),secondary=input.secondary===undefined?previous.secondary:validateNotification(input.secondary,previous.secondary||{});
 if(primary.url&&secondary?.url&&new URL(primary.url).href===new URL(secondary.url).href)throw Error('两个 Webhook 地址不能相同');
 return {...primary,...(secondary?{secondary}:{})};
}
function publicNotificationSet(s){return {...publicNotification(s),secondary:publicNotification(s?.secondary)};}
function sourceType(raw){
 try{return referral(typeof raw==='string'?JSON.parse(raw):raw)?.type||'unknown';}catch{return 'unknown';}
}
function messageType(message){
 let a;try{a=typeof message.attachment==='string'?JSON.parse(message.attachment):message.attachment;}catch{}
 if(a){
  const kind=mediaKind(a);if(['image','audio','video','document','sticker','voice_call','video_call'].includes(kind))return kind;
  const mime=String(a.mime||'').toLowerCase();
  for(const type of ['image','audio','video'])if(mime.startsWith(type+'/'))return type;
  return 'attachment';
 }
 return message.body?'text':'unknown';
}
const typeLabel={voice_call:'语音来电',video_call:'视频来电',image:'图片',audio:'语音',video:'视频',document:'文件',sticker:'表情',attachment:'附件',text:'文字',unknown:'非文本消息'};
function truncateUtf8(value,maxBytes){
 let output='',bytes=0;
 for(const character of value){const size=Buffer.byteLength(character,'utf8');if(bytes+size>maxBytes)break;output+=character;bytes+=size;}
 return output;
}
function beijingTimestamp(value){
 if(!Number.isSafeInteger(value)||value<=0||value>8640000000000000-8*3600000)return null;
 return new Date(value+8*3600000).toISOString().replace('Z','+08:00');
}
function translationLines(row){
 return row.translation?['中文译文：'+row.translation]
   :row.translation_status==='failed'?['中文译文：翻译失败，请查看原文']
   :['pending','manual_pending'].includes(row.translation_status)?['中文译文：正在处理，请在客户端查看']:[];
}
const accountStates={LOGGED_OUT:'登录已失效',AUTH_REQUIRED:'需要重新登录',AUTH_SAVE_FAILED:'登录凭据保存失败',CONNECTION_REPLACED:'连接被其他会话替换',ACCESS_DENIED:'访问被拒绝',SCAN_QR_CODE:'等待重新扫码',FAILED:'连接失败',RECONNECTING:'持续断线 / 重连中',STARTING:'持续启动未连接',STOPPED:'账号意外停止',unavailable:'网关不可用',cloud_auth:'API 凭据或权限异常',cloud_unavailable:'API 连接异常',WORKING:'已恢复连接'};
function accountPayload(message,format){
 const recovered=message.event==='whatsapp.account.recovered',state=accountStates[message.state]||'账号异常';
 const data={event:message.event,event_id:message.id,account_id:message.account,account_name:message.accountName,account_type:message.accountKind,account_number:message.accountNumber||'',state:message.state,description:state,proxy_configured:message.proxyConfigured===true,occurred_at:beijingTimestamp(message.received),since:beijingTimestamp(message.since),duration_ms:Math.max(0,message.received-message.since)};
 const text=['AutoMsg · '+(message.test?'账号异常通知测试':recovered?'账号连接恢复':'账号异常提醒'),'账号：'+data.account_name,...(data.account_number?['号码：'+data.account_number]:[]),'接入方式：'+({native:'内置扫码',gateway:'外部网关',cloud:'Cloud API'}[data.account_type]||'未知'),'状态：'+state,'时间：'+(data.occurred_at||'').slice(0,19).replace('T',' ')+'（北京时间）','持续：'+Math.floor(data.duration_ms/1000)+' 秒',...(data.proxy_configured?['网络：已配置代理，请同时检查代理连接']:[]),recovered?'账号连接已恢复。':'请在 AutoMsg 账号管理中检查连接状态。','事件 ID：'+data.event_id].join('\n');
 return format==='dingtalk'?{msgtype:'text',text:{content:text},at:{isAtAll:false}}:format==='feishu'?{msg_type:'text',content:{text}}:data;
}
function payload(message,format){
 if(['whatsapp.account.abnormal','whatsapp.account.recovered'].includes(message.event))return accountPayload(message,format);
 const routing=String(message.phone||''),phone=digits(message.phone_number)||digits(routing)||(/^\d{5,30}$/.test(routing)?routing:''),info=country(phone),kind=messageType(message);
 let transcript=false;try{transcript=(typeof message.attachment==='string'?JSON.parse(message.attachment):message.attachment)?.speech==='recognized';}catch{}
 const data={event:'whatsapp.inbound',account_id:message.account||'',account_name:String(message.accountName||message.account||''),customer_name:displayCustomerName(message),customer_id:routing,customer_phone:phone,customer_country:info.country,customer_calling_code:info.callingCode,customer_source:sourceType(message.customer_referral||message.referral),message_source:sourceType(message.referral),message_id:message.id,message_type:kind,recognition_status:kind==='audio'||kind==='video'?((kind==='audio'&&message.body||transcript)?'recognized':message.state==='failed'&&String(message.error||'').startsWith('语音识别')?'failed':'unrecognized'):undefined,message:captionText(message.body,message.attachment),received_at:beijingTimestamp(message.received)};
 if(message.handoffMinutes){data.handoff_unanswered=true;data.handoff_wait_minutes=handoffMinutes(message.handoffMinutes);}
 if(data.handoff_unanswered&&message.handoffRecords?.length){
  data.handoff_message_count=message.handoffCount;
  data.handoff_messages=[message,...message.handoffRecords].map((row,index)=>({
   message_id:row.id,message_type:index?messageType(row):kind,
   message:truncateUtf8(captionText(row.body,row.attachment),index?700:1800),
   received_at:beijingTimestamp(row.received),
   ...(row.translation?{translation:truncateUtf8(String(row.translation),550),translation_language:'zh-Hans',source_language:String(row.translation_language||'')}:{}),
   ...(row.translation_state?{translation_status:row.translation_state}:{})
  }));
 }
 if(message.translation){data.translation=String(message.translation);data.translation_language='zh-Hans';data.source_language=String(message.translation_language||'');}
 if(message.translation_state)data.translation_status=message.translation_state;
 if(message.chatUrl){data.chat_url=message.chatUrl;data.chat_link_valid_minutes=linkMinutes(message.chatLinkMinutes);}
 const chatLinkText=data.chat_url?'\n打开聊天（'+linkDurationLabel(data.chat_link_valid_minutes)+'内自动分配一次，需登录）：'+data.chat_url:'';
 const sourceLabel=data.customer_source==='ad'?'广告客户':data.customer_source==='post'?'帖子来源':'';
 const title=message.test?'通知测试':(kind==='voice_call'||kind==='video_call')?'WhatsApp 来电':data.handoff_unanswered?'人工接管后 '+data.handoff_wait_minutes+' 分钟未回复':'WhatsApp 新消息';
 function groupedLines(rows){
  const lines=[];
  const photo=row=>row?.message_type==='image'&&!row.message&&!row.translation&&!row.translation_status;
  for(let i=0;i<rows.length;){
   const row=rows[i],start=i++;
   if(photo(row)){
    while(photo(rows[i]))i++;
    lines.push((start+1)+(i>start+1?'–'+i:'')+'．[图片] '+(i-start)+' 张');
   }else{
    lines.push((start+1)+'．'+(row.message_type==='text'?'':'['+typeLabel[row.message_type]+'] ')+(row.message||'非文本消息'),...translationLines(row));
   }
  }
  return lines;
 }
 const groupedText=data.handoff_messages&&[
  '合并 '+data.handoff_message_count+' 条来信：',
  ...groupedLines(data.handoff_messages),
  ...(data.handoff_message_count>data.handoff_messages.length?['其余 '+(data.handoff_message_count-data.handoff_messages.length)+' 条请在会话中查看。']:[])
 ].join('\n');
 const text=[(data.account_name||'AutoMsg')+' · '+title,'客户：'+data.customer_name,'号码：'+(info.number||phone||'未知'),...(info.country?['号码归属地：'+info.country]:[]),...(sourceLabel?['来源：'+sourceLabel]:[]),'时间：'+(data.received_at?data.received_at.slice(0,19).replace('T',' ')+'（北京时间）':'-'),groupedText||'内容：'+(kind==='text'?(data.message||'非文本消息'):'['+typeLabel[kind]+']'+(data.message?' '+data.message:['audio','video'].includes(kind)&&data.recognition_status==='failed'?' · 识别失败，请人工查看':'')),...(!groupedText?translationLines(data):[])].join('\n');
 if(format==='dingtalk'){
  const link=chatLinkText;
  let content=text;
  if(Buffer.byteLength(content,'utf8')>19000-Buffer.byteLength(link,'utf8')){
   const suffix=!groupedText&&data.translation?'\n中文译文：'+data.translation:'';
   const prefix=suffix&&content.endsWith(suffix)?content.slice(0,-suffix.length):content;
   if(suffix){
    const prefixBudget=Math.min(Buffer.byteLength(prefix,'utf8'),Math.max(4000,19000-Buffer.byteLength(link,'utf8')-Buffer.byteLength(suffix,'utf8')));
    content=truncateUtf8(prefix,prefixBudget)+truncateUtf8(suffix,19000-Buffer.byteLength(link,'utf8')-prefixBudget);
   }else content=truncateUtf8(content,19000-Buffer.byteLength(link,'utf8'));
  }
  return {msgtype:'text',text:{content:content+link},at:{isAtAll:false}};
 }
 return format==='feishu'?{msg_type:'text',content:{text:text+chatLinkText}}:data;
}
function signedURL(settings,now=Date.now()){
 if(settings.format!=='dingtalk')return settings.url;
 const u=dingURL(settings.url);
 if(settings.secret){const timestamp=String(now);u.searchParams.set('timestamp',timestamp);u.searchParams.set('sign',createHmac('sha256',settings.secret).update(timestamp+'\n'+settings.secret).digest('base64'));}
 return u.href;
}
async function sendNotification(settings,message,fetchImpl=globalThis.fetch){
 const response=await fetchImpl(signedURL(settings),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload(message,settings.format)),redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!response.ok){
  const err=Error('HTTP '+response.status);err.status=response.status;err.rejected=[400,401,403,404,410,413,415,422,429].includes(response.status);
  if(response.status===429){
   const raw=String(response.headers?.get('retry-after')||'').trim();
   const value=/^\d+$/.test(raw)?Number(raw)*1000:raw?Date.parse(raw)-Date.now():0;
   err.retryAfterMs=Number.isFinite(value)?Math.max(0,value):0;
  }
  try{await response.body?.cancel?.();}catch{}throw err;
 }
 if(settings.format==='feishu'){const value=await response.json();const code=value?.code??value?.StatusCode;if(code!==0){const e=Error('飞书返回错误');e.rejected=Number.isInteger(code)&&code!==0;throw e;}}
 else if(settings.format==='dingtalk'){const value=await response.json();if(value?.errcode!==0&&value?.errcode!=='0'){const e=Error('钉钉返回错误');e.rejected=/^-?\d+$/.test(String(value?.errcode??''));throw e;}}
 else try{await response.body?.cancel?.();}catch{}
}
module.exports={validateNotification,publicNotification,validateNotificationSet,publicNotificationSet,payload,sendNotification,signedURL,linkMinutes,handoffMinutes};
