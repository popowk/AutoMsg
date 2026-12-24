'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {keyVault,claim,start,requireNode26}=require('../scripts/lite-host.cjs');
test('Lite vault authenticates ciphertext and rejects wrong keys',()=>{
 const vault=keyVault(crypto.randomBytes(32)),raw='credential-中文',bytes=vault.encrypt(raw);
 assert.equal(vault.decrypt(bytes),raw);assert.notDeepEqual(vault.encrypt(raw),bytes);
 assert.throws(()=>keyVault(crypto.randomBytes(32)).decrypt(bytes));
 bytes[bytes.length-1]^=1;assert.throws(()=>vault.decrypt(bytes));
});
test('Lite host never opens an existing profile and rejects concurrent access',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-lite-lock-'));
 try{
  fs.writeFileSync(path.join(root,'settings.json'),'{}');
  assert.throws(()=>claim(root),/独立空目录/);
  fs.unlinkSync(path.join(root,'settings.json'));
  const unlock=claim(root);
  try{assert.throws(()=>claim(root),/已锁定/);}finally{unlock();}
  claim(root)();
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('standalone Node host serves local UI and reopens isolated profile',async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-lite-')),root=path.join(temp,'data'),keyFile=path.join(temp,'key');
 let host;
 try{
  fs.writeFileSync(keyFile,crypto.randomBytes(32),{mode:0o600});
  host=await start({root,keyFile,port:0});
  assert.equal(host.service.server.address().address,'127.0.0.1');
  const status=await fetch(host.url+'/api/auth');
  assert.equal(status.ok,true);assert.equal((await status.json()).configured,false);
  const page=await fetch(host.url+'/');assert.equal(page.ok,true);assert.match(await page.text(),/AutoMsg/);
  const setup=await fetch(host.url+'/api/setup',{method:'POST',headers:{Origin:host.url,'Content-Type':'application/json'},body:JSON.stringify({password:'test-password'})});
  assert.equal(setup.ok,true);
  const stored=JSON.parse(fs.readFileSync(path.join(root,'settings.json'),'utf8'));
  assert.equal(stored.format,'automsg-os-encrypted-v1');assert.equal(stored.password,undefined);
  await assert.rejects(start({root,keyFile,port:0}),/已锁定/);
  await host.close();host=null;
  assert.equal(fs.existsSync(path.join(root,'.running')),false);
  host=await start({root,keyFile,port:0});assert.equal((await (await fetch(host.url+'/api/auth')).json()).configured,true);
 }finally{try{await host?.close();}finally{fs.rmSync(temp,{recursive:true,force:true});}}
});

test('standalone child accepts master key via stdin without a key file',async()=>{
 const {spawn}=require('node:child_process'),{once}=require('node:events');
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-lite-pipe-')),root=path.join(temp,'data');
 const child=spawn(process.execPath,[path.join(__dirname,'../scripts/lite-host.cjs'),'--data-dir',root,'--key-stdin','--port','0'],{stdio:['pipe','pipe','pipe']});
 const exited=once(child,'exit');let output='',timer;
 child.stdin.end(crypto.randomBytes(32));child.stderr.resume();
 try{
  const url=await new Promise((resolve,reject)=>{
   timer=setTimeout(()=>reject(Error('Lite startup timeout')),15000);
   child.once('error',reject);child.once('exit',code=>reject(Error('Lite exited '+code)));
   child.stdout.on('data',chunk=>{output+=chunk.toString();const match=/AutoMsg Lite: (http:\/\/127\.0\.0\.1:\d+)\r?\n/.exec(output);if(match)resolve(match[1]);});
  });
  const response=await fetch(url+'/api/auth',{signal:AbortSignal.timeout(5000)});assert.equal(response.ok,true);
  assert.deepEqual(fs.readdirSync(temp),['data']);
 }finally{
  clearTimeout(timer);
  // SIGTERM is graceful on Unix; Windows Node emulates termination and cannot validate this behavior.
  child.kill('SIGTERM');await exited;fs.rmSync(temp,{recursive:true,force:true});
 }
});

test('Lite hot update requires manual approval, activates and rolls back invalid runtime',async()=>{
 const {allowed,digest,createHot}=require('../src/hot-update.cjs');
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-lite-hot-')),root=path.join(temp,'data'),key=crypto.randomBytes(32);
 const trust={abi:'test-lite',target:'lite'},installed=require('../package.json').version;
 const parts=installed.split('.').map(Number),next=parts.slice(0,2).concat(parts[2]+1).join('.'),broken=parts.slice(0,2).concat(parts[2]+2).join('.');
 const src=path.join(__dirname,'../src');let offered=next,host,resolveRestart;
 const restarted=new Promise(r=>{resolveRestart=r;});
 function pack(v){return Buffer.from(JSON.stringify({format:2,...trust,version:v,channel:'preview',files:fs.readdirSync(src).filter(allowed).map(name=>({name,data:(v===broken&&name==='server.cjs'?Buffer.from('throw Error("broken runtime")'):fs.readFileSync(path.join(src,name))).toString('base64')}))}));}
 const fetchImpl=async url=>{const data=pack(offered);return url.includes('api.github.com')?new Response(JSON.stringify([{tag_name:'v'+offered+'-preview',prerelease:true,assets:[{name:'AutoMsg-Lite-'+offered+'-hot.json',state:'uploaded',size:data.length,digest:digest(data)}]}])):new Response(data);};
 try{
  host=await start({root,key,port:0,trust,fetchImpl,onRestart:resolveRestart});
  assert.equal(host.version,installed);
  const initial=(await fetch(host.url+'/api/auth').then(r=>r.json())).bootId;
  assert.match((await host.check()).state,/等待确认/);
  await host.close();host=null;
  host=await start({root,key,port:0,trust,fetchImpl,onRestart:resolveRestart});
  assert.equal(host.version,installed);assert.notEqual((await fetch(host.url+'/api/auth').then(r=>r.json())).bootId,initial);
  assert.match((await host.check()).state,/等待确认/);
  assert.equal(host.apply('0.0.0').ok,false);
  const request=(route,data,cookie)=>fetch(host.url+route,{method:'POST',headers:{Origin:host.url,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(data)});
  assert.equal((await request('/api/setup',{password:'test-pass'})).status,200);
  const login=await request('/api/login',{password:'test-pass'}),cookie=login.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/api/update-apply',{version:next})).status,401);
  assert.equal((await request('/api/update-apply',{version:next},cookie)).status,200);
  let timer;try{await Promise.race([restarted,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('restart timeout')),10000);})]);}finally{clearTimeout(timer);}
  assert.equal(fs.existsSync(path.join(root,'.running')),false);host=null;
  host=await start({root,key,port:0,trust,fetchImpl});assert.equal(host.version,next);
  assert.equal((await fetch(host.url+'/api/auth')).ok,true);
  await host.close();host=null;offered=broken;
  const hot=createHot({root:path.join(root,'hot-runtime'),trust,installed,fetchImpl});
  assert.equal((await hot.check(next,'preview')).state,'staged');assert.equal(hot.approvePending(broken,'preview'),true);
  host=await start({root,key,port:0,trust,fetchImpl});assert.equal(host.version,next);
  assert.equal((await fetch(host.url+'/api/auth')).ok,true);
  assert.match((await host.check()).state,/最新版/);
 }finally{try{await host?.close();}finally{fs.rmSync(temp,{recursive:true,force:true});}}
});

