import {z} from 'zod';
export const placementSchema=z.object({corner_x_m:z.number().finite().min(-10000).max(10000),corner_z_m:z.number().finite().min(-10000).max(10000),heading_deg:z.number().finite(),length_mm:z.number().positive().max(2000).default(180),width_mm:z.number().positive().max(2000).default(178),speed_mm_s_at_100:z.number().positive().max(5000).default(500)});
const norm=a=>((a%360)+360)%360;
export {centerFromCorner} from './public/dash/position-math.js';
import {centerFromCorner} from './public/dash/position-math.js';
export class MapPosition {
 constructor(bridge,{clock=Date.now}={}){this.bridge=bridge;this.clock=clock;this.marker=null;this.motors=new Map();this.at=clock();this.heading=null;this.headingAt=0;this.handCount=null;this.snapshotAt=null;this.sensorAt=-Infinity;this.log=[];this.sessionValid=false;}
 place(input){const a=placementSchema.parse(input),snapshot=this.bridge.latest;this.motors.clear();this.log=[];this.at=this.clock();this.snapshotAt=null;this.sensorAt=-Infinity;this.sessionValid=true;this.signature=JSON.stringify([this.bridge.runtimeGeneration,this.bridge.drive,this.bridge.config]);this.heading=null;this.handCount=null;this.marker={...a,...centerFromCorner(a),heading_deg:norm(a.heading_deg),label:'You are here',source:'tap_and_movement_log',status:'estimated',placed_at:new Date(this.at).toISOString(),accelerometer_available:false};this.ingest(snapshot);this.offset=this.heading===null?null:norm(a.heading_deg-this.heading);if(this.offset===null)this.marker.status='placed';return this.state();}
 restore(marker){this.marker=marker?{...marker,status:'needs_tap',reason:'Server restarted. Place Rho again.'}:null;this.sessionValid=false;this.motors.clear();this.at=this.clock();}
 clear(){this.marker=null;this.motors.clear();this.log=[];}
 ingest(snapshot){if(!snapshot||snapshot.received_at&&snapshot.received_at===this.snapshotAt)return;const observed=snapshot.received_at?Date.parse(snapshot.received_at):this.clock();if(!Number.isFinite(observed)||observed<this.sensorAt)return;this.sensorAt=observed;this.snapshotAt=snapshot.received_at;
 if(Number.isFinite(snapshot.heading_deg)){this.heading=snapshot.heading_deg;this.headingAt=this.clock();}
 const count=snapshot.inertial?.manual_motion_count??snapshot.manual_motion_count;
 if(Number.isFinite(count)){if(this.marker)this.marker.accelerometer_available=true;if(this.handCount!==null&&count!==this.handCount&&this.marker){this.marker.status='needs_tap';this.marker.reason='Accelerometer detected movement by hand. Tap the front-left corner again.';this.motors.clear();}this.handCount=count;}
 }
 advance(now=this.clock()){
  if(now<this.at){this.at=now;return;}const marker=this.marker;
  if(!marker||!this.sessionValid||['needs_tap','uncertain'].includes(marker.status)){this.at=now;return;}
  const drive=this.bridge.drive||{left:[],right:[]};const sides=side=>side.length?side.reduce((total,m)=>total+(this.motors.get(m.port)?.speed||0)*(m.reversed?-1:1),0)/side.length:0;
  while(this.at<now){if(!this.motors.size){this.at=now;break;}let end=Math.min(now,this.at+100);for(const motor of this.motors.values())if(motor.end>this.at)end=Math.min(end,motor.end);for(const [port,motor] of this.motors)if(motor.end<=this.at)this.motors.delete(port);
   const speed=(sides(drive.left)+sides(drive.right))/200*marker.speed_mm_s_at_100/1000,dt=(end-this.at)/1000;
   if(speed&&this.offset!==null&&this.heading!==null){const h=(this.heading+this.offset)*Math.PI/180;marker.x_m+=Math.cos(h)*speed*dt;marker.z_m+=Math.sin(h)*speed*dt;marker.status='estimated';}
   else if(speed){marker.status='uncertain';marker.reason='Place again with an inertial heading before tracking movement.';this.motors.clear();}
   this.at=end;
  }
 }
 event(event){this.advance();if(!this.marker)return;
  if(event.action==='movement_accepted'){
   const {command:c,result:r={}}=event;this.ingest({...r,received_at:undefined});
   if(c.action==='turn'){this.motors.clear();return;}
   const motors=c.action==='motor'?[{port:c.port,speed:c.speed}]:c.motors||[];
   for(const motor of motors){if(!motor.speed)this.motors.delete(motor.port);else this.motors.set(motor.port,{speed:motor.speed,end:c.duration_ms==null?Infinity:this.clock()+c.duration_ms});}
   this.log.push({at:this.clock(),action:c.action,motors,duration_ms:c.duration_ms});if(this.log.length>100)this.log.shift();
  } else if(event.action==='disarm'){this.motors.clear();if(/disconnect|lost|timeout|watchdog|physical/i.test(event.reason||'')){this.marker.status='needs_tap';this.marker.reason='Connection interrupted. Position needs checking.';}}
  else if(event.action==='calibrate_inertial'){this.motors.clear();this.marker.status='needs_tap';this.marker.reason='Inertial reference changed. Place Rho again.';}
 }
 state(){if(this.marker&&this.bridge.armed===false&&this.motors.size){this.advance();this.motors.clear();this.marker.status='needs_tap';this.marker.reason='Control stopped unexpectedly. Check the position.';}if(this.marker&&this.sessionValid&&this.signature!==JSON.stringify([this.bridge.runtimeGeneration,this.bridge.drive,this.bridge.config])){this.marker.status='needs_tap';this.marker.reason='Robot session changed. Place Rho again.';this.motors.clear();}this.advance();this.ingest(this.bridge.latest);if(!this.marker)return null;if(this.heading!==null&&this.offset!==null&&this.marker.status!=='needs_tap')this.marker.heading_deg=norm(this.heading+this.offset);return {...this.marker,estimate_only:true,movement_log_segments:this.log.length};}
}
