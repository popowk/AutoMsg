'use strict';
const crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {linkMinutes}=require('./notifications.cjs');
const hash=token=>crypto.createHash('sha256').update(token).digest('hex');
const MAX_LINKS=4096;
const LEGACY_TOKEN=/^[a-f0-9]{64}$/;
const COMPACT_TOKEN=/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/; // Canonical base64url of 32 random bytes.
const SHORT_TOKEN=/^[A-Za-z0-9_-]{21}[AQgw]$/; // 16 random bytes, canonical base64url.
const SHORT_TARGET=/^s\.([a-f0-9]{64})$/;
const shortLocator=token=>typeof token==='string'&&SHORT_TOKEN.test(token)?'s.'+hash(token):'';
const validNotificationToken=token=>typeof token==='string'&&(LEGACY_TOKEN.test(token)||COMPACT_TOKEN.test(token)||SHORT_TOKEN.test(token));
const TARGET_FORMAT=/^v1\.[A-Za-z0-9_-]{38,1600}$/;
const targetContext=Buffer.from('AutoMsg notification conversation v1');
const validAddress=x=>typeof x==='string'&&x.length>0&&x.length<=256;
function sealTarget(key,account,phone,context=targetContext){
  const iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(context);
  const encrypted=Buffer.concat([cipher.update(JSON.stringify([account,phone]),'utf8'),cipher.final()]);
  return 'v1.'+Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
}
function openTarget(key,target,context=targetContext){
  if(!key||typeof target!=='string'||!TARGET_FORMAT.test(target))return null;
  try{
    const raw=Buffer.from(target.slice(3),'base64url');
    if(raw.toString('base64url')!==target.slice(3))return null;
    const decipher=crypto.createDecipheriv('aes-256-gcm',key,raw.subarray(0,12));
    decipher.setAAD(context);
    decipher.setAuthTag(raw.subarray(12,28));
    const value=JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString('utf8'));
    return Array.isArray(value)&&value.length===2&&value.every(validAddress)?{account:value[0],phone:value[1]}:null;
  }catch{return null;}
}

// Only digests are retained. The server supplies both the origin and the
// destination policy, never the browser or the incoming WhatsApp message.
function createNotificationLinks({getConfig,getOrigin,activeAccount,getTargetKey,targetFile,now=Date.now}){
  // Only a digest and its encrypted, authenticated destination survive a
  // restart. A database row can never authorize a login.
  let db,insert,lookup;
  function openIndex(){
    if(db)return;
    const index=new DatabaseSync(targetFile);
    try{
      index.exec('CREATE TABLE IF NOT EXISTS targets(id BLOB PRIMARY KEY, destination TEXT NOT NULL) WITHOUT ROWID');
      index.exec('CREATE TABLE IF NOT EXISTS claims(id BLOB PRIMARY KEY, issued INTEGER, expires INTEGER, slot TEXT, origin TEXT) WITHOUT ROWID');
      index.exec('CREATE INDEX IF NOT EXISTS claims_expiry ON claims(expires)');
      insert=index.prepare('INSERT INTO targets(id,destination) VALUES(?,?)');
      lookup=index.prepare('SELECT destination FROM targets WHERE id=?');
      db=index;
    }catch(error){index.close();throw error;}
  }
  function resolve(target){
    const key=getTargetKey?.(false);
    const short=typeof target==='string'&&SHORT_TARGET.exec(target);
    if(!short)return openTarget(key,target);
    if(!key||!targetFile)return null;
    openIndex();
    return openTarget(key,lookup.get(Buffer.from(short[1],'hex'))?.destination,Buffer.from(target));
  }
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
    if(getTargetKey&&!key)return '';
    let token,url;
    if(key&&targetFile){
      try{
        token=crypto.randomBytes(16).toString('base64url');
        const locator=shortLocator(token);
        openIndex();
        insert.run(Buffer.from(locator.slice(2),'hex'),sealTarget(key,account,phone,Buffer.from(locator)));
        url=origin+'/#'+token;
      }catch{
        // Storage unavailable: deliver the original self-contained link.
        url='';
      }
    }
    if(!url){
      token=crypto.randomBytes(32).toString(key?'base64url':'hex');
      url=origin+(key?'/#c='+token+'.'+sealTarget(key,account,phone):'/#chat='+token);
    }
    const time=now(),expires=time+linkMinutes(settings.loginLinkMinutes)*60000;
    sweep(time);
    if(rows.size>=MAX_LINKS)rows.delete(rows.keys().next().value);
    if(db&&SHORT_TOKEN.test(token)){
      db.prepare('DELETE FROM claims WHERE expires<=?').run(time);
      db.prepare('INSERT INTO claims VALUES(?,?,?,?,?)').run(Buffer.from(hash(token),'hex'),time,expires,slot,origin);
    }
    rows.set(hash(token),{account,phone,origin,slot,expires,issued:time});
    nextExpiry=Math.min(nextExpiry,expires);
    return url;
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
  // A locator alone is never sufficient to claim a customer. Require the
  // original random code, an authenticated operator and the issuing origin.
  function issuedAt(token,origin,local,expected){
    if(!validNotificationToken(token)||!expected)return null;
    let row=rows.get(hash(token));
    if(shortLocator(token)&&targetFile){
      openIndex();
      row=db.prepare('SELECT * FROM claims WHERE id=?').get(Buffer.from(hash(token),'hex'));
      const target=resolve(shortLocator(token));
      if(target?.account!==expected.account||target?.phone!==expected.phone)return null;
    }else if(row?.account!==expected.account||row?.phone!==expected.phone)return null;
    if(!row||row.expires<=now()||!policy(row.slot)||row.origin!==origin||getOrigin()!==origin||(origin.startsWith('http://localhost:')&&!local))return null;
    return row.issued;
  }
  function clear(){
    rows.clear();nextExpiry=Infinity;
    if(targetFile&&(db||require('node:fs').existsSync(targetFile))){openIndex();db.exec('DELETE FROM claims');}
  }
  function close(){rows.clear();nextExpiry=Infinity;db?.close();db=insert=lookup=null;}
  return {issue,consume,resolve,issuedAt,clear,close,sweep,size:()=>rows.size};
}
module.exports={createNotificationLinks,validNotificationToken,shortLocator};
