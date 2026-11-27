import {byId} from '../ui/render';

type Scenario='ordinary'|'suspicious'|'ordinary-email'|'suspicious-email';
type Reply={text:string;heading:string;verdict:string;reason?:string};
const demo=(window as unknown as {agent007Demo:{deliver:(scenario:Scenario)=>Promise<Reply>}}).agent007Demo;
const buttons=(['ordinary','suspicious','ordinary-email','suspicious-email'] as const)
  .map(scenario=>({scenario,button:byId<HTMLButtonElement>(scenario)}));
for(const {scenario,button} of buttons) button.addEventListener('click',async()=>{
  for(const item of buttons) item.button.disabled=true;
  const assessment=byId('assessment');
  assessment.hidden=false;
  delete assessment.dataset.verdict;
  assessment.textContent='Checking incoming message…';
  try {
    const reply=await demo.deliver(scenario);
    byId('message').textContent=reply.text;
    assessment.dataset.verdict=reply.verdict;
    assessment.textContent=[reply.heading,reply.reason].filter(Boolean).join(' · ');
  } catch {assessment.textContent='The demo message could not be checked. Try again.';}
  finally {for(const item of buttons) item.button.disabled=false;}
});
