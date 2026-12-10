'use strict';
const path=require('node:path'),crypto=require('node:crypto');
const gateway=require('./gateway.cjs');
const {createMonitor}=require('./gateway-monitor.cjs');
const {mediaIds}=require('./rules.cjs');
const {createReception,validateSettings,publicSettings,verifySignature,extract,equal}=require('./whatsapp.cjs');
function migrate(config){
  if(Array.isArray(config.accounts))return config;
  const legacy=config.whatsapp?.phone;
  const {whatsapp,...rest}=config;
  return {...rest,accounts:legacy?[{...whatsapp,label:'WhatsApp',rules:config.rules,legacy:true}]:[]};
}
function createAccounts({dataDir,getConfig,save,fetchImpl,onChange=()=>{}}){
  const services=new Map();
  const list=()=>getConfig().accounts;
  const find=phone=>list().find(a=>a.phone===phone);
  const monitor=createMonitor({list:()=>list().filter(a=>!a.archived),fetchImpl,emit:onChange});
  function service(phone){
    const a=find(phone);
    if(!a)throw Error('账号不存在');
    if(!services.has(phone))services.set(phone,createReception({
      file:path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+phone+'.sqlite'),
      getSettings:()=>find(phone),getRules:()=>find(phone)?.rules||[],backupRoot:path.join(dataDir,'backups',phone),
      getNotification:()=>find(phone)?.archived?null:getConfig().notification,account:phone,onChange:()=>onChange(phone),...(fetchImpl?{fetchImpl}:{}),
    }));
    return services.get(phone);
  }
  function put(input,selected){
    const config=getConfig(),previous=selected?find(selected):undefined;
    if(selected&&!previous)throw Error('账号不存在');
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
    if(previous?.kind==='gateway')throw Error('不可修改接入类型');
    const settings=validateSettings(input,previous);
    if(previous&&settings.phone!==previous.phone)throw Error('号码 ID 不可修改，请新增账号');
    if(!previous&&find(settings.phone))throw Error('号码 ID 已存在');
    if(!previous&&list().length>=50)throw Error('账号数量过多');
    const label=String(input.label||previous?.label||settings.phone).trim().slice(0,100);
    const account={...settings,enabled:!previous?.archived&&settings.enabled,label,rules:previous?.rules||structuredClone(config.rules),legacy:!!previous?.legacy,archived:!!previous?.archived};
    save({...config,accounts:previous?list().map(a=>a.phone===selected?account:a):[...list(),account]});
    return publicAccount(account);
  }
  function archive(phone,archived){
    const a=find(phone);if(!a||typeof archived!=='boolean')throw Error('无效账号');
    const instance=services.get(phone);if(!monitor.idle()||(instance&&!instance.idle()))throw Error('账号正在处理消息，请稍后操作');
    monitor.reset(phone);
    save({...getConfig(),accounts:list().map(x=>x.phone===phone?{...x,archived,enabled:false,...(x.gateway?{gateway:{...x.gateway,autoReconnect:false}}:{})}:x)});
    if(!archived)monitor.activate(phone);onChange(phone);
  }
  function backup(phone){const a=find(phone),s=service(phone);if(!s.idle())throw Error('账号忙碌');if(s.backups.list().length>=s.backups.limit)throw Error('最多保留 10 个备份，请先清理旧备份');return s.backups.snapshot(a.rules);}
  function restore(phone,id){
    const a=find(phone),s=service(phone);if(!a.archived||!s.idle())throw Error('请先归档账号并等待消息处理结束');
    const result=s.backups.restore(id),ids=new Set(a.rules.map(r=>r.id)),special=new Set(a.rules.filter(r=>['welcome','fallback'].includes(r.mode)).map(r=>r.mode));
    const rules=[...a.rules];for(const r of result.rules){if(ids.has(r.id)||(['welcome','fallback'].includes(r.mode)&&special.has(r.mode))||(a.kind==='gateway'&&mediaIds(r).length))continue;rules.push({...r,enabled:false});if(['welcome','fallback'].includes(r.mode))special.add(r.mode);}
    setRules(phone,rules);onChange(phone);return {restored:result.restored,addedRules:rules.length-a.rules.length,skippedRules:result.rules.length-(rules.length-a.rules.length)+result.skippedRules};
  }
  function recover(){for(const a of list())if(!a.archived)try{service(a.phone).recover();}catch{console.error('AutoMsg account recovery failed');}}
  function setRules(phone,rules){
    const a=find(phone);
    if(!a)throw Error('账号不存在');
    save({...getConfig(),accounts:list().map(x=>x.phone===phone?{...x,rules}:x)});
  }
  function challenge(token){return list().some(a=>a.verifyToken&&equal(token,a.verifyToken));}
  function receive(raw,signature){
    const matched=list().filter(a=>!a.archived&&a.kind!=='gateway'&&verifySignature(raw,signature,a.secret));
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
    const a=find(phone);if(a?.kind!=='gateway')throw Error('非扫码账号');if(a.archived&&!['stop','logout'].includes(command))throw Error('账号已归档');
    if(command==='stop'||command==='logout'){
      const config=getConfig();save({...config,accounts:list().map(x=>x.phone===phone?{...x,gateway:{...x.gateway,autoReconnect:false}}:x)});
      monitor.reset(phone);
    }
    try{return await gateway.action(a.gateway,command,callback,fetchImpl);}finally{monitor.activate(phone);}
  }
  function gatewayCompose(phone){const a=find(phone);if(a?.kind!=='gateway')throw Error('非扫码账号');return gateway.compose(a.gateway);}
  function gatewayMonitor(phone){return monitor.get(phone);}

  async function gatewayQR(phone){const a=find(phone);if(a?.kind!=='gateway')throw Error('非扫码账号');return gateway.qr(a.gateway,fetchImpl);}
  async function check(phone){
    const a=find(phone);if(!a)throw Error('账号不存在');
    try{
      if(a.kind==='gateway')return gateway.status(a.gateway,fetchImpl);
      const r=await (fetchImpl||globalThis.fetch)('https://graph.facebook.com/'+a.version+'/'+a.phone+'?fields=id,display_phone_number,verified_name',{headers:{Authorization:'Bearer '+a.token},signal:AbortSignal.timeout(10000)});
      if(!r.ok)return {ok:false,status:r.status};const d=await r.json();
      return {ok:String(d.id)===a.phone,name:d.verified_name||'',number:d.display_phone_number||''};
    }catch{return {ok:false,status:0};}
  }
  function publicAccount(a){return {...publicSettings(a),label:a.label,archived:!!a.archived,kind:a.kind||'cloud',...(a.kind==='gateway'?{configured:true,port:a.gateway.port,session:a.gateway.session}: {})};}
  return {list:()=>list().map(publicAccount),find,service,put,setRules,archive,backup,restore,recover,challenge,receive,receiveGateway,gatewayAction,gatewayQR,gatewayCompose,gatewayMonitor,monitorTick:monitor.tick,check,idle:()=>monitor.idle()&&[...services.values()].every(s=>s.idle()),close:()=>{monitor.close();for(const s of services.values())s.close();}};
}
module.exports={migrate,createAccounts};
