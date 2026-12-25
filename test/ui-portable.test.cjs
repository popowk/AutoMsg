'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
const a=source.indexOf('let portableWork=false;'),b=source.indexOf("$('create-backup').onclick=",a);
assert.ok(a>=0&&b>a);
const code=source.slice(a,b);
function setup(){
 const controls=Object.fromEntries(['portable-export','portable-import','migration-import','portable-password','portable-file','migration-password','migration-file','error'].map(id=>[id,{}]));
 const calls=[],pending=[];
 const h=new Function('controls','calls','pending','Blob','TextEncoder','URLSearchParams','requestSignals','confirm',`
 let account='A',revision=0,archivedAccount=true,dirty=false,loads=0,lists=0;
 const $=id=>controls[id],action=fn=>fn,snapshot=()=>({account,revision}),isCurrent=s=>s.account===account&&s.revision===revision,hasUnsavedWork=()=>dirty;
 const loadAccounts=async()=>{lists++;},loadAccount=async()=>{loads++;};
 const fetch=(url,opts)=>{calls.push({url,opts});return new Promise((resolve,reject)=>pending.push({resolve,reject}));};
 const downloadBlob=()=>{},beijingTime=()=>'2026-12-12';
 ${code}
 return {withPortableWork,portableRequest,portableBody,importPortable,select:(id)=>{account=id;revision++;},setDirty:()=>dirty=true,stats:()=>({account,loads,lists})};
 `)(controls,calls,pending,Blob,TextEncoder,URLSearchParams,AbortSignal,()=>true);
 return {...h,controls,calls,pending};
}
test('portable operations share one lock and release controls after failure',async()=>{
 const h=setup();let finish,count=0;
 const first=h.withPortableWork(()=>{count++;return new Promise((_,reject)=>finish=reject);});
 await h.withPortableWork(()=>{count++;});assert.equal(count,1);
 assert.equal(h.controls['portable-import'].disabled,true);finish(Error('offline'));await assert.rejects(first,/offline/);
 assert.equal(h.controls['portable-import'].disabled,false);await h.withPortableWork(()=>{count++;});assert.equal(count,2);
});
test('portable request distinguishes unconfirmed outcome and never retries',async()=>{
 const h=setup(),p=h.portableRequest('portable-import',new Blob([]),'A');
 assert.equal(h.calls[0].url,'/api/portable-import?account=A');assert.ok(h.calls[0].opts.signal);
 h.pending[0].reject(Error('offline'));await assert.rejects(p,/结果未确认/);assert.equal(h.calls.length,1);
 const q=h.portableRequest('portable-import-new',new Blob([]));h.pending[1].resolve({ok:true,json:async()=>({inserted:1,addedRules:0})});await assert.rejects(q,/结果未确认/);
});
test('migration response cannot switch a different account or erase later edits',async()=>{
 const h=setup();h.controls['migration-password'].value='abcdefgh';h.controls['migration-file'].files=[new Blob(['backup'])];
 const p=h.importPortable(true);h.select('B');h.setDirty();
 h.pending[0].resolve({ok:true,json:async()=>({phone:'NEW',inserted:1,addedRules:2})});await p;
 assert.deepEqual(h.stats(),{account:'B',loads:0,lists:1});
 assert.equal(h.controls['migration-password'].value,'abcdefgh');
 assert.match(h.controls.error.textContent,/迁移完成/);
});
test('shared binary header preserves password byte length and backup payload',async()=>{
 const h=setup(),password=new TextEncoder().encode('密码123456'),file=new Blob(['backup']);
 const bytes=new Uint8Array(await h.portableBody(file,password).arrayBuffer());
 assert.equal(new DataView(bytes.buffer).getUint16(0),password.length);
 assert.deepEqual([...bytes.slice(2,2+password.length)],[...password]);
 assert.equal(new TextDecoder().decode(bytes.slice(2+password.length)),'backup');
});
