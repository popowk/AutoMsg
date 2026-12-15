'use strict';
const fs=require('node:fs');
// Cache only fixed SQL text per live connection. Never cache rows or bind values.
const caches=new WeakMap();
function statement(db,sql){
 let cache=caches.get(db);if(!cache){cache=new Map();caches.set(db,cache);}
 let stmt=cache.get(sql);
 if(stmt){cache.delete(sql);cache.set(sql,stmt);return stmt;}
 stmt=db.prepare(sql);if(cache.size>=128)cache.delete(cache.keys().next().value);cache.set(sql,stmt);
 return stmt;
}
function cachedQuery(db,fn,valid=()=>true){
 let revision=-1,external=-1,value;
 return (...args)=>{
  if(db.isTransaction)return fn(...args); // Never retain a value observed inside an uncommitted transaction.
  // total_changes covers this connection; data_version covers committed writes
  // made through another connection (e.g. database maintenance).
  const current=statement(db,'SELECT total_changes() AS n, (SELECT data_version FROM pragma_data_version) AS v').get();
  if(current.n!==revision||current.v!==external||!valid(value,...args)){value=fn(...args);revision=current.n;external=current.v;}
  return value;
 };
}
function transaction(db,fn){
 db.exec('BEGIN IMMEDIATE');
 try{const result=fn();if(result&&typeof result.then==='function')throw Error('Transaction callback must be synchronous');db.exec('COMMIT');return result;}
 catch(e){try{db.exec('ROLLBACK');}catch{}throw e;}
}
function columns(db,table,schema='main'){
 if(!/^[a-z_]+$/.test(table)||!['main','recovery'].includes(schema))throw Error('数据库结构异常');
 const result=db.prepare('PRAGMA '+schema+'.table_info('+table+')').all();
 if(result.some(c=>!/^[a-z_]+$/.test(c.name)))throw Error('数据库结构异常');return result;
}
// Match the exact ECMAScript String.trim() whitespace set used by the reception worker.
const stopPredicate="lower(trim(body,char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) IN ('stop','unsubscribe','退订','取消订阅')";
function pendingStop(db,phone){return !!statement(db,"SELECT 1 FROM messages WHERE phone=? AND state='pending' AND "+stopPredicate+" LIMIT 1").get(phone);}
// One indexed query for the entire bounded burst queue, not one JS/SQLite
// crossing per waiting customer. Keep the exact opt-out predicate shared.
function pendingPhones(db,phones,stopOnly=false){
 if(!phones.length)return new Set();
 const sql="SELECT j.value AS phone FROM json_each(?) j WHERE EXISTS(SELECT 1 FROM messages m WHERE m.phone=j.value AND m.state='pending'"+(stopOnly?" AND "+stopPredicate:"")+")";
 return new Set(statement(db,sql).all(JSON.stringify(phones)).map(row=>row.phone));
}
// SQLite already checkpoints automatically. Only truncate an unusually large
// retained WAL during idle maintenance; never delete history or run VACUUM.
function maintainWal(db,file,threshold=8*1024*1024){
 if(db.isTransaction||typeof file!=='string'||!file||file===':memory:')return false;
 let size;try{size=fs.statSync(file+'-wal').size;}catch(e){if(e.code==='ENOENT')return false;throw e;}
 if(size<threshold)return false;
 // PASSIVE never waits for readers. TRUNCATE is attempted only if all frames
 // were checkpointed, and may still decline if an external reader holds a lock.
 const row=db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
 if(!row||row.busy!==0||row.log!==row.checkpointed||row.log<0)return false;
 return db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()?.busy===0;
}
module.exports={statement,cachedQuery,transaction,columns,pendingStop,pendingPhones,maintainWal};
