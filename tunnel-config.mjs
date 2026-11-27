import path from 'node:path';
export function tunnelPlan(config,{root,port=5181,cloudflared='cloudflared',ngrok='ngrok'}={}){
 if(!config||config.provider==='quick')return {bin:cloudflared,args:['tunnel','--url',`http://127.0.0.1:${port}`,'--no-autoupdate'],url:null};
 const url=new URL(config.url);if(url.protocol!=='https:'||url.pathname!=='/'||url.search||url.hash||url.username||url.password)throw Error('The fixed tunnel URL must be an HTTPS origin without a path, query or credentials.');
 if(config.provider==='ngrok')return {bin:config.executable||ngrok,args:['http',String(port),'--url',url.origin,'--log','stdout','--log-format','json'],url:url.origin};
 if(config.provider==='cloudflare'){
  if(!config.tunnel||!config.config_file)throw Error('Cloudflare named tunnels require tunnel and config_file.');
  return {bin:config.executable||cloudflared,args:['tunnel','--config',path.resolve(root,config.config_file),'--no-autoupdate','run',config.tunnel],url:url.origin};
 }
 throw Error('Unknown tunnel provider. Use ngrok, cloudflare, or quick.');
}
