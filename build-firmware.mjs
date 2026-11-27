import {firmware} from './firmware.mjs';
import {buildCpp} from './compiler.cjs';
import fs from 'node:fs';
const config=['motor','motor','pneumatic','distance','optical','bumper','touchled','sonar','color','gyro','none','none'];
const source=firmware(config);fs.writeFileSync('firmware.cpp',source);
const result=await buildCpp(source);
try {console.log(result.out);if(result.ok)fs.copyFileSync(result.bin,'firmware.bin');else process.exitCode=1;}
finally {if(result.dir)fs.rmSync(result.dir,{recursive:true,force:true});}
