import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus, release, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { _electron, chromium } from 'playwright';

const archive=process.argv[2];
const seconds=Number(process.argv[3]??45);
if(process.platform!=='linux'||!archive||!Number.isInteger(seconds)||seconds<1||seconds>60) {
  throw new Error('Pass a verified Linux demo archive and optionally an idle window (1–60 seconds).');
}
const ticksPerSecond=Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}).trim());
const scratch=await mkdtemp(join(tmpdir(),'agent007-idle-'));
let desktop,browser;
const results=[];
const rounded=value=>Number(value.toFixed(2));

async function cpuState(pids) {
  const samples=await Promise.all(pids.map(async pid=>{
    try {
      const stat=await readFile(`/proc/${pid}/stat`,'utf8');
      const fields=stat.slice(stat.lastIndexOf(')')+2).trim().split(/\s+/);
      return [`${pid}:${fields[19]}`,Number(fields[11])+Number(fields[12])];
    } catch(error) {
      if(error.code!=='ENOENT'&&error.code!=='ESRCH') throw error;
    }
  }));
  return new Map(samples.filter(Boolean));
}

async function memoryState(pids) {
  const sizes=await Promise.all(pids.map(async pid=>{
    try {
      const rollup=await readFile(`/proc/${pid}/smaps_rollup`,'utf8');
      const pss=rollup.match(/^Pss:\s+(\d+) kB$/m)?.[1];
      return pss===undefined?null:Number(pss);
    } catch(error) {
      if(!['EACCES','EPERM','ENOENT','ESRCH'].includes(error.code)) throw error;
      return null;
    }
  }));
  const observed=sizes.filter(value=>value!==null);
  return {pssMiB:observed.length?rounded(observed.reduce((sum,size)=>sum+size,0)/1024):null,
    processesMeasured:observed.length,processesFound:pids.length};
}

async function sample(mode,pids) {
  let last=await cpuState(await pids());
  assert.ok(last.size,'The idle run must observe at least one process.');
  const start=performance.now();
  let ticks=0;
  let nextPids;
  do {
    const remaining=seconds*1000-(performance.now()-start);
    await sleep(Math.min(5000,Math.max(0,remaining)));
    nextPids=await pids();
    const current=await cpuState(nextPids);
    for(const [id,value] of current) ticks+=Math.max(0,value-(last.get(id)??0));
    last=current;
  } while(performance.now()-start<seconds*1000);
  const elapsed=(performance.now()-start)/1000;
  const memory=await memoryState(nextPids);
  return {mode,seconds:rounded(elapsed),cpuSeconds:ticks/ticksPerSecond,
    cpuPercentOfOneCore:rounded(100*ticks/ticksPerSecond/elapsed),...memory};
}

try {
  execFileSync('tar',['--zstd','-xf',resolve(archive),'-C',scratch]);
  const env={...process.env,XDG_CONFIG_HOME:join(scratch,'desktop-config')};
  delete env.AGENT007_WEB_RISK_PORT;
  delete env.AGENT007_CLOUD_ENDPOINT;
  desktop=await _electron.launch({executablePath:join(scratch,'desktop/launch-pilot.sh'),
    args:['--disable-gpu','--ozone-platform=x11'],env});
  const pet=await desktop.firstWindow();
  await pet.getByRole('button',{name:'Open Agent007'}).waitFor();
  const electron=await desktop.evaluate(()=>process.versions.electron);
  await sleep(2000);
  results.push(await sample('desktop companion collapsed',()=>desktop.evaluate(({app})=>app.getAppMetrics().map(metric=>metric.pid))));
  await desktop.close();
  desktop=undefined;

  const extension=join(scratch,'extension');
  const manifestPath=join(extension,'manifest.json');
  const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
  manifest.host_permissions=manifest.optional_host_permissions;
  await writeFile(manifestPath,JSON.stringify(manifest));
  const fixtureUrl='https://idle-fixture.example/start';
  let browserVersion;
  for(const background of [false,true]) {
    const args=background?[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`]:[];
    browser=await chromium.launchPersistentContext(join(scratch,background?'protected':'baseline'),{channel:'chromium',headless:true,args});
    const cdp=await browser.browser().newBrowserCDPSession();
    browserVersion=(await cdp.send('Browser.getVersion')).product;

    let worker;
    if(background){
      worker=browser.serviceWorkers()[0]??await browser.waitForEvent('serviceworker');
      const popup=await browser.newPage();
      await popup.goto('chrome-extension://'+new URL(worker.url()).hostname+'/index.html');
      await popup.locator('#policy-file').setInputFiles(join(scratch,'demo-policy.json'));
      await popup.getByText('Manual scans ready · signed policy loaded.',{exact:true}).waitFor();
      await popup.locator('#background').check();
      await popup.getByText(/1 verified URL rule/).waitFor();
      await popup.close();
    }
    await browser.route(fixtureUrl,route=>route.fulfill({contentType:'text/html',body:'<p>Controlled idle page</p>'}));
    const page=browser.pages()[0]??await browser.newPage();
    await page.goto(fixtureUrl);
    await sleep(2000);
    const alarmTime=async()=>worker?.evaluate(async()=>
      (await chrome.alarms.get('verified-policy-refresh'))?.scheduledTime);
    const initialAlarm=await alarmTime();
    let httpRequests=0;
    const count=request=>{if(/^https?:\/\//.test(request.url())) httpRequests++;};
    browser.on('request',count);
    const stats=await sample(background?'Chromium with Background':'Chromium baseline',async()=>
      (await cdp.send('SystemInfo.getProcessInfo')).processInfo.map(process=>process.id));
    browser.off('request',count);
    const finalAlarm=await alarmTime();
    results.push({...stats,httpRequestsObserved:httpRequests,
      policyRefreshAlarmAdvanced:background&&initialAlarm!==undefined&&finalAlarm>initialAlarm});
    await cdp.detach();
    await browser.close();
    browser=undefined;
  }
  console.log(JSON.stringify({revision:(await readFile(join(scratch,'REVISION'),'utf8')).trim(),
    kernel:release(),cpu:cpus()[0].model,electron,browser:browserVersion,results},null,2));
} finally {
  await Promise.allSettled([desktop?.close(),browser?.close()]);
  await rm(scratch,{recursive:true,force:true});
}
