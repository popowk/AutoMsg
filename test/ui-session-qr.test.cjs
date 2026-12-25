'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8').replace(/\r\n/g,'\n');
const extract=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i);assert.ok(i>=0&&j>i);return source.slice(i,j);};
test('superseded QR responses cannot restore a hidden or old-account image',async()=>{
 const code=extract('async function fetchPreviewBlob(','function resetPreview(){');
 const h=new Function(`
 let account='A',revision=0,qrController=null,qrURL='',monitorRequest=0,requests=[],revoked=[],panel='accounts',counter=0,monitors=[];
 const image={hidden:true,src:'',removeAttribute(){this.src='';}},controls={'gateway-qr-image':image,'gateway-controls':{hidden:false},'wa-kind':{value:'native'},'gateway-state':{},'gateway-qr':{}};
 const $=id=>controls[id],snapshot=()=>({account,revision}),isCurrent=s=>s.account===account&&s.revision===revision,activePanel=()=>panel,document={visibilityState:'visible'},action=fn=>fn;
 class AbortController{constructor(){this.signal={aborted:false};}abort(){this.signal.aborted=true;}}
 const requestSignals={timeout:()=>({aborted:false}),any:signals=>signals[0]};
 const URL={createObjectURL:()=>String(++counter),revokeObjectURL:v=>revoked.push(v)},URLSearchParams=class{constructor(v){this.v=v;}toString(){return this.v.account;}};
 const fetch=(url,options)=>new Promise(resolve=>requests.push({url,signal:options.signal,resolve}));
 const api=()=>new Promise(resolve=>monitors.push(resolve)),connectionState=v=>v,beijingTime=v=>v;
 ${code}
 return {showQR,clearQR,showGatewayStatus,requests,monitors,image,revoked,switchAccount:()=>{account='B';revision++;clearQR();}};
 `)();
 const reply=()=>({ok:true,blob:async()=>({})});
 const a=h.showQR(),b=h.showQR();assert.equal(h.requests[0].signal.aborted,true);
 h.requests[1].resolve(reply());await b;assert.equal(h.image.src,'1');
 h.requests[0].resolve(reply());await a;assert.equal(h.image.src,'1');
 const c=h.showQR(),status=h.showGatewayStatus();h.monitors[0]({state:'WORKING'});await status;
 assert.equal(h.requests[2].signal.aborted,true);assert.equal(h.image.hidden,true);h.requests[2].resolve(reply());await c;assert.equal(h.image.src,'');
 const d=h.showQR();h.switchAccount();h.requests[3].resolve(reply());await d;assert.equal(h.image.hidden,true);assert.deepEqual(h.revoked,['1']);
});
test('health watcher returns to login only on confirmed session expiry and ignores stale auth probes',async()=>{
 const code=extract('async function watchUpdate(){',"document.addEventListener('visibilitychange',()=>{\n if(document.visibilityState==='visible')void watchUpdate();");
 const h=new Function(`
 let updateWatchBusy=false,updateApplying=false,authRevision=0,bootIdentity='boot',updateWatchTimer,reloads=0,requests=[],marker='',renders=0;
 const document={visibilityState:'visible'},dashboard={hidden:false},$=()=>dashboard,requestSignals={timeout:()=>null};
 const fetch=()=>new Promise(resolve=>requests.push(resolve)),location={reload(){reloads++;}},sessionStorage={setItem(k,v){marker=v;}};
 const hasUnsavedWork=()=>false,confirm=()=>true,renderUpdate=()=>renders++,setTimeout=()=>0,clearTimeout=()=>{};
 ${code}
 return {watchUpdate,requests,stats:()=>({reloads,marker,renders}),newAuth:()=>authRevision++,hide:()=>dashboard.hidden=true};
 `)();
 const stale=h.watchUpdate();h.newAuth();h.requests[0]({ok:true,json:async()=>({authenticated:false,bootId:'boot'})});await stale;assert.equal(h.stats().reloads,0);
 const valid=h.watchUpdate();h.requests[1]({ok:true,json:async()=>({authenticated:false,bootId:'boot'})});await valid;assert.equal(h.stats().reloads,1);assert.equal(h.stats().marker,'1');
 h.hide();const loggedOut=h.watchUpdate();h.requests[2]({ok:true,json:async()=>({authenticated:false,bootId:'boot'})});await loggedOut;assert.equal(h.stats().reloads,1);assert.equal(h.stats().renders,1);
});

