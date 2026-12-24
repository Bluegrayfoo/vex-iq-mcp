import {exportAprilSurvey} from './april-survey.mjs';
import {RegistrationService,mountRegistration} from './registration/service.mjs';
import express from 'express';
import {createServer} from 'node:http';
import os from 'node:os';
import path from 'node:path';
export function startScanSite(root,port=5182){
 const service=new RegistrationService(root),app=express();app.use('/api/registration/tag-survey',express.json({limit:'2mb'}));app.use(express.json({limit:'32kb'}));app.use('/api/registration/jobs',express.raw({type:'application/octet-stream',limit:'8mb'}));app.disable('x-powered-by');
 app.use((_q,r,next)=>{r.set('X-Content-Type-Options','nosniff');r.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'");next();});
 mountRegistration(app,service,()=>server.address()?.port||port);
 app.post('/api/registration/tag-survey',async(req,res)=>{
  try{res.json(await exportAprilSurvey({root,input:req.body.survey,pattern_mm:req.body.pattern_mm}));}
  catch(error){res.status(400).json({error:error.message});}
 });
 app.get('/',(_q,r)=>r.sendFile(path.join(root,'public/scan/index.html')));
 app.use('/scan',express.static(path.join(root,'public/scan')));
 app.get('/scene3d.js',(_q,r)=>r.type('application/javascript').sendFile(path.join(root,'public/dash/scene3d.bundle.js')));
 const server=createServer(app);server.on('close',()=>service.close());server.on('error',e=>console.error('Scan site:',e.message));server.listen(port,'0.0.0.0',()=>{port=server.address().port;console.log(`Scan site: http://localhost:${port}`);for(const list of Object.values(os.networkInterfaces()))for(const item of list||[])if(item.family==='IPv4'&&!item.internal)console.log(`Scan site on Wi-Fi: http://${item.address}:${port}`);});return server;
}
