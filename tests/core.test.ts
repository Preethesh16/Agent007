import assert from 'node:assert/strict';
import { sign, generateKeyPairSync, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assess, isScanRequest, parseTarget, type ScanRequest } from '../src/core/scan';
import { parseEmail } from '../src/core/email';
import { companionNotice } from '../src/core/companion';
import { addFeedback, feedbackReport, readFeedback, readFeedbackCounts } from '../src/core/feedback';
import { codedAssessment, explainLocally, modelPreview, validateModel } from '../src/core/model';
import { exactLookup, exactUrlPattern, verifyPolicy, type Policy } from '../src/core/policy';
import { projectWebsite } from '../scripts/website-page-evidence';

const fixture = 'https://verify.example/secure?case=1';
const noMatch = () => ({state:'observed' as const,match:false});
test('pilot feedback only counts allowed reports and discards private fields', () => {
  const report=readFeedback({kind:'sms',report:'false_warning',text:'private fixture',url:'https://private.example/'});
  assert.deepEqual(report,{kind:'sms',report:'false_warning'});
  const counts=addFeedback({sms:{false_warning:1,missed_scam:-1,private:'fixture'},unknown:{false_warning:3}},report);
  assert.deepEqual(counts,{sms:{false_warning:2}});
  assert.deepEqual(readFeedbackCounts({email:{missed_scam:1.25},website:{missed_scam:1}}),{website:{missed_scam:1}});
  assert.throws(()=>readFeedback({kind:'unknown',report:'false_warning'}),/Invalid pilot feedback/);
  assert.throws(()=>readFeedback({kind:'sms',report:'private fixture'}),/Invalid pilot feedback/);
  assert.equal(feedbackReport('unable_to_assess'),undefined);
  assert.equal(feedbackReport('no_clear_indicators'),'missed_scam');
});
test('URL parsing keeps private suffixes, rejects credentials and normalizes fragments', () => {
  assert.equal(parseTarget('https://fakebank.github.io/login#abc')?.domain,'fakebank.github.io');
  assert.equal(parseTarget('https://bank.example.bad.test/path')?.domain,'bad.test');
  assert.equal(parseTarget('https://a.example/a#drop')?.url,'https://a.example/a');
  assert.equal(parseTarget('https://user:pass@example.test'),undefined);
  assert.equal(parseTarget('javascript:alert(1)'),undefined);
});
test('finds payment change with contradictory reply domain and no URL', async () => {
  const result = await assess({kind:'email',from:'Vendor <a@vendor.example>',replyTo:'x@other.example',
    text:'Please update bank account details for invoice 9.'});
  assert.equal(result.verdict,'suspicious');
  assert.equal(result.action,'verify_payment');
  assert.equal(result.coverage.authentication,'unavailable');
  assert.equal(result.evidence.find(e => e.code === 'reply_mismatch')?.source,'email');
  assert.ok(!JSON.stringify(result).includes('x@'));
});
test('benign OTP notice and verified-domain bank login do not raise suspicion', async () => {
  const sms = await assess({kind:'sms',text:'Your OTP is 481958. Never share it.'}, noMatch);
  assert.equal(sms.verdict,'no_clear_indicators');
  const page = await assess({kind:'website',text:'Demo Bank sign in',url:'https://demobank.example/',
    sensitiveForm:true,formActions:['https://demobank.example/login']}, noMatch);
  assert.equal(page.verdict,'no_clear_indicators');
});
test('website checks distinguish official banking domains, delegated forms, and prose',async()=>{
  for(const url of ['https://retail.sbi.bank.in/login','https://bank.sbi/login','https://retail.onlinesbi.sbi/login']){
    const result=await assess({kind:'website',url,text:'State Bank of India · Enter your password',sensitiveForm:true},noMatch);
    assert.equal(result.verdict,'no_clear_indicators');
    assert.ok(!result.evidence.some(item=>item.code==='brand_mismatch'));
  }
  const delegated:ScanRequest={kind:'website',url:'https://demobank.example/login',text:'Demo Bank sign in',
    sensitiveForm:true,formActions:['https://login.demo-idp.example/session']};
  assert.equal((await assess(delegated,noMatch)).verdict,'no_clear_indicators');
  assert.equal((await assess({...delegated,formActions:[],formGetActions:delegated.formActions},noMatch)).verdict,'suspicious');
  assert.equal((await assess({...delegated,url:'https://different.example/login'},noMatch)).verdict,'suspicious');
  assert.equal((await assess({...delegated,formActions:[...delegated.formActions!,'https://unexpected.example/session']},noMatch)).verdict,'suspicious');
  assert.equal((await assess(delegated,url=>({state:'observed',match:url===delegated.formActions?.[0]}))).verdict,'verified_threat');
  const consulted:string[]=[];
  const article=await assess({kind:'website',url:'https://news.example/article',
    text:'Demo Bank warns about the scam “verify your account immediately” at https://demobank-verify.example/login.'},url=>{
    consulted.push(url);return noMatch();
  });
  assert.equal(article.verdict,'no_clear_indicators');
  assert.deepEqual(consulted,['https://news.example/article']);
});
test('offline website projection excludes hidden fields and observes external submit overrides',async()=>{
  const request=projectWebsite('https://demobank.example/login',
    '<title>Demo Bank</title><base href="https://demobank.example/forms/">'
    +'<script>PRIVATE_FIXTURE_SCRIPT</script><form id="login" action="submit">'
    +'<input type="password" value="PRIVATE_FIXTURE_PASSWORD"></form>'
    +'<div contenteditable="plaintext-only"><span>PRIVATE_FIXTURE_DRAFT</span></div>'
    +'<div role="textbox">PRIVATE_FIXTURE_EDITOR</div><textarea>PRIVATE_FIXTURE_TEXTAREA</textarea>'
    +'<button form="login" formaction="https://different.example/submit">Continue</button>'
    +'<div hidden><form action="https://hidden.example/"><input type="password"></form></div>');
  assert.doesNotMatch(JSON.stringify(request),/PRIVATE_FIXTURE|hidden\.example/);
  assert.match(request.text??'',/Demo Bank/);
  assert.deepEqual(request.formGetActions,['https://demobank.example/forms/submit','https://different.example/submit']);
  assert.equal((await assess(request,noMatch)).verdict,'suspicious');
  const story=projectWebsite('https://news.example/story','<form><input type="password" disabled></form>');
  assert.equal(story.sensitiveForm,false);
});
test('a same-domain HTTPS form downgrade is advisory and reaches coded explanations', async () => {
  const request=projectWebsite('https://demobank.example/login',
    '<form action="/login"><input type="password"><button formaction="http://demobank.example/login">Continue</button></form>');
  const result=await assess(request,noMatch);
  assert.equal(result.verdict,'suspicious');
  assert.ok(codedAssessment(result)?.evidence.some(item=>item.code==='form_downgrade'));
  assert.equal(result.evidence.some(item=>item.code==='form_destination'),false);
  assert.match(companionNotice(result,'page').reason ?? '',/unencrypted/);
  assert.equal(companionNotice(result,'page',false).reason,undefined);
  assert.equal((await assess({...request,sensitiveForm:false},noMatch)).verdict,'no_clear_indicators');
});
test('website projection recognizes grouped autofill tokens and reports incomplete form and frame coverage',async()=>{
  const url='https://merchant.example/checkout';
  const request=projectWebsite(url,
    '<form action="/pay"><input autocomplete="section-checkout billing CC-NUMBER" value="PRIVATE_CARD_FIXTURE">'
    +'<button formaction="https://different.example/pay">Continue</button>'
    +'<button formaction="https://different.example/'+ 'x'.repeat(4096)+'">Other route</button></form>'
    +'<iframe srcdoc="<input type=password>"></iframe>');
  assert.equal(request.sensitiveForm,true);
  assert.doesNotMatch(JSON.stringify(request),/PRIVATE_CARD_FIXTURE/);
  assert.deepEqual(request.formGetActions,['https://merchant.example/pay','https://different.example/pay']);
  const result=await assess(request,noMatch);
  assert.equal(result.coverage.page,'unavailable');
  assert.equal(result.coverage.destinations,'unavailable');
  assert.equal(result.verdict,'suspicious');
  await assess(projectWebsite(url+'?q='+'x'.repeat(4096),'<form><input type=password></form>'),()=>assert.fail('No complete URL was captured'));
});
test('website form evidence skips dialog-only submissions and observes network method overrides',async()=>{
  const page='https://merchant.example/confirm';
  const alternate='https://alternate.example/submit';
  const projection=(buttons:string)=>projectWebsite(page,
    `<dialog open><form method="dialog" action="${fixture}"><input name="method" type="password">${buttons}</form></dialog>`);
  const dialogOnly=projection(`<button formaction="${alternate}">Close</button>`);
  assert.equal(dialogOnly.sensitiveForm,true);
  assert.deepEqual(dialogOnly.formActions,[]);
  const lookup=(url:string)=>({state:'observed' as const,match:url===fixture||url===alternate});
  assert.equal((await assess(dialogOnly,lookup)).verdict,'no_clear_indicators');
  const network=projection('<button formmethod="post">Submit</button>'
    +`<button formmethod="GET" formaction="${alternate}">Send elsewhere</button>`);
  assert.deepEqual(network.formActions,[fixture]);
  assert.deepEqual(network.formGetActions,[alternate]);
  assert.equal((await assess(network,lookup)).verdict,'verified_threat');
  const defaultNetwork=projectWebsite(page,
    `<form action="/send"><input type="password"><button formmethod="dialog" formaction="${alternate}">Close</button></form>`);
  assert.deepEqual(defaultNetwork.formGetActions,['https://merchant.example/send']);
});
test('a GET form action preserves advisory evidence without guessing the submitted query',async()=>{
  const page='https://merchant.example/confirm';
  const markup=`<form action="${fixture}"><input name="credential" value="PRIVATE_FORM_FIXTURE" type="password"></form>`;
  const request=projectWebsite(page,markup);
  assert.doesNotMatch(JSON.stringify(request),/PRIVATE_FORM_FIXTURE/);
  const checked:string[]=[];
  const lookup=(url:string)=>{
    checked.push(url);return {state:'observed' as const,match:url===fixture};
  };
  const getResult=await assess(request,lookup);
  assert.deepEqual(checked,[page]);
  assert.equal(getResult.coverage.destinations,'unavailable');
  assert.equal(getResult.verdict,'suspicious');
  assert.ok(getResult.evidence.some(item=>item.code==='form_destination'));
  const postResult=await assess(projectWebsite(page,markup.replace('<form','<form method="post"')),lookup);
  assert.equal(postResult.verdict,'verified_threat');
});
test('standalone credential safety advice does not hide a separate request for the code',async()=>{
  const advisory='Do not share your account password or OTP. Our bank will never ask.';
  const safe=await assess({kind:'sms',text:advisory},noMatch);
  assert.equal(safe.verdict,'no_clear_indicators');
  assert.equal(safe.evidence.some(item=>item.code==='account_request'),false);
  const mixed=await assess({kind:'sms',text:advisory+' Send your OTP immediately.'},noMatch);
  assert.equal(mixed.verdict,'suspicious');
  const exception=await assess({kind:'sms',text:'URGENT. Do not share your OTP with anyone except our agent.'},noMatch);
  assert.equal(exception.verdict,'suspicious');
});
test('message and site evidence raises suspicion; only confirmed reputation is verified', async () => {
  const input: ScanRequest = {kind:'website',url:fixture,text:'Demo Bank verify account immediately',sensitiveForm:true};
  assert.equal((await assess(input,noMatch)).verdict,'suspicious');
  assert.equal((await assess(input,() => ({state:'error',match:true}))).verdict,'suspicious');
  assert.equal((await assess(input,url => ({state:'observed',match:url === fixture}))).verdict,'verified_threat');
});
test('records reputation failure and bounds destination checks', async () => {
  assert.equal((await assess({kind:'url',url:fixture},() => {throw new Error('timeout');})).coverage.reputation,'error');
  const checks: string[] = [];
  const result = await assess({kind:'email',links:Array.from({length:12},(_,i) => ({url:`https://example.test/${i}`}))},u => {
    checks.push(u); return noMatch();
  });
  assert.equal(checks.length,8);
  assert.equal(result.coverage.destinations,'unavailable');
  assert.ok(!isScanRequest({kind:'url',links:[{url:123}]}));
});
test('original MIME finds inert HTML link and checks displayed-vs-real destination',async () => {
  const raw = Buffer.from('From: Demo Bank <mail@demobank.example>\r\nReply-To: reply@verify.example\r\nSubject: Verify account\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<a href="'+fixture+'">https://demobank.example/</a><img src="https://remote.test/tracker">');
  const input = await parseEmail(raw);
  assert.ok(input.links?.some(link=>link.url===fixture));
  assert.ok(!input.links?.some(link=>link.url.includes('remote.test')));
  const result = await assess(input,noMatch);
  assert.ok(result.evidence.some(e=>e.code==='link_label_mismatch'));
  assert.equal(result.coverage.authentication,'unavailable');
  await assert.rejects(parseEmail(new Uint8Array(0)));
});
test('original MIME analyzes HTML wording and destinations from the same alternative',async()=>{
  const raw=Buffer.from([
    'From: vendor@example.net','Subject: Account message','MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="consistency"','',
    '--consistency','Content-Type: text/plain','','The meeting starts tomorrow.',
    '--consistency','Content-Type: text/html','',
    '<p>Urgent. Please verify your account now.</p>',
    '<p><a href="https://destination.example/verify">Check your account</a></p>',
    '<p hidden>Hidden marker.</p>','--consistency--','',
  ].join('\r\n'));
  const input=await parseEmail(raw);
  assert.match(input.text??'',/verify your account/);
  assert.doesNotMatch(input.text??'',/meeting|Hidden marker/);
  const result=await assess(input,noMatch);
  assert.equal(result.verdict,'suspicious');
  assert.ok(result.evidence.some(item=>item.code==='account_request'));
});
test('email intake reports dropped destinations and never verifies a clipped URL prefix',async()=>{
  const listed='https://listed.example/verify';
  const links='<a href="https://same.example/notice">Notice</a>'.repeat(16)
    +'<a href="https://omitted.example/notice">Another notice</a>';
  const mail=(type:string,body:string)=>parseEmail(Buffer.from(`Content-Type: text/${type}\r\n\r\n${body}`));
  assert.equal((await assess(await mail('html',links),noMatch)).coverage.destinations,'unavailable');
  for(const type of ['plain','html']){
    const filler='x'.repeat(16_384-listed.length-(type==='html'?2:1));
    const body=filler+' '+listed+'/actual';
    const request=await mail(type,type==='html'?`<p>${body}</p>`:body);
    const checked:string[]=[];
    const result=await assess(request,url=>{
      checked.push(url);
      return {state:'observed',match:url===listed};
    });
    assert.deepEqual(checked,[]);
    assert.equal(result.coverage.destinations,'unavailable');
    assert.notEqual(result.verdict,'verified_threat');
  }
});
test('sender coverage uses the parsed mailbox rather than addresses printed in its display name',async()=>{
  const input=await parseEmail(Buffer.from('From: "Demo Bank alerts@demobank.example Support" <person@external.example>\r\n'+
    'Reply-To: replies@demobank.example\r\nSubject: Sign in\r\nAuthentication-Results: attacker.example; dmarc=pass\r\n'+
    '\r\nPlease verify your account.'));
  assert.equal(input.from,'person@external.example');
  assert.match(input.fromName??'',/Demo Bank/);
  const result=await assess(input,noMatch);
  assert.equal(result.verdict,'suspicious');
  assert.equal(result.coverage.authentication,'unavailable');
  assert.match(result.evidence.find(item=>item.code==='reply_mismatch')?.detail??'',/Sender uses external\.example/);
  assert.ok(result.evidence.some(item=>item.code==='claimed_brand'));
  const manual=await assess({...input,from:'"Support copy@demobank.example Queue" <person@external.example>'},noMatch);
  assert.ok(manual.evidence.some(item=>item.code==='reply_mismatch'));
  const ambiguous=await parseEmail(Buffer.from('From: one@example.net\r\nFrom: two@example.com\r\n'+
    'Reply-To: first@example.net, second@example.com\r\n\r\nHi.'));
  assert.equal(ambiguous.from,undefined);
  assert.equal(ambiguous.replyTo,undefined);
  assert.equal((await assess(ambiguous,noMatch)).coverage.sender,'unavailable');
});
test('claimed sender brand and a credential reply can warn without a link or Reply-To header',async()=>{
  const email=(name:string,address:string,body:string)=>parseEmail(Buffer.from(
    `From: "${name}" <${address}>\r\nSubject: Account support\r\n\r\n${body}`));
  const input=await email('Demo Bank Support','person@external.example','Please reply with your OTP.');
  const result=await assess(input,()=>assert.fail('No destination to verify'));
  assert.equal(result.verdict,'suspicious');
  assert.equal(result.coverage.authentication,'unavailable');
  assert.ok(result.evidence.some(item=>item.code==='sender_brand_mismatch'));
  assert.ok(!result.evidence.some(item=>item.code==='reply_mismatch'));
  assert.ok(codedAssessment(result)?.evidence.some(item=>item.code==='sender_brand_mismatch'));
  assert.doesNotMatch(JSON.stringify(modelPreview(result)),/external\.example|Demo Bank/);
  for(const [name,address,body] of [
    ['Demo Bank Support','service@alerts.demobank.example','Use the official app to verify your account.'],
    ['External Support','person@external.example','Demo Bank notice. Please reply with your OTP.'],
    ['Demo Bank Support','person@external.example','Never reply with your OTP.'],
    ['Demo Bank and India Post','person@external.example','Please reply with your OTP.'],
  ]){
    assert.equal((await assess(await email(name,address,body))).verdict,'no_clear_indicators',body);
  }
});
// Generated with qrencode from the controlled example URL and a synthetic non-web payload.
const attachmentUrl='https://attachment-fixture.example/verify';
const urlQr=readFileSync(new URL('./fixtures/attachment-url-qr.png',import.meta.url));
const nonWebQr=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAG8AAABvAQMAAADYCwwjAAAABlBMVEUAAAD///+l2Z/dAAAAAnRSTlP//8i138cAAAAJcEhZcwAACxIAAAsSAdLdfvwAAAEmSURBVDiN1dSxrcQgDAZgIwq63AKRWMMdK+UWIJkgrETHGkhZgHQUKH7OS3H3iotprngWRb4iEf6JAfpT8D9YAJ7UVGoAVuRO7VntAW2mDsZxcuNkePXRaEqtk97oQH08H9rwtskbnv2mkder/c88K7YB34L9zOJgTrogrdenbnnAFig/UgYjs0Dzhgon6WQeuK3OciMT9jDPNXu3XS3ccycbOBwCFa3Iw40qwmBgcDKp2hC3FcGjzMM1RXoxNlQSWUAHjhHbtat7Us2TodXYnToYNRH/h7Y4Ellg9Ji9AUArkmtP3DK/K5OPcq4cIycv85wF3BbkFkjmOb+aY1evYb/jnDInfyD10DtaID+ilcl3ThrV780j8pzfmudkVySR37tyv8UfkGUHJpJIRsYAAAAASUVORK5CYII=','base64');
function emailWithAttachments(parts:{type:string;data:Buffer}[],body='See attached.') {
  return Buffer.from(['From: vendor@example.net','Subject: Attachments','MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="pilot"','','--pilot','Content-Type: text/html; charset=utf-8','',body,
    ...parts.flatMap(({type,data})=>['--pilot',`Content-Type: ${type}`,'Content-Disposition: attachment',
      'Content-Transfer-Encoding: base64','',data.toString('base64')]),'--pilot--',''].join('\r\n'));
}
test('a QR destination behind unsupported files gets checked within the URL budget',async()=>{
  const parts=[...Array.from({length:4},()=>({type:'application/pdf',data:Buffer.from('synthetic PDF placeholder')})),
    {type:'image/png',data:urlQr}];
  const markup=Array.from({length:8},(_,i)=>`<a href="https://decoy.example/${i}">Link ${i}</a>`).join('');
  const input=await parseEmail(emailWithAttachments(parts,markup));
  assert.equal(input.attachmentCount,5);
  assert.equal(input.qrCount,1);
  const checked:string[]=[];
  const result=await assess(input,url=>{
    checked.push(url);
    return {state:'observed',match:url===attachmentUrl};
  });
  assert.equal(checked[0],attachmentUrl);
  assert.equal(checked.length,8);
  assert.equal(result.verdict,'verified_threat');
  assert.equal(result.coverage.attachmentQr,'unavailable');
  assert.equal(codedAssessment(result)?.coverage.attachmentQr,'unavailable');
});
test('attachment QR inspection discards non-web values and reports decoder limits and failures',async()=>{
  const input=await parseEmail(emailWithAttachments([{type:'image/png',data:nonWebQr}]));
  assert.deepEqual(input.links,[]);
  assert.equal(input.qrCount,1);
  assert.equal(input.attachmentQr,'observed');
  assert.doesNotMatch(JSON.stringify(input),/otpauth|PRIVATEFIXTURE/);
  const overBudget=await parseEmail(emailWithAttachments(Array.from({length:5},()=>({type:'image/png',data:urlQr}))));
  assert.equal(overBudget.qrCount,4);
  assert.equal(overBudget.attachmentQr,'unavailable');
  const corrupt=await parseEmail(emailWithAttachments([{type:'image/png',data:Buffer.from('not a PNG')} ]));
  assert.equal((await assess(corrupt,noMatch)).coverage.attachmentQr,'error');
  assert.equal((await assess({kind:'email',text:'Pasted message'},noMatch)).coverage.attachmentQr,'unavailable');
});
test('structured email only checks hrefs and standalone URLs for reputation',async () => {
  const label='https://listed.example/';
  const actual='https://actual.example/';
  const standalone='https://standalone.example/Ｆile';
  const mime=(type:string, body:string)=>parseEmail(Buffer.from(`Subject: Link\r\nContent-Type: text/${type}; charset=utf-8\r\n\r\n${body}`));
  const markup=`<p><a href="${actual}"><span>https://listed.</span><b>example/</b></a></p><p>${standalone}</p>`;
  const checked: string[]=[];
  const scan=async (type:string, body:string)=>assess(await mime(type,body),url=>{
    checked.push(url);
    return {state:'observed',match:url===label};
  });
  const mismatch=await scan('html',markup);
  assert.equal(mismatch.verdict,'suspicious');
  assert.ok(mismatch.evidence.some(e=>e.code==='link_label_mismatch'));
  assert.deepEqual(checked,[actual,new URL(standalone).href]);
  assert.equal((await scan('html',`${markup}<p>${label}</p>`)).verdict,'verified_threat');
  assert.equal((await scan('plain',label)).verdict,'verified_threat');
});
test('prose URL checks preserve original path characters and only verify exact destinations',async()=>{
  const prefix='https://destination.example/verify';
  for(const kind of ['sms','email','message'] as const){
    const result=await assess({kind,text:'embedded'+prefix},()=>assert.fail('A URL inside another token cannot be verified'));
    assert.equal(result.verdict,'no_clear_indicators');
  }
  for(const suffix of ['.','!',';',')',"'more",'/Ｆile']){
    const original=prefix+suffix;
    const changed=suffix==='/Ｆile'?prefix+'/File':prefix;
    for(const kind of ['sms','email','message'] as const){
      const lookups:string[]=[];
      const request={kind,text:'Check this destination '+original};
      const unmatched=await assess(request,url=>{
        lookups.push(url);
        return {state:'observed',match:url===changed};
      });
      assert.deepEqual(lookups,[new URL(original).href]);
      assert.notEqual(unmatched.verdict,'verified_threat');
      assert.equal((await assess(request,url=>({state:'observed',match:url===new URL(original).href}))).verdict,'verified_threat');
    }
  }
});
test('Ed25519 snapshots reject tampering and expiry; exact URL rules are constrained', async () => {
  if (!globalThis.crypto) Object.defineProperty(globalThis,'crypto',{value:webcrypto});
  const {privateKey,publicKey} = generateKeyPairSync('ed25519');
  const now = Date.now();
  const rule: Policy = {version:1,expiresAt:now+20_000,rules:[
    {kind:'url',target:fixture,source:'controlled fixture',expiresAt:now+10_000},
  ]};
  const raw = Buffer.from(JSON.stringify(rule)); const payload = raw.toString('base64');
  const signature = sign(null,raw,privateKey).toString('base64');
  const key = publicKey.export({format:'der',type:'spki'}).toString('base64');
  const validated = await verifyPolicy({payload,signature},key,now);
  assert.equal(exactLookup(validated,fixture,now).match,true);
  assert.equal(exactLookup(validated,fixture+'2',now).match,false);
  assert.equal(exactLookup(validated,fixture,now+10_000).match,false);
  await assert.rejects(verifyPolicy({payload:Buffer.from('{}').toString('base64'),signature},key,now),/signature/);
  await assert.rejects(verifyPolicy({payload,signature},key,now+20_000),/expired/);
  assert.ok(new RegExp(exactUrlPattern(fixture)).test(fixture));
  assert.ok(!new RegExp(exactUrlPattern(fixture)).test('https://verifyXexample/secure?case=1'));
});
test('model receives only coded evidence and cannot select unknown facts or change action', async () => {
  const assessment = await assess({kind:'sms',text:'Urgent: share OTP 123457 immediately.'});
  assert.equal(JSON.stringify(modelPreview(assessment)).includes('123457'),false);
  assert.equal(validateModel({evidenceIds:['E99'],action:assessment.action},assessment),undefined);
  assert.equal(validateModel({evidenceIds:['E1'],action:'avoid_destination'},assessment),undefined);
  const res = await explainLocally(assessment, async (_url,init) => {
    assert.equal(String(init?.body).includes('123457'),false);
    return Response.json({message:{content:JSON.stringify({evidenceIds:['E1'],action:assessment.action})}});
  });
  assert.deepEqual(res,{evidenceIds:['E1'],action:assessment.action});
});

