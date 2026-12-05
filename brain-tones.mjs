import {setTimeout as sleep} from 'node:timers/promises';
const names=['C','D','E','F','G','A','B'],semitones=[0,2,4,5,7,9,11];
export function normalizedTones(args){return args.tones.map(t=>{
 if(t.note!==undefined)return {...t,frequency_hz:t.note==='rest'?0:440*2**(((t.octave??4)*12+12+semitones[names.indexOf(t.note)]-69)/12)};
 return t;
});}
export function brainTonePlan(args){
 if(args.volume!==undefined||args.waveform!==undefined||args.tones.some(t=>t.volume!==undefined))throw Error('The brain note API has no volume or waveform controls. Omit them for brain playback, or use target="phone".');
 if(args.tones.length>64)throw Error('Use up to 64 notes per brain sequence to fit the IQ Python VM. Use repeat for repeated tunes.');
 const bytes=[],tones=normalizedTones(args);let duration=0;
 for(const t of tones){let octave=t.octave??4,index=t.note==='rest'?-1:names.indexOf(t.note);
  if(t.note===undefined){if(t.frequency_hz===0)index=-1;else{let best=Infinity;for(const o of [3,4])for(let n=0;n<7;n++){const hz=440*2**((o*12+12+semitones[n]-69)/12),error=Math.abs(1200*Math.log2(t.frequency_hz/hz));if(error<best){best=error;octave=o;index=n;}}if(best>2)throw Error('Brain playback supports natural notes C–B in octaves 3 and 4. Use note/octave, or matching frequency_hz.');}}
  const ms=t.duration_ms,gap=t.gap_ms??0;duration+=ms+gap;bytes.push(index<0?0:octave,index<0?0:index,ms>>8,ms&255,gap>>8,gap&255);
 }
 if(duration*args.repeat>3600000)throw Error('A tone sequence must finish within one hour.');
 return {data:Buffer.from(bytes).toString('base64'),duration_ms:duration*args.repeat,count:tones.length};
}
export function brainToneCode(plan,repeat){return `import ubinascii as _rho_tb
_rho_tone_cancel = False
_rho_tone_data = _rho_tb.a2b_base64('${plan.data}')
def _rho_tone_pause(ms):
    end = brain.timer.time(MSEC) + ms
    while not _rho_tone_cancel and brain.timer.time(MSEC) < end:
        wait(min(20, max(1, end - brain.timer.time(MSEC))), MSEC)
try:
    for _rho_r in range(${repeat}):
        for _rho_i in range(0, len(_rho_tone_data), 6):
            if _rho_tone_cancel: break
            _rho_o = _rho_tone_data[_rho_i]
            _rho_n = _rho_tone_data[_rho_i + 1]
            _rho_d = _rho_tone_data[_rho_i + 2] * 256 + _rho_tone_data[_rho_i + 3]
            _rho_g = _rho_tone_data[_rho_i + 4] * 256 + _rho_tone_data[_rho_i + 5]
            while _rho_d > 0 and not _rho_tone_cancel:
                _rho_part = min(500, _rho_d)
                _rho_start = brain.timer.time(MSEC)
                if _rho_o: brain.play_note(_rho_o, _rho_n, _rho_part)
                _rho_tone_pause(max(0, _rho_part - (brain.timer.time(MSEC) - _rho_start)))
                brain.sound_off()
                _rho_d -= _rho_part
            if not _rho_tone_cancel: _rho_tone_pause(_rho_g)
        if _rho_tone_cancel: break
finally:
    brain.sound_off()
    _rho_tone_data = None
`;}
export class BrainTones {
 constructor(bridge){this.bridge=bridge;}
 async start(args,{sequenceId}={}){
  const plan=brainTonePlan(args),snapshot=await this.bridge.execute({action:'read'});
  if(snapshot.runtime!=='python')throw Error('Brain tone sequences require the resident Python bridge. Install or Resume Python in the local controls.');
  if(!snapshot.brain_tones?.supported)throw Error('Resume the updated Python bridge to enable brain tones and sound cancellation.');
  const result=this.bridge.python.start(brainToneCode(plan,args.repeat),{mode:'exec',sequenceId});
  return {target:'brain',started:true,sequence_id:result.job.id,duration_ms:plan.duration_ms,tone_count:plan.count,repeat:args.repeat,completion:'Use python_status for completion; stop_audio stops brain tones without disarming.'};
 }
 async run(args){const result=await this.start(args,{sequenceId:this.bridge.sequence.id}),signal=this.bridge.sequenceAbort.signal;
  while(true){signal.throwIfAborted();const job=this.bridge.python.job;if(job?.id!==result.sequence_id)throw Error('Brain tone job was replaced.');if(job.status==='completed')return {...result,completed:true};if(['failed','cancelled'].includes(job.status))throw Error(job.error||job.reason||'Brain tones stopped');await sleep(50,undefined,{signal});}
 }
 async stop(){if(this.bridge.runtime!=='python'||!this.bridge.ready)throw Error('No verified Python brain connection.');const r=await this.bridge.request('13 0 0 0');if(!r.ok)throw Error('Resume the updated Python bridge to stop brain tones without disarming.');return {stopped:true,target:'brain'};}
}
