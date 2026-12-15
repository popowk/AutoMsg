'use strict';
const fs=require('node:fs'),path=require('node:path');
// Keep every platform and the packaged app on the same resolved graph.
function liteManifest(pkg,lock){
 if(lock.lockfileVersion!==3||!lock.packages?.[''])throw Error('A version 3 npm lockfile is required');
 const root=lock.packages[''],deps=pkg.dependencies||{};
 const same=(a,b)=>JSON.stringify(Object.entries(a||{}).sort())===JSON.stringify(Object.entries(b||{}).sort());
 for(const key of ['dependencies','optionalDependencies','devDependencies','peerDependencies','engines'])if(!same(pkg[key],root[key]))throw Error('Lockfile does not match package.json: '+key);
 if(Object.hasOwn(deps,'electron-updater'))throw Error('Legacy Electron dependency is not supported');
 const manifest={name:'automsg-lite',version:pkg.version,private:true};
 for(const key of ['dependencies','optionalDependencies','devDependencies','peerDependencies','peerDependenciesMeta','overrides','engines','os','cpu','libc'])if(pkg[key]!==undefined)manifest[key]=pkg[key];
 return {manifest,lock:{...lock,name:manifest.name,version:manifest.version,packages:{...lock.packages,'':{...root,name:manifest.name,version:manifest.version}}}};
}
function graph(lock){
 if(lock.lockfileVersion!==3||!lock.packages?.[''])throw Error('A version 3 npm lockfile is required');
 return Object.entries(lock.packages).filter(([name])=>name!=='').sort(([a],[b])=>a<b?-1:a>b?1:0);
}
if(require.main===module){
 const target=process.argv[2];if(!target)throw Error('Missing app directory');
 const pkg=JSON.parse(fs.readFileSync('package.json','utf8')),lock=JSON.parse(fs.readFileSync('package-lock.json','utf8'));
 const result=liteManifest(pkg,lock);
 for(const [name,value] of [['package.json',result.manifest],['package-lock.json',result.lock]])fs.writeFileSync(path.join(target,name),JSON.stringify(value,null,2)+'\n');
}
module.exports={liteManifest,graph};
