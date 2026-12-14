'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateProxy,publicProxy,detectExit}=require('../src/network-proxy.cjs');
const {createNative}=require('../src/native.cjs'),{EventEmitter}=require('node:events'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
test('proxy validates and redacts credentials',async()=>{
 const value=validateProxy({networkMode:'proxy',networkProxy:'socks5://user:pass@127.0.0.1:1080'});
 assert.equal(publicProxy(value).networkProxyLabel,'socks5://127.0.0.1:1080');assert.equal(validateProxy({networkMode:'proxy'},value),value);assert.equal(validateProxy({networkMode:'system'},value),'');
 for(const url of ['ftp://host','socks5://host','http://host/path','http://host/?q=x'])assert.throws(()=>validateProxy({networkMode:'proxy',networkProxy:url}));
 const d=await detectExit(async url=>{assert.equal(url,'https://ipwho.is/');return {ok:true,json:async()=>({success:true,ip:'203.0.113.1',country_code:'US',city:'Example'})};});assert.equal(d.country,'US');
 assert.equal((await detectExit(async()=>{throw Error('offline')})).ok,false);
});
test('native uses independent websocket and media agents and closes on stop',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-proxy-')),ev=new EventEmitter();let config,closed=0;
 const transport={agent:{},dispatcher:{},close:()=>closed++};
 const lib={default:options=>{config=options;return {ev,end(){}};},useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}})};
 const n=createNative({root,load:async()=>lib,network:()=>transport,onMessage:()=>{}});
 try{await n.start('12345');assert.equal(config.agent,transport.agent);assert.equal(config.fetchAgent,transport.agent);assert.equal(config.options.dispatcher,transport.dispatcher);assert.equal(config.options.agent,undefined);assert.equal(n.canConfigure('12345'),false);n.stop('12345');assert.equal(closed,1);assert.equal(n.canConfigure('12345'),true);}
 finally{n.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('VLESS share links map transports and redact UUID, host parameters and labels',()=>{
 const {parseVless}=require('../src/vless.cjs'),{configuration}=require('../src/xray-client.cjs');
 const id='00000000-0000-4000-8000-000000000001',base='vless://'+id+'@example.com:443';
 const ws=base+'?type=ws&security=tls&host=cdn.example.com&path=%2Fws&sni=example.com#private';
 const value=validateProxy({networkMode:'proxy',networkProxy:ws});
 assert.equal(publicProxy(value).networkProxyLabel,'vless://example.com:443');
 const p=parseVless(value).outbound;
 assert.equal(p.settings.vnext[0].users[0].id,id);assert.equal(p.streamSettings.wsSettings.path,'/ws');assert.equal(p.streamSettings.tlsSettings.allowInsecure,false);
 const reality=parseVless(base+'?security=reality&type=tcp&flow=xtls-rprx-vision&sni=example.com&pbk='+'A'.repeat(43)+'&sid=0123').outbound;
 assert.equal(reality.streamSettings.network,'raw');assert.equal(reality.streamSettings.realitySettings.shortId,'0123');
 const config=configuration(ws,12345,'user','password');assert.equal(config.inbounds[0].listen,'127.0.0.1');assert.deepEqual(config.inbounds[0].settings.accounts,[{user:'user',pass:'password'}]);assert.equal(config.outbounds.length,1);
 for(const invalid of [base+'?security=tls&allowInsecure=1',base+'?type=unknown',base+'?security=reality',base+'?type=ws&type=grpc',base+'?type=ws&flow=xtls-rprx-vision',base+'?encryption=custom'])assert.throws(()=>parseVless(invalid));
});
test('native disposes a transport that finishes starting after close',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-proxy-async-'));
 let finish,entered,closed=0,started=0;
 const ready=new Promise(r=>{entered=r;});
 const network=()=>{entered();return new Promise(r=>{finish=r;});};
 const lib={default:()=>{started++;return {ev:new EventEmitter(),end(){}};},useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}})};
 const n=createNative({root,load:async()=>lib,network});
 try{const pending=n.start('12345');await ready;n.close();finish({close:()=>closed++});await pending;assert.equal(closed,1);assert.equal(started,0);}finally{n.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('closed VLESS bridge reconnects even without a socket close event',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-bridge-watch-')),timers=new Map(),transports=[],sockets=[];
 let seq=0;
 const lib={default:()=>{const ev=new EventEmitter(),socket={ev,ended:0,end(){this.ended++;}};sockets.push(socket);return socket;},useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}})};
 const n=createNative({root,load:async()=>lib,network:()=>{const t={closed:false,close(){this.closed=true;}};transports.push(t);return t;},schedule:(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay});return id;},cancel:id=>timers.delete(id)});
 const run=async delay=>{assert.equal(timers.size,1);const [id,t]=timers.entries().next().value;assert.equal(t.delay,delay);timers.delete(id);t.fn();await new Promise(r=>setImmediate(r));};
 try{
  await n.action('12345','start');sockets[0].ev.emit('connection.update',{connection:'open'});assert.equal(n.status('12345').state,'WORKING');
  transports[0].closed=true;assert.equal(n.status('12345').ok,false);assert.equal(n.status('12345').state,'RECONNECTING');await assert.rejects(n.send('12345','123456789','hello'),/未连接/);await assert.rejects(n.download('12345',{raw:'{}'}),/附件不可用/);await run(5000);assert.equal(sockets[0].ended,1);assert.equal(n.status('12345').state,'RECONNECTING');
  sockets[0].ev.emit('connection.update',{connection:'open'});assert.equal(n.status('12345').state,'RECONNECTING');
  await run(2000);assert.equal(transports.length,2);sockets[1].ev.emit('connection.update',{connection:'open'});assert.equal(n.status('12345').state,'WORKING');
  n.stop('12345');assert.equal(transports[1].closed,true);assert.equal(timers.size,0);
 }finally{n.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('HTTP and SOCKS transports expose an idempotent closed state and reject use after disposal',async()=>{
 const {createTransport}=require('../src/proxy-transport.cjs');
 for(const url of ['http://127.0.0.1:7890/','socks5://127.0.0.1:1080']){
  const transport=await createTransport(url);
  assert.equal(transport.closed,false);
  transport.close();transport.close();
  assert.equal(transport.closed,true);
  await assert.rejects(transport.fetch('https://example.invalid/'),/代理连接已关闭/);
 }
});
test('a proxy that closes during initialization never creates a socket',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-proxy-dead-start-'));let created=0,closed=0;
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>{created++;return {ev:new EventEmitter(),end(){}};}};
 const n=createNative({root,load:async()=>lib,network:()=>({closed:true,close(){closed++;}}),onMessage:()=>{}});
 try{
  await assert.rejects(n.action('12345','start'),/代理连接已关闭/);
  assert.equal(n.status('12345').state,'FAILED');assert.equal(created,0);assert.equal(closed,1);assert.equal(n.canConfigure('12345'),true);
 }finally{n.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('system-network startup does not eagerly load proxy libraries',()=>{
 const {execFileSync}=require('node:child_process'),path=require('node:path');
 const script="const assert=require('node:assert/strict');const before=new Set(Object.keys(require.cache));require("+JSON.stringify(path.resolve(__dirname,'../src/proxy-transport.cjs'))+");const added=Object.keys(require.cache).filter(p=>!before.has(p));assert.ok(!added.some(p=>/[\\\\/]node_modules[\\\\/](?:undici|https-proxy-agent|socks-proxy-agent)[\\\\/]/.test(p)));";
 execFileSync(process.execPath,['-e',script],{stdio:'pipe',timeout:10000});
});

test('installed Baileys native media uploader accepts the configured Node agent through a real local HTTP proxy', {timeout:20000}, async()=>{
 const http=require('node:http'),net=require('node:net'),{once}=require('node:events'),{pathToFileURL}=require('node:url');
 const {createTransport}=require('../src/proxy-transport.cjs');
 const {uploadWithNodeHttp}=await import(pathToFileURL(path.join(path.dirname(require.resolve('baileys')),'Utils','messages-media.js')).href);
 assert.equal(typeof uploadWithNodeHttp,'function','pinned Baileys uploader API');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-real-media-')),ev=new EventEmitter(),requests=[],tunnels=new Set();let transport,n,config,connects=0;
 const target=http.createServer((req,res)=>{const chunks=[];req.on('data',b=>chunks.push(b));req.on('end',()=>{requests.push({data:Buffer.concat(chunks),length:req.headers['content-length']});res.setHeader('content-type','application/json');res.end(JSON.stringify({url:'https://example.invalid/media',direct_path:'/media'}));});});
 const proxy=http.createServer();
 proxy.on('connect',(req,client,head)=>{
  if(req.url!=='127.0.0.1:'+target.address().port){client.destroy();return;}
  connects++;tunnels.add(client);client.on('close',()=>tunnels.delete(client));client.on('error',()=>{});
  const upstream=net.connect(target.address().port,'127.0.0.1');tunnels.add(upstream);upstream.on('close',()=>tunnels.delete(upstream));upstream.on('error',()=>client.destroy());
  upstream.on('connect',()=>{client.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);upstream.pipe(client);client.pipe(upstream);});
 });
 try{
  target.listen(0,'127.0.0.1');await once(target,'listening');proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
  transport=await createTransport('http://127.0.0.1:'+proxy.address().port);
  const lib={default:options=>{config=options;return {ev,end(){}};},useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}})};
  n=createNative({root,load:async()=>lib,network:()=>transport,onMessage:()=>{}});await n.start('12345');
  assert.equal(typeof config.fetchAgent.addRequest,'function');assert.equal(typeof config.options.dispatcher.dispatch,'function');
  for(const bytes of [Buffer.from('encrypted image fixture'),Buffer.from('encrypted document fixture')]){
   const filePath=path.join(root,'media.enc');fs.writeFileSync(filePath,bytes);
   const result=await uploadWithNodeHttp({url:'http://127.0.0.1:'+target.address().port+'/upload',filePath,headers:{'Content-Type':'application/octet-stream'},timeoutMs:5000,agent:config.fetchAgent});
   assert.equal(result.direct_path,'/media');assert.deepEqual(requests.at(-1).data,bytes);assert.equal(Number(requests.at(-1).length),bytes.length);
  }
  assert.equal(requests.length,2);assert.ok(connects>=1);
 }finally{n?.close();transport?.close();for(const socket of tunnels)socket.destroy();target.closeAllConnections?.();proxy.closeAllConnections?.();await Promise.all([target,proxy].map(server=>new Promise(resolve=>server.close(()=>resolve()))));fs.rmSync(root,{recursive:true,force:true});}
});
