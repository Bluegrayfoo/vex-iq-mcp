import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {z} from 'zod';
import {brainTonePlan,brainToneCode,BrainTones} from '../brain-tones.mjs';
import {phoneSchemas,companionTools} from '../companion-tools.mjs';
const parse=a=>z.object(phoneSchemas.play_tone_sequence).parse(a);
test('tone tool now defaults to the brain and packs notes, rests, gaps and repeat compactly',()=>{const a=parse({tones:[{note:'C',octave:4,duration_ms:250,gap_ms:20},{note:'rest',duration_ms:50}],repeat:2});assert.equal(a.target,'brain');const p=brainTonePlan(a);assert.equal(p.duration_ms,640);assert.deepEqual([...Buffer.from(p.data,'base64')],[4,0,0,250,0,20,0,0,0,50,0,0]);});
test('unsupported brain pitches, volume and waveforms are rejected before execution',()=>{for(const input of [{tones:[{frequency_hz:440.8,duration_ms:100}]},{tones:[{note:'C',duration_ms:100}],volume:.5},{tones:[{note:'C',duration_ms:100}],waveform:'triangle'}])assert.throws(()=>brainTonePlan(parse(input)));assert.equal(brainTonePlan(parse({tones:[{frequency_hz:440,duration_ms:100}]})).count,1);});
test('brain tool routes through resident Python instead of the phone',async()=>{let started=false,phoneCalled=false;const tools=new Map();companionTools((n,_d,_s,fn)=>tools.set(n,fn),{command:async()=>{phoneCalled=true;}},{start:async a=>{started=a.target==='brain';return {started:true,target:'brain'};}});const r=await tools.get('play_tone_sequence')(parse({tones:[{note:'D',duration_ms:100}]}));assert.equal(r.target,'brain');assert.equal(started,true);assert.equal(phoneCalled,false);});
test('generated brain melody handles both blocking notes and nonblocking notes, and cancellation',()=>{const plan=brainTonePlan(parse({tones:[{note:'C',duration_ms:700,gap_ms:20},{note:'rest',duration_ms:50},{note:'G',duration_ms:100}]}));const source=brainToneCode(plan,1);const script=`import base64,json,sys,types
sys.modules['ubinascii']=types.SimpleNamespace(a2b_base64=base64.b64decode)
source=json.load(sys.stdin)
for blocking in [False,True]:
 clock=[0];calls=[]
 brain=types.SimpleNamespace(timer=types.SimpleNamespace(time=lambda _:clock[0]),sound_off=lambda:None)
 def play(o,n,ms):
  calls.append((o,n,ms,clock[0]))
  if blocking:clock[0]+=ms
 brain.play_note=play
 env={'brain':brain,'MSEC':0,'wait':lambda ms,_:clock.__setitem__(0,clock[0]+ms)}
 exec(source,env)
 assert [x[:3] for x in calls]==[(4,0,500),(4,0,200),(4,4,100)],calls
 assert clock[0]==870,clock
 clock[0]=0;calls.clear()
 def cancel(ms,_):
  clock[0]+=ms
  env['_rho_tone_cancel']=True
 env['wait']=cancel
 original=brain.play_note
 def cancel_play(o,n,ms):
  original(o,n,ms)
  if blocking:env['_rho_tone_cancel']=True
 brain.play_note=cancel_play
 exec(source,env)
 assert len(calls)==1,calls
print('brain notes run in order and cancel without touching motors')
`;assert.match(execFileSync('python3',['-c',script],{input:JSON.stringify(source),encoding:'utf8'}),/cancel without touching motors/);});
test('missing updated Python capability gives a clear setup error without submitting code',async()=>{let sent=false;const tones=new BrainTones({execute:async()=>({runtime:'python'}),python:{start:()=>{sent=true;}}});await assert.rejects(tones.start(parse({tones:[{note:'C',duration_ms:100}]})),/Resume/);assert.equal(sent,false);});
