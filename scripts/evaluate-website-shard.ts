import {readFile} from 'node:fs/promises';
import {projectWebsite} from '../src/core/website';
import {runVerificationTool} from '../src/core/tools';

type Row={url:string;label:'benign'|'phish';html:string};
const path=process.argv[2];
if(!path) throw new Error('Usage: tsx scripts/evaluate-website-shard.ts phreshphish.jsonl');
const rows=(await readFile(path,'utf8')).trim().split('\n').map(line=>JSON.parse(line) as Row);
const summary={cases:rows.length,phish:0,benign:0,
  observedPage:0,sensitiveForm:{phish:0,benign:0},
  structuralFinding:{phish:0,benign:0},urlFinding:{phish:0,benign:0}};
const structural=new Set(['form_destination','form_downgrade','link_label_mismatch']);
const url=new Set(['brand_domain_lookalike','brand_mismatch','url_sensitive_route']);
for(const row of rows){
  if(!['phish','benign'].includes(row.label)) throw new Error('Unknown website label.');
  summary[row.label]++;
  const request=projectWebsite(row.url,row.html.slice(0,262_144));
  const result=await runVerificationTool('verify_website',request,
    ()=>({state:'unavailable',match:false}));
  if(result.coverage.page==='observed') summary.observedPage++;
  if(result.evidence.some(item=>item.code==='sensitive_form')) summary.sensitiveForm[row.label]++;
  if(result.evidence.some(item=>structural.has(item.code))) summary.structuralFinding[row.label]++;
  if(result.evidence.some(item=>url.has(item.code))) summary.urlFinding[row.label]++;
}
console.log(JSON.stringify({...summary,note:'Static HTML tool evidence only; no live fetch, reputation or Qwen verdict.'},null,2));
