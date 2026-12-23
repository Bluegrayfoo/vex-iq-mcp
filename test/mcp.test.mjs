import {test} from 'node:test';
import {once} from 'node:events';
import {writeMidi} from 'midi-file';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {WebSocket} from 'ws';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {configId} from '../config.mjs';
const base='http://localhost:5190';
test('MCP HTTP transport discovers tools, reads sensors and enforces emergency stop through a simulated BLE gateway',async()=>{
 const stateDir=await mkdtemp(path.join(tmpdir(),'iq-mcp-test-'));
 const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,STATE_DIR:stateDir,PORT:'5190',MCP_PORT:'5191'},stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>output+=d);
 let ws,client;
 const local=async(route,body)=>{const r=await fetch(base+'/api/'+route,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
 try{
  for(let i=0;i<60&&!output.includes('MCP listener');i++)await new Promise(r=>setTimeout(r,50));
  assert.match(output,/MCP listener/,'test server started');
  assert.equal((await fetch(base,{headers:{Origin:'https://untrusted.example'}})).status,403);
  assert.equal((await fetch('http://localhost:5191/api/status')).status,404);
  assert.equal((await fetch(base+'/dash')).status,200);assert.equal((await fetch('http://localhost:5191/dash')).status,404);assert.equal((await local('dash/drive',{lease_id:'00000000-0000-4000-8000-000000000001',x:0,y:-1})).status,400);
  assert.equal((await fetch('http://localhost:5191/mcp/wrong')).status,404);
  const stream=await fetch(base+'/api/dash/position-stream');assert.match(stream.headers.get('content-type'),/text\/event-stream/);const reader=stream.body.getReader();const first=await reader.read();assert.match(new TextDecoder().decode(first.value),/data: null/);await reader.cancel();
  const config=['motor','pneumatic','motor',...Array(9).fill('none')];
  assert.equal((await local('config',{config})).status,200);
  assert.equal((await local('drivetrain',{left:[{port:1,reversed:false}],right:[{port:3,reversed:true}]})).status,200);const info=(await local('status')).body;let armed=false,turnId=0,runtime='cpp',downloads=0;
  ws=new WebSocket('ws://localhost:5190/bridge',{origin:base});
  ws.on('message',data=>{const msg=JSON.parse(data);if(msg.type==='tick'){ws.send(JSON.stringify({type:'state',ready:true,features:['resident-python-v1']}));return;}if(msg.type==='native'){if(msg.action==='download'){runtime=msg.lang==='python'?'python':'cpp';downloads++;}armed=false;ws.send(JSON.stringify({type:'result',id:msg.id,result:{id:msg.id,ok:true,armed:false}}));return;}if(msg.type!=='command')return;const op=Number(msg.command.split(' ')[0]);if(op===1)armed=true;if(op===2||op===11)armed=false;if(op===10)turnId=msg.id;const result={id:msg.id,ok:op===11||op<4||op>=26||armed,armed,loader:1};if(op===3)Object.assign(result,{configId:configId(config,runtime),runtime,battery_pct:85,heading_deg:12,inertial:{installed:true,calibrating:false,calibrated:true,rotation_deg:12,turn:{id:turnId,status:'completed',error_deg:0}},sensors:[{port:1,type:'motor',installed:true,position_deg:0}]});ws.send(JSON.stringify({type:'result',id:msg.id,result}));if(op===24){const id=msg.command.split(' ')[4];ws.send(JSON.stringify({type:'console',text:'\x1eIQLIVEPY '+JSON.stringify({id,status:'completed',result:'42'})+'\n'}));}});
  await new Promise((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);});
  assert.equal((await local('verify',{})).status,200);
  client=new Client({name:'test',version:'1.0.0'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://localhost:5191'+info.mcpPath)));
  const list=await client.listTools();assert.ok(list.tools.length>=50);assert.ok(!list.tools.some(t=>/arm|download|execute/i.test(t.name)));
  for(const name of ['get_camera_frame','speak','say_help','play_tone_sequence','play_note','play_midi_file','display_text','set_expression','drive_distance','get_odometry','set_collision_guard','phone_status','get_house_map','read_position','set_position','add_house_map_photos','reconstruct_house_map','add_house_map_line','move_house_map_object'])assert.ok(list.tools.some(t=>t.name===name),name);
  const wall=await client.callTool({name:'add_house_map_line',arguments:{x1_mm:0,y1_mm:0,x2_mm:1200,y2_mm:0}});assert.ok(!wall.isError);const house=await client.callTool({name:'get_house_map',arguments:{}});assert.equal(JSON.parse(house.content[0].text).items.length,1);assert.equal((await fetch('http://localhost:5191/api/house-map')).status,404);
  assert.equal((await fetch('http://localhost:5191/iphonex')).status,200);
  assert.equal((await fetch('http://localhost:5191/phone/../app.js')).status,404);
  const midiData=Buffer.from(writeMidi({header:{format:0,numTracks:1,ticksPerBeat:480},tracks:[[{deltaTime:0,type:'noteOn',channel:0,noteNumber:60,velocity:100},{deltaTime:480,type:'noteOff',channel:0,noteNumber:60,velocity:0},{deltaTime:0,type:'endOfTrack'}]]})).toString('base64');
  const uploaded=await local('midi',{filename:'phone-test.mid',midi_base64:midiData});assert.equal(uploaded.status,200);assert.match(uploaded.body.file_id,/^[a-f0-9]{24}$/);
  assert.equal((await fetch('http://localhost:5191/api/midi')).status,404);
  const pairing=(await local('phone/pair',{})).body;
  assert.match(pairing.code,/^\d{6}$/);
  const paired=await fetch('http://localhost:5191/phone/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:pairing.code})}).then(r=>r.json());
  const phone=new WebSocket('ws://localhost:5191/phone/connect?token='+paired.token);
  await new Promise((r,j)=>{phone.once('open',r);phone.once('error',j);});
  const phoneActions=[];phone.on('message',d=>{const m=JSON.parse(d);if(!m.id)return;phoneActions.push(m);phone.send(JSON.stringify({id:m.id,result:m.action==='get_camera_frame'?{data:'/9j/test',mimeType:'image/jpeg',captured_at:Date.now(),width:640,height:480}:{expression:m.args.expression||'neutral'}}));});
  try {
   const image=await client.callTool({name:'get_camera_frame',arguments:{}});assert.equal(image.content[0].type,'image');assert.equal(image.content[0].mimeType,'image/jpeg');
   const help=await client.callTool({name:'say_help',arguments:{}});assert.ok(!help.isError);assert.ok(phoneActions.some(m=>m.action==='speak'&&m.args.text==='Help help help help.'));
   const expression=await client.callTool({name:'set_expression',arguments:{expression:'love'}});assert.equal(JSON.parse(expression.content[0].text).expression,'love');
   const tones=await client.callTool({name:'play_tone_sequence',arguments:{target:'phone',tones:[{frequency_hz:523.25,duration_ms:120},{frequency_hz:0,duration_ms:60},{frequency_hz:659.25,duration_ms:120}],waveform:'triangle'}});assert.ok(!tones.isError);
   const midi=await client.callTool({name:'play_midi_file',arguments:{file_id:uploaded.body.file_id}});assert.ok(!midi.isError);assert.equal(JSON.parse(midi.content[0].text).note_count,1);assert.ok(phoneActions.some(m=>m.action==='play_midi_events'));
   const note=await client.callTool({name:'play_note',arguments:{note:'F#4'}});assert.ok(!note.isError);
   const text=await client.callTool({name:'display_text',arguments:{text:'Hello ρ',duration_ms:1000}});assert.ok(!text.isError);assert.ok(phoneActions.some(m=>m.action==='display_text'&&m.args.text==='Hello ρ'));
   const invalid=await client.callTool({name:'look_at',arguments:{x:200,y:0}});assert.equal(invalid.isError,true);
  }finally{phone.close();}
  let r=await client.callTool({name:'read_sensors',arguments:{}});assert.equal(JSON.parse(r.content[0].text).battery_pct,85);
  r=await client.callTool({name:'run_motor',arguments:{port:1,speed:20,duration_ms:500}});assert.equal(r.isError,true);
  assert.equal((await local('arm',{})).status,200);
  const duplicate=new WebSocket('ws://localhost:5190/bridge',{origin:base});const duplicateClosed=once(duplicate,'close');await once(duplicate,'open');const [closeCode]=await duplicateClosed;assert.equal(closeCode,1008);assert.equal((await local('status')).body.armed,true,'a rejected second tab must not detach or disarm the owning tab');
  r=await client.callTool({name:'run_motor',arguments:{port:1,speed:20,duration_ms:500}});assert.equal(JSON.parse(r.content[0].text).accepted,true);
  r=await client.callTool({name:'turn_by',arguments:{degrees:90}});assert.equal(JSON.parse(r.content[0].text).status,'running');
  for(let i=0;i<30;i++){r=await client.callTool({name:'sequence_status',arguments:{}});if(JSON.parse(r.content[0].text).status==='completed')break;await new Promise(resolve=>setTimeout(resolve,10));}assert.equal(JSON.parse(r.content[0].text).status,'completed');
  r=await client.callTool({name:'run_sequence',arguments:{steps:[{action:'screen',text:'first'},{action:'wait',duration_ms:10},{action:'motor',port:1,speed:100,duration_ms:10},{action:'screen',text:'last'}]}});assert.equal(JSON.parse(r.content[0].text).status,'running');
  for(let i=0;i<30;i++){r=await client.callTool({name:'sequence_status',arguments:{}});if(JSON.parse(r.content[0].text).status==='completed')break;await new Promise(resolve=>setTimeout(resolve,10));}
  assert.equal(JSON.parse(r.content[0].text).status,'completed');
  await client.callTool({name:'run_sequence',arguments:{steps:[{action:'wait',duration_ms:10000},{action:'motor',port:1,speed:100}]}});
  r=await client.callTool({name:'cancel_sequence',arguments:{}});assert.equal(JSON.parse(r.content[0].text).status,'cancelled');
  assert.equal((await local('arm',{})).status,200);
  r=await client.callTool({name:'stop_all',arguments:{}});assert.equal(JSON.parse(r.content[0].text).armed,false);
  r=await client.callTool({name:'run_pump',arguments:{port:2,duration_ms:500}});assert.equal(r.isError,true);
  assert.equal((await local('status')).body.armed,false);
  ws.send(JSON.stringify({type:'state',ready:true,features:['resident-python-v1']}));await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal((await local('python/install',{slot:6})).status,200);assert.equal(downloads,1);
  assert.equal((await local('arm',{})).status,200);
  r=await client.callTool({name:'run_python_code',arguments:{code:'40+2',mode:'eval'}});assert.ok(!r.isError);
  for(let i=0;i<30;i++){r=await client.callTool({name:'python_status',arguments:{}});if(JSON.parse(r.content[0].text).job?.status==='completed')break;await new Promise(resolve=>setTimeout(resolve,10));}
  assert.equal(JSON.parse(r.content[0].text).job.result,'42');assert.equal(downloads,1,'a snippet must not download a program');
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aA1cAAAAASUVORK5CYII=','base64');
  assert.equal((await fetch(base+'/api/house-map/floorplan',{method:'POST',headers:{'Content-Type':'image/png'},body:png})).status,200);
  const plan=await fetch(base+'/api/house-map/floorplan',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({scale_source:'lidar_scan',meters_per_pixel:.01,metric_origin_px:{x:0,y:0},no_go_zones:[{id:'test-zone',label:'Test exclusion',polygon_m:[[1,-1],[2,-1],[2,1],[1,1]],source:'user_annotation'}]})});assert.equal(plan.status,200);
  r=await client.callTool({name:'set_position',arguments:{x_m:0,z_m:0,heading_deg:0}});assert.ok(!r.isError);
  r=await client.callTool({name:'run_sequence',arguments:{steps:[{action:'motors',motors:[{port:1,speed:100},{port:3,speed:-100}],duration_ms:5000}]}});assert.equal(r.isError,true);assert.match(r.content[0].text,/no-go zone/);
  r=await client.callTool({name:'run_python_code',arguments:{code:'40+2',mode:'eval'}});assert.equal(r.isError,true);assert.match(r.content[0].text,/Unrestricted code/);


 }finally{
  await client?.close();ws?.close();child.kill('SIGTERM');await new Promise(resolve=>{if(child.exitCode!==null)resolve();else child.once('exit',resolve);});await rm(stateDir,{recursive:true,force:true});
 }
});
