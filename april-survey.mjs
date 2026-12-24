import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import {landmarkSchema,tagInOpticalFrame} from './april-landmarks.mjs';

const num=z.number().finite();
const matrix=z.array(num).length(16);
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const surveySchema=z.object({
 version:z.literal(1),reference_sha256:sha,patch_to_reference:matrix,
 camera_to_patch:matrix,width:z.number().int().min(64).max(1920),height:z.number().int().min(64).max(1920),
 intrinsics:z.object({fx:num.positive(),fy:num.positive(),cx:num,cy:num}),
 jpeg:z.string().min(100).max(1800000).regex(/^[A-Za-z0-9+/]+={0,2}$/)
});
const mapSchema=z.object({reference_sha256:sha,floorplan_id:z.string(),
 rotation_from_scan:z.array(z.tuple([num,num,num])).length(3),translation_from_scan_m:z.tuple([num,num,num])});
const transform=(m,v,w)=>[0,1,2].map(r=>m[r]*v[0]+m[r+4]*v[1]+m[r+8]*v[2]+m[r+12]*w);
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
const opticalToAR=([x,y,z])=>[x,-y,-z];

export function surveyTag(detection,survey,pattern_mm){
 const pose=tagInOpticalFrame(detection.corners,survey.intrinsics,pattern_mm/1800);
 if(!pose||pose.center[2]<.08||pose.center[2]>4)return null;
 const front=pose.axes[2].map(v=>-v);
 if(dot(front,pose.center)>=0)return null;
 const convert=(v,w)=>transform(survey.patch_to_reference,transform(survey.camera_to_patch,opticalToAR(v),w),w);
 return {id:detection.id,pattern_mm,center_m:convert(pose.center,1),front:convert(front,0),
  right:convert(pose.axes[0],0),down:convert(pose.axes[1],0),corners:detection.corners};
}

export function mapSurveyTag(tag,map){
 const [x,y,z]=map.rotation_from_scan.map((row,i)=>dot(row,tag.center_m)+map.translation_from_scan_m[i]);
 const normal=map.rotation_from_scan.map(row=>dot(row,tag.front));
 if(Math.hypot(normal[0],normal[2])<.8||Math.abs(normal[1])>.5)return null;
 return {...landmarkSchema.parse({id:tag.id,x_m:x,z_m:z,face_deg:(Math.atan2(normal[2],normal[0])*180/Math.PI+360)%360,pattern_mm:tag.pattern_mm}),
  height_m:y,corners:tag.corners};
}

function detect(root,jpeg){
 return new Promise((resolve,reject)=>{
  const child=spawn(path.join(root,'native/FrameDecoder/.build/frame-decoder'),[],{stdio:['pipe','pipe','ignore']});
  let output='';
  const timer=setTimeout(()=>child.kill(),6000);
  child.stdout.on('data',data=>{output+=data;if(output.length>100000)child.kill();});
  child.stdin.on('error',()=>{});
  child.on('error',error=>{clearTimeout(timer);reject(error);});
  child.on('close',code=>{
   clearTimeout(timer);
   if(code!==0)return reject(Error('The local AprilTag decoder did not finish.'));
   try{resolve(JSON.parse(output));}catch{reject(Error('The decoder did not return a valid image result.'));}
  });
  child.stdin.end(JSON.stringify({data:jpeg})+'\n');
 });
}

export async function exportAprilSurvey({root,input,pattern_mm,decode=detect}){
 const survey=surveySchema.parse(input);
 const width=z.number().min(20).max(1000).parse(pattern_mm);
 const found=await decode(root,survey.jpeg);
 if(!found.tag_detector)throw Error('Run npm run setup:apriltag on the Mac to install the detector.');
 if(found.tag_width!==survey.width||found.tag_height!==survey.height)throw Error('Camera image dimensions do not match the saved calibration.');
 const tags=(found.tags||[]).map(tag=>surveyTag(tag,survey,width)).filter(Boolean);
 if(!tags.length)throw Error('No AprilTag could be located. Capture a clearer, closer photo during the scan.');
 if(new Set(tags.map(tag=>tag.id)).size!==tags.length)throw Error('Two visible tags share an ID. Scan one tag at a time.');
 return {version:1,coordinate_frame:'reference_usdz',units:'meters',reference_sha256:survey.reference_sha256,
  tags,photo:{jpeg:survey.jpeg,width:survey.width,height:survey.height}};
}

const exportedSchema=z.object({version:z.literal(1),coordinate_frame:z.literal('reference_usdz'),reference_sha256:sha,
 tags:z.array(z.object({id:z.number().int().min(0).max(2114),pattern_mm:z.number().min(20).max(1000),
  center_m:z.tuple([num,num,num]),front:z.tuple([num,num,num]),
  corners:z.array(z.tuple([num,num])).length(4)})).min(1).max(30)});

export async function previewAprilSurvey({stateDir,plan,input}){
 const survey=exportedSchema.parse(input);
 let map;
 try{map=mapSchema.parse(JSON.parse(await readFile(path.join(stateDir,'floorplan-scan-alignment.json'),'utf8')));}
 catch{throw Error('This floor plan needs a registered reference scan transform before importing tag surveys.');}
 if(map.floorplan_id!==plan?.id||map.reference_sha256!==survey.reference_sha256){
  throw Error('This survey must be aligned to the same original USDZ used for the current floor plan.');
 }
 const tags=survey.tags.map(tag=>mapSurveyTag(tag,map)).filter(Boolean);
 if(!tags.length)throw Error('No upright AprilTag in this survey. Mount it upright to use it as a floor-plan landmark.');
 return {tags,floorplan_id:plan.id};
}
