import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

if(process.platform!=='win32') throw new Error('This smoke test requires an isolated Windows machine with administrator access.');
const directory=await mkdtemp(join(tmpdir(),'agent007-wfp-smoke-'));
const path=join(directory,'signed.json');
const status=join(directory,'status.json');
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const key=publicKey.export({type:'spki',format:'der'}).toString('base64');
const expiresAt=Date.now()+12_000;
const raw=Buffer.from(JSON.stringify({version:1,expiresAt:expiresAt+20_000,
  rules:[{kind:'ip',target:'127.0.0.2',expiresAt,source:'isolated Windows test endpoint'}]}));
await writeFile(path,JSON.stringify({payload:raw.toString('base64'),signature:sign(null,raw,privateKey).toString('base64')}));
const server=createServer((_request,response)=>{response.setHeader('Connection','close');response.end('fixture');});
server.listen(0,'0.0.0.0');
await once(server,'listening');
const port=server.address().port;
const connect=target=>fetch(`http://${target}:${port}/`,{signal:AbortSignal.timeout(1000)});
let child;
try{
  assert.equal((await connect('127.0.0.2')).status,200);
  child=spawn(process.execPath,['dist/native/windows-filter.cjs',path],{
    env:{...process.env,AGENT007_POLICY_KEY:key,AGENT007_NATIVE_STATUS_FILE:status},stdio:['ignore','pipe','pipe'],
  });
  const result=await Promise.race([
    once(child.stdout,'data').then(([message])=>message.toString()),
    once(child.stderr,'data').then(([message])=>message.toString()),
    delay(5000).then(()=>{throw new Error('WFP test helper did not activate.');}),
  ]);
  assert.match(result,/transaction active/);
  assert.equal(JSON.parse(await readFile(status,'utf8')).state,'active');
  assert.equal((await connect('127.0.0.1')).status,200);
  await assert.rejects(connect('127.0.0.2'));
  const exit=once(child,'exit');
  child.kill();
  await exit;
  for(let retry=0;;retry++) {
    try { assert.equal((await connect('127.0.0.2')).status,200);break; }
    catch(error){if(retry===12) throw error;await delay(250);}
  }
  console.log('Windows WFP smoke passed: signed endpoint block, allowed neighbor and dynamic session teardown.');
} finally {
  if(child?.exitCode===null&&child.signalCode===null) child.kill();
  server.closeAllConnections();
  await new Promise(done=>server.close(done));
  await rm(directory,{recursive:true,force:true});
}
