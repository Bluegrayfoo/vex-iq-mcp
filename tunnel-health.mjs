// Restart only when the local service is reachable but the public tunnel is not.
export function createTunnelHealth({localUrl,publicUrl,probe=async url=>{try{const response=await fetch(url,{method:'HEAD',headers:{'ngrok-skip-browser-warning':'true'},signal:AbortSignal.timeout(7000)});return response.ok;}catch{return false;}},restart}){
 let failures=0,busy=false,restarting=false;
 return async()=>{
  if(busy||restarting)return;busy=true;
  try{
   if(!await probe(localUrl)){failures=0;return;}
   if(await probe(publicUrl)){failures=0;return;}
   if(++failures>=2){restarting=true;restart();}
  }finally{busy=false;}
 };
}
