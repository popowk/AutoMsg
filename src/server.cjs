'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {promisify} = require('node:util');
const {matchIntent,validateRules,mediaIds} = require('./rules.cjs');
const {start}=require('./flows.cjs');
const {MAX}=require('./media.cjs');
const {simulate}=require('./reception-tools.cjs');
const {readConfig,writeConfig}=require('./vault.cjs');
const {createEvents}=require('./events.cjs');
const {checkRelease}=require('./releases.cjs');
const {proxyURL}=require('./proxy.cjs');
const {publicProxy}=require('./network-proxy.cjs');
const portable=require('./portable-backup.cjs');
const {createLoginGuard}=require('./login-guard.cjs');
const {validateRules:checkRules}=require('./rules.cjs');
const {migrate,createAccounts}=require('./accounts.cjs');
const {publicSettings}=require('./whatsapp.cjs');
const {validateNotification,publicNotification}=require('./notifications.cjs');
const scrypt = promisify(crypto.scrypt);
const loopback = ip => ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(ip);
const SESSION_MS = 24 * 60 * 60 * 1000;
function addresses() {
  return ['127.0.0.1', ...Object.values(os.networkInterfaces()).flat().filter(x => x && x.family === 'IPv4' && !x.internal).map(x => x.address)];
}
async function hashPassword(password,salt) { return (await scrypt(password,salt,64)).toString('hex'); }
function writeAtomic(file,obj) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp,JSON.stringify(obj,null,2),{mode:0o600});
  fs.renameSync(temp,file);
}
function json(res,status,value) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
}
async function rawBody(req,max=1024*1024,expected=/^application\/json(?:;|$)/i) {
  if (!expected.test(req.headers['content-type'] || '')) throw Error('请求类型无效');
  const chunks = []; let size=0;
  for await (const chunk of req) {
    size += chunk.length;
    if(size>max) throw Error('请求过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function body(req) {return JSON.parse((await rawBody(req)).toString('utf8'));
}
function createServer({dataDir,port=8765,version='dev',getUpdate=()=>({state:'development'}),requestUpdate=async()=>{},vault,nativeLoader,transportFactory,onDesktop=()=>{},defaultChannel='stable'}) {
  fs.mkdirSync(dataDir,{recursive:true,mode:0o700});
  const file = path.join(dataDir,'settings.json');
  const stored=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{password:null,rules:[]};
  let config=migrate(readConfig(stored,vault));
  if (!Array.isArray(config.rules)) throw Error('配置损坏');
  const sessions = new Map();const loginGuard=createLoginGuard();
  let settingUp = false;
  const save = next => {writeAtomic(file,writeConfig(next,vault));config=next;};
  if(vault&&fs.existsSync(file)&&stored.format!=='automsg-os-encrypted-v1')save(config);
  const events=createEvents(sid=>(sessions.get(sid)||0)>Date.now());
  const accounts=createAccounts({dataDir,getConfig:()=>config,save,nativeLoader,transportFactory,vault,onChange:events.emit,onInbound:(phone,count)=>{if(config.notification?.desktop){const a=accounts.find(phone);if(a&&!a.archived)onDesktop({label:a.label,count,silent:config.notification.silent!==false});}}});
  let activeRequests=0,lastActivity=0,portableBusy=false;
  const server = http.createServer(async (req,res) => {
    const isStream=req.url?.startsWith('/api/events?');if(!isStream){activeRequests++;lastActivity=Date.now();let finished=false;const done=()=>{if(!finished){finished=true;activeRequests--;lastActivity=Date.now();}};res.once('finish',done);res.once('close',done);}
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
    try {
      if(req.url==='/webhook/gateway'){
        if(req.method!=='POST')return json(res,405,{error:'仅 POST'});
        const raw=await rawBody(req);
        if(!accounts.receiveGateway(raw,req.headers['x-webhook-hmac'],req.headers['x-webhook-hmac-algorithm']))return json(res,403,{error:'签名无效'});
        return json(res,200,{ok:true});
      }
      // Public callback is deliberately separate from password-authenticated management.
      if(req.url==='/webhook/whatsapp'||req.url.startsWith('/webhook/whatsapp?')){
        if(!accounts.list().length)return json(res,404,{error:'未配置'});
        const callback=new URL(req.url,'http://localhost');
        if(req.method==='GET'&&callback.searchParams.get('hub.mode')==='subscribe'&&accounts.challenge(callback.searchParams.get('hub.verify_token'))){
          res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'});return res.end(callback.searchParams.get('hub.challenge')||'');
        }
        if(req.method!=='POST')return json(res,403,{error:'验证失败'});
        const raw=await rawBody(req);
        if(!accounts.receive(raw,req.headers['x-hub-signature-256']))return json(res,403,{error:'签名无效'});
        return json(res,200,{ok:true});
      }
      const actualPort = server.address().port;
      const host = req.headers.host || '';
      const validHosts = ['localhost',...addresses()].map(x=>x+':'+actualPort);
      if (!validHosts.includes(host)) return json(res,403,{error:'无效访问地址'});
      const url = new URL(req.url,'http://'+host);
      if (url.origin !== 'http://'+host) return json(res,403,{error:'无效请求'});
      const route=url.pathname;
      const method=req.method;
      if (method === 'POST' && req.headers.origin !== 'http://'+host) return json(res,403,{error:'无效请求来源'});
      const sid=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('automsg='))?.slice(8);
      const now=Date.now();
      for(const [key,expires] of sessions) if(expires<=now) sessions.delete(key);
      const authed=Boolean(sid && sessions.has(sid));
      if(method==='GET' && ['/', '/ui.js','/ui.css'].includes(route)) {
        const name=route==='/'?'index.html':route.slice(1);
        const type=route==='/'?'text/html':route.endsWith('.js')?'text/javascript':'text/css';
        res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});
        return res.end(fs.readFileSync(path.join(__dirname,name)));
      }
      if(method==='GET' && route==='/api/auth') return json(res,200,{configured:!!config.password,authenticated:authed,canSetup:loopback(req.socket.remoteAddress)});
      if(method==='POST' && route==='/api/setup') {
        if(config.password || settingUp || !loopback(req.socket.remoteAddress)) return json(res,403,{error:'请在本机首次设置密码'});
        settingUp=true;
        try {
          const {password}=await body(req);
          if(typeof password!=='string'||!password.length||password.length>1024) return json(res,400,{error:'请输入密码'});
          const salt=crypto.randomBytes(32).toString('hex');
          const hash=await hashPassword(password,salt);
          save({...config,password:{salt,hash}});
          return json(res,200,{ok:true});
        } finally {settingUp=false;}
      }
      if(method==='POST' && route==='/api/login') {
        if(!config.password) return json(res,403,{error:'尚未设置密码'});
        const {password}=await body(req);
        if(typeof password!=='string'||password.length>1024) return json(res,400,{error:'请输入密码'});
        const end=loginGuard.begin(req.socket.remoteAddress||'unknown');if(!end){res.setHeader('Retry-After','60');return json(res,429,{error:'登录尝试过多，请稍后重试'});}
        let valid=false;const original=config.password;
        try{const hash=await hashPassword(password,original.salt);valid=config.password===original&&crypto.timingSafeEqual(Buffer.from(hash,'hex'),Buffer.from(original.hash,'hex'));}finally{end(valid);}
        if(!valid)return json(res,401,{error:'密码错误'});
        if(sid) sessions.delete(sid);
        const token=crypto.randomBytes(32).toString('hex');
        while(sessions.size>=256){sessions.delete(sessions.keys().next().value);}sessions.set(token,now+SESSION_MS);
        res.setHeader('Set-Cookie','automsg='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400');
        return json(res,200,{ok:true});
      }
      if(!authed) return json(res,401,{error:'请先登录'});
      if(method==='POST' && route==='/api/logout') {
        sessions.delete(sid);events.revoke();
        res.setHeader('Set-Cookie','automsg=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
        return json(res,200,{ok:true});
      }
      const accountId=url.searchParams.get('account')||'';
      const account=accountId?accounts.find(accountId):null;
      if(accountId&&!account)return json(res,404,{error:'账号不存在'});
      const currentRules=account?.rules||config.rules;
      if(method==='GET'&&route==='/api/events')return events.subscribe(req,res,sid,accountId);
      if(method==='GET'&&route==='/api/update-settings')return json(res,200,{channel:config.updateChannel||defaultChannel,secureStorage:!!vault?.available(),proxy:config.updateProxy||''});
      if(method==='POST'&&route==='/api/update-settings'){const {channel,proxy}=await body(req);if(!['stable','preview'].includes(channel))return json(res,400,{error:'无效更新渠道'});const updateProxy=proxy===undefined?config.updateProxy||'':proxyURL(proxy);save({...config,updateChannel:channel,updateProxy});return json(res,200,{ok:true});}
      if(method==='POST'&&route==='/api/update-check'){const channel=config.updateChannel||defaultChannel;const result=await checkRelease(version,channel);void Promise.resolve().then(requestUpdate).catch(()=>{});return json(res,200,result);}
      if(method==='GET' && route==='/api/status') return json(res,200,{version,addresses:addresses().map(x=>'http://'+x+':'+actualPort),update:getUpdate(),whatsapp:accounts.list().length?'configured':'not_connected'});
      if(method==='GET'&&route==='/api/system-diagnostics')return json(res,200,{version,platform:process.platform,arch:process.arch,node:process.versions.node,electron:process.versions.electron||'',port:actualPort,secureStorage:!!vault?.available(),nativeAvailable:!!nativeLoader,accountCount:accounts.list().length,update:getUpdate(),channel:config.updateChannel||defaultChannel,proxyConfigured:!!config.updateProxy});
      if(method==='GET'&&route==='/api/overview')return json(res,200,accounts.overview());
      if(method==='GET'&&route==='/api/accounts')return json(res,200,{accounts:accounts.list()});
      if(method==='GET'&&route==='/api/whatsapp')return json(res,200,{...publicSettings(account),label:account?.label||'',kind:account?.kind||'cloud',port:account?.gateway?.port||3000,session:account?.gateway?.session||'default',autoReconnect:account?.gateway?.autoReconnect===true,archived:!!account?.archived,nativeAvailable:!!nativeLoader,networkAvailable:!!transportFactory,...publicProxy(account?.networkProxy),proxyProfile:account?.proxyProfile||''});
      if(method==='POST'&&route==='/api/whatsapp'){
        const saved=accounts.put(await body(req),accountId);return json(res,200,{ok:true,account:saved});
      }
      if(method==='POST'&&route==='/api/account-delete'){
        if(!account?.archived)return json(res,400,{error:'请先归档账号'});
        const {password,confirmation}=await body(req);
        if(confirmation!=='DELETE'||typeof password!=='string'||!password.length||password.length>1024)return json(res,400,{error:'请输入密码和删除确认'});
        const end=loginGuard.begin(req.socket.remoteAddress||'unknown');if(!end){res.setHeader('Retry-After','60');return json(res,429,{error:'尝试过多，请稍后重试'});}
        let valid=false;const original=config.password;try{const hash=await hashPassword(password,original.salt);valid=config.password===original&&crypto.timingSafeEqual(Buffer.from(hash,'hex'),Buffer.from(original.hash,'hex'));}finally{end(valid);}
        if(!valid)return json(res,401,{error:'密码错误'});
        return json(res,200,accounts.deleteAccount(accountId));
      }
      if(method==='POST'&&route==='/api/archive'){if(!account)return json(res,400,{error:'请选择账号'});const {archived}=await body(req);accounts.archive(accountId,archived);return json(res,200,{ok:true});}
      if(method==='GET'&&route==='/api/backups')return json(res,200,{items:account?accounts.service(accountId).backups.list():[]});
      if(method==='POST'&&route==='/api/portable-export'){
        if(!account||portableBusy)return json(res,400,{error:'请选择账号或等待备份完成'});
        portableBusy=true;try{
         const {password}=await body(req);const bytes=await portable.seal(accounts.portableExport(accountId),password);
         res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="automsg-backup.amsg"','Content-Length':bytes.length});return res.end(bytes);
        }catch{return json(res,400,{error:'导出失败，请检查密码、数据量和账号状态'});}finally{portableBusy=false;}
      }
      if(method==='POST'&&route==='/api/portable-import'){
        if(!account?.archived||portableBusy)return json(res,400,{error:'请选择空白归档账号或等待备份完成'});
        portableBusy=true;try{
         const bytes=await rawBody(req,portable.MAX+2048,/^application\/octet-stream$/i);
         const n=bytes.readUInt16BE(0);if(n<8||n>1024||bytes.length<=2+n)throw Error('无效数据');
         const password=bytes.subarray(2,2+n).toString('utf8'),value=await portable.open(bytes.subarray(2+n),password);
         return json(res,200,accounts.portableImport(accountId,value));
        }catch{return json(res,400,{error:'导入失败，请检查密码、备份文件、空白归档账号及规则状态'});}finally{portableBusy=false;}
      }
      if(method==='POST'&&route==='/api/backup'){if(!account)return json(res,400,{error:'请选择账号'});return json(res,200,accounts.backup(accountId));}
      if(method==='POST'&&route==='/api/backup-restore'){if(!account)return json(res,400,{error:'请选择账号'});const {id}=await body(req);return json(res,200,accounts.restore(accountId,id));}
      if(method==='POST'&&route==='/api/backup-delete'){if(!account)return json(res,400,{error:'请选择账号'});const {id}=await body(req);accounts.service(accountId).backups.remove(id);return json(res,200,{ok:true});}
      if(method==='GET'&&route==='/api/notification')return json(res,200,publicNotification(config.notification));
      if(method==='POST'&&route==='/api/notification'){
        const notification=validateNotification(await body(req),config.notification);save({...config,notification});return json(res,200,{ok:true});
      }
      if(method==='POST'&&route==='/api/password'){
        const {current,password}=await body(req);
        if(typeof current!=='string'||current.length>1024||typeof password!=='string'||!password.length||password.length>1024)return json(res,400,{error:'请输入当前和新密码'});
        const old=config.password,hash=await hashPassword(current,old.salt);
        if(!crypto.timingSafeEqual(Buffer.from(hash,'hex'),Buffer.from(old.hash,'hex')))return json(res,401,{error:'当前密码错误'});
        const salt=crypto.randomBytes(32).toString('hex'),nextHash=await hashPassword(password,salt);
        if(config.password!==old)return json(res,409,{error:'密码已变更'});
        save({...config,password:{salt,hash:nextHash}});sessions.clear();events.revoke();return json(res,200,{ok:true});
      }
      if(method==='GET'&&route==='/api/gateway-monitor')return json(res,200,['native','gateway'].includes(account?.kind)?accounts.gatewayMonitor(accountId):{state:'unknown'});
      if(method==='GET'&&route==='/api/gateway-compose'){
        if(!['native','gateway'].includes(account?.kind))return json(res,400,{error:'请先保存扫码账号'});
        return json(res,200,accounts.gatewayCompose(accountId));
      }
      if(method==='POST'&&route==='/api/gateway-action'){
        if(!['native','gateway'].includes(account?.kind))return json(res,400,{error:'请先保存扫码账号'});
        const {command}=await body(req);
        // WAHA in Docker reaches the host via host.docker.internal (Docker Desktop).
        const callback='http://host.docker.internal:'+actualPort+'/webhook/gateway';
        if(!['create','start','restart','stop','logout'].includes(command))return json(res,400,{error:'操作无效'});
        return json(res,200,await accounts.gatewayAction(accountId,command,callback));
      }
      if(method==='GET'&&route==='/api/gateway-qr'){
        if(!['native','gateway'].includes(account?.kind))return json(res,400,{error:'请先保存扫码账号'});
        try{const bytes=await accounts.gatewayQR(accountId);res.writeHead(200,{'Content-Type':'image/png','Content-Length':bytes.length});return res.end(bytes);}catch{return json(res,404,{error:'二维码暂不可用'});}
      }
      if(method==='GET'&&route==='/api/proxies')return json(res,200,{items:accounts.proxyList()});
      if(method==='POST'&&route==='/api/proxy-add')return json(res,200,accounts.proxyAdd(await body(req)));
      if(method==='POST'&&route==='/api/proxy-delete'){const {id}=await body(req);accounts.proxyDelete(id);return json(res,200,{ok:true});}
      if(method==='POST'&&route==='/api/proxy-check'){const {id}=await body(req);return json(res,200,await accounts.proxyCheck(id));}
      if(method==='POST'&&route==='/api/network-check')return account?json(res,200,await accounts.networkCheck(accountId)):json(res,400,{error:'请先保存账号'});
      if(method==='POST'&&route==='/api/account-check')return account?json(res,200,await accounts.check(accountId)):json(res,400,{error:'请先选择账号'});
      if(method==='GET'&&route==='/api/stats')return json(res,200,account?accounts.service(accountId).stats():{});
      if(method==='GET'&&route==='/api/customers')return json(res,200,{contacts:account?accounts.service(accountId).search(url.searchParams.get('q'),url.searchParams.get('stage')||'',url.searchParams.get('level')||'',url.searchParams.get('page')||1,url.searchParams.get('unread')==='1'):[]});
      if(method==='GET'&&route==='/api/unread')return json(res,200,account?accounts.service(accountId).unreadCount():{messages:0,customers:0});
      if(method==='POST'&&route==='/api/read'){if(!account)return json(res,400,{error:'请先选择账号'});const {phone,ids}=await body(req);return json(res,200,{changed:accounts.service(accountId).markRead(phone,ids)});}
      if(method==='POST'&&route==='/api/profile'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        const {phone,...profile}=await body(req);accounts.service(accountId).profile(phone,profile);events.emit(accountId);return json(res,200,{ok:true});
      }
      if(method==='POST'&&route==='/api/simulate'){const {rules,messages}=await body(req);return json(res,200,{turns:simulate(rules??currentRules,messages)});}
      if(method==='GET'&&route==='/api/quick')return json(res,200,{items:account?accounts.service(accountId).utilities.quick():[]});
      if(method==='POST'&&route==='/api/quick'){if(!account)return json(res,400,{error:'请先选择账号'});const {items}=await body(req);accounts.service(accountId).utilities.setQuick(items);return json(res,200,{ok:true});}
      if(method==='GET'&&route==='/api/log-settings')return json(res,200,{days:account?accounts.service(accountId).utilities.retention():7});
      if(method==='POST'&&route==='/api/log-settings'){if(!account)return json(res,400,{error:'请先选择账号'});const {days}=await body(req);accounts.service(accountId).utilities.setRetention(days);return json(res,200,{ok:true});}
      if(method==='POST'&&route==='/api/log-clear'){if(!account)return json(res,400,{error:'请先选择账号'});return json(res,200,{deleted:accounts.service(accountId).utilities.clean(true)});}
      if(method==='GET'&&route==='/api/attachment'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        try{
          const result=await accounts.service(accountId).downloadAttachment(url.searchParams.get('id')||'');
          const filename=encodeURIComponent(result.name.replace(/[\r\n]/g,'_')).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
          res.writeHead(200,{'Content-Type':result.mime,'Content-Disposition':"attachment; filename*=UTF-8''"+filename,'Content-Length':result.data.length});return res.end(result.data);
        }catch{return json(res,404,{error:'附件无法下载，可能已过期或超过大小限制'});}
      }
      if(method==='GET'&&route==='/api/diagnostics')return json(res,200,{rows:account?accounts.service(accountId).diagnostics():[]});
      if(method==='GET'&&route==='/api/export-customers')return json(res,200,{customers:account?accounts.service(accountId).exportCustomers():[],limit:10000});
      if(method==='POST'&&route==='/api/validate-rules'){const {rules}=await body(req);return json(res,200,{rules:validateRules(rules)});}
      if(method==='GET'&&route==='/api/conversation'){
        const data=account?accounts.service(accountId).conversation(url.searchParams.get('phone')||''):null;
        return json(res,data?200:404,data||{error:'客户不存在'});
      }
      if(method==='GET'&&route==='/api/media')return json(res,200,{items:account?accounts.service(accountId).media.list():[]});
      if(method==='GET'&&route==='/api/media-file'){
        const asset=account?accounts.service(accountId).media.get(url.searchParams.get('id')||''):null;
        if(!asset)return json(res,404,{error:'素材不存在'});
        res.writeHead(200,{'Content-Type':asset.mime,'Content-Disposition':'attachment','Content-Length':asset.size});return res.end(Buffer.from(asset.data));
      }
      if(method==='POST'&&route==='/api/media-upload'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        const bytes=await rawBody(req,MAX,/^application\/octet-stream$/i);
        try{return json(res,200,accounts.service(accountId).media.add(url.searchParams.get('name'),url.searchParams.get('mime'),bytes));}
        catch(e){return json(res,400,{error:['文件类型或大小不符','素材库容量不足'].includes(e.message)?e.message:'上传失败'});}
      }
      if(method==='POST'&&route==='/api/media-delete'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        const {id}=await body(req);
        if(accounts.find(accountId).rules.some(r=>mediaIds(r).includes(id)))return json(res,409,{error:'该素材仍被规则使用'});
        return json(res,200,{ok:accounts.service(accountId).media.remove(id)});
      }
      if(method==='POST'&&route==='/api/reply'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        const {phone,text,id,mediaId}=await body(req);
        try{return json(res,200,await accounts.service(accountId).manualReply(phone,text,id,mediaId));}
        catch(e){return json(res,400,{error:['无效消息','请求 ID 重复','客户或账号不存在','请先人工接管','超过 24 小时服务窗口','已有消息正在发送','服务已关闭','素材不存在','扫码网关当前仅支持文本','客户已退订','账号已归档','扫码账号未连接'].includes(e.message)?e.message:'发送失败'});}
      }
      if(method==='GET'&&route==='/api/inbox')return json(res,200,account?accounts.service(accountId).summary():{contacts:[],messages:[],counts:[]});
      if(method==='POST'&&route==='/api/pause'){
        const {phone,paused}=await body(req);if(typeof phone!=='string'||typeof paused!=='boolean')return json(res,400,{error:'无效参数'});
        if(!account)return json(res,400,{error:'请先选择账号'});
        accounts.service(accountId).pause(phone,paused);return json(res,200,{ok:true});
      }
      if(method==='GET' && route==='/api/rules') return json(res,200,{rules:currentRules});
      if(method==='POST' && route==='/api/rules') {
        const {rules}=await body(req);
        const validated=validateRules(rules);const available=new Set(account?accounts.service(accountId).media.list().map(m=>m.id):[]);if(validated.some(r=>mediaIds(r).some(id=>!available.has(id))))return json(res,400,{error:'规则引用了当前账号不存在的素材'});if(account)accounts.setRules(accountId,validated);else save({...config,rules:validated});
        return json(res,200,{ok:true});
      }
      if(method==='POST' && route==='/api/preview') {
        const {message}=await body(req);
        if(typeof message!=='string') return json(res,400,{error:'无效消息'});
        const match=matchIntent(message,currentRules,{first:false});
        const rule=currentRules.find(r=>r.id===match?.id);
        const plan=rule?start(rule,Date.now(),'preview'):null;
        return json(res,200,{match:match?{...match,reply:plan.reply}:null});
      }
      return json(res,404,{error:'接口不存在'});
    } catch(e) {
      if(!res.headersSent) json(res,400,{error:'请求失败，请检查输入或本地配置'});
      else res.end();
    }
  });
  server.requestTimeout=30000;
  const cleanup=()=>{for(const a of accounts.list())try{accounts.service(a.phone).utilities.clean();}catch{console.error('AutoMsg log cleanup failed');}};
  const cleanupTimer=setInterval(cleanup,3600000);cleanupTimer.unref();
  const monitorTimer=setInterval(()=>{void accounts.monitorTick().catch(()=>{});},30000);monitorTimer.unref();
  server.on('close',()=>{clearInterval(cleanupTimer);clearInterval(monitorTimer);events.close();accounts.close();});
  function health(){checkRules(config.rules);const html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8'),ui=fs.readFileSync(path.join(__dirname,'ui.js'),'utf8');new Function(ui);const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));for(const m of ui.matchAll(/\$\('([^']+)'\)/g))if(!ids.has(m[1]))throw Error('页面控件缺失');for(const a of config.accounts){checkRules(a.rules);accounts.service(a.phone).health();}return true;}
  return {server,health,overview:accounts.overview,stopEvents:events.close,getChannel:()=>config.updateChannel||defaultChannel,getProxy:()=>config.updateProxy||'',canRestart:()=>activeRequests===0&&Date.now()-lastActivity>=1500&&accounts.idle(),listen:()=>new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,'0.0.0.0',()=>{server.removeListener('error',reject);accounts.recover();resolve(server.address().port);});
  })};
}
module.exports={createServer,addresses};
