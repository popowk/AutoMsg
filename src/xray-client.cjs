'use strict';
const net=require('node:net'),crypto=require('node:crypto'),path=require('node:path'),fs=require('node:fs');
const {spawn}=require('node:child_process');
const {parseVless}=require('./vless.cjs');
const children=new Set();
process.once('exit',()=>{for(const child of children)try{child.kill();}catch{}});
function executable(){
 const name=process.platform==='win32'?'xray.exe':'xray';
 const packaged=path.join(path.dirname(process.execPath),name);
 return fs.existsSync(packaged)?packaged:path.resolve(__dirname,'../.tools',name);
}
function reservePort(){
 return new Promise((resolve,reject)=>{
  const socket=net.createServer();socket.once('error',reject);
  socket.listen(0,'127.0.0.1',()=>{const port=socket.address().port;socket.close(err=>err?reject(err):resolve(port));});
 });
}
function configuration(value,port,user,pass){
 return {log:{loglevel:'warning'},inbounds:[{listen:'127.0.0.1',port,protocol:'http',settings:{accounts:[{user,pass}],allowTransparent:false}}],outbounds:[parseVless(value).outbound]};
}
async function startXray(value,{binary=executable(),timeout=8000}={}){
 const port=await reservePort(),user=crypto.randomBytes(16).toString('hex'),pass=crypto.randomBytes(24).toString('hex');
 const config=configuration(value,port,user,pass);
 if(!fs.existsSync(binary))throw Error('当前基础版本缺少 VLESS 内核，请安装新版 Lite');
 const child=spawn(binary,['run','-config','stdin:'],{stdio:['pipe','pipe','pipe'],windowsHide:true,cwd:path.dirname(binary)});
 children.add(child);let stopped=false;
 const close=()=>{if(stopped)return;stopped=true;try{child.kill();}catch{}};
 child.once('exit',()=>{children.delete(child);stopped=true;});
 child.on('error',()=>children.delete(child));
 child.stdin.on('error',()=>{});
 try{
  await new Promise((resolve,reject)=>{
   let output='',settled=false;
   const timer=setTimeout(()=>done(Error('VLESS 内核启动超时')),timeout);
   function done(err){if(settled)return;settled=true;clearTimeout(timer);child.stdout.off('data',read);child.stderr.off('data',read);child.off('exit',exited);child.off('error',failed);child.stdout.resume();child.stderr.resume();err?reject(err):resolve();}
   function read(chunk){output=(output+chunk.toString('utf8')).slice(-8192);if(/Xray[^\r\n]* started/i.test(output))done();}
   function exited(){done(Error('VLESS 内核启动失败'));}
   function failed(){done(Error('无法启动 VLESS 内核'));}
   child.stdout.on('data',read);child.stderr.on('data',read);child.once('exit',exited);child.once('error',failed);
   child.stdin.end(JSON.stringify(config));
  });
  if(stopped)throw Error('VLESS 内核已退出');
  return {url:'http://'+user+':'+pass+'@127.0.0.1:'+port,close,child};
 }catch(e){close();throw e;}
}
module.exports={configuration,startXray};
