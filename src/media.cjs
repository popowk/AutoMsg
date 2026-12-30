'use strict';
const crypto=require('node:crypto');
const {statement}=require('./sql.cjs');
const MAX=16*1024*1024;
const formats={
 'image/jpeg':{kind:'image',max:5*1024*1024,ext:'.jpg',check:b=>b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255},
 'image/png':{kind:'image',max:5*1024*1024,ext:'.png',check:b=>b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))},
 'video/mp4':{kind:'video',max:MAX,ext:'.mp4',check:b=>b.length>12&&b.toString('ascii',4,8)==='ftyp'},
 'application/pdf':{kind:'document',max:MAX,ext:'.pdf',check:b=>b.toString('ascii',0,5)==='%PDF-'}
};
// One-off replies never go in the shared, account-wide media library.
// Derive the wire type from the approved suffix and check the bytes independently.
const officeTypes={
 doc:['application/msword'],xls:['application/vnd.ms-excel'],ppt:['application/vnd.ms-powerpoint'],
 docx:['application/vnd.openxmlformats-officedocument.wordprocessingml.document','word/document.xml'],
 xlsx:['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','xl/workbook.xml'],
 pptx:['application/vnd.openxmlformats-officedocument.presentationml.presentation','ppt/presentation.xml']
};
function prepareReplyFile(name,data){
 const invalid=()=>{throw Error('文件格式、名称或大小不符');};
 if(typeof name!=='string'||!name||name.length>120||name.trim()!==name||/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)||!Buffer.isBuffer(data)||!data.length||data.length>MAX)invalid();
 const ext=/\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
 const type={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',mp4:'video/mp4',pdf:'application/pdf'}[ext];
 let kind='document',mime=type;
 if(Object.hasOwn(formats,type)){
  const fmt=formats[type];
  if(data.length>fmt.max||!fmt.check(data))invalid();
  kind=fmt.kind;
 }else if(Object.hasOwn(officeTypes,ext)){
  const [contentType,entry]=officeTypes[ext];
  if(entry){
   if(data.length<4||data.readUInt32LE(0)!==0x04034b50||!data.includes('[Content_Types].xml')||!data.includes(entry))invalid();
  }else if(!data.subarray(0,8).equals(Buffer.from('d0cf11e0a1b11ae1','hex')))invalid();
  mime=contentType;
 }else if(ext==='txt'||ext==='csv'){
  if(data.includes(0)||!require('node:buffer').isUtf8(data))invalid();
  mime=ext==='txt'?'text/plain':'text/csv';
 }else invalid();
 const digest=crypto.createHash('sha256').update(data).digest('hex');
 return {id:'local:'+data.length+':'+name,name,kind,mime,size:data.length,data,digest};
}
function createMedia(db,now=Date.now){
 db.exec("CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,name TEXT NOT NULL,mime TEXT NOT NULL,kind TEXT NOT NULL,size INTEGER NOT NULL,created INTEGER NOT NULL,data BLOB NOT NULL)");
 function list(){return statement(db,'SELECT id,name,mime,kind,size,created FROM media ORDER BY created DESC,id LIMIT 500').all();}
 function get(id){return statement(db,'SELECT * FROM media WHERE id=?').get(id);}
 function add(name,mime,bytes){
  const fmt=formats[mime],b=Buffer.from(bytes);
  if(!fmt||!b.length||b.length>fmt.max||!fmt.check(b))throw Error('文件类型或大小不符');
  const usage=statement(db,'SELECT COUNT(*) AS n,COALESCE(SUM(size),0) AS size FROM media').get();
  if(usage.size+b.length>512*1024*1024||usage.n>=500)throw Error('素材库容量不足');
  name=String(name||'').replace(/[\\/\u0000-\u001f\u007f]/g,'_').trim().slice(0,120);
  if(!name)name='attachment'+fmt.ext;
  if(!name.toLowerCase().endsWith(fmt.ext)&&!(mime==='image/jpeg'&&name.toLowerCase().endsWith('.jpeg')))name+=fmt.ext;
  const id=crypto.randomUUID();
  statement(db,'INSERT INTO media(id,name,mime,kind,size,created,data) VALUES(?,?,?,?,?,?,?)').run(id,name,mime,fmt.kind,b.length,now(),b);
  return {id,name,mime,kind:fmt.kind,size:b.length};
 }
 function remove(id){return statement(db,'DELETE FROM media WHERE id=?').run(id).changes>0;}
 return {list,get,add,remove};
}
// Server errors after the send request may have committed the message.
// An upload-only failure cannot have delivered a chat message.
function classifyDeliveryResult(result,asset){
 if(asset&&result?.ok===false&&!result.cancelled&&(result.status===408||Number.isInteger(result.status)&&result.status>=500&&result.status<=599))return {...result,uncertain:true,error:'附件发送结果未知（HTTP '+result.status+'），请核对手机端，避免重复发送'};
 return result;
}
async function deliver({settings,phone,text,asset,canSend=()=>true}){
 if(settings?.kind!=='native'||!canSend())return {cancelled:true};
 return classifyDeliveryResult(await settings.nativeSend(phone,text,asset),asset);
}
module.exports={MAX,createMedia,prepareReplyFile,deliver};
