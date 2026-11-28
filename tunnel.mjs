import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createTunnelHealth} from './tunnel-health.mjs';
import {tunnelPlan} from './tunnel-config.mjs';
const root=path.dirname(fileURLToPath(import.meta.url)),file=path.join(root,'.tunnel-url');
const local=path.join(root,'tools',process.platform==='win32'?'cloudflared.exe':'cloudflared');
const bin=process.env.CLOUDFLARED||(fs.existsSync(local)?local:'cloudflared');
const configPath=path.join(root,'.tunnel-config.json');
const config=fs.existsSync(configPath)?JSON.parse(fs.readFileSync(configPath,'utf8')):{provider:'quick'};
const plan=tunnelPlan(config,{root,port:process.env.MCP_PORT||5181,cloudflared:bin,ngrok:process.env.NGROK||'ngrok'});
if(config.provider==='ngrok'&&!config.executable&&!process.argv.includes('--ngrok-worker')){
 let worker=null,stopping=false,retryTimer=null,killTimer=null,attempt=0;
 const launch=()=>{if(stopping)return;const started=Date.now();worker=spawn(process.execPath,[fileURLToPath(import.meta.url),'--ngrok-worker'],{cwd:root,stdio:['ignore','inherit','inherit']});
  worker.once('error',error=>console.error('Could not start tunnel worker: '+error.message));
  worker.once('close',()=>{clearTimeout(killTimer);if(stopping)return;attempt=Date.now()-started>60000?0:attempt+1;const delay=Math.min(30000,1000*2**Math.min(attempt,5));console.error('Tunnel worker stopped; reconnecting at the same fixed URL in '+delay/1000+' seconds.');retryTimer=setTimeout(launch,delay);});
 };
 const close=()=>{stopping=true;clearTimeout(retryTimer);if(worker?.exitCode===null){worker.kill('SIGTERM');killTimer=setTimeout(()=>worker?.kill('SIGKILL'),3000);killTimer.unref();}};
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,close);
 launch();
}else if(config.provider==='ngrok'&&!config.executable){
 const tokenFile=path.join(root,'.ngrok-authtoken');
 const token=process.env.NGROK_AUTHTOKEN||(fs.existsSync(tokenFile)?fs.readFileSync(tokenFile,'utf8').trim():'');
 if(!token)throw Error('Set up your ngrok token and fixed domain in the local control page first.');
 const {default:ngrok}=await import('@ngrok/ngrok');
 try{
  const listener=await ngrok.forward({addr:`http://127.0.0.1:${process.env.MCP_PORT||5181}`,authtoken:token,domain:new URL(plan.url).hostname,onStatusChange:status=>console.log('ngrok connection: '+status)});
  const actual=new URL(listener.url()).origin;
  if(actual!==plan.url){await listener.close();throw Error('ngrok returned a different hostname. Refusing to change the configured MCP URL.');}
  fs.writeFileSync(file,actual,{mode:0o600});console.log('Fixed MCP origin connected: '+actual+'\nKeep this process running.');
  const close=async()=>{try{await listener.close();}catch{}finally{process.exit();}};
  for(const sig of ['SIGINT','SIGTERM'])process.on(sig,close);
  // API/agent launches can close stdin. Keep a referenced event-loop handle so
  // the native SDK forwarder remains alive in both terminals and background jobs.
  const health=createTunnelHealth({localUrl:`http://127.0.0.1:${process.env.MCP_PORT||5181}/iphonex`,publicUrl:actual+'/iphonex',restart:()=>{console.error('Tunnel endpoint is unhealthy while the local server is reachable; restarting the ngrok worker.');process.exit(75);}});
  const keepAlive=setInterval(()=>health().catch(()=>{}),15000);
  process.once('exit',()=>clearInterval(keepAlive));
  process.stdin.resume();await new Promise(()=>{});
 }catch(error){console.error(String(error.message).replaceAll(token,'[redacted]'));process.exitCode=1;}
}else{
if(plan.url){fs.writeFileSync(file,plan.url,{mode:0o600});console.log('Fixed MCP origin: '+plan.url);}else console.warn('TEMPORARY URL: Quick Tunnel addresses change. Configure .tunnel-config.json for a fixed URL.');
const child=spawn(plan.bin,plan.args,{stdio:['inherit','pipe','pipe']});
let captured='';
function output(data,stream){stream.write(data);captured=(captured+data).slice(-10000);if(!plan.url){const match=captured.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);if(match)fs.writeFileSync(file,match[0],{mode:0o600});}}
child.stdout.on('data',d=>output(d,process.stdout));child.stderr.on('data',d=>output(d,process.stderr));
child.on('error',e=>{fs.rmSync(file,{force:true});console.error('Could not run cloudflared: '+e.message+'\nInstall it first (macOS: brew install cloudflared), or set CLOUDFLARED to its executable path. See README.md.');process.exitCode=1;});
child.on('exit',code=>{fs.rmSync(file,{force:true});process.exitCode=code||0;});
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>child.kill(sig));
}
