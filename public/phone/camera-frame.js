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
