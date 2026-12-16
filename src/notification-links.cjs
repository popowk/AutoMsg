'use strict';
const crypto=require('node:crypto');
const {linkMinutes}=require('./notifications.cjs');
const hash=token=>crypto.createHash('sha256').update(token).digest('hex');
const MAX_LINKS=4096;
const LEGACY_TOKEN=/^[a-f0-9]{64}$/;
const COMPACT_TOKEN=/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/; // Canonical base64url of 32 random bytes.
const validNotificationToken=token=>typeof token==='string'&&(LEGACY_TOKEN.test(token)||COMPACT_TOKEN.test(token));
const TARGET_FORMAT=/^v1\.[A-Za-z0-9_-]{38,1600}$/;
const targetContext=Buffer.from('AutoMsg notification conversation v1');
const validAddress=x=>typeof x==='string'&&x.length>0&&x.length<=256;
function sealTarget(key,account,phone){
  const iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(targetContext);
  const encrypted=Buffer.concat([cipher.update(JSON.stringify([account,phone]),'utf8'),cipher.final()]);
  return 'v1.'+Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
}
function openTarget(key,target){
  if(!key||typeof target!=='string'||!TARGET_FORMAT.test(target))return null;
  try{
    const raw=Buffer.from(target.slice(3),'base64url');
    if(raw.toString('base64url')!==target.slice(3))return null;
    const decipher=crypto.createDecipheriv('aes-256-gcm',key,raw.subarray(0,12));
    decipher.setAAD(targetContext);
    decipher.setAuthTag(raw.subarray(12,28));
    const value=JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString('utf8'));
    return Array.isArray(value)&&value.length===2&&value.every(validAddress)?{account:value[0],phone:value[1]}:null;
  }catch{return null;}
}

// Only digests are retained. The server supplies both the origin and the
// destination policy, never the browser or the incoming WhatsApp message.
function createNotificationLinks({getConfig,getOrigin,activeAccount,getTargetKey,now=Date.now}){
  const rows=new Map();
  let nextExpiry=Infinity;
  function policy(slot){
    const config=getConfig();
    const settings=slot==='primary'?config.notification:slot==='secondary'?config.notification?.secondary:null;
    return config.password&&settings?.enabled===true&&settings.loginLink===true?settings:null;
  }
  function sweep(time=now()){
    if(time<nextExpiry)return;
    // Different destinations can expire out of insertion order.
    nextExpiry=Infinity;
    for(const [key,row] of rows){
      if(row.expires<=time)rows.delete(key);
      else nextExpiry=Math.min(nextExpiry,row.expires);
    }
  }
  function issue(account,phone,slot='primary'){
    const settings=policy(slot);
    if(!settings||!activeAccount(account)||!validAddress(account)||!validAddress(phone))return '';
    const origin=getOrigin();
    if(!origin)return '';
    const key=getTargetKey?.(true);
    const destination=key?sealTarget(key,account,phone):'';
    if(getTargetKey&&!destination)return '';
    const time=now(),expires=time+linkMinutes(settings.loginLinkMinutes)*60000;
    sweep(time);
    if(rows.size>=MAX_LINKS)rows.delete(rows.keys().next().value);
    const token=crypto.randomBytes(32).toString(destination?'base64url':'hex');
    rows.set(hash(token),{account,phone,origin,slot,expires});
    nextExpiry=Math.min(nextExpiry,expires);
    return origin+(destination?'/#c='+token+'.'+destination:'/#chat='+token);
  }
  function consume(token,origin,local,expected){
    if(!validNotificationToken(token)||(COMPACT_TOKEN.test(token)&&!expected))return null;
    const key=hash(token),row=rows.get(key);
    if(!row)return null;
    if(row.expires<=now()||!policy(row.slot)){rows.delete(key);return null;}
    if(expected&&(row.account!==expected.account||row.phone!==expected.phone))return null;
    if(row.origin!==origin||getOrigin()!==origin||(origin.startsWith('http://localhost:')&&!local))return null;
    rows.delete(key);
    return {account:row.account,phone:row.phone};
  }
  function clear(){rows.clear();nextExpiry=Infinity;}
  return {issue,consume,resolve:target=>openTarget(getTargetKey?.(false),target),clear,sweep,size:()=>rows.size};
}
module.exports={createNotificationLinks,validNotificationToken};
