import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { readlinkSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script=fileURLToPath(import.meta.url);
const [mode,parentNamespace,parentMounts]=process.argv.slice(2);
const namespace=readlinkSync('/proc/self/ns/net');
const mounts=readlinkSync('/proc/self/ns/mnt');
const underlay=['192.0.2.1','192.0.2.2'];
const tunnel=['198.51.100.1','198.51.100.2'];
const listenPorts=['51941','51942'];
const iface='agentwg0';

function command(program,args,input){
  return execFileSync(program,args,{input,encoding:'utf8',timeout:4000,stdio:['pipe','pipe','pipe']});
}
function timeoutEvent(emitter,event){
  const signal=AbortSignal.timeout(4000);
  return once(emitter,event,{signal});
}
async function listening(server,address){
  server.listen(0,address);
  await timeoutEvent(server,'listening');
  return server.address().port;
}
const fetchFixture=(address,port)=>fetch('http://'+address+':'+port+'/fixture',{signal:AbortSignal.timeout(1200)});

async function peerFixture(){
  process.send('namespace ready');
  await timeoutEvent(process,'message');
  const destination=createServer((_request,response)=>{
    response.setHeader('Connection','close');
    response.end('isolated pilot destination');
  });
  const port=await listening(destination,tunnel[1]);
  // This relay accepts a single fixture path and connects only to this namespace's fixture.
  const relay=createServer(async(request,response)=>{
    if(request.url!=='/fixture'){response.writeHead(404).end();return;}
    try{response.end(await (await fetchFixture(tunnel[1],port)).text());}
    catch{response.writeHead(502).end();}
  });
  process.send({port,relay:await listening(relay,underlay[1])});
}

async function routingTest(){
  const scratch=await mkdtemp(join(tmpdir(),'agent007-routing-'));
  const peer=spawn('unshare',['--net','--',process.execPath,script,'--peer',namespace],{
    stdio:['ignore','ignore','inherit','ipc'],
  });
  const peerExit=once(peer,'exit');
  let watcher;
  let watcherExit;
  try{
    const [ready]=await timeoutEvent(peer,'message');
    assert.equal(ready,'namespace ready');
    const inPeer=(program,args,input)=>command('nsenter',['--target',String(peer.pid),'--net','--',program,...args],input);
    command('ip',['link','add','name','pilotedge','type','veth','peer','name','pilotpeer','netns',String(peer.pid)]);
    const keys=underlay.map(()=>{
      const privateKey=command('wg',['genkey']);
      return {privateKey,publicKey:command('wg',['pubkey'],privateKey).trim()};
    });
    for(const [index,execute,edge] of [[0,command,'pilotedge'],[1,inPeer,'pilotpeer']]){
      const other=1-index;
      const keyFile=join(scratch,'peer-'+index+'.key');
      await writeFile(keyFile,keys[index].privateKey,{mode:0o600});
      execute('ip',['link','set','lo','up']);
      execute('ip',['addr','add',underlay[index]+'/30','dev',edge]);
      execute('ip',['link','set',edge,'up']);
      execute('ip',['link','add','name',iface,'type','wireguard']);
      execute('ip',['addr','add',tunnel[index]+'/30','dev',iface]);
      execute('wg',['set',iface,'listen-port',listenPorts[index],'private-key',keyFile,
        'peer',keys[other].publicKey,'allowed-ips',tunnel[other]+'/32',
        'endpoint',underlay[other]+':'+listenPorts[other]]);
      execute('ip',['link','set',iface,'up']);
    }
    const listeningPeer=timeoutEvent(peer,'message');
    peer.send('start fixtures');
    const [{port,relay}]=await listeningPeer;
    const direct=()=>fetchFixture(tunnel[1],port);
    const fromRelay=()=>fetchFixture(underlay[1],relay);
    assert.match(command('ip',['route','get',tunnel[1]]),/dev agentwg0\b/);
    assert.equal(await (await direct()).text(),'isolated pilot destination');
    assert.equal(await (await fromRelay()).text(),'isolated pilot destination');
    const policyFile=join(scratch,'policy.json');
    const statusFile=join(scratch,'status.json');
    const expiresAt=Date.now()+60_000;
    const raw=Buffer.from(JSON.stringify({version:1,expiresAt,
      rules:[{kind:'ip',target:tunnel[1],expiresAt,source:'isolated WireGuard fixture'}]}));
    const {privateKey,publicKey}=generateKeyPairSync('ed25519');
    await writeFile(policyFile,JSON.stringify({payload:raw.toString('base64'),
      signature:sign(null,raw,privateKey).toString('base64')}),{mode:0o600});
    const fixtureRules=join(scratch,'fixture.nft');
    await writeFile(fixtureRules,[
      'add table inet pilot_other_firewall',
      'add counter inet pilot_other_firewall fixture_counter',
      'add chain inet pilot_other_firewall output { type filter hook output priority 10; policy accept; }',
      'add rule inet pilot_other_firewall output ip daddr 192.0.2.2 counter name fixture_counter',
      '',
    ].join('\n'));
    command('nft',['-f',fixtureRules]);
    watcher=spawn(process.execPath,['dist/native/linux-filter.cjs','--watch',policyFile],{
      env:{...process.env,AGENT007_POLICY_KEY:publicKey.export({type:'spki',format:'der'}).toString('base64'),
        AGENT007_NATIVE_STATUS_FILE:statusFile},stdio:['ignore','ignore','pipe'],
    });
    watcherExit=once(watcher,'exit');
    const [notice]=await timeoutEvent(watcher.stderr,'data');
    assert.match(notice.toString(),/active/);
    assert.equal(JSON.parse(await readFile(statusFile,'utf8')).state,'active');
    await assert.rejects(direct(),{name:'TimeoutError'});
    assert.equal(await (await fromRelay()).text(),'isolated pilot destination');
    assert.match(command('nft',['list','counter','inet','pilot_other_firewall','fixture_counter']),/packets [1-9]/);
    watcher.kill('SIGTERM');
    assert.equal((await watcherExit)[0],0);
    assert.equal(JSON.parse(await readFile(statusFile,'utf8')).state,'paused');
    assert.equal(await (await direct()).text(),'isolated pilot destination');
    assert.match(command('nft',['list','counter','inet','pilot_other_firewall','fixture_counter']),/packets [1-9]/);
    console.log('Linux routing smoke passed: WireGuard destination block, independent peer relay reachability and firewall coexistence.');
  } finally {
    if(watcher?.exitCode===null && watcher.signalCode===null) watcher.kill('SIGTERM');
    if(watcherExit) await watcherExit.catch(()=>{});
    if(peer.exitCode===null && peer.signalCode===null) peer.kill('SIGTERM');
    await peerExit.catch(()=>{});
    await rm(scratch,{recursive:true,force:true});
  }
}

if(!mode){
  const flags=process.getuid()===0?[]:['--user','--map-root-user'];
  execFileSync('unshare',[...flags,'--mount','--propagation','private','--net','--',process.execPath,script,'--test',namespace,mounts],{stdio:'inherit'});
} else {
  assert.ok(parentNamespace&&namespace!==parentNamespace,'A separate Linux test network namespace is required.');
  if(mode==='--peer') await peerFixture();
  else if(mode==='--test') {
    assert.ok(parentMounts&&mounts!==parentMounts,'A separate Linux test mount namespace is required.');
    command('mount',['-t','tmpfs','-o','mode=0755,size=4m','tmpfs','/run']);
    await routingTest();
  }
  else throw new Error('Unknown routing smoke mode.');
}
