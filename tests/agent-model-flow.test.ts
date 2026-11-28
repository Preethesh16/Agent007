import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {askAgent} from '../src/core/agent';
import {plainResult} from '../src/core/plain-result';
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

test('visual evidence is passed to Qwen without exposing model detail on the result card',async()=>{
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
  const card=plainResult({kind:'website',tool:'verify_screenshot',verdict:'suspicious',
    action:'verify_independently',evidence:result.evidence,coverage:{specialist:'observed'}});
  assert.equal(card.tool,'Qwen3-VL screenshot');
  assert.equal(JSON.stringify(card).includes('password'),false);
});
