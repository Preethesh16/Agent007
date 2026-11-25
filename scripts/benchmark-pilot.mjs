import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus, release, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, chromium } from 'playwright';
import { PNG } from 'pngjs';

const archive=process.argv[2];
const samples=Number(process.argv[3]??30);
if(!archive||!Number.isSafeInteger(samples)||samples<1||samples>500) {
  throw new Error('Pass a verified Linux demo archive and optionally a sample count (1–500).');
}
const scratch=await mkdtemp(join(tmpdir(),'agent007-latency-'));
const results=[];
let desktop,browser;

// Time the click and result update in the renderer, excluding the test driver's round trips.
async function measure(page,button,verdict) {
  return page.locator(button).evaluate((control,expected)=>new Promise((resolve,reject)=>{
    const start=performance.now();
    const timer=setTimeout(()=>{
      observer.disconnect();
      reject(new Error('Scan did not complete within the measurement window.'));
    },10_000);
    const observer=new MutationObserver(()=>{
      if(control.getAttribute('aria-busy')==='true') return;
      const elapsed=performance.now()-start;
      clearTimeout(timer);
      observer.disconnect();
      const result=document.querySelector('#result');
      if(result.hidden||result.dataset.verdict!==expected||document.querySelector('#status').textContent) {
        reject(new Error('The fixture did not return its expected verdict.'));
        return;
      }
      resolve(elapsed);
    });
    observer.observe(control,{attributes:true,attributeFilter:['aria-busy']});
    control.click();
  }),verdict);
}

async function benchmark(surface,page,button,verdict,targetMs) {
  const firstMs=await measure(page,button,verdict);
  const times=[];
  for(let i=0;i<samples;i++) times.push(await measure(page,button,verdict));
  times.sort((a,b)=>a-b);
  const percentile=p=>Number(times[Math.ceil(samples*p)-1].toFixed(2));
  const p95Ms=percentile(.95);
  results.push({surface,samples,firstMs:Number(firstMs.toFixed(2)),p50Ms:percentile(.5),p95Ms,
    maxMs:percentile(1),targetMs,withinTarget:p95Ms<=targetMs});
}

