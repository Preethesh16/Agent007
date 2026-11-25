import { modelPreview } from '../core/model';
import type { Assessment } from '../core/scan';
import { byId, content, kind, render, task } from '../ui/render';
type State={enabled:boolean;policy:boolean;active:number};
let scanGeneration=0;
async function request<T>(message:unknown):Promise<T>{
  const reply=await chrome.runtime.sendMessage(message);
  if(!reply?.ok) throw new Error(reply?.error??'Extension worker unavailable.');
  return reply.result as T;
}
function showResult(result:Assessment,generation:number) {
  if(generation!==scanGeneration) return;
  render(result);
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
async function scan(message:unknown){
  const generation=++scanGeneration;
  const result=byId('result');
  result.replaceChildren();
  result.hidden=true;
  showResult(await request<Assessment>(message),generation);
}
async function showStatus(){
  const s=await request<State>({type:'status'});
  byId<HTMLInputElement>('background').checked=s.enabled;
  byId('protection-status').textContent=s.enabled
    ? `Browser protection enabled · ${s.active} verified URL rule(s) active.`
    : `Manual scans ready · ${s.policy?'signed policy loaded':'no signed policy loaded'}.`;
}
for(const id of ['page','webmail','background-opt']) byId(id).hidden=false;
byId('scan-form').addEventListener('submit',event=>{
  event.preventDefault();
  void task(byId('scan'),async()=>{
    const type=kind();
    await scan({type:'scan',request:type==='url'?{kind:type,url:content()}:{kind:type,text:content()}});
  });
});
for(const [control,type] of [['page','page'],['webmail','email']]) byId(control).addEventListener('click',()=>
  void task(byId(control),()=>scan({type})));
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
void task(byId('policy'),async()=>{
  const generation=scanGeneration;
  await showStatus();
  const latest=await request<Assessment|undefined>({type:'latest'});
  if(latest) showResult(latest,generation);
});
