import { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, screen, shell, Tray } from 'electron';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import { basename, join, isAbsolute } from 'node:path';
import { MAX_MIME, parseEmail } from '../core/email';
import { addFeedback, readFeedback, readFeedbackCounts } from '../core/feedback';
import { cloudEndpoint, explainInCloud, explainLocally, modelPreview } from '../core/model';
import { localWebRisk } from '../core/reputation';
import { exactLookup, verifyPolicy, type Policy } from '../core/policy';
import { activeReputationMatch, assess, isScanRequest, parseTarget, previewScanText, type Assessment } from '../core/scan';
import {askAgent} from '../core/agent';
import {assessArrival} from '../core/inbound-agent';
import {fetchWebsitePage} from './website-fetch';
import { nativeStatusLabels } from './native-status-labels';
import { nativeStatusPath, readNativeStatus } from './native-status';
import { showInboundDemo } from './inbound-demo';
import { connectNativeHost } from './native-messaging';
import { serveCompanion } from './companion-bridge';
import {companionNotice} from '../core/companion';
import {readWindowText,windowLanguages,type WindowLanguage} from './window-ocr';
import {installBrowserHost} from './browser-setup';

// Transparent companion rendering and desktop capture can produce blank frames on
// Windows GPU drivers. Use the same software path for normal launches and tests.
if(process.platform==='win32') app.disableHardwareAcceleration();
if(process.env.AGENT007_USER_DATA&&isAbsolute(process.env.AGENT007_USER_DATA)) app.setPath('userData',process.env.AGENT007_USER_DATA);

let window: BrowserWindow | undefined;
let tray: Tray | undefined;
let companion:BrowserWindow|undefined;
let bridge:ReturnType<typeof serveCompanion>|undefined;
let expanded=false;
let widgetAnchor:{x:number;y:number}|undefined;
let widgetDrag:{screenX:number;screenY:number;windowX:number;windowY:number}|undefined;
let widgetSaveTimer:NodeJS.Timeout|undefined;
let captureOptions:{sources:Electron.DesktopCapturerSource[];languages:WindowLanguage[];until:number}|undefined;
let captureTarget:{source:Electron.DesktopCapturerSource;language:WindowLanguage}|undefined;
let captureSession:{cancel:AbortController;language:WindowLanguage;discord:boolean;seen?:Set<string>;
  checks?:Promise<void>;queued?:number}|undefined;
let ocrBusy=false;
let policy: Policy | undefined;
let policyVersion = 0;
let policyQueue=Promise.resolve();
let feedbackQueue=Promise.resolve();
let openGeneration = 0;
let openTicket: {url: string; code: string; expiresAt: number} | undefined;
function invalidateOpen(){
  openTicket=undefined;
  return ++openGeneration;
}
const statusPath=nativeStatusPath();
const osProtection=()=>readNativeStatus(statusPath,process.platform);
const trustedKey = process.env.AGENT007_POLICY_KEY ?? '';
const endpoint = cloudEndpoint(process.env.AGENT007_CLOUD_ENDPOINT);
const reputation = localWebRisk(process.env.AGENT007_WEB_RISK_PORT);
const policyLookup = async (url:string) => {
  const signed=exactLookup(policy,url);
  if(signed.match || !reputation) return signed;
  const provider=await reputation(url);
  await policyQueue;
  const latest=exactLookup(policy,url);
  return latest.match?latest:provider;
};
type ExplanationTarget = 'local'|'cloud';
const explanationTickets=new Map<string,{target:ExplanationTarget;result:Assessment;expiresAt:number}>();
let explanationGeneration=0;
function beginExplanationScan() {
  explanationTickets.clear();
  return ++explanationGeneration;
}
function offerExplanation(result:Assessment,useModel:boolean,generation:number) {
  if(generation!==explanationGeneration) return {assessment:result};
  const now=Date.now();
  for(const [code,ticket] of explanationTickets) if(ticket.expiresAt<=now) explanationTickets.delete(code);
  const issue=(target:ExplanationTarget)=>{
    while(explanationTickets.size>=8) explanationTickets.delete(explanationTickets.keys().next().value!);
    const code=crypto.randomUUID();
    explanationTickets.set(code,{target,result,expiresAt:now+60_000});
    return code;
  };
  const hasEvidence=result.evidence.length>0;
  return {assessment:result,
    local:useModel&&hasEvidence?issue('local'):undefined,
    cloud:endpoint&&hasEvidence?{
      code:issue('cloud'),destination:new URL(endpoint).origin,payload:{...modelPreview(result),action:result.action},
    }:undefined,
  };
}
function takeExplanation(code:unknown,target:ExplanationTarget) {
  if(typeof code!=='string') throw new Error('Run a current manual scan first.');
  const ticket=explanationTickets.get(code);
  if(!ticket||ticket.target!==target||ticket.expiresAt<=Date.now()) throw new Error('Run a current manual scan first.');
  explanationTickets.delete(code);
  return ticket.result;
}

