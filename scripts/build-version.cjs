'use strict';
const fs=require('node:fs');
const pkg=JSON.parse(fs.readFileSync('package.json','utf8'));
if(process.env.GITHUB_RUN_NUMBER){
  const parts=pkg.version.split('.');
  const run=Number(process.env.GITHUB_RUN_NUMBER);
  if(parts.length!==3||!parts.every(p=>/^\d+$/.test(p))||!Number.isSafeInteger(run)||run<1)throw Error('Invalid version');
  pkg.version=parts[0]+'.'+parts[1]+'.'+Math.max(Number(parts[2]),run);
  fs.writeFileSync('package.json',JSON.stringify(pkg,null,2)+'\n');
}
console.log('Build version:',pkg.version);
