'use strict';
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
module.exports={readConfig,writeConfig};
