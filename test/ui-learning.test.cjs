'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const js=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
function harness(role='admin'){
 function element(tag,text='',cls=''){
  return {tag,textContent:text,className:cls,children:[],value:'',setAttribute(k,v){this[k]=v;},
   append(...nodes){this.children.push(...nodes);},replaceChildren(...nodes){this.children=nodes;},
   querySelectorAll(){return this.children;},reset(){},showModal(){this.open=true;},close(){this.open=false;this.onclose?.();}};
 }
 const controls=new Map(),$=id=>{if(!controls.has(id))controls.set(id,element(id));return controls.get(id);};
 const calls=[],scope={account:'test',revision:1};
 const api=(name,data,query,account)=>new Promise(resolve=>calls.push({name,data,query,account,resolve}));
 const ui=new Function('$','api','scope','signedUser','element',[
  "const action=fn=>fn,admin=()=>true,snapshot=()=>({...scope}),isCurrent=s=>s.revision===scope.revision,archivedAccount=false,activePanel=()=>scope.panel||'learning',selectedCustomer='test-phone',beijingTime=String,replyLanguages=[];",
  "const button=(t,onclick)=>({...element('button',t),onclick}),labeled=(block,label,node)=>block.append(node),options=(node,items,value)=>Object.assign(node,{value,items});",
  js.slice(js.indexOf('const learningUI=(()=>{')),'return learningUI;'
 ].join('\n'))($,api,scope,{role},element);
 return {$,ui,scope,calls};
}
const item={id:'customer-message',phone:'test-phone',received:123,text:'Product fitting advice',language:'en',revision:''};
const page={counts:{},summary:{total:0},items:[item],page:1};
test('stale review responses are discarded and history selections require explicit administrator consent',async()=>{
 const {$,ui,scope,calls}=harness();
 const stale=ui.open();scope.revision++;ui.clear();calls[0].resolve(page);await stale;
 assert.equal($('learn-results').children.length,0);
 const load=ui.open('all');calls[1].resolve(page);await load;
 const checkbox=$('learn-results').children[0].children[0];checkbox.checked=true;checkbox.onchange();
 $('learn-selected').onclick();assert.equal($('learn-dialog').open,true);
 assert.equal($('learn-mode').value,'labeled');assert.equal($('learn-consent').required,false);
 $('learn-mode').value='active';$('learn-mode').onchange();assert.equal($('learn-consent').required,true);assert.equal($('learn-consent').checked,false);
 const [meta,textarea,select]=$('learn-fields').children[0].children;
 assert.ok(meta);select.value='support';$('learn-consent').checked=true;textarea.oninput();assert.equal($('learn-consent').checked,false);
 $('learn-consent').checked=true;
 const save=$('learn-form').onsubmit({preventDefault(){}});
 assert.equal(calls[2].name,'intent-learning');assert.equal(calls[2].data.items[0].consent,true);assert.equal(calls[2].data.items[0].label,'support');
 calls[2].resolve({saved:1});await new Promise(r=>setImmediate(r));calls[3].resolve(page);await save;
 assert.equal($('learn-dialog').open,false);
});
test('operators submit only the assigned incoming ID and label for review',async()=>{
 const {$,scope,calls,ui}=harness('operator');scope.panel='inbox';
 await ui.correct({id:item.id,phone:item.phone,body:'Product fitting'});
 assert.equal($('learn-admin').hidden,true);
 $('learn-fields').children[0].children[1].value='purchase';
 const request=$('learn-form').onsubmit({preventDefault(){}});
 assert.equal(calls[0].name,'intent-propose');assert.deepEqual(calls[0].data,{id:item.id,phone:item.phone,label:'purchase'});
 calls[0].resolve({saved:1});await request;assert.equal(calls.length,1);
});

test('priority review shows the filter, scope and reason, and retains explicit label consent',async()=>{
 const {$,ui,calls}=harness();
 const req=ui.open('queue');
 assert.equal(calls[0].query.view,'priority');
 calls[0].resolve({...page,items:[{...item,reviewReason:'uncertain',repeatCount:3}],review:{days:7,total:1,customers:1,scanned:50,repeats:2,capped:false}});
 await req;
 assert.match($('learn-status').textContent,/50 条.*1 条.*1 位.*2 条/);
 const line=$('learn-results').children[0],tags=line.children[1].children[0].children;
 assert.ok(tags.some(t=>t.textContent==='模型未判定'));assert.ok(tags.some(t=>t.textContent.includes('重复 3 次')));
 const check=line.children[0];check.checked=true;check.onchange();$('learn-selected').onclick();
 assert.equal($('learn-mode').value,'labeled');assert.equal($('learn-consent').checked,false);
 assert.equal(calls.length,1);
});
