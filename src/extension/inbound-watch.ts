import {type Assessment} from '../core/scan';
import {assessArrival} from '../core/inbound-agent';
declare const AGENT007_OLLAMA_PORT:number;

type Source='outlook'|'sms';
const alarm='agent007-inbound';
export const inboundOrigins={
  outlook:['https://outlook.office.com/*','https://outlook.office365.com/*','https://outlook.live.com/*','https://outlook.cloud.microsoft/*'],
  sms:['https://messages.google.com/*'],
};
const storageKey='inboundWatch';
const sessionKey='inboundSeen';

// Chrome serializes this function. Read only unread rows with recognized preview fields.
export function captureUnreadPreviews(source:Source){
  const outlook=source==='outlook';
  if(outlook?!/^\/mail\/(?:\d+\/)?(?:inbox(?:\/|$)|$)/i.test(location.pathname)
    :!/^\/web(?:\/|$)/.test(location.pathname)) return;
  const outlookList=outlook?document.getElementById('MailList'):null;
  if(outlookList){
    const selectedFolder=document.querySelector('[role="treeitem"][aria-selected="true"][data-folder-name]');
    if(selectedFolder&&!/^inbox$/i.test(selectedFolder.getAttribute('data-folder-name')??'')) return;
    const list=outlookList.querySelector('[role="listbox"]');
    if(!list&&!outlookList.querySelector('#EmptyState_MainMessage')) return;
    const previews:{id:string;text:string}[]=[];
    for(const row of Array.from(list?.querySelectorAll('[role="option"][data-convid]')??[]).slice(0,40)){
      if(!row.querySelector('button[title="Mark as read" i],button[aria-label="Mark as read" i]')) continue;
      const id=row.getAttribute('data-convid');
      const text=row.getAttribute('aria-label')?.trim().slice(0,2048);
      if(id&&id.length<=512&&text) previews.push({id,text});
    }
    return {url:location.href,previews};
  }
  const list=document.querySelector(outlook?'[data-testid="message-list"],[role="listbox"]':'mws-conversations-list,mws-conversation-list');
  if(!list) return;
  const rows=list.querySelectorAll(outlook?'[data-item-id],[data-testid="message-list-item"]':'mws-conversation-list-item');
  const previews:{id:string;text:string}[]=[];
  for(const row of Array.from(rows).slice(0,40)){
    const unread=row.matches('[data-unread="true"],[data-is-unread="true"],.unread')
      ||!!row.querySelector('[data-testid="unread-indicator"],.unread-indicator');
    if(!unread) continue;
    const id=outlook?row.getAttribute('data-item-id')??row.getAttribute('data-convid')
      :row.querySelector('a[href*="/web/conversations/"]')?.getAttribute('href');
    if(!id||id.length>512) continue;
    const preview=row.querySelector<HTMLElement>(outlook?'[data-testid="message-preview"],[data-testid="message-snippet"]'
      :'mws-conversation-snippet,.conversation-snippet,[data-testid="conversation-preview"]');
    const subject=outlook?row.querySelector<HTMLElement>('[data-testid="message-subject"]'):null;
    const text=[subject?.innerText,preview?.innerText].filter(Boolean).join('\n').trim().slice(0,2048);
    if(text) previews.push({id,text});
  }
  return {url:location.href,previews};
}

export async function inboxNotice(source:Source,text:string):Promise<{verdict:Assessment['verdict'];message:string}>{
  // A preview can truncate or rewrite a URL. Check wording without treating it as an exact destination.
  // Both model requests target fixed loopback endpoints. Limit time spent on each fetch in Chrome.
  const fetcher:typeof fetch=(url,init)=>fetch(url,{...init,
    signal:AbortSignal.any([AbortSignal.timeout(25_000),...(init?.signal?[init.signal]:[])])});
  const {assessment:{verdict},usedModel}=await assessArrival(source==='outlook'?'email':'sms',text,
    {enableModel:source==='outlook',fetcher,port:AGENT007_OLLAMA_PORT});
  const message=verdict==='suspicious'
    ?'The preview contains possible scam wording. Verify independently before acting.'
    :verdict==='no_clear_indicators'
    ?'No clear scam indicators in the available preview.'
    :'There was too little evidence in this preview.';
  return {verdict,message:usedModel?'Qwen + Project-Bastion. '+message:message};
}

