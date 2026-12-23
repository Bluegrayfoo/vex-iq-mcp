import {build} from 'esbuild';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
await build({entryPoints:[path.join(root,'dashboard-client/scene3d.js')],outfile:path.join(root,'public/dash/scene3d.bundle.js'),bundle:true,format:'esm',platform:'browser',target:'es2020',minify:true,logLevel:'info'});
