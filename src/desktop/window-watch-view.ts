import type { CompanionNotice } from '../core/companion';

export type WindowWatchApi={
  windows:(mode:'window'|'screen')=>Promise<{windows:{id:string;name:string}[];languages:{id:string;name:string}[]}>;
  select:(id:string,language:string)=>Promise<void>;
  frame:(bytes:ArrayBuffer)=>Promise<{report:CompanionNotice|null;characters:number;checkedAt:number}|undefined>; stop:()=>Promise<void>;
  onWindowEnd:(listen:()=>void)=>void;
};
export function watchWindow(api:WindowWatchApi,showNotice:(report:CompanionNotice|null)=>void){
  const choose=document.querySelector<HTMLButtonElement>('#choose-window')!;
  const chooseScreen=document.querySelector<HTMLButtonElement>('#choose-screen')!;
  const start=document.querySelector<HTMLButtonElement>('#start-window')!;
  const stop=document.querySelector<HTMLButtonElement>('#stop-window')!;
  const options=document.querySelector<HTMLSelectElement>('#window-sources')!;
  const languages=document.querySelector<HTMLSelectElement>('#window-languages')!;
  const status=document.querySelector<HTMLElement>('#window-status')!;
  const indicator=document.querySelector<HTMLElement>('#capture-indicator')!;
  const video=document.querySelector<HTMLVideoElement>('#capture-video')!;
  const preview=document.querySelector<HTMLElement>('#capture-preview')!;
  const canvas=document.createElement('canvas');
  let stream:MediaStream|undefined;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let mode:'window'|'screen'='window';
  let revision=0;
  let frames=0;
  const errorText=(error:unknown)=>error instanceof Error?error.message.replace(/^Error invoking remote method '[^']+': Error: /,''):String(error);
  const finish=()=>{
    revision++;
    clearTimeout(timer);
    const current=stream;
    stream=undefined;
    current?.getTracks().forEach(track=>track.stop());
    video.srcObject=null;
    indicator.hidden=true;
    choose.hidden=false;chooseScreen.hidden=false;preview.hidden=true;stop.hidden=true;start.hidden=true;options.hidden=true;languages.hidden=true;
    showNotice(null);
    void api.stop().catch(()=>{});
  };
  async function frame(current:MediaStream){
    if(stream!==current) return;
    try {
      if(video.videoWidth&&video.videoHeight){
        const scale=Math.min(1,1920/video.videoWidth,1080/video.videoHeight);
        canvas.width=Math.max(1,Math.floor(video.videoWidth*scale));
        canvas.height=Math.max(1,Math.floor(video.videoHeight*scale));
        canvas.getContext('2d')!.drawImage(video,0,0,canvas.width,canvas.height);
        const image=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.82));
        if(stream!==current) return;
        if(image&&image.size<=1024*1024){
          const checked=await api.frame(await image.arrayBuffer());
          if(checked!==undefined&&stream===current) {
            showNotice(checked.report);
            frames++;
            status.textContent=checked.characters
              ?`Live · ${frames} checks · ${checked.characters} characters read · ${new Date(checked.checkedAt).toLocaleTimeString()}`
              :'Live capture, but no readable text. Keep the selected window visible or enlarge its text.';
          }
        } else {
          status.textContent='Capture is too detailed to read. Try a smaller app window.';
        }
      } else status.textContent='Waiting for video frames. Restore the selected window if it is minimized.';
    } catch(error) {
      if(stream===current){finish();status.textContent='Window checks stopped. '+errorText(error);}
      return;
    } finally {canvas.width=0;canvas.height=0;}
    if(stream===current) timer=setTimeout(()=>void frame(current),2500);
  }
  for(const [button,kind] of [[choose,'window'],[chooseScreen,'screen']] as const) button.addEventListener('click',()=>void (async()=>{
    choose.disabled=true;chooseScreen.disabled=true;mode=kind;
    status.textContent='Finding available '+(kind==='screen'?'screens':'app windows')+'…';
    try{
      const {windows,languages:available}=await api.windows(kind);
      options.replaceChildren(...windows.map(item=>new Option(item.name,item.id)));
      languages.replaceChildren(...available.map(item=>new Option(item.name,item.id)));
      options.hidden=!windows.length;start.hidden=!windows.length;
      languages.hidden=!windows.length||available.length<2;
      status.textContent=windows.length?(kind==='window'?'Choose the app window you want to check.':'Choose a screen. All visible text on that screen will be checked locally.'):'No capture sources are available.';
    } catch(error) {
      status.textContent=error instanceof Error?error.message.replace(/^Error invoking remote method '[^']+': Error: /,''):'Window chooser unavailable.';
    } finally {choose.disabled=false;chooseScreen.disabled=false;}
  })());
  start.addEventListener('click',()=>void (async()=>{
    start.disabled=true;
    const attempt=++revision;
    try {
      await api.select(options.value,languages.value);
      const selected=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
      if(attempt!==revision){selected.getTracks().forEach(track=>track.stop());return;}
      const track=selected.getVideoTracks()[0];
      const surface=track?.getSettings().displaySurface;
      if(!track||surface&&(mode==='window'?surface!=='window':surface!=='monitor')){
        selected.getTracks().forEach(item=>item.stop());
        throw new Error('The shared source does not match your selection. Choose it again.');
      }
      stream=selected;
      track.addEventListener('ended',()=>{if(stream===selected){finish();status.textContent='Window checks stopped.';}},{once:true});
      video.srcObject=selected;
      video.muted=true;
      await video.play();
      if(attempt!==revision||stream!==selected) return;
      frames=0;
      choose.hidden=true;chooseScreen.hidden=true;start.hidden=true;options.hidden=true;languages.hidden=true;stop.hidden=false;preview.hidden=false;
      indicator.hidden=false;
      status.textContent='Checking visible text on this window.';
      void frame(selected);
    } catch(error) {if(attempt===revision){finish();status.textContent='Could not start sharing. '+errorText(error);}}
    finally {start.disabled=false;}
  })());
  stop.addEventListener('click',()=>{finish();status.textContent='Window checks stopped.';});
  api.onWindowEnd(()=>{finish();status.textContent='Window checks stopped.';});
}
