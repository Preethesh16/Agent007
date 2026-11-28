import {assessArrival} from '../core/inbound-agent';
import type {Assessment,ScanRequest} from '../core/scan';
import {capture,webmailHosts} from './capture';
import {gmailOrigins} from './inbound-origins';

const browserOrigins=['http://*/*','https://*/*'];
const scriptId='agent007-browser-watch';
const script='browser-watch-content.js';
declare const AGENT007_OLLAMA_PORT:number;

export function browserWatch(scan:(input:ScanRequest)=>Promise<Assessment>){
  let registrations=Promise.resolve();
  const checking=new Set<number>();
  const enabled=async()=>(await chrome.storage.local.get('gmailOpenWatch')).gmailOpenWatch===true
    &&await chrome.permissions.contains({origins:gmailOrigins,permissions:['notifications']});
  const refresh=(inject=false)=>{
    const next=registrations.then(async()=>{
      const protect=(await chrome.storage.local.get('enabled')).enabled===true
        &&await chrome.permissions.contains({origins:browserOrigins});
      const matches=protect?browserOrigins:await enabled()?gmailOrigins:[];
      const [existing]=await chrome.scripting.getRegisteredContentScripts({ids:[scriptId]});
      if(!matches.length){
        if(existing) await chrome.scripting.unregisterContentScripts({ids:[scriptId]});
        return;
      }
      const entry={id:scriptId,js:[script],matches,runAt:'document_start' as const};
      if(!existing) await chrome.scripting.registerContentScripts([entry]);
      else if(existing.matches?.join()!==matches.join()) await chrome.scripting.updateContentScripts([entry]);
      if(inject) await Promise.allSettled((await chrome.tabs.query({url:matches})).flatMap(({id})=>
        id===undefined?[]:[chrome.scripting.executeScript({target:{tabId:id},files:[script]})]));
    });
    registrations=next.catch(()=>{});
    return next;
  };
  const inspect=async(url:unknown,sender:chrome.runtime.MessageSender)=>{
    const {documentId,frameId,tab}=sender;
    const id=tab?.id;
    if(id===undefined||frameId!==0||!documentId||!sender.url?.startsWith('https://mail.google.com/')
      ||typeof url!=='string'||!url.startsWith('https://mail.google.com/')) return;
    if(checking.has(id)) return false;
    checking.add(id);
    const key='opened-gmail:'+id;
    const snapshot=async()=>{
      const current=await chrome.tabs.get(id);
      if(current.url!==url||current.pendingUrl&&current.pendingUrl!==url) return;
      const [page]=await chrome.scripting.executeScript({target:{tabId:id,documentIds:[documentId]},func:capture,
        args:['opened-gmail',webmailHosts]});
      return page?.result;
    };
    try {
      if(!await enabled()) return;
      const request=await snapshot();
      if(!request?.text) return;
      const encoded=JSON.stringify([url,request]);
      const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(encoded));
      const signature=Array.from(new Uint8Array(hash),part=>part.toString(16).padStart(2,'0')).join('');
      if((await chrome.storage.session.get(key))[key]===signature) return;
      const local=await scan(request);
      const fetcher:typeof fetch=(address,init)=>fetch(address,{...init, signal:AbortSignal.any([
        AbortSignal.timeout(25_000),...(init?.signal?[init.signal]:[]),
      ])});
      const model=local.verdict==='verified_threat'?undefined:await assessArrival('email',request.text,
        {enableModel:true,fetcher,port:AGENT007_OLLAMA_PORT});
      if(!await enabled()||JSON.stringify([url,await snapshot()])!==encoded) return;
      const verdict=local.verdict==='verified_threat'||local.verdict==='suspicious'?local.verdict:
        model?.usedModel?model.assessment.verdict:local.verdict;
      const message=verdict==='verified_threat'?'This email contains a verified threat link. Avoid opening it.'
        :verdict==='suspicious'?'This email has possible scam indicators. Verify through a trusted contact.'
        :verdict==='no_clear_indicators'?'No obvious scam indicators in the opened message.'
        :'Agent007 could not assess this message.';
      await chrome.notifications.create('agent007:gmail:'+id,{type:'basic',iconUrl:'icon.png',
        title:'Agent007 · Opened Gmail message',message});
      await chrome.storage.session.set({[key]:signature});
    } finally {checking.delete(id);}
  };
  chrome.tabs.onRemoved.addListener(id=>void chrome.storage.session.remove('opened-gmail:'+id));
  chrome.permissions.onRemoved.addListener(()=>void refresh().catch(()=>{}));
  void refresh().catch(()=>{});
  return {enabled,refresh,inspect,toggle:async(on:boolean)=>{
    if(on&&!await chrome.permissions.contains({origins:gmailOrigins,permissions:['notifications']}))
      throw new Error('Gmail and notification access are required.');
    await chrome.storage.local.set({gmailOpenWatch:on});
    await refresh(on);
  }};
}
