import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {copyFile,mkdir,writeFile,stat,readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
const execute=promisify(execFile);

export async function installBrowserHost(extensionId:string,bundle:string,userData:string,installation:string){
  if(process.platform!=='win32') throw new Error('This setup is for Windows. Use the native host instructions for Linux.');
  if(!/^[a-p]{32}$/.test(extensionId)) throw new Error('Copy the 32-letter Agent007 extension ID from chrome://extensions.');
  if(![bundle,userData,installation].every(isAbsolute)) throw new Error('Browser setup needs absolute installation paths.');
  const files=['agent007-model-host.exe','node.exe','model-host.cjs'];
  for(const name of files) {
    try {if(!(await stat(join(bundle,name))).isFile()) throw new Error();}
    catch {throw new Error('Browser helper is not built. Run npm run setup:chrome -- '+extensionId+' from the project folder.');}
  }
  await mkdir(installation,{recursive:true});
  for(const name of files) {
    const source=join(bundle,name),destination=join(installation,name);
    const same=await readFile(destination).then(async bytes=>bytes.equals(await readFile(source))).catch(()=>false);
    if(!same) await copyFile(source,destination);
  }
  await writeFile(join(installation,'host-config.json'),JSON.stringify({userData}));
  const manifest=join(installation,'org.agent007.model.json');
  await writeFile(manifest,JSON.stringify({name:'org.agent007.model',description:'Agent007 desktop connection',
    path:join(installation,'agent007-model-host.exe'),type:'stdio',allowed_origins:[`chrome-extension://${extensionId}/`]},null,2));
  const reg=join(process.env.SystemRoot??'C:\\Windows','System32','reg.exe');
  for(const browser of ['Google\\Chrome','Microsoft\\Edge'])
    await execute(reg,['add',`HKCU\\Software\\${browser}\\NativeMessagingHosts\\org.agent007.model`,'/ve','/t','REG_SZ','/d',manifest,'/f'],{windowsHide:true});
  return 'Browser helper installed. In the Agent007 extension, turn on Connect desktop companion.';
}
