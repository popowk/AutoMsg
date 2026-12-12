'use strict';
const fs=require('node:fs'),path=require('node:path');
// Only explicitly known declaration-only packages. Do not remove runtime JS,
// native binaries, maps, JSON schemas, package manifests or license notices.
const packages=['@types/node','undici-types'];
function trim(app){
 const base=path.join(app,'node_modules');let bytes=0,files=0;
 if(!fs.existsSync(base)||!fs.lstatSync(base).isDirectory()||fs.lstatSync(base).isSymbolicLink())throw Error('Production dependency directory missing');
 function walk(dir){
  for(const name of fs.readdirSync(dir)){
   const file=path.join(dir,name),st=fs.lstatSync(file);
   if(st.isSymbolicLink())continue;
   if(st.isDirectory()){if(name!=='node_modules')walk(file);continue;}
   if(st.isFile()&&/\.d\.(?:ts|mts|cts)$/.test(name)){fs.unlinkSync(file);bytes+=st.size;files++;}
  }
 }
 for(const name of packages){
  const parts=name.split('/');let dir=base,valid=true;
  for(const part of parts){dir=path.join(dir,part);if(!fs.existsSync(dir)){valid=false;break;}const st=fs.lstatSync(dir);if(!st.isDirectory()||st.isSymbolicLink()){valid=false;break;}}
  if(!valid)continue;
  const manifest=JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'));
  if(manifest.name!==name||manifest.main||manifest.module||manifest.bin||manifest.exports)continue;
  walk(dir);
 }
 return {files,bytes};
}
if(require.main===module){
 if(!process.argv[2])throw Error('Missing Lite app directory');
 const result=trim(process.argv[2]);console.log('Removed '+result.files+' declaration files, '+(result.bytes/1048576).toFixed(2)+' MiB (uncompressed)');
}
module.exports={trim};
