import {commandSchema,wire,configId,sequenceStepsSchema} from './config.mjs';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
export class Bridge {
 constructor(config){this.config=config;this.armed=false;this.ready=false;this.socket=null;this.pending=new Map();this.seq=Date.now()%1000000000;this.lastSeen=0;this.latest=null;this.events=[];this.sequence=null;this.sequenceAbort=null;}
 record(event){this.events.push({at:new Date().toISOString(),...event});if(this.events.length>30)this.events.shift();}
 status(){return {connected:!!this.socket,ready:this.ready,armed:this.armed,config:this.config,configId:configId(this.config),latest:this.latest,recent_events:this.events,sequence:this.sequenceStatus()};}
 sequenceStatus(){return this.sequence?structuredClone(this.sequence):null;}
 cancelSequence(reason){if(this.sequence?.status==='running'){this.sequence.status='cancelled';this.sequence.reason=reason;this.sequence.finished_at=new Date().toISOString();this.sequenceAbort?.abort();this.record({action:'sequence_cancelled',reason});}}
 attach(socket){if(this.socket)throw Error('A browser already owns the Bluetooth bridge. Close that tab first.');this.socket=socket;this.ready=false;this.armed=false;this.lastSeen=Date.now();}
 detach(){this.cancelSequence('Browser bridge disconnected');this.record({action:'disarm',reason:'Browser bridge disconnected'});this.socket=null;this.ready=false;this.armed=false;for(const p of this.pending.values())p.reject(Error('Bluetooth bridge disconnected'));this.pending.clear();}
 message(msg){this.lastSeen=Date.now();if(msg.type==='state'){this.ready=msg.ready===true;if(!this.ready){this.cancelSequence('Brain connection or firmware verification lost');this.armed=false;this.latest=null;}return;}
 if(msg.type==='result'){const p=this.pending.get(msg.id);if(!p)return;this.pending.delete(msg.id);if(msg.error)p.reject(Error(msg.error));else p.resolve(msg.result);}}
 async request(command,{allowUnready=false,priority=false}={}){
  if(!this.socket||(!allowUnready&&!this.ready))throw Error('Pair the brain and verify the control program in the local site first.');
  if(this.pending.size&&!priority)throw Error('A robot command is already in progress. Try again after it completes.');
  if(priority){for(const p of this.pending.values())p.reject(Error('Interrupted by STOP'));this.pending.clear();}
  const id=++this.seq;
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);this.cancelSequence('Brain acknowledgement timed out');this.armed=false;reject(Error('Brain acknowledgement timed out; control disarmed. Do not assume the command failed to execute.'));},2500);
   this.pending.set(id,{resolve:r=>{clearTimeout(timer);resolve(r);},reject:e=>{clearTimeout(timer);reject(e);}});
   this.socket.send(JSON.stringify({type:'command',id,command}));
  });
 }
 async arm(){if(this.sequence?.status==='running')throw Error('Cancel the running sequence before re-arming.');if(!this.ready)throw Error('Verify the running firmware first.');const r=await this.request('1 0 0 0');if(!r?.ok||!r.armed)throw Error('Brain did not confirm arming.');this.armed=true;this.record({action:'arm',reason:'Enabled locally'});return this.status();}
 validatePorts(c){
  const expected={motor:'motor',pneumatic:'pneumatic',pump:'pneumatic'}[c.action];if(expected&&this.config[c.port-1]!==expected)throw Error(`Port ${c.port} is not configured as ${expected}.`);
  if(c.action==='motors')for(const m of c.motors)if(this.config[m.port-1]!=='motor')throw Error(`Port ${m.port} is not configured as motor. No motors were started.`);
 }
 startSequence(input){const steps=sequenceStepsSchema.parse(input);if(this.sequence?.status==='running')throw Error('A sequence is already running. Cancel it first.');if(!this.armed||!this.ready||!this.socket)throw Error('Connect, verify and enable control locally before starting a sequence.');if(this.pending.size)throw Error('Wait for the current robot command.');for(const step of steps)this.validatePorts(step);
  const job={id:randomUUID(),status:'running',step:0,total_steps:steps.length,started_at:new Date().toISOString(),results:[]};const controller=new AbortController();this.sequence=job;this.sequenceAbort=controller;this.record({action:'sequence_started',id:job.id,total_steps:steps.length});
  this.sequenceTask=(async()=>{try{for(let i=0;i<steps.length;i++){controller.signal.throwIfAborted();if(!this.armed||!this.ready)throw Error('Control was disarmed or the brain disconnected');job.step=i+1;const step=steps[i];job.current_action=step.action;if(step.action==='wait'){await sleep(step.duration_ms,undefined,{signal:controller.signal});}else{const result=await this.execute(step,{sequenceId:job.id});controller.signal.throwIfAborted();job.results.push({step:i+1,result});if(['motor','motors','pump'].includes(step.action)&&step.duration_ms>0){await sleep(step.duration_ms,undefined,{signal:controller.signal});controller.signal.throwIfAborted();const stopStep=step.action==='motor'?{action:'motor',port:step.port,speed:0,duration_ms:null}:step.action==='motors'?{action:'motors',motors:step.motors.map(m=>({port:m.port,speed:0})),duration_ms:null}:{action:'pump',port:step.port,duration_ms:0};await this.execute(stopStep,{sequenceId:job.id});}}controller.signal.throwIfAborted();}job.status='completed';job.finished_at=new Date().toISOString();this.record({action:'sequence_completed',id:job.id});}
   catch(error){if(job.status==='running'){job.status='failed';job.reason=error.message;job.finished_at=new Date().toISOString();this.record({action:'sequence_failed',reason:error.message});try{await this.execute({action:'stop'});}catch{this.armed=false;}}}
  })();return this.sequenceStatus();
 }
 async execute(input,{sequenceId}={}){const c=commandSchema.parse(input);
  if(c.action==='stop'){this.cancelSequence('Emergency stop requested');this.record({action:'disarm',reason:'Emergency stop requested'});this.armed=false;const r=await this.request(wire(c),{allowUnready:true,priority:true});if(!r?.ok)throw Error('Brain did not confirm STOP');return r;}
  if(this.sequence?.status==='running'&&sequenceId!==this.sequence.id&&c.action!=='read')throw Error('A sequence is running. Cancel it before sending other actions.');
  if(c.action!=='read'&&!this.armed)throw Error('Control is disarmed. Enable control in the local site.');
  this.validatePorts(c);
  this.record({action:c.action});
  const r=await this.request(wire(c));if(!r?.ok){if(r?.armed===false){this.cancelSequence('Brain reported disarmed');this.record({action:'disarm',reason:'Brain reported disarmed; watchdog or physical stop'});this.armed=false;}throw Error('Brain rejected the command (check arming, device connection and port configuration).');}
  if(c.action==='read'){if(r.configId!==configId(this.config)){this.cancelSequence('Firmware configuration changed');this.ready=false;this.armed=false;throw Error('Firmware configuration differs. Install the current configuration.');}if(this.armed&&!r.armed){this.cancelSequence('Brain reported disarmed');this.record({action:'disarm',reason:'Brain reported disarmed; watchdog or physical stop'});}this.armed=!!r.armed;this.latest={...r,received_at:new Date().toISOString()};return this.latest;}
  return {...r,...(['motor','motors','pump'].includes(c.action)?{accepted:true,completion:c.duration_ms===null?'Continuous command accepted. It remains active until explicitly stopped, replaced, or the watchdog/emergency stop triggers.':'Command acknowledged, not yet completed. Actuators stop automatically at their duration deadline; control remains enabled. Do not call stop_all as routine cleanup; it is an emergency disarm. Read sensors to observe results.'}:{})};
 }
 async verify(){const r=await this.request('3 0 0 0',{allowUnready:true});if(!r?.ok||r.configId!==configId(this.config))throw Error('No matching control program. Install the bridge into a slot, or run its slot again.');this.ready=true;this.armed=false;await this.execute({action:'stop'});return this.status();}
}
