import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, webcrypto } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verifyPolicy, type Policy } from '../src/core/policy';

test('operator can sign a pilot policy that the app verifies and cannot overwrite it',async()=>{
  if(!globalThis.crypto) Object.defineProperty(globalThis,'crypto',{value:webcrypto});
  const dir=await mkdtemp(join(tmpdir(),'agent007-signer-'));
  try {
    const {privateKey}=generateKeyPairSync('ed25519');
    const key=join(dir,'private.pem'), input=join(dir,'policy.json'), output=join(dir,'signed.json');
    await writeFile(key,privateKey.export({type:'pkcs8',format:'pem'}));
    const now=Date.now();
    const policy:Policy={version:now,expiresAt:now+60_000,rules:[
      {kind:'ip',target:'192.0.2.200',expiresAt:now+60_000,source:'dedicated test endpoint'},
    ]};
    await writeFile(input,JSON.stringify(policy));
    const run=()=>spawnSync(process.execPath,['--import','tsx','scripts/sign-policy.ts',input,key,output],{encoding:'utf8'});
    const signed=run();
    assert.equal(signed.status,0,signed.stderr);
    const bytes=await readFile(output,'utf8');
    assert.deepEqual(await verifyPolicy(JSON.parse(bytes),signed.stdout.trim()),policy);
    assert.notEqual(run().status,0);
    assert.equal(await readFile(output,'utf8'),bytes);
    policy.rules[0].target='dead:beef';
    await writeFile(input,JSON.stringify(policy));
    assert.match(run().stderr,/individual IPv4 or IPv6/);
  } finally {await rm(dir,{recursive:true,force:true});}
});
