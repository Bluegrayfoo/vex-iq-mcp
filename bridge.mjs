import {commandSchema,wire,configId} from './config.mjs';
export class Bridge {
 constructor(config){this.config=config;this.armed=false;this.ready=false;this.socket=null;this.pending=new Map();this.seq=Date.now()%1000000000;this.lastSeen=0;this.latest=null;this.events=[];}
 record(event){this.events.push({at:new Date().toISOString(),...event});if(this.events.length>30)this.events.shift();}
 status(){return {connected:!!this.socket,ready:this.ready,armed:this.armed,config:this.config,configId:configId(this.config),latest:this.latest,recent_events:this.events};}
 attach(socket){if(this.socket)throw Error('A browser already owns the Bluetooth bridge. Close that tab first.');this.socket=socket;this.ready=false;this.armed=false;this.lastSeen=Date.now();}
 detach(){this.record({action:'disarm',reason:'Browser bridge disconnected'});this.socket=null;this.ready=false;this.armed=false;for(const p of this.pending.values())p.reject(Error('Bluetooth bridge disconnected'));this.pending.clear();}
 message(msg){this.lastSeen=Date.now();if(msg.type==='state'){this.ready=msg.ready===true;if(!this.ready){this.armed=false;this.latest=null;}return;}
 if(msg.type==='result'){const p=this.pending.get(msg.id);if(!p)return;this.pending.delete(msg.id);if(msg.error)p.reject(Error(msg.error));else p.resolve(msg.result);}}
 async request(command,{allowUnready=false,priority=false}={}){
  if(!this.socket||(!allowUnready&&!this.ready))throw Error('Pair the brain and verify the control program in the local site first.');
  if(this.pending.size&&!priority)throw Error('A robot command is already in progress. Try again after it completes.');
  if(priority){for(const p of this.pending.values())p.reject(Error('Interrupted by STOP'));this.pending.clear();}
  const id=++this.seq;
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);this.armed=false;reject(Error('Brain acknowledgement timed out; control disarmed. Do not assume the command failed to execute.'));},2500);
   this.pending.set(id,{resolve:r=>{clearTimeout(timer);resolve(r);},reject:e=>{clearTimeout(timer);reject(e);}});
   this.socket.send(JSON.stringify({type:'command',id,command}));
  });
 }
 async arm(){if(!this.ready)throw Error('Verify the running firmware first.');const r=await this.request('1 0 0 0');if(!r?.ok||!r.armed)throw Error('Brain did not confirm arming.');this.armed=true;this.record({action:'arm',reason:'Enabled locally'});return this.status();}
 async execute(input){const c=commandSchema.parse(input);
  if(c.action==='stop'){this.record({action:'disarm',reason:'Emergency stop requested'});this.armed=false;const r=await this.request(wire(c),{allowUnready:true,priority:true});if(!r?.ok)throw Error('Brain did not confirm STOP');return r;}
  if(c.action!=='read'&&!this.armed)throw Error('Control is disarmed. Enable control in the local site.');
  const expected={motor:'motor',pneumatic:'pneumatic',pump:'pneumatic'}[c.action];if(expected&&this.config[c.port-1]!==expected)throw Error(`Port ${c.port} is not configured as ${expected}.`);
  if(c.action==='motors')for(const m of c.motors)if(this.config[m.port-1]!=='motor')throw Error(`Port ${m.port} is not configured as motor. No motors were started.`);
  this.record({action:c.action});
  const r=await this.request(wire(c));if(!r?.ok){if(r?.armed===false){this.record({action:'disarm',reason:'Brain reported disarmed; watchdog or physical stop'});this.armed=false;}throw Error('Brain rejected the command (check arming, device connection and port configuration).');}
  if(c.action==='read'){if(r.configId!==configId(this.config)){this.ready=false;this.armed=false;throw Error('Firmware configuration differs. Install the current configuration.');}if(this.armed&&!r.armed)this.record({action:'disarm',reason:'Brain reported disarmed; watchdog or physical stop'});this.armed=!!r.armed;this.latest={...r,received_at:new Date().toISOString()};return this.latest;}
  return {...r,...(['motor','motors','pump'].includes(c.action)?{accepted:true,completion:'Command acknowledged, not yet completed. Actuators stop automatically at their duration deadline; control remains enabled. Do not call stop_all as routine cleanup; it is an emergency disarm. Read sensors to observe results.'}:{})};
 }
 async verify(){const r=await this.request('3 0 0 0',{allowUnready:true});if(!r?.ok||r.configId!==configId(this.config))throw Error('No matching control program. Install the bridge into a slot, or run its slot again.');this.ready=true;this.armed=false;await this.execute({action:'stop'});return this.status();}
}
