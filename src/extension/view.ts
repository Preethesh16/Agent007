import { modelPreview } from '../core/model';
import type { Assessment, Kind } from '../core/scan';
import { byId, content, hideScanFeedback, kind, render, showFeedbackCounts, showScanFeedback, status, task } from '../ui/render';
import { gmailOrigins, inboundOrigins } from './inbound-origins';
import { chatOrigins } from './chat-capture';
type State={enabled:boolean;experimentalAdvisories:boolean;policy:boolean;active:number;gmail:boolean;inbound?:Partial<Record<'outlook'|'sms',boolean>>;companion:{enabled:boolean;connected:boolean;chat:boolean;error?:string}};
let scanGeneration=0;
let statusGeneration=0;
let displayingBackground=false;
async function request<T>(message:unknown):Promise<T>{
  const reply=await chrome.runtime.sendMessage(message);
  if(!reply?.ok) throw new Error(reply?.error??'Extension worker unavailable.');
  return reply.result as T;
}
showFeedbackCounts(()=>request({type:'feedback-counts'}));
function showResult(result:Assessment,generation:number,surface:Kind|undefined,background=false) {
  if(generation!==scanGeneration) return;
  displayingBackground=background;
  render(result);
  showScanFeedback(surface,result,report=>request({type:'feedback',report}));
  if(!result.evidence.length) return;
  const button=document.createElement('button');
  button.type='button';button.className='secondary';button.textContent='Explain with desktop model';
  const status=document.createElement('p');
  status.className='hint';
  status.setAttribute('role','status');
  const review=document.createElement('div');
  review.id='desktop-model-review';
  button.addEventListener('click',async()=>{
    if(generation!==scanGeneration) return;
    button.disabled=true;
    status.textContent='Reviewing evidence with the desktop model…';
    try {
      const permission=await chrome.permissions.request({permissions:['nativeMessaging']}).catch(()=>undefined);
      if(generation!==scanGeneration) return;
      if(!permission){
        status.textContent=permission===false?'Desktop model permission was declined.':'Desktop model permission could not be checked.';
        return;
      }
      const model=await request<NonNullable<Assessment['model']>>({
        type:'explain',assessment:{...modelPreview(result),action:result.action},
      });
      if(generation===scanGeneration) render({...result,model});
    } catch {
      if(generation===scanGeneration) status.textContent='Desktop model unavailable. Showing the detector’s findings.';
    } finally {
      button.disabled=false;
    }
  });
  review.append(button,status);
  byId('result').append(review);
}
async function scan(message:()=>unknown,surface:Kind){
  const generation=++scanGeneration;
  displayingBackground=false;
  hideScanFeedback();
  const result=byId('result');
  result.replaceChildren();
  result.hidden=true;
  showResult(await request<Assessment>(message()),generation,surface);
}
async function showStatus(){
  const generation=++statusGeneration;
  const s=await request<State>({type:'status'});
  if(generation!==statusGeneration) return;
  byId<HTMLInputElement>('background').checked=s.enabled;
  byId<HTMLInputElement>('inbound-gmail').checked=s.gmail===true;
  for(const source of ['outlook','sms'] as const) byId<HTMLInputElement>('inbound-'+source).checked=s.inbound?.[source]===true;
  byId<HTMLInputElement>('experimental-advisories').checked=s.experimentalAdvisories;
  byId('protection-status').textContent=s.enabled
    ? `Automatic page checks enabled · ${s.experimentalAdvisories?'suspicious-page warnings on':'suspicious-page warnings off'} · ${s.active} verified URL rule(s).${s.active?'':' Known-threat blocking needs a signed policy.'}`
    : `Manual scans ready · ${s.policy?'signed policy loaded':'no signed policy loaded'}.`;
  byId<HTMLInputElement>('connect-companion').checked=s.companion.enabled;
  byId<HTMLInputElement>('chat-watch').checked=s.companion.chat;
  byId('companion-status').textContent=s.companion.connected?'Desktop companion connected.'
    :s.companion.enabled?`Not connected. ${s.companion.error??'Open Agent007 and finish browser setup.'}`:'';
  byId('extension-id').textContent=chrome.runtime.id;
  byId('chat-status').textContent=s.companion.chat
    ?s.companion.connected?`Watching the active WhatsApp Web or Google Messages tab. ${s.experimentalAdvisories?'Suspicious-message warnings are on.':'Enable experimental alerts for suspicious-message warnings.'}`
      :'Chat watch needs a connected desktop companion. Finish browser setup first.'
    :'Chat watch is off.';
}
for(const id of ['page','webmail','background-opt','advisories-opt','companion-opt','browser-quick-setup','inbound-opt']) byId(id).hidden=false;
byId('enable-browser').addEventListener('click',()=>{
  const grant=chrome.permissions.request({origins:['http://*/*','https://*/*']});
  void task(byId('enable-browser'),async()=>{
    if(!await grant) throw new Error('Site access was declined. Manual scans are still available.');
    await request({type:'experimental-advisories',enabled:true});
    await request({type:'background',enabled:true});
    await showStatus();
  });
});
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local'||!changes.enabled) return;
  if(changes.enabled.newValue!==true&&displayingBackground){
    scanGeneration++;
    displayingBackground=false;
    const result=byId('result');
    result.hidden=true;
    result.replaceChildren();
    hideScanFeedback();
  }
  void showStatus().catch(()=>{});
});
for(const [id,type,permissions] of [
  ['connect-companion','companion',{permissions:['nativeMessaging']}],
  ['chat-watch','chat-watch',{origins:chatOrigins}],
] as const){
  const input=byId<HTMLInputElement>(id);
  input.addEventListener('change',()=>{
    const enabled=input.checked;
    const grant=enabled?chrome.permissions.request({...permissions,
      permissions:'permissions' in permissions?[...permissions.permissions]:undefined}):Promise.resolve(true);
    void task(input,async()=>{
      if(!await grant){input.checked=false;throw new Error('Permission declined.');}
      await request({type,enabled});
      await showStatus();
    });
  });
}
for(const source of ['outlook','sms'] as const){
  const input=byId<HTMLInputElement>('inbound-'+source);
  input.addEventListener('change',()=>{
    const enabled=input.checked;
    const permission=enabled?chrome.permissions.request({origins:inboundOrigins[source],permissions:['notifications']}):Promise.resolve(true);
    void task(input,async()=>{
      try {
        if(!await permission) throw new Error('Inbox access or notifications were declined.');
        await request({type:'inbound-watch',source,enabled});
      } catch(error) {input.checked=!enabled;throw error;}
    });
  });
}
const gmail=byId<HTMLInputElement>('inbound-gmail');
gmail.addEventListener('change',()=>{
  const enabled=gmail.checked;
  const permission=enabled?chrome.permissions.request({origins:gmailOrigins,permissions:['notifications']}):Promise.resolve(true);
  void task(gmail,async()=>{
    try {
      if(!await permission) throw new Error('Gmail or notifications access was declined.');
      await request({type:'gmail-open-watch',enabled});
    } catch(error) {gmail.checked=!enabled;throw error;}
  });
});
setInterval(()=>{if(byId<HTMLInputElement>('connect-companion').checked) void showStatus().catch(()=>{});},2000);
byId('scan-form').addEventListener('submit',event=>{
  event.preventDefault();
  void task(byId('scan'),async()=>{
    const type=kind();
    await scan(()=>({type:'scan',request:type==='url'?{kind:type,url:content()}:{kind:type,text:content()}}),type);
  });
});
for(const [control,type,surface] of [['page','page','website'],['webmail','email','email']] as const) byId(control).addEventListener('click',()=>
  void task(byId(control),()=>scan(()=>({type}),surface)));
