import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

const dir = fileURLToPath(new URL('../native/FrameDecoder/.build/',import.meta.url));
const version = '3.4.5';
const source = `${dir}apriltag-${version}`;
fs.mkdirSync(dir,{recursive:true});
if (!fs.existsSync(`${source}/apriltag.c`)) {
 const archive = `${dir}apriltag-${version}.tar.gz`;
 execFileSync('curl',['-fLsS','--max-time','60',`https://codeload.github.com/AprilRobotics/apriltag/tar.gz/refs/tags/v${version}`,'-o',archive],{stdio:'inherit'});
 const digest = createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
 if (digest !== '3749f48220db78c29c375a373861f4e1f4138e5dbae3c298584e96cfcc556515') throw Error('AprilTag source archive did not match the pinned checksum.');
 execFileSync('tar',['-xzf',archive,'-C',dir],{stdio:'inherit'});
}
await import('./build-frame-decoder.mjs');
