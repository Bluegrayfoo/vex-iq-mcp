const fs=require('fs'),os=require('os'),path=require('path'); const {spawn}=require('child_process'); const {extractZip}=require('./zip.cjs'); const {STORAGES,findSdk,findTemplate}=require('./vex-paths.cjs'); const PALETTE_KEYS='Cmd+Shift+P'; async function run(bin,args,options){return new Promise(resolve=>{let out='';const p=spawn(bin,args,options);const timer=setTimeout(()=>p.kill(),120000);p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>out+=d);p.on('error',e=>{clearTimeout(timer);resolve({code:-1,out:e.message})});p.on('close',code=>{clearTimeout(timer);resolve({code,out})});});}
const TOOLCHAINS = {
  darwin: process.arch === 'arm64' ? ['toolchain_osxarm64', 'toolchain_osx64'] : ['toolchain_osx64'],
  win32: process.arch === 'arm64' ? ['toolchain_winarm64', 'toolchain_win32'] : ['toolchain_win32'],
  linux: process.arch === 'arm64' ? ['toolchain_linuxarm64'] : ['toolchain_linux64'],
}[process.platform] || [];
const DOT_EXE = process.platform === 'win32' ? '.exe' : '';
function findCpp() {
  const isTool = (file) => { try { fs.accessSync(file + DOT_EXE, fs.constants.X_OK); return true; } catch { return false; } };
  const toolRoots = [...STORAGES.map((s) => path.join(s, 'tools', 'cpp')), path.join(os.homedir(), '.iq-raw', 'toolchains')];
  const tools = TOOLCHAINS.flatMap((name) => toolRoots.map((root) => path.join(root, name)))
    .find((root) => ['clang/bin/clang', 'gcc/bin/arm-none-eabi-ld', 'gcc/bin/arm-none-eabi-objcopy', 'gcc/bin/arm-none-eabi-ar', 'gcc/bin/arm-none-eabi-size', 'tools/bin/make']
      .every((file) => isTool(path.join(root, file))));
  const sdk = findSdk();
  if (!sdk || !tools) return null;
  const zip = findTemplate();
  if (!zip) return null;
  // Same search order as VEX's extension: the SDK, then gcc, clang, make's own folder, then the user's PATH.
  const pathDirs = [sdk, ...['gcc/bin', 'clang/bin', 'tools/bin'].map((d) => path.join(tools, d))];
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH')); // Windows spells it Path
  env.PATH = [...pathDirs, process.env.PATH || process.env.Path || ''].join(path.delimiter);
  return { sdk, zip, env, tools, make: path.join(tools, 'tools', 'bin', 'make' + DOT_EXE) };
}

// Compile main.cpp into a .bin using the stock IQ2 project template and its makefile. Returns { ok, out, dir, bin }; the caller removes dir.
async function buildCpp(code,{isolate=false}={}) {
  const cpp = findCpp();
  if (!cpp) return { ok: false, out: `The VEX IQ2 C++ tools were not found or their installation is incomplete. In VS Code, create an IQ (2nd gen) C++ project, then run VEX’s "Download Toolchain" command from the Command Palette (${PALETTE_KEYS}) and wait for it to finish. A ZIP file alone is not an installed compiler. Looked for ${TOOLCHAINS.join(' or ') || 'a toolchain for this OS'} in ${STORAGES[0]} and ~/.iq-raw/toolchains.` };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iq-raw-cpp-'));
  try { extractZip(cpp.zip, dir); } catch (e) { return { ok: false, out: `Could not unpack VEX's project template: ${e.message}`, dir }; }
  fs.writeFileSync(path.join(dir, 'src', 'main.cpp'), code);
  let executable=cpp.make,args=[`T=${cpp.sdk}`, 'P=iqraw', 'PRINTF_FLOAT=1'],env=cpp.env;
  if(isolate){
    if(process.platform!=='darwin'||!fs.existsSync('/usr/bin/sandbox-exec'))return {ok:false,out:'Native live-code compilation currently requires the macOS compiler sandbox.',dir};
    const quote=value=>JSON.stringify(value);
    const safeDir=fs.realpathSync(dir),roots=[cpp.sdk,cpp.tools,dir,safeDir];
    const profile=`(version 1)(allow default)(deny network*)(deny file-read-data (subpath ${quote(os.homedir())}))(deny file-write*)(allow file-read-data ${roots.map(p=>`(subpath ${quote(p)})`).join(' ')})(allow file-write* (subpath ${quote(safeDir)}) (subpath "/private/var/db/oah") (literal "/dev/null"))`;
    executable='/usr/bin/sandbox-exec';args=['-p',profile,cpp.make,...args];env={PATH:cpp.env.PATH,LANG:'C',TMPDIR:dir};
  }
  const r = await run(executable,args,{cwd:dir,env,timeoutMs:120000});
  const bin = path.join(dir, 'build', 'iqraw.bin');
  return { ok: r.code === 0 && fs.existsSync(bin), out: r.out||`Compiler exited with code ${r.code}.`, dir, bin };
}


module.exports={buildCpp};