test('Lite full update link never selects an Electron installer',()=>{
 const {selectRelease}=require('../src/releases.cjs');
 const rows=[{tag_name:'v0.1.3-preview',prerelease:true,assets:[{name:'AutoMsg-0.1.3-mac-arm64.dmg',state:'uploaded',size:1}]},{tag_name:'v0.1.2-preview',prerelease:true,assets:[{name:'AutoMsg-Lite-0.1.2-mac-arm64.zip',state:'uploaded',size:1}]}];
 const lite=selectRelease(rows,'0.1.1','preview','darwin','arm64','lite');
 assert.equal(lite.asset,'AutoMsg-Lite-0.1.2-mac-arm64.zip');
 assert.equal(selectRelease(rows,'0.1.1','preview','darwin','arm64').asset,'AutoMsg-Lite-0.1.2-mac-arm64.zip');assert.equal(selectRelease(rows,'0.1.1','preview','darwin','arm64','electron').state,'unsupported');
 assert.equal(selectRelease(rows,'0.1.1','stable','darwin','arm64','lite').state,'no_release');
});

test('parent control pipe delivers key without EOF and closes service gracefully on EOF',async()=>{
 const {spawn}=require('node:child_process'),{once}=require('node:events');
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-lite-control-')),root=path.join(temp,'data');
 const child=spawn(process.execPath,[path.join(__dirname,'../scripts/lite-host.cjs'),'--data-dir',root,'--key-stdin','--control-stdin','--port','0'],{stdio:['pipe','pipe','pipe']});
 const exited=once(child,'exit');let output='',timer;
 child.stderr.resume();child.stdin.write(crypto.randomBytes(32));
 try{
  const url=await new Promise((resolve,reject)=>{
   timer=setTimeout(()=>reject(Error('Lite startup timeout')),15000);
   child.once('error',reject);child.once('exit',code=>reject(Error('Lite exited '+code)));
   child.stdout.on('data',chunk=>{output+=chunk.toString();const match=/AutoMsg Lite: (http:\/\/127\.0\.0\.1:\d+)\r?\n/.exec(output);if(match)resolve(match[1]);});
  });
  clearTimeout(timer);assert.equal((await fetch(url+'/api/auth',{signal:AbortSignal.timeout(5000)})).ok,true);
  child.stdin.end();
  const result=await Promise.race([exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Graceful shutdown timeout')),15000);})]);
  assert.equal(result[0],0);assert.equal(fs.existsSync(path.join(root,'.running')),false);
 }finally{clearTimeout(timer);if(child.exitCode===null&&child.signalCode===null){child.kill();await exited;}fs.rmSync(temp,{recursive:true,force:true});}
});
test('Linux updates select ARM64 only and reject retired Windows packages',()=>{
 const {selectRelease}=require('../src/releases.cjs');
 const rows=[{tag_name:'v0.1.3-preview',prerelease:true,assets:[{name:'AutoMsg-0.1.3-win-x64.exe',state:'uploaded',size:1}]},{tag_name:'v0.1.2-preview',prerelease:true,assets:[{name:'AutoMsg-Lite-0.1.2-linux-arm64.tar.gz',state:'uploaded',size:1}]}];
 assert.equal(selectRelease(rows,'0.1.1','preview','linux','arm64','lite').asset,'AutoMsg-Lite-0.1.2-linux-arm64.tar.gz');
 assert.equal(selectRelease(rows,'0.1.1','preview','win32','x64','lite').state,'unsupported');
});

test('automatic update policy defaults on, preserves authenticated browser work and honors opt-out',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-auto-idle-')),key=crypto.randomBytes(32);let host;
 try{
  host=await start({root,key,port:0});
  const req=(route,data,cookie)=>fetch(host.url+route,{method:'POST',headers:{Origin:host.url,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(data)});
  assert.equal(host.service.autoUpdate(),true);
  assert.equal((await req('/api/setup',{password:'test-pass'})).status,200);
  let login=await req('/api/login',{password:'test-pass'}),cookie=login.headers.get('set-cookie').split(';')[0];
  assert.equal(host.service.canAutoRestart(),false);
  const settings=await fetch(host.url+'/api/update-settings',{headers:{Cookie:cookie}}).then(r=>r.json());assert.equal(settings.automatic,true);
  assert.equal((await req('/api/update-settings',{channel:'preview',automatic:false},cookie)).status,200);
  assert.equal(host.service.autoUpdate(),false);
  await req('/api/logout',{},cookie);assert.equal(host.service.canAutoRestart(),false);
  login=await req('/api/login',{password:'test-pass'});cookie=login.headers.get('set-cookie').split(';')[0];
  assert.equal((await req('/api/update-settings',{channel:'preview',automatic:true},cookie)).status,200);
  assert.equal((await req('/api/update-settings',{channel:'preview',automatic:'true'},cookie)).status,400);
  assert.equal(host.service.canAutoRestart(),false);
  await req('/api/logout',{},cookie);
  await new Promise(r=>setTimeout(r,1600));assert.equal(host.service.canAutoRestart(),true);
 }finally{try{await host?.close();}finally{fs.rmSync(root,{recursive:true,force:true});}}
});
test('automatic installation waits without draining while browser or message work is active',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../scripts/lite-host.cjs'),'utf8').replace(/\r\n/g,'\n');
 const a=source.indexOf(' function queueAutomatic(delay=30000){'),b=source.indexOf(' async function check(){',a);assert.ok(a>=0&&b>a);
 const code=source.slice(a,b);
 const h=new Function(`
  let autoTimer=null,updatesStarted=true,stopped=false,staged={version:'0.1.99'},restartTimer=null,busy=false,allowed=false,called=0,id=0;
  const timers=new Map(),service={canAutoRestart:()=>allowed},apply=v=>{called++;return {ok:true};};
  const setTimeout=(fn,ms)=>{const token={id:++id,unref(){}};timers.set(token,{fn,ms});return token;},clearTimeout=token=>timers.delete(token);
  ${code}
  return {queueAutomatic,allow:()=>allowed=true,setBusy:v=>busy=v,count:()=>called,timers,fire:()=>{const [token,t]=timers.entries().next().value;timers.delete(token);t.fn();},stop:()=>stopped=true};
 `)();
 h.queueAutomatic();h.queueAutomatic(2000);assert.equal(h.timers.size,1);assert.equal([...h.timers.values()][0].ms,2000);
 h.fire();assert.equal(h.count(),0);assert.equal(h.timers.size,1);assert.equal([...h.timers.values()][0].ms,30000);
 h.allow();h.setBusy(true);h.fire();assert.equal(h.count(),0);assert.equal(h.timers.size,1);
 h.setBusy(false);h.fire();assert.equal(h.count(),1);assert.equal(h.timers.size,0);
 h.queueAutomatic();h.stop();h.fire();assert.equal(h.count(),1);assert.equal(h.timers.size,0);
});

test('ordinary startup does not wait for a native engine that has not been requested',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-lazy-native-')),key=crypto.randomBytes(32);let host,loads=0;
 try{
  host=await start({root,key,port:0,loadNative:async()=>{loads++;throw Error('engine unavailable');}});
  assert.equal(loads,0);
  assert.equal((await fetch(host.url+'/api/auth')).ok,true);
  assert.equal((await fetch(host.url+'/')).ok,true);
  assert.equal(loads,0);
 }finally{try{await host?.close();}finally{fs.rmSync(root,{recursive:true,force:true});}}
});
test('trial startup verifies the engine and rolls back if it cannot load',async()=>{
 const {allowed,digest,createHot}=require('../src/hot-update.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-lazy-trial-')),key=crypto.randomBytes(32);
 const trust={abi:'lazy-test',target:'lite'},installed=require('../package.json').version;
 const parts=installed.split('.').map(Number),next=parts.slice(0,2).concat(parts[2]+1).join('.'),src=path.join(__dirname,'../src');
 const bytes=Buffer.from(JSON.stringify({format:2,...trust,version:next,channel:'preview',files:fs.readdirSync(src).filter(allowed).map(name=>({name,data:fs.readFileSync(path.join(src,name)).toString('base64')}))}));
 const fetchImpl=async url=>url.includes('api.github.com')?Response.json([{tag_name:'v'+next+'-preview',prerelease:true,assets:[{name:'AutoMsg-Lite-'+next+'-hot.json',state:'uploaded',size:bytes.length,digest:digest(bytes)}]}]):new Response(bytes);
 let host,loads=0;
 try{
  host=await start({root,key,port:0,trust,fetchImpl});await host.close();host=null;
  const hot=createHot({root:path.join(root,'hot-runtime'),trust,installed,fetchImpl,manual:true});
  assert.equal((await hot.check(installed,'preview')).state,'staged');assert.equal(hot.approvePending(next,'preview'),true);
  host=await start({root,key,port:0,trust,fetchImpl,loadNative:async()=>{loads++;throw Error('engine unavailable');}});
  assert.equal(loads,1);assert.equal(host.version,installed);
  assert.equal((await fetch(host.url+'/api/auth')).ok,true);
 }finally{try{await host?.close();}finally{fs.rmSync(root,{recursive:true,force:true});}}
});

