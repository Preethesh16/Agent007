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
  const excluded='[contenteditable="true" i],[contenteditable=""],[contenteditable="plaintext-only" i],[role="textbox" i],input,textarea,select,script,style,template,noscript';
  const visible=(element:Element)=>element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  const clips=/^(auto|scroll|hidden|clip)$/u;
  const viewport={top:0,bottom:document.documentElement.clientHeight,left:0,right:document.documentElement.clientWidth};
  const scrollports=new WeakMap<Element,typeof viewport>();
  const boundsWithin=(node:Node)=>{
    const visited:Element[]=[];
    let current=node.parentElement;
    while(current&&!scrollports.has(current)){
      visited.push(current);
      current=current.parentElement;
    }
    let area=(current&&scrollports.get(current))||viewport;
    for(let i=visited.length-1;i>=0;i--){
      const ancestor=visited[i];
      const style=getComputedStyle(ancestor);
      const vertical=clips.test(style.overflowY), horizontal=clips.test(style.overflowX);
      if(vertical||horizontal){
        const rect=ancestor.getBoundingClientRect();
        const top=rect.top+ancestor.clientTop, left=rect.left+ancestor.clientLeft;
        area={
          top:vertical?Math.max(area.top,top):area.top,
          bottom:vertical?Math.min(area.bottom,top+ancestor.clientHeight):area.bottom,
          left:horizontal?Math.max(area.left,left):area.left,
          right:horizontal?Math.min(area.right,left+ancestor.clientWidth):area.right,
        };
      }
      scrollports.set(ancestor,area);
    }
    return area;
  };
  const contained=(rects:DOMRectList,area:typeof viewport,allowZeroWidth=false)=>{
    const boxes=Array.from(rects).filter(box=>(allowZeroWidth||box.width>0)&&box.height>0);
    return boxes.length>0&&boxes.every(box=>box.top>=area.top-.5&&box.bottom<=area.bottom+.5
      &&box.left>=area.left-.5&&box.right<=area.right+.5);
  };
  const elements=document.querySelectorAll<HTMLElement>(selector);
  const messages:{text:string;urlText:string;links:{url:string;label?:string}[]}[]=[];
  for(let i=elements.length-1;i>=0&&i>=elements.length-80&&messages.length<4;i--){
    const element=elements[i];
    if(!visible(element)||element.isContentEditable||element.closest(excluded)) continue;
    const bounds=element.getBoundingClientRect();
    const area=boundsWithin(element);
    if(bounds.top>=area.bottom||bounds.bottom<=area.top||bounds.left>=area.right||bounds.right<=area.left) continue;
    const links=new Map<Element,{url:string;label?:string}>();
    const noteLink=(anchor:Element)=>{
      if(!(anchor instanceof HTMLAnchorElement)||links.size>=4||!visible(anchor)
        ||!contained(anchor.getClientRects(),boundsWithin(anchor))||!/^https?:\/\//i.test(anchor.href)||anchor.href.length>4096) return;
      links.set(anchor,{url:anchor.href});
    };
    if(element.matches('a[href]')) noteLink(element);
    let text='', urlText='';
    let previousBlock:Element|undefined;
    let incomplete=false, clippedToken=false;
    let count=0;
    const nodes=document.createTreeWalker(element,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT,node=>{
      count++;
      return count<=256&&node instanceof Element&&node.matches(excluded)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT;
    });
    const range=document.createRange();
    const separateText=()=>{
      if(text&&!/\s$/u.test(text)&&text.length<2048) text+='\n';
    };
    const boundary=()=>{
      separateText();
      if(urlText&&!/\s$/u.test(urlText)&&urlText.length<2049) urlText+='\n';
      clippedToken=false;
    };
    const dropLastToken=()=>{
      let end=urlText.length;
      while(end>0&&/[^\s<>"]/u.test(urlText[end-1])) end--;
      urlText=urlText.slice(0,end);
    };
    for(let node=nodes.nextNode();node;node=nodes.nextNode()){
      if(count>256){incomplete=true;break;}
      if(node instanceof Element){
        if(node.matches('a[href]')){
          noteLink(node);
          boundary();
        } else if(node.matches('br')&&visible(node)&&contained(node.getClientRects(),boundsWithin(node),true)) boundary();
        continue;
      }
      const parent=node.parentElement;
      if(!parent||!visible(parent)) continue;
      let block=parent;
      while(block!==element&&block.parentElement){
        const display=getComputedStyle(block).display;
        if(!display.startsWith('inline')&&display!=='contents') break;
        block=block.parentElement;
      }
      if(previousBlock&&previousBlock!==block) boundary();
      previousBlock=block;
      const anchor=parent.closest('a[href]');
      const link=anchor&&links.get(anchor);
      range.selectNodeContents(node);
      if(!contained(range.getClientRects(),boundsWithin(node))){
        separateText();
        if(!anchor&&!clippedToken){dropLastToken();clippedToken=true;}
        continue;
      }
      const value=node.nodeValue??'';
      text+=value.slice(0,2048-text.length);
      if(link) link.label=(link.label??'')+value.slice(0,320-(link.label?.length??0));
      if(anchor) continue;
      // An omitted visual fragment could be adjacent to either side of a URL.
      const start=clippedToken?value.search(/[\s<>"]/u):0;
      if(start<0) continue;
      clippedToken=false;
      urlText+=value.slice(start,start+2049-urlText.length);
      if(urlText.length>2048) break;
    }
    const following=urlText[2048];
    urlText=urlText.slice(0,2048);
    if(incomplete||following&&/[^\s<>"]/u.test(following)) dropLastToken();
    const observed=[...links.values()].map(link=>({...link,label:link.label?.trim()||undefined}));
    text=text.trim();
    if((text||observed.length||urlText)&&!messages.some(item=>item.text===text&&item.urlText===urlText
      &&JSON.stringify(item.links)===JSON.stringify(observed))) messages.push({text,urlText,links:observed});
  }
  return {source:whatsapp?'whatsapp' as const:'messages' as const,url:location.href,messages};
}
