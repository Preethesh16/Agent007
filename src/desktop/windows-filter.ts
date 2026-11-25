import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { lstat, readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { nativeStatusPath, publishNativeStatus, type NativeState } from './native-status';
import { activeRules, verifyPolicy } from '../core/policy';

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
  await report('degraded');
  const stop = new AbortController();
  for (const name of ['SIGTERM','SIGINT'] as const) process.once(name,()=>stop.abort());
  const child = spawn(join(__dirname,'agent007-wfp.exe'),[],{stdio:['pipe','pipe','inherit'],windowsHide:true});
  const spawnResult = once(child,'spawn');
  const stopped = new Promise<number|null>(resolve=>child.once('exit',code=>{stop.abort();resolve(code);}));
  await spawnResult;
  child.stdin.on('error',()=>stop.abort());
  const pending: {state:NativeState; until?:number}[]=[];
  createInterface({input:child.stdout}).on('line',line=>{
    if(line!=='Agent007 WFP transaction active') return;
    const applied=pending.shift();
    if(applied) void report(applied.state,applied.until).then(()=>console.log(line));
  });
  let highest = 0;
  let lastRaw = '';
  try {
    while (!stop.signal.aborted) {
      if(pending.length) {
        await report('degraded');
        await delay(15_000,undefined,{signal:stop.signal}).catch(()=>{});
        continue;
      }
      try {
        const info = await lstat(file);
        if (!info.isFile() || info.size > 768_256) throw new Error('Invalid policy file.');
        const raw=await readFile(file,'utf8');
        const now = Date.now();
        const policy=await verifyPolicy(JSON.parse(raw),key,now);
        if(policy.version<highest || policy.version===highest && raw!==lastRaw) throw new Error('Policy replay rejected.');
        const endpoints=activeRules(policy,'ip',now);
        const lines=endpoints.map(rule=>{
          if(!isIP(rule.target)||rule.target.includes('%')) throw new Error('Invalid native endpoint.');
          return `${rule.target} ${Math.min(rule.expiresAt,policy.expiresAt,now+45_000)}`;
        });
        pending.push({state:endpoints.length?'active':'ready',
          until:Math.min(now+45_000,Math.max(...endpoints.map(r=>r.expiresAt)))});
        child.stdin.write(['begin',...lines,'commit',''].join('\n'));
        highest=policy.version;lastRaw=raw;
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
    await report(status===0?'paused':'degraded');
    if(status!==0) throw new Error('Agent007 WFP helper exited before successful shutdown.');
  }
}
void main().catch(error=>{console.error(error.message);process.exitCode=1;});
