// Every filled contour has the same point count, so features can truly morph.
export const POINTS=80;
const TAU=Math.PI*2;
export const palette={love:'#ff80bd',excited:'#ffe477',scared:'#c5a2ff',sad:'#79a6ff',annoyed:'#ff7277',low_battery:'#ffbd52',sleeping:'#5095b4'};
export function resample(points,count=POINTS){
 const lengths=points.map((p,i)=>Math.hypot(p[0]-points[(i+1)%points.length][0],p[1]-points[(i+1)%points.length][1]));
 const total=lengths.reduce((a,b)=>a+b,0);if(total<.001)return Array.from({length:count},()=>[...points[0]]);
 let segment=0,walked=0;return Array.from({length:count},(_,i)=>{const d=i*total/count;while(segment<lengths.length-1&&walked+lengths[segment]<d){walked+=lengths[segment++];}const a=points[segment],b=points[(segment+1)%points.length],t=(d-walked)/(lengths[segment]||1);return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];});
}
const oval=(cx,cy,rx,ry)=>Array.from({length:POINTS},(_,i)=>{const a=-Math.PI/2+i*TAU/POINTS;return [cx+rx*Math.cos(a),cy+ry*Math.sin(a)];});
const roundRect=(x,y,w,h,r=Math.min(w,h)*.43)=>{const points=[];for(const [cx,cy,start] of [[x+w-r,y+r,-90],[x+w-r,y+h-r,0],[x+r,y+h-r,90],[x+r,y+r,180]])for(let i=0;i<=12;i++){const a=(start+i*90/12)*Math.PI/180;points.push([cx+r*Math.cos(a),cy+r*Math.sin(a)]);}return resample(points);};
const curve=(a,b,c,n=28)=>Array.from({length:n+1},(_,i)=>{const t=i/n,u=1-t;return [u*u*a[0]+2*u*t*b[0]+t*t*c[0],u*u*a[1]+2*u*t*b[1]+t*t*c[1]];});
const cubic=(a,b,c,d,n=30)=>Array.from({length:n+1},(_,i)=>{const t=i/n,u=1-t;return [u*u*u*a[0]+3*u*u*t*b[0]+3*u*t*t*c[0]+t*t*t*d[0],u*u*u*a[1]+3*u*u*t*b[1]+3*u*t*t*c[1]+t*t*t*d[1]];});
function stroke(points,width=16){
 const half=width/2,left=[],right=[];for(let i=0;i<points.length;i++){const before=points[Math.max(0,i-1)],after=points[Math.min(points.length-1,i+1)],dx=after[0]-before[0],dy=after[1]-before[1],length=Math.hypot(dx,dy)||1;left.push([points[i][0]-dy/length*half,points[i][1]+dx/length*half]);right.push([points[i][0]+dy/length*half,points[i][1]-dx/length*half]);}
 const result=[...left],cap=(center,from)=>{const a=Math.atan2(from[1]-center[1],from[0]-center[0]);for(let i=1;i<=10;i++){const t=a-Math.PI*i/10;result.push([center[0]+half*Math.cos(t),center[1]+half*Math.sin(t)]);}};cap(points.at(-1),left.at(-1));result.push(...right.reverse());cap(points[0],right.at(-1));return resample(result);
}
const smile=(x1=345,y1=290,cx=400,cy=350,x2=455,y2=290)=>stroke(curve([x1,y1],[cx,cy],[x2,y2]));
const arch=x=>stroke(curve([x,150],[x+50,65],[x+100,150]),20);
const heart=cx=>resample([...cubic([cx,205],[cx-125,125],[cx-65,45],[cx,105]),...cubic([cx,105],[cx+65,45],[cx+125,125],[cx,205]).slice(1)]);
const star=cx=>resample(Array.from({length:10},(_,i)=>{const a=-Math.PI/2+i*Math.PI/5,r=i%2?36:82;return [cx+Math.cos(a)*r,140+Math.sin(a)*r];}));
const rotate=(points,cx,cy,deg)=>points.map(([x,y])=>{const a=deg*Math.PI/180;return [cx+(x-cx)*Math.cos(a)-(y-cy)*Math.sin(a),cy+(x-cx)*Math.sin(a)+(y-cy)*Math.cos(a)];});
const collapsed=(x,y)=>Array.from({length:POINTS},()=>[x,y]);
export function poseFor({expression='neutral',mode='manual',animation=null,look={x:0,y:0},color=null,brightness=1,intensity=1}={}){
 let e=mode==='sleeping'?'sleeping':expression;if(e==='sleepy')e='sleeping';
 const parts={leftEye:{points:roundRect(170,85,100,125),opacity:1},rightEye:{points:roundRect(530,85,100,125),opacity:1},leftBrow:{points:collapsed(220,75),opacity:0},rightBrow:{points:collapsed(580,75),opacity:0},mouth:{points:smile(350,290,400,330,450,290),opacity:1},mouthHole:{points:collapsed(400,300),opacity:1},batteryFill:{points:collapsed(380,300),opacity:0},batteryCap:{points:collapsed(440,300),opacity:0}};
 const eye=(left,right)=>{parts.leftEye.points=left;parts.rightEye.points=right;};
 const brows=(left,right)=>{parts.leftBrow={points:left,opacity:1};parts.rightBrow={points:right,opacity:1};};
 if(e==='happy'||e==='winking'){eye(arch(170),e==='happy'?arch(530):roundRect(530,85,100,125));parts.mouth.points=smile(320,280,400,365,480,280);}
 if(e==='curious'){eye(roundRect(170,65,100,155),roundRect(530,110,100,90));parts.mouth.points=smile(360,315,410,285,450,320);}
 if(e==='surprised'){eye(oval(220,145,52,85),oval(580,145,52,85));parts.mouth.points=oval(400,310,33,43);}
 if(e==='thinking'){eye(roundRect(170,100,100,85),roundRect(530,100,100,85));parts.mouth={points:collapsed(400,300),opacity:0};}
 if(e==='sleeping'){eye(stroke(curve([170,160],[220,205],[270,160])),stroke(curve([530,160],[580,205],[630,160])));parts.mouth.points=roundRect(375,300,50,10,5);}
 if(e==='annoyed'||e==='determined'){eye(roundRect(170,140,100,65),roundRect(530,140,100,65));brows(stroke([[165,75],[270,120]]),stroke([[530,120],[635,75]]));parts.mouth.points=e==='annoyed'?smile(345,320,400,270,455,320):smile(345,300,400,335,455,290);}
 if(e==='sad'){eye(rotate(roundRect(170,100,100,115),220,150,-14),rotate(roundRect(530,100,100,115),580,150,14));parts.mouth.points=smile(345,320,400,255,455,320);}
 if(e==='love'){eye(heart(220),heart(580));parts.mouth.points=smile();}
 if(e==='excited'){eye(star(220),star(580));parts.mouth.points=resample([[330,270],[470,270],...curve([470,270],[400,430],[330,270])]);}
 if(e==='scared'){eye(oval(220,150,40,58),oval(580,150,40,58));brows(stroke(curve([170,70],[220,25],[270,70]),12),stroke(curve([530,70],[580,25],[630,70]),12));parts.mouth.points=stroke([[330,310],[355,290],[380,310],[405,290],[430,310],[455,290],[480,310]],12);}
 if(e==='low_battery'){eye(roundRect(170,145,100,55),roundRect(530,145,100,55));parts.mouth.points=roundRect(362,272,76,44,7);parts.mouthHole.points=roundRect(368,278,64,32,3);parts.batteryFill={points:roundRect(374,283,12,22,0),opacity:1};parts.batteryCap={points:roundRect(442,286,7,16,0),opacity:1};}
 if(animation==='blink')for(const name of ['leftEye','rightEye'])parts[name].points=parts[name].points.map(([x,y])=>[x,155+(y-145)*.05]);
 if(animation==='laugh')parts.mouth.points=oval(400,310,60,40);
 for(const name of ['leftEye','rightEye','leftBrow','rightBrow'])parts[name].points=parts[name].points.map(([x,y])=>[x+look.x*35,y+look.y*25]);
 for(const name of ['mouth','mouthHole','batteryFill','batteryCap'])parts[name].points=parts[name].points.map(([x,y])=>[x,y+140]);
 return {parts,color:color||palette[e]||'#5be0f7',brightness,scale:.9+.1*intensity,dots:e==='thinking'?1:0,sleep:e==='sleeping'?1:0};
}
const area=points=>points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length];return sum+p[0]*q[1]-q[0]*p[1];},0);
export function alignContour(from,to){
 let target=to;if(area(from)*area(to)<0)target=[...to].reverse();let best=Infinity,offset=0;
 for(let shift=0;shift<POINTS;shift++){let score=0;for(let i=0;i<POINTS;i++){const p=from[i],q=target[(i+shift)%POINTS];score+=(p[0]-q[0])**2+(p[1]-q[1])**2;}if(score<best){best=score;offset=shift;}}
 return target.map((_,i)=>target[(i+offset)%POINTS]);
}
export function alignPose(from,to){return {...to,parts:Object.fromEntries(Object.entries(to.parts).map(([name,part])=>[name,{...part,points:alignContour(from.parts[name].points,part.points)}]))};}
const lerp=(a,b,t)=>a+(b-a)*t;
const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*t*(t*(t*6-15)+10);};
export function mixPose(from,to,t){
 const eased=smooth(t),a=rgb(from.color),b=rgb(to.color);
 return {...to,color:'#'+a.map((v,i)=>Math.round(lerp(v,b[i],eased)).toString(16).padStart(2,'0')).join(''),brightness:lerp(from.brightness,to.brightness,eased),scale:lerp(from.scale,to.scale,eased),dots:lerp(from.dots,to.dots,eased),sleep:lerp(from.sleep,to.sleep,eased),parts:Object.fromEntries(Object.entries(to.parts).map(([name,part])=>{const p=smooth((t-(name.startsWith('mouth')?.06:name.includes('Brow')?.03:0))/(name.startsWith('mouth')?.94:name.includes('Brow')?.97:1));const previous=from.parts[name];return [name,{opacity:lerp(previous.opacity,part.opacity,p),points:part.points.map((point,i)=>point.map((v,j)=>lerp(previous.points[i][j],v,p)))}];}))};
}
export const contourPath=points=>'M'+points.map(p=>p.map(v=>v.toFixed(2)).join(',')).join('L')+'Z';
