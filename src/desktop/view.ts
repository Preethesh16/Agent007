import { nativeStatusLabels, type DesktopNativeState } from './native-status-labels';
import type { Assessment, ScanRequest } from '../core/scan';
import { byId, content, kind, render, task } from '../ui/render';
type ScanReply = {assessment:Assessment;cloud?:{code:string;destination:string;payload:unknown}};
const api = (window as unknown as {agent007:{
  scan:(request:ScanRequest,model:boolean)=>Promise<ScanReply>;
  explainCloud:(code:string)=>Promise<Assessment>;
  paste:()=>Promise<string>; email:(model:boolean)=>Promise<ScanReply|null>;
  osProtectionStatus:()=>Promise<DesktopNativeState>;
  policyStatus:()=>Promise<boolean>;
  loadPolicy:()=>Promise<string|null>; checkOpen:(url:string)=>Promise<{assessment:Assessment;code?:string}>;
  open:(ticket:string)=>Promise<void>;
}}).agent007;
for (const id of ['paste','original','check-open','model-opt']) byId(id).hidden=false;
const useModel = () => byId<HTMLInputElement>('model').checked;
function showScan(reply:ScanReply) {
  render(reply.assessment);
  if(!reply.cloud) return;
  const {destination,payload,code}=reply.cloud;
  const details=document.createElement('details');
  const title=document.createElement('summary'); title.textContent='Preview optional cloud explanation';
  const note=document.createElement('p'); note.textContent='Send these coded findings once to '+destination+'.';
  const preview=document.createElement('pre'); preview.textContent=JSON.stringify(payload,null,2);
  const button=document.createElement('button'); button.type='button'; button.textContent='Send once and explain';
  button.addEventListener('click',()=>void task(button,async()=>{
    button.disabled=true;
    const result=await api.explainCloud(code);
    if(details.isConnected) render(result);
  }));
  details.append(title,note,preview,button);
  byId('result').append(details);
}
const protection=byId('protection-status');
protection.textContent='Manual checks are ready. Browser and OS protection are managed separately.';
void api.policyStatus().then(active=>{if(active) protection.textContent='Signed policy active for desktop checks.';});
const osStatus=byId('os-protection-status');
osStatus.hidden=false;
async function refreshOsStatus() {
  const state=await api.osProtectionStatus().catch(()=> 'unavailable' as const);
  const label=nativeStatusLabels[state];
  if(osStatus.textContent!==label) osStatus.textContent=label;
}
void refreshOsStatus();
setInterval(()=>void refreshOsStatus(),5000);
byId('scan-form').addEventListener('submit',event=>{
  event.preventDefault();
  void task(byId('scan'),async()=>{
    const type=kind();
    showScan(await api.scan(type==='url'?{kind:type,url:content()}:{kind:type,text:content()},useModel()));
  });
});
byId('paste').addEventListener('click',()=>void task(byId('paste'),async()=>{
  byId<HTMLTextAreaElement>('text').value=await api.paste();
}));
byId('original').addEventListener('click',()=>void task(byId('original'),async()=>{
  const result=await api.email(useModel());if(result) showScan(result);
}));
byId('check-open').addEventListener('click',()=>void task(byId('check-open'),async()=>{
  const result=await api.checkOpen(content());
  render(result.assessment,result.code ? ()=>api.open(result.code!) : undefined);
}));
byId('policy').addEventListener('click',()=>void task(byId('policy'),async()=>{
  if(await api.loadPolicy()) protection.textContent='Signed policy loaded for desktop checks.';
}));