test('cloud explanation sends only reviewed coded evidence and cannot follow redirects', async () => {
  const {cloudEndpoint,explainInCloud} = await import('../src/core/model');
  assert.equal(cloudEndpoint('http://cloud.example/model'),undefined);
  assert.equal(cloudEndpoint('https://person:secret@cloud.example/model'),undefined);
  assert.equal(cloudEndpoint('https://cloud.example/model?token=secret'),undefined);
  const res=await assess({kind:'email',from:'person@local.example',replyTo:'other@elsewhere.example',
    text:'Urgent. Please update bank account details and verify secret 998877.'});
  const result=await explainInCloud('https://cloud.example/model',res,async (url,init)=>{
    assert.equal(url,'https://cloud.example/model');
    assert.equal(init?.redirect,'error');
    const body=String(init?.body);
    assert.doesNotMatch(body,/998877|person@|local\.example|elsewhere\.example/);
    return Response.json({evidenceIds:[res.evidence[0].id],action:res.action});
  });
  assert.equal(result?.action,'verify_payment');
  assert.equal(await explainInCloud('https://cloud.example/model',res,async()=>new Response('x'.repeat(4097))),undefined);
});

test('the configured local Web Risk bridge checks HTTP(S) destinations without opening them',async()=>{
  const {localWebRisk}=await import('../src/core/reputation');
  assert.equal(localWebRisk('https://remote.test'),undefined);
  let calls=0;
  const lookup=localWebRisk('9080',async(url,request)=>{
    calls++;
    assert.equal(url,'http://127.0.0.1:9080/v1/uris:search');
    assert.equal(request?.redirect,'error');
    assert.deepEqual(JSON.parse(String(request?.body)),{uri:fixture});
    return Response.json({threat:{threatTypes:['SOCIAL_ENGINEERING']}});
  })!;
  assert.deepEqual(await lookup(fixture),{state:'observed',match:true});
  assert.deepEqual(await lookup('file:///tmp/private'),{state:'unavailable',match:false});
  assert.equal(calls,1);
  assert.deepEqual(await localWebRisk('9080',async()=>Response.json({error:'not ready'},{status:503}))!(fixture),
    {state:'error',match:false});
});

