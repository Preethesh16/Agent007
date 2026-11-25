import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { MAX_MIME, parseEmail } from '../core/email';
import { cloudEndpoint, explainInCloud, explainLocally, modelPreview } from '../core/model';
import { localWebRisk } from '../core/reputation';
import { exactLookup, verifyPolicy, type Policy } from '../core/policy';
import { activeReputationMatch, assess, isScanRequest, MAX_TEXT, parseTarget, type Assessment } from '../core/scan';
import { nativeStatusLabels } from './native-status-labels';
import { nativeStatusPath, readNativeStatus } from './native-status';
import { connectNativeHost } from './native-messaging';

let window: BrowserWindow | undefined;
let tray: Tray | undefined;
let policy: Policy | undefined;
let policyVersion = 0;
let policyQueue=Promise.resolve();
let openGeneration = 0;
let openTicket: {url: string; code: string; expiresAt: number} | undefined;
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
function offerExplanation(result:Assessment,useModel:boolean) {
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

const policyFile = () => join(app.getPath('userData'),'signed-policy.json');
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
    window.once('ready-to-show', () => window?.show());
    void window.loadFile(join(__dirname,'index.html'));
  } else { window.show(); window.focus(); }
}
function sender(event: Electron.IpcMainInvokeEvent) {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
    throw new Error('Untrusted desktop request.');
  }
}
ipcMain.handle('scan', (event, request: unknown, model: unknown) => {
  sender(event);
  return allowedScan(request).then(assessment=>offerExplanation(assessment,model===true));
});
ipcMain.handle('paste', async event => { sender(event); return (await clipboard.readText()).slice(0,MAX_TEXT); });
ipcMain.handle('email', async (event, useModel: unknown) => {
  sender(event);
  const result = await dialog.showOpenDialog(window!, {
    properties:['openFile'], filters:[{name:'Original email', extensions:['eml']}],
  });
  if (result.canceled) return null;
  const file = result.filePaths[0];
  if (!file.toLowerCase().endsWith('.eml') || (await stat(file)).size > MAX_MIME) throw new Error('Choose an original .eml under 5 MiB.');
  return offerExplanation(await allowedScan(await parseEmail(await readFile(file))),useModel===true);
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
ipcMain.handle('check-open', async (event, value: unknown) => {
  sender(event);
  openTicket = undefined;
  const generation = ++openGeneration;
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
  openTicket = undefined;
  if (!ticket || code !== ticket.code || ticket.expiresAt <= Date.now()) throw new Error('Run Check and open again.');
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
  connectNativeHost(() => app.exit(Number(process.exitCode ?? 0)));
} else {
  const primary = app.requestSingleInstanceLock();
  if (!primary) app.quit();
  else {
    app.on('second-instance', show);
    app.whenReady().then(async () => {
      await restorePolicy();
      show();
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
        tray.setContextMenu(Menu.buildFromTemplate([{label:'Open Agent007', click:show},{label:'Quit', click:() => app.quit()}]));
        tray.on('click', show);
      } catch { /* A desktop session may not provide a tray. */ }
    });
    app.on('activate', show);
    app.on('window-all-closed', () => { if (!tray) app.quit(); });
    app.on('will-quit', () => globalShortcut.unregisterAll());
  }
}
