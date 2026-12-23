import {execFileSync} from 'node:child_process';import fs from 'node:fs';import path from 'node:path';
const root=path.resolve(new URL('..',import.meta.url).pathname),venv=path.join(root,'.venv-registration');
if(!fs.existsSync(path.join(venv,'bin/python')))execFileSync('python3',['-m','venv',venv],{stdio:'inherit'});
execFileSync(path.join(venv,'bin/python'),['-m','pip','install','open3d==0.20.0'],{stdio:'inherit'});
