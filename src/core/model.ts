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
export async function explainLocally(assessment: Assessment, fetcher: typeof fetch = fetch, port = 11434) {
  if (!assessment.evidence.length || !Number.isInteger(port) || port < 1 || port > 65_535) return;
  const input = modelPreview(assessment);
  const response = await fetcher('http://127.0.0.1:'+port+'/api/chat', {
    method: 'POST', headers: {'content-type':'application/json'}, signal: AbortSignal.timeout(4000),
    body: JSON.stringify({model: 'qwen3:4b', stream: false, think: false,
      format: {type: 'object', properties: {evidenceIds: {type:'array',items:{type:'string'}},
        action:{type:'string',enum:[assessment.action]}}, required:['evidenceIds','action']},
      messages: [{role:'system',content:'Choose the strongest one or two evidence IDs and copy the approved action. Provide structured output only.'},
        {role:'user',content:JSON.stringify({...input, action: assessment.action})}]}),
  });
  if (!response.ok) throw new Error('Local model is unavailable.');
  const result = await response.json() as {message?: {content?: string}};
  try { return validateModel(JSON.parse(result.message?.content ?? ''), assessment); }
  catch { return; }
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
  if (!response.ok || !response.body) return;
  const stream = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const chunk = await stream.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 4096) return;
      text += decoder.decode(chunk.value,{stream:true});
    }
    return validateModel(JSON.parse(text + decoder.decode()),assessment);
  } catch { return; }
  finally { await stream.cancel().catch(()=>{}); }
}

const verdicts = new Set(['verified_threat','suspicious','no_clear_indicators','unable_to_assess']);
const actions = new Set(['verify_independently','verify_payment','avoid_destination','review_coverage']);
const sourceKinds = new Set(['email','sms','website','url','message']);
const reasons = new Set(['verified_url','account_request','payment_request','sms_text_model','sms_delivery_lure','sms_account_lure','sms_payment_lure','app_request','urgency',
  'claimed_brand','reply_mismatch','attachments','attachment_qr','sensitive_form','brand_domain_lookalike','url_sensitive_route','brand_mismatch','link_label_mismatch','form_destination']);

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
  for(const key of ['sender','authentication','content','page','destinations','reputation']) {
    const state=a.coverage?.[key];
    if(state==='observed'||state==='unavailable'||state==='error') coverage[key]=state;
  }
  return {verdict:a.verdict,action:a.action,evidence,coverage};
}
