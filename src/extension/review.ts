import { byId } from '../ui/render';

type Reply={domain?:string;verdict?:string;openUrl?:string};
const button=byId<HTMLButtonElement>('continue');
const request=(type:string)=>chrome.runtime.sendMessage({type}).catch(()=>undefined) as Promise<Reply|undefined>;
function render(reply:Reply|undefined){
  if(reply?.openUrl){location.replace(reply.openUrl);return;}
  button.hidden=!reply?.verdict||reply.verdict==='verified_threat';
  button.disabled=false;
  byId('headline').textContent=reply?.verdict==='verified_threat'?'Agent007 blocked navigation'
    :reply?.verdict==='suspicious'?'Suspicious destination'
    :reply?.verdict?'Review this destination':'This navigation check expired';
  byId('details').textContent=reply?.domain?'Destination domain: '+reply.domain+'. Open the intended service independently or use a known address.'
    :'Enter the address again with the Agent007 address-bar command to check it.';
}
button.addEventListener('click',async()=>{
  button.disabled=true;
  render(await request('navigation-confirm'));
});
void request('navigation-review').then(render);
