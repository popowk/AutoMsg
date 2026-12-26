'use strict';
const path=require('node:path'),crypto=require('node:crypto'),fs=require('node:fs');
const {sharedCloudGuard}=require('./cloud-guard.cjs');
const {validateDelay,publicDelay}=require('./reply-delay.cjs');
const {createAccountAlerts}=require('./account-alerts.cjs');
const {mediaIds}=require('./rules.cjs');
const {createNative}=require('./native.cjs');
const {validateProxy,detectExit,publicProxy}=require('./network-proxy.cjs');
const {createReception}=require('./whatsapp.cjs');
function migrate(config){
  if(Array.isArray(config.accounts))return config;
  const legacy=config.whatsapp?.phone;
  const {whatsapp,...rest}=config;
  return {...rest,accounts:legacy?[{...whatsapp,label:'WhatsApp',rules:config.rules,legacy:true}]:[]};
}
function createAccounts({dataDir,getConfig,save,fetchImpl,nativeLoader,transportFactory,vault,cloudGuard=sharedCloudGuard,onChange=()=>{},issueNotificationLink=()=>'',now=Date.now}){
  // Keep retired accounts in their original database and keep the stored
  // configuration intact for rollback. Never resume or reuse their identity.
  const retired=new WeakMap();
  function historical(a){
    if(a.kind==='native')return a;
    if(!retired.has(a))retired.set(a,{...a,enabled:false,archived:true});
    return retired.get(a);
  }
  const services=new Map(),lastUsed=new Map();let draining=false;
  let rawRows,visibleRows;const list=()=>{const rows=getConfig().accounts;if(rows!==rawRows){rawRows=rows;visibleRows=rows.map(historical);}return visibleRows;};
  let indexed,byPhone;const find=phone=>{const rows=list();if(rows!==indexed){indexed=rows;byPhone=new Map(rows.map(a=>[a.phone,a]));}return byPhone.get(phone);};
  function closeTransport(value){if(value?.then){void value.then(closeTransport,()=>{});return;}try{value?.close();}catch{}}
  const profiles=()=>getConfig().proxyProfiles||[];
  function proxyList(){return profiles().map(p=>({id:p.id,label:p.label,address:publicProxy(p.url).networkProxyLabel,accounts:list().filter(a=>a.proxyProfile===p.id).length}));}
  function proxyAdd(input){const label=String(input.label||'').trim();if(!label||label.length>80||profiles().length>=50)throw Error('代理名称无效或数量已达上限');const url=validateProxy({networkMode:'proxy',networkProxy:input.url});const id=crypto.randomUUID();save({...getConfig(),proxyProfiles:[...profiles(),{id,label,url}]});return {id};}
  function proxyDelete(id){if(list().some(a=>a.proxyProfile===id))throw Error('代理正在被账号使用');save({...getConfig(),proxyProfiles:profiles().filter(p=>p.id!==id)});}
  const probes=new Map();
  function probe(url){
    const key=url||'';if(probes.has(key))return probes.get(key);
    const pending=performProbe(url).finally(()=>{if(probes.get(key)===pending)probes.delete(key);});probes.set(key,pending);return pending;
  }
  async function performProbe(url){
    if(!url)return detectExit(fetchImpl||globalThis.fetch);
    let t;try{if(!transportFactory)throw Error('当前基础版本不支持网络代理');t=await transportFactory(url);return await detectExit(t.fetch);}catch(e){return {ok:false,...(e?.code==='XRAY_RUNTIME_UNAVAILABLE'?{reason:'xray_runtime_unavailable'}:{})};}finally{closeTransport(t);}
  }
  async function proxyCheck(id){const p=profiles().find(p=>p.id===id);if(!p||!transportFactory)throw Error('代理不可用');return probe(p.url);}
  function networkValue(input,previous){
    let profile=input.proxyProfile||'';
    if(input.networkMode===undefined)profile=previous?.proxyProfile||'';
    if(input.networkMode==='system')profile='';
    const saved=profile?profiles().find(p=>p.id===profile):null;if(profile&&!saved)throw Error('代理配置不存在');
    const value=saved?saved.url:validateProxy(input,previous?.networkProxy||'');
    if(value&&!transportFactory)throw Error('当前基础版本不支持网络代理');
    if(previous&&value!==(previous.networkProxy||'')){
      if(services.get(previous.phone)&&!services.get(previous.phone).idle())throw Error('账号正在处理消息，请稍后修改代理');
      if(previous.kind==='native'&&!native.canConfigure(previous.phone))throw Error('请先停止扫码会话再修改代理');
    }
    return {networkProxy:value,proxyProfile:profile};
  }
  async function networkCheck(phone){
    const a=find(phone);if(a?.kind!=='native')return {ok:false,reason:'archived'};
    const url=a.networkProxy;
    return {...await probe(url),mode:url?'proxy':'system'};
  }
  const accountAlerts=createAccountAlerts({file:path.join(dataDir,'account-alerts.sqlite'),getSettings:()=>getConfig().notification,fetchImpl,now});
  const secondaryAlerts=createAccountAlerts({file:path.join(dataDir,'account-alerts-secondary.sqlite'),getSettings:()=>getConfig().notification?.secondary,fetchImpl,now});
  let monitorFlight=null;
  const readyAccounts=new Set();
  const native=createNative({root:path.join(dataDir,'native-sessions'),load:nativeLoader,vault,historyGraceMs:5000,network:phone=>{const value=find(phone)?.networkProxy;if(!value)return null;if(!transportFactory)throw Error('当前基础版本不支持网络代理');return transportFactory(value);},onChange:phone=>{onChange(phone);const a=find(phone);if(!a||a.archived||!native.receptionReady(phone)){readyAccounts.delete(phone);return;}if(!readyAccounts.has(phone)){readyAccounts.add(phone);service(phone).recover();}},onPhoneMapping:(phone,from,number)=>{const a=find(phone);if(a&&!a.archived)service(phone).learnNumber(from,number);},shouldRejectCall:(phone,customer)=>{const a=find(phone);if(!a?.enabled||a.archived)return false;const c=service(phone).contactRow(customer);return !c?.paused&&!c?.opted_out;},unknownPhones:phone=>{const a=find(phone);return a&&!a.archived?service(phone).unknownPhones():[];},onReceipt:(phone,customer,id,level)=>{const a=find(phone);if(a&&!a.archived)service(phone).recordReceipt(customer,id,level);},onRead:(phone,customer,ids)=>{const a=find(phone);if(a&&!a.archived)service(phone).markRead(customer,ids);},onMessage:(phone,items)=>{const a=find(phone);if(a&&!a.archived)service(phone).enqueue(items);}});
  function service(phone){
    const a=find(phone);
    if(!a)throw Error('账号不存在');
    lastUsed.set(phone,now());
    if(!services.has(phone))services.set(phone,createReception({
      file:path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+phone+'.sqlite'),
      getSettings:()=>{const a=find(phone);return a?.kind==='native'?{...a,nativeReady:()=>native.status(phone).ok,nativeReceptionReady:()=>native.receptionReady(phone),nativeSend:(...args)=>native.send(phone,...args),nativeRead:(customer,ids)=>native.read(phone,customer,ids),nativeDownload:(asset,maxBytes)=>native.download(phone,asset,maxBytes),nativeAvatar:(customer,verifiedPhone)=>native.avatar(phone,customer,verifiedPhone)}:a;},getRules:()=>find(phone)?.rules||[],getPresentation:()=>find(phone)?.presentation||null,backupRoot:path.join(dataDir,'backups',phone),cacheRoot:path.join(dataDir,'chat-cache',phone),
      getNotification:()=>find(phone)?.archived?null:getConfig().notification,getSpeech:()=>find(phone)?.archived?null:getConfig().speech,getTranslation:()=>find(phone)?.archived?null:getConfig().translation,getIntentRecognition:()=>find(phone)?.archived?null:getConfig().intentRecognition,cloudGuard,getVision:()=>find(phone)?.archived?null:getConfig().vision,getReplyDelay:()=>find(phone)?.replyDelay,account:phone,issueNotificationLink:(customer,slot)=>issueNotificationLink(phone,customer,slot),burstDelayMs:1200,getAccountName:()=>find(phone)?.label||phone,isDraining:()=>draining,onChange:()=>{lastUsed.set(phone,now());onChange(phone);},fetchImpl,translationFetchImpl:fetchImpl,
    }));
    return services.get(phone);
  }
  function updateAccount(phone,changes){save({...getConfig(),accounts:getConfig().accounts.map(a=>a.phone===phone?{...a,...changes}:a)});}
  function put(input,selected){
    const config=getConfig(),previous=selected?find(selected):undefined;
    if(selected&&!previous)throw Error('账号不存在');
    if(!previous&&list().length>=50)throw Error('账号数量过多');
    if(input?.kind!=='native'||(previous&&previous.kind!=='native'))throw Error('仅支持内置扫码账号');
    if(!nativeLoader)throw Error('当前环境缺少扫码引擎');
    const shared={presentation:previous?previous.presentation:config.presentation,replyDelay:input.replyDelay===undefined?publicDelay(previous?.replyDelay):validateDelay(input.replyDelay),rules:previous?.rules||structuredClone(config.rules),legacy:!!previous?.legacy,archived:!!previous?.archived};
    const persist=a=>{save({...config,accounts:previous?config.accounts.map(x=>x.phone===selected?a:x):[...config.accounts,a]});return publicAccount(a);};
    let phone=previous?.phone;
    if(!phone)do{phone='98'+crypto.randomBytes(8).readBigUInt64BE().toString().padStart(20,'0');}while(find(phone));
    return persist({phone,kind:'native',...networkValue(input,previous),nativeRunning:previous?.nativeRunning===true,enabled:!previous?.archived&&input.enabled===true,label:String(input.label||'WhatsApp').trim().slice(0,100),...shared});
  }
  function archive(phone,archived){
    const a=find(phone);if(!a||a.kind!=='native'||typeof archived!=='boolean')throw Error('无效账号');
    const instance=services.get(phone);if(!native.idle(phone)||(instance&&!instance.idle()))throw Error('账号正在处理消息，请稍后操作');
    // Persist first: a failed settings write must not stop a working account.
    updateAccount(phone,{archived,enabled:false,nativeRunning:false});
    native.stop(phone);
    if(archived){instance?.close();services.delete(phone);lastUsed.delete(phone);readyAccounts.delete(phone);}onChange(phone);
  }
  function deleteAccount(phone){
    const a=find(phone);if(!a||!/^\d{5,30}$/.test(phone))throw Error('账号不存在或编号无效');
    const instance=services.get(phone);if(!native.idle(phone)||(instance&&!instance.idle()))throw Error('账号正在处理消息');
    const resumeNative=a.kind==='native'&&!a.archived&&a.nativeRunning&&['WORKING','STARTING','SCAN_QR_CODE','RECONNECTING'].includes(native.status(phone).state);
    const file=path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+phone+'.sqlite');
    const sources=[file,file+'-wal',file+'-shm',path.join(dataDir,'backups',phone),path.join(dataDir,'native-sessions',phone),path.join(dataDir,'chat-cache',phone)];
    const trash=fs.mkdtempSync(path.join(dataDir,'.deleted-account-')),moved=[];
    try{
     if(a.kind==='native')native.stop(phone);instance?.close();services.delete(phone);lastUsed.delete(phone);
     for(const [i,source] of sources.entries()){try{fs.lstatSync(source);}catch(e){if(e.code==='ENOENT')continue;throw e;}const dest=path.join(trash,String(i));fs.renameSync(source,dest);moved.push([source,dest]);}
     save({...getConfig(),accounts:getConfig().accounts.filter(x=>x.phone!==phone)});
    }catch(e){
     let restored=true;
     for(const [source,dest] of moved.reverse())try{fs.renameSync(dest,source);}catch{restored=false;}
     // Never remove the staging folder if even one original file could not be restored.
     if(!restored){console.error('AutoMsg account rollback incomplete; preserved recovery folder');throw Error('删除失败，部分数据恢复失败，已保留恢复目录');}
     try{fs.rmSync(trash,{recursive:true,force:true});}catch{}
     if(resumeNative)void native.start(phone).catch(()=>{});
     onChange(phone);throw e;
    }
    // Only forget after the account deletion is durably committed.
    native.forget(phone);readyAccounts.delete(phone);onChange(phone);
    let cleanupPending=false;try{fs.rmSync(trash,{recursive:true,force:true});}catch{cleanupPending=true;}
    return {ok:true,cleanupPending};
  }
  function backup(phone){const a=find(phone),s=service(phone);if(!s.idle())throw Error('账号忙碌');if(s.backups.list().length>=s.backups.limit)throw Error('最多保留 10 个备份，请先清理旧备份');return s.backups.snapshot(a.rules);}
  function restore(phone,id){
    const a=find(phone),s=service(phone);if(!a.archived||!s.idle())throw Error('请先归档账号并等待消息处理结束');
    const result=s.backups.restore(id),ids=new Set(a.rules.map(r=>r.id)),special=new Set(a.rules.filter(r=>['welcome','fallback'].includes(r.mode)).map(r=>r.mode));
    const rules=[...a.rules];for(const r of result.rules){if(ids.has(r.id)||(['welcome','fallback'].includes(r.mode)&&special.has(r.mode)))continue;rules.push({...r,enabled:false});if(['welcome','fallback'].includes(r.mode))special.add(r.mode);}
    setRules(phone,rules);onChange(phone);return {restored:result.restored,addedRules:rules.length-a.rules.length,skippedRules:result.rules.length-(rules.length-a.rules.length)+result.skippedRules};
  }
  function portableExport(phone){const a=find(phone),s=service(phone);if(!s.idle())throw Error('账号忙碌');return {...s.backups.portableData(a.rules),source:{kind:a.kind||'cloud',cloudId:(!a.kind||a.kind==='cloud')?a.phone:'',label:a.label||'WhatsApp'}};}
  function portableImport(phone,value){
    const a=find(phone),s=service(phone);if(!a.archived||!s.idle())throw Error('请先归档空白账号');
    if(value?.source?.kind&&value.source.kind!==(a.kind||'cloud'))throw Error('备份账号接入类型不一致');
    if(value?.source?.kind==='cloud'&&((a.kind||'cloud')!=='cloud'||value.source.cloudId!==a.phone))throw Error('官方账号 ID 不一致');
    if(a.rules.length)throw Error('请先清空目标账号规则');
    const result=s.backups.importData(value);setRules(phone,result.rules);onChange(phone);return {inserted:result.inserted,addedRules:result.rules.length,skipped:result.skipped};
  }
  function portableNewNative(value){
    if(!nativeLoader)throw Error('当前版本不支持内置扫码');
    if(value?.source?.kind!=='native')throw Error('仅内置扫码账号备份支持新建导入');
    if(list().length>=50)throw Error('账号数量过多');
    if(!value.tables||!Array.isArray(value.rules))throw Error('备份格式不兼容');
    let phone,file;
    do{phone='98'+crypto.randomBytes(8).readBigUInt64BE().toString().padStart(20,'0');file=path.join(dataDir,'messages-'+phone+'.sqlite');}while(find(phone)||fs.existsSync(file)||fs.existsSync(file+'-wal')||fs.existsSync(file+'-shm')||fs.existsSync(path.join(dataDir,'backups',phone)));
    const backupRoot=path.join(dataDir,'backups',phone),hadBackupParent=fs.existsSync(path.dirname(backupRoot));
    const account={phone,kind:'native',label:String(value.source.label||'迁移账号').trim().slice(0,100)||'迁移账号',legacy:false,archived:true,enabled:false,nativeRunning:false,networkProxy:'',proxyProfile:'',rules:[]};
    let instance,result;
    try{
      instance=createReception({file,backupRoot,account:phone,getSettings:()=>({enabled:false}),getRules:()=>[]});
      result=instance.backups.importData(value);
      instance.health();instance.close();instance=null;
      save({...getConfig(),accounts:[...getConfig().accounts,{...account,rules:result.rules}]});
    }catch(e){
      instance?.close();
      for(const p of [file,file+'-wal',file+'-shm',backupRoot])try{fs.rmSync(p,{recursive:true,force:true});}catch{}
      if(!hadBackupParent)try{fs.rmdirSync(path.dirname(backupRoot));}catch{}
      throw e;
    }
    onChange(phone);
    return {phone,inserted:result.inserted,addedRules:result.rules.length,skipped:result.skipped};
  }
  function cleanup(){
    for(const a of list()){
      try{
        const phone=a.phone,file=path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+phone+'.sqlite'),existing=services.get(phone);
        if(!existing&&!fs.existsSync(file))continue;
        const cold=!existing||now()-(lastUsed.get(phone)||0)>=15*60000;
        const s=existing||service(phone);if(!s.idle())continue;
        s.utilities.clean();s.maintain();
        // The HTTP request tracker calls cleanup only when no request is
        // active. Keep all unfinished reception and notification work.
        if((a.archived||cold&&s.canEvict())&&native.idle(phone)){
          s.close();services.delete(phone);lastUsed.delete(phone);
        }
      }catch{console.error('AutoMsg log cleanup failed');}
    }
  }
  function setDraining(value){const previous=draining;draining=!!value;if(previous&&!draining)for(const [phone,s] of services){if(!find(phone)?.archived)s.recover();}}
  function recover(){for(const a of list())if(!a.archived&&a.nativeRunning)void native.start(a.phone).catch(()=>{});}
  function setRules(phone,rules){
    const a=find(phone);
    if(!a)throw Error('账号不存在');
    updateAccount(phone,{rules});
  }
  function setPresentation(phone,presentation){if(!find(phone))throw Error('账号不存在');updateAccount(phone,{presentation});}
  async function gatewayAction(phone,command){
    const a=find(phone);if(a?.kind!=='native')throw Error('非扫码账号');
    if(a.archived&&!['stop','logout'].includes(command))throw Error('账号已归档');
    const running=!['stop','logout'].includes(command);
    if(!running)updateAccount(phone,{nativeRunning:false});
    const result=await native.action(phone,command);
    if(running&&find(phone)&&!find(phone).archived)updateAccount(phone,{nativeRunning:true});
    return result;
  }
  function gatewayMonitor(phone){return find(phone)?.kind==='native'?native.status(phone):{state:'ARCHIVED',ok:false};}
  async function gatewayQR(phone){
    const a=find(phone);if(a?.kind!=='native'||a.archived)throw Error('非扫码账号');
    return native.qr(phone);
  }
  const expected=a=>!a.archived&&a.kind==='native'&&a.nativeRunning===true;
  async function inspectAccounts(){
    if(draining)return;
    native.checkNetwork();
    const notification=getConfig().notification,active=list().filter(expected);
    const current=active.map(a=>a.phone),samples=[];
    if([notification,notification?.secondary].some(n=>n?.enabled&&n.url&&n.accountHealth!==false)){
      for(const a of active){
        const result=native.status(a.phone);
        samples.push({account:a.phone,label:a.label,kind:a.kind,number:result.number,state:result.state,checked:now(),proxyConfigured:!!a.networkProxy});
      }
    }
    for(const outbox of [accountAlerts,secondaryAlerts]){
      try{outbox.observe(samples,{activeAccounts:current});void outbox.flush().catch(()=>console.error('AutoMsg account alert queue failed'));}
      catch{console.error('AutoMsg account alert observation failed');}
    }
  }
  function monitorTick(){
    if(draining)return Promise.resolve();
    if(!monitorFlight)monitorFlight=inspectAccounts().finally(()=>{monitorFlight=null;});
    return monitorFlight;
  }
  function overview(scope){
   const rows=list().filter(a=>!a.archived&&(!scope||scope(a.phone).length)).map(a=>{
    const status=native.status(a.phone);
    const file=path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+a.phone+'.sqlite');
    let unread=0;try{if(services.has(a.phone)||fs.existsSync(file))unread=(services.get(a.phone)||service(a.phone)).unreadCount(scope?.(a.phone)).messages;}catch{console.error('AutoMsg unread summary unavailable');}
    return {phone:a.phone,label:a.label,state:status.state,unread,enabled:a.enabled===true};
   });
   return {accounts:rows,unread:rows.reduce((n,a)=>n+a.unread,0),online:rows.filter(a=>a.state==='WORKING').length,errors:rows.filter(a=>['FAILED','AUTH_SAVE_FAILED','LOGGED_OUT','CONNECTION_REPLACED','ACCESS_DENIED','AUTH_REQUIRED','unavailable'].includes(a.state)).length};
  }
  function runtimeHealth(){
   const size=file=>{try{const s=fs.statSync(file);return s.isFile()?s.size:0;}catch(e){return e.code==='ENOENT'?0:null;}};
   const rows=list().map((a,i)=>{
    const file=path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+a.phone+'.sqlite'),s=services.get(a.phone);
    let queue=null,diagnosticError=false;
    try{if(s&&!a.archived)queue=s.queueHealth();}catch{diagnosticError=true;}
    const nativeState=a.kind==='native'&&!a.archived?native.status(a.phone):null;
    const status=nativeState?.state||'ARCHIVED';
    return {index:i+1,label:a.label&&a.label!==a.phone?String(a.label).slice(0,80):'',kind:a.kind==='native'?'native':'history',state:status,enabled:!!a.enabled,expected:expected(a),loaded:!!s,databaseBytes:size(file),walBytes:size(file+'-wal'),queue,diagnosticError,...(nativeState?{sync:{history:nativeState.historySync||null,ingest:nativeState.ingest||null}}:{})};
   });
   return {accounts:rows,loadedServices:services.size,monitorBusy:!!monitorFlight,accountAlerts:{primary:accountAlerts.queueHealth(),secondary:secondaryAlerts.queueHealth()},queueCountCap:1001};
  }
  function publicAccount(a){return {phone:a.phone,enabled:!!a.enabled,replyDelay:publicDelay(a.replyDelay),label:a.label,archived:!!a.archived,kind:a.kind==='native'?'native':'history',configured:a.kind==='native'};}
  return {list:()=>list().map(publicAccount),nativeStopped:()=>list().every(a=>a.kind!=='native'||(!a.nativeRunning&&native.canConfigure(a.phone)&&!native.status(a.phone).ingest?.pending)),find,service,put,setRules,setPresentation,archive,deleteAccount,backup,restore,portableExport,portableImport,portableNewNative,recover,refreshTranslations:()=>{for(const s of services.values())try{s.resumeTranslations();}catch{console.error('AutoMsg translation recovery failed');}},cleanup,gatewayAction,gatewayQR,gatewayMonitor,networkCheck,proxyList,proxyAdd,proxyDelete,proxyCheck,overview,runtimeHealth,setDraining,monitorTick,accountAlertRows:()=>[...accountAlerts.rows().map(r=>({...r,destination:'primary'})),...secondaryAlerts.rows().map(r=>({...r,destination:'secondary'}))].sort((a,b)=>b.created-a.created).slice(0,100),check:gatewayMonitor,idle:()=>!monitorFlight&&accountAlerts.idle()&&secondaryAlerts.idle()&&native.idle()&&[...services.values()].every(s=>s.idle()),close:()=>{draining=true;accountAlerts.close();secondaryAlerts.close();native.close();for(const s of services.values())s.close();services.clear();lastUsed.clear();readyAccounts.clear();}};
}
module.exports={migrate,createAccounts};
