// Safari may decode camera video without delivering a compositor callback.
// Fall back only to a decoded frame whose media time has actually advanced.
export function waitForCameraFrame(video,{previousTime=-1,timeoutMs=1500,schedule=setTimeout,cancel=clearTimeout}={}){
 return new Promise((resolve,reject)=>{
  let callback,timer,done=false;
  const finish=(error,time)=>{if(done)return;done=true;if(timer!==undefined)cancel(timer);if(callback!==undefined)video.cancelVideoFrameCallback?.(callback);error?reject(error):resolve(time);};
  const decoded=()=>video.readyState>=2&&video.videoWidth>0&&video.videoHeight>0&&!video.paused&&(previousTime<0||video.currentTime>previousTime);
  const check=()=>{if(decoded())finish(null,video.currentTime);else finish(Error(video.paused?'Camera playback is paused. Keep Safari open.':'No new camera frame was decoded.'));};
  if(video.requestVideoFrameCallback){callback=video.requestVideoFrameCallback((_now,metadata)=>finish(null,metadata?.mediaTime??video.currentTime));timer=schedule(check,Math.min(timeoutMs,250));}
  else if(decoded())finish(null,video.currentTime);
  else timer=schedule(check,timeoutMs);
 });
}
// The robot's iPhone is mounted upright. Safari can expose a landscape sensor
// buffer even in this mount; normalize the pixels before JPEG encoding so every
// consumer (MCP, /cam, dashboard and photogrammetry) receives the same orientation.
export function cameraFrameGeometry(video,{maxWidth=640,maxHeight=480,uprightPhone=false}={}){
 const rotated=uprightPhone&&video.videoWidth>video.videoHeight;
 const sourceWidth=rotated?video.videoHeight:video.videoWidth,sourceHeight=rotated?video.videoWidth:video.videoHeight;
 const scale=Math.min(maxWidth/sourceWidth,maxHeight/sourceHeight,1);
 return {width:Math.max(1,Math.round(sourceWidth*scale)),height:Math.max(1,Math.round(sourceHeight*scale)),rotation_deg:rotated?-90:0};
}
export function drawCameraFrame(canvas,video,options={}){
 const geometry=cameraFrameGeometry(video,options);canvas.width=geometry.width;canvas.height=geometry.height;
 const ctx=canvas.getContext('2d');ctx.save();
 if(geometry.rotation_deg){ctx.translate(0,canvas.height);ctx.rotate(-Math.PI/2);ctx.drawImage(video,0,0,video.videoWidth,video.videoHeight,0,0,canvas.height,canvas.width);}
 else ctx.drawImage(video,0,0,video.videoWidth,video.videoHeight,0,0,canvas.width,canvas.height);
 ctx.restore();return geometry;
}
