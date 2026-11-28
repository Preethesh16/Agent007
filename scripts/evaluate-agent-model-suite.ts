import {readFileSync,writeFileSync} from 'node:fs';
import {askAgent} from '../src/core/agent';

type Row={id:string;kind:'sms'|'email'|'url'|'website';fraud:boolean;text:string;url:string;html:string;source:string};
const rows=readFileSync('work/datasets/selected-model-suite.jsonl','utf8').trim().split('\n')
  .map(line=>JSON.parse(line) as Row);
const only=process.argv.find(arg=>arg.startsWith('--kinds='))?.slice('--kinds='.length).split(',');
const ids=process.argv.find(arg=>arg.startsWith('--ids='))?.slice('--ids='.length).split(',');
const selectionPath=process.argv.find(arg=>arg.startsWith('--selection='))?.slice('--selection='.length);
const selected:Row[]=[];
if(selectionPath) {
  const manifest=JSON.parse(readFileSync(selectionPath,'utf8')) as Record<string,unknown>;
  const byId=new Map(rows.map(row=>[row.id,row]));
  for(const kind of ['sms','email','url','website'] as const) {
    if(only&&!only.includes(kind)) continue;
    const labels=manifest[kind] as {benign:string[];suspicious:string[]};
    for(const [fraud,name] of [[false,'benign'],[true,'suspicious']] as const) {
      if(labels[name].length!==5) throw new Error(`${kind}/${name} must contain five IDs.`);
      for(const id of labels[name]) {
        const row=byId.get(id);
        if(!row||row.kind!==kind||row.fraud!==fraud||selected.some(item=>item.id===id))
          throw new Error(`Invalid or repeated selection ID: ${id}`);
        selected.push(row);
      }
    }
  }
}
else if(ids) selected.push(...rows.filter(item=>ids.includes(item.id)&&(!only||only.includes(item.kind))));
else for(const kind of ['sms','email','url','website'] as const)
  if(!only||only.includes(kind))
  for(const fraud of [false,true]) {
    const row=rows.find(item=>item.kind===kind&&item.fraud===fraud);
    if(row) selected.push(row);
  }
const output=[];
for(const row of selected) {
  const paste=row.kind==='website'?`Check this website: ${row.url}`:row.text||row.url;
  const started=performance.now();
  const tracedFetch:typeof fetch=async(url,init)=>{
    const response=await fetch(url,init);
    if(process.env.AGENT007_DEBUG_EVAL==='1'&&String(url).endsWith('/api/chat')) {
      const sent=JSON.parse(String(init?.body));
      const received=await response.clone().json();
      console.error(JSON.stringify({id:row.id,stage:sent.format?.properties?.tool?'route':
        sent.format?.properties?.language?'language':'verdict',reply:received.message?.content}));
    }
    return response;
  };
  const result=await askAgent({kind:'message',text:paste},
    ()=>({state:'unavailable',match:false}),
    tracedFetch,11434,async()=>({url:row.url,html:row.html}));
  const item={id:row.id,sourceKind:row.kind,fraud:row.fraud,selectedKind:result.kind,
    verdict:result.verdict,tool:result.tool,decisionSource:result.decisionSource,
    elapsedMs:Math.round(performance.now()-started),
    specialistCoverage:result.coverage.specialist,
    score:result.evidence.find(e=>e.code==='specialist_model_score')?.detail};
  output.push(item);
  console.log(JSON.stringify(item));
}
const suffix=(selectionPath?'-final':only?'-'+only.join('-'):'')+(ids?'-ids':'');
writeFileSync(`work/datasets/selected-agent-results${suffix}.json`,JSON.stringify(output,null,2));
