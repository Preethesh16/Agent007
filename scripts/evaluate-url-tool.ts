import {createInterface} from 'node:readline';
import {runVerificationTool} from '../src/core/tools';

type Row={url:string;fraud:boolean};
const counts={phish:{cases:0,valid:0,withFinding:0,lookalike:0},
  benign:{cases:0,valid:0,withFinding:0,lookalike:0}};
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  if(!line) continue;
  const row=JSON.parse(line) as Row;
  const group=row.fraud?counts.phish:counts.benign;
  group.cases++;
  try {
    const result=await runVerificationTool('verify_url',{kind:'url',url:row.url},
      ()=>({state:'unavailable',match:false}));
    if(result.coverage.destinations==='observed') group.valid++;
    if(result.evidence.some(item=>item.code!=='observed_text')) group.withFinding++;
    if(result.evidence.some(item=>item.code==='brand_domain_lookalike')) group.lookalike++;
  } catch {/* Keep the invalid source URL in the denominator. */}
}
console.log(JSON.stringify({...counts,note:'URL tool evidence only; no reputation, live URL fetch or Qwen verdict.'},null,2));
