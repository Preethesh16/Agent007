import { MAX_TEXT, previewScanText, type Assessment, type ScanRequest } from '../core/scan';
import { companionNotice, type CompanionNotice } from '../core/companion';
import { checkedScanText } from '../ui/render';
import {watchWindow,type WindowWatchApi} from './window-watch-view';

const api=(window as unknown as {companion:WindowWatchApi&{
  toggle:(open:boolean)=>Promise<void>; settings:()=>Promise<void>;
  scan:(request:ScanRequest)=>Promise<Assessment>; email:(bytes:ArrayBuffer)=>Promise<Assessment>;
  current:()=>Promise<CompanionNotice>; onNotice:(listen:(notice:CompanionNotice|null)=>void)=>void;
}}).companion;
const mascot=document.querySelector<HTMLButtonElement>('#mascot')!;
const indicator=document.querySelector('#indicator') as HTMLElement;
const panel=document.querySelector('#panel') as HTMLElement;
const sample=document.querySelector<HTMLTextAreaElement>('#sample')!;
const result=document.querySelector('#result') as HTMLElement;
const notice=document.querySelector('#notice') as HTMLElement;
let generation=0;
let alertExpiry:ReturnType<typeof setTimeout>|undefined;
let noticeSource:CompanionNotice['source']|undefined;

async function expand(open:boolean) {
  await api.toggle(open);
  panel.hidden=!open;
  mascot.setAttribute('aria-expanded',String(open));
  mascot.setAttribute('aria-label',open?'Close Agent007':'Open Agent007');
  if(open) {indicator.hidden=true;sample.focus();}
  else mascot.focus();
}
const verdicts={verified_threat:'Verified threat',suspicious:'Suspicious · verify independently',
  no_clear_indicators:'No clear indicators',unable_to_assess:'Unable to assess'};
const actions={verify_independently:'Check through the official app or a contact you know.',
  verify_payment:'Call the recipient on a number you already know.',
  avoid_destination:'Avoid this destination.',
  review_coverage:'Verify independently before sharing sensitive information.'};
async function check(run:()=>Promise<CompanionNotice>) {
  const revision=++generation;
  result.hidden=false;
  delete result.dataset.verdict;
  result.textContent='Checking…';
  try {
    const report=await run();
    if(revision!==generation) return;
    result.dataset.verdict=report.verdict;
    result.textContent=[verdicts[report.verdict],report.domain,report.reason,actions[report.action]].filter(Boolean).join('\n');
  } catch(error) {
    if(revision===generation) result.textContent=error instanceof Error?error.message.replace(/^Error invoking remote method '[^']+': Error: /,''):'Check unavailable.';
  }
}
function request(text:string):ScanRequest {
  try {const url=new URL(text); if(['http:','https:'].includes(url.protocol)) return {kind:'url',url:text};} catch {/* A message can contain prose. */}
  return {kind:/^(?:from|subject|reply-to):/im.test(text)?'email':'message',text};
}
const scan=(text:string)=>check(async()=>companionNotice(await api.scan(request(checkedScanText(text).trim())),'page'));
mascot.addEventListener('click',()=>void expand(panel.hidden===true));
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!panel.hidden) void expand(false);});
document.querySelector('#settings')?.addEventListener('click',()=>void api.settings());
document.querySelector('#current')?.addEventListener('click',()=>void check(api.current));
document.querySelector('#quick-check')?.addEventListener('submit',event=>{
  event.preventDefault();
  if(sample.value.length>MAX_TEXT||sample.value.trim()) void scan(sample.value);
});
for(const event of ['dragover','drop']) document.addEventListener(event,e=>e.preventDefault());
document.addEventListener('drop',event=>void (async()=>{
  const file=event.dataTransfer?.files[0];
  const uri=event.dataTransfer?.getData('text/uri-list').split(/\r?\n/).find(line=>line.trim()&&!line.startsWith('#'));
  const text=previewScanText(uri||event.dataTransfer?.getData('text/plain')||'');
  if(panel.hidden) await expand(true);
  if(file?.name.toLowerCase().endsWith('.eml')&&file.size<=5*1024*1024){
    await check(async()=>companionNotice(await api.email(await file.arrayBuffer()),'page'));
  } else if(file) {
    result.hidden=false;result.textContent='Drop an original .eml email under 5 MiB.';
  } else if(text.length>MAX_TEXT||text.trim()) { sample.value=text;await scan(text); }
})());
function showNotice(report:CompanionNotice){
  noticeSource=report.source;
  notice.textContent=(report.source==='whatsapp'?'WhatsApp':report.source==='messages'?'Messages':report.source==='window'?'App window':report.source==='demo-messenger'?'Demo Messenger':report.source==='demo-inbox'?'Demo Inbox':'Browser')
    +' · '+verdicts[report.verdict]+(report.reason?'\n'+report.reason:'')+'\n'+actions[report.action];
  indicator.hidden=!panel.hidden||!['verified_threat','suspicious'].includes(report.verdict);
  clearTimeout(alertExpiry);
  alertExpiry=setTimeout(clearNotice,45_000);
}
function clearNotice(){
  clearTimeout(alertExpiry);
  noticeSource=undefined;
  notice.textContent='';indicator.hidden=true;
}
api.onNotice(report=>{
  if(report) showNotice(report);
  else if(noticeSource==='whatsapp'||noticeSource==='messages') clearNotice();
});
watchWindow(api,report=>{
  if(report) showNotice(report);
  else if(noticeSource==='window') clearNotice();
});
