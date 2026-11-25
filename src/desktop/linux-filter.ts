import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lstat, readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { clearLinuxRules, linuxRules } from '../core/linux-policy';
import { nativeStatusPath, publishNativeStatus, type NativeState } from './native-status';
import { activeRules, verifyPolicy } from '../core/policy';

const [mode,file] = process.argv.slice(2);
const key = process.env.AGENT007_POLICY_KEY ?? '';
const statusPath = nativeStatusPath();
const report = (state: NativeState, until?: number) =>
  publishNativeStatus(statusPath,'linux',state,until).catch(()=>{});
const live = mode === '--watch' || mode === '--pause';
const nft = existsSync('/usr/sbin/nft') ? '/usr/sbin/nft' : '/usr/bin/nft';
const command = (args: string[]) => {
  const result = spawnSync(nft,args,{encoding:'utf8',timeout:3000,env:{PATH:'/usr/bin:/bin'}});
  if (result.status !== 0) throw new Error('nftables command failed: '+(result.stderr?.split('\n')[0] || result.error?.message || result.status));
  return result.stdout;
};
const run = (rules: string) => {
  const directory=mkdtempSync('/tmp/agent007-nft-');
  try {
    const file=join(directory,'transaction.nft');
    writeFileSync(file,rules,{mode:0o600});
    command(['-f',file]);
  } finally {rmSync(directory,{recursive:true,force:true});}
};
const hasTable = () => {
  const {nftables} = JSON.parse(command(['-j','list','tables'])) as
    {nftables:{table?:{family:string;name:string}}[]};
  return nftables.some(x=>x.table?.family==='inet' && x.table?.name==='agent007');
};
const pause = () => { if(hasTable()) run(clearLinuxRules); };
async function main() {
  if (process.platform !== 'linux' || live && process.getuid?.() !== 0) {
    throw new Error('Live Agent007 filters require a Linux administrator.');
  }
  if (mode === '--pause') {pause();await report('paused');return;}
  if (!file || !['--preview','--watch'].includes(mode)) throw new Error('Usage: linux-filter --preview POLICY | --watch POLICY | --pause');
  const load = async () => {
    const info = await lstat(file);
    if (!info.isFile() || info.size > 768_256 || live && (info.uid!==0 || (info.mode&0o022)!==0)) {
      throw new Error('Use a bounded, regular policy file owned and writable only by root.');
    }
    const raw = await readFile(file,'utf8');
    return {raw, policy:await verifyPolicy(JSON.parse(raw),key)};
  };
  if (mode === '--preview') {process.stdout.write(linuxRules((await load()).policy,Date.now()));return;}
  const signal = new AbortController();
  for (const name of ['SIGTERM','SIGINT'] as const) process.once(name,()=>signal.abort());
  let version=0, lastPolicy='', lastNotice='';
  try {
    while (!signal.signal.aborted) {
      try {
        const {raw,policy} = await load();
        if (policy.version<version || policy.version===version && raw!==lastPolicy) throw new Error('Policy replay rejected.');
        const now=Date.now();
        run(linuxRules(policy,now,hasTable()));
        const endpoints=activeRules(policy,'ip',now);
        await report(endpoints.length?'active':'ready',Math.min(now+45_000,Math.max(...endpoints.map(r=>r.expiresAt))));
        version=policy.version; lastPolicy=raw;
        if(lastNotice!=='active') console.error('Agent007 native protection active.');
        lastNotice='active';
      } catch (error) {
        try {pause();} catch { /* Endpoint leases expire if removal is not possible. */ }
        if(lastNotice!=='degraded') console.error('Agent007 native protection degraded; current rules will expire.',(error as Error).message);
        lastNotice='degraded';
        await report('degraded');
      }
      await delay(15_000,undefined,{signal:signal.signal}).catch(()=>{});
    }
  } finally {pause();await report('paused');}
}
void main().catch(error=>{console.error(error.message);process.exitCode=1;});
