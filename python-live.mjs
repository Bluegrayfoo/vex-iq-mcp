import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {configId} from './config.mjs';
export function pythonKernel(config){return fs.readFileSync(new URL('./python-kernel.py',import.meta.url),'utf8').replace('__IQ_CONFIG__',JSON.stringify(config)).replace('__IQ_CONFIG_ID__',configId(config,'python'));}
export class PythonLive {
 constructor(bridge,{slot=6}={}){this.bridge=bridge;this.job=null;this.installing=false;this.slot=slot;this.abort=null;this.hadCode=false;}
 status(){return {runtime:this.bridge.runtime||'cpp',ready:this.bridge.runtime==='python'&&this.bridge.ready,installing:this.installing,slot:this.slot,job:this.job?structuredClone(this.job):null};}
 cancel(reason){this.abort?.abort();if(this.job&&['sending','running'].includes(this.job.status)){this.job.status='cancelled';this.job.reason=reason;}}
 observe(line){const marker='\x1eIQLIVEPY ',index=line.lastIndexOf(marker);if(index<0)return;try{const event=JSON.parse(line.slice(index+marker.length));if(this.job?.id!==event.id)return;Object.assign(this.job,event,{finished_at:new Date().toISOString()});if(event.status==='failed'){this.bridge.armed=false;this.bridge.ready=false;}}catch{}}
 async install(slot=6){if(!this.bridge.features?.includes('resident-python-v1'))throw Error('Refresh the IQ Control browser tab before installing Python; the old tab cannot perform a Python transfer.');if(!Number.isInteger(slot)||slot<1||slot>8)throw Error('Python bridge slot must be between 1 and 8.');if(this.bridge.armed)throw Error('Disarm robot control before the one-time Python bridge installation.');if(this.installing||this.bridge.pending.size||['compiling','transferring','starting'].includes(this.bridge.native?.job?.status))throw Error('Wait for the current robot operation.');this.cancel('Installing resident Python bridge');this.installing=true;this.hadCode=false;this.slot=slot;this.bridge.ready=false;
  try{await this.bridge.request({action:'download',lang:'python',slot,name:'IQ Python Live',binary:Buffer.from(pythonKernel(this.bridge.config),'utf8').toString('base64')},{allowUnready:true,timeoutMs:180000});await sleep(800);const result=await this.bridge.verify();const snapshot=await this.bridge.execute({action:'read'});if(snapshot.python_capabilities&&(snapshot.python_capabilities.exec===false||snapshot.python_capabilities.program_stop===false)){this.bridge.ready=false;throw Error('The installed VEX Python runtime lacks exec/eval or program_stop. Update Python support in VEXcode before using live snippets.');}return result;}finally{this.installing=false;}
 }
 async resume(){if(this.installing)throw Error('Wait for the Python bridge installation.');this.cancel('Restarting resident Python bridge');this.bridge.armed=false;this.bridge.ready=false;this.installing=true;this.hadCode=false;try{await this.bridge.request({action:'run_slot',slot:this.slot},{allowUnready:true,priority:true,timeoutMs:15000});await sleep(800);return await this.bridge.verify();}finally{this.installing=false;}}
 async stop(){this.cancel('Emergency stop requested');this.bridge.armed=false;this.bridge.ready=false;return this.bridge.request({action:'stop'},{allowUnready:true,priority:true,timeoutMs:15000});}
 start(code,{mode='exec'}={}){
  if(typeof code!=='string'||!code.trim()||code.length>64000)throw Error('Supply a nonempty Python snippet up to 64000 characters; the brain VM also has a memory limit.');if(!['exec','eval'].includes(mode))throw Error('Mode must be exec or eval.');
  if(!this.bridge.features?.includes('resident-python-v1'))throw Error('Refresh the IQ Control browser tab to enable resident Python support.');if(this.bridge.runtime!=='python'||!this.bridge.ready)throw Error('Install or resume the resident Python bridge once in the app first. Snippets never install/restart it automatically.');
  if(!this.bridge.armed)throw Error('Enable robot control locally before running Python code.');if(this.bridge.sequence?.status==='running'||this.bridge.pending.size||['sending','running'].includes(this.job?.status))throw Error('Wait for the current job, or stop it first.');
  const job={id:randomUUID(),status:'sending',mode,started_at:new Date().toISOString(),transfer:'stdin only; no program download or restart'},controller=new AbortController();this.hadCode=true;this.job=job;this.abort=controller;
  this.task=(async()=>{try{const payload=Buffer.from(JSON.stringify({code,mode}),'utf8').toString('base64');
   if(payload.length<=640){await this.bridge.request(`24 0 0 0 ${job.id} ${payload}`);}else{await this.bridge.request('20 0 0 0');for(let i=0;i<payload.length;i+=640){controller.signal.throwIfAborted();await this.bridge.request(`21 0 0 0 ${payload.slice(i,i+640)}`);}controller.signal.throwIfAborted();await this.bridge.request(`22 0 0 0 ${job.id}`);}
   controller.signal.throwIfAborted();if(job.status==='sending')job.status='running';job.submitted_at=new Date().toISOString();
  }catch(error){if(!['cancelled','failed'].includes(job.status)){job.status='failed';job.error=error.message;}this.bridge.armed=false;}})();return this.status();
 }
}
