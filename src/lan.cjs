'use strict';
const http=require('node:http'),os=require('node:os'),net=require('node:net');
function privateIPv4(ip){
 if(typeof ip!=='string'||!net.isIPv4(ip))return false;
 const [a,b]=ip.split('.').map(Number);
 return a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168);
}
// A failed adapter lookup must never keep a stale LAN listener authorized.
function readInterfaces(source=os.networkInterfaces){
 try{return source()||{};}catch{return {};}
}
function interfaces(source=os.networkInterfaces){
 return Object.entries(readInterfaces(source)).flatMap(([name,rows])=>(rows||[]).filter(x=>x&&!x.internal&&(x.family==='IPv4'||x.family===4)&&privateIPv4(x.address)).map(x=>({name,address:x.address}))).sort((a,b)=>a.name.localeCompare(b.name)||a.address.localeCompare(b.address));
}
function resolve(config,source){
 if(!config?.enabled||typeof config.name!=='string')return null;
 const rows=interfaces(source).filter(x=>x.name===config.name);
 return rows.find(x=>x.address===config.address)||(rows.length===1?rows[0]:null);
}
function createLan({handler,getConfig,source=os.networkInterfaces,port=8765}){
 let listener=null,active=null,state='disabled',closed=false,tail=Promise.resolve();
 function stop(){
  const previous=listener;listener=null;active=null;
  if(previous){previous.close();previous.closeAllConnections();}
 }
 function reconcile(){
  const task=async()=>{
   if(closed)return;
   const config=getConfig(),selected=resolve(config,source);
   if(!selected){stop();state=config?.enabled?'unavailable':'disabled';return;}
   if(active?.name===selected.name&&active?.address===selected.address&&listener?.listening)return;
   stop();state='starting';
   const candidate=http.createServer(handler);candidate.requestTimeout=30000;
   try{
    await new Promise((resolve,reject)=>{
     candidate.once('error',reject);
     candidate.listen(port,selected.address,()=>{candidate.removeListener('error',reject);resolve();});
    });
    if(closed){candidate.close();candidate.closeAllConnections();return;}
    const latest=resolve(getConfig(),source);
    if(latest?.name!==selected.name||latest.address!==selected.address){candidate.close();candidate.closeAllConnections();state='unavailable';return;}
    listener=candidate;active=selected;state='listening';
    candidate.on('error',()=>{if(listener===candidate){stop();state='error';}});
   }catch{candidate.close();state='error';}
  };
  tail=tail.then(task,task);return tail;
 }
 function url(){return active&&listener?.listening?'http://'+active.address+':'+listener.address().port:'';}
 function status(){
  const config=getConfig()||{};
  return {enabled:config.enabled===true,name:config.name||'',address:config.address||'',interfaces:interfaces(source),state,url:url(),port};
 }
 function allows(req,httpsProxy=false){
  const latest=resolve(getConfig(),source);
  return !!active&&latest?.name===active.name&&latest.address===active.address&&req.socket.localAddress===active.address&&privateIPv4(req.socket.remoteAddress)&&(httpsProxy||req.headers.host===active.address+':'+listener.address().port);
 }
 return {reconcile,status,url,allows,close(){closed=true;stop();state='disabled';}};
}
module.exports={readInterfaces,privateIPv4,interfaces,resolve,createLan};
