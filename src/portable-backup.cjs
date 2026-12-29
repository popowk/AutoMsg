'use strict';
const crypto=require('node:crypto'),{promisify}=require('node:util');
const {validateRules,mediaIds}=require('./rules.cjs');
const {columns,transaction}=require('./sql.cjs');
const scrypt=promisify(crypto.scrypt),MAGIC=Buffer.from('AMSGBAK1'),MAX=64*1024*1024;
const TABLES=Object.freeze(['contacts','messages','outgoing','profiles','leads','notifications','quick_replies','media']);
const OPTIONAL_TABLES=Object.freeze(['outbound_receipts','intent_reviews']);
const interruptedTables=Object.freeze(['messages','outgoing','notifications']);
const typedColumns=(db,table)=>columns(db,table).map(c=>({name:c.name,type:c.type.toUpperCase()}));
function compatibleRules(db,rules){const available=new Set(db.prepare('SELECT id FROM media').all().map(r=>r.id));return rules.filter(r=>mediaIds(r).every(id=>available.has(id)));}
async function derive(password,salt){if(typeof password!=='string'||password.length<8||Buffer.byteLength(password)>1024)throw Error('备份密码至少 8 个字符');return scrypt(password,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024});}
async function seal(value,password){
 const raw=Buffer.from(JSON.stringify(value));if(raw.length>MAX-64)throw Error('跨设备备份超过 64 MB');
 const salt=crypto.randomBytes(16),iv=crypto.randomBytes(12),key=await derive(password,salt);
 try{const c=crypto.createCipheriv('aes-256-gcm',key,iv);c.setAAD(MAGIC);const data=Buffer.concat([c.update(raw),c.final()]);return Buffer.concat([MAGIC,salt,iv,c.getAuthTag(),data]);}finally{key.fill(0);raw.fill(0);}
}
async function open(bytes,password){
 if(!Buffer.isBuffer(bytes)||bytes.length<53||bytes.length>MAX||!bytes.subarray(0,8).equals(MAGIC))throw Error('无效备份文件');
 const key=await derive(password,bytes.subarray(8,24));let plain;
 try{const d=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(24,36));d.setAAD(MAGIC);d.setAuthTag(bytes.subarray(36,52));plain=Buffer.concat([d.update(bytes.subarray(52)),d.final()]);return JSON.parse(plain.toString('utf8'));}catch{throw Error('备份密码错误或文件损坏');}finally{key.fill(0);plain?.fill(0);}
}
function exportData(db,rules){
 const tables={};let bytes=0,total=0;
 for(const table of [...TABLES,...OPTIONAL_TABLES]){
  const cols=typedColumns(db,table),rows=[];
  for(const row of db.prepare('SELECT * FROM '+table).iterate()){
   if(++total>100000)throw Error('记录数量超过跨设备备份上限');
   const out={};for(const {name,type} of cols){const v=row[name];out[name]=type==='BLOB'?Buffer.from(v).toString('base64'):v;bytes+=typeof out[name]==='string'?Buffer.byteLength(out[name])+16:24;if(bytes>MAX-1024*1024)throw Error('跨设备备份超过 64 MB');}rows.push(out);
  }
  tables[table]=rows;
 }
 return {format:1,rules:validateRules(rules),tables};
}
function importData(db,value){
 if(!value||value.format!==1||!value.tables||typeof value.tables!=='object')throw Error('备份格式不兼容');
 const rules=validateRules(value.rules);let total=0,mediaBytes=0;
 for(const table of [...TABLES,...OPTIONAL_TABLES])if(db.prepare('SELECT COUNT(*) n FROM '+table).get().n)throw Error('请导入至空白归档账号');
 return transaction(db,()=>{let inserted=0;
  for(const table of [...TABLES,...OPTIONAL_TABLES]){
   if(OPTIONAL_TABLES.includes(table)&&!Object.hasOwn(value.tables,table))continue;
   const rows=value.tables[table],cols=typedColumns(db,table);if(!Array.isArray(rows))throw Error('备份表结构无效');
   if(table==='media'&&rows.length>500)throw Error('素材数量超过上限');
   // A normal exported table uses one statement for all rows. Older formats may omit fields.
   const prepared=new Map();
   for(const row of rows){
    if(++total>100000||!row||typeof row!=='object'||Array.isArray(row))throw Error('备份记录无效');
    const names=cols.filter(c=>Object.hasOwn(row,c.name));if(!names.length)throw Error('备份记录缺失');
    const values=names.map(({name,type})=>{
     let v=row[name];if(type==='INTEGER'){if(!Number.isSafeInteger(v))throw Error('整数记录无效');}
     else if(type==='TEXT'){if(typeof v!=='string'||v.length>1024*1024)throw Error('文本记录无效');}
     else if(type==='BLOB'){if(typeof v!=='string'||v.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(v))throw Error('素材记录无效');v=Buffer.from(v,'base64');if(v.length>16*1024*1024)throw Error('素材过大');mediaBytes+=v.length;if(mediaBytes>512*1024*1024)throw Error('素材容量超限');}
     else throw Error('未知字段类型');
     // Imported examples require fresh approval for the destination account.
     if(table==='intent_reviews'&&name==='status')return 'labeled';
     if(table==='intent_reviews'&&['embedding','scores'].includes(name))return '';
     if(name==='state'&&interruptedTables.includes(table)&&['pending','sending'].includes(v))return 'interrupted';
     if(table==='contacts'&&name==='paused')return 1;
     if(table==='messages'&&name==='unread')return 0;
     if(table==='messages'&&name==='attachment')return '';
     return v;
    });
    if(table==='media'&&(!['image/jpeg','image/png','video/mp4','application/pdf'].includes(row.mime)||typeof row.size!=='number'||Buffer.from(row.data,'base64').length!==row.size||!['image','video','document'].includes(row.kind)))throw Error('素材元数据无效');
    const signature=names.map(c=>c.name).join(',');let put=prepared.get(signature);if(!put){put=db.prepare('INSERT INTO '+table+'('+signature+') VALUES('+names.map(()=>'?').join(',')+')');if(prepared.size<16)prepared.set(signature,put);}
    inserted+=Number(put.run(...values).changes);
   }
  }
  db.exec("UPDATE contacts SET paused=1,takeover_reason='',takeover_at=0; UPDATE messages SET unread=0");
  const compatible=compatibleRules(db,rules).map(r=>({...r,enabled:false}));
  return {inserted,rules:compatible,skipped:rules.length-compatible.length};
 });
}
module.exports={MAX,TABLES,OPTIONAL_TABLES,interruptedTables,compatibleRules,seal,open,exportData,importData};
