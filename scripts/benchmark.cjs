'use strict';
const {performance}=require('node:perf_hooks'),assert=require('node:assert/strict');
const {compileRules,matchIntent}=require('../src/rules.cjs');
const {DatabaseSync}=require('node:sqlite'),{statement}=require('../src/sql.cjs');
const rules=Array.from({length:500},(_,i)=>({id:String(i),intent:'intent'+i,reply:'reply',mode:'contains',priority:i,keywords:['keyword-'+i+'-end'],exclusions:['ignore']}));
const inputs=Array.from({length:5000},(_,i)=>'keyword-'+(i%500)+'-end');
const compiled=compileRules(rules);
function measure(fn){const start=performance.now();for(const value of inputs)fn(value);return +(performance.now()-start).toFixed(2);}
for(const input of inputs.slice(0,500))assert.deepEqual(compiled.match(input),matchIntent(input,rules));
const cold=measure(x=>matchIntent(x,rules)),cached=measure(x=>compiled.match(x));
const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE sample(id INTEGER PRIMARY KEY); INSERT INTO sample VALUES(1)');
const uncached=measure(()=>db.prepare('SELECT id FROM sample WHERE id=?').get(1)),prepared=measure(()=>statement(db,'SELECT id FROM sample WHERE id=?').get(1));db.close();
console.log(JSON.stringify({iterations:inputs.length,ruleCount:rules.length,ruleCompileEachMs:cold,ruleReuseMs:cached,ruleSpeedup:+(cold/Math.max(cached,0.001)).toFixed(2),sqlPrepareEachMs:uncached,sqlReuseMs:prepared},null,2));
