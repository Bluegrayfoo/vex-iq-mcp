// Keep exactly one connection. Replies belong to the socket that received them.
export function createPhoneConnection({url,status,onState,onCommand,onEvent,WebSocketImpl=globalThis.WebSocket,schedule=setTimeout,cancel=clearTimeout}) {
  let socket=null,retry=null,stopped=false;
  const clearRetry=()=>{if(retry!==null)cancel(retry);retry=null;};
  const send=(target,message)=>{if(target?.readyState!==1)return false;try{target.send(JSON.stringify(message));return true;}catch{return false;}};
  const diagnostics=()=>{try{return status();}catch(error){return {diagnostics_error:error.message};}};
  function start(){
    stopped=false;clearRetry();
    if(socket&&(socket.readyState===0||socket.readyState===1))return;
    const address=url();if(!address)return;
    const current=new WebSocketImpl(address);socket=current;onState('Connecting');
    current.onopen=()=>{if(socket!==current)return;onState('Connected');send(current,{status:diagnostics()});};
    current.onmessage=async event=>{
      if(socket!==current)return;
      let message;try{message=JSON.parse(event.data);}catch{return;}
      if(message.event){try{onEvent(message.event);}catch{}return;}
      if(!message.id)return;
      let reply;
      try{reply={id:message.id,result:await onCommand(message.action,message.args)};}
      catch(error){reply={id:message.id,error:error.message||String(error)};}
      // Diagnostics are optional: a successful action must always get its ACK.
      send(current,{...reply,status:diagnostics()});
    };
    current.onclose=()=>{
      if(socket!==current)return;
      socket=null;onState(stopped?'Disconnected':'Reconnecting');
      if(!stopped)retry=schedule(()=>{retry=null;start();},1500);
    };
    current.onerror=()=>{}; // close determines connection state and reconnection.
  }
  function stop(){stopped=true;clearRetry();const previous=socket;socket=null;previous?.close();onState('Disconnected');}
  function reconnect(){stop();start();}
  return {start,stop,reconnect,sendStatus:()=>send(socket,{status:diagnostics()}),sendFrame:frame=>send(socket,{frame})};
}