byId('background').addEventListener('change',()=>{
  const input=byId<HTMLInputElement>('background');
  const enabled=input.checked;
  const permission=enabled?chrome.permissions.request({origins:['http://*/*','https://*/*']}):Promise.resolve(true);
  void task(input,async()=>{
    if(!(await permission)) {input.checked=false;throw new Error('Browser permissions were declined.');}
    await request({type:'background',enabled});
    await showStatus();
  });
});
const advisories=byId<HTMLInputElement>('experimental-advisories');
advisories.addEventListener('change',()=>void task(advisories,async()=>{
  await request({type:'experimental-advisories',enabled:advisories.checked});
  await showStatus();
}));
byId('policy').addEventListener('click',()=>byId<HTMLInputElement>('policy-file').click());
byId('policy-file').addEventListener('change',()=>void task(byId('policy'),async()=>{
  const input=byId<HTMLInputElement>('policy-file');
  const file=input.files?.[0]; input.value='';
  if(!file) return;
  if(file.size>768_256) throw new Error('Policy exceeds the allowed size.');
  await request({type:'policy',value:JSON.parse(await file.text())});
  await showStatus();
}));
document.body.style.minWidth='390px';
void (async()=>{
  const generation=scanGeneration;
  await showStatus();
  const latest=await request<(Assessment & {kind:Kind;background:boolean})|undefined>({type:'latest'});
  if(latest) showResult(latest,generation,latest.kind,latest.background);
})().catch(error=>status(error instanceof Error?error.message:String(error)));
