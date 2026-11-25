import type { ScanRequest } from '../core/scan';

export const webmailHosts = {
  gmail:'mail.google.com',
  outlook:['outlook.office.com','outlook.office365.com','outlook.live.com','outlook.cloud.microsoft'],
};

// Chrome serializes this function for isolated-world execution. Keep it self-contained.
export function capture(mode: 'website'|'email', hosts:typeof webmailHosts): ScanRequest | undefined {
  const cap = (s: string | null | undefined, max=16_384) => s?.trim().slice(0,max) || undefined;
  const visible = (element:Element) => element.getClientRects().length>0
    &&element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  const selected = getSelection();
  const selectedText = selected?.toString();
  const selection = cap(selectedText);
  if(mode==='email'){
    const boundedUrlText=(text:string,max:number)=>{
      let end=Math.min(text.length,max);
      if(end<text.length&&/[^\s<>"]/u.test(text[end])){
        while(end>0&&/[^\s<>"]/u.test(text[end-1])) end--;
      }
      return text.slice(0,end);
    };
    const gmail=location.hostname===hosts.gmail;
    const selector=gmail?'.adn .a3s.aiL':hosts.outlook.includes(location.hostname)?'[data-testid="message-body"]':undefined;
    if(!selector) return;
    const displayed=Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(visible);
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
      const nodes=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      for(let node=nodes.nextNode();node;node=nodes.nextNode()) {
        const parent=node.parentElement;
        if(!parent||parent.closest('a[href],script,style,template,noscript')||!visible(parent)
          ||range&&!range.intersectsNode(node)) continue;
        const start=node===range?.startContainer?range.startOffset:0;
        const end=node===range?.endContainer?range.endOffset:undefined;
        const fragment=(node.nodeValue??'').slice(start,end);
        const remaining=16_384-urlText.length;
        if(fragment.length>=remaining){
          urlText+=boundedUrlText(fragment,remaining);
          if(fragment.length>remaining){destinationsIncomplete=true;break;}
        } else urlText+=fragment+'\n';
      }
      return {links,urlText,destinationsIncomplete};
    };
    if(selection&&selected){
      const anchor=displayed.find(body=>body.contains(selected.anchorNode));
      const focus=displayed.find(body=>body.contains(selected.focusNode));
      if(selected.rangeCount!==1||anchor!==focus||displayed.length&&!anchor) return;
      const range=selected.getRangeAt(0);
      if(displayed.some(body=>body!==anchor&&range.intersectsNode(body))) return;
      if(anchor) return {kind:'email',text:selection,...destinations(anchor,range)};
      const text=selectedText!.trim();
      return {kind:'email',text:selection,destinationsIncomplete:text.length>16_384,urlText:boundedUrlText(text,16_384)};
    }
    if(displayed.length!==1) return;
    const root=displayed[0];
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
  const actions=new Set<string>();
  const url=location.href.length<=4096?location.href:undefined;
  let destinationsIncomplete=!url||fields.length>8;
  const addAction=(element:Element,attribute:string)=>{
    const raw=Element.prototype.getAttribute.call(element,attribute)?.trim();
    try {
      const action=raw?new URL(raw,document.baseURI).href:location.href;
      if(actions.has(action)) return;
      if(action.length<=4096&&actions.size<8) actions.add(action);
      else destinationsIncomplete=true;
    } catch { destinationsIncomplete=true; }
  };
  const isDialogMethod=(element:Element,name:string)=>
    Element.prototype.getAttribute.call(element,name)?.toLowerCase()==='dialog';
  for(const form of forms) if(!isDialogMethod(form,'method')) addAction(form,'action');
  if(forms.size) {
    const submitters=root.querySelectorAll<HTMLButtonElement|HTMLInputElement>(
      'button[formaction],input[formaction],button[formmethod],input[formmethod]');
    for(const control of submitters) {
      const form=control.form;
      if(!form||!forms.has(form)||!['submit','image'].includes(control.type)||!visible(control)||control.matches(':disabled')) continue;
      const dialog=control.hasAttribute('formmethod')?isDialogMethod(control,'formmethod'):isDialogMethod(form,'method');
      if(dialog) continue;
      if(control.hasAttribute('formaction')) addAction(control,'formaction');
      else addAction(form,'action');
    }
  }
  const body=root.innerText;
  const pageText=[document.title,selection,body.slice(0,15_000)].filter(Boolean).join('\n');
  const pageIncomplete=destinationsIncomplete||fields.some(field=>!field.form)
    ||body.length>15_000||pageText.length>16_384||(selectedText?.length??0)>16_384
    ||Array.from(root.querySelectorAll('iframe')).some(visible);
  return {kind:'website',url,text:cap(pageText),formActions:[...actions],sensitiveForm:!!fields.length,
    destinationsIncomplete,pageIncomplete};
}
