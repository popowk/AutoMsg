'use strict';
function createEvents(valid,{max=32}={}){
 const clients=new Set();
 function send(c,event){if(c.res.destroyed||!valid(c.sid)){c.res.end();clients.delete(c);return;}if(!c.res.write('event: '+event+'\ndata: {}\n\n')){c.res.end();clients.delete(c);}}
 const timer=setInterval(()=>{for(const c of clients)send(c,'heartbeat');},15000);timer.unref();
 function subscribe(req,res,sid,account,overview=false,uid=''){
  if(clients.size>=max){res.writeHead(503);res.end();return;}
  res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
  const c={res,sid,account,overview,uid};clients.add(c);res.on('close',()=>clients.delete(c));send(c,'ready');
 }
 function emit(account){for(const c of clients){if(c.account===account)send(c,'change');else if(c.overview)send(c,'overview');}}
 function permissions(uid,except){for(const c of clients)if(c.uid===uid&&c.sid!==except)send(c,'permissions');}
 function revoke(){for(const c of clients)if(!valid(c.sid)){c.res.end();clients.delete(c);}}
 function close(){clearInterval(timer);for(const c of clients)c.res.end();clients.clear();}
 return {subscribe,emit,permissions,revoke,close};
}
module.exports={createEvents};
