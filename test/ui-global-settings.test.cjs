'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8');
const extract=(from,to)=>{const a=source.indexOf(from),b=source.indexOf(to,a);assert.ok(a>=0&&b>a);return source.slice(a,b);};

test('global settings requests ignore the selected account even after it changes',async()=>{
 const code=extract('const globalApi=','const configDrafts=');
 const calls=[],setup=new Function('calls',`
  let account='old';const api=async(path,data,params,scope=account)=>{calls.push({path,data,params,scope});return {};};
  ${code}
  return {globalApi,select:a=>account=a};
 `);
 const h=setup(calls);await h.globalApi('update-settings');h.select('new');await h.globalApi('notification',{enabled:true});
 assert.deepEqual(calls,[{path:'update-settings',data:undefined,params:{},scope:''},{path:'notification',data:{enabled:true},params:{},scope:''}]);
});

test('settings panel uses the existing update watcher without a second poll',()=>{
 const code=extract('function pollTask(){','function armPoll(');
 const setup=new Function(`
  let panel='settings',live=false,loadingAccount=false,accountLoadFailed=false,account='A';
  const document={visibilityState:'visible'},$=id=>({hidden:false,value:'native'}),activePanel=()=>panel,showGatewayStatus=()=>{},scheduleRefresh=()=>{};
  ${code}
  return {pollTask,select:p=>panel=p,setLive:v=>live=v};
 `);
 const h=setup();assert.equal(h.pollTask(),null);h.select('inbox');assert.equal(h.pollTask()[0],10000);h.setLive(true);assert.equal(h.pollTask(),null);h.select('accounts');assert.equal(h.pollTask()[0],10000);
 assert.ok(!source.includes('loadUpdateProgress'));
});

test('application update watcher starts even if initialization fails',async()=>{
 const line=source.split('\n').find(s=>s.startsWith('action(async()=>{try{await init();}finally{startUpdateWatch();}})();'));
 assert.ok(line);
 let starts=0;const run=new Function('init','startUpdateWatch','action','return '+line);
 await assert.rejects(run(async()=>{throw Error('initial network failure');},()=>starts++,fn=>fn),/initial network failure/);
 assert.equal(starts,1);
});
