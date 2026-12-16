'use strict';
const crypto=require('node:crypto');
const {linkMinutes}=require('./notifications.cjs');
const hash=token=>crypto.createHash('sha256').update(token).digest('hex');
const MAX_LINKS=4096;

// Only digests are retained. The server supplies both the origin and the
// destination policy, never the browser or the incoming WhatsApp message.
function createNotificationLinks({getConfig,getOrigin,activeAccount,now=Date.now}){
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
    if(!settings||!activeAccount(account)||typeof phone!=='string'||!phone||phone.length>256)return '';
    const origin=getOrigin();
    if(!origin)return '';
    const time=now(),expires=time+linkMinutes(settings.loginLinkMinutes)*60000;
    sweep(time);
    if(rows.size>=MAX_LINKS)rows.delete(rows.keys().next().value);
    const token=crypto.randomBytes(32).toString('hex');
    rows.set(hash(token),{account,phone,origin,slot,expires});
    nextExpiry=Math.min(nextExpiry,expires);
    return origin+'/#chat='+token;
  }
  function consume(token,origin,local){
    if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return null;
    const key=hash(token),row=rows.get(key);
    if(!row)return null;
    if(row.expires<=now()||!policy(row.slot)){rows.delete(key);return null;}
    if(row.origin!==origin||getOrigin()!==origin||(origin.startsWith('http://localhost:')&&!local))return null;
    rows.delete(key);
    return {account:row.account,phone:row.phone};
  }
  function clear(){rows.clear();nextExpiry=Infinity;}
  return {issue,consume,clear,sweep,size:()=>rows.size};
}
module.exports={createNotificationLinks};
