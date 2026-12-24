'use strict';
const path=require('node:path'),crypto=require('node:crypto'),fs=require('node:fs');
const gateway=require('./gateway.cjs');
const {sharedCloudGuard}=require('./cloud-guard.cjs');
const {validateDelay,publicDelay}=require('./reply-delay.cjs');
const {discardBody}=require('./inbound-media.cjs');
const {createMonitor}=require('./gateway-monitor.cjs');
const {createAccountAlerts}=require('./account-alerts.cjs');
const {mediaIds}=require('./rules.cjs');
const {createNative}=require('./native.cjs');
const {validateProxy,detectExit,publicProxy}=require('./network-proxy.cjs');
const {createReception,validateSettings,publicSettings,verifySignature,extract,equal}=require('./whatsapp.cjs');
function migrate(config){
  if(Array.isArray(config.accounts))return config;
  const legacy=config.whatsapp?.phone;
  const {whatsapp,...rest}=config;
  return {...rest,accounts:legacy?[{...whatsapp,label:'WhatsApp',rules:config.rules,legacy:true}]:[]};
}
function createAccounts({dataDir,getConfig,save,fetchImpl,nativeLoader,transportFactory,vault,cloudGuard=sharedCloudGuard,onChange=()=>{},onInbound=()=>{},issueNotificationLink=()=>'',now=Date.now}){
  const services=new Map(),lastUsed=new Map(),gatewayActions=new Set();let draining=false;
  const list=()=>getConfig().accounts;
  let indexed,byPhone;const find=phone=>{const rows=list();if(rows!==indexed){indexed=rows;byPhone=new Map(rows.map(a=>[a.phone,a]));}return byPhone.get(phone);};
  const transports=new Map();
  function releaseTransport(phone){const t=transports.get(phone);if(t){transports.delete(phone);closeTransport(t.value);}}
  function closeTransport(value){if(value?.then){void value.then(closeTransport,()=>{});return;}try{value?.close();}catch{}}
  function transport(phone){
    const url=find(phone)?.networkProxy;if(!url)return null;
    if(!transportFactory)throw Error('当前基础版本不支持网络代理');
    const old=transports.get(phone);if(old?.url===url&&!old.value?.closed)return old.value;
    releaseTransport(phone);const value=transportFactory(url);const entry={url,value};transports.set(phone,entry);if(value?.then)value.then(t=>{if(transports.get(phone)===entry)entry.value=t;},()=>{if(transports.get(phone)===entry)transports.delete(phone);});return value;
  }
  async function accountFetch(phone,url,opts){
    const host=new URL(url).hostname,a=find(phone);
    if(a?.kind!=='gateway'&&['graph.facebook.com','lookaside.fbsbx.com'].includes(host)&&a?.networkProxy){
      const t=await transport(phone);
      // Never send a request through an obsolete or closed transport after
      // the asynchronous factory resolves. Do not retry outbound requests.
      const current=find(phone);
      if(!current||current.archived||current.networkProxy!==a.networkProxy||transports.get(phone)?.value!==t||t?.closed)throw Error('代理连接已变更或关闭');
      return t.fetch(url,{...opts,redirect:'error'});
    }
    return (fetchImpl||globalThis.fetch)(url,opts);
  }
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
    const a=find(phone);if(!a||a.kind==='gateway')return {ok:false,reason:'external_gateway'};
    const url=a.networkProxy;
    return {...await probe(url),mode:url?'proxy':'system'};
  }
  const monitor=createMonitor({list:()=>list().filter(a=>!a.archived),fetchImpl,now,emit:onChange});
  const accountAlerts=createAccountAlerts({file:path.join(dataDir,'account-alerts.sqlite'),getSettings:()=>getConfig().notification,fetchImpl,now});
  const secondaryAlerts=createAccountAlerts({file:path.join(dataDir,'account-alerts-secondary.sqlite'),getSettings:()=>getConfig().notification?.secondary,fetchImpl,now});
  let monitorFlight=null,cloudOffset=0;const cloudChecked=new Map();
  const readyAccounts=new Set();
  const native=createNative({root:path.join(dataDir,'native-sessions'),load:nativeLoader,vault,historyGraceMs:5000,network:phone=>{const value=find(phone)?.networkProxy;if(!value)return null;if(!transportFactory)throw Error('当前基础版本不支持网络代理');return transportFactory(value);},onChange:phone=>{onChange(phone);const a=find(phone);if(!a||a.archived||!native.receptionReady(phone)){readyAccounts.delete(phone);return;}if(!readyAccounts.has(phone)){readyAccounts.add(phone);service(phone).recover();}},onPhoneMapping:(phone,from,number)=>{const a=find(phone);if(a&&!a.archived)service(phone).learnNumber(from,number);},shouldRejectCall:(phone,customer)=>{const a=find(phone);if(!a?.enabled||a.archived)return false;const c=service(phone).contactRow(customer);return !c?.paused&&!c?.opted_out;},unknownPhones:phone=>{const a=find(phone);return a&&!a.archived?service(phone).unknownPhones():[];},onReceipt:(phone,customer,id,level)=>{const a=find(phone);if(a&&!a.archived)service(phone).recordReceipt(customer,id,level);},onRead:(phone,customer,ids)=>{const a=find(phone);if(a&&!a.archived)service(phone).markRead(customer,ids);},onMessage:(phone,items)=>{const a=find(phone);if(a&&!a.archived)service(phone).enqueue(items);}});
  function service(phone){
    const a=find(phone);
    if(!a)throw Error('账号不存在');
    lastUsed.set(phone,now());
    if(!services.has(phone))services.set(phone,createReception({
      file:path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+phone+'.sqlite'),
      getSettings:()=>{const a=find(phone);return a?.kind==='native'?{...a,nativeReady:()=>native.status(phone).ok,nativeReceptionReady:()=>native.receptionReady(phone),nativeSend:(...args)=>native.send(phone,...args),nativeRead:(customer,ids)=>native.read(phone,customer,ids),nativeDownload:(asset,maxBytes)=>native.download(phone,asset,maxBytes),nativeAvatar:(customer,verifiedPhone)=>native.avatar(phone,customer,verifiedPhone)}:a;},getRules:()=>find(phone)?.rules||[],getPresentation:()=>find(phone)?.presentation||null,backupRoot:path.join(dataDir,'backups',phone),cacheRoot:path.join(dataDir,'chat-cache',phone),
      getNotification:()=>find(phone)?.archived?null:getConfig().notification,getSpeech:()=>find(phone)?.archived?null:getConfig().speech,getTranslation:()=>find(phone)?.archived?null:getConfig().translation,getIntentRecognition:()=>find(phone)?.archived?null:getConfig().intentRecognition,cloudGuard,getVision:()=>find(phone)?.archived?null:getConfig().vision,getReplyDelay:()=>find(phone)?.replyDelay,account:phone,issueNotificationLink:(customer,slot)=>issueNotificationLink(phone,customer,slot),burstDelayMs:1200,getAccountName:()=>find(phone)?.label||phone,isDraining:()=>draining,onChange:()=>{lastUsed.set(phone,now());onChange(phone);},onInbound:n=>onInbound(phone,n),fetchImpl:(url,opts)=>accountFetch(phone,url,opts),translationFetchImpl:(url,opts)=>accountFetch(phone,url,opts),
    }));
    return services.get(phone);
  }
  function updateAccount(phone,changes){save({...getConfig(),accounts:list().map(a=>a.phone===phone?{...a,...changes}:a)});}
  function put(input,selected){
    const config=getConfig(),previous=selected?find(selected):undefined;
    if(selected&&!previous)throw Error('账号不存在');
    if(!previous&&list().length>=50)throw Error('账号数量过多');
    const kind=input.kind==='native'||input.kind==='gateway'?input.kind:'cloud';
    if(previous&&(previous.kind||'cloud')!==kind)throw Error('不可修改接入类型');
    const shared={presentation:previous?previous.presentation:config.presentation,replyDelay:input.replyDelay===undefined?publicDelay(previous?.replyDelay):validateDelay(input.replyDelay),rules:previous?.rules||structuredClone(config.rules),legacy:!!previous?.legacy,archived:!!previous?.archived};
    const persist=a=>{save({...config,accounts:previous?list().map(x=>x.phone===selected?a:x):[...list(),a]});return publicAccount(a);};
    function newPhone(prefix){let phone=previous?.phone;if(!phone){do{phone=prefix+crypto.randomBytes(8).readBigUInt64BE().toString().padStart(20,'0');}while(find(phone));}return phone;}
    if(kind==='native'){
      if(!nativeLoader)throw Error('请安装含内置扫码引擎的新基础版本');
      const phone=newPhone('98');
      const network=networkValue(input,previous);
      const a={phone,kind:'native',...network,nativeRunning:previous?.nativeRunning===true,enabled:!previous?.archived&&input.enabled===true,label:String(input.label||'WhatsApp').slice(0,100),...shared,legacy:false};
      const result=persist(a);if(previous&&network.networkProxy!==(previous.networkProxy||''))releaseTransport(phone);return result;
    }
    if(kind==='gateway'){
      const g=gateway.validate(input,previous?.gateway);if(previous?.archived)g.autoReconnect=false;
      if(previous&&(g.port!==previous.gateway.port||g.session!==previous.gateway.session))throw Error('请新增账号，避免不同会话混用历史记录');
      if(list().some(a=>a.phone!==selected&&a.kind==='gateway'&&a.gateway.port===g.port&&a.gateway.session===g.session))throw Error('网关会话已存在');
      if(list().some(a=>a.phone!==selected&&a.kind==='gateway'&&a.gateway.secret===g.secret))throw Error('每个网关账号需使用独立回调密钥');
      const phone=newPhone('99');
      const a={phone,kind:'gateway',gateway:g,gatewayExpected:previous?.gatewayExpected,enabled:!previous?.archived&&input.enabled===true,label:String(input.label||g.session).slice(0,100),...shared,legacy:false};
      const result=persist(a);monitor.reset(phone);monitor.activate(phone);return result;
    }
    const settings=validateSettings(input,previous);
    if(previous&&settings.phone!==previous.phone)throw Error('号码 ID 不可修改，请新增账号');
    if(!previous&&find(settings.phone))throw Error('号码 ID 已存在');
    const label=String(input.label||previous?.label||settings.phone).trim().slice(0,100);
    const network=networkValue(input,previous);
    const account={...settings,...network,enabled:!previous?.archived&&settings.enabled,label,...shared};
    const result=persist(account);
    if(previous&&network.networkProxy!==(previous.networkProxy||''))releaseTransport(previous.phone);
    return result;
  }
  function archive(phone,archived){
    const a=find(phone);if(!a||typeof archived!=='boolean')throw Error('无效账号');
    const instance=services.get(phone);if(!native.idle(phone)||!monitor.idle(phone)||gatewayActions.has(phone)||(instance&&!instance.idle()))throw Error('账号正在处理消息，请稍后操作');
    // Persist first: a failed settings write must not stop a working account.
    updateAccount(phone,{archived,enabled:false,nativeRunning:false,...(a.gateway?{gateway:{...a.gateway,autoReconnect:false}}:{})});
    monitor.reset(phone);if(a.kind==='native')native.stop(phone);
    if(archived){instance?.close();services.delete(phone);lastUsed.delete(phone);releaseTransport(phone);readyAccounts.delete(phone);}else monitor.activate(phone);onChange(phone);
  }
  function deleteAccount(phone){
    const a=find(phone);if(!a||!/^\d{5,30}$/.test(phone))throw Error('账号不存在或编号无效');
    const instance=services.get(phone);if(!native.idle(phone)||!monitor.idle(phone)||gatewayActions.has(phone)||(instance&&!instance.idle()))throw Error('账号正在处理消息');
    const resumeNative=a.kind==='native'&&!a.archived&&a.nativeRunning&&['WORKING','STARTING','SCAN_QR_CODE','RECONNECTING'].includes(native.status(phone).state);
    const file=path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+phone+'.sqlite');
    const sources=[file,file+'-wal',file+'-shm',path.join(dataDir,'backups',phone),path.join(dataDir,'native-sessions',phone),path.join(dataDir,'chat-cache',phone)];
    const trash=fs.mkdtempSync(path.join(dataDir,'.deleted-account-')),moved=[];
    try{
     if(a.kind==='native')native.stop(phone);releaseTransport(phone);monitor.reset(phone);instance?.close();services.delete(phone);lastUsed.delete(phone);
     for(const [i,source] of sources.entries()){try{fs.lstatSync(source);}catch(e){if(e.code==='ENOENT')continue;throw e;}const dest=path.join(trash,String(i));fs.renameSync(source,dest);moved.push([source,dest]);}
     save({...getConfig(),accounts:list().filter(x=>x.phone!==phone)});
    }catch(e){
     let restored=true;
     for(const [source,dest] of moved.reverse())try{fs.renameSync(dest,source);}catch{restored=false;}
     // Never remove the staging folder if even one original file could not be restored.
     if(!restored){console.error('AutoMsg account rollback incomplete; preserved recovery folder');throw Error('删除失败，部分数据恢复失败，已保留恢复目录');}
     try{fs.rmSync(trash,{recursive:true,force:true});}catch{}
     if(!a.archived){
      monitor.activate(phone);
      if(resumeNative)void native.start(phone).catch(()=>{});
      else if(a.kind!=='native'&&instance)try{service(phone).recover();}catch{}
     }
     onChange(phone);throw e;
    }
    // Only forget after the account deletion is durably committed.
    native.forget(phone);monitor.forget(phone);readyAccounts.delete(phone);onChange(phone);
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
      save({...getConfig(),accounts:[...list(),{...account,rules:result.rules}]});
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
        if((a.archived||cold&&s.canEvict())&&native.idle(phone)&&monitor.idle(phone)&&!gatewayActions.has(phone)){
          s.close();services.delete(phone);lastUsed.delete(phone);releaseTransport(phone);
        }
      }catch{console.error('AutoMsg log cleanup failed');}
    }
  }
  function setDraining(value){const previous=draining;draining=!!value;if(previous&&!draining)for(const [phone,s] of services){if(!find(phone)?.archived)s.recover();}}
  function recover(){for(const a of list())if(!a.archived)try{const file=path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+a.phone+'.sqlite');if(a.kind==='native'){if(a.nativeRunning)void native.start(a.phone).catch(()=>{});}else if(fs.existsSync(file))service(a.phone).recover();}catch{console.error('AutoMsg account recovery failed');}}
  function setRules(phone,rules){
    const a=find(phone);
    if(!a)throw Error('账号不存在');
    updateAccount(phone,{rules});
  }
  function setPresentation(phone,presentation){if(!find(phone))throw Error('账号不存在');updateAccount(phone,{presentation});}
  function challenge(token){return list().some(a=>a.verifyToken&&equal(token,a.verifyToken));}
  function receive(raw,signature){
    const matched=list().filter(a=>!a.archived&&(!a.kind||a.kind==='cloud')&&verifySignature(raw,signature,a.secret));
    if(!matched.length)return false;
    const data=JSON.parse(raw.toString('utf8'));
    for(const a of matched){const items=extract(data,a.phone);if(items.length)service(a.phone).enqueue(items);}
    return true;
  }
  function receiveGateway(raw,mac,algorithm){
    const matched=list().filter(a=>!a.archived&&a.kind==='gateway'&&gateway.authenticated(raw,mac,algorithm,a.gateway.secret));
    if(!matched.length)return false;
    const event=JSON.parse(raw.toString('utf8'));
    for(const a of matched){const items=gateway.extract(event,a.gateway.session);if(items.length)service(a.phone).enqueue(items);}
    return true;
  }
  async function gatewayAction(phone,command,callback){
    const a=find(phone);if(!['gateway','native'].includes(a?.kind))throw Error('非扫码账号');if(a.archived&&!['stop','logout'].includes(command))throw Error('账号已归档');
    if(a.kind==='native'){
      const running=!['stop','logout'].includes(command);if(!running)updateAccount(phone,{nativeRunning:false});
      const result=await native.action(phone,command);
      if(running&&find(phone)&&!find(phone).archived)updateAccount(phone,{nativeRunning:true});
      return result;
    }
    if(gatewayActions.has(phone))throw Error('账号正在处理消息，请稍后操作');
    gatewayActions.add(phone);
    try{
    if(command==='stop'||command==='logout'){
      updateAccount(phone,{gateway:{...a.gateway,autoReconnect:false},gatewayExpected:false});
      monitor.reset(phone);
    }
    const result=await gateway.action(a.gateway,command,callback,fetchImpl);
    if(result.ok&&!['stop','logout'].includes(command)&&find(phone)&&!find(phone).archived)updateAccount(phone,{gatewayExpected:true});
    return result;
    }finally{gatewayActions.delete(phone);if(find(phone)&&!find(phone).archived)monitor.activate(phone);}
  }
  function gatewayCompose(phone){const a=find(phone);if(a?.kind!=='gateway')throw Error('非扫码账号');return gateway.compose(a.gateway);}
  function gatewayMonitor(phone){return find(phone)?.kind==='native'?native.status(phone):monitor.get(phone);}

  async function gatewayQR(phone){const a=find(phone);if(a?.kind==='native')return native.qr(phone);if(a?.kind!=='gateway')throw Error('非扫码账号');return gateway.qr(a.gateway,fetchImpl);}
  async function check(phone){
    const a=find(phone);if(!a)throw Error('账号不存在');
    try{
      if(a.kind==='native')return native.status(phone);
      if(a.kind==='gateway')return gateway.status(a.gateway,fetchImpl);
      const r=await accountFetch(phone,'https://graph.facebook.com/'+a.version+'/'+a.phone+'?fields=id,display_phone_number,verified_name',{headers:{Authorization:'Bearer '+a.token},redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!r.ok){await discardBody(r);return {ok:false,status:r.status};}const d=await r.json();
      return {ok:String(d.id)===a.phone,name:d.verified_name||'',number:d.display_phone_number||''};
    }catch{return {ok:false,status:0};}
  }
  function expected(a){
    if(a.archived||gatewayActions.has(a.phone))return false;
    if(a.kind==='native')return a.nativeRunning===true;
    if(a.kind==='gateway')return a.gatewayExpected!==false&&(a.gatewayExpected===true||a.enabled===true||a.gateway?.autoReconnect===true);
    return a.enabled===true;
  }
  async function inspectAccounts(){
    if(draining)return;
    native.checkNetwork();await monitor.tick();
    const notification=getConfig().notification,active=list().filter(expected);
    const samples=[];
    if([notification,notification?.secondary].some(n=>n?.enabled&&n.url&&n.accountHealth!==false)){
      const clock=now(),cloud=active.filter(a=>!['native','gateway'].includes(a.kind));
      // Use the normal connection check and configured proxy. Limit Cloud API
      // probes to four per tick and at most once per account per five minutes.
      const due=cloud.filter(a=>!cloudChecked.has(a.phone)||clock-cloudChecked.get(a.phone)>=300000);
      const batch=due.length?Array.from({length:Math.min(4,due.length)},(_,i)=>due[(cloudOffset+i)%due.length]):[];
      cloudOffset+=batch.length;
      await Promise.all(batch.map(async a=>{
        cloudChecked.set(a.phone,clock);const result=await check(a.phone);
        if(find(a.phone)!==a||!expected(a))return;
        samples.push({account:a.phone,label:a.label,kind:'cloud',number:result.number,state:result.ok?'WORKING':[401,403].includes(result.status)?'cloud_auth':'cloud_unavailable',checked:now(),proxyConfigured:!!a.networkProxy});
      }));
      for(const a of list().filter(expected)){
        if(a.kind!=='native'&&a.kind!=='gateway')continue;
        const result=a.kind==='native'?native.status(a.phone):monitor.get(a.phone);
        if(a.kind==='gateway'&&!result.checked)continue;
        samples.push({account:a.phone,label:a.label,kind:a.kind,number:result.number,state:result.state,checked:a.kind==='native'?now():result.checked,proxyConfigured:!!a.networkProxy});
      }
    }
    const current=list().filter(expected).map(a=>a.phone);
    for(const phone of cloudChecked.keys())if(!current.includes(phone))cloudChecked.delete(phone);
    if(!draining){for(const outbox of [accountAlerts,secondaryAlerts]){try{outbox.observe(samples.filter(s=>current.includes(s.account)),{activeAccounts:current});void outbox.flush().catch(()=>console.error('AutoMsg account alert queue failed'));}catch{console.error('AutoMsg account alert observation failed');}}}
  }
  function monitorTick(){
    if(draining)return Promise.resolve();
    if(!monitorFlight)monitorFlight=inspectAccounts().finally(()=>{monitorFlight=null;});
    return monitorFlight;
  }
  function overview(scope){
   const rows=list().filter(a=>!a.archived&&(!scope||scope(a.phone).length)).map(a=>{
    const status=a.kind==='native'?native.status(a.phone):a.kind==='gateway'?monitor.get(a.phone):{state:'CONFIGURED'};
    const file=path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+a.phone+'.sqlite');
    let unread=0;try{if(services.has(a.phone)||fs.existsSync(file))unread=(services.get(a.phone)||service(a.phone)).unreadCount(scope?.(a.phone)).messages;}catch{console.error('AutoMsg unread summary unavailable');}
    return {phone:a.phone,label:a.label,state:status.state,unread,enabled:a.enabled===true};
   });
   return {accounts:rows,unread:rows.reduce((n,a)=>n+a.unread,0),online:rows.filter(a=>a.state==='WORKING').length,errors:rows.filter(a=>['FAILED','AUTH_SAVE_FAILED','LOGGED_OUT','CONNECTION_REPLACED','ACCESS_DENIED','AUTH_REQUIRED','unavailable'].includes(a.state)).length};
  }
  // Explicit refresh only; bound results and use existing databases.
  // Do not create a fresh database for an account with no history.
  function followupOverview(){
   const candidates=[],unavailable=[];let truncated=false,accountsChecked=0;
   const active=list().filter(a=>!a.archived);
   for(const a of active){
    const file=path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+a.phone+'.sqlite');
    try{
     if(!services.has(a.phone)&&!fs.existsSync(file))continue;
     const s=services.get(a.phone)||service(a.phone);
     const rows=s.search('','','',1,false,'',true,true,'waiting');
     accountsChecked++;
     if(rows.length>50)truncated=true;
     for(const r of rows.slice(0,50))if(r.pending_manual&&Number.isFinite(r.pending_since))candidates.push({account:a.phone,accountLabel:a.label,phone:r.phone,name:r.display_name||r.name||'',number:r.number||'',intent:r.intent||'',level:r.level||'normal',pendingSince:r.pending_since});
    }catch{unavailable.push({account:a.phone,label:a.label});}
   }
   candidates.sort((a,b)=>a.pendingSince-b.pendingSince||a.account.localeCompare(b.account)||a.phone.localeCompare(b.phone));
   return {items:candidates.slice(0,50),truncated:truncated||candidates.length>50,accountsChecked,activeAccounts:active.length,unavailable,checkedAt:now()};
  }
  function runtimeHealth(){
   const size=file=>{try{const s=fs.statSync(file);return s.isFile()?s.size:0;}catch(e){return e.code==='ENOENT'?0:null;}};
   const rows=list().map((a,i)=>{
    const file=path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+a.phone+'.sqlite'),s=services.get(a.phone);
    let queue=null,diagnosticError=false;
    try{if(s&&!a.archived)queue=s.queueHealth();}catch{diagnosticError=true;}
    const nativeState=a.kind==='native'&&!a.archived?native.status(a.phone):null;
    const status=a.archived?'ARCHIVED':nativeState?nativeState.state:a.kind==='gateway'?monitor.get(a.phone).state:'CONFIGURED';
    return {index:i+1,label:a.label&&a.label!==a.phone?String(a.label).slice(0,80):'',kind:a.kind||'cloud',state:status,enabled:!!a.enabled,expected:expected(a),loaded:!!s,databaseBytes:size(file),walBytes:size(file+'-wal'),queue,diagnosticError,...(nativeState?{sync:{history:nativeState.historySync||null,ingest:nativeState.ingest||null}}:{})};
   });
   return {accounts:rows,loadedServices:services.size,transports:transports.size,monitorBusy:!!monitorFlight,accountAlerts:{primary:accountAlerts.queueHealth(),secondary:secondaryAlerts.queueHealth()},queueCountCap:1001};
  }
  function publicAccount(a){return {...publicSettings(a),replyDelay:publicDelay(a.replyDelay),label:a.label,archived:!!a.archived,kind:a.kind||'cloud',...(a.kind==='native'?{configured:true}:{}),...(a.kind==='gateway'?{configured:true,port:a.gateway.port,session:a.gateway.session}: {})};}
  return {list:()=>list().map(publicAccount),nativeStopped:()=>list().every(a=>a.kind!=='native'||(!a.nativeRunning&&native.canConfigure(a.phone)&&!native.status(a.phone).ingest?.pending)),find,service,put,setRules,setPresentation,archive,deleteAccount,backup,restore,portableExport,portableImport,portableNewNative,recover,refreshTranslations:()=>{for(const s of services.values())try{s.resumeTranslations();}catch{console.error('AutoMsg translation recovery failed');}},cleanup,challenge,receive,receiveGateway,gatewayAction,gatewayQR,gatewayCompose,gatewayMonitor,networkCheck,proxyList,proxyAdd,proxyDelete,proxyCheck,overview,followupOverview,runtimeHealth,setDraining,monitorTick,accountAlertRows:()=>[...accountAlerts.rows().map(r=>({...r,destination:'primary'})),...secondaryAlerts.rows().map(r=>({...r,destination:'secondary'}))].sort((a,b)=>b.created-a.created).slice(0,100),check,idle:()=>!monitorFlight&&accountAlerts.idle()&&secondaryAlerts.idle()&&native.idle()&&monitor.idle()&&!gatewayActions.size&&[...services.values()].every(s=>s.idle()),close:()=>{draining=true;accountAlerts.close();secondaryAlerts.close();native.close();monitor.close();for(const phone of transports.keys())releaseTransport(phone);for(const s of services.values())s.close();services.clear();lastUsed.clear();readyAccounts.clear();}};
}
module.exports={migrate,createAccounts};
