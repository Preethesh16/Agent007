import type { Assessment } from './scan';

export function modelPreview(assessment: Assessment) {
  return {verdict: assessment.verdict, coverage: assessment.coverage,
    evidence: assessment.evidence.map(({id,code,source}) => ({id,code,source}))};
}
export function validateModel(value: unknown, assessment: Assessment): Assessment['model'] {
  if (!value || typeof value !== 'object') return;
  const {evidenceIds, action} = value as {evidenceIds?: unknown; action?: unknown};
  if (!Array.isArray(evidenceIds) || evidenceIds.length < 1 || evidenceIds.length > 2
    || new Set(evidenceIds).size !== evidenceIds.length
    || evidenceIds.some(id => !assessment.evidence.some(e => e.id === id))
    || action !== assessment.action) return;
  return {evidenceIds, action: assessment.action};
}
const reviewSources = ['email','sms','url','website'] as const;
const reviewName = (source:typeof reviewSources[number])=>'review_'+source+'_findings';
type ChatMessage = {content?:unknown;tool_calls?:unknown};

function readModelContent(message?:ChatMessage) {
  if(typeof message?.content!=='string') return;
  try {
    const value=JSON.parse(message.content);
    if(value&&typeof value==='object'&&!Array.isArray(value)) return value as Record<string,unknown>;
  } catch {return;}
}

const interpretation:Record<string,string> = {
  verified_url:'A verified match takes precedence over advisory indicators.',
  reply_mismatch:'The visible sender and reply destination differ. This can occur in legitimate mail.',
  sender_brand_mismatch:'The sender name claims a known organization and its mailbox uses another domain. This observation does not authenticate the sender.',
  account_request:'The text appears to request account verification or credentials.',
  payment_request:'The text appears to request a payment or change to payment instructions.',
  sms_delivery_lure:'A delivery problem and a destination occur together. Cross-check the order directly.',
  sms_account_lure:'An account restriction and a destination occur together. Cross-check the service directly.',
  sms_payment_lure:'An overdue charge and a destination occur together. Cross-check through the service directly.',
  sms_family_lure:'A family greeting, contact change and request to switch channels occur together. Verify through an established contact.',
  sms_credential_lure:'The message asks for a sensitive banking credential. Verify through the official service.',
  sms_callback_lure:'A claimed disputed transaction asks for a call to a supplied number. Use an independently known contact.',
  brand_mismatch:'The destination differs from the configured organization domains.',
  brand_domain_lookalike:'A similarity to an organization domain is supporting evidence.',
  link_label_mismatch:'Displayed link text and the actual destination claim different identities.',
  form_destination:'The form submits to a different domain, which can occur in legitimate flows.',
  form_downgrade:'The HTTPS page names an unencrypted HTTP address for a sensitive form.',
  sensitive_form:'A sensitive field exists. Its value was not inspected.',
};

async function boundedJson(response:Response, limit:number):Promise<unknown> {
  if(!response.ok||!response.body) return;
  const stream=response.body.getReader();
  const decoder=new TextDecoder();
  let size=0, text='';
  try {
    for (;;) {
      const chunk=await stream.read();
      if(chunk.done) break;
      size+=chunk.value.byteLength;
      if(size>limit) return;
      text+=decoder.decode(chunk.value,{stream:true});
    }
    return JSON.parse(text+decoder.decode()) as unknown;
  } catch {return;}
  finally {void stream.cancel().catch(()=>{});}
}

