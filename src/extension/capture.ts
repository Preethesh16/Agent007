import type { ScanRequest } from '../core/scan';

// Chrome serializes this function for isolated-world execution. Keep it self-contained.
export function capture(mode: 'website'|'email'): ScanRequest | undefined {
  const cap = (s: string | null | undefined, max=16_384) => s?.trim().slice(0,max) || undefined;
  let root: HTMLElement | undefined;
  const selection = cap(getSelection()?.toString());
  let from: string | undefined;
  let subject: string | undefined;
  if (mode === 'email' && location.hostname === 'mail.google.com') {
    const displayed = Array.from(document.querySelectorAll<HTMLElement>('.adn'))
      .filter(el => el.getClientRects().length && el.querySelector('.a3s.aiL')?.getClientRects().length);
    const anchor = getSelection()?.anchorNode?.parentElement?.closest('.adn');
    const message = displayed.find(el=>el===anchor) ?? (displayed.length===1 ? displayed[0] : undefined);
    root = message?.querySelector<HTMLElement>('.a3s.aiL') ?? undefined;
    from = cap(message?.querySelector('.gD[email]')?.getAttribute('email'));
    subject = cap(document.querySelector('.hP')?.textContent,512);
  } else if (mode === 'email' && /^(?:outlook\.office\.com|outlook\.office365\.com|outlook\.live\.com|outlook\.cloud\.microsoft)$/.test(location.hostname)) {
    const displayed = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="message-body"]'))
      .filter(el=>el.getClientRects().length);
    const anchor=getSelection()?.anchorNode?.parentElement;
    root=displayed.find(el=>anchor && el.contains(anchor)) ?? (displayed.length===1 ? displayed[0] : undefined);
  } else if (mode === 'website') root=document.body;
  if (!root) return mode==='email' && selection ? {kind:'email',text:selection} : undefined;
  const links=Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]')).slice(0,16)
    .flatMap(link=>link.href.length<=4096?[{url:link.href,label:cap(link.innerText,320)}]:[]);
  if (mode==='email') return {kind:'email',from,text:cap([subject,root.innerText].filter(Boolean).join('\n')),links};
  const sensitiveSelector='input[type=password],input[autocomplete="one-time-code"],input[autocomplete="cc-number"],input[autocomplete="current-password"]';
  const fields = Array.from(root.querySelectorAll<HTMLInputElement>(sensitiveSelector))
    .filter(field=>field.getClientRects().length).slice(0,8);
  const formActions=fields.flatMap(field=>field.form && field.form.action.length<=4096?[field.form.action]:[]);
  const pageText=cap([document.title,selection,root.innerText.slice(0,15_000)].filter(Boolean).join('\n'));
  return {kind:'website',url:cap(location.href,4096),text:pageText,formActions,sensitiveForm:!!fields.length};
}
