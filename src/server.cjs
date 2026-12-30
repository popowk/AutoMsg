'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {promisify} = require('node:util');
const {compileRules,validateRules,mediaIds} = require('./rules.cjs');
const {routeIntent,menuCopy}=require('./intent-menu.cjs');
const {languages}=require('./localization.cjs');
const {validatePresentation}=require('./reception-presentation.cjs');
const {specialDefaults}=require('./special-requests.cjs');
const {publicDelay}=require('./reply-delay.cjs');
const {MAX,prepareReplyFile}=require('./media.cjs');
const {simulateConversation,previewIntent,auditRules}=require('./reception-tools.cjs');
const {readConfig,writeConfig}=require('./vault.cjs');
const {createEvents}=require('./events.cjs');
const {checkRelease}=require('./releases.cjs');
const {proxyURL}=require('./proxy.cjs');
const {publicProxy}=require('./network-proxy.cjs');
const portable=require('./portable-backup.cjs');
const migration=require('./vps-migration.cjs');
const {createNotificationLinks,validNotificationToken,shortLocator}=require('./notification-links.cjs');
const {createLoginGuard}=require('./login-guard.cjs');
const {migrate,createAccounts}=require('./accounts.cjs');
const {migrateSalesConfig}=require('./sales-templates.js');
const {validateNotification,publicNotificationSet,validateNotificationSet,sendNotification}=require('./notifications.cjs');
const {validateSpeech,publicSpeech,testSpeech}=require('./speech.cjs');
const {validateIntent,publicIntent,testIntent}=require('./cloud-intent.cjs');
const {createCloudGuard}=require('./cloud-guard.cjs');
const {createCloudUsage}=require('./cloud-usage.cjs');
const {validateTranslation,activateTranslation,migrateTranslationConfig,publicTranslation,testTranslation}=require('./translation.cjs');
const {validateVision,publicVision,testVision}=require('./vision.cjs');
const {createManualRecovery}=require('./manual-recovery.cjs');
const scrypt = promisify(crypto.scrypt);
const loopback = ip => ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(ip);
const {createAccess,domainOrigin}=require('./user-access.cjs');
const operatorReads=new Set(['accounts','account-view','inbox-view','overview-view','customers','unread','quick','media','media-file','events']);
const customerReads=new Set(['avatar','conversation','conversation-original']);
const customerWrites=new Set(['intent-propose','read','customer-category','profile','translation-message','translation-retry','speech-retranscribe','speech-retry','reply','pause']);
const ruleVersions=new WeakMap();
function ruleVersion(rules){
  if(!ruleVersions.has(rules))ruleVersions.set(rules,crypto.createHash('sha256').update(JSON.stringify(rules)).digest('hex'));
  return ruleVersions.get(rules);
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
// Keep the JSON reply contract for text and library items. Only a bounded
// multipart request can supply file bytes, never a path or a library handle.
const replyUploadLimit=MAX+16384;
async function readReplyUpload(req){
 const type=req.headers['content-type'];
 const bytes=await rawBody(req,replyUploadLimit,/^multipart\/form-data\s*;/i);
 const form=await new Response(bytes,{headers:{'Content-Type':type}}).formData();
 const file=form.get('file'),metadata=form.get('message');
 if([...form.keys()].length!==2||typeof metadata!=='string'||metadata.length>8192||!file?.size||file.size>MAX)throw Error('无效附件');
 const input=JSON.parse(metadata);
 if(!input||typeof input.phone!=='string'||typeof input.id!=='string'||!/^[a-f0-9]{32}$/.test(input.id)||input.mediaId!==undefined)throw Error('无效消息');
 const asset=prepareReplyFile(input.name,Buffer.from(await file.arrayBuffer()));
 return {input,asset};
}
// Track the async handler as well as the HTTP response. A disconnected browser
// does not cancel work already in progress (e.g. scrypt or backup import).
function createRequestTracker(now=Date.now){
 let active=0,lastActivity=0;
 function begin(res){
  active++;lastActivity=now();
  let settled=false,responded=!!(res.writableFinished||res.destroyed),released=false;
  const release=()=>{if(settled&&responded&&!released){released=true;active--;lastActivity=now();}};
  const responseDone=()=>{responded=true;res.removeListener('finish',responseDone);res.removeListener('close',responseDone);release();};
  if(!responded){res.once('finish',responseDone);res.once('close',responseDone);}
  return ()=>{settled=true;if(res.writableFinished||res.destroyed)responseDone();else release();};
 }
 return {begin,active:()=>active,idle:(manual=false)=>active===0&&(manual||now()-lastActivity>=1500)};
}
// Some reverse proxies cache JS and CSS separately even when HTML is fresh.
// Give each build its own paths, including when a CDN ignores query strings.
function loadWebAssets(version){
  const assets=new Map(),hash=crypto.createHash('sha256').update(version);
  let html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
  hash.update(html);
  for(const name of ['ui.js','ui.css','sales-templates.js']){
    const data=fs.readFileSync(path.join(__dirname,name));
    hash.update(name).update(data);
    assets.set('/'+name,data);
  }
  const prefix='/assets/'+hash.digest('hex').slice(0,20);
  for(const [route,data] of [...assets]){
    // Keep the original URLs for pages still open during an update.
    assets.set(prefix+route,data);
    html=html.replaceAll('"'+route+'"','"'+prefix+route+'"');
  }
  assets.set('/',html);
  return assets;
}
function createServer({dataDir,port=8765,version='dev',getUpdate=()=>({state:'development'}),requestUpdate=async()=>{},retryUpdate=async()=>({ok:false,error:'请先升级基础程序'}),applyUpdate=()=>({ok:false,error:'当前基础版本不支持手动安装'}),vault,nativeLoader,transportFactory,bindHost='127.0.0.1',updateTarget='lite',readReleaseRows}) {
  if(bindHost!=='127.0.0.1')throw Error('仅允许本机反向代理');
  const webAssets=loadWebAssets(version);
  fs.mkdirSync(dataDir,{recursive:true,mode:0o700});
  const cloudGuard=createCloudGuard({ledger:createCloudUsage(path.join(dataDir,'cloud-usage.json'))});
  const file = path.join(dataDir,'settings.json');
  const stored=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{password:null,rules:[]};
  const originalConfig=migrate(readConfig(stored,vault));
  let config=migrateSalesConfig(originalConfig);
  // Old launchers can still pass a preview default. Pin both update checks and
  // persisted settings to stable without changing the installed hot ABI.
  if(config.updateChannel!=='stable'||Object.hasOwn(config,'lan')||['desktop','silent'].some(k=>Object.hasOwn(config.notification||{},k)||Object.hasOwn(config.notification?.secondary||{},k))){
    config={...config,updateChannel:'stable'};delete config.lan;
    for(const n of [config.notification,config.notification?.secondary])if(n){delete n.desktop;delete n.silent;}
  }
  if(config.intentRecognition?.enabled&&!config.intentRecognition.priority)config={...config,intentRecognition:{...config.intentRecognition,priority:'ai'}};
  if (!Array.isArray(config.rules)) throw Error('配置损坏');
  const loginGuard=createLoginGuard();
  const autoUpdate=()=>updateTarget==='lite'&&config.autoUpdate!==false;
  let settingUp = false;
  async function verifyPassword(req,res,password,limitedMessage,user){
    const end=loginGuard.begin(req.socket.remoteAddress||'unknown');if(!end){res.setHeader('Retry-After','60');json(res,429,{error:limitedMessage});return false;}
    const original=user?.password||config.password;let valid=false;
    try{const hash=await hashPassword(password,original.salt);valid=!!user&&access.byId(user.id)?.password===original&&access.byId(user.id)?.username===user.username&&access.byId(user.id)?.role===user.role&&crypto.timingSafeEqual(Buffer.from(hash,'hex'),Buffer.from(original.hash,'hex'));}finally{end(valid);}
    if(!valid)json(res,401,{error:'用户名或密码错误'});return valid;
  }
  const save = next => {writeAtomic(file,writeConfig(next,vault));config=next;};
  // Legacy enabled configs get a fresh watermark: never backfill old chats.
  const migratedTranslation=migrateTranslationConfig(config.translation);
  if(migratedTranslation!==config.translation)save({...config,translation:migratedTranslation});
  if(fs.existsSync(file)&&(config!==originalConfig||vault&&stored.format!=='automsg-os-encrypted-v1'))save(config);
  const access=createAccess(path.join(dataDir,'user-access.sqlite'),()=>config,save,hashPassword);
  const hasSession=access.active;
  const events=createEvents(sid=>!!access.session(sid));
  const notificationLinks=createNotificationLinks({
    targetFile:path.join(dataDir,'notification-links.sqlite'),
    getConfig:()=>config,
    getTargetKey:create=>{
      // Keep the encrypted conversation locator valid across restarts and
      // password changes. This key is not a login credential.
      if(!config.notificationTargetKey&&create)save({...config,notificationTargetKey:crypto.randomBytes(32).toString('hex')});
      return /^[a-f0-9]{64}$/.test(config.notificationTargetKey||'')?Buffer.from(config.notificationTargetKey,'hex'):null;
    },
    getOrigin:()=>config.webOrigin||(server.listening?'http://localhost:'+server.address().port:''),
    activeAccount:id=>{const a=accounts.find(id);return !!a&&!a.archived;}
  });
  const accounts=createAccounts({dataDir,getConfig:()=>config,save,nativeLoader,transportFactory,vault,cloudGuard,issueNotificationLink:notificationLinks.issue,onChange:events.emit});
  const liveNotificationTarget=row=>{const a=row&&accounts.find(row.account);return !!a&&!a.archived&&!!accounts.service(row.account).contactRow(row.phone);};
  const manualRecovery=createManualRecovery(dataDir);
  const requests=createRequestTracker();let portableBusy=false,draining=false,replyUploads=0;const bootId=crypto.randomUUID();
  const handle=async (req,res) => {
    const isStream=req.method==='GET'&&/^\/api\/events(?:\?|$)/.test(req.url||'');
    const isHealth=req.method==='GET'&&/^\/api\/(auth|status)(?:\?|$)/.test(req.url||'');
    if(draining)res.setHeader('Connection','close');
    if(draining&&!isHealth){res.setHeader('Retry-After','2');res.setHeader('Cache-Control','no-store');return json(res,503,{error:'正在安装更新，请稍后重试'});}
    let fileSlot=false;
    const done=!isStream&&!(draining&&isHealth)?requests.begin(res):()=>{};
    try {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-src blob:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
      const onHost=loopback(req.socket.localAddress)&&loopback(req.socket.remoteAddress);
      const local=onHost&&!['forwarded','x-forwarded-for','x-forwarded-host','x-forwarded-proto','x-real-ip'].some(h=>req.headers[h]!==undefined);
      const proxy=onHost&&req.headers['x-forwarded-proto']==='https'?domainOrigin(req.headers.host):'';
      const actualPort = req.socket.localPort;
      const host = req.headers.host || '';
      const validHosts=['localhost','127.0.0.1'].map(x=>x+':'+actualPort);
      // Pin an origin after a successful administrator login, never from a GET.
      if(proxy?config.webOrigin&&proxy!==config.webOrigin:!validHosts.includes(host))return json(res,403,{error:'无效访问地址'});
      const origin=proxy||'http://'+host;
      const url = new URL(req.url,origin);
      if(url.origin!==origin)return json(res,403,{error:'无效请求'});
      const route=url.pathname,method=req.method;
      if(method==='POST'&&req.headers.origin!==origin)return json(res,403,{error:'无效请求来源'});
      const sid=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('automsg='))?.slice(8);
      const user=access.session(sid),authed=!!user,admin=user?.role==='admin';
      const deny=()=>json(res,403,{error:'没有访问权限'});
      const currentAdmin=()=>access.session(sid)?.role==='admin';
      if(method==='GET'&&route==='/logo.png'){res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-cache'});return res.end(require('./brand.cjs'));}
      if(method==='GET'&&webAssets.has(route)){
        const type=route==='/'?'text/html':route.endsWith('.js')?'text/javascript':'text/css';
        res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});
        return res.end(webAssets.get(route));
      }
      if(method==='GET' && route==='/api/auth') return json(res,200,{configured:!!config.password,authenticated:authed,canSetup:local,version,bootId,...(authed?{user:access.describe(user)}:{}),...(admin?{update:getUpdate(),canMigrate:local}:{})});
      if(method==='POST' && route==='/api/setup') {
        if(config.password || settingUp || !local) return json(res,403,{error:'请在本机首次设置密码'});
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
        const {username='admin',password}=await body(req);
        if(typeof password!=='string'||password.length>1024)return json(res,400,{error:'请输入密码'});
        const accountUser=access.byName(username);
        if(!await verifyPassword(req,res,password,'登录尝试过多，请稍后重试',accountUser))return;
        if(proxy&&config.webOrigin&&proxy!==config.webOrigin)return deny();
        if(proxy&&!config.webOrigin&&accountUser.role==='admin')save({...config,webOrigin:proxy});
        const token=access.login(accountUser,sid);
        res.setHeader('Set-Cookie','automsg='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+access.days()*86400+(proxy?'; Secure':''));
        return json(res,200,{ok:true});
      }
      if(!authed)return json(res,401,{error:'请先登录'});
      if(method==='POST'&&['/api/notification-login','/api/notification-target'].includes(route)){
        const {token,target}=await body(req),link=route==='/api/notification-login';
        if(!access.session(sid))return deny();
        const short=link&&shortLocator(token);
        if(link&&(!validNotificationToken(token)||short&&target!==undefined||!short&&typeof target!=='string'))return deny();
        const row=notificationLinks.resolve(short||target);
        if(!liveNotificationTarget(row))return json(res,404,{error:'客户对话或账号已不可用'});
        let assigned=false;
        if(!admin&&!access.allowed(user.id,row.account,row.phone)){
          const issued=link?notificationLinks.issuedAt(token,origin,local,row):null;
          if(issued===null||!access.assign(user.id,row.account,row.phone,true,true))return json(res,403,{error:'权限已分配，请管理员重新分配'});
          assigned=true;events.permissions(user.id,sid);events.emit(row.account);
        }
        return json(res,200,{ok:true,account:row.account,phone:row.phone,...(assigned?{assigned:true,user:access.describe(user)}:{})});
      }
      if(method==='POST'&&route==='/api/password'){
        const input=await body(req);
        if(!input||Object.keys(input).some(k=>k!=='current'&&k!=='password'))return json(res,400,{error:'仅支持修改自己的密码'});
        const {current,password}=input;
        if(typeof current!=='string'||!current||current.length>1024||typeof password!=='string'||!password.trim()||password.length>1024)return json(res,400,{error:'请输入当前和新密码'});
        if(password===current)return json(res,400,{error:'新密码不能与当前密码相同'});
        if(!access.session(sid))return deny();
        if(!await verifyPassword(req,res,current,'尝试过多，请稍后重试',user))return;
        if(!await access.changePassword(sid,user,password))return deny();
        events.revoke();
        res.setHeader('Set-Cookie','automsg=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
        return json(res,200,{ok:true});
      }
      if(method==='POST'&&route==='/api/logout'){
        access.logout(sid);events.revoke();
        res.setHeader('Set-Cookie','automsg=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
        return json(res,200,{ok:true});
      }
      const accountId=url.searchParams.get('account')||'';
      const account=accountId?accounts.find(accountId):null;
      const endpoint=route.startsWith('/api/')?route.slice(5):'';
      const scopedPhones=admin?null:id=>access.phones(user.id,id);
      const allowed=admin?null:scopedPhones(accountId);
      const canSee=phone=>admin||access.allowed(user.id,accountId,phone);
      let checkedInput,replyFile;
      if(method==='POST'&&endpoint==='reply'&&/^multipart\/form-data\s*;/i.test(req.headers['content-type']||'')){
        if(!account||!admin&&(account.archived||!allowed.length))return deny();
        if(Number(req.headers['content-length'])>replyUploadLimit)return json(res,413,{error:'单个附件不能超过 16 MB',rejected:true});
        if(replyUploads>=3)return json(res,429,{error:'同时发送的附件过多，请稍后重试',rejected:true});
        fileSlot=true;replyUploads++;
        try{const upload=await readReplyUpload(req);checkedInput=upload.input;replyFile=upload.asset;}
        catch{return json(res,400,{error:'文件无效，请检查格式、文件名和大小。图片上限 5 MB，其他附件上限 16 MB。',rejected:true});}
      }
      if(!admin){
        if(accountId&&(!account||account.archived||!allowed.length))return deny();
        if(method==='GET'&&customerReads.has(endpoint)){
          if(!account||!canSee(url.searchParams.get('phone')))return deny();
        }else if(method==='GET'&&endpoint==='attachment'){
          if(!account||!canSee(accounts.service(accountId).attachmentOwner(url.searchParams.get('id')||'')))return deny();
        }else if(method==='POST'&&customerWrites.has(endpoint)){
          checkedInput??=await body(req);
          if(!account||!access.session(sid)||!canSee(checkedInput?.phone))return deny();
        }else if(method!=='GET'||!operatorReads.has(endpoint))return deny();
      }
      if(route==='/api/customer-assignment'){
        if(!admin)return deny();
        const input=method==='POST'?await body(req):null;
        if(!currentAdmin())return deny();
        const phone=method==='GET'?url.searchParams.get('phone'):input?.phone;
        if(typeof phone!=='string'||!phone||!accountId||!liveNotificationTarget({account:accountId,phone}))return json(res,404,{error:'客户不存在或账号已停用'});
        if(method==='GET')return json(res,200,{operators:access.operators(),ids:access.ownerIds(accountId,phone)});
        if(method!=='POST')return deny();
        let changed;
        try{changed=access.transfer(accountId,phone,input.id,input.expected,input.unassign===true);}
        catch(e){return json(res,400,{error:/^[一-龥]/.test(e.message)?e.message:'分配失败，请重试'});}
        if(!changed)return json(res,409,{error:'客户分配已变更，请重新打开分配窗口'});
        for(const uid of changed)events.permissions(uid);
        events.emit(accountId);
        return json(res,200,{ok:true});
      }
      if(admin&&['/api/users','/api/assignments','/api/session-days','/api/web-origin'].includes(route)){
        const state=()=>route==='/api/web-origin'?{origin:config.webOrigin||'',detected:proxy}:access.list();
        if(method==='GET')return json(res,200,state());
        if(method!=='POST')return deny();
        const input=await body(req);
        if(!currentAdmin())return deny();
        try{
          if(route==='/api/users')await access.edit(user,input,currentAdmin);
          if(route==='/api/session-days')access.setDays(input.days);
          if(route==='/api/assignments'){
            if(input.enabled&&!liveNotificationTarget(input))throw Error('客户不存在或账号已停用');
            access.assign(input.id,input.account,input.phone,input.enabled);
            events.permissions(input.id);events.emit(input.account);
          }
          if(route==='/api/web-origin'){
            const value=input.origin;
            if(typeof value!=='string')throw Error('域名无效');
            if(value&&(!value.startsWith('https://')||domainOrigin(value.slice(8))!==value))throw Error('请输入 HTTPS 域名，可包含端口');
            save({...config,webOrigin:value||''});
          }
          events.revoke();
          if(!currentAdmin())return json(res,200,{reauth:true});
          return json(res,200,state());
        }catch(e){return json(res,400,{error:/^[一-龥]/.test(e.message)?e.message:'用户或访问设置无效'});}
      }
      if(route==='/api/vps-migration'){
        // Export never returns the archive over HTTP. Keep full configuration
        // backups on the administrator's machine, outside the served paths.
        if(!admin||!local)return deny();
        if(method==='GET')return json(res,200,migration.totals(dataDir,config));
        if(method!=='POST')return deny();
        const {current,password,includeSessions=false}=await body(req);
        if(typeof includeSessions!=='boolean'||typeof current!=='string'||current.length>1024||typeof password!=='string'||password===current||password.trim().length<12||Buffer.byteLength(password)>1024)return json(res,400,{error:'请单独设置至少 12 个字符的迁移密码'});
        if(!await verifyPassword(req,res,current,'尝试过多，请稍后重试',user))return;
        if(!currentAdmin())return deny();
        if(portableBusy||!accounts.idle())return json(res,409,{error:'账号或备份正在处理任务，请稍后重试'});
        if(includeSessions&&(!vault?.available()||!accounts.nativeStopped()))return json(res,409,{error:'请先在本机停止所有扫码账号的连接，保留登录后再迁移'});
        const original=config;
        portableBusy=true;
        try{return json(res,200,await migration.exportMigration(dataDir,original,password,()=>config===original&&currentAdmin()&&(!includeSessions||accounts.nativeStopped()),includeSessions?vault:null));}
        catch(e){return json(res,400,{error:e.code==='ENOSPC'?'本机磁盘空间不足':/^[一-龥]/.test(e.message)?e.message:'无法生成迁移包，请检查本机磁盘空间和目录权限'});}
        finally{portableBusy=false;}
      }
      if(accountId&&!account)return json(res,404,{error:'账号不存在'});
      const currentRules=account?.rules||config.rules,presentation=accountId?account?.presentation||null:config.presentation||null;
      const service=()=>accounts.service(accountId),ok=value=>json(res,200,value),q=key=>url.searchParams.get(key);
      const accountSettings=()=>({phone:account?.phone||'',enabled:!!account?.enabled,configured:account?.kind==='native',replyDelay:publicDelay(account?.replyDelay),label:account?.label||'',kind:account&&account.kind!=='native'?'history':'native',archived:!!account?.archived,nativeAvailable:!!nativeLoader,networkAvailable:!!transportFactory,...publicProxy(account?.networkProxy),proxyProfile:account?.proxyProfile||''});
      if(['intent-propose','intent-learning','intent-replay'].includes(endpoint))try{
        if(method==='POST'&&endpoint==='intent-propose'){
          const item=checkedInput??await body(req);
          if(!account||!access.session(sid)||!canSee(item?.phone))return deny();
          return ok(await service().learning.save([{id:item.id,phone:item.phone,revision:'',label:item.label}],{operator:true,allowed:()=>!!access.session(sid)&&canSee(item.phone)}));
        }
        if(endpoint==='intent-learning'||endpoint==='intent-replay'){
          if(!currentAdmin())return deny();
          if(!account)return json(res,400,{error:'请先选择账号'});
          if(method==='GET'&&endpoint==='intent-learning'){
            if(q('id'))return ok(service().learning.detail(q('id'),q('phone')));
            return ok(service().learning.list({view:q('view')||'queue',page:q('page')||1,lang:q('lang')||'',keyword:q('keyword')||''}));
          }
          if(method!=='POST')return deny();
          const input=await body(req);
          if(!currentAdmin()||accounts.find(accountId)!==account)return deny();
          if(endpoint==='intent-replay')return ok(service().learning.replay(input?.source));
          return ok(await service().learning.save(input.items,{allowed:currentAdmin}));
        }
        return deny();
      }catch(e){return json(res,400,{error:/^[一-龥]/.test(e.message)?e.message:'无法处理意向标注，请刷新后核对'});}
      if(route.startsWith('/api/')){
        if(method==='GET'){
          if(endpoint==='overview-view')return ok({summary:accounts.overview(scopedPhones),stats:account?service().stats(allowed):{},intentDistribution:account?service().intentDistribution(q('intentPeriod')||'all',allowed):null,dashboard:account?{trend:service().dashboardTrend(allowed),unread:service().unreadCount(allowed).messages,...service().pendingSummary(allowed)}:null});
          if(!admin&&endpoint==='account-view')return ok({rules:[],media:account?service().media.list():[],quick:account?service().utilities.quick():[]});
          if(endpoint==='account-view')return ok({rules:currentRules,rulesVersion:ruleVersion(currentRules),whatsapp:accountSettings(),media:account?service().media.list():[],quick:account?service().utilities.quick():[],proxies:accounts.proxyList(),backups:account?service().backups.list():[]});
          const contacts=(lookahead=false)=>service().search(q('q'),q('stage')||'',q('level')||'',q('page')||1,q('unread')==='1',q('category')||'',lookahead,q('pending')==='1',q('sort')||'',q('scope')||'',allowed);
          if(endpoint==='inbox-view'){
            if(!account)return ok({contacts:[],categories:[],selectedContact:null,counts:[],messages:[],hasMore:false,recentHasMore:false,unread:{messages:0,customers:0}});
            const candidates=contacts(true),rows=candidates.slice(0,50),selected=q('selected'),recent=selected?[]:service().recentPreviews(q('recentPage')||1,allowed);
            const pinned=selected&&canSee(selected)&&!rows.some(row=>row.phone===selected)?service().contactRow(selected):null;
            return ok({contacts:rows,hasMore:candidates.length>50,categories:service().categories(allowed),selectedContact:pinned,counts:service().inboxCounts(allowed),messages:recent.slice(0,30),recentHasMore:recent.length>30,unread:service().unreadCount(allowed)});
          }
          const reads={backups:()=>({items:service().backups.list()}),stats:()=>service().stats(),customers:()=>({contacts:contacts()}),unread:()=>service().unreadCount(allowed),quick:()=>({items:service().utilities.quick()}),'log-settings':()=>({days:service().utilities.retention()}),diagnostics:()=>({rows:service().diagnostics(),tasks:service().utilities.tasks(),notificationFailures:service().notificationFailures(),corrections:service().utilities.corrections()}),'export-customers':()=>({customers:service().exportCustomers(),limit:10000}),media:()=>({items:service().media.list()}),inbox:()=>service().summary()};
          const empty={backups:{items:[]},stats:{},customers:{contacts:[]},unread:{messages:0,customers:0},quick:{items:[]},'log-settings':{days:7},diagnostics:{rows:[],tasks:[]},'export-customers':{customers:[],limit:10000},media:{items:[]},inbox:{contacts:[],messages:[],counts:[]}};
          if(Object.hasOwn(reads,endpoint))return ok(account?reads[endpoint]():empty[endpoint]);
        }
        if(method==='POST'){
          const writes={
            read:({phone,ids})=>({changed:service().markRead(phone,ids,true)}),
            'customer-category':({phone,intent,manual})=>service().classifyCustomer(phone,intent,manual),
            profile:({phone,...profile})=>{service().profile(phone,profile);events.emit(accountId);},
            quick:({items})=>{service().utilities.setQuick(items);},
            'log-settings':({days})=>{service().utilities.setRetention(days);},
            'log-clear':()=>({deleted:service().utilities.clean(true)}),
            'backup-delete':({id})=>{service().backups.remove(id);},
            'backup-restore':({id})=>accounts.restore(accountId,id),backup:()=>accounts.backup(accountId)
          };
          if(Object.hasOwn(writes,endpoint)){
            if(!account)return json(res,400,{error:['backup','backup-delete','backup-restore'].includes(endpoint)?'请选择账号':'请先选择账号'});
            const input=['backup','log-clear'].includes(endpoint)?undefined:checkedInput??await body(req);
            return ok(writes[endpoint](input)??{ok:true});
          }
        }
      }
      if(method==='GET'&&route==='/api/events')return events.subscribe(req,res,sid,accountId,admin&&url.searchParams.get('overview')==='1',user.id);
      if(method==='GET'&&route==='/api/update-settings')return ok({channel:'stable',secureStorage:!!vault?.available(),proxy:config.updateProxy||'',automatic:autoUpdate()});
      if(method==='POST'&&route==='/api/update-settings'){
        const {channel,proxy,automatic}=await body(req);
        if(automatic!==undefined&&typeof automatic!=='boolean')return json(res,400,{error:'无效自动更新设置'});
        if(channel!==undefined&&channel!=='stable')return json(res,400,{error:'仅支持正式版'});
        const updateProxy=proxy===undefined?config.updateProxy||'':proxyURL(proxy);
        save({...config,updateChannel:'stable',updateProxy,...(automatic===undefined?{}:{autoUpdate:automatic})});return ok({ok:true});
      }
      if(method==='POST'&&route==='/api/update-retry'){
        if(!admin)return deny();
        const {version:v}=await body(req);
        const result=await retryUpdate(v);
        return json(res,result.ok?200:409,result);
      }
      if(method==='POST'&&route==='/api/update-apply'){const {version:requested}=await body(req);const result=applyUpdate(requested);return json(res,result.ok?200:409,result);}
      if(method==='POST'&&route==='/api/update-check'){const channel='stable';void Promise.resolve().then(requestUpdate).catch(()=>{});const result=await checkRelease(version,channel,process.platform,globalThis.fetch,process.arch,updateTarget,readReleaseRows);return ok(result);}
      if(method==='GET' && route==='/api/status') return ok({version,addresses:['http://127.0.0.1:'+server.address().port],update:getUpdate(),whatsapp:accounts.list().some(a=>a.configured&&!a.archived)?'configured':'not_connected'});
      if(method==='GET'&&route==='/api/system-diagnostics'){
        const memory=process.memoryUsage(),cpu=process.cpuUsage();let freeDiskBytes=null;
        try{const stat=fs.statfsSync(dataDir);const bytes=stat.bavail*stat.bsize;if(Number.isSafeInteger(bytes)&&bytes>=0)freeDiskBytes=bytes;}catch{}
        return ok({version,platform:process.platform,arch:process.arch,node:process.versions.node,port:actualPort,secureStorage:!!vault?.available(),nativeAvailable:!!nativeLoader,accountCount:accounts.list().length,update:getUpdate(),channel:'stable',proxyConfigured:!!config.updateProxy,checkedAt:Date.now(),runtime:{uptimeSeconds:Math.floor(process.uptime()),rssBytes:memory.rss,heapUsedBytes:memory.heapUsed,heapTotalBytes:memory.heapTotal,externalBytes:memory.external,cpuSeconds:Math.round((cpu.user+cpu.system)/1e4)/100,freeDiskBytes,draining},reception:accounts.runtimeHealth(),cloud:{speech:cloudGuard.summary('speech',config.speech),translation:cloudGuard.summary('translation',config.translation),intent:cloudGuard.summary('intent',config.intentRecognition)}});
      }
      if(method==='GET'&&route==='/api/overview')return ok(accounts.overview());
      if(method==='GET'&&route==='/api/accounts')return ok({accounts:admin?accounts.list():accounts.list().filter(a=>!a.archived&&scopedPhones(a.phone).length).map(({phone,label,kind})=>({phone,label,kind}))});
      if(method==='GET'&&route==='/api/whatsapp')return ok(accountSettings());
      if(method==='POST'&&route==='/api/whatsapp'){
        const saved=accounts.put(await body(req),accountId);return ok({ok:true,account:saved});
      }
      if(method==='POST'&&route==='/api/account-delete'){
        if(!account)return json(res,400,{error:'请选择要删除的账号'});
        const {password,confirmation}=await body(req);
        if(confirmation!=='DELETE'||typeof password!=='string'||!password.length||password.length>1024)return json(res,400,{error:'请输入密码和删除确认'});
        if(!await verifyPassword(req,res,password,'尝试过多，请稍后重试',user))return;
        try{const result=accounts.deleteAccount(accountId);access.clearAccount(accountId);notificationLinks.clear();return ok(result);}catch(e){return json(res,409,{error:['账号不存在或编号无效','账号正在处理消息'].includes(e.message)?e.message:'删除失败，账号数据未确认清理，请检查本地配置或文件权限'});}
      }
      if(method==='POST'&&route==='/api/archive'){if(!account)return json(res,400,{error:'请选择账号'});const {archived}=await body(req);accounts.archive(accountId,archived);return ok({ok:true});}
      if(method==='POST'&&route==='/api/portable-export'){
        if(!account||portableBusy)return json(res,400,{error:'请选择账号或等待备份完成'});
        portableBusy=true;try{
         const {password}=await body(req);const bytes=await portable.seal(accounts.portableExport(accountId),password);
         res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="automsg-backup.amsg"','Content-Length':bytes.length});return res.end(bytes);
        }catch{return json(res,400,{error:'导出失败，请检查密码、数据量和账号状态'});}finally{portableBusy=false;}
      }
      if(method==='POST'&&['/api/portable-import','/api/portable-import-new'].includes(route)){
        const createNew=route==='/api/portable-import-new';
        if((createNew?!!accountId:!account?.archived)||portableBusy)return json(res,400,{error:'请选择空白归档账号或等待备份完成'});
        portableBusy=true;try{
         const bytes=await rawBody(req,portable.MAX+2048,/^application\/octet-stream$/i);
         const n=bytes.readUInt16BE(0);if(n<8||n>1024||bytes.length<=2+n)throw Error('无效数据');
         const password=bytes.subarray(2,2+n).toString('utf8'),value=await portable.open(bytes.subarray(2+n),password);
         return ok(createNew?accounts.portableNewNative(value):accounts.portableImport(accountId,value));
        }catch{return json(res,400,{error:'导入失败，请检查密码、备份文件、账号类型及目标状态'});}finally{portableBusy=false;}
      }
      const publicRecognition=()=>({speech:publicSpeech(config.speech),vision:publicVision(config.vision)});
      if(method==='GET'&&route==='/api/recognition')return ok(publicRecognition());
      if(method==='POST'&&route==='/api/recognition'){
        const input=await body(req);
        if(!input||typeof input!=='object'||Array.isArray(input)||!Object.keys(input).length||Object.keys(input).some(key=>!['speech','vision'].includes(key)))return json(res,400,{error:'识别配置无效'});
        const next={...config};
        // Validate both changed sections before committing either.
        for(const [kind,validate] of [['speech',validateSpeech],['vision',validateVision]]){
          if(!Object.hasOwn(input,kind))continue;
          if(!input[kind]||typeof input[kind]!=='object'||Array.isArray(input[kind]))return json(res,400,{error:'识别配置无效'});
          try{next[kind]=validate(input[kind],config[kind]||{});}catch(e){
            const message=String(e.message||'');
            return json(res,400,{error:(kind==='speech'?'语音：':'视觉：')+(/^(?:请填写完整|启用前请填写|模型或密钥无效|语音识别配置无效|图片识别配置无效)/u.test(message)?message:'请检查接口地址、模型及密钥')});
          }
        }
        save(next);return ok(publicRecognition());
      }
      if(method==='GET'&&route==='/api/intent-recognition')return ok(publicIntent(config.intentRecognition));
      if(method==='POST'&&route==='/api/intent-recognition'){
        try{const next=validateIntent(await body(req),config.intentRecognition||{});save({...config,intentRecognition:next});return ok(publicIntent(next));}catch{return json(res,400,{error:'请检查意向识别配置及密钥'});}
      }
      if(method==='POST'&&route==='/api/intent-recognition-test'){
        try{const settings=validateIntent({...await body(req),enabled:true},config.intentRecognition||{});return ok(await testIntent(settings,globalThis.fetch,{cloudGuard}));}catch{return json(res,400,{error:'意向识别接口测试失败，请检查硅基流动密钥及网络'});}
      }
      if(method==='GET'&&route==='/api/vision')return ok(publicVision(config.vision));
      if(method==='POST'&&route==='/api/vision-test'){
        const input=await body(req),kind=input.testKind??'image';
        if(!['image','video'].includes(kind))return json(res,400,{error:'识别测试类型无效'});
        const settings=validateVision({...input,enabled:true},config.vision||{});
        try{return ok(await testVision(settings,globalThis.fetch,kind));}catch{return json(res,400,{error:kind==='video'?'视频识别测试失败，请确认模型支持 video_url 与 MP4，并核对接口、密钥及网络':'图片识别接口测试失败，请核对地址、视觉模型、密钥及网络'});}
      }
      if(method==='POST'&&route==='/api/vision'){
        const next=validateVision(await body(req),config.vision||{});save({...config,vision:next});return ok(publicVision(next));
      }
      if(method==='GET'&&route==='/api/cloud-health'){
        const speech=cloudGuard.summary('speech',config.speech),translation=cloudGuard.summary('translation',config.translation),intent=cloudGuard.summary('intent',config.intentRecognition);
        // Public reference allocations only: local usage does not include other apps or provider billing/reset boundaries.
        if(config.speech?.model==='@cf/openai/whisper-large-v3-turbo'&&/^https:\/\/api\.cloudflare\.com\//i.test(config.speech?.url||''))speech.reference={period:'day',field:'audioMs',limit:Math.floor(10000/46.63*60000),label:'Cloudflare 免费参考（日共享 10,000 Neurons）',estimated:true};
        translation.reference={period:'month',field:'characters',limit:2000000,label:'Azure F0 免费参考（月 200 万字符）',estimated:true};
        intent.reference={period:'day',field:'requests',limit:intent.budget.limit,label:'本地每日请求预算（非硅基流动额度）',estimated:true};
        return ok({speech,translation,intent});
      }
      if(method==='GET'&&route==='/api/translation')return ok(publicTranslation(config.translation));
      if(method==='POST'&&route==='/api/translation'){
        try{
          const previous=config.translation||{},next=activateTranslation(await body(req),previous);
          save({...config,translation:next});accounts.refreshTranslations();return ok(publicTranslation(next));
        }catch{return json(res,400,{error:'请检查 Azure Translator 密钥及区域'});}
      }
      if(method==='POST'&&route==='/api/translation-test'){
        try{const next=validateTranslation({...await body(req),enabled:true},config.translation||{});return ok(await cloudGuard.run('translation',next,()=>testTranslation(next,globalThis.fetch,{recordUsage:delta=>cloudGuard.reserveRequests('translation',next,delta)}),{probe:true}));}catch(e){return json(res,400,{error:e?.budget?e.message:'翻译测试失败，请核对 Azure Translator 密钥、区域及网络'});}
      }
      if(method==='GET'&&route==='/api/speech')return ok(publicSpeech(config.speech));
      if(method==='POST'&&route==='/api/speech-test'){
        const input=await body(req);const settings=validateSpeech({...input,enabled:true},config.speech||{});
        try{return ok(await cloudGuard.run('speech',settings,()=>testSpeech(settings,globalThis.fetch,{recordUsage:delta=>cloudGuard.reserveRequests('speech',settings,delta)}),{probe:true}));}catch(e){return json(res,400,{error:e?.budget?e.message:'识别接口测试失败，请核对地址、模型、密钥及网络连接'});}
      }
      if(method==='POST'&&route==='/api/translation-message'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        const {phone,id}=checkedInput??await body(req);
        if(typeof phone!=='string'||!phone||phone.length>256||typeof id!=='string'||!id||id.length>256)return json(res,400,{error:'无效消息'});
        try{return ok(await service().translateMessage(phone,id));}
        catch(e){return json(res,400,{error:['服务正在关闭或更新','请先启用消息翻译','该消息没有可翻译的文字','翻译处理中，请稍后重试','该消息不能重新翻译','重新翻译失败，请检查翻译服务'].includes(e.message)?e.message:'翻译失败'});}
      }
      if(method==='POST'&&route==='/api/translation-retry'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        const {phone,id}=checkedInput??await body(req);
        if(typeof phone!=='string'||!phone||phone.length>256||typeof id!=='string'||!id||id.length>256)return json(res,400,{error:'无效消息'});
        try{return ok(await service().retryTranslation(phone,id));}
        catch(e){return json(res,400,{error:['服务正在关闭或更新','请先启用消息翻译','仅支持重新翻译启用后的新消息','翻译处理中，请稍后重试','该消息不能重新翻译','重新翻译失败，请检查翻译服务'].includes(e.message)?e.message:'重新翻译失败'});}
      }
      if(method==='POST'&&route==='/api/speech-retranscribe'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        const {phone,id,language=''}=checkedInput??await body(req);
        if(typeof phone!=='string'||!phone||phone.length>256||typeof id!=='string'||!id||id.length>256||typeof language!=='string'||!/^$|^(auto|bn|ne|gu|en|hi|ur|ar|fr|es|pt)$/.test(language))return json(res,400,{error:'无效消息或语言'});
        try{return ok(await service().retranscribeVoice(phone,id,language));}
        catch(e){return json(res,400,{error:['服务正在关闭或更新','请先启用语音识别','该消息不能重新识别','消息处理中，请稍后重试','语音识别配置已变更','重新识别失败，请检查识别服务、语言设置或语音附件'].includes(e.message)?e.message:'重新识别失败'});}
      }
      if(method==='POST'&&route==='/api/speech-retry'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        const {phone,id,language=''}=checkedInput??await body(req);if(typeof phone!=='string'||typeof id!=='string'||!id||id.length>256||typeof language!=='string'||!/^$|^(auto|bn|ne|gu|en|hi|ur|ar|fr|es|pt)$/.test(language))return json(res,400,{error:'无效消息或语言'});
        try{return ok(await service().retryVoice(phone,id,language));}catch(e){return json(res,400,{error:['请先启用语音识别','该消息不能重新识别','消息处理中，请稍后重试','服务正在关闭或更新','重新识别失败，请检查识别服务或语音附件'].includes(e.message)?e.message:'重新识别失败'});}
      }
      if(method==='POST'&&route==='/api/speech'){
        const next=validateSpeech(await body(req),config.speech||{});save({...config,speech:next});return ok(publicSpeech(next));
      }
      if(method==='GET'&&route==='/api/account-alerts')return ok({items:accounts.accountAlertRows()});
      if(method==='GET'&&route==='/api/notification')return ok(publicNotificationSet(config.notification));
      if(method==='POST'&&route==='/api/notification-test'){
        const input=await body(req),notification=validateNotification({...input,enabled:true},input.destination==='secondary'?config.notification?.secondary:config.notification),clock=Date.now();try{await sendNotification(notification,input.accountTest===true?{test:true,event:'whatsapp.account.abnormal',id:crypto.randomUUID(),account:'test',accountName:'测试账号',accountKind:'native',state:'RECONNECTING',received:clock,since:clock-90000}:{test:true,account:'测试账号',name:'测试客户',phone:'000000',id:'test',body:'AutoMsg Webhook 通知测试',received:clock});return ok({ok:true});}catch(e){return json(res,400,{error:/^HTTP \d+$|^(飞书|钉钉)返回错误$/.test(e.message)?e.message:'通知测试失败，请检查 Webhook 与加签配置'});}
      }
      if(method==='POST'&&route==='/api/notification'){
        const input=await body(req),previous=config.notification||{};
        const notification=input.clearSecondary===true?validateNotificationSet({...previous,format:previous.format||'dingtalk',secondary:{clear:true,enabled:false,format:previous.secondary?.format||'dingtalk'}},previous):validateNotificationSet(input,previous);save({...config,notification});notificationLinks.clear();return ok({ok:true});
      }
      if(method==='GET'&&route==='/api/gateway-monitor')return ok(accounts.gatewayMonitor(accountId));
      if(method==='POST'&&route==='/api/gateway-action'){
        if(account?.kind!=='native')return json(res,400,{error:'请先保存扫码账号'});
        const {command}=await body(req);
        if(!['start','restart','stop','logout'].includes(command))return json(res,400,{error:'操作无效'});
        return ok(await accounts.gatewayAction(accountId,command));
      }
      if(method==='GET'&&route==='/api/gateway-qr'){
        if(account?.kind!=='native'||account.archived)return json(res,400,{error:'请先保存并启用扫码账号'});
        try{const bytes=await accounts.gatewayQR(accountId);res.writeHead(200,{'Content-Type':'image/png','Content-Length':bytes.length});return res.end(bytes);}catch{return json(res,404,{error:'二维码暂不可用'});}
      }
      if(method==='GET'&&route==='/api/proxies')return ok({items:accounts.proxyList()});
      if(method==='POST'&&route==='/api/proxy-add')return ok(accounts.proxyAdd(await body(req)));
      if(method==='POST'&&route==='/api/proxy-delete'){const {id}=await body(req);accounts.proxyDelete(id);return ok({ok:true});}
      if(method==='POST'&&route==='/api/proxy-check'){const {id}=await body(req);return ok(await accounts.proxyCheck(id));}
      if(method==='POST'&&route==='/api/network-check')return account?json(res,200,await accounts.networkCheck(accountId)):json(res,400,{error:'请先保存账号'});
      if(method==='POST'&&route==='/api/account-check')return account?json(res,200,await accounts.check(accountId)):json(res,400,{error:'请先选择账号'});
      if(route==='/api/reception-presentation'&&['GET','POST'].includes(method)){
        let value=presentation||{order:[],locales:{}};
        const stamp=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
        if(method==='POST'){
          const {version,settings}=await body(req);
          const latest=accountId?accounts.find(accountId):null;
          if(accountId&&!latest)return json(res,404,{error:'账号不存在'});
          const active=(accountId?latest.presentation:config.presentation)||{order:[],locales:{}};
          if(version!==stamp(active))return json(res,409,{error:'接待设置已更新，当前草稿未保存。'});
          value=validatePresentation(settings,accountId?latest.rules:config.rules);
          if(accountId)accounts.setPresentation(accountId,value);else save({...config,presentation:value});
        }
        const matcher=compileRules(currentRules),defaults={},clock=Date.now();
        for(const lang of languages){const {welcome,prompt,invalid}=menuCopy(matcher,clock,lang);defaults[lang]={...specialDefaults(lang),welcome,prompt,invalid};}
        const items=currentRules.filter(r=>!['welcome','fallback'].includes(r.mode)&&r.menu!==false).slice().sort((a,b)=>b.priority-a.priority).map(r=>({id:r.id,name:r.intent,enabled:r.enabled!==false,labels:Object.fromEntries(Object.entries(r.locales||{}).filter(([,v])=>v.label).map(([k,v])=>[k,v.label]))}));
        return ok({version:stamp(value),settings:value,defaults,items});
      }
      if(method==='POST'&&route==='/api/rule-audit'){const {rules}=await body(req);return ok(auditRules(rules??currentRules));}
      if(method==='POST'&&route==='/api/intent-preview'){const {rules,message}=await body(req);return ok(await previewIntent(rules??currentRules,message,config.intentRecognition,{cloudGuard,presentation,samples:account?service().learning.active:undefined}));}
      if(method==='POST'&&route==='/api/simulate'){
        const {rules,messages,advertisement,phone,compareAI}=await body(req);
        if(!currentAdmin())return deny();
        return ok(await simulateConversation(rules??currentRules,messages,config.intentRecognition,{advertisement:advertisement===true,phone:phone??'',compareAI:compareAI===true,presentation,cloudGuard,samples:account?service().learning.active:undefined}));
      }
      if(method==='GET'&&route==='/api/avatar'){
        if(!account)return json(res,404,{error:'头像不可用'});
        try{const result=await service().customerAvatar(q('phone')||'');res.writeHead(200,{'Content-Type':result.mime,'Content-Length':result.data.length,'Cache-Control':'private, no-store'});return res.end(result.data);}catch{return json(res,404,{error:'头像不可用'});}
      }
      if(method==='GET'&&route==='/api/attachment'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        try{
          const result=await service().downloadAttachment(url.searchParams.get('id')||'');
          const filename=encodeURIComponent(result.name.replace(/[\r\n]/g,'_')).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
          const {inlineTypes,mediaRange}=require('./chat-cache.cjs'),inline=q('inline')==='1'&&inlineTypes.has(result.mime);
          const headers={'Content-Type':result.mime,'Content-Disposition':(inline?'inline':'attachment')+"; filename*=UTF-8''"+filename,'Cache-Control':'private, no-cache','Accept-Ranges':'bytes'};
          const range=mediaRange(req.headers.range,result.data.length);
          if(range===false){res.writeHead(416,{'Content-Range':'bytes */'+result.data.length});return res.end();}
          if(range){const bytes=result.data.subarray(range.start,range.end+1);res.writeHead(206,{...headers,'Content-Range':'bytes '+range.start+'-'+range.end+'/'+result.data.length,'Content-Length':bytes.length});return res.end(bytes);}
          res.writeHead(200,{...headers,'Content-Length':result.data.length});return res.end(result.data);
        }catch{return json(res,404,{error:'附件无法下载，可能已过期或超过大小限制'});}
      }
      if(method==='POST'&&route==='/api/validate-rules'){const {rules}=await body(req);return ok({rules:validateRules(rules)});}
      if(method==='GET'&&route==='/api/conversation-original'){
        const data=account?service().conversationOriginal(q('phone')||''):null;
        if(!data)return json(res,404,{error:'客户不存在'});
        if(data.tooLarge)return json(res,413,{error:'对话过长，超出单次复制上限（1 万条或 2 MiB），未复制部分内容。'});
        return ok(data);
      }
      if(method==='GET'&&route==='/api/conversation'){
        const pending=url.searchParams.get('pending')||'';
        const ids=pending.length<=2111?pending.split(',').filter(Boolean):[];
        const timeline=url.searchParams.get('timeline')==='1'?{cursor:url.searchParams.get('cursor')||'',q:url.searchParams.get('q')||''}:null;
        const data=account?service().conversation(url.searchParams.get('phone')||'',url.searchParams.get('compact')==='1',ids,url.searchParams.get('limit')||200,timeline):null;
        if(data&&admin){
          const phone=url.searchParams.get('phone');
          data.assignees=access.owners(accountId,phone);
        }
        if(data)data.categoryOptions=[...new Set([...currentRules.filter(r=>!['welcome','fallback'].includes(r.mode)).map(r=>r.intent),...service().categories(allowed).map(r=>r.intent)].filter(Boolean))].slice(0,500);
        return json(res,data?200:404,data||{error:'客户不存在'});
      }
      if(method==='GET'&&route==='/api/media-file'){
        const asset=account?service().media.get(url.searchParams.get('id')||''):null;
        if(!asset)return json(res,404,{error:'素材不存在'});
        res.writeHead(200,{'Content-Type':asset.mime,'Content-Disposition':'attachment','Content-Length':asset.size});return res.end(Buffer.from(asset.data));
      }
      if(method==='POST'&&route==='/api/media-upload'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        const bytes=await rawBody(req,MAX,/^application\/octet-stream$/i);
        try{return ok(service().media.add(url.searchParams.get('name'),url.searchParams.get('mime'),bytes));}
        catch(e){return json(res,400,{error:['文件类型或大小不符','素材库容量不足'].includes(e.message)?e.message:'上传失败'});}
      }
      if(method==='POST'&&route==='/api/media-delete'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        const {id}=await body(req);
        if(accounts.find(accountId).rules.some(r=>mediaIds(r).includes(id)))return json(res,409,{error:'该素材仍被规则使用'});
        return ok({ok:service().media.remove(id)});
      }
      if(method==='POST'&&route==='/api/manual-reconcile'){
        const {ids}=await body(req);
        // Include stopped/archived accounts without opening reception workers.
        const files=config.accounts.map(a=>path.join(dataDir,a.legacy?'messages.sqlite':'messages-'+a.phone+'.sqlite'));
        return ok(manualRecovery.cancelMissing(files,ids));
      }
      if(method==='POST'&&route==='/api/notification-retry'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        const {id,destination}=await body(req);return ok(service().retryNotification(id,destination));
      }
      if(method==='POST'&&route==='/api/reply'){
        if(!account)return json(res,400,{error:'请先选择账号'});
        const input=checkedInput??await body(req),{phone,text,id,takeover}=input;
        // Sessions and assignments can change during a long file upload.
        const live=access.session(sid);
        if(!live||live.id!==user.id||live.role!==user.role||!canSee(phone))return deny();
        const mediaId=replyFile?replyFile.id:input.mediaId;
        if(!replyFile&&typeof mediaId==='string'&&mediaId.startsWith('local:'))return json(res,400,{error:'请重新选择文件',rejected:true});
        if(takeover!==undefined&&typeof takeover!=='boolean')return json(res,400,{error:'无效消息',rejected:true});
        if(manualRecovery.cancelled(id))return json(res,409,{error:'旧发送请求已取消，请重新发起',rejected:true});
        try{return ok(await service().manualReply(phone,text,id,mediaId,takeover===true,live.username,replyFile));}
        catch(e){const rejected=['无效消息','客户或账号不存在','请先人工接管','超过 24 小时服务窗口','已有消息正在发送','服务已关闭','素材不存在','客户已退订','账号已归档','扫码账号未连接','无效客户地址','无法保存聊天附件'].includes(e.message);return json(res,400,{error:rejected||e.message==='请求 ID 重复'?e.message:'发送失败',rejected});}
      }
      if(method==='POST'&&route==='/api/pause'){
        const {phone,paused}=checkedInput??await body(req);if(typeof phone!=='string'||typeof paused!=='boolean')return json(res,400,{error:'无效参数'});
        if(!account)return json(res,400,{error:'请先选择账号'});
        service().pause(phone,paused);return ok({ok:true});
      }
      if(method==='GET' && route==='/api/rules') return ok({rules:currentRules});
      if(method==='GET'&&route==='/api/rules-state'){
        const version=ruleVersion(currentRules);
        return ok({version,...(q('version')===version?{}:{rules:currentRules})});
      }
      if(method==='POST'&&route==='/api/rule-delete'){
        const {id,version}=await body(req);
        if(typeof id!=='string'||!id||id.length>512)return json(res,400,{error:'无效规则编号'});
        const latest=accountId?accounts.find(accountId)?.rules:config.rules;
        if(!latest)return json(res,404,{error:'账号不存在'});
        if(version!==undefined&&version!==ruleVersion(latest))return json(res,409,{error:'后台规则已更新。已保留当前编辑，请先核对后再读取后台版本。'});
        const next=latest.filter(r=>r.id!==id);
        if(next.length!==latest.length){if(accountId)accounts.setRules(accountId,next);else save({...config,rules:next});events.emit(accountId);}
        return ok({ok:true,deleted:next.length!==latest.length,version:ruleVersion(next)});
      }
      if(method==='POST' && route==='/api/rules') {
        const {rules,version}=await body(req);
        const latest=accountId?accounts.find(accountId)?.rules:config.rules;
        if(!latest)return json(res,404,{error:'账号不存在'});
        if(version!==undefined&&version!==ruleVersion(latest))return json(res,409,{error:'后台规则已更新。已保留当前编辑，请先核对后再读取后台版本。'});
        const validated=validateRules(rules);const available=new Set(account?service().media.list().map(m=>m.id):[]);if(validated.some(r=>mediaIds(r).some(id=>!available.has(id))))return json(res,400,{error:'规则引用了当前账号不存在的素材'});if(accountId)accounts.setRules(accountId,validated);else save({...config,rules:validated});
        events.emit(accountId);return ok({ok:true,rules:validated,version:ruleVersion(validated)});
      }
      if(method==='POST' && route==='/api/preview') {
        const {message}=await body(req);
        if(typeof message!=='string') return json(res,400,{error:'无效消息'});
        const {match,plan}=routeIntent(compileRules(currentRules,presentation),message,{first:true,account:'preview'})||{};
        return ok({match:match?{...match,reply:plan.reply}:null});
      }
      return json(res,404,{error:'接口不存在'});
    } catch(e) {
      if(!res.headersSent) json(res,400,{error:'请求失败，请检查输入或本地配置'});
      else res.end();
    } finally {if(fileSlot)replyUploads--;done();}
  };
  const server=http.createServer(handle);
  server.requestTimeout=30000;
  const cleanup=()=>{if(!draining&&requests.active()===0)accounts.cleanup();};
  const cleanupTimer=setInterval(cleanup,3600000);cleanupTimer.unref();
  const monitorTimer=setInterval(()=>{notificationLinks.sweep();void accounts.monitorTick().catch(()=>{});},30000);monitorTimer.unref();
  server.on('close',()=>{access.close();notificationLinks.close();clearInterval(cleanupTimer);clearInterval(monitorTimer);events.close();accounts.close();});
  function health(){validateRules(config.rules);const html=webAssets.get('/'),ui=webAssets.get('/ui.js').toString('utf8');new Function(ui);const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));for(const m of ui.matchAll(/\$\('([^']+)'\)/g))if(!ids.has(m[1]))throw Error('页面控件缺失');for(const a of config.accounts){validateRules(a.rules);accounts.service(a.phone).health();}return true;}
  return {server,health,overview:accounts.overview,stopEvents:()=>{events.close();},getChannel:()=>'stable',getProxy:()=>config.updateProxy||'',setDraining:value=>{draining=!!value;accounts.setDraining(draining);},canRestart:(manual=false)=>requests.idle(manual)&&accounts.idle(),autoUpdate,canAutoRestart:()=>autoUpdate()&&!hasSession()&&requests.idle()&&accounts.idle(),listen:()=>new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,bindHost,()=>{server.removeListener('error',reject);accounts.recover();resolve(server.address().port);});
  })};
}
module.exports={createServer,createRequestTracker,hashPassword};
