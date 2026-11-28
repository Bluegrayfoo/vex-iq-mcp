import {poseFor,alignPose,mixPose,contourPath} from './face-shapes.js';
export function createFaceAnimator(svg,group,{now=()=>performance.now(),requestFrame=requestAnimationFrame,reducedMotion=()=>globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches||false}={}){
 const ns='http://www.w3.org/2000/svg',paths={};
 const make=(tag,attributes,parent=group)=>{const node=document.createElementNS(ns,tag);for(const [key,value] of Object.entries(attributes))node.setAttribute(key,value);parent.append(node);return node;};
 group.replaceChildren();let current=poseFor(),tween=null,framePending=false;
 for(const name of Object.keys(current.parts))if(name!=='mouthHole')paths[name]=make('path',{'fill-rule':'evenodd'});
 const dots=Array.from({length:3},(_,i)=>make('circle',{cx:360+i*40,cy:440,r:11}));
 const sleep=make('text',{x:635,y:70,'font-size':44,fill:'currentColor'});sleep.textContent='Zz';
 function at(time){if(!tween)return current;const t=Math.min(1,Math.max(0,(time-tween.started)/tween.duration));current=mixPose(tween.from,tween.to,t);if(t===1)tween=null;return current;}
 function draw(p,time){
  for(const [name,node] of Object.entries(paths)){node.setAttribute('d',contourPath(p.parts[name].points)+(name==='mouth'?contourPath(p.parts.mouthHole.points):''));node.setAttribute('opacity',p.parts[name].opacity);}
  svg.style.color=p.color;svg.style.opacity=p.brightness;group.setAttribute('transform',`translate(400 300) scale(${p.scale}) translate(-400 -300)`);
  dots.forEach((node,i)=>{const pulse=reducedMotion()?1:.65+.35*Math.sin(time/240-i*.8);node.setAttribute('opacity',p.dots*pulse);node.setAttribute('r',11*p.dots);});
  sleep.setAttribute('opacity',p.sleep);sleep.setAttribute('transform',`translate(0 ${p.sleep&&!reducedMotion()?Math.sin(time/650)*5:0})`);
 }
 function tick(time){framePending=false;const p=at(time);draw(p,time);if(tween||(!reducedMotion()&&(p.dots>.001||p.sleep>.001)))schedule();}
 function schedule(){if(!framePending){framePending=true;requestFrame(tick);}}
 draw(current,now());
 return {set(state,duration=250){const time=now(),from=at(time),to=alignPose(from,poseFor(state));duration=reducedMotion()?0:Math.max(0,duration);if(duration===0){current=to;tween=null;draw(current,time);}else{tween={from,to,started:time,duration};schedule();}},snapshot:()=>at(now())};
}
