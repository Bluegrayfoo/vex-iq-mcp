import {test} from 'node:test';import assert from 'node:assert/strict';
import {MapPosition,centerFromCorner} from '../map-position.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
function fixture(){let now=0;const bridge={runtimeGeneration:1,config:['motor','motor'],drive:{left:[{port:1,reversed:false}],right:[{port:2,reversed:true}]},latest:{heading_deg:30,manual_motion_count:0}};return {bridge,tracker:new MapPosition(bridge,{clock:()=>now}),time:t=>{now=t;}};}
test('front-left tap maps to center using 180 by 178 mm footprint at multiple headings',()=>{
 let p=centerFromCorner({corner_x_m:1,corner_z_m:2,heading_deg:270,length_mm:180,width_mm:178});near(p.x_m,1.089);near(p.z_m,2.09);
 p=centerFromCorner({corner_x_m:1,corner_z_m:2,heading_deg:0,length_mm:180,width_mm:178});near(p.x_m,.91);near(p.z_m,2.089);
 p=centerFromCorner({corner_x_m:1,corner_z_m:2,heading_deg:90,length_mm:180,width_mm:178});near(p.x_m,.911);near(p.z_m,1.91);
});
test('command log advances through timed straight movement with reversal and no encoder data',()=>{
 const {tracker:t,time}=fixture();const start=t.place({corner_x_m:0,corner_z_m:0,heading_deg:0});
 t.event({action:'movement_accepted',command:{action:'motors',motors:[{port:1,speed:50},{port:2,speed:-50}],duration_ms:1000}});time(500);near(t.state().x_m,start.x_m+.125);time(1500);near(t.state().x_m,start.x_m+.25);time(100000);near(t.state().x_m,start.x_m+.25);
});
test('inertial heading guides translation, in-place turns do not translate, disarm stops integration',()=>{
 const {tracker:t,bridge,time}=fixture();const start=t.place({corner_x_m:0,corner_z_m:0,heading_deg:0});
 t.event({action:'movement_accepted',command:{action:'motors',motors:[{port:1,speed:50},{port:2,speed:50}],duration_ms:1000}});time(500);near(t.state().x_m,start.x_m);
 bridge.latest={heading_deg:120,manual_motion_count:0};t.state();t.event({action:'movement_accepted',command:{action:'motors',motors:[{port:1,speed:50},{port:2,speed:-50}],duration_ms:null}});time(1000);near(t.state().z_m,start.z_m+.125);t.event({action:'disarm',reason:'Emergency stop requested'});time(2000);near(t.state().z_m,start.z_m+.125);
});
test('accelerometer handling invalidates estimate and runtime changes require re-placement',()=>{
 const {tracker:t,bridge,time}=fixture();t.place({corner_x_m:0,corner_z_m:0,heading_deg:270});bridge.latest={heading_deg:30,manual_motion_count:1};time(100);assert.equal(t.state().status,'needs_tap');assert.match(t.state().reason,/by hand/);t.place({corner_x_m:1,corner_z_m:1,heading_deg:270});bridge.runtimeGeneration++;assert.equal(t.state().status,'needs_tap');
});
test('offline placement persists but never invents a motor-driven direction',()=>{
 const {tracker:t,bridge,time}=fixture();bridge.latest=null;const initial=t.place({corner_x_m:0,corner_z_m:0,heading_deg:270});assert.equal(initial.status,'placed');t.event({action:'movement_accepted',command:{action:'motor',port:1,speed:50,duration_ms:1000}});time(1000);assert.equal(t.state().status,'uncertain');near(t.state().x_m,initial.x_m);t.clear();assert.equal(t.state(),null);
});
