'use strict';
const path=require('node:path'),crypto=require('node:crypto'),fs=require('node:fs');
const gateway=require('./gateway.cjs');
const {createMonitor}=require('./gateway-monitor.cjs');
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
function createAccounts({dataDir,getConfig,save,fetchImpl,nativeLoader,transportFactory,vault,onChange=()=>{},onInbound=()=>{}}){
  const services=new Map();
  const list=()=>getConfig().accounts;
  const find=phone=>list().find(a=>a.phone===phone);
  const transports=new Map();
  function releaseTransport(phone){const t=transports.get(phone);if(t){transports.delete(phone);t.value.close();}}
  function transport(phone){
    const url=find(phone)?.networkProxy;if(!url)return null;
    if(!transportFactory)throw Error('当前基础版本不支持网络代理');
    const old=transports.get(phone);if(old?.url===url)return old.value;
    releaseTransport(phone);const value=transportFactory(url);transports.set(phone,{url,value});return value;
  }
  function accountFetch(phone,url,opts){
    const host=new URL(url).hostname,a=find(phone);
    if(a?.kind!=='gateway'&&['graph.facebook.com','lookaside.fbsbx.com'].includes(host)&&a?.networkProxy)return transport(phone).fetch(url,{...opts,redirect:'error'});
    return (fetchImpl||globalThis.fetch)(url,opts);
  }
  const profiles=()=>getConfig().proxyProfiles||[];
  function proxyList(){return profiles().map(p=>({id:p.id,label:p.label,address:publicProxy(p.url).networkProxyLabel,accounts:list().filter(a=>a.proxyProfile===p.id).length}));}
  function proxyAdd(input){const label=String(input.label||'').trim();if(!label||label.length>80||profiles().length>=50)throw Error('代理名称无效或数量已达上限');const url=validateProxy({networkMode:'proxy',networkProxy:input.url});const id=crypto.randomUUID();save({...getConfig(),proxyProfiles:[...profiles(),{id,label,url}]});return {id};}
  function proxyDelete(id){if(list().some(a=>a.proxyProfile===id))throw Error('代理正在被账号使用');save({...getConfig(),proxyProfiles:profiles().filter(p=>p.id!==id)});}
  async function proxyCheck(id){const p=profiles().find(p=>p.id===id);if(!p||!transportFactory)throw Error('代理不可用');const t=transportFactory(p.url);try{return await detectExit(t.fetch);}finally{t.close();}}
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
    const value=transport(phone);
    return {...await detectExit(value?value.fetch:(fetchImpl||globalThis.fetch)),mode:value?'proxy':'system'};
  }
  const monitor=createMonitor({list:()=>list().filter(a=>!a.archived),fetchImpl,emit:onChange});
  const native=createNative({root:path.join(dataDir,'native-sessions'),load:nativeLoader,vault,network:phone=>{const value=find(phone)?.networkProxy;if(!value)return null;if(!transportFactory)throw Error('当前基础版本不支持网络代理');return transportFactory(value);},onChange:phone=>{onChange(phone);const a=find(phone);if(a&&!a.archived&&native.status(phone).ok)service(phone).recover();},onMessage:(phone,items)=>{const a=find(phone);if(a&&!a.archived)service(phone).enqueue(items);}});
  function service(phone){
    const a=find(phone);
    if(!a)throw Error('账号不存在');
    if(!services.has(phone))services.set(phone,createReception({
      file:path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+phone+'.sqlite'),
      getSettings:()=>{const a=find(phone);return a?.kind==='native'?{...a,nativeReady:()=>native.status(phone).ok,nativeSend:(...args)=>native.send(phone,...args),nativeDownload:asset=>native.download(phone,asset)}:a;},getRules:()=>find(phone)?.rules||[],backupRoot:path.join(dataDir,'backups',phone),
      getNotification:()=>find(phone)?.archived?null:getConfig().notification,account:phone,onChange:()=>onChange(phone),onInbound:n=>onInbound(phone,n),fetchImpl:(url,opts)=>accountFetch(phone,url,opts),
    }));
    return services.get(phone);
  }
  function put(input,selected){
    const config=getConfig(),previous=selected?find(selected):undefined;
    if(selected&&!previous)throw Error('账号不存在');
    if(input.kind==='native'){
      if(!nativeLoader)throw Error('请安装含内置扫码引擎的新基础版本');
      if(previous&&previous.kind!=='native')throw Error('不可修改接入类型');
      if(!previous&&list().length>=50)throw Error('账号数量过多');
      let phone=previous?.phone;if(!phone){do{phone='98'+crypto.randomBytes(8).readBigUInt64BE().toString().padStart(20,'0');}while(find(phone));}
      const network=networkValue(input,previous);
      const a={phone,kind:'native',...network,nativeRunning:previous?.nativeRunning===true,enabled:!previous?.archived&&input.enabled===true,label:String(input.label||'WhatsApp').slice(0,100),rules:previous?.rules||structuredClone(config.rules),legacy:false,archived:!!previous?.archived};
      save({...config,accounts:previous?list().map(x=>x.phone===selected?a:x):[...list(),a]});return publicAccount(a);
    }
    if(input.kind==='gateway'){
      if(previous&&previous.kind!=='gateway')throw Error('不可修改接入类型');
      const g=gateway.validate(input,previous?.gateway);if(previous?.archived)g.autoReconnect=false;
      if(previous&&(g.port!==previous.gateway.port||g.session!==previous.gateway.session))throw Error('请新增账号，避免不同会话混用历史记录');
      if(list().some(a=>a.phone!==selected&&a.kind==='gateway'&&a.gateway.port===g.port&&a.gateway.session===g.session))throw Error('网关会话已存在');
      if(list().some(a=>a.phone!==selected&&a.kind==='gateway'&&a.gateway.secret===g.secret))throw Error('每个网关账号需使用独立回调密钥');
      if(!previous&&list().length>=50)throw Error('账号数量过多');
      let phone=previous?.phone;
      if(!phone){do{phone='99'+crypto.randomBytes(8).readBigUInt64BE().toString().padStart(20,'0');}while(find(phone));}
      const a={phone,kind:'gateway',gateway:g,enabled:!previous?.archived&&input.enabled===true,label:String(input.label||g.session).slice(0,100),rules:previous?.rules||structuredClone(config.rules),legacy:false,archived:!!previous?.archived};
      save({...config,accounts:previous?list().map(x=>x.phone===selected?a:x):[...list(),a]});monitor.reset(phone);monitor.activate(phone);return publicAccount(a);
    }
    if(previous?.kind&&previous.kind!=='cloud')throw Error('不可修改接入类型');
    const settings=validateSettings(input,previous);
    if(previous&&settings.phone!==previous.phone)throw Error('号码 ID 不可修改，请新增账号');
    if(!previous&&find(settings.phone))throw Error('号码 ID 已存在');
    if(!previous&&list().length>=50)throw Error('账号数量过多');
    const label=String(input.label||previous?.label||settings.phone).trim().slice(0,100);
    const network=networkValue(input,previous);
    const account={...settings,...network,enabled:!previous?.archived&&settings.enabled,label,rules:previous?.rules||structuredClone(config.rules),legacy:!!previous?.legacy,archived:!!previous?.archived};
    save({...config,accounts:previous?list().map(a=>a.phone===selected?account:a):[...list(),account]});
    if(previous&&network.networkProxy!==(previous.networkProxy||''))releaseTransport(previous.phone);
    return publicAccount(account);
  }
  function archive(phone,archived){
    const a=find(phone);if(!a||typeof archived!=='boolean')throw Error('无效账号');
    const instance=services.get(phone);if(!native.idle()||!monitor.idle()||(instance&&!instance.idle()))throw Error('账号正在处理消息，请稍后操作');
    monitor.reset(phone);if(a.kind==='native')native.stop(phone);
    save({...getConfig(),accounts:list().map(x=>x.phone===phone?{...x,archived,enabled:false,nativeRunning:false,...(x.gateway?{gateway:{...x.gateway,autoReconnect:false}}:{})}:x)});
    if(!archived)monitor.activate(phone);onChange(phone);
  }
  function deleteAccount(phone){
    const a=find(phone);if(!a?.archived||!/^\d{5,30}$/.test(phone))throw Error('请先归档账号');
    const instance=services.get(phone);if(!native.idle()||!monitor.idle()||(instance&&!instance.idle()))throw Error('账号正在处理消息');
    if(a.kind==='native')native.stop(phone);releaseTransport(phone);monitor.reset(phone);instance?.close();services.delete(phone);
    const file=path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+phone+'.sqlite');
    const sources=[file,file+'-wal',file+'-shm',path.join(dataDir,'backups',phone),path.join(dataDir,'native-sessions',phone)];
    const trash=fs.mkdtempSync(path.join(dataDir,'.deleted-account-')),moved=[];
    try{
     for(const [i,source] of sources.entries()){try{fs.lstatSync(source);}catch(e){if(e.code==='ENOENT')continue;throw e;}const dest=path.join(trash,String(i));fs.renameSync(source,dest);moved.push([source,dest]);}
     save({...getConfig(),accounts:list().filter(x=>x.phone!==phone)});
    }catch(e){for(const [source,dest] of moved.reverse())fs.renameSync(dest,source);fs.rmSync(trash,{recursive:true,force:true});throw e;}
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
  function portableExport(phone){const a=find(phone),s=service(phone);if(!s.idle())throw Error('账号忙碌');return {...s.backups.portableData(a.rules),source:{kind:a.kind||'cloud',cloudId:(!a.kind||a.kind==='cloud')?a.phone:''}};}
  function portableImport(phone,value){
    const a=find(phone),s=service(phone);if(!a.archived||!s.idle())throw Error('请先归档空白账号');
    if(value?.source?.kind==='cloud'&&((a.kind||'cloud')!=='cloud'||value.source.cloudId!==a.phone))throw Error('官方账号 ID 不一致');
    if(a.rules.length)throw Error('请先清空目标账号规则');
    const result=s.backups.importData(value);setRules(phone,result.rules);onChange(phone);return {inserted:result.inserted,addedRules:result.rules.length,skipped:result.skipped};
  }
  function recover(){for(const a of list())if(!a.archived)try{if(a.kind==='native'){if(a.nativeRunning)void native.start(a.phone).catch(()=>{});}else service(a.phone).recover();}catch{console.error('AutoMsg account recovery failed');}}
  function setRules(phone,rules){
    const a=find(phone);
    if(!a)throw Error('账号不存在');
    save({...getConfig(),accounts:list().map(x=>x.phone===phone?{...x,rules}:x)});
  }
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
      const running=!['stop','logout'].includes(command);if(!running)save({...getConfig(),accounts:list().map(x=>x.phone===phone?{...x,nativeRunning:false}:x)});
      const result=await native.action(phone,command);
      if(running&&find(phone)&&!find(phone).archived)save({...getConfig(),accounts:list().map(x=>x.phone===phone?{...x,nativeRunning:true}:x)});
      return result;
    }
    if(command==='stop'||command==='logout'){
      const config=getConfig();save({...config,accounts:list().map(x=>x.phone===phone?{...x,gateway:{...x.gateway,autoReconnect:false}}:x)});
      monitor.reset(phone);
    }
    try{return await gateway.action(a.gateway,command,callback,fetchImpl);}finally{monitor.activate(phone);}
  }
  function gatewayCompose(phone){const a=find(phone);if(a?.kind!=='gateway')throw Error('非扫码账号');return gateway.compose(a.gateway);}
  function gatewayMonitor(phone){return find(phone)?.kind==='native'?native.status(phone):monitor.get(phone);}

  async function gatewayQR(phone){const a=find(phone);if(a?.kind==='native')return native.qr(phone);if(a?.kind!=='gateway')throw Error('非扫码账号');return gateway.qr(a.gateway,fetchImpl);}
  async function check(phone){
    const a=find(phone);if(!a)throw Error('账号不存在');
    try{
      if(a.kind==='native')return native.status(phone);
      if(a.kind==='gateway')return gateway.status(a.gateway,fetchImpl);
      const r=await accountFetch(phone,'https://graph.facebook.com/'+a.version+'/'+a.phone+'?fields=id,display_phone_number,verified_name',{headers:{Authorization:'Bearer '+a.token},signal:AbortSignal.timeout(10000)});
      if(!r.ok)return {ok:false,status:r.status};const d=await r.json();
      return {ok:String(d.id)===a.phone,name:d.verified_name||'',number:d.display_phone_number||''};
    }catch{return {ok:false,status:0};}
  }
  function overview(){
   const rows=list().filter(a=>!a.archived).map(a=>{
    const status=a.kind==='native'?native.status(a.phone):a.kind==='gateway'?monitor.get(a.phone):{state:'CONFIGURED'};
    const unread=services.get(a.phone)?.unreadCount().messages||0;
    return {phone:a.phone,label:a.label,state:status.state,unread,enabled:a.enabled===true};
   });
   return {accounts:rows,unread:rows.reduce((n,a)=>n+a.unread,0),online:rows.filter(a=>a.state==='WORKING').length,errors:rows.filter(a=>['FAILED','AUTH_SAVE_FAILED','LOGGED_OUT','unavailable'].includes(a.state)).length};
  }
  function publicAccount(a){return {...publicSettings(a),label:a.label,archived:!!a.archived,kind:a.kind||'cloud',...(a.kind==='native'?{configured:true}:{}),...(a.kind==='gateway'?{configured:true,port:a.gateway.port,session:a.gateway.session}: {})};}
  return {list:()=>list().map(publicAccount),find,service,put,setRules,archive,deleteAccount,backup,restore,portableExport,portableImport,recover,challenge,receive,receiveGateway,gatewayAction,gatewayQR,gatewayCompose,gatewayMonitor,networkCheck,proxyList,proxyAdd,proxyDelete,proxyCheck,overview,monitorTick:monitor.tick,check,idle:()=>native.idle()&&monitor.idle()&&[...services.values()].every(s=>s.idle()),close:()=>{native.close();monitor.close();for(const phone of transports.keys())releaseTransport(phone);for(const s of services.values())s.close();}};
}
module.exports={migrate,createAccounts};
