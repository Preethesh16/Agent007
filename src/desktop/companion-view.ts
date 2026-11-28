import { MAX_SCREENSHOT_BYTES, MAX_TEXT, type Assessment, type ScanRequest } from '../core/scan';
import {plainResult} from '../core/plain-result';
import { checkedScanText } from '../ui/render';

const api=(window as unknown as {companion:{
  toggle:(open:boolean)=>Promise<void>;
  dragStart:(x:number,y:number)=>Promise<void>;
  dragMove:(x:number,y:number)=>Promise<void>;
  dragEnd:()=>Promise<void>;
  scan:(request:ScanRequest)=>Promise<Assessment>;
}}).companion;
const mascot=document.querySelector<HTMLButtonElement>('#mascot')!;
const panel=document.querySelector<HTMLElement>('#panel')!;
const sample=document.querySelector<HTMLTextAreaElement>('#sample')!;
const result=document.querySelector<HTMLElement>('#result')!;
const fileInput=document.querySelector<HTMLInputElement>('#screenshot')!;
const selected=document.querySelector<HTMLElement>('#screenshot-selected')!;
const filename=document.querySelector<HTMLElement>('#screenshot-name')!;
let generation=0;
let screenshot:ScanRequest['screenshot'];

async function expand(open:boolean){
  await api.toggle(open);
  panel.hidden=!open;
  mascot.setAttribute('aria-expanded',String(open));
  mascot.setAttribute('aria-label',open?'Drag Agent007; click to close':'Drag Agent007; click to open');
  if(open) sample.focus();
  else mascot.focus();
}
function request(text:string):ScanRequest {
  return {kind:'message',text,screenshot};
}
function display(assessment:Assessment){
  const copy=plainResult(assessment);
  result.dataset.verdict=assessment.verdict;
  result.replaceChildren();
  const title=document.createElement('strong');title.className='result-title';title.textContent=copy.verdict;
  const add=(label:string,value:string)=>{
    const paragraph=document.createElement('p');
    const heading=document.createElement('span');heading.className='result-label';heading.textContent=label;
    paragraph.append(heading,document.createTextNode(value));result.append(paragraph);
  };
  result.append(title);
  add('What to do now',copy.next);
  if(copy.tool) add('Tool used',copy.tool);
}
async function attach(file:File){
  if(file.size>MAX_SCREENSHOT_BYTES) throw new Error('Choose a screenshot under 4 MB.');
  if(file.type!=='image/png'&&file.type!=='image/jpeg')
    throw new Error('Choose a PNG or JPEG screenshot.');
  const dataUrl=await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('Could not read the screenshot.'));
    reader.readAsDataURL(file);
  });
  const data=dataUrl.split(',')[1];
  if(!data) throw new Error('Could not read the screenshot.');
  screenshot={mime:file.type,data};
  filename.textContent=file.name;
  selected.hidden=false;
  result.hidden=true;
}
document.querySelector('#add-screenshot')?.addEventListener('click',()=>fileInput.click());
fileInput.addEventListener('change',()=>{
  const file=fileInput.files?.[0];fileInput.value='';
  if(file) void attach(file).catch(error=>{result.hidden=false;result.textContent=error.message;});
});
document.querySelector('#remove-screenshot')?.addEventListener('click',()=>{
  screenshot=undefined;selected.hidden=true;filename.textContent='';result.hidden=true;
});
sample.addEventListener('paste',event=>{
  const item=[...event.clipboardData?.items??[]].find(item=>item.type==='image/png'||item.type==='image/jpeg');
  const file=item?.getAsFile();
  if(file) void attach(file).catch(error=>{result.hidden=false;result.textContent=error.message;});
});
let drag:{x:number;y:number;moved:boolean}|undefined;
let suppressClick=false;
mascot.addEventListener('pointerdown',event=>{
  if(event.button!==0) return;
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
  if(!drag) return;
  suppressClick=drag.moved;
  drag=undefined;
  void api.dragEnd();
});
mascot.addEventListener('pointercancel',()=>{drag=undefined;void api.dragEnd();});
mascot.addEventListener('click',()=>{
  if(suppressClick){suppressClick=false;return;}
  void expand(panel.hidden===true);
});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!panel.hidden) void expand(false);});
document.querySelector('#quick-check')?.addEventListener('submit',event=>{
  event.preventDefault();
  const text=sample.value.trim();
  if((!text&&!screenshot)||text.length>MAX_TEXT){
    result.hidden=false;
    result.textContent='Paste a link, email, or message, or add a screenshot.';
    return;
  }
  const revision=++generation;
  const submitted=request(checkedScanText(text).trim());
  result.hidden=false;
  delete result.dataset.verdict;
  result.textContent='Checking…';
  void api.scan(submitted).then(assessment=>{
    if(revision===generation) display(assessment);
  },error=>{
    if(revision===generation) result.textContent=error instanceof Error?error.message:'Check unavailable.';
  });
});
