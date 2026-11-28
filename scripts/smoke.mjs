import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {chromium,_electron} from 'playwright';
import electronPath from 'electron';

const fixture='Urgent: reply with your bank OTP to unlock your account';
const temporary=await mkdtemp(join(tmpdir(),'agent007-on-demand-'));
const server=createServer(async(request,response)=>{
  if(request.method==='GET'){
    if(request.url==='/demo-site') response.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><title>Demo site</title><h1>Demo site</h1>');
    else response.writeHead(404).end();
    return;
  }
  const chunks=[];
  for await(const chunk of request) chunks.push(chunk);
  const call=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(request.url==='/score'){
    assert.ok(['sms','website'].includes(call.kind));
    response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({
      model:call.kind==='website'?'Wegis smoke fixture':'SMS-Shield smoke fixture',
      score:0.9,label:'phishing-like',detail:'Fixture model finding.'}));
    return;
  }
  if(request.url!=='/api/chat'){response.writeHead(404).end();return;}
  let message;
  if(call.model==='qwen3-vl:2b-instruct'){
    assert.ok(call.messages.at(-1).images?.[0]);
    message={role:'assistant',content:JSON.stringify({label:'suspicious',reason:'The page requests credentials.'})};
  }
  else if(call.format?.properties?.tool){
    const input=JSON.parse(call.messages.at(-1).content);
    message={role:'assistant',content:JSON.stringify({tool:input.screenshotAttached?'verify_screenshot':
      String(input.paste).startsWith('Check this website:')?'verify_website':'verify_sms'})};
  }
  else {
    const tool=JSON.parse(call.messages.at(-1).content);
    assert.ok(tool.modelEvidence.length);
    message={role:'assistant',content:JSON.stringify({verdict:'suspicious',
      action:'verify_independently',evidenceIds:[tool.modelEvidence[0].id]})};
  }
  response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({message}));
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const port=server.address().port;
const env={...process.env,AGENT007_OLLAMA_PORT:String(port),
  AGENT007_SPECIALIST_PORT:String(port),
  AGENT007_USER_DATA:join(temporary,'profile')};
let electron,context;
try {
  execFileSync(process.execPath,['scripts/build.mjs'],{env,stdio:'inherit'});
  if(!process.argv.includes('--browser-only')) {
    electron=await _electron.launch({args:['.'],executablePath:electronPath,env});
    const panel=await electron.firstWindow();
    await panel.locator('#sample').waitFor();
    await panel.locator('#sample').waitFor({state:'visible'});
    const mascot=panel.locator('#mascot');
    const style=await mascot.evaluate(element=>({border:getComputedStyle(element).borderTopWidth,
      background:getComputedStyle(element).backgroundColor,
      image:(element.querySelector('img')).getAttribute('src')}));
    assert.equal(style.border,'0px');
    assert.equal(style.background,'rgba(0, 0, 0, 0)');
    assert.equal(style.image,'agent-character.png');
    const before=await panel.evaluate(()=>({x:window.screenX,y:window.screenY}));
    const box=await mascot.boundingBox();
    await panel.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await panel.mouse.down();
    await panel.mouse.move(box.x+box.width/2-80,box.y+box.height/2-80,{steps:8});
    await panel.mouse.up();
    const after=await panel.evaluate(()=>({x:window.screenX,y:window.screenY}));
    assert.ok(after.x<before.x-20&&after.y<before.y-20,'The character should drag its window.');
    let saved;
    for(let i=0;i<20;i++){
      try {saved=JSON.parse(await readFile(join(env.AGENT007_USER_DATA,'widget-position.json'),'utf8'));break;}
      catch {await new Promise(resolve=>setTimeout(resolve,50));}
    }
    assert.ok(saved&&Number.isFinite(saved.x)&&Number.isFinite(saved.y),'The character position should persist.');
    if(process.env.AGENT007_SMOKE_SCREENSHOT) await panel.screenshot({path:process.env.AGENT007_SMOKE_SCREENSHOT});
    await panel.locator('#sample').fill(fixture);
    assert.equal(await panel.locator('#result').isHidden(),true);
    await panel.locator('#check').click();
    await panel.getByText('This looks suspicious').waitFor({timeout:15_000});
    await panel.getByText('SMS-Shield').waitFor({timeout:15_000});
    await panel.locator('#screenshot').setInputFiles('tests/fixtures/attachment-url-qr.png');
    await panel.getByText('attachment-url-qr.png').waitFor({timeout:15_000});
    await panel.locator('#sample').fill('https://example.org');
    await panel.locator('#check').click();
    await panel.getByText('Qwen3-VL screenshot').waitFor({timeout:15_000});
    if(process.env.AGENT007_SMOKE_RESULT_SCREENSHOT)
      await panel.screenshot({path:process.env.AGENT007_SMOKE_RESULT_SCREENSHOT});
    console.log('Desktop paste stayed idle until Check triggered Qwen.');
    await electron.close();electron=undefined;
  }
  if(!process.argv.includes('--desktop-only')) {
    const executablePath=process.env.AGENT007_BROWSER_EXECUTABLE;
    if(!executablePath) throw new Error('Set AGENT007_BROWSER_EXECUTABLE to a Chrome or Chromium executable.');
    const extension=resolve('dist/extension');
    context=await chromium.launchPersistentContext(join(temporary,'chrome'),{headless:true,executablePath,
      ignoreDefaultArgs:['--disable-extensions'],args:['--enable-unsafe-extension-debugging']});
    const devtools=await context.browser().newBrowserCDPSession();
    const loadedId=(await devtools.send('Extensions.loadUnpacked',{path:extension})).id;
    await devtools.detach();
    const matches=worker=>new URL(worker.url()).host===loadedId;
    const worker=context.serviceWorkers().find(matches)
      ??await context.waitForEvent('serviceworker',{predicate:matches,timeout:15_000});
    const id=new URL(worker.url()).host;
    const popup=await context.newPage();
    await popup.goto(`chrome-extension://${id}/index.html`);
    await popup.locator('#text').fill(fixture);
    assert.equal(await popup.locator('#result').isHidden(),true);
    await popup.locator('#scan').click();
    await popup.getByText('This looks suspicious').waitFor({timeout:15_000});
    console.log('Browser paste stayed idle until Check triggered Qwen.');
    const site=await context.newPage();
    const siteUrl=`http://127.0.0.1:${port}/demo-site`;
    await site.goto(siteUrl);
    await site.bringToFront();
    const pageCheck=await popup.evaluate(async url=>chrome.runtime.sendMessage({type:'scan',
      request:{kind:'message',text:`Check this website: ${url}`}}),siteUrl);
    assert.equal(pageCheck.ok,true,pageCheck.error);
    assert.equal(pageCheck.result.kind,'website');
    assert.equal(pageCheck.result.verdict,'suspicious');
    console.log('Browser website request captured the selected tab and reached Wegis.');
  }
} finally {
  await context?.close().catch(()=>{});
  await electron?.close().catch(()=>{});
  await new Promise(resolve=>server.close(resolve));
  await rm(temporary,{recursive:true,force:true});
}