export function inboundWatch(){
  let queue=Promise.resolve();
  const run=(task:()=>Promise<void>)=>{
    const next=queue.then(task);
    queue=next.catch(()=>{});
    return next;
  };
  const read=async()=>((await chrome.storage.local.get(storageKey))[storageKey]??{}) as Partial<Record<Source,boolean>>;
  const sources=['outlook','sms'] as const;
  const allowed=(source:Source)=>chrome.permissions.contains({origins:inboundOrigins[source],permissions:['notifications']});
  const refresh=()=>run(async()=>{
    const enabled=await read();
    const seen=((await chrome.storage.session.get(sessionKey))[sessionKey]??{}) as Record<string,string[]>;
    const updates:Record<string,string[]>={};
    for(const source of sources){
      if(!enabled[source]||!await allowed(source)) continue;
      const tabs=await chrome.tabs.query({url:inboundOrigins[source]});
      for(const tab of tabs.slice(0,8)){
        if(tab.id===undefined) continue;
        const key=source+':'+tab.id;
        const previous=seen[key];
        if(previous) updates[key]=previous;
        if(!tab.url||tab.pendingUrl&&tab.pendingUrl!==tab.url) continue;
        const [capture]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:captureUnreadPreviews,args:[source]}).catch(()=>[]);
        if(!capture?.documentId||capture.result?.url!==tab.url) continue;
        const signatures=await Promise.all(capture.result.previews.map(async ({id,text})=>{
          const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([id,text])));
          return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
        }));
        const current=await chrome.tabs.get(tab.id).catch(()=>undefined);
        if(current?.url!==tab.url||current.pendingUrl&&current.pendingUrl!==tab.url||!await allowed(source)) continue;
        const [identity]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>location.href}).catch(()=>[]);
        if(identity?.documentId!==capture.documentId||identity.result!==tab.url) continue;
        updates[key]=[...new Set([...(previous??[]),...signatures])].slice(-200);
        if(!previous) continue;
        const emitted=new Set(previous);
        for(const [index,signature] of signatures.entries()){
          if(emitted.has(signature)) continue;
          emitted.add(signature);
          const result=await inboxNotice(source,capture.result.previews[index].text);
          if(!(await read())[source]||!await allowed(source)) continue;
          await chrome.notifications.create('agent007:'+source+':'+signature,{
            type:'basic',iconUrl:'icon.png',title:source==='outlook'?'Agent007 · Outlook email':'Agent007 · SMS',
            message:result.message,
          }).catch(()=>{});
        }
      }
    }
    await chrome.storage.session.set({[sessionKey]:updates});
  });
  async function configure(){
    const enabled=await read();
    if(sources.some(source=>enabled[source])){
      if(!await chrome.alarms.get(alarm)) await chrome.alarms.create(alarm,{periodInMinutes:.5});
    }
    else await chrome.alarms.clear(alarm);
  }
  chrome.alarms.onAlarm.addListener(event=>{if(event.name===alarm) void refresh().catch(()=>{});});
  chrome.permissions.onRemoved.addListener(()=>void refresh().catch(()=>{}));
  void configure().catch(()=>{});
  return {status:read,toggle:async(source:unknown,enabled:boolean)=>{
    if(source!=='sms'&&source!=='outlook') throw new Error('Unknown inbox.');
    if(enabled&&!await allowed(source)) throw new Error('Inbox and notification access is required.');
    await run(async()=>{
      const saved=await read();
      await chrome.storage.local.set({[storageKey]:{...saved,[source]:enabled}});
      await configure();
    });
    await refresh();
  }};
}