function allowedScan(request:unknown) {
  if(!isScanRequest(request)) throw new Error('Invalid scan request.');
  return assess(request,policyLookup);
}

async function manualScan(request:unknown) {
  if(!isScanRequest(request)) throw new Error('Invalid scan request.');
  const local=await allowedScan(request);
  if(local.verdict==='verified_threat') return local;
  const fallback=(model:Assessment['coverage'][string]='unavailable'):Assessment=>request.screenshot?{
    verdict:'unable_to_assess',action:'review_coverage',evidence:[],coverage:{model},
  }:{...local,coverage:{...local.coverage,model}};
  if(process.env.AGENT007_ENABLE_AGENT!=='1') return request.screenshot?fallback():local;
  const agent=await askAgent(request,policyLookup,fetch,
    Number(process.env.AGENT007_OLLAMA_PORT??11434),fetchWebsitePage);
  return agent.decisionSource==='qwen'?agent:fallback(agent.coverage.model);
}

const policyFile = () => join(app.getPath('userData'),'signed-policy.json');
const feedbackFile = () => join(app.getPath('userData'),'pilot-feedback.json');
async function loadFeedback() {
  try {
    const file=feedbackFile();
    if((await stat(file)).size>4096) throw new Error('Pilot feedback file is too large.');
    return readFeedbackCounts(JSON.parse(await readFile(file,'utf8')));
  } catch(error) {
    if((error as NodeJS.ErrnoException).code==='ENOENT') return {};
    throw error;
  }
}
async function restorePolicy() {
  try {
    const file=policyFile();
    if((await stat(file)).size>768_256) return;
    const signed=JSON.parse(await readFile(file,'utf8'));
    const next=await verifyPolicy(signed,trustedKey,0);
    if(next.expiresAt>Date.now()) policy=next;
    policyVersion=next.version;
  } catch { /* A missing, expired or invalid saved snapshot leaves reputation unavailable. */ }
}

