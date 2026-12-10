'use strict';
// Cache only fixed SQL text per live connection. Never cache rows or bind values.
const caches=new WeakMap();
function statement(db,sql){
 let cache=caches.get(db);if(!cache){cache=new Map();caches.set(db,cache);}
 let stmt=cache.get(sql);if(!stmt){stmt=db.prepare(sql);if(cache.size>=128)cache.delete(cache.keys().next().value);cache.set(sql,stmt);}
 return stmt;
}
module.exports={statement};
