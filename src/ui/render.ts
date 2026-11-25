import type { Assessment } from '../core/scan';
export const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const status = (message: string) => { byId('status').textContent = message; };
export const content = () => byId<HTMLTextAreaElement>('text').value;
export const kind = () => byId<HTMLSelectElement>('kind').value as 'email'|'sms'|'url'|'message';
const verdicts = {verified_threat:'Verified threat',suspicious:'Suspicious · verify independently',
  no_clear_indicators:'No clear indicators in available evidence',unable_to_assess:'Unable to assess'};
const actions = {verify_independently:'Verify through the organization’s official app or a contact you already know.',
  verify_payment:'Confirm changed payment details with the recipient using a previously known phone number.',
  avoid_destination:'Avoid this destination. Open the intended service independently.',
  review_coverage:'Review the checks below. Verify independently before entering sensitive information.'};
const labels: Record<string,string> = {content:'Message text',sender:'Sender',authentication:'Trusted mail authentication',
  reputation:'Trusted threat policy',destinations:'Destinations',page:'Page evidence'};
export function render(result: Assessment, open?: () => Promise<void>) {
  const area = byId('result'); area.hidden=false; area.dataset.verdict=result.verdict; area.replaceChildren();
  const add = (tag: string,text: string,parent: HTMLElement = area) => {
    const node = document.createElement(tag); node.textContent=text; parent.append(node); return node;
  };
  add('h2',verdicts[result.verdict]);
  if (result.domain) add('p',`Controlling domain: ${result.domain}`);
  const prioritized = [...result.evidence].sort((a,b) => {
    const rank = (code: string) => code === 'verified_url' ? 0 : /mismatch|lookalike|_lure|form_(destination|downgrade)|payment_request/.test(code) ? 1 : 2;
    return rank(a.code)-rank(b.code);
  });
  const selected = result.model?.evidenceIds.map(id => result.evidence.find(e => e.id === id)!).filter(Boolean);
  const reasons = selected?.length ? selected : prioritized.slice(0,2);
  if (reasons.length) {
    const list=add('ul','');
    for (const item of reasons) add('li',item.detail,list);
  }
  if (selected?.length) add('p','Model reviewed the highlighted findings.').className='hint';
  add('p',actions[result.action]);
  const details = add('details','');
  add('summary','Evidence and coverage',details);
  const list = add('ul','',details);
  for (const item of result.evidence) add('li',`${item.id} · ${item.detail}`,list);
  for (const [check,value] of Object.entries(result.coverage)) add('li',`${labels[check] ?? check}: ${value}`,list);
  if (open) {
    const button = add('button','Confirm and open') as HTMLButtonElement;
    button.type='button';
    button.addEventListener('click',()=>{button.disabled=true; void open().catch(error=>status(String(error.message ?? error)));});
  }
}
export async function task(click: HTMLElement, action: () => Promise<void>) {
  if (click.getAttribute('aria-busy') === 'true') return;
  click.setAttribute('aria-busy','true');
  status('Checking…');
  try { await action(); status(''); }
  catch (error) { status(error instanceof Error ? error.message : String(error)); }
  finally { click.removeAttribute('aria-busy'); }
}