function show() {
  if (!window || window.isDestroyed()) {
    window = new BrowserWindow({
      width: 760, height: 860, minWidth: 510, minHeight: 580, show:false,
      backgroundColor: '#f6f7f9', title: 'Agent007',
      webPreferences: {preload: join(__dirname, 'preload.cjs'), contextIsolation:true, sandbox:true, nodeIntegration:false},
    });
    window.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.once('closed',invalidateOpen);
    window.once('ready-to-show', () => window?.show());
    void window.loadFile(join(__dirname,'index.html'));
  } else { window.show(); window.focus(); }
}
function sender(event: Electron.IpcMainInvokeEvent) {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
    throw new Error('Untrusted desktop request.');
  }
}
function positionCompanion() {
  if(!companion||companion.isDestroyed()) return;
  const display=widgetAnchor?screen.getDisplayNearestPoint(widgetAnchor):screen.getPrimaryDisplay();
  const {x,y,width,height}=display.workArea;
  const w=Math.min(width,expanded?370:130);
  const h=Math.min(height,expanded?540:150);
  const anchor=widgetAnchor??{x:x+width-16,y:y+height-16};
  const left=Math.max(x,Math.min(Math.round(anchor.x-w),x+width-w));
  const top=Math.max(y,Math.min(Math.round(anchor.y-h),y+height-h));
  companion.setBounds({x:left,y:top,width:w,height:h});
  widgetAnchor={x:left+w,y:top+h};
}
const widgetPositionFile=()=>join(app.getPath('userData'),'widget-position.json');
function saveWidgetPosition(){
  if(widgetSaveTimer) clearTimeout(widgetSaveTimer);
  widgetSaveTimer=setTimeout(()=>{
    if(widgetAnchor) void writeFile(widgetPositionFile(),JSON.stringify(widgetAnchor)).catch(()=>{});
  },250);
}
async function restoreWidgetPosition(){
  try {
    const value=JSON.parse(await readFile(widgetPositionFile(),'utf8'));
    if(Number.isFinite(value.x)&&Number.isFinite(value.y)) widgetAnchor={x:value.x,y:value.y};
  } catch {/* Start at the screen corner until a position is saved. */}
}
const runCompositor=promisify(execFile);
const pendingPins=new WeakSet<BrowserWindow>();
async function pinOnHyprland(target:BrowserWindow){
  if(process.platform!=='linux'||!process.env.HYPRLAND_INSTANCE_SIGNATURE) return;
  for(let attempt=0;attempt<4;attempt++){
    if(target.isDestroyed()||!target.isVisible()) return;
    const {stdout}=await runCompositor('hyprctl',['clients','-j'],{timeout:1200});
    const windows=JSON.parse(stdout) as {pid:number;title:string;address:string;pinned:boolean}[];
    const current=windows.find(item=>item.pid===process.pid&&item.title==='Agent007 Companion');
    if(current&&/^0x[0-9a-f]+$/i.test(current.address)){
      if(!current.pinned) await runCompositor('hyprctl',['eval',
        `hl.dispatch(hl.dsp.window.pin({window="address:${current.address}"}))`],{timeout:1200});
      return;
    }
    await new Promise(resolve=>setTimeout(resolve,150));
  }
}
function showCompanion() {
  const show=(target:BrowserWindow)=>{
    if(process.platform==='win32'||process.platform==='linux'&&process.env.XDG_SESSION_TYPE==='wayland'
      &&app.commandLine.getSwitchValue('ozone-platform')!=='x11') target.show();
    else target.showInactive();
    if(!pendingPins.has(target)){
      pendingPins.add(target);
      void pinOnHyprland(target).catch(()=>{}).finally(()=>pendingPins.delete(target));
    }
  };
  if(companion&&!companion.isDestroyed()){show(companion);return;}
  expanded=false;
  const area=screen.getPrimaryDisplay().workArea;
  companion=new BrowserWindow({x:area.x+area.width-146,y:area.y+area.height-166,width:130,height:150,
    title:'Agent007 Companion',show:false,frame:false,transparent:true,resizable:false,skipTaskbar:process.platform!=='win32',
    alwaysOnTop:true,hasShadow:false,webPreferences:{preload:join(__dirname,'preload.cjs'),partition:'agent007-companion',contextIsolation:true,sandbox:true,nodeIntegration:false}});
  if(process.platform==='darwin') companion.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true});
  companion.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  companion.webContents.on('will-navigate',event=>event.preventDefault());
  companion.once('closed',()=>{stopWindowCapture();companion=undefined;});
  const contents=companion.webContents;
  contents.session.setPermissionRequestHandler((requester,permission,permit,details)=>
    permit(requester===contents&&permission==='display-capture'&&details.isMainFrame&&!!captureTarget));
  contents.session.setDisplayMediaRequestHandler((request,permit)=>{
    const target=captureTarget;
    if(!target||request.frame!==contents.mainFrame||!request.userGesture||!request.videoRequested||request.audioRequested){permit(null);return;}
    captureTarget=undefined;
    captureSession={cancel:new AbortController(),language:target.language,
      discord:process.platform==='linux'&&/(?:^|\s[|–-]\s)Discord$/i.test(target.source.name.trim())};
    permit({video:target.source});
  });
  companion.once('ready-to-show',()=>{positionCompanion();if(companion) show(companion);});
  void companion.loadFile(join(__dirname,'companion.html'));
}
function companionSender(event:Electron.IpcMainInvokeEvent){
  if(!companion||event.sender!==companion.webContents||event.senderFrame!==companion.webContents.mainFrame)
    throw new Error('Untrusted companion request.');
}
ipcMain.handle('companion-toggle',(event,open:unknown)=>{
  companionSender(event);expanded=open===true;positionCompanion();
});
ipcMain.handle('companion-drag-start',(event,x:unknown,y:unknown)=>{
  companionSender(event);
  if(typeof x!=='number'||typeof y!=='number'||!Number.isFinite(x)||!Number.isFinite(y)) return;
  const bounds=companion!.getBounds();
  widgetDrag={screenX:x,screenY:y,windowX:bounds.x,windowY:bounds.y};
});
ipcMain.handle('companion-drag-move',(event,x:unknown,y:unknown)=>{
  companionSender(event);
  if(!widgetDrag||typeof x!=='number'||typeof y!=='number'||!Number.isFinite(x)||!Number.isFinite(y)) return;
  const w=companion!.getBounds().width,h=companion!.getBounds().height;
  const left=widgetDrag.windowX+x-widgetDrag.screenX;
  const top=widgetDrag.windowY+y-widgetDrag.screenY;
  const area=screen.getDisplayNearestPoint({x:Math.round(left+w/2),y:Math.round(top+h/2)}).workArea;
  const clampedX=Math.max(area.x,Math.min(Math.round(left),area.x+area.width-w));
  const clampedY=Math.max(area.y,Math.min(Math.round(top),area.y+area.height-h));
  companion!.setPosition(clampedX,clampedY);
  widgetAnchor={x:clampedX+w,y:clampedY+h};
  saveWidgetPosition();
});
ipcMain.handle('companion-drag-end',event=>{
  companionSender(event);widgetDrag=undefined;
});
ipcMain.handle('companion-settings',event=>{companionSender(event);show();});
ipcMain.handle('companion-scan',(event,request:unknown)=>{companionSender(event);return manualScan(request);});
ipcMain.handle('companion-email',async(event,bytes:unknown)=>{
  companionSender(event);
  if(!(bytes instanceof ArrayBuffer)||bytes.byteLength>MAX_MIME) throw new Error('Choose an original .eml under 5 MiB.');
  return manualScan(await parseEmail(new Uint8Array(bytes)));
});
ipcMain.handle('companion-current',event=>{companionSender(event);return bridge?.current();});
ipcMain.handle('browser-setup',async(event,id:unknown)=>{
  sender(event);
  if(typeof id!=='string') throw new Error('Enter the Agent007 extension ID.');
  const bundle=app.isPackaged?join(process.resourcesPath,'browser-host'):join(__dirname,'..','native');
  return installBrowserHost(id.trim(),bundle,app.getPath('userData'),join(app.getPath('appData'),'agent007-browser-host'));
});
function stopWindowCapture(){
  captureSession?.cancel.abort();captureSession=undefined;captureOptions=undefined;captureTarget=undefined;
}
ipcMain.handle('companion-windows',async(event,mode:unknown)=>{
  companionSender(event);
  if(process.platform!=='linux'&&process.platform!=='win32') throw new Error('Local window checks are available on Linux and Windows.');
  stopWindowCapture();
  const languages=await windowLanguages();
  const type=mode==='screen'?'screen':'window';
  const sources=(await desktopCapturer.getSources({types:[type],thumbnailSize:{width:0,height:0}}))
    .filter(source=>source.id.startsWith(type+':')&&source.name&&!source.name.startsWith('Agent007')).slice(0,40);
  captureOptions={sources,languages:languages.map(language=>language.id),until:Date.now()+60_000};
  return {languages,windows:sources.map(({id,name})=>({id,name:name.slice(0,100)}))};
});
ipcMain.handle('companion-window-select',(event,id:unknown,selectedLanguage:unknown)=>{
  companionSender(event);
  const source=captureOptions&&captureOptions.until>Date.now()&&captureOptions.sources.find(item=>item.id===id);
  const language=captureOptions?.languages.find(item=>item===selectedLanguage);
  if(!source||!language) throw new Error('Choose an available app window and text language.');
  captureTarget={source,language};captureOptions=undefined;
});
ipcMain.handle('companion-window-frame',async(event,pixels:unknown)=>{
  companionSender(event);
  const active=captureSession;
  if(!active||ocrBusy||!(pixels instanceof ArrayBuffer)||!pixels.byteLength||pixels.byteLength>1024*1024) return;
  ocrBusy=true;
  try {
    const signal=AbortSignal.any([active.cancel.signal,AbortSignal.timeout(8000)]);
    const text=(await readWindowText(pixels,active.language,signal)).trim();
    if(active!==captureSession) return;
    const result=text?await assess({kind:'sms',text},url=>exactLookup(policy,url)):undefined;
    if(active!==captureSession) return;
    if(active.discord&&text){
      const lines=text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
      const previous=active.seen;
      const added=lines.filter(line=>!previous?.has(line));
      active.seen=new Set([...(previous??[]),...added].slice(-250));
      const excerpt=added.join('\n');
      if(previous&&excerpt.length>=24&&Notification.isSupported()&&(active.queued??0)<4){
        active.queued=(active.queued??0)+1;
        active.checks=(active.checks??Promise.resolve()).then(async()=>{
          if(active!==captureSession) return;
          const {assessment,usedModel}=await assessArrival('sms',excerpt,{
            enableModel:process.env.AGENT007_ENABLE_AGENT==='1',
            port:Number(process.env.AGENT007_OLLAMA_PORT??11434),lookup:url=>exactLookup(policy,url),
          });
          if(active!==captureSession||!['suspicious','verified_threat'].includes(assessment.verdict)) return;
          new Notification({title:'Agent007 · Discord window',
            body:(usedModel?'Qwen + local message classifier. ':'')+
              'New visible text contains a possible scam signal. Verify independently before acting.'}).show();
        }).catch(()=>{}).finally(()=>{active.queued=(active.queued??1)-1;});
      }
    }
    return {report:result?companionNotice(result,'window'):null,characters:text.length,checkedAt:Date.now()};
  } finally {ocrBusy=false;}
});
ipcMain.handle('companion-window-stop',event=>{companionSender(event);stopWindowCapture();});
ipcMain.handle('scan', (event, request: unknown, model: unknown) => {
  sender(event);
  invalidateOpen();
  const generation=beginExplanationScan();
  return manualScan(request).then(assessment=>offerExplanation(assessment,model===true,generation));
});
ipcMain.handle('paste', async event => {
  sender(event);
  return previewScanText(await clipboard.readText());
});
ipcMain.handle('email', async (event, useModel: unknown) => {
  sender(event);
  invalidateOpen();
  const generation=beginExplanationScan();
  const result = await dialog.showOpenDialog(window!, {
    properties:['openFile'], filters:[{name:'Original email', extensions:['eml']}],
  });
  if (result.canceled) return null;
  const file = result.filePaths[0];
  if (!file.toLowerCase().endsWith('.eml') || (await stat(file)).size > MAX_MIME) throw new Error('Choose an original .eml under 5 MiB.');
  return offerExplanation(await manualScan(await parseEmail(await readFile(file))),useModel===true,generation);
});
ipcMain.handle('local-explain',(event,code:unknown)=>{
  sender(event);
  const assessment=takeExplanation(code,'local');
  return explainLocally(assessment,fetch,Number(process.env.AGENT007_OLLAMA_PORT??11434)).catch(()=>undefined);
});
ipcMain.handle('cloud-explain',(event,code:unknown)=>{
  sender(event);
  const assessment=takeExplanation(code,'cloud');
  return endpoint?explainInCloud(endpoint,assessment).catch(()=>undefined):undefined;
});
ipcMain.handle('dismiss-cloud',(event,code:unknown)=>{
  sender(event);
  if(typeof code==='string'&&explanationTickets.get(code)?.target==='cloud') explanationTickets.delete(code);
});
ipcMain.handle('feedback-counts',async event=>{
  sender(event);
  await feedbackQueue;
  return loadFeedback();
});
ipcMain.handle('feedback',(event,value:unknown)=>{
  sender(event);
  const report=readFeedback(value);
  const update=feedbackQueue.then(async()=>{
    const destination=feedbackFile();
    const counts=addFeedback(await loadFeedback(),report);
    const pending=destination+'.'+crypto.randomUUID();
    await mkdir(app.getPath('userData'),{recursive:true});
    try {
      await writeFile(pending,JSON.stringify(counts),{mode:0o600,flag:'wx'});
      await rename(pending,destination);
    } finally {await rm(pending,{force:true}).catch(()=>{});}
  });
  feedbackQueue=update.catch(()=>{});
  return update;
});
ipcMain.handle('os-protection-status',event=>{sender(event);return osProtection();});
ipcMain.handle('policy-status',event=>{sender(event);return Boolean(policy && policy.expiresAt>Date.now());});
ipcMain.handle('load-policy', async event => {
  sender(event);
  const result = await dialog.showOpenDialog(window!, {properties:['openFile'], filters:[{name:'Signed policy', extensions:['json']}]});
  if (result.canceled) return null;
  const file = result.filePaths[0];
  if ((await stat(file)).size > 768_256) throw new Error('Policy file is too large.');
  const raw=await readFile(file,'utf8');
  if(Buffer.byteLength(raw)>768_256) throw new Error('Policy file is too large.');
  const install=policyQueue.then(async()=>{
    const next=await verifyPolicy(JSON.parse(raw),trustedKey);
    if(next.version<=policyVersion) throw new Error('Policy version is not newer.');
    const destination=policyFile();
    const pending=destination+'.'+crypto.randomUUID();
    await mkdir(app.getPath('userData'),{recursive:true});
    try {
      await writeFile(pending,raw,{mode:0o600,flag:'wx'});
      await rename(pending,destination);
      policy=next;
      policyVersion=next.version;
    } finally {await rm(pending,{force:true}).catch(()=>{});}
    return basename(file);
  });
  policyQueue=install.then(()=>{},()=>{});
  return install;
});
ipcMain.handle('invalidate-open',event=>{sender(event);invalidateOpen();});
ipcMain.handle('check-open', async (event, value: unknown) => {
  sender(event);
  beginExplanationScan();
  const generation = invalidateOpen();
  const url = typeof value === 'string' ? parseTarget(value) : undefined;
  if (!url) throw new Error('Enter a valid HTTP or HTTPS URL.');
  const assessment = await allowedScan({kind:'url',url:url.url});
  if (assessment.verdict === 'verified_threat' || generation !== openGeneration) return {assessment};
  const code = crypto.randomUUID();
  openTicket = {url:url.url,code,expiresAt:Date.now()+60_000};
  return {assessment,code};
});
ipcMain.handle('open', async (event, code: unknown) => {
  sender(event);
  const ticket = openTicket;
  if (!ticket || code !== ticket.code || ticket.expiresAt <= Date.now()) throw new Error('Run Check and open again.');
  openTicket = undefined;
  const generation=openGeneration;
  await policyQueue;
  if(exactLookup(policy,ticket.url).match) throw new Error('Destination blocked by a verified rule.');
  const provider=await reputation?.(ticket.url);
  await policyQueue;
  const now=Date.now();
  if(exactLookup(policy,ticket.url,now).match || provider&&activeReputationMatch(provider,now)) {
    throw new Error('Destination blocked by a verified rule.');
  }
  if(generation!==openGeneration||ticket.expiresAt<=now) throw new Error('Run Check and open again.');
  await shell.openExternal(ticket.url);
});

