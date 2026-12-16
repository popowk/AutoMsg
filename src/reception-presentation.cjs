'use strict';
const {languages}=require('./localization.cjs');
const fields=Object.freeze(['welcome','prompt','invalid','email','website','headquarters','contact_details','support_contact','local_unknown','local_known','commercial','shipping','technical_parameters']);
function validatePresentation(input,rules){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['order','locales'].includes(k)))throw Error('接待菜单设置无效');
 const {order=[],locales={}}=input;
 if(!Array.isArray(order)||order.length>200||!locales||typeof locales!=='object'||Array.isArray(locales)||Object.keys(locales).length>languages.length)throw Error('接待菜单设置无效');
 const known=new Set(rules.filter(r=>!['welcome','fallback'].includes(r.mode)).map(r=>r.id)),seen=new Set();
 const result={order:[],locales:{}};
 for(const id of order){
  if(typeof id!=='string'||!id||id.length>512||seen.has(id))throw Error('目录排序无效');
  seen.add(id);if(known.has(id))result.order.push(id);
 }
 for(const [lang,items] of Object.entries(locales)){
  if(!languages.includes(lang)||!items||typeof items!=='object'||Array.isArray(items)||Object.keys(items).length>fields.length)throw Error('接待语言无效');
  const values={};
  for(const [field,value] of Object.entries(items)){
   if(!fields.includes(field)||typeof value!=='string'||value.length>(['welcome','prompt','invalid'].includes(field)?1000:2000))throw Error('回复文案无效或过长');
   if(value.trim())values[field]=value.trim();
  }
  if(Object.keys(values).length)result.locales[lang]=values;
 }
 return result;
}
const receptionText=(settings,lang,key,fallback)=>settings?.locales?.[lang]?.[key]||fallback;
const specialField=(kind,intent)=>kind==='special_followup'?(intent==='Shipping inquiry'?'shipping':intent==='Commercial inquiry'?'commercial':''):kind;
module.exports={fields,validatePresentation,receptionText,specialField};
