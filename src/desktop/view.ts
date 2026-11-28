import { nativeStatusLabels, type DesktopNativeState } from './native-status-labels';
import type { Assessment, Kind, ScanRequest } from '../core/scan';
import type { Feedback } from '../core/feedback';
import { byId, content, hideScanFeedback, kind, render, showFeedbackCounts, showScanFeedback, task } from '../ui/render';
type ScanReply = {assessment:Assessment & {kind?:Kind};local?:string;cloud?:{code:string;destination:string;payload:unknown}};
const api = (window as unknown as {agent007:{
  scan:(request:ScanRequest,model:boolean)=>Promise<ScanReply>;
  explainLocal:(code:string)=>Promise<Assessment['model']>;
  explainCloud:(code:string)=>Promise<Assessment['model']>;
  dismissCloud:(code:string)=>Promise<void>;
  paste:()=>Promise<string>; email:(model:boolean)=>Promise<ScanReply|null>;
  osProtectionStatus:()=>Promise<DesktopNativeState>;
  policyStatus:()=>Promise<boolean>;
  loadPolicy:()=>Promise<string|null>; checkOpen:(url:string)=>Promise<{assessment:Assessment;code?:string}>;
  invalidateOpen:()=>Promise<void>;
  open:(ticket:string)=>Promise<void>;
  feedback:(report:Feedback)=>Promise<void>; feedbackCounts:()=>Promise<unknown>;
  browserSetup:(id:string)=>Promise<string>;platform:string;
}}).agent007;
showFeedbackCounts(api.feedbackCounts);
if(['win32','darwin','linux'].includes(api.platform)) {
  byId('desktop-browser-setup').hidden=false;
  byId('install-browser-host').addEventListener('click',()=>void task(byId('install-browser-host'),async()=>{
    byId('browser-setup-status').textContent=await api.browserSetup(byId<HTMLInputElement>('browser-extension-id').value);
  }));
}
for (const id of ['paste','original','check-open']) byId(id).hidden=false;
const useModel = () => byId<HTMLInputElement>('model').checked;
const cloudPanel=byId('cloud-explanation');
let scanGeneration=0;
let openGeneration=0;
function clearOpen(){
  document.getElementById('confirm-open')?.remove();
  return ++openGeneration;
}
function editedInput(){
  clearOpen();
  void api.invalidateOpen().catch(()=>{});
}
function beginScan(){
  clearOpen();
  byId('result').hidden=true;
  hideScanFeedback();
  cloudPanel.hidden=true;
  cloudPanel.replaceChildren();
  document.getElementById('local-explanation-status')?.remove();
  return ++scanGeneration;
}
function showScan(reply:ScanReply,generation:number,surface:Kind) {
  if(generation!==scanGeneration) return;
  render(reply.assessment);
  showScanFeedback(reply.assessment.kind??surface,reply.assessment,api.feedback);
  let cloudApplied=false;
  if(reply.local) {
    const status=document.createElement('p');
    status.className='hint';
    status.id='local-explanation-status';
    status.textContent='Reviewing evidence with the local model…';
    byId('result').append(status);
    void api.explainLocal(reply.local).catch(()=>undefined).then(model=>{
      if(generation!==scanGeneration||cloudApplied) return;
      if(model) render({...reply.assessment,model});
      else status.textContent='Local explanation unavailable. Showing the detector’s findings.';
    });
  }
  if(!reply.cloud) return;
  const {destination,payload,code}=reply.cloud;
  const details=document.createElement('details');
  const title=document.createElement('summary'); title.textContent='Preview optional cloud explanation';
  const note=document.createElement('p'); note.textContent='Send these coded findings once to '+destination+'.';
  const preview=document.createElement('pre'); preview.textContent=JSON.stringify(payload,null,2);
  const button=document.createElement('button'); button.type='button'; button.textContent='Send once and explain';
  const decline=document.createElement('button');
  decline.type='button'; decline.className='secondary'; decline.textContent='Keep local result';
  const status=document.createElement('p'); status.className='hint';
  status.setAttribute('role','status');
  decline.addEventListener('click',()=>{
    cloudPanel.hidden=true;
    void api.dismissCloud(code).catch(()=>{});
  });
  button.addEventListener('click',async()=>{
    button.disabled=true;
    decline.disabled=true;
    status.textContent='Requesting cloud explanation…';
    const model=await api.explainCloud(code).catch(()=>undefined);
    if(generation!==scanGeneration) return;
    if(!model) {
      status.textContent='Cloud explanation unavailable. Showing the existing findings.';
      decline.disabled=false;
      return;
    }
    cloudApplied=true;
    render({...reply.assessment,model});
    cloudPanel.hidden=true;
  });
  const actions=document.createElement('div'); actions.className='actions'; actions.append(button,decline);
  details.append(title,note,preview,actions,status);
  cloudPanel.append(details);
  cloudPanel.hidden=false;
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
    const generation=beginScan();
    const type=kind();
    showScan(await api.scan(type==='url'?{kind:type,url:content()}:{kind:type,text:content()},useModel()),generation,type);
  });
});
byId('paste').addEventListener('click',()=>void task(byId('paste'),async()=>{
  editedInput();
  const pasted=await api.paste();
  byId<HTMLTextAreaElement>('text').value=pasted;
  editedInput();
  beginScan();
  content();
}));
byId('text').addEventListener('input',editedInput);
byId('kind').addEventListener('change',editedInput);
byId('original').addEventListener('click',()=>void task(byId('original'),async()=>{
  const generation=beginScan();
  const result=await api.email(useModel());if(result) showScan(result,generation,'email');
}));
byId('check-open').addEventListener('click',()=>void task(byId('check-open'),async()=>{
  const generation=beginScan();
  const currentOpen=openGeneration;
  const result=await api.checkOpen(content());
  if(generation!==scanGeneration||currentOpen!==openGeneration) return;
  render(result.assessment,result.code ? ()=>api.open(result.code!) : undefined);
  showScanFeedback('url',result.assessment,api.feedback);
}));
byId('policy').addEventListener('click',()=>void task(byId('policy'),async()=>{
  if(await api.loadPolicy()) protection.textContent='Signed policy loaded for desktop checks.';
}));
