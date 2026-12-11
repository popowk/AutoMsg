'use strict';
// Standalone native host engine loader.
const {pathToFileURL}=require('node:url');
let modules;
async function nativeLoader(){
 if(!modules)modules=(async()=>{
  const entry=require.resolve('baileys');
  const lib=await import(pathToFileURL(entry).href),qr=require('qrcode'),logger=require('pino')({level:'silent'});
  return {...lib,logger,qr:value=>qr.toBuffer(value,{type:'png',width:360,margin:2})};
 })();
 try{return await modules;}catch(e){modules=null;throw e;}
}
module.exports={nativeLoader};
