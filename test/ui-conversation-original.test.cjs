'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8').replace(/\r\n/g,'\n');
const code=source.slice(source.indexOf('function cancelConversationCopy(){'),source.indexOf("tab('inbox');\nfunction pendingNotificationTarget(){"));
function setup({clipboardFails=false,fallback=false,response}={}){
 const events=[],dialog={open:false,showModal(){this.open=true;},close(){this.open=false;}},field={value:'',focus(){},select(){}};
 const controls={'copy-conversation':{},'copy-conversation-dialog':dialog,'copy-conversation-text':field,'dashboard':{},'conversation':{},error:{}};
 const navigator={clipboard:{async writeText(text){if(clipboardFails)throw Error();events.push(['clipboard',text]);}}};
 const document={activeElement:null,createElement:()=>({select(){},remove(){}}),body:{append(){}},execCommand:()=>fallback};
 const api=async(...args)=>{events.push(args);return response??{text:'客户：Hi\n\n我方：Hello',count:2};};
 const bind=new Function('controls','navigator','document','api',`
  const $=id=>controls[id],action=fn=>fn,activePanel=()=>'inbox',snapshot=()=>({account:'account',revision:1}),isCurrent=()=>true;
  let selectedCustomer='customer',conversationCopyEpoch=0;
  ${code}
  return {click:controls['copy-conversation'].onclick,cancel:cancelConversationCopy,switchCustomer(){cancelConversationCopy();selectedCustomer='different';}};
 `);
 return {...bind(controls,navigator,document,api),controls,dialog,field,events};
}
test('clipboard copies original text without sending or touching pending draft',async()=>{
 const h=setup();await h.click();
 assert.deepEqual(h.events,[['conversation-original',undefined,{phone:'customer'},'account'],['clipboard','客户：Hi\n\n我方：Hello']]);
 assert.equal(h.controls.error.textContent,'已复制 2 条对话原文');
});
test('switching customer while fetching prevents stale clipboard writes',async()=>{
 let resolve;const h=setup({response:new Promise(r=>resolve=r)}),pending=h.click();
 h.switchCustomer();resolve({text:'Old customer',count:1});await pending;
 assert.equal(h.events.length,1);
 assert.equal(h.dialog.open,false);
});
test('clipboard denial shows selectable text, which clears on close or navigation',async()=>{
 const h=setup({clipboardFails:true});await h.click();
 assert.equal(h.dialog.open,true);assert.match(h.field.value,/Hello/);
 h.dialog.onclose();assert.equal(h.field.value,'');
 h.cancel();assert.equal(h.dialog.open,false);
 assert.equal(h.controls['copy-conversation'].disabled,false);
});
