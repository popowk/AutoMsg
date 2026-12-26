'use strict';
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
// A local linked device for API tests. No WhatsApp connection or live account.
function device(){
 const ev=new EventEmitter(),sent=[];
 const nativeLoader=async()=>({
  useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),
  default:()=>({ev,user:{id:'999999999@s.whatsapp.net'},end(){},async sendMessage(to,body){
   sent.push({to,body});return {key:{id:'sent-'+sent.length}};
  }})
 });
 function open(){
  ev.emit('connection.update',{connection:'open'});
  ev.emit('messaging-history.set',{messages:[],isLatest:true});
 }
 function receive(id,phone,text){
  ev.emit('messages.upsert',{type:'notify',messages:[{key:{remoteJid:phone+'@s.whatsapp.net',fromMe:false,id},messageTimestamp:Math.floor(Date.now()/1000),message:{conversation:text}}]});
 }
 return {nativeLoader,open,receive,sent,ev};
}
async function createScan(request,label='Sales'){
 const res=await request('whatsapp',{kind:'native',label,enabled:false});
 assert.equal(res.status,200);
 const {account}=await res.json();assert.equal(account.kind,'native');return account.phone;
}
module.exports={device,createScan};
