'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync,backup}=require('node:sqlite');
const {Readable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {createGzip}=require('node:zlib');
const {promisify}=require('node:util');
const {transaction}=require('./sql.cjs');
const {validRecordName,transferRecord}=require('./auth-store.cjs');
const {keyVault}=require('./vault.cjs');
const MAGIC=Buffer.from('AMVPS002'),LEGACY=Buffer.from('AMVPS001');
const recordLimit=16*1024*1024;
function transferVault(key){
 const derived=Buffer.from(crypto.hkdfSync('sha256',key,MAGIC,'AutoMsg paired devices',32));
 return {...keyVault(derived),clear:()=>derived.fill(0)};
}
const shared=['user-access.sqlite','notification-links.sqlite','manual-recovery.sqlite','account-alerts.sqlite','account-alerts-secondary.sqlite'];
const privateFile={flag:'wx',mode:0o600};
const dbName=a=>a.legacy?'messages.sqlite':'messages-'+a.phone+'.sqlite';
const cachePattern=/^[a-f0-9]{64}\.cache$/;
const present=file=>{try{return fs.lstatSync(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}};
function regular(file){
 const st=present(file);
 if(st&&!st.isFile())throw Error('迁移文件类型异常');
 return st;
}
function directory(dir){
 const st=present(dir);
 if(st&&!st.isDirectory())throw Error('迁移目录类型异常');
 return !!st;
}
function accountFiles(config){
 if(!config.password||!Array.isArray(config.accounts)||config.accounts.some(a=>typeof a.phone!=='string'||!/^\d{5,30}$/.test(a.phone))||
    new Set(config.accounts.map(dbName)).size!==config.accounts.length)throw Error('账号配置无效');
 return config.accounts.map(dbName);
}
function pendingIngest(root,config){
 const folder=path.join(root,'native-sessions');
 if(!directory(folder))return false;
 return config.accounts.some(a=>directory(path.join(folder,a.phone))&&present(path.join(folder,a.phone,'.ingest-v1')));
}
function* caches(root,config){
 const folder=path.join(root,'chat-cache');
 if(!directory(folder))return;
 for(const {phone} of config.accounts){
  const dir=path.join(folder,phone);
  if(!directory(dir))continue;
  for(const name of fs.readdirSync(dir)){
   if(!cachePattern.test(name))continue;
   const st=regular(path.join(dir,name));
   if(st)yield {name:'chat-cache/'+phone+'/'+name,size:st.size};
  }
 }
}
const hasTable=(db,name)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
function check(db){
 if(db.prepare('PRAGMA quick_check(1)').get().quick_check!=='ok')throw Error('数据库完整性检查失败');
}
function totals(root,config){
 const result={accounts:config.accounts.length,users:1+(config.users||[]).length,assignments:0,contacts:0,messages:0,outgoing:0,unread:0,media:0,cache:0,bytes:0,native:0,gateway:0};
 result.native=config.accounts.filter(a=>a.kind==='native').length;
 result.gateway=config.accounts.filter(a=>a.kind==='gateway').length;
 result.vless=config.accounts.filter(a=>a.networkProxy?.startsWith('vless://')).length;
 for(const name of [...accountFiles(config),...shared]){
  const file=path.join(root,name),st=regular(file);
  if(!st)continue;
  result.bytes+=st.size+(regular(file+'-wal')?.size||0);
  const db=new DatabaseSync(file,{readOnly:true});
  try{
   if(name==='user-access.sqlite')result.assignments=db.prepare('SELECT count(*) AS n FROM assignments WHERE active=1').get().n;
   if(!name.startsWith('messages'))continue;
   for(const table of ['contacts','messages','outgoing','media'])result[table]+=db.prepare('SELECT count(*) AS n FROM '+table).get().n;
   result.unread+=db.prepare('SELECT count(*) AS n FROM messages WHERE unread=1').get().n;
  }finally{db.close();}
 }
 for(const item of caches(root,config)){result.cache++;result.bytes+=item.size;}
 return result;
}
async function keyFor(password,salt){
 if(typeof password!=='string'||password.trim().length<12||Buffer.byteLength(password)>1024||/[\r\n]/.test(password))throw Error('迁移密码需至少 12 个字符');
 return promisify(crypto.scrypt)(password,salt,32,{N:65536,r:8,p:1,maxmem:128*1024*1024});
}
// Only operate on private SQLite snapshots. Never rewrite the live outboxes.
function prepareCopy(file,name){
 const db=new DatabaseSync(file);
 let held=0;
 try{
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON');
  check(db);
  transaction(db,()=>{
   if(name==='user-access.sqlite')db.exec('DELETE FROM sessions');
   if(name==='notification-links.sqlite'&&hasTable(db,'claims'))db.exec('DELETE FROM claims');
   if(name.startsWith('messages')&&hasTable(db,'native_read_queue'))db.exec('DELETE FROM native_read_queue');
   for(const table of ['messages','outgoing','notifications','notifications_secondary','alerts']){
    if(hasTable(db,table))held+=Number(db.prepare("UPDATE "+table+" SET state='interrupted' WHERE state IN ('pending','sending','retry_wait','handoff_wait')").run().changes);
   }
  });
 }finally{db.close();}
 return held;
}
const revision=db=>db.prepare('PRAGMA data_version').get().data_version;
async function snapshot(root,stage,config,current){
 if(pendingIngest(root,config))throw Error('有来信尚未入库，请稍后重试');
 const files=[],sources=[];
 let held=0;
 try{
  for(const name of [...accountFiles(config),...shared]){
   const from=path.join(root,name);
   if(!regular(from)){
    if(regular(from+'-wal')||regular(from+'-shm'))throw Error('数据库文件不完整，请先在原电脑核对');
    continue;
   }
   const db=new DatabaseSync(from,{readOnly:true});
   const source={name,db};sources.push(source);source.version=revision(db);
  }
  for(const {name,db} of sources){
   const file=path.join(stage,name);
   await backup(db,file,{rate:256});
   files.push(name);
  }
  if(!current()||pendingIngest(root,config)||sources.some(s=>revision(s.db)!==s.version)||
     accountFiles(config).some(name=>!files.includes(name)&&regular(path.join(root,name))))
   throw Error('快照期间有新消息或配置变动，请在业务空闲时重新导出');
 }finally{for(const {db} of sources)db.close();}
 for(const name of files)held+=prepareCopy(path.join(stage,name),name);
 const usage=path.join(root,'cloud-usage.json');
 if(regular(usage)){fs.copyFileSync(usage,path.join(stage,'cloud-usage.json'));files.push('cloud-usage.json');}
 return {files,held};
}
function header(name,size){
 const raw=Buffer.from(JSON.stringify({name,size}));
 const len=Buffer.alloc(4);len.writeUInt32BE(raw.length);return Buffer.concat([len,raw]);
}
function sessionRecords(root,config){
 const base=path.join(root,'native-sessions'),result=[];
 if(!directory(base))return result;
 for(const a of config.accounts){
  if(a.kind!=='native')continue;
  const folder=path.join(base,a.phone);
  if(!directory(folder))continue;
  const names=fs.readdirSync(folder).filter(n=>n.endsWith('.json')).sort();
  if(!names.length)continue;
  if(!names.includes('creds.json')||!names.every(validRecordName))throw Error('扫码会话文件不完整，请在本机核对');
  for(const name of names){
   const st=regular(path.join(folder,name));
   if(!st||st.size>recordLimit)throw Error('扫码会话文件异常');
   result.push({name:'native-sessions/'+a.phone+'/'+name,mtime:st.mtimeMs,size:st.size});
  }
 }
 return result;
}
async function* records(root,stage,config,files,report,source,wrapped){
 const settings=Buffer.from(JSON.stringify(config));
 yield header('settings.json',settings.length);yield settings;
 if(source){
  const list=sessionRecords(root,config);
  for(const entry of list){
   const raw=await fs.promises.readFile(path.join(root,entry.name),{flag:fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)});
   const {bytes,paired}=transferRecord(raw,source,wrapped);
   if(bytes.length>recordLimit)throw Error('扫码会话记录过大');
   yield header(entry.name,bytes.length);yield bytes;
   report.sessionRecords++;
   if(entry.name.endsWith('/creds.json')&&paired)report.paired++;
  }
  if(JSON.stringify(list)!==JSON.stringify(sessionRecords(root,config)))throw Error('扫码会话已变化，请停止连接后重试');
 }
 for(const name of files){
  const file=path.join(stage,name);
  yield header(name,regular(file).size);yield* fs.createReadStream(file);
 }
 for(const {name,size} of caches(root,config)){
  const file=path.join(root,name);
  const fd=await fs.promises.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
   const st=await fd.stat();
   if(!st.isFile()||st.size!==size)throw Error('附件缓存有变化，请重试');
   yield header(name,size);yield* fd.createReadStream({autoClose:false});
   report.cache++;report.bytes+=size;
  }finally{await fd.close();}
 }
 const manifest=Buffer.from(JSON.stringify(report));
 yield header('manifest.json',manifest.length);yield manifest;
}
async function exportMigration(root,config,password,current=()=>true,source=null){
 const salt=crypto.randomBytes(16),iv=crypto.randomBytes(12),prefix=Buffer.concat([source?MAGIC:LEGACY,salt,iv]);
 const key=await keyFor(password,salt),wrapped=transferVault(key);
 let stage;
 try{
  const dir=path.join(root,'migrations');
  if(!directory(dir))fs.mkdirSync(dir,{mode:0o700});
  stage=fs.mkdtempSync(path.join(dir,'.building-'));
  const started=Date.now(),{files,held}=await snapshot(root,stage,config,current);
  const report={...totals(stage,config),held,started,files,sessionRecords:0,paired:0};
  if(Buffer.byteLength(JSON.stringify(config))>128*1024*1024)throw Error('配置超过 128 MB，请先精简设置');
  const tmp=path.join(stage,'archive.partial'),file=path.join(dir,'AutoMsg-'+started+'-'+crypto.randomUUID()+'.amvps');
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(prefix);
  fs.writeFileSync(tmp,prefix,privateFile);
  await pipeline(Readable.from(records(root,stage,config,files,report,source,wrapped)),createGzip({level:1}),cipher,fs.createWriteStream(tmp,{flags:'a'}));
  fs.appendFileSync(tmp,cipher.getAuthTag());
  if(!current())throw Error('导出期间管理员会话或配置已变更，请重试');
  const bytes=fs.statSync(tmp).size;
  fs.renameSync(tmp,file);
  return {file,bytes,report};
 }finally{wrapped.clear();key.fill(0);if(stage)fs.rmSync(stage,{recursive:true,force:true});}
}
module.exports={MAGIC,LEGACY,transferVault,sessionRecords,recordLimit,shared,accountFiles,totals,check,keyFor,exportMigration};
