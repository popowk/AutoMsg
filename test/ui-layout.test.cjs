'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../src',file),'utf8');
test('dashboard redesign preserves unique controls and navigation targets',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(new Set(ids).size,ids.length);
 for(const m of js.matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.includes(m[1]),'Missing control '+m[1]);
 const tabs=[...html.matchAll(/data-tab="([^"]+)"/g)].map(m=>m[1]).sort();
 const panels=[...html.matchAll(/data-panel="([^"]+)"/g)].map(m=>m[1]).sort();
 assert.deepEqual(tabs,panels);
 assert.deepEqual(tabs,['accounts','inbox','media','overview','rules','settings']);
 assert.match(css,/prefers-color-scheme:dark/);
 assert.match(css,/prefers-reduced-motion:reduce/);
 assert.match(css,/max-width:760px/);
 assert.match(html,/id="theme-mode"/);
});

test('intent rules use selected editor and local draft simulation',()=>{
 const html=read('index.html'),js=read('ui.js'),css=read('ui.css');
 assert.match(html,/class="rules-workspace"/);
 assert.match(html,/id="rule-list"/);
 assert.match(html,/id="rule-save-state"/);
 assert.match(js,/let selectedRuleId=/);
 assert.match(js,/const i=rules.findIndex\(r=>r.id===selectedRuleId\)/);
 assert.match(js,/api\('simulate',\{rules,messages:\[\$\('message'\).value\]\}\)/);
 assert.match(css,/\.rules-workspace\{display:grid/);
 assert.match(css,/max-width:900px/);
});