test('reputation expiry and malformed threat evidence stay outside verified verdicts',async()=>{
  const {localWebRisk}=await import('../src/core/reputation');
  const reply=(threat:unknown)=>localWebRisk('9080',async()=>Response.json({threat}))!;
  const types=['SOCIAL_ENGINEERING'];
  const future=Date.now()+60_000;
  const valid=await reply({threatTypes:types,expireTime:new Date(future).toISOString()})(fixture);
  assert.deepEqual(valid,{state:'observed',match:true,expiresAt:future});
  assert.deepEqual(await reply({threatTypes:types,expireTime:'2020-01-01T00:00:00Z'})(fixture),
    {state:'unavailable',match:false});
  for(const threat of ['wrong shape',{threatTypes:types,expireTime:'2099-02-31T00:00:00Z'}]) {
    assert.deepEqual(await reply(threat)(fixture),{state:'error',match:false});
  }
  const expired=await assess({kind:'url',url:fixture},()=>({...valid,expiresAt:Date.now()}));
  assert.equal(expired.verdict,'unable_to_assess');
  assert.equal(expired.coverage.reputation,'unavailable');
  assert.equal(expired.verifiedUntil,undefined);
  const alternate='https://another.example/check';
  const several=await assess({kind:'email',links:[{url:fixture},{url:alternate}]},url=>
    ({...valid,expiresAt:url===fixture?future+1000:future}));
  assert.equal(several.verdict,'verified_threat');
  assert.equal(several.verifiedUntil,future);
  assert.equal(Object.hasOwn(modelPreview(several),'verifiedUntil'),false);
});

