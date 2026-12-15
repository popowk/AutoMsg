'use strict';
// Release ordering is channel-local. The workflow only calls this for verified
// main artifacts and serializes publication; drafts do not count as releases.
function parse(tag){
 const m=/^v(\d+)\.(\d+)\.(\d+)(-preview)?$/.exec(tag||'');
 if(!m)return null;
 const version=m.slice(1,4).map(Number);
 if(!version.every(Number.isSafeInteger))return null;
 return {version,preview:!!m[4]};
}
function newer(a,b){for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]>b[i];}return false;}
function decision(tag,pages){
 const target=parse(tag);if(!target||!Array.isArray(pages)||!pages.every(Array.isArray))throw Error('Invalid release metadata');
 for(const release of pages.flat()){
  if(!release||typeof release.tag_name!=='string'||typeof release.draft!=='boolean')throw Error('Invalid release record');
  if(release.draft)continue;
  const existing=parse(release.tag_name);
  if(existing&&existing.preview===target.preview&&newer(existing.version,target.version))return 'skip';
 }
 return 'publish';
}
if(require.main===module){const fs=require('node:fs');console.log(decision(process.argv[2],JSON.parse(fs.readFileSync(0,'utf8'))));}
module.exports={decision};
