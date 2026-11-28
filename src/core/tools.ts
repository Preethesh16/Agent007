import type {Assessment,Kind,Lookup,ScanRequest} from './scan';
import {screenshotEvidence,specialistEvidence} from './specialists';

export type VerificationTool='verify_sms'|'verify_email'|'verify_url'|'verify_website'|'verify_screenshot';
export type ToolResult={kind:Kind;checks:string[];evidence:Assessment['evidence'];
  coverage:Assessment['coverage'];domain?:string;verifiedUntil?:number};
export type PageLoader=(url:string)=>Promise<{url:string;html:string}>;

const kinds:Record<VerificationTool,Kind>={verify_sms:'sms',verify_email:'email',
  verify_url:'url',verify_website:'website',verify_screenshot:'website'};
export const verificationTools=Object.keys(kinds) as VerificationTool[];
function pastedUrl(input:ScanRequest) {
  const candidate=input.url??input.text?.match(/https?:\/\/[^\s<>"']+/i)?.[0]?.replace(/[),.;!?]+$/,'');
  if(!candidate) return;
  try {
    const url=new URL(candidate);
    return url.protocol==='http:'||url.protocol==='https:'?url.href:undefined;
  } catch {return;}
}
export function availableVerificationTools(input:ScanRequest,pageLoader?:PageLoader):VerificationTool[] {
  if(input.screenshot) return ['verify_screenshot'];
  const text=Boolean(input.text?.trim());
  const url=Boolean(pastedUrl(input));
  return verificationTools.filter(name=>name==='verify_screenshot'?false
    :name==='verify_website'?url&&Boolean(pageLoader)
    :name==='verify_url'?url:text);
}
export function toolDescription(name:VerificationTool) {
  return ({verify_sms:'Classify a pasted SMS using SMS-Shield.',
    verify_email:'Classify an email using Project-Bastion.',
    verify_url:'Classify the URL string using PhishScout v2.',
    verify_website:'Classify the website URL and page text using Wegis.',
    verify_screenshot:'Inspect an attached website screenshot using local Qwen3-VL.'})[name];
}
export async function runVerificationTool(name:VerificationTool,input:ScanRequest,_lookup?:Lookup,
  pageLoader?:PageLoader,ollamaPort=11434,fetcher:typeof fetch=fetch):Promise<ToolResult> {
  const kind=kinds[name];
  if(!kind) throw new Error('Unknown model tool.');
  if(name==='verify_screenshot') {
    if(!input.screenshot) throw new Error('Screenshot missing.');
    const result=await screenshotEvidence(input.screenshot,pastedUrl(input),fetcher,ollamaPort);
    return {kind:'website',checks:['Qwen3-VL screenshot'],
      evidence:result.evidence.map((item,i)=>({...item,id:`E${i+1}`})),
      coverage:{specialist:result.coverage}};
  }
  let url=pastedUrl(input);
  let html:string|undefined;
  if(kind==='website') {
    if(!url||!pageLoader) throw new Error('Website snapshot unavailable.');
    try {const page=await pageLoader(url);url=page.url;html=page.html;}
    catch {return {kind,checks:['Wegis'],evidence:[],coverage:{specialist:'unavailable'}};}
  }
  const result=await specialistEvidence(kind,{text:input.text,url,html},fetcher);
  return {kind,checks:[({sms:'SMS-Shield',email:'Project-Bastion',url:'PhishScout v2',
    website:'Wegis',message:''})[kind]],
    evidence:result.evidence.map((item,i)=>({...item,id:`E${i+1}`})),
    coverage:{specialist:result.coverage}};
}
