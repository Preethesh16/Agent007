import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, cp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { _electron, chromium } from 'playwright';

const temporary = await mkdtemp(join(tmpdir(),'agent007-smoke-'));
const server = createServer((_req,res)=>{
  res.setHeader('content-type','text/html');
  res.end('<!doctype html><title>Demo Bank</title><h1>Demo Bank verify account</h1><form><input type="password" value="fixture-secret-740"></form>');
});
await new Promise((done,reject)=>{
  server.once('error',reject);
  server.listen(0,'127.0.0.1',done);
});
const origin='http://127.0.0.1:'+server.address().port;
const url=origin+'/verified';
const expiresAt=Date.now()+180_000;
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const key=publicKey.export({type:'spki',format:'der'}).toString('base64');
const raw=Buffer.from(JSON.stringify({version:1,expiresAt,rules:[{kind:'url',target:url,expiresAt,source:'local smoke fixture'}]}));
const envelope={payload:raw.toString('base64'),signature:sign(null,raw,privateKey).toString('base64')};
const fixturePath=join(temporary,'signed-policy.json');
await writeFile(fixturePath,JSON.stringify(envelope));
let electron,browser;
try {
  execFileSync(process.execPath,['scripts/build.mjs'],{env:process.env,stdio:'inherit'});
  let browserTest;
  if(process.argv.includes('--browser-only') || !process.argv.includes('--desktop-only')){
    browserTest=async()=>{
      const extension=join(temporary,'extension');
      await cp('dist/extension',extension,{recursive:true});
      const manifestPath=join(extension,'manifest.json');
      const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
      // Pre-grant host permissions in the isolated profile to exercise the worker's background path.
      manifest.host_permissions=manifest.optional_host_permissions;
      await writeFile(manifestPath,JSON.stringify(manifest));
      await execBrowser(extension,manifest.background.service_worker);
    };
  }
  async function execBrowser(extension,name){
    const builtWorker=join(extension,name);
    // The production build accepts this public key at build time; rebuild a fixture-bound copy.
    execFileSync(process.execPath,['scripts/build.mjs'],{env:{...process.env,AGENT007_POLICY_KEY:key},stdio:'inherit'});
    const workerCode=await readFile('dist/extension/'+name,'utf8');
    await writeFile(builtWorker,workerCode);
    browser=await chromium.launchPersistentContext(join(temporary,'chrome'),{channel:'chromium',headless:true,
      args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`]});
    const worker=browser.serviceWorkers()[0]??await browser.waitForEvent('serviceworker');
    const id=new URL(worker.url()).hostname;
    const popup=await browser.newPage();
    await popup.goto('chrome-extension://'+id+'/index.html');
    await popup.locator('#kind').selectOption('sms');
    await popup.locator('#text').fill('Urgent! Demo Bank, verify your account immediately at https://lookalike.example/');
    await popup.locator('#scan').click();
    await popup.getByRole('heading',{name:/Suspicious/}).waitFor();
    await popup.locator('#policy-file').setInputFiles(fixturePath);
    await popup.getByText(/signed policy loaded/).waitFor();
    await popup.locator('#background').check();
    await popup.getByText(/1 verified URL rule/).waitFor();
    const target=await browser.newPage();
    await target.goto(origin+'/other');
    const idAndResult=await worker.evaluate(async fixtureOrigin=>{
      const [tab]=await chrome.tabs.query({url:fixtureOrigin+'/*'});
      for(let i=0;i<20;i++){
        const result=(await chrome.storage.session.get('result:'+tab.id))['result:'+tab.id];
        if(result) return result;
        await new Promise(r=>setTimeout(r,100));
      }
      return null;
    },origin);
    assert.equal(idAndResult?.verdict,'suspicious');
    assert.equal(JSON.stringify(idAndResult).includes('fixture-secret-740'),false);
    await target.goto(url);
    await target.getByRole('heading',{name:'Agent007 blocked navigation'}).waitFor();
    assert.equal(target.url(),'chrome-extension://'+id+'/blocked.html');
    await popup.bringToFront();
    await popup.locator('#background').uncheck();
    await popup.getByText(/Manual scans ready/).waitFor();
    await target.goto(url);
    console.log('Browser smoke passed: scan, signed URL block, page warning and pause.');
  }
  if(!process.argv.includes('--browser-only')) {
    const args=[resolve('.'),'--user-data-dir='+join(temporary,'electron'),'--disable-gpu'];
    if(process.platform==='linux') args.push('--ozone-platform=x11');
    electron=await _electron.launch({args,env:{...process.env,AGENT007_POLICY_KEY:key}});
    const win=await electron.firstWindow();
    await win.locator('#kind').selectOption('sms');
    await win.locator('#text').fill('Urgent! Demo Bank, verify your account immediately at https://lookalike.example/');
    await win.locator('#scan').click();
    await win.getByRole('heading',{name:/Suspicious/}).waitFor();
    await electron.evaluate(({dialog},path)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
    },fixturePath);
    await win.locator('#policy').click();
    await win.getByText(/Signed policy loaded/).waitFor();
    await win.locator('#text').fill(url);
    await win.locator('#check-open').click();
    await win.getByRole('heading',{name:'Verified threat'}).waitFor();
    assert.equal(await win.getByRole('button',{name:'Confirm and open'}).count(),0);
    console.log('Desktop smoke passed: scan, signed policy import and verified Check and open.');
    await electron.close(); electron=undefined;
  }
  await browserTest?.();
} finally {
  await Promise.allSettled([electron?.close(),browser?.close()]);
  await new Promise(done=>server.close(done));
  await rm(temporary,{recursive:true,force:true});
  execFileSync(process.execPath,['scripts/build.mjs'],{env:process.env,stdio:'inherit'});
}
