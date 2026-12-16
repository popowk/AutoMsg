'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {privateIPv4,interfaces,resolve}=require('../src/lan.cjs');
const {createServer}=require('../src/server.cjs');
const {periods}=require('../src/workbench.cjs'),{payload}=require('../src/notifications.cjs');
test('LAN selection uses private IPv4, exact interface and unambiguous address renewal',()=>{
 const nic=(address,internal=false)=>({family:'IPv4',address,internal});
 let source=()=>({en0:[nic('192.168.1.20')],en1:[nic('172.16.37.253')],lo0:[nic('127.0.0.1',true)],wan:[nic('8.8.8.8')],vpn:[{family:'IPv6',address:'fc00::1'}]});
 assert.deepEqual(interfaces(source),[{name:'en0',address:'192.168.1.20'},{name:'en1',address:'172.16.37.253'}]);
 assert.equal(privateIPv4('172.32.0.1'),false);
 const config={enabled:true,name:'en0',address:'192.168.1.20'};
 assert.deepEqual(resolve(config,source),{name:'en0',address:'192.168.1.20'});
 assert.equal(resolve({...config,enabled:false},source),null);
 source=()=>({en0:[nic('192.168.1.21')]});
 assert.equal(resolve(config,source).address,'192.168.1.21');
 source=()=>({en0:[nic('192.168.1.21'),nic('192.168.1.22')]});assert.equal(resolve(config,source),null);
});
test('LAN listener is off by default and shares authentication, rejects remote changes and closes on disable',async t=>{
 const row=interfaces()[0];if(!row){t.skip('runner has no private IPv4');return;}
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-lan-')),service=createServer({dataDir:root,bindHost:'127.0.0.1',port:0,lanPort:0});
 try{
  const port=await service.listen(),base='http://127.0.0.1:'+port;
  async function post(url,route,data,cookie){return fetch(url+route,{method:'POST',headers:{Origin:url,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(data),signal:AbortSignal.timeout(5000)});}
  assert.equal((await post(base,'/api/setup',{password:'test-pass'})).status,200);
  const login=await post(base,'/api/login',{password:'test-pass'}),cookie=login.headers.get('set-cookie').split(';')[0];
  const before=await fetch(base+'/api/lan-settings',{headers:{Cookie:cookie}}).then(r=>r.json());assert.equal(before.state,'disabled');assert.equal(before.editable,true);
  const enabled=await post(base,'/api/lan-settings',{enabled:true,...row},cookie).then(r=>r.json());assert.equal(enabled.state,'listening');const remote=enabled.url;
  assert.equal((await fetch(remote+'/api/status',{signal:AbortSignal.timeout(5000)})).status,401);
  const auth=await fetch(remote+'/api/auth').then(r=>r.json());assert.equal(auth.canSetup,false);
  const rlogin=await post(remote,'/api/login',{password:'test-pass'});assert.equal(rlogin.status,200);
  const rc=rlogin.headers.get('set-cookie').split(';')[0];
  assert.equal((await post(remote,'/api/lan-settings',{enabled:false},rc)).status,403);
  assert.equal((await fetch(remote+'/webhook/whatsapp')).status,403);
  assert.equal((await post(base,'/api/lan-settings',{enabled:false},cookie).then(r=>r.json())).state,'disabled');
  await assert.rejects(fetch(remote+'/api/auth',{signal:AbortSignal.timeout(3000)}));
  assert.equal((await fetch(base+'/api/auth')).status,200);
 }finally{service.stopEvents();await new Promise(r=>service.server.close(r));fs.rmSync(root,{recursive:true,force:true});}
});
test('Beijing clock and period boundaries are independent of OS timezone',()=>{
 const clock=Date.parse('2026-12-11T08:15:27.555Z'),ranges=periods(clock);
 assert.equal(ranges.today[0],Date.parse('2026-12-10T16:00:00Z'));
 assert.equal(ranges.week[0],Date.parse('2026-12-06T16:00:00Z'));
 assert.equal(ranges.month[0],Date.parse('2026-11-30T16:00:00Z'));
 assert.equal(periods(Date.parse('2026-12-31T16:00:00Z')).month[0],Date.parse('2026-12-31T16:00:00Z'));
 const m={received:clock,name:'test',phone:'123',body:'hello'};
 assert.equal(payload(m,'json').received_at,'2026-12-11T16:15:27.555+08:00');
 assert.match(payload(m,'dingtalk').text.content,/时间：2026-12-11 16:15:27（北京时间）/);
});

test('adapter enumeration failure retains local access and drops LAN authorization until recovery',()=>{
 const {addresses}=require('../src/server.cjs');
 const config={enabled:true,name:'wifi',address:'192.168.1.17'};
 let offline=true;
 const source=()=>{if(offline)throw Error('interface enumeration unavailable');return {wifi:[{family:'IPv4',address:config.address,internal:false}]};};
 assert.deepEqual(addresses(source),['127.0.0.1']);assert.deepEqual(interfaces(source),[]);assert.equal(resolve(config,source),null);
 offline=false;
 assert.deepEqual(addresses(source),['127.0.0.1',config.address]);assert.equal(resolve(config,source).address,config.address);
});