test('update download result is discarded when selected channel changes in flight',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../scripts/lite-host.cjs'),'utf8'),a=source.indexOf(' async function check(){'),b=source.indexOf(' function apply(v){',a);
 assert.ok(a>=0&&b>a);
 const create=new Function(source.slice(a,b)+
 "let channel='preview',stopped=false,busy=false,restartTimer=null,update={},boot={version:'0.1.1'},staged=null,recheckTimer=null,cancelled=0,finish;const service={getChannel:()=>channel,getProxy:()=>''},hot={check:()=>new Promise(r=>finish=r),cancelPending:()=>cancelled++},queueAutomatic=()=>{};const setTimeout=()=>({unref(){}}),clearTimeout=()=>{};return {check,switchChannel:()=>channel='stable',resolve:()=>finish({state:'staged',channel:'preview',version:'0.1.2'}),cancelled:()=>cancelled,staged:()=>staged};");
 const h=create(),p=h.check();h.switchChannel();h.resolve();assert.match((await p).state,/重新检查/);assert.equal(h.cancelled(),1);assert.equal(h.staged(),null);
});

test('macOS menu bar displays only a transparent appearance-aware template glyph',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../lite/macos/main.swift'),'utf8');
 assert.match(source,/statusItem\(withLength: NSStatusItem\.squareLength\)/);
 assert.match(source,/item\.button\?\.title = ""/);
 assert.match(source,/item\.button\?\.image = menuBarIcon\(\)/);
 assert.match(source,/item\.button\?\.imagePosition = \.imageOnly/);
 assert.match(source,/image\.isTemplate = true/);
 assert.doesNotMatch(source,/item\.button\?\.title = "AutoMsg"/);
});