test('a genuine sender’s explicit payment-detail change gets independent verification advice',async()=>{
  const request:ScanRequest={kind:'email',from:'supplier@vendor.example'};
  const positive=await assess({...request,text:'Please use the new bank account details for this invoice.'});
  assert.equal(positive.verdict,'suspicious');
  assert.equal(positive.action,'verify_payment');
  assert.equal((await assess({...request,text:'Please use the bank account details already on file.'})).verdict,'no_clear_indicators');
});

test('the reproducible SMS baseline recognizes a strongly matching fixture',async()=>{
  const {smsSignal}=await import('../src/core/sms-model');
  assert.equal(smsSignal('Urgent account verification request. Share your OTP immediately.'),true);
  assert.equal(smsSignal('Your normal monthly statement is ready.'),false);
});

test('native explanations accept coded observations and discard all free text', async()=>{
  const {codedAssessment}=await import('../src/core/model');
  const sample=await assess({kind:'sms',text:'Urgent, send your OTP.'});
  sample.evidence[0].detail='private 112233';
  const accepted=codedAssessment(sample);
  assert.ok(accepted);
  assert.equal(accepted.evidence[0].detail,'');
  assert.equal(codedAssessment({...sample,evidence:[{...sample.evidence[0],code:'private-112233'}]}),undefined);
});

