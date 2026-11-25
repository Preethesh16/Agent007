export const chatOrigins=['https://web.whatsapp.com/*','https://messages.google.com/*'];
export const chatHost=(host:string)=>host==='web.whatsapp.com'||host==='messages.google.com';

// Runs in the isolated world. Limit collection to on-screen chat message elements.
export function captureVisibleChat(){
  if(document.visibilityState!=='visible') return;
  const host=location.hostname;
  const whatsapp=host==='web.whatsapp.com';
  if(!whatsapp&&!(host==='messages.google.com'&&location.pathname.startsWith('/web/'))) return;
  const selector=whatsapp?'#main [data-pre-plain-text] .selectable-text'
    :'mws-message-wrapper .text-msg, mws-message-wrapper mws-message-part';
  const elements=document.querySelectorAll<HTMLElement>(selector);
  const messages:string[]=[];
  for(let i=elements.length-1;i>=0&&i>=elements.length-80&&messages.length<4;i--){
    const element=elements[i];
    if(!element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) continue;
    const bounds=element.getBoundingClientRect();
    let top=Math.max(0,bounds.top), bottom=Math.min(innerHeight,bounds.bottom);
    if(!bounds.width||bounds.right<=0||bounds.left>=innerWidth) continue;
    for(let ancestor=element.parentElement;ancestor&&top<bottom;ancestor=ancestor.parentElement){
      if(!/^(auto|scroll|hidden|clip)$/.test(getComputedStyle(ancestor).overflowY)) continue;
      const clip=ancestor.getBoundingClientRect();
      top=Math.max(top,clip.top);bottom=Math.min(bottom,clip.bottom);
    }
    if(top>=bottom) continue;
    const text=element.innerText.trim().slice(0,2048);
    if(text&&!messages.includes(text)) messages.push(text);
  }
  return {source:whatsapp?'whatsapp' as const:'messages' as const,messages};
}
