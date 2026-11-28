import {createInterface} from 'node:readline';
import {runVerificationTool} from '../src/core/tools';
import type {ScanRequest} from '../src/core/scan';

type Row={label:'fraud'|'legitimate';request:ScanRequest};
const counts={phish:{cases:0,content:0,withFinding:0,credential:0,payment:0},
  legitimate:{cases:0,content:0,withFinding:0,credential:0,payment:0}};
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  if(!line) continue;
  const row=JSON.parse(line) as Row;
  const group=row.label==='fraud'?counts.phish:counts.legitimate;
  group.cases++;
  const result=await runVerificationTool('verify_email',
    {kind:'message',text:row.request.text},()=>({state:'unavailable',match:false}));
  if(result.coverage.content==='observed') group.content++;
  if(result.evidence.some(item=>item.code!=='observed_text')) group.withFinding++;
  if(result.evidence.some(item=>item.code==='account_request')) group.credential++;
  if(result.evidence.some(item=>item.code==='payment_request')) group.payment++;
}
console.log(JSON.stringify({...counts,note:'Pasted subject/body tool evidence only; no original sender headers, live reputation or Qwen verdict.'},null,2));
