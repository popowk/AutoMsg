'use strict';
const number=id=>typeof id==='string'&&/^\d{5,20}$/.test(id);
const lid=id=>typeof id==='string'&&/^lid:\d{5,25}$/.test(id);
function toJid(id,domain){return number(id)?id+'@'+domain:lid(id)?id.slice(4)+'@lid':'';}
function fromJid(value,domain){
 if(typeof value!=='string')return '';
 const [id,host,extra]=value.split('@');if(extra!==undefined)return '';
 return host===domain&&number(id)?id:host==='lid'&&lid('lid:'+id)?'lid:'+id:'';
}
module.exports={number,lid,toJid,fromJid};
