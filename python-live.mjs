import fs from 'node:fs';
import {brainLogo} from './logo.mjs';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {configId} from './config.mjs';
export function pythonKernel(config){return fs.readFileSync(new URL('./python-kernel.py',import.meta.url),'utf8').replace('__IQ_LOGO_BASE64__',brainLogo.runs_base64).replace('__IQ_CONFIG__',JSON.stringify(config)).replace('__IQ_CONFIG_ID__',configId(config,'python'));}
export function pythonBootstrap(){return fs.readFileSync(new URL('./python-bootstrap.py',import.meta.url),'utf8');}
export function pythonBlocks(config){
 const source=pythonKernel(config).replace(/\nif __name__ == '__main__':[\s\S]*$/, '\n');
 const blocks=[];let block='';
 for(const line of source.split('\n')){if(line&& !/^\s|#|(?:except|elif|else|finally)\b/.test(line)&&block.trim()){blocks.push(block);block='';}block+=line+'\n';}
 if(block.trim())blocks.push(block);
 return blocks.filter(s=>s.split('\n').some(line=>line.trim()&&!line.trim().startsWith('#')));
}
export class PythonLive {
 constructor(bridge,{slot=6}={}){this.bridge=bridge;this.job=null;this.installing=false;this.slot=slot;this.abort=null;this.hadCode=false;this.loading=false;this.memoryFree=null;}
 status(){return {runtime:this.bridge.runtime||'cpp',ready:this.bridge.runtime==='python'&&this.bridge.ready,installing:this.installing,loading:this.loading,memory_free_bytes:this.memoryFree,slot:this.slot,job:this.job?structuredClone(this.job):null};}
 cancel(reason){this.abort?.abort();if(this.job&&['sending','running'].includes(this.job.status)){this.job.status='cancelled';this.job.reason=reason;}}
 observe(line){const marker='\x1eIQLIVEPY ',index=line.lastIndexOf(marker);if(index<0)return;try{const event=JSON.parse(line.slice(index+marker.length));if(this.job?.id!==event.id)return;Object.assign(this.job,event,{finished_at:new Date().toISOString()});if(event.status==='failed'){this.bridge.armed=false;this.bridge.ready=false;}}catch{}}
 async install(slot=6){if(!this.bridge.features?.includes('resident-python-v1'))throw Error('Refresh the IQ Control browser tab before installing Python; the old tab cannot perform a Python transfer.');if(!Number.isInteger(slot)||slot<1||slot>8)throw Error('Python bridge slot must be between 1 and 8.');if(this.bridge.armed)throw Error('Disarm robot control before the one-time Python bridge installation.');if(this.installing||this.bridge.pending.size||['compiling','transferring','starting'].includes(this.bridge.native?.job?.status))throw Error('Wait for the current robot operation.');this.cancel('Installing resident Python bridge');this.installing=true;this.hadCode=false;this.slot=slot;this.bridge.ready=false;
  try{await this.bridge.request({action:'download',lang:'python',slot,name:'IQ Python Live',binary:Buffer.from(pythonBootstrap(),'utf8').toString('base64')},{allowUnready:true,timeoutMs:180000});await sleep(800);await this.loadResident();const result=await this.bridge.verify();const snapshot=await this.bridge.execute({action:'read'});if(snapshot.python_capabilities&&(snapshot.python_capabilities.exec===false||snapshot.python_capabilities.program_stop===false)){this.bridge.ready=false;throw Error('The installed VEX Python runtime lacks exec/eval or program_stop. Update Python support in VEXcode before using live snippets.');}return result;}finally{this.installing=false;}
 }
 async resume(){if(this.installing)throw Error('Wait for the Python bridge installation.');this.cancel('Restarting resident Python bridge');this.bridge.armed=false;this.bridge.ready=false;this.installing=true;this.hadCode=false;try{await this.bridge.request({action:'run_slot',slot:this.slot},{allowUnready:true,priority:true,timeoutMs:15000});await sleep(800);await this.loadResident();return await this.bridge.verify();}finally{this.installing=false;}}
 async loadResident(){
  this.loading=true;
  const request=async command=>{const r=await this.bridge.request(command,{allowUnready:true,timeoutMs:8000});if(!r?.ok||r.loader!==1)throw Error(r?.error||'Install the updated Python bridge once; the installed slot does not support low-memory startup.');return r;};
  try{const first=await request('26 0 0 0');this.memoryFree=first.memory_free??null;
   for(const source of pythonBlocks(this.bridge.config)){const payload=Buffer.from(source,'utf8').toString('base64');await request('27 0 0 0');for(let offset=0;offset<payload.length;offset+=580)await request('27 1 0 0 '+payload.slice(offset,offset+580));await request('27 2 0 0');}
   const last=await request('26 0 0 0');this.memoryFree=last.memory_free??null;await request('28 0 0 0');
  }catch(error){this.bridge.ready=false;this.bridge.armed=false;throw Error('Python startup failed: '+error.message);}finally{this.loading=false;}
 }
 async stop(){this.cancel('Emergency stop requested');this.bridge.armed=false;this.bridge.ready=false;return this.bridge.request({action:'stop'},{allowUnready:true,priority:true,timeoutMs:15000});}
 start(code,{mode='exec',sequenceId}={}){
  if(typeof code!=='string'||!code.trim()||code.length>64000)throw Error('Supply a nonempty Python snippet up to 64000 characters; the brain VM also has a memory limit.');if(!['exec','eval'].includes(mode))throw Error('Mode must be exec or eval.');
  if(!this.bridge.features?.includes('resident-python-v1'))throw Error('Refresh the IQ Control browser tab to enable resident Python support.');if(this.bridge.runtime!=='python'||!this.bridge.ready)throw Error('Install or resume the resident Python bridge once in the app first. Snippets never install/restart it automatically.');
  if(!this.bridge.armed)throw Error('Enable robot control locally before running Python code.');if((this.bridge.sequence?.status==='running'&&sequenceId!==this.bridge.sequence.id)||this.bridge.pending.size||['sending','running'].includes(this.job?.status))throw Error('Wait for the current job, or stop it first.');
  const job={id:randomUUID(),status:'sending',mode,started_at:new Date().toISOString(),transfer:'stdin only; no program download or restart'},controller=new AbortController();this.hadCode=true;this.job=job;this.abort=controller;
  this.task=(async()=>{try{const request=async command=>{const reply=await this.bridge.request(command);if(!reply?.ok)throw Error(reply?.error||'Python bridge rejected the source packet.');return reply;};const payload=Buffer.from(JSON.stringify({code,mode}),'utf8').toString('base64');
   if(payload.length<=640){await request(`24 0 0 0 ${job.id} ${payload}`);}else{await request('20 0 0 0');for(let i=0;i<payload.length;i+=640){controller.signal.throwIfAborted();await request(`21 0 0 0 ${payload.slice(i,i+640)}`);}controller.signal.throwIfAborted();await request(`22 0 0 0 ${job.id}`);}
   controller.signal.throwIfAborted();if(job.status==='sending')job.status='running';job.submitted_at=new Date().toISOString();
  }catch(error){if(!['cancelled','failed'].includes(job.status)){job.status='failed';job.error=error.message;}this.bridge.armed=false;}})();return this.status();
 }
}
