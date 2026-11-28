import {test} from 'node:test';
import assert from 'node:assert/strict';
import {poseFor,alignPose,mixPose,POINTS} from '../public/phone/face-shapes.js';
import {expressionNames} from '../companion-tools.mjs';
test('all expressions share finite compatible contours for real shape morphing',()=>{for(const expression of expressionNames){const p=poseFor({expression});for(const part of Object.values(p.parts)){assert.equal(part.points.length,POINTS);assert.ok(part.points.every(v=>v.every(Number.isFinite)));}}});
test('expression transitions interpolate geometry and color continuously',()=>{const from=poseFor({expression:'neutral'}),to=alignPose(from,poseFor({expression:'love'})),middle=mixPose(from,to,.5);assert.notDeepEqual(middle.parts.leftEye.points,from.parts.leftEye.points);assert.notDeepEqual(middle.parts.leftEye.points,to.parts.leftEye.points);assert.notEqual(middle.color,from.color);assert.notEqual(middle.color,to.color);assert.deepEqual(mixPose(from,to,0).parts,from.parts);assert.deepEqual(mixPose(from,to,1).parts,to.parts);});
test('interrupting a transition starts from the currently displayed shape without a jump',()=>{const a=poseFor(),b=alignPose(a,poseFor({expression:'scared'})),mid=mixPose(a,b,.43),c=alignPose(mid,poseFor({expression:'excited',look:{x:.8,y:-.5}}));assert.deepEqual(mixPose(mid,c,0).parts,mid.parts);assert.ok(mixPose(mid,c,.4).parts.mouth.points.every(p=>p.every(Number.isFinite)));});

test('renderer keeps its SVG nodes and retargets an in-flight transition continuously',async()=>{
 const {createFaceAnimator}=await import('../public/phone/face-animator.js');
 class Node{constructor(){this.attributes={};this.children=[];this.style={};}setAttribute(k,v){this.attributes[k]=v;}append(n){this.children.push(n);}replaceChildren(){this.children=[];}}
 const saved=globalThis.document;globalThis.document={createElementNS:()=>new Node()};
 try{let time=0;const frames=[],svg=new Node(),group=new Node(),animator=createFaceAnimator(svg,group,{now:()=>time,requestFrame:fn=>frames.push(fn),reducedMotion:()=>false});const nodes=[...group.children];animator.set({expression:'love'},1000);time=450;frames.shift()(time);const before=animator.snapshot();animator.set({expression:'scared'},1000);assert.deepEqual(animator.snapshot().parts,before.parts);time=1450;frames.shift()(time);assert.deepEqual(group.children,nodes);assert.equal(animator.snapshot().color,'#c5a2ff');assert.ok(group.children[0].attributes.d.startsWith('M'));}finally{globalThis.document=saved;}
});
