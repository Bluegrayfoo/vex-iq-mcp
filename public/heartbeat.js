// Driven by incoming WebSocket events, not background-tab timers.
(function(root){
 function create({enabled,write,onFailure=()=>{}}){
  let pending=false;
  return {async tick(){
   if(pending||!enabled())return;
   pending=true;
   try{if(enabled())await write('0 0 0 0 0\n',enabled);}
   catch(error){onFailure(error);}
   finally{pending=false;}
  }};
 }
 root.IQHeartbeat={create};
})(globalThis);
