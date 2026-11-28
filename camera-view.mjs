import fs from 'node:fs';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import path from 'node:path';
export function savedSecret(file){if(!fs.existsSync(file))fs.writeFileSync(file,randomBytes(32).toString('hex'),{mode:0o600});return fs.readFileSync(file,'utf8').trim();}
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&b.length>0&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function mountCamera(app,phone,root,{local=false,viewToken}){
 const allowed=req=>local||equal(req.headers.authorization?.replace(/^Bearer /,''),viewToken)||equal(req.headers.authorization?.replace(/^Bearer /,''),phone.token)||equal(req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith('iq_camera='))?.slice(10),viewToken);
 app.get('/cam',(_q,r)=>r.set('Cache-Control','no-store').set('Referrer-Policy','no-referrer').set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'").sendFile(path.join(root,'public/phone/cam.html')));
 app.post('/phone/camera-session',(q,r)=>{if(!allowed(q))return r.sendStatus(403);r.set('Set-Cookie',`iq_camera=${viewToken}; HttpOnly; SameSite=Strict; Path=/phone/${local?'':'; Secure'}`);r.json({ok:true});});
 app.get('/phone/camera-stream',(q,r)=>{
  if(!allowed(q))return r.sendStatus(403);
  r.set({'Content-Type':'multipart/x-mixed-replace; boundary=iqframe','Cache-Control':'no-store, no-cache','X-Accel-Buffering':'no'});r.flushHeaders();
  let blocked=false;
  const send=frame=>{if(blocked||r.destroyed)return;const bytes=Buffer.from(frame.data,'base64');blocked=!r.write(Buffer.concat([Buffer.from(`--iqframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${bytes.length}\r\n\r\n`),bytes,Buffer.from('\r\n')]));};
  r.on('drain',()=>{blocked=false;});phone.cameraEvents.on('frame',send);phone.viewers++;phone.updateViewers();
  if(phone.frame&&Date.now()-phone.frame.received_at<3000)send(phone.frame);
  r.on('close',()=>{phone.cameraEvents.off('frame',send);phone.viewers=Math.max(0,phone.viewers-1);phone.updateViewers();});
 });
 app.get('/phone/camera-status',(q,r)=>{if(!allowed(q))return r.sendStatus(403);r.set('Cache-Control','no-store').json({connected:phone.status().connected,enabled:phone.status().camera?.enabled||false,last_error:phone.status().camera?.last_error||null,frame_age_ms:phone.frame?Date.now()-phone.frame.received_at:null});});
 app.post('/phone/camera-flip',async(q,r)=>{if(!allowed(q))return r.sendStatus(403);try{const current=phone.status().camera;const result=await phone.command('set_camera',{enabled:true,facing:current?.facing==='user'?'environment':'user',fps:current?.fps_limit||10});r.json(result);}catch(error){r.status(400).json({error:error.message});}});
}
