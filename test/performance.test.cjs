'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compileRules,matchIntent}=require('../src/rules.cjs'),{DatabaseSync}=require('node:sqlite'),{statement}=require('../src/sql.cjs');
test('compiled match preserves ranking, exclusions, schedule and special rule behavior',()=>{
 const rules=[{id:'a',mode:'contains',keywords:['ＰＲＩＣＥ'],priority:10,exclusions:['no'],schedule:{mode:'inside',zone:'UTC',days:[1],start:'09:00',end:'18:00'}},{id:'b',mode:'exact',keywords:['price'],priority:1},{id:'c',mode:'welcome',keywords:[],priority:1},{id:'d',mode:'fallback',keywords:[],priority:1}];
 const compiled=compileRules(rules),inside=Date.parse('2026-12-07T10:00:00Z'),outside=Date.parse('2026-12-07T20:00:00Z');
 for(const [message,clock,first,id] of [['PRICE',inside,false,'a'],['price',outside,false,'b'],['no price',inside,false,'d'],['hello',inside,true,'c'],['hello',inside,false,'d'],['',inside,true,undefined]]){
  assert.equal(compiled.match(message,{clock,first})?.id,id);assert.deepEqual(compiled.match(message,{clock,first}),matchIntent(message,rules,{clock,first}));
 }
 assert.equal(compiled.find('b'),rules[1]);
});
test('cached statements bind fresh parameters and remain connection scoped',()=>{
 const a=new DatabaseSync(':memory:'),b=new DatabaseSync(':memory:');
 try{const sql='SELECT ? AS value';assert.equal(statement(a,sql),statement(a,sql));assert.notEqual(statement(a,sql),statement(b,sql));assert.equal(statement(a,sql).get('first').value,'first');assert.equal(statement(a,sql).get('second').value,'second');}finally{a.close();b.close();}
});


test('statement cache retains frequently used statements across one-off queries',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  const hot=statement(db,'SELECT ? AS hot'),cold=statement(db,'SELECT ? AS cold');
  for(let i=0;i<160;i++){statement(db,'SELECT '+i+' AS unique_value');assert.equal(statement(db,'SELECT ? AS hot'),hot);}
  assert.notEqual(statement(db,'SELECT ? AS cold'),cold);
  assert.equal(hot.get('fresh').hot,'fresh');
 }finally{db.close();}
});
