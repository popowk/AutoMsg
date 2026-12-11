'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
const extract=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i);assert.ok(i>=0&&j>i);return source.slice(i,j);};
test('media list ignores out-of-order responses and account changes',async()=>{
 const code=extract('let mediaRequest=0;','function renderMediaList(){');
 const h=new Function(`
 let account='A',revision=0,mediaItems=[],calls=[],renders=0;
 const snapshot=()=>({account,revision}),isCurrent=s=>s.account===account&&s.revision===revision;
 const api=(name,data,params,scope)=>new Promise(resolve=>calls.push({scope,resolve}));const $=()=>({value:''}),fillMedia=()=>{},renderMediaList=()=>renders++;
 ${code}
 return {loadMedia,calls,get:()=>({mediaItems,renders}),switchAccount:()=>{account='B';revision++;}};
 `)();
 const a=h.loadMedia(),b=h.loadMedia();h.calls[1].resolve({items:['latest']});assert.equal(await b,true);h.calls[0].resolve({items:['old']});assert.equal(await a,false);assert.deepEqual(h.get(),{mediaItems:['latest'],renders:1});
 const c=h.loadMedia();h.switchAccount();h.calls[2].resolve({items:['A']});assert.equal(await c,false);assert.equal(h.calls[2].scope,'A');
 await h.loadMedia({items:['B']});assert.deepEqual(h.get(),{mediaItems:['B'],renders:2});
});
test('duplicate media deletion is suppressed and stale completion cannot refresh another account',async()=>{
 const code=extract('const mediaDeletes=new Set();','let mediaUploading=false;');
 const h=new Function(`
 let account='A',revision=0,refreshes=0,renders=0,calls=[];
 const snapshot=()=>({account,revision}),isCurrent=s=>s.account===account&&s.revision===revision;
 const api=(name,body,params,scope)=>new Promise(resolve=>calls.push({scope,body,resolve}));const loadMedia=async()=>{refreshes++;return true;},render=()=>renders++,$=()=>({});
 ${code}
 return {deleteMedia,snapshot,calls,get:()=>({refreshes,renders}),switchAccount:()=>{account='B';revision++;}};
 `)();
 const current=h.snapshot(),a=h.deleteMedia(current,'asset');await h.deleteMedia(current,'asset');assert.equal(h.calls.length,1);
 h.switchAccount();h.calls[0].resolve({});await a;assert.deepEqual(h.get(),{refreshes:0,renders:0});
 const b=h.deleteMedia(h.snapshot(),'asset');assert.equal(h.calls[1].scope,'B');h.calls[1].resolve({});await b;assert.deepEqual(h.get(),{refreshes:1,renders:1});
});
test('log settings protect unsaved retention selection and clear previous account values',async()=>{
 const code=extract('let logSettingsRequest=0,','$(\'simulate-form\').onsubmit=');
 const h=new Function(`
 let account='A',revision=0,calls=[],controls=new Map();
 const snapshot=()=>({account,revision}),isCurrent=s=>s.account===account&&s.revision===revision,action=fn=>fn,confirm=()=>true;
 const $=id=>{if(!controls.has(id))controls.set(id,{value:'',disabled:false,textContent:'',replaceChildren(){this.textContent='';}});return controls.get(id);};
 const api=(name,data,params,scope)=>new Promise(resolve=>calls.push({name,scope,resolve}));const loadDiagnostics=async()=>{};
 ${code}
 return {$,calls,loadLogSettings,resetLogSettings,switchAccount:()=>{account='B';revision++;resetLogSettings();}};
 `)();
 const first=h.loadLogSettings();h.$('log-days').value='30';h.$('log-days').onchange();h.calls[0].resolve({days:7});await first;assert.equal(h.$('log-days').value,'30');
 const stale=h.loadLogSettings();h.switchAccount();assert.equal(h.$('log-days').disabled,true);assert.equal(h.$('diagnostics').textContent,'正在读取当前账号…');
 const current=h.loadLogSettings();h.calls[2].resolve({days:14});await current;h.calls[1].resolve({days:90});await stale;
 assert.equal(h.$('log-days').value,'14');assert.equal(h.$('log-days').disabled,false);assert.equal(h.calls[2].scope,'B');
});
