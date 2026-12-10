'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {verify,digest,createHot}=require('../src/hot-update.cjs');
const trust={abi:'abi'};
function pack(version='0.1.2',names=['server.cjs','index.html','ui.js','ui.css']){
 return Buffer.from(JSON.stringify({format:2,abi:'abi',version,channel:'preview',files:names.map(name=>({name,data:Buffer.from('test').toString('base64')}))}));
}
test('checksum, traversal, incompatible ABI and missing files',()=>{
 const bytes=pack();
 assert.equal(verify(bytes,trust,digest(bytes)).version,'0.1.2');
 assert.throws(()=>verify(bytes,{abi:'wrong'},digest(bytes)),/Incompatible/);
 const invalid=pack('0.1.2', ['../evil.js']);assert.throws(()=>verify(invalid,trust,digest(invalid)),/Invalid file/);
 assert.throws(()=>verify(bytes,trust,'sha256:'+'0'.repeat(64)),/checksum/);
 assert.throws(()=>verify(bytes,trust),/checksum/);
});
test('stage, rollback failed trial, activate new version and reject corrupted cache',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'automsg-hot-'));
 let v='0.1.2',bad=false;
 const fetchImpl=async url=>{const bytes=pack(v);return url.includes('api.github.com')?new Response(JSON.stringify([{tag_name:'v'+v+'-preview',prerelease:true,draft:false,assets:[{name:'AutoMsg-'+v+'-hot.json',state:'uploaded',size:bytes.length,digest:bad?'sha256:'+'0'.repeat(64):digest(bytes)}]}])):new Response(bytes);};
 const create=()=>createHot({root,trust,installed:'0.1.1',fetchImpl});
 try{let h=create();bad=true;await assert.rejects(h.check('0.1.1','preview'),/checksum/);bad=false;
 assert.equal((await h.check('0.1.1','preview')).state,'staged');assert.equal(h.boot().trial,true);
 h=create();assert.equal(h.boot().version,'0.1.1');assert.equal((await h.check('0.1.1','preview')).state,'current');
 v='0.1.3';assert.equal((await h.check('0.1.1','preview')).state,'staged');assert.equal(h.boot().version,v);h.healthy();assert.equal(create().boot().version,v);
 fs.writeFileSync(path.join(root,v+'.bundle'),'corrupt');assert.equal(create().boot().version,'0.1.1');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
