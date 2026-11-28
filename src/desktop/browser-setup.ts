import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {copyFile,mkdir,writeFile,stat,readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {homedir} from 'node:os';
const execute=promisify(execFile);

export async function installBrowserHost(extensionId:string,bundle:string,userData:string,installation:string,
  executable?:string,appPath?:string){
  if(!/^[a-p]{32}$/.test(extensionId)) throw new Error('Copy the 32-letter Agent007 extension ID from chrome://extensions.');
  if(![bundle,userData,installation].every(isAbsolute)) throw new Error('Browser setup needs absolute installation paths.');
  if(process.platform!=='win32') {
    if(!executable||!isAbsolute(executable)||appPath!==undefined&&!isAbsolute(appPath))
      throw new Error('Browser setup needs the running app path.');
    const quote=(value:string)=>"'"+value.replaceAll("'","'\\''")+"'";
    await mkdir(installation,{recursive:true,mode:0o700});
    const launcher=join(installation,'agent007-browser-host');
    await writeFile(launcher,`#!/bin/sh\nexec ${quote(executable)}${appPath?' '+quote(appPath):''} --native-host\n`,{mode:0o700});
    const manifest=JSON.stringify({name:'org.agent007.model',description:'Agent007 desktop connection',
      path:launcher,type:'stdio',allowed_origins:[`chrome-extension://${extensionId}/`]},null,2);
    const root=homedir();
    const directories=process.platform==='darwin'
      ?[join(root,'Library','Application Support','Google','Chrome','NativeMessagingHosts'),
        join(root,'Library','Application Support','Microsoft Edge','NativeMessagingHosts')]
      :[join(root,'.config','google-chrome','NativeMessagingHosts'),
        join(root,'.config','microsoft-edge','NativeMessagingHosts')];
    for(const directory of directories){
      await mkdir(directory,{recursive:true,mode:0o700});
      const destination=join(directory,'org.agent007.model.json');
      const old=await readFile(destination,'utf8').catch(()=>undefined);
      if(old&&old!==manifest) throw new Error('A different browser host registration exists at '+destination);
      await writeFile(destination,manifest,{mode:0o600});
    }
    return 'Browser helper installed. In the Agent007 extension, turn on Connect desktop companion.';
  }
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
