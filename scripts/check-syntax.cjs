'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
for(const dir of ['src','scripts','test'])for(const file of fs.readdirSync(dir)){if(/\.(?:cjs|js|mjs)$/.test(file))execFileSync(process.execPath,['--check',path.join(dir,file)],{stdio:'inherit'});}
