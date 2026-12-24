import {createDashboardBridge} from './bridge-client.js';
import {joystickVector,keyboardVector} from './drive-math.js';
import {createMap2D} from './map2d.js';
const $=id=>document.getElementById(id);let state=null,map={items:[],scans:[]},view='camera',scene=null,selected=null,pinResolve,lease=null,vector={x:0,y:0},sending=false,polling=false,mapPolling=false,lastEvents=new Set(),previous=null,scanStates=new Map(),keys=new Set();
let positionStreamLive=false;
let noGoSaving=false;
function renderNoGoToggle(){if(noGoSaving)return;const enabled=map.floorplan?.no_go_enabled!==false;$('noGoToggle').checked=enabled;$('noGoToggle').disabled=!map.floorplan;$('noGoState').textContent=enabled?'On':'Off';}
let noticeTimer;function notice(text,error=false){clearTimeout(noticeTimer);$('noticeText').textContent=text;$('notice').hidden=false;$('notice').classList.toggle('error',error);$('notice').classList.remove('arriving');void $('notice').offsetWidth;$('notice').classList.add('arriving');if(!error)noticeTimer=setTimeout(()=>{$('notice').hidden=true;},4500);const row=document.createElement('p');row.textContent=new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})+' · '+text;$('activity').prepend(row);while($('activity').children.length>30)$('activity').lastChild.remove();}
async function api(path,body,method=body===undefined?'GET':'POST'){const response=await fetch('/api/'+path,{method,headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw Error(data.error||'Request failed');return data;}
async function run(work,message){try{const result=await work();if(message)notice(message);return result;}catch(error){notice(error.message,true);}finally{poll();}}
$('dismissNotice').onclick=()=>{$('notice').hidden=true;};
const onMac=['localhost','127.0.0.1'].includes(location.hostname);
function leaseUUID(){
 if(crypto.randomUUID)return crypto.randomUUID();
 // HTTP on the local network still exposes getRandomValues.
 const bytes=crypto.getRandomValues(new Uint8Array(16));
 bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
 const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
 return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
if(!onMac){
 $('connect').hidden=true;
 $('wifiAccess').hidden=true;
 $('hardwareSetupLink').hidden=true;
 $('phoneLink').hidden=true;
 $('bluetoothHint').hidden=false;
}
$('wifiAccess').onclick=()=>run(async()=>{
 const access=await api('dashboard-wifi');
 const panel=$('wifiCredentials');
 panel.replaceChildren();
 for(const address of access.addresses){
  const link=document.createElement('a');link.href=address;link.textContent=address;
  panel.append(link);
 }
 const username=document.createElement('p');username.textContent='Username  '+access.username;
 const password=document.createElement('input');password.readOnly=true;password.value=access.password;
 password.setAttribute('aria-label','Wi-Fi dashboard password');
 password.addEventListener('focus',()=>password.select());
 panel.append(username,password);
 panel.hidden=false;
});
const local=createDashboardBridge({onChange:()=>poll(),onNotice:notice,getPin:()=>new Promise(resolve=>{pinResolve=resolve;$('pinDialog').showModal();$('pin').value='';$('pin').focus();})});
$('pinForm').onsubmit=e=>{e.preventDefault();pinResolve?.($('pin').value);pinResolve=null;$('pinDialog').close();};$('cancelPin').onclick=()=>$('pinDialog').close();$('pinDialog').onclose=()=>{pinResolve?.(null);pinResolve=null;};
$('connect').onclick=()=>{if(local.owns())run(async()=>{await emergency();local.disconnect();});else if(state?.robot.connected)notice('A setup tab owns Bluetooth. Pair there, or close it to pair here.',true);else local.connect().then(()=>notice('Bluetooth connected. Verify the running bridge.')).catch(e=>notice(e.message,true));};
$('verify').onclick=()=>run(async()=>{await api('verify',{});if(local.owns())local.verified();},'Bridge verified.');$('resumePython').onclick=()=>run(async()=>{await api('python/resume',{});if(local.owns())local.verified();},'Python resumed.');$('calibrate').onclick=()=>run(()=>api('command',{action:'calibrate'}),'Calibrating. Keep Rho still.');
async function emergency(){finishDrive();local.disabled();notice('Emergency stop requested.',true);try{await api('command',{action:'stop'});notice('Emergency stop confirmed. Control disarmed.',true);}catch(e){notice('Stop not confirmed: '+e.message+'. Use the brain’s physical stop.',true);}poll();}
$('estop').onclick=emergency;$('arm').onclick=()=>run(async()=>{if(state?.robot.armed)return emergency();await api('arm',{});local.enabled();},'Control updated.');
function beginDrive(){if(lease)return true;if(!state?.robot.armed){notice('Enable robot control first.',true);return false;}lease=leaseUUID();return true;}
async function sendDrive(){if(!lease||sending)return;sending=true;const id=lease;try{await api('dash/drive',{lease_id:id,...vector,speed:50});}catch(e){if(lease===id){finishDrive();notice(e.message,true);}}finally{sending=false;}}
function finishDrive(){keys.clear();const id=lease;lease=null;vector={x:0,y:0};$('driveThumb').hidden=true;$('drivePad').classList.remove('active');$('driveReadout').textContent='Hold & drag to drive';if(id)return fetch('/api/dash/release',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lease_id:id}),keepalive:true}).catch(()=>{});}
function updateVector(v){vector=v;$('driveReadout').textContent=Math.abs(v.x)+Math.abs(v.y)<.01?'Brake':`${Math.round(-v.y*100)}% forward · ${Math.round(v.x*100)}% turn`;sendDrive();}
$('drivePad').onpointerdown=e=>{if(e.target.closest('button')||e.button!==0)return;e.preventDefault();if(!beginDrive())return;$('drivePad').focus();$('drivePad').setPointerCapture(e.pointerId);movePointer(e);};
function pointerFeedback(e){const r=$('drivePad').getBoundingClientRect(),thumb=$('driveThumb'),radius=Math.min(r.width,r.height),distance=Math.hypot(e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2);if(e.target.closest?.('#home')||distance<$('home').getBoundingClientRect().width/2||distance>radius*.47){thumb.hidden=true;return;}thumb.hidden=false;thumb.style.left=(e.clientX-r.left)+'px';thumb.style.top=(e.clientY-r.top)+'px';$('drivePad').classList.toggle('active',!!lease);}
function movePointer(e){const r=$('drivePad').getBoundingClientRect();updateVector(joystickVector(e.clientX,e.clientY,r));pointerFeedback(e);}
$('drivePad').onpointermove=e=>{if(lease&&$('drivePad').hasPointerCapture(e.pointerId))movePointer(e);else if(e.pointerType==='mouse')pointerFeedback(e);};for(const event of ['pointerup','pointercancel','lostpointercapture'])$('drivePad').addEventListener(event,finishDrive);
$('drivePad').onpointerleave=()=>{if(!lease)$('driveThumb').hidden=true;};
setInterval(sendDrive,150);window.addEventListener('blur',finishDrive);window.addEventListener('pagehide',finishDrive);document.addEventListener('visibilitychange',()=>{if(document.hidden)finishDrive();});
const movementKeys=['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','KeyW','KeyA','KeyS','KeyD'];document.addEventListener('keydown',e=>{if(['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName)||document.querySelector('dialog[open]'))return;if(e.code==='Space'){e.preventDefault();if(!e.repeat)emergency();return;}if(document.activeElement!==$('drivePad')||!movementKeys.includes(e.code))return;e.preventDefault();if(e.repeat&&!lease)return;if(beginDrive()){keys.add(e.code);updateVector(keyboardVector(new Set([...keys].map(k=>k.startsWith('Key')?k.slice(3).toLowerCase():k))));}});document.addEventListener('keyup',e=>{if(!movementKeys.includes(e.code)||!keys.has(e.code))return;keys.delete(e.code);if(!keys.size)finishDrive();else updateVector(keyboardVector(new Set([...keys].map(k=>k.startsWith('Key')?k.slice(3).toLowerCase():k))));});

$('home').onclick=()=>run(async()=>{await finishDrive();if(state?.home){await api('dash/return-home',{speed:50});notice('Retracing timed movements. Keep the path clear; wheel slip can affect the return.');}else{await api('dash/home',{});notice('Home saved.');}});$('clearHome').onclick=()=>run(()=>api('dash/home',undefined,'DELETE'),'Home cleared.');
const num=(n,d=1)=>Number.isFinite(n)?n.toFixed(d):'—';
function render(s){const r=s.robot,t=r.latest,p=s.phone;for(const [id,label,on] of [['macState','Mac',true],['brainState','Brain',r.ready],['phoneState','Phone',p.connected]]){$(id).textContent=label+' · '+(on?'online':'offline');$(id).classList.toggle('online',!!on);}
 $('sessionState').textContent=r.armed?'Control enabled':'Control disarmed';$('driveBadge').textContent=r.armed?'Enabled':'Disarmed';$('arm').disabled=!r.ready||!!t?.inertial?.calibrating;$('arm').textContent=r.armed?'Disarm control':'Enable control';$('verify').disabled=!r.connected||r.armed;$('resumePython').disabled=!r.connected||r.armed;$('calibrate').disabled=!r.ready||r.armed;$('connect').textContent=local.owns()?'Disconnect Bluetooth':r.ready?'Bluetooth connected':'Pair Bluetooth';
 $('battery').textContent=num(t?.battery_pct,0);$('batteryFill').setAttribute('width',String((t?.battery_pct||0)*.32));$('voltage').textContent=Number.isFinite(t?.battery_voltage)?t.battery_voltage+' V':'Battery';$('heading').textContent=num(t?.heading_deg);$('compass').style.transform=`rotate(${t?.heading_deg||0}deg)`;$('imuState').textContent=t?.inertial?.calibrating?'Calibrating':t?.inertial?.calibrated?'Inertial ready':'Needs calibration';
 const distances=(t?.sensors||[]).filter(v=>['distance','sonar'].includes(v.type)&&v.installed).map(v=>v.distance_mm).filter(Number.isFinite);$('distance').textContent=distances.length?num(Math.min(...distances),0):'—';$('guardState').textContent=t?.collision_guard?.enabled?'Collision guard on':'Guard off';const evidence=s.map_position;$('positionEvidence').textContent=!evidence?'Set starting position':evidence.translation_status==='wheel_slip_or_stall'?'Wheel spin / stall detected':evidence.translation_status==='scene_checked_wheel_estimate'?'Wheel + IMU + camera estimate':evidence.translation_status==='wheel_imu_estimate'?'Wheel + IMU estimate':evidence.translation_status==='stationary'?'Sensors show stationary':'Translation unconfirmed';const od=t?.odometry;$('position').textContent=s.map_position?`${num(s.map_position.x_m)}, ${num(s.map_position.z_m)}`:od?`${num(od.x_mm/1000)}, ${num(od.y_mm/1000)}`:'—';$('sampleAge').textContent=t?.received_at?`${Math.max(0,Math.round((Date.now()-new Date(t.received_at).getTime())/1000))}s ago`:'No sensor data';
 $('homeIcon').hidden=!!s.home;$('returnIcon').hidden=!s.home;$('home').title=s.home?'Return home':'Set home';$('home').setAttribute('aria-label',s.home?'Return home':'Set home');$('homeLabel').textContent=s.home?'Home saved':'Press house to set home';$('clearHome').hidden=!s.home;$('homeHint').textContent='';$('setupStatus').textContent=s.sensor_error||(!r.ready?'Verify the running program.':'Bridge ready. Home uses timing and inertial heading.');
 if(p.connected&&p.camera?.enabled){if(!$('cameraFeed').hasAttribute('src'))$('cameraFeed').src='/phone/camera-stream';}else $('cameraFeed').removeAttribute('src');
 const live=p.connected&&s.camera_frame_age_ms!==null&&s.camera_frame_age_ms<8000;$('cameraPlaceholder').hidden=view!=='camera'||live;$('cameraStatus').textContent=view==='camera'?(live?'Live camera':p.connected?'Camera off':'Phone offline'):view==='map'?'Drag to pan · scroll to zoom':'Drag to orbit · scroll to zoom';$('cameraHint').textContent=p.connected?'Enable camera on the phone.':'Open the phone companion.';
 $('sensorList').replaceChildren();for(const sensor of t?.sensors||[]){const row=document.createElement('div');row.className='sensor-row';const label=document.createElement('b');label.textContent=`${sensor.port} · ${sensor.type}`;const values=document.createElement('span');values.textContent=sensor.installed?Object.entries(sensor).filter(([k])=>!['port','type','installed'].includes(k)).map(([k,v])=>`${k.replaceAll('_',' ')} ${typeof v==='object'?JSON.stringify(v):v}`).join(' · '):'Disconnected';row.append(label,values);$('sensorList').append(row);}if(!t?.sensors?.length)$('sensorList').textContent='No sensor readings.';
 if(!positionStreamLive)map2d.setPosition(s.map_position);$('clearLocation').hidden=view!=='map'||!s.map_position;map2d.setRobot(od,s.home);scene?.setRobot(od,s.home);
 if(previous){if(previous.home&&!s.home)notice(s.home_reason||'Set home again.',true);if(t?.battery_pct<=20&&!(previous.robot.latest?.battery_pct<=20))notice('Low robot battery: '+t.battery_pct+'%.',true);for(const motor of (t?.sensors||[]).filter(v=>v.type==='motor'&&v.temperature_c>=60)){const old=previous.robot.latest?.sensors?.find(v=>v.port===motor.port);if(!(old?.temperature_c>=60))notice('Motor '+motor.port+' is hot: '+motor.temperature_c+'°C.',true);}if(p.camera?.last_error&&p.camera.last_error!==previous.phone.camera?.last_error)notice('Camera: '+p.camera.last_error,true);if(r.sequence?.status!==previous.robot.sequence?.status&&['completed','failed','cancelled'].includes(r.sequence?.status))notice('Movement '+r.sequence.status+(r.sequence.reason?': '+r.sequence.reason:'.'),r.sequence.status!=='completed');if(previous.robot.ready&&!r.ready)notice('Brain connection or verification lost. Control disarmed.',true);if(previous.phone.connected!==p.connected)notice(p.connected?'Phone reconnected.':'Phone disconnected.',!p.connected);if(previous.robot.armed&&!r.armed)notice('Control disarmed.',true);}
 for(const event of r.recent_events||[]){const key=JSON.stringify(event);if(!lastEvents.has(key)&&previous){if(event.reason)notice(event.reason,event.action==='disarm'||event.action==='fault');}lastEvents.add(key);}if(lastEvents.size>300)lastEvents=new Set((r.recent_events||[]).map(JSON.stringify));previous=s;
}
async function poll(){if(polling)return;polling=true;try{state=await api('dash/state');render(state);}catch(e){$('macState').textContent='Mac · offline';if(previous){notice('Local server disconnected. Control unavailable.',true);previous=null;}finishDrive();}finally{polling=false;}}
$('refreshSensors').onclick=()=>run(()=>api('command',{action:'read'}));
$('cameraFeed').onerror=()=>setTimeout(()=>{if(state?.phone.connected&&state.phone.camera?.enabled)$('cameraFeed').src='/phone/camera-stream?t='+Date.now();},2500);
$('flipCamera').onclick=()=>run(()=>fetch('/phone/camera-flip',{method:'POST'}).then(async r=>{const a=await r.json();if(!r.ok)throw Error(a.error);return a;}));
const map2d=createMap2D($('mapCanvas'),{onSelect:id=>selectObject(id),onMove:(id,t)=>saveTransform(id,t),onLine:line=>run(async()=>{await api('house-map/lines',line);await loadMap();}),onHint:text=>notice(text),onPlacementChange:active=>{$('placeLocation').textContent=active?'Cancel placement':'You are here';},onLocate:value=>run(async()=>{try{const marker=await api('house-map/position',value);map2d.setPosition(marker);await loadMap();notice(marker.accelerometer_available?'Center saved. Movement tracking is estimated.':'Center saved. Update the brain bridge in Hardware setup for movement-by-hand detection.');}finally{map2d.cancelLocate();$('placeLocation').textContent='You are here';}})});
async function changeView(next){if(next!=='map')map2d.cancelLandmark();view=next;for(const button of document.querySelectorAll('[data-view]')){const on=button.dataset.view===next;button.classList.toggle('selected',on);button.setAttribute('aria-selected',String(on));}$('cameraFeed').hidden=next!=='camera';$('mapCanvas').hidden=next!=='map';$('scene3d').hidden=next!=='3d';$('flipCamera').hidden=next!=='camera';$('placeLocation').hidden=next!=='map';$('adjustLocation').hidden=next!=='map';$('clearLocation').hidden=next!=='map'||!state?.map_position;$('fitMap').hidden=next==='camera';$('walkView').hidden=next!=='3d';$('drawWall').hidden=next!=='map';$('mapObjectsCard').hidden=true;$('stageTitle').textContent=next==='camera'?'Camera':next==='map'?'House map':'Your space in 3D';$('stageEyebrow').textContent='';$('mapEmpty').hidden=next==='camera'||!!map.items.length||(next==='map'&&!!map.floorplan);scene?.active(next==='3d');if(next==='3d'&&!scene){try{const mod=await import('./scene3d.bundle.js');scene=mod.createHouseScene($('scene3d'),{onSelect:id=>selectObject(id,false),onTransform:saveTransform,onStatus:text=>{$('sceneStatus').hidden=view!=='3d';$('sceneStatus').textContent=text;}});scene.setMap(map);scene.setRobot(state?.robot.latest?.odometry,state?.home);scene.fit();}catch(e){notice('3D view unavailable: '+e.message,true);}}map2d.render();if(state)render(state);}
for(const button of document.querySelectorAll('[data-view]'))button.onclick=()=>changeView(button.dataset.view);$('fitMap').onclick=()=>view==='3d'?scene?.fit():map2d.fit();$('drawWall').onclick=()=>map2d.drawWall();
function selectObject(id,notifyScene=true){selected=id;const item=map.items.find(i=>i.id===id);$('objectTransform').hidden=!item;$('selectedObjectName').textContent=item?.label||'Object';if(item?.type==='model'){const t=item.transform;for(const [input,key,mult] of [['objectX','x_mm',.001],['objectY','y_mm',.001],['objectZ','z_mm',.001],['objectYaw','rotation_deg',1],['objectScale','scale',1]])$(input).value=Number((t[key]*mult).toFixed(4));}for(const input of $('objectTransform').querySelectorAll('input'))input.disabled=item?.type!=='model';$('applyTransform').hidden=item?.type!=='model';map2d.select(id);if(notifyScene)scene?.select(id);if(item&&!$('objectsDialog').open&&view!=='3d')$('objectsDialog').showModal();}
async function saveTransform(id,t){return run(async()=>{await api('house-map/objects/'+id,t,'PATCH');await loadMap();},'Model moved.');}
$('applyTransform').onclick=()=>saveTransform(selected,{x_mm:Number($('objectX').value)*1000,y_mm:Number($('objectY').value)*1000,z_mm:Number($('objectZ').value)*1000,rotation_deg:Number($('objectYaw').value),scale:Number($('objectScale').value)});$('removeObject').onclick=()=>run(async()=>{await api('house-map/objects/'+selected,undefined,'DELETE');selected=null;$('objectTransform').hidden=true;await loadMap();},'Removed from map.');
async function loadMap(){if(mapPolling)return;mapPolling=true;try{const next=await api('house-map');const changed=next.version!==map.version;map=next;renderNoGoToggle();if(changed){map2d.setMap(map);scene?.setMap(map);$('mapItemCount').textContent=map.items.length+' items';$('mapItems').replaceChildren();for(const item of map.items){const button=document.createElement('button');button.className='text-button';button.textContent=item.label+' · '+(item.type==='model'?'3D model':'wall');button.onclick=()=>selectObject(item.id);$('mapItems').append(button);}const current=$('scanSelect').value;$('scanSelect').replaceChildren();for(const scan of map.scans)$('scanSelect').add(new Option(scan.label,scan.id));if(map.scans.some(s=>s.id===current))$('scanSelect').value=current;}
 const scan=map.scans.find(s=>s.id===$('scanSelect').value);$('scanStatus').textContent=scan?`${scan.photo_count} photos · ${scan.status}${scan.error?' · '+scan.error:scan.photo_count<20?' · Aim for 20–40 overlapping photos from different positions.':''}`:'Create a photo set.';$('scanProgress').style.setProperty('--progress',Math.round((scan?.progress||0)*100)+'%');$('reconstruct').disabled=!scan||scan.photo_count<3||map.photogrammetry.busy;for(const s of map.scans){const old=scanStates.get(s.id);if(old&&old!==s.status&&['complete','failed'].includes(s.status))notice(s.status==='complete'?s.label+': 3D model ready.':s.label+': '+s.error,s.status==='failed');scanStates.set(s.id,s.status);}$('mapEmpty').hidden=view==='camera'||!!map.items.length||(view==='map'&&!!map.floorplan);
 }catch(e){notice(e.message,true);}finally{mapPolling=false;}}
$('scanSelect').onchange=loadMap;$('createScan').onclick=()=>run(async()=>{const scan=await api('house-map/scans',{label:$('scanName').value.trim()||'New scan'});await loadMap();$('scanSelect').value=scan.id;await loadMap();},'Photo set created.');
$('uploadPhotos').onclick=()=>run(async()=>{const id=$('scanSelect').value,files=[...$('scanPhotos').files];if(!id||!files.length)throw Error('Choose a photo set and photos.');$('uploadPhotos').disabled=true;try{for(let i=0;i<files.length;i++){const f=files[i];$('scanStatus').textContent=`Uploading ${i+1}/${files.length}`;const r=await fetch('/api/house-map/scans/'+id+'/photos',{method:'POST',headers:{'Content-Type':f.type||'application/octet-stream'},body:f});const data=await r.json();if(!r.ok)throw Error(data.error);}$('scanPhotos').value='';await loadMap();}finally{$('uploadPhotos').disabled=false;}},'Photos added.');
$('capturePhoto').onclick=()=>run(async()=>{await api('house-map/scans/'+$('scanSelect').value+'/capture',{});await loadMap();},'Phone photo added.');$('reconstruct').onclick=()=>run(async()=>{await api('house-map/scans/'+$('scanSelect').value+'/reconstruct',{});await loadMap();},'Reconstruction started.');
for(const button of document.querySelectorAll('[data-close]'))button.onclick=()=>$(button.dataset.close).close();$('scanOpen').onclick=()=>{loadMap();$('scanDialog').showModal();};$('phoneOpen').onclick=()=>$('phoneDialog').showModal();
const media=(action,args={})=>run(()=>api('dash/media',{action,args}));$('setExpression').onclick=()=>media('set_expression',{expression:$('expression').value});$('speak').onclick=()=>media('speak',{text:$('speechText').value});$('stopAudio').onclick=()=>media('stop_audio');$('showText').onclick=()=>media('display_text',{text:$('displayText').value});$('clearText').onclick=()=>media('display_text',{text:''});$('playNote').onclick=()=>media('play_note',{note:$('noteName').value});
$('devicesOpen').onclick=()=>{const box=$('deviceControls');box.replaceChildren();(state?.robot.config||[]).forEach((type,i)=>{if(!['motor','pneumatic'].includes(type))return;const row=document.createElement('div'),label=document.createElement('b');label.textContent=`Port ${i+1} · ${type}`;row.append(label);const add=(name,args)=>{const button=document.createElement('button');button.className='button small';button.textContent=name;button.onclick=()=>run(()=>api('command',{...args,port:i+1,...(['motor','pump'].includes(args.action)?{duration_ms:Number($('deviceDuration').value)}:{})}));row.append(button);};if(type==='motor'){add('Forward',{action:'motor',speed:25});add('Reverse',{action:'motor',speed:-25});add('Stop',{action:'motor',speed:0});}else{for(const cylinder of [1,2]){add('Extend '+cylinder,{action:'pneumatic',cylinder,extend:true});add('Retract '+cylinder,{action:'pneumatic',cylinder,extend:false});}add('Pump',{action:'pump'});}box.append(row);});$('devicesDialog').showModal();};
$('savePositionSensors').onclick=()=>run(()=>api('position-sensing',{wheel_circumference_mm:Number($('sensingWheelTravel').value),gear_ratio:Number($('sensingGearRatio').value)}),'Wheel measurement saved.');api('position-sensing').then(s=>{if(s.wheel_circumference_mm)$('sensingWheelTravel').value=s.wheel_circumference_mm;if(s.gear_ratio)$('sensingGearRatio').value=s.gear_ratio;}).catch(()=>{});
$('detailsOpen').onclick=()=>$('detailsDialog').showModal();$('objectsOpen').onclick=()=>{$('objectsDialog').showModal();loadMap();};for(const button of document.querySelectorAll('[data-transform-mode]'))button.onclick=()=>{scene?.mode(button.dataset.transformMode);$('objectsDialog').close();};
api('status').then(s=>{if(s.tunnelUrl)$('phoneLink').href=new URL(s.tunnelUrl).origin+'/iphonex';}).catch(()=>{});poll();loadMap().then(()=>{if(new URLSearchParams(location.search).get('view')==='map')changeView('map');});setInterval(poll,250);setInterval(loadMap,2500);

let walking=false;$('walkView').onclick=()=>{walking=!walking;scene?.walk(walking);$('walkView').textContent=walking?'Orbit':'Walk';};$('importModel').onclick=()=>$('modelFile').click();$('modelFile').onchange=()=>run(async()=>{const file=$('modelFile').files[0];if(!file)return;const r=await fetch('/api/house-map/import',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Model-Name':encodeURIComponent(file.name.replace(/\.usdz$/i,''))},body:file});const item=await r.json();if(!r.ok)throw Error(item.error);await loadMap();await changeView('3d');notice('Model imported at the centered origin.');});

$('placeLocation').onclick=()=>{$('placeLocation').textContent=map2d.locate({length_mm:Number($('robotLength').value),width_mm:Number($('robotWidth').value),speed_mm_s_at_100:Number($('mapDriveSpeed').value)})?'Cancel placement':'You are here';};
$('clearLocation').onclick=()=>run(async()=>{await api('house-map/position',undefined,'DELETE');map2d.setPosition(null);await loadMap();},'Location cleared.');

const positionStream=new EventSource('/api/dash/position-stream');let positionFrame=null,latestStreamPosition;positionStream.onerror=()=>{positionStreamLive=false;};positionStream.onmessage=event=>{positionStreamLive=true;latestStreamPosition=JSON.parse(event.data);if(positionFrame===null)positionFrame=requestAnimationFrame(()=>{positionFrame=null;map2d.setPosition(latestStreamPosition);});};window.addEventListener('pagehide',()=>positionStream.close());

function resetPositionCorrection(){for(const id of ['positionOffsetX','positionOffsetY','positionOffsetHeading'])$(id).value='0';}
$('resetPositionCorrection').onclick=resetPositionCorrection;
$('adjustLocation').onclick=()=>run(async()=>{resetPositionCorrection();const current=(await api('house-map')).floorplan?.position_marker;if(!current)throw Error('Place Rho on the map first.');$('positionCorrectionCurrent').textContent=`Current center: X ${(current.x_m*100).toFixed(1)} cm · Y ${(current.z_m*100).toFixed(1)} cm · heading ${current.heading_deg.toFixed(1)}°`;$('positionCorrectionDialog').showModal();$('positionOffsetX').focus();});
$('positionCorrectionForm').onsubmit=event=>{event.preventDefault();if(!$('positionCorrectionForm').reportValidity())return;const dx=Number($('positionOffsetX').value)/100,dz=Number($('positionOffsetY').value)/100,dh=Number($('positionOffsetHeading').value);if(![dx,dz,dh].every(Number.isFinite))return;run(async()=>{const button=$('applyPositionCorrection');button.disabled=true;try{const status=await api('dash/state');if(status.manual_active||status.robot.sequence?.status==='running'||status.robot.latest?.sensors?.some(s=>s.type==='motor'&&Math.abs(s.velocity_pct||0)>2))throw Error('Stop Rho before correcting its position.');const current=(await api('house-map')).floorplan?.position_marker;if(!current)throw Error('Place Rho on the map first.');const marker=await api('house-map/position',{x_m:current.x_m+dx,z_m:current.z_m+dz,heading_deg:((current.heading_deg+dh)%360+360)%360},'PATCH');map2d.setPosition(marker);await loadMap();resetPositionCorrection();$('positionCorrectionDialog').close();notice('Position correction saved.');}finally{button.disabled=false;}});};

$('noGoToggle').onchange=()=>{const enabled=$('noGoToggle').checked;noGoSaving=true;$('noGoToggle').disabled=true;run(async()=>{try{const plan=await api('house-map/floorplan',{no_go_enabled:enabled},'PATCH');map.floorplan=plan;await loadMap();notice(enabled?'No-go checks enabled.':'No-go checks disabled.');}finally{noGoSaving=false;renderNoGoToggle();}});};


const aprilDialog = $('aprilDialog');
let aprilLoading=false, aprilListKey='';
const aprilNum=id=>$(id).valueAsNumber;
async function refreshApril(fillCamera=false){
 if(aprilLoading)return;
 aprilLoading=true;
 try{
  const result=await api('apriltags');
  const visible=result.visible.map(t=>`ID ${t.id}`).join(', ');
  $('aprilStatus').textContent=!result.available?'Waiting for the AprilTag detector and camera feed.':visible?'Visible: '+visible:'No tags in view.';
  const fix=result.candidate;
  $('aprilFix').textContent=fix?`Proposed position: ${fix.x_m.toFixed(2)}, ${fix.z_m.toFixed(2)} m · ${fix.heading_deg.toFixed(0)}°`:
   result.last_fix?`Last correction: tag ${result.last_fix.id} at ${new Date(result.last_fix.at).toLocaleTimeString()}`:
   result.camera.focal_per_width?'Hold Rho still with a registered tag in view.':'Calibrate the active camera to enable position fixes.';
  $('aprilApply').disabled=!fix;
  if(fillCamera){
   $('aprilYaw').value=result.camera.yaw_deg;$('aprilForward').value=result.camera.forward_mm;
   $('aprilRight').value=result.camera.right_mm;$('aprilAuto').checked=result.camera.auto;
  }
  const key=JSON.stringify(result.landmarks);
  if(aprilListKey!==key){
   aprilListKey=key;$('aprilRegistered').replaceChildren();
   for(const tag of result.landmarks){
    const group=document.createElement('span'), edit=document.createElement('button'),remove=document.createElement('button');
    edit.className=remove.className='text-button';edit.textContent=`Tag ${tag.id}`;
    edit.onclick=()=>{$('aprilId').value=tag.id;$('aprilWidth').value=tag.pattern_mm;};
    remove.textContent='×';remove.setAttribute('aria-label',`Remove tag ${tag.id}`);
    remove.onclick=()=>run(async()=>{await api('apriltags/landmark/'+tag.id,undefined,'DELETE');await refreshApril();await loadMap();});
    group.append(edit,remove);$('aprilRegistered').append(group);
   }
  }
 }catch(error){$('aprilStatus').textContent=error.message;}finally{aprilLoading=false;}
}
function openAprilTags(){map2d.cancelLandmark();if(!aprilDialog.open)aprilDialog.showModal();refreshApril(true);}
$('aprilOpen').onclick=openAprilTags;
$('aprilImport').onclick=openAprilTags;
$('aprilLandmarkForm').onsubmit=event=>{
 event.preventDefault();
 const id=aprilNum('aprilId'),pattern_mm=aprilNum('aprilWidth');
 run(async()=>{
  await changeView('map');aprilDialog.close();
  if(!map2d.pickLandmark(point=>run(async()=>{
   await api('apriltags/landmark',{id,pattern_mm,...point},'PUT');
   await loadMap();aprilDialog.showModal();await refreshApril();
  },'Landmark saved.')))throw Error('Load a scaled house map first.');
 });
};
$('aprilTeach').onclick=()=>run(async()=>{
 if(!$('aprilLandmarkForm').reportValidity())return;
 const id=aprilNum('aprilId'),pattern_mm=aprilNum('aprilWidth');
 const settings=await api('apriltags');
 if(!settings.camera.focal_per_width||settings.camera.facing!==settings.facing)throw Error('Calibrate the active camera before teaching a tag.');
 await changeView('map');
 aprilDialog.close();
 const picked=map2d.pickLandmark(({x_m,z_m,face_deg})=>run(async()=>{
  try{
   await api('apriltags/teach',{id,pattern_mm,x_m,z_m,heading_deg:face_deg});
   await loadMap();
   notice('Tag location saved.');
  }finally{
   aprilDialog.showModal();
   await refreshApril();
  }
 }),{
  centerHint:'Keep Rho still with the tag in view. Tap Rho’s actual center on the map.',
  directionHint:'Now tap a point straight ahead of Rho to set its actual heading.'
 });
 if(!picked){aprilDialog.showModal();throw Error('Load a scaled house map first.');}
});
$('aprilCalibrationForm').onsubmit=event=>{
 event.preventDefault();
 run(async()=>{await api('apriltags/calibrate',{id:aprilNum('aprilId'),distance_mm:aprilNum('aprilDistance'),pattern_mm:aprilNum('aprilWidth')});await refreshApril();},'Camera calibrated.');
};
$('aprilCameraForm').onsubmit=event=>{
 event.preventDefault();
 run(async()=>{await api('apriltags/camera',{yaw_deg:aprilNum('aprilYaw'),forward_mm:aprilNum('aprilForward'),right_mm:aprilNum('aprilRight'),auto:$('aprilAuto').checked},'PUT');await refreshApril();},'Camera mount saved.');
};
$('aprilApply').onclick=()=>run(async()=>{map2d.setPosition(await api('apriltags/localize',{}));await refreshApril();},'Position corrected from AprilTag.');
window.addEventListener('keydown',event=>{if(event.key==='Escape')map2d.cancelLandmark();});
setInterval(()=>{if(aprilDialog.open)refreshApril();},500);

$('aprilSurveyFile').onchange=()=>run(async()=>{
 const input=$('aprilSurveyFile'),file=input.files[0];
 input.value='';
 if(!file)return;
 $('aprilSurveyReview').hidden=true;
 if(file.size>2500000)throw Error('Choose a tag coordinate JSON export from Rho Scan.');
 const data=JSON.parse(await file.text());
 const preview=await api('apriltags/survey-preview',{
  version:data.version,coordinate_frame:data.coordinate_frame,reference_sha256:data.reference_sha256,tags:data.tags
 });
 const canvas=$('aprilSurveyPhoto');
 canvas.hidden=true;
 const jpeg=data.photo?.jpeg;
 if(typeof jpeg==='string'&&jpeg.length<1800000&&/^[A-Za-z0-9+/]+=*$/.test(jpeg)){
  const bytes=Uint8Array.from(atob(jpeg),c=>c.charCodeAt(0));
  const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));
  try{
   canvas.width=bitmap.width;canvas.height=bitmap.height;
   const ctx=canvas.getContext('2d');
   ctx.drawImage(bitmap,0,0);
   ctx.strokeStyle='#7df7ae';ctx.fillStyle='#7df7ae';ctx.lineWidth=3;ctx.font='bold 20px system-ui';
   for(const t of preview.tags){
    ctx.beginPath();t.corners.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.closePath();ctx.stroke();
    ctx.fillText('ID '+t.id,t.corners[3][0],t.corners[3][1]-6);
   }
   canvas.hidden=false;
  }finally{bitmap.close();}
 }
 $('aprilSurveySummary').textContent='Review the photo and map coordinates, then save the tags you want.';
 $('aprilSurveyTags').replaceChildren();
 for(const tag of preview.tags){
  const button=document.createElement('button');
  button.className='button small';
  button.textContent=`Save ID ${tag.id} · ${tag.x_m.toFixed(2)}, ${tag.z_m.toFixed(2)} m · ${Math.round(tag.face_deg)}°`;
  button.onclick=()=>run(async()=>{
   const existing=(await api('house-map')).floorplan;
   if(existing?.id!==preview.floorplan_id)throw Error('The floor plan changed. Review the survey again.');
   if(existing.april_landmarks?.some(t=>t.id===tag.id)&&!window.confirm(`Replace the saved position of tag ${tag.id}?`))return;
   const {id,x_m,z_m,face_deg,pattern_mm}=tag;
   await api('apriltags/landmark',{id,x_m,z_m,face_deg,pattern_mm},'PUT');
   button.disabled=true;button.textContent=`Saved ID ${id}`;await loadMap();await refreshApril();
  });
  $('aprilSurveyTags').append(button);
 }
 $('aprilSurveyReview').hidden=false;
});

if(new URLSearchParams(location.search).get('import')==='apriltag')openAprilTags();
