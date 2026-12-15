'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const MAX_ROWS=400,MAX_BYTES=2*1024*1024,MAX_FILE=MAX_BYTES+65536;
// Not a .json file: the credential store must not interpret message rows
// as Baileys auth records. The envelope binds the queue to its account.
function createIngestSpool(folder,vault,account){
 const file=path.join(folder,'.ingest-v1');
 function validate(batches){
  if(!Array.isArray(batches)||batches.length>MAX_ROWS)throw Error('invalid ingestion cache');
  let count=0,bytes=0;
  for(const rows of batches){
   if(!Array.isArray(rows)||!rows.length||rows.length>MAX_ROWS)throw Error('invalid ingestion batch');
   count+=rows.length;bytes+=Buffer.byteLength(JSON.stringify(rows));
   if(count>MAX_ROWS||bytes>MAX_BYTES||rows.some(row=>!row||typeof row.id!=='string'||!row.id||row.id.length>256||typeof row.from!=='string'||!row.from||typeof row.text!=='string'||!Number.isFinite(row.timestamp)||row.timestamp<=0))throw Error('invalid ingestion rows');
  }
  return batches;
 }
 function read(){
  let st;try{st=fs.lstatSync(file);}catch(e){if(e.code==='ENOENT')return [];throw e;}
  if(!st.isFile()||st.size>MAX_FILE||!vault.available())throw Error('invalid ingestion cache');
  const value=JSON.parse(vault.decrypt(fs.readFileSync(file)));
  if(value?.version!==1||value.account!==account)throw Error('invalid ingestion owner');
  return validate(value.batches);
 }
 function write(batches){
  validate(batches);
  if(!vault.available())throw Error('ingestion storage unavailable');
  if(!batches.length){try{fs.unlinkSync(file);}catch(e){if(e.code!=='ENOENT')throw e;}return;}
  const bytes=Buffer.from(vault.encrypt(JSON.stringify({version:1,account,batches})));
  if(bytes.length>MAX_FILE)throw Error('ingestion cache too large');
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  const tmp=file+'.'+crypto.randomUUID()+'.tmp';
  try{
   const fd=fs.openSync(tmp,'wx',0o600);
   try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
   fs.renameSync(tmp,file);
  }finally{try{fs.unlinkSync(tmp);}catch{}}
 }
 return {read,write};
}
module.exports={createIngestSpool};
