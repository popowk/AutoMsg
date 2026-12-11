'use strict';
// Cache only fixed SQL text per live connection. Never cache rows or bind values.
const caches=new WeakMap();
function statement(db,sql){
 let cache=caches.get(db);if(!cache){cache=new Map();caches.set(db,cache);}
 let stmt=cache.get(sql);if(!stmt){stmt=db.prepare(sql);if(cache.size>=128)cache.delete(cache.keys().next().value);cache.set(sql,stmt);}
 return stmt;
}
function cachedQuery(db,fn){
 let revision=-1,value;
 return ()=>{
  const current=statement(db,'SELECT total_changes() AS n').get().n;
  if(current!==revision){value=fn();revision=current;}
  return value;
 };
}
module.exports={statement,cachedQuery};
