'use strict';
const fs=require('node:fs'),path=require('node:path');
// Standalone Lite runs JavaScript, not a TypeScript compiler. Keep this
// list explicit and pin runtime package versions to the audited lock graph.
// Never remove runtime JS, native binaries, schemas or notices. For explicitly
// pinned packages, omit only generated JS source maps (debug-only artifacts).
const packages=['@types/node','undici-types'];
const runtimeDeclarations=new Map([
 ['protococktail','3.1058448691.0'],['lru-cache','11.6.0'],['protobufjs','7.6.6'],
 ['baileys','7.2.0'],['baileys-core','0.6.1'],['undici','7.28.0'],['pino','9.14.0']
]);
function trim(app){
 const base=path.join(app,'node_modules');let bytes=0,files=0;
 if(!fs.existsSync(base)||!fs.lstatSync(base).isDirectory()||fs.lstatSync(base).isSymbolicLink())throw Error('Production dependency directory missing');
 function walk(dir,stripMaps=false){
  for(const name of fs.readdirSync(dir)){
   const file=path.join(dir,name),st=fs.lstatSync(file);
   if(st.isSymbolicLink())continue;
   if(st.isDirectory()){if(name!=='node_modules')walk(file,stripMaps);continue;}
   if(st.isFile()&&(/\.d\.(?:ts|mts|cts)(?:\.map)?$/.test(name)||stripMaps&&/\.(?:js|mjs|cjs)\.map$/.test(name))){fs.unlinkSync(file);bytes+=st.size;files++;}
  }
 }
 for(const name of [...packages,...runtimeDeclarations.keys()]){
  const parts=name.split('/');let dir=base,valid=true;
  for(const part of parts){dir=path.join(dir,part);if(!fs.existsSync(dir)){valid=false;break;}const st=fs.lstatSync(dir);if(!st.isDirectory()||st.isSymbolicLink()){valid=false;break;}}
  if(!valid)continue;
  const manifestFile=path.join(dir,'package.json');
  if(!fs.existsSync(manifestFile))continue;
  const st=fs.lstatSync(manifestFile);if(!st.isFile()||st.isSymbolicLink())continue;
  const manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
  if(manifest.name!==name)continue;
  if(runtimeDeclarations.has(name)){
   if(manifest.version!==runtimeDeclarations.get(name))continue;
  }else if(manifest.main||manifest.module||manifest.bin||manifest.exports)continue;
  walk(dir,runtimeDeclarations.has(name));
 }
 return {files,bytes};
}
if(require.main===module){
 if(!process.argv[2])throw Error('Missing Lite app directory');
 const result=trim(process.argv[2]);console.log('Removed '+result.files+' non-runtime declaration/map files, '+(result.bytes/1048576).toFixed(2)+' MiB (uncompressed)');
}
module.exports={trim};
