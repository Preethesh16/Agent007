import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('agent007', {
  scan: (request: unknown, useModel: boolean) => ipcRenderer.invoke('scan',request,useModel),
  explainLocal: (code: string) => ipcRenderer.invoke('local-explain',code),
  explainCloud: (code: string) => ipcRenderer.invoke('cloud-explain',code),
  paste: () => ipcRenderer.invoke('paste'),
  email: (useModel: boolean) => ipcRenderer.invoke('email',useModel),
  osProtectionStatus: () => ipcRenderer.invoke('os-protection-status'),
  policyStatus: () => ipcRenderer.invoke('policy-status'),
  loadPolicy: () => ipcRenderer.invoke('load-policy'),
  checkOpen: (url: string) => ipcRenderer.invoke('check-open',url),
  open: (ticket: string) => ipcRenderer.invoke('open',ticket),
});