test('unlisted lookalike URLs require a corroborating signal and remain advisory',async()=>{
  for(const url of ['https://demobank.unrelated.example/login', 'https://dmeobank-verify.example/account']){
    const result=await assess({kind:'url',url});
    assert.equal(result.verdict,'suspicious');
    assert.equal(result.coverage.reputation,'unavailable');
    assert.ok(result.evidence.some(item=>item.code==='brand_domain_lookalike'));
    assert.ok(result.evidence.some(item=>item.code==='url_sensitive_route'));
  }
  const official=await assess({kind:'url',url:'https://demobank.example/login'},noMatch);
  assert.equal(official.verdict,'no_clear_indicators');
  assert.ok(!official.evidence.some(item=>item.code==='brand_domain_lookalike'));
  const bare=await assess({kind:'url',url:'https://demobank-club.example/'},noMatch);
  assert.equal(bare.verdict,'no_clear_indicators');
  assert.ok(bare.evidence.some(item=>item.code==='brand_domain_lookalike'));
});

test('SMS lure combinations warn without converting inferred links into verified matches',async()=>{
  const cases = [
    ['We could not deliver your parcel due to an incomplete address. carrier.example/update', 'sms_delivery_lure'],
    ['Your Demo Bank card has a restriction and was locked. Details: https://unrelated.example/status', 'sms_account_lure'],
    ['Unpaid parking fee is past due. See https://municipal-portal.example/notice', 'sms_payment_lure'],
  ];
  for(const [text,code] of cases){
    const result=await assess({kind:'sms',text},noMatch);
    assert.equal(result.verdict,'suspicious');
    assert.ok(result.evidence.some(item=>item.code===code));
  }
  const lookups:string[]=[];
  const inferred=await assess({kind:'sms',text:cases[0][0]},url=>{
    lookups.push(url);
    return {state:'observed',match:true};
  });
  assert.equal(inferred.verdict,'suspicious');
  assert.deepEqual(lookups,[]);
  for(const text of [
    'Your package is out for delivery. Track it here: https://carrier.example/track',
    'We missed you at delivery. Please collect from the desk tomorrow.',
    'Demo Bank security alert: your card is locked. Check https://demobank.example/status',
    'Contact our help desk at staff@carrier.example for parcel address questions.',
  ]) assert.equal((await assess({kind:'sms',text},noMatch)).verdict,'no_clear_indicators',text);
  const verified=await assess({kind:'sms',text:cases[1][0]},()=>({state:'observed',match:true}));
  assert.equal(verified.verdict,'verified_threat');
});