test('native launchers resolve installed Node 26 only and release archives omit bundled runtime',()=>{
 const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 const mac=read('lite/macos/main.swift'),mb=read('scripts/build-lite-mac.sh'),linux=read('scripts/build-lite-linux.sh');
 assert.match(mac,/func systemNode\(\)/);assert.match(mac,/\/opt\/homebrew\/opt\/node@26\/bin\/node/);assert.match(mac,/require\('node:sqlite'\)/);
 for(const source of [mac]){assert.ok(source.includes("process.versions.node.split('.')[0]!=='26'"));assert.doesNotMatch(source,/node@24|v24\.|Node\.js 24|\['24','26'\]/);}
 assert.doesNotMatch(mac,/child\.executableURL = resources\.appendingPathComponent\("node"\)/);
 assert.doesNotMatch(mb,/cp -L.*resources\/node/);assert.match(linux,/requireNode26/);
 assert.match(mb,/test ! -e "\$unpacked\/Contents\/Resources\/node"/);assert.match(linux,/--self-test/);
 assert.match(mac,/--node-version/);
});


test('runtime guard accepts only Node.js 26 and the package declares the same requirement',()=>{
 for(const v of ['26.0.0','26.9.12'])assert.doesNotThrow(()=>requireNode26(v));
 for(const v of ['22.0.0','24.15.0','25.0.0','27.0.0','260.0.0',''])assert.throws(()=>requireNode26(v),/Node.js 26/);
 assert.equal(require('../package.json').engines.node,'26.x');assert.equal(require('../package-lock.json').packages[''].engines.node,'26.x');
});


