// Runs in the extension's isolated world in the top-level document.
export async function watchPageForms(expectedUrl:string) {
  const scope=globalThis as typeof globalThis&{
    agent007PageWatch?:{setDeadline:(deadline?:number)=>void};
    agent007PageWarning?:{verdict:string;remove:()=>void};
  };
  if(scope.agent007PageWatch||location.href!==expectedUrl||!document.documentElement) return;
  const {enabled}=await chrome.storage.local.get('enabled');
  if(!enabled||scope.agent007PageWatch||location.href!==expectedUrl) return;

  const relevant='form,input[type="password" i],input[autocomplete],button[formaction],input[formaction],button[formmethod],input[formmethod]';
  const containsForm=(node:Node)=>node instanceof Element&&(node.matches(relevant)||!!node.querySelector(relevant));
  let timer:number|undefined;
  let expiryTimer:number|undefined;
  const recheck=()=>{void chrome.runtime.sendMessage({type:'page-form-change'}).catch(()=>{});};
  const schedule=()=>{
    if(timer!==undefined) return;
    timer=window.setTimeout(()=>{
      timer=undefined;
      recheck();
    },400);
  };
  const observer=new MutationObserver(records=>{
    if(records.some(record=>record.type==='attributes'
      ? containsForm(record.target)||['type','autocomplete','formaction','formmethod'].includes(record.attributeName??'')
      : [...record.addedNodes,...record.removedNodes].some(containsForm))) schedule();
  });
  function settings(changes:Record<string,chrome.storage.StorageChange>,area:string){
    if(area!=='local') return;
    if(changes.enabled?.newValue===false) stop();
    else if(changes.signedPolicy) schedule();
  }
  function stop(){
    observer.disconnect();
    window.clearTimeout(timer);
    window.clearTimeout(expiryTimer);
    window.removeEventListener('pagehide',stop);
    chrome.storage.onChanged.removeListener(settings);
    delete scope.agent007PageWatch;
  }
  function setDeadline(deadline?:number){
    window.clearTimeout(expiryTimer);
    if(deadline===undefined) return;
    const remaining=deadline-Date.now();
    expiryTimer=window.setTimeout(()=>{
      if(deadline>Date.now()) {setDeadline(deadline);return;}
      if(scope.agent007PageWarning?.verdict==='verified_threat') scope.agent007PageWarning.remove();
      recheck();
    },Math.min(Math.max(0,remaining),2_147_483_647));
  }
  scope.agent007PageWatch={setDeadline};
  observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,
    attributeFilter:['action','formaction','method','formmethod','form','type','autocomplete','disabled','hidden','class','style']});
  window.addEventListener('pagehide',stop,{once:true});
  chrome.storage.onChanged.addListener(settings);
  schedule();
}
