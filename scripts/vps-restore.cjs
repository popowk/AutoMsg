'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {createGunzip}=require('node:zlib');
const {Writable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {transferRecord,validRecordName}=require('../src/auth-store.cjs');
const {MAGIC,LEGACY,transferVault,recordLimit,sessionRecords,shared,accountFiles,totals,check,keyFor}=require('../src/vps-migration.cjs');
const {keyVault,requireNode26}=require('./lite-host.cjs');
const {writeConfig,readConfig}=require('../src/vault.cjs');
const {validateRules}=require('../src/rules.cjs');
const {domainOrigin}=require('../src/user-access.cjs');
const privateFile={flag:'wx',mode:0o600};
const marker='.automsg-lite-v1',hold='.awaiting-cutover';
const invalid=()=>Error('迁移包不完整或格式不兼容');
const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8'));
// Exact-length reads avoid buffering a large SQLite file or attachment.
async function unpack(stream,root,source,target){
 const iterator=stream[Symbol.asyncIterator]();
 let block=Buffer.alloc(0),config,report;
 async function take(length,fd){
  const result=fd===undefined?Buffer.alloc(length):null;
  for(let offset=0;offset<length;){
   if(!block.length){const next=await iterator.next();if(next.done)throw invalid();block=next.value;}
   const n=Math.min(block.length,length-offset);
   if(result)block.copy(result,offset,0,n);
   else fs.writeFileSync(fd,block.subarray(0,n));
   block=block.subarray(n);offset+=n;
  }
  return result;
 }
 const seen=new Set();
 let allowed,phones;
 while(!report){
  const len=(await take(4)).readUInt32BE();
  if(!len||len>512)throw invalid();
  const {name,size}=JSON.parse((await take(len)).toString('utf8'));
  if(typeof name!=='string'||!Number.isSafeInteger(size)||size<0)throw invalid();
  if(!config){
   if(name!=='settings.json'||size>128*1024*1024)throw invalid();
   config=JSON.parse((await take(size)).toString('utf8'));
   allowed=new Set([...shared,...accountFiles(config),'cloud-usage.json']);
   phones=new Set(config.accounts.map(a=>a.phone));
  }else if(name.startsWith('native-sessions/')){
   const parts=name.split('/'),[,phone,record]=parts;
   if(!source||parts.length!==3||!phones.has(phone)||!validRecordName(record)||size>recordLimit||
      !config.accounts.some(a=>a.phone===phone&&a.kind==='native'))throw invalid();
   const dir=path.join(root,'native-sessions',phone);
   fs.mkdirSync(dir,{recursive:true,mode:0o700});
   const {bytes}=transferRecord(await take(size),source,target);
   fs.writeFileSync(path.join(dir,record),bytes,privateFile);
  }else if(name==='manifest.json'){
   if(size>65536)throw invalid();
   report=JSON.parse((await take(size)).toString('utf8'));
  }else{
   const cache=/^chat-cache\/(\d{5,30})\/[a-f0-9]{64}\.cache$/.exec(name);
   if(cache){
    if(!phones.has(cache[1]))throw invalid();
    fs.mkdirSync(path.join(root,'chat-cache',cache[1]),{recursive:true,mode:0o700});
   }else{
    if(!allowed.has(name)||seen.has(name))throw invalid();
    seen.add(name);
   }
   const fd=fs.openSync(path.join(root,name),'wx',0o600);
   try{await take(size,fd);}finally{fs.closeSync(fd);}
  }
 }
 if(block.length||!(await iterator.next()).done||!Array.isArray(report.files)||report.files.length!==seen.size||report.files.some(name=>!seen.has(name)))throw invalid();
 return {config,report};
}
async function extract(file,password,root,target){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
 let key,wrapped;
 try{
  const st=fs.fstatSync(fd),prefix=Buffer.alloc(MAGIC.length+28),tag=Buffer.alloc(16);
  if(!st.isFile()||st.size<=prefix.length+16||fs.readSync(fd,prefix,0,prefix.length,0)!==prefix.length||![MAGIC,LEGACY].some(m=>prefix.subarray(0,m.length).equals(m))||fs.readSync(fd,tag,0,16,st.size-16)!==16)throw invalid();
  key=await keyFor(password,prefix.subarray(MAGIC.length,MAGIC.length+16));
  function decrypt(){
   const d=crypto.createDecipheriv('aes-256-gcm',key,prefix.subarray(-12));d.setAAD(prefix);d.setAuthTag(tag);
   return [fs.createReadStream(file,{fd,start:prefix.length,end:st.size-17,autoClose:false}),d];
  }
  // Authenticate before interpreting any record, then verify again on extraction.
  try{await pipeline(...decrypt(),new Writable({write(_chunk,_encoding,done){done();}}));}
  catch{throw Error('迁移密码错误或文件损坏');}
  if(prefix.subarray(0,MAGIC.length).equals(MAGIC))wrapped=transferVault(key);
  let data;
  await pipeline(...decrypt(),createGunzip(),async source=>{data=await unpack(source,root,wrapped,target);});
  return data;
 }finally{wrapped?.clear();key?.fill(0);fs.closeSync(fd);}
}
function verify(root,config,report,vault){
 validateRules(config.rules);
 for(const account of config.accounts)validateRules(account.rules||[]);
 const files=new Set([...accountFiles(config),...shared,'cloud-usage.json']);
 for(const name of report.files){
  if(!files.has(name))throw invalid();
  if(!name.endsWith('.sqlite'))continue;
  const db=new DatabaseSync(path.join(root,name),{readOnly:true});
  try{check(db);}finally{db.close();}
 }
 const result=totals(root,config);
 for(const field of Object.keys(result))if(field!=='bytes'&&result[field]!==report[field])throw Error('迁移前后数据数量不一致');
 const sessions=sessionRecords(root,config);
 let paired=0;
 for(const {name} of sessions){
  const state=transferRecord(fs.readFileSync(path.join(root,name)),vault,vault);
  if(name.endsWith('/creds.json')&&state.paired)paired++;
 }
 if(sessions.length!==(report.sessionRecords??0)||paired!==(report.paired??0))throw Error('扫码会话数量不一致，请重新迁移');
 return {...result,paired,sessionRecords:sessions.length,held:report.held,started:report.started};
}
async function restore(file,destination,password){
 // Never merge or replace an existing installation, even an empty directory.
 fs.mkdirSync(destination,{mode:0o700});
 const root=path.join(destination,'data'),key=crypto.randomBytes(32);
 try{
  fs.mkdirSync(root,{mode:0o700});
  const {config,report}=await extract(file,password,root,keyVault(key));
  const result=verify(root,config,report,keyVault(key));
  config.lan={enabled:false};
  for(const account of config.accounts)if(account.kind==='native')account.nativeRunning=false;
  fs.writeFileSync(path.join(destination,'vault.key'),key,privateFile);
  fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify(writeConfig(config,keyVault(key))),privateFile);
  fs.writeFileSync(path.join(destination,'report.json'),JSON.stringify(report),privateFile);
  fs.writeFileSync(path.join(root,hold),'AutoMsg Lite\n',privateFile);
  return result;
 }catch(e){fs.rmSync(destination,{recursive:true,force:true});throw e;}
 finally{key.fill(0);}
}
function activate(destination,origin){
 if(!origin?.startsWith('https://')||domainOrigin(origin.slice(8))!==origin)throw Error('请输入 HTTPS 访问域名，可含端口，不含路径');
 const root=path.join(destination,'data'),settings=path.join(root,'settings.json'),pending=path.join(root,hold);
 if(fs.existsSync(path.join(root,marker))||!fs.existsSync(pending)||fs.existsSync(path.join(root,'.running')))throw Error('只能启用待切换的新实例');
 const key=fs.readFileSync(path.join(destination,'vault.key'));
 try{
  const vault=keyVault(key),config=readConfig(readJson(settings),vault);
  const result=verify(root,config,readJson(path.join(destination,'report.json')),vault);
  const tmp=settings+'.new';
  fs.writeFileSync(tmp,JSON.stringify(writeConfig({...config,webOrigin:origin},vault)),privateFile);
  fs.renameSync(tmp,settings);
  fs.renameSync(pending,path.join(root,marker));
  return result;
 }finally{key.fill(0);}
}
async function init(destination,origin,password){
 if(!origin?.startsWith('https://')||domainOrigin(origin.slice(8))!==origin)throw Error('请输入 HTTPS 访问域名，可含端口，不含路径');
 if(typeof password!=='string'||password.trim().length<12||password.length>1024)throw Error('新管理员密码需为 12 至 1024 个字符');
 const salt=crypto.randomBytes(32).toString('hex'),hash=await require('../src/server.cjs').hashPassword(password,salt);
 const key=crypto.randomBytes(32),root=path.join(destination,'data');
 fs.mkdirSync(destination,{mode:0o700});
 try{
  fs.mkdirSync(root,{mode:0o700});
  fs.writeFileSync(path.join(destination,'vault.key'),key,privateFile);
  const config={password:{salt,hash},rules:[],accounts:[],lan:{enabled:false},webOrigin:origin};
  fs.writeFileSync(path.join(root,'settings.json'),JSON.stringify(writeConfig(config,keyVault(key))),privateFile);
  fs.writeFileSync(path.join(root,marker),'AutoMsg Lite\n',privateFile);
 }catch(e){fs.rmSync(destination,{recursive:true,force:true});throw e;}
 finally{key.fill(0);}
}
async function main(){
 requireNode26();
 const [cmd,a,b,...rest]=process.argv.slice(2);
 if(cmd==='activate'&&a&&b&&rest.length===1&&rest[0]==='--source-stopped'){
  console.log(activate(path.resolve(a),b));console.log('已启用。请启动 VPS 服务，在账号管理中点击启动以恢复原连接。仅在 WhatsApp 要求时重新扫码。');return;
 }
 if(!['init','restore'].includes(cmd)||!a||!b||rest.length||process.stdin.isTTY)throw Error('恢复需要从标准输入读取迁移密码。请参阅 VPS 迁移说明。');
 let password='';
 process.stdin.setEncoding('utf8');
 for await(const chunk of process.stdin){password+=chunk;if(password.length>1026)throw invalid();}
 if(cmd==='init'){await init(path.resolve(a),b,password.replace(/\r?\n$/,''));console.log('已初始化空实例，管理员为 admin');return;}
 console.log(await restore(path.resolve(a),path.resolve(b),password.replace(/\r?\n$/,'')));
 console.log('离线核对通过。请确认旧端已停机，再执行 activate。');
}
if(require.main===module)main().catch(e=>{console.error(e.code==='EEXIST'?'目标目录已存在，请使用新目录':/^[一-龥]/.test(e.message)?e.message:'恢复失败，请检查迁移包、目录权限和可用空间');process.exitCode=1;});
module.exports={restore,activate,init};
