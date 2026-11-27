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
  chrome.omnibox.setDefaultSuggestion({description:'Check an HTTP or HTTPS address before opening it'});
  chrome.omnibox.onInputEntered.addListener((input,disposition)=>void serial(async()=>{
    const value=input.trim();
    if(!value||value.length>MAX_URL||/\s/u.test(value)) return;
    const url=new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value)?value:'https://'+value).href;
    if(!parseTarget(url)) return;
    const [current]=await chrome.tabs.query({active:true,currentWindow:true});
    const check=await classify(url);
    if(disposition==='currentTab'&&current?.id!==undefined){
      const latest=await chrome.tabs.get(current.id).catch(()=>undefined);
      if(!latest?.active||latest.url!==current.url||latest.pendingUrl!==current.pendingUrl) return;
    }
    if(check.verdict==='no_clear_indicators'){
      if(disposition==='currentTab'&&current?.id!==undefined) await chrome.tabs.update(current.id,{url});
      else await chrome.tabs.create({url,active:disposition!=='newBackgroundTab'});
      return;
    }
    const tab=disposition==='currentTab'&&current?.id!==undefined?current:await chrome.tabs.create({active:disposition!=='newBackgroundTab'});
    if(tab.id===undefined) return;
    const existing=await chrome.storage.session.get(null);
    const expired=Object.entries(existing).filter(([key,record])=>key.startsWith(prefix)
      &&((record as Review).expiresAt<=Date.now()||(record as Review).tabId===tab.id)).map(([key])=>key);
    if(expired.length) await chrome.storage.session.remove(expired);
    const token=crypto.randomUUID();
    await chrome.storage.session.set({[prefix+token]:{tabId:tab.id,url,expiresAt:Date.now()+60_000} satisfies Review});
    await chrome.tabs.update(tab.id,{url:page+'#'+token});
  }).catch(()=>{}));
  chrome.tabs.onRemoved.addListener(id=>void serial(async()=>{
    const stored=await chrome.storage.session.get(null);
    const keys=Object.entries(stored).filter(([key,item])=>key.startsWith(prefix)&&(item as Review).tabId===id).map(([key])=>key);
    if(keys.length) await chrome.storage.session.remove(keys);
  }).catch(()=>{}));
  return (type:unknown,sender:chrome.runtime.MessageSender)=>{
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
}
