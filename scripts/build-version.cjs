'use strict';
const fs=require('node:fs'),{execFileSync}=require('node:child_process');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
// Count first-parent commits since the version bump. PR runs and retries
// must never consume patch numbers or change the version of a given commit.
function buildVersion(base,distance){
 if(!/^\d+\.\d+\.\d+$/.test(base)||!Number.isSafeInteger(distance)||distance<0)throw Error('Invalid version');
 const [major,minor,patch]=base.split('.');
 return [major,minor,Number(patch)+distance].join('.');
}
if(require.main===module){
 const pkg=JSON.parse(git('show','HEAD:package.json'));
 if(process.env.GITHUB_RUN_NUMBER){
  if(git('rev-parse','--is-shallow-repository')!=='false')throw Error('Versioning requires history');
  const anchor=git('log','--first-parent','-1','--format=%H','-G','^  "version":','--','package.json');
  if(!anchor)throw Error('Missing version anchor');
  pkg.version=buildVersion(pkg.version,Number(git('rev-list','--first-parent','--count',anchor+'..HEAD')));
  fs.writeFileSync('package.json',JSON.stringify(pkg,null,2)+'\n');
 }
 console.log('Build version:',pkg.version);
}
module.exports={buildVersion};
