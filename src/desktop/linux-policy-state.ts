import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readlink, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { nextPolicyFloor, parsePolicyFloor, type PolicyFloor } from './policy-floor';

async function takeLinuxLock(path:string,busy:string) {
  const lock=await open(path,constants.O_RDWR|constants.O_CREAT|constants.O_NOFOLLOW|constants.O_NONBLOCK,0o600);
  try {
    const info=await lock.stat();
    if(!info.isFile()||info.uid!==0||(info.mode&0o022)!==0) throw new Error('Invalid Agent007 lock file.');
    // The child shares the open file description. The watchdog keeps the lock until it closes this handle.
    const result=spawnSync('/usr/bin/flock',['--exclusive','--nonblock','3'],{
      stdio:['ignore','ignore','pipe',lock.fd],
    });
    if(result.error) throw result.error;
    if(result.status!==0) throw new Error(busy);
    return lock;
  } catch(error) {
    await lock.close();
    throw error;
  }
}

export function takeLinuxPolicyLock(path:string) {
  return takeLinuxLock(path,'Another Agent007 watchdog already holds this policy lock.');
}

export async function takeLinuxNamespaceLock() {
  const runtime='/run/agent007';
  const id=(await readlink('/proc/self/ns/net')).match(/^net:\[(\d+)\]$/)?.[1];
  if(!id) throw new Error('Unable to identify the current Linux network namespace.');
  await mkdir(runtime,{recursive:true,mode:0o755});
  const info=await lstat(runtime);
  if(!info.isDirectory()||info.uid!==0||(info.mode&0o022)!==0) {
    throw new Error('Use an Agent007 runtime directory writable only by root.');
  }
  return takeLinuxLock(join(runtime,`nft-${id}.lock`),
    'Another Agent007 operation owns this network namespace. Stop its watchdog before clearing rules.');
}

export async function readPolicyFile(path:string, limit:number, requireRoot:boolean) {
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const info=await file.stat();
    if(!info.isFile()||info.size>limit||requireRoot&&(info.uid!==0||(info.mode&0o022)!==0)) {
      throw new Error(requireRoot?'Expected a bounded, root-owned file without group or world write access.':'Expected a bounded regular file.');
    }
    const bytes=Buffer.allocUnsafe(limit+1);
    let position=0;
    while(position<bytes.length) {
      const result=await file.read(bytes,position,bytes.length-position,position);
      if(!result.bytesRead) break;
      position+=result.bytesRead;
    }
    if(position>limit) throw new Error('Policy input exceeded the size limit.');
    return bytes.subarray(0,position).toString('utf8');
  } finally {await file.close();}
}

export async function acceptLinuxPolicy(path:string, version:number, signedPayload:string) {
  let previous:PolicyFloor|undefined;
  try {
    previous=parsePolicyFloor(await readPolicyFile(path,512,true));
  } catch(error) {
    if((error as NodeJS.ErrnoException).code!=='ENOENT') throw error;
  }
  const next=nextPolicyFloor(previous,version,signedPayload);
  if(!next) return;
  const pending=path+'.'+randomUUID();
  const file=await open(pending,'wx',0o600);
  try {
    try {
      await file.writeFile(JSON.stringify(next));
      await file.sync();
    } finally {await file.close();}
    await rename(pending,path);
    const directory=await open(dirname(path),constants.O_RDONLY|constants.O_DIRECTORY);
    try {await directory.sync();} finally {await directory.close();}
  } catch(error) {
    await unlink(pending).catch(()=>{});
    throw error;
  }
}
