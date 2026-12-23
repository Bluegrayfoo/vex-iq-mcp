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
