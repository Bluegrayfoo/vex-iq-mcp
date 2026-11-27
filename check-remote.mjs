import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import fs from 'node:fs';
const base=fs.readFileSync(new URL('.tunnel-url',import.meta.url),'utf8').trim();
const secret=fs.readFileSync(new URL('.bridge-secret',import.meta.url),'utf8').trim();
const client=new Client({name:'vex-iq-connectivity-check',version:'1.0.0'});
try{
 await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/${secret}`)));
 const result=await client.listTools();console.log('HTTPS MCP verified. Tools: '+result.tools.map(t=>t.name).join(', '));
 const status=await client.callTool({name:'robot_status',arguments:{}});const data=JSON.parse(status.content[0].text);console.log(JSON.stringify({connected:data.connected,ready:data.ready,armed:data.armed}));
}finally{await client.close();}
