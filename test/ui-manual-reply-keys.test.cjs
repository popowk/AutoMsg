'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const js=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8');
const composer=js.slice(js.indexOf('function bindManualReplyKeys('),js.indexOf('function action('));
function setup(){
 const input=new EventTarget(),send={disabled:false},submitted=[];
 const form={hidden:false,inert:false,querySelector:selector=>{
  assert.equal(selector,'button[type="submit"]');return send;
 },requestSubmit:button=>submitted.push(button)};
 vm.runInNewContext(composer,{$:id=>({'manual-text':input,'manual-form':form})[id]});
 const fire=(type,fields={})=>{const e=Object.assign(new Event(type,{cancelable:true}),fields);input.dispatchEvent(e);return e;};
 const enter=fields=>fire('keydown',{key:'Enter',...fields});
 return {enter,fire,submitted,form,send};
}
test('committed text sends through the real composer form and submit control',()=>{
 const {enter,submitted,send}=setup();
 assert.ok(enter().defaultPrevented);
 assert.deepEqual(submitted,[send]);
 assert.match(html,/<form id="manual-form">[^]*?<button id="manual-send" type="submit"[^>]*>发送<\/button><\/div><\/form>/);
});
test('Chinese IME commits candidate text without sending, then next Enter sends once',()=>{
 const {enter,fire,submitted}=setup();
 fire('compositionstart');
 assert.equal(enter().defaultPrevented,false);
 assert.equal(enter({isComposing:true,keyCode:229}).defaultPrevented,false);
 assert.equal(submitted.length,0);
 fire('compositionend',{data:'Hello'});
 assert.equal(enter({keyCode:229}).defaultPrevented,false);
 assert.equal(submitted.length,0);
 assert.ok(enter({keyCode:13}).defaultPrevented);
 assert.equal(submitted.length,1);
});
test('IME flags work without composition events and blur clears stale composition',()=>{
 const {enter,fire,submitted}=setup();
 assert.equal(enter({isComposing:true}).defaultPrevented,false);
 fire('compositionstart');
 fire('blur');
 enter();
 assert.equal(submitted.length,1);
});
test('modifiers preserve normal editing, repeat and unavailable send never submit',()=>{
 const {enter,fire,submitted,form,send}=setup();
 for(const key of ['shiftKey','ctrlKey','altKey','metaKey'])assert.equal(enter({[key]:true}).defaultPrevented,false);
 fire('keydown',{key:'a'});
 assert.ok(enter({repeat:true}).defaultPrevented);
 form.hidden=true;enter();form.hidden=false;
 form.inert=true;enter();form.inert=false;
 send.disabled=true;enter();
 assert.equal(submitted.length,0);
});
