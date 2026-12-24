'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const FORMAT='automsg-auth-encrypted-v1';
// Preserve the engine's BufferJSON representation exactly across platform changes.
function validRecordName(name){
 return typeof name==='string'&&/^[A-Za-z0-9_@+=-][A-Za-z0-9_@.+=-]{0,229}\.json$/.test(name);
}
function transferRecord(bytes,source,destination){
 try{
  const value=JSON.parse(bytes.toString('utf8'));
  if(value?.format!==FORMAT||typeof value.data!=='string'||!source?.available()||!destination?.available())throw Error();
  const raw=source.decrypt(Buffer.from(value.data,'base64'));
  const parsed=JSON.parse(raw);
  const paired=!!parsed?.me?.id||parsed?.registered===true;
  return {paired,bytes:Buffer.from(JSON.stringify({format:FORMAT,data:destination.encrypt(raw).toString('base64')}))};
 }catch{throw Error('扫码会话无法安全转移，请在本机检查账号状态');}
}
function createAuthStore(folder,lib,vault){
 if(!vault?.available())throw Error('系统安全存储不可用');
 if(!lib.BufferJSON||typeof lib.initAuthCreds!=='function')throw Error('扫码凭据接口不兼容');
 fs.mkdirSync(folder,{recursive:true,mode:0o700});
 function fileName(name){
  const fixed=name.replace(/\//g,'__').replace(/:/g,'-');
  return /^[A-Za-z0-9_@.+=-]{1,230}\.json$/.test(fixed)&&!fixed.startsWith('.')?fixed:'record-'+crypto.createHash('sha256').update(name).digest('hex')+'.json';
 }
 function encode(raw){return JSON.stringify({format:FORMAT,data:Buffer.from(vault.encrypt(raw)).toString('base64')});}
 function decode(value){
  if(value?.format!==FORMAT||typeof value.data!=='string')throw Error('扫码凭据格式错误');
  return JSON.parse(vault.decrypt(Buffer.from(value.data,'base64')),lib.BufferJSON.reviver);
 }
 function atomic(file,text){const tmp=file+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600});fs.renameSync(tmp,file);}finally{try{fs.unlinkSync(tmp);}catch{}}}
 // Existing Baileys filenames are retained so legacy sessions can migrate without re-pairing.
 for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
  if(!entry.isFile()||!entry.name.endsWith('.json'))continue;
  const file=path.join(folder,entry.name),raw=fs.readFileSync(file,'utf8'),parsed=JSON.parse(raw);
  if(parsed?.format===FORMAT){decode(parsed);continue;}
  JSON.parse(raw,lib.BufferJSON.reviver);atomic(file,encode(raw));
 }
 function read(name){const file=path.join(folder,fileName(name));try{const stat=fs.lstatSync(file);if(!stat.isFile())throw Error('扫码凭据文件无效');return decode(JSON.parse(fs.readFileSync(file,'utf8')));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
 function write(name,value){atomic(path.join(folder,fileName(name)),encode(JSON.stringify(value,lib.BufferJSON.replacer)));}
 function remove(name){try{fs.unlinkSync(path.join(folder,fileName(name)));}catch(e){if(e.code!=='ENOENT')throw e;}}
 const creds=read('creds.json')||lib.initAuthCreds();
 return {state:{creds,keys:{
  get:async(type,ids)=>{const result=Object.create(null);for(const id of ids){let v=read(type+'-'+id+'.json');if(v&&type==='app-state-sync-key')v=lib.proto.Message.AppStateSyncKeyData.fromObject(v);result[id]=v;}return result;},
  set:async data=>{for(const [type,rows] of Object.entries(data))for(const [id,v] of Object.entries(rows||{})){const name=type+'-'+id+'.json';if(v===null||v===undefined)remove(name);else write(name,v);}},
 }},saveCreds:async()=>write('creds.json',creds)};
}
module.exports={createAuthStore,validRecordName,transferRecord};
