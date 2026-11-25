import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, link, lstat, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

const [id,path,option,profile,...extra]=process.argv.slice(2);
const usage='Usage: node scripts/native-host-manifest.mjs EXTENSION_ID ABSOLUTE_HOST_EXECUTABLE [--linux-profile ABSOLUTE_USER_DATA_DIR]';
if(extra.length || option!==undefined&&(option!=='--linux-profile'||!profile||!isAbsolute(profile))) throw new Error(usage);
if(!/^[a-p]{32}$/.test(id??'')||!path||!isAbsolute(path)||!(await stat(path)).isFile()) {
  throw new Error(usage);
}
const host={name:'org.agent007.model',description:'Agent007 desktop connection',
  path,type:'stdio',allowed_origins:[`chrome-extension://${id}/`]};
const manifest=JSON.stringify(host,null,2);
if(!profile) {
  console.log(manifest);
} else {
  if(process.platform!=='linux') throw new Error('Direct profile registration requires Linux.');
  await access(path,constants.X_OK);
  const directory=join(profile,'NativeMessagingHosts');
  await mkdir(directory,{recursive:true,mode:0o700});
  const destination=join(directory,host.name+'.json');
  const temporary=join(directory,'.agent007-'+randomUUID());
  try {
    await writeFile(temporary,manifest+'\n',{flag:'wx',mode:0o600});
    try {await link(temporary,destination);} catch(error) {
      if(error?.code!=='EEXIST') throw error;
      const info=await lstat(destination);
      let existing;
      if(info.isFile()&&info.size<=4096) {
        try {existing=JSON.parse(await readFile(destination,'utf8'));} catch {/* Preserve malformed registrations. */}
      }
      if(existing?.name!==host.name || existing.type!==host.type || existing.path!==host.path
        || !Array.isArray(existing.allowed_origins) || existing.allowed_origins.length!==1
        || existing.allowed_origins[0]!==host.allowed_origins[0]) {
        throw new Error('A different Agent007 registration already exists in the selected profile.');
      }
    }
  } finally {await rm(temporary,{force:true});}
  console.log(destination);
}
