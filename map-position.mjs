import {z} from 'zod';
export const placementSchema=z.object({corner_x_m:z.number().finite().min(-10000).max(10000),corner_z_m:z.number().finite().min(-10000).max(10000),heading_deg:z.number().finite(),length_mm:z.number().positive().max(2000).default(180),width_mm:z.number().positive().max(2000).default(178),speed_mm_s_at_100:z.number().positive().max(5000).default(500)});
export const setPositionSchema=z.object({x_m:z.number().finite().min(-10000).max(10000),z_m:z.number().finite().min(-10000).max(10000),heading_deg:z.number().finite().optional()});
const norm=a=>((a%360)+360)%360;
export {centerFromCorner} from './public/dash/position-math.js';
import {centerFromCorner} from './public/dash/position-math.js';
export class MapPosition {
 constructor(bridge,{clock=Date.now}={}){this.bridge=bridge;this.clock=clock;this.marker=null;this.motors=new Map();this.at=clock();this.heading=null;this.offset=null;this.handCount=null;this.snapshotAt=null;this.sensorAt=-Infinity;this.lastSystemMs=null;this.lastManual=null;this.manualAngle=null;this.manualFrameStart=null;this.log=[];this.sessionValid=true;this.motionHistory=[];this.imuAt=null;this.imuRotation=null;this.imuSnapshot=null;}
 signatureKey(){return JSON.stringify([this.bridge.runtimeGeneration,this.bridge.drive,this.bridge.config]);}
 place(input){const a=placementSchema.parse(input),snapshot=this.sensorAt>(Date.parse(this.bridge.latest?.received_at)||-Infinity)?{...this.bridge.latest,...this.imuSnapshot}:this.bridge.latest;this.clear();this.at=this.clock();this.signature=this.signatureKey();this.marker={...a,...centerFromCorner(a),heading_deg:norm(a.heading_deg),label:'You are here',source:'tap_and_movement_log',status:'estimated',placed_at:new Date(this.at).toISOString(),accelerometer_available:false};this.ingest(snapshot);return this.state();}
 set(input){const a=setPositionSchema.parse(input),current=this.state(),heading=a.heading_deg??current?.heading_deg??0,h=heading*Math.PI/180,length=current?.length_mm??180,width=current?.width_mm??178,active=new Map(this.motors);this.place({corner_x_m:a.x_m+Math.cos(h)*length/2000+Math.sin(h)*width/2000,corner_z_m:a.z_m+Math.sin(h)*length/2000-Math.cos(h)*width/2000,heading_deg:heading,length_mm:length,width_mm:width,speed_mm_s_at_100:current?.speed_mm_s_at_100??500});this.marker.x_m=a.x_m;this.marker.z_m=a.z_m;this.motors=active;return this.state();}
 restore(saved){this.clear();if(!saved)return;const tracking=saved.tracking_state||{};this.marker={...saved,status:saved.status==='needs_initial_placement'?'needs_initial_placement':'estimated'};delete this.marker.tracking_state;if(this.marker.status==='needs_initial_placement')this.sessionValid=false;else delete this.marker.reason;this.offset=tracking.offset??null;this.heading=tracking.heading??null;this.handCount=tracking.handCount??null;this.lastSystemMs=tracking.lastSystemMs??null;this.lastManual=tracking.lastManual??null;this.manualAngle=tracking.manualAngle??null;this.manualFrameStart=tracking.manualFrameStart??null;this.signature=this.signatureKey();this.rebaseHeading=this.offset===null;}
 clear(){this.marker=null;this.motors.clear();this.log=[];this.heading=null;this.offset=null;this.handCount=null;this.snapshotAt=null;this.sensorAt=-Infinity;this.lastSystemMs=null;this.lastManual=null;this.manualAngle=null;this.manualFrameStart=null;this.sessionValid=true;this.at=this.clock();this.motionHistory=[];this.imuAt=null;this.imuRotation=null;this.imuSnapshot=null;}
 checkpoint(){return {offset:this.offset,heading:this.heading,handCount:this.handCount,lastSystemMs:this.lastSystemMs,lastManual:this.lastManual,manualAngle:this.manualAngle,manualFrameStart:this.manualFrameStart};}
 reconcileHeading(observed,heading,rotation){
  const previous=this.heading,delta=Number.isFinite(rotation)&&Number.isFinite(this.imuRotation)?rotation-this.imuRotation:((heading-previous+540)%360)-180;
  if(this.marker&&this.imuAt!==null&&observed>this.imuAt&&previous!==null&&this.offset!==null&&!this.rebaseHeading){
   const begin=this.imuAt,span=observed-begin,base=previous+this.offset,newHeading=heading+this.offset,remaining=[];
   for(const item of this.motionHistory){
    if(item.end<=begin)continue;
    const end=Math.min(item.end,observed),start=Math.max(item.start,begin),fraction=Math.max(0,(end-start)/(item.end-item.start));
    if(fraction){const distance=item.distance*fraction,a=(base+delta*(start-begin)/span)*Math.PI/180,b=(base+delta*(end-begin)/span)*Math.PI/180,d=b-a;const dx=Math.abs(d)<1e-8?distance*Math.cos(a):distance*(Math.sin(b)-Math.sin(a))/d,dz=Math.abs(d)<1e-8?distance*Math.sin(a):distance*(Math.cos(a)-Math.cos(b))/d;this.marker.x_m+=dx-item.dx*fraction;this.marker.z_m+=dz-item.dz*fraction;}
    if(item.end>observed){const part=(item.end-Math.max(item.start,observed))/(item.end-item.start),distance=item.distance*part,h=newHeading*Math.PI/180,dx=distance*Math.cos(h),dz=distance*Math.sin(h);this.marker.x_m+=dx-item.dx*part;this.marker.z_m+=dz-item.dz*part;remaining.push({...item,start:Math.max(item.start,observed),distance,dx,dz});}
   }
   this.motionHistory=remaining;
  }else if(this.rebaseHeading)this.motionHistory=[];
  this.imuAt=observed;this.imuRotation=Number.isFinite(rotation)?rotation:null;
 }
 ingest(snapshot){
  if(!snapshot||snapshot.received_at&&snapshot.received_at===this.snapshotAt)return;const observed=snapshot.received_at?Date.parse(snapshot.received_at):this.clock();if(!Number.isFinite(observed)||observed<this.sensorAt)return;this.sensorAt=observed;this.snapshotAt=snapshot.received_at;this.imuSnapshot={...this.imuSnapshot,...snapshot,received_at:new Date(observed).toISOString()};
  const system=snapshot.brain_time_ms;
  if(Number.isFinite(system)){
   const wrapped=this.lastSystemMs>4294900000&&system<60000;
   if(this.lastSystemMs!==null&&system+100<this.lastSystemMs&&!wrapped&&this.marker){this.marker.status='needs_initial_placement';this.marker.reason='Brain power cycle detected. Set the starting location once.';this.sessionValid=false;this.motors.clear();}
   this.lastSystemMs=system;
  }
  if(Number.isFinite(snapshot.manual_frame_start_ms)&&snapshot.manual_frame_start_ms!==this.manualFrameStart){this.manualFrameStart=snapshot.manual_frame_start_ms;this.rebaseHeading=true;this.lastManual=null;this.manualAngle=null;}
  if(Number.isFinite(snapshot.heading_deg)){this.reconcileHeading(observed,snapshot.heading_deg,snapshot.inertial?.rotation_deg??snapshot.rotation_deg);this.heading=snapshot.heading_deg;if(this.marker&&(this.offset===null||this.rebaseHeading)){this.offset=norm(this.marker.heading_deg-this.heading);this.rebaseHeading=false;}}
  const count=snapshot.inertial?.manual_motion_count??snapshot.manual_motion_count;
  if(Number.isFinite(count)){
   if(this.marker)this.marker.accelerometer_available=true;
   if(this.handCount!==null&&count!==this.handCount&&this.marker){this.marker.manual_handling_events=(this.marker.manual_handling_events||0)+1;this.marker.reason='Manual movement detected; position continues as an estimate.';if(count<this.handCount)this.lastManual=null;}
   this.handCount=count;
  }
  const manual=snapshot.manual_position_m;
  if(this.marker&&this.sessionValid&&Array.isArray(manual)&&manual.length===2&&manual.every(Number.isFinite)){
   if(this.manualAngle===null||this.lastManual===null)this.manualAngle=((this.offset||0)+(snapshot.manual_frame_heading_deg||0))*Math.PI/180;
   if(this.lastManual){const dx=manual[0]-this.lastManual[0],dy=manual[1]-this.lastManual[1],c=Math.cos(this.manualAngle),s=Math.sin(this.manualAngle);this.marker.x_m+=c*dx-s*dy;this.marker.z_m+=s*dx+c*dy;}
   this.lastManual=[...manual];this.marker.manual_position_available=true;
  }
 }
 advance(now=this.clock()){
  if(now<this.at){this.at=now;return;}if(!this.marker||!this.sessionValid){this.at=now;return;}
  const drive=this.bridge.drive||{left:[],right:[]};const sides=side=>side.length?side.reduce((total,m)=>total+(this.motors.get(m.port)?.speed||0)*(m.reversed?-1:1),0)/side.length:0;
  while(this.at<now){if(!this.motors.size){this.at=now;break;}let end=Math.min(now,this.at+100);for(const motor of this.motors.values())if(motor.end>this.at)end=Math.min(end,motor.end);for(const [port,motor] of this.motors)if(motor.end<=this.at)this.motors.delete(port);
   const speed=(sides(drive.left)+sides(drive.right))/200*this.marker.speed_mm_s_at_100/1000,dt=(end-this.at)/1000;
   if(speed){const h=(this.heading!==null&&this.offset!==null?this.heading+this.offset:this.marker.heading_deg)*Math.PI/180;const distance=speed*dt,dx=Math.cos(h)*distance,dz=Math.sin(h)*distance;this.marker.x_m+=dx;this.marker.z_m+=dz;this.motionHistory.push({start:this.at,end,distance,dx,dz});if(this.motionHistory.length>2000)this.motionHistory.shift();}
   this.at=end;
  }
 }
 event(event){this.advance();if(!this.marker)return;
  if(event.action==='movement_accepted'){
   const {command:c,result:r={}}=event;this.ingest({...r,received_at:undefined});if(c.action==='turn'){this.motors.clear();return;}
   const motors=c.action==='motor'?[{port:c.port,speed:c.speed}]:c.motors||[];for(const motor of motors){if(!motor.speed)this.motors.delete(motor.port);else this.motors.set(motor.port,{speed:motor.speed,end:c.duration_ms==null?Infinity:this.clock()+c.duration_ms});}
   this.log.push({at:this.clock(),action:c.action,motors,duration_ms:c.duration_ms});if(this.log.length>100)this.log.shift();
  }else if(event.action==='disarm'){this.motors.clear();}
  else if(event.action==='calibrate_inertial'){this.motors.clear();this.rebaseHeading=true;}
 }
 state(){
  if(this.marker&&this.signature!==this.signatureKey()){this.advance();this.motors.clear();this.signature=this.signatureKey();}
  if(this.bridge.armed===false&&this.motors.size){this.advance();this.motors.clear();}
  this.advance();this.ingest(this.bridge.latest);if(!this.marker)return null;
  if(this.sessionValid&&this.heading!==null&&this.offset!==null)this.marker.heading_deg=norm(this.heading+this.offset);
  return {...this.marker,estimate_only:true,power_cycle_detection_available:this.lastSystemMs!==null,manual_position_available:!!this.marker.manual_position_available,movement_log_segments:this.log.length};
 }
}
