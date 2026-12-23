import {unzipSync} from 'three/addons/libs/fflate.module.js';
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {z} from 'zod';
const execFileAsync=promisify(execFile),idSchema=z.string().regex(/^[a-f0-9]{24}$/),coordinate=z.number().finite().min(-10000000).max(10000000);
export const transformSchema=z.object({x_mm:coordinate.default(0),y_mm:coordinate.default(0),z_mm:coordinate.default(0),rotation_deg:z.number().finite().default(0),scale:z.number().finite().min(.001).max(1000).default(1)});
export const transformPatchSchema=z.object({x_mm:coordinate.optional(),y_mm:coordinate.optional(),z_mm:coordinate.optional(),rotation_deg:z.number().finite().optional(),scale:z.number().finite().min(.001).max(1000).optional()});
export const lineSchema=z.object({x1_mm:coordinate,y1_mm:coordinate,x2_mm:coordinate,y2_mm:coordinate,height_mm:z.number().min(0).max(10000).default(2400),thickness_mm:z.number().min(1).max(1000).default(80),label:z.string().max(100).default('Wall'),color:z.string().regex(/^#[a-fA-F0-9]{6}$/).default('#c5baa4')});
const referenceMetadataSchema=z.object({rooms:z.array(z.object({name:z.string().min(1).max(100),approximate_dimensions:z.string().max(100).optional(),coverage:z.enum(['scanned','partial','plan_reference']).optional(),bounds_m:z.tuple([z.number().finite(),z.number().finite(),z.number().finite(),z.number().finite()]).optional()})).max(40).optional(),approximate_area_sqft:z.number().positive().max(100000).optional(),scale_source:z.enum(['reference_only','lidar_scan']).optional(),meters_per_pixel:z.number().positive().max(10).optional(),metric_origin_px:z.object({x:z.number().finite(),y:z.number().finite()}).optional()});
const newId=()=>randomBytes(12).toString('hex');
export function photoBytes(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length<12||bytes.length>25*1024*1024)throw Error('Add a JPEG, PNG or HEIC photo up to 25 MB.');
 if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return {bytes,extension:'jpg'};
 if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return {bytes,extension:'png'};
 if(bytes.toString('ascii',4,8)==='ftyp'&&/heic|heix|hevc|hevx|mif1|msf1/.test(bytes.toString('ascii',8,32)))return {bytes,extension:'heic'};
 throw Error('This is not a supported JPEG, PNG or HEIC image.');
}
export function photoBase64(text){if(typeof text!=='string'||!text.length||text.length>699052||text.length%4||!/^[a-zA-Z0-9+/]*={0,2}$/.test(text))throw Error('Use a base64 photo up to 512 KiB through MCP; use dashboard upload for full-resolution images.');const bytes=Buffer.from(text,'base64');if(bytes.toString('base64')!==text)throw Error('Invalid photo encoding.');return photoBytes(bytes);}
export function reconstructionError(message,count){
 if(/CoreOC\.PhotogrammetrySession\.Error.*error 6/i.test(message))return `Apple Object Capture could not reconstruct this ${count}-photo set. Try 20–40 sharp, well-lit photos with substantial overlap, taken from different positions around the same area. Use full-resolution uploads where possible. Rotating in place or repeating one viewpoint does not provide depth. Technical error: CoreOC 6; its exact cause was not reported.`;
 return message;
}
export class HouseMap {
 constructor(directory,root,{run=execFileAsync,spawnProcess=spawn}={}){this.directory=directory;this.root=root;this.run=run;this.spawn=spawnProcess;this.file=path.join(directory,'map.json');this.binary=path.join(root,'tools/rho-object-capture');this.active=null;this.support=null;fs.mkdirSync(directory,{recursive:true,mode:0o700});this.data=fs.existsSync(this.file)?JSON.parse(fs.readFileSync(this.file,'utf8')):{version:0,items:[],scans:[]};for(const scan of this.data.scans)if(['building','reconstructing'].includes(scan.status)){scan.status='interrupted';scan.error='The server stopped during reconstruction. Start this photo set again.';}this.save();}
 save(){this.data.version++;fs.writeFileSync(this.file,JSON.stringify(this.data,null,2),{mode:0o600});}
 state(){const data=structuredClone(this.data);for(const scan of data.scans)if(scan.error){scan.raw_error??=scan.error;scan.error=reconstructionError(scan.error,scan.photo_count);}return {...data,photogrammetry:{supported:this.support,engine:'Apple Object Capture',busy:!!this.active},units:'mm',note:data.floorplan?(data.floorplan.scale_source==='lidar_scan'?'The floor plan uses LiDAR scan scale; room bounds are approximate and in meters. Plan-reference regions have inferred placement. Robot-coordinate alignment is not set.':'The floor plan is an unscaled visual reference. It is not aligned to the 3D scan or robot coordinates; do not derive travel distances from it. Model and line coordinates remain in millimeters.'):'Photos are reconstructed into actual 3D models. Scale must be checked against a measured dimension.'};}
 setFloorplan(bytes,label='House floor plan'){
  const photo=photoBytes(bytes);if(photo.extension!=='png'||bytes.length<33||bytes.toString('ascii',12,16)!=='IHDR')throw Error('Choose a PNG floor plan.');
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);if(!width||!height||width>20000||height>20000)throw Error('Invalid floor plan image dimensions.');
  const name=z.string().min(1).max(100).parse(label),id=newId(),directory=path.join(this.directory,'references');fs.mkdirSync(directory,{recursive:true,mode:0o700});fs.writeFileSync(path.join(directory,id+'.png'),bytes,{mode:0o600});
  this.data.floorplan={id,label:name,image_url:'/api/house-map/floorplan/image/'+id+'.png',width_px:width,height_px:height,coordinate_space:'reference_image_pixels',calibrated:false,registered_to_robot:false,rooms:[],created_at:new Date().toISOString()};this.save();return structuredClone(this.data.floorplan);
 }
 describeFloorplan(input){if(!this.data.floorplan)throw Error('Add a floor plan first.');const update=referenceMetadataSchema.parse(input),next={...this.data.floorplan,...update};if(next.scale_source==='lidar_scan'&&(!next.meters_per_pixel||!next.metric_origin_px))throw Error('LiDAR scale requires meters_per_pixel and metric_origin_px.');Object.assign(this.data.floorplan,update,{calibrated:next.scale_source==='lidar_scan'});this.save();return structuredClone(this.data.floorplan);}
 floorplanPath(id){idSchema.parse(id);if(this.data.floorplan?.id!==id)throw Error('Floor plan not found.');return path.join(this.directory,'references',id+'.png');}
 scan(id){idSchema.parse(id);const scan=this.data.scans.find(s=>s.id===id);if(!scan)throw Error('Photo set not found.');return scan;}
 scanDir(id){idSchema.parse(id);return path.join(this.directory,id);}
 create(label='New photo set'){const scan={id:newId(),label:z.string().min(1).max(100).parse(label),photo_count:0,status:'collecting',progress:0,created_at:new Date().toISOString()};fs.mkdirSync(path.join(this.scanDir(scan.id),'photos'),{recursive:true,mode:0o700});this.data.scans.push(scan);this.save();return structuredClone(scan);}
 addPhoto(id,input){const scan=this.scan(id);if(['building','reconstructing'].includes(scan.status))throw Error('Wait for this reconstruction before adding more photos.');if(scan.photo_count>=300)throw Error('Use up to 300 photos in one reconstruction.');const {bytes,extension}=photoBytes(Buffer.isBuffer(input)?input:input?.bytes);const file=newId()+'.'+extension;fs.writeFileSync(path.join(this.scanDir(id),'photos',file),bytes,{mode:0o600});scan.photo_count++;scan.status='collecting';scan.progress=0;delete scan.error;this.save();return structuredClone(scan);}
 addLine(input){const a=lineSchema.parse(input);if(Math.hypot(a.x2_mm-a.x1_mm,a.y2_mm-a.y1_mm)<1)throw Error('A line needs two different points.');const item={id:newId(),type:'line',...a};this.data.items.push(item);this.save();return structuredClone(item);}
 move(id,input){idSchema.parse(id);const item=this.data.items.find(i=>i.id===id);if(!item)throw Error('Map object not found.');if(item.type!=='model')throw Error('Choose a reconstructed 3D model to transform.');item.transform=transformSchema.parse({...item.transform,...transformPatchSchema.parse(input)});this.save();return structuredClone(item);}
 remove(id){idSchema.parse(id);const index=this.data.items.findIndex(i=>i.id===id);if(index<0)throw Error('Map item not found.');this.data.items.splice(index,1);this.save();return {removed:true};}
 modelPath(id){idSchema.parse(id);if(!this.data.items.some(i=>i.id===id&&i.type==='model'))throw Error('Model not found.');return path.join(this.scanDir(id),'model.usdz');}
 importModel(bytes,label='House scan'){
  if(!Buffer.isBuffer(bytes)||bytes.length<30||bytes.length>250*1024*1024||bytes.readUInt32LE(0)!==0x04034b50)throw Error('Choose a USDZ model up to 250 MB.');
  let usd=false,total=0;try{unzipSync(new Uint8Array(bytes),{filter:file=>{total+=file.originalSize;if(total>1024*1024*1024)throw Error('Expanded model exceeds 1 GB.');if(/\.(usd|usda|usdc)$/i.test(file.name)&&file.originalSize>0)usd=true;return false;}});}catch{throw Error('Invalid USDZ archive. Export a fresh USDZ from the scanner.');}if(!usd)throw Error('This archive contains no USD model.');
  const name=z.string().min(1).max(100).parse(decodeURIComponent(String(label)));const id=newId();fs.mkdirSync(this.scanDir(id),{recursive:true,mode:0o700});fs.writeFileSync(path.join(this.scanDir(id),'model.usdz'),bytes,{mode:0o600});
  const item={id,type:'model',label:name,source:'import',origin:'center_floor',model_url:'/api/house-map/models/'+id+'.usdz',transform:transformSchema.parse({}),created_at:new Date().toISOString()};this.data.items.push(item);this.save();return structuredClone(item);
 }
 async ensureHelper(){
  const source=path.join(this.root,'native/object-capture/Sources/RhoObjectCapture/main.swift');
  if(!fs.existsSync(this.binary)||fs.statSync(this.binary).mtimeMs<fs.statSync(source).mtimeMs){await this.run(process.execPath,[path.join(this.root,'scripts/build-object-capture.mjs')],{timeout:240000,maxBuffer:200000});}
  const result=await this.run(this.binary,['--check'],{timeout:20000,maxBuffer:10000});this.support=JSON.parse(result.stdout.trim()).supported===true;if(!this.support)throw Error('Apple Object Capture is not supported on this Mac.');
 }
 reconstruct(id,input={}){
  const scan=this.scan(id);if(scan.photo_count<3)throw Error('Add overlapping photographs from different viewpoints first (at least 3; 20 or more is recommended).');if(this.active)throw Error('Another reconstruction is running.');
  const transform=transformSchema.parse(input);scan.status='building';scan.progress=0;scan.warnings=[];delete scan.error;this.active={id,child:null,cancelled:false};const active=this.active;this.save();
  this.task=(async()=>{try{
   await this.ensureHelper();if(active.cancelled)throw Error('Reconstruction cancelled.');scan.status='reconstructing';this.save();
   const output=path.join(this.scanDir(id),'building.usdz');if(fs.existsSync(output))fs.unlinkSync(output);
   await new Promise((resolve,reject)=>{const child=this.spawn(this.binary,[path.join(this.scanDir(id),'photos'),output],{stdio:['ignore','pipe','pipe']});active.child=child;let buffer='',errors='';
    child.stdout.on('data',chunk=>{buffer+=chunk.toString();let end;while((end=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);try{const event=JSON.parse(line);if(Number.isFinite(event.progress)){scan.progress=Math.max(0,Math.min(1,event.progress));this.save();}if(event.error)errors=String(event.error);if(event.warning){scan.warnings.push(String(event.warning));scan.warnings=scan.warnings.slice(-10);}}catch{}}});
    child.stderr.on('data',chunk=>{errors=(errors+chunk.toString()).slice(-3000);});child.on('error',reject);child.on('close',code=>code===0?resolve():reject(Error(active.cancelled?'Reconstruction cancelled.':errors||'Object Capture failed. Try sharper, overlapping photos with more viewpoints.')));
   });
   if(active.cancelled)throw Error('Reconstruction cancelled.');if(!fs.existsSync(output)||fs.statSync(output).size===0)throw Error('Object Capture did not produce a model.');
   fs.renameSync(output,path.join(this.scanDir(id),'model.usdz'));
   const existing=this.data.items.find(i=>i.id===id);const item={id,type:'model',label:scan.label,model_url:'/api/house-map/models/'+id+'.usdz?v='+Date.now(),transform,created_at:new Date().toISOString()};if(existing)Object.assign(existing,item);else this.data.items.push(item);scan.status='complete';scan.progress=1;
  }catch(error){scan.status=active.cancelled?'cancelled':'failed';scan.raw_error=error.message;scan.error=reconstructionError(error.message,scan.photo_count);}
  finally{if(this.active===active)this.active=null;this.save();}})();return structuredClone(scan);
 }
 cancelScan(id){const scan=this.scan(id);if(this.active?.id!==id)throw Error('This reconstruction is not running.');this.active.cancelled=true;this.active.child?.kill('SIGTERM');scan.status='cancelling';this.save();return {cancelling:true};}
 close(){if(this.active){this.active.cancelled=true;this.active.child?.kill('SIGTERM');}}
}
export function registerHouseMapTools(add,map,phone){
 add('add_house_map_photos','Add actual photos to a photo set for local photogrammetry. Supply scan_id to append or omit it to create a set. photos_base64 accepts JPEG/PNG/HEIC photos up to 512 KiB each; dashboard uploads accept full-resolution photos. capture_camera=true adds a fresh photo from the paired iPhone. Overlapping photos from different viewpoints are required; one picture cannot reconstruct a 3D object. No flat image planes are added to the house map.',{scan_id:idSchema.optional(),label:z.string().min(1).max(100).default('New photo set'),photos_base64:z.array(z.string().max(699052)).max(8).optional(),capture_camera:z.boolean().default(false)},async a=>{if(!a.photos_base64?.length&&!a.capture_camera)throw Error('Provide photos_base64 or request capture_camera.');const photos=(a.photos_base64||[]).map(photoBase64);if(a.capture_camera){const frame=await phone.command('get_camera_frame',{resolution:'1920x1080',quality:.95});photos.push(photoBytes(Buffer.from(frame.data,'base64')));}const scan=a.scan_id?map.scan(a.scan_id):map.create(a.label);for(const photo of photos)map.addPhoto(scan.id,photo);return map.scan(scan.id);});
 add('reconstruct_house_map','Create a real textured 3D model from a collected photo set using Apple Object Capture locally on this Mac. Returns a job immediately; get_house_map reports progress and errors. Requires overlapping images from different views and supported Mac hardware. A successful reconstruction is added as a movable model in the dashboard 3D map. Output scale needs checking against a measured dimension.',{scan_id:idSchema,...transformSchema.shape},a=>{const {scan_id,...transform}=a;return map.reconstruct(scan_id,transform);});
 add('add_house_map_line','Add a wall/line to the house map using two XY endpoints in millimeters. The same wall is visible in 2D and extruded to height_mm in 3D.',lineSchema.shape,a=>map.addLine(a));
 add('move_house_map_object','Move, rotate or scale a reconstructed 3D model in the house map. All position coordinates are in millimeters; rotation_deg is around the vertical axis. This transforms the model, not its source photos.',{object_id:idSchema,...transformPatchSchema.shape},a=>{const {object_id,...transform}=a;return map.move(object_id,transform);});
 add('get_house_map','Read the house map, reference floor plan, room names and approximate room bounds, reconstructed objects, photo sets and photogrammetry job progress. Check the floor plan scale_source and room coverage: plan_reference regions have inferred placement; bounds_m are meters. A floor plan is not registered to robot coordinates unless explicitly stated. Does not move the robot or start image capture.',{},()=>map.state(),true);
}
