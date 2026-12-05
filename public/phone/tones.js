// Schedule a short look-ahead on the audio clock rather than one timer per note.
export function createTonePlayer(context,{oscillators=new Set(),schedule=setTimeout,cancel=clearTimeout}={}){
 const jobs=new Map();let nextId=0;
 function stopJob(job){cancel(job.timer);for(const oscillator of job.nodes){try{oscillator.stop();}catch{}oscillators.delete(oscillator);}job.nodes.clear();jobs.delete(job.id);}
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
     const oscillator=context.createOscillator(),gain=context.createGain(),attack=Math.min(.008,(end-start)/4),release=Math.min(.015,(end-start)/4);
     oscillator.type=waveform;oscillator.frequency.setValueAtTime(tone.frequency_hz,start);
     gain.gain.setValueAtTime(0,start);gain.gain.linearRampToValueAtTime(volume*(tone.volume??1)*.15,start+attack);gain.gain.setValueAtTime(volume*(tone.volume??1)*.15,end-release);gain.gain.linearRampToValueAtTime(0,end);
     oscillator.connect(gain);gain.connect(context.destination);oscillators.add(oscillator);job.nodes.add(oscillator);
     oscillator.onended=()=>{oscillators.delete(oscillator);job.nodes.delete(oscillator);oscillator.disconnect();gain.disconnect();};
     oscillator.start(start);oscillator.stop(end);
    }
    job.next=end+(tone.gap_ms??0)/1000;job.cursor++;
   }
   if(job.cursor===job.total&&now>=job.next){jobs.delete(job.id);return;}
   job.timer=schedule(pump,25);
  }
  pump();return {started:true,sequence_id:job.id,duration_ms:duration,tone_count:tones.length,repeat,waveform,completion:'Playback scheduled, not completed. stop_audio cancels remaining tones.'};
 }
 return {play,stopAll(){for(const job of [...jobs.values()])stopJob(job);},status:()=>({active_sequences:jobs.size,scheduled_oscillators:[...jobs.values()].reduce((n,j)=>n+j.nodes.size,0)})};
}
