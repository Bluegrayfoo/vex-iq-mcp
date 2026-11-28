import {test} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {WebSocket} from 'ws';
import {Phone} from '../phone.mjs';
import {mountCamera,savedSecret} from '../camera-view.mjs';
const root=new URL('..',import.meta.url).pathname;
async function setup(phone,{local=false}={}){const app=express();app.use(express.json());phone.mount(app,root);mountCamera(app,phone,root,{local,viewToken:'private-view-token'});const server=createServer(app);phone.attach(server);server.listen(0,'127.0.0.1');await once(server,'listening');const base='http://127.0.0.1:'+server.address().port;return {base,server,close:()=>new Promise(r=>{phone.ws?.terminate();server.closeAllConnections();server.close(r);})};}
test('pairing survives server reconstruction and generating another pairing code',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'iq-phone-pair-')),file=path.join(dir,'.phone-token');let first,second,ws;
 try{
  const phone=new Phone({tokenFile:file});first=await setup(phone);const code=phone.pair().code;const paired=await fetch(first.base+'/phone/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})}).then(r=>r.json());assert.ok(paired.token);assert.equal(statSync(file).mode&0o777,0o600);await first.close();first=null;
  const restored=new Phone({tokenFile:file});assert.equal(restored.token,paired.token);restored.pair();assert.equal(restored.token,paired.token,'requesting a new code must not revoke pairing');second=await setup(restored);ws=new WebSocket(second.base.replace('http','ws')+'/phone/connect?token='+paired.token);await once(ws,'open');assert.equal(restored.status().paired,true);assert.equal(restored.status().connected,true);
  const secret=savedSecret(path.join(dir,'.camera-view-token'));assert.equal(savedSecret(path.join(dir,'.camera-view-token')),secret);
 }finally{ws?.terminate();await first?.close();await second?.close();rmSync(dir,{recursive:true,force:true});}
});
test('camera-only view protects footage, streams fresh JPEG bytes and forwards flip',async()=>{
 const phone=new Phone();phone.token='paired-phone-token';const f=await setup(phone);let ws,reader;
 try{
  assert.equal((await fetch(f.base+'/cam')).status,200);
  assert.equal((await fetch(f.base+'/phone/cam.js')).status,200);
  assert.equal((await fetch(f.base+'/phone/camera-stream')).status,403);
  assert.equal((await fetch(f.base+'/phone/camera-flip',{method:'POST'})).status,403);
  const session=await fetch(f.base+'/phone/camera-session',{method:'POST',headers:{Authorization:'Bearer private-view-token'}});assert.equal(session.status,200);const cookie=session.headers.get('set-cookie').split(';')[0];
  ws=new WebSocket(f.base.replace('http','ws')+'/phone/connect?token='+phone.token);await once(ws,'open');
  ws.on('message',d=>{const m=JSON.parse(d);if(m.id)ws.send(JSON.stringify({id:m.id,result:{facing:m.args.facing}}));});
  const response=await fetch(f.base+'/phone/camera-stream',{headers:{Cookie:cookie}});assert.equal(response.status,200);reader=response.body.getReader();
  ws.send(JSON.stringify({frame:{data:Buffer.from([255,216,1,2,255,217]).toString('base64'),mimeType:'image/jpeg',captured_at:Date.now()}}));const chunk=await reader.read();assert.match(Buffer.from(chunk.value).toString(),/Content-Type: image\/jpeg/);assert.equal(phone.viewers,1);assert.ok(phone.frame.received_at);
  const flip=await fetch(f.base+'/phone/camera-flip',{method:'POST',headers:{Cookie:cookie}}).then(r=>r.json());assert.equal(flip.facing,'user');
  await reader.cancel();reader=null;for(let i=0;i<50&&phone.viewers;i++)await new Promise(r=>setTimeout(r,10));assert.equal(phone.viewers,0,'closed viewers must be removed');assert.equal(phone.cameraEvents.listenerCount('frame'),0);
 }finally{await reader?.cancel();ws?.terminate();await f.close();}
});
test('local camera view needs no extra sign-in and empty phone tokens never authorize remote viewers',async()=>{
 const phone=new Phone(),local=await setup(phone,{local:true}),remote=await setup(phone);
 try{assert.equal((await fetch(local.base+'/phone/camera-session',{method:'POST'})).status,200);assert.equal((await fetch(remote.base+'/phone/camera-session',{method:'POST',headers:{Authorization:''}})).status,403);}finally{await local.close();await remote.close();}
});
