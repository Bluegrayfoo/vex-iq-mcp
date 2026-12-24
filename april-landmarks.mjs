import {z} from 'zod';

const number = z.number().finite();
const id = z.number().int().min(0).max(2114);
export const landmarkSchema = z.object({
 id, x_m:number.min(-10000).max(10000), z_m:number.min(-10000).max(10000),
 face_deg:number.min(0).lt(360), pattern_mm:number.min(20).max(1000)
});
export const cameraSchema = z.object({
 yaw_deg:number.min(-180).max(180), forward_mm:number.min(-500).max(500),
 right_mm:number.min(-500).max(500), auto:z.boolean()
});
const patternWidth = number.min(20).max(1000);
export const calibrationSchema = z.object({id,distance_mm:number.min(100).max(5000),pattern_mm:patternWidth.optional()});
const teachSchema = z.object({
 id, pattern_mm:patternWidth, x_m:number, z_m:number, heading_deg:number
});
const rad = angle => angle * Math.PI / 180;
const wrap = angle => (angle % 360 + 360) % 360;
const angleGap = (a,b) => Math.abs(wrap(a-b+180)-180);
const dot = (a,b) => a.reduce((sum,v,i)=>sum+v*b[i],0);
const unit = a => a.map(v=>v/Math.hypot(...a));
const cross = ([a,b,c],[d,e,f]) => [b*f-c*e,c*d-a*f,a*e-b*d];
const edgeLengths = corners => corners.map(([x,y],i)=>{
 const [u,v]=corners[(i+1)%4];
 return Math.hypot(x-u,y-v);
});
const sizeM = tag => tag.pattern_mm * (5/9) / 1000;

function solve(matrix) {
 for(let i=0;i<8;i++){
  let p=i;
  for(let r=i+1;r<8;r++)if(Math.abs(matrix[r][i])>Math.abs(matrix[p][i]))p=r;
  [matrix[p],matrix[i]]=[matrix[i],matrix[p]];
  const divisor=matrix[i][i];
  if(Math.abs(divisor)<1e-10)return null;
  matrix[i]=matrix[i].map(v=>v/divisor);
  for(let r=0;r<8;r++)if(r!==i){
   const factor=matrix[r][i];
   matrix[r]=matrix[r].map((v,k)=>v-factor*matrix[i][k]);
  }
 }
 return matrix.map(row=>row[8]);
}

// Pose in the optical camera frame: +X right, +Y down, +Z forward.
export function tagInOpticalFrame(corners, {fx,fy,cx,cy}, detectionWidthM) {
 if(Math.min(fx,fy,detectionWidthM)<=0||Math.min(...edgeLengths(corners))<14)return null;
 const plane=[[-.5,.5],[.5,.5],[.5,-.5],[-.5,-.5]];
 const matrix=plane.flatMap(([x,y],i)=>{
  const u=(corners[i][0]-cx)/fx, v=(corners[i][1]-cy)/fy;
  return [[x,y,1,0,0,0,-u*x,-u*y,u],[0,0,0,x,y,1,-v*x,-v*y,v]];
 });
 const h=solve(matrix);
 if(!h)return null;
 const a=[h[0],h[3],h[6]], b=[h[1],h[4],h[7]], t=[h[2],h[5],1];
 const scale=2/(Math.hypot(...a)+Math.hypot(...b));
 const r1=unit(a), along=dot(b,r1), r2=unit(b.map((v,i)=>v-along*r1[i])), r3=cross(r1,r2);
 const center=t.map(v=>v*scale*detectionWidthM);
 if(![...center,...r1,...r2,...r3].every(Number.isFinite))return null;
 return {center,axes:[r1,r2,r3]};
}

export function landmarkPose(corners,frame,tag,camera) {
 const f=camera.focal_per_width*frame.width;
 if(!Number.isFinite(f))return null;
 const pose=tagInOpticalFrame(corners,{fx:f,fy:f,cx:(frame.width-1)/2,cy:(frame.height-1)/2},sizeM(tag));
 if(!pose)return null;
 const [r1,r2,r3]=pose.axes;
 const cameraInTag=[r1,r2,r3].map(r=>-dot(r,pose.center));
 // The upright marker's X points to its right as seen by the camera.
 const face=rad(tag.face_deg), normal=[Math.cos(face),Math.sin(face)], right=[Math.sin(face),-Math.cos(face)];
 const [x,,z]=cameraInTag;
 if(!Number.isFinite(z)||z>=-.06||z< -4||Math.abs(x/z)>1.5)return null;
 const forward=normal.map((n,i)=>right[i]*r1[2]-n*r3[2]);
 if(Math.hypot(...forward)<.6)return null;
 const heading=wrap(Math.atan2(forward[1],forward[0])*180/Math.PI-camera.yaw_deg);
 const yaw=rad(heading), front=camera.forward_mm/1000, lateral=camera.right_mm/1000;
 return {x_m:tag.x_m+x*right[0]-z*normal[0]-front*Math.cos(yaw)+lateral*Math.sin(yaw),
  z_m:tag.z_m+x*right[1]-z*normal[1]-front*Math.sin(yaw)-lateral*Math.cos(yaw),heading_deg:heading};
}