test('a family contact switch is advisory even when no link is supplied',async()=>{
  const warning=await assess({kind:'sms',text:'Hi Mum, I have a new number. Message me on WhatsApp.'},
    ()=>{throw new Error('There is no destination to look up');});
  assert.equal(warning.verdict,'suspicious');
  assert.equal(warning.action,'verify_independently');
  assert.equal(warning.coverage.reputation,'unavailable');
  assert.ok(codedAssessment(warning)?.evidence.some(item=>item.code==='sms_family_lure'));
  for(const text of [
    'Hi Mum, I have a new phone. See you at dinner.',
    'Hi Dad, can you call me when you get home?',
    'Hello, our office has a new number. Please save this number.',
  ]){
    const benign=await assess({kind:'sms',text},noMatch);
    assert.equal(benign.verdict,'no_clear_indicators');
  }
});

test('Kannada and mixed-script SMS credential requests stay advisory',async()=>{
  for(const text of [
    'ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಯ ಒಟಿಪಿ ಕಳುಹಿಸಿ.',
    'ನಿಮ್ಮ ಬ್ಯಾಂಕ್ OTP ತಿಳಿಸಿ.',
    'ನಿಮ್ಮ ಬ್ಯಾಂಕ್ OTP ಯಾರಿಗೂ ಕಳುಹಿಸಬೇಡಿ. ನಿಮ್ಮ ಬ್ಯಾಂಕ್ OTP ಕಳುಹಿಸಿ.',
  ]) {
    const result=await assess({kind:'sms',text},noMatch);
    assert.equal(result.verdict,'suspicious');
    assert.equal(result.action,'verify_independently');
    assert.equal(result.coverage.reputation,'unavailable');
    assert.ok(codedAssessment(result)?.evidence.some(item=>item.code==='sms_credential_lure'));
  }
  for(const text of [
    'ನಿಮ್ಮ ಬ್ಯಾಂಕ್ OTP ಯಾರಿಗೂ ಕಳುಹಿಸಬೇಡಿ.',
    'ನಿಮ್ಮ ಬ್ಯಾಂಕ್ OTP 123456.',
    'ಪಾರ್ಸೆಲ್ OTP ಕಳುಹಿಸಿ.',
  ]) {
    const result=await assess({kind:'sms',text},noMatch);
    assert.equal(result.verdict,'no_clear_indicators');
  }
});

