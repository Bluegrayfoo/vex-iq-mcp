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
test('handling, reconnects and disarming preserve the estimate; only a brain timer reset needs initial placement',()=>{
 const {tracker:t,bridge,time}=fixture();bridge.latest.brain_time_ms=100000;t.place({corner_x_m:0,corner_z_m:0,heading_deg:270});bridge.latest={heading_deg:30,manual_motion_count:1,brain_time_ms:101000};time(1000);assert.equal(t.state().status,'estimated');bridge.runtimeGeneration++;bridge.latest.brain_time_ms=102000;time(2000);assert.equal(t.state().status,'estimated');t.event({action:'disarm',reason:'Browser bridge disconnected'});assert.equal(t.state().status,'estimated');bridge.latest={heading_deg:0,manual_motion_count:0,brain_time_ms:500};time(3000);assert.equal(t.state().status,'needs_initial_placement');t.place({corner_x_m:1,corner_z_m:1,heading_deg:270});assert.equal(t.state().status,'estimated');
});
test('manual displacement is rotated into map coordinates and survives a server checkpoint',()=>{
 const {tracker:t,bridge,time}=fixture();bridge.latest={heading_deg:30,manual_motion_count:0,manual_position_m:[0,0],manual_frame_heading_deg:30,manual_frame_start_ms:5};const start=t.place({corner_x_m:0,corner_z_m:0,heading_deg:90});bridge.latest={...bridge.latest,manual_position_m:[1,0],manual_motion_count:1};time(1000);near(t.state().z_m,start.z_m+1);near(t.state().x_m,start.x_m);const saved={...t.state(),tracking_state:t.checkpoint()};const restored=new MapPosition(bridge,{clock:()=>2000});restored.restore(saved);bridge.latest={...bridge.latest,manual_position_m:[2,0]};near(restored.state().z_m,start.z_m+2);assert.equal(restored.state().status,'estimated');
});
test('offline initial placement uses the chosen direction, without encoders or forced re-placement',()=>{
 const {tracker:t,bridge,time}=fixture();bridge.latest=null;const initial=t.place({corner_x_m:0,corner_z_m:0,heading_deg:270});assert.equal(initial.status,'estimated');t.event({action:'movement_accepted',command:{action:'motors',motors:[{port:1,speed:50},{port:2,speed:-50}],duration_ms:1000}});time(1000);near(t.state().z_m,initial.z_m-.25);t.clear();assert.equal(t.state(),null);
});

test('confirmed power-cycle requirement survives a server restart until the next initial placement',()=>{const {tracker:t,bridge,time}=fixture();bridge.latest.brain_time_ms=90000;t.place({corner_x_m:0,corner_z_m:0,heading_deg:0});bridge.latest={...bridge.latest,brain_time_ms:100};time(100);const saved={...t.state(),tracking_state:t.checkpoint()};const restored=new MapPosition(bridge,{clock:()=>200});restored.restore(saved);assert.equal(restored.state().status,'needs_initial_placement');restored.place({corner_x_m:0,corner_z_m:0,heading_deg:0});assert.equal(restored.state().status,'estimated');});

test('fresh IMU reconciles travelled distance along a turning arc instead of the previous heading',()=>{
 const {tracker:t,bridge,time}=fixture();bridge.latest.received_at=new Date(0).toISOString();const start=t.set({x_m:0,z_m:0,heading_deg:0});
 t.event({action:'movement_accepted',command:{action:'motors',motors:[{port:1,speed:50},{port:2,speed:-50}],duration_ms:1000}});time(500);near(t.state().x_m,.125);
 time(1000);bridge.latest={heading_deg:120,received_at:new Date(1000).toISOString()};const end=t.state();near(end.x_m,.25/(Math.PI/2));near(end.z_m,.25/(Math.PI/2));assert.equal(end.heading_deg,90);near(start.x_m,0);
});
test('heading wrap takes the short arc and old sensor snapshots cannot overwrite a newer movement ACK',()=>{
 const {tracker:t,bridge,time}=fixture();bridge.latest={heading_deg:359,received_at:new Date(0).toISOString()};t.set({x_m:0,z_m:0,heading_deg:0});t.event({action:'movement_accepted',command:{action:'motors',motors:[{port:1,speed:50},{port:2,speed:-50}],duration_ms:1000}});
 time(1000);t.event({action:'movement_accepted',command:{action:'motor',port:1,speed:0},result:{heading_deg:1}});let p=t.state();near(p.heading_deg,2);near(p.x_m,.25*Math.sin(Math.PI/90)/(Math.PI/90));near(p.z_m,.25*(1-Math.cos(Math.PI/90))/(Math.PI/90));
 p=t.set({x_m:2,z_m:3,heading_deg:90});near(p.heading_deg,90);near(p.x_m,2);near(p.z_m,3);
});
test('set_position corrects center and optional heading while preserving active motion and dimensions',()=>{
 const {tracker:t,time}=fixture();t.place({corner_x_m:0,corner_z_m:0,heading_deg:270,length_mm:180,width_mm:178});t.event({action:'movement_accepted',command:{action:'motors',motors:[{port:1,speed:50},{port:2,speed:-50}],duration_ms:1000}});
 time(500);let p=t.set({x_m:1,z_m:2});near(p.x_m,1);near(p.z_m,2);near(p.heading_deg,270);assert.equal(p.width_mm,178);time(1000);p=t.state();near(p.z_m,1.875);assert.throws(()=>t.set({x_m:NaN,z_m:0}));
});
