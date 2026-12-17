'use strict';
const languages=['en','zh','ms','id','vi','es','fr','pt','ar','bn','ne'];
const localDigits=s=>String(s??'').replace(/[০-৯०-९٠-٩۰-۹]/gu,c=>String('০১২৩৪৫৬৭৮৯०१२३४५६७८९٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(c)%10));
const norm=s=>localDigits(String(s??'').normalize('NFKC')).trim().toLowerCase();
function validateLocales(input,rule){
 if(input===undefined)return undefined;
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length>languages.length)throw Error('多语言话术无效');
 const result={};
 const text=(s,max)=>{if(typeof s!=='string'||s.length>max)throw Error('多语言话术长度无效');return s.trim();};
 for(const [lang,v] of Object.entries(input)){
  if(!languages.includes(lang)||!v||typeof v!=='object'||Array.isArray(v))throw Error('多语言话术无效');
  const item={};
  for(const [key,max] of [['label',100],['reply',2000],['completion',2000],...(rule.intent==='Support'?[['supportFollowupReply',2000]]:[])])if(v[key]!==undefined){const value=text(v[key],max);if(value)item[key]=value;}
  const steps=v.steps??[];
  if(!Array.isArray(steps)||steps.length>20)throw Error('多语言问答无效');
  const fields=new Set();
  item.steps=[];
  for(const s of steps){
   const step=rule.steps.find(x=>x.field===s?.field);
   if(!step||fields.has(s.field))throw Error('多语言问答字段无效，请检查已修改或删除的步骤');
   fields.add(s.field);const entry={field:s.field};
   if(s.question!==undefined){const q=text(s.question,2000);if(q)entry.question=q;}
   if(s.choices!==undefined&&!Array.isArray(s.choices))throw Error('翻译选项无效');
   if(s.choices?.length){
    if(step.type!=='choice'||!Array.isArray(s.choices)||s.choices.length!==step.choices.length)throw Error('翻译选项数量必须与原选项一致');
    entry.choices=s.choices.map(c=>text(c,120));
    if(entry.choices.some(c=>!c)||new Set(entry.choices.map(norm)).size!==entry.choices.length)throw Error('翻译选项无效');
   }
   if(entry.question||entry.choices)item.steps.push(entry);
  }
  if(Object.keys(item).length>1||item.steps.length)result[lang]=item;
 }
 return Object.keys(result).length?result:undefined;
}
const variant=(rule,lang)=>rule?.locales?.[lang]||{};
const localized=(rule,lang,key)=>variant(rule,lang)[key]||rule?.[key]||'';
function localStep(rule,step,lang){const s=variant(rule,lang).steps?.find(x=>x.field===step.field);return {...step,question:s?.question||step.question,choices:s?.choices||step.choices};}
function choiceValue(rule,step,body,lang,previous){
 const v=norm(body),numeric=/^\d{1,2}$/.test(v)?step.choices[Number(v)-1]:null;
 if(numeric)return numeric;
 const displayed=localStep(rule,step,previous||lang).choices||[];
 const shown=displayed.findIndex(name=>norm(name)===v);
 if(shown>=0)return step.choices[shown];
 const hits=new Set();
 for(const l of new Set([...languages,undefined])){
  const names=localStep(rule,step,l).choices||[];
  names.forEach((name,i)=>{if(norm(name)===v)hits.add(step.choices[i]);});
 }
 return hits.size===1?[...hits][0]:null;
}
module.exports={languages,localDigits,validateLocales,localized,localStep,choiceValue};
