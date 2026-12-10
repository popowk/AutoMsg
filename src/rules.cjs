'use strict';
const {validateFlow}=require('./flows.cjs');
function normalize(s) { return String(s ?? '').normalize('NFKC').toLowerCase().trim(); }
function matchIntent(message, rules = []) {
  const input = normalize(message);
  for (const rule of [...rules].filter(r => r.enabled !== false).sort((a,b) => b.priority - a.priority)) {
    const terms = rule.keywords.map(normalize).filter(Boolean);
    const exclusions=(rule.exclusions||[]).map(normalize).filter(Boolean);
    if(exclusions.some(t=>input.includes(t)))continue;
    const matches=t=>rule.mode==='exact'?input===t:input.includes(t);
    if (terms.length && (rule.mode==='all'?terms.every(matches):terms.some(matches))) {
      return { id: rule.id, intent: rule.intent, reply: rule.reply, level:rule.level||'normal' };
    }
  }
  return null;
}
function validateRules(rules) {
  if (!Array.isArray(rules) || rules.length > 500) throw Error('无效规则列表');
  const ids = new Set();
  return rules.map(r => {
    if (!r || typeof r.id !== 'string' || !r.id || ids.has(r.id) || typeof r.intent !== 'string' ||
        !r.intent.trim() || !Array.isArray(r.keywords) || !r.keywords.length ||
        r.keywords.some(k => typeof k !== 'string' || !normalize(k)) ||
        typeof r.reply !== 'string' || !['exact','contains','all'].includes(r.mode) ||
        !Number.isSafeInteger(r.priority)) throw Error('无效规则');
    const exclusions=r.exclusions??[];
    if(!Array.isArray(exclusions)||exclusions.length>100||exclusions.some(k=>typeof k!=='string'||!normalize(k)))throw Error('无效排除词');
    ids.add(r.id);
    return {...validateFlow(r),id:r.id,intent:r.intent,keywords:r.keywords,exclusions,reply:r.reply,mode:r.mode,priority:r.priority,enabled:r.enabled !== false};
  });
}
module.exports = {matchIntent, validateRules};
