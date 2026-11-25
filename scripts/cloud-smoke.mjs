import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { _electron } from 'playwright';

if(!process.argv[2]) throw new Error('Pass a packaged Agent007 executable.');
const scratch=await mkdtemp(join(tmpdir(),'agent007-cloud-smoke-'));
const privateMarker='private-invoice-fixture-924';
const text=`Urgent. Please update the bank account details for our next payment. ${privateMarker} https://invoice-fixture.example/?token=fixture-token`;
let desktop,server,heldReply;
const uploads=[];
let invalidReply=false;
try {
  const cert=join(scratch,'loopback.pem');
  const key=join(scratch,'loopback-key.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1','-subj','/CN=Agent007 test loopback',
    '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'});
  server=createServer({cert:await readFile(cert),key:await readFile(key)},async(req,res)=>{
    if(req.method!=='POST'||req.url!=='/explain') {res.writeHead(404).end();return;}
    const chunks=[];
    for await(const chunk of req) chunks.push(chunk);
    const payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    uploads.push(payload);
    const hold=heldReply;
    if(hold) {
      hold.arrived();
      await hold.release;
      res.once('finish',hold.flushed);
    }
    const finding=payload.evidence.find(item=>item.code==='payment_request');
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({evidenceIds:[finding?.id],action:invalidReply?'avoid_destination':'verify_payment'}));
  });
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  const origin=`https://127.0.0.1:${server.address().port}`;
  const env={...process.env,XDG_CONFIG_HOME:join(scratch,'config'),
    NODE_EXTRA_CA_CERTS:cert,AGENT007_CLOUD_ENDPOINT:origin+'/explain'};
  delete env.AGENT007_WEB_RISK_PORT;
  desktop=await _electron.launch({executablePath:resolve(process.argv[2]),args:['--disable-gpu','--ozone-platform=x11'],env});
  const pet=await desktop.firstWindow();
  await pet.getByRole('button',{name:'Open Agent007'}).click();
  const opened=desktop.waitForEvent('window');
  await pet.getByRole('button',{name:'Full scanner'}).click();
  const window=await opened;
  await window.locator('#kind').selectOption('email');
  const scan=async value=>{
    await window.locator('#text').fill(value);
    await window.getByRole('button',{name:'Check content'}).click();
    await window.waitForFunction(()=>!document.querySelector('#scan').hasAttribute('aria-busy'));
  };
  const panel=window.locator('#cloud-explanation');
  const paymentAdvice=window.getByText(/Confirm changed payment details/);
  const preview=async()=>{
    await panel.getByText('Preview optional cloud explanation',{exact:true}).click();
    await panel.getByText(`Send these coded findings once to ${origin}.`,{exact:true}).waitFor();
    const value=JSON.parse(await panel.locator('pre').textContent());
    assert.doesNotMatch(JSON.stringify(value),/private-invoice-fixture|invoice-fixture\.example|fixture-token/);
    assert.equal(value.action,'verify_payment');
    assert.ok(value.evidence.some(evidence=>evidence.code==='payment_request'));
    return value;
  };
  const send=panel.getByRole('button',{name:'Send once and explain'});

  await scan(text);
  await paymentAdvice.waitFor();
  await preview();
  await panel.getByRole('button',{name:'Keep local result'}).click();
  await panel.waitFor({state:'hidden'});
  await paymentAdvice.waitFor();
  assert.equal(uploads.length,0);

  const stale=await window.evaluate(async text=>{
    return (await window.agent007.scan({kind:'email',text},false)).cloud.code;
  },text);
  await scan(text);
  await assert.rejects(window.evaluate(code=>window.agent007.explainCloud(code),stale),/Run a current manual scan first/);
  assert.equal(uploads.length,0);
  const displayed=await preview();
  await send.click();
  await window.getByText('Model reviewed the highlighted findings.').waitFor();
  await paymentAdvice.waitFor();
  assert.deepEqual(uploads,[displayed]);

  invalidReply=true;
  await scan(text);
  await preview();
  await send.click();
  await panel.getByText('Cloud explanation unavailable. Showing the existing findings.').waitFor();
  await paymentAdvice.waitFor();
  assert.equal(await window.getByText('Model reviewed the highlighted findings.').count(),0);
  invalidReply=false;

  let arrived,release,flushed;
  const received=new Promise(resolve=>{arrived=resolve;});
  const finished=new Promise(resolve=>{flushed=resolve;});
  heldReply={arrived,flushed,release:new Promise(resolve=>{release=resolve;})};
  try {
    await scan(text);
    await preview();
    await send.click();
    await Promise.race([received,sleep(3000,undefined,{ref:false}).then(()=>{throw new Error('No HTTPS explanation request arrived.');})]);
    await scan('The meeting was moved to Tuesday.');
    await window.getByRole('heading',{name:/No clear indicators/}).waitFor();
    release();
    await Promise.race([finished,sleep(3000,undefined,{ref:false}).then(()=>{throw new Error('Held HTTPS response did not finish.');})]);
    await sleep(250);
  } finally {release();heldReply=undefined;}
  assert.equal(await window.getByRole('heading',{name:/No clear indicators/}).count(),1);
  assert.equal(await window.getByText('Model reviewed the highlighted findings.').count(),0);
  assert.equal(uploads.length,3);
  console.log('Cloud smoke passed: trusted HTTPS, consent and payload equality, stale ticket rejection and verdict isolation.');
} finally {
  await desktop?.close();
  if(server) await new Promise(resolve=>server.close(resolve));
  await rm(scratch,{recursive:true,force:true});
}
