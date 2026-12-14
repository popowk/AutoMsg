'use strict';
// Exercise the same installer used by the application, outside the ZIP.
const {version,targets,createXrayRuntime}=require('../src/xray-runtime.cjs');
const path=require('node:path'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
async function install(dest){
 const target=await createXrayRuntime(dest).ensure();
 const {configuration,startXray}=require('../src/xray-client.cjs');
 const base='vless://00000000-0000-4000-8000-000000000001@127.0.0.1:443';
 for(const link of [base+'?type=ws&security=tls&sni=example.com&path=%2Fws',base+'?type=tcp&security=reality&flow=xtls-rprx-vision&sni=example.com&pbk='+Buffer.alloc(32,7).toString('base64url')+'&sid=0123',base+'?type=grpc&security=tls&serviceName=test',base+'?type=xhttp&security=tls&path=%2Ftest']){
  execFileSync(target,['run','-test','-config','stdin:'],{input:JSON.stringify(configuration(link,8765,'test','test-password')),stdio:['pipe','pipe','pipe'],windowsHide:true,timeout:10000});
 }
 const bridge=await startXray(base+'?type=ws&security=tls&sni=example.com',{binary:target});
 bridge.close();console.log('Optional Xray download and local startup self-test passed');
}
if(require.main===module){const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'automsg-xray-test-'));install(temp).catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>{try{fs.rmSync(temp,{recursive:true,force:true});}catch{}});}
module.exports={version,targets,install};
