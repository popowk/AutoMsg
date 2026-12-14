'use strict';
// Shared bounded binary reader for media and recognition response streams.
// Keep each caller's byte limit and error semantics; never retain excess data.
async function readBounded(stream,max,message,{destroy=false}={}){
 const chunks=[];let size=0;
 for await(const chunk of stream){
  const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
  size+=bytes.length;
  if(size>max){if(destroy)try{stream.destroy?.();}catch{}throw Error(message);}
  chunks.push(bytes);
 }
 return Buffer.concat(chunks,size);
}
async function discardBody(response){try{await response?.body?.cancel?.();}catch{}}
module.exports={readBounded,discardBody};
