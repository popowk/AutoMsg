'use strict';
const {createHash}=require('node:crypto');
const {fromJid}=require('./message-address.cjs');
const {phoneFromJid}=require('./customer-attribution.cjs');
const callKinds=new Set(['voice_call','video_call']);
function callAsset(raw){
 try{const a=typeof raw==='string'?JSON.parse(raw):raw;return a&&callKinds.has(a.kind)?a:null;}catch{return null;}
}
// Fixed SQL expression used to ensure calls never extend the chat service window.
const notCall="NOT (CASE WHEN json_valid(attachment) THEN COALESCE(json_extract(attachment,'$.kind'),'') IN ('voice_call','video_call') ELSE 0 END)";
function callRecord(input,domain,now=Date.now()){
 if(!input||input.isGroup===true||input.groupJid||input.fromMe===true||input.offline===true||typeof input.id!=='string'||!input.id||input.id.length>256||typeof input.isVideo!=='boolean')return null;
 const from=fromJid(input.from,domain);
 if(!from||input.chatId&&!fromJid(input.chatId,domain))return null;
 const raw=input.date instanceof Date?input.date.getTime():Number(input.timestamp);
 const timestamp=raw>0&&raw<1e12?raw*1000:raw;
 if(!Number.isFinite(timestamp)||timestamp>now+60000||now-timestamp>300000)return null;
 const kind=input.isVideo?'video_call':'voice_call';
 return {id:'call:'+createHash('sha256').update(from+'\0'+input.id).digest('hex'),from,name:from,text:'',timestamp,phoneNumber:phoneFromJid(input.callerPn)||phoneFromJid(input.from),attachment:{kind,name:input.isVideo?'视频来电':'语音来电'}};
}
module.exports={callAsset,callRecord,notCall};
