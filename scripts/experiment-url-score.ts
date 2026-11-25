import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { isIP } from 'node:net';
import { assess, parseTarget } from '../src/core/scan';
import { projectWebsite } from './website-page-evidence';

const websiteMode=process.argv.includes('--website');
const pageProperties=['sensitive_form','form_destination','claimed_brand','brand_mismatch','account_request','payment_request','form_downgrade'];
const names=['url length','host length','subdomains','literal IP','plain HTTP','IDN prefix',
  'host digit','path depth','query fields','encoded characters','sensitive route'];
if(websiteMode) names.push(...pageProperties);
const warningBudget=.01;
const phishingPrevalences=[.0005,.001,.005,.01,.05];
const sigmoid=(n:number)=>1/(1+Math.exp(-n));
type Row={url:string;domain:string;fraud:boolean;features:number[];siteBaseline?:boolean;clipped?:boolean};

async function read(path:string){
  const unique=new Map<string,Row>();
  const conflicts=new Set<string>();
  let unsupported=0,duplicates=0;
  const lines=createInterface({input:createReadStream(path),crlfDelay:Infinity});
  for await(const line of lines){
    let input:{url:unknown;fraud:unknown;html?:unknown;clipped?:unknown};
    try {input=JSON.parse(line);} catch {throw new Error('Invalid JSON in the URL evaluation corpus.');}
    if(!input||typeof input.url!=='string'||typeof input.fraud!=='boolean') throw new Error('Invalid URL evaluation record.');
    const target=parseTarget(input.url);
    if(!target){unsupported++;continue;}
    const old=unique.get(target.url);
    if(old){
      duplicates++;
      if(old.fraud!==input.fraud) conflicts.add(target.url);
      continue;
    }
    const url=new URL(target.url);
    const host=target.hostname;
    const hostLabels=host.split('.');
    const domainLabels=target.domain.split('.').length;
    const pathParts=url.pathname.split('/').filter(Boolean);
    const features=[
      Math.min(target.url.length,320)/320, Math.min(host.length,96)/96,
      Math.min(Math.max(0,hostLabels.length-domainLabels),6)/6,
      +Boolean(isIP(host.replace(/^\[|\]$/g,''))), +(url.protocol==='http:'),
      +hostLabels.some(label=>label.startsWith('xn--')), +/\d/.test(host),
      Math.min(pathParts.length,8)/8, Math.min(url.searchParams.size,8)/8,
      Math.min((url.href.match(/%[a-f0-9]{2}/gi)??[]).length,16)/16,
      +/(?:^|[./_-])(?:login|signin|verify|kyc|password|payment)(?=$|[./_-])/i.test(host+'/'+url.pathname),
    ];
    const row:Row={url:target.url,domain:target.domain,fraud:input.fraud,features};
    if(websiteMode){
      if(typeof input.html!=='string') throw new Error('Website mode requires HTML projections.');
      const result=await assess(projectWebsite(row.url,input.html.slice(0,262144)));
      const observations=new Set(result.evidence.map(item=>item.code));
      features.push(...pageProperties.map(code=>Number(observations.has(code))));
      row.siteBaseline=result.verdict==='suspicious';
      row.clipped=input.clipped===true||input.html.length>262144;
    }
    unique.set(target.url,row);
  }
  for(const url of conflicts) unique.delete(url);
  return {rows:[...unique.values()],excluded:{unsupported,duplicates,conflictingUrls:conflicts.size}};
}

function split(domain:string){
  const bucket=createHash('sha256').update('agent007-url-score-v1:'+domain).digest().readUInt32BE(0)%100;
  return bucket<60?0:bucket<80?1:2;
}

function fit(training:Row[]){
  const means=names.map((_,i)=>training.reduce((sum,row)=>sum+row.features[i],0)/training.length);
  const scales=names.map((_,i)=>Math.max(.02,Math.sqrt(training.reduce((sum,row)=>
    sum+(row.features[i]-means[i])**2,0)/training.length)));
  const clean=training.map(row=>row.features.map((value,i)=>(value-means[i])/scales[i]));
  const weights=names.map(()=>0);
  let intercept=0;
  for(let epoch=0;epoch<55;epoch++){
    const gradient=weights.map(()=>0);
    let offset=0;
    for(let n=0;n<training.length;n++){
      const features=clean[n];
      let logit=intercept;
      for(let i=0;i<weights.length;i++) logit+=weights[i]*features[i];
      const error=sigmoid(logit)-Number(training[n].fraud);
      offset+=error;
      for(let i=0;i<weights.length;i++) gradient[i]+=error*features[i];
    }
    intercept-=.25*offset/training.length;
    for(let i=0;i<weights.length;i++) weights[i]-=.25*(gradient[i]/training.length+.002*weights[i]);
  }
  return {intercept,weights,means,scales,score:(row:Row)=>sigmoid(row.features.reduce((value,x,i)=>
    value+weights[i]*(x-means[i])/scales[i],intercept))};
}

function cutoff(calibration:Row[],score:(row:Row)=>number){
  const benign=calibration.filter(row=>!row.fraud).map(score).sort((a,b)=>b-a);
  let allowed=Math.floor(warningBudget*benign.length);
  while(allowed>0&&rate(allowed,benign.length).interval95![1]>warningBudget) allowed--;
  // Exclude the entire tied group at the first score beyond the false-warning budget.
  return benign[allowed];
}

