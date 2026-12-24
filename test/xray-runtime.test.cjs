'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createXrayRuntime}=require('../src/xray-runtime.cjs');
test('optional Xray is lazy, single-flight, verified, reusable across restart, and repairs corrupt cache',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-xray-cache-')),archive=Buffer.from('mock verified archive'),target={name:'xray.zip',binary:'xray',arch:'arm64',sha:crypto.createHash('sha256').update(archive).digest('hex')};
 let downloads=0,extracts=0,bad=false;
 const options={platform:'darwin',arch:'arm64',target,retryDelay:0,fetchImpl:async()=>{downloads++;return new Response(bad?Buffer.from('bad'):archive);},run:async(exe,args)=>{if(exe==='/usr/bin/ditto'){extracts++;fs.writeFileSync(path.join(args[3],'xray'),'binary');}return {stdout:'Xray version'};}};
 try{let runtime=createXrayRuntime(root,options);assert.equal(downloads,0);const a=runtime.ensure(),b=runtime.ensure();assert.equal(a,b);const binary=await a;assert.equal(downloads,1);assert.equal(extracts,1);
 runtime=createXrayRuntime(root,options);assert.equal(await runtime.ensure(),binary);assert.equal(downloads,1);
 fs.writeFileSync(binary,'damaged binary');runtime=createXrayRuntime(root,options);bad=true;await assert.rejects(runtime.ensure(),/校验失败/);assert.equal(extracts,1);
 bad=false;assert.equal(await runtime.ensure(),binary);assert.equal(downloads,3);assert.equal(extracts,2);
 assert.equal(fs.readdirSync(root).some(x=>x.startsWith('.download-')),false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('standard proxies do not request the optional core',async()=>{
 const {createTransport}=require('../src/proxy-transport.cjs');
 const transport=await createTransport('http://127.0.0.1:7890',{xrayRuntime:{ensure(){throw Error('unexpected core download');}}});transport.close();
});

test('optional core prefers configured download mirror, falls back to official release and throttles repeated failures',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-xray-mirror-')),archive=Buffer.from('verified archive'),target={name:'xray.zip',binary:'xray',arch:'arm64',sha:crypto.createHash('sha256').update(archive).digest('hex')};
 let clock=1000,mirror='https://mirror.example/',offline=true;const urls=[];
 const runtime=createXrayRuntime(root,{platform:'darwin',arch:'arm64',target,now:()=>clock,getProxy:()=>mirror,fetchImpl:async url=>{urls.push(url);if(offline||url.startsWith('https://mirror.example/'))throw Error('offline');return new Response(archive);},run:async(exe,args)=>{if(exe==='/usr/bin/ditto')fs.writeFileSync(path.join(args[3],'xray'),'binary');return {stdout:'Xray version'};}});
 try{await assert.rejects(runtime.ensure(),/下载失败/);assert.equal(urls.length,2);assert.match(urls[0],/^https:\/\/mirror\.example\/https:\/\/github\.com\//);assert.match(urls[1],/^https:\/\/github\.com\//);
 await assert.rejects(runtime.ensure(),/下载失败/);assert.equal(urls.length,2);
 offline=false;clock+=30001;await runtime.ensure();assert.equal(urls.length,4);await runtime.ensure();assert.equal(urls.length,4);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('Linux ARM64 extracts its pinned Xray runtime and grants owner-only execution',async t=>{
 const {targets}=require('../src/xray-runtime.cjs');
 assert.equal(targets.linux.name,'Xray-linux-arm64-v8a.zip');
 assert.match(targets.linux.sha,/^[0-9a-f]{64}$/);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-linux-xray-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const archive=Buffer.from('linux archive fixture');
 const target={...targets.linux,sha:crypto.createHash('sha256').update(archive).digest('hex')};
 const runtime=createXrayRuntime(root,{platform:'linux',arch:'arm64',target,fetchImpl:async()=>new Response(archive),run:async(exe,args)=>{
  if(exe==='/usr/bin/unzip'){assert.equal(args[2],'-d');fs.writeFileSync(path.join(args[3],'xray'),'binary');}
  else assert.equal(fs.statSync(exe).mode&0o777,0o700);
  return {stdout:'Xray version'};
 }});
 assert.equal(path.basename(await runtime.ensure()),'xray');
});
