export async function matchesPage(tabId:number,url:string,documentId:string){
  try {
    // Ask the active top-level document. A back-forward cache entry may have the same URL.
    const [current]=await chrome.scripting.executeScript({target:{tabId},func:()=>location.href});
    const tab=await chrome.tabs.get(tabId);
    return current?.documentId===documentId&&current.result===url&&tab.url===url
      &&tab.status!=='loading'&&(!tab.pendingUrl||tab.pendingUrl===url);
  } catch {return false;}
}
