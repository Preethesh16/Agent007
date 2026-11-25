import { readFile, writeFile } from 'node:fs/promises';
import { smsTerms } from '../src/core/sms-model';

const rows=(await readFile('research/sms-training.jsonl','utf8')).trim().split('\n')
  .map(line=>JSON.parse(line) as {label:0|1;text:string})
  .map(row=>({label:row.label,terms:smsTerms(row.text)}));
const counts=new Map<string,number>();
for(const row of rows) for(const term of row.terms) counts.set(term,(counts.get(term)??0)+1);
const vocabulary=[...counts].filter(([, count])=>count>=2).map(([term,count])=>[term,Math.log((1+rows.length)/(1+count))+1] as const);
const data=rows.map(row=>({label:row.label,features:vocabulary.map(([term,idf])=>row.terms.has(term)?idf:0)}));
const weights=vocabulary.map(()=>0);
let bias=0;
for(let iteration=0;iteration<250;iteration++){
  const gradient=weights.map(()=>0);
  let intercept=0;
  for(const row of data){
    const logit=row.features.reduce((sum,value,i)=>sum+value*weights[i],bias);
    const error=1/(1+Math.exp(-logit))-row.label;
    intercept+=error;
    row.features.forEach((value,i)=>gradient[i]+=error*value);
  }
  bias-=.16*intercept/data.length;
  weights.forEach((weight,i)=>weights[i]-=.16*(gradient[i]/data.length+.10*weight));
}
const output=Object.fromEntries(vocabulary.map(([term,idf],i)=>[term,Number((weights[i]*idf).toFixed(5))]));
await writeFile('src/core/sms-model.json',JSON.stringify({bias:Number(bias.toFixed(5)),threshold:.7,weights:output},null,2)+'\n');
