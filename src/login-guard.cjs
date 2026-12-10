'use strict';
function createLoginGuard({now=Date.now,limit=5,window=60000,maxPeers=1024,maxConcurrent=2}={}){
 const peers=new Map();let inflight=0;
 function begin(peer){
  const clock=now();
  for(const [key,value] of peers)if(value.until<=clock&&!value.active)peers.delete(key);
  let entry=peers.get(peer);
  if(!entry){if(peers.size>=maxPeers)return null;entry={failures:0,until:clock+window,active:false};peers.set(peer,entry);}
  if(entry.active||inflight>=maxConcurrent||(entry.until>clock&&entry.failures>=limit))return null;
  if(entry.until<=clock){entry.failures=0;entry.until=clock+window;}
  entry.active=true;inflight++;let ended=false;
  return success=>{if(ended)return;ended=true;entry.active=false;inflight--;if(success)peers.delete(peer);else entry.failures++;};
 }
 return {begin};
}
module.exports={createLoginGuard};