if (process.argv.includes('--native-host') || process.argv.some(arg=>/^chrome-extension:\/\/[a-p]{32}\/$/.test(arg))) {
  connectNativeHost(() => app.exit(Number(process.exitCode ?? 0)),app.getPath('userData'));
} else {
  const primary = app.requestSingleInstanceLock();
  if (!primary) app.quit();
  else {
    app.on('second-instance', show);
    app.whenReady().then(async () => {
      await restorePolicy();
      bridge=serveCompanion(app.getPath('userData'),report=>{
        if(companion&&!companion.isDestroyed()) companion.webContents.send('companion-notice',report);
      });
      screen.on('display-metrics-changed',positionCompanion);
      screen.on('display-removed',positionCompanion);
      await restoreWidgetPosition();
      showCompanion();
      if(process.argv.includes('--inbound-demo')) showInboundDemo(report=>{
        if(companion&&!companion.isDestroyed()) companion.webContents.send('companion-notice',report);
      });
      if(process.argv.includes('--open')) show();
      globalShortcut.register('CommandOrControl+Shift+7', show);
      try {
        tray = new Tray(nativeImage.createFromPath(join(__dirname,'icon.png')));
        const refreshTooltip=async()=>{
          const state=await osProtection();
          tray?.setToolTip(state==='unconfigured'?'Agent007':'Agent007 · '+nativeStatusLabels[state]);
        };
        void refreshTooltip();
        const timer=setInterval(()=>void refreshTooltip(),5000);
        timer.unref();
        app.once('will-quit',()=>clearInterval(timer));
        tray.setContextMenu(Menu.buildFromTemplate([{label:'Open Agent007', click:show},
          {label:'Show or hide companion',click:()=>{
            if(companion?.isVisible()){stopWindowCapture();companion.webContents.send('companion-window-end');companion.hide();}
            else showCompanion();
          }},{label:'Quit', click:() => app.quit()}]));
        tray.on('click', show);
      } catch { /* A desktop session may not provide a tray. */ }
    });
    app.on('activate', show);
    app.on('window-all-closed', () => { if (!tray) app.quit(); });
    app.on('will-quit', () => {stopWindowCapture();globalShortcut.unregisterAll();bridge?.close();});
  }
}
