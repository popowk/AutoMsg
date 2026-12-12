'use strict';
const {start,advance}=require('./flows.cjs');
const {active:inSchedule}=require('./reply-policy.cjs');
const norm=s=>String(s??'').normalize('NFKC').trim().toLowerCase();
const label=r=>String(r.intent||'').replace(/[\r\n\t]+/g,' ').trim().slice(0,100);
const special=r=>['welcome','fallback'].includes(r.mode);
function eligible(rule,clock){return !!rule&&rule.enabled!==false&&rule.menu!==false&&!special(rule)&&inSchedule(rule.schedule,clock);}
function directory(matcher,clock,ids=null){
 const seen=new Set(),items=[];
 for(const rule of matcher.menu(clock)){
  if(ids&&!ids.has(rule.id))continue;
  const name=label(rule),key=norm(name);if(!key||seen.has(key))continue;
  seen.add(key);items.push({id:rule.id,label:name});if(items.length===20)break;
 }
 return items;
}
function guide(matcher,clock,account,retry=false,candidates=null){
 const ids=candidates&&new Set(candidates.map(r=>r.id)),filtered=ids?directory(matcher,clock,ids):[];
 const items=filtered.length>=2?filtered:directory(matcher,clock);if(!items.length)return null;
 const welcome=matcher.welcome(clock),intro=String(welcome?.reply||'Hello! How can we help you?').trim().slice(0,1200);
 const list=items.map((item,i)=>(i+1)+'. '+item.label).join('\n');
 const reply=[candidates?'Which of these best describes what you need?':retry?'Please choose an available option.':intro,list,'Reply with a number or tell us what you need.'].join('\n\n');
 return {rule:{intent:'业务目录'},match:{intent:'业务目录',reply},plan:{reply,mediaId:'',state:{menu:items,account,expires:clock+30*60000},fields:[],done:false,handoff:false,menu:true}};
}
function routeIntent(matcher,message,{state=null,first=false,clock=Date.now(),account}={}){
 const valid=state&&state.account===account&&clock<state.expires;
 const current=valid&&!state.menu?matcher.find(state.ruleId):null;
 const continuation=current?advance(current,state,message,clock):null;
 if(continuation)return {rule:current,match:{id:current.id,intent:current.intent,reply:current.reply},plan:continuation,reason:{kind:'flow'}};
 const choose=(rule,reason)=>({rule,match:{id:rule.id,intent:rule.intent,reply:rule.reply},plan:start(rule,clock,account),reason});
 const input=norm(message);
 const waiting=valid&&Array.isArray(state.menu);
 if(waiting){
  const n=/^\d{1,2}$/.test(input)?Number(input):null;
  const entry=n!==null?state.menu[n-1]:state.menu.find(x=>norm(x.label)===input);
  if(entry){
   const rule=matcher.find(entry.id);
   if(eligible(rule,clock)&&label(rule)===entry.label)return choose(rule,{kind:'selection'});
   return guide(matcher,clock,account,true);
  }
  if(n!==null)return guide(matcher,clock,account,true);
 }
 const decision=matcher.decide(message,clock);
 if(decision.match)return choose(matcher.find(decision.match.id),{kind:'match',evidence:decision.evidence});
 if(decision.candidates.length){const route=guide(matcher,clock,account,false,decision.candidates);return route?{...route,reason:{kind:'conflict',candidates:decision.candidates.slice(0,20).map(label)}}:null;}
 if(input&&(first||waiting)){
  const menu=guide(matcher,clock,account,waiting);
  if(menu)return {...menu,reason:{kind:'directory'}};
 }
 const fallback=matcher.match(message,{first,clock}),rule=matcher.find(fallback?.id);
 return rule?choose(rule,{kind:'fallback'}):null;
}
// Images never supply fabricated answers to a question or start a rule by themselves.
function imageTextRoute(matcher,message,options){
 const {state,clock=Date.now(),account}=options,valid=state&&state.account===account&&clock<state.expires;
 if(valid&&!state.menu){
  const current=matcher.find(state.ruleId),continuation=current?advance(current,state,message,clock):null;
  if(continuation)return {rule:current,match:{id:current.id,intent:current.intent,reply:current.reply},plan:continuation};
 }
 const input=norm(message);
 if(!input)return null;
 if(valid&&Array.isArray(state.menu)&&( /^\d{1,2}$/.test(input)||state.menu.some(x=>norm(x.label)===input)))return routeIntent(matcher,message,options);
 const decision=matcher.decide(message,clock);
 return decision.match||decision.candidates.length?routeIntent(matcher,message,options):null;
}
function routeImage(matcher,message,options,category='unknown'){
 const direct=imageTextRoute(matcher,message,options);if(direct)return direct;
 const {clock=Date.now(),account}=options,items=directory(matcher,clock);
 const intro=category==='technical_issue'?'Thank you for the image. Do you need technical support or product information?':category==='product'?'Thank you for the product image. Would you like a quote or other product information?':'Thank you for sharing the image. How can we help you?';
 const reply=[intro,...(items.length?[items.map((item,i)=>(i+1)+'. '+item.label).join('\n'),'Reply with a number or tell us what you need.']:['Please tell us what you need.'])].join('\n\n');
 return {rule:{intent:'业务目录'},match:{intent:'业务目录',reply},plan:{reply,mediaId:'',state:items.length?{menu:items,account,expires:clock+30*60000}:null,fields:[],done:false,handoff:false,menu:true}};
}
module.exports={routeIntent,directory,imageTextRoute,routeImage};
