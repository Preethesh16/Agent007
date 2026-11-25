import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { lstat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { clearLinuxRules, linuxRules } from '../core/linux-policy';
import { nativeStatusPath, publishNativeStatus, type NativeState } from './native-status';
import { acceptLinuxPolicy, readPolicyFile, takeLinuxNamespaceLock, takeLinuxPolicyLock } from './linux-policy-state';
import { verifyPolicy, type SignedPolicy } from '../core/policy';

const [mode,file] = process.argv.slice(2);
const key = process.env.AGENT007_POLICY_KEY ?? '';
const statusPath = nativeStatusPath();
const report = (state: NativeState, until?: number) =>
  publishNativeStatus(statusPath,'linux',state,until).catch(()=>{});
const live = mode === '--watch' || mode === '--pause';
const nft = existsSync('/usr/sbin/nft') ? '/usr/sbin/nft' : '/usr/bin/nft';
const command = (args: string[]) => {
  const result = spawnSync(nft,args,{encoding:'utf8',timeout:3000,env:{PATH:'/usr/bin:/bin'}});
  if (result.status !== 0) {
    const reason=result.stderr?.split('\n')[0] || result.error?.message || result.signal || result.status;
    throw new Error('nftables command failed: '+reason);
  }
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
  if (mode === '--pause') {
    const lock=await takeLinuxNamespaceLock();
    try {pause();await report('paused');} finally {await lock.close();}
    return;
  }
  if (!file || !['--preview','--watch'].includes(mode)) throw new Error('Usage: linux-filter --preview POLICY | --watch POLICY | --pause');
  const load = async () => {
    const signed=JSON.parse(await readPolicyFile(file,768_256,live)) as SignedPolicy;
    const policy=await verifyPolicy(signed,key);
    return {signed,policy};
  };
  if (mode === '--preview') {process.stdout.write(linuxRules((await load()).policy,Date.now()).transaction);return;}
  const parent=await lstat(dirname(file));
  if(!parent.isDirectory()||parent.uid!==0||(parent.mode&0o022)!==0) {
    throw new Error('Use a policy directory owned and writable only by root.');
  }
  const floorPath=file+'.accepted';
  const namespaceLock=await takeLinuxNamespaceLock();
  const lock=await takeLinuxPolicyLock(file+'.lock').catch(async error=>{
    await namespaceLock.close();
    throw error;
  });
  const signal = new AbortController();
  for (const name of ['SIGTERM','SIGINT'] as const) process.once(name,()=>signal.abort());
  let lastNotice='';
  try {
    while (!signal.signal.aborted) {
      try {
        const {signed,policy} = await load();
        await acceptLinuxPolicy(floorPath,policy.version,signed.payload);
        const replace=hasTable();
        const {transaction,activeUntil}=linuxRules(policy,Date.now(),replace);
        run(transaction);
        await report(activeUntil?'active':'ready',activeUntil);
        if(lastNotice!=='active') console.error('Agent007 native protection active.');
        lastNotice='active';
      } catch (error) {
        try {pause();} catch { /* Endpoint leases expire if removal is not possible. */ }
        await report('degraded');
        if(lastNotice!=='degraded') console.error('Agent007 native protection degraded; current rules will expire.',(error as Error).message);
        lastNotice='degraded';
      }
      await delay(15_000,undefined,{signal:signal.signal}).catch(()=>{});
    }
  } finally {
    try {pause();await report('paused');}
    finally {
      try {await lock.close();} finally {await namespaceLock.close();}
    }
  }
}
void main().catch(error=>{console.error(error.message);process.exitCode=1;});
