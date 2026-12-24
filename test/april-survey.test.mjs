import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {exportAprilSurvey,previewAprilSurvey} from '../april-survey.mjs';

const reference_sha256='a'.repeat(64);
const survey={
 version:1,reference_sha256,
 camera_to_patch:[1,0,0,0,0,1,0,0,0,0,1,0,1,2,3,1],
 patch_to_reference:[0,0,-1,0,0,1,0,0,1,0,0,0,5,0,6,1],
 width:300,height:400,intrinsics:{fx:300,fy:300,cx:149.5,cy:199.5},jpeg:'A'.repeat(128)
};
const decode=async()=>({tag_detector:true,tag_width:300,tag_height:400,
 tags:[{id:0,corners:[[139,210],[160,210],[160,189],[139,189]]}]});

test('exports an aligned reference-space tag position and converts to the matching floor plan',async t=>{
 const stateDir=await fs.mkdtemp(path.join(os.tmpdir(),'rho-april-survey-'));
 t.after(()=>fs.rm(stateDir,{recursive:true,force:true}));
 const result=await exportAprilSurvey({input:survey,pattern_mm:63,decode});
 assert.equal(result.coordinate_frame,'reference_usdz');
 assert.equal(result.tags[0].id,0);
 assert.deepEqual(result.tags[0].center_m,[7.5,2,5]);
 assert.ok(result.tags[0].front[0]>.999);
 assert.equal(result.photo.jpeg,survey.jpeg);
 await fs.writeFile(path.join(stateDir,'floorplan-scan-alignment.json'),JSON.stringify({floorplan_id:'current',reference_sha256,
  rotation_from_scan:[[0,0,1],[0,1,0],[-1,0,0]],translation_from_scan_m:[-1,0,2]}));
 const reviewed=await previewAprilSurvey({stateDir,plan:{id:'current'},input:result});
 const {x_m,z_m,face_deg}=reviewed.tags[0];
 assert.equal(x_m,4);
 assert.equal(z_m,-5.5);
 assert.equal(face_deg,270);
 await assert.rejects(previewAprilSurvey({stateDir,plan:{id:'different'},input:result}),/same original USDZ/);
 await assert.rejects(previewAprilSurvey({stateDir,plan:{id:'current'},input:{...result,reference_sha256:'b'.repeat(64)}}),/same original USDZ/);
});

test('rejects a decoder image that disagrees with the captured camera calibration',async()=>{
 await assert.rejects(exportAprilSurvey({input:{...survey,width:301},pattern_mm:63,decode}),/dimensions/);
});
