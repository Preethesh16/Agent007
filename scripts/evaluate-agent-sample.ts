import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {askAgent} from '../src/core/agent';
import type {ScanRequest} from '../src/core/scan';

type Row={id:string;label:'fraud'|'legitimate';request:ScanRequest};
const path=process.argv[2];
const perClass=Number(process.argv[3]??8);
if(!path||!Number.isInteger(perClass)||perClass<1||perClass>100)
  throw new Error('Usage: tsx scripts/evaluate-agent-sample.ts holdout.jsonl [samples-per-class]');
const rows=(await readFile(path,'utf8')).trim().split('\n').map(line=>JSON.parse(line) as Row);
const rank=(row:Row)=>createHash('sha256').update('agent007-qwen-audit-1:'+row.id).digest('hex');
const sample=['fraud','legitimate'].flatMap(label=>rows.filter(row=>row.label===label)
  .sort((a,b)=>rank(a).localeCompare(rank(b))).slice(0,perClass));
const output={source:path,samplePerClass:perClass,model:'qwen3:4b-instruct',
  lookup:'unavailable (offline)',results:{fraud:{suspicious:0,noClear:0,unable:0,verified:0},
    legitimate:{suspicious:0,noClear:0,unable:0,verified:0}},
  kind:{sms:0,email:0,url:0,website:0,message:0},decisionSource:{qwen:0,unavailable:0,verified_rule:0},
  elapsedMs:[] as number[]};
for(const row of sample){
  const start=performance.now();
  // Pass the text as an untyped paste. Labels and source metadata never reach Qwen.
  const result=await askAgent({kind:'message',text:row.request.text??row.request.url??''},
    ()=>({state:'unavailable',match:false}));
  output.elapsedMs.push(Math.round(performance.now()-start));
  const group=output.results[row.label];
  const key=result.verdict==='suspicious'?'suspicious':result.verdict==='verified_threat'?'verified'
    :result.verdict==='no_clear_indicators'?'noClear':'unable';
  group[key]++;
  output.kind[result.kind]++;
  output.decisionSource[result.decisionSource]++;
}
console.log(JSON.stringify(output,null,2));
