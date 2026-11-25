import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const path = existsSync('/usr/sbin/nft') ? '/usr/sbin/nft' : '/usr/bin/nft';
function nft(args){return execFileSync(path,args,{encoding:'utf8',stdio:['ignore','pipe','pipe']});}
const dir=await mkdtemp(join(tmpdir(),'agent007-native-smoke-'));
const fixture=join(dir,'policy.json');
const status=join(dir,'status.json');
const readStatus=async()=>JSON.parse(await readFile(status,'utf8'));
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const key=publicKey.export({type:'spki',format:'der'}).toString('base64');
const now=Date.now();
const raw=Buffer.from(JSON.stringify({version:1,expiresAt:now+30_000,rules:[
  {kind:'ip',target:'127.0.0.2',expiresAt:now+3700,source:'isolated network fixture'},
  {kind:'ip',target:'2001:db8::99',expiresAt:now+3700,source:'isolated network fixture'},
]}));
await writeFile(fixture,JSON.stringify({payload:raw.toString('base64'),signature:sign(null,raw,privateKey).toString('base64')}),{mode:0o600});
const server=createServer((_request,response)=>response.end('fixture'));
server.listen(0,'0.0.0.0');
await once(server,'listening');
const port=server.address().port;
const check=host=>fetch(`http://${host}:${port}`,{signal:AbortSignal.timeout(500)});
const helper=spawn(process.execPath,['dist/native/linux-filter.cjs','--watch',fixture],{
  env:{...process.env,AGENT007_POLICY_KEY:key,AGENT007_NATIVE_STATUS_FILE:status},stdio:['ignore','ignore','pipe'],
});
try {
  const [notice]=await Promise.race([
    once(helper.stderr,'data'),
    delay(2500).then(()=>{throw new Error('Linux helper did not report ready.');}),
  ]);
  assert.match(notice.toString(),/active/);
  assert.equal((await readStatus()).state,'active');
  assert.match(nft(['list','table','inet','agent007']),/2001:db8::99/);
  assert.equal((await check('127.0.0.1')).status,200);
  await assert.rejects(check('127.0.0.2'),{name:'TimeoutError'});
  await delay(Math.max(0, now+4000-Date.now()));
  assert.equal((await check('127.0.0.2')).status,200);
  assert.ok((await readStatus()).validUntil<=Date.now());
  const finished=once(helper,'exit');
  helper.kill('SIGTERM');
  assert.equal((await finished)[0],0);
  assert.equal((await readStatus()).state,'paused');
  assert.throws(()=>nft(['list','table','inet','agent007']));
  console.log('Linux nftables smoke passed: signed active rule, allowed neighbor, expiry and graceful teardown.');
} finally {
  if(helper.exitCode===null&&helper.signalCode===null) helper.kill('SIGTERM');
  server.closeAllConnections();
  await new Promise(done=>server.close(done));
  await rm(dir,{recursive:true,force:true});
}