export async function explainLocally(assessment: Assessment, fetcher: typeof fetch = fetch, port = 11434) {
  const coded=codedAssessment(assessment);
  if(!coded?.evidence.length||!Number.isInteger(port)||port<1||port>65_535) return;
  const sources=reviewSources.filter(source=>coded.evidence.some(item=>item.source===source));
  const tools=sources.map(source=>({type:'function',function:{name:reviewName(source),
    description:'Review up to two '+source+' observations already recorded in this scan.',
    parameters:{type:'object',required:['evidenceIds'],additionalProperties:false,
      properties:{evidenceIds:{type:'array',minItems:1,maxItems:2,items:{type:'string'}}}}}}));
  const properties={
    evidenceIds:{type:'array',minItems:1,maxItems:2,items:{type:'string',enum:coded.evidence.map(item=>item.id)}},
    action:{type:'string',enum:[coded.action]},
  };
  const format={type:'object',additionalProperties:false,properties,required:['evidenceIds','action']};
  const initialFormat=tools.length?{...format,properties:{...properties,
    review:{type:'string',enum:sources.map(reviewName)}}}:format;
  const messages:unknown[]=[
    {role:'system',content:'Choose the strongest one or two evidence IDs and copy the approved action exactly. Include the optional review field with a named detector tool only if its selected findings need clarification.'},
    {role:'user',content:JSON.stringify({...modelPreview(coded),action:coded.action})},
  ];
  const signal=AbortSignal.timeout(24_000);
  const ask=async(extra:object)=>{
    const reply=await fetcher('http://127.0.0.1:'+port+'/api/chat',{
      method:'POST',headers:{'content-type':'application/json'},signal,redirect:'error',
      body:JSON.stringify({model:'qwen3:4b',stream:false,think:false,
        options:{temperature:0,num_predict:96},messages,...extra}),
    });
    const parsed=await boundedJson(reply,16_384) as {message?:ChatMessage}|undefined;
    return parsed?.message;
  };
  const finalize=(message:Awaited<ReturnType<typeof ask>>)=>{
    if(message?.tool_calls!==undefined&&(!Array.isArray(message.tool_calls)||message.tool_calls.length)) return;
    const content=readModelContent(message);
    if(content?.review===undefined) return validateModel(content,coded);
  };
  const first=await ask(tools.length?{tools,format:initialFormat}:{format});
  if(!first) return;
  let requested:{name?:unknown;arguments?:{evidenceIds?:unknown}}|undefined;
  if(first.tool_calls===undefined||Array.isArray(first.tool_calls)&&!first.tool_calls.length){
    const content=readModelContent(first);
    const valid=validateModel(content,coded);
    if(!valid||content?.review===undefined) return valid;
    requested={name:content.review,arguments:{evidenceIds:valid.evidenceIds}};
  } else {
    if(!Array.isArray(first.tool_calls)||first.tool_calls.length!==1) return;
    requested=first.tool_calls[0]?.function;
  }
  const source=sources.find(kind=>reviewName(kind)===requested?.name);
  const args=requested?.arguments;
  const selected=validateModel({evidenceIds:args?.evidenceIds,action:coded.action},coded);
  if(!source||!selected||!args||Object.keys(args).length!==1) return;
  const findings=coded.evidence.filter(item=>selected.evidenceIds.includes(item.id)&&item.source===source);
  if(findings.length!==selected.evidenceIds.length) return;
  messages.push(
    {role:'assistant',content:'',tool_calls:[{type:'function',
      function:{index:0,name:reviewName(source),arguments:{evidenceIds:selected.evidenceIds}}}]},
    {role:'tool',tool_name:reviewName(source),content:JSON.stringify(findings.map(({id,code})=>({
      id,code,interpretation:Object.hasOwn(interpretation,code)?interpretation[code]:'Supporting observation from the local detector.',
    })))},
  );
  return finalize(await ask({format}));
}

export function cloudEndpoint(value: string | undefined) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search) return url.href;
  } catch { /* Missing or malformed deployment configuration. */ }
}
export async function explainInCloud(endpoint: string, assessment: Assessment, fetcher: typeof fetch = fetch) {
  const url = cloudEndpoint(endpoint);
  if (!url || !assessment.evidence.length) return;
  const response = await fetcher(url, {
    method: 'POST', headers: {'content-type':'application/json'}, signal: AbortSignal.timeout(4000),
    redirect: 'error', body: JSON.stringify({...modelPreview(assessment),action:assessment.action}),
  });
  return validateModel(await boundedJson(response,4096),assessment);
}

const verdicts = new Set(['verified_threat','suspicious','no_clear_indicators','unable_to_assess']);
const actions = new Set(['verify_independently','verify_payment','avoid_destination','review_coverage']);
const sourceKinds = new Set(['email','sms','website','url','message']);
const reasons = new Set(['verified_url','account_request','payment_request','sms_text_model','sms_delivery_lure','sms_account_lure','sms_payment_lure','sms_family_lure','sms_credential_lure','app_request','urgency',
  'sms_callback_lure','claimed_brand','reply_mismatch','sender_brand_mismatch','attachments','attachment_qr','sensitive_form','brand_domain_lookalike','url_sensitive_route','brand_mismatch','link_label_mismatch','form_destination','form_downgrade']);

export function codedAssessment(value: unknown): Assessment | undefined {
  if (!value || typeof value !== 'object') return;
  const a=value as Assessment;
  if(!verdicts.has(a.verdict)||!actions.has(a.action)||!Array.isArray(a.evidence)||a.evidence.length>50) return;
  const evidence:Assessment['evidence']=[];
  const ids=new Set<string>();
  for(const item of a.evidence) {
    if(!item||typeof item.id!=='string'||!/^E[1-9]\d?$/.test(item.id)||ids.has(item.id)
      ||!reasons.has(item.code)||!sourceKinds.has(item.source)) return;
    ids.add(item.id);
    evidence.push({id:item.id,code:item.code,source:item.source,detail:''});
  }
  const coverage:Assessment['coverage']={};
  for(const key of ['sender','authentication','attachmentQr','content','page','destinations','reputation']) {
    const state=a.coverage?.[key];
    if(state==='observed'||state==='unavailable'||state==='error') coverage[key]=state;
  }
  return {verdict:a.verdict,action:a.action,evidence,coverage};
}
