import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tunnelPlan} from '../tunnel-config.mjs';
test('a fixed ngrok domain stays identical across restarts',()=>{const config={provider:'ngrok',url:'https://example.ngrok-free.dev'},options={root:'/tmp',port:5181};assert.deepEqual(tunnelPlan(config,options),tunnelPlan(config,options));assert.ok(tunnelPlan(config,options).args.includes(config.url));});
test('named Cloudflare tunnels use the saved hostname and credentials config',()=>{const plan=tunnelPlan({provider:'cloudflare',url:'https://robot.example.com',tunnel:'iq',config_file:'tunnel.yml'},{root:'/tmp',port:5181});assert.equal(plan.url,'https://robot.example.com');assert.deepEqual(plan.args,['tunnel','--config','/tmp/tunnel.yml','--no-autoupdate','run','iq']);});
test('invalid URLs and incomplete named tunnel configuration are rejected',()=>{for(const config of [{provider:'ngrok',url:'http://example.com'},{provider:'ngrok',url:'https://example.com/path'},{provider:'cloudflare',url:'https://example.com'}])assert.throws(()=>tunnelPlan(config,{root:'/tmp'}));});
