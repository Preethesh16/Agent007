import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {askAgent} from '../src/core/agent';
import {assessArrival} from '../src/core/inbound-agent';
import {isScanRequest} from '../src/core/scan';
import {screenshotEvidence} from '../src/core/specialists';
import {availableVerificationTools} from '../src/core/tools';

const noReputation=()=>({state:'unavailable' as const,match:false});
test('Qwen is offered four specialist tools for a website URL',()=>{
  const tools=availableVerificationTools({kind:'message',text:'https://example.com'},
    async url=>({url,html:'<html></html>'}));
  assert.deepEqual(tools,['verify_sms','verify_email','verify_url','verify_website']);
});

test('an explicit pasted website request exposes the visual specialist',()=>{
  const tools=availableVerificationTools({kind:'message',text:'Check this website: https://example.com/login'},
    async url=>({url,html:'<html></html>'}));
  assert.ok(tools.includes('verify_website'));
});

test('Qwen routing failure is not converted to a fraud decision',async()=>{
  const fetcher=async()=>new Response(JSON.stringify({message:{content:'{"tool":"unknown"}'}}));
  const result=await askAgent({kind:'message',text:'Urgent: share your OTP'},noReputation,
    fetcher as typeof fetch,11434);
  assert.equal(result.verdict,'unable_to_assess');
  assert.equal(result.decisionSource,'unavailable');
  assert.match(result.evidence[0]?.detail??'',/Qwen could not choose/);
});

test('an attached screenshot selects the visual tool',()=>{
  const data=readFileSync(new URL('./fixtures/attachment-url-qr.png',import.meta.url)).toString('base64');
  const request={kind:'message',text:'https://example.org',screenshot:{mime:'image/png',data}};
  assert.ok(isScanRequest(request));
  assert.deepEqual(availableVerificationTools(request as Parameters<typeof availableVerificationTools>[0]),
    ['verify_screenshot']);
  assert.equal(isScanRequest({...request,screenshot:{mime:'image/png',data:'not base64!'}}),false);
});

test('the visual specialist receives the attached image and returns evidence',async()=>{
  const data=readFileSync(new URL('./fixtures/attachment-url-qr.png',import.meta.url)).toString('base64');
  let sent:unknown;
  const fetcher=async(_url:unknown,init?:RequestInit)=>{
    sent=JSON.parse(String(init?.body));
    return new Response(JSON.stringify({message:{content:JSON.stringify({label:'suspicious',
      reason:'The page asks for a password.'})}}),{status:200});
  };
  const result=await screenshotEvidence({mime:'image/png',data},'https://example.org',fetcher as typeof fetch);
  assert.equal(result.coverage,'observed');
  assert.match(result.evidence[0].detail,/password/);
  assert.equal((sent as {messages:{images?:string[]}[]}).messages[1].images?.[0],data);
});

test('the on-demand flow validates a verdict against the selected email specialist',async()=>{
  const requests:string[]=[];
  const fetcher:typeof fetch=async(url,init)=>{
    const path=new URL(String(url)).pathname;
    requests.push(path);
    const body=JSON.parse(String(init?.body));
    if(path==='/score'){
      assert.equal(body.kind,'email');
      return Response.json({model:'Project-Bastion fixture',label:'phishing',score:0.98});
    }
    const content=body.format.properties.tool?{tool:'verify_email'}:{
      verdict:'suspicious',action:'verify_independently',evidenceIds:['E1']};
    return Response.json({message:{content:JSON.stringify(content)}});
  };
  const result=await askAgent({kind:'email',text:'Subject: Verify your account'},noReputation,fetcher);
  assert.deepEqual(requests,['/api/chat','/score','/api/chat']);
  assert.equal(result.decisionSource,'qwen');
  assert.equal(result.verdict,'suspicious');
  assert.deepEqual(result.model?.evidenceIds,['E1']);
});

test('Outlook previews use only the local email specialist and return the model verdict',async()=>{
  const calls:string[]=[];
  const fetcher:typeof fetch=async(url,init)=>{
    const request=new URL(String(url));
    assert.equal(request.hostname,'127.0.0.1');
    calls.push(request.pathname);
    const body=JSON.parse(String(init?.body));
    if(request.pathname==='/score'){
      assert.equal(body.kind,'email');
      return Response.json({model:'Project-Bastion fixture',label:'phishing'});
    }
    if(body.format.properties.tool) assert.deepEqual(body.format.properties.tool.enum,['verify_email']);
    const content=body.format.properties.tool?{tool:'verify_email'}:{
      verdict:'suspicious',action:'verify_independently',evidenceIds:['E1']};
    return Response.json({message:{content:JSON.stringify(content)}});
  };
  const result=await assessArrival('email','Please reply with your bank password.',{enableModel:true,fetcher});
  assert.deepEqual(calls,['/api/chat','/score','/api/chat']);
  assert.equal(result.assessment.verdict,'suspicious');
  assert.equal(result.usedModel,true);
});

test('a Discord excerpt uses bundled classifier evidence and can fall back without Ollama',async()=>{
  const excerpt='Urgent: please share your bank OTP now. Please verify your account immediately.';
  const fetcher:typeof fetch=async(url,init)=>{
    assert.equal(new URL(String(url)).pathname,'/api/chat');
    const body=JSON.parse(String(init?.body));
    if(!body.format.properties.tool) assert.match(body.messages.at(-1).content,/sms_text_model/);
    const content=body.format.properties.tool?{tool:'verify_sms'}:{
      verdict:'suspicious',action:'verify_independently',evidenceIds:['E1']};
    return Response.json({message:{content:JSON.stringify(content)}});
  };
  const result=await assessArrival('sms',excerpt,{enableModel:true,fetcher});
  assert.equal(result.usedModel,true);
  const fallback=await assessArrival('sms',excerpt,{enableModel:true,fetcher:async()=>{throw new Error('offline');}});
  assert.equal(fallback.usedModel,false);
  assert.equal(fallback.assessment.verdict,'suspicious');
});
