import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('agent007', {
  scan: (request: unknown, useModel: boolean) => ipcRenderer.invoke('scan',request,useModel),
  explainLocal: (code: string) => ipcRenderer.invoke('local-explain',code),
  explainCloud: (code: string) => ipcRenderer.invoke('cloud-explain',code),
  dismissCloud: (code: string) => ipcRenderer.invoke('dismiss-cloud',code),
  paste: () => ipcRenderer.invoke('paste'),
  email: (useModel: boolean) => ipcRenderer.invoke('email',useModel),
  osProtectionStatus: () => ipcRenderer.invoke('os-protection-status'),
  policyStatus: () => ipcRenderer.invoke('policy-status'),
  loadPolicy: () => ipcRenderer.invoke('load-policy'),
  checkOpen: (url: string) => ipcRenderer.invoke('check-open',url),
  open: (ticket: string) => ipcRenderer.invoke('open',ticket),
  feedback: (report: unknown) => ipcRenderer.invoke('feedback',report),
  feedbackCounts: () => ipcRenderer.invoke('feedback-counts'),
});
contextBridge.exposeInMainWorld('companion',{
  toggle:(open:boolean)=>ipcRenderer.invoke('companion-toggle',open),
  settings:()=>ipcRenderer.invoke('companion-settings'),
  scan:(request:unknown)=>ipcRenderer.invoke('companion-scan',request),
  email:(bytes:ArrayBuffer)=>ipcRenderer.invoke('companion-email',bytes),
  current:()=>ipcRenderer.invoke('companion-current'),
  onNotice:(listen:(report:unknown)=>void)=>{ipcRenderer.on('companion-notice',(_event,report)=>listen(report));},
  windows:()=>ipcRenderer.invoke('companion-windows'),
  select:(id:string,language:string)=>ipcRenderer.invoke('companion-window-select',id,language),
  frame:(bytes:ArrayBuffer)=>ipcRenderer.invoke('companion-window-frame',bytes),
  stop:()=>ipcRenderer.invoke('companion-window-stop'),
  onWindowEnd:(listen:()=>void)=>{ipcRenderer.on('companion-window-end',()=>listen());},
});