test('full-package ABI migration discards legacy staged code, preserves encrypted profile and accepts subsequent compatible hot update',async()=>{
 const {allowed,digest,createHot}=require('../src/hot-update.cjs');
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-abi-migration-')),root=path.join(temp,'data'),key=crypto.randomBytes(32);
 const installed=require('../package.json').version,parts=installed.split('.').map(Number),v=n=>parts.slice(0,2).concat(parts[2]+n).join('.');
 const oldTrust={abi:'legacy-node24-26',target:'lite'},newTrust={abi:'node26-only',target:'lite'},source=path.join(__dirname,'../src');
 let host,offered=v(1),abi=oldTrust.abi,downloads=0;
 const pack=()=>Buffer.from(JSON.stringify({format:2,target:'lite',abi,version:offered,channel:'preview',files:fs.readdirSync(source).filter(allowed).map(name=>({name,data:fs.readFileSync(path.join(source,name)).toString('base64')}))}));
 const fetchImpl=async url=>{const bytes=pack();if(url.includes('api.github.com'))return Response.json([{tag_name:'v'+offered+'-preview',prerelease:true,draft:false,assets:[{name:'AutoMsg-Lite-'+offered+'-hot.json',state:'uploaded',size:bytes.length,digest:digest(bytes)}]}]);downloads++;return new Response(bytes);};
 try{
  host=await start({root,key,port:0,trust:oldTrust,fetchImpl});
  const req=(route,data)=>fetch(host.url+route,{method:'POST',headers:{Origin:host.url,'Content-Type':'application/json'},body:JSON.stringify(data)});
  assert.equal((await req('/api/setup',{password:'migration-test-pass'})).status,200);
  assert.equal((await host.check()).version,v(1));
  await host.close();host=null;
  const config=fs.readFileSync(path.join(root,'settings.json'));
  const hotRoot=path.join(root,'hot-runtime'),legacy=createHot({root:hotRoot,trust:oldTrust,installed,fetchImpl,manual:true});
  assert.equal(legacy.approvePending(v(1),'preview'),true);
  assert.equal(fs.existsSync(path.join(hotRoot,v(1)+'.bundle')),true);
  // The complete installer has changed the ABI; even approved legacy code
  // must not run on the replacement host.
  host=await start({root,key,port:0,trust:newTrust,fetchImpl});
  assert.equal(host.version,installed);assert.equal(fs.existsSync(path.join(hotRoot,v(1)+'.bundle')),false);
  assert.deepEqual(fs.readFileSync(path.join(root,'settings.json')),config);
  assert.equal((await req('/api/login',{password:'migration-test-pass'})).status,200);
  const incompatible=await host.check();assert.equal(incompatible.fullRequired,true);assert.equal(host.apply(v(1)).ok,false);
  offered=v(2);abi=newTrust.abi;
  const next=await host.check();assert.equal(next.version,v(2));assert.equal(next.canApply,true);
  await host.close();host=null;
  const hot=createHot({root:hotRoot,trust:newTrust,installed,fetchImpl,manual:true});
  assert.equal(hot.approvePending(v(2),'preview'),true);
  host=await start({root,key,port:0,trust:newTrust,fetchImpl});
  assert.equal(host.version,v(2));assert.equal((await req('/api/login',{password:'migration-test-pass'})).status,200);
  assert.equal(downloads,3);
 }finally{try{await host?.close();}finally{key.fill(0);fs.rmSync(temp,{recursive:true,force:true});}}
});


