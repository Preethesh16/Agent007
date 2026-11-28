import type { ScanRequest } from '../core/scan';

export const webmailHosts = {
  gmail:'mail.google.com',
  outlook:['outlook.office.com','outlook.office365.com','outlook.live.com','outlook.cloud.microsoft'],
};

// Chrome serializes this function for isolated-world execution. Keep it self-contained.
export function capture(mode: 'website'|'email'|'selection'|'opened-gmail', hosts:typeof webmailHosts, expected?:{text:string;url:string}): ScanRequest | undefined {
  const cap = (s: string | null | undefined, max=16_384) => s?.trim().slice(0,max) || undefined;
  const visible = (element:Element) => element.getClientRects().length>0
    &&element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  const textBlocks=(root:Element)=>{
    const blocks=new WeakMap<Element,Element>();
    return (element:Element)=>{
      let current=element;
      const inline:Element[]=[];
      while(current!==root&&!blocks.has(current)&&current.parentElement){
        const display=getComputedStyle(current).display;
        if(!display.startsWith('inline')&&display!=='contents') break;
        inline.push(current);
        current=current.parentElement;
      }
      const block=blocks.get(current)??current;
      for(const ancestor of inline) blocks.set(ancestor,block);
      blocks.set(element,block);
      return block;
    };
  };
  const tokenChar=(char:string|undefined)=>char!==undefined&&/[^\s<>"]/u.test(char);
  const boundedUrlText=(text:string,max:number,unfinished=false)=>{
    let end=Math.min(text.length,max);
    if(unfinished||tokenChar(text[end])) while(end>0&&tokenChar(text[end-1])) end--;
    return text.slice(0,end);
  };
  const destinations=(root:HTMLElement,range?:Range)=>{
    const links:NonNullable<ScanRequest['links']>=[];
    let destinationsIncomplete=false;
    for(const link of root.querySelectorAll<HTMLAnchorElement>('a[href]')){
      if(range&&!range.intersectsNode(link)||!visible(link)) continue;
      if(links.length>=16){destinationsIncomplete=true;break;}
      if(link.href.length>4096){destinationsIncomplete=true;continue;}
      links.push({url:link.href,label:cap(link.innerText,320)});
    }
    let urlText='';
    const nodes=document.createTreeWalker(root,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT);
    const textBlock=textBlocks(root);
    let before:string|undefined, after:string|undefined;
    const boundary=(position:number)=>{
      if(position>0) after=' ';
      else if(position<0||!urlText) before=' ';
      else if(!/\s$/u.test(urlText)) urlText+='\n';
    };
    let previousBlock:Element|undefined;
    let visited=0;
    let unfinished=false;
    for(let node=nodes.nextNode();node&&after===undefined;node=nodes.nextNode()){
      if(++visited>4096){
        // An unvisited adjacent node could continue the last URL token.
        unfinished=true;
        destinationsIncomplete=true;
        break;
      }
      const position=range?.comparePoint(node,0)??0;
      if(node instanceof Element){
        if(node.matches('a[href]')&&visible(node)||node.matches('br')&&node.getClientRects().length) boundary(position);
        continue;
      }
      const parent=node.parentElement;
      if(!(node instanceof Text)||!node.length||!parent
        ||parent.closest('a[href],script,style,template,noscript')||!visible(parent)) continue;
      const block=textBlock(parent);
      if(previousBlock&&previousBlock!==block) boundary(position);
      previousBlock=block;
      if(after!==undefined) break;
      if(range&&!range.intersectsNode(node)){
        if(position<0) before=node.substringData(node.length-1,1);
        else after=node.substringData(0,1);
        continue;
      }
      const start=node===range?.startContainer?range.startOffset:0;
      const end=node===range?.endContainer?range.endOffset:node.length;
      if(start>0) before=node.substringData(start-1,1);
      urlText+=node.substringData(start,Math.min(end-start,16_385-urlText.length));
      if(end<node.length) after=node.substringData(end,1);
      if(urlText.length>16_384){destinationsIncomplete=true;break;}
    }
    const clippedStart=tokenChar(before)&&tokenChar(urlText[0]);
    const clippedEnd=urlText.length<=16_384&&tokenChar(after)&&tokenChar(urlText.at(-1));
    urlText=boundedUrlText(urlText,16_384,unfinished||clippedEnd);
    if(clippedStart) urlText=urlText.replace(/^[^\s<>"]+/u,'');
    return {links,urlText,destinationsIncomplete:destinationsIncomplete||clippedStart||clippedEnd};
  };
  if(mode==='selection'){
    const root=document.body;
    const selected=getSelection();
    if(!root||!expected||location.href!==expected.url||!selected||selected.rangeCount!==1||selected.isCollapsed
      ||!root.contains(selected.anchorNode)||!root.contains(selected.focusNode)) return;
    const text=selected.toString();
    const comparable=(value:string)=>value.trim().replace(/\s+/gu,' ');
    if(comparable(text)!==comparable(expected.text)) return;
    return {kind:'message',text:cap(text),...destinations(root,selected.getRangeAt(0))};
  }
  if(mode==='email'||mode==='opened-gmail'){
    const selected = mode==='email'?getSelection():null;
    const gmail=location.hostname===hosts.gmail;
    if(mode==='opened-gmail'&&!gmail) return;
    const selector=gmail?'.adn .a3s.aiL':hosts.outlook.includes(location.hostname)?'[data-testid="message-body"]':undefined;
    if(!selector) return;
    const displayed=Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(visible);
    if(selected&&!selected.isCollapsed){
      const anchor=displayed.find(body=>body.contains(selected.anchorNode));
      const focus=displayed.find(body=>body.contains(selected.focusNode));
      if(selected.rangeCount!==1||!anchor||anchor!==focus) return;
      const range=selected.getRangeAt(0);
      if(displayed.some(body=>body!==anchor&&range.intersectsNode(body))) return;
      const selection=cap(selected.toString());
      if(selection) return {kind:'email',text:selection,...destinations(anchor,range)};
      return;
    }
    if(mode==='email'&&displayed.length!==1) return;
    const root=displayed.at(-1);
    if(!root) return;
    let from: string | undefined;
    let fromName: string | undefined;
    let subject: string | undefined;
    if(gmail){
      const headers=Array.from(root.closest('.adn')?.querySelectorAll<HTMLElement>('.gD[email]')??[])
        .filter(header=>!root.contains(header)&&visible(header));
      if(headers.length===1){
        from=cap(headers[0].getAttribute('email'));
        fromName=cap(headers[0].innerText,320);
      }
      const title=document.querySelector<HTMLElement>('.hP');
      if(title&&visible(title)) subject=cap(title.innerText,512);
    }
    return {kind:'email',from,fromName,text:cap([subject,root.innerText].filter(Boolean).join('\n')),...destinations(root)};
  }
  const root=document.body;
  if(!root) return;
  const sensitiveTokens=new Set(['one-time-code','cc-number','current-password','new-password']);
  const fields=Array.from(root.querySelectorAll<HTMLInputElement>('input[type="password" i],input[autocomplete]'))
    .filter(field=>field.type!=='hidden'&&!field.matches(':disabled')&&visible(field)
      &&(field.type==='password'||field.autocomplete.toLowerCase().split(/[\t\n\f\r ]+/).some(token=>sensitiveTokens.has(token))));
  const forms=new Set(fields.slice(0,8).flatMap(field=>field.form?[field.form]:[]));
  const actions=new Map<string,boolean>();
  const url=location.href.length<=4096?location.href:undefined;
  let destinationsIncomplete=!url||fields.length>8;
  let getActionSeen=false;
  const addAction=(element:Element,attribute:string,exact:boolean)=>{
    if(!exact) getActionSeen=true;
    const raw=Element.prototype.getAttribute.call(element,attribute)?.trim();
    try {
      const action=raw?new URL(raw,document.baseURI).href:location.href;
      if(actions.has(action)){if(exact) actions.set(action,true);return;}
      if(action.length<=4096&&actions.size<8) actions.set(action,exact);
      else destinationsIncomplete=true;
    } catch { destinationsIncomplete=true; }
  };
  const method=(element:Element,name:string)=>{
    const value=Element.prototype.getAttribute.call(element,name)?.toLowerCase();
    return value==='post'||value==='dialog'?value:'get';
  };
  for(const form of forms){
    const submission=method(form,'method');
    if(submission!=='dialog') addAction(form,'action',submission==='post');
  }
  if(forms.size) {
    const submitters=root.querySelectorAll<HTMLButtonElement|HTMLInputElement>(
      'button[formaction],input[formaction],button[formmethod],input[formmethod]');
    for(const control of submitters) {
      const form=control.form;
      if(!form||!forms.has(form)||!['submit','image'].includes(control.type)||!visible(control)||control.matches(':disabled')) continue;
      const submission=control.hasAttribute('formmethod')?method(control,'formmethod'):method(form,'method');
      if(submission==='dialog') continue;
      if(control.hasAttribute('formaction')) addAction(control,'formaction',submission==='post');
      else addAction(form,'action',submission==='post');
    }
  }
  const excluded='[contenteditable="true" i],[contenteditable=""],[contenteditable="plaintext-only" i],[role="textbox" i],input,textarea,select,script,style,template,noscript';
  let body='';
  let visited=0;
  const nodes=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,node=>{
    visited++;
    return visited<=4096&&node instanceof Element&&node.matches(excluded)
      ?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT;
  });
  const blockOf=textBlocks(root);
  const textVisible=(node:Node,parent:Element)=>{
    if(visible(parent)) return true;
    const style=getComputedStyle(parent);
    if(style.display!=='contents'||style.visibility!=='visible') return false;
    let boxed=parent.parentElement;
    while(boxed&&getComputedStyle(boxed).display==='contents') boxed=boxed.parentElement;
    if(!boxed?.checkVisibility({checkOpacity:true})) return false;
    const range=document.createRange();
    range.selectNodeContents(node);
    return range.getClientRects().length>0;
  };
  const boundary=()=>{if(body&&!/\s$/u.test(body)) body+='\n';};
  let previousBlock:Element|undefined;
  let clippedText=false;
  // An editable body is itself outside the website text scope.
  if(!root.isContentEditable&&!root.matches(excluded)){
    for(let node=nodes.nextNode();node&&visited<=4096&&!clippedText;node=nodes.nextNode()){
      if(node instanceof Element){
        if(node.matches('br')&&visible(node)) boundary();
        continue;
      }
      const parent=node.parentElement;
      if(!parent||!textVisible(node,parent)) continue;
      const block=blockOf(parent);
      if(previousBlock&&block!==previousBlock) boundary();
      previousBlock=block;
      const raw=node.nodeValue??'';
      const available=Math.max(0,15_000-body.length);
      clippedText=raw.length>available;
      body+=raw.slice(0,available).replace(/\s+/gu,' ');
    }
  }
  const pageText=[document.title,body.slice(0,15_000)].filter(Boolean).join('\n');
  const pageIncomplete=destinationsIncomplete||fields.some(field=>!field.form)
    ||visited>4096||clippedText||body.length>15_000||pageText.length>16_384
    ||Array.from(root.querySelectorAll('iframe')).some(visible);
  const formActions=[...actions].flatMap(([action,exact])=>exact?[action]:[]);
  const formGetActions=[...actions].flatMap(([action,exact])=>exact?[]:[action]);
  return {kind:'website',url,text:cap(pageText),formActions,formGetActions,sensitiveForm:!!fields.length,
    destinationsIncomplete:destinationsIncomplete||getActionSeen,pageIncomplete};
}