test('hidden idle page stops health polling but an installing update keeps watching',async()=>{
 const code=extract('async function watchUpdate(){',"document.addEventListener('visibilitychange',()=>{\n if(document.visibilityState==='visible')void watchUpdate();");
 const h=new Function(`
  let updateWatchBusy=false,updateApplying=false,authRevision=0,bootIdentity='boot',updateWatchTimer,requests=0,timers=[];
  const document={visibilityState:'hidden'},$=()=>({hidden:false}),requestSignals={timeout:()=>null};
  const fetch=async()=>{requests++;return {ok:true,json:async()=>({authenticated:true,bootId:'boot',update:{applying:updateApplying}})};};
  const hasUnsavedWork=()=>false,renderUpdate=()=>{},setTimeout=(fn,ms)=>{timers.push(ms);return timers.length;},clearTimeout=()=>{};
  ${code}
  return {watchUpdate,install:()=>updateApplying=true,show:()=>document.visibilityState='visible',finish:()=>updateApplying=false,stats:()=>({requests,timers})};
 `)();
 await h.watchUpdate();assert.deepEqual(h.stats(),{requests:0,timers:[]});
 h.install();await h.watchUpdate();assert.deepEqual(h.stats(),{requests:1,timers:[350]});
 h.finish();h.show();await h.watchUpdate();assert.deepEqual(h.stats(),{requests:2,timers:[350,8000]});
});
test('update acceptance does not clear edits or reply drafts before restart',async()=>{
 const code=extract('const confirmInstall=action(async()=>{',"$('apply-update').onclick=confirmInstall;");
 const h=new Function(`
  let pendingUpdate='0.1.99',updateApplying=false,dirty=true,profileDirty=true,watch=0;
  const controls={'apply-update':{disabled:false},'apply-update-top':{disabled:false},'manual-text':{value:'draft'},'manual-media':{value:'asset'}};
  const $=id=>controls[id],action=fn=>fn,confirm=()=>true,hasUnsavedWork=()=>dirty||profileDirty;
  const api=async()=>({ok:true}),renderUpdate=()=>{updateApplying=true;},startUpdateWatch=()=>watch++;
  ${code}
  return {confirmInstall,stats:()=>({dirty,profileDirty,text:controls['manual-text'].value,media:controls['manual-media'].value,watch,disabled:controls['apply-update'].disabled})};
 `)();
 await h.confirmInstall();assert.deepEqual(h.stats(),{dirty:true,profileDirty:true,text:'draft',media:'asset',watch:1,disabled:false});
});

test('preview reads share cancellation, timeout and unused-response cleanup',async()=>{
 const code=extract('async function fetchPreviewBlob(','function clearQR(){');
 const h=new Function(`
  let deadline,signal,resolve,reject,cancelled=0;
  const requestSignals={timeout:ms=>(deadline={aborted:false,ms}),any:signals=>(signal={get aborted(){return signals.some(s=>s.aborted);}})};
  const fetch=()=>new Promise((r,j)=>{resolve=r;reject=j;});
  ${code}
  return {read:fetchPreviewBlob,timeout:()=>{deadline.aborted=true;reject(Error('abort'));},fail:()=>resolve({ok:false,body:{cancel:async()=>{cancelled++;}}}),late:()=>resolve({ok:true,blob:async()=>({})}),deadline:()=>deadline,cancelled:()=>cancelled};
 `)();
 const controller={signal:{aborted:false}};
 const first=h.read('/qr',controller,20000,'QR unavailable');assert.equal(h.deadline().ms,20000);
 h.timeout();await assert.rejects(first,/读取超时/);
 const second=h.read('/file',controller,90000,'Attachment unavailable');assert.equal(h.deadline().ms,90000);
 h.fail();await assert.rejects(second,/Attachment unavailable/);assert.equal(h.cancelled(),1);
 const third=h.read('/qr',controller,20000,'QR unavailable');controller.signal.aborted=true;h.late();await assert.rejects(third,/读取已取消/);
});
test('switching panels cancels pending attachment previews and conversation copies',()=>{
 const code=extract('function tab(name){',"for(const b of document.querySelectorAll('[data-tab]'))b.onclick");
 const h=new Function(`
  let panel='inbox',resets=0,copyResets=0;
  const activePanel=()=>panel,resetPreview=()=>resets++,cancelConversationCopy=()=>copyResets++,clearQR=()=>{},armPoll=()=>{},$=()=>({hidden:true});
  const document={querySelectorAll:()=>[],querySelector:()=>null};
  ${code}
  return {tab,resetCount:()=>resets,copyResetCount:()=>copyResets};
 `)();
 h.tab('inbox');assert.equal(h.resetCount(),0);assert.equal(h.copyResetCount(),0);
 h.tab('overview');assert.equal(h.resetCount(),1);assert.equal(h.copyResetCount(),1);
});
