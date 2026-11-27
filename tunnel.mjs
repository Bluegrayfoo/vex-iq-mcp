import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url)),file=path.join(root,'.tunnel-url');
const local=path.join(root,'tools',process.platform==='win32'?'cloudflared.exe':'cloudflared');
const bin=process.env.CLOUDFLARED||(fs.existsSync(local)?local:'cloudflared');
const child=spawn(bin,['tunnel','--url',`http://127.0.0.1:${process.env.MCP_PORT||5181}`,'--no-autoupdate'],{stdio:['inherit','pipe','pipe']});
let captured='';
function output(data,stream){stream.write(data);captured=(captured+data).slice(-10000);const match=captured.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);if(match)fs.writeFileSync(file,match[0],{mode:0o600});}
child.stdout.on('data',d=>output(d,process.stdout));child.stderr.on('data',d=>output(d,process.stderr));
child.on('error',e=>{fs.rmSync(file,{force:true});console.error('Could not run cloudflared: '+e.message+'\nInstall it first (macOS: brew install cloudflared), or set CLOUDFLARED to its executable path. See README.md.');process.exitCode=1;});
child.on('exit',code=>{fs.rmSync(file,{force:true});process.exitCode=code||0;});
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>child.kill(sig));
