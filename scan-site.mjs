import express from 'express';
import {createServer} from 'node:http';
import os from 'node:os';
import path from 'node:path';
export function startScanSite(root,port=5182){
 const app=express();app.disable('x-powered-by');
 app.use((_q,r,next)=>{r.set('X-Content-Type-Options','nosniff');r.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'");next();});
 app.get('/',(_q,r)=>r.sendFile(path.join(root,'public/scan/index.html')));
 app.use('/scan',express.static(path.join(root,'public/scan')));
 app.get('/scene3d.js',(_q,r)=>r.type('application/javascript').sendFile(path.join(root,'public/dash/scene3d.bundle.js')));
 const server=createServer(app);server.on('error',e=>console.error('Scan site:',e.message));server.listen(port,'0.0.0.0',()=>{console.log(`Scan site: http://localhost:${port}`);for(const list of Object.values(os.networkInterfaces()))for(const item of list||[])if(item.family==='IPv4'&&!item.internal)console.log(`Scan site on Wi-Fi: http://${item.address}:${port}`);});return server;
}
