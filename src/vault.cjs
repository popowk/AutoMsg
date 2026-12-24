'use strict';
const crypto=require('node:crypto');
function keyVault(key){
 if(!Buffer.isBuffer(key)||key.length!==32)throw Error('需要 32 字节加密密钥');
 return {available:()=>true,encrypt(value){
  const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);
  const data=Buffer.concat([c.update(value,'utf8'),c.final()]);
  return Buffer.concat([Buffer.from([1]),iv,c.getAuthTag(),data]);
 },decrypt(bytes){
  if(bytes.length<29||bytes[0]!==1)throw Error('AutoMsg 凭据格式无效');
  const d=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(1,13));
  d.setAuthTag(bytes.subarray(13,29));
  return Buffer.concat([d.update(bytes.subarray(29)),d.final()]).toString('utf8');
 }};
}
function readConfig(value,vault){
 if(value?.format==='automsg-os-encrypted-v1'){
  if(!vault?.available())throw Error('系统安全存储不可用');
  const raw=vault.decrypt(Buffer.from(value.data,'base64'));
  return JSON.parse(raw);
 }
 return value;
}
function writeConfig(value,vault){
 if(!vault)return value; // headless tests/development only
 if(!vault.available())throw Error('系统安全存储不可用，拒绝明文保存');
 return {format:'automsg-os-encrypted-v1',data:Buffer.from(vault.encrypt(JSON.stringify(value))).toString('base64')};
}
module.exports={readConfig,writeConfig,keyVault};
