import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { publishNativeStatus, readNativeStatus } from '../src/desktop/native-status';

test('native status requires a fresh report from the current platform',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'agent007-status-'));
  const file=join(directory,'status.json');
  try {
    assert.equal(await readNativeStatus(undefined,'linux'),'unconfigured');
    assert.equal(await readNativeStatus(file,'linux'),'unavailable');
    await publishNativeStatus(file,'linux','active',Date.now()+8000);
    assert.equal(await readNativeStatus(file,'linux'),'active');
    assert.equal(await readNativeStatus(file,'win32'),'unavailable');
    const now=Date.now();
    await writeFile(file,JSON.stringify({schema:1,platform:'linux',state:'active',reportedAt:now-1000,validUntil:now-1}));
    assert.equal(await readNativeStatus(file,'linux'),'unavailable');
    await publishNativeStatus(file,'linux','active',Date.now()-1);
    assert.equal(await readNativeStatus(file,'linux'),'ready');
    await publishNativeStatus(file,'linux','degraded');
    assert.equal(await readNativeStatus(file,'linux'),'degraded');
    await publishNativeStatus(file,'linux','paused');
    assert.equal(await readNativeStatus(file,'linux'),'paused');
  } finally {await rm(directory,{recursive:true,force:true});}
});
