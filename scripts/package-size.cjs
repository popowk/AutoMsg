'use strict';
const fs=require('node:fs'),path=require('node:path');
function size(file){
 const st=fs.lstatSync(file);
 if(st.isSymbolicLink())return 0;
 if(!st.isDirectory())return st.size;
 return fs.readdirSync(file).reduce((sum,name)=>sum+size(path.join(file,name)),0);
}
function breakdown(root){
 if(!fs.existsSync(root))return [];
 return fs.readdirSync(root).map(name=>[name,size(path.join(root,name))]).sort((a,b)=>b[1]-a[1]);
}
function modules(root){
 if(!fs.existsSync(root))return [];
 const rows=[];
 for(const name of fs.readdirSync(root)){
  const entry=path.join(root,name);
  if(name.startsWith('@')&&fs.lstatSync(entry).isDirectory()){
   for(const child of fs.readdirSync(entry))rows.push([name+'/'+child,size(path.join(entry,child))]);
  }else rows.push([name,size(entry)]);
 }
 return rows.sort((a,b)=>b[1]-a[1]);
}
const mib=n=>(n/1048576).toFixed(2);
function report(app){
 const resources=process.platform==='darwin'?path.join(app,'Contents','Resources'):path.join(app,'resources');
 if(!fs.existsSync(resources))throw Error('Packaged resources missing');
 if(['node','node.exe'].some(name=>fs.existsSync(path.join(resources,name))))throw Error('Node.js must not be bundled');
 if(['xray','xray.exe'].some(name=>fs.existsSync(path.join(resources,name))))throw Error('Xray must not be bundled');
 const root=process.platform==='darwin'?path.join(app,'Contents'):app;
 const lines=['### AutoMsg package size ('+process.platform+'/'+process.arch+')','Total application: '+mib(size(app))+' MiB (logical file size; symlinks excluded)','','| Component | MiB |','| --- | ---: |'];
 for(const [name,n] of breakdown(root))lines.push('| '+name+' | '+mib(n)+' |');
 lines.push('','| Resources | MiB |','| --- | ---: |');
 for(const [name,n] of breakdown(resources))lines.push('| '+name+' | '+mib(n)+' |');
 const deps=path.join(resources,'app','node_modules');
 lines.push('','| Largest unpacked dependencies | MiB |','| --- | ---: |');
 for(const [name,n] of modules(deps).slice(0,20))lines.push('| '+name+' | '+mib(n)+' |');
 return lines.join('\n')+'\n';
}
if(require.main===module){
 const result=report(process.argv[2]);console.log(result);
 if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,result+'\n');
}
module.exports={size,breakdown,modules,report};
