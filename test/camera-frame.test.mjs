import {test} from 'node:test';
import assert from 'node:assert/strict';
import {waitForCameraFrame} from '../public/phone/camera-frame.js';
function video(){return {readyState:2,videoWidth:640,videoHeight:480,currentTime:1,paused:false};}
test('Safari capture uses a fresh decoded frame when compositor callbacks do not arrive',async()=>{const v=video(),timers=[];let cancelled=false;v.requestVideoFrameCallback=()=>7;v.cancelVideoFrameCallback=id=>{cancelled=id===7;};const pending=waitForCameraFrame(v,{previousTime:.5,schedule:fn=>{timers.push(fn);return 1;},cancel:()=>{}});timers[0]();assert.equal(await pending,1);assert.equal(cancelled,true);});
test('camera fallback refuses a frozen or paused frame',async()=>{for(const paused of [false,true]){const v={...video(),paused},timers=[];const pending=waitForCameraFrame(v,{previousTime:1,schedule:fn=>{timers.push(fn);return 1;},cancel:()=>{}});const rejected=assert.rejects(pending,/paused|No new camera frame/);timers[0]();await rejected;}});
test('normal video callback immediately completes capture and cancels fallback',async()=>{const v=video();let frame,cancelled=false;v.requestVideoFrameCallback=fn=>{frame=fn;return 4;};v.cancelVideoFrameCallback=()=>{};const pending=waitForCameraFrame(v,{schedule:()=>8,cancel:id=>{cancelled=id===8;}});frame(0,{mediaTime:1.2});assert.equal(await pending,1.2);assert.equal(cancelled,true);});
