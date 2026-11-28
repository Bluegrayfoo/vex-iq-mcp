const feed=document.getElementById('feed'),flip=document.getElementById('flip');
const token=new URLSearchParams(location.hash.slice(1)).get('view')||sessionStorage.getItem('phoneToken');
if(location.hash)history.replaceState(null,'',location.pathname);
let retry,lastConnect=0,authorized=false;
function connect(){clearTimeout(retry);lastConnect=Date.now();feed.src='/phone/camera-stream?t='+lastConnect;}
feed.onerror=()=>{if(authorized)retry=setTimeout(connect,1500);};
flip.disabled=true;
flip.onclick=async()=>{flip.disabled=true;try{const r=await fetch('/phone/camera-flip',{method:'POST'});if(!r.ok)console.warn('Camera flip unavailable:',await r.text());}catch(e){console.warn('Camera flip unavailable:',e.message);}finally{flip.disabled=false;}};
try{
 const r=await fetch('/phone/camera-session',{method:'POST',headers:token?{Authorization:'Bearer '+token}:{}});
 if(!r.ok)throw Error('Open the camera link from the Mac controls.');
 authorized=true;flip.disabled=false;connect();
 setInterval(async()=>{try{const r=await fetch('/phone/camera-status');if(!r.ok)return;const s=await r.json();if(s.enabled&&(s.frame_age_ms===null||s.frame_age_ms>4000)&&Date.now()-lastConnect>3000)connect();}catch{}},1500);
}catch(e){console.warn('Camera view:',e.message);}
