const feed=document.getElementById('feed'),message=document.getElementById('message'),flip=document.getElementById('flip');
const token=new URLSearchParams(location.hash.slice(1)).get('view')||sessionStorage.getItem('phoneToken');
if(location.hash)history.replaceState(null,'',location.pathname);
let retry,lastConnect=0;
function connect(){lastConnect=Date.now();clearTimeout(retry);feed.src='/phone/camera-stream?t='+Date.now();}
feed.onload=()=>{message.textContent='';};feed.onerror=()=>{message.textContent='Waiting for the phone camera…';retry=setTimeout(connect,1500);};
flip.onclick=async()=>{flip.disabled=true;try{const r=await fetch('/phone/camera-flip',{method:'POST'});if(!r.ok)throw Error((await r.json()).error||'Camera unavailable');message.textContent='';}catch(e){message.textContent=e.message;}finally{flip.disabled=false;}};
try{const r=await fetch('/phone/camera-session',{method:'POST',headers:token?{Authorization:'Bearer '+token}:{}});if(!r.ok)throw Error('Open the camera link from the Mac controls.');message.textContent='Waiting for the phone camera…';connect();setInterval(async()=>{try{const r=await fetch('/phone/camera-status');if(!r.ok)return;const s=await r.json();if(s.enabled&&(s.frame_age_ms===null||s.frame_age_ms>4000)&&Date.now()-lastConnect>3000)connect();message.textContent=s.frame_age_ms!==null&&s.frame_age_ms<4000?'':!s.connected?'Phone paired · reconnecting…':!s.enabled?'Enable the camera on the phone.':'Waiting for a fresh camera frame…';}catch{}},1500);}catch(e){message.textContent=e.message;}
