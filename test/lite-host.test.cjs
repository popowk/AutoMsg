'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {keyVault,claim,start}=require('../scripts/lite-host.cjs');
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
test('standalone Node host loads native engine, serves local UI and reopens isolated profile',async()=>{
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
