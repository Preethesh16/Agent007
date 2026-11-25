import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { _electron, chromium } from 'playwright';

if(!process.argv[2]) throw new Error('Pass a locally built demo pilot archive.');
const archive=resolve(process.argv[2]);
const release=dirname(archive);
const sums=await readFile(join(release,'SHA256SUMS'));
const releaseKey=await readFile(join(release,'release-public.pem'));
const signature=await readFile(join(release,'SHA256SUMS.sig'));
assert.equal(verify(null,sums,releaseKey,signature),true);
assert.equal(verify(null,Buffer.concat([sums,Buffer.from('changed')]),releaseKey,signature),false);
const digest=createHash('sha256');
for await(const chunk of createReadStream(archive)) digest.update(chunk);
assert.equal(sums.toString(),`${digest.digest('hex')}  ${basename(archive)}\n`);

const temporary=await mkdtemp(join(tmpdir(),'agent007-pilot-check-'));
let desktop,browser;
try {
  execFileSync('tar',['--zstd','-xf',archive,'-C',temporary]);
  const policyPath=join(temporary,'demo-policy.json');
  const policy=await readFile(policyPath);
  const {payload}=JSON.parse(policy);
  const signedUrl=JSON.parse(Buffer.from(payload,'base64')).rules.find(rule=>rule.kind==='url').target;
  assert.equal(signedUrl,'https://verify.example/secure');
  desktop=await _electron.launch({executablePath:join(temporary,'desktop/launch-pilot.sh'),
    args:['--disable-gpu','--ozone-platform=x11'],env:{...process.env,XDG_CONFIG_HOME:join(temporary,'config'),AGENT007_POLICY_KEY:''}});
  const pet=await desktop.firstWindow();
  await pet.getByRole('button',{name:'Open Agent007'}).click();
  const opened=desktop.waitForEvent('window');
  await pet.getByRole('button',{name:'Full scanner'}).click();
  const window=await opened;
  await desktop.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},policyPath);
  await window.getByRole('button',{name:'Load signed policy'}).click();
  await window.getByText('Signed policy loaded for desktop checks.').waitFor();
  await window.locator('#text').fill(signedUrl);
  await window.getByRole('button',{name:'Check and open'}).click();
  await window.getByRole('heading',{name:'Verified threat'}).waitFor();
  assert.equal(await window.getByRole('button',{name:'Confirm and open'}).count(),0);

  const extension=join(temporary,'extension');
  const manifestPath=join(extension,'manifest.json');
  const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
  // Pregrant the isolated profile's host permissions for headless navigation tests.
  manifest.host_permissions=manifest.optional_host_permissions;
  await writeFile(manifestPath,JSON.stringify(manifest));
  browser=await chromium.launchPersistentContext(join(temporary,'profile'),{channel:'chromium',headless:true,
    args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`]});
  const worker=browser.serviceWorkers()[0]??await browser.waitForEvent('serviceworker');
  const popup=await browser.newPage();
  await popup.goto('chrome-extension://'+new URL(worker.url()).hostname+'/index.html');
  await popup.locator('#policy-file').setInputFiles(policyPath);
  await popup.getByText(/signed policy loaded/).waitFor();
  await popup.locator('#background').check();
  await popup.getByText(/1 verified URL rule/).waitFor();
  const target=await browser.newPage();
  await target.goto(signedUrl);
  await target.getByRole('heading',{name:'Agent007 blocked navigation'}).waitFor();
  await popup.locator('#background').uncheck();
  await target.getByRole('heading',{name:'No active Agent007 block'}).waitFor();
  console.log('Pilot archive passed: signature and checksum, extracted desktop trust, browser blocking and pause.');
} finally {
  await Promise.allSettled([desktop?.close(),browser?.close()]);
  await rm(temporary,{recursive:true,force:true});
}
