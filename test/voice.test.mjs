import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chooseVoice,availableVoices,defaultSpeech} from '../public/phone/voice.js';
const voices=[{name:'Samantha',lang:'en-US',default:true},{name:'Karen',lang:'en-AU',default:false},{name:'Ava (Enhanced)',lang:'en-US',default:false},{name:'Amelie',lang:'fr-FR',default:false}];
test('rho chooses a named English alternative rather than the default',()=>{assert.equal(chooseVoice(voices).name,'Ava (Enhanced)');assert.equal(chooseVoice(voices.slice(0,2)).name,'Karen');assert.equal(defaultSpeech.rate,1.07);assert.equal(defaultSpeech.pitch,1.12);});
test('specific requested voice and saved phone preference override automatic choice',()=>{assert.equal(chooseVoice(voices,{saved:'Karen'}).name,'Karen');assert.equal(chooseVoice(voices,{requested:'Samantha',saved:'Karen'}).name,'Samantha');assert.throws(()=>chooseVoice(voices,{requested:'Not installed'}),/unavailable/);});
test('automatic voice gracefully handles limited installed voices',()=>{assert.equal(chooseVoice([voices[0]]),voices[0]);assert.equal(chooseVoice([]),null);assert.equal(chooseVoice(voices,{saved:'Removed voice'}).name,'Ava (Enhanced)');});
test('voice selection waits for a delayed Safari voice list',async()=>{let list=[],listener;const synth={getVoices:()=>list,addEventListener:(_e,fn)=>{listener=fn;},removeEventListener:()=>{}};const pending=availableVoices(synth);list=voices;listener();assert.deepEqual(await pending,voices);});
