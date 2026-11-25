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
const nft = args=>execFileSync(path,args,{encoding:'utf8',stdio:['ignore','pipe','pipe']});
const dir=await mkdtemp(join(tmpdir(),'agent007-native-smoke-'));
const fixture=join(dir,'policy.json');
const status=join(dir,'status.json');
const readStatus=async()=>JSON.parse(await readFile(status,'utf8'));
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const key=publicKey.export({type:'spki',format:'der'}).toString('base64');
const ipv6='2001:db8::99';
const issue=async(version, until, targets=['127.0.0.2',ipv6])=>{
  const raw=Buffer.from(JSON.stringify({version,expiresAt:until+90_000,
    rules:targets.map(target=>({kind:'ip',target,expiresAt:until,source:'isolated network fixture'}))}));
  await writeFile(fixture,JSON.stringify({payload:raw.toString('base64'),
    signature:sign(null,raw,privateKey).toString('base64')}),{mode:0o600});
};
const makeServer=()=>createServer((_request,response)=>{
  response.setHeader('Connection','close');
  response.end('fixture');
});
const server=makeServer(), serverV6=makeServer();
function launch(){
  const helper=spawn(process.execPath,['dist/native/linux-filter.cjs','--watch',fixture],{
    env:{...process.env,AGENT007_POLICY_KEY:key,AGENT007_NATIVE_STATUS_FILE:status},stdio:['ignore','ignore','pipe'],
  });
  return {helper,exit:once(helper,'exit')};
}
async function ready(helper){
  const [notice]=await Promise.race([
    once(helper.stderr,'data'),
    delay(2500).then(()=>{throw new Error('Linux helper did not report ready.');}),
  ]);
  return notice.toString();
}
async function stop({helper,exit}){
  if(helper.exitCode===null&&helper.signalCode===null) helper.kill('SIGTERM');
  return (await exit)[0];
}
let current;
try {
  server.listen(0,'0.0.0.0');
  serverV6.listen({port:0,host:'::',ipv6Only:true});
  await Promise.all([once(server,'listening'),once(serverV6,'listening')]);
  const check=(host,port)=>fetch(`http://${host}:${port}`,{signal:AbortSignal.timeout(500)});
  const checkV4=host=>check(host,server.address().port);
  const checkV6=host=>check(`[${host}]`,serverV6.address().port);

  // Before adding any filters, prove the isolated namespace has both real destinations.
  assert.equal((await checkV4('127.0.0.2')).status,200);
  assert.equal((await checkV6(ipv6)).status,200);

  const expires=Date.now()+5000;
  await issue(2,expires);
  current=launch();
  assert.match(await ready(current.helper),/active/);
  assert.equal((await readStatus()).state,'active');
  const competing=launch();
  assert.match(await ready(competing.helper),/already holds this policy lock/);
  assert.equal((await competing.exit)[0],1);
  assert.equal((await checkV4('127.0.0.1')).status,200);
  assert.equal((await checkV6('::1')).status,200);
  await Promise.all([
    assert.rejects(checkV4('127.0.0.2'),{name:'TimeoutError'}),
    assert.rejects(checkV6(ipv6),{name:'TimeoutError'}),
  ]);

  // Simulate a kernel lease that remains in the set after the signed deadline.
  const v4Set=`drop_v4_${Math.floor(expires/1000)}`;
  const longLease=join(dir,'extend-fixture.nft');
  await writeFile(longLease,[
    `delete element inet agent007 ${v4Set} { 127.0.0.2 }`,
    `add element inet agent007 ${v4Set} { 127.0.0.2 timeout 30s }`,
    '',
  ].join('\n'));
  nft(['-f',longLease]);
  await delay(Math.max(0,expires+250-Date.now()));
  assert.match(nft(['get','element','inet','agent007',v4Set,'{','127.0.0.2','}']),/127\.0\.0\.2/);
  assert.equal((await checkV4('127.0.0.2')).status,200);
  assert.equal((await checkV6(ipv6)).status,200);
  assert.ok((await readStatus()).validUntil<=Date.now());
  assert.equal(await stop(current),0);
  assert.equal((await readStatus()).state,'paused');
  assert.throws(()=>nft(['list','table','inet','agent007']));

  // Older signed policies and altered payloads with the same version must fail after restart.
  for(const version of [1,2]){
    await issue(version,Date.now()+30_000);
    current=launch();
    assert.match(await ready(current.helper),/Policy replay rejected/);
    assert.equal((await readStatus()).state,'degraded');
    assert.throws(()=>nft(['list','table','inet','agent007']));
    assert.equal(await stop(current),0);
  }
  const crashLeaseEnds=Date.now()+3500;
  await issue(3,crashLeaseEnds,['127.0.0.2']);
  current=launch();
  assert.match(await ready(current.helper),/active/);
  await assert.rejects(checkV4('127.0.0.2'),{name:'TimeoutError'});
  assert.equal(current.helper.kill('SIGKILL'),true);
  assert.equal((await current.exit)[1],'SIGKILL');
  await delay(Math.max(0,crashLeaseEnds+250-Date.now()));
  assert.equal((await checkV4('127.0.0.2')).status,200);

  // Start with a newer empty policy to prove crash recovery releases the lock and cleans the old table.
  await issue(4,Date.now()+30_000,[]);
  current=launch();
  assert.match(await ready(current.helper),/active/);
  assert.equal((await readStatus()).state,'ready');
  assert.equal(await stop(current),0);
  assert.equal((await checkV4('127.0.0.2')).status,200);
  assert.throws(()=>nft(['list','table','inet','agent007']));
  console.log('Linux nftables smoke passed: IPv4/IPv6 blocking, wall-clock and crash expiry, allowed neighbors, watchdog lock, restart replay protection and recovery.');
} finally {
  if(current) await stop(current).catch(()=>{});
  for(const endpoint of [server,serverV6]) {
    endpoint.closeAllConnections();
    await new Promise(done=>endpoint.close(done));
  }
  await rm(dir,{recursive:true,force:true});
}
