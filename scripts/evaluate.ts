import { readFile } from 'node:fs/promises';
import { assess,isScanRequest,type Assessment,type ScanRequest } from '../src/core/scan';
import { explainLocally } from '../src/core/model';
import { highlightedEvidence } from '../src/core/highlights';
type InputRow={id:string;campaign:string;language:string;phase:'development'|'holdout';label:'legitimate'|'fraud';
  knownUrls?:string[]; destinationRedacted?:boolean; explanationReasons?:string[][]; request:ScanRequest};
type Outcome={row:InputRow;result:Assessment;rules:Assessment;localMs:number;modelMs?:number;model?:Assessment['model']};

const args=process.argv.slice(2);
const custom=args.find(x=>!x.startsWith('--'));
const useModel=args.includes('--ollama');
const modelPort=Number(process.env.AGENT007_OLLAMA_PORT??11434);
if(useModel&&(!Number.isInteger(modelPort)||modelPort<1||modelPort>65_535)){
  throw new Error('AGENT007_OLLAMA_PORT must be a valid local TCP port.');
}
const candidatePath=args.find(x=>x.startsWith('--sms-candidate='))?.slice('--sms-candidate='.length);
const input=await readFile(custom??'research/evaluation-fixtures.jsonl','utf8');
const rows=input.trim().split('\n').map(line=>JSON.parse(line) as InputRow);
const ids=new Set<string>();
const phases=new Map<string,InputRow['phase']>();
const smsTemplates=new Map<string,InputRow['phase']>();
function validReasons(value:unknown){
  return Array.isArray(value)&&value.length>=1&&value.length<=2&&value.every(group=>
    Array.isArray(group)&&group.length>=1&&group.length<=8&&new Set(group).size===group.length
    &&group.every(code=>typeof code==='string'&&/^[a-z][a-z0-9_]{1,63}$/.test(code)));
}
for(const row of rows){
  if(!row.id||ids.has(row.id)||!row.campaign||!row.language||!['development','holdout'].includes(row.phase)
    ||!['legitimate','fraud'].includes(row.label)||!isScanRequest(row.request)
    ||row.explanationReasons!==undefined&&!validReasons(row.explanationReasons)
    ||row.destinationRedacted!==undefined&&(typeof row.destinationRedacted!=='boolean'||row.request.kind!=='sms')
    ||row.knownUrls!==undefined&&(!Array.isArray(row.knownUrls)||row.knownUrls.some(u=>typeof u!=='string'))){
    throw new Error('Invalid or duplicate evaluation row.');
  }
  ids.add(row.id);
  if(phases.has(row.campaign)&&phases.get(row.campaign)!==row.phase) throw new Error('Campaign overlaps phases.');
  phases.set(row.campaign,row.phase);
  if(row.request.kind==='sms'&&row.request.text?.trim()){
    const template=row.request.text.normalize('NFKC').toLowerCase()
      .replace(/(?:https?:\/\/|\bwww\.)[^\s<>"']+/gu,' <url> ')
      .replace(/\p{Nd}+/gu,' <digits> ')
      .replace(/\s+/gu,' ').trim();
    const previous=smsTemplates.get(template);
    if(previous&&previous!==row.phase) throw new Error('SMS template overlaps phases.');
    smsTemplates.set(template,row.phase);
  }
}
const candidate=await (async()=>{
  if(candidatePath===undefined) return;
  if(!custom||!candidatePath) throw new Error('Candidate comparison requires an external SMS audit and a prediction file.');
  const predicted:unknown=JSON.parse(await readFile(candidatePath,'utf8'));
  const permitted=new Set(rows.filter(r=>r.phase==='holdout'&&r.request.kind==='sms').map(r=>r.id));
  if(!Array.isArray(predicted)||new Set(predicted).size!==predicted.length
    ||predicted.some(id=>typeof id!=='string'||!permitted.has(id))) throw new Error('Invalid SMS candidate predictions.');
  return new Set<string>(predicted);
})();
async function score(row:InputRow):Promise<Outcome>{
  const start=performance.now();
  const result=await assess(row.request,url=>({state:'observed',match:row.knownUrls?.includes(url)??false}));
  const localMs=performance.now()-start;
  const rules=await assess(row.request,()=>({state:'unavailable',match:false}),{smsClassifier:false});
  const modelStart=performance.now();
  const attempted=row.phase==='holdout'&&useModel&&result.evidence.length>0;
  const model=attempted?await explainLocally(result,fetch,modelPort).catch(()=>undefined):undefined;
  return {row,result,rules,localMs,modelMs:attempted?performance.now()-modelStart:undefined,model};
}
function proportion(count:number,n:number,z=1.959963984540054){
  if(!n) return null;
  const p=count/n;
  const d=1+z*z/n, mid=(p+z*z/(2*n))/d, delta=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)/d;
  return {value:p,ci95:[Math.max(0,mid-delta),Math.min(1,mid+delta)]};
}
function summarize(group:Outcome[],pred:(row:Outcome)=>boolean){
  const p=group.filter(o=>o.row.label==='fraud'), n=group.filter(o=>o.row.label==='legitimate');
  const tp=p.filter(pred).length,fp=n.filter(pred).length;
  return {cases:group.length,truePositive:tp,falsePositive:fp,falseNegative:p.length-tp,trueNegative:n.length-fp,
    recall:proportion(tp,p.length),precision:proportion(tp,tp+fp),falseWarnings:proportion(fp,n.length)};
}
const warn=(r:Assessment)=>r.verdict==='verified_threat'||r.verdict==='suspicious';
const textWarn=(o:Outcome)=>o.result.evidence.some(e=>e.code==='sms_text_model');
const p95=(numbers:number[])=>{const sorted=[...numbers].sort((a,b)=>a-b);return sorted[Math.ceil(sorted.length*.95)-1]??null;};
const targets={maxLegitimateWarningRate:0.01,minUnlistedRecallLift:0.10};
function surfaceQuality(group:Outcome[],surface:ScanRequest['kind']){
  const legitimate=group.filter(o=>o.row.label==='legitimate');
  const unlisted=group.filter(o=>o.row.label==='fraud'&&!o.row.knownUrls?.length&&!o.row.destinationRedacted);
  const baselineRules={rulesOnly:(o:Outcome)=>warn(o.rules),
    reputationOnly:(o:Outcome)=>o.result.verdict==='verified_threat'};
  const baselines=Object.entries(surface==='sms'?{...baselineRules,smsTextOnly:textWarn}:baselineRules)
    .map(([name,predict])=>{
      const wins=unlisted.filter(o=>warn(o.result)&&!predict(o)).length;
      const losses=unlisted.filter(o=>!warn(o.result)&&predict(o)).length;
      const won=proportion(wins,unlisted.length,2.241402727604947);
      const lost=proportion(losses,unlisted.length,2.241402727604947);
      const falseWarningCases=legitimate.filter(predict).length;
      const falseWarningRate=proportion(falseWarningCases,legitimate.length);
      // Use two 97.5% Wilson intervals to bound the paired difference conservatively.
      return {name,recall:proportion(unlisted.filter(predict).length,unlisted.length),falseWarningCases,falseWarningRate,
        gained:wins,lost:losses,
        pairedLift:won&&lost?{value:won.value-lost.value,
          ci95:[won.ci95[0]!-lost.ci95[1]!,won.ci95[1]!-lost.ci95[0]!]}:null};
    });
  const best=baselines.filter(b=>b.recall&&b.falseWarningRate&&b.falseWarningRate.value<=targets.maxLegitimateWarningRate)
    .sort((a,b)=>b.recall!.value-a.recall!.value)[0];
  const fused=summarize(group,o=>warn(o.result));
  const withinFalseWarningTarget=fused.falseWarnings?fused.falseWarnings.value<=targets.maxLegitimateWarningRate:null;
  const meetsRecallLiftTarget=best?.pairedLift?best.gained-best.lost>=unlisted.length*targets.minUnlistedRecallLift:null;
  return {surface,legitimateCases:fused.falsePositive+fused.trueNegative,falseWarningCases:fused.falsePositive,
    falseWarningRate:fused.falseWarnings,
    unlistedFraudCases:unlisted.length,fusedUnlistedRecall:proportion(unlisted.filter(o=>warn(o.result)).length,unlisted.length),
    baselines,bestEligibleBaseline:best?.name??null,
    withinFalseWarningTarget,meetsRecallLiftTarget,
    meetsObservedTargets:withinFalseWarningTarget===null||meetsRecallLiftTarget===null
      ?null:withinFalseWarningTarget&&meetsRecallLiftTarget};
}

const development=new Map<ScanRequest['kind'],Outcome[]>();
for(const row of rows.filter(row=>row.phase==='development')){
  const outcomes=development.get(row.request.kind)??[];
  outcomes.push(await score(row));
  development.set(row.request.kind,outcomes);
}
const calibration=new Map([...development].map(([surface,group])=>[surface,surfaceQuality(group,surface)]));
const outcomes:Outcome[]=[];
for(const row of rows.filter(row=>row.phase==='holdout')) outcomes.push(await score(row));
if(!outcomes.length) throw new Error('No holdout rows to score.');
const groups=(key:(o:Outcome)=>string)=>[...new Set(outcomes.map(key))]
  .map(value=>({name:value,...summarize(outcomes.filter(o=>key(o)===value),o=>warn(o.result))}));
const surfaces=[...new Set(outcomes.map(o=>o.row.request.kind))];
const qualityBySurface=surfaces.map(surface=>{
  const holdout=surfaceQuality(outcomes.filter(o=>o.row.request.kind===surface),surface);
  const development=calibration.get(surface);
  const baseline=holdout.baselines.find(row=>row.name===development?.bestEligibleBaseline);
  const falseWarningUpper=holdout.falseWarningRate?.ci95[1];
  const recallLiftLower=baseline?.pairedLift?.ci95[0];
  return {...holdout,frozenComparison:{
    baseline:development?.bestEligibleBaseline??null,
    developmentLegitimateCases:development?.legitimateCases??0,
    developmentUnlistedFraudCases:development?.unlistedFraudCases??0,
    holdoutBaselineWarningRate:baseline?.falseWarningRate??null,
    holdoutPairedRecallLift:baseline?.pairedLift??null,
    intervalsSupportTargets:falseWarningUpper!==undefined&&recallLiftLower!==undefined&&baseline?.falseWarningRate
      ?falseWarningUpper<=targets.maxLegitimateWarningRate&&recallLiftLower>=targets.minUnlistedRecallLift
        &&baseline.falseWarningRate.value<=targets.maxLegitimateWarningRate
      :null,
  }};
});
const reasoning=(group:Outcome[])=>{
  const attempts=group.filter(o=>o.modelMs!==undefined);
  const annotated=group.filter(o=>o.row.explanationReasons);
  const comparisons=annotated.map(o=>{
    const required=o.row.explanationReasons!;
    const meets=(assessment:Assessment)=>{
      const {reasons}=highlightedEvidence(assessment);
      return required.every(alternatives=>reasons.some(evidence=>alternatives.includes(evidence.code)));
    };
    return {evidenceAvailable:required.every(alternatives=>o.result.evidence.some(item=>alternatives.includes(item.code))),
      baseline:meets(o.result), displayed:meets({...o.result,model:o.model}), model:!!o.model};
  });
  return {cases:group.length,attempted:attempts.length,validExplanations:attempts.filter(o=>o.model).length,
    p95Ms:p95(attempts.map(o=>o.modelMs!)),p95ValidMs:p95(attempts.flatMap(o=>o.model?[o.modelMs!]:[])),
    highlightedReasons:{
      annotatedCases:annotated.length,requiredEvidenceAvailable:comparisons.filter(o=>o.evidenceAvailable).length,
      baselineMet:comparisons.filter(o=>o.baseline).length,displayedMet:comparisons.filter(o=>o.displayed).length,
      annotatedModelApplied:comparisons.filter(o=>o.model).length,
      improved:comparisons.filter(o=>!o.baseline&&o.displayed).length,
      regressed:comparisons.filter(o=>o.baseline&&!o.displayed).length,
    }};
};
console.log(JSON.stringify({
  corpus:custom?'externally supplied':'synthetic fixtures only',
  overall:{
    reputationOnly:summarize(outcomes,o=>o.result.verdict==='verified_threat'),
    rulesOnly:summarize(outcomes,o=>warn(o.rules)),
    smsTextClassifier:summarize(outcomes.filter(o=>o.row.request.kind==='sms'),textWarn),
    fused:summarize(outcomes,o=>warn(o.result)),
    ...(candidate?{
      smsCandidate:summarize(outcomes.filter(o=>o.row.request.kind==='sms'),o=>candidate.has(o.row.id)),
      smsFusedWithCandidate:summarize(outcomes.filter(o=>o.row.request.kind==='sms'),o=>warn(o.result)||candidate.has(o.row.id)),
    }:{}),
  },
  concerns:{abstained:outcomes.filter(o=>o.result.verdict==='unable_to_assess').length,p95LocalMs:p95(outcomes.map(o=>o.localMs)),
    localBySurface:surfaces.map(surface=>{
      const times=outcomes.filter(o=>o.row.request.kind===surface).map(o=>o.localMs);
      return {surface,cases:times.length,p95Ms:p95(times)};
    })},
  cohorts:{surface:groups(o=>o.row.request.kind),language:groups(o=>o.row.language),
    knownAtDecision:groups(o=>o.row.destinationRedacted?'destination redacted':o.row.knownUrls?.length?'listed':'unlisted'),
    smsByDestinationRedaction:[
      {name:'source-marked redaction',...summarize(outcomes.filter(o=>o.row.request.kind==='sms'&&o.row.destinationRedacted===true),o=>warn(o.result))},
      {name:'no redaction marker recorded',...summarize(outcomes.filter(o=>o.row.request.kind==='sms'&&o.row.destinationRedacted!==true),o=>warn(o.result))},
    ]},
  quality:{targets,bySurface:qualityBySurface,
    note:'The holdout-selected baseline describes this sample. The frozen comparison instead chooses the eligible baseline on development data. Source-marked redacted destinations are excluded from unlisted recall. The intervals assume independent records. Release validation still requires a fresh representative holdout separated by time and campaign.'},
  reasoning:useModel?{...reasoning(outcomes),
    bySurface:surfaces.map(name=>({
      name,...reasoning(outcomes.filter(o=>o.row.request.kind===name)),
    })),
    note:'Highlight comparisons use reviewer-annotated reasons and include deterministic fallback. Detector verdicts are measured separately.'}:null,
},null,2));
