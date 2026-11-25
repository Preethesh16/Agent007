import type { Assessment, ScanRequest } from '../core/scan';
import { byId, content, kind, render, task } from '../ui/render';
const api = (window as unknown as {agent007:{
  scan:(request:ScanRequest,model:boolean)=>Promise<Assessment>;
  paste:()=>Promise<string>; email:(model:boolean)=>Promise<Assessment|null>;
  loadPolicy:()=>Promise<string|null>; checkOpen:(url:string)=>Promise<{assessment:Assessment;code?:string}>;
  open:(ticket:string)=>Promise<void>;
}}).agent007;
for (const id of ['paste','original','check-open','model-opt']) byId(id).hidden=false;
const useModel = () => byId<HTMLInputElement>('model').checked;
byId('protection-status').textContent='Manual checks are ready. Browser and OS protection are managed separately.';
byId('scan-form').addEventListener('submit',event=>{
  event.preventDefault();
  void task(byId('scan'),async()=>{
    const type=kind();
    render(await api.scan(type==='url'?{kind:type,url:content()}:{kind:type,text:content()},useModel()));
  });
});
byId('paste').addEventListener('click',()=>void task(byId('paste'),async()=>{
  byId<HTMLTextAreaElement>('text').value=await api.paste();
}));
byId('original').addEventListener('click',()=>void task(byId('original'),async()=>{
  const result=await api.email(useModel());if(result) render(result);
}));
byId('check-open').addEventListener('click',()=>void task(byId('check-open'),async()=>{
  const result=await api.checkOpen(content());
  render(result.assessment,result.code ? ()=>api.open(result.code!) : undefined);
}));
byId('policy').addEventListener('click',()=>void task(byId('policy'),async()=>{
  if(await api.loadPolicy()) byId('protection-status').textContent='Signed policy loaded for this desktop session.';
}));
