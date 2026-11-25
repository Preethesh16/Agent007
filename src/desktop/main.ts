import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { MAX_MIME, parseEmail } from '../core/email';
import { cloudEndpoint, explainInCloud, explainLocally, modelPreview } from '../core/model';
import { localWebRisk } from '../core/reputation';
import { exactLookup, verifyPolicy, type Policy } from '../core/policy';
import { assess, isScanRequest, MAX_TEXT, parseTarget, type Assessment } from '../core/scan';
import { nativeStatusLabels } from './native-status-labels';
import { nativeStatusPath, readNativeStatus } from './native-status';
import { connectNativeHost } from './native-messaging';

let window: BrowserWindow | undefined;
let tray: Tray | undefined;
let policy: Policy | undefined;
let policyVersion = 0;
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
  return reputation(url);
};
let cloudTicket: {code:string; result:Assessment; expiresAt:number}|undefined;
function offerCloud(result:Assessment) {
  cloudTicket = endpoint && result.evidence.length ? {code:crypto.randomUUID(),result,expiresAt:Date.now()+60_000} : undefined;
  return {assessment:result, cloud:cloudTicket && {
    code:cloudTicket.code, destination:new URL(endpoint!).origin, payload:{...modelPreview(result),action:result.action},
  }};
}

const allowedScan = async (request: unknown, useModel = false) => {
  if (!isScanRequest(request)) throw new Error('Invalid scan request.');
  const assessment = await assess(request,policyLookup);
  if (useModel) {
    try { assessment.model = await explainLocally(assessment,fetch,Number(process.env.AGENT007_OLLAMA_PORT??11434)); }
    catch { /* The local assessment remains valid. */ }
  }
  return assessment;
};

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
  return allowedScan(request, model === true).then(offerCloud);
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
  return offerCloud(await allowedScan(await parseEmail(await readFile(file)), useModel === true));
});
ipcMain.handle('cloud-explain',async (event, code: unknown) => {
  sender(event);
  const ticket=cloudTicket; cloudTicket=undefined;
  if(!ticket || ticket.expiresAt<Date.now() || code!==ticket.code || !endpoint) throw new Error('Run a current manual scan first.');
  const model=await explainInCloud(endpoint,ticket.result).catch(()=>undefined);
  return { ...ticket.result, model:model??ticket.result.model };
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
  const next = await verifyPolicy(JSON.parse(raw), trustedKey);
  if (next.version <= policyVersion) throw new Error('Policy version is not newer.');
  const destination=policyFile();
  const pending=destination+'.'+crypto.randomUUID();
  await mkdir(app.getPath('userData'),{recursive:true});
  try {
    await writeFile(pending,raw,{mode:0o600,flag:'wx'});
    await rename(pending,destination);
  } finally {await rm(pending,{force:true});}
  policy = next;
  policyVersion = next.version;
  return basename(file);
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
  if (!ticket || code !== ticket.code || ticket.expiresAt < Date.now()) throw new Error('Run Check and open again.');
  const target = parseTarget(ticket.url);
  if (!target || (await policyLookup(target.url)).match) throw new Error('Destination blocked by a verified rule.');
  await shell.openExternal(target.url);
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
