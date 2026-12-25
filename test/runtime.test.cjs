'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readConfig,writeConfig}=require('../src/vault.cjs'),{selectRelease}=require('../src/releases.cjs'),{createEvents}=require('../src/events.cjs');
const {EventEmitter}=require('node:events');
test('vault serialization and no plaintext fallback',()=>{
 const v={available:()=>true,encrypt:s=>Buffer.from(s).reverse(),decrypt:b=>Buffer.from(b).reverse().toString()};
 const data={token:'secret',rules:[]},encoded=writeConfig(data,v);assert.equal(encoded.format,'automsg-os-encrypted-v1');assert.deepEqual(readConfig(encoded,v),data);assert.throws(()=>writeConfig(data,{available:()=>false}));assert.throws(()=>readConfig(encoded));
});
test('release channels select complete compatible assets',()=>{
 const make=(v,preview)=>({tag_name:'v'+v+(preview?'-preview':''),prerelease:preview,draft:false,assets:[{name:'AutoMsg-Lite-'+v+'-linux-arm64.tar.gz',state:'uploaded',size:1}]});
 const rows=[make('0.1.20',true),make('0.1.15',false),make('0.1.9',true)];
 assert.equal(selectRelease(rows,'0.1.13','stable','linux','arm64').version,'0.1.15');assert.equal(selectRelease(rows,'0.1.13','preview','linux','arm64').version,'0.1.20');assert.equal(selectRelease(rows,'0.1.20','preview','linux','arm64').state,'current');assert.equal(selectRelease(rows,'0.1.13','preview','win32','x64').state,'unsupported');
});
test('SSE isolates accounts and revokes sessions',()=>{
 let valid=true;const bus=createEvents(()=>valid);
 const response=()=>Object.assign(new EventEmitter(),{messages:[],writeHead(){},write(s){this.messages.push(s);return true;},end(){this.ended=true;this.emit('close');}});
 const a=response(),b=response();bus.subscribe({},a,'a','111');bus.subscribe({},b,'b','222');bus.emit('111');assert.equal(a.messages.length,2);assert.equal(b.messages.length,1);valid=false;bus.revoke();assert.equal(a.ended,true);assert.equal(b.ended,true);bus.close();
});

test('Linux release selection rejects desktop and x64 targets',()=>{for(const [os,arch] of [['darwin','arm64'],['win32','x64'],['linux','x64']])assert.equal(selectRelease([],'0.1.24','preview',os,arch).state,'unsupported');});
test('native-only packaging targets Ubuntu ARM64',()=>{
 const pkg=require('../package.json'),fs=require('node:fs'),path=require('node:path');
 assert.equal(pkg.build,undefined);
 for(const name of ['electron','electron-builder','electron-updater'])assert.ok(!pkg.dependencies?.[name]&&!pkg.devDependencies?.[name]);
 const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const linux=read('scripts/build-lite-linux.sh'),workflow=read('.github/workflows/build.yml');
 assert.match(linux,/aarch64/);assert.match(workflow,/ubuntu-24\.04-arm/);assert.doesNotMatch(workflow,/windows-|win-x64/);
 assert.doesNotMatch(workflow,/macos-|mac-arm64|MAC_CSC/);assert.equal(pkg.scripts["build:mac"],undefined);
 assert.match(workflow,/AutoMsg-Lite-\$version-linux-arm64\.tar\.gz/);
 assert.doesNotMatch(workflow,/npm run build --|electron-builder/);
 assert.equal(fs.existsSync(path.join(__dirname,'../src/main.cjs')),false);
});
