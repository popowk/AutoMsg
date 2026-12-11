'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {allowed,verify,digest,MAX}=require('../src/hot-update.cjs');
const pkg=require('../package.json');
const mode=process.argv[2];
const source=name=>fs.readFileSync(name,'utf8').replace(/\r\n/g,'\n');
const abi=crypto.createHash('sha256').update(JSON.stringify([pkg.dependencies,pkg.devDependencies,pkg.build,source('src/main.cjs'),source('src/engine-loader.cjs'),source('src/hot-update.cjs'),source('src/proxy.cjs'),source('src/proxy-transport.cjs')])).digest('hex');
const trust={abi};
if(mode==='prepare'){fs.writeFileSync('src/hot-abi.json',JSON.stringify(trust));console.log('Hot-update compatibility embedded');}
else if(mode==='bundle'){
 const channel=process.argv[3];if(!['stable','preview'].includes(channel))throw Error('Invalid channel');
 const files=fs.readdirSync('src').filter(allowed).sort().map(name=>({name,data:fs.readFileSync(path.join('src',name)).toString('base64')}));
 const bytes=Buffer.from(JSON.stringify({format:2,abi,version:pkg.version,channel,files}));
 if(bytes.length>MAX)throw Error('Hot package too large');verify(bytes,trust,digest(bytes));
 fs.mkdirSync('release',{recursive:true});fs.writeFileSync('release/AutoMsg-'+pkg.version+'-hot.json',bytes);console.log('Hot-update package ready');
}else throw Error('Unknown mode');
