import {randomBytes,timingSafeEqual} from 'node:crypto';
import {WebSocketServer} from 'ws';
import path from 'node:path';
export class Phone {
 constructor(){this.ws=null;this.pending=new Map();this.info={};this.code='';this.expires=0;this.token='';}
 pair(){this.code=String(randomBytes(4).readUInt32BE()%1000000).padStart(6,'0');this.expires=Date.now()+300000;return {code:this.code,expires_at:this.expires};}
 notify(event){if(this.ws?.readyState===1)this.ws.send(JSON.stringify({event}));}
 status(){return {...this.info,connected:this.ws?.readyState===1,last_seen:this.lastSeen||null};}
 async command(action,args={}){
  const socket=this.ws;
  if(socket?.readyState!==1)throw Error('Open /iphonex on the phone and pair it from the local controls.');
  const id=randomBytes(12).toString('hex'),sent=Date.now();
  return new Promise((resolve,reject)=>{
   const timeout=action==='listen'?Math.max(12000,(args.duration_ms||0)+5000):12000;
   const timer=setTimeout(()=>{this.pending.delete(id);reject(Error(`Phone did not acknowledge ${action}. Connection ${this.ws?.readyState===1?'is open':'is closed'}; execution is unconfirmed. Keep Safari visible.`));},timeout);
   this.pending.set(id,{socket,resolve:r=>resolve({...r,round_trip_ms:Date.now()-sent}),reject,timer});
   socket.send(JSON.stringify({id,action,args}),error=>{if(!error)return;const p=this.pending.get(id);if(p){clearTimeout(p.timer);this.pending.delete(id);p.reject(Error('Could not send the phone command: '+error.message));}});
  });
 }
 mount(app,root){
  app.use('/phone',(_q,r,next)=>{r.set('Cache-Control','no-store');r.set('Referrer-Policy','no-referrer');r.set('X-Content-Type-Options','nosniff');next();});
  app.get('/iphonex',(_q,r)=>r.set('Cache-Control','no-store').set('Referrer-Policy','no-referrer').set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'").sendFile(path.join(root,'public/phone/index.html')));
  app.get('/phone/:file',(q,r)=>{if(!['face.js','face.css','connection.js'].includes(q.params.file))return r.sendStatus(404);r.sendFile(path.join(root,'public/phone',q.params.file));});
  app.post('/phone/pair',(q,r)=>{
   if(Date.now()-(this.lastAttempt||0)<1500)return r.status(429).json({error:'Wait a moment before retrying.'});this.lastAttempt=Date.now();
   if(Date.now()>this.expires||typeof q.body.code!=='string'||q.body.code.length!==this.code.length||!this.code||!timingSafeEqual(Buffer.from(q.body.code),Buffer.from(this.code)))return r.status(403).json({error:'Pairing code invalid or expired.'});
   this.code='';this.token=randomBytes(32).toString('hex');this.ws?.close(1000,'Paired again');r.json({token:this.token});
  });
 }
 attach(server){
  const wss=new WebSocketServer({noServer:true,maxPayload:5*1024*1024});
  server.on('upgrade',(q,s,h)=>{
   const url=new URL(q.url,'http://localhost');if(url.pathname!=='/phone/connect')return;
   if(!this.token||url.searchParams.get('token')!==this.token){s.destroy();return;}
   wss.handleUpgrade(q,s,h,ws=>{
    // An authenticated reconnection replaces the old socket instead of rejecting
    // the new one and leaving Safari attached to two conflicting connections.
    const previous=this.ws;this.ws=ws;this.lastSeen=Date.now();previous?.close(1000,'Connection replaced');
    ws.on('message',raw=>{
     let m;try{m=JSON.parse(raw);}catch{ws.close(1003,'Invalid message');return;}
     if(this.ws===ws){this.lastSeen=Date.now();if(m.status)this.info=m.status;}
     const p=this.pending.get(m.id);
     if(p?.socket===ws){clearTimeout(p.timer);this.pending.delete(m.id);m.error?p.reject(Error(m.error)):p.resolve(m.result);}
    });
    ws.on('error',()=>ws.close());
    ws.on('close',()=>{
     if(this.ws===ws)this.ws=null;
     for(const [id,p] of this.pending){if(p.socket!==ws)continue;clearTimeout(p.timer);this.pending.delete(id);p.reject(Error('Phone connection closed before the command acknowledgement; execution is unconfirmed.'));}
    });
   });
  });
 }
}
