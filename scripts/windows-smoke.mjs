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
const expiresAt=Date.now()+90_000;
const writePolicy=async(file,version,target='127.0.0.2')=>{
  const raw=Buffer.from(JSON.stringify({version,expiresAt,
    rules:[{kind:'ip',target,expiresAt,source:'isolated Windows test endpoint'}]}));
  await writeFile(file,JSON.stringify({payload:raw.toString('base64'),signature:sign(null,raw,privateKey).toString('base64')}));
};
const server=createServer((_request,response)=>{response.setHeader('Connection','close');response.end('fixture');});
server.listen(0,'0.0.0.0');
await once(server,'listening');
const port=server.address().port;
const connect=target=>fetch(`http://${target}:${port}/`,{signal:AbortSignal.timeout(1000)});
const supervisors=[];
function launch(file=path){
  const child=spawn(process.execPath,['dist/native/windows-filter.cjs',file],{
    env:{...process.env,AGENT007_POLICY_KEY:key,AGENT007_NATIVE_STATUS_FILE:status},stdio:['ignore','pipe','pipe'],
  });
  const supervisor={child,exit:once(child,'exit'),acknowledged:once(child.stdout,'data'),diagnostic:''};
  child.stderr.on('data',chunk=>{supervisor.diagnostic+=chunk.toString();});
  supervisors.push(supervisor);
  return supervisor;
}
async function applied(supervisor,state){
  const [line]=await Promise.race([supervisor.acknowledged,
    supervisor.exit.then(()=>{throw new Error(supervisor.diagnostic||'WFP supervisor exited early.');}),
    delay(5000,undefined,{ref:false}).then(()=>{throw new Error('WFP test helper did not acknowledge policy.');})]);
  assert.match(line.toString(),/transaction active/);
  assert.equal(JSON.parse(await readFile(status,'utf8')).state,state);
}
async function stop({child,exit}){
  if(child.exitCode===null&&child.signalCode===null) child.kill();
  await exit;
}
async function waitReachable(){
  for(let retry=0;;retry++) {
    try { assert.equal((await connect('127.0.0.2')).status,200);return; }
    catch(error){if(retry===12) throw error;await delay(250);}
  }
}
try{
  assert.equal((await connect('127.0.0.2')).status,200);
  await writePolicy(path,2);
  const first=launch();
  await applied(first,'active');
  const checkpoint=await readFile(path+'.accepted','utf8');
  assert.equal(JSON.parse(checkpoint).version,2);
  assert.equal((await connect('127.0.0.1')).status,200);
  await assert.rejects(connect('127.0.0.2'));

  const other=join(directory,'other.json');
  await writePolicy(other,3,'127.0.0.1');
  const competing=launch(other);
  assert.equal((await competing.exit)[0],1);
  assert.equal(JSON.parse(await readFile(status,'utf8')).state,'active');
  await assert.rejects(readFile(other+'.accepted'),{code:'ENOENT'});
  assert.equal((await connect('127.0.0.1')).status,200);
  await assert.rejects(connect('127.0.0.2'));
  await stop(first);
  await waitReachable();

  for(const version of [1,2]) {
    await writePolicy(path,version,'127.0.0.1');
    const replay=launch();
    await applied(replay,'degraded');
    assert.equal(await readFile(path+'.accepted','utf8'),checkpoint);
    assert.equal((await connect('127.0.0.1')).status,200);
    assert.equal((await connect('127.0.0.2')).status,200);
    await stop(replay);
    // An empty WFP session has no blocked endpoint to use as a teardown probe.
    await delay(250);
  }
  await writePolicy(path,3);
  const newer=launch();
  await applied(newer,'active');
  assert.equal(JSON.parse(await readFile(path+'.accepted','utf8')).version,3);
  await assert.rejects(connect('127.0.0.2'));
  await stop(newer);
  await waitReachable();
  console.log('Windows WFP smoke passed: signed blocking, allowed neighbor, ownership, persistent replay rejection and dynamic cleanup.');
} finally {
  await Promise.allSettled(supervisors.map(stop));
  server.closeAllConnections();
  await new Promise(done=>server.close(done));
  await rm(directory,{recursive:true,force:true});
}
