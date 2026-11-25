// Runs in the extension's isolated world in the top-level document.
export async function watchPageForms(expectedUrl:string) {
  const scope=globalThis as typeof globalThis&{agent007PageWatch?:()=>void};
  if(scope.agent007PageWatch||location.href!==expectedUrl||!document.documentElement) return;
  const {enabled}=await chrome.storage.local.get('enabled');
  if(!enabled||scope.agent007PageWatch||location.href!==expectedUrl) return;

  const relevant='form,input[type="password" i],input[autocomplete],button[formaction],input[formaction]';
  const containsForm=(node:Node)=>node instanceof Element&&(node.matches(relevant)||!!node.querySelector(relevant));
  let timer:number|undefined;
  const schedule=()=>{
    if(timer!==undefined) return;
    timer=window.setTimeout(()=>{
      timer=undefined;
      void chrome.runtime.sendMessage({type:'page-form-change'}).catch(()=>{});
    },400);
  };
  const observer=new MutationObserver(records=>{
    if(records.some(record=>record.type==='attributes'
      ? containsForm(record.target)||['type','autocomplete','formaction'].includes(record.attributeName??'')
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
    window.removeEventListener('pagehide',stop);
    chrome.storage.onChanged.removeListener(settings);
    delete scope.agent007PageWatch;
  }
  scope.agent007PageWatch=stop;
  observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,
    attributeFilter:['action','formaction','form','type','autocomplete','disabled','hidden','class','style']});
  window.addEventListener('pagehide',stop,{once:true});
  chrome.storage.onChanged.addListener(settings);
  schedule();
}
