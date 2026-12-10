'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {allowed,verify,MAX}=require('../src/hot-update.cjs');
const pkg=require('../package.json');
const mode=process.argv[2],secret=process.env.AUTOMSG_HOT_KEY||'';
if(!secret){console.log('Hot update signing key not configured');process.exit(0);}
const privateKey=crypto.createPrivateKey(secret.includes('BEGIN')?secret:Buffer.from(secret,'base64').toString('utf8'));
if(privateKey.asymmetricKeyType!=='ed25519')throw Error('Expected Ed25519 key');
const key=crypto.createPublicKey(privateKey).export({type:'spki',format:'pem'});
const source=name=>fs.readFileSync(name,'utf8').replace(/\r\n/g,'\n');
const abi=crypto.createHash('sha256').update(JSON.stringify([pkg.dependencies,pkg.devDependencies,pkg.build,source('src/main.cjs'),source('src/hot-update.cjs')])).digest('hex');
const trust={key,abi};
if(mode==='public'){fs.writeFileSync('src/hot-public.json',JSON.stringify(trust));console.log('Public hot-update key embedded');}
else if(mode==='bundle'){
 const channel=process.argv[3];if(!['stable','preview'].includes(channel))throw Error('Invalid channel');
 const files=fs.readdirSync('src').filter(allowed).sort().map(name=>({name,data:fs.readFileSync(path.join('src',name)).toString('base64')}));
 const raw=Buffer.from(JSON.stringify({format:1,abi,version:pkg.version,channel,files}));
 const bytes=Buffer.from(JSON.stringify({payload:raw.toString('base64'),signature:crypto.sign(null,raw,privateKey).toString('base64')}));
 if(bytes.length>MAX)throw Error('Hot package too large');verify(bytes,trust);
 fs.mkdirSync('release',{recursive:true});fs.writeFileSync('release/AutoMsg-'+pkg.version+'-hot.json',bytes);console.log('Signed hot-update package ready');
}else throw Error('Unknown mode');
