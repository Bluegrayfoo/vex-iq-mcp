// One browser-to-Mac socket. Late events from replaced sockets are ignored.
(function(root){
 function create({url,onOpen,onMessage,onClose,Socket=root.WebSocket,schedule=setTimeout,cancel=clearTimeout}){
  let socket=null,retry=null;
  function send(message,target=socket){if(target!==socket||target?.readyState!==1)return false;try{target.send(JSON.stringify(message));return true;}catch{return false;}}
  function start(){
   if(socket&&(socket.readyState===0||socket.readyState===1))return;
   if(retry!==null){cancel(retry);retry=null;}
   const current=new Socket(url());socket=current;
   current.onopen=()=>{if(socket===current)onOpen(current);};
   current.onmessage=event=>{if(socket!==current)return;let message;try{message=JSON.parse(event.data);}catch{return;}Promise.resolve(onMessage(message,m=>send(m,current))).catch(()=>{});};
   current.onerror=()=>{};
   current.onclose=event=>{if(socket!==current)return;socket=null;onClose(event);retry=schedule(()=>{retry=null;start();},1500);};
  }
  return {start,send};
 }
 root.IQLocalLink={create};
})(globalThis);
