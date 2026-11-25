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
  const messages:{text:string;urlText:string;links:{url:string;label?:string}[]}[]=[];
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
    const anchors=element.matches('a[href]')?[element as HTMLAnchorElement]:element.querySelectorAll<HTMLAnchorElement>('a[href]');
    const links:{url:string;label?:string}[]=[];
    const onScreen=(area:DOMRect)=>area.top<bottom&&area.bottom>top&&area.left<innerWidth&&area.right>0;
    for(const link of anchors){
      if(links.length>=4) break;
      if(!link.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})||!onScreen(link.getBoundingClientRect())
        ||!/^https?:\/\//i.test(link.href)||link.href.length>4096) continue;
      links.push({url:link.href,label:link.innerText.trim().slice(0,320)||undefined});
    }
    let urlText='';
    const nodes=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
    const range=document.createRange();
    for(let count=0,node=nodes.nextNode();node&&count<256&&urlText.length<2048;count++,node=nodes.nextNode()){
      const parent=node.parentElement;
      if(!parent||parent.closest('a[href],script,style,template,noscript')
        ||!parent.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) continue;
      range.selectNodeContents(node);
      if(!Array.from(range.getClientRects()).some(onScreen)) continue;
      const value=node.nodeValue??'';
      const remaining=2048-urlText.length;
      if(value.length<=remaining){urlText+=(value+'\n').slice(0,remaining);continue;}
      // Reputation checks require a complete URL token.
      let end=remaining;
      if(/[^\s<>"']/u.test(value[end])) while(end>0&&/[^\s<>"']/u.test(value[end-1])) end--;
      urlText+=value.slice(0,end);
      break;
    }
    if((text||links.length)&&!messages.some(item=>item.text===text&&item.urlText===urlText
      &&JSON.stringify(item.links)===JSON.stringify(links))) messages.push({text,urlText,links});
  }
  return {source:whatsapp?'whatsapp' as const:'messages' as const,messages};
}
