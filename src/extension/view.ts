import type { Assessment } from '../core/scan';
import { byId, content, kind, render, task } from '../ui/render';
type State={enabled:boolean;policy:boolean;active:number};
async function request<T>(message:unknown):Promise<T>{
  const reply=await chrome.runtime.sendMessage(message);
  if(!reply?.ok) throw new Error(reply?.error??'Extension worker unavailable.');
  return reply.result as T;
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
    render(await request<Assessment>({type:'scan',request:type==='url'?{kind:type,url:content()}:{kind:type,text:content()}}));
  });
});
for(const [control,type] of [['page','page'],['webmail','email']]) byId(control).addEventListener('click',()=>
  void task(byId(control),async()=>render(await request<Assessment>({type}))));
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
  await showStatus();
  const latest=await request<Assessment|undefined>({type:'latest'}); if(latest) render(latest);
});
