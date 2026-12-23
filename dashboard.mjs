import {z} from 'zod';
import {setTimeout as sleep} from 'node:timers/promises';
export const driveInput=z.object({lease_id:z.string().uuid(),x:z.number().finite().min(-1).max(1),y:z.number().finite().min(-1).max(1),speed:z.number().int().min(1).max(100).default(50)}).strict();
export function differentialDrive(x,y,speed,drive){
 const forward=-y,turn=x;let left=forward+turn,right=forward-turn;const scale=Math.max(1,Math.abs(left),Math.abs(right));left=Math.round(left/scale*speed);right=Math.round(right/scale*speed);
 return [...drive.left.map(m=>({port:m.port,speed:m.reversed?-left:left})),...drive.right.map(m=>({port:m.port,speed:m.reversed?-right:right}))];
}
export class Dashboard {
 constructor(bridge,motion,phone,{clock=Date.now,schedule=setTimeout,cancel=clearTimeout}={}){this.bridge=bridge;this.motion=motion;this.phone=phone;this.clock=clock;this.schedule=schedule;this.cancel=cancel;this.lease=null;this.closed=new Set();this.home=null;this.homeReason='Set a starting point for this session.';this.readAt=0;this.reading=false;this.sensorError=null;}
 signature(){return JSON.stringify({runtime:this.bridge.runtime,generation:this.bridge.runtimeGeneration||0,origin:this.motion.odometryEpoch||0,config:this.bridge.config,drive:this.bridge.drive,geometry:this.motion.geometry});}
 validHome(){if(this.home&&(!this.bridge.ready||this.home.signature!==this.signature())){this.home=null;this.homeReason='Robot session or odometry changed. Set home again.';}return this.home;}
 async state(){
  if(this.bridge.ready&&!this.lease&&!this.reading&&!this.bridge.pending.size&&this.bridge.sequence?.status!=='running'&&this.clock()-this.readAt>=750){this.reading=true;this.readAt=this.clock();try{await this.bridge.execute({action:'read'});this.sensorError=null;}catch(error){this.sensorError=error.message;}finally{this.reading=false;}}
  const home=this.validHome();return {robot:this.bridge.status(),phone:this.phone.status(),camera_frame_age_ms:this.phone.frame?this.clock()-this.phone.frame.received_at:null,geometry:this.motion.geometry,home:home?{x_mm:home.x_mm,y_mm:home.y_mm,heading_deg:home.heading_deg,saved_at:home.saved_at}:null,home_reason:this.homeReason,manual_active:!!this.lease,sensor_error:this.sensorError};
 }
 validateDrive(){const d=this.bridge.drive;if(!d.left.length||!d.right.length)throw Error('Choose left and right drivetrain motors in Hardware setup first.');for(const m of [...d.left,...d.right])if(this.bridge.config[m.port-1]!=='motor')throw Error('The saved drivetrain does not match the motor port map.');}
 closeLease(id){this.closed.add(id);if(this.closed.size>128)this.closed.delete(this.closed.values().next().value);}
 async drive(input){
  const a=driveInput.parse(input);if(this.closed.has(a.lease_id))throw Error('This control gesture has ended. Release and start again.');
  if(!this.bridge.ready||!this.bridge.armed)throw Error('Verify the brain and enable robot control first.');if(this.bridge.sequence?.status==='running')throw Error('Wait for the current sequence or cancel it before manual driving.');
  const readDeadline=Date.now()+300;while(this.reading&&Date.now()<readDeadline)await sleep(10);if(!this.bridge.ready||!this.bridge.armed)throw Error('Robot control is no longer enabled.');
  this.validateDrive();if(this.lease&&this.lease.id!==a.lease_id)throw Error('Another dashboard control is active.');
  if(!this.lease)this.lease={id:a.lease_id,timer:null};const lease=this.lease;this.cancel(lease.timer);lease.timer=this.schedule(()=>{this.release(lease.id).catch(()=>{});},350);
  // A short deadline on the brain stops these motors even if the page or server disappears.
  const motors=differentialDrive(a.x,a.y,a.speed,this.bridge.drive);
  try{const result=await this.bridge.execute({action:'motors',motors,duration_ms:400});return {accepted:true,motors,result};}catch(error){if(!this.bridge.armed||!this.bridge.ready)this.release(lease.id).catch(()=>{});throw error;}
 }
 async release(id){
  this.closeLease(id);if(!this.lease||this.lease.id!==id)return {released:true,stale:true};
  const lease=this.lease;this.cancel(lease.timer);this.lease=null;
  if(!this.bridge.ready||!this.bridge.armed)return {released:true,disarmed:true};
  const deadline=this.clock()+450;
  while(this.bridge.pending.size&&this.clock()<deadline)await sleep(20);
  // A new gesture may have started while waiting for the previous ACK.
  if(this.lease)return {released:true,superseded:true};
  if(!this.bridge.ready||!this.bridge.armed)return {released:true,disarmed:true};
  try{const result=await this.bridge.execute({action:'motors',motors:[...this.bridge.drive.left,...this.bridge.drive.right].map(m=>({port:m.port,speed:0})),duration_ms:null});return {released:true,brake_confirmed:true,result};}
  catch(error){return {released:true,brake_confirmed:false,error:error.message,deadline_ms:400};}
 }
 async setHome(){
  if(this.lease||this.bridge.sequence?.status==='running')throw Error('Release movement and wait for the robot to stop before setting home.');
  this.validateDrive();await this.motion.snapshot();await this.motion.sync();const snapshot=await this.motion.snapshot();
  if(snapshot.sensors?.some(s=>s.type==='motor'&&Math.abs(s.velocity_pct||0)>2))throw Error('The robot is moving. Stop before setting home.');
  const p=snapshot.odometry;if(!p||![p.x_mm,p.y_mm,p.heading_deg].every(Number.isFinite))throw Error('No valid odometry is available.');
  this.home={...p,signature:this.signature(),saved_at:new Date(this.clock()).toISOString()};this.homeReason='Home saved for this robot session.';
  return {home:{x_mm:p.x_mm,y_mm:p.y_mm,heading_deg:p.heading_deg,saved_at:this.home.saved_at}};
 }
 clearHome(){this.home=null;this.homeReason='Set a starting point for this session.';return {home:null};}
 async returnHome(speed){
  z.number().int().min(1).max(100).parse(speed);if(this.lease)await this.release(this.lease.id);
  const home=this.validHome();if(!home)throw Error('Set home first.');
  const snapshot=await this.motion.snapshot();if(!snapshot.inertial?.calibrated)throw Error('Calibrate the inertial sensor before returning home.');
  return this.bridge.startSequence([{action:'drive_to_pose',x_mm:home.x_mm,y_mm:home.y_mm,heading_deg:home.heading_deg,speed}]);
 }
}
