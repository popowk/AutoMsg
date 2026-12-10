'use strict';
function normalize(s) { return String(s ?? '').normalize('NFKC').toLowerCase().trim(); }
function matchIntent(message, rules = []) {
  const input = normalize(message);
  for (const rule of [...rules].filter(r => r.enabled !== false).sort((a,b) => b.priority - a.priority)) {
    const terms = rule.keywords.map(normalize).filter(Boolean);
    if (terms.some(t => rule.mode === 'exact' ? input === t : input.includes(t))) {
      return { id: rule.id, intent: rule.intent, reply: rule.reply };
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
        typeof r.reply !== 'string' || !['exact','contains'].includes(r.mode) ||
        !Number.isSafeInteger(r.priority)) throw Error('无效规则');
    ids.add(r.id);
    return {id:r.id,intent:r.intent,keywords:r.keywords,reply:r.reply,mode:r.mode,priority:r.priority,enabled:r.enabled !== false};
  });
}
module.exports = {matchIntent, validateRules};
