import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('the SMS audit reports candidate gains and rejects prediction IDs outside the SMS holdout',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'agent007-candidate-'));
  try {
    const audit=join(directory,'audit.jsonl');
    const candidate=join(directory,'candidate.json');
    const rows=[
      {id:'sms-fraud',label:'fraud',request:{kind:'sms',text:'Please check this notice.'}},
      {id:'sms-redacted',label:'fraud',destinationRedacted:true,request:{kind:'sms',text:'Your notice is available at <URL>'}},
      {id:'sms-ham',label:'legitimate',request:{kind:'sms',
        text:'Account security alert. Do not call the sender. Use your banking app if concerned.'}},
      {id:'url-fraud',label:'fraud',request:{kind:'url',url:'https://unlisted.example/'}},
    ];
    await writeFile(audit,rows.map(row=>JSON.stringify({...row,campaign:'fixture',language:'und',phase:'holdout'})).join('\n'));
    await writeFile(candidate,'["sms-fraud"]');
    const run=()=>spawnSync(process.execPath,['--import','tsx','scripts/evaluate.ts',audit,`--sms-candidate=${candidate}`],{encoding:'utf8'});
    const result=run();
    assert.equal(result.status,0,result.stderr);
    const {overall,quality,cohorts}=JSON.parse(result.stdout);
    assert.equal(overall.fused.truePositive,0);
    assert.equal(overall.smsFusedWithCandidate.cases,3);
    assert.equal(overall.smsFusedWithCandidate.truePositive,1);
    assert.equal(overall.smsFusedWithCandidate.falsePositive,0);
    const [sms,url]=quality.bySurface;
    assert.equal(sms.surface,'sms');
    assert.equal(sms.legitimateCases,1);
    assert.equal(sms.falseWarningCases,0);
    assert.equal(sms.unlistedFraudCases,1);
    assert.equal(sms.baselines.length,3);
    assert.equal(sms.bestEligibleBaseline,'rulesOnly');
    assert.equal(sms.baselines.find((b:{name:string})=>b.name==='smsTextOnly').falseWarningCases,1);
    assert.equal(sms.withinFalseWarningTarget,true);
    assert.equal(sms.meetsRecallLiftTarget,false);
    assert.equal(sms.meetsObservedTargets,false);
    assert.equal(sms.frozenComparison.baseline,null);
    assert.equal(sms.frozenComparison.intervalsSupportTargets,null);
    assert.ok(sms.baselines.every((baseline:{pairedLift:{ci95:number[]}})=>
      baseline.pairedLift.ci95[0]!<0&&baseline.pairedLift.ci95[1]!>0));
    assert.equal(url.withinFalseWarningTarget,null);
    assert.equal(url.bestEligibleBaseline,null);
    assert.equal(url.meetsRecallLiftTarget,null);
    assert.equal(url.meetsObservedTargets,null);
    assert.deepEqual(cohorts.smsByDestinationRedaction.map((group:{cases:number;trueNegative:number;falseNegative:number})=>
      [group.cases,group.trueNegative,group.falseNegative]),[[1,0,1],[2,1,1]]);
    assert.ok(cohorts.knownAtDecision.some((group:{name:string;cases:number})=>group.name==='destination redacted'&&group.cases===1));
    assert.ok(!result.stdout.includes('Please check'));
    await writeFile(candidate,'["url-fraud"]');
    assert.match(run().stderr,/Invalid SMS candidate predictions/);
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('the pilot comparison keeps the development baseline when a different baseline leads on the holdout',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'agent007-frozen-baseline-'));
  try {
    const audit=join(directory,'audit.jsonl');
    const fixtures=[
      ['development','legitimate','Account security alert. Do not call the sender. Use your banking app if concerned.'],
      ['development','fraud','Urgent: please share your bank OTP now.'],
      ['holdout','legitimate','See you next Tuesday.'],
      ['holdout','fraud','Your bank account has been locked immediately.'],
    ];
    await writeFile(audit,fixtures.map(([phase,label,text],index)=>JSON.stringify({
      phase,label,id:String(index),campaign:'campaign-'+index,language:'en',request:{kind:'sms',text},
    })).join('\n'));
    const result=spawnSync(process.execPath,['--import','tsx','scripts/evaluate.ts',audit],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    const [sms]=JSON.parse(result.stdout).quality.bySurface;
    assert.equal(sms.bestEligibleBaseline,'smsTextOnly');
    assert.equal(sms.frozenComparison.baseline,'rulesOnly');
    assert.equal(sms.frozenComparison.developmentLegitimateCases,1);
    assert.equal(sms.frozenComparison.developmentUnlistedFraudCases,1);
    assert.equal(sms.frozenComparison.holdoutPairedRecallLift.value,0);
    assert.equal(sms.frozenComparison.intervalsSupportTargets,false);
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('SMS template overlap is detected across different campaign IDs',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'agent007-split-'));
  try {
    const audit=join(directory,'audit.jsonl');
    const development={id:'dev',campaign:'case-a',language:'en',phase:'development',label:'legitimate',
      request:{kind:'sms',text:'Case 42: Open https://first.example/notice'}};
    const holdout={...development,id:'test',campaign:'case-b',phase:'holdout',
      request:{kind:'sms',text:'ＣＡＳＥ 99:  Open https://other.example/new'}};
    const run=async(rows:object[])=>{
      await writeFile(audit,rows.map(row=>JSON.stringify(row)).join('\n'));
      return spawnSync(process.execPath,['--import','tsx','scripts/evaluate.ts',audit],{encoding:'utf8'});
    };
    const leaked=await run([development,holdout]);
    assert.notEqual(leaked.status,0);
    assert.match(leaked.stderr,/SMS template overlaps phases/);
    assert.doesNotMatch(leaked.stderr,/other\.example|first\.example/);
    const independent=await run([development,{...holdout,request:{kind:'sms',text:'See you on Monday.'}}]);
    assert.equal(independent.status,0,independent.stderr);
  } finally {await rm(directory,{recursive:true,force:true});}
});
