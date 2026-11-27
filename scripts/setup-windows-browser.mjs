import {execFileSync} from 'node:child_process';
import {copyFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';

if(process.platform!=='win32') throw new Error('This setup is for Windows.');
const id=process.argv[2];
if(id!=='--build-only'&&!/^[a-p]{32}$/.test(id??'')) throw new Error('Usage: npm run setup:chrome -- EXTENSION_ID');
execFileSync(process.execPath,['scripts/build.mjs'],{stdio:'inherit'});
const vswhere=join(process.env['ProgramFiles(x86)']??'C:\\Program Files (x86)','Microsoft Visual Studio','Installer','vswhere.exe');
const visualStudio=execFileSync(vswhere,['-latest','-products','*','-requires','Microsoft.VisualStudio.Component.VC.Tools.x86.x64','-property','installationPath'],{encoding:'utf8'}).trim();
if(!visualStudio) throw new Error('Install Visual Studio C++ Build Tools to build the Windows browser helper.');
const output=resolve('dist/native');
await mkdir(output,{recursive:true});
// Only local, validated build paths enter cmd; the extension ID never enters a shell.
const vcvars=join(visualStudio,'VC','Auxiliary','Build','vcvars64.bat');
const source=resolve('native/windows/model-host.cpp');
for(const path of [vcvars,source]) if(/["%\r\n]/.test(path)) throw new Error('Unsupported build path.');
execFileSync(process.env.ComSpec??'cmd.exe',['/d','/s','/c',`""${vcvars}" >nul && cl /nologo /std:c++17 /EHsc /MT "${source}" /Fe:agent007-model-host.exe /Fo:model-host.obj"`],{cwd:output,stdio:'inherit',windowsHide:true,windowsVerbatimArguments:true});
await copyFile(process.execPath,join(output,'node.exe'));
if(id!=='--build-only') {
  const {installBrowserHost}=createRequire(import.meta.url)('../dist/native/browser-setup.cjs');
  console.log(await installBrowserHost(id,output,join(process.env.APPDATA,'agent007'),join(process.env.LOCALAPPDATA,'Agent007','browser-host')));
}
