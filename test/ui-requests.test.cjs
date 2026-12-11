'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
const extract=(from,to)=>{const a=source.indexOf(from),b=source.indexOf(to,a);assert.ok(a>=0&&b>a);return source.slice(a,b);};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};

test('inbox discards a response for an outdated search and schedules the current search',async()=>{
 const requests=[],controls={'customer-search':{value:''},'stage-filter':{value:''},'level-filter':{value:''},'unread-only':{checked:false}};
 const code=extract('function inboxQuery(){','async function loadConversation(){');
 const setup=new Function('controls','requests','deferred',`
  let account='A',selectedCustomer='',page=1,refreshing=false,refreshAgain=false,epoch=0,scheduled=0;
  const $=id=>{if(!Object.hasOwn(controls,id))throw Error('Stale request tried rendering '+id);return controls[id];};
  const api=(name,data,query)=>{const d=deferred();requests.push({...d,query});return d.promise;};
  const scheduleRefresh=()=>scheduled++;
  ${code}
  return {loadInbox,select:id=>selectedCustomer=id,get:()=>({page,scheduled,refreshing})};
 `);
 const h=setup(controls,requests,deferred),p=h.loadInbox();controls['customer-search'].value='new';requests[0].resolve({});await p;assert.deepEqual(h.get(),{page:1,scheduled:1,refreshing:false});
 const p2=h.loadInbox();h.select('lid:123456');requests[1].resolve({});await p2;assert.equal(h.get().scheduled,2);
});
test('empty last page automatically moves back without rendering the empty result',async()=>{
 const requests=[],controls={'customer-search':{value:''},'stage-filter':{value:''},'level-filter':{value:''},'unread-only':{checked:false}};
 const code=extract('function inboxQuery(){','async function loadConversation(){');
 const setup=new Function('controls','requests','deferred',`
  let account='A',selectedCustomer='',page=2,refreshing=false,refreshAgain=false,epoch=0,scheduled=0;
  const $=id=>{if(!Object.hasOwn(controls,id))throw Error('Empty page tried rendering '+id);return controls[id];};
  const api=()=>{const d=deferred();requests.push(d);return d.promise;};const scheduleRefresh=()=>scheduled++;
  ${code}
  return {loadInbox,get:()=>({page,scheduled,refreshing})};
 `);
 const h=setup(controls,requests,deferred),p=h.loadInbox();requests[0].resolve({contacts:[]});await p;assert.deepEqual(h.get(),{page:1,scheduled:1,refreshing:false});
});
test('older conversation request cannot render after a later request starts for the same customer',async()=>{
 const requests=[],code=extract('async function loadConversation(){','let searchTimer;');
 const setup=new Function('requests','deferred',`
  let account='A',accountRevision=1,selectedCustomer='12345',conversationRequest=0;
  const api=()=>{const d=deferred();requests.push(d);return d.promise;};
  const $=()=>{throw Error('Outdated conversation tried to render');};
  ${code}
  return {loadConversation,invalidate:()=>conversationRequest++};
 `);
 const h=setup(requests,deferred),first=h.loadConversation(),second=h.loadConversation();requests[0].resolve({});await first;h.invalidate();requests[1].resolve({});await second;
});
