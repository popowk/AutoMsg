'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {validateRules}=require('./rules.cjs');
const {columns,transaction}=require('./sql.cjs');
const portable=require('./portable-backup.cjs');
const {TABLES,OPTIONAL_TABLES,interruptedTables,compatibleRules}=portable;
const LIMIT=10;
function createBackups(db,{root,account,now=Date.now}){
 fs.mkdirSync(root,{recursive:true,mode:0o700});
 const idPattern=/^\d{13}-[a-f0-9-]{36}$/;
 const dir=id=>{if(typeof id!=='string'||!idPattern.test(id))throw Error('无效备份编号');return path.join(root,id);};
 function load(id){
  const folder=dir(id),meta=path.join(folder,'manifest.json'),file=path.join(folder,'data.sqlite');
  if(!fs.lstatSync(folder).isDirectory()||!fs.lstatSync(meta).isFile()||!fs.lstatSync(file).isFile())throw Error('无效备份');
  const m=JSON.parse(fs.readFileSync(meta,'utf8'));
  if(m.format!==1||m.account!==account||m.id!==id)throw Error('备份不属于当前账号');
  return {m,file,folder};
 }
 function list(){
  const result=[];
  for(const id of fs.readdirSync(root)){if(!idPattern.test(id))continue;try{const {m,file}=load(id);result.push({id,created:m.created,size:fs.statSync(file).size});}catch{}}
  return result.sort((a,b)=>b.id.localeCompare(a.id));
 }
 function snapshot(rules){
  const id=String(now()).padStart(13,'0')+'-'+crypto.randomUUID(),folder=dir(id);
  fs.mkdirSync(folder,{mode:0o700});
  try{
   db.prepare('VACUUM INTO ?').run(path.join(folder,'data.sqlite'));
   fs.chmodSync(path.join(folder,'data.sqlite'),0o600);
   fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify({format:1,account,id,created:now(),rules:validateRules(rules)}),{mode:0o600,flag:'wx'});
   return {id,created:now()};
  }catch(e){fs.rmSync(folder,{recursive:true,force:true});throw e;}
 }
 function remove(id){const {folder}=load(id);fs.rmSync(folder,{recursive:true,force:true});}
 function restore(id){
  const {m,file}=load(id),rules=validateRules(m.rules);
  // Only attach snapshots written in this account's private directory. No uploaded databases.
  // Restore missing rows; preserve newer records, do not replay historical outbound work.
  db.prepare('ATTACH DATABASE ? AS recovery').run(file);
  try{
   for(const name of TABLES)if(!db.prepare("SELECT 1 FROM recovery.sqlite_schema WHERE type='table' AND name=?").get(name))throw Error('备份结构不兼容');
   if(db.prepare('PRAGMA recovery.quick_check').all().some(x=>Object.values(x)[0]!=='ok'))throw Error('备份数据库损坏');
   const sourceColumns=table=>columns(db,table,'recovery').map(c=>c.name);
   const count=db.prepare('SELECT COUNT(*) n,COALESCE(SUM(size),0) bytes FROM media').get();
   const added=db.prepare('SELECT COUNT(*) n,COALESCE(SUM(size),0) bytes FROM recovery.media r WHERE NOT EXISTS(SELECT 1 FROM media m WHERE m.id=r.id)').get();
   if(count.n+added.n>500||count.bytes+added.bytes>512*1024*1024)throw Error('恢复后素材容量超限');
   return transaction(db,()=>{let restored=0;
   for(const table of TABLES){
    const from=new Set(sourceColumns(table)),common=columns(db,table).map(c=>c.name).filter(c=>from.has(c));
    const expr=common.map(c=>c==='state'&&interruptedTables.includes(table)?"CASE WHEN state IN ('pending','sending') THEN 'interrupted' ELSE state END":c==='unread'&&table==='messages'?'0':c);
    restored+=Number(db.prepare('INSERT OR IGNORE INTO main.'+table+'('+common.join(',')+') SELECT '+expr.join(',')+' FROM recovery.'+table).run().changes);
   }
   for(const table of OPTIONAL_TABLES)if(db.prepare("SELECT 1 FROM recovery.sqlite_schema WHERE type='table' AND name=?").get(table)){
    if(table==='intent_reviews'){
     // Restoring old data must not silently re-enable a removed sample.
     db.exec("INSERT OR IGNORE INTO main.intent_reviews(id,revision,label,status,text,language,mode,embedding,scores,updated) SELECT id,revision,label,'labeled',text,language,mode,'','',updated FROM recovery.intent_reviews WHERE id IN (SELECT id FROM main.messages)");
     continue;
    }
    db.exec('INSERT INTO main.outbound_receipts(phone,remote_id,level) SELECT phone,remote_id,level FROM recovery.outbound_receipts WHERE level IN (1,2) ON CONFLICT(phone,remote_id) DO UPDATE SET level=MAX(outbound_receipts.level,excluded.level)');
   }
   // A restored contact remains in its previous paused state; opt-outs must never be undone.
   if(sourceColumns('contacts').includes('opted_out'))db.exec("UPDATE contacts SET opted_out=1,paused=1 WHERE phone IN (SELECT phone FROM recovery.contacts WHERE opted_out=1) AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.phone=contacts.phone AND m.state='opted_in' AND m.received>(SELECT COALESCE(MAX(r.received),0) FROM recovery.messages r WHERE r.phone=m.phone AND r.state='opted_out'))");
   const compatible=compatibleRules(db,rules);
   return {restored,rules:compatible,skippedRules:rules.length-compatible.length};});
  }finally{db.exec('DETACH DATABASE recovery');}
 }
 return {list,snapshot,restore,remove,limit:LIMIT,portableData:rules=>portable.exportData(db,rules),importData:value=>portable.importData(db,value)};
}
module.exports={createBackups};
