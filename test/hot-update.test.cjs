'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {verify,createHot}=require('../src/hot-update.cjs');
const keys=crypto.generateKeyPairSync('ed25519'),trust={key:keys.publicKey.export({type:'spki',format:'pem'}),abi:'abi'};
function signed(version='0.1.2',names=['server.cjs','index.html','ui.js','ui.css']){
 const raw=Buffer.from(JSON.stringify({format:1,abi:'abi',version,channel:'preview',files:names.map(name=>({name,data:Buffer.from('test').toString('base64')}))}));
 return Buffer.from(JSON.stringify({payload:raw.toString('base64'),signature:crypto.sign(null,raw,keys.privateKey).toString('base64')}));
}
test('verify signatures and reject traversal or incompatible ABI',()=>{
 assert.equal(verify(signed(),trust).version,'0.1.2');assert.throws(()=>verify(signed(),{...trust,abi:'wrong'}),/Incompatible/);
 assert.throws(()=>verify(signed('0.1.2', ['../evil.js']),trust),/Invalid file/);
 const e=JSON.parse(signed());e.signature=Buffer.alloc(64).toString('base64');assert.throws(()=>verify(Buffer.from(JSON.stringify(e)),trust),/signature/);
});
test('stage, trial rollback and successful activation',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-hot-'));
 let v='0.1.2';const fetchImpl=async url=>url.includes('api.github.com')?new Response(JSON.stringify([{tag_name:'v'+v+'-preview',prerelease:true,draft:false,assets:[{name:'AutoMsg-'+v+'-hot.json',state:'uploaded',size:100}]}])):new Response(signed(v));
 const create=()=>createHot({root,trust,installed:'0.1.1',fetchImpl});
 try{let h=create();assert.equal((await h.check('0.1.1','preview')).state,'staged');assert.equal(h.boot().trial,true);
 h=create();assert.equal(h.boot().version,'0.1.1');assert.equal((await h.check('0.1.1','preview')).state,'current');
 v='0.1.3';assert.equal((await h.check('0.1.1','preview')).state,'staged');assert.equal(h.boot().version,v);h.healthy();assert.equal(create().boot().version,v);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
