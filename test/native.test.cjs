'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createNative,parse,jid}=require('../src/native.cjs');
test('native socket lifecycle and direct inbound messages',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-native-')),rows=[],calls=[],ev=new EventEmitter();
 const lib={useMultiFileAuthState:async()=>({state:{},saveCreds:async()=>{}}),default:()=>({ev,end(){},user:{id:'1'},sendMessage:async(to,payload)=>{calls.push({to,payload});return {key:{id:'out'}};},logout:async()=>{}}),qr:async()=>Buffer.from('qr'),DisconnectReason:{loggedOut:401}};
 const engine=createNative({root,load:async()=>lib,onMessage:(id,m)=>rows.push(...m)});
 try{await engine.action('12345','start');ev.emit('connection.update',{qr:'pair'});assert.equal((await engine.qr('12345')).toString(),'qr');ev.emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').ok,true);
 ev.emit('messages.upsert',{type:'notify',messages:[{key:{id:'a',fromMe:false,remoteJid:'123456789@s.whatsapp.net'},messageTimestamp:1800000000,message:{conversation:'hi'}}]});assert.equal(rows[0].from,'123456789');
 assert.equal((await engine.send('12345','lid:123456789','hi')).id,'out');assert.equal(calls[0].to,'123456789@lid');engine.stop('12345');assert.equal(engine.status('12345').state,'STOPPED');ev.emit('connection.update',{connection:'open'});assert.equal(engine.status('12345').state,'STOPPED');
 }finally{engine.close();fs.rmSync(root,{recursive:true,force:true});}
});
