'use strict';
const fs=require('node:fs'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const valid=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
function idsFor(input){
 if(!Array.isArray(input)||input.length>64||input.some(id=>!valid(id)))throw Error('无效待确认请求编号');
 return [...new Set(input)];
}
function exists(file){
 try{fs.statSync(file);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}
}
function presentIds(files,ids){
 const found=new Set();
 for(const file of new Set(files)){
  if(!exists(file)){if(exists(file+'-wal')||exists(file+'-shm'))throw Error('账号数据库暂不可核对');continue;}
  const db=new DatabaseSync(file,{readOnly:true});
  try{
   if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='outgoing'").get())continue;
   const query=db.prepare('SELECT id FROM outgoing WHERE id=?');
   for(const id of ids)if(!found.has(id)&&query.get(id))found.add(id);
  }finally{db.close();}
 }
 return found;
}
function createManualRecovery(dataDir){
 const file=path.join(dataDir,'manual-recovery.sqlite');
 function cancelled(id){
  if(!valid(id)||!exists(file))return false;
  const db=new DatabaseSync(file,{readOnly:true});
  try{return !!db.prepare('SELECT 1 FROM cancelled WHERE id=?').get(id);}finally{db.close();}
 }
 function cancelMissing(files,input){
  const ids=idsFor(input);if(!ids.length)return {released:[],retained:[]};
  // Synchronous scan and insert: no reply handler can insert a new outgoing row
  // between the scan and recording the cancellation in this process.
  const found=presentIds(files,ids),released=ids.filter(id=>!found.has(id));
  if(released.length){
   const db=new DatabaseSync(file);
   try{
    db.exec('CREATE TABLE IF NOT EXISTS cancelled(id TEXT PRIMARY KEY); BEGIN IMMEDIATE');
    try{const insert=db.prepare('INSERT OR IGNORE INTO cancelled(id) VALUES(?)');for(const id of released)insert.run(id);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
   }finally{db.close();}
  }
  return {released,retained:ids.filter(id=>found.has(id))};
 }
 return {cancelled,cancelMissing};
}
module.exports={createManualRecovery,idsFor};
