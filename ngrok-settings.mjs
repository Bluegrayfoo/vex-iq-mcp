import fs from 'node:fs';
import path from 'node:path';
import {tunnelPlan} from './tunnel-config.mjs';
export function saveNgrokSettings(root,{url,authtoken}){
 const plan=tunnelPlan({provider:'ngrok',url},{root});
 const tokenFile=path.join(root,'.ngrok-authtoken');
 if(authtoken!==undefined&&typeof authtoken!=='string')throw Error('Enter a valid ngrok authtoken.');
 const token=authtoken?.trim();
 if(token&&(!/^[A-Za-z0-9_-]+$/.test(token)||token.length>1024))throw Error('Copy only the authtoken, without a shell command or spaces.');
 if(!token&&!fs.existsSync(tokenFile))throw Error('Enter the ngrok authtoken from your account dashboard.');
 if(token){fs.writeFileSync(tokenFile,token,{mode:0o600});fs.chmodSync(tokenFile,0o600);}
 const config={provider:'ngrok',url:plan.url};
 fs.writeFileSync(path.join(root,'.tunnel-config.json'),JSON.stringify(config,null,2),{mode:0o600});
 return {configured:true,url:plan.url,message:'Fixed domain saved. Run npm run tunnel to connect it. Your token stays on this computer.'};
}