function rate(hits:number,total:number){
  if(!total) return {hits,total,rate:null,interval95:null};
  const proportion=hits/total;
  const z=1.9599639845;
  const divisor=1+z*z/total;
  const middle=(proportion+z*z/(2*total))/divisor;
  const width=z*Math.sqrt((proportion*(1-proportion)+z*z/(4*total))/total)/divisor;
  return {hits,total,rate:proportion,interval95:[Math.max(0,middle-width),Math.min(1,middle+width)]};
}

async function report(rows:Row[],warn:(row:Row)=>boolean){
  let fraud=0,benign=0,modelFraud=0,modelBenign=0,baselineFraud=0,baselineBenign=0;
  const benignDomains=new Set<string>();
  const phishingDomains=new Set<string>();
  const modelBenignDomains=new Set<string>();
  const modelPhishingDomains=new Set<string>();
  const baselineBenignDomains=new Set<string>();
  const baselinePhishingDomains=new Set<string>();
  for(const row of rows){
    const baseline=row.siteBaseline??((await assess({kind:'url',url:row.url})).verdict==='suspicious');
    const candidate=warn(row);
    if(row.fraud){
      fraud++;modelFraud+=Number(candidate);baselineFraud+=Number(baseline);
      phishingDomains.add(row.domain);
      if(candidate) modelPhishingDomains.add(row.domain);
      if(baseline) baselinePhishingDomains.add(row.domain);
    } else {
      benign++;modelBenign+=Number(candidate);baselineBenign+=Number(baseline);
      benignDomains.add(row.domain);
      if(candidate) modelBenignDomains.add(row.domain);
      if(baseline) baselineBenignDomains.add(row.domain);
    }
  }
  const falseWarning=rate(modelBenign,benign);
  const recall=rate(modelFraud,fraud);
  const improvement=fraud?(modelFraud-baselineFraud)/fraud:null;
  const prevalenceScenarios=phishingPrevalences.map(prevalence=>{
    if(recall.rate===null||falseWarning.rate===null||!recall.interval95||!falseWarning.interval95) {
      return {prevalence,precision:null,warningsPer10k:null,conservativePrecisionScenario:null};
    }
    const trueWarnings=recall.rate*prevalence;
    const falseWarnings=falseWarning.rate*(1-prevalence);
    const fewerTrueWarnings=recall.interval95[0]*prevalence;
    const moreFalseWarnings=falseWarning.interval95[1]*(1-prevalence);
    const total=trueWarnings+falseWarnings;
    return {prevalence,precision:total?trueWarnings/total:null,
      warningsPer10k:{trueWarnings:trueWarnings*10_000,falseWarnings:falseWarnings*10_000},
      conservativePrecisionScenario:fewerTrueWarnings/(fewerTrueWarnings+moreFalseWarnings)};
  });
  return {domains:new Set(rows.map(row=>row.domain)).size,
    warningsByDomain:{
      benign:{total:benignDomains.size,weighted:modelBenignDomains.size,shipped:baselineBenignDomains.size},
      phishing:{total:phishingDomains.size,weighted:modelPhishingDomains.size,shipped:baselinePhishingDomains.size},
    },
    staticPage:websiteMode?{clipped:rows.filter(row=>row.clipped).length,
      observed:pageProperties.map(code=>({code,count:rows.filter(row=>row.features[names.indexOf(code)]===1).length}))}:undefined,
    weighted:{falseWarning,recall,prevalenceScenarios},
    shipped:{falseWarning:rate(baselineBenign,benign),recall:rate(baselineFraud,fraud)},
    recallImprovement:improvement,passesObservedPolicy:!!falseWarning.interval95&&falseWarning.interval95[1]<=warningBudget
      &&improvement!==null&&improvement>=.10};
}

const [source,external]=process.argv.slice(2).filter(arg=>arg!=='--website');
if(!source) throw new Error('Usage: tsx scripts/experiment-url-score.ts [--website] TRAINING_CORPUS_JSONL [INDEPENDENT_HOLDOUT_JSONL]');
const input=await read(source);
const groups:Row[][]=[[],[],[]];
for(const row of input.rows) groups[split(row.domain)].push(row);
const [training,calibration,holdout]=groups;
for(const group of [training,calibration,holdout]) {
  if(!group.some(row=>row.fraud)||!group.some(row=>!row.fraud)) throw new Error('Every split needs both classes.');
}
const model=fit(training);
const threshold=cutoff(calibration,model.score);
const warn=(row:Row)=>model.score(row)>threshold;
let transfer;
if(external){
  const independent=await read(external);
  const knownDomains=new Set(input.rows.map(row=>row.domain));
  const unseen=independent.rows.filter(row=>!knownDomains.has(row.domain));
  transfer={excluded:{...independent.excluded,domainOverlap:independent.rows.length-unseen.length},result:await report(unseen,warn)};
}
console.log(JSON.stringify({
  method:'55 fixed batch-gradient epochs, '+(websiteMode?'URL and static page evidence':'11 URL-only features')+', frozen domain-grouped calibration',
  configuration:{threshold,warningBudget,intercept:model.intercept,
    features:names.map((name,i)=>({name,weight:model.weights[i],mean:model.means[i],scale:model.scales[i]}))},
  excluded:input.excluded,counts:{training:training.length,calibration:calibration.length,holdout:holdout.length},
  calibration:await report(calibration,warn),holdout:await report(holdout,warn),transfer,
},null,2));
