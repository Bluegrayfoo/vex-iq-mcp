import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {Phone} from '../phone.mjs';
import {createPhoneConnection} from '../public/phone/connection.js';
function fixture({status=()=>({display:{expression:'neutral'}}),command=async()=>({ok:true})}={}){
 const sockets=[],states=[],timers=[];
 class FakeSocket{constructor(url){this.url=url;this.readyState=0;this.sent=[];sockets.push(this);}send(data){this.sent.push(JSON.parse(data));}close(){this.readyState=3;}open(){this.readyState=1;this.onopen();}}
 const connection=createPhoneConnection({url:()=>'/phone/connect',status,onCommand:command,onState:s=>states.push(s),onEvent:()=>{},WebSocketImpl:FakeSocket,schedule:fn=>{timers.push(fn);return fn;},cancel:()=>{}});
 return {connection,sockets,states,timers};
}
test('repeated phone starts retain one socket and delayed old close cannot show disconnected',()=>{
 const {connection,sockets,states,timers}=fixture();connection.start();connection.start();assert.equal(sockets.length,1);sockets[0].open();connection.start();assert.equal(sockets.length,1);
 connection.reconnect();sockets[1].open();sockets[0].onclose();assert.equal(states.at(-1),'Connected');assert.equal(timers.length,0);connection.stop();
});
test('phone action ACK survives unavailable diagnostics',async()=>{
 const {connection,sockets}=fixture({status:()=>{throw Error('Speech diagnostics unavailable');}});connection.start();const s=sockets[0];s.open();await s.onmessage({data:JSON.stringify({id:'a',action:'set_expression',args:{}})});assert.equal(s.sent.at(-1).id,'a');assert.equal(s.sent.at(-1).result.ok,true);assert.match(s.sent.at(-1).status.diagnostics_error,/unavailable/);connection.stop();
});
test('an action finishing after reconnect never replies on the replacement socket',async()=>{
 let complete;const {connection,sockets}=fixture({command:()=>new Promise(r=>complete=r)});connection.start();sockets[0].open();const action=sockets[0].onmessage({data:JSON.stringify({id:'old',action:'speak',args:{}})});connection.reconnect();sockets[1].open();complete({ok:true});await action;assert.ok(!sockets[1].sent.some(m=>m.id==='old'));connection.stop();
});
test('authenticated phone reconnect replaces a stale socket and new commands receive ACKs',async()=>{
 const phone=new Phone(),server=createServer();phone.token='test-phone-token';phone.attach(server);server.listen(0,'127.0.0.1');await once(server,'listening');const address=`ws://127.0.0.1:${server.address().port}/phone/connect?token=test-phone-token`;let first,second;
 try{
  first=new WebSocket(address);await once(first,'open');const closed=once(first,'close');second=new WebSocket(address);await once(second,'open');await closed;assert.equal(phone.status().connected,true);
  second.on('message',raw=>{const m=JSON.parse(raw);second.send(JSON.stringify({id:m.id,result:{expression:'love'}}));});const result=await phone.command('set_expression',{expression:'love'});assert.equal(result.expression,'love');assert.equal(phone.pending.size,0);assert.equal(phone.status().connected,true);
  const pending=phone.command('listen',{duration_ms:1000});second.removeAllListeners('message');second.close();await assert.rejects(pending,/acknowledgement/);
 }finally{first?.terminate();second?.terminate();phone.ws?.terminate();await new Promise(r=>server.close(r));}
});
