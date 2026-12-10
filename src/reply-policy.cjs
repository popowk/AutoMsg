'use strict';
function validateSchedule(s){
 if(!s||s.mode==='any')return {mode:'any'};
 if(!['inside','outside'].includes(s.mode)||typeof s.zone!=='string'||s.zone.length>80||!Array.isArray(s.days)||!s.days.length||s.days.some(d=>!Number.isInteger(d)||d<0||d>6)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.start)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.end)||s.start===s.end)throw Error('工作时间无效');
 try{new Intl.DateTimeFormat('en-US',{timeZone:s.zone});}catch{throw Error('时区无效');}
 return {mode:s.mode,zone:s.zone,days:[...new Set(s.days)],start:s.start,end:s.end};
}
const formatters=new Map();
function formatter(zone){let f=formatters.get(zone);if(!f){f=new Intl.DateTimeFormat('en-US',{timeZone:zone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});if(formatters.size>=64)formatters.delete(formatters.keys().next().value);formatters.set(zone,f);}return f;}
function active(schedule,clock=Date.now()){
 if(!schedule||schedule.mode==='any')return true;
 const parts=Object.fromEntries(formatter(schedule.zone).formatToParts(clock).map(x=>[x.type,x.value]));
 const day=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(parts.weekday),time=parts.hour+':'+parts.minute;
 const inside=schedule.start<schedule.end?schedule.days.includes(day)&&time>=schedule.start&&time<schedule.end:(schedule.days.includes(day)&&time>=schedule.start)||(schedule.days.includes((day+6)%7)&&time<schedule.end);
 return schedule.mode==='inside'?inside:!inside;
}
function renderReply(text,{name='',phone='',fields=[]}={}){
 const values=new Map([['name',String(name)],['phone',String(phone)]]);
 for(const f of fields)if(f&&typeof f.field==='string'&&typeof f.value==='string')values.set('field:'+f.field,f.value);
 return String(text||'').replace(/\{\{([^{}\r\n]{1,80})\}\}/g,(match,key)=>values.get(key.trim())??match);
}
module.exports={validateSchedule,active,renderReply};
