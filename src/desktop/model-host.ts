import { connectNativeHost } from './native-messaging';
import {readFileSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';

let userData=process.env.AGENT007_USER_DATA;
try {
  const config=JSON.parse(readFileSync(join(__dirname,'host-config.json'),'utf8'));
  if(typeof config.userData==='string'&&isAbsolute(config.userData)) userData=config.userData;
} catch { /* An unconfigured host can still provide optional explanations. */ }
connectNativeHost(() => { /* Node exits after the input stream and queued responses close. */ },userData);
