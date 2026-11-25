import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createServer} from 'node:http';
import test from 'node:test';
import {promisify} from 'node:util';
import {highlightedEvidence} from '../src/core/highlights';
import {assess,type Observation} from '../src/core/scan';

test('an optional model highlight cannot displace the verified match on the result card',async()=>{
  const result=await assess({kind:'email',text:'Urgent: verify your account at https://listed.example/'},
    ()=>({state:'observed',match:true}));
  const model={action:result.action,evidenceIds:[
    result.evidence.find(item=>item.code==='urgency')!.id,
    result.evidence.find(item=>item.code==='account_request')!.id,
  ]};
  assert.equal(result.verdict,'verified_threat');
  assert.deepEqual(highlightedEvidence({...result,model}).reasons.map(item=>item.code),['verified_url','urgency']);
});

test('explanation audit counts gains and regressions and scores fallback as displayed',async()=>{
  const server=createServer(async(req,res)=>{
    const chunks=[];
    for await(const data of req) chunks.push(data);
    const {messages}=JSON.parse(Buffer.concat(chunks).toString());
    const {evidence,action}=JSON.parse(messages[1].content);
    const id=(code:string)=>evidence.find((item:Observation)=>item.code===code)?.id;
    let evidenceIds: string[];
    if(id('link_label_mismatch')) evidenceIds=[id('account_request'),id('link_label_mismatch')];
    else if(id('form_destination')) evidenceIds=[id('form_destination')];
    else evidenceIds=['unrecognized'];
    res.end(JSON.stringify({message:{content:JSON.stringify({evidenceIds,action})}}));
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const address=server.address();
    assert.ok(address&&typeof address==='object');
    const {stdout}=await promisify(execFile)(process.execPath,['--import','tsx','scripts/evaluate.ts','--ollama'],{
      env:{...process.env,AGENT007_OLLAMA_PORT:String(address.port)},
    });
    const {reasoning}=JSON.parse(stdout);
    assert.equal(reasoning.validExplanations,2);
    assert.equal(reasoning.highlightedReasons.annotatedCases,9);
    assert.equal(reasoning.highlightedReasons.requiredEvidenceAvailable,9);
    assert.equal(reasoning.highlightedReasons.improved,1);
    assert.equal(reasoning.highlightedReasons.regressed,1);
    assert.equal(reasoning.highlightedReasons.displayedMet,reasoning.highlightedReasons.baselineMet);
    assert.doesNotMatch(stdout,/https:\/\/|Demo Bank/);
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  }
});
