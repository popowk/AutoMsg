'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
test('rule list updates only for visible summary changes, preserving scroll and save status',()=>{
 const start=source.indexOf("let ruleListFingerprint='';"),end=source.indexOf('function ruleGroup(',start);
 assert.ok(start>=0&&end>start);
 const sync=source.slice(source.indexOf("let rulesVersion='',"),source.indexOf("$('rule-sync').onclick="));
 const names=source.slice(source.indexOf('function catalogOnlyRule('),source.indexOf('function matchingRules('));
 const code=names+sync+source.slice(start,end);
 const setup=new Function(`
  let account='A',dirty=false,selectedRuleId='r1',ruleWritePending=false,rules=[{id:'r1',intent:'Buy',keywords:['buy'],enabled:true,mode:'contains',steps:[],reply:'old'}],redraws=0;
  const list={scrollTop:40,children:[],replaceChildren(){redraws++;this.children=[];this.scrollTop=0;},append(row){this.children.push(row);},querySelectorAll(){return this.children;}};
  const controls={'rule-list':list,'rule-count':{},'rule-scope':{},'rule-sync':{},save:{},'rule-save-state':{classList:{toggle(){}}}};
  const accountChoices=[{phone:'A',label:'Alpha'},{phone:'B',label:'Beta'}];
  const $=id=>controls[id],matchingRules=()=>rules,document={activeElement:null},modeNames={contains:'任一关键词'};
  const element=(tag,text,cls)=>({tag,text,cls,dataset:{},append(){},setAttribute(){},focus(){}}),button=()=>element('button');
  ${code}
  return {renderRuleList,rules,list,controls,get:()=>redraws,mark:()=>dirty=true,switchAccount:()=>account='B'};
 `);
 const h=setup();h.renderRuleList();assert.equal(h.get(),1);assert.equal(h.list.scrollTop,40);
 h.rules[0].reply='new reply';h.mark();h.renderRuleList();assert.equal(h.get(),1);assert.equal(h.controls['rule-save-state'].textContent,'有未保存编辑');
 h.rules[0].intent='Purchase';h.renderRuleList();assert.equal(h.get(),2);assert.equal(h.list.scrollTop,40);
 h.rules[0].steps.push({field:'Quantity'});h.renderRuleList();assert.equal(h.get(),3);
 h.switchAccount();h.renderRuleList();assert.equal(h.get(),4);
});

test('the PDF catalog stays available via search or its filter without crowding the main reception rules',()=>{
 const controls={'rule-search':{value:''},'rule-filter':{value:''}};
 const fixtures=[{intent:'Support',keywords:['repair'],mode:'contains',menu:true,enabled:true},
  {intent:'Catalog',keywords:['booklet'],mode:'contains',menu:false,enabled:true},
  {intent:'Catalog',keywords:['actual directory choice'],mode:'contains',menu:true,enabled:true}];
 const code=source.slice(source.indexOf('function catalogOnlyRule('),source.indexOf("let rulesVersion='',"));
 const matching=new Function('$','rules',code+';return matchingRules;')(x=>controls[x],fixtures);
 assert.deepEqual(matching(),[fixtures[0],fixtures[2]]);
 controls['rule-filter'].value='catalog';assert.deepEqual(matching(),[fixtures[1]]);
 controls['rule-filter'].value='';controls['rule-search'].value='产品目录';assert.deepEqual(matching(),[fixtures[1]]);
 controls['rule-search'].value='booklet';assert.deepEqual(matching(),[fixtures[1]]);
});
