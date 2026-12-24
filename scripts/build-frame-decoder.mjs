import {execFileSync} from 'node:child_process';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url))),dir=path.join(root,'native/FrameDecoder');fs.mkdirSync(path.join(dir,'.build'),{recursive:true});if(!fs.existsSync(path.join(dir,'.build/frame-decoder'))||fs.statSync(path.join(dir,'main.swift')).mtimeMs>fs.statSync(path.join(dir,'.build/frame-decoder')).mtimeMs)execFileSync('xcrun',['swiftc','-O',path.join(dir,'main.swift'),'-o',path.join(dir,'.build/frame-decoder')],{stdio:'inherit',env:{...process.env,DEVELOPER_DIR:process.env.DEVELOPER_DIR||'/Applications/Xcode.app/Contents/Developer'}});console.log('Built local camera frame decoder.');


const source = path.join(dir,'.build/apriltag-3.4.5');
if (fs.existsSync(source)) {
 const common = fs.readdirSync(path.join(source,'common')).filter(file=>file.endsWith('.c')).map(file=>path.join(source,'common',file));
 const files = [path.join(dir,'tag-detector.c'), ...['apriltag.c','apriltag_quad_thresh.c','tagStandard41h12.c'].map(file=>path.join(source,file)), ...common];
 const binary = path.join(dir,'.build/tag-detector.dylib');
 if (!fs.existsSync(binary) || files.some(file=>fs.statSync(file).mtimeMs>fs.statSync(binary).mtimeMs)) {
  execFileSync('xcrun',['clang','-O2','-dynamiclib','-I',source,...files,'-o',binary],{stdio:'inherit',env:{...process.env,DEVELOPER_DIR:process.env.DEVELOPER_DIR||'/Applications/Xcode.app/Contents/Developer'}});
 }
 console.log('AprilTag detector ready.');
}