export class AprilLandmarks {
 constructor({map,stationary,clock=Date.now}) {
  Object.assign(this,{map,stationary,clock});
  this.frame=null;
  this.samples=[];
  this.recentFrames=[];
  this.lastFix=null;
 }
 get plan(){return this.map.data.floorplan;}
 get tags(){return this.plan?.april_landmarks||[];}
 get camera(){return {yaw_deg:0,forward_mm:0,right_mm:0,auto:false,...this.plan?.april_camera};}
 requirePlan(){if(!this.plan?.meters_per_pixel)throw Error('Load a scaled house map first.');}
 upsert(value){
  this.requirePlan();
  const tag=landmarkSchema.parse(value);
  this.plan.april_landmarks=[...this.tags.filter(t=>t.id!==tag.id),tag].sort((a,b)=>a.id-b.id);
  this.samples=[];
  this.map.save();
  return tag;
 }
 remove(value){
  this.requirePlan();
  this.plan.april_landmarks=this.tags.filter(t=>t.id!==id.parse(value));
  this.samples=[];
  this.map.save();
 }
 configure(value){
  this.requirePlan();
  this.plan.april_camera={...this.camera,...cameraSchema.parse(value)};
  this.samples=[];
  this.map.save();
  return this.camera;
 }
 calibrate(value){
  this.requirePlan();
  const {id:tagId,distance_mm,pattern_mm}=calibrationSchema.parse(value);
  if(!this.stationary())throw Error('Stop Rho before calibrating the camera.');
  const frame=this.freshFrame(), tag=pattern_mm?{pattern_mm}:this.tags.find(t=>t.id===tagId), found=frame?.tags.find(t=>t.id===tagId);
  if(!tag||!found||!frame.facing)throw Error('Enter the printed tag width and bring that tag into view first.');
  const edges=edgeLengths(found.corners), mean=edges.reduce((sum,n)=>sum+n,0)/4;
  if(mean<25||Math.max(...edges)/Math.min(...edges)>1.12)throw Error('Face the tag squarely and move close enough for calibration.');
  const focal_per_width=mean*(distance_mm/1000)/sizeM(tag)/frame.width;
  if(focal_per_width<.3||focal_per_width>3)throw Error('Check the measured distance and printed pattern width.');
  this.plan.april_camera={...this.camera,focal_per_width,facing:frame.facing};
  this.samples=[];
  this.map.save();
  return this.camera;
 }
 freshFrame(){return this.frame&&this.clock()-this.frame.at<850?this.frame:null;}
 teach(value){
  this.requirePlan();
  const reference=teachSchema.parse(value), frame=this.freshFrame(), camera=this.camera;
  if(!this.stationary())throw Error('Stop Rho before teaching a tag.');
  if(!camera.focal_per_width||!frame||camera.facing!==frame.facing)throw Error('Calibrate the active camera and bring the tag into view.');
  const localTag={id:reference.id,pattern_mm:reference.pattern_mm,x_m:0,z_m:0,face_deg:0};
  const views=this.recentFrames.filter(f=>f.facing===frame.facing&&frame.at-f.at<850).slice(-3);
  const poses=views.map(f=>{
   const found=f.tags.find(t=>t.id===reference.id);
   return found&&landmarkPose(found.corners,f,localTag,camera);
  });
  const pose=poses.at(-1);
  if(poses.length<3||!pose||poses.some(p=>!p||!this.agrees(p,pose,.06,7)))throw Error('Hold Rho still with the tag fully visible, then try again.');
  const face=wrap(reference.heading_deg-pose.heading_deg), yaw=rad(face);
  return this.upsert({id:reference.id,pattern_mm:reference.pattern_mm,face_deg:face,
   x_m:reference.x_m-pose.x_m*Math.cos(yaw)+pose.z_m*Math.sin(yaw),
   z_m:reference.z_m-pose.x_m*Math.sin(yaw)-pose.z_m*Math.cos(yaw)});
 }
 observe(frame){
  this.frame=frame;
  if(this.stationary())this.recentFrames=[...this.recentFrames,frame].filter(f=>frame.at-f.at<850).slice(-4);
  else this.recentFrames=[];
  if(!this.camera.focal_per_width||this.camera.facing!==frame.facing||!this.stationary()){this.samples=[];return;}
  const poses=frame.tags.flatMap(found=>{
   const tag=this.tags.find(t=>t.id===found.id);
   const pose=tag&&landmarkPose(found.corners,frame,tag,this.camera);
   return pose?[{...pose,id:found.id}]:[];
  });
  const first=poses[0];
  if(!first||poses.some(p=>!this.agrees(p,first,.18,14))){this.samples=[];return;}
  this.samples=this.samples.filter(s=>frame.at-s.at<850&&s.pose.id===first.id&&this.agrees(s.pose,first,.06,7));
  this.samples.push({at:frame.at,pose:first});
  this.samples=this.samples.slice(-4);
  if(this.camera.auto&&this.candidate()&&this.clock()-(this.lastFix?.at||0)>2000){
   const current=this.map.positionState(), pose=this.candidate();
   if(!current||current.status==='needs_initial_placement'||!this.agrees(current,pose,.035,3))this.apply();
  }
 }
 agrees(a,b,meters,degrees){return Math.hypot(a.x_m-b.x_m,a.z_m-b.z_m)<meters&&angleGap(a.heading_deg,b.heading_deg)<degrees;}
 candidate(){return this.freshFrame()&&this.samples.length>=3?this.samples.at(-1).pose:null;}
 apply(){
  const pose=this.candidate();
  if(!pose||!this.stationary())throw Error('Hold Rho still with a registered tag in view.');
  const marker=this.map.setPosition(pose);
  this.lastFix={...pose,at:this.clock()};
  return marker;
 }
 status(){
  const frame=this.freshFrame();
  return {available:!!this.frame?.available, facing:frame?.facing??null, visible:frame?.tags??[],
   landmarks:this.tags, camera:this.camera, candidate:this.candidate(), last_fix:this.lastFix};
 }
}
