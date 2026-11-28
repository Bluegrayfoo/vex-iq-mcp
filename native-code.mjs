import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {firmware} from './firmware.mjs';
import {buildCpp} from './compiler.cjs';

export function nativeSource(code,config,jobId){
 if(typeof code!=='string'||!code.trim()||code.length>200000)throw Error('Supply C++ source up to 200000 characters with int main().');
 return `#include "vex.h"
#include <stdio.h>
#include <string.h>
#include <math.h>
#include <stdlib.h>
namespace iq_live_core {
${firmware(config)}
}
#define main iq_live_user_main
${code}
#undef main
namespace iq_live_guard {
volatile bool started=false,finished=false;
void stopActuators(){for(int i=0;i<12;i++){vex::motor m(i);if(m.installed())m.stop(vex::brake);vex::pneumatic p(i);if(p.installed())p.pumpOff();}}
int run(){while(!iq_live_core::armed)vex::wait(20,vex::msec);started=true;int result=iq_live_user_main();finished=true;stopActuators();iq_live_core::guard.lock();iq_live_core::halt();iq_live_core::guard.unlock();printf("\\036IQLIVE {\\"live_code\\":{\\"id\\":\\"${jobId}\\",\\"status\\":\\"completed\\",\\"return_code\\":%d}}\\n",result);return result;}
int safety(){while(true){if(started&&!finished&&!iq_live_core::armed){stopActuators();vexSystemExitRequest();}vex::wait(20,vex::msec);}return 0;}
}
int main(){vex::thread user(iq_live_guard::run);vex::thread safety(iq_live_guard::safety);return iq_live_core::main();}
`;
}

export class NativeCode {
 constructor(bridge,{compile=buildCpp}={}){this.bridge=bridge;this.compile=compile;this.job=null;this.abort=null;this.active=false;}
 status(){return this.job?structuredClone(this.job):null;}
 cancel(reason){this.abort?.abort();if(this.job&&!['completed','failed','cancelled','stopped'].includes(this.job.status)){this.job.status='cancelled';this.job.reason=reason;this.job.finished_at=new Date().toISOString();}}
 observe(line){try{const marker=line.lastIndexOf('\x1eIQLIVE ');if(marker>=0)line=line.slice(marker+8);const event=JSON.parse(line).live_code;if(event&&this.job?.id===event.id){this.job.status=event.status;this.job.return_code=event.return_code;this.job.finished_at=new Date().toISOString();this.bridge.armed=false;}}catch{}}
 async stop(){this.cancel('Emergency stop requested');this.bridge.armed=false;this.bridge.ready=false;this.active=false;const result=await this.bridge.request({action:'stop'},{allowUnready:true,priority:true,timeoutMs:15000});return result;}
 start(code,{slot=7,bridge_slot=8}={}){
  if(this.bridge.runtime==='python')throw Error('Use return_to_bridge to restore the C++ resident bridge before compiling native C++. Immediate live code uses run_python_code.');
  if(!Number.isInteger(slot)||slot<1||slot>8||!Number.isInteger(bridge_slot)||bridge_slot<1||bridge_slot>8||slot===bridge_slot)throw Error('Choose different scratch and bridge slots between 1 and 8.');
  if(!this.bridge.armed||!this.bridge.ready||!this.bridge.socket)throw Error('Connect, verify and enable robot control locally before running native code.');
  if(this.bridge.sequence?.status==='running'||this.bridge.pending.size||['compiling','transferring','starting'].includes(this.job?.status))throw Error('Wait for or cancel the current robot job first.');
  const id=randomUUID(),source=nativeSource(code,this.bridge.config,id),controller=new AbortController();
  this.cancel('Replaced by a new live-code edit');this.abort=controller;
  const job={id,status:'compiling',slot,bridge_slot,started_at:new Date().toISOString(),compiler_output:''};this.job=job;
  this.task=(async()=>{let built,attemptedInstall=false;try{
   this.bridge.armed=false;
   if(this.active){await this.bridge.request({action:'stop'},{allowUnready:true,priority:true,timeoutMs:15000});this.active=false;this.bridge.ready=false;}
   else await this.bridge.request('2 0 0 0',{priority:true});
   controller.signal.throwIfAborted();built=await this.compile(source,{isolate:true});job.compiler_output=(built.out||'').slice(-64000);controller.signal.throwIfAborted();if(!built.ok)throw Error('C++ compilation failed. See compiler_output.');
   const binary=fs.readFileSync(built.bin).toString('base64');job.status='transferring';attemptedInstall=true;this.bridge.ready=false;
   await this.bridge.request({action:'download',binary,slot,name:'IQ Live Code'},{allowUnready:true,timeoutMs:180000});controller.signal.throwIfAborted();
   job.status='starting';await sleep(800,undefined,{signal:controller.signal});await this.bridge.verify({preserveNative:true});controller.signal.throwIfAborted();
   for(let i=0;i<40;i++){const state=await this.bridge.execute({action:'read'});if(!state.inertial?.calibrating)break;await sleep(250,undefined,{signal:controller.signal});}
   controller.signal.throwIfAborted();await this.bridge.arm({nativeSession:true});controller.signal.throwIfAborted();this.active=true;if(job.status==='completed')this.bridge.armed=false;else if(job.status==='starting')job.status='running';
  }catch(error){if(job.status!=='cancelled'){job.status='failed';job.reason=error.message;job.finished_at=new Date().toISOString();}this.bridge.armed=false;
   if(attemptedInstall||this.active){try{await this.bridge.request({action:'stop'},{allowUnready:true,priority:true,timeoutMs:15000});}catch{}this.active=false;this.bridge.ready=false;}
  }finally{if(built?.dir)fs.rmSync(built.dir,{recursive:true,force:true});}
  })();return this.status();
 }
 async restore(slot=this.job?.bridge_slot||8){this.cancel('Returning to resident bridge');this.bridge.armed=false;this.bridge.ready=false;this.active=false;await this.bridge.request({action:'run_slot',slot},{allowUnready:true,priority:true,timeoutMs:15000});await sleep(800);return this.bridge.verify();}
}