test('Kannada account restrictions corroborate a direction to use a link',async()=>{
  const text='ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಯನ್ನು ಸ್ಥಗಿತಗೊಳಿಸಲಾಗಿದೆ. ಲಿಂಕ್ ತೆರೆದು ಖಾತೆಯನ್ನು ಪರಿಶೀಲಿಸಿ.';
  const warned=await assess({kind:'sms',text},noMatch);
  assert.equal(warned.verdict,'suspicious');
  assert.ok(warned.evidence.some(item=>item.code==='sms_account_lure'));
  assert.equal(warned.coverage.reputation,'unavailable');
  const benign=await assess({kind:'sms',text:'ನಿಮ್ಮ ಬ್ಯಾಂಕ್ ಖಾತೆಯ ವಿವರಗಳು ಅಪ್‌ಡೇಟ್ ಆಗಿವೆ.'},noMatch);
  assert.equal(benign.verdict,'no_clear_indicators');
});

test('credential replies, disputed-transaction callbacks and incomplete link instructions stay advisory',async()=>{
  const cases=[
    ['Demo Bank security check. Reply with your OTP.','sms_credential_lure'],
    ['बैंक खाते का ओटीपी भेजें।','sms_credential_lure'],
    ['Bank account update. OTP bhejo.','sms_credential_lure'],
    ['A card purchase was reported. If this was not you, call this number: +1 202 555 0144.','sms_callback_lure'],
    ['Your bank account is suspended. Click the link to continue.','sms_account_lure'],
  ];
  for(const [text,code] of cases){
    for(const kind of ['sms','message'] as const){
      const result=await assess({kind,text},()=>assert.fail('No complete URL to verify'));
      assert.equal(result.verdict,'suspicious');
      assert.equal(result.action,'verify_independently');
      assert.ok(codedAssessment(result)?.evidence.some(item=>item.code===code));
      assert.doesNotMatch(JSON.stringify(companionNotice(result,'messages')),/555 0144/);
    }
  }
  for(const text of [
    'Bank security reminder. Never reply with your OTP.',
    'अपने बैंक खाते का ओटीपी कभी भी न भेजें।',
    'Bank account security. OTP mat bhejo.',
    'Your account is locked. Do not click the link.',
    'A card purchase was reported. If this was not you, call the number on your card.',
  ]){
    assert.equal((await assess({kind:'message',text},noMatch)).verdict,'no_clear_indicators',text);
  }
});

