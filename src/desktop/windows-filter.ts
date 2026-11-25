import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { lstat, open, rename, rm } from 'node:fs/promises';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { nativeStatusPath, publishNativeStatus, type NativeState } from './native-status';
import { activeRules, verifyPolicy, type SignedPolicy } from '../core/policy';
import { nextPolicyFloor, parsePolicyFloor, type PolicyFloor } from './policy-floor';

async function readBounded(path:string,limit:number) {
  const info=await lstat(path);
  if(!info.isFile()||info.size>limit) throw new Error('Expected a bounded regular policy file.');
  const file=await open(path,'r');
  try {
    const bytes=Buffer.allocUnsafe(limit+1);
    let size=0;
    while(size<bytes.length) {
      const {bytesRead}=await file.read(bytes,size,bytes.length-size,size);
      if(!bytesRead) break;
      size+=bytesRead;
    }
    if(size>limit) throw new Error('Policy file exceeded the size limit.');
    return bytes.subarray(0,size).toString('utf8');
  } finally {await file.close();}
}

async function acceptWindowsPolicy(path:string,version:number,payload:string) {
  let previous:PolicyFloor|undefined;
  try {previous=parsePolicyFloor(await readBounded(path,512));}
  catch(error) {if((error as NodeJS.ErrnoException).code!=='ENOENT') throw error;}
  const next=nextPolicyFloor(previous,version,payload);
  if(!next) return;
  const staging=path+'.'+randomUUID();
  const file=await open(staging,'wx',0o600);
  try {
    try {await file.writeFile(JSON.stringify(next));await file.sync();}
    finally {await file.close();}
    await rename(staging,path);
  } finally {await rm(staging,{force:true}).catch(()=>{});}
}

async function main() {
  const file = process.argv[2];
  if (process.platform !== 'win32' || !file) throw new Error('Usage on Windows: windows-filter POLICY');
  const key = process.env.AGENT007_POLICY_KEY ?? '';
  if (!key) throw new Error('Configure the trusted Agent007 policy public key.');
  const statusPath=nativeStatusPath();
  let statusWrites=Promise.resolve();
  const report=(state:NativeState, until?:number)=>{
    statusWrites=statusWrites.then(()=>publishNativeStatus(statusPath,'win32',state,until)).catch(()=>{});
    return statusWrites;
  };
  const stop = new AbortController();
  for (const name of ['SIGTERM','SIGINT'] as const) process.once(name,()=>stop.abort());
  const child = spawn(join(__dirname,'agent007-wfp.exe'),[],{stdio:['pipe','pipe','inherit'],windowsHide:true});
  const spawnResult = once(child,'spawn');
  const stopped = new Promise<number|null>(resolve=>child.once('exit',code=>{stop.abort();resolve(code);}));
  await spawnResult;
  child.stdin.on('error',()=>stop.abort());
  let ownsSession=false;
  let sessionReady:()=>void;
  const ready=new Promise<void>(resolve=>{sessionReady=resolve;});
  const pending: {state:NativeState; until?:number}[]=[];
  createInterface({input:child.stdout}).on('line',line=>{
    if(line==='Agent007 WFP session ready') {ownsSession=true;sessionReady();return;}
    if(line!=='Agent007 WFP transaction active') return;
    const applied=pending.shift();
    if(applied) void report(applied.state,applied.until).then(()=>console.log(line));
  });
  try {
    await Promise.race([ready,stopped.then(()=>{throw new Error('Agent007 WFP session unavailable.');}),
      delay(5000,undefined,{ref:false}).then(()=>{throw new Error('Agent007 WFP session timed out.');})]);
    await report('degraded');
    while (!stop.signal.aborted) {
      if(pending.length) {
        await report('degraded');
        await delay(15_000,undefined,{signal:stop.signal}).catch(()=>{});
        continue;
      }
      try {
        const signed=JSON.parse(await readBounded(file,768_256)) as SignedPolicy;
        const now = Date.now();
        const policy=await verifyPolicy(signed,key,now);
        const endpoints=activeRules(policy,'ip',now);
        const lines=endpoints.map(rule=>{
          if(!isIP(rule.target)||rule.target.includes('%')) throw new Error('Invalid native endpoint.');
          return `${rule.target} ${Math.min(rule.expiresAt,policy.expiresAt,now+45_000)}`;
        });
        await acceptWindowsPolicy(file+'.accepted',policy.version,signed.payload);
        pending.push({state:endpoints.length?'active':'ready',
          until:Math.min(now+45_000,Math.max(...endpoints.map(r=>r.expiresAt)))});
        child.stdin.write(['begin',...lines,'commit',''].join('\n'));
      } catch {
        pending.push({state:'degraded'});
        child.stdin.write('begin\ncommit\n');
        console.error('Agent007 WFP policy unavailable; dedicated endpoint rules cleared.');
      }
      await delay(15_000,undefined,{signal:stop.signal}).catch(()=>{});
    }
  } finally {
    child.stdin.end();
    const status = await stopped;
    if(ownsSession) await report(status===0?'paused':'degraded');
    if(ownsSession&&status!==0) throw new Error('Agent007 WFP helper exited before successful shutdown.');
  }
}
void main().catch(error=>{console.error(error.message);process.exitCode=1;});
