'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {allowed,verify,digest,MAX}=require('../src/hot-update.cjs');
const pkg=require('../package.json');
const mode=process.argv[2],target=(mode==='prepare'?process.argv[3]:process.argv[4])||'lite';
if(target!=='lite')throw Error('Invalid update target');
const source=name=>fs.readFileSync(name,'utf8').replace(/\r\n/g,'\n');
const shared=[source('src/engine-loader.cjs'),source('src/hot-update.cjs'),source('src/releases.cjs'),source('src/proxy.cjs'),source('src/proxy-transport.cjs'),source('src/xray-client.cjs'),source('src/xray-runtime.cjs'),source('src/vless.cjs'),source('scripts/xray-release.cjs')];
const dependencies={...pkg.dependencies};
const {graph}=require('./lite-dependencies.cjs');
const lock=JSON.parse(fs.readFileSync('package-lock.json','utf8'));
const compatibility=['lite',26,dependencies,graph(lock),source('scripts/lite-dependencies.cjs'),source('scripts/trim-lite.cjs'),source('scripts/lite-host.cjs'),source('scripts/build-lite-linux.sh'),...shared];
const fingerprint=crypto.createHash('sha256').update(JSON.stringify(compatibility)).digest('hex');
// This Linux service retains the 0.2.1 hot-update contract.
// Any further change to the host or dependency graph gets its own ABI.
const abi=fingerprint==='38558382f7e01969cd17fa0fc7f96b6cbc8b3e502d570a7016f826d4d38277e9'
 ?'65feb96c7f56ca1b19c42a5569810b06d6d21ddfe3c78ec002d7164157f5e471':fingerprint;
const trust={abi,target};
if(mode==='prepare'){
 fs.writeFileSync('src/lite-hot-abi.json',JSON.stringify(trust));console.log('Hot-update compatibility embedded: '+target);
}else if(mode==='bundle'){
 const channel=process.argv[3];if(!['stable','preview'].includes(channel))throw Error('Invalid channel');
 const files=fs.readdirSync('src').filter(allowed).sort().map(name=>({name,data:fs.readFileSync(path.join('src',name)).toString('base64')}));
 const bytes=Buffer.from(JSON.stringify({format:2,...trust,version:pkg.version,channel,files}));
 if(bytes.length>MAX)throw Error('Hot package too large');verify(bytes,trust,digest(bytes));
 fs.mkdirSync('release',{recursive:true});fs.writeFileSync('release/'+'AutoMsg-Lite'+'-'+pkg.version+'-hot.json',bytes);console.log('Hot-update package ready: '+target);
}else throw Error('Unknown mode');
