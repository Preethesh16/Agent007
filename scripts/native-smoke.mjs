import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readlinkSync } from 'node:fs';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as createHttpsServer, get } from 'node:https';
import { connect, createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const namespace=readlinkSync('/proc/self/ns/net');
const mounts=readlinkSync('/proc/self/ns/mnt');
const [mode,parentNamespace,parentMounts]=process.argv.slice(2);
if(!mode){
  const flags=process.getuid()===0?[]:['--user','--map-root-user'];
  execFileSync('unshare',[...flags,'--mount','--propagation','private','--net','--',process.execPath,fileURLToPath(import.meta.url),
    '--network-fixture',namespace,mounts],{stdio:'inherit'});
  process.exit(0);
}
assert.ok(mode==='--network-fixture'&&parentNamespace&&namespace!==parentNamespace&&parentMounts&&mounts!==parentMounts,
  'Separate Linux test network and mount namespaces are required.');
execFileSync('mount',['-t','tmpfs','-o','mode=0755,size=4m','tmpfs','/run']);

const ipv6='2001:db8::99';
execFileSync('ip',['link','set','lo','up']);
execFileSync('ip',['-6','addr','add',`${ipv6}/128`,'dev','lo','nodad']);

const path = existsSync('/usr/sbin/nft') ? '/usr/sbin/nft' : '/usr/bin/nft';
const nft = args=>execFileSync(path,args,{encoding:'utf8',stdio:['ignore','pipe','pipe']});
const dir=await mkdtemp(join(tmpdir(),'agent007-native-smoke-'));
const fixture=join(dir,'policy.json');
const status=join(dir,'status.json');
const readStatus=async()=>JSON.parse(await readFile(status,'utf8'));
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const key=publicKey.export({type:'spki',format:'der'}).toString('base64');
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
const echoSockets=new Set();
const receivedEcho=[];
const echo=createTcpServer(socket=>{
  echoSockets.add(socket);
  socket.on('data',data=>{
    receivedEcho.push(data);
    socket.write(data);
  });
  socket.once('close',()=>echoSockets.delete(socket));
});
const dnsType='application/dns-message';
const question=Buffer.from('\x08agent007\x04test\x00\x00\x01\x00\x01','latin1');
const dnsQuery=Buffer.concat([Buffer.from('000001000001000000000000','hex'),question]);
const dnsAnswer=Buffer.concat([
  Buffer.from('000081800001000100000000','hex'),question,
  Buffer.from('c00c000100010000003c0004','hex'),Buffer.from([127,0,0,2]),
]);
let doh, existing;
async function startDohFixture(){
  const privateKeyPath=join(dir,'doh-key.pem'), certificatePath=join(dir,'doh-certificate.pem');
  execFileSync('openssl',['req','-x509','-newkey','ed25519','-noenc','-days','1','-subj','/CN=Agent007 test resolver',
    '-addext','subjectAltName=IP:127.0.0.1','-keyout',privateKeyPath,'-out',certificatePath],{stdio:'pipe'});
  const [key,cert]=await Promise.all([readFile(privateKeyPath),readFile(certificatePath)]);
  const queryPath='/dns-query?dns='+dnsQuery.toString('base64url');
  doh=createHttpsServer({key,cert},(request,response)=>{
    if(request.method!=='GET'||request.url!==queryPath||request.headers.accept!==dnsType){
      response.writeHead(400).end();
      return;
    }
    response.writeHead(200,{'Content-Type':dnsType,'Connection':'close'}).end(dnsAnswer);
  });
  doh.listen(0,'127.0.0.1');
  await once(doh,'listening');
  const resolver=`https://127.0.0.1:${doh.address().port}${queryPath}`;
  return ()=>new Promise((resolve,reject)=>{
    const request=get(resolver,{ca:cert,headers:{Accept:dnsType},signal:AbortSignal.timeout(1000)},async response=>{
      try {
        assert.equal(response.statusCode,200);
        assert.equal(response.headers['content-type'],dnsType);
        const chunks=[];
        for await(const chunk of response) chunks.push(chunk);
        const answer=Buffer.concat(chunks);
        assert.deepEqual(answer,dnsAnswer);
        resolve([...answer.subarray(-4)].join('.'));
      } catch(error) {reject(error);}
    });
    request.on('error',reject);
  });
}
const helperEnv={...process.env,AGENT007_POLICY_KEY:key,AGENT007_NATIVE_STATUS_FILE:status};
function launch(policy=fixture){
  const helper=spawn(process.execPath,['dist/native/linux-filter.cjs','--watch',policy],{
    env:helperEnv,stdio:['ignore','ignore','pipe'],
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
  echo.listen(0,'127.0.0.2');
  const [resolveFixture]=await Promise.all([startDohFixture(),once(server,'listening'),
    once(serverV6,'listening'),once(echo,'listening')]);
  const check=(host,port)=>fetch(`http://${host}:${port}`,{signal:AbortSignal.timeout(500)});
  const checkV4=host=>check(host,server.address().port);
  const checkV6=host=>check(`[${host}]`,serverV6.address().port);

  // Before adding any filters, prove the isolated namespace has both real destinations.
  assert.equal((await checkV4('127.0.0.2')).status,200);
  assert.equal((await checkV6(ipv6)).status,200);
  const resolved=await resolveFixture();
  assert.equal(resolved,'127.0.0.2');
  existing=connect({host:resolved,port:echo.address().port});
  await once(existing,'connect',{signal:AbortSignal.timeout(1000)});
  const reflected=once(existing,'data',{signal:AbortSignal.timeout(1000)});
  existing.write('existing fixture');
  assert.equal((await reflected)[0].toString(),'existing fixture');

  const expires=Date.now()+7000;
  await issue(2,expires);
  current=launch();
  assert.match(await ready(current.helper),/active/);
  assert.equal((await readStatus()).state,'active');
  const alternate=join(dir,'other-policy.json');
  await writeFile(alternate,await readFile(fixture),{mode:0o600});
  const competing=launch(alternate);
  assert.match(await ready(competing.helper),/owns this network namespace/);
  assert.equal((await competing.exit)[0],1);
  const pauseArgs=['dist/native/linux-filter.cjs','--pause'];
  assert.throws(()=>execFileSync(process.execPath,pauseArgs,{env:helperEnv,stdio:'pipe'}),error=>{
    assert.equal(error.status,1);
    assert.match(error.stderr.toString(),/owns this network namespace/);
    return true;
  });
  execFileSync('unshare',['--net','--',process.execPath,...pauseArgs],{
    env:{...helperEnv,AGENT007_NATIVE_STATUS_FILE:join(dir,'neighbor-status.json')},stdio:'pipe',
  });
  assert.equal((await readStatus()).state,'active');
  assert.equal((await checkV4('127.0.0.1')).status,200);
  assert.equal((await checkV6('::1')).status,200);
  const resolvedDuringBlock=await resolveFixture();
  assert.equal(resolvedDuringBlock,resolved);
  const noEcho=assert.rejects(once(existing,'data',{signal:AbortSignal.timeout(500)}),{name:'AbortError'});
  existing.write('traffic after policy');
  await Promise.all([
    noEcho,
    assert.rejects(checkV4(resolvedDuringBlock),{name:'TimeoutError'}),
    assert.rejects(checkV6(ipv6),{name:'TimeoutError'}),
  ]);
  assert.equal(Buffer.concat(receivedEcho).toString(),'existing fixture');
  existing.destroy();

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
  execFileSync(process.execPath,pauseArgs,{env:helperEnv,stdio:'pipe'});
  assert.equal((await readStatus()).state,'paused');
  assert.throws(()=>nft(['list','table','inet','agent007']));

  // Start with a newer empty policy to prove crash recovery releases the lock and cleans the old table.
  await issue(4,Date.now()+30_000,[]);
  current=launch();
  assert.match(await ready(current.helper),/active/);
  assert.equal((await readStatus()).state,'ready');
  assert.equal(await stop(current),0);
  assert.equal((await checkV4('127.0.0.2')).status,200);
  assert.throws(()=>nft(['list','table','inet','agent007']));
  console.log('Linux nftables smoke passed: IPv4/IPv6 blocking, established TCP, encrypted DNS, wall-clock and crash expiry, watchdog lock and restart recovery.');
} finally {
  if(current) await stop(current).catch(()=>{});
  existing?.destroy();
  for(const socket of echoSockets) socket.destroy();
  await new Promise(done=>echo.close(done));
  for(const endpoint of [server,serverV6,doh].filter(Boolean)) {
    endpoint.closeAllConnections();
    await new Promise(done=>endpoint.close(done));
  }
  await rm(dir,{recursive:true,force:true});
}
