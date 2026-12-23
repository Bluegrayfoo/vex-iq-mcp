// Conservative swept-footprint checks in floor-plan meters.
const rad=d=>d*Math.PI/180;
function inside(x,z,p){let hit=false;for(let i=0,j=p.length-1;i<p.length;j=i++){const [a,b]=p[i],[c,d]=p[j];if((b>z)!==(d>z)&&x<(c-a)*(z-b)/(d-b)+a)hit=!hit;}return hit;}
function segmentDistance(x,z,a,b){const dx=b[0]-a[0],dz=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz||1)));return Math.hypot(x-a[0]-t*dx,z-a[1]-t*dz);}
export function overlapsZone(x,z,radius,polygon){return inside(x,z,polygon)||polygon.some((a,i)=>segmentDistance(x,z,a,polygon[(i+1)%polygon.length])<=radius);}
export class NoGoGuard {
 constructor(map,tracker,bridge,motion){Object.assign(this,{map,tracker,bridge,motion});}
 get zones(){return this.map.data.floorplan?.no_go_zones||[];}
 pose(){const p=this.tracker.state();if(!p||p.status==='needs_initial_placement'||!Number.isFinite(p.x_m)||!Number.isFinite(p.z_m))throw Error('Set Rho’s map position before driving: no-go zones are enabled.');return {...p,imu_offset:this.tracker.offset??p.heading_deg-(this.tracker.heading??0)};}
 checkPoint(p){const radius=Math.hypot(p.length_mm||180,p.width_mm||178)/2000+.03;for(const zone of this.zones)if(overlapsZone(p.x_m,p.z_m,radius+.01,zone.polygon_m))throw Error('Movement rejected: Rho’s path or footprint enters no-go zone '+(zone.label||zone.id)+'.');}
 wheels(p,left,right){const width=(this.motion.geometry?.track_width_mm||p.width_mm||178)/1000,angle=(left-right)/width,distance=(left+right)/2,count=Math.max(1,Math.ceil(Math.max(Math.abs(left),Math.abs(right))/.02),Math.ceil(Math.abs(angle)/rad(3)));if(count>20000)throw Error('Movement is too long to validate against no-go zones; use shorter bounded steps.');this.checkPoint(p);const h=rad(p.heading_deg);for(let i=1;i<=count;i++){const a=angle*i/count,d=distance*i/count;this.checkPoint({...p,x_m:p.x_m+(Math.abs(a)<1e-8?d*Math.cos(h):d/a*(Math.sin(h+a)-Math.sin(h))),z_m:p.z_m+(Math.abs(a)<1e-8?d*Math.sin(h):d/a*(Math.cos(h)-Math.cos(h+a)))});}return {...p,x_m:p.x_m+(Math.abs(angle)<1e-8?distance*Math.cos(h):distance/angle*(Math.sin(h+angle)-Math.sin(h))),z_m:p.z_m+(Math.abs(angle)<1e-8?distance*Math.sin(h):distance/angle*(Math.cos(h)-Math.cos(h+angle))),heading_deg:p.heading_deg+angle*180/Math.PI};}
 step(c,p,motors=new Map()){const drive=this.bridge.drive,ports=new Set([...drive.left,...drive.right].map(m=>m.port));
 if(c.action==='motor'||c.action==='motors'){const input=c.action==='motor'?[{port:c.port,speed:c.speed}]:c.motors;for(const m of input)motors.set(m.port,m.speed);if(!input.some(m=>ports.has(m.port)&&m.speed))return p;if(c.duration_ms==null)throw Error('Continuous drivetrain motion cannot be checked against no-go zones. Use a bounded duration.');const side=a=>a.reduce((s,m)=>s+(motors.get(m.port)||0)*(m.reversed?-1:1),0)/(a.length||1),scale=(p.speed_mm_s_at_100||500)/1000*c.duration_ms/1000/100;return this.wheels(p,side(drive.left)*scale,side(drive.right)*scale);}
 if(c.action==='turn'){this.checkPoint(p);return {...p,heading_deg:c.mode==='by'?p.heading_deg+c.degrees:c.degrees+p.imu_offset};}
 if(c.action==='drive_distance')return this.wheels(p,c.distance_mm/1000,c.distance_mm/1000);
 if(c.action==='drive_arc'){const a=rad(c.angle_deg),r=c.radius_mm/1000,w=(this.motion.geometry?.track_width_mm||p.width_mm||178)/1000;return this.wheels(p,a*(r+w/2),a*(r-w/2));}
 if(c.action==='navigate_step'){p=this.step({action:'turn',mode:'heading',degrees:c.heading_deg},p);return this.wheels(p,c.distance_mm/1000,c.distance_mm/1000);}
 if(c.action==='drive_to_pose')throw Error('drive_to_pose uses a separate odometry frame. Use map-checked distance, arc, or timed movements with no-go zones.');
 return p;
 }
 isMovement(c){const ports=new Set([...this.bridge.drive.left,...this.bridge.drive.right].map(m=>m.port));return ['turn','drive_distance','drive_arc','drive_to_pose','navigate_step'].includes(c.action)||(c.action==='motor'&&ports.has(c.port)&&c.speed!==0)||(c.action==='motors'&&c.motors.some(m=>ports.has(m.port)&&m.speed!==0));}
 check(c){if(!this.zones.length||!this.isMovement(c))return;const motors=new Map([...this.tracker.motors].map(([port,m])=>[port,m.speed]));return this.step(c,this.pose(),motors);}
 sequence(steps){if(!this.zones.length||!steps.some(c=>this.isMovement(c)))return;let p=this.pose();const motors=new Map();for(const c of steps){p=this.step(c,p,motors);if(c.duration_ms>0){for(const m of c.action==='motor'?[{port:c.port}]:c.motors||[])motors.delete(m.port);}}}
 code(){if(this.zones.length)throw Error('Unrestricted code cannot be checked against map no-go zones. Use bounded movement tools while no-go zones are configured.');}
}