try {
  execFileSync('tar',['--zstd','-xf',resolve(archive),'-C',scratch]);
  const policy=join(scratch,'demo-policy.json');
  const envelope=JSON.parse(await readFile(policy,'utf8'));
  const signedUrl=JSON.parse(Buffer.from(envelope.payload,'base64')).rules.find(rule=>rule.kind==='url').target;
  const env={...process.env,XDG_CONFIG_HOME:join(scratch,'desktop-config')};
  delete env.AGENT007_WEB_RISK_PORT;
  delete env.AGENT007_CLOUD_ENDPOINT;
  desktop=await _electron.launch({executablePath:join(scratch,'desktop/launch-pilot.sh'),
    args:['--disable-gpu','--ozone-platform=x11'],env});
  const pet=await desktop.firstWindow();
  await pet.getByRole('button',{name:'Open Agent007'}).click();
  const opened=desktop.waitForEvent('window');
  await pet.getByRole('button',{name:'Full scanner'}).click();
  const scanner=await opened;
  await desktop.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},policy);
  await scanner.locator('#policy').click();
  await scanner.getByText('Signed policy loaded for desktop checks.').waitFor();
  await scanner.locator('#kind').selectOption('url');
  await scanner.locator('#text').fill(signedUrl);
  await benchmark('desktop URL',scanner,'#scan','verified_threat',300);
  await scanner.locator('#kind').selectOption('sms');
  await scanner.locator('#text').fill('Please send your bank OTP immediately.');
  await benchmark('desktop SMS',scanner,'#scan','suspicious',1000);
  await scanner.locator('#text').fill(('Please send your bank OTP immediately. '+'Reference material. '.repeat(1000)).slice(0,16_384));
  await benchmark('desktop SMS near text limit',scanner,'#scan','suspicious',1000);

  const original=join(scratch,'fixture.eml');
  const qr=await readFile(new URL('../tests/fixtures/attachment-url-qr.png',import.meta.url));
  const writeMime=parts=>writeFile(original,['Subject: QR code fixture','MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="pilot"','','--pilot','Content-Type: text/plain','','See attached.',
    ...parts.flatMap(part=>['--pilot','Content-Type: image/png','Content-Disposition: attachment','Content-Transfer-Encoding: base64','',
      part.toString('base64').match(/.{1,76}/g).join('\r\n')]),'--pilot--',''].join('\r\n'));
  await writeMime([qr]);
  await desktop.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},original);
  await benchmark('desktop MIME with PNG QR',scanner,'#original','no_clear_indicators',1000);
  assert.match(await scanner.locator('#result').textContent(),/A QR code was decoded/);
  const small=PNG.sync.read(qr);
  const scale=9;
  const large=new PNG({width:small.width*scale,height:small.height*scale});
  for(let y=0;y<large.height;y++){
    for(let x=0;x<large.width;x++){
      const byte=(Math.floor(y/scale)*small.width+Math.floor(x/scale))*4;
      large.data.set(small.data.subarray(byte,byte+4),(y*large.width+x)*4);
    }
  }
  const largeQr=PNG.sync.write(large);
  await writeMime(Array(4).fill(largeQr));
  await benchmark('desktop MIME with four 999 × 999 QR images',scanner,'#original','no_clear_indicators',1000);
  assert.match(await scanner.locator('#result').textContent(),/Attachment QR inspection: observed/);
  const electronVersion=await desktop.evaluate(()=>process.versions.electron);

  const extension=join(scratch,'extension');
  const manifestPath=join(extension,'manifest.json');
  const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
  const fixtures=[
    {surface:'browser website',url:'https://transport-fixture.example/login',button:'#page',
      body:'<form action="http://transport-fixture.example/session"><input type="password"></form>'},
    {surface:'browser website near text projection limit',url:'https://transport-fixture.example/long',button:'#page',
      body:'<form action="http://transport-fixture.example/session"><input type="password"></form>'+
        '<p>Terms and conditions for this service.</p>'.repeat(500)},
    {surface:'browser Gmail fixture',url:'https://mail.google.com/mail/u/0/agent007-fixture',button:'#webmail',
      body:'<article class="adn"><div class="a3s aiL"><a href="https://outside.example/">https://claimed.example/</a></div></article>'},
    {surface:'browser Outlook fixture',url:'https://outlook.live.com/mail/0/agent007-fixture',button:'#webmail',
      body:'<article data-testid="message-body"><a href="https://outside.example/">https://claimed.example/</a></article>'},
  ];
  // Grant only fixture origins in this throwaway profile.
  manifest.host_permissions=[...new Set(fixtures.map(fixture=>new URL(fixture.url).origin+'/*'))];
  await writeFile(manifestPath,JSON.stringify(manifest));
  browser=await chromium.launchPersistentContext(join(scratch,'browser-profile'),{channel:'chromium',headless:true,
    args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`]});
  const worker=browser.serviceWorkers()[0]??await browser.waitForEvent('serviceworker');
  const popup=await browser.newPage();
  await popup.goto('chrome-extension://'+new URL(worker.url()).hostname+'/index.html');
  await popup.locator('#policy-file').setInputFiles(policy);
  await popup.getByText('Manual scans ready · signed policy loaded.',{exact:true}).waitFor();
  await popup.locator('#kind').selectOption('url');
  await popup.locator('#text').fill(signedUrl);
  await benchmark('browser URL',popup,'#scan','verified_threat',300);
  const tab=await browser.newPage();
  await worker.evaluate(()=>{
    const query=chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query=filters=>filters.active&&filters.currentWindow&&globalThis.fixtureUrl
      ?query({url:globalThis.fixtureUrl}):query(filters);
  });
  for(const fixture of fixtures){
    await browser.route(fixture.url,route=>route.fulfill({contentType:'text/html',body:fixture.body}));
    await tab.goto(fixture.url);
    await worker.evaluate(url=>{globalThis.fixtureUrl=url;},fixture.url);
    await benchmark(fixture.surface,popup,fixture.button,'suspicious',1000);
  }
  const browserVersion=await browser.browser().newBrowserCDPSession().then(async cdp=>{
    try {return (await cdp.send('Browser.getVersion')).product;} finally {await cdp.detach();}
  });
  console.log(JSON.stringify({revision:(await readFile(join(scratch,'REVISION'),'utf8')).trim(),
    kernel:release(),cpu:cpus()[0].model,electron:electronVersion,browser:browserVersion,results},null,2));
} finally {
  await Promise.allSettled([desktop?.close(),browser?.close()]);
  await rm(scratch,{recursive:true,force:true});
}
