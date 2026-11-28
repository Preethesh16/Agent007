import { MAX_SCREENSHOT_BYTES, MAX_TEXT, previewScanText, type Assessment, type ScanRequest } from '../core/scan';
import { companionNotice, type CompanionNotice } from '../core/companion';
import {plainResult} from '../core/plain-result';
import { checkedScanText } from '../ui/render';
import {watchWindow,type WindowWatchApi} from './window-watch-view';

const api=(window as unknown as {companion:WindowWatchApi&{
  toggle:(open:boolean)=>Promise<void>; settings:()=>Promise<void>;
  dragStart:(x:number,y:number)=>Promise<void>; dragMove:(x:number,y:number)=>Promise<void>; dragEnd:()=>Promise<void>;
  scan:(request:ScanRequest)=>Promise<Assessment>; email:(bytes:ArrayBuffer)=>Promise<Assessment>;
  current:()=>Promise<CompanionNotice>; onNotice:(listen:(notice:CompanionNotice|null)=>void)=>void;
}}).companion;
const mascot=document.querySelector<HTMLButtonElement>('#mascot')!;
const indicator=document.querySelector('#indicator') as HTMLElement;
const panel=document.querySelector('#panel') as HTMLElement;
const sample=document.querySelector<HTMLTextAreaElement>('#sample')!;
const result=document.querySelector('#result') as HTMLElement;
const notice=document.querySelector('#notice') as HTMLElement;
const fileInput=document.querySelector<HTMLInputElement>('#screenshot')!;
const selected=document.querySelector<HTMLElement>('#screenshot-selected')!;
const filename=document.querySelector<HTMLElement>('#screenshot-name')!;
let generation=0;
let screenshot:ScanRequest['screenshot'];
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
function display(report:Assessment|CompanionNotice,kind?:ScanRequest['kind']){
  const assessment:Assessment='coverage' in report?report:{...report,evidence:[],coverage:{}};
  const notice='source' in report?report:companionNotice(report,'page');
  const copy=plainResult({kind,...assessment});
  result.dataset.verdict=assessment.verdict;
  result.replaceChildren();
  const title=document.createElement('strong');title.className='result-title';title.textContent=copy.verdict;
  result.append(title);
  const add=(label:string,value:string)=>{
    const paragraph=document.createElement('p');
    const heading=document.createElement('span');heading.className='result-label';heading.textContent=label;
    paragraph.append(heading,document.createTextNode(value));result.append(paragraph);
  };
  add('What to do now',copy.next);
  if(copy.tool) add('Tool used',copy.tool);
  if(notice.reason) add('Finding',notice.reason);
  if(notice.domain) add('Domain',notice.domain);
}
async function check(run:()=>Promise<Assessment|CompanionNotice>,kind?:ScanRequest['kind']) {
  const revision=++generation;
  result.hidden=false;
  delete result.dataset.verdict;
  result.textContent='Checking…';
  try {
    const report=await run();
    if(revision!==generation) return;
    display(report,kind);
  } catch(error) {
    if(revision===generation) result.textContent=error instanceof Error?error.message.replace(/^Error invoking remote method '[^']+': Error: /,''):'Check unavailable.';
  }
}
function request(text:string):ScanRequest {
  if(screenshot) return {kind:'message',text,screenshot};
  try {const url=new URL(text); if(['http:','https:'].includes(url.protocol)) return {kind:'url',url:text};} catch {/* A message can contain prose. */}
  return {kind:/^(?:from|subject|reply-to):/im.test(text)?'email':'message',text};
}
const scan=(text:string)=>check(async()=>api.scan(request(checkedScanText(text).trim())),screenshot?'website':undefined);
function attachmentError(message:string){
  result.hidden=false;delete result.dataset.verdict;result.textContent=message;
}
async function attach(file:File){
  const revision=++generation;
  if(file.size>MAX_SCREENSHOT_BYTES) throw new Error('Choose a screenshot under 4 MB.');
  if(file.type!=='image/png'&&file.type!=='image/jpeg') throw new Error('Choose a PNG or JPEG screenshot.');
  const dataUrl=await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result));
    reader.onerror=()=>reject(new Error('Could not read the screenshot.'));
    reader.readAsDataURL(file);
  });
  if(revision!==generation) return;
  const data=dataUrl.split(',')[1];
  if(!data) throw new Error('Could not read the screenshot.');
  screenshot={mime:file.type,data};
  filename.textContent=file.name;selected.hidden=false;result.hidden=true;
}
document.querySelector('#add-screenshot')?.addEventListener('click',()=>fileInput.click());
fileInput.addEventListener('change',()=>{
  const file=fileInput.files?.[0];fileInput.value='';
  if(file) void attach(file).catch(error=>attachmentError(error.message));
});
document.querySelector('#remove-screenshot')?.addEventListener('click',()=>{
  generation++;screenshot=undefined;selected.hidden=true;filename.textContent='';result.hidden=true;
});
sample.addEventListener('paste',event=>{
  const item=[...event.clipboardData?.items??[]].find(item=>item.type==='image/png'||item.type==='image/jpeg');
  const file=item?.getAsFile();
  if(file) void attach(file).catch(error=>attachmentError(error.message));
});
let drag:{x:number;y:number;moved:boolean}|undefined;
let suppressClick=false;
mascot.addEventListener('pointerdown',event=>{
  if(event.button!==0) return;
  suppressClick=false;
  drag={x:event.screenX,y:event.screenY,moved:false};
  mascot.setPointerCapture(event.pointerId);
  void api.dragStart(event.screenX,event.screenY);
});
mascot.addEventListener('pointermove',event=>{
  if(!drag) return;
  if(Math.hypot(event.screenX-drag.x,event.screenY-drag.y)>5) drag.moved=true;
  if(drag.moved) void api.dragMove(event.screenX,event.screenY);
});
mascot.addEventListener('pointerup',()=>{
  suppressClick=!!drag?.moved;drag=undefined;void api.dragEnd();
});
mascot.addEventListener('pointercancel',()=>{drag=undefined;void api.dragEnd();});
mascot.addEventListener('click',()=>{
  if(suppressClick){suppressClick=false;return;}
  void expand(panel.hidden===true);
});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!panel.hidden) void expand(false);});
document.querySelector('#settings')?.addEventListener('click',()=>void api.settings());
document.querySelector('#current')?.addEventListener('click',()=>void check(api.current));
document.querySelector('#quick-check')?.addEventListener('submit',event=>{
  event.preventDefault();
  if(sample.value.length>MAX_TEXT||sample.value.trim()||screenshot) void scan(sample.value);
});
for(const event of ['dragover','drop']) document.addEventListener(event,e=>e.preventDefault());
document.addEventListener('drop',event=>void (async()=>{
  const file=event.dataTransfer?.files[0];
  const uri=event.dataTransfer?.getData('text/uri-list').split(/\r?\n/).find(line=>line.trim()&&!line.startsWith('#'));
  const text=previewScanText(uri||event.dataTransfer?.getData('text/plain')||'');
  if(panel.hidden) await expand(true);
  if(file?.name.toLowerCase().endsWith('.eml')&&file.size<=5*1024*1024){
    await check(async()=>api.email(await file.arrayBuffer()),'email');
  } else if(file?.type==='image/png'||file?.type==='image/jpeg'){
    await attach(file).catch(error=>attachmentError(error.message));
  } else if(file) {
    attachmentError('Choose a PNG, JPEG, or original .eml email under 5 MiB.');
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
