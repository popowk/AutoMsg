'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../src',file),'utf8');
const source=read('ui.js');
const code=source.slice(source.indexOf('function bindStatusToast('),source.indexOf('bindStatusToast($(\'status-toast\')'));
function setup(){
 let observe,seq=0,focused=null;
 const timers=new Map(), document={get activeElement(){return focused;}};
 const away={isConnected:true,focus(){focused=this;}};
 const wrapper={handlers:{},contains(el){return el===close;},matches(){return false;},addEventListener(n,fn){this.handlers[n]=fn;}};
 const close={handlers:{},hidden:true,addEventListener(n,fn){this.handlers[n]=fn;}};
 const status={textContent:''};
 const bind=new Function('document',code+';return bindStatusToast;')(document);
 bind(wrapper,status,close,{
  Observer:class {constructor(fn){observe=fn;} observe(){}},
  setTimer:(fn,ms)=>{const key=++seq;timers.set(key,{fn,ms});return key;},
  clearTimer:key=>timers.delete(key)
 });
 return {status,close,wrapper,timers,away,document,focus(el){focused=el;},
  text(text){status.textContent=text;observe();},current(){return [...timers.values()].at(-1);}};
}
test('success and error toasts time out, and a stale timer cannot clear a newer notice',()=>{
 const h=setup();
 h.text('已复制 3 条对话原文');
 const prior=h.current();
 assert.equal(prior.ms,4500);
 assert.equal(h.close.hidden,false);
 h.text('发送状态未确认，请核对');
 assert.equal(h.current().ms,12000);
 assert.equal(h.timers.size,1);
 prior.fn();
 assert.equal(h.status.textContent,'发送状态未确认，请核对');
 const current=h.current();
 h.timers.clear();current.fn();
 assert.equal(h.status.textContent,'');
 assert.equal(h.close.hidden,true);
});
test('hover and keyboard focus pause dismissal, and closing restores focus',()=>{
 const h=setup();h.text('已发送');
 h.wrapper.handlers.mouseenter();assert.equal(h.timers.size,0);
 h.focus(h.close);h.wrapper.handlers.focusin({relatedTarget:h.away});
 h.wrapper.handlers.mouseleave();assert.equal(h.timers.size,0);
 h.wrapper.handlers.focusout({relatedTarget:h.away});assert.equal(h.current().ms,4500);
 h.wrapper.handlers.focusin({relatedTarget:h.away});assert.equal(h.timers.size,0);
 h.close.handlers.click();
 assert.equal(h.document.activeElement,h.away);
 assert.equal(h.status.textContent,'');
 assert.equal(h.close.hidden,true);
});
test('toast uses the existing live status and a separately labelled close button',()=>{
 const html=read('index.html'),css=read('ui.css');
 assert.match(html,/id="status-toast"[^>]*><p id="error" role="status" aria-atomic="true"><\/p><button id="status-toast-close" type="button" aria-label="关闭提示"/);
 assert.match(css,/\.status-toast:has\(#error:empty\)\{opacity:0;pointer-events:none\}/);
});
