import type { Assessment, Kind } from '../core/scan';
import { feedbackReport, readFeedbackCounts, type Feedback } from '../core/feedback';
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
  attachmentQr:'Attachment QR inspection',reputation:'Trusted threat policy',destinations:'Destinations',page:'Page evidence'};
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
export function hideScanFeedback() {
  const area=byId('scan-feedback');
  area.hidden=true;
  area.replaceChildren();
}
export function showScanFeedback(kind:Kind|undefined,result:Assessment,save:(feedback:Feedback)=>Promise<void>) {
  const report=feedbackReport(result.verdict);
  if(!kind||!report) return;
  const area=byId('scan-feedback');
  const button=document.createElement('button');
  button.type='button';button.className='secondary';
  button.textContent=report==='false_warning'?'Report a false warning':'Report a missed scam';
  const note=document.createElement('p');
  note.className='hint';note.setAttribute('role','status');
  note.textContent='Only the report count stays on this device.';
  button.addEventListener('click',async()=>{
    button.disabled=true;
    try {
      await save({kind,report});
      note.textContent='Feedback counted on this device.';
      byId('feedback-summary').dispatchEvent(new Event('feedback-updated'));
    } catch {
      note.textContent='Could not save feedback. Try again.';
      button.disabled=false;
    }
  });
  area.replaceChildren(button,note);
  area.hidden=false;
}
export function showFeedbackCounts(load:()=>Promise<unknown>) {
  const details=byId<HTMLDetailsElement>('feedback-summary');
  const counts=byId('feedback-counts');
  const refresh=async()=>{
    if(!details.open) return;
    counts.textContent='Loading…';
    try {
      const value=readFeedbackCounts(await load());
      counts.textContent=Object.keys(value).length?JSON.stringify(value,null,2):'No reports yet.';
    } catch { counts.textContent='Feedback counts are unavailable.'; }
  };
  details.addEventListener('toggle',refresh);
  details.addEventListener('feedback-updated',refresh);
}
export async function task(click: HTMLElement, action: () => Promise<void>) {
  if (click.getAttribute('aria-busy') === 'true') return;
  click.setAttribute('aria-busy','true');
  status('Checking…');
  try { await action(); status(''); }
  catch (error) { status(error instanceof Error ? error.message : String(error)); }
  finally { click.removeAttribute('aria-busy'); }
}
