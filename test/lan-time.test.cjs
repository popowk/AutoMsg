'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {createServer}=require('../src/server.cjs');
test('only the local reverse proxy can reach the service and stale LAN settings are discarded',async t=>{
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-loopback-'));
 const file=path.join(dataDir,'settings.json');
 fs.writeFileSync(file,JSON.stringify({accounts:[],rules:[],lan:{enabled:true},updateChannel:'preview',notification:{desktop:true,silent:true}}));
 assert.throws(()=>createServer({dataDir,bindHost:'0.0.0.0'}),/反向代理/);
 const svc=createServer({dataDir,port:0,defaultChannel:'preview'});
 await svc.listen();t.after(async()=>{await new Promise(r=>svc.server.close(r));fs.rmSync(dataDir,{recursive:true,force:true});});
 assert.equal(svc.server.address().address,'127.0.0.1');
 assert.equal(svc.getChannel(),'stable');
 const config=JSON.parse(fs.readFileSync(file));
 assert.equal(config.lan,undefined);assert.equal(config.notification.desktop,undefined);assert.equal(config.notification.silent,undefined);
});

const {periods}=require('../src/workbench.cjs'),{payload}=require('../src/notifications.cjs');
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
