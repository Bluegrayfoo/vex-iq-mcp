// The dashboard can own Bluetooth or use the bridge already owned by the setup tab.
export function createDashboardBridge({onChange,onNotice,getPin}){
 let socket=null,ready=false,remoteArmed=false,installing=false,buffer='',writing=Promise.resolve();const pending=new Map();let link;
 const send=msg=>{if(msg.type==='state')msg.features=['resident-python-v1','native-cpp-v1'];return link?.send(msg);};
 function invalidate(reason){ready=false;remoteArmed=false;send({type:'state',ready:false});for(const p of pending.values())p.reject(Error(reason));pending.clear();onChange();}
 const transport=new IQBluetooth.Transport({onData:text=>{
  send({type:'console',text});buffer=(buffer+text).slice(-64000);
  if(/MemoryError: memory allocation failed/.test(buffer)){invalidate('Python memory exhausted.');onNotice('Python memory exhausted. Install the low-memory Python bridge from Advanced controls.',true);buffer='';return;}
  let i;while((i=buffer.indexOf('\n'))>=0){let line=buffer.slice(0,i);buffer=buffer.slice(i+1);const marker=line.lastIndexOf('\x1eIQMCP ');if(marker<0)continue;try{const r=JSON.parse(line.slice(marker+7)),p=pending.get(r.id);if(p){pending.delete(r.id);p.resolve(r);}}catch{}}
 },onState:state=>{if(!state.connected)invalidate('Bluetooth disconnected.');onChange();}});
 const enqueue=(text,allowed=()=>true)=>{const work=writing.catch(()=>{}).then(()=>allowed()?transport.input(text):undefined);writing=work;return work;};
 const heartbeat=IQHeartbeat.create({enabled:()=>transport.ready&&ready&&remoteArmed&&!installing&&socket?.readyState===1,write:enqueue,onFailure:error=>{invalidate(error.message);onNotice(error.message,true);}});
 function command(msg){if(!transport.ready)throw Error('Bluetooth is disconnected.');if(installing)throw Error('Wait for the program transfer.');return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(msg.id);reject(Error('No brain acknowledgement.'));},2300);pending.set(msg.id,{resolve:r=>{clearTimeout(timer);resolve(r);},reject:e=>{clearTimeout(timer);reject(e);}});enqueue(`${msg.id} ${msg.command}\n`).catch(error=>{const p=pending.get(msg.id);pending.delete(msg.id);p?.reject(error);});}).then(r=>{if(r.runtime_stopped){ready=false;remoteArmed=false;}if(msg.command.startsWith('1 ')&&r.ok&&r.armed){ready=true;remoteArmed=true;enqueue('0 0 0 0 0\n').catch(()=>{});}send({type:'state',ready});return r;});}
 link=IQLocalLink.create({url:()=>`ws://${location.host}/bridge`,onOpen:ws=>{socket=ws;ready=false;remoteArmed=false;send({type:'state',ready:false});onChange();},onMessage:async(msg,reply)=>{
  if(msg.type==='verification_complete'){ready=true;send({type:'state',ready:true});onChange();return;}
  if(msg.type==='tick'){remoteArmed=msg.armed;send({type:'state',ready});await heartbeat.tick();return;}
  if(msg.type==='command'){try{reply({type:'result',id:msg.id,result:await command(msg)});}catch(error){reply({type:'result',id:msg.id,error:error.message});}return;}
  if(msg.type!=='native')return;
  try{let result;
   if(msg.action==='download'){installing=true;ready=false;send({type:'state',ready:false});buffer='';const bytes=Uint8Array.from(atob(msg.binary),c=>c.charCodeAt(0));result=await transport.download({slot:msg.slot,name:msg.name,lang:msg.lang||'cpp',bytes,run:true},p=>onNotice('Installing bridge · '+Math.round(p.percent||0)+'%'));ready=true;}
   else if(msg.action==='run_slot'){ready=false;buffer='';result=await transport.run(msg.slot);ready=true;}
   else if(msg.action==='stop'){if(installing){transport.disconnect();throw Error('Transfer stopped. Use the brain’s physical stop if necessary.');}result=await transport.stop();ready=false;remoteArmed=false;}
   else throw Error('Unknown bridge operation.');
   reply({type:'result',id:msg.id,result:{ok:true,...result}});send({type:'state',ready});
  }catch(error){reply({type:'result',id:msg.id,error:error.message});}finally{installing=false;onChange();}
 },onClose:event=>{socket=null;invalidate('Mac bridge connection closed.');onNotice(event.code===1008?'Another tab owns Bluetooth. This dashboard can use its connected bridge.':'Mac link interrupted. Remote control is disarmed; Bluetooth may still be connected.',event.code!==1008);}});
 return {connect(){link.start();return transport.connect(getPin);},disconnect(){ready=false;remoteArmed=false;transport.disconnect();},verified(){ready=true;send({type:'state',ready:true});},enabled(){remoteArmed=true;},disabled(){remoteArmed=false;},owns:()=>transport.ready,connected:()=>socket?.readyState===1,busy:()=>installing};
}
