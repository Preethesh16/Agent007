import {askAgent} from './agent';
import {assess,type Lookup} from './scan';

export async function assessArrival(kind:'email'|'sms',text:string,options:{
  enableModel:boolean;lookup?:Lookup;fetcher?:typeof fetch;port?:number;
}){
  const input={kind,text:text.slice(0,2048),urlText:''};
  const local=await assess(input,options.lookup);
  if(!options.enableModel||local.verdict==='verified_threat') return {assessment:local,usedModel:false};
  const agent=await askAgent(input,options.lookup??(()=>({state:'unavailable',match:false})),
    options.fetcher,options.port,undefined,kind==='email'?{tool:'verify_email'}:{tool:'verify_sms',localSms:local});
  return agent.decisionSource==='qwen'&&agent.verdict!=='unable_to_assess'
    ?{assessment:agent,usedModel:true}:{assessment:local,usedModel:false};
}
