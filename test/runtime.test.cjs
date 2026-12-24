'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readConfig,writeConfig}=require('../src/vault.cjs'),{selectRelease}=require('../src/releases.cjs'),{createEvents}=require('../src/events.cjs');
const {EventEmitter}=require('node:events');
test('vault serialization and no plaintext fallback',()=>{
 const v={available:()=>true,encrypt:s=>Buffer.from(s).reverse(),decrypt:b=>Buffer.from(b).reverse().toString()};
 const data={token:'secret',rules:[]},encoded=writeConfig(data,v);assert.equal(encoded.format,'automsg-os-encrypted-v1');assert.deepEqual(readConfig(encoded,v),data);assert.throws(()=>writeConfig(data,{available:()=>false}));assert.throws(()=>readConfig(encoded));
});
test('release channels select complete compatible assets',()=>{
 const make=(v,preview)=>({tag_name:'v'+v+(preview?'-preview':''),prerelease:preview,draft:false,assets:[{name:'AutoMsg-Lite-'+v+'-mac-arm64.zip',state:'uploaded',size:1}]});
 const rows=[make('0.1.20',true),make('0.1.15',false),make('0.1.9',true)];
 assert.equal(selectRelease(rows,'0.1.13','stable','darwin','arm64').version,'0.1.15');assert.equal(selectRelease(rows,'0.1.13','preview','darwin','arm64').version,'0.1.20');assert.equal(selectRelease(rows,'0.1.20','preview','darwin','arm64').state,'current');assert.equal(selectRelease(rows,'0.1.13','preview','win32','x64').state,'unsupported');
});
test('SSE isolates accounts and revokes sessions',()=>{
 let valid=true;const bus=createEvents(()=>valid);
 const response=()=>Object.assign(new EventEmitter(),{messages:[],writeHead(){},write(s){this.messages.push(s);return true;},end(){this.ended=true;this.emit('close');}});
 const a=response(),b=response();bus.subscribe({},a,'a','111');bus.subscribe({},b,'b','222');bus.emit('111');assert.equal(a.messages.length,2);assert.equal(b.messages.length,1);valid=false;bus.revoke();assert.equal(a.ended,true);assert.equal(b.ended,true);bus.close();
});

test('Apple Silicon release selection prefers arm64 and never offers it to Intel',()=>{
 const make=(v,arch)=>({tag_name:'v'+v+'-preview',draft:false,prerelease:true,assets:[{name:'AutoMsg-Lite-'+v+'-mac-'+arch+'.zip',state:'uploaded',size:1}]});
 const rows=[make('0.1.31','universal'),make('0.1.32','arm64'),make('0.1.33','x64')];
 const next=selectRelease(rows,'0.1.24','preview','darwin','arm64');assert.equal(next.version,'0.1.32');assert.equal(next.asset,'AutoMsg-Lite-0.1.32-mac-arm64.zip');
 assert.equal(selectRelease(rows,'0.1.24','preview','darwin','x64').state,'unsupported');
 assert.equal(selectRelease([rows[0]],'0.1.24','preview','darwin','arm64').state,'no_release');
});
test('native-only packaging targets Apple Silicon and Ubuntu ARM64',()=>{
 const pkg=require('../package.json'),fs=require('node:fs'),path=require('node:path');
 assert.equal(pkg.build,undefined);
 for(const name of ['electron','electron-builder','electron-updater'])assert.ok(!pkg.dependencies?.[name]&&!pkg.devDependencies?.[name]);
 const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const mac=read('scripts/build-lite-mac.sh'),linux=read('scripts/build-lite-linux.sh'),workflow=read('.github/workflows/build.yml');
 assert.match(mac,/arm64-apple-macos/);assert.match(mac,/codesign --verify --deep --strict/);
 assert.match(linux,/aarch64/);assert.match(workflow,/ubuntu-24\.04-arm/);assert.doesNotMatch(workflow,/windows-|win-x64/);
 assert.match(workflow,/AutoMsg-Lite-\$version-mac-arm64\.zip/);
 assert.match(workflow,/AutoMsg-Lite-\$version-linux-arm64\.tar\.gz/);
 assert.doesNotMatch(workflow,/npm run build --|electron-builder/);
 assert.equal(fs.existsSync(path.join(__dirname,'../src/main.cjs')),false);
});