test('untyped Ask selections reach deterministic message cues',async()=>{
  const samples=[
    ['Hi Mum, I have a new number. Message me on WhatsApp.','sms_family_lure'],
    ['ನಿಮ್ಮ ಬ್ಯಾಂಕ್ OTP ತಿಳಿಸಿ.','sms_credential_lure'],
    ['We could not deliver your parcel due to an incomplete address. carrier.example/update','sms_delivery_lure'],
  ];
  for(const [text,code] of samples){
    let lookedUp=false;
    const result=await assess({kind:'message',text},()=>{lookedUp=true;return {state:'observed',match:true};});
    assert.equal(lookedUp,false);
    assert.equal(result.verdict,'suspicious');
    assert.equal(result.coverage.reputation,'unavailable');
    assert.ok(result.evidence.some(item=>item.code===code));
  }
  const ordinary=await assess({kind:'message',text:'ನಿಮ್ಮ ಬ್ಯಾಂಕ್ OTP ಯಾರಿಗೂ ಕಳುಹಿಸಬೇಡಿ.'},noMatch);
  assert.equal(ordinary.verdict,'no_clear_indicators');
  const modelOnly=await assess({kind:'message',text:'Account security alert. Do not call the sender. Use your banking app if concerned.'},noMatch);
  assert.ok(modelOnly.evidence.every(item=>item.code!=='sms_text_model'));
});

test('local reasoning can review two coded findings in one tool round without leaking their details',async()=>{
  const result=await assess({kind:'email',from:'buyer@local.example',replyTo:'outside@elsewhere.example',
    text:'Update bank account details and verify immediately: https://secret.example/login'});
  const payment=result.evidence.find(e=>e.code==='payment_request')!;
  const mismatch=result.evidence.find(e=>e.code==='reply_mismatch')!;
  let calls=0;
  let deadline:AbortSignal|null|undefined;
  const explanation=await explainLocally(result,async (url,request)=>{
    calls++;
    assert.equal(url,'http://127.0.0.1:11434/api/chat');
    assert.equal(request?.redirect,'error');
    const body=String(request?.body);
    assert.doesNotMatch(body,/buyer@|elsewhere\.example|secret\.example|do not validate/i);
    const payload=JSON.parse(body);
    if(calls===1){
      deadline=request?.signal;
      assert.ok(payload.tools.some((tool:{function:{name:string}})=>tool.function.name==='review_email_findings'));
      assert.ok(payload.format.properties.review.enum.includes('review_email_findings'));
      assert.deepEqual(payload.options,{temperature:0,num_predict:96});
      return Response.json({message:{content:'Do not validate further.',
        tool_calls:[{function:{name:'review_email_findings',arguments:{evidenceIds:[payment.id,mismatch.id]}}}]}});
    }
    assert.equal(request?.signal,deadline);
    assert.equal(payload.tools,undefined);
    assert.ok(payload.format);
    const findings=JSON.parse(payload.messages.at(-1).content);
    assert.deepEqual(findings.map((finding:{id:string})=>finding.id),[payment.id,mismatch.id]);
    assert.match(findings[1].interpretation,/can occur in legitimate mail/);
    return Response.json({message:{content:JSON.stringify({evidenceIds:[mismatch.id,payment.id],action:result.action})}});
  });
  assert.equal(calls,2);
  assert.deepEqual(explanation,{evidenceIds:[mismatch.id,payment.id],action:result.action});
});

test('structured local review accepts only existing findings and one review round',async()=>{
  const result=await assess({kind:'email',text:'Urgent. Please update the bank account details.'});
  const payment=result.evidence.find(item=>item.code==='payment_request')!;
  const selected={evidenceIds:[payment.id],action:result.action};
  const review={...selected,review:'review_email_findings'};
  for(const [first,last,expectedCalls,expected] of [
    [review,selected,2,selected],
    [review,review,2,undefined],
    [{...review,review:'open_url'},selected,1,undefined],
    [{...review,action:'avoid_destination'},selected,1,undefined],
  ] as const){
    let calls=0;
    const explanation=await explainLocally(result,async (_url,request)=>{
      if(++calls===2) {
        const payload=JSON.parse(String(request?.body));
        assert.equal(payload.format.properties.review,undefined);
        assert.match(payload.messages.at(-1).content,/payment_request/);
      }
      return Response.json({message:{content:JSON.stringify(calls===1?first:last)}});
    });
    assert.equal(calls,expectedCalls);
    assert.deepEqual(explanation,expected);
  }
});

test('local reasoning rejects unauthorized tools, cross-detector IDs, oversized replies and further tool calls',async()=>{
  const result=await assess({kind:'sms',text:'Your Demo Bank account is locked. https://unrelated.example/status'});
  const sms=result.evidence.find(e=>e.source==='sms')!;
  const url=result.evidence.find(e=>e.source==='url')!;
  const call=(name:string,evidenceIds:string[])=>({function:{name,arguments:{evidenceIds}}});
  for(const requested of [
    [call('open_url',[url.id])],
    [call('review_sms_findings',[url.id])],
    [call('review_sms_findings',['E99'])],
    [call('review_sms_findings',[sms.id]),call('review_url_findings',[url.id])],
  ]){
    let requests=0;
    const reply=await explainLocally(result,async()=>{
      requests++;
      return Response.json({message:{tool_calls:requested}});
    });
    assert.equal(reply,undefined);
    assert.equal(requests,1);
  }
  assert.equal(await explainLocally(result,async()=>new Response('x'.repeat(16385))),undefined);
  let requests=0;
  const tool=call('review_sms_findings',[sms.id]);
  const output=await explainLocally(result,async()=>{
    requests++;
    return Response.json({message:{content:JSON.stringify({evidenceIds:[sms.id],action:result.action}),tool_calls:[tool]}});
  });
  assert.equal(output,undefined);
  assert.equal(requests,2);
});
