import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstat, readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { activeRules, verifyPolicy } from '../core/policy';

async function main() {
  const file = process.argv[2];
  if (process.platform !== 'win32' || !file) throw new Error('Usage on Windows: windows-filter POLICY');
  const key = process.env.AGENT007_POLICY_KEY ?? '';
  if (!key) throw new Error('Configure the trusted Agent007 policy public key.');
  const stop = new AbortController();
  for (const name of ['SIGTERM','SIGINT'] as const) process.once(name,()=>stop.abort());
  const child = spawn(join(__dirname,'agent007-wfp.exe'),[],{stdio:['pipe','inherit','inherit'],windowsHide:true});
  const spawnResult = once(child,'spawn');
  const stopped = new Promise<number|null>(resolve=>child.once('exit',code=>{stop.abort();resolve(code);}));
  await spawnResult;
  child.stdin.on('error',()=>stop.abort());
  let highest = 0;
  let lastRaw = '';
  try {
    while (!stop.signal.aborted) {
      try {
        const info = await lstat(file);
        if (!info.isFile() || info.size > 768_256) throw new Error('Invalid policy file.');
        const raw=await readFile(file,'utf8');
        const now = Date.now();
        const policy=await verifyPolicy(JSON.parse(raw),key,now);
        if(policy.version<highest || policy.version===highest && raw!==lastRaw) throw new Error('Policy replay rejected.');
        const lines=activeRules(policy,'ip',now).map(rule=>{
          if(!isIP(rule.target)||rule.target.includes('%')) throw new Error('Invalid native endpoint.');
          return `${rule.target} ${Math.min(rule.expiresAt,policy.expiresAt,now+45_000)}`;
        });
        child.stdin.write(['begin',...lines,'commit',''].join('\n'));
        highest=policy.version;lastRaw=raw;
      } catch {
        child.stdin.write('begin\ncommit\n');
        console.error('Agent007 WFP policy unavailable; dedicated endpoint rules cleared.');
      }
      await delay(15_000,undefined,{signal:stop.signal}).catch(()=>{});
    }
  } finally {
    child.stdin.end();
    const status = await stopped;
    if(status!==0) throw new Error('Agent007 WFP helper exited before successful shutdown.');
  }
}
void main().catch(error=>{console.error(error.message);process.exitCode=1;});
