import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, cp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { once } from 'node:events';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { _electron, chromium } from 'playwright';
import electronPath from 'electron';

const temporary = await mkdtemp(join(tmpdir(),'agent007-smoke-'));
const desktopConfig=join(temporary,'desktop-config');
process.env.AGENT007_USER_DATA=desktopConfig;
let heldReview;
let heldReputation;
const server = createServer(async (req,res)=>{
  if(req.method==='POST'&&req.url==='/v1/uris:search'){
    const chunks=[];
    for await(const chunk of req) chunks.push(chunk);
    const {uri}=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const pending=heldReputation;
    if(pending?.url===uri){
      heldReputation=undefined;
      pending.arrived();
      await pending.release;
    }
    res.writeHead(200,{'content-type':'application/json'}).end('{}');
    return;
  }
  if(req.method==='POST'&&req.url==='/api/chat') {
    const chunks=[];
    for await(const chunk of req) chunks.push(chunk);
    const modelRequest=Buffer.concat(chunks).toString('utf8');
    if(modelRequest.includes('fixture-secret-740') || !modelRequest.includes('payment_request')) {
      res.writeHead(400).end();return;
    }
    const payload=JSON.parse(modelRequest);
    if(payload.tools) {
      const evidence=JSON.parse(payload.messages[1].content).evidence;
      const payment=evidence.find(item=>item.code==='payment_request');
      res.writeHead(200,{'content-type':'application/json'});
      res.end(JSON.stringify({message:{tool_calls:[{function:{
        name:'review_email_findings',arguments:{evidenceIds:[payment.id]},
      }}]}}));
      return;
    }
    const reviewed=payload.messages.at(-1);
    const finding=reviewed?.role==='tool'&&JSON.parse(reviewed.content)[0];
    if(reviewed?.role!=='tool'||reviewed.tool_name!=='review_email_findings'
      ||!finding?.interpretation.includes('payment')) {
      res.writeHead(400).end();return;
    }
    const pending=heldReview;
    if(pending){
      heldReview=undefined;
      pending.arrived();
      if(await pending.release==='unavailable'){
        res.writeHead(503).end();
        return;
      }
    }
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({message:{content:JSON.stringify({evidenceIds:[finding.id],action:'verify_payment'})}}));
    return;
  }
  res.setHeader('content-type','text/html');
  res.end('<!doctype html><title>Demo Bank</title><h1>Demo Bank verify account</h1><form><input type="password" value="fixture-secret-740"></form>');
});
await new Promise((done,reject)=>{
  server.once('error',reject);
  server.listen(0,'127.0.0.1',done);
});
const origin='http://127.0.0.1:'+server.address().port;
const url=origin+'/verified';
const oversizedText='Heading\r\n'+'x'.repeat(16_384-'Heading\r\n'.length-url.length-1)+' '+url+'/different';
const raceUrl=origin+'/verified-during-confirmation';
const expiresAt=Date.now()+180_000;
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const key=publicKey.export({type:'spki',format:'der'}).toString('base64');
const raw=Buffer.from(JSON.stringify({version:1,expiresAt,rules:[{kind:'url',target:url,expiresAt,source:'local smoke fixture'}]}));
const envelope={payload:raw.toString('base64'),signature:sign(null,raw,privateKey).toString('base64')};
function holdFixtureReply(reputationUrl){
  let arrived,release;
  const response=new Promise(resolve=>{release=resolve;});
  const received=new Promise(resolve=>{arrived=resolve;});
  const fixture={arrived,release:response};
  if(reputationUrl) heldReputation={...fixture,url:reputationUrl};
  else heldReview=fixture;
  return {received:async()=>{
    let timeout;
    try {
      await Promise.race([received,new Promise((_,reject)=>{
        timeout=setTimeout(()=>reject(new Error('Agent007 did not request the held fixture.')),2500);
      })]);
    } finally {clearTimeout(timeout);}
  },release};
}
const fixturePath=join(temporary,'signed-policy.json');
await writeFile(fixturePath,JSON.stringify(envelope));
const executablePath=process.env.AGENT007_PACKAGED_EXECUTABLE;
const browserNativeTest=process.platform==='linux'&&!!executablePath;
let electron,browser,pet;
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
      manifest.permissions.push('notifications');
      manifest.optional_permissions=manifest.optional_permissions.filter(value=>value!=='notifications');
      if(browserNativeTest){
        manifest.permissions.push('nativeMessaging');
        manifest.optional_permissions=manifest.optional_permissions.filter(value=>value!=='nativeMessaging');
      }
      await writeFile(manifestPath,JSON.stringify(manifest));
      await execBrowser(extension,manifest.background.service_worker);
    };
  }
  async function execBrowser(extension,name){
    const builtWorker=join(extension,name);
    // The production build accepts this public key at build time; rebuild a fixture-bound copy.
    execFileSync(process.execPath,['scripts/build.mjs'],{env:{...process.env,AGENT007_POLICY_KEY:key},stdio:'inherit'});
    const workerCode=await readFile('dist/extension/'+name,'utf8');
    const menuProbe=`{
      const register=chrome.contextMenus.onClicked.addListener.bind(chrome.contextMenus.onClicked);
      chrome.contextMenus.onClicked.addListener=callback=>{
        globalThis.agent007MenuClick=callback;
        register(callback);
      };
      const registerOmnibox=chrome.omnibox.onInputEntered.addListener.bind(chrome.omnibox.onInputEntered);
      chrome.omnibox.onInputEntered.addListener=callback=>{
        globalThis.agent007Omnibox=callback;
        registerOmnibox(callback);
      };
      const registerAlarm=chrome.alarms.onAlarm.addListener.bind(chrome.alarms.onAlarm);
      globalThis.agent007Alarms=[];
      chrome.alarms.onAlarm.addListener=callback=>{
        globalThis.agent007Alarms.push(callback);
        registerAlarm(callback);
      };
      const createNotification=chrome.notifications.create.bind(chrome.notifications);
      globalThis.agent007Notifications=[];
      chrome.notifications.create=(id,options)=>{
        globalThis.agent007Notifications.push({id,options});
        return createNotification(id,options);
      };
      const registerMessage=chrome.runtime.onMessage.addListener.bind(chrome.runtime.onMessage);
      chrome.runtime.onMessage.addListener=callback=>registerMessage((message,sender,send)=>{
        if(message?.type!=='status'||!globalThis.agent007HoldStatus) return callback(message,sender,send);
        globalThis.agent007HoldStatus=false;
        return callback(message,sender,reply=>{
          globalThis.agent007ReleaseStatus=()=>send({...reply,result:{...reply.result,policy:false}});
        });
      });
    }\n`;
    await writeFile(builtWorker,menuProbe+workerCode);
    const profile=join(temporary,'chrome');
    const installedBrowser=process.env.AGENT007_BROWSER_EXECUTABLE;
    const launchBrowser=()=>chromium.launchPersistentContext(profile,{headless:true,
      env:{...process.env,XDG_CONFIG_HOME:desktopConfig,AGENT007_OLLAMA_PORT:String(server.address().port)},
      ...(installedBrowser ? {executablePath:installedBrowser,ignoreDefaultArgs:['--disable-extensions'],
        args:['--enable-unsafe-extension-debugging']} : {channel:'chromium',
        args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`]})});
    const loadInstalledFixture=async()=>{
      const devtools=await browser.browser().newBrowserCDPSession();
      try {return (await devtools.send('Extensions.loadUnpacked',{path:extension})).id;}
      finally {await devtools.detach();}
    };
    browser=await launchBrowser();
    const loadedId=installedBrowser?await loadInstalledFixture():undefined;
    const isFixture=worker=>!loadedId||new URL(worker.url()).hostname===loadedId;
    const worker=browser.serviceWorkers().find(isFixture)??await browser.waitForEvent('serviceworker',{predicate:isFixture});
    const id=new URL(worker.url()).hostname;
    const popup=await browser.newPage();
    await popup.goto('chrome-extension://'+id+'/index.html');
    const openedGmail='https://mail.google.com/mail/u/0/';
    await browser.route(openedGmail,route=>route.fulfill({contentType:'text/html',body:
      '<button id="open">Open message</button><main></main><script>document.querySelector("#open").onclick=()=>{'+
      'location.hash="inbox/test-message";document.querySelector("main").innerHTML='+JSON.stringify(
        '<h2 class="hP">Account warning</h2><article class="adn"><div class="a3s aiL">'+
        'Urgent: please reply with your bank password immediately. private-gmail-marker</div></article>')+'}</script>'}));
    const gmail=await browser.newPage();
    await gmail.goto(openedGmail+'#inbox');
    await popup.locator('#inbound-gmail').check();
    await popup.waitForFunction(()=>!document.querySelector('#inbound-gmail').hasAttribute('aria-busy'));
    await gmail.bringToFront();
    await gmail.locator('#open').click();
    await gmail.waitForFunction(()=>location.hash.endsWith('/test-message'));
    const gmailNotice=await worker.evaluate(async()=>{
      for(let attempt=0;attempt<60;attempt++){
        const notice=globalThis.agent007Notifications.find(entry=>entry.id.startsWith('agent007:gmail:'));
        if(notice) return notice.options;
        await new Promise(done=>setTimeout(done,100));
      }
    });
    assert.match(gmailNotice?.message??'',/scam indicators/,JSON.stringify({
      gmail:await gmail.evaluate(()=>({hidden:document.hidden,body:!!document.querySelector('.adn .a3s.aiL')})),
      worker:await worker.evaluate(async()=>({flags:await chrome.storage.local.get('gmailOpenWatch'),
        registration:await chrome.scripting.getRegisteredContentScripts()})),
    }));
    assert.doesNotMatch(JSON.stringify(gmailNotice),/private-gmail-marker|bank password/);
    await popup.locator('#inbound-gmail').uncheck();
    await popup.waitForFunction(()=>!document.querySelector('#inbound-gmail').hasAttribute('aria-busy'));
    await gmail.close();
    await browser.unroute(openedGmail);
    for(const source of ['outlook','sms']){
      const outlook=source==='outlook';
      const inboxUrl=outlook?'https://outlook.live.com/mail/0/':'https://messages.google.com/web/conversations';
      const row=(id,text)=>outlook
        ?`<div role="option" data-convid="${id}" aria-label="preview ${text}"><button title="Mark as read"></button></div>`
        :`<mws-conversation-list-item data-unread="true"><a href="/web/conversations/${id}"></a><mws-conversation-snippet>${text}</mws-conversation-snippet></mws-conversation-list-item>`;
      const inbox=await browser.newPage();
      await browser.route(inboxUrl,route=>route.fulfill({contentType:'text/html',body:outlook
        ?`<div role="treeitem" aria-selected="true" data-folder-name="inbox"></div>
          <div id="MailList"><div id="list" role="listbox">${row('old','Your appointment is tomorrow.')}
          <div role="option" data-convid="read" aria-label="A read message"><button title="Mark as unread"></button></div>
          </div></div>`
        :`<mws-conversations-list id="list">${row('old','Your appointment is tomorrow.')}</mws-conversations-list>`}));
      await inbox.goto(inboxUrl);
      await popup.locator('#inbound-'+source).check();
      await popup.waitForFunction(id=>!document.querySelector('#inbound-'+id).hasAttribute('aria-busy'),source);
      const notices=()=>worker.evaluate(source=>globalThis.agent007Notifications.filter(entry=>entry.id.startsWith('agent007:'+source+':')),source);
      assert.equal(await worker.evaluate(async source=>{
        const {inboundSeen}=await chrome.storage.session.get('inboundSeen');
        return Object.entries(inboundSeen??{}).find(([key])=>key.startsWith(source+':'))?.[1].length;
      },source),1,`Initial ${source} snapshot should establish a baseline`);
      assert.equal((await notices()).length,0);
      await inbox.locator('#list').evaluate((list,html)=>list.insertAdjacentHTML('afterbegin',html),
        row('new','Urgent: please share your bank OTP now. Please verify your account immediately. private-preview-marker'));
      const tick=()=>worker.evaluate(()=>globalThis.agent007Alarms.forEach(callback=>callback({name:'agent007-inbound'})));
      await tick();
      await popup.waitForFunction(async source=>{
        const {inboundSeen}=await chrome.storage.session.get('inboundSeen');
        return Object.entries(inboundSeen??{}).some(([key,values])=>key.startsWith(source+':')&&values.length===2);
      },source,{timeout:6000});
      await worker.evaluate(async source=>{
        for(let attempt=0;attempt<40;attempt++){
          if(globalThis.agent007Notifications.some(entry=>entry.id.startsWith('agent007:'+source+':'))) return;
          await new Promise(done=>setTimeout(done,50));
        }
      },source);
      const [notice]=await notices();
      assert.ok(notice,`Missing notification for ${source} after ingesting a new preview`);
      assert.match(notice.options.message,/possible scam/);
      assert.doesNotMatch(JSON.stringify(notice),/bank OTP|private-preview-marker/);
      await tick();
      await popup.locator('#inbound-'+source).uncheck();
      await popup.waitForFunction(id=>!document.querySelector('#inbound-'+id).hasAttribute('aria-busy'),source);
      assert.equal((await notices()).length,1);
      await inbox.close();
      await browser.unroute(inboxUrl);
    }
    const holdCapture=async(mode)=>{
      await worker.evaluate(mode=>{
        let armed=true;
        const execute=chrome.scripting.executeScript.bind(chrome.scripting);
        globalThis.agent007RestoreCapture=()=>{
          chrome.scripting.executeScript=execute;
          globalThis.agent007ReleaseCapture?.();
          delete globalThis.agent007RestoreCapture;
          delete globalThis.agent007ReleaseCapture;
        };
        chrome.scripting.executeScript=async details=>{
          const completed=await execute(details);
          if(armed&&details.args?.[0]===mode){
            armed=false;
            await new Promise(resolve=>{globalThis.agent007ReleaseCapture=resolve;});
          }
          return completed;
        };
      },mode);
      return {
        received:()=>worker.evaluate(async()=>{
          for(let attempt=0;attempt<40;attempt++){
            if(globalThis.agent007ReleaseCapture) return;
            await new Promise(done=>setTimeout(done,50));
          }
          throw new Error('The browser page was not captured.');
        }),
        release:()=>worker.evaluate(()=>globalThis.agent007RestoreCapture()),
      };
    };
    const setAdvisories=async enabled=>{
      await popup.locator('#experimental-advisories').setChecked(enabled);
      await popup.waitForFunction(async expected=>{
        const {experimentalAdvisories}=await chrome.storage.local.get('experimentalAdvisories');
        return (experimentalAdvisories===true)===expected
          && !document.querySelector('#experimental-advisories').hasAttribute('aria-busy');
      },enabled);
    };
    const askMenu=({url,text,linkUrl,frameId})=>worker.evaluate(async({url,text,linkUrl,frameId})=>{
      const [tab]=await chrome.tabs.query({url});
      const openPopup=chrome.action.openPopup;
      let requested,timeout;
      const popupRequested=new Promise(done=>{requested=done;});
      chrome.action.openPopup=async()=>requested();
      try{
        globalThis.agent007MenuClick({menuItemId:'agent007',selectionText:text,linkUrl,frameId},tab);
        await Promise.race([popupRequested,new Promise((_,reject)=>{
          timeout=setTimeout(()=>reject(new Error('The Ask handler did not request a popup.')),2500);
        })]);
        const key='result:'+tab.id;
        return (await chrome.storage.session.get(key))[key];
      } finally {
        clearTimeout(timeout);
        chrome.action.openPopup=openPopup;
      }
    },{url,text,linkUrl,frameId});
    const askPage=await browser.newPage();
    await askPage.goto(origin+'/ask-selection');
    const selection='ನಿಮ್ಮ ಬ್ಯಾಂಕ್ OTP ತಿಳಿಸಿ.';
    const asked=await askMenu({url:askPage.url(),text:selection});
    assert.equal(asked?.verdict,'suspicious');
    assert.equal(asked.coverage.reputation,'unavailable');
    assert.ok(asked.evidence.some(item=>item.code==='sms_credential_lure'));
    assert.equal(JSON.stringify(asked).includes(selection),false);
    await popup.locator('#kind').selectOption('sms');
    await popup.locator('#text').fill('Urgent! Demo Bank, verify your account immediately at https://lookalike.example/');
    await popup.locator('#scan').click();
    await popup.getByRole('heading',{name:/Suspicious/}).waitFor();
    await popup.getByRole('button',{name:'Report a false warning'}).click();
    await popup.getByText('Feedback counted on this device.').waitFor();
    await popup.getByText('Local feedback counts',{exact:true}).click();
    await popup.locator('#feedback-counts').filter({hasText:/"false_warning": 1/}).waitFor();
    await popup.locator('#text').fill('See you tomorrow.');
    await popup.locator('#scan').click();
    await popup.getByRole('button',{name:'Report a missed scam'}).click();
    await popup.locator('#feedback-counts').filter({hasText:/"missed_scam": 1/}).waitFor();
    assert.deepEqual(await worker.evaluate(async()=>(await chrome.storage.local.get('pilotFeedback')).pilotFeedback),
      {sms:{false_warning:1,missed_scam:1}});
    if(browserNativeTest){
      let nativePath=executablePath;
      if(process.env.CI){
        // The hosted runner lacks Electron's namespace sandbox. This native host opens no renderer.
        nativePath=join(temporary,'agent007-native');
        const quoted=executablePath.replaceAll("'", "'\\''");
        await writeFile(nativePath,`#!/bin/sh\nexec '${quoted}' --no-sandbox "$@"\n`,{mode:0o700});
      }
      const installHost=extensionId=>['scripts/native-host-manifest.mjs',extensionId,nativePath,'--linux-profile',profile];
      const manifest=execFileSync(process.execPath,installHost(id),{encoding:'utf8'}).trim();
      assert.equal(manifest,join(profile,'NativeMessagingHosts','org.agent007.model.json'));
      const registered=await readFile(manifest,'utf8');
      assert.equal(execFileSync(process.execPath,installHost(id),{encoding:'utf8'}).trim(),manifest);
      const otherId=(id.startsWith('a')?'b':'a')+id.slice(1);
      assert.equal(spawnSync(process.execPath,installHost(otherId)).status,1);
      assert.equal(await readFile(manifest,'utf8'),registered);
      await popup.locator('#kind').selectOption('email');
      await popup.locator('#text').fill('Urgent. Please update the bank account details for your next payment. fixture-secret-740');
      await popup.locator('#scan').click();
      const explain=popup.getByRole('button',{name:'Explain with desktop model'});
      await explain.waitFor();
      assert.equal(await popup.locator('#result > ul > li').count(),2);
      await explain.click();
      await explain.waitFor({state:'detached',timeout:8000}).catch(async error=>{
        throw new Error('Expected explanation through the browser native host. Status: '
          +await popup.locator('#status').textContent(),{cause:error});
      });
      assert.equal(await popup.locator('#result > ul > li').count(),1);
      assert.match(await popup.locator('#result > ul > li').textContent(),/new payment instructions/);
      await popup.getByText('Model reviewed the highlighted findings.').waitFor();
      await popup.getByRole('heading',{name:/Suspicious/}).waitFor();
      const obsolete=holdFixtureReply();
      try {
        await popup.locator('#scan').click();
        await explain.click();
        await obsolete.received();
        await popup.getByText('Reviewing evidence with the desktop model…').waitFor();
        await popup.locator('#text').fill('See you tomorrow.');
        await popup.locator('#scan').click();
        const cleared=popup.getByRole('heading',{name:'No clear indicators in available evidence'});
        await cleared.waitFor();
        obsolete.release('unavailable');
        await new Promise(done=>setTimeout(done,200));
        assert.equal(await cleared.isVisible(),true);
        assert.equal(await popup.locator('#status').textContent(),'');
      } finally {obsolete.release();heldReview=undefined;}
      console.log('Browser native messaging passed: registered packaged host, coded evidence and preserved verdict.');
    }
    if(browserNativeTest&&pet){
      await popup.locator('#connect-companion').check();
      await popup.getByText('Desktop companion connected.').waitFor({timeout:10_000});
      const page=await browser.newPage();
      const controlled='https://demobank.example/checkout';
      await browser.route('https://demobank.example/**',route=>route.fulfill({contentType:'text/html',body:
        '<title>Demo Bank</title><form id="sign-in"><input name="action" type="password" value="fixture-do-not-copy"></form>'
        +'<button form="sign-in" formaction="'+(route.request().url().endsWith('/downgrade')
          ?'http://demobank.example/session':'https://different.example/session')+'">Continue</button>'}));
      await page.goto(controlled);
      await page.bringToFront();
      await pet.getByRole('button',{name:'Current browser page'}).click();
      await pet.locator('#result').filter({hasText:/Suspicious/}).waitFor({timeout:10_000});
      assert.match(await pet.locator('#result').textContent(),/demobank\.example/);
      assert.doesNotMatch(await pet.locator('#result').textContent(),/fixture-do-not-copy/);
      await page.goto('https://demobank.example/downgrade');
      await page.bringToFront();
      await pet.getByRole('button',{name:'Current browser page'}).click();
      await pet.locator('#result').filter({hasText:/A sensitive form points to an unencrypted HTTP address/}).waitFor();
      const changePageDuringScan=async(change)=>{
        const pending=await holdCapture('website');
        try {
          await pet.getByRole('button',{name:'Current browser page'}).click();
          await pending.received();
          await change();
        } finally {await pending.release();}
        await pet.locator('#result').filter({hasText:/The browser page changed/}).waitFor({timeout:6000});
      };
      await changePageDuringScan(()=>page.reload());
      let alternate;
      await changePageDuringScan(async()=>{
        alternate=await browser.newPage();
        await alternate.goto(origin+'/companion-tab-switch');
        await alternate.bringToFront();
      });
      await alternate.close();
      await page.bringToFront();
      await pet.getByRole('button',{name:'Current browser page'}).click();
      await pet.locator('#result').filter({hasText:/A sensitive form points to an unencrypted HTTP address/}).waitFor();

      await popup.bringToFront();
      await popup.locator('#chat-watch').check();
      const chat='https://web.whatsapp.com/';
      let replaceChatOnReload=false;
      await browser.route(chat+'**',route=>route.fulfill({contentType:'text/html',body:
        '<main id="main"><article data-pre-plain-text="private sender metadata"><div class="selectable-text">'
        +(replaceChatOnReload?'See https://replacement-chat.example/details.'
          :route.request().url().endsWith('/standalone')?'See https://different.example/session for details.'
          :'<a href="https://different.example/session"><span>https://demobank.example/login</span></a>')
        +'</div></article></main>'}));
      await page.goto(chat);
      await page.bringToFront();
      const chatExpiry=Math.min(expiresAt,Date.now()+110_000);
      const setChatPolicy=async(version,target)=>{
        const chatRaw=Buffer.from(JSON.stringify({version,expiresAt,rules:[{
          kind:'url',target,expiresAt:chatExpiry,source:'controlled chat fixture',
        }]}));
        const chatPolicy={payload:chatRaw.toString('base64'),signature:sign(null,chatRaw,privateKey).toString('base64')};
        assert.equal((await popup.evaluate(value=>chrome.runtime.sendMessage({type:'policy',value}),chatPolicy)).ok,true);
        await page.bringToFront();
      };
      await setChatPolicy(1,'https://different.example/session');
      await pet.locator('#notice').filter({hasText:/WhatsApp.*Verified threat/}).waitFor({timeout:12_000});
      await setChatPolicy(2,'https://demobank.example/login');
      await pet.locator('#notice').waitFor({state:'hidden',timeout:12_000});
      await assert.rejects(pet.locator('#notice').filter({hasText:/WhatsApp.*Suspicious/}).waitFor({timeout:500}),{name:'TimeoutError'});
      await popup.bringToFront();
      await setAdvisories(true);
      await page.bringToFront();
      await pet.locator('#notice').filter({hasText:/WhatsApp.*Suspicious/}).waitFor({timeout:12_000});
      assert.match(await pet.locator('#notice').textContent(),/link label and destination disagree/);
      assert.doesNotMatch(await pet.locator('#notice').textContent(),/private sender metadata|different\.example|demobank\.example/);
      await setChatPolicy(3,'https://different.example/session');
      await pet.locator('#notice').filter({hasText:/WhatsApp.*Verified threat/}).waitFor({timeout:12_000});
      try {
        await worker.evaluate(until=>{
          globalThis.agent007OriginalNow=Date.now;
          Date.now=()=>until;
        },chatExpiry+1);
        await pet.locator('#notice').filter({hasText:/WhatsApp.*Suspicious/}).waitFor({timeout:12_000});
      } finally {
        await worker.evaluate(()=>{
          Date.now=globalThis.agent007OriginalNow;
          delete globalThis.agent007OriginalNow;
        });
      }
      await page.goto(chat+'standalone');
      await page.bringToFront();
      await pet.locator('#notice').filter({hasText:/WhatsApp.*Verified threat/}).waitFor({timeout:12_000});
      const away=await browser.newPage();
      await away.goto(origin+'/away-from-chat');
      await away.bringToFront();
      await pet.locator('#notice').waitFor({state:'hidden',timeout:8000});
      await away.close();
      await page.bringToFront();
      await pet.locator('#notice').filter({hasText:/WhatsApp.*Verified threat/}).waitFor({timeout:12_000});
      // WhatsApp can replace the chat contents while keeping the document and URL.
      await page.locator('.selectable-text').evaluate(element=>{
        element.innerHTML='<span>https://different.example/session</span><br style="display:none"><b>/different</b>';
      });
      await pet.locator('#notice').filter({hasText:/WhatsApp.*No clear indicators/}).waitFor({timeout:8000});
      await page.locator('.selectable-text').evaluate(element=>{
        element.innerHTML='<span>https://different.example/sess</span><b>ion</b><br>Details';
      });
      await pet.locator('#notice').filter({hasText:/WhatsApp.*Verified threat/}).waitFor({timeout:8000});
      await page.locator('.selectable-text').evaluate(element=>{
        const prefix='https://different.example/session';
        element.textContent='x'.repeat(2048-prefix.length-1)+' '+prefix+'/actual';
      });
      await pet.locator('#notice').waitFor({state:'hidden',timeout:8000});
      assert.equal(page.url(),chat+'standalone');
      await page.locator('#main').evaluate(main=>{
        const verified=main.querySelector('.selectable-text');
        verified.textContent='See https://different.example/session for details.';
        const benign=verified.closest('article').cloneNode(true);
        benign.querySelector('.selectable-text').textContent='See https://other.example/details.';
        main.append(benign);
      });
      await pet.locator('#notice').filter({hasText:/WhatsApp.*Verified threat/}).waitFor({timeout:12_000});
      await worker.evaluate(()=>{
        const execute=chrome.scripting.executeScript.bind(chrome.scripting);
        chrome.scripting.executeScript=async details=>{
          const captures=await execute(details);
          const chat=captures[0]?.result;
          if(chat?.source==='whatsapp'){
            globalThis.agent007VisibleChat=chat.messages;
            if(globalThis.agent007HoldNextChat&&chat.messages.some(message=>message.urlText.includes('https://different.example/session'))){
              globalThis.agent007HoldNextChat=false;
              await new Promise(done=>{globalThis.agent007ReleaseChat=done;});
            }
          }
          return captures;
        };
      });
      await page.locator('#main').evaluate(main=>{
        const current=main.querySelector('.selectable-text');
        while(main.children.length>1) main.lastElementChild.remove();
        current.innerHTML='<div style="overflow:auto;width:450px;height:28px">'
          +'<div style="height:28px">Visible chat fixture</div>'
          +'<a href="https://different.example/session">Offscreen link</a></div>'
          +'<div style="overflow:hidden;width:45px;white-space:nowrap">Seen '
          +'<span style="padding-left:75px">https://different.example/session</span></div>'
          +'<div contenteditable>Private chat draft fixture</div>'
          +'<div style="opacity:0">Please send your bank OTP immediately</div>';
      });
      const visibleChat=await worker.evaluate(async()=>{
        for(let i=0;i<70;i++){
          const messages=globalThis.agent007VisibleChat;
          if(messages?.some(message=>message.text.includes('Visible chat fixture'))) return messages;
          await new Promise(done=>setTimeout(done,100));
        }
        throw new Error('The visible chat fixture was not captured.');
      });
      assert.doesNotMatch(JSON.stringify(visibleChat),/different\.example|Offscreen link|Private chat draft|bank OTP/);
      await pet.locator('#notice').waitFor({state:'hidden',timeout:8000});
      await page.locator('.selectable-text div').first().evaluate(scroll=>{scroll.scrollTop=scroll.scrollHeight;});
      await pet.locator('#notice').filter({hasText:/WhatsApp.*Verified threat/}).waitFor({timeout:8000});
      await page.locator('.selectable-text').evaluate(message=>{
        message.textContent='See https://benign-chat.example/details.';
      });
      await pet.locator('#notice').filter({hasText:/WhatsApp.*No clear indicators/}).waitFor({timeout:8000});
      await pet.locator('#notice').evaluate(notice=>{
        window.agent007ObservedNotices=[];
        new MutationObserver(()=>window.agent007ObservedNotices.push(notice.textContent)).observe(notice,{childList:true});
      });
      await worker.evaluate(()=>{globalThis.agent007HoldNextChat=true;});
      await page.locator('.selectable-text').evaluate(message=>{
        message.textContent='See https://different.example/session for details.';
      });
      try {
        await worker.evaluate(async()=>{
          for(let i=0;i<70;i++){
            if(globalThis.agent007ReleaseChat) return;
            await new Promise(done=>setTimeout(done,100));
          }
          throw new Error('The old chat capture was not held.');
        });
        replaceChatOnReload=true;
        await page.reload();
        await pet.locator('#notice').waitFor({state:'hidden',timeout:5000});
      } finally {await worker.evaluate(()=>globalThis.agent007ReleaseChat?.());}
      await pet.locator('#notice').filter({hasText:/WhatsApp.*No clear indicators/}).waitFor({timeout:8000});
      assert.equal(await pet.evaluate(()=>window.agent007ObservedNotices.some(text=>text.includes('Verified threat'))),false);
      const messages='https://messages.google.com/web/conversations/fixture';
      await browser.route('https://messages.google.com/**',route=>route.fulfill({contentType:'text/html',body:
        '<mws-message-wrapper><mws-message-part><div class="text-msg">'
        +'Please send your bank OTP immediately: 834727. '
        +'<a href="https://different-real.example/session"><span>https://different.example/session</span></a>'
        +'</div></mws-message-part></mws-message-wrapper>'}));
      await page.goto(messages);
      await page.bringToFront();
      await pet.locator('#notice').filter({hasText:/Messages.*Suspicious/}).waitFor({timeout:12_000});
      assert.doesNotMatch(await pet.locator('#notice').textContent(),/834727|different\.example/);
      await page.locator('.text-msg').evaluate(element=>{
        element.innerHTML='<span>https://different.example/sess</span><b>ion</b><br>Details';
      });
      await pet.locator('#notice').filter({hasText:/Messages.*Verified threat/}).waitFor({timeout:8000});
      await page.locator('.text-msg').evaluate(element=>{
        element.innerHTML='<span>https://different.example/session</span><b>/different</b>';
      });
      await pet.locator('#notice').filter({hasText:/Messages.*No clear indicators/}).waitFor({timeout:8000});
      await page.reload();
      await pet.locator('#notice').filter({hasText:/Messages.*Suspicious/}).waitFor({timeout:12_000});
      await popup.bringToFront();
      await setAdvisories(false);
      await pet.locator('#notice').filter({hasText:/Messages/}).waitFor({state:'hidden',timeout:5000});
      await setAdvisories(true);
      await page.bringToFront();
      await pet.locator('#notice').filter({hasText:/Messages.*Suspicious/}).waitFor({timeout:12_000});
      await popup.bringToFront();
      await popup.locator('#chat-watch').uncheck();
      await pet.locator('#notice').filter({hasText:/Messages/}).waitFor({state:'hidden',timeout:5000});
      await popup.locator('#chat-watch').check();
      await page.bringToFront();
      await pet.locator('#notice').filter({hasText:/Messages.*Suspicious/}).waitFor({timeout:12_000});
      await popup.bringToFront();
      await popup.locator('#connect-companion').uncheck();
      await pet.locator('#notice').filter({hasText:/Messages/}).waitFor({state:'hidden',timeout:5000});
      await popup.locator('#chat-watch').uncheck();
      await setAdvisories(false);
      await page.close();
      console.log('Desktop companion smoke passed: chat scope switching, complete URLs, warning priority, signed policy expiry and coded-only delivery.');
    }
    const loadBrowserPolicy=version=>{
      const snapshot=Buffer.from(JSON.stringify({...JSON.parse(raw.toString()),version}));
      return {payload:snapshot.toString('base64'),signature:sign(null,snapshot,privateKey).toString('base64')};
    };
    await worker.evaluate(()=>{globalThis.agent007HoldStatus=true;});
    await popup.reload();
    try {
      await worker.evaluate(async()=>{
        for(let attempt=0;attempt<40;attempt++){
          if(globalThis.agent007ReleaseStatus) return;
          await new Promise(done=>setTimeout(done,50));
        }
        throw new Error('The popup did not request its initial status.');
      });
      await popup.locator('#policy-file').setInputFiles({name:'browser-policy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(loadBrowserPolicy(4)))});
      await popup.getByText('Manual scans ready · signed policy loaded.',{exact:true}).waitFor({timeout:8000});
    } finally {
      await worker.evaluate(()=>{
        globalThis.agent007ReleaseStatus?.();
        delete globalThis.agent007ReleaseStatus;
      });
    }
    await popup.locator('#kind').selectOption('sms');
    await popup.locator('#text').fill('See '+url+'!');
    await popup.locator('#scan').click();
    await popup.getByRole('heading',{name:'No clear indicators in available evidence'}).waitFor();
    await popup.locator('#text').fill('See '+url);
    await popup.locator('#scan').click();
    await popup.getByRole('heading',{name:'Verified threat'}).waitFor();
    await popup.locator('#text').fill(oversizedText);
    await popup.locator('#scan').click();
    await popup.locator('#status').filter({hasText:/text is too long/}).waitFor();
    assert.equal(await popup.locator('#result').isVisible(),false);
    const askUrl=askPage.url();
    const askSelectedUrl=()=>askMenu({url:askUrl,text:url});
    assert.equal((await askSelectedUrl()).verdict,'no_clear_indicators');
    await askPage.evaluate(target=>{
      document.body.innerHTML=`<p><span>${target}</span><b>/different</b></p>`;
      getSelection().selectAllChildren(document.querySelector('span'));
    },url);
    assert.equal((await askSelectedUrl()).verdict,'no_clear_indicators');
    await askPage.locator('b').evaluate(suffix=>suffix.replaceWith(document.createElement('br'), 'More details'));
    assert.equal((await askSelectedUrl()).verdict,'verified_threat');
    assert.equal((await askMenu({url:askUrl,text:url,frameId:2})).verdict,'no_clear_indicators');
    assert.equal((await askMenu({url:askUrl,text:url,linkUrl:origin+'/different'})).verdict,'no_clear_indicators');
    assert.equal((await askMenu({url:askUrl,text:origin+'/different',linkUrl:url})).verdict,'verified_threat');
    await askPage.close();
    let suspiciousRequests=0;
    const reviewUrl='https://dmeobank-verify.example/account';
    await browser.route(reviewUrl,route=>{
      suspiciousRequests++;
      return route.fulfill({body:'Controlled destination'});
    });
    const enter=async(target)=>{
      const opened=browser.waitForEvent('page');
      await worker.evaluate(url=>globalThis.agent007Omnibox(url,'newForegroundTab'),target);
      return opened;
    };
    const advisory=await enter(reviewUrl);
    await advisory.getByRole('heading',{name:'Suspicious destination'}).waitFor();
    assert.equal(suspiciousRequests,0);
    await advisory.getByRole('button',{name:'Continue to destination'}).click();
    try {await advisory.waitForURL(reviewUrl,{timeout:7000});}
    catch (error) {
      throw new Error('Review did not continue: '+advisory.url()+' · '+suspiciousRequests+' requests · '
        +await advisory.locator('body').innerText(),{cause:error});
    }
    assert.equal(suspiciousRequests,1);
    await advisory.close();
    const signed=await enter(url);
    await signed.getByRole('heading',{name:'Agent007 blocked navigation'}).waitFor();
    assert.equal(await signed.getByRole('button',{name:'Continue to destination'}).isVisible(),false);
    await signed.close();
    const benign=await enter(origin+'/ordinary-omnibox');
    await benign.waitForURL(origin+'/ordinary-omnibox');
    await benign.close();
    const nextEnvelope=loadBrowserPolicy(5);
    const competing=await popup.evaluate(async value=>Promise.all([
      chrome.runtime.sendMessage({type:'policy',value}),chrome.runtime.sendMessage({type:'policy',value}),
    ]),nextEnvelope);
    assert.equal(competing.filter(reply=>reply.ok).length,1);
    assert.match(competing.find(reply=>!reply.ok).error,/not newer/);
    await popup.locator('#background').check();
    await popup.getByText(/1 verified URL rule/).waitFor();
    const clicked=await browser.newPage();
    const linkPage='https://example.org/agent007-click-test';
    await browser.route(linkPage,route=>route.fulfill({contentType:'text/html',
      body:`<a id="suspicious" href="${reviewUrl}">Visit page</a><a id="known" href="${url}">Known threat</a>`}));
    await clicked.goto(linkPage);
    const previousRequests=suspiciousRequests;
    await clicked.locator('#suspicious').click();
    await clicked.getByRole('heading',{name:'Suspicious destination'}).waitFor({timeout:8000});
    assert.equal(suspiciousRequests,previousRequests);
    await clicked.goto(linkPage);
    await clicked.locator('#known').click();
    await clicked.getByRole('heading',{name:'Agent007 blocked navigation'}).waitFor({timeout:8000});
    assert.equal(await clicked.getByRole('button',{name:'Continue to destination'}).isVisible(),false);
    await clicked.close();
    await browser.unroute(linkPage);
    const target=await browser.newPage();
    await target.goto(origin+'/other');
    const warning=target.locator('#agent007-page-warning').getByRole('alert');
    await assert.rejects(warning.waitFor({timeout:650}),{name:'TimeoutError'});
    const activePageAlert=page=>worker.evaluate(async url=>{
      const [tab]=await chrome.tabs.query({url});
      return chrome.action.getBadgeText({tabId:tab.id});
    },page);
    assert.equal(await activePageAlert(target.url()),'');
    await popup.bringToFront();
    await setAdvisories(true);
    await target.reload();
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
    await warning.getByText('Agent007: suspicious sign-in or payment page').waitFor();
    assert.equal(await target.locator('input[type="password"]').isEnabled(),true);
    await warning.getByRole('button',{name:'Dismiss warning'}).click();
    await warning.waitFor({state:'detached'});
    await target.goto(origin+'/other?tracking=fixture-private-query');
    await worker.evaluate(async page=>{
      const [tab]=await chrome.tabs.query({url:page});
      for(let attempt=0;attempt<50;attempt++){
        if(await chrome.action.getBadgeText({tabId:tab.id})==='?') return;
        await new Promise(done=>setTimeout(done,50));
      }
      throw new Error('The repeated page was not assessed.');
    },target.url());
    await assert.rejects(warning.waitFor({timeout:650}),{name:'TimeoutError'});
    await worker.evaluate(async()=>{
      const {pageWarningHistory}=await chrome.storage.session.get('pageWarningHistory');
      if(pageWarningHistory.length!==1||!/^\p{ASCII_Hex_Digit}{64}$/u.test(pageWarningHistory[0]?.key)) {
        throw new Error('Expected one hashed warning record.');
      }
      await chrome.storage.session.set({pageWarningHistory:pageWarningHistory.map(row=>({...row,at:row.at-15*60_000}))});
    });
    await target.reload();
    await warning.getByText('Agent007: suspicious sign-in or payment page').waitFor();
    const downgradePage='https://transport-fixture.example/login';
    await worker.evaluate(page=>{
      const execute=chrome.scripting.executeScript.bind(chrome.scripting);
      chrome.scripting.executeScript=async details=>{
        const results=await execute(details);
        const request=results[0]?.result;
        if(details.args?.[0]==='website'&&request?.url===page) globalThis.agent007WebsiteFixture=request;
        return results;
      };
    },downgradePage);
    await browser.route(downgradePage,route=>route.fulfill({status:200,contentType:'text/html',body:
      '<h1>Merchant <span style="display:contents">check</span><strong>out</strong></h1>'
      +'<div id="draft" contenteditable><span>private-editor-fixture</span></div>'
      +'<div role="textbox">private-aria-fixture</div><textarea>private-textarea-fixture</textarea>'
      +'<p style="visibility:hidden">private-hidden-fixture</p>'
      +'<script>getSelection().selectAllChildren(document.getElementById("draft"))</script>'
      +'<form><input autocomplete="section-checkout billing CC-NUMBER" value="private-payment-fixture">'
      +'<button formaction="http://transport-fixture.example/login">Continue</button>'
      +'<button formaction="https://transport-fixture.example/'+'x'.repeat(4096)+'">Other route</button></form>'
      +'<iframe srcdoc="<input type=password>"></iframe>'}));
    await target.goto(downgradePage);
    await warning.getByText('Agent007: suspicious sign-in or payment page').waitFor();
    assert.equal(await target.evaluate(()=>getSelection().toString()),'private-editor-fixture');
    const websiteCapture=await worker.evaluate(()=>globalThis.agent007WebsiteFixture);
    assert.match(websiteCapture.text,/Merchant checkout/);
    assert.doesNotMatch(JSON.stringify(websiteCapture),/private-(?:editor|aria|textarea|hidden|payment)-fixture/);
    assert.equal(websiteCapture.sensitiveForm,true);
    const downgrade=await worker.evaluate(async page=>{
      const [tab]=await chrome.tabs.query({url:page});
      return (await chrome.storage.session.get('result:'+tab.id))['result:'+tab.id];
    },downgradePage);
    assert.ok(downgrade.evidence.some(item=>item.code==='form_downgrade'));
    assert.equal(downgrade.coverage.page,'unavailable');
    assert.equal(downgrade.coverage.destinations,'unavailable');
    assert.doesNotMatch(JSON.stringify(downgrade),/private-payment-fixture/);
    const dynamicPage='https://merchant-spa.example/checkout';
    await browser.route(dynamicPage,route=>route.fulfill({contentType:'text/html',body:'<main>Merchant checkout</main>'}));
    await target.goto(dynamicPage);
    await target.locator('main').evaluate((main,fixtureUrl)=>{
      main.innerHTML='<form method="post" action="/process"><input autocomplete="cc-number"><button>Pay</button></form>';
      main.querySelector('form').action=fixtureUrl;
    },url);
    await warning.getByText('Agent007: verified threat').waitFor();
    await target.locator('form').evaluate(form=>form.remove());
    await warning.waitFor({state:'detached'});
    await worker.evaluate(async page=>{
      const [tab]=await chrome.tabs.query({url:page});
      const key='result:'+tab.id;
      if((await chrome.storage.session.get(key))[key]||await chrome.action.getBadgeText({tabId:tab.id})){
        throw new Error('The removed dynamic form left an active assessment.');
      }
    },dynamicPage);
    const dialogPage='https://merchant-dialog.example/confirm';
    await browser.route(dialogPage,route=>route.fulfill({contentType:'text/html',body:
      `<dialog open><form method="dialog" action="${url}"><input type="password" name="method"><button type="submit">Done</button></form></dialog>`}));
    await target.goto(dialogPage);
    await assert.rejects(warning.waitFor({timeout:850}),{name:'TimeoutError'});
    const submitter=target.getByRole('button',{name:'Done'});
    await submitter.evaluate(button=>button.setAttribute('formmethod','post'));
    await warning.getByText('Agent007: verified threat').waitFor();
    await submitter.evaluate(button=>button.setAttribute('formmethod','dialog'));
    await warning.waitFor({state:'detached'});
    assert.equal(target.url(),dialogPage);
    await target.goto(origin+'/another-form');
    await warning.waitFor();
    await popup.bringToFront();
    await setAdvisories(false);
    await warning.waitFor({state:'detached'});
    assert.equal(await activePageAlert(target.url()),'');
    const verifiedForm=origin+'/verified-form';
    await browser.route(verifiedForm,route=>route.fulfill({contentType:'text/html',body:
      `<form method="get" action="${url}"><input type="password" name="password" value="private-query-fixture"></form>`}));
    const expiringForm=origin+'/expiring-form';
    const expiringAction='https://short-lived-fixture.example/submit';
    await browser.route(expiringForm,route=>route.fulfill({contentType:'text/html',body:
      `<form method="post" action="${expiringAction}"><input type="password"></form>`}));
    const policyBody=JSON.parse(raw.toString());
    const temporaryPolicy=Buffer.from(JSON.stringify({...policyBody,rules:[...policyBody.rules,{
      kind:'url',target:expiringAction,expiresAt:Date.now()+6500,source:'controlled open form expiry',
    }]}));
    await worker.evaluate(signedPolicy=>chrome.storage.local.set({signedPolicy}),{
      payload:temporaryPolicy.toString('base64'),signature:sign(null,temporaryPolicy,privateKey).toString('base64'),
    });
    await target.goto(expiringForm);
    await target.bringToFront();
    await warning.getByText('Agent007: verified threat').waitFor({timeout:5000});
    await warning.waitFor({state:'detached',timeout:10_000});
    await worker.evaluate(async page=>{
      const [tab]=await chrome.tabs.query({url:page});
      for(let attempt=0;attempt<50;attempt++){
        if(!await chrome.action.getBadgeText({tabId:tab.id})) return;
        await new Promise(done=>setTimeout(done,50));
      }
      throw new Error('The expired form left an active verified badge.');
    },expiringForm);
    assert.equal(target.url(),expiringForm);
    await worker.evaluate(signedPolicy=>chrome.storage.local.set({signedPolicy}),envelope);
    await target.goto(verifiedForm);
    await assert.rejects(warning.waitFor({timeout:850}),{name:'TimeoutError'});
    await target.locator('form').evaluate(form=>form.method='post');
    await warning.getByText('Agent007: verified threat').waitFor();
    await popup.bringToFront();
    await popup.locator('#background').uncheck();
    await popup.getByText(/Manual scans ready/).waitFor();
    await warning.waitFor({state:'detached'});
    await popup.locator('#background').check();
    await popup.getByText(/1 verified URL rule/).waitFor();
    await target.goto(url);
    await target.getByRole('heading',{name:'Agent007 blocked navigation'}).waitFor();
    assert.match(target.url(),new RegExp('^chrome-extension://'+id+'/blocked\\.html#[a-f0-9-]+$'));
    await popup.bringToFront();
    await popup.locator('#background').uncheck();
    await target.getByRole('heading',{name:'No active Agent007 block'}).waitFor();
    await popup.locator('#background').check();
    await target.getByRole('heading',{name:'Agent007 blocked navigation'}).waitFor();
    const forged=await browser.newPage();
    await forged.goto('chrome-extension://'+id+'/blocked.html#00000000-0000-0000-0000-000000000000');
    await forged.getByRole('heading',{name:'Agent007 could not verify this block'}).waitFor();
    assert.equal(await forged.locator('#retry').isVisible(),false);
    await forged.close();
    // Move the worker clock past the signed expiry while Chromium still holds the installed rule.
    const installed=await worker.evaluate(async (until)=>{
      const rules=await chrome.declarativeNetRequest.getSessionRules();
      await chrome.alarms.clear('verified-policy-refresh');
      globalThis.agent007OriginalNow=Date.now;
      Date.now=()=>until;
      return rules.length;
    },expiresAt+1);
    assert.equal(installed,1);
    await target.goto(url);
    await target.getByRole('heading',{name:'No active Agent007 block'}).waitFor({timeout:7000});
    assert.equal(await worker.evaluate(async()=>(await chrome.declarativeNetRequest.getSessionRules()).length),0);
    await target.getByRole('link',{name:'Try destination again'}).click();
    await target.waitForURL(url);
    await popup.bringToFront();
    await popup.locator('#background').uncheck();
    await popup.getByText(/Manual scans ready/).waitFor();
    await target.goto(url);
    await worker.evaluate(()=>{
      Date.now=globalThis.agent007OriginalNow;
      delete globalThis.agent007OriginalNow;
    });
    const webmail=[
      {href:'https://mail.google.com/mail/u/0/#agent007-fixture',
        html:'<article class="adn"><span class="gD" email="notice@demo.example">Demo Bank</span><div class="a3s aiL">Demo Bank: Verify your account immediately. <a href="https://mismatch-gmail.example/verify">https://demobank.example/</a></div></article>'},
      {href:'https://outlook.live.com/mail/0/agent007-fixture',
        html:'<article data-testid="message-body">Demo Bank: Verify your account immediately. <a href="https://mismatch-outlook.example/verify">https://demobank.example/</a></article>'},
    ];
    for(const fixture of webmail){
      const origin=new URL(fixture.href).origin;
      await browser.route(origin+'/**',route=>route.fulfill({status:200,contentType:'text/html',body:fixture.html}));
      await target.goto(fixture.href);
      await worker.evaluate(async origin=>{
        const find=chrome.tabs.query.bind(chrome.tabs);
        const results=await find({url:origin+'/*'});
        chrome.tabs.query=async filters=>filters.active&&filters.currentWindow?results:find(filters);
      },origin);
      await popup.locator('#webmail').click();
      await popup.getByRole('heading',{name:/Suspicious/}).waitFor();
      await popup.getByText(fixture.href.includes('gmail') || origin.includes('google')?'Controlling domain: mismatch-gmail.example':'Controlling domain: mismatch-outlook.example').waitFor();
    }
    await popup.locator('#background').check();
    await popup.getByText(/Automatic page checks enabled/).waitFor();
    await worker.evaluate(()=>{
      const execute=chrome.scripting.executeScript.bind(chrome.scripting);
      globalThis.agent007BackgroundCaptures=[];
      chrome.scripting.executeScript=async details=>{
        if(details.args?.[0]==='website') globalThis.agent007BackgroundCaptures.push(details.target.tabId);
        const captures=await execute(details);
        if(details.args?.[0]==='email') globalThis.agent007EmailCapture=captures[0]?.result;
        return captures;
      };
    });
    for(const fixture of webmail){
      await worker.evaluate(()=>{globalThis.agent007BackgroundCaptures=[];});
      const provider=new URL(fixture.href);
      const gmail=provider.hostname==='mail.google.com';
      const body=gmail?'class="a3s aiL"':'data-testid="message-body"';
      const message=markup=>`<article class="adn"><div ${body}>${markup}</div></article>`;
      const first=message('<p id="selected-part">The meeting is tomorrow.</p><p>Demo Bank: verify your account immediately. <a href="https://outside.example/verify">https://demobank.example/</a></p>');
      const second=message('<p id="other-part">The other message contains unrelated details.</p>');
      const hiddenLink='<a style="visibility:hidden" href="https://hidden.example/verify">https://demobank.example/</a>';
      const card='<form action="https://external.example/"><input type="password"></form><p id="sidebar">Navigation text</p>';
      const transparentLink='<a style="opacity:0" href="https://transparent.example/verify">https://demobank.example/</a>';
      const single=message('The meeting is tomorrow.'+hiddenLink+transparentLink+
        '<span class="gD" email="inside-message@fixture.example">Example signature</span>');
      const linkEvidence=message(`<p><a href="https://destination.example/"><span id="label">${url}</span></a></p>`+
        '<p>Related: https://standalone.example/</p>');
      const clippedEvidence=message('<a href="https://same.example/notice">Notice</a> '.repeat(16)+
        '<a href="https://omitted.example/notice">Another notice</a>');
      const splitLong=message(`<p><span>${url}</span><b>/different</b><br>More details</p>`);
      const splitExact=message(`<p><span>${url.slice(0,-3)}</span><strong>${url.slice(-3)}</strong></p><p>More details</p>`);
      const partialStart=message(`<p>prefix${url}</p>`);
      const impersonatingSender='<article class="adn"><span class="gD" email="alerts@outside.example">Demo Bank Support</span>'
        +'<div class="a3s aiL">Please reply with your OTP.</div></article>';
      await browser.route(provider.origin+'/**',route=>route.fulfill({status:200,contentType:'text/html',
        body:route.request().url().includes('agent007-links')?linkEvidence:
          route.request().url().includes('agent007-clipped')?clippedEvidence:
          route.request().url().includes('agent007-split-long')?splitLong:
          route.request().url().includes('agent007-split-exact')?splitExact:
          route.request().url().includes('agent007-partial-start')?partialStart:
          route.request().url().includes('agent007-inbox')?card:
          route.request().url().includes('agent007-sender-name')?impersonatingSender:
          route.request().url().includes('agent007-single')?single:first+second+card}));
      await target.goto(provider.origin+'/agent007-thread');
      const tabId=await worker.evaluate(async origin=>{
        const find=chrome.tabs.query.bind(chrome.tabs);
        const results=await find({url:origin+'/*'});
        chrome.tabs.query=async filters=>filters.active&&filters.currentWindow?results:find(filters);
        return results[0]?.id;
      },provider.origin);
      assert.ok(tabId);
      await popup.locator('#webmail').click();
      await popup.getByText(/Select one open webmail message/).waitFor();
      assert.equal(await popup.locator('#result').isVisible(),false);
      await target.evaluate(()=>{
        const range=document.createRange();
        range.selectNodeContents(document.querySelector('#sidebar'));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      });
      await popup.locator('#webmail').click();
      await popup.getByText(/Select one open webmail message/).waitFor();
      assert.equal(await popup.locator('#result').isVisible(),false);
      await target.evaluate(()=>{
        const range=document.createRange();
        range.selectNodeContents(document.querySelector('#selected-part'));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      });
      await popup.locator('#webmail').click();
      await popup.getByRole('heading',{name:'No clear indicators in available evidence'}).waitFor();
      await target.evaluate(()=>{
        const range=document.createRange();
        range.setStartBefore(document.querySelector('#selected-part'));
        range.setEndAfter(document.querySelector('#other-part'));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      });
      await popup.locator('#webmail').click();
      await popup.getByText(/Select one open webmail message/).waitFor();
      assert.equal(await popup.locator('#result').isVisible(),false);
      await target.goto(provider.origin+'/agent007-single');
      await popup.locator('#webmail').click();
      await popup.getByRole('heading',{name:'No clear indicators in available evidence'}).waitFor();
      await popup.getByText('Evidence and coverage',{exact:true}).click();
      await popup.getByText('Sender: unavailable',{exact:true}).waitFor();
      assert.equal(await worker.evaluate(id=>globalThis.agent007BackgroundCaptures.includes(id),tabId),false);
      await target.goto(provider.origin+'/agent007-links');
      await popup.locator('#webmail').click();
      await popup.getByRole('heading',{name:/Suspicious/}).waitFor();
      const captured=await worker.evaluate(()=>globalThis.agent007EmailCapture);
      assert.deepEqual(captured.links,[{url:'https://destination.example/',label:url}]);
      assert.match(captured.urlText,/https:\/\/standalone\.example\//);
      assert.equal(captured.urlText.includes(url),false);
      await target.evaluate(()=>{
        const range=document.createRange();
        range.selectNodeContents(document.querySelector('#label'));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      });
      await popup.locator('#webmail').click();
      await popup.getByRole('heading',{name:/Suspicious/}).waitFor();
      const selectedLink=await worker.evaluate(()=>globalThis.agent007EmailCapture);
      assert.equal(selectedLink.text,url);
      assert.equal(selectedLink.urlText,'');
      assert.deepEqual(selectedLink.links,captured.links);
      await target.goto(provider.origin+'/agent007-clipped');
      await popup.locator('#webmail').click();
      await popup.getByRole('heading',{name:'No clear indicators in available evidence'}).waitFor();
      await popup.getByText('Evidence and coverage',{exact:true}).click();
      await popup.getByText('Destinations: unavailable',{exact:true}).waitFor();
      await target.goto(provider.origin+'/agent007-split-long');
      await popup.locator('#webmail').click();
      await popup.getByRole('heading',{name:'No clear indicators in available evidence'}).waitFor();
      assert.equal(await worker.evaluate(()=>globalThis.agent007EmailCapture.urlText),url+'/different\nMore details');
      await target.locator('article p > span').evaluate(span=>getSelection().selectAllChildren(span));
      await popup.locator('#webmail').click();
      await popup.getByRole('heading',{name:'No clear indicators in available evidence'}).waitFor();
      const clippedTail=await worker.evaluate(()=>globalThis.agent007EmailCapture);
      assert.equal(clippedTail.text,url);
      assert.equal(clippedTail.urlText,'');
      assert.equal(clippedTail.destinationsIncomplete,true);
      await target.goto(provider.origin+'/agent007-partial-start');
      await target.locator('article p').evaluate(p=>{
        const range=document.createRange();
        range.setStart(p.firstChild,'prefix'.length);
        range.setEnd(p.firstChild,p.firstChild.length);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      });
      await popup.locator('#webmail').click();
      await popup.getByRole('heading',{name:'No clear indicators in available evidence'}).waitFor();
      const clippedHead=await worker.evaluate(()=>globalThis.agent007EmailCapture);
      assert.equal(clippedHead.text,url);
      assert.equal(clippedHead.urlText,'');
      assert.equal(clippedHead.destinationsIncomplete,true);
      await target.goto(provider.origin+'/agent007-split-exact');
      await popup.locator('#webmail').click();
      await popup.getByRole('heading',{name:'Verified threat'}).waitFor();
      assert.equal(await worker.evaluate(()=>globalThis.agent007EmailCapture.urlText),url+'\nMore details');
      await target.locator('article p').first().evaluate(p=>getSelection().selectAllChildren(p));
      await popup.locator('#webmail').click();
      await popup.getByRole('heading',{name:'Verified threat'}).waitFor();
      assert.equal(await worker.evaluate(()=>globalThis.agent007EmailCapture.urlText),url);
      await target.goto(provider.origin+'/agent007-inbox');
      await target.locator('#sidebar').evaluate(p=>getSelection().selectAllChildren(p));
      await popup.locator('#webmail').click();
      await popup.getByText(/Select one open webmail message/).waitFor();
      assert.equal(await popup.locator('#result').isVisible(),false);
      if(gmail){
        await target.goto(provider.origin+'/agent007-sender-name');
        await popup.locator('#webmail').click();
        await popup.getByRole('heading',{name:/Suspicious/}).waitFor();
        await popup.locator('#result > ul').getByText(/sender name mentions Demo Bank.*outside\.example/).waitFor();
        for(const [mode,button] of [['email','#webmail'],['website','#page']]){
          const pending=await holdCapture(mode);
          try {
            await popup.locator(button).click();
            await pending.received();
            await target.reload();
          } finally {await pending.release();}
          await popup.getByText('The browser page changed. Run the check again.').waitFor();
          assert.equal(await popup.locator('#result').isVisible(),false);
        }
        await popup.locator('#webmail').click();
        await popup.getByRole('heading',{name:/Suspicious/}).waitFor();
      }
    }
    await browser.close();
    browser=await launchBrowser();
    // The installed-browser DevTools fixture must be loaded in each browser process.
    if(installedBrowser) assert.equal(await loadInstalledFixture(),id);
    const matchWorker=candidate=>new URL(candidate.url()).hostname===id;
    const restarted=browser.serviceWorkers().find(matchWorker)
      ??await browser.waitForEvent('serviceworker',{predicate:matchWorker,timeout:7000});
    assert.deepEqual(await restarted.evaluate(async()=>(await chrome.storage.local.get('pilotFeedback')).pilotFeedback),
      {sms:{false_warning:1,missed_scam:1}});
    await restarted.evaluate(async()=>{
      for(let attempt=0;attempt<50;attempt++){
        if((await chrome.declarativeNetRequest.getSessionRules()).length===1) return;
        await new Promise(done=>setTimeout(done,100));
      }
      throw new Error('The signed session rule was not restored at browser startup.');
    });
    const afterRestart=await browser.newPage();
    await afterRestart.goto(url);
    await afterRestart.getByRole('heading',{name:'Agent007 blocked navigation'}).waitFor();
    console.log('Browser smoke passed: Ask selection, signed blocking after restart, pause and expiry rechecks, advisory deduplication and scoped webmail fixtures.');
  }
  if(!process.argv.includes('--browser-only')) {
    const args=[...(executablePath?[]:[resolve('.')]),...(process.platform==='win32'?[]:['--disable-gpu']),'--inbound-demo'];
    if(process.platform!=='linux') args.push('--user-data-dir='+join(temporary,'electron'));
    if(process.platform==='linux') args.push('--ozone-platform=x11');
    const nativeStatus=join(temporary,'os-status.json');
    const reportedAt=Date.now();
    await writeFile(nativeStatus,JSON.stringify({schema:1,platform:process.platform,state:'active',
      reportedAt,validUntil:reportedAt+25_000}));
    electron=await _electron.launch({args,executablePath,env:{...process.env,XDG_CONFIG_HOME:desktopConfig,AGENT007_POLICY_KEY:key,
      AGENT007_NATIVE_STATUS_FILE:nativeStatus,AGENT007_OLLAMA_PORT:String(server.address().port),
      AGENT007_WEB_RISK_PORT:String(server.address().port)}});
    pet=await electron.firstWindow();
    await pet.getByRole('button',{name:'Open Agent007'}).waitFor();
    assert.equal(await pet.locator('#mascot img').getAttribute('src'),'agent-character.png');
    await pet.getByRole('button',{name:'Open Agent007'}).click();
    await pet.locator('#panel').waitFor({state:'visible'});
    // Windows shell z-order can override topmost; test the visible, usable companion there.
    assert.equal(await electron.evaluate(({BrowserWindow})=>{
      const companion=BrowserWindow.getAllWindows().find(window=>window.webContents.getURL().endsWith('/companion.html'));
      return process.platform==='win32'?companion?.isVisible():companion?.isAlwaysOnTop();
    }),true);
    let messenger;
    for(let attempt=0;attempt<40&&!messenger;attempt++){
      messenger=electron.windows().find(page=>page.url().endsWith('/messenger-demo.html'));
      if(!messenger) await new Promise(done=>setTimeout(done,50));
    }
    assert.ok(messenger,'The local demo messenger should open automatically.');
    await assert.rejects(pet.evaluate(()=>window.agent007Demo.deliver('ordinary')),/Untrusted demo message request/);
    await messenger.getByRole('button',{name:'Deliver ordinary message'}).click();
    await messenger.locator('#assessment[data-verdict="no_clear_indicators"]').waitFor();
    await pet.locator('#notice').filter({hasText:/Demo Messenger.*No clear indicators/}).waitFor();
    await messenger.getByRole('button',{name:'Deliver suspicious message'}).click();
    await messenger.locator('#assessment[data-verdict="suspicious"]').waitFor();
    await pet.locator('#notice').filter({hasText:/Demo Messenger.*Suspicious/}).waitFor();
    await messenger.getByRole('button',{name:'Deliver suspicious email'}).click();
    await messenger.locator('#assessment[data-verdict="suspicious"]').waitFor();
    await pet.locator('#notice').filter({hasText:/Demo Inbox.*Suspicious/}).waitFor();
    await messenger.close();
    console.log('Demo Messenger smoke passed: automatic arrival checks and desktop companion alerts.');
    await pet.getByRole('textbox',{name:'Link, email or message'}).fill('Urgent: please share your bank OTP now.');
    await pet.getByRole('button',{name:'Check',exact:true}).click();
    await pet.locator('#result').filter({hasText:/This looks suspicious/}).waitFor();
    await pet.getByRole('textbox',{name:'Link, email or message'}).fill(
      'A card purchase was reported. If this was not you, call this number: +1 202 555 0144.');
    await pet.getByRole('button',{name:'Check',exact:true}).click();
    await pet.locator('#result').filter({hasText:/A disputed transaction directs you to a number/}).waitFor();
    assert.doesNotMatch(await pet.locator('#result').textContent(),/555 0144/);
    await pet.evaluate(()=>{
      const dataTransfer=new DataTransfer();
      dataTransfer.items.add(new File([
        'From: Vendor <vendor@invoice.example>\r\nReply-To: request@elsewhere.example\r\nSubject: Invoice\r\n\r\nPlease update bank account details for our next payment.',
      ],'invoice.eml',{type:'message/rfc822'}));
      document.body.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
    });
    await pet.locator('#result').filter({hasText:/Call the recipient/}).waitFor();
    const nextWindow=electron.waitForEvent('window');
    await pet.getByRole('button',{name:'Full scanner'}).click();
    const win=await nextWindow;
    if(process.platform!=='darwin') {
      await win.getByText('OS filter recently reported active endpoint rules.').waitFor();
      const old=Date.now()-26_000;
      await writeFile(nativeStatus,JSON.stringify({schema:1,platform:process.platform,state:'active',
        reportedAt:old,validUntil:old+25_000}));
      await win.getByText('No current OS filter status.').waitFor();
    }
    await win.locator('#kind').selectOption('sms');
    await win.locator('#text').fill('Urgent! Demo Bank, verify your account immediately at https://lookalike.example/');
    await win.locator('#scan').click();
    await win.getByRole('heading',{name:/Suspicious/}).waitFor();
    const feedback=win.getByRole('button',{name:'Report a false warning'});
    await feedback.click();
    await win.getByText('Feedback counted on this device.').waitFor();
    assert.equal(await feedback.isEnabled(),false);
    await win.getByText('Local feedback counts',{exact:true}).click();
    await win.locator('#feedback-counts').filter({hasText:/"false_warning": 1/}).waitFor();
    const desktopData=await electron.evaluate(({app})=>app.getPath('userData'));
    assert.deepEqual(JSON.parse(await readFile(join(desktopData,'pilot-feedback.json'),'utf8')),{sms:{false_warning:1}});
    await win.locator('#kind').selectOption('email');
    const explainPayment=async()=>{
      await win.locator('#model').check();
      await win.locator('#text').fill('Urgent. Please update the bank account details for your next payment.');
      await win.locator('#scan').click();
      await win.locator('#local-explanation-status').waitFor({timeout:2000}).catch(async error=>{
        throw new Error('Expected pending local explanation. Status: '+await win.locator('#status').textContent()
          +' Result: '+await win.locator('#result').textContent(),{cause:error});
      });
      assert.match(await win.locator('#local-explanation-status').textContent(),/Reviewing evidence/);
      await win.getByRole('heading',{name:/Suspicious/}).waitFor();
    };
    const review=holdFixtureReply();
    try {
      await explainPayment();
      await review.received();
      assert.equal(await win.locator('#result > ul > li').count(),2);
      review.release();
      await win.locator('#local-explanation-status').waitFor({state:'detached',timeout:2500});
      assert.equal(await win.locator('#result > ul > li').count(),1);
      assert.match(await win.locator('#result > ul > li').textContent(),/new payment instructions/);
      await win.getByText('Model reviewed the highlighted findings.').waitFor();
    } finally {review.release();heldReview=undefined;}
    const superseded=holdFixtureReply();
    try {
      await explainPayment();
      await superseded.received();
      await win.locator('#model').uncheck();
      await win.locator('#text').fill('See you tomorrow.');
      await win.locator('#scan').click();
      const cleared=win.getByRole('heading',{name:'No clear indicators in available evidence'});
      await cleared.waitFor();
      superseded.release();
      await new Promise(resolve=>setTimeout(resolve,200));
      assert.equal(await cleared.isVisible(),true);
    } finally {superseded.release();heldReview=undefined;}
    await electron.evaluate(({dialog},path)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
    },fixturePath);
    await win.locator('#policy').click();
    await win.getByText(/Signed policy loaded/).waitFor();
    await win.locator('#text').fill(url);
    await win.locator('#check-open').click();
    await win.getByRole('heading',{name:'Verified threat'}).waitFor();
    assert.equal(await win.getByRole('button',{name:'Confirm and open'}).count(),0);
    await electron.evaluate(({clipboard},text)=>{
      const read=clipboard.readText;
      clipboard.readText=()=>{clipboard.readText=read;return text;};
    },oversizedText);
    await win.locator('#paste').click();
    await win.locator('#status').filter({hasText:/text is too long/}).waitFor();
    assert.equal(await win.locator('#result').isVisible(),false);
    assert.equal((await win.locator('#text').inputValue()).length,16_385);
    await win.locator('#scan').click();
    await win.locator('#status').filter({hasText:/text is too long/}).waitFor();
    await pet.evaluate(text=>{
      const dataTransfer=new DataTransfer();
      dataTransfer.setData('text/plain',text);
      document.body.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
    },oversizedText);
    await pet.locator('#result').filter({hasText:/text is too long/}).waitFor();
    assert.equal(await pet.locator('#result').getAttribute('data-verdict'),null);
    assert.equal((await pet.locator('#sample').inputValue()).length,16_385);
    await pet.getByRole('button',{name:'Check',exact:true}).click();
    await pet.locator('#result').filter({hasText:/text is too long/}).waitFor();
    await win.locator('#text').fill('https://dmeobank-verify.example/account');
    await win.locator('#check-open').click();
    await win.getByRole('heading',{name:/Suspicious/}).waitFor();
    await win.getByRole('button',{name:'Confirm and open'}).waitFor();
    await electron.evaluate(({shell})=>{
      globalThis.agent007OpenedUrls=[];
      shell.openExternal=async target=>{globalThis.agent007OpenedUrls.push(target);};
    });
    const staleUrl=origin+'/stale-confirmation';
    const staleCode=await win.evaluate(async target=>(await window.agent007.checkOpen(target)).code,staleUrl);
    assert.ok(staleCode);
    await win.locator('#text').fill('A different message');
    await win.getByRole('button',{name:'Confirm and open'}).waitFor({state:'detached'});
    await assert.rejects(win.evaluate(code=>window.agent007.open(code),staleCode),/Run Check and open again/);
    const replacedCode=await win.evaluate(async target=>(await window.agent007.checkOpen(target)).code,staleUrl);
    assert.ok(replacedCode);
    await win.evaluate(()=>window.agent007.scan({kind:'sms',text:'New message'},false));
    await assert.rejects(win.evaluate(code=>window.agent007.open(code),replacedCode),/Run Check and open again/);
    await win.locator('#text').fill(staleUrl);
    await win.locator('#check-open').click();
    const confirmation=win.getByRole('button',{name:'Confirm and open'});
    await confirmation.waitFor();
    const editDuringCheck=holdFixtureReply(staleUrl);
    try {
      await confirmation.click();
      await editDuringCheck.received();
      await win.locator('#text').fill('Edited during the reputation check');
      editDuringCheck.release();
      await win.getByText(/Run Check and open again/).waitFor({timeout:5000});
      assert.deepEqual(await electron.evaluate(()=>globalThis.agent007OpenedUrls),[]);
    } finally {editDuringCheck.release();heldReputation=undefined;}
    const policyUpdate=join(temporary,'updated-policy.json');
    const writeUpdate=async(version,additional=[])=>{
      const base=JSON.parse(raw.toString());
      const updated=Buffer.from(JSON.stringify({...base,version,rules:[
        ...base.rules,...[raceUrl,...additional].map(target=>({
          kind:'url',target,expiresAt,source:'local policy race fixture',
        })),
      ]}));
      await writeFile(policyUpdate,JSON.stringify({payload:updated.toString('base64'),
        signature:sign(null,updated,privateKey).toString('base64')}));
    };
    await writeUpdate(2);
    await electron.evaluate(({dialog},path)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
    },policyUpdate);
    await win.locator('#text').fill(raceUrl);
    await win.locator('#check-open').click();
    const confirm=win.getByRole('button',{name:'Confirm and open'});
    await confirm.waitFor();
    const raced=holdFixtureReply(raceUrl);
    try{
      await confirm.click();
      await raced.received();
      assert.equal(await win.evaluate(()=>window.agent007.loadPolicy()),'updated-policy.json');
      raced.release();
      await win.getByText(/Destination blocked by a verified rule/).waitFor({timeout:5000});
      assert.deepEqual(await electron.evaluate(()=>globalThis.agent007OpenedUrls),[]);
    } finally {raced.release();heldReputation=undefined;}
    await writeUpdate(3);
    const imports=await win.evaluate(()=>Promise.allSettled([window.agent007.loadPolicy(),window.agent007.loadPolicy()]));
    assert.deepEqual(imports.map(result=>result.status).sort(),['fulfilled','rejected']);
    const scanRaceUrl=origin+'/verified-during-scan';
    const attachmentUrl='https://attachment-fixture.example/verify';
    await writeUpdate(4,[scanRaceUrl,attachmentUrl]);
    const heldScan=holdFixtureReply(scanRaceUrl);
    const pendingScan=win.evaluate(target=>window.agent007.checkOpen(target),scanRaceUrl);
    try{
      await heldScan.received();
      await win.evaluate(()=>window.agent007.loadPolicy());
      heldScan.release();
      const result=await pendingScan;
      assert.equal(result.assessment.verdict,'verified_threat');
      assert.equal(result.code,undefined);
    } finally {
      heldScan.release();
      heldReputation=undefined;
      await pendingScan.catch(()=>{});
    }
    const attachmentMail=join(temporary,'qr-invoice.eml');
    const qrPng=await readFile(new URL('../tests/fixtures/attachment-url-qr.png',import.meta.url));
    const precedingAttachments=Array.from({length:4},()=>['--qr-fixture','Content-Type: application/pdf',
      'Content-Disposition: attachment','','Synthetic placeholder']).flat();
    await writeFile(attachmentMail,['Subject: QR fixture','MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="qr-fixture"','','--qr-fixture','Content-Type: text/plain','','See attached.',
      ...precedingAttachments,'--qr-fixture','Content-Type: image/png','Content-Disposition: attachment',
      'Content-Transfer-Encoding: base64','',qrPng.toString('base64'),'--qr-fixture--',''].join('\r\n'));
    await electron.evaluate(({dialog},path)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
    },attachmentMail);
    await win.getByRole('button',{name:'Open .eml',exact:true}).click();
    await win.getByRole('heading',{name:'Verified threat'}).waitFor();
    await win.getByText('Evidence and coverage',{exact:true}).click();
    await win.getByText(/A QR code was decoded/).waitFor();
    await win.getByText('Attachment QR inspection: unavailable',{exact:true}).waitFor();
    const allowed=origin+'/confirmed-benign';
    await win.evaluate(async target=>{
      const {code}=await window.agent007.checkOpen(target);
      await window.agent007.open(code);
    },allowed);
    assert.deepEqual(await electron.evaluate(()=>globalThis.agent007OpenedUrls),[allowed]);
    console.log('Desktop smoke passed: immediate scan, late model reply isolation, serialized policy imports and verified Check and open.');
    await electron.close(); electron=undefined;
    electron=await _electron.launch({args,executablePath,env:{...process.env,XDG_CONFIG_HOME:desktopConfig,AGENT007_POLICY_KEY:key}});
    pet=await electron.firstWindow();
    await pet.getByRole('button',{name:'Open Agent007'}).click();
    const reopened=electron.waitForEvent('window');
    await pet.getByRole('button',{name:'Full scanner'}).click();
    const relaunched=await reopened;
    await relaunched.getByText('Signed policy active for desktop checks.').waitFor();
    await relaunched.locator('#text').fill(url);
    await relaunched.locator('#check-open').click();
    await relaunched.getByRole('heading',{name:'Verified threat'}).waitFor();
    await relaunched.close();

    if(['linux','win32'].includes(process.platform)&&process.env.AGENT007_TEST_WINDOW_OCR==='1'){
      const watchUrl='https://demobank-verify.example/login';
      const fixtureWindow=electron.waitForEvent('window');
      await electron.evaluate(async({BrowserWindow},watchUrl)=>{
        const window=new BrowserWindow({x:40,y:40,width:820,height:480,title:'OCR sample',backgroundColor:'#ffffff'});
        await window.loadURL('data:text/html,'+encodeURIComponent('<title>OCR sample</title>'
          +'<body style="font:32px sans-serif;margin:42px;color:#111;background:#fff">'
          +'<p>URGENT: Your bank account is blocked.</p><p>Verify your account at</p><p>'+watchUrl+'</p></body>'));
      },watchUrl);
      const fixturePage=await fixtureWindow;
      const startWatch=async(language)=>{
        await pet.getByRole('button',{name:'Watch an app window'}).click();
        await pet.getByText('Choose the app window you want to check.').waitFor({timeout:7000});
        await pet.getByRole('combobox',{name:'App window to watch'}).selectOption({label:'OCR sample'});
        if(language) await pet.getByRole('combobox',{name:'Text language'}).selectOption(language);
        await pet.getByRole('button',{name:'Start',exact:true}).click();
      };
      const notice=pet.locator('#notice');
      const stopWatch=async()=>{
        await pet.getByRole('button',{name:'Stop window checks'}).click();
        await pet.getByText('Window checks stopped.').waitFor();
        assert.equal((await notice.textContent()).trim(),'');
      };
      await startWatch();
      await pet.locator('#window-status').filter({hasText:/Live · \d+ checks/}).waitFor({timeout:18_000});
      await notice.filter({hasText:/App window.*Suspicious/}).waitFor({timeout:18_000});
      assert.doesNotMatch(await notice.textContent(),/demobank-verify\.example/);
      const scannerWindow=electron.waitForEvent('window');
      await pet.getByRole('button',{name:'Full scanner'}).click();
      const scanner=await scannerWindow;
      await electron.evaluate(({dialog},path)=>{
        dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
      },policyUpdate);
      await writeUpdate(5,[watchUrl]);
      await scanner.evaluate(()=>window.agent007.loadPolicy());
      await notice.filter({hasText:/App window.*Verified threat/}).waitFor({timeout:18_000});
      await writeUpdate(6);
      await scanner.evaluate(()=>window.agent007.loadPolicy());
      await notice.filter({hasText:/App window.*Suspicious/}).waitFor({timeout:18_000});
      await scanner.close();
      await stopWatch();
      await fixturePage.locator('body').evaluate(body=>{body.textContent='Hello. Our meeting is tomorrow at ten.';});
      await startWatch();
      await notice.filter({hasText:/App window.*No clear indicators/}).waitFor({timeout:18_000});
      await stopWatch();
      await fixturePage.locator('body').evaluate(body=>{body.textContent='';});
      await startWatch();
      // Native windows can include readable title bars even when their contents are blank.
      // Verify the empty-frame OCR result with an actual blank image while capture is active.
      await pet.waitForFunction(async()=>{
        const canvas=document.createElement('canvas');canvas.width=320;canvas.height=200;
        const context=canvas.getContext('2d');context.fillStyle='white';context.fillRect(0,0,320,200);
        const image=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        const result=await window.companion.frame(await image.arrayBuffer());
        return result?.characters===0&&result.report===null;
      },undefined,{timeout:18_000,polling:1000});
      await stopWatch();
      if(process.env.AGENT007_TEST_SCREEN_CAPTURE==='1') {
        await pet.getByRole('button',{name:'Watch a screen',exact:true}).click();
        await pet.getByText('Choose a screen. All visible text on that screen will be checked locally.').waitFor();
        await pet.getByRole('button',{name:'Start',exact:true}).click();
        await pet.locator('#window-status').filter({hasText:/Live · \d+ checks/}).waitFor({timeout:18_000});
        await stopWatch();
      }
      if(process.env.AGENT007_TEST_WINDOW_OCR_LANGUAGES==='1'){
        await fixturePage.locator('body').evaluate(body=>{
          body.style.font='46px "Noto Sans Kannada", sans-serif';
          body.textContent='ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಯ ಒಟಿಪಿ ಕಳುಹಿಸಿ.';
        });
        await startWatch('kan+eng');
        await notice.filter({hasText:/App window.*Suspicious/}).waitFor({timeout:18_000});
        await stopWatch();
        await fixturePage.locator('body').evaluate(body=>{
          body.style.font='42px "Noto Sans Devanagari", sans-serif';
          body.innerHTML='<p>आपका बैंक खाता बंद है।</p><p>https://example.test/notice</p>';
        });
        await startWatch('hin+eng');
        await notice.filter({hasText:/App window.*Suspicious/}).waitFor({timeout:18_000});
        await stopWatch();
      }
      await fixturePage.close();
      console.log('Desktop window watch passed: local OCR, policy updates on unchanged text, coded verdict and notice cleanup.');
    }

    const payload=Buffer.from(JSON.stringify({type:'explain',assessment:{
      verdict:'suspicious',action:'verify_payment',coverage:{content:'observed'},
      evidence:[{id:'E1',source:'email',code:'payment_request',detail:'fixture-secret-740'}],
    }}));
    const frame=Buffer.alloc(4);frame.writeUInt32LE(payload.length);
    const nativeArgs=[...args,'--native-host'];
    // Hosted Ubuntu's desktop tests lack the Electron namespace sandbox.
    // This process opens no renderer and talks only to a loopback fixture.
    if(process.platform==='linux'&&process.env.CI) nativeArgs.push('--no-sandbox');
    const windowsHost=process.env.AGENT007_WINDOWS_MODEL_HOST;
    const hostExecutable=windowsHost??(process.platform==='win32'?process.execPath:executablePath??electronPath);
    const hostArgs=windowsHost?[]:process.platform==='win32'?['dist/native/model-host.cjs']:nativeArgs;
    const child=spawn(hostExecutable,hostArgs,
      {env:{...process.env,AGENT007_OLLAMA_PORT:String(server.address().port)},stdio:['pipe','pipe','pipe']});
    try {
      const output=[], diagnostics=[];
      child.stdout.on('data',chunk=>output.push(chunk));
      child.stderr.on('data',chunk=>diagnostics.push(chunk));
      const closed=once(child,'close');
      child.stdin.end(Buffer.concat([frame,payload]));
      const timer=setTimeout(()=>child.kill(),8000);
      const [exit,signal]=await closed;clearTimeout(timer);
      assert.equal(exit,0,`Native model host exited with ${signal??exit}. ${Buffer.concat(diagnostics).toString().slice(0,2000)}`);
      const data=Buffer.concat(output);
      assert.equal(data.readUInt32LE(0),data.length-4);
      assert.deepEqual(JSON.parse(data.subarray(4).toString()),{ok:true,model:{evidenceIds:['E1'],action:'verify_payment'}});
      console.log('Native messaging smoke passed: framed IPC, redacted model request, one read-only tool round and allowlisted response.');
    } finally {if(child.exitCode===null&&child.signalCode===null) child.kill();}
  }
  await browserTest?.();
} finally {
  await Promise.allSettled([electron?.close(),browser?.close()]);
  await new Promise(done=>server.close(done));
  await rm(temporary,{recursive:true,force:true});
  execFileSync(process.execPath,['scripts/build.mjs'],{env:process.env,stdio:'inherit'});
}
