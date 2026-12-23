import {test} from 'node:test';import assert from 'node:assert/strict';
import {createMap2D} from '../public/dash/map2d.js';
test('floor plan fits as an image and does not place metric robot markers on an unregistered reference',t=>{
 const prior={Image:globalThis.Image,ResizeObserver:globalThis.ResizeObserver,devicePixelRatio:globalThis.devicePixelRatio};t.after(()=>Object.assign(globalThis,prior));
 let draws=[],arcs=0,hints=[];const ctx=new Proxy({drawImage(...args){draws.push(args)},arc(){arcs++}},{get(target,key){return key in target?target[key]:(()=>{})},set(target,key,value){target[key]=value;return true}});
 globalThis.Image=class {complete=true;naturalWidth=802;set src(value){this.url=value;this.onload?.()}};globalThis.ResizeObserver=class {observe(){}};globalThis.devicePixelRatio=1;
 const canvas={clientWidth:800,clientHeight:600,getContext:()=>ctx,getBoundingClientRect:()=>({width:800,height:600,left:0,top:0}),addEventListener(){},setPointerCapture(){}};
 const renderer=createMap2D(canvas,{onSelect(){},onMove(){},onLine(){throw Error('Reference pixels must not become metric walls')},onHint:s=>hints.push(s)});
 renderer.setMap({items:[],floorplan:{id:'reference',width_px:802,height_px:1284,image_url:'/api/reference.png',scale_source:'lidar_scan'}});assert.ok(draws.length);assert.deepEqual(draws.at(-1).slice(1),[-401,-642,802,1284]);renderer.setRobot({x_mm:1000,y_mm:2000,heading_deg:0},{x_mm:0,y_mm:0});assert.equal(arcs,0);renderer.drawWall();assert.match(hints.at(-1),/visual reference/);
 renderer.setMap({items:[]});renderer.setRobot({x_mm:0,y_mm:0,heading_deg:0},{x_mm:0,y_mm:0});assert.ok(arcs>0);
});

test('placement uses a front-left corner and a second direction tap without moving the robot',t=>{
 const prior={Image:globalThis.Image,ResizeObserver:globalThis.ResizeObserver,devicePixelRatio:globalThis.devicePixelRatio};t.after(()=>Object.assign(globalThis,prior));
 const texts=[],placed=[];const ctx=new Proxy({measureText:()=>({width:100}),fillText(text){texts.push(text)}},{get:(o,k)=>k in o?o[k]:(()=>{}),set:(o,k,v)=>(o[k]=v,true)});
 globalThis.Image=class{complete=true;naturalWidth=1000;set src(v){this.onload?.()}};globalThis.ResizeObserver=class{observe(){}};globalThis.devicePixelRatio=1;
 const canvas={clientWidth:800,clientHeight:600,getContext:()=>ctx,getBoundingClientRect:()=>({width:800,height:600,left:0,top:0}),addEventListener(){},setPointerCapture(){}};
 const map=createMap2D(canvas,{onSelect(){},onMove(){throw Error('Placement cannot move a map object')},onLine(){throw Error('Placement cannot draw walls')},onHint(){},onLocate:p=>placed.push(p)});
 map.setMap({items:[],floorplan:{id:'f',width_px:1000,height_px:1000,meters_per_pixel:.01,metric_origin_px:{x:500,y:500},image_url:'/plan.png'}});
 assert.equal(map.locate(),true);canvas.onpointerdown({button:0,clientX:457.6,clientY:415.2});assert.equal(placed.length,0);assert.ok(texts.includes('You are here'));canvas.onpointerdown({button:0,clientX:457.6,clientY:357.6});assert.equal(placed.length,1);assert.ok(Math.abs(placed[0].corner_x_m-1)<1e-8);assert.ok(Math.abs(placed[0].corner_z_m-2)<1e-8);assert.equal(placed[0].width_mm,178);assert.ok(Math.abs(placed[0].heading_deg+90)<1e-8);
});

test('the location pin and its label both start optional repositioning when tapped',t=>{
 const prior={Image:globalThis.Image,ResizeObserver:globalThis.ResizeObserver,devicePixelRatio:globalThis.devicePixelRatio};t.after(()=>Object.assign(globalThis,prior));const hints=[],active=[],texts=[];
 const ctx=new Proxy({measureText:()=>({width:100}),fillText(s){texts.push(s)}},{get:(o,k)=>k in o?o[k]:(()=>{}),set:(o,k,v)=>(o[k]=v,true)});globalThis.Image=class{complete=true;naturalWidth=1000;set src(v){this.onload?.()}};globalThis.ResizeObserver=class{observe(){}};globalThis.devicePixelRatio=1;
 const canvas={clientWidth:800,clientHeight:600,getContext:()=>ctx,getBoundingClientRect:()=>({width:800,height:600,left:0,top:0}),addEventListener(){},setPointerCapture(){}};const map=createMap2D(canvas,{onSelect(){},onMove(){},onLine(){},onHint:s=>hints.push(s),onPlacementChange:s=>active.push(s)});map.setMap({items:[],floorplan:{id:'f',width_px:1000,height_px:1000,meters_per_pixel:.01,metric_origin_px:{x:500,y:500},image_url:'/p.png'}});map.setPosition({x_m:0,z_m:0,heading_deg:270,length_mm:180,width_mm:178,status:'needs_tap'});assert.ok(texts.includes('You are here'));assert.equal(texts.includes('Tap to update location'),false);
 for(const y of [300,275]){canvas.onpointerdown({button:0,clientX:400,clientY:y});canvas.onpointerup();assert.equal(active.at(-1),true);assert.match(hints.at(-1),/front-left/);map.cancelLocate();}
});
