import {build} from 'esbuild';
import {cp, mkdir, readFile, writeFile} from 'node:fs/promises';

await Promise.all(['desktop','extension','native'].map(dir=>mkdir('dist/'+dir,{recursive:true})));
const common={bundle:true,logLevel:'warning',target:'es2022'};
await Promise.all([
  build({...common,entryPoints:['src/desktop/main.ts'],outfile:'dist/desktop/main.cjs',platform:'node',format:'cjs',external:['electron']}),
  build({...common,entryPoints:['src/desktop/model-host.ts'],outfile:'dist/native/model-host.cjs',platform:'node',format:'cjs'}),
  build({...common,entryPoints:['src/desktop/browser-setup.ts'],outfile:'dist/native/browser-setup.cjs',platform:'node',format:'cjs'}),
  build({...common,entryPoints:['src/desktop/windows-filter.ts'],outfile:'dist/native/windows-filter.cjs',platform:'node',format:'cjs'}),
  build({...common,entryPoints:['src/desktop/linux-filter.ts'],outfile:'dist/native/linux-filter.cjs',platform:'node',format:'cjs'}),
  build({...common,entryPoints:['src/desktop/preload.ts'],outfile:'dist/desktop/preload.cjs',platform:'node',format:'cjs',external:['electron']}),
  build({...common,entryPoints:['src/desktop/view.ts'],outfile:'dist/desktop/view.js',platform:'browser'}),
  build({...common,entryPoints:['src/desktop/messenger-demo.ts'],outfile:'dist/desktop/messenger-demo.js',platform:'browser'}),
  build({...common,entryPoints:['src/desktop/companion-view.ts'],outfile:'dist/desktop/companion.js',platform:'browser'}),
  build({...common,entryPoints:['src/extension/worker.ts'],outfile:'dist/extension/worker.js',platform:'browser',
    define:{AGENT007_POLICY_KEY:JSON.stringify(process.env.AGENT007_POLICY_KEY ?? ''),
      AGENT007_OLLAMA_PORT:JSON.stringify(Number(process.env.AGENT007_OLLAMA_PORT??11434)),
      AGENT007_SPECIALIST_PORT:JSON.stringify(Number(process.env.AGENT007_SPECIALIST_PORT??8767))}}),
  build({...common,entryPoints:['src/extension/view.ts'],outfile:'dist/extension/view.js',platform:'browser'}),
  build({...common,entryPoints:['src/extension/browser-watch-content.ts'],outfile:'dist/extension/browser-watch-content.js',platform:'browser'}),
  build({...common,entryPoints:['src/extension/review.ts'],outfile:'dist/extension/review.js',platform:'browser'}),
  build({...common,entryPoints:['src/extension/blocked.ts'],outfile:'dist/extension/blocked.js',platform:'browser'}),
  ...['desktop','extension'].flatMap(dir=>['index.html','style.css'].map(file=>cp('src/ui/'+file,'dist/'+dir+'/'+file))),
  ...['companion.html','companion.css','agent-character.png','messenger-demo.html'].map(file=>cp('src/desktop/'+file,'dist/desktop/'+file)),
  cp('native/linux/agent007-nftables.service','dist/native/agent007-nftables.service'),
  cp('src/extension/manifest.json','dist/extension/manifest.json'),
  cp('src/extension/blocked.html','dist/extension/blocked.html'),
  cp('src/extension/review.html','dist/extension/review.html'),
]);
const png=await readFile('src/ui/icon.png');
await writeFile('dist/desktop/icon.png',png);
await writeFile('dist/extension/icon.png',png);
