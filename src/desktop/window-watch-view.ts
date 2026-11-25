import type { CompanionNotice } from '../core/companion';

export type WindowWatchApi={
  windows:()=>Promise<{windows:{id:string;name:string}[];languages:{id:string;name:string}[]}>;
  select:(id:string,language:string)=>Promise<void>;
  frame:(bytes:ArrayBuffer)=>Promise<CompanionNotice|null|undefined>; stop:()=>Promise<void>;
  onWindowEnd:(listen:()=>void)=>void;
};
export function watchWindow(api:WindowWatchApi,showNotice:(report:CompanionNotice|null)=>void){
  const choose=document.querySelector<HTMLButtonElement>('#choose-window')!;
  const start=document.querySelector<HTMLButtonElement>('#start-window')!;
  const stop=document.querySelector<HTMLButtonElement>('#stop-window')!;
  const options=document.querySelector<HTMLSelectElement>('#window-sources')!;
  const languages=document.querySelector<HTMLSelectElement>('#window-languages')!;
  const status=document.querySelector<HTMLElement>('#window-status')!;
  const indicator=document.querySelector<HTMLElement>('#capture-indicator')!;
  const video=document.createElement('video');
  const canvas=document.createElement('canvas');
  let stream:MediaStream|undefined;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const finish=()=>{
    clearTimeout(timer);
    const current=stream;
    stream=undefined;
    current?.getTracks().forEach(track=>track.stop());
    video.srcObject=null;
    indicator.hidden=true;
    choose.hidden=false;stop.hidden=true;start.hidden=true;options.hidden=true;languages.hidden=true;
    showNotice(null);
    void api.stop().catch(()=>{});
  };
  async function frame(current:MediaStream){
    if(stream!==current) return;
    try {
      if(video.videoWidth&&video.videoHeight){
        const scale=Math.min(1,1280/video.videoWidth,960/video.videoHeight);
        canvas.width=Math.max(1,Math.floor(video.videoWidth*scale));
        canvas.height=Math.max(1,Math.floor(video.videoHeight*scale));
        canvas.getContext('2d')!.drawImage(video,0,0,canvas.width,canvas.height);
        const image=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.82));
        if(stream!==current) return;
        if(image&&image.size<=1024*1024){
          const report=await api.frame(await image.arrayBuffer());
          if(report!==undefined&&stream===current) showNotice(report);
        }
      }
    } catch {
      if(stream===current){finish();status.textContent='Window checks stopped. Local text recognition was unavailable.';}
      return;
    } finally {canvas.width=0;canvas.height=0;}
    if(stream===current) timer=setTimeout(()=>void frame(current),4500);
  }
  choose.addEventListener('click',()=>void (async()=>{
    choose.disabled=true;
    try{
      const {windows,languages:available}=await api.windows();
      options.replaceChildren(...windows.map(item=>new Option(item.name,item.id)));
      languages.replaceChildren(...available.map(item=>new Option(item.name,item.id)));
      options.hidden=!windows.length;start.hidden=!windows.length;
      languages.hidden=!windows.length||available.length<2;
      status.textContent=windows.length?'Choose the app window you want to check.':'No app windows are available.';
    } catch(error) {
      status.textContent=error instanceof Error?error.message.replace(/^Error invoking remote method '[^']+': Error: /,''):'Window chooser unavailable.';
    } finally {choose.disabled=false;}
  })());
  start.addEventListener('click',()=>void (async()=>{
    start.disabled=true;
    try {
      await api.select(options.value,languages.value);
      const selected=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
      const track=selected.getVideoTracks()[0];
      if(!track||track.getSettings().displaySurface!=='window'){
        selected.getTracks().forEach(item=>item.stop());
        throw new Error('Choose a single app window.');
      }
      stream=selected;
      track.addEventListener('ended',()=>{if(stream===selected){finish();status.textContent='Window checks stopped.';}},{once:true});
      video.srcObject=selected;
      video.muted=true;
      await video.play();
      choose.hidden=true;start.hidden=true;options.hidden=true;languages.hidden=true;stop.hidden=false;
      indicator.hidden=false;
      status.textContent='Checking visible text on this window.';
      void frame(selected);
    } catch {finish();status.textContent='Window sharing was cancelled or is unavailable.';}
    finally {start.disabled=false;}
  })());
  stop.addEventListener('click',()=>{finish();status.textContent='Window checks stopped.';});
  api.onWindowEnd(()=>{finish();status.textContent='Window checks stopped.';});
}
