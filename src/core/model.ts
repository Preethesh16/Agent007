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
export async function explainLocally(assessment: Assessment, fetcher: typeof fetch = fetch) {
  if (!assessment.evidence.length) return;
  const input = modelPreview(assessment);
  const response = await fetcher('http://127.0.0.1:11434/api/chat', {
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
