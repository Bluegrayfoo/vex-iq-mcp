import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AprilLandmarks,landmarkPose} from '../april-landmarks.mjs';

const tag={id:0,x_m:2,z_m:3,face_deg:0,pattern_mm:63};
const camera={yaw_deg:0,forward_mm:50,right_mm:0,focal_per_width:1};
const frame={width:300,height:400,facing:'user',available:true};
const corners=[[139,210],[160,210],[160,189],[139,189]];

test('tag detection corners use 5/9 of the print width and place the robot behind the lens',()=>{
 const pose=landmarkPose(corners,frame,tag,camera);
 assert.ok(Math.abs(pose.x_m-2.55)<1e-6);
 assert.ok(Math.abs(pose.z_m-3)<1e-6);
 assert.equal(pose.heading_deg,180);
});

test('a stable registered observation can correct a stopped robot, with calibration tied to its camera',()=>{
 let now=1000, stopped=true, applied=null;
 const map={data:{floorplan:{meters_per_pixel:.01,april_landmarks:[tag],april_camera:{...camera,facing:'user'}}},
 save(){},setPosition(pose){applied=pose;return pose;}};
 const tags=new AprilLandmarks({map,stationary:()=>stopped,clock:()=>now});
 const observe=(facing='user')=>{now+=150;tags.observe({...frame,facing,at:now,tags:[{id:0,corners}]});};
 observe();observe();
 assert.equal(tags.candidate(),null);
 observe();assert.ok(tags.candidate());
 stopped=false;assert.throws(()=>tags.apply(),/still/);
 stopped=true;tags.apply();assert.equal(applied.id,0);
 observe('environment');assert.equal(tags.candidate(),null);
 observe();observe();observe();now+=1000;assert.equal(tags.candidate(),null);
});

test('calibration requires a sufficiently large near-square tag and persists focal scale',()=>{
 const map={data:{floorplan:{meters_per_pixel:.01,april_landmarks:[tag]}},save(){}};
 const tags=new AprilLandmarks({map,stationary:()=>true,clock:()=>1000});
 tags.observe({...frame,at:1000,tags:[{id:0,corners:[[132,217],[167,217],[167,182],[132,182]]}]});
 const result=tags.calibrate({id:0,distance_mm:300});
 assert.ok(Math.abs(result.focal_per_width-1)<1e-6);
 assert.equal(result.facing,'user');
});

test('an unregistered tag can calibrate the lens and be taught from an independently placed robot',()=>{
 let now=1000;
 const map={data:{floorplan:{meters_per_pixel:.01}},save(){}};
 const tags=new AprilLandmarks({map,stationary:()=>true,clock:()=>now});
 const report=points=>{
  now+=150;
  tags.observe({...frame,at:now,tags:[{id:0,corners:points}]});
 };
 report([[132,217],[167,217],[167,182],[132,182]]);
 tags.calibrate({id:0,distance_mm:300,pattern_mm:63});
 assert.equal(tags.tags.length,0);
 now+=1000;
 const reference={id:0,pattern_mm:63,x_m:4,z_m:5,heading_deg:270};
 report(corners);report(corners);
 assert.throws(()=>tags.teach(reference),/still/);
 report(corners);
 const taught=tags.teach(reference);
 assert.ok(Math.abs(taught.x_m-4)<1e-6);
 assert.ok(Math.abs(taught.z_m-4.5)<1e-6);
 assert.equal(taught.face_deg,90);
 const corrected=landmarkPose(corners,frame,taught,tags.camera);
 assert.ok(Math.abs(corrected.x_m-reference.x_m)<1e-6);
 assert.ok(Math.abs(corrected.z_m-reference.z_m)<1e-6);
 assert.equal(corrected.heading_deg,reference.heading_deg);
});
