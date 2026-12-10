'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readConfig,writeConfig}=require('../src/vault.cjs'),{selectRelease}=require('../src/releases.cjs'),{createEvents}=require('../src/events.cjs');
const {EventEmitter}=require('node:events');
test('vault serialization and no plaintext fallback',()=>{
 const v={available:()=>true,encrypt:s=>Buffer.from(s).reverse(),decrypt:b=>Buffer.from(b).reverse().toString()};
 const data={token:'secret',rules:[]},encoded=writeConfig(data,v);assert.equal(encoded.format,'automsg-os-encrypted-v1');assert.deepEqual(readConfig(encoded,v),data);assert.throws(()=>writeConfig(data,{available:()=>false}));assert.throws(()=>readConfig(encoded));
});
test('release channels select complete compatible assets',()=>{
 const make=(v,preview)=>({tag_name:'v'+v+(preview?'-preview':''),prerelease:preview,draft:false,assets:[{name:'AutoMsg-'+v+'-mac-universal.dmg',state:'uploaded',size:1}]});
 const rows=[make('0.1.20',true),make('0.1.15',false),make('0.1.9',true)];
 assert.equal(selectRelease(rows,'0.1.13','stable','darwin').version,'0.1.15');assert.equal(selectRelease(rows,'0.1.13','preview','darwin').version,'0.1.20');assert.equal(selectRelease(rows,'0.1.20','preview','darwin').state,'current');assert.equal(selectRelease(rows,'0.1.13','preview','win32').state,'no_release');
});
test('SSE isolates accounts and revokes sessions',()=>{
 let valid=true;const bus=createEvents(()=>valid);
 const response=()=>Object.assign(new EventEmitter(),{messages:[],writeHead(){},write(s){this.messages.push(s);return true;},end(){this.ended=true;this.emit('close');}});
 const a=response(),b=response();bus.subscribe({},a,'a','111');bus.subscribe({},b,'b','222');bus.emit('111');assert.equal(a.messages.length,2);assert.equal(b.messages.length,1);valid=false;bus.revoke();assert.equal(a.ended,true);assert.equal(b.ended,true);bus.close();
});
