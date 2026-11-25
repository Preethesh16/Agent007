import { isAbsolute } from 'node:path';
import { stat } from 'node:fs/promises';

const [id,path]=process.argv.slice(2);
if(!/^[a-p]{32}$/.test(id??'')||!path||!isAbsolute(path)||!(await stat(path)).isFile()) {
  throw new Error('Usage: node scripts/native-host-manifest.mjs EXTENSION_ID ABSOLUTE_PACKAGED_AGENT007_EXECUTABLE');
}
console.log(JSON.stringify({name:'org.agent007.model',description:'Agent007 local model explanations',
  path,type:'stdio',allowed_origins:[`chrome-extension://${id}/`]},null,2));
