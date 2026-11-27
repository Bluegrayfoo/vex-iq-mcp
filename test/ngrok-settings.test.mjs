import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {saveNgrokSettings} from '../ngrok-settings.mjs';
test('ngrok settings save the token privately and never return it',()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'iq-ngrok-test-'));try{const result=saveNgrokSettings(root,{url:'https://example.ngrok-free.dev',authtoken:'test_token_not_real'});assert.ok(!JSON.stringify(result).includes('test_token_not_real'));assert.equal(fs.statSync(path.join(root,'.ngrok-authtoken')).mode&0o777,0o600);assert.equal(JSON.parse(fs.readFileSync(path.join(root,'.tunnel-config.json'),'utf8')).url,result.url);assert.equal(saveNgrokSettings(root,{url:result.url}).configured,true);}finally{fs.rmSync(root,{recursive:true,force:true});}});
test('ngrok settings require an HTTPS origin and initial token',()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'iq-ngrok-test-'));try{assert.throws(()=>saveNgrokSettings(root,{url:'https://example.ngrok-free.dev'}),/authtoken/);assert.throws(()=>saveNgrokSettings(root,{url:'http://example.com',authtoken:'test'}),/HTTPS/);assert.throws(()=>saveNgrokSettings(root,{url:'https://example.com',authtoken:'ngrok config add-authtoken test'}),/only the authtoken/);}finally{fs.rmSync(root,{recursive:true,force:true});}});
