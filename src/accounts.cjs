'use strict';
const path=require('node:path');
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
  function service(phone){
    const a=find(phone);
    if(!a)throw Error('账号不存在');
    if(!services.has(phone))services.set(phone,createReception({
      file:path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+phone+'.sqlite'),
      getSettings:()=>find(phone),getRules:()=>find(phone)?.rules||[],
      getNotification:()=>getConfig().notification,account:phone,onChange:()=>onChange(phone),...(fetchImpl?{fetchImpl}:{}),
    }));
    return services.get(phone);
  }
  function put(input,selected){
    const config=getConfig(),previous=selected?find(selected):undefined;
    if(selected&&!previous)throw Error('账号不存在');
    const settings=validateSettings(input,previous);
    if(previous&&settings.phone!==previous.phone)throw Error('号码 ID 不可修改，请新增账号');
    if(!previous&&find(settings.phone))throw Error('号码 ID 已存在');
    if(!previous&&list().length>=50)throw Error('账号数量过多');
    const label=String(input.label||previous?.label||settings.phone).trim().slice(0,100);
    const account={...settings,label,rules:previous?.rules||structuredClone(config.rules),legacy:!!previous?.legacy};
    save({...config,accounts:previous?list().map(a=>a.phone===selected?account:a):[...list(),account]});
    return publicAccount(account);
  }
  function setRules(phone,rules){
    const a=find(phone);
    if(!a)throw Error('账号不存在');
    save({...getConfig(),accounts:list().map(x=>x.phone===phone?{...x,rules}:x)});
  }
  function challenge(token){return list().some(a=>a.verifyToken&&equal(token,a.verifyToken));}
  function receive(raw,signature){
    const matched=list().filter(a=>verifySignature(raw,signature,a.secret));
    if(!matched.length)return false;
    const data=JSON.parse(raw.toString('utf8'));
    for(const a of matched){const items=extract(data,a.phone);if(items.length)service(a.phone).enqueue(items);}
    return true;
  }
  async function check(phone){
    const a=find(phone);if(!a)throw Error('账号不存在');
    try{
      const r=await (fetchImpl||globalThis.fetch)('https://graph.facebook.com/'+a.version+'/'+a.phone+'?fields=id,display_phone_number,verified_name',{headers:{Authorization:'Bearer '+a.token},signal:AbortSignal.timeout(10000)});
      if(!r.ok)return {ok:false,status:r.status};const d=await r.json();
      return {ok:String(d.id)===a.phone,name:d.verified_name||'',number:d.display_phone_number||''};
    }catch{return {ok:false,status:0};}
  }
  function publicAccount(a){return {...publicSettings(a),label:a.label};}
  return {list:()=>list().map(publicAccount),find,service,put,setRules,challenge,receive,check,idle:()=>[...services.values()].every(s=>s.idle()),close:()=>{for(const s of services.values())s.close();}};
}
module.exports={migrate,createAccounts};
