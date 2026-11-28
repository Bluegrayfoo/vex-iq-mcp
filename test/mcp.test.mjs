import {test} from 'node:test';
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
  assert.equal((await fetch('http://localhost:5191/mcp/wrong')).status,404);
  const config=['motor','pneumatic','motor',...Array(9).fill('none')];
  assert.equal((await local('config',{config})).status,200);
  assert.equal((await local('drivetrain',{left:[{port:1,reversed:false}],right:[{port:3,reversed:true}]})).status,200);const info=(await local('status')).body;let armed=false,turnId=0,runtime='cpp',downloads=0;
  ws=new WebSocket('ws://localhost:5190/bridge',{origin:base});
  ws.on('message',data=>{const msg=JSON.parse(data);if(msg.type==='tick'){ws.send(JSON.stringify({type:'state',ready:true,features:['resident-python-v1']}));return;}if(msg.type==='native'){if(msg.action==='download'){runtime=msg.lang==='python'?'python':'cpp';downloads++;}armed=false;ws.send(JSON.stringify({type:'result',id:msg.id,result:{id:msg.id,ok:true,armed:false}}));return;}if(msg.type!=='command')return;const op=Number(msg.command.split(' ')[0]);if(op===1)armed=true;if(op===2||op===11)armed=false;if(op===10)turnId=msg.id;const result={id:msg.id,ok:op===11||op<4||armed,armed};if(op===3)Object.assign(result,{configId:configId(config,runtime),runtime,battery_pct:85,heading_deg:12,inertial:{installed:true,calibrating:false,calibrated:true,rotation_deg:12,turn:{id:turnId,status:'completed',error_deg:0}},sensors:[{port:1,type:'motor',installed:true,position_deg:0}]});ws.send(JSON.stringify({type:'result',id:msg.id,result}));if(op===24){const id=msg.command.split(' ')[4];ws.send(JSON.stringify({type:'console',text:'\x1eIQLIVEPY '+JSON.stringify({id,status:'completed',result:'42'})+'\n'}));}});
  await new Promise((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);});
  assert.equal((await local('verify',{})).status,200);
  client=new Client({name:'test',version:'1.0.0'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://localhost:5191'+info.mcpPath)));
  const list=await client.listTools();assert.equal(list.tools.length,22);assert.ok(!list.tools.some(t=>/arm|download|execute/i.test(t.name)));
  let r=await client.callTool({name:'read_sensors',arguments:{}});assert.equal(JSON.parse(r.content[0].text).battery_pct,85);
  r=await client.callTool({name:'run_motor',arguments:{port:1,speed:20,duration_ms:500}});assert.equal(r.isError,true);
  assert.equal((await local('arm',{})).status,200);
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

 }finally{
  await client?.close();ws?.close();child.kill('SIGTERM');await new Promise(resolve=>{if(child.exitCode!==null)resolve();else child.once('exit',resolve);});await rm(stateDir,{recursive:true,force:true});
 }
});
