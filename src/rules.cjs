'use strict';
const {validateFlow,start}=require('./flows.cjs');
const {validateSchedule,active:inSchedule}=require('./reply-policy.cjs');
const mediaIds=r=>[r.mediaId,r.completionMediaId,...(r.steps||[]).map(s=>s.mediaId)].filter(Boolean);
function normalize(s) { return String(s ?? '').normalize('NFKC').toLowerCase().trim(); }
function matchIntent(message, rules = [], {first=false,clock=Date.now()}={}) {
  const input = normalize(message);
  const active=[...rules].filter(r=>r.enabled!==false&&inSchedule(r.schedule,clock)).sort((a,b)=>b.priority-a.priority);
  const result=r=>({id:r.id,intent:r.intent,reply:r.reply,level:r.level||'normal'});
  for (const rule of active.filter(r=>!['fallback','welcome'].includes(r.mode))) {
    const terms = rule.keywords.map(normalize).filter(Boolean);
    const exclusions=(rule.exclusions||[]).map(normalize).filter(Boolean);
    if(exclusions.some(t=>input.includes(t)))continue;
    const matches=t=>rule.mode==='exact'?input===t:input.includes(t);
    if (terms.length && (rule.mode==='all'?terms.every(matches):terms.some(matches))) {
      return result(rule);
    }
  }
  const fallback=(first&&active.find(r=>r.mode==='welcome'))||active.find(r=>r.mode==='fallback');
  return fallback&&input?result(fallback):null;
}
function validateRules(rules) {
  if (!Array.isArray(rules) || rules.length > 500) throw Error('无效规则列表');
  const ids = new Set(),special=new Set();
  return rules.map(r => {
    if (!r || typeof r.id !== 'string' || !r.id || ids.has(r.id) || typeof r.intent !== 'string' ||
        !r.intent.trim() || !Array.isArray(r.keywords) || (!r.keywords.length&&!['welcome','fallback'].includes(r.mode)) ||
        r.keywords.some(k => typeof k !== 'string' || !normalize(k)) ||
        typeof r.reply !== 'string' || !['exact','contains','all','welcome','fallback'].includes(r.mode) ||
        !Number.isSafeInteger(r.priority)) throw Error('无效规则');
    const exclusions=r.exclusions??[];
    if(!Array.isArray(exclusions)||exclusions.length>100||exclusions.some(k=>typeof k!=='string'||!normalize(k)))throw Error('无效排除词');
    if(['welcome','fallback'].includes(r.mode)){if(special.has(r.mode))throw Error('欢迎及默认规则各只能有一条');special.add(r.mode);}
    const mediaId=r.mediaId??'';
    if(typeof mediaId!=='string'||(mediaId&&!/^[0-9a-f-]{36}$/.test(mediaId))||(mediaId&&r.reply.length>1024))throw Error('附件说明最多 1024 字符');
    ids.add(r.id);
    const rule={...validateFlow(r),schedule:validateSchedule(r.schedule),id:r.id,mediaId,intent:r.intent,keywords:r.keywords,exclusions,reply:r.reply,mode:r.mode,priority:r.priority,enabled:r.enabled !== false};
    const first=start(rule,0,'validation');if(first.mediaId&&first.reply.length>1024)throw Error('首轮附件说明超过 1024 字符');if(rule.mediaId&&rule.steps[0]?.mediaId)throw Error('首轮只能选择一个附件');return rule;
  });
}
module.exports = {matchIntent, validateRules, mediaIds};
