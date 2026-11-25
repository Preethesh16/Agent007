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
  const selection = cap(selected?.toString());
  if(mode==='email'){
    const gmail=location.hostname===hosts.gmail;
    const selector=gmail?'.adn .a3s.aiL':hosts.outlook.includes(location.hostname)?'[data-testid="message-body"]':undefined;
    const displayed=selector?Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(visible):[];
    if(selection&&selected){
      const anchor=displayed.find(body=>body.contains(selected.anchorNode));
      const focus=displayed.find(body=>body.contains(selected.focusNode));
      if(selected.rangeCount!==1||anchor!==focus) return;
      const range=selected.getRangeAt(0);
      if(displayed.some(body=>body!==anchor&&range.intersectsNode(body))) return;
      return {kind:'email',text:selection};
    }
    if(displayed.length!==1) return;
    const root=displayed[0];
    let from: string | undefined;
    let subject: string | undefined;
    if(gmail){
      const headers=Array.from(root.closest('.adn')?.querySelectorAll('.gD[email]')??[])
        .filter(header=>!root.contains(header)&&visible(header));
      if(headers.length===1) from=cap(headers[0].getAttribute('email'));
      const title=document.querySelector<HTMLElement>('.hP');
      if(title&&visible(title)) subject=cap(title.innerText,512);
    }
    const links=Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'))
      .filter(visible).slice(0,16)
      .flatMap(link=>link.href.length<=4096?[{url:link.href,label:cap(link.innerText,320)}]:[]);
    return {kind:'email',from,text:cap([subject,root.innerText].filter(Boolean).join('\n')),links};
  }
  const root=document.body;
  if(!root) return;
  const sensitiveSelector='input[type=password],input[autocomplete="one-time-code"],input[autocomplete="cc-number"],input[autocomplete="current-password"]';
  const fields = Array.from(root.querySelectorAll<HTMLInputElement>(sensitiveSelector))
    .filter(field=>field.getClientRects().length).slice(0,8);
  const formActions=fields.flatMap(field=>field.form && field.form.action.length<=4096?[field.form.action]:[]);
  const pageText=cap([document.title,selection,root.innerText.slice(0,15_000)].filter(Boolean).join('\n'));
  return {kind:'website',url:cap(location.href,4096),text:pageText,formActions,sensitiveForm:!!fields.length};
}
