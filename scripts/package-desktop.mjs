import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { packager } from '@electron/packager';

const staging=await mkdtemp(join(tmpdir(),'agent007-package-'));
try {
  execFileSync(process.execPath,['scripts/build.mjs'],{stdio:'inherit'});
  if(process.platform==='win32') execFileSync(process.execPath,['scripts/setup-windows-browser.mjs','--build-only'],{stdio:'inherit'});
  await cp('dist/desktop',join(staging,'desktop'),{recursive:true});
  const {version}=JSON.parse(await readFile('package.json','utf8'));
  const {version:electronVersion}=JSON.parse(await readFile('node_modules/electron/package.json','utf8'));
  await writeFile(join(staging,'package.json'),JSON.stringify({name:'agent007',productName:'Agent007',
    version,description:'Defensive desktop fraud assistant',main:'desktop/main.cjs'}));
  for(const file of await packager({dir:staging,out:resolve('dist/packaged'),name:'Agent007',
    electronVersion,asar:true,overwrite:true,prune:false})) {
    if(process.platform==='linux') {
      await cp('native/linux/agent007-desktop.apparmor',join(file,'agent007-desktop.apparmor'));
    }
    if(process.platform==='win32') {
      const host=join(file,'resources','browser-host');
      const {mkdir}=await import('node:fs/promises');
      await mkdir(host,{recursive:true});
      for(const name of ['agent007-model-host.exe','node.exe','model-host.cjs']) await cp(join('dist/native',name),join(host,name));
    }
    console.log(file);
  }
} finally {await rm(staging,{recursive:true,force:true});}
