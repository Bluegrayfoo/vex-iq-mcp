import {z} from 'zod';
import {decodeMidi,midiBytes} from './midi.mjs';
export const mediaSchemas={
 say_help:{},
 play_note:{note:z.string().regex(/^[A-Ga-g](?:#|b)?-?\d$/).optional().describe('Pitch name such as C4, F#4, Bb3.'),midi_note:z.number().int().min(0).max(127).optional(),frequency_hz:z.number().min(1).max(20000).optional(),duration_ms:z.number().int().min(1).max(60000).default(300),volume:z.number().min(0).max(1).default(.5),waveform:z.enum(['sine','triangle','square','sawtooth']).default('triangle')},
 display_text:{text:z.string().max(4000).describe('Empty text clears the message and restores the face.'),duration_ms:z.number().int().min(0).max(3600000).default(0),font_size:z.number().int().min(12).max(160).default(52),color:z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#ffffff'),background:z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#070d18'),mode:z.enum(['replace','overlay']).default('replace')},
 play_midi_file:{file_id:z.string().regex(/^[a-f0-9]{24}$/).optional(),midi_base64:z.string().min(1).max(699052).optional(),track:z.number().int().min(0).max(127).optional(),channel:z.number().int().min(1).max(16).optional(),speed:z.number().min(.25).max(4).default(1),transpose:z.number().int().min(-48).max(48).default(0),include_percussion:z.boolean().default(false),waveform:z.enum(['sine','triangle','square','sawtooth']).default('triangle'),volume:z.number().min(0).max(1).default(.5),repeat:z.number().int().min(1).max(100).default(1)}
};
export function phoneNote(args){
 const choices=[args.note,args.midi_note,args.frequency_hz].filter(v=>v!==undefined);if(choices.length!==1)throw Error('Specify exactly one of note, midi_note, or frequency_hz.');
 if(args.frequency_hz!==undefined)return args.frequency_hz;
 let midi=args.midi_note;
 if(args.note!==undefined){const m=/^([A-Ga-g])([#b]?)(-?\d)$/.exec(args.note);if(!m)throw Error('Invalid note name.');midi=(Number(m[3])+1)*12+{C:0,D:2,E:4,F:5,G:7,A:9,B:11}[m[1].toUpperCase()]+(m[2]==='#'?1:m[2]==='b'?-1:0);}
 if(!Number.isInteger(midi)||midi<0||midi>127)throw Error('Note must fit MIDI pitches 0–127.');return 440*2**((midi-69)/12);
}
export function createMediaActions(phone,library){return async function execute(action,args){
 if(action==='say_help')return phone.command('speak',{text:'Help help help help.'});
 if(action==='play_note')return phone.command('play_tone_sequence',{tones:[{frequency_hz:phoneNote(args),duration_ms:args.duration_ms,gap_ms:0}],volume:args.volume,waveform:args.waveform,repeat:1});
 if(action==='display_text')return phone.command(action,args);
 if(action!=='play_midi_file')throw Error('Unknown phone media action.');
 if(args.file_id&&args.midi_base64)throw Error('Choose file_id or midi_base64, not both.');
 if(!args.file_id&&!args.midi_base64)return {files:library.list(),message:'Upload a .mid/.midi file in the Mac controls, then provide its file_id; or provide midi_base64 directly.'};
 const bytes=args.file_id?library.read(args.file_id):midiBytes(args.midi_base64),song=decodeMidi(bytes,args);
 if(song.duration_ms*args.repeat>3600000)throw Error('Repeated MIDI must finish within one hour.');
 const result=await phone.command('play_midi_events',{events:song.events,duration_ms:song.duration_ms,volume:args.volume,waveform:args.waveform,repeat:args.repeat});
 return {...result,source_file_id:args.file_id||null,note_count:song.note_count,polyphony:song.polyphony,tracks:song.tracks,warnings:song.warnings};
 };}
export function registerMediaTools(add,execute){
 add('say_help','Say exactly "Help help help help." through the paired iPhone using its selected voice. No parameters. Requires Enable speaker on the phone. Returns speech queue acceptance.',mediaSchemas.say_help,a=>execute('say_help',a));
 add('play_note','Play one note through the paired iPhone speaker. Choose note name (C4, F#4, Bb3), midi_note (0–127), or frequency_hz, exactly one. Supports duration_ms, volume, waveform. Requires Enable speaker. Returns acceptance; stop_audio cancels it.',mediaSchemas.play_note,a=>execute('play_note',a));
 add('play_midi_file','Play a Standard MIDI file on the paired iPhone, preserving note timing, chords, tempo changes, velocities and sustain. Supply an uploaded file_id from the local controls or midi_base64. Omit both to list uploaded file IDs without playback. Supports track/channel selection, speed, transpose, repeats and waveform. Percussion is skipped unless include_percussion=true, then rendered as pitches. Synth tones approximate the notes; original instrument patches and pitch bend are not reproduced. Requires Enable speaker. Returns acceptance; stop_audio cancels playback.',mediaSchemas.play_midi_file,a=>execute('play_midi_file',a));
 add('display_text','Display plain text on the paired iPhone. mode replace temporarily replaces the face; overlay puts text over it. Supports color, background, font_size, and duration_ms (0 persists). Empty text restores the face. Does not speak or control the brain.',mediaSchemas.display_text,a=>execute('display_text',a));
}
