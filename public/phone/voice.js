export const defaultSpeech={rate:1.07,pitch:1.12,volume:1};
// Voice availability depends on what iOS exposes to Safari. Prefer a named,
// higher-quality English alternative rather than leaving utterance.voice null.
export function chooseVoice(voices,{requested='',saved=''}={}){
 const explicit=requested||saved;
 if(explicit&&!['auto','rho','ρ'].includes(explicit.toLowerCase())){
  const match=voices.find(v=>v.name===explicit||v.voiceURI===explicit);
  if(match)return match;
  if(requested)throw Error('Voice unavailable. Read audio_status or choose an installed voice on the phone.');
 }
 const english=voices.filter(v=>/^en(?:-|_)/i.test(v.lang)||v.lang==='en');
 const preferred=['ava','zoe','siri','allison','serena','karen','moira','tessa','daniel','susan','kate','samantha'];
 const score=v=>{const name=v.name.toLowerCase(),rank=preferred.findIndex(n=>new RegExp('(?:^|[^a-z])'+n+'(?:$|[^a-z])').test(name));return (/premium/i.test(name)?2000:/enhanced/i.test(name)?1500:0)+(rank<0?0:600-rank*30)+(v.default?-400:200)+(/^en-US$/i.test(v.lang)?25:0);};
 const candidates=english.some(v=>!v.default)?english.filter(v=>!v.default):english;
 return [...candidates].sort((a,b)=>score(b)-score(a)||a.name.localeCompare(b.name))[0]||voices.find(v=>!v.default)||voices[0]||null;
}
export async function availableVoices(synth,{timeoutMs=600}={}){
 const ready=synth.getVoices();if(ready.length)return ready;
 return new Promise(resolve=>{let timer;const done=()=>{clearTimeout(timer);synth.removeEventListener?.('voiceschanged',changed);resolve(synth.getVoices());};const changed=()=>{if(synth.getVoices().length)done();};synth.addEventListener?.('voiceschanged',changed);timer=setTimeout(done,timeoutMs);changed();});
}
