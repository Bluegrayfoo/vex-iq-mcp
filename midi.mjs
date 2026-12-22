import {parseMidi} from 'midi-file';
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
export const MAX_MIDI_BYTES=512*1024;
export function midiBytes(base64){
 if(typeof base64!=='string'||!base64.length||base64.length>Math.ceil(MAX_MIDI_BYTES/3)*4||base64.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(base64))throw Error('Provide a base64 MIDI file, up to 512 KiB.');
 const bytes=Buffer.from(base64,'base64');if(bytes.toString('base64')!==base64)throw Error('Invalid base64 MIDI data.');if(bytes.length>MAX_MIDI_BYTES)throw Error('MIDI file is too large.');return bytes;
}
export function decodeMidi(bytes,{track,channel,speed=1,transpose=0,include_percussion=false}={}){
 if(!Buffer.isBuffer(bytes)||bytes.length<14||bytes.length>MAX_MIDI_BYTES||bytes.toString('ascii',0,4)!=='MThd')throw Error('Not a Standard MIDI (.mid/.midi) file.');
 const headerLength=bytes.readUInt32BE(4),tracks=bytes.readUInt16BE(10);if(headerLength<6||headerLength>1024||tracks<1||tracks>128)throw Error('Invalid MIDI header.');
 let offset=8+headerLength;
 for(let i=0;i<tracks;i++){if(offset+8>bytes.length||bytes.toString('ascii',offset,offset+4)!=='MTrk')throw Error('Missing or truncated MIDI track.');const length=bytes.readUInt32BE(offset+4);offset+=8+length;if(offset>bytes.length)throw Error('Truncated MIDI track.');}
 if(offset!==bytes.length)throw Error('Unexpected data after MIDI tracks.');
 let data;try{data=parseMidi(bytes);}catch{throw Error('Could not parse MIDI events.');}
 if(data.header.format===2&&track===undefined)throw Error('MIDI format 2 contains independent songs; select a track index.');
 if(![0,1,2].includes(data.header.format)||data.tracks.length!==tracks)throw Error('Unsupported MIDI format.');
 if(track!==undefined&&(!Number.isInteger(track)||track<0||track>=tracks))throw Error('Selected MIDI track does not exist.');
 if(!Number.isFinite(speed)||speed<.25||speed>4||!Number.isInteger(transpose)||transpose< -48||transpose>48)throw Error('Invalid MIDI speed or transpose.');
 const merged=[],trackInfo=[];let eventCount=0;
 data.tracks.forEach((events,index)=>{let tick=0,name='Track '+index;for(let order=0;order<events.length;order++){const e=events[order];if(!Number.isSafeInteger(e.deltaTime)||e.deltaTime<0)throw Error('Invalid MIDI event time.');tick+=e.deltaTime;if(!Number.isSafeInteger(tick))throw Error('Invalid MIDI timeline.');if(e.type==='trackName')name=String(e.text).slice(0,128);if(++eventCount>100000)throw Error('MIDI contains too many events.');if(data.header.format!==2||index===track)merged.push({...e,tick,track:index,order});}trackInfo.push({index,name});});
 merged.sort((a,b)=>a.tick-b.tick||a.track-b.track||a.order-b.order);
 const division=data.header.ticksPerBeat,smpte=data.header.framesPerSecond;
 if(division!==undefined&&(!Number.isInteger(division)||division<1))throw Error('Invalid MIDI tick division.');
 if(division===undefined&&(![24,25,29,30].includes(smpte)||!data.header.ticksPerFrame))throw Error('Invalid MIDI SMPTE division.');
 let tempo=500000,lastTick=0,time=0,skippedDrums=0,hanging=0,pitchBends=0;
 const active=new Map(),sustain=new Map(),held=new Map(),notes=[];
 const finish=(note,end)=>{const duration=Math.max(1,end-note.start_ms);notes.push({...note,duration_ms:duration});if(notes.length>20000)throw Error('MIDI contains more than 20,000 playable notes.');};
 for(const e of merged){
  time+=(e.tick-lastTick)*(division!==undefined?tempo/division/1000:1000/((smpte===29?30000/1001:smpte)*data.header.ticksPerFrame))/speed;lastTick=e.tick;
  if(!Number.isFinite(time)||time>3600000)throw Error('MIDI playback must fit within one hour.');
  if(e.type==='setTempo'){if(!Number.isInteger(e.microsecondsPerBeat)||e.microsecondsPerBeat<=0)throw Error('Invalid MIDI tempo.');tempo=e.microsecondsPerBeat;continue;}
  if((track!==undefined&&e.track!==track)||(channel!==undefined&&e.channel!==channel-1))continue;
  if(e.channel===9&&!include_percussion){if(e.type==='noteOn'&&e.velocity>0)skippedDrums++;continue;}
  const key=e.track+':'+e.channel+':'+e.noteNumber;
  if(e.type==='noteOn'&&e.velocity>0){const midi=e.noteNumber+transpose;if(!Number.isInteger(midi)||midi<0||midi>127||e.velocity>127)throw Error('Transposed MIDI note is outside 0–127.');const list=active.get(key)||[];list.push({midi,start_ms:time,velocity:e.velocity/127,channel:e.channel+1,track:e.track});active.set(key,list);}
  else if(e.type==='noteOff'||(e.type==='noteOn'&&e.velocity===0)){const list=active.get(key),note=list?.shift();if(!note)continue;if(!list.length)active.delete(key);if(sustain.get(e.channel)){const deferred=held.get(e.channel)||[];deferred.push(note);held.set(e.channel,deferred);}else finish(note,time);}
  else if(e.type==='controller'&&e.controllerType===64){sustain.set(e.channel,e.value>=64);if(e.value<64){for(const note of held.get(e.channel)||[])finish(note,time);held.delete(e.channel);}}
  else if(e.type==='controller'&&(e.controllerType===120||e.controllerType===123)){for(const [k,list] of active)if(list[0]?.channel===e.channel+1){for(const note of list)finish(note,time);active.delete(k);}for(const note of held.get(e.channel)||[])finish(note,time);held.delete(e.channel);}
  else if(e.type==='pitchBend'&&e.value!==0)pitchBends++;
 }
 for(const list of active.values())for(const note of list){finish(note,Math.max(time,note.start_ms+1));hanging++;}
 for(const list of held.values())for(const note of list)finish(note,Math.max(time,note.start_ms+1));
 notes.sort((a,b)=>a.start_ms-b.start_ms||a.midi-b.midi);
 if(!notes.length)throw Error('No playable notes found. Select another track/channel, or include percussion as pitched notes.');
 const edges=notes.flatMap(n=>[[n.start_ms,1],[n.start_ms+n.duration_ms,-1]]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);let voices=0,polyphony=0;for(const [,delta] of edges)polyphony=Math.max(polyphony,voices+=delta);if(polyphony>64)throw Error('MIDI exceeds 64 simultaneous notes. Select a track or channel.');
 const duration=Math.max(time,...notes.map(n=>n.start_ms+n.duration_ms));
 return {events:notes,duration_ms:duration,note_count:notes.length,polyphony,tracks:trackInfo,warnings:['Rendered with synthesizer tones; original MIDI instrument patches are not reproduced.',...(skippedDrums?[skippedDrums+' percussion notes skipped.']:[]),...(hanging?[hanging+' notes closed at end of file.']:[]),...(pitchBends?['Pitch bend events are not rendered.']:[])]};
}
export class MidiLibrary {
 constructor(directory){this.directory=directory;fs.mkdirSync(directory,{recursive:true,mode:0o700});}
 add({filename,midi_base64}){const bytes=midiBytes(midi_base64);let info;const independent=bytes.length>=14&&bytes.readUInt16BE(8)===2;try{info=decodeMidi(bytes,{include_percussion:true,track:independent?0:undefined});}catch(error){if(!independent||!error.message.startsWith('No playable notes'))throw error;const track=parseMidi(bytes).tracks.findIndex(events=>events.some(e=>e.type==='noteOn'&&e.velocity>0));info=decodeMidi(bytes,{include_percussion:true,track});}const id=randomBytes(12).toString('hex');const item={file_id:id,filename:path.basename(String(filename||'song.mid')).slice(0,128),bytes:bytes.length,note_count:info.note_count,duration_ms:Math.round(info.duration_ms),tracks:info.tracks};fs.writeFileSync(path.join(this.directory,id+'.mid'),bytes,{mode:0o600});fs.writeFileSync(path.join(this.directory,id+'.json'),JSON.stringify(item),{mode:0o600});return item;}
 list(){return fs.readdirSync(this.directory).filter(f=>/^[a-f0-9]{24}\.json$/.test(f)).flatMap(f=>{try{return [JSON.parse(fs.readFileSync(path.join(this.directory,f),'utf8'))];}catch{return [];}});}
 read(id){if(!/^[a-f0-9]{24}$/.test(id))throw Error('Invalid MIDI file ID. Upload a MIDI in the local controls first.');const file=path.join(this.directory,id+'.mid');if(!fs.existsSync(file))throw Error('MIDI file not found.');return fs.readFileSync(file);}
}
