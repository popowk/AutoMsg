'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {simulate}=require('../src/reception-tools.cjs');
const {updateQuickSales}=require('../src/sales-templates.js');
const js=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
function part(start,end){
 const a=js.indexOf(start),b=js.indexOf(end,a);assert.ok(a>=0&&b>a);
 return js.slice(a,b);
}
function harness(){
 const rules=updateQuickSales(['Purchase','Distributor','Support'].map((intent,i)=>({
  id:intent,intent,mode:'contains',priority:10,keywords:[['price','quotation'],['distributor'],['password']][i],
  reply:'Follow up',handoff:true,steps:[],completionMediaId:i===2?'':'11111111-1111-4111-8111-111111111111'
 })));
 const calls=[],node=tag=>({
  tag,children:[],textContent:'',setAttribute(k,v){this[k]=v;},
  append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;},
  before(bar){this.bar=bar;},get text(){return [this.textContent,...this.children.map(child=>child.text)].join(' ');}
 });
 const root=node('div'),form={},input={value:' Hello \r\n\n My draft '},phone={value:' +123456789 '},ad={checked:false};
 const controls={'simulate-form':form,'simulation-input':input,'simulation-phone':phone,'simulation-ad':ad,'simulation-single':{},'simulation-ai':{},'simulation-result':root};
 const api=(name,data,query,scope)=>new Promise((resolve,reject)=>{
  assert.equal(name,'simulate');assert.equal(scope,'test');assert.equal(data.rules,rules);
  calls.push({data,reject,finish:()=>resolve({turns:simulate(data.rules,data.messages,data)})});
 });
 const mount=new Function('document','$','api','rules',[
  "let revision=0;const action=fn=>fn,snapshot=()=>({account:'test',revision}),isCurrent=s=>s.revision===revision;",
  part('function element(','function labeled('),part('function entry(','function splitWords('),
  part('const replyLanguages=','const modeNames='),part('function intentReason(',"$('rule-audit').onclick="),
  part("$('simulate-form').onsubmit=",'let heartbeatTimer=null;'),
  'return ()=>{revision++;};'
 ].join('\n'));
 const switchAccount=mount({createElement:node},id=>controls[id],api,rules);
 const buttons=root.bar.children.filter(x=>x.tag==='button');
 return {calls,root,form,input,phone,ad,rules,buttons,switchAccount};
}
test('one-click anonymous cases use current draft rules and the local simulator only',async()=>{
 const h=harness(),before=structuredClone(h.rules);
 assert.equal(h.buttons.length,4);
 for(const [i,b] of h.buttons.entries()){
  assert.equal(b.type,'button');const replay=b.onclick(),call=h.calls[i];
  assert.equal(call.data.phone,'');assert.equal(call.data.advertisement,i<2);
  call.finish();await replay;
  const [summary,...rows]=h.root.children;
  assert.ok(summary.text.includes(b.textContent));assert.equal(rows.length,call.data.messages.length);
  assert.match(rows.at(-1).text,new RegExp('意向：'+['Commercial inquiry','Distributor','Purchase','Support'][i]+' · 模拟回复 · 转人工'));
  if(i===0){
   assert.deepEqual(call.data.messages,['Hi','Yes','For project contract']);
   assert.match(summary.text,/3 轮 · 模拟回复 2 次 · 附件 0 次 · 第 3 轮转人工/);
   assert.match(rows[0].text,/模拟回复 · 不转人工/);
   assert.match(rows[1].text,/Yes.*不回复 · 不转人工.*未重发菜单/);
   assert.match(rows[2].text,/项目合同咨询 · 接待意向：Commercial inquiry/);
   assert.match(rows[2].text,/广告客户说明工程用途.*equipment/);
   assert.doesNotMatch(rows[2].text,/\[附件\]/);
  }
 }
 assert.equal(h.calls.length,4);assert.deepEqual(h.rules,before);
 assert.equal(h.input.value,' Hello \r\n\n My draft ');assert.equal(h.ad.checked,false);assert.equal(h.phone.value,' +123456789 ');
 h.ad.checked=true;
 const manual=h.form.onsubmit(),call=h.calls[4];assert.deepEqual(call.data.messages,['Hello','My draft']);
 assert.equal(call.data.phone,'+123456789');assert.equal(call.data.advertisement,true);
 call.finish();await manual;assert.match(h.root.text,/手动模拟/);
});
test('replay reflects edited rules and ignores stale results and errors across requests or accounts',async()=>{
 const h=harness(),first=h.buttons[0].onclick(),second=h.buttons[1].onclick();
 h.calls[1].finish();await second;const current=h.root.text;
 h.calls[0].finish();await first;assert.equal(h.root.text,current);
 h.rules.length=0;
 const empty=h.buttons[0].onclick();h.calls[2].finish();await empty;
 assert.match(h.root.text,/模拟回复 0 次 · 附件 0 次 · 未转人工/);
 assert.doesNotMatch(h.root.text,/Purchase/);
 const stale=h.buttons[2].onclick();h.switchAccount();h.root.replaceChildren();h.calls[3].reject(Error('old error'));await stale;
 assert.equal(h.root.text,'');
 const failed=h.buttons[0].onclick();h.calls[4].reject(Error('invalid draft'));await assert.rejects(failed,/invalid draft/);
 assert.equal(h.root.text,'');
});
