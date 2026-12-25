'use strict';
const fs=require('node:fs'),path=require('node:path');
// Standalone Lite runs JavaScript, not a TypeScript compiler. Keep this
// list explicit and pin runtime package versions to the audited lock graph.
// Strip only reviewed build-time files. Unrecognized versions stay intact.
const packages=['@types/node','undici-types'];
const runtimeDeclarations=new Map([
 ['protococktail','3.1058448691.0'],['lru-cache','11.6.0'],['protobufjs','7.6.6'],
 ['baileys','7.2.0'],['baileys-core','0.6.1'],['undici','7.28.0'],['pino','9.14.0']
]);
// Exact package versions and paths inspected in the production lockfile.
const developmentFiles=new Map([
 ['@pinojs/redact',['0.4.0','test benchmarks .github']],
 ['@types/node',['26.6.12','test']],
 ['atomic-sleep',['1.0.0','test.js .travis.yml']],
 ['dijkstrajs',['1.0.3','test .travis.yml']],
 ['on-exit-leak-free',['2.1.2','test .github']],
 ['pino',['9.14.0','test benchmarks examples .github .eslintrc docs docsify CNAME index.html favicon.ico favicon-16x16.png favicon-32x32.png pino-banner.png pino-logo-hire.png pino-tree.png pretty-demo.png inc-version.sh tsconfig.json']],
 ['pino-abstract-transport',['2.0.0','test .github']],
 ['pino-std-serializers',['7.1.0','test .github']],
 ['process-warning',['5.1.1','test benchmarks examples .github']],
 ['protobufjs',['7.6.6','ext/descriptor/test.js']],
 ['quick-format-unescaped',['4.0.4','test benchmark.js .github']],
 ['sonic-boom',['4.2.1','test types/tests bench.js example.js fixtures .taprc']],
 ['split2',['4.2.0','test.js bench.js']],
 ['thread-stream',['3.2.0','test bench.js .github .taprc tsconfig.json']],
 ...Object.entries({aspromise:'1.1.2',base64:'1.1.2',codegen:'2.0.5',eventemitter:'1.1.1',fetch:'1.1.1',float:'1.0.2',path:'1.1.2',pool:'1.1.0',utf8:'1.1.2'})
  .map(([name,version])=>['@protobufjs/'+name,[version,name==='float'?'tests bench':'tests']])
]);
function trim(app){
 const base=path.join(app,'node_modules');let bytes=0,files=0;
 if(!fs.existsSync(base)||!fs.lstatSync(base).isDirectory()||fs.lstatSync(base).isSymbolicLink())throw Error('Production dependency directory missing');
 function removeDev(file){
  const st=fs.lstatSync(file);
  if(st.isSymbolicLink()||/^(?:license|licence|notice|copyright)/i.test(path.basename(file)))return;
  if(st.isDirectory()){
   for(const entry of fs.readdirSync(file))removeDev(path.join(file,entry));
   if(!fs.readdirSync(file).length)fs.rmdirSync(file);
  }else if(st.isFile()){fs.unlinkSync(file);bytes+=st.size;files++;}
 }
 function walk(dir,stripMaps=false){
  for(const name of fs.readdirSync(dir)){
   const file=path.join(dir,name),st=fs.lstatSync(file);
   if(st.isSymbolicLink())continue;
   if(st.isDirectory()){if(name!=='node_modules')walk(file,stripMaps);continue;}
   if(st.isFile()&&(/\.d\.(?:ts|mts|cts)(?:\.map)?$/.test(name)||stripMaps&&/\.(?:js|mjs|cjs)\.map$/.test(name))){fs.unlinkSync(file);bytes+=st.size;files++;}
  }
 }
 for(const name of new Set([...packages,...runtimeDeclarations.keys(),...developmentFiles.keys()])){
  const parts=name.split('/');let dir=base,valid=true;
  for(const part of parts){dir=path.join(dir,part);if(!fs.existsSync(dir)){valid=false;break;}const st=fs.lstatSync(dir);if(!st.isDirectory()||st.isSymbolicLink()){valid=false;break;}}
  if(!valid)continue;
  const manifestFile=path.join(dir,'package.json');
  if(!fs.existsSync(manifestFile))continue;
  const st=fs.lstatSync(manifestFile);if(!st.isFile()||st.isSymbolicLink())continue;
  const manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
  if(manifest.name!==name)continue;
  const dev=developmentFiles.get(name);
  if(dev&&manifest.version===dev[0]){
   for(const entry of dev[1].split(' ')){
    let file=dir;
    for(const part of entry.split('/')){
     file=path.join(file,part);
     if(!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink()){file=null;break;}
    }
    if(file)removeDev(file);
   }
  }
  if(!packages.includes(name)&&!runtimeDeclarations.has(name))continue;
  if(runtimeDeclarations.has(name)){
   if(manifest.version!==runtimeDeclarations.get(name))continue;
  }else if(manifest.main||manifest.module||manifest.bin||manifest.exports)continue;
  walk(dir,runtimeDeclarations.has(name));
 }
 return {files,bytes};
}
if(require.main===module){
 if(!process.argv[2])throw Error('Missing Lite app directory');
 const result=trim(process.argv[2]);console.log('Removed '+result.files+' development files, '+(result.bytes/1048576).toFixed(2)+' MiB (uncompressed)');
}
module.exports={trim};
