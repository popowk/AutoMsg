'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8').replace(/\r\n/g,'\n');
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
 const start=source.lastIndexOf('action(async()=>{try{');
 const line=source.slice(start).trim();
 assert.ok(line);
 let starts=0;const run=new Function('init','startUpdateWatch','action','consumeNotificationLink','return '+line);
 await assert.rejects(run(async()=>{throw Error('initial network failure');},()=>starts++,fn=>fn,async()=>null),/initial network failure/);
 assert.equal(starts,1);
});

test('independent startup settings are loaded together and failures identify only the failed settings',async()=>{
 const code=extract('    const tasks=[[','  }\n}');
 const calls=[],finished=[];
 const run=new Function('calls','finished',`
  let revision=1,authRevision=1;
  const load=name=>()=>{calls.push(name);return new Promise((resolve,reject)=>finished.push({resolve,reject}));};
  const loadNotification=load('notify'),loadRecognition=load('recognition'),loadTranslation=load('translation'),loadIntentRecognition=load('intent'),loadUpdateSettings=load('update'),loadLan=load('lan');
  return (async()=>{${code}})();
 `);
 const task=run(calls,finished);assert.deepEqual(calls,['notify','recognition','translation','intent','update','lan']);
 finished[0].reject(Error('offline'));for(const f of finished.slice(1))f.resolve();
 await assert.rejects(task,/部分设置读取失败：消息通知。/);
});
test('backup mutations cannot be duplicated or refresh an unrelated account',async()=>{
 const code=extract('let backupWrite=null;','async function loadBackups('),calls=[],controls={'backup-list':{},'create-backup':{}};
 const setup=new Function('calls','controls',`
  let current={account:'A',revision:1},finish;
  const isCurrent=s=>s.account===current.account&&s.revision===current.revision,$=id=>controls[id];
  const api=(path,data,params,scope)=>{calls.push({path,scope});return new Promise(r=>finish=r);};
  ${code}
  return {mutateBackup,resolve:v=>finish(v),switchAccount:()=>{current={account:'B',revision:2};}};
 `);
 const h=setup(calls,controls),scope={account:'A',revision:1};let refreshed=0;
 const first=h.mutateBackup(scope,'backup',{},()=>refreshed++);
 await h.mutateBackup(scope,'backup',{},()=>refreshed++);
 assert.equal(calls.length,1);assert.equal(controls['backup-list'].inert,true);
 h.switchAccount();h.resolve({ok:true});await first;
 assert.equal(refreshed,0);assert.equal(controls['create-backup'].disabled,false);
 await h.mutateBackup(scope,'backup',{},()=>refreshed++);assert.equal(calls.length,1);
});



test('overview no longer loads cross-account manual followup but preserves the individual inbox controls',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/index.html'),'utf8');
 assert.doesNotMatch(html,/多账号待人工跟进|followup-refresh|followup-auto|followup-list/);
 assert.match(html,/id="pending-only"/);assert.match(html,/id="conversation-takeover"/);
 assert.doesNotMatch(source,/followup-overview|maybeRefreshFollowup|followup-auto/);
 const code=extract('function pollTask(){','function armPoll(');
 const run=new Function(`
  let panel='overview',live=true,loadingAccount=false,accountLoadFailed=false,account='A',visibility='visible';
  const document={get visibilityState(){return visibility;}},$=id=>({hidden:false}),activePanel=()=>panel,showGatewayStatus=()=>{},scheduleRefresh=()=>{},refreshRules=()=>{};
  ${code}
  return {pollTask,setLive:v=>live=v,hide:()=>visibility='hidden'};
 `)();
 assert.equal(run.pollTask(),null);run.setLive(false);assert.equal(run.pollTask()[0],10000);run.hide();assert.equal(run.pollTask(),null);
});
