'use strict';
// Pinned upstream release archive digests from the XTLS/Xray-core GitHub release.
const version='v26.10.31';
const targets={
 darwin:{name:'Xray-macos-arm64-v8a.zip',sha:'0a05dca3bd311b0bc5a89c7ce56350cab1e829e131e4b2bcd48eb304fac07e9a',binary:'xray'},
 win32:{name:'Xray-windows-64.zip',sha:'2e04a9995a6f2ad1b28c0bb25c708ecb2695e43a1c9c7889c4b6ac2b48cf7a6a',binary:'xray.exe'}
};
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path'),{execFileSync}=require('node:child_process');
async function install(dest){
 const t=targets[process.platform];
 if(!t||process.arch!==(process.platform==='darwin'?'arm64':'x64'))throw Error('Unsupported Xray platform');
 const os=require('node:os'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-xray-'));
 try{
  const zip=path.join(temp,'core.zip'),unpack=path.join(temp,'core');
  const response=await fetch('https://github.com/XTLS/Xray-core/releases/download/'+version+'/'+t.name,{signal:AbortSignal.timeout(120000)});
  if(!response.ok)throw Error('Xray archive download failed');
  const bytes=Buffer.from(await response.arrayBuffer());
  if(crypto.createHash('sha256').update(bytes).digest('hex')!==t.sha)throw Error('Xray archive checksum mismatch');
  fs.writeFileSync(zip,bytes);
  if(process.platform==='darwin')execFileSync('/usr/bin/ditto',['-x','-k',zip,unpack]);
  else{fs.mkdirSync(unpack,{recursive:true});execFileSync('tar.exe',['-xf',zip,'-C',unpack]);}
  fs.mkdirSync(dest,{recursive:true});
  const target=path.join(dest,t.binary);fs.copyFileSync(path.join(unpack,t.binary),target);if(process.platform!=='win32')fs.chmodSync(target,0o755);
  for(const name of ['LICENSE','LICENSE.txt','README.md'])if(fs.existsSync(path.join(unpack,name)))fs.copyFileSync(path.join(unpack,name),path.join(dest,'xray-'+name));
  execFileSync(target,['version'],{stdio:'inherit',windowsHide:true});
  const {configuration,startXray}=require('../src/xray-client.cjs');
  const base='vless://00000000-0000-4000-8000-000000000001@127.0.0.1:443';
  for(const link of [base+'?type=ws&security=tls&sni=example.com&path=%2Fws',base+'?type=tcp&security=reality&flow=xtls-rprx-vision&sni=example.com&pbk='+Buffer.alloc(32,7).toString('base64url')+'&sid=0123',base+'?type=grpc&security=tls&serviceName=test',base+'?type=xhttp&security=tls&path=%2Ftest']){
   execFileSync(target,['run','-test','-config','stdin:'],{input:JSON.stringify(configuration(link,8765,'test','test-password')),stdio:['pipe','pipe','pipe'],windowsHide:true,timeout:10000});
  }
  const bridge=await startXray(base+'?type=ws&security=tls&sni=example.com',{binary:target});
  bridge.close();console.log('Xray config and local startup self-test passed');
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
if(require.main===module)install(path.resolve(process.argv[2]||'.tools')).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={version,targets,install};
