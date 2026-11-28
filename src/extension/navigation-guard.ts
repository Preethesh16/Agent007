import { MAX_URL, parseTarget, type Assessment } from '../core/scan';

const page=chrome.runtime.getURL('review.html');
const prefix='navigationReview:';
type Review={tabId:number;url:string;expiresAt:number};
export function navigationGuard(scan:(url:string)=>Promise<Assessment>){
  let queue=Promise.resolve();
  const serial=<T>(work:()=>Promise<T>)=>{
    const next=queue.then(work);
    queue=next.then(()=>{},()=>{});
    return next;
  };
  const classify=async(url:string)=>{
    const result=await scan(url);
    return {domain:result.domain,verdict:result.verdict};
  };
  const open=async(url:string,disposition:string,current:chrome.tabs.Tab|undefined,
    stillCurrent:()=>Promise<boolean>,onlyRisk=false)=>{
    const check=await classify(url);
    if(!await stillCurrent()) return;
    if(check.verdict==='no_clear_indicators'||onlyRisk&&check.verdict==='unable_to_assess'){
      if(disposition==='currentTab'&&current?.id!==undefined) await chrome.tabs.update(current.id,{url});
      else await chrome.tabs.create({url,windowId:current?.windowId,active:disposition!=='newBackgroundTab'});
      return;
    }
    const tab=disposition==='currentTab'&&current?.id!==undefined?current:
      await chrome.tabs.create({windowId:current?.windowId,active:disposition!=='newBackgroundTab'});
    if(tab.id===undefined) return;
    const existing=await chrome.storage.session.get(null);
    const expired=Object.entries(existing).filter(([key,record])=>key.startsWith(prefix)
      &&((record as Review).expiresAt<=Date.now()||(record as Review).tabId===tab.id)).map(([key])=>key);
    if(expired.length) await chrome.storage.session.remove(expired);
    const token=crypto.randomUUID();
    await chrome.storage.session.set({[prefix+token]:{tabId:tab.id,url,expiresAt:Date.now()+60_000} satisfies Review});
    await chrome.tabs.update(tab.id,{url:page+'#'+token});
  };
  chrome.omnibox.setDefaultSuggestion({description:'Check an HTTP or HTTPS address before opening it'});
  chrome.omnibox.onInputEntered.addListener((input,disposition)=>void serial(async()=>{
    const value=input.trim();
    if(!value||value.length>MAX_URL||/\s/u.test(value)) return;
    const url=new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value)?value:'https://'+value).href;
    if(!parseTarget(url)) return;
    const [current]=await chrome.tabs.query({active:true,currentWindow:true});
    await open(url,disposition,current,async()=>{
      if(disposition!=='currentTab'||current?.id===undefined) return true;
      const latest=await chrome.tabs.get(current.id).catch(()=>undefined);
      return !!latest?.active&&latest.url===current.url&&latest.pendingUrl===current.pendingUrl;
    });
  }).catch(()=>{}));
  chrome.tabs.onRemoved.addListener(id=>void serial(async()=>{
    const stored=await chrome.storage.session.get(null);
    const keys=Object.entries(stored).filter(([key,item])=>key.startsWith(prefix)&&(item as Review).tabId===id).map(([key])=>key);
    if(keys.length) await chrome.storage.session.remove(keys);
  }).catch(()=>{}));
  const review=(type:unknown,sender:chrome.runtime.MessageSender)=>{
    if((type!=='navigation-review'&&type!=='navigation-confirm')||sender.frameId!==0
      ||sender.tab?.id===undefined||!sender.url?.startsWith(page+'#')) return;
    const key=prefix+sender.url.slice(page.length+1);
    return serial(async()=>{
      const receipt=(await chrome.storage.session.get(key))[key] as Review|undefined;
      if(!receipt||receipt.tabId!==sender.tab?.id||receipt.expiresAt<=Date.now()) return;
      const {domain,verdict}=await classify(receipt.url);
      if(type==='navigation-review'||verdict==='verified_threat') return {domain,verdict};
      if(receipt.expiresAt<=Date.now()) return;
      await chrome.storage.session.remove(key);
      // Only the requesting review document can use this reply. A replaced tab cannot navigate with it.
      return {openUrl:receipt.url};
    });
  };
  const guard=(message:{url?:unknown;source?:unknown;disposition?:unknown},sender:chrome.runtime.MessageSender)=>
    serial(async()=>{
      const {tab,frameId,documentId}=sender;
      const url=message.source;
      if(tab?.id===undefined||frameId!==0||!documentId||typeof url!=='string'||!parseTarget(url)
        ||!sender.url||new URL(sender.url).origin!==new URL(url).origin
        ||typeof message.url!=='string'||message.url.length>MAX_URL
        ||typeof message.disposition!=='string'||!['currentTab','newForegroundTab','newBackgroundTab'].includes(message.disposition)) return;
      const destination=new URL(message.url);
      if(!parseTarget(destination.href)||destination.origin===new URL(url).origin) return;
      const redirect=destination.hostname==='www.google.com'&&destination.pathname==='/url'
        ?destination.searchParams.get('q')??destination.searchParams.get('url'):null;
      const target=redirect&&parseTarget(redirect)?new URL(redirect).href:destination.href;
      await open(target,message.disposition,tab,async()=>{
        const current=await chrome.tabs.get(tab.id!);
        if(current.url!==url||current.pendingUrl&&current.pendingUrl!==url) return false;
        const [identity]=await chrome.scripting.executeScript({target:{tabId:tab.id!,documentIds:[documentId]},func:()=>location.href});
        return identity?.result===url;
      },true);
    });
  return {review,guard};
}
