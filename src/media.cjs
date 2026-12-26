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
module.exports={MAX,createMedia,deliver};