test('runtime health export is authenticated and contains bounded numeric process diagnostics',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-health-export-')),key=crypto.randomBytes(32);let host;
 try{
  host=await start({root,key,port:0});
  const url=host.url+'/api/system-diagnostics';assert.equal((await fetch(url)).status,401);
  const post=(route,data)=>fetch(host.url+route,{method:'POST',headers:{Origin:host.url,'Content-Type':'application/json'},body:JSON.stringify(data)});
  assert.equal((await post('/api/setup',{password:'health-test-secret'})).status,200);
  const login=await post('/api/login',{password:'health-test-secret'}),cookie=login.headers.get('set-cookie').split(';')[0];
  const result=await fetch(url,{headers:{Cookie:cookie}});assert.equal(result.status,200);const d=await result.json();
  assert.ok(d.runtime.rssBytes>0);assert.ok(d.runtime.uptimeSeconds>=0);assert.equal(d.reception.loadedServices,0);assert.deepEqual(d.reception.accounts,[]);
  assert.ok(d.cloud.translation.budget);assert.doesNotMatch(JSON.stringify(d),/health-test-secret/);
 }finally{try{await host?.close();}finally{key.fill(0);fs.rmSync(root,{recursive:true,force:true});}}
});

test('Linux releases the instance lock after an unclean process exit',{skip:process.platform!=='linux'},()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-reboot-'));
 try{
  const child=require('node:child_process').spawnSync(process.execPath,['-e',"require(process.argv[1]).claim(process.argv[2]); process.kill(process.pid,'SIGKILL')",require.resolve('../scripts/lite-host.cjs'),root]);
  assert.equal(child.signal,'SIGKILL');
  const release=claim(root);
  try{assert.throws(()=>claim(root),/锁定/);}finally{release();}
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
