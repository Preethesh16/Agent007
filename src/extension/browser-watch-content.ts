const active=globalThis as typeof globalThis&{agent007BrowserWatch?:boolean};
if(!active.agent007BrowserWatch){
  active.agent007BrowserWatch=true;
  let protect=false;
  let gmail=false;
  let previous:Element|undefined;
  let lastUrl='';
  let lastLength=0;
  const flags=()=>void chrome.storage.local.get(['enabled','gmailOpenWatch']).then(value=>{
    protect=value.enabled===true;
    gmail=value.gmailOpenWatch===true&&location.hostname==='mail.google.com';
    if(!gmail) previous=undefined;
  }).catch(()=>{});
  flags();
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&(changes.enabled||changes.gmailOpenWatch)) flags();
  });
  if(location.hostname==='mail.google.com') setInterval(()=>{
    if(!gmail||document.hidden) return;
    const bodies=Array.from(document.querySelectorAll<HTMLElement>('.adn .a3s.aiL'));
    const current=bodies.reverse().find(body=>body.getClientRects().length>0&&body.checkVisibility());
    if(!current){previous=undefined;return;}
    const size=current.innerText.length;
    if(current===previous&&location.href===lastUrl&&size===lastLength) return;
    previous=current;lastUrl=location.href;lastLength=size;
    void chrome.runtime.sendMessage({type:'gmail-opened',url:location.href}).then(reply=>{
      if(reply===false&&previous===current) previous=undefined;
    }).catch(()=>{});
  },1200);
  const guard=(event:MouseEvent)=>{
    if(!protect||!event.isTrusted||event.defaultPrevented||event.altKey
      ||(event.type==='auxclick'?event.button!==1:event.button!==0)) return;
    const link=event.composedPath().find(node=>node instanceof HTMLAnchorElement&&node.hasAttribute('href')) as HTMLAnchorElement|undefined;
    if(!link||link.hasAttribute('download')) return;
    let url:URL;
    try {url=new URL(link.href);} catch {return;}
    if(!['http:','https:'].includes(url.protocol)||url.origin===location.origin) return;
    const target=link.target||document.querySelector<HTMLBaseElement>('base[target]')?.target||'';
    if(target&&!['_blank','_self','_parent','_top'].includes(target.toLowerCase())) return;
    const newTab=target.toLowerCase()==='_blank'||event.button===1||event.ctrlKey||event.metaKey||event.shiftKey;
    event.preventDefault();
    event.stopImmediatePropagation();
    void chrome.runtime.sendMessage({type:'guard-link',url:url.href,source:location.href,
      disposition:newTab?(event.shiftKey?'newForegroundTab':event.ctrlKey||event.metaKey||event.button===1?'newBackgroundTab':'newForegroundTab'):'currentTab'})
      .catch(()=>{});
  };
  window.addEventListener('click',guard,true);
  window.addEventListener('auxclick',guard,true);
}
