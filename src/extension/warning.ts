// Injected in the extension's isolated world. This surface only displays advice.
export async function showPageWarning(expectedUrl: string, verdict:'suspicious'|'verified_threat'|null=null,
  showNew=true, deadline:number|null=null) {
  const id='agent007-page-warning';
  const scope=globalThis as typeof globalThis&{
    agent007PageWarning?:{verdict:string;url:string;remove:()=>void};
    agent007PageWatch?:{setDeadline:(deadline?:number)=>void};
  };
  if(location.href!==expectedUrl) return;
  scope.agent007PageWatch?.setDeadline(deadline??undefined);
  if(verdict==='verified_threat'&&deadline!==null&&deadline<=Date.now()) verdict=null;
  const previous=scope.agent007PageWarning;
  if(verdict&&previous?.verdict===verdict&&previous.url===expectedUrl&&document.getElementById(id)) return;
  previous?.remove();
  if(!verdict||!showNew||document.getElementById(id)) return;

  const host=document.createElement('div');
  host.id=id;
  host.style.cssText='all:initial;position:fixed;inset:auto 12px 12px auto;z-index:2147483647;max-width:calc(100vw - 24px)';
  const root=host.attachShadow({mode:'open'});
  const card=document.createElement('aside');
  card.setAttribute('role','alert');
  card.style.cssText='box-sizing:border-box;max-width:390px;padding:14px;background:#fff6df;color:#172f41;border:2px solid #714b05;border-radius:10px;font:15px/1.45 system-ui,sans-serif;box-shadow:0 3px 12px #0004';
  const title=document.createElement('strong');
  title.textContent=verdict==='verified_threat'?'Agent007: verified threat':'Agent007: suspicious sign-in or payment page';
  const advice=document.createElement('p');
  advice.textContent='Before entering sensitive information, verify the service through its official app or a known address. Open Agent007 in the toolbar to review the findings.';
  advice.style.cssText='margin:6px 0 10px';
  const dismiss=document.createElement('button');
  dismiss.type='button';
  dismiss.textContent='Dismiss warning';
  dismiss.style.cssText='font:inherit;color:#fff;background:#173f53;border:0;border-radius:5px;padding:5px 9px;cursor:pointer';
  card.append(title,advice,dismiss);
  root.append(card);

  let cancelled=false;
  function remove() {
    cancelled=true;
    host.remove();
    if(scope.agent007PageWarning?.remove===remove) delete scope.agent007PageWarning;
    chrome.storage.onChanged.removeListener(onChange);
  }
  function onChange(changes: {[key:string]:chrome.storage.StorageChange}, area: string) {
    if(area!=='local') return;
    if(changes.enabled&&changes.enabled.newValue!==true
      ||verdict==='suspicious'&&changes.experimentalAdvisories&&changes.experimentalAdvisories.newValue!==true) remove();
  }
  dismiss.addEventListener('click',remove,{once:true});
  chrome.storage.onChanged.addListener(onChange);
  try {
    const state=await chrome.storage.local.get(['enabled','experimentalAdvisories']);
    if(cancelled||state.enabled!==true||(verdict==='suspicious'&&state.experimentalAdvisories!==true)
      ||verdict==='verified_threat'&&deadline!==null&&deadline<=Date.now()
      ||location.href!==expectedUrl||document.getElementById(id)) {
      remove();
      return;
    }
    document.documentElement.append(host);
    scope.agent007PageWarning={url:expectedUrl,verdict,remove};
    return true;
  } catch {
    remove();
  }
}
