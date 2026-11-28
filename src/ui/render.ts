import { MAX_TEXT, type Assessment, type Kind } from '../core/scan';
import { feedbackReport, readFeedbackCounts, type Feedback } from '../core/feedback';
import {plainResult} from '../core/plain-result';
export const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const status = (message: string) => { byId('status').textContent = message; };
export function checkedScanText(text:string) {
  if(text.length>MAX_TEXT) throw new Error('That text is too long. Choose a shorter excerpt and try again.');
  return text;
}
export const content = () => checkedScanText(byId<HTMLTextAreaElement>('text').value);
export const kind = () => byId<HTMLSelectElement>('kind').value as 'email'|'sms'|'url'|'message';
export function render(result: Assessment, open?: () => Promise<void>) {
  const area = byId('result'); area.hidden=false; area.dataset.verdict=result.verdict; area.replaceChildren();
  const add = (tag: string,text: string,parent: HTMLElement = area) => {
    const node = document.createElement(tag); node.textContent=text; parent.append(node); return node;
  };
  const copy=plainResult(result);
  add('h2',copy.verdict);
  add('p',`What to do now: ${copy.next}`);
  if(copy.tool) add('p',`Tool used: ${copy.tool}`).className='hint';
  if (open) {
    const button = add('button','Confirm and open') as HTMLButtonElement;
    button.id='confirm-open';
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
