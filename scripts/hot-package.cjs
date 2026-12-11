'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {allowed,verify,digest,MAX}=require('../src/hot-update.cjs');
const pkg=require('../package.json');
const mode=process.argv[2],target=(mode==='prepare'?process.argv[3]:process.argv[4])||'electron';
if(!['electron','lite'].includes(target))throw Error('Invalid update target');
const source=name=>fs.readFileSync(name,'utf8').replace(/\r\n/g,'\n');
const shared=[source('src/engine-loader.cjs'),source('src/hot-update.cjs'),source('src/proxy.cjs'),source('src/proxy-transport.cjs')];
const dependencies={...pkg.dependencies};delete dependencies['electron-updater'];
const compatibility=target==='lite'?['lite',24,dependencies,source('scripts/lite-host.cjs'),source('lite/macos/main.swift'),source('scripts/build-lite-mac.sh'),source('lite/windows/Program.cs'),source('scripts/build-lite-win.ps1'),...shared]:[pkg.dependencies,pkg.devDependencies,pkg.build,source('src/main.cjs'),...shared];
const abi=crypto.createHash('sha256').update(JSON.stringify(compatibility)).digest('hex');
const trust=target==='lite'?{abi,target}:{abi};
if(mode==='prepare'){
 fs.writeFileSync(target==='lite'?'src/lite-hot-abi.json':'src/hot-abi.json',JSON.stringify(trust));console.log('Hot-update compatibility embedded: '+target);
}else if(mode==='bundle'){
 const channel=process.argv[3];if(!['stable','preview'].includes(channel))throw Error('Invalid channel');
 const files=fs.readdirSync('src').filter(allowed).sort().map(name=>({name,data:fs.readFileSync(path.join('src',name)).toString('base64')}));
 const bytes=Buffer.from(JSON.stringify({format:2,...trust,version:pkg.version,channel,files}));
 if(bytes.length>MAX)throw Error('Hot package too large');verify(bytes,trust,digest(bytes));
 fs.mkdirSync('release',{recursive:true});fs.writeFileSync('release/'+(target==='lite'?'AutoMsg-Lite':'AutoMsg')+'-'+pkg.version+'-hot.json',bytes);console.log('Hot-update package ready: '+target);
}else throw Error('Unknown mode');
