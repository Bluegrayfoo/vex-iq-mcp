// Schedule a short look-ahead on the audio clock rather than one timer per note.
export function createTonePlayer(context,{oscillators=new Set(),schedule=setTimeout,cancel=clearTimeout}={}){
 const jobs=new Map();let nextId=0;
 function stopJob(job){cancel(job.timer);for(const oscillator of job.nodes){try{oscillator.stop();}catch{}oscillators.delete(oscillator);}job.nodes.clear();jobs.delete(job.id);}
 function scheduleNote(job,frequency,start,end,volume,waveform){
  if(volume<=0)return;
  const oscillator=context.createOscillator(),gain=context.createGain(),attack=Math.min(.008,(end-start)/4),release=Math.min(.025,(end-start)/4);
  oscillator.type=waveform;oscillator.frequency.setValueAtTime(frequency,start);
  gain.gain.setValueAtTime(0,start);gain.gain.linearRampToValueAtTime(volume*.15,start+attack);gain.gain.setValueAtTime(volume*.15,end-release);gain.gain.linearRampToValueAtTime(0,end);
  oscillator.connect(gain);gain.connect(context.destination);oscillators.add(oscillator);job.nodes.add(oscillator);
  oscillator.onended=()=>{oscillators.delete(oscillator);job.nodes.delete(oscillator);oscillator.disconnect();gain.disconnect();};
  oscillator.start(start);oscillator.stop(end);
 }
 function play({tones,waveform='sine',volume=.5,repeat=1}){
  if(!tones?.length||!['sine','square','triangle','sawtooth'].includes(waveform)||!Number.isInteger(repeat)||repeat<1||!Number.isFinite(volume)||volume<0||volume>1)throw Error('Invalid tone sequence.');
  let onePass=0;
  for(const t of tones){if(!Number.isFinite(t.frequency_hz)||t.frequency_hz<0||t.frequency_hz>20000||!Number.isFinite(t.duration_ms)||t.duration_ms<=0||!Number.isFinite(t.gap_ms??0)||(t.gap_ms??0)<0||!Number.isFinite(t.volume??1)||(t.volume??1)<0||(t.volume??1)>1)throw Error('Invalid tone or rest.');onePass+=t.duration_ms+(t.gap_ms??0);}
  const duration=onePass*repeat;if(!Number.isFinite(duration)||duration>3600000)throw Error('A tone sequence must finish within one hour.');
  const job={id:'tones-'+(++nextId),cursor:0,total:tones.length*repeat,next:context.currentTime+.03,nodes:new Set(),timer:null};jobs.set(job.id,job);
  function pump(){
   if(!jobs.has(job.id))return;
   const now=context.currentTime;
   // If a browser pauses its timers, resume in order instead of overlapping missed notes.
   if(job.cursor<job.total&&job.next<now)job.next=now+.01;
   while(job.cursor<job.total&&job.next<=now+.2){
    const tone=tones[job.cursor%tones.length],start=job.next,end=start+tone.duration_ms/1000;
    if(tone.frequency_hz>0&&volume>0&&(tone.volume??1)>0){
     scheduleNote(job,tone.frequency_hz,start,end,volume*(tone.volume??1),waveform);
    }
    job.next=end+(tone.gap_ms??0)/1000;job.cursor++;
   }
   if(job.cursor===job.total&&now>=job.next){jobs.delete(job.id);return;}
   job.timer=schedule(pump,25);
  }
  pump();return {started:true,sequence_id:job.id,duration_ms:duration,tone_count:tones.length,repeat,waveform,completion:'Playback scheduled, not completed. stop_audio cancels remaining tones.'};
 }
 function playEvents({events,duration_ms,volume=.5,waveform='triangle',repeat=1}){
  if(!Array.isArray(events)||!events.length||events.length>20000||!Number.isFinite(duration_ms)||duration_ms<=0||!Number.isInteger(repeat)||repeat<1||repeat>100||duration_ms*repeat>3600000||!Number.isFinite(volume)||volume<0||volume>1||!['sine','triangle','square','sawtooth'].includes(waveform))throw Error('Invalid MIDI playback.');
  let last=-1;
  for(const note of events){if(!Number.isInteger(note.midi)||note.midi<0||note.midi>127||!Number.isFinite(note.start_ms)||note.start_ms<0||note.start_ms<last||!Number.isFinite(note.duration_ms)||note.duration_ms<=0||note.start_ms+note.duration_ms>duration_ms+.001||!Number.isFinite(note.velocity)||note.velocity<0||note.velocity>1)throw Error('Invalid MIDI note event.');last=note.start_ms;}
  const job={id:'midi-'+(++nextId),cursor:0,total:events.length*repeat,origin:context.currentTime+.03,nodes:new Set(),timer:null};jobs.set(job.id,job);
  function pump(){
   if(!jobs.has(job.id))return;
   const now=context.currentTime;
   while(job.cursor<job.total){const i=job.cursor%events.length,pass=Math.floor(job.cursor/events.length),note=events[i];let start=job.origin+(pass*duration_ms+note.start_ms)/1000;
    if(start>now+.2)break;
    // Recover from suspended browser timers without collapsing the remaining song.
    if(start<now){job.origin+=now+.01-start;start=now+.01;}
    scheduleNote(job,440*2**((note.midi-69)/12),start,start+note.duration_ms/1000,volume*note.velocity,waveform);job.cursor++;
   }
   if(job.cursor===job.total&&now>=job.origin+duration_ms*repeat/1000){jobs.delete(job.id);return;}
   job.timer=schedule(pump,25);
  }
  pump();return {started:true,sequence_id:job.id,duration_ms:duration_ms*repeat,note_count:events.length,repeat,waveform,completion:'MIDI scheduled on the phone audio clock. stop_audio cancels playback.'};
 }
 return {play,playEvents,stopAll(){for(const job of [...jobs.values()])stopJob(job);},status:()=>({active_sequences:jobs.size,scheduled_oscillators:[...jobs.values()].reduce((n,j)=>n+j.nodes.size,0)})};
}
