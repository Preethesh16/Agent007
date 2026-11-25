import { byId } from '../ui/render';

let latestCheck=0;
async function check() {
  const generation=++latestCheck;
  const result=await chrome.runtime.sendMessage({type:'interception'}).catch(()=>undefined) as
    {verified:true}|{verified:false;url:string}|undefined;
  if(generation!==latestCheck) return;
  const retry=byId<HTMLAnchorElement>('retry');
  retry.hidden=true;
  retry.removeAttribute('href');
  delete byId('result').dataset.verdict;
  if(!result){
    byId('headline').textContent='Agent007 could not verify this block';
    byId('details').textContent='Open the intended service independently using a known address or official app.';
  } else if(result.verified){
    byId('result').dataset.verdict='verified_threat';
    byId('headline').textContent='Agent007 blocked navigation';
    byId('details').textContent='An active verified threat rule matches this URL. Open the intended service independently.';
  } else {
    byId('headline').textContent='No active Agent007 block';
    byId('details').textContent='This Agent007 block has ended. You can also reach the intended service using a known address.';
    retry.href=result.url;
    retry.hidden=false;
  }
}
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='local'&&(changes.enabled||changes.signedPolicy)) void check();
});
void check();
