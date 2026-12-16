'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),net=require('node:net');
const {createLoginGuard}=require('../src/login-guard.cjs');
const {createTransport}=require('../src/proxy-transport.cjs');
test('login throttle is temporary and allows successful login after window',()=>{
 let clock=1000;const guard=createLoginGuard({now:()=>clock});
 for(let i=0;i<5;i++){const done=guard.begin('peer');assert.ok(done);done(false);}
 assert.equal(guard.begin('peer'),null);const other=guard.begin('other');assert.ok(other);other(true);
 clock+=60001;const done=guard.begin('peer');assert.ok(done);done(true);assert.ok(guard.begin('peer'));
});
const listen=s=>new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',()=>resolve(s.address().port));});
test('HTTP CONNECT proxy really transports requests and never falls back on failure',async()=>{
 const sockets=new Set(),track=s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));};
 let reached=0,tunneled=0;const target=http.createServer((req,res)=>{reached++;res.end('through-proxy');});target.on('connection',track);
 const targetPort=await listen(target);
 const proxy=http.createServer();proxy.on('connection',track);
 proxy.on('connect',(req,socket,head)=>{tunneled++;if(req.url!=='127.0.0.1:'+targetPort){socket.destroy();return;}
  const upstream=net.connect(targetPort,'127.0.0.1',()=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);socket.pipe(upstream).pipe(socket);});track(upstream);upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy());});
 const port=await listen(proxy),transport=createTransport('http://127.0.0.1:'+port);
 try{const response=await transport.fetch('http://127.0.0.1:'+targetPort,{signal:AbortSignal.timeout(5000)});assert.equal(await response.text(),'through-proxy');assert.equal(tunneled,1);assert.equal(reached,1);}
 finally{transport.close();for(const s of sockets)s.destroy();await new Promise(r=>proxy.close(r));}
 const unavailable=createTransport('http://127.0.0.1:'+port);
 try{await assert.rejects(unavailable.fetch('http://127.0.0.1:'+targetPort,{signal:AbortSignal.timeout(1500)}));assert.equal(reached,1);}
 finally{unavailable.close();for(const s of sockets)s.destroy();await new Promise(r=>target.close(r));}
});
test('UI IDs are present and launcher files excluded from hot package',()=>{
 const fs=require('node:fs'),path=require('node:path'),{allowed}=require('../src/hot-update.cjs');
 const html=fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),js=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(ids.length,new Set(ids).size);
 for(const m of js.matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.includes(m[1]),m[1]);
 for(const name of ['main.cjs','hot-update.cjs','proxy-transport.cjs'])assert.equal(allowed(name),false);
});

test('shared form controls reference existing elements',()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const html=fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8'),js=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
 const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));
 const start=js.indexOf('const accountFields='),end=js.indexOf('let selectedRuleId=',start);
 const schemas=vm.runInNewContext(js.slice(start,end)+';[accountFields,noticeFields]');
 for(const schema of schemas)for(const entry of Object.values(schema))assert.ok(ids.has(Array.isArray(entry)?entry[0]:entry),String(entry));
});
