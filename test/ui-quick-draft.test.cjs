'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
function setup(){
 const a=source.indexOf('function localizedQuickSuggestions(rules,customer){'),b=source.indexOf('async function loadLogSettings(){',a);assert.ok(a>=0&&b>a);
 return new Function('structuredClone',`
 let account='A',revision=0,quickItems=[],rules=[],selectedCustomer='',panel='inbox',calls=[],saveError=false,loadDeferred=null;
 const stored={A:[{id:'a',title:'Hello',body:'Original'}],B:[{id:'b',title:'Other',body:'Other'}]};
 const controls=new Map(),$=id=>{if(!controls.has(id))controls.set(id,{value:'',children:[],open:false,disabled:false,inert:false,replaceChildren(...c){this.children=c;},add(c){this.children.push(c);},showModal(){if(this.open)throw Error('duplicate modal');this.open=true;},close(){this.open=false;}});return controls.get(id);};
 const snapshot=()=>({account,revision}),isCurrent=s=>s.account===account&&s.revision===revision,activePanel=()=>panel,action=fn=>fn;
 const api=async(name,data,params,scope)=>{calls.push({name,data,scope});if(data){if(saveError)throw Error('save failed');stored[scope]=structuredClone(data.items);return {};}if(loadDeferred)await loadDeferred;return {items:structuredClone(stored[scope])};};
 const Option=function(text,value){this.text=text;this.value=value;},hasReplyDraft=()=>false,confirm=()=>true,newId=()=>'new';
 const entry=(root)=>{const row={append(){}};root.children.push(row);return row;},field=()=>{},button=()=>({});
 const replyLanguages=[['en','English'],['bn','বাংলা'],['ne','नेपाली']],element=()=>({}),options=(el,items,value)=>Object.assign(el,{items,value}),labeled=()=>{};
 ${source.slice(a,b)}
 return {$,calls,stored,items:()=>quickItems,draft:()=>quickDraft,loadQuick,customer:c=>{selectedCustomer=c.phone;$('quick-select').customerContext={account,customer:c};refreshQuickOptions();},change:()=>{account='B';revision++;},setError:v=>saveError=v,delay:p=>loadDeferred=p};
 `)(structuredClone);
}
test('cancel and Escape discard quick reply edits without changing live phrases or fetching again',async()=>{
 const h=setup();await h.$('edit-quick').onclick();assert.equal(h.$('quick-dialog').open,true);
 h.draft()[0].body='Unsaved';h.$('quick-add').onclick();assert.equal(h.items().length,1);assert.equal(h.items()[0].body,'Original');
 h.$('quick-dialog').oncancel({preventDefault(){}});assert.equal(h.draft(),null);assert.equal(h.$('quick-dialog').open,false);assert.equal(h.calls.length,1);
 h.$('quick-select').value='a';h.$('quick-select').onchange();assert.equal(h.$('manual-text').value,'Original');
});
test('failed quick reply save preserves draft; successful save reloads only the captured account',async()=>{
 const h=setup();await h.$('edit-quick').onclick();h.draft()[0].body='Updated';h.setError(true);
 await assert.rejects(h.$('quick-save').onclick(),/save failed/);assert.equal(h.draft()[0].body,'Updated');assert.equal(h.items()[0].body,'Original');assert.equal(h.$('quick-dialog').inert,false);
 h.setError(false);await h.$('quick-save').onclick();assert.equal(h.items()[0].body,'Updated');assert.equal(h.draft(),null);assert.equal(h.$('quick-dialog').open,false);assert.ok(h.calls.every(c=>c.scope==='A'));
});
test('late quick reply request cannot open editor after an account switch',async()=>{
 const h=setup();let release;h.delay(new Promise(r=>release=r));const p=h.$('edit-quick').onclick();h.change();release();await p;assert.equal(h.$('quick-dialog').open,false);assert.equal(h.draft(),null);assert.equal(h.$('edit-quick').disabled,false);
});


test('matching language is prioritized without hiding universal or other replies',async()=>{
 const h=setup();h.stored.A=[{id:'a',title:'English',body:'English',language:'en'},{id:'b',title:'Universal',body:'Universal'},{id:'c',title:'Bengali',body:'বাংলা',language:'bn'}];
 await h.loadQuick();h.customer({phone:'123',language:'bn'});
 assert.deepEqual(h.$('quick-select').quickChoices.map(x=>x.id),['c','b','a']);
 h.customer({phone:'456',language:'en'});
 assert.deepEqual(h.$('quick-select').quickChoices.map(x=>x.id),['a','b','c']);
 h.$('quick-select').value='a';h.$('quick-select').onchange();assert.equal(h.$('manual-text').value,'English');
});
