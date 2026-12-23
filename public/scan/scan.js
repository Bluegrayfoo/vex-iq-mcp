import {createHouseScene} from '/scene3d.js';
const $=id=>document.getElementById(id);let objectURL,walking=false,loaded=false;
const scene=createHouseScene($('scene'),{onSelect:()=>{},onTransform:()=>{},onStatus:text=>{$('status').textContent=text;if(text.startsWith('Drag')&&!loaded){loaded=true;scene.fit();}}});
$('model').onchange=()=>{const file=$('model').files[0];if(!file)return;if(objectURL)URL.revokeObjectURL(objectURL);objectURL=URL.createObjectURL(file);loaded=false;scene.setMap({items:[{id:crypto.randomUUID(),type:'model',model_url:objectURL,transform:{x_mm:0,y_mm:0,z_mm:0,scale:1,rotation_deg:0}}]});$('download').hidden=false;$('download').href=objectURL;$('download').download=file.name;};
$('fit').onclick=()=>scene.fit();$('walk').onclick=()=>{walking=!walking;scene.walk(walking);$('walk').textContent=walking?'Orbit':'Walk';};
